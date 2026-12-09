// From the stored document to what is drawn: every layer gets its shared styles, bound variables and
// component property values, instances are expanded from their main component (with the instance's
// overrides, size and nested instances), and each layer learns its place on the page (matrix, box).
//
// Layers inside an instance have a path reference "<instance id>/<main layer id>[/…]" (`_ref`): the
// editor selects them by it and writes their changes as overrides of the outermost instance.
import { childrenOf, clone, findNode, mainComponent, variantProps } from './model.js';
import { IDENTITY, multiply, nodeMatrix, transformedBox } from './geometry.js';
import { fitText, hasAutoLayout, layoutFrame, resizeNode } from './layout.js';
import { applyStyles } from './styles.js';
import { applyBindings, modesFor } from './variables.js';
import { estimateMeasure } from './text.js';

/** Fields an override may change (everything visual; never ids, children or the main component link of the root). */
export const OVERRIDABLE = new Set(['name', 'visible', 'opacity', 'blendMode', 'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'strokeDashes', 'effects', 'cornerRadius', 'cornerRadii',
  'characters', 'fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'textAlignH', 'textAlignV', 'textDecoration', 'textCase', 'spans', 'styleIds', 'bound',
  'mainId', 'propValues', 'interactions', 'control', 'layoutMode', 'itemSpacing', 'padding', 'primaryAxisAlign', 'counterAxisAlign', 'layoutSizingH', 'layoutSizingV', 'width', 'height', 'x', 'y', 'rotation', 'exports', 'isMask', 'clipsContent']);

