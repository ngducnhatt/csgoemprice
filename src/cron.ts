import type { CsgoItem, Env, FilterRow, UserRow } from './types';
import { fetchDeals, fetchExchangeRates } from './csgoempire';
import { fmt } from './currency';
import { filterLabel, matchItem } from './matcher';
import {
  getMeta,
  initSchema,
  insertNotifications,
  listActiveFilters,
  listActiveUsers,
  setMeta,
  type NotificationRow,
} from './store';
import { sendDeal, itemImageUrl } from './telegram';

const RATES_KEY = 'exchange_rates';
const RATES_UPDATED_KEY = 'exchange_rates_updated_at';
const SNAPSHOT_KEY = 'last_snapshot';
const RATES_TTL_MS = 24 * 60 * 60 * 1000; // refresh tỷ giá mỗi 24h

async function getRates(env: Env): Promise<Record<string, number> | undefined> {
  const raw = await getMeta(env, RATES_KEY);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { rates?: Record<string, number> };
    return parsed.rates;
  } catch {
    return undefined;
  }
}

async function refreshRatesIfStale(env: Env): Promise<void> {
  const updatedAt = await getMeta(env, RATES_UPDATED_KEY);
  const updatedMs = updatedAt ? Date.parse(updatedAt) : 0;
  if (updatedMs && Date.now() - updatedMs < RATES_TTL_MS) return;
  try {
    const data = await fetchExchangeRates(env);
    await setMeta(env, RATES_KEY, JSON.stringify(data));
    await setMeta(env, RATES_UPDATED_KEY, new Date().toISOString());
  } catch (e) {
    console.error('refreshRates failed', e);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function handleCron(env: Env): Promise<void> {
  await initSchema(env);
  await refreshRatesIfStale(env);

  const filters = await listActiveFilters(env);
  if (filters.length === 0) return;

  // Ngưỡng giảm giá nhỏ nhất mà mọi user quan tâm -> phạm vi fetch chung.
  const minDiscount = Math.min(...filters.map((f) => f.conditions.discountPctMin ?? 0));
  const priceMaxAbove = minDiscount <= 0 ? 0 : -minDiscount;

  let items: CsgoItem[];
  try {
    items = await fetchDeals(env, priceMaxAbove);
  } catch (e) {
    console.error('fetchDeals failed', e);
    return;
  }

  const prevRaw = await getMeta(env, SNAPSHOT_KEY);
  const prevSet = prevRaw ? new Set<string>(JSON.parse(prevRaw)) : null;
  const currentIds = items.map((i) => String(i.id));
  console.log(`cron: fetched ${items.length} items, prevSnapshot=${prevSet ? prevSet.size : 'none'}`);

  // Lần chạy đầu = baseline: ghi snapshot, không gửi thông báo.
  if (prevSet === null) {
    await setMeta(env, SNAPSHOT_KEY, JSON.stringify(currentIds));
    return;
  }

  const newItems = items.filter((i) => !prevSet.has(String(i.id)));
  console.log(`cron: newItems=${newItems.length}`);
  if (newItems.length === 0) {
    await setMeta(env, SNAPSHOT_KEY, JSON.stringify(currentIds));
    return;
  }

  const users = new Map<number, UserRow>((await listActiveUsers(env)).map((u) => [u.telegram_user_id, u]));
  const rates = await getRates(env);

  // Match new items với từng filter, dedup theo (user, item).
  const matches: { user: UserRow; filter: FilterRow; item: CsgoItem }[] = [];
  const seenPairs = new Set<string>();
  for (const item of newItems) {
    for (const f of filters) {
      const user = users.get(f.user_id);
      if (!user || !user.chat_id) continue; // chưa nhấn /start cho bot -> chưa gửi được
      if (!matchItem(f.conditions, item)) continue;
      const key = `${f.user_id}:${item.id}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      matches.push({ user, filter: f, item });
    }
  }

  const notifRows: NotificationRow[] = [];
  console.log(`cron: matches=${matches.length}`);
  for (const m of matches) {
    const cur = m.user.currency;
    const t0 = Date.now();
    const ok = await sendDeal(env, m.user.chat_id, {
      itemId: m.item.id,
      marketName: m.item.market_name,
      price: fmt(m.item.market_value, cur, rates),
      recommended: fmt(m.item.suggested_price, cur, rates),
      discount: `${(-m.item.above_recommended_price).toFixed(1)}%`,
      filterLabel: filterLabel(m.filter.conditions),
      iconUrl: itemImageUrl(m.item.icon_url),
      marketValue: m.item.market_value,
      suggestedPrice: m.item.suggested_price,
      aboveRecommended: m.item.above_recommended_price,
      wear: m.item.wear,
    });
    console.log(`cron: sent item=${m.item.id} ok=${ok} took=${Date.now() - t0}ms`);
    if (ok) {
      notifRows.push({
        user_id: m.user.telegram_user_id,
        filter_id: m.filter.id,
        item_id: m.item.id,
        market_name: m.item.market_name,
        market_value: m.item.market_value,
        suggested_price: m.item.suggested_price,
        above_recommended_price: m.item.above_recommended_price,
        currency: cur,
        payload: JSON.stringify(m.item),
      });
    }
    await sleep(40); // né rate-limit Telegram
  }

  if (notifRows.length > 0) await insertNotifications(env, notifRows);
  await setMeta(env, SNAPSHOT_KEY, JSON.stringify(currentIds));
}
