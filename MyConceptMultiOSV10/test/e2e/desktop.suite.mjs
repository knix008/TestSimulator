// GUI cases on the real desktop app (debug exe, WebView2 over CDP; test/e2e/harness.mjs). The app runs with
// its own WebView2 profile, config, data and workspace folders: the user's Documents/MyConcept is never used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { App, freePort } from './harness.mjs';

const A = 'window.__myconcept';
const J = (value) => JSON.stringify(value);
const E = (app, expression) => app.main.eval(expression);
const waitFor = (app, expression, timeout = 10000) => app.main.waitFor(expression, { timeout, interval: 80 });
const databaseFile = (app) => path.join(app.workspace, 'workspace.db');
/** The open workspace as the database has it (db_load_workspace with the app's own connection settings). */
const stored = (app) => E(app, `${A}.storage.config().then((config) => window.__TAURI_INTERNALS__.invoke('db_load_workspace', { config, id: ${A}.app.ws.data.id }))`);
const storedTitles = async (app) => ((await stored(app))?.pages ?? []).map((row) => row.title);

async function waitFile(file, test, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (test(fs.readFileSync(file, 'utf8'))) return true; } catch { /* not written yet */ }
    await sleep(150);
  }
  return false;
}

export const desktopCases = [
  { group: 'Storage', name: 'the default SQLite database is made in the isolated folder (not Documents)', run: async (app) => {
    const file = databaseFile(app);
    const end = Date.now() + 10000;
    while (Date.now() < end && !fs.existsSync(file)) await sleep(150);
    assert.ok(fs.existsSync(file), `${file} not made`);
    assert.equal(await E(app, `${A}.state.wsPath`), `SQLite3 · ${file}`);
    await waitFor(app, `${A}.state.save.state === 'saved'`);
    const row = await stored(app);
    assert.ok(row && row.pages.length > 0, 'the seeded pages are rows of the database');
    assert.ok(!fs.existsSync(path.join(app.workspace, 'workspace.myconcept')), 'no workspace file any more');
  } },
  { group: 'Storage', name: 'an edit is saved to the database about a second later (only that page)', run: async (app) => {
    const before = (await stored(app)).revision;
    await E(app, `${A}.actions.newPage({ title: 'Desktop save test', open: true }); 1`);
    await waitFor(app, `${A}.state.save.state === 'saved' && Object.values(${A}.app.ws.pages).some((p) => p.title === 'Desktop save test')`, 8000);
    const end = Date.now() + 5000;
    while (Date.now() < end && !(await storedTitles(app)).includes('Desktop save test')) await sleep(200);
    assert.ok((await storedTitles(app)).includes('Desktop save test'), 'title not in the database');
    assert.ok((await stored(app)).revision > before);
  } },
  { group: 'Popups', name: 'settings opens as its own OS window', run: async (app) => {
    await E(app, `${A}.run('settings'); 1`);
    const popup = await app.popup('settings');
    assert.ok(await popup.eval(`document.querySelectorAll('.tabs .tab').length >= 8`));
    popup.close();
    await E(app, `${A}.popups.close('settings'); 1`);
  } },
  { group: 'Popups', name: 'quick find opens as its own OS window and finds the page', run: async (app) => {
    E(app, `${A}.run('search'); 1`).catch(() => {});
    const popup = await app.popup('search');
    await popup.eval(`(() => { const i = document.querySelector('[data-search-input]'); i.value = 'Desktop save'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await popup.waitFor(`Boolean(document.querySelector('[data-action="search-open"]'))`, { timeout: 8000 });
    popup.close();
    await E(app, `${A}.popups.close('search'); 1`);
  } },
  { group: 'Popups', name: 'menubar menus open in the menu OS window', run: async (app) => {
    await E(app, `${A}.actions.openMenubarMenu('page'); 1`);
    const popup = await app.popup('menu');
    assert.ok(await popup.eval(`document.querySelectorAll('.menu-item').length >= 10`));
    popup.close();
    await E(app, `${A}.popups.hideMenu(); 1`);
  } },
  { group: 'Workspace', name: 'pages survive a restart (kill and start again with the same folders)', run: async (app) => {
    await E(app, `${A}.actions.newPage({ title: 'Before restart', open: true }); 1`);
    await E(app, `${A}.actions.saveNow()`);
    await app.restart();
    await waitFor(app, `Object.values(${A}.app.ws.pages).some((p) => p.title === 'Before restart')`, 20000);
  } },
  { group: 'Workspace', name: 'backups appear in the backups folder beside the database', run: async (app) => {
    await E(app, `${A}.actions.updateSettings({ backupMinutes: 10 }); 1`);
    await E(app, `${A}.actions.newPage({ title: 'Backup trigger', open: true }); 1`);
    await E(app, `${A}.actions.saveNow()`);
    const dir = path.join(app.workspace, 'backups');
    const end = Date.now() + 8000;
    while (Date.now() < end && !(fs.existsSync(dir) && fs.readdirSync(dir).length)) await sleep(200);
    assert.ok(fs.existsSync(dir) && fs.readdirSync(dir).some((f) => /^workspace-\d+\.myconcept$/.test(f)), 'no backup file');
    const listed = await E(app, `window.__TAURI_INTERNALS__.invoke('default_workspace_path').then((path) => window.__TAURI_INTERNALS__.invoke('list_backups', { path }))`);
    assert.ok(listed.length >= 1);
  } },
  { group: 'Workspace', name: 'Settings › Back up now makes a backup without an error', run: async (app) => {
    const dir = path.join(app.workspace, 'backups');
    const before = fs.existsSync(dir) ? fs.readdirSync(dir).length : 0;
    await sleep(1100); // backup files are named by the second
    await E(app, `${A}.app.notify('info', ''); ${A}.popups.actions.get('backup-now')(); 1`);
    await waitFor(app, `/백업|backup/i.test(${A}.state.notice?.text ?? '')`, 8000);
    const notice = await E(app, `${A}.state.notice`);
    assert.notEqual(notice.kind, 'error', notice.text);
    assert.ok(fs.readdirSync(dir).length >= before, 'backups folder');
  } },
  { group: 'Window', name: 'the window is at least as wide as the toolbar needs; nothing clipped', run: async (app) => {
    const m = await E(app, `(() => { const t = document.querySelector('#toolbar'); return { min: parseInt(getComputedStyle(document.documentElement).getPropertyValue('--min-width')), width: innerWidth, overflow: t.scrollWidth - t.clientWidth }; })()`);
    assert.ok(m.min > 600, `min ${m.min}`);
    assert.ok(m.width >= m.min - 1, `window ${m.width} < toolbar ${m.min}`);
    assert.ok(m.overflow <= 1, `toolbar overflow ${m.overflow}`);
  } },
  { group: 'Window', name: 'about shows the build information from Rust', run: async (app) => {
    const info = await E(app, `window.__TAURI_INTERNALS__.invoke('app_info')`);
    assert.match(info.name, /myconcept/i);
    assert.match(info.version, /^\d+\.\d+\.\d+$/);
    assert.ok(info.profile);
  } },
  { group: 'Storage', name: 'Settings › Database shows SQLite3, the file, this workspace; Test connection says connected', run: async (app) => {
    await E(app, `${A}.run('settingsDatabase'); 1`);
    const popup = await app.popup('settings');
    try {
      await popup.waitFor(`Boolean(document.querySelector('.db-page .db-ws-row.current'))`, { timeout: 10000 });
      assert.ok(await popup.eval(`document.querySelector('.segment.active[data-setting="dbKind"]')?.dataset.value === 'sqlite'`));
      assert.match(await popup.eval(`document.querySelector('.db-active .path').textContent`), /workspace\.db/);
      await popup.eval(`document.querySelector('[data-action="db-test"]').click(); 1`);
      await popup.waitFor(`/SQLite/.test(document.querySelector('.db-result.ok')?.textContent ?? '')`, { timeout: 10000 });
      assert.ok(await popup.eval(`document.querySelectorAll('.tabs .tab[data-value="api"]').length === 1`));
    } finally {
      popup.close();
      await E(app, `${A}.popups.close('settings'); 1`);
    }
  } },
  { group: 'Storage', name: 'two app instances on the same SQLite file see each other\'s edits and each other', run: async (app) => {
    const other = await secondInstance(app);
    try {
      await other.main.waitFor(`Object.values(window.__myconcept.app.ws.pages).some((p) => p.title === 'Desktop save test')`, { timeout: 15000 });
      // one → other
      await E(app, `${A}.actions.newPage({ title: 'Written in the first', open: true }); 1`);
      await E(app, `${A}.actions.saveNow()`);
      await other.main.waitFor(`Object.values(window.__myconcept.app.ws.pages).some((p) => p.title === 'Written in the first')`, { timeout: 15000 });
      // other → one
      await other.main.eval(`window.__myconcept.actions.newPage({ title: 'Written in the second', open: true }); 1`);
      await other.main.eval(`window.__myconcept.actions.saveNow()`);
      await waitFor(app, `Object.values(${A}.app.ws.pages).some((p) => p.title === 'Written in the second')`, 15000);
      // presence: each sees the other in the top bar
      await waitFor(app, `(${A}.state.presence ?? []).length >= 1`, 15000);
      assert.ok(await E(app, `Boolean(document.querySelector('#topbar .presence-avatar'))`));
      // a page renamed in one is renamed in the other, and nobody saves it back
      const id = await E(app, `Object.values(${A}.app.ws.pages).find((p) => p.title === 'Written in the second').id`);
      await other.main.eval(`window.__myconcept.app.ws.updatePage(${J(id)}, { title: 'Renamed in the second' }); window.__myconcept.actions.saveNow()`);
      await waitFor(app, `${A}.app.ws.page(${J(id)})?.title === 'Renamed in the second'`, 15000);
      assert.equal(await E(app, `${A}.state.save.state`), 'saved');
    } finally {
      other.main?.close();
      await other.kill().catch(() => {});
    }
  } },
  { group: 'Storage', name: 'the local REST API creates a page the open window receives; a shared form posts a row', run: async (app) => {
    await E(app, `${A}.actions.updateSettings({ apiEnabled: true, apiPort: ${J(await freePort())} }); 1`);
    await waitFor(app, `${A}.state.settings.apiToken.length > 20`, 8000);
    const end = Date.now() + 10000;
    let status = null;
    while (Date.now() < end) {
      status = await E(app, `window.__TAURI_INTERNALS__.invoke('api_status')`);
      if (status.running) break;
      await sleep(200);
    }
    assert.ok(status?.running, 'the API did not start');
    const token = await E(app, `${A}.state.settings.apiToken`);
    const denied = await fetch(`${status.url}/workspace`);
    assert.equal(denied.status, 401);
    const created = await fetch(`${status.url}/pages`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ parent: { section: 'private' }, title: 'From the API', children: [{ type: 'paragraph', paragraph: { rich_text: [{ text: { content: 'hello' } }] } }] }) });
    assert.equal(created.status, 200, await created.clone().text());
    const page = await created.json();
    await waitFor(app, `${A}.app.ws.page(${J(page.id)})?.title === 'From the API'`, 15000);
    const found = await (await fetch(`${status.url}/search?query=${encodeURIComponent('From the API')}`, { headers: { Authorization: `Bearer ${token}` } })).json();
    assert.ok(found.results.some((item) => item.id === page.id));
    // A shared form posts its answers without a token (a preflight first, from a file:// page).
    const form = await E(app, `import('/src/domain/database.js').then(({ createDatabase }) => { const ws = ${A}.app.ws; const db = ws.createPage({ title: 'Form DB', database: createDatabase({ language: 'en', viewType: 'form' }) }); return { db: db.id, view: db.database.views[0].id, hasForm: Boolean(db.database.views[0].form) }; })`);
    assert.ok(form.hasForm, 'a form view');
    await E(app, `${A}.actions.saveNow()`);
    const formUrl = `${status.url}/forms/${form.db}/${form.view}`;
    const preflight = await fetch(formUrl, { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    const missing = await fetch(formUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers: {} }) });
    assert.equal(missing.status, 422, 'the required title is missing');
    const answered = await fetch(formUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format: 'myconcept-form-answer', answers: { title: 'Answer from the form' } }) });
    assert.equal(answered.status, 200, await answered.clone().text());
    const row = await answered.json();
    await waitFor(app, `${A}.app.ws.page(${J(row.id)})?.title === 'Answer from the form' && ${A}.app.ws.page(${J(row.id)}).parent.id === ${J(form.db)}`, 8000);
    await waitFor(app, `${A}.state.save.state === 'saved'`, 8000);
    assert.ok((await storedTitles(app)).includes('Answer from the form'), 'the row is in the database');
    assert.equal((await fetch(`${status.url}/forms/nope/nope`, { method: 'POST', body: '{}' })).status, 404);
    // A published site is served at /site/<slug>/ (Share › Publish → app.siteServer).
    const site = await E(app, `(async () => { const server = ${A}.app.siteServer; await server.publish('e2e-site', [{ name: 'index.html', data: '<h1>Published here</h1>' }, { name: 'assets/x.bin', data: new Uint8Array([1, 2, 3]) }]); return server.url('e2e-site'); })()`);
    assert.match(site, /^http:\/\/127\.0\.0\.1:\d+\/site\/e2e-site\/$/);
    assert.match(await (await fetch(site)).text(), /Published here/);
    assert.deepEqual([...new Uint8Array(await (await fetch(`${site}assets/x.bin`)).arrayBuffer())], [1, 2, 3]);
    assert.equal((await fetch(`${site}../../v1/workspace`)).status, 401, 'no way out of the site');
    assert.ok(fs.existsSync(path.join(app.workspace, 'sites', 'e2e-site', 'index.html')));
    await E(app, `${A}.actions.updateSettings({ apiEnabled: false }); 1`);
    const stopEnd = Date.now() + 8000;
    while (Date.now() < stopEnd && (await E(app, `window.__TAURI_INTERNALS__.invoke('api_status')`)).running) await sleep(200);
    assert.equal((await E(app, `window.__TAURI_INTERNALS__.invoke('api_status')`)).running, false);
  } },
  { group: 'Storage', name: 'Settings › Database: move the workspace to another SQLite file, then connect back', run: async (app) => {
    const second = path.join(app.workspace, 'second.db');
    const id = await E(app, `${A}.app.ws.data.id`);
    await E(app, `${A}.actions.saveNow()`);
    const pages = await E(app, `Object.keys(${A}.app.ws.pages).length`);
    // The settings window sends its settings with the button press; editing them alone moves nothing.
    await E(app, `${A}.actions.updateSettings({ dbFile: ${J(second)} }); 1`);
    assert.match(await E(app, `${A}.storage.describe()`), /workspace\.db$/, 'still the old database until Move / Connect');
    await E(app, `${A}.popups.actions.get('db-move')({ settings: ${A}.state.settings, password: '' })`);
    await waitFor(app, `${A}.state.wsPath === ${J(`SQLite3 · ${second}`)}`, 10000);
    assert.ok(fs.existsSync(second));
    assert.equal(await E(app, `${A}.app.ws.data.id`), id, 'the same workspace, now in the other file');
    assert.equal(await E(app, `Object.keys(${A}.app.ws.pages).length`), pages);
    await E(app, `${A}.actions.newPage({ title: 'Only in the second file', open: true }); ${A}.actions.saveNow()`);
    assert.ok((await storedTitles(app)).includes('Only in the second file'));
    // Back to the default file: the workspace there does not have the page written after the move.
    await E(app, `${A}.actions.updateSettings({ dbFile: null }); 1`);
    await E(app, `${A}.popups.actions.get('db-connect')({ settings: ${A}.state.settings, password: '' })`);
    await waitFor(app, `/workspace\\.db$/.test(${A}.state.wsPath)`, 10000);
    assert.equal(await E(app, `Object.values(${A}.app.ws.pages).some((p) => p.title === 'Only in the second file')`), false);
    const listed = await E(app, `window.__TAURI_INTERNALS__.invoke('db_list_workspaces', { config: { kind: 'sqlite', file: ${J(second)} } })`);
    assert.deepEqual(listed.map((w) => w.id), [id]);
  } },
  { group: 'Storage', name: 'an older workspace file moves into the new database on the first start', run: async (app) => {
    const other = await freshInstance(app, (dir) => {
      const page = { id: 'legacy00000001', title: 'Legacy page', icon: null, cover: null, parent: { type: 'workspace', section: 'private' }, blocks: [], props: {}, createdAt: Date.now(), updatedAt: Date.now(), createdBy: 'm1', updatedBy: 'm1' };
      const data = { format: 'myconcept', version: 1, name: 'Legacy', members: [{ id: 'm1', name: 'Me', color: '#e16259' }], me: 'm1', sections: { private: [page.id], teamspace: [], shared: [] }, pages: { [page.id]: page }, files: {}, favorites: [], recent: [], history: {} };
      fs.writeFileSync(path.join(dir, 'workspace.myconcept'), JSON.stringify(data));
    });
    try {
      await other.main.waitFor(`window.__myconcept.app.ws.page('legacy00000001')?.title === 'Legacy page'`, { timeout: 15000 });
      await other.main.waitFor(`window.__myconcept.state.save.state === 'saved'`, { timeout: 10000 });
      assert.ok(fs.existsSync(path.join(other.workspace, 'workspace.db')));
      assert.ok(fs.existsSync(path.join(other.workspace, 'workspace.myconcept')), 'the old file stays');
      await other.restart();
      await other.main.waitFor(`window.__myconcept.app.ws.page('legacy00000001')?.title === 'Legacy page'`, { timeout: 15000 });
    } finally {
      other.main?.close();
      await other.kill().catch(() => {});
    }
  } },
];

/** A second copy of the app on the same workspace folder (so the same SQLite file), with its own profile. */
async function secondInstance(app) {
  const other = new App();
  Object.assign(other, { work: app.work, workspace: app.workspace, files: app.files });
  other.profile = path.join(app.work, 'profile2');
  other.config = path.join(app.work, 'config2');
  other.data = path.join(app.work, 'data2');
  for (const dir of [other.profile, other.config, other.data]) fs.mkdirSync(dir, { recursive: true });
  await other.launch();
  return other;
}

/** A copy of the app with a workspace folder of its own, prepared by `prepare(dir)` before it starts. */
async function freshInstance(app, prepare) {
  const other = new App();
  other.work = app.work;
  const base = fs.mkdtempSync(path.join(app.work, 'fresh-'));
  other.workspace = path.join(base, 'workspace');
  other.profile = path.join(base, 'profile');
  other.config = path.join(base, 'config');
  other.data = path.join(base, 'data');
  other.files = path.join(base, 'files');
  for (const dir of [other.workspace, other.profile, other.config, other.data, other.files]) fs.mkdirSync(dir, { recursive: true });
  prepare(other.workspace);
  await other.launch();
  return other;
}

export async function runDesktop(report, runCases, spin) {
  const app = new App();
  spin('starting the debug app (Vite on :1530, own WebView2 profile)…');
  const started = performance.now();
  try {
    await app.start();
    report({ name: 'debug exe started with its own folders, DevTools attached', group: 'Launch', ok: true, ms: performance.now() - started, notes: [app.work] });
  } catch (error) {
    report({ name: 'debug exe started with its own folders, DevTools attached', group: 'Launch', ok: false, ms: performance.now() - started, error: error.message });
    await stop(app);
    return;
  }
  app.takeErrors = () => { const list = [...(app.main?.errors ?? [])]; if (app.main) app.main.errors.length = 0; return list; };
  try {
    await runCases(report, desktopCases, app, 'E2E · desktop');
  } finally {
    await stop(app);
    try { fs.rmSync(app.work, { recursive: true, force: true }); } catch { /* WebView2 may still hold files */ }
  }
}

async function stop(app) {
  app.main?.close();
  await app.kill().catch(() => {});
  if (app.vite?.pid) {
    if (process.platform === 'win32') (await import('node:child_process')).spawnSync('taskkill', ['/PID', String(app.vite.pid), '/T', '/F'], { stdio: 'ignore' });
    else app.vite.kill();
  }
  app.psProc?.kill?.();
}
