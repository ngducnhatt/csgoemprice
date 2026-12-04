export type Currency = 'coin' | 'usd' | 'eur' | 'gbp';
export type Tri = 'any' | 'yes' | 'no';

export interface FilterConditions {
  discountPctMin: number;
  priceMin?: number | null;
  priceMax?: number | null;
  categories?: string[] | null;
  exteriors?: string[] | null;
  stattrak?: Tri;
  floatMin?: number | null;
  floatMax?: number | null;
  search?: string | null;
  hasStickers?: Tri;
  auction?: 'all_items' | 'auctions_only' | 'non_auctions_only';
}

export interface Filter {
  id: string;
  name: string;
  conditions: FilterConditions;
  is_active: number;
}

export interface User {
  telegram_user_id: number;
  username: string | null;
  chat_id: number;
  currency: Currency;
  is_active: number;
  /** Lỗi gửi Telegram gần nhất (null = gửi được). */
  delivery_error?: string | null;
  delivery_checked_at?: number | null;
}

const WORKER_URL = process.env.NEXT_PUBLIC_WORKER_URL || '';

let token: string | null = null;
if (typeof window !== 'undefined') {
  token = localStorage.getItem('csgoemprice_token');
}

export function getToken(): string | null {
  return token;
}

export function setToken(t: string | null): void {
  token = t;
  if (typeof window !== 'undefined') {
    if (t) localStorage.setItem('csgoemprice_token', t);
    else localStorage.removeItem('csgoemprice_token');
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function req<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${WORKER_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    setToken(null);
    throw new ApiError('Phiên đăng nhập hết hạn, vui lòng đăng nhập lại.', 401);
  }
  if (!res.ok) {
    let msg = `Lỗi ${res.status}`;
    let code: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (data?.error) msg = data.error;
      code = data?.code;
    } catch {
      // body không phải JSON — giữ message mặc định
    }
    throw new ApiError(msg, res.status, code);
  }
  return (await res.json()) as T;
}

export const api = {
  createLoginChallenge: (username: string, turnstileToken?: string) =>
    req<{ nonce: string; expiresAt: number; deepLink: string }>('/api/auth/challenge', 'POST', {
      username,
      turnstile_token: turnstileToken,
    }),
  pollLoginChallenge: (nonce: string) =>
    req<{ status: 'pending' | 'verified'; token?: string; user?: { id: number; username: string | null; delivery_error?: string | null } }>(
      `/api/auth/challenge/${encodeURIComponent(nonce)}`,
    ),
  me: () => req<{ user: User }>('/api/me'),
  updateMe: (b: { currency?: Currency }) => req<{ user: User }>('/api/me', 'PATCH', b),
  filters: () => req<{ filters: Filter[] }>('/api/filters'),
  createFilter: (b: { name?: string; conditions?: FilterConditions }) =>
    req<{ id: string }>('/api/filters', 'POST', b),
  updateFilter: (id: string, b: { name?: string; conditions?: FilterConditions; is_active?: number }) =>
    req<{ ok: boolean }>(`/api/filters/${id}`, 'PATCH', b),
  deleteFilter: (id: string) => req<{ ok: boolean }>(`/api/filters/${id}`, 'DELETE'),
  batchUpdateFilters: (updates: { id: string; is_active: number }[]) =>
    req<{ ok: boolean }>('/api/filters/batch', 'PATCH', { updates }),
  /** Ngắt kết nối bot: bot không gửi thông báo nữa, cần /start lại để dùng tiếp. */
  unlink: () => req<{ ok: boolean }>('/api/unlink', 'POST'),
  searchItems: (q: string) => req<{ items: string[] }>(`/api/items/search?q=${encodeURIComponent(q)}`),
};
