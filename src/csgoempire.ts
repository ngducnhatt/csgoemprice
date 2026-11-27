import type { CsgoItem, Env } from './types';

const BASE = 'https://csgoempire.com/api/v2';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

function headers(env: Env): Record<string, string> {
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

async function get<T>(path: string, env: Env, params: Params): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), { headers: headers(env) });
  if (res.status === 429) throw new Error('csgoempire_rate_limited');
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
  const byId = new Map<number, CsgoItem>();
  let page = 1;
  let lastPage = 1;
  do {
    const data = await get<ItemsResponse>('/trading/items', env, {
      page,
      per_page: perPage,
      price_max_above: priceMaxAbove,
    });
    for (const it of data.data) if (!byId.has(it.id)) byId.set(it.id, it);
    lastPage = data.last_page;
    page += 1;
  } while (page <= lastPage && page <= maxPages);

  return [...byId.values()];
}

/** Lấy 1 trang deal (dùng cho test/debug — ít request, tránh rate-limit). */
export async function fetchTopDeals(env: Env, priceMaxAbove: number, limit = 10): Promise<CsgoItem[]> {
  const data = await get<ItemsResponse>('/trading/items', env, {
    page: 1,
    per_page: limit,
    price_max_above: priceMaxAbove,
  });
  return data.data;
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
