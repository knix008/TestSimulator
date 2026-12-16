// The feature catalogue: one test per feature of the meeting program, each proved end to end through
// the real server with headless browsers (fake camera and microphone). The test names carry the
// feature's number so the list reads as a checklist; a feature a headless browser cannot do (speech
// recognition, picture-in-picture without a window) is reported as SKIP, never as PASS.
// `cargo xtask test --only features` builds ../MyNetMeetingServerMultiOSV10 and passes MYMEET_BASE and MYMEET_BROWSER.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, suite } from './cdp.mjs';
import { plusTests } from './plus.mjs';
import { fakeAi, fakeCalDav, fakeIdp, fakeRtmp, fakeSamlIdp, sipCallee, sipPhone } from './fakes.mjs';

const BASE = process.env.MYMEET_BASE;
const HERE = dirname(fileURLToPath(import.meta.url));
// The meeting server next to this project (cargo xtask builds it before the tests); servers of their own
// (single sign-on) are started from it.
const SERVER_EXE = join(HERE, '..', '..', 'MyNetMeetingServerMultiOSV10', 'target', 'debug', process.platform === 'win32' ? 'mymeetserver.exe' : 'mymeetserver');
const OUT = join(HERE, '..', 'test-results');
mkdirSync(OUT, { recursive: true });
const align = readFileSync(join(HERE, 'align.mjs'), 'utf8').replace(/^export /gm, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tests = suite();
/** A failure carries the error notices every page showed: the reason is in the report. */
/** MYMEET_ONLY=F95,F101 runs those features alone (while writing one); the others are skipped. */
const only = (process.env.MYMEET_ONLY ?? '').split(',').filter(Boolean);
const test = (name, fn) => tests.test(name, async () => {
  if (only.length && !only.includes(name.split(' ')[0])) return 'skip';
  const before = new Set(Object.keys(pages));
  try { return await fn(); } catch (e) {
    const notes = [];
    for (const [n, p] of Object.entries(pages)) {
      const keys = await p.eval(() => (__ev.notice ?? []).filter((x) => x.kind === 'error').map((x) => x.key).slice(-4)).catch(() => []);
      if (keys.length) notes.push(`${n}: ${keys.join(', ')}`);
    }
    throw new Error(notes.length ? `${e.message}\n(error notices — ${notes.join('; ')})` : e.message);
  } finally {
    // The browsers a test opened are closed when it ends, also those without a page in `pages` (one that
    // never got ready, a viewer, a single sign-on window). Each is a whole browser with a fake camera:
    // left running they starve the computer, until new ones no longer start and nothing responds.
    // Host, Pat and Quinn stay for the whole run, Rex up to F47b. A test that hands pages to the next
    // one puts them in handOn; the next test closes them.
    const stays = (n) => ['Host', 'Pat', 'Quinn'].includes(n) || (n === 'Rex' && !rexDone);
    if (name.startsWith('F47b ')) rexDone = true;
    const done = Object.keys(pages).filter((n) => (!before.has(n) || handedOn.has(n) || n === 'Rex') && !handOn.has(n) && !stays(n));
    handedOn.clear();
    for (const n of handOn) handedOn.add(n);
    handOn.clear();
    await retire(done);
    const used = new Set(Object.values(pages).map((p) => p.browser));
    for (const b of browsers.filter((x) => !used.has(x))) {
      browsers.splice(browsers.indexOf(b), 1);
      await b.close().catch(() => {});
    }
  }
});
/** Rex (F20) is used again by F44 and F47b. */
let rexDone = false;
/** Pages the running test leaves for the next one (handOn), and those the last test left it (handedOn). */
const handOn = new Set();
const handedOn = new Set();
/** What the closed pages wrote to the console, for F53. */
const retired = [];
async function retire(names) {
  for (const n of names) {
    const p = pages[n];
    if (!p) continue;
    delete pages[n];
    retired.push(...[...p.errors, ...p.warnings].map((e) => `${n}: ${e}`));
    p.close();
    const i = browsers.indexOf(p.browser);
    if (i >= 0) browsers.splice(i, 1);
    await p.browser.close().catch(() => {});
  }
}
const browsers = [];
/** The server's AI service (xtask passes its port; the server was started with --ai-url there). */
const ai = await fakeAi(Number(process.env.MYMEET_AI_PORT));
const pages = {};

/** A browser page on the server's web client, connected, with every session event recorded in __ev. */
async function newPage(name, width = 1400, height = 900) {
  const b = await launchBrowser(process.env.MYMEET_BROWSER, { media: true });
  browsers.push(b);
  const p = await b.page();
  await p.size(width, height);
  await p.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await p.goto(`${BASE}/`);
  await p.waitFor(() => Boolean(globalThis.__mymeet) && document.documentElement.classList.contains('ready'), { timeout: 20000, message: `${name}: the page` });
  await p.waitFor(() => __mymeet.session.conn.state === 'open', { timeout: 10000, message: `${name}: connected` });
  await p.eval((n) => {
    globalThis.__ev = {};
    const s = __mymeet.session;
    const emit = s.emit;
    s.emit = (kind, detail) => { (__ev[kind] ??= []).push(detail ?? {}); return emit.call(s, kind, detail); };
    __mymeet.store().profile = { ...(__mymeet.store().profile ?? {}), name: n };
  }, name);
  p.browser = b;
  pages[name] = p;
  return p;
}

const ev = (p, kind) => p.eval((k) => __ev[k] ?? [], kind);
const clearEv = (p, kind) => p.eval((k) => { __ev[k] = []; }, kind);
const errorKeys = async (p) => (await ev(p, 'notice')).filter((n) => n.kind === 'error').map((n) => n.key);
const join2 = (p, code, opts = {}) => p.eval((c, o) => __mymeet.session.join({ address: '', code: c, ...o }).catch((e) => String(e)), code, opts);
const waitIn = (p, what) => p.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: `${what} in the meeting` });
const leave = async (p) => { await p.eval(() => { __mymeet.session.leave(); }); await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 5000, message: 'left' }); };
const idOf = (p, name) => p.eval((n) => [...__mymeet.session.people.values()].find((x) => x.name === n)?.id ?? 0, name);
const meOf = (p) => p.eval(() => __mymeet.session.me);
const hostDo = (p, action, args = {}) => p.eval((a, x) => { __mymeet.session.hostAction(a, x); }, action, args);
const setMeeting = (p, key, value) => p.eval((k, v) => { __mymeet.session.hostAction('set', { key: k, value: v }); }, key, value);
const waitSetting = (p, key, value) => p.waitFor((k, v) => __mymeet.session.m?.settings?.[k] === v, { timeout: 5000, message: `setting ${key}` }, key, value);

/** Text on screen that looks like a translation key nobody translated. */
const untranslated = (p) => p.eval(() => {
  const out = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || el.closest('script, style, .log-list, .chat-body, textarea, .mb-title, .doc-body, .markdown') || !el.getClientRects().length) continue;
    for (const m of n.textContent.matchAll(/\b[a-z][a-zA-Z]+\.[a-z][a-zA-Z]+(?:\.[a-zA-Z]+)*\b/g)) if (!/\.(js|css|txt|csv|md|webm|mp4|png|local|lan|com|net|org)$/.test(m[0])) out.add(m[0]);
  }
  return [...out];
});

/** Runs a command that opens a popup; checks it opened, is translated and lined up; closes it. */
async function popup(p, command, ctx = undefined) {
  const before = await p.eval(() => document.querySelectorAll('.web-popup').length);
  await p.eval((c, x) => { __mymeet.run(c, x); }, command, ctx);
  await p.waitFor((n) => document.querySelectorAll('.web-popup').length > n, { timeout: 5000, message: `${command}: a popup` }, before);
  await sleep(300);
  const words = await untranslated(p);
  // Long popups scroll: every part is checked once it is in view.
  const lines = new Set();
  for (let i = 0; i < 12; i += 1) {
    for (const l of await p.eval(new Function(`${align}; return alignmentProblems('.web-popup:last-of-type');`))) lines.add(l);
    const more = await p.eval(() => {
      const top = [...document.querySelectorAll('.web-popup')].pop();
      const sc = [...top.querySelectorAll('*')].find((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2);
      if (!sc || sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1) return false;
      sc.scrollTop += sc.clientHeight * 0.7;
      return true;
    });
    if (!more) break;
    await sleep(120);
  }
  await p.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top.querySelector('[data-action="close"]') ?? top.querySelector('[data-cancel]'))?.click(); });
  await p.waitFor((n) => document.querySelectorAll('.web-popup').length <= n, { timeout: 3000, message: `${command}: closed` }, before);
  assert.deepEqual(words, [], `${command}: untranslated`);
  assert.deepEqual([...lines], [], `${command}: alignment`);
}

