// The window, in a real (headless) browser against the web host: start screen, guide question, menus,
// toolbar, views, list, search, properties, undo, settings (every tab), language, themes (list and custom),
// add repository, uninstall dialog, progress popup of a real job, user's guide and About pages, and that
// every visible button has an icon and nothing is cut off.
// The settings folder is filled beforehand (one repository, two programs: one installed with an update, one
// new) and the scheduler is off, so nothing goes to the network; the job builds a local folder
// (MLA_TEST_SOURCE_DIR).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../scripts/free-port.mjs';
import { openBrowser, browserPath, sleep } from './helpers/browser.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const noBrowser = !browserPath() && 'no Edge / Chrome on this computer';
const noDist = !fs.existsSync(path.join(root, 'dist', 'index.html')) && 'dist/ not built (npm run build)';
const SKIP = noBrowser || noDist;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-gui-'));
const config = path.join(tmp, 'config');
const sourceDir = path.join(tmp, 'source');
const installed = path.join(tmp, 'apps', 'Alpha Studio');
const ALPHA = 'mla-test-demo/Alpha';
const BETA = 'mla-test-demo/Beta';

function seed() {
  fs.mkdirSync(config, { recursive: true });
  fs.mkdirSync(installed, { recursive: true });
  fs.writeFileSync(path.join(installed, 'alpha.txt'), 'installed');
  fs.mkdirSync(path.join(sourceDir, 'Beta'), { recursive: true });
  fs.writeFileSync(path.join(sourceDir, 'Beta', 'slow.js'), 'setTimeout(() => {}, 60000);');
  const settings = (extra) => ({ autoUpdate: 'notify', removeUserData: false, dataPaths: [], buildCommand: '', artifact: '', silentUpdate: false, hidden: false, favorite: false, ...extra });
  const meta = (kind, name, version, description) => ({ kind, name: name.toLowerCase(), productName: name, displayName: name, version, identifier: `com.test.${name.toLowerCase().replace(/\s/g, '')}`, description, os: ['win', 'linux', 'mac'], scripts: [], buildable: true, note: '', windowsOnlyReason: '', frameworks: [], mainBinary: '' });
  const registry = {
    version: 1,
    defaultSourceAdded: true,
    sources: [{ id: 'mla-test-demo', owner: 'mla-test', repo: 'demo', branch: 'main', root: '', description: '', private: false, addedAt: Date.now(), headSha: 'c1', headEtag: '', lastScan: Date.now(), lastError: '' }],
    apps: {
      [ALPHA]: { id: ALPHA, sourceId: 'mla-test-demo', path: 'Alpha', discoveredAt: Date.now() - 86400000, isNew: false, removed: false, settings: settings(), meta: meta('tauri', 'Alpha Studio', '1.2.0', 'A test program with an update'), metaKey: 'x', icon: '', iconSha: '', project: { path: 'Alpha', kind: 'tauri', markers: {}, treeSha: 't2', specs: [] }, treeSha: 't2', commit: 'c1', changedAt: Date.now(), installed: { method: 'portable', location: installed, exe: '', version: '1.1.0', treeSha: 't1', at: Date.now() }, build: null, lastError: '' },
      [BETA]: { id: BETA, sourceId: 'mla-test-demo', path: 'Beta', discoveredAt: Date.now(), isNew: true, removed: false, settings: settings({ buildCommand: 'node slow.js', artifact: 'out/*' }), meta: meta('electron', 'Beta Tool', '0.3.0', 'A new test program'), metaKey: 'x', icon: '', iconSha: '', project: { path: 'Beta', kind: 'node', markers: {}, treeSha: 'b1', specs: [] }, treeSha: 'b1', commit: 'c1', installed: null, build: null, lastError: '' },
    },
  };
  fs.writeFileSync(path.join(config, 'registry.json'), JSON.stringify(registry));
  fs.writeFileSync(path.join(config, 'session.json'), JSON.stringify({ sessionVersion: 1, language: 'ko', theme: 'midnight', checkOnStart: false, checkInterval: 0, showStartOnLaunch: true, askGuide: true, autoInstallTools: false, startScreen: { scene: 'repo', transparency: 80, motion: 0 }, workDir: path.join(tmp, 'work'), installRoot: path.join(tmp, 'apps'), view: 'catalog' }));
}

