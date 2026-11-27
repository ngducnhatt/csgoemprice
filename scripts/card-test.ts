/**
 * Test harness ngoài worker: render card test ra /tmp/card.png để so với screenshot.
 * Chạy: npx esbuild scripts/card-test.ts --bundle --platform=node --format=esm --outfile=/tmp/card-test.mjs && node /tmp/card-test.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';

(globalThis as unknown as { __resvgWasm: WebAssembly.Module }).__resvgWasm =
  new WebAssembly.Module(
    readFileSync(process.cwd() + '/node_modules/@resvg/resvg-wasm/index_bg.wasm'),
  );

const { renderDealCard } = await import('../src/card');

const name = process.argv[2] ?? 'AK-47 | Gold Arabesque (Battle-Scarred)';
const icon = new Uint8Array(readFileSync('/tmp/ak_thumb_256fx192f.png'));
const t0 = performance.now();
await renderDealCard({
  marketName: name,
  marketValue: 1232.34,
  suggestedPrice: 1286.06,
  aboveRecommended: -4.43,
  wear: 0.483,
  iconImage: icon,
});
const t1 = performance.now();
const png = await renderDealCard({
  marketName: name,
  marketValue: 1232.34,
  suggestedPrice: 1286.06,
  aboveRecommended: -4.43,
  wear: 0.483,
  iconImage: icon,
});
writeFileSync('/tmp/card.png', png);
console.log('wrote /tmp/card.png', png.length, 'bytes | first', (t1 - t0).toFixed(1), 'ms | second', (performance.now() - t1).toFixed(1), 'ms');
