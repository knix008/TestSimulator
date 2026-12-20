// The files of movie clips that came without them, as clips of .blend files do: which are wanted, where they may be, and which of those found goes
// where. Reading them is src/ui/editors/clipfiles.js's work.
import { stabilizationSettings } from './tracktools.js';

export const CLIP_PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'exr', 'hdr', 'tif', 'tiff', 'tga'];
export const CLIP_MOVIES = ['mp4', 'webm', 'mov', 'mkv'];
const baseOf = (path) => String(path).split(/[\\/]/).pop();
const folderOf = (path) => String(path).slice(0, String(path).length - baseOf(path).length);
export const endOf = (name) => (/\.([^.\\/]+)$/.exec(name)?.[1] ?? '').toLowerCase();
export const isMovieFile = (name) => CLIP_MOVIES.includes(endOf(name));

/** How many files a clip still lacks. */
export const missingFiles = (clip) => (clip.kind === 'SOUND' ? 0 : clip.kind === 'VIDEO' ? Number(!clip.dataUrl) : clip.frames.filter((f) => !f.dataUrl).length);
/** The names a clip asks for, in the order of its frames. */
export const wantedNames = (clip) => (clip.kind === 'VIDEO' ? [baseOf(clip.missing ?? clip.name)] : clip.frames.map((f) => f.name));

/**
 * The folders in which the files of a clip may be, the likeliest first: the one the clip names, `//` being the folder of the file it came with, and that
 * folder itself. A folder of another computer is never asked unless the file came from that computer: opening a file must not make this one call there.
 */
export function clipFolders(clip, filePath = null) {
  const home = filePath ? folderOf(filePath) : null;
  const remote = (path) => /^[\\/]{2}/.test(path) && !/^[\\/]{2}\?[\\/][A-Za-z]:/.test(path);
  const hostOf = (path) => /^[\\/]{2}([^\\/]+)/.exec(path)?.[1].toLowerCase();
  const out = [];
  const add = (folder) => { if (folder && (!remote(folder) || (home && remote(home) && hostOf(home) === hostOf(folder))) && !out.includes(folder)) out.push(folder); };
  const named = folderOf(clip.missing ?? '');
  if (/^\/\//.test(named)) { if (home) add(home + named.slice(2).replace(/^[\\/]+/, '')); } else if (/^([A-Za-z]:[\\/]|\/)/.test(named) || /^\\\\/.test(named)) add(named);
  add(home);
  return out;
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Which of some files goes to which frame: [[frame, file index]…], by name, or in the order of their numbers when no name is known. */
export function placeFiles(clip, names) {
  const at = new Map(names.map((name, i) => [name.toLowerCase(), i]));
  const wanted = wantedNames(clip);
  const hits = wanted.flatMap((name, n) => (at.has(name.toLowerCase()) ? [[n, at.get(name.toLowerCase())]] : []));
  if (hits.length) return hits;
  return names.map((name, i) => [name, i]).sort((a, b) => order.compare(a[0], b[0])).slice(0, wanted.length).map(([, i], n) => [n, i]);
}

/** Makes a clip the size its pictures turn out to have: what was placed on it goes along. */
export function resizeClip(clip, width, height) {
  const [x, y] = [width / clip.width, height / clip.height];
  Object.assign(clip, { width, height });
  if (x === 1 && y === 1) return clip;
  const put = (p) => [p[0] * x, p[1] * y];
  const each = (held) => { for (const f of Object.keys(held ?? {})) held[f] = held[f].map(put); };
  for (const view of [clip, ...(clip.objects ?? [])]) {
    for (const t of view.tracks ?? []) {
      for (const f of Object.keys(t.points)) t.points[f] = put(t.points[f]);
      if (t.pattern) t.pattern = t.pattern.map(put);
      if (t.search) t.search = [t.search[0] * x, t.search[1] * y, t.search[2] * x, t.search[3] * y];
      if (t.areas) t.areas = t.areas.map((path) => path.map(put));
      each(t.shapes);
    }
    for (const p of view.planes ?? []) { each(p.corners); each(p.keys); }
  }
  if (clip.areas) clip.areas = clip.areas.map((path) => path.map(put));
  if (clip.camera) { const { cx, cy } = clip.camera; clip.camera = { ...clip.camera, cx: cx == null ? null : cx * x, cy: cy == null ? null : cy * y }; }
  if (clip.stabilization) { const s = stabilizationSettings(clip); clip.stabilization = { ...s, offsetX: s.offsetX * x, offsetY: s.offsetY * y }; }
  return clip;
}
