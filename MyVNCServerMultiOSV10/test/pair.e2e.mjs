// MyVNCClient (the desktop app, debug build) against MyVNCServer (the headless server, debug build):
// the two programs of this pair talk to each other for real. `cargo xtask test --only pair` in either
// project builds the other one from its folder next to this one. This file is the same in both projects.
//
// The client is driven over CDP; the server is driven and checked through its admin API, its event
// stream and its file folder. The server shows its test picture, which draws the last key it got as a
// grey block at (36, 36) and the remote pointer as a dark cross, so input is seen on the client's canvas.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { attach, suite } from './cdp.mjs';

const env = process.env;
const rfb = Number(env.MYVNC_RFB);
const http = `http://127.0.0.1:${env.MYVNC_HTTP}`;
const tmp = env.MYVNC_TMP;
const remoteFiles = env.MYVNC_FILES;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = suite();
const assert = (cond, message) => { if (!cond) throw new Error(message); };

writeFileSync(join(remoteFiles, 'hello.txt'), 'hello');

// ───────────────────────── the server: admin API and event stream

let token = '';
async function admin(cmd, args = {}) {
  const res = await fetch(`${http}/api/${cmd}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': token }, body: JSON.stringify(args) });
  const body = await res.json();
  if (body.error) throw new Error(`server ${cmd}: ${body.error}`);
  return cmd === 'login' ? body : body.ok;
}
const clients = () => admin('clients');
const setConfig = (config) => admin('setConfig', { config });
/** The server's settings at the start: each test that changes them puts them back. */
let startConfig;

const events = [];
let eventStream;
async function listen() {
  eventStream = new AbortController();
  const res = await fetch(`${http}/api/events?token=${encodeURIComponent(token)}`, { signal: eventStream.signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          for (const line of block.split('\n')) if (line.startsWith('data: ')) { try { events.push(JSON.parse(line.slice(6))); } catch { /* not JSON */ } }
        }
      }
    } catch { /* stopped */ }
  })();
}

async function until(what, fn, timeout = 10000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(150);
  }
  throw new Error(`timed out: ${what}`);
}

// ───────────────────────── the client: the desktop app over CDP

const config = join(tmp, 'client');
mkdirSync(config, { recursive: true });
const debugPort = 9200 + Math.floor(Math.random() * 300);
const app = spawn(env.MYVNC_APP, [], {
  env: { ...env, MYVNCCLIENT_CONFIG_DIR: config, WEBVIEW2_USER_DATA_FOLDER: join(config, 'webview'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-allow-origins=*` },
  stdio: 'ignore',
});
const stop = () => { try { app.kill(); } catch { /* gone */ } };
process.on('exit', stop);

let page;
const api = (command, args = {}) => page.eval((c, a) => globalThis.__myvnc.call(c, a), command, args);
const sessions = () => page.eval(() => globalThis.__myvnc.state.sessions.map((x) => ({ id: x.id, status: x.status, closed: x.closed, reverse: x.reverse, remoteClip: x.remoteClip ?? '', chat: (x.chat ?? []).map((c) => ({ text: c.text, incoming: c.incoming })), info: x.info && { width: x.info.width, height: x.info.height, name: x.info.name, security: x.info.security, encrypted: x.info.encrypted, files: x.info.files, chat: x.info.chat } })));
const session = async (id) => (await sessions()).find((x) => x.id === id);
const close = (id) => page.eval((sid) => { globalThis.__myvnc.closeSession(sid, { ask: false }); return true; }, id);
const closeAll = async () => { for (const x of await sessions()) await close(x.id); await sleep(300); };

