// npm run guide:shots — photographs the program's screens for the user's guide and the tutorial document.
//
// Starts the data service and the web build on free ports with a throw-away data folder, loads the shop example,
// and drives headless Edge (or Chrome) through each screen in Korean and in English. The pictures land in
// assets/guide/<id>.<ko|en>.jpg, where src/ui/figures.js picks them up (a missing one falls back to the
// drawn sketch). Run it again after a screen changes, then rebuild.
//   --only=a,b   take just these pictures      --out=<folder>   write them somewhere else (for checking a change)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Forward slashes for Vite on Windows: with backslashes some modules load a second time, and a second copy of
// the language module keeps the first language.
// The drive letter in upper case as well: with "c:" some imports resolve to "C:" and load a second time
// through /@fs/, again with a language module of their own.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/').replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const argValue = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) || '';
const outDir = argValue('out') ? path.resolve(argValue('out')) : path.join(root, 'assets', 'guide');
const only = new Set(argValue('only').split(',').filter(Boolean));
mkdirSync(outDir, { recursive: true });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const free = () => new Promise((resolve) => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const color = (code) => (text) => (process.env.NO_COLOR ? text : `\x1b[${code}m${text}\x1b[0m`);
const green = color('32');
const red = color('31');
const dim = color('2');

const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const browser = BROWSERS.find((file) => existsSync(file));
if (!browser) { console.error(red('No Edge or Chrome found for the screenshots.')); process.exit(1); }

const dataPort = await free();
const webPort = await free();
const cdpPort = await free();
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'mwf-shots-data-'));
const profile = mkdtempSync(path.join(os.tmpdir(), 'mwf-shots-browser-'));
const kids = [];
const stop = () => { for (const kid of kids) { try { kid.kill(); } catch { /* gone */ } } };
process.on('exit', stop);

