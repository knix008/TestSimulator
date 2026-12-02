// Small helpers shared by the core modules: platform names, the config / data
// folders, running processes (with a log callback and cancellation), HTTP
// downloads with progress, and a few fs helpers. Node only, no dependencies.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const PLATFORM = process.platform;            // win32 | darwin | linux
const IS_WIN = PLATFORM === 'win32';
const IS_MAC = PLATFORM === 'darwin';
const OS_KEY = IS_WIN ? 'win' : IS_MAC ? 'mac' : 'linux';
const ARCH = process.arch;                    // x64 | arm64 …
const USER_AGENT = 'MyLauncher';

function homedir() { return os.homedir(); }

function defaultConfigDir() {
  if (process.env.MLA_USER_DATA) return path.resolve(process.env.MLA_USER_DATA);
  if (IS_WIN) return path.join(process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming'), 'MyLauncher');
  if (IS_MAC) return path.join(homedir(), 'Library', 'Application Support', 'MyLauncher');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'mylauncher');
}

/** Where portable apps (no installer of their own) are copied to. */
function defaultInstallRoot() {
  if (IS_WIN) return path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'Programs', 'MyLauncher Apps');
  if (IS_MAC) return path.join(homedir(), 'Applications');
  return path.join(process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'mylauncher', 'apps');
}

function slug(text) {
  return String(text || '').normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'app';
}

function normName(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9가-힣]+/g, '');
}

function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function readJson(p, fallback = null) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } }

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function dirSize(p, limit = 200000) {
  let size = 0, count = 0;
  const walk = (d) => {
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (++count > limit) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else { try { size += fs.lstatSync(full).size; } catch { /* gone */ } }
    }
  };
  try {
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p); else size = st.size;
  } catch { return 0; }
  return size;
}

/** Quote one argument for the platform shell (cmd.exe or sh). */
function quoteArg(a) {
  const s = String(a);
  if (IS_WIN) {
    if (s === '') return '""';
    if (!/[\s"&|<>^()%!,;=]/.test(s)) return s;
    return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
  }
  if (s === '') return "''";
  if (/^[\w@%+=:,./-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function commandLine(cmd, args = []) {
  return [cmd, ...args].map(quoteArg).join(' ');
}

/** A clean environment for child processes: PATH extended with the managed tools first. */
function childEnv(extra = {}, prependPath = []) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MLA_HOST;
  for (const k of Object.keys(env)) if (k.startsWith('npm_') || k === 'INIT_CWD') delete env[k];
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const parts = [...prependPath.filter(Boolean), env[key] || ''].filter(Boolean);
  env[key] = parts.join(path.delimiter);
  return { ...env, ...extra };
}

/** Find an executable on PATH (or the given PATH string). */
function which(name, envPath) {
  const list = String(envPath != null ? envPath : (process.env.PATH || process.env.Path || '')).split(path.delimiter).filter(Boolean);
  const exts = IS_WIN ? ['.exe', '.cmd', '.bat', '.com', ''] : [''];
  for (const dir of list) {
    for (const ext of exts) {
      const full = path.join(dir, name + (name.includes('.') && IS_WIN ? '' : ext));
      if (isFile(full)) return full;
    }
  }
  return null;
}

/** Synchronous run with a timeout; returns { code, stdout, stderr }. */
function runSync(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: opts.timeout || 20000, env: opts.env || process.env, cwd: opts.cwd, input: opts.input, shell: !!opts.shell });
  return { code: r.status == null ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error || null };
}

/** Kills a child and every process it started. */
function killTree(child) {
  if (!child || child.exitCode != null) return;
  try {
    if (IS_WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); } }
  } catch { /* already gone */ }
}

/**
 * Runs a command and streams its output line by line to `onLine(text, stream)`.
 * `shell: true` runs a command line through the platform shell (npm, npx … are
 * .cmd files on Windows). Resolves with the exit code; rejects only when the
 * process cannot start. `signal.cancelled` + `signal.onCancel` stop it.
 */
function runStream(cmd, args = [], { cwd, env, shell = false, onLine = () => {}, signal = null, detached = false } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = shell
        ? spawn(typeof cmd === 'string' && !args.length ? cmd : commandLine(cmd, args), [], { cwd, env, shell: true, windowsHide: true, detached: !IS_WIN })
        : spawn(cmd, args, { cwd, env, windowsHide: true, detached: detached || !IS_WIN });
    } catch (err) { reject(err); return; }
    const feed = (stream) => {
      let rest = '';
      return (chunk) => {
        rest += chunk.toString('utf8');
        const lines = rest.split(/\r?\n|\r(?!\n)/);
        rest = lines.pop();
        for (const l of lines) onLine(l, stream);
        if (rest.length > 8192) { onLine(rest, stream); rest = ''; }
      };
    };
    const out = feed('out');
    const errf = feed('err');
    if (child.stdout) child.stdout.on('data', out);
    if (child.stderr) child.stderr.on('data', errf);
    if (signal) signal.onCancel = () => killTree(child);
    child.once('error', reject);
    child.once('close', (code) => {
      if (signal) signal.onCancel = null;
      resolve(code == null ? -1 : code);
    });
  });
}

