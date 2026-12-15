// npm run icons: assets/*.svg → every icon the builds need, and the installer pictures.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { at, main, tauri } from './lib.mjs';

const render = (svg, width) => new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: true } }).render();

/** 24-bit bottom-up BMP (what NSIS expects). */
function bmp({ width, height, pixels }) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * height);
  b.write('BM', 0, 'latin1'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(width, 18); b.writeInt32LE(height, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const s = (y * width + x) * 4; const t = 54 + (height - 1 - y) * row + x * 3; b[t] = pixels[s + 2]; b[t + 1] = pixels[s + 1]; b[t + 2] = pixels[s]; }
  return b;
}

main(import.meta.url, () => {
  const icon = fs.readFileSync(at('assets', 'icon.svg'), 'utf8');
  const inner = (svg, x, y, size) => `<image x="${x}" y="${y}" width="${size}" height="${size}" href="data:image/png;base64,${render(svg, size * 4).asPng().toString('base64')}"/>`;
  fs.writeFileSync(at('assets', 'icon.png'), render(icon, 1024).asPng());
  fs.mkdirSync(at('public'), { recursive: true });
  fs.writeFileSync(at('public', 'icon.png'), render(icon, 256).asPng());
  const picture = (svg, width) => { const r = render(svg, width); return bmp({ width: r.width, height: r.height, pixels: r.pixels }); };
  fs.mkdirSync(at('src-tauri', 'windows'), { recursive: true });
  fs.writeFileSync(at('src-tauri', 'windows', 'installerHeader.bmp'), picture(`<svg xmlns="http://www.w3.org/2000/svg" width="150" height="57"><rect width="150" height="57" fill="#fff"/>${inner(icon, 100, 5, 47)}</svg>`, 150));
  fs.writeFileSync(at('src-tauri', 'windows', 'installerSidebar.bmp'), picture(`<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22b8cf"/><stop offset="1" stop-color="#3b2bb8"/></linearGradient></defs><rect width="164" height="314" fill="url(#g)"/>${inner(icon, 22, 34, 120)}<g font-family="Segoe UI, sans-serif" text-anchor="middle" fill="#fff"><text x="82" y="186" font-size="18" font-weight="bold">MyVideoEditor</text><text x="82" y="208" font-size="12">Video suite</text><text x="82" y="290" font-size="12">SHKWON</text></g></svg>`, 164));
  const icons = at('src-tauri', 'icons');
  tauri(['icon', at('assets', 'icon.png')]);
  for (const mobile of ['android', 'ios']) fs.rmSync(path.join(icons, mobile), { recursive: true, force: true });
  fs.copyFileSync(path.join(icons, 'icon.ico'), at('assets', 'icon.ico'));
  fs.copyFileSync(path.join(icons, 'icon.icns'), at('assets', 'icon.icns'));
  fs.copyFileSync(path.join(icons, '128x128@2x.png'), at('assets', 'icon-256.png'));
  for (const name of ['project', 'template']) {
    const svg = fs.readFileSync(at('assets', `${name}.svg`), 'utf8');
    fs.writeFileSync(at('assets', `${name}.png`), render(svg, 1024).asPng());
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'myvideoeditor-icon-'));
    tauri(['icon', at('assets', `${name}.png`), '--output', scratch]);
    for (const ext of ['ico', 'icns']) fs.copyFileSync(path.join(scratch, `icon.${ext}`), path.join(icons, `${name}.${ext}`));
    fs.writeFileSync(path.join(icons, `${name}.png`), render(svg, 256).asPng());
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  console.log('icons and installer pictures written');
});
