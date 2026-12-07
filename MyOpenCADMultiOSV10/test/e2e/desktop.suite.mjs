// Desktop end-to-end cases against the real MyOpenCAD app (see harness.mjs).
// Each case gets the started App and throws on failure. Cases run in order and
// share the app; each starts from a known state (fresh document, sample, start
// page). Popups and document windows are their own OS windows here
// (app.popup(kind)); files go to os.tmpdir() folders only; nothing is printed.
// Where a person uses the mouse or keyboard the cases send real input: CDP
// Input events to the page, or the OS mouse (only after WindowFromPoint shows
// that the point is over this app's own window).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listTargets, Page, sleep, waitTarget } from './cdp.mjs';
import { root } from './harness.mjs';
import { CLIP_CHECK } from './clip-check.mjs';

const VERSION = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const TITLE = `MyOpenCAD v${VERSION}`;
const WS_THICKFRAME = 0x40000;
const WS_MAXIMIZEBOX = 0x10000;
const WS_CAPTION = 0xc00000;
// Every workbench the settings know (WORKBENCH_IDS in src/domain/settings.js).
const WORKBENCH_COUNT = JSON.parse(fs.readFileSync(path.join(root, 'src/domain/settings.js'), 'utf8')
  .match(/export const WORKBENCH_IDS = (\[[^\]]*\])/)[1].replace(/'/g, '"')).length;
// Places that scroll on purpose inside a popup (lists, code, the print preview).
const POPUP_SCROLL_CHECK = `(() => [...document.querySelectorAll('*')].filter((e) => {
  const style = getComputedStyle(e);
  return ['auto', 'scroll'].includes(style.overflowY) && e.scrollHeight > e.clientHeight + 1 && !['SELECT', 'TEXTAREA', 'PRE'].includes(e.tagName) && !e.closest('[data-scrolls], .result-list, .shortcut-list, .recent-list, .print-preview, .font-list');
}).map((e) => e.className || e.tagName))()`;

// ───────────────────────── generic helpers

// windowsHide: a console window would take the focus away (and close an open menu).
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }).toString().trim();
void ps;

/** Evaluates `expression` with w (the test hook), a (actions), api, doc (current document) in scope. */
const W = (app, expression) => app.main.eval(`(async () => { const w = window.__myopencad; const a = w.actions; const api = w.api; const doc = api.doc(); return ${expression}; })()`);
const J = async (app, expression) => JSON.parse(await W(app, `JSON.stringify(${expression})`));
const now = (app) => app.main.eval('Date.now()');
const idle = (app) => app.main.waitFor(`!window.__myopencad.state.busy && !window.__myopencad.state.recomputing`, { timeout: 60000 }).catch(() => {});
const invoke = (page, cmd, args = {}) => page.eval(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then(() => 1)`);
const resize = (app, width, height) => invoke(app.main, 'plugin:window|set_size', { label: 'main', value: { Logical: { width, height } } });
const setWindow = async (app, x, y, width, height) => {
  await invoke(app.main, 'plugin:window|unmaximize', { label: 'main' }).catch(() => {});
  await resize(app, width, height);
  await invoke(app.main, 'plugin:window|set_position', { label: 'main', value: { Logical: { x, y } } });
};
const mainWindow = async (app) => (await app.windowInfo()).find((w) => w.owner === 0 && w.visible && w.title === TITLE);

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `myopencad-e2e-${name}-`));
}

async function waitFile(file, test = () => true, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (fs.existsSync(file)) {
      const bytes = fs.readFileSync(file);
      if (bytes.length && test(bytes)) return bytes;
    }
    await sleep(150);
  }
  assert.fail(`${path.basename(file)} was not written (as expected) within ${timeout} ms`);
  return null;
}

async function closePopups(app) {
  await app.main.eval(`window.__myopencad.popups.closeAll().then(() => 1)`).catch(() => {});
  await sleep(200);
}

/** Popups of `kind` the main window opened since `since` (main-page clock): an error popup must not be among them. */
const opened = (app, kind, since) => W(app, `w.popups.opened.filter((o) => o.kind === ${JSON.stringify(kind)} && o.at >= ${since}).length`);
async function noErrorPopup(app, since, where) {
  const errors = await opened(app, 'error', since);
  if (errors) {
    const text = await app.popup('error', 3000).then((p) => p.eval(`document.querySelector('#error-detail')?.value ?? document.body.innerText`)).catch(() => '');
    assert.fail(`${where}: an error popup appeared ${text.slice(0, 600)}`);
  }
}

/**
 * A real click on the element `selector` of `page`: it is scrolled into view first, and the click fails when
 * something else covers its centre.
 */
async function clickOn(page, selector, options = {}) {
  const p = await page.eval(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) return null;
    e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, ok: Boolean(hit && (hit === e || e.contains(hit))), disabled: Boolean(e.disabled), hit: hit?.outerHTML.slice(0, 120) ?? null };
  })()`);
  if (!p) throw new Error(`${selector}: missing`);
  if (p.disabled) throw new Error(`${selector}: disabled`);
  if (!p.ok) throw new Error(`${selector}: covered by ${p.hit}`);
  await page.realClick(p.x, p.y, options);
  await sleep(100);
  return p;
}

/** Key press with a virtual key code the CDP helper does not know (F11 …). */
async function rawKey(page, key, vk, modifiers = 0) {
  const base = { key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

// ───────────────────────── documents

/** No documents, no popups, no sketch or task: the start page. */
async function startFresh(app) {
  await closePopups(app);
  await W(app, `(() => { if (w.tutorial()?.state?.().active) w.tutorial().stop(); if (api.isEditingSketch()) a.leaveSketch(false); if (w.state.task) a.finishTask(false); for (const tab of [...w.state.docs]) a.closeDoc(tab, { force: true }); if (w.state.settings.language !== 'en') a.updateSettings({ language: 'en' }); a.showStartPage(true); return 1; })()`);
  await sleep(250);
}

/** One new empty document in workbench `wb`. */
async function fresh(app, wb = 'part') {
  await startFresh(app);
  await W(app, `(() => { a.newDocument(); a.setWorkbench(${JSON.stringify(wb)}); return 1; })()`);
  await app.main.waitFor(`Boolean(document.querySelector('#viewport-host canvas')) && !document.querySelector('#viewport-host').closest('[hidden]')`, { timeout: 10000 });
  await sleep(250);
}

const objects = (app) => J(app, `doc ? doc.list().map((o) => ({ name: o.name, type: o.type, label: o.label })) : []`);
const resultErrors = (app) => J(app, `doc ? doc.list().filter((o) => doc.results.get(o.name)?.error).map((o) => o.name + ': ' + doc.results.get(o.name).error) : []`);
const volume = (app, name) => W(app, `(() => { const r = doc.results.get(${JSON.stringify(name)}); return r?.shape ? doc.shapeInfo(${JSON.stringify(name)}).Volume : null; })()`);
const reportText = (app) => W(app, `w.state.report.map((r) => r.text).join(' | ')`);

/** Runs a command the way a user does: a real click on its toolbar button when it is on the toolbar, else the command. */
async function command(app, id) {
  const onBar = await W(app, `(() => { const b = document.querySelector('#toolbar [data-command="${id}"]'); return Boolean(b && b.offsetParent && !b.disabled); })()`);
  if (onBar) await clickOn(app.main, `#toolbar [data-command="${id}"]`);
  else await W(app, `Promise.resolve(w.run(${JSON.stringify(id)})).then(() => 1)`);
  await idle(app);
  await sleep(150);
  return onBar;
}

/** Presses OK in the task panel (real click). */
async function taskOk(app) {
  await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 10000, message: 'the task panel shows OK' });
  await clickOn(app.main, '[data-task-ok]');
  await idle(app);
  await sleep(200);
}

/** The 3D view's canvas rectangle. */
const viewRect = (app) => J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
/** Client point of a world point, and what a click there would pick ({ kind, point } or null). */
const probe = (app, p) => J(app, `(() => { const vp = w.viewport(); const c = vp.canvas.getBoundingClientRect(); const s = vp.toScreen(${JSON.stringify(p)}); const x = c.left + s.x; const y = c.top + s.y; const hit = vp.pick(x, y); return { x, y, kind: hit?.kind ?? null, point: hit?.point ?? null }; })()`);
/** Waits until the camera stops moving (view changes glide). */
async function settleView(app) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const cam = await W(app, `JSON.stringify(w.viewport().cameraState())`);
    if (cam === last) return;
    last = cam;
    await sleep(120);
  }
}
const isoView = (app) => W(app, `(() => { w.viewport().setView('iso', { animate: false, fit: true }); return 1; })()`).then(() => sleep(400));

// ───────────────────────── OS windows

/**
 * The menu window (one prewarmed OS window reused by every menu) once it shows a menu opened at or after
 * `since` (main-page clock) — never the items of an older menu.
 */
