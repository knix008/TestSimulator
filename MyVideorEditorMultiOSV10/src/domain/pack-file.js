// Asset packs as files (.myvpack), and what the settings keep about packs. A pack file is a ZIP:
//
//   pack.json   { format: 'myvideoeditor-pack', version: 1, name, author, license, about,
//                 recipe: a made theme (packs.js normalizeMade)   — its items are written from it, or
//                 items: [{ id, kind, name, … }] }
//   files/…     the videos, pictures and sounds the items use
//
// A list of packs on a web page is { format: 'myvideoeditor-packs', name, packs: [{ name, url, author, about }] }.
// Everything read here may come from a stranger: it is checked and repaired. Pure.
import { normalizeLuts } from './lut.js';
import { newPackId, normalizeMade } from './packs.js';
import { normalizeCustomBackground } from './presets-backgrounds.js';
import { newId, normalizeProject } from './project.js';
import { unzip, zipStore } from './zip.js';

export const PACK_EXT = 'myvpack';
export const PACK_FORMAT = 'myvideoeditor-pack';
export const LIST_FORMAT = 'myvideoeditor-packs';
const MANIFEST = 'pack.json';
/** What items a pack file may hold. */
export const FILE_KINDS = ['block', 'background', 'lut', 'media'];
const MOST_ITEMS = 500;

const line = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);
const unique = (list) => [...new Set(list)];
const isWeb = (url) => { try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; } };
const wrong = (code) => Object.assign(new Error(code), { code });

/** What the settings keep: { favourites: ids, made: recipes, sources: [{ url, name }] }. */
export function normalizePacks(raw) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const made = list(raw?.made).map(normalizeMade).filter(Boolean).slice(0, 200);
  return {
    favourites: unique(list(raw?.favourites).filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,60}$/i.test(id))).slice(0, 500),
    made: made.filter((m, i) => made.findIndex((x) => x.id === m.id) === i),
    sources: list(raw?.sources).filter((s) => isWeb(s?.url)).map((s) => ({ url: s.url, name: line(s.name) || new URL(s.url).host })).slice(0, 50),
  };
}

/** The clips of a saved block, checked like a project's. `media`: [{ id, kind, name, file, … }]. Null when nothing is left. */
function checkedBlock(raw, has) {
  const media = (Array.isArray(raw?.media) ? raw.media : []).filter((m) => m && (m.generated ? typeof m.generated === 'string' : has(m.file)));
  const files = new Map(media.map((m) => [m.id, m.file]));
  const clips = Array.isArray(raw?.clips) ? raw.clips.slice(0, 300) : [];
  const tracks = unique(clips.map((c) => String(c?.trackId ?? 't'))).map((id) => ({ id, kind: clips.some((c) => String(c?.trackId ?? 't') === id && c.type === 'audio') ? 'audio' : 'visual' }));
  let p;
  try { p = normalizeProject({ name: 'block', aspect: raw.aspect, clips: clips.map((c) => ({ ...c, trackId: String(c?.trackId ?? 't'), lut: '' })), media, tracks }); } catch { return null; }
  if (!p.clips.length) return null;
  return {
    duration: Math.max(...p.clips.map((c) => c.start + c.duration)), clips: p.clips,
    // Where a file was on another computer says nothing here.
    media: p.media.map((m) => ({ ...m, path: null, webId: null, thumb: null, file: m.generated ? '' : files.get(m.id) })),
  };
}

/** An item of a pack file, checked; null when it cannot be used. `has(name)`: the pack has that file. */
export function normalizeItem(raw, has = () => false) {
  if (!raw || !FILE_KINDS.includes(raw.kind)) return null;
  const name = line(raw.name);
  const base = { id: newId('i'), kind: raw.kind, ko: name, en: name };
  if (raw.kind === 'block') { const block = checkedBlock(raw.block, has); return block && { ...base, block }; }
  if (raw.kind === 'background') { const b = normalizeCustomBackground({ ...raw.background, id: 'custom-pack', name }); return b && { ...base, generator: b.generator, background: raw.background }; }
  if (raw.kind === 'lut') { const [lut] = normalizeLuts([{ ...raw.lut, name }]); return lut ? { ...base, lut } : null; }
  return ['video', 'audio', 'image'].includes(raw.mediaKind) && has(raw.file) ? { ...base, mediaKind: raw.mediaKind, file: raw.file, seconds: Math.max(0, Number(raw.seconds) || 0) } : null;
}

/** The bytes of a pack file. `pack`: { name, author, license, about, recipe | items }, `files`: Map name → bytes. */
export function writePackFile(pack, files = new Map()) {
  const { name, author = '', license = '', about = '', recipe = null, items = [] } = pack;
  const manifest = {
    format: PACK_FORMAT, version: 1, name, author, license, about,
    ...(recipe ? { recipe } : { items: items.map(({ id, kind, ko, block, background, lut, mediaKind, file, seconds }) => ({ id, kind, name: ko, ...(block ? { block } : {}), ...(background ? { background } : {}), ...(lut ? { lut } : {}), ...(file ? { mediaKind, file, seconds } : {}) })) }),
  };
  return zipStore([{ name: MANIFEST, bytes: new TextEncoder().encode(JSON.stringify(manifest)) }, ...[...files].map(([n, bytes]) => ({ name: n, bytes }))]);
}

/** Reads a pack file: { pack: { id, name, author, license, about, recipe, items }, files }. Throws pack.notPack. */
export async function readPackFile(bytes) {
  let entries;
  let raw;
  try { entries = await unzip(bytes); raw = JSON.parse(new TextDecoder().decode(entries.get(MANIFEST))); } catch { throw wrong('pack.notPack'); }
  if (raw?.format !== PACK_FORMAT) throw wrong('pack.notPack');
  const id = newPackId('file');
  const recipe = raw.recipe ? normalizeMade({ ...raw.recipe, id: `my-${id}` }) : null;
  const items = recipe ? [] : (Array.isArray(raw.items) ? raw.items : []).slice(0, MOST_ITEMS).map((i) => normalizeItem(i, (n) => typeof n === 'string' && entries.has(n))).filter(Boolean);
  if (!recipe && !items.length) throw wrong('pack.empty');
  const used = new Set(items.flatMap((i) => [i.file, ...(i.block?.media ?? []).map((m) => m.file)]).filter(Boolean));
  return {
    pack: { id, name: line(raw.name) || 'Pack', author: line(raw.author), license: line(raw.license), about: line(raw.about, 400), recipe, items },
    files: new Map([...entries].filter(([n]) => used.has(n))),
  };
}

/** A list of packs on the web: { name, packs: [{ name, url, author, about }] } with whole addresses; null when it is none. */
export function readPackList(json, address) {
  if (json?.format !== LIST_FORMAT || !Array.isArray(json.packs)) return null;
  const packs = json.packs.slice(0, 500).flatMap((p) => { try { const url = new URL(p.url, address).href; return isWeb(url) ? [{ url, name: line(p.name) || url, author: line(p.author), about: line(p.about, 200) }] : []; } catch { return []; } });
  return { name: line(json.name) || new URL(address).host, packs };
}
