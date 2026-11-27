/** Quét các biến thể font text để chọn combo khớp card trên site nhất. */
import { readFileSync, writeFileSync } from 'node:fs';

(globalThis as unknown as { __resvgWasm: WebAssembly.Module }).__resvgWasm =
  new WebAssembly.Module(
    readFileSync(process.cwd() + '/node_modules/@resvg/resvg-wasm/index_bg.wasm'),
  );

const { renderDealCard } = await import('../src/card');
const icon = new Uint8Array(readFileSync('/tmp/ak_thumb_256fx192f.png'));

const base = {
  marketName: 'AK-47 | Gold Arabesque (Battle-Scarred)',
  marketValue: 1232.34,
  suggestedPrice: 1286.06,
  aboveRecommended: -4.43,
  wear: 0.483,
  iconImage: icon,
};

const variants: Array<{ name: string; t?: Record<string, unknown> }> = [
  { name: 'base' },
  // labels
  { name: 'lbl_reg21', t: { labelFamily: 'FlamaReg', labelSize: 21 } },
  { name: 'lbl_reg21s5', t: { labelFamily: 'FlamaReg', labelSize: 21.5 } },
  { name: 'lbl_reg22', t: { labelFamily: 'FlamaReg', labelSize: 22 } },
  { name: 'lbl_med21s5', t: { labelSize: 21.5 } },
  { name: 'lbl_med21_ls2', t: { labelSpacing: 0.2 } },
  { name: 'lbl_reg21_ls2', t: { labelFamily: 'FlamaReg', labelSize: 21, labelSpacing: 0.2 } },
  { name: 'lbl_reg21s5_ls2', t: { labelFamily: 'FlamaReg', labelSize: 21.5, labelSpacing: 0.2 } },
  // rec value
  { name: 'rv_reg19', t: { recValueFamily: 'FlamaReg', recValueSize: 19 } },
  { name: 'rv_reg18s5', t: { recValueFamily: 'FlamaReg', recValueSize: 18.5 } },
  { name: 'rv_med18s5', t: { recValueSize: 18.5 } },
  { name: 'rv_reg19s5', t: { recValueFamily: 'FlamaReg', recValueSize: 19.5 } },
  // chip
  { name: 'chip18s5', t: { chipSize: 18.5 } },
  { name: 'chip17s5', t: { chipSize: 17.5 } },
];

for (const v of variants) {
  const png = await renderDealCard({ ...base, iconImage: icon }, v.t);
  writeFileSync(`/tmp/var_${v.name}.png`, png);
  console.log('done', v.name);
}
