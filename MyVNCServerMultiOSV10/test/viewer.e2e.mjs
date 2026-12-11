// The browser viewer's RFB client (src/viewer/rfb.js) under Node against the test server that
// `cargo xtask test` starts (test picture, known passwords): every encoding is decoded and its pixels
// compared with the picture; passwords, input, chat and the admin API's view of the viewer.
import { join, dirname } from 'node:path';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createConnection } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { suite } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { RfbClient, zlibStore, parentOf } = await import(pathToFileURL(join(root, 'src', 'viewer', 'rfb.js')).href);
const env = process.env;
const http = Number(env.MYVNC_HTTP);
const s = suite();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, message) => { if (!cond) throw new Error(message); };

function fakeCanvas() {
  return {
    width: 0, height: 0,
    getContext: () => ({
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData() {}, drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    }),
    toDataURL: () => 'data:,',
  };
}
globalThis.document = { createElement: () => fakeCanvas() };

const BANDS = [0x2b3a55, 0x3e6b8a, 0x4f9d8f, 0x9dbf6a, 0xe0c35a, 0xe08a4a, 0xc95c6b, 0x8a5ca8];
/** Pixels that do not move (the colour bands; green and blue of the gradient) must be exact. */
function check(fb, W, H) {
  let bad = 0; let total = 0; let first = '';
  for (let y = 0; y < H; y += 3) {
    for (let x = 0; x < W; x += 3) {
      if (x < 16 && y < 16) continue;
      if (x >= 0 && x < 1240 && y >= 16 && y < 56) continue; // typed-key blocks
      if (x >= 230 && x < 1050 && y >= 50 && y < 510) continue; // the moving square
      const o = (y * W + x) * 4;
      let exp; let channels = [0, 1, 2];
      if (y > H - 160) { exp = [0, Math.floor(y * 255 / H), 255 - Math.floor(x * 255 / W)]; channels = [1, 2]; } else { const c = BANDS[Math.floor(x / 160) % 8]; exp = [c >> 16, (c >> 8) & 255, c & 255]; }
      total += 1;
      if (channels.some((c) => fb[o + c] !== exp[c])) { bad += 1; if (!first) first = `${x},${y} got ${fb[o]},${fb[o + 1]},${fb[o + 2]} want ${exp}`; }
    }
  }
  return { bad, total, first };
}

/** Connects; resolves after `updates` framebuffer updates (or rejects with the failure). */
function session({ encodings, password = env.MYVNC_PASSWORD, answer, options = {}, updates = 3, timeout = 15000, onReady } = {}) {
  return new Promise((resolve, reject) => {
    const c = new RfbClient(`ws://127.0.0.1:${http}/`, fakeCanvas(), { password: async (ask) => { c.asked = ask; return answer ?? password; }, ...options });
    if (encodings) {
      c.setEncodings = function setEncodings() {
        const b = new DataView(new ArrayBuffer(4 + encodings.length * 4));
        b.setUint8(0, 2); b.setUint16(2, encodings.length);
        encodings.forEach((e, i) => b.setInt32(4 + i * 4, e));
        this.send(new Uint8Array(b.buffer));
      };
    }
    let n = 0;
    const timer = setTimeout(() => { c.disconnect(); reject(new Error(`timeout after ${n} updates`)); }, timeout);
    c.events = [];
    for (const type of ['cursor', 'chat', 'clipboard', 'bell']) c.addEventListener(type, (e) => c.events.push({ type, ...e.detail }));
    c.addEventListener('status', (e) => { if (e.detail.state === 'failed') { clearTimeout(timer); reject(new Error(e.detail.reason)); } });
    c.addEventListener('update', () => {
      n += 1;
      if (n === 1) onReady?.(c);
      if (n === updates) { clearTimeout(timer); resolve(c); }
    });
    c.connect();
  });
}

