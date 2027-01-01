// Minimal Chrome DevTools Protocol driver: a headless Edge / Chrome of its own (launch), or the desktop
// app (attach to its port). Used by the end-to-end tests and the guide's pictures, which run in
// xtask's job page; the node: modules are xtask's own (xtask/page/node/).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { host } from '/__xtask/host.js';

// CHROME_PATH wins; otherwise the usual Edge / Chrome locations per OS.
const EDGE = [
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((p) => p && fs.existsSync(p));

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const freePort = async () => (await host('port', {})).value;

/** Ends a program and what it started, and takes its profile folder away. */
export async function end(proc, profile) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true });
  else proc.kill();
  // Its files are let go of a moment later.
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    try { fs.rmSync(profile, { recursive: true, force: true }); return; } catch { /* still in use */ }
  }
}

export async function launch({ width = 1600, height = 1000 } = {}) {
  if (!EDGE) throw new Error('No Edge / Chrome found (set CHROME_PATH).');
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mymeshmaker-edge-'));
  const proc = spawn(EDGE, [
    `--remote-debugging-port=${port}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, `--window-size=${width},${height}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions', '--use-angle=d3d11', '--enable-unsafe-swiftshader',
    // As in the desktop app: a lost graphics context may be asked for again.
    '--disable-domain-blocking-for-3d-apis', '--headless=new', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  const stop = () => end(proc, profile);
  try {
    const api = await attach(port, stop);
    await api.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    return api;
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The page behind a DevTools port; `stop` runs when it is closed. */
export async function attach(port, stop = async () => {}, match = () => true) {
  let page;
  for (let i = 0; i < 120 && !page; i++) {
    try {
      page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && match(t));
    } catch { /* not yet */ }
    if (!page) await sleep(250);
  }
  if (!page) throw new Error(`no page at DevTools port ${port}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('the DevTools connection was refused')); });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  const logs = [];
  listeners.push((m) => {
    if (m.method === 'Runtime.consoleAPICalled') logs.push(`[${m.params.type}] ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    if (m.method === 'Runtime.exceptionThrown') logs.push(`[exception] ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
  });
  const api = {
    send,
    logs,
    async goto(url) {
      await send('Page.navigate', { url });
      await new Promise((r) => setTimeout(r, 1500));
      for (let i = 0; i < 80; i++) {
        if (await api.eval("location.href !== 'about:blank' && document.readyState === 'complete'").catch(() => false)) return;
        await new Promise((r) => setTimeout(r, 250));
      }
    },
    // Opens a page after running a script in it, before any of its own: the
    // saved settings are then there for certain, however busy the computer is.
    async open(url, script) {
      const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: script });
      await api.goto(url);
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    },
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async click(selector) {
      return api.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    },
    async mouse(type, x, y, button = 'left', buttons = 1) {
      await send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1 });
    },
    async waitFor(expr, timeout = 30000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        try { if (await api.eval(expr)) return true; } catch { /* retry */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`timeout waiting for ${expr}`);
    },
    // Drops files on the app like a user dragging them in.
    async drop(files, selector = '.app') {
      const payload = files.map((f) => ({ name: path.basename(f), b64: fs.readFileSync(f).toString('base64') }));
      return api.eval(`(() => {
        const dt = new DataTransfer();
        for (const f of ${JSON.stringify(payload)}) {
          const bin = atob(f.b64); const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          dt.items.add(new File([u8], f.name));
        }
        const el = document.querySelector(${JSON.stringify(selector)});
        el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        return true;
      })()`);
    },
    async close() { ws.close(); await stop(); },
  };
  return api;
}
