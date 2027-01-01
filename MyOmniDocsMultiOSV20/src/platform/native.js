// Files, the document core and the window, on the desktop (Tauri commands in src-tauri/src/lib.rs)
// and in a browser (the core as WebAssembly, File System Access API where there is one, a file input
// and a download otherwise). The rest of the app only sees these functions.
import { tauriApi } from './tauriapi.js';
import { wasmCall } from './core.js';
import { hasSheets, unpackCells } from './packedcells.js';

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

// ───────────────────────── the document core (crates/docscore)

/** One request to the Rust core: natively on the desktop, WebAssembly in the browser. */
const call = (method, args) => (desktop ? invoke('core_call', { method, args }) : wasmCall(method, args));
export const core = (method, args = {}) => (hasSheets(method) ? call(method, { ...args, packed: true }).then(unpackCells) : call(method, args));

export function toBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64(); // (the engine's own, many times as fast)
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

/** Formats the open dialog offers (the core reads every one of them). */
export const OPEN_EXTENSIONS = ['odocx', 'mdoc', 'docx', 'docm', 'dotx', 'dotm', 'doc', 'dot', 'rtf', 'odt', 'ott', 'fodt', 'odm', 'pages', 'hwp', 'hwt', 'hml', 'hwpx', 'html', 'htm', 'xhtml', 'mht', 'mhtml', 'md', 'markdown', 'tex', 'ltx', 'bib', 'sty', 'cls', 'txt', 'text', 'csv', 'tsv', 'xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'xls', 'xlt', 'ods', 'ots', 'fods', 'xml', 'dif', 'slk', 'dbf', 'prn', 'pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'ppt', 'pps', 'pot', 'odp', 'otp', 'fodp', 'pdf', 'epub', 'json', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'mdg', 'mdgt', 'vsdx', 'vstx'];
/** Formats a document can be saved in (the first is the default). */
export const SAVE_FORMATS = ['odocx', 'docx', 'doc', 'odt', 'fodt', 'odm', 'hwpx', 'hwp', 'hwt', 'hml', 'rtf', 'html', 'mht', 'md', 'txt', 'epub', 'dotx'];

/**
 * Opens a document: { doc, kind, path, name, web? }.
 * file: { path } on the desktop; { file | handle, path: name } in the browser.
 */
export async function openDocument(file, op = 'open') {
  if (desktop && !file.file && !file.handle) {
    const result = await invoke('open_document_file', { path: file.path, op });
    return { ...result, name: baseName(file.path) };
  }
  const blob = file.file ?? (await file.handle.getFile());
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const name = blob.name ?? file.path;
  const [doc, kind] = await Promise.all([wasmCall('import', { name, data: toBase64(bytes) }), wasmCall('detect', { name, data: toBase64(bytes) })]);
  return { doc, kind, path: name, name, handle: file.handle ?? null, web: true };
}

/** The bytes of `doc` in `format`, from the core. */
export async function exportBytes(doc, format) {
  return fromBase64(await core('export', { doc, format }));
}

const MIME = {
  odocx: 'application/x-myomnidocs', mdoc: 'application/x-myomnidocs', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template', doc: 'application/msword',
  odt: 'application/vnd.oasis.opendocument.text', odm: 'application/vnd.oasis.opendocument.text-master', rtf: 'application/rtf', html: 'text/html', md: 'text/markdown', tex: 'application/x-tex', ltx: 'application/x-tex', bib: 'application/x-bibtex', sty: 'application/x-tex', cls: 'application/x-tex', txt: 'text/plain', epub: 'application/epub+zip', pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ods: 'application/vnd.oasis.opendocument.spreadsheet', csv: 'text/csv', tsv: 'text/tab-separated-values',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow', potx: 'application/vnd.openxmlformats-officedocument.presentationml.template', odp: 'application/vnd.oasis.opendocument.presentation',
  hwpx: 'application/hwp+zip', png: 'image/png',
};

/** A file's bytes as base64: { path } on the desktop, { file | handle } in the browser. */
export async function readBase64(file, op = 'open') {
  if (desktop && !file.file && !file.handle) return invoke('read_base64_file', { path: file.path, op });
  const blob = file.file ?? (await file.handle.getFile());
  return toBase64(new Uint8Array(await blob.arrayBuffer()));
}

/**
 * Writes base64 bytes at `target` ({ path } desktop; { handle?, name } browser), as saveDocument does.
 * Returns { path, name, handle?, downloaded? } or null when a browser picker was cancelled.
 */
