// Desktop host when the page runs inside the Tauri shell. The Node service
// (host/desktop.js) answers core API calls over HTTP; window chrome,
// popups (settings, about) and dialogs stay here.
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { LogicalPosition, LogicalSize, PhysicalPosition } from '@tauri-apps/api/dpi';
import { availableMonitors, getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { open, save } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { placeDropdown, popupBox } from './dropdown-place.js';

// The settings window follows the height of its tab (fitWindowHeight); this is its first size.
const POPUPS = {
  settings: { width: 900, height: 500 },
  about: { width: 600, height: 360 },
  progress: { width: 560, height: 470 },   // the progress of a job (install · update · build tools …)
  help: { width: 1180, height: 820, resizable: true },   // the user's guide
  print: { width: 1180, height: 860, resizable: true },   // printing the guide: printer · page · preview
};
const POPUP_LABELS = Object.keys(POPUPS);

const selfId = Math.random().toString(36).slice(2);
let closing = false;
let lastNormal = null;
let minW = 900;

let hostPromise = null;
function ensureHost() {
  const boot = window.__MLA_HOST__;
  if (boot && boot.port && boot.token) return Promise.resolve(boot);
  if (!hostPromise) hostPromise = invoke('host_info').then((h) => { window.__MLA_HOST__ = { ...(window.__MLA_HOST__ || {}), ...h }; return h; });
  return hostPromise;
}

export async function apiCall(name, args = {}) {
  const host = await ensureHost();
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${host.port}/api/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${host.token}` },
      body: JSON.stringify(args ?? {}),
    });
  } catch (err) {
    throw new Error(err && err.message ? err.message : 'MyLauncher service unavailable');
  }
  let body;
  try { body = await res.json(); } catch { throw new Error(`HTTP ${res.status}`); }
  if (body && body.ok) return body.data;
  const err = new Error(body && body.error ? body.error.message : `HTTP ${res.status}`);
  if (body && body.error) Object.assign(err, { code: body.error.code, path: body.error.path });
  throw err;
}

export async function pickFolder(defaultPath, title) {
  const picked = await open({ directory: true, multiple: false, defaultPath: defaultPath || undefined, title: title || 'Folder' });
  return picked || null;
}

// The commands answer errors as text.
const printing = (p) => p.catch((err) => { throw new Error(typeof err === 'string' ? err : err.message); });
export function listPrinters() { return printing(invoke('print_list')); }
export function printPage(job) { return printing(invoke('print_page', { job })); }
export async function savePdf(job, name, title) {
  const path = await save({ title, defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!path) return false;
  await printing(invoke('print_pdf', { job, path }));
  return true;
}

export async function windowControl(action) {
  const win = getCurrentWindow();
  if (action === 'minimize') await win.minimize();
  else if (action === 'maximize') await win.toggleMaximize();
  else if (action === 'close') await win.close();
  else if (action === 'fullscreen') await win.setFullscreen(!(await win.isFullscreen()));
}

export function onMaximized(cb) {
  let un = () => {};
  let dead = false;
  (async () => {
    const win = getCurrentWindow();
    try { cb(await win.isMaximized()); } catch { /* gone */ }
    const off = await win.onResized(async () => { try { cb(await win.isMaximized()); } catch { /* gone */ } });
    if (dead) off(); else un = off;
  })();
  return () => { dead = true; un(); };
}

export async function getWindowSize() {
  const win = getCurrentWindow();
  const factor = await win.scaleFactor();
  const size = await win.outerSize();
  return [size.width / factor, size.height / factor];
}

export function setWindowSize(w, h) {
  const win = getCurrentWindow();
  win.isMaximized().then((max) => {
    if (!max) return win.setSize(new LogicalSize(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))));
  }).catch(() => {});
}

let fitted = 0;
let fitting = Promise.resolve();
export function fitWindowHeight(h) {
  const want = Math.ceil(h);
  if (Math.abs(want - fitted) < 2) return;
  fitted = want;
  fitting = fitting.then(async () => {
    if (want !== fitted) return;   // a newer height is waiting
    const win = getCurrentWindow();
    const [factor, pos, size, mons] = [await win.scaleFactor(), await win.outerPosition(), await win.innerSize(), await availableMonitors()];
    const cx = pos.x + size.width / 2, cy = pos.y + 10;
    const mon = mons.find((m) => cx >= m.position.x && cx < m.position.x + m.size.width && cy >= m.position.y && cy < m.position.y + m.size.height) || mons[0];
    const area = (mon && (mon.workArea || mon)) || null;
    const height = area ? Math.min(want, Math.floor(area.size.height / factor)) : want;
    await win.setSize(new LogicalSize(size.width / factor, height));
    const over = area ? pos.y + height * factor - (area.position.y + area.size.height) : 0;
    if (over > 0) await win.setPosition(new PhysicalPosition(pos.x, Math.round(Math.max(area.position.y, pos.y - over))));
  }).catch(() => { fitted = 0; });
}

export function setMinContentWidth(w) {
  const need = Math.ceil(w);
  if (!(need > minW)) return;
  minW = need;
  const win = getCurrentWindow();
  if (win.label !== 'main') return;
  win.setMinSize(new LogicalSize(need, 600)).catch(() => {});
  Promise.all([win.isMaximized(), win.isFullscreen(), win.outerSize(), win.scaleFactor()]).then(([max, full, size, factor]) => {
    if (!max && !full && size.width / factor < need) return win.setSize(new LogicalSize(need, Math.round(size.height / factor)));
  }).catch(() => {});
}

export function setTitle(title) { getCurrentWindow().setTitle(title || 'MyLauncher').catch(() => {}); }

export function requestAttention() { getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {}); }

async function readNormal() {
  const win = getCurrentWindow();
  if (win.label !== 'main' || await win.isMaximized()) return;
  const factor = await win.scaleFactor();
  const pos = await win.outerPosition();
  const size = await win.innerSize();
  lastNormal = { x: pos.x / factor, y: pos.y / factor, width: size.width / factor, height: size.height / factor };
}

export function startTracking() {
  const win = getCurrentWindow();
  if (win.label !== 'main') return;
  readNormal().catch(() => {});
  win.onResized(() => { readNormal().catch(() => {}); }).catch(() => {});
  win.onMoved(() => { readNormal().catch(() => {}); }).catch(() => {});
}

async function saveBounds() {
  const win = getCurrentWindow();
  if (win.label !== 'main') return;
  const maximized = await win.isMaximized();
  if (!lastNormal) await readNormal();
  const bounds = lastNormal ? { ...lastNormal, maximized } : { width: 1360, height: 820, maximized };
  await apiCall('session.save', { windowBounds: bounds });
}

let closeCb = null;
let closeInstalled = false;
export function onCloseRequest(cb) {
  closeCb = cb;
  if (closeInstalled) return () => { closeCb = null; };
  closeInstalled = true;
  // The shell owns closing (src-tauri/src/lib.rs): it tells this page, the page acknowledges at once (else the
  // shell closes by itself after 4 s), saves the window place (at most 1.5 s) and then lets App decide — a
  // running job asks first — and confirms. No close listener of the page itself, so a reload cannot block it.
  let un = () => {};
  if (getCurrentWindow().label === 'main') {
    listen('app:close-requested', async () => {
      if (closing) return;
      invoke('close_ack').catch(() => {});
      await Promise.race([saveBounds().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
      if (closeCb) closeCb(); else replyClose(true);
    }).then((off) => { un = off; }).catch(() => {});
  }
  return () => { closeCb = null; un(); };
}

export async function replyClose(allow) {
  if (!allow) return;
  closing = true;
  try { await invoke('confirm_close'); } catch { try { await getCurrentWindow().destroy(); } catch { /* already closing */ } }
}

/**
 * Over the middle of the main window, always inside the work area of its screen. Everything in device pixels:
 * the screens may have different scale factors, so logical coordinates of one mean nothing on another.
 */
async function placePopup(win, spec) {
  const main = await WebviewWindow.getByLabel('main');
  const mons = await availableMonitors();
  if (!main || !mons.length) return;
  const minimized = await main.isMinimized();
  const pos = await main.outerPosition();
  const size = await main.outerSize();
  const cx = pos.x + size.width / 2, cy = pos.y + size.height / 2;
  const on = (m) => cx >= m.position.x && cx < m.position.x + m.size.width && cy >= m.position.y && cy < m.position.y + m.size.height;
  const found = minimized ? null : mons.find(on);
  const mon = found || mons[0];
  const box = popupBox(spec, found ? { x: pos.x, y: pos.y, width: size.width, height: size.height } : null, mon);
  await win.setPosition(new PhysicalPosition(box.x, box.y));
  if (box.width < spec.width || box.height < spec.height) await win.setSize(new LogicalSize(box.width, box.height));
}

// The window opens even when placing it fails; when it cannot be made at all the main page shows the same
// content as a dialog (popup:failed).
const opening = new Map();
function openPopupWindow(kind, tab, opts) {
  const before = opening.get(kind) || Promise.resolve();
  const p = before.catch(() => {}).then(() => showPopup(kind, tab, opts)).finally(() => { if (opening.get(kind) === p) opening.delete(kind); });
  opening.set(kind, p);   // a second click while the window is being made waits for it instead of making another
  return p;
}

async function showPopup(kind, tab, { warm = false } = {}) {
  const spec = POPUPS[kind];
  if (!spec) return;
  let win = await WebviewWindow.getByLabel(kind);
  if (win && warm) return;
  if (win) {
    if (tab) await emit('settings:patch', { settingsTab: tab, popupKind: kind, __from: 'host' });
  } else {
    const q = new URLSearchParams({ popup: kind });
    if (tab && !warm) q.set('tab', tab);
    win = new WebviewWindow(kind, {
      url: `/?${q}`, title: 'MyLauncher', width: spec.width, height: spec.height, resizable: !!spec.resizable, maximizable: !!spec.resizable, minimizable: true,
      decorations: false, shadow: true, parent: 'main', visible: false, focus: false,
    });
    // No close listener here: one registered by THIS page would outlive a reload of the main page and leave
    // the popup unable to close. A popup that hides instead of closing does it itself (keepOnClose).
    await new Promise((resolve, reject) => {
      win.once('tauri://created', resolve);
      win.once('tauri://error', (e) => reject(new Error(String((e && e.payload) || 'window'))));
    });
  }
  // A settings window that was open before has the height of its tab.
  let now = spec;
  if (kind === 'settings') { try { const f = await win.scaleFactor(), q = await win.innerSize(); now = { ...spec, height: Math.round(q.height / f) }; } catch { /* the first size */ } }
  try { await placePopup(win, now); } catch { /* centred, or where it was */ }
  if (warm) return;
  if (await win.isMinimized().catch(() => false)) await win.unminimize();
  await win.show();
  await win.setFocus().catch(() => {});
}

/** In a popup page: closing only hides this window (the settings window comes back at once). */
export function keepOnClose() {
  const win = getCurrentWindow();
  let un = () => {};
  win.onCloseRequested(async (event) => { event.preventDefault(); window.dispatchEvent(new Event('popup:hiding')); await win.hide(); }).then((off) => { un = off; }).catch(() => {});
  return () => un();
}

export function openPopup(kind, tab) {
  if (!POPUPS[kind]) return false;
  openPopupWindow(kind, tab || '').catch((err) => {
    console.error(`popup ${kind}`, err);
    window.dispatchEvent(new CustomEvent('popup:failed', { detail: { kind, tab: tab || '' } }));
  });
  return true;
}

// ── Drop-down windows (the theme list) ─────────────────────
// A drop-down is a window of its own so it may reach beyond the main window. Before it shows, its place is
// checked against the work area of the monitor under the anchor: below the anchor when it fits, else above it,
// else pushed up to the bottom edge; left / right kept inside; taller than the work area → as tall as it.
// The window is created hidden once and reused (shown in a few ms).

export { placeDropdown };

async function workAreaAt(px, py) {
  const mons = await availableMonitors();
  const inside = (m, a) => px >= a.position.x / m.scaleFactor && px < (a.position.x + a.size.width) / m.scaleFactor
    && py >= a.position.y / m.scaleFactor && py < (a.position.y + a.size.height) / m.scaleFactor;
  const mon = mons.find((m) => inside(m, m)) || mons[0];
  if (!mon) return { left: 0, top: 0, right: 1e5, bottom: 1e5 };
  const a = mon.workArea || mon;
  const f = mon.scaleFactor || 1;
  return { left: a.position.x / f, top: a.position.y / f, right: (a.position.x + a.size.width) / f, bottom: (a.position.y + a.size.height) / f };
}

async function dropdownWindow(kind) {
  const label = `dropdown-${kind}`;
  let win = await WebviewWindow.getByLabel(label);
  if (win) return win;
  win = new WebviewWindow(label, {
    url: `/?popup=${kind}`, title: 'MyLauncher', width: 420, height: 400, resizable: false, maximizable: false, minimizable: false,
    decorations: false, shadow: true, skipTaskbar: true, alwaysOnTop: true, parent: 'main', visible: false, focus: false,
  });
  await new Promise((resolve) => { win.once('tauri://created', resolve); win.once('tauri://error', resolve); });
  return win;
}

/** Opens the drop-down `kind` for an anchor element's rectangle (page coordinates of this window). */
export async function openDropdown(kind, rect, size) {
  const main = getCurrentWindow();
  const factor = await main.scaleFactor();
  const inner = await main.innerPosition();
  const ox = inner.x / factor, oy = inner.y / factor;
  const anchor = { left: ox + rect.left, right: ox + rect.right, top: oy + rect.top, bottom: oy + rect.bottom };
  const area = await workAreaAt(anchor.left, anchor.bottom);
  const box = placeDropdown(anchor, size, area);
  const win = await dropdownWindow(kind);
  await win.setSize(new LogicalSize(box.width, box.height));
  await win.setPosition(new LogicalPosition(box.x, box.y));
  await emit('dropdown:open', { kind, height: box.height });
  await win.show();
  await win.setFocus();
  return box;
}

export async function hideSelf() { try { await getCurrentWindow().hide(); } catch { /* gone */ } }

export function onSelfBlur(cb) {
  let un = () => {};
  let dead = false;
  getCurrentWindow().onFocusChanged(({ payload }) => { if (!payload) cb(); }).then((off) => { if (dead) off(); else un = off; }).catch(() => {});
  return () => { dead = true; un(); };
}

export function warmPopups() {
  setTimeout(() => { dropdownWindow('themes').catch(() => {}); }, 2500); setTimeout(() => { openPopupWindow('settings', '', { warm: true }).catch(() => {}); }, 2000); }

export function sendSettingsPatch(patch) { emit('settings:patch', { ...(patch || {}), __from: selfId }); }
export function onSettingsPatch(cb) {
  let un = () => {};
  let dead = false;
  listen('settings:patch', (e) => {
    const payload = e.payload || {};
    if (payload.__from === selfId) return;
    const patch = { ...payload };
    delete patch.__from;
    cb(patch);
  }).then((off) => { if (dead) off(); else un = off; });
  return () => { dead = true; un(); };
}

export function quit() { getCurrentWindow().close().catch(() => {}); }
export function openExternal(url) { openUrl(url).catch(() => {}); }
