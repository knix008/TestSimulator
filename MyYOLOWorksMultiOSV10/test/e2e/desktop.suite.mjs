// Desktop end-to-end cases against the real MyYOLOWorks app (see harness.mjs).
// Each case gets the started App and throws on failure. Cases run in order and
// share the app; each leaves it in a usable state. Popups are their own OS
// windows here (app.popup(kind)); files go to os.tmpdir() folders only.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Page, sleep, waitTarget } from './cdp.mjs';
import { exe as appExe, root } from './harness.mjs';
import { ALIGN_CHECK } from './align-check.mjs';
import { CLIP_CHECK } from './clip-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];
const TITLE = `MyYOLOWorks v${VERSION}`;
const WS_THICKFRAME = 0x40000;
// Lists that page or scroll on purpose (result lists, the code preview, the code options column).
const POPUP_SCROLL_CHECK = `(() => [...document.querySelectorAll('*')].filter((e) => {
  const style = getComputedStyle(e);
  return ['auto', 'scroll'].includes(style.overflowY) && e.scrollHeight > e.clientHeight + 1 && !['SELECT', 'TEXTAREA', 'PRE'].includes(e.tagName) && !e.classList.contains('result-list') && !e.classList.contains('codegen-options');
}).map((e) => e.className || e.tagName))()`;
const MENUS = ['file', 'edit', 'model', 'view', 'format', 'arrange', 'tools', 'help'];

// windowsHide: a console window would take the focus away (and close an open menu).
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }).toString().trim();
const getClipboard = () => ps('[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw');

const W = (app, expression) => app.main.eval(`(() => { const w = window.__myyoloworks; const a = w.actions; const api = w.api; const M = w.domain.M; return ${expression}; })()`);
const resize = (app, width, height) => app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${width}, height: ${height} } } }).then(() => 1)`);
const mainWindow = async (app) => (await app.windowInfo()).find((w) => w.owner === 0 && w.visible && w.title === TITLE);
const closeAllDocs = `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); return 1; })()`;
const now = (app) => app.main.eval('Date.now()');

async function closePopups(app) {
  await app.main.eval(`window.__myyoloworks.popups.closeAll().then(() => 1)`).catch(() => {});
  await sleep(200);
}

/** Waits out the 3D screen change (start page ↔ project): while it plays, the live screen is transformed and client points are off. */
const screenSettled = (app) => app.main.waitFor(`!window.__myyoloworks.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000, message: 'the screen change ends' }).catch(() => {});

/** The built-in sample project (eleven diagrams), class diagram open, at 100 %. */
async function freshSample(app) {
  await closePopups(app);
  await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.openSampleBuiltin(); a.setCanvasZoom(100); a.select([]); /* every case starts with the toolbox in view */ if (!w.state.settings.showLeftPanel || w.state.settings.leftPanelView !== 'toolbox') a.updateSettings({ showLeftPanel: true, leftPanelView: 'toolbox' }); return 1; })()`);
  await sleep(500);
  await screenSettled(app);
}

/** A new project from a template (blank: an empty class diagram) at 100 %. */
async function freshProject(app, template = 'blank') {
  await closePopups(app);
  await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.newProject(${JSON.stringify(template)}); a.setCanvasZoom(100); /* every case starts with the toolbox in view */ if (!w.state.settings.showLeftPanel || w.state.settings.leftPanelView !== 'toolbox') a.updateSettings({ showLeftPanel: true, leftPanelView: 'toolbox' }); return 1; })()`);
  await sleep(400);
  await screenSettled(app);
}

/** The view of the element named `name` on the current diagram: { id, model, x, y, box } (client point near the top of its box). */
const viewAt = (app, name, fx = 0.5, dy = 12) => W(app, `(() => {
  const tab = a.activeDoc(); const v = api.view;
  const el = [...tab.index.byId.values()].find((e) => e.name === ${JSON.stringify(name)} && !/View$/.test(e._type));
  const view = api.diagram().ownedViews.find((x) => x.model?.$ref === el?._id);
  if (!view) return null;
  v.reveal(view._id);
  const b = v.boxOf(view._id); const r = v.stage.getBoundingClientRect(); const p = v.toStage({ x: b.x + b.w * ${fx}, y: b.y + ${dy} });
  return { id: view._id, model: el._id, x: r.left + p.x, y: r.top + p.y, box: b };
})()`);
/** A client point inside the visible canvas (fractions of the scroll area). */
/** A client point on the canvas with no view and no minimap under it. */
const emptyCanvasPoint = (app) => app.main.eval(`(() => { const r = window.__myyoloworks.api.view.scroll.getBoundingClientRect(); for (let fy = 0.95; fy > 0.1; fy -= 0.05) for (let fx = 0.1; fx < 0.9; fx += 0.05) { const x = r.left + r.width * fx; const y = r.top + r.height * fy; const e = document.elementFromPoint(x, y); if (e?.closest('.canvas-scroll') && !e.closest('[data-view], .minimap, .quick-bar, .canvas-overlay [data-resize]')) return { x, y }; } return null; })()`);
const canvasPoint = (app, fx, fy) => app.main.eval(`(() => { const r = window.__myyoloworks.api.view.scroll.getBoundingClientRect(); return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} }; })()`);
const elementNamed = (app, name) => W(app, `(() => { const e = [...a.activeDoc().index.byId.values()].find((x) => x.name === ${JSON.stringify(name)} && !/View$/.test(x._type)); return e ? JSON.parse(JSON.stringify(e)) : null; })()`);
const countOf = (app, type) => W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === ${JSON.stringify(type)}).length`);
const noErrorPopup = async (app, where) => assert.equal(await app.hasPopup('error'), false, `${where}: no error popup`);
const treeRow = (app, name) => app.main.eval(`(() => { const r = [...document.querySelectorAll('#explorer .tree-row')].find((x) => x.querySelector('.tree-name')?.textContent === ${JSON.stringify(name)})?.getBoundingClientRect(); return r ? { x: r.left + 60, y: r.top + r.height / 2 } : null; })()`);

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
      await page.waitFor(`(window.__myyoloworksPopup?.state.params.at ?? 0) >= ${since} && Boolean(document.querySelector('.popup-menu .menu-item'))`, { timeout: Math.max(1000, end - Date.now()) });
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

/** OS window checks for a popup: its own window titled "<title> — MyYOLOWorks vX", owned by the main window, fixed size, no scroll bars, icon + title. */
async function expectPopupWindow(app, page, kind, { resizable = false } = {}) {
  assert.equal(await page.eval('document.title'), `popup-${kind}`);
  const head = await page.eval(`(() => { if (${kind === 'menu'}) { const m = document.querySelector('.popup-menu'); return m ? { icon: true, text: m.getAttribute('aria-label') || '', drag: true } : null; } const h = document.querySelector('.popup-head h2'); return h ? { icon: Boolean(h.querySelector('svg')), text: h.textContent.trim(), drag: Boolean(document.querySelector('[data-window-drag]')) } : null; })()`);
  assert.ok(head?.icon && head.text, `${kind}: header has an icon and a title (${JSON.stringify(head)})`);
  assert.ok(head.drag, `${kind}: can be moved by its title bar`);
  // Measured mid-show the popup is still scaled/folded and can report scroll bars: wait for its show effect to end.
  await page.waitFor(`!window.__myyoloworksPopup?.showing?.()`, { timeout: 3000 }).catch(() => {});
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
    // Say what there is: every window of the app with its title, visibility, owner and place.
    const all = (await app.windowInfo()).filter((w) => w.owner !== 0 || w.title).map((w) => `${JSON.stringify(w.title)} ${w.visible ? 'visible' : 'hidden'} owner=${w.owner} at ${w.left},${w.top} ${w.right - w.left}x${w.bottom - w.top}`);
    assert.fail(`${kind}: its own OS window "${head.text} — ${TITLE}" — windows: ${all.join(' · ')}`);
  }
  assert.equal(popup.owner, main.handle, `${kind}: owned by the main window (closes with it)`);
  if (!resizable) assert.equal(popup.style & WS_THICKFRAME, 0, `${kind}: fixed size`);
  return { main, popup };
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
  assert.ok(info.head, `${where}: the menu has a title`);
  return { head: info.head, ids: info.ids.join(',') };
}

/** After a restart: a welcome popup (only if the first-run flag did not reach the disk) is dismissed. */
async function afterStart(app) {
  await app.popup('welcome', 2500).then((p) => p.close()).catch(() => {});
  await closePopups(app);
}

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `myuml-${name}-`));
}

async function waitFile(file, tries = 40) {
  for (let i = 0; i < tries && !fs.existsSync(file); i++) await sleep(150);
  await sleep(100);
  assert.ok(fs.existsSync(file), `${path.basename(file)} written`);
  return fs.readFileSync(file);
}

/** The text of a project file made from a template (for files written to the temp folder). */
const templateText = (app, template) => W(app, `(() => { const doc = a.newProject(${JSON.stringify(template)}); const text = doc.text(); a.closeDoc(doc, { force: true }); return text; })()`);

/**
 * A real click on the element `selector` of `page`: it is scrolled into view first (as a user scrolls a list
 * or a tab row), and the click fails when something else covers its centre.
 */
async function clickOn(page, selector, options = {}) {
  const p = await page.eval(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) return null;
    e.scrollIntoView({ block: ${JSON.stringify(options.block ?? 'nearest')}, inline: 'nearest', behavior: 'instant' });
    const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, ok: Boolean(hit && (hit === e || e.contains(hit))), hit: hit?.outerHTML.slice(0, 100) ?? null };
  })()`);
  if (!p) throw new Error(`${selector}: missing`);
  if (!p.ok) throw new Error(`${selector}: covered by ${p.hit}`);
  await page.realClick(p.x, p.y, options);
  return p;
}

/** OS mouse input (SetCursorPos + mouse_event) for what only the real mouse does: the window's drag area and edges. */
const OS_INPUT = `if (-not ('MI' -as [type])) { Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class MI{[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(P p);[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint f);[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern void keybd_event(byte k,byte s,uint f,UIntPtr e);[DllImport("user32.dll")]public static extern bool ClientToScreen(IntPtr h,ref P p);public struct P{public int X,Y;}}' }`;
/**
 * Runs OS mouse actions on the main window: { at: client CSS point } moves the cursor (in steps from the last
 * point when `steps` is given), { down } / { up } press and release the left button, { wait: ms } pauses.
 */
async function osMouse(app, actions) {
  const main = await mainWindow(app);
  const dpr = await app.main.eval('devicePixelRatio');
  // Brings the main window to the front first (other programs on the desktop can hold the foreground).
  let script = `${OS_INPUT};$h=[IntPtr]${main.handle};for($k=0;$k -lt 5 -and [MI]::GetForegroundWindow() -ne $h;$k++){[MI]::keybd_event(0x12,0,0,[UIntPtr]::Zero);[MI]::keybd_event(0x12,0,2,[UIntPtr]::Zero);[void][MI]::SetForegroundWindow($h);Start-Sleep -Milliseconds 120};$o=New-Object MI+P;$o.X=0;$o.Y=0;[void][MI]::ClientToScreen($h,[ref]$o)`;
  let last = null;
  for (const a of actions) {
    if (a.at) {
      const steps = a.steps && last ? a.steps : 1;
      for (let i = 1; i <= steps; i++) {
        const x = last && steps > 1 ? last.x + ((a.at.x - last.x) * i) / steps : a.at.x;
        const y = last && steps > 1 ? last.y + ((a.at.y - last.y) * i) / steps : a.at.y;
        // Screen points from where the page was when the gesture began (the window may move or grow meanwhile).
        script += `;$p=New-Object MI+P;$p.X=$o.X+${Math.round(x * dpr)};$p.Y=$o.Y+${Math.round(y * dpr)};[void][MI]::SetCursorPos($p.X,$p.Y);Start-Sleep -Milliseconds ${steps > 1 ? 25 : 120}`;
      }
      last = a.at;
    }
    if (a.probe) script += ';"under=$([int64][MI]::GetAncestor([MI]::WindowFromPoint($p),2)) fg=$([int64][MI]::GetForegroundWindow()) main=$([int64]$h)"';
    if (a.down) script += ';[MI]::mouse_event(2,0,0,0,[UIntPtr]::Zero)';
    if (a.up) script += ';[MI]::mouse_event(4,0,0,0,[UIntPtr]::Zero)';
    if (a.wait) script += `;Start-Sleep -Milliseconds ${a.wait}`;
  }
  const out = await app.shell(script);
  await sleep(300);
  return out;
}
// ───────────────────────── document windows (user's guide, tutorial document, tutorial video)

const WS_MAXIMIZEBOX = 0x10000;
const WS_CAPTION = 0xc00000;
const DOC_LABELS = ['doc-guide', 'doc-tutorial', 'doc-video'];

/** Closes every document window (no questions). */
async function closeDocWindows(app) {
  await app.main.eval(`Promise.all(${JSON.stringify(DOC_LABELS)}.map((label) => window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label }).catch(() => 1))).then(() => 1)`).catch(() => {});
  await sleep(400);
}