/** Answers the trust and password questions the way a person would, until the session settles. */
async function settle(id, { password = '', trust = true, timeout = 15000 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const one = await session(id);
    if (!one) throw new Error(`session ${id} is gone`);
    if (one.status !== 'connecting') return one;
    await page.eval((pw, ok) => {
      const p = document.querySelector('[data-popup]');
      if (!p) return false;
      const secret = p.querySelector('input[type="password"]');
      if (secret) {
        secret.value = pw;
        secret.dispatchEvent(new Event('input', { bubbles: true }));
        p.querySelector('.popup-foot .button.primary')?.click();
        return true;
      }
      if (p.querySelector('.fingerprint')) {
        (ok ? p.querySelector('.popup-foot .button.primary') : p.querySelector('.popup-foot .button:not(.primary)'))?.click();
        return true;
      }
      return false;
    }, password, trust);
    await sleep(200);
  }
  const popup = await page.eval(() => [...document.querySelectorAll('[data-popup]')].map((p) => `${p.dataset.popup}: ${p.innerText.replace(/\s+/g, ' ').slice(0, 120)}`).join(' / '));
  const server = (await clients().catch(() => [])).map((c) => `${c.id} ${c.state} ${c.method}`).join(', ');
  throw new Error(`session ${id} did not settle (popups: ${popup || 'none'}; server clients: ${server || 'none'})`);
}

/** Connects to the server with these options (the password is given up front unless `ask`). */
async function open(options = {}, { password = env.MYVNC_PASSWORD, ask = false, wait = true } = {}) {
  const id = await page.eval(async (a) => (await globalThis.__myvnc.connect(a.options, { password: a.password }))?.id, { options: { host: '127.0.0.1', port: rfb, ...options }, password: ask ? '' : password });
  assert(id != null, 'could not start a session');
  return wait ? settle(id, { password }) : { id };
}

/** The colour at (x, y) of a session's canvas. */
const pixel = (id, x, y) => page.eval((sid, px, py) => {
  const c = globalThis.__myvnc.state.sessions.find((v) => v.id === sid)?.viewer?.canvas;
  if (!c || !c.width) return null;
  return [...c.getContext('2d').getImageData(px, py, 1, 1).data.slice(0, 3)];
}, id, x, y);
const near = (a, b, tol) => Array.isArray(a) && a.every((v, i) => Math.abs(v - b[i]) <= tol);
const hex = (c) => (c ? c.map((v) => v.toString(16).padStart(2, '0')).join('') : 'none');

// The test picture's bands, away from the moving square and the gradient below them.
const BANDS = [[80, 300, [0x2b, 0x3a, 0x55]], [160 * 4 + 80, 300, [0xe0, 0xc3, 0x5a]]];
async function picture(id, tol) {
  for (const [x, y, want] of BANDS) {
    await until(`band colour at ${x},${y} is ${hex(want)} (now ${hex(await pixel(id, x, y))})`, async () => near(await pixel(id, x, y), want, tol), 10000);
  }
}

/** The server's record of the newest client. */
const newest = async () => (await clients()).sort((a, b) => b.id - a.id)[0];

