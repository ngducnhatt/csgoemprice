import { Hono } from 'hono';
import type { Currency, Env, FilterConditions } from './types';
import { sessionSecret, signSession, verifySession } from './auth';
import { convertCoins, resolveCurrency } from './currency';
import { searchItemNames, getFreshRates } from './csgoempire';
import { getRates } from './cron';
import {
  consumeLoginChallenge,
  createFilter,
  createLoginChallenge,
  deleteFilter,
  findUserByUsername,
  getUser,
  listFiltersByUser,
  listRecentNotifications,
  setFiltersActive,
  setUserCurrency,
  unlinkUser,
  updateFilter,
} from './store';

type Ctx = { Bindings: Env; Variables: { uid: number } };

const api = new Hono<Ctx>();

// Turnstile verification
async function verifyTurnstile(env: Env, token: string, ip?: string): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Skip verification if not configured
  
  try {
    const formData = new FormData();
    formData.append('secret', secret);
    formData.append('response', token);
    if (ip) formData.append('remoteip', ip);
    
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
    });
    
    const data = await res.json() as { success?: boolean; 'error-codes'?: string[] };
    return data.success === true;
  } catch (e) {
    console.error('Turnstile verification failed:', e);
    return false;
  }
}

// Simple in-memory rate limiter per isolate (5 requests per minute per IP)
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 5;
const rateLimitMap = new Map<string, number[]>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const requests = rateLimitMap.get(ip) ?? [];
  const recent = requests.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) return false;
  recent.push(now);
  rateLimitMap.set(ip, recent);
  return true;
}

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

// Tạo challenge đăng nhập. Username chỉ dùng để tìm user; session chỉ cấp sau khi
// chính Telegram user đó mở deep-link và gửi /start kèm nonce.
api.post('/api/auth/challenge', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for') ?? 'unknown';
  if (!checkRateLimit(ip)) {
    return c.json({ error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau 1 phút.' }, 429);
  }
  const body = await c.req
    .json<{ username?: string; turnstile_token?: string }>()
    .catch(() => ({ username: '', turnstile_token: '' }));
  const raw = (body.username ?? '').trim().replace(/^@+/, '');
  if (!raw || !/^[a-zA-Z0-9_]{3,32}$/.test(raw)) {
    return c.json({ error: 'Username Telegram không hợp lệ' }, 400);
  }

  const turnstileValid = await verifyTurnstile(c.env, body.turnstile_token ?? '', ip);
  if (!turnstileValid) return c.json({ error: 'Xác minh Turnstile thất bại.' }, 400);

  const user = await findUserByUsername(c.env, raw);
  if (!user) {
    return c.json({ error: 'Không tìm thấy tài khoản. Hãy mở bot và nhấn /start trước.', code: 'not_started' }, 404);
  }
  const botUsername = c.env.TELEGRAM_BOT_USERNAME?.replace(/^@+/, '');
  if (!botUsername) return c.json({ error: 'Bot chưa cấu hình TELEGRAM_BOT_USERNAME.' }, 503);

  const challenge = await createLoginChallenge(c.env, user.telegram_user_id);
  return c.json({
    nonce: challenge.nonce,
    expiresAt: challenge.expiresAt,
    deepLink: `https://t.me/${botUsername}?start=login_${challenge.nonce}`,
  });
});

api.get('/api/auth/challenge/:nonce', async (c) => {
  const nonce = c.req.param('nonce');
  if (!/^[0-9a-f-]{36}$/i.test(nonce)) return c.json({ error: 'invalid challenge' }, 400);
  const claim = await consumeLoginChallenge(c.env, nonce);
  if (!claim) return c.json({ status: 'pending' });
  const user = await getUser(c.env, claim.userId);
  if (!user) return c.json({ status: 'pending' });
  const token = await signSession(user.telegram_user_id, sessionSecret(c.env));
  return c.json({
    status: 'verified',
    token,
    user: { id: user.telegram_user_id, username: user.username, delivery_error: user.delivery_error ?? null },
  });
});

api.get('/api/me', async (c) => {
  const user = await getUser(c.env, c.get('uid'));
  return c.json({ user });
});

api.patch('/api/me', async (c) => {
  const body = await c.req.json<{ currency?: Currency }>();
  if (body.currency !== undefined) {
    if (!(['coin', 'usd', 'eur', 'gbp'] as string[]).includes(body.currency)) {
      return c.json({ error: 'Tiền tệ không hợp lệ' }, 400);
    }
    await setUserCurrency(c.env, c.get('uid'), body.currency);
  }
  const user = await getUser(c.env, c.get('uid'));
  return c.json({ user });
});

api.get('/api/filters', async (c) => {
  const filters = await listFiltersByUser(c.env, c.get('uid'));
  return c.json({ filters });
});

api.post('/api/filters', async (c) => {
  const body = await c.req.json<{ name?: string; conditions?: Record<string, unknown> }>();
  const conditions = body.conditions as FilterConditions | undefined;
  if (conditions?.discountPctMin != null && conditions.discountPctMin < 0) {
    return c.json({ error: 'discountPctMin must be >= 0' }, 400);
  }
  const id = await createFilter(c.env, c.get('uid'), body.name || 'Filter', body.conditions as never);
  return c.json({ id });
});

// Phải khai báo TRƯỚC '/api/filters/:id', nếu không "batch" bị khớp như một id.
api.patch('/api/filters/batch', async (c) => {
  const body = await c.req.json<{ updates?: { id?: unknown; is_active?: unknown }[] }>().catch(() => null);
  const updates = Array.isArray(body?.updates) ? body.updates : null;
  if (!updates || updates.length === 0 || updates.length > 500) {
    return c.json({ error: 'updates must be 1-500 items' }, 400);
  }
  const valid: { id: string; is_active: number }[] = [];
  for (const u of updates) {
    if (typeof u.id !== 'string' || (u.is_active !== 0 && u.is_active !== 1)) {
      return c.json({ error: 'each update needs string id and is_active 0|1' }, 400);
    }
    valid.push({ id: u.id, is_active: u.is_active });
  }
  await setFiltersActive(c.env, c.get('uid'), valid);
  return c.json({ ok: true });
});

api.patch('/api/filters/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ name?: string; conditions?: Record<string, unknown>; is_active?: number }>();
  const conditions = body.conditions as FilterConditions | undefined;
  if (conditions?.discountPctMin != null && conditions.discountPctMin < 0) {
    return c.json({ error: 'discountPctMin must be >= 0' }, 400);
  }
  if (body.is_active !== undefined && body.is_active !== 0 && body.is_active !== 1) {
    return c.json({ error: 'is_active must be 0 or 1' }, 400);
  }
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