const ENC = { raw: 0, copyRect: 1, rre: 2, corre: 4, hextile: 5, zlib: 6, tight: 7, trle: 15, zrle: 16, cursor: -239, desktopSize: -223, lastRect: -224, extClipboard: 0xc0a1e5ce | 0 };
const cases = [
  ['Raw', [ENC.raw]], ['RRE', [ENC.rre]], ['CoRRE', [ENC.corre]], ['Hextile', [ENC.hextile]], ['Zlib', [ENC.zlib]], ['ZRLE', [ENC.zrle]], ['TRLE', [ENC.trle]],
  ['Tight (lossless)', [ENC.tight, ENC.lastRect]], ['Tight at compression level 9', [ENC.tight, -256 + 9]], ['CopyRect over ZRLE', [ENC.copyRect, ENC.zrle]],
];
for (const [name, encodings] of cases) {
  await s.test(`viewer decodes ${name} pixel-exact over WebSocket`, async () => {
    const c = await session({ encodings });
    const r = check(c.fb, c.width, c.height);
    c.disconnect();
    assert(r.total > 1000 && r.bad === 0, `${r.bad}/${r.total} pixels wrong; first ${r.first}`);
  });
}

await s.test('viewer receives the cursor shape and the desktop size', async () => {
  const c = await session({ encodings: [ENC.zrle, ENC.cursor, ENC.desktopSize] });
  c.disconnect();
  assert(c.width === 1280 && c.height === 720, `${c.width}×${c.height}`);
  assert(c.events.some((e) => e.type === 'cursor'), 'no cursor shape');
});

await s.test('a wrong password is refused with a reason', async () => {
  let error = '';
  try { (await session({ password: 'wrong-one' })).disconnect(); } catch (e) { error = e.message; }
  assert(error && !error.startsWith('timeout'), `got "${error}"`);
});

await s.test('the view-only password logs in', async () => {
  const c = await session({ encodings: [ENC.zrle], password: env.MYVNC_VIEW_PASSWORD, updates: 1 });
  c.disconnect();
});

await s.test('typed keys reach the server and show in the picture', async () => {
  const c = await session({ encodings: [ENC.zrle], updates: 1 });
  c.key(0x61, true);
  c.key(0x61, false);
  const want = 0x40 + 0x61;
  const end = Date.now() + 5000;
  let px = [];
  while (Date.now() < end) {
    await sleep(100);
    const o = (36 * c.width + 36) * 4;
    px = [c.fb[o], c.fb[o + 1], c.fb[o + 2]];
    if (px.every((v) => v === want)) break;
  }
  c.disconnect();
  assert(px.every((v) => v === want), `block is ${px}, want ${want}`);
});

