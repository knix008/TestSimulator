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

// ── a stand-in for a local Ollama server, so the assistant's pictures need no model: fixed answers per task
const ASSIST_ANSWERS = {
  actions: {
    en: '- [ ] Finish the payment fixes — Kim, by Thursday\n- [ ] Write the release notes — Lee, before the beta (December 15)\n- [ ] Ask the support team who updates the help pages — Park\n- [ ] Move the next sync to Tuesday',
    ko: '- [ ] 결제 수정 마무리 — 김, 목요일까지\n- [ ] 릴리스 노트 쓰기 — 이, 베타 전 (12월 15일)\n- [ ] 도움말 페이지를 누가 고칠지 지원팀에 묻기 — 박\n- [ ] 다음 회의를 화요일로 옮기기',
  },
  summarize: {
    en: 'The beta ships on December 15 if the payment fixes pass review.\n\n- Kim finishes the payment fixes by Thursday.\n- Lee writes the release notes before the beta.\n- The help pages still need an owner; Park asks the support team.',
    ko: '결제 수정이 검토를 통과하면 베타는 12월 15일에 나갑니다.\n\n- 김: 목요일까지 결제 수정 마무리\n- 이: 베타 전에 릴리스 노트 작성\n- 도움말 페이지 담당이 아직 없어 박이 지원팀에 묻기로 함',
  },
};
const { createServer: createHttpServer } = await import('node:http');
const ollama = createHttpServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const asked = JSON.parse(body || '{}');
    const system = asked.messages?.[0]?.content || '';
    const korean = /[가-힣]/.test(asked.messages?.[1]?.content || '');
    const task = /action items/.test(system) ? 'actions' : 'summarize';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ model: asked.model, message: { role: 'assistant', content: ASSIST_ANSWERS[task][korean ? 'ko' : 'en'] }, done: true, done_reason: 'stop' }));
  });
});
const ollamaPort = await free();
await new Promise((resolve) => ollama.listen(ollamaPort, '127.0.0.1', resolve));
process.on('exit', () => ollama.close());

