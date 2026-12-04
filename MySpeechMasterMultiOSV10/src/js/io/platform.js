// One API over the desktop (Tauri commands, Architecture.md §4) and the web build
// (wasm core, IndexedDB, downloads, BroadcastChannel, fetch).
import { loadCore } from './coreWasm.js';
import { t } from '../core/i18n.js';

const T = typeof window !== 'undefined' ? window.__TAURI__ : null;
export const isDesktop = !!(T && T.core && typeof T.core.invoke === 'function');
export const platformName = (() => {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
  if (/Linux/i.test(ua)) return 'linux';
  return 'web';
})();

export function invoke(cmd, args) { return T.core.invoke(cmd, args); }
// Plugin APIs through their commands (the plugins' global JS is not injected with withGlobalTauri)
export const nativeDialog = {
  open: (options) => (T.dialog ? T.dialog.open(options) : T.core.invoke('plugin:dialog|open', { options })),
  save: (options) => (T.dialog ? T.dialog.save(options) : T.core.invoke('plugin:dialog|save', { options })),
};
const enc = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))]));
export async function invokeRaw(cmd, bytes, headers) {
  const r = await T.core.invoke(cmd, bytes, { headers: enc(headers) });
  return r;
}
const toU8 = (r) => (r instanceof Uint8Array ? r : r instanceof ArrayBuffer ? new Uint8Array(r) : Array.isArray(r) ? new Uint8Array(r) : new Uint8Array(r || []));

// ── core (wasm in the page; the desktop converts natively in Rust) ──
let _core = null;
export async function core() {
  if (!_core) _core = await loadCore(new URL('../../wasm/myspeech_core.wasm', import.meta.url).href);
  return _core;
}

