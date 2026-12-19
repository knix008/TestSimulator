// Installing, finding, running and removing programs on this OS.
//
//   installers   Windows .exe (NSIS / Inno …) and .msi, macOS .dmg / .pkg, Linux .deb / .rpm / .AppImage.
//                They run with their own windows: the user goes through them (that is the user's step);
//                updates can run silently when the app's setting asks for it.
//   portable     build output without an installer (.NET publish folder, cargo / go / cmake binaries,
//                an AppImage): copied to the apps folder with a Start-menu / .desktop shortcut.
//   detection    Windows: the Uninstall registry keys (HKCU / HKLM, 32 + 64 bit); macOS: /Applications;
//                Linux: dpkg / rpm package or the recorded portable folder.
//   user data    the folders the app keeps its settings in, suggested from its identifier / name;
//                removing them is guarded so a mistyped path can never take a whole profile with it.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { IS_WIN, IS_MAC, OS_KEY, runSync, runStream, slug, normName, isFile, isDir, exists, dirSize, checkCancel, which, readJson, writeJsonAtomic } = require('./util');
const { runElevated } = require('./tools');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── What is installed on this computer ───────────────────
// One inventory for every program, read in the background (never blocking the service) and kept:
//   Windows  the Uninstall keys through reg.exe (`reg export`, three side by side; it starts far faster than PowerShell)
//   Linux    the package lists of dpkg / rpm, each in one call
//   macOS    nothing to read: findInstalled looks for the .app itself
// A read that fails or runs out of time changes nothing: the last good list stays. "Could not look" must never
// turn into "not installed".

const UNINSTALL_KEYS = ['HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'];
const VALUES = { displayname: 'name', displayversion: 'version', publisher: 'publisher', installlocation: 'location', displayicon: 'icon', uninstallstring: 'uninstall', quietuninstallstring: 'quiet', installdate: 'date' };

/** The text of a `reg export` file → the entries with a DisplayName (only the direct sub-keys of `root`). */
function parseRegFile(text, root = '') {
  const depth = root ? root.split('\\').length + 1 : 0;
  const list = [];
  let cur = null;
  for (const line of String(text).replace(/\\\r?\n\s*/g, '').split(/\r?\n/)) {   // hex values go on over several lines
    if (line[0] === '[') { const key = line.slice(1, line.lastIndexOf(']')); cur = !depth || key.split('\\').length === depth ? { key } : null; if (cur) list.push(cur); continue; }
    const m = cur && /^"([^"\\]+)"=(?:"(.*)"|dword:([0-9a-f]+)|hex\(2\):([0-9a-f,]*))\s*$/i.exec(line);
    const field = m && VALUES[m[1].toLowerCase()];
    if (!field) continue;
    let v = '';
    if (m[2] != null) v = m[2].replace(/\\(["\\])/g, '$1');
    else if (m[3]) v = String(parseInt(m[3], 16) || '');
    else if (m[4]) v = Buffer.from(m[4].replace(/,/g, ''), 'hex').toString('utf16le').replace(/\0+$/, '').replace(/%([^%]+)%/g, (all, n) => process.env[n] || all);   // REG_EXPAND_SZ
    cur[field] = v.trim();
  }
  return list.filter((e) => e.name);
}

/** Runs a command without blocking; rejects when it fails or takes longer than `timeout`. */
function capture(cmd, args, { timeout = 120000, okCodes = [0], ...opts } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 64 * 1024 * 1024, ...opts }, (err, stdout) => {
      if (err && !(typeof err.code === 'number' && okCodes.includes(err.code))) reject(err); else resolve(stdout || '');
    });
  });
}

