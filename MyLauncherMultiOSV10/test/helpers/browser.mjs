// A headless Edge / Chrome driven through the DevTools protocol, for the GUI tests.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freePort } from '../../scripts/free-port.mjs';

export function browserPath() {
  const list = process.platform === 'win32'
    ? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe']
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return list.find((p) => fs.existsSync(p)) || '';
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openBrowser({ width = 1400, height = 900 } = {}) {
  const exe = browserPath();
  if (!exe) throw new Error('No Edge / Chrome');
  const port = await freePort(9700);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-browser-'));
  const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 80 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page'); } catch { /* starting */ }
    if (!target) await sleep(150);
  }
  if (!target) throw new Error('The browser did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let seq = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  });
  const cdp = (method, params = {}) => new Promise((r) => { const n = ++seq; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const js = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error(`${expression.slice(0, 90)} → ${(r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text}`);
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const b = {
    errors,
    js,
    /** A PNG of the page, or of one element (selector), written to `file`. */
    async shot(file, sel = null) {
      const params = { format: 'png' };
      if (sel) {
        const r = await js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, scale: 1 }; })()`);
        params.clip = r;
      }
      const res = await cdp('Page.captureScreenshot', params);
      fs.writeFileSync(file, Buffer.from(res.result.data, 'base64'));
    },
    /** The page's viewport (a window of that size). */
    async size(w, h = height) { await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(250); },
    async goto(url, wait = 2500) { await cdp('Page.navigate', { url }); await sleep(wait); },
    /** Waits until the expression is truthy (polls). */
    async until(expression, timeout = 8000, what = expression) {
      const end = Date.now() + timeout;
      for (;;) {
        const v = await js(`!!(${expression})`).catch(() => false);
        if (v) return v;
        if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
        await sleep(100);
      }
    },
    click: (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no element ' + ${JSON.stringify(sel)}); el.click(); return true; })()`),
    mouseDown: (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no element ' + ${JSON.stringify(sel)}); el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`),
    key: (key) => js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })) || true`),
    count: (sel) => js(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
    text: (sel) => js(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`),
    type: (sel, value) => js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`),
    /** Visible buttons without an icon, and buttons whose content overflows or is cut off (inside `scope`). */
    audit: (scope = 'body') => js(`(() => {
      const out = [];
      for (const el of document.querySelectorAll(${JSON.stringify(scope)} + ' button')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
        if (el.closest('.ctx-menu') && !el.classList.contains('ctx-item')) continue;
        const label = (el.innerText || el.title || el.getAttribute('aria-label') || '').trim().slice(0, 30);
        const iconic = el.querySelector('svg, img, .app-icon, .theme-sample, .theme-swatch, .inst-spinner, .flag');
        if (!iconic) out.push('no icon: ' + label + ' [' + el.className + ']');
        if (el.scrollWidth > el.clientWidth + 1 && !el.closest('.link-btn, .news-item, .tl-item, .help-chapter, .nav-item') && !el.classList.contains('link-btn') && !el.classList.contains('nav-item')) out.push('overflow: ' + label + ' ' + el.scrollWidth + '>' + el.clientWidth);
      }
      return out;
    })()`),
    async close() { try { ws.close(); } catch { /* gone */ } proc.kill(); await sleep(300); try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* locked */ } },
  };
  return b;
}
