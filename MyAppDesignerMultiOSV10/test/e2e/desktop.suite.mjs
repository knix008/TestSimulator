// Desktop end-to-end cases against the real MyAppDesigner app (see harness.mjs).
// Each case gets the started App and throws on failure. Cases run in order and share the app; each leaves
// it in a usable state. Popups are their own OS windows here (app.popup(kind)); files go to os.tmpdir()
// folders only. Pointer and keys go through the DevTools protocol, never the computer's own mouse.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Page, sleep, waitTarget } from './cdp.mjs';
import { exe as appExe, root } from './harness.mjs';
import { ALIGN_CHECK } from './align-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];
const TITLE = `MyAppDesigner v${VERSION}`;
const WS_THICKFRAME = 0x40000;
const WS_MAXIMIZEBOX = 0x10000;
const WS_CAPTION = 0xc00000;
// Lists that scroll on purpose (result lists, previews, the shortcut table).
const POPUP_SCROLL_CHECK = `(() => [...document.querySelectorAll('*')].filter((e) => {
  const style = getComputedStyle(e);
  return ['auto', 'scroll'].includes(style.overflowY) && e.scrollHeight > e.clientHeight + 1 && !['SELECT', 'TEXTAREA', 'PRE'].includes(e.tagName) && !e.closest('[data-scrolls], .result-list, .print-preview, .preview');
}).map((e) => e.className || e.tagName))()`;

// windowsHide: a console window would take the focus away (and close an open menu).
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }).toString().trim();
const getClipboard = () => ps('[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw');

/** Runs an expression in the main page with w (the hook), a (actions), s (state), tab() and view(). */
const W = (app, expression) => app.main.eval(`(() => { const w = window.__myappdesigner; const a = w.actions; const s = w.state; const tab = () => s.docs.find((d) => d.id === s.active) ?? null; const view = () => s.view; return ${expression}; })()`);
const resize = (app, width, height) => app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${width}, height: ${height} } } }).then(() => 1)`);
const mainWindow = async (app) => (await app.windowInfo()).find((w) => w.owner === 0 && w.visible && w.title === TITLE);
const CLOSE_ALL = `a.closePlayer(); for (const d of [...s.docs]) await a.closeDoc(d, { force: true });`;
const now = (app) => app.main.eval('Date.now()');

async function closePopups(app) {
  await app.main.eval(`window.__myappdesigner.popups.closeAll().then(() => 1)`).catch(() => {});
  await sleep(200);
}

/** Waits out the 3D screen change (start page ↔ design): while it plays, the live screen is transformed. */
const screenSettled = (app) => app.main.waitFor(`!window.__myappdesigner.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000, message: 'the screen change ends' }).catch(() => {});

/** A new blank design at 100 %, the Move tool, the panels shown. */
async function freshDesign(app) {
  await closePopups(app);
  await W(app, `(async () => { ${CLOSE_ALL} a.newDesign('blank'); a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: false, rightTab: 'design' }); a.setTool('move'); a.setCanvasZoom(100); a.select([]); return 1; })()`);
  await sleep(400);
  await screenSettled(app);
}

/** A sample design (travel by default). */
async function freshSample(app, id = 'travel') {
  await closePopups(app);
  await W(app, `(async () => { ${CLOSE_ALL} a.openSample(${JSON.stringify(id)}); a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: false, rightTab: 'design' }); a.setTool('move'); a.select([]); return 1; })()`);
  await sleep(500);
  await screenSettled(app);
}

const closeAll = (app) => W(app, `(async () => { ${CLOSE_ALL} return 1; })()`);
const clientOf = (app, x, y) => W(app, `(() => { const r = view().viewport.getBoundingClientRect(); const p = view().toScreen({ x: ${x}, y: ${y} }); return { x: r.left + p.x, y: r.top + p.y }; })()`);
const canvasPoint = (app, fx, fy) => W(app, `(() => { const r = view().viewport.getBoundingClientRect(); return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} }; })()`);
const layers = (app) => W(app, `[...view().index.values()].map((n) => ({ ref: n._ref, type: n.type, name: n.name, box: n._box, characters: n.characters ?? null }))`);
const undoCount = (app) => W(app, 'tab().history.undoStack.length');
const noErrorPopup = async (app, where) => assert.equal(await app.hasPopup('error'), false, `${where}: no error popup`);

/**
 * The menu window (one prewarmed OS window reused by every menu) once it shows a
 * menu opened at or after `since` (main-page clock) — never the items of an older menu.
 */
async function menuWindow(app, since, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    const target = await waitTarget(app.port, (item) => item.title === 'popup-menu', Math.max(1000, end - Date.now()));
    const page = await new Page(target).open().catch((error) => { last = error; return null; });
    if (!page) { await sleep(200); continue; }
    try {
      await page.waitFor(`(window.__myappdesignerPopup?.state.params.at ?? 0) >= ${since} && Boolean(document.querySelector('.popup-menu .menu-item'))`, { timeout: Math.max(1000, end - Date.now()) });
      await sleep(250);
      return page;
    } catch (error) {
      last = error;
      page.close();
      if (!/window closed/.test(error.message)) throw error;
    }
  }
  throw last ?? new Error('no menu');
}

/** OS window checks for a popup: its own window titled "<title> — MyAppDesigner vX", owned by the main window, fixed size, no scroll bars, icon + title. */
async function expectPopupWindow(app, page, kind, { resizable = false } = {}) {
  assert.equal(await page.eval('document.title'), `popup-${kind}`);
  const head = await page.eval(`(() => { const h = document.querySelector('.popup-head h2'); return h ? { icon: Boolean(h.querySelector('svg')), text: h.textContent.trim(), drag: Boolean(document.querySelector('[data-window-drag]')) } : null; })()`);
  assert.ok(head?.icon && head.text, `${kind}: header has an icon and a title (${JSON.stringify(head)})`);
  assert.ok(head.drag, `${kind}: can be moved by its title bar`);
  assert.deepEqual(await page.eval(POPUP_SCROLL_CHECK), [], `${kind}: no scroll bars inside the popup`);
  let windows = [];
  let popup;
  for (let i = 0; i < 16 && !popup; i++) {
    if (i) await sleep(150);
    windows = (await app.windowInfo()).filter((w) => w.visible && w.title.endsWith(TITLE));
    popup = windows.find((w) => w.owner !== 0 && w.title === `${head.text} — ${TITLE}`);
  }
  const main = windows.find((w) => w.owner === 0);
  assert.ok(main, 'main window found');
  if (!popup) {
    const all = (await app.windowInfo()).filter((w) => w.owner !== 0 || w.title).map((w) => `${JSON.stringify(w.title)} ${w.visible ? 'visible' : 'hidden'} owner=${w.owner}`);
    assert.fail(`${kind}: its own OS window "${head.text} — ${TITLE}" — windows: ${all.join(' · ')}`);
  }
  assert.equal(popup.owner, main.handle, `${kind}: owned by the main window (closes with it)`);
  if (!resizable) assert.equal(popup.style & WS_THICKFRAME, 0, `${kind}: fixed size`);
  return { main, popup };
}

