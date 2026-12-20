// The files a project uses: pictures, sounds, movies, volumes, fonts, texts, and those that trees read. What is kept of each in the document:
//   image.pack, image.path          a picture counts as packed while it has `pack`; its pixels are in the document either way
//   volume data.packed, data.path   the content is in the document only while it is packed
//   doc.packedFiles { path: text }  files that trees read
//   doc.fonts { family: { data, index } }
//   clip.path                       the file a sound or movie was written out to; its content stays in the document
//   doc.autopack                    everything is packed before the project is saved
// A path that starts with // counts from the folder of the project.
import { fromBytes, toBytes } from './bytes64.js';
import { allObjects } from './sharing.js';
import { TEXT_FONTS } from './text3d.js';
import { getFont, parseFont, registerFont } from './ttf.js';
import { volumePaths } from './volumeobj.js';

export const baseName = (path) => String(path ?? '').split(/[\\/]/).pop();
export const folderOf = (path) => String(path).slice(0, String(path).length - baseName(path).length);

// ─────────────── paths

const isWindows = (path) => /^[A-Za-z]:[\\/]/.test(path) || /^\\\\/.test(path);
/** A path split into what it starts at and its steps, `.` and `..` worked out; null for one that starts nowhere. */
function steps(path) {
  const win = isWindows(path);
  const root = win ? /^([A-Za-z]:|\\\\[^\\/]+[\\/][^\\/]+)/.exec(path)?.[0] : path.startsWith('/') && !path.startsWith('//') ? '' : null;
  if (root == null) return null;
  const out = [];
  for (const s of path.slice(root.length).split(win ? /[\\/]/ : '/')) if (s === '..') out.pop(); else if (s && s !== '.') out.push(s);
  return { root, win, steps: out };
}
/** A path as seen from the folder of `project`, starting with //; null when it lies on another drive. A path that is so already comes back. */
export function relativePath(path, project) {
  if (path.startsWith('//')) return path;
  const [to, from] = [steps(path), steps(folderOf(project))];
  if (!to || !from || to.win !== from.win || to.root.toLowerCase() !== from.root.toLowerCase()) return null;
  const equal = (a, b) => (to.win ? a.toLowerCase() === b.toLowerCase() : a === b);
  let n = 0;
  while (n < from.steps.length && n < to.steps.length - 1 && equal(from.steps[n], to.steps[n])) n++;
  return `//${[...from.steps.slice(n).map(() => '..'), ...to.steps.slice(n)].join('/')}`;
}
/** Where a path that starts with // is. */
export function absolutePath(path, project) {
  if (!path.startsWith('//')) return path;
  const at = steps(folderOf(project) + path.slice(2));
  return at ? at.root + at.steps.map((s) => (at.win ? `\\${s}` : `/${s}`)).join('') : null;
}

const graphsOf = (doc) => {
  const out = new Set();
  const walk = (graph) => { if (!graph || out.has(graph)) return; out.add(graph); for (const n of graph.nodes ?? []) walk(n.group?.graph); };
  for (const o of allObjects(doc)) for (const m of o.modifiers ?? []) walk(m.graph);
  for (const g of doc.nodeGroups ?? []) walk(g.graph);
  return [...out];
};
const readers = (doc) => graphsOf(doc).flatMap((g) => g.nodes.filter((n) => /^IMPORT_/.test(n.type) && typeof n.values?.Path === 'string' && n.values.Path && !g.links?.some((l) => l.to === n.id && l.in === 'Path' && !l.muted)));
const each = (list, use) => { const seen = new Set(); for (const x of list) if (x && !seen.has(x)) { seen.add(x); use(x); } };
const volumes = (doc) => { const out = []; each(allObjects(doc).filter((o) => o.type === 'VOLUME' && o.data?.kind === 'FILE').map((o) => o.data), (data) => out.push({ data, name: allObjects(doc).find((o) => o.data === data).name })); return out; };
/** The families of letters that texts and strips are written in. */
export function fontsUsed(doc) {
  const out = new Set();
  for (const o of allObjects(doc)) if (o.type === 'TEXT') for (const key of TEXT_FONTS) if (o.data?.[key]) out.add(o.data[key]);
  const strips = (list) => { for (const s of list ?? []) { if (s.type === 'TEXT' && s.font) out.add(s.font); strips(s.strips); } };
  for (const s of [doc, ...(doc.scenes ?? []).map((x) => x.state)]) strips(s?.sequence?.strips);
  return [...out];
}

