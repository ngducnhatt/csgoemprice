/** Test: resvg font fallback cho ký tự ★ (U+2605) + đo chiều rộng title dài. */
import { readFileSync } from 'node:fs';
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import { FONT_B64 } from '../src/card-assets';

(globalThis as unknown as { __resvgWasm: WebAssembly.Module }).__resvgWasm = new WebAssembly.Module(
  readFileSync(process.cwd() + '/node_modules/@resvg/resvg-wasm/index_bg.wasm'),
);
await initWasm((globalThis as unknown as { __resvgWasm: WebAssembly.Module }).__resvgWasm);

const star = new Uint8Array(readFileSync('/tmp/star_arial.ttf'));
const fonts = Object.values(FONT_B64).map((b) => new Uint8Array(Buffer.from(b, 'base64')));

function render(text: string, fam: string, size: number, extraFonts: Uint8Array[]): Uint8Array {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="60" viewBox="0 0 900 60">` +
    `<text x="5" y="45" font-family="${fam}" font-size="${size}" fill="#DBDBDB">${text}</text></svg>`;
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: 900 },
    font: { loadSystemFonts: false, fontBuffers: [...fonts, ...extraFonts], defaultFontFamily: fam },
  });
  return new Uint8Array(r.render().asPng());
}

// 1) fallback test: ★ có render được không?
const withStar = render('★ Karambit | Doppler', 'FlamaSemi', 32, [star]);
const withoutStar = render('★ Karambit | Doppler', 'FlamaSemi', 32, []);
import { writeFileSync } from 'node:fs';
writeFileSync('/tmp/star_with.png', withStar);
writeFileSync('/tmp/star_without.png', withoutStar);
console.log('star test pngs written:', withStar.length, withoutStar.length);
