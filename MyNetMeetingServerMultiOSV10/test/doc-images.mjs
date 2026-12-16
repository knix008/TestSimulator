// The documents' pictures (gui/doc/images/ko/*.webp, gui/doc/images/en/*.webp): the admin console of a
// throw-away server (`cargo xtask shots` starts it) with two meetings going on, a booking and a past
// meeting, in each language. WebP keeps them small: the server carries the documents inside.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './cdp.mjs';

const BASE = process.env.MYMEET_BASE;
const PASSWORD = process.env.MYMEET_ADMIN_PASSWORD;
const DOC = join(dirname(fileURLToPath(import.meta.url)), '..', 'gui', 'doc', 'images');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sockets = [];
function person(name, device = 'desktop') {
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws`);
  sockets.push(ws);
  const inbox = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  const expect = async (t) => { for (let i = 0; i < 100; i += 1) { const k = inbox.findIndex((m) => m.t === t); if (k >= 0) return inbox.splice(k, 1)[0]; await sleep(80); } throw new Error(`${name}: no ${t} (${JSON.stringify(inbox.find((m) => m.t === 'error') ?? inbox.map((m) => m.t))})`); };
  const ready = new Promise((resolve) => { ws.onopen = resolve; });
  return { expect, send: (v) => ws.send(JSON.stringify(v)), async hello() { await ready; ws.send(JSON.stringify({ t: 'hello', name, device })); return expect('welcome'); } };
}

// A past meeting (for History), then two going on and a booking.
const past = person('Mina Park');
await past.hello();
past.send({ t: 'create', title: 'Design review' });
await past.expect('created');
await sleep(1200);
past.send({ t: 'end' });
await sleep(300);
const host = person('Mina Park');
await host.hello();
host.send({ t: 'create', title: 'Weekly sync' });
const { code } = await host.expect('created');
for (const [name, device] of [['Alex Kim', 'web'], ['Jordan Lee', 'desktop'], ['Sam Choi', 'web']]) {
  const p = person(name, device);
  await p.hello();
  p.send({ t: 'join', code: code.replace(/-/g, '') });
  await p.expect('joined');
}
const other = person('Riley Han');
await other.hello();
other.send({ t: 'create', title: 'Support desk' });
await other.expect('created');
other.send({ t: 'schedule', title: 'Quarterly planning', start: Date.now() + 2 * 86_400_000, minutes: 60, repeat: 'none' });
await sleep(500);

// Two users for the Users page.
const admin = async (cmd, args, token) => { const r = await (await fetch(`${BASE}/api/admin/${cmd}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) }, body: JSON.stringify(args) })).json(); if (r.error) throw new Error(`${cmd}: ${r.error}`); return r; };
const { token } = await admin('login', { user: 'admin', password: PASSWORD });
await admin('addUser', { login: 'mina', name: 'Mina Park', email: 'mina@example.org', password: 'example-pass' }, token);
await admin('addUser', { login: 'alex', name: 'Alex Kim', email: '', password: 'example-pass' }, token);

// Two groups with policies, and a survey with answers.
const users = (await admin('users', {}, token)).ok;
const ids = Object.fromEntries(users.map((u) => [u.login, u.id]));
await admin('saveGroup', { name: 'Sales', members: [ids.mina, ids.alex], policy: { settings: { waitingRoom: true, share: 'hosts' }, live: false, maxPeople: 50 } }, token);
await admin('saveGroup', { name: 'Trainees', members: [ids.alex], policy: { cloudRecord: false, dialOut: false, maxMinutes: 60, twoFactor: true } }, token);
const asker = person('Mina Park');
await asker.hello();
asker.send({ t: 'create', title: 'Design review', settings: { waitingRoom: false, survey: { title: 'How was the review?', questions: [{ id: 1, kind: 'rating', text: 'Was the meeting useful?', required: true }, { id: 2, kind: 'choice', text: 'Again next month?', options: ['Yes', 'No'] }, { id: 3, kind: 'text', text: 'Anything else to say?' }] } } });
const review = (await asker.expect('created')).code;
const answers = [['Alex Kim', { 1: 5, 2: [0], 3: 'The sketches helped a lot.' }], ['Jordan Lee', { 1: 4, 2: [0] }], ['Sam Choi', { 1: 3, 2: [1], 3: 'A little shorter next time.' }]];
for (const [name, values] of answers) {
  const p = person(name);
  await p.hello();
  p.send({ t: 'join', code: review.replace(/-/g, '') });
  await p.expect('joined');
  p.send({ t: 'leave' });
  const { ticket } = await p.expect('survey');
  p.send({ t: 'surveyAnswer', ticket, values, anonymous: false });
  await p.expect('surveyThanks');
}
asker.send({ t: 'end' });
await sleep(300);

