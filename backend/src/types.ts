export type Currency = 'coin' | 'usd' | 'eur' | 'gbp';
export type Tri = 'any' | 'yes' | 'no';
export type AuctionFilter = 'all_items' | 'auctions_only' | 'non_auctions_only';

/** Item trong response của GET /api/v2/trading/items (docs chính thức). */
export interface CsgoItem {
  id: number;
  market_name: string;
  market_value: number;          // giá hiện tại (coin)
  suggested_price: number;       // giá tham chiếu / Recommended (coin)
  above_recommended_price: number; // % chênh lệch; ÂM = thấp hơn Recommended
  type: string;                  // chuỗi chứa danh mục, vd "StatTrak™ Mil-Spec Grade Rifle"
  wear: number | null;           // float
  wear_name: string | null;      // "Field-Tested" ...
  price_is_unreliable: boolean;
  is_commodity: boolean;
  can_be_bought_with_skin_balance?: boolean;
  auction_ends_at: number | null;
  auction_highest_bid: number | null;
  auction_highest_bidder: number | null;
  auction_number_of_bids: number;
  published_at: string;
  icon_url: string;
  name_color: string;
  stickers: unknown[];
  depositor_stats?: unknown;
}

/** Điều kiện lọc của một user, lưu dạng JSON trong bảng filters. */
export interface FilterConditions {
  discountPctMin: number;           // above_recommended_price <= -X
  priceMin?: number | null;
  priceMax?: number | null;
  categories?: string[] | null;     // null = tất cả
  exteriors?: string[] | null;      // ["FN","MW","FT","WW","BS"]
  stattrak?: Tri;
  floatMin?: number | null;
  floatMax?: number | null;
  search?: string | null;
  hasStickers?: Tri;
  auction?: AuctionFilter;
}

export interface FilterRow {
  id: string;
  user_id: number;
  name: string;
  conditions: FilterConditions;
  is_active: number;
}

export interface UserRow {
  telegram_user_id: number;
  username: string | null;
  chat_id: number;
  currency: Currency;
  is_active: number;
  is_admin: number;
  /** Lỗi gửi Telegram gần nhất (null = đang gửi được). */
  delivery_error?: string | null;
  /** epoch ms của lần kiểm tra gửi gần nhất. */
  delivery_checked_at?: number | null;
}

export interface Env {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN: string;
  /** Username bot (không có @). Nếu bỏ trống sẽ tự lấy qua getMe và cache vào bảng meta. */
  TELEGRAM_BOT_USERNAME?: string;
  CSE_API_KEY?: string;
  CSE_DEVICE_UUID: string;
  DASHBOARD_URL?: string;
  SESSION_SECRET: string;
  DEBUG?: string;
  DEBUG_SECRET?: string;
  /** Turnstile secret key for captcha verification (optional). */
  TURNSTILE_SECRET_KEY?: string;
  /** Số card tối đa gửi mỗi lần cron chạy (né CPU limit). */
  MAX_CARDS_PER_RUN?: string;
  /** URL công khai của worker (scheduled() gọi lại qua public URL). */
  WORKER_URL: string;
  /** Secret bảo vệ /internal/cron và /internal/send. */
  CRON_SECRET: string;
}
