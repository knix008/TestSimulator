// The built-in file browser without its window: what kind a file is, which ones a filter shows, in which order, and the folders of a path.
// Pure, for Windows paths (C:\a\b) and the others (/a/b) alike.

const KINDS = {
  project: ['my3d'],
  blend: ['blend'],
  scene: ['obj', 'stl', 'ply', 'fbx', 'glb', 'gltf', 'usd', 'usda', 'usdc', 'usdz', 'abc', 'dae', 'svg'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'exr', 'hdr', 'tif', 'tiff', 'tga'],
  movie: ['mp4', 'webm', 'mov', 'mkv'],
  sound: ['wav', 'mp3', 'ogg', 'flac'],
  text: ['py', 'txt', 'osl', 'glsl', 'json', 'md'],
};
const BY_EXTENSION = new Map(Object.entries(KINDS).flatMap(([kind, list]) => list.map((e) => [e, kind])));
export const FILE_KINDS = Object.keys(KINDS);

export const extensionOf = (name) => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; };
/** 'folder', one of FILE_KINDS, or 'other'. */
export const kindOf = (entry) => (entry.dir ? 'folder' : BY_EXTENSION.get(extensionOf(entry.name)) ?? 'other');

/** Filters of the header: which kinds each shows. Folders always show. */
export const FILTERS = {
  ALL: null,
  OPENABLE: ['project', 'blend', 'scene', 'image', 'movie', 'sound', 'text'],
  SCENES: ['project', 'blend', 'scene'],
  IMAGES: ['image', 'movie'],
  SCRIPTS: ['text'],
};

/**
 * The rows to show: `filter` a key of FILTERS, `search` words a name must hold (case ignored), `sort` NAME, SIZE, DATE or KIND, `reverse`,
 * `hidden` whether hidden ones show. Folders stay above files whatever the order.
 */
export function browseRows(entries, { filter = 'OPENABLE', search = '', sort = 'NAME', reverse = false, hidden = false } = {}) {
  const kinds = FILTERS[filter] ?? null;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const name = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.name.localeCompare(b.name);
  const by = { NAME: name, SIZE: (a, b) => a.size - b.size || name(a, b), DATE: (a, b) => a.modified - b.modified || name(a, b), KIND: (a, b) => kindOf(a).localeCompare(kindOf(b)) || extensionOf(a.name).localeCompare(extensionOf(b.name)) || name(a, b) }[sort] ?? name;
  const rows = entries.filter((e) => (hidden || !e.hidden) && (e.dir || !kinds || kinds.includes(kindOf(e))) && words.every((w) => e.name.toLowerCase().includes(w)));
  rows.sort((a, b) => (b.dir - a.dir) || (reverse ? -by(a, b) : by(a, b)));
  return rows;
}

const windows = (path) => /^[a-z]:/i.test(path) || path.startsWith('\\\\');
export const separatorOf = (path) => (windows(path) ? '\\' : '/');
/** A name in a folder. */
export const joinPath = (dir, name) => { const sep = separatorOf(dir); return dir.endsWith(sep) || dir.endsWith('/') ? `${dir}${name}` : `${dir}${sep}${name}`; };
/** The folder a path is in; null at a root. */
export function parentOf(path) {
  const crumbs = crumbsOf(path);
  return crumbs.length > 1 ? crumbs.at(-2).path : null;
}
/** Each folder from the root down to the path: [{ name, path }]. */
export function crumbsOf(path) {
  if (!path) return [];
  if (windows(path)) {
    const parts = path.replace(/\//g, '\\').split('\\').filter(Boolean);
    const root = path.startsWith('\\\\') ? `\\\\${parts.shift()}\\${parts.shift() ?? ''}` : `${parts.shift().toUpperCase()}\\`;
    const out = [{ name: root.replace(/\\$/, ''), path: root }];
    let at = root;
    for (const p of parts) { at = joinPath(at, p); out.push({ name: p, path: at }); }
    return out;
  }
  const out = [{ name: '/', path: '/' }];
  let at = '/';
  for (const p of path.split('/').filter(Boolean)) { at = joinPath(at, p); out.push({ name: p, path: at }); }
  return out;
}

/** A size as people read it. */
export function sizeText(bytes) {
  if (!(bytes >= 0)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Back and forward through the folders seen, as a browser does. */
export function createTrail(start = null) {
  const list = start ? [start] : [];
  let at = list.length - 1;
  return {
    get current() { return list[at] ?? null; },
    go(path) { if (path === list[at]) return; list.splice(at + 1); list.push(path); at = list.length - 1; },
    back() { if (at > 0) at--; return list[at] ?? null; },
    forward() { if (at < list.length - 1) at++; return list[at] ?? null; },
    get canBack() { return at > 0; },
    get canForward() { return at < list.length - 1; },
  };
}
