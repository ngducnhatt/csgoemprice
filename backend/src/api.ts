import { Hono } from 'hono';
import type { Currency, Env } from './types';
import { sessionSecret, signSession, verifySession } from './auth';
import { convertCoins, resolveCurrency } from './currency';
import { searchItemNames, getFreshRates } from './csgoempire';
import {
  createFilter,
  deleteFilter,
  findUserByUsername,
  getUser,
  listFiltersByUser,
  listRecentNotifications,
  setUserCurrency,
  unlinkUser,
  updateFilter,
} from './store';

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
 * Ngắt kết nối bot: bot không gửi thông báo cho user nữa và dashboard không đăng nhập
 * được cho tới khi user nhấn /start lại. Filter và tiền tệ được giữ nguyên.
 */
api.post('/api/unlink', async (c) => {
  await unlinkUser(c.env, c.get('uid'));
  return c.json({ ok: true });
});

api.get('/api/deals', async (c) => {
  const limit = Math.min(parseInt(c.req.query('limit') ?? '50', 10) || 50, 200);
  const uid = c.get('uid');
  // Tỷ giá lấy tươi từ CSGOEmpire ngay khi xem lịch sử (fallback cache nếu lỗi).
  const [deals, rates] = await Promise.all([
    listRecentNotifications(c.env, uid, limit),
    getFreshRates(c.env),
  ]);
  const round2 = (n: number): number => Math.round(n * 100) / 100;
  // Giá lưu trong notifications là coin. Mỗi thông báo quy đổi theo tiền tệ ĐÃ DÙNG
  // lúc gửi (cột currency), nên đổi tiền tệ chỉ áp dụng cho thông báo về sau.
  const mapped = deals.map((d) => {
    const cur: Currency = (d.currency as Currency) ?? 'coin';
    return {
      ...d,
      currency: resolveCurrency(cur, rates),
      market_value: round2(convertCoins(Number(d.market_value), cur, rates)),
      suggested_price: round2(convertCoins(Number(d.suggested_price), cur, rates)),
    };
  });
  return c.json({ deals: mapped });
});

export default api;
