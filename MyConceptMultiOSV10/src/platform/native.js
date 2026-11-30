// Platform boundary. The desktop app (Tauri) calls the Rust backend; the web
// build uses browser APIs (File System Access when available, downloads
// otherwise, IndexedDB for large data). Everything platform-specific is here.
import { Channel, convertFileSrc, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { emitTo as tauriEmitTo, listen as tauriListen } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { t } from '../i18n.js';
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
    name: 'MyConcept', version: BUILD.version, commit: BUILD.commit, buildDate: BUILD.date, target: 'web (browser)',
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

// ───────────────────────── files (desktop)

export const readTextFile = (path, op) => invoke('read_text_file', { path, op });
export const writeTextFile = (path, content, op) => invoke('write_text_file', { path, content, op });
export const pathsExist = (paths) => (isDesktop() ? invoke('paths_exist', { paths }) : Promise.resolve(paths.map(() => true)));

/** What File › Open accepts: workspaces, page templates and the documents MyConcept imports. */
const OPEN_FILTERS = () => [
  { name: 'MyConcept (*.myconcept, *.mctpl)', extensions: ['myconcept', 'mctpl'] },
  { name: 'Markdown (*.md, *.markdown)', extensions: ['md', 'markdown'] },
  { name: 'Text (*.txt)', extensions: ['txt'] },
  { name: 'HTML (*.html, *.htm)', extensions: ['html', 'htm'] },
  { name: 'CSV (*.csv, *.tsv)', extensions: ['csv', 'tsv'] },
  { name: 'ZIP (*.zip)', extensions: ['zip'] },
];
/** Save types: the workspace, a page template, exported pages and databases. */
export const SAVE_TYPES = {
  myconcept: { name: 'MyConcept Workspace (*.myconcept)', extensions: ['myconcept'] },
  mctpl: { name: 'MyConcept Page Template (*.mctpl)', extensions: ['mctpl'] },
  md: { name: 'Markdown (*.md)', extensions: ['md'] },
  html: { name: 'HTML (*.html)', extensions: ['html', 'htm'] },
  txt: { name: 'Text (*.txt)', extensions: ['txt'] },
  csv: { name: 'CSV (*.csv)', extensions: ['csv'] },
  pdf: { name: 'PDF (*.pdf)', extensions: ['pdf'] },
  zip: { name: 'ZIP (*.zip)', extensions: ['zip'] },
  json: { name: 'JSON (*.json)', extensions: ['json'] },
  png: { name: 'PNG (*.png)', extensions: ['png'] },
  any: { name: 'All files (*.*)', extensions: ['*'] },
};
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'];

// Tests answer the system file dialogs through these (E2E only; normal use never sets them).
const testPick = (name) => {
  const queue = globalThis.window?.[name];
  return Array.isArray(queue) && queue.length ? { value: queue.shift() } : null;
};

/** Open dialog with given filters ([{ name, extensions }]); multiple → array. */
export async function chooseFiles(defaultPath, filters, multiple = true) {
  const picked = testPick('__myconceptOpenPicks');
  if (picked) return [].concat(picked.value ?? []);
  const result = await openDialog({ multiple, directory: false, defaultPath: defaultPath ?? undefined, filters });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export async function chooseFilesToOpen(defaultPath, filters = OPEN_FILTERS()) {
  const picked = testPick('__myconceptOpenPicks');
  if (picked) return [].concat(picked.value ?? []);
  const result = await openDialog({ multiple: true, directory: false, defaultPath: defaultPath ?? undefined, filters });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

/** Save dialog for one of SAVE_TYPES (the first listed is preselected). */
/** A CSV / text file with data (org chart, link data). */
export async function chooseDataFile(defaultPath) {
  const picked = testPick('__myconceptDataPicks');
  if (picked) return [].concat(picked.value ?? []);
  const result = await openDialog({ multiple: false, directory: false, defaultPath: defaultPath ?? undefined, filters: [{ name: 'CSV / TSV / Text (*.csv, *.tsv, *.txt)', extensions: ['csv', 'tsv', 'txt'] }] });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export async function chooseSavePath(defaultPath, types = ['myconcept']) {
  const picked = testPick('__myconceptSavePicks');
  if (picked) return picked.value;
  return (await saveDialog({ defaultPath: defaultPath ?? undefined, filters: types.map((type) => SAVE_TYPES[type]) })) ?? null;
}

/** A SQLite database file to use (new or existing; Settings › Database › Browse). */
export async function chooseDatabaseFile(defaultPath) {
  const picked = testPick('__myconceptSavePicks');
  if (picked) return picked.value;
  return (await saveDialog({ defaultPath: defaultPath ?? undefined, filters: [{ name: 'SQLite (*.db, *.sqlite, *.sqlite3)', extensions: ['db', 'sqlite', 'sqlite3'] }] })) ?? null;
}

export async function chooseFolder(defaultPath) {
  const result = await openDialog({ multiple: false, directory: true, defaultPath: defaultPath ?? undefined });
  return Array.isArray(result) ? result[0] ?? null : result ?? null;
}

export async function chooseImage(defaultPath) {
  const picked = testPick('__myconceptImagePicks');
  if (picked) return picked.value;
  const result = await openDialog({ multiple: false, directory: false, defaultPath: defaultPath ?? undefined, filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }] });
  return Array.isArray(result) ? result[0] ?? null : result ?? null;
}

export const writeBase64File = (path, data, op) => invoke('write_base64_file', { path, data, op });
/** Binary file contents as base64 (pictures). */
export const readBase64File = (path, op) => invoke('read_base64_file', { path, op });

// ───────────────────────── the workspace file (desktop)

/** Documents/MyConcept/workspace.myconcept (or the test folder). */
export const defaultWorkspacePath = () => invoke('default_workspace_path');
/** Writes the workspace; returns the backup made first (or null). */
export const saveWorkspace = (path, content, backupMinutes, keep) => invoke('save_workspace', { path, content, backupMinutes, keep });
/** A backup copy of the workspace content in Documents/MyConcept/backups (keeps the newest `keep`). */
export const writeBackup = (content, keep) => invoke('write_backup', { content, keep });

// ───────────────────────── the workspace in a database (desktop; src-tauri/src/db.rs)

export const dbDefaultFile = () => invoke('db_default_file');
export const dbTest = (config) => invoke('db_test', { config });
export const dbListWorkspaces = (config) => invoke('db_list_workspaces', { config });
export const dbLoadWorkspace = (config, id) => invoke('db_load_workspace', { config, id });
export const dbSaveWorkspace = (config, request) => invoke('db_save_workspace', { config, request });
export const dbDeleteWorkspace = (config, id) => invoke('db_delete_workspace', { config, id });
export const dbChangesSince = (config, id, since, client) => invoke('db_changes_since', { config, id, since, client });
export const dbPresence = (config, me) => invoke('db_presence', { config, me });
export const dbLeave = (config, workspace, client) => invoke('db_leave', { config, workspace, client });
export const dbForget = (config) => invoke('db_forget', { config });
export const dbCreateDatabase = (config) => invoke('db_create_database', { config });

// ───────────────────────── local REST API and bookmark previews

// The port of the running local API (for publishedSiteUrl, which must answer at once).
let apiPort = 0;
const noteApi = (status) => { apiPort = status?.running ? Number(status.port) || 0 : 0; return status; };

export const apiStart = (config) => invoke('api_start', { config }).then(noteApi);
export const apiFormResult = (request, result) => invoke('api_form_result', { request, result });
export const apiStop = () => (isDesktop() ? invoke('api_stop') : Promise.resolve({ running: false })).then(noteApi);
export const apiStatus = () => (isDesktop() ? invoke('api_status') : Promise.resolve({ running: false })).then(noteApi);

// Published sites (Share › Publish): written to Documents/MyConcept/sites/<slug>, served by the local API.

/** Hands a built site ([{ name, data: string | Uint8Array }]) to the local web server. Returns its folder. */
export async function publishSite(slug, files) {
  if (!isDesktop()) return null;
  const encode = (bytes) => { let text = ''; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(text); };
  const list = files.map((f) => (typeof f.data === 'string' ? { name: f.name, text: f.data } : { name: f.name, base64: encode(f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data)) }));
  await apiStatus().catch(() => null);
  return invoke('site_publish', { slug, files: list });
}

/** Where a published site can be read while the local API runs (Settings › API), else null. */
export const publishedSiteUrl = (slug) => (apiPort && slug ? `http://127.0.0.1:${apiPort}/site/${encodeURIComponent(slug)}/` : null);

/** Title, description, image and icon of a web page: { title, description, image, favicon } or null. */
export async function fetchUrlMeta(url) {
  if (isDesktop()) return invoke('fetch_url_meta', { url }).catch(() => null);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
    const html = await response.text();
    const pick = (re) => re.exec(html)?.[1]?.trim() ?? '';
    const title = pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)/i) || pick(/<title[^>]*>([^<]*)<\/title>/i);
    return {
      title,
      description: pick(/<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]+content=["']([^"']*)/i),
      image: pick(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)/i),
      favicon: '',
    };
  } catch {
    return null;
  }
}

