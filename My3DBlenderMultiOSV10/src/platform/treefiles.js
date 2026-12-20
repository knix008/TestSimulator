// Files that geometry node trees read and their bakes write. On the desktop they are where their path says, `//` being the project's folder. A browser
// cannot go back to a file: there a chosen file is kept in the project, and bakes stay in it.
import { fromBytes, toBytes } from '../core/bytes64.js';
import { GEOMETRY_TYPES, evaluatedMesh } from '../core/doc.js';
import { putFile, wantedPaths, whenFileWanted } from '../core/gn/files.js';
import { drawnData } from '../core/gn/scene.js';
import { invoke, isTauri } from './native.js';

let projectPath = () => null;
const folderOf = (path) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
/** A path as the system knows it. */
export function realPath(path) {
  if (!path.startsWith('//')) return path;
  const project = projectPath();
  if (!project) throw new Error('Save the project first: the path starts at its folder');
  return folderOf(project) + path.slice(2);
}

const running = new Map();
async function read(path) {
  if (!isTauri) throw new Error('A browser cannot read a file by its path: choose it again and it is kept in the project');
  return fromBytes(await invoke('read_base64_file', { path: realPath(path) }));
}
/** Reads one file for the trees; why it cannot be read is kept with it. */
export function loadTreeFile(path) {
  if (!running.has(path)) {
    running.set(path, read(path).then((bytes) => putFile(path, bytes), (error) => putFile(path, null, String(error?.message ?? error))).finally(() => running.delete(path)));
  }
  return running.get(path);
}
/** Writes [[path, bytes]]; `step(done)` is told after each. */
export async function writeTreeFiles(files, step = () => {}) {
  if (!isTauri) throw new Error('A browser cannot write files where it wants');
  let done = 0;
  for (const [path, bytes] of files) { await invoke('write_base64_file', { path: realPath(path), data: toBytes(bytes), op: 'save' }); step(++done); }
}

const takeWanted = () => { const list = [...wantedPaths].filter((p) => !running.has(p)); wantedPaths.clear(); return list; };
/** Lets trees ask for files; `done` is called when some have come in. `place` tells the path of the project. */
export function watchTreeFiles(place, done) {
  projectPath = place;
  let asked = false;
  whenFileWanted(() => {
    if (asked) return;
    asked = true;
    setTimeout(() => { asked = false; const list = takeWanted(); if (list.length) Promise.all(list.map(loadTreeFile)).then(done); });
  });
}

const readsFiles = (graph) => graph.nodes.some((n) => /^IMPORT_/.test(n.type) || (n.type === 'GROUP' && n.group?.graph && readsFiles(n.group.graph)));
const onDisk = (mod) => Object.values(mod.bakes ?? {}).some((b) => Array.isArray(b.frames));
/** Waits until every tree of a scene has the files it reads at the frame it is at: before a render. */
export async function settleTreeFiles(doc) {
  const list = doc.objects.filter((o) => o.modifiers?.some((m) => m.type === 'NODES' && m.graph && (onDisk(m) || readsFiles(m.graph))));
  if (!list.length) return;
  // A file can ask for another: what is read is evaluated again, a few times at most.
  for (let i = 0; i < 8; i++) {
    for (const o of list) if (GEOMETRY_TYPES.has(o.type)) evaluatedMesh(doc, o, { apart: {} }); else drawnData(doc, o);
    const paths = takeWanted();
    if (!paths.length && !running.size) return;
    await Promise.all([...paths.map(loadTreeFile), ...running.values()]);
  }
}

/** Lets the user choose a file: gives its path, the file itself kept in `doc.packedFiles` where the path alone is of no use. null when none was chosen. */
export async function chooseTreeFile(doc, extensions = []) {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    return (await open({ multiple: false, filters: extensions.length ? [{ name: extensions.join(', ').toUpperCase(), extensions }] : [] })) ?? null;
  }
  const file = await new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = extensions.map((e) => `.${e}`).join(',');
    input.onchange = () => resolve(input.files[0] ?? null); input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file) return null;
  (doc.packedFiles ??= {})[file.name] = toBytes(new Uint8Array(await file.arrayBuffer()));
  return file.name;
}
export async function chooseFolder() {
  if (!isTauri) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  return (await open({ directory: true })) ?? null;
}
