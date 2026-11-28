import { Hono } from 'hono';
import type { Currency, Env } from './types';
import { randomToken, sessionSecret, sha256Hex, signSession, verifySession, verifyTelegramLogin } from './auth';
import { getBotUsername } from './telegram';
import { convertCoins } from './currency';
import { searchItemNames } from './csgoempire';
import {
  consumeLoginRequest,
  createFilter,
  createLoginRequest,
  deleteFilter,
  ensureUser,
  getLoginRequest,
  getMeta,
  getUser,
  listFiltersByUser,
  listRecentNotifications,
  setUserCurrency,
  updateFilter,
} from './store';

type Ctx = { Bindings: Env; Variables: { uid: number } };

const api = new Hono<Ctx>();

/** QR login sống 3 phút, mỗi mã chỉ dùng 1 lần. */
const QR_LOGIN_TTL_MS = 3 * 60 * 1000;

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

// Xác thực Telegram Login Widget -> cấp session token (giữ cho tương thích, dashboard mới dùng QR)
api.post('/api/auth/telegram', async (c) => {
  const body = await c.req.json<Record<string, string>>();
  const res = await verifyTelegramLogin(body, c.env.TELEGRAM_BOT_TOKEN);
  if (!res) return c.json({ error: 'invalid telegram auth' }, 401);
  await ensureUser(c.env, res.uid, res.username);
  const token = await signSession(res.uid, sessionSecret(c.env));
  return c.json({ token });
});

// ---------- QR login ----------
// 1) Dashboard xin mã -> nhận link t.me/<bot>?start=login_<token> để vẽ QR.
api.post('/api/auth/qr/start', async (c) => {
  const botUsername = await getBotUsername(c.env);
  if (!botUsername) return c.json({ error: 'Không lấy được username của bot' }, 500);

  const qrToken = randomToken(16);
  const expiresAt = Date.now() + QR_LOGIN_TTL_MS;
  await createLoginRequest(c.env, await sha256Hex(qrToken), expiresAt);

  return c.json({
    qrToken,
    url: `https://t.me/${botUsername}?start=login_${qrToken}`,
    expiresAt,
    botUsername,
  });
});

// 2) Dashboard poll: pending -> confirmed (kèm session token, chỉ trả 1 lần) | expired.
api.post('/api/auth/qr/status', async (c) => {
  const body = await c.req.json<{ token?: string }>().catch(() => ({ token: '' }));
  const qrToken = (body.token ?? '').trim();
  if (!/^[a-f0-9]{16,64}$/.test(qrToken)) return c.json({ status: 'expired' });

  const tokenHash = await sha256Hex(qrToken);
  const row = await getLoginRequest(c.env, tokenHash);
  if (!row || row.status === 'consumed') return c.json({ status: 'expired' });
  if (row.status === 'pending') {
    return c.json({ status: row.expires_at <= Date.now() ? 'expired' : 'pending' });
  }

  const consumed = await consumeLoginRequest(c.env, tokenHash);
  if (!consumed || consumed.telegram_user_id == null) return c.json({ status: 'expired' });

  await ensureUser(c.env, consumed.telegram_user_id, consumed.username);
  const token = await signSession(consumed.telegram_user_id, sessionSecret(c.env));
  return c.json({
    status: 'confirmed',
    token,
    user: { id: consumed.telegram_user_id, username: consumed.username },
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

api.get('/api/items/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  if (q.length < 2) return c.json({ items: [] });
  try {
    return c.json({ items: await searchItemNames(c.env, q, 8) });
  } catch (e) {
    // Gợi ý chỉ là phụ trợ: lỗi/rate-limit thì trả rỗng, không làm hỏng form.
    console.error('searchItemNames failed', e);
    return c.json({ items: [] });
  }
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