/** Backups beside the workspace, newest first: [{ path, size, modified }]. */
export const listBackups = (path) => (isDesktop() ? invoke('list_backups', { path }).catch(() => []) : Promise.resolve([]));

export const openDocument = (name) => (isDesktop() ? invoke('open_document', { name }) : Promise.resolve(globalThis.open(`./docs/${name}`, '_blank')));
export const openExternal = (target) => (isDesktop() ? invoke('open_external', { target }) : Promise.resolve(globalThis.open(target, '_blank', 'noopener')));

// ───────────────────────── files (web)

export const hasFileSystemAccess = () => typeof globalThis.showOpenFilePicker === 'function';

const WEB_TYPES = [{ description: 'MyConcept', accept: { 'application/json': ['.myconcept', '.mctpl'], 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt', '.csv', '.tsv'], 'text/html': ['.html', '.htm'], 'application/zip': ['.zip'] } }];
const isBinaryName = (name) => /\.zip$/i.test(name);
const readContent = async (file) => (isBinaryName(file.name) ? new Uint8Array(await file.arrayBuffer()) : file.text());

/** Web: lets the user pick files; returns [{ name, content (text or bytes), handle }]. */
export async function pickFilesWeb() {
  if (hasFileSystemAccess()) {
    let handles;
    try {
      handles = await globalThis.showOpenFilePicker({ id: 'myconcept', multiple: true, types: WEB_TYPES });
    } catch (error) {
      if (error?.name === 'AbortError') return [];
      throw error;
    }
    return Promise.all(handles.map(async (handle) => {
      const file = await handle.getFile();
      return { name: file.name, content: await readContent(file), handle, size: file.size };
    }));
  }
  const files = await pickWithInput('.myconcept,.mctpl,.md,.markdown,.txt,.html,.htm,.csv,.tsv,.zip', true);
  return Promise.all(files.map(async (file) => ({ name: file.name, content: await readContent(file), handle: null, size: file.size })));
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
      picked = await globalThis.showSaveFilePicker({ id: 'myconcept', suggestedName: name, types: [{ description: 'MyConcept', accept: { [mime]: [extension] } }] });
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

export async function setMinimumSize(width, height) {
  if (!isDesktop()) return;
  const appWindow = getCurrentWindow();
  await appWindow.setMinSize(new LogicalSize(width, height));
  // An already narrower window grows to the new minimum at once.
  if (window.innerWidth < width - 1) await appWindow.setSize(new LogicalSize(width, Math.max(height, window.innerHeight)));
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

// ───────────────────────── AI connections (Settings › AI; src-tauri/src/ai.rs)

let aiRequestId = 0;

/**
 * One HTTP request whose response is read line by line (Ollama NDJSON, OpenAI-style SSE).
 * The desktop app makes it in Rust (no CORS); the web build uses fetch. Resolves to the status;
 * rejects with an Error whose message is the server's error, or 'aborted'.
 */
export async function aiHttpLines(url, { method = 'GET', headers = {}, body = null, signal = null } = {}, onLine = () => {}) {
  if (isDesktop()) {
    const id = ++aiRequestId;
    const channel = new Channel();
    channel.onmessage = (line) => onLine(line);
    const abort = () => { tauriInvoke('ai_cancel', { id }).catch(() => {}); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      return await tauriInvoke('ai_http', { id, url, method, headers: Object.entries(headers), body, onLine: channel });
    } catch (error) {
      throw new Error(signal?.aborted ? 'aborted' : errorText(error));
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }
  let response;
  try {
    response = await fetch(url, { method, headers, body, signal });
  } catch (error) {
    throw new Error(signal?.aborted ? 'aborted' : errorText(error));
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text().catch(() => '')).trim()}`);
  const reader = response.body?.getReader();
  if (!reader) { for (const line of (await response.text()).split(/\r?\n/)) onLine(line); return response.status; }
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    let chunk;
    try { chunk = await reader.read(); } catch (error) { throw new Error(signal?.aborted ? 'aborted' : errorText(error)); }
    if (chunk.done) break;
    rest += decoder.decode(chunk.value, { stream: true });
    const lines = rest.split(/\r?\n/);
    rest = lines.pop();
    for (const line of lines) onLine(line);
  }
  rest += decoder.decode();
  if (rest) onLine(rest);
  return response.status;
}
