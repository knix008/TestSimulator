// The browser admin console (/admin) of a real headless server, in a headless browser, driven with real
// clicks and typing: the login, every page (nothing untranslated, nothing clipped, buttons in line),
// every setting changed in the GUI and read back from the server, the secrets, live meetings (made
// over the server's WebSocket by this script) watched, ended and their people removed.
// `cargo xtask test --only web` starts the server (tasks::test_server) and passes MYMEET_BASE,
// MYMEET_BROWSER and MYMEET_ADMIN_PASSWORD.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, suite } from './cdp.mjs';

const BASE = process.env.MYMEET_BASE;
const PASSWORD = process.env.MYMEET_ADMIN_PASSWORD;
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'test-results');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { test } = suite();
const align = readFileSync(join(HERE, 'align.mjs'), 'utf8').replace(/^export /gm, '');
const PAGES = ['dashboard', 'meetings', 'connections', 'scheduled', 'history', 'recordings', 'surveys', 'content', 'users', 'groups', 'server', 'security', 'limits', 'network', 'storage', 'retention', 'phone', 'mail', 'integrations', 'ai', 'startup'];

// ───────── the server's API, as this script (a second admin) sees it
let token = '';
async function api(cmd, args = {}) {
  const r = await fetch(`${BASE}/api/admin/${cmd}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token }, body: JSON.stringify(args) });
  return r.json();
}

// ───────── people in meetings: WebSocket clients of the meeting protocol
const sockets = [];
function person(name, device = 'desktop') {
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws`);
  sockets.push(ws);
  const inbox = [];
  const waiters = [];
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    const i = waiters.findIndex((w) => w.t === msg.t);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg); else inbox.push(msg);
  };
  const expect = (t, ms = 8000) => {
    const i = inbox.findIndex((m) => m.t === t);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => { waiters.push({ t, resolve }); setTimeout(() => reject(new Error(`${name}: no ${t}`)), ms); });
  };
  const ready = new Promise((resolve) => { ws.onopen = resolve; });
  return {
    ws, expect, closed: new Promise((resolve) => { ws.onclose = resolve; }),
    async hello() { await ready; ws.send(JSON.stringify({ t: 'hello', name, device })); await expect('welcome'); },
    send: (v) => ws.send(JSON.stringify(v)),
  };
}

// ───────── the browser
const browser = await launchBrowser(process.env.MYMEET_BROWSER);
const page = await browser.page();
await page.size(1400, 900);
await page.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
const errors = [];
await page.send('Runtime.enable');
page.listeners.push((m) => {
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url ?? '')) errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
});