class Cancelled extends Error {
  constructor() { super('Cancelled'); this.code = 'ECANCELLED'; }
}

function checkCancel(signal) { if (signal && signal.cancelled) throw new Cancelled(); }

/** GET a URL (follows redirects); JSON / text / buffer helpers. */
async function httpGet(url, { headers = {}, timeout = 30000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    return await fetch(url, { headers: { 'user-agent': USER_AGENT, ...headers }, redirect: 'follow', signal: ctl.signal });
  } finally { clearTimeout(timer); }
}

async function httpJson(url, opts) {
  const res = await httpGet(url, opts);
  if (!res.ok) { const e = new Error(`HTTP ${res.status} ${url}`); e.status = res.status; throw e; }
  return res.json();
}

/** Downloads to a file with progress `onProgress(received, total)`; cancellable. */
async function download(url, dest, { headers = {}, onProgress = () => {}, signal = null } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const ctl = new AbortController();
  if (signal) signal.onCancel = () => ctl.abort();
  try {
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT, ...headers }, redirect: 'follow', signal: ctl.signal });
    if (!res.ok || !res.body) { const e = new Error(`HTTP ${res.status} ${url}`); e.status = res.status; throw e; }
    const total = Number(res.headers.get('content-length')) || 0;
    let got = 0;
    let last = 0;
    const body = Readable.fromWeb(res.body);
    body.on('data', (c) => {
      got += c.length;
      const now = Date.now();
      if (now - last > 250) { last = now; onProgress(got, total); }
    });
    const tmp = `${dest}.part`;
    await pipeline(body, fs.createWriteStream(tmp));
    fs.renameSync(tmp, dest);
    onProgress(got, total || got);
    return dest;
  } catch (err) {
    if (signal && signal.cancelled) throw new Cancelled();
    throw err;
  } finally { if (signal) signal.onCancel = null; }
}

/**
 * Removes a folder piece by piece so the progress can be shown: the entries two levels deep, then the ones
 * a level deep, then the folder. onProgress(done, total, name). Files a killed build still holds for a moment
 * are retried. Returns the number of entries removed.
 */
async function removeWithProgress(dir, onProgress = () => {}) {
  if (!exists(dir)) return 0;
  const items = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && !e.isSymbolicLink()) {
      try { for (const c of fs.readdirSync(p)) items.push(path.join(p, c)); } catch { /* unreadable: removed with its parent */ }
    }
    items.push(p);
  }
  let done = 0;
  for (const p of items) {
    onProgress(done, items.length, path.relative(dir, p));
    await fs.promises.rm(p, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    done++;
  }
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  onProgress(items.length, items.length, '');
  return items.length;
}

function humanSize(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

/** Opens a file / folder / URL with the OS default handler. */
function openExternal(target) {
  const opts = { detached: true, stdio: 'ignore', windowsHide: true };
  if (IS_WIN) spawn('cmd', ['/d', '/c', 'start', '""', String(target).replace(/&/g, '^&')], { ...opts, windowsVerbatimArguments: false }).unref();
  else if (IS_MAC) spawn('open', [target], opts).unref();
  else spawn('xdg-open', [target], opts).unref();
  return true;
}

function revealPath(p) {
  let dir = false;
  try { dir = fs.statSync(p).isDirectory(); } catch { /* treat as file */ }
  const opts = { detached: true, stdio: 'ignore' };
  if (IS_WIN) spawn('explorer.exe', dir ? [p] : [`/select,${p}`], opts).unref();
  else if (IS_MAC) spawn('open', dir ? [p] : ['-R', p], opts).unref();
  else spawn('xdg-open', [dir ? p : path.dirname(p)], opts).unref();
  return true;
}

module.exports = {
  PLATFORM, IS_WIN, IS_MAC, OS_KEY, ARCH, USER_AGENT,
  homedir, defaultConfigDir, defaultInstallRoot, slug, normName,
  exists, isDir, isFile, readJson, writeJsonAtomic, dirSize,
  quoteArg, commandLine, childEnv, which, runSync, runStream, killTree,
  Cancelled, checkCancel, httpGet, httpJson, download, humanSize, openExternal, revealPath, removeWithProgress,
};
