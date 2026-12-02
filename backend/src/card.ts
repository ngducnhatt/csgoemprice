/**
 * card.ts — render ảnh card deal giống hệt card item trên CSGOEmpire (1568×672).
 * Vẽ SVG thủ công (layout đo từ screenshot) rồi raster bằng @resvg/resvg-wasm.
 *
 * Card gốc (screenshot) là bản 2x của card 784×336 trên web:
 *  - nền trang #15161C, card bo góc r=8 tại (13,14,1535,632) nền #191A20
 *  - halo sáng (radial, tâm (483,343) — tâm vùng item) phủ gần hết card
 *  - item Steam icon: bản thumbnail 256×192 được site phóng lên (bilinear), vẽ khớp
 *    box 512×384 px tại (229,151) (tâm (485,343)); scale contain-fit
 *  - float bar + tick trắng theo wear
 *  - panel phải (957,91,540,262) r=8: Price + coin + giá, chip %, Recommended + stack + giá, nút Buy
 *  - 2 nút camera / 3D View cắt trực tiếp từ screenshot (bake nền khớp)
 */
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import wasm from '@resvg/resvg-wasm/index_bg.wasm';
import { FONT_B64, ICONS } from './card-assets';
import { convertCoins, currencySymbol, resolveCurrency } from './currency';
import type { Currency } from './types';

const W = 1568;
const H = 672;

export interface DealCardData {
  marketName: string;
  /** Giá hiện tại (coin) — hiển thị theo `currency`. */
  marketValue: number;
  /** Giá recommended (coin). */
  suggestedPrice: number;
  /** Phần trăm chênh lệch so với recommended (âm = rẻ hơn). */
  aboveRecommended: number;
  /** Float (0..1), bỏ qua nếu không có (case, sticker...). */
  wear?: number | null;
  /** Ảnh item (PNG bytes từ Steam CDN). */
  iconImage: Uint8Array;
  /** Tiền tệ hiển thị (mặc định coin). Coin dùng icon coin; USD/EUR/GBP dùng ký hiệu. */
  currency?: Currency;
  /** Tỷ giá CSGOEmpire để đổi coin -> tiền tệ. */
  rates?: Record<string, number>;
}

/* ---------- font buffers (cache, decode 1 lần) ---------- */
let fontBuffers: Uint8Array[] | null = null;
function getFontBuffers(): Uint8Array[] {
  if (!fontBuffers) {
    fontBuffers = Object.values(FONT_B64).map(b64ToBytes);
  }
  return fontBuffers;
}

let wasmReady: Promise<void> | null = null;
function ensureWasm(): Promise<void> {
  if (!wasmReady) {
    // Cho phép test ngoài worker (Node) inject module wasm qua globalThis.
    const g = globalThis as { __resvgWasm?: WebAssembly.Module };
    const input: WebAssembly.Module = g.__resvgWasm ?? wasm;
    wasmReady = initWasm(input);
  }
  return wasmReady;
}

/* ---------- helpers ---------- */
function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtAmount(n: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf;
}

function toDataUrl(buf: Uint8Array, mime: string): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    bin += String.fromCharCode(...buf.subarray(i, Math.min(i + chunk, buf.length)));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

/** Đọc kích thước PNG từ IHDR (không giải nén). Trả null nếu không parse được. */
function pngSize(buf: Uint8Array): { w: number; h: number } | null {
  if (buf.length < 26) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const w = dv.getUint32(16);
  const h = dv.getUint32(20);
  if (!w || !h || w > 8192 || h > 8192) return null;
  return { w, h };
}

/* ---------- layout (đo từ screenshot 1568×672) ---------- */

// Float bar
const BAR_X = 64;
const BAR_W = 238;
const BAR_Y = 132;
const BAR_H = 7;
const BAR_BANDS: Array<[number, number, string]> = [
  [0.0, 17 / 238, '#5DB5D3'],
  [17 / 238, 36 / 238, '#D0E355'],
  [36 / 238, 88 / 238, '#E9C54C'],
  [88 / 238, 105 / 238, '#ED9443'],
  [105 / 238, 1, '#DB5554'],
];

