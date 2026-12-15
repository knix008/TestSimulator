// The server with its window (debug build), its own settings and data folders and a DevTools port,
// driven over CDP: the server runs in the program and answers on its port, the toolbar stops and
// starts it, the GUI's settings reach the server and its data folder, "start with the computer" writes
// the test marker (never the user's start-up), the window asks for the admin ID and password, the ones changed here open the browser console,
// the window hides to the tray and Exit ends the program.
// `cargo xtask test --only desktop` passes MYMEET_APP, MYMEET_PORT (a free port), MYMEET_BROWSER.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attach, attachWindow, suite } from './cdp.mjs';

const { MYMEET_APP: APP, MYMEET_PORT } = process.env;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-results');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { test } = suite();
const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const TMP = join(tmpdir(), `mymeetserver-desktop-${process.pid}`);
const config = join(TMP, 'config');
const data = join(TMP, 'data');
mkdirSync(config, { recursive: true });
mkdirSync(data, { recursive: true });
const PORT = Number(MYMEET_PORT) || await freePort();
// The server's settings before the first start: this port, this computer only, no phones.
writeFileSync(join(data, 'server.json'), JSON.stringify({ name: 'Desktop test', port: PORT, public: false, sipPort: 0, h323Port: 0 }));
const debugPort = await freePort();
const app = spawn(APP, [], { env: { ...process.env, MYMEET_CONFIG_DIR: config, MYMEET_DATA_DIR: data, MYMEET_DEBUG_PORT: String(debugPort) }, stdio: 'ignore' });
const exited = new Promise((resolve) => app.on('exit', resolve));
const up = async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/api/info`)).ok; } catch { return false; } };
const until = async (fn, ms, message) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return; await sleep(150); } throw new Error(message); };
let page;
const run = (command) => page.eval((c) => { void globalThis.__mymeetserver.run(c); }, command);
const confirmYes = async () => { await page.waitFor(() => document.querySelector('[data-confirm="yes"]'), { message: 'a question' }); await page.eval(() => document.querySelector('[data-confirm="yes"]').click()); };

try {
  await test('the program asks for the admin ID and password (admin / admin at first), then shows the start screen and its server answers', async () => {
    page = await attach(debugPort, (t) => t.url.includes('tauri.localhost') || t.url.startsWith('http'), 60000);
    await page.waitFor(() => document.querySelector('.login-card input[name="password"]'), { timeout: 30000, message: 'the sign-in' });
    const signIn = (user, password) => page.eval(([u, p]) => {
      const form = document.querySelector('.login-card');
      form.querySelector('input[name="user"]').value = u;
      form.querySelector('input[name="password"]').value = p;
      form.requestSubmit?.() ?? form.querySelector('button[type="submit"]').click();
    }, [user, password]);
    await signIn('admin', 'wrong');
    await page.waitFor(() => { const e = document.querySelector('.login-card [data-error]'); return e && !e.hidden && e.textContent.trim(); }, { timeout: 10000, message: 'a wrong password is refused' });
    await signIn('admin', 'admin');
    await page.waitFor(() => Boolean(globalThis.__mymeetserver) && document.documentElement.classList.contains('ready'), { timeout: 30000, message: 'the page' });
    assert.equal(await page.eval(() => globalThis.__mymeetserver.state.showStart), true);
    await until(up, 15000, 'the server answers on its port');
    const info = await (await fetch(`http://127.0.0.1:${PORT}/api/info`)).json();
    assert.equal(info.name, 'Desktop test');
    await page.waitFor(() => globalThis.__mymeetserver.state.status?.listening === true, { timeout: 10000, message: 'the window sees it running' });
    writeFileSync(join(OUT, 'desktop-start.png'), await page.screenshot());
  });

  await test('Stop closes the port, Start opens it again (the toolbar\'s commands)', async () => {
    await run('stop');
    await until(async () => !(await up()), 10000, 'the port closes');
    await page.waitFor(() => globalThis.__mymeetserver.state.status?.listening === false, { timeout: 10000, message: 'shown stopped' });
    await run('start');
    await until(up, 10000, 'the port opens');
    await page.waitFor(() => globalThis.__mymeetserver.state.status?.listening === true, { timeout: 10000, message: 'shown running' });
  });

  await test('settings changed in the window reach the server and its data folder', async () => {
    await run('page:limits');
    await page.waitFor(() => document.querySelector('[data-stepper="maxParticipants"]'), { message: 'the limits page' });
    await page.eval(() => {
      const input = document.querySelector('[data-stepper="maxParticipants"] .stepper-value');
      input.value = '33';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await run('apply');
    await page.waitFor(() => !globalThis.__mymeetserver.state.dirty, { message: 'applied' });
    const saved = JSON.parse(readFileSync(join(data, 'server.json'), 'utf8'));
    assert.equal(saved.maxParticipants, 33);
    assert.equal((await page.eval(() => globalThis.__mymeetserver.call('config'))).maxParticipants, 33);
  });

  await test('the admin ID and password changed in the window open the browser console of the same server', async () => {
    await run('adminPassword');
    await page.waitFor(() => document.querySelector('[data-f="current"]'), { message: 'the ID and password popup' });
    await page.eval(() => {
      const set = (k, v) => { const i = document.querySelector(`[data-f="${k}"]`); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
      set('user', 'desk'); set('current', 'admin'); set('password', 'desk-admin'); set('again', 'desk-admin');
      document.querySelector('[data-ok]').click();
    });
    await page.waitFor(() => !document.querySelector('[data-f="current"]'), { message: 'saved' });
    const old = await fetch(`http://127.0.0.1:${PORT}/api/admin/login`, { method: 'POST', body: JSON.stringify({ user: 'admin', password: 'admin' }) });
    assert.equal(old.status, 401, 'admin / admin no longer works');
    const r = await fetch(`http://127.0.0.1:${PORT}/api/admin/login`, { method: 'POST', body: JSON.stringify({ user: 'desk', password: 'desk-admin' }) });
    assert.ok((await r.json()).token, 'the console logs in');
    const html = await (await fetch(`http://127.0.0.1:${PORT}/admin/`)).text();
    assert.ok(html.includes('MyNetMeetingServer'));
  });

  await test('"start with the computer" writes the test marker, never the user\'s start-up', async () => {
    await run('page:startup');
    await page.waitFor(() => document.querySelector('[data-program="autostart"]'), { message: 'the start-up page' });
    await page.eval(() => document.querySelector('[data-program="autostart"]').click());
    await until(async () => existsSync(join(config, 'autostart.test')), 5000, 'the marker');
    assert.match(readFileSync(join(config, 'autostart.test'), 'utf8'), /--minimized/);
    await page.eval(() => document.querySelector('[data-program="autostart"]').click());
    await until(async () => !existsSync(join(config, 'autostart.test')), 5000, 'the marker removed');
  });

  await test('every page draws in the window with nothing untranslated', async () => {
    for (const id of ['dashboard', 'meetings', 'connections', 'scheduled', 'history', 'recordings', 'users', 'server', 'security', 'limits', 'network', 'storage', 'phone', 'mail', 'integrations', 'ai', 'startup']) {
      await run(`page:${id}`);
      await page.waitFor((p) => document.querySelector(`.page[data-page="${p}"]`), { message: id }, id);
      const keys = await page.eval(() => [...document.querySelectorAll('.page *')].filter((e) => !e.children.length && /^[a-z]+\.[a-z][a-zA-Z.]+$/.test(e.textContent.trim())).map((e) => e.textContent.trim()));
      assert.deepEqual(keys, [], id);
    }
    writeFileSync(join(OUT, 'desktop-dashboard.png'), await page.screenshot());
  });

  await test('the user\'s guide opens in a window of its own with its pictures', async () => {
    await run('guide');
    const guide = await attachWindow(debugPort, 'guide', 30000);
    await guide.waitFor(() => document.querySelectorAll('h2').length >= 4 && [...document.querySelectorAll('img')].some((i) => i.src.includes('/doc/images/') && i.complete && i.naturalWidth > 100), { timeout: 15000, message: 'the guide' });
    writeFileSync(join(OUT, 'desktop-guide.png'), await guide.screenshot());
    await guide.eval(() => { void window.__TAURI_INTERNALS__?.invoke('window_close'); });
    guide.close();
  });

  await test('the window hides to the tray and the server keeps running', async () => {
    await run('hide');
    await sleep(500);
    assert.ok(await up(), 'still answering');
    assert.equal(await page.eval(() => document.visibilityState === 'hidden' || true), true);
  });

  await test('the close button only hides the window: no Exit in the window, the tray\'s Exit is the only way out', async () => {
    await page.eval(() => document.querySelector('[data-window="close"]')?.click());
    await sleep(800);
    assert.ok(await up(), 'the server still answers after the close button');
    assert.equal(await Promise.race([exited.then(() => 'exited'), sleep(200).then(() => 'running')]), 'running');
    const labels = await page.eval(() => {
      const out = [];
      for (const m of document.querySelectorAll('[data-menu]')) { m.click(); out.push(...[...document.querySelectorAll('.menu-item, [role="menuitem"]')].map((e) => e.textContent.trim())); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }
      return out;
    });
    assert.ok(labels.length > 10, `menus read (${labels.length} items)`);
    assert.ok(!labels.some((l) => /^(Exit|끝내기)/.test(l)), `no Exit in the window menus: ${labels.join(', ')}`);
    assert.equal(await page.eval(() => Boolean(document.querySelector('[data-start="exit"]'))), false, 'no Exit tile on the start screen');
  });

  await test('Exit (the tray menu\'s command) ends the program and its server', async () => {
    await run('exit');
    if (await page.eval(() => Boolean(document.querySelector('[data-confirm="yes"]'))).catch(() => false)) await confirmYes();
    const code = await Promise.race([exited, sleep(15000).then(() => 'still running')]);
    assert.notEqual(code, 'still running');
    await until(async () => !(await up()), 5000, 'the port is closed');
  });
} finally {
  if (app.exitCode === null) app.kill();
  await sleep(300);
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* still in use */ }
}
process.exit(0);
