import type { CsgoItem, Env } from './types';
import { getMeta, setMeta } from './store';

const BASE = 'https://csgoempire.com/api/v2';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateDeviceUuid(uuid: string): void {
  if (!UUID_REGEX.test(uuid)) {
    throw new Error('CSE_DEVICE_UUID must be a valid UUID v4');
  }
}

function headers(env: Env): Record<string, string> {
  validateDeviceUuid(env.CSE_DEVICE_UUID);
  const h: Record<string, string> = {
    'User-Agent': UA,
    Accept: 'application/json',
    'x-empire-device-identifier': env.CSE_DEVICE_UUID,
    'x-env-class': 'main',
    Origin: 'https://csgoempire.com',
    Referer: 'https://csgoempire.com/withdraw/steam/market',
  };
  if (env.CSE_API_KEY) h['Authorization'] = `Bearer ${env.CSE_API_KEY}`;
  return h;
}

type Params = Record<string, string | number | undefined>;

/**
 * API CSGOEmpire trả giá theo đơn vị 1/100 coin (vd: 24 -> 0.24 coin).
 * Chuẩn hoá ngay tại biên fetch để mọi nơi phía sau (matcher, card, Telegram,
 * dashboard) đều làm việc với đơn vị coin thật.
 */
const PRICE_UNIT = 100;

export function toCoins(it: CsgoItem): CsgoItem {
  return {
    ...it,
    market_value: it.market_value / PRICE_UNIT,
    suggested_price: it.suggested_price / PRICE_UNIT,
  };
}

/** Tài liệu CSGOEmpire: sau khi nhận 429, mọi endpoint bị chặn trong 60 giây. */
const DEFAULT_RATE_LIMIT_MS = 60_000;
const COOLDOWN_KEY = 'csgo_cooldown_until';

export class CsgoRateLimitError extends Error {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super('csgoempire_rate_limited');
    this.retryAfterMs = retryAfterMs;
  }
}

function retryAfterMs(res: Response): number {
  const sec = parseInt(res.headers.get('Retry-After') ?? '', 10);
  return Number.isFinite(sec) && sec > 0 ? sec * 1000 : DEFAULT_RATE_LIMIT_MS;
}

/** Thời gian còn lại (ms) mà CSGOEmpire còn đang chặn request sau lần 429 gần nhất. */
export async function csgoCooldownRemainingMs(env: Env): Promise<number> {
  const until = parseInt((await getMeta(env, COOLDOWN_KEY)) ?? '', 10);
  return Number.isFinite(until) ? Math.max(0, until - Date.now()) : 0;
}

/** Ghi nhận 429: lưu thời điểm mở lại để các vòng cron sau không gọi CSGOEmpire vô ích. */
export async function markCsgoRateLimited(env: Env, e: CsgoRateLimitError): Promise<void> {
  await setMeta(env, COOLDOWN_KEY, String(Date.now() + e.retryAfterMs));
}

async function get<T>(path: string, env: Env, params: Params): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), { headers: headers(env) });
  if (res.status === 429) throw new CsgoRateLimitError(retryAfterMs(res));
  if (res.status === 403) throw new Error('csgoempire_blocked_403');
  if (!res.ok) throw new Error(`csgoempire_http_${res.status}`);
  return (await res.json()) as T;
}

export interface ItemsResponse {
  success: boolean;
  current_page: number;
  last_page: number;
  total: number;
  data: CsgoItem[];
}

/**
 * Lấy toàn bộ item có above_recommended_price <= priceMaxAbove (tức là "deals").
 * per_page tối đa 2500 khi có API key, 200 nếu guest.
 */
export async function fetchDeals(env: Env, priceMaxAbove: number, maxPages = 50): Promise<CsgoItem[]> {
  const perPage = env.CSE_API_KEY ? 2500 : 200;
  // Guest endpoint chỉ cho page nhỏ: giới hạn 3 request/phút để không biến cron
  // thành một vòng quét toàn bộ market khi chưa cấu hình API key.
  const pageLimit = env.CSE_API_KEY ? maxPages : Math.min(maxPages, 3);
  const byId = new Map<number, CsgoItem>();
  let page = 1;
  let lastPage = 1;

  while (page <= pageLimit) {
    const data = await get<ItemsResponse>('/trading/items', env, {
      page,
      per_page: perPage,
      price_max_above: priceMaxAbove,
    });
    if (data.last_page === 0) break;
    for (const it of data.data) if (!byId.has(it.id)) byId.set(it.id, toCoins(it));
    lastPage = data.last_page;
    if (page >= lastPage) break;
    page += 1;
  }

  return [...byId.values()];
}

/** Lấy 1 trang deal (dùng cho test/debug — ít request, tránh rate-limit). */
export async function fetchTopDeals(env: Env, priceMaxAbove: number, limit = 10): Promise<CsgoItem[]> {
  const data = await get<ItemsResponse>('/trading/items', env, {
    page: 1,
    per_page: limit,
    price_max_above: priceMaxAbove,
  });
  return data.data.map(toCoins);
}

const nameCache = new Map<string, { at: number; items: string[] }>();
const NAME_CACHE_TTL_MS = 5 * 60 * 1000;
const NAME_CACHE_MAX = 100;

function getCacheKey(env: Env, query: string): string {
  const perPage = env.CSE_API_KEY ? 1000 : 200;
  return `${query.toLowerCase()}:${perPage}`;
}

