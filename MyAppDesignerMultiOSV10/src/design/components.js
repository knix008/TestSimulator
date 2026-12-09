// Components, instances and variants: making components from layers, placing instances, detaching,
// swapping (overrides follow by layer name), combining components as variants, component properties
// (boolean, text, instance swap) and libraries shared between files.
import { ancestors, childrenOf, clone, cloneWithNewIds, createNode, findNode, instancesOf, locate, newId, uniqueName, variantAxes, variantName, variantProps, walk } from './model.js';
import { findParentSet, splitRef } from './resolve.js';

export const PROPERTY_TYPES = ['boolean', 'text', 'instanceSwap', 'variant'];

/**
 * Makes a component from layers. One frame or group becomes the component itself (keeping its id, so
 * prototype links stay); several layers are wrapped in a new component at their place.
 */
export function createComponent(doc, ids) {
  const found = ids.map((id) => locate(doc, id)).filter(Boolean);
  if (!found.length) return null;
  if (found.length === 1 && ['FRAME', 'GROUP'].includes(found[0].node.type)) {
    const node = found[0].node;
    const wasGroup = node.type === 'GROUP';
    node.type = 'COMPONENT';
    const defaults = createNode('COMPONENT');
    for (const key of ['layoutMode', 'itemSpacing', 'counterAxisSpacing', 'padding', 'primaryAxisAlign', 'counterAxisAlign', 'layoutWrap', 'layoutGrids', 'cornerRadius', 'clipsContent']) if (node[key] === undefined) node[key] = clone(defaults[key]);
    if (wasGroup) node.fills = [];
    node.description = node.description ?? '';
    node.propertyDefs = node.propertyDefs ?? {};
    return node;
  }
  // Wrap: the component sits where the layers were, in the first one's parent.
  const first = found[0];
  const siblings = first.parent ? first.parent.children : first.page.children;
  const sameParent = found.filter((f) => f.parent === first.parent);
  const minX = Math.min(...sameParent.map((f) => f.node.x));
  const minY = Math.min(...sameParent.map((f) => f.node.y));
  const maxX = Math.max(...sameParent.map((f) => f.node.x + f.node.width));
  const maxY = Math.max(...sameParent.map((f) => f.node.y + f.node.height));
  const comp = createNode('COMPONENT', { name: uniqueName(siblings, 'Component'), x: minX, y: minY, width: maxX - minX, height: maxY - minY, fills: [] });
  const at = Math.min(...sameParent.map((f) => f.index));
  for (const f of [...sameParent].sort((a, b) => b.index - a.index)) siblings.splice(f.index, 1);
  for (const f of [...sameParent].sort((a, b) => a.index - b.index)) { f.node.x -= minX; f.node.y -= minY; comp.children.push(f.node); }
  siblings.splice(at, 0, comp);
  return comp;
}

/** Each layer becomes its own component (Create multiple components). */
export const createComponents = (doc, ids) => ids.map((id) => createComponent(doc, [id])).filter(Boolean);

/** A new instance of a component (not yet placed). */
export function createInstance(doc, mainId, props = {}) {
  const main = findNode(doc, mainId) ?? (doc.libraries ?? []).flatMap((l) => l.components ?? []).find((c) => c.id === mainId);
  if (!main) return null;
  const set = findParentSet(doc, mainId);
  return createNode('INSTANCE', { name: set ? set.name : main.name, mainId, width: main.width, height: main.height, fills: [], ...props });
}

/**
 * Detaches an instance: the resolved layer (resolve.js) becomes plain layers with new ids in place of
 * the instance. Nested instances stay instances.
 */
export function detachInstance(doc, instanceId, resolved) {
  const at = locate(doc, instanceId);
  if (!at || at.node.type !== 'INSTANCE' || !resolved) return null;
  const frame = stripResolved(resolved, true);
  frame.type = 'FRAME';
  frame.id = at.node.id;
  for (const key of ['mainId', 'overrides', 'propValues']) delete frame[key];
  const list = at.parent ? at.parent.children : at.page.children;
  list[at.index] = frame;
  return frame;
}

