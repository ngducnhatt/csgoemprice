import type { Currency, Env, FilterConditions, FilterRow, UserRow } from './types';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    telegram_user_id INTEGER PRIMARY KEY,
    username TEXT,
    chat_id INTEGER NOT NULL,
    currency TEXT DEFAULT 'coin',
    is_active INTEGER DEFAULT 1,
    is_admin INTEGER DEFAULT 0,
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
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sent_items (
    id INTEGER PRIMARY KEY,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS login_requests (
    token_hash TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'pending',
    telegram_user_id INTEGER,
    username TEXT,
    chat_id INTEGER,
    expires_at INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_filters_user ON filters(user_id, is_active)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_u ON notifications(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_login_requests_exp ON login_requests(expires_at)`,
];

export async function initSchema(env: Env): Promise<void> {
  await env.DB.batch(SCHEMA_STATEMENTS.map((sql) => env.DB.prepare(sql)));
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

// ---------- QR login ----------
export interface LoginRequestRow {
  token_hash: string;
  status: 'pending' | 'confirmed' | 'consumed';
  telegram_user_id: number | null;
  username: string | null;
  chat_id: number | null;
  expires_at: number;
}

/** `tokenHash` = SHA-256 hex của token QR (chỉ lưu hash). */
export async function createLoginRequest(env: Env, tokenHash: string, expiresAt: number): Promise<void> {
  // Dọn token cũ để bảng không phình to.
  await env.DB.prepare('DELETE FROM login_requests WHERE expires_at < ?').bind(Date.now()).run();
  await env.DB.prepare('INSERT INTO login_requests (token_hash, status, expires_at) VALUES (?, ?, ?)')
    .bind(tokenHash, 'pending', expiresAt)
    .run();
}

export async function getLoginRequest(env: Env, tokenHash: string): Promise<LoginRequestRow | null> {
  return (
    (await env.DB.prepare(
      'SELECT token_hash, status, telegram_user_id, username, chat_id, expires_at FROM login_requests WHERE token_hash = ?',
    )
      .bind(tokenHash)
      .first<LoginRequestRow>()) ?? null
  );
}

/** Bot nhận /start login_<token>: đánh dấu đã quét (chỉ khi còn hạn & chưa dùng). */
export async function confirmLoginRequest(
  env: Env,
  tokenHash: string,
  user: { telegram_user_id: number; username?: string | null; chat_id: number },
): Promise<boolean> {
  const res = await env.DB.prepare(
    `UPDATE login_requests
        SET status = 'confirmed', telegram_user_id = ?, username = ?, chat_id = ?
      WHERE token_hash = ? AND status = 'pending' AND expires_at > ?`,
  )
    .bind(user.telegram_user_id, user.username ?? null, user.chat_id, tokenHash, Date.now())
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Đổi token QR đã xác nhận thành session (mỗi token chỉ dùng được 1 lần). */
export async function consumeLoginRequest(env: Env, tokenHash: string): Promise<LoginRequestRow | null> {
  const res = await env.DB.prepare(
    `UPDATE login_requests SET status = 'consumed' WHERE token_hash = ? AND status = 'confirmed'`,
  )
    .bind(tokenHash)
    .run();
  if ((res.meta?.changes ?? 0) === 0) return null;
  return getLoginRequest(env, tokenHash);
}

// ---------- users ----------
export async function upsertUser(
  env: Env,
  u: { telegram_user_id: number; username?: string | null; chat_id: number },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO users (telegram_user_id, username, chat_id) VALUES (?, ?, ?)
     ON CONFLICT(telegram_user_id) DO UPDATE SET username = excluded.username, chat_id = excluded.chat_id`,
  )
    .bind(u.telegram_user_id, u.username ?? null, u.chat_id)
    .run();
}

export async function getUser(env: Env, uid: number): Promise<UserRow | null> {
  return (
    (await env.DB.prepare('SELECT * FROM users WHERE telegram_user_id = ?').bind(uid).first<UserRow>()) ??
    null
  );
}

export async function listActiveUsers(env: Env): Promise<UserRow[]> {
  const res = await env.DB.prepare('SELECT * FROM users WHERE is_active = 1').all<UserRow>();
  return res.results ?? [];
}

export async function setUserCurrency(env: Env, uid: number, currency: Currency): Promise<void> {
  await env.DB.prepare('UPDATE users SET currency = ? WHERE telegram_user_id = ?').bind(currency, uid).run();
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
function parseFilter(r: { id: string; user_id: number; name: string; conditions: string; is_active: number }): FilterRow {
  let conditions: FilterConditions;
  try {
    conditions = JSON.parse(r.conditions) as FilterConditions;
  } catch {
    conditions = { discountPctMin: 0 };
  }
  return { id: r.id, user_id: r.user_id, name: r.name, conditions, is_active: r.is_active };
}

export async function listActiveFilters(env: Env): Promise<FilterRow[]> {
  const res = await env.DB.prepare('SELECT * FROM filters WHERE is_active = 1').all();
  return (res.results ?? []).map((r) => parseFilter(r as never));
}

export async function listFiltersByUser(env: Env, uid: number): Promise<FilterRow[]> {
  const res = await env.DB.prepare('SELECT * FROM filters WHERE user_id = ?').bind(uid).all();
  return (res.results ?? []).map((r) => parseFilter(r as never));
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
}

export async function insertNotifications(env: Env, rows: NotificationRow[]): Promise<void> {
  const stmt = env.DB.prepare(
    `INSERT INTO notifications (user_id, filter_id, item_id, market_name, market_value, suggested_price, above_recommended_price, currency, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const CHUNK = 10; // D1 giới hạn 100 tham số bound mỗi query -> 10 dòng × 9 = 90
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
      ),
    );
    await env.DB.batch(batch);
  }
}

export async function listRecentNotifications(env: Env, uid: number, limit = 10) {
  const res = await env.DB.prepare(
    'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
  )
    .bind(uid, limit)
    .all();
  return res.results ?? [];
}

// ---------- sent_items (track các item đã thấy/gửi để không gửi trùng) ----------

/** Số dòng hiện có trong bảng sent_items (để phát hiện lần chạy baseline đầu tiên). */
export async function countSent(env: Env): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM sent_items').first<{ n: number }>();
  return row?.n ?? 0;
}

/** Toàn bộ id đã track (≈ số item đang trên market, vài nghìn). */
export async function listSentIds(env: Env): Promise<Set<number>> {
  const res = await env.DB.prepare('SELECT id FROM sent_items').all<{ id: number }>();
  return new Set((res.results ?? []).map((r) => r.id));
}

/** Đánh dấu 1 item đã gửi (atomic, không race khi nhiều invocation ghi đồng thời). */
export async function markSent(env: Env, id: number): Promise<void> {
  await env.DB.prepare('INSERT OR IGNORE INTO sent_items (id, created_at) VALUES (?, ?)')
    .bind(id, Date.now())
    .run();
}

/** Baseline lần chạy đầu: đánh dấu toàn bộ market là "đã thấy" (bảng đang rỗng). */
export async function baselineSent(env: Env, ids: number[]): Promise<void> {
  const now = Date.now();
  const CHUNK = 45; // D1 giới hạn 100 tham số bound mỗi query -> 45 id × 2 = 90
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '(?, ?)').join(', ');
    const args: number[] = [];
    for (const id of chunk) args.push(id, now);
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO sent_items (id, created_at) VALUES ${placeholders}`).bind(...args));
  }
  await env.DB.batch(stmts);
}

/**
 * Xoá khỏi bảng các id đã biến mất khỏi market (đã bán) để bảng không phình vô hạn.
 * Giữ nguyên mọi id còn trên market — kể cả id CHƯA gửi được (deferred/failed) để
 * lần chạy sau thử lại. Consumer đánh dấu id gửi thành công; các id đó luôn nằm
 * trong market hiện tại nên không bị xoá.
 */
export async function pruneSent(env: Env, currentIds: number[]): Promise<void> {
  if (currentIds.length === 0) {
    await env.DB.prepare('DELETE FROM sent_items').run();
    return;
  }
  await env.DB.prepare(
    'DELETE FROM sent_items WHERE id NOT IN (SELECT CAST(value AS INTEGER) FROM json_each(?))',
  )
    .bind(JSON.stringify(currentIds))
    .run();
}
