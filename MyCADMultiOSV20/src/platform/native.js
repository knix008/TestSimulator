// Platform boundary. The desktop app (Tauri) calls the Rust backend; the web
// build uses browser APIs (File System Access when available, downloads
// otherwise, IndexedDB for large data). Everything platform-specific is here.
import { convertFileSrc, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { emitTo as tauriEmitTo, listen as tauriListen } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { t } from '../i18n.js';
import { idbDelete, idbGet, idbSet } from './idb.js';

export const isDesktop = () => Boolean(globalThis.window?.__TAURI_INTERNALS__);

export function invoke(command, args) {
  if (!isDesktop()) return Promise.reject(new Error(t('web.desktopOnly')));
  return tauriInvoke(command, args);
}

/** The tutorial page installed with the app (doc/<name>), as a filesystem path. */
export const tutorialDocument = (name) => invoke('tutorial_document', { name });
/** A file path as a URL this window can show, pictures included. */
export const assetUrl = (filePath) => convertFileSrc(filePath);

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
    name: 'MyCAD', version: BUILD.version, commit: BUILD.commit, buildDate: BUILD.date, target: 'web (browser)',
    profile: import.meta.env?.MODE ?? 'production', tauri: '-', rustc: '-', os: navigator.userAgentData?.platform ?? navigator.platform ?? 'web',
    arch: '-', web: true, uiBuild: BUILD,
  };
}

export const setBackendLanguage = (language) => (isDesktop() ? invoke('set_language', { language }).catch(() => {}) : Promise.resolve());
/** Whether the welcome popup may open at start (off in test runs: MYCAD_NO_WELCOME, web ?nowelcome). */
export const welcomeAllowed = () => (isDesktop() ? invoke('welcome_allowed').catch(() => true) : Promise.resolve(!new URLSearchParams(location.search).has('nowelcome')));
export const startupFiles = () => (isDesktop() ? invoke('startup_files') : Promise.resolve([]));

// ───────────────────────── events between windows

export async function listen(event, handler) {
  if (!isDesktop()) return () => {};
  return tauriListen(event, (message) => handler(message.payload));
}

export const emitTo = (target, event, payload) => (isDesktop() ? tauriEmitTo(target, event, payload) : Promise.resolve());

// ───────────────────────── files (desktop)

