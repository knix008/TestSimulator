// Platform boundary. The desktop app (Tauri) calls the Rust backend; the web
// build uses browser APIs (File System Access when available, downloads
// otherwise, IndexedDB for large data). Everything platform-specific is here.
import { convertFileSrc, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { emitTo as tauriEmitTo, listen as tauriListen } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { getLanguage, t } from '../i18n.js';
import { idbDelete, idbGet, idbSet } from './idb.js';

// A popup shown as a frame inside the main window (web build, tutorial) works like the web build.
const framed = Boolean(new URLSearchParams(globalThis.location?.search ?? '').get('popup'));
export const isDesktop = () => Boolean(globalThis.window?.__TAURI_INTERNALS__) && !framed;

export function invoke(command, args) {
  if (!isDesktop()) return Promise.reject(new Error(t('web.desktopOnly')));
  return tauriInvoke(command, args);
}

/** Readable text of anything thrown (Rust errors arrive as strings). */
export const errorText = (error) => (error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error) ?? String(error));

const BUILD = {
  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0',
  commit: typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'dev',
  date: typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : new Date().toISOString(),
};

export async function appInfo() {
  if (isDesktop()) {
    const info = await invoke('app_info');
    return { ...info, web: false, buildDate: new Date(info.buildTime * 1000).toISOString(), uiBuild: BUILD };
  }
  return {
    name: 'MyProductionFlow', version: BUILD.version, commit: BUILD.commit, buildDate: BUILD.date, target: 'web (browser)',
    profile: import.meta.env?.MODE ?? 'production', tauri: '-', rustc: '-', os: navigator.userAgentData?.platform ?? navigator.platform ?? 'web',
    arch: '-', web: true, uiBuild: BUILD,
  };
}

export const setBackendLanguage = (language) => (isDesktop() ? invoke('set_language', { language }).catch(() => {}) : Promise.resolve());
export const startupFiles = () => (isDesktop() ? invoke('startup_files') : Promise.resolve([]));
/** { first, others }: several copies may run; only the first restores and keeps the session. */
export const instanceInfo = () => (isDesktop() ? invoke('instance_info') : Promise.resolve({ first: true, others: 0 }));

// ───────────────────────── events between windows

export async function listen(event, handler) {
  if (!isDesktop()) return () => {};
  return tauriListen(event, (message) => handler(message.payload));
}

export const emitTo = (target, event, payload) => (isDesktop() ? tauriEmitTo(target, event, payload) : Promise.resolve());

// ───────────────────────── a TCP connection (desktop: the live link)

const tcpPipes = new Map(); let tcpEvents = null;
/** Opens host:port as a byte pipe { send(bytes), close(), onData, onClose }; with `tls` an unknown certificate gives the error 'cert:<base64>' unless it is `pin`. */
export async function tcpPipe(host, port, { tls = false, pin = null } = {}) {
  tcpEvents ??= listen('net-data', ({ id, data, closed }) => { const pipe = tcpPipes.get(id); if (!pipe) return; if (closed) { tcpPipes.delete(id); pipe.onClose?.(null); } else pipe.onData?.(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); });
  await tcpEvents;
  const id = await invoke('net_open', { host, port, tls, pin });
  let line = invoke('net_start', { id });
  const pipe = {
    onData: null, onClose: null,
    // One after the other: calls to the backend may overtake each other.
    send(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); line = line.then(() => invoke('net_write', { id, data: btoa(s) })).catch(() => pipe.close()); },
    close() { const open = tcpPipes.delete(id); line.catch(() => {}).then(() => invoke('net_close', { id })).catch(() => {}); if (open) pipe.onClose?.(null); },
  };
  tcpPipes.set(id, pipe);
  return pipe;
}

// ───────────────────────── files (desktop)

export const readTextFile = (path, op) => invoke('read_text_file', { path, op });
export const writeTextFile = (path, content, op) => invoke('write_text_file', { path, content, op });
export const pathsExist = (paths) => (isDesktop() ? invoke('paths_exist', { paths }) : Promise.resolve(paths.map(() => true)));

