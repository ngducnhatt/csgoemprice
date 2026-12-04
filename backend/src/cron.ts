import type { CsgoItem, Currency, Env, FilterRow, UserRow } from './types';
import {
  CsgoRateLimitError,
  csgoCooldownRemainingMs,
  fetchDeals,
  getFreshRates,
  markCsgoRateLimited,
} from './csgoempire';
import { filterLabel, matchItem } from './matcher';
import {
  baselineSent,
  getMeta,
  listActiveFilters,
  listActiveUsers,
  listNotificationKeys,
  listSentPrices,
  pruneSent,
  setSentPriceIfUnknown,
  tryAcquireLease,
} from './store';
import { itemImageUrl } from './telegram';

export const RATES_KEY = 'exchange_rates';
// Mỗi card là 1 subrequest từ scheduled() (+1 cho phase 1). Gói Free giới hạn 50
// subrequest/invocation, nên mặc định 40 để vẫn chạy được trên Free.
export const DEFAULT_MAX_CARDS_PER_RUN = 40;
export const SEND_WAVE_SIZE = 6;
export const DELIVERY_RETRY_MS = 60 * 60 * 1000;
export const PRICE_CHANGE_THRESHOLD = 0.001;

/** Tỷ giá CSGOEmpire đã cache trong D1 (cron làm tươi mỗi lần chạy trước khi gửi). */
export async function getRates(env: Env): Promise<Record<string, number> | undefined> {
  const raw = await getMeta(env, RATES_KEY);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { rates?: Record<string, number> };
    return parsed.rates;
  } catch {
    return undefined;
  }
}

/** Payload gửi cho /internal/send — mỗi card chạy trong 1 invocation riêng. */
export interface SendPayload {
  chatId: number;
  itemId: number;
  marketName: string;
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
  // Lease 55s: tránh cron phút kế tiếp tạo thêm request upstream nếu vòng trước
  // đang chậm hoặc Cloudflare giao hai scheduled invocation chồng nhau.
  if (!(await tryAcquireLease(env, 'cron_lease_until', 55_000))) return [];

  const cooldownMs = await csgoCooldownRemainingMs(env);
  if (cooldownMs > 0) {
    console.log(`cron: CSGOEmpire đang rate-limit, bỏ qua (còn ${Math.ceil(cooldownMs / 1000)}s)`);
    return [];
  }

  // Tỷ giá lấy tươi từ chính CSGOEmpire mỗi lần kiểm tra (fallback cache cũ nếu lỗi).
  await getFreshRates(env);
  if ((await csgoCooldownRemainingMs(env)) > 0) return [];

  const filters = await listActiveFilters(env);
  if (filters.length === 0) return [];

  // Ngưỡng giảm giá nhỏ nhất mà mọi user quan tâm -> phạm vi fetch chung.
  const minDiscount = Math.max(0, Math.min(...filters.map((f) => f.conditions.discountPctMin ?? 0)));
  const priceMaxAbove = minDiscount <= 0 ? 0 : -minDiscount;

  let items: CsgoItem[];
  try {
    items = await fetchDeals(env, priceMaxAbove);
  } catch (e) {
    if (e instanceof CsgoRateLimitError) {
      await markCsgoRateLimited(env, e);
      console.warn(`cron: CSGOEmpire 429, tạm dừng ${Math.ceil(e.retryAfterMs / 1000)}s`);
    } else {
      console.error('fetchDeals failed', e);
    }
    return [];
  }

  const currentIds = items.map((i) => i.id);
  console.log(`cron: fetched ${items.length} items`);

  const users = new Map<number, UserRow>((await listActiveUsers(env)).map((u) => [u.telegram_user_id, u]));
  // User từng bị chặn/chưa start: tạm bỏ qua, mỗi giờ thử lại 1 lần (nhẹ nhàng)
  // để tự phục hồi nếu họ đã mở lại bot mà không nhấn /start.
  const isDeliveryBlocked = (u: UserRow): boolean =>
    !!u.delivery_error && Date.now() - (u.delivery_checked_at ?? 0) < DELIVERY_RETRY_MS;
  let blockedSkipped = 0;

  // Trạng thái "đã thấy/gửi" + giá lần gửi gần nhất, theo từng user.
  const [sent, notifiedKeys] = await Promise.all([listSentPrices(env), listNotificationKeys(env)]);
  const baselined = new Set<number>();
  const unknown: { user_id: number; item_id: number; price: number }[] = [];

  // Một lần đọc sent_items cho toàn bộ user thay cho COUNT(*) + UPDATE theo từng user.
  // Điều này giữ số truy vấn gần như không đổi khi tăng lên 400 user.
  const trackedUsers = new Set<number>();
  for (const key of sent.keys()) trackedUsers.add(Number(key.slice(0, key.indexOf(':'))));

  for (const uid of users.keys()) {
    if (!trackedUsers.has(uid)) {
      // User mới: chụp baseline toàn bộ market hiện tại, không gửi gì.
      await baselineSent(env, uid, items.map((i) => ({ id: i.id, price: i.market_value })));
      for (const it of items) sent.set(`${uid}:${it.id}`, it.market_value);
      baselined.add(uid);
      continue;
    }

    // Dữ liệu cũ: item đã thấy nhưng chưa lưu giá -> ghi nhận giá hiện tại, không gửi.
    for (const it of items) {
      const key = `${uid}:${it.id}`;
      if (sent.get(key) === null) {
        unknown.push({ user_id: uid, item_id: it.id, price: it.market_value });
        sent.set(key, it.market_value);
      }
    }
  }
  if (unknown.length > 0) await setSentPriceIfUnknown(env, unknown);

  // Tất cả user đều vừa baseline -> chưa gửi gì lần này.
  if (users.size > 0 && baselined.size === users.size) {
    await pruneSent(env, currentIds);
    return [];
  }

  // Ứng viên gửi: MỌI item khớp filter mà user CHƯA từng nhận thông báo (kể cả item
  // đã list từ lâu). Dedup theo bảng notifications (item + giá) -> không gửi lại cùng
  // một item với cùng giá; giá đổi -> gửi lại.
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

      if (!matchItem(f.conditions, item)) continue;

      const pairKey = `${f.user_id}:${item.id}`;
      const notificationKey = `${f.user_id}:${item.id}:${price}`;
      if (seenPairs.has(pairKey)) continue;
      // Dedup theo notifications, không theo sent_items: sent_items còn dùng cho
      // baseline. Vì vậy item đã list từ lâu nhưng chưa từng gửi cho user vẫn được
      // gửi ngay nếu hiện tại thỏa filter.
      if (notifiedKeys.has(notificationKey)) continue;
      seenPairs.add(pairKey);
      notifiedKeys.add(notificationKey);
      matches.push({ user, filter: f, item });
    }
  }

  const maxCards = Math.max(1, parseInt(env.MAX_CARDS_PER_RUN ?? String(DEFAULT_MAX_CARDS_PER_RUN), 10) || DEFAULT_MAX_CARDS_PER_RUN);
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
