// A minimal Chrome DevTools Protocol client (Node 22 WebSocket, no
// dependencies) and helpers to start the web build in headless Edge/Chrome.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { killProfile } = createRequire(import.meta.url)('./browserreaper.cjs');

export const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export async function waitFor(check, timeout = 20000, interval = 100) {
  // Where the test waited, to name in the failure (the lines of the test files, innermost first).
  const where = (new Error().stack ?? '').split('\n').map((l) => l.match(/[\\/](\w+\.mjs):(\d+)/)).filter((m) => m && m[1] !== 'cdp.mjs').slice(0, 3).map((m) => `${m[1]}:${m[2]}`).join(' < ');
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await sleep(interval);
  }
  throw new Error(`timed out${where ? ` (${where})` : ''}${last instanceof Error ? `: ${last.message}` : ''}`);
}

export class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
  }

  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = (message) => {
      const data = JSON.parse(message.data);
      if (data.id && this.pending.has(data.id)) {
        const { resolve, reject } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) reject(new Error(data.error.message));
        else resolve(data.result);
      } else if (data.method) {
        for (const handler of this.handlers.get(data.method) ?? []) handler(data.params);
      }
    };
    return this;
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }

  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }

  /** A real mouse click at page coordinates. */
  async click(x, y, button = 'left', clickCount = 1) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount });
  }

  async drag(from, to, steps = 8) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const x = from[0] + ((to[0] - from[0]) * i) / steps;
      const y = from[1] + ((to[1] - from[1]) * i) / steps;
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 1 });
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', clickCount: 1 });
  }

  async key(key, code = key, modifiers = 0, text = undefined) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, text, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
  }

  close() {
    try { this.ws.close(); } catch { /* closed */ }
  }
}

/** Starts headless Edge/Chrome on `url`; returns { cdp, browser, errors, stop }. `before` is run in the page ahead of the app, at this first load only. */
export async function launchBrowser(url, { width = 1600, height = 950, before = null } = {}) {
  const exe = BROWSERS.find((candidate) => fs.existsSync(candidate));
  if (!exe) throw new Error('Edge or Chrome is needed for the GUI tests');
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'my3d-e2e-'));
  const browser = spawn(exe, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-features=EdgeSync,msEdgeSyncFeature',
    // The same pictures on every PC; E2E_GPU=1 draws with the graphics card, to look at something or time it.
    ...(process.env.E2E_GPU ? ['--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), 'about:blank',
  ], { stdio: 'ignore' });
  // The process that was started hands over to the browser itself and ends (on Windows), so the browser is found by its profile.
  // Its own "close" ends all of it; when that cannot be said (a crash, Ctrl+C) the profile's processes go, and a test killed from
  // outside (a time limit, a closed terminal) runs no handler at all, so a small watcher of its own does it then.
  process.once('exit', () => killProfile(profile));
  spawn(process.execPath, [path.join(here, 'browserreaper.cjs'), String(process.pid), String(port), profile], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => process.exit(1));
  const target = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.find((item) => item.type === 'page');
  });
  const cdp = await new Cdp(target.webSocketDebuggerUrl).open();
  const stop = () => {
    cdp.send('Browser.close').catch(() => {});
    setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still locked */ } }, 1500);
  };
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description).join(' ')); });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  // A dialog of the page (such as the question before leaving with unsaved work) would hold every later call: it is answered and told.
  cdp.on('Page.javascriptDialogOpening', (p) => { console.log(`    (a ${p.type} dialog of the page was answered: ${p.message || 'no text'})`); cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
  // How far the page came, for when it does not start.
  const load = { asked: 0, answered: 0, refused: [] };
  cdp.on('Network.requestWillBeSent', () => { load.asked++; });
  cdp.on('Network.loadingFinished', () => { load.answered++; });
  cdp.on('Network.loadingFailed', (p) => load.refused.push(`${p.errorText} ${p.type}`));
  await cdp.send('Network.enable');
  const seed = before && await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: before });
  await cdp.send('Page.navigate', { url });
  try {
    await waitFor(() => cdp.evaluate('document.readyState === "complete" && Boolean(window.__my3d)'), 90000); // The dev server hands out some 800 files, slowly on a busy PC.
  } catch (error) {
    // The browser must not outlive an app that does not load: the process that was started has ended long before.
    await Promise.race([cdp.send('Browser.close').catch(() => {}), new Promise((resolve) => { setTimeout(resolve, 2000); })]);
    throw new Error(`The app did not load: ${errors[0] ?? error.message} (${JSON.stringify(load)})`);
  }
  await cdp.send('Network.disable');
  if (seed) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seed.identifier });
  return { cdp, browser, errors, stop };
}

/** Starts `vite` (dev server) for the project on a free port; returns { url, stop }. */
export async function startVite(root) {
  const port = await freePort();
  const vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore', env: { ...process.env, BROWSER: 'none', MY3D_NO_HMR: '1' } });
  const url = `http://127.0.0.1:${port}/`;
  await waitFor(async () => (await fetch(url)).ok, 30000);
  process.once('exit', () => vite.kill());
  return { url, stop: () => vite.kill() };
}
