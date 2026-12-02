import type { Currency } from './types';

const COIN_RATE_KEY = 'CSGOEMPIRE_COIN';
const SYMBOL: Record<Exclude<Currency, 'coin'>, string> = { usd: '$', eur: '€', gbp: '£' };

/**
 * Tiền tệ thực sự dùng để hiển thị. Thiếu tỷ giá (cache chưa có / fetch lỗi) thì rơi về
 * coin — để caption Telegram và ảnh card luôn cùng đơn vị.
 */
export function resolveCurrency(target: Currency, rates: Record<string, number> | undefined): Currency {
  if (target === 'coin') return 'coin';
  return rates?.[COIN_RATE_KEY] && rates[target.toUpperCase()] ? target : 'coin';
}

/** Ký hiệu hiển thị cạnh số tiền; null = coin (dùng icon coin). */
export function currencySymbol(target: Currency): string | null {
  return target === 'coin' ? null : SYMBOL[target];
}

/**
 * Đổi coin -> tiền tệ đích theo đúng công thức của CSGOEmpire:
 *   amount_target = amount_coin / rates.CSGOEMPIRE_COIN * rates[target]
 */
export function convertCoins(coins: number, target: Currency, rates: Record<string, number> | undefined): number {
  const cur = resolveCurrency(target, rates);
  if (cur === 'coin' || !rates) return coins;
  return (coins / rates[COIN_RATE_KEY]) * rates[cur.toUpperCase()];
}

function round2(n: number): string {
  return (Math.round(n * 100) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Chuỗi giá hiển thị, vd "1,232.34 coin" hoặc "$677.10". */
export function fmt(coins: number, target: Currency, rates?: Record<string, number>): string {
  const cur = resolveCurrency(target, rates);
  const value = convertCoins(coins, cur, rates);
  if (cur === 'coin') return `${round2(value)} coin`;
  return `${currencySymbol(cur)}${round2(value)}`;
}
