import type { Currency, Env, FilterConditions, FilterRow, UserRow } from './types';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    telegram_user_id INTEGER PRIMARY KEY,
    username TEXT,
    chat_id INTEGER NOT NULL,
    currency TEXT DEFAULT 'coin',
    is_active INTEGER DEFAULT 1,
    is_admin INTEGER DEFAULT 0,
    delivery_error TEXT,
    delivery_checked_at INTEGER,
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS filters (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    name TEXT,
    conditions TEXT NOT NULL,
    is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    filter_id TEXT,
    item_id INTEGER,
    market_name TEXT,
    market_value REAL,
    suggested_price REAL,
    above_recommended_price REAL,
    currency TEXT,
    payload TEXT,
    message_id INTEGER,
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS auth_challenges (
    nonce TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    verified_at INTEGER,
    consumed_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_auth_challenges_expiry ON auth_challenges(expires_at)`,
  `CREATE TABLE IF NOT EXISTS sent_items (
    user_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL,
    price REAL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, item_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_filters_active ON filters(is_active, user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_u ON notifications(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_dedup ON notifications(user_id, item_id, market_value)`,
];

const SCHEMA_VERSION = 3;
const SCHEMA_VERSION_KEY = 'schema_version';

async function getSchemaVersion(env: Env): Promise<number> {
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(SCHEMA_VERSION_KEY).first<{ value: string }>();
  return row ? parseInt(row.value, 10) : 0;
}

async function setSchemaVersion(env: Env, version: number): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
    .bind(SCHEMA_VERSION_KEY, String(version))
    .run();
}

/**
 * Nâng cấp bảng sent_items cũ (id, created_at) -> (user_id, item_id, price, created_at).
 * - Chép quan hệ "đã thấy" cho từng user hiện có.
 * - Backfill giá lần thông báo gần nhất từ bảng notifications để phát hiện thay đổi giá.
 * Idempotent: có cột user_id là bỏ qua.
 */
async function migrateSentItems(env: Env): Promise<void> {
  const info = await env.DB.prepare("PRAGMA table_info('sent_items')").all<{ name: string }>();
  const cols = (info.results ?? []).map((r) => r.name);
  if (cols.length === 0 || cols.includes('user_id')) return;

  await env.DB.batch([
    env.DB.prepare('ALTER TABLE sent_items RENAME TO sent_items_legacy'),
    env.DB.prepare(
      `CREATE TABLE sent_items (
        user_id INTEGER NOT NULL,
        item_id INTEGER NOT NULL,
        price REAL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, item_id)
      )`,
    ),
    env.DB.prepare(
      `INSERT INTO sent_items (user_id, item_id, price, created_at)
       SELECT u.telegram_user_id, s.id, NULL, s.created_at
       FROM sent_items_legacy s CROSS JOIN users u`,
    ),
    env.DB.prepare(
      `UPDATE sent_items SET price = (
         SELECT n.market_value FROM notifications n
         WHERE n.user_id = sent_items.user_id AND n.item_id = sent_items.item_id
         ORDER BY n.id DESC LIMIT 1
       )`,
    ),
    env.DB.prepare('DROP TABLE sent_items_legacy'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sent_item ON sent_items(item_id)'),
  ]);
}

/**
 * Thêm cột mới cho DB cũ (idempotent). D1 không hỗ trợ "ADD COLUMN IF NOT EXISTS"
 * nên phải đọc PRAGMA table_info trước.
 */
async function migrateColumns(env: Env): Promise<void> {
  const [users, notifs] = await Promise.all([
    env.DB.prepare("PRAGMA table_info('users')").all<{ name: string }>(),
    env.DB.prepare("PRAGMA table_info('notifications')").all<{ name: string }>(),
  ]);
  const userCols = new Set((users.results ?? []).map((r) => r.name));
  const notifCols = new Set((notifs.results ?? []).map((r) => r.name));
  const stmts: D1PreparedStatement[] = [];
  if (!userCols.has('delivery_error')) {
    stmts.push(env.DB.prepare('ALTER TABLE users ADD COLUMN delivery_error TEXT'));
  }
  if (!userCols.has('delivery_checked_at')) {
    stmts.push(env.DB.prepare('ALTER TABLE users ADD COLUMN delivery_checked_at INTEGER'));
  }
  if (!notifCols.has('message_id')) {
    stmts.push(env.DB.prepare('ALTER TABLE notifications ADD COLUMN message_id INTEGER'));
  }
  if (stmts.length > 0) await env.DB.batch(stmts);
}

export async function initSchema(env: Env): Promise<void> {
  const currentVersion = await getSchemaVersion(env);
  if (currentVersion >= SCHEMA_VERSION) return;

  await env.DB.batch(SCHEMA_STATEMENTS.map((sql) => env.DB.prepare(sql)));
  await migrateColumns(env);
  // Index tạo SAU migration: bảng cũ (id, created_at) chưa có cột item_id.
  await migrateSentItems(env);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sent_item ON sent_items(item_id)').run();

  await setSchemaVersion(env, SCHEMA_VERSION);
}

// ---------- meta ----------
export async function getMeta(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setMeta(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
    .bind(key, value)
    .run();
}

/** Lease ngắn để hai scheduled invocation không cùng gọi CSGOEmpire khi cron bị chồng. */
export async function tryAcquireLease(env: Env, key: string, ttlMs: number): Promise<boolean> {
  const now = Date.now();
  const res = await env.DB.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value
     WHERE CAST(meta.value AS INTEGER) < ?`,
  )
    .bind(key, String(now + ttlMs), now)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

// ---------- login challenges ----------
const LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;

export async function createLoginChallenge(env: Env, userId: number): Promise<{ nonce: string; expiresAt: number }> {
  const nonce = crypto.randomUUID();
  const expiresAt = Date.now() + LOGIN_CHALLENGE_TTL_MS;
  await env.DB.prepare(
    'INSERT INTO auth_challenges (nonce, user_id, expires_at) VALUES (?, ?, ?)',
  )
    .bind(nonce, userId, expiresAt)
    .run();
  return { nonce, expiresAt };
}

/** Đánh dấu challenge đã được xác nhận bởi đúng Telegram user, chỉ cho phép một lần. */
export async function verifyLoginChallenge(env: Env, nonce: string, telegramUserId: number): Promise<boolean> {
  const res = await env.DB.prepare(
    `UPDATE auth_challenges
     SET verified_at = ?
     WHERE nonce = ? AND user_id = ? AND expires_at > ? AND verified_at IS NULL AND consumed_at IS NULL`,
  )
    .bind(Date.now(), nonce, telegramUserId, Date.now())
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function consumeLoginChallenge(
  env: Env,
  nonce: string,
): Promise<{ userId: number } | null> {
  const now = Date.now();
  const row = await env.DB.prepare(
    `UPDATE auth_challenges
     SET consumed_at = ?
     WHERE nonce = ? AND verified_at IS NOT NULL AND consumed_at IS NULL AND expires_at > ?
     RETURNING user_id`,
  )
    .bind(now, nonce, now)
    .first<{ user_id: number }>();
  return row ? { userId: row.user_id } : null;
}

// ---------- users ----------
export async function upsertUser(
  env: Env,
  u: { telegram_user_id: number; username?: string | null; chat_id: number },
): Promise<void> {
  // /start (lại) = người dùng đã mở bot -> xoá trạng thái lỗi gửi trước đó.
  await env.DB.prepare(
    `INSERT INTO users (telegram_user_id, username, chat_id, delivery_error, delivery_checked_at)
     VALUES (?, ?, ?, NULL, NULL)
     ON CONFLICT(telegram_user_id) DO UPDATE SET
       username = excluded.username,
       chat_id = excluded.chat_id,
       is_active = 1,
       delivery_error = NULL,
       delivery_checked_at = NULL`,
  )
    .bind(u.telegram_user_id, u.username ?? null, u.chat_id)
    .run();
}

/** Ghi nhận lỗi gửi Telegram gần nhất (null = gửi được). */
export async function setUserDelivery(env: Env, uid: number, error: string | null): Promise<void> {
  await env.DB.prepare(
    'UPDATE users SET delivery_error = ?, delivery_checked_at = ? WHERE telegram_user_id = ?',
  )
    .bind(error, Date.now(), uid)
    .run();
}

/** Gửi thành công -> xoá cảnh báo cũ (chỉ ghi khi đang có lỗi). */
export async function clearUserDelivery(env: Env, uid: number): Promise<void> {
  await env.DB.prepare(
    'UPDATE users SET delivery_error = NULL, delivery_checked_at = NULL WHERE telegram_user_id = ? AND delivery_error IS NOT NULL',
  )
    .bind(uid)
    .run();
}

export async function getUser(env: Env, uid: number): Promise<UserRow | null> {
  return (
    (await env.DB.prepare('SELECT * FROM users WHERE telegram_user_id = ?').bind(uid).first<UserRow>()) ??
    null
  );
}

/**
 * Tìm user đã start bot theo username Telegram (không phân biệt hoa/thường).
 * Chỉ trả user đã có chat_id — tức đã nhấn /start, có thể nhận thông báo.
 */
export async function findUserByUsername(env: Env, username: string): Promise<UserRow | null> {
  return (
    (await env.DB.prepare(
      'SELECT * FROM users WHERE lower(username) = lower(?) AND chat_id > 0 LIMIT 1',
    )
      .bind(username)
      .first<UserRow>()) ?? null
  );
}

export async function listActiveUsers(env: Env): Promise<UserRow[]> {
  const res = await env.DB.prepare('SELECT * FROM users WHERE is_active = 1').all<UserRow>();
  return res.results ?? [];
}

export async function setUserCurrency(env: Env, uid: number, currency: Currency): Promise<void> {
  await env.DB.prepare('UPDATE users SET currency = ? WHERE telegram_user_id = ?').bind(currency, uid).run();
}

/**
 * Ngắt kết nối bot: bỏ chat_id và tắt nhận thông báo. Đồng thời xoá trạng thái "đã thấy"
 * để lần /start sau chụp baseline lại, không dồn thông báo cho các item xuất hiện khi
 * đã ngắt. Filter, tiền tệ và lịch sử thông báo trên web được giữ nguyên.
 */
export async function unlinkUser(env: Env, uid: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE users SET chat_id = 0, is_active = 0, delivery_error = NULL, delivery_checked_at = NULL WHERE telegram_user_id = ?',
    ).bind(uid),
    env.DB.prepare('DELETE FROM sent_items WHERE user_id = ?').bind(uid),
  ]);
}

/** Tạo user từ web (chưa có chat_id). Giữ chat_id cũ nếu user đã từng /start bot. */
export async function ensureUser(env: Env, uid: number, username?: string | null): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO users (telegram_user_id, username, chat_id) VALUES (?, ?, 0)
     ON CONFLICT(telegram_user_id) DO UPDATE SET username = excluded.username`,
  )
    .bind(uid, username ?? null)
    .run();
}

// ---------- filters ----------
interface FilterDbRow {
  id: string;
  user_id: number;
  name: string;
  conditions: string;
  is_active: number;
}

function parseFilter(r: FilterDbRow): FilterRow {
  let conditions: FilterConditions;
  try {
    conditions = JSON.parse(r.conditions) as FilterConditions;
  } catch {
    conditions = { discountPctMin: 0 };
  }
  return { id: r.id, user_id: r.user_id, name: r.name, conditions, is_active: r.is_active };
}

export async function listActiveFilters(env: Env): Promise<FilterRow[]> {
  const res = await env.DB.prepare('SELECT * FROM filters WHERE is_active = 1').all<FilterDbRow>();
  return (res.results ?? []).map(parseFilter);
}

export async function listFiltersByUser(env: Env, uid: number): Promise<FilterRow[]> {
  const res = await env.DB.prepare('SELECT * FROM filters WHERE user_id = ?').bind(uid).all<FilterDbRow>();
  return (res.results ?? []).map(parseFilter);
}

export async function createFilter(
  env: Env,
  uid: number,
  name: string,
  conditions: FilterConditions,
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO filters (id, user_id, name, conditions) VALUES (?, ?, ?, ?)')
    .bind(id, uid, name, JSON.stringify(conditions))
    .run();
  return id;
}

export async function deleteFilter(env: Env, uid: number, id: string): Promise<boolean> {
  const res = await env.DB.prepare('DELETE FROM filters WHERE id = ? AND user_id = ?').bind(id, uid).run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Bật/tắt nhiều filter của 1 user trong một D1 batch (chỉ ảnh hưởng filter thuộc uid). */
export async function setFiltersActive(
  env: Env,
  uid: number,
  updates: { id: string; is_active: number }[],
): Promise<void> {
  const stmt = env.DB.prepare('UPDATE filters SET is_active = ? WHERE id = ? AND user_id = ?');
  for (let i = 0; i < updates.length; i += 50) {
    await env.DB.batch(updates.slice(i, i + 50).map((u) => stmt.bind(u.is_active, u.id, uid)));
  }
}

export async function updateFilter(
  env: Env,
  uid: number,
  id: string,
  patch: { name?: string; conditions?: FilterConditions; is_active?: number },
): Promise<boolean> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    vals.push(patch.name);
  }
  if (patch.conditions !== undefined) {
    sets.push('conditions = ?');
    vals.push(JSON.stringify(patch.conditions));
  }
  if (patch.is_active !== undefined) {
    sets.push('is_active = ?');
    vals.push(patch.is_active);
  }
  if (sets.length === 0) return true;
  vals.push(id, uid);
  const res = await env.DB.prepare(`UPDATE filters SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
    .bind(...vals)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

// ---------- notifications ----------
export interface NotificationRow {
  user_id: number;
  filter_id: string;
  item_id: number;
  market_name: string;
  market_value: number;
  suggested_price: number;
  above_recommended_price: number;
  currency: Currency;
  payload: string;
  /** message_id của tin nhắn Telegram đã gửi (lưu để tham chiếu). */
  message_id?: number | null;
}

export async function insertNotifications(env: Env, rows: NotificationRow[]): Promise<void> {
  const stmt = env.DB.prepare(
    `INSERT INTO notifications (user_id, filter_id, item_id, market_name, market_value, suggested_price, above_recommended_price, currency, payload, message_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const CHUNK = 9; // D1 giới hạn 100 tham số bound mỗi query -> 9 dòng × 10 = 90
  for (let i = 0; i < rows.length; i += CHUNK) {
    const batch = rows.slice(i, i + CHUNK).map((r) =>
      stmt.bind(
        r.user_id,
        r.filter_id,
        r.item_id,
        r.market_name,
        r.market_value,
        r.suggested_price,
        r.above_recommended_price,
        r.currency,
        r.payload,
        r.message_id ?? null,
      ),
    );
    await env.DB.batch(batch);
  }
}

export async function listRecentNotifications(env: Env, uid: number, limit = 10): Promise<NotificationRow[]> {
  const res = await env.DB.prepare(
    'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
  )
    .bind(uid, limit)
    .all<NotificationRow>();
  return res.results ?? [];
}

/** Snapshot khóa dedup cho toàn bộ user/item/giá, dùng một query cho cả vòng cron. */
export async function listNotificationKeys(env: Env): Promise<Set<string>> {
  const res = await env.DB.prepare(
    'SELECT user_id, item_id, market_value FROM notifications WHERE item_id IS NOT NULL',
  ).all<{ user_id: number; item_id: number; market_value: number }>();
  const keys = new Set<string>();
  for (const row of res.results ?? []) keys.add(`${row.user_id}:${row.item_id}:${row.market_value}`);
  return keys;
}

/** Đã từng gửi thông báo cho user về đúng item này với đúng giá chưa (dedup theo notifications). */
export async function hasNotification(
  env: Env,
  uid: number,
  itemId: number,
  price: number,
): Promise<boolean> {
  const row = await env.DB.prepare(
    'SELECT 1 FROM notifications WHERE user_id = ? AND item_id = ? AND market_value = ? LIMIT 1',
  )
    .bind(uid, itemId, price)
    .first();
  return !!row;
}

// ---------- sent_items (item đã thấy/gửi theo từng user + giá lần gửi) ----------

export interface SentEntry {
  user_id: number;
  item_id: number;
  price: number | null;
}

/** Map "userId:itemId" -> giá lần thông báo gần nhất (null = đã thấy nhưng chưa từng gửi). */
export async function listSentPrices(env: Env): Promise<Map<string, number | null>> {
  const res = await env.DB.prepare('SELECT user_id, item_id, price FROM sent_items').all<SentEntry>();
  const map = new Map<string, number | null>();
  for (const r of res.results ?? []) map.set(`${r.user_id}:${r.item_id}`, r.price);
  return map;
}

/** Số item đã track của 1 user (0 = user mới, cần baseline). */
export async function countSentForUser(env: Env, uid: number): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM sent_items WHERE user_id = ?')
    .bind(uid)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Đánh dấu 1 item đã gửi cho user + lưu giá tại thời điểm gửi.
 * Lần sau giá khác đi (và vẫn khớp filter) sẽ được thông báo lại.
 */
export async function markSent(env: Env, uid: number, itemId: number, price: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO sent_items (user_id, item_id, price, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, item_id) DO UPDATE SET price = excluded.price, created_at = excluded.created_at`,
  )
    .bind(uid, itemId, price, Date.now())
    .run();
}

/** Giá lần gửi gần nhất của 1 item cho user (undefined = chưa thấy, null = đã thấy nhưng chưa gửi). */
export async function getSentPrice(
  env: Env,
  uid: number,
  itemId: number,
): Promise<number | null | undefined> {
  const row = await env.DB.prepare('SELECT price FROM sent_items WHERE user_id = ? AND item_id = ?')
    .bind(uid, itemId)
    .first<{ price: number | null }>();
  if (!row) return undefined;
  return row.price;
}

/** Ghi giá quan sát cho item đã thấy nhưng chưa có giá (không gửi thông báo). */
export async function setSentPriceIfUnknown(
  env: Env,
  entries: { user_id: number; item_id: number; price: number }[],
): Promise<void> {
  const CHUNK = 40;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < entries.length; i += CHUNK) {
    for (const e of entries.slice(i, i + CHUNK)) {
      stmts.push(
        env.DB.prepare(
          'UPDATE sent_items SET price = ? WHERE user_id = ? AND item_id = ? AND price IS NULL',
        ).bind(e.price, e.user_id, e.item_id),
      );
    }
  }
  if (stmts.length > 0) await env.DB.batch(stmts);
}

