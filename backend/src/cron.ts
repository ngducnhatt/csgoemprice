import type { CsgoItem, Currency, Env, FilterRow, UserRow } from './types';
import { fetchDeals, fetchExchangeRates } from './csgoempire';
import { fmt } from './currency';
import { filterLabel, matchItem } from './matcher';
import {
  baselineSent,
  countSent,
  getMeta,
  listActiveFilters,
  listActiveUsers,
  listSentIds,
  pruneSent,
  setMeta,
} from './store';
import { itemImageUrl } from './telegram';

const RATES_KEY = 'exchange_rates';
const RATES_UPDATED_KEY = 'exchange_rates_updated_at';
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

/** Payload gửi cho /internal/send — mỗi card chạy trong 1 invocation riêng. */
export interface SendPayload {
  chatId: number;
  itemId: number;
  marketName: string;
  price: string;
  recommended: string;
  discount: string;
  filterLabel: string;
  iconUrl?: string;
  marketValue: number;
  suggestedPrice: number;
  aboveRecommended: number;
  wear: number | null;
  userId: number;
  filterId: string;
  currency: Currency;
  payload: string;
}

/**
 * Phase 1 của cron (chạy trong invocation kiểu request): fetch + parse + match.
 * Trả về danh sách card cần gửi — việc gửi do scheduled() fan-out qua /internal/send
 * (mỗi card = 1 invocation riêng vì render ~1-4s CPU; public-URL self-fetch chỉ hoạt
 * động từ scheduled context — từ fetch context bị guard 1042 chặn).
 */
export async function handleCron(env: Env): Promise<SendPayload[]> {
  await refreshRatesIfStale(env);

  const filters = await listActiveFilters(env);
  if (filters.length === 0) return [];

  // Ngưỡng giảm giá nhỏ nhất mà mọi user quan tâm -> phạm vi fetch chung.
  const minDiscount = Math.min(...filters.map((f) => f.conditions.discountPctMin ?? 0));
  const priceMaxAbove = minDiscount <= 0 ? 0 : -minDiscount;

  let items: CsgoItem[];
  try {
    items = await fetchDeals(env, priceMaxAbove);
  } catch (e) {
    console.error('fetchDeals failed', e);
    return [];
  }

  const currentIds = items.map((i) => i.id);
  console.log(`cron: fetched ${items.length} items`);

  // Baseline lần đầu: đánh dấu toàn bộ market là "đã thấy", không gửi gì.
  if ((await countSent(env)) === 0) {
    await baselineSent(env, currentIds);
    console.log(`cron: baseline snapshot (${currentIds.length} ids)`);
    return [];
  }

  const sent = await listSentIds(env);
  const newItems = items.filter((i) => !sent.has(i.id));
  console.log(`cron: newItems=${newItems.length}`);
  if (newItems.length === 0) {
    await pruneSent(env, currentIds);
    return [];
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

  const maxCards = Math.max(1, parseInt(env.MAX_CARDS_PER_RUN ?? '12', 10) || 12);
  console.log(`cron: matches=${matches.length} maxCards=${maxCards}`);
  if (matches.length === 0) {
    await pruneSent(env, currentIds);
    return [];
  }

  const toSend = matches.slice(0, maxCards);
  if (matches.length > toSend.length) {
    console.log(`cron: cap reached (${toSend.length}/${matches.length}), deferring rest to next run`);
  }

  // Prune trước khi gửi: id đã bán khỏi market sẽ không bao giờ được gửi. Id chưa gửi
  // được vẫn nằm ngoài sent_items nên lần chạy sau sẽ match lại và thử tiếp.
  await pruneSent(env, currentIds);

  return toSend.map((m): SendPayload => ({
    chatId: m.user.chat_id,
    itemId: m.item.id,
    marketName: m.item.market_name,
    price: fmt(m.item.market_value, m.user.currency, rates),
    recommended: fmt(m.item.suggested_price, m.user.currency, rates),
    discount: `${(-m.item.above_recommended_price).toFixed(1)}%`,
    filterLabel: filterLabel(m.filter.conditions),
    iconUrl: itemImageUrl(m.item.icon_url),
    marketValue: m.item.market_value,
    suggestedPrice: m.item.suggested_price,
    aboveRecommended: m.item.above_recommended_price,
    wear: m.item.wear,
    userId: m.user.telegram_user_id,
    filterId: m.filter.id,
    currency: m.user.currency,
    payload: JSON.stringify(m.item),
  }));
}
