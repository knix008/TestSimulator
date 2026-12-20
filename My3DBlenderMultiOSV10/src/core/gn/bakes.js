// Bakes of zones and Bake nodes: where they are kept, how they are made, and how they go. A modifier holds them in `bakes`,
// by the place of the node in the tree: { [path]: { mode, target, directory, custom, start, end, frames } }. `frames` says the bake is there:
// { [frame]: base64 } when it is packed in the document, a list of frames when its files are in `directory`.
import { toBytes, fromBytes } from '../bytes64.js';
import { deflateZlib } from '../packers.js';
import { inflateZlib } from '../inflate.js';
import { decodeValues, encodeValues } from './states.js';
import { fileOf, forgetFile, putFile } from './files.js';

export const BAKE_NODES = { SIM_OUTPUT: 'SIMULATION', BAKE: 'BAKE' };
export const bakeDefaults = () => ({ mode: 'ANIMATION', target: 'PACKED', directory: '', custom: false, start: 1, end: 250 });
export const isBaked = (bake) => Boolean(bake?.frames);
export const framesOf = (bake) => (Array.isArray(bake.frames) ? bake.frames : Object.keys(bake.frames).map(Number)).slice().sort((a, b) => a - b);
/** The file of one frame of a bake on disk. */
export const bakeFile = (bake, path, frame) => `${bake.directory.replace(/[\\/]+$/, '')}/${path.replace(/^\//, '').replace(/[^\w-]+/g, '_')}_${String(frame).padStart(6, '0')}.gnbake`;

const opened = new WeakMap(); // frames → Map(frame → values)
/** What a bake has for a frame: that frame's values, or those of the last one before it. null while the files are on their way. */
export function bakedValues(bake, path, frame, warn = () => {}, doc = null) {
  const all = framesOf(bake); if (!all.length) return null;
  let at = all[0]; for (const f of all) if (f <= frame) at = f;
  let kept = opened.get(bake.frames); if (!kept) opened.set(bake.frames, kept = new Map());
  if (kept.has(at)) return kept.get(at);
  let bytes = null;
  if (Array.isArray(bake.frames)) {
    const file = fileOf(bakeFile(bake, path, at), doc); if (!file) return null;
    if (!file.bytes) { warn(`The bake cannot be read: ${file.error}`); return null; }
    bytes = file.bytes;
  } else bytes = fromBytes(bake.frames[at]);
  let values; try { values = decodeValues(inflateZlib(bytes)); } catch (error) { warn(`The bake cannot be read: ${error.message}`); return null; }
  kept.set(at, values); if (kept.size > 24) kept.delete(kept.keys().next().value);
  return values;
}

/** Every node of a tree that can be baked: [{ path, node, kind }]. Those inside zones cannot. */
export function bakeables(graph, path = '') {
  const out = [];
  const inside = insideZones(graph);
  for (const node of graph?.nodes ?? []) {
    if (inside.has(node.id)) continue;
    if (BAKE_NODES[node.type]) out.push({ path: `${path}/${node.id}`, node, kind: BAKE_NODES[node.type] });
    else if (node.type === 'GROUP' && node.group?.graph) out.push(...bakeables(node.group.graph, `${path}/${node.id}`));
  }
  return out;
}
/** Nodes in the rounds of a zone: fed by its start and leading to its end. */
function insideZones(graph) {
  const out = new Set(); if (!graph) return out;
  const pairs = { REPEAT_INPUT: 'REPEAT_OUTPUT', SIM_INPUT: 'SIM_OUTPUT', FOREACH_GEOMETRY_ELEMENT_INPUT: 'FOREACH_GEOMETRY_ELEMENT_OUTPUT', CLOSURE_INPUT: 'CLOSURE_OUTPUT' };
  const walk = (from, next) => { const seen = new Set(); const stack = [from]; while (stack.length) { const id = stack.pop(); for (const l of graph.links) { if (l.muted) continue; const [a, b] = next ? [l.from, l.to] : [l.to, l.from]; if (a === id && !seen.has(b)) { seen.add(b); stack.push(b); } } } return seen; };
  for (const node of graph.nodes) {
    const type = pairs[node.type]; if (!type) continue;
    const after = walk(node.id, true); const ends = graph.nodes.filter((x) => x.type === type && (node.values?.paired_output ? x.id === node.values.paired_output : after.has(x.id)));
    for (const end of ends.slice(0, 1)) { const before = walk(end.id, false); for (const id of after) if (before.has(id)) out.add(id); }
  }
  return out;
}