/** Baseline cho user mới: đánh dấu toàn bộ market hiện tại là "đã thấy" (kèm giá hiện tại). */
export async function baselineSent(
  env: Env,
  uid: number,
  items: { id: number; price: number }[],
): Promise<void> {
  const now = Date.now();
  const CHUNK = 24; // 24 dòng × 4 tham số = 96 — D1 giới hạn 100 tham số mỗi câu lệnh
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < items.length; i += CHUNK) {
    const chunk = items.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '(?, ?, ?, ?)').join(', ');
    const args: number[] = [];
    for (const it of chunk) args.push(uid, it.id, it.price, now);
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO sent_items (user_id, item_id, price, created_at) VALUES ${placeholders}`,
      ).bind(...args),
    );
  }
  if (stmts.length > 0) await env.DB.batch(stmts);
}

/**
 * Xoá khỏi bảng các item đã biến mất khỏi market (đã bán) để bảng không phình vô hạn.
 * Giữ nguyên mọi item còn trên market — kể cả item CHƯA gửi được (deferred/failed) để
 * lần chạy sau thử lại. Consumer đánh dấu item gửi thành công; các item đó luôn nằm
 * trong market hiện tại nên không bị xoá.
 * Nếu currentIds rỗng (fetch thất bại), không xoá gì cả.
 */
export async function pruneSent(env: Env, currentIds: number[]): Promise<void> {
  if (currentIds.length === 0) {
    return;
  }
  await env.DB.prepare(
    'DELETE FROM sent_items WHERE item_id NOT IN (SELECT CAST(value AS INTEGER) FROM json_each(?))',
  )
    .bind(JSON.stringify(currentIds))
    .run();
}