async function menuWindow(app, since, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    const target = await waitTarget(app.port, (item) => item.title === 'popup-menu', Math.max(1000, end - Date.now()));
    const page = await new Page(target).open().catch((error) => { last = error; return null; });
    if (!page) { await sleep(200); continue; }
    try {
      await page.waitFor(`(window.__myopencadPopup?.state.params.at ?? 0) >= ${since} && Boolean(document.querySelector('.popup-menu .menu-item'))`, { timeout: Math.max(1000, end - Date.now()) });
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

/** Brings the main window to the foreground (a menu window closes when the focus goes elsewhere). */
async function focusMain(app) {
  const main = await mainWindow(app);
  if (!main) return;
  await app.shell(`& { ${OS_INPUT};$h=[IntPtr]${main.handle};for($k=0;$k -lt 5 -and [MI]::GetForegroundWindow() -ne $h;$k++){[MI]::keybd_event(0x12,0,0,[UIntPtr]::Zero);[MI]::keybd_event(0x12,0,2,[UIntPtr]::Zero);[void][MI]::SetForegroundWindow($h);Start-Sleep -Milliseconds 120};Write-Output "done" }`);
}

/**
 * Opens a menu with a real click on `selector` of the main window. Without `fn` it returns the menu window's
 * page; with `fn(page)` it runs `fn` (which does its own checks) and returns its result. A menu closes when it
 * loses the focus — another window of the desktop can take it — so a failed attempt is repeated (3 at most)
 * with the main window brought to the front.
 */
async function openMenuBy(app, selector, fn) {
  for (let attempt = 0; ; attempt++) {
    let page = null;
    try {
      await focusMain(app);
      const since = await now(app);
      await clickOn(app.main, selector);
      page = await menuWindow(app, since, 6000);
      if (!fn) return page;
      return await fn(page);
    } catch (error) {
      if (attempt >= 2) throw error;
      await closePopups(app);
      await sleep(400);
    } finally {
      if (fn) page?.close();
    }
  }
}

/** The visible OS windows of this app, waiting until one titled `title` shows. */
async function osWindowTitled(app, title, timeout = 8000) {
  let windows = [];
  const end = Date.now() + timeout;
  for (let i = 0; i === 0 || Date.now() < end; i++) {
    if (i) await sleep(150);
    windows = (await app.windowInfo()).filter((w) => w.visible);
    const hit = windows.find((w) => w.title === title);
    if (hit) return { hit, windows };
  }
  assert.fail(`no visible OS window "${title}" (${JSON.stringify(windows.map((w) => w.title))})`);
  return null;
}

/** OS window checks for a popup: its own window titled "<title> — MyOpenCAD vX", owned by the main window, fixed size, no scroll bars. */
async function expectPopupWindow(app, page, kind, { resizable = false } = {}) {
  assert.equal(await page.eval('document.title'), `popup-${kind}`);
  const head = await page.eval(`(() => { const h = document.querySelector('.popup-head h2'); return h ? { icon: Boolean(h.querySelector('svg')), text: h.textContent.trim(), drag: Boolean(document.querySelector('[data-window-drag]')) } : null; })()`);
  assert.ok(head?.icon && head.text, `${kind}: the header has an icon and a title (${JSON.stringify(head)})`);
  assert.ok(head.drag, `${kind}: it can be moved by its title bar`);
  assert.deepEqual(await page.eval(POPUP_SCROLL_CHECK), [], `${kind}: no scroll bars inside the popup`);
  const { hit: popup, windows } = await osWindowTitled(app, `${head.text} — ${TITLE}`);
  const main = windows.find((w) => w.owner === 0 && w.title === TITLE);
  assert.ok(main, 'the main window is found');
  assert.equal(popup.owner, main.handle, `${kind}: owned by the main window (it closes with it)`);
  if (!resizable) assert.equal(popup.style & WS_THICKFRAME, 0, `${kind}: fixed size`);
  return { main, popup };
}

/** OS mouse input (SetCursorPos + mouse_event) for what only the real mouse does (the window's resize grip). */
const OS_INPUT = `if (-not ('MI' -as [type])) { Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class MI{[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(P p);[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint f);[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern void keybd_event(byte k,byte s,uint f,UIntPtr e);[DllImport("user32.dll")]public static extern bool ClientToScreen(IntPtr h,ref P p);[DllImport("user32.dll")]public static extern bool SetWindowPos(IntPtr h,IntPtr a,int x,int y,int cx,int cy,uint f);public struct P{public int X,Y;}}' }`;

/**
 * Runs OS mouse actions on the main window: { at: client CSS point } moves the cursor (in steps from the last
 * point when `steps` is given), { down } / { up } press and release the left button, { wait: ms } pauses.
 * Safety: a press only happens when the window under the cursor is this app's main window; otherwise the
 * gesture stops there ("blocked") and nothing is pressed (never a click into another program).
 */
async function osMouse(app, actions) {
  const main = await mainWindow(app);
  assert.ok(main, 'the main window for the OS mouse');
  const dpr = await app.main.eval('devicePixelRatio');
  let body = `${OS_INPUT};$h=[IntPtr]${main.handle};for($k=0;$k -lt 5 -and [MI]::GetForegroundWindow() -ne $h;$k++){[MI]::keybd_event(0x12,0,0,[UIntPtr]::Zero);[MI]::keybd_event(0x12,0,2,[UIntPtr]::Zero);[void][MI]::SetForegroundWindow($h);Start-Sleep -Milliseconds 120};$o=New-Object MI+P;$o.X=0;$o.Y=0;[void][MI]::ClientToScreen($h,[ref]$o);$p=New-Object MI+P;$p.X=$o.X;$p.Y=$o.Y`;
  let last = null;
  for (const a of actions) {
    if (a.at) {
      const steps = a.steps && last ? a.steps : 1;
      for (let i = 1; i <= steps; i++) {
        const x = last && steps > 1 ? last.x + ((a.at.x - last.x) * i) / steps : a.at.x;
        const y = last && steps > 1 ? last.y + ((a.at.y - last.y) * i) / steps : a.at.y;
        body += `;$p.X=$o.X+${Math.round(x * dpr)};$p.Y=$o.Y+${Math.round(y * dpr)};[void][MI]::SetCursorPos($p.X,$p.Y);Start-Sleep -Milliseconds ${steps > 1 ? 25 : 120}`;
      }
      last = a.at;
    }
    if (a.down) body += `;$under=[int64][MI]::GetAncestor([MI]::WindowFromPoint($p),2);if($under -ne [int64]$h){Write-Output "blocked under=$under main=$([int64]$h)";return};[MI]::mouse_event(2,0,0,0,[UIntPtr]::Zero)`;
    if (a.up) body += ';[MI]::mouse_event(4,0,0,0,[UIntPtr]::Zero)';
    if (a.wait) body += `;Start-Sleep -Milliseconds ${a.wait}`;
  }
  body += ';Write-Output "done"';
  const out = await app.shell(`& { ${body} }`);
  await sleep(300);
  return out;
}

// ───────────────────────── document windows (user's guide, tutorial)

const DOC_LABELS = ['doc-guide', 'doc-tutorial'];

async function closeDocWindows(app) {
  await app.main.eval(`Promise.all(${JSON.stringify(DOC_LABELS)}.map((label) => window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label }).catch(() => 1))).then(() => 1)`).catch(() => {});
  await sleep(400);
}

/** The page of the document window of `kind` once it shows its document. */
async function docWindow(app, kind, timeout = 25000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    const target = await waitTarget(app.port, (item) => item.title === `doc-${kind}`, Math.max(1000, end - Date.now()));
    const page = await new Page(target).open().catch((error) => { last = error; return null; });
    if (!page) { await sleep(200); continue; }
    try {
      await page.waitFor(`Boolean(document.querySelector('[data-viewer="print"]') && document.querySelector('.viewer-frame')?.contentDocument?.querySelector('h1'))`, { timeout: Math.max(1000, end - Date.now()), message: `doc-${kind} shows its document` });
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

// ───────────────────────── toolbar measurement

/** Toolbar problems in the main window: buttons without icon or outside the window, rows that overflow, groups split over lines. */
const TOOLBAR_CHECK = `(() => {
  const t = document.querySelector('#toolbar');
  const W = document.documentElement.clientWidth;
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const buttons = [...t.querySelectorAll('.tool-button')].filter(shown);
  const id = (b) => b.dataset.command ?? b.dataset.flyoutOpen ?? b.className;
  const lines = (list) => new Set(list.filter(shown).map((b) => Math.round(b.getBoundingClientRect().top))).size;
  const rows = [...t.querySelectorAll('.toolbar-row')].filter(shown);
  return {
    width: W,
    buttons: buttons.length,
    noIcon: buttons.filter((b) => !b.querySelector('svg')).map(id),
    outside: buttons.filter((b) => { const r = b.getBoundingClientRect(); return r.right > W + 0.5 || r.left < -0.5 || r.width < 6 || r.height < 6; }).map(id),
    covered: buttons.filter((b) => { const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(hit && (hit === b || b.contains(hit))); }).map(id),
    overflow: [t, ...rows].filter((r) => r.scrollWidth > r.clientWidth + 1).map((r) => r.className || r.id),
    firstRowLines: rows[0] ? lines([...rows[0].querySelectorAll('.tool-button')]) : 0,
    splitGroups: [...t.querySelectorAll('.wb-row .tool-group')].filter((g) => lines([...g.querySelectorAll('.tool-button')]) > 1).map((g) => g.dataset.toolbar),
    wbButtons: rows[1] ? [...rows[1].querySelectorAll('.tool-button')].filter(shown).length : 0,
    wbLines: rows[1] ? new Set([...rows[1].querySelectorAll('.tool-group')].filter(shown).map((g) => Math.round(g.getBoundingClientRect().top))).size : 0,
  };
})()`;

function assertToolbar(m, where) {
  assert.deepEqual(m.noIcon, [], `${where}: every toolbar button has an icon`);
  assert.deepEqual(m.outside, [], `${where}: no toolbar button outside the window (${m.width} px)`);
  assert.deepEqual(m.covered, [], `${where}: no toolbar button covered`);
  assert.deepEqual(m.overflow, [], `${where}: no toolbar row overflows (no hidden part, no scrolling)`);
  assert.equal(m.firstRowLines, 1, `${where}: the first toolbar row is one line`);
  assert.deepEqual(m.splitGroups, [], `${where}: no toolbar group is split over two lines`);
}

// ───────────────────────── cases

export const cases = [
  // ───────────────────────── first start
  {
    group: 'first start', name: 'a window over the start page asks whether to run the tutorial; its box and Settings › Start page turn it off',
    async run(app) {
      // The harness starts without the welcome window: this start has it, as a real first start does.
      await app.restart([], { MYOPENCAD_NO_WELCOME: '' });
      const welcome = await app.popup('welcome', 20000);
      assert.equal(await app.main.eval(`!document.querySelector('#start-page').hidden`), true, 'over the start page');
      const choices = await welcome.eval(`[...document.querySelectorAll('[data-action="choice"]')].map((b) => b.dataset.value)`);
      assert.deepEqual(choices.sort(), ['later', 'sample', 'tutorial'], 'tutorial, sample or later');
      assert.equal(await welcome.eval(`document.querySelector('[data-toggle="showWelcome"]').checked`), true, 'its "show at start" box is on');
      await clickOn(welcome, '[data-action="choice"][data-value="later"]');
      await app.main.waitFor(`!window.__myopencad.popups.isOpen('welcome')`, { timeout: 5000, message: '"Later" closes it' });
      welcome.close();
      assert.equal(await W(app, 'Boolean(w.tutorial()?.state().active)'), false, 'no tour started');
      assert.equal(await app.main.eval(`Boolean(document.querySelector('#start-page .start-banner [data-start="tutorial"]'))`), true, 'the start page banner still offers the tutorial');
      // Settings › Start page has the same switch.
      await W(app, `(w.popups.open('settings', { tab: 'start' }), 1)`);
      const settings = await app.popup('settings');
      await settings.waitFor(`Boolean(document.querySelector('.settings-start [data-toggle="showWelcome"]'))`, { timeout: 5000, message: 'the switch in Settings › Start page' });
      await clickOn(settings, 'label.switch-wrap:has([data-toggle="showWelcome"])');
      await app.main.waitFor(`window.__myopencad.state.settings.showWelcome === false`, { timeout: 5000, message: 'the switch turns it off' });
      settings.close();
      await closePopups(app);
      // A normal quit: a killed process may not have written the settings (local storage) yet.
      await app.quit();
      await app.launch([], { MYOPENCAD_NO_WELCOME: '' });
      await sleep(2500);
      assert.equal(await app.hasPopup('welcome'), false, 'turned off: no window at the next start');
      await W(app, `(() => { a.updateSettings({ showWelcome: true }); return 1; })()`);
      // Not over documents: only on the start page.
      await W(app, `(a.newDocument(), 1)`);
      await W(app, `(a.openWelcome(), 1)`);
      await sleep(1500);
      assert.equal(await app.hasPopup('welcome'), false, 'no welcome window away from the start page');
      // The rest of the run is in English (the test output is English too).
      await W(app, `(() => { a.updateSettings({ language: 'en' }); return 1; })()`);
      await sleep(300);
    },
  },

  // ───────────────────────── window
  {
    group: 'window', name: 'the title is "MyOpenCAD v<version>"; the title row shows the brand, the version and the document name',
    async run(app) {
      await fresh(app, 'part');
      const name = await W(app, `doc.label`);
      const main = await mainWindow(app);
      assert.ok(main, `the main window titled "${TITLE}" (${JSON.stringify((await app.windowInfo()).map((w) => w.title))})`);
      assert.equal(await app.main.eval('document.title'), TITLE);
      const brand = await app.main.eval(`({ name: document.querySelector('#menubar .app-brand-name')?.textContent, version: document.querySelector('#menubar .app-brand-version')?.textContent, project: document.querySelector('#menubar .app-brand-project-name')?.textContent, icon: Boolean(document.querySelector('#menubar img.app-brand-icon')?.naturalWidth) })`);
      assert.deepEqual([brand.name, brand.version, brand.icon], ['MyOpenCAD', `v${VERSION}`, true], JSON.stringify(brand));
      assert.ok(brand.project && brand.project.includes(name), `the document name "${name}" is in the title row (${brand.project})`);
      // No system title bar above the page: the menu bar row is the title bar.
      const clientTop = Number(await app.shell(`${OS_INPUT};$p=New-Object MI+P;$p.X=0;$p.Y=0;[void][MI]::ClientToScreen([IntPtr]${main.handle},[ref]$p);$p.Y`));
      assert.ok(clientTop - main.top <= 10, `no system title bar (client top ${clientTop}, window top ${main.top})`);
      // A modified document is marked.
      await W(app, `a.create('part.box')`);
      await idle(app);
      assert.ok(await app.main.eval(`document.querySelector('#menubar .app-brand-project').classList.contains('dirty')`), 'a modified document is marked in the title row');
    },
  },
  {
    group: 'window', name: 'window buttons: maximize and restore with real clicks, the tooltip follows',
    async run(app) {
      await fresh(app, 'part');
      await setWindow(app, 100, 60, 1500, 900);
      await sleep(500);
      const state = async () => { const w = (await app.windowInfo()).find((x) => x.owner === 0 && x.title === TITLE); return { zoomed: w.zoomed, iconic: w.iconic, tip: await app.main.eval(`document.querySelector('[data-window="maximize"]').title`) }; };
      const before = await state();
      assert.equal(before.zoomed, false);
      await clickOn(app.main, '[data-window="maximize"]');
      await app.main.waitFor(`window.__myopencad.state.maximized === true`, { timeout: 5000, message: 'maximized' });
      await sleep(300);
      const max = await state();
      assert.ok(max.zoomed && max.tip !== before.tip, `maximized, the button says restore ${JSON.stringify(max)}`);
      await clickOn(app.main, '[data-window="maximize"]');
      await app.main.waitFor(`window.__myopencad.state.maximized === false`, { timeout: 5000, message: 'restored' });
      await sleep(300);
      const restored = await state();
      assert.ok(!restored.zoomed && restored.tip === before.tip, `restored ${JSON.stringify(restored)}`);
    },
  },
  {
    group: 'window', name: 'at the minimum width both toolbar rows stay unclipped (no overflow, no split group, nothing outside or covered)',
    async run(app) {
      await fresh(app, 'partdesign');
      const problems = [];
      try {
        for (const wb of ['partdesign', 'sketcher', 'draft', 'part']) {
          await W(app, `(() => { a.setWorkbench(${JSON.stringify(wb)}); return 1; })()`);
          await sleep(300);
          const min = await W(app, 'w.state.minWidth');
          assert.ok(min >= 1000, `minimum width ${min}`);
          await resize(app, 600, 500);
          await app.main.waitFor(`document.documentElement.clientWidth >= ${min - 2}`, { timeout: 5000, message: `${wb}: the window keeps its minimum width ${min}` }).catch((error) => problems.push(error.message));
          await sleep(300);
          const m = await J(app, TOOLBAR_CHECK);
          try { assertToolbar(m, `${wb} at ${m.width} px`); } catch (error) { problems.push(error.message); }
          // "outside the window" by under 1.5 px is the fractional viewport width (clientWidth is rounded down).
          const clipped = (await app.main.eval(CLIP_CHECK)).filter((x) => /tool-|toolbar|menubar|app-brand|window-button|title-toggle/.test(x)).flatMap((x) => x.split('; ')).filter((x) => { const m = /→ ([\d.-]+),([\d.-]+) \/ (\d+)x(\d+)\]/.exec(x); return !m || Number(m[1]) - Number(m[3]) > 1.5 || Number(m[2]) - Number(m[4]) > 1.5; });
          if (clipped.length) problems.push(`${wb}: ${clipped.join('; ')} ${JSON.stringify(await app.main.eval(`({ min: window.__myopencad.state.minWidth, client: document.documentElement.clientWidth, inner: innerWidth, outer: outerWidth, dpr: devicePixelRatio, body: document.body.getBoundingClientRect().width, bar: document.querySelector('#menubar').getBoundingClientRect().width })`))}`);
          await resize(app, 1500, 900);
          await sleep(300);
        }
      } finally {
        await resize(app, 1500, 900);
      }
      assert.deepEqual(problems, []);
    },
  },
  {
    group: 'window', name: 'SetWindowPos narrower than the minimum (as Snap does): the window grows back, the toolbars stay unclipped',
    async run(app) {
      await fresh(app, 'partdesign');
      await setWindow(app, 100, 60, 1500, 900);
      await sleep(500);
      const min = await W(app, 'w.state.minWidth');
      const main = await mainWindow(app);
      // SWP_NOZORDER | SWP_NOACTIVATE: only the size changes.
      await app.shell(`${OS_INPUT};[void][MI]::SetWindowPos([IntPtr]${main.handle},[IntPtr]::Zero,${main.left},${main.top},500,${main.bottom - main.top},0x14)`);
      await app.main.waitFor(`document.documentElement.clientWidth >= ${min - 2}`, { timeout: 5000, message: `the window grows back to its minimum width ${min}` });
      await sleep(400);
      assertToolbar(await J(app, TOOLBAR_CHECK), 'after SetWindowPos');
      await setWindow(app, 100, 60, 1500, 900);
      await sleep(300);
    },
  },
  {
    group: 'window', name: 'the resize grip in the lower right corner resizes the window (real OS mouse)',
    async run(app) {
      await fresh(app, 'part');
      await setWindow(app, 100, 60, 1300, 800);
      await sleep(600);
      const grip = await app.main.eval(`(() => { const g = document.querySelector('[data-resize-grip]'); const r = g.getBoundingClientRect(); return { right: innerWidth - r.right, bottom: innerHeight - r.bottom, cursor: getComputedStyle(g).cursor, title: g.title, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      assert.ok(grip.right < 1 && grip.bottom < 1, `in the corner ${JSON.stringify(grip)}`);
      assert.equal(grip.cursor, 'nwse-resize');
      assert.ok(grip.title, 'with a tooltip');
      const before = await app.main.eval('({ w: innerWidth, h: innerHeight })');
      let after = before;
      const outs = [];
      // The press can miss while Windows keeps another window in front for a moment: try again.
      for (let attempt = 0; attempt < 4 && !(after.w > before.w + 40); attempt++) {
        outs.push(await osMouse(app, [{ at: { x: grip.x - 20, y: grip.y - 20 } }, { at: { x: grip.x, y: grip.y }, steps: 3 }, { wait: 200 }, { down: true }, { wait: 400 }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ at: { x: grip.x + 12 * i, y: grip.y + 8 * i } })), { wait: 150 }, { up: true }]));
        await sleep(500);
        after = await app.main.eval('({ w: innerWidth, h: innerHeight })');
        if (outs.at(-1).includes('blocked')) await sleep(800);
      }
      await setWindow(app, 100, 60, 1500, 900);
      await sleep(300);
      assert.ok(after.w > before.w + 40 && after.h > before.h + 25, `the window grew ${JSON.stringify(before)} → ${JSON.stringify(after)} (${outs.join(' | ')})`);
    },
  },
  {
    group: 'window', name: 'a second launch opens a second window: both run, the later one is offset, shows the start page and does not restore the session',
    async run() {
      // Two real copies without MYOPENCAD_MULTI, sharing one lock folder and one WebView2 profile
      // (as two starts of the installed program do). Both pages are on the same debugging port.
      const lockDir = tempDir('lock');
      const profile = tempDir('profile2');
      const exe = path.join(root, 'src-tauri', 'target', 'debug', 'myopencad.exe');
      const port = 9700 + Math.floor(Math.random() * 200);
      const env = { ...process.env, MYOPENCAD_LOCK_DIR: lockDir, MYOPENCAD_CONFIG_DIR: profile, MYOPENCAD_DATA_DIR: profile, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, MYOPENCAD_NO_OPEN: '1', MYOPENCAD_NO_WELCOME: '1' };
      delete env.MYOPENCAD_MULTI;
      delete env.ELECTRON_RUN_AS_NODE;
      const kept = path.join(lockDir, 'kept.myocad');
      const mains = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json().catch(() => [])).filter((t) => t.type === 'page' && t.url.startsWith('http') && !String(t.title).startsWith('popup-') && !String(t.title).startsWith('doc-'));
      // A popup window (the welcome window, the prewarmed menu) loads the same index.html and only names itself
      // "popup-<kind>" once its script runs: a page that turns out to be one is passed over.
      const attach = async (known) => {
        const skip = [...known];
        for (let i = 0; i < 300; i++) {
          const target = (await mains().catch(() => [])).find((t) => !skip.includes(t.id));
          if (target) {
            const page = await new Page(target).open();
            await page.waitFor(`/^(popup|doc)-/.test(document.title) || Boolean(window.__myopencad && document.querySelector('#toolbar .tool-button') && document.querySelector('#statusbar .status-item'))`, { timeout: 60000 });
            if (!/^(popup|doc)-/.test(await page.eval('document.title'))) return page;
            page.close();
            skip.push(target.id);
            continue;
          }
          await sleep(150);
        }
        throw new Error('main page not found');
      };
      const visibleMain = (pid) => [].concat(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test', 'e2e', 'dialogs.ps1'), '-ProcessId', String(pid)], { windowsHide: true }).toString() || '[]')).filter((w) => w.title === TITLE);
      const facts = (page) => page.eval(`(async () => ({ instance: await window.__TAURI_INTERNALS__.invoke('instance_info'), docs: window.__myopencad.state.docs.length, start: !document.querySelector('#start-page').hidden, session: localStorage.getItem('myopencad.session.v1'), x: screenX, y: screenY }))()`);
      const kill = (child) => spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      const first = spawn(exe, [], { env, stdio: 'ignore' });
      let second;
      const pages = [];
      try {
        const one = await attach([]);
        pages.push(one);
        // What a later copy must not restore: session restore on, a file "open".
        await one.eval(`(() => { const s = JSON.parse(localStorage.getItem('myopencad.settings.v1') || '{}'); Object.assign(s, { restoreSession: true, tutorialOffered: true, showWelcome: false }); localStorage.setItem('myopencad.settings.v1', JSON.stringify(s)); localStorage.setItem('myopencad.session.v1', JSON.stringify({ files: [${JSON.stringify(kept)}] })); return 1; })()`);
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
        assert.match(b.session, /kept\.myocad/, 'and leaves the session of the first alone');
        // Ending the second leaves the first running.
        await two.eval(`window.__TAURI_INTERNALS__.invoke('quit_app'), 1`).catch(() => {});
        for (let i = 0; i < 60 && second.exitCode == null; i++) await sleep(150);
        assert.notEqual(second.exitCode, null, 'the second copy ended');
        await sleep(500);
        assert.equal(first.exitCode, null, 'the first copy is still running');
        assert.equal((await facts(one)).instance.first, true, 'and still answers');
      } finally {
        for (const page of pages) page.close?.();
        kill(first);
        if (second) kill(second);
        await sleep(800);
      }
    },
  },

  // ───────────────────────── menus
  {
    group: 'menus', name: 'every menu bar menu opens as an OS popup window owned by the main window; every item has an icon (real clicks)',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'partdesign');
      const menus = await app.main.eval(`[...document.querySelectorAll('#menubar [data-menu]')].map((b) => b.dataset.menu)`);
      assert.ok(menus.length >= 8, `${menus.length} menus: ${menus}`);
      const problems = [];
      for (const id of menus) {
        problems.push(...await openMenuBy(app, `#menubar [data-menu="${id}"]`, async (page) => {
          const found = [];
          const info = await page.eval(`({ title: document.querySelector('.popup-menu').getAttribute('aria-label'), items: document.querySelectorAll('.popup-menu .menu-item').length, noIcon: [...document.querySelectorAll('.menu-item')].filter((i) => !i.querySelector('.menu-icon svg')).map((i) => i.dataset.id), x: screenX, y: screenY })`);
          if (!info.items) found.push(`${id}: empty`);
          if (info.noIcon.length) found.push(`${id}: items without icon ${info.noIcon}`);
          const { hit, windows } = await osWindowTitled(app, `${info.title} — ${TITLE}`, 4000);
          const main = windows.find((w) => w.owner === 0 && w.title === TITLE);
          if (hit.owner !== main?.handle) found.push(`${id}: the menu window is not owned by the main window`);
          // Under its menu bar button.
          const button = await app.main.eval(`(() => { const r = document.querySelector('#menubar [data-menu="${id}"]').getBoundingClientRect(); return { x: window.screenX + r.left, bottom: window.screenY + r.bottom }; })()`);
          if (info.y < button.bottom - 40 || Math.abs(info.x - button.x) > 60) found.push(`${id}: not under its button ${JSON.stringify({ info, button })}`);
          await page.key('Escape');
          return found;
        }));
        await sleep(300);
      }
      assert.deepEqual(problems, []);
      await noErrorPopup(app, since0, 'menus');
    },
  },
  {
    group: 'menus', name: 'menu items run their commands: File › New, View › Draw style › Wireframe, Help › About (real clicks)',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'part');
      await openMenuBy(app, '#menubar [data-menu="file"]', async (page) => {
        const docs = await W(app, 'w.state.docs.length');
        await clickOn(page, '[data-id="std.new"]');
        await app.main.waitFor(`window.__myopencad.state.docs.length === ${docs + 1}`, { timeout: 5000, message: 'File › New adds a document' });
      });
      // A submenu opens beside its row; its item runs.
      await W(app, `(() => { a.create('part.box'); return 1; })()`);
      await idle(app);
      await openMenuBy(app, '#menubar [data-menu="view"]', async (page) => {
        const row = await page.eval(`[...document.querySelectorAll('.menu-item.has-sub')].find((i) => /Draw style/.test(i.textContent))?.dataset.id`);
        assert.ok(row, 'View › Draw style');
        await clickOn(page, `[data-id="${row}"]`);
        await page.waitFor(`Boolean(document.querySelector('.popup-menu[data-level="1"] [data-id="view.style.wireframe"]'))`, { timeout: 4000, message: 'the submenu opens' });
        await sleep(200);
        await clickOn(page, '.popup-menu[data-level="1"] [data-id="view.style.wireframe"]');
        await app.main.waitFor(`window.__myopencad.state.settings.displayStyle === 'wireframe'`, { timeout: 5000, message: 'wireframe' });
      });
      await W(app, `Promise.resolve(w.run('view.style.shadedEdges')).then(() => 1)`);
      await openMenuBy(app, '#menubar [data-menu="help"]', async (page) => {
        const since = await now(app);
        await clickOn(page, '[data-id="help.about"]');
        await app.main.waitFor(`window.__myopencad.popups.opened.some((o) => o.kind === 'about' && o.at >= ${since})`, { timeout: 5000, message: `Help › About opens the about window (${JSON.stringify(await J(app, 'w.popups.opened.slice(-6)'))}, menu errors ${JSON.stringify(page.errors)})` });
      });
      const about = await app.popup('about');
      assert.match(await about.eval('document.body.innerText'), new RegExp(VERSION.replace(/\./g, '\\.')));
      about.close();
      await closePopups(app);
      await noErrorPopup(app, since0, 'menu items');
    },
  },

  // ───────────────────────── workbenches
  {
    group: 'workbenches', name: `the picker lists all ${WORKBENCH_COUNT} workbenches; each is chosen with a real click and its toolbar shows icons without clipping`,
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'part');
      await setWindow(app, 60, 40, 1500, 900);
      await sleep(500);
      const list = await J(app, `w.workbenches()`);
      assert.equal(list.length, WORKBENCH_COUNT, `${list.length} workbenches: ${list}`);
      const problems = [];
      const toolbars = new Set();
      for (const wb of [...list.filter((x) => x !== 'part'), 'part']) {
        await openMenuBy(app, '[data-workbench-picker]', async (page) => {
          const ids = await page.eval(`[...document.querySelectorAll('.menu-item')].map((i) => i.dataset.id)`);
          if (ids.length !== list.length) problems.push(`the picker lists ${ids.length} items`);
          await clickOn(page, `[data-id="custom:wb:${wb}"]`);
          await app.main.waitFor(`window.__myopencad.state.workbench === ${JSON.stringify(wb)}`, { timeout: 4000, message: `${wb} is chosen` });
        }).catch((error) => problems.push(error.message));
        await sleep(250);
        const m = await J(app, TOOLBAR_CHECK);
        try { assertToolbar(m, wb); } catch (error) { problems.push(error.message); }
        if (!m.wbButtons) problems.push(`${wb}: no workbench toolbar`);
        toolbars.add(await app.main.eval(`[...document.querySelectorAll('.wb-row [data-command]')].map((b) => b.dataset.command).join(',')`));
        const status = await app.main.eval(`document.querySelector('#statusbar [data-command="std.workbench"]')?.textContent.trim() ?? ''`);
        const picker = await app.main.eval(`document.querySelector('[data-workbench-picker]').textContent.trim()`);
        if (!status || status !== picker) problems.push(`${wb}: the picker says "${picker}", the status bar "${status}"`);
      }
      assert.deepEqual(problems, []);
      assert.equal(toolbars.size, list.length, 'every workbench has its own toolbar');
      await noErrorPopup(app, since0, 'workbenches');
    },
  },

  // ───────────────────────── popups
  {
    group: 'popups', name: 'a closed menu stays closed: opening another popup again does not bring the theme menu back',
    async run(app) {
      const shown = async () => (await app.windowInfo()).filter((w) => w.visible && /^(Theme|테마) — /.test(w.title)).length;
      await clickOn(app.main, '#toolbar [data-command="std.theme"]');
      await app.main.waitFor(`window.__myopencad.popups.isOpen('menu')`, { timeout: 5000, message: 'the theme menu opens' });
      for (let i = 0; i < 30 && !(await shown()); i++) await sleep(150);
      assert.equal(await shown(), 1, 'the theme menu is on screen');
      await W(app, `w.popups.hideMenu().then(() => 1)`);
      for (let i = 0; i < 30 && (await shown()); i++) await sleep(150);
      assert.equal(await shown(), 0, 'closed');
      // A popup opened a second time is refreshed (open_popup → popup-refresh): only it, not the menu window.
      for (let i = 0; i < 2; i++) {
        await W(app, `(w.popups.open('about'), 1)`);
        await app.popup('about').then((p) => p.close());
        await sleep(800);
        assert.equal(await shown(), 0, `the theme menu stays closed (about #${i + 1})`);
        // Hidden, not destroyed (as its close button does): the next open reuses the window.
        await app.main.eval(`window.__TAURI_INTERNALS__.invoke('hide_popup', { kind: 'about' }).then(() => 1)`);
        await sleep(300);
      }
      await closePopups(app);
    },
  },
  {
    group: 'popups', name: 'settings: its own OS window; every tab with a real click shows without scrolling or cut-off; a toggle reaches the main window',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'part');
      await clickOn(app.main, '#toolbar [data-command="std.settings"]');
      const page = await app.popup('settings');
      try {
        await expectPopupWindow(app, page, 'settings');
        const tabs = await page.eval(`[...document.querySelectorAll('.tabs [data-action="tab"]')].map((t) => t.dataset.value)`);
        assert.deepEqual(tabs, ['general', 'start', 'appearance', 'font', 'background', 'view3d', 'cad', 'recent', 'scripts', 'packages', 'shortcuts']);
        const problems = [];
        for (const tab of tabs) {
          await clickOn(page, `.tabs [data-action="tab"][data-value="${tab}"]`);
          await page.waitFor(`Boolean(document.querySelector('.settings-${tab}'))`, { timeout: 5000, message: `the ${tab} tab` });
          if (tab === 'font') await page.waitFor(`document.querySelectorAll('#font-family option, [data-font-family] option').length > 5 || !document.querySelector('#font-family')`, { timeout: 20000 }).catch(() => {});
          await sleep(200);
          const scroll = await page.eval(POPUP_SCROLL_CHECK);
          if (scroll.length) problems.push(`${tab}: scrolls ${scroll}`);
          const clipped = await page.eval(CLIP_CHECK);
          if (clipped.length) problems.push(`${tab}: ${clipped.slice(0, 5).join('; ')}`);
        }
        assert.deepEqual(problems, []);
        // General › clock in the status bar: a real click on the switch reaches the main window.
        await clickOn(page, '.tabs [data-action="tab"][data-value="general"]');
        await page.waitFor(`Boolean(document.querySelector('[data-toggle="statusClock"]'))`);
        const before = await W(app, 'w.state.settings.statusClock');
        await clickOn(page, 'label.switch-wrap:has([data-toggle="statusClock"])');
        await app.main.waitFor(`window.__myopencad.state.settings.statusClock === ${!before}`, { timeout: 5000, message: 'the setting reaches the main window' });
        await app.main.waitFor(`Boolean(document.querySelector('#statusbar .clock')) === ${!before}`, { timeout: 5000, message: 'the status bar follows' });
        await clickOn(page, 'label.switch-wrap:has([data-toggle="statusClock"])');
        await app.main.waitFor(`window.__myopencad.state.settings.statusClock === ${before}`, { timeout: 5000 });
        // The close button (×) of the popup's own title bar.
        const osTitle = `${await page.eval(`document.querySelector('.popup-head h2').textContent.trim()`)} — ${TITLE}`;
        await clickOn(page, '.popup-head [data-action="close"]');
        let gone = false;
        for (let i = 0; i < 30 && !gone; i++) { await sleep(150); gone = !(await app.windowInfo()).some((w) => w.visible && w.title === osTitle); }
        assert.ok(gone, 'the × of the settings window closes it');
      } finally {
        page.close();
        await closePopups(app);
      }
      await noErrorPopup(app, since0, 'settings');
    },
  },
  {
    group: 'popups', name: 'about: its own OS window with the version and the build information',
    async run(app) {
      await fresh(app, 'part');
      await clickOn(app.main, '#toolbar [data-command="help.about"]');
      const page = await app.popup('about');
      try {
        await expectPopupWindow(app, page, 'about');
        const text = await page.eval(`document.querySelector('.about').innerText`);
        assert.match(text, new RegExp(`v${VERSION.replace(/\./g, '\\.')}`));
        assert.ok(await page.eval(`document.querySelectorAll('.about-table dt').length >= 6`), 'the build information rows');
        assert.deepEqual(await page.eval(CLIP_CHECK), [], 'nothing cut off');
      } finally {
        page.close();
        await closePopups(app);
      }
    },
  },
  {
    group: 'popups', name: 'theme dropdown: an OS menu window with the dark and light themes; a real click applies one',
    async run(app) {
      await fresh(app, 'part');
      const before = await W(app, 'w.state.settings.theme');
      let picked;
      await openMenuBy(app, '#toolbar [data-command="std.theme"]', async (page) => {
        const info = await page.eval(`({ title: document.querySelector('.popup-menu').getAttribute('aria-label'), grids: document.querySelectorAll('.menu-grid').length, themes: [...document.querySelectorAll('.menu-grid .menu-item')].map((i) => i.dataset.id.replace('custom:theme:', '')), swatches: document.querySelectorAll('.menu-grid .menu-item .theme-swatch').length })`);
        assert.equal(info.grids, 2, 'dark and light sections');
        assert.ok(info.themes.length >= 20 && info.swatches === info.themes.length, `${info.themes.length} themes with swatches`);
        await osWindowTitled(app, `${info.title} — ${TITLE}`, 4000);
        picked = info.themes.find((id) => id !== before && id !== 'light');
        await clickOn(page, `[data-id="custom:theme:${picked}"]`);
        await app.main.waitFor(`window.__myopencad.state.settings.theme === ${JSON.stringify(picked)}`, { timeout: 5000, message: `theme ${picked}` });
      });
      const status = await app.main.eval(`document.querySelector('#statusbar').textContent`);
      await W(app, `(() => { a.updateSettings({ theme: ${JSON.stringify(before)} }); return 1; })()`);
      assert.ok(status.length > 0);
    },
  },
  {
    group: 'popups', name: 'the language button shows the other language\'s flag and switches the whole window (real click)',
    async run(app) {
      await fresh(app, 'part');
      const flag = () => app.main.eval(`(() => { const b = document.querySelector('#toolbar [data-command="std.language"]'); const f = b?.querySelector('svg.flag'); return f ? { viewBox: f.getAttribute('viewBox'), w: f.getBoundingClientRect().width } : null; })()`);
      const en = await flag();
      assert.ok(en && en.w > 10, `a flag on the language button ${JSON.stringify(en)}`);
      assert.match(await app.main.eval(`document.querySelector('#menubar [data-menu="file"]').textContent`), /File/);
      await clickOn(app.main, '#toolbar [data-command="std.language"]');
      await app.main.waitFor(`window.__myopencad.state.settings.language === 'ko'`, { timeout: 5000 });
      await sleep(200);
      assert.match(await app.main.eval(`document.querySelector('#menubar [data-menu="file"]').textContent`), /파일/, 'the menus are Korean');
      const ko = await flag();
      assert.notEqual(ko.viewBox, en.viewBox, 'the other flag');
      assert.ok(Math.abs(ko.w - en.w) < 1, 'same size');
      await clickOn(app.main, '#toolbar [data-command="std.language"]');
      await app.main.waitFor(`window.__myopencad.state.settings.language === 'en'`, { timeout: 5000 });
    },
  },
  {
    group: 'popups', name: 'print: the print window (own OS window) shows the 3D view picture on a sheet; nothing is printed',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'part');
      await W(app, `a.create('part.box', { props: { Length: 30, Width: 20, Height: 10 } })`);
      await idle(app);
      await isoView(app);
      await clickOn(app.main, '#toolbar [data-command="std.print"]');
      const page = await app.popup('print', 20000);
      try {
        await expectPopupWindow(app, page, 'print');
        await page.waitFor(`Boolean(document.querySelector('#print-preview .preview-stage svg image, #print-preview .preview-stage svg img'))`, { timeout: 15000, message: 'the preview shows the picture' });
        // Every setting (printer, paper, header and footer) in ONE column, without a scroll bar; "Printer" shown once.
        const panel = await page.eval(`(() => { const o = document.querySelector('.print-options'); const r = o.getBoundingClientRect(); const xs = new Set([...o.querySelectorAll('.print-section')].map((s) => Math.round(s.getBoundingClientRect().left))); const last = [...o.querySelectorAll('.print-section')].at(-1).getBoundingClientRect(); return { columns: xs.size, sections: o.querySelectorAll('.print-section').length, fits: last.bottom <= r.bottom + 0.5 && o.scrollHeight <= o.clientHeight + 1, printerLabels: [...o.querySelectorAll('h3 span, .row-label span')].filter((e) => e.textContent.trim() === ${JSON.stringify('Printer')} || e.textContent.trim() === '프린터').length }; })()`);
        assert.deepEqual(panel, { columns: 1, sections: 3, fits: true, printerLabels: 1 }, JSON.stringify(panel));
        const info = await page.eval(`({ count: window.__myopencadPopup.printLayout().count, print: Boolean(document.querySelector('[data-action="print"]')), href: (document.querySelector('#print-preview svg image')?.getAttribute('href') ?? '').slice(0, 22) })`);
        assert.ok(info.count >= 1, `${info.count} sheets`);
        assert.ok(info.print, 'a Print button (not pressed here)');
        assert.match(info.href, /^data:image\/png/, 'the 3D view as a picture');
        // Turning the sheet (real click) changes the preview's shape.
        const shape = () => page.eval(`(() => { const r = document.querySelector('#print-preview .preview-stage svg').getBoundingClientRect(); return r.width > r.height ? 'wide' : 'tall'; })()`);
        const orientation = await page.eval(`document.querySelector('[data-print-segment="orientation"].active').dataset.value`);
        const s0 = await shape();
        await clickOn(page, `[data-print-segment="orientation"][data-value="${orientation === 'portrait' ? 'landscape' : 'portrait'}"]`);
        await sleep(300);
        assert.notEqual(await shape(), s0, 'the orientation turns the sheet');
        await clickOn(page, `[data-print-segment="orientation"][data-value="${orientation}"]`);
      } finally {
        // Closed with its own Close button, never Print.
        await clickOn(page, '.popup-foot [data-action="close"]').catch(() => {});
        page.close();
        await closePopups(app);
      }
      await noErrorPopup(app, since0, 'print');
    },
  },
  {
    group: 'popups', name: "the user's guide (F1) opens in its own window; its print button opens the print window with the guide on sheets (nothing is printed)",
    async run(app) {
      const since0 = await now(app);
      await closeDocWindows(app);
      await fresh(app, 'part');
      await clickOn(app.main, '#viewport-host canvas');
      await app.main.key('F1', 0, 'F1');
      const page = await docWindow(app, 'guide');
      try {
        const title = await W(app, `w.t('action.userGuide')`);
        const { hit: win } = await osWindowTitled(app, `MyOpenCAD — ${title}`);
        assert.equal(win.owner, 0, 'a window of its own');
        assert.ok(win.style & WS_THICKFRAME && win.style & WS_MAXIMIZEBOX && win.style & WS_CAPTION, 'resizable, maximizable, with a system title bar');
        assert.match(await page.eval(`document.querySelector('.viewer-frame').contentDocument.querySelector('h1').textContent`), /MyOpenCAD/);
        // Each language choice shows its flag.
        assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-viewer="lang"]')].map((b) => [b.dataset.value, Boolean(b.querySelector('svg.flag'))])`), [['ko', true], ['en', true]]);
        await clickOn(page, '[data-viewer="print"]');
        const print = await app.popup('print', 20000);
        try {
          const sheets = await print.waitFor(`(() => { const pages = document.querySelectorAll('.print-sheet .print-page'); const preview = document.querySelector('.preview-stage .sheet-content')?.shadowRoot; return pages.length >= 2 && preview && /MyOpenCAD/.test(preview.textContent) ? pages.length : 0; })()`, { timeout: 40000, message: 'the guide laid out on sheets' });
          assert.ok(sheets >= 2, `${sheets} sheets`);
          assert.ok(await print.eval(`Boolean(document.querySelector('[data-action="print"]'))`), 'a Print button (not pressed here)');
        } finally {
          await clickOn(print, '.popup-foot [data-action="close"]').catch(() => {});
          print.close();
        }
      } finally {
        page.close();
        await closePopups(app);
        await closeDocWindows(app);
      }
      await noErrorPopup(app, since0, 'guide print');
    },
  },

  // ───────────────────────── 3D view
  {
    group: '3D view', name: 'real mouse: drag orbits, wheel zooms, a click picks a face, Ctrl+click adds an edge, Measure reports their distance',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'part');
      const box = await W(app, `a.create('part.box', { props: { Length: 40, Width: 40, Height: 40 } })`);
      await idle(app);
      await W(app, `(() => { a.select([]); return 1; })()`);
      await isoView(app);
      const r = await viewRect(app);
      const camera = () => J(app, `w.viewport().cameraState()`);
      // Orbit: a drag on empty space turns the camera.
      const c0 = await camera();
      await app.main.drag({ x: r.x + 40, y: r.y + r.h - 60 }, { x: r.x + 200, y: r.y + r.h - 110 });
      await sleep(300);
      const c1 = await camera();
      const turned = Math.hypot(...c1.dir.map((v, i) => v - c0.dir[i]));
      assert.ok(turned > 0.05, `the drag orbits the camera (${turned})`);
      // Zoom: the wheel brings the camera closer.
      const z0 = await J(app, `({ d: w.viewport().cameraState().distance, z: w.viewport().camera.zoom ?? 1 })`);
      for (let i = 0; i < 4; i++) { await app.main.wheel(r.cx, r.cy, -120); await sleep(50); }
      await sleep(300);
      const z1 = await J(app, `({ d: w.viewport().cameraState().distance, z: w.viewport().camera.zoom ?? 1 })`);
      assert.ok(z1.d < z0.d - 1e-6 || z1.z > z0.z * 1.01, `the wheel zooms in ${JSON.stringify([z0, z1])}`);
      // Pick: back to the isometric view, the middle of the top face.
      await isoView(app);
      const top = await probe(app, [20, 20, 40]);
      assert.equal(top.kind, 'face', `the top face is under ${JSON.stringify(top)}`);
      await app.main.realClick(top.x, top.y);
      await sleep(300);
      let sel = await J(app, `w.state.selection`);
      assert.equal(sel.length, 1, 'one pick');
      assert.match(sel[0].sub, /^Face\d+$/);
      assert.match(await app.main.eval(`document.querySelector('#statusbar').textContent`), new RegExp(sel[0].sub), 'the status bar names it');
      // Ctrl+click: a bottom edge (z = 0) that faces the camera.
      let edge = null;
      for (const p of [[20, 0, 0], [0, 20, 0], [40, 20, 0], [20, 40, 0]]) {
        const hit = await probe(app, p);
        if (hit.kind === 'edge' && Math.abs(hit.point[2]) < 1e-6) { edge = hit; break; }
      }
      assert.ok(edge, 'a visible bottom edge');
      await app.main.realClick(edge.x, edge.y, { modifiers: 2 });
      await sleep(300);
      sel = await J(app, `w.state.selection.map((s) => s.sub)`);
      assert.equal(sel.length, 2, `face and edge: ${sel}`);
      assert.match(sel[1], /^Edge\d+$/);
      await command(app, 'tools.measure');
      const text = await reportText(app);
      const d = Number(/Minimum distance: ([\d.]+)/.exec(text)?.[1]);
      assert.ok(Math.abs(d - 40) < 1e-3, `top face to a bottom edge: ${d} (expected 40) — ${text.slice(-200)}`);
      // A click on empty space clears the selection.
      await app.main.realClick(r.x + 10, r.y + r.h - 10);
      await sleep(250);
      assert.equal(await W(app, 'w.state.selection.length'), 0);
      void box;
      await noErrorPopup(app, since0, '3D view');
    },
  },

  // ───────────────────────── modeling
  {
    group: 'modeling', name: 'sketch → pad → pocket → fillet with toolbar buttons, the task panel and the mouse; the DOF readout follows',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'partdesign');
      await command(app, 'pd.body');
      // New sketch (toolbar) → plane form in the task panel → OK.
      await command(app, 'sketch.new');
      await taskOk(app);
      await app.main.waitFor(`window.__myopencad.api.isEditingSketch()`, { timeout: 15000, message: 'sketch editing' });
      await sleep(500);
      // Rectangle tool (toolbar), two corners with the mouse.
      await command(app, 'sk.rect');
      assert.equal(await W(app, 'api.sketchTool?.() ?? w.state.editing.editor.tool'), 'rect');
      await settleView(app);
      const r = await viewRect(app);
      await app.main.realClick(r.cx - 90, r.cy + 60);
      await sleep(150);
      const rectFirst = await W(app, `JSON.stringify({ pending: w.state.editing.editor.pending, tool: api.sketchTool(), under: document.elementFromPoint(${r.cx - 90}, ${r.cy + 60})?.outerHTML.slice(0, 80), frame: doc.results.get(w.state.editing.name)?.frame, cam: w.viewport().cameraState() })`);
      await app.main.realClick(r.cx + 80, r.cy - 70);
      await sleep(300);
      const ed = 'w.state.editing.editor';
      assert.equal(await W(app, `${ed}.sketch.entities.filter((e) => e.type === 'line' && !e.construction).length`), 4, `a rectangle is four lines (after the first click ${rectFirst}; entities ${await W(app, `JSON.stringify(w.state.editing.editor.sketch.entities.map((e) => e.type))`)})`);
      assert.equal(await W(app, `${ed}.dof`), 4, 'a free rectangle keeps 4 degrees of freedom');
      assert.match(await app.main.eval(`document.querySelector('#statusbar').textContent`), /DOF 4/, 'the status bar shows the DOF');
      await clickOn(app.main, '[data-sketch-close]');
      await app.main.waitFor(`!window.__myopencad.api.isEditingSketch()`, { timeout: 8000 });
      await idle(app);
      const sketch = (await objects(app)).find((o) => o.type === 'sketch').name;
      // Pad from the sketch (selected after closing it).
      assert.deepEqual(await J(app, `w.state.selection.map((s) => s.obj)`), [sketch], 'the closed sketch is selected');
      await command(app, 'pd.pad');
      await taskOk(app);
      const pad = (await objects(app)).find((o) => o.type === 'pd.pad').name;
      const v1 = await volume(app, pad);
      const geo = await J(app, `(() => { const g = doc.get(${JSON.stringify(sketch)}).props.Geometry; const pts = g.entities.filter((e) => e.type === 'point' && !e.origin); const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), h: doc.get(${JSON.stringify(pad)}).props.Length }; })()`);
      const area = (geo.x1 - geo.x0) * (geo.y1 - geo.y0);
      assert.ok(v1 > 0 && Math.abs(v1 - area * geo.h) < 1e-3 * area * geo.h, `pad volume ${v1} vs ${area * geo.h}`);
      // Pocket: a click on the pad's top face, a new sketch on it, a circle with the mouse.
      await W(app, `(() => { a.select([]); return 1; })()`);
      await isoView(app);
      const cx = (geo.x0 + geo.x1) / 2; const cy = (geo.y0 + geo.y1) / 2;
      const face = await probe(app, [cx, cy, geo.h]);
      assert.equal(face.kind, 'face', `the top face of the pad ${JSON.stringify(face)}`);
      await app.main.realClick(face.x, face.y);
      await sleep(300);
      assert.match((await J(app, `w.state.selection`))[0]?.sub ?? '', /^Face\d+$/, 'the face is picked');
      const picked = await J(app, `w.state.selection`);
      await command(app, 'sketch.new');
      await app.main.waitFor(`window.__myopencad.api.isEditingSketch()`, { timeout: 15000, message: `a sketch on the face ${JSON.stringify(picked)}` }).catch(async (error) => {
        throw new Error(`${error.message} — task ${await W(app, 'JSON.stringify(w.state.task?.form?.en ?? null)')}, report: ${(await reportText(app)).slice(-400)}, notice: ${await app.main.eval(`document.querySelector('#notice')?.textContent ?? ''`)}`);
      });
      await sleep(600);
      await command(app, 'sk.circle');
      assert.equal(await W(app, 'api.sketchTool()'), 'circle', 'the circle tool');
      await settleView(app);
      const radius = Math.min(geo.x1 - geo.x0, geo.y1 - geo.y0) / 5;
      const c = await probe(app, [cx, cy, geo.h]);
      const edgePoint = await probe(app, [cx + radius, cy, geo.h]);
      await app.main.realClick(c.x, c.y);
      await sleep(150);
      const afterFirst = await W(app, `JSON.stringify({ pending: ${'w.state.editing.editor'}.pending, tool: api.sketchTool(), editing: api.isEditingSketch(), ents: ${'w.state.editing.editor'}.sketch.entities.length, under: document.elementFromPoint(${c.x}, ${c.y})?.outerHTML.slice(0, 80), name: w.state.editing.name, props: { MapMode: doc.get(w.state.editing.name).props.MapMode, Support: doc.get(w.state.editing.name).props.Support }, frame: doc.results.get(w.state.editing.name)?.frame, cam: w.viewport().cameraState() })`);
      await app.main.realClick(edgePoint.x, edgePoint.y);
      await sleep(300);
      void afterFirst;
      assert.equal(await W(app, `${ed}.sketch.entities.filter((e) => e.type === 'circle').length`), 1, `a circle (clicks ${JSON.stringify([c, edgePoint])}, entities ${await W(app, `JSON.stringify(${ed}.sketch.entities.map((e) => e.type))`)}, after the first click ${afterFirst})`);
      // The centre click lands on the sketch origin (the face's centre) and snaps to it: only the radius is free.
      const dof = await W(app, `${ed}.dof`);
      assert.equal(dof, 1, 'a circle centred on the origin keeps 1 degree of freedom (its radius)');
      await app.main.waitFor(`/DOF ${dof}(?![0-9])/.test(document.querySelector('#statusbar').textContent)`, { timeout: 3000, message: 'the status bar follows the DOF' });
      await clickOn(app.main, '[data-sketch-close]');
      await app.main.waitFor(`!window.__myopencad.api.isEditingSketch()`, { timeout: 8000 });
      await idle(app);
      await command(app, 'pd.pocket');
      await taskOk(app);
      const pocket = (await objects(app)).find((o) => o.type === 'pd.pocket')?.name;
      assert.ok(pocket, 'a pocket');
      const v2 = await volume(app, pocket);
      assert.ok(v2 > 0 && v2 < v1 - 1, `the pocket removes material (${v1} → ${v2})`);
      // Fillet: a real click on an outer top edge of the body.
      await W(app, `(() => { a.select([]); return 1; })()`);
      await isoView(app);
      let edge = null;
      for (const p of [[cx, geo.y0, geo.h], [geo.x0, cy, geo.h], [geo.x1, cy, geo.h], [cx, geo.y1, geo.h]]) {
        const hit = await probe(app, p);
        if (hit.kind === 'edge') { edge = hit; break; }
      }
      assert.ok(edge, 'an outer top edge is visible');
      await app.main.realClick(edge.x, edge.y);
      await sleep(300);
      assert.match((await J(app, `w.state.selection`))[0]?.sub ?? '', /^Edge\d+$/, 'the edge is picked');
      await command(app, 'pd.fillet');
      // The part is small (a few mm): a radius that fits, typed into the task panel.
      const radiusField = '[data-task-field="Radius"]';
      await app.main.waitFor(`Boolean(document.querySelector('${radiusField}'))`, { timeout: 8000, message: 'the fillet task panel' });
      const filletRadius = Math.min(geo.x1 - geo.x0, geo.y1 - geo.y0) / 10;
      await clickOn(app.main, radiusField);
      await app.main.eval(`document.querySelector('${radiusField}').select(); 1`);
      await app.main.type(`${Number(filletRadius.toFixed(3))} mm`);
      await app.main.key('Enter');
      await app.main.waitFor(`Math.abs(window.__myopencad.api.doc().list().find((o) => o.type === 'pd.fillet').props.Radius - ${filletRadius}) < 1e-3`, { timeout: 5000, message: 'the typed radius reaches the fillet' });
      await idle(app);
      await taskOk(app);
      const fillet = (await objects(app)).find((o) => o.type === 'pd.fillet')?.name;
      assert.ok(fillet, 'a fillet');
      const v3 = await volume(app, fillet);
      assert.ok(v3 > 0 && v3 < v2, `the fillet rounds the edge (${v2} → ${v3}) ${JSON.stringify(await resultErrors(app))} ${await W(app, `JSON.stringify(doc.get(${JSON.stringify(fillet)}).props)`)}`);
      assert.deepEqual(await resultErrors(app), []);
      assert.equal(await W(app, `doc.get(doc.list().find((o) => o.type === 'pd.body').name).props.Tip`), fillet, 'the fillet is the tip of the body');
      await noErrorPopup(app, since0, 'modeling');
    },
  },

  // ───────────────────────── files
  {
    group: 'files', name: 'save .myocad to a temp folder (toolbar Save, then Ctrl+S), close, open it again (Ctrl+O): same objects and volumes',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'part');
      const dir = tempDir('files');
      const file = path.join(dir, 'saved.myocad');
      await W(app, `a.create('part.box', { props: { Length: 20, Width: 10, Height: 5 } })`);
      await idle(app);
      await W(app, `(() => { window.__myopencadSavePicks = [${JSON.stringify(file)}]; return 1; })()`);
      await command(app, 'std.save');
      const first = JSON.parse((await waitFile(file)).toString('utf8'));
      assert.ok(first && Array.isArray(first.objects ?? first.Objects ?? Object.values(first)), 'the file holds a document');
      await app.main.waitFor(`window.__myopencad.api.doc() && !window.__myopencad.state.docs.find((d) => d.id === window.__myopencad.state.active)?.dirty`, { timeout: 5000, message: 'saved: not modified' });
      assert.equal(await app.main.eval(`document.querySelector('#menubar .app-brand-project-name').textContent`), 'saved.myocad', 'named after the file');
      // A change, then Ctrl+S: no dialog, the same file again.
      const cyl = await W(app, `a.create('part.cylinder', { props: { Radius: 2, Height: 8 } })`);
      await idle(app);
      const size0 = fs.statSync(file).size;
      await clickOn(app.main, '#viewport-host canvas');
      await app.main.key('s', 2);
      await waitFile(file, (bytes) => bytes.length !== size0 && bytes.toString('utf8').includes(cyl));
      const before = await J(app, `doc.list().map((o) => [o.name, o.type, Math.round(doc.shapeInfo(o.name).Volume * 1000) / 1000])`);
      // Close it, open it with Ctrl+O (the dialog answered with the file).
      await W(app, `(() => { for (const tab of [...w.state.docs]) a.closeDoc(tab, { force: true }); return 1; })()`);
      await W(app, `(() => { window.__myopencadOpenPicks = [[${JSON.stringify(file)}]]; return 1; })()`);
      await clickOn(app.main, '#menubar .menubar-drag');
      await app.main.key('o', 2);
      await app.main.waitFor(`(window.__myopencad.state.docs.find((d) => d.id === window.__myopencad.state.active)?.path ?? '').toLowerCase() === ${JSON.stringify(file.toLowerCase())}`, { timeout: 15000, message: 'the file is open' });
      await idle(app);
      const after = await J(app, `doc.list().map((o) => [o.name, o.type, Math.round(doc.shapeInfo(o.name).Volume * 1000) / 1000])`);
      assert.deepEqual(after, before, 'same objects and volumes');
      assert.ok(await W(app, `w.state.recent.some((r) => r.path.toLowerCase() === ${JSON.stringify(file.toLowerCase())})`), 'in the recent files');
      await noErrorPopup(app, since0, 'save / open');
    },
  },
  {
    group: 'files', name: 'export STEP and STL to a temp folder (toolbar Export, the format in the task panel) and import them again (toolbar Import)',
    async run(app) {
      const since0 = await now(app);
      await fresh(app, 'part');
      const dir = tempDir('export');
      const box = await W(app, `a.create('part.box', { props: { Length: 20, Width: 10, Height: 5 } })`);
      await idle(app);
      const exportAs = async (format, file) => {
        await W(app, `(() => { a.select([{ obj: ${JSON.stringify(box)}, sub: '' }]); window.__myopencadSavePicks = [${JSON.stringify(file)}]; return 1; })()`);
        await command(app, 'std.export');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="format"]'))`, { timeout: 8000, message: 'the export form' });
        await app.main.eval(`(() => { const s = document.querySelector('[data-task-field="format"]'); s.value = ${JSON.stringify(format)}; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await taskOk(app);
      };
      const step = path.join(dir, 'part.step');
      await exportAs('step', step);
      const stepText = (await waitFile(step, (b) => b.toString('latin1').includes('END-ISO-10303-21'), 30000)).toString('latin1');
      assert.match(stepText, /^ISO-10303-21;/, 'a STEP file');
      const stl = path.join(dir, 'part.stl');
      await exportAs('stl', stl);
      const stlBytes = await waitFile(stl, (b) => b.length >= 84, 30000);
      const triangles = stlBytes.readUInt32LE(80);
      assert.ok(triangles >= 12 && stlBytes.length === 84 + triangles * 50, `a binary STL with ${triangles} triangles`);
      // Import both into a new document.
      await fresh(app, 'part');
      for (const file of [step, stl]) {
        const count = (await objects(app)).length;
        await W(app, `(() => { window.__myopencadOpenPicks = [[${JSON.stringify(file)}]]; return 1; })()`);
        await command(app, 'std.import');
        await app.main.waitFor(`window.__myopencad.api.doc().list().length > ${count}`, { timeout: 30000, message: `${path.basename(file)} is imported` });
        await idle(app);
      }
      const list = await J(app, `doc.list().map((o) => ({ name: o.name, type: o.type, volume: doc.results.get(o.name)?.shape ? doc.shapeInfo(o.name).Volume : null, triangles: (doc.results.get(o.name)?.mesh?.triangles?.length ?? 0) / 3 }))`);
      assert.ok(list.some((o) => o.volume != null && Math.abs(o.volume - 1000) < 0.5), `the STEP solid (1000 mm³) ${JSON.stringify(list)}`);
      assert.ok(list.some((o) => o.triangles >= 12), `the STL mesh ${JSON.stringify(list)}`);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, since0, 'export / import');
    },
  },

  // ───────────────────────── start page
  {
    group: 'start page', name: 'sample tiles open their samples (real clicks), Home goes back to the start page',
    async run(app) {
      const since0 = await now(app);
      await startFresh(app);
      const samples = await J(app, `(() => { const seen = new Set(); return w.samples.filter((s) => !seen.has(s.group) && seen.add(s.group)).slice(0, 4).map((s) => s.id); })()`);
      assert.ok(samples.length >= 3, `${samples}`);
      const tiles = await app.main.eval(`document.querySelectorAll('[data-start="sample"]').length`);
      assert.equal(tiles, await W(app, 'w.samples.length'), 'a tile per sample');
      const problems = [];
      for (const id of samples) {
        if (await app.main.eval(`document.querySelector('#start-page').hidden`)) await clickOn(app.main, '#menubar [data-home]');
        await app.main.waitFor(`!document.querySelector('#start-page').hidden`, { timeout: 5000 });
        await clickOn(app.main, `[data-start="sample"][data-value="${id}"]`);
        await app.main.waitFor(`(window.__myopencad.api.doc()?.list().length ?? 0) > 0 && document.querySelector('#start-page').hidden`, { timeout: 40000, message: `${id} opens` });
        await idle(app);
        const errors = await resultErrors(app);
        if (errors.length) problems.push(`${id}: ${errors.join('; ')}`);
        const drawn = await W(app, `w.viewport().bodies.size`);
        if (!drawn) problems.push(`${id}: nothing drawn in the 3D view`);
      }
      assert.deepEqual(problems, []);
      await clickOn(app.main, '#menubar [data-home]');
      await app.main.waitFor(`!document.querySelector('#start-page').hidden`, { timeout: 5000, message: 'Home shows the start page' });
      await noErrorPopup(app, since0, 'samples');
    },
  },

  // ───────────────────────── tutorial
  {
    group: 'tutorial', name: 'F11 starts the guided tour, Next (real click) advances, Esc ends it and puts everything back',
    async run(app) {
      const since0 = await now(app);
      await startFresh(app);
      const settingsBefore = await W(app, `JSON.stringify({ theme: w.state.settings.theme, language: w.state.settings.language })`);
      await clickOn(app.main, '#menubar .menubar-drag');
      await rawKey(app.main, 'F11', 122);
      await app.main.waitFor(`window.__myopencad.tutorial()?.state().active && !window.__myopencad.tutorial().state().busy`, { timeout: 30000, message: 'F11 starts the tour' });
      await app.main.waitFor(`Boolean(document.querySelector('.tour-card [data-tour="next"]'))`, { timeout: 15000 });
      for (let i = 0; i < 4; i++) {
        await clickOn(app.main, '.tour-card [data-tour="next"]');
        await app.main.waitFor(`window.__myopencad.tutorial().state().index === ${i + 1} && !window.__myopencad.tutorial().state().busy`, { timeout: 30000, message: `step ${i + 2}` });
      }
      await app.main.key('Escape');
      await app.main.waitFor(`!window.__myopencad.tutorial().state().active`, { timeout: 15000, message: 'Esc ends the tour' });
      await sleep(500);
      assert.equal(await W(app, `JSON.stringify({ theme: w.state.settings.theme, language: w.state.settings.language })`), settingsBefore, 'the settings are as before');
      assert.equal(await W(app, 'w.popups.inline'), false, 'popups are OS windows again');
      assert.equal(await W(app, 'w.state.docs.length'), 0, 'the tour closed its documents');
      await noErrorPopup(app, since0, 'tutorial');
    },
  },

  // ───────────────────────── settings persist
  {
    group: 'settings', name: 'settings persist across a restart of the app (its own profile): theme, workbench, status bar clock, language',
    async run(app) {
      await fresh(app, 'part');
      const theme = await W(app, `(await import('/src/themes.js')).DARK_THEMES.find((t) => t.id !== w.state.settings.theme).id`);
      // A setting changed in the settings window with a real click, the others as a user picks them.
      await clickOn(app.main, '#toolbar [data-command="std.settings"]');
      const page = await app.popup('settings');
      const clock = await W(app, 'w.state.settings.statusClock');
      try {
        await clickOn(page, '.tabs [data-action="tab"][data-value="general"]');
        await page.waitFor(`Boolean(document.querySelector('[data-toggle="statusClock"]'))`);
        await clickOn(page, 'label.switch-wrap:has([data-toggle="statusClock"])');
        await app.main.waitFor(`window.__myopencad.state.settings.statusClock === ${!clock}`, { timeout: 5000 });
        await clickOn(page, '.tabs [data-action="tab"][data-value="appearance"]');
        await page.waitFor(`Boolean(document.querySelector('.theme-row[data-value="${theme}"]'))`);
        await clickOn(page, `.theme-row[data-value="${theme}"]`);
        await app.main.waitFor(`window.__myopencad.state.settings.theme === ${JSON.stringify(theme)}`, { timeout: 5000 });
      } finally {
        page.close();
        await closePopups(app);
      }
      await W(app, `(() => { a.setWorkbench('draft'); return 1; })()`);
      await sleep(600);
      await app.quit();
      await app.launch();
      await closePopups(app);
      const s = await J(app, `({ theme: w.state.settings.theme, clock: w.state.settings.statusClock, language: w.state.settings.language, workbench: w.state.workbench })`);
      assert.deepEqual(s, { theme, clock: !clock, language: 'en', workbench: 'draft' });
      assert.equal(await app.main.eval(`Boolean(document.querySelector('#statusbar .clock'))`), !clock, 'the status bar follows');
      assert.match(await app.main.eval(`document.querySelector('#menubar [data-menu="file"]').textContent`), /File/);
      await W(app, `(() => { a.updateSettings({ theme: 'light', statusClock: ${clock} }); a.setWorkbench('part'); return 1; })()`);
    },
  },
];
