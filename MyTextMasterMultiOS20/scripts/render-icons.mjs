// Renders the icons into everything the build needs:
//   assets/icon.svg  → assets/icon.png (1024²), src-tauri/icons/* (via `tauri icon`),
//                      public/icon.png (web favicon), assets/icon.ico / icon.icns
//   src/domain/filetypes.js → src-tauri/icons/filetypes/*.ico and filetypes.json (the file types in Explorer)
//   installer images → src-tauri/windows/installerHeader.bmp (150×57), installerSidebar.bmp (164×314)
//
// Rasterizing uses headless Microsoft Edge / Chrome (no image libraries needed):
//   npm run build:icons
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FILE_TYPES, fileTypeSvg } from '../src/domain/filetypes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = fs.readFileSync(path.join(root, 'assets', 'icon.svg'), 'utf8');

const browsers = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
];
const browser = browsers.find((candidate) => fs.existsSync(candidate));
if (!browser) {
  console.error('Edge 또는 Chrome 이 필요합니다 (아이콘 래스터화용).');
  process.exit(1);
}

const port = 9400 + Math.floor(Math.random() * 400);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mytextmaster-icons-'));
const child = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });

async function page() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const target = list.find((item) => item.type === 'page');
      if (target) return target;
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('headless browser did not start');
}

const target = await page();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => { ws.onopen = resolve; });
let id = 0;
const pending = new Map();
ws.onmessage = (message) => {
  const data = JSON.parse(message.data);
  pending.get(data.id)?.(data);
};
const evaluate = (expression) => new Promise((resolve, reject) => {
  const n = ++id;
  pending.set(n, (data) => (data.result?.exceptionDetails ? reject(new Error(JSON.stringify(data.result.exceptionDetails))) : resolve(data.result.result.value)));
  ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
});

const b64 = (text) => Buffer.from(text).toString('base64');
// Draws in the page and returns PNG data URLs (and raw RGBA for the BMPs).
const images = await evaluate(`(async () => {
  const load = async (data) => { const image = new Image(); image.src = 'data:image/svg+xml;base64,' + data; await image.decode(); return image; };
  const image = await load('${b64(svg)}');
  const make = (width, height, draw, raw = false) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    draw(context);
    return { width, height, png: canvas.toDataURL('image/png'), rgba: raw ? Array.from(context.getImageData(0, 0, width, height).data) : null };
  };
  const icon = make(1024, 1024, (context) => context.drawImage(image, 0, 0, 1024, 1024));
  const header = make(150, 57, (context) => {
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, 150, 57);
    context.drawImage(image, 100, 5, 47, 47);
  }, true);
  const sidebar = make(164, 314, (context) => {
    const fill = context.createLinearGradient(0, 0, 164, 314);
    fill.addColorStop(0, '#9db8ff'); fill.addColorStop(1, '#2a1f8f');
    context.fillStyle = fill; context.fillRect(0, 0, 164, 314);
    context.drawImage(image, 22, 34, 120, 120);
    context.fillStyle = '#ffffff';
    context.textAlign = 'center';
    context.font = 'bold 19px Segoe UI, sans-serif';
    context.fillText('MyTextMaster', 82, 186);
    context.font = '12px Segoe UI, sans-serif';
    context.fillStyle = 'rgba(255,255,255,0.85)';
    context.fillText('Markdown · HTML · Text', 82, 208);
    context.fillText('SHKWON', 82, 290);
  }, true);
  return { icon: icon.png, header, sidebar };
})()`);
// The file types: up to 32 pixels the simple picture, above it the page with its name.
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const typeImages = await evaluate(`(async () => {
  const out = {};
  for (const [id, small, large] of ${JSON.stringify(FILE_TYPES.map(({ id }) => [id, b64(fileTypeSvg(id, { small: true })), b64(fileTypeSvg(id))]))}) {
    const load = async (data) => { const image = new Image(); image.src = 'data:image/svg+xml;base64,' + data; await image.decode(); return image; };
    const [a, b] = [await load(small), await load(large)];
    out[id] = ${JSON.stringify(SIZES)}.map((size) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(size <= 32 ? a : b, 0, 0, size, size);
      return canvas.toDataURL('image/png');
    });
  }
  return out;
})()`);
ws.close();
child.kill();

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
const tauri = (args) => {
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'icon', ...args], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

/** An .ico file with a PNG for each size. */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach((data, i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = SIZES[i] % 256;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs]);
}
const typeDir = path.join(icons, 'filetypes');
fs.mkdirSync(typeDir, { recursive: true });
const pictures = path.join(root, 'assets', 'filetypes'); // to look at: one 256-pixel PNG per type
fs.mkdirSync(pictures, { recursive: true });
for (const [id, list] of Object.entries(typeImages)) {
  fs.writeFileSync(path.join(typeDir, `${id}.ico`), ico(list.map(png)));
  fs.writeFileSync(path.join(pictures, `${id}.png`), png(list.at(-1)));
}
fs.writeFileSync(path.join(icons, 'filetypes.json'), `[\n${FILE_TYPES.map(({ id, name, ext }) => JSON.stringify({ id, ko: name.ko, en: name.en, ext })).join(',\n')}\n]\n`);

const pngPath = path.join(root, 'assets', 'icon.png');
fs.writeFileSync(pngPath, png(images.icon));
fs.mkdirSync(path.join(root, 'public'), { recursive: true });
fs.copyFileSync(pngPath, path.join(root, 'public', 'icon.png'));
fs.mkdirSync(path.join(root, 'src-tauri', 'windows'), { recursive: true });
fs.writeFileSync(path.join(root, 'src-tauri', 'windows', 'installerHeader.bmp'), bmp(images.header));
fs.writeFileSync(path.join(root, 'src-tauri', 'windows', 'installerSidebar.bmp'), bmp(images.sidebar));

tauri([pngPath]);
// Desktop app: the mobile icon sets tauri icon also writes are not needed.
for (const mobile of ['android', 'ios']) fs.rmSync(path.join(icons, mobile), { recursive: true, force: true });
fs.copyFileSync(path.join(icons, 'icon.ico'), path.join(root, 'assets', 'icon.ico'));
fs.copyFileSync(path.join(icons, 'icon.icns'), path.join(root, 'assets', 'icon.icns'));
fs.copyFileSync(path.join(icons, '128x128@2x.png'), path.join(root, 'assets', 'icon-256.png'));

try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still hold its profile for a moment */ }
console.log('assets/icon.png, icon.ico·icns, src-tauri/icons/*, public/icon.png, installer BMPs 생성 완료');
