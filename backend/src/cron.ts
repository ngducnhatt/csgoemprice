import type { CsgoItem, Currency, Env, FilterRow, UserRow } from './types';
import { fetchDeals, fetchExchangeRates } from './csgoempire';
import { fmt } from './currency';
import { filterLabel, matchItem } from './matcher';
import {
  baselineSent,
  countSentForUser,
  getMeta,
  listActiveFilters,
  listActiveUsers,
  listSentPrices,
  pruneSent,
  setMeta,
  setSentPriceIfUnknown,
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

  const users = new Map<number, UserRow>((await listActiveUsers(env)).map((u) => [u.telegram_user_id, u]));
  // User từng bị chặn/chưa start: tạm bỏ qua, mỗi giờ thử lại 1 lần (nhẹ nhàng)
  // để tự phục hồi nếu họ đã mở lại bot mà không nhấn /start.
  const DELIVERY_RETRY_MS = 60 * 60 * 1000;
  const isDeliveryBlocked = (u: UserRow): boolean =>
    !!u.delivery_error && Date.now() - (u.delivery_checked_at ?? 0) < DELIVERY_RETRY_MS;
  let blockedSkipped = 0;

  // Trạng thái "đã thấy/gửi" + giá lần gửi gần nhất, theo từng user.
  const sent = await listSentPrices(env);
  const baselined = new Set<number>();

  for (const uid of users.keys()) {
    const tracked = await countSentForUser(env, uid);
    if (tracked === 0) {
      // User mới: chụp baseline toàn bộ market hiện tại, không gửi gì.
      await baselineSent(
        env,
        uid,
        items.map((i) => ({ id: i.id, price: i.market_value })),
      );
      for (const it of items) sent.set(`${uid}:${it.id}`, it.market_value);
      baselined.add(uid);
      console.log(`cron: baseline snapshot cho user ${uid} (${items.length} items)`);
      continue;
    }

    // Dữ liệu cũ: item đã thấy nhưng chưa lưu giá -> ghi nhận giá hiện tại, không gửi.
    const unknown: { user_id: number; item_id: number; price: number }[] = [];
    for (const it of items) {
      const key = `${uid}:${it.id}`;
      if (sent.get(key) === null) {
        unknown.push({ user_id: uid, item_id: it.id, price: it.market_value });
        sent.set(key, it.market_value);
      }
    }
    if (unknown.length > 0) await setSentPriceIfUnknown(env, unknown);
  }

  // Tất cả user đều vừa baseline -> chưa gửi gì lần này.
  if (users.size > 0 && baselined.size === users.size) {
    await pruneSent(env, currentIds);
    return [];
  }

  const rates = await getRates(env);

  // Ứng viên gửi: item chưa từng gửi cho user, HOẶC giá đã thay đổi so với lần gửi
  // gần nhất (và vẫn khớp filter) -> cho thông báo lại.
  const matches: { user: UserRow; filter: FilterRow; item: CsgoItem }[] = [];
  const seenPairs = new Set<string>();
  for (const item of items) {
    const price = item.market_value;
    for (const f of filters) {
      const user = users.get(f.user_id);
      if (!user || !user.chat_id) continue; // chưa nhấn /start cho bot -> chưa gửi được
      if (isDeliveryBlocked(user)) {
        blockedSkipped += 1;
        continue;
      }
      if (baselined.has(user.telegram_user_id)) continue;

      const key = `${f.user_id}:${item.id}`;
      const prevPrice = sent.get(key);
      // Đã gửi với đúng giá này -> bỏ qua. Giá khác (hoặc chưa từng gửi) -> xét tiếp.
      if (prevPrice != null && Math.abs(prevPrice - price) < 0.001) continue;

      if (!matchItem(f.conditions, item)) continue;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      matches.push({ user, filter: f, item });
    }
  }

  const maxCards = Math.max(1, parseInt(env.MAX_CARDS_PER_RUN ?? '12', 10) || 12);
  console.log(`cron: matches=${matches.length} maxCards=${maxCards} blockedSkipped=${blockedSkipped}`);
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
