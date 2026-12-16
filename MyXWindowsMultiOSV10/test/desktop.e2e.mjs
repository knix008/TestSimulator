// The app itself (debug build), driven through its page: `cargo xtask test --only desktop`.
import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
import { alignmentProblems } from './align.mjs';
import { sleep, startApp, xProgram } from './app.mjs';
import { attachWindow, suite } from './cdp.mjs';

const s = suite();
const assert = (cond, message) => { if (!cond) throw new Error(message); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const PAGES = ['dashboard', 'apps', 'systems', 'desktops', 'programs', 'connect', 'display', 'access', 'windows', 'startup'];
// The title row is left out: its menu names and its panel buttons are two kinds of control, each level in itself.
const PLACES = '#toolbar, #left-panel, #right-panel, .page-card, .page-foot, #bottom-panel, .start-card, [data-popup]';

// Linux systems inside this computer are the user's: they are not looked at.
const app = await startApp({}, { MYX_NO_WSL: '1' });
const { page, api, run } = app;
try {
  const status = await api('status');
  const text = (selector) => page.eval((q) => document.querySelector(q)?.innerText ?? '', selector);
  const problems = () => page.eval(`(${alignmentProblems})('${PLACES}')`);
  const language = async (lang) => {
    if (await page.eval(() => document.documentElement.lang) !== lang) await run('language');
    await page.waitFor((l) => document.documentElement.lang === l, {}, lang);
  };
  const go = async (id) => {
    await run(`page:${id}`);
    await page.waitFor((p) => document.querySelector('.page')?.dataset.page === p, { message: `page ${id} not shown` }, id);
  };

  await s.test('the program starts its X server by itself', async () => {
    assert(status.running && status.display >= 60 && status.port === 6000 + status.display, JSON.stringify(status));
    const started = await page.eval(() => document.querySelector('.start-server')?.classList.contains('on'));
    assert(started, 'the start page shows it running');
  });

  await s.test('one program: the process with the window is the one that listens on the port', () => {
    const owner = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-NetTCPConnection -State Listen -LocalPort ${status.port}).OwningProcess | Select-Object -Unique`]).toString().trim();
    eq(owner, String(app.child.pid), 'the owner of the port');
  });

  await s.test('the port is open on this computer only', () => {
    const list = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-NetTCPConnection -State Listen -LocalPort ${status.port}).LocalAddress`]).toString().trim().split(/\s+/).sort();
    assert(list.every((a) => a === '127.0.0.1' || a === '::1'), list.join(' '));
  });

  await s.test('a connected program is listed with its name and windows, and can be disconnected', async () => {
    const program = await xProgram(status.port, { name: 'sketch' });
    assert(program.ok, program.reason);
    await go('programs');
    await page.waitFor(() => document.querySelector('.programs .client-row')?.innerText.includes('sketch'), { message: 'the program is not in the list' });
    const row = await page.eval(() => [...document.querySelectorAll('.programs .client-row > span')].map((e) => e.innerText.trim()));
    eq([row[0], row[1], row[2]], ['sketch', '127.0.0.1', '1'], 'the row');
    await page.eval(() => document.querySelector('.client-row').click());
    await page.waitFor(() => document.querySelector('#right-panel').innerText.includes('sketch'), { message: 'no details' });
    await sleep(900); // the page comes in with an effect
    const bad = await problems();
    assert(!bad.length, bad.join('\n'));
    await page.eval(() => document.querySelector('.client-row [data-client-action="disconnect"]').click());
    await page.waitFor(() => document.querySelector('[data-popup="confirm"]'), { message: 'it does not ask first' });
    await page.eval(() => document.querySelector('[data-confirm="yes"]').click());
    await Promise.race([program.closed, sleep(5000).then(() => { throw new Error('still connected'); })]);
    await page.waitFor(() => !document.querySelector('.programs .client-row'), { message: 'still listed' });
  });

  await s.test('settings: a change waits for Apply, then counts at once and is kept in the file', async () => {
    await go('access');
    await page.eval(() => document.querySelector('[data-field="cookieOn"]').click());
    await page.waitFor(() => document.querySelector('.page-foot').classList.contains('dirty'), { message: 'Apply is not offered' });
    assert(!app.saved().cookieOn, 'not applied yet');
    await page.eval(() => document.querySelector('.page-foot [data-command="apply"]').click());
    await page.waitFor(() => /^[0-9a-f]{32}$/.test(document.querySelector('.key-text')?.innerText ?? ''), { message: 'no key is shown' });
    const key = await text('.key-text');
    eq([app.saved().cookieOn, app.saved().cookie], [true, key], 'the file');
    const without = await xProgram(status.port);
    assert(!without.ok, 'let in without the key');
    const withKey = await xProgram(status.port, { key });
    assert(withKey.ok, withKey.reason);
    withKey.end();
    await page.waitFor(() => document.querySelector('[data-log-list]')?.querySelector('.level-warn'), { message: 'the refusal is not in the log' });
    await go('connect');
    assert((await text('.page-cards')).includes(`xauth add localhost:10 . ${key}`), 'the steps do not name the key');
    await api('setConfig', { config: { ...app.saved(), cookieOn: false } });
  });

  await s.test('settings: a bad address is marked and refused; Revert brings the old values back', async () => {
    await page.eval(() => globalThis.__myx.reload());
    await go('access');
    await page.eval(() => document.querySelector('[data-page-action="add-allow"]').click());
    await page.waitFor(() => document.querySelector('[data-field="allow.0.address"]'));
    await page.eval(() => { const i = document.querySelector('[data-field="allow.0.address"]'); i.value = 'nowhere'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitFor(() => document.querySelector('[data-field="allow.0.address"]').classList.contains('invalid'), { message: 'not marked' });
    await run('apply');
    await page.waitFor(() => document.querySelector('.status-notice.error'), { message: 'no error is shown' });
    eq(app.saved().allow, [], 'the file');
    await run('revert');
    await page.waitFor(() => !document.querySelector('[data-field="allow.0.address"]') && !document.querySelector('.page-foot.dirty'));
  });

  await s.test('stop and start from the page: the port closes and opens again', async () => {
    await page.waitFor(() => !globalThis.__myx.state.clients.length, { message: 'a closed program is still listed' });
    await run('stop');
    await page.waitFor(() => globalThis.__myx.state.status.running === false, { message: 'not stopped' });
    assert(await xProgram(status.port).then(() => false, () => true), 'still answering');
    await run('start');
    await page.waitFor(() => globalThis.__myx.state.status.running === true, { message: 'not started' });
    const again = await xProgram((await api('status')).port);
    assert(again.ok, again.reason);
    again.end();
  });

  await s.test('restart with programs connected: they are let go and the same port opens at once', async () => {
    const before = await api('status');
    const programs = [await xProgram(before.port, { name: 'one' }), await xProgram(before.port, { name: 'two' })];
    await api('restart');
    await Promise.race([Promise.all(programs.map((p) => p.closed)), sleep(5000).then(() => { throw new Error('a program is still connected'); })]);
    const after = await api('status');
    eq([after.running, after.port, after.error], [true, before.port, ''], 'the server');
  });

  await s.test('the programs inside: each opens in a window, is listed with its name, and closes', async () => {
    const bad = [];
    const apps = await page.eval(() => import('./src/reach.js').then((m) => m.APPS.map(([id]) => id)));
    eq(apps.length, 18, 'how many');
    for (const id of apps) {
      await api('openApp', { id, language: 'en' });
      let one;
      for (let i = 0; i < 50 && !one?.windows; i += 1) { await sleep(100); [one] = await api('clients'); }
      if (!one?.windows || !one.name) bad.push(`${id}: ${JSON.stringify(one)}`);
      await api('disconnectAll');
      for (let i = 0; i < 50 && (await api('clients')).length; i += 1) await sleep(100);
    }
    assert(!bad.length, bad.join('\n'));
  });

  await s.test('start page: every card has 24 cells of one size that stand in line across the cards, no text cut off', async () => {
    const bad = [];
    for (const lang of ['ko', 'en']) {
      await language(lang);
      if (!(await page.eval(() => globalThis.__myx.state.showStart))) await run('home');
      await sleep(900);
      bad.push(...await page.eval((l) => {
        const out = [];
        const grids = [...document.querySelectorAll('.start-board .start-grid')];
        const cells = grids.flatMap((g) => [...g.children].map((e) => ({ e, r: e.getBoundingClientRect(), span: Number(getComputedStyle(e).gridColumnEnd.replace('span ', '')) || 1 })));
        const kinds = (list) => [...new Set(list.map((x) => Math.round(x * 2) / 2))];
        if (grids.length !== 5) out.push(`${l}: ${grids.length} cards`);
        for (const g of grids) {
          const n = cells.filter((c) => c.e.parentElement === g).reduce((sum, c) => sum + c.span, 0);
          if (n !== 24) out.push(`${l}: ${g.closest('[data-card]').dataset.card} has ${n} cells`);
        }
        const one = cells.filter((c) => c.span === 1);
        for (const [what, v] of [['heights', kinds(cells.map((c) => c.r.height))], ['widths', kinds(one.map((c) => c.r.width))]]) if (v.length !== 1) out.push(`${l}: ${what} ${v}`);
        if (kinds(one.map((c) => c.r.left)).length !== 6) out.push(`${l}: columns ${kinds(one.map((c) => c.r.left))}`);
        const cards = [...document.querySelectorAll('.start-board > .start-card')].map((c) => c.getBoundingClientRect());
        if (kinds(cards.map((r) => r.height)).length !== 1 || kinds(cards.map((r) => r.width)).length !== 1) out.push(`${l}: the cards differ`);
        for (const { e } of cells) { const b = e.querySelector('b'); if (b.scrollWidth > b.clientWidth) out.push(`${l}: "${b.textContent}" is cut off`); }
        return out;
      }, lang));
    }
    assert(!bad.length, bad.join('\n'));
  });

  await s.test('start page: a switch of the server counts at once and is kept', async () => {
    const press = () => page.eval(() => { document.querySelector('[data-start="server-switch"][data-value="logErrors"]').click(); return true; });
    for (const want of [true, false]) {
      await press();
      await page.waitFor((w) => document.querySelector('[data-value="logErrors"]').getAttribute('aria-checked') === String(w), { message: `not ${want}` }, want);
      eq(app.saved().logErrors, want, 'in the file');
    }
  });

  await s.test('find systems: one that answers for SSH is found with its name, a silent one is not', async () => {
    const server = createServer((c) => { c.on('error', () => {}); c.end('SSH-2.0-TestServer_1.0\r\n'); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      await go('systems');
      await api('search', { ranges: ['127.0.0.1-2'], port: server.address().port });
      let state;
      for (let i = 0; i < 80; i += 1) { await sleep(100); state = await api('searchState'); if (state.total && !state.running) break; }
      assert(state.found.length === 1 && state.found[0].ip === '127.0.0.1', JSON.stringify(state));
      await page.waitFor(() => document.querySelector('.page').innerText.includes('127.0.0.1'), { message: 'it is not on the page' });
    } finally { server.close(); }
  });

  await s.test('saved systems are kept in the file; connecting to nobody says why', async () => {
    const list = await api('saveSystem', { system: { name: 'nowhere', host: '127.0.0.1', port: 1, user: 'me' }, replace: '' });
    eq(list.map((x) => x.name), ['nowhere'], 'the list');
    const r = await api('connectSystem', { name: 'nowhere', host: '127.0.0.1', port: 1, user: 'me' });
    assert(r.refused, JSON.stringify(r));
    eq(await api('removeSystem', { name: 'nowhere' }), [], 'after removing');
  });

  await s.test('login screen of another system (XDMCP): asks for a session, lets its programs in, closes', async () => {
    const manager = createSocket('udp4');
    const key = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
    const array = (b) => Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]);
    const send = (op, body, to) => { const head = Buffer.alloc(6); head.writeUInt16BE(1, 0); head.writeUInt16BE(op, 2); head.writeUInt16BE(body.length, 4); manager.send(Buffer.concat([head, body]), to.port, to.address); };
    let managed;
    const display = new Promise((r) => { managed = r; });
    manager.on('message', (m, from) => {
      const op = m.readUInt16BE(2);
      const id = Buffer.from([0, 0, 0, 7]);
      if (op === 2) send(5, Buffer.concat([array(Buffer.alloc(0)), array(Buffer.from('far')), array(Buffer.from('ready'))]), from);
      else if (op === 7) send(8, Buffer.concat([id, array(Buffer.alloc(0)), array(Buffer.alloc(0)), array(Buffer.from('MIT-MAGIC-COOKIE-1')), array(key)]), from);
      else if (op === 10) managed(m.readUInt16BE(10));
      else if (op === 13) send(14, Buffer.concat([Buffer.from([1]), id]), from);
    });
    await new Promise((r) => manager.bind(0, '127.0.0.1', r));
    try {
      const r = await api('openLogin', { host: '127.0.0.1', port: manager.address().port, width: 800, height: 600, language: 'en' });
      assert(r.id, JSON.stringify(r));
      const n = await Promise.race([display, sleep(8000).then(() => { throw new Error('no session was asked for'); })]);
      const stranger = await xProgram(6000 + n);
      assert(!stranger.ok, 'a program without the key came in');
      const greeter = await xProgram(6000 + n, { name: 'greeter', key: key.toString('hex') });
      assert(greeter.ok, greeter.reason);
      await go('desktops');
      await page.waitFor(() => document.querySelector('.page').innerText.includes('127.0.0.1'), { message: 'not on the page' });
      await sleep(900);
      const bad = await problems();
      assert(!bad.length, bad.join('\n'));
      await api('closeDesktop', { id: r.id });
      await Promise.race([greeter.closed, sleep(5000).then(() => { throw new Error('still connected'); })]);
      eq(await api('desktops'), [], 'the list');
    } finally { manager.close(); }
  });

  await s.test('browser access: needs a password for other computers, opens, signs in, closes', async () => {
    const before = await api('getConfig');
    const set = (patch) => api('setConfig', { config: { ...before, ...patch } }).then(() => '', (e) => String(e.message));
    assert((await set({ web: true, webEveryone: true })).includes('webNoPassword'), 'opened to everyone without a password');
    assert((await api('webHash', { password: 'short' }).catch((e) => e.message)).includes('shortPassword'), 'a short password was taken');
    const port = await new Promise((r) => { const x = createServer(); x.listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
    eq(await set({ web: true, webPort: port, webPassword: await api('webHash', { password: 'long enough' }) }), '', 'switched on');
    eq((await api('status')).web.port, port, 'the port');
    const login = (password) => fetch(`http://127.0.0.1:${port}/login`, { method: 'POST', body: new URLSearchParams({ password }) }).then((r) => r.status);
    eq([await login('wrong'), await login('long enough')], [401, 200], 'the password');
    assert(!JSON.stringify(app.saved()).includes('long enough'), 'the password itself is in the file');
    await set({ web: false });
    assert(await fetch(`http://127.0.0.1:${port}/`).then(() => false, () => true), 'still open');
  });

  for (const lang of ['ko', 'en']) {
    await s.test(`every page in ${lang === 'ko' ? 'Korean' : 'English'}: translated, lined up, nothing cut off`, async () => {
      await language(lang);
      const bad = [];
      const check = async (where) => {
        await sleep(900);
        bad.push(...(await problems()).map((p) => `${where}: ${p}`));
        const raw = await page.eval(() => [...[document.body.innerText, ...[...document.querySelectorAll('[title], [aria-label]')].map((e) => `${e.title} ${e.ariaLabel}`)].join('\n').matchAll(/\b(?:menu|nav|bottom|level|doc|animation|time|fx|tip|cfg|page|card|note|action|col|connect|dash|start|check|log|status|pref|reach)\.[a-zA-Z][\w.]*/g)].map((m) => m[0]));
        bad.push(...raw.map((k) => `${where}: untranslated ${k}`));
        const wide = await page.eval(() => [...document.querySelectorAll('.page-scroll, .start-scroll, #left-panel, #right-panel')].filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.id || e.className));
        const cut = await page.eval(() => [...document.querySelectorAll('.page-cards *, #left-panel *, #right-panel *')].filter((e) => e.offsetWidth && !e.children.length && e.textContent.trim() && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'hidden').map((e) => e.textContent.trim()));
        bad.push(...cut.map((e) => `${where}: "${e}" is cut off`));
        bad.push(...wide.map((e) => `${where}: ${e} is wider than its place`));
      };
      if (!(await page.eval(() => globalThis.__myx.state.showStart))) await run('home');
      await check('start');
      for (const id of PAGES) { await go(id); await check(id); }
      assert(!bad.length, [...new Set(bad)].join('\n'));
    });
  }

  await s.test('the smallest window still shows the whole title row and toolbar', async () => {
    const min = await page.eval(() => globalThis.__myx.state.minWidth);
    await page.size(min, 640);
    await sleep(500);
    const cut = await page.eval(() => [...document.querySelectorAll('#menubar button, #toolbar button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map((b) => b.title));
    const bad = [];
    for (const id of PAGES) { await go(id); await sleep(300); bad.push(...(await problems()).map((p) => `${id}: ${p}`)); }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await sleep(500); // a menu closes when the window changes its size
    assert(min >= 960 && min < 1400, `the smallest width is ${min}`);
    assert(!cut.length && !bad.length, [...cut, ...new Set(bad)].join('\n'));
  });

  await s.test('folded panels: icons at the sides, the tab row at the bottom, a red button on each to unfold', async () => {
    await app.run('page:dashboard');
    const fold = (c) => page.eval((x) => { document.querySelector(`.panel-fold[data-command="${x}"]`).click(); }, c);
    const look = () => page.eval(() => {
      const of = (q) => { const e = document.querySelector(q); return { w: e.offsetWidth, h: e.offsetHeight, text: e.innerText.trim(), icons: e.querySelectorAll('.rail-button:not(.panel-fold) svg').length, wide: e.scrollWidth > e.clientWidth, red: getComputedStyle(e.querySelector('.panel-fold svg')).color }; };
      return { left: of('#left-panel'), right: of('#right-panel'), bottom: { ...of('#bottom-panel'), tabs: document.querySelector('.bottom-tab').offsetHeight, rows: document.querySelectorAll('.log-row').length } };
    });
    const open = await look();
    for (const c of ['leftPanel', 'rightPanel', 'bottomPanel']) await fold(c);
    const f = await look();
    for (const side of ['left', 'right']) assert(f[side].w <= 44 && f[side].icons >= 6 && !f[side].text && !f[side].wide, `${side}: ${JSON.stringify(f[side])}`);
    assert(f.bottom.h >= 28 && f.bottom.h <= 40 && f.bottom.tabs >= 24 && !f.bottom.rows, `bottom: ${JSON.stringify(f.bottom)}`);
    for (const state of [open, f]) for (const side of ['left', 'right', 'bottom']) { const [r, g, b] = state[side].red.match(/\d+/g).map(Number); assert(r > 180 && r > g * 2 && r > b * 2, `${side}: the button is ${state[side].red}`); }
    for (const c of ['leftPanel', 'rightPanel', 'bottomPanel']) await fold(c);
    const again = await look();
    for (const side of ['left', 'right', 'bottom']) assert(again[side].w === open[side].w && again[side].h === open[side].h, `${side}: ${JSON.stringify(again[side])}`);
  });

  await s.test('no program connected: a few are offered to open', async () => {
    await app.run('page:programs');
    const offered = await page.eval(() => [...document.querySelectorAll('.basics [data-reach="app"]')].map((b) => b.dataset.value));
    assert(offered.length === 6 && offered.includes('eyes') && offered.includes('terminal'), offered.join());
  });

  await s.test('menus: each opens, every item has a name and its own icon', async () => {
    const bad = [];
    for (const name of ['server', 'programs', 'view', 'tools', 'help']) {
      await page.eval((n) => document.querySelector(`[data-menu="${n}"]`).click(), name);
      await page.waitFor(() => document.querySelector('.in-page-menu'), { message: `${name} does not open` });
      const items = await page.eval(() => [...document.querySelectorAll('.in-page-menu .menu-item')].map((i) => [i.querySelector('.menu-label').innerText.trim(), i.querySelector('.menu-icon svg')?.dataset.icon]));
      const icons = items.map((i) => i[1]);
      if (!items.length || items.some((i) => !i[0] || !i[1]) || new Set(icons).size !== icons.length) bad.push(`${name}: ${JSON.stringify(items)}`);
      await page.eval(() => document.querySelector('.menu-shield').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    }
    assert(!bad.length, bad.join('\n'));
  });

  await s.test('windows of their own: preferences, about, shortcuts, guide and tutorial', async () => {
    const bad = [];
    for (const [command, kind] of [['preferences', 'preferences'], ['about', 'about'], ['shortcuts', 'shortcuts'], ['guide', 'guide'], ['tutorial', 'tutorial']]) {
      await run(command);
      const win = await attachWindow(app.debug, kind);
      await sleep(400);
      if ((await win.eval(() => document.querySelector('.hw-frame').innerText.trim().length)) < 60) bad.push(`${kind} is empty`);
      bad.push(...(await win.eval(`(${alignmentProblems})('.hw-frame')`)).map((p) => `${kind}: ${p}`), ...win.errors.map((e) => `${kind}: ${e}`));
      await win.eval(() => { setTimeout(() => document.querySelector('[data-win="close"]').click(), 50); return true; });
      win.close();
    }
    assert(!bad.length, bad.join('\n'));
  });

  await s.test('no script error in the page', () => assert(!page.errors.length, page.errors.join('\n')));
} finally {
  page.close();
  await app.stop();
}
process.exit(s.failed ? 1 : 0);
