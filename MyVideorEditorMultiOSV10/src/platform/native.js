// Platform boundary. The desktop app (Tauri) calls the Rust backend; the web build uses browser APIs
// (File System Access where there is one, downloads otherwise, IndexedDB for media and other large
// data). Everything platform-specific is here.
import { convertFileSrc, emitTo as tauriEmitTo, getCurrentWindow, invoke as tauriInvoke, listen as tauriListen, listenHere as tauriListenHere, openDialog, saveDialog } from './tauriapi.js';
import { t } from '../i18n.js';
import { idbDelete, idbGet, idbSet } from './idb.js';
import { MEDIA_EXTENSIONS } from '../media/library.js';

// A popup shown as a frame inside the main window (web build, tutorial) works like the web build.
const framed = Boolean(new URLSearchParams(globalThis.location?.search ?? '').get('popup'));
export const isDesktop = () => Boolean(globalThis.window?.__TAURI_INTERNALS__) && !framed;

export function invoke(command, args, options) {
  if (!isDesktop()) return Promise.reject(new Error(t('web.desktopOnly')));
  // tauriapi.js invoke() passes (command, args) only; the request headers of the raw-body calls
  // (write_binary_file's x-path, store_media's x-name) need Tauri's own invoke with its options.
  if (options) return globalThis.__TAURI__.core.invoke(command, args, options);
  return tauriInvoke(command, args);
}

/** Readable text of anything thrown (Rust errors arrive as strings). */
export const errorText = (error) => (error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error) ?? String(error));

/** What the build scripts wrote into buildinfo.js (index.html loads it first): version, build time, commit. */
const written = globalThis.__MYVIDEOEDITOR_BUILD__ ?? {};
export const BUILD = {
  version: written.version ?? '0.0.0',
  commit: written.commit ?? 'dev',
  date: written.date ?? new Date().toISOString(),
  profile: written.profile ?? 'development',
};