/** A click on the element `selector` of `page` (CDP pointer): scrolled into view first, fails when something covers it. */
async function clickOn(page, selector, options = {}) {
  const p = await page.eval(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) return null;
    e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, ok: Boolean(hit && (hit === e || e.contains(hit))), hit: hit?.outerHTML.slice(0, 100) ?? null };
  })()`);
  if (!p) throw new Error(`${selector}: missing`);
  if (!p.ok) throw new Error(`${selector}: covered by ${p.hit}`);
  await page.realClick(p.x, p.y, options);
  return p;
}

/** Right-clicks a point and returns the context menu's title and item ids (the menu is closed again). */
async function contextMenuAt(app, point, where) {
  const since = await now(app);
  await app.main.realClick(point.x, point.y, { button: 'right' });
  const menu = await menuWindow(app, since);
  const info = await menu.eval(`({ head: document.querySelector('.popup-menu').getAttribute('aria-label'), ids: [...document.querySelectorAll('.menu-item')].map((i) => i.dataset.id), noIcon: [...document.querySelectorAll('.menu-item')].filter((i) => !i.querySelector('.menu-icon svg')).map((i) => i.dataset.id) })`);
  await menu.key('Escape');
  menu.close();
  await sleep(300);
  assert.deepEqual(info.noIcon, [], `${where}: every item has an icon`);
  return info;
}

/** After a restart: a welcome popup (only if the first-run flag did not reach the disk) is dismissed. */
async function afterStart(app) {
  await app.popup('welcome', 2500).then((p) => p.close()).catch(() => {});
  await closePopups(app);
}

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `mapd-${name}-`));
}

async function waitFile(file, tries = 60) {
  for (let i = 0; i < tries && !fs.existsSync(file); i++) await sleep(150);
  await sleep(150);
  assert.ok(fs.existsSync(file), `${path.basename(file)} written`);
  return fs.readFileSync(file);
}

// ───────────────────────── document windows (user's guide, tutorial document)

const DOC_LABELS = ['doc-guide', 'doc-tutorial'];

async function closeDocWindows(app) {
  await app.main.eval(`Promise.all(${JSON.stringify(DOC_LABELS)}.map((label) => window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label }).catch(() => 1))).then(() => 1)`).catch(() => {});
  await sleep(400);
}

/** The page of the separate player window once its player is drawn. */
async function playerWindow(app, timeout = 20000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    const target = await waitTarget(app.port, (item) => item.title === 'player', Math.max(1000, end - Date.now()));
    const page = await new Page(target).open().catch((error) => { last = error; return null; });
    if (!page) { await sleep(200); continue; }
    try {
      await page.waitFor(`Boolean(window.__myappdesignerPlayer?.player()?.state().screen && document.querySelector('.dz-player.windowed .dz-player-status'))`, { timeout: Math.max(1000, end - Date.now()), message: 'the player window is drawn' });
      return page;
    } catch (error) { last = error; page.close(); await sleep(200); }
  }
  throw last ?? new Error('the player window did not open');
}

/** True once no player window is left. */
async function playerGone(app, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const targets = await (await fetch(`http://127.0.0.1:${app.port}/json/list`)).json();
    if (!targets.some((item) => item.title === 'player')) return true;
    await sleep(150);
  }
  return false;
}

const P = (page, expression) => page.eval(`(() => { const p = window.__myappdesignerPlayer.player(); return ${expression}; })()`);

/** The page of the document window of `kind` once it is drawn (its chapters listed) and `ready` holds. */
async function docWindow(app, kind, ready = 'true', timeout = 20000) {
  const end = Date.now() + timeout;
  const drawn = `document.querySelectorAll('[data-viewer-chapter] option').length > 5 && Boolean(document.querySelector('.viewer-frame')?.contentDocument?.querySelector('h1'))`;
  let last;
  while (Date.now() < end) {
    const target = await waitTarget(app.port, (item) => item.title === `doc-${kind}`, Math.max(1000, end - Date.now()));
    const page = await new Page(target).open().catch((error) => { last = error; return null; });
    if (!page) { await sleep(200); continue; }
    try {
      await page.waitFor(`Boolean(window.__myappdesignerViewer) && ${drawn} && (${ready})`, { timeout: Math.max(1000, end - Date.now()), message: `doc-${kind} is drawn` });
      return page;
    } catch (error) {
      last = error;
      page.close();
      if (!/window closed/.test(error.message)) throw error;
      await sleep(200);
    }
  }
  throw last ?? new Error(`doc-${kind} did not open`);
}

/** The visible OS window "MyAppDesigner — <name>". */
async function docOsWindow(app, name) {
  const title = `MyAppDesigner — ${name}`;
  let found;
  for (let i = 0; i < 30 && !found; i++) {
    if (i) await sleep(200);
    found = (await app.windowInfo()).find((w) => w.visible && w.title === title);
  }
  assert.ok(found, `the OS window "${title}" (${JSON.stringify((await app.windowInfo()).filter((w) => w.visible).map((w) => w.title))})`);
  return found;
}

const frameEval = (page, expression) => page.eval(`(() => { const f = document.querySelector('.viewer-frame'); return ((window, document) => (${expression}))(f.contentWindow, f.contentDocument); })()`);