// Model extensions come from io/formats.js (the one list of importable 3D formats).
const PROJECT_FILTERS = () => [
  { name: 'MyProductionFlow (*.mpf)', extensions: ['mpf'] },
  { name: 'JSON (*.json)', extensions: ['json'] },
];
/** Save types: the drawing, a template, StarUML, pictures, documents. */
export const SAVE_TYPES = {
  mpf: { name: 'MyProductionFlow (*.mpf)', extensions: ['mpf'] },
  json: { name: 'JSON (*.json)', extensions: ['json'] },
  csv: { name: 'CSV (*.csv)', extensions: ['csv'] },
  png: { name: 'PNG (*.png)', extensions: ['png'] },
  webm: { name: 'WebM video (*.webm)', extensions: ['webm'] },
  jpg: { name: 'JPEG (*.jpg)', extensions: ['jpg', 'jpeg'] },
  webp: { name: 'WebP (*.webp)', extensions: ['webp'] },
  avif: { name: 'AVIF (*.avif)', extensions: ['avif'] },
  bmp: { name: 'BMP (*.bmp)', extensions: ['bmp'] },
  tiff: { name: 'TIFF (*.tif, *.tiff)', extensions: ['tif', 'tiff'] },
  tga: { name: 'TGA (*.tga)', extensions: ['tga'] },
  svg: { name: 'SVG (*.svg)', extensions: ['svg'] },
  pdf: { name: 'PDF (*.pdf)', extensions: ['pdf'] },
  html: { name: 'HTML (*.html)', extensions: ['html', 'htm'] },
  md: { name: 'Markdown (*.md)', extensions: ['md'] },
  der: { name: 'Certificate (*.der)', extensions: ['der'] },
  docx: { name: 'Word (*.docx)', extensions: ['docx'] },
};
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'];

// Tests answer the system file dialogs through these (E2E only; normal use never sets them).
const testPick = (name) => {
  const queue = globalThis.window?.[name];
  return Array.isArray(queue) && queue.length ? { value: queue.shift() } : null;
};

/** Open dialog with given filters ([{ name, extensions }]); multiple → array. */
export async function chooseFiles(defaultPath, filters, multiple = true) {
  const picked = testPick('__myproductionflowOpenPicks');
  if (picked) return [].concat(picked.value ?? []);
  const result = await openDialog({ multiple, directory: false, defaultPath: defaultPath ?? undefined, filters });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export async function chooseDiagramsToOpen(defaultPath) {
  const picked = testPick('__myproductionflowOpenPicks');
  if (picked) return [].concat(picked.value ?? []);
  const result = await openDialog({ multiple: true, directory: false, defaultPath: defaultPath ?? undefined, filters: PROJECT_FILTERS() });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

/** Save dialog for one of SAVE_TYPES (the first listed is preselected). */
export async function chooseSavePath(defaultPath, types = ['mpf']) {
  const picked = testPick('__myproductionflowSavePicks');
  if (picked) return picked.value;
  return (await saveDialog({ defaultPath: defaultPath ?? undefined, filters: types.map((type) => SAVE_TYPES[type]) })) ?? null;
}

export async function chooseFolder(defaultPath) {
  const result = await openDialog({ multiple: false, directory: true, defaultPath: defaultPath ?? undefined });
  return Array.isArray(result) ? result[0] ?? null : result ?? null;
}

export async function chooseImage(defaultPath) {
  const picked = testPick('__myproductionflowImagePicks');
  if (picked) return picked.value;
  const result = await openDialog({ multiple: false, directory: false, defaultPath: defaultPath ?? undefined, filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }] });
  return Array.isArray(result) ? result[0] ?? null : result ?? null;
}

export const writeBase64File = (path, data, op) => invoke('write_base64_file', { path, data, op });
/** Binary file contents as base64 (pictures). */
// `op` names the progress events; the command requires it, so callers without one get ''.
export const readBase64File = (path, op = '') => invoke('read_base64_file', { path, op: op ?? '' });

export const openDocument = (name) => (isDesktop() ? invoke('open_document', { name }) : Promise.resolve(globalThis.open(`./docs/${name}`, '_blank')));
export const openExternal = (target) => (isDesktop() ? invoke('open_external', { target }) : Promise.resolve(globalThis.open(target, '_blank', 'noopener')));

// ───────────────────────── files (web)

export const hasFileSystemAccess = () => typeof globalThis.showOpenFilePicker === 'function';

const WEB_TYPES = [{ description: 'MyProductionFlow', accept: { 'application/json': ['.mpf', '.json'] } }];
const isBinaryName = () => false;
const readContent = async (file) => (isBinaryName(file.name) ? new Uint8Array(await file.arrayBuffer()) : file.text());

