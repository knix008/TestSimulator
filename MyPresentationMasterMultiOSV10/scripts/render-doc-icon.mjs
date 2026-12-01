// Renders the .spch document icon:
//   assets/document.svg → src-tauri/icons/document.png (256²), document.ico (16–256, PNG entries),
//                          document.icns (16–1024, PNG entries)
// Rasterized by headless Edge / Chrome (no image libraries); ICO / ICNS are packed here.
//   node scripts/render-doc-icon.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, page } from '../tests/e2e/cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = fs.readFileSync(path.join(root, 'assets', 'document.svg'), 'utf8');
const SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];

const browser = await launch({ width: 400, height: 300 });
let pngs;
try {
  const p = await page(browser);
  pngs = await p.eval(`(async () => {
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
    await img.decode();
    const out = {};
    for (const s of ${JSON.stringify(SIZES)}) {
      const c = document.createElement('canvas');
      c.width = s; c.height = s;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, s, s);
      out[s] = c.toDataURL('image/png').split(',')[1];
    }
    return out;
  })()`);
  p.close();
} finally { await browser.close(); }
const png = Object.fromEntries(Object.entries(pngs).map(([s, b]) => [s, Buffer.from(b, 'base64')]));

/** ICO with PNG-compressed entries (Windows Vista and later read them at every size). */
export function packIco(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(({ size, data }, i) => {
    const o = 6 + i * 16;
    head.writeUInt8(size >= 256 ? 0 : size, o);
    head.writeUInt8(size >= 256 ? 0 : size, o + 1);
    head.writeUInt8(0, o + 2); head.writeUInt8(0, o + 3);
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(data.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...entries.map((e) => e.data)]);
}
/** ICNS with PNG entries (icp4 16, icp5 32, icp6 64, ic07 128, ic08 256, ic09 512, ic10 1024). */
export function packIcns(entries) {
  const parts = entries.map(({ type, data }) => { const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(8 + data.length, 4); return Buffer.concat([h, data]); });
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8); h.write('icns', 0, 'ascii'); h.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([h, body]);
}

const icons = path.join(root, 'src-tauri', 'icons');
fs.writeFileSync(path.join(icons, 'document.png'), png[256]);
fs.writeFileSync(path.join(icons, 'document.ico'), packIco([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png[size] }))));
fs.writeFileSync(path.join(icons, 'document.icns'), packIcns([['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(([type, s]) => ({ type, data: png[s] }))));
console.log(`document icon → ${path.join(icons, 'document.png')}, document.ico, document.icns`);
