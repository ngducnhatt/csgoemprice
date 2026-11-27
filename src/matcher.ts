import type { CsgoItem, FilterConditions } from './types';

// Sắp từ dài -> ngắn để "Sniper Rifle" khớp trước "Rifle".
const CATEGORY_KEYWORDS = [
  'Sniper Rifle',
  'Machinegun',
  'Music Kit',
  'Shotgun',
  'Keychain',
  'Container',
  'Sticker',
  'Gloves',
  'Knife',
  'Rifle',
  'Pistol',
  'SMG',
  'Agent',
  'Charm',
  'Patch',
  'Pass',
];

export function categoryFromType(type: string | undefined): string | null {
  if (!type) return null;
  const t = type.toLowerCase();
  for (const kw of CATEGORY_KEYWORDS) {
    if (t.includes(kw.toLowerCase())) return kw;
  }
  return null;
}

export function isStatTrak(item: CsgoItem): boolean {
  return (
    item.market_name.startsWith('StatTrak™') ||
    (item.type ? item.type.toLowerCase().includes('stattrak') : false)
  );
}

const EXTERIOR_MAP: Record<string, string> = {
  'Factory New': 'FN',
  'Minimal Wear': 'MW',
  'Field-Tested': 'FT',
  'Well-Worn': 'WW',
  'Battle-Scarred': 'BS',
};

export function exteriorOf(item: CsgoItem): string | null {
  if (item.wear_name) return EXTERIOR_MAP[item.wear_name] ?? null;
  const m = item.market_name.match(/\(([^()]+)\)\s*$/);
  if (m) return EXTERIOR_MAP[m[1]] ?? null;
  return null;
}

export function hasStickers(item: CsgoItem): boolean {
  return Array.isArray(item.stickers) && item.stickers.length > 0;
}

export function isAuction(item: CsgoItem): boolean {
  return (
    item.auction_number_of_bids > 0 ||
    item.auction_highest_bidder != null ||
    item.auction_highest_bid != null
  );
}

export function matchItem(c: FilterConditions, item: CsgoItem): boolean {
  if (item.price_is_unreliable) return false;
  if (!(item.market_value > 0)) return false;

  const discountMin = c.discountPctMin ?? 0;
  if (!(item.above_recommended_price <= -discountMin)) return false;

  if (c.priceMin != null && item.market_value < c.priceMin) return false;
  if (c.priceMax != null && item.market_value > c.priceMax) return false;

  if (c.categories && c.categories.length > 0) {
    const cat = categoryFromType(item.type);
    if (!cat || !c.categories.map((x) => x.toLowerCase()).includes(cat.toLowerCase())) return false;
  }

  if (c.exteriors && c.exteriors.length > 0) {
    const ext = exteriorOf(item);
    if (!ext || !c.exteriors.map((x) => x.toUpperCase()).includes(ext.toUpperCase())) return false;
  }

  if (c.stattrak && c.stattrak !== 'any') {
    const st = isStatTrak(item);
    if (c.stattrak === 'yes' && !st) return false;
    if (c.stattrak === 'no' && st) return false;
  }

  if (c.floatMin != null && item.wear != null && item.wear < c.floatMin) return false;
  if (c.floatMax != null && item.wear != null && item.wear > c.floatMax) return false;

  if (c.search && !item.market_name.toLowerCase().includes(c.search.toLowerCase())) return false;

  if (c.hasStickers && c.hasStickers !== 'any') {
    const hs = hasStickers(item);
    if (c.hasStickers === 'yes' && !hs) return false;
    if (c.hasStickers === 'no' && hs) return false;
  }

  if (c.auction && c.auction !== 'all_items') {
    const au = isAuction(item);
    if (c.auction === 'auctions_only' && !au) return false;
    if (c.auction === 'non_auctions_only' && au) return false;
  }

  return true;
}

export function filterLabel(c: FilterConditions): string {
  const parts: string[] = [`giảm ≥ ${c.discountPctMin ?? 0}%`];
  if (c.priceMin != null || c.priceMax != null) {
    parts.push(`giá ${c.priceMin ?? 0}-${c.priceMax ?? '∞'}`);
  }
  if (c.categories?.length) parts.push(c.categories.join('/'));
  if (c.search) parts.push(`"${c.search}"`);
  return parts.join(' · ');
}