/** Web: lets the user pick drawing files; returns [{ name, content (text or bytes), handle }]. */
export async function pickDiagramFilesWeb() {
  if (hasFileSystemAccess()) {
    let handles;
    try {
      handles = await globalThis.showOpenFilePicker({ id: 'myproductionflow', multiple: true, types: WEB_TYPES });
    } catch (error) {
      if (error?.name === 'AbortError') return [];
      throw error;
    }
    return Promise.all(handles.map(async (handle) => {
      const file = await handle.getFile();
      return { name: file.name, content: await readContent(file), handle, size: file.size };
    }));
  }
  const files = await pickWithInput('.mpf,.json', true);
  return Promise.all(files.map(async (file) => ({ name: file.name, content: await readContent(file), handle: null, size: file.size })));
}

/**
 * Web: files for File › Import… with grouped filters ([{ name, extensions }], the first preselected) — the
 * File System Access picker shows them as file types; elsewhere an <input> accepting the first group.
 * Returns File objects ([] when cancelled).
 */
export async function pickImportFilesWeb(filters, multiple = true) {
  if (hasFileSystemAccess()) {
    try {
      const types = filters.map((f) => ({ description: f.name, accept: { 'application/octet-stream': f.extensions.map((e) => `.${e}`) } }));
      const handles = await globalThis.showOpenFilePicker({ id: 'myproductionflow-import', multiple, types });
      return Promise.all(handles.map((handle) => handle.getFile()));
    } catch (error) {
      if (error?.name === 'AbortError') return [];
      // A browser that refuses one of the extensions as a file type: the plain input below.
      if (error?.name !== 'TypeError') throw error;
    }
  }
  return pickWithInput((filters[0]?.extensions ?? []).map((e) => `.${e}`).join(','), multiple);
}

