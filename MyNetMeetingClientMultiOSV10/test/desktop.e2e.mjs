// The desktop app (debug build, isolated data folder, fake camera, a DevTools port) against the real
// server over TLS, with a headless browser as the other participant.
// `cargo xtask test --only desktop` passes MYMEET_APP, MYMEET_ADDRESS (127.0.0.1:port), MYMEET_BASE,
// MYMEET_BROWSER and MYMEET_TMP (a throw-away folder for the app's data and recordings).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attach, launchBrowser, suite } from './cdp.mjs';
import { windowPlace } from './winplace.mjs';

const { MYMEET_APP: APP, MYMEET_ADDRESS: ADDRESS, MYMEET_BASE: BASE, MYMEET_TMP: TMP } = process.env;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-results');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tests = suite();
const { test } = tests;
const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const filesUnder = (d) => (existsSync(d) ? readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? filesUnder(p) : [p]; }) : []);

const data = join(TMP, 'app');
const recordings = join(TMP, 'recordings');
mkdirSync(data, { recursive: true });
let app;
let exited;
let port;
const launch = async (more = {}) => {
  port = await freePort();
  app = spawn(APP, [], {
    env: { ...process.env, MYMEET_CONFIG_DIR: data, MYMEET_RECORDINGS_DIR: recordings, MYMEET_DOWNLOADS_DIR: join(TMP, 'downloads'), MYMEET_FAKE_MEDIA: '1', MYMEET_DEBUG_PORT: String(port), ...more },
    stdio: 'ignore',
  });
  exited = new Promise((resolve) => app.on('exit', resolve));
};
await launch();
let guestBrowser;
let page;
let guest;
let code = '';
/** The pages of the runs before this one. */
const earlier = [];

