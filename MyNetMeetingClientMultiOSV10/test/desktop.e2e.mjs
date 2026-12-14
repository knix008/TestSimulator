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
const port = await freePort();
const app = spawn(APP, [], {
  env: { ...process.env, MYMEET_CONFIG_DIR: data, MYMEET_RECORDINGS_DIR: recordings, MYMEET_DOWNLOADS_DIR: join(TMP, 'downloads'), MYMEET_FAKE_MEDIA: '1', MYMEET_DEBUG_PORT: String(port) },
  stdio: 'ignore',
});
let guestBrowser;
let page;
let guest;
let code = '';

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

  await test('no script errors and no warnings in the app or the browser', async () => {
    assert.deepEqual([...page.errors, ...guest.errors, ...page.warnings, ...guest.warnings], []);
  });
} finally {
  await guestBrowser?.close().catch(() => {});
  try { page?.close(); } catch { /* closed */ }
  app.kill();
}
process.exit(tests.failed ? 1 : 0);
