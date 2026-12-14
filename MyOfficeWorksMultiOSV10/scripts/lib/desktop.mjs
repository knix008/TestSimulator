// Drives the debug program (target/debug/myofficeworks.exe) for the tests and the documents' pictures.
//
// Everything the program keeps goes to a folder of the test's own: the suite's preferences and recent
// files, the programs' window places and data, and every program's WebView2 profile (one per program,
// MYOFFICEWORKS_PROFILE_ROOT/<home|docs|speech|chart>). The user's own settings are never read or
// written. WebView2 gets --remote-debugging-port=0; each profile's DevToolsActivePort names its port.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connect, sleep } from './browser.mjs';
import { root } from '../sync-shared.mjs';

export const EXE = path.join(root, 'target', 'debug', process.platform === 'win32' ? 'myofficeworks.exe' : 'myofficeworks');

/** A sandbox: folders and the environment for the program. */
export function sandbox(name = 'run') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `myofficeworks-${name}-`));
  const sub = (...parts) => { const p = path.join(dir, ...parts); fs.mkdirSync(p, { recursive: true }); return p; };
  const env = {
    ...process.env,
    MYOFFICEWORKS_CONFIG_DIR: sub('suite'),
    MYOFFICEWORKS_PROFILE_ROOT: sub('webview'),
    MYDOCS_CONFIG_DIR: sub('docs'),
    MYCHARTMASTER_CONFIG_DIR: sub('chart', 'config'),
    MYCHARTMASTER_DATA_DIR: sub('chart', 'data'),
    MYCHARTMASTER_LOCK_DIR: sub('chart', 'lock'),
    MYSPEECH_DATA_DIR: sub('speech', 'data'),
    MYSPEECH_LIBRARY_DIR: sub('speech', 'library'),
    MYSPEECH_VERSIONS_DIR: sub('speech', 'versions'),
    MYDIAGRAM_CONFIG_DIR: sub('diagram', 'config'),
    MYDIAGRAM_DATA_DIR: sub('diagram', 'data'),
    MYDIAGRAM_LOCK_DIR: sub('diagram', 'lock'),
    MYDIAGRAM_NO_OPEN: '1',
    MYDOCS_NO_OPEN: '1',
    MYCHARTMASTER_NO_OPEN: '1',
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=0',
  };
  for (const key of Object.keys(env)) if (key.startsWith('MYOFFICEWORKS_') && !['MYOFFICEWORKS_CONFIG_DIR', 'MYOFFICEWORKS_PROFILE_ROOT'].includes(key)) delete env[key];
  delete env.WEBVIEW2_USER_DATA_FOLDER;
  return { dir, env, files: sub('files') };
}

/** Starts the program (the start screen, or the program for `args`' first file). */
export function launch(box, args = [], extraEnv = {}) {
  if (!fs.existsSync(EXE)) throw new Error(`${EXE} is missing (npm run build:debug)`);
  const started = Date.now();
  const child = spawn(EXE, args, { env: { ...box.env, ...extraEnv }, stdio: 'ignore', detached: false });
  return { child, started };
}

/** The pids of every copy of the debug exe (the program starts copies of itself). */
export function runningPids() {
  if (process.platform !== 'win32') {
    const out = spawnSync('pgrep', ['-f', EXE], { encoding: 'utf8' }).stdout ?? '';
    return out.split(/\s+/).filter(Boolean).map(Number);
  }
  const script = `Get-CimInstance Win32_Process -Filter "Name='myofficeworks.exe'" | Where-Object { $_.ExecutablePath -eq '${EXE.replace(/'/g, "''")}' } | ForEach-Object { $_.ProcessId }`;
  const out = spawnSync('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout ?? '';
  return out.split(/\s+/).filter(Boolean).map(Number);
}

/** Ends every copy of the debug exe (only this project's debug build, never an installed program). */
export async function killAll() {
  for (const pid of runningPids()) {
    if (process.platform === 'win32') spawnSync('C:/Windows/System32/taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }
  for (let i = 0; i < 30 && runningPids().length; i++) await sleep(200);
}

/**
 * Connects to the main page of `program` ("home", "docs", "speech", "chart") once its WebView2 is up
 * with a port written after `since` (an older file is from a program that ended).
 */
export async function attach(box, program, { since = 0, timeout = 45000, match = null } = {}) {
  const file = path.join(box.env.MYOFFICEWORKS_PROFILE_ROOT, program, 'EBWebView', 'DevToolsActivePort');
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const stat = fs.statSync(file);
      if (stat.mtimeMs >= since - 1000) {
        const port = Number(fs.readFileSync(file, 'utf8').split('\n')[0]);
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const pages = targets.filter((t) => t.type === 'page' && !t.url.startsWith('devtools:'));
        const candidates = match ? pages.filter((t) => match(t.url, t.title)) : pages.filter((t) => /index\.html|localhost\/?$|localhost\/#|localhost\/\?/.test(t.url));
        for (const target of candidates) {
          const page = await connect(target.webSocketDebuggerUrl);
          // The main window: a function's own pop-up windows (the documents function's menu window, …) share its page.
          const label = match ? 'main' : await page.evaluate('globalThis.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? null', 3000).catch(() => null);
          if (label === 'main') {
            page.port = port;
            page.url = target.url;
            return page;
          }
          page.close();
        }
      }
    } catch { /* not yet */ }
    await sleep(250);
  }
  throw new Error(`${program}: no page within ${timeout / 1000} s`);
}

/** All page targets of `program` (main window, popups). */
export async function pagesOf(box, program) {
  const file = path.join(box.env.MYOFFICEWORKS_PROFILE_ROOT, program, 'EBWebView', 'DevToolsActivePort');
  const port = Number(fs.readFileSync(file, 'utf8').split('\n')[0]);
  return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page');
}

/** Waits for `test()` (a page expression) to be truthy. */
export async function waitFor(page, expression, { timeout = 20000, interval = 150 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await page.evaluate(expression, 5000); if (last) return last; } catch (error) { last = error.message; }
    await sleep(interval);
  }
  throw new Error(`timed out waiting for ${expression.slice(0, 120)} (last: ${String(last).slice(0, 120)})`);
}

/** A PNG of the page (the page's own pixels, not the screen). */
export async function screenshot(page, file) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

/** Removes a sandbox (retries: WebView2 lets go of its files a moment after it ends). */
export async function removeSandbox(box) {
  for (let i = 0; i < 20; i++) {
    try { fs.rmSync(box.dir, { recursive: true, force: true }); return; } catch { await sleep(300); }
  }
}