let sink = null; // the bake being made: { modifier, paths, put(path, values) }
/** Called by a node with what it gives at this frame. */
export function offer(run, path, values) { if (sink && sink.modifier === run.ctx.modifier && sink.paths.has(path)) sink.put(path, values); }
export const isBaking = (run) => Boolean(sink && sink.modifier === run.ctx.modifier);

/**
 * Makes bakes, frame by frame. `modifier`: the one that holds them; `paths`: which; `goTo(frame)`: takes the scene to a frame and evaluates the modifier there.
 * `range`: [first, last]. Yields after every frame how far it is. Gives { [path]: { [frame]: bytes } }.
 */
export function* makeBakes({ modifier, paths, range, stillFrame, goTo }) {
  const made = Object.fromEntries(paths.map((p) => [p, {}])); const kept = Object.fromEntries(paths.map((p) => [p, modifier.bakes?.[p]?.frames]));
  for (const p of paths) if (modifier.bakes?.[p]) delete modifier.bakes[p].frames;
  let frame = 0; let done = false;
  try {
    const still = paths.every((p) => modifier.bakes?.[p]?.mode === 'STILL'); const [from, to] = still ? [stillFrame, stillFrame] : range;
    for (frame = from; frame <= to; frame++) {
      const at = frame;
      sink = { modifier, paths: new Set(paths.filter((p) => modifier.bakes?.[p]?.mode !== 'STILL' || at === Math.max(from, Math.min(to, stillFrame)))), put: (p, values) => { made[p][at] = deflateZlib(encodeValues(values)); } };
      goTo(at); sink = null;
      yield (frame - from + 1) / (to - from + 1);
    }
    done = true; return made;
  } finally { sink = null; if (!done) for (const p of paths) if (kept[p]) modifier.bakes[p].frames = kept[p]; }
}
/** Puts finished frames in the document. */
export function packBake(modifier, path, frames) { const bake = modifier.bakes[path]; bake.target = 'PACKED'; bake.frames = Object.fromEntries(Object.entries(frames).map(([f, b]) => [f, toBytes(b)])); return bake; }
/** The files a bake on disk comes to: [path, bytes]. The bake counts once linkBake is called. */
export const bakeFiles = (bake, path, frames) => Object.entries(frames).map(([f, b]) => [bakeFile(bake, path, Number(f)), b]);
export function linkBake(modifier, path, frames) { const bake = modifier.bakes[path]; bake.target = 'DISK'; for (const [file, bytes] of bakeFiles(bake, path, frames)) putFile(file, bytes); bake.frames = Object.keys(frames).map(Number); return bake; }
/** Takes a bake away. Gives the files it had, if it had any. */
export function deleteBake(modifier, path) {
  const bake = modifier.bakes?.[path]; if (!bake?.frames) return [];
  const files = Array.isArray(bake.frames) ? framesOf(bake).map((f) => bakeFile(bake, path, f)) : []; delete bake.frames; files.forEach(forgetFile); return files;
}
/** From the files into the document. Every file must have been read. */
export function packFromDisk(modifier, path, doc = null) {
  const bake = modifier.bakes[path]; const frames = {};
  for (const f of framesOf(bake)) { const file = fileOf(bakeFile(bake, path, f), doc); if (!file?.bytes) throw new Error(`${bakeFile(bake, path, f)}: ${file?.error ?? 'not read yet'}`); frames[f] = file.bytes; }
  return packBake(modifier, path, frames);
}
/** The packed frames as bytes, to be written out. */
export const unpacked = (bake) => Object.fromEntries(Object.entries(bake.frames).map(([f, text]) => [f, fromBytes(text)]));
