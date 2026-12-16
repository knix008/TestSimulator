// A small Chrome DevTools Protocol client (Node's own fetch and WebSocket): headless Edge/Chrome for
// the web tests and the document pictures, WebView2 for the desktop app.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Page {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.waiting = new Map();
    this.listeners = [];
    this.errors = [];
    /** Console warnings and the browser's own (deprecations, blocked requests, policy). */
    this.warnings = [];
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { resolve, reject } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        if (msg.method === 'Runtime.exceptionThrown') this.errors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') this.errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'warning') this.warnings.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
        if (msg.method === 'Log.entryAdded' && ['warning', 'error'].includes(msg.params.entry.level)) (msg.params.entry.level === 'error' ? this.errors : this.warnings).push(`${msg.params.entry.source}: ${msg.params.entry.text}${msg.params.entry.url ? ` (${msg.params.entry.url})` : ''}`);
        for (const l of this.listeners) l(msg);
      }
    });
  }

  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error(`cannot open ${wsUrl}`)); });
    const page = new Page(ws);
    await page.send('Runtime.enable');
    await page.send('Page.enable');
    await page.send('Log.enable').catch(() => {});
    return page;
  }

  send(method, params = {}) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      setTimeout(() => { if (this.waiting.delete(id)) reject(new Error(`${method} timed out`)); }, 30000);
    });
  }

  /** Runs an expression (or a function's source with args) in the page and returns its value. */
  async eval(fn, ...args) {
    const expression = typeof fn === 'function' ? `(${fn})(...${JSON.stringify(args)})` : fn;
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  async waitFor(fn, { timeout = 10000, interval = 100, message } = {}, ...args) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      try { last = await this.eval(fn, ...args); if (last) return last; } catch (e) { last = e.message; }
      await sleep(interval);
    }
    throw new Error(message ?? `timed out waiting for ${String(fn).slice(0, 120)} (last: ${JSON.stringify(last)})`);
  }

  async goto(url) {
    const loaded = new Promise((resolve) => {
      const l = (msg) => { if (msg.method === 'Page.loadEventFired') { this.listeners = this.listeners.filter((x) => x !== l); resolve(); } };
      this.listeners.push(l);
    });
    await this.send('Page.navigate', { url });
    await Promise.race([loaded, sleep(15000)]);
  }

  async size(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  async screenshot(clip) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    return Buffer.from(r.data, 'base64');
  }

  /** A real mouse click (CDP input events) at page coordinates. */
  async click(x, y, { button = 'left', clickCount = 1 } = {}) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount, buttons: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount });
  }

  /** Clicks the middle of the first element matching `selector`. */
  async clickOn(selector) {
    const box = await this.waitFor((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      // As a person would: what is below the fold is scrolled to first.
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    }, { message: `no visible ${selector}` }, selector);
    await this.click(box.x, box.y);
  }

  async type(text) {
    for (const ch of text) await this.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
  }

  close() { try { this.ws.close(); } catch { /* closed */ } }
}

/** Headless Edge/Chrome with its own profile; `.page()` opens a tab. */
const MEDIA_FLAGS = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--auto-select-desktop-capture-source=Entire screen', '--enable-usermedia-screen-capturing', '--allow-http-screen-capture'];

/** Each browser is ten processes and more, and too many of them stall the whole computer (150 to 230
 *  processes did on 2026-12-16): a test that leaves its browsers open fails here instead. */
const MAX_BROWSERS = 12;
const open = new Set();
/** The profile folder goes once the browser let go of it (Windows holds its files for a moment). */
const dropProfile = (profile) => { try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* still locked */ } };

/** media: a fake camera and microphone, allowed without asking, and sound that plays without a click. */
export async function launchBrowser(exe = process.env.MYMEET_BROWSER, { media = false } = {}) {
  if (open.size >= MAX_BROWSERS) throw new Error(`${open.size} test browsers are open already: close those no longer needed`);
  const profile = mkdtempSync(join(tmpdir(), 'mymeet-browser-'));
  const child = spawn(exe, ['--remote-debugging-port=0', `--user-data-dir=${profile}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--remote-allow-origins=*', ...(media ? MEDIA_FLAGS : []), 'about:blank'], { stdio: 'ignore' });
  open.add(child);
  child.once('exit', () => open.delete(child));
  // The browser picks a free port itself and writes it in its profile: a port picked here at random
  // could be one another test browser already has, and the page would open in that browser instead.
  let base = '';
  let version;
  let why = '';
  for (let i = 0; i < 150 && !version; i += 1) {
    try {
      if (!base) {
        const port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]);
        if (!(port > 0)) throw new Error('not written yet');
        base = `http://127.0.0.1:${port}`;
      }
      version = await (await fetch(`${base}/json/version`)).json();
    } catch (e) { why = `${e.cause?.code ?? e.code ?? ''} ${e.cause?.message ?? e.message}`.trim(); await sleep(100); }
  }
  if (!version) { const exit = child.exitCode; child.kill(); open.delete(child); await sleep(300); dropProfile(profile); throw new Error(`the browser did not start (${why}${exit === null ? '' : `; it ended with ${exit}`})`); }
  return {
    async page() {
      const target = await (await fetch(`${base}/json/new?about:blank`, { method: 'PUT' })).json();
      return Page.open(target.webSocketDebuggerUrl);
    },
    async close() {
      try {
        const ws = new WebSocket(version.webSocketDebuggerUrl);
        await new Promise((r) => { ws.onopen = r; ws.onerror = r; });
        ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
        await sleep(500);
      } catch { /* gone */ }
      // Headless Edge leaves helper processes behind when only the main one is killed.
      child.kill();
      open.delete(child);
      await sleep(300);
      dropProfile(profile);
    },
  };
}

/** The first page target of a WebView2/Chrome debugging port whose URL matches. */
export async function attach(port, match = () => true, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const t = list.find((x) => x.type === 'page' && match(x));
      if (t) return Page.open(t.webSocketDebuggerUrl);
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error(`no page on port ${port}`);
}

/** One of the app's windows of its own (helpwin.js: about, shortcuts, guide, tutorial, print), once drawn. */
export async function attachWindow(port, kind, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      for (const t of list.filter((x) => x.type === 'page')) {
        // A window that is closing (or not loaded yet) may never answer: give each one a moment only.
        const within = (promise, fallback) => Promise.race([promise, sleep(1500).then(() => fallback)]);
        const page = await within(Page.open(t.webSocketDebuggerUrl).catch(() => null), null);
        if (!page) continue;
        const found = await within(page.eval((k) => globalThis.__MYMEET_WIN__ === k && Boolean(document.querySelector('.hw-frame')), kind).catch(() => false), false);
        if (found) return page;
        page.close();
      }
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error(`no ${kind} window on port ${port}`);
}

/** The tests' line protocol for `cargo xtask test`: one `@@{json}` per test. */
export function suite() {
  const filter = (process.env.MYMEET_TEST_FILTER ?? '').toLowerCase();
  let failed = 0;
  return {
    async test(name, fn) {
      if (filter && !name.toLowerCase().includes(filter)) return;
      const t = performance.now();
      try {
        const r = await fn();
        process.stdout.write(`@@${JSON.stringify({ name, ok: r === 'skip' ? null : true, ms: performance.now() - t })}\n`);
      } catch (e) {
        failed += 1;
        process.stdout.write(`@@${JSON.stringify({ name, ok: false, ms: performance.now() - t, error: e?.message ?? String(e) })}\n`);
      }
    },
    get failed() { return failed; },
  };
}