/** Every path of a file outside that the document names: [{ kind, name, holder, key, folder }]. Things that are packed have none to speak of. */
export function outsidePaths(doc) {
  const out = [];
  const add = (kind, name, holder, key, more = {}) => { if (typeof holder[key] === 'string' && holder[key]) out.push({ kind, name, holder, key, ...more }); };
  for (const i of doc.images ?? []) if (!i.pack) add('IMAGE', i.name, i, 'path', { image: i });
  for (const c of doc.clips ?? []) { add('CLIP', c.name, c, 'path', { clip: c }); add('CLIP', c.name, c, 'missing', { clip: c }); for (const f of c.frames ?? []) add('CLIP', f.name || c.name, f, 'path', { clip: c }); }
  for (const { data, name } of volumes(doc)) if (!data.packed) add('VOLUME', name, data, 'path', { data });
  for (const x of doc.texts ?? []) add('TEXT', x.name, x, 'path');
  for (const n of readers(doc)) if (!doc.packedFiles?.[n.values.Path]) add('TREE', baseName(n.values.Path), n.values, 'Path');
  for (const o of allObjects(doc)) for (const m of o.modifiers ?? []) for (const b of Object.values(m.bakes ?? {})) if (b) add('BAKE', `${o.name} · ${m.name}`, b, 'directory', { folder: true });
  return out;
}
/** Says every path anew with `say(path)`; null leaves one as it is. Returns { changed, left: [path] }. */
export function changePaths(doc, say) {
  let changed = 0;
  const left = [];
  for (const { holder, key } of outsidePaths(doc)) {
    const next = say(holder[key]);
    if (next == null) left.push(holder[key]); else if (next !== holder[key]) { holder[key] = next; changed++; }
  }
  return { changed, left };
}
export const makeRelative = (doc, project) => changePaths(doc, (path) => relativePath(path, project));
export const makeAbsolute = (doc, project) => changePaths(doc, (path) => absolutePath(path, project));
/** Keeps paths that count from the project's folder right when the project is saved into another one. Returns how many were changed. */
export function movePaths(doc, from, to) {
  if (!from || !to || folderOf(from) === folderOf(to)) return 0;
  return changePaths(doc, (path) => { if (!path.startsWith('//')) return path; const at = absolutePath(path, from); return relativePath(at, to) ?? at; }).changed;
}

// ─────────────── packed and not

/** The code of a kind of thing as scripts give it, two letters in a number. */
const CODES = { IMAGE: 'IM', SOUND: 'SO', MOVIE: 'MC', FONT: 'VF', VOLUME: 'VO' };
export const kindOfCode = (n) => Object.keys(CODES).find((k) => CODES[k].charCodeAt(0) + CODES[k].charCodeAt(1) * 256 === n) ?? null;
const fontEnd = (bytes) => ({ 'OTTO': 'otf', 'ttcf': 'ttc' }[String.fromCharCode(...bytes.subarray(0, 4))] ?? 'ttf');
export const packedFont = (doc, family) => { const f = Object.hasOwn(doc.fonts ?? {}, family) ? doc.fonts[family] : null; return f ? { bytes: fromBytes(f.data), index: f.index ?? 0 } : null; };
/** Lets texts use the fonts that came with the document. */
export function usePackedFonts(doc) {
  for (const family of Object.keys(doc.fonts ?? {})) if (!getFont(family)) try { const f = packedFont(doc, family); registerFont(family, parseFont(f.bytes, f.index)); } catch { /* damaged: the text says that its font is missing */ }
}
const isGenerated = (i) => Boolean(i.generated);
const running = (i) => i.source === 'SEQUENCE' || i.source === 'MOVIE';

/**
 * The things of a document that are or were files: [{ kind, id, name, path, packed, item }]. `packed`: kept in the project for good. Pictures that run
 * show a clip, which is listed instead.
 */
