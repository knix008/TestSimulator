// Linked libraries in the program: File › Link, reading a library again, finding it elsewhere, and following each library's file
// while the program runs: when the file changes, what is linked from it changes with it.
// On the desktop a library is found by its path. A browser can follow a file only through a handle it was given (the File System
// Access API); without one a library is read again when its file is chosen again.
import { fromBytes } from '../core/bytes64.js';
import { documentFrom, keepSource, kindOfPath, linkDocument, onLinkedRefused, relocateLibrary, sourceOf, syncLibrary } from '../core/libraries.js';
import { invoke, isTauri } from '../platform/native.js';
import { showError } from './dialogs.js';
import { t } from './i18n.js';
import { decodeImages } from './render.js';

const EXTENSIONS = ['my3d', 'blend'];
/** How often the files of libraries are looked at, in milliseconds. */
export const FOLLOW_EVERY = 1500;
/** Browser file handles, by library id. */
const handles = new Map();
const stampText = (s) => (s ? `${Math.round(s.modified)}:${s.size}` : null);
const nameOfPath = (path) => path.split(/[\\/]/).pop();

/** Lets the user choose a library file: { name, path, handle, bytes, stamp }, or null. */
async function chooseFile() {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const path = await open({ multiple: false, filters: [{ name: 'My3DBlender, Blender (.my3d, .blend)', extensions: EXTENSIONS }] });
    return path ? readPath(path) : null;
  }
  if (typeof globalThis.showOpenFilePicker === 'function') {
    try {
      const [handle] = await globalThis.showOpenFilePicker({ multiple: false, types: [{ description: 'My3DBlender, Blender', accept: { 'application/octet-stream': EXTENSIONS.map((e) => `.${e}`) } }] });
      return handle ? readHandle(handle) : null;
    } catch (error) { if (error?.name === 'AbortError') return null; throw error; }
  }
  const file = await new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = EXTENSIONS.map((e) => `.${e}`).join(',');
    input.onchange = () => resolve(input.files?.[0] ?? null); input.oncancel = () => resolve(null);
    input.click();
  });
  return file ? { name: file.name, path: null, handle: null, bytes: new Uint8Array(await file.arrayBuffer()), stamp: stampText({ modified: file.lastModified, size: file.size }) } : null;
}
async function readPath(path) {
  const stamp = await invoke('file_stamp', { path });
  if (!stamp) throw new Error(t(`There is no file ${path}`, `${path} 파일이 없습니다`));
  return { name: nameOfPath(path), path, handle: null, bytes: fromBytes(await invoke('read_base64_file', { path })), stamp: stampText(stamp) };
}
async function readHandle(handle) {
  const file = await handle.getFile();
  return { name: file.name, path: null, handle, bytes: new Uint8Array(await file.arrayBuffer()), stamp: stampText({ modified: file.lastModified, size: file.size }) };
}
/** The stamp a library's file has now: null when it cannot be told, false when the file is gone. */
async function stampNow(lib) {
  if (isTauri && lib.path) return stampText(await invoke('file_stamp', { path: lib.path })) ?? false;
  const handle = handles.get(lib.id);
  if (!handle) return null;
  try { const file = await handle.getFile(); return stampText({ modified: file.lastModified, size: file.size }); } catch { return false; }
}

export function registerLibraryUI(app) {
  const { ctx } = app;
  onLinkedRefused(() => app.status(t('Linked data is changed in its own file: make it local or override it to change it here', '링크된 데이터는 원본 파일에서 바꿉니다. 여기서 바꾸려면 로컬로 만들거나 재정의하세요'), true));
  let busy = false;
  const failed = (title) => (error) => showError(title, error?.message ?? error);

  /** Puts what a file has into a library, without an undo step of its own: undo would only bring back what the file no longer has. */
  const take = (lib, file) => {
    const doc = app.doc;
    keepSource(lib, file.bytes);
    const objects = syncLibrary(doc, lib, documentFrom(lib.kind, file.bytes));
    lib.stamp = file.stamp;
    if (file.handle) handles.set(lib.id, file.handle);
    decodeImages(doc, app.images).then(() => app.invalidate()).catch(() => {});
    return objects;
  };

  const link = async (filepath = null) => {
    const file = filepath ? await readPath(filepath) : await chooseFile();
    if (!file) return;
    const doc = app.doc;
    const kind = kindOfPath(file.name);
    const { library, objects } = linkDocument(doc, documentFrom(kind, file.bytes), { name: file.name, path: file.path, kind, bytes: file.bytes });
    library.stamp = file.stamp;
    if (file.handle) handles.set(library.id, file.handle);
    doc.selected = objects.filter((o) => !o.parent || !objects.some((x) => x.id === o.parent)).map((o) => o.id);
    doc.activeId = doc.selected.at(-1) ?? doc.activeId;
    doc.mode = 'OBJECT';
    app.commit(t('Link', '링크'));
    decodeImages(doc, app.images).then(() => app.invalidate()).catch(() => {});
    app.log(t(`Linked ${file.name}: ${objects.length} objects`, `${file.name} 링크 완료: 오브젝트 ${objects.length}개`), 'report');
  };
  const reload = async (lib, file = null) => {
    let got = file;
    if (!got && isTauri && lib.path) got = await readPath(lib.path);
    if (!got && handles.has(lib.id)) got = await readHandle(handles.get(lib.id));
    // A browser without a handle: the file has to be chosen again.
    if (!got) { await relocate(lib); return; }
    take(lib, got);
    lib.missing = false;
    app.commitSelection();
    app.log(t(`Reloaded ${lib.name}`, `${lib.name} 다시 읽기 완료`), 'report');
  };
  const relocate = async (lib) => {
    const file = await chooseFile();
    if (!file) return;
    relocateLibrary(lib, { path: file.path, name: file.name, kind: kindOfPath(file.name) });
    await reload(lib, file);
  };
  ctx.libraryFiles = {
    link: (path) => link(path).catch(failed(t('Could not link the file', '파일을 링크할 수 없습니다'))),
    reload: (lib) => reload(lib).catch(failed(t('Could not read the library again', '라이브러리를 다시 읽을 수 없습니다'))),
    relocate: (lib) => relocate(lib).catch(failed(t('Could not read the library', '라이브러리를 읽을 수 없습니다'))),
  };

  /** Looks at the file of every library; a changed one is read again, a gone one is marked missing. */
  const follow = async () => {
    const doc = app.doc;
    if (busy || !doc.libraries?.length) return;
    busy = true;
    try {
      for (const lib of [...doc.libraries]) {
        const now = await stampNow(lib).catch(() => null);
        if (app.doc !== doc || !doc.libraries.includes(lib)) break;
        if (now === null) continue;
        if (now === false) { if (!lib.missing) { lib.missing = true; app.invalidate(); app.log(t(`The library ${lib.name} is missing: ${lib.path ?? ''}`, `라이브러리 ${lib.name} 파일이 없습니다: ${lib.path ?? ''}`), 'warning'); } continue; }
        // A library of a file just opened is read once even when unchanged: reset and taking back go by what was read.
        if (now === lib.stamp && !lib.missing && sourceOf(lib)) continue;
        await reload(lib);
      }
    } catch (error) {
      app.log(String(error?.message ?? error), 'warning');
    } finally { busy = false; }
  };
  app.followLibraries = follow;
  setInterval(follow, FOLLOW_EVERY);
}