const browser = await launchBrowser(process.env.MYMEET_BROWSER);
const page = await browser.page();
await page.size(1280, 800);
// Clips and documents people put here (the film is made by this browser), and a hold on one of them.
const film = Buffer.from(await page.eval(async () => {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
  const g = c.getContext('2d');
  let n = 0;
  const draw = setInterval(() => { g.fillStyle = `hsl(${n += 5} 60% 45%)`; g.fillRect(0, 0, 640, 360); }, 50);
  const r = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm;codecs=vp8' });
  const parts = [];
  r.ondataavailable = (e) => parts.push(e.data);
  const ended = new Promise((done) => { r.onstop = done; });
  r.start();
  await new Promise((done) => setTimeout(done, 2500));
  r.stop();
  await ended;
  clearInterval(draw);
  return btoa([...new Uint8Array(await new Blob(parts).arrayBuffer())].map((b) => String.fromCharCode(b)).join(''));
}), 'base64');
for (const [i, [name, clips, docs]] of [['Mina Park', [['How to book a room', true, false], ['Design review in two minutes', false, true]], [['Second quarter release', 'edit'], ['Interview notes', '']]], ['Alex Kim', [['The new start page', false, false]], [['Weekly sync agenda', 'view']]]].entries()) {
  const p = person(name);
  const { token: key } = await p.hello();
  p.send({ t: 'team', op: 'open', secret: String(i + 1).repeat(64), name });
  await p.expect('team');
  for (const [title, everyone, link] of clips) {
    const r = await (await fetch(`${BASE}/clips?title=${encodeURIComponent(title)}`, { method: 'POST', headers: { 'X-Meet-Token': key, 'Content-Type': 'video/webm' }, body: film })).json();
    if (r.error) throw new Error(`clip: ${r.error}`);
    p.send({ t: 'clip', op: 'share', id: r.id, everyone, link, members: [] });
    await p.expect('clip');
  }
  for (const [title, everyone] of docs) {
    p.send({ t: 'doc', op: 'create', title, text: [{ i: `${title}\n` }, { i: 'What we decided, and who does what until Friday.\n' }] });
    let made = null;
    while (made?.op !== 'created') made = await p.expect('doc');
    if (everyone) p.send({ t: 'doc', op: 'share', id: made.doc.id, everyone, members: {} });
  }
}
await sleep(300);
const held = (await admin('docs', {}, token)).ok.find((d) => d.title === 'Interview notes');
await admin('addHold', { kind: 'doc', target: held.id, reason: 'Case 2026-12' }, token);

const run = (c) => page.eval((x) => { void globalThis.__mymeetserver.run(x); }, c);
// This computer's own folders are nobody's business in a guide.
const tidy = () => page.eval(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (/[A-Z]:[\\/]Users[\\/]|\/(home|Users)\//.test(w.currentNode.data)) w.currentNode.data = /mymeet\.db$/.test(w.currentNode.data) ? 'C:\\MyNetMeetingServer\\mymeet.db' : 'C:\\MyNetMeetingServer'; });
const shot = async (dir, name) => { await sleep(500); await tidy(); const r = await page.send('Page.captureScreenshot', { format: 'webp', quality: 82 }); writeFileSync(join(dir, `${name}.webp`), Buffer.from(r.data, 'base64')); console.log(`  gui/doc/images/${dir.slice(DOC.length + 1).replace(/\\/g, '/')}/${name}.webp`); };

try {
  for (const language of ['ko', 'en']) {
    const dir = join(DOC, language);
    mkdirSync(dir, { recursive: true });
    await page.goto(`${BASE}/admin/`);
    await page.eval((l) => { localStorage.setItem('mynetmeetingserver.settings.v1', JSON.stringify({ language: l, theme: 'light', showStartPage: true, showWelcome: false })); sessionStorage.clear(); }, language);
    await page.goto(`${BASE}/admin/`);
    await page.waitFor(() => document.querySelector('.login-card input'), { message: 'login' });
    await shot(dir, 'login');
    await page.eval((pw) => { const f = document.querySelector('.login-card'); f.user.value = 'admin'; f.password.value = pw; f.requestSubmit(); }, PASSWORD);
    await page.waitFor(() => document.querySelector('#toolbar'), { message: 'logged in' });
    await page.waitFor(() => (globalThis.__mymeetserver.state.meetings ?? []).length >= 2, { timeout: 15000, message: 'meetings' });
    await shot(dir, 'start');
    for (const id of ['dashboard', 'meetings', 'connections', 'scheduled', 'history', 'recordings', 'users', 'groups', 'surveys', 'content', 'server', 'security', 'limits', 'network', 'storage', 'retention', 'phone', 'mail', 'integrations', 'ai', 'startup']) {
      await run(`page:${id}`);
      await page.waitFor((p) => document.querySelector(`.page[data-page="${p}"]`), { message: id }, id);
      if (id === 'meetings') {
        await page.eval((c) => document.querySelector(`.meeting-row[data-value="${c}"] .name-cell`)?.click(), code);
      }
      if (id === 'surveys') {
        await page.waitFor(() => document.querySelector('[data-page-action="survey-open"]'), { message: 'the survey' });
        await page.eval(() => { document.querySelector('[data-page-action="survey-open"]').click(); });
        await page.waitFor(() => document.querySelector('.survey-answers'), { message: 'its answers' });
      }
      if (id === 'storage') await page.eval(() => document.querySelector('[data-field="dbKind"]')?.closest('.card, section')?.scrollIntoView({ block: 'start' }));
      await shot(dir, id);
    }
    await run('adminPassword');
    await page.waitFor(() => document.querySelector('.popup [data-f="current"]'));
    await shot(dir, 'admin-password');
    await page.eval(() => document.querySelector('.popup [data-action="close"]')?.click());
  }
} finally {
  await browser.close();
  for (const s of sockets) try { s.close(); } catch { /* closed */ }
}
process.exit(0);