// Hộp vẽ item: box 4:3 (512×384 px) tâm (485,343) — khớp vị trí item trong screenshot
// (fit màu tìm được scale=1.0, top-left (229,151); icon 512×384 lấp đầy box).
const ITEM_BOX = { x: 229, y: 151, w: 512, h: 384 };
const ITEM_CX = ITEM_BOX.x + ITEM_BOX.w / 2;
const ITEM_CY = ITEM_BOX.y + ITEM_BOX.h / 2;

/* ---------- tuning (chỉ dùng để so khớp với card trên site; production không truyền) ---------- */
export interface CardTuning {
  titleSize?: number;
  titleSpacing?: number;
  floatFamily?: string;
  floatSize?: number;
  labelFamily?: string;
  labelSize?: number;
  labelSpacing?: number;
  recLabelSize?: number;
  recLabelSpacing?: number;
  priceValueSize?: number;
  chipSize?: number;
  recValueFamily?: string;
  recValueSize?: number;
}

function buildSvg(d: DealCardData, t: CardTuning = {}): string {
  const size = pngSize(d.iconImage) ?? { w: 512, h: 384 };
  const scale = Math.min(ITEM_BOX.w / size.w, ITEM_BOX.h / size.h);
  const iw = size.w * scale;
  const ih = size.h * scale;
  const ix = ITEM_CX - iw / 2;
  const iy = ITEM_CY - ih / 2;

  const tickFrac =
    typeof d.wear === 'number' && isFinite(d.wear) ? Math.min(1, Math.max(0, d.wear)) : null;

  const itemData = toDataUrl(d.iconImage, 'image/png');
  const cam = toDataUrl(b64ToBytes(ICONS.BTN_CAMERA.b64), 'image/png');
  const view3d = toDataUrl(b64ToBytes(ICONS.BTN_3D.b64), 'image/png');
  const buyBtn = toDataUrl(b64ToBytes(ICONS.BUY_BTN.b64), 'image/png');

  // Tiền tệ hiển thị: cùng logic với caption Telegram (thiếu tỷ giá -> coin).
  const cur = resolveCurrency(d.currency ?? 'coin', d.rates);
  const symbol = currencySymbol(cur);
  const conv = (coins: number) => convertCoins(coins, cur, d.rates);
  // Coin giữ icon coin/stack như site; tiền tệ khác thay icon bằng ký hiệu cùng vị trí.
  const coin = symbol ? null : toDataUrl(b64ToBytes(ICONS.COIN.b64), 'image/png');
  const stack = symbol ? null : toDataUrl(b64ToBytes(ICONS.STACK.b64), 'image/png');

  const chipText = `${d.aboveRecommended.toFixed(2)}%`;
  const priceText = fmtAmount(conv(d.marketValue));
  const recText = fmtAmount(conv(d.suggestedPrice));

  const floatFam = t.floatFamily ?? 'FlamaReg';
  const floatSize = t.floatSize ?? 22.4;

  const floatParts =
    tickFrac !== null
      ? `<g>
  <rect x="64" y="${BAR_Y}" width="${BAR_W}" height="${BAR_H}" fill="#5DB5D3"/>
  ${BAR_BANDS.map(([f0, f1, c]) =>
    `<rect x="${BAR_X + f0 * BAR_W}" y="${BAR_Y}" width="${((f1 - f0) * BAR_W).toFixed(2)}" height="${BAR_H}" fill="${c}"/>`,
  ).join('\n  ')}
  <rect x="${(BAR_X + tickFrac * BAR_W - 1).toFixed(2)}" y="${BAR_Y - 3}" width="2" height="${BAR_H + 5}" rx="1" fill="#FEFEFE"/>
  <text x="328" y="143" font-family="${floatFam}" font-size="${floatSize}" fill="#DBDBDC">~${d.wear!.toFixed(3)}</text>
</g>`
      : '';

  const labelFam = t.labelFamily ?? 'FlamaReg';
  const labelSize = t.labelSize ?? 22.4;
  const labelLs = t.labelSpacing ? ` letter-spacing="${t.labelSpacing}"` : '';
  const recLabelSize = t.recLabelSize ?? 22.3;
  const recLabelLs = ` letter-spacing="${t.recLabelSpacing ?? 0.05}"`;
  const priceValueSize = t.priceValueSize ?? 23.65;
  const recValueFam = t.recValueFamily ?? 'FlamaReg';
  const recValueSize = t.recValueSize ?? 22.25;
  const chipSize = t.chipSize ?? 19.2;
  const titleSize = t.titleSize ?? 31.8;
  const titleLs = ` letter-spacing="${t.titleSpacing ?? 0.1}"`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<radialGradient id="glow" cx="${ITEM_CX}" cy="${ITEM_CY}" r="540" gradientUnits="userSpaceOnUse">
  <stop offset="0" stop-color="#FFC880" stop-opacity="0.0115"/>
  <stop offset="0.435" stop-color="#FFC880" stop-opacity="0.0115"/>
  <stop offset="0.59" stop-color="#FFC880" stop-opacity="0.007"/>
  <stop offset="0.85" stop-color="#FFC880" stop-opacity="0.0038"/>
  <stop offset="1" stop-color="#FFC880" stop-opacity="0"/>
</radialGradient>
<clipPath id="cardClip"><rect x="13" y="14" width="1535" height="632" rx="8"/></clipPath>
</defs>
<rect width="${W}" height="${H}" fill="#15161C"/>
<g clip-path="url(#cardClip)">
  <rect x="13" y="14" width="1535" height="632" fill="#191A20"/>
  <rect x="13" y="14" width="1535" height="632" fill="url(#glow)"/>
  <image x="${ix.toFixed(1)}" y="${iy.toFixed(1)}" width="${iw.toFixed(1)}" height="${ih.toFixed(1)}" href="${itemData}"/>
</g>
<text x="64.5" y="97" font-family="FlamaSemi" font-size="${titleSize}"${titleLs} fill="#DBDBDB">${esc(d.marketName)}</text>
${floatParts}
<g>
  <rect x="957" y="91" width="540" height="262" rx="8" fill="#1D1E25"/>
  <text x="1008.5" y="169" font-family="${labelFam}" font-size="${labelSize}"${labelLs} fill="#9293A4">Price</text>
  ${symbol
    ? `<text x="1228" y="170" font-family="FlamaSemi" font-size="${priceValueSize}" fill="#DCDCDC">${esc(symbol + priceText)}</text>`
    : `<image x="1228" y="146" width="28" height="27" href="${coin}"/>
  <text x="1261" y="170" font-family="FlamaSemi" font-size="${priceValueSize}" fill="#DCDCDC">${esc(priceText)}</text>`}
  <rect x="1368" y="144" width="77.5" height="30.5" rx="5" fill="#232E2B"/>
  <text x="1378" y="167" font-family="FlamaReg" font-size="${chipSize}" fill="#56BC5B">${esc(chipText)}</text>
  <text x="1008.5" y="208" font-family="${labelFam}" font-size="${recLabelSize}"${recLabelLs} fill="#9293A4">Recommended price</text>
  ${symbol
    ? `<text x="1332" y="207" font-family="${recValueFam}" font-size="${recValueSize}" fill="#9293A4">${esc(symbol + recText)}</text>`
    : `<image x="1332" y="186" width="23" height="25" href="${stack}"/>
  <text x="1362.5" y="207" font-family="${recValueFam}" font-size="${recValueSize}" fill="#9293A4">${esc(recText)}</text>`}
  <image x="1007" y="241" width="441" height="63" href="${buyBtn}"/>
</g>
<image x="62" y="533" width="64" height="64" href="${cam}"/>
<image x="136" y="533" width="155" height="64" href="${view3d}"/>
</svg>`;
}

/** Render card deal thành PNG bytes (1568×672). */
export async function renderDealCard(d: DealCardData, tuning?: CardTuning): Promise<Uint8Array> {
  const t0 = performance.now();
  await ensureWasm();
  const t1 = performance.now();
  const svg = buildSvg(d, tuning);
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: W },
    imageRendering: 0, // optimizeQuality: upscale mượt giống trình duyệt
    font: {
      loadSystemFonts: false,
      fontBuffers: getFontBuffers(),
      defaultFontFamily: 'FlamaSemi',
    },
  });
  const t2 = performance.now();
  const png = resvg.render().asPng();
  const t3 = performance.now();
  console.log(
    `renderDealCard: init=${(t1 - t0).toFixed(1)}ms build=${(t2 - t1).toFixed(1)}ms raster=${(t3 - t2).toFixed(1)}ms size=${png.length}`,
  );
  return new Uint8Array(png);
}
