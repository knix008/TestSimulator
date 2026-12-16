// Starts the debug app for a test or the documents' pictures: its own settings folder, off the screen,
// without taking the keyboard, and only for this computer. And a small X program, spoken by hand.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attach } from './cdp.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

/** config: the server's settings (src-tauri/src/engine.rs Settings). */
export async function startApp(config = {}, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'myx-app-'));
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ display: 60, activate: false, ...config }));
  const debug = await freePort();
  const child = spawn(process.env.MYX_APP, [], {
    env: {
      ...process.env,
      MYX_CONFIG_DIR: dir,
      MYX_QUIET: '1',
      WEBVIEW2_USER_DATA_FOLDER: join(dir, 'webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debug} --remote-allow-origins=* --disable-features=CalculateNativeWinOcclusion`,
      ...env,
    },
    stdio: 'ignore',
  });
  const stop = async () => {
    if (child.exitCode === null) {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGKILL');
      await gone;
    }
    for (let i = 0; i < 20; i += 1) {
      await sleep(250);
      try { rmSync(dir, { recursive: true, force: true }); return; } catch { /* the page's processes are still ending */ }
    }
  };
  try {
    const page = await attach(debug, (t) => t.url.includes('tauri.localhost') || t.url.startsWith('tauri:'));
    await page.waitFor(() => document.documentElement.classList.contains('ready') && globalThis.__myx, { timeout: 30000 });
    return {
      child, debug, dir, page, stop,
      saved: () => JSON.parse(readFileSync(file, 'utf8')),
      api: (command, args = {}) => page.eval((c, a) => globalThis.__myx.call(c, a), command, args),
      // Fired, not awaited: a popup's command finishes only when the popup closes.
      run: (command) => page.eval((c) => { globalThis.__myx.run(c); return true; }, command),
    };
  } catch (e) {
    await stop();
    throw e;
  }
}

/** Starts the program as a server for browsers (`--web`), with a settings folder of its own. */
export async function startWeb(args = [], env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'myx-web-'));
  const child = spawn(process.env.MYX_APP, ['--web', '--port', '0', ...args], { env: { ...process.env, MYX_CONFIG_DIR: dir, MYX_NO_WSL: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
  for (let i = 0; i < 150 && child.exitCode === null && !out.includes('Ctrl+C'); i += 1) await sleep(100);
  const address = out.match(/http:\/\/127\S+/)?.[0];
  return {
    child, dir, out: () => out, address, origin: address && new URL(address).origin,
    stop: async () => {
      if (child.exitCode === null) { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await gone; }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * A program of the X protocol: opens a connection, and with `name` makes a window (a quiet run draws none on the screen).
 * Resolves to { ok, reason, closed: Promise, end() }.
 */
export async function xProgram(port, { name = '', key = null } = {}) {
  const sock = connect(port, '127.0.0.1');
  const closed = new Promise((r) => { sock.once('close', r); sock.on('error', () => {}); });
  const chunks = [];
  let wake = () => {};
  sock.on('data', (d) => { chunks.push(d); wake(); });
  sock.once('close', () => wake());
  const need = async (n) => {
    for (;;) {
      const all = Buffer.concat(chunks);
      if (all.length >= n) return all;
      if (sock.destroyed) throw new Error(`the server closed the connection after ${all.length} bytes`);
      await new Promise((r) => { wake = r; });
    }
  };
  const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  const [auth, data] = key ? [Buffer.from('MIT-MAGIC-COOKIE-1'), Buffer.from(key, 'hex')] : [Buffer.alloc(0), Buffer.alloc(0)];
  const head = Buffer.alloc(12);
  head.write('l');
  head.writeUInt16LE(11, 2);
  head.writeUInt16LE(auth.length, 6);
  head.writeUInt16LE(data.length, 8);
  sock.write(Buffer.concat([head, pad(auth), pad(data)]));
  const first = await need(8);
  const setup = await need(8 + first.readUInt16LE(6) * 4);
  if (setup[0] !== 1) return { ok: false, reason: setup.subarray(8, 8 + setup[1]).toString(), closed, end: () => sock.destroy() };
  if (name) {
    const base = setup.readUInt32LE(12);
    const root = setup.readUInt32LE(40 + pad(Buffer.alloc(setup.readUInt16LE(24))).length + setup[29] * 8);
    const make = Buffer.alloc(32);
    make[0] = 1;
    make.writeUInt16LE(8, 2);
    make.writeUInt32LE(base + 1, 4);
    make.writeUInt32LE(root, 8);
    make.writeUInt16LE(300, 16);
    make.writeUInt16LE(200, 18);
    make.writeUInt16LE(1, 22);
    const text = pad(Buffer.from(`${name}\0${name}\0`));
    const cls = Buffer.alloc(24);
    cls[0] = 18;
    cls.writeUInt16LE(6 + text.length / 4, 2);
    cls.writeUInt32LE(base + 1, 4);
    cls.writeUInt32LE(67, 8); // WM_CLASS
    cls.writeUInt32LE(31, 12); // STRING
    cls[16] = 8;
    cls.writeUInt32LE(name.length * 2 + 2, 20);
    const map = Buffer.alloc(8);
    map[0] = 8;
    map.writeUInt16LE(2, 2);
    map.writeUInt32LE(base + 1, 4);
    sock.write(Buffer.concat([make, cls, text, map]));
  }
  return { ok: true, closed, end: () => sock.destroy() };
}