export async function writeBase64(target, data, format, op = 'save') {
  if (desktop) {
    await invoke('write_base64_file', { path: target.path, data, op });
    return { path: target.path, name: baseName(target.path) };
  }
  const bytes = fromBase64(data);
  let handle = target.handle ?? null;
  if (!handle && globalThis.showSaveFilePicker) {
    try {
      handle = await globalThis.showSaveFilePicker({ suggestedName: target.name, types: [{ description: format.toUpperCase(), accept: { [MIME[format] ?? 'application/octet-stream']: [`.${format}`] } }] });
    } catch (error) {
      if (error?.name === 'AbortError') return null;
      throw error;
    }
  }
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
    return { path: handle.name, name: handle.name, handle };
  }
  download(target.name, bytes, MIME[format]);
  return { path: target.name, name: target.name, downloaded: true };
}

/**
 * Saves `doc` in `format` at `target` ({ path } desktop; { handle?, name } browser).
 * Returns { path, name, handle?, downloaded? } or null when the user cancelled a browser picker.
 */
export async function saveDocument(doc, format, target, op = 'save') {
  if (desktop) {
    await invoke('save_document_file', { path: target.path, doc, format, op });
    return { path: target.path, name: baseName(target.path) };
  }
  const bytes = await exportBytes(doc, format);
  let handle = target.handle ?? null;
  if (!handle && globalThis.showSaveFilePicker) {
    try {
      handle = await globalThis.showSaveFilePicker({ suggestedName: target.name, types: [{ description: format.toUpperCase(), accept: { [MIME[format] ?? 'application/octet-stream']: [`.${format}`] } }] });
    } catch (error) {
      if (error?.name === 'AbortError') return null;
      throw error;
    }
  }
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
    return { path: handle.name, name: handle.name, handle };
  }
  download(target.name, bytes, MIME[format]);
  return { path: target.name, name: target.name, downloaded: true };
}

