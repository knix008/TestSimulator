// In a browser: the files of the open LaTeX documents, kept in the page as the desktop keeps them in folders.
import { zip } from '../markdown/pictures.js';

const projects = new Map(); // root → { files: Map(path → { bytes, time }), dirs: Set, old: [{ path, time, bytes }], gone: [...] }
let last = 0;
const now = () => { last = Math.max(last + 1, Date.now()); return last; };
const of = (root) => { if (!projects.has(root)) projects.set(root, { files: new Map(), dirs: new Set(), old: [], gone: [] }); return projects.get(root); };
const NONE = new Uint8Array();
const parents = (path) => { const parts = path.split('/').slice(0, -1); return parts.map((_, i) => parts.slice(0, i + 1).join('/')); };

function files(p) {
  const dirs = new Set([...p.dirs, ...[...p.files.keys()].flatMap(parents)]);
  return [...[...dirs].map((path) => ({ path, dir: true, size: 0, time: 0 })), ...[...p.files].map(([path, f]) => ({ path, dir: false, size: f.bytes.length, time: f.time }))].sort((a, b) => a.path.localeCompare(b.path));
}
function moved(p, path, to) {
  if (p.files.has(to)) throw new Error(`already there: ${to}`);
  const inside = [...p.files.keys()].filter((f) => f === path || f.startsWith(`${path}/`)); if (!inside.length && !p.dirs.has(path)) throw new Error(`no such file: ${path}`);
  for (const f of inside) { p.files.set(to + f.slice(path.length), p.files.get(f)); p.files.delete(f); }
  for (const d of [...p.dirs]) if (d === path || d.startsWith(`${path}/`)) { p.dirs.delete(d); p.dirs.add(to + d.slice(path.length)); }
}

const DO = {
  files: (p) => files(p),
  read: (p, { path }) => { const f = p.files.get(path); if (!f) throw new Error(`no such file: ${path}`); return [{ time: f.time }, f.bytes]; },
  time: (p, { path }) => p.files.get(path)?.time ?? 0,
  write: (p, { path }, bytes) => { const was = p.files.get(path); if (was) p.old.push({ path, time: now(), bytes: was.bytes }); const time = now(); p.files.set(path, { bytes: bytes ?? NONE, time }); return { time }; },
  mkdir: (p, { path }) => { p.dirs.add(path); return true; },
  rename: (p, { path, to }) => { moved(p, path, to); return true; },
  remove: (p, { path }) => { for (const f of [...p.files.keys()]) if (f === path || f.startsWith(`${path}/`)) { p.gone.push({ path: f, time: now(), bytes: p.files.get(f).bytes }); p.files.delete(f); } for (const d of [...p.dirs]) if (d === path || d.startsWith(`${path}/`)) p.dirs.delete(d); return true; },
  removed: (p) => p.gone.map(({ path, time }) => ({ path, time })).reverse(),
  restore: (p, { time }) => { const at = p.gone.findIndex((g) => g.time === time); if (at < 0) throw new Error('no such file: '); const [g] = p.gone.splice(at, 1); p.files.set(g.path, { bytes: g.bytes, time: now() }); return true; },
  versions: (p, { path }) => p.old.filter((o) => o.path === path).map((o) => ({ time: o.time, size: o.bytes.length })).reverse(),
  version: (p, { path, time }) => [null, p.old.find((o) => o.path === path && o.time === time)?.bytes ?? NONE],
  zip: (p, { unsaved = [] }) => { const texts = new Map(unsaved.map((u) => [u.path, new TextEncoder().encode(u.text)])); return [null, zip([...p.files].map(([path, f]) => [path, texts.get(path) ?? f.bytes]))]; },
  clean: () => true, stop: () => true, engines: () => [], fonts: () => [],
};

/** → { value, data }, as the desktop answers. */
export async function answer(method, v = {}, bytes = null) {
  const fn = DO[method]; if (!fn) throw new Error('typesetting needs the desktop program');
  const r = fn(v.root ? of(v.root) : null, v, bytes);
  return Array.isArray(r) && r.length === 2 && r[1] instanceof Uint8Array ? { value: r[0], data: r[1] } : { value: r, data: NONE };
}
export const forget = (root) => projects.delete(root);