export const cases = [
  // ───────────────────────── first start
  { group: 'First start', name: 'welcome popup (own OS window): later / sample / tutorial, turn off "show at start" (real clicks)', async run(app) {
    const page = await app.popup('welcome');
    await expectPopupWindow(app, page, 'welcome');
    assert.match(await page.eval(`document.querySelector('.popup').innerText`), /튜토리얼|tutorial/i);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value)`), ['later', 'sample', 'tutorial']);
    assert.equal(await page.eval(`document.querySelector('[data-toggle="showWelcome"]')?.checked`), true, 'the box is on at first');
    await clickOn(page, '[data-toggle="showWelcome"]');
    await sleep(300);
    assert.equal(await page.eval(`document.querySelector('[data-toggle="showWelcome"]').checked`), false);
    await clickOn(page, '[data-value="later"]');
    page.close();
    await sleep(400);
    assert.equal(await W(app, 's.settings.showWelcome'), false, 'no welcome at the next start');
    assert.equal(await W(app, 'Boolean(w.tutorial()?.state().active)'), false, 'no tutorial started');
  } },
  { group: 'First start', name: 'welcome window: only on the start page (closes when a design opens), shown by itself once per run', async run(app) {
    await closeAll(app);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await W(app, '(a.openWelcome(), 1)');
    (await app.popup('welcome')).close();
    // A design takes the screen: the welcome window goes.
    await W(app, "(a.openSample('travel'), 1)");
    await screenSettled(app);
    await app.main.waitFor(`!window.__myappdesigner.popups.isOpen('welcome')`, { timeout: 5000, message: 'the welcome window closes with the start page' });
    for (let i = 0; i < 30 && await app.hasPopup('welcome'); i++) await sleep(100);
    assert.equal(await app.hasPopup('welcome'), false, 'no welcome window over a design');
    // Back on the start page: it does not come by itself again in this run.
    await closeAll(app);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await W(app, '(a.openWelcome({ auto: true }), 1)');
    await sleep(800);
    assert.equal(await app.hasPopup('welcome'), false, 'shown once per run');
    // Asked for over a design (Help menu): the start page comes first.
    await W(app, "(a.openSample('travel'), 1)");
    await screenSettled(app);
    await W(app, '(a.openWelcome(), 1)');
    const page = await app.popup('welcome');
    assert.equal(await W(app, 's.showStart'), true, 'the start page is up under the welcome window');
    await clickOn(page, '[data-value="later"]');
    page.close();
    await closePopups(app);
  } },
  { group: 'First start', name: 'start page: templates, samples, help buttons and the version; side panels hidden', async run(app) {
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(300);
    const info = await app.main.eval(`({ shown: !document.querySelector('#start-page').hidden, templates: document.querySelectorAll('[data-start="template"]').length, samples: document.querySelectorAll('[data-start="sample"]').length, help: ['tutorial', 'tutorial-doc', 'guide'].every((x) => document.querySelector('.start-hero [data-start="' + x + '"]')), version: document.querySelector('.start-hero h1').textContent, left: getComputedStyle(document.querySelector('#left-panel')).display })`);
    assert.ok(info.shown, 'start page shown');
    assert.equal(info.templates, 10);
    assert.equal(info.samples, 48);
    assert.ok(info.help, 'tutorial, its document and the guide from the start page');
    assert.match(info.version, new RegExp(VERSION.replace(/\./g, '\\.')));
    assert.equal(info.left, 'none', 'the side panels are hidden on the start page');
  } },
  { group: 'First start', name: 'the start page background moves and changes with shuffle and a background choice', async run(app) {
    await W(app, `(a.updateSettings({ backgroundKind: 'animated' }), a.showStartPage(true), 1)`);
    await screenSettled(app);
    await sleep(400);
    const frames = async () => app.main.eval(`(() => { const c = document.querySelector('.start-bg'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let y = 0; y < c.height; y += 7) for (let x = 0; x < c.width; x += 7) { const i = (y * c.width + x) * 4; h = (h * 31 + d[i] * 3 + d[i + 1] * 5 + d[i + 2]) >>> 0; } return h; })()`);
    const first = await frames();
    await sleep(900);
    assert.notEqual(await frames(), first, 'the background pixels change over time');
    const before = await W(app, 's.settings.animation');
    await app.main.click('[data-start="shuffle"]');
    await sleep(300);
    assert.notEqual(await W(app, 's.settings.animation'), before, 'shuffle picks another background');
    await app.main.click('[data-start="animation"][data-value="components"]');
    await sleep(200);
    assert.equal(await W(app, 's.settings.animation'), 'components');
  } },
  { group: 'First start', name: 'a template tile makes a new untitled design (mobile app)', async run(app) {
    await closeAll(app);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(200);
    await clickOn(app.main, '[data-start="template"][data-value="mobileApp"]');
    await screenSettled(app);
    await sleep(400);
    assert.equal(await W(app, 's.docs.length'), 1);
    assert.equal(await W(app, 'tab().path'), null, 'untitled');
    assert.ok(await W(app, `view().resolved.some((n) => n.type === 'FRAME')`), 'the template has a frame');
    assert.equal(await app.main.eval(`document.querySelector('#start-page').hidden`), true, 'the start page is gone');
    await noErrorPopup(app, 'template');
  } },

  // ───────────────────────── window
  { group: 'Window', name: 'title bar: program name and version', async run(app) {
    assert.equal((await mainWindow(app))?.title, TITLE);
    assert.equal(await app.main.eval('document.title'), TITLE);
  } },
  { group: 'Window', name: 'no system title bar: icon, name and version at the left of the menu bar, minimize, maximize and close at the right', async run(app) {
    await freshSample(app);
    const row = await app.main.eval(`(() => {
      const bar = document.querySelector('#menubar'); const box = (e) => e.getBoundingClientRect();
      const brand = bar.querySelector('.app-brand'); const controls = bar.querySelector('.window-controls');
      const buttons = [...controls.querySelectorAll('[data-window]')];
      return { first: bar.firstElementChild === brand, name: brand.querySelector('.app-brand-name')?.textContent, version: brand.querySelector('.app-brand-version')?.textContent, icon: Boolean(brand.querySelector('img.app-brand-icon')?.naturalWidth),
        drag: bar.querySelector('.menubar-drag').hasAttribute('data-window-drag'), ids: buttons.map((b) => b.dataset.window), right: Math.round(innerWidth - box(controls).right),
        tips: buttons.every((b) => b.title && b.querySelector('svg')), top: Math.round(box(bar).top), project: bar.querySelector('.app-brand-project-name')?.textContent };
    })()`);
    assert.ok(row.first && row.icon, `the brand starts the row ${JSON.stringify(row)}`);
    assert.equal(row.name, 'MyAppDesigner');
    assert.equal(row.version, `v${VERSION}`);
    assert.deepEqual(row.ids, ['minimize', 'maximize', 'close']);
    assert.ok(row.right <= 1 && row.tips && row.top <= 1 && row.drag, JSON.stringify(row));
    assert.ok(row.project, 'the open design is named in the menu bar');
  } },
  { group: 'Window', name: 'minimum window width: toolbar, menus, name and window buttons stay visible, one row each', async run(app) {
    await freshSample(app);
    const min = await W(app, 's.minWidth');
    assert.ok(min > 800, `minimum width ${min}`);
    await resize(app, 600, 500);
    await sleep(700);
    const result = await app.main.eval(`(() => {
      const items = [...document.querySelectorAll('#toolbar .tool-button, #menubar .menubar-item, #menubar .app-brand, #menubar [data-window]')];
      const tools = [...document.querySelectorAll('#toolbar .tool-button')].filter((b) => b.offsetWidth);
      return { width: innerWidth,
        hidden: items.filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5 || (b.offsetWidth && r.width < 14); }).map((b) => b.dataset.command ?? b.dataset.menu ?? b.className),
        rows: new Set(tools.map((b) => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2))).size };
    })()`);
    await resize(app, 1480, 900);
    await sleep(400);
    assert.ok(result.width >= min - 2, `window kept ${result.width}px ≥ ${min}px`);
    assert.equal(result.rows, 1, 'one toolbar row');
    assert.deepEqual(result.hidden, []);
  } },
  { group: 'Window', name: 'a second start opens a second window: both visible, offset, start page (no session restore), closing one keeps the other', async run() {
    const lockDir = tempDir('lock');
    const profile = tempDir('profile2');
    const port = 9700 + Math.floor(Math.random() * 200);
    const env = { ...process.env, MYAPPDESIGNER_LOCK_DIR: lockDir, MYAPPDESIGNER_CONFIG_DIR: profile, MYAPPDESIGNER_DATA_DIR: profile, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=*`, MYAPPDESIGNER_NO_OPEN: '1' };
    delete env.MYAPPDESIGNER_MULTI;
    delete env.ELECTRON_RUN_AS_NODE;
    const sample = path.join(root, 'samples', 'shop.en.mapd');
    const mains = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json().catch(() => [])).filter((t) => t.type === 'page' && t.url.startsWith('http') && !String(t.title).startsWith('popup-'));
    const attach = async (skip) => {
      for (let i = 0; i < 250; i++) {
        const target = (await mains().catch(() => [])).find((t) => !skip.includes(t.id));
        if (target) {
          const page = await new Page(target).open();
          const label = await page.eval('window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? null').catch(() => null);
          if (label && label !== 'main') { page.close(); skip = [...skip, target.id]; continue; }
          await page.waitFor(`Boolean(window.__myappdesigner && document.querySelector('#toolbar .tool-button') && document.querySelector('#statusbar .status-notice'))`, { timeout: 40000 });
          return page;
        }
        await sleep(150);
      }
      throw new Error('main page not found');
    };
    const visibleMain = (pid) => [].concat(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test', 'e2e', 'dialogs.ps1'), '-ProcessId', String(pid)], { windowsHide: true }).toString() || '[]')).filter((w) => w.title === TITLE);
    const facts = (page) => page.eval(`(async () => ({ instance: await window.__TAURI_INTERNALS__.invoke('instance_info'), docs: window.__myappdesigner.state.docs.length, start: !document.querySelector('#start-page').hidden, session: localStorage.getItem('myappdesigner.session.v1'), x: screenX, y: screenY }))()`);
    const kill = (child) => spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    const first = spawn(appExe, [], { env, stdio: 'ignore' });
    let second;
    const pages = [];
    try {
      const one = await attach([]);
      pages.push(one);
      await one.eval(`(() => { const s = JSON.parse(localStorage.getItem('myappdesigner.settings.v1') || '{}'); Object.assign(s, { restoreSession: true, tutorialOffered: true, showWelcome: false }); localStorage.setItem('myappdesigner.settings.v1', JSON.stringify(s)); localStorage.setItem('myappdesigner.session.v1', JSON.stringify({ files: [${JSON.stringify(sample)}] })); return 1; })()`);
      const a = await facts(one);
      assert.deepEqual(a.instance, { first: true, others: 0 }, 'the first copy knows it is the first');
      second = spawn(appExe, [], { env, stdio: 'ignore' });
      const two = await attach([one.target.id]);
      pages.push(two);
      await sleep(1200);
      const b = await facts(two);
      assert.deepEqual(b.instance, { first: false, others: 1 }, 'the second copy sees the first');
      assert.equal(first.exitCode, null, 'the first copy keeps running');
      assert.equal(second.exitCode, null, 'the second copy runs too');
      assert.equal(visibleMain(first.pid).length, 1, 'the first copy has its visible main window');
      assert.equal(visibleMain(second.pid).length, 1, 'the second copy has its own visible main window');
      assert.ok(b.x - a.x >= 24 && b.y - a.y >= 24, `the second window is offset ${JSON.stringify([a.x, a.y, b.x, b.y])}`);
      assert.equal(b.docs, 0, 'the second copy does not restore the session');
      assert.equal(b.start, true, 'it shows the start page');
      assert.match(b.session, /shop/, 'and leaves the session of the first alone');
      await two.eval(`window.__TAURI_INTERNALS__.invoke('quit_app'), 1`).catch(() => {});
      for (let i = 0; i < 60 && second.exitCode == null; i++) await sleep(150);
      assert.notEqual(second.exitCode, null, 'the second copy ended');
      await sleep(500);
      assert.equal(first.exitCode, null, 'the first copy is still running');
      assert.equal(visibleMain(first.pid).length, 1, 'with its window');
    } finally {
      for (const page of pages) page.close?.();
      kill(first);
      if (second) kill(second);
      await sleep(800);
    }
  } },
  { group: 'Window', name: 'status bar: page, save state, cursor position, tool, theme, language and zoom', async run(app) {
    await freshSample(app);
    const text = await app.main.eval(`document.querySelector('#statusbar').innerText`);
    assert.match(text, /\d+%/, 'zoom');
    assert.match(text, /한국어|English/, 'language');
    const zoom = await W(app, 'view().zoomPercent()');
    await W(app, `(a.setCanvasZoom(${zoom === 200 ? 150 : 200}), 1)`);
    await sleep(200);
    assert.match(await app.main.eval(`document.querySelector('#statusbar').innerText`), new RegExp(`${zoom === 200 ? 150 : 200}%`), 'the zoom follows');
  } },

  // ───────────────────────── popups and menus
  { group: 'Popups', name: 'settings window: ten tabs, each without scrolling and lined up; the themes listed dark and light', async run(app) {
    await closePopups(app);
    await W(app, `(w.popups.open('settings', { tab: 'general' }), 1)`);
    const page = await app.popup('settings');
    await expectPopupWindow(app, page, 'settings');
    const tabs = await page.eval(`[...document.querySelectorAll('.tabs [data-action="tab"]')].map((t) => t.dataset.value)`);
    assert.deepEqual(tabs, ['general', 'start', 'appearance', 'font', 'background', 'screenFx', 'popupFx', 'canvas', 'recent', 'shortcuts']);
    for (const id of tabs) {
      await clickOn(page, `.tabs [data-value="${id}"]`);
      await sleep(300);
      assert.deepEqual(await page.eval(POPUP_SCROLL_CHECK), [], `${id}: no scrolling`);
      assert.deepEqual(await page.eval(ALIGN_CHECK), [], `${id}: lines up`);
    }
    await clickOn(page, '.tabs [data-value="appearance"]');
    await page.waitFor(`Boolean(document.querySelector('[data-theme-section="dark"]'))`, { timeout: 5000, message: 'the theme sections' });
    const look = await page.eval(`({ dark: document.querySelectorAll('[data-theme-section="dark"] .theme-row').length, light: document.querySelectorAll('[data-theme-section="light"] .theme-row').length })`);
    assert.ok(look.dark >= 10 && look.light >= 10, JSON.stringify(look));
    page.close();
    await closePopups(app);
  } },
  { group: 'Popups', name: 'about window: version and author', async run(app) {
    await W(app, `(w.run('about'), 1)`);
    const page = await app.popup('about');
    await expectPopupWindow(app, page, 'about');
    const text = await page.eval(`document.querySelector('.popup').innerText`);
    assert.ok(text.includes(VERSION));
    assert.match(text, /SHKWON/);
    page.close();
    await closePopups(app);
  } },
  { group: 'Window', name: 'every icon-only tool bar button has its icon in the exact middle (the dropdown arrows too)', async run(app) {
    await freshSample(app);
    const off = await W(app, `[...document.querySelectorAll('#toolbar .tool-button:not(.tool-labeled):not(.wide)')].filter((b) => b.offsetParent && b.querySelector(':scope > .icon')).map((b) => { const r = b.getBoundingClientRect(); const i = b.querySelector(':scope > .icon').getBoundingClientRect(); return [b.dataset.command, Math.abs(i.left + i.width / 2 - (r.left + r.width / 2)), Math.abs(i.top + i.height / 2 - (r.top + r.height / 2))]; }).filter(([, dx, dy]) => dx > 0.6 || dy > 0.6)`);
    assert.deepEqual(off, [], JSON.stringify(off));
    assert.ok(await W(app, `Boolean(document.querySelector('.split-button [data-command="themeMenu"]'))`), 'the theme dropdown is there');
  } },
  { group: 'Popups', name: 'an open popup is not refreshed when a menu or another popup opens (no redraw, no show effect again)', async run(app) {
    await W(app, `(w.run('about'), 1)`);
    const page = await app.popup('about');
    try {
      await sleep(800);
      await page.eval(`(window.__mutations = 0, new MutationObserver(() => window.__mutations++).observe(document.body, { childList: true, subtree: true }), 1)`);
      const before = await page.eval('window.__myappdesignerPopup.played().length');
      for (const name of ['file', 'view', 'file']) {
        await app.main.click(`[data-menu="${name}"]`);
        await sleep(900);
        await app.main.key('Escape');
        await sleep(400);
      }
      assert.equal(await page.eval('window.__myappdesignerPopup.played().length'), before, 'the show effect did not play again');
      assert.equal(await page.eval('window.__mutations'), 0, 'the popup was not drawn again');
    } finally { page.close(); }
    await closePopups(app);
  } },
  { group: 'Menus', name: 'the Edit menu opens in its own window from the menu bar; Select all runs from it (real clicks)', async run(app) {
    await freshSample(app);
    // A menu closes when its window loses the focus (another window of the desktop can take it for a moment):
    // then the whole path is opened again, as a user would.
    let ids = [];
    const attempts = [];
    for (let attempt = 0; ; attempt++) {
      const since = await now(app);
      await clickOn(app.main, '#menubar [data-menu="edit"]');
      const menu = await menuWindow(app, since);
      try {
        ids = await menu.eval(`[...document.querySelectorAll('.menu-item')].map((i) => i.dataset.id)`);
        assert.deepEqual(await menu.eval(`[...document.querySelectorAll('.menu-item')].filter((i) => !i.querySelector('.menu-icon svg')).map((i) => i.dataset.id)`), [], 'every item has an icon');
        // A group row opens beside itself on a click.
        await menu.click('[data-id="submenu:select"]');
        await menu.waitFor(`Boolean(document.querySelector('.popup-menu[data-level="1"] [data-id="selectAll"]'))`, { timeout: 3000, message: 'the Select submenu' });
        // The menu window grows to hold the new panel (the host resizes it): click once it is in place.
        await menu.waitFor(`getComputedStyle(document.querySelector('.popup-menu[data-level="1"]')).visibility === 'visible'`, { timeout: 3000, message: 'the submenu is shown' });
        await sleep(600);
        await clickOn(menu, '.popup-menu[data-level="1"] [data-id="selectAll"]');
        break;
      } catch (error) {
        attempts.push(error.message.slice(0, 80));
        if (attempt >= 2) {
          const focus = await menu.eval(`JSON.stringify({ focus: document.hasFocus(), expanded: document.querySelector('[data-id="submenu:select"]')?.getAttribute('aria-expanded') })`).catch((e) => e.message);
          const fg = (await app.windowInfo()).filter((x) => x.foreground || x.title.startsWith('MyAppDesigner') || x.title.startsWith('popup') || x.visible).map((x) => `${x.title}${x.foreground ? '*' : ''}`).join(' | ');
          throw new Error(`${error.message} — menu ${focus} — windows ${fg}`);
        }
        await closePopups(app);
        await sleep(400);
      } finally {
        menu.close();
      }
    }
    assert.ok(ids.includes('undo') && ids.includes('find'), ids.join(','));
    await app.main.waitFor('window.__myappdesigner.state.selection.length >= 3', { timeout: 5000, message: `everything on the page is selected (attempts: ${attempts.join(' / ') || 'first'})` });
    await closePopups(app);
  } },
  { group: 'Menus', name: 'context menus: on a layer, on empty canvas and on the layer list, an icon on every item', async run(app) {
    await freshDesign(app);
    const ref = await W(app, `a.createLayer('RECTANGLE', { x: 100, y: 100, width: 120, height: 80 })`);
    await W(app, `(a.select([${JSON.stringify(ref)}]), 1)`);
    await sleep(200);
    const onLayer = await contextMenuAt(app, await clientOf(app, 160, 140), 'layer');
    assert.ok(onLayer.ids.includes('copy') || onLayer.ids.includes('duplicate'), onLayer.ids.join(','));
    const empty = await contextMenuAt(app, await clientOf(app, 600, 500), 'canvas');
    assert.ok(empty.ids.length >= 3, empty.ids.join(','));
    // The left panel opens on Tools & insert: the layer list is the second tab.
    await W(app, `(a.showLeftTab('layers'), 1)`);
    await sleep(300);
    const row = await app.main.center(`.dz-layer[data-layer="${ref}"]`);
    const onRow = await contextMenuAt(app, row, 'layer list');
    assert.ok(onRow.ids.length >= 3, onRow.ids.join(','));
    await noErrorPopup(app, 'context menus');
  } },

  // ───────────────────────── canvas
  { group: 'Canvas', name: 'Rectangle tool: a drag draws one rectangle of that size, one undo step; Ctrl+Z / Ctrl+Y (real pointer)', async run(app) {
    await freshDesign(app);
    await W(app, `(a.setTool('rect'), 1)`);
    const from = await canvasPoint(app, 0.3, 0.3);
    const before = await undoCount(app);
    await app.main.drag(from, { x: from.x + 160, y: from.y + 100 });
    await sleep(250);
    const rects = (await layers(app)).filter((n) => n.type === 'RECTANGLE');
    assert.equal(rects.length, 1);
    assert.ok(Math.abs(rects[0].box.width - 160) <= 2 && Math.abs(rects[0].box.height - 100) <= 2, JSON.stringify(rects[0].box));
    assert.equal(await undoCount(app), before + 1, 'one undo step');
    await app.main.key('z', 2);
    await sleep(200);
    assert.equal((await layers(app)).filter((n) => n.type === 'RECTANGLE').length, 0, 'undone');
    await app.main.key('y', 2);
    await sleep(200);
    assert.equal((await layers(app)).filter((n) => n.type === 'RECTANGLE').length, 1, 'redone');
    await noErrorPopup(app, 'rectangle');
  } },
  { group: 'Canvas', name: 'dragging a layer moves it by the pointer distance in one undo step; arrow keys nudge (real pointer and keys)', async run(app) {
    await freshDesign(app);
    const ref = await W(app, `(() => { const r = a.createLayer('ELLIPSE', { x: 200, y: 160, width: 100, height: 100 }); a.select([]); return r; })()`);
    await sleep(150);
    const from = await clientOf(app, 250, 210);
    const before = await undoCount(app);
    await app.main.drag(from, { x: from.x + 60, y: from.y + 40 });
    await sleep(200);
    const box = await W(app, `view().index.get(${JSON.stringify(ref)})._box`);
    assert.ok(Math.abs(box.x - 260) <= 2 && Math.abs(box.y - 200) <= 2, JSON.stringify(box));
    assert.equal(await undoCount(app), before + 1, 'one undo step');
    await app.main.key('ArrowRight');
    await sleep(150);
    const nudged = await W(app, `view().index.get(${JSON.stringify(ref)})._box.x`);
    assert.ok(nudged > box.x, `nudged ${box.x} → ${nudged}`);
    await noErrorPopup(app, 'move');
  } },
  { group: 'Canvas', name: 'Text tool: a click and typing make a text layer (real pointer and keys)', async run(app) {
    await freshDesign(app);
    await W(app, `(a.setTool('text'), 1)`);
    const p = await canvasPoint(app, 0.4, 0.4);
    await app.main.realClick(p.x, p.y);
    await sleep(250);
    await app.main.type('안녕하세요 designer');
    await app.main.key('Escape');
    await sleep(250);
    const text = (await layers(app)).find((n) => n.type === 'TEXT');
    assert.equal(text?.characters, '안녕하세요 designer');
    await noErrorPopup(app, 'text');
  } },
  { group: 'Canvas', name: 'presenting the travel sample in its own window: a hotspot goes to another screen, Esc closes', async run(app) {
    await freshSample(app);
    await W(app, '(a.playPrototype(), 1)');
    const page = await playerWindow(app);
    try {
      assert.equal(await app.main.eval(`Boolean(document.querySelector('.dz-player'))`), false, 'nothing is drawn over the editor');
      const first = await P(page, 'p.state().screen');
      const moved = await P(page, `(() => { for (const el of document.querySelectorAll('.dz-player [data-ref]')) { p.click(el.dataset.ref); if (p.state().screen !== ${JSON.stringify(first)}) return true; } return false; })()`);
      assert.ok(moved, 'a hotspot leads to another screen');
      await sleep(600);
      assert.ok(await page.eval(`Boolean(document.querySelector('.dz-player [data-player-grip]'))`), 'the window has a resize grip');
      // The bar's items, their icons and labels sit on one centre line.
      const centres = await page.eval(`[...document.querySelectorAll('.dz-player-bar > :not(.dz-player-gap), .dz-player-bar > * > .icon, .dz-player-bar > * > span, .dz-player-bar > * > b')].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => (r.top + r.bottom) / 2)`);
      assert.ok(Math.max(...centres) - Math.min(...centres) <= 1, `the bar is aligned: ${centres.join(', ')}`);
      // Made as small as it goes, every button (window, bar) and the status bar still show, uncut.
      const cut = `(() => { const out = []; for (const b of document.querySelectorAll('.dz-player-bar > :not(.dz-player-gap), [data-window], .resize-grip, .dz-player-status .status-item')) { const r = b.getBoundingClientRect(); if (r.width < 4 || r.right > innerWidth + 0.5 || r.left < -0.5 || r.bottom > innerHeight + 0.5) out.push(b.className || b.dataset.window); } return { out, page: document.documentElement.scrollWidth - innerWidth }; })()`;
      await page.eval(`(window.__TAURI__.window.getCurrentWindow().setSize(new window.__TAURI__.dpi.LogicalSize(200, 150)), 1)`);
      await sleep(1200);
      assert.deepEqual(await page.eval(cut), { out: [], page: 0 }, 'nothing is cut at the smallest size');
      // The main window's language and theme carry over.
      const look = await W(app, '({ language: s.settings.language, theme: s.settings.theme })');
      await W(app, `(a.updateSettings({ language: 'en', theme: 'dark' }), 1)`);
      await page.waitFor(`document.querySelector('[data-pact="back"]').title === 'Back'`, { timeout: 5000, message: 'the player follows the language' });
      assert.equal(await page.eval(`getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()`), await app.main.eval(`getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()`), 'the player follows the theme');
      await sleep(600);
      assert.deepEqual(await page.eval(cut), { out: [], page: 0 }, 'nothing is cut in English either');
      await W(app, `(a.updateSettings(${JSON.stringify(look)}), 1)`);
      await page.key('Escape');
    } finally { page.close(); }
    assert.ok(await playerGone(app), 'Esc closes the player window');
    await noErrorPopup(app, 'player');
  } },

  // ───────────────────────── files
  { group: 'File', name: 'save (.mapd) → open again: the same design, listed in recent files and folders; Ctrl+S writes the same file', async run(app) {
    await freshSample(app, 'banking');
    const dir = tempDir('files');
    const file = path.join(dir, 'saved.mapd');
    await W(app, `(window.__myappdesignerSavePicks = [${JSON.stringify(file)}], a.saveDoc(tab(), { saveAs: true }).then(() => 1))`);
    await waitFile(file);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).pages, JSON.parse(await W(app, 'tab().text()')).pages, 'the file holds the design');
    const saved = fs.readFileSync(file, 'utf8');
    assert.equal(await W(app, 'tab().dirty'), false);
    assert.match(await app.main.eval(`document.querySelector('#menubar .app-brand-project-name').textContent`), /saved/, 'the design is named after the file');
    await closeAll(app);
    await W(app, `a.openPath(${JSON.stringify(file)}).then(() => 1)`);
    await sleep(400);
    assert.deepEqual(JSON.parse(await W(app, 'tab().text()')).pages, JSON.parse(saved).pages, 'the same design after opening');
    assert.equal(await W(app, 'tab().path.toLowerCase()'), file.toLowerCase());
    assert.ok(await W(app, `s.recent.some((r) => r.path.toLowerCase() === ${JSON.stringify(file.toLowerCase())})`), 'recent file');
    assert.ok(await W(app, `s.recentDirs.some((d) => d.path.toLowerCase() === ${JSON.stringify(dir.toLowerCase())})`), 'recent folder');
    await W(app, `(a.createLayer('RECTANGLE', { x: 2000, y: 2000, width: 40, height: 40 }), a.select([]), document.activeElement?.blur?.(), 1)`);
    assert.equal(await W(app, 'tab().dirty'), true);
    await app.main.key('s', 2);
    await sleep(800);
    assert.notEqual(fs.readFileSync(file, 'utf8'), saved, 'Ctrl+S saves to the same file');
    assert.equal(await W(app, 'tab().dirty'), false);
    await noErrorPopup(app, 'save');
  } },
  { group: 'File', name: 'a .fig design file on disk opens with its pages, components, variables and instance overrides', async run(app) {
    await closeAll(app);
    const { figCanvas, sampleNodes } = await import('/test/unit/figfile.js');
    const file = path.join(tempDir('fig'), 'Imported design.fig');
    fs.writeFileSync(file, Buffer.from(await figCanvas(sampleNodes())));
    await W(app, `a.openPath(${JSON.stringify(file)}).then(() => 1)`);
    await app.main.waitFor(`Boolean(window.__myappdesigner.state.view?.resolved?.length)`, { timeout: 15000, message: 'the design opens' });
    await screenSettled(app);
    const info = await W(app, `(() => { const d = tab().doc; return { pages: d.pages.map((p) => p.name), collections: (d.variables?.collections ?? []).length, components: w.components(d).length, texts: [...view().index.values()].filter((n) => n.type === 'TEXT').map((n) => n.characters), path: tab().path }; })()`);
    assert.deepEqual(info.pages, ['Screens', 'Parts']);
    assert.ok(info.collections >= 1 && info.components >= 1, JSON.stringify(info));
    assert.ok(info.texts.includes('Stop'), `the instance override: ${info.texts}`);
    assert.equal(info.path, null, 'saved as a .mapd of its own, not over the .fig');
    await noErrorPopup(app, '.fig');
  } },
  { group: 'File', name: 'the example design file of samples/ (example.en.fig) opens, is edited (click, move, text, undo) and saved as .mapd', async run(app) {
    await closeAll(app);
    const source = path.join(root, 'samples', 'example.en.fig');
    assert.ok(fs.existsSync(source), 'samples/example.en.fig is there (cargo xtask samples)');
    const dir = tempDir('figsample');
    const file = path.join(dir, 'example.en.fig');
    fs.copyFileSync(source, file);
    const original = fs.readFileSync(file);
    await W(app, `a.openPath(${JSON.stringify(file)}).then(() => 1)`);
    await app.main.waitFor(`Boolean(window.__myappdesigner.state.view?.resolved?.length)`, { timeout: 15000, message: 'the example opens' });
    await screenSettled(app);
    const info = await W(app, `(() => { const d = tab().doc; return { pages: d.pages.map((p) => p.name), components: w.components(d).length, modes: (d.variables?.collections ?? []).map((c) => c.modes?.length), overrides: [...view().index.values()].filter((n) => n.type === 'INSTANCE').map((n) => n.children?.[0]?.characters) }; })()`);
    assert.deepEqual(info.pages, ['Screens', 'Parts']);
    assert.equal(info.components, 2);
    assert.deepEqual(info.modes, [2]);
    assert.deepEqual(info.overrides, ['Sign in', 'All', 'Sea', 'Hills']);
    // A click on the canvas selects the title; a drag moves it; its text is changed; undo brings it back.
    const at = await W(app, `(() => { const n = [...view().index.values()].find((n) => n.characters === 'Welcome back'); const r = view().viewport.getBoundingClientRect(); const c = view().toScreen({ x: n._box.x + 12, y: n._box.y + n._box.height / 2 }); return { ref: n._ref, x: r.left + c.x, y: r.top + c.y, left: n._box.x }; })()`);
    await W(app, '(a.select([]), 1)');
    await app.main.eval(`(() => { const vp = window.__myappdesigner.state.view.viewport; const o = { bubbles: true, cancelable: true, clientX: ${at.x}, clientY: ${at.y}, button: 0, buttons: 1, pointerId: 1, isPrimary: true }; vp.dispatchEvent(new PointerEvent('pointerdown', o)); for (let i = 1; i <= 5; i++) window.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: ${at.x} + i * 8 })); window.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: ${at.x} + 40, buttons: 0 })); return 1; })()`);
    await sleep(300);
    assert.deepEqual(await W(app, 's.selection'), [at.ref], 'the press selected the title');
    const left = await W(app, `view().index.get(${JSON.stringify(at.ref)})._box.x`);
    assert.ok(left > at.left + 10, `the drag moved it: ${at.left} → ${left}`);
    await W(app, `(a.undo(), 1)`);
    assert.equal(await W(app, `Math.round(view().index.get(${JSON.stringify(at.ref)})._box.x)`), Math.round(at.left), 'undo puts it back');
    // Saved as a .mapd of its own; the .fig stays as it was.
    const out = path.join(dir, 'example edited.mapd');
    await W(app, `(window.__myappdesignerSavePicks = [${JSON.stringify(out)}], a.saveDoc(tab(), { saveAs: true }).then(() => 1))`);
    assert.ok(fs.readFileSync(out, 'utf8').includes('Welcome back'), 'the design is saved');
    assert.ok(fs.readFileSync(file).equals(original), 'the .fig file is not changed');
    await noErrorPopup(app, 'example .fig');
  } },
  { group: 'File', name: 'export image popup (own window): PNG, JPEG, WebP, BMP, TIFF and SVG files with their signatures', async run(app) {
    await freshSample(app);
    await W(app, `(() => { const f = view().resolved.find((n) => n.type === 'FRAME'); a.select([f._ref]); return 1; })()`);
    const dir = tempDir('images');
    const magic = { png: [1, 4, 'PNG'], jpeg: [0, 3, '\xff\xd8\xff'], webp: [8, 12, 'WEBP'], bmp: [0, 2, 'BM'], tiff: [0, 4, 'II*\0'], svg: [0, 4, '<svg'] };
    const ext = { jpeg: 'jpg' };
    let first = true;
    for (const format of Object.keys(magic)) {
      const file = path.join(dir, `frame.${ext[format] ?? format}`);
      await W(app, `(window.__myappdesignerSavePicks = [${JSON.stringify(file)}], w.run('exportImage'), 1)`);
      const page = await app.popup('image').catch(async (error) => { throw new Error(`${format}: ${error.message} — targets ${(await app.targets()).map((t) => t.title).join(', ')} — pending ${await W(app, 'JSON.stringify([...w.popups.pending.keys()])')} — notice ${await app.main.eval(`document.querySelector('#statusbar .status-notice')?.textContent`)}`); });
      if (first) { await expectPopupWindow(app, page, 'image'); first = false; }
      await page.click(`[data-draft-segment="format"][data-value="${format}"]`);
      await sleep(150);
      await page.click('[data-action="image-apply"]');
      page.close();
      const bytes = await waitFile(file);
      // The window closes after the export: open the next one only once it has gone.
      for (let i = 0; i < 50 && await app.hasPopup('image'); i++) await sleep(100);
      const [from, to, text] = magic[format];
      assert.equal(bytes.subarray(from, to).toString('latin1'), text, `${format} signature`);
    }
    await closePopups(app);
    await noErrorPopup(app, 'images');
  } },
  { group: 'File', name: 'export: SVG, PDF, CSS, HTML, design tokens and all frames (ZIP), file headers checked', async run(app) {
    await freshSample(app);
    // CSS and HTML are of the selection.
    await W(app, `(() => { const f = view().resolved.find((n) => n.type === 'FRAME'); a.select([f._ref]); return 1; })()`);
    const dir = tempDir('exports');
    const runs = [
      ['exportSvg', 'frame.svg', (b) => /<svg/.test(b.toString('utf8', 0, 200))],
      ['exportPdf', 'design.pdf', (b) => b.subarray(0, 4).toString() === '%PDF'],
      ['exportCss', 'design.css', (b) => /\{[^}]*:/.test(b.toString('utf8'))],
      ['exportHtml', 'design.html', (b) => /^<!DOCTYPE html>/.test(b.toString('utf8'))],
      ['exportTokens', 'tokens.json', (b) => typeof JSON.parse(b.toString('utf8')) === 'object'],
      ['exportAllFrames', 'frames.zip', (b) => b.subarray(0, 2).toString() === 'PK'],
    ];
    for (const [command, name, check] of runs) {
      const file = path.join(dir, name);
      await W(app, `(window.__myappdesignerSavePicks = [${JSON.stringify(file)}], w.run(${JSON.stringify(command)}), 1)`);
      const bytes = await waitFile(file, 120);
      assert.ok(check(bytes), `${command}: ${name} looks right`);
    }
    await noErrorPopup(app, 'exports');
  } },
  { group: 'File', name: 'recent files window: newest first, remove one or all, the main window follows', async run(app) {
    const dir = tempDir('recent');
    const text = fs.readFileSync(path.join(root, 'samples', 'admin.en.mapd'), 'utf8');
    for (let i = 0; i < 4; i++) {
      const file = path.join(dir, `p${i}.mapd`);
      fs.writeFileSync(file, text);
      await W(app, `a.openPath(${JSON.stringify(file)}, { quiet: true }).then(() => 1)`);
    }
    await W(app, `(w.run('recent'), 1)`);
    const page = await app.popup('recent');
    await expectPopupWindow(app, page, 'recent');
    const rows = await page.eval(`document.querySelectorAll('.recent-row').length`);
    assert.ok(rows >= 4, `${rows} rows`);
    assert.match(await page.eval(`document.querySelector('.recent-row').textContent`), /p3/, 'newest first');
    await page.click('[data-action="remove-recent"]');
    await sleep(300);
    assert.equal(await page.eval(`document.querySelectorAll('.recent-row').length`), rows - 1);
    await page.click('[data-action="clear-recent"]');
    await sleep(300);
    assert.equal(await page.eval(`document.querySelectorAll('.recent-row').length`), 0);
    page.close();
    await closePopups(app);
    await sleep(300);
    assert.equal(await W(app, 's.recent.length'), 0, 'the main window follows');
    await closeAll(app);
  } },
  { group: 'File', name: 'exiting with unsaved changes asks whether to save (Cancel keeps everything)', async run(app) {
    await freshDesign(app);
    await W(app, `(a.createLayer('RECTANGLE', { x: 10, y: 10, width: 40, height: 40 }), 1)`);
    assert.equal(await W(app, 'tab().dirty'), true);
    assert.ok(await app.main.eval(`document.querySelector('#menubar .app-brand-project').classList.contains('dirty')`), 'the name shows ● for the change');
    // The question waits for its answer: a long timeout for the call while the popup is checked and answered.
    const answer = app.main.eval('window.__myappdesigner.actions.confirmExit()', 120000);
    const page = await app.popup('confirm');
    await expectPopupWindow(app, page, 'confirm');
    const buttons = await page.eval(`[...document.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value)`);
    assert.deepEqual(buttons.sort(), ['cancel', 'discard', 'save']);
    await page.click('[data-value="cancel"]');
    page.close();
    assert.equal(await answer, false, 'cancel keeps the app open');
    assert.equal(await W(app, 's.docs.length'), 1, 'the design is still open');
    await closeAll(app);
  } },

  // ───────────────────────── errors
  { group: 'Errors', name: 'errors show in a detailed popup that can be copied (opening a broken file)', async run(app) {
    await closePopups(app);
    const file = path.join(tempDir('bad'), 'broken.mapd');
    fs.writeFileSync(file, '{ not json');
    await W(app, `a.openPath(${JSON.stringify(file)}).then(() => 1)`);
    const page = await app.popup('error');
    await expectPopupWindow(app, page, 'error');
    assert.match(await page.eval(`document.querySelector('#error-detail').value`), /broken\.mapd/);
    await page.click('[data-action="copy-error"]');
    await sleep(400);
    assert.ok(getClipboard().includes('broken.mapd'), 'copied to the clipboard');
    page.close();
    await closePopups(app);
  } },
  { group: 'Errors', name: 'a backend panic is shown in a popup with its location', async run(app) {
    await closePopups(app);
    await app.main.eval(`window.__TAURI_INTERNALS__.invoke('raise_test_panic').then(() => 1)`);
    const page = await app.popup('error');
    const report = await page.eval(`document.querySelector('#error-detail').value`);
    assert.match(report, /test panic/);
    assert.match(report, /lib\.rs/);
    page.close();
    await closePopups(app);
  } },

  // ───────────────────────── print
  { group: 'Print', name: 'print preview (Ctrl+P, own window): a sheet per frame, orientation, PDF of what would print, direct print', async run(app) {
    await freshSample(app);
    await app.main.eval(`document.activeElement?.blur?.(); 1`);
    await app.main.key('p', 2);
    const page = await app.popup('print');
    await sleep(600);
    const sheets = () => page.eval('window.__myappdesignerPopup.printLayout().count');
    const all = await sheets();
    assert.ok(all >= 1, `sheets: ${all}`);
    assert.ok(await page.eval(`Boolean(document.querySelector('#print-preview svg, #print-preview img'))`), 'the preview shows the design');
    const orientation = await page.eval(`document.querySelector('[data-print-segment="orientation"].active').dataset.value`);
    await page.click(`[data-print-segment="orientation"][data-value="${orientation === 'portrait' ? 'landscape' : 'portrait'}"]`);
    await sleep(200);
    assert.equal(await page.eval(`document.querySelector('[data-print-segment="orientation"].active').dataset.value`), orientation === 'portrait' ? 'landscape' : 'portrait');
    await page.click(`[data-print-segment="orientation"][data-value="${orientation}"]`);
    await sleep(200);
    const pdf = path.join(os.tmpdir(), `myappdesigner-print-test-${process.pid}.pdf`);
    const paper = await page.eval('window.__myappdesignerPopup.printLayout().paper');
    const count = await sheets();
    await page.eval(`window.__TAURI_INTERNALS__.invoke('print_pages_to_pdf', { job: { printer: '', copies: 1, widthMm: ${paper.width}, heightMm: ${paper.height} }, path: ${JSON.stringify(pdf)} }).then(() => 1)`, 60000);
    const bytes = fs.readFileSync(pdf);
    fs.rmSync(pdf);
    assert.equal(bytes.subarray(0, 4).toString(), '%PDF');
    const pages = (bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    assert.equal(pages, count, `one PDF page per sheet (${pages}/${count})`);
    await page.eval(`window.__myappdesignerPrintHook = (layout, job) => { window.__printed = layout.count; window.__job = job; }; 1`);
    await page.click('[data-action="print"]');
    await sleep(300);
    assert.ok(await page.eval('window.__printed') >= 1, 'printed');
    page.close();
    await closePopups(app);
  } },

  // ───────────────────────── the user's palettes
  { group: 'Insert', name: 'my palettes: the palette window starts from the selection\'s colours, saves a named palette; it shows in the insert panel, inserts as swatches and is in the colour picker', async run(app) {
    await freshSample(app);
    await W(app, `(() => { a.updateSettings({ customPalettes: [], leftTab: 'insert', confirmDelete: false }); const f = view().resolved.find((n) => n.type === 'FRAME'); a.select([f._ref]); return 1; })()`);
    await sleep(300);
    const shots = process.env.MYAPPDESIGNER_SHOTS;
    await app.main.waitFor(`Boolean(document.querySelector('[data-insert-group="myPalettes"] [data-act="newPalette"]'))`, { message: 'My palettes shows its New palette button' });
    await app.main.eval(`(document.querySelector('[data-act="newPalette"]').click(), 1)`);
    const page = await app.popup('palette');
    await expectPopupWindow(app, page, 'palette');
    const start = await page.eval(`document.querySelectorAll('.palette-color').length`);
    assert.ok(start >= 2, `the selection's colours to start from (${start})`);
    await page.click('[data-draft="name"]');
    await page.eval(`(document.querySelector('[data-draft="name"]').select(), 1)`);
    await page.type('Travel colours');
    assert.equal(await page.eval(`document.querySelector('[data-draft="name"]').value`), 'Travel colours');
    await page.click('[data-action="palette-add"]');
    await sleep(150);
    assert.equal(await page.eval(`document.querySelectorAll('.palette-color').length`), start + 1, 'a colour added');
    assert.deepEqual(await page.eval(POPUP_SCROLL_CHECK), [], 'nothing scrolls in the palette window');
    if (shots) await page.screenshot(path.join(shots, 'palette-window.png'));
    await page.click('[data-action="palette-save"]');
    page.close();
    const saved = await app.main.waitFor(`(() => { const list = window.__myappdesigner.state.settings.customPalettes ?? []; return list.length ? list : null; })()`, { message: 'the palette is saved in the settings' });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, 'Travel colours');
    assert.equal(saved[0].colors.length, start + 1);
    assert.ok(saved[0].colors.every((c) => /^#[0-9A-F]{6}$/.test(c)), saved[0].colors.join(' '));
    // The insert panel's tile, and what it inserts: a row of swatches named after the palette.
    const tile = `[data-insert-group="myPalettes"] .dz-asset[data-arg="mypalette:${saved[0].id}"]`;
    await app.main.waitFor(`Boolean(document.querySelector('${tile}'))`, { message: 'the palette tile' });
    if (shots) { await app.main.eval(`(document.querySelector('${tile}').scrollIntoView({ block: 'center' }), 1)`); await sleep(200); await app.main.screenshot(path.join(shots, 'palette-panel.png')); }
    await app.main.eval(`(document.querySelector('${tile}').click(), 1)`);
    const inserted = await app.main.waitFor(`(() => { const s = window.__myappdesigner.state; const n = s.selection.length === 1 ? s.view.index.get(s.selection[0]) : null; return n?.name?.startsWith('Travel colours') ? n.children.length : 0; })()`, { message: 'the palette is inserted' });
    assert.equal(inserted, start + 1, 'one swatch per colour');
    // The colour picker lists the palette under "My palettes".
    await W(app, `(() => { const f = view().resolved.find((n) => n.type === 'FRAME' && !n.name.startsWith('Travel colours') && (n.fills ?? []).length); a.select([f._ref]); return 1; })()`);
    await sleep(300);
    await app.main.eval(`(document.querySelector('[data-act="editPaint"]').click(), 1)`);
    const target = await waitTarget(app.port, (item) => item.title === 'popup-color', 10000);
    const picker = await new Page(target).open();
    const swatches = await picker.waitFor(`document.querySelectorAll('.paint-palette .swatch').length`, { message: 'the colour picker shows My palettes' });
    assert.equal(swatches, start + 1);
    if (shots) await picker.screenshot(path.join(shots, 'palette-picker.png'));
    await picker.eval(`(document.querySelector('[data-action="close"]').click(), 1)`).catch(() => {});
    picker.close();
    await closePopups(app);
    await W(app, `(a.updateSettings({ customPalettes: [], confirmDelete: true }), 1)`);
    await noErrorPopup(app, 'palettes');
  } },

  // ───────────────────────── help
  { group: 'Help', name: "user's guide: its own window (title, h1, chapters, English, one window on a second press)", async run(app) {
    await closeDocWindows(app);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(300);
    await clickOn(app.main, '.start-hero [data-start="guide"]');
    const page = await docWindow(app, 'guide');
    const win = await docOsWindow(app, '사용 설명서');
    assert.equal(win.owner, 0, 'a window of its own');
    assert.ok(win.style & WS_THICKFRAME && win.style & WS_MAXIMIZEBOX && win.style & WS_CAPTION, 'resizable, maximizable, with a title bar');
    assert.match(await frameEval(page, `document.querySelector('h1').textContent`), /MyAppDesigner 사용 설명서/);
    const chapters = await page.eval(`[...document.querySelectorAll('[data-viewer-chapter] option')].slice(1).map((o) => o.textContent.trim())`);
    assert.ok(chapters.length >= 15, `${chapters.length} chapters`);
    await clickOn(page, '[data-viewer="lang"][data-value="en"]');
    await page.waitFor(`/User's Guide/i.test(document.querySelector('.viewer-frame').contentDocument?.querySelector('h1')?.textContent ?? '')`, { timeout: 15000, message: 'the English guide' });
    await clickOn(app.main, '.start-hero [data-start="guide"]');
    await sleep(800);
    assert.equal((await app.windowInfo()).filter((w) => w.visible && w.title === win.title).length, 1, 'one guide window');
    page.close();
    await closeDocWindows(app);
    await noErrorPopup(app, 'guide window');
  } },
  { group: 'Help', name: "printing the user's guide: the program's print window, owned by the guide window (the main window stays behind); sheets with the text, a PDF page per sheet", async run(app) {
    await closeDocWindows(app);
    await W(app, `(a.openDocWindow('guide'), 1)`);
    const page = await docWindow(app, 'guide');
    await clickOn(page, '[data-viewer="print"]');
    const print = await app.popup('docprint', 20000);
    await print.waitFor('window.__myappdesignerPopup.printLayout().count > 5', { timeout: 20000, message: 'the guide laid out on sheets' });
    const printTitle = await W(app, `w.t('print.title')`);
    const guideTitle = `MyAppDesigner — ${await W(app, `w.t('action.userGuide')`)}`;
    assert.equal(await print.eval(`document.querySelector('.popup-head h2').textContent.trim()`), printTitle, 'the title of the print window');
    const sheet = await print.eval(`(() => { const f = document.querySelector('#print-preview foreignObject'); return { text: f?.textContent.trim().length ?? 0, h1: Boolean(f?.querySelector('h1')) }; })()`);
    assert.ok(sheet.text > 200 && sheet.h1, `the first sheet holds the guide's text ${JSON.stringify(sheet)}`);
    let windows = [];
    let popup;
    for (let i = 0; i < 20 && !popup; i++) {
      if (i) await sleep(150);
      windows = await app.windowInfo();
      popup = windows.find((w) => w.visible && w.title === `${printTitle} — ${TITLE}`);
    }
    const guide = windows.find((w) => w.visible && w.title === guideTitle);
    const main = windows.find((w) => w.owner === 0 && w.title === TITLE);
    assert.ok(popup && guide && main, `windows: ${windows.filter((w) => w.visible).map((w) => w.title).join(' · ')}`);
    assert.equal(popup.owner, guide.handle, 'owned by the guide window, not the main window');
    assert.equal(main.foreground, false, 'the main window did not come to the front');
    const pdf = path.join(os.tmpdir(), `myappdesigner-docprint-test-${process.pid}.pdf`);
    const layout = await print.eval('(() => { const l = window.__myappdesignerPopup.printLayout(); return { count: l.count, paper: l.paper }; })()');
    await print.eval(`window.__TAURI_INTERNALS__.invoke('print_pages_to_pdf', { job: { printer: '', copies: 1, widthMm: ${layout.paper.width}, heightMm: ${layout.paper.height} }, path: ${JSON.stringify(pdf)} }).then(() => 1)`, 60000);
    const bytes = fs.readFileSync(pdf);
    fs.rmSync(pdf);
    const pages = (bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    assert.equal(pages, layout.count, `one PDF page per sheet (${pages}/${layout.count})`);
    print.close();
    page.close();
    await closeDocWindows(app);
    await noErrorPopup(app, 'document print');
  } },
  { group: 'Help', name: 'tutorial document: its own window with a picture per step', async run(app) {
    await closeDocWindows(app);
    await W(app, `(a.openDocWindow('tutorial'), 1)`);
    const page = await docWindow(app, 'tutorial');
    await docOsWindow(app, '튜토리얼 문서').catch(async () => docOsWindow(app, (await W(app, `w.t('action.tutorialDoc')`))));
    // Pictures load as they scroll into view: each step names its picture, and the first one is drawn.
    const pictures = await frameEval(page, `new Set([...document.querySelectorAll('img')].map((i) => i.getAttribute('src') ?? '').filter((src) => src.includes('images/') && /[0-9][0-9]-[a-zA-Z]+[.]jpg$/.test(src))).size`);
    assert.ok(await frameEval(page, `(() => { const i = document.querySelector('img'); return Boolean(i && i.complete && i.naturalWidth > 100); })()`), 'the first picture is drawn');
    const steps = await W(app, 'w.tutorialSteps()');
    assert.ok(pictures >= steps, `${pictures} pictures for ${steps} steps`);
    page.close();
    await closeDocWindows(app);
  } },
  { group: 'Help', name: 'tutorial: start, next, Esc ends and restores everything (its own tab closes)', async run(app) {
    await freshSample(app);
    const docs = await W(app, 's.docs.length');
    await W(app, '(a.startTutorial(), 1)');
    await app.main.waitFor(`window.__myappdesigner.tutorial().state().active && !window.__myappdesigner.tutorial().state().busy`, { timeout: 30000 });
    await app.main.waitFor(`Boolean(document.querySelector('.tour-card'))`, { timeout: 15000 });
    for (let i = 0; i < 6; i++) {
      await app.main.click('[data-tour="next"]');
      await app.main.waitFor(`window.__myappdesigner.tutorial().state().index === ${i + 1} && !window.__myappdesigner.tutorial().state().busy`, { timeout: 30000 });
    }
    await app.main.key('Escape');
    await sleep(1000);
    assert.equal(await W(app, 'Boolean(w.tutorial().state().active)'), false, 'ended');
    assert.equal(await W(app, 's.docs.length'), docs, 'its tab closed');
    assert.equal(await W(app, 'w.popups.inline'), false, 'popups are OS windows again');
    await noErrorPopup(app, 'tutorial');
  } },

  // ───────────────────────── settings across starts
  { group: 'Settings', name: 'settings are read again at the next start', async run(app) {
    await closeAll(app);
    await W(app, `a.updateSettings({ theme: 'dracula', language: 'en', showRightPanel: false, nudge: 2 })`);
    await sleep(300);
    await app.quit();
    await app.launch();
    await afterStart(app);
    const s = await W(app, `({ theme: s.settings.theme, language: s.settings.language, right: s.settings.showRightPanel, nudge: s.settings.nudge })`);
    assert.deepEqual(s, { theme: 'dracula', language: 'en', right: false, nudge: 2 });
    assert.match(await app.main.eval(`document.querySelector('[data-menu="file"]').textContent`), /File/);
    await sleep(1500);
    assert.equal(await app.hasPopup('welcome'), false, 'the welcome popup only comes once');
    await W(app, `a.updateSettings({ theme: 'light', language: 'ko', showRightPanel: true, nudge: 1 })`);
  } },
  { group: 'Help', name: 'closing the main window closes the document windows and ends the program', async run(app) {
    await closeDocWindows(app);
    await W(app, `(a.openDocWindow('guide'), 1)`);
    await docWindow(app, 'guide');
    await app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label: 'main' }).catch(() => 1); 1`).catch(() => {});
    await Promise.race([app.exited, sleep(10000)]);
    const exited = app.process.exitCode != null;
    await app.restart();
    await afterStart(app);
    assert.ok(exited, 'the app ended with its main window');
  } },
];
