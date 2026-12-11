// Makes the pictures of the tray menu (src-tauri/icons/tray/*.png) from the app's own icons, in their colours:
// the native menu takes bitmaps, not SVG. Run it after changing an icon the tray uses:
//   MYVNC_BROWSER=<path to Edge or Chrome> node test/tray-icons.mjs
// src-tauri/src/lib.rs (tray_icon) embeds the pictures; muda draws them at 16 × 16, so they are made at 32 × 32.
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'src-tauri', 'icons', 'tray');

/** The tray's pictures: file name → the app's icon (or a flag). Keep in step with TRAY_ICONS in lib.rs. */
export const TRAY_PICTURES = {
  running: 'serverStart', stopped: 'serverStop', open: 'monitor', settings: 'gear',
  start: 'play', stop: 'stop', restart: 'serverRestart', disconnectAll: 'disconnectAll',
  language: 'globe', ko: 'flag:ko', en: 'flag:en', check: 'check', autostart: 'startup',
  guide: 'userGuide', tutorial: 'tutorialDoc', about: 'info', exit: 'exit',
};

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/src/styles.css"><link rel="stylesheet" href="/src/vnc.css">
<style>html, body { background: transparent !important; margin: 0; } .cell { display: inline-grid; place-items: center; width: 32px; height: 32px; margin: 4px; }
.cell > svg { width: 30px !important; height: 30px !important; } .cell > .flag-icon, .cell > svg.flag { width: 30px !important; height: 22px !important; }</style></head>
<body><div id="cells"></div><script type="module">
import { icon } from '/src/icons.js';
import { languageFlag } from '/src/flags.js';
import { applyTheme, resolveTheme } from '/src/themes.js';
applyTheme(resolveTheme('light'));
const pictures = ${JSON.stringify(TRAY_PICTURES)};
document.querySelector('#cells').innerHTML = Object.entries(pictures).map(([name, glyph]) => '<div class="cell" data-name="' + name + '">' + (glyph.startsWith('flag:') ? languageFlag(glyph.slice(5)) : icon(glyph)) + '</div>').join('');
document.documentElement.dataset.ready = '1';
</script></body></html>`;

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/tray.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
  const file = normalize(join(root, path));
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  let body;
  try { body = readFileSync(file); } catch { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await launchBrowser();
try {
  const page = await browser.page();
  await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 200, deviceScaleFactor: 1, mobile: false });
  await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/tray.html`);
  await page.waitFor(() => document.documentElement.dataset.ready === '1', { timeout: 10000 });
  await page.waitFor(() => document.fonts.status === 'loaded', { timeout: 10000 });
  const cells = await page.eval(() => [...document.querySelectorAll('.cell')].map((c) => { const b = c.getBoundingClientRect(); return { name: c.dataset.name, x: b.x, y: b.y }; }));
  mkdirSync(out, { recursive: true });
  for (const cell of cells) {
    writeFileSync(join(out, `${cell.name}.png`), await page.screenshot({ x: cell.x, y: cell.y, width: 32, height: 32 }));
    console.log(`  src-tauri/icons/tray/${cell.name}.png`);
  }
} finally {
  await browser.close();
  server.close();
}
process.exit(0);