export function projectFiles(doc) {
  const out = [];
  for (const i of doc.images ?? []) if (!running(i) && !isGenerated(i)) out.push({ kind: 'IMAGE', id: i.id, name: i.name, path: i.path ?? null, packed: Boolean(i.pack), item: i });
  for (const c of doc.clips ?? []) {
    if (c.kind === 'IMAGES') out.push({ kind: 'SEQUENCE', id: c.id, name: c.name, path: c.frames.find((f) => f.path)?.path ?? c.missing ?? null, packed: c.frames.every((f) => f.dataUrl && !f.path), item: c });
    else out.push({ kind: c.kind === 'SOUND' ? 'SOUND' : 'MOVIE', id: c.id, name: c.name, path: c.path ?? c.missing ?? null, packed: Boolean(c.dataUrl) && !c.path, item: c });
  }
  for (const { data, name } of volumes(doc)) if (data.path) out.push({ kind: 'VOLUME', id: name, name, path: data.path, packed: Boolean(data.packed), item: data });
  for (const family of new Set([...fontsUsed(doc), ...Object.keys(doc.fonts ?? {})])) out.push({ kind: 'FONT', id: family, name: family, path: null, packed: Object.hasOwn(doc.fonts ?? {}, family), item: family });
  for (const path of new Set([...readers(doc).map((n) => n.values.Path), ...Object.keys(doc.packedFiles ?? {})])) out.push({ kind: 'TREE', id: path, name: baseName(path), path, packed: Object.hasOwn(doc.packedFiles ?? {}, path), item: path });
  for (const x of doc.texts ?? []) if (x.path) out.push({ kind: 'TEXT', id: x.id, name: x.name, path: x.path, packed: false, item: x });
  return out;
}
/** Kinds that can be taken into the project and out of it again. */
export const CAN_PACK = new Set(['IMAGE', 'SOUND', 'VOLUME', 'FONT', 'TREE']);
export const findFile = (doc, kind, name) => { const list = projectFiles(doc).filter((f) => !kind || f.kind === kind); return list.find((f) => f.id === name) ?? list.find((f) => f.name === name) ?? null; };

const FOLDERS = { SOUND: 'sounds', MOVIE: 'movies', VOLUME: 'volumes', FONT: 'fonts', TREE: 'files' };
/** A name that stays in the folder it is put in, whatever a document says. */
const safeName = (name) => baseName(name).replace(/[:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+$/, '') || 'file';
/** Whether a path is on another computer than the project: such a one is not called without being asked to. */
export const isElsewhere = (path, project) => { const host = (p) => /^[\\/]{2}([^\\/?.]+)[\\/]/.exec(p ?? '')?.[1].toLowerCase() ?? null; return !path.startsWith('//') && host(path) !== null && host(path) !== host(project); };
const bytesOfUrl = (url) => fromBytes(url.slice(url.indexOf(',') + 1));
/** What a packed thing other than a picture is written out as: { folder, files: [{ name, bytes }], original }. `folder`: its place beside the project. */
export function contentOf(doc, file) {
  const made = packedContent(doc, file);
  return { ...made, files: made.files.map((f) => ({ ...f, name: safeName(f.name) })) };
}
function packedContent(doc, { kind, item, name, path }) {
  const folder = FOLDERS[kind];
  const original = path ? folderOf(path) : null;
  if (kind === 'SOUND' || kind === 'MOVIE') return { folder, original, files: item.dataUrl ? [{ name: baseName(path) || name, bytes: bytesOfUrl(item.dataUrl) }] : [] };
  if (kind === 'VOLUME') return { folder, original, files: (item.packed ?? []).map((p) => ({ name: p.name, bytes: fromBytes(p.dataUrl) })) };
  if (kind === 'TREE') return { folder, original, files: doc.packedFiles?.[item] ? [{ name, bytes: fromBytes(doc.packedFiles[item]) }] : [] };
  if (kind === 'FONT') { const f = packedFont(doc, item); return { folder, original, files: f ? [{ name: `${name.replace(/[\\/]/g, '_')}.${fontEnd(f.bytes)}`, bytes: f.bytes }] : [] }; }
  return { folder: null, original, files: [] };
}
/** The thing is outside from now on, its files being in `folder` (with the slash at its end). */
export function letGo(doc, { kind, item }, folder, files) {
  if (kind === 'SOUND' || kind === 'MOVIE') item.path = folder + files[0].name;
  else if (kind === 'VOLUME') { item.path = folder + (files.find((f) => f.name === baseName(item.path)) ?? files[0]).name; delete item.packed; } else if (kind === 'FONT') delete doc.fonts[item];
  else if (kind === 'TREE') { const to = folder + files[0].name; for (const n of readers(doc)) if (n.values.Path === item) n.values.Path = to; delete doc.packedFiles[item]; }
}
/** Takes content into the project: `files` as contentOf gives them, or `index` of a font's face with its one file. */
export function takeIn(doc, { kind, item }, files, index = 0) {
  if (kind === 'SOUND') delete item.path;
  else if (kind === 'VOLUME') item.packed = files.map((f) => ({ name: f.name, dataUrl: toBytes(f.bytes) }));
  else if (kind === 'FONT') (doc.fonts ??= {})[item] = { data: toBytes(files[0].bytes), ...(index ? { index } : {}) };
  else if (kind === 'TREE') (doc.packedFiles ??= {})[item] = toBytes(files[0].bytes);
}
/** The files to read for a thing that is to be packed. */
export const filesToRead = ({ kind, item, path }) => (kind === 'VOLUME' ? volumePaths(item) : kind === 'TREE' ? [path] : []);