try {
  await test('the desktop app starts with its own data folder and shows the start screen', async () => {
    page = await attach(port, (t) => t.url.includes('tauri.localhost') || t.url.startsWith('http'), 40000);
    await page.waitFor(() => Boolean(globalThis.__mymeet) && document.documentElement.classList.contains('ready'), { timeout: 20000, message: 'the page' });
    assert.equal(await page.eval(() => __mymeet.state.showStart), true);
    writeFileSync(join(OUT, 'desktop-start.png'), await page.screenshot());
  });

  await test('adding the server connects over TLS and pins its certificate', async () => {
    await page.eval(() => { __mymeet.run('page:servers'); });
    await sleep(300);
    await page.eval((a) => { document.querySelector('[data-server-add]').value = a; __mymeet.onAct('server-add'); }, ADDRESS);
    await page.waitFor(() => __mymeet.session.conn.state === 'open', { timeout: 15000, message: 'connected' });
    const conn = await page.eval(() => __mymeet.session.conn);
    assert.equal(conn.tls, true);
    assert.match(conn.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  await test('the app starts a meeting as host with its camera on', async () => {
    await page.eval(() => { __mymeet.run('newMeeting'); });
    await page.waitFor(() => document.querySelector('.web-popup [data-title]'), { timeout: 5000, message: 'the new meeting popup' });
    await page.eval(() => { document.querySelector('.web-popup [data-title]').value = 'Desktop E2E'; document.querySelector('.web-popup [data-ok]').click(); });
    await page.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: 'in the meeting' });
    code = await page.eval(() => __mymeet.session.code);
    // The invitation opens by itself (link, code, passcode to copy); close it.
    await page.waitFor(() => document.querySelector('.web-popup .invite-text')?.value.includes(__mymeet.session.code), { timeout: 5000, message: 'the invitation' });
    await page.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top.querySelector('[data-action="close"]') ?? top.querySelector('[data-cancel]'))?.click(); });
    assert.equal(await page.eval(() => __mymeet.session.me.role), 'host');
  });

  await test('a browser joins by the link: video both ways between the app and the browser', async () => {
    guestBrowser = await launchBrowser(process.env.MYMEET_BROWSER, { media: true });
    guest = await guestBrowser.page();
    await guest.size(1280, 800);
    await guest.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    await guest.goto(`${BASE}/#${code}`);
    await guest.waitFor(() => document.querySelector('.web-popup [data-name]'), { timeout: 15000, message: 'the join popup' });
    await guest.eval(() => { document.querySelector('.web-popup [data-name]').value = 'Browser guest'; document.querySelector('.web-popup [data-ok]').click(); });
    // The waiting room is on: the app (the creator) is asked and lets the guest in.
    await guest.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 15000, message: 'guest waits' });
    await page.waitFor(() => document.querySelector('.web-popup [data-choice="admit"]'), { timeout: 8000, message: 'the app is asked' });
    await page.eval(() => document.querySelector('.web-popup [data-choice="admit"]').click());
    await guest.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: 'guest in' });
    for (const p of [page, guest]) {
      await p.waitFor(() => [...document.querySelectorAll('.stage .tile')].filter((t) => !t.classList.contains('no-video') && t.querySelector('video')?.videoWidth > 0).length >= 2, { timeout: 25000, message: 'two tiles with video' });
    }
    writeFileSync(join(OUT, 'desktop-meeting.png'), await page.screenshot());
  });

  await test('chat between the app and the browser, both ways', async () => {
    await guest.eval(() => { __mymeet.session.sendChat(0, 'from the browser'); });
    await page.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'from the browser'), { timeout: 5000, message: 'app got it' });
    await page.eval(() => { __mymeet.session.sendChat(0, 'from the app'); });
    await guest.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'from the app'), { timeout: 5000, message: 'browser got it' });
  });

  await test('recording on the desktop: a video file in the recordings folder, the chat beside it', async () => {
    await page.eval(() => { __mymeet.run('record'); });
    await page.waitFor(() => Boolean(__mymeet.session.rec), { timeout: 8000, message: 'recording' });
    await guest.waitFor(() => (__mymeet.session.m?.recording ?? []).length > 0, { timeout: 5000, message: 'the browser is told' });
    await sleep(3000);
    await page.eval(() => { __mymeet.run('record'); });
    await page.waitFor(() => !__mymeet.session.rec, { timeout: 15000, message: 'stopped' });
    let files = [];
    for (let i = 0; i < 50; i += 1) {
      files = filesUnder(recordings);
      if (files.some((f) => /\.(webm|mp4|mkv)$/i.test(f) && statSync(f).size > 1000) && files.some((f) => f.endsWith('chat.txt'))) break;
      await sleep(200);
    }
    const video = files.find((f) => /\.(webm|mp4|mkv)$/i.test(f));
    assert.ok(video && statSync(video).size > 1000, `a recording in ${recordings}: ${files.join(', ')}`);
    assert.ok(files.some((f) => f.endsWith('chat.txt')), 'chat.txt beside it');
  });

  await test('host control from the app reaches the browser (mute)', async () => {
    const id = await page.eval(() => [...__mymeet.session.people.values()].find((p) => p.name === 'Browser guest')?.id);
    await page.eval((pid) => { __mymeet.session.hostAction('mute', { id: pid }); }, id);
    await guest.waitFor(() => !__mymeet.session.local.audio, { timeout: 5000, message: 'browser muted' });
  });

  await test('ending the meeting from the app sends the browser out too', async () => {
    await page.eval(() => { __mymeet.session.endForAll(); });
    await page.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'app out' });
    await guest.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'browser out (ended for all)' });
  });

  await test('closing the window in a meeting asks first (no tray to stay in): cancel keeps one in it', async () => {
    await page.eval(() => __mymeet.session.create({ address: __mymeet.session.conn.address, title: 'Closing', settings: { waitingRoom: false } }));
    await page.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: 'in the meeting' });
    await page.eval(() => { for (const p of document.querySelectorAll('.web-popup')) (p.querySelector('[data-action="close"]') ?? p.querySelector('[data-cancel]'))?.click(); });
    const close = async (choice) => {
      await page.eval(() => document.querySelector('[data-window="close"]').click());
      await page.waitFor(() => document.querySelector('.web-popup.popup-kind-close-meeting'), { timeout: 5000, message: 'the question' });
      await page.eval((c) => document.querySelector(`.popup-kind-close-meeting [data-choice="${c}"]`).click(), choice);
      await page.waitFor(() => !document.querySelector('.popup-kind-close-meeting'), { timeout: 5000, message: 'answered' });
      await sleep(400);
      return page.eval(() => __mymeet.session.phase);
    };
    assert.deepEqual(await page.eval(() => { document.querySelector('[data-window="close"]').click(); return new Promise((r) => setTimeout(() => r([...document.querySelectorAll('.popup-kind-close-meeting [data-choice]')].map((b) => b.dataset.choice)), 300)); }), ['cancel', 'leave']);
    await page.eval(() => document.querySelector('.popup-kind-close-meeting [data-choice="cancel"]').click());
    assert.equal(await close('cancel'), 'in');
    // "leave" ends the program; leave here without it, for the tests after this one.
    await page.eval(() => { __mymeet.session.leave(); });
    await page.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'out' });
  });

  await test('a document written in the app and the browser at once; a clip made in the app goes through it to the server and plays in both', async () => {
    for (const p of [page, guest]) await p.eval(() => { __mymeet.app.updateSettings({ screenTransition: 'none' }); __mymeet.run('page:docs'); });
    await page.waitFor(() => document.querySelector('[data-doc="new"]:not(:disabled)'), { timeout: 8000, message: 'documents' });
    await page.eval(() => { document.querySelector('[data-doc="new"]').click(); });
    await page.waitFor(() => document.querySelector('.docs-page .doc-text')?.isContentEditable, { timeout: 8000, message: 'a new document' });
    const id = await page.eval(() => __mymeet.docs.open.id);
    await page.eval(() => { __mymeet.docs.open.editor.type('From the app'); });
    await page.eval((x) => __mymeet.session.docAsk({ op: 'share', id: x, everyone: 'edit', members: {} }), id);
    await guest.waitFor((x) => document.querySelector(`[data-doc-row="${x}"] .doc-open`), { timeout: 8000, message: 'shared' }, id);
    await guest.eval((x) => { document.querySelector(`[data-doc-row="${x}"] .doc-open`).click(); }, id);
    await guest.waitFor(() => document.querySelector('.docs-page .doc-text')?.textContent === 'From the app', { timeout: 8000, message: 'the browser reads it' });
    await guest.eval(() => { const e = __mymeet.docs.open.editor; e.select(e.end); e.type(', and the browser'); });
    await page.waitFor(() => document.querySelector('.docs-page .doc-text').textContent === 'From the app, and the browser', { timeout: 8000, message: 'the app reads it' });
    writeFileSync(join(OUT, 'desktop-document.png'), await page.screenshot());
    // The film goes up and comes back through the app (its page does not speak to the server itself).
    for (const p of [page, guest]) await p.eval(() => { __mymeet.run('page:clips'); });
    await page.waitFor(() => document.querySelector('[data-clip="start"]:not(:disabled)'), { timeout: 8000, message: 'clips' });
    await page.eval(() => { document.querySelector('[data-clip="kind"][data-value="camera"]').click(); document.querySelector('[data-clip="start"]').click(); });
    await page.waitFor(() => __mymeet.clips.recording?.ms > 2000, { timeout: 15000, message: 'filming' });
    await page.eval(() => { document.querySelector('[data-clip="stop"]').click(); });
    await page.waitFor(() => document.querySelector('[data-clip="send"]'), { timeout: 8000, message: 'the film' });
    await page.eval(() => { document.querySelector('[data-clip="send"]').click(); });
    await page.waitFor(() => document.querySelector('[data-film]')?.videoWidth > 100, { timeout: 20000, message: 'on the server, and played in the app' });
    const clip = await page.eval(() => { const c = __mymeet.clips.watching; return __mymeet.session.clipAsk({ op: 'share', id: c.id, everyone: true, link: false, members: [] }).then((r) => r.clip.id); });
    await guest.waitFor((x) => document.querySelector(`[data-clip="watch"][data-value="${x}"] img`)?.naturalWidth > 100, { timeout: 8000, message: 'the browser has it with its picture' }, clip);
    writeFileSync(join(OUT, 'desktop-clip.png'), await page.screenshot());
    await page.eval(() => { document.querySelector('[data-clip="back"]').click(); });
    await page.waitFor(() => document.querySelector('.clip-tile img')?.naturalWidth > 100, { timeout: 8000, message: 'the picture in the app\'s list' });
    await page.eval((x) => __mymeet.session.clipAsk({ op: 'delete', id: x }), clip);
    await page.eval((x) => { __mymeet.docs.leave(); return __mymeet.session.docAsk({ op: 'delete', id: x }); }, id);
    for (const p of [page, guest]) await p.eval(() => { __mymeet.run('page:home'); });
  });

  await test('the app opens again with the size, the place and the panels it was left with, maximized when it was', async () => {
    const ready = () => page.waitFor(() => Boolean(globalThis.__mymeet) && document.documentElement.classList.contains('ready'), { timeout: 20000, message: 'the page' });
    const again = async () => {
      // Ends at once after the change: nothing may depend on a later write.
      page.eval(() => { void window.__TAURI_INTERNALS__.invoke('app_exit'); }).catch(() => {});
      assert.notEqual(await Promise.race([exited, sleep(15000).then(() => 'still running')]), 'still running');
      earlier.push(page);
      await launch();
      page = await attach(port, (t) => t.url.includes('tauri.localhost') || t.url.startsWith('http'), 40000);
      await ready();
      await sleep(500);
    };
    const moved = windowPlace(app.pid, [70, 50, 1300, 790]);
    if (moved) assert.deepEqual(moved, [70, 50, 1300, 790]);
    await sleep(300);
    const size = await page.eval(() => [innerWidth, innerHeight]);
    await page.eval(() => { __mymeet.app.updateSettings({ sideWidth: 333, theme: 'dark' }); });
    await again();
    if (moved) assert.deepEqual(windowPlace(app.pid), moved);
    assert.deepEqual(await page.eval(() => [innerWidth, innerHeight, __mymeet.state.settings.sideWidth, __mymeet.state.settings.theme]), [...size, 333, 'dark']);
    await page.eval(() => document.querySelector('[data-window="maximize"]').click());
    await page.waitFor((w) => innerWidth > w, { message: 'maximized' }, size[0]);
    await sleep(600);
    await again();
    await page.waitFor((w) => innerWidth > w, { message: 'maximized at the start' }, size[0]);
    await page.eval(() => document.querySelector('[data-window="maximize"]').click());
    await page.waitFor((w) => innerWidth === w, { message: 'the ordinary size' }, size[0]);
    if (moved) assert.deepEqual(windowPlace(app.pid), moved);
    // The small view on top of the others is not the size to keep: after it the window is as before.
    await page.eval((on) => window.__TAURI_INTERNALS__.invoke('set_mini', { on, width: 420, height: 300 }), true);
    await page.waitFor((w) => innerWidth < w - 300, { message: 'the small view' }, size[0]);
    await sleep(600);
    await page.eval((on) => window.__TAURI_INTERNALS__.invoke('set_mini', { on, width: 420, height: 300 }), false);
    await page.waitFor((w) => innerWidth === w, { message: 'as before the small view' }, size[0]);
  });

  await test('the phone\'s program: one screen without window buttons, a meeting, the guide over the page', async () => {
    page.eval(() => { void window.__TAURI_INTERNALS__.invoke('app_exit'); }).catch(() => {});
    assert.notEqual(await Promise.race([exited, sleep(15000).then(() => 'still running')]), 'still running');
    earlier.push(page);
    await launch({ MYMEET_MOBILE: '1' });
    page = await attach(port, (t) => t.url.includes('tauri.localhost') || t.url.startsWith('http'), 40000);
    await page.waitFor(() => Boolean(globalThis.__mymeet) && document.documentElement.classList.contains('ready'), { timeout: 20000, message: 'the page' });
    await page.size(390, 800);
    await page.eval(() => { __mymeet.app.updateSettings({ showLeftPanel: false, showRightPanel: false, showBottomPanel: false, language: 'en' }); });
    await sleep(500);
    const narrow = () => page.eval(() => ({ buttons: document.querySelectorAll('[data-window], [data-resize-grip]').length, wide: document.querySelector('#app').getBoundingClientRect().width }));
    assert.deepEqual(await narrow(), { buttons: 0, wide: 390 });
    writeFileSync(join(OUT, 'phone-start.png'), await page.screenshot());
    // The server is known from before (the program's own connection, its certificate pinned).
    await page.waitFor(() => __mymeet.session.conn.state === 'open' && __mymeet.session.conn.tls, { timeout: 15000, message: 'connected' });
    await page.eval((a) => { __mymeet.session.create({ address: a, title: 'On the phone', settings: { waitingRoom: false } }); }, ADDRESS);
    await page.waitFor(() => __mymeet.session.inMeeting, { timeout: 15000, message: 'in the meeting' });
    await page.eval(() => { __mymeet.run('page:meeting'); });
    await sleep(600);
    assert.deepEqual(await narrow(), { buttons: 0, wide: 390 });
    writeFileSync(join(OUT, 'phone-meeting.png'), await page.screenshot());
    await page.eval(() => { __mymeet.run('guide'); });
    await page.waitFor(() => document.querySelector('.doc-sheet iframe')?.contentDocument?.querySelector('h1'), { timeout: 10000, message: 'the guide' });
    await sleep(500);
    writeFileSync(join(OUT, 'phone-guide.png'), await page.screenshot());
    await page.eval(() => { document.querySelector('.doc-sheet [data-action="close"]').click(); });
    await page.eval(() => { __mymeet.run('preferences'); });
    await page.waitFor(() => document.querySelector('.web-popup.prefs, .prefs .popup-body, .popup.prefs'), { timeout: 8000, message: 'the preferences over the page' });
    await page.eval(() => { __mymeet.session.endForAll(); });
    await page.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'out' });
  });

  await test('no script errors and no warnings in the app or the browser', async () => {
    assert.deepEqual([...earlier, page, guest].flatMap((p) => [...p.errors, ...p.warnings]), []);
  });
} finally {
  await guestBrowser?.close().catch(() => {});
  try { page?.close(); } catch { /* closed */ }
  app.kill();
}
process.exit(tests.failed ? 1 : 0);
