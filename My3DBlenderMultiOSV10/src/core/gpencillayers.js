// The layers of a drawing as a tree, and what one does to them: adding, moving, grouping, merging, showing, locking, masking, and their frames.
import { freeName, groupNamed, groupsAbove, layerOpen, layerTree, ownStyle } from './gpencildata.js';
import { LAYER_LOOK } from './gpencillook.js';
import { keysOf, strokesAt } from './gpencil.js';
import { radiusAt, setRadii, strengthAt } from './gpencilstroke.js';
import { drawingFrame } from './gpenciledit.js';

// ─────────────── the tree
/** Layers and groups as they lie in one another: { children }, the lowest first; a child is { layer } or { group, children }. */
export function treeOf(data, name = '') { return { children: layerTree(data, name).reverse().map((r) => (r.layer ? { layer: r.layer } : { group: r.group, children: treeOf(data, r.group.name).children })) }; }
/** Writes a tree back: the pile of layers, and which group each is in. The active layer stays the same one. */
export function writeTree(data, root) {
  const active = data.layers[data.activeLayer];
  const [layers, groups] = [[], []];
  const walk = (node, parent) => {
    const mine = [];
    for (const c of node.children) {
      if (c.layer) { if (parent) c.layer.group = parent; else delete c.layer.group; layers.push(c.layer); continue; }
      if (parent) c.group.parent = parent; else delete c.group.parent;
      const before = layers.length;
      const inner = walk(c, c.group.name);
      if (layers.length > before) delete c.group.at; else c.group.at = before - 1;
      mine.unshift(c.group, ...inner);
    }
    return mine;
  };
  groups.push(...walk(root, ''));
  data.layers = layers;
  if (groups.length) data.layerGroups = groups; else delete data.layerGroups;
  data.activeLayer = Math.max(0, layers.indexOf(active));
}
/** The node of a layer or group, with the list it lies in: { node, list, at, parent }. */
export function findNode(root, what, parent = null) {
  for (const [at, node] of root.children.entries()) {
    if (node.layer === what || node.group === what) return { node, list: root.children, at, parent };
    const found = node.children && findNode(node, what, node);
    if (found) return found;
  }
  return null;
}
export const activeGroup = (data) => (data.activeGroup ? groupNamed(data, data.activeGroup) : null);
/** The active layer: none while a group is the active one. */
export const activeLayerOf = (data) => (activeGroup(data) ? null : data.layers[data.activeLayer] ?? null);
export function activate(data, node) {
  if (node && data.layers.includes(node)) { data.activeLayer = data.layers.indexOf(node); delete data.activeGroup; } else if (node) data.activeGroup = node.name; else delete data.activeGroup;
}

/** A place for something new: above the active layer, or on top inside the active group. */
function insert(data, made) {
  const root = treeOf(data);
  const what = activeGroup(data) ?? data.layers[data.activeLayer];
  const at = what && findNode(root, what);
  if (!at) root.children.push(made); else if (at.node.group) at.node.children.push(made); else at.list.splice(at.at + 1, 0, made);
  writeTree(data, root);
  activate(data, made.layer ?? made.group);
}
/** A new layer. When others change over time it does too, from the frame it was made at. */
export function addLayer(data, name, frame) {
  const keyed = data.layers.some((l) => l.keyed);
  const layer = { name: freeName(data, name || 'Layer'), hide: false, color: [0, 0, 0], strokes: [], ...(keyed ? { keyed: true, blanks: [frame] } : {}) };
  insert(data, { layer });
  return layer;
}
export function addGroup(data, name) {
  const group = { name: freeName(data, name || 'Group') };
  insert(data, { group, children: [] });
  return group;
}
export function duplicateLayer(data, layer, empty) {
  const copy = structuredClone(layer);
  copy.name = freeName(data, layer.name);
  if (empty) { copy.strokes = []; if (layer.keyed) copy.blanks = keysOf(layer); }
  insert(data, { layer: copy });
  return copy;
}
/** What is active once something has gone: what lay below it, above it, or the group it was in. */
const heir = ({ list, at, parent }) => { const n = list[at - 1] ?? list[at + 1] ?? parent; return n ? n.layer ?? n.group : null; };
function forget(data, names) { for (const l of data.layers) if (l.masks) { l.masks = l.masks.filter((m) => !names.includes(m.layer)); if (!l.masks.length) { delete l.masks; delete l.activeMask; } else if (l.activeMask >= l.masks.length) l.activeMask = l.masks.length - 1; } }
export function removeNode(data, what, keep = false) {
  const root = treeOf(data);
  const at = findNode(root, what);
  const next = keep && at.node.children?.length ? at.node.children.at(-1) : null;
  const to = next ? next.layer ?? next.group : heir(at);
  const gone = [];
  const names = (n) => { if (n.layer) gone.push(n.layer.name); else n.children.forEach(names); };
  if (!keep) names(at.node);
  at.list.splice(at.at, 1, ...(keep ? at.node.children ?? [] : []));
  writeTree(data, root);
  forget(data, gone);
  activate(data, to);
}
export const siblings = (data, what) => findNode(treeOf(data), what)?.list.length ?? 0;
export function moveNode(data, what, up) {
  const root = treeOf(data);
  const { list, at } = findNode(root, what);
  const to = at + (up ? 1 : -1);
  if (to >= 0 && to < list.length) [list[at], list[to]] = [list[to], list[at]];
  writeTree(data, root);
}
/** Puts a layer or group above, below or inside another (`where` ABOVE, BELOW, INTO), or at the top of all with none. A group never goes into itself. */
export function placeNode(data, what, other, where) {
  if (what === other) return false;
  const root = treeOf(data);
  const from = findNode(root, what);
  if (other && from.node.children && findNode(from.node, other)) return false;
  from.list.splice(from.at, 1);
  if (!other) root.children.push(from.node);
  else {
    const to = findNode(root, other);
    if (where === 'INTO' && to.node.children) to.node.children.push(from.node); else to.list.splice(to.at + (where === 'BELOW' ? 0 : 1), 0, from.node);
  }
  writeTree(data, root);
  return true;
}