/** Bỏ hậu tố exterior: "AK-47 | Redline (Field-Tested)" -> "AK-47 | Redline". */
const EXTERIOR_SUFFIX_RE =
  /\s*\((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\)\s*$/i;

function baseMarketName(name: string): string {
  return name.replace(EXTERIOR_SUFFIX_RE, '').trim();
}

/**
 * Gợi ý tên item cho ô "Tìm tên item" của dashboard.
 * CSGOEmpire trả danh sách listing (nhiều listing cùng tên) -> dedup + ưu tiên
 * tên bắt đầu bằng query rồi mới đến tên ngắn hơn. Tên gợi ý bỏ hậu tố
 * exterior (FN/MW/FT/WW/BS) để filter khớp mọi exterior.
 */
export async function searchItemNames(env: Env, q: string, limit = 8): Promise<string[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  const key = getCacheKey(env, query);

  const hit = nameCache.get(key);
  if (hit && Date.now() - hit.at < NAME_CACHE_TTL_MS) return hit.items.slice(0, limit);

  const perPage = env.CSE_API_KEY ? 1000 : 200;
  const data = await get<ItemsResponse>('/trading/items', env, {
    page: 1,
    // Search của CSGOEmpire là fuzzy, nhiều kết quả không liên quan lẫn lộn và có
    // thể đẩy kết quả đúng xuống trang sau -> lấy nhiều listing rồi tự lọc chặt.
    per_page: perPage,
    search: query,
  });

  // Lọc: MỌI từ khoá phải xuất hiện trong tên (vd "awp asiimov" khớp
  // "AWP | Asiimov" dù tên có " | " xen giữa). Lọc này cũng loại bỏ kết quả
  // fuzzy nhiễu của CSGOEmpire.
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matchesAll = (name: string): boolean => {
    const n = name.toLowerCase();
    return tokens.every((t) => n.includes(t));
  };

  const names = new Set<string>();
  const collect = (page: ItemsResponse): void => {
    for (const it of page.data) {
      if (it.market_name && matchesAll(it.market_name)) names.add(baseMarketName(it.market_name));
    }
  };
  collect(data);

  // Chưa đủ gợi ý -> quét thêm trang sau (nhiều query gây nhiễu lớn, kết quả
  // đúng nằm tận trang 2-3, vd "sport gloves"). Dừng sớm khi đủ hoặc hết trang.
  const maxPages = env.CSE_API_KEY ? 3 : 5;
  for (let page = 2; page <= maxPages && names.size < limit && page <= data.last_page; page++) {
    const next = await get<ItemsResponse>('/trading/items', env, {
      page,
      per_page: perPage,
      search: query,
    });
    collect(next);
  }
  const sorted = [...names].sort((a, b) => {
    const aStarts = a.toLowerCase().startsWith(query.toLowerCase()) ? 0 : 1;
    const bStarts = b.toLowerCase().startsWith(query.toLowerCase()) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.length - b.length || a.localeCompare(b);
  });

  if (nameCache.size >= NAME_CACHE_MAX) nameCache.delete(nameCache.keys().next().value as string);
  nameCache.set(key, { at: Date.now(), items: sorted });
  return sorted.slice(0, limit);
}

export interface ExchangeRates {
  base: string;
  lastUpdate: string;
  rates: Record<string, number>;
}

/** Tỷ giá do chính CSGOEmpire quyết định (base EUR, có CSGOEMPIRE_COIN). */
export async function fetchExchangeRates(env: Env): Promise<ExchangeRates> {
  return get<ExchangeRates>('/metadata/exchange-rates', env, {});
}

const RATES_KEY = 'exchange_rates';
const RATES_UPDATED_KEY = 'exchange_rates_updated_at';
// Tỷ giá không cần gọi lại theo từng vòng cron. Cache 5 phút giảm 5x request
// tới metadata endpoint trong khi vẫn đủ tươi cho việc quy đổi Telegram.
const RATES_TTL_MS = 5 * 60 * 1000;

/**
 * Lấy tỷ giá MỚI NHẤT từ chính trang CSGOEmpire mỗi lần kiểm tra thông báo
 * (không dùng cache lâu): fetch tươi, lưu lại vào D1, trả rates.
 * Fetch lỗi (rate-limit/mạng) -> rơi về bản cache gần nhất để vẫn gửi được.
 */
export async function getFreshRates(env: Env): Promise<Record<string, number> | undefined> {
  if ((await csgoCooldownRemainingMs(env)) > 0) return readCachedRates(env);
  const updatedAt = Date.parse((await getMeta(env, RATES_UPDATED_KEY)) ?? '');
  if (Number.isFinite(updatedAt) && Date.now() - updatedAt < RATES_TTL_MS) return readCachedRates(env);
  try {
    const data = await fetchExchangeRates(env);
    await setMeta(env, RATES_KEY, JSON.stringify(data));
    await setMeta(env, RATES_UPDATED_KEY, new Date().toISOString());
    return data.rates;
  } catch (e) {
    if (e instanceof CsgoRateLimitError) await markCsgoRateLimited(env, e);
    console.error('getFreshRates fetch failed, dùng cache cũ', e);
    return readCachedRates(env);
  }
}

async function readCachedRates(env: Env): Promise<Record<string, number> | undefined> {
  const raw = await getMeta(env, RATES_KEY);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { rates?: Record<string, number> };
    return parsed.rates;
  } catch {
    return undefined;
  }
}
