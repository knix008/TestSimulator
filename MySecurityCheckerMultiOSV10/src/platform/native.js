// Files, the engine and the window, on the desktop (Tauri commands in src-tauri/src/lib.rs) and in a
// browser (the web server's /api, a file input and a download). The rest of the app only sees these
// functions.
import { tauriApi } from './tauriapi.js';

export const desktop = Boolean(globalThis.window?.__TAURI_INTERNALS__);

let tauri = null;
async function api() {
  if (!tauri) {
    const [core, dialog, win, webview, event] = await Promise.all([
      tauriApi('core'), tauriApi('dialog'), tauriApi('window'), tauriApi('webview'), tauriApi('event'),
    ]);
    tauri = { core, dialog, win, webview, event };
  }
  return tauri;
}
const invoke = async (command, args) => (await api()).core.invoke(command, args);
/** A Tauri command by name (the print window's printer commands). */
export const invokeCommand = (command, args) => invoke(command, args);

// ───────────────────────── the engine (crates/seccore)

/** One call into the engine; the answer, or an Error whose message is "code|detail". */
export async function core(method, args = {}) {
  if (desktop) return invoke('core_call', { method, args }).catch((error) => { throw error instanceof Error ? error : new Error(String(error)); });
  let response;
  try {
    response = await fetch('api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MySecurityChecker': '1' }, body: JSON.stringify({ method, args }) });
  } catch { throw new Error('server-gone|'); }
  // The session ended (the server was restarted, or signed out elsewhere): to the sign-in page.
  if (response.status === 401 && globalThis.__MYSECCHECK_WEB__?.login) { location.reload(); await new Promise(() => {}); }
  const answer = await response.json().catch(() => ({ error: `server|${response.status}` }));
  if (answer.error !== undefined) throw new Error(answer.error);
  return answer.ok;
}

/** Tells the engine's news as it happens: handler([news]). The desktop pushes it, a browser asks and waits. */
export async function onNews(handler) {
  if (desktop) { const { event } = await api(); await event.listen('core-news', (e) => handler(e.payload ?? [])); return; }
  let since = (await core('news', { since: 0, wait: 0 }).catch(() => ({ last: 0 }))).last;
  for (;;) {
    try {
      const { last, news } = await core('news', { since, wait: 25000 });
      // The server was started anew: its numbers begin again.
      since = last;
      if (news.length) handler(news);
    } catch { await new Promise((resolve) => setTimeout(resolve, 4000)); }
  }
}