async function readInventory() {
  if (IS_WIN) {
    // `reg export` writes a UTF-16 file in one go. (`reg query` prints line by line through a console: half a
    // second became minutes on a busy computer.)
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mylauncher-reg-'));
    let list;
    try {
      const parts = await Promise.all(UNINSTALL_KEYS.map(async (k, i) => {
        const file = path.join(dir, `${i}.reg`);
        await capture('reg.exe', ['export', k, file, '/y'], { okCodes: [0, 1] });   // 1: there is no such key
        return parseRegFile(await fs.promises.readFile(file, 'utf16le').catch((err) => { if (err.code === 'ENOENT') return ''; throw err; }), k);
      }));
      list = parts.flat();
    } finally { fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
    if (!list.length) throw new Error('The list of installed programs came back empty');
    return list;
  }
  if (IS_MAC) return [];
  const list = [];
  if (which('dpkg-query')) {
    const out = await capture('dpkg-query', ['-W', '-f', '${Status}\t${Package}\t${Version}\n'], { okCodes: [0, 1] });
    for (const l of out.split('\n')) { const [st, pkg, version] = l.split('\t'); if (/install ok installed/.test(st || '') && pkg) list.push({ method: 'deb', pkg, version: version || '' }); }
  }
  if (which('rpm')) {
    const out = await capture('rpm', ['-qa', '--qf', '%{NAME}\t%{VERSION}\n']).catch((err) => { if (list.length) return ''; throw err; });
    for (const l of out.split('\n')) { const [pkg, version] = l.split('\t'); if (pkg) list.push({ method: 'rpm', pkg, version: version || '' }); }
  }
  return list;
}

const inventory = { at: 0, tried: 0, list: [], error: '', kept: false };
let reading = null;
let keptIn = '';   // the file with the last good list
/** The list of the last run answers until this run has read its own (that takes seconds). */
function rememberIn(file) {
  keptIn = file;
  if (inventory.at) return;
  const last = readJson(file, null);
  if (last && last.os === OS_KEY && Array.isArray(last.list)) { inventory.list = last.list; inventory.kept = true; }
}
function keepInventory(list) {
  if (!keptIn || (inventory.kept && JSON.stringify(list) === JSON.stringify(inventory.list))) return;
  try { writeJsonAtomic(keptIn, { os: OS_KEY, list }); } catch { /* the next start reads it again */ }
}
/**
 * Reads the inventory again. Resolves to true when it is current, false when it could not be read (the last
 * good list stays). `maxAge`: a list younger than this (ms) is good enough (and a failure that recent is not
 * tried again: a computer too busy to answer is not asked over and over).
 */
async function refreshInstalled({ maxAge = 0 } = {}) {
  if (inventory.at && maxAge && Date.now() - inventory.at < maxAge) return true;
  if (inventory.error && maxAge && Date.now() - inventory.tried < maxAge) return false;
  if (reading && !maxAge) await reading;   // one that started earlier may have missed what was just installed
  if (!reading) {
    reading = readInventory()
      .then((list) => { keepInventory(list); inventory.list = list; inventory.kept = true; inventory.at = Date.now(); inventory.error = ''; return true; })
      .catch((err) => { inventory.error = err.message || String(err); return false; })
      .finally(() => { inventory.tried = Date.now(); reading = null; });
  }
  return reading;
}
/** { ready, stale, at, error }: ready is false until there is a list; stale: it is the one of the last run. */
const inventoryState = () => ({ ready: inventory.at > 0 || inventory.kept, stale: !inventory.at, at: inventory.at, error: inventory.error });
const windowsInstalled = () => (IS_WIN ? inventory.list : []);

/** The exe of a registry entry: DisplayIcon ("C:\\…\\app.exe,0") or a .exe in InstallLocation. */
function exeOfEntry(e, hints = []) {
  const icon = String(e.icon || '').replace(/^"|"?,\s*-?\d+$|"$/g, '').replace(/"/g, '');
  if (/\.exe$/i.test(icon) && isFile(icon) && !/unins|uninstall/i.test(path.basename(icon))) return icon;
  const loc = String(e.location || '').replace(/"/g, '');
  if (loc && isDir(loc)) {
    const exes = fs.readdirSync(loc).filter((f) => /\.exe$/i.test(f) && !/unins|uninstall|update|crash|helper/i.test(f));
    const wanted = hints.map(normName).filter(Boolean);
    const named = exes.find((f) => wanted.includes(normName(f.replace(/\.exe$/i, ''))));
    if (named) return path.join(loc, named);
    if (exes.length === 1) return path.join(loc, exes[0]);
  }
  const un = String(e.uninstall || '').replace(/^"([^"]+)".*$/, '$1');
  if (un && isFile(un)) {
    const dir = path.dirname(un);
    const exes = fs.readdirSync(dir).filter((f) => /\.exe$/i.test(f) && !/unins|uninstall/i.test(f));
    const wanted = hints.map(normName).filter(Boolean);
    const named = exes.find((f) => wanted.includes(normName(f.replace(/\.exe$/i, ''))));
    if (named) return path.join(dir, named);
    if (exes.length === 1) return path.join(dir, exes[0]);
  }
  return '';
}

/** The uninstaller's file. The installer writes it while installing; the program file keeps the time of its build. */
function uninstallerOf(e) {
  const m = /^\s*(?:"([^"]+\.exe)"|(.+?\.exe)(?=\s|$))/i.exec(String(e.uninstall || ''));
  const p = m ? m[1] || m[2] : '';
  return /msiexec(\.exe)?$/i.test(p) ? '' : p;
}
/** When a file was last written (ms), or 0. */
function mtimeOf(p) { try { return p ? fs.statSync(p).mtimeMs : 0; } catch { return 0; } }
/** Windows InstallDate (YYYYMMDD) → ms at the end of that day, or 0. */
function installDate(d) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(d || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59).getTime() : 0;
}