const MAX_DEPTH = 12;
const TEXT_FIT_KEYS = ['characters', 'fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'textCase', 'spans', 'styleIds'];

/**
 * Resolves the page's layers: [{ …layer, _ref, _m (page matrix), _box (page box), children }].
 * options: measure, runtime (prototype variable values), modes (extra mode choices),
 * variants ({ instance ref: component id } changed by the prototype player).
 */
export function resolvePage(doc, page, options = {}) {
  const ctx = { doc, page, measure: options.measure ?? estimateMeasure, runtime: options.runtime ?? null, variants: options.variants ?? null, cache: new Map() };
  const baseModes = { ...modesFor(page, []), ...(options.modes ?? {}) };
  return page.children.map((n) => resolveNode(n, ctx, { parentMatrix: IDENTITY, modes: baseModes, refPrefix: '', depth: 0, instance: null }));
}

/** Resolves one stored layer subtree on its own (thumbnails, export of a layer, the prototype player). */
export function resolveSubtree(doc, page, node, options = {}) {
  const ctx = { doc, page, measure: options.measure ?? estimateMeasure, runtime: options.runtime ?? null, variants: options.variants ?? null, cache: new Map() };
  const chain = options.chain ?? [];
  const modes = { ...modesFor(page, chain), ...(options.modes ?? {}) };
  return resolveNode(node, ctx, { parentMatrix: options.parentMatrix ?? IDENTITY, modes, refPrefix: options.refPrefix ?? '', depth: 0, instance: null });
}

function resolveNode(node, ctx, state) {
  const modes = node.variableModes ? { ...state.modes, ...node.variableModes } : state.modes;
  if (node.type === 'INSTANCE') return resolveInstance(node, ctx, { ...state, modes });
  const out = { ...node };
  applyStyles(ctx.doc, out);
  if (out.bound) applyBindings(ctx.doc, out, modes, ctx.runtime);
  out._ref = state.refPrefix ? `${state.refPrefix}/${node.id}` : node.id;
  out._instance = state.instance;
  return finish(out, node, ctx, state, modes);
}

function finish(out, node, ctx, state, modes, kids = childrenOf(node)) {
  out._m = multiply(state.parentMatrix, nodeMatrix(out));
  out._box = transformedBox(out._m, out.width ?? 0, out.height ?? 0);
  if (kids.length) out.children = kids.map((c) => resolveNode(c, ctx, { ...state, parentMatrix: out._m, modes }));
  return out;
}

/** The variant to show for an instance whose property choices changed (component sets). */
export function variantFor(doc, mainId, choices) {
  const main = findNode(doc, mainId);
  if (!main) return mainId;
  const set = findParentSet(doc, mainId);
  if (!set) return mainId;
  const want = { ...variantProps(main.name), ...choices };
  const variants = childrenOf(set).filter((c) => c.type === 'COMPONENT');
  const exact = variants.find((v) => { const p = variantProps(v.name); return Object.entries(want).every(([k, val]) => p[k] === val); });
  if (exact) return exact.id;
  // Closest: the most matching properties.
  let best = mainId; let score = -1;
  for (const v of variants) {
    const p = variantProps(v.name);
    const s = Object.entries(want).filter(([k, val]) => p[k] === val).length;
    if (s > score) { score = s; best = v.id; }
  }
  return best;
}

export function findParentSet(doc, componentId) {
  for (const page of doc.pages) {
    const stack = [...page.children];
    while (stack.length) {
      const n = stack.pop();
      if (n.type === 'COMPONENT_SET' && childrenOf(n).some((c) => c.id === componentId)) return n;
      stack.push(...childrenOf(n));
    }
  }
  return null;
}

/** Overrides of an outer instance meant for a nested one ("nested/…" keys without the prefix). */
function overridesFor(overrides, prefix) {
  const out = {};
  for (const [key, patch] of Object.entries(overrides ?? {})) if (key.startsWith(`${prefix}/`)) out[key.slice(prefix.length + 1)] = patch;
  return out;
}

function resolveInstance(inst, ctx, state) {
  const ref = state.refPrefix ? `${state.refPrefix}/${inst.id}` : inst.id;
  const rootPatch = inst.overrides?.[''] ?? {};
  const mainId = ctx.variants?.[ref] ?? rootPatch.mainId ?? inst.mainId;
  const main = mainComponent(ctx.doc, mainId);
  if (!main || state.depth > MAX_DEPTH) {
    const missing = { ...inst, type: 'RECTANGLE', fills: [{ type: 'solid', color: '#FCE4EC', opacity: 1, visible: true }], strokes: [{ type: 'solid', color: '#E91E63', opacity: 1, visible: true }], strokeDashes: [4, 3], _missing: true, _ref: ref, _instance: state.instance };
    delete missing.children;
    return finish(missing, inst, ctx, state, state.modes, []);
  }
  // The main component's tree, as a copy, becomes the instance's content.
  const tree = clone(main);
  const props = { ...defaultProps(main), ...(inst.propValues ?? {}), ...(rootPatch.propValues ?? {}) };
  applyComponentProps(ctx.doc, tree, main, props);
  // Overrides by the main layer id (nested instances get theirs passed down below).
  const byId = new Map();
  const index = (n) => { byId.set(n.id, n); for (const c of childrenOf(n)) index(c); };
  index(tree);
  for (const [key, patch] of Object.entries(inst.overrides ?? {})) {
    if (!key || key.includes('/')) continue;
    const target = byId.get(key);
    if (!target) continue;
    Object.assign(target, clone(patch));
    // Changed words take their own room in an auto-sized text (unless the override sets the size).
    if (target.type === 'TEXT' && TEXT_FIT_KEYS.some((k) => k in patch) && !('width' in patch) && !('height' in patch)) fitText(target, ctx.measure);
  }
  for (const [key, patch] of Object.entries(rootPatch)) if (OVERRIDABLE.has(key) && key !== 'mainId' && key !== 'propValues' && !['x', 'y', 'width', 'height', 'rotation'].includes(key)) tree[key] = clone(patch);
  // Nested instances carry the outer instance's overrides for their insides.
  const passDown = (n) => {
    for (const c of childrenOf(n)) {
      if (c.type === 'INSTANCE') {
        const deeper = overridesFor(inst.overrides, c.id);
        c.overrides = { ...(c.overrides ?? {}), ...deeper };
      }
      passDown(c);
    }
  };
  passDown(tree);
  // Instance box: its own position and size; the content follows by constraints / auto layout.
  const sized = tree;
  sized.type = 'INSTANCE';
  sized.id = inst.id;
  sized.mainId = mainId;
  sized.name = inst.name ?? main.name;
  for (const key of ['x', 'y', 'rotation', 'flipX', 'flipY', 'visible', 'locked', 'constraints', 'layoutSizingH', 'layoutSizingV', 'layoutPositioning', 'layoutAlignSelf', 'exports', 'opacity', 'blendMode', 'variableModes']) if (inst[key] !== undefined) sized[key] = clone(inst[key]);
  if (rootPatch.opacity !== undefined) sized.opacity = rootPatch.opacity;
  if (rootPatch.visible !== undefined) sized.visible = rootPatch.visible;
  if (inst.interactions?.length) sized.interactions = clone(inst.interactions);
  if (inst.control) sized.control = clone(inst.control);
  const width = inst.width ?? main.width;
  const height = inst.height ?? main.height;
  if (hasAutoLayout(sized)) {
    // Fixed axes take the instance's size, hugging axes their content.
    if ((sized.layoutSizingH ?? 'fixed') !== 'hug') sized.width = width;
    if ((sized.layoutSizingV ?? 'fixed') !== 'hug') sized.height = height;
    layoutFrame(sized, ctx.measure);
  } else if (Math.abs(width - main.width) > 0.001 || Math.abs(height - main.height) > 0.001) {
    sized.width = main.width;
    sized.height = main.height;
    resizeNode(sized, width, height, { measure: ctx.measure });
  }
  applyStyles(ctx.doc, sized);
  if (sized.bound) applyBindings(ctx.doc, sized, state.modes, ctx.runtime);
  sized._ref = ref;
  sized._instance = state.instance;
  sized._main = mainId;
  sized._componentName = main.name;
  delete sized.propertyDefs;
  delete sized.description;
  const modes = sized.variableModes ? { ...state.modes, ...sized.variableModes } : state.modes;
  sized._m = multiply(state.parentMatrix, nodeMatrix(sized));
  sized._box = transformedBox(sized._m, sized.width ?? 0, sized.height ?? 0);
  const inner = { ...state, parentMatrix: sized._m, modes, refPrefix: ref, depth: state.depth + 1, instance: ref };
  sized.children = childrenOf(tree).map((c) => resolveNode(c, ctx, inner));
  return sized;
}

/** A component's property defaults: { propId: value }. */
export function defaultProps(main) {
  return Object.fromEntries(Object.entries(main.propertyDefs ?? {}).map(([id, def]) => [id, def.default]));
}

/** Writes property values into the copied tree: text, visibility and swapped instances. */
function applyComponentProps(doc, tree, main, values) {
  const visit = (n) => {
    for (const [field, propId] of Object.entries(n.propRefs ?? {})) {
      if (!(propId in values)) continue;
      const v = values[propId];
      if (field === 'characters') n.characters = String(v ?? '');
      else if (field === 'visible') n.visible = Boolean(v);
      else if (field === 'mainId' && n.type === 'INSTANCE' && v) n.mainId = v;
    }
    for (const c of childrenOf(n)) visit(c);
  };
  visit(tree);
}

// ───────────────────────── looking up resolved layers

/** Every resolved layer by its reference. */
export function indexResolved(roots) {
  const map = new Map();
  const visit = (n, parent) => { n._parent = parent; map.set(n._ref, n); for (const c of n.children ?? []) visit(c, n); };
  for (const r of roots) visit(r, null);
  return map;
}

/** Parts of a reference: the stored layer (outermost instance or plain layer) and the path inside it. */
export function splitRef(ref) {
  const parts = String(ref ?? '').split('/');
  return { id: parts[0], path: parts.slice(1).join('/'), inInstance: parts.length > 1 };
}

/**
 * Writes a change to a layer inside an instance as an override of the outermost instance
 * (`patch` = { field: value }). A ref without a path changes the stored layer itself.
 */
export function setOverride(doc, ref, patch) {
  const { id, path } = splitRef(ref);
  const inst = findNode(doc, id);
  if (!inst) return false;
  if (!path) { Object.assign(inst, clone(patch)); return true; }
  inst.overrides = inst.overrides ?? {};
  const allowed = Object.fromEntries(Object.entries(patch).filter(([k]) => OVERRIDABLE.has(k)));
  inst.overrides[path] = { ...(inst.overrides[path] ?? {}), ...clone(allowed) };
  return true;
}

/** Forgets the overrides of an instance (all, or those of one inner layer). */
export function resetOverrides(doc, ref) {
  const { id, path } = splitRef(ref);
  const inst = findNode(doc, id);
  if (!inst?.overrides) return false;
  if (!path) inst.overrides = {};
  else for (const key of Object.keys(inst.overrides)) if (key === path || key.startsWith(`${path}/`)) delete inst.overrides[key];
  return true;
}

/** Whether an inner layer (or the instance) has overrides. */
export function hasOverrides(doc, ref) {
  const { id, path } = splitRef(ref);
  const inst = findNode(doc, id);
  if (!inst?.overrides) return false;
  return path ? Object.keys(inst.overrides).some((k) => k === path || k.startsWith(`${path}/`)) : Object.keys(inst.overrides).length > 0;
}