// ── files ──
// package pptx: every presentation format the core opens (by content)
// The first entry is what the dialog shows at first: every format; then each family on its own
// (97-2003 .ppt included, named so it can be found) and all files.
const PRES_EXTS = ['pptx', 'ppt', 'ppsx', 'pps', 'potx', 'pot', 'pptm', 'ppsm', 'potm', 'odp', 'otp', 'spch', 'myspeech'];
const presFilters = () => [
  { name: t('flt.allPres'), extensions: PRES_EXTS },
  { name: t('flt.pptx'), extensions: ['pptx', 'ppsx', 'potx', 'pptm', 'ppsm', 'potm'] },
  { name: t('flt.ppt'), extensions: ['ppt', 'pps', 'pot'] },
  { name: t('flt.odp'), extensions: ['odp', 'otp'] },
  { name: t('flt.spch'), extensions: ['spch', 'myspeech'] },
  { name: t('flt.all'), extensions: ['*'] },
];
/** Save As (desktop): every format the document can be saved in; `first` (a format id) leads the list. */
export function saveAsFilters(first = 'myspeech') {
  const all = [
    { id: 'myspeech', name: t('flt.spch'), extensions: ['spch'] },
    { id: 'pptx', name: 'PPTX', extensions: ['pptx'] },
    { id: 'ppt', name: t('flt.ppt'), extensions: ['ppt'] },
    { id: 'odp', name: t('flt.odp'), extensions: ['odp'] },
    { id: 'ppsx', name: 'PPSX', extensions: ['ppsx'] },
    { id: 'potx', name: 'POTX', extensions: ['potx'] },
    { id: 'pptm', name: 'PPTM', extensions: ['pptm'] },
  ];
  const lead = all.find((f) => f.id === first) || all[0];
  return [lead, ...all.filter((f) => f !== lead)].map(({ name, extensions }) => ({ name, extensions }));
}
export const FILTERS = {
  get presentation() { return presFilters(); },
  myspeech: [{ name: 'MySpeechMaster', extensions: ['spch'] }],   // the native format (key kept; files are .spch)
  get pptx() { return [{ name: t('flt.pptxPpt'), extensions: ['pptx', 'ppt', 'ppsx', 'pps', 'potx', 'pot'] }, { name: t('flt.all'), extensions: ['*'] }]; },
  pptxSave: [{ name: 'PPTX', extensions: ['pptx'] }],
  ppsx: [{ name: 'PPSX Slide Show', extensions: ['ppsx'] }],
  potx: [{ name: 'POTX Template', extensions: ['potx'] }],
  odp: [{ name: 'OpenDocument Presentation', extensions: ['odp'] }],
  pptm: [{ name: 'PPTM Macro-Enabled', extensions: ['pptm'] }],   // package macros
  ppsm: [{ name: 'PPSM Macro-Enabled Show', extensions: ['ppsm'] }],
  potm: [{ name: 'POTM Macro-Enabled Template', extensions: ['potm'] }],
  // package dnd: every picture format src/js/dnd/imageImport.js reads (detect.js IMAGE_EXTS)
  image: [{ name: 'Images', extensions: ['png', 'apng', 'jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp', 'gif', 'webp', 'avif', 'bmp', 'dib', 'ico', 'cur', 'svg', 'svgz', 'tif', 'tiff', 'heic', 'heif', 'hif', 'jxl', 'tga', 'icb', 'vda', 'vst', 'psd', 'psb', 'emf', 'emz', 'wmf', 'wmz', 'dds', 'dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'rw2', 'raf', 'pef', 'srw', 'x3f', 'erf', 'kdc', 'mrw', '3fr', 'iiq', 'rwl', 'pcx', 'pnm', 'pbm', 'pgm', 'ppm', 'pam'] }],
  video: [{ name: 'Video', extensions: ['mp4', 'webm', 'm4v', 'mov'] }],
  audio: [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac'] }],
  text: [{ name: 'Text', extensions: ['txt', 'md'] }],
  pdf: [{ name: 'PDF', extensions: ['pdf'] }],
  html: [{ name: 'HTML', extensions: ['html'] }],
  webm: [{ name: 'WebM', extensions: ['webm'] }],
  png: [{ name: 'PNG', extensions: ['png'] }],
  jpg: [{ name: 'JPEG', extensions: ['jpg'] }],
  zip: [{ name: 'ZIP', extensions: ['zip'] }],
};
const acceptOf = (filters) => [...new Set((filters || []).flatMap((f) => f.extensions.filter((e) => e !== '*').map((e) => `.${e}`)))].join(',');

/** Ask for files; returns [{ name, path|null, bytes }] (empty when cancelled). */
export async function pickFiles({ filters, multiple = false } = {}) {
  if (isDesktop) {
    const sel = await nativeDialog.open({ multiple, filters });
    if (!sel) return [];
    const paths = (Array.isArray(sel) ? sel : [sel]).map((p) => (typeof p === 'string' ? p : p.path));
    const out = [];
    for (const p of paths) out.push({ name: p.split(/[\\/]/).pop(), path: p, bytes: await readFile(p) });
    return out;
  }
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.multiple = multiple;
    inp.accept = acceptOf(filters);
    inp.onchange = async () => {
      const files = [...(inp.files || [])];
      resolve(await Promise.all(files.map(async (f) => ({ name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) }))));
    };
    inp.addEventListener('cancel', () => resolve([]));
    inp.click();
  });
}

/** Desktop: path from the save dialog; web: { download: name }. null when cancelled. */
export async function pickSavePath(defaultName, filters) {
  if (isDesktop) return (await nativeDialog.save({ defaultPath: defaultName, filters })) || null;
  return { download: defaultName };
}
export async function pickFolder() {
  if (!isDesktop) return null;
  return (await nativeDialog.open({ directory: true })) || null;
}

export async function readFile(path) { return toU8(await invoke('file_read', { path })); }
/** target: a desktop path or { download: name } (web). */
export async function writeFile(target, bytes, mime = 'application/octet-stream') {
  if (isDesktop && typeof target === 'string') { await invokeRaw('file_write', bytes, { path: target }); return target; }
  const name = typeof target === 'string' ? target.split(/[\\/]/).pop() : target.download;
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return name;
}
export const joinPath = (dir, name) => `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}${name}`;

// documents: bundle in, bundle out
// package pptx: any format by content (.myspeech .pptx .ppsx .potx .odp .ppt, protected PPTX
// files with `password`); errors E_PASSWORD_REQUIRED / E_PASSWORD_WRONG ask for one.
export async function openDocumentPath(path, password = '') { return toU8(await invoke('doc_open', { path, password: password || null })); }
export async function openDocumentBytes(bytes, name = '', password = '') {
  const c = await core();
  return c.open(bytes, { password });
}
const SAVE_MIME = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
  odp: 'application/vnd.oasis.opendocument.presentation',
  pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', ppsm: 'application/vnd.ms-powerpoint.slideshow.macroEnabled.12', potm: 'application/vnd.ms-powerpoint.template.macroEnabled.12',   // package macros
  myspeech: 'application/x-myspeech',
};
/** format: myspeech | pptx | ppsx | potx | odp; `password` encrypts the PPTX formats. */
export async function saveDocument(target, format, bundle, password = '') {
  if (isDesktop && typeof target === 'string') { await invokeRaw('doc_save', bundle, { path: target, format, ...(password ? { password } : {}) }); return target; }
  const bytes = await packBundle(bundle, format, password);
  return writeFile(target, bytes, password ? 'application/octet-stream' : (SAVE_MIME[format] || 'application/octet-stream'));
}
/** File bytes from a bundle (for the DB, exports): myspeech | pptx | ppsx | potx | odp. */
export async function packBundle(bundle, format = 'myspeech', password = '') {
  const c = await core();
  if (format === 'myspeech') return c.pack(bundle);
  if (format === 'pptx' && !password) return c.exportPptx(bundle);
  return c.exportAs(bundle, { format, password });
}
export async function unpackBytes(bytes) { return (await core()).unpack(bytes); }

