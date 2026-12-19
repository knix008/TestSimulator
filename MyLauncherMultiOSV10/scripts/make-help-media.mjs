// Screenshots of the user's guide (src/help/images/<lang>/*.png), taken from the real page:
//   node scripts/make-help-media.mjs [--lang ko|en] [--only start,main-window,…] [--config <dir>]
// It builds nothing itself — run `npm run build` first. The web server runs on a free port with its own
// settings folder (by default <tmp>/mylauncher-help-media, kept between runs: the first run registers
// knix008/TestSimulator, which takes about 30 s). A headless Edge / Chrome drives the page through the
// DevTools protocol, in both languages. Each picture is the whole window or one element (a dialog, a panel).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
const langs = opt('lang', 'ko,en').split(',');
const only = opt('only', '') ? new Set(opt('only', '').split(',')) : null;
const config = path.resolve(opt('config', path.join(os.tmpdir(), 'mylauncher-help-media')));
const REPO = opt('repo', 'https://github.com/knix008/TestSimulator');
const W = 1360, H = 820;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function browserPath() {
  const list = process.platform === 'win32'
    ? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe']
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const hit = list.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('No Edge / Chrome found for the screenshots');
  return hit;
}

if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('[help-media] dist/ is missing — run npm run build first'); process.exit(1); }

const port = await freePort(5400);
const server = spawn(process.execPath, [path.join(root, 'server', 'server.js'), '--port', String(port), '--no-open', '--config', config], { stdio: ['ignore', 'pipe', 'inherit'] });
const base = `http://127.0.0.1:${port}/`;
const api = async (name, args = {}) => {
  const r = await (await fetch(`${base}api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) })).json();
  if (!r.ok) throw new Error(`${name}: ${r.error.message}`);
  return r.data;
};
for (let i = 0; i < 50; i++) { try { await api('app.info'); break; } catch { await sleep(200); } }

// The data the pictures show: one repository.
const sources = await api('sources.list');
if (!sources.length) {
  console.log(`[help-media] registering ${REPO} (first run)…`);
  await api('sources.add', { url: REPO });
} else if (!(await api('apps.list')).length) {
  console.log('[help-media] scanning the repository again (no programs yet)…');
  for (const s of sources) await api('sources.scan', { id: s.id });
}
// The installed programs and when they last changed are read in the background: the pictures show the result.
await api('apps.refresh');
// On a busy computer that reading can run out of time, so it is asked for again until it worked.
let inventory = {};
for (let turn = 0; turn < 5; turn++) {
  for (let i = 0; i < 300; i++) {
    const st = await api('status.get');
    inventory = st.inventory;
    if (!st.refreshing && inventory.ready && !inventory.stale) break;
    if (!st.refreshing && inventory.error) break;
    await sleep(1000);
  }
  if (inventory.ready && !inventory.stale && !inventory.error) break;
  console.log(`[help-media] the installed programs were not read (${inventory.error || 'no answer'}), trying again…`);
  await api('apps.refresh');
  await sleep(1000);
}
if (!inventory.ready || inventory.stale || inventory.error) { console.error('[help-media] the installed programs could not be read — no pictures were taken'); server.kill(); process.exit(1); }
if (!(await api('apps.list')).length) { console.error('[help-media] the repository gave no programs:', JSON.stringify((await api('sources.list')).map((s) => s.lastError))); process.exit(1); }

const devPort = await freePort(9440);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-help-browser-'));
const browser = spawn(browserPath(), ['--headless=new', `--remote-debugging-port=${devPort}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
let page;
for (let i = 0; i < 60 && !page; i++) {
  try { page = (await (await fetch(`http://127.0.0.1:${devPort}/json`)).json()).find((p) => p.type === 'page'); } catch { /* starting */ }
  if (!page) await sleep(250);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const cdp = (method, params = {}) => new Promise((r) => { const n = ++seq; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result && r.result.exceptionDetails) throw new Error(`${expression.slice(0, 80)} → ${(r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text}`);
  return r.result && r.result.result && r.result.result.value;
};
await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });   // focus, blur and lazy pictures as in a window in use
await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

async function load(url, wait = 3500) {
  await cdp('Page.navigate', { url });
  await sleep(wait);
}
// Ends everything this script started, also when a picture fails (a browser left behind keeps its renderers busy).
function stop() {
  try { cdp('Browser.close'); ws.close(); } catch { /* gone */ }
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(browser.pid), '/T', '/F'], { stdio: 'ignore' }); else browser.kill();
  server.kill();
}
process.on('uncaughtException', (err) => { console.error(err); stop(); process.exit(1); });
const click = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no ' + ${JSON.stringify(sel)}); el.click(); return true; })()`);
const mouseDown = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`);
async function rectOf(sel, pad = 8) {
  const r = await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`);
  if (!r) throw new Error(`no element ${sel}`);
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  return { x, y, width: Math.min(W - x, r.w + 2 * pad), height: Math.min(H - y, r.h + 2 * pad), scale: 1 };
}
let outDir = '';
async function shot(name, sel = null, pad = 8) {
  if (only && !only.has(name)) return;
  const params = { format: 'png' };
  if (sel) params.clip = await rectOf(sel, pad);
  let r = await cdp('Page.captureScreenshot', params);
  for (let i = 0; i < 4 && !r.result; i++) { await sleep(1500); r = await cdp('Page.captureScreenshot', params); }   // a busy computer: the page had no frame yet
  if (!r.result) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(r.result.data, 'base64'));
  console.log(`[help-media] ${path.relative(root, path.join(outDir, `${name}.png`))}`);
}