// ── the data service with an administrator and the shop example
const server = spawn(process.execPath, ['server/index.mjs'], { cwd: root, env: { ...process.env, MYWORKSPACE_DATA_PORT: String(dataPort), MYWORKSPACE_DATA_HOST: '127.0.0.1', MYWORKSPACE_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'] });
kids.push(server);
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('the data service did not start')), 20000);
  server.stdout.on('data', (chunk) => { if (String(chunk).includes('MYWORKSPACE_READY')) { clearTimeout(timer); resolve(); } });
});
const api = `http://127.0.0.1:${dataPort}`;
const call = async (pathname, method, body, token) => (await fetch(api + pathname, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
const first = await call('/api/session', 'POST', { account: 'admin', password: 'admin' });
await call('/api/account/password', 'POST', { current: 'admin', next: 'Guide-Shots-1' }, first.token);
const { token } = await call('/api/session', 'POST', { account: 'admin', password: 'Guide-Shots-1' });

async function loadExample(lang, id = 'shop') {
  const { exampleWorkspace } = await import(pathToFileURL(path.join(root, 'src/domain/examples.js')).href);
  const { upgradeWorkspace } = await import(pathToFileURL(path.join(root, 'src/domain/store.js')).href);
  const current = (await call('/api/workspace', 'GET', null, token)).workspace;
  const example = upgradeWorkspace(exampleWorkspace(id, Date.now(), lang));
  // The signed-in administrator stays who they are (the server keeps the password by id).
  const me = current.users.find((user) => user.login === 'admin');
  const twin = example.users.find((user) => user.login === 'admin') || example.users.find((user) => user.admin);
  let next = example;
  if (twin && twin.id !== me.id) next = JSON.parse(JSON.stringify(example).split(JSON.stringify(twin.id)).join(JSON.stringify(me.id)));
  const mine = next.users.find((user) => user.id === me.id);
  if (mine) Object.assign(mine, { login: 'admin', admin: true, active: true });
  else next.users.unshift({ ...me, admin: true });
  next.currentUserId = me.id;
  const saved = await call('/api/workspace', 'PUT', { workspace: next, revision: current.revision }, token);
  if (!saved.saved) throw new Error(`the example was not saved: ${JSON.stringify(saved)}`);
}

// ── the web build
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);
const vite = await createServer({ root, configFile: false, logLevel: 'error', define: { __APP_VERSION__: '"1.0.0"', __APP_NAME__: '"MyWorkspace"', __BUILD_DATE__: '""', __BUILD_COMMIT__: '""' }, server: { port: webPort, strictPort: true, host: '127.0.0.1', watch: null } });
await vite.listen();

// ── the browser
const edge = spawn(browser, ['--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, '--window-size=1280,800', '--no-first-run', '--disable-extensions', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
kids.push(edge);
let targets = [];
for (let i = 0; i < 80 && !targets.length; i += 1) { try { targets = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).filter((t) => t.type === 'page'); } catch { /* starting */ } await wait(250); }
const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener('open', resolve));
let seq = 0;
const pending = new Map();
socket.addEventListener('message', (event) => { const msg = JSON.parse(event.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } });
const cdp = (method, params = {}) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
const run = async (expression) => {
  const result = await cdp('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
  if (result.result?.exceptionDetails) throw new Error(result.result.exceptionDetails.exception?.description || result.result.exceptionDetails.text);
  return result.result?.result?.value;
};
await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

const click = (selector) => `const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.click(); await new Promise((r) => setTimeout(r, 700)); return Boolean(el);`;
const go = (view) => `const el = document.querySelector('[data-action="go"][data-view="${view}"]'); if (!el) return false; el.click(); await new Promise((r) => setTimeout(r, 900)); return true;`;
const wait1 = 'await new Promise((r) => setTimeout(r, 900)); return true;';
/** Opens the issue list and picks conditions in its filter bar: [[field, value], …]. */
const pick = (pairs) => `${go('issues').replace(' return true;', '')} for (const [field, value] of ${JSON.stringify(pairs)}) { const box = document.querySelector('select[data-filter-field="' + field + '"]'); if (!box) return false; box.value = value; box.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 300)); } ${wait1}`;
const unpick = click('[data-action="filter-clear"]');
/** Picks how the open board colours its cards. */
const cardColors = (mode) => `const box = document.querySelector('select[data-choose="card-color"]'); if (!box) return false; box.value = ${JSON.stringify(mode)}; box.dispatchEvent(new Event('change', { bubbles: true })); ${wait1}`;
/** Opens the first issue of the issue list (or the one with this key). */
const openIssue = (key = '') => `${go('issues').replace(' return true;', '')} const rows = [...document.querySelectorAll('#view [data-action="open-issue"]')]; const pick = ${JSON.stringify(key)} ? rows.find((row) => row.innerText.includes(${JSON.stringify(key)})) || rows[0] : rows[0]; if (!pick) return false; pick.click(); ${wait1}`;
/** Searches everything for a word. */
const search = (text) => `document.querySelector('[data-action="open-search"]')?.click(); await new Promise((r) => setTimeout(r, 600)); const box = document.querySelector('#global-search'); if (!box) return false; box.value = ${JSON.stringify(text)}; box.closest('form').requestSubmit(); await new Promise((r) => setTimeout(r, 700)); document.activeElement?.blur?.(); ${wait1}`;
// Database pages: open (or make) one in the company workspace, type three records into its table, switch views.
const dbMake = `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); if (document.querySelector('[data-db]')) return true;
  const space = document.querySelector('#left [data-action="open-workspace"]'); if (!space) return false; space.click(); await pause(900);
  const make = document.querySelector('[data-action="add-table"]'); if (!make) return false; make.click(); await pause(1200); document.activeElement?.blur?.();
  for (let i = 0; i < 20 && !document.querySelector('[data-db] [data-action="db-new-record"]'); i += 1) await pause(200);
  return Boolean(document.querySelector('[data-db] [data-action="db-new-record"]'));`;
const dbView = (type) => `const glyph = { table: 'table', board: 'board', calendar: 'calendar', gallery: 'image', list: 'list', timeline: 'roadmap' }[${JSON.stringify(type)}];
  const tab = [...document.querySelectorAll('.db-tab')].find((el) => el.querySelector('[data-icon="' + glyph + '"]')); if (!tab) return false; tab.click(); await new Promise((r) => setTimeout(r, 800)); document.querySelector('[data-db]')?.scrollIntoView({ block: 'start' }); return true;`;
const dbFill = `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const en = (document.querySelector('[data-menu="file"]')?.innerText || '').includes('File');
  const tab = [...document.querySelectorAll('.db-tab')].find((el) => el.querySelector('[data-icon="table"]')); if (tab) { tab.click(); await pause(600); }
  const rows = () => [...document.querySelectorAll('.db-table tbody tr')];
  if (rows().length >= 3) return true;
  const month = new Date().toISOString().slice(0, 8);
  const items = en ? [['Plan the launch', 1, '05'], ['Write the release notes', 0, '12'], ['Customer interviews', 2, '18']] : [['출시 계획 세우기', 1, '05'], ['릴리스 노트 쓰기', 0, '12'], ['고객 인터뷰', 2, '18']];
  const set = async (el, value) => { if (!el) return; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); await pause(450); };
  for (const [title, state, day] of items) {
    document.querySelector('[data-db] [data-action="db-new-record"]').click(); await pause(700);
    const last = () => rows().at(-1);
    await set(last().querySelector('.db-in.title'), title);
    const pick = last().querySelector('td.t-status select'); if (pick) await set(pick, pick.options[state + 1].value);
    await set(last().querySelector('td.t-date input'), month + day);
  }
  document.activeElement?.blur?.(); return rows().length >= 3;`;
/** Opens a new page in the first workspace, ready to write (its text empty). */
const pageMake = `const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const space = document.querySelector('#left [data-action="open-workspace"]'); if (!space) return false; space.click(); await pause(900);
  const make = document.querySelector('[data-action="add-page"]'); if (!make) return false; make.click(); await pause(1200);
  const tpl = document.querySelector('#modal .tpl-card'); if (tpl) { tpl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await pause(1200); }
  return Boolean(document.querySelector('#page-doc[contenteditable="true"]'));`;
/** Gives the open page an icon and a cover from the look picker. */
const pageDress = `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const pick = async (sel) => { const el = document.querySelector(sel); if (el) { el.click(); await pause(600); } return Boolean(el); };
  if (!await pick('[data-action="page-look"][data-tab="cover"]')) return false; await pick('.look-cover[data-value="ocean"]');
  await pick('[data-action="page-look"][data-tab="icon"]'); await pick('.look-icon[data-value="🚀"]');
  return Boolean(document.querySelector('.page-cover') && document.querySelector('.page-icon'));`;
/** Types into the page editor at its end (each piece through the editor, so its input listeners hear it). */
const pageType = (text) => `const doc = document.querySelector('#page-doc'); if (!doc) return false; doc.focus();
  const sel = getSelection(); sel.selectAllChildren(doc); sel.collapseToEnd();
  for (const ch of ${JSON.stringify(text)}) { if (ch === '\\n') document.execCommand('insertParagraph'); else document.execCommand('insertText', false, ch); }
  await new Promise((r) => setTimeout(r, 400)); return true;`;
const pressKey = (key) => `const doc = document.querySelector('#page-doc'); doc?.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 500)); return true;`;
const closeAll = `for (let i = 0; i < 3; i += 1) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.click(); await new Promise((r) => setTimeout(r, 300)); return true;`;

/** Each picture: how to get there from the open workspace (the board of the shop example). */
const SHOTS = [
  { id: 'start', steps: [click('[data-action="menubar-home"]')], back: true },
  { id: 'shell', steps: [go('board')] },
  { id: 'home', steps: [go('home')] },
  { id: 'board', steps: [go('board'), click('#view [data-card]')] },
  // "Another background" changes only the background: the start page keeps its scroll place. For checking only.
  { id: 'bg-shuffle', check: true, steps: [click('[data-action="menubar-home"]'), `document.querySelector('[data-card="background"]')?.scrollIntoView({ block: 'end' }); await new Promise((r) => setTimeout(r, 600)); const tops = () => [...document.querySelectorAll('*')].filter((el) => el.scrollTop > 0).map((el) => (el.id || el.className) + ':' + el.scrollTop).join(' ') + ' win:' + scrollY; const before = tops(); for (let i = 0; i < 3; i += 1) { document.querySelector('[data-action="shuffle-background"]').click(); await new Promise((r) => setTimeout(r, 700)); } const after = tops(); console.log('scroll before', before, '| after', after); return before === after;`], back: true },
  // The background card's sliders at their ends (speed 100, transparency 90): for checking only.
  { id: 'bg-sliders', check: true, steps: [click('[data-action="menubar-home"]'), `for (const [kind, value] of [['speed', 100], ['transparency', 90]]) { const box = document.querySelector('input[data-bg="' + kind + '"]'); if (!box) return false; box.value = String(value); box.dispatchEvent(new Event('input', { bubbles: true })); } document.querySelector('[data-card="background"]')?.scrollIntoView({ block: 'end' }); await new Promise((r) => setTimeout(r, 700)); return true;`], back: true },
  // Card colours by priority (a project administrator picks them on the board).
  { id: 'board-colors', steps: [go('board'), cardColors('priority')], after: cardColors('none') },
  // A dashboard gadget with a saved filter's issues: for checking only.
  { id: 'dashboard-filter', check: true, steps: [go('dashboard'), `const box = document.querySelector('select[data-choose="gadget"]'); const option = box && [...box.options].find((item) => item.value.startsWith('filter:')); if (!option) return false; box.value = option.value; box.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 900)); document.querySelector('#view .card-grid > :last-child, #view [data-card]:last-of-type')?.scrollIntoView({ block: 'end' }); return true;`] },
  // My dashboard with two gadgets added: for checking only.
  { id: 'my-dashboard', check: true, steps: [go('dashboard'), `const pickOne = async (sel, value) => { const box = document.querySelector(sel); if (!box) return false; box.value = value; box.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 800)); return true; }; if (!(await pickOne('select[data-choose="dashboard-scope"]', 'mine'))) return false; await pickOne('select[data-choose="gadget"]', 'sprint'); const box = document.querySelector('select[data-choose="gadget"]'); const option = [...box.options].find((item) => item.value.startsWith('filter:')); if (option) await pickOne('select[data-choose="gadget"]', option.value); return document.querySelectorAll('#view [data-board^="mydash:"]').length > 0;`] },
  // A new workspace from the software-development template, made in the left panel: for checking only.
  { id: 'space-template', check: true, steps: [`document.querySelector('[data-action="ws-create-start"]')?.click(); await new Promise((r) => setTimeout(r, 500)); const name = document.querySelector('#nav-ws-name'); const kind = document.querySelector('#nav-ws-template'); if (!name || !kind) return false; name.value = 'Template check'; name.dispatchEvent(new Event('input', { bubbles: true })); kind.value = 'software'; kind.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 300)); document.querySelector('[data-action="create-workspace"]').click(); await new Promise((r) => setTimeout(r, 1200)); return true;`] },
  // The chat window with a one-to-one room open: for checking the composer only.
  { id: 'talk-room', check: true, page: 'path:chat.html', width: 980, height: 720, steps: [`document.querySelector('[data-pane="people"]')?.click(); await new Promise((r) => setTimeout(r, 900)); const talk = document.querySelector('[data-action="direct"]'); if (!talk) return false; talk.click(); await new Promise((r) => setTimeout(r, 1500)); const box = document.querySelector('#draft'); if (box) { box.value = 'Hello'; box.dispatchEvent(new Event('input', { bubbles: true })); } return Boolean(document.querySelector('.composer'));`] },
  { id: 'backlog', steps: [go('backlog')] },
  { id: 'roadmap', steps: [go('roadmap')] },
  { id: 'issues', steps: [go('issues')] },
  { id: 'issue-filter', steps: [go('issues'), click('[data-action="filter-more"]')], after: click('[data-action="filter-more"]') },
  { id: 'reports', steps: [go('reports')] },
  // Requirements traceability and test management (the shop example has a small specification and a test run).
  // "check: true" pictures are not in the guide; take them with --only=… --out=… to look at those screens.
  { id: 'requirements', steps: [go('requirements')] },
  { id: 'trace', steps: [go('trace'), click('[data-action="trace-mode"][data-id="list"]')] },
  { id: 'trace-grid', check: true, steps: [go('trace'), click('[data-action="trace-mode"][data-id="grid"]')], after: click('[data-action="trace-mode"][data-id="list"]') },
  { id: 'requirement', check: true, steps: [go('requirements'), 'const keys = document.querySelectorAll(\'#view .q-table [data-action="open-issue"]\'); const el = keys[3]; if (!el) return false; el.click(); await new Promise((r) => setTimeout(r, 900)); return true;'] },
  { id: 'tests', steps: [go('tests')] },
  { id: 'testcase', check: true, steps: [go('tests'), click('#view .q-table [data-action="open-issue"]')] },
  { id: 'testrun', steps: [go('executions'), click('#view .q-exec')] },
  // Schedule (construction example) and planner (in-car example, switched to Scrum).
  { id: 'schedule', example: 'site', steps: [go('schedule')] },
  { id: 'planner', example: 'car', steps: [go('planner'), click('[data-action="planner-mode"][data-id="month"]')] },
  { id: 'schedule-car', check: true, example: 'car', steps: [go('schedule')] },
  { id: 'plan-switch', example: 'site', steps: [go('schedule'), click('[data-action="plan-switch"][data-mode="scrum"]')], after: closeAll },
  { id: 'planner-week', check: true, example: 'car', steps: [go('planner'), click('[data-action="planner-mode"][data-id="week"]')] },
  { id: 'planner-day', check: true, example: 'site', steps: [go('planner'), click('[data-action="planner-mode"][data-id="day"]')] },
  { id: 'planner-year', check: true, example: 'car', steps: [go('planner'), click('[data-action="planner-mode"][data-id="year"]')] },
  { id: 'report-pie', check: true, steps: [go('reports'), click('[data-action="report"][data-id="pie"]')] },
  { id: 'report-time', check: true, steps: [go('reports'), click('[data-action="report"][data-id="time"]'), "const s = document.querySelector('[data-report-group]'); if (!s) return false; s.value = 'type'; s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 700)); return true;"] },
  { id: 'dashboard', steps: [go('dashboard')] },
  { id: 'issues-group', check: true, steps: [go('issues'), "const s = document.querySelector('[data-issue-group]'); if (!s) return false; s.value = 'status'; s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 700)); return true;"] },
  { id: 'issue-format', check: true, steps: [go('requirements'), click('[data-action="new-quality"][data-type="requirement"]')], after: closeAll },
  // Pages: the workspace that has pages (the last in the left tree, the example's own), then its first page.
  {
    id: 'knowledge',
    steps: [`const spaces = [...document.querySelectorAll('#left [data-action="open-workspace"]')]; const space = spaces.find((item) => Number(item.querySelector('small')?.innerText || 0) > 0) || spaces[spaces.length - 1]; if (!space) return false; space.click(); await new Promise((r) => setTimeout(r, 900));
      const toggle = [...document.querySelectorAll('#left [data-action="toggle-workspace"]')].pop(); if (toggle && !document.querySelector('#left [data-action="open-article"]')) { toggle.click(); await new Promise((r) => setTimeout(r, 700)); }
      const page = document.querySelector('#left [data-action="open-article"]'); if (page) { page.click(); await new Promise((r) => setTimeout(r, 1200)); } document.activeElement?.blur?.(); return Boolean(page);`],
  },
  // The page editor scrolled to its end: Save and Close under the writing too. For checking only.
  { id: 'page-save-bottom', check: true, steps: [`const spaces = [...document.querySelectorAll('#left [data-action="open-workspace"]')]; const space = spaces.find((item) => Number(item.querySelector('small')?.innerText || 0) > 0) || spaces[spaces.length - 1]; if (!space) return false; space.click(); await new Promise((r) => setTimeout(r, 900)); const toggle = [...document.querySelectorAll('#left [data-action="toggle-workspace"]')].pop(); if (toggle && !document.querySelector('#left [data-action="open-article"]')) { toggle.click(); await new Promise((r) => setTimeout(r, 700)); } const page = document.querySelector('#left [data-action="open-article"]'); if (!page) return false; page.click(); await new Promise((r) => setTimeout(r, 1200)); document.activeElement?.blur?.(); const bar = document.querySelector('.doc-save-bar'); if (!bar) return false; bar.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 400)); return true;`] },
  // A database page: made from the workspace home, three records typed in, then its table (and board) view.
  { id: 'database', steps: [dbMake, dbFill, dbView('table')] },
  { id: 'database-board', steps: [dbMake, dbFill, dbView('board')] },
  { id: 'database-measure', check: true, steps: [dbMake, dbFill, dbView('table'), `const box = (sel) => { const el = document.querySelector(sel); if (!el) return sel + ': none'; const r = el.getBoundingClientRect(); return sel + ' x=' + Math.round(r.left) + ' w=' + Math.round(r.width) + ' sw=' + el.scrollWidth; }; return (['.doc-page', '.db', '.db-tools', '.db-table-wrap', '.db-table', '.db-table thead th:nth-child(2)', '.db-table thead th:nth-child(3)'].map(box).join(' | '));`] },
  { id: 'database-calendar', check: true, steps: [dbMake, dbFill, dbView('calendar')] },
  { id: 'database-record', check: true, steps: [dbMake, dbFill, dbView('table'), click('.db-table [data-action="db-open-record"]')], after: closeAll },
  // A page with an icon and a cover, and the "/" menu narrowed to what was typed after the slash.
  { id: 'page-slash', steps: [pageMake, pageDress, pageType('Weekly plan\n/to')], after: closeAll },
  { id: 'page-tree-mark', check: true, steps: [pageMake, pageDress, `const row = document.querySelector('#left .ws-row.active .ws-name'); if (!row) return 'no row'; return row.outerHTML.slice(0, 300) + ' || ' + [...row.children].map((el) => el.className.baseVal ?? el.className).map((c, i) => c + ':' + Math.round(row.children[i].getBoundingClientRect().left) + '/' + Math.round(row.children[i].getBoundingClientRect().width)).join(' ');`], after: closeAll },
  // A database shown inside a page (through the embed bar), read in the page's preview.
  { id: 'page-embed', steps: [closeAll, 'await new Promise((r) => setTimeout(r, 3000)); return true;', dbMake, dbFill, pageMake, pageType('Team tasks'),
    `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const tool = document.querySelector('.doc-toolbar [data-format="embed"]'); if (!tool) return 'no tool'; tool.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); await pause(400);
    const pick = document.querySelector('#doc-embed-choice'); const opt = [...(pick?.options || [])].find((o) => o.value.startsWith('database:')); if (!opt) return 'no database option'; pick.value = opt.value;
    document.querySelector('.doc-embed-bar [data-format="embed-apply"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); await pause(400);
    document.querySelector('[data-action="save-page"]')?.click(); await pause(900); document.querySelector('[data-action="page-mode"][data-id="read"]')?.click(); await pause(1200);
    const box = document.querySelector('.db-embed'); box?.scrollIntoView({ block: 'center' }); await pause(300); return box ? 'embedded rows=' + box.querySelectorAll('tbody tr').length : 'not embedded: ' + document.querySelector('.doc-body.reading')?.innerHTML.slice(0, 200);`], after: closeAll },
  // The "/" menu's choices put the blocks in; a block's grip moves it (checked by the editor's order of blocks).
  { id: 'page-blocks', check: true, steps: [pageMake, pageType('First line\n/togg'), pressKey('Enter'), pageType('\n/two'), pressKey('Enter'), pageType('\n/callout'), pressKey('Enter'),
    `const doc = document.querySelector('#page-doc'); const kinds = () => [...doc.children].map((el) => el.tagName.toLowerCase() + (el.className ? '.' + el.className.split(' ')[0] : '')).join(',');
    const before = kinds(); const first = doc.firstElementChild; const last = doc.querySelector('.columns'); if (!last) return 'no columns: ' + before;
    const box = last.getBoundingClientRect(); document.dispatchEvent(new MouseEvent('mousemove', { clientX: box.left + 20, clientY: box.top + 5, bubbles: true }));
    const grip = document.querySelector('.block-grip'); if (!grip || grip.hidden) return 'no grip: ' + before;
    const dt = new DataTransfer(); grip.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
    const top = first.getBoundingClientRect(); doc.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, clientX: top.left + 20, clientY: top.top + 2, bubbles: true, cancelable: true }));
    doc.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: top.left + 20, clientY: top.top + 2, bubbles: true, cancelable: true })); grip.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300)); return 'before=' + before + ' after=' + kinds() + ' toggle=' + Boolean(doc.querySelector('details.toggle')) + ' panel=' + Boolean(doc.querySelector('[data-panel]'));`], after: closeAll },
  { id: 'documents', steps: [go('documents'), click('[data-action="doc-tab"][data-id="all"]')] },
  { id: 'doc-template', steps: [go('documents'), click('[data-action="new-doc"]')], after: closeAll },
  // A project's Documents & files: links to documents and pages kept elsewhere, and the project's own files.
  { id: 'project-docs', steps: [go('project-docs')] },
  { id: 'doc-link', steps: [go('project-docs'), click('[data-action="project-doc-link"]')], after: closeAll },
  // The narrowest window (1100 px): the start page's header stays on one row, the menu labels on one line.
  { id: 'start-narrow', check: true, width: 1100, steps: [click('[data-action="menubar-home"]')], back: true },
  { id: 'shell-narrow', check: true, width: 1100, steps: [go('board')] },
  // All three panels folded: the side panels keep their titles written top to bottom, the bottom panel a bar.
  { id: 'folded', check: true, steps: [go('board'), click('[data-action="toggle-panel"][data-id="left"]'), click('[data-action="toggle-panel"][data-id="right"]'), click('[data-action="toggle-panel"][data-id="bottom"]')], after: `for (const id of ['left', 'right', 'bottom']) { document.querySelector('#menubar [data-action="toggle-panel"][data-id="' + id + '"]')?.click(); await new Promise((r) => setTimeout(r, 300)); } return true;` },
  { id: 'calendar', steps: [go('calendar')] },
  // ── pictures the guides, and the tutorial document place in their text
  { id: 'examples', steps: [click('[data-action="menubar-home"]'), 'document.querySelector(\'[data-card="examples"]\')?.scrollIntoView({ block: "start" }); await new Promise((r) => setTimeout(r, 700)); return true;'], back: true },
  { id: 'teams', steps: [go('teams')] },
  { id: 'projects', steps: [go('projects')] },
  { id: 'issue', steps: [openIssue('SHOP-9')] },
  { id: 'issue-new', steps: [click('[data-action="new-issue"]')], after: closeAll },
  // The description with the comments under it, and a reply box opened under the first comment.
  { id: 'issue-comments', steps: [openIssue('SHOP-9'), click('#issue-comments [data-action="reply-issue-comment"]'), `document.querySelector('#issue-comments')?.scrollIntoView({ block: 'start' }); document.activeElement?.blur?.(); await new Promise((r) => setTimeout(r, 500)); return true;`], after: click('[data-action="cancel-issue-reply"]') },
  { id: 'users', steps: [go('users')] },
  { id: 'issue-links', steps: [openIssue('SHOP-9'), click('[data-action="issue-tab"][data-id="links"]')], after: click('[data-action="issue-tab"][data-id="details"]') },
  { id: 'sprint-new', steps: [go('backlog'), click('[data-action="new-sprint"]')], after: closeAll },
  { id: 'timeline', steps: [go('timeline')] },
  { id: 'export', steps: [go('board'), click('[data-action="export-view"]')], after: closeAll },
  { id: 'page-template', steps: [click('#left [data-action="open-workspace"]'), click('#left [data-action="add-page"]')], after: closeAll },
  { id: 'search', steps: [search('결제')], after: search('') },
  { id: 'notifications', steps: [go('notifications')] },
  { id: 'doc-open', steps: [go('documents'), click('[data-action="doc-tab"][data-id="all"]'), 'const row = document.querySelector(\'#view [data-action="select-doc"]\'); if (!row) return false; row.click(); await new Promise((r) => setTimeout(r, 500)); const open = document.querySelector(\'#right [data-action="open-doc"]\'); if (!open) return false; open.click(); await new Promise((r) => setTimeout(r, 900)); return true;'], after: 'for (const el of [...document.querySelectorAll(\'[data-action="close-doc"]\')]) el.click(); await new Promise((r) => setTimeout(r, 400)); return true;' },
  { id: 'bottom', steps: [go('board'), `const card = [...document.querySelectorAll('#view [data-card]')].find((el) => el.innerText.includes('SHOP-9')); if (!card) return false; card.click(); await new Promise((r) => setTimeout(r, 700)); return true;`, click('[data-action="bottom-tab"][data-id="comments"]')], after: click('[data-action="bottom-tab"][data-id="activity"]') },
  { id: 'theme', steps: [click('[data-action="theme-menu"]')], after: closeAll },
  { id: 'audit', steps: [go('audit')] },
  { id: 'filters', steps: [go('filters')] },
  // The issue list's filter bar: one picture per kind of condition.
  { id: 'filter-bugs', steps: [pick([['type', 'bug'], ['state', 'open']])], after: unpick },
  { id: 'files', steps: [click('[data-menu="file"]')], after: closeAll },
  { id: 'shortcuts', steps: [click('[data-action="shortcuts"]')], after: closeAll },
  // The tutorial's first step: from the start page, Start the tutorial, confirm, and the coach box shows.
  {
    id: 'tutorial',
    steps: [click('[data-action="menubar-home"]'), click('[data-action="start-tutorial"]'), click('#modal [data-action="confirm-yes"]'), 'await new Promise((r) => setTimeout(r, 1200)); return !document.querySelector("#coach").hidden;'],
    after: 'const close = document.querySelector(\'[data-action="tutorial-close"]\'); if (close) close.click(); await new Promise((r) => setTimeout(r, 400)); return true;',
    reload: true,
  },
  // The settings window has a fixed size (lib.rs TOOL_KINDS): photograph it at that size, on its Database tab.
  { id: 'settings', page: 'tool=settings', width: 1000, height: 700, steps: [click('[data-action="settings-tab"][data-id="database"]')], after: click('[data-action="settings-tab"][data-id="start"]') },
];

let initScript = '';
async function openApp(lang, query = '') {
  // One start-up script at a time (an older one would set the other language again).
  if (initScript) await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: initScript });
  initScript = (await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('myworkspace-data-url', '${api}'); localStorage.setItem('myworkspace-session', '${token}'); const s = JSON.parse(localStorage.getItem('myworkspace-settings') || '{}'); Object.assign(s, { language: '${lang}', showWelcome: false, showStartPage: false, theme: 'light' }); localStorage.setItem('myworkspace-settings', JSON.stringify(s)); localStorage.setItem('myworkspace-language', '${lang}'); } catch {}` })).result?.identifier || '';
  // "path:chat.html" opens another page of the program (the chat window) instead of a tool of the main one.
  const target = query.startsWith('path:') ? `${query.slice(5)}?lang=${lang}` : (query ? `?${query}&lang=${lang}` : '');
  await cdp('Page.navigate', { url: `http://127.0.0.1:${webPort}/${target}` });
  await wait(4500);
  if (!query) await run(`const enter = document.querySelector('[data-action="connect-local"]'); if (enter) { enter.click(); await new Promise((r) => setTimeout(r, 1500)); } const c = document.querySelector('#modal [data-action="modal-cancel"]'); if (c) c.click(); await new Promise((r) => setTimeout(r, 400)); return true;`);
  // The language as a person switches it: the program's own language button, until the File menu reads right.
  const want = lang === 'en' ? 'File' : '파일';
  for (let i = 0; i < 2; i += 1) {
    const label = await run(`return document.querySelector('[data-menu="file"]')?.innerText.trim() || document.querySelector('#view h1')?.innerText || '';`);
    if (label.includes(want) || query) break;
    await run(`const b = document.querySelector('[data-action="language"]'); if (b) b.click(); await new Promise((r) => setTimeout(r, 900)); return true;`);
  }
  const after = await run(`return document.querySelector('[data-menu="file"]')?.innerText.trim() || document.querySelector('#view h1')?.innerText || '';`);
  console.log(dim(`  [${lang}] ${query || 'main'}: ${after}`));
}

