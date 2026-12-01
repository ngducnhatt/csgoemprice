import { Hono } from 'hono';
import type { Currency, Env } from './types';
import { sessionSecret, signSession, verifySession } from './auth';
import { convertCoins } from './currency';
import { searchItemNames } from './csgoempire';
import {
  createFilter,
  deleteAllNotifications,
  deleteFilter,
  deleteNotification,
  findUserByUsername,
  getMeta,
  getNotificationRef,
  getUser,
  listFiltersByUser,
  listNotificationsForDelete,
  listRecentNotifications,
  setUserCurrency,
  updateFilter,
} from './store';
import { deleteTelegramMessage } from './telegram';

type Ctx = { Bindings: Env; Variables: { uid: number } };

const api = new Hono<Ctx>();

api.use('/api/*', async (c, next) => {
  if (c.req.method === 'OPTIONS' || c.req.path.startsWith('/api/auth/')) {
    await next();
    return;
  }
  const auth = c.req.header('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const uid = token ? await verifySession(token, sessionSecret(c.env)) : null;
  if (!uid) return c.json({ error: 'unauthorized' }, 401);
  c.set('uid', uid);
  await next();
});

// Đăng nhập bằng username Telegram: chỉ chấp nhận tài khoản đã nhấn /start cho bot
// (đã có chat_id) để bot chắc chắn gửi được thông báo.
api.post('/api/auth/login', async (c) => {
  const body = await c.req
    .json<{ username?: string }>()
    .catch(() => ({ username: '' }));
  const raw = (body.username ?? '').trim().replace(/^@+/, '');
  if (!raw) return c.json({ error: 'Nhập username Telegram của bạn' }, 400);
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(raw)) {
    return c.json({ error: 'Username không hợp lệ (chỉ chữ, số, dấu _)' }, 400);
  }

  const user = await findUserByUsername(c.env, raw);
  if (!user) {
    return c.json(
      {
        error:
          'Không tìm thấy tài khoản. Mở bot Telegram và nhấn /start trước, sau đó thử lại.',
        code: 'not_started',
      },
      404,
    );
  }

  const token = await signSession(user.telegram_user_id, sessionSecret(c.env));
  return c.json({
    token,
    user: {
      id: user.telegram_user_id,
      username: user.username,
      // Có thể đã chặn bot từ trước -> dashboard hiện cảnh báo ngay sau khi đăng nhập.
      delivery_error: user.delivery_error ?? null,
    },
  });
});

api.get('/api/me', async (c) => {
  const user = await getUser(c.env, c.get('uid'));
  return c.json({ user });
});

api.patch('/api/me', async (c) => {
  const body = await c.req.json<{ currency?: Currency }>();
  if (body.currency) await setUserCurrency(c.env, c.get('uid'), body.currency);
  const user = await getUser(c.env, c.get('uid'));
  return c.json({ user });
});

api.get('/api/filters', async (c) => {
  const filters = await listFiltersByUser(c.env, c.get('uid'));
  return c.json({ filters });
});

api.post('/api/filters', async (c) => {
  const body = await c.req.json<{ name?: string; conditions?: Record<string, unknown> }>();
  const id = await createFilter(c.env, c.get('uid'), body.name || 'Filter', body.conditions as never);
  return c.json({ id });
});

api.patch('/api/filters/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ name?: string; conditions?: Record<string, unknown>; is_active?: number }>();
  const ok = await updateFilter(c.env, c.get('uid'), id, body as never);
  return c.json({ ok });
});

api.delete('/api/filters/:id', async (c) => {
  const id = c.req.param('id');
  const ok = await deleteFilter(c.env, c.get('uid'), id);
  return c.json({ ok });
});