/** A resolved layer back to a stored one: no _fields, new ids inside, nested instances kept as references. */
function stripResolved(node, top = false) {
  const out = {};
  for (const [k, v] of Object.entries(node)) if (!k.startsWith('_') && k !== 'children') out[k] = clone(v);
  if (!top) out.id = newId();
  if (node.type === 'INSTANCE' && !top) {
    // A nested instance stays an instance with the overrides it was drawn with.
    delete out.children;
    out.mainId = node._main ?? node.mainId;
    return out;
  }
  delete out.propRefs;
  if (node.children) out.children = node.children.map((c) => stripResolved(c));
  return out;
}

// ───────────────────────── swapping

/** "Card/Header/Title"-style path of a layer inside a component, by names. */
function namePaths(root) {
  const map = new Map();
  const visit = (n, prefix) => {
    for (const c of childrenOf(n)) {
      const p = prefix ? `${prefix}/${c.name}` : c.name;
      if (!map.has(c.id)) map.set(c.id, p);
      visit(c, p);
    }
  };
  visit(root, '');
  return map;
}

/**
 * Points an instance at another component. Overrides follow layers with the same name path, so
 * text typed into "Label" stays when a button swaps from Primary to Secondary.
 */
export function swapInstance(doc, instance, newMainId) {
  const oldMain = findNode(doc, instance.mainId) ?? (doc.libraries ?? []).flatMap((l) => l.components ?? []).find((c) => c.id === instance.mainId);
  const newMain = findNode(doc, newMainId) ?? (doc.libraries ?? []).flatMap((l) => l.components ?? []).find((c) => c.id === newMainId);
  if (!newMain) return false;
  const next = {};
  if (oldMain && instance.overrides) {
    const oldPaths = namePaths(oldMain);
    const byPath = new Map([...namePaths(newMain).entries()].map(([id, p]) => [p, id]));
    for (const [key, patch] of Object.entries(instance.overrides)) {
      if (key === '') { const { mainId, ...rest } = patch; if (Object.keys(rest).length) next[''] = rest; continue; }
      const [head, ...tail] = key.split('/');
      const p = oldPaths.get(head);
      const target = p ? byPath.get(p) : null;
      if (target) next[[target, ...tail].join('/')] = patch;
    }
  }
  instance.overrides = next;
  instance.mainId = newMainId;
  // A size the user never changed follows the new component.
  if (oldMain && Math.abs(instance.width - oldMain.width) < 0.01 && Math.abs(instance.height - oldMain.height) < 0.01) { instance.width = newMain.width; instance.height = newMain.height; }
  // Variant choices no longer apply to a component outside the set.
  return true;
}

/** Changes one variant property of an instance: finds the matching variant and swaps to it. */
export function setVariant(doc, instance, property, value) {
  const set = findParentSet(doc, instance.mainId);
  if (!set) return false;
  const current = findNode(doc, instance.mainId);
  const want = { ...variantProps(current?.name), [property]: value };
  const variants = childrenOf(set).filter((c) => c.type === 'COMPONENT');
  let best = null; let score = -1;
  for (const v of variants) {
    const p = variantProps(v.name);
    const s = Object.entries(want).reduce((acc, [k, val]) => acc + (p[k] === val ? (k === property ? 100 : 1) : 0), 0);
    if (s > score) { score = s; best = v; }
  }
  if (!best || best.id === instance.mainId) return false;
  return swapInstance(doc, instance, best.id);
}

// ───────────────────────── variants

/**
 * Puts components into one component set (Combine as variants). They keep their ids; names become
 * "Property 1=Default", "Property 1=Variant 2" … unless already in property form.
 */
