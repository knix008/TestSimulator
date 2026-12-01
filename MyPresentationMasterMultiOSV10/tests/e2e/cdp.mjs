// Minimal Chrome DevTools Protocol driver for headless Edge / Chrome (Node 22: global WebSocket).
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
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-features=Translate', '--hide-scrollbars', '--force-device-scale-factor=1'];
  if (headless) args.push('--headless=new');
  args.push(...extraArgs);   // e.g. fake camera / microphone (media suite)
  args.push('about:blank');
  const proc = spawn(exe, args, { stdio: 'ignore', detached: false, windowsHide: true });
  let ver = null;
  for (let i = 0; i < 100 && !ver; i++) { await sleep(100); try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { /* not yet */ } }
  if (!ver) { kill(proc); throw new Error('browser did not start'); }
  const browser = { port, proc, profile };
  browser.close = async () => {
    try { const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; setTimeout(r, 1000); }); ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })); await sleep(300); ws.close(); } catch { /* */ }
    kill(proc);
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* locked */ }
  };
  return browser;
}

function kill(proc) {
  try {
    if (process.platform === 'win32') execFileSync('C:/Windows/System32/taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else proc.kill('SIGKILL');
  } catch { /* gone */ }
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
  const p = {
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