async function admin(cmd, args = {}) {
  if (!admin.token) {
    const r = await fetch(`http://127.0.0.1:${http}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: env.MYVNC_ADMIN_PASSWORD }) });
    admin.token = (await r.json()).token;
    assert(admin.token, 'admin login failed');
  }
  const r = await fetch(`http://127.0.0.1:${http}/api/${cmd}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': admin.token }, body: JSON.stringify(args) });
  const j = await r.json();
  if (j.error) throw new Error(`${cmd}: ${j.error}`);
  return j.ok;
}

await s.test('the admin API lists the browser viewer, chat goes both ways, disconnect ends it', async () => {
  const c = await session({ encodings: [ENC.zrle], updates: 1 });
  const clients = await admin('clients');
  const me = clients.find((x) => x.websocket || x.via === 'web');
  assert(me, `not listed: ${JSON.stringify(clients)}`);
  await admin('chat', { id: me.id, text: 'hello viewer' });
  const end = Date.now() + 4000;
  while (Date.now() < end && !c.events.some((e) => e.type === 'chat' && e.text === 'hello viewer')) await sleep(50);
  assert(c.events.some((e) => e.type === 'chat' && e.text === 'hello viewer'), `chat not received: ${JSON.stringify(c.events)}`);
  const closed = new Promise((resolve) => c.addEventListener('status', (e) => { if (e.detail.state === 'failed') resolve(true); }));
  await admin('disconnect', { id: me.id });
  assert(await Promise.race([closed, sleep(4000).then(() => false)]), 'not disconnected');
});

const until = async (cond, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end && !cond()) await sleep(30); return cond(); };

await s.test('stored zlib blocks inflate back and carry the right checksum', async () => {
  const { ZlibStream } = await import(pathToFileURL(join(root, 'src', 'viewer', 'inflate.js')).href);
  const { inflateSync } = await import('node:zlib');
  const data = new Uint8Array(150000).map((_, i) => (i * 7) & 255);
  const packed = zlibStore(data);
  assert(Buffer.compare(inflateSync(packed), Buffer.from(data)) === 0, 'node could not read it back');
  const again = new ZlibStream().inflate(packed);
  assert(again.length === data.length && again.every((v, i) => v === data[i]), 'the viewer could not read it back');
  assert(parentOf('/a/b.txt') === '/a' && parentOf('/b.txt') === '/' && parentOf('/a/') === '/', 'parentOf');
});

await s.test('Korean text goes from one viewer to another through the UTF-8 clipboard', async () => {
  const enc = [ENC.zrle, ENC.extClipboard];
  const a = await session({ encodings: enc, updates: 1 });
  const b = await session({ encodings: enc, updates: 1 });
  try {
    assert(await until(() => a.serverClip && b.serverClip), 'the server sent no clipboard capabilities');
    const text = '안녕하세요 — VNC ✓\nsecond line';
    a.clipboard(text);
    const got = await until(() => b.events.some((e) => e.type === 'clipboard' && e.text === text));
    assert(got, `received ${JSON.stringify(b.events.filter((e) => e.type === 'clipboard'))}`);
  } finally { a.disconnect(); b.disconnect(); }
});

await s.test('Tight security gives the viewer file transfer: upload, list, download, folder, rename, delete', async () => {
  const dir = env.MYVNC_FILES;
  assert(dir && existsSync(dir), 'no test folder');
  const c = await session({ encodings: [ENC.zrle], updates: 1 });
  try {
    assert(c.security === 16 && c.files.available, `security ${c.security}, files ${c.files.available}`);
    const body = new Uint8Array(70000).map((_, i) => (i * 13 + 5) & 255);
    let seen = 0;
    await c.upload('/보고서.bin', body, (done) => { seen = done; });
    assert(seen === body.length, `progress ${seen}`);
    const onDisk = readFileSync(join(dir, '보고서.bin'));
    assert(Buffer.compare(onDisk, Buffer.from(body)) === 0, `the server wrote ${onDisk.length} bytes`);
    await c.makeFolder('/inbox');
    const list = await c.listFiles('/');
    assert(list.some((e) => e.name === 'inbox' && e.folder) && list.some((e) => e.name === '보고서.bin' && e.size === body.length && !e.folder), JSON.stringify(list));
    const back = await c.download('/보고서.bin');
    assert(back.length === body.length && back.every((v, i) => v === body[i]), `downloaded ${back.length} bytes`);
    await c.renameFile('/보고서.bin', '/inbox/report.bin');
    assert(existsSync(join(dir, 'inbox', 'report.bin')) && !existsSync(join(dir, '보고서.bin')), 'not renamed');
    await c.removeFile('/inbox/report.bin');
    assert(!existsSync(join(dir, 'inbox', 'report.bin')), 'not deleted');
    let refused = '';
    try { await c.download('/../outside.txt'); } catch (e) { refused = e.message; }
    assert(refused, 'a path outside the folder was not refused');
    let missing = '';
    try { await c.listFiles('/no-such-folder'); } catch (e) { missing = e.message; }
    assert(missing === 'error.listFailed', `listing a missing folder: "${missing}"`);
  } finally { c.disconnect(); }
});

await s.test('the view-only password gets no file transfer', async () => {
  const c = await session({ encodings: [ENC.zrle], password: env.MYVNC_VIEW_PASSWORD, updates: 1 });
  c.disconnect();
  assert(c.security === 16 && !c.files.available, `files offered to a view-only viewer`);
});

for (const [name, type, all] of [['RSA-AES-256 with full encryption', 129, true], ['RSA-AES with full encryption', 5, true], ['RSA-AES-256 for the login only', 130, false], ['RSA-AES for the login only', 6, false]]) {
  await s.test(`${name}: logs in, the picture is pixel-exact and keys get through`, async () => {
    const c = await session({ encodings: [ENC.zrle], options: { security: [type] }, updates: 2 });
    try {
      assert(c.security === type && c.encrypted === all, `security ${c.security}, encrypted ${c.encrypted}`);
      assert(c.asked && c.asked.username === false, `asked ${JSON.stringify(c.asked)}`);
      const r = check(c.fb, c.width, c.height);
      assert(r.total > 1000 && r.bad === 0, `${r.bad}/${r.total} pixels wrong; first ${r.first}`);
      c.key(0x63, true); c.key(0x63, false);
      const o = (36 * c.width + 36) * 4;
      assert(await until(() => c.fb[o] === 0x40 + 0x63), `key block ${c.fb[o]}`);
    } finally { c.disconnect(); }
  });
}

await s.test('RSA-AES: a wrong password is refused with a reason, the view-only one logs in', async () => {
  let error = '';
  try { (await session({ encodings: [ENC.zrle], password: 'wrong-one', options: { security: [129] } })).disconnect(); } catch (e) { error = e.message; }
  assert(error && !error.startsWith('timeout') && !error.startsWith('error.cryptoCheck'), `got "${error}"`);
  const c = await session({ encodings: [ENC.zrle], password: env.MYVNC_VIEW_PASSWORD, options: { security: [129] }, updates: 1 });
  c.disconnect();
});

await s.test('encrypt: true picks full RSA-AES encryption; otherwise Tight comes first', async () => {
  const a = await session({ encodings: [ENC.zrle], options: { encrypt: true }, updates: 1 });
  a.disconnect();
  assert(a.security === 129 && a.encrypted, `with encrypt: ${a.security}`);
  const b = await session({ encodings: [ENC.zrle], updates: 1 });
  b.disconnect();
  assert(b.security === 16 && !b.encrypted, `without: ${b.security}`);
});

await s.test('user accounts: the viewer is asked for a user name, logs in over RSA-AES and is listed by name', async () => {
  const before = await admin('getConfig');
  const full = { view: true, keyboard: true, pointer: true, clipboard: true, fileTransfer: true, chat: true, skipQuery: false };
  try {
    await admin('setConfig', { config: { auth: 'users', users: [{ name: '김철수', enabled: true, permissions: full }] } });
    await admin('setUserPassword', { name: '김철수', password: 'pa55-word' });
    const c = await session({ encodings: [ENC.zrle], answer: { username: '김철수', password: 'pa55-word' }, options: { encrypt: true }, updates: 1 });
    try {
      assert(c.asked?.username === true, `asked ${JSON.stringify(c.asked)}`);
      assert(c.encrypted, 'not encrypted');
      const me = (await admin('clients')).find((x) => x.user === '김철수');
      assert(me, 'not listed by user name');
    } finally { c.disconnect(); }
    let error = '';
    try { (await session({ encodings: [ENC.zrle], answer: { username: '김철수', password: 'nope' }, options: { encrypt: true } })).disconnect(); } catch (e) { error = e.message; }
    assert(error && !error.startsWith('timeout'), `a wrong password: "${error}"`);
  } finally {
    await admin('setConfig', { config: { auth: before.auth, users: before.users } });
  }
});

await s.test('service agent: serves with the given settings and ends when the service that started it ends', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'myvnc-agent-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ port, httpEnabled: false, loopbackOnly: true, capture: 'test', auth: 'none' }));
  // A stand-in for the service: a process that lives until it is killed.
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const agent = spawn(env.MYVNC_SERVER_EXE, ['--session-agent', '--config', join(dir, 'config.json'), '--parent', String(parent.pid)], { stdio: 'ignore' });
  let exited = false;
  agent.on('exit', () => { exited = true; });
  const greet = () => new Promise((resolve) => {
    const sock = createConnection({ host: '127.0.0.1', port }, () => {});
    sock.once('data', (d) => { sock.destroy(); resolve(d.toString('latin1')); });
    sock.once('error', () => resolve(''));
  });
  try {
    let hello = '';
    const end = Date.now() + 10000;
    while (Date.now() < end && !hello.startsWith('RFB')) { hello = await greet(); if (!hello) await sleep(150); }
    assert(hello.startsWith('RFB 003.008'), `no RFB greeting from the agent: "${hello}"`);
    parent.kill();
    assert(await until(() => exited, 8000), 'the agent kept running after its parent ended');
  } finally {
    if (!exited) agent.kill();
    parent.kill();
    await sleep(200);
    rmSync(dir, { recursive: true, force: true });
  }
});

process.exit(s.failed ? 1 : 0);