export function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export function fromBase64(text) {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

/** The base name of a path ("C:\a\b.docx" → "b.docx"). */
export const baseName = (path) => String(path ?? '').split(/[\\/]/).pop();
export const extOf = (path) => (/\.([^.\\/]+)$/.exec(String(path ?? ''))?.[1] ?? '').toLowerCase();
export const dirOf = (path) => String(path ?? '').replace(/[\\/][^\\/]*$/, '');

/** Saves a file under a name the user picks (desktop) or as a download; its path or name, null when cancelled. */
export async function saveFile(name, base64, mime = 'application/octet-stream') {
  if (!desktop) { download(name, fromBase64(base64), mime); return name; }
  const ext = extOf(name);
  const path = globalThis.__MYSECCHECK_SAVE_TO__ ? `${globalThis.__MYSECCHECK_SAVE_TO__}/${name}` : await chooseSavePath(name, ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [{ name: '*', extensions: ['*'] }]);
  if (!path) return null;
  await invoke('write_base64_file', { path, data: base64 });
  return path;
}

/** Saves bytes or text as a download (the web build's "Save" without file access). */
export function download(name, data, type = 'application/octet-stream') {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = baseName(name);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** The path chosen in a Save dialog (desktop only; null when cancelled). */
export async function chooseSavePath(suggested, filters) {
  if (!desktop) return null;
  const { dialog } = await api();
  const path = await dialog.save({ defaultPath: suggested, filters });
  const ext = filters[0]?.extensions?.[0];
  return path && ext && ext !== '*' && !/\.[^\\/.]+$/.test(path) ? `${path}.${ext}` : path;
}

/** A folder chosen in the system's window (desktop only; null when cancelled). */
export async function chooseFolder(from = '') {
  if (!desktop) return null;
  const { dialog } = await api();
  return dialog.open({ directory: true, ...(from ? { defaultPath: from } : {}) });
}

/** A file chosen in the system's window (desktop only; null when cancelled). */
export async function chooseFile(filters) {
  if (!desktop) return null;
  const { dialog } = await api();
  return dialog.open({ filters });
}

/** Where a "print to PDF" goes (the print window's file printers). */
export const chooseSavePdf = (suggested, label = 'PDF') => chooseSavePath(suggested, [{ name: label, extensions: ['pdf'] }]);

export const startupFiles = () => (desktop ? invoke('startup_files') : Promise.resolve([]));
export const appInfo = () => (desktop ? invoke('app_info') : Promise.resolve(null));
export const setBackendLanguage = (language) => (desktop ? invoke('set_language', { language }).catch(() => {}) : Promise.resolve());
export const openExternal = (target) => (desktop ? invoke('open_external', { target }) : Promise.resolve(globalThis.open(target, '_blank', 'noopener')));
export const systemFonts = () => (desktop ? invoke('system_fonts').catch(() => []) : Promise.resolve([]));

/** Folders handed to the running program: handler([text]). */
export async function onOpenArgs(handler) {
  if (!desktop) return;
  const { event } = await api();
  await event.listen('open-args', (e) => handler(e.payload ?? []));
}
export const hideMain = () => invoke('hide_main');

// ───────────────────────── the window

export async function windowCommand(command) {
  if (!desktop) return;
  const { win } = await api();
  const w = win.getCurrentWindow();
  if (command === 'minimize') await w.minimize();
  else if (command === 'maximize') await w.toggleMaximize();
  else if (command === 'fullscreen') await w.setFullscreen(!(await w.isFullscreen()));
}

export async function isMaximized() {
  if (!desktop) return false;
  return (await api()).win.getCurrentWindow().isMaximized().catch(() => false);
}

export async function onWindowResized(handler) {
  if (!desktop) return;
  (await api()).win.getCurrentWindow().onResized(handler).catch(() => {});
}

/** Moves the window (edge: resize from that edge), started from a pointer press. */
export const windowDrag = (edge) => (desktop ? invoke('window_drag', { edge: edge ?? null }).catch(() => {}) : Promise.resolve());
export const setMinimumSize = (width, height) => (desktop ? invoke('set_min_size', { width, height }).catch(() => {}) : Promise.resolve());
export const setWindowTitle = async (title) => { if (desktop) await (await api()).win.getCurrentWindow().setTitle(title).catch(() => {}); else document.title = title; };
export const showWindow = () => (desktop ? invoke('window_ready').catch(() => {}) : Promise.resolve());
/** A dialog window (ui/winbridge.js) and its helpers. */
export const openDialogWindow = (options) => invoke('open_dialog_window', options);
export const fitDialogWindow = (owner, width, height) => invoke('fit_dialog_window', { owner, width, height });
export const focusWindow = (label) => (desktop ? invoke('focus_window', { label }).catch(() => {}) : Promise.resolve());

/** The guide or the tutorial in a window of its own (a second call brings it to the front). */
export function openGuideWindow(kind, title) {
  if (desktop) return invoke('open_guide_window', { kind, title });
  const win = globalThis.open(`${location.pathname}?view=guide&guide=${kind}`, `mysecuritychecker-${kind}`, 'width=1040,height=780');
  win?.focus?.();
  return Promise.resolve(Boolean(win));
}
/** The code of a finding in a window of its own, one for each file. */
const codeWindows = new Map();
export function openCodeWindow(label, title, params) {
  if (desktop) return invoke('open_code_window', { label, title, init: JSON.stringify(params) });
  // A window that is open keeps what was typed in it.
  const there = codeWindows.get(label);
  if (there && !there.closed && there.__code) { there.focus(); there.__code.go(params); return Promise.resolve(there); }
  const query = new URLSearchParams({ view: 'code', ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)) });
  const win = globalThis.open(`${location.pathname}?${query}`, label, 'popup,width=1120,height=760');
  if (win) codeWindows.set(label, win);
  return Promise.resolve(win);
}
export const quitApp = () => (desktop ? invoke('quit_app') : Promise.resolve(globalThis.close()));

/** handler() → true when the window may close (asked before every close of the main window). */
export async function onCloseRequested(handler) {
  if (desktop) {
    const w = (await api()).win.getCurrentWindow();
    await w.onCloseRequested(async (event) => {
      event.preventDefault();
      if (await handler()) await w.destroy();
    });
  } else {
    globalThis.addEventListener('beforeunload', (event) => {
      if (handler.hasUnsaved?.()) { event.preventDefault(); event.returnValue = ''; }
    });
  }
}

export const clipboardRead = () => (desktop ? invoke('clipboard_read') : navigator.clipboard.readText());
export async function clipboardWrite(text, html) {
  if (html && globalThis.ClipboardItem && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return;
    } catch { /* fall back to plain text */ }
  }
  if (desktop) await invoke('clipboard_write', { text });
  else await navigator.clipboard.writeText(text);
}

// ───────────────────────── menus as a window of their own (ui/menu.js, menuwindow.js)

/** Windows desktop: menus open in a transparent window over the screen, so they can reach past the app's window. */
export const menuWindows = desktop && /Windows/i.test(globalThis.navigator?.userAgent ?? '') && !globalThis.window?.__MYSECCHECK_VIEW__?.startsWith?.('menu');
export const openMenuWindow = (owner, json) => invoke('open_menu_window', { owner, json });
export const prepareMenuWindow = (owner) => invoke('prepare_menu_window', { owner }).catch(() => {});
export const hideMenuWindow = () => invoke('hide_menu_window').catch(() => {});
export const showMenuWindow = () => invoke('show_menu_window').catch(() => {});
export const takeMenuPayload = () => invoke('take_menu_payload');

/** This window: its label and its inner top left corner on the screen (logical pixels). */
export async function windowOrigin() {
  const { win } = await api();
  const current = win.getCurrentWindow();
  const [position, scale] = await Promise.all([current.innerPosition(), current.scaleFactor()]);
  return { label: current.label, x: position.x / scale, y: position.y / scale };
}

/** Sends an event to one window (the menu window answering its owner, a dialog its result). */
export async function emitTo(label, name, payload) {
  const { event } = await api();
  return event.emitTo(label, name, payload);
}

/** Listens to an event sent to this window. */
export async function listenHere(name, handler) {
  const { win } = await api();
  return win.getCurrentWindow().listen(name, (event) => handler(event.payload));
}