let server;
let base;
let b;
before(async () => {
  if (SKIP) return;
  seed();
  const port = await freePort(5700);
  server = spawn(process.execPath, [path.join(root, 'server', 'server.js'), '--port', String(port), '--no-open', '--config', config], {
    env: { ...process.env, MLA_NO_DEFAULT_SOURCE: '1', MLA_NO_SHORTCUTS: '1', MLA_NO_OPEN: '1', MLA_TEST_SOURCE_DIR: sourceDir }, stdio: 'ignore',
  });
  base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) { try { await fetch(base); break; } catch { await sleep(100); } }
  b = await openBrowser();
  await b.goto(base, 3000);
});
after(async () => {
  if (b) await b.close();
  if (server) server.kill();
});
const api = async (name, args = {}) => (await (await fetch(`${base}api/${name}`, { method: 'POST', body: JSON.stringify(args), headers: { 'content-type': 'application/json' } })).json()).data;
const t = (name, fn) => test(name, { skip: SKIP }, fn);

t('start screen: title card, five cards, installed program and repository', async () => {
  await b.until("document.querySelector('.start-page')", 8000, 'the start screen');
  assert.equal(await b.count('.start-board > .start-card'), 5);
  assert.match(await b.text('.start-hero-text h1'), /MyLauncher/);
  await b.until("document.querySelectorAll('.quick-tile').length === 1", 8000, 'the installed program tile');
  assert.match(await b.text('.start-card-sources'), /mla-test\/demo/);
  assert.equal(await b.count('.start-card-sources .start-card-btn'), 1, 'repository settings button');
  assert.equal(await b.count('.start-card-scenes .start-scene'), 20);
  assert.equal(await b.count('.start-card-scenes .start-speed'), 2);
});

t('start screen: by default every card takes a whole row, one under the other', async () => {
  for (const width of [1400, 1000, 800]) {
    await b.size(width);
    await b.until(`(() => {
      const board = document.querySelector('.start-board').getBoundingClientRect();
      const cards = [...document.querySelectorAll('.start-board > .start-card')].map((c) => c.getBoundingClientRect()).sort((x, y) => x.top - y.top);
      return cards.length === 5 && cards.every((c, i) => Math.abs(c.left - board.left) < 1 && Math.abs(c.right - board.right) < 1 && (!i || c.top >= cards[i - 1].bottom));
    })()`, 3000, `full-width cards at ${width}px`);
    if (process.env.MLA_SHOTS) await b.shot(path.join(process.env.MLA_SHOTS, `start-${width}.png`));
  }
  await b.size(1400);
});

t('start screen asks once whether to open the guide; Later closes the question', async () => {
  assert.equal(await b.count('.guide-ask'), 1);
  await b.click('.guide-ask .guide-ask-actions .btn:not(.primary)');
  await sleep(200);
  assert.equal(await b.count('.guide-ask'), 0);
});

t('start screen: a right-click on a program opens its menu with Reinstall, not the browser menu', async () => {
  const prevented = await b.js("(() => { const el = document.querySelector('.quick-tile'); const r = el.getBoundingClientRect(); const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }); el.dispatchEvent(ev); return ev.defaultPrevented; })()");
  assert.equal(prevented, true, 'the browser menu is held back');
  await b.until("document.querySelector('.start-page .ctx-menu')", 3000, 'the program menu');
  const items = await b.js("[...document.querySelectorAll('.ctx-menu .ctx-item')].map((x) => x.innerText.trim())");
  assert.ok(items.some((x) => /다시 설치|Reinstall/.test(x)), 'Reinstall is in the menu');
  assert.ok(items.some((x) => /업데이트|Update/.test(x)), 'Update is in the menu too');
  await b.key('Escape');
  await sleep(150);
  const bg = await b.js("(() => { const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); document.querySelector('.start-hero-text').dispatchEvent(ev); return ev.defaultPrevented; })()");
  assert.equal(bg, true, 'no browser menu on the background either');
});