// ─────────────── merging
const LOOK = ['color', 'opacity', 'tintColor', 'tintFactor', 'thickness', 'radiusOffset', 'fill', 'fillColor', ...Object.keys(LAYER_LOOK)];
/**
 * Puts layers together into one, at every frame any of them has. Strokes without a material take what their layer gave them along as one, when
 * the layers do not look alike. `newMaterial(style)` → slot.
 */
export function mergeLayers(data, layers, name, newMaterial) {
  const looks = new Set(layers.filter((l) => l.strokes.some((s) => s.material == null)).map((l) => JSON.stringify(LOOK.map((k) => l[k] ?? null))));
  if (looks.size > 1) for (const l of layers) keepLook(l, newMaterial);
  const out = { ...layers[0], name, strokes: [] };
  delete out.blanks;
  delete out.keyed;
  const keyed = layers.filter((l) => l.keyed);
  if (!keyed.length) { out.strokes = layers.flatMap((l) => l.strokes); return out; }
  const still = layers.some((l) => !l.keyed && l.strokes.length);
  const frames = [...new Set([...(still ? [Math.min(1, ...keyed.flatMap(keysOf))] : []), ...keyed.flatMap(keysOf)])].sort((a, b) => a - b);
  const used = new Set();
  const blanks = [];
  for (const f of frames) {
    const strokes = layers.flatMap((l) => strokesAt(l, f));
    if (!strokes.length) blanks.push(f);
    for (const s of strokes) { const t = used.has(s) ? structuredClone(s) : s; used.add(s); out.strokes.push(t === s ? Object.assign(s, { frame: f }) : { ...t, frame: f }); }
  }
  out.keyed = true;
  if (blanks.length) out.blanks = blanks;
  return out;
}
/** Gives the strokes of a layer a material that looks as the layer does. */
export function keepLook(layer, newMaterial) {
  const bare = layer.strokes.filter((s) => s.material == null && !s.area);
  if (!layer.strokes.some((s) => s.material == null)) return;
  const look = Object.fromEntries(Object.keys(LAYER_LOOK).filter((k) => layer[k] !== undefined).map((k) => [k, structuredClone(layer[k])]));
  if (bare.length) { const slot = newMaterial(layer.name, { ...look, color: [...(layer.color ?? [0, 0, 0])], ...(layer.fill ? { showFill: true } : {}), ...(layer.fillColor ? { fillColor: [...layer.fillColor] } : {}) }); for (const s of bare) s.material = slot; }
  const areas = new Map();
  for (const s of layer.strokes) if (s.material == null) { const c = [...(s.fillColor ?? layer.fillColor ?? [0.8, 0.8, 0.8])]; const key = c.join(); if (!areas.has(key)) areas.set(key, newMaterial(layer.name, { showStroke: false, showFill: true, fillColor: c })); s.material = areas.get(key); }
  for (const s of layer.strokes) {
    if ((layer.thickness ?? 1) !== 1) setRadii(s, s.points.map((_, i) => radiusAt(s, i) * layer.thickness));
    if ((layer.opacity ?? 1) < 1) s.strength = s.points.map((_, i) => strengthAt(s, i) * layer.opacity);
  }
  for (const k of ['thickness', 'opacity']) delete layer[k];
}
export function mergeInto(data, mode, newMaterial) {
  const root = treeOf(data);
  const swap = (gone, name) => { for (const l of data.layers) for (const m of l.masks ?? []) if (gone.includes(m.layer)) m.layer = name; for (const l of data.layers) if (l.masks) l.masks = l.masks.filter((m, i) => m.layer !== l.name && l.masks.findIndex((x) => x.layer === m.layer) === i); };
  if (mode === 'ALL') {
    if (data.layers.length < 1) return false;
    const was = data.layers.map((l) => l.name);
    const one = mergeLayers(data, [...data.layers], 'Layer', newMaterial);
    delete one.masks;
    data.activeLayer = 0;
    delete data.activeGroup;
    writeTree(data, { children: [{ layer: one }] });
    return was.length > 0;
  }
  if (mode === 'GROUP') {
    const group = activeGroup(data);
    const layers = group && data.layers.filter((l) => groupsAbove(data, l).includes(group));
    if (!layers?.length) return false;
    const at = findNode(root, group);
    const one = mergeLayers(data, layers, group.name, newMaterial);
    at.list.splice(at.at, 1);
    at.list.push({ layer: one });
    writeTree(data, root);
    swap(layers.map((l) => l.name), one.name);
    activate(data, one);
    return true;
  }
  const layer = activeLayerOf(data);
  const at = layer && findNode(root, layer);
  const below = at?.list[at.at - 1]?.layer;
  if (!below) return false;
  const one = mergeLayers(data, [below, layer], below.name, newMaterial);
  at.list.splice(at.at - 1, 2, { layer: one });
  writeTree(data, root);
  swap([layer.name], one.name);
  activate(data, one);
  return true;
}