// ── IndexedDB (web recovery + library) ──
let _idb = null;
function idb() {
  if (_idb) return _idb;
  _idb = new Promise((resolve, reject) => {
    const req = indexedDB.open('myspeechmaster', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('recovery')) db.createObjectStore('recovery', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('library')) db.createObjectStore('library', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _idb;
}
export async function idbAll(store) {
  const db = await idb();
  return new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); });
}
export async function idbGet(store, id) {
  const db = await idb();
  return new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); });
}
export async function idbPut(store, value) {
  const db = await idb();
  return new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
export async function idbDelete(store, id) {
  const db = await idb();
  return new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(id); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}

// ── recovery (autosave) ──
export async function recoverySave(id, title, bundle) {
  if (isDesktop) return invokeRaw('recovery_save', bundle, { id, title });
  const all = await idbAll('recovery');
  await idbPut('recovery', { id, title, time: Date.now(), size: bundle.length, bundle });
  const old = all.filter((r) => r.id !== id).sort((a, b) => b.time - a.time).slice(19);
  for (const r of old) await idbDelete('recovery', r.id);
}
export async function recoveryList() {
  if (isDesktop) return invoke('recovery_list');
  return (await idbAll('recovery')).map(({ bundle, ...r }) => r).sort((a, b) => b.time - a.time);
}
export async function recoveryLoad(id) {
  if (isDesktop) return toU8(await invoke('recovery_load', { id }));
  return (await idbGet('recovery', id))?.bundle || null;
}
export async function recoveryDelete(id) {
  if (isDesktop) return invoke('recovery_delete', { id });
  return idbDelete('recovery', id);
}

// ── fonts / monitors / app ──
const WEB_FONTS = ['Arial', 'Arial Black', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Helvetica', 'Impact', 'Malgun Gothic', 'Batang', 'Gulim', 'Dotum', 'Gungsuh',
  'Noto Sans KR', 'Noto Serif KR', 'Nanum Gothic', 'Nanum Myeongjo', 'Apple SD Gothic Neo', 'Segoe UI', 'Segoe Print', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'sans-serif', 'serif', 'monospace'];
let _fonts = null;
export async function listFonts() {
  if (_fonts) return _fonts;
  try { _fonts = isDesktop ? await invoke('list_fonts') : WEB_FONTS; } catch { _fonts = WEB_FONTS; }
  if (!_fonts?.length) _fonts = WEB_FONTS;
  return _fonts;
}
export async function listMonitors() {
  if (isDesktop) { try { return await invoke('list_monitors'); } catch { /* */ } }
  return [{ index: 0, name: 'Screen', x: 0, y: 0, w: screen.width, h: screen.height, scale: devicePixelRatio, primary: true }];
}
export async function appInfo() {
  if (isDesktop) { try { return await invoke('app_info'); } catch { /* */ } }
  return { name: 'MySpeechMaster', version: '1.0.1', os: platformName, arch: navigator.userAgentData?.platform || '', tauri: '', web: true };
}
export function setBackendLanguage(lang) { if (isDesktop) invoke('set_language', { lang }).catch(() => {}); }
export async function launchFile() { if (!isDesktop) return null; try { return await invoke('launch_file'); } catch { return null; } }
/** Every file given on the command line ("Open with" several files): one tab each (package tabs). */
export async function launchFiles() {
  if (!isDesktop) return [];
  try { return (await invoke('launch_files')) || []; } catch { const one = await launchFile(); return one ? [one] : []; }
}

// ── windows ──
export function currentWindow() { return isDesktop ? T.window.getCurrentWindow() : null; }
export async function windowControl(action) {
  const w = currentWindow();
  if (!w) return;
  if (action === 'min') return w.minimize();
  if (action === 'max') return w.toggleMaximize();
  if (action === 'close') return w.close();
}

// ── events between windows (main ⇄ audience ⇄ presenter) ──
let _bc = null;
export async function emitEvent(name, payload) {
  if (isDesktop) return T.event.emit(name, payload);
  if (!_bc) _bc = new BroadcastChannel('myspeech-show');
  _bc.postMessage({ name, payload });
}
export async function listenEvent(name, fn) {
  if (isDesktop) return T.event.listen(name, (e) => fn(e.payload));
  const ch = new BroadcastChannel('myspeech-show');
  const h = (e) => { if (e.data?.name === name) fn(e.data.payload); };
  ch.addEventListener('message', h);
  return () => { ch.removeEventListener('message', h); ch.close(); };
}

// ── AI HTTP: desktop through ai_http (no CORS), web with fetch. onLine gets each line. ──
let _aiSeq = 1;
export function aiHttp({ url, method = 'POST', headers = [], body = null, onLine, signal }) {
  if (isDesktop) {
    const id = _aiSeq++;
    const ch = new T.core.Channel();
    ch.onmessage = (line) => onLine?.(line);
    if (signal) signal.addEventListener('abort', () => invoke('ai_cancel', { id }).catch(() => {}));
    return invoke('ai_http', { id, url, method, headers, body, onLine: ch });
  }
  return (async () => {
    const res = await fetch(url, { method, headers: Object.fromEntries(headers), body, signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine?.(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); }
    }
    if (buf) onLine?.(buf);
    return res.status;
  })();
}

export async function openExternal(url) {
  if (isDesktop) { try { return await T.core.invoke('plugin:opener|open_url', { url }); } catch { /* */ } }
  window.open(url, '_blank', 'noopener');
}
