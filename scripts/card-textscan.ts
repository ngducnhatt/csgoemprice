/**
 * card-textscan.ts — quét tổ hợp (font, size, letter-spacing, x, y) cho từng đoạn text
 * bằng cách render SVG mini với resvg và so sánh trực tiếp với crop tương ứng trong
 * screenshot. In top-5 ứng viên cho từng vùng.
 *
 * Chạy: npx esbuild scripts/card-textscan.ts --bundle --platform=node --format=esm \
 *         --outfile=/tmp/card-textscan.mjs --alias:@resvg/resvg-wasm/index_bg.wasm=./scripts/wasm-stub.ts \
 *       && node /tmp/card-textscan.mjs
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import { FONT_B64 } from '../src/card-assets';

const refPath = process.argv[2] ?? '/Users/nguyenducnhat/Desktop/Screenshot 2026-11-27 at 23.31.26.png';

(globalThis as unknown as { __resvgWasm: WebAssembly.Module }).__resvgWasm = new WebAssembly.Module(
  readFileSync(process.cwd() + '/node_modules/@resvg/resvg-wasm/index_bg.wasm'),
);
await initWasm((globalThis as unknown as { __resvgWasm: WebAssembly.Module }).__resvgWasm);

/* ---------- PNG decoder tối giản (8-bit, không interlace) ---------- */
function decodePng(buf: Uint8Array): { w: number; h: number; data: Uint8Array } {
  let pos = 8;
  let w = 0, h = 0, colorType = 0;
  const idat: Uint8Array[] = [];
  while (pos < buf.length) {
    const len = new DataView(buf.buffer, buf.byteOffset + pos, 4).getUint32(0);
    const type = String.fromCharCode(...buf.subarray(pos + 4, pos + 8));
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      w = dv.getUint32(0);
      h = dv.getUint32(4);
      colorType = data[9];
      if (data[12] !== 0) throw new Error('interlaced PNG not supported');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const raw = new Uint8Array(inflateSync(Buffer.concat(idat.map((d) => Buffer.from(d)))));
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = w * ch;
  const out = new Uint8Array(w * h * 4);
  const prev = new Uint8Array(stride);
  let rp = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[rp++];
    const row = raw.subarray(rp, rp + stride);
    rp += stride;
    const cur = new Uint8Array(row);
    if (filter === 1) {
      for (let i = ch; i < stride; i++) cur[i] = (cur[i] + cur[i - ch]) & 255;
    } else if (filter === 2) {
      for (let i = 0; i < stride; i++) cur[i] = (cur[i] + prev[i]) & 255;
    } else if (filter === 3) {
      for (let i = 0; i < stride; i++)
        cur[i] = (cur[i] + (((i >= ch ? cur[i - ch] : 0) + prev[i]) >> 1)) & 255;
    } else if (filter === 4) {
      for (let i = 0; i < stride; i++) {
        const a = i >= ch ? cur[i - ch] : 0;
        const b = prev[i];
        const c = i >= ch ? prev[i - ch] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        cur[i] = (cur[i] + pr) & 255;
      }
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (colorType === 6) {
        out[o] = cur[x * 4]; out[o + 1] = cur[x * 4 + 1]; out[o + 2] = cur[x * 4 + 2]; out[o + 3] = cur[x * 4 + 3];
      } else if (colorType === 2) {
        out[o] = cur[x * 3]; out[o + 1] = cur[x * 3 + 1]; out[o + 2] = cur[x * 3 + 2]; out[o + 3] = 255;
      } else if (colorType === 4) {
        out[o] = out[o + 1] = out[o + 2] = cur[x * 2]; out[o + 3] = cur[x * 2 + 1];
      } else {
        out[o] = out[o + 1] = out[o + 2] = cur[x]; out[o + 3] = 255;
      }
    }
    prev.set(cur);
  }
  return { w, h, data: out };
}

const ref = decodePng(new Uint8Array(readFileSync(refPath)));