async function shoot(id, lang) {
  const shot = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 78 });
  const file = path.join(outDir, `${id}.${lang}.jpg`);
  writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
  return file;
}

let made = 0;
let missed = 0;
try {
  for (const lang of ['ko', 'en']) {
    await loadExample(lang);
    await openApp(lang);
    for (const item of SHOTS) {
      if (only.size ? !only.has(item.id) : item.check) continue;
      let ok = true;
      // A picture of another example loads it first, and the shop example again afterwards.
      if (item.example) { await loadExample(lang, item.example); await openApp(lang); }
      try {
        if (item.width) await cdp('Emulation.setDeviceMetricsOverride', { width: item.width, height: item.height || 800, deviceScaleFactor: 1, mobile: false });
        if (item.page) { await openApp(lang, item.page); await wait(1500); for (const step of item.steps || []) ok = (await run(step)) !== false && ok; }
        else {
          for (const step of item.steps) {
            const result = await run(step);
            // A check step may answer with text (measurements): it is printed.
            if (typeof result === 'string') console.log(dim(`    ${result}`));
            ok = result !== false && ok;
          }
        }
        await wait(500);
        await shoot(item.id, lang);
        made += 1;
        console.log(`  ${ok ? green('✔ SHOT') : red('✖ PART')}  ${lang}  ${item.id}`);
        if (item.width) await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        if (item.after) await run(item.after);
        if (item.back) await run(`const home = document.querySelector('[data-action="menubar-home"]'); if (home && !document.querySelector('#app').classList.contains('on-start')) {} else if (home) home.click(); await new Promise((r) => setTimeout(r, 800)); return true;`);
        // The tutorial replaced the workspace with its own copy of the example: load ours again.
        if (item.reload || item.example) { await loadExample(lang); await openApp(lang); }
        if (item.page) await openApp(lang);
      } catch (error) {
        missed += 1;
        console.log(`  ${red('✖ FAIL')}  ${lang}  ${item.id}  ${dim(error.message.split('\n')[0])}`);
      }
    }
  }
} finally {
  await vite.close();
  stop();
  setTimeout(() => { for (const dir of [dataDir, profile]) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* still held */ } } }, 500);
}
console.log(`\n  ${made} pictures in ${path.relative(root, outDir)}${missed ? red(`, ${missed} failed`) : ''}`);
process.exit(missed ? 1 : 0);
