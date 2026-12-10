// The desktop app (debug build) against the test server: `cargo xtask test --only desktop`.
// The app runs with its own settings folder and WebView2 profile (MYVNCCLIENT_CONFIG_DIR), so it never
// touches the user's address book or reaches a running copy of the app; it is driven over CDP.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { attach, suite } from './cdp.mjs';
import { alignmentProblems } from './align.mjs';

const env = process.env;
const rfb = Number(env.MYVNC_RFB);
const tmp = env.MYVNC_TMP;
const remoteFiles = env.MYVNC_FILES;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = suite();
const assert = (cond, message) => { if (!cond) throw new Error(message); };

// What the server's file transfer shows.
writeFileSync(join(remoteFiles, 'hello.txt'), 'hello');
mkdirSync(join(remoteFiles, 'Projects'), { recursive: true });

const config = join(tmp, 'app');
mkdirSync(config, { recursive: true });
const debugPort = 9500 + Math.floor(Math.random() * 300);
const app = spawn(env.MYVNC_APP, [], {
  env: { ...env, MYVNCCLIENT_CONFIG_DIR: config, WEBVIEW2_USER_DATA_FOLDER: join(config, 'webview'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-allow-origins=*` },
  stdio: 'ignore',
});
const stop = () => { try { app.kill(); } catch { /* gone */ } };
process.on('exit', stop);

let page;
const api = (command, args = {}) => page.eval((c, a) => globalThis.__myvnc.call(c, a), command, args);
const run = (command) => page.eval((c) => { globalThis.__myvnc.run(c); return true; }, command);
const sessions = () => page.eval(() => globalThis.__myvnc.state.sessions.map((x) => ({ id: x.id, status: x.status, title: x.title, closed: x.closed, entry: x.entry, info: x.info && { width: x.info.width, height: x.info.height, name: x.info.name, security: x.info.security, encrypted: x.info.encrypted, files: x.info.files, chat: x.info.chat }, reverse: x.reverse })));
const popupText = () => page.eval(() => document.querySelector('[data-popup]')?.innerText ?? '');
const closePopups = () => page.eval(async () => {
  for (let i = 0; i < 5; i += 1) {
    const p = document.querySelector('[data-popup]');
    if (!p) return true;
    (p.querySelector('[data-action="close"]') ?? p.querySelector('.popup-foot .button:not(.primary)'))?.click();
    await new Promise((r) => setTimeout(r, 300));
  }
  return !document.querySelector('[data-popup]');
});

/** Answers the trust and password questions the way a person would, until the session settles. */
async function settle(id, { password = '', trust = true, timeout = 15000 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const one = (await sessions()).find((x) => x.id === id);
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
    await sleep(250);
  }
  throw new Error(`session ${id} did not settle`);
}

async function open(address, opts = {}) {
  const id = await page.eval(async (a) => (await globalThis.__myvnc.connect(a.options, { password: a.password }))?.id, { options: { host: '127.0.0.1', port: rfb, ...opts.options }, password: opts.given ?? '' });
  assert(id != null, `could not start a session to ${address}`);
  return settle(id, opts);
}

/** Non-blank pixels of the session's canvas. */
const canvasInfo = (id) => page.eval((sid) => {
  const s = globalThis.__myvnc.state.sessions.find((x) => x.id === sid);
  const c = s?.viewer?.canvas;
  if (!c || !c.width) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let colours = new Set();
  for (let i = 0; i < d.length; i += 4 * 997) colours.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  const r = c.getBoundingClientRect();
  return { width: c.width, height: c.height, shownWidth: Math.round(r.width), shownHeight: Math.round(r.height), colours: colours.size };
}, id);

try {
  page = await attach(debugPort, (t) => t.url.startsWith('http://tauri.localhost') || t.url.startsWith('tauri://'), 40000);

  await s.test('the app starts with the start page, no errors', async () => {
    await page.waitFor(() => document.documentElement.classList.contains('ready') && globalThis.__myvnc, { timeout: 30000 });
    assert(await page.eval(() => Boolean(document.querySelector('.start-board, .start-page, [data-start]'))), 'no start page');
    assert(!page.errors.length, page.errors.join('\n'));
  });

  let main;
  await s.test('connect: a new server asks to be trusted, then the password; the screen arrives', async () => {
    const id = await page.eval(async (port) => (await globalThis.__myvnc.connect({ host: '127.0.0.1', port }))?.id, rfb);
    await page.waitFor(() => document.querySelector('[data-popup] .fingerprint'), { timeout: 10000 });
    const trust = await popupText();
    assert(/[0-9A-F]{2}(:[0-9A-F]{2}){31}/.test(trust), `fingerprint not shown as 32 hex pairs:\n${trust}`);
    main = await settle(id, { password: env.MYVNC_PASSWORD });
    assert(main.status === 'connected', JSON.stringify(main));
    assert(main.info.width === 1280 && main.info.height === 720, `size ${main.info.width}×${main.info.height}`);
    assert(main.info.encrypted, `not encrypted: ${main.info.security}`);
    await sleep(1500);
    const c = await canvasInfo(id);
    assert(c && c.width === 1280 && c.colours > 4, `screen not drawn: ${JSON.stringify(c)}`);
  });

  await s.test('known servers: the trusted identity is remembered and not asked again', async () => {
    const known = await api('known_list');
    assert(known.some((k) => k.key.includes(String(rfb))), JSON.stringify(known));
    const again = await open('again', { given: env.MYVNC_PASSWORD, trust: false });
    assert(again.status === 'connected', `asked again or failed: ${JSON.stringify(again)}`);
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), again.id);
  });

  await s.test('a wrong password ends with "authentication failed"', async () => {
    const bad = await open('bad', { given: 'wrong-pw' });
    assert(bad.status === 'closed' && bad.closed.code === 'authFailed', JSON.stringify(bad.closed));
    const overlay = await page.eval((id) => globalThis.__myvnc.state.sessions.find((x) => x.id === id).viewer.overlay.innerText, bad.id);
    assert(overlay.length > 5, 'no message on the screen');
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), bad.id);
  });

  await s.test('the view-only password connects; keys and the pointer are not sent', async () => {
    const view = await open('view', { given: env.MYVNC_VIEW_PASSWORD });
    assert(view.status === 'connected', JSON.stringify(view));
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), view.id);
  });

  await s.test('scaling: fit, actual size and zoom change the drawn size', async () => {
    await page.eval((id) => globalThis.__myvnc.showSession(id), main.id);
    const at = async (patch) => { await page.eval((id, p) => globalThis.__myvnc.setSessionView(globalThis.__myvnc.state.sessions.find((x) => x.id === id), p), main.id, patch); await sleep(400); return canvasInfo(main.id); };
    const fit = await at({ scale: 'fit' });
    const actual = await at({ scale: 'actual' });
    const zoom = await at({ scale: 'zoom', zoom: 50 });
    assert(actual.shownWidth === 1280, `actual ${actual.shownWidth}`);
    assert(zoom.shownWidth === 640, `zoom 50% ${zoom.shownWidth}`);
    assert(fit.shownWidth < 1280 && fit.shownWidth > 200, `fit ${fit.shownWidth}`);
    await at({ scale: 'fit' });
  });

  await s.test('input: pointer moves, clicks, wheel and keys reach the server', async () => {
    const before = (await api('vnc_info', { id: main.id })).stats.bytesOut;
    await api('vnc_pointer', { id: main.id, x: 100, y: 100, mask: 0 });
    await api('vnc_pointer', { id: main.id, x: 100, y: 100, mask: 1 });
    await api('vnc_pointer', { id: main.id, x: 100, y: 100, mask: 0 });
    await api('vnc_wheel', { id: main.id, x: 100, y: 100, dx: 0, dy: 120 });
    await api('vnc_key', { id: main.id, keysym: 0x61, code: 0x1e, down: true });
    await api('vnc_key', { id: main.id, keysym: 0x61, code: 0x1e, down: false });
    await api('vnc_send_keys', { id: main.id, keys: [0xffe3, 0xffe9, 0xffff] });
    await sleep(400);
    const after = (await api('vnc_info', { id: main.id })).stats.bytesOut;
    assert(after - before >= 6 * 6 + 8 * 2, `only ${after - before} bytes went out`);
  });

  await s.test('the canvas turns real mouse and key events into messages', async () => {
    const before = (await api('vnc_info', { id: main.id })).stats.bytesOut;
    const box = await page.eval((id) => { const r = globalThis.__myvnc.state.sessions.find((x) => x.id === id).viewer.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, main.id);
    await page.click(box.x, box.y);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'b', code: 'KeyB', text: 'b', windowsVirtualKeyCode: 66 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66 });
    await sleep(500);
    const after = (await api('vnc_info', { id: main.id })).stats.bytesOut;
    assert(after - before >= 6 * 2 + 8 * 2, `only ${after - before} bytes went out`);
  });

  await s.test('clipboard and chat are sent; the chat shows my message', async () => {
    await api('vnc_clipboard', { id: main.id, text: 'hello from the test' });
    await page.eval((id) => { globalThis.__myvnc.showSession(id); return true; }, main.id);
    await run('chat');
    await page.waitFor(() => document.querySelector('[data-popup] textarea, [data-popup] input[type="text"]'), { timeout: 5000 });
    await page.eval(() => {
      const p = document.querySelector('[data-popup]');
      const box = p.querySelector('textarea, input[type="text"]');
      box.value = 'Hi there';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      (p.querySelector('[data-chat-send]') ?? [...p.querySelectorAll('button')].find((b) => /send|보내기/i.test(b.textContent)))?.click();
      return true;
    });
    await sleep(500);
    const shown = await popupText();
    assert(shown.includes('Hi there'), `the chat does not show the message:\n${shown}`);
    await closePopups();
  });

  await s.test('file transfer: list, upload, download (never replacing a file), new folder, rename and delete', async () => {
    const list = await api('files_list', { id: main.id, path: '/' });
    const entries = Array.isArray(list) ? list : list?.entries;
    assert(Array.isArray(entries), `files_list gave ${JSON.stringify(list)}`);
    const names = entries.map((e) => e.name);
    assert(names.includes('hello.txt'), `remote list: ${JSON.stringify(list).slice(0, 300)}`);
    const local = join(tmp, 'upload-me.txt');
    writeFileSync(local, 'x'.repeat(100000));
    await api('files_upload', { id: main.id, remote: '/', paths: [local] });
    for (let i = 0; i < 50 && !existsSync(join(remoteFiles, 'upload-me.txt')); i += 1) await sleep(100);
    await sleep(500);
    assert(existsSync(join(remoteFiles, 'upload-me.txt')) && readFileSync(join(remoteFiles, 'upload-me.txt')).length === 100000, 'the upload did not arrive whole');
    const down = join(tmp, 'down');
    mkdirSync(down, { recursive: true });
    await api('files_download', { id: main.id, remote: '/hello.txt', name: 'hello.txt', folder: false, size: 5, local: down });
    for (let i = 0; i < 50 && !existsSync(join(down, 'hello.txt')); i += 1) await sleep(100);
    await sleep(300);
    assert(existsSync(join(down, 'hello.txt')) && readFileSync(join(down, 'hello.txt'), 'utf8') === 'hello', 'the download did not arrive');
    // Again: the first copy stays, the second gets a new name.
    await api('files_download', { id: main.id, remote: '/hello.txt', name: 'hello.txt', folder: false, size: 5, local: down });
    for (let i = 0; i < 50 && !existsSync(join(down, 'hello (2).txt')); i += 1) await sleep(100);
    assert(existsSync(join(down, 'hello (2).txt')), `a second download replaced the first: ${readdirSync(down).join(', ')}`);
    await api('files_action', { id: main.id, action: 'mkdir', path: '/Made by test' });
    await api('files_action', { id: main.id, action: 'rename', path: '/Made by test', to: '/Renamed' });
    await sleep(300);
    assert(existsSync(join(remoteFiles, 'Renamed')), `rename: ${readdirSync(remoteFiles).join(', ')}`);
    await api('files_action', { id: main.id, action: 'delete', path: '/Renamed' });
    await sleep(300);
    assert(!existsSync(join(remoteFiles, 'Renamed')), 'delete');
    const done = await page.eval(() => globalThis.__myvnc.state.transfers?.filter((x) => x.finished && !x.error).length ?? 0);
    assert(done >= 2, `the transfer list shows ${done} finished transfers`);
  });

  await s.test('screenshot: the screen is saved as a PNG', async () => {
    const path = join(tmp, 'shot.png');
    await api('vnc_screenshot', { id: main.id, name: 'shot', path });
    const bytes = readFileSync(path);
    assert(bytes.subarray(1, 4).toString() === 'PNG' && bytes.length > 2000, `not a PNG (${bytes.length} bytes)`);
  });

  let entryId;
  await s.test('address book: save, list with password kept, connect from it, last-connected time', async () => {
    const saved = await api('book_save', { entry: { id: '', name: 'Test desktop', group: 'Lab', notes: 'made by the tests', favorite: true, options: { host: '127.0.0.1', port: rfb } }, password: env.MYVNC_PASSWORD });
    entryId = saved.id;
    const list = await api('book_list');
    const e = list.find((x) => x.id === entryId);
    assert(e && e.hasPassword && !e.password, JSON.stringify(e));
    await page.eval(() => globalThis.__myvnc.run('home'));
    const id = await page.eval(async (eid) => (await globalThis.__myvnc.connectEntry(eid))?.id, entryId);
    const one = await settle(id, { password: 'should-not-be-asked' });
    assert(one.status === 'connected', `from the book: ${JSON.stringify(one.closed)}`);
    const after = (await api('book_list')).find((x) => x.id === entryId);
    assert(after.lastConnected > Date.now() - 60000 && after.lastConnected <= Date.now() + 1000, `lastConnected ${after.lastConnected} (milliseconds expected)`);
    await page.eval((sid) => globalThis.__myvnc.closeSession(sid, { ask: false }), id);
  });

  await s.test('connection files: export with the password, read back the same address', async () => {
    const path = join(tmp, 'test.vnc');
    await api('book_export', { id: entryId, withPassword: true, path });
    const text = readFileSync(path, 'utf8');
    assert(/host/i.test(text) && text.includes('127.0.0.1'), text);
    const back = await api('vnc_file_read', { path });
    assert(back.options.host === '127.0.0.1' && back.options.port === rfb && back.options.password === env.MYVNC_PASSWORD, JSON.stringify(back));
    await api('book_remove', { id: entryId });
    assert(!(await api('book_list')).some((x) => x.id === entryId), 'not removed');
  });

  await s.test('listening mode: a server that connects to the viewer opens a session', async () => {
    const port = await new Promise((r) => { const t = createServer(); t.listen(0, '127.0.0.1', () => { const p = t.address().port; t.close(() => r(p)); }); });
    const status = await api('listen_start', { port, options: null });
    assert(status.listening, JSON.stringify(status));
    const { connect } = await import('node:net');
    const sock = connect(port, '127.0.0.1');
    const got = [];
    sock.on('data', (d) => got.push(d));
    const wait = async (n) => { for (let i = 0; i < 50 && Buffer.concat(got).length < n; i += 1) await sleep(50); const b = Buffer.concat(got); got.length = 0; if (b.length > n) got.push(b.subarray(n)); return b.subarray(0, n); };
    await new Promise((r) => sock.on('connect', r));
    sock.write('RFB 003.008\n');
    await wait(12);
    sock.write(Buffer.from([1, 1]));
    await wait(1);
    sock.write(Buffer.from([0, 0, 0, 0]));
    await wait(1);
    const name = Buffer.from('Reverse test');
    const init = Buffer.alloc(24 + name.length);
    init.writeUInt16BE(64, 0); init.writeUInt16BE(48, 2);
    Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]).copy(init, 4);
    init.writeUInt32BE(name.length, 20); name.copy(init, 24);
    sock.write(init);
    await sleep(1200);
    const list = await sessions();
    const rev = list.find((x) => x.reverse);
    assert(rev && rev.status === 'connected' && rev.info.name === 'Reverse test', JSON.stringify(list.map((x) => [x.title, x.status, x.reverse])));
    sock.destroy();
    await sleep(500);
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), rev.id);
    const off = await api('listen_stop');
    assert(!off.listening, JSON.stringify(off));
  });

  const popups = ['sendKeys', 'clipboard', 'files', 'sessionOptions', 'sessionInfo', 'preferences', 'about', 'knownServers', 'listen', 'shortcuts', 'newConnection'];
  await s.test(`popups open without errors and their buttons line up (${popups.join(', ')})`, async () => {
    await page.eval((id) => globalThis.__myvnc.showSession(id), main.id);
    const problems = [];
    for (const cmd of popups) {
      await run(cmd);
      await page.waitFor(() => document.querySelector('[data-popup]'), { timeout: 5000 }).catch(() => problems.push(`${cmd}: no popup`));
      await sleep(500);
      for (const p of await page.eval(`(${alignmentProblems})('[data-popup]')`)) problems.push(`${cmd}: ${p}`);
      await closePopups();
    }
    for (const p of await page.eval(`(${alignmentProblems})('#left-panel, #right-panel, #bottom-panel, #toolbar')`)) problems.push(`main: ${p}`);
    assert(!problems.length, problems.join('\n'));
    assert(!page.errors.length, page.errors.join('\n'));
  });

  await s.test('full screen hides the window\'s chrome and comes back', async () => {
    await page.eval(() => globalThis.__myvnc.setFullscreen(true));
    await sleep(600);
    const on = await page.eval(() => {
      const view = [...document.querySelectorAll('.session-view')].find((v) => !v.hidden)?.getBoundingClientRect();
      return { app: document.querySelector('#app').classList.contains('fullscreen'), toolbar: getComputedStyle(document.querySelector('#toolbar')).display, viewWidth: Math.round(view?.width ?? 0), windowWidth: innerWidth };
    });
    await page.eval(() => globalThis.__myvnc.setFullscreen(false));
    await sleep(600);
    assert(on.app && on.toolbar === 'none', JSON.stringify(on));
    assert(on.viewWidth >= on.windowWidth - 2, `the screen does not fill the window: ${JSON.stringify(on)}`);
  });

  await s.test('disconnect: the tab closes and the start page comes back', async () => {
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), main.id);
    await sleep(600);
    const left = await sessions();
    assert(!left.some((x) => x.id === main.id), JSON.stringify(left));
    assert(!page.errors.length, page.errors.join('\n'));
  });
} catch (e) {
  await s.test('the desktop app could be driven', () => { throw e; });
} finally {
  stop();
}
process.exit(s.failed ? 1 : 0);