const apps = await api('apps.list');
const pick = (re) => apps.find((a) => re.test(a.path)) || apps[0];
const featured = pick(/^MyEditorMultiOSV20$/);
const installed = apps.find((a) => a.installed && a.iconKey) || apps.find((a) => a.installed) || featured;
const buildable = apps.find((a) => a.kind === 'rust' && a.supported) || apps.find((a) => a.kind === 'go') || featured;

// Opened once before the pictures, so the first one has the programs' icons too.
await load(base, 9000);

for (const lang of langs) {
  outDir = path.join(root, 'src', 'help', 'images', lang);
  fs.mkdirSync(outDir, { recursive: true });
  const T = lang === 'ko'
    ? { news: '새 프로그램 2개: MyLauncher, MyNewTool', view: '보기', themeName: '내 테마 1' }
    : { news: '2 new programs: MyLauncher, MyNewTool', view: 'Show', themeName: 'My theme 1' };
  await api('session.save', { language: lang, theme: 'midnight', view: 'catalog', viewLayouts: {}, viewSizes: {}, kindFilter: 'all', sourceFilter: '', showStartOnLaunch: true, askGuide: true, selected: featured.id, sidebarCollapsed: false, propsCollapsed: false, bottomCollapsed: false, bottomHeight: 190, customThemes: [], startScreen: { scene: 'repo', transparency: 80, motion: 100, cameraSpeed: 100, objectSpeed: 100, skySpeed: 100 } });

  // Start screen (with its question about the guide)
  await load(base, 6000);
  await shot('start');

  // The main window: the catalog with a program chosen
  await js("window.__mla.action('hideStart')");
  await sleep(800);
  await js(`document.querySelector('[data-app="${featured.id}"]') && document.querySelector('[data-app="${featured.id}"]').scrollIntoView({ block: 'center' })`);
  await sleep(600);
  await shot('main-window');
  await shot('properties', '.props', 0);

  // A menu and the theme list (in the page: the web version draws them there)
  await mouseDown('[data-menu=app]');
  await sleep(500);
  await shot('menu-app', '.ctx-menu', 10);
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  await sleep(300);
  await click('.tb-split-caret');
  await sleep(500);
  await shot('theme-menu', '.dropdown-inpage', 10);
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  await sleep(300);

  // List view
  await js("window.__mla.action('layout:details')");
  await sleep(800);
  await shot('catalog-list');
  await js("window.__mla.action('layout:tiles')");
  await sleep(400);

  // A notice about new programs
  await js(`window.__mla.toast({ level: 'info', icon: 'sparkle', text: ${JSON.stringify(T.news)}, actions: [{ label: ${JSON.stringify(T.view)}, action: 'view:new' }], sticky: true })`);
  await sleep(500);
  await shot('new-apps', '.toasts .toast:last-child', 10);
  await js("document.querySelectorAll('.toasts .toast button:last-of-type').forEach((b) => b.click())");

  // Installed and Updates
  await js("window.__mla.action('view:installed')");
  await js(`window.__mla.action({ id: 'select', app: window.__mla.apps().find((a) => a.id === ${JSON.stringify(installed.id)}) })`);
  await sleep(1200);
  await shot('installed');
  await js("window.__mla.action('view:updates')");
  await sleep(1000);
  await shot('updates');

  // Uninstall confirmation
  await js("window.__mla.action('view:installed')");
  await sleep(500);
  await js(`window.__mla.action({ id: 'uninstall', app: window.__mla.apps().find((a) => a.id === ${JSON.stringify(installed.id)}) })`);
  await sleep(1500);
  await shot('uninstall', '.dlg', 10);
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  await sleep(300);

  // Add repository
  await js("window.__mla.action('addSource')");
  await sleep(400);
  await js(`(() => { const i = document.querySelector('#add-url'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'https://github.com/knix008/TestSimulator/tree/main/MyEditorMultiOSV20'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(900);
  await shot('add-source', '.dlg', 10);
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  await sleep(300);

  // The progress window and the jobs panel: a real build, cancelled after the pictures
  if (!only || only.has('progress') || only.has('jobs-panel')) {
    await js("window.__mla.action('view:catalog')");
    await js(`window.__mla.action({ id: 'build', app: window.__mla.apps().find((a) => a.id === ${JSON.stringify(buildable.id)}) })`);
    await sleep(9000);
    await shot('progress', '.dlg.job-progress', 10);
    await shot('jobs-panel', '.jobs-panel', 0);
    const jobs = await api('jobs.list');
    for (const j of jobs) if (j.status === 'running' || j.status === 'queued') await api('jobs.cancel', { id: j.id });
    await sleep(1500);
    await js("document.querySelectorAll('.dlg.job-progress .dlg-x').forEach((b) => b.click())");
    await api('jobs.clear');
  }

  // Settings (a dialog in the web version, the same content as the desktop window)
  await js("window.__mla.action('settings')");
  await sleep(500);
  await click('[data-tab=general]');
  await sleep(300);
  await shot('settings-general', '.dlg.settings', 6);
  await click('[data-tab=start]');
  await sleep(400);
  await shot('settings-start', '.dlg.settings', 6);
  await click('[data-tab=updates]');
  await sleep(300);
  await shot('settings-updates', '.dlg.settings', 6);
  await click('[data-tab=tools]');
  for (let i = 0; i < 60 && !(await js("document.querySelectorAll('tr[data-tool]').length")); i++) await sleep(500);
  await sleep(300);
  await shot('settings-tools', '.dlg.settings', 6);
  await click('[data-tab=sources]');
  await sleep(800);
  await shot('settings-sources', '.dlg.settings', 6);
  await click('[data-tab=theme]');
  await sleep(300);
  await js("[...document.querySelectorAll('.theme-tab .btn')].find((b) => b.querySelector('.icon-plus')).click()");
  await sleep(600);
  await shot('settings-theme', '.dlg.settings', 6);
  await api('session.save', { customThemes: [], theme: 'midnight' });

  // The print window of the guide (a browser window of its own on the web)
  await load(`${base}?popup=print&tab=${lang}.02`, 2000);
  for (let i = 0; i < 60 && !(await js("(() => { const v = document.querySelector('.pr-view'); return v && v.shadowRoot ? v.shadowRoot.querySelectorAll('.sheet').length : 0; })()")); i++) await sleep(500);
  await js("document.querySelectorAll('.pr-bar .icon-btn')[1].click()");
  await sleep(1200);
  await shot('print-window');
}

stop();
setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still locked */ } process.exit(0); }, 800);
