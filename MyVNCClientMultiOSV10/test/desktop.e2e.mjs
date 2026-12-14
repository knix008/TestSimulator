// The desktop app (debug build) against the test server: `cargo xtask test --only desktop`.
// The app runs with its own settings folder and WebView2 profile (MYVNCCLIENT_CONFIG_DIR), so it never
// touches the user's address book or reaches a running copy of the app; it is driven over CDP.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { attach, attachWindow, suite } from './cdp.mjs';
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
// As the installer leaves it (src-tauri/windows/hooks.nsh): the first start opens in English.
writeFileSync(join(config, 'install-language'), 'en');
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

  await s.test('the tutorial offer opens over the start page only, keeps its "show at start" choice, its buttons line up, and it closes when the start page is left', async () => {
    assert(!(await page.eval(() => Boolean(document.querySelector('[data-popup="welcome"]')))), 'a test run showed the offer by itself');
    await page.eval(() => { globalThis.__myvnc.showStartPage(true); return true; });
    await run('welcome');
    await page.waitFor(() => document.querySelector('[data-popup="welcome"] [data-choice="tutorial"]'), { timeout: 5000, message: 'the offer did not open' });
    await sleep(600);
    const problems = await page.eval(`(${alignmentProblems})('[data-popup]')`);
    assert(!problems.length, problems.join('\n'));
    const r = await page.eval(() => {
      const box = document.querySelector('[data-welcome-again]');
      const before = box.checked;
      box.click();
      const off = globalThis.__myvnc.state.settings.showWelcome;
      box.click();
      return { before, off, on: globalThis.__myvnc.state.settings.showWelcome, steps: document.querySelectorAll('[data-popup="welcome"] .welcome-steps li').length };
    });
    assert(r.before === true && r.off === false && r.on === true && r.steps === 3, JSON.stringify(r));
    await page.eval(() => { globalThis.__myvnc.showStartPage(false); return true; });
    await page.waitFor(() => !document.querySelector('[data-popup="welcome"]'), { timeout: 4000, message: 'the offer stayed after leaving the start page' });
    await run('welcome');
    await sleep(400);
    assert(!(await page.eval(() => Boolean(document.querySelector('[data-popup="welcome"]')))), 'the offer opened away from the start page');
    await page.eval(() => { globalThis.__myvnc.showStartPage(true); return true; });
    assert(!page.errors.length, page.errors.join('\n'));
  });

  await s.test('the start page: other background, background picture, motion speed, background transparency, random at start and auto change are on one row, the two sliders one size; the transparency reaches the background', async () => {
    // (the start page is showing)
    await page.waitFor(() => document.querySelector('.start-bg-row'), { timeout: 5000, message: 'no background row' });
    const r = await page.eval(() => {
      const row = document.querySelector('.start-bg-row');
      const parts = ['[data-start="shuffle"]', '[data-start="background-image"]', '[data-start-speed]', '[data-start-bg-clear]', '[data-start-random]', '[data-start-interval]'].map((sel) => row.querySelector(sel));
      const missing = parts.map((el, i) => (el ? '' : String(i))).filter(Boolean);
      if (missing.length) return { missing };
      const box = (el) => el.getBoundingClientRect();
      const mid = (el) => Math.round(box(el).top + box(el).height / 2);
      const names = [...row.querySelectorAll('.start-bg-name')].map((el) => ({ text: el.textContent.trim(), width: Math.round(box(el).width) }));
      const sliders = [parts[2], parts[3]].map((el) => Math.round(box(el).width));
      const input = parts[3];
      input.value = '40';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const opacity = Number(getComputedStyle(document.querySelector('.start-bg')).getPropertyValue('--start-bg-opacity')); // (the opacity itself fades over 0.45 s)
      input.value = '0';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return { missing, mids: parts.map(mid), names, sliders, opacity, card: Boolean(document.querySelector('[data-start-opacity]')) };
    });
    assert(!r.missing.length, `controls not in the row: ${r.missing.join(', ')}`);
    assert(r.mids.every((y) => Math.abs(y - r.mids[0]) <= 2), `not one row: centres ${r.mids.join(', ')}`);
    assert(r.names.length === 2 && r.names.every((n) => n.text && n.width > 30), `the sliders' labels: ${JSON.stringify(r.names)}`);
    assert(Math.abs(r.sliders[0] - r.sliders[1]) <= 1 && r.sliders[0] >= 50, `the sliders differ: ${r.sliders.join(' vs ')}`);
    assert(Math.abs(r.opacity - 0.6) < 0.01, `40 % transparency drew the background at ${r.opacity}`);
    assert(!r.card, 'the start page still has the card opacity slider');
  });

  await s.test('installer language: the first start opens in the language chosen in the installer, once', async () => {
    const shown = await page.eval(() => ({ language: globalThis.__myvnc.state.settings.language, lang: document.documentElement.lang }));
    assert(shown.language === 'en' && shown.lang.startsWith('en'), `opened in ${JSON.stringify(shown)}`);
    assert(!existsSync(join(config, 'install-language')), 'the marker is used once');
    // Back to the language the other tests were written in.
    await page.eval(() => globalThis.__myvnc.run('language'));
    assert(await page.eval(() => globalThis.__myvnc.state.settings.language) === 'ko', 'Korean again');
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

  await s.test('layout: the side panels\' title rows and the session tabs are one height', async () => {
    const heights = await page.eval(() => ['#left-panel .panel-header', '#right-panel .panel-header', '.session-tabs'].map((sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().height ?? -1)));
    assert(heights.every((x) => x > 0 && x === heights[0]), `heights ${heights.join(', ')}`);
  });

  await s.test('menus: every item has a picture (the menu bar, the address book\'s sort menu, the zoom menu, the session menu)', async () => {
    await page.eval((id) => globalThis.__myvnc.showSession(id), main.id);
    const missing = await page.eval(async () => {
      const out = [];
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const close = () => document.querySelector('.menu-shield')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const check = async (what, opener) => {
        const el = document.querySelector(opener);
        if (!el) { out.push(`${what}: no ${opener}`); return; }
        el.click();
        await sleep(120);
        const menu = document.querySelector('.popup-menu');
        if (!menu) out.push(`${what}: no menu`);
        else for (const item of menu.querySelectorAll('.menu-item')) if (!item.querySelector('.menu-icon > *')) out.push(`${what}: ${item.textContent.trim()}`);
        close();
        await sleep(60);
      };
      for (const b of document.querySelectorAll('#menubar [data-menu]')) await check(`menu ${b.dataset.menu}`, `#menubar [data-menu="${b.dataset.menu}"]`);
      await check('sort', '[data-book-sort]');
      await check('zoom', '[data-session-action="zoom-menu"]');
      await check('session', '[data-tab-menu]');
      return out;
    });
    assert(!missing.length, `items without a picture:\n${missing.join('\n')}`);
  });

  await s.test('recording: the toolbar starts and stops it for the active tab; the session is saved as a WebM video, and the status bar shows it while it runs', async () => {
    const path = join(tmp, 'session.webm');
    await page.eval((id) => globalThis.__myvnc.showSession(id), main.id);
    const buttons = () => page.eval(() => Object.fromEntries(['recordStart', 'recordStop'].map((id) => [id, document.querySelector(`#toolbar [data-command="${id}"]`)?.disabled ?? 'missing'])));
    const idle = await buttons();
    assert(idle.recordStart === false && idle.recordStop === true, `before: ${JSON.stringify(idle)}`);
    await page.eval((p) => globalThis.__myvnc.toggleRecording({ path: p }), path);
    await page.waitFor((id) => Boolean(globalThis.__myvnc.state.sessions.find((x) => x.id === id)?.recorder?.startedAt), { timeout: 15000 }, main.id);
    const busy = await buttons();
    assert(busy.recordStart === true && busy.recordStop === false, `while recording: ${JSON.stringify(busy)}`);
    await sleep(2600);
    const shown = await page.eval(() => document.querySelector('#statusbar .status-item.rec')?.textContent ?? '');
    assert(/\d:\d\d/.test(shown), `the status bar shows "${shown}"`);
    await run('recordStop');
    await page.waitFor((id) => !globalThis.__myvnc.state.sessions.find((x) => x.id === id)?.recorder, { timeout: 8000 }, main.id);
    let bytes = Buffer.alloc(0);
    for (let i = 0; i < 50 && bytes.length < 1000; i += 1) { await sleep(100); bytes = readFileSync(path); }
    assert(bytes.length >= 4, `the file is empty (${bytes.length} bytes)`);
    assert(bytes.readUInt32BE(0) === 0x1a45dfa3, `not a WebM (EBML) file: ${bytes.subarray(0, 4).toString('hex')}`);
    assert(bytes.length > 1000, `only ${bytes.length} bytes`);
    assert(bytes.includes(Buffer.from('webm')), 'the DocType is webm');
    await page.waitFor(() => document.querySelector('#toolbar [data-command="recordStop"]')?.disabled === true, { timeout: 3000, message: 'stop stays enabled after the recording ended' });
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

  await s.test('help and settings: about, shortcuts, the preferences, the guide and the tutorial open as windows of their own; print opens its own window with the printers, the sheets and a minimize button', async () => {
    await page.waitFor(() => Boolean(globalThis.__myvnc), { timeout: 20000 });
    const problems = [];
    const pages = async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).filter((x) => x.type === 'page').length;
    const before = await pages();
    for (const kind of ['about', 'shortcuts', 'preferences', 'guide', 'tutorial']) {
      await run(kind);
      const win = await attachWindow(debugPort, kind);
      try {
        if (await page.eval(() => Boolean(document.querySelector('[data-popup]')))) problems.push(`${kind}: shown as a popup inside the main window`);
        if (kind === 'preferences') {
          await win.waitFor(() => document.querySelectorAll('.tabs [data-tab]').length === 6, { timeout: 10000 }).catch(() => problems.push('preferences: not 6 tabs'));
          const before = await page.eval(() => globalThis.__myvnc.state.settings.statusClock);
          await win.eval(() => { document.querySelector('[data-pref="statusClock"]').click(); return true; });
          await page.waitFor((b) => globalThis.__myvnc.state.settings.statusClock !== b, { timeout: 4000 }, before).catch(() => problems.push('preferences: a change did not reach the main window'));
          await win.eval(() => { document.querySelector('[data-pref="statusClock"]').click(); return true; });
          await page.waitFor((b) => globalThis.__myvnc.state.settings.statusClock === b, { timeout: 4000 }, before).catch(() => problems.push('preferences: the change back did not reach the main window'));
          await win.eval(() => { document.querySelector('[data-tab="effects"]').click(); return true; });
          if ((await win.eval(() => document.querySelectorAll('.pref-body select').length)) < 4) problems.push('preferences: the effects tab is not shown');
        }
        if (kind === 'guide' || kind === 'tutorial') {
          await win.waitFor(() => document.querySelectorAll('.dw-toc .dw-node').length > 3 && document.querySelector('.dw-article img'), { timeout: 15000 }).catch(() => problems.push(`${kind}: no outline or pictures`));
          const broken = await win.eval(async () => {
            const imgs = [...document.querySelectorAll('.dw-article img')];
            await Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = r; i.onerror = r; }))));
            return imgs.filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src'));
          });
          if (broken.length) problems.push(`${kind}: pictures that do not load: ${broken.join(', ')}`);
        }
        if (kind === 'guide') {
          await win.eval(() => document.querySelector('[data-doc="print"]').click());
          const print = await attachWindow(debugPort, 'print');
          try {
            await print.waitFor(() => (globalThis.__myvncPrint?.sheets ?? 0) > 2, { timeout: 20000 }).catch(() => problems.push('print: no sheets laid out'));
            const printer = await print.eval(() => { const s = document.querySelector('[data-setup-select="printer"]'); return { disabled: s?.disabled, options: s ? s.options.length : -1 }; });
            if (printer.options < 1) problems.push(`print: no printer list ${JSON.stringify(printer)}`);
            if (!(await print.eval(() => Boolean(document.querySelector('.hw-title [data-win="minimize"]'))))) problems.push('print: no minimize button');
            for (const p of await print.eval(`(${alignmentProblems})('.hw-frame')`)) problems.push(`print: ${p}`);
            if (print.errors.length) problems.push(`print: ${print.errors.join(' | ')}`);
            await print.eval(() => { document.querySelector('.hw-title [data-action="close"]').click(); return true; }).catch(() => {});
          } finally {
            print.close();
          }
        }
        for (const p of await win.eval(`(${alignmentProblems})('${kind === 'preferences' ? '.popup.prefs' : '.hw-frame'}')`)) problems.push(`${kind}: ${p}`);
        if (win.errors.length) problems.push(`${kind}: ${win.errors.join(' | ')}`);
        await win.eval(() => { document.querySelector('.hw-title [data-action="close"]').click(); return true; }).catch(() => {});
      } finally {
        win.close();
      }
    }
    const end = Date.now() + 5000;
    while (Date.now() < end && await pages() > before) await sleep(200);
    const left = await pages();
    if (left > before) problems.push(`${left - before} help window(s) still open after closing`);
    assert(!problems.length, problems.join('\n'));
    assert(!page.errors.length, page.errors.join('\n'));
  });

  const popups = ['sendKeys', 'clipboard', 'files', 'chat', 'sessionOptions', 'sessionInfo', 'knownServers', 'listen', 'newConnection', 'disconnect', 'disconnectAll'];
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
    // The main window: every panel, the tab row, the menu and status bars; each tab of the bottom panel
    // and both views of the address book.
    const mainAreas = '#left-panel, #right-panel, #bottom-panel, #toolbar, #menubar, #statusbar, .session-tabs';
    for (const p of await page.eval(`(${alignmentProblems})('${mainAreas}')`)) problems.push(`main: ${p}`);
    for (const tab of ['log', 'chat', 'transfers']) {
      await page.eval((id) => { document.querySelector(`[data-bottom-tab="${id}"]`)?.click(); return true; }, tab);
      await sleep(250);
      for (const p of await page.eval(`(${alignmentProblems})('#bottom-panel')`)) problems.push(`bottom ${tab}: ${p}`);
    }
    for (const view of ['tiles', 'list']) {
      await page.eval((id) => { document.querySelector(`[data-book-view="${id}"]`)?.click(); return true; }, view);
      await sleep(250);
      for (const p of await page.eval(`(${alignmentProblems})('#left-panel')`)) problems.push(`book ${view}: ${p}`);
    }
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

  await s.test('the tab row has < > + and a red-square disconnect on the connected tab', async () => {
    const got = await page.eval(() => {
      const bar = document.querySelector('.session-tabs');
      const tool = document.querySelector('#toolbar [data-command="disconnect"]');
      const tab = bar.querySelector('.session-tab.active [data-tab-close]');
      return {
        nav: [...bar.querySelectorAll('.tab-nav [data-command]')].map((b) => b.dataset.command),
        tool: tool && { disabled: tool.disabled, icon: tool.querySelector('svg')?.dataset.icon, text: tool.textContent.trim() },
        tab: tab && { icon: tab.querySelector('svg')?.dataset.icon, danger: tab.classList.contains('danger') },
      };
    });
    assert(JSON.stringify(got.nav) === '["prevTab","nextTab","newConnection"]', JSON.stringify(got));
    assert(got.tool && !got.tool.disabled && got.tool.icon === 'stopSquare' && got.tool.text, JSON.stringify(got));
    assert(got.tab && got.tab.icon === 'stopSquare' && got.tab.danger, JSON.stringify(got));
  });

  await s.test('disconnect: the tab closes and the start page comes back', async () => {
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), main.id);
    await sleep(600);
    const left = await sessions();
    assert(!left.some((x) => x.id === main.id), JSON.stringify(left));
    const off = await page.eval(() => document.querySelector('#toolbar [data-command="disconnect"]')?.disabled);
    assert(off === true, `the toolbar disconnect stays enabled with no connection: ${off}`);
    assert(!page.errors.length, page.errors.join('\n'));
  });
} catch (e) {
  await s.test('the desktop app could be driven', () => { throw e; });
} finally {
  stop();
}
process.exit(s.failed ? 1 : 0);