try {
  await s.test('the server is up and its admin API answers (the right password only)', async () => {
    const res = await fetch(`${http}/api/login`, { method: 'POST', body: JSON.stringify({ password: 'not-it' }) });
    assert(res.status === 401, `a wrong admin password got ${res.status}`);
    token = (await admin('login', { password: env.MYVNC_ADMIN_PASSWORD })).token;
    assert(token, 'no token');
    // The tests try wrong passwords on purpose: the server's block list is checked by itself at the end.
    startConfig = await setConfig({ blacklist: false });
    assert(startConfig.capture === 'test', `the server does not show its test picture: ${startConfig.capture}`);
    await listen();
  });

  page = await attach(debugPort, (t) => t.url.startsWith('http://tauri.localhost') || t.url.startsWith('tauri://'), 40000);
  await page.waitFor(() => document.documentElement.classList.contains('ready') && Boolean(globalThis.__myvnc), { timeout: 30000 });

  let main;
  await s.test('connect: the client trusts the server\'s identity, logs in, and the server\'s picture arrives with its colours', async () => {
    const { id } = await open({}, { wait: false });
    await page.waitFor(() => document.querySelector('[data-popup] .fingerprint'), { timeout: 10000, message: 'the client did not ask to trust the server' });
    main = await settle(id, { password: env.MYVNC_PASSWORD });
    assert(main.status === 'connected', JSON.stringify(main.closed));
    assert(main.info.width === 1280 && main.info.height === 720, `size ${main.info.width}×${main.info.height}`);
    assert(main.info.encrypted, `not encrypted: ${main.info.security}`);
    assert(main.info.name, 'the server sent no desktop name');
    await picture(main.id, 16);
    const mine = await newest();
    assert(mine.state === 'active' && mine.encrypted && mine.address.startsWith('127.0.0.1'), JSON.stringify(mine));
    assert(mine.method && mine.method !== 'none', `the server logged in by "${mine.method}"`);
  });

  await s.test('the server knows the client by its identity the next time (known servers)', async () => {
    const known = await api('known_list');
    assert(known.some((k) => k.key.includes(String(rfb))), JSON.stringify(known));
    const again = await open();
    assert(again.status === 'connected', JSON.stringify(again.closed));
    await close(again.id);
  });

  await s.test('a wrong password is refused by the server; the client says "authentication failed"', async () => {
    const bad = await open({}, { password: 'wrong-pw' });
    assert(bad.status === 'closed' && bad.closed.code === 'authFailed', JSON.stringify(bad.closed));
    await close(bad.id);
  });

  await s.test('the view-only password: the server gives no keyboard or pointer', async () => {
    const view = await open({}, { password: env.MYVNC_VIEW_PASSWORD });
    assert(view.status === 'connected', JSON.stringify(view.closed));
    const mine = await newest();
    assert(mine.viewOnly && !mine.permissions.keyboard && !mine.permissions.pointer, JSON.stringify(mine));
    await close(view.id);
  });

  await s.test('keys typed in the client reach the server (the test picture shows the key)', async () => {
    await api('vnc_key', { id: main.id, keysym: 0x62, code: 0x30, down: true });
    await api('vnc_key', { id: main.id, keysym: 0x62, code: 0x30, down: false });
    const want = 0x40 + 0x62;
    await until(`key block (now ${hex(await pixel(main.id, 36, 36))})`, async () => { const p = await pixel(main.id, 36, 36); return p && Math.abs(p[0] - want) < 12 && Math.abs(p[1] - want) < 12; });
  });

  await s.test('the pointer moved in the client moves on the server (the test picture draws it)', async () => {
    await api('vnc_pointer', { id: main.id, x: 1200, y: 600, mask: 0 });
    await until('pointer cross at 1192,600', async () => { const p = await pixel(main.id, 1192, 600); return p && p[0] < 50 && p[1] < 50 && p[2] < 50; });
  });

  for (const [encoding, tol] of [['Tight', 16], ['ZRLE', 4], ['TRLE', 4], ['Hextile', 4], ['Zlib', 4], ['CoRRE', 4], ['RRE', 4], ['Raw', 4]]) {
    await s.test(`encoding ${encoding}: the server sends it and the client draws the picture right`, async () => {
      const one = await open({ encodings: [encoding], jpeg: encoding === 'Tight' });
      try {
        assert(one.status === 'connected', JSON.stringify(one.closed));
        const mine = await until(`the server uses ${encoding}`, async () => { const c = await newest(); return c?.encoding === encoding && c; });
        assert(mine.encodings.includes(encoding), JSON.stringify(mine.encodings));
        await picture(one.id, tol);
      } finally {
        await close(one.id);
      }
    });
  }

  const SECURITY = [
    ['RSA-AES (encryption always)', { encryption: 'always', secVencrypt: false, secRsaAes: true, secTight: false, secVnc: false }, { encryption: 'always' }, (i) => /^RSA-AES/.test(i.security) && i.encrypted],
    ['VeNCrypt with TLS (encryption always)', { encryption: 'always', secVencrypt: true, secRsaAes: false, secTight: false, secVnc: false }, { encryption: 'always' }, (i) => /^VeNCrypt (TLS|X509)/.test(i.security) && i.encrypted],
    ['Tight security (encryption off)', { encryption: 'preferOff', secVencrypt: false, secRsaAes: false, secTight: true, secVnc: false }, { encryption: 'preferOff' }, (i) => i.security === 'Tight' && !i.encrypted],
    ['VNC password (encryption off)', { encryption: 'preferOff', secVencrypt: false, secRsaAes: false, secTight: false, secVnc: true }, { encryption: 'preferOff' }, (i) => i.security === 'VNC' && !i.encrypted],
  ];
  for (const [name, server, client, check] of SECURITY) {
    await s.test(`security: ${name} — the client and the server agree`, async () => {
      await setConfig(server);
      try {
        const one = await open(client);
        try {
          assert(one.status === 'connected', JSON.stringify(one.closed));
          assert(check(one.info), `${one.info.security} (encrypted: ${one.info.encrypted})`);
          await picture(one.id, 16);
          const mine = await newest();
          assert(mine.encrypted === one.info.encrypted, `the server says encrypted ${mine.encrypted}, the client ${one.info.encrypted}`);
        } finally {
          await close(one.id);
        }
      } finally {
        await setConfig({ encryption: startConfig.encryption, secVencrypt: startConfig.secVencrypt, secRsaAes: startConfig.secRsaAes, secTight: startConfig.secTight, secVnc: startConfig.secVnc });
      }
    });
  }

  await s.test('a viewer that asks for encryption is refused by a server that has none', async () => {
    await setConfig({ encryption: 'preferOff', secVencrypt: false, secRsaAes: false, secTight: false, secVnc: true });
    try {
      const one = await open({ encryption: 'always' });
      assert(one.status === 'closed', `connected anyway: ${one.info?.security}`);
      await close(one.id);
    } finally {
      await setConfig({ encryption: startConfig.encryption, secVencrypt: startConfig.secVencrypt, secRsaAes: startConfig.secRsaAes, secTight: startConfig.secTight, secVnc: startConfig.secVnc });
    }
  });

  await s.test('user names: the server\'s user logs in with name and password and is shown by name', async () => {
    await setConfig({ auth: 'users', users: [{ name: 'alice', salt: '', hash: '', enabled: true, permissions: { view: true, keyboard: true, pointer: true, clipboard: true, fileTransfer: true, chat: true, skipQuery: false } }] });
    await admin('setUserPassword', { name: 'alice', password: 'wonder12' });
    try {
      const one = await open({ username: 'alice' }, { password: 'wonder12' });
      try {
        assert(one.status === 'connected', JSON.stringify(one.closed));
        const mine = await newest();
        assert(mine.user === 'alice', JSON.stringify(mine));
      } finally {
        await close(one.id);
      }
      const bad = await open({ username: 'alice' }, { password: 'not-hers' });
      assert(bad.status === 'closed', 'a wrong user password got in');
      await close(bad.id);
    } finally {
      await setConfig({ auth: startConfig.auth, users: [] });
    }
  });

  await s.test('no password: the server lets the client in without asking', async () => {
    await setConfig({ auth: 'none' });
    try {
      const one = await open({}, { password: '' });
      assert(one.status === 'connected', JSON.stringify(one.closed));
      await close(one.id);
    } finally {
      await setConfig({ auth: startConfig.auth });
    }
  });

  await s.test('ask the local user: the client waits until the server\'s user accepts', async () => {
    await setConfig({ queryConnect: true, querySeconds: 30 });
    try {
      const { id } = await open({}, { wait: false });
      const asked = await until('the server asks its user', async () => (await clients()).find((c) => c.state === 'waiting'));
      assert((await session(id)).status === 'connecting', 'connected before the answer');
      await admin('answer', { id: asked.id, accept: true, viewOnly: false });
      const one = await settle(id, { password: env.MYVNC_PASSWORD });
      assert(one.status === 'connected', JSON.stringify(one.closed));
      await close(id);
      const { id: id2 } = await open({}, { wait: false });
      const asked2 = await until('the server asks again', async () => (await clients()).find((c) => c.state === 'waiting'));
      await admin('answer', { id: asked2.id, accept: false, viewOnly: false });
      const two = await settle(id2, { password: env.MYVNC_PASSWORD });
      assert(two.status === 'closed', 'connected though the server\'s user said no');
      await close(id2);
    } finally {
      await setConfig({ queryConnect: false });
    }
  });

  await s.test('access rules: a server rule that denies the client\'s address keeps it out', async () => {
    await setConfig({ accessRules: [{ pattern: '127.0.0.1', action: 'deny', enabled: true, note: 'test' }] });
    try {
      const one = await open();
      assert(one.status === 'closed', 'connected from a denied address');
      await close(one.id);
    } finally {
      await setConfig({ accessRules: startConfig.accessRules ?? [] });
    }
  });

  await s.test('sharing: a second viewer that does not share makes the server close the first one', async () => {
    const first = await open();
    assert(first.status === 'connected', JSON.stringify(first.closed));
    const lone = await open({ shared: false });
    try {
      assert(lone.status === 'connected', JSON.stringify(lone.closed));
      await until('the other viewers are closed', async () => (await session(first.id))?.status === 'closed' && (await session(main.id))?.status === 'closed');
    } finally {
      await close(lone.id);
      await close(first.id);
    }
    await close(main.id);
    main = await open();
    assert(main.status === 'connected', JSON.stringify(main.closed));
  });

  await s.test('clipboard: text the client sends goes through the server to its other viewers', async () => {
    const other = await open();
    try {
      await api('vnc_clipboard', { id: main.id, text: 'from the pair test ✓' });
      await until('the other viewer gets the text', async () => (await session(other.id))?.remoteClip === 'from the pair test ✓');
    } finally {
      await close(other.id);
    }
  });

  await s.test('chat: the client\'s message reaches the server; the server\'s answer reaches the client', async () => {
    const mine = await until('only this client is left on the server', async () => { const list = await clients(); return list.length === 1 && list[0]; });
    await api('vnc_chat', { id: main.id, text: 'Hello server' });
    await until('the server gets the chat', async () => events.some((e) => (e.type === 'chat' || e.kind === 'chat' || 'text' in e) && e.text === 'Hello server'));
    await admin('chat', { id: mine.id, text: 'Hello viewer' });
    await until('the client gets the chat', async () => (await session(main.id))?.chat.some((c) => c.incoming && c.text === 'Hello viewer'));
    await page.eval(async () => { document.querySelectorAll('[data-popup]').forEach((p) => p.querySelector('[data-action="close"]')?.click()); return true; });
  });

  await s.test('file transfer: the client lists, uploads, downloads, makes, renames and deletes in the server\'s folder', async () => {
    assert((await session(main.id)).info.files, 'the server offers no file transfer');
    const list = await api('files_list', { id: main.id, path: '/' });
    const entries = Array.isArray(list) ? list : list?.entries;
    assert(Array.isArray(entries) && entries.some((e) => e.name === 'hello.txt'), `remote list: ${JSON.stringify(list).slice(0, 300)}`);
    const local = join(tmp, 'upload-me.bin');
    const body = Buffer.alloc(300000, 0);
    for (let i = 0; i < body.length; i += 1) body[i] = (i * 31) & 255;
    writeFileSync(local, body);
    await api('files_upload', { id: main.id, remote: '/', paths: [local] });
    await until('the upload arrives whole', async () => existsSync(join(remoteFiles, 'upload-me.bin')) && readFileSync(join(remoteFiles, 'upload-me.bin')).equals(body), 15000);
    const down = join(tmp, 'down');
    mkdirSync(down, { recursive: true });
    await api('files_download', { id: main.id, remote: '/hello.txt', name: 'hello.txt', folder: false, size: 5, local: down });
    await until('the download arrives', async () => existsSync(join(down, 'hello.txt')) && readFileSync(join(down, 'hello.txt'), 'utf8') === 'hello');
    await api('files_action', { id: main.id, action: 'mkdir', path: '/Made by the pair' });
    await until('the folder is made', async () => existsSync(join(remoteFiles, 'Made by the pair')));
    await api('files_action', { id: main.id, action: 'rename', path: '/Made by the pair', to: '/Renamed' });
    await until('the folder is renamed', async () => existsSync(join(remoteFiles, 'Renamed')) && !existsSync(join(remoteFiles, 'Made by the pair')));
    await api('files_action', { id: main.id, action: 'delete', path: '/Renamed' });
    await until('the folder is deleted', async () => !existsSync(join(remoteFiles, 'Renamed')));
  });

  await s.test('the server makes the client view-only, then gives the keyboard back', async () => {
    const mine = await newest();
    await admin('setViewOnly', { id: mine.id, viewOnly: true });
    await until('the server marks it view-only', async () => (await newest()).permissions.keyboard === false);
    await api('vnc_key', { id: main.id, keysym: 0x7a, code: 0x2c, down: true });
    await api('vnc_key', { id: main.id, keysym: 0x7a, code: 0x2c, down: false });
    await sleep(1200);
    const p = await pixel(main.id, 36, 36);
    assert(p && Math.abs(p[0] - (0x40 + 0x7a)) > 12, `a key got through a view-only connection: ${hex(p)}`);
    await admin('setViewOnly', { id: mine.id, viewOnly: false });
    await until('the server gives the keyboard back', async () => (await newest()).permissions.keyboard === true);
    await api('vnc_key', { id: main.id, keysym: 0x7a, code: 0x2c, down: true });
    await api('vnc_key', { id: main.id, keysym: 0x7a, code: 0x2c, down: false });
    await until('the key arrives again', async () => { const q = await pixel(main.id, 36, 36); return q && Math.abs(q[0] - (0x40 + 0x7a)) < 12; });
  });

  await s.test('the server disconnects the client; the client shows that the server closed it', async () => {
    const mine = await newest();
    await admin('disconnect', { id: mine.id });
    const gone = await until('the client sees the end', async () => { const x = await session(main.id); return x?.status === 'closed' && x; });
    assert(gone.closed, JSON.stringify(gone));
    await until('the server lists no client', async () => (await clients()).length === 0);
    await close(main.id);
  });

  await s.test('reverse connection: the server connects to the listening client, and the picture arrives', async () => {
    const port = await new Promise((r) => { const t = createServer(); t.listen(0, '127.0.0.1', () => { const p = t.address().port; t.close(() => r(p)); }); });
    const status = await api('listen_start', { port, options: null });
    assert(status.listening, JSON.stringify(status));
    try {
      await admin('reverse', { host: '127.0.0.1', port, viewOnly: false });
      const first = await until('a reverse session opens', async () => (await sessions()).find((x) => x.reverse));
      // The server still asks for its password: the client asks its user, as for any connection.
      const rev = await settle(first.id, { password: env.MYVNC_PASSWORD });
      assert(rev.status === 'connected', JSON.stringify(rev.closed));
      assert(rev.info.width === 1280 && rev.info.height === 720, JSON.stringify(rev.info));
      await picture(rev.id, 16);
      const mine = await newest();
      assert(mine.via === 'reverse', JSON.stringify(mine));
      await close(rev.id);
    } finally {
      await api('listen_stop');
    }
  });

  await s.test('the server restarts: the client\'s session ends, and the client connects again', async () => {
    const one = await open();
    assert(one.status === 'connected', JSON.stringify(one.closed));
    // (Stopping closes the admin port too, so the API restarts the server in one call.)
    // (The headless server once took the moment of a restart for a stop and ended itself.)
    const bound = await admin('restart');
    assert(bound.rfbPort === rfb, `after the restart: ${JSON.stringify(bound)}`);
    await sleep(1600);
    assert((await admin('status')) != null, 'the server is gone after its restart');
    await until('the session ends when the server stops', async () => (await session(one.id))?.status === 'closed');
    await close(one.id);
    await sleep(500);
    const again = await open();
    assert(again.status === 'connected', JSON.stringify(again.closed));
    await close(again.id);
  });

  await s.test('block list: after wrong passwords the server keeps the client out, until the block is lifted', async () => {
    await setConfig({ blacklist: true, blacklistThreshold: 2, blacklistSeconds: 60 });
    try {
      for (let i = 0; i < 2; i += 1) {
        const bad = await open({}, { password: 'wrong-pw' });
        assert(bad.status === 'closed', 'a wrong password got in');
        await close(bad.id);
      }
      const blocked = await admin('blocklist');
      assert(blocked.some((b) => b.address === '127.0.0.1'), `not blocked: ${JSON.stringify(blocked)}`);
      const kept = await open();
      assert(kept.status === 'closed', 'the right password got in from a blocked address');
      await close(kept.id);
      await admin('clearBlocklist');
      const back = await open();
      assert(back.status === 'connected', JSON.stringify(back.closed));
      await close(back.id);
    } finally {
      await admin('clearBlocklist');
      await setConfig({ blacklist: false });
    }
  });

  await s.test('no script errors in the client during the pair test', async () => {
    await closeAll();
    assert(!page.errors.length, page.errors.join('\n'));
  });
} catch (e) {
  await s.test('the client and the server could be driven together', () => { throw e; });
} finally {
  eventStream?.abort();
  stop();
}
process.exit(s.failed ? 1 : 0);
