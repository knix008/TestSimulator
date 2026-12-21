// Folders for the built-in file browser. On the desktop any folder, through the shell; in a browser the folders under one the user picks, through the
// File System Access API (where the browser has it). Paths in a browser are made up: "/<picked folder>/<sub>/<name>".
//   list(path) → { path, parent, entries: [{ name, dir, size, modified, hidden }] }     places() → [{ name, path, kind }]
//   read(path) → { name, path, bytes() → Uint8Array, text() → string }                  pick() → a path to start at, or null
import { invoke, isTauri } from './native.js';

const baseOf = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const desktop = {
  kind: 'desktop',
  list: (path) => invoke('list_folder', { path: path || null }),
  places: () => invoke('folder_places'),
  read: (path) => {
    let bytes = null;
    const get = async () => (bytes ??= fromBase64(await invoke('read_base64_file', { path })));
    return { name: baseOf(path), path, bytes: get, text: async () => new TextDecoder().decode(await get()) };
  },
  pick: async () => null,
};

/** The folders under ones the user picked: each picked folder is a root of its own. */
function webSource() {
  const roots = new Map(); // name → handle
  const handleAt = async (path) => {
    const [root, ...rest] = path.split('/').filter(Boolean);
    let at = roots.get(root);
    if (!at) throw new Error(`Pick the folder "${root}" again`);
    for (const part of rest) at = await at.getDirectoryHandle(part).catch(() => at.getFileHandle(part));
    return at;
  };
  return {
    kind: 'web',
    async list(path) {
      if (!path || path === '/') return { path: '/', parent: null, entries: [...roots.keys()].map((name) => ({ name, dir: true, size: 0, modified: 0, hidden: false })) };
      const dir = await handleAt(path);
      const entries = [];
      for await (const [name, h] of dir.entries()) {
        const file = h.kind === 'file' ? await h.getFile().catch(() => null) : null;
        entries.push({ name, dir: h.kind === 'directory', size: file?.size ?? 0, modified: file?.lastModified ?? 0, hidden: name.startsWith('.') });
      }
      const parts = path.split('/').filter(Boolean);
      return { path, parent: parts.length > 1 ? `/${parts.slice(0, -1).join('/')}` : '/', entries };
    },
    places: async () => [...roots.keys()].map((name) => ({ name, path: `/${name}`, kind: 'folder' })),
    read(path) {
      const file = async () => (await handleAt(path)).getFile();
      return { name: baseOf(path), path: null, bytes: async () => new Uint8Array(await (await file()).arrayBuffer()), text: async () => (await file()).text() };
    },
    async pick() {
      if (typeof globalThis.showDirectoryPicker !== 'function') return null;
      const handle = await globalThis.showDirectoryPicker().catch(() => null);
      if (!handle) return null;
      roots.set(handle.name, handle);
      return `/${handle.name}`;
    },
  };
}

let source = isTauri ? desktop : webSource();
export const folders = () => source;
/** Whether folders can be looked into here at all. */
export const canBrowse = () => source.kind !== 'web' || typeof globalThis.showDirectoryPicker === 'function' || source.fake === true;
/** Tests hand in a source of their own: { list, places, read, pick }. */
export function useFolderSource(other) { source = other ? { kind: 'test', fake: true, pick: async () => null, ...other } : (isTauri ? desktop : webSource()); }