function regionRgb(x0: number, y0: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = ((y0 + y) * ref.w + (x0 + x)) * 4;
      const d = (y * w + x) * 3;
      out[d] = ref.data[s];
      out[d + 1] = ref.data[s + 1];
      out[d + 2] = ref.data[s + 2];
    }
  }
  return out;
}

const fontBuffers = Object.values(FONT_B64).map((b) =>
  new Uint8Array(Buffer.from(b, 'base64')),
);

function renderStrip(
  text: string, fam: string, size: number, ls: number,
  x: number, y: number, fill: string, w: number, h: number, x0: number, y0: number, bg: [number, number, number],
): Uint8Array {
  const lsAttr = ls ? ` letter-spacing="${ls}"` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<text x="${x - x0}" y="${y - y0}" font-family="${fam}" font-size="${size}"${lsAttr} fill="${fill}">${text}</text></svg>`;
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: w },
    font: { loadSystemFonts: false, fontBuffers, defaultFontFamily: 'FlamaSemi' },
  });
  const png = decodePng(new Uint8Array(resvg.render().asPng()));
  const out = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const a = png.data[i * 4 + 3];
    const t = a / 255;
    out[i * 3] = Math.round(png.data[i * 4] * t + bg[0] * (1 - t));
    out[i * 3 + 1] = Math.round(png.data[i * 4 + 1] * t + bg[1] * (1 - t));
    out[i * 3 + 2] = Math.round(png.data[i * 4 + 2] * t + bg[2] * (1 - t));
  }
  return out;
}

function bgOf(r: Uint8Array, w: number, h: number): [number, number, number] {
  const samples: number[] = [[], [], []];
  for (let x = 0; x < w; x += 2) {
    for (const y of [0, h - 1]) {
      const d = (y * w + x) * 3;
      samples[0].push(r[d]); samples[1].push(r[d + 1]); samples[2].push(r[d + 2]);
    }
  }
  for (let y = 0; y < h; y += 2) {
    for (const x of [0, w - 1]) {
      const d = (y * w + x) * 3;
      samples[0].push(r[d]); samples[1].push(r[d + 1]); samples[2].push(r[d + 2]);
    }
  }
  const med = (a: number[]) => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; };
  return [med(samples[0]), med(samples[1]), med(samples[2])];
}

interface Target {
  name: string;
  text: string;
  fill: string;
  x0: number; y0: number; w: number; h: number;
  fams: string[];
  sizes: number[];
  lss: number[];
  xs: number[];
  ys: number[];
}

const targets: Target[] = [
  {
    name: 'rec_value', text: '1,286.06', fill: '#9293A4',
    x0: 1360, y0: 184, w: 90, h: 32,
    fams: ['FlamaMed', 'FlamaReg', 'FlamaSemi'],
    sizes: [20, 21, 22], lss: [0, 0.25, 0.5],
    xs: [1360, 1361, 1362, 1363, 1364, 1365, 1366, 1367, 1368],
    ys: [204, 205, 206, 207, 208],
  },
  {
    name: 'rec_label', text: 'Recommended price', fill: '#9293A4',
    x0: 1005, y0: 184, w: 211, h: 32,
    fams: ['FlamaMed', 'FlamaReg', 'FlamaSemi'],
    sizes: [20, 21, 22], lss: [0, 0.1, 0.2],
    xs: [1008, 1009, 1010, 1011, 1012],
    ys: [205, 206, 207, 208],
  },
  {
    name: 'price_label', text: 'Price', fill: '#9293A4',
    x0: 1005, y0: 146, w: 57, h: 28,
    fams: ['FlamaMed', 'FlamaReg', 'FlamaSemi'],
    sizes: [20, 21, 22], lss: [0, 0.1, 0.2],
    xs: [1008, 1009, 1010, 1011, 1012],
    ys: [166, 167, 168, 169],
  },
  {
    name: 'chip', text: '-4.43%', fill: '#56BC5B',
    x0: 1368, y0: 142, w: 80, h: 34,
    fams: ['FlamaMed', 'FlamaReg', 'FlamaSemi'],
    sizes: [17.5, 18, 18.5, 19], lss: [0],
    xs: [1375, 1376, 1377, 1378, 1379, 1380],
    ys: [165, 166, 167, 168],
  },
  {
    name: 'float', text: '~0.483', fill: '#DBDBDC',
    x0: 318, y0: 118, w: 84, h: 32,
    fams: ['FlamaMed', 'FlamaReg', 'FlamaSemi'],
    sizes: [20, 21, 22, 23], lss: [0],
    xs: [326, 327, 328, 329, 330, 331, 332],
    ys: [141, 142, 143, 144, 145],
  },
  {
    name: 'title', text: 'AK-47 | Gold Arabesque (Battle-Scarred)', fill: '#DBDBDB',
    x0: 40, y0: 64, w: 650, h: 46,
    fams: ['FlamaSemi', 'FlamaBold'],
    sizes: [31, 32, 33], lss: [0, 0.1, 0.2],
    xs: [62, 63, 64, 65, 66, 67, 68],
    ys: [94, 95, 96, 97, 98, 99],
  },
];

for (const t of targets) {
  const refR = regionRgb(t.x0, t.y0, t.w, t.h);
  const bg = bgOf(refR, t.w, t.h);
  const results: Array<{ ink: number; full: number; fam: string; size: number; ls: number; x: number; y: number }> = [];
  for (const fam of t.fams) {
    for (const size of t.sizes) {
      for (const ls of t.lss) {
        for (const x of t.xs) {
          for (const y of t.ys) {
            const mine = renderStrip(t.text, fam, size, ls, x, y, t.fill, t.w, t.h, t.x0, t.y0, bg);
            let full = 0, ink = 0, nink = 0;
            for (let i = 0; i < t.w * t.h; i++) {
              const d = Math.abs(refR[i * 3] - mine[i * 3]) +
                Math.abs(refR[i * 3 + 1] - mine[i * 3 + 1]) +
                Math.abs(refR[i * 3 + 2] - mine[i * 3 + 2]);
              full += d;
              const refInk = Math.abs(refR[i * 3] - bg[0]) + Math.abs(refR[i * 3 + 1] - bg[1]) + Math.abs(refR[i * 3 + 2] - bg[2]) > 45;
              const mineInk = Math.abs(mine[i * 3] - bg[0]) + Math.abs(mine[i * 3 + 1] - bg[1]) + Math.abs(mine[i * 3 + 2] - bg[2]) > 45;
              if (refInk || mineInk) {
                ink += d;
                nink++;
              }
            }
            results.push({ ink: nink ? ink / nink : 1e9, full: full / (t.w * t.h), fam, size, ls, x, y });
          }
        }
      }
    }
  }
  results.sort((a, b) => a.ink - b.ink || a.full - b.full);
  console.log(`== ${t.name} (bg=${bg.join(',')}) top:`);
  for (const r of results.slice(0, 5)) {
    console.log(`  ink=${r.ink.toFixed(2)} full=${r.full.toFixed(2)} fam=${r.fam} size=${r.size} ls=${r.ls} x=${r.x} y=${r.y}`);
  }
  const cur = results.find((r) => r.fam === (t.name === 'title' ? 'FlamaSemi' : 'FlamaMed') &&
    (t.name === 'rec_value' ? r.size === 19 && r.ls === 0 && r.x === 1370 && r.y === 205
      : t.name === 'chip' ? r.size === 18 && r.x === 1378 && r.y === 167
        : t.name === 'float' ? r.size === 22 && r.x === 329 && r.y === 143
          : t.name === 'title' ? r.size === 32 && r.ls === 0 && r.x === 66 && r.y === 97
            : r.size === 21 && r.ls === 0 && r.x === 1010 && r.y === (t.name === 'rec_label' ? 207 : 168)));
  if (cur) {
    const rank = results.indexOf(cur);
    console.log(`  current defaults rank #${rank + 1}: ink=${cur.ink.toFixed(2)} full=${cur.full.toFixed(2)}`);
  }
}
