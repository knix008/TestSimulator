// Renders the suite's icon into everything the build needs (npm run build:icons):
//   assets/icon.svg → assets/icon.png (1024²), src-tauri/icons/* (via `tauri icon`),
//                     launcher/img/icon.png (the start screen), installer BMPs
//                     (src-tauri/windows/installerHeader.bmp 150×57, installerSidebar.bmp 164×314)
// The four programs keep their own icons (apps/*/assets).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './lib/browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = fs.readFileSync(path.join(root, 'assets', 'icon.svg'), 'utf8');
const b64 = (text) => Buffer.from(text).toString('base64');

const browser = await launchBrowser();
let images;
try {
  images = await browser.page.evaluate(`(async () => {
    const image = new Image(); image.src = 'data:image/svg+xml;base64,${b64(svg)}'; await image.decode();
    const make = (width, height, draw, raw = false) => {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      draw(context);
      return { width, height, png: canvas.toDataURL('image/png'), rgba: raw ? Array.from(context.getImageData(0, 0, width, height).data) : null };
    };
    const icon = make(1024, 1024, (c) => c.drawImage(image, 0, 0, 1024, 1024));
    const small = make(256, 256, (c) => c.drawImage(image, 0, 0, 256, 256));
    const header = make(150, 57, (c) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, 150, 57); c.drawImage(image, 100, 5, 47, 47); }, true);
    const sidebar = make(164, 314, (c) => {
      const fill = c.createLinearGradient(0, 0, 164, 314);
      fill.addColorStop(0, '#8f9cff'); fill.addColorStop(1, '#2a2394');
      c.fillStyle = fill; c.fillRect(0, 0, 164, 314);
      c.drawImage(image, 22, 34, 120, 120);
      c.fillStyle = '#ffffff'; c.textAlign = 'center';
      c.font = 'bold 19px Segoe UI, sans-serif'; c.fillText('MyOfficeWorks', 82, 186);
      c.font = '12px Segoe UI, sans-serif'; c.fillStyle = 'rgba(255,255,255,0.85)';
      c.fillText('MyDocs · MySpeechMaster', 82, 210); c.fillText('MyChartMaster', 82, 226);
      c.fillText('SHKWON', 82, 290);
    }, true);
    return { icon: icon.png, small: small.png, header, sidebar };
  })()`);
} finally {
  await browser.close();
}

/** 24-bit bottom-up BMP, the format NSIS expects. */
function bmp({ width, height, rgba }) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const buffer = Buffer.alloc(54 + rowSize * height);
  buffer.write('BM', 0);
  buffer.writeUInt32LE(buffer.length, 2);
  buffer.writeUInt32LE(54, 10);
  buffer.writeUInt32LE(40, 14);
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(24, 28);
  buffer.writeUInt32LE(rowSize * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 4;
      const target = 54 + (height - 1 - y) * rowSize + x * 3;
      buffer[target] = rgba[source + 2];
      buffer[target + 1] = rgba[source + 1];
      buffer[target + 2] = rgba[source];
    }
  }
  return buffer;
}

const png = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64');
const icons = path.join(root, 'src-tauri', 'icons');
const pngPath = path.join(root, 'assets', 'icon.png');
fs.writeFileSync(pngPath, png(images.icon));
fs.mkdirSync(path.join(root, 'launcher', 'img'), { recursive: true });
fs.writeFileSync(path.join(root, 'launcher', 'img', 'icon.png'), png(images.small));
fs.mkdirSync(path.join(root, 'src-tauri', 'windows'), { recursive: true });
fs.writeFileSync(path.join(root, 'src-tauri', 'windows', 'installerHeader.bmp'), bmp(images.header));
fs.writeFileSync(path.join(root, 'src-tauri', 'windows', 'installerSidebar.bmp'), bmp(images.sidebar));

const result = spawnSync(process.execPath, [path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'icon', pngPath], { cwd: root, stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
// Desktop only: the mobile icon sets are not needed.
for (const mobile of ['android', 'ios']) fs.rmSync(path.join(icons, mobile), { recursive: true, force: true });
fs.copyFileSync(path.join(icons, 'icon.ico'), path.join(root, 'assets', 'icon.ico'));
console.log('assets/icon.png, src-tauri/icons/*, launcher/img/icon.png and the installer pictures written');