export const readTextFile = (path, op) => invoke('read_text_file', { path, op });
/** Any file as bytes (3D models, FreeCAD documents). */
export async function readBinaryFile(path, op) {
  const base64 = await invoke('read_base64_file', { path, op });
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

import { DRAWING_EXTENSIONS } from '../domain/import2d.js';

/** 3D formats MyCAD reads (FreeCAD's exchange formats). */
export const MODEL_EXTENSIONS = ['fcstd', 'ifc', 'step', 'stp', 'brep', 'brp', 'scad', 'csg', 'xyz', 'asc', 'pts', 'pcd', 'stl', 'obj', 'ply', 'off', 'amf', '3mf', 'wrl', 'vrml', 'dae'];
export const writeTextFile = (path, content, op) => writeChosen(path, () => invoke('write_text_file', { path, content, op }));
export const writeBase64File = (path, data, op) => writeChosen(path, () => invoke('write_base64_file', { path, data, op }));
export const pathsExist = (paths) => (isDesktop() ? invoke('paths_exist', { paths }) : Promise.resolve(paths.map(() => true)));

const OPEN_FILTERS = () => [
  { name: `${t('file.allDrawings')} (*.mcad, *.dxf, *.svg, *.igs, *.plt, *.gbr, *.FCStd, *.ifc, *.step, *.stl…)`, extensions: ['mcad', 'json', ...DRAWING_EXTENSIONS, ...MODEL_EXTENSIONS, 'FCStd'] },
  { name: 'MyCAD (*.mcad)', extensions: ['mcad'] },
  { name: 'DXF (*.dxf)', extensions: ['dxf'] },
  { name: `${t('file.models3d')} (*.FCStd, *.ifc, *.step, *.stl, *.obj, *.ply, *.off, *.amf, *.3mf, *.wrl, *.dae, *.brep, *.scad, *.xyz, *.pcd)`, extensions: [...MODEL_EXTENSIONS, 'FCStd'] },
  { name: `${t('file.drawings2d')} (*.dxf, *.svg, *.igs, *.plt, *.gbr, *.drl…)`, extensions: DRAWING_EXTENSIONS },
];
const EXPORT_FILTERS = {
  dxf: [{ name: 'DXF R12 (*.dxf)', extensions: ['dxf'] }],
  dxf2000: [{ name: 'DXF 2000 (*.dxf)', extensions: ['dxf'] }],
  plt: [{ name: 'HP-GL/2 (*.plt)', extensions: ['plt', 'hpgl'] }],
  igs: [{ name: 'IGES 5.3 (*.igs)', extensions: ['igs', 'iges'] }],
  svg: [{ name: 'SVG (*.svg)', extensions: ['svg'] }],
  png: [{ name: 'PNG (*.png)', extensions: ['png'] }],
  stl: [{ name: 'STL — 3D printing (*.stl)', extensions: ['stl'] }],
  obj: [{ name: 'Wavefront OBJ (*.obj)', extensions: ['obj'] }],
  ply: [{ name: 'Stanford PLY (*.ply)', extensions: ['ply'] }],
  off: [{ name: 'Object File Format (*.off)', extensions: ['off'] }],
  amf: [{ name: 'Additive Manufacturing (*.amf)', extensions: ['amf'] }],
  '3mf': [{ name: '3D Manufacturing (*.3mf)', extensions: ['3mf'] }],
  wrl: [{ name: 'VRML 2.0 (*.wrl)', extensions: ['wrl', 'vrml'] }],
  dae: [{ name: 'COLLADA (*.dae)', extensions: ['dae'] }],
  brep: [{ name: 'OpenCASCADE BREP (*.brep)', extensions: ['brep', 'brp'] }],
  scad: [{ name: 'OpenSCAD (*.scad, *.csg)', extensions: ['scad', 'csg'] }],
  xyz: [{ name: 'Point cloud (*.xyz)', extensions: ['xyz', 'asc'] }],
  nc: [{ name: 'G-code (*.nc, *.gcode, *.ngc, *.tap)', extensions: ['nc', 'gcode', 'ngc', 'tap'] }],
  csv: [{ name: 'CSV (*.csv)', extensions: ['csv'] }],
  krl: [{ name: 'KUKA KRL (*.src)', extensions: ['src'] }],
  step: [{ name: 'STEP AP214 (*.step)', extensions: ['step', 'stp'] }],
  fcstd: [{ name: 'FreeCAD (*.FCStd)', extensions: ['FCStd'] }],
  ifc: [{ name: 'IFC 4 — BIM (*.ifc)', extensions: ['ifc'] }],
  inp: [{ name: 'CalculiX / Abaqus (*.inp)', extensions: ['inp'] }],
  pdf: [{ name: 'PDF (*.pdf)', extensions: ['pdf'] }],
  json: [{ name: 'JSON (*.json)', extensions: ['json'] }],
  asmt: [{ name: 'Ondsel ASMT (*.asmt)', extensions: ['asmt'] }],
  fctb: [{ name: 'FreeCAD tool bit (*.fctb)', extensions: ['fctb'] }],
  bdf: [{ name: 'Nastran / MYSTRAN (*.bdf)', extensions: ['bdf'] }],
  zip: [{ name: 'ZIP (*.zip)', extensions: ['zip'] }],
};
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'];

export async function chooseDrawingToOpen(defaultPath, { dxf = false, models = false } = {}) {
  const filters = dxf ? [OPEN_FILTERS()[4], OPEN_FILTERS()[2]] : models ? [OPEN_FILTERS()[3]] : OPEN_FILTERS();
  const result = await openDialog({ multiple: true, directory: false, defaultPath: defaultPath ?? undefined, filters });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export async function chooseDrawingToSave(defaultPath) {
  return chooseSavePath(defaultPath, [OPEN_FILTERS()[1]], { drawing: true });
}

export async function chooseExportPath(defaultPath, kind) {
  return chooseSavePath(defaultPath, EXPORT_FILTERS[kind]);
}

// ───────────────────────── save options
//
// On Windows the Save dialog shows MyCAD's options in the area under "Save as
// type" (Windows keeps it for file properties MyCAD does not use): back up the
// file being replaced as .bak, write the drawing compact, show the file in its
// folder afterwards. The choice is remembered (settings.saveOptions) and applies
// to the write of the path that was chosen.

export const SAVE_OPTIONS = { backup: false, compact: false, reveal: false };
let saveOptions = { ...SAVE_OPTIONS };
let pendingSave = null;
let onSaveOptions = null;
const isWindows = () => /Windows/i.test(globalThis.navigator?.userAgent ?? '');
const samePath = (a, b) => String(a).replace(/\//g, '\\').toLowerCase() === String(b).replace(/\//g, '\\').toLowerCase();

/** The remembered choice (from the settings) and who stores a new one. */
export function setSaveOptions(options, store = onSaveOptions) {
  saveOptions = { ...SAVE_OPTIONS, ...(options ?? {}) };
  onSaveOptions = store;
}
export const currentSaveOptions = () => ({ ...saveOptions });

/** The options chosen in the dialog for this path (null when it was not chosen in a dialog just now). */
export const saveChoiceFor = (path) => (pendingSave && samePath(pendingSave.path, path) ? { ...pendingSave.values } : null);

async function chooseSavePath(defaultPath, filters, { drawing = false } = {}) {
  if (!isWindows()) {
    const path = (await saveDialog({ defaultPath: defaultPath ?? undefined, filters })) ?? null;
    pendingSave = path ? { path, values: { ...saveOptions, reveal: false } } : null;
    return path;
  }
  const controls = [
    { type: 'check', id: 'backup', label: t('saveOpt.backup'), checked: saveOptions.backup },
    ...(drawing ? [{ type: 'check', id: 'compact', label: t('saveOpt.compact'), checked: saveOptions.compact }] : []),
    { type: 'check', id: 'reveal', label: t('saveOpt.reveal'), checked: saveOptions.reveal },
  ];
  const choice = await invoke('save_dialog', { title: null, defaultPath: defaultPath ?? null, filters, group: t('saveOpt.group'), controls });
  if (!choice) { pendingSave = null; return null; }
  saveOptions = { ...saveOptions, ...choice.values };
  pendingSave = { path: choice.path, values: { ...saveOptions } };
  onSaveOptions?.({ ...saveOptions });
  return choice.path;
}

/** Writes a file chosen in the Save dialog with its options: the old file kept as .bak first, its folder shown after. */
async function writeChosen(path, write) {
  const choice = saveChoiceFor(path);
  if (choice) pendingSave = null;
  if (choice?.backup) await invoke('backup_file', { path });
  const result = await write();
  if (choice?.reveal) await invoke('reveal_file', { path }).catch(() => {});
  return result;
}

/** Ctrl+S on a drawing that already has a file: no dialog, the remembered "back up" option still applies. */
export const backupFile = (path) => invoke('backup_file', { path });

/** A text file to read (Spreadsheet_Import: CSV). */
export async function chooseTextFile(defaultPath, extensions) {
  const result = await openDialog({ multiple: false, directory: false, defaultPath: defaultPath ?? undefined, filters: [{ name: extensions.map((e) => e.toUpperCase()).join(', '), extensions }] });
  return Array.isArray(result) ? result[0] ?? null : result ?? null;
}

export async function chooseImage(defaultPath) {
  const result = await openDialog({ multiple: false, directory: false, defaultPath: defaultPath ?? undefined, filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }] });
  return Array.isArray(result) ? result[0] ?? null : result ?? null;
}

// ───────────────────────── files (web)

export const hasFileSystemAccess = () => typeof globalThis.showOpenFilePicker === 'function';

const WEB_MODEL_ACCEPT = { 'application/octet-stream': ['.fcstd', '.ifc', '.step', '.stp', '.stl', '.obj', '.ply', '.off', '.amf', '.3mf', '.wrl', '.vrml', '.dae', '.brep', '.brp', '.scad', '.csg', '.xyz', '.asc', '.pts', '.pcd'] };
const WEB_CAD_ACCEPT = { 'application/x-cad-drawing': DRAWING_EXTENSIONS.map((ext) => `.${ext}`) };
const WEB_TYPES = [{ description: 'MyCAD', accept: { 'application/json': ['.mcad', '.json'], ...WEB_CAD_ACCEPT, ...WEB_MODEL_ACCEPT } }];
const WEB_MODEL_TYPES = [{ description: '3D', accept: WEB_MODEL_ACCEPT }];
const isModelName = (name) => MODEL_EXTENSIONS.includes(String(name).toLowerCase().split('.').pop());
const isCadName = (name) => DRAWING_EXTENSIONS.includes(String(name).toLowerCase().split('.').pop());
/** A picked web file: text for .mcad drawings, bytes for 2D CAD files and 3D models. */
const readWebFile = async (file, handle) => ({ name: file.name, handle, size: file.size, ...(isModelName(file.name) || isCadName(file.name) ? { bytes: new Uint8Array(await file.arrayBuffer()) } : { text: await file.text() }) });
const WEB_DXF_TYPES = [{ description: '2D CAD', accept: WEB_CAD_ACCEPT }];
const WEB_SAVE_TYPES = [{ description: 'MyCAD', accept: { 'application/json': ['.mcad'] } }];

/** Web: lets the user pick drawing files; returns [{ name, text, handle, size }]. */
export async function pickDrawingFilesWeb({ dxf = false, models = false } = {}) {
  if (hasFileSystemAccess()) {
    let handles;
    try {
      handles = await globalThis.showOpenFilePicker({ id: 'mycad-drawings', multiple: true, types: dxf ? WEB_DXF_TYPES : models ? WEB_MODEL_TYPES : WEB_TYPES });
    } catch (error) {
      if (error?.name === 'AbortError') return [];
      throw error;
    }
    return Promise.all(handles.map(async (handle) => readWebFile(await handle.getFile(), handle)));
  }
  const models3d = '.fcstd,.ifc,.step,.stp,.brep,.brp,.scad,.csg,.xyz,.asc,.pts,.pcd,.stl,.obj,.ply,.off,.amf,.3mf,.wrl,.vrml,.dae';
  const cad = DRAWING_EXTENSIONS.map((ext) => `.${ext}`).join(',');
  const files = await pickWithInput(dxf ? cad : models ? models3d : `.mcad,.json,${cad},${models3d}`, true);
  return Promise.all(files.map((file) => readWebFile(file, null)));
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
export async function saveTextWeb(text, { name, handle, saveAs }) {
  if (handle && !saveAs && typeof handle.createWritable === 'function') {
    await writeHandle(handle, text);
    return { name: handle.name, handle };
  }
  if (typeof globalThis.showSaveFilePicker === 'function') {
    let picked;
    try {
      picked = await globalThis.showSaveFilePicker({ id: 'mycad-drawings', suggestedName: name, types: WEB_SAVE_TYPES });
    } catch (error) {
      if (error?.name === 'AbortError') return null;
      throw error;
    }
    await writeHandle(picked, text);
    return { name: picked.name, handle: picked };
  }
  downloadText(text, name, 'application/json');
  return { name, handle: null };
}

/** Web: offers a file to the user as a download. */
export function downloadText(text, name, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  downloadDataUrl(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Web: offers binary data (STL) as a download. */
export function downloadBytes(bytes, name, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  downloadDataUrl(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function downloadDataUrl(url, name) {
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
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
  'Courier New', 'Georgia', 'Helvetica', 'Helvetica Neue', 'Impact', 'ISOCPEUR', 'Lucida Console', 'Malgun Gothic', '맑은 고딕', 'Gulim', '굴림', 'Dotum', '돋움', 'Batang', '바탕',
  'Gungsuh', 'Nanum Gothic', '나눔고딕', 'Noto Sans KR', 'Noto Serif KR', 'Apple SD Gothic Neo', 'AppleGothic', 'Menlo', 'Monaco', 'Palatino Linotype', 'Segoe UI',
  'Segoe Print', 'Segoe Script', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Ubuntu', 'DejaVu Sans', 'Liberation Sans', 'Cantarell', 'Roboto', 'Inter'];

/** CalculiX (ccx): where it is (desktop only), and a run of an input deck → the .dat text. */
export async function ccxLocate(hint = '') {
  return isDesktop() ? invoke('ccx_locate', { hint }) : null;
}

export async function ccxRun(ccx, inp) {
  return invoke('ccx_run', { ccx, inp });
}

// ── packages MyCAD downloads itself (Settings › Packages; src-tauri/src/packages.rs)

/** { dir, auto, pyodide, busy, calculix: { available, installed, version, bytes, download, path }, python: [{ file, bytes }] }; null on the web. */
export async function packagesStatus() {
  return isDesktop() ? invoke('packages_status') : null;
}
/** id "calculix", or "python" with a wheel's file and SHA-256. Progress: the "packages-progress" event ({ id, phase, done, total }). */
export const packageInstall = (id, file = null, sha256 = null) => invoke('package_install', { id, file, sha256 });
/** "calculix", "python" (every wheel) or one wheel's file name. */
export const packageRemove = (id) => invoke('package_remove', { id });
export const openPackagesFolder = () => invoke('open_packages_folder');
/** Where the page's Python finds the installed wheels (the app's own "mycadpkg" address). */
export const packageBaseUrl = () => (isWindows() ? 'http://mycadpkg.localhost/python/' : 'mycadpkg://localhost/python/');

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
  // The window has no OS frame, yet Windows applies the minimum to the outer rectangle,
  // which still holds the invisible resize borders: add them so the page itself gets `width`
  // (tao 0.37 sets ptMinTrackSize without them; tao 0.38 adds them itself — drop this then).
  const [outer, inner, scale] = await Promise.all([appWindow.outerSize(), appWindow.innerSize(), appWindow.scaleFactor()]);
  const extraWidth = Math.max(0, (outer.width - inner.width) / scale);
  const extraHeight = Math.max(0, (outer.height - inner.height) / scale);
  await appWindow.setMinSize(new LogicalSize(width + extraWidth, height + extraHeight));
  // An already narrower window grows to the new minimum at once.
  if (window.innerWidth < width - 1) await appWindow.setSize(new LogicalSize(width, Math.max(height, window.innerHeight)));
}

export const printWindow = () => (isDesktop() ? invoke('print_window') : Promise.resolve(window.print()));
/** The computer's printers: { printers, defaultPrinter }; none in the browser and outside Windows. */
export const listPrinters = () => (isDesktop() ? invoke('list_printers') : Promise.resolve({ printers: [], defaultPrinter: '' }));
/** Prints the window's print view on a printer with no dialog: job = { printer ('' = default), copies, widthMm, heightMm }. */
export const printDirect = (job) => invoke('print_direct', { job });
/** The same pages into a PDF file (tests: what would be printed, on no paper). */
export const printPagesToPdf = (job, path) => invoke('print_pages_to_pdf', { job, path });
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
