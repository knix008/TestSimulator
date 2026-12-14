// A headless Edge / Chrome over the DevTools protocol: for the icons, the documents' pictures and the
// tests. The debugging port is 0 (the browser picks a free one and writes it to DevToolsActivePort),
// so two browsers never meet on one port.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A DevTools connection to one page target (`ws` URL). */
export async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error(`cannot connect to ${url}`)); });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(data.error.message)); else resolve(data.result);
    } else if (data.method) for (const listener of listeners) listener(data);
  };
  const closed = new Promise((resolve) => { ws.onclose = resolve; });
  const send = (method, params = {}, timeout = 60000) => new Promise((resolve, reject) => {
    const n = ++id;
    const timer = setTimeout(() => { pending.delete(n); reject(new Error(`${method} timed out`)); }, timeout);
    pending.set(n, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    try { ws.send(JSON.stringify({ id: n, method, params })); } catch (error) { clearTimeout(timer); pending.delete(n); reject(error); }
  });
  const evaluate = async (expression, timeout = 60000) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  return { send, evaluate, on: (fn) => listeners.add(fn), off: (fn) => listeners.delete(fn), close: () => ws.close(), closed };
}

/** Starts a headless browser with a profile of its own. */
export async function launchBrowser({ width = 1280, height = 900, args = [] } = {}) {
  const exe = BROWSERS.find((candidate) => fs.existsSync(candidate));
  if (!exe) throw new Error('Edge or Chrome is required');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'myofficeworks-browser-'));
  const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--window-size=${width},${height}`, ...args, 'about:blank'], { stdio: 'ignore' });
  let port = null;
  for (let attempt = 0; attempt < 150 && !port; attempt++) {
    try { port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(100); }
  }
  if (!port) { child.kill(); throw new Error('the headless browser did not start'); }
  let target = null;
  for (let attempt = 0; attempt < 100 && !target; attempt++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((item) => item.type === 'page'); } catch { /* not yet */ }
    if (!target) await sleep(100);
  }
  if (!target) { child.kill(); throw new Error('the headless browser has no page'); }
  const page = await connect(target.webSocketDebuggerUrl);
  const close = async () => {
    page.close();
    // Headless Edge leaves helper processes when only the parent is killed: kill the tree.
    if (process.platform === 'win32') {
      await new Promise((resolve) => spawn('C:/Windows/System32/taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('exit', resolve));
    } else child.kill('SIGKILL');
    for (let attempt = 0; attempt < 20; attempt++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(150); }
    }
  };
  return { page, port, close };
}
