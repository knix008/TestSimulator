// Many names at once: what to rename, and steps that each change every name. A step is one of
//   { type: 'SET', method: 'NEW' | 'PREFIX' | 'SUFFIX', name }                       { type: 'CASE', method: 'UPPER' | 'LOWER' | 'TITLE' }
//   { type: 'STRIP', chars: ['SPACE', 'DIGIT', 'PUNCT'], part: ['START', 'END'] }    { type: 'REPLACE', find, replace, matchCase, regex, regexReplace }
import { renameBones } from './bonekit.js';
import { DATA_KINDS, ID_KINDS, blockName, renameBlock } from './datablocks.js';
import { activeObject, selectedObjects } from './doc.js';
import { allStrips } from './nla.js';
import { freeName } from './opprops.js';
import { nodeName, pickedNodes, spaceOf } from './treespace.js';

export const RENAME_STEPS = ['SET', 'STRIP', 'REPLACE', 'CASE'];
export const newStep = (type = 'SET') => ({ SET: { type, method: 'SUFFIX', name: '' }, STRIP: { type, chars: ['SPACE'], part: ['START', 'END'] }, REPLACE: { type, find: '', replace: '', matchCase: true, regex: false, regexReplace: false }, CASE: { type, method: 'LOWER' } }[type]);
export const RENAME_KINDS = ['OBJECT', 'COLLECTION', 'MATERIAL', 'MESH', 'CURVE', 'TEXT', 'SURFACE', 'META', 'CURVES', 'POINTCLOUD', 'VOLUME', 'GPENCIL', 'ARMATURE', 'LATTICE', 'LIGHT', 'LIGHT_PROBE', 'CAMERA', 'SPEAKER', 'BONE', 'NODE', 'SEQUENCE_STRIP', 'ACTION_CLIP', 'ACTION', 'SCENE', 'IMAGE', 'TEXT_BLOCK'];
const CHARS = { SPACE: '\\s', DIGIT: '0-9', PUNCT: '!-\\/:-@\\[-`{-~' };
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Why a step cannot be done: a pattern that is not one; '' when it can. */
export function stepError(step) {
  if (step.type !== 'REPLACE' || !step.regex) return '';
  try { RegExp(step.find); return ''; } catch (error) { return error.message; }
}
export function applyStep(name, s) {
  if (s.type === 'SET') return s.method === 'NEW' ? s.name : s.method === 'PREFIX' ? s.name + name : name + s.name;
  if (s.type === 'CASE') return s.method === 'UPPER' ? name.toUpperCase() : s.method === 'LOWER' ? name.toLowerCase() : name.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  if (s.type === 'STRIP') {
    const set = s.chars.map((c) => CHARS[c]).join('');
    if (!set) return name;
    const out = s.part.includes('START') ? name.replace(RegExp(`^[${set}]+`), '') : name;
    return s.part.includes('END') ? out.replace(RegExp(`[${set}]+$`), '') : out;
  }
  if (s.type === 'REPLACE') {
    if (!s.find) return name;
    const pattern = RegExp(s.regex ? s.find : escape(s.find), s.matchCase ? 'g' : 'gi');
    // Groups are written \1 and \g<name>, as in scripts.
    return name.replace(pattern, (...m) => {
      if (!s.regex || !s.regexReplace) return s.replace;
      const named = typeof m.at(-1) === 'object' ? m.at(-1) : {};
      return s.replace.replace(/\\(\d)|\\g<(\w+)>/g, (_, i, n) => (n !== undefined ? named[n] ?? m[Number(n)] : m[Number(i)]) ?? '');
    });
  }
  return name;
}
export const applySteps = (name, steps) => steps.reduce(applyStep, name);

/** The things a kind means here: [{ name, rename(name) }]. `all`: every one, not only those selected. */
export function renameTargets(ctx, kind, all = false) {
  const { doc } = ctx;
  const obj = activeObject(doc);
  const among = (list, holders = list) => list.map((x) => ({ name: x.name, rename: (name) => { x.name = freeName(holders.filter((y) => y !== x).map((y) => y.name), name); } }));
  const blocks = (list, k = kind) => [...new Set(list)].filter(Boolean).map((x) => ({ name: blockName(k, x), rename: (name) => renameBlock(doc, k, x, name) }));
  const picked = selectedObjects(doc);
  if (kind === 'BONE') { const bones = obj?.type === 'ARMATURE' ? obj.data.bones : []; return bones.flatMap((b, i) => (all || b.sel ? [{ name: b.name, rename: (name) => renameBones(doc, obj.data, new Map([[i, name]])) }] : [])); }
  if (kind === 'NODE') { const s = spaceOf(ctx); if (!s?.graph) return []; const nodes = all ? s.graph.nodes : pickedNodes(doc, s.graph); return nodes.map((n) => ({ name: nodeName(n), rename: (name) => { n.label = name; } })); }
  if (kind === 'SEQUENCE_STRIP') { const strips = doc.sequence?.strips ?? []; return among(all ? strips : strips.filter((s) => s.sel), strips); }
  if (kind === 'ACTION_CLIP') { const strips = doc.objects.flatMap((o) => [o, o.data]).flatMap((x) => allStrips(x?.anim)); return among(all ? strips : strips.filter((s) => s.sel), strips); }
  if (kind === 'ACTION' && !all) return blocks(picked.map((o) => doc.actions.find((a) => a.id === o.anim?.action)));
  if (kind === 'MATERIAL' && !all) return blocks(picked.flatMap((o) => o.materials ?? []).map((id) => doc.materials.find((m) => m.id === id)));
  if (kind === 'COLLECTION' && !all) return blocks([...(ctx.outliner?.selected ?? [])].map((key) => doc.collections.find((c) => key === c.id || key.endsWith(`.${c.id}`) || key === `collection:${c.id}`)).concat(doc.collections.find((c) => c.id === doc.activeCollection && c.parent != null)));
  if (kind === 'SCENE' && !all) return blocks(doc.scenes.filter((s) => s.id === doc.activeScene));
  if (kind === 'TEXT_BLOCK' && !all) return blocks(doc.texts.filter((x) => x.id === doc.activeText));
  if (kind === 'OBJECT') return blocks(all ? ID_KINDS.OBJECT.list(doc) : picked);
  // The data of objects: the same data on many objects once.
  if (DATA_KINDS[kind]) { const list = ID_KINDS[kind].list(doc); return blocks(all ? list : list.filter((x) => picked.some((o) => o.data === x.data))); }
  return ID_KINDS[kind] ? blocks(ID_KINDS[kind].list(doc)) : [];
}
/** Renames, and tells how many names changed. */
export function batchRename(ctx, kind, all, steps) {
  if (steps.some(stepError)) return -1;
  let n = 0;
  for (const x of renameTargets(ctx, kind, all)) { const next = applySteps(x.name, steps); if (next && next !== x.name) { x.rename(next); n++; } }
  return n;
}