api.get('/api/items/search', async (c) => {  const q = (c.req.query('q') ?? '').trim();
  if (q.length < 2) return c.json({ items: [] });
  try {
    return c.json({ items: await searchItemNames(c.env, q, 8) });
  } catch (e) {
    // Gợi ý chỉ là phụ trợ: lỗi/rate-limit thì trả rỗng, không làm hỏng form.
    console.error('searchItemNames failed', e);
    return c.json({ items: [] });
  }
});

/**
 * Xoá toàn bộ thông báo của user: xoá tin Telegram (nếu bot còn xoá được — Telegram
 * giới hạn 48h) rồi xoá lịch sử trên web. Trả số tin đã xoá / không xoá được.
 */
api.delete('/api/notifications', async (c) => {
  const uid = c.get('uid');
  const [user, rows] = await Promise.all([
    getUser(c.env, uid),
    listNotificationsForDelete(c.env, uid),
  ]);

  let telegramDeleted = 0;
  const chatId = user?.chat_id;
  const messageIds = rows
    .map((r) => r.message_id)
    .filter((m): m is number => typeof m === 'number');
  if (chatId) {
    const WAVE = 10; // tránh rate-limit của Telegram
    for (let i = 0; i < messageIds.length; i += WAVE) {
      const wave = await Promise.all(
        messageIds.slice(i, i + WAVE).map((messageId) => deleteTelegramMessage(c.env, chatId, messageId)),
      );
      telegramDeleted += wave.filter(Boolean).length;
    }
  }

  const removed = await deleteAllNotifications(c.env, uid);
  return c.json({
    ok: true,
    removed,
    telegramDeleted,
    // Tin có message_id nhưng bot không xoá được (thường do cũ hơn 48h).
    telegramMissing: messageIds.length - telegramDeleted,
    // Thông báo cũ (trước khi lưu message_id): chỉ xoá được trên web.
    noMessageId: rows.length - messageIds.length,
  });
});

/** Xoá 1 thông báo: xoá tin Telegram tương ứng (nếu có) rồi xoá bản ghi web. */
api.delete('/api/notifications/:id', async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.json({ error: 'invalid id' }, 400);
  const uid = c.get('uid');
  const row = await getNotificationRef(c.env, uid, id);
  if (!row) return c.json({ error: 'not found' }, 404);

  const user = await getUser(c.env, uid);
  let telegramDeleted = false;
  if (user?.chat_id && typeof row.message_id === 'number') {
    telegramDeleted = await deleteTelegramMessage(c.env, user.chat_id, row.message_id);
  }
  await deleteNotification(c.env, uid, id);
  return c.json({ ok: true, telegramDeleted });
});

api.get('/api/deals', async (c) => {
  const limit = Math.min(parseInt(c.req.query('limit') ?? '50', 10) || 50, 200);
  const uid = c.get('uid');
  const [user, deals, rawRates] = await Promise.all([
    getUser(c.env, uid),
    listRecentNotifications(c.env, uid, limit),
    getMeta(c.env, 'exchange_rates'),
  ]);
  let rates: Record<string, number> | undefined;
  try {
    rates = ((rawRates ? JSON.parse(rawRates) : undefined) as { rates?: Record<string, number> })?.rates;
  } catch {
    rates = undefined;
  }
  const cur: Currency = user?.currency ?? 'coin';
  const round2 = (n: number): number => Math.round(n * 100) / 100;
  // Giá lưu trong notifications là coin (đơn vị gốc, không phụ thuộc tiền tệ).
  // Quy đổi theo lựa chọn HIỆN TẠI của user + trả kèm `currency` hiện tại để
  // dashboard chỉ việc hiển thị ký hiệu đúng — đổi tiền tệ trên web là mọi
  // thông báo cũ tự hiển thị lại theo đơn vị mới.
  const mapped = deals.map((d) => ({
    ...d,
    currency: cur,
    market_value: round2(convertCoins(Number(d.market_value), cur, rates)),
    suggested_price: round2(convertCoins(Number(d.suggested_price), cur, rates)),
  }));
  return c.json({ deals: mapped });
});

export default api;