export function combineAsVariants(doc, ids) {
  const found = ids.map((id) => locate(doc, id)).filter((f) => f?.node.type === 'COMPONENT');
  if (found.length < 1) return null;
  const first = found[0];
  const siblings = first.parent ? first.parent.children : first.page.children;
  const pad = 20;
  const minX = Math.min(...found.map((f) => f.node.x));
  const minY = Math.min(...found.map((f) => f.node.y));
  const set = createNode('COMPONENT_SET', { name: uniqueName(siblings, first.node.name.split('=').pop().trim() || 'Component'), x: minX - pad, y: minY - pad });
  const at = first.index;
  for (const f of [...found].sort((a, b) => (a.parent === b.parent ? b.index - a.index : 0))) {
    const list = f.parent ? f.parent.children : f.page.children;
    list.splice(list.indexOf(f.node), 1);
  }
  let i = 0;
  for (const f of found) {
    const c = f.node;
    if (!Object.keys(variantProps(c.name)).length) c.name = variantName({ 'Property 1': i === 0 ? 'Default' : `Variant ${i + 1}` });
    i += 1;
    set.children.push(c);
  }
  arrangeVariants(set, pad);
  siblings.splice(Math.min(at, siblings.length), 0, set);
  return set;
}

/** Lays variants out in a grid inside their set and fits the set around them. */
export function arrangeVariants(set, pad = 20) {
  const kids = childrenOf(set);
  if (!kids.length) return set;
  const gap = 20;
  const cols = Math.ceil(Math.sqrt(kids.length));
  let x = pad; let y = pad; let rowH = 0; let maxW = 0;
  kids.forEach((c, i) => {
    if (i && i % cols === 0) { x = pad; y += rowH + gap; rowH = 0; }
    c.x = x; c.y = y;
    x += c.width + gap;
    rowH = Math.max(rowH, c.height);
    maxW = Math.max(maxW, x - gap);
  });
  set.width = maxW + pad;
  set.height = y + rowH + pad;
  return set;
}

/** Adds a variant: a copy of a variant with a new value for the first property. */
export function addVariant(doc, set, fromId = null) {
  const base = childrenOf(set).find((c) => c.id === fromId) ?? childrenOf(set).at(-1);
  if (!base) return null;
  const { node } = cloneWithNewIds(base);
  const props = variantProps(base.name);
  const axes = variantAxes(set);
  const key = axes[0]?.name ?? 'Property 1';
  const taken = new Set(childrenOf(set).map((c) => variantProps(c.name)[key]));
  let k = 2; while (taken.has(`Variant ${k}`)) k += 1;
  node.name = variantName({ ...props, [key]: `Variant ${k}` });
  node.propertyDefs = {};
  set.children.push(node);
  arrangeVariants(set);
  return node;
}

/** Renames a variant property (and its values in every variant name). */
export function renameVariantProperty(set, from, to, valueMap = {}) {
  for (const v of childrenOf(set)) {
    const props = variantProps(v.name);
    if (!(from in props)) continue;
    const entries = Object.entries(props).map(([k, val]) => (k === from ? [to, valueMap[val] ?? val] : [k, val]));
    v.name = variantName(Object.fromEntries(entries));
  }
}

/** The choices an instance shows for its set: [{ name, values, value }]. */
export function instanceVariantChoices(doc, instance) {
  const set = findParentSet(doc, instance.mainId);
  if (!set) return [];
  const current = variantProps(findNode(doc, instance.mainId)?.name);
  return variantAxes(set).map((a) => ({ ...a, value: current[a.name] ?? a.values[0] }));
}

// ───────────────────────── component properties

/** Adds a property to a component (or set): { id, name, type, default, preferred }. */
export function addProperty(owner, type, name, value) {
  owner.propertyDefs = owner.propertyDefs ?? {};
  const id = `${name.replace(/[^\w ]/g, '').trim() || 'Property'}#${newId().slice(-4)}`;
  const defaults = { boolean: true, text: name, instanceSwap: null };
  owner.propertyDefs[id] = { name, type, default: value ?? defaults[type] ?? null };
  return id;
}

export function removeProperty(owner, propId) {
  delete owner.propertyDefs?.[propId];
  walk(owner, (n) => { for (const [field, id] of Object.entries(n.propRefs ?? {})) if (id === propId) delete n.propRefs[field]; });
}

/** Links a layer's field (characters / visible / mainId) to a property of its component. */
export function bindProperty(layer, field, propId) {
  layer.propRefs = layer.propRefs ?? {};
  if (propId) layer.propRefs[field] = propId; else delete layer.propRefs[field];
}