export function pickWithInput(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    input.addEventListener('change', () => { resolve([...(input.files ?? [])]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

/** Web save: back into the file's handle, a save picker, or a download. Returns { name, handle }. */
export async function saveFileWeb(content, { name, handle, saveAs, mime = 'application/json' }) {
  if (handle && !saveAs && typeof handle.createWritable === 'function') {
    await writeHandle(handle, content);
    return { name: handle.name, handle };
  }
  if (typeof globalThis.showSaveFilePicker === 'function') {
    let picked;
    try {
      const extension = `.${String(name).split('.').pop()}`;
      picked = await globalThis.showSaveFilePicker({ id: 'myproductionflow', suggestedName: name, types: [{ description: 'MyProductionFlow', accept: { [mime]: [extension] } }] });
    } catch (error) {
      if (error?.name === 'AbortError') return null;
      throw error;
    }
    await writeHandle(picked, content);
    return { name: picked.name, handle: picked };
  }
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type: mime }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { name, handle: null };
}

async function writeHandle(handle, text) {
  if (handle.requestPermission && (await handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
    await handle.requestPermission({ mode: 'readwrite' });
  }
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

export const storeWebHandle = (key, handle) => idbSet(`handle:${key}`, handle).catch(() => {});
export const loadWebHandle = (key) => idbGet(`handle:${key}`).catch(() => null);
export const forgetWebHandle = (key) => idbDelete(`handle:${key}`).catch(() => {});

// ───────────────────────── background image

export const importBackground = (path, op) => invoke('import_background', { path, op });

export async function storeWebBackground(file) {
  await idbSet('background', file);
}

export async function clearBackground() {
  if (isDesktop()) return invoke('remove_background');
  return idbDelete('background').catch(() => {});
}

let webBackgroundUrl = null;
/** URL for the stored background image, or null. */
export async function backgroundUrl(settings) {
  if (!settings.backgroundImage) return null;
  if (isDesktop()) {
    const allowed = await invoke('allow_background', { path: settings.backgroundImage }).catch(() => false);
    return allowed ? convertFileSrc(settings.backgroundImage) : null;
  }
  const blob = await idbGet('background').catch(() => null);
  if (!blob) return null;
  if (webBackgroundUrl) URL.revokeObjectURL(webBackgroundUrl);
  webBackgroundUrl = URL.createObjectURL(blob);
  return webBackgroundUrl;
}

// ───────────────────────── fonts

const WEB_FONT_CANDIDATES = ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel',
  'Courier New', 'Georgia', 'Helvetica', 'Helvetica Neue', 'Impact', 'Lucida Console', 'Malgun Gothic', '맑은 고딕', 'Gulim', '굴림', 'Dotum', '돋움', 'Batang', '바탕',
  'Gungsuh', 'Nanum Gothic', '나눔고딕', 'Noto Sans KR', 'Noto Serif KR', 'Apple SD Gothic Neo', 'AppleGothic', 'Menlo', 'Monaco', 'Palatino Linotype', 'Segoe UI',
  'Segoe Print', 'Segoe Script', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Ubuntu', 'DejaVu Sans', 'Liberation Sans', 'Cantarell', 'Roboto', 'Inter'];

export async function listFonts() {
  if (isDesktop()) return invoke('list_fonts');
  if (typeof globalThis.queryLocalFonts === 'function') {
    try {
      const fonts = await globalThis.queryLocalFonts();
      const families = [...new Set(fonts.map((font) => font.family))].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
      if (families.length) return families;
    } catch { /* permission denied: fall back to probing */ }
  }
  return WEB_FONT_CANDIDATES.filter((family) => {
    try { return document.fonts.check(`12px "${family}"`) && fontInstalled(family); } catch { return false; }
  });
}

/** document.fonts.check() is true for unknown fonts too; compare rendered widths against fallbacks. */
function fontInstalled(family) {
  const canvas = fontInstalled.canvas ?? (fontInstalled.canvas = document.createElement('canvas'));
  const context = canvas.getContext('2d');
  const sample = 'mmmmmmmmmmlli가나다WW';
  return ['monospace', 'serif', 'sans-serif'].some((fallback) => {
    context.font = `32px ${fallback}`;
    const base = context.measureText(sample).width;
    context.font = `32px "${family}", ${fallback}`;
    return context.measureText(sample).width !== base;
  });
}

// ───────────────────────── window

export const setWindowTheme = (dark) => (isDesktop() ? getCurrentWindow().setTheme(dark ? 'dark' : 'light').catch(() => {}) : Promise.resolve());

let frameExtra = 0;
export async function setMinimumSize(width, height) {
  if (!isDesktop()) return;
  const appWindow = getCurrentWindow();
  // A frameless window's minimum is its OUTER size, which has invisible 8 px resize borders on each side:
  // add them, so the page itself is never narrower than `width` (else every drag snapped back and shook).
  if (!(await appWindow.isMaximized().catch(() => false))) {
    const scale = await appWindow.scaleFactor().catch(() => 1);
    const outer = await appWindow.outerSize().catch(() => null); const inner = await appWindow.innerSize().catch(() => null);
    if (outer && inner) frameExtra = Math.max(0, Math.round((outer.width - inner.width) / scale));
  }
  const maxWidth = (window.screen?.availWidth || Infinity);
  await appWindow.setMinSize(new LogicalSize(Math.min(maxWidth, width + frameExtra), height));
  // An already narrower window grows to the new minimum once (not on every resize).
  if (window.innerWidth < width - 1) await appWindow.setSize(new LogicalSize(Math.min(maxWidth - frameExtra, width), Math.max(height, window.innerHeight)));
}

/** Start-up: the window at a width (its minimum), the same height, centred on the screen. */
export async function startAtWidth(width) {
  if (!isDesktop()) return;
  const w = getCurrentWindow();
  if (await w.isMaximized().catch(() => false)) return;
  await w.setSize(new LogicalSize(width, window.innerHeight));
  await w.center();
}

/** The computer's printers: { printers, defaultPrinter }; none in the browser and outside Windows. */
export const listPrinters = () => (isDesktop() ? invoke('list_printers') : Promise.resolve({ printers: [], defaultPrinter: '' }));
/** Prints this window's print view straight to a printer, with no dialog. job: { printer, copies, widthMm, heightMm }. */
export const printDirect = (job) => invoke('print_direct', { job });
export const printWindow = () => (isDesktop() ? invoke('print_window') : Promise.resolve(window.print()));
export const quitApp = () => (isDesktop() ? invoke('quit_app') : Promise.resolve());

// ───────────────────────── clipboard

export async function clipboardWrite(text) {
  if (isDesktop()) return invoke('clipboard_write', { text });
  return navigator.clipboard.writeText(text);
}

export async function clipboardRead() {
  if (isDesktop()) return invoke('clipboard_read');
  return navigator.clipboard.readText();
}

/** Files below a folder (sub-folders too) with one of the extensions (no dot), at most 5000. Desktop only. */
export const listFiles = (dir, extensions) => invoke('list_files', { dir, extensions });

/** Web: a whole folder picked (sub-folders included) → File objects with webkitRelativePath. */
export function pickFolderWeb() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.multiple = true;
    input.style.display = 'none';
    input.addEventListener('change', () => { resolve([...(input.files ?? [])]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}