// ── Finding an app's installation ───────────────────────

function namesOf(app) {
  const m = app.meta || {};
  const folder = app.path ? app.path.split('/').pop() : '';
  const names = [m.productName, m.displayName, m.name, m.mainBinary, folder];
  // A project that states no product name (a Cargo workspace …) is usually installed under its folder's name
  // without the platform and version at the end: MyDeskSearchMultiOSV10 → MyDeskSearch.
  if (!m.productName) { const base = folder.replace(/[-_ ]?(mu\w{1,4}os|win(dows)?|linux|mac(os)?)?[-_ ]?v?\d{1,3}$/i, ''); if (base.length >= 4) names.push(base); }
  return names.filter(Boolean);
}

/**
 * The installation of an app on this machine, or null:
 * { method, version, location, exe, uninstall, quietUninstall, key, name, pkg }.
 * Answers from the inventory (refreshInstalled).
 * `recorded`: what MyLauncher wrote when it installed the app (portable folder, deb package, .app path).
 */
function findInstalled(app, recorded) {
  if (recorded && recorded.method === 'portable') {
    if (recorded.exe && exists(recorded.exe)) return { ...recorded };
    if (recorded.location && isDir(recorded.location)) return { ...recorded };
    return null;
  }
  if (IS_WIN) {
    const wanted = new Set(namesOf(app).map(normName).filter((n) => n.length >= 3));
    const list = windowsInstalled();
    let e = recorded && recorded.key ? list.find((x) => x.key === recorded.key) : null;
    if (!e) e = list.find((x) => wanted.has(normName(x.name)));
    if (!e) return null;
    const exe = exeOfEntry(e, namesOf(app));
    return { method: 'installer', name: e.name, version: e.version || '', installedAt: Math.max(mtimeOf(exe), mtimeOf(uninstallerOf(e))) || installDate(e.date), location: String(e.location || '').replace(/"/g, '').replace(/[\\/]+$/, ''), exe, uninstall: e.uninstall || '', quietUninstall: e.quiet || '', key: e.key, publisher: e.publisher || '' };
  }
  if (IS_MAC) {
    const cands = [];
    if (recorded && recorded.location) cands.push(recorded.location);
    for (const n of namesOf(app)) { cands.push(path.join('/Applications', `${n}.app`), path.join(os.homedir(), 'Applications', `${n}.app`)); }
    const hit = cands.find((p) => isDir(p));
    if (!hit) return null;
    let version = '';
    const plist = path.join(hit, 'Contents', 'Info.plist');
    const r = runSync('defaults', ['read', plist, 'CFBundleShortVersionString'], { timeout: 5000 });
    if (r.code === 0) version = r.stdout.trim();
    return { method: 'app', location: hit, exe: hit, version, name: path.basename(hit, '.app'), installedAt: mtimeOf(path.join(hit, 'Contents', 'Info.plist')) };
  }
  // Linux: the package recorded at install time, else a package named like the app.
  const pkgs = [];
  if (recorded && recorded.pkg) pkgs.push(recorded.pkg);
  for (const n of namesOf(app)) pkgs.push(slug(n).toLowerCase());
  for (const pkg of new Set(pkgs)) {
    const hit = inventory.list.find((x) => x.pkg === pkg);
    if (!hit) continue;
    const exe = packageExe(hit);
    return { ...hit, exe, location: exe ? path.dirname(exe) : '', installedAt: (hit.method === 'deb' && mtimeOf(`/var/lib/dpkg/info/${pkg}.list`)) || mtimeOf(exe) };
  }
  return null;
}

const packageExes = new Map();
function packageExe({ method, pkg, version }) {
  const key = `${method}:${pkg}:${version}`;
  if (!packageExes.has(key)) {
    const r = method === 'deb' ? runSync('dpkg', ['-L', pkg], { timeout: 5000 }) : runSync('rpm', ['-ql', pkg], { timeout: 5000 });
    if (r.code !== 0) return '';
    packageExes.set(key, r.stdout.split('\n').find((f) => /^\/usr\/bin\//.test(f) && isFile(f)) || '');
  }
  return packageExes.get(key);
}

// ── Artifacts ────────────────────────────────────────────

const INSTALLER_RE = { win: /\.(exe|msi)$/i, linux: /\.(deb|rpm|AppImage)$/i, mac: /\.(dmg|pkg)$/i };

function globToRe(glob) {
  const s = String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '.').replace(/\u0000/g, '.*');
  return new RegExp(`(^|/)${s}$`, 'i');
}

function walkFiles(dir, depth, out = []) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name.endsWith('.app')) { out.push(full); continue; }
      if (depth > 0 && !['node_modules', '.git', 'deps', 'incremental', 'build', '.fingerprint'].includes(e.name)) walkFiles(full, depth - 1, out);
    } else out.push(full);
  }
  return out;
}