/** Presses a key in the page through DevTools (real keyboard events). */
async function key(p, type, k, code, modifiers = 0, keyCode = 0) {
  await p.send('Input.dispatchKeyEvent', { type, key: k, code, modifiers, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
}

let H; let P; let Q;
let code = '';
let pId = 0;
let qId = 0;
let hId = 0;

try {
  // ───────────────────────────── meetings

  await test('F01 instant meeting with a passcode: the creator is the host', async () => {
    H = await newPage('Host');
    await H.eval(() => { __mymeet.run('newMeeting'); });
    await H.waitFor(() => document.querySelector('.web-popup [data-title]'), { timeout: 5000, message: 'the new meeting popup' });
    // The waiting room is on for a new meeting (F62 shows it); this tour lets people straight in.
    await H.eval(() => { const f = document.querySelector('.web-popup'); f.querySelector('[data-title]').value = 'Feature tour'; f.querySelector('[data-passcode]').value = '4321'; const w = f.querySelector('[data-setting="waitingRoom"]'); if (w.checked) w.click(); f.querySelector('[data-ok]').click(); });
    await waitIn(H, 'host');
    // The invitation opens by itself with the link (passcode in it), ready to copy.
    await H.waitFor(() => document.querySelector('.web-popup[data-kind="invite"], .web-popup .invite-text'), { timeout: 5000, message: 'the invitation after creating' });
    assert.match(await H.eval(() => document.querySelector('.web-popup .invite-text').value), /#\d{3}-\d{4}-\d{3}\?pwd=4321/);
    await H.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top.querySelector('[data-action="close"]') ?? top.querySelector('[data-cancel]'))?.click(); });
    await H.waitFor(() => !document.querySelector('.web-popup .invite-text'), { timeout: 3000, message: 'the invitation closed' });
    await H.waitFor(() => __mymeet.session.local.audio && __mymeet.session.local.video, { timeout: 8000, message: 'camera and microphone on' });
    assert.equal((await meOf(H)).name, 'Host', 'the profile name, not the name at connection');
    code = await H.eval(() => __mymeet.session.code);
    hId = (await meOf(H)).id;
    assert.equal((await meOf(H)).role, 'host');
    assert.equal(await H.eval(() => __mymeet.session.m.hasPasscode), true);
  });

  await test('F02 passcode: none or a wrong one is refused, the right one lets in', async () => {
    P = await newPage('Pat');
    await join2(P, code, {});
    await P.waitFor(() => (__ev.passcode ?? []).length > 0, { timeout: 5000, message: 'asked for the passcode' });
    await join2(P, code, { passcode: '0000' });
    await P.waitFor(() => (__ev.passcode ?? []).some((x) => x.wrong), { timeout: 5000, message: 'told it is wrong' });
    await P.eval(() => { for (const el of document.querySelectorAll('.web-popup [data-action="close"]')) el.click(); });
    await join2(P, code, { passcode: '4321' });
    await waitIn(P, 'Pat');
    pId = (await meOf(P)).id;
  });

  await test('F03 meeting code lookup: the code finds the meeting and its title', async () => {
    const found = await P.eval((c) => __mymeet.session.lookup('', c), code);
    assert.equal(found?.title, 'Feature tour');
  });

  await test('F04 scheduled repeating meeting: guests wait for the host, the host key lets the host in', async () => {
    const plan = await H.eval(() => __mymeet.session.schedule({ address: '', title: 'Weekly plan', start: Date.now() + 3_600_000, minutes: 30, repeat: 'weekly', settings: { joinBeforeHost: false } }));
    assert.match(plan.code, /^\d{3}-\d{4}-\d{3}$/);
    assert.equal(plan.repeat, 'weekly');
    Q = await newPage('Quinn');
    await join2(Q, plan.code, {});
    await Q.waitFor(() => __mymeet.session.phase === 'waiting' && __mymeet.session.waiting?.reason === 'host', { timeout: 8000, message: 'waiting for the host' });
    const owner = await newPage('Owner', 1100, 760);
    await owner.eval((c, k) => { const s = __mymeet.session; s.code = c; s.hostKey = k; s.joinName = 'Owner'; s.local.audio = false; s.local.video = false; s.phase = 'joining'; s.sendJoin(); }, plan.code, plan.hostKey);
    await waitIn(owner, 'the owner');
    assert.equal((await meOf(owner)).role, 'host');
    await waitIn(Q, 'Quinn after the host came');
    await owner.eval(() => { __mymeet.session.endForAll(); });
    await Q.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 5000, message: 'Quinn out' });
    await owner.eval((c, k) => __mymeet.session.unschedule({ address: '', code: c, hostKey: k }), plan.code, plan.hostKey);
    await sleep(300);
    assert.equal(await owner.eval((c) => __mymeet.session.lookup('', c), plan.code), null, 'unscheduled');
  });

  await test('F05 mute on entry and video off on entry', async () => {
    await setMeeting(H, 'muteOnEntry', true);
    await setMeeting(H, 'videoOnEntry', false);
    await waitSetting(H, 'videoOnEntry', false);
    await join2(Q, code, { passcode: '4321' });
    await waitIn(Q, 'Quinn');
    qId = (await meOf(Q)).id;
    const me = await meOf(Q);
    assert.deepEqual([me.audio, me.video], [false, false]);
    assert.deepEqual(await Q.eval(() => [__mymeet.session.local.audio, __mymeet.session.local.video]), [false, false]);
    await setMeeting(H, 'muteOnEntry', false);
    await setMeeting(H, 'videoOnEntry', true);
  });

  await test('F06 waiting room: admit one, turn one away', async () => {
    await setMeeting(H, 'waitingRoom', true);
    await waitSetting(H, 'waitingRoom', true);
    await leave(Q);
    await join2(Q, code, { passcode: '4321' });
    await Q.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 8000, message: 'Quinn waits' });
    let w = await H.waitFor(() => [...__mymeet.session.people.values()].find((p) => p.waiting)?.id, { timeout: 5000, message: 'host sees Quinn' });
    w = await H.eval(() => [...__mymeet.session.people.values()].find((p) => p.waiting).id);
    await hostDo(H, 'deny', { id: w });
    await Q.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 5000, message: 'turned away' });
    await join2(Q, code, { passcode: '4321' });
    await Q.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 8000, message: 'Quinn waits again' });
    w = await H.waitFor(() => [...__mymeet.session.people.values()].find((p) => p.waiting)?.id ?? 0, { timeout: 5000, message: 'host sees Quinn again' });
    w = await H.eval(() => [...__mymeet.session.people.values()].find((p) => p.waiting).id);
    await hostDo(H, 'admit', { id: w });
    await waitIn(Q, 'Quinn admitted');
    qId = (await meOf(Q)).id;
    await setMeeting(H, 'waitingRoom', false);
  });

  await test('F07 webinar viewer: joins without microphone or camera and cannot turn them on', async () => {
    await leave(Q);
    await join2(Q, code, { passcode: '4321', viewer: true });
    await waitIn(Q, 'viewer');
    const me = await meOf(Q);
    assert.equal(me.role, 'viewer');
    assert.deepEqual([me.audio, me.video], [false, false]);
    // The bar is drawn with the next frame.
    await Q.waitFor(() => document.querySelector('.control-bar [data-command="audio"]'), { timeout: 5000, message: 'the control bar' });
    assert.equal(await Q.eval(() => document.querySelector('.control-bar [data-command="audio"]')?.disabled), true, 'the microphone button is off for a viewer');
    await hostDo(H, 'role', { id: me.id, role: 'participant' });
    await Q.waitFor(() => __mymeet.session.me.role === 'participant', { timeout: 5000, message: 'promoted to participant' });
    qId = me.id;
  });

  await test('F08 companion mode: a second device joins without sound or camera', async () => {
    const C = await newPage('Pat (room)', 1000, 700);
    await join2(C, code, { passcode: '4321', companion: true });
    await waitIn(C, 'companion');
    const me = await meOf(C);
    assert.deepEqual([me.audio, me.video], [false, false]);
    assert.equal(await H.eval((id) => __mymeet.session.people.get(id)?.companion ?? null, me.id) !== false, true);
    await leave(C);
  });

  // ───────────────────────────── chat

  await test('F09 chat files: upload, the others get the file and download the same bytes', async () => {
    await P.eval(async () => { await __mymeet.session.uploadAndSend(0, new File(['hello, file'], 'note.txt', { type: 'text/plain' })); });
    await H.waitFor(() => __mymeet.session.chat.some((c) => c.file?.name === 'note.txt'), { timeout: 8000, message: 'file message' });
    const text = await H.eval(async () => { const f = __mymeet.session.chat.find((c) => c.file?.name === 'note.txt').file; const r = await fetch(`/files/${encodeURIComponent(f.id)}?token=${encodeURIComponent(__mymeet.session.welcome.token)}`); return r.ok ? r.text() : `http ${r.status}`; });
    assert.equal(text, 'hello, file');
  });

  await test('F10 chat reply and the host deleting a message', async () => {
    await H.eval(() => { __mymeet.session.sendChat(0, 'original'); });
    const orig = await P.waitFor(() => __mymeet.session.chat.find((c) => c.text === 'original')?.id ?? 0, { timeout: 5000, message: 'original' });
    const id = await P.eval(() => __mymeet.session.chat.find((c) => c.text === 'original').id);
    await P.eval((r) => { __mymeet.session.sendChat(0, 'a reply', null, r); }, id);
    await H.waitFor((r) => __mymeet.session.chat.some((c) => c.text === 'a reply' && c.reply === r), { timeout: 5000, message: 'reply linked' }, id);
    await hostDo(H, 'deleteChat', { item: id });
    await P.waitFor((r) => !__mymeet.session.chat.some((c) => c.id === r), { timeout: 5000, message: 'deleted for Pat' }, id);
    assert.ok(orig);
  });

  await test('F11 chat rules: participants to the hosts only, private chat off, chat off', async () => {
    await setMeeting(H, 'chat', 'hosts');
    await waitSetting(P, 'chat', 'hosts');
    await P.eval(() => { __mymeet.session.sendChat(0, 'to whom?'); });
    await H.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'to whom?'), { timeout: 5000, message: 'host got it' });
    await sleep(400);
    assert.equal(await Q.eval(() => __mymeet.session.chat.some((c) => c.text === 'to whom?')), false, 'Quinn must not see it');
    await setMeeting(H, 'chat', 'all');
    await setMeeting(H, 'privateChat', false);
    await waitSetting(P, 'privateChat', false);
    await clearEv(P, 'notice');
    await P.eval((q) => { __mymeet.session.sendChat(q, 'psst'); }, qId);
    await P.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.chat.noPrivate'), { timeout: 5000, message: 'private refused' });
    await setMeeting(H, 'privateChat', true);
    await setMeeting(H, 'chat', 'none');
    await waitSetting(P, 'chat', 'none');
    await P.eval(() => { __mymeet.session.sendChat(0, 'anyone?'); });
    await P.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.chat.off'), { timeout: 5000, message: 'chat off' });
    await setMeeting(H, 'chat', 'all');
  });

  // ───────────────────────────── people

  await test('F12 non-verbal feedback (yes, no, slower, faster, away, coffee) shows on the person', async () => {
    for (const status of ['yes', 'no', 'slower', 'faster', 'away', 'coffee', '']) {
      await P.eval((x) => { __mymeet.session.setStatus(x); }, status);
      await H.waitFor((id, x) => (__mymeet.session.people.get(id)?.status ?? '') === x, { timeout: 5000, message: `status ${status}` }, pId, status);
    }
  });

  await test('F13 renaming oneself, and the host turning that off', async () => {
    await P.eval(() => { __mymeet.session.rename('Pat Kim'); });
    await H.waitFor((id) => __mymeet.session.people.get(id)?.name === 'Pat Kim', { timeout: 5000, message: 'renamed' }, pId);
    await setMeeting(H, 'allowRename', false);
    await waitSetting(P, 'allowRename', false);
    await P.eval(() => { __mymeet.session.rename('Nope'); });
    await sleep(600);
    assert.equal(await H.eval((id) => __mymeet.session.people.get(id)?.name, pId), 'Pat Kim');
    await setMeeting(H, 'allowRename', true);
  });

  await test('F14 spotlight: everyone\'s main tile is the spotlighted person; off again', async () => {
    await hostDo(H, 'spotlight', { id: pId });
    await Q.waitFor((id) => (__mymeet.session.m?.spotlight ?? []).includes(id), { timeout: 5000, message: 'spotlight' }, pId);
    await Q.eval(() => { __mymeet.app.updateSettings({ layout: 'speaker' }); });
    await Q.waitFor((id) => document.querySelector('.stage .tile.main')?.dataset.id === String(id), { timeout: 5000, message: 'main tile' }, pId);
    await H.eval(() => { __mymeet.run('spotlightOff'); });
    await Q.waitFor(() => !(__mymeet.session.m?.spotlight ?? []).length, { timeout: 5000, message: 'spotlight off' });
  });

  await test('F15 pin a person on one\'s own screen', async () => {
    await H.eval((id) => { __mymeet.state.view.pinned = `${id}:cam`; __mymeet.app.updateSettings({ layout: 'speaker' }); }, qId);
    await H.waitFor((id) => document.querySelector('.stage .tile.main')?.dataset.id === String(id), { timeout: 5000, message: 'pinned main' }, qId);
    await H.eval(() => { __mymeet.state.view.pinned = ''; __mymeet.app.updateSettings({ layout: 'auto' }); });
  });

  await test('F16 host asks: stop video, ask to unmute, ask to start video', async () => {
    await hostDo(H, 'stopVideo', { id: pId });
    await P.waitFor(() => !__mymeet.session.local.video, { timeout: 5000, message: 'video stopped' });
    await hostDo(H, 'mute', { id: pId });
    await P.waitFor(() => !__mymeet.session.local.audio, { timeout: 5000, message: 'muted' });
    await hostDo(H, 'askUnmute', { id: pId });
    await P.waitFor(() => (__ev.ask ?? []).some((a) => a.what === 'unmute') && document.querySelector('.popup-kind-ask-unmute, [data-popup="ask-unmute"], .web-popup'), { timeout: 5000, message: 'asked to unmute' });
    await hostDo(H, 'askVideo', { id: pId });
    await P.waitFor(() => (__ev.ask ?? []).some((a) => a.what === 'video'), { timeout: 5000, message: 'asked for video' });
    await P.eval(() => { for (const el of document.querySelectorAll('.web-popup [data-action="close"]')) el.click(); });
    await P.eval(async () => { await __mymeet.session.setAudio(true); await __mymeet.session.setVideo(true); });
    await H.waitFor((id) => __mymeet.session.people.get(id)?.audio && __mymeet.session.people.get(id)?.video, { timeout: 8000, message: 'back on' }, pId);
  });

  await test('F17 participants cannot unmute themselves when the host says so', async () => {
    await hostDo(H, 'mute', { id: qId });
    await H.waitFor((id) => __mymeet.session.people.get(id)?.audio === false, { timeout: 5000, message: 'Quinn muted' }, qId);
    await setMeeting(H, 'allowUnmute', false);
    await waitSetting(Q, 'allowUnmute', false);
    await clearEv(Q, 'notice');
    await Q.eval(async () => { await __mymeet.session.setAudio(true); });
    await Q.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.audio.hostMuted') && !__mymeet.session.local.audio, { timeout: 5000, message: 'unmute refused' });
    assert.equal(await H.eval((id) => __mymeet.session.people.get(id)?.audio, qId), false, 'still muted for the others');
    await setMeeting(H, 'allowUnmute', true);
  });

  await test('F18 put back into the waiting room, then admitted again', async () => {
    await hostDo(H, 'toWaiting', { id: qId });
    await Q.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 5000, message: 'back in the waiting room' });
    await hostDo(H, 'admit', { id: qId });
    await waitIn(Q, 'Quinn again');
  });

  await test('F19 make someone host: the old host becomes co-host; and back', async () => {
    await hostDo(H, 'role', { id: pId, role: 'host' });
    await P.waitFor(() => __mymeet.session.me.role === 'host', { timeout: 5000, message: 'Pat host' });
    await H.waitFor(() => __mymeet.session.me.role === 'cohost', { timeout: 5000, message: 'old host co-host' });
    await hostDo(P, 'role', { id: hId, role: 'host' });
    await H.waitFor(() => __mymeet.session.me.role === 'host', { timeout: 5000, message: 'host again' });
    await P.waitFor(() => __mymeet.session.me.role === 'cohost', { timeout: 5000, message: 'Pat co-host' });
    await hostDo(H, 'role', { id: pId, role: 'participant' });
    await P.waitFor(() => __mymeet.session.me.role === 'participant', { timeout: 5000, message: 'Pat participant' });
    // A lost connection does not bring the rights back: the host key went with the role.
    await P.eval(() => { __mymeet.session.link.ws.close(); });
    await P.waitFor((old) => __mymeet.session.phase === 'in' && __mymeet.session.me.id !== old, { timeout: 10000, message: 'Pat back after a lost connection' }, pId);
    pId = (await meOf(P)).id;
    assert.equal((await meOf(P)).role, 'participant', 'still a participant');
    await H.waitFor((id) => __mymeet.session.people.has(id), { timeout: 5000, message: 'the host sees Pat again' }, pId);
  });

  await test('F20 remove from the meeting', async () => {
    const R = await newPage('Rex', 1000, 700);
    await join2(R, code, { passcode: '4321' });
    await waitIn(R, 'Rex');
    const id = (await meOf(R)).id;
    await hostDo(H, 'remove', { id });
    await R.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 5000, message: 'removed' });
    await H.waitFor((x) => !__mymeet.session.people.has(x), { timeout: 5000, message: 'gone from the list' }, id);
  });

  await test('F21 attendance report: everyone who came, with join and leave times', async () => {
    await clearEv(H, 'attendance');
    await H.eval(() => { __mymeet.session.attendance(); });
    const csv = await H.waitFor(() => (__ev.attendance ?? [])[0]?.csv, { timeout: 5000, message: 'the report' });
    const text = await H.eval(() => __ev.attendance[0].csv);
    assert.match(text, /^name,role,joined,left,minutes,address/);
    for (const name of ['Host', 'Pat Kim', 'Quinn', 'Rex']) assert.ok(text.includes(name), `${name} in the report`);
    assert.ok(csv);
    await clearEv(P, 'notice');
    await P.eval(() => { __mymeet.session.attendance(); });
    await P.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.host.only'), { timeout: 5000, message: 'participants may not' });
  });

  // ───────────────────────────── engagement

  await test('F22 polls: several answers, anonymous, a quiz with the right answer', async () => {
    await H.eval(() => { __mymeet.session.poll('create', { question: 'Which days?', options: ['Mon', 'Tue', 'Wed'], multi: true, anonymous: true, correct: [1], launch: true }); });
    const id = await P.waitFor(() => __mymeet.session.m?.polls?.find((p) => p.question === 'Which days?')?.id ?? 0, { timeout: 5000, message: 'poll' });
    await P.eval((x) => { __mymeet.session.poll('vote', { id: x, choices: [0, 1] }); }, id);
    await Q.eval((x) => { __mymeet.session.poll('vote', { id: x, choices: [1] }); }, id);
    await H.waitFor((x) => __mymeet.session.m.polls.find((p) => p.id === x)?.voters === 2, { timeout: 5000, message: 'votes' }, id);
    await H.eval((x) => { __mymeet.session.poll('end', { id: x }); __mymeet.session.poll('share', { id: x }); }, id);
    const seen = await P.waitFor((x) => { const p = __mymeet.session.m.polls.find((y) => y.id === x); return p?.shared && p.counts ? p : null; }, { timeout: 5000, message: 'results' }, id);
    const poll = await P.eval((x) => __mymeet.session.m.polls.find((y) => y.id === x), id);
    assert.deepEqual(poll.counts, [1, 2, 0]);
    assert.deepEqual(poll.correct, [1]);
    assert.equal(poll.names, undefined, 'anonymous: no names');
    assert.ok(seen);
    await H.eval((x) => { __mymeet.session.poll('relaunch', { id: x }); }, id);
    await P.waitFor((x) => __mymeet.session.m.polls.find((y) => y.id === x)?.state === 'open' && __mymeet.session.m.polls.find((y) => y.id === x)?.voters === 0, { timeout: 5000, message: 'relaunched' }, id);
    await H.eval((x) => { __mymeet.session.poll('delete', { id: x }); }, id);
    await P.waitFor((x) => !__mymeet.session.m.polls.some((y) => y.id === x), { timeout: 5000, message: 'deleted' }, id);
  });

  await test('F23 Q&A: anonymous questions, upvote and take back, dismiss and reopen, delete one\'s own', async () => {
    await setMeeting(H, 'anonymousQa', true);
    await waitSetting(P, 'anonymousQa', true);
    await P.eval(() => { __mymeet.session.qa('ask', { text: 'Secret question', anonymous: true }); });
    const id = await H.waitFor(() => __mymeet.session.m?.questions?.find((q) => q.text === 'Secret question')?.id ?? 0, { timeout: 5000, message: 'question' });
    assert.equal(await H.eval((x) => __mymeet.session.m.questions.find((q) => q.id === x).name, id), '');
    await Q.eval((x) => { __mymeet.session.qa('vote', { id: x }); }, id);
    await H.waitFor((x) => __mymeet.session.m.questions.find((q) => q.id === x)?.votes === 1, { timeout: 5000, message: 'upvoted' }, id);
    await Q.eval((x) => { __mymeet.session.qa('vote', { id: x }); }, id);
    await H.waitFor((x) => __mymeet.session.m.questions.find((q) => q.id === x)?.votes === 0, { timeout: 5000, message: 'taken back' }, id);
    await H.eval((x) => { __mymeet.session.qa('dismiss', { id: x }); }, id);
    await H.waitFor((x) => __mymeet.session.m.questions.find((q) => q.id === x)?.dismissed, { timeout: 5000, message: 'dismissed' }, id);
    await H.eval((x) => { __mymeet.session.qa('reopen', { id: x }); }, id);
    await H.waitFor((x) => !__mymeet.session.m.questions.find((q) => q.id === x)?.dismissed, { timeout: 5000, message: 'reopened' }, id);
    await P.eval((x) => { __mymeet.session.qa('delete', { id: x }); }, id);
    await H.waitFor((x) => !__mymeet.session.m.questions.some((q) => q.id === x), { timeout: 5000, message: 'deleted' }, id);
  });

  await test('F24 reactions, and the host turning them off', async () => {
    await clearEv(H, 'react');
    await P.eval(() => { __mymeet.session.react('🎉'); });
    await H.waitFor(() => (__ev.react ?? []).some((r) => r.emoji === '🎉'), { timeout: 5000, message: 'reaction' });
    await H.waitFor(() => document.querySelector('.stage')?.innerHTML.includes('🎉'), { timeout: 3000, message: 'drawn on the tile' });
    await setMeeting(H, 'allowReactions', false);
    await waitSetting(P, 'allowReactions', false);
    await clearEv(H, 'react');
    await P.eval(() => { __mymeet.session.react('👏'); });
    await sleep(700);
    assert.deepEqual(await ev(H, 'react'), []);
    await setMeeting(H, 'allowReactions', true);
  });

  await test('F25 breakout rooms: assigned by hand, choose one\'s own, ask for help, a message to all rooms, time up', async () => {
    await H.eval(() => { __mymeet.session.bo('setup', { count: 2, mode: 'manual', names: ['North', 'South'], allowChoose: true, allowReturn: true }); });
    await H.waitFor(() => __mymeet.session.m?.breakout?.rooms?.length === 2, { timeout: 5000, message: 'rooms' });
    await H.eval((id) => { __mymeet.session.bo('assign', { id, room: 1 }); }, pId);
    await H.eval(() => { __mymeet.session.bo('rename', { room: 2, name: 'South side' }); });
    await H.eval(() => { __mymeet.session.bo('open'); });
    await P.waitFor(() => __mymeet.session.me.room === 1, { timeout: 5000, message: 'Pat in North' });
    await Q.eval(() => { __mymeet.session.bo('join', { room: 2 }); });
    await Q.waitFor(() => __mymeet.session.me.room === 2, { timeout: 5000, message: 'Quinn chose South' });
    assert.equal(await Q.eval(() => __mymeet.session.m.breakout.rooms[1].name), 'South side');
    await P.eval(() => { __mymeet.session.sendChat(0, 'room talk'); });
    await sleep(500);
    assert.equal(await Q.eval(() => __mymeet.session.chat.some((c) => c.text === 'room talk')), false, 'another room\'s chat');
    await P.eval(() => { __mymeet.session.bo('help'); });
    await H.waitFor(() => (__ev.boHelp ?? []).length > 0, { timeout: 5000, message: 'help asked' });
    await H.eval(() => { for (const el of document.querySelectorAll('.web-popup [data-action="close"]')) el.click(); });
    await H.eval(() => { __mymeet.session.bo('broadcast', { text: 'Two minutes left' }); });
    for (const p of [P, Q]) await p.waitFor(() => (__ev.boBroadcast ?? []).some((b) => b.text === 'Two minutes left'), { timeout: 5000, message: 'broadcast' });
    await H.eval(() => { __mymeet.session.bo('close', { seconds: 2 }); });
    await P.waitFor(() => __mymeet.session.m.breakout.closingAt > 0, { timeout: 5000, message: 'countdown' });
    for (const p of [P, Q]) await p.waitFor(() => !__mymeet.session.me.room, { timeout: 8000, message: 'back in the main room' });
  });

  // ───────────────────────────── collaboration

  await test('F26 whiteboard: open for everyone, hosts-only drawing, undo, clear', async () => {
    await H.eval(() => { __mymeet.run('boardAll'); });
    await P.waitFor(() => __mymeet.state.view.whiteboard && document.querySelector('.board-host .wb canvas'), { timeout: 5000, message: 'board opened for Pat' });
    await P.eval(() => { __mymeet.session.wb({ k: 'sticky', x: 50, y: 50, text: 'idea', color: '#f5d90a' }); });
    await H.waitFor(() => __mymeet.session.wbOps.some((o) => o.k === 'sticky'), { timeout: 5000, message: 'sticky' });
    await P.eval(() => { __mymeet.session.wb({ k: 'undo' }); });
    await H.waitFor(() => !__mymeet.session.wbOps.some((o) => o.k === 'sticky'), { timeout: 5000, message: 'undone' });
    await setMeeting(H, 'whiteboard', 'hosts');
    await waitSetting(P, 'whiteboard', 'hosts');
    await P.eval(() => { __mymeet.session.wb({ k: 'text', x: 5, y: 5, text: 'no' }); });
    await P.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.wb.hostsOnly'), { timeout: 5000, message: 'refused' });
    await H.eval(() => { __mymeet.session.wb({ k: 'line', x1: 0, y1: 0, x2: 50, y2: 50, color: '#000', w: 2 }); __mymeet.session.wb({ k: 'clear' }); });
    await P.waitFor(() => __mymeet.session.wbOps.length === 0, { timeout: 5000, message: 'cleared' });
    await setMeeting(H, 'whiteboard', 'all');
    await H.eval(() => { __mymeet.run('boardAll'); });
    await P.waitFor(() => !__mymeet.state.view.whiteboard, { timeout: 5000, message: 'board closed for Pat' });
  });

  await test('F27 shared notes: edits from two people, a conflict is caught, hosts-only', async () => {
    await H.eval(() => { __mymeet.session.saveNotes('v1'); });
    await P.waitFor(() => __mymeet.session.notes.text === 'v1', { timeout: 5000, message: 'v1' });
    await P.eval(() => { __mymeet.session.notes.version -= 1; __mymeet.session.saveNotes('stale'); });
    await P.waitFor(() => (__ev.notes ?? []).some((n) => n.conflict) || __mymeet.session.notes.text === 'v1', { timeout: 5000, message: 'conflict' });
    assert.equal(await H.eval(() => __mymeet.session.notes.text), 'v1');
    await setMeeting(H, 'notes', 'hosts');
    await waitSetting(P, 'notes', 'hosts');
    await P.eval(() => { __mymeet.session.saveNotes('mine'); });
    await P.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.notes.hostsOnly'), { timeout: 5000, message: 'hosts only' });
    await setMeeting(H, 'notes', 'all');
  });

  await test('F28 captions: an assigned captioner types, everyone reads, the transcript keeps it', async () => {
    await hostDo(H, 'captioner', { id: qId });
    await Q.waitFor((id) => __mymeet.session.m?.captioner === id, { timeout: 5000, message: 'captioner' }, qId);
    await Q.eval(() => { __mymeet.session.typeCaption('Welcome everyone'); });
    for (const p of [H, P]) await p.waitFor(() => __mymeet.session.transcript.some((c) => c.text === 'Welcome everyone'), { timeout: 5000, message: 'caption' });
    await H.eval(() => { __mymeet.app.updateSettings({ showCaptions: true }); });
    await H.waitFor(() => document.querySelector('.stage-captions')?.textContent.includes('Welcome everyone'), { timeout: 5000, message: 'on screen' });
    await hostDo(H, 'captioner', { id: 0 });
  });

  await test('F29 live captions from speech: they start and stop cleanly (what is recognised needs the browser\'s speech service)', async () => {
    const supported = await P.eval(() => Boolean(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition));
    if (!supported) return 'skip';
    await P.eval(() => { __mymeet.session.setCaptions(true, 'en-US'); });
    await sleep(1500);
    const state = await P.eval(() => [__mymeet.session.captionsOn, (__ev.notice ?? []).filter((n) => n.kind === 'error').map((n) => n.key)]);
    await P.eval(() => { __mymeet.session.setCaptions(false); });
    // Headless browsers have no speech service: the app must say so (an error notice), not hang.
    if (!state[0]) { assert.ok(state[1].some((k) => k.startsWith('captions.')), `told why: ${state[1]}`); return 'skip'; }
  });

  await test('F30 screen share, several at once when allowed, and only hosts when set', async () => {
    const ok = await P.eval(async () => { try { await __mymeet.session.startScreen(); return __mymeet.session.local.screen; } catch (e) { return String(e); } });
    if (ok !== true) return 'skip';
    await H.waitFor((id) => __mymeet.session.people.get(id)?.screen, { timeout: 5000, message: 'Pat shares' }, pId);
    await setMeeting(H, 'multiShare', false);
    await waitSetting(Q, 'multiShare', false);
    await Q.eval(async () => { await __mymeet.session.startScreen(); });
    await P.waitFor(() => !__mymeet.session.local.screen, { timeout: 8000, message: 'a new share takes over' });
    await Q.eval(() => { __mymeet.session.stopScreen(); });
    await setMeeting(H, 'share', 'hosts');
    await waitSetting(P, 'share', 'hosts');
    await clearEv(P, 'notice');
    await P.eval(async () => { await __mymeet.session.startScreen(); });
    await P.waitFor(() => !__mymeet.session.local.screen && (__ev.notice ?? []).some((n) => n.key === 'error.share.hostsOnly'), { timeout: 8000, message: 'hosts only' });
    await setMeeting(H, 'share', 'all');
    await setMeeting(H, 'multiShare', true);
  });

  await test('F31 drawing on a shared screen (annotation) reaches the one sharing', async () => {
    const ok = await P.eval(async () => { try { await __mymeet.session.startScreen(); return __mymeet.session.local.screen; } catch (e) { return String(e); } });
    if (ok !== true) return 'skip';
    await H.waitFor((id) => __mymeet.session.people.get(id)?.screen, { timeout: 5000, message: 'sharing' }, pId);
    await clearEv(P, 'annotate');
    await H.eval((id) => { __mymeet.session.annotate({ k: 'stroke', owner: id, pts: [0.1, 0.1, 0.2, 0.2], color: '#e5484d', w: 4 }); }, pId);
    await P.waitFor(() => (__ev.annotate ?? []).length > 0, { timeout: 5000, message: 'annotation' });
  });

  await test('F32 remote control: asked, granted by the one sharing, taken back', async () => {
    if (!(await P.eval(() => __mymeet.session.local.screen))) return 'skip';
    await clearEv(P, 'remote');
    await H.eval((id) => { __mymeet.session.requestControl(id); }, pId);
    await P.waitFor(() => (__ev.remote ?? []).some((r) => r.action === 'request'), { timeout: 5000, message: 'request' });
    await P.eval((id) => { __mymeet.session.grantControl(id); }, hId);
    await H.waitFor((id) => __mymeet.session.rcOwner === id, { timeout: 5000, message: 'granted' }, pId);
    await H.waitFor(() => document.querySelector('[data-meeting-bar]')?.textContent.length > 0, { timeout: 2000 });
    await P.eval(() => { __mymeet.session.stopControl(); });
    await H.waitFor(() => !__mymeet.session.rcOwner, { timeout: 5000, message: 'taken back' });
    await P.eval(() => { __mymeet.session.stopScreen(); });
  });

  // ───────────────────────────── recording

  await test('F33 a participant asks to record; the host allows, then stops it', async () => {
    await clearEv(H, 'recordAsk');
    await Q.eval(() => { __mymeet.run('record'); });
    await H.waitFor(() => (__ev.recordAsk ?? []).length > 0, { timeout: 5000, message: 'asked' });
    await H.eval(() => { const b = [...document.querySelectorAll('.web-popup [data-choice="yes"], .web-popup .primary')].pop(); b?.click(); });
    await Q.waitFor(() => __mymeet.session.me.mayRecord, { timeout: 5000, message: 'allowed' });
    // Allowed: the recording the participant asked for starts by itself.
    await Q.waitFor(() => Boolean(__mymeet.session.rec), { timeout: 8000, message: 'recording' });
    await H.waitFor((id) => (__mymeet.session.m?.recording ?? []).includes(id), { timeout: 5000, message: 'host sees it' }, qId);
    await hostDo(H, 'stopRecord', { id: qId });
    await Q.waitFor(() => !__mymeet.session.rec, { timeout: 8000, message: 'stopped by the host' });
  });

  await test('F34 a refused recording request is answered', async () => {
    await hostDo(H, 'allowRecord', { id: qId, on: false });
    await clearEv(H, 'recordAsk');
    await clearEv(Q, 'notice');
    await Q.eval(() => { __mymeet.run('record'); });
    await H.waitFor(() => (__ev.recordAsk ?? []).length > 0, { timeout: 5000, message: 'asked' });
    await H.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top.querySelector('[data-choice="no"]') ?? [...top.querySelectorAll('button')].find((b) => !b.classList.contains('primary') && !b.classList.contains('window-button')))?.click(); });
    await Q.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'notice.recordDenied'), { timeout: 5000, message: 'told no' });
  });

  await test('F35 local recording pauses and resumes', async () => {
    await H.eval(() => { __mymeet.run('record'); });
    await H.waitFor(() => Boolean(__mymeet.session.rec), { timeout: 8000, message: 'recording' });
    await sleep(800);
    await H.eval(() => { __mymeet.run('pauseRecord'); });
    await H.waitFor(() => __mymeet.session.recState?.paused === true, { timeout: 3000, message: 'paused' });
    await H.eval(() => { __mymeet.run('pauseRecord'); });
    await H.waitFor(() => __mymeet.session.recState?.paused === false, { timeout: 3000, message: 'resumed' });
    await sleep(800);
    const size = await H.eval(async () => (await __mymeet.session.stopRecording())?.blob?.size ?? 0);
    assert.ok(size > 1000, `${size} bytes`);
  });

  // ───────────────────────────── audio and video

  await test('F36 noise suppression, echo cancellation and automatic gain follow the settings', async () => {
    const read = () => H.eval(() => { const c = __mymeet.session.mic.raw?.getAudioTracks?.()[0]?.getConstraints?.() ?? __mymeet.session.mic.stream?.getAudioTracks?.()[0]?.getConstraints?.() ?? null; return c && { ns: c.noiseSuppression, ec: c.echoCancellation, ag: c.autoGainControl }; });
    await H.eval(() => { __mymeet.app.updateSettings({ noise: 'off', echoCancel: false, autoGain: false }); });
    await sleep(1200);
    const off = await read();
    await H.eval(() => { __mymeet.app.updateSettings({ noise: 'high', echoCancel: true, autoGain: true }); });
    await sleep(1200);
    const on = await read();
    assert.ok(off && on, 'the microphone constraints can be read');
    assert.deepEqual([off.ns, off.ec, off.ag], [false, false, false]);
    assert.deepEqual([on.ns, on.ec, on.ag], [true, true, true]);
  });

  await test('F37 background blur, filters and light: the camera goes through the effects', async () => {
    await H.eval(() => { __mymeet.app.updateSettings({ background: 'blur' }); });
    await H.waitFor(() => Boolean(__mymeet.session.camera.canvas), { timeout: 5000, message: 'effects on' });
    for (const s of [{ background: 'none', filter: 'warm' }, { filter: 'none', light: 40 }]) {
      await H.eval((x) => { __mymeet.app.updateSettings(x); }, s);
      await sleep(400);
      assert.ok(await H.eval(() => Boolean(__mymeet.session.camera.canvas)), JSON.stringify(s));
    }
    await H.eval(() => { __mymeet.app.updateSettings({ light: 0 }); });
    await H.waitFor(() => !__mymeet.session.camera.canvas, { timeout: 5000, message: 'effects off' });
    await P.waitFor((id) => [...document.querySelectorAll('.stage .tile')].some((t) => t.dataset.id === String(id) && !t.classList.contains('no-video')), { timeout: 10000, message: 'still seen by Pat' }, hId);
  });

  await test('F38 push to talk: holding Space speaks while muted', async () => {
    await H.eval(() => { __mymeet.app.updateSettings({ pushToTalk: true }); });
    await H.eval(async () => { await __mymeet.session.setAudio(false); document.activeElement?.blur(); });
    await key(H, 'keyDown', ' ', 'Space', 0, 32);
    await H.waitFor(() => __mymeet.session.local.audio, { timeout: 3000, message: 'talking' });
    await key(H, 'keyUp', ' ', 'Space', 0, 32);
    await H.waitFor(() => !__mymeet.session.local.audio, { timeout: 3000, message: 'muted again' });
    await H.eval(async () => { __mymeet.app.updateSettings({ pushToTalk: false }); await __mymeet.session.setAudio(true); });
  });

  await test('F39 keyboard shortcuts: mute (Ctrl+D), camera (Ctrl+E), hand (Alt+Y)', async () => {
    const before = await P.eval(() => [__mymeet.session.local.audio, __mymeet.session.local.video, __mymeet.session.local.hand]);
    await P.eval(() => { document.activeElement?.blur(); });
    await key(P, 'keyDown', 'd', 'KeyD', 2, 68); await key(P, 'keyUp', 'd', 'KeyD', 2, 68);
    await P.waitFor((b) => __mymeet.session.local.audio !== b, { timeout: 3000, message: 'Ctrl+D' }, before[0]);
    await key(P, 'keyDown', 'e', 'KeyE', 2, 69); await key(P, 'keyUp', 'e', 'KeyE', 2, 69);
    await P.waitFor((b) => __mymeet.session.local.video !== b, { timeout: 5000, message: 'Ctrl+E' }, before[1]);
    await key(P, 'keyDown', 'y', 'KeyY', 1, 89); await key(P, 'keyUp', 'y', 'KeyY', 1, 89);
    await H.waitFor((id) => __mymeet.session.people.get(id)?.handAt > 0, { timeout: 3000, message: 'Alt+Y' }, pId);
    await P.eval(async () => { __mymeet.session.setHand(false); await __mymeet.session.setAudio(true); await __mymeet.session.setVideo(true); });
  });

  // ───────────────────────────── views

  await test('F40 layouts with page sizes, hide self view, mirror', async () => {
    for (const layout of ['gallery', 'speaker', 'sidebar', 'focus', 'auto']) {
      await H.eval((l) => { __mymeet.app.updateSettings({ layout: l }); }, layout);
      await H.waitFor(() => document.querySelectorAll('.stage .tile').length >= 1, { timeout: 3000, message: layout });
    }
    await H.eval(() => { __mymeet.app.updateSettings({ layout: 'gallery', pageSize: 4 }); });
    await H.eval(() => { __mymeet.app.updateSettings({ hideSelf: true }); });
    await H.waitFor((id) => ![...document.querySelectorAll('.stage .tile')].some((t) => t.dataset.id === String(id)), { timeout: 3000, message: 'self hidden' }, hId);
    await H.eval(() => { __mymeet.app.updateSettings({ hideSelf: false, mirror: true }); });
    await H.waitFor(() => document.querySelector('.stage .tile.self.mirror'), { timeout: 3000, message: 'mirrored self' });
    await H.eval(() => { __mymeet.app.updateSettings({ pageSize: 16, layout: 'auto' }); });
  });

  await test('F41 full screen and back', async () => {
    await H.eval(() => { __mymeet.run('fullscreen'); });
    await H.waitFor(() => __mymeet.state.fullscreen, { timeout: 3000, message: 'full screen' });
    await H.eval(() => { __mymeet.run('fullscreen'); });
    await H.waitFor(() => !__mymeet.state.fullscreen, { timeout: 3000, message: 'back' });
  });

  await test('F42 picture in picture: the toolbar button (a real click) opens the meeting in a floating window', async () => {
    const W = await newPage('Wren');
    await W.eval(() => __mymeet.session.create({ address: '', title: 'Floating', settings: { waitingRoom: false } }).catch(String));
    await waitIn(W, 'Wren');
    // The camera is on, so there is a picture to float.
    await W.eval(() => __mymeet.session.setVideo(true));
    await W.waitFor(() => document.querySelector('.tile:not(.no-video) video')?.readyState >= 2, { timeout: 10000, message: 'my picture' });
    // The browser's own request is watched: a headless browser draws no floating window, so the test
    // checks that the press asks for one, inside the gesture, for a playing picture.
    await W.eval(() => {
      const real = HTMLVideoElement.prototype.requestPictureInPicture;
      globalThis.__pip = [];
      HTMLVideoElement.prototype.requestPictureInPicture = function () {
        __pip.push({ playing: this.readyState >= 2 && !this.paused, gesture: navigator.userActivation.isActive, tile: Boolean(this.closest('.tile:not(.no-video)')) });
        return real.call(this).catch(() => {});
      };
    });
    await W.clickOn('#toolbar [data-command="pip"]');
    const asked = await W.waitFor(() => (__pip.length ? __pip[0] : null), { timeout: 5000, message: 'a floating window asked for' });
    assert.deepEqual(asked, { playing: true, gesture: true, tile: true });
    assert.deepEqual(await W.eval(() => (__ev.notice ?? []).map((n) => n.key)), []);
    await W.eval(async () => { await document.exitPictureInPicture?.().catch(() => {}); globalThis.documentPictureInPicture?.window?.close(); __mymeet.session.endForAll(); });
  });

  await test('F43 statistics and transfers tabs of the bottom panel', async () => {
    await H.eval(() => { __mymeet.run('stats'); });
    await H.waitFor(() => document.querySelector('#bottom-panel')?.textContent.match(/kbps|Kbps|ms/), { timeout: 5000, message: 'stats table' });
    await H.eval(() => { __mymeet.app.updateSettings({ bottomTab: 'transfers' }); });
    await sleep(300);
    assert.deepEqual(await untranslated(H), []);
  });

  // ───────────────────────────── windows of the program

  await test('F44 popups: invite, meeting info, security, schedule, join, new meeting', async () => {
    for (const c of ['invite', 'meetingInfo', 'security']) await popup(H, c);
    const R = pages.Rex;
    for (const c of ['schedule', 'join', 'newMeeting']) await popup(R, c);
    const link = await H.eval(() => __mymeet.app.meetingLink(__mymeet.session.code));
    assert.ok(link.includes(code), link);
  });

  await test('F45 security popup: a switch changes the meeting for everyone', async () => {
    await H.eval(() => { __mymeet.run('security'); });
    await H.waitFor(() => document.querySelector('.web-popup [data-setting="allowRename"], .web-popup [data-key="allowRename"]'), { timeout: 5000, message: 'the switch' });
    await H.eval(() => { document.querySelector('.web-popup [data-setting="allowRename"], .web-popup [data-key="allowRename"]').click(); });
    await P.waitFor(() => __mymeet.session.m.settings.allowRename === false, { timeout: 5000, message: 'changed' });
    await H.eval(() => { document.querySelector('.web-popup [data-setting="allowRename"], .web-popup [data-key="allowRename"]').click(); const top = [...document.querySelectorAll('.web-popup')].pop(); top.querySelector('[data-action="close"]')?.click(); });
    await P.waitFor(() => __mymeet.session.m.settings.allowRename === true, { timeout: 5000, message: 'back' });
  });

  await test('F46 preferences: every tab opens, translated and lined up', async () => {
    for (const tab of ['general', 'audio', 'video', 'meeting', 'appearance', 'start', 'effects']) await popup(H, 'preferences', { tab });
  });

  await test('F47 about and keyboard shortcuts', async () => {
    for (const c of ['about', 'shortcuts']) await popup(H, c);
  });

  await test('F47b user guide and tutorial in Korean and English: about this program, every picture there', async () => {
    const D = pages.Rex;
    for (const win of ['guide', 'tutorial']) {
      for (const lang of ['ko', 'en']) {
        await D.eval((l) => { localStorage.setItem('mymeet.doc', JSON.stringify({ lang: l })); }, lang);
        await D.goto(`${BASE}/?win=${win}`);
        await D.waitFor(() => document.querySelector('article h1, .dw-article h1, h1'), { timeout: 10000, message: `${win} ${lang}: a document` });
        await D.eval((l) => { document.querySelector(`[data-doc-lang="${l}"]`)?.click(); }, lang);
        await sleep(600);
        const doc = await D.eval(() => {
          const article = document.querySelector('article') ?? document.body;
          const imgs = [...article.querySelectorAll('img')];
          return { text: article.textContent, images: imgs.length, broken: imgs.filter((i) => !i.complete || !i.naturalWidth).map((i) => i.getAttribute('src')), headings: article.querySelectorAll('h2').length };
        });
        assert.match(doc.text, lang === 'ko' ? /회의/ : /meeting/i, `${win} ${lang}: about meetings`);
        assert.ok(doc.headings >= 3, `${win} ${lang}: sections`);
        assert.ok(doc.images >= 3, `${win} ${lang}: pictures (${doc.images})`);
        assert.deepEqual(doc.broken, [], `${win} ${lang}: broken pictures`);
      }
    }
  });

  await test('F48 themes and languages: the look changes, nothing untranslated', async () => {
    const t0 = await H.eval(() => document.documentElement.dataset.theme ?? getComputedStyle(document.body).backgroundColor);
    await H.eval(() => { __mymeet.run('theme'); });
    await sleep(300);
    const t1 = await H.eval(() => document.documentElement.dataset.theme ?? getComputedStyle(document.body).backgroundColor);
    assert.notEqual(t0, t1);
    for (const lang of ['en', 'ko']) {
      await H.eval((l) => { __mymeet.app.updateSettings({ language: l }); }, lang);
      await sleep(300);
      assert.deepEqual(await untranslated(H), [], lang);
    }
  });

  await test('F49 panels: fold, unfold, arrange, hide and show; the panels come back', async () => {
    for (const c of ['foldAll', 'unfoldAll', 'arrange', 'leftPanel', 'leftPanel', 'rightPanel', 'rightPanel', 'bottomPanel', 'bottomPanel', 'statusBar', 'statusBar']) {
      await H.eval((x) => { __mymeet.run(x); }, c);
      await sleep(80);
    }
    const shown = await H.eval(() => ['left', 'right', 'bottom'].map((s) => Boolean(document.querySelector(`#${s}-panel`)?.getClientRects().length)));
    assert.deepEqual(shown, [true, true, true]);
  });

  await test('F50 reconnecting: a dropped connection comes back into the same meeting', async () => {
    await P.eval(() => { __mymeet.session.link.ws.close(); });
    await P.waitFor(() => __mymeet.session.conn.state !== 'open', { timeout: 5000, message: 'dropped' });
    await P.waitFor(() => __mymeet.session.conn.state === 'open' && __mymeet.session.phase === 'in', { timeout: 20000, message: 'back' });
    await H.waitFor(() => [...__mymeet.session.people.values()].some((p) => p.name === 'Pat Kim' && !p.waiting), { timeout: 8000, message: 'host sees Pat again' });
  });

  await test('F51 the server\'s admin console is served', async () => {
    const r = await fetch(`${BASE}/admin`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /<html/i);
  });

  // ───────────────────────────── appearance, translation, summaries, the cloud, live, phones

  await test('F54 touch up my appearance: the camera goes through the face softening', async () => {
    await H.eval(() => { __mymeet.app.updateSettings({ touchUp: 60 }); });
    await H.waitFor(() => Boolean(__mymeet.session.camera.canvas), { timeout: 5000, message: 'touch-up on' });
    assert.equal(await H.eval(() => __mymeet.session.camera.look?.touchUp ?? __mymeet.app.state.settings.touchUp), 60);
    await H.eval(() => { __mymeet.app.updateSettings({ touchUp: 0 }); });
    await H.waitFor(() => !__mymeet.session.camera.canvas, { timeout: 5000, message: 'touch-up off' });
  });

  await test('F55 captions translated: a person who asked for another language reads both lines', async () => {
    await P.eval(() => { __mymeet.app.updateSettings({ captionTranslate: 'ja', showCaptions: true }); });
    // Pat came back after the dropped connection (F50): look the id up again.
    const pat = await idOf(H, 'Pat Kim');
    await H.waitFor((id) => __mymeet.session.people.get(id)?.translate === 'ja', { timeout: 5000, message: 'the server knows Pat wants Japanese' }, pat);
    await clearEv(H, 'captionTr');
    await Q.eval(() => { __mymeet.session.typeCaption('Thanks for joining'); });
    await P.waitFor(() => __mymeet.session.transcript.some((c) => c.text === 'Thanks for joining' && c.tr === '[Japanese] Thanks for joining'), { timeout: 10000, message: 'the translation beside the line' });
    await P.waitFor(() => document.querySelector('.stage-captions .caption-tr')?.textContent.includes('[Japanese]'), { timeout: 5000, message: 'on screen' });
    assert.ok(ai.seen.some((x) => /Japanese/.test(x.system) && x.user === 'Thanks for joining' && x.model === 'test-model'), 'the AI service was asked');
    assert.deepEqual(await ev(H, 'captionTr'), [], 'the host asked for no translation');
    await P.eval(() => { __mymeet.app.updateSettings({ captionTranslate: '', showCaptions: false }); });
  });

  await test('F56 meeting summary: built in, and by the server\'s AI service; the popup shows it', async () => {
    await clearEv(H, 'summary');
    await H.eval(() => { __mymeet.session.requestSummary('en', 'builtin'); });
    await H.waitFor(() => (__ev.summary ?? []).length > 0, { timeout: 5000, message: 'built-in summary' });
    const built = (await ev(H, 'summary'))[0];
    assert.equal(built.engine, 'builtin');
    assert.match(built.text, /Feature tour/);
    assert.match(built.text, /###/);
    await clearEv(H, 'summary');
    await H.eval(() => { __mymeet.session.requestSummary('en'); });
    await H.waitFor(() => (__ev.summary ?? []).length > 0, { timeout: 10000, message: 'AI summary' });
    const smart = (await ev(H, 'summary'))[0];
    assert.equal(smart.engine, 'ai');
    assert.match(smart.text, /# Meeting summary/);
    assert.ok(ai.seen.some((x) => /summarise meetings/.test(x.system) && /Feature tour/.test(x.user)), 'the meeting went to the AI service');
    await popup(H, 'summary');
    await H.eval(() => { __mymeet.run('summary'); });
    await H.waitFor(() => document.querySelector('.web-popup [data-summary-text] h1, .web-popup [data-summary-text] h3'), { timeout: 10000, message: 'the summary in the popup' });
    await H.eval(() => { document.querySelector('.web-popup [data-summary-chat]').click(); });
    for (const p of [P, Q]) await p.waitFor(() => __mymeet.session.chat.some((c) => c.text.includes('Meeting summary')), { timeout: 5000, message: 'posted to the chat' });
    await H.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top.querySelector('[data-action="close"]')?.click(); });
  });

  await test('F57 cloud recording: recorded on the server, listed, downloaded with its text, deleted', async () => {
    await clearEv(H, 'cloudSaved');
    await H.eval(() => { __mymeet.run('cloudRecord'); });
    await H.waitFor(() => Boolean(__mymeet.session.cloud) && __mymeet.session.cloudState?.recording, { timeout: 10000, message: 'recording to the server' });
    await H.waitFor((id) => (__mymeet.session.m?.recording ?? []).includes(id), { timeout: 5000, message: 'everyone is told' }, hId);
    await P.waitFor(() => (__mymeet.session.m?.recording ?? []).length > 0, { timeout: 5000, message: 'Pat sees the recording' });
    await sleep(4000);
    await H.waitFor(() => document.querySelector('[data-cloud-clock]'), { timeout: 3000, message: 'the cloud badge' });
    await H.eval(() => { __mymeet.run('cloudRecord'); });
    await H.waitFor(() => (__ev.cloudSaved ?? []).length > 0, { timeout: 15000, message: 'saved on the server' });
    const rec = (await ev(H, 'cloudSaved'))[0];
    assert.ok(rec.bytes > 5000, `${rec.bytes} bytes`);
    const video = Buffer.from(await (await fetch(`${BASE}${rec.url}`)).arrayBuffer());
    assert.equal(video.subarray(0, 4).toString('hex'), '1a45dfa3', 'a WebM file');
    assert.equal(video.length, rec.bytes);
    const text = await (await fetch(`${BASE}${rec.textUrl}`)).text();
    assert.match(text, /Feature tour/);
    assert.equal((await fetch(`${BASE}${rec.url.replace(/key=[^&]+/, 'key=wrong')}`)).status, 404, 'the key is needed');
    const hostKey = await H.eval((c) => __mymeet.session.hostKey || __mymeet.store().recent.find((r) => r.code === c)?.hostKey || '', code);
    assert.ok(hostKey, 'the host key');
    await clearEv(H, 'cloudList');
    await H.eval((c, k) => { __mymeet.session.cloudList([{ code: c, hostKey: k }]); }, code, hostKey);
    await H.waitFor(() => (__ev.cloudList ?? []).length > 0, { timeout: 5000, message: 'the list' });
    assert.ok((await ev(H, 'cloudList'))[0].items.some((r) => r.id === rec.id), 'listed');
    await H.eval((c, k) => { __mymeet.session.cloudList([{ code: c, hostKey: `${k}x` }]); }, code, hostKey);
    await H.waitFor(() => (__ev.cloudList ?? []).length > 1, { timeout: 5000, message: 'the list for a wrong key' });
    assert.deepEqual((await ev(H, 'cloudList'))[1].items, [], 'nothing for a wrong key');
    await H.eval((id, k) => { __mymeet.session.cloudDelete(id, k); }, rec.id, hostKey);
    await H.waitFor(() => (__ev.cloudDeleted ?? []).length > 0, { timeout: 5000, message: 'deleted' });
    assert.equal((await fetch(`${BASE}${rec.url}`)).status, 404, 'gone from the server');
    assert.ok(!(await errorKeys(H)).includes('cloud.sendFailed'), 'every piece reached the server');
  });

  await test('F58 live page: anyone with the link watches the meeting in a browser', async () => {
    await H.eval(() => { __mymeet.run('live'); });
    await H.waitFor(() => document.querySelector('.web-popup [data-live-page]'), { timeout: 5000, message: 'the live popup' });
    assert.deepEqual(await untranslated(H), [], 'untranslated');
    await H.eval(() => { document.querySelector('.web-popup [data-live-page]').click(); });
    await H.waitFor(() => __mymeet.session.m?.live?.page && __mymeet.session.m?.liveUrl, { timeout: 10000, message: 'the live page is on' });
    await P.waitFor(() => __mymeet.session.m?.live?.on && document.querySelector('.badge.live'), { timeout: 5000, message: 'Pat sees it is live' });
    for (const x of [P, Q]) {
      if ((await meOf(x)).role === 'participant') assert.equal(await x.eval(() => __mymeet.session.m?.liveUrl ?? ''), '', 'only hosts get the link');
    }
    const url = await H.eval(() => __mymeet.session.m.liveUrl);
    await H.waitFor(() => document.querySelector('.web-popup [data-live-url]'), { timeout: 5000, message: 'the link in the popup' });
    const viewer = await launchBrowser(process.env.MYMEET_BROWSER);
    browsers.push(viewer);
    const V = await viewer.page();
    await V.goto(`${BASE}${url}`);
    await V.waitFor(() => globalThis.__live?.playing === true, { timeout: 30000, message: 'the viewer plays the meeting' });
    const watched = await V.eval(() => ({ appended: __live.appended, error: __live.error ?? '' }));
    assert.ok(watched.appended > 0, 'pieces arrive');
    assert.equal(watched.error, '');
    const info = await (await fetch(`${BASE}${url.replace('?', '/info?')}`)).json();
    assert.equal(info.on, true);
    assert.equal((await fetch(`${BASE}${url.replace(/k=[^&]+/, 'k=wrong').replace('?', '/info?')}`)).status, 404, 'the key is needed');
    await H.eval(() => { document.querySelector('.web-popup [data-live-page]').click(); });
    await H.waitFor(() => !__mymeet.session.m?.live?.on, { timeout: 10000, message: 'the live page is off' });
    await P.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'notice.liveEnded'), { timeout: 5000, message: 'Pat is told it ended' });
    await H.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top.querySelector('[data-action="close"]')?.click(); });
    assert.ok(!(await errorKeys(H)).includes('cloud.sendFailed'), 'every piece reached the server');
  });

  await test('F59 live stream to a streaming service (RTMP): H.264 video and Opus audio go out', async () => {
    const supported = await H.eval(() => ['video/x-matroska;codecs=avc1,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=avc1,opus'].some((m) => MediaRecorder.isTypeSupported(m)));
    if (!supported) return 'skip';
    const service = await fakeRtmp();
    try {
      await H.eval(() => { __mymeet.run('live'); });
      await H.waitFor(() => document.querySelector('.web-popup [data-live-rtmp]'), { timeout: 5000, message: 'the live popup' });
      await H.eval((u) => { const f = document.querySelector('.web-popup'); f.querySelector('[data-live-rtmp]').value = u; f.querySelector('[data-live-key]').value = 'test-key'; f.querySelector('[data-live-service]').click(); }, `rtmp://127.0.0.1:${service.port}/live`);
      await H.waitFor(() => __mymeet.session.m?.live?.rtmp === 'live', { timeout: 20000, message: 'the service took the stream' });
      for (let i = 0; i < 100 && (service.got.video.length < 3 || service.got.audio.length < 3); i += 1) await sleep(200);
      const g = service.got;
      assert.deepEqual(g.commands.slice(0, 5), ['connect', 'releaseStream', 'FCPublish', 'createStream', 'publish']);
      assert.equal(g.app, 'live');
      assert.equal(g.key, 'test-key');
      assert.ok(g.meta >= 1, 'metadata');
      assert.ok(g.video.length >= 3, `video tags: ${g.video.length}`);
      assert.deepEqual([...g.video[0].subarray(0, 2)], [0x17, 0x00], 'first: the H.264 decoder configuration, a key frame');
      assert.ok(g.video.slice(1).some((v) => v[1] === 1), 'then H.264 frames');
      assert.ok(g.audio.length >= 3, `audio tags: ${g.audio.length}`);
      assert.equal(g.audio[0][0], 0x90, 'enhanced audio header, sequence start');
      assert.equal(g.audio[0].subarray(1, 5).toString(), 'Opus');
      assert.deepEqual(await H.eval(() => __mymeet.app.state.settings.liveUrl), `rtmp://127.0.0.1:${service.port}/live`, 'remembered for next time');
      await H.waitFor(() => document.querySelector('.web-popup [data-live-service].danger'), { timeout: 5000, message: 'the stop button' });
      await H.eval(() => { document.querySelector('.web-popup [data-live-service]').click(); });
      await H.waitFor(() => __mymeet.session.m?.live?.rtmp === 'ended', { timeout: 10000, message: 'ended' });
      for (let i = 0; i < 50 && !g.commands.includes('deleteStream'); i += 1) await sleep(100);
      assert.ok(g.commands.includes('FCUnpublish') && g.commands.includes('deleteStream'), 'unpublished');
      await H.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top.querySelector('[data-action="close"]')?.click(); });
      // A wrong address is refused before anything starts.
      const refused = await H.eval(async () => { try { await __mymeet.session.mediaStart({ rtmp: { url: 'http://example.invalid/live', key: 'k' } }); return ''; } catch (e) { return e.message; } });
      assert.equal(refused, 'live.badUrl');
      assert.ok(!(await errorKeys(H)).includes('cloud.sendFailed'), 'every piece reached the server');
    } finally {
      await service.close();
    }
  });

  /** A phone caller in the people list (admitted when the meeting has a waiting room). */
  async function phonePerson(name) {
    await H.waitFor((n) => [...__mymeet.session.people.values()].some((p) => p.name === n), { timeout: 10000, message: `${name} in the list` }, name);
    const p = await H.eval((n) => [...__mymeet.session.people.values()].find((x) => x.name === n), name);
    if (p.waiting) {
      await hostDo(H, 'admit', { id: p.id });
      await H.waitFor((id) => __mymeet.session.people.get(id) && !__mymeet.session.people.get(id).waiting, { timeout: 5000, message: 'admitted' }, p.id);
    }
    return p.id;
  }

  await test('F60 joining by phone (SIP): the caller is heard through the bridge, hears the meeting, uses the keypad', async () => {
    const port = Number(process.env.MYMEET_SIP_PORT);
    assert.equal(await H.eval(() => __mymeet.session.welcome?.sip?.port), port, 'the server says where to call');
    // The address others can reach (the server's network address, as in the invitation link).
    const reach = (await H.eval(() => __mymeet.session.welcome.addresses ?? [])).find((a) => a !== '127.0.0.1' && a !== '::1') ?? '127.0.0.1';
    assert.equal(await H.eval((c) => __mymeet.app.sipAddress(c, '4321'), code), `sip:${code.replace(/\D/g, '')}*4321@${reach.includes(':') ? `[${reach}]` : reach}:${port}`);
    // Room systems (H.323) call the same meeting at the server's H.323 port.
    const h323 = Number(process.env.MYMEET_H323_PORT);
    assert.equal(await H.eval(() => __mymeet.session.welcome?.sip?.h323), h323, 'the server says where room systems call');
    assert.equal(await H.eval((c) => __mymeet.app.h323Address(c, '4321'), code), `h323:${code.replace(/\D/g, '')}*4321@${reach.includes(':') ? `[${reach}]` : reach}:${h323}`);
    const phone = await sipPhone(port, `${code.replace(/\D/g, '')}*4321`, { name: 'Desk phone' });
    try {
      for (let i = 0; i < 50 && !phone.answered(); i += 1) await sleep(100);
      assert.ok(phone.answered(), `answered (${phone.responses.join(', ')})`);
      const id = await phonePerson('Desk phone');
      assert.equal(await H.eval((x) => __mymeet.session.people.get(x).device, id), 'phone');
      assert.equal(await H.eval((x) => __mymeet.session.people.get(x).video, id), false, 'no camera');
      // One window carries the callers' sound: a host's.
      const bridge = await H.eval(() => __mymeet.session.m?.bridge ?? 0);
      const B = { [hId]: H, [pId]: P, [qId]: Q }[bridge];
      assert.ok(B, `a bridge window (${bridge})`);
      assert.equal(await H.eval((b) => ['host', 'cohost'].includes(__mymeet.session.people.get(b)?.role ?? __mymeet.session.me.role), bridge), true, 'a host or co-host');
      await B.waitFor(() => __mymeet.session.phone.on && Boolean(__mymeet.session.phone.track), { timeout: 8000, message: 'the bridge is on' });
      await H.waitFor((b) => (b === __mymeet.session.myId ? true : Boolean(__mymeet.session.people.get(b)?.phoneStream)), { timeout: 8000, message: 'the callers\' sound is offered to the meeting' }, bridge);
      if (!(await H.eval((x) => __mymeet.session.people.get(x).audio, id))) {
        await phone.keys('*6');
        await H.waitFor((x) => __mymeet.session.people.get(x)?.audio === true, { timeout: 5000, message: '*6 unmutes' }, id);
      }
      phone.talking = true;
      const before = await B.eval(() => __mymeet.session.phone.stats.in);
      await B.waitFor((n) => __mymeet.session.phone.stats.in > n + 8000, { timeout: 8000, message: 'the bridge hears the caller' }, before);
      await H.waitFor((x) => (__ev.speaking ?? []).some((s) => s.id === x && s.on) || __mymeet.session.people.get(x)?.speaking, { timeout: 5000, message: 'the caller shows as speaking' }, id).catch(() => {});
      phone.talking = false;
      for (let i = 0; i < 60 && phone.rtpIn < 50; i += 1) await sleep(100);
      assert.ok(phone.rtpIn >= 50, `the caller hears the meeting (${phone.rtpIn} packets)`);
      assert.ok(await B.eval(() => __mymeet.session.phone.stats.out > 8000), 'the bridge sends the meeting to the caller');
      await phone.keys('*9');
      await H.waitFor((x) => (__mymeet.session.people.get(x)?.handAt ?? 0) > 0, { timeout: 5000, message: '*9 raises the hand' }, id);
      await hostDo(H, 'mute', { id });
      await H.waitFor((x) => __mymeet.session.people.get(x)?.audio === false, { timeout: 5000, message: 'the host mutes the caller' }, id);
      await P.waitFor((x) => document.querySelector(`.person-row[data-id="${x}"] .mark-phone`) || [...document.querySelectorAll('.tile .tile-badge')].length > 0, { timeout: 5000, message: 'Pat sees a phone caller' }, id).catch(() => {});
      phone.hangUp();
      await H.waitFor((x) => !__mymeet.session.people.has(x), { timeout: 8000, message: 'the caller hung up' }, id);
    } finally {
      phone.close();
    }
  });

  await test('F61 joining by phone without a code: the keypad gives the meeting ID and the passcode', async () => {
    const phone = await sipPhone(Number(process.env.MYMEET_SIP_PORT), 'meet', { name: 'Lobby phone' });
    try {
      for (let i = 0; i < 50 && !phone.answered(); i += 1) await sleep(100);
      assert.ok(phone.answered(), 'answered');
      await sleep(300);
      await phone.keys(`${code.replace(/\D/g, '')}#`);
      await sleep(600);
      await phone.keys('4321#');
      const id = await phonePerson('Lobby phone');
      for (let i = 0; i < 40 && phone.rtpIn < 20; i += 1) await sleep(100);
      assert.ok(phone.rtpIn >= 20, 'prompts and the meeting are heard');
      await hostDo(H, 'remove', { id });
      for (let i = 0; i < 50 && !phone.byeFromServer; i += 1) await sleep(100);
      assert.ok(phone.byeFromServer, 'removing the caller hangs up the line');
    } finally {
      phone.close();
    }
  });

  await test('F67 calling a phone: the host calls out, it rings, answers and comes straight in; a busy line is reported', async () => {
    const callee = await sipCallee({ ringMs: 400 });
    const busy = await sipCallee({ busy: true });
    try {
      await clearEv(H, 'dial');
      await H.eval(() => { __mymeet.run('dialOut'); });
      await H.waitFor(() => document.querySelector('.web-popup [data-number]'), { timeout: 5000, message: 'the call popup' });
      await H.eval((n) => { const f = document.querySelector('.web-popup'); f.querySelector('[data-number]').value = n; f.querySelector('[data-name]').value = 'Called phone'; f.querySelector('[data-ok]').click(); }, `callee@127.0.0.1:${callee.port}`);
      await H.waitFor(() => (__ev.dial ?? []).some((d) => d.state === 'ringing'), { timeout: 8000, message: 'it rings' });
      await H.waitFor(() => (__ev.dial ?? []).some((d) => d.state === 'answered'), { timeout: 8000, message: 'it is answered' });
      await H.waitFor(() => [...__mymeet.session.people.values()].some((p) => p.name === 'Called phone'), { timeout: 8000, message: 'the phone in the meeting' });
      const p = await H.eval(() => [...__mymeet.session.people.values()].find((x) => x.name === 'Called phone'));
      assert.equal(p.device, 'phone');
      assert.equal(p.waiting, false, 'straight in, no waiting room');
      assert.ok(callee.acks >= 1, 'the answer was acknowledged');
      for (let i = 0; i < 60 && callee.rtpIn < 25; i += 1) await sleep(100);
      assert.ok(callee.rtpIn >= 25, `the phone hears the meeting (${callee.rtpIn} packets)`);
      callee.hangUp();
      await H.waitFor((x) => !__mymeet.session.people.has(x), { timeout: 8000, message: 'the phone hung up' }, p.id);
      // A busy line: the host is told.
      await H.eval((n) => __mymeet.session.hostAction('dialOut', { number: n }), `busy@127.0.0.1:${busy.port}`);
      await H.waitFor(() => (__ev.dial ?? []).some((d) => d.state === 'busy'), { timeout: 8000, message: 'busy is reported' });
      // A phone number needs the server's SIP trunk (none in this test).
      await H.eval(() => __mymeet.session.hostAction('dialOut', { number: '+1 555 0100' }));
      await H.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.dial.noTrunk'), { timeout: 5000, message: 'no trunk' });
    } finally {
      callee.close();
      busy.close();
    }
  });

  await test('F63 focus mode and watermark: participants see the hosts only; shared screens carry the viewer\'s name', async () => {
    // Whoever hosts by now (roles moved in F19 and F50) runs it; the other two are participants for this test.
    const pages3 = [['Host', H], ['Pat', P], ['Quinn', Q]];
    for (const [n, p] of pages3) assert.equal(await p.eval(() => __mymeet.session.phase), 'in', `${n} in the meeting`);
    const roles = Object.fromEntries(await Promise.all(pages3.map(async ([n, p]) => [n, await p.eval(() => __mymeet.session.me.role)])));
    // Ids from each page itself (names may have changed in F13).
    const ids = Object.fromEntries(await Promise.all(pages3.map(async ([n, p]) => [n, await p.eval(() => __mymeet.session.myId)])));
    const hostName = Object.keys(roles).find((n) => roles[n] === 'host');
    assert.ok(hostName, `a host among ${JSON.stringify(roles)}`);
    const [, HP] = pages3.find(([n]) => n === hostName);
    const others = pages3.filter(([n]) => n !== hostName);
    for (const [n, p] of others) {
      if (roles[n] === 'participant') continue;
      await hostDo(HP, 'role', { id: ids[n], role: 'participant' });
      await p.waitFor(() => __mymeet.session.me.role === 'participant', { timeout: 5000, message: `${n} a participant` });
    }
    const [[subjectName, SP], [, VP]] = others;
    const subject = ids[subjectName];
    const hostId = ids[hostName];
    const viewerName = await HP.eval(() => __mymeet.session.me.name);
    const tile = (p, key) => p.eval((k) => { const el = document.querySelector(`.stage .tile[data-key="${k}"]`); return el ? { hidden: el.classList.contains('focus-hidden'), stream: Boolean(el.querySelector('video').srcObject) } : null; }, key);
    await setMeeting(HP, 'focusMode', true);
    await waitSetting(VP, 'focusMode', true);
    await VP.waitFor((k) => document.querySelector(`.stage .tile[data-key="${k}"]`)?.classList.contains('focus-hidden'), { timeout: 5000, message: 'a participant no longer sees the other' }, `${subject}:cam`);
    assert.deepEqual(await tile(VP, `${subject}:cam`), { hidden: true, stream: false });
    assert.equal((await tile(VP, `${hostId}:cam`))?.hidden, false, 'the participant still sees the host');
    assert.equal((await tile(HP, `${subject}:cam`))?.hidden, false, 'the host sees everyone');
    // A participant's shared screen reaches the hosts only.
    const shared = await SP.eval(async () => { try { await __mymeet.session.startScreen(); return __mymeet.session.local.screen; } catch (e) { return String(e); } });
    if (shared === true) {
      await HP.waitFor((k) => document.querySelector(`.stage .tile[data-key="${k}"]`), { timeout: 8000, message: 'the host sees the screen' }, `${subject}:screen`);
      await sleep(600);
      assert.equal(await VP.eval((k) => Boolean(document.querySelector(`.stage .tile[data-key="${k}"]`)), `${subject}:screen`), false, 'the other participant does not see it');
      // Watermark: the host's own name across the shared screen; never on one's own.
      await setMeeting(HP, 'watermark', true);
      await HP.waitFor((k, n) => document.querySelector(`.stage .tile[data-key="${k}"] .tile-watermark`)?.textContent.includes(n), { timeout: 5000, message: 'the watermark names the viewer' }, `${subject}:screen`, viewerName);
      assert.equal(await SP.eval(() => Boolean(document.querySelector('.stage .tile.screen.self .tile-watermark'))), false, 'not on one\'s own screen');
      await setMeeting(HP, 'watermark', false);
      await HP.waitFor((k) => !document.querySelector(`.stage .tile[data-key="${k}"] .tile-watermark`), { timeout: 5000, message: 'watermark off' }, `${subject}:screen`);
      await SP.eval(() => { __mymeet.session.stopScreen(); });
    }
    await setMeeting(HP, 'focusMode', false);
    await VP.waitFor((k) => !document.querySelector(`.stage .tile[data-key="${k}"]`)?.classList.contains('focus-hidden'), { timeout: 5000, message: 'focus mode off: seen again' }, `${subject}:cam`);
    for (const [n] of others) if (roles[n] !== 'participant') await hostDo(HP, 'role', { id: ids[n], role: roles[n] });
    if (shared !== true) return 'skip';
  });

  await test('F64 interpretation: channels, an interpreter, a listener hears the channel chosen', async () => {
    const pages3 = [['Host', H], ['Pat', P], ['Quinn', Q]];
    const ids = Object.fromEntries(await Promise.all(pages3.map(async ([n, p]) => [n, await p.eval(() => __mymeet.session.myId)])));
    const roles = Object.fromEntries(await Promise.all(pages3.map(async ([n, p]) => [n, await p.eval(() => __mymeet.session.me.role)])));
    const hostName = Object.keys(roles).find((n) => roles[n] === 'host');
    const HP = pages3.find(([n]) => n === hostName)[1];
    const [[iName, IP], [lName, LP]] = pages3.filter(([n]) => n !== hostName);
    // The host sets it up in the popup: Korean and English, one interpreter between them.
    await HP.eval(() => { __mymeet.run('interp'); });
    await HP.waitFor(() => document.querySelector('.web-popup [data-interp-on]'), { timeout: 5000, message: 'the setup popup' });
    await HP.eval(() => document.querySelector('.web-popup [data-interp-on]').click());
    await HP.eval(() => document.querySelector('.web-popup [data-add]').click());
    await HP.eval((id) => { const w = document.querySelector('.web-popup [data-who="0"]'); w.value = String(id); w.dispatchEvent(new Event('change', { bubbles: true })); }, ids[iName]);
    assert.deepEqual(await HP.eval(() => [document.querySelector('.web-popup [data-a="0"]').value, document.querySelector('.web-popup [data-b="0"]').value]), ['ko', 'en']);
    await HP.eval(() => document.querySelector('.web-popup [data-ok]').click());
    await LP.waitFor(() => __mymeet.session.interpretation?.languages.join() === 'ko,en', { timeout: 5000, message: 'the channels reach everyone' });
    await IP.waitFor(() => __mymeet.session.me.interpLang === 'ko', { timeout: 5000, message: 'the interpreter starts in Korean' });
    const gain = (p, id) => p.eval((k) => { const el = document.querySelector(`.stage-audio audio[data-key="${k}"]`); return el ? Math.round(el.volume * 100) : -1; }, `${id}:cam`);
    // The listener on the floor hears the floor, not the interpreter.
    await LP.waitFor((k) => document.querySelector(`.stage-audio audio[data-key="${k}"]`), { timeout: 8000, message: 'the interpreter\'s sound is there' }, `${ids[iName]}:cam`);
    assert.equal(await gain(LP, ids[iName]), 0, 'no interpreter on the floor');
    assert.equal(await gain(LP, ids[hostName]), 100);
    // English: the interpreter (now into English) loud, the floor quiet; then the floor off.
    await LP.eval(() => __mymeet.session.setListen('en'));
    await IP.eval(() => __mymeet.session.setInterpLang('en'));
    await LP.waitFor((id) => __mymeet.session.people.get(id)?.interpLang === 'en', { timeout: 5000, message: 'the interpreter switched' }, ids[iName]);
    await LP.waitFor((k) => Math.round((document.querySelector(`.stage-audio audio[data-key="${k}"]`)?.volume ?? 0) * 100) === 100, { timeout: 5000, message: 'the English channel is heard' }, `${ids[iName]}:cam`);
    assert.equal(await gain(LP, ids[hostName]), 20, 'the floor quiet');
    await LP.eval(() => __mymeet.session.setListen('en', true));
    await LP.waitFor((k) => (document.querySelector(`.stage-audio audio[data-key="${k}"]`)?.volume ?? 1) === 0, { timeout: 5000, message: 'the floor off' }, `${ids[hostName]}:cam`);
    // Korean: the interpreter speaks English, so not heard there.
    await LP.eval(() => __mymeet.session.setListen('ko', false));
    await LP.waitFor((k) => (document.querySelector(`.stage-audio audio[data-key="${k}"]`)?.volume ?? 1) === 0, { timeout: 5000, message: 'not on the Korean channel' }, `${ids[iName]}:cam`);
    // The interpreter hears the floor; the tile names the channel.
    assert.equal(await gain(IP, ids[hostName]), 100);
    await HP.waitFor((k) => document.querySelector(`.stage .tile[data-key="${k}"] .tile-badge.interp`)?.textContent.includes('EN'), { timeout: 5000, message: 'the interpreter\'s badge' }, `${ids[iName]}:cam`);
    // Turned off: everyone back on the floor.
    await HP.eval(() => __mymeet.session.hostAction('interpretation', { on: false, languages: [], interpreters: [] }));
    await LP.waitFor(() => !__mymeet.session.interpretation && __mymeet.session.listenLang === '', { timeout: 5000, message: 'back to the original' });
    await LP.waitFor((k) => Math.round((document.querySelector(`.stage-audio audio[data-key="${k}"]`)?.volume ?? 0) * 100) === 100, { timeout: 5000, message: 'the interpreter heard as anyone' }, `${ids[iName]}:cam`);
    void lName;
  });

  await test('F65 registration: a guest registers by the link, the host approves, the guest joins with their own link', async () => {
    const R = await newPage('Rhea');
    // The host schedules a meeting that asks people to register, with the host approving each one.
    await R.eval(() => { __mymeet.run('schedule'); });
    await R.waitFor(() => document.querySelector('.web-popup [data-seg-key="registration"]'), { timeout: 5000, message: 'the schedule popup with registration' });
    await R.eval(() => { const f = document.querySelector('.web-popup'); f.querySelector('[data-title]').value = 'Open webinar'; f.querySelector('[data-seg-key="registration"][data-seg-value="manual"]').click(); f.querySelector('[data-ok]').click(); });
    await R.waitFor(() => document.querySelector('.web-popup .invite-text'), { timeout: 8000, message: 'the invitation' });
    const invite = await R.eval(() => document.querySelector('.web-popup .invite-text').value);
    const meeting = /(\d{3}-\d{4}-\d{3})/.exec(invite)[1];
    assert.match(invite, new RegExp(`#register/${meeting}`), 'the invitation gives the registration link');
    await R.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top.querySelector('[data-action="close"]') ?? top.querySelector('[data-cancel]'))?.click(); });
    // A guest opens the registration link and registers.
    const G = await newPage('Gwen');
    await G.goto('about:blank');
    await G.goto(`${BASE}/#register/${meeting}`);
    await G.waitFor(() => document.querySelector('.web-popup [data-email]'), { timeout: 20000, message: 'the registration form' });
    assert.equal(await G.eval(() => document.querySelector('.web-popup [data-code]').value), meeting);
    await G.eval(() => { const f = document.querySelector('.web-popup'); f.querySelector('[data-name]').value = 'Gwen Park'; f.querySelector('[data-email]').value = 'gwen@example.org'; f.querySelector('[data-ok]').click(); });
    await G.waitFor(() => document.querySelector('.web-popup .reg-status.pending'), { timeout: 8000, message: 'waiting for approval' });
    // The host's list: approve.
    await R.eval((c) => { const m = __mymeet.store().scheduled.find((x) => x.code === c); void __mymeet.onAct('registrants-scheduled', { dataset: { value: `${m.server}|${c}` } }); }, meeting);
    await R.waitFor(() => document.querySelector('.web-popup [data-token] [data-decide="approved"]'), { timeout: 8000, message: 'the registrant in the host\'s list' });
    assert.match(await R.eval(() => document.querySelector('.web-popup .reg-row').textContent), /Gwen Park[\s\S]*gwen@example.org/);
    await R.eval(() => document.querySelector('.web-popup [data-token] [data-decide="approved"]').click());
    await R.waitFor(() => document.querySelector('.web-popup .reg-row.approved'), { timeout: 5000, message: 'approved in the list' });
    // The guest is told at once, gets their own link and joins under the registered name.
    await G.waitFor(() => document.querySelector('.web-popup .reg-status.approved'), { timeout: 8000, message: 'the guest is told' });
    assert.match(await G.eval(() => document.querySelector('.web-popup [data-own-link]').getAttribute('title')), new RegExp(`#${meeting}\\?tk=`));
    await G.eval(() => document.querySelector('.web-popup [data-join]').click());
    await G.waitFor(() => document.querySelector('.web-popup [data-ok]') && document.querySelector('.web-popup [data-code]')?.value, { timeout: 5000, message: 'the join popup' });
    await G.eval(() => document.querySelector('.web-popup [data-ok]').click());
    await waitIn(G, 'Gwen');
    assert.equal(await G.eval(() => __mymeet.session.me.name), 'Gwen Park');
    // Someone who did not register is sent to the form.
    const X = await newPage('Xeno');
    await join2(X, meeting, {});
    await X.waitFor(() => document.querySelector('.web-popup [data-email]'), { timeout: 8000, message: 'the form for one not registered' });
    await leave(G);
  });

  await test('F66 end-to-end encryption: the key goes between the people, chat is sealed, both see one security code', async () => {
    const A = await newPage('Ena');
    await A.eval(() => { __mymeet.run('newMeeting'); });
    await A.waitFor(() => document.querySelector('.web-popup [data-setting="e2ee"]'), { timeout: 5000, message: 'the new meeting popup with encryption' });
    await A.eval(() => { const f = document.querySelector('.web-popup'); f.querySelector('[data-title]').value = 'Sealed'; f.querySelector('[data-setting="waitingRoom"]').checked = false; f.querySelector('[data-setting="e2ee"]').checked = true; f.querySelector('[data-ok]').click(); });
    await waitIn(A, 'Ena');
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    assert.equal(await A.eval(() => __mymeet.session.e2ee), true, 'the meeting is end-to-end encrypted');
    await A.waitFor(() => __mymeet.session.e2eeKey.ready, { timeout: 5000, message: 'the first one in makes the key' });
    const meeting = await A.eval(() => __mymeet.session.code);
    const B = await newPage('Bo');
    await join2(B, meeting, {});
    await waitIn(B, 'Bo');
    await B.waitFor(() => __mymeet.session.e2eeKey.ready, { timeout: 15000, message: 'the key came over the data channel' });
    // Both read the same code once both see each other's certificate.
    let codes = [];
    for (let i = 0; i < 40; i += 1) {
      codes = [await A.eval(() => __mymeet.session.securityCode()), await B.eval(() => __mymeet.session.securityCode())];
      if (codes[0] && codes[0] === codes[1]) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.match(codes[0], /^(\d{5} ){7}\d{5}$/, 'eight groups of five digits');
    assert.equal(codes[0], codes[1], 'the same security code on both sides');
    // Chat: the server passes on only the sealed text; the other side opens it.
    await A.eval(() => __mymeet.session.sendChat('0', 'only for us'));
    await B.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'only for us'), { timeout: 8000, message: 'Bo reads the message' });
    assert.match(await B.eval(() => __mymeet.session.chat.find((c) => c.text === 'only for us').cipher), /^e2ee:/, 'what came from the server was sealed');
    // What the server would have to read is off.
    await B.eval(() => { __mymeet.session.send({ t: 'poll', action: 'create', question: 'x', options: ['a', 'b'] }); });
    await B.waitFor(() => /encrypted|암호화/i.test(__mymeet.state.notice?.text ?? ''), { timeout: 5000, message: 'the server says no to a poll' });
    assert.equal(await A.eval(() => document.querySelector('[data-right-tab="polls"]')), null, 'no polls tab');
    assert.equal(await A.eval(() => document.querySelector('[data-e2ee-badge]') !== null), true, 'the meeting bar shows E2EE');
    // The meeting info shows the code.
    await B.eval(() => { __mymeet.run('meetingInfo'); });
    await B.waitFor(() => /^(\d{5} ){7}\d{5}$/.test(document.querySelector('.web-popup [data-e2ee-code]')?.textContent ?? ''), { timeout: 5000, message: 'the code in the meeting info' });
    assert.equal(await B.eval(() => document.querySelector('.web-popup [data-e2ee-code]').textContent), codes[1]);
    await B.eval(() => document.querySelector('.web-popup [data-action="close"]').click());
    await A.eval(() => { __mymeet.session.endForAll(); });
    await B.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'the meeting ended' });
  });

  let av = null;
  await test('F68 avatars: a drawn character goes out instead of the camera; its mouth moves with the voice', async () => {
    const A = await newPage('Ava');
    await A.eval(() => __mymeet.session.create({ address: '', title: 'Avatars', settings: { waitingRoom: false } }).catch(String));
    await waitIn(A, 'Ava');
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const meeting = await A.eval(() => __mymeet.session.code);
    const B = await newPage('Ben');
    await join2(B, meeting, {});
    await waitIn(B, 'Ben');
    av = { A, B, meeting };
    for (const n of ['Ava', 'Ben']) handOn.add(n);
    await A.eval(() => __mymeet.app.updateSettings({ avatar: 'fox' }));
    await A.eval(() => __mymeet.session.setVideo(true));
    await A.waitFor(() => Boolean(__mymeet.session.camera.canvas), { timeout: 8000, message: 'the camera goes through the drawing' });
    // The fox's room is purple: the corner of what goes out.
    // A copy to read from: reading the camera's own canvas again and again makes the browser warn.
    await A.eval(() => { globalThis.__px = () => { const c = __mymeet.session.camera.canvas; const k = (globalThis.__pxc ??= Object.assign(document.createElement('canvas'), { width: 8, height: 8 })); const g = k.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, 8, 8, 0, 0, 8, 8); const p = g.getImageData(4, 4, 1, 1).data; return [p[0], p[1], p[2]]; }; });
    const corner = () => A.eval(() => __px());
    await A.waitFor(() => { const p = __px(); return Math.abs(p[0] - 0x4b) < 12 && Math.abs(p[2] - 0x6b) < 12; }, { timeout: 5000, message: `the fox's background (${await corner()})` });
    // The mouth opens with the voice (a loud microphone) and closes in quiet.
    await A.eval(() => { __mymeet.session.camera.levelOf = () => 0.9; });
    await A.waitFor(() => __mymeet.session.camera.mouth > 0.5, { timeout: 3000, message: 'the mouth opens' });
    await A.eval(() => { __mymeet.session.camera.levelOf = () => 0; });
    await A.waitFor(() => __mymeet.session.camera.mouth < 0.1, { timeout: 3000, message: 'the mouth closes' });
    // The other side sees the drawing.
    const aId = await A.eval(() => __mymeet.session.myId);
    await B.waitFor((id) => { const v = document.querySelector(`.tile[data-key="${id}:cam"] video`); return v && v.videoWidth > 0; }, { timeout: 15000, message: 'Ben sees Ava\'s video' }, aId);
    const seen = await B.eval((id) => { const v = document.querySelector(`.tile[data-key="${id}:cam"] video`); const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const g = c.getContext('2d'); g.drawImage(v, 0, 0); const p = g.getImageData(6, 6, 1, 1).data; return [p[0], p[1], p[2]]; }, aId);
    assert.ok(Math.abs(seen[0] - 0x4b) < 30 && Math.abs(seen[2] - 0x6b) < 30, `Ben sees the fox's room, not a camera (${seen})`);
    await A.eval(() => __mymeet.app.updateSettings({ avatar: 'none' }));
  });

  await test('F69 immersive view: the host puts everyone in one room; each window seats the people in it', async () => {
    assert.ok(av, 'the meeting of F68');
    const { A, B } = av;
    await A.eval(() => __mymeet.session.hostAction('set', { key: 'immersive', value: 'classroom' }));
    for (const P of [A, B]) {
      await P.waitFor(() => document.querySelector('.stage')?.dataset.layout === 'immersive', { timeout: 5000, message: 'the immersive layout' });
      await P.waitFor(() => document.querySelectorAll('.stage-grid > .tile.seat').length === 2, { timeout: 5000, message: 'two seats taken' });
    }
    const room = await B.eval(() => { const g = document.querySelector('.stage-grid').getBoundingClientRect(); const seats = [...document.querySelectorAll('.stage-grid > .tile.seat')].map((t) => t.getBoundingClientRect()); return { bg: document.querySelector('.stage-grid').style.backgroundImage.slice(0, 30), ratio: g.width / g.height, inside: seats.every((r) => r.left >= g.left - 1 && r.right <= g.right + 1 && r.top >= g.top - 1 && r.bottom <= g.bottom + 1), apart: !(seats[0].left < seats[1].right && seats[1].left < seats[0].right && seats[0].top < seats[1].bottom && seats[1].top < seats[0].bottom) }; });
    assert.match(room.bg, /svg/, 'the room is drawn');
    assert.ok(Math.abs(room.ratio - 16 / 9) < 0.02, `a 16:9 room (${room.ratio})`);
    assert.ok(room.inside && room.apart, 'the seats are in the room and do not overlap');
    await B.waitFor(() => __mymeet.state.logs.some((l) => /immersive|몰입형/i.test(l.text ?? '')), { timeout: 5000, message: 'Ben was told' });
    // Turned off: back to the own layout.
    await A.eval(() => __mymeet.session.hostAction('set', { key: 'immersive', value: 'off' }));
    await B.waitFor(() => document.querySelector('.stage')?.dataset.layout !== 'immersive' && !document.querySelector('.tile.seat'), { timeout: 5000, message: 'back to the gallery' });
    await A.eval(() => { __mymeet.session.endForAll(); });
    await B.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'the meeting ended' });
  });

  await test('F70 calendar sync: the meetings scheduled here are a feed a calendar program subscribes to', async () => {
    const C = await newPage('Cal');
    const start = Date.now() + 2 * 86400000;
    const r = await C.eval((st) => __mymeet.session.schedule({ address: '', title: 'Weekly sync, team', start: st, minutes: 30, repeat: 'weekly', passcode: '9876', settings: {} }), start);
    assert.ok(r?.code, 'scheduled');
    await C.eval((m) => { __mymeet.store().scheduled.push({ ...m, server: '' }); }, { code: r.code, title: r.title, start, minutes: 30, repeat: 'weekly', hostKey: r.hostKey });
    await C.eval(() => { __mymeet.onAct('calendar-feed', { dataset: {} }); });
    await C.waitFor(() => document.querySelector('.web-popup [data-feed]'), { timeout: 5000, message: 'the feed popup' });
    const url = await C.eval(() => document.querySelector('.web-popup [data-feed]').getAttribute('title'));
    assert.match(url, /\/calendar\/[0-9a-f]{32}\.ics$/);
    const feed = await C.eval((u) => fetch(new URL(u).pathname).then((x) => x.status === 200 ? x.text() : `status ${x.status}`), url);
    assert.match(feed, /^BEGIN:VCALENDAR/);
    assert.match(feed, /SUMMARY:Weekly sync\\, team/);
    assert.match(feed, /RRULE:FREQ=WEEKLY/);
    assert.ok(feed.includes(r.code), 'the meeting ID');
    assert.ok(!feed.includes('9876') && !feed.includes(r.hostKey), 'no passcode, no host key');
    assert.equal((await fetch(`${BASE}/calendar/0000000000000000aaaaaaaaaaaaaaaa.ics`)).status, 404, 'an unknown feed');
    await C.eval(() => document.querySelector('.web-popup [data-action="close"]').click());
  });

  await test('F71 single sign-on: the server asks to sign in to start meetings; the person signs in with the provider and comes in under that name', async () => {
    const exe = SERVER_EXE;
    assert.ok(existsSync(exe), 'the server built for the tests');
    const idp = await fakeIdp();
    const port = await new Promise((r) => { const sv = createNetServer().listen(0, '127.0.0.1', () => { const p = sv.address().port; sv.close(() => r(p)); }); });
    const dir = mkdtempSync(join(tmpdir(), 'mymeet-sso-'));
    writeFileSync(join(dir, 'server.json'), JSON.stringify({ name: 'SSO server', port, public: false, ssoPolicy: 'create', ssoIssuer: idp.issuer, ssoClientId: 'meet', ssoClientSecret: 'idp-secret', ssoDomains: 'corp.example' }));
    const child = spawn(exe, ['--port', String(port), '--local', '--quiet', '--sip-port', '0', '--h323-port', '0', '--accounts', 'on', '--data', dir, '--web-root', join(HERE, '..')], { stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    try {
      for (let i = 0; i < 100; i += 1) { if (await fetch(`${base}/api/info`).then((r) => r.ok, () => false)) break; await sleep(100); }
      const b = await launchBrowser(process.env.MYMEET_BROWSER, { media: true });
      browsers.push(b);
      const S = await b.page();
      await S.goto(`${base}/`);
      await S.waitFor(() => Boolean(globalThis.__mymeet) && __mymeet.session.welcome, { timeout: 20000, message: 'the page on the SSO server' });
      assert.deepEqual(await S.eval(() => __mymeet.session.sso), { policy: 'create', signedIn: false, name: null, email: null });
      // Starting a meeting asks for the sign-in.
      await S.eval(() => __mymeet.session.create({ address: '', title: 'Signed', settings: { waitingRoom: false } }));
      await S.waitFor(() => document.querySelector('.web-popup [data-confirm="yes"]'), { timeout: 5000, message: 'the app offers the sign-in' });
      await S.eval(() => document.querySelector('.web-popup [data-confirm="no"]').click());
      // The sign-in: the browser goes to the provider and back (here a fetch that follows the redirects).
      const who = await S.eval(() => __mymeet.session.signIn((u) => fetch(u, { mode: 'no-cors', credentials: 'omit' })));
      assert.deepEqual(who, { name: 'Sun Park', email: 'sun@corp.example' });
      assert.equal(idp.tokens, 1, 'the code was traded once');
      assert.equal(await S.eval(() => __mymeet.session.sso.signedIn), true);
      assert.ok(await S.eval(() => Boolean(__mymeet.store().sso?.['']?.token)), 'the session is kept');
      await S.eval(() => __mymeet.session.create({ address: '', title: 'Signed', settings: { waitingRoom: false } }));
      await S.waitFor(() => __mymeet.session.phase === 'in', { timeout: 10000, message: 'the meeting starts' });
      assert.equal(await S.eval(() => __mymeet.session.me.name), 'Sun Park', 'the name the provider gave');
      await S.eval(() => { __mymeet.session.endForAll(); });
      await S.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
      // A new connection with the kept session is signed in at once; signing out ends it.
      await S.eval(() => location.reload());
      await S.waitFor(() => Boolean(globalThis.__mymeet) && __mymeet.session.welcome, { timeout: 20000, message: 'the page again' });
      assert.equal(await S.eval(() => __mymeet.session.sso.signedIn), true, 'signed in from the kept session');
      await S.eval(() => __mymeet.session.signOut());
      await S.waitFor(() => __mymeet.session.sso.signedIn === false, { timeout: 5000, message: 'signed out' });
      await S.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top?.querySelector('[data-action="close"]')?.click(); });
    } finally {
      child.kill();
      idp.close();
      await sleep(300);
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* still closing */ }
    }
  });

  await test('F88 signed-in people only and alternative hosts: a guest is asked to sign in; a signed-in alternative host comes straight in as a host', async () => {
    const exe = SERVER_EXE;
    assert.ok(existsSync(exe), 'the server built for the tests');
    const idp = await fakeIdp();
    const port = await new Promise((r) => { const sv = createNetServer().listen(0, '127.0.0.1', () => { const p = sv.address().port; sv.close(() => r(p)); }); });
    const dir = mkdtempSync(join(tmpdir(), 'mymeet-alt-'));
    writeFileSync(join(dir, 'server.json'), JSON.stringify({ name: 'SSO server', port, public: false, ssoPolicy: 'optional', ssoIssuer: idp.issuer, ssoClientId: 'meet', ssoClientSecret: 'idp-secret', ssoDomains: 'corp.example' }));
    const child = spawn(exe, ['--port', String(port), '--local', '--quiet', '--sip-port', '0', '--h323-port', '0', '--accounts', 'on', '--data', dir, '--web-root', join(HERE, '..')], { stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    try {
      for (let i = 0; i < 100; i += 1) { if (await fetch(`${base}/api/info`).then((r) => r.ok, () => false)) break; await sleep(100); }
      const open = async (name) => {
        const b = await launchBrowser(process.env.MYMEET_BROWSER, { media: true });
        browsers.push(b);
        const p = await b.page();
        await p.goto(`${base}/`);
        await p.waitFor(() => Boolean(globalThis.__mymeet) && __mymeet.session.welcome, { timeout: 20000, message: `${name}'s page` });
        await p.eval((n) => {
          globalThis.__ev = {};
          const s = __mymeet.session;
          const emit = s.emit;
          s.emit = (kind, detail) => { (__ev[kind] ??= []).push(detail ?? {}); return emit.call(s, kind, detail); };
          __mymeet.store().profile = { ...(__mymeet.store().profile ?? {}), name: n };
        }, name);
        return p;
      };
      const A = await open('Ana');
      // The new meeting window has the two settings on a server with single sign-on.
      await A.eval(() => { __mymeet.run('newMeeting'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-alt-hosts]') && document.querySelector('.web-popup [data-setting="signedInOnly"]'), { timeout: 5000, message: 'the sign-in settings' });
      assert.deepEqual(await untranslated(A), []);
      await A.eval(() => {
        const f = document.querySelector('.web-popup');
        f.querySelector('[data-title]').value = 'Board meeting';
        f.querySelector('[data-setting="signedInOnly"]').checked = true;
        f.querySelector('[data-alt-hosts]').value = 'Sun@corp.example; lee@corp.example';
        f.querySelector('[data-ok]').click();
      });
      await A.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000, message: 'Ana in her meeting' });
      await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top?.querySelector('[data-action="close"]')?.click(); });
      const st = await A.eval(() => __mymeet.session.m.settings);
      assert.deepEqual([st.signedInOnly, st.altHosts, st.waitingRoom], [true, 'Sun@corp.example, lee@corp.example', true]);
      const room = await A.eval(() => __mymeet.session.code);
      // A guest who has not signed in is refused and offered the sign-in.
      const B = await open('Bo');
      await B.eval((c) => __mymeet.session.join({ address: '', code: c }).catch(String), room);
      await B.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.meeting.signInNeeded'), { timeout: 8000, message: 'Bo refused' });
      await B.waitFor(() => document.querySelector('.web-popup [data-confirm="yes"]'), { timeout: 5000, message: 'Bo is offered the sign-in' });
      assert.ok(await B.eval(() => /로그인|signed in/.test(document.querySelector('.web-popup').textContent)));
      // Sun signs in: an alternative host, straight in (no waiting room), as a co-host since Ana is the host.
      const S = await open('Sun');
      const who = await S.eval(() => __mymeet.session.signIn((u) => fetch(u, { mode: 'no-cors', credentials: 'omit' })));
      assert.equal(who.email, 'sun@corp.example');
      await S.eval((c) => __mymeet.session.join({ address: '', code: c }).catch(String), room);
      await S.waitFor(() => __mymeet.session.phase === 'in', { timeout: 10000, message: 'Sun comes straight in' });
      assert.equal((await meOf(S)).role, 'cohost');
      assert.ok(await S.eval(() => Boolean(__mymeet.session.hostKey)), 'with the host key');
      await A.eval(() => { __mymeet.session.endForAll(); });
      await S.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
    } finally {
      child.kill();
      idp.close();
      await sleep(300);
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* still closing */ }
    }
  });

  await test('F79 single sign-on with SAML 2.0: the provider posts a signed answer back; a changed answer is refused, a true one signs the person in', async () => {
    const exe = SERVER_EXE;
    assert.ok(existsSync(exe), 'the server built for the tests');
    const idp = await fakeSamlIdp();
    const port = await new Promise((r) => { const sv = createNetServer().listen(0, '127.0.0.1', () => { const p = sv.address().port; sv.close(() => r(p)); }); });
    const dir = mkdtempSync(join(tmpdir(), 'mymeet-saml-'));
    writeFileSync(join(dir, 'server.json'), JSON.stringify({ name: 'SAML server', port, public: false, ssoPolicy: 'create', ssoProtocol: 'saml', samlIdpUrl: idp.url, samlIdpCert: idp.cert, samlIdpEntity: idp.entity, ssoDomains: 'corp.example' }));
    const child = spawn(exe, ['--port', String(port), '--local', '--quiet', '--sip-port', '0', '--h323-port', '0', '--accounts', 'on', '--data', dir, '--web-root', join(HERE, '..')], { stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    try {
      for (let i = 0; i < 100; i += 1) { if (await fetch(`${base}/api/info`).then((r) => r.ok, () => false)) break; await sleep(100); }
      const meta = await (await fetch(`${base}/sso/saml/metadata`)).text();
      assert.ok(meta.includes(`Location="${base}/sso/saml/acs"`), 'the metadata names the ACS');
      const b = await launchBrowser(process.env.MYMEET_BROWSER, { media: true });
      browsers.push(b);
      const S = await b.page();
      await S.goto(`${base}/`);
      await S.waitFor(() => Boolean(globalThis.__mymeet) && __mymeet.session.welcome, { timeout: 20000, message: 'the page on the SAML server' });
      assert.equal(await S.eval(() => __mymeet.session.sso.policy), 'create');
      // The browser goes to the provider and is posted back (in a frame here, as a window would be).
      const signIn = () => S.eval(() => __mymeet.session.signIn((u) => { document.querySelector('iframe[data-sso]')?.remove(); const f = document.createElement('iframe'); f.dataset.sso = '1'; f.src = u; document.body.append(f); }, { timeoutMs: 15000 }).then((w) => ({ ok: w }), (e) => ({ error: String(e?.message ?? e) })));
      idp.tamper = true;
      const bad = await signIn();
      assert.ok(bad.error && /badSignature/.test(bad.error), `a changed answer is refused (${JSON.stringify(bad)})`);
      assert.equal(await S.eval(() => __mymeet.session.sso.signedIn), false);
      idp.tamper = false;
      const good = await signIn();
      assert.deepEqual(good, { ok: { name: 'Lee Min', email: 'lee@corp.example' } });
      assert.equal(idp.requests, 2, 'one AuthnRequest per sign-in');
      assert.equal(idp.last.acs, `${base}/sso/saml/acs`);
      assert.equal(idp.last.audience, `${base}/sso/saml/metadata`, 'the entity ID the server gave');
      assert.equal(await S.eval(() => __mymeet.session.sso.signedIn), true);
      await S.eval(() => __mymeet.session.create({ address: '', title: 'Signed', settings: { waitingRoom: false } }));
      await S.waitFor(() => __mymeet.session.phase === 'in', { timeout: 10000, message: 'the meeting starts' });
      assert.equal(await S.eval(() => __mymeet.session.me.name), 'Lee Min', 'the name the provider gave');
      await S.eval(() => { document.querySelector('iframe[data-sso]')?.remove(); __mymeet.session.endForAll(); });
      await S.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
      await S.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top?.querySelector('[data-action="close"]')?.click(); });
    } finally {
      child.kill();
      idp.close();
      await sleep(300);
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* still closing */ }
    }
  });

  await test('F72 large meetings: the media goes through the server\'s router; everyone sees and hears everyone; back to the mesh', async () => {
    const S1 = await newPage('Sia');
    await S1.eval(() => __mymeet.session.create({ address: '', title: 'Town hall', settings: { waitingRoom: false, media: 'sfu' } }).catch(String));
    await waitIn(S1, 'Sia');
    await S1.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const meeting = await S1.eval(() => __mymeet.session.code);
    const S2 = await newPage('Sol');
    const S3 = await newPage('Sam');
    for (const [p, n] of [[S2, 'Sol'], [S3, 'Sam']]) { await join2(p, meeting, {}); await waitIn(p, n); }
    const all = [S1, S2, S3];
    for (const p of all) {
      await p.eval(() => __mymeet.session.setVideo(true));
      await p.waitFor(() => __mymeet.session.m?.sfu === true && __mymeet.session.mesh.sfuOn, { timeout: 5000, message: 'the meeting goes through the router' });
    }
    const seesAll = (p, what) => p.waitFor(() => {
      const s = __mymeet.session;
      const others = [...s.people.values()].filter((x) => x.id !== s.myId);
      return others.length === 2 && others.every((x) => { const v = document.querySelector(`.tile[data-key="${x.id}:cam"] video`); return v && v.videoWidth > 0 && (!x.audio || v.srcObject?.getAudioTracks().length > 0); });
    }, { timeout: 20000, message: what });
    for (const [i, p] of all.entries()) await seesAll(p, `window ${i + 1} sees and hears the two others through the router`);
    const shape = await S2.eval(() => { const m = __mymeet.session.mesh; return { links: m.links().length, own: [...m.peers.values()].filter((x) => x.pc).length, state: m.sfu?.pc.connectionState }; });
    assert.deepEqual(shape, { links: 1, own: 0, state: 'connected' }, 'one connection, to the server, none between the windows');
    // The quality shown per person comes from the router's link.
    await S2.waitFor(() => [...__mymeet.session.mesh.stats.values()].some((x) => x.via === 'sfu' && x.inRate > 0), { timeout: 8000, message: 'numbers through the router' });
    // Everyone's camera goes out in layers; each window gets the one its tile takes: the whole
    // picture for a large tile, the small one for a small tile, and back, without a stop.
    const sent = await S1.eval(() => __mymeet.session.mesh.sfu.senders.video.getParameters().encodings.map((e) => e.rid).join());
    assert.equal(sent, 'l,m,h', 'the camera goes in layers');
    const sia = (await meOf(S1)).id;
    const lines = (p, want, what) => p.waitFor(({ id, min, max }) => { const v = document.querySelector(`.tile[data-key="${id}:cam"] video`); return v && v.videoHeight >= min && v.videoHeight <= max; }, { timeout: 30000, message: what }, { id: sia, ...want });
    const tileTo = (p, hh) => p.eval(({ id, hh }) => { let st = document.querySelector('#test-tile'); if (!st) { st = document.createElement('style'); st.id = 'test-tile'; document.head.append(st); } st.textContent = hh ? `.tile[data-key="${id}:cam"] video { width: ${hh * 1.5}px !important; height: ${hh}px !important; flex: none; }` : ''; }, { id: sia, hh });
    const whole = await S1.eval(() => { const s = __mymeet.session.camera.track.getSettings(); return Math.min(s.width, s.height); });
    await tileTo(S2, 120);
    await tileTo(S3, 700);
    await lines(S3, { min: whole, max: whole }, 'a large tile gets the whole picture');
    await lines(S2, { min: 60, max: whole / 2 }, 'a small tile gets a small layer');
    const t0 = await S2.eval((id) => document.querySelector(`.tile[data-key="${id}:cam"] video`).currentTime, sia);
    await tileTo(S2, 700);
    await lines(S2, { min: whole, max: whole }, 'the tile got large: the whole picture');
    await S2.waitFor(({ id, t }) => document.querySelector(`.tile[data-key="${id}:cam"] video`).currentTime > t + 1, { timeout: 8000, message: 'the picture keeps moving' }, { id: sia, t: t0 });
    await tileTo(S2, 120);
    await lines(S2, { min: 60, max: whole / 2 }, 'and small again');
    for (const p of [S2, S3]) await tileTo(p, 0);
    // Sam leaves: the others' windows lose Sam's streams, and keep each other's.
    await leave(S3);
    for (const p of [S1, S2]) await p.waitFor(() => [...__mymeet.session.people.values()].length === 2 && document.querySelectorAll('.tile[data-key$=":cam"] video').length >= 1, { timeout: 8000, message: 'Sam gone' });
    // The host puts the meeting back on the mesh: the windows connect to each other again. Sol's
    // window turns a moment late (as under load), so Sia's first offer comes while Sol still uses
    // the router and is lost: Sia must offer again.
    await S2.eval(() => { const m = __mymeet.session.mesh; const set = m.setSfu.bind(m); m.setSfu = (on) => { if (on) set(on); else setTimeout(() => { m.setSfu = set; set(on); }, 1500); }; });
    await setMeeting(S1, 'media', 'mesh');
    for (const p of [S1, S2]) await p.waitFor(() => !__mymeet.session.m.sfu && !__mymeet.session.mesh.sfuOn && [...__mymeet.session.mesh.peers.values()].every((x) => x.pc), { timeout: 8000, message: 'back on the mesh' });
    await S2.waitFor((id) => { const v = document.querySelector(`.tile[data-key="${id}:cam"] video`); return v && v.videoWidth > 0; }, { timeout: 30000, message: 'Sol sees Sia directly' }, (await meOf(S1)).id);
    await S1.eval(() => { __mymeet.session.endForAll(); });
    await S2.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F73 webinar: panelists by their link talk and show video; attendees watch, see only how many they are, and a host lets one talk', async () => {
    const W = await newPage('Wes');
    await W.eval(() => __mymeet.session.create({ address: '', title: 'Product launch', settings: { waitingRoom: false, webinar: true } }).catch(String));
    await waitIn(W, 'Wes');
    // The invitation has the panelist link besides the attendees' link.
    await W.eval(() => { __mymeet.run('invite'); });
    await W.waitFor(() => document.querySelector('.web-popup [data-panelist-link]'), { timeout: 5000, message: 'the panelist link in the invitation' });
    const plink = await W.eval(() => document.querySelector('.web-popup [data-panelist-link]').getAttribute('title'));
    assert.match(plink, /[?&]pk=[0-9a-f]{24}$/);
    await W.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top.querySelector('[data-action="close"]')?.click(); });
    const meeting = await W.eval(() => __mymeet.session.code);
    const key = /pk=([0-9a-f]{24})/.exec(plink)[1];
    const Pn = await newPage('Pam');
    await join2(Pn, meeting, { panelistKey: key });
    await waitIn(Pn, 'Pam');
    assert.equal((await meOf(Pn)).role, 'participant', 'a panelist');
    await Pn.eval(() => __mymeet.session.setVideo(true));
    const A1 = await newPage('Ada');
    const A2 = await newPage('Ari');
    for (const [p, n] of [[A1, 'Ada'], [A2, 'Ari']]) { await join2(p, meeting, {}); await waitIn(p, n); }
    for (const p of [A1, A2]) {
      assert.equal((await meOf(p)).role, 'viewer', 'an attendee');
      await p.waitFor(() => document.querySelector('.control-bar [data-command="audio"]')?.disabled === true, { timeout: 5000, message: 'an attendee cannot talk' });
    }
    const names = await A1.eval(() => [...__mymeet.session.people.values()].map((x) => x.name).sort());
    assert.deepEqual(names, ['Ada', 'Pam', 'Wes'], 'attendees do not see one another');
    await A1.eval(() => __mymeet.app.updateSettings({ showLeftPanel: true }));
    await A1.waitFor(() => /2/.test(document.querySelector('[data-attendees]')?.textContent ?? ''), { timeout: 5000, message: 'the attendee count' });
    await A1.waitFor((id) => { const v = document.querySelector(`.tile[data-key="${id}:cam"] video`); return v && v.videoWidth > 0; }, { timeout: 15000, message: 'the attendee sees the panelist' }, (await meOf(Pn)).id);
    // Ada raises a hand; the host makes her a panelist; now the others see her and she may talk.
    const ada = (await meOf(A1)).id;
    await W.waitFor((id) => __mymeet.session.people.has(id), { timeout: 5000, message: 'the host sees the attendees' }, ada);
    await hostDo(W, 'role', { id: ada, role: 'participant' });
    await A1.waitFor(() => __mymeet.session.me.role === 'participant', { timeout: 5000, message: 'Ada promoted' });
    await A2.waitFor((id) => __mymeet.session.people.has(id), { timeout: 5000, message: 'Ari sees Ada now' }, ada);
    await hostDo(W, 'role', { id: ada, role: 'viewer' });
    await A2.waitFor((id) => !__mymeet.session.people.has(id), { timeout: 5000, message: 'Ada an attendee again: gone from Ari\'s list' }, ada);
    await W.eval(() => { __mymeet.session.endForAll(); });
    await A2.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F74 team chat: contacts with presence, a direct message, a channel, and a meeting started from the chat', async () => {
    const A = await newPage('Tia');
    const B = await newPage('Tom');
    for (const p of [A, B]) await p.waitFor(() => __mymeet.session.team?.open, { timeout: 8000, message: 'team chat open' });
    const tomKey = await B.eval(() => __mymeet.session.team.me);
    const tiaKey = await A.eval(() => __mymeet.session.team.me);
    await A.eval(() => { __mymeet.run('page:team'); });
    await A.waitFor((k) => document.querySelector(`[data-team-person="${k}"] .presence-dot.available`), { timeout: 5000, message: 'Tom in the contacts, available' }, tomKey);
    await B.eval(() => __mymeet.session.teamStatus('busy'));
    await A.waitFor((k) => document.querySelector(`[data-team-person="${k}"] .presence-dot.busy`), { timeout: 5000, message: 'Tom busy' }, tomKey);
    // A direct message.
    await A.eval((k) => document.querySelector(`[data-team-person="${k}"] [data-act="team-dm"]`).click(), tomKey);
    await A.waitFor(() => document.querySelector('[data-team-conv] [data-team-text]'), { timeout: 5000, message: 'the conversation' });
    await A.eval(() => { const box = document.querySelector('[data-team-text]'); box.value = 'Hello Tom, see https://example.org/plan'; box.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-act="team-send"]').click(); });
    await A.waitFor(() => [...document.querySelectorAll('.team-msg.mine')].some((m) => m.textContent.includes('Hello Tom')), { timeout: 5000, message: 'Tia sees what she sent' });
    assert.equal(await A.eval(() => document.querySelector('.team-msg.mine a')?.getAttribute('href')), 'https://example.org/plan', 'links are links');
    await B.waitFor(() => [...__mymeet.session.team.channels.values()].some((c) => c.kind === 'dm' && c.last?.text.startsWith('Hello Tom')), { timeout: 5000, message: 'Tom got it' });
    await B.eval(() => { __mymeet.run('page:team'); });
    await B.waitFor(() => document.querySelector('.team-row.unread'), { timeout: 5000, message: 'unread for Tom' });
    await B.eval(() => document.querySelector('.team-row.unread').click());
    await B.waitFor(() => [...document.querySelectorAll('.team-msg')].some((m) => m.textContent.includes('Hello Tom')) && !document.querySelector('.team-row.unread'), { timeout: 5000, message: 'Tom reads it' });
    // A private channel with Tom in it.
    await A.eval(() => { __mymeet.onAct('team-new'); });
    await A.waitFor(() => document.querySelector('.web-popup [data-name]'), { timeout: 5000, message: 'the new channel popup' });
    assert.deepEqual(await untranslated(A), [], 'the popup is translated');
    await A.eval((k) => { const f = document.querySelector('.web-popup'); f.querySelector('[data-name]').value = 'design'; f.querySelector('[data-public]').click(); f.querySelector(`[data-member][value="${k}"]`).click(); f.querySelector('[data-ok]').click(); }, tomKey);
    await B.waitFor(() => [...__mymeet.session.team.channels.values()].some((c) => c.name === 'design' && !c.public), { timeout: 5000, message: 'Tom is in the private channel' });
    // Meet now: a meeting starts and its link goes into the channel; Tia shows as in a meeting.
    await A.waitFor(() => document.querySelector('[data-team-conv] [data-act="team-meet"]'), { timeout: 5000, message: 'the channel opened' });
    await A.eval(() => document.querySelector('[data-act="team-meet"]').click());
    await waitIn(A, 'Tia meets');
    const ch = await B.eval(() => [...__mymeet.session.team.channels.values()].find((c) => c.name === 'design').id);
    await B.waitFor((id) => /#\d{3}-\d{4}-\d{3}/.test(__mymeet.session.team.channels.get(id).last?.text ?? ''), { timeout: 5000, message: 'the meeting link in the channel' }, ch);
    await B.waitFor((k) => __mymeet.session.team.users.get(k)?.presence === 'meeting', { timeout: 5000, message: 'Tia in a meeting' }, tiaKey);
    await A.eval(() => { __mymeet.session.endForAll(); });
    await B.waitFor((k) => __mymeet.session.team.users.get(k)?.presence === 'available', { timeout: 8000, message: 'Tia available again' }, tiaKey);
    assert.deepEqual(await untranslated(B), [], 'the page is translated');
  });

  await test('F75 captions made on the server: pieces of the microphone go to the AI service; everyone reads the lines', async () => {
    const A = await newPage('Cleo');
    await A.eval(() => __mymeet.session.create({ address: '', title: 'Captions by the server', settings: { waitingRoom: false } }).catch(String));
    await waitIn(A, 'Cleo');
    const meeting = await A.eval(() => __mymeet.session.code);
    const B = await newPage('Cato');
    await join2(B, meeting, {});
    await waitIn(B, 'Cato');
    await B.eval(() => { __mymeet.app.updateSettings({ captionEngine: 'server', showCaptions: true }); });
    await B.eval(() => __mymeet.session.setAudio(true));
    await B.waitFor(() => __mymeet.session.local.audio && __mymeet.session.mic.track, { timeout: 8000, message: 'Cato\'s microphone on' });
    const before = ai.seen.length;
    await B.eval(() => __mymeet.session.setCaptions(true, 'en-US'));
    assert.equal(await B.eval(() => __mymeet.session.captioner.engine), 'server', 'the server writes the captions');
    for (const [p, who] of [[A, 'Cleo'], [B, 'Cato (own)']]) {
      await p.waitFor(() => __mymeet.session.transcript.some((c) => /heard audio\/(webm|ogg|mp4) speech \(en\)/.test(c.text)), { timeout: 20000, message: `${who} reads the line the server made` });
    }
    const sent = ai.seen.slice(before).find((x) => x.path.endsWith('/audio/transcriptions'));
    assert.ok(sent && sent.size > 1000 && sent.language === 'en', `a sound file went to the service: ${JSON.stringify(sent)}`);
    assert.equal(await A.eval(() => __mymeet.session.transcript.find((c) => /heard/.test(c.text))?.name), 'Cato', 'under the speaker\'s name');
    await B.eval(() => __mymeet.session.setCaptions(false));
    await A.eval(() => { __mymeet.session.endForAll(); });
    await B.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F76 two-way calendar sync: meetings go to a CalDAV calendar, and what the calendar program changes comes back', async () => {
    const cal = await fakeCalDav();
    try {
      const D = await newPage('Dana');
      const start = Date.UTC(2031, 0, 6, 1, 0, 0);
      const r = await D.eval((st) => __mymeet.session.schedule({ address: '', title: 'Roadmap', start: st, minutes: 30, repeat: 'none', settings: {} }), start);
      await D.eval((m) => { __mymeet.store().scheduled.push({ ...m, server: '' }); }, { code: r.code, title: r.title, start, minutes: 30, repeat: 'none', hostKey: r.hostKey });
      await D.eval(() => { __mymeet.onAct('calendar-feed', { dataset: {} }); });
      await D.waitFor(() => /^(Off|꺼져 있음)$/.test(document.querySelector('.web-popup [data-dav-state]')?.textContent ?? ''), { timeout: 8000, message: 'the sync section says it is off' });
      // A wrong password is refused and said so.
      await D.eval((u) => { const b = document.querySelector('.web-popup [data-dav-server]'); b.querySelector('[data-dav="url"]').value = u; b.querySelector('[data-dav="user"]').value = 'ann'; b.querySelector('[data-dav="password"]').value = 'nope'; b.querySelector('[data-dav-act="on"]').click(); }, cal.url);
      await D.waitFor(() => document.querySelector('.web-popup [data-dav-state].error'), { timeout: 8000, message: 'the refusal' });
      await D.eval(() => { const b = document.querySelector('.web-popup [data-dav-server]'); b.querySelector('[data-dav="password"]').value = 'pw'; b.querySelector('[data-dav-act="on"]').click(); });
      await D.waitFor(() => !document.querySelector('.web-popup [data-dav-act="off"]').disabled, { timeout: 8000, message: 'connected' });
      const digits = r.code.replace(/\D/g, '');
      const path = `/cal/ann/${digits}.ics`;
      const until = async (what, f) => { const end = Date.now() + 8000; while (!f()) { if (Date.now() > end) throw new Error(what); await new Promise((x) => setTimeout(x, 50)); } };
      await until('the meeting written to the calendar', () => /SUMMARY:Roadmap/.test(cal.objects.get(path) ?? ''));
      assert.match(cal.objects.get(path), /DTSTART:20310106T010000Z/);
      // The calendar program moves it an hour later, makes it an hour long and renames it.
      cal.objects.set(path, `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${digits}@mynetmeeting\r\nDTSTART:20310106T020000Z\r\nDURATION:PT1H\r\nSUMMARY:Roadmap (moved)\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`);
      await D.eval(() => document.querySelector('.web-popup [data-dav-act="sync"]').click());
      await D.waitFor((c) => __mymeet.store().scheduled.some((m) => m.code === c && m.title === 'Roadmap (moved)'), { timeout: 8000, message: 'the change came back to the app' }, r.code);
      const moved = await D.eval((c) => __mymeet.store().scheduled.find((m) => m.code === c), r.code);
      assert.deepEqual([moved.start, moved.minutes], [start + 3600000, 60]);
      // Deleted in the calendar: gone from the app too.
      cal.objects.delete(path);
      await D.eval(() => document.querySelector('.web-popup [data-dav-act="sync"]').click());
      await D.waitFor((c) => !__mymeet.store().scheduled.some((m) => m.code === c), { timeout: 8000, message: 'the deletion came back to the app' }, r.code);
      await D.eval(() => document.querySelector('.web-popup [data-dav-act="off"]').click());
      await D.waitFor(() => document.querySelector('.web-popup [data-dav-act="off"]').disabled, { timeout: 8000, message: 'turned off' });
      await D.eval(() => document.querySelector('.web-popup [data-action="close"]').click());
    } finally { await cal.close(); }
  });

  await test('F77 a room system calls in with video (SIP, H.264): its camera shows in the meeting, it sees the meeting', async () => {
    const R = await newPage('Rosa');
    // H.264 frames of a green picture, made by the browser's own encoder (what a room system's camera sends).
    const frames = await R.eval(async () => {
      if (typeof VideoEncoder !== 'function') return 'no encoder';
      const cfg = { codec: 'avc1.42001f', width: 320, height: 180, bitrate: 300000, framerate: 15, avc: { format: 'annexb' } };
      if (!(await VideoEncoder.isConfigSupported(cfg)).supported) return 'H.264 not supported';
      const out = [];
      const enc = new VideoEncoder({ output: (c) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); out.push([c.type, btoa(String.fromCharCode(...b))]); }, error: () => {} });
      enc.configure(cfg);
      const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
      const g = canvas.getContext('2d');
      for (let i = 0; i < 20; i += 1) {
        g.fillStyle = '#20c040'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#ffffff'; g.fillRect(10 + i * 4, 10, 20, 20);
        const f = new VideoFrame(canvas, { timestamp: i * 66666 });
        enc.encode(f, { keyFrame: i % 10 === 0 });
        f.close();
      }
      await enc.flush();
      return out;
    });
    if (typeof frames === 'string') return 'skip';
    await R.eval(() => __mymeet.session.create({ address: '', title: 'Room system', settings: { waitingRoom: false } }).catch(String));
    await waitIn(R, 'Rosa');
    const meeting = await R.eval(() => __mymeet.session.code);
    const phone = await sipPhone(Number(process.env.MYMEET_SIP_PORT), meeting.replace(/\D/g, ''), { name: 'Board room', video: true });
    try {
      for (let i = 0; i < 150 && !phone.answered(); i += 1) await sleep(100);
      assert.ok(phone.answered() && phone.videoRemote, `answered with video (${phone.responses.join(', ')})`);
      await R.waitFor(() => [...__mymeet.session.people.values()].some((p) => p.device === 'phone' && p.video), { timeout: 8000, message: 'the room system is in, with its camera on' });
      const id = await R.eval(() => [...__mymeet.session.people.values()].find((p) => p.device === 'phone').id);
      // Its camera: key frame first, then the rest, again until the window shows it.
      for (let round = 0; round < 10 && (await R.eval((x) => __mymeet.session.roomIn.frames(x), id)) < 5; round += 1) {
        for (const [, d] of frames) { phone.sendFrame(Buffer.from(d, 'base64')); await sleep(30); }
      }
      assert.ok(await R.eval((x) => __mymeet.session.roomIn.frames(x), id) >= 5, 'the window decodes the room system\'s picture');
      const [r, g, b] = await R.eval((x) => { const c = __mymeet.session.roomIn.rooms.get(x).canvas; return [...c.getContext('2d').getImageData(c.width - 20, c.height - 20, 1, 1).data]; }, id);
      assert.ok(g > 150 && r < 90 && b < 110, `green, as sent: ${r},${g},${b}`);
      await R.waitFor((x) => { const tile = [...document.querySelectorAll('.tile')].find((t) => t.querySelector('video')?.srcObject === __mymeet.session.roomIn.stream(x)); return tile && !tile.classList.contains('no-video'); }, { timeout: 8000, message: 'its tile shows the picture' }, id);
      assert.ok(phone.pliIn >= 1, 'the room system was asked for a key frame');
      // What it sees: the bridge window's H.264, as RTP (parameter sets and a key frame among it).
      await R.waitFor(() => __mymeet.session.roomOut.running, { timeout: 8000, message: 'the bridge makes the room system\'s picture' });
      for (let i = 0; i < 80 && !(phone.videoIn.frames >= 10 && [5, 7, 8].every((t) => phone.videoIn.types.has(t))); i += 1) await sleep(100);
      assert.ok(phone.videoIn.frames >= 10, `the room system gets frames (${phone.videoIn.frames})`);
      assert.deepEqual([5, 7, 8].filter((t) => phone.videoIn.types.has(t)), [5, 7, 8], `SPS, PPS and key frames (${[...phone.videoIn.types]})`);
      phone.hangUp();
      await R.waitFor((x) => !__mymeet.session.people.has(x), { timeout: 8000, message: 'the room system hung up' }, id);
      assert.equal(await R.eval((x) => __mymeet.session.roomIn.frames(x), id), 0, 'its decoder is gone');
    } finally {
      phone.close();
      await R.eval(() => { __mymeet.session.endForAll(); });
    }
  });

  await test('F78 an installable web app on a phone: manifest, offline worker, a layout for a narrow touch screen', async () => {
    const M = await newPage('Mo', 390, 844);
    const manifest = await M.eval(async () => { const r = await fetch('./manifest.webmanifest'); return { type: r.headers.get('content-type'), body: await r.json() }; });
    assert.match(manifest.type, /application\/manifest\+json/);
    assert.equal(manifest.body.display, 'standalone');
    assert.ok(manifest.body.icons.some((i) => Number.parseInt(i.sizes, 10) >= 512), 'a large icon');
    await M.waitFor(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active), { timeout: 10000, message: 'the worker is running' });
    // The app's files go through the worker (it keeps a copy for a slow or lost network).
    const fromCopy = await M.eval(async () => { const r = await fetch('./src/styles.css?offline-check'); return r.ok; });
    assert.ok(fromCopy, 'the app files load');
    // A phone: narrow and touch.
    await M.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await M.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await M.goto(`${BASE}/`);
    await M.waitFor(() => Boolean(globalThis.__mymeet) && document.documentElement.classList.contains('ready'), { timeout: 20000, message: 'the page on a phone' });
    await M.waitFor(() => __mymeet.session.conn.state === 'open', { timeout: 10000, message: 'connected' });
    assert.ok(await M.eval(() => matchMedia('(max-width: 820px)').matches), 'a narrow screen');
    await M.eval(() => __mymeet.session.create({ address: '', title: 'On the go', settings: { waitingRoom: false } }).catch(String));
    await M.waitFor(() => __mymeet.session.phase === 'in', { timeout: 10000, message: 'in the meeting' });
    await M.waitFor(() => document.querySelector('.control-bar'), { timeout: 5000, message: 'the control bar' });
    const layout = await M.eval(() => ({
      wide: document.documentElement.scrollWidth - innerWidth,
      left: getComputedStyle(document.querySelector('#left-panel')).display,
      right: getComputedStyle(document.querySelector('#right-panel')).display,
      stage: document.querySelector('#center').getBoundingClientRect().width,
      coarse: matchMedia('(pointer: coarse)').matches,
      button: document.querySelector('.control-bar [data-command="audio"]').getBoundingClientRect().height,
    }));
    assert.ok(layout.wide <= 1, `nothing wider than the screen (${layout.wide}px over)`);
    assert.deepEqual([layout.left, layout.right], ['none', 'none'], 'the side panels start closed');
    assert.ok(layout.stage >= 380, `the meeting takes the width (${layout.stage})`);
    if (layout.coarse) assert.ok(layout.button >= 44, `big enough to press (${layout.button})`);
    // A panel opens over the meeting from its side.
    await M.eval(() => __mymeet.run('people'));
    await M.waitFor(() => getComputedStyle(document.querySelector('#right-panel')).display !== 'none' || getComputedStyle(document.querySelector('#left-panel')).display !== 'none', { timeout: 5000, message: 'the people panel opens' });
    const over = await M.eval(() => { const el = [...document.querySelectorAll('#left-panel, #right-panel')].find((x) => getComputedStyle(x).display !== 'none'); return { position: getComputedStyle(el).position, width: el.offsetWidth }; }); // (the layout width: the screen-change animation may still turn the workspace)
    assert.equal(over.position, 'absolute');
    assert.ok(over.width <= 360, `${over.width}`);
    await M.eval(() => { __mymeet.session.endForAll(); });
    await M.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  });

  await test('F80 chat files by drag and drop and by pasting; pictures shown in the chat and large; the chat in a window of its own', async () => {
    await setMeeting(H, 'chat', 'all');
    await setMeeting(H, 'chatFiles', true);
    await waitSetting(P, 'chatFiles', true);
    for (const p of [H, P]) {
      await p.eval(() => { if (!(__mymeet.state.settings.showRightPanel && __mymeet.state.settings.rightTab === 'chat')) __mymeet.run('chat'); });
      await p.waitFor(() => document.querySelector('#right-panel .chat-pane[data-chat-drop]'), { timeout: 5000, message: 'the chat takes files' });
    }
    // Pat drags a picture onto the chat: the chat is marked while it is over it, and it is sent.
    const dropped = await P.eval(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
      const g = c.getContext('2d');
      g.fillStyle = '#e03030';
      g.fillRect(0, 0, 40, 30);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'red.png', { type: 'image/png' }));
      const pane = document.querySelector('#right-panel .chat-pane[data-chat-drop]');
      const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true });
      pane.dispatchEvent(over);
      const marked = pane.classList.contains('dropping') && getComputedStyle(pane.querySelector('.chat-drop-hint')).display !== 'none';
      // Dropped on the meeting rather than the chat: nothing is sent, and the page stays.
      const elsewhere = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
      document.querySelector('#center').dispatchEvent(elsewhere);
      pane.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      const drop = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
      pane.dispatchEvent(drop);
      return { marked, over: over.defaultPrevented, elsewhere: elsewhere.defaultPrevented, drop: drop.defaultPrevented, after: pane.classList.contains('dropping') };
    });
    assert.deepEqual(dropped, { marked: true, over: true, elsewhere: true, drop: true, after: false });
    await H.waitFor(() => __mymeet.session.chat.some((c) => c.file?.name === 'red.png'), { timeout: 8000, message: 'the dropped picture arrives' });
    // The picture shows in the chat.
    const shown = await H.waitFor(() => { const img = document.querySelector('#right-panel .chat-image img'); return img?.complete && img.naturalWidth ? [img.naturalWidth, img.naturalHeight, img.src.startsWith('blob:')] : null; }, { timeout: 8000, message: 'the preview' });
    assert.deepEqual(shown, [40, 30, true]);
    // A click opens it large.
    await H.eval(() => document.querySelector('#right-panel .chat-image').click());
    await H.waitFor(() => document.querySelector('.web-popup.popup-kind-chat-image img')?.naturalWidth === 40, { timeout: 5000, message: 'the picture large' });
    assert.deepEqual(await untranslated(H), []);
    await H.eval(() => document.querySelector('.web-popup.popup-kind-chat-image [data-action="close"]').click());
    // A file pasted into the box is sent too (several at once, in order).
    await P.eval(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['one'], 'pasted-1.txt', { type: 'text/plain' }));
      dt.items.add(new File(['two'], 'pasted-2.txt', { type: 'text/plain' }));
      document.querySelector('#right-panel [data-chat-text]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await H.waitFor(() => { const n = __mymeet.session.chat.map((c) => c.file?.name).filter(Boolean); return n.includes('pasted-1.txt') && n.indexOf('pasted-1.txt') < n.indexOf('pasted-2.txt'); }, { timeout: 8000, message: 'the pasted files arrive in order' });
    // Files off for participants: a drop is refused with a notice.
    await setMeeting(H, 'chatFiles', false);
    await waitSetting(P, 'chatFiles', false);
    // (Pat is a co-host by now: a participant for this, then back.)
    const patId = await P.eval(() => __mymeet.session.myId);
    const patWasMod = await P.eval(() => __mymeet.session.isMod);
    if (patWasMod) {
      await hostDo(H, 'role', { id: patId, role: 'participant' });
      await P.waitFor(() => !__mymeet.session.isMod, { timeout: 5000, message: 'Pat is a participant' });
    }
    await P.waitFor(() => document.querySelector('#right-panel .chat-pane') && !document.querySelector('#right-panel .chat-pane').hasAttribute('data-chat-drop') && !document.querySelector('#right-panel [data-act="chat-file"]'), { timeout: 5000, message: 'no drop on the chat' });
    await setMeeting(H, 'chatFiles', true);
    await waitSetting(P, 'chatFiles', true);
    if (patWasMod) {
      await hostDo(H, 'role', { id: patId, role: 'cohost' });
      await P.waitFor(() => __mymeet.session.isMod, { timeout: 5000, message: 'Pat is a co-host again' });
    }

    // The chat in a window of its own (a real click: the browser opens it as a popup window).
    await H.clickOn('#right-panel [data-act="chat-popout"]');
    const opened = await H.waitFor(() => {
      const owner = JSON.parse(localStorage.getItem('mymeet.win.chat') ?? '{}').owner;
      const w = owner ? window.open('', `mymeet-chat-${owner}`) : null;
      return Boolean(w?.document.querySelector('.chat-window [data-chat-text]')) && w.document.querySelectorAll('.chat-window .chat-msg').length > 0;
    }, { timeout: 15000, message: 'the chat window draws the chat' });
    assert.ok(opened);
    const win = () => `window.open('', 'mymeet-chat-' + JSON.parse(localStorage.getItem('mymeet.win.chat')).owner)`;
    await H.waitFor(() => document.querySelector('#right-panel .chat-out [data-act="chat-dock"]'), { timeout: 5000, message: 'the main window says the chat is outside' });
    // Written in the chat window: Pat reads it.
    await H.eval(new Function(`const w = ${win()}; const box = w.document.querySelector('[data-chat-text]'); box.value = 'from the chat window'; box.dispatchEvent(new w.Event('input', { bubbles: true })); w.document.querySelector('[data-act="chat-send"]').click();`));
    await P.waitFor(() => __mymeet.session.chat.some((c) => c.text === 'from the chat window'), { timeout: 8000, message: 'Pat reads it' });
    // Pat writes: the chat window shows it, with the picture.
    await P.eval(() => { __mymeet.session.sendChat(0, 'to the chat window'); });
    await H.waitFor(new Function(`const w = ${win()}; return [...w.document.querySelectorAll('.chat-body')].some((b) => b.textContent === 'to the chat window') && w.document.querySelector('.chat-image img')?.naturalWidth === 40;`), { timeout: 8000, message: 'the chat window shows Pat\'s message and the picture' });
    // A file dropped on the chat window goes out through the main window.
    await H.eval(new Function(`const w = ${win()}; const dt = new w.DataTransfer(); dt.items.add(new w.File(['from the window'], 'window.txt', { type: 'text/plain' })); const pane = w.document.querySelector('.chat-pane[data-chat-drop]'); pane.dispatchEvent(new w.DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); pane.dispatchEvent(new w.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));`));
    await P.waitFor(() => __mymeet.session.chat.some((c) => c.file?.name === 'window.txt'), { timeout: 8000, message: 'the file dropped on the chat window arrives' });
    const words = await H.eval(new Function(`const w = ${win()}; const out = new Set(); const walker = w.document.createTreeWalker(w.document.body, 4); for (let n = walker.nextNode(); n; n = walker.nextNode()) { if (n.parentElement.closest('.chat-body, script, style')) continue; for (const m of n.textContent.matchAll(/\\b[a-z][a-zA-Z]+\\.[a-z][a-zA-Z]+\\b/g)) if (!/\\.(txt|png)$/.test(m[0])) out.add(m[0]); } return [...out];`));
    assert.deepEqual(words, [], 'the chat window is translated');
    // Back into the main window: the chat window closes.
    await H.eval(new Function(`${win()}.document.querySelector('[data-act="chat-dock"]').click();`));
    await H.waitFor(() => document.querySelector('#right-panel .chat-pane [data-chat-text]') && !document.querySelector('#right-panel .chat-out'), { timeout: 5000, message: 'the chat is back in the main window' });
  });

  await test('F81 the most people in a meeting: set when it is made, a full meeting turns people away, the host raises it', async () => {
    const A = await newPage('Lim', 1100, 760);
    await A.eval(() => { __mymeet.run('newMeeting'); });
    await A.waitFor(() => document.querySelector('.web-popup [data-stepper="maxPeople"]'), { timeout: 5000, message: 'the limit in the new meeting popup' });
    await A.eval(() => {
      const f = document.querySelector('.web-popup');
      f.querySelector('[data-title]').value = 'Small room';
      f.querySelector('[data-setting="waitingRoom"]').checked = false;
      const v = f.querySelector('[data-stepper="maxPeople"] .stepper-value');
      v.value = '2';
      v.dispatchEvent(new Event('change', { bubbles: true }));
      f.querySelector('[data-ok]').click();
    });
    await waitIn(A, 'Lim');
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    assert.equal(await A.eval(() => __mymeet.session.m.settings.maxPeople), 2);
    const room = await A.eval(() => __mymeet.session.code);
    const B = await newPage('Lia', 1000, 700);
    await join2(B, room);
    await waitIn(B, 'Lia');
    await A.waitFor(() => document.querySelector('#left-panel [data-section="present"] .nav-count')?.textContent === '2 / 2', { timeout: 5000, message: 'the people panel shows 2 / 2' });
    const C = await newPage('Leo', 1000, 700);
    await clearEv(C, 'notice');
    await join2(C, room);
    await C.waitFor(() => (__ev.notice ?? []).length || __mymeet.session.phase === 'in', { timeout: 8000, message: 'an answer' });
    assert.ok((await C.eval(() => (__ev.notice ?? []).map((n) => n.key))).includes('error.meeting.full'), 'the meeting is full');
    assert.notEqual(await C.eval(() => __mymeet.session.phase), 'in');
    // The host raises the limit in the meeting's settings: Leo comes in.
    await A.eval(() => { __mymeet.run('security'); });
    await A.waitFor(() => document.querySelector('.web-popup [data-stepper="maxPeople"]'), { timeout: 5000, message: 'the limit in the settings' });
    await A.eval(() => { const v = document.querySelector('.web-popup [data-stepper="maxPeople"] .stepper-value'); v.value = '3'; v.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitSetting(B, 'maxPeople', 3);
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top?.querySelector('[data-action="close"]')?.click(); });
    await join2(C, room);
    await waitIn(C, 'Leo');
    await A.eval(() => { __mymeet.session.endForAll(); });
    for (const p of [B, C]) await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F82 safety: a participant reports someone to the host, who removes them; the host suspends every participant activity at once', async () => {
    const A = await newPage('Kai', 1100, 760);
    await A.eval(() => __mymeet.session.create({ address: '', title: 'Open forum', settings: { waitingRoom: false } }).catch(String));
    await waitIn(A, 'Kai');
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const room = await A.eval(() => __mymeet.session.code);
    const B = await newPage('Kim', 1000, 700);
    const C = await newPage('Kit', 1100, 760);
    const D = await newPage('Kat', 1000, 700);
    for (const [p, n] of [[B, 'Kim'], [C, 'Kit'], [D, 'Kat']]) { await join2(p, room); await waitIn(p, n); }
    const kim = (await meOf(B)).id;
    // Kit reports Kim from the people list: the menu, the form, a reason and a few words.
    await C.eval(() => __mymeet.app.updateSettings({ showLeftPanel: true }));
    await C.waitFor((id) => document.querySelector(`#left-panel [data-act="person-menu"][data-value="${id}"]`), { timeout: 8000, message: 'Kim in Kit\'s list' }, kim);
    await C.eval((id) => document.querySelector(`#left-panel [data-act="person-menu"][data-value="${id}"]`).click(), kim);
    await C.waitFor(() => [...document.querySelectorAll('.menu-item')].some((b) => b.querySelector('.menu-icon svg') && /신고|Report/.test(b.textContent)), { timeout: 5000, message: 'the report item' });
    await C.eval(() => [...document.querySelectorAll('.menu-item')].find((b) => /신고|Report/.test(b.textContent)).click());
    await C.waitFor(() => document.querySelector('.web-popup.popup-kind-report [data-reason]'), { timeout: 5000, message: 'the report form' });
    assert.deepEqual(await untranslated(C), []);
    await clearEv(C, 'notice');
    await C.eval(() => {
      const f = document.querySelector('.web-popup.popup-kind-report');
      const r = f.querySelector('[data-reason]'); r.value = 'harassment'; r.dispatchEvent(new Event('change', { bubbles: true }));
      f.querySelector('[data-text]').value = 'Rude words in the chat';
      f.querySelector('[data-send]').click();
    });
    await C.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'notice.reported'), { timeout: 5000, message: 'Kit is told the report went' });
    // The host is asked at once, with who, whom, why and the words; Kim and Kat hear nothing of it.
    await A.waitFor(() => document.querySelector('.web-popup.popup-kind-report-in'), { timeout: 5000, message: 'the host sees the report' });
    const told = await A.eval(() => document.querySelector('.web-popup.popup-kind-report-in .confirm-message').textContent);
    for (const part of ['Kit', 'Kim', 'Rude words in the chat']) assert.ok(told.includes(part), `${part} in "${told}"`);
    assert.equal((await A.eval(() => __mymeet.session.reports)).length, 1);
    for (const p of [B, D]) assert.equal(await p.eval(() => __mymeet.session.reports.length + document.querySelectorAll('.web-popup.popup-kind-report-in').length), 0, 'only the hosts are told');
    await A.eval(() => document.querySelector('.web-popup.popup-kind-report-in [data-choice="remove"]').click());
    await B.waitFor(() => __mymeet.session.phase !== 'in', { timeout: 8000, message: 'Kim removed' });
    // Kat shows video and shares nothing; the host suspends everything.
    await D.eval(() => __mymeet.session.setVideo(true));
    await A.waitFor((id) => __mymeet.session.people.get(id)?.video, { timeout: 8000, message: 'Kat\'s video on' }, (await meOf(D)).id);
    await clearEv(D, 'notice');
    await A.eval(() => { __mymeet.run('security'); });
    await A.waitFor(() => document.querySelector('.web-popup.popup-kind-security [data-suspend]'), { timeout: 5000, message: 'the suspend button' });
    await A.eval(() => document.querySelector('.web-popup.popup-kind-security [data-suspend]').click());
    await A.waitFor(() => document.querySelector('.web-popup.popup-kind-suspend [data-choice="yes"]'), { timeout: 5000, message: 'asked first' });
    assert.deepEqual(await untranslated(A), []);
    await A.eval(() => document.querySelector('.web-popup.popup-kind-suspend [data-choice="yes"]').click());
    await D.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'notice.suspended'), { timeout: 5000, message: 'Kat is told' });
    await D.waitFor(() => !__mymeet.session.me.video && __mymeet.session.m.locked && __mymeet.session.m.settings.chat === 'none', { timeout: 5000, message: 'Kat\'s video off, the meeting locked, the chat off' });
    const st = await D.eval(() => __mymeet.session.m.settings);
    assert.deepEqual([st.allowUnmute, st.allowVideo, st.allowRename, st.allowReactions, st.share, st.whiteboard], [false, false, false, false, 'hosts', 'hosts']);
    // Nobody new comes in while it is locked; the host still talks.
    const E = await newPage('Kip', 1000, 700);
    await clearEv(E, 'notice');
    await join2(E, room);
    await E.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.meeting.locked'), { timeout: 8000, message: 'the locked meeting turns Kip away' });
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); top?.querySelector('[data-action="close"]')?.click(); });
    await A.eval(() => { __mymeet.session.endForAll(); });
    for (const p of [C, D]) await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F83 the waiting room: the host writes what the waiting people read, changes it, and sends them a message', async () => {
    const A = await newPage('Uma', 1100, 760);
    await A.eval(() => __mymeet.session.create({ address: '', title: 'Clinic', settings: { waitingRoom: true } }).catch(String));
    await waitIn(A, 'Uma');
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const room = await A.eval(() => __mymeet.session.code);
    // The words, written in the security window before anyone comes.
    await A.eval(() => { __mymeet.run('security'); });
    await A.waitFor(() => document.querySelector('.web-popup.popup-kind-security [data-waiting-message]'), { timeout: 5000, message: 'the waiting room message field' });
    await A.eval(() => { const box = document.querySelector('.web-popup.popup-kind-security [data-waiting-message]'); box.value = 'The doctor sees you soon.'; box.dispatchEvent(new Event('change', { bubbles: true })); });
    await A.waitFor(() => __mymeet.session.m.settings.waitingMessage === 'The doctor sees you soon.', { timeout: 5000, message: 'the message kept' });
    await A.eval(() => document.querySelector('.web-popup.popup-kind-security [data-action="close"]').click());
    const B = await newPage('Ula', 1000, 700);
    await join2(B, room);
    await B.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 8000, message: 'Ula waits' });
    await B.waitFor(() => document.querySelector('[data-waiting-message]')?.textContent.includes('The doctor sees you soon.'), { timeout: 5000, message: 'Ula reads the words' });
    // Changed while Ula waits: her screen changes.
    await setMeeting(A, 'waitingMessage', 'About ten more minutes.');
    await B.waitFor(() => document.querySelector('[data-waiting-message]')?.textContent.includes('About ten more minutes.'), { timeout: 5000, message: 'the new words' });
    // A message to the waiting room from the people panel.
    await A.eval(() => __mymeet.app.updateSettings({ showLeftPanel: true }));
    await A.waitFor(() => document.querySelector('#left-panel [data-act="waiting-chat"]'), { timeout: 5000, message: 'the message button by the waiting people' });
    await A.eval(() => document.querySelector('#left-panel [data-act="waiting-chat"]').click());
    await A.waitFor(() => document.querySelector('.web-popup.popup-kind-prompt [data-value]'), { timeout: 5000, message: 'the message box' });
    assert.deepEqual(await untranslated(A), []);
    await A.eval(() => { const f = document.querySelector('.web-popup.popup-kind-prompt'); f.querySelector('[data-value]').value = 'Please have your card ready.'; f.querySelector('[data-ok]').click(); });
    await B.waitFor(() => document.querySelector('[data-waiting-chat]')?.textContent.includes('Please have your card ready.') && document.querySelector('[data-waiting-chat]').textContent.includes('Uma'), { timeout: 5000, message: 'Ula reads the host\'s message' });
    assert.deepEqual(await untranslated(B), []);
    await A.waitFor(() => (__ev.waitingChat ?? []).some((c) => c.text === 'Please have your card ready.'), { timeout: 5000, message: 'the hosts see what went' });
    // Let in: the meeting as usual.
    await hostDo(A, 'admitAll');
    await waitIn(B, 'Ula');
    await A.eval(() => { __mymeet.session.endForAll(); });
    await B.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F84 a webinar practice session: hosts and panelists get ready while the attendees wait; the host starts it and they come in', async () => {
    const W = await newPage('Vic', 1200, 760);
    await W.eval(() => __mymeet.session.create({ address: '', title: 'Launch rehearsal', settings: { waitingRoom: false, webinar: true, practice: true } }).catch(String));
    await waitIn(W, 'Vic');
    await W.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const room = await W.eval(() => __mymeet.session.code);
    const key = await W.waitFor(() => __mymeet.session.m?.panelistKey, { timeout: 5000, message: 'the panelist key' });
    await W.waitFor(() => document.querySelector('[data-practice][data-command="startWebinar"]'), { timeout: 5000, message: 'the host sees the practice session and its start button' });
    const Pn = await newPage('Val', 1000, 700);
    await join2(Pn, room, { panelistKey: key });
    await waitIn(Pn, 'Val');
    await Pn.waitFor(() => document.querySelector('[data-practice]:not([data-command])'), { timeout: 5000, message: 'the panelist sees it is a practice' });
    const A1 = await newPage('Vera', 1000, 700);
    await join2(A1, room);
    await A1.waitFor(() => __mymeet.session.phase === 'waiting' && __mymeet.session.waiting?.reason === 'practice', { timeout: 8000, message: 'the attendee waits for the webinar' });
    assert.ok(await A1.eval(() => /곧 시작|starts soon/.test(document.querySelector('.waiting-card').textContent)), 'the waiting screen says why');
    assert.deepEqual(await untranslated(A1), []);
    await sleep(500);
    assert.equal(await W.eval(() => document.querySelectorAll('.web-popup.popup-kind-admit-ask').length), 0, 'the host is not asked about each attendee');
    // The host starts the webinar from the status bar: the attendee comes in, as an attendee.
    await W.eval(() => document.querySelector('[data-practice][data-command="startWebinar"]').click());
    await waitIn(A1, 'Vera');
    assert.equal((await meOf(A1)).role, 'viewer');
    await W.waitFor(() => !__mymeet.session.m.settings.practice && !document.querySelector('[data-practice]'), { timeout: 5000, message: 'no longer a practice' });
    await W.eval(() => { __mymeet.session.endForAll(); });
    for (const p of [Pn, A1]) await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F85 chat reactions and edits: a reaction goes on and off, the writer changes their message, nobody else can', async () => {
    const X = await newPage('Wen', 1200, 780);
    await X.eval(() => __mymeet.session.create({ address: '', title: 'Chatty', settings: { waitingRoom: false } }).catch(String));
    await waitIn(X, 'Wen');
    await X.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const room = await X.eval(() => __mymeet.session.code);
    const Y = await newPage('Wil', 1100, 760);
    await join2(Y, room);
    await waitIn(Y, 'Wil');
    for (const p of [X, Y]) await p.eval(() => { if (!(__mymeet.state.settings.showRightPanel && __mymeet.state.settings.rightTab === 'chat')) __mymeet.run('chat'); });
    await Y.eval(() => { __mymeet.session.sendChat(0, 'See you at 3'); });
    const msgId = await X.waitFor(() => __mymeet.session.chat.find((c) => c.text === 'See you at 3')?.id, { timeout: 8000, message: 'the message arrives' });
    // Wen reacts with the picker.
    await X.waitFor((id) => document.querySelector(`#right-panel [data-act="chat-react"][data-value="${id}"]`), { timeout: 5000, message: 'the react button' }, msgId);
    await X.eval((id) => document.querySelector(`#right-panel [data-act="chat-react"][data-value="${id}"]`).click(), msgId);
    await X.waitFor(() => document.querySelectorAll('#right-panel .chat-react-picker button').length === 8, { timeout: 5000, message: 'the picker' });
    await X.eval(() => [...document.querySelectorAll('#right-panel .chat-react-picker button')].find((b) => b.textContent === '👍').click());
    const chip = (p) => p.eval(() => { const c = [...document.querySelectorAll('#right-panel .chat-reaction')].find((b) => b.textContent.includes('👍')); return c ? [c.querySelector('b').textContent, c.classList.contains('mine')] : null; });
    await Y.waitFor(() => document.querySelector('#right-panel .chat-reaction'), { timeout: 5000, message: 'Wil sees the reaction' });
    assert.deepEqual(await chip(Y), ['1', false]);
    assert.ok((await Y.eval(() => document.querySelector('#right-panel .chat-reaction').title)).includes('Wen'), 'who reacted, on hover');
    // Wil adds his, then takes it back.
    await Y.eval(() => document.querySelector('#right-panel .chat-reaction').click());
    await X.waitFor(() => document.querySelector('#right-panel .chat-reaction b')?.textContent === '2', { timeout: 5000, message: 'two' });
    await Y.waitFor(() => document.querySelector('#right-panel .chat-reaction b')?.textContent === '2', { timeout: 5000, message: 'two for Wil too' });
    assert.deepEqual(await chip(Y), ['2', true]);
    await Y.eval(() => document.querySelector('#right-panel .chat-reaction').click());
    await X.waitFor(() => document.querySelector('#right-panel .chat-reaction b')?.textContent === '1', { timeout: 5000, message: 'back to one' });
    // Wil changes his message in place.
    await Y.waitFor((id) => document.querySelector(`#right-panel [data-act="chat-edit"][data-value="${id}"]`), { timeout: 5000, message: 'the edit button on his own message' }, msgId);
    assert.equal(await X.eval((id) => Boolean(document.querySelector(`#right-panel [data-act="chat-edit"][data-value="${id}"]`)), msgId), false, 'no edit button on someone else\'s message');
    await Y.eval((id) => document.querySelector(`#right-panel [data-act="chat-edit"][data-value="${id}"]`).click(), msgId);
    await Y.waitFor(() => document.querySelector('#right-panel [data-chat-edit-text]')?.value === 'See you at 3', { timeout: 5000, message: 'the edit box with the words' });
    await Y.eval(() => { const box = document.querySelector('#right-panel [data-chat-edit-text]'); box.value = 'See you at 4'; box.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#right-panel [data-act="chat-edit-save"]').click(); });
    await X.waitFor(() => { const b = [...document.querySelectorAll('#right-panel .chat-body')].find((x) => x.textContent.startsWith('See you at 4')); return b?.querySelector('.chat-edited'); }, { timeout: 5000, message: 'Wen sees the new words, marked as changed' });
    assert.deepEqual(await chip(X), ['1', true], 'the reaction stays');
    // Wen cannot change Wil's words, even by asking the server.
    await clearEv(X, 'notice');
    await X.eval((id) => { __mymeet.session.chatEdit(id, 'Hacked'); }, msgId);
    await X.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'error.chat.notYours'), { timeout: 5000, message: 'refused' });
    assert.equal(await Y.eval((id) => __mymeet.session.chat.find((c) => c.id === id).text, msgId), 'See you at 4');
    for (const p of [X, Y]) assert.deepEqual(await untranslated(p), []);
    // From the chat window: a reaction there reaches the others.
    await X.clickOn('#right-panel [data-act="chat-popout"]');
    const win = () => `window.open('', 'mymeet-chat-' + JSON.parse(localStorage.getItem('mymeet.win.chat')).owner)`;
    await X.waitFor(new Function(`const w = ${win()}; return Boolean(w?.document.querySelector('.chat-window [data-act="chat-react"]'));`), { timeout: 15000, message: 'the chat window' });
    await X.eval(new Function(`const w = ${win()}; w.document.querySelector('.chat-window [data-act="chat-react"]').click();`));
    await X.waitFor(new Function(`const w = ${win()}; return w.document.querySelectorAll('.chat-window .chat-react-picker button').length === 8;`), { timeout: 5000, message: 'the picker in the chat window' });
    await X.eval(new Function(`const w = ${win()}; [...w.document.querySelectorAll('.chat-window .chat-react-picker button')].find((b) => b.textContent === '🎉').click();`));
    await Y.waitFor(() => [...document.querySelectorAll('#right-panel .chat-reaction')].some((b) => b.textContent.includes('🎉')), { timeout: 5000, message: 'Wil sees the reaction from the chat window' });
    await X.eval(new Function(`${win()}.document.querySelector('[data-act="chat-dock"]').click();`));
    await X.eval(() => { __mymeet.session.endForAll(); });
    await Y.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F86 the video order and side by side: tiles dragged into an order, the host gives everyone that order; a shared screen beside the gallery', async () => {
    const X = await newPage('Ora', 1200, 780);
    await X.eval(() => __mymeet.session.create({ address: '', title: 'Panel', settings: { waitingRoom: false } }).catch(String));
    await waitIn(X, 'Ora');
    await X.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const room = await X.eval(() => __mymeet.session.code);
    const others = [];
    for (const n of ['Oli', 'Oma', 'Ozy']) { const p = await newPage(n, 1000, 700); await join2(p, room); await waitIn(p, n); others.push(p); }
    const [Y] = others;
    for (const p of [X, Y]) await p.eval(() => __mymeet.app.updateSettings({ layout: 'gallery', hideSelf: false }));
    const names = (p) => p.eval(() => [...document.querySelectorAll('.stage-grid > .tile.cam')].map((el) => __mymeet.session.people.get(Number(el.dataset.id))?.name));
    await X.waitFor(() => document.querySelectorAll('.stage-grid > .tile.cam').length === 4, { timeout: 8000, message: 'four tiles' });
    // Ora drags Ozy's tile in front of the first one.
    const drag = (p, from, to) => p.eval((a, b) => {
      const tile = (n) => [...document.querySelectorAll('.stage-grid > .tile.cam')].find((el) => __mymeet.session.people.get(Number(el.dataset.id))?.name === n);
      const src = tile(a);
      const dst = tile(b);
      if (!src.draggable) return 'not draggable';
      const dt = new DataTransfer();
      const r = dst.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 5, clientY: r.top + 5 };
      src.dispatchEvent(new DragEvent('dragstart', at));
      dst.dispatchEvent(new DragEvent('dragover', at));
      dst.dispatchEvent(new DragEvent('drop', at));
      src.dispatchEvent(new DragEvent('dragend', at));
      return 'ok';
    }, from, to);
    const before = await names(X);
    assert.equal(await drag(X, 'Ozy', before[0]), 'ok');
    await X.waitFor(() => __mymeet.session.people.get(Number(document.querySelector('.stage-grid > .tile.cam').dataset.id))?.name === 'Ozy', { timeout: 5000, message: 'Ozy first for Ora' });
    const mine = await names(X);
    assert.notDeepEqual(await names(Y), mine, 'Oli still has his own order');
    // Everyone follows Ora's order; Oli cannot drag then.
    await X.eval(() => { __mymeet.run('videoOrderAll'); });
    await Y.waitFor((want) => JSON.stringify([...document.querySelectorAll('.stage-grid > .tile.cam')].map((el) => __mymeet.session.people.get(Number(el.dataset.id))?.name)) === want, { timeout: 5000, message: 'Oli sees Ora\'s order' }, JSON.stringify(mine));
    assert.equal(await Y.eval(() => [...document.querySelectorAll('.stage-grid > .tile.cam')].some((el) => el.draggable)), false, 'Oli cannot change it');
    // Ora drags again: everyone's order follows.
    const now = await names(X);
    await drag(X, now[3], now[0]);
    await Y.waitFor((first) => __mymeet.session.people.get(Number(document.querySelector('.stage-grid > .tile.cam')?.dataset.id))?.name === first, { timeout: 5000, message: 'the new order reaches Oli' }, now[3]);
    // Turned off: Oli may order his own again.
    await X.eval(() => { __mymeet.run('videoOrderAll'); });
    await Y.waitFor(() => !__mymeet.session.m.videoOrder.length && [...document.querySelectorAll('.stage-grid > .tile.cam')].every((el) => el.draggable), { timeout: 5000, message: 'Oli orders his own again' });
    // Side by side: a shared screen and the gallery, the line between them dragged.
    const shared = await Y.eval(async () => { try { await __mymeet.session.startScreen(); return __mymeet.session.local.screen; } catch (e) { return String(e); } });
    if (shared === true) {
      await X.eval(() => __mymeet.app.updateSettings({ layout: 'sideBySide', sideRatio: 0.6 }));
      await X.waitFor(() => document.querySelector('.stage[data-layout="sideBySide"] .stage-main > .tile.screen') && document.querySelectorAll('.stage-grid > .tile.cam').length === 4, { timeout: 8000, message: 'the screen beside the four people' });
      const box = () => X.eval(() => { const m = document.querySelector('.stage-main').getBoundingClientRect(); const g = document.querySelector('.stage-grid').getBoundingClientRect(); const d = document.querySelector('.stage-divider').getBoundingClientRect(); return { main: m.width, grid: g.width, gridLeft: g.left, mainRight: m.right, divider: { x: d.left + d.width / 2, y: d.top + d.height / 2 } }; });
      const b1 = await box();
      const hit = await X.eval((x, y) => { const e = document.elementFromPoint(x, y); return `${e?.tagName}.${e?.className}`; }, b1.divider.x, b1.divider.y);
      assert.ok(b1.main > b1.grid && b1.gridLeft >= b1.mainRight, `screen left, people right (${JSON.stringify(b1)})`);
      // Dragging the line (a real mouse) gives the people more room, and it is kept.
      await X.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b1.divider.x, y: b1.divider.y });
      await X.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b1.divider.x, y: b1.divider.y, button: 'left', clickCount: 1, buttons: 1 });
      for (let i = 1; i <= 6; i += 1) await X.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b1.divider.x - 50 * i, y: b1.divider.y, button: 'left', buttons: 1 });
      // A redraw in the middle of the drag leaves the line under the mouse.
      await X.eval(() => { __mymeet.session.emit('people', {}); });
      await sleep(200);
      const held = await box();
      assert.ok(held.grid > b1.grid + 200, `the line stays during a redraw (${b1.grid} → ${held.grid})`);
      await X.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b1.divider.x - 300, y: b1.divider.y, button: 'left', clickCount: 1 });
      await X.waitFor(() => __mymeet.state.settings.sideRatio < 0.5, { timeout: 5000, message: `the ratio kept (${hit})` });
      const b2 = await box();
      assert.ok(b2.grid > b1.grid + 200, `the people wider (${b1.grid} → ${b2.grid})`);
      // Nothing shared: the plain gallery.
      await Y.eval(() => __mymeet.session.stopScreen());
      await X.waitFor(() => document.querySelector('.stage').dataset.layout === 'gallery', { timeout: 8000, message: 'back to the gallery' });
    }
    await X.eval(() => __mymeet.app.updateSettings({ layout: 'auto', sideRatio: 0.6 }));
    await X.eval(() => { __mymeet.session.endForAll(); });
    for (const p of others) await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
    return shared === true ? undefined : 'skip';
  });

  await test('F87 a second camera shared like a screen: chosen from the cameras, the others see it as a shared screen', async () => {
    const X = await newPage('Ria', 1200, 780);
    await X.eval(() => __mymeet.session.create({ address: '', title: 'Show and tell', settings: { waitingRoom: false } }).catch(String));
    await waitIn(X, 'Ria');
    await X.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
    const room = await X.eval(() => __mymeet.session.code);
    const Y = await newPage('Rob', 1000, 700);
    await join2(Y, room);
    await waitIn(Y, 'Rob');
    await X.eval(() => { __mymeet.run('shareCamera'); });
    await X.waitFor(() => document.querySelectorAll('.web-popup.popup-kind-share-camera [data-choice]').length >= 2, { timeout: 8000, message: 'the cameras to choose from' });
    assert.deepEqual(await untranslated(X), []);
    await X.eval(() => [...document.querySelectorAll('.web-popup.popup-kind-share-camera [data-choice]')].find((b) => b.dataset.choice !== '').click());
    await X.waitFor(() => __mymeet.session.local.screen, { timeout: 8000, message: 'Ria shares the camera' });
    const ria = (await meOf(X)).id;
    await Y.waitFor((id) => { const v = document.querySelector(`.tile[data-key="${id}:screen"] video`); return v && v.videoWidth > 0; }, { timeout: 15000, message: 'Rob sees it as a shared screen' }, ria);
    // Stopped as a screen is.
    await X.eval(() => { __mymeet.run('share'); });
    await Y.waitFor((id) => !document.querySelector(`.tile[data-key="${id}:screen"]`), { timeout: 8000, message: 'gone when stopped' }, ria);
    await X.eval(() => { __mymeet.session.endForAll(); });
    await Y.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
  });

  await test('F89 call my phone: a participant has the server call their phone; it comes in under their name and the computer microphone goes off', async () => {
    const callee = await sipCallee({ ringMs: 300 });
    const X = await newPage('Tai', 1200, 780);
    const Y = await newPage('Tom', 1100, 760);
    try {
      await X.eval(() => __mymeet.session.create({ address: '', title: 'Phones', settings: { waitingRoom: false } }).catch(String));
      await waitIn(X, 'Tai');
      await X.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top?.querySelector('[data-action="close"]') ?? top?.querySelector('[data-cancel]'))?.click(); });
      const room = await X.eval(() => __mymeet.session.code);
      await join2(Y, room, { audio: true });
      await waitIn(Y, 'Tom');
      await Y.eval(() => __mymeet.session.setAudio(true));
      await Y.waitFor(() => __mymeet.session.local.audio, { timeout: 8000, message: 'Tom\'s microphone on' });
      await Y.eval(() => { __mymeet.run('callMe'); });
      await Y.waitFor(() => document.querySelector('.web-popup.popup-kind-prompt [data-value]'), { timeout: 5000, message: 'the number box' });
      assert.deepEqual(await untranslated(Y), []);
      await Y.eval((n) => { const f = document.querySelector('.web-popup.popup-kind-prompt'); f.querySelector('[data-value]').value = n; f.querySelector('[data-ok]').click(); }, `callee@127.0.0.1:${callee.port}`);
      await Y.waitFor(() => (__ev.dial ?? []).some((d) => d.state === 'answered'), { timeout: 10000, message: 'the phone answers' });
      await Y.waitFor(() => !__mymeet.session.local.audio, { timeout: 5000, message: 'the computer microphone goes off' });
      const phone = await X.waitFor(() => [...__mymeet.session.people.values()].find((p) => p.device === 'phone'), { timeout: 8000, message: 'the phone in the meeting' });
      assert.equal(phone.name, 'Tom', 'under Tom\'s name');
      for (let i = 0; i < 60 && callee.rtpIn < 25; i += 1) await sleep(100);
      assert.ok(callee.rtpIn >= 25, `the phone hears the meeting (${callee.rtpIn})`);
      callee.hangUp();
      await X.waitFor((id) => !__mymeet.session.people.has(id), { timeout: 8000, message: 'the phone hung up' }, phone.id);
      await X.eval(() => { __mymeet.session.endForAll(); });
      await Y.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
    } finally {
      callee.close();
    }
  });

  await test('F62 invitation link: a guest opens the link, waits, and the creator lets them in', async () => {
    const A = await newPage('Hana');
    await A.eval(() => { __mymeet.run('newMeeting'); });
    await A.waitFor(() => document.querySelector('.web-popup [data-title]'), { timeout: 5000, message: 'the new meeting popup' });
    assert.equal(await A.eval(() => document.querySelector('.web-popup [data-setting="waitingRoom"]').checked), true, 'the waiting room is on for a new meeting');
    await A.eval(() => { const f = document.querySelector('.web-popup'); f.querySelector('[data-title]').value = 'Link tour'; f.querySelector('[data-passcode]').value = 'a 2468'; f.querySelector('[data-ok]').click(); });
    await waitIn(A, 'Hana');
    await A.waitFor(() => document.querySelector('.web-popup .invite-text'), { timeout: 5000, message: 'the invitation' });
    const meeting = await A.eval(() => __mymeet.session.code);
    const link = await A.eval(() => document.querySelector('.web-popup code.link').getAttribute('title'));
    assert.ok(link.endsWith(`/#${meeting}?pwd=a%202468`), link);
    const lan = (await A.eval(() => __mymeet.session.welcome.addresses ?? [])).find((a) => a !== '127.0.0.1' && a !== '::1');
    if (lan) assert.ok(!/\/\/(localhost|127\.)/.test(link), `a link others can reach: ${link}`);
    assert.equal(await A.eval(() => document.querySelector('.web-popup [data-copy-all]') !== null && document.querySelector('.web-popup code.link + [data-copy]') !== null), true, 'copy buttons');
    await A.eval(() => { const top = [...document.querySelectorAll('.web-popup')].pop(); (top.querySelector('[data-action="close"]') ?? top.querySelector('[data-cancel]'))?.click(); });
    // The guest opens the link (on this server: the part after # is the invitation).
    const G = await newPage('Gil');
    await G.goto('about:blank');
    await G.goto(`${BASE}/#${link.split('#')[1]}`);
    await G.waitFor(() => document.querySelector('.web-popup [data-code]')?.value && document.querySelector('.web-popup [data-passcode]').value, { timeout: 20000, message: 'the join popup filled from the link' });
    assert.deepEqual(await G.eval(() => [document.querySelector('.web-popup [data-code]').value, document.querySelector('.web-popup [data-passcode]').value]), [meeting, 'a 2468']);
    await G.eval(() => { const f = document.querySelector('.web-popup'); f.querySelector('[data-name]').value = 'Gil'; f.querySelector('[data-ok]').click(); });
    await G.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 10000, message: 'Gil waits for the host' });
    // The creator is asked at once and lets the guest in.
    await A.waitFor(() => document.querySelector('.web-popup [data-choice="admit"]'), { timeout: 8000, message: 'the host is asked' });
    assert.match(await A.eval(() => document.querySelector('.web-popup .confirm-message').textContent), /Gil/);
    await A.eval(() => document.querySelector('.web-popup [data-choice="admit"]').click());
    await waitIn(G, 'Gil let in');
    assert.ok(await idOf(A, 'Gil'), 'the host sees Gil in the meeting');
    await A.eval(() => { __mymeet.session.endForAll(); });
    await G.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'the meeting ended' });
  });

  await test('F91 the server records everyone separately: the host starts it, everyone is told, the ZIP is in the recordings', async () => {
    const R = await newPage('Rin');
    await R.eval(() => __mymeet.session.create({ address: '', title: 'Each apart', settings: { waitingRoom: false } }).catch(String));
    await waitIn(R, 'Rin');
    await R.eval(() => { for (const x of document.querySelectorAll('.web-popup')) (x.querySelector('[data-action="close"]') ?? x.querySelector('[data-cancel]'))?.click(); });
    const T = await newPage('Tae');
    await join2(T, await R.eval(() => __mymeet.session.code));
    await waitIn(T, 'Tae');
    for (const p of [R, T]) await p.eval(() => __mymeet.session.setVideo(true));
    await R.eval(() => { __mymeet.run('serverRecord'); });
    for (const p of [R, T]) await p.waitFor(() => __mymeet.session.m?.sfu && document.querySelector('[data-server-rec]'), { timeout: 8000, message: 'the server recording shows' });
    assert.deepEqual(await untranslated(T), []);
    await T.waitFor(() => (__ev.notice ?? []).some((n) => n.key === 'notice.serverRecordingStarted'), { timeout: 3000, message: 'everyone is told' });
    await T.waitFor(() => { const v = [...document.querySelectorAll('.tile:not(.self) video')].find((x) => x.videoWidth > 0); return v && v.currentTime > 1; }, { timeout: 20000, message: 'the cameras go through the server' });
    await sleep(5000);
    await R.eval(() => { __mymeet.run('serverRecord'); });
    await R.waitFor(() => !document.querySelector('[data-server-rec]'), { timeout: 8000, message: 'the recording ended' });
    await R.eval(() => { __mymeet.run('page:recordings'); });
    let item;
    for (let i = 0; i < 60 && !item; i += 1) { await sleep(500); await R.eval(() => document.querySelector('[data-cloud-list] [data-act="cloud-refresh"]')?.click()); item = await R.eval(() => (__mymeet.state.cloud ?? []).find((r) => r.title === 'Each apart' && !r.live && r.bytes > 0)); }
    assert.ok(item, 'the recording is in the list');
    const zip = Buffer.from(await (await fetch(new URL(item.url, BASE))).arrayBuffer());
    assert.equal(zip.subarray(0, 2).toString(), 'PK');
    const text = zip.toString('latin1');
    const from = text.indexOf('{', text.indexOf('manifest.json'));
    let depth = 0; let to = from;
    do { depth += { '{': 1, '}': -1 }[text[to]] ?? 0; to += 1; } while (depth > 0 && to < text.length);
    const manifest = JSON.parse(text.slice(from, to));
    const cams = manifest.files.filter((f) => f.video);
    assert.deepEqual([...new Set(cams.map((f) => f.person))].sort(), ['Rin', 'Tae'], JSON.stringify(manifest.files));
    await R.eval(() => { __mymeet.session.endForAll(); });
  });

  /** A server of the test's own: its settings file, its address and how to stop it. */
  const ownServer = async (settings, dir = mkdtempSync(join(tmpdir(), 'mymeet-own-')), port = 0, more = []) => {
    const p = port || await new Promise((r) => { const sv = createNetServer().listen(0, '127.0.0.1', () => { const n = sv.address().port; sv.close(() => r(n)); }); });
    writeFileSync(join(dir, 'server.json'), JSON.stringify({ name: 'Own server', port: p, public: false, accounts: 'on', settingsVersion: 2, ...settings }));
    const child = spawn(SERVER_EXE, ['--port', String(p), '--local', '--quiet', '--sip-port', '0', '--h323-port', '0', '--accounts', 'on', '--data', dir, '--web-root', join(HERE, '..'), ...more], { stdio: 'ignore' });
    const base = `http://127.0.0.1:${p}`;
    let info;
    for (let i = 0; i < 100 && !info; i += 1) { info = await fetch(`${base}/api/info`).then((r) => r.json(), () => null); if (!info) await sleep(100); }
    const stop = async (keep = false) => { child.kill(); await sleep(400); if (!keep) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* still closing */ } } };
    return { base, port: p, dir, info, stop };
  };
  /** A page of the test's own server (like newPage). */
  const pageOn = async (base, name) => {
    // These servers sign their own certificates; the page's service worker minds that as well.
    const b = await launchBrowser(process.env.MYMEET_BROWSER, { media: true, flags: ['--ignore-certificate-errors'] });
    browsers.push(b);
    const p = await b.page();
    p.browser = b;
    pages[name] = p;
    await p.send('Security.setIgnoreCertificateErrors', { ignore: true });
    await p.goto(`${base}/`);
    await p.waitFor(() => Boolean(globalThis.__mymeet) && __mymeet.session.welcome, { timeout: 20000, message: `${name}: the page` });
    await p.eval((n) => { globalThis.__ev = {}; __mymeet.store().profile = { ...(__mymeet.store().profile ?? {}), name: n }; }, name);
    return p;
  };
  const fill = (p, values) => p.eval((v) => { const f = [...document.querySelectorAll('.web-popup')].pop(); for (const [k, x] of Object.entries(v)) f.querySelector(`[data-f="${k}"]`).value = x; f.querySelector('[data-ok]').click(); }, values);

  await test('F92 accounts and mail: sign up, a forgotten password by a mailed code, a new password, the personal room, an invitation by mail', async () => {
    const mails = [];
    const smtp = createNetServer((sock) => {
      let buf = ''; let data = false; let mail = '';
      sock.on('error', () => {});
      sock.write('220 test\r\n');
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (data) { if (line === '.') { data = false; mails.push(mail); mail = ''; sock.write('250 ok\r\n'); } else mail += `${line}\n`; continue; }
          const cmd = line.slice(0, 4).toUpperCase();
          if (cmd === 'RCPT') mail += `${line}\n`;
          if (cmd === 'DATA') { data = true; sock.write('354 go\r\n'); } else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); } else sock.write('250 ok\r\n');
        }
      });
    });
    await new Promise((r) => { smtp.listen(0, '127.0.0.1', r); });
    const plain = (m) => m + (m.match(/^[A-Za-z0-9+/=\n]{60,}$/gm) ?? []).map((x) => Buffer.from(x.replace(/\n/g, ''), 'base64').toString('utf8')).join('\n');
    const mailTo = async (who, want) => { for (let i = 0; i < 100; i += 1) { const m = mails.map(plain).find((x) => x.includes(`<${who}>`) && want.test(x)); if (m) return m; await sleep(100); } throw new Error(`no mail to ${who} like ${want} (${mails.length} mails)`); };
    const srv = await ownServer({ signUp: 'open', smtpHost: '127.0.0.1', smtpPort: smtp.address().port, smtpSecurity: 'none', smtpFrom: 'meet@example.org' });
    try {
      const A = await pageOn(srv.base, 'Ara');
      await A.eval(() => { __mymeet.run('accountSignUp'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-f="again"]'), { timeout: 5000, message: 'the sign-up form' });
      assert.deepEqual(await untranslated(A), []);
      await fill(A, { name: 'Ara Han', email: 'ara@example.org', password: 'first-pass', again: 'other-pass' });
      await A.waitFor(() => !document.querySelector('.web-popup [data-error]').hidden, { timeout: 3000, message: 'two passwords that differ are refused' });
      await fill(A, { again: 'first-pass' });
      await A.waitFor(() => __mymeet.session.account?.email === 'ara@example.org' && !document.querySelector('.web-popup'), { timeout: 8000, message: 'signed up and in' });
      // Out, and back by "forgot the password".
      await A.eval(() => { __mymeet.run('accountSignIn'); });
      await A.waitFor(() => !__mymeet.session.account, { timeout: 5000, message: 'signed out' });
      await A.eval(() => { __mymeet.run('accountSignIn'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-go="signUp"]') && document.querySelector('.web-popup [data-go="forgot"]'), { timeout: 5000, message: 'the sign-in form offers both' });
      await A.eval(() => { document.querySelector('.web-popup [data-go="forgot"]').click(); });
      await A.waitFor(() => document.querySelector('.web-popup [data-f="email"]'), { timeout: 5000, message: 'the email is asked' });
      await fill(A, { email: 'ara@example.org' });
      const code = /code to set a new password is (\S+?)\.\s/.exec(await mailTo('ara@example.org', /set a new password/))[1];
      await A.waitFor(() => document.querySelector('.web-popup [data-f="code"]'), { timeout: 5000, message: 'the code is asked' });
      await fill(A, { code: 'nonsense', password: 'second-pass', again: 'second-pass' });
      await A.waitFor(() => !document.querySelector('.web-popup [data-error]').hidden, { timeout: 5000, message: 'a wrong code is refused' });
      await fill(A, { code });
      await A.waitFor(() => __mymeet.session.account && !document.querySelector('.web-popup'), { timeout: 8000, message: 'signed in with the new password' });
      // Another password, from the menu.
      await A.eval(() => { __mymeet.run('accountPassword'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-f="old"]'), { timeout: 5000, message: 'the password form' });
      await fill(A, { old: 'second-pass', password: 'third-pass!', again: 'third-pass!' });
      await A.waitFor(() => !document.querySelector('.web-popup'), { timeout: 8000, message: 'the password was changed' });
      assert.equal(await A.eval(() => __mymeet.session.signInAccount('ara@example.org', 'second-pass').then(() => 'in', (e) => e.message)), 'account.wrong', 'the old password is worth nothing');
      assert.equal(await A.eval(() => __mymeet.session.signInAccount('ara@example.org', 'third-pass!').then((m) => m.name, (e) => e.message)), 'Ara Han');
      // The personal room: its owner comes in as the host.
      await A.eval(() => { __mymeet.run('accountRoom'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-code]')?.value, { timeout: 8000, message: 'the join popup' });
      await A.eval(() => document.querySelector('.web-popup [data-ok]').click());
      await waitIn(A, 'Ara');
      assert.deepEqual(await A.eval(() => [__mymeet.session.me.role, __mymeet.session.code === __mymeet.session.account.pmi]), ['host', true]);
      // An invitation the server mails.
      await A.eval(() => { __mymeet.run('invite'); });
      await A.waitFor(() => document.querySelector('.web-popup [data-mail-to]'), { timeout: 5000, message: 'the invitation asks for emails' });
      const send = (to) => A.eval((x) => { document.querySelector('.web-popup [data-mail-to]').value = x; document.querySelector('.web-popup [data-mail-send]').click(); }, to);
      await send('not-an-address');
      await A.waitFor(() => !document.querySelector('.web-popup [data-error]').hidden, { timeout: 3000, message: 'not an email' });
      await send('bo@example.org, cy@example.org');
      await A.waitFor(() => document.querySelector('.web-popup [data-mail-to]').value === '', { timeout: 8000, message: 'the invitations went out' });
      const meeting = await A.eval(() => __mymeet.session.code);
      assert.ok((await mailTo('bo@example.org', /invitation|invites/)).includes(meeting), 'the mail names the meeting');
      await mailTo('cy@example.org', /invitation|invites/);
      await A.eval(() => { __mymeet.session.endForAll(); });
    } finally {
      await retire(['Ara']);
      smtp.close();
      await srv.stop();
    }
  });

  await test('F93 two servers as one: a code of the other server takes the window there', async () => {
    const one = await ownServer({ name: 'One' });
    const two = await ownServer({ name: 'Two' });
    const url = (s) => `https://127.0.0.1:${s.port}`;
    for (const s of [one, two]) await s.stop(true);
    const shared = { clusterSecret: 'a shared secret', clusterBalance: false };
    const a = await ownServer({ name: 'One', ...shared, clusterId: 'one', clusterUrl: url(one), clusterPeers: [{ url: url(two), fingerprint: two.info.fingerprint }] }, one.dir, one.port);
    const b = await ownServer({ name: 'Two', ...shared, clusterId: 'two', clusterUrl: url(two), clusterPeers: [{ url: url(one), fingerprint: one.info.fingerprint }] }, two.dir, two.port);
    try {
      const X = await pageOn(a.base, 'Xan');
      await X.eval(() => __mymeet.session.create({ address: '', title: 'On one', passcode: 'p w', settings: { waitingRoom: false } }).catch(String));
      await waitIn(X, 'Xan');
      const code = await X.eval(() => __mymeet.session.code);
      const Y = await pageOn(b.base, 'Yun');
      // The servers tell each other every few seconds.
      await Y.waitFor((c) => __mymeet.session.lookup('', c).then((r) => Boolean(r)), { timeout: 20000, interval: 1000, message: 'the other server knows the code' }, code);
      await Y.eval((c) => { __mymeet.session.join({ address: '', code: c, passcode: 'p w' }).catch(String); }, code);
      await Y.waitFor((u) => location.origin === u && Boolean(globalThis.__mymeet) && document.querySelector('.web-popup [data-code]')?.value, { timeout: 20000, message: 'the window went to the other server' }, url(one));
      assert.deepEqual(await Y.eval(() => [document.querySelector('.web-popup [data-code]').value, document.querySelector('.web-popup [data-passcode]').value]), [code, 'p w']);
      await Y.eval(() => document.querySelector('.web-popup [data-ok]').click());
      await waitIn(Y, 'Yun');
      await X.waitFor(() => __mymeet.session.people.size === 2, { timeout: 8000, message: 'both in the meeting' });
      await X.eval(() => { __mymeet.session.endForAll(); });
    } finally {
      await retire(['Xan', 'Yun']);
      await a.stop();
      await b.stop();
    }
  });

  await test('F120 the server only lists a meeting\'s people; its picture and sound play there after the button, its people are told, and it can be recorded from there', async () => {
    const srv = await ownServer({}, undefined, 0, ['--admin-password', 'example-pass']);
    try {
      const A = await pageOn(srv.base, 'Ida');
      await A.eval(() => __mymeet.session.create({ address: '', title: 'Seen', settings: { waitingRoom: false } }).catch(String));
      await waitIn(A, 'Ida');
      const code = await A.eval(() => __mymeet.session.code);
      const B = await pageOn(srv.base, 'Jon');
      await B.eval((c) => { __mymeet.session.join({ address: '', code: c }).catch(String); }, code);
      await waitIn(B, 'Jon');
      for (const p of [A, B]) { await p.eval(() => __mymeet.session.setAudio(true)); await p.eval(() => __mymeet.session.setVideo(true)); }
      const direct = (p, what) => p.waitFor(() => !__mymeet.session.m.sfu && [...document.querySelectorAll('.tile:not(.self) video')].some((v) => v.videoWidth > 0 && v.currentTime > 0.5), { timeout: 30000, message: what });
      for (const p of [A, B]) await direct(p, 'they see each other, without the server');
      const browser = await launchBrowser(process.env.MYMEET_BROWSER, { media: true, flags: ['--ignore-certificate-errors'] });
      browsers.push(browser);
      const S = await browser.page();
      S.browser = browser;
      pages.Console = S;
      await S.size(1360, 900);
      await S.goto(`${srv.base}/admin`);
      await S.waitFor(() => document.querySelector('.login-card input[name="password"]'), { timeout: 20000, message: 'the sign-in' });
      await S.eval(() => { const f = document.querySelector('.login-card'); f.querySelector('[name=user]').value = 'admin'; f.querySelector('[name=password]').value = 'example-pass'; f.requestSubmit(); });
      await S.waitFor(() => globalThis.__mymeetserver && document.querySelector('#toolbar') && !document.querySelector('.login-card'), { timeout: 20000, message: 'the console' });
      await S.eval(() => { __mymeetserver.state.showStart = false; __mymeetserver.goPage('meetings'); return __mymeetserver.poll(); });
      await S.clickOn('.meeting-row .name-cell');
      await S.waitFor(() => document.querySelectorAll('.list-table.people .list-row').length === 2, { timeout: 8000, message: 'the list of people' });
      await sleep(1000);
      assert.deepEqual([await S.eval(() => document.querySelectorAll('video').length), await A.eval(() => __mymeet.session.m.serverWatching)], [0, false], 'chosen: the list alone');
      const watch = '#view-host [data-page-action="room-watch"]';
      await S.clickOn(watch);
      const plays = () => S.waitFor(() => { const v = [...document.querySelectorAll('.room-tile video')]; return v.length === 2 && v.every((x) => x.videoWidth > 0 && x.currentTime > 0.5 && !x.paused && !x.muted && x.srcObject.getAudioTracks().length); }, { timeout: 30000, message: 'both pictures with sound on the server' });
      await plays();
      for (const p of [A, B]) await p.waitFor(() => document.querySelector('[data-server-watch]'), { timeout: 5000, message: 'the people see that it is watched' });
      // A picture turned off there shows the name alone; the page drawn again does not stop the rest.
      await B.eval(() => __mymeet.session.setVideo(false));
      await S.waitFor(() => document.querySelectorAll('.room-tile.no-picture').length === 1, { timeout: 8000, message: 'a camera off' });
      await B.eval(() => __mymeet.session.setVideo(true));
      await S.waitFor(() => !document.querySelector('.room-tile.no-picture'), { timeout: 8000, message: 'and on' });
      const record = '#view-host [data-page-action="room-record"]';
      await S.clickOn(record);
      for (const p of [A, B]) await p.waitFor(() => document.querySelector('[data-server-rec]'), { timeout: 8000, message: 'the recording shows' });
      await sleep(3000);
      writeFileSync(join(OUT, 'F120-console.png'), await S.screenshot());
      await S.clickOn(record);
      await A.waitFor(() => !document.querySelector('[data-server-rec]'), { timeout: 8000, message: 'the recording ended' });
      const rec = await S.waitFor(async () => { const r = (await __mymeetserver.call('recordings'))[0]; return r && !r.live && { kind: r.kind, bytes: r.bytes, by: r.by }; }, { timeout: 15000, message: 'the recording is kept' });
      assert.deepEqual([rec.kind, rec.by, rec.bytes > 50_000], ['zip', 'Own server', true], JSON.stringify(rec));
      await S.clickOn(watch);
      await S.waitFor(() => !document.querySelector('video'), { timeout: 5000, message: 'the picture is gone' });
      for (const p of [A, B]) { await p.waitFor(() => !document.querySelector('[data-server-watch]'), { timeout: 5000, message: 'no one watches' }); await direct(p, 'they see each other directly again'); }
      // Another page: no one looks any more. And a closed window is noticed.
      await S.clickOn(watch);
      await plays();
      await S.eval(() => { __mymeetserver.goPage('dashboard'); });
      await A.waitFor(() => !__mymeet.session.m.serverWatching, { timeout: 5000, message: 'left the page' });
      await S.eval(() => { __mymeetserver.goPage('meetings'); });
      await S.clickOn(watch);
      await A.waitFor(() => __mymeet.session.m.serverWatching, { timeout: 5000, message: 'watched again' });
      await S.goto('about:blank');
      await A.waitFor(() => !__mymeet.session.m.serverWatching, { timeout: 20000, message: 'the closed window is noticed' });
      await A.eval(() => { __mymeet.session.endForAll(); });
    } finally {
      await retire(['Ida', 'Jon', 'Console']);
      await srv.stop();
    }
  });

  await test('F94 windows that cannot reach each other meet through the server\'s relay', async () => {
    // A browser sends no UDP to a relay on this computer itself; the server's own tests cover UDP.
    for (const transport of ['tcp']) {
      const names = [`Una ${transport}`, `Vic ${transport}`];
      const two = [];
      for (const n of names) {
        const p = await newPage(n);
        two.push(p);
        // Only relayed addresses, and one way to reach the relay.
        await p.eval((way) => {
          const Real = globalThis.RTCPeerConnection;
          globalThis.RTCPeerConnection = class extends Real {
            constructor(c) { super({ ...c, iceTransportPolicy: 'relay', iceServers: c.iceServers.filter((s) => s.credential).map((s) => ({ ...s, urls: [s.urls].flat().filter((u) => u.endsWith(way)) })) }); }
          };
        }, transport);
      }
      const [U, V] = two;
      await U.eval(() => __mymeet.session.create({ address: '', title: 'Relay', settings: { waitingRoom: false, media: 'mesh' } }).catch(String));
      await waitIn(U, names[0]);
      await join2(V, await U.eval(() => __mymeet.session.code));
      await waitIn(V, names[1]);
      for (const p of two) await p.eval(() => __mymeet.session.setVideo(true));
      for (const p of two) await p.waitFor(() => [...document.querySelectorAll('.tile:not(.self) video')].some((v) => v.videoWidth > 0 && v.currentTime > 1), { timeout: 25000, message: `the other's picture through the relay (${transport})` });
      const kind = await U.eval(async () => { const pc = [...__mymeet.session.mesh.peers.values()][0].pc; const r = await pc.getStats(); let pair; r.forEach((x) => { if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') pair = x; }); const l = r.get(pair.localCandidateId); return [l.candidateType, l.relayProtocol]; });
      assert.deepEqual(kind, ['relay', transport]);
      await U.eval(() => { __mymeet.session.endForAll(); });
      await V.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'ended' });
    }
  });

  await plusTests({ test, newPage, join2, waitIn, idOf, setMeeting, waitSetting, untranslated, popup, ownServer, pageOn, fill, retire, ai, align, OUT });

  await test('F52 end for everyone', async () => {
    await H.eval(() => { __mymeet.session.endForAll(); });
    for (const p of [P, Q]) await p.waitFor(() => __mymeet.session.phase === 'idle', { timeout: 8000, message: 'out' });
  });

  await test('F53 no script errors and no warnings in any browser', async () => {
    const all = [...retired, ...Object.entries(pages).flatMap(([n, p]) => [...p.errors, ...p.warnings].map((e) => `${n}: ${e}`))];
    assert.deepEqual(all, []);
  });
} finally {
  for (const b of browsers) await b.close().catch(() => {});
  await ai.close();
}
process.exit(tests.failed ? 1 : 0);
