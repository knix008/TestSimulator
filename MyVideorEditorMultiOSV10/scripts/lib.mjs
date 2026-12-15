// Shared by the project's scripts: paths, version, copying, running programs, terminal colours.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NAME = 'MyVideoEditor';
// The drive letter as the disk spells it: some tools compare paths case-sensitively.
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/^[a-z]:/, (d) => d.toUpperCase());
export const at = (...parts) => path.join(root, ...parts);
export const read = (file) => fs.readFileSync(at(file), 'utf8');
export const version = () => JSON.parse(read('package.json')).version;

const tty = process.stdout.isTTY || process.env.FORCE_COLOR;
const paint = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : String(text));
export const c = { red: paint('31'), green: paint('32'), yellow: paint('33'), blue: paint('34'), cyan: paint('36'), dim: paint('2'), bold: paint('1'), bgGreen: paint('30;42'), bgRed: paint('97;41'), bgYellow: paint('30;43'), bgBlue: paint('97;44') };

/** Copies a folder; `skip(name)` leaves files out. Returns the number of files. */
export function copyDir(from, to, skip = (name) => name === '.keep' || name === '.gitkeep') {
  if (!fs.existsSync(from)) return 0;
  let n = 0;
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip(entry.name)) continue;
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) n += copyDir(a, b, skip);
    else { fs.copyFileSync(a, b); n += 1; }
  }
  return n;
}

/** Every file under a folder, as paths with forward slashes relative to it. */
export function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

export function commit() {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return 'none'; }
}

/** buildinfo.js: what the page shows as version, build time and commit. */
export function buildInfo(profile) {
  return `globalThis.__MYVIDEOEDITOR_BUILD__ = ${JSON.stringify({ version: version(), commit: commit(), date: new Date().toISOString(), profile })};\n`;
}

const cleanEnv = (extra = {}) => { const env = { ...process.env, ...extra }; delete env.ELECTRON_RUN_AS_NODE; return env; };

/** Runs a program with its output shown; stops the script when it fails. */
export function run(program, args, { env = {}, cwd = root } = {}) {
  const result = spawnSync(program, args, { cwd, stdio: 'inherit', env: cleanEnv(env) });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} ${args.join(' ')} ended with ${result.status}`);
}

/** The Tauri command line of node_modules, run by this Node (no shell, so no quoting troubles). */
export const tauriCli = () => at('node_modules', '@tauri-apps', 'cli', 'tauri.js');
export function tauri(args, options) {
  if (!fs.existsSync(tauriCli())) throw new Error('Run "npm install" first (the Tauri command line is missing).');
  run(process.execPath, [tauriCli(), ...args], options);
}

export function freePort(from = 0) {
  const listen = (port) => new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () => { const found = server.address().port; server.close(() => resolve(found)); });
  });
  return (async () => {
    for (let port = from; port && port < from + 50; port += 1) { const found = await listen(port); if (found) return found; }
    return listen(0);
  })();
}

export const hostOs = () => (process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux');
export const isMain = (url) => process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(url).toLowerCase();
export const size = (bytes) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e3).toFixed(1)} KB`);

/** Runs main() and turns an error into a red line and exit code 1. */
export function main(url, task) {
  if (!isMain(url)) return;
  Promise.resolve().then(task).catch((error) => { console.error(c.red(`✖ ${error.message}`)); if (process.env.DEBUG) console.error(error); process.exit(1); });
}
