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
  return { expect, send: (v) => ws.send(JSON.stringify(v)), async hello() { await ready; ws.send(JSON.stringify({ t: 'hello', name, device })); await expect('welcome'); } };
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

const browser = await launchBrowser(process.env.MYMEET_BROWSER);
const page = await browser.page();
await page.size(1280, 800);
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
    for (const id of ['dashboard', 'meetings', 'connections', 'scheduled', 'history', 'recordings', 'users', 'server', 'security', 'limits', 'network', 'storage', 'phone', 'mail', 'integrations', 'ai', 'startup']) {
      await run(`page:${id}`);
      await page.waitFor((p) => document.querySelector(`.page[data-page="${p}"]`), { message: id }, id);
      if (id === 'meetings') {
        await page.eval((c) => document.querySelector(`.meeting-row[data-value="${c}"] .name-cell`)?.click(), code);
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
