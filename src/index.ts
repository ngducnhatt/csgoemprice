import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Env } from './types';
import { handleCron } from './cron';
import { handleTelegramWebhook, sendDeal, itemImageUrl } from './telegram';
import { fetchTopDeals } from './csgoempire';
import { fmt } from './currency';
import { initSchema } from './store';
import api from './api';

const app = new Hono<{ Bindings: Env }>();

// Tự tạo bảng D1 (idempotent) — chạy 1 lần mỗi isolate.
let schemaReady = false;
app.use('*', async (c, next) => {
  if (!schemaReady) {
    await initSchema(c.env);
    schemaReady = true;
  }
  await next();
});

app.use(
  '/api/*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
  }),
);

app.get('/health', (c) => c.json({ ok: true }));

// Debug (chỉ khi DEBUG="true"): gửi 3 deal đầu tới chat_id để test luồng fetch -> gửi Telegram.
app.get('/debug/notify', async (c) => {
  if (c.env.DEBUG !== 'true') return c.json({ error: 'debug disabled' }, 403);
  const chatId = parseInt(c.req.query('chat_id') ?? '', 10);
  if (!chatId) return c.json({ error: 'chat_id required' }, 400);
  try {
    const items = await fetchTopDeals(c.env, -5, 10);
    const top = items.slice(0, 3);
    for (const it of top) {
      await sendDeal(c.env, chatId, {
        itemId: it.id,
        marketName: it.market_name,
        price: fmt(it.market_value, 'coin'),
        recommended: fmt(it.suggested_price, 'coin'),
        discount: `${(-it.above_recommended_price).toFixed(1)}%`,
        filterLabel: 'TEST',
        iconUrl: itemImageUrl(it.icon_url),
        marketValue: it.market_value,
        suggestedPrice: it.suggested_price,
        aboveRecommended: it.above_recommended_price,
        wear: it.wear,
      });
    }
    return c.json({ sent: top.map((i) => i.market_name) });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

app.post('/telegram', async (c) => {
  const body = await c.req.json();
  await handleTelegramWebhook(c.env, body);
  return c.json({ ok: true });
});

app.route('/', api);

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(handleCron(env));
  },
};
