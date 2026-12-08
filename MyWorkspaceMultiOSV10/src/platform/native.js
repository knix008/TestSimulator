import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { requestMain } from './data.js';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';

export const isDesktop = () => Boolean(globalThis.window?.__TAURI_INTERNALS__);

export function invoke(command, args, options) {
  if (!isDesktop()) return Promise.reject(new Error('desktop-only'));
  // options carries headers for commands that take raw bytes (write_binary_file, encode_avif).
  return options ? tauriInvoke(command, args, options) : tauriInvoke(command, args);
}

export const errorText = (error) => (error instanceof Error ? error.message : typeof error === 'string' ? error : String(error ?? ''));

const BUILD = {
  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0',
  commit: typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'dev',
  date: typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : new Date().toISOString(),
};

export async function appInfo() {
  if (!isDesktop()) {
    return {
      name: 'MyWorkspace', version: BUILD.version, commit: BUILD.commit, buildDate: BUILD.date,
      target: 'web', profile: import.meta.env?.MODE || 'web', tauri: '-', rustc: '-',
      os: navigator.userAgentData?.platform || navigator.platform || 'web', arch: '-', web: true,
    };
  }
  const info = await invoke('app_info');
  return { ...info, web: false, buildDate: new Date(info.buildTime * 1000).toISOString() };
}

export const setBackendLanguage = (language) => (isDesktop() ? invoke('set_language', { language }).catch(() => {}) : Promise.resolve());
export const startupFiles = () => (isDesktop() ? invoke('startup_files') : Promise.resolve([]));
export const readTextFile = (path) => invoke('read_text_file', { path });
export const writeTextFile = (path, content) => invoke('write_text_file', { path, content });
/** Writes bytes (Uint8Array) to a file: the path goes in a header, the bytes as the raw body. */
export const writeBinaryFile = (path, bytes) => invoke('write_binary_file', bytes, { headers: { path: encodeURIComponent(path) } });
/** RGBA pixels → an AVIF file (desktop: ravif in lib.rs; the web view cannot write AVIF). */
export async function encodeAvif(width, height, rgba, quality = 80) {
  const result = await invoke('encode_avif', rgba, { headers: { width: String(width), height: String(height), quality: String(quality) } });
  return new Uint8Array(result);
}
export const workspaceFile = () => invoke('workspace_file');
export async function setLaunchAtStartup(enabled) {
  if (!isDesktop()) return false;
  const plugin = await import('@tauri-apps/plugin-autostart');
  if (enabled) await plugin.enable();
  else await plugin.disable();
  await invoke('set_talk_autostart', { enabled });
  return plugin.isEnabled();
}

export function openBrowser(url) {
  const target = String(url || '');
  if (!/^https?:\/\//i.test(target) || /[\s"'<>]/.test(target)) return Promise.resolve();
  if (!isDesktop()) {
    window.open(target, '_blank', 'noopener');
    return Promise.resolve();
  }
  return invoke('open_browser', { url: target }).catch(() => { window.open(target, '_blank', 'noopener'); });
}

/** The user's guide or the tutorial document in a window of its own (desktop: an OS window). */
export const openDocWindow = (kind, lang, title) => invoke('open_doc_window', { kind, lang, title });
/** A tool window of its own (print, settings, about): an OS window on the desktop, a browser window on the web. */
/** The chat settings window's fixed size (the same numbers as lib.rs TOOL_KINDS "talk-settings"). */
export const TALK_SETTINGS_SIZE = [480, 600];
export function openToolWindow(kind, lang, title) {
  if (isDesktop()) return invoke('open_tool_window', { kind, lang, title });
  const size = { print: [1240, 860], settings: [1120, 820], about: [600, 640], 'talk-settings': [TALK_SETTINGS_SIZE[0], TALK_SETTINGS_SIZE[1]] }[kind] || [1000, 760];
  // The chat window's settings are a page of the chat window (chat.html?tool=settings).
  const page = kind === 'talk-settings' ? `${location.pathname.replace(/[^/]*$/, '')}chat.html?tool=settings&lang=${lang}` : `${location.pathname}?tool=${kind}&lang=${lang}`;
  const opened = window.open(page, `myworkspace-${kind}`, `width=${size[0]},height=${size[1]}`);
  opened?.focus?.();
  return Promise.resolve();
}
/** Printing: the printers of this computer (none on the web or other systems), straight to a printer, to a PDF file. */
export const listPrinters = () => (isDesktop() ? invoke('list_printers') : Promise.resolve({ printers: [], defaultPrinter: '', filePrinters: [] }));
export const printDirect = (job) => invoke('print_direct', { job });
export const printPagesToPdf = (job, path) => invoke('print_pages_to_pdf', { job, path });
export const printWindow = () => (isDesktop() ? invoke('print_window') : Promise.resolve(window.print()));

export function openMain(target = {}, options = {}) {
  requestMain(target);
  if (options.focus === false) return Promise.resolve();
  const popup = () => { window.open('./index.html', 'myworkspace-main'); return Promise.resolve(); };
  if (!isDesktop()) return popup();
  return invoke('open_main').catch(() => popup());
}

export function openTalk() {
  const popup = () => { window.open('./chat.html', 'myworkspace-talk', 'width=980,height=720'); return Promise.resolve(); };
  if (!isDesktop()) return popup();
  return invoke('open_talk').catch(() => popup());
}

export async function chooseOpen(filters = [{ name: 'MyWorkspace', extensions: ['mwf', 'json'] }]) {
  return (await openDialog({ multiple: false, filters })) || null;
}

export async function chooseSave(filename, extensions = ['mwf']) {
  return (await saveDialog({ defaultPath: filename, filters: [{ name: 'MyWorkspace', extensions }] })) || null;
}

export async function showMain() {
  if (isDesktop()) await getCurrentWindow().show();
}

export async function windowControl(action) {
  if (!isDesktop()) return false;
  const win = getCurrentWindow();
  if (action === 'minimize') await win.minimize();
  else if (action === 'maximize') await win.toggleMaximize();
  else if (action === 'close') await win.close();
  return win.isMaximized();
}

/** Closes this window: the OS window on the desktop (the web's window.close() does not close it there).*/
export async function closeThisWindow() {
  if (!isDesktop()) { window.close(); return; }
  const win = getCurrentWindow();
  try { await win.close(); } catch { /* fall through */ }
  try { await win.destroy(); } catch { /* already closed */ }
}

export async function dragWindow() {
  if (isDesktop()) await getCurrentWindow().startDragging();
}

export async function resizeWindow() {
  if (isDesktop()) await getCurrentWindow().startResizeDragging('SouthEast');
}

export async function setWindowTheme(dark) {
  if (!isDesktop()) return;
  try { await getCurrentWindow().setTheme(dark ? 'dark' : 'light'); } catch { /* the page colours still change */ }
}