/** The page of the document window of `kind` once it is drawn (a document: its chapters listed) and `ready` holds. */
async function docWindow(app, kind, ready = 'true', timeout = 20000) {
  const end = Date.now() + timeout;
  const drawn = kind === 'video' ? 'true' : `document.querySelectorAll('[data-viewer-chapter] option').length > 5 && Boolean(document.querySelector('.viewer-frame')?.contentDocument?.querySelector('h1'))`;
  let last;
  while (Date.now() < end) {
    const target = await waitTarget(app.port, (item) => item.title === `doc-${kind}`, Math.max(1000, end - Date.now()));
    const page = await new Page(target).open().catch((error) => { last = error; return null; });
    if (!page) { await sleep(200); continue; }
    try {
      await page.waitFor(`Boolean(window.__myyoloworksViewer) && ${drawn} && (${ready})`, { timeout: Math.max(1000, end - Date.now()), message: `doc-${kind} is drawn` });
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

/** The visible OS window "MyYOLOWorks — <name>". */
async function docOsWindow(app, name) {
  const title = `MyYOLOWorks — ${name}`;
  let found;
  for (let i = 0; i < 30 && !found; i++) {
    if (i) await sleep(200);
    found = (await app.windowInfo()).find((w) => w.visible && w.title === title);
  }
  assert.ok(found, `the OS window "${title}" (${JSON.stringify((await app.windowInfo()).filter((w) => w.visible).map((w) => w.title))})`);
  return found;
}

/** Evaluates inside the document shown in a document window (window and document are the page's). */
const frameEval = (page, expression) => page.eval(`(() => { const f = document.querySelector('.viewer-frame'); return ((window, document) => (${expression}))(f.contentWindow, f.contentDocument); })()`);

/** Closes a window with the close button of its system title bar (real mouse) and waits until it is gone. */
async function closeWithTitleBar(app, page, title) {
  const dpr = await page.eval('devicePixelRatio');
  let gone = false;
  const probes = [];
  for (let attempt = 0; attempt < 3 && !gone; attempt++) {
    const win = (await app.windowInfo()).find((w) => w.visible && w.title === title);
    if (!win) { gone = true; break; }
    // The window rectangle includes the invisible resize border (about 7 px at the sides): the close button
    // is the 46 px at the right end of the 30 px title bar.
    const x = win.right - Math.round(30 * dpr);
    const y = win.top + Math.round(14 * dpr);
    probes.push(await app.shell(`${OS_INPUT};$h=[IntPtr]${win.handle};for($k=0;$k -lt 5 -and [MI]::GetForegroundWindow() -ne $h;$k++){[MI]::keybd_event(0x12,0,0,[UIntPtr]::Zero);[MI]::keybd_event(0x12,0,2,[UIntPtr]::Zero);[void][MI]::SetForegroundWindow($h);Start-Sleep -Milliseconds 120};$p=New-Object MI+P;$p.X=${x - 20};$p.Y=${y};[void][MI]::SetCursorPos($p.X,$p.Y);Start-Sleep -Milliseconds 120;$p.X=${x};[void][MI]::SetCursorPos($p.X,$p.Y);Start-Sleep -Milliseconds 250;"under=$([int64][MI]::GetAncestor([MI]::WindowFromPoint($p),2)) win=${win.handle}";[MI]::mouse_event(2,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 60;[MI]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`));
    for (let i = 0; i < 20 && !gone; i++) {
      await sleep(150);
      gone = !(await app.windowInfo()).some((w) => w.visible && w.title === title);
    }
  }
  page.close();
  assert.ok(gone, `"${title}" closed with its title bar's close button (${probes.join(' ')})`);
  await sleep(300);
}

const osDoubleClick = (app, at) => osMouse(app, [{ at: { x: at.x - 20, y: at.y } }, { at, steps: 3 }, { wait: 200 }, { probe: true }, { down: true }, { wait: 30 }, { up: true }, { wait: 90 }, { down: true }, { wait: 30 }, { up: true }]);
const setWindow = (app, x, y, width, height) => app.main.eval(`Promise.all([window.__TAURI_INTERNALS__.invoke('plugin:window|unmaximize', { label: 'main' }).catch(() => 1)]).then(() => window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${width}, height: ${height} } } })).then(() => window.__TAURI_INTERNALS__.invoke('plugin:window|set_position', { label: 'main', value: { Logical: { x: ${x}, y: ${y} } } })).then(() => 1)`);
/** A client point in the empty part of the menu bar (the drag area). */
const dragArea = (app) => app.main.eval(`(() => { const r = document.querySelector('#menubar .menubar-drag').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; })()`);

/** Picks an example in the text import's example dropdown (fills the text box). */
const pickSample = (page, kind) => page.eval(`(() => { const s = document.querySelector('select[data-text-sample]'); s.focus(); s.value = ${JSON.stringify(kind)}; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);

/** Opens a menubar menu and runs its items (submenu ids first, then the item) with real clicks. */
async function runMenu(app, menu, ...ids) {
  // A menu closes when it loses the focus: if one did not show (or closed early), the whole path is opened again.
  for (let attempt = 0; ; attempt++) {
    try {
      const since = await now(app);
      await clickOn(app.main, `[data-menu="${menu}"]`);
      const page = await menuWindow(app, since, 6000);
      try {
        for (const id of ids) {
          // A group row opens its items beside it in the same menu (on hover or a click); the leaf gets the real click.
          if (id.startsWith('submenu:')) {
            await page.click(`[data-id="${id}"]`);
            await page.waitFor(`Boolean(document.querySelector('.popup-menu[data-level="1"] .menu-item'))`, { timeout: 3000 });
            await sleep(150);
          } else await clickOn(page, `[data-id="${id}"]`);
        }
      } finally {
        page.close();
      }
      await sleep(300);
      return;
    } catch (error) {
      if (attempt >= 2) throw error;
      await closePopups(app);
      await sleep(400);
    }
  }
}

/** Adds a diagram with + of the tab bar and the new-diagram popup (real clicks): its group, its card, then Create. */
/** Waits until a popup's OS window is gone (its hide effect has played), so a real click can't land on it. */
async function popupGone(app, kind) {
  for (let i = 0; i < 25 && await app.hasPopup(kind); i++) await sleep(200);
}

async function addDiagramWithPicker(app, type, { name = '', from = '#tabs .tab-add' } = {}) {
  await popupGone(app, 'diagram');
  const group = await app.main.eval(`import('/src/domain/toolbox.js').then((m) => m.diagramTabOf(${JSON.stringify(type)}))`);
  await clickOn(app.main, from);
  const page = await app.popup('diagram');
  try {
    await page.waitFor(`Boolean(document.querySelector('.dg-card'))`, { timeout: 5000 });
    await clickOn(page, `[data-action="picker-group"][data-value="${group}"]`);
    // The group's cards are drawn after the click: wait for the card instead of a fixed pause.
    await page.waitFor(`Boolean(document.querySelector('[data-action="picker-type"][data-value="${type}"]'))`, { timeout: 3000 }).catch(() => {});
    await clickOn(page, `[data-action="picker-type"][data-value="${type}"]`);
    if (name) { await clickOn(page, '[data-draft="name"]'); await page.type(name); }
    await clickOn(page, '[data-action="picker-create"]');
  } finally {
    page.close();
  }
  await app.main.waitFor(`window.__myyoloworks.api.diagram()?._type === ${JSON.stringify(type)}`, { timeout: 5000, message: `${type} is added from the new-diagram popup` });
  await sleep(250);
}

/** Opens a diagram type like a user: its tab in the tab bar when the project has one, else + and the new-diagram popup. */
async function openTypeByTabs(app, type) {
  const id = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === ${JSON.stringify(type)})[0]?._id ?? null`);
  if (!id) return addDiagramWithPicker(app, type);
  await clickOn(app.main, `#tabs [data-diagram-tab="${id}"]`);
  await app.main.waitFor(`window.__myyoloworks.api.diagram()?._id === ${JSON.stringify(id)}`, { timeout: 5000, message: `${type} opens from its tab` });
  await sleep(250);
  return undefined;
}

/** Node tools to draw per diagram type: [the tool drawn twice and connected, …tools drawn once]. Others: the first tools of the toolbox. */
const MAIN_TOOLS = {
  UMLSequenceDiagram: ['UMLLifeline', 'actorLifeline'],
  UMLCommunicationDiagram: ['UMLLifeline', 'actorLifeline'],
  UMLTimingDiagram: ['UMLTimingLifeline'],
  UMLInteractionOverviewDiagram: ['UMLInteractionUse', 'UMLInitialNode', 'UMLDecisionNode'],
  UMLStatechartDiagram: ['UMLState', 'pseudo:initial', 'UMLFinalState'],
  UMLActivityDiagram: ['UMLAction', 'UMLInitialNode', 'UMLActivityFinalNode'],
  BPMNDiagram: ['BPMNTask', 'BPMNStartEvent', 'BPMNExclusiveGateway'],
  SysMLInternalBlockDiagram: ['SysMLPart', 'UMLActor'],
  SysMLParametricDiagram: ['SysMLConstraintProperty', 'SysMLConstraintParameter'],
  NetworkDiagram: ['NWNode', 'NWNetwork'],
  GanttDiagram: ['GanttTask', 'GanttMilestone'],
  TimelineDiagram: ['TLEvent', 'TLPeriod'],
  UserStoryMapDiagram: ['USStory', 'USStep'],
  CustomerJourneyDiagram: ['CJEmotion', 'CJCard'],
};
/** Tools that only make sense inside another element (ports, pins, lanes …) are not drawn on the bare canvas. */
const INNER_TOOL = /Port$|Pin$|Lane$|Parameter$|Property$|TimeTick$|^UMLPart$|CollaborationUse$/;

/**
 * Draws on a diagram type like a user (real mouse and keyboard): opens it with the type tabs, draws the main
 * node tools (tool click + canvas click, naming each in the in-place editor), connects two nodes with the main
 * relationship tool by dragging, and renames one with a double click (quick edit). Checks the model and the views.
 */
async function drawDiagramType(app, type) {
  app.main.errors.length = 0;
  await openTypeByTabs(app, type);
  const plan = await W(app, `(() => {
    const groups = w.domain.toolboxFor(${JSON.stringify(type)}).filter(([id]) => id !== 'annotations' && id !== 'icons');
    const all = groups.flatMap((g) => g[3]);
    const wanted = ${JSON.stringify(MAIN_TOOLS[type] ?? null)};
    const first = groups[0][3].filter((t) => t.kind === 'node' && !${INNER_TOOL}.test(t.type) && !${INNER_TOOL}.test(t.id));
    const cloud = first.length && first.every((t) => t.type === 'CloudGroup');
    const pool = cloud ? all.filter((t) => t.kind === 'node' && t.type === 'CloudService') : first;
    const ids = wanted ?? [...new Map(pool.map((t) => [t.type, t.id])).values()].slice(0, 3);
    return { nodes: ids, edge: all.find((t) => t.kind === 'edge')?.id ?? null, row: ${JSON.stringify(['UMLSequenceDiagram'].includes(type))} };
  })()`);
  assert.ok(plan.nodes.length, `${type}: node tools`);
  const spots = plan.row ? [[0.08, 0.1], [0.42, 0.1], [0.74, 0.1]] : [[0.05, 0.08], [0.05, 0.52], [0.55, 0.08], [0.55, 0.52]];
  const order = [plan.nodes[0], plan.nodes[0], ...plan.nodes.slice(1)].slice(0, spots.length);
  const viewIds = () => W(app, `api.diagram().ownedViews.map((v) => v._id)`);
  const created = [];
  const place = async (i, tool) => {
    const before = new Set(await viewIds());
    for (let attempt = 0; attempt < 3 && (await W(app, 'w.state.tool?.id ?? null')) !== tool; attempt++) {
      await clickOn(app.main, `#left-panel .tool-item[data-tool="${tool}"]`, { block: 'center' });
      await app.main.waitFor(`window.__myyoloworks.state.tool?.id === ${JSON.stringify(tool)}`, { timeout: 1200 }).catch(() => {});
    }
    assert.equal(await W(app, 'w.state.tool?.id ?? null'), tool, `${type}: the ${tool} tool is picked ${JSON.stringify(await W(app, 'w.debug()'))}`);
    // The second node goes just below the first one (the canvas can be short: bottom panel, small window).
    const at = i === 1 && !plan.row ? await W(app, `(() => { const v = api.view; const b = v.boxOf(${JSON.stringify(created[0])}); const r = v.stage.getBoundingClientRect(); const p = v.toStage({ x: b.x, y: b.y + b.h }); return { x: r.left + p.x + 4, y: r.top + p.y + 50 }; })()`) : await canvasPoint(app, ...spots[i]);
    await app.main.realClick(at.x, at.y);
    const editing = await app.main.waitFor(`Boolean(document.querySelector('.text-editor'))`, { timeout: 700 }).then(() => true, () => false);
    if (editing) {
      await app.main.type(`N${i + 1}`);
      await app.main.key('Enter', 2);
    }
    await sleep(200);
    const added = (await viewIds()).filter((id) => !before.has(id));
    assert.ok(added.length >= 1, `${type}: ${tool} drew a view (click at ${Math.round(at.x)},${Math.round(at.y)})`);
    const node = await W(app, `(() => { const ids = ${JSON.stringify(added)}; const tool = w.domain.toolboxFor(${JSON.stringify(type)}).flatMap((g) => g[3]).find((t) => t.id === ${JSON.stringify(tool)}); const nodes = ids.filter((id) => { const v = M.findView(api.diagram(), id); return v && !M.isEdgeView(v); }); return nodes.find((id) => { const v = M.findView(api.diagram(), id); return v.model && a.activeDoc().index.get(v.model.$ref)?._type === tool?.type; }) ?? nodes[0] ?? ids[0]; })()`);
    created.push(node);
    if (editing) assert.ok(await W(app, `(() => { const v = M.findView(api.diagram(), ${JSON.stringify(node)}); const e = v?.model && a.activeDoc().index.get(v.model.$ref); return !e || JSON.stringify(e).includes('N${i + 1}'); })()`), `${type}: ${tool} took the typed name`);
  };
  // The two nodes to connect first (others drawn later can be laid out over them, e.g. Gantt milestones by date).
  for (const [i, tool] of order.slice(0, 2).entries()) await place(i, tool);
  assert.equal(await W(app, 'w.state.tool'), null, `${type}: back to the pointer`);
  const [first, second] = created;
  const pointOf = (id) => W(app, `(() => { const v = api.view; const b = v.boxOf(${JSON.stringify(id)}); const r = v.stage.getBoundingClientRect(); const p = v.toStage({ x: b.x + b.w / 2, y: b.y + (${plan.row} ? Math.min(b.h / 2, 140) : b.h / 2) }); return { x: r.left + p.x, y: r.top + p.y }; })()`);
  if (plan.edge && first !== second) {
    const edgesBefore = await W(app, `api.diagram().ownedViews.filter((v) => M.isEdgeView(v)).length`);
    await clickOn(app.main, `#left-panel .tool-item[data-tool="${plan.edge}"]`, { block: 'center' });
    assert.equal(await W(app, 'w.state.tool?.id ?? null'), plan.edge, `${type}: the ${plan.edge} tool is picked`);
    await app.main.drag(await pointOf(first), await pointOf(second), 14);
    await sleep(300);
    const edge = await W(app, `(() => { const e = api.diagram().ownedViews.filter((v) => M.isEdgeView(v)).at(-1); const m = e?.model && a.activeDoc().index.get(e.model.$ref); return e ? { count: api.diagram().ownedViews.filter((v) => M.isEdgeView(v)).length, ends: [e.tail?.$ref, e.head?.$ref], type: m?._type ?? e._type } : null; })()`);
    assert.ok(edge && edge.count === edgesBefore + 1, `${type}: dragging with ${plan.edge} adds a line ${JSON.stringify(edge)}`);
    assert.deepEqual([...edge.ends].sort(), [first, second].sort(), `${type}: between the two ${order[0]} views ${JSON.stringify({ edge, first, second })}`);
  }
  // Quick edit: a double click on the first node edits it in place.
  const mode = await W(app, `(() => { const m = api.editModeOf(M.findView(api.diagram(), ${JSON.stringify(first)})); return m ? m.kind : null; })()`);
  if (mode) {
    await app.main.key('Escape');
    // Near the top of the view (its name), which is on screen also for big frames.
    const nameAt = () => W(app, `(() => { const v = api.view; v.reveal(${JSON.stringify(first)}); const b = v.boxOf(${JSON.stringify(first)}); const r = v.stage.getBoundingClientRect(); const q = v.toStage({ x: b.x + Math.min(b.w / 2, 70), y: b.y + Math.min(b.h / 2, 14) }); return { x: r.left + q.x, y: r.top + q.y }; })()`);
    // reveal() may scroll: click only once the point stays put.
    let p = await nameAt();
    for (let i = 0; i < 10; i++) { await sleep(80); const q = await nameAt(); if (Math.abs(q.x - p.x) < 1 && Math.abs(q.y - p.y) < 1) break; p = q; }
    await app.main.realClick(p.x, p.y, { clickCount: 2 });
    await app.main.waitFor(`Boolean(document.querySelector('.text-editor'))`, { timeout: 3000, message: `${type}: a double click opens the in-place editor (${mode})` });
    await app.main.eval(`(() => { const e = document.querySelector('.text-editor'); const end = e.value.indexOf('\\n'); e.setSelectionRange(0, end < 0 ? e.value.length : end); return 1; })()`);
    await app.main.type('Edited');
    await app.main.key('Enter', 2);
    await sleep(250);
    assert.ok(await W(app, `(() => { const v = M.findView(api.diagram(), ${JSON.stringify(first)}); const e = v?.model ? a.activeDoc().index.get(v.model.$ref) : v; return JSON.stringify(e).includes('Edited'); })()`), `${type}: the double-click edit reached the model (${mode})`);
  }
  for (const [i, tool] of order.entries()) if (i >= 2) await place(i, tool);
  assert.ok(await app.main.eval(`document.querySelectorAll('.canvas-svg [data-view]').length >= ${created.length}`), `${type}: drawn on the canvas`);
  assert.deepEqual(app.main.errors, [], `${type}: no exceptions`);
  await noErrorPopup(app, type);
  return { type, nodes: order, edge: plan.edge, mode };
}

/** One case per group of diagram types: a blank project, then each type drawn with the real mouse. */
const drawCase = (name, types) => ({ group: 'Diagram kinds', name: `${name}: opened from its kind tab, drawn with the tools, connected by dragging, fixed by a double click (real mouse)`, async run(app) {
  await freshProject(app);
  await W(app, `(a.updateSettings({ showRulers: true, snapToGrid: true }), 1)`);
  for (const type of types) await drawDiagramType(app, type);
  assert.deepEqual(await W(app, `[...new Set(M.allDiagrams(a.activeDoc().project).map((d) => d._type))].filter((t) => ${JSON.stringify(types)}.includes(t)).sort()`), [...types].sort(), 'a diagram of every type');
} });

export const cases = [
  // ───────────────────────── first start
  { group: 'First start', name: 'tutorial invitation popup (own OS window): turn off "show at start", later, Help › Welcome opens it again (real clicks)', async run(app) {
    const page = await app.popup('welcome');
    await expectPopupWindow(app, page, 'welcome');
    const text = await page.eval(`document.querySelector('.popup').innerText`);
    assert.match(text, /튜토리얼|tutorial/i);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value)`), ['later', 'sample', 'tutorial']);
    assert.equal(await page.eval(`document.querySelector('[data-toggle="showWelcome"]')?.checked`), true, 'the box is on at first');
    await clickOn(page, '[data-toggle="showWelcome"]');
    await sleep(300);
    assert.equal(await page.eval(`document.querySelector('[data-toggle="showWelcome"]').checked`), false);
    await page.click('[data-value="later"]');
    page.close();
    await sleep(400);
    assert.equal(await W(app, 'w.state.settings.showWelcome'), false, 'no welcome at the next start');
    assert.equal(await W(app, 'w.state.settings.tutorialOffered'), true, 'offered once');
    assert.equal(await W(app, 'Boolean(w.tutorial()?.state().active)'), false, 'no tutorial started');
    // Not in the Help menu any more; Settings › Start page turns it back on. Opened again, the box is as it was left.
    await W(app, "(w.run('welcome'), 1)");
    const again = await app.popup('welcome');
    assert.equal(await again.eval(`document.querySelector('[data-toggle="showWelcome"]').checked`), false);
    await again.click('[data-value="later"]');
    again.close();
    await sleep(300);
  } },
  { group: 'First start', name: 'start page: all templates, recent files and folders, samples, tutorial and help, panels hidden', async run(app) {
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(300);
    const templates = await W(app, 'w.domain.TEMPLATES.length');
    const info = await app.main.eval(`({ shown: !document.querySelector('#start-page').hidden, templates: document.querySelectorAll('.template-tile').length, tutorial: Boolean(document.querySelector('.start-hero [data-start="tutorial"]')), banner: Boolean(document.querySelector('.start-banner')), recent: Boolean(document.querySelector('.start-card.recent')), samples: [...document.querySelectorAll('[data-start="sample"]')].map((b) => b.dataset.value), help: ['tutorial-doc', 'guide', 'tutorial-video'].every((x) => document.querySelector('.start-hero [data-start="' + x + '"]')), left: getComputedStyle(document.querySelector('#left-panel')).display, version: document.querySelector('.start-hero h1').textContent })`);
    assert.ok(info.shown, 'start page shown');
    assert.equal(templates, 25, 'MyYOLOWorks has 25 templates');
    assert.equal(info.templates, templates, 'a tile per template');
    assert.ok(info.tutorial && info.banner && info.recent && info.help, JSON.stringify(info));
    assert.equal(info.samples.length, 40, 'the 40 sample projects');
    assert.match(info.version, new RegExp(VERSION.replace(/\./g, '\\.')));
    assert.equal(info.left, 'none', 'the side panels are hidden on the start page');
  } },
  { group: 'First start', name: 'the start page background moves and changes with shuffle and the animation choice', async run(app) {
    await W(app, `(a.updateSettings({ backgroundKind: 'animated' }), a.showStartPage(true), 1)`);
    await screenSettled(app);
    await sleep(400);
    const frames = async () => app.main.eval(`(() => { const c = document.querySelector('.start-bg'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let y = 0; y < c.height; y += 7) for (let x = 0; x < c.width; x += 7) { const i = (y * c.width + x) * 4; h = (h * 31 + d[i] * 3 + d[i + 1] * 5 + d[i + 2]) >>> 0; } return h; })()`);
    const first = await frames();
    await sleep(900);
    assert.notEqual(await frames(), first, 'the background pixels change over time (animated)');
    const before = await W(app, 'w.state.settings.animation');
    await app.main.click('[data-start="shuffle"]');
    await sleep(300);
    assert.notEqual(await W(app, 'w.state.settings.animation'), before, 'shuffle picks another animation');
    await app.main.click('[data-start="animation"][data-value="flowchart"]');
    await sleep(200);
    assert.equal(await W(app, 'w.state.settings.animation'), 'flowchart');
    assert.ok(await app.main.eval(`document.querySelector('[data-start="animation"][data-value="flowchart"]').classList.contains('active')`), 'the chip shows the choice');
  } },
  { group: 'First start', name: 'a template tile makes a new project (sequence diagram)', async run(app) {
    await W(app, closeAllDocs);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(200);
    await app.main.click('[data-start="template"][data-value="sequence"]');
    await sleep(600);
    assert.equal(await W(app, 'w.state.docs.length'), 1);
    assert.equal(await W(app, 'api.diagram()._type'), 'UMLSequenceDiagram');
    assert.ok(await W(app, 'api.diagram().ownedViews.length >= 4'), 'the template has views');
    assert.equal(await app.main.eval(`document.querySelector('#start-page').hidden`), true, 'the start page is gone');
    assert.ok(await app.main.eval(`document.querySelectorAll('.canvas-svg [data-view]').length >= 4`), 'drawn on the canvas');
    await noErrorPopup(app, 'template');
  } },

  // ───────────────────────── window
  { group: 'Window', name: 'title bar: program name and version', async run(app) {
    assert.equal((await mainWindow(app))?.title, TITLE);
    assert.equal(await app.main.eval('document.title'), TITLE);
  } },
  { group: 'Window', name: 'menu bar: Home button after the program name, side panels right below the toolbar, tabs between the panels', async run(app) {
    await freshSample(app);
    const layout = await app.main.eval(`(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const kids = [...document.querySelector('#menubar').children];
      const first = kids.find((e) => e.matches('[data-home]'));
      return { homeFirst: kids[0].matches('.app-brand') && kids[1] === first, homeIcon: Boolean(first?.querySelector('svg')), homeTitle: first?.title,
        toolbarBottom: Math.round(r('#toolbar').bottom), leftTop: Math.round(r('#left-panel').top), rightTop: Math.round(r('#right-panel').top),
        tabsLeft: Math.round(r('#tabs').left), tabsRight: Math.round(r('#tabs').right), leftRight: Math.round(r('#left-panel').right), rightLeft: Math.round(r('#right-panel').left) };
    })()`);
    assert.ok(layout.homeFirst && layout.homeIcon && layout.homeTitle, JSON.stringify(layout));
    assert.ok(Math.abs(layout.leftTop - layout.toolbarBottom) <= 1 && Math.abs(layout.rightTop - layout.toolbarBottom) <= 1, `panels start right under the toolbar ${JSON.stringify(layout)}`);
    assert.ok(layout.tabsLeft >= layout.leftRight && layout.tabsRight <= layout.rightLeft, `tabs sit between the panels ${JSON.stringify(layout)}`);
    await app.main.click('#menubar [data-home]');
    await sleep(300);
    assert.equal(await app.main.eval(`!document.querySelector('#start-page').hidden`), true, 'Home shows the start page');
    assert.deepEqual(await app.main.eval(`[getComputedStyle(document.querySelector('#left-panel')).display, getComputedStyle(document.querySelector('#right-panel')).display, document.querySelector('#start-page').getBoundingClientRect().height > 300]`), ['none', 'none', true], 'with a project open the start page fills the window (no panels over it)');
    assert.ok(await app.main.eval(`document.querySelector('#menubar [data-home]').classList.contains('current')`));
    // A toggle: pressed again, back to the diagram, pressed once more, the start page.
    await app.main.click('#menubar [data-home]');
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelector('#start-page').hidden`), true, 'Start again: back to the diagram');
    assert.equal(await app.main.eval(`document.querySelector('#menubar [data-home]').getAttribute('aria-pressed')`), 'false');
    await app.main.click('#menubar [data-home]');
    await sleep(300);
    await W(app, `(w.run('startPage'), 1)`);
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelector('#start-page').hidden`), true, 'File › Start page brings the diagram back');
    // One project at a time: its name is in the title bar; the bar has only a tab per diagram (model order), then +.
    const bar = await app.main.eval(`(() => {
      const tabs = document.querySelector('#tabs');
      const kids = [...tabs.children].map((e) => e.className.split(' ')[0]);
      const old = document.querySelector('.diagram-tabs');
      return { kids, project: document.querySelector('#menubar .app-brand-project-name')?.textContent, projectTab: Boolean(tabs.querySelector('.tab-project')), ids: [...tabs.querySelectorAll('.tab[data-diagram-tab]')].map((t) => t.dataset.diagramTab),
        active: tabs.querySelector('.tab.active')?.dataset.diagramTab, docTabs: tabs.querySelectorAll('[data-doc], [data-tab-new], [data-close-doc]').length, oldBar: Boolean(old && old.getClientRects().length) };
    })()`);
    const model = await W(app, `({ ids: M.elementsWhere(a.activeDoc().project, (e) => M.isDiagram(e)).map((d) => d._id), current: api.diagram()._id, name: a.activeDoc().project.name, docs: w.state.docs.length })`);
    assert.equal(bar.kids[0], 'tab-strip', `only the diagram tabs ${JSON.stringify(bar.kids)}`);
    assert.equal(bar.projectTab, false, 'no project tab');
    assert.ok(bar.kids.includes('tab-add'), '+ adds a diagram');
    assert.equal(model.docs, 1, 'one project');
    assert.equal(bar.project, model.name, 'the project name is in the title bar');
    assert.deepEqual(bar.ids, model.ids, 'a tab per diagram, in model order');
    assert.equal(bar.active, model.current, 'the open diagram is the active tab');
    assert.equal(bar.docTabs, 0, 'no project tabs, no new-tab / close-tab buttons');
    assert.equal(bar.oldBar, false, 'the bottom working-diagrams bar is gone');
  } },
  { group: 'Window', name: 'a second start opens a second window: both visible, offset, start page (no session restore), closing one keeps the other', async run() {
    // Two real copies without MYYOLOWORKS_MULTI, sharing one lock folder and one WebView2 profile
    // (as two starts of the installed program do). Both pages are on the same debugging port.
    const lockDir = tempDir('lock');
    const profile = tempDir('profile2');
    // The copy the run built (page inside), not a development build that would look for a dev server.
    const exe = appExe;
    const port = 9700 + Math.floor(Math.random() * 200);
    const env = { ...process.env, MYYOLOWORKS_LOCK_DIR: lockDir, MYYOLOWORKS_CONFIG_DIR: profile, MYYOLOWORKS_DATA_DIR: profile, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=*`, MYYOLOWORKS_NO_OPEN: '1' };
    delete env.MYYOLOWORKS_MULTI;
    delete env.ELECTRON_RUN_AS_NODE;
    const sample = path.join(root, 'samples', 'online-shop.en.myuml');
    const mains = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json().catch(() => [])).filter((t) => t.type === 'page' && t.url.startsWith('http') && !String(t.title).startsWith('popup-'));
    const attach = async (skip) => {
      for (let i = 0; i < 250; i++) {
        const target = (await mains().catch(() => [])).find((t) => !skip.includes(t.id));
        if (target) {
          const page = await new Page(target).open();
          // A popup window loads the same index.html with the program title until its page names it:
          // only the window labelled "main" is a main window.
          const label = await page.eval('window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? null').catch(() => null);
          if (label && label !== 'main') { page.close(); skip = [...skip, target.id]; continue; }
          await page.waitFor(`Boolean(window.__myyoloworks && document.querySelector('#toolbar .tool-button') && document.querySelector('#statusbar .status-notice'))`, { timeout: 40000 });
          return page;
        }
        await sleep(150);
      }
      throw new Error('main page not found');
    };
    const visibleMain = (pid) => [].concat(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test', 'e2e', 'dialogs.ps1'), '-ProcessId', String(pid)], { windowsHide: true }).toString() || '[]')).filter((w) => w.title === TITLE);
    const facts = (page) => page.eval(`(async () => ({ instance: await window.__TAURI_INTERNALS__.invoke('instance_info'), docs: window.__myyoloworks.state.docs.length, start: !document.querySelector('#start-page').hidden, session: localStorage.getItem('myyoloworks.session.v1'), x: screenX, y: screenY }))()`);
    const kill = (child) => spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    const first = spawn(exe, [], { env, stdio: 'ignore' });
    let second;
    const pages = [];
    try {
      const one = await attach([]);
      pages.push(one);
      // What a later copy must not restore: session restore on, the sample "open".
      await one.eval(`(() => { const s = JSON.parse(localStorage.getItem('myyoloworks.settings.v1') || '{}'); Object.assign(s, { restoreSession: true, tutorialOffered: true, showWelcome: false }); localStorage.setItem('myyoloworks.settings.v1', JSON.stringify(s)); localStorage.setItem('myyoloworks.session.v1', JSON.stringify({ files: [${JSON.stringify(sample)}] })); return 1; })()`);
      const a = await facts(one);
      assert.deepEqual(a.instance, { first: true, others: 0 }, 'the first copy knows it is the first');
      second = spawn(exe, [], { env, stdio: 'ignore' });
      const two = await attach([one.target.id]);
      pages.push(two);
      await sleep(1200);
      const b = await facts(two);
      assert.deepEqual(b.instance, { first: false, others: 1 }, 'the second copy sees the first');
      assert.equal(first.exitCode, null, 'the first copy keeps running');
      assert.equal(second.exitCode, null, 'the second copy runs too (no "already running" message, no exit)');
      assert.equal(visibleMain(first.pid).length, 1, 'the first copy has its visible main window');
      assert.equal(visibleMain(second.pid).length, 1, 'the second copy has its own visible main window');
      assert.ok(b.x - a.x >= 24 && b.y - a.y >= 24, `the second window is offset, not over the first ${JSON.stringify([a.x, a.y, b.x, b.y])}`);
      assert.equal(b.docs, 0, 'the second copy does not restore the session');
      assert.equal(b.start, true, 'it shows the start page');
      assert.match(b.session, /online-shop/, 'and leaves the session of the first alone');
      // Closing the second (File › Exit) leaves the first running.
      await two.eval(`window.__TAURI_INTERNALS__.invoke('quit_app'), 1`).catch(() => {});
      for (let i = 0; i < 60 && second.exitCode == null; i++) await sleep(150);
      assert.notEqual(second.exitCode, null, 'the second copy ended');
      await sleep(500);
      assert.equal(first.exitCode, null, 'the first copy is still running');
      assert.equal((await facts(one)).instance.first, true, 'and still answers');
      assert.equal(visibleMain(first.pid).length, 1, 'with its window');
    } finally {
      for (const page of pages) page.close?.();
      kill(first);
      if (second) kill(second);
      await sleep(800);
    }
  } },
  { group: 'Window', name: 'minimum window width: toolbar, menus, name and window buttons are not hidden, toolbar and menu bar on one row each', async run(app) {
    await freshSample(app);
    const min = await W(app, 'w.state.minWidth');
    assert.ok(min > 800, `minimum width ${min}`);
    await resize(app, 600, 500);
    await sleep(700);
    const result = await app.main.eval(`(() => {
      const items = [...document.querySelectorAll('#toolbar .tool-button, #toolbar .stepper-value, #menubar .menubar-item, #menubar .app-brand, #menubar [data-window]')];
      const bar = [...document.querySelectorAll('#menubar .menubar-item, #menubar .app-brand, #menubar [data-window]')];
      const toolbar = document.querySelector('#toolbar').getBoundingClientRect();
      const tools = [...document.querySelectorAll('#toolbar .tool-button')];
      return {
        width: innerWidth,
        hidden: items.filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5 || r.width < 14; }).map((b) => b.dataset.command ?? b.dataset.menu ?? b.className),
        rows: new Set(tools.map((b) => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2))).size,
        barRows: new Set(bar.map((b) => Math.round((b.getBoundingClientRect().top + b.getBoundingClientRect().bottom) / 2 / 4))).size,
        overlap: bar.some((b, i) => bar.some((c, j) => j > i && b.getBoundingClientRect().right > c.getBoundingClientRect().left + 1 && c.getBoundingClientRect().right > b.getBoundingClientRect().left + 1)),
        height: toolbar.height,
      };
    })()`);
    await resize(app, 1480, 900);
    await sleep(400);
    assert.ok(result.width >= min - 2, `window kept ${result.width}px ≥ ${min}px`);
    assert.equal(result.rows, 1, 'one toolbar row');
    assert.ok(result.barRows === 1 && !result.overlap, `the menu bar (brand, menus, window buttons) is one row without overlaps ${JSON.stringify(result)}`);
    assert.ok(result.height < 48, `${result.height}px high`);
    assert.deepEqual(result.hidden, []);
  } },
  { group: 'Window', name: 'resize the window with the grip in the bottom-right corner (real mouse)', async run(app) {
    await resize(app, 1300, 820);
    await sleep(400);
    const grip = await app.main.eval(`(() => { const g = document.querySelector('[data-resize-grip]'); const r = g.getBoundingClientRect(); return { right: innerWidth - r.right, bottom: innerHeight - r.bottom, cursor: getComputedStyle(g).cursor, title: g.title, x: r.left + r.width / 2, y: r.top + r.height / 2, dpr: devicePixelRatio }; })()`);
    assert.ok(grip.right < 1 && grip.bottom < 1, `in the corner ${JSON.stringify(grip)}`);
    assert.equal(grip.cursor, 'nwse-resize');
    assert.ok(grip.title);
    const before = await app.main.eval('({ w: innerWidth, h: innerHeight })');
    const main = await mainWindow(app);
    // The OS resize loop (startResizeDragging) only follows the real mouse.
    const script = `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class M{[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern void keybd_event(byte k,byte s,uint f,UIntPtr e);[DllImport("user32.dll")]public static extern bool ClientToScreen(IntPtr h,ref P p);[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(P p);[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint f);public struct P{public int X,Y;}}';
$h=[IntPtr]${main.handle};[M]::keybd_event(0x12,0,0,[UIntPtr]::Zero);[M]::keybd_event(0x12,0,2,[UIntPtr]::Zero);[void][M]::SetForegroundWindow($h);Start-Sleep -Milliseconds 200;$p=New-Object M+P;$p.X=${Math.round(grip.x * grip.dpr)};$p.Y=${Math.round(grip.y * grip.dpr)};[void][M]::ClientToScreen($h,[ref]$p);
[void][M]::SetCursorPos($p.X,$p.Y);Start-Sleep -Milliseconds 150;$hit=[M]::GetAncestor([M]::WindowFromPoint($p),2);[M]::mouse_event(2,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 450;
for($i=1;$i -le 10;$i++){[void][M]::SetCursorPos($p.X+12*$i,$p.Y+8*$i);Start-Sleep -Milliseconds 40};Start-Sleep -Milliseconds 150;[M]::mouse_event(4,0,0,0,[UIntPtr]::Zero);"hit=$hit"`;
    // The press can miss when Windows keeps another window in front for a moment: try again.
    let after = before;
    const hits = [];
    void script;
    await app.main.eval(`window.__gripEvents = []; if (!window.__gripHooked) { window.__gripHooked = 1; for (const t of ['pointerdown', 'pointerup', 'mousedown']) window.addEventListener(t, (e) => window.__gripEvents.push(t + ':' + (e.target.dataset?.resizeGrip !== undefined ? 'grip' : e.target.className)), true); } 1`);
    for (let attempt = 0; attempt < 5 && !(after.w > before.w + 40); attempt++) {
      hits.push(await osMouse(app, [{ at: { x: grip.x - 20, y: grip.y - 20 } }, { at: { x: grip.x, y: grip.y }, steps: 3 }, { wait: 200 }, { probe: true }, { down: true }, { wait: 450 }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ at: { x: grip.x + 12 * i, y: grip.y + 8 * i } })), { wait: 150 }, { up: true }]));
      await sleep(600);
      after = await app.main.eval('({ w: innerWidth, h: innerHeight })');
    }
    assert.ok(after.w > before.w + 40, `the window grew (${hits.join(' ')}; main ${main.handle}; page saw ${await app.main.eval('JSON.stringify(window.__gripEvents)')})`);
    await resize(app, 1480, 900);
    await sleep(300);
    assert.ok(after.w > before.w + 40 && after.h > before.h + 25, `window grew ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  } },
  { group: 'Window', name: 'no system title bar: icon, name and version at the left end of the menu bar row, minimize, maximize and close at the right (one row)', async run(app) {
    await freshSample(app);
    const row = await app.main.eval(`(() => {
      const bar = document.querySelector('#menubar'); const r = bar.getBoundingClientRect(); const box = (e) => e.getBoundingClientRect();
      const brand = bar.querySelector('.app-brand'); const controls = bar.querySelector('.window-controls');
      const buttons = [...controls.querySelectorAll('[data-window]')];
      const mid = (e) => Math.round(box(e).top + box(e).height / 2);
      return { first: bar.firstElementChild === brand, brandLeft: Math.round(box(brand).left - r.left), name: brand.querySelector('.app-brand-name')?.textContent, version: brand.querySelector('.app-brand-version')?.textContent, icon: Boolean(brand.querySelector('img.app-brand-icon')?.naturalWidth),
        drag: brand.hasAttribute('data-window-drag') && bar.querySelector('.menubar-drag').hasAttribute('data-window-drag'),
        ids: buttons.map((b) => b.dataset.window), right: Math.round(innerWidth - box(controls).right), rows: new Set([brand, ...bar.querySelectorAll('.menubar-item'), ...buttons].map(mid)).size,
        tips: buttons.every((b) => b.title && b.querySelector('svg')), top: Math.round(r.top) };
    })()`);
    assert.ok(row.first && row.brandLeft <= 12 && row.icon, `the brand starts the row ${JSON.stringify(row)}`);
    assert.equal(row.name, 'MyYOLOWorks');
    assert.equal(row.version, `v${VERSION}`);
    assert.deepEqual(row.ids, ['minimize', 'maximize', 'close']);
    assert.ok(row.right <= 1 && row.tips, `window buttons flush right with icons and tooltips ${JSON.stringify(row)}`);
    assert.ok(row.rows <= 2 && row.top <= 1 && row.drag, `one row at the very top, a drag area ${JSON.stringify(row)}`);
    const main = await mainWindow(app);
    assert.equal(main.title, TITLE, 'the window title (taskbar, Alt+Tab) stays');
    const clientTop = Number(await app.shell(`${OS_INPUT};$p=New-Object MI+P;$p.X=0;$p.Y=0;[void][MI]::ClientToScreen([IntPtr]${main.handle},[ref]$p);$p.Y`));
    assert.ok(clientTop - main.top <= 10, `no system title bar above the page (client top ${clientTop}, window top ${main.top})`);
  } },
  { group: 'Window', name: 'window buttons: minimize → restore, maximize → (restore button) → restore, a double click on the empty menu bar maximizes (real mouse)', async run(app) {
    await freshSample(app);
    await setWindow(app, 120, 80, 1300, 820);
    await sleep(500);
    const state = async () => { const w = await mainWindow(app) ?? (await app.windowInfo()).find((x) => x.owner === 0 && x.title === TITLE); return { iconic: w.iconic, zoomed: w.zoomed, button: await app.main.eval(`document.querySelector('[data-window="maximize"]').title`) }; };
    const titles = await W(app, `[w.t('window.maximize'), w.t('window.restore')]`);
    await clickOn(app.main, '[data-window="minimize"]');
    await sleep(700);
    assert.equal((await state()).iconic, true, 'minimized');
    await app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|unminimize', { label: 'main' }).then(() => window.__TAURI_INTERNALS__.invoke('plugin:window|set_focus', { label: 'main' })).then(() => 1)`);
    await sleep(700);
    assert.equal((await state()).iconic, false, 'restored');
    await clickOn(app.main, '[data-window="maximize"]');
    await sleep(800);
    let s = await state();
    assert.ok(s.zoomed && s.button === titles[1], `maximized, the button says restore ${JSON.stringify(s)}`);
    await clickOn(app.main, '[data-window="maximize"]');
    await sleep(800);
    s = await state();
    assert.ok(!s.zoomed && s.button === titles[0], `restored ${JSON.stringify(s)}`);
    // A double click on the empty part of the menu bar (real OS mouse) maximizes, another restores.
    // (The press can miss while Windows keeps another window in front for a moment: up to three tries.)
    for (const want of [true, false]) {
      const probes = [];
      for (let attempt = 0; attempt < 5 && (await state()).zoomed !== want; attempt++) {
        probes.push(await osDoubleClick(app, await dragArea(app)));
        await sleep(900);
      }
      assert.equal((await state()).zoomed, want, `${want ? 'double click on the drag area maximizes' : 'and restores'} ${JSON.stringify(probes)}`);
    }
    await noErrorPopup(app, 'window buttons');
  } },
  { group: 'Window', name: 'dragging the empty menu bar moves the window, edges and corners resize it (no title bar, real OS mouse)', async run(app) {
    await freshSample(app);
    await setWindow(app, 120, 80, 1300, 820);
    await sleep(600);
    const before = await mainWindow(app);
    const from = await dragArea(app);
    // The press can miss while Windows keeps another window in front for a moment: try again (as the grip case does).
    let moved = before;
    for (let attempt = 0; attempt < 6 && !(moved.left - before.left >= 30 && moved.top - before.top >= 20); attempt++) {
      if (attempt) { await setWindow(app, 120, 80, 1300, 820); await sleep(500); }
      await osMouse(app, [{ at: from }, { down: true }, { wait: 250 }, ...[1, 2, 3, 4, 5, 6].map((i) => ({ at: { x: from.x + 15 * i, y: from.y + 10 * i } })), { wait: 150 }, { up: true }]);
      moved = await mainWindow(app);
    }
    // With the pointer (90, 60): a loaded machine can start the move loop a step late, but never jumps elsewhere.
    assert.ok(moved.left - before.left >= 30 && moved.left - before.left <= 105 && moved.top - before.top >= 20 && moved.top - before.top <= 75, `dragging the menu bar moves the window with the pointer (no jump) ${JSON.stringify([before.left, before.top, moved.left, moved.top])}`);
    assert.equal(moved.right - moved.left, before.right - before.left, 'same size');
    const size = () => app.main.eval('({ w: innerWidth, h: innerHeight })');
    const s0 = await size();
    // Right edge: the resize border (Windows 11 keeps it just outside the visible edge, in the shadow).
    const probes = [];
    const edgeDrag = async (from, to) => { const start = await size(); for (let attempt = 0; attempt < 6; attempt++) { probes.push(await osMouse(app, [{ at: { x: from.x - 30, y: from.y - 20 } }, { at: from, steps: 4 }, { wait: 200 }, { probe: true }, { down: true }, { wait: 400 }, ...[1, 2, 3, 4, 5, 6, 7].map((i) => ({ at: { x: from.x + ((to.x - from.x) * i) / 7, y: from.y + ((to.y - from.y) * i) / 7 } })), { wait: 250 }, { up: true }])); const now = await size(); if (now.w !== start.w || now.h !== start.h) return now; } return size(); };
    const s1 = await edgeDrag({ x: s0.w + 3, y: s0.h / 2 }, { x: s0.w + 73, y: s0.h / 2 });
    assert.ok(s1.w > s0.w + 20 && Math.abs(s1.h - s0.h) < 4, `the right edge resizes the width ${JSON.stringify([s0, s1, probes])}`);
    // Bottom-left corner.
    const s2 = await edgeDrag({ x: -3, y: s1.h + 3 }, { x: -63, y: s1.h + 53 });
    assert.ok(s2.w > s1.w + 15 && s2.h > s1.h + 15, `the corner resizes both ${JSON.stringify([s1, s2])}`);
    await setWindow(app, 120, 80, 1480, 900);
    await sleep(400);
    await noErrorPopup(app, 'move / resize');
  } },
  { group: 'Window', name: 'close button: asks about unsaved changes, Cancel keeps everything (real mouse)', async run(app) {
    await freshSample(app);
    await W(app, `(a.change('op.edit', (p) => { p.name = '닫기 전'; }), 1)`);
    await clickOn(app.main, '[data-window="close"]');
    const page = await app.popup('confirm');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value).sort()`), ['cancel', 'discard', 'save']);
    await clickOn(page, '[data-value="cancel"]');
    page.close();
    await sleep(600);
    assert.equal(app.process.exitCode, null, 'the app keeps running');
    assert.deepEqual(await W(app, '[w.state.docs.length, a.activeDoc().project.name, a.activeDoc().dirty]'), [1, '닫기 전', true], 'with the project and its change');
    await W(app, closeAllDocs);
  } },
  { group: 'Window', name: 'status bar: command result, diagram, save state, view count, selection size, theme, language, zoom', async run(app) {
    await freshSample(app);
    await W(app, `(w.run('selectAll'), w.run('copy'), a.select([]), 1)`);
    await app.main.waitFor(`document.querySelector('#statusbar .status-notice')?.textContent.trim().length > 3`, { timeout: 3000 });
    await sleep(200);
    const items = await app.main.eval(`[...document.querySelectorAll('#statusbar .status-item, #statusbar .status-notice')].map((e) => e.textContent.trim())`);
    const diagram = await W(app, 'api.diagram().name');
    assert.ok(items[0].length > 3, `the last command result is shown ${JSON.stringify(items)}`);
    assert.ok(items.includes(diagram), `the diagram name ${JSON.stringify(items)}`);
    assert.ok(items.some((text) => /수정됨|저장됨/.test(text)), 'saved state');
    assert.ok(items.some((text) => /뷰 \d+개/.test(text)), 'view count');
    assert.ok(items.some((text) => /^\d+%$/.test(text)), 'zoom percent');
    const v = await viewAt(app, 'Customer');
    await W(app, `(a.select([${JSON.stringify(v.id)}]), 1)`);
    await sleep(200);
    assert.match(await app.main.eval(`document.querySelector('#statusbar').textContent`), /\d+, \d+ · \d+ × \d+/, 'position and size of the selected view');
    await W(app, `(a.updateSettings({ showStatusBar: false }), 1)`);
    await sleep(200);
    assert.equal(await app.main.eval(`getComputedStyle(document.querySelector('#statusbar')).display`), 'none', 'the status bar can be hidden');
    await W(app, `(a.updateSettings({ showStatusBar: true }), 1)`);
  } },
  { group: 'Window', name: 'side panels: folded to an icon+title rail, splitter changes the width, minimum width (real mouse)', async run(app) {
    await freshSample(app);
    await app.main.click('#left-panel .panel-header [data-command="leftPanel"]');
    await sleep(300);
    const rail = await app.main.eval(`(() => { const p = document.querySelector('#left-panel'); const expand = p.querySelector('.rail-button.expand'); const title = p.querySelector('.rail-title'); const buttons = [...p.querySelectorAll('.rail-button')]; return { width: p.offsetWidth, expandFirst: buttons[0] === expand, title: title?.textContent.trim(), icons: buttons.every((b) => b.querySelector('svg')), tools: p.querySelectorAll('[data-tool]').length }; })()`);
    assert.ok(rail.width <= 44 && rail.expandFirst && rail.title && rail.icons && rail.tools > 0, JSON.stringify(rail));
    await app.main.click('#left-panel .rail-button.expand');
    await app.main.click('#right-panel .panel-header [data-command="rightPanel"]');
    await sleep(300);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#right-panel .rail-title') && document.querySelector('#right-panel .rail-button.expand') === document.querySelector('#right-panel .rail-button'))`));
    await app.main.click('#right-panel .rail-button.expand');
    await sleep(300);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#explorer .tree-row'))`), 'the model explorer is back');
    const split = await app.main.center('[data-split="left"]');
    const before = await app.main.eval(`document.querySelector('#left-panel').offsetWidth`);
    await app.main.drag(split, { x: split.x + 80, y: split.y });
    await sleep(300);
    assert.ok(await app.main.eval(`document.querySelector('#left-panel').offsetWidth`) > before + 50, 'wider');
    await app.main.drag({ x: split.x + 80, y: split.y }, { x: split.x - 300, y: split.y });
    await sleep(300);
    const min = await app.main.eval(`document.querySelector('#left-panel').offsetWidth`);
    const floor = await app.main.eval(`import('/src/domain/settings.js').then((m) => m.PANEL_MIN.left)`);
    assert.ok(min >= floor - 1, `never narrower than its minimum (${min} ≥ ${floor})`);
    const clipped = await app.main.eval(`[...document.querySelectorAll('#left-panel .stencil-toggle span, #left-panel .panel-header span, #left-panel .tool-item span')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== 'ellipsis').map((e) => e.textContent)`);
    assert.deepEqual(clipped, [], 'all labels fit at the minimum width');
    await W(app, `(a.updateSettings({ leftWidth: 300 }), 1)`);
  } },
  { group: 'Window', name: 'left and right panels each have their own width (a splitter moves only its panel), the right content is not cut at the minimum width, fold buttons look like red toolbar buttons', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showLeftPanel: true, showRightPanel: true }), 1)`);
    await sleep(300);
    const widths = () => app.main.eval(`[document.querySelector('#left-panel').offsetWidth, document.querySelector('#right-panel').offsetWidth]`);
    let [left, right] = await widths();
    assert.ok(Math.abs(left - right) <= 1, `same width at the start: ${left} / ${right}`);
    const split = await app.main.center('[data-split="right"]');
    await app.main.drag(split, { x: split.x - 90, y: split.y });
    await sleep(300);
    const [left2, right2] = await widths();
    assert.ok(right2 > right + 50 && Math.abs(left2 - left) <= 1, `the right splitter widens the right panel only: ${left2} / ${right2}`);
    assert.equal(await W(app, 'w.state.settings.rightWidth') > await W(app, 'w.state.settings.leftWidth'), true, 'the right width is saved on its own');
    await W(app, `(a.updateSettings({ leftWidth: 300, rightWidth: 300 }), 1)`);
    await sleep(300);
    [left, right] = await widths();
    assert.ok(Math.abs(left - right) <= 1, `${left} / ${right}`);
    // At the minimum width every tab of the right panel shows its whole (short) label, in Korean and in English.
    for (const language of ['ko', 'en']) {
      await W(app, `(a.updateSettings({ language: '${language}' }), 1)`);
      await sleep(400);
      const tabs = await app.main.eval(`(() => { const host = document.querySelector('#editor-tabs'); const labels = [...host.querySelectorAll('.editor-tab > span')].filter((x) => x.offsetWidth); return { overflow: host.scrollWidth - host.clientWidth, labels: labels.map((x) => x.textContent), cut: labels.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent), right: document.querySelector('#right-panel').offsetWidth }; })()`);
      assert.ok(tabs.overflow <= 1 && tabs.cut.length === 0 && tabs.labels.length >= 4, `${language}: all right panel tabs fit: ${JSON.stringify(tabs)}`);
      assert.ok(tabs.labels.every((x) => x.length <= 7), `${language}: short labels ${tabs.labels}`);
    }
    await W(app, `(a.updateSettings({ language: 'ko' }), 1)`);
    await sleep(300);
    const clipped = await app.main.eval(`[...document.querySelectorAll('#right-panel .panel-header span, #right-panel .tree-row .name, #right-panel button span, #right-panel label')].filter((e) => e.offsetWidth > 0 && e.scrollWidth > e.clientWidth + 1 && !['ellipsis'].includes(getComputedStyle(e).textOverflow)).map((e) => e.textContent.trim()).slice(0, 8)`);
    assert.deepEqual(clipped, [], 'right panel labels fit at the minimum width');
    assert.ok(await app.main.eval(`document.querySelector('#right-panel').scrollWidth <= document.querySelector('#right-panel').clientWidth + 1`), 'no sideways overflow in the right panel');
    // Fold / unfold buttons in the panels: toolbar button shape, red. Title-row toggles: toolbar button size.
    const look = await app.main.eval(`(() => {
      const tb = document.querySelector('#toolbar .tool-button').getBoundingClientRect();
      const tbIcon = document.querySelector('#toolbar .tool-button .icon').getBoundingClientRect();
      const shape = (b) => { const r = b.getBoundingClientRect(); const ir = b.querySelector('.icon').getBoundingClientRect(); return Math.round(r.width) === Math.round(tb.width) && Math.round(r.height) === Math.round(tb.height) && Math.round(ir.width) === Math.round(tbIcon.width); };
      const folds = [...document.querySelectorAll('#left-panel .panel-fold, #right-panel .panel-fold, #bottom-panel .panel-fold')].filter((b) => b.offsetWidth);
      const svg = (b) => b.querySelector('svg').innerHTML.replace(/\s+/g, '');
      return { folds: folds.map((b) => ({ where: b.closest('aside, section')?.id, shape: shape(b), sameIcon: svg(b) === svg(document.querySelector('#menubar .title-panel-toggles [data-command="' + b.dataset.command + '"]')), color: getComputedStyle(b.querySelector('.icon')).color })),
        title: [...document.querySelectorAll('#menubar .title-panel-toggles .tool-button')].map(shape) };
    })()`);
    assert.deepEqual(look.folds.map((b) => b.where).sort(), ['bottom-panel', 'left-panel', 'right-panel'], JSON.stringify(look));
    for (const b of look.folds) {
      assert.ok(b.shape, `toolbar button shape: ${JSON.stringify(b)}`);
      assert.ok(b.sameIcon, `the same icon as the title-row toggle: ${JSON.stringify(b)}`);
      const nums = (b.color.match(/[\d.]+/g) ?? []).map(Number);
      const [r, g, bl] = b.color.startsWith('color(') ? nums.map((n) => n * 255) : nums;
      assert.ok(r > 180 && g < 130 && bl < 130, `red: ${b.color}`);
    }
    assert.deepEqual(look.title, [true, true, true], 'title-row toggles are toolbar-sized');
  } },
  { group: 'Window', name: 'overflowing diagram tabs get ‹ › buttons at the right end instead of a scroll bar (only then, real mouse)', async run(app) {
    await freshProject(app);
    const nav = () => app.main.eval(`(() => { const tabs = document.querySelector('#tabs'); const n = tabs.querySelector('.tab-nav'); const strip = tabs.querySelector('.tab-strip'); const r = n.getBoundingClientRect(); return { shown: getComputedStyle(n).display !== 'none' && r.width > 0, overflowClass: tabs.classList.contains('overflow'), overflow: strip.scrollWidth > strip.clientWidth + 1, navRight: tabs.getBoundingClientRect().right - r.right, scrollbar: strip.offsetHeight - strip.clientHeight, scroll: strip.scrollLeft, tabs: tabs.querySelectorAll('[data-diagram-tab]').length }; })()`);
    const idle = await nav();
    assert.deepEqual([idle.shown, idle.overflowClass, idle.overflow], [false, false, false], `no ‹ › while the tabs fit ${JSON.stringify(idle)}`);
    await W(app, `(() => { for (let i = 0; i < 30; i++) a.addDiagram(i % 2 ? 'UMLSequenceDiagram' : 'UMLClassDiagram'); return 1; })()`);
    await sleep(500);
    const full = await nav();
    assert.equal(full.tabs, 31, 'a tab per diagram');
    assert.ok(await app.main.eval(`(() => { const add = document.querySelector('#tabs .tab-add').getBoundingClientRect(); const nav = document.querySelector('#tabs .tab-nav').getBoundingClientRect(); return add.right <= nav.left + 1 && nav.left - add.right < 16; })()`), 'the + button sits just left of ‹');
    assert.ok(full.overflow && full.overflowClass && full.shown, `‹ › appear when the tabs overflow ${JSON.stringify(full)}`);
    assert.ok(full.navRight < 12 && full.scrollbar === 0, `at the right end, no scroll bar ${JSON.stringify(full)}`);
    assert.ok(full.scroll > 0, 'the new (active) tab was scrolled into view');
    const left = await app.main.center('#tabs [data-tab-scroll="-1"]');
    await app.main.realClick(left.x, left.y);
    await sleep(250);
    const back = await nav();
    assert.ok(back.scroll < full.scroll, `‹ scrolls the tabs back ${full.scroll} → ${back.scroll}`);
    const right = await app.main.center('#tabs [data-tab-scroll="1"]');
    await app.main.realClick(right.x, right.y);
    await sleep(250);
    assert.ok((await nav()).scroll > back.scroll, '› scrolls them on');
    await freshProject(app);
    assert.equal((await nav()).shown, false, 'gone again when the tabs fit');
  } },

  // ───────────────────────── one project: diagram tabs, type tabs, rulers, grid
  { group: 'Projects and tabs', name: 'diagram tabs: a click opens, a double click renames, Ctrl+Tab/Ctrl+PageDown go to the next, Ctrl+W closes the project (real mouse)', async run(app) {
    await freshSample(app);
    const ids = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => M.isDiagram(e)).map((d) => d._id)`);
    assert.ok(ids.length >= 3, `${ids.length} diagrams`);
    const tabAt = async (id) => { await app.main.eval(`(document.querySelector('#tabs [data-diagram-tab="${id}"]').scrollIntoView({ inline: 'nearest' }), 1)`); return app.main.center(`#tabs [data-diagram-tab="${id}"]`); };
    let p = await tabAt(ids[2]);
    await app.main.realClick(p.x, p.y);
    await sleep(300);
    assert.equal(await W(app, 'api.diagram()._id'), ids[2], 'a click opens that diagram');
    assert.equal(await app.main.eval(`document.querySelector('#tabs .tab.active')?.dataset.diagramTab`), ids[2], 'and marks its tab');
    assert.ok(await app.main.eval(`document.querySelectorAll('.canvas-svg [data-view]').length > 0`), 'drawn on the canvas');
    p = await tabAt(ids[1]);
    await app.main.realClick(p.x, p.y, { clickCount: 2 });
    await app.main.waitFor(`(() => { const i = document.querySelector('#tabs .page-tab-input'); return Boolean(i && i.isConnected && i.getClientRects().length && document.activeElement === i); })()`, { timeout: 4000, message: 'a double click opens a visible name box on the tab' });
    await app.main.eval(`(document.querySelector('#tabs .page-tab-input').select(), 1)`);
    await app.main.type('바꾼 이름');
    await app.main.key('Enter');
    await sleep(300);
    assert.equal(await W(app, `a.activeDoc().index.get(${JSON.stringify(ids[1])}).name`), '바꾼 이름', 'renamed in the model');
    assert.equal(await app.main.eval(`document.querySelector('#tabs [data-diagram-tab="${ids[1]}"] .tab-name').textContent`), '바꾼 이름', 'and on the tab');
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('Tab', 2);
    await sleep(300);
    assert.equal(await W(app, 'api.diagram()._id'), ids[2], 'Ctrl+Tab: the next diagram tab');
    await app.main.key('Tab', 2 | 8);
    await sleep(300);
    assert.equal(await W(app, 'api.diagram()._id'), ids[1], 'Ctrl+Shift+Tab: the previous one');
    await app.main.key('PageDown', 2);
    await sleep(300);
    assert.equal(await W(app, 'api.diagram()._id'), ids[2], 'Ctrl+PageDown: the next one');
    await app.main.key('PageUp', 2);
    await sleep(300);
    assert.equal(await W(app, 'api.diagram()._id'), ids[1], 'Ctrl+PageUp: the previous one');
    assert.equal(await W(app, 'a.activeDoc().dirty'), true, 'the rename is a change');
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('w', 2);
    const asked = await app.popup('confirm');
    assert.equal(await asked.eval(`document.querySelector('.popup-head h2').textContent.trim()`), await W(app, `w.t('confirm.closeTitle')`), 'Ctrl+W asks about the change first');
    await asked.click('[data-value="discard"]');
    asked.close();
    await sleep(500);
    assert.equal(await W(app, 'w.state.docs.length'), 0, 'Ctrl+W closes the project');
    assert.equal(await app.main.eval(`!document.querySelector('#start-page').hidden`), true, 'and the start page shows');
    await noErrorPopup(app, 'diagram tabs');
  } },
  { group: 'Projects and tabs', name: 'one tab row (diagram tabs + "+", the project name in the title bar), + adds exactly the kind picked in the new diagram window (real mouse and keyboard)', async run(app) {
    await freshProject(app);
    const info = await app.main.eval(`(() => { const t = document.querySelector('#tabs'); const r = t.getBoundingClientRect(); const c = document.querySelector('.canvas-scroll').getBoundingClientRect(); const tops = new Set([...t.querySelectorAll('.tab')].map((e) => Math.round(e.getBoundingClientRect().top))); const add = t.querySelector('.tab-add').getBoundingClientRect(); return { rows: tops.size + (add.top >= r.top && add.bottom <= r.bottom ? 0 : 1), height: r.height, above: r.bottom <= c.top + 1, typeTabs: document.querySelectorAll('.type-tabs, .type-tab, .type-family').length }; })()`);
    assert.equal(info.typeTabs, 0, 'no diagram-type tab rows');
    assert.ok(info.rows === 1 && info.height < 44 && info.above, `one row of tabs above the canvas ${JSON.stringify(info)}`);
    const diagrams = () => W(app, `M.elementsWhere(a.activeDoc().project, (e) => M.isDiagram(e)).map((d) => d._type)`);
    const before = await diagrams();
    // Cancel: nothing is added.
    await clickOn(app.main, '#tabs .tab-add');
    let page = await app.popup('diagram');
    await expectPopupWindow(app, page, 'diagram');
    const shown = await page.eval(`({ groups: [...document.querySelectorAll('[data-action="picker-group"]')].map((b) => b.dataset.value), active: document.querySelector('.dg-card.active')?.dataset.value, cards: document.querySelectorAll('.dg-card').length, overflow: document.querySelector('.dg-grid').scrollHeight > document.querySelector('.dg-grid').clientHeight + 1 })`);
    assert.ok(shown.groups.includes('umlStructure') && shown.groups.includes('umlBehavior') && shown.groups.length >= 10, JSON.stringify(shown.groups));
    assert.equal(shown.active, 'UMLClassDiagram', 'the open diagram type is chosen at first');
    assert.ok(shown.cards >= 7 && !shown.overflow, `the group's cards fit without scrolling ${JSON.stringify(shown)}`);
    await clickOn(page, '[data-action="close"]');
    page.close();
    await sleep(400);
    assert.deepEqual(await diagrams(), before, 'Cancel adds nothing');
    // A sequence diagram: just that one is added and gets its tab; the toolbox shows its tools.
    await addDiagramWithPicker(app, 'UMLSequenceDiagram', { name: '주문 흐름' });
    assert.deepEqual(await diagrams(), [...before, 'UMLSequenceDiagram'], 'one diagram of the chosen type');
    assert.equal(await W(app, 'api.diagram().name'), '주문 흐름', 'with the typed name');
    const tools = await W(app, `w.domain.toolboxFor('UMLSequenceDiagram').flatMap(([, , , list]) => list).map((t) => t.id)`);
    const toolbox = await app.main.eval(`[...document.querySelectorAll('#left-panel .tool-item[data-tool]')].map((t) => t.dataset.tool)`);
    assert.ok(toolbox.length > 3 && toolbox.every((id) => tools.includes(id)) && toolbox.includes('UMLLifeline'), `the toolbox shows the sequence tools ${JSON.stringify(toolbox.slice(0, 8))}`);
    assert.ok(await app.main.eval(`document.querySelector('#tabs [data-diagram-tab].active')?.textContent.includes('주문 흐름')`), 'and the diagram has its tab');
    // Search and Enter: the ER diagram.
    await popupGone(app, 'diagram');
    await clickOn(app.main, '#tabs .tab-add');
    page = await app.popup('diagram');
    await page.waitFor(`document.activeElement?.dataset.draft === 'query'`, { timeout: 3000, message: 'the search box has the focus' });
    await page.type('ER');
    await page.waitFor(`[...document.querySelectorAll('.dg-card')].some((c) => c.dataset.value === 'ERDDiagram')`, { timeout: 3000, message: 'the search finds the ER diagram' });
    await clickOn(page, '[data-action="picker-type"][data-value="ERDDiagram"]');
    await clickOn(page, '[data-draft="query"]');
    await page.key('Enter');
    page.close();
    await app.main.waitFor(`window.__myyoloworks.api.diagram()?._type === 'ERDDiagram'`, { timeout: 5000, message: 'Enter creates the chosen diagram' });
    assert.deepEqual(await diagrams(), [...before, 'UMLSequenceDiagram', 'ERDDiagram']);
    // Double click on a card creates it at once.
    await popupGone(app, 'diagram');
    await clickOn(app.main, '#tabs .tab-add');
    page = await app.popup('diagram');
    await page.waitFor(`Boolean(document.querySelector('.dg-card'))`);
    await clickOn(page, '[data-action="picker-group"][data-value="mindmap"]');
    const card = await page.center('[data-action="picker-type"][data-value="MMMindmapDiagram"]');
    await page.realClick(card.x, card.y);
    await page.realClick(card.x, card.y, { clickCount: 2 });
    page.close();
    await app.main.waitFor(`window.__myyoloworks.api.diagram()?._type === 'MMMindmapDiagram'`, { timeout: 5000, message: 'a double click creates the diagram' });
    assert.equal((await diagrams()).length, before.length + 3);
    await noErrorPopup(app, 'new diagram popup');
  } },
  { group: 'Projects and tabs', name: 'opening another project over unsaved changes asks: Cancel keeps it, Don\'t save replaces it (real mouse)', async run(app) {
    await freshSample(app);
    await W(app, `(a.change('op.edit', (p) => { p.name = '고친 프로젝트'; }), 1)`);
    assert.equal(await W(app, 'a.activeDoc().dirty'), true);
    const id = await W(app, 'a.activeDoc().id');
    const newButton = await app.main.center('#toolbar [data-command="new"]');
    const askNew = async () => {
      await app.main.realClick(newButton.x, newButton.y);
      const page = await app.popup('confirm');
      await expectPopupWindow(app, page, 'confirm');
      const info = await page.eval(`({ title: document.querySelector('.popup-head h2').textContent.trim(), buttons: [...document.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value).sort() })`);
      assert.equal(info.title, await W(app, `w.t('confirm.replaceTitle')`), 'asks about the unsaved changes');
      assert.deepEqual(info.buttons, ['cancel', 'discard', 'save']);
      return page;
    };
    let page = await askNew();
    await page.click('[data-value="cancel"]');
    page.close();
    await sleep(400);
    assert.deepEqual(await W(app, `[w.state.docs.length, a.activeDoc().id, a.activeDoc().project.name, a.activeDoc().dirty]`), [1, id, '고친 프로젝트', true], 'Cancel keeps the project and its changes');
    page = await askNew();
    await page.click('[data-value="discard"]');
    page.close();
    const picker = await app.popup('diagram');
    assert.equal(await picker.eval(`document.querySelector('.popup-head h2').textContent.trim()`), await W(app, `w.t('picker.projectTitle')`), 'then the first diagram of the new project is chosen');
    await clickOn(picker, '[data-action="picker-group"][data-value="umlBehavior"]');
    await clickOn(picker, '[data-action="picker-type"][data-value="UMLUseCaseDiagram"]');
    await clickOn(picker, '[data-action="picker-create"]');
    picker.close();
    await sleep(500);
    assert.deepEqual(await W(app, `M.elementsWhere(a.activeDoc().project, (e) => M.isDiagram(e)).map((d) => d._type)`), ['UMLUseCaseDiagram'], 'the new project holds just the chosen diagram');
    assert.equal(await W(app, 'w.state.docs.length'), 1, 'still one project');
    assert.notEqual(await W(app, 'a.activeDoc().id'), id, "Don't save: replaced by the new project");
    assert.equal(await W(app, 'a.activeDoc().dirty'), false);
    await noErrorPopup(app, 'replace');
  } },
  { group: 'Projects and tabs', name: 'ruler: shown top and left, View › Show › Ruler hides it (real clicks)', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showRulers: true }), 1)`);
    await sleep(200);
    const rulers = () => app.main.eval(`(() => { const s = (q) => { const e = document.querySelector(q); const r = e?.getBoundingClientRect(); return e && r.width > 4 && r.height > 4 && getComputedStyle(e).display !== 'none' ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null; }; const c = document.querySelector('.canvas-scroll').getBoundingClientRect(); return { h: s('.ruler-h'), v: s('.ruler-v'), corner: s('.ruler-corner'), canvas: [Math.round(c.left), Math.round(c.top)] }; })()`);
    const on = await rulers();
    assert.ok(on.h && on.v && on.corner, `rulers shown ${JSON.stringify(on)}`);
    assert.ok(on.h[3] < 40 && on.v[2] < 40 && on.h[1] + on.h[3] <= on.canvas[1] + 1 && on.v[0] + on.v[2] <= on.canvas[0] + 1, `along the top and left of the canvas ${JSON.stringify(on)}`);
    assert.ok(await app.main.eval(`(() => { const c = document.querySelector('.ruler-h'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) ink++; return ink > 50; })()`), 'the horizontal ruler has ticks drawn');
    const toggle = async () => {
      const since = await now(app);
      await app.main.click('[data-menu="view"]');
      const menu = await menuWindow(app, since);
      let p = await menu.center('[data-id="submenu:show"]');
      await menu.realClick(p.x, p.y);
      await menu.waitFor(`Boolean(document.querySelector('.popup-menu[data-level="1"] [data-id="rulers"]'))`, { timeout: 3000 });
      await sleep(150);
      p = await menu.center('[data-id="rulers"]');
      await menu.realClick(p.x, p.y);
      menu.close();
      await sleep(500);
    };
    await toggle();
    assert.equal(await W(app, 'w.state.settings.showRulers'), false, 'View › Show › Rulers turns them off');
    const off = await rulers();
    assert.deepEqual([off.h, off.v, off.corner], [null, null, null], 'the rulers are gone');
    assert.ok(off.canvas[1] < on.canvas[1] && off.canvas[0] < on.canvas[0], 'the canvas takes their place');
    await toggle();
    assert.equal(await W(app, 'w.state.settings.showRulers'), true, 'and on again');
    await noErrorPopup(app, 'rulers');
  } },
  { group: 'Projects and tabs', name: 'grid: grows with the zoom, one step (×5) finer/coarser outside 0.5×–2.5×, a darker line every 5 cells, all faint, snapping follows (real keyboard and Ctrl+wheel)', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showGrid: true, snapToGrid: true, gridSize: 10 }), 1)`);
    const measure = () => app.main.eval(`(() => { const p = document.querySelector('#view-host pattern#grid-pattern'); const api = window.__myyoloworks.api; const zoom = window.__myyoloworks.actions.activeDoc().view.zoom[api.diagram()._id] ?? 100; const cell = api.view.gridStep(); const paths = [...p.querySelectorAll('path')]; return { zoom, cell, screen: Math.round(cell * zoom) / 100, width: Number(p.getAttribute('width')), snap: api.view.snap(13), darker: paths.length > 1 && paths[0].getAttribute('stroke') !== paths.at(-1).getAttribute('stroke'), faint: paths.every((x) => Number(x.getAttribute('stroke-opacity')) < 1 && Number(x.getAttribute('stroke-width')) * zoom / 100 <= 1.01) }; })()`);
    const at = {};
    for (const zoom of [40, 50, 60, 100, 200, 240, 260]) {
      // The zoom box in the toolbar, typed into like a user does.
      await clickOn(app.main, '#zoom-value');
      await app.main.eval(`(document.querySelector('#zoom-value').select(), 1)`);
      await app.main.type(String(zoom));
      await app.main.key('Enter');
      await sleep(350);
      at[zoom] = await measure();
      assert.equal(at[zoom].zoom, zoom, `zoom ${zoom} % from the zoom box`);
      assert.ok(at[zoom].width === at[zoom].cell * 5 && at[zoom].darker, `a darker line every 5 cells ${JSON.stringify(at[zoom])}`);
      assert.ok(at[zoom].faint, `the lines are faint: one pixel, see-through ${JSON.stringify(at[zoom])}`);
      assert.equal(at[zoom].snap, Math.round(13 / at[zoom].cell) * at[zoom].cell, `snapping follows the cell ${JSON.stringify(at[zoom])}`);
    }
    const cells = Object.fromEntries(Object.entries(at).map(([z, m]) => [z, m.cell]));
    assert.deepEqual(cells, { 40: 50, 50: 10, 60: 10, 100: 10, 200: 10, 240: 10, 260: 2 }, 'page cell: 10 from 50 % to 240 %, 50 below, 2 above');
    assert.ok(at[60].screen < at[100].screen && at[100].screen < at[200].screen, `the cell grows with the zoom on screen ${JSON.stringify(at)}`);
    for (const m of Object.values(at)) assert.ok(m.screen >= 5 - 0.01 && m.screen <= 25 + 0.01, `the screen cell stays between 0.5× and 2.5× ${JSON.stringify(m)}`);
    // Ctrl+wheel (real wheel) zooms in from 100 %: the grid grows with it.
    await W(app, `(a.setCanvasZoom(100), 1)`);
    await sleep(250);
    const p = await canvasPoint(app, 0.5, 0.5);
    await app.main.wheel(p.x, p.y, -120, 2);
    await sleep(350);
    const wheeled = await measure();
    assert.ok(wheeled.zoom > 100 && wheeled.screen > at[100].screen && wheeled.cell === 10, `Ctrl+wheel zooms in and the grid grows ${JSON.stringify(wheeled)}`);
    assert.ok(await app.main.eval(`(() => { const c = document.querySelector('.ruler-h'); return Boolean(c && c.width > 0); })()`) || !(await W(app, 'w.state.settings.showRulers')), 'the rulers follow the zoom');
    await W(app, `(a.setCanvasZoom(100), 1)`);
  } },

  { group: 'Projects and tabs', name: 'minimap: the visible-area box stays inside the frame at 100 %, 25 % and the bottom-right end, and follows the pointer when dragged (real mouse)', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showMinimap: true }), 1)`);
    const rect = () => app.main.eval(`(() => { const m = document.querySelector('.minimap'); const v = m.querySelector('.minimap-view'); const r = m.getBoundingClientRect(); const b = v.getBoundingClientRect(); const L = r.left + m.clientLeft; const T = r.top + m.clientTop; const sc = window.__myyoloworks.api.view.scroll; return { left: b.left - L, top: b.top - T, right: b.right - L, bottom: b.bottom - T, w: m.clientWidth, h: m.clientHeight, border: m.clientLeft, cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2, ratio: b.width / b.height, view: sc.clientWidth / sc.clientHeight, scroll: [sc.scrollLeft, sc.scrollTop] }; })()`);
    const inside = (r, where) => assert.ok(r.left >= -0.5 && r.top >= -0.5 && r.right <= r.w + 0.5 && r.bottom <= r.h + 0.5 && r.right - r.left >= 7.5 && r.bottom - r.top >= 7.5, `${where}: the view rectangle is inside the minimap ${JSON.stringify(r)}`);
    const place = async (zoom, where) => { await W(app, `(a.setCanvasZoom(${zoom}), 1)`); await sleep(250); await app.main.eval(`(() => { const sc = window.__myyoloworks.api.view.scroll; ${where === 'end' ? 'sc.scrollLeft = sc.scrollWidth; sc.scrollTop = sc.scrollHeight;' : 'sc.scrollLeft = 0; sc.scrollTop = 0;'} return 1; })()`); await sleep(300); return rect(); };
    const topLeft = await place(100, 'start');
    inside(topLeft, '100 % top-left');
    assert.ok(topLeft.border >= 1, 'the minimap has a visible frame');
    assert.ok(Math.abs(topLeft.ratio - topLeft.view) / topLeft.view < 0.15, `to scale ${JSON.stringify(topLeft)}`);
    inside(await place(25, 'start'), '25 %');
    inside(await place(100, 'end'), '100 % bottom-right');
    // A real drag inside the minimap (from where the sample opens): while dragging, the rectangle's centre follows the pointer.
    // Zoomed in, at the top-left: the rectangle is small and has room to move right and down.
    await freshSample(app);
    await sleep(300);
    const before = await place(200, 'start');
    const from = { x: before.cx, y: before.cy };
    await app.main.mouse('mouseMoved', from.x, from.y, { button: 'none' });
    await app.main.mouse('mousePressed', from.x, from.y);
    let to = from;
    for (let i = 1; i <= 8; i++) { to = { x: from.x + 2.5 * i, y: from.y + 1.5 * i }; await app.main.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left', buttons: 1, pointerType: 'mouse' }); await sleep(30); }
    await sleep(200);
    const during = await rect();
    await app.main.mouse('mouseReleased', to.x, to.y);
    await sleep(300);
    inside(during, 'while dragging');
    inside(await rect(), 'after the drag');
    assert.ok(Math.abs(during.cx - to.x) < 3 && Math.abs(during.cy - to.y) < 3, `the rectangle follows the pointer ${JSON.stringify({ from, to, during })}`);
    assert.ok(during.scroll[0] > before.scroll[0] && during.scroll[1] > before.scroll[1], `the canvas scrolled ${JSON.stringify([before.scroll, during.scroll])}`);
    await W(app, `(a.setCanvasZoom(100), 1)`);
    await noErrorPopup(app, 'minimap');
  } },

  // ───────────────────────── diagram background
  { group: 'Diagram background', name: 'Format › Diagram background…: pattern, cell size and colour → OK puts the pattern on the canvas, other diagrams unchanged, Ctrl+Z undoes, popup checked (Korean and English, real mouse)', async run(app) {
    await freshSample(app);
    const popupChecks = async (page, where) => {
      assert.deepEqual(await page.eval(POPUP_SCROLL_CHECK), [], `${where}: no scroll bars`);
      assert.equal(await page.eval(`(() => { const b = document.querySelector('.popup-body'); return Math.max(0, b.scrollHeight - b.clientHeight - 1); })()`), 0, `${where}: content fits`);
      assert.deepEqual(await page.eval(CLIP_CHECK), [], `${where}: nothing cut off`);
    };
    const diagram = await W(app, 'api.diagram()._id');
    const patterned = (id) => W(app, `(() => { const d = a.activeDoc().index.get(${JSON.stringify(id)}); return { kind: d.backgroundKind ?? '', pattern: d.backgroundPattern ?? '', color: d.backgroundPatternColor ?? '' }; })()`);
    const layer = () => app.main.eval(`(() => { const l = document.querySelector('#view-host .bg-layer'); return { pattern: Boolean(l?.querySelector('pattern')), html: (l?.innerHTML ?? '').length }; })()`);
    assert.equal((await layer()).pattern, false, 'no pattern at first');
    await runMenu(app, 'format', 'diagramBackground');
    let page = await app.popup('background');
    await expectPopupWindow(app, page, 'background');
    await popupChecks(page, 'background (default)');
    await clickOn(page, '[data-bg="backgroundKind"][data-value="pattern"]');
    await page.waitFor(`Boolean(document.querySelector('.bg-pattern'))`);
    await clickOn(page, '.bg-pattern[data-value="diagonal"]');
    await clickOn(page, '.bg-swatch[data-bg="backgroundPatternColor"][data-value="#90caf9"]');
    await sleep(200);
    await popupChecks(page, 'background (pattern)');
    assert.ok(await page.eval(`Boolean(document.querySelector('.bg-preview svg pattern'))`), 'the preview shows the pattern');
    await clickOn(page, '[data-action="background-apply"]');
    page.close();
    await sleep(500);
    assert.deepEqual(await patterned(diagram), { kind: 'pattern', pattern: 'diagonal', color: '#90caf9' }, 'the diagram has the pattern');
    assert.ok((await layer()).pattern, 'the canvas background layer draws the pattern');
    // Another diagram keeps its own (default) background.
    const other = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => M.isDiagram(e)).map((d) => d._id).find((id) => id !== ${JSON.stringify(diagram)})`);
    await app.main.eval(`(document.querySelector('#tabs [data-diagram-tab="${other}"]').scrollIntoView({ inline: 'nearest' }), 1)`);
    await clickOn(app.main, `#tabs [data-diagram-tab="${other}"]`);
    await sleep(400);
    assert.equal(await W(app, 'api.diagram()._id'), other);
    assert.equal((await layer()).pattern, false, 'the other diagram has no pattern');
    assert.equal((await patterned(other)).kind, '', 'and keeps its background');
    await app.main.eval(`(document.querySelector('#tabs [data-diagram-tab="${diagram}"]').scrollIntoView({ inline: 'nearest' }), 1)`);
    await clickOn(app.main, `#tabs [data-diagram-tab="${diagram}"]`);
    await sleep(400);
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('z', 2);
    await sleep(400);
    assert.equal((await patterned(diagram)).kind, '', 'Ctrl+Z: one undo step back to the default');
    assert.equal((await layer()).pattern, false, 'and the canvas follows');
    // The popup in English too.
    await W(app, `a.updateSettings({ language: 'en' })`);
    await sleep(300);
    try {
      await runMenu(app, 'format', 'diagramBackground');
      page = await app.popup('background');
      await popupChecks(page, 'background (en, default)');
      for (const kind of ['color', 'pattern', 'image']) {
        await clickOn(page, `[data-bg="backgroundKind"][data-value="${kind}"]`);
        await sleep(200);
        await popupChecks(page, `background (en, ${kind})`);
      }
      await clickOn(page, '[data-action="close"]');
      page.close();
    } finally {
      await W(app, `a.updateSettings({ language: 'ko' })`);
    }
    assert.equal((await patterned(diagram)).kind, '', 'Cancel changes nothing');
    await noErrorPopup(app, 'diagram background');
  } },
  { group: 'Diagram background', name: 'editor panel › background (nothing selected): colour + 50 % opacity → PNG export has alpha ≈ 128 in empty areas (real mouse and keyboard)', async run(app) {
    await freshSample(app);
    await W(app, `(a.select([]), w.state.explorer = [], 1)`);
    await sleep(300);
    const section = '#editors [data-bg-target]';
    if (!(await app.main.eval(`Boolean(document.querySelector('${section}'))`))) await clickOn(app.main, '#editors [data-editor-toggle="diagramBackground"]');
    await app.main.waitFor(`Boolean(document.querySelector('${section} [data-bg="backgroundKind"][data-value="color"]'))`, { message: 'the 배경 section of the diagram options' });
    await clickOn(app.main, `${section} [data-bg="backgroundKind"][data-value="color"]`);
    await sleep(300);
    await clickOn(app.main, `${section} .bg-swatch[data-bg="backgroundColor"][data-value="#e3f2fd"]`);
    await sleep(300);
    await clickOn(app.main, `${section} input[type="number"][data-bg-input="backgroundColorOpacity"]`);
    await app.main.eval(`(document.querySelector('${section} input[type="number"][data-bg-input="backgroundColorOpacity"]').select(), 1)`);
    await app.main.type('50');
    await app.main.key('Enter');
    await app.main.key('Tab');
    await sleep(400);
    const fields = await W(app, `(() => { const d = api.diagram(); return [d.backgroundKind, d.backgroundColor, d.backgroundColorOpacity]; })()`);
    assert.deepEqual(fields, ['color', '#e3f2fd', 50], 'colour at 50 %');
    const file = path.join(tempDir('bg-png'), 'half.png');
    // "With background" (not the transparent option, which leaves the background out): no white underlay any more.
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], a.exportImage({ format: 'png', transparent: false, area: 'content', scale: 1, quality: 90 }).then(() => 1))`);
    const bytes = await waitFile(file);
    const pixel = await app.main.eval(`(async () => { const img = new Image(); img.src = 'data:image/png;base64,${bytes.toString('base64')}'; await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return [...x.getImageData(2, 2, 1, 1).data]; })()`);
    assert.ok(Math.abs(pixel[3] - 128) <= 8, `an empty corner is half transparent ${JSON.stringify(pixel)}`);
    assert.ok(pixel[2] > pixel[0], `in the chosen blue ${JSON.stringify(pixel)}`);
    await W(app, '(a.undo(), a.undo(), a.undo(), 1)');
    await noErrorPopup(app, 'background export');
  } },

  // ───────────────────────── bottom panel: problems
  { group: 'Problems panel', name: 'bottom panel on and off: title row button, Ctrl+J, × button and the status bar count (real mouse and keyboard)', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showBottomPanel: true }), 1)`);
    await sleep(300);
    const shown = () => app.main.eval(`(() => { const p = document.querySelector('#bottom-panel'); const r = p.getBoundingClientRect(); return { on: getComputedStyle(p).display !== 'none' && r.height > 40, pressed: document.querySelector('#menubar [data-command="bottomPanel"]').getAttribute('aria-pressed'), setting: window.__myyoloworks.state.settings.showBottomPanel }; })()`);
    const expect = async (on, how) => { await sleep(300); const s = await shown(); assert.deepEqual([s.on, s.setting, s.pressed], [on, on, String(on)], `${how}: ${JSON.stringify(s)}`); };
    await expect(true, 'shown by default');
    assert.ok(await app.main.eval(`(() => { const g = document.querySelector('#menubar .title-panel-toggles'); const min = document.querySelector('[data-window="minimize"]'); const order = [...document.querySelector('#menubar').children].map((el) => el.className.split(' ')[0]); return g.nextElementSibling === min.parentElement && g.getBoundingClientRect().right <= min.getBoundingClientRect().left + 1 && order.indexOf('app-brand') < order.lastIndexOf('menubar-item') && order.lastIndexOf('menubar-item') < order.indexOf('app-brand-project') && [...g.querySelectorAll('[data-command]')].map((b) => b.dataset.command).join() === 'leftPanel,bottomPanel,rightPanel'; })()`), 'title row: brand · Home…Help · project · panel toggles (left, bottom, right) · minimize');
    assert.ok(await app.main.eval(`(() => { const p = document.querySelector('#bottom-panel').getBoundingClientRect(); const c = document.querySelector('.canvas-scroll').getBoundingClientRect(); return p.top >= c.bottom - 1; })()`), 'under the canvas');
    await clickOn(app.main, '#menubar [data-command="bottomPanel"]');
    await expect(false, 'the toolbar button hides it');
    await clickOn(app.main, '#menubar [data-command="bottomPanel"]');
    await expect(true, 'and shows it');
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('j', 2);
    await expect(false, 'Ctrl+J hides it');
    await app.main.key('j', 2);
    await expect(true, 'Ctrl+J shows it');
    await clickOn(app.main, '#bottom-panel .problems-header [data-command="bottomPanel"]');
    await expect(false, 'the × closes it');
    // Folded, the panel keeps its tab strip; the tab unfolds it.
    const folded = await app.main.eval(`(() => { const p = document.querySelector('#bottom-panel'); const tab = p.querySelector('.bottom-tabbar .bottom-tab'); const r = tab?.getBoundingClientRect(); return { tab: Boolean(tab && r.height > 15 && r.width > 40), text: tab?.textContent.trim(), height: Math.round(p.getBoundingClientRect().height) }; })()`);
    assert.ok(folded.tab && /문제|Problems/.test(folded.text) && folded.height < 40, `the tabs stay visible when folded: ${JSON.stringify(folded)}`);
    await clickOn(app.main, '#bottom-panel .bottom-tabbar .bottom-tab');
    await expect(true, 'the tab unfolds it');
    await clickOn(app.main, '#bottom-panel .problems-header [data-command="bottomPanel"]');
    await expect(false, 'folded again');
    await app.main.waitFor(`Boolean(document.querySelector('#statusbar [data-problems-open]'))`, { timeout: 4000, message: 'the status bar counts the problems' });
    await clickOn(app.main, '#statusbar [data-problems-open]');
    await expect(true, 'the status bar count opens it');
    await noErrorPopup(app, 'bottom panel toggle');
  } },
  { group: 'Problems panel', name: 'problems panel: duplicate names, duplicate columns and missing primary keys appear within 1.5 s, a click goes to the diagram and view, badge, undo clears them (real mouse and keyboard)', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showBottomPanel: true }), 1)`);
    const rows = (rule) => app.main.eval(`[...document.querySelectorAll('#bottom-panel .problem-row[data-problem]')].filter((r) => r.querySelector('.cell.rule code')?.textContent === ${JSON.stringify(rule)}).map((r) => ({ key: r.dataset.problem, name: r.querySelector('.cell.el b')?.textContent, msg: r.querySelector('.cell.msg').textContent }))`);
    const waitRows = async (rule, test, message) => { const end = Date.now() + 1500 + 600; let got = []; while (Date.now() < end) { got = await rows(rule); if (test(got)) return got; await sleep(100); } throw new Error(`${message} ${JSON.stringify(got)}`); };
    const quickEdit = async (name, edit) => {
      const v = await viewAt(app, name);
      await app.main.realClick(v.x, v.y, { clickCount: 2 });
      await app.main.waitFor(`Boolean(document.querySelector('.text-editor'))`, { message: `the quick edit box opens on ${name}` });
      await edit();
      await app.main.key('Enter', 2);
      await sleep(200);
      return v;
    };
    // A class renamed to the name of another one.
    const dupBefore = (await rows('name-duplicate')).length;
    const customer = await quickEdit('Customer', async () => { await app.main.eval(`(() => { const e = document.querySelector('.text-editor'); const end = e.value.indexOf('\\n'); e.setSelectionRange(0, end < 0 ? e.value.length : end); return 1; })()`); await app.main.type('Order'); });
    const dup = await waitRows('name-duplicate', (r) => r.length > dupBefore && r.some((x) => x.name === 'Order'), 'a duplicate-name problem appears');
    assert.ok(dup.some((x) => /Order/.test(x.msg) || x.name === 'Order'), JSON.stringify(dup));
    await app.main.waitFor(`[...document.querySelectorAll('.problem-badge[data-problem-view]')].some((b) => { const v = window.__myyoloworks.domain.M.findView(window.__myyoloworks.api.diagram(), b.dataset.problemView); return v?.model && window.__myyoloworks.actions.activeDoc().index.get(v.model.$ref)?.name === 'Order'; })`, { timeout: 3000, message: 'a "!" badge on a view named Order' });
    // Clicking the row (from another diagram) opens the diagram with the view selected.
    const classDiagram = await W(app, 'api.diagram()._id');
    await openTypeByTabs(app, 'UMLUseCaseDiagram');
    const row = dup.find((x) => x.name === 'Order' && x.key.includes(customer.model)) ?? dup.at(-1);
    await clickOn(app.main, `#bottom-panel .problem-row[data-problem="${row.key}"]`);
    await sleep(500);
    assert.equal(await W(app, 'api.diagram()._id'), classDiagram, 'the row opens the diagram of the element');
    const picked = await W(app, `({ views: w.state.selection.ids.map((id) => M.findView(api.diagram(), id)).filter(Boolean).map((v) => a.activeDoc().index.get(v.model?.$ref)?.name), explorer: w.state.explorer.map((id) => a.activeDoc().index.get(id)?.name) })`);
    assert.ok(picked.views.includes('Order') && picked.explorer.includes('Order'), `and selects its view and element ${JSON.stringify(picked)}`);
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('z', 2);
    await waitRows('name-duplicate', (r) => r.length === dupBefore, 'Ctrl+Z: the problem goes away');
    // ERD: a duplicate column, then a missing primary key.
    await openTypeByTabs(app, 'ERDDiagram');
    const colBefore = (await rows('column-name-duplicate')).length;
    await quickEdit('customer', async () => {
      const line = await app.main.eval(`(() => { const e = document.querySelector('.text-editor'); const lines = e.value.split('\\n'); e.setSelectionRange(e.value.length, e.value.length); return lines.find((l) => /:/.test(l) && !/^PK /.test(l)) ?? lines.at(-1); })()`);
      await app.main.type(`\n${line}`);
    });
    await waitRows('column-name-duplicate', (r) => r.length > colBefore, 'a duplicate column appears');
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('z', 2);
    await waitRows('column-name-duplicate', (r) => r.length === colBefore, 'Ctrl+Z: the duplicate column problem goes away');
    const pkBefore = (await rows('entity-no-primary-key')).length;
    await quickEdit('customer', async () => {
      const at = await app.main.eval(`(() => { const e = document.querySelector('.text-editor'); const i = e.value.search(/(^|\\n)PK /); const at = i < 0 ? -1 : i + (e.value[i] === '\\n' ? 1 : 0); if (at >= 0) e.setSelectionRange(at, at + 3); return at; })()`);
      assert.ok(at >= 0, 'the entity has a PK column');
      await app.main.key('Delete');
    });
    await waitRows('entity-no-primary-key', (r) => r.length > pkBefore && r.some((x) => x.name === 'customer'), 'a missing primary key appears');
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('z', 2);
    await waitRows('entity-no-primary-key', (r) => r.length === pkBefore, 'Ctrl+Z: it goes away');
    await noErrorPopup(app, 'problems');
  } },
  { group: 'Problems panel', name: 'dragging the problems panel splitter changes its height, kept for the next start (real mouse)', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showBottomPanel: true, bottomHeight: 180 }), 1)`);
    await sleep(300);
    const height = () => app.main.eval(`Math.round(document.querySelector('#bottom-panel').getBoundingClientRect().height)`);
    const before = await height();
    const split = await app.main.center('[data-split="bottom"]');
    await app.main.drag(split, { x: split.x, y: split.y - 90 }, 12);
    await sleep(400);
    const after = await height();
    assert.ok(after > before + 60, `taller ${before} → ${after}`);
    const saved = await W(app, 'w.state.settings.bottomHeight');
    assert.ok(Math.abs(saved - after) <= 40, `the height is a setting (${saved})`);
    await sleep(300);
    await app.quit();
    await app.launch();
    await afterStart(app);
    await freshSample(app);
    assert.equal(await W(app, 'w.state.settings.bottomHeight'), saved, 'kept after a restart');
    assert.ok(Math.abs(await height() - after) <= 2, 'drawn at that height');
    await W(app, `(a.updateSettings({ bottomHeight: 180 }), 1)`);
  } },

  // ───────────────────────── toolbar
  { group: 'Toolbar', name: 'every button has a tooltip, one row, all icons differ', async run(app) {
    await freshSample(app);
    const missing = await app.main.eval(`[...document.querySelectorAll('#menubar button, #toolbar button, #toolbar input, #tabs button, #left-panel button, #right-panel .panel-header button, #right-panel .explorer-tools button, #editor-tabs button, #statusbar button, .diagram-tabs button')].filter((b) => !(b.title || '').trim()).map((b) => b.outerHTML.slice(0, 90))`);
    assert.deepEqual(missing, []);
    const rows = await app.main.eval(`new Set([...document.querySelectorAll('#toolbar .tool-button')].map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.top + r.height / 2); })).size`);
    assert.equal(rows, 1, 'one row');
    const icons = await app.main.eval(`[...document.querySelectorAll('#toolbar [data-command]')].filter((b) => b.dataset.command !== 'language' && !b.matches('.split-arrow')).map((b) => b.dataset.command + '|' + (b.querySelector('svg')?.innerHTML ?? ''))`);
    const seen = new Map();
    const dupes = [];
    for (const entry of icons) {
      const [command, svg] = [entry.slice(0, entry.indexOf('|')), entry.slice(entry.indexOf('|') + 1)];
      if (seen.has(svg)) dupes.push(`${seen.get(svg)} = ${command}`);
      else seen.set(svg, command);
    }
    assert.deepEqual(dupes, [], 'no two toolbar buttons share an icon');
    assert.ok(icons.length >= 25, `${icons.length} toolbar buttons`);
  } },
  { group: 'Toolbar', name: 'about button: version, build info and author', async run(app) {
    await closePopups(app);
    await app.main.click('#toolbar [data-command="about"]');
    const page = await app.popup('about');
    await expectPopupWindow(app, page, 'about');
    const text = await page.eval(`document.querySelector('.popup').innerText`);
    assert.match(text, /SHKWON\(knix008@naver\.com\)/);
    assert.doesNotMatch(text, /©|저작권|Copyright/, 'no copyright line');
    assert.match(text, new RegExp(VERSION.replace(/\./g, '\\.')));
    assert.match(text, /빌드|Build/);
    assert.match(text, /Tauri/);
    page.close();
    await closePopups(app);
  } },
  { group: 'Toolbar', name: 'the theme button picks a different random theme each time', async run(app) {
    const seen = new Set();
    let previous = await W(app, 'w.state.settings.theme');
    for (let i = 0; i < 6; i++) {
      await app.main.click('#toolbar [data-command="theme"]');
      await sleep(150);
      const theme = await W(app, 'w.state.settings.theme');
      assert.notEqual(theme, previous);
      seen.add(theme);
      previous = theme;
    }
    assert.ok(seen.size >= 4, `${seen.size} different themes`);
    assert.match(await app.main.eval(`document.querySelector('#statusbar').textContent`), new RegExp(await app.main.eval(`(async () => (await import('/src/themes.js')).themeName(window.__myyoloworks.state.settings.theme, 'ko'))()`)), 'the status bar names the theme');
  } },
  { group: 'Toolbar', name: 'theme drop-down (a menu, not a window, no submenus): custom theme and settings on top, dark in 2 columns, light in 2 columns below, on screen, a pick applies', async run(app) {
    await closePopups(app);
    let since = await now(app);
    await app.main.click('#toolbar [data-command="themeMenu"]');
    let page = await menuWindow(app, since);
    const info = await page.eval(`(() => {
      const ids = [...document.querySelectorAll('.popup-menu[data-level="0"] .menu-item')].map((i) => i.dataset.id);
      const grids = [...document.querySelectorAll('.menu-grid')].map((g) => { const items = [...g.querySelectorAll('.menu-item')]; const rects = items.map((i) => i.getBoundingClientRect()); const lefts = [...new Set(rects.map((r) => Math.round(r.left)))]; return { label: g.getAttribute('aria-label'), cols: [...new Set(rects.map((r) => Math.round(r.left) + ':' + Math.round(r.width)))].sort().join(' '), checks: [...new Set(items.map((i) => Math.round(i.querySelector('.menu-check').getBoundingClientRect().left)))].sort().join(' '), count: items.length, swatches: items.filter((i) => i.querySelector('.theme-swatch i')).length, lefts: lefts.length, downFirst: Math.round(rects[0].left) === Math.round(rects[1].left) && rects[1].top > rects[0].top, top: g.getBoundingClientRect().top, second: items[1].dataset.id }; });
      const m = document.querySelector('.popup-menu').getBoundingClientRect();
      const x = window.screenX + m.left; const y = window.screenY + m.top;
      return { ids, grids, submenus: document.querySelectorAll('.has-sub').length, onScreen: x >= screen.availLeft - 1 && y >= screen.availTop - 1 && x + m.width <= screen.availLeft + screen.availWidth + 1 && y + m.height <= screen.availTop + screen.availHeight + 1, inWindow: m.bottom <= innerHeight + 1 && m.right <= innerWidth + 1 };
    })()`);
    assert.deepEqual(info.ids.slice(0, 2), ['custom:theme-custom', 'custom:theme-custom-settings'], 'custom theme and its settings on top');
    assert.equal(info.submenus, 0, 'no submenus');
    assert.equal(await page.eval(`document.querySelectorAll('.popup-head, .picker-column').length`), 0, 'a menu, not a window with a title');
    assert.equal(info.grids.length, 2, 'dark and light');
    const [dark, light] = info.grids;
    assert.ok(/다크|Dark/.test(dark.label) && /라이트|Light/.test(light.label), JSON.stringify(info.grids));
    for (const g of info.grids) {
      assert.equal(g.count, 20);
      assert.equal(g.swatches, 20, 'every theme row shows its colours');
      assert.equal(g.lefts, 2, `two columns: ${JSON.stringify(g)}`);
      assert.ok(g.downFirst, 'filled top to bottom');
    }
    assert.ok(light.top > dark.top, 'light below dark');
    assert.equal(light.cols, dark.cols, `dark and light columns line up (left:width): ${JSON.stringify(info.grids)}`);
    assert.equal(light.checks, dark.checks, 'the check marks line up');
    assert.ok(info.onScreen && info.inWindow, `the menu stays on the screen: ${JSON.stringify(info)}`);
    await clickOn(page, `[data-id="${dark.second}"]`);
    page.close();
    // Applying a theme redraws the whole window: wait for it rather than a fixed pause.
    await app.main.waitFor(`window.__myyoloworks.state.settings.theme === ${JSON.stringify(dark.second.slice('custom:theme:'.length))}`, { timeout: 5000, message: 'the picked theme is applied' });
    // The custom theme's settings: the Settings window, Appearance › Custom (its colour editor).
    since = await now(app);
    await app.main.click('#toolbar [data-command="themeMenu"]');
    page = await menuWindow(app, since);
    await clickOn(page, '[data-id="custom:theme-custom-settings"]');
    page.close();
    const settings = await app.popup('settings');
    await settings.waitFor(`(() => { const sec = document.querySelector('[data-theme-section="custom"]'); const body = sec?.closest('.popup-body, .tab-body, .settings-body') ?? document.scrollingElement; if (!sec || !document.querySelector('[data-custom-color]')) return false; const r = sec.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()`, { timeout: 5000, message: 'Settings opens at the custom theme section' });
    settings.close();
    await closePopups(app);
    await W(app, `a.updateSettings({ theme: 'light' })`);
  } },
  { group: 'Toolbar', name: 'text is readable in every theme (real on-screen contrast)', async run(app) {
    await freshSample(app);
    const v = await viewAt(app, 'Customer');
    await W(app, `(a.select([${JSON.stringify(v.id)}]), 1)`);
    const ids = await app.main.eval(`(async () => { const m = await import('/src/themes.js'); return m.THEMES.map((t) => t.id); })()`);
    const problems = [];
    for (const id of ids) {
      await W(app, `a.updateSettings({ theme: '${id}' })`);
      await sleep(60);
      const bad = await app.main.eval(`(() => {
        // rgb()/rgba() are 0–255; color(srgb r g b / a) (what color-mix() computes to) is 0–1.
        const rgb = (c) => { const n = (c.match(/[\\d.]+/g) || []).map(Number); if (!c.startsWith('color(')) return n.slice(0, 4); const v = n.slice(0, 3).map((x) => x * 255); return n.length > 3 ? [...v, n[3]] : v; };
        const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        const bg = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length === 3 || c[3] > 0.9) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
        const out = [];
        for (const el of document.querySelectorAll('.menubar-item span, .panel-header span, .tool-item span, .stencil-toggle span, .diagram-tabs .page-tab span, .status-item span, .tab-name, .tree-name, .editor-tab span, .prop-label span')) {
          if (!el.textContent.trim() || !el.getClientRects().length) continue;
          const fg = rgb(getComputedStyle(el).color);
          const a = lum(fg); const b = lum(bg(el));
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 3) out.push((el.className || el.parentElement.className) + ' "' + el.textContent.trim().slice(0, 20) + '" ' + ratio.toFixed(2));
        }
        return out.slice(0, 3);
      })()`);
      if (bad.length) problems.push(`${id}: ${bad.join(', ')}`);
    }
    await W(app, `a.updateSettings({ theme: 'light' })`);
    assert.equal(problems.length, 0, `low contrast: ${problems.join(' | ')}`);
  } },
  { group: 'Toolbar', name: 'language button: the UK flag in Korean, the Korean flag in English (same size)', async run(app) {
    await W(app, `a.updateSettings({ language: 'ko' })`);
    await sleep(200);
    const flag = () => app.main.eval(`document.querySelector('[data-command="language"] svg').innerHTML.includes('012169') ? 'uk' : document.querySelector('[data-command="language"] svg').innerHTML.includes('cd2e3a') ? 'kr' : '?'`);
    const flagSize = () => app.main.eval(`(() => { const f = document.querySelector('[data-command="language"] .flag'); const box = f.getBoundingClientRect(); return [Math.round(box.width), Math.round(box.height)]; })()`);
    assert.equal(await flag(), 'uk');
    const ukSize = await flagSize();
    await app.main.click('#toolbar [data-command="language"]');
    await sleep(400);
    assert.equal(await W(app, 'w.state.settings.language'), 'en');
    assert.equal(await flag(), 'kr');
    assert.deepEqual(await flagSize(), ukSize, 'both flags are the same size');
    assert.match(await app.main.eval(`document.querySelector('[data-menu="file"]').textContent`), /File/);
    assert.match(await app.main.eval(`document.querySelector('#left-panel .panel-header').textContent`), /Toolbox/i);
    await app.main.click('#toolbar [data-command="language"]');
    await sleep(400);
    assert.match(await app.main.eval(`document.querySelector('[data-menu="file"]').textContent`), /파일/);
  } },
  { group: 'Toolbar', name: 'a toolbox tool shows pressed and in the status bar, Esc returns to the pointer', async run(app) {
    await freshProject(app);
    await app.main.click('#left-panel [data-tool="UMLInterface"]');
    await sleep(150);
    assert.equal(await W(app, 'w.state.tool?.id'), 'UMLInterface');
    assert.equal(await app.main.eval(`document.querySelector('#left-panel [data-tool="UMLInterface"]').getAttribute('aria-pressed')`), 'true');
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#statusbar .status-item.warn'))`), 'the status bar names the tool');
    assert.equal(await app.main.eval(`document.querySelector('#toolbar [data-command="tool:pointer"]').getAttribute('aria-pressed')`), 'false');
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('Escape');
    await sleep(150);
    assert.equal(await W(app, 'w.state.tool'), null, 'Esc goes back to the pointer');
    assert.equal(await app.main.eval(`document.querySelector('#toolbar [data-command="tool:pointer"]').getAttribute('aria-pressed')`), 'true');
  } },
  { group: 'Toolbar', name: 'zoom: −/+ buttons, typed value, Ctrl+mouse wheel, the status bar follows', async run(app) {
    await freshSample(app);
    const z = () => W(app, `a.activeDoc().view.zoom[api.diagram()._id] ?? 100`);
    await app.main.click('#toolbar [data-command="zoomIn"]');
    await sleep(200);
    assert.equal(await z(), 125);
    assert.equal(await app.main.eval(`document.querySelector('#zoom-value').value`), '125%');
    await app.main.eval(`(() => { const i = document.querySelector('#zoom-value'); i.value = '200'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(200);
    assert.equal(await z(), 200);
    assert.match(await app.main.eval(`document.querySelector('#status-zoom').textContent`), /^200%/);
    const p = await canvasPoint(app, 0.5, 0.5);
    await app.main.wheel(p.x, p.y, 240, 2);
    await sleep(300);
    assert.ok(await z() < 200, 'Ctrl+wheel zooms out');
    await app.main.click('#toolbar [data-command="fitPage"]');
    await sleep(200);
    assert.ok(await z() <= 100, 'fit the diagram');
    await W(app, `(a.setCanvasZoom(100), 1)`);
  } },

  { group: 'Toolbar', name: 'grid, ruler and minimap buttons: a press turns off, another on, pressed look, kept for the next start (real mouse)', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ showGrid: true, showRulers: true, showMinimap: true }), 1)`);
    await sleep(200);
    const state = () => app.main.eval(`({ grid: Boolean(document.querySelector('#view-host pattern#grid-pattern')), rulers: !document.querySelector('.canvas-view').classList.contains('no-rulers') && getComputedStyle(document.querySelector('.ruler-h')).display !== 'none', gridPressed: document.querySelector('#toolbar [data-command="grid"]').getAttribute('aria-pressed'), rulersPressed: document.querySelector('#toolbar [data-command="rulers"]').getAttribute('aria-pressed'), minimap: !document.querySelector('.minimap').hidden && getComputedStyle(document.querySelector('.minimap')).display !== 'none', minimapPressed: document.querySelector('#toolbar [data-command="minimap"]').getAttribute('aria-pressed'), tips: [document.querySelector('#toolbar [data-command="grid"]').title, document.querySelector('#toolbar [data-command="rulers"]').title, document.querySelector('#toolbar [data-command="minimap"]').title] })`);
    const on = await state();
    assert.deepEqual([on.grid, on.rulers, on.minimap, on.gridPressed, on.rulersPressed, on.minimapPressed], [true, true, true, 'true', 'true', 'true'], `both on ${JSON.stringify(on)}`);
    assert.deepEqual(on.tips, [await W(app, `w.t('action.grid')`), await W(app, `w.t('action.rulers')`), await W(app, `w.t('action.minimap')`)], 'tooltips');
    assert.ok(await app.main.eval(`(() => { const b = [...document.querySelectorAll('#toolbar [data-command]')]; const i = (c) => b.findIndex((x) => x.dataset.command === c); return i('grid') > i('fitPage') && i('rulers') === i('grid') + 1 && i('minimap') === i('rulers') + 1; })()`), 'after zoom / fit');
    await clickOn(app.main, '#toolbar [data-command="grid"]');
    await clickOn(app.main, '#toolbar [data-command="rulers"]');
    await clickOn(app.main, '#toolbar [data-command="minimap"]');
    await sleep(300);
    const off = await state();
    assert.deepEqual([off.grid, off.rulers, off.minimap, off.gridPressed, off.rulersPressed, off.minimapPressed], [false, false, false, 'false', 'false', 'false'], `both off ${JSON.stringify(off)}`);
    assert.deepEqual(await W(app, '[w.state.settings.showGrid, w.state.settings.showRulers, w.state.settings.showMinimap]'), [false, false, false]);
    await sleep(300);
    await app.quit();
    await app.launch();
    await afterStart(app);
    await freshSample(app);
    const restarted = await state();
    assert.deepEqual([restarted.grid, restarted.rulers, restarted.minimap, restarted.gridPressed, restarted.rulersPressed, restarted.minimapPressed], [false, false, false, 'false', 'false', 'false'], `still off after a restart ${JSON.stringify(restarted)}`);
    await clickOn(app.main, '#toolbar [data-command="grid"]');
    await clickOn(app.main, '#toolbar [data-command="rulers"]');
    await clickOn(app.main, '#toolbar [data-command="minimap"]');
    await sleep(300);
    const back = await state();
    assert.deepEqual([back.grid, back.rulers, back.minimap, back.gridPressed, back.rulersPressed, back.minimapPressed], [true, true, true, 'true', 'true', 'true'], `on again ${JSON.stringify(back)}`);
    await noErrorPopup(app, 'grid / rulers buttons');
  } },

  // ───────────────────────── menus
  ...MENUS.map((name) => ({ group: 'Menus', name: `menu "${name}": its own window, one row per item, icon + name, all visible`, async run(app) {
    if (!(await W(app, 'Boolean(a.activeDoc()) && !w.state.showStart'))) await freshSample(app);
    const title = await app.main.eval(`document.querySelector('[data-menu="${name}"] span').textContent`);
    let menu;
    let info;
    // A menu closes when it loses focus (as menus do): if something took the focus meanwhile, open it once more.
    for (let attempt = 0; attempt < 2 && !info; attempt++) {
      const since = await now(app);
      await app.main.click(`[data-menu="${name}"]`);
      menu = await menuWindow(app, since);
      await menu.waitFor(`document.querySelector('.popup-menu')?.getAttribute('aria-label') === ${JSON.stringify(title)}`);
      info = await menu.eval(`(() => { const items = [...document.querySelectorAll('.menu-item')]; return { count: items.length, lefts: [...new Set(items.map((i) => Math.round(i.getBoundingClientRect().left)))], noIcon: items.filter((i) => !i.querySelector('.menu-icon svg')).length, noLabel: items.filter((i) => !i.querySelector('.menu-label').textContent.trim()).length, fits: document.documentElement.scrollHeight <= innerHeight + 2 && document.documentElement.scrollWidth <= innerWidth + 2 }; })()`);
      try {
        await expectPopupWindow(app, menu, 'menu');
        assert.ok(await W(app, `document.querySelector('[data-menu="${name}"]').classList.contains('open')`), 'the menubar shows the open menu');
      } catch (error) {
        if (attempt) throw error;
        info = null;
        menu.close();
        await sleep(400);
      }
    }
    assert.ok(info.count >= 4, `${info.count} items`);
    assert.equal(info.lefts.length, 1, 'single column');
    assert.equal(info.noIcon, 0, 'every item has an icon');
    assert.equal(info.noLabel, 0, 'every item has a label');
    assert.ok(info.fits, 'the menu window shows every item');
    await menu.key('Escape');
    await sleep(300);
    menu.close();
  } })),
  { group: 'Menus', name: 'menus open beyond a small main window', async run(app) {
    const min = await W(app, 'w.state.minWidth');
    await resize(app, min, 600);
    await sleep(500);
    let popup;
    let main;
    // (A menu closes when something takes the focus away for a moment: open it once more then.)
    for (let attempt = 0; attempt < 3 && !popup; attempt++) {
      const since = await now(app);
      await app.main.click('[data-menu="file"]');
      const menu = await menuWindow(app, since);
      await sleep(300);
      const windows = (await app.windowInfo()).filter((w) => w.visible);
      main = windows.find((w) => w.owner === 0 && w.title === TITLE);
      popup = windows.find((w) => w.owner === main?.handle && w.title.startsWith('파일'));
      await menu.key('Escape');
      menu.close();
      await sleep(300);
    }
    await resize(app, 1480, 900);
    await sleep(300);
    assert.ok(popup, 'menu window');
    assert.ok(popup.bottom > main.bottom || popup.top < main.top, `menu ${popup.top}..${popup.bottom} goes beyond the window ${main.top}..${main.bottom}`);
  } },
  { group: 'Menus', name: 'submenu: View › Diagram colour scheme — opens beside its row on hover, closes on another row, picks Blueprint (real mouse)', async run(app) {
    await freshSample(app);
    const since = await now(app);
    await app.main.click('[data-menu="view"]');
    const menu = await menuWindow(app, since);
    try {
      const groups = await menu.eval(`[...document.querySelectorAll('.menu-item.has-sub')].map((i) => ({ id: i.dataset.id, arrow: Boolean(i.querySelector('.menu-check svg')) }))`);
      assert.ok(groups.length >= 4 && groups.every((g) => g.arrow), JSON.stringify(groups));
      // The pointer only rests on the row: no click.
      const row = await menu.center('[data-id="submenu:diagramTheme"]');
      await menu.mouse('mouseMoved', row.x - 30, row.y, { button: 'none' });
      await menu.mouse('mouseMoved', row.x, row.y, { button: 'none' });
      await menu.waitFor(`Boolean(document.querySelector('.popup-menu[data-level="1"]'))`, { timeout: 3000 });
      await sleep(200);
      const place = await menu.eval(`(() => { const main = document.querySelector('.popup-menu[data-level="0"]').getBoundingClientRect(); const row = document.querySelector('[data-id="submenu:diagramTheme"]').getBoundingClientRect(); const sub = document.querySelector('.popup-menu[data-level="1"]'); const r = sub.getBoundingClientRect(); return { head: sub.getAttribute('aria-label'), ids: [...sub.querySelectorAll('.menu-item')].map((i) => i.dataset.id), gap: r.left - main.right, dy: r.top - row.top, open: document.querySelector('[data-id="submenu:diagramTheme"]').classList.contains('open'), win: { w: innerWidth, h: innerHeight }, right: r.right, bottom: r.bottom }; })()`);
      assert.equal(place.head, '다이어그램 색 구성');
      assert.deepEqual(place.ids, ['diagramTheme:theme', 'diagramTheme:classic', 'diagramTheme:pastel', 'diagramTheme:blueprint', 'diagramTheme:dark', 'diagramThemeMore']);
      assert.ok(place.open && Math.abs(place.gap) < 8 && Math.abs(place.dy) < 14, `the submenu opens beside its row ${JSON.stringify(place)}`);
      assert.ok(place.right <= place.win.w && place.bottom <= place.win.h, `the menu window holds the submenu ${JSON.stringify(place)}`);
      // Resting on an ordinary row of the parent closes it again.
      const plain = await menu.center('.popup-menu[data-level="0"] .menu-item:not(.has-sub):not([disabled])');
      await menu.mouse('mouseMoved', plain.x, plain.y, { button: 'none' });
      await menu.waitFor(`!document.querySelector('.popup-menu[data-level="1"]')`, { timeout: 3000 });
      // Open again, move into it and pick 청사진.
      await menu.mouse('mouseMoved', row.x, row.y, { button: 'none' });
      await menu.waitFor(`Boolean(document.querySelector('.popup-menu[data-level="1"] [data-id="diagramTheme:blueprint"]'))`, { timeout: 3000 });
      await sleep(200);
      const leaf = await menu.center('[data-id="diagramTheme:blueprint"]');
      await menu.mouse('mouseMoved', leaf.x - 40, leaf.y, { button: 'none' });
      await menu.realClick(leaf.x, leaf.y);
    } finally {
      menu.close();
    }
    await sleep(500);
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'blueprint');
    await W(app, `(a.updateSettings({ diagramTheme: 'classic' }), 1)`);
    await noErrorPopup(app, 'submenu');
  } },
  { group: 'Menus', name: 'BPMN simulation: Tools › Simulate BPMN process (real clicks) → play to the end, 100-run analysis, close', async run(app) {
    await freshProject(app, 'bpmn');
    await sleep(400);
    // Opened once by hand: the command toggles, and runMenu's retry could switch it off again.
    const since = await now(app);
    await clickOn(app.main, '[data-menu="tools"]');
    const menu = await menuWindow(app, since);
    await clickOn(menu, '[data-id="bpmnSimulate"]');
    menu.close();
    await app.main.waitFor(`Boolean(document.querySelector('.sim-bar'))`, { timeout: 4000, message: 'the simulation bar' });
    await clickOn(app.main, '[data-sim="play"]');
    await app.main.waitFor(`/완료/.test(document.querySelector('[data-sim-status]')?.textContent ?? '')`, { timeout: 15000, message: 'the run completes' });
    await clickOn(app.main, '[data-sim="analyse"]');
    await sleep(400);
    assert.match(await app.main.eval(`document.querySelector('[data-sim-status]').textContent`), /완료 100 · 교착 0/);
    await clickOn(app.main, '[data-sim="close"]');
    await sleep(300);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('.sim-bar'))`), false);
    await noErrorPopup(app, 'bpmn simulation');
  } },
  { group: 'Menus', name: 'submenu: mind map node context menu › Add related — opens on hover and adds a child node (real mouse)', async run(app) {
    await freshProject(app, 'mindmap');
    await sleep(400);
    const nodes = () => W(app, 'api.diagram().ownedViews.length');
    const before = await nodes();
    const point = await app.main.eval(`(() => { const g = [...document.querySelectorAll('#view-host [data-view]')].find((e) => e.getBoundingClientRect().width > 40); const r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const since = await now(app);
    await app.main.realClick(point.x, point.y, { button: 'right' });
    const menu = await menuWindow(app, since);
    try {
      const row = await menu.center('[data-id^="submenu:related"]');
      // A real pointer arrives at the row by moving (a menu opening under a resting pointer opens nothing).
      await menu.mouse('mouseMoved', row.x - 30, row.y, { button: 'none' });
      await menu.mouse('mouseMoved', row.x, row.y, { button: 'none' });
      await menu.waitFor(`Boolean(document.querySelector('.popup-menu[data-level="1"] [data-id="custom:rel:childNode"]'))`, { timeout: 3000 });
      await sleep(200);
      const leaf = await menu.center('[data-id="custom:rel:childNode"]');
      await menu.realClick(leaf.x, leaf.y);
    } finally {
      menu.close();
    }
    await sleep(600);
    assert.ok(await nodes() > before, 'a child node was added');
    await noErrorPopup(app, 'mind map submenu');
  } },
  { group: 'Menus', name: 'keyboard: ↓ moves, Enter runs (Edit › Select all), Esc closes', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, '(a.select([]), 1)');
    let since;
    let menu;
    // A menu closes when it loses the focus (another window popping up meanwhile): then it is opened once more.
    for (let attempt = 0; attempt < 3; attempt++) {
      since = await now(app);
      await app.main.click('[data-menu="edit"]');
      menu = await menuWindow(app, since);
      let focused = null;
      for (let i = 0; i < 20 && focused !== 'selectAll'; i++) {
        await menu.key('ArrowDown');
        focused = await menu.eval(`document.activeElement?.dataset.id ?? null`);
        assert.ok(focused && !(await menu.eval(`document.activeElement.disabled`)), 'only enabled items get the focus');
      }
      assert.equal(focused, 'selectAll');
      const open = await W(app, `w.state.openMenu === 'edit'`);
      if (open || attempt === 2) { await menu.key('Enter'); menu.close(); break; }
      menu.close();
      await closePopups(app);
    }
    await sleep(400);
    assert.equal(await W(app, 'w.state.selection.ids.length'), await W(app, 'api.diagram().ownedViews.length'), 'Enter ran "select all"');
    since = await now(app);
    await app.main.click('[data-menu="edit"]');
    menu = await menuWindow(app, since);
    await menu.key('Escape');
    menu.close();
    await sleep(400);
    const shown = (await app.windowInfo()).filter((w) => w.visible && w.title.startsWith('편집 —'));
    assert.deepEqual(shown, [], 'Esc closes the menu window');
    assert.equal(await W(app, 'w.state.openMenu'), null);
  } },
  { group: 'Menus', name: 'menu item: Model › Statistics → confirmation popup (real clicks)', async run(app) {
    await freshProject(app, 'classModel');
    const since = await now(app);
    await app.main.click('[data-menu="model"]');
    const menu = await menuWindow(app, since);
    await menu.click('[data-id="statistics"]');
    menu.close();
    const page = await app.popup('confirm');
    await expectPopupWindow(app, page, 'confirm');
    const text = await page.eval(`document.querySelector('.popup').innerText`);
    assert.match(text, /클래스: 3/, text);
    await page.click('[data-action="choice"][data-value="ok"]');
    page.close();
    // The window goes once its hide effect has played.
    for (let i = 0; i < 25 && await app.hasPopup('confirm'); i++) await sleep(200);
    assert.equal(await app.hasPopup('confirm'), false, 'closed');
  } },

  // ───────────────────────── context menus
  { group: 'Context menus', name: 'a menu per target (class, relation, several, empty canvas, explorer, diagram tab, toolbox, status bar, start page), an icon on every item', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, '(a.select([]), 1)');
    const person = await viewAt(app, '사람');
    const node = await contextMenuAt(app, person, 'class');
    const edgePoint = await W(app, `(() => { const v = api.view; const e = api.diagram().ownedViews.find((x) => x._type === 'UMLGeneralizationView'); const pts = v.ctx.routes.get(e._id).points; const i = Math.max(1, Math.floor(pts.length / 2)); const m = { x: (pts[i - 1].x + pts[i].x) / 2, y: (pts[i - 1].y + pts[i].y) / 2 }; const r = v.stage.getBoundingClientRect(); const s = v.toStage(m); return { x: r.left + s.x, y: r.top + s.y }; })()`);
    await sleep(600);
    const edge = await contextMenuAt(app, edgePoint, 'relationship');
    const student = await viewAt(app, '학생');
    await W(app, `(a.select([${JSON.stringify(person.id)}, ${JSON.stringify(student.id)}]), 1)`);
    await sleep(150);
    const multi = await contextMenuAt(app, student, 'several');
    await W(app, '(a.select([]), 1)');
    const canvas = await contextMenuAt(app, await emptyCanvasPoint(app), 'canvas');
    await W(app, `(api.explorer.expanded.add(a.activeDoc().project.ownedElements[0]._id), api.explorer.renderTree(), 1)`);
    await sleep(200);
    const element = await contextMenuAt(app, await treeRow(app, '과목'), 'explorer');
    const diagramTab = await contextMenuAt(app, await app.main.center('#tabs .tab[data-diagram-tab]'), 'diagram tab');
    const toolbox = await contextMenuAt(app, await app.main.center('#left-panel .panel-header'), 'toolbox');
    const status = await contextMenuAt(app, await app.main.center('#statusbar .status-notice'), 'status bar');
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(300);
    const startPoint = await app.main.eval(`(() => { const r = document.querySelector('.start-hero p').getBoundingClientRect(); const x = r.left + 20; const y = r.top + r.height / 2; const e = document.elementFromPoint(x, y); return { x, y, at: e?.outerHTML.slice(0, 80) }; })()`);
    assert.ok(/start|<p/.test(startPoint.at), `the start page is under the pointer (${startPoint.at})`);
    const start = await contextMenuAt(app, startPoint, 'start page');
    await W(app, '(a.showStartPage(false), 1)');
    await screenSettled(app);
    const all = [node, edge, multi, canvas, element, diagramTab, toolbox, status, start].map((m) => m.ids);
    assert.equal(new Set(all).size, all.length, `every target has its own menu:\n${all.join('\n')}`);
    assert.match(node.ids, /custom:edit.*submenu:related.*deleteFromModel/, 'class: edit, related elements, delete from model');
    assert.match(node.head, /사람/, 'the class menu is titled with the class');
    assert.match(edge.ids, /submenu:lineStyle/, 'relationship: line style');
    assert.match(multi.ids, /submenu:align/, 'several: align');
    assert.match(canvas.ids, /quickAddHere/, 'canvas: quick add');
    assert.match(element.ids, /custom:rename.*custom:codegen/, 'explorer: rename, generate code');
    assert.match(diagramTab.ids, /custom:rename.*custom:select.*prevDiagram.*nextDiagram/, 'diagram tab: rename, show in the explorer, previous / next');
    assert.doesNotMatch(diagramTab.ids, /closeDiagram|closeTab/, 'diagram tab: nothing to close (every diagram has a tab)');
    assert.match(start.ids, /shuffleBackground/, `start page: background (${start.head}: ${start.ids})`);
    await noErrorPopup(app, 'context menus');
  } },

  // ───────────────────────── popups
  ...[
    ['settings', `w.run('settings')`],
    ['about', `w.run('about')`],
    ['find', `w.run('find')`],
    ['validation', `w.popups.open('validation', { title: '검증', problems: [{ id: '', severity: 'warning', name: 'a', message: { ko: '경고', en: 'warning' } }] })`],
    ['codegen', `w.run('generateCode')`],
    ['textimport', `w.run('importText')`],
    ['image', `w.run('exportImage')`],
    ['print', `w.run('print')`],
    ['iconpicker', `w.popups.open('iconpicker', {})`],
    ['diagramtheme', `w.run('diagramThemeMore')`],
    ['recent', `w.run('recent')`],
    ['confirm', `w.run('statistics')`],
    ['error', `a.showError('error.unexpected', new Error('테스트 오류'), 'e2e')`],
    ['requirements', `w.run('requirements')`],
    ['tracematrix', `w.run('traceMatrix')`],
    ['document', `w.run('generateDocument')`],
    ['baselines', `w.run('baselines')`],
    ['compare', `import('/src/domain/diff.js').then((d) => { const tab = a.activeDoc(); const old = JSON.parse(JSON.stringify(tab.project)); const classes = M.elementsWhere(old, (e) => e._type === 'UMLClass'); classes[0].name = 'Renamed'; classes[1].documentation = 'changed'; return w.popups.open('compare', { name: 'Baseline', subtitle: 'e2e', diff: d.compareModels(old, tab.project, { language: 'ko' }), canRestore: true }); })`],
  ].map(([kind, js]) => ({ group: 'Popups', name: `"${kind}": own OS window, fixed size, no scrolling, icon + title, aligned, nothing cut, movable`, async run(app) {
    await freshSample(app);
    await W(app, `(${js}, 1)`);
    const page = await app.popup(kind);
    await sleep(kind === 'codegen' || kind === 'print' ? 900 : 350);
    const { popup } = await expectPopupWindow(app, page, kind);
    assert.deepEqual(await page.eval(ALIGN_CHECK), [], `${kind}: controls and buttons line up`);
    assert.deepEqual(await page.eval(CLIP_CHECK), [], `${kind}: nothing cut off`);
    const tabs = await page.eval(`[...document.querySelectorAll('.tabs .tab[data-value]')].map((t) => t.dataset.value)`);
    if (tabs.length) {
      const nav = await page.eval(`(() => { const n = document.querySelector('.tabs .tabs-nav'); if (!n) return null; const r = n.getBoundingClientRect(); const strip = document.querySelector('.tabs-strip'); return { overflow: strip.scrollWidth > strip.clientWidth + 1, shown: getComputedStyle(n).display !== 'none', right: document.querySelector('.tabs').getBoundingClientRect().right - r.right, buttons: n.querySelectorAll('.tabs-scroll').length, scrollbar: strip.offsetHeight - strip.clientHeight }; })()`);
      assert.ok(nav && nav.scrollbar === 0, `${kind}: no scroll bar on the tabs ${JSON.stringify(nav)}`);
      if (nav.overflow) assert.ok(nav.shown && nav.buttons === 2 && nav.right < 16, `${kind}: tabs that do not fit get < > at the right end ${JSON.stringify(nav)}`);
      else assert.equal(nav.shown, false, `${kind}: every tab fits, so no < > ${JSON.stringify(nav)}`);
    }
    for (const tab of tabs) {
      await page.eval(`document.querySelector('.tabs .tab[data-value="${tab}"]').click(); 1`);
      await sleep(tab === 'font' ? 600 : 150);
      assert.deepEqual(await page.eval(POPUP_SCROLL_CHECK), [], `${kind} › ${tab}: no scroll bars`);
      const over = await page.eval(`(() => { const b = document.querySelector('.popup-body'); return Math.max(0, b.scrollHeight - b.clientHeight - 1); })()`);
      assert.equal(over, 0, `${kind} › ${tab}: content fits (${over}px too tall)`);
      assert.deepEqual(await page.eval(ALIGN_CHECK), [], `${kind} › ${tab}: controls and buttons line up`);
      assert.deepEqual(await page.eval(CLIP_CHECK), [], `${kind} › ${tab}: nothing cut off`);
    }
    // Moved with its title bar (OS drag region) — here: the window can be placed anywhere.
    await page.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_position', { label: 'popup-${kind}', value: { Logical: { x: 20, y: 20 } } }).then(() => 1)`);
    await sleep(250);
    const moved = (await app.windowInfo()).find((w) => w.handle === popup.handle);
    assert.ok(Math.abs(moved.left - popup.left) > 5 || Math.abs(moved.top - popup.top) > 5, 'moved');
    page.close();
    await closePopups(app);
    await sleep(200);
    for (let i = 0; i < 25 && await app.hasPopup(kind); i++) await sleep(200);
    assert.equal(await app.hasPopup(kind), false, `${kind}: the window is gone after closing`);
  } })),

  // ───────────────────────── diagrams (real mouse)
  { group: 'Diagram', name: 'toolbox: draw a class and type its name → drag a generalization (real mouse)', async run(app) {
    await freshProject(app);
    for (const [name, fy] of [['Animal', 0.25], ['Dog', 0.7]]) {
      await app.main.click('#left-panel [data-tool="UMLClass"]');
      const p = await canvasPoint(app, 0.2, fy);
      await app.main.realClick(p.x, p.y);
      await app.main.waitFor(`Boolean(document.querySelector('.text-editor'))`, { message: 'the name editor opens' });
      await app.main.type(name);
      await app.main.key('Enter', 2);
      await sleep(250);
    }
    assert.ok(await elementNamed(app, 'Animal') && await elementNamed(app, 'Dog'), 'both classes named');
    assert.ok(await app.main.eval(`document.querySelector('.canvas-svg').textContent.includes('Animal')`), 'drawn with its name');
    await app.main.click('#left-panel [data-tool="UMLGeneralization"]');
    const dog = await viewAt(app, 'Dog');
    const animal = await viewAt(app, 'Animal');
    await app.main.drag({ x: dog.x, y: dog.y }, { x: animal.x, y: animal.y }, 16);
    await sleep(300);
    const gen = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLGeneralization').map((g) => [g.source.$ref, g.target.$ref])`);
    assert.deepEqual(gen, [[dog.model, animal.model]]);
    assert.equal(await W(app, 'w.state.tool'), null, 'the tool goes back to the pointer');
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#explorer .tree-row .tree-name'))`) && await treeRow(app, 'Dog'), 'the model explorer lists the new class');
    await noErrorPopup(app, 'create');
  } },
  { group: 'Diagram', name: 'dragging from the toolbox to the canvas puts one element there (real mouse)', async run(app) {
    await freshProject(app);
    const tile = await app.main.eval(`(() => { const t = document.querySelector('#left-panel .tool-item[data-tool="UMLEnumeration"]'); t.scrollIntoView({ block: 'nearest' }); const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, draggable: t.draggable }; })()`);
    assert.equal(tile.draggable, false, 'tools use the pointer, not HTML5 drag (which the desktop window takes for files)');
    const at = await canvasPoint(app, 0.5, 0.4);
    await app.main.drag(tile, at, 20);
    await sleep(400);
    const placed = await W(app, `(() => { const views = api.diagram().ownedViews; const v = views.at(-1); const b = api.view.boxOf(v._id); const p = api.view.toPage(${at.x}, ${at.y}); return { count: views.length, type: v._type, dx: Math.abs(b.x - p.x), dy: Math.abs(b.y - p.y), ghost: Boolean(document.querySelector('.stencil-ghost')) }; })()`);
    assert.equal(placed.count, 1, 'exactly one (the click after the drag adds none)');
    assert.equal(placed.type, 'UMLEnumerationView');
    assert.ok(placed.dx < 25 && placed.dy < 25, `placed where dropped ${JSON.stringify(placed)}`);
    assert.equal(placed.ghost, false, 'the drag picture is gone');
    await app.main.key('Escape');
    await noErrorPopup(app, 'drop tool');
  } },
  { group: 'Diagram', name: 'a drag is one undo step (Ctrl+Z / Ctrl+Y), snaps to the grid, arrow keys move (real mouse)', async run(app) {
    await freshSample(app);
    const v = await viewAt(app, 'Payable');
    const steps = await W(app, 'a.activeDoc().history.undoStack.length');
    await app.main.drag({ x: v.x, y: v.y }, { x: v.x + 47, y: v.y + 31 });
    await sleep(300);
    const after = await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)})`);
    assert.equal(after.left % 10, 0, 'snapped to the 10 px grid');
    assert.notEqual(after.left, v.box.x);
    assert.equal(await W(app, 'a.activeDoc().history.undoStack.length'), steps + 1, 'one undo step');
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('z', 2);
    await sleep(250);
    assert.equal(await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)}).left`), v.box.x, 'Ctrl+Z');
    await app.main.key('y', 2);
    await sleep(250);
    assert.equal(await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)}).left`), after.left, 'Ctrl+Y');
    await W(app, `(a.select([${JSON.stringify(v.id)}]), 1)`);
    await app.main.key('ArrowRight');
    await sleep(200);
    assert.equal(await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)}).left`), after.left + 10, 'nudged by one grid step');
    await noErrorPopup(app, 'move');
  } },
  { group: 'Diagram', name: 'quick edit: a double click edits name, stereotype, attributes and operations as text (real double click)', async run(app) {
    await freshProject(app, 'classModel');
    const v = await viewAt(app, '과목');
    await app.main.realClick(v.x, v.y, { clickCount: 2 });
    await app.main.waitFor(`Boolean(document.querySelector('.text-editor.multi'))`, { message: 'the quick edit box opens' });
    await app.main.eval(`(() => { const e = document.querySelector('.text-editor'); e.value = '«entity» Lecture\\n--\\n-title: String\\n+credits: int = 3\\n--\\n+enroll(student: 학생): boolean {query}'; return 1; })()`);
    await app.main.key('Enter', 2);
    await sleep(300);
    const lecture = await elementNamed(app, 'Lecture');
    assert.ok(lecture, 'renamed');
    assert.equal(lecture.stereotype, 'entity');
    assert.deepEqual(lecture.attributes.map((x) => [x.name, x.visibility, x.defaultValue ?? '']), [['title', 'private', ''], ['credits', 'public', '3']]);
    assert.equal(lecture.operations[0].name, 'enroll');
    assert.equal(lecture.operations[0].isQuery, true);
    assert.equal(lecture.operations[0].parameters[0].type.$ref, (await elementNamed(app, '학생'))._id, '학생 became a reference to the class');
    assert.match(await app.main.eval(`document.querySelector('.canvas-svg').textContent`), /Lecture.*title.*enroll/s, 'drawn');
    assert.equal(await app.main.eval(`document.querySelector('#editors [data-field="name"]').value`), 'Lecture', 'the property editor follows');
    await noErrorPopup(app, 'quick edit');
  } },
  { group: 'Diagram', name: 'model explorer: a click selects and shows properties, a drop on the diagram adds a view and its relations (real mouse)', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(() => { const d = api.diagram(); d.ownedViews = []; a.activeDoc().touch(); api.view.update(); return 1; })()`);
    await W(app, `(api.explorer.expanded.add(a.activeDoc().project.ownedElements[0]._id), api.explorer.renderTree(), 1)`);
    await sleep(200);
    const row = await treeRow(app, '과목');
    await app.main.realClick(row.x, row.y);
    await sleep(300);
    assert.deepEqual(await W(app, 'w.state.explorer'), [(await elementNamed(app, '과목'))._id], 'selected in the explorer');
    assert.equal(await app.main.eval(`document.querySelector('#editors [data-field="name"]').value`), '과목', 'its properties are shown');
    for (const name of ['사람', '학생']) {
      const from = await treeRow(app, name);
      assert.ok(from, `${name} row`);
      const target = await canvasPoint(app, 0.3, name === '사람' ? 0.2 : 0.6);
      await app.main.drag(from, target, 14);
      await sleep(400);
    }
    const kinds = await W(app, `api.diagram().ownedViews.map((v) => v._type).sort()`);
    assert.deepEqual(kinds, ['UMLClassView', 'UMLClassView', 'UMLGeneralizationView']);
    await noErrorPopup(app, 'explorer drop');
  } },
  { group: 'Diagram', name: 'Delete removes from the diagram only, Ctrl+Delete also from the model after a confirmation popup', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(a.updateSettings({ confirmDelete: true }), 1)`);
    const v = await viewAt(app, '과목');
    await app.main.realClick(v.x, v.y);
    await sleep(300);
    await app.main.key('Delete');
    await sleep(300);
    assert.ok(await elementNamed(app, '과목'), 'still in the model');
    assert.equal(await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)})`), null, 'gone from the diagram');
    await W(app, '(a.undo(), 1)');
    await W(app, `(a.select([${JSON.stringify(v.id)}]), document.querySelector('.canvas-scroll').focus(), 1)`);
    await app.main.key('Delete', 2);
    const page = await app.popup('confirm');
    await expectPopupWindow(app, page, 'confirm');
    assert.match(await page.eval(`document.querySelector('.confirm-items').textContent`), /과목/, 'names what will be deleted');
    await page.click('[data-action="choice"][data-value="delete"]');
    page.close();
    await sleep(400);
    assert.equal(await elementNamed(app, '과목'), null, 'gone from the model');
    assert.equal(await treeRow(app, '과목'), null, 'and from the explorer');
  } },
  { group: 'Diagram', name: 'every diagram kind: every toolbox tool draws without error', async run(app) {
    await freshProject(app);
    app.main.errors.length = 0;
    const types = await W(app, 'Object.keys(w.domain.DIAGRAM_TYPES)');
    assert.ok(types.length >= 20, `${types.length} diagram types`);
    const report = [];
    for (const type of types) report.push(...await W(app, `(() => {
      const out = [];
      const type = ${JSON.stringify(type)};
      // A project per type: one project with every diagram would make each later drawing slower.
      for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true });
      a.newProject('blank');
      a.addDiagram(type);
      if (api.diagram()?._type !== type) return [type + ': not opened'];
      let i = 0;
      for (const [, , , tools] of w.domain.toolboxFor(type)) for (const tool of tools) {
        if (tool.kind !== 'node' || /Pin$/.test(tool.type)) continue;
        const r = a.createNodeAt(tool, { x: 40 + (i % 6) * 210, y: 40 + Math.floor(i / 6) * 180, w: 0, h: 0 });
        api.view?.finishEdit?.(true);
        i += 1;
        if (!r?.view) out.push(type + ':' + tool.id);
      }
      if (!document.querySelectorAll('.canvas-svg [data-view]').length) out.push(type + ': nothing drawn');
      return out;
    })()`));
    assert.deepEqual(report, []);
    assert.deepEqual(app.main.errors, [], 'no exceptions');
    await noErrorPopup(app, 'all tools');
  } },
  { group: 'Diagram', name: 'sequence: draw a message between lifelines (real mouse)', async run(app) {
    await freshProject(app, 'sequence');
    const count = await W(app, `api.diagram().ownedViews.filter((v) => v._type === 'UMLMessageView').length`);
    await app.main.click('#left-panel [data-tool="message:asynchCall"]');
    const a1 = await viewAt(app, '클라이언트', 0.5, 190);
    const b1 = await viewAt(app, '서버', 0.5, 190);
    await app.main.drag({ x: a1.x, y: a1.y }, { x: b1.x, y: b1.y }, 12);
    await sleep(300);
    assert.equal(await W(app, `api.diagram().ownedViews.filter((v) => v._type === 'UMLMessageView').length`), count + 1, 'a new message');
    await noErrorPopup(app, 'message');
  } },

  // ───────────────────────── every diagram type, drawn with the real mouse
  drawCase('UML structure (class, package, object, composite structure, component, deployment, profile)', ['UMLClassDiagram', 'UMLPackageDiagram', 'UMLObjectDiagram', 'UMLCompositeStructureDiagram', 'UMLComponentDiagram', 'UMLDeploymentDiagram', 'UMLProfileDiagram']),
  drawCase('UML behaviour 1 (use case, activity, state, sequence)', ['UMLUseCaseDiagram', 'UMLActivityDiagram', 'UMLStatechartDiagram', 'UMLSequenceDiagram']),
  drawCase('UML behaviour 2 (communication, timing, interaction overview, information flow)', ['UMLCommunicationDiagram', 'UMLTimingDiagram', 'UMLInteractionOverviewDiagram', 'UMLInformationFlowDiagram']),
  drawCase('ER, flowchart, data flow, 4 SysML kinds', ['ERDDiagram', 'FCFlowchartDiagram', 'DFDDiagram', 'SysMLRequirementDiagram', 'SysMLBlockDefinitionDiagram', 'SysMLInternalBlockDiagram', 'SysMLParametricDiagram']),
  drawCase('BPMN, C4, mind map, wireframe, AWS, Azure, GCP', ['BPMNDiagram', 'C4Diagram', 'MMMindmapDiagram', 'WFWireframeDiagram', 'AWSDiagram', 'AzureDiagram', 'GCPDiagram']),
  drawCase('new kinds 1 (network, Gantt, WBS, timeline, ArchiMate)', ['NetworkDiagram', 'GanttDiagram', 'WBSDiagram', 'TimelineDiagram', 'ArchiMateDiagram']),
  drawCase('new kinds 2 (JSON, YAML, EBNF, regex)', ['JSONDiagram', 'YAMLDiagram', 'EBNFDiagram', 'RegexDiagram']),
  drawCase('new kinds 3 (user story map, customer journey map)', ['UserStoryMapDiagram', 'CustomerJourneyDiagram']),
  { group: 'Diagram kinds', name: 'with many diagrams the tabs stay on one row and ‹ › scroll them in a narrow window; the new diagram window offers all 40 kinds (real mouse)', async run(app) {
    await freshSample(app);
    const count = await app.main.eval(`import('/src/domain/toolbox.js').then((m) => m.DIAGRAM_TABS.flatMap((g) => g[3]).length)`);
    assert.equal(count, 40, 'every diagram type is in a group of the popup');
    const min = await W(app, 'w.state.minWidth');
    await resize(app, min, 700);
    await sleep(700);
    try {
      const row = () => app.main.eval(`(() => { const t = document.querySelector('#tabs'); const s = t.querySelector('.tab-strip'); const tops = new Set([...t.querySelectorAll('.tab')].map((c) => Math.round(c.getBoundingClientRect().top))); return { overflow: t.classList.contains('overflow'), lines: tops.size, scroll: s.scrollLeft, height: t.getBoundingClientRect().height }; })()`);
      const before = await row();
      assert.ok(before.overflow && before.lines === 1 && before.height < 44, `the sample's tabs stay on one row at ${min}px and show ‹ › ${JSON.stringify(before)}`);
      await clickOn(app.main, '#tabs [data-tab-scroll="1"]');
      await sleep(250);
      const right = await row();
      assert.ok(right.scroll > before.scroll, `› scrolls the tabs ${before.scroll} → ${right.scroll}`);
      await clickOn(app.main, '#tabs [data-tab-scroll="-1"]');
      await sleep(250);
      assert.ok((await row()).scroll < right.scroll, '‹ scrolls them back');
      // The last group can still be reached in the popup and its diagram added.
      await addDiagramWithPicker(app, 'RegexDiagram');
      assert.equal((await row()).lines, 1, 'still one row');
    } finally {
      await resize(app, 1480, 900);
      await sleep(400);
    }
    await noErrorPopup(app, 'tab overflow');
  } },

  // ───────────────────────── requirements, traceability, baselines, documents, XMI, PlantUML
  { group: 'New features', name: 'requirements list (Model › Requirements): changing a status in the list changes the model, sort and search (real mouse and keyboard)', async run(app) {
    await freshSample(app);
    await runMenu(app, 'model', 'requirements');
    const page = await app.popup('requirements');
    await expectPopupWindow(app, page, 'requirements');
    const total = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'SysMLRequirement').length`);
    assert.ok(total >= 3, `${total} requirements in the sample`);
    assert.equal(await page.eval(`document.querySelectorAll('.req-table tbody tr').length`), Math.min(total, 13), 'a row per requirement');
    const first = await page.eval(`(() => { const s = document.querySelector('.req-table tbody select[data-req-field="status"]'); return { id: s.dataset.id, value: s.value, last: s.selectedIndex === s.options.length - 1 }; })()`);
    // Keyboard on the focused list box (as Tab + ↓ does): the next status.
    await page.eval(`(document.querySelector('.req-table tbody select[data-req-field="status"][data-id="${first.id}"]').focus(), 1)`);
    await page.key(first.last ? 'ArrowUp' : 'ArrowDown');
    await sleep(400);
    const status = await W(app, `a.activeDoc().index.get(${JSON.stringify(first.id)}).status`);
    assert.notEqual(status, first.value, `the status changed in the model (${first.value} → ${status})`);
    assert.equal(await page.eval(`document.querySelector('select[data-req-field="status"][data-id="${first.id}"]').value`), status, 'the list shows it');
    await clickOn(page, '.req-table thead [data-action="req-sort"][data-value="name"]');
    await sleep(200);
    const names = await page.eval(`[...document.querySelectorAll('.req-table tbody .req-name')].map((c) => c.textContent)`);
    assert.deepEqual(names, [...names].sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' })), 'sorted by name');
    await clickOn(page, '.req-search input');
    await page.type(names[0]);
    await sleep(300);
    assert.ok(await page.eval(`document.querySelectorAll('.req-table tbody tr').length`) < Math.min(total, 13) || total === 1, 'the search narrows the list');
    // Undo in the main window: the list follows.
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('z', 2);
    await sleep(400);
    assert.equal(await W(app, `a.activeDoc().index.get(${JSON.stringify(first.id)}).status`), first.value, 'Ctrl+Z restores the status');
    const csv = path.join(tempDir('req'), 'requirements.csv');
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(csv)}], 1)`);
    await clickOn(page, '[data-action="req-export"]');
    assert.match((await waitFile(csv)).toString('utf8'), /REQ|요구/, 'CSV export');
    await clickOn(page, '[data-action="close"]');
    page.close();
    await noErrorPopup(app, 'requirements');
  } },
  { group: 'New features', name: 'trace matrix (Model › Trace matrix): a cell click adds a relation, Ctrl+Z removes it (real mouse)', async run(app) {
    await freshSample(app);
    await runMenu(app, 'model', 'traceMatrix');
    const page = await app.popup('tracematrix');
    await expectPopupWindow(app, page, 'tracematrix');
    assert.ok(await page.eval(`document.querySelectorAll('.trace-table tbody tr').length > 1`), 'the matrix has rows');
    // A relationship kind is needed to edit: pick the first one with the keyboard.
    await page.eval(`(document.querySelector('select[data-trace="relationType"]').focus(), 1)`);
    await page.key('ArrowDown');
    await page.waitFor(`!document.querySelector('[data-action="trace-cell"][aria-disabled="true"]')`, { timeout: 5000, message: 'cells become editable' });
    const type = await page.eval(`document.querySelector('select[data-trace="relationType"]').value`);
    assert.ok(type, 'a relationship kind is chosen');
    const count = () => W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === ${JSON.stringify(type)}).length`);
    const before = await count();
    const cell = await page.eval(`(() => { const b = [...document.querySelectorAll('.trace-table td.cell:not(.filled) [data-action="trace-cell"]')][0]; return b ? { row: b.dataset.row, col: b.dataset.col } : null; })()`);
    assert.ok(cell, 'an empty cell');
    const selector = `[data-action="trace-cell"][data-row="${cell.row}"][data-col="${cell.col}"]`;
    await clickOn(page, selector);
    await sleep(500);
    assert.equal(await count(), before + 1, `clicking the cell creates a ${type}`);
    await page.waitFor(`document.querySelector('${selector}').closest('td').classList.contains('filled')`, { timeout: 4000, message: 'the cell shows the new relationship' });
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('z', 2);
    await sleep(500);
    assert.equal(await count(), before, 'Ctrl+Z removes it again');
    await page.waitFor(`!document.querySelector('${selector}').closest('td').classList.contains('filled')`, { timeout: 4000, message: 'and the matrix follows' });
    await clickOn(page, selector);
    await sleep(400);
    await clickOn(page, selector);
    await sleep(400);
    assert.equal(await count(), before, 'clicking a filled cell deletes the relationship');
    await clickOn(page, '[data-action="close"]');
    page.close();
    await noErrorPopup(app, 'trace matrix');
  } },
  { group: 'New features', name: 'baselines (Model › Baselines): create → rename a class → "changed" in the comparison → restore (real mouse and keyboard)', async run(app) {
    await freshSample(app);
    await runMenu(app, 'model', 'baselines');
    let page = await app.popup('baselines');
    await expectPopupWindow(app, page, 'baselines');
    await clickOn(page, '[data-bl-text="name"]');
    await page.type('기준선 E2E');
    await clickOn(page, '[data-bl-action="create"]');
    await page.waitFor(`document.querySelectorAll('.baseline-row').length === 1`, { timeout: 5000, message: 'the baseline is listed' });
    assert.match(await page.eval(`document.querySelector('.baseline-row b').textContent`), /기준선 E2E/);
    await clickOn(page, '[data-action="close"]');
    page.close();
    // The hiding window still catches clicks (and the menu reopening it would attach to it).
    await popupGone(app, 'baselines');
    // Rename a class with the quick edit (real double click, first line only).
    const v = await viewAt(app, 'Customer');
    await app.main.realClick(v.x, v.y, { clickCount: 2 });
    await app.main.waitFor(`Boolean(document.querySelector('.text-editor'))`, { message: 'the quick edit box opens' });
    await app.main.eval(`(() => { const e = document.querySelector('.text-editor'); const end = e.value.indexOf('\\n'); e.setSelectionRange(0, end < 0 ? e.value.length : end); return 1; })()`);
    await app.main.type('Client');
    await app.main.key('Enter', 2);
    await sleep(300);
    assert.equal((await elementNamed(app, 'Client'))?._id, v.model, 'renamed');
    await runMenu(app, 'model', 'baselines');
    page = await app.popup('baselines');
    await clickOn(page, '.baseline-row [data-bl-action="compare"]');
    page.close();
    page = await app.popup('compare');
    await expectPopupWindow(app, page, 'compare');
    const row = `.cmp-row[data-value="${v.model}"]`;
    await page.waitFor(`Boolean(document.querySelector('${row}.changed'))`, { timeout: 5000, message: 'the renamed class is listed as changed' });
    assert.match(await page.eval(`document.querySelector('.badge.warn').textContent`), /[1-9]/, 'the summary counts the change');
    await clickOn(page, row);
    await page.waitFor(`Boolean(document.querySelector('#cmp-detail [data-cmp-action="restore"]'))`);
    assert.match(await page.eval(`document.querySelector('#cmp-detail').textContent`), /Customer[\s\S]*Client/, 'before and after');
    await clickOn(page, '#cmp-detail [data-cmp-action="restore"]');
    await app.main.waitFor(`window.__myyoloworks.actions.activeDoc().index.get(${JSON.stringify(v.model)}).name === 'Customer'`, { timeout: 5000, message: 'restored from the baseline' });
    await page.waitFor(`!document.querySelector('${row}.changed')`, { timeout: 5000, message: 'the comparison is up to date' });
    await clickOn(page, '[data-action="close"]');
    page.close();
    await noErrorPopup(app, 'baselines');
  } },
  { group: 'New features', name: 'compare with file (Model › Compare with file): changes since saving show as "changed"', async run(app) {
    await freshSample(app);
    const file = path.join(tempDir('compare'), 'before.myuml');
    fs.writeFileSync(file, await W(app, 'a.activeDoc().text()'));
    await W(app, `(a.change('op.edit', (p) => { M.elementsWhere(p, (e) => e.name === 'Order')[0].name = 'Purchase'; }), 1)`);
    await W(app, `(window.__myyoloworksOpenPicks = [${JSON.stringify(file)}], 1)`);
    await runMenu(app, 'model', 'compareFile');
    const page = await app.popup('compare');
    const id = (await elementNamed(app, 'Purchase'))._id;
    await page.waitFor(`Boolean(document.querySelector('.cmp-row.changed[data-value="${id}"]'))`, { timeout: 8000, message: 'the renamed element is changed' });
    await clickOn(page, '[data-action="close"]');
    page.close();
    await noErrorPopup(app, 'compare file');
  } },
  { group: 'New features', name: 'generate document (Tools › Generate document): Word (.docx) into a temporary folder → word/document.xml inside the ZIP (real mouse)', async run(app) {
    await freshSample(app);
    const dir = tempDir('document');
    const docx = path.join(dir, 'report.docx');
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(docx)}], 1)`);
    await runMenu(app, 'tools', 'generateDocument');
    // The first time, the document window is created from scratch (slow while the full suite runs);
    // if it is not up yet, choose the menu item once more (still through the real menu).
    let page = await app.popup('document', 20000).catch(async () => {
      await runMenu(app, 'tools', 'generateDocument');
      return app.popup('document', 30000);
    });
    await expectPopupWindow(app, page, 'document');
    await clickOn(page, '[data-doc-seg="format"][data-value="docx"]');
    await clickOn(page, '[data-doc-action="generate"]');
    page.close();
    const bytes = await waitFile(docx, 300);
    assert.equal(bytes.subarray(0, 2).toString('latin1'), 'PK', 'a ZIP');
    assert.ok(bytes.includes(Buffer.from('word/document.xml')) && bytes.includes(Buffer.from('[Content_Types].xml')), 'a Word document');
    // HTML too (the choice is remembered: HTML is picked again here).
    const html = path.join(dir, 'report.html');
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(html)}], 1)`);
    await runMenu(app, 'tools', 'generateDocument');
    page = await app.popup('document');
    assert.equal(await page.eval(`document.querySelector('[data-doc-seg="format"].active').dataset.value`), 'docx', 'the last format is remembered');
    await clickOn(page, '[data-doc-seg="format"][data-value="html"]');
    await clickOn(page, '[data-doc-action="generate"]');
    page.close();
    assert.match((await waitFile(html, 200)).toString('utf8'), /<html[\s\S]*<svg/i, 'an HTML document with the diagrams');
    await noErrorPopup(app, 'document');
  } },
  { group: 'New features', name: 'XMI (File › Export › XMI → Import › XMI): same diagram count and classes', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(a.addDiagram('UMLUseCaseDiagram'), a.addDiagram('UMLSequenceDiagram'), 1)`);
    const summary = () => W(app, `({ diagrams: M.allDiagrams(a.activeDoc().project).length, classes: M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLClass').map((e) => e.name).sort() })`);
    const before = await summary();
    const file = path.join(tempDir('xmi'), 'model.xmi');
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], 1)`);
    await runMenu(app, 'file', 'submenu:exportTo', 'exportXmi');
    const text = (await waitFile(file, 80)).toString('utf8');
    assert.match(text, /<xmi:XMI[\s\S]*uml:Model/, 'an XMI file');
    assert.match(text, /EAStub|Enterprise Architect|xmi:Extension/, 'with the Enterprise Architect extension (diagrams)');
    await W(app, `(window.__myyoloworksOpenPicks = [${JSON.stringify(file)}], 1)`);
    await runMenu(app, 'file', 'submenu:importFrom', 'importXmi');
    // The project was changed (diagrams added): replacing it asks first.
    const ask = await app.popup('confirm', 4000).catch(() => null);
    if (ask) { await clickOn(ask, '[data-value="discard"]'); ask.close(); }
    await app.main.waitFor(`window.__myyoloworks.actions.activeDoc()?.path === null && /model/.test(window.__myyoloworks.actions.activeDoc().project.name ?? '') || window.__myyoloworks.state.docs.length === 1 && window.__myyoloworks.actions.activeDoc().path === null`, { timeout: 10000 });
    await sleep(400);
    assert.deepEqual(await summary(), before, 'the same diagrams and classes after the round trip');
    await noErrorPopup(app, 'xmi');
  } },
  { group: 'New features', name: 'PlantUML paste (Ctrl+V): @startgantt text → import window → Gantt diagram (real keyboard)', async run(app) {
    await freshProject(app);
    const saved = await app.main.eval(`window.__TAURI_INTERNALS__.invoke('clipboard_read').catch(() => '')`);
    const gantt = '@startgantt\n[Design] lasts 5 days\n[Build] lasts 10 days\n[Build] starts at [Design]\'s end\n[Release] happens at [Build]\'s end\n@endgantt';
    try {
      // The system clipboard can be busy for a moment (another program reading it): try again.
      await app.main.eval(`(async () => { for (let i = 0; ; i++) { try { await window.__TAURI_INTERNALS__.invoke('clipboard_write', { text: ${JSON.stringify(gantt)} }); return 1; } catch (error) { if (i >= 9) throw error; await new Promise((r) => setTimeout(r, 200)); } } })()`);
      await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
      await app.main.key('v', 2);
      const page = await app.popup('textimport');
      await page.waitFor(`document.querySelector('[data-draft="text"]').value.includes('@startgantt')`, { message: 'the pasted text is in the import window' });
      assert.equal(await page.eval(`document.querySelector('[data-draft-segment="format"].active').dataset.value`), 'plantuml');
      await clickOn(page, '[data-action="text-apply"]');
      page.close();
      await app.main.waitFor(`window.__myyoloworks.api.diagram()?._type === 'GanttDiagram'`, { timeout: 8000, message: 'a Gantt diagram opens' });
      assert.ok(await countOf(app, 'GanttTask') >= 2, 'with its tasks');
      assert.ok(await app.main.eval(`document.querySelector('.canvas-svg').textContent.includes('Build')`), 'drawn');
    } finally {
      if (saved) await app.main.eval(`window.__TAURI_INTERNALS__.invoke('clipboard_write', { text: ${JSON.stringify(saved)} }).then(() => 1)`).catch(() => {});
    }
    await noErrorPopup(app, 'paste PlantUML');
  } },
  { group: 'New features', name: 'PlantUML import window: all 21 examples of the drop-down (11 UML + Gantt, WBS, chronology, ArchiMate, nwdiag, JSON, YAML, EBNF, regex, Salt) + typed text, warnings in a popup (real mouse)', async run(app) {
    await freshProject(app);
    const importText = async (pick) => {
      // The last import window may still be going away: attaching to it gives "window closed".
      await popupGone(app, 'textimport');
      await W(app, `(w.run('importText'), 1)`);
      const page = await app.popup('textimport');
      await clickOn(page, '[data-draft-segment="format"][data-value="plantuml"]');
      await sleep(150);
      await pick(page);
      await page.waitFor(`!document.querySelector('[data-action="text-apply"]').disabled`);
      const diagrams = await W(app, 'M.allDiagrams(a.activeDoc().project).length');
      await clickOn(page, '[data-action="text-apply"]');
      page.close();
      await app.main.waitFor(`window.__myyoloworks.domain.M.allDiagrams(window.__myyoloworks.actions.activeDoc().project).length > ${diagrams}`, { timeout: 8000, message: 'a diagram is added' });
      await sleep(250);
      return W(app, 'api.diagram()._type');
    };
    const kinds = await (async () => { await W(app, `(w.run('importText'), 1)`); const page = await app.popup('textimport'); await clickOn(page, '[data-draft-segment="format"][data-value="plantuml"]'); await sleep(200); const list = await page.eval(`[...document.querySelectorAll('select[data-text-sample] option')].map((o) => o.value).filter(Boolean)`); await clickOn(page, '[data-action="close"]'); page.close(); await popupGone(app, 'textimport'); return list; })();
    assert.ok(kinds.length >= 21, `21 PlantUML examples in the dropdown ${JSON.stringify(kinds)}`);
    const got = {};
    for (const kind of kinds) got[kind] = await importText((page) => pickSample(page, kind));
    const typed = {
      wbs2: '@startwbs\n* Shop\n** Design\n*** Pages\n** Build\n@endwbs',
      json2: '@startjson\n{ "id": 1, "tags": ["a", "b"] }\n@endjson',
      mindmap2: '@startmindmap\n* Root\n** Child\n@endmindmap',
    };
    for (const [kind, text] of Object.entries(typed)) got[kind] = await importText(async (page) => { await clickOn(page, '[data-draft="text"]'); await page.type(text); });
    const expect = { class: 'UMLClassDiagram', sequence: 'UMLSequenceDiagram', usecase: 'UMLUseCaseDiagram', activity: 'UMLActivityDiagram', state: 'UMLStatechartDiagram', component: 'UMLComponentDiagram', deployment: 'UMLDeploymentDiagram', timing: 'UMLTimingDiagram', er: 'ERDDiagram', mindmap: 'MMMindmapDiagram', object: 'UMLObjectDiagram', gantt: 'GanttDiagram', wbs: 'WBSDiagram', chronology: 'TimelineDiagram', archimate: 'ArchiMateDiagram', nwdiag: 'NetworkDiagram', json: 'JSONDiagram', yaml: 'YAMLDiagram', ebnf: 'EBNFDiagram', regex: 'RegexDiagram', salt: 'WFWireframeDiagram', wbs2: 'WBSDiagram', json2: 'JSONDiagram', mindmap2: 'MMMindmapDiagram' };
    for (const [kind, type] of Object.entries(expect)) if (got[kind]) assert.equal(got[kind], type, `${kind} → ${type} ${JSON.stringify(got)}`);
    // Something the importer does not read is listed in a warnings popup (not dropped silently).
    await popupGone(app, 'textimport');
    await W(app, `(w.run('importText'), 1)`);
    const page = await app.popup('textimport');
    await clickOn(page, '[data-draft-segment="format"][data-value="plantuml"]');
    await clickOn(page, '[data-draft="text"]');
    await page.type('@startuml\n!include common.puml\nclass Warned\n@enduml');
    await clickOn(page, '[data-action="text-apply"]');
    page.close();
    const warnings = await app.popup('validation');
    assert.match(await warnings.eval(`document.querySelector('.popup').innerText`), /include/i, 'the warnings popup names the skipped line');
    assert.ok(await elementNamed(app, 'Warned'), 'the rest was imported');
    await clickOn(warnings, '[data-action="close"]');
    warnings.close();
    await noErrorPopup(app, 'PlantUML import');
  } },
  { group: 'New features', name: 'C++ reverse engineering: dropping .h/.cpp gives classes, inheritance and members', async run(app) {
    await freshProject(app);
    const dir = tempDir('cpp');
    const header = path.join(dir, 'shape.h');
    const source = path.join(dir, 'shape.cpp');
    fs.writeFileSync(header, 'namespace geo {\nclass Shape {\npublic:\n  virtual double area() const = 0;\nprotected:\n  int id;\n};\nclass Circle : public Shape {\npublic:\n  double area() const override;\nprivate:\n  double radius;\n};\n}\n');
    fs.writeFileSync(source, '#include "shape.h"\nnamespace geo {\ndouble Circle::area() const { return 3.14 * radius * radius; }\n}\n');
    await W(app, `a.handleDroppedPaths([${JSON.stringify(header)}, ${JSON.stringify(source)}]).then(() => 1)`);
    await app.main.waitFor(`Boolean([...window.__myyoloworks.actions.activeDoc().index.byId.values()].find((e) => e.name === 'Circle'))`, { timeout: 10000, message: 'the C++ classes are read' });
    const circle = await elementNamed(app, 'Circle');
    const shape = await elementNamed(app, 'Shape');
    assert.ok(shape && circle, 'both classes');
    assert.ok(circle.attributes.some((x) => x.name === 'radius' && x.visibility === 'private'), 'a private member');
    assert.ok(shape.operations.some((o) => o.name === 'area'), 'an operation');
    assert.ok(await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLGeneralization').some((g) => g.source.$ref === ${JSON.stringify(circle._id)} && g.target.$ref === ${JSON.stringify(shape._id)})`), 'Circle → Shape');
    await noErrorPopup(app, 'C++');
  } },

  // ───────────────────────── model tools
  { group: 'Model tools', name: 'find popup: search a name, a result click goes to the element', async run(app) {
    await freshSample(app);
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('f', 2);
    const page = await app.popup('find');
    await page.eval(`(() => { const i = document.querySelector('[data-draft="text"]'); i.value = 'Order'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await page.click('[data-action="find-run"]');
    await page.waitFor(`document.querySelectorAll('.result-row').length > 0`);
    const first = await page.eval(`[...document.querySelectorAll('.result-row')].find((r) => r.querySelector('b').textContent === 'Order').dataset.value`);
    await page.eval(`([...document.querySelectorAll('.result-row')].find((r) => r.querySelector('b').textContent === 'Order').click(), 1)`);
    await sleep(500);
    assert.deepEqual(await W(app, 'w.state.explorer'), [first], 'the found element is selected');
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#explorer .tree-row.selected'))`), 'and shown in the explorer');
    page.close();
    await closePopups(app);
    // The toolbar's Find button (end of the edit group) opens the same popup (real click).
    const button = await app.main.eval(`(() => { const b = document.querySelector('#toolbar [data-command="find"]'); if (!b) return null; const prev = b.previousElementSibling; return { title: b.title, icon: Boolean(b.querySelector('svg')), afterDelete: Boolean(document.querySelector('#toolbar [data-command="deleteFromModel"]')) && (prev?.dataset.command === 'deleteFromModel' || b.parentElement.querySelector('[data-command="deleteFromModel"]') !== null) }; })()`);
    assert.ok(button?.icon && /Ctrl\+F/.test(button.title), `toolbar Find button with icon and tooltip ${JSON.stringify(button)}`);
    assert.ok(button.afterDelete, 'in the edit group, after Delete from model');
    await clickOn(app.main, '#toolbar [data-command="find"]');
    const viaToolbar = await app.popup('find');
    assert.ok(await viaToolbar.eval(`Boolean(document.querySelector('[data-draft="text"]'))`), 'the find popup opened from the toolbar');
    viaToolbar.close();
    await closePopups(app);
  } },
  { group: 'Model tools', name: 'validate (toolbar button): problems in a popup, count in the status bar, a click goes to the element', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(a.change('op.edit', (p) => { M.elementsWhere(p, (e) => e.name === '과목')[0].name = ''; }), 1)`);
    await app.main.click('#toolbar [data-command="validate"]');
    const page = await app.popup('validation');
    await page.waitFor(`document.querySelectorAll('.result-row:not([disabled])').length > 0`);
    assert.match(await page.eval(`document.querySelector('.result-list').innerText`), /이름/);
    assert.ok(await W(app, 'w.state.validation.errors >= 1'));
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#statusbar [data-command="validate"].error-count'))`), 'the status bar counts the errors');
    await page.click('.result-row:not([disabled])');
    await sleep(400);
    assert.equal(await W(app, 'w.state.explorer.length'), 1, 'the problem element is selected');
    page.close();
    await closePopups(app);
  } },
  { group: 'Model tools', name: 'code generation popup: Java preview → Python → generate as ZIP', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, '(a.select([]), w.state.explorer = [], 1)');
    await app.main.click('#toolbar [data-command="generateCode"]');
    const page = await app.popup('codegen');
    await page.waitFor(`document.querySelector('.code-preview')?.textContent.includes('class ')`);
    assert.match(await page.eval(`document.querySelector('.code-preview').textContent`), /public (abstract )?class \S+/);
    await page.eval(`(() => { const s = document.querySelector('[data-draft-select="language"]'); s.value = 'python'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await page.waitFor(`/^class \\S+/m.test(document.querySelector('.code-preview')?.textContent ?? '')`);
    const projectName = await W(app, 'a.activeDoc().project.name');
    assert.equal(await page.eval(`document.querySelector('[data-draft-text="folder"]').value`), projectName, 'the folder is named after the project at first');
    await page.click('[data-draft-segment="target"][data-value="zip"]');
    await page.eval(`(() => { const i = document.querySelector('[data-draft-text="folder"]'); i.value = 'shop-code'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    const file = path.join(tempDir('codegen'), 'code.zip');
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], 1)`);
    await page.click('[data-action="codegen-apply"]');
    page.close();
    const bytes = await waitFile(file);
    assert.equal(bytes.subarray(0, 2).toString('latin1'), 'PK', 'a ZIP');
    assert.ok(bytes.includes(Buffer.from('.py')), 'with Python files');
    assert.ok(bytes.includes(Buffer.from('shop-code/')), 'inside the folder the user named');
    // Files in a folder: a folder of that name is made inside the chosen one (the project name when left as is).
    await closePopups(app);
    const parent = tempDir('codegen-folder');
    await W(app, `(window.__myyoloworksFolderPicks = [${JSON.stringify(parent)}], 1)`);
    await app.main.click('#toolbar [data-command="generateCode"]');
    const again = await app.popup('codegen');
    await again.waitFor(`document.querySelector('.code-preview')?.textContent.trim().length > 0`);
    await again.click('[data-draft-segment="target"][data-value="folder"]');
    await again.click('[data-action="codegen-apply"]');
    again.close();
    const made = path.join(parent, projectName.replace(/[\\/:*?"<>|]/g, '_'));
    for (let i = 0; i < 40 && !fs.existsSync(made); i++) await sleep(150);
    assert.ok(fs.existsSync(made) && fs.statSync(made).isDirectory(), `the folder "${projectName}" is made`);
    await sleep(500);
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [e.name]));
    assert.ok(walk(made).some((n) => n.endsWith('.py')), 'the files are inside it');
    assert.equal(await W(app, 'w.state.settings.codegenLanguage'), 'python', 'the language is remembered');
    await W(app, `(a.updateSettings({ codegenLanguage: 'java' }), 1)`);
  } },
  { group: 'Model tools', name: 'reverse engineering (toolbar › Java files): classes, inheritance, associations and a diagram', async run(app) {
    await freshProject(app);
    const dir = tempDir('reverse');
    const sources = {
      'Order.java': 'package shop; public class Order extends Base { private Customer customer; private int total; public int total() { return total; } }',
      'Customer.java': 'package shop; public class Customer {}',
      'Base.java': 'package shop; public abstract class Base {}',
    };
    for (const [name, text] of Object.entries(sources)) fs.writeFileSync(path.join(dir, name), text);
    await W(app, `(window.__myyoloworksOpenPicks = [${JSON.stringify(Object.keys(sources).map((n) => path.join(dir, n)))}], 1)`);
    const since = await now(app);
    await app.main.click('#toolbar [data-command="reverse"]');
    const menu = await menuWindow(app, since);
    assert.ok(await menu.eval(`Boolean(document.querySelector('[data-id="custom:folder"]'))`), 'the desktop app can also read a folder');
    await menu.click('[data-id="custom:java"]');
    menu.close();
    await app.main.waitFor(`window.__myyoloworks.api.diagram()?.ownedViews.filter((v) => v._type === 'UMLClassView').length === 3`, { timeout: 10000 });
    assert.ok(await elementNamed(app, 'Order') && await elementNamed(app, 'Customer'));
    assert.equal(await countOf(app, 'UMLGeneralization'), 1);
    assert.ok(await countOf(app, 'UMLAssociation') >= 1, 'the field became an association');
    assert.ok(await W(app, `w.state.recentDirs.some((d) => d.path.toLowerCase() === ${JSON.stringify(dir.toLowerCase())})`), 'the folder is remembered');
    await noErrorPopup(app, 'reverse');
  } },
  { group: 'Model tools', name: 'Mermaid import popup: example → import → class diagram', async run(app) {
    await freshProject(app);
    await W(app, `(w.run('importText'), 1)`);
    const page = await app.popup('textimport');
    await pickSample(page, 'class');
    await page.waitFor(`!document.querySelector('[data-action="text-apply"]').disabled`);
    await page.click('[data-action="text-apply"]');
    page.close();
    await app.main.waitFor(`Boolean([...window.__myyoloworks.actions.activeDoc().index.byId.values()].find((e) => e.name === 'Dog'))`);
    assert.equal(await W(app, 'api.diagram()._type'), 'UMLClassDiagram');
    assert.ok(await W(app, `api.diagram().ownedViews.filter((v) => v._type === 'UMLClassView').length >= 3`));
    await noErrorPopup(app, 'text import');
  } },

  // ───────────────────────── files
  { group: 'File', name: 'save (.myuml) → open again: same project, listed in recent files and folders, tab marked saved', async run(app) {
    await freshSample(app);
    const dir = tempDir('files');
    const file = path.join(dir, 'saved.myuml');
    const before = JSON.parse(await W(app, 'a.activeDoc().text()')).project;
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], a.saveDoc(a.activeDoc(), { saveAs: true }))`);
    await sleep(300);
    assert.ok(fs.existsSync(file));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).project, before, 'the file holds the project');
    assert.equal(await W(app, 'a.activeDoc().dirty'), false);
    assert.equal(await app.main.eval(`document.querySelector('#menubar .app-brand-project-name').textContent`), 'saved.myuml', 'the project is named after the file');
    await W(app, closeAllDocs);
    await W(app, `a.openPath(${JSON.stringify(file)}).then(() => 1)`);
    await sleep(400);
    assert.deepEqual(JSON.parse(await W(app, 'a.activeDoc().text()')).project, before, 'same project after opening');
    assert.equal(await W(app, 'a.activeDoc().path.toLowerCase()'), file.toLowerCase());
    assert.ok(await W(app, `w.state.recent.some((r) => r.path.toLowerCase() === ${JSON.stringify(file.toLowerCase())})`), 'recent file');
    assert.ok(await W(app, `w.state.recentDirs.some((d) => d.path.toLowerCase() === ${JSON.stringify(dir.toLowerCase())})`), 'recent folder');
    // Ctrl+S on a known file: no dialog, written again.
    await W(app, `(a.change('op.edit', (p) => { p.name = '다시 저장'; }), document.querySelector('.canvas-scroll').focus(), 1)`);
    await app.main.key('s', 2);
    await sleep(600);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).project.name, '다시 저장', 'Ctrl+S saves to the same file');
    await noErrorPopup(app, 'save');
  } },
  { group: 'File', name: 'open (Ctrl+O dialog): with several files picked only the first opens, one project', async run(app) {
    await W(app, closeAllDocs);
    const dir = tempDir('open');
    const files = ['one.myuml', 'two.myuml'].map((n) => path.join(dir, n));
    fs.writeFileSync(files[0], await templateText(app, 'classModel'));
    fs.writeFileSync(files[1], await templateText(app, 'useCase'));
    await W(app, `(window.__myyoloworksOpenPicks = [${JSON.stringify(files)}], 1)`);
    await app.main.key('o', 2);
    await app.main.waitFor(`window.__myyoloworks.actions.activeDoc()?.path?.endsWith('one.myuml')`, { timeout: 10000 });
    await sleep(400);
    assert.equal(await W(app, 'w.state.docs.length'), 1, 'one project');
    assert.equal(await app.main.eval(`document.querySelector('#menubar .app-brand-project-name').textContent`), 'one.myuml', 'the first file is opened');
    assert.equal(await W(app, 'api.diagram()._type'), 'UMLClassDiagram', 'its diagram is shown');
    assert.ok(!(await W(app, 'w.state.recent.some((r) => r.path.endsWith("two.myuml"))')), 'the second file was not opened');
  } },
  { group: 'File', name: 'recent files window: at most 10, remove one or all, the main window follows', async run(app) {
    const dir = tempDir('recent');
    const text = await templateText(app, 'blank');
    for (let i = 0; i < 12; i++) {
      const file = path.join(dir, `p${i}.myuml`);
      fs.writeFileSync(file, text);
      await W(app, `a.openPath(${JSON.stringify(file)}, { quiet: true }).then(() => 1)`);
    }
    assert.equal(await W(app, 'w.state.recent.length'), 10);
    await W(app, `(w.run('recent'), 1)`);
    const page = await app.popup('recent');
    await expectPopupWindow(app, page, 'recent');
    assert.equal(await page.eval(`document.querySelectorAll('.recent-row').length`), 10);
    assert.match(await page.eval(`document.querySelector('.recent-row').textContent`), /p11/, 'newest first');
    await page.click('[data-action="remove-recent"]');
    await sleep(300);
    assert.equal(await page.eval(`document.querySelectorAll('.recent-row').length`), 9);
    await page.click('[data-action="clear-recent"]');
    await sleep(300);
    assert.equal(await page.eval(`document.querySelectorAll('.recent-row').length`), 0);
    page.close();
    await closePopups(app);
    await sleep(300);
    assert.equal(await W(app, 'w.state.recent.length'), 0, 'the main window follows');
    await W(app, closeAllDocs);
  } },
  { group: 'File', name: 'with a database set, saving writes both the file and the database (SQLite)', async run(app) {
    await freshSample(app);
    const dir = tempDir('both');
    const dbFile = path.join(dir, '프로젝트 DB.sqlite');
    const file = path.join(dir, 'both.myuml');
    await W(app, `a.updateSettings({ dbKind: 'sqlite', dbFile: ${JSON.stringify(dbFile)} })`);
    try {
      await sleep(200);
      const title = await W(app, 'a.activeDoc().project.name');
      assert.equal(await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], a.saveDoc(a.activeDoc()))`), true);
      assert.ok(fs.existsSync(file), 'the local file');
      assert.ok(fs.existsSync(dbFile), 'the database file');
      const stored = await app.main.eval(`(async () => { const n = await import('/src/platform/native.js'); const s = await import('/src/domain/settings.js'); return (await n.dbList(s.dbConfig(window.__myyoloworks.state.settings, ''))).map((p) => p.title); })()`);
      assert.ok(stored.includes(title), `the database lists the project ${JSON.stringify(stored)}`);
      assert.equal(await W(app, 'a.activeDoc().dirty'), false);
      assert.match(await app.main.eval(`document.querySelector('#statusbar .status-notice').textContent`), /SQLite|DB/i, 'the notice names both places');
    } finally {
      await W(app, `a.updateSettings({ dbKind: 'none', dbFile: '' })`);
    }
  } },
  { group: 'File', name: 'drop: .myuml and StarUML .mdj replace the project, Mermaid .mmd opens the import window, .java reverse-engineers, unknown files give a notice', async run(app) {
    await freshProject(app);
    const dir = tempDir('drop');
    const myuml = path.join(dir, 'dropped.myuml');
    fs.writeFileSync(myuml, await templateText(app, 'classModel'));
    const mdj = path.join(root, 'samples', 'staruml-sample.mdj');
    await W(app, `a.handleDroppedPaths([${JSON.stringify(myuml)}]).then(() => 1)`);
    await sleep(600);
    assert.equal(await W(app, 'w.state.docs.length'), 1, 'still one project');
    assert.ok(await W(app, `a.activeDoc().path?.toLowerCase() === ${JSON.stringify(myuml.toLowerCase())}`), 'the dropped .myuml replaced the project');
    await W(app, `a.handleDroppedPaths([${JSON.stringify(mdj)}]).then(() => 1)`);
    await sleep(600);
    assert.equal(await W(app, 'w.state.docs.length'), 1, 'still one project');
    assert.equal(await W(app, 'a.activeDoc().path'), null, 'the StarUML file replaced it (an import, no path)');
    assert.ok(await W(app, 'M.allDiagrams(a.activeDoc().project).length >= 2'), 'the StarUML project with its diagrams');
    await noErrorPopup(app, 'drop project');
    const mmd = path.join(dir, 'flow.mmd');
    fs.writeFileSync(mmd, 'classDiagram\n  class Engine\n  class Car\n  Car *-- Engine');
    W(app, `a.handleDroppedPaths([${JSON.stringify(mmd)}]).then(() => 1)`).catch(() => {});
    const page = await app.popup('textimport');
    assert.match(await page.eval(`document.querySelector('[data-draft="text"]').value`), /class Engine/, 'the text is in the import window');
    await page.click('[data-action="text-apply"]');
    page.close();
    await app.main.waitFor(`Boolean([...window.__myyoloworks.actions.activeDoc().index.byId.values()].find((e) => e.name === 'Engine'))`);
    const java = path.join(dir, 'Wheel.java');
    fs.writeFileSync(java, 'public class Wheel { private int size; }');
    await W(app, `a.handleDroppedPaths([${JSON.stringify(java)}]).then(() => 1)`);
    await sleep(400);
    assert.ok(await elementNamed(app, 'Wheel'), 'a dropped source file is reverse engineered');
    const other = path.join(dir, 'notes.xyz');
    fs.writeFileSync(other, 'x');
    await W(app, `a.handleDroppedPaths([${JSON.stringify(other)}]).then(() => 1)`);
    await sleep(300);
    assert.match(await app.main.eval(`document.querySelector('#statusbar .status-notice').textContent`), /notes\.xyz/, 'unknown files are reported in the status bar');
    await noErrorPopup(app, 'drop');
  } },
  { group: 'File', name: 'export image: PNG, JPEG, WebP, BMP, TIFF, SVG, transparent/white background', async run(app) {
    await freshSample(app);
    const dir = tempDir('images');
    const magic = { png: [1, 4, 'PNG'], jpeg: [0, 3, '\xff\xd8\xff'], webp: [8, 12, 'WEBP'], bmp: [0, 2, 'BM'], tiff: [0, 4, 'II*\0'], svg: [0, 4, '<svg'] };
    const ext = { jpeg: 'jpg' };
    for (const format of Object.keys(magic)) {
      for (const transparent of format === 'jpeg' ? [false] : [true, false]) {
        const file = path.join(dir, `diagram-${transparent ? 'clear' : 'white'}.${ext[format] ?? format}`);
        await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], a.exportImage({ format: '${format}', transparent: ${transparent}, area: 'content', scale: 1, quality: 90 }).then(() => 1))`);
        const bytes = await waitFile(file);
        const [from, to, text] = magic[format];
        assert.equal(bytes.subarray(from, to).toString('latin1'), text, `${format} signature`);
        if (['png', 'webp', 'jpeg'].includes(format)) {
          const mime = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }[format];
          const corner = await app.main.eval(`(async () => { const img = new Image(); img.src = 'data:${mime};base64,${bytes.toString('base64')}'; await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return [...x.getImageData(1, 1, 1, 1).data]; })()`);
          if (transparent) assert.equal(corner[3], 0, `${format}: transparent corner ${corner}`);
          else assert.ok(corner[3] === 255 && corner[0] > 240, `${format}: white corner ${corner}`);
        }
      }
    }
    await noErrorPopup(app, 'images');
  } },
  { group: 'File', name: 'export image popup: format, background and scale are used by the export', async run(app) {
    await freshSample(app);
    const file = path.join(tempDir('image-popup'), 'popup.webp');
    const done = W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], a.exportImage().then(() => 1))`);
    const page = await app.popup('image');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-draft-segment="format"]')].map((b) => b.dataset.value)`), ['png', 'jpeg', 'webp', 'bmp', 'tiff', 'svg']);
    await page.click('[data-draft-segment="format"][data-value="jpeg"]');
    assert.ok(await page.eval(`document.querySelector('[data-draft-segment="transparent"]').closest('.row').classList.contains('disabled-row')`), 'JPEG cannot be transparent');
    await page.click('[data-draft-segment="format"][data-value="webp"]');
    await page.click('[data-draft-segment="transparent"][data-value="true"]');
    await page.click('[data-draft-segment="scale"][data-value="1"]');
    const size1 = await page.eval(`document.querySelector('[data-image-size]').textContent`);
    await page.click('[data-draft-segment="scale"][data-value="3"]');
    assert.notEqual(await page.eval(`document.querySelector('[data-image-size]').textContent`), size1, 'the size follows the scale');
    await page.click('[data-action="image-apply"]');
    page.close();
    await done;
    const bytes = await waitFile(file);
    assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
  } },
  { group: 'File', name: 'export: SVG, HTML document, Markdown (ZIP), StarUML, Mermaid, PlantUML, template, PDF, all images (ZIP) (file headers checked)', async run(app) {
    await freshSample(app);
    const dir = tempDir('export');
    const out = {};
    for (const [type, name] of [['svg', 'diagram.svg'], ['html', 'docs.html'], ['md', 'docs.zip'], ['mdj', 'project.mdj'], ['mmd', 'diagram.mmd'], ['puml', 'diagram.puml'], ['mumlt', 'project.mumlt']]) {
      const file = path.join(dir, name);
      await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], a.exportAs('${type}').then(() => 1))`);
      out[type] = await waitFile(file);
    }
    assert.match(out.svg.toString('utf8'), /^(<\?xml[^>]*>\s*)?<svg[\s>]/);
    assert.match(out.html.toString('utf8'), /^<!doctype html>/i);
    assert.ok(out.html.toString('utf8').includes('<svg'), 'HTML has the diagrams');
    assert.equal(out.md.subarray(0, 2).toString('latin1'), 'PK', 'Markdown docs in a ZIP');
    assert.ok(out.md.includes(Buffer.from('images/')), 'with the pictures');
    assert.ok(JSON.parse(out.mdj.toString('utf8'))._type === 'Project', 'a StarUML project');
    assert.match(out.mmd.toString('utf8'), /^classDiagram/m);
    assert.match(out.puml.toString('utf8'), /@startuml[\s\S]*@enduml/);
    assert.equal(JSON.parse(out.mumlt.toString('utf8')).kind, 'template', 'a template file');
    const pdfFile = path.join(dir, 'project.pdf');
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(pdfFile)}], a.exportPdf().then(() => 1))`);
    const pdf = await waitFile(pdfFile, 80);
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.match(pdf.subarray(-8).toString('latin1'), /%%EOF\s*$/);
    const count = Number(/\/Count (\d+)/.exec(pdf.toString('latin1'))?.[1] ?? 0);
    assert.ok(count >= 11, `a PDF page per diagram (${count})`);
    const zipFile = path.join(dir, 'all.zip');
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(zipFile)}], a.exportAllImages().then(() => 1))`);
    const zip = await waitFile(zipFile, 80);
    assert.equal(zip.subarray(0, 2).toString('latin1'), 'PK');
    assert.equal(zip.toString('latin1').match(/\.png/g)?.length >= 11, true, 'a PNG per diagram');
    await noErrorPopup(app, 'export');
  } },
  { group: 'File', name: 'a StarUML (.mdj) export opens again with the same classes, relations and diagrams', async run(app) {
    await freshProject(app, 'classModel');
    const file = path.join(tempDir('mdj'), 'round.mdj');
    const summary = () => W(app, `({ classes: M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLClass').map((e) => e.name).sort(), generalizations: M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLGeneralization').length, diagrams: M.allDiagrams(a.activeDoc().project).map((d) => [d._type, d.ownedViews.length]) })`);
    const before = await summary();
    await W(app, `(window.__myyoloworksSavePicks = [${JSON.stringify(file)}], a.exportAs('mdj').then(() => 1))`);
    await waitFile(file);
    await W(app, closeAllDocs);
    await W(app, `a.openPath(${JSON.stringify(file)}).then(() => 1)`);
    await sleep(500);
    await noErrorPopup(app, 'open mdj');
    assert.equal(await W(app, 'w.state.docs.length'), 1, 'opened in a tab');
    assert.deepEqual(await summary(), before);
    assert.equal(await W(app, 'a.activeDoc().path'), null, 'an import: Save asks for a .myuml name');
  } },
  { group: 'File', name: 'long file operations show a progress popup (progress bar)', async run(app) {
    const dir = tempDir('slow');
    const file = path.join(dir, 'big.myuml');
    const data = JSON.parse(await templateText(app, 'classModel'));
    data.project.documentation = 'x'.repeat(3_500_000);
    fs.writeFileSync(file, JSON.stringify(data));
    await app.restart([], { MYYOLOWORKS_IO_DELAY_MS: '1200' });
    await afterStart(app);
    app.main.eval(`window.__myyoloworks.actions.openPath(${JSON.stringify(file)}).then(() => 1)`).catch(() => {});
    const page = await app.popup('progress', 20000);
    await expectPopupWindow(app, page, 'progress');
    await page.waitFor(`/\\d+%/.test(document.querySelector('#progress-percent')?.textContent ?? '')`, { timeout: 20000 });
    assert.ok(await page.eval(`Boolean(document.querySelector('.progress-bar i'))`), 'a progress bar');
    page.close();
    await app.main.waitFor(`window.__myyoloworks.state.docs.some((d) => d.path?.endsWith('big.myuml'))`, { timeout: 30000 });
    await app.restart();
    await afterStart(app);
  } },
  { group: 'File', name: 'exiting with unsaved changes asks whether to save (Cancel keeps everything)', async run(app) {
    await freshSample(app);
    await W(app, `(a.change('op.edit', (p) => { p.name = '바뀜'; }), 1)`);
    assert.equal(await W(app, 'a.activeDoc().dirty'), true);
    assert.ok(await app.main.eval(`(() => { const p = document.querySelector('#menubar .app-brand-project'); return p.classList.contains('dirty') && getComputedStyle(p.querySelector('.app-brand-dirty')).display !== 'none'; })()`), 'the project name shows ● for the change');
    const answer = W(app, 'a.confirmExit()');
    const page = await app.popup('confirm');
    await expectPopupWindow(app, page, 'confirm');
    const buttons = await page.eval(`[...document.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value)`);
    assert.deepEqual(buttons.sort(), ['cancel', 'discard', 'save']);
    await page.click('[data-value="cancel"]');
    page.close();
    assert.equal(await answer, false, 'cancel keeps the app open');
    assert.equal(await W(app, 'w.state.docs.length'), 1, 'the project is still open');
    await W(app, closeAllDocs);
  } },

  // ───────────────────────── printing
  { group: 'Diagram icons', name: 'icon tool: an icon picked in its own window goes into the diagram and survives saving and redrawing (real clicks)', async run(app) {
    await closePopups(app);
    await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.newProject('flowchart'); a.setCanvasZoom(100); return 1; })()`);
    await sleep(500);
    const before = await W(app, 'api.diagram().ownedViews.length');
    await clickOn(app.main, '[data-tool="insertIcon"]');
    const page = await app.popup('iconpicker');
    try {
      await page.waitFor(`document.querySelectorAll('[data-action="pick-icon"]').length === 240`, { timeout: 5000, message: 'all 240 icons' });
      assert.ok(await page.eval(`(() => { const g = document.querySelector('.icon-groups'); return g.scrollHeight <= g.clientHeight; })()`), 'all fit without scrolling');
      const rows = await page.eval(`[...document.querySelectorAll('.icon-group:not([data-icon-group="mine"]) .icon-tiles')].every((g) => new Set([...g.children].map((t) => Math.round(t.getBoundingClientRect().top))).size === 1)`);
      assert.ok(rows, 'each group is one full row of ten');
      await page.screenshot(path.join(root, 'docs', 'images', 'icon-window.png'));
      await clickOn(page, '[data-action="pick-icon"][data-value="cloud"]');
    } finally { page.close(); }
    await app.main.waitFor(`window.__myyoloworks.api.diagram().ownedViews.length === ${before + 1}`, { timeout: 5000, message: 'the icon is on the diagram' });
    const placed = await W(app, `(() => { const v = api.diagram().ownedViews.at(-1); return { type: v._type, icon: v.iconId, drawn: Boolean(document.querySelector('.canvas-svg [data-view="' + v._id + '"] g[transform] path')) }; })()`);
    assert.deepEqual(placed, { type: 'IconView', icon: 'cloud', drawn: true });
    await noErrorPopup(app, 'icon');
  } },
  { group: 'Stencils', name: 'stencils in the desktop window: the panel switch, folding groups, a shape and an emoji placed with real clicks, drawn in the colour scheme', async run(app) {
    await closePopups(app);
    await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.newProject('blank'); a.setCanvasZoom(100); a.updateSettings({ showLeftPanel: true, leftPanelView: 'toolbox', stencilOpen: ['shapes', 'shapes:objects', 'emoji', 'emoji:travel'] }, { quiet: true }); a.renderToolbox(); return 1; })()`);
    await sleep(500);
    await clickOn(app.main, '[data-left-view="stencils"]');
    await app.main.waitFor(`document.querySelector('[data-stencil-section="shapes"] .stencil-grid')`, { timeout: 5000, message: 'the stencils are shown' });
    const before = await W(app, 'api.diagram().ownedViews.length');
    await clickOn(app.main, '.stencil-item[data-stencil="shape:cube"]');
    await app.main.waitFor(`window.__myyoloworks.api.diagram().ownedViews.length === ${before + 1}`, { timeout: 5000, message: 'the cube is on the diagram' });
    const cube = await W(app, `(() => { const v = api.diagram().ownedViews.at(-1); const fills = [...document.querySelectorAll('.canvas-svg [data-view="' + v._id + '"] path')].map((p) => p.getAttribute('fill')); return { type: v._type, stencil: v.stencil, faces: fills.length, tones: new Set(fills).size }; })()`);
    assert.deepEqual(cube, { type: 'ShapeView', stencil: 'cube', faces: 3, tones: 3 }, 'three faces in three tones of the scheme');
    await clickOn(app.main, '.stencil-item[data-stencil="emoji:🚀"]');
    await app.main.waitFor(`window.__myyoloworks.api.diagram().ownedViews.length === ${before + 2}`, { timeout: 5000, message: 'the emoji is on the diagram' });
    const emoji = await W(app, `(() => { const v = api.diagram().ownedViews.at(-1); const t = document.querySelector('.canvas-svg [data-view="' + v._id + '"] text'); return { type: v._type, text: t?.textContent, wide: (t?.getBoundingClientRect().width ?? 0) > 20 }; })()`);
    assert.deepEqual(emoji, { type: 'EmojiView', text: '🚀', wide: true }, 'the emoji font draws it');
    await clickOn(app.main, '[data-stencil-toggle="emoji:travel"]');
    await app.main.waitFor(`!document.querySelector('[data-stencil-group="emoji:travel"] .stencil-grid')`, { timeout: 3000, message: 'the group folds' });
    await W(app, `(a.updateSettings({ leftPanelView: 'toolbox' }, { quiet: true }), a.renderToolbox(), 1)`);
    await noErrorPopup(app, 'stencils');
  } },
  { group: 'Print', name: 'print preview (Ctrl+P): all/current diagram, orientation, direct print', async run(app) {
    await freshSample(app);
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.key('p', 2);
    const page = await app.popup('print');
    await sleep(500);
    const sheets = () => page.eval('window.__myyoloworksPopup.printLayout().count');
    const all = await sheets();
    assert.ok(all >= 11, `a sheet per diagram at least (${all})`);
    assert.ok(await page.eval(`Boolean(document.querySelector('#print-preview svg'))`), 'the preview shows the diagram');
    await page.eval(`(() => { const r = document.querySelector('[data-print-range="current"]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(150);
    assert.ok(await sheets() < all, 'the current diagram only');
    await page.eval(`(() => { const r = document.querySelector('[data-print-range="all"]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    assert.equal(await sheets(), all);
    assert.equal(await page.eval(`document.querySelectorAll('.tabs, [data-action="tab"]').length`), 0, 'no tabs: all settings at once');
    const orientation = await page.eval(`document.querySelector('[data-print-segment="orientation"].active').dataset.value`);
    const svgBox = () => page.eval(`(() => { const s = document.querySelector('#print-preview svg'); const r = s.getBoundingClientRect(); return r.width > r.height ? 'wide' : 'tall'; })()`);
    const shapeBefore = await svgBox();
    await page.click(`[data-print-segment="orientation"][data-value="${orientation === 'portrait' ? 'landscape' : 'portrait'}"]`);
    await sleep(200);
    assert.notEqual(await svgBox(), shapeBefore, 'the orientation turns the sheet');
    await page.click(`[data-print-segment="orientation"][data-value="${orientation}"]`);
    // The printers of this computer are offered, with the default first; the job names the chosen one.
    const printers = await page.eval(`window.__TAURI_INTERNALS__.invoke('list_printers')`);
    assert.ok(Array.isArray(printers.printers), JSON.stringify(printers));
    if (printers.printers.length) {
      await page.waitFor(`document.querySelectorAll('[data-print="printer"] option').length === ${printers.printers.length + 1}`, { timeout: 4000, message: 'the printer list' });
      assert.equal(await page.eval(`document.querySelector('[data-print="printer"]').value`), '', 'the default printer unless one is chosen');
      assert.ok(await page.eval(`Boolean(document.querySelector('[data-action="print"]'))`));
      // What would be printed, as a PDF: sized to the paper, one page a sheet. Never a real printer here.
      const pdf = path.join(os.tmpdir(), `myyoloworks-print-test-${process.pid}.pdf`);
      const paper = await page.eval('window.__myyoloworksPopup.printLayout().paper');
      const sheetCount = await sheets();
      await page.eval(`window.__TAURI_INTERNALS__.invoke('print_pages_to_pdf', { job: { printer: '', copies: 1, widthMm: ${paper.width}, heightMm: ${paper.height} }, path: ${JSON.stringify(pdf)} }).then(() => 1)`, 60000);
      const bytes = fs.readFileSync(pdf);
      fs.rmSync(pdf);
      assert.equal(bytes.subarray(0, 4).toString(), '%PDF');
      const text = bytes.toString('latin1');
      const pages = (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      assert.equal(pages, sheetCount, `one PDF page per sheet (${pages}/${sheetCount})`);
      const box = /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/.exec(text);
      if (box) assert.ok(Math.abs(Number(box[1]) / 72 * 25.4 - paper.width) < 3 && Math.abs(Number(box[2]) / 72 * 25.4 - paper.height) < 3, `paper size ${box[1]}×${box[2]} / ${paper.width}×${paper.height}`);
    }
    await page.eval(`window.__myyoloworksPrintHook = (layout, job) => { window.__printed = layout.count; window.__job = { ...job, paper: layout.paper }; }; 1`);
    await page.click('[data-action="print"]');
    await sleep(300);
    assert.ok(await page.eval('window.__printed') >= 1, 'printed');
    const job = await page.eval('window.__job');
    assert.deepEqual([job.widthMm, job.heightMm, job.copies, job.printer], [job.paper.width, job.paper.height, 1, ''], 'the job has the paper, one copy and the default printer');
    page.close();
    await closePopups(app);
  } },

  // ───────────────────────── settings
  { group: 'Transitions', name: 'screen change in the desktop window: start page → project → start page turn in 3D, the copy never takes a click, nothing left behind', async run(app) {
    await closePopups(app);
    await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.showStartPage(true); a.updateSettings({ screenTransition: 'door', screenTransitionMs: 1200, screenTransitionBack: true }); return 1; })()`);
    await sleep(300);
    await W(app, '(a.openSampleBuiltin(), 1)');
    await app.main.waitFor(`window.__myyoloworks.screenChange().running`, { timeout: 3000, message: 'the change plays' });
    const during = await app.main.eval(`(() => { const host = document.querySelector('.screen-change-host'); return { copy: Boolean(host?.shadowRoot?.querySelector('#workspace')), pointer: host ? getComputedStyle(host).pointerEvents : '', kind: document.querySelector('#workspace').dataset.screenChange }; })()`);
    assert.deepEqual(during, { copy: true, pointer: 'none', kind: 'door' });
    await app.main.waitFor(`!window.__myyoloworks.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 5000, message: 'the change ends and the copy goes' });
    assert.equal(await W(app, 'w.screenChange().shown'), 'main');
    await W(app, `(a.updateSettings({ screenTransitionMs: 300 }), a.showStartPage(true), 1)`);
    assert.equal(await W(app, 'w.screenChange().running'), true, 'and back');
    await app.main.waitFor(`!window.__myyoloworks.screenChange().running`, { timeout: 3000 });
    assert.equal(await W(app, 'w.screenChange().shown'), 'start');
    await W(app, `(a.updateSettings({ screenTransition: 'flip', screenTransitionMs: 650 }), 1)`);
    await noErrorPopup(app, 'screen change');
  } },
  { group: 'Transitions', name: 'popup windows come in with their 3D show effect (kind for all, a popup\'s own kind, none), the window is clear only while it moves', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ popupTransition: 'door', popupTransitionMs: 1000, popupTransitionKinds: { about: 'spin', find: 'none' } }), 1)`);
    const watch = async (kind, js) => {
      await closePopups(app);
      await W(app, `(${js}, 1)`);
      const page = await app.popup(kind).catch((error) => { throw new Error(`${kind}: ${error?.message ?? JSON.stringify(error)} ${error?.stack ?? ""}`); });
      // What the popup played when it was shown (attaching can take longer than the effect itself).
      const seen = (await page.eval(`window.__myyoloworksPopup.played()`)).at(-1) ?? { kind: null };
      return { page, seen };
    };
    let { page, seen } = await watch('settings', `w.popups.open('settings', { tab: 'general' })`);
    assert.equal(seen.kind, 'door', 'settings: the kind for all');
    assert.equal(seen.duration, 1000);
    assert.equal(seen.clear, true, 'the window around it is clear while it moves');
    await page.waitFor(`!window.__myyoloworksPopup.showing() && !document.documentElement.classList.contains('popup-showing')`, { timeout: 4000, message: 'the effect ends' });
    assert.notEqual(await page.eval(`getComputedStyle(document.body).backgroundColor`), 'rgba(0, 0, 0, 0)', 'opaque again once in place');
    assert.equal(await page.eval(`document.querySelector('#app').getAnimations().length`), 0);
    await expectPopupWindow(app, page, 'settings');
    // Closing: the window leaves with the movement backwards, then goes.
    await page.eval(`(document.querySelector('.popup-head [data-action="close"]').click(), 1)`);
    const exit = await page.eval(`window.__myyoloworksPopup.played().at(-1)`).catch(() => null);
    assert.deepEqual(exit, { kind: 'door', duration: 800, clear: true, exit: true }, 'it leaves the way it came');
    for (let i = 0; i < 40 && await app.hasPopup('settings'); i++) await sleep(100);
    assert.equal(await app.hasPopup('settings'), false, 'and is gone after the movement');
    page.close();
    ({ page, seen } = await watch('about', `w.run('about')`));
    assert.equal(seen.kind, 'spin', 'about: its own kind');
    page.close();
    ({ page, seen } = await watch('find', `w.run('find')`));
    assert.equal(seen.kind, null, 'find: none');
    assert.equal(await page.eval(`window.__myyoloworksPopup.showing()`), false);
    page.close();
    await closePopups(app);
    await W(app, `(a.updateSettings({ popupTransition: 'zoom', popupTransitionMs: 380, popupTransitionKinds: {} }), 1)`);
    await noErrorPopup(app, 'popup show');
  } },
  { group: 'Transitions', name: 'menus come in quickly (at most 220 ms, whatever the popups\' duration) and still work', async run(app) {
    await freshSample(app);
    await W(app, `(a.updateSettings({ popupTransition: 'zoom', popupTransitionMs: 1000, popupTransitionKinds: { menu: 'fold' } }), 1)`);
    const since = await now(app);
    await W(app, `(a.openMenubarMenu('edit'), 1)`);
    const page = await menuWindow(app, since);
    assert.deepEqual((await page.eval(`window.__myyoloworksPopup.played()`)).at(-1), { kind: 'fold', duration: 220, clear: true }, 'the kind set for menus, capped at 220 ms');
    // menuWindow returns 250 ms after the items appeared: a menu's effect (at most 220 ms) is over by then, a popup's (1000 ms) would not be.
    // A little slack for a busy machine (the effect can start a frame or two after the items), still far below 1000 ms.
    const over = await page.waitFor(`!window.__myyoloworksPopup.showing()`, { timeout: 300 }).then(() => true, () => false);
    assert.equal(over, true, 'the menu effect is already over');
    assert.equal(await page.eval(`document.querySelector('.popup-menu').getAnimations().length`), 0);
    assert.ok(await page.eval(`document.querySelectorAll('.popup-menu .menu-item').length`) > 3, 'items there');
    await page.key('Escape');
    page.close();
    await closePopups(app);
    await W(app, `(a.updateSettings({ popupTransitionMs: 380, popupTransitionKinds: {} }), 1)`);
  } },
  { group: 'Settings', name: 'settings window: its tabs, themes (20 dark / 20 light / custom) and font (system fonts, weight, italic) apply to the main window', async run(app) {
    await closePopups(app);
    await W(app, `(w.popups.open('settings', { tab: 'appearance' }), 1)`);
    const page = await app.popup('settings');
    const tabs = await page.eval(`[...document.querySelectorAll('.tabs [data-action="tab"]')].map((t) => t.dataset.value)`);
    assert.deepEqual(tabs, ['general', 'start', 'appearance', 'font', 'background', 'screenFx', 'popupFx', 'diagram', 'database', 'recent', 'shortcuts']);
    const shown = await page.waitFor(`document.querySelector('[data-theme-section]') ? 'ok' : null`, { timeout: 8000 }).catch(async () => page.eval(`document.querySelector('.settings-page')?.className + ' | active ' + document.querySelector('.tabs .tab.active')?.dataset.value + ' | ' + document.querySelector('.settings-page')?.innerText.slice(0, 120)`) + ' | opened ' + await W(app, 'JSON.stringify(w.popups.opened.map((o) => o.kind))') + ' | notices ' + await W(app, `document.querySelector('#statusbar .status-notice')?.textContent`));
    assert.equal(shown, 'ok', `the appearance page shows the themes (${shown})`);
    // Every theme on one page: no sub-tabs, sections System · Dark 20 · Light 20 · Custom.
    const look = await page.eval(`({ subTabs: document.querySelectorAll('[data-theme-group]').length, sections: [...document.querySelectorAll('[data-theme-section]')].map((x) => x.dataset.themeSection), dark: document.querySelectorAll('[data-theme-section="dark"] .theme-row').length, light: document.querySelectorAll('[data-theme-section="light"] .theme-row').length, custom: document.querySelectorAll('[data-theme-section="custom"] [data-custom-color]').length })`);
    assert.equal(look.subTabs, 0, 'no sub-tabs');
    assert.deepEqual(look.sections, ['system', 'dark', 'light', 'custom']);
    assert.deepEqual([look.dark, look.light], [20, 20]);
    assert.ok(look.custom >= 10, 'custom colours');
    // Nothing on the page is hidden or cut, in Korean and in English.
    for (const language of ['ko', 'en']) {
      await W(app, `(a.updateSettings({ language: '${language}' }), 1)`);
      await page.waitFor(`/${language === 'ko' ? '다크' : 'Dark'}/.test(document.querySelector('[data-theme-section="dark"] .section-title')?.textContent ?? '')`, { timeout: 5000, message: `settings in ${language}` });
      await sleep(200);
      const fit = await page.eval(`(() => {
        const body = document.querySelector('.popup-body').getBoundingClientRect();
        const cols = [...document.querySelectorAll('.appearance-themes, .appearance-custom')];
        const scroll = cols.map((c) => [c.scrollHeight - c.clientHeight, c.scrollWidth - c.clientWidth]);
        const outside = [...document.querySelectorAll('.settings-appearance .theme-row, .settings-appearance .color-row, .settings-appearance .theme-preview, .settings-appearance .custom-actions button')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > body.bottom + 1 || r.right > body.right + 1 || r.top < body.top - 1; }).map((e) => e.textContent.trim().slice(0, 20));
        const cut = [...document.querySelectorAll('.settings-appearance .theme-name, .settings-appearance .color-row .row-label > span, .settings-appearance .section-title span')].filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim());
        return { cols: cols.length, scroll, outside, cut };
      })()`);
      assert.equal(fit.cols, 2, 'themes | custom theme side by side');
      assert.ok(fit.scroll.every(([h, w]) => h <= 1 && w <= 1), `${language}: no scrolling in Appearance: ${JSON.stringify(fit.scroll)}`);
      assert.deepEqual(fit.outside, [], `${language}: everything inside the window`);
      assert.deepEqual(fit.cut, [], `${language}: no label cut off`);
    }
    await W(app, `(a.updateSettings({ language: 'ko' }), 1)`);
    await sleep(300);
    // The close (×) turns red under the real mouse.
    const x = await page.center('.popup-head [data-action="close"]');
    await page.mouse('mouseMoved', x.x, x.y, { button: 'none' });
    await page.waitFor(`getComputedStyle(document.querySelector('.popup-head [data-action="close"]')).backgroundColor === 'rgb(196, 43, 28)'`, { timeout: 3000, message: 'close × is red on hover' });
    await page.mouse('mouseMoved', 5, 5, { button: 'none' });
    await page.click('.tabs [data-value="font"]');
    await page.waitFor(`document.querySelectorAll('#font-family option').length > 20`, { timeout: 20000 });
    const family = await page.eval(`[...document.querySelectorAll('#font-family option')].map((o) => o.value).find((f) => /Arial|Malgun|맑은|Segoe/.test(f))`);
    await page.eval(`(() => { const s = document.querySelector('#font-family'); s.value = ${JSON.stringify(family)}; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await page.click('[data-setting="fontStyle"][data-value="italic"]');
    await sleep(500);
    page.close();
    const applied = await app.main.eval(`getComputedStyle(document.documentElement).getPropertyValue('--font-family') + '|' + getComputedStyle(document.documentElement).getPropertyValue('--font-style')`);
    assert.ok(applied.includes(family) && applied.includes('italic'), applied);
    await W(app, `a.updateSettings({ fontFamily: '', fontStyle: 'normal' })`);
    await closePopups(app);
  } },
  { group: 'Settings', name: 'Settings › Diagram: turning the grid off removes it from the canvas, colour scheme applied', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `a.updateSettings({ showGrid: true, diagramTheme: 'classic' })`);
    await sleep(200);
    const grid = `Boolean(document.querySelector('#view-host pattern#grid-pattern'))`;
    assert.equal(await app.main.eval(grid), true, 'the grid is drawn');
    await W(app, `(w.popups.open('settings', { tab: 'diagram' }), 1)`);
    const page = await app.popup('settings');
    await page.waitFor(`document.querySelector('[data-toggle="showGrid"]')`);
    assert.equal(await page.eval(`document.querySelector('[data-toggle="showGrid"]').checked`), true);
    await page.eval(`(() => { const c = document.querySelector('[data-toggle="showGrid"]'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await page.eval(`(() => { const c = document.querySelector('[data-select="diagramTheme"]'); c.value = 'dark'; c.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(500);
    page.close();
    await closePopups(app);
    assert.equal(await W(app, 'w.state.settings.showGrid'), false);
    assert.equal(await app.main.eval(grid), false, 'the grid is gone from the canvas');
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'dark', 'the colour scheme reached the main window');
    await W(app, `a.updateSettings({ showGrid: true, diagramTheme: 'classic' })`);
  } },
  { group: 'Install', name: 'the first start uses the language chosen in the installer, later the user\'s own choice stays', async run(app) {
    const marker = path.join(app.config, 'install-language');
    const shown = async () => ({ setting: await W(app, 'w.state.settings.language'), menu: (await app.main.eval(`document.querySelector('[data-menu="file"]').textContent`)).trim() });
    try {
      assert.equal(await W(app, 'w.state.settings.language'), 'ko', 'this run so far is in Korean');
      await sleep(300);
      await app.quit();
      fs.writeFileSync(marker, 'en');
      await app.launch();
      assert.deepEqual(await shown(), { setting: 'en', menu: 'File' }, 'the installer ran in English');
      assert.equal(fs.existsSync(marker), false, 'read once');
      await sleep(300);
      await app.quit();
      await app.launch();
      assert.equal((await shown()).setting, 'en', 'stays');
      await W(app, `a.updateSettings({ language: 'ko' })`);
      await sleep(300);
      await app.quit();
      await app.launch();
      assert.deepEqual(await shown(), { setting: 'ko', menu: '파일' }, 'the user changed it: the installer does not ask again');
      await sleep(300);
      await app.quit();
      fs.writeFileSync(marker, 'ko');
      await app.launch();
      assert.equal((await shown()).setting, 'ko', 'installed in Korean');
    } finally {
      fs.rmSync(marker, { force: true });
      await W(app, `a.updateSettings({ language: 'ko' })`).catch(() => {});
    }
  } },
  { group: 'Settings', name: 'settings are read again at the next start', async run(app) {
    await W(app, `a.updateSettings({ theme: 'dracula', gridSize: 20, language: 'en', showRightPanel: false })`);
    const animationBefore = await W(app, 'w.state.settings.animation');
    await sleep(300);
    await app.quit();
    await app.launch();
    const s = await W(app, `({ theme: w.state.settings.theme, gridSize: w.state.settings.gridSize, language: w.state.settings.language, right: w.state.settings.showRightPanel, offered: w.state.settings.tutorialOffered })`);
    assert.deepEqual(s, { theme: 'dracula', gridSize: 20, language: 'en', right: false, offered: true });
    assert.match(await app.main.eval(`document.querySelector('[data-menu="file"]').textContent`), /File/);
    await sleep(1500);
    assert.equal(await app.hasPopup('welcome'), false, 'the welcome popup only comes once');
    assert.notEqual(await W(app, 'w.state.settings.animation'), animationBefore, 'every start picks another moving background');
    await W(app, `a.updateSettings({ theme: 'light', gridSize: 10, language: 'ko', showRightPanel: true })`);
  } },
  { group: 'Settings', name: 'first start after a fresh install: settings back to defaults, recent files, database connections and background image kept (once only)', async run(app) {
    const marker = path.join(app.config, 'install-reset');
    const recent = JSON.stringify([{ path: 'D:\\projects\\kept.myuml', title: 'kept' }]);
    await W(app, closeAllDocs);
    await app.main.eval(`(localStorage.setItem('myyoloworks.recent.v1', ${JSON.stringify(recent)}), 1)`);
    await W(app, `(a.updateSettings({ theme: 'monokai', zoom: 140, showLeftPanel: false, dbKind: 'postgres', dbHost: 'db.example', backgroundName: 'kept.png' }), 1)`);
    const settings = async () => JSON.parse(await W(app, 'JSON.stringify(w.state.settings)'));
    // Quit the way a user does (File › Exit): taskkill would lose localStorage that has not reached the disk yet.
    const quitAndStart = async () => {
      await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); w.run('exit'); return 1; })()`).catch(() => {});
      await Promise.race([app.exited, sleep(15000)]);
      app.main?.close();
      await app.kill();
      await app.launch();
    };
    await quitAndStart();
    const kept = await settings();
    assert.deepEqual([kept.theme, kept.zoom], ['monokai', 140], 'a normal restart keeps the settings');
    fs.writeFileSync(marker, '4242');
    await quitAndStart();
    const after = await settings();
    assert.deepEqual([after.theme, after.zoom, after.showLeftPanel], ['light', 100, true], 'preferences are back to the defaults');
    assert.deepEqual([after.dbKind, after.dbHost, after.backgroundName], ['postgres', 'db.example', 'kept.png'], 'database connection and background image stay');
    assert.equal(await app.main.eval(`localStorage.getItem('myyoloworks.recent.v1')`), recent, 'recent files stay');
    assert.equal(fs.existsSync(marker), false, 'the marker is used up');
    await W(app, `(a.updateSettings({ zoom: 120 }), 1)`);
    await quitAndStart();
    assert.equal((await settings()).zoom, 120, 'once only: later starts keep what the user sets');
    await W(app, `(a.updateSettings({ zoom: 100, dbKind: 'none', dbHost: 'localhost', backgroundName: '' }), 1)`);
    await app.main.eval(`(localStorage.removeItem('myyoloworks.recent.v1'), 1)`);
  } },

  // ───────────────────────── errors
  { group: 'Errors', name: 'errors show in a detailed popup that can be copied (opening a broken file)', async run(app) {
    await closePopups(app);
    const file = path.join(tempDir('bad'), 'broken.myuml');
    fs.writeFileSync(file, '{ not json');
    await W(app, `a.openPath(${JSON.stringify(file)}).then(() => 1)`);
    const page = await app.popup('error');
    await expectPopupWindow(app, page, 'error');
    const report = await page.eval(`document.querySelector('#error-detail').value`);
    assert.match(report, /broken\.myuml/);
    await page.click('[data-action="copy-error"]');
    await sleep(400);
    assert.ok(getClipboard().includes('broken.myuml'), 'copied to the clipboard');
    assert.ok(await page.eval(`document.querySelector('#copy-state').textContent.trim().length > 0`), 'says it was copied');
    page.close();
    await closePopups(app);
  } },
  { group: 'Errors', name: 'a backend panic is shown in a popup with its location and backtrace', async run(app) {
    await closePopups(app);
    await app.main.eval(`window.__TAURI_INTERNALS__.invoke('raise_test_panic').then(() => 1)`);
    const page = await app.popup('error');
    const report = await page.eval(`document.querySelector('#error-detail').value`);
    assert.match(report, /test panic/);
    assert.match(report, /lib\.rs/);
    page.close();
    await closePopups(app);
  } },

  // ───────────────────────── view & help
  { group: 'View', name: 'presentation: F5 starts, diagrams advance, Esc ends', async run(app) {
    await freshSample(app);
    await app.main.eval(`document.querySelector('.canvas-scroll').focus(); 1`);
    await app.main.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F5', code: 'F5', windowsVirtualKeyCode: 116, nativeVirtualKeyCode: 116 });
    await app.main.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F5', code: 'F5', windowsVirtualKeyCode: 116, nativeVirtualKeyCode: 116 });
    await app.main.waitFor(`!document.querySelector('#presentation').hidden`, { message: 'F5 starts the presentation' });
    const first = await app.main.eval(`document.querySelector('#presentation .present-bar span').textContent`);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#presentation svg'))`), 'the diagram is drawn');
    await app.main.key('ArrowRight');
    await sleep(300);
    assert.notEqual(await app.main.eval(`document.querySelector('#presentation .present-bar span').textContent`), first, 'the next diagram shows');
    await app.main.key('Escape');
    await app.main.waitFor(`document.querySelector('#presentation').hidden`, { message: 'Esc ends the presentation' });
    await sleep(400);
    assert.equal(await W(app, 'w.state.presenting ?? null'), null);
  } },
  { group: 'Help', name: 'start page header: user\'s guide, tutorial document and tutorial video buttons (icon and text), not cut at the minimum window width', async run(app) {
    await closePopups(app);
    await resize(app, 600, 500);
    await sleep(600);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(400);
    try {
      const hero = await app.main.eval(`(() => {
        const ids = ['guide', 'tutorial-doc', 'tutorial-video', 'help-menu', 'tutorial'];
        const buttons = ids.map((id) => document.querySelector('.start-hero [data-start="' + id + '"]'));
        if (buttons.some((b) => !b)) return null;
        const box = document.querySelector('.start-hero').getBoundingClientRect();
        return {
          width: innerWidth,
          rows: new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top / 8))).size,
          inside: buttons.every((b) => { const r = b.getBoundingClientRect(); return r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.right <= innerWidth + 0.5; }),
          icons: buttons.every((b) => Boolean(b.querySelector('svg'))),
          titles: buttons.map((b) => b.title),
          labels: buttons.slice(0, 3).map((b) => b.textContent.trim()),
        };
      })()`);
      assert.ok(hero, 'the three document buttons, Help and Start tutorial are in the start page header');
      assert.ok(hero.inside && hero.icons, `inside the header, with icons ${JSON.stringify(hero)}`);
      assert.ok(hero.rows <= 2, `one row (or wrapped neatly) at the minimum width ${JSON.stringify(hero)}`);
      assert.ok(hero.titles.every(Boolean), 'every button has a tooltip');
      assert.deepEqual(hero.labels, await W(app, `['action.userGuide', 'action.tutorialDoc', 'action.tutorialVideo'].map((k) => w.t(k))`));
      assert.deepEqual(await app.main.eval(`(${CLIP_CHECK}).filter((x) => x.includes('start-hero') || x.includes('doc-button') || x.includes('start-docs'))`), [], 'nothing in the header is cut off');
      // The Recent card holds recent items only: help is in the header and the menu.
      assert.equal(await app.main.eval(`document.querySelectorAll('.start-card.recent [data-start="guide"], .start-card.recent [data-start="tutorial-doc"], .start-card.recent [data-start="tutorial-video"], .start-card.recent [data-start="shortcuts"]').length`), 0);
    } finally {
      await resize(app, 1480, 900);
      await sleep(300);
    }
  } },
  { group: 'Help', name: 'user\'s guide: start page button → its own window (title, h1, chapters, language, find, same window on a second press, title bar close button) (real mouse)', async run(app) {
    await closeDocWindows(app);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(300);
    await clickOn(app.main, '.start-hero [data-start="guide"]');
    const page = await docWindow(app, 'guide');
    const win = await docOsWindow(app, '사용 설명서');
    assert.equal(win.owner, 0, 'a window of its own (not a popup of the main window)');
    assert.ok(win.style & WS_THICKFRAME, 'resizable');
    assert.ok(win.style & WS_MAXIMIZEBOX, 'maximizable');
    assert.ok(win.style & WS_CAPTION, 'with the system title bar');
    assert.match(await frameEval(page, `document.querySelector('h1').textContent`), /MyYOLOWorks 사용 설명서/);
    assert.equal(await frameEval(page, `getComputedStyle(document.querySelector('.topbar')).display`), 'none', 'the page\'s own bar gives way to the window\'s');
    // Chapters: h2 and h3 of the page; picking one scrolls there.
    const chapters = await page.eval(`[...document.querySelectorAll('[data-viewer-chapter] option')].slice(1).map((o) => o.textContent.trim())`);
    assert.ok(chapters.length > 20 && chapters.every((c) => c && !c.endsWith('#')), JSON.stringify(chapters.slice(0, 5)));
    await page.eval(`(() => { const s = document.querySelector('[data-viewer-chapter]'); s.value = s.options[12].value; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(300);
    assert.ok(await frameEval(page, 'window.scrollY > 200'), 'a chapter can be picked');
    // Find in page (Ctrl+F, typing, Enter): every match highlighted, the counter moves.
    await clickOn(page, '.viewer-title');
    await page.key('f', 2);
    assert.ok(await page.eval(`document.activeElement?.matches('[data-viewer-find]')`), 'Ctrl+F goes to the find box');
    await page.type('다이어그램');
    await sleep(200);
    await page.key('Enter');
    await sleep(200);
    const found = await page.eval(`document.querySelector('[data-find-count]').textContent`);
    assert.match(found, /^2\/\d+$/, `the second match after Enter (${found})`);
    assert.ok(Number(found.split('/')[1]) > 20, 'many matches');
    assert.ok(await frameEval(page, `window.CSS.highlights.has('mum-find') && window.CSS.highlights.has('mum-find-current')`), 'matches are highlighted');
    await clickOn(page, '[data-viewer="find-prev"]');
    assert.match(await page.eval(`document.querySelector('[data-find-count]').textContent`), /^1\//, 'previous match');
    // Language: the English page.
    // Each language choice shows its own flag (Korea · United Kingdom).
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-viewer="lang"]')].map((b) => [b.dataset.value, Boolean(b.querySelector('svg.flag')), b.querySelector('svg.flag')?.getBoundingClientRect().width > 10])`), [['ko', true, true], ['en', true, true]], 'flags on the language buttons');
    await clickOn(page, '[data-viewer="lang"][data-value="en"]');
    await page.waitFor(`/User's Guide/i.test(document.querySelector('.viewer-frame').contentDocument?.querySelector('h1')?.textContent ?? '') && document.querySelectorAll('[data-viewer-chapter] option').length > 20`, { timeout: 15000, message: 'the English guide' });
    assert.ok(await page.eval(`document.querySelector('[data-viewer="lang"][data-value="en"]').classList.contains('active')`));
    for (const button of ['print', 'external']) assert.ok(await page.eval(`Boolean(document.querySelector('[data-viewer="${button}"]')?.title)`), `${button} button`);
    // Choosing it again brings the same window back, no second one.
    await clickOn(app.main, '.start-hero [data-start="guide"]');
    await sleep(800);
    assert.equal((await app.windowInfo()).filter((w) => w.visible && w.title === win.title).length, 1, 'one guide window');
    assert.equal((await app.targets()).filter((target) => target.title === 'doc-guide').length, 1, 'one guide page');
    assert.match(await frameEval(page, `document.querySelector('h1').textContent`), /User's Guide/i, 'the same window, as it was left');
    await noErrorPopup(app, 'guide window');
    // The close button of its title bar (real mouse).
    await closeWithTitleBar(app, page, win.title);
  } },
  { group: 'Help', name: 'tutorial document: start page button → its own window (a picture per step, chapters, English, close) (real mouse)', async run(app) {
    await closeDocWindows(app);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(300);
    await clickOn(app.main, '.start-hero [data-start="tutorial-doc"]');
    const page = await docWindow(app, 'tutorial');
    const win = await docOsWindow(app, '튜토리얼 문서');
    const doc = await frameEval(page, `({ h1: document.querySelector('h1').textContent, steps: document.querySelectorAll('h3').length, images: document.images.length, raw: document.body.innerText.includes('<a id=') })`);
    assert.match(doc.h1, /MyYOLOWorks/);
    const steps = await W(app, 'w.domain.tutorialSteps()');
    assert.equal(doc.steps, steps, 'every tutorial step is in the document');
    assert.equal(doc.images, steps, 'with a picture each');
    assert.equal(doc.raw, false, 'no raw HTML shows as text');
    await page.eval(`(() => { const s = document.querySelector('[data-viewer-chapter]'); s.value = s.options[4].value; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(300);
    assert.ok(await frameEval(page, 'window.scrollY > 200'), 'a chapter can be picked');
    await clickOn(page, '[data-viewer="lang"][data-value="en"]');
    await page.waitFor(`/tutorial/i.test(document.querySelector('.viewer-frame').contentDocument?.querySelector('h1')?.textContent ?? '')`, { timeout: 10000, message: 'the English tutorial document' });
    await closeWithTitleBar(app, page, win.title);
    // Choosing it after closing opens it again.
    await clickOn(app.main, '.start-hero [data-start="tutorial-doc"]');
    const again = await docWindow(app, 'tutorial');
    await docOsWindow(app, '튜토리얼 문서');
    await closeWithTitleBar(app, again, win.title);
    await noErrorPopup(app, 'tutorial document window');
  } },
  { group: 'Help', name: 'help menu (start page help button): tutorial document, tutorial video and user\'s guide each in their own window (real clicks)', async run(app) {
    await closeDocWindows(app);
    const openHelp = async () => {
      await W(app, '(a.showStartPage(true), 1)');
      await screenSettled(app);
      await sleep(300);
      const button = await app.main.eval(`(() => { const h = document.querySelector('[data-start="help-menu"]'); const t = document.querySelector('.start-hero [data-start="tutorial"]'); return h && t ? { before: h.getBoundingClientRect().right <= t.getBoundingClientRect().left + 1, title: h.title } : null; })()`);
      assert.ok(button?.before && button.title, `the Help button sits left of "start the tutorial" ${JSON.stringify(button)}`);
      const since = await now(app);
      await clickOn(app.main, '[data-start="help-menu"]');
      const menu = await menuWindow(app, since);
      const ids = await menu.eval(`[...document.querySelectorAll('.menu-item')].map((i) => i.dataset.id)`);
      const place = await menu.eval('({ x: window.screenX, y: window.screenY })');
      return { menu, ids, place };
    };
    let { menu, ids, place } = await openHelp();
    assert.deepEqual(ids, ['tutorial', 'tutorialDoc', 'tutorialVideo', 'userGuide', 'shortcuts', 'settings', 'about'], 'the Help menu items (no welcome window: it opens by itself on the start page)');
    const button = await app.main.eval(`(() => { const r = document.querySelector('[data-start="help-menu"]').getBoundingClientRect(); return { bottom: window.screenY + r.bottom }; })()`);
    assert.ok(place.y >= button.bottom - 40, `the menu opens below the button ${JSON.stringify({ place, button })}`);
    const opened = [];
    for (const [id, kind, title] of [['tutorialDoc', 'tutorial', '튜토리얼 문서'], ['tutorialVideo', 'video', '튜토리얼 동영상'], ['userGuide', 'guide', '사용 설명서']]) {
      if (opened.length) ({ menu } = await openHelp());
      await clickOn(menu, `[data-id="${id}"]`);
      menu.close();
      const page = await docWindow(app, kind);
      opened.push({ page, title: (await docOsWindow(app, title)).title });
    }
    await noErrorPopup(app, 'help menu');
    assert.doesNotMatch(await app.main.eval(`document.querySelector('#statusbar .status-notice')?.textContent ?? ''`), new RegExp(await W(app, `w.t('error.docWindow')`)), 'no "cannot open" notice');
    for (const { page, title } of opened) await closeWithTitleBar(app, page, title);
  } },
  { group: 'Help', name: 'tutorial video: plays in its own window (duration, time advancing, chapter marks, jump to chapter, speed, full screen button) (real mouse)', async run(app) {
    const video = path.join(root, 'docs', 'video', 'MyYOLOWorks-Tutorial.mp4');
    if (!fs.existsSync(video)) return { skipped: 'no docs/video/MyYOLOWorks-Tutorial.mp4 (cargo xtask tutorial video)' };
    await closeDocWindows(app);
    await W(app, '(a.showStartPage(true), 1)');
    await screenSettled(app);
    await sleep(300);
    await clickOn(app.main, '.start-hero [data-start="tutorial-video"]');
    const page = await docWindow(app, 'video', `document.querySelector('video')?.readyState >= 1`);
    const win = await docOsWindow(app, '튜토리얼 동영상');
    assert.ok(win.style & WS_THICKFRAME && win.style & WS_MAXIMIZEBOX, 'resizable and maximizable');
    const info = await page.eval(`(() => { const v = document.querySelector('video'); return { duration: v.duration, controls: v.controls, src: v.currentSrc, message: !document.querySelector('[data-video-message]').hidden, marks: document.querySelectorAll('[data-video-marks] i').length, chapters: document.querySelectorAll('.video-chapter').length, steps: document.querySelectorAll('.video-step').length, options: document.querySelectorAll('[data-video-chapter] option').length - 1 }; })()`);
    assert.ok(info.duration > 60, `the video is longer than a minute (${info.duration} s)`);
    assert.ok(info.controls && !info.message, JSON.stringify(info));
    assert.ok(info.chapters >= 5 && info.marks === info.chapters && info.options === info.chapters, `chapter marks from the sidecar ${JSON.stringify(info)}`);
    assert.ok(info.steps >= 50, 'and every step');
    // A chapter in the list (real click) seeks there.
    const target = await page.eval(`Number(document.querySelectorAll('.video-chapter')[2].dataset.videoSeek)`);
    await clickOn(page, '.video-chapter-list section:nth-child(3) .video-chapter');
    await sleep(300);
    assert.ok(Math.abs(await page.eval(`document.querySelector('video').currentTime`) - target) < 1, 'the chapter starts playing from its mark');
    assert.ok(await page.eval(`document.querySelectorAll('.video-chapter')[2].classList.contains('active')`), 'and is shown as the current chapter');
    // Space plays; the time advances.
    await clickOn(page, '.viewer-title');
    await page.key(' ', 0, 'Space');
    await page.waitFor(`!document.querySelector('video').paused && document.querySelector('video').currentTime > ${target + 1}`, { timeout: 10000, message: 'the video plays' });
    // Speed 2×.
    await page.eval(`(() => { const s = document.querySelector('[data-video-speed]'); s.value = '2'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    assert.equal(await page.eval(`document.querySelector('video').playbackRate`), 2);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-video-speed] option')].map((o) => Number(o.value))`), [0.5, 0.75, 1, 1.25, 1.5, 2]);
    await page.key(' ', 0, 'Space');
    await page.waitFor(`document.querySelector('video').paused`, { timeout: 5000, message: 'Space pauses' });
    assert.ok(await page.eval(`Boolean(document.querySelector('[data-viewer="fullscreen"]')?.title)`), 'full screen button');
    await noErrorPopup(app, 'video window');
    await closeWithTitleBar(app, page, win.title);
  } },
  { group: 'Help', name: 'without the tutorial video the player says how to make it (not an error)', async run(app) {
    await app.restart([], { MYYOLOWORKS_TUTORIAL_VIDEO: path.join(tempDir('novideo'), 'missing.mp4') });
    await afterStart(app);
    try {
      await W(app, '(a.showStartPage(true), 1)');
      await screenSettled(app);
      await sleep(300);
      await clickOn(app.main, '.start-hero [data-start="tutorial-video"]');
      const page = await docWindow(app, 'video', `!document.querySelector('[data-video-message]').hidden && /tutorial video/.test(document.querySelector('[data-video-message]').textContent)`);
      const shown = await page.eval(`({ text: document.querySelector('[data-video-message]').textContent, video: !document.querySelector('video').hidden, src: document.querySelector('video').getAttribute('src') })`);
      assert.match(shown.text, /튜토리얼 동영상이 아직 없습니다\. cargo xtask tutorial video 로 만들 수 있습니다\./);
      assert.equal(shown.video, false, 'no empty player');
      assert.equal(shown.src, null);
      await noErrorPopup(app, 'missing video');
    } finally {
      await app.restart();
      await afterStart(app);
    }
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
    assert.ok(exited, 'the app ended with its main window (the guide window did not keep it running)');
  } },
  { group: 'Help', name: 'tutorial: start, next, Esc ends and restores everything (its own tab closes)', async run(app) {
    await freshSample(app);
    const docs = await W(app, 'w.state.docs.length');
    await W(app, '(a.startTutorial(), 1)');
    await app.main.waitFor(`window.__myyoloworks.tutorial().state().active && !window.__myyoloworks.tutorial().state().busy`, { timeout: 30000 });
    await app.main.waitFor(`Boolean(document.querySelector('.tour-card') && document.querySelector('.tour-outline'))`, { timeout: 15000 });
    for (let i = 0; i < 6; i++) {
      await app.main.click('[data-tour="next"]');
      await app.main.waitFor(`window.__myyoloworks.tutorial().state().index === ${i + 1} && !window.__myyoloworks.tutorial().state().busy`, { timeout: 30000 });
    }
    assert.equal(await W(app, 'w.state.docs.length'), docs + 1, 'the tutorial works on its own tab');
    await app.main.key('Escape');
    await sleep(1000);
    assert.equal(await W(app, 'w.state.docs.length'), docs, 'its tab closed');
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#tutorial-layer.active'))`), false);
    assert.equal(await W(app, 'w.popups.inline'), false, 'popups are OS windows again');
    await noErrorPopup(app, 'tutorial');
  } },
];