t('a program tile has a summary tooltip; a click shows its details', async () => {
  const tip = await b.js("document.querySelector('.quick-tile').title");
  assert.match(tip, /Alpha Studio/);
  assert.match(tip, /Tauri/);
  assert.match(tip, /v1\.1\.0/);
  await b.click('.quick-tile');
  await b.until("!document.querySelector('.start-page')", 4000, 'the start screen to close');
  await b.until("(document.querySelector('.props-name') || {}).innerText === 'Alpha Studio'", 4000, 'the properties panel');
});

t('menus: all five open in the page, every item has an icon', async () => {
  for (const id of ['file', 'edit', 'app', 'view', 'help']) {
    await b.mouseDown(`[data-menu=${id}]`);
    await b.until("document.querySelector('.ctx-menu')", 3000, `menu ${id}`);
    const r = await b.js("(() => { const items = [...document.querySelectorAll('.ctx-menu .ctx-item')]; return { n: items.length, bare: items.filter((i) => !i.querySelector('.ctx-icon svg')).map((i) => i.innerText) }; })()");
    assert.ok(r.n > 0, `menu ${id} is empty`);
    assert.deepEqual(r.bare.filter((x) => !/고르세요|Pick a program/.test(x)), [], `menu ${id}: items without an icon`);
    await b.key('Escape');
    await sleep(150);
  }
});

t('toolbar: every button has an icon and a tooltip', async () => {
  const bare = await b.js("[...document.querySelectorAll('.icon-toolbar button')].filter((x) => !x.querySelector('svg') || !(x.title || x.getAttribute('aria-label'))).map((x) => x.className)");
  assert.deepEqual(bare, []);
});

t('installed programs are compared with the repository; Refresh runs in the background', async () => {
  await b.click('[data-view=installed]');
  await b.until("document.querySelector('.app-tile .tile-cmp')", 4000, 'the comparison on the tile');
  assert.match(await b.text('.app-tile .tile-cmp'), /업데이트 있음|Update available/);
  await b.click('.view-refresh');
  await b.until("!document.querySelector('.view-refresh').disabled", 150000, 'the refresh to finish');
  assert.equal((await api('apps.list')).find((a) => a.id === ALPHA).compare.state, 'update');
});

t('views: catalog, new, installed, updates, favourites, jobs', async () => {
  await b.click('[data-view=catalog]');
  await b.until("document.querySelectorAll('.app-card').length === 2", 4000, 'two cards');
  await b.click('[data-view=new]');
  await b.until("document.querySelectorAll('.app-card').length === 1", 4000, 'one new program');
  await b.click('[data-view=installed]');
  await b.until("document.querySelectorAll('.app-tile').length === 1", 4000, 'one installed tile');
  await b.click('[data-view=updates]');
  await b.until("document.querySelectorAll('.app-row').length === 1", 4000, 'one update');
  assert.match(await b.text('.app-row'), /v1\.1\.0 → v1\.2\.0/);
  await b.click('[data-view=favorites]');
  await b.until("document.querySelector('.view-empty')", 4000, 'empty favourites');
  await b.click('[data-view=catalog]');
});

t('list layout and search', async () => {
  await b.js("window.__mla.action('layout:details')");
  await b.until("document.querySelectorAll('.app-table tbody tr').length === 2", 4000, 'two rows');
  await b.type('.tb-search input', 'beta');
  await b.until("document.querySelectorAll('.app-table tbody tr').length === 1", 4000, 'one row after the search');
  await b.type('.tb-search input', '');
  await b.js("window.__mla.action('layout:tiles')");
  await b.until("document.querySelectorAll('.app-card').length === 2", 4000, 'tiles again');
});

t('properties: automatic update is saved per program, Ctrl+Z undoes it', async () => {
  await b.click(`[data-app="${ALPHA}"]`);
  await b.until("(document.querySelector('.props-name') || {}).innerText === 'Alpha Studio'", 4000, 'Alpha in the panel');
  await b.js("[...document.querySelectorAll('.props .seg')].find((x) => /자동 설치|Install/.test(x.innerText)).click()");
  await sleep(400);
  assert.equal((await api('apps.get', { id: ALPHA })).settings.autoUpdate, 'auto');
  await b.js("window.__mla.action('undo')");
  await sleep(400);
  assert.equal((await api('apps.get', { id: ALPHA })).settings.autoUpdate, 'notify');
});

