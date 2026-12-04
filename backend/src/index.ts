import { Hono } from 'hono';
import type { Currency, Env } from './types';
import { getRates, handleCron, type SendPayload, SEND_WAVE_SIZE } from './cron';
import { handleTelegramWebhook, sendDeal, itemImageUrl } from './telegram';
import { fetchTopDeals } from './csgoempire';
import { resolveCurrency } from './currency';
import { initSchema, getMeta, setMeta, insertNotifications, markSent, setUserDelivery, clearUserDelivery } from './store';
import { renderDealCard } from './card';
import api from './api';

const app = new Hono<{ Bindings: Env }>();

function hasSecret(provided: string | undefined, expected: string | undefined): boolean {
  return Boolean(expected) && Boolean(provided) && provided === expected;
}

// Khởi tạo schema D1 (idempotent) — chạy khi cần thiết.
app.use('*', async (c, next) => {
  await initSchema(c.env);
  await next();
});

// Custom CORS middleware with dynamic origin from env
app.use('/api/*', async (c, next) => {
  const allowedOrigin = c.env.DASHBOARD_URL ? new URL(c.env.DASHBOARD_URL).origin : '*';
  const origin = c.req.header('Origin') ?? '';
  
  // Set CORS headers for all responses
  if (allowedOrigin === '*') {
    c.header('Access-Control-Allow-Origin', origin || '*');
  } else if (origin && origin === allowedOrigin) {
    c.header('Access-Control-Allow-Origin', origin);
  } else {
    // Still set the allowed origin for preflight to work
    c.header('Access-Control-Allow-Origin', allowedOrigin);
  }
  
  c.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  c.header('Access-Control-Allow-Credentials', 'true');
  c.header('Access-Control-Max-Age', '86400');
  
  if (c.req.method === 'OPTIONS') {
    return c.newResponse(null, 204);
  }
  
  await next();
});

app.get('/health', (c) => c.json({ ok: true }));

