// Transport switch between the hosts.
//
//   tauri — the Tauri shell (src/lib/tauri-host.js): core calls go to the Node
//           service it starts; window, menus and popups are Tauri.
//   web   — fetch('./api/<method>'); menus and dialogs are drawn in the page.
import * as tauri from './tauri-host.js';

const tauriHost = typeof window !== 'undefined' && !!(window.__TAURI_INTERNALS__ || window.__TAURI__);

export const isTauri = tauriHost;
export const isDesktop = tauriHost;
export const hostName = tauriHost ? 'tauri' : 'web';
export const platform = tauriHost
  ? ((window.__MLA_HOST__ && window.__MLA_HOST__.platform) || (/mac/i.test(navigator.userAgent) ? 'darwin' : /win/i.test(navigator.userAgent) ? 'win32' : 'linux'))
  : (navigator.platform || '').toLowerCase().startsWith('win') ? 'win32' : /mac/i.test(navigator.platform || '') ? 'darwin' : 'linux';

function webToken() {
  try {
    const tk = new URLSearchParams(window.location.search).get('token');
    if (tk) sessionStorage.setItem('mla-token', tk);
    return sessionStorage.getItem('mla-token') || '';
  } catch { return ''; }
}

export async function call(name, args = {}) {
  if (tauriHost) return tauri.apiCall(name, args);
  const headers = { 'content-type': 'application/json' };
  const token = webToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`./api/${encodeURIComponent(name)}`, { method: 'POST', headers, body: JSON.stringify(args) });
  let body;
  try { body = await res.json(); } catch { throw new Error(`HTTP ${res.status}`); }
  if (body && body.ok) return body.data;
  const err = new Error(body && body.error ? body.error.message : `HTTP ${res.status}`);
  if (body && body.error) Object.assign(err, { code: body.error.code });
  throw err;
}

/** A folder chooser (desktop: the OS dialog; web: null — the caller keeps its text field). */
export async function pickFolder(defaultPath, title) {
  if (tauriHost) return tauri.pickFolder(defaultPath, title);
  return null;
}

export function windowControl(action) {
  if (tauriHost) { tauri.windowControl(action); return; }
  if (action === 'close') window.close();
  else if (action === 'fullscreen') {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  }
}

export function onMaximized(cb) { return tauriHost ? tauri.onMaximized(cb) : () => {}; }
export async function getWindowSize() { return tauriHost ? tauri.getWindowSize() : [window.outerWidth, window.outerHeight]; }
/** A popup window: as tall as `h` logical pixels, kept on its screen. */
export function fitWindowHeight(h) { if (tauriHost) tauri.fitWindowHeight(h); }
export function setWindowSize(w, h) { if (tauriHost) tauri.setWindowSize(w, h); }
export function requestAttention() { if (tauriHost) tauri.requestAttention(); }

// Keeps the window at least as wide as its bars: every bar that must stay on one line (.toolbar.menubar,
// .icon-toolbar) is measured — the natural width of its children, the spacer at its minimum — and the widest
// is sent to the shell as the window's minimum width. No-op in the browser.
let minWidthRaf = 0, lastMinWidth = 0;
export function syncWindowMinWidth() {
  if (!tauriHost || minWidthRaf) return;
  minWidthRaf = requestAnimationFrame(() => {
    minWidthRaf = 0;
    let need = 0;
    for (const el of document.querySelectorAll('.toolbar.menubar')) {
      const cs = getComputedStyle(el);
      let w = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      const gap = parseFloat(cs.columnGap) || 0;
      let n = 0;
      for (const c of el.children) {
        const ccs = getComputedStyle(c);
        if (ccs.display === 'none' || ccs.position === 'fixed') continue;
        w += (c.classList.contains('tb-spacer') ? parseFloat(ccs.minWidth) || 0 : c.getBoundingClientRect().width) + (parseFloat(ccs.marginLeft) || 0) + (parseFloat(ccs.marginRight) || 0);
        n++;
      }
      w += gap * Math.max(0, n - 1);
      need = Math.max(need, w + 4);
    }
    need = Math.ceil(need) + 1;
    if (need > lastMinWidth) { lastMinWidth = need; tauri.setMinContentWidth(need); }
  });
}

export function setWindowTitle(title) { document.title = title; if (tauriHost) tauri.setTitle(title); }
export function startDesktop() { if (tauriHost) tauri.startTracking(); }
export function onCloseRequest(cb) { return tauriHost ? tauri.onCloseRequest(cb) : () => {}; }
export function replyClose(allow) { if (tauriHost) tauri.replyClose(allow); }

/** Settings / about in a window of their own (desktop). false: the caller shows the dialog in the page. */
export function openPopup(kind, tab) {
  if (tauriHost && !window.__MLA_SMOKE__) return tauri.openPopup(kind, tab);
  // The web version: the user's guide and About open as browser windows of their own (same page, ?popup=…).
  if (kind === 'help' || kind === 'about' || kind === 'print') {
    const url = new URL(window.location.href);
    url.search = `?popup=${kind}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`;
    const size = { help: 'width=1180,height=820', print: 'width=1180,height=860', about: 'width=600,height=520' }[kind];
    return !!window.open(url.toString(), `mylauncher-${kind}`, `popup,${size}`);
  }
  return false;
}
// Printing (components/PrintWindow.jsx): the desktop on Windows prints to the job's printer; elsewhere the
// system's print dialog opens.
export function listPrinters() { return tauriHost ? tauri.listPrinters() : Promise.resolve({ printers: [], defaultPrinter: '' }); }
export async function printSheets(job) {
  if (tauriHost) await tauri.printPage(job); else window.print();
}
/** false: no file was chosen. */
export function savePdf(job, name, title) { return tauri.savePdf(job, name, title); }
export function warmPopups() { if (tauriHost) tauri.warmPopups(); }

// Settings changed in one window reach the others (desktop: Tauri events; web: a BroadcastChannel between tabs / popups).
const channel = !tauriHost && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mylauncher-settings') : null;
export function sendSettingsPatch(patch) {
  if (tauriHost) { tauri.sendSettingsPatch(patch); return; }
  if (channel) channel.postMessage(patch);
}
export function onSettingsPatch(cb) {
  if (tauriHost) return tauri.onSettingsPatch(cb);
  if (!channel) return () => {};
  const h = (e) => cb(e.data || {});
  channel.addEventListener('message', h);
  return () => channel.removeEventListener('message', h);
}

export function openExternal(url) {
  if (tauriHost) { tauri.openExternal(url); return; }
  window.open(url, '_blank', 'noopener');
}

export function quitApp() { if (tauriHost) tauri.quit(); else window.close(); }

export async function writeClipboard(text) {
  try { await navigator.clipboard.writeText(String(text || '')); return true; } catch { return false; }
}

/** Drop-downs as windows of their own (desktop): they may reach beyond the main window, kept inside the screen. */
export const windowDropdowns = tauriHost && !(typeof window !== 'undefined' && window.__MLA_SMOKE__);
export function openDropdown(kind, rect, size) { return tauri.openDropdown(kind, rect, size); }
export function hideSelf() { if (tauriHost) tauri.hideSelf(); }
export function keepOnClose() { return tauriHost ? tauri.keepOnClose() : () => {}; }
export function onSelfBlur(cb) { return tauriHost ? tauri.onSelfBlur(cb) : () => {}; }