// ─────────────── showing and locking
export function hideNodes(data, unselected) {
  const active = activeGroup(data) ?? data.layers[data.activeLayer];
  if (!active) return false;
  if (!unselected) { active.hide = true; return true; }
  const spared = new Set([active, ...groupsAbove(data, active)]);
  for (const n of [...data.layers, ...(data.layerGroups ?? [])]) if (!spared.has(n) && !groupsAbove(data, n).includes(active)) n.hide = true;
  return true;
}
export function isolateLayer(data, show) {
  const active = activeLayerOf(data);
  const others = data.layers.filter((l) => l !== active);
  if (others.some((l) => !l.lock || (show && !l.hide))) {
    for (const l of others) { l.lock = true; if (show) l.hide = true; }
    delete active.lock;
    if (show) active.hide = false;
    return;
  }
  for (const l of data.layers) { delete l.lock; if (show) l.hide = false; }
}
export function setOf(nodes, key, on) { for (const n of nodes) if (on) n[key] = true; else if (key === 'hide') n.hide = false; else delete n[key]; }

// ─────────────── masks
export function addMask(layer, name) { (layer.masks ??= []).push({ layer: name }); layer.activeMask = layer.masks.length - 1; }

// ─────────────── frames
/** A layer that shows the same at all times begins to change over it. */
export function makeKeyed(layer, frame) {
  if (layer.keyed) return;
  layer.keyed = true;
  for (const s of layer.strokes) s.frame = frame;
  delete layer.blanks;
}
/** The frame the drawing seen at `frame` was made at; null when there is none yet. */
export const keyAt = (layer, frame) => keysOf(layer).findLast((f) => f <= frame) ?? null;
export function dropFrame(layer, key) {
  layer.strokes = layer.strokes.filter((s) => (s.frame ?? 0) !== key);
  if (layer.blanks) { layer.blanks = layer.blanks.filter((f) => f !== key); if (!layer.blanks.length) delete layer.blanks; }
  for (const k of ['breakdowns', 'selFrames']) if (layer[k]) { layer[k] = layer[k].filter((f) => f !== key); if (!layer[k].length) delete layer[k]; }
}
export function deleteShown(layer, frame) {
  if (!layer.keyed) { if (!layer.strokes.length) return false; layer.strokes = []; return true; }
  const key = keyAt(layer, frame);
  if (key == null) return false;
  dropFrame(layer, key);
  return true;
}
export function duplicateFrame(layer, frame, first) {
  if (!layer.keyed) { if (frame <= first) return false; makeKeyed(layer, first); }
  const key = keyAt(layer, frame);
  if (key == null || key === frame) return false;
  const strokes = strokesAt(layer, frame);
  if (strokes.length) layer.strokes.push(...structuredClone(strokes).map((s) => ({ ...s, frame }))); else (layer.blanks ??= []).push(frame);
  return true;
}
export function blankFrame(layer, frame, duration, first) {
  if (!layer.keyed) { if (layer.strokes.length && frame > first) makeKeyed(layer, first); else if (!layer.strokes.length) makeKeyed(layer, frame); else return false; }
  const keys = keysOf(layer);
  if (keys.includes(frame)) return false;
  (layer.blanks ??= []).push(frame);
  if (duration > 0 && !keys.some((f) => f > frame && f <= frame + duration)) layer.blanks.push(frame + duration);
  return true;
}
const drawn = (layer, f) => JSON.stringify(layer.strokes.filter((s) => (s.frame ?? 0) === f).map(({ frame, sel, begun, times, ...s }) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))));
/** Frames whose drawing is the one before it again go. `only`: just those of these. */
export function dropRepeats(layer, only = null) {
  if (!layer.keyed) return 0;
  let n = 0;
  let last = null;
  for (const f of keysOf(layer)) { const now = drawn(layer, f); if (now === last && (!only || only.includes(f))) { dropFrame(layer, f); n++; } else last = now; }
  return n;
}
export { drawingFrame, layerOpen, ownStyle };