t('settings: every tab opens, buttons have icons and nothing is cut off', async () => {
  await b.js("window.__mla.action('settings')");
  await b.until("document.querySelector('.dlg.settings')", 3000, 'the settings dialog');
  for (const tab of ['general', 'start', 'updates', 'tools', 'sources', 'theme']) {
    await b.click(`[data-tab=${tab}]`);
    if (tab === 'tools') await b.until("document.querySelectorAll('.tools-table tbody tr[data-tool]').length >= 5", 60000, 'the build tools'); else await sleep(400);
    assert.deepEqual(await b.audit('.dlg.settings'), [], `tab ${tab}`);
    if (tab === 'tools') assert.ok((await b.count('.tools-table tbody tr')) >= 5, 'the build tools are listed');
  }
});

t('themes: a card applies a theme; a custom theme is made, applied and deleted', async () => {
  await b.click('[data-tab=theme]');
  assert.equal(await b.count('.theme-tab .theme-grid:not(.custom) .theme-card'), 40);
  await b.js("[...document.querySelectorAll('.theme-tab .theme-card')][20].click()");
  await sleep(300);
  assert.equal(await b.js('document.documentElement.dataset.mode'), 'light');
  await b.js("[...document.querySelectorAll('.theme-tab .btn')].find((x) => x.querySelector('.icon-plus')).click()");
  await sleep(400);
  assert.match(await b.js('document.documentElement.dataset.theme'), /^custom-/);
  assert.equal(await b.count('.custom-colors .custom-color'), 15);
  await b.js("[...document.querySelectorAll('.custom-theme .btn')].find((x) => x.querySelector('.icon-trash')).click()");
  await sleep(300);
  assert.equal(await b.js('document.documentElement.dataset.theme'), 'midnight');
  await b.key('Escape');
  await sleep(200);
});

t('language: the window switches to English and back', async () => {
  await b.js("window.__mla.action('toggleLanguage')");
  await b.until("document.querySelector('[data-view=catalog]').innerText.includes('All programs')", 3000, 'English');
  await b.js("window.__mla.action('toggleLanguage')");
  await b.until("document.querySelector('[data-view=catalog]').innerText.includes('모든 프로그램')", 3000, 'Korean');
});

t('theme list: 40 themes in the drop-down, picking one applies it', async () => {
  await b.click('.tb-split-caret');
  await b.until("document.querySelector('.dropdown-inpage')", 3000, 'the theme list');
  assert.equal(await b.count('.dropdown-inpage .tl-item'), 40);
  await b.click('.dropdown-inpage [data-theme=graphite]');
  await sleep(300);
  assert.equal(await b.js('document.documentElement.dataset.theme'), 'graphite');
  await b.js("window.__mla.action('theme:midnight')");
});

t('add repository: the address is read; a wrong one cannot be added', async () => {
  await b.js("window.__mla.action('addSource')");
  await b.until("document.querySelector('#add-url')", 3000, 'the dialog');
  await b.type('#add-url', 'https://github.com/knix008/TestSimulator/tree/main/MyEditorMultiOSV20');
  await b.until("document.querySelector('.parsed')", 3000, 'the parsed address');
  assert.match(await b.text('.parsed'), /knix008 \/ TestSimulator @ main \/ MyEditorMultiOSV20/);
  await b.type('#add-url', 'not a github address');
  await sleep(500);
  assert.equal(await b.js("document.querySelector('.dlg .btn.primary').disabled"), true);
  assert.deepEqual(await b.audit('.dlg'), []);
  await b.key('Escape');
});

t('uninstall dialog: the user-data choice follows the program setting', async () => {
  await b.js(`window.__mla.action({ id: 'uninstall', app: window.__mla.apps().find((a) => a.id === '${ALPHA}') })`);
  await b.until("document.querySelector('.uninstall-dlg')", 3000, 'the dialog');
  assert.equal(await b.js("document.querySelector('.uninstall-dlg input[type=checkbox]').checked"), false);
  assert.deepEqual(await b.audit('.uninstall-dlg'), []);
  await b.key('Escape');
  await sleep(200);
});

