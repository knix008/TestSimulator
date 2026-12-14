// Minimal DevTools protocol driver for a headless browser (Node 22: global WebSocket).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

export function findBrowser() {
  const c = [
    process.env.MSM_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].filter(Boolean);
  return c.find((p) => fs.existsSync(p));
}

export function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ width = 1500, height = 950, headless = true, extraArgs = [] } = {}) {
  const exe = findBrowser();
  if (!exe) throw new Error('no Chromium browser found');
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-cdp-'));
  // a save in the web build is a download: keep it in the temp profile, never the user's Downloads folder
  // (suites that check downloaded files still pick their own folder with Page.setDownloadBehavior)
  try {
    fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: path.join(profile, 'downloads'), prompt_for_download: false, directory_upgrade: true }, savefile: { default_directory: path.join(profile, 'downloads') } }));
  } catch { /* the browser starts without it */ }
  // headless: the page gets 24 px less than the window — `width` is the page's width (the window minimum is checked at it)
  const args =[`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width + (headless ? 24 : 0)},${height}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-features=Translate', '--hide-scrollbars', '--force-device-scale-factor=1'];
  if (headless) args.push('--headless=new');
  args.push(...extraArgs);   // e.g. fake camera / microphone (media suite)
  args.push('about:blank');
  const proc = spawn(exe, args, { stdio: 'ignore', detached: false, windowsHide: true });
  let ver = null;
  for (let i = 0; i < 100 && !ver; i++) { await sleep(100); try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { /* not yet */ } }
  if (!ver) { kill(proc, profile); throw new Error('browser did not start'); }
  const browser = { port, proc, profile, width, height };
  live.add(browser);
  browser.close = async () => {
    try { const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; setTimeout(r, 1000); }); ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })); await sleep(300); ws.close(); } catch { /* */ }
    kill(proc, profile);
    live.delete(browser);
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* locked */ }
  };
  return browser;
}

// Browsers still open when the runner exits (a suite threw before its finally, Ctrl+C, a crash) are killed too.
const live = new Set();
export function killAll() { for (const b of live) kill(b.proc, b.profile); live.clear(); }
process.on('exit', killAll);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { killAll(); process.exit(130); });

// taskkill /T only finds children whose parent is still alive; the browser's crash-reporter / utility processes can outlive the
// browser process, and child.kill() never reaches them. So also kill every process whose command line names our
// temp profile (only ours: the profile dir is a fresh msm-cdp-* folder).
function kill(proc, profile) {
  try {
    if (process.platform === 'win32') execFileSync('C:/Windows/System32/taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else proc.kill('SIGKILL');
  } catch { /* gone */ }
  if (!profile || !path.basename(profile).startsWith('msm-cdp-')) return;
  const tag = path.basename(profile);
  try {
    if (process.platform === 'win32') {
      execFileSync('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `Get-CimInstance Win32_Process -Filter "CommandLine LIKE '%${tag}%' AND (Name='msedge.exe' OR Name='chrome.exe')" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { stdio: 'ignore', windowsHide: true, timeout: 15000 });
    } else {
      execFileSync('pkill', ['-9', '-f', tag], { stdio: 'ignore' });
    }
  } catch { /* none left */ }
}

/** Attach to the first page target (or one whose url matches). */
export async function page(browser, match = null) {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    const list = await (await fetch(`http://127.0.0.1:${browser.port}/json/list`)).json();
    target = list.find((x) => x.type === 'page' && (!match || match.test(x.url)));
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('page target not found');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  const handlers = new Map();
  const errors = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); if (msg.error) rej(new Error(msg.error.message)); else res(msg.result); return; }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push(`log: ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
    if (msg.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    for (const fn of handlers.get(msg.method) || []) fn(msg.params);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');
  // Pin the viewport: on Windows the headless window is sometimes resized by itself (seen: 1476×858 → 1476×824 on
  // an idle about:blank page after ~30 s, more often while other browsers run). That moved every panel between a
  // measurement and the click, and the resize closed open menus. Tests that resize the window on purpose call
  // p.unpinViewport() first and p.pinViewport() afterwards.
  let pinned = null;
  const measure = async () => { const r = await send('Runtime.evaluate', { expression: '[innerWidth, innerHeight]', returnByValue: true }); const [width, height] = r.result.value || []; return width && height ? { width, height } : null; };
  const pinViewport = async (size = null) => {
    let s = size || pinned;
    if (!s) {
      // right after the start the window can still have its default size (500×320): wait for the launch size
      const big = (x) => x && (!browser.width || (x.width >= browser.width * 0.8 && x.height >= browser.height * 0.7));
      for (let i = 0; i < 30 && !big(s); i++) { if (i) await sleep(100); s = await measure(); }
      if (!big(s) && browser.width) {
        // the window kept its default size (seen in full runs: 500×320, so dialogs lay outside the page): size it
        try { const { windowId } = await send('Browser.getWindowForTarget'); await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }); await send('Browser.setWindowBounds', { windowId, bounds: { width: browser.width, height: browser.height } }); } catch { /* */ }
        for (let i = 0; i < 20 && !big(s); i++) { await sleep(100); s = await measure(); }
        if (!big(s)) s = { width: browser.width - 24, height: browser.height - 92 };
      }
    }
    if (!s) return;
    pinned = s;
    await send('Emulation.setDeviceMetricsOverride', { width: s.width, height: s.height, deviceScaleFactor: 1, mobile: false });
  };
  // only the main page (no `match`); pop-up windows a test attaches to keep the size the app gave them
  if (!match) { try { await pinViewport(); } catch { /* not supported: leave it */ } }
  const p = {
    pinViewport: async () => { pinned = null; await pinViewport(); },
    unpinViewport: async () => { await send('Emulation.clearDeviceMetricsOverride'); },
    send, errors,
    on: (ev, fn) => { if (!handlers.has(ev)) handlers.set(ev, []); handlers.get(ev).push(fn); },
    async goto(url) { await send('Page.navigate', { url }); await sleep(300); },
    async eval(expr, { awaitPromise = true } = {}) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expr, timeout = 15000) {
      const t0 = Date.now();
      for (;;) {
        try { const v = await p.eval(expr); if (v) return v; } catch { /* not yet */ }
        if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${expr}`);
        await sleep(100);
      }
    },
    async screenshot(file) {
      const r = await send('Page.captureScreenshot', { format: file.endsWith('.jpg') ? 'jpeg' : 'png', quality: 85 });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async click(x, y) {
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    },
    async key(key, code = key, modifiers = 0) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
    },
    async type(text) { await send('Input.insertText', { text }); },
    close() { ws.close(); },
  };
  return p;
}

export { sleep };