const key = async (k, code = k === 'Enter' ? 13 : 0, modifiers = 0) => {
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, windowsVirtualKeyCode: code, modifiers });
  if (k === 'Enter') await page.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, windowsVirtualKeyCode: code, modifiers });
};
/** Clicks a field, selects what is in it and types the new text (Enter after it for steppers). */
async function fill(selector, text, { enter = false } = {}) {
  await page.clickOn(selector);
  await page.eval((s) => { const el = document.querySelector(s); el.focus(); el.select?.(); }, selector);
  await page.type(String(text));
  if (enter) await key('Enter');
  await sleep(60);
}
const go = async (id) => {
  if (await page.eval(() => !!document.querySelector('[data-start="open-main"]')?.getClientRects().length)) {
    await page.clickOn('[data-start="open-main"]');
    await page.waitFor(() => document.querySelector('#left-panel [data-command^="page:"]')?.getClientRects().length, { message: 'the left panel' });
    await sleep(1500); // the screen change lies over the page until it ends
  }
  await page.clickOn(`#left-panel .panel-rail [data-command="page:${id}"]`);
  await page.waitFor((p) => document.querySelector(`.page[data-page="${p}"]`), { message: `page ${id}` }, id);
  await sleep(150);
};
const apply = async () => {
  await page.clickOn('.page-foot [data-command="apply"]');
  try {
    await page.waitFor(() => !document.querySelector('.page-foot.dirty'), { message: 'applied' });
  } catch {
    const why = await page.eval(() => JSON.stringify({ notice: globalThis.__mymeetserver.state.notice, draft: globalThis.__mymeetserver.state.draft }));
    throw new Error(`not applied: ${why}`);
  }
};
const confirmYes = async () => {
  await page.clickOn('[data-confirm="yes"]');
  await page.waitFor(() => !document.querySelector('[data-confirm="yes"]'));
};
/** Text on screen that looks like a translation key nobody translated ("card.status"). */
const untranslated = () => page.eval(() => {
  const out = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || el.closest('script, style, .log-list, textarea, code, .mono, [data-text-view]') || !el.getClientRects().length) continue;
    for (const m of n.textContent.matchAll(/\b[a-z][a-zA-Z]+\.[a-z][a-zA-Z]+(?:\.[a-zA-Z]+)*\b/g)) if (!/\.(js|css|txt|webm|mp4|png|local|lan|com|net|org|example)$/.test(m[0])) out.add(m[0]);
  }
  for (const el of document.querySelectorAll('[title], [aria-label], [placeholder]')) {
    for (const v of [el.title, el.getAttribute('aria-label'), el.placeholder]) if (v && /^[a-z][a-zA-Z]+\.[a-z][a-zA-Z.]+$/.test(v)) out.add(v);
  }
  return [...out];
});
/** Buttons and fields of the bars that do not fit in them. */
const clipped = () => page.eval(() => {
  const out = [];
  for (const row of document.querySelectorAll('#toolbar, #menubar, .bottom-tabbar, .panel-header, .page-foot, .page-card > h3, .fold-section > h3')) {
    if (!row.getClientRects().length) continue;
    const box = row.getBoundingClientRect();
    for (const b of row.querySelectorAll('button, .search-box, select')) {
      const r = b.getBoundingClientRect();
      if (r.width && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${row.id || row.className}: ${b.dataset.command ?? b.title ?? b.textContent.trim()}`);
    }
  }
  return out;
});

try {
  await test('the console asks for the admin ID and password, refuses a wrong one and logs in with the right one', async () => {
    await page.goto(`${BASE}/admin/`);
    await page.waitFor(() => document.querySelector('.login-card input[name="password"]'), { message: 'login screen' });
    await fill('.login-card input[name="user"]', 'admin');
    await fill('.login-card input[name="password"]', 'wrong');
    await key('Enter');
    await page.waitFor(() => { const e = document.querySelector('.login-card [data-error]'); return e && !e.hidden && e.textContent.trim(); }, { message: 'the error' });
    await fill('.login-card input[name="password"]', PASSWORD);
    await key('Enter');
    await page.waitFor(() => document.querySelector('#toolbar') && !document.querySelector('.login-card'), { message: 'logged in' });
    token = await page.eval(() => sessionStorage.getItem('mynetmeetingserver.adminToken'));
    // The wrong password's 401 is the browser's own console line: expected here.
    errors.length = 0;
    assert.ok(token, 'the token is kept for this tab');
  });

  await test('the start screen shows the server running, its join address and the quick actions', async () => {
    await page.waitFor(() => document.querySelector('[data-start-card="server"], .start-server'), { message: 'start screen' });
    const text = await page.eval(() => document.body.innerText);
    assert.ok(text.includes(new URL(BASE).port), 'the port');
    assert.deepEqual(await untranslated(), []);
    assert.deepEqual(errors, []);
    writeFileSync(join(OUT, 'web-start.png'), await page.screenshot());
  });

  await test('people join meetings over the WebSocket: the dashboard and the meetings page show them', async () => {
    // Only people with an account start meetings (the default): the console adds one, the host signs in.
    const added = await api('addUser', { login: 'host-a', name: 'Host A', password: 'secret12', role: 'user' });
    assert.equal(added.ok?.login, 'host-a', JSON.stringify(added));
    const host = person('Host A');
    await host.hello();
    host.send({ t: 'create', title: 'Refused' });
    assert.equal((await host.expect('error')).code, 'account.required', 'no account, no meeting');
    host.send({ t: 'account', op: 'signIn', login: 'host-a', password: 'secret12' });
    assert.ok((await host.expect('account')).token, 'signed in');
    host.send({ t: 'create', title: 'Weekly sync' });
    const { code } = await host.expect('created');
    await host.expect('joined');
    const guest = person('Guest B', 'web');
    await guest.hello();
    guest.send({ t: 'join', code: code.replace(/-/g, '') });
    await guest.expect('joined');
    globalThis.meeting = { code, host, guest };
    await go('dashboard');
    await page.waitFor((c) => document.body.innerText.includes(c), { timeout: 15000, message: 'the meeting on the dashboard' }, code);
    await go('meetings');
    await page.waitFor(() => document.querySelectorAll('.list-table.people .list-row').length === 2, { timeout: 15000, message: 'two people' });
    const names = await page.eval(() => [...document.querySelectorAll('.list-table.people .name-cell b')].map((b) => b.textContent));
    assert.deepEqual(names.sort(), ['Guest B', 'Host A']);
    await go('connections');
    await page.waitFor(() => document.querySelectorAll('.list-table.connections .list-row').length >= 2, { message: 'connections' });
  });

  await test('choosing a meeting shows it in the right panel; removing a person disconnects them', async () => {
    const { code, guest } = globalThis.meeting;
    await go('meetings');
    await page.clickOn(`.meeting-row[data-value="${code}"] .name-cell`);
    await page.waitFor((c) => document.querySelector('#right-panel')?.innerText.includes(c), { message: 'details' }, code);
    assert.deepEqual(await page.eval(() => [document.querySelectorAll('video').length, document.querySelector('#view-host [data-page-action="room-watch"]').disabled]), [0, false], 'the list alone, and the button for the picture');
    const kick = await page.eval(() => [...document.querySelectorAll('.list-table.people .list-row')].findIndex((r) => r.innerText.includes('Guest B')));
    await page.clickOn(`.list-table.people .list-row:nth-child(${kick + 2}) [data-page-action="kick"]`);
    await confirmYes();
    await Promise.race([guest.closed, guest.expect('forced').catch(() => null), sleep(8000)]);
    await page.waitFor(() => document.querySelectorAll('.list-table.people .list-row').length === 1, { timeout: 15000, message: 'one person left' });
  });

  await test('right-click menus of the program\'s own: a meeting\'s row, the toolbar, the panels, a text field', async () => {
    await page.eval(() => { globalThis.__ctx = []; addEventListener('contextmenu', (e) => __ctx.push(e.defaultPrevented)); });
    const right = async (selector) => {
      await page.eval(() => { __ctx.length = 0; });
      const at = await page.waitFor((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r?.width && { x: r.left + Math.min(r.width / 2, 90), y: r.top + Math.min(r.height / 2, 300) }; }, { message: selector }, selector);
      await page.click(at.x, at.y, { button: 'right' });
      const menu = await page.waitFor(() => { const m = document.querySelector('.popup-menu'); const r = m?.getBoundingClientRect(); return r && { labels: [...m.querySelectorAll('.menu-item .menu-label')].map((x) => x.textContent), inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; }, { message: `the menu of ${selector}` });
      assert.deepEqual(await page.eval(() => __ctx), [true], `the system's own menu does not open on ${selector}`);
      assert.ok(menu.inside, `the menu of ${selector} is inside the window`);
      assert.ok(menu.labels.length && menu.labels.every((l) => l && !/^[a-z]+\.[\w.]+$/i.test(l)), `${selector}: ${menu.labels.join()}`);
      return menu.labels;
    };
    const esc = async () => { await page.eval(() => { document.querySelector('.menu-shield')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); }); await page.waitFor(() => !document.querySelector('.popup-menu'), { message: 'closed' }); };
    await go('meetings');
    const row = await right('.list-table.meetings .list-row');
    assert.ok(row.length >= 4, row.join());
    writeFileSync(join(OUT, 'web-context-menu.png'), await page.screenshot());
    await esc();
    for (const place of ['#toolbar', '#left-panel', '#right-panel', '#bottom-panel', '#statusbar', '.page[data-page]']) { await right(place); await esc(); }
    await go('server');
    assert.equal((await right('.page input[type="text"]')).length, 6);
    await esc();
    await go('meetings');
  });

  await test('ending a meeting from the console ends it for everyone in it', async () => {
    const { code, host } = globalThis.meeting;
    await page.clickOn(`.meeting-row[data-value="${code}"] [data-page-action="end-meeting"]`);
    await confirmYes();
    const forced = await host.expect('forced');
    assert.match(forced.action, /^ended/);
    await page.waitFor(() => !document.querySelector('.meeting-row'), { timeout: 15000, message: 'no meetings' });
    const history = await api('history');
    assert.ok(history.ok.some((h) => h.code === code), 'the meeting is in the history');
    await go('history');
    await page.waitFor((c) => document.body.innerText.includes(c), { message: 'history row' }, code);
  });

  for (const id of PAGES) {
    await test(`page "${id}": drawn, translated, nothing clipped, buttons in line (ko and en)`, async () => {
      for (const language of ['ko', 'en']) {
        await page.eval((l) => { if (document.documentElement.lang !== l) globalThis.__mymeetserver.run('language'); }, language);
        await go(id);
        assert.deepEqual(await untranslated(), [], language);
        assert.deepEqual(await clipped(), [], language);
        const problems = await page.eval(`(() => { ${align}; return alignmentProblems('.page-card, .page-foot'); })()`);
        assert.deepEqual(problems, [], language);
      }
      assert.deepEqual(errors, []);
      writeFileSync(join(OUT, `web-${id}.png`), await page.screenshot());
    });
  }

  await test('server page: the name and LAN discovery changed in the GUI reach the server', async () => {
    await go('server');
    await fill('[data-field="name"]', 'Room server');
    await page.clickOn('[data-field="discovery"] + .switch');
    await apply();
    const cfg = (await api('config')).ok;
    assert.equal(cfg.name, 'Room server');
    assert.equal(cfg.discovery, false);
  });

  await test('limits page: people, meetings, length and file size typed in the steppers reach the server', async () => {
    await go('limits');
    await fill('[data-stepper="maxParticipants"] .stepper-value', '25', { enter: true });
    await fill('[data-stepper="maxMeetings"] .stepper-value', '12', { enter: true });
    await fill('[data-stepper="maxMinutes"] .stepper-value', '90', { enter: true });
    await page.clickOn('[data-stepper="maxFileMb"] [data-step-dir="1"]');
    await apply();
    const cfg = (await api('config')).ok;
    assert.deepEqual([cfg.maxParticipants, cfg.maxMeetings, cfg.maxMinutes, cfg.maxFileMb], [25, 12, 90, 101]);
  });

  await test('security page: who may start meetings and the creation password', async () => {
    await go('security');
    await page.eval(() => { const s = document.querySelector('[data-field="createPolicy"]'); s.value = 'password'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await apply();
    assert.equal((await api('config')).ok.createPolicy, 'password');
    await page.clickOn('[data-page-action="secret"][data-value="create"]');
    await fill('[data-pw="a"]', 'make-1');
    await fill('[data-pw="b"]', 'make-2');
    await page.clickOn('[data-ok]');
    await page.waitFor(() => document.querySelector('.popup-error:not([hidden])'), { message: 'the mismatch' });
    await fill('[data-pw="b"]', 'make-1');
    await page.clickOn('[data-ok]');
    await page.waitFor(() => !document.querySelector('[data-pw]'), { message: 'saved' });
    await page.waitFor(async () => true);
    assert.equal((await api('config')).ok.createPasswordSet, true);
  });

  await test('network page: an ICE server added, filled in and applied', async () => {
    await go('network');
    await page.clickOn('[data-page-action="add-ice"]');
    await fill('[data-field="iceServers.0.urls"]', 'turn:relay.example:3478 turns:relay.example:5349');
    await fill('[data-field="iceServers.0.username"]', 'relay-user');
    await fill('[data-field="iceServers.0.credential"]', 'relay-pass');
    await apply();
    const ice = (await api('config')).ok.iceServers;
    assert.deepEqual(ice[0].urls, ['turn:relay.example:3478', 'turns:relay.example:5349']);
    assert.equal(ice[0].username, 'relay-user');
    await go('network');
    await page.clickOn('[data-page-action="remove-ice"]');
    await apply();
    assert.deepEqual((await api('config')).ok.iceServers, []);
  });

  await test('storage page: how long chat files and recordings are kept, and their space', async () => {
    await go('storage');
    await fill('[data-stepper="keepFilesHours"] .stepper-value', '48', { enter: true });
    await fill('[data-stepper="maxRecordingsGb"] .stepper-value', '3', { enter: true });
    await fill('[data-stepper="maxClipMb"] .stepper-value', '50', { enter: true });
    await page.clickOn('[data-field="docs"] + .switch');
    await apply();
    const cfg = (await api('config')).ok;
    assert.deepEqual([cfg.keepFilesHours, cfg.maxRecordingsGb, cfg.maxClipMb, cfg.docs, cfg.clips], [48, 3, 50, false, true]);
    // (In the page too: what it applies later carries every setting.)
    await page.clickOn('[data-field="docs"] + .switch');
    await apply();
    assert.equal((await api('config')).ok.docs, true);
  });

  await test('storage page: the database card shows SQLite in use, tests a connection and shows each engine\'s settings', async () => {
    await go('storage');
    await page.waitFor(() => /SQLite 3\./.test(document.querySelector('[data-db-state]')?.textContent ?? ''), { message: 'SQLite in use' });
    await page.clickOn('[data-page-action="db-test"]');
    // The badge and the notice both name the version.
    await page.waitFor(() => (document.body.innerText.match(/SQLite 3\.\d+\.\d+/g) ?? []).length >= 2, { message: 'the test result' });
    for (const kind of ['mysql', 'mariadb', 'postgres', 'mssql']) {
      await page.eval((k) => { const s = document.querySelector('[data-field="dbKind"]'); s.value = k; s.dispatchEvent(new Event('change', { bubbles: true })); }, kind);
      await page.waitFor((k) => document.querySelector(`[data-field="dbConnections.${k}.host"]`) && document.querySelector(`[data-field="dbConnections.${k}.password"]`)?.type === 'password', { message: `${kind} fields` }, kind);
    }
    // A database that is not there: Apply is refused and SQLite stays in use.
    await fill('[data-field="dbConnections.mssql.host"]', '127.0.0.1');
    await fill('[data-stepper="dbConnections.mssql.port"] .stepper-value', '1', { enter: true });
    await page.clickOn('[data-command="apply"]');
    await page.waitFor(() => /Could not connect to the database|데이터베이스에 연결하지 못했습니다/.test(document.body.innerText), { timeout: 20000, message: 'refused' });
    const status = (await api('database')).ok;
    assert.equal(status.kind, 'sqlite', JSON.stringify(status));
    assert.equal((await api('config')).ok.dbKind, 'sqlite', 'the setting is put back');
    assert.ok(status.records.includes('accounts.json'), 'the accounts are in the database');
    await page.clickOn('[data-command="revert"]');
    errors.length = 0;
  });

  await test('phone page: SIP number, address and RTP ports; a reversed range is refused before Apply', async () => {
    await go('phone');
    await fill('[data-stepper="sipPort"] .stepper-value', '5062', { enter: true });
    await fill('[data-field="sipNumber"]', '+1 555 0100');
    await fill('[data-field="sipAddress"]', '203.0.113.5');
    await fill('[data-stepper="rtpPortMin"] .stepper-value', '41000', { enter: true });
    await fill('[data-stepper="rtpPortMax"] .stepper-value', '40000', { enter: true });
    await page.clickOn('.page-foot [data-command="apply"]');
    await sleep(300);
    assert.ok(await page.eval(() => !!document.querySelector('.page-foot.dirty')), 'still not applied');
    assert.equal((await api('config')).ok.rtpPortMin, 0);
    await fill('[data-stepper="rtpPortMax"] .stepper-value', '41100', { enter: true });
    await apply();
    const cfg = (await api('config')).ok;
    assert.deepEqual([cfg.sipPort, cfg.sipNumber, cfg.sipAddress, cfg.rtpPortMin, cfg.rtpPortMax], [5062, '+1 555 0100', '203.0.113.5', 41000, 41100]);
  });

  await test('AI page: address, model and the key (never shown again); the service is tried', async () => {
    await go('ai');
    await fill('[data-field="aiUrl"]', 'http://127.0.0.1:9/v1');
    await fill('[data-field="aiModel"]', 'test-model');
    await apply();
    await page.clickOn('[data-page-action="secret"][data-value="aiKey"]');
    await fill('[data-pw="a"]', 'sk-test');
    await page.clickOn('[data-ok]');
    await page.waitFor(() => !document.querySelector('[data-pw]'));
    const cfg = (await api('config')).ok;
    assert.deepEqual([cfg.aiUrl, cfg.aiModel, cfg.aiKeySet], ['http://127.0.0.1:9/v1', 'test-model', true]);
    assert.ok(!JSON.stringify(cfg).includes('sk-test'));
    await page.clickOn('[data-page-action="test-ai"]');
    await page.waitFor(() => document.querySelector('[data-ai-result]')?.textContent.trim(), { timeout: 20000, message: 'a result' });
    // Nothing answers at that address: the refusal is what this test wants.
    await sleep(200);
    for (let i = errors.length - 1; i >= 0; i -= 1) if (errors[i].includes('/api/admin/testAi')) errors.splice(i, 1);
  });

  await test('Defaults puts the page\'s settings back; Revert throws a change away', async () => {
    await go('limits');
    await page.clickOn('.page-foot [data-command="defaultsPage"]');
    await confirmYes();
    await apply();
    assert.equal((await api('config')).ok.maxParticipants, 50);
    await fill('[data-stepper="maxParticipants"] .stepper-value', '9', { enter: true });
    await page.clickOn('.page-foot [data-command="revert"]');
    await page.waitFor(() => !document.querySelector('.page-foot.dirty'));
    assert.equal(await page.eval(() => document.querySelector('[data-stepper="maxParticipants"] .stepper-value').value), '50');
  });

  await test('the lists keep their buttons in sight when the page is narrow (users, webhooks, API keys, cluster)', async () => {
    const user = (await api('addUser', { login: 'narrow', name: 'A user with quite a long name', email: 'a.long.address@example.org', password: 'example-pass' })).ok;
    const made = (await api('createApiKey', { name: 'The booking system', scope: 'read' })).ok;
    await page.eval(() => location.reload());
    await sleep(500);
    await page.waitFor(() => globalThis.__mymeetserver?.state.config && document.querySelector('#toolbar'), { message: 'the console again' });
    await page.eval(() => { globalThis.__mymeetserver.run('page:dashboard'); });
    await sleep(1500); // the screen change
    try {
      for (const width of [1400, 1280, 1100, 900]) {
        await page.size(width, 900);
        for (const [id, lists] of [['users', ['users']], ['integrations', ['hooks', 'keys', 'peers']]]) {
          await go(id);
          if (id === 'users') await page.waitFor(() => document.querySelector('.users .list-row'), { message: 'the user' });
          else {
            await page.clickOn('[data-page-action="add-webhook"]');
            await page.clickOn('[data-page-action="add-peer"]');
            await page.waitFor(() => document.querySelector('.keys .list-row') && document.querySelector('.hooks .list-row') && document.querySelector('.peers .list-row'), { message: 'a row in each list' });
          }
          const out = await page.eval((names) => names.flatMap((n) => { const t = document.querySelector(`.list-table.${n}`); const box = t.getBoundingClientRect(); return [...t.querySelectorAll('.list-row button, .list-row input')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.right > box.right + 1; }).map((b) => `${n} (${Math.round(box.width)}): ${b.title || b.dataset.field}`); }), lists);
          assert.deepEqual(out, [], `window ${width}`);
          if (id === 'integrations') await page.clickOn('.page-foot [data-command="revert"]');
        }
      }
    } finally {
      await page.size(1400, 900);
      await api('deleteUser', { id: user.id });
      await api('deleteApiKey', { id: made.id });
    }
  });

  // ───────── groups, surveys, two-step sign-in, directory, provisioning

  /** The 6-digit code an authenticator app shows for a secret (RFC 6238), `step` half minutes from now. */
  const totp = (secret, step = 0) => {
    const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
    const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + step));
    const mac = createHmac('sha1', key).update(counter).digest();
    const at = mac[19] & 15;
    return String((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0');
  };
  const choose = (selector, value) => page.eval(([s, v]) => { const el = document.querySelector(s); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, [selector, value]);
  const popupGone = (kind) => page.waitFor((k) => !document.querySelector(`[data-popup="${k}"]`), { message: `${kind} closed` }, kind);

  await test('groups page: a group with a member, a feature off, limits and fixed settings, made and changed in its popup', async () => {
    const user = (await api('addUser', { login: 'group-kim', name: 'Group Kim', password: 'secret12' })).ok;
    await go('groups');
    await page.clickOn('[data-page-action="group-add"]');
    await page.waitFor(() => document.querySelector('[data-popup="group"] [data-member]'), { message: 'the popup' });
    await page.clickOn('[data-popup="group"] [data-ok]');
    await page.waitFor(() => document.querySelector('[data-popup="group"] .popup-error:not([hidden])'), { message: 'a name is needed' });
    await fill('[data-g="name"]', 'Sales');
    await fill('[data-member-search]', 'group-kim');
    assert.equal(await page.eval(() => [...document.querySelectorAll('.member-line')].filter((l) => l.getClientRects().length).length), 1, 'the search');
    await page.clickOn(`[data-member="${user.id}"]`);
    await page.clickOn('[data-g="live"] + .switch');
    await fill('[data-stepper="maxMinutes"] .stepper-value', '45', { enter: true });
    await choose('[data-fix="waitingRoom"]', 'true');
    await choose('[data-fix="chat"]', 'hosts');
    assert.deepEqual(await untranslated(), []);
    const problems = await page.eval(`(() => { ${align}; return alignmentProblems('.group-left, .group-right'); })()`);
    assert.deepEqual(problems, []);
    writeFileSync(join(OUT, 'web-group-popup.png'), await page.screenshot());
    await page.clickOn('[data-popup="group"] [data-ok]');
    await page.waitFor(() => document.querySelector('.groups .list-row'), { message: 'the group in the list' });
    const [g] = (await api('groups')).ok;
    assert.deepEqual([g.name, g.members, g.policy.live, g.policy.create, g.policy.maxMinutes, g.policy.settings], ['Sales', [user.id], false, true, 45, { waitingRoom: true, chat: 'hosts' }]);
    await page.clickOn('[data-page-action="group-edit"]');
    await page.waitFor((id) => document.querySelector(`[data-member="${id}"]`)?.checked, { message: 'its member is ticked' }, user.id);
    await choose('[data-fix="chat"]', '');
    await page.clickOn('[data-g="twoFactor"] + .switch');
    await page.clickOn('[data-popup="group"] [data-ok]');
    await popupGone('group');
    await page.waitFor(() => document.querySelectorAll('.groups .badge').length >= 4, { message: 'its policy as labels' });
    const after = (await api('groups')).ok[0];
    assert.deepEqual([after.policy.settings, after.policy.twoFactor, after.policy.maxMinutes], [{ waitingRoom: true }, true, 45]);
    await page.clickOn('[data-page-action="group-delete"]');
    await confirmYes();
    await page.waitFor(() => !document.querySelector('.groups .list-row'), { message: 'the group is gone' });
    await api('deleteUser', { id: user.id });
  });

  await test('surveys page: the answers of a meeting\'s survey, opened as bars, stars and texts, and deleted', async () => {
    const host = person('Survey host');
    await host.hello();
    await api('setConfig', { accounts: 'on', createPolicy: 'anyone' });
    host.send({ t: 'create', title: 'Asked' });
    const { code } = await host.expect('created');
    await host.expect('joined');
    host.send({ t: 'host', action: 'set', key: 'survey', value: { title: 'How was it?', questions: [{ kind: 'choice', text: 'Again?', options: ['Yes', 'No'], required: true }, { kind: 'rating', text: 'Stars' }, { kind: 'text', text: 'Words' }] } });
    const guest = person('Survey guest');
    await guest.hello();
    guest.send({ t: 'join', code });
    await guest.expect('joined');
    guest.send({ t: 'leave' });
    const asked = await guest.expect('survey');
    guest.send({ t: 'surveyAnswer', ticket: asked.ticket, values: { 1: [0], 2: 4, 3: 'Good <b>meeting</b>' }, anonymous: false });
    await guest.expect('surveyThanks');
    host.send({ t: 'host', action: 'end' });
    await go('surveys');
    await page.waitFor(() => document.querySelector('.surveys .list-row'), { timeout: 15000, message: 'the survey' });
    await page.clickOn('[data-page-action="survey-open"]');
    const words = await page.waitFor(() => document.querySelector('.survey-answers')?.innerText, { message: 'the answers' });
    for (const w of ['Again?', '1 · 100%', '4.0 / 5', 'Good <b>meeting</b>']) assert.ok(words.includes(w), `${w} in ${words}`);
    writeFileSync(join(OUT, 'web-surveys-open.png'), await page.screenshot());
    await page.clickOn('[data-page-action="survey-delete"]');
    await confirmYes();
    await page.waitFor(() => !document.querySelector('.surveys .list-row'), { message: 'gone' });
    assert.deepEqual((await api('surveys')).ok, []);
  });

  await test('content and retention pages: a document is listed; a rule shows what it would delete; a hold keeps it; lifted, it goes', async () => {
    const w = person('Keep Kim');
    await w.hello();
    const next = async (t, op) => { for (;;) { const m = await w.expect(t); if (m.op === op) return m; } };
    w.send({ t: 'team', op: 'open', secret: 'keep-kim-secret-0123456789', name: 'Keep Kim' });
    await next('team', 'state');
    w.send({ t: 'doc', op: 'create', title: 'The plan', text: [{ i: 'Hello there\n' }] });
    await next('doc', 'created');
    await go('content');
    await page.waitFor(() => /The plan/.test(document.querySelector('.docs .list-row')?.textContent ?? ''), { message: 'the document' });
    assert.deepEqual(await untranslated(), []);
    await go('retention');
    await page.waitFor(() => document.querySelector('[data-due="messages"]')?.textContent, { message: 'what is kept' });
    await fill('[data-stepper="keepHistoryDays"] .stepper-value', '30', { enter: true });
    await page.waitFor(() => document.querySelector('[data-due="history"]').classList.contains('ok'), { message: 'nothing that old' });
    await apply();
    assert.equal((await api('config')).ok.keepHistoryDays, 30);
    await page.clickOn('[data-page-action="hold-add"]');
    await page.waitFor(() => document.querySelector('[data-popup="hold"] [data-hold-list] input'), { message: 'the people' });
    await page.clickOn('[data-popup="hold"] [data-ok]');
    await page.waitFor(() => document.querySelector('[data-popup="hold"] .popup-error:not([hidden])'), { message: 'one must be chosen' });
    await choose('[data-h="kind"]', 'doc');
    await fill('[data-h="find"]', 'the plan');
    await page.clickOn('[data-hold-list] input');
    await fill('[data-h="reason"]', 'Case 12');
    assert.deepEqual(await untranslated(), []);
    writeFileSync(join(OUT, 'web-hold-popup.png'), await page.screenshot());
    await page.clickOn('[data-popup="hold"] [data-ok]');
    await popupGone('hold');
    await page.waitFor(() => /The plan[\s\S]*Case 12/.test(document.querySelector('.holds .list-row')?.textContent ?? ''), { message: 'the hold' });
    writeFileSync(join(OUT, 'web-retention.png'), await page.screenshot());
    assert.deepEqual(await untranslated(), []);
    await go('content');
    await page.waitFor(() => document.querySelector('.docs [data-page-action="doc-delete"]')?.disabled, { message: 'cannot be deleted' });
    writeFileSync(join(OUT, 'web-content.png'), await page.screenshot());
    await go('retention');
    await page.clickOn('[data-page-action="hold-lift"]');
    await confirmYes();
    await page.waitFor(() => !document.querySelector('.holds .list-row') && document.querySelectorAll('.keep-log .list-row').length >= 2, { message: 'lifted, and in the record' });
    await go('content');
    await page.waitFor(() => document.querySelector('.docs [data-page-action="doc-delete"]:not([disabled])'), { message: 'may be deleted' });
    await page.clickOn('.docs [data-page-action="doc-delete"]');
    await confirmYes();
    await page.waitFor(() => !document.querySelector('.docs .list-row'), { message: 'gone' });
    await api('setConfig', { keepHistoryDays: 0 });
  });

  await test('security page: the directory\'s settings reach the server; a directory that is not there is reported', async () => {
    await go('security');
    await fill('[data-field="ldapUrl"]', 'ldap://127.0.0.1:9');
    await key('Tab', 9);
    await page.waitFor(() => !document.querySelector('[data-page-action="ldap-test"]').disabled, { timeout: 1000, message: 'the test button, at once' });
    assert.deepEqual(await page.eval(() => [document.querySelector('[data-field="ldapBase"]').disabled, document.querySelector('[data-field="ldapBase"]').closest('.row').className === document.querySelector('[data-field="ldapUrl"]').closest('.row').className]), [false, true], 'the rows that need an address open as it is typed');
    await fill('[data-field="ldapBase"]', 'ou=people,dc=example,dc=org');
    await key('Tab', 9);
    await apply();
    const cfg = (await api('config')).ok;
    assert.deepEqual([cfg.ldapUrl, cfg.ldapBase, cfg.ldapPasswordSet], ['ldap://127.0.0.1:9', 'ou=people,dc=example,dc=org', false]);
    await page.clickOn('[data-page-action="secret"][data-value="ldap"]');
    await fill('[data-pw="a"]', 'reader-pass');
    await page.clickOn('[data-ok]');
    await popupGone('secret');
    const kept = (await api('config')).ok;
    assert.equal(kept.ldapPasswordSet, true);
    assert.ok(!JSON.stringify(kept).includes('reader-pass'), 'never shown again');
    await page.clickOn('[data-page-action="ldap-test"]');
    await fill('[data-ask="login"]', 'kim');
    await page.clickOn('[data-ok]');
    await page.waitFor(() => globalThis.__mymeetserver.state.notice?.kind === 'error', { timeout: 20000, message: 'the refusal' });
    assert.match(await page.eval(() => globalThis.__mymeetserver.state.notice.text), /Could not connect to the directory|디렉터리에 연결하지 못했습니다/);
    await api('setConfig', { ldapUrl: '', ldapBase: '', ldapBindPassword: '' });
    for (let i = errors.length - 1; i >= 0; i -= 1) if (errors[i].includes('/api/admin/testLdap')) errors.splice(i, 1);
  });

  await test('security page: the provisioning token is shown once, works at the service address, and is turned off', async () => {
    await go('security');
    await page.clickOn('[data-page-action="scim-make"]');
    const words = await page.waitFor(() => document.querySelector('[data-once]')?.textContent, { message: 'the token' });
    const [, scim] = words.split('\n');
    const people = () => fetch(`${BASE}/scim/v2/Users`, { headers: { Authorization: `Bearer ${scim}` } });
    assert.equal((await people()).status, 200);
    await page.clickOn('[data-popup="shown-once"] .popup-foot [data-action="close"]');
    await page.waitFor(() => document.querySelector('[data-page-action="scim-delete"]'), { message: 'on' });
    await page.clickOn('[data-page-action="scim-delete"]');
    await confirmYes();
    await page.waitFor(() => !document.querySelector('[data-page-action="scim-delete"]'), { message: 'off' });
    assert.notEqual((await people()).status, 200);
  });

  await test('security page: the console\'s second step — QR code, first code, recovery codes, sign-in with a code, off again', async () => {
    await go('security');
    await page.clickOn('[data-page-action="totp-on"]');
    const secret = (await page.waitFor(() => document.querySelector('[data-popup="totp"] svg.qr path') && document.querySelector('[data-secret]').textContent, { message: 'the QR code' })).replace(/\s/g, '');
    await fill('[data-code]', '000000');
    await page.clickOn('[data-popup="totp"] [data-ok]');
    await page.waitFor(() => document.querySelector('[data-popup="totp"] .popup-error:not([hidden])'), { timeout: 10000, message: 'a wrong code is refused' });
    writeFileSync(join(OUT, 'web-totp.png'), await page.screenshot());
    await fill('[data-code]', totp(secret));
    await page.clickOn('[data-popup="totp"] [data-ok]');
    const recovery = (await page.waitFor(() => document.querySelector('[data-once]')?.textContent, { message: 'the recovery codes' })).split('\n');
    assert.ok(recovery.length >= 8, `${recovery.length} recovery codes`);
    await page.clickOn('[data-popup="shown-once"] .popup-foot [data-action="close"]');
    await page.waitFor(() => document.querySelector('[data-page-action="totp-off"]'), { message: 'on' });
    // Signing in again: the password alone is not enough.
    await page.eval(() => { void globalThis.__mymeetserver.run('signOut'); });
    await page.waitFor(() => document.querySelector('.login-card'), { message: 'login screen' });
    assert.equal(await page.eval(() => document.querySelector('[data-code-field]').getClientRects().length), 0, 'no code asked before');
    await fill('.login-card input[name="user"]', 'admin');
    await fill('.login-card input[name="password"]', PASSWORD);
    await key('Enter');
    await page.waitFor(() => document.querySelector('[data-code-field]').getClientRects().length, { message: 'the code is asked for' });
    await fill('.login-card input[name="code"]', totp(secret, 1));
    await key('Enter');
    await page.waitFor(() => document.querySelector('#toolbar') && !document.querySelector('.login-card'), { timeout: 10000, message: 'signed in' });
    token = await page.eval(() => sessionStorage.getItem('mynetmeetingserver.adminToken'));
    await go('security');
    await page.clickOn('[data-page-action="totp-off"]');
    await fill('[data-ask="code"]', recovery[0]);
    await page.clickOn('[data-popup="ask"] [data-ok]');
    await page.waitFor(() => document.querySelector('[data-page-action="totp-on"]'), { message: 'off' });
    assert.equal((await api('config')).ok.adminTwoFactorOn, false);
    errors.length = 0; // the refused codes are the browser's own console lines
  });

  await test('the panels fold, unfold and arrange; the log shows the changes', async () => {
    for (const c of ['leftPanel', 'rightPanel', 'bottomPanel']) {
      await page.eval((x) => { void globalThis.__mymeetserver.run(x); }, c);
      await page.eval((x) => { void globalThis.__mymeetserver.run(x); }, c);
    }
    // The rail at the left edge stays, open or folded, with the one button for it on top.
    const rail = () => page.eval(() => {
      const el = document.querySelector('#left-panel .panel-rail');
      const b = el?.querySelector('button');
      return { first: b?.dataset.command, width: el?.offsetWidth, folds: document.querySelectorAll('#left-panel [data-command="leftPanel"]').length, pages: el?.querySelectorAll('[data-command^="page:"]').length > 5, body: Boolean(document.querySelector('#left-panel .side-body')) };
    });
    const open = await rail();
    assert.deepEqual(open, { first: 'leftPanel', width: 39, folds: 1, pages: true, body: true });
    await page.clickOn('#left-panel .panel-rail [data-command="leftPanel"]');
    assert.deepEqual(await rail(), { ...open, body: false });
    await page.clickOn('#left-panel .panel-rail [data-command="leftPanel"]');
    assert.deepEqual(await rail(), open);
    // The right panel is the left one mirrored, open and folded.
    const sides = () => page.eval(() => {
      const of = (side) => {
        const panel = document.querySelector(`#${side}-panel`);
        const el = panel.querySelector('.panel-rail');
        const p = panel.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const b = el.querySelector('button').getBoundingClientRect();
        const head = panel.querySelector('.panel-header')?.getBoundingClientRect();
        return {
          fold: el.querySelector('button').dataset.command === `${side}Panel`,
          folds: panel.querySelectorAll('.panel-fold').length,
          atEdge: side === 'left' ? r.left === p.left : r.right === p.right,
          rail: [r.width, r.top, r.height], button: [b.width, b.height, b.top], head: head ? [head.width, head.height, head.top] : null,
          looks: [getComputedStyle(panel).backgroundColor, getComputedStyle(el).padding, getComputedStyle(el).rowGap],
          panel: p.width,
        };
      };
      return { left: of('left'), right: of('right') };
    });
    const both = await sides();
    writeFileSync(join(OUT, 'web-rails.png'), await page.screenshot());
    assert.ok(both.right.fold && both.right.folds === 1 && both.right.atEdge && both.left.atEdge && both.right.head, JSON.stringify(both));
    assert.deepEqual(both.right, both.left);
    await page.clickOn('#left-panel .panel-rail [data-command="leftPanel"]');
    await page.clickOn('#right-panel .panel-rail [data-command="rightPanel"]');
    writeFileSync(join(OUT, 'web-rails-folded.png'), await page.screenshot());
    const folded = await sides();
    assert.equal(folded.right.head, null);
    assert.deepEqual(folded.right, folded.left);
    await page.clickOn('#right-panel [data-detail-part="details-join"]');
    assert.deepEqual(await page.eval(() => [document.querySelector('#right-panel .rail-button.active')?.dataset.detailPart, Boolean(document.querySelector('#right-panel [data-section="details-join"] .section-body'))]), ['details-join', true], 'an icon of the folded rail opens the panel there');
    await page.eval(() => { void globalThis.__mymeetserver.run('arrange'); });
    await page.waitFor(() => document.querySelector('#left-panel')?.getClientRects().length && document.querySelector('#bottom-panel')?.getClientRects().length, { message: 'panels shown' });
    await page.waitFor(() => document.querySelector('.log-list')?.innerText.includes('changed the settings'), { timeout: 15000, message: 'the log' });
    assert.deepEqual(await clipped(), []);
  });

  await test('the web console cannot stop its own server, but says why; restart works', async () => {
    await page.eval(() => { void globalThis.__mymeetserver.run('stop'); });
    await page.waitFor(() => document.querySelector('.popup'), { message: 'the explanation' });
    await page.eval(() => document.querySelector('.popup [data-action="close"], .popup [data-confirm="no"], .popup [data-confirm="yes"]')?.click());
    assert.equal((await api('status')).ok.listening, true);
  });

  await test('the user\'s guide and the tutorial open in a tab of their own, with their pictures, in both languages', async () => {
    const doc = await browser.page();
    try {
      for (const [kind, lang] of [['guide', 'ko'], ['guide', 'en'], ['tutorial', 'ko'], ['tutorial', 'en']]) {
        await doc.goto(`${BASE}/admin/?win=${kind}`);
        await doc.eval((l) => { const v = JSON.parse(localStorage.getItem('mymeetserver.doc') ?? '{}'); v.lang = l; localStorage.setItem('mymeetserver.doc', JSON.stringify(v)); }, lang);
        await doc.goto(`${BASE}/admin/?win=${kind}`);
        await doc.waitFor(() => document.querySelectorAll('.doc-view h2, article h2').length >= 4, { timeout: 15000, message: `${kind} ${lang}` });
        const pictures = await doc.waitFor(() => { const imgs = [...document.querySelectorAll('img')].filter((i) => i.src.includes('/doc/images/')); return imgs.length && imgs.every((i) => i.complete && i.naturalWidth > 100) ? imgs.length : 0; }, { timeout: 15000, message: 'pictures' });
        assert.ok(pictures >= 5, `${kind} ${lang}: ${pictures} pictures`);
      }
      writeFileSync(join(OUT, 'web-guide.png'), await doc.screenshot());
    } finally { doc.close(); }
  });

  await test('log out: the console asks for the password again', async () => {
    // On the start page its icon and words are red, on the tile and on the button above.
    await page.eval(() => { void globalThis.__mymeetserver.run('home'); });
    await page.waitFor(() => document.querySelectorAll('#start-page [data-start="sign-out"]').length === 2, { message: 'the start page' });
    const colours = await page.eval(() => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--tone-red)';
      document.querySelector('#start-page').append(probe);
      const red = getComputedStyle(probe).color;
      probe.remove();
      return [...document.querySelectorAll('#start-page [data-start="sign-out"]')].flatMap((b) => [b.querySelector('.icon'), b.querySelector('b') ?? b.querySelector('span')]).map((el) => getComputedStyle(el).color === red);
    });
    assert.deepEqual(colours, [true, true, true, true]);
    await sleep(900); // the cards slide in
    writeFileSync(join(OUT, 'web-start-logout.png'), await page.screenshot());
    await page.eval(() => { void globalThis.__mymeetserver.run('page:dashboard'); });
    // The first button of the toolbar, left of Start; and an item of the Server menu.
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('#toolbar .tool-button')].slice(0, 2).map((b) => b.dataset.command)), ['signOut', 'start']);
    const label = await page.eval(() => document.querySelector('#toolbar [data-command="signOut"]').textContent.trim());
    await page.clickOn('[data-menu="server"]');
    await page.waitFor((l) => [...document.querySelectorAll('[role="menuitem"], .menu-item')].filter((b) => !b.dataset.menu && b.textContent.includes(l)).length === 1, { message: 'in the Server menu, once' }, label);
    writeFileSync(join(OUT, 'web-server-menu.png'), await page.screenshot());
    await page.eval(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    // Settings not applied yet: it asks, and No stays.
    await page.eval(() => { globalThis.__mymeetserver.state.dirty = true; });
    await page.clickOn('#toolbar [data-command="signOut"]');
    await page.waitFor(() => document.querySelector('.popup [data-confirm="no"]'), { message: 'the question' });
    await page.clickOn('.popup [data-confirm="no"]');
    await page.waitFor(() => !document.querySelector('.popup'), { message: 'the question closes' });
    assert.ok(await page.eval(() => Boolean(sessionStorage.getItem('mynetmeetingserver.adminToken'))), 'still signed in');
    await page.eval(() => { globalThis.__mymeetserver.state.dirty = false; });
    await page.clickOn('#toolbar [data-command="signOut"]');
    await page.waitFor(() => document.querySelector('.login-card'), { message: 'login screen again' });
    assert.equal(await page.eval(() => sessionStorage.getItem('mynetmeetingserver.adminToken')), null);
    assert.deepEqual(errors, []);
  });
} finally {
  for (const s of sockets) try { s.ws.close(); } catch { /* closed */ }
  await browser.close();
}
process.exit(0);