t('progress popup: a real job shows its steps; Cancel stops it and cleans up', async () => {
  assert.equal(await b.js("document.querySelector('[data-cmd=cancelJob]').disabled"), true, 'stop is disabled without a job');
  await b.js(`window.__mla.action({ id: 'build', app: window.__mla.apps().find((a) => a.id === '${BETA}') })`);
  await b.until("document.querySelector('.dlg.job-progress')", 5000, 'the progress popup');
  await b.until("!document.querySelector('[data-cmd=cancelJob]').disabled", 5000, 'stop enabled while the job runs');
  const stop = await b.js("(() => { const i = document.querySelector('[data-cmd=cancelJob] .icon-stopFill'); const btn = i.closest('button'); return { fill: getComputedStyle(i).color, danger: getComputedStyle(document.documentElement).getPropertyValue('--danger').trim(), border: getComputedStyle(btn).borderColor }; })()");
  const rgb = (hex) => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
  assert.equal(stop.fill, rgb(stop.danger), 'the stop square is red');
  assert.match(stop.border, /rgba\(0, 0, 0, 0\)|transparent/, 'no outline colour');
  await b.until("[...document.querySelectorAll('.jp-stage')].some((x) => x.classList.contains('running') && /빌드|Build/.test(x.innerText))", 15000, 'the build step');
  assert.equal(await b.count('.jp-stage'), 3);
  assert.deepEqual(await b.audit('.dlg.job-progress'), []);
  await b.click('.dlg.job-progress .btn.danger');
  await b.until("document.querySelector('.dlg.job-progress.cancelled')", 15000, 'the cancelled state');
  assert.ok(await b.js("[...document.querySelectorAll('.jp-stage')].some((x) => x.classList.contains('done') && /정리|Cleaning/.test(x.innerText))"), 'the clean-up stage is shown and done');
  assert.equal(fs.existsSync(path.join(tmp, 'work')) && fs.readdirSync(path.join(tmp, 'work')).some((d) => fs.readdirSync(path.join(tmp, 'work', d)).length), false, 'the work folder of the job is gone');
  await b.click('.dlg.job-progress .dlg-footer .btn:not(.danger)');
  assert.equal((await api('jobs.list')).find((j) => j.appId === BETA).status, 'cancelled');
});

t('the main window: every visible button has an icon, nothing is cut off', async () => {
  await b.js("window.__mla.action('view:catalog')");
  await sleep(300);
  assert.deepEqual(await b.audit('.app'), []);
});

t("user's guide window: 10 chapters with pictures, search, English", async () => {
  await b.goto(`${base}?popup=help`, 2500);
  await b.until("document.querySelectorAll('.help-chapter').length === 10", 5000, '10 chapters');
  await b.click('[data-chapter="04"]');
  await b.until("[...document.querySelectorAll('.help-article img')].length > 0 && [...document.querySelectorAll('.help-article img')].every((i) => { if (!i.complete || !i.naturalWidth) i.scrollIntoView(); return i.complete && i.naturalWidth > 0; })", 8000, 'the pictures');
  await b.type('.help-search input', '사용자 데이터');
  await b.until("document.querySelector('.help-found')", 3000, 'search results');
  await b.type('.help-search input', '');
  await b.js("[...document.querySelectorAll('.help-seg button')][1].click()");
  await b.until("(document.querySelector('.help-chapter') || {}).innerText === 'Getting started'", 3000, 'English chapters');
  assert.deepEqual(await b.audit('.help-window'), []);
});

t('About window: name and version', async () => {
  await b.goto(`${base}?popup=about`, 2000);
  await b.until("document.querySelector('.about-name')", 4000, 'the about page');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  assert.match(await b.text('.about'), new RegExp(version.replace(/\./g, '\\.')));
});

t('no script errors in the page', async () => {
  assert.deepEqual(b.errors, []);
});
