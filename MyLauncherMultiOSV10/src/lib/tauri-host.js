// Desktop host when the page runs inside the Tauri shell. The Node service
// (host/desktop.js) answers core API calls over HTTP; window chrome, native
// menus, popups (settings, about) and dialogs stay here.
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { LogicalPosition, LogicalSize } from '@tauri-apps/api/dpi';
import { Image } from '@tauri-apps/api/image';
import { IconMenuItem, Menu, MenuItem, PredefinedMenuItem } from '@tauri-apps/api/menu';
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { open } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { placeDropdown } from './dropdown-place.js';

// Fixed sizes: every settings tab fits without a scroll bar.
const POPUPS = {
  settings: { width: 1040, height: 780 },
  about: { width: 600, height: 360 },
  progress: { width: 560, height: 470 },
  help: { width: 1180, height: 820, resizable: true },   // the user's guide   // the progress of a job (install · update · build tools …)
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

function pngBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const IS_WINDOWS = /Windows/i.test(navigator.userAgent || '');

function accelerator(shortcut) {
  if (!shortcut) return undefined;
  const s = String(shortcut).replace(/^Ctrl\+/, 'CmdOrCtrl+');
  return /^[ -~]+$/.test(s) ? s : undefined;
}

/** A native OS menu (it may reach beyond the window). The check mark of a chosen item is at the right end. */
export async function popupMenu(items, pos) {
  let picked = null;
  const built = [];
  for (const it of items || []) {
    if (it.sep) { built.push(await PredefinedMenuItem.new({ item: 'Separator' })); continue; }
    if (it.header) { built.push(await MenuItem.new({ text: String(it.header), enabled: false })); continue; }
    const label = `${it.label}${it.meta ? `  (${it.meta})` : ''}`;
    const action = () => { picked = it.id; };
    let text = label;
    let shortcut = accelerator(it.shortcut);
    if (it.checked) {
      if (IS_WINDOWS) { text = `${label}\t${it.shortcut ? `${it.shortcut}    ` : ''}✓`; shortcut = undefined; }
      else text = `${label}    ✓`;
    }
    const base = { text, enabled: !it.disabled, accelerator: shortcut, action };
    let icon;
    if (it.png) { try { icon = await Image.fromBytes(pngBytes(it.png)); } catch { icon = undefined; } }
    built.push(icon ? await IconMenuItem.new({ ...base, icon }) : await MenuItem.new(base));
  }
  const menu = await Menu.new({ items: built });
  await menu.popup(new LogicalPosition(Math.round((pos && pos.x) || 0), Math.round((pos && pos.y) || 0)), getCurrentWindow());
  return picked;
}

async function placePopup(win, spec) {
  const main = await WebviewWindow.getByLabel('main');
  if (!main) return;
  const factor = await main.scaleFactor();
  const pos = await main.outerPosition();
  const size = await main.outerSize();
  const x = pos.x / factor + (size.width / factor - spec.width) / 2;
  const y = pos.y / factor + Math.max(40, (size.height / factor - spec.height) / 2);
  await win.setPosition(new LogicalPosition(Math.round(x), Math.round(y)));
}

async function openPopupWindow(kind, tab, { warm = false } = {}) {
  const spec = POPUPS[kind];
  if (!spec) return;
  const existing = await WebviewWindow.getByLabel(kind);
  if (existing) {
    if (warm) return;
    if (tab) await emit('settings:patch', { settingsTab: tab, popupKind: kind, __from: 'host' });
    try { await placePopup(existing, spec); } catch { /* keep where it was */ }
    await existing.show();
    await existing.setFocus();
    return;
  }
  const q = new URLSearchParams({ popup: kind });
  if (tab && !warm) q.set('tab', tab);
  const win = new WebviewWindow(kind, {
    url: `/?${q}`, title: 'MyLauncher', width: spec.width, height: spec.height, resizable: !!spec.resizable, maximizable: !!spec.resizable, minimizable: true,
    decorations: false, shadow: true, parent: 'main', visible: false, focus: false,
  });
  win.once('tauri://created', async () => {
    try { await placePopup(win, spec); } catch { /* centered */ }
    if (!warm) { await win.show(); await win.setFocus(); }
    // No close listener here: one registered by THIS page would outlive a reload of the main page and leave
    // the popup unable to close. A popup that hides instead of closing does it itself (keepOnClose).
  });
}

/** In a popup page: closing only hides this window (the settings window comes back at once). */
export function keepOnClose() {
  const win = getCurrentWindow();
  let un = () => {};
  win.onCloseRequested(async (event) => { event.preventDefault(); await win.hide(); }).then((off) => { un = off; }).catch(() => {});
  return () => un();
}

export function openPopup(kind, tab) {
  if (!POPUPS[kind]) return false;
  openPopupWindow(kind, tab || '').catch(() => {});
  return true;
}

// ── Drop-down windows (the theme list) ─────────────────────
// A drop-down is a window of its own so it may reach beyond the main window. Before it shows, its place is
// checked against the work area of the monitor under the anchor: below the anchor when it fits, else above it,
// else pushed up to the bottom edge; left / right kept inside; taller than the work area → as tall as it.
// The window is created hidden once and reused (shown in a few ms).

export { placeDropdown };

async function workAreaAt(px, py) {
  const { availableMonitors } = await import('@tauri-apps/api/window');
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