export async function appInfo() {
  if (isDesktop()) {
    const info = await invoke('app_info');
    return { ...info, web: false, buildDate: new Date(info.buildTime * 1000).toISOString(), uiBuild: BUILD };
  }
  return {
    name: 'MyVideoEditor', version: BUILD.version, commit: BUILD.commit, buildDate: BUILD.date, target: 'web (browser)',
    profile: BUILD.profile, tauri: '-', rustc: '-', os: navigator.userAgentData?.platform ?? navigator.platform ?? 'web',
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

/** Events sent to this very window (a popup's refresh, its messages), not those of the other windows. */
export async function listenHere(event, handler) {
  if (!isDesktop()) return () => {};
  return tauriListenHere(event, (message) => handler(message.payload));
}

export const emitTo = (target, event, payload) => (isDesktop() ? tauriEmitTo(target, event, payload) : Promise.resolve());

// ───────────────────────── files (desktop)

export const readTextFile = (path, op) => invoke('read_text_file', { path, op });
export const writeTextFile = (path, content, op) => invoke('write_text_file', { path, content, op });
export const pathsExist = (paths) => (isDesktop() ? invoke('paths_exist', { paths }) : Promise.resolve(paths.map(() => true)));

const ALL_MEDIA = [...MEDIA_EXTENSIONS.video, ...MEDIA_EXTENSIONS.audio, ...MEDIA_EXTENSIONS.image];
const PROJECT_FILTERS = () => [
  { name: `${t('file.projects')} (*.myvideo, *.myvideot, *.myvideoz)`, extensions: ['myvideo', 'myvideot', 'myvideoz', 'json'] },
  { name: `${t('file.project')} (*.myvideo)`, extensions: ['myvideo'] },
  { name: `${t('file.template')} (*.myvideot)`, extensions: ['myvideot'] },
  { name: `${t('file.package')} (*.myvideoz)`, extensions: ['myvideoz'] },
];
/** Save types: the project, a template, and what export writes. */
export const SAVE_TYPES = {
  myvideo: { name: 'MyVideoEditor (*.myvideo)', extensions: ['myvideo'] },
  myvideot: { name: 'MyVideoEditor Template (*.myvideot)', extensions: ['myvideot'] },
  myvideoz: { name: 'MyVideoEditor Package (*.myvideoz)', extensions: ['myvideoz'] },
  mp4: { name: 'MP4 (*.mp4)', extensions: ['mp4'] },
  webm: { name: 'WebM (*.webm)', extensions: ['webm'] },
  gif: { name: 'GIF (*.gif)', extensions: ['gif'] },
  wav: { name: 'WAV (*.wav)', extensions: ['wav'] },
  png: { name: 'PNG (*.png)', extensions: ['png'] },
  srt: { name: 'SubRip (*.srt)', extensions: ['srt'] },
  vtt: { name: 'WebVTT (*.vtt)', extensions: ['vtt'] },
  myvpack: { name: 'MyVideoEditor Asset Pack (*.myvpack)', extensions: ['myvpack'] },
  pdf: { name: 'PDF (*.pdf)', extensions: ['pdf'] },
};
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'];

// Tests answer the system file dialogs through these (E2E only; normal use never sets them).
const testPick = (name) => {
  const queue = globalThis.window?.[name];
  return Array.isArray(queue) && queue.length ? { value: queue.shift() } : null;
};

/** Open dialog with given filters ([{ name, extensions }]); multiple → array. */
export async function chooseFiles(defaultPath, filters, multiple = true) {
  const picked = testPick('__myvideoeditorOpenPicks');
  if (picked) return [].concat(picked.value ?? []);
  const result = await openDialog({ multiple, directory: false, defaultPath: defaultPath ?? undefined, filters });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export const chooseProjectToOpen = (defaultPath) => chooseFiles(defaultPath, PROJECT_FILTERS(), false);

/** Video, sound and picture files to import. */
export function chooseMediaFiles(defaultPath, kind = 'all') {
  const filters = kind === 'all'
    ? [{ name: `${t('file.media')} (${ALL_MEDIA.map((e) => `*.${e}`).slice(0, 8).join(', ')} …)`, extensions: ALL_MEDIA }, { name: t('file.video'), extensions: MEDIA_EXTENSIONS.video }, { name: t('file.audio'), extensions: MEDIA_EXTENSIONS.audio }, { name: t('file.image'), extensions: MEDIA_EXTENSIONS.image }]
    : [{ name: t(`file.${kind}`), extensions: MEDIA_EXTENSIONS[kind] }];
  return chooseFiles(defaultPath, filters, true);
}

export const chooseCaptionFile = (defaultPath) => chooseFiles(defaultPath, [{ name: 'SubRip / WebVTT (*.srt, *.vtt)', extensions: ['srt', 'vtt'] }], false);

export async function chooseSavePath(defaultPath, types = ['myvideo']) {
  const picked = testPick('__myvideoeditorSavePicks');
  if (picked) return picked.value;
  return (await saveDialog({ defaultPath: defaultPath ?? undefined, filters: types.map((type) => SAVE_TYPES[type]) })) ?? null;
}

export async function chooseImage(defaultPath) {
  const picked = testPick('__myvideoeditorImagePicks');
  if (picked) return picked.value;
  const result = await openDialog({ multiple: false, directory: false, defaultPath: defaultPath ?? undefined, filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }] });
  return Array.isArray(result) ? result[0] ?? null : result ?? null;
}

/** Binary file contents as base64 (small files: a logo). */
export const readBase64File = (path, op) => invoke('read_base64_file', { path, op });

/** Writes bytes to a file without base64 (the bytes travel as the raw request body). */
export function writeBinaryFile(path, bytes) {
  return invoke('write_binary_file', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
}

/**
 * Keeps made media (recordings, music, speech) as a file in the app's media folder; returns its path.
 * `name` is a suggested file name (the extension counts).
 */
export function storeMediaFile(name, bytes) {
  return invoke('store_media', bytes, { headers: { 'x-name': encodeURIComponent(name) } });
}

/** Lets the page read these media files (asset protocol scope); returns which exist. */
export const allowMedia = (paths) => invoke('allow_media', { paths });

/** The URL a media file is served from (desktop). */
/** (On Linux the app serves media itself: src-tauri/src/media_server.rs.) */
export const mediaUrl = (path) => (globalThis.__MYVIDEOEDITOR_MEDIA__ ? globalThis.__MYVIDEOEDITOR_MEDIA__ + encodeURIComponent(path) : convertFileSrc(path));

/** The OS voices for text to speech: [{ id, name, lang }]. */
export const listVoices = () => (isDesktop() ? invoke('list_voices') : Promise.resolve([]));

/** Speech of `text` as a WAV file in the media folder; returns its path. */
export const speak = (text, { voice = '', rate = 0 } = {}) => invoke('speak_to_file', { text, voice, rate });

export const openDocument = (name) => (isDesktop() ? invoke('open_document', { name }) : Promise.resolve(globalThis.open(`./docs/${name}`, '_blank')));
export const openExternal = (target) => (isDesktop() ? invoke('open_external', { target }) : Promise.resolve(globalThis.open(target, '_blank', 'noopener')));

// ───────────────────────── files (web)

export const hasFileSystemAccess = () => typeof globalThis.showOpenFilePicker === 'function';

const WEB_TYPES = [{ description: 'MyVideoEditor', accept: { 'application/json': ['.myvideo', '.myvideot', '.json'], 'application/zip': ['.myvideoz'] } }];
const isPackage = (name) => /\.myvideoz$/i.test(name);

/** Web: lets the user pick a project file; returns [{ name, content, handle, file }] (a package has no text content). */
export async function pickProjectFilesWeb() {
  if (hasFileSystemAccess()) {
    let handles;
    try {
      handles = await globalThis.showOpenFilePicker({ id: 'myvideoeditor', multiple: false, types: WEB_TYPES });
    } catch (error) {
      if (error?.name === 'AbortError') return [];
      throw error;
    }
    return Promise.all(handles.map(async (handle) => {
      const file = await handle.getFile();
      return { name: file.name, content: isPackage(file.name) ? null : await file.text(), handle: isPackage(file.name) ? null : handle, size: file.size, file };
    }));
  }
  const files = await pickWithInput('.myvideo,.myvideot,.myvideoz,.json,application/json', false);
  return Promise.all(files.map(async (file) => ({ name: file.name, content: isPackage(file.name) ? null : await file.text(), handle: null, size: file.size, file })));
}

export function pickWithInput(accept, multiple = false, { folder = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    if (folder) input.webkitdirectory = true;
    input.style.display = 'none';
    input.addEventListener('change', () => { resolve([...(input.files ?? [])]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

/** Web: media files to import (File objects). */
export const pickMediaWeb = (kind = 'all') => pickWithInput(kind === 'all' ? 'video/*,audio/*,image/*' : `${kind}/*`, true);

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
      picked = await globalThis.showSaveFilePicker({ id: 'myvideoeditor', suggestedName: name, types: [{ description: 'MyVideoEditor', accept: { [mime]: [extension] } }] });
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
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return { name, handle: null };
}

async function writeHandle(handle, content) {
  if (handle.requestPermission && (await handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
    await handle.requestPermission({ mode: 'readwrite' });
  }
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

export const storeWebHandle = (key, handle) => idbSet(`handle:${key}`, handle).catch(() => {});
export const loadWebHandle = (key) => idbGet(`handle:${key}`).catch(() => null);
export const forgetWebHandle = (key) => idbDelete(`handle:${key}`).catch(() => {});

// ───────────────────────── media kept in the browser (web build)

/** Keeps a media file (Blob) in IndexedDB under `webId`. */
export const storeWebMedia = (webId, blob) => idbSet(`media:${webId}`, blob);
export const loadWebMedia = (webId) => idbGet(`media:${webId}`).catch(() => null);
export const forgetWebMedia = (webId) => idbDelete(`media:${webId}`).catch(() => {});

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

const FONT_CANDIDATES = ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel',
  'Courier New', 'Georgia', 'Helvetica', 'Helvetica Neue', 'Impact', 'Lucida Console', 'Malgun Gothic', '맑은 고딕', 'Gulim', '굴림', 'Dotum', '돋움', 'Batang', '바탕',
  'Gungsuh', 'Nanum Gothic', '나눔고딕', 'Nanum Myeongjo', 'Noto Sans KR', 'Noto Serif KR', 'Apple SD Gothic Neo', 'AppleGothic', 'AppleMyungjo', 'Menlo', 'Monaco',
  'Palatino Linotype', 'Segoe UI', 'Segoe Print', 'Segoe Script', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Ubuntu', 'DejaVu Sans', 'DejaVu Serif',
  'Liberation Sans', 'Liberation Serif', 'Cantarell', 'Roboto', 'Inter', 'Futura', 'Gill Sans', 'Optima', 'Avenir', 'Baskerville', 'Didot', 'Rockwell', 'Franklin Gothic Medium'];

/**
 * The installed font families. Found by measuring (no font list permission: the desktop webview
 * would ask every time), so it is a list of well-known families that are present.
 */
export async function listFonts() {
  return FONT_CANDIDATES.filter((family) => {
    try { return fontInstalled(family); } catch { return false; }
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

/** The smallest the page may be (logical px); the Rust side holds it against Snap and edge drags. */
export async function setMinimumSize(width, height) {
  if (!isDesktop()) return;
  await invoke('window_min_size', { width, height });
}

export const quitApp = () => (isDesktop() ? invoke('quit_app') : Promise.resolve());

// ───────────────────────── clipboard (text)

export async function clipboardWrite(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

export const clipboardRead = () => navigator.clipboard.readText();