// Debug (chỉ khi DEBUG_SECRET được set): gửi 3 deal đầu tới chat_id để test luồng fetch -> gửi Telegram.
app.get('/debug/notify', async (c) => {
  if (c.env.DEBUG !== 'true' || !hasSecret(c.req.query('secret'), c.env.DEBUG_SECRET)) return c.json({ error: 'debug disabled' }, 403);
  const chatId = parseInt(c.req.query('chat_id') ?? '', 10);
  if (!chatId) return c.json({ error: 'chat_id required' }, 400);
  try {
    const items = await fetchTopDeals(c.env, -5, 10);
    const top = items.slice(0, 3);
    const rates = await getRates(c.env);
    const currency = (c.req.query('currency') ?? 'coin') as Currency;
    for (const it of top) {
      await sendDeal(c.env, chatId, {
        itemId: it.id,
        marketName: it.market_name,
        currency,
        rates,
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

// Debug (chỉ khi DEBUG_SECRET được set): đốt CPU theo từng tick (mỗi tick ~2M vòng lặp) để
// đo ngân sách CPU thực tế của invocation — xem wrangler tail để biết chết ở tick nào.
app.get('/debug/cpuburn', async (c) => {
  if (c.env.DEBUG !== 'true' || !hasSecret(c.req.query('secret'), c.env.DEBUG_SECRET)) return c.json({ error: 'debug disabled' }, 403);
  const n = Math.min(parseInt(c.req.query('n') ?? '30', 10) || 30, 300);
  const k = Math.min(parseInt(c.req.query('k') ?? '2', 10) || 2, 20); // triệu vòng/tick
  let acc = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = 0; j < k * 1_000_000; j++) acc += j;
    console.log(`cpuburn: tick ${i}/${n} k=${k} acc=${acc}`);
    await new Promise((r) => setTimeout(r, 1));
  }
  return c.json({ ticks: n, k, acc });
});

// Debug (chỉ khi DEBUG_SECRET được set): render đúng 1 card, đo từ phía client bằng curl -w time_total.
app.get('/debug/render1', async (c) => {
  if (c.env.DEBUG !== 'true' || !hasSecret(c.req.query('secret'), c.env.DEBUG_SECRET)) return c.json({ error: 'debug disabled' }, 403);
  const items = await fetchTopDeals(c.env, 0, 10);
  const it = items.find((i) => i.icon_url) ?? items[0];
  const iconUrl = itemImageUrl(it.icon_url);
  const res = await fetch(iconUrl!, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const icon = new Uint8Array(await res.arrayBuffer());
  const png = await renderDealCard({
    marketName: it.market_name,
    marketValue: it.market_value,
    suggestedPrice: it.suggested_price,
    aboveRecommended: it.above_recommended_price,
    wear: it.wear,
    iconImage: icon,
  });
  return c.json({ ok: true, size: png.length, iconBytes: icon.length });
});

// Debug (chỉ khi DEBUG_SECRET được set): đo giới hạn wall-clock của waitUntil trong invocation kiểu
// request — log tick mỗi 5s, xem wrangler tail để biết nó sống được bao lâu.
app.get('/debug/wt', async (c) => {
  if (c.env.DEBUG !== 'true' || !hasSecret(c.req.query('secret'), c.env.DEBUG_SECRET)) return c.json({ error: 'debug disabled' }, 403);
  c.executionCtx.waitUntil(
    (async () => {
      for (let i = 0; i < 24; i++) {
        console.log(`wt: fetch-context tick ${i}`);
        await new Promise((r) => setTimeout(r, 5000));
      }
    })(),
  );
  return c.json({ ok: true });
});

// Debug (chỉ khi DEBUG_SECRET được set): đo CPU thực tế của từng phần trong luồng cron.
app.get('/debug/perf', async (c) => {
  if (c.env.DEBUG !== 'true' || !hasSecret(c.req.query('secret'), c.env.DEBUG_SECRET)) return c.json({ error: 'debug disabled' }, 403);
  const out: Record<string, unknown> = {};

  // 0) Control: vòng lặp thuần CPU để xác minh đồng hồ + tốc độ CPU.
  let x = 0;
  const c0 = Date.now();
  for (let i = 0; i < 2_000_000; i++) x += i;
  out.control2m = Date.now() - c0;
  out.controlVal = x;

  // 1) Fetch items qua đúng helper (giống cron).
  const t0 = Date.now();
  const items = await fetchTopDeals(c.env, 0, 2500);
  out.itemsFetchTotal = Date.now() - t0;
  out.itemsCount = items.length;

  // 2) Parse test: stringify lại payload rồi parse (CPU parse thuần).
  const big = JSON.stringify(items);
  out.jsonBytes = big.length;
  const t2 = Date.now();
  const parsed = JSON.parse(big) as unknown[];
  out.reparse = Date.now() - t2;
  out.reparseCount = parsed.length;

  // 3) Render 5 card liên tiếp với 1 icon thật.
  const it = items.find((i) => i.icon_url) ?? items[0];
  const iconUrl = itemImageUrl(it.icon_url);
  const res = await fetch(iconUrl!, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const icon = new Uint8Array(await res.arrayBuffer());
  const perRender: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t = Date.now();
    await renderDealCard({
      marketName: it.market_name,
      marketValue: it.market_value,
      suggestedPrice: it.suggested_price,
      aboveRecommended: it.above_recommended_price,
      wear: it.wear,
      iconImage: icon,
    });
    perRender.push(Date.now() - t);
  }
  out.renderTimes = perRender;
  out.renderTotal = perRender.reduce((a, b) => a + b, 0);

  // 4) D1 read + write.
  const t1 = Date.now();
  await getMeta(c.env, 'perf_test');
  out.d1Read = Date.now() - t1;
  const t2b = Date.now();
  await setMeta(c.env, 'perf_test', String(Date.now()));
  out.d1Write = Date.now() - t2b;

  return c.json(out);
});

app.post('/telegram', async (c) => {
  const body = await c.req.json();
  await handleTelegramWebhook(c.env, body);
  return c.json({ ok: true });
});

// Điểm vào thật của luồng cron (được scheduled() gọi qua subrequest public URL —
// chỉ public-URL self-fetch từ scheduled context mới qua được guard 1042).
// Chạy phase 1 (fetch/parse/match) rồi trả về danh sách card cho scheduled() fan-out.
app.get('/internal/cron', async (c) => {
  if (!hasSecret(c.req.header('x-cron-secret') ?? undefined, c.env.CRON_SECRET)) return c.json({ error: 'forbidden' }, 403);
  try {
    const jobs = await handleCron(c.env);
    return c.json({ ok: true, count: jobs.length, jobs });
  } catch (e) {
    return c.json({ error: e instanceof Error ? (e.stack ?? e.message) : String(e) }, 500);
  }
});

// Gửi 1 card deal trong invocation riêng (render ~1-4s CPU, mỗi invocation có
// ngân sách CPU riêng nên không thể gộp nhiều card vào 1 invocation).
app.post('/internal/send', async (c) => {
  if (!hasSecret(c.req.header('x-cron-secret') ?? undefined, c.env.CRON_SECRET)) return c.json({ error: 'forbidden' }, 403);
  const b = (await c.req.json()) as SendPayload;
  if (!b.chatId || !b.itemId) return c.json({ error: 'invalid payload' }, 400);
  // Tỷ giá & tiền tệ lấy lúc gửi -> caption và ảnh card luôn khớp với lựa chọn hiện tại.
  const rates = await getRates(c.env);
  const currency = resolveCurrency(b.currency, rates);
  const res = await sendDeal(c.env, b.chatId, {
    itemId: b.itemId,
    marketName: b.marketName,
    currency,
    rates,
    discount: b.discount,
    filterLabel: b.filterLabel,
    iconUrl: b.iconUrl,
    marketValue: b.marketValue,
    suggestedPrice: b.suggestedPrice,
    aboveRecommended: b.aboveRecommended,
    wear: b.wear,
  });
  if (res.ok) {
    await insertNotifications(c.env, [
      {
        user_id: b.userId,
        filter_id: b.filterId,
        item_id: b.itemId,
        market_name: b.marketName,
        market_value: b.marketValue,
        suggested_price: b.suggestedPrice,
        above_recommended_price: b.aboveRecommended,
        // Lưu tiền tệ thực đã dùng để hiển thị: thông báo cũ giữ nguyên đơn vị lúc gửi.
        currency,
        payload: b.payload,
        message_id: res.messageId,
      },
    ]);
    await markSent(c.env, b.userId, b.itemId, b.marketValue);
    await clearUserDelivery(c.env, b.userId);
  } else {
    // Chỉ lưu cảnh báo khi lỗi do phía user (chặn bot / chưa start / bị khoá).
    // Lỗi mạng tạm thời thì để cron thử lại ngay vòng sau, không hiện cảnh báo.
    if (res.blocked) {
      await setUserDelivery(c.env, b.userId, res.error ?? 'Không gửi được tin nhắn Telegram.');
    }
    console.error(`send: item=${b.itemId} user=${b.userId} blocked=${res.blocked ? 1 : 0} error=${res.error ?? 'unknown'}`);
  }
  return c.json({ ok: res.ok });
});

app.route('/', api);

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Cron trigger: phase 1 (fetch/parse/match) qua subrequest public URL tới chính worker.
    // Sau đó fan-out mỗi card là 1 subrequest /internal/send riêng — mỗi child là một
    // invocation độc lập trên edge (render ~1-4s CPU nên không thể gộp nhiều card trong
    // 1 invocation; child public URL không bị cancel khi invocation cha kết thúc).
    // Lưu ý: public-URL self-fetch CHỈ hoạt động từ scheduled context; từ fetch context
    // Cloudflare chặn bằng guard "Worker called itself" (lỗi 1042).
    ctx.waitUntil(
      (async () => {
        try {
          const res = await fetch(`${env.WORKER_URL}/internal/cron`, {
            headers: { 'x-cron-secret': env.CRON_SECRET },
          });
          if (!res.ok) {
            console.error(`cron: phase1 failed ${res.status}`, (await res.text()).slice(0, 300));
            return;
          }
          const data = (await res.json().catch(() => null)) as { jobs?: SendPayload[] } | null;
          const jobs = data?.jobs ?? [];
          if (jobs.length === 0) return;
          console.log(`cron: fanning out ${jobs.length} cards`);
          let okCount = 0;
          for (let i = 0; i < jobs.length; i += SEND_WAVE_SIZE) {
            const wave = jobs.slice(i, i + SEND_WAVE_SIZE).map(async (job) => {
              try {
                const r = await fetch(`${env.WORKER_URL}/internal/send`, {
                  method: 'POST',
                  headers: {
                    'content-type': 'application/json',
                    'x-cron-secret': env.CRON_SECRET,
                  },
                  body: JSON.stringify(job),
                });
                if (!r.ok) {
                  console.error(`cron: send http=${r.status} item=${job.itemId}`, (await r.text()).slice(0, 200));
                  return;
                }
                const b = (await r.json().catch(() => ({}))) as { ok?: boolean };
                if (b.ok) okCount += 1;
                else console.error(`cron: sendDeal failed item=${job.itemId}`);
              } catch (e) {
                console.error(`cron: send fetch error item=${job.itemId}`, e);
              }
            });
            await Promise.all(wave);
          }
          console.log(`cron: fan-out done ok=${okCount}/${jobs.length}`);
        } catch (e) {
          console.error('cron: wrapper error', e);
        }
      })(),
    );
  },
};