/**
 * The installers (or, for portable output, the program files) a build produced.
 * Only files changed since `since` count, so an old installer left in the folder is never picked.
 */
function findArtifacts(root, output, since = 0) {
  const pattern = output.pattern ? globToRe(output.pattern) : null;
  const re = INSTALLER_RE[OS_KEY];
  const seen = new Set();
  const found = [];
  for (const rel of output.search || ['.']) {
    const dir = path.resolve(root, rel);
    if (!isDir(dir)) continue;
    const depth = rel === '.' ? 0 : 4;
    for (const f of walkFiles(dir, depth)) {
      if (seen.has(f)) continue;
      seen.add(f);
      const relPath = path.relative(root, f).replace(/\\/g, '/');
      let st;
      try { st = fs.statSync(f); } catch { continue; }
      if (since && st.mtimeMs < since - 2000) continue;
      if (pattern ? !pattern.test(relPath) : !re.test(f) && !(IS_MAC && f.endsWith('.app'))) continue;
      if (/\.(blockmap|sig|yml|json|zip)$/i.test(f)) continue;
      if (/(^|[\\/])(unins|uninstall)/i.test(f)) continue;
      found.push({ path: f, rel: relPath, size: st.isFile() ? st.size : dirSize(f), mtime: st.mtimeMs, type: typeOf(f) });
    }
  }
  // Newest first, installers before portable files.
  const rank = { nsis: 0, exe: 0, msi: 1, dmg: 0, pkg: 1, app: 2, deb: 0, rpm: 1, appimage: 2, file: 5 };
  return found.sort((a, b) => (rank[a.type] ?? 5) - (rank[b.type] ?? 5) || b.mtime - a.mtime);
}

function typeOf(f) {
  const ext = path.extname(f).toLowerCase();
  if (ext === '.exe') return 'exe';
  if (ext === '.msi') return 'msi';
  if (ext === '.dmg') return 'dmg';
  if (ext === '.pkg') return 'pkg';
  if (ext === '.app') return 'app';
  if (ext === '.deb') return 'deb';
  if (ext === '.rpm') return 'rpm';
  if (/\.appimage$/i.test(f)) return 'appimage';
  return 'file';
}

// ── Installing ───────────────────────────────────────────