async function loadExample(lang, id = 'shop', { assistant = false } = {}) {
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
  // The assistant's pictures: on, through the stand-in above.
  if (assistant) next.assistant = { provider: 'ollama', model: 'llama3.2', url: `http://127.0.0.1:${ollamaPort}` };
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
/**
 * Typing through the input method, as a Hangul keyboard does: { ime: ['ㅎ', '하', '한', '|한', ...] } sets the
 * letter being composed, and an entry starting with "|" commits it. Each state waits a moment, as the
 * program draws itself again on every input.
 */
const typeIme = async (step) => {
  for (const state of step.ime) {
    if (state.startsWith('|')) await cdp('Input.insertText', { text: state.slice(1) });
    else await cdp('Input.imeSetComposition', { text: state, selectionStart: state.length, selectionEnd: state.length });
    await new Promise((r) => setTimeout(r, 120));
  }
  return true;
};
const run = async (expression) => {
  if (typeof expression === 'object' && expression?.ime) return typeIme(expression);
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
/** Adds a view of that type to the open database from its "+ View" list (and shows it). */
const dbAddView = (type) => `const pick = document.querySelector('[data-db-add-view]'); if (!pick) return false;
  if (![...document.querySelectorAll('.db-tab')].some((el) => el.querySelector('[data-icon="${type === 'chart' ? 'chart' : 'send'}"]'))) { pick.value = ${JSON.stringify(type)}; pick.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 900)); }
  else [...document.querySelectorAll('.db-tab')].find((el) => el.querySelector('[data-icon="${type === 'chart' ? 'chart' : 'send'}"]')).click();
  await new Promise((r) => setTimeout(r, 600)); document.querySelector('[data-db]')?.scrollIntoView({ block: 'start' }); return Boolean(document.querySelector('.db-body-${type}'));`;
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
/** Richer blocks in both languages: an equation in a line and as a block, coloured code, a diagram, a bookmark card, a toggle heading and a button. */
const RICH = {
  en: 'The area of a circle is $$\\pi r^2$$, and the roots of a quadratic are:\n\n```math\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n```\n\n```javascript\n// Ship when every check passes\nfunction ready(checks) {\n  return checks.every((check) => check.ok === true);\n}\n```\n\n```diagram\nflowchart LR\nA[Write] --> B{Review}\nB -- approve --> C([Publish])\nB -- change --> A\n```\n\n[[bookmark:https://example.com/release-notes | Release notes | What changed in each version, with links to the issues.]]\n\n[[toggle:h2]] Details for reviewers\n\nRead the checklist before approving.\n\n[[/toggle]]\n\n[[button:Add a daily note]]\n\n- [ ] {{today}} note by {{me}}\n\n[[/button]]',
  ko: '원의 넓이는 $$\\pi r^2$$ 이고, 이차방정식의 근은 다음과 같습니다.\n\n```math\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n```\n\n```javascript\n// 모든 검사를 통과하면 배포\nfunction ready(checks) {\n  return checks.every((check) => check.ok === true);\n}\n```\n\n```diagram\nflowchart LR\nA[작성] --> B{검토}\nB -- 승인 --> C([게시])\nB -- 수정 --> A\n```\n\n[[bookmark:https://example.com/release-notes | 릴리스 노트 | 판마다 바뀐 것과 관련 이슈 링크.]]\n\n[[toggle:h2]] 검토자를 위한 자세한 내용\n\n승인 전에 점검표를 읽으세요.\n\n[[/toggle]]\n\n[[button:오늘 메모 추가]]\n\n- [ ] {{today}} {{me}}의 메모\n\n[[/button]]',
};
/** Writes the open page's text through its Markdown source, saves it, and opens it for reading. */
const pageRich = (read = true) => `const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const lang = document.documentElement.lang === 'en' ? 'en' : 'ko'; const text = ${JSON.stringify(RICH)}[lang];
  document.querySelector('[data-action="page-source"]')?.click(); await pause(600);
  const box = document.querySelector('#page-body'); if (!box) return false; box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); await pause(300);
  document.querySelector('[data-action="page-source"]')?.click(); await pause(700);
  if (${read}) { document.querySelector('[data-action="save-page"]')?.click(); await pause(900); document.querySelector('[data-action="page-mode"][data-id="read"]')?.click(); await pause(1200); }
  return true;`;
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
  // The chat window's settings window (Settings, left of Minimize): a fixed 480 × 600, nothing cut off or scrolled.
  { id: 'talk-settings', page: 'path:chat.html?tool=settings', width: 480, height: 600, steps: [`await new Promise((r) => setTimeout(r, 600));
    const body = document.querySelector('.ts-body'); const page = document.querySelector('.talk-settings'); if (!page) return false;
    const cut = [...document.querySelectorAll('.ts-section, .ts-foot button')].filter((el) => el.getBoundingClientRect().bottom > innerHeight || el.getBoundingClientRect().right > innerWidth).length;
    return 'body ' + body.scrollHeight + '/' + body.clientHeight + ' page ' + document.documentElement.scrollHeight + '/' + innerHeight + ' cut=' + cut + (body.scrollHeight <= body.clientHeight && cut === 0 ? ' OK' : ' OVERFLOW');`] },
  // Leaving a room: someone else leaves a group (the administrator sees the line saying so), then the administrator
  // is asked, leaves, and the room is gone from their list; the last one to leave deletes it. For checking only.
  { id: 'talk-leave', check: true, page: 'path:chat.html', width: 420, height: 700, steps: [`const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const base = (localStorage.getItem('myworkspace-data-url') || location.origin).replace(/\\/$/, ''); const admin = localStorage.getItem('myworkspace-session') || sessionStorage.getItem('myworkspace-session');
    const api = async (path, method, body, token) => { const r = await fetch(base + path, { method: method || 'GET', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
    const me = (await api('/api/session', 'GET', null, admin)).user.id; const others = (await api('/api/chat/people', 'GET', null, admin)).people.filter((p) => p.id !== me).slice(0, 2);
    const signIn = async (person) => { await api('/api/users/password', 'POST', { userId: person.id, password: 'Leave-Test-12', mustChange: false }, admin); return (await api('/api/session', 'POST', { account: person.login || person.email || person.id, password: 'Leave-Test-12' })).token; };
    const first = await signIn(others[0]); const second = await signIn(others[1]); if (!first || !second) return 'sign-in failed BROKEN';
    window.__leave = { base, admin, second, me, others };
    const en = document.documentElement.lang === 'en';
    const room = (await api('/api/chat/rooms', 'POST', { kind: 'group', name: en ? 'Release check' : '출시 점검', members: others.map((p) => p.id) }, admin)).room;
    await api('/api/chat/messages', 'POST', { roomId: room.id, body: en ? 'Can everyone look at the release list?' : '출시 목록 같이 봐 주세요.' }, admin);
    await api('/api/chat/messages', 'POST', { roomId: room.id, body: en ? 'I am handing this over to Haeun.' : '이 일은 하은 님께 넘깁니다.' }, first);
    const gone = await api('/api/chat/leave', 'POST', { roomId: room.id }, first); window.__leave.room = room.id; localStorage.setItem('shots-leave', JSON.stringify(window.__leave));
    document.querySelector('[data-pane="talks"]')?.click(); await pause(3000);
    const row = document.querySelector('[data-room="' + room.id + '"]'); if (!row) return 'room not listed BROKEN'; const preview = row.querySelector('small')?.textContent;
    row.click(); await pause(1500);
    const line = document.querySelector('.talk-left')?.textContent || ''; document.querySelector('[data-action="leave-room"]')?.click(); await pause(500);
    return 'first left: removed=' + gone.removed + ' | list preview: ' + preview + ' | line: ' + line + ' | asked=' + Boolean(document.querySelector('.talk-leave-ask')) + (line.includes(others[0].name) && document.querySelector('.talk-leave-ask') && gone.removed === false ? ' OK' : ' BROKEN');`] },
  { id: 'talk-leave-done', check: true, page: 'path:chat.html', width: 420, height: 700, steps: [`const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const { base, second, others, room } = JSON.parse(localStorage.getItem('shots-leave') || '{}'); localStorage.removeItem('shots-leave'); if (!room) return 'run talk-leave first BROKEN';
    const api = async (path, method, body, token) => { const r = await fetch(base + path, { method: method || 'GET', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
    document.querySelector('[data-pane="talks"]')?.click(); await pause(1200); document.querySelector('[data-room="' + room + '"]')?.click(); await pause(1200);
    document.querySelector('[data-action="leave-room"]')?.click(); await pause(400); document.querySelector('[data-action="leave-yes"]')?.click(); await pause(1500);
    const listed = Boolean(document.querySelector('[data-room="' + room + '"]')); const listHtml = document.querySelector('.rooms') ? document.querySelector('.rooms').innerHTML.slice(0, 200) : 'NO .rooms; stage=' + (document.querySelector('.stage')?.innerHTML || '').replace(/<svg[^]*?svg>/g, '').slice(0, 400); const note = document.querySelector('.talk-note')?.textContent || '';
    const theirs = (await api('/api/chat/rooms', 'GET', null, second)).rooms.find((r) => r.id === room);
    const lines = (await api('/api/chat/messages?room=' + room, 'GET', null, second)).messages.filter((m) => m.kind === 'left').length;
    const last = await api('/api/chat/leave', 'POST', { roomId: room }, second);
    return 'empty line=' + Boolean(document.querySelector('.rooms .empty')) + ' | admin list has it=' + listed + ' note="' + note + '" | the last one still has it=' + Boolean(theirs) + ' members=' + (theirs?.members.length) + ' left lines=' + lines + ' | last leaves: removed=' + last.removed + (!listed && document.querySelector('.rooms .empty, .rooms .room') && theirs && theirs.members.length === 1 && lines === 2 && last.removed === true ? ' OK' : ' BROKEN');`] },
  // Saving a conversation: a message and a picture sent, then "Save as text" and "Save all" (ZIP); the files the
  // window offers are caught and read back. For checking only.
  { id: 'talk-save', check: true, page: 'path:chat.html', width: 420, height: 700, steps: [`const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector('[data-pane="people"]')?.click(); await pause(900); const talk = document.querySelector('[data-action="direct"]'); if (!talk) return 'no person'; talk.click(); await pause(1500);
    const box = document.querySelector('#draft'); box.value = document.documentElement.lang === 'en' ? 'Here is the floor plan.\\nSecond line.' : '평면도 보냅니다.\\n둘째 줄입니다.'; document.querySelector('.composer').requestSubmit(); await pause(1200);
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80; const g = canvas.getContext('2d'); g.fillStyle = '#4c8ef7'; g.fillRect(0, 0, 120, 80); g.fillStyle = '#fff'; g.fillRect(20, 20, 80, 40);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png')); const input = document.querySelector('#file'); const dt = new DataTransfer(); dt.items.add(new File([blob], 'plan.png', { type: 'image/png' })); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 30 && !document.querySelector('.talk-picture[src]'); i += 1) await pause(200);
    return 'picture shown=' + Boolean(document.querySelector('.talk-picture[src]')) + ' settings button=' + Boolean(document.querySelector('.titlebar [data-action="open-settings"]'));`,
    `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const caught = []; const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) caught.push({ name: this.download, href: this.href }); else click.call(this); };
    document.querySelector('[data-action="save-text"]').click(); await pause(1500); document.querySelector('[data-action="save-all"]').click(); await pause(2500);
    HTMLAnchorElement.prototype.click = click; if (caught.length < 2) return 'caught ' + caught.length;
    const text = await (await fetch(caught[0].href)).text(); const zip = new Uint8Array(await (await fetch(caught[1].href)).arrayBuffer());
    const names = []; for (let i = 0; i + 46 < zip.length; i += 1) { if (zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 1 && zip[i + 3] === 2) { const len = zip[i + 28] | (zip[i + 29] << 8); names.push(new TextDecoder().decode(zip.slice(i + 46, i + 46 + len))); } }
    window.__talkSaved = text; await pause(300);
    return 'files=' + caught.map((c) => c.name).join(',') + ' zip=[' + names.join(',') + '] note=' + (document.querySelector('.talk-note')?.textContent || '') + ' text: ' + JSON.stringify(text.slice(0, 400));`] },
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
  // A chart view (records counted by status) and a form view, each added from "+ View".
  { id: 'database-chart', steps: [dbMake, dbFill, dbAddView('chart')] },
  { id: 'database-form', check: true, steps: [dbMake, dbFill, dbAddView('form')] },
  // Sub-items switched on under Properties, then one added under the first record.
  { id: 'database-subitems', check: true, steps: [dbMake, dbFill, dbView('table'),
    `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); document.querySelector('[data-db] [data-action="db-panel"][data-id="props"]')?.click(); await pause(600);
    const box = document.querySelector('[data-db-feature="subItems"]'); if (!box) return 'no feature box'; if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); await pause(800); }
    document.querySelector('[data-db] [data-action="db-panel"][data-id="props"]')?.click(); await pause(500);
    const add = document.querySelector('.db-table [data-action="db-add-sub"]'); if (!add) return 'no add-sub'; add.click(); await pause(900);
    const title = document.querySelector('.db-record-modal [name="title"]'); if (!title) return 'no record dialog'; title.value = 'Sub task'; title.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.db-record-modal [type="submit"]')?.click(); await pause(900);
    return 'rows=' + [...document.querySelectorAll('.db-table tbody tr')].map((tr) => (tr.classList.contains('db-sub') ? '  ' : '') + (tr.querySelector('.db-in.title')?.value || '')).join(' | ');`] },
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
  // Equations, coloured code, a diagram, a bookmark card, a toggle heading and a button, as read.
  { id: 'page-rich', steps: [pageMake, pageDress, pageRich(true), `document.querySelector('.doc-body.reading .math-inline')?.closest('p')?.scrollIntoView({ block: 'start' }); await new Promise((r) => setTimeout(r, 500)); return Boolean(document.querySelector('.doc-body.reading figure.diagram svg'));`], after: closeAll },
  // The same blocks while writing: sources with previews, the language list on a code block, "/diagram" inserting one.
  { id: 'page-rich-edit', check: true, steps: [pageMake, pageRich(false), `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const doc = document.querySelector('#page-doc');
    const code = doc.querySelector('pre[data-lang="javascript"] code'); const sel = getSelection(); sel.selectAllChildren(code); sel.collapseToStart(); doc.focus(); await pause(400);
    const picker = document.querySelector('.code-lang-picker'); const pickerOk = picker && !picker.hidden && picker.value === 'javascript';
    picker.value = 'python'; picker.dispatchEvent(new Event('change')); await pause(300);
    sel.selectAllChildren(doc); sel.collapseToEnd(); document.execCommand('insertParagraph'); for (const ch of '/diagr') document.execCommand('insertText', false, ch); await pause(400);
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await pause(500);
    const pres = [...doc.querySelectorAll('pre')].map((pre) => pre.dataset.lang || 'plain').join(',');
    doc.querySelector('pre[data-lang="python"]')?.scrollIntoView({ block: 'start' }); await pause(300);
    return 'picker=' + pickerOk + ' pres=' + pres + ' previews=' + doc.querySelectorAll('[data-preview] svg, [data-preview] math').length + ' math-inline=' + doc.querySelectorAll('.math-inline math').length + ' bookmark=' + Boolean(doc.querySelector('.bookmark')) + ' button=' + Boolean(doc.querySelector('.button-block'));`], after: closeAll },
  // Pressing a page's button puts its content under it (checked by the number of tasks before and after).
  { id: 'page-button', check: true, steps: [pageMake, pageRich(true), `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const count = () => document.querySelectorAll('.doc-body.reading .task-item').length;
    const before = count(); const run = document.querySelector('.doc-body.reading .page-button-run'); if (!run) return 'no button'; run.click(); await pause(1500); run.closest('.page-button')?.scrollIntoView({ block: 'center' }); await pause(300);
    return 'tasks ' + before + ' -> ' + count() + ' | ' + (document.querySelector('.doc-body.reading .task-item')?.textContent || '');`], after: closeAll },
  // The bookmark bar reads a public page's title through the data service and puts in a card.
  { id: 'page-bookmark', check: true, steps: [pageMake, pageType('Links'), `const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector('.doc-toolbar [data-format="bookmark"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); await pause(300);
    const box = document.querySelector('#doc-bookmark-url'); if (!box || box.closest('[hidden]')) return 'no bar'; box.value = 'https://example.com/';
    document.querySelector('.doc-bookmark-bar [data-format="bookmark-apply"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 40 && !document.querySelector('#page-doc .bookmark'); i += 1) await pause(250);
    const card = document.querySelector('#page-doc .bookmark'); card?.scrollIntoView({ block: 'center' }); await pause(300);
    return card ? 'card title=' + card.dataset.title + ' url=' + card.dataset.bookmark : 'no card';`], after: closeAll },
  // Publishing to the web: the page details show the public address; the address answers without signing in.
  { id: 'page-publish', steps: [pageMake, pageDress, pageRich(true), `const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const go = document.querySelector('[data-action="page-publish"][data-on="1"]'); if (!go) return 'no publish button'; go.click(); await pause(1200);
    const box = document.querySelector('[data-fold="page-publish"]'); box?.scrollIntoView({ block: 'start' }); await pause(300);
    const url = document.querySelector('.publish-url input')?.value || ''; if (!url) return 'no address';
    const answer = await fetch(url); const text = await answer.text();
    await pause(800); document.querySelector('[data-fold="page-publish"]')?.scrollIntoView({ block: 'start' }); await pause(300);
    return 'url=' + url + ' status=' + answer.status + ' title=' + (/<title>([^<]*)<\\/title>/.exec(text)?.[1] || '') + ' script=' + /<script/i.test(text) + ' math=' + text.includes('<math') + ' svg=' + text.includes('<svg');`], after: closeAll },
  // A locked page reads only (no editor, no Edit button) with a banner that unlocks it.
  { id: 'page-lock', steps: [pageMake, pageDress, pageRich(true), `const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const lock = document.querySelector('[data-action="page-lock"][data-on="1"]'); if (!lock) return 'no lock button'; lock.click(); await pause(1000);
    const banner = document.querySelector('.lock-banner'); document.querySelector('.doc-page')?.scrollIntoView({ block: 'start' }); await pause(300);
    const state = 'banner=' + Boolean(banner) + ' editor=' + Boolean(document.querySelector('#page-doc')) + ' edit-button=' + Boolean(document.querySelector('[data-action="page-mode"][data-id="edit"]'));
    return state;`], after: `const unlock = document.querySelector('.lock-banner [data-action="page-lock"]'); unlock?.click(); await new Promise((r) => setTimeout(r, 600)); ${closeAll}` },
  // A link to another page through the "/" menu, and the linked page listing the page that points at it.
  { id: 'page-backlinks', steps: [pageMake, `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const title = document.querySelector('#page-title'); title.value = document.documentElement.lang === 'en' ? 'Release checklist' : '출시 점검표'; title.dispatchEvent(new Event('input', { bubbles: true })); await pause(200); return true;`,
    pageType('See '), `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const doc = document.querySelector('#page-doc'); doc.focus();
    for (const ch of '/page li') document.execCommand('insertText', false, ch); await pause(400);
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await pause(500);
    const pick = document.querySelector('#doc-page-ref'); const mode = document.querySelector('#doc-page-mode')?.value; const opt = [...(pick?.options || [])].find((o) => o.value && !/New page|새 페이지/.test(o.textContent)) || pick?.options[0]; if (!opt) return 'no page to link (mode ' + mode + ')';
    pick.value = opt.value; document.querySelector('.doc-page-bar [data-format="pagemacro-apply"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); await pause(400);
    const chip = doc.querySelector('.page-chip[data-page-link]'); if (!chip) return 'no chip (mode ' + mode + ')';
    const target = chip.dataset.pageLink; document.querySelector('[data-action="save-page"]')?.click(); await pause(1200);
    const open = [...document.querySelectorAll('[data-action="open-article"]')].find((el) => el.dataset.id === target); if (!open) return 'cannot open target';
    open.click(); await pause(1200); document.querySelector('[data-action="page-mode"][data-id="read"]')?.click(); await pause(900);
    const list = document.querySelector('.doc-backlinks'); list?.scrollIntoView({ block: 'center' }); await pause(300);
    return 'mode=' + mode + ' backlinks=' + (list ? [...list.querySelectorAll('.backlink b')].map((b) => b.textContent).join('|') : 'none');`], after: closeAll },
  // Database automations: when Status becomes Done, the date is set and the creator hears of it; one record moved to Done.
  { id: 'database-automation', example: 'shop', steps: [dbMake, dbFill, dbView('table'), `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const en = document.documentElement.lang === 'en';
    const q = (sel) => document.querySelector(sel); const set = async (sel, value) => { const el = q(sel); if (!el) return false; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); await pause(500); return true; };
    const optionOf = (sel, text) => [...(q(sel)?.options || [])].find((o) => o.textContent.trim() === text)?.value;
    if (!q('.db-autos')) { q('[data-db] [data-action="db-panel"][data-id="automations"]')?.click(); await pause(600); }
    if (!q('.db-auto-card')) { q('[data-action="db-auto-add"]')?.click(); await pause(700); }
    await set('.db-auto-name', en ? 'Finish done work' : '완료 처리');
    await set('[data-db-auto-field="trigger.type"]', 'edited');
    await set('[data-db-auto-field="trigger.prop"]', optionOf('[data-db-auto-field="trigger.prop"]', en ? 'Status' : '상태'));
    await set('[data-db-auto-field="trigger.to"]', optionOf('[data-db-auto-field="trigger.to"]', en ? 'Done' : '완료'));
    await set('[data-db-auto-field="actions.0.prop"]', optionOf('[data-db-auto-field="actions.0.prop"]', en ? 'Date' : '날짜'));
    await set('[data-db-auto-field="actions.0.value"]', '@today');
    if (!q('[data-db-auto-field="actions.1.type"]')) { q('[data-action="db-auto-action-add"]')?.click(); await pause(700); }
    await set('[data-db-auto-field="actions.1.text"]', en ? 'Done: {title}' : '완료: {title}');
    const status = q('.db-table tbody tr td.t-status select'); const done = [...(status?.options || [])].find((o) => o.textContent.trim() === (en ? 'Done' : '완료'));
    if (status && done) { status.value = done.value; status.dispatchEvent(new Event('change', { bubbles: true })); await pause(1000); }
    q('[data-db]')?.scrollIntoView({ block: 'start' }); await pause(400);
    return 'runs=' + (q('.db-auto-head small')?.textContent || '') + ' actions=' + document.querySelectorAll('.db-auto-action').length;`], after: closeAll },
  // The web clipper in the new-page window: a public article fetched and shown as the page it will become.
  { id: 'page-clip', steps: [`const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const en = document.documentElement.lang === 'en';
    const space = document.querySelector('#left [data-action="open-workspace"]'); if (!space) return 'no workspace'; space.click(); await pause(900);
    document.querySelector('[data-action="add-page"]')?.click(); await pause(1000);
    document.querySelector('#modal [data-action="template-pick"][data-id="clip"]')?.click(); await pause(700);
    const box = document.querySelector('#clip-url'); if (!box) return 'no clip box'; box.value = en ? 'https://en.wikipedia.org/wiki/Kanban_board' : 'https://ko.wikipedia.org/wiki/%EC%B9%B8%EB%B0%98_%EB%B3%B4%EB%93%9C';
    document.querySelector('#clip-form').requestSubmit();
    for (let i = 0; i < 80 && !document.querySelector('#modal .tpl-preview-body') && !document.querySelector('.clip-error'); i += 1) await pause(250);
    await pause(800); const body = document.querySelector('#modal .tpl-preview-body');
    return body ? 'clipped: ' + document.querySelector('#modal .tpl-preview-head b')?.textContent + ' blocks=' + body.children.length : 'failed: ' + (document.querySelector('.clip-error')?.textContent || 'timeout');`], after: closeAll },
  // The writing assistant on a page's notes: "Find action items" answered (by a stand-in model for the picture).
  { id: 'page-assist', assistant: true, steps: [pageMake, `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const en = document.documentElement.lang === 'en'; const title = document.querySelector('#page-title'); title.value = en ? 'Weekly sync' : '주간 회의'; title.dispatchEvent(new Event('input', { bubbles: true })); await pause(200); return true;`,
    `const en = document.documentElement.lang === 'en'; const text = en
      ? 'We reviewed the launch plan. The beta goes out on December 15 if the payment fixes pass review.\\nKim will finish the payment fixes by Thursday.\\nLee writes the release notes before the beta.\\nWe still need someone to update the help pages; Park offered to check with the support team.\\nThe next sync moves to Tuesday.'
      : '출시 계획을 검토했습니다. 결제 수정이 검토를 통과하면 베타는 12월 15일에 나갑니다.\\n김 님이 목요일까지 결제 수정을 마무리합니다.\\n이 님이 베타 전에 릴리스 노트를 씁니다.\\n도움말 페이지를 고칠 사람이 아직 없어, 박 님이 지원팀에 물어보기로 했습니다.\\n다음 회의는 화요일로 옮깁니다.';
    const doc = document.querySelector('#page-doc'); if (!doc) return false; doc.focus(); const sel = getSelection(); sel.selectAllChildren(doc); sel.collapseToEnd();
    for (const line of text.split('\\n')) { document.execCommand('insertText', false, line); document.execCommand('insertParagraph'); }
    await new Promise((r) => setTimeout(r, 400)); return true;`,
    `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const doc = document.querySelector('#page-doc'); const sel = getSelection(); sel.selectAllChildren(doc);
    const open = document.querySelector('[data-action="page-assist"]'); if (!open) return 'no AI button'; open.click(); await pause(900);
    const run = document.querySelector('#modal [data-action="assist-run"][data-id="actions"]'); if (!run) return 'no task button'; run.click();
    for (let i = 0; i < 40 && !document.querySelector('.assist-answer') && !document.querySelector('.assist-error'); i += 1) await pause(250);
    await pause(400); return document.querySelector('.assist-answer') ? 'scope=' + document.querySelector('.assist-scope')?.textContent + ' tasks=' + document.querySelectorAll('.assist-answer .task-item, .assist-answer li').length : 'error: ' + (document.querySelector('.assist-error')?.textContent || 'timeout');`], after: closeAll },
  // The answer put under the notes ("Insert below"), and a summary replacing the selection: for checking only.
  { id: 'page-assist-apply', check: true, assistant: true, steps: [pageMake, `const doc = document.querySelector('#page-doc'); doc.focus(); const sel = getSelection(); sel.selectAllChildren(doc); sel.collapseToEnd();
    for (const line of ['First line of notes.', 'Second line of notes.', 'Third line stays.']) { document.execCommand('insertText', false, line); document.execCommand('insertParagraph'); } await new Promise((r) => setTimeout(r, 300)); return true;`,
    `const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const doc = document.querySelector('#page-doc'); const blocks = [...doc.children];
    const range = document.createRange(); range.setStart(blocks[0], 0); range.setEnd(blocks[1], blocks[1].childNodes.length); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    document.querySelector('[data-action="page-assist"]').click(); await pause(800); const scope = document.querySelector('.assist-scope')?.textContent;
    document.querySelector('#modal [data-action="assist-run"][data-id="summarize"]').click(); for (let i = 0; i < 40 && !document.querySelector('.assist-answer'); i += 1) await pause(250);
    document.querySelector('#modal [data-action="assist-apply"][data-id="replace"]').click(); await pause(900);
    const after = [...document.querySelector('#page-doc').children].map((el) => el.tagName.toLowerCase() + ':' + el.textContent.slice(0, 24)).join(' | ');
    const marks = document.querySelectorAll('#page-doc [data-assist-mark]').length;
    return 'scope=' + scope + ' marks=' + marks + ' after=' + after;`], after: closeAll },
  // Hangul typed through the input method into search boxes that filter as you type: the screen is drawn again
  // on every input, and the half-made letter must survive it (the box stays the same element). For checking only.
  // Enter in an empty "Search everything" box lists everything the person may see. For checking only.
  { id: 'search-empty', check: true, steps: [`const box = document.querySelector('#quick-search'); box.focus(); box.value = ''; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })); await new Promise((r) => setTimeout(r, 900));
    const hits = document.querySelectorAll('#view .search-hit').length; const tabs = [...document.querySelectorAll('#view .search-tabs .tab')].map((tab) => tab.textContent.trim()).join(' | ');
    return 'hits=' + hits + ' tabs=' + tabs + (hits ? ' OK' : ' EMPTY');`], after: closeAll },
  { id: 'ime-search', check: true, steps: [go('plans'), `const box = document.querySelector('#screen-find'); if (!box) return 'no box'; box.focus(); box.value = ''; return true;`, { ime: ['ㄱ', '고', '|고', 'ㄱ', '객', '|객', 'ㅈ', '지', '|지', 'ㅇ', '원', '|원'] },
    `await new Promise((r) => setTimeout(r, 300)); const box = document.querySelector('#screen-find'); return 'plans: value=' + box.value + ' focused=' + (document.activeElement === box) + (box.value === '고객지원' ? ' OK' : ' BROKEN');`,
    go('documents'), `const box = document.querySelector('#doc-filter') || document.querySelector('#screen-find'); if (!box) return 'no doc box'; box.focus(); box.value = ''; return true;`, { ime: ['ㄱ', '고', '|고', 'ㄱ', '객', '|객', 'ㅈ', '지', '|지', 'ㅇ', '원', '|원'] },
    `await new Promise((r) => setTimeout(r, 300)); const box = document.activeElement; return 'documents: id=' + box.id + ' value=' + box.value + (box.value === '고객지원' ? ' OK' : ' BROKEN');`,
    `document.querySelector('#quick-search')?.focus(); document.querySelector('#quick-search').value = ''; return true;`, { ime: ['ㅁ', '모', '|모'] },
    `const box = document.querySelector('#quick-search'); box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true })); await new Promise((r) => setTimeout(r, 400)); return 'composing Enter ignored: view=' + document.querySelector('#view .search-page') ;`], after: closeAll },
  // A row of the cross-project plan opens what it names: an epic its issue, a version its project's releases.
  { id: 'plans-open', check: true, example: 'car', steps: [go('plans'),
    `const row = document.querySelector('#view [data-action="planner-open"][data-kind="issue"]'); if (!row) return 'no epic row BROKEN'; const label = row.querySelector('b').textContent; row.click(); await new Promise((r) => setTimeout(r, 400)); const title = document.querySelector('#view')?.textContent || ''; return 'epic: ' + label + (title.includes(label) && document.querySelector('#view .page.issue') ? ' OK' : ' view=' + (document.querySelector('#view')?.firstElementChild?.className || '?'));`,
    go('plans'),
    `const row = document.querySelector('#view [data-action="planner-open"][data-kind="version"]'); if (!row) return 'no version row BROKEN'; const label = row.querySelector('b').textContent; row.click(); await new Promise((r) => setTimeout(r, 400)); return 'version: ' + label + (document.querySelector('#view')?.textContent.includes(label) && document.querySelector('[data-action="release-notes"]') ? ' OK' : ' BROKEN');`], after: closeAll },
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
  // Every row of the bottom panel's tabs opens what it is about on a double-click (as a person does it: two clicks
  // on the same spot, the second landing on whatever the first click's repaint left there, then the dblclick).
  { id: 'bottom-open', check: true, example: 'shop', steps: [go('board'), `const card = [...document.querySelectorAll('#view [data-card]')].find((el) => el.innerText.includes('SHOP-9')); if (!card) return false; card.click(); await new Promise((r) => setTimeout(r, 700)); return true;`,
    `const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const where = () => { const shown = document.querySelector('.modal.file-view'); if (shown) return 'file viewer | ' + shown.querySelector('h2').textContent.trim() + (shown.querySelector('.file-view-text, .file-view-picture') ? ' (shown)' : ''); const flash = document.querySelector('#view .comment.flash'); const v = document.querySelector('#view')?.firstElementChild; return (flash ? 'comment flashes | ' : '') + (v?.className || '?') + ' | ' + (document.querySelector('#view h1, #view h2, #view .doc-title-input, #view .issue-key')?.textContent || document.querySelector('#view .doc-title-input')?.value || '').trim().slice(0, 40); };
    const dbl = async (el) => { const box = el.getBoundingClientRect(); const x = box.left + Math.min(40, box.width / 2), y = box.top + box.height / 2; el.click(); await wait(120); const again = document.elementFromPoint(x, y); again?.click(); again?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: x, clientY: y })); await wait(700); };
    const out = [];
    for (const tab of ['activity', 'notices', 'comments', 'files']) {
      document.querySelector('[data-action="go"][data-view="board"]')?.click(); await wait(600);
      const card = [...document.querySelectorAll('#view [data-card]')].find((el) => el.innerText.includes('SHOP-9')); card?.click(); await wait(500);
      document.querySelector('[data-action="bottom-tab"][data-id="' + tab + '"]')?.click(); await wait(500);
      const rows = [...document.querySelectorAll('#bottom .bottom-body .bottom-row, #bottom .bottom-body .bottom-comment')];
      if (!rows.length) { out.push(tab + ': no rows'); continue; }
      for (const index of [0, rows.length - 1].filter((v, i, a) => a.indexOf(v) === i)) {
        document.querySelector('[data-action="go"][data-view="board"]')?.click(); await wait(600);
        const c = [...document.querySelectorAll('#view [data-card]')].find((el) => el.innerText.includes('SHOP-9')); c?.click(); await wait(500);
        document.querySelector('[data-action="bottom-tab"][data-id="' + tab + '"]')?.click(); await wait(500);
        const row = [...document.querySelectorAll('#bottom .bottom-body .bottom-row, #bottom .bottom-body .bottom-comment')][index];
        const text = (row?.textContent || '').trim().slice(0, 30);
        const before = where();
        await dbl(row);
        const after = where();
        out.push(tab + '[' + index + '] "' + text + '" -> ' + (after === before ? 'NOTHING (' + after + ')' : after));
        if (index === rows.length - 1 && tab === 'files') break;
        document.querySelector('.modal [data-action="modal-cancel"]')?.click(); await wait(300);
      }
    }
    return out.join('\\n');`], after: click('[data-action="bottom-tab"][data-id="activity"]') },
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
  const target = query.startsWith('path:') ? `${query.slice(5)}${query.includes('?') ? '&' : '?'}lang=${lang}` : (query ? `?${query}&lang=${lang}` : '');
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
      if (item.example || item.assistant) { await loadExample(lang, item.example || 'shop', { assistant: Boolean(item.assistant) }); await openApp(lang); }
      try {
        if (item.width) await cdp('Emulation.setDeviceMetricsOverride', { width: item.width, height: item.height || 800, deviceScaleFactor: 1, mobile: false });
        if (item.page) {
          await openApp(lang, item.page); await wait(1500);
          for (const step of item.steps || []) { const result = await run(step); if (typeof result === 'string') console.log(dim(`    ${result}`)); ok = result !== false && ok; }
        }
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
        if (item.reload || item.example || item.assistant) { await loadExample(lang); await openApp(lang); }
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
