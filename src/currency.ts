import type { Currency } from './types';

const SYMBOL: Record<string, string> = { usd: '$', eur: '€', gbp: '£' };

/**
 * Đổi coin -> tiền tệ đích theo đúng công thức của CSGOEmpire:
 *   amount_target = amount_coin / rates.CSGOEMPIRE_COIN * rates[target]
 */
export function convertCoins(
  coins: number,
  target: Currency,
  rates: Record<string, number> | undefined,
): number {
  if (target === 'coin' || !rates) return coins;
  const coinRate = rates['CSGOEMPIRE_COIN'];
  const targetRate = rates[target.toUpperCase()];
  if (!coinRate || !targetRate) return coins;
  return (coins / coinRate) * targetRate;
}

function round2(n: number): string {
  return (Math.round(n * 100) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function fmt(coins: number, target: Currency, rates?: Record<string, number>): string {
  const value = convertCoins(coins, target, rates);
  if (target === 'coin') return `${round2(value)} coin`;
  return `${SYMBOL[target] ?? ''}${round2(value)}`;
}