/**
 * Waits until `check()` returns a truthy value or the time runs out. Used after
 * an installer whose process hands over to another one (NSIS uninstallers copy
 * themselves to %TEMP%; MSI runs in the service).
 */
async function waitFor(check, { timeoutMs = 3600000, every = 2000, signal } = {}) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    checkCancel(signal);
    const v = await check();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

/**
 * Runs an installer. `silent` passes the vendor's quiet switch (NSIS /S, MSI /passive).
 * ctx: { log, progress, signal }. Returns what to record: { method, pkg?, location? }.
 */
async function runInstaller(artifact, app, { silent = false, installRoot, log, progress, signal }) {
  const f = artifact.path;
  const type = artifact.type;
  const name = path.basename(f);
  if (IS_WIN && type === 'exe') {
    progress(-1, silent ? `Installing ${name}` : `${name}: finish the installer window`);
    log(`Starting ${name}${silent ? ' /S' : ''}`);
    let code;
    try {
      code = await runStream(f, silent ? ['/S'] : [], { onLine: log, signal, detached: true });
    } catch (err) {
      // A per-machine installer asks for elevation in its manifest: CreateProcess refuses it (error 740).
      if (!/EACCES|740|elevation/i.test(`${err.code} ${err.message}`)) throw err;
      log('The installer needs administrator rights — confirm the prompt');
      code = await runElevated(f, silent ? ['/S'] : [], { log, signal });
    }
    log(`Installer exited with ${code}`);
    if (code !== 0) throw Object.assign(new Error(code === 1223 || code === 2 ? 'The installation was cancelled' : `The installer ended with code ${code}`), { code: 'EINSTALL' });
    return { method: 'installer' };
  }
  if (IS_WIN && type === 'msi') {
    progress(-1, `${name}: finish the installer window`);
    const code = await runStream('msiexec.exe', ['/i', f, ...(silent ? ['/passive', '/norestart'] : [])], { onLine: log, signal });
    if (code !== 0 && code !== 3010) throw Object.assign(new Error(code === 1602 ? 'The installation was cancelled' : `msiexec ended with ${code}`), { code: 'EINSTALL' });
    return { method: 'installer' };
  }
  if (IS_MAC && type === 'dmg') {
    progress(-1, `Opening ${name}`);
    const mount = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-dmg-'));
    const code = await runStream('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, f], { onLine: log, signal });
    if (code !== 0) throw new Error(`hdiutil attach failed (${code})`);
    try {
      const appDir = fs.readdirSync(mount).find((x) => x.endsWith('.app'));
      if (!appDir) throw new Error('No .app in the disk image');
      return await copyMacApp(path.join(mount, appDir), { log, signal });
    } finally {
      await runStream('hdiutil', ['detach', mount, '-quiet'], { onLine: log }).catch(() => {});
    }
  }
  if (IS_MAC && type === 'app') return copyMacApp(f, { log, signal });
  if (IS_MAC && type === 'pkg') {
    progress(-1, `${name}: finish the installer window`);
    await runStream('open', ['-W', f], { onLine: log, signal });
    return { method: 'installer' };
  }
  if (!IS_WIN && !IS_MAC && type === 'deb') {
    const pkg = runSync('dpkg-deb', ['-f', f, 'Package'], { timeout: 10000 }).stdout.trim();
    progress(-1, `Installing ${pkg || name} — enter your password when asked`);
    const code = await runElevated(which('apt-get') ? 'apt-get' : 'dpkg', which('apt-get') ? ['install', '-y', f] : ['-i', f], { log, signal });
    if (code !== 0) throw new Error(`Package installation failed (${code})`);
    return { method: 'deb', pkg };
  }
  if (!IS_WIN && !IS_MAC && type === 'rpm') {
    const pkg = runSync('rpm', ['-qp', '--qf', '%{NAME}', f], { timeout: 10000 }).stdout.trim();
    progress(-1, `Installing ${pkg || name} — enter your password when asked`);
    const code = await runElevated(which('dnf') ? 'dnf' : 'rpm', which('dnf') ? ['install', '-y', f] : ['-i', f], { log, signal });
    if (code !== 0) throw new Error(`Package installation failed (${code})`);
    return { method: 'rpm', pkg };
  }
  if (type === 'appimage') return installPortable([artifact], app, { installRoot, log, signal });
  throw new Error(`Don't know how to install ${name} on this OS`);
}

async function copyMacApp(src, { log }) {
  const dest = path.join(fs.existsSync('/Applications') && canWrite('/Applications') ? '/Applications' : path.join(os.homedir(), 'Applications'), path.basename(src));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  log(`Copying ${path.basename(src)} to ${path.dirname(dest)}`);
  fs.rmSync(dest, { recursive: true, force: true });
  const code = await runStream('ditto', [src, dest], { onLine: log });
  if (code !== 0) throw new Error(`Copy failed (${code})`);
  runSync('xattr', ['-dr', 'com.apple.quarantine', dest], { timeout: 10000 });
  return { method: 'app', location: dest, exe: dest };
}

function canWrite(dir) { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } }

/** Copies build output into the apps folder and makes a shortcut. Returns the record. */
async function installPortable(files, app, { installRoot, main = '', log }) {
  const name = (app.meta && app.meta.displayName) || app.path || 'app';
  const dest = path.join(installRoot, slug(name));
  fs.mkdirSync(installRoot, { recursive: true });
  const tmp = `${dest}.new`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of files) {
    const st = fs.statSync(f.path);
    const target = path.join(tmp, f.dirMode ? '' : path.basename(f.path));
    if (st.isDirectory()) fs.cpSync(f.path, f.dirMode ? tmp : target, { recursive: true });
    else fs.copyFileSync(f.path, target);
  }
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  // The program: the main binary named like the app, else the only executable.
  const all = walkFiles(dest, 2).filter((f) => isExecutable(f));
  const wanted = [main, app.meta && app.meta.mainBinary, app.meta && app.meta.name, name].map(normName).filter(Boolean);
  const exe = all.find((f) => wanted.includes(normName(path.basename(f).replace(/\.(exe|appimage)$/i, '')))) || pickMain(all) || '';
  if (exe && !IS_WIN) { try { fs.chmodSync(exe, 0o755); } catch { /* read-only fs */ } }
  log(`Copied to ${dest}${exe ? ` — program ${path.basename(exe)}` : ''}`);
  // MLA_NO_SHORTCUTS=1: tests leave the Start menu / applications folder alone.
  const shortcut = exe && !process.env.MLA_NO_SHORTCUTS ? makeShortcut(name, exe, log) : '';
  return { method: 'portable', location: dest, exe, shortcut };
}

/** Without a name match: helpers (setup, tests, generators, servers …) last, then the largest program. */
function pickMain(files) {
  const helper = /setup|install|test|bench|report|gen[-_]|serve|server|helper|tool|cli$/i;
  const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  return [...files].sort((a, b) => {
    const ha = helper.test(path.basename(a).replace(/\.(exe|appimage)$/i, '')) ? 1 : 0;
    const hb = helper.test(path.basename(b).replace(/\.(exe|appimage)$/i, '')) ? 1 : 0;
    return ha - hb || size(b) - size(a);
  })[0];
}

function isExecutable(f) {
  if (IS_WIN) return /\.exe$/i.test(f) && !/unins|crashpad|createdump|apphost/i.test(path.basename(f));
  if (/\.AppImage$/i.test(f)) return true;
  try { const st = fs.statSync(f); return st.isFile() && (st.mode & 0o111) !== 0 && !/\.(so|dylib|d|rlib|a|sh)$/i.test(f) && !path.basename(f).startsWith('.'); } catch { return false; }
}

function makeShortcut(name, exe, log) {
  try {
    if (IS_WIN) {
      const dir = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'MyLauncher Apps');
      fs.mkdirSync(dir, { recursive: true });
      const lnk = path.join(dir, `${name.replace(/[\\/:*?"<>|]/g, '_')}.lnk`);
      const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:MLA_LNK);$s.TargetPath=$env:MLA_EXE;$s.WorkingDirectory=$env:MLA_DIR;$s.Save()`;
      runSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20000, env: { ...process.env, MLA_LNK: lnk, MLA_EXE: exe, MLA_DIR: path.dirname(exe) } });
      return isFile(lnk) ? lnk : '';
    }
    if (!IS_MAC) {
      const dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `mylauncher-${slug(name).toLowerCase()}.desktop`);
      fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=${name}\nExec="${exe}"\nPath=${path.dirname(exe)}\nTerminal=false\nCategories=Utility;\n`);
      return file;
    }
  } catch (err) { log(`Shortcut not created: ${err.message}`); }
  return '';
}