/** The component that owns properties for a layer inside it (its set for variants). */
export function propertyOwner(doc, layerId) {
  const node = findNode(doc, layerId);
  if (!node) return null;
  if (node.type === 'COMPONENT_SET') return node;
  const chain = [...ancestors(doc, layerId), node];
  const at = chain.map((n) => n.type).lastIndexOf('COMPONENT');
  if (at < 0) return null;
  return chain[at - 1]?.type === 'COMPONENT_SET' ? chain[at - 1] : chain[at];
}

/** Properties an instance shows: its main component's, or its set's, with the current values. */
export function instanceProperties(doc, instance) {
  const main = findNode(doc, instance.mainId) ?? (doc.libraries ?? []).flatMap((l) => l.components ?? []).find((c) => c.id === instance.mainId);
  if (!main) return [];
  const set = findParentSet(doc, instance.mainId);
  const defs = { ...(set?.propertyDefs ?? {}), ...(main.propertyDefs ?? {}) };
  return Object.entries(defs).map(([id, def]) => ({ id, ...def, value: instance.propValues?.[id] ?? def.default }));
}

// ───────────────────────── the main component of a reference

/** For a selected layer (by reference), the stored instance and main component involved. */
export function instanceOfRef(doc, ref) {
  const { id } = splitRef(ref);
  const node = findNode(doc, id);
  return node?.type === 'INSTANCE' ? node : null;
}

/** Pushes an instance's overrides into its main component (Push changes to main) and clears them. */
export function pushOverridesToMain(doc, instance) {
  const main = findNode(doc, instance.mainId);
  if (!main) return false;
  const byId = new Map();
  walk(main, (n) => { byId.set(n.id, n); });
  for (const [key, patch] of Object.entries(instance.overrides ?? {})) {
    if (key.includes('/')) continue;
    const target = key === '' ? main : byId.get(key);
    if (!target) continue;
    const { mainId, propValues, ...rest } = patch;
    Object.assign(target, clone(rest));
  }
  instance.overrides = {};
  return true;
}

/** Counts of instances per component (Assets panel). */
export const instanceCount = (doc, mainId) => instancesOf(doc, mainId).length;

// ───────────────────────── libraries

/**
 * A library made from this document: its components (with sets' variant names) and styles, to be
 * enabled in other files. Components keep their ids so instances can find them.
 */
export function publishLibrary(doc) {
  const comps = [];
  walk(doc, (n, parent) => {
    if (n.type !== 'COMPONENT') return;
    const copy = clone(n);
    if (parent?.type === 'COMPONENT_SET') { copy.setName = parent.name; copy.setId = parent.id; copy.setPropertyDefs = clone(parent.propertyDefs ?? {}); }
    comps.push(copy);
  });
  // The pictures the components (and paint styles) show travel with them.
  const images = {};
  const take = (paints) => { for (const p of paints ?? []) if (p?.type === 'image' && p.imageId && doc.images?.[p.imageId]) images[p.imageId] = doc.images[p.imageId]; };
  for (const c of comps) walk(c, (n) => { take(n.fills); take(n.strokes); });
  for (const st of Object.values(doc.styles ?? {})) if (st.type === 'paint') take(st.value);
  return { id: doc.id, name: doc.name, published: new Date().toISOString(), components: comps, styles: clone(doc.styles ?? {}), variables: clone(doc.variables ?? { collections: [], vars: {} }), images };
}

/** Enables (or updates) a library in a document. Returns the number of components that changed. */
export function enableLibrary(doc, library) {
  doc.libraries = doc.libraries ?? [];
  const at = doc.libraries.findIndex((l) => l.id === library.id);
  let changed = library.components.length;
  // The pictures join the document's own (kept once); the stored library holds only references.
  const { images: _images, ...stored } = clone(library);
  if (at >= 0) {
    const old = doc.libraries[at];
    changed = library.components.filter((c) => JSON.stringify(c) !== JSON.stringify(old.components.find((o) => o.id === c.id))).length;
    doc.libraries[at] = stored;
  } else doc.libraries.push(stored);
  doc.images = { ...(library.images ?? {}), ...(doc.images ?? {}) };
  return changed;
}

export function disableLibrary(doc, libraryId) {
  doc.libraries = (doc.libraries ?? []).filter((l) => l.id !== libraryId);
}