/** Saves bytes (PDF, a picture) under a name the user picks (desktop) or as a download. */
export async function saveBytes(bytes, suggested, filterName, ext) {
  if (!desktop) {
    if (globalThis.showSaveFilePicker) {
      let handle;
      try {
        handle = await globalThis.showSaveFilePicker({ suggestedName: suggested, types: [{ description: filterName, accept: { [MIME[ext] ?? 'application/octet-stream']: [`.${ext}`] } }] });
      } catch (error) {
        if (error?.name === 'AbortError') return null;
        throw error;
      }
      const writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return handle.name;
    }
    download(suggested, bytes, MIME[ext]);
    return suggested;
  }
  const path = await chooseSavePath(suggested, [{ name: filterName, extensions: [ext] }]);
  if (!path) return null;
  await invoke('write_base64_file', { path, data: toBase64(bytes), op: 'export' });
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

/** Files chosen in the Open dialog: [{ path }] (desktop) or [{ file, path }] (browser); [] when cancelled. */
export async function chooseFiles(filters, { multiple = true, accept } = {}) {
  if (desktop) {
    const { dialog } = await api();
    const result = await dialog.open({ multiple, directory: false, filters });
    if (!result) return [];
    return (Array.isArray(result) ? result : [result]).map((path) => ({ path }));
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    input.accept = accept ?? filters.flatMap((f) => f.extensions).filter((e) => e !== '*').map((e) => `.${e}`).join(',');
    input.addEventListener('change', () => resolve([...input.files].map((file) => ({ file, path: file.name, web: true }))));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/** The path chosen in a Save dialog (desktop only; null when cancelled). */
/** A folder the user picks (desktop): its path, or null. Tests answer through globalThis.__myomnidocsFolder. */
export async function chooseFolder() {
  if (typeof globalThis.__myomnidocsFolder === 'string') return globalThis.__myomnidocsFolder;
  if (!desktop) return null;
  const { dialog } = await api();
  const result = await dialog.open({ multiple: false, directory: true });
  return typeof result === 'string' ? result : null;
}

export async function chooseSavePath(suggested, filters) {
  if (!desktop) return null;
  const { dialog } = await api();
  const path = await dialog.save({ defaultPath: suggested, filters });
  const ext = filters[0]?.extensions?.[0];
  return path && ext && ext !== '*' && !/\.[^\\/.]+$/.test(path) ? `${path}.${ext}` : path;
}

/** Where a "print to PDF" goes (the print window's file printers). */
export const chooseSavePdf = (suggested, label = 'PDF') => chooseSavePath(suggested, [{ name: label, extensions: ['pdf'] }]);

/** A picture file as a data: URL (insert picture). */
export async function readPictureUrl(file) { return (await readPicture(file)).url; }

/** A picture file: { url: what the page shows, kept: the file itself when that had to be made from it ('' otherwise) }. */
export async function readPicture(file) {
  const url = await pictureBytes(file);
  const name = file.path ?? file.name ?? '';
  if (!MADE.test(extOf(name))) return { url, kept: '' };
  const made = await core('pictureShown', { name: name.split(/[\\/]/).pop(), url }).catch(() => null);
  return made ? { url: made.url, kept: made.kept } : { url, kept: '' };
}

async function pictureBytes(file) {
  if (desktop && !file.file) {
    const data = await invoke('read_base64_file', { path: file.path, op: 'picture' });
    return `data:${pictureMime(file.path)};base64,${data}`;
  }
  const blob = file.file ?? (await file.handle.getFile());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function pictureMime(name) {
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' }[extOf(name)] ?? 'application/octet-stream';
}
/** Picture files: those a page shows, and those the core makes into one it can. */
const MADE = /^(tiff?|wmf|emf|wmz|emz|svgz|pcx|eps)$/;
export const isPicture = (name) => /^(png|jpe?g|gif|bmp|webp|svg|avif)$/.test(extOf(name)) || MADE.test(extOf(name));
export const PICTURE_TYPES = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'tif', 'tiff', 'wmf', 'emf', 'pcx', 'eps'];

export const pathsExist = (paths) => (desktop ? invoke('paths_exist', { paths }) : Promise.resolve(paths.map(() => true)));
export const startupFiles = () => (desktop ? invoke('startup_files') : Promise.resolve([]));
export const appInfo = () => (desktop ? invoke('app_info') : Promise.resolve(null));
export const setBackendLanguage = (language) => (desktop ? invoke('set_language', { language }).catch(() => {}) : Promise.resolve());
/** Desktop: whether a double-clicked file opens in a tab of the running window (own: a window of its own). */
export const setOpenIn = (own) => (desktop ? invoke('set_open_in', { own }).catch(() => {}) : Promise.resolve());
export const openExternal = (target) => (desktop ? invoke('open_external', { target }) : Promise.resolve(globalThis.open(target, '_blank', 'noopener')));
let faces = null;
/**
 * The faces of the computer's fonts: { family, fullName, postscriptName, style, names?, blob() }. On the desktop
 * the host reads them; the browser asks the user once whether the page may.
 */
export function localFaces() {
  if (desktop) {
    faces ??= invoke('system_faces').then((list) => list.map((f) => ({ ...f, blob: async () => new Blob([await invoke('system_font_file', { name: f.postscriptName })]) })), () => { faces = null; return []; });
    return faces;
  }
  return typeof globalThis.queryLocalFonts === 'function' ? globalThis.queryLocalFonts().catch(() => []) : Promise.resolve([]);
}
export const systemFonts = () => (desktop ? invoke('system_fonts').catch(() => []) : Promise.resolve([]));

/** Progress of large file operations (desktop): handler({ op, done, total }). */
export async function onProgress(handler) {
  if (!desktop) return;
  const { event } = await api();
  await event.listen('io-progress', (e) => handler(e.payload));
}

/** Documents handed to the running app by macOS (double-click): handler([path]). */
export async function onOpenFiles(handler) {
  if (!desktop) return;
  const { event } = await api();
  await event.listen('open-files', (e) => handler(e.payload ?? []));
}

// ───────────────────────── the window

export async function windowCommand(command) {
  if (!desktop) return;
  const { win } = await api();
  const w = win.getCurrentWindow();
  if (command === 'minimize') await w.minimize();
  else if (command === 'maximize') await w.toggleMaximize();
  else if (command === 'fullscreen-on' || command === 'fullscreen-off') await w.setFullscreen(command === 'fullscreen-on');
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
/** Resolves false when the window could not take the limit now (maximized): ask again later. */
export const setMinimumSize = (width, height) => (desktop ? invoke('set_min_size', { width, height }).catch(() => true) : Promise.resolve(true));
/** The page zoom of this window (the interface size, uizoom.js). */
export const setWindowZoom = (zoom) => (desktop ? invoke('set_window_zoom', { zoom }).catch(() => {}) : Promise.resolve());
export const setWindowTitle = async (title) => { if (desktop) await (await api()).win.getCurrentWindow().setTitle(title).catch(() => {}); else document.title = title; };
export const showWindow = () => (desktop ? invoke('window_ready').catch(() => {}) : Promise.resolve());
/** A dialog window (ui/winbridge.js) and its helpers. */
export const openDialogWindow = (options) => invoke('open_dialog_window', options);
export const fitDialogWindow = (owner, width, height) => invoke('fit_dialog_window', { owner, width, height });
export const focusWindow = (label) => (desktop ? invoke('focus_window', { label }).catch(() => {}) : Promise.resolve());

/** The user's guide or the tutorial (doc) in a window of its own (a second call brings it to the front). */
export function openGuideWindow(title, doc = 'guide') {
  if (desktop) return invoke('open_guide_window', { title, doc });
  const win = globalThis.open(`${location.pathname}?view=guide${doc === 'tutorial' ? '&doc=tutorial' : ''}`, `myomnidocs-${doc}`, 'width=1040,height=780');
  win?.focus?.();
  return Promise.resolve(Boolean(win));
}
export const quitApp = () => (desktop ? invoke('quit_app') : Promise.resolve(globalThis.close()));

/** handler() → true when the window may close (asked before every close of the main window). */
export async function onCloseRequested(handler) {
  if (desktop) {
    const w = (await api()).win.getCurrentWindow();
    await w.onCloseRequested(async (event) => {
      event.preventDefault();
      if (await handler()) invoke('quit_app');
    });
  } else {
    globalThis.addEventListener('beforeunload', (event) => {
      if (handler.hasUnsaved?.()) { event.preventDefault(); event.returnValue = ''; }
    });
  }
}

/** Files dropped on the window from the file manager: handler([{ path } | { file, path }], at). */
export async function onFileDrop(handler, hover) {
  if (desktop) {
    const { webview } = await api();
    await webview.getCurrentWebview().onDragDropEvent((event) => {
      const type = event.payload.type;
      if (type === 'enter' || type === 'over') hover(true);
      else if (type === 'leave') hover(false);
      else if (type === 'drop') {
        hover(false);
        // Physical pixels → CSS pixels, so the page can tell where in the editor the files fell.
        const p = event.payload.position;
        const at = p ? { x: p.x / devicePixelRatio, y: p.y / devicePixelRatio } : null;
        handler((event.payload.paths ?? []).map((path) => ({ path })), at);
      }
    });
    return;
  }
  const has = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
  globalThis.addEventListener('dragover', (event) => { if (has(event)) { event.preventDefault(); hover(true); } });
  globalThis.addEventListener('dragleave', (event) => { if (!event.relatedTarget) hover(false); });
  globalThis.addEventListener('drop', (event) => {
    if (!has(event)) return;
    event.preventDefault();
    hover(false);
    handler([...event.dataTransfer.files].map((file) => ({ file, path: file.name, web: true })), { x: event.clientX, y: event.clientY });
  });
}

const clipboardWatchers = new Set();
/** fn(text, html) hears what the app's own commands put on the clipboard (the clipboard history). */
export const onClipboardWrite = (fn) => { clipboardWatchers.add(fn); };

export async function clipboardWrite(text, html) {
  for (const fn of clipboardWatchers) fn(text, html);
  if (html && globalThis.ClipboardItem && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return;
    } catch { /* fall back to plain text */ }
  }
  if (desktop) await invoke('clipboard_write', { text });
  else await navigator.clipboard.writeText(text);
}

/** Desktop: everything on the OS clipboard — { text, html, image: { width, height, rgba } | null }. */
export const clipboardReadAll = () => invoke('clipboard_read_all');
/** Desktop: a picture (RGBA pixels in base64) onto the OS clipboard. */
export const clipboardWriteImage = (width, height, rgba) => invoke('clipboard_write_image', { width, height, rgba });

// ───────────────────────── menus as a window of their own (ui/menu.js, menuwindow.js)

/** Windows desktop: menus open in a transparent window over the screen, so they can reach past the app's window. */
export const menuWindows = desktop && /Windows/i.test(globalThis.navigator?.userAgent ?? '') && !globalThis.window?.__MYOMNIDOCS_VIEW__?.startsWith?.('menu');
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