// ── Removing ─────────────────────────────────────────────

/**
 * Uninstalls. Windows runs the app's own uninstaller (its window is the user's step,
 * or quietly with `silent`), then waits until its registry entry is gone.
 */
async function uninstall(app, inst, { silent = false, log, progress, signal }) {
  if (!inst) throw new Error('The program is not installed');
  if (inst.method === 'portable') {
    progress(-1, 'Removing the program folder');
    if (inst.location && isDir(inst.location)) fs.rmSync(inst.location, { recursive: true, force: true });
    if (inst.shortcut) {
      fs.rmSync(inst.shortcut, { force: true });
      try { if (!fs.readdirSync(path.dirname(inst.shortcut)).length && /MyLauncher Apps$/.test(path.dirname(inst.shortcut))) fs.rmdirSync(path.dirname(inst.shortcut)); } catch { /* keep it */ }
    }
    return true;
  }
  if (IS_WIN) {
    const cmd = (silent && inst.quietUninstall) || inst.uninstall;
    if (!cmd) throw new Error('The program has no uninstaller registered');
    progress(-1, silent ? 'Removing the program' : 'Finish the uninstaller window');
    let line = cmd;
    if (silent && !inst.quietUninstall) line = /msiexec/i.test(cmd) ? cmd.replace(/\/I/i, '/X') + ' /passive' : `${cmd} /S`;
    if (/msiexec/i.test(line) && !silent) line = line.replace(/\/I(\{)/i, '/X$1');
    log(`$ ${line}`);
    const code = await runStream(line, [], { shell: true, onLine: log, signal });
    log(`Uninstaller exited with ${code}`);
    const gone = await waitFor(async () => (await refreshInstalled()) && !windowsInstalled().some((e) => e.key === inst.key), { timeoutMs: silent ? 600000 : 3600000, signal });
    if (!gone) throw new Error('The program is still installed (the uninstaller was cancelled?)');
    return true;
  }
  if (IS_MAC) {
    progress(-1, 'Moving the app to the Trash');
    const code = await runStream('osascript', ['-e', `tell application "Finder" to delete POSIX file ${JSON.stringify(inst.location)}`], { onLine: log, signal });
    if (code !== 0) fs.rmSync(inst.location, { recursive: true, force: true });
    return true;
  }
  if (inst.method === 'deb' || inst.method === 'rpm') {
    progress(-1, 'Removing the package — enter your password when asked');
    const pm = inst.method === 'deb' ? (which('apt-get') ? ['apt-get', ['remove', '-y', inst.pkg]] : ['dpkg', ['-r', inst.pkg]]) : (which('dnf') ? ['dnf', ['remove', '-y', inst.pkg]] : ['rpm', ['-e', inst.pkg]]);
    const code = await runElevated(pm[0], pm[1], { log, signal });
    if (code !== 0) throw new Error(`Package removal failed (${code})`);
    return true;
  }
  throw new Error('Don\'t know how to remove this program');
}

// ── Running ──────────────────────────────────────────────

function launch(inst) {
  if (!inst) throw new Error('The program is not installed');
  const opts = { detached: true, stdio: 'ignore', windowsHide: false };
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MLA_HOST;
  if (IS_MAC && inst.location && inst.location.endsWith('.app')) { spawn('open', ['-a', inst.location], { ...opts, env }).unref(); return true; }
  const exe = inst.exe;
  if (exe && isFile(exe)) {
    spawn(exe, [], { ...opts, env, cwd: path.dirname(exe) }).unref();
    return true;
  }
  if (inst.shortcut && isFile(inst.shortcut)) {
    if (IS_WIN) spawn('cmd', ['/d', '/c', 'start', '""', inst.shortcut], { ...opts, env }).unref();
    else spawn('gtk-launch', [path.basename(inst.shortcut, '.desktop')], { ...opts, env }).unref();
    return true;
  }
  throw new Error('The program file was not found');
}

// ── User data ────────────────────────────────────────────

function dataBases() {
  const h = os.homedir();
  if (IS_WIN) return [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean);
  if (IS_MAC) return [path.join(h, 'Library', 'Application Support'), path.join(h, 'Library', 'Caches'), path.join(h, 'Library', 'Preferences'), path.join(h, 'Library', 'WebKit'), path.join(h, 'Library', 'Saved Application State')];
  return [process.env.XDG_CONFIG_HOME || path.join(h, '.config'), process.env.XDG_DATA_HOME || path.join(h, '.local', 'share'), process.env.XDG_CACHE_HOME || path.join(h, '.cache')];
}

/** The folders an app is likely to keep its data in (existing ones only). */
function suggestDataPaths(app, exclude = []) {
  const m = app.meta || {};
  const names = [...new Set([m.identifier, m.productName, m.displayName, m.name, m.productName && m.productName.replace(/\s+/g, ''), m.productName && m.productName.toLowerCase().replace(/\s+/g, '-')].filter((n) => n && String(n).length >= 3))];
  const out = [];
  for (const base of dataBases()) {
    for (const n of names) {
      const p = path.join(base, n);
      if (isDir(p) && !out.includes(p)) out.push(p);
      if (IS_MAC) { const plist = path.join(base, `${n}.plist`); if (isFile(plist)) out.push(plist); }
    }
  }
  if (IS_WIN && m.identifier) {
    const wv = path.join(process.env.LOCALAPPDATA || '', m.identifier);
    if (isDir(wv) && !out.includes(wv)) out.push(wv);
  }
  // Never the program's own folder (a per-user installer puts it next to the data, e.g. %LOCALAPPDATA%\<name>).
  const ex = exclude.filter(Boolean).map((p) => path.resolve(p).toLowerCase());
  return out.filter((p) => { const q = path.resolve(p).toLowerCase(); return !ex.some((e) => e === q || e.startsWith(q + path.sep) || q.startsWith(e + path.sep)); });
}

/**
 * A data path may be removed only when it is a folder / file INSIDE one of the
 * per-user data folders (or the home folder at depth ≥ 2), never one of them itself.
 */
function isSafeDataPath(p) {
  if (!p || typeof p !== 'string') return false;
  const abs = path.resolve(p);
  const h = path.resolve(os.homedir());
  const norm = (x) => (IS_WIN ? x.toLowerCase() : x);
  const bases = [...dataBases(), path.join(h, 'Documents')].map((b) => path.resolve(b));
  if ([h, ...bases].some((b) => norm(b) === norm(abs))) return false;
  if (bases.some((b) => norm(abs).startsWith(norm(b) + path.sep))) return true;
  if (norm(abs).startsWith(norm(h) + path.sep)) return path.relative(h, abs).split(path.sep).length >= 2 && !/^(Desktop|Documents|Downloads|Pictures|Music|Videos|OneDrive)/i.test(path.relative(h, abs));
  return false;
}

function describeDataPaths(paths) {
  return (paths || []).map((p) => ({ path: p, exists: exists(p), safe: isSafeDataPath(p), size: exists(p) ? dirSize(p, 50000) : 0 }));
}

function removeDataPaths(paths, log = () => {}) {
  const removed = [];
  const refused = [];
  for (const p of paths || []) {
    if (!isSafeDataPath(p)) { refused.push(p); log(`Refused (not a per-app data folder): ${p}`); continue; }
    if (!exists(p)) continue;
    try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); removed.push(p); log(`Removed ${p}`); } catch (err) { refused.push(p); log(`Could not remove ${p}: ${err.message}`); }
  }
  return { removed, refused };
}

module.exports = {
  windowsInstalled, refreshInstalled, rememberIn, inventoryState, parseRegFile, namesOf, findInstalled, findArtifacts, runInstaller, installPortable, uninstall, launch,
  suggestDataPaths, isSafeDataPath, describeDataPaths, removeDataPaths, waitFor, globToRe, typeOf, exeOfEntry,
};
