// npm run guide-images — the pictures of the user's guide (doc/images/{ko,en}/*.webp), taken from the
// real app: the web build (dist/, so run `npm run build:web` first) in a headless Edge / Chrome.
// The guides (doc/UsersGuide*.md) show them; help.js bundles them for the guide window.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch } from '../test/harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('dist/ is missing: run npm run build:web first');
  process.exit(1);
}
const { server, url } = await serve(path.join(root, 'dist'));
const page = await launch({ width: 1280, height: 800 });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const app = (expr) => page.eval(`const app = window.__mysvgeditor; const doc = app.activeDoc(); ${expr}`);
let count = 0;

/** A picture of the window, or of one element (with a few pixels around it). */
async function shot(dir, name, selector = null, pad = 0) {
  let clip;
  if (selector) {
    const r = await page.eval(`const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height };`);
    if (!r) throw new Error(`${name}: no ${selector}`);
    clip = { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: Math.min(1280, r.width + 2 * pad), height: Math.min(800, r.height + 2 * pad), scale: 1 };
  }
  const { data } = await page.send('Page.captureScreenshot', { format: 'webp', quality: 82, ...(clip ? { clip } : {}) });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.webp`), Buffer.from(data, 'base64'));
  count += 1;
}

async function closeDialog() {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(300);
}

for (const language of ['ko', 'en']) {
  const dir = path.join(root, 'doc', 'images', language);
  fs.rmSync(dir, { recursive: true, force: true });
  if (!(await page.eval('return location.href;')).startsWith(url)) await page.goto(url);
  await page.eval(`localStorage.clear(); localStorage.setItem('mysvgeditor.settings', ${JSON.stringify(JSON.stringify({ language, theme: 'light', animationSpeed: 0 }))}); return true;`);
  await page.goto(url);
  await wait(1500);
  await shot(dir, 'start');

  await app('await app.openSample("cat"); return true;');
  await wait(800);
  await app('app.updateSettings({ leftTab: "layers", rightTab: "props", bottomOpen: false }); return true;');
  await wait(300);
  await shot(dir, 'window');
  await shot(dir, 'toolbox', '#toolbox');
  await shot(dir, 'palette', '#palette-bar');

  // A selected path with its handles, then the same path in the node tool.
  await app('const p = doc.svg.querySelector("path"); app.select([p]); return true;');
  await wait(300);
  await shot(dir, 'select', '#canvas-slot');
  await shot(dir, 'properties', '#right-panel');
  await shot(dir, 'layers', '#left-panel-body');
  await app('app.setTool("node"); return true;');
  await wait(300);
  await shot(dir, 'nodes', '#canvas-slot');
  await app('app.setTool("select"); app.select([]); app.updateSettings({ leftTab: "symbols" }); return true;');
  await wait(400);
  await shot(dir, 'symbols', '#left-panel-body');
  await app('app.updateSettings({ leftTab: "layers", bottomOpen: true, bottomTab: "source" }); return true;');
  await wait(600);
  await shot(dir, 'source');
  await app('app.updateSettings({ bottomOpen: false }); return true;');

  for (const [command, name] of [['exportDialog', 'export'], ['print', 'print'], ['settings', 'settings']]) {
    await app(`app.run(${JSON.stringify(command)}); return true;`);
    await wait(command === 'print' ? 1800 : 700);
    await shot(dir, name, '.popup');
    await closeDialog();
  }
}

await page.close();
server.close();
console.log(`doc/images/: ${count} pictures`);
