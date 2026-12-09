// The design document: pages, each with a tree of layers (frames, groups, shapes, text, components,
// instances …), plus the file's images, styles, variables, comments, versions and libraries.
// Everything is plain JSON, so a document is saved as is (.mapd) and undo keeps snapshots of it.
//
// Coordinates: a layer's x / y are relative to its parent (a page, a frame, a group …), y grows
// downwards, rotation turns the layer about its centre (degrees, clockwise).

export const FORMAT = 'myappdesigner';
export const FORMAT_VERSION = 1;

/** Layer kinds: containers hold children. */
export const TYPES = ['FRAME', 'GROUP', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'BOOLEAN', 'RECTANGLE', 'ELLIPSE', 'LINE', 'ARROW', 'POLYGON', 'STAR', 'VECTOR', 'TEXT', 'SLICE'];
export const CONTAINERS = new Set(['FRAME', 'GROUP', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'BOOLEAN']);
/** Kinds that draw a box with fills, strokes, corner radius and children clipping (frame-like). */
export const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION']);
export const SHAPES = new Set(['RECTANGLE', 'ELLIPSE', 'LINE', 'ARROW', 'POLYGON', 'STAR', 'VECTOR', 'BOOLEAN']);
export const BLEND_MODES = ['normal', 'darken', 'multiply', 'color-burn', 'lighten', 'screen', 'color-dodge', 'overlay', 'soft-light', 'hard-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
export const BOOLEAN_OPS = ['union', 'subtract', 'intersect', 'exclude'];
export const CONSTRAINTS_H = ['left', 'right', 'leftRight', 'center', 'scale'];
export const CONSTRAINTS_V = ['top', 'bottom', 'topBottom', 'center', 'scale'];

let counter = 0;
/** A short unique id (time + counter + random). */
export function newId(prefix = '') {
  counter = (counter + 1) % 1679616;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36).padStart(4, '0')}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
}

export const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// ───────────────────────── paints

export const solid = (color, opacity = 1) => ({ type: 'solid', color, opacity, visible: true });
export const linear = (stops, angle = 90) => ({ type: 'linear', angle, stops, opacity: 1, visible: true });
export const imagePaint = (imageId, scaleMode = 'fill') => ({ type: 'image', imageId, scaleMode, opacity: 1, visible: true, scale: 1, rotation: 0, filters: {} });

// ───────────────────────── layers

const BASE = () => ({
  visible: true, locked: false, opacity: 1, blendMode: 'normal', rotation: 0, flipX: false, flipY: false,
  fills: [], strokes: [], strokeWeight: 1, strokeAlign: 'inside', strokeDashes: [], strokeCap: 'none', strokeJoin: 'miter',
  effects: [], constraints: { h: 'left', v: 'top' }, exports: [], interactions: [],
});

const DEFAULTS = {
  FRAME: () => ({ fills: [solid('#FFFFFF')], clipsContent: true, cornerRadius: 0, layoutMode: 'none', itemSpacing: 10, counterAxisSpacing: 10, padding: { t: 10, r: 10, b: 10, l: 10 }, primaryAxisAlign: 'min', counterAxisAlign: 'min', layoutWrap: false, layoutGrids: [], children: [] }),
  SECTION: () => ({ fills: [solid('#F2F2F2')], strokes: [solid('#B3B3B3')], cornerRadius: 0, children: [] }),
  GROUP: () => ({ children: [] }),
  BOOLEAN: () => ({ booleanOperation: 'union', fills: [solid('#D9D9D9')], children: [] }),
  COMPONENT: () => ({ fills: [solid('#FFFFFF')], clipsContent: false, cornerRadius: 0, layoutMode: 'none', itemSpacing: 10, counterAxisSpacing: 10, padding: { t: 10, r: 10, b: 10, l: 10 }, primaryAxisAlign: 'min', counterAxisAlign: 'min', layoutWrap: false, layoutGrids: [], description: '', propertyDefs: {}, children: [] }),
  COMPONENT_SET: () => ({ fills: [], strokes: [solid('#9747FF')], strokeDashes: [6, 4], cornerRadius: 5, clipsContent: false, layoutMode: 'none', itemSpacing: 20, counterAxisSpacing: 20, padding: { t: 20, r: 20, b: 20, l: 20 }, primaryAxisAlign: 'min', counterAxisAlign: 'min', layoutWrap: false, layoutGrids: [], description: '', propertyDefs: {}, children: [] }),
  INSTANCE: () => ({ mainId: null, overrides: {}, propValues: {} }),
  RECTANGLE: () => ({ fills: [solid('#D9D9D9')], cornerRadius: 0 }),
  ELLIPSE: () => ({ fills: [solid('#D9D9D9')], arc: { start: 0, sweep: 360, inner: 0 } }),
  LINE: () => ({ strokes: [solid('#000000')], strokeAlign: 'center', strokeCap: 'none' }),
  ARROW: () => ({ strokes: [solid('#000000')], strokeAlign: 'center', strokeCap: 'none', endCap: 'arrow' }),
  POLYGON: () => ({ fills: [solid('#D9D9D9')], pointCount: 3, cornerRadius: 0 }),
  STAR: () => ({ fills: [solid('#D9D9D9')], pointCount: 5, innerRadius: 0.38, cornerRadius: 0 }),
  VECTOR: () => ({ fills: [], strokes: [solid('#000000')], strokeAlign: 'center', strokeCap: 'round', strokeJoin: 'round', path: { subpaths: [] }, windingRule: 'nonzero' }),
  TEXT: () => ({
    fills: [solid('#000000')], characters: '', fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false,
    lineHeight: { unit: 'auto', value: 0 }, letterSpacing: { unit: 'px', value: 0 }, paragraphSpacing: 0,
    textAlignH: 'left', textAlignV: 'top', textAutoResize: 'width', textDecoration: 'none', textCase: 'original', listStyle: 'none', maxLines: 0, spans: [],
  }),
  SLICE: () => ({ exports: [{ format: 'png', scale: 1, suffix: '' }] }),
};

const NAMES = {
  FRAME: 'Frame', GROUP: 'Group', SECTION: 'Section', COMPONENT: 'Component', COMPONENT_SET: 'Component set', INSTANCE: 'Instance', BOOLEAN: 'Union',
  RECTANGLE: 'Rectangle', ELLIPSE: 'Ellipse', LINE: 'Line', ARROW: 'Arrow', POLYGON: 'Polygon', STAR: 'Star', VECTOR: 'Vector', TEXT: 'Text', SLICE: 'Slice',
};

/** A new layer of `type` with the kind's defaults, then `props`. */
export function createNode(type, props = {}) {
  if (!TYPES.includes(type)) throw new Error(`Unknown layer type: ${type}`);
  const node = { id: newId(), type, name: NAMES[type], x: 0, y: 0, width: 100, height: 100, ...BASE(), ...DEFAULTS[type](), ...clone(props) };
  if (type === 'LINE' || type === 'ARROW') node.height = props.height ?? 0;
  return node;
}

export const isContainer = (node) => Boolean(node) && (CONTAINERS.has(node.type) || false);
export const childrenOf = (node) => (node && Array.isArray(node.children) ? node.children : []);

// ───────────────────────── document

export function createPage(name = 'Page 1', props = {}) {
  return { id: newId('p'), name, background: '#F5F5F5', children: [], flows: [], guides: [], prototype: { device: 'none', background: '#1E1E1E' }, ...clone(props) };
}

export function createDocument(name = 'Untitled', { page = 'Page 1' } = {}) {
  return {
    format: FORMAT, version: FORMAT_VERSION, id: newId('d'), name,
    pages: [createPage(page)],
    images: {},
    styles: {},
    variables: { collections: [], vars: {} },
    comments: [],
    versions: [],
    libraries: [],
    meta: { created: new Date().toISOString() },
  };
}

// ───────────────────────── finding layers

/** Calls fn(node, parent, depth, page) for every layer of the page (or the document), parents first. Stop by returning false. */
export function walk(root, fn, parent = null, depth = 0, page = null) {
  if (!root) return true;
  if (root.pages) {
    for (const p of root.pages) if (walk(p, fn, null, 0, p) === false) return false;
    return true;
  }
  const isPage = Array.isArray(root.children) && root.flows !== undefined;
  if (isPage) {
    for (const child of root.children) if (walk(child, fn, null, 0, root) === false) return false;
    return true;
  }
  if (fn(root, parent, depth, page) === false) return false;
  for (const child of childrenOf(root)) if (walk(child, fn, root, depth + 1, page) === false) return false;
  return true;
}

/** { node, parent, page, index } of the layer with this id, or null. */
export function locate(doc, id) {
  for (const page of doc.pages) {
    const found = locateIn(page.children, id, null, page);
    if (found) return found;
  }
  return null;
}

function locateIn(list, id, parent, page) {
  for (let i = 0; i < list.length; i++) {
    const node = list[i];
    if (node.id === id) return { node, parent, page, index: i };
    if (node.children) {
      const found = locateIn(node.children, id, node, page);
      if (found) return found;
    }
  }
  return null;
}

export const findNode = (doc, id) => locate(doc, id)?.node ?? null;
export const pageById = (doc, id) => doc.pages.find((p) => p.id === id) ?? null;
export const pageOf = (doc, id) => locate(doc, id)?.page ?? null;
export const siblingsOf = (doc, id) => { const at = locate(doc, id); return at ? (at.parent ? at.parent.children : at.page.children) : []; };

/** Every layer of the document (or of a page) in a flat list. */
export function allNodes(root) {
  const list = [];
  walk(root, (node) => { list.push(node); });
  return list;
}

/** The chain of ancestors from the page level down to (not including) the layer. */
export function ancestors(doc, id) {
  const chain = [];
  let at = locate(doc, id);
  while (at?.parent) { chain.unshift(at.parent); at = locate(doc, at.parent.id); }
  return chain;
}

export const isAncestor = (doc, ancestorId, id) => ancestors(doc, id).some((n) => n.id === ancestorId);

/** The top-level frame (a page child) a layer belongs to, or null when it is itself on the page. */
export function topFrameOf(doc, id) {
  const at = locate(doc, id);
  if (!at) return null;
  if (!at.parent) return FRAME_LIKE.has(at.node.type) ? at.node : null;
  const chain = ancestors(doc, id);
  return chain[0] ?? null;
}

// ───────────────────────── editing the tree

/** Removes the layers with these ids (and their children). Returns the removed ones. */
export function removeNodes(doc, ids) {
  const set = new Set(ids);
  const removed = [];
  const prune = (list) => {
    for (let i = list.length - 1; i >= 0; i--) {
      if (set.has(list[i].id)) removed.push(...list.splice(i, 1));
      else if (list[i].children) prune(list[i].children);
    }
  };
  for (const page of doc.pages) prune(page.children);
  return removed;
}

/** Puts `node` into the parent (a layer id, or null for the page) at index (end when omitted). */
export function insertNode(doc, pageId, parentId, node, index = null) {
  const page = pageById(doc, pageId) ?? doc.pages[0];
  const list = parentId ? findNode(doc, parentId)?.children : page.children;
  if (!list) throw new Error(`Not a container: ${parentId}`);
  if (index === null || index < 0 || index > list.length) list.push(node); else list.splice(index, 0, node);
  return node;
}

/** Moves a layer to another parent (or the page) keeping it where it is on screen. */
export function reparent(doc, id, parentId, index = null, { keepPosition = true } = {}) {
  const at = locate(doc, id);
  if (!at) return null;
  if (parentId === id || (parentId && isAncestor(doc, id, parentId))) return null;
  const before = keepPosition ? absolutePosition(doc, id) : null;
  const list = at.parent ? at.parent.children : at.page.children;
  list.splice(at.index, 1);
  insertNode(doc, at.page.id, parentId, at.node, index);
  if (before) {
    const origin = parentId ? absolutePosition(doc, parentId) : { x: 0, y: 0 };
    at.node.x = before.x - origin.x;
    at.node.y = before.y - origin.y;
  }
  return at.node;
}

/** The layer's top-left (unrotated box) in page coordinates. */
export function absolutePosition(doc, id) {
  let x = 0;
  let y = 0;
  for (const a of [...ancestors(doc, id), findNode(doc, id)]) { if (!a) break; x += a.x ?? 0; y += a.y ?? 0; }
  return { x, y };
}

/** A copy of a layer tree with new ids everywhere (instances keep pointing at their main component). Returns { node, map }. */
export function cloneWithNewIds(node, map = new Map()) {
  const copy = clone(node);
  const renew = (n) => {
    const id = newId();
    map.set(n.id, id);
    n.id = id;
    for (const child of childrenOf(n)) renew(child);
  };
  renew(copy);
  // Prototype links inside the copy follow the copy.
  walk(copy, (n) => {
    for (const interaction of n.interactions ?? []) for (const action of interaction.actions ?? []) if (action.destinationId && map.has(action.destinationId)) action.destinationId = map.get(action.destinationId);
  });
  return { node: copy, map };
}

/** A name not used by the siblings: "Frame 3". */
export function uniqueName(siblings, base) {
  const taken = new Set(siblings.map((n) => n.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

/** The next free name of a kind on the page ("Frame 1", "Frame 2" …), as the tools name new layers. */
export function nextName(page, base) {
  let max = 0;
  walk(page, (n) => {
    const m = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`).exec(n.name ?? '');
    if (m) max = Math.max(max, Number(m[1]));
  });
  return `${base} ${max + 1}`;
}

// ───────────────────────── groups keep the box of their children

/** A group's (or boolean's) box follows its children: x / y / width / height become their bounds, the children move inside. */
export function fitGroup(group) {
  const kids = childrenOf(group).filter((c) => c.visible !== false);
  if (!kids.length) return group;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const c of kids) {
    const b = rotatedBounds(c);
    minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height);
  }
  if (!Number.isFinite(minX)) return group;
  for (const c of childrenOf(group)) { c.x -= minX; c.y -= minY; }
  group.x += minX;
  group.y += minY;
  group.width = Math.max(0.01, maxX - minX);
  group.height = Math.max(0.01, maxY - minY);
  return group;
}

/** The axis-aligned box (in the parent's coordinates) of a layer with its rotation. */
export function rotatedBounds(node) {
  const w = node.width ?? 0;
  const h = node.height ?? 0;
  const r = ((node.rotation ?? 0) * Math.PI) / 180;
  if (!r) return { x: node.x, y: node.y, width: w, height: h };
  const cx = node.x + w / 2;
  const cy = node.y + h / 2;
  const cos = Math.abs(Math.cos(r));
  const sin = Math.abs(Math.sin(r));
  const bw = w * cos + h * sin;
  const bh = w * sin + h * cos;
  return { x: cx - bw / 2, y: cy - bh / 2, width: bw, height: bh };
}

/** Fits every group and boolean, deepest first (after children moved or changed size). */
export function fitAllGroups(root) {
  const visit = (n) => {
    for (const c of childrenOf(n)) visit(c);
    if ((n.type === 'GROUP' || n.type === 'BOOLEAN') && n.children?.length) fitGroup(n);
  };
  if (root.pages) for (const page of root.pages) for (const c of page.children) visit(c);
  else if (root.flows !== undefined) for (const c of root.children) visit(c);
  else visit(root);
}

// ───────────────────────── components

export const isComponent = (node) => node?.type === 'COMPONENT';
export const isInstance = (node) => node?.type === 'INSTANCE';

/** Every component of the document (main components), with the page each is on. */
export function components(doc) {
  const list = [];
  walk(doc, (node, parent, depth, page) => { if (node.type === 'COMPONENT') list.push({ node, page, set: parent?.type === 'COMPONENT_SET' ? parent : null }); });
  return list;
}

/** A main component: one of this file, or one that came with an enabled library. */
export function mainComponent(doc, id) {
  const local = findNode(doc, id);
  if (local?.type === 'COMPONENT') return local;
  for (const lib of doc.libraries ?? []) {
    const found = (lib.components ?? []).find((c) => c.id === id);
    if (found) return found;
  }
  return null;
}

/** The instances of a component across the document. */
export function instancesOf(doc, mainId) {
  const list = [];
  walk(doc, (node) => { if (node.type === 'INSTANCE' && node.mainId === mainId) list.push(node); });
  return list;
}

/** Variant properties from a variant's name: "Size=Large, State=Hover" → { Size: 'Large', State: 'Hover' }. */
export function variantProps(name) {
  const props = {};
  for (const part of String(name ?? '').split(',')) {
    const at = part.indexOf('=');
    if (at > 0) props[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return props;
}

export const variantName = (props) => Object.entries(props).map(([k, v]) => `${k}=${v}`).join(', ');

/** A component set's variant properties and their values, in order of first use. */
export function variantAxes(set) {
  const axes = new Map();
  for (const variant of childrenOf(set)) {
    for (const [key, value] of Object.entries(variantProps(variant.name))) {
      if (!axes.has(key)) axes.set(key, []);
      if (!axes.get(key).includes(value)) axes.get(key).push(value);
    }
  }
  return [...axes.entries()].map(([name, values]) => ({ name, values }));
}

// ───────────────────────── statistics

export function statistics(doc) {
  const byType = {};
  let layers = 0;
  walk(doc, (n) => { layers += 1; byType[n.type] = (byType[n.type] ?? 0) + 1; });
  return { pages: doc.pages.length, layers, byType, images: Object.keys(doc.images ?? {}).length, styles: Object.keys(doc.styles ?? {}).length, variables: Object.keys(doc.variables?.vars ?? {}).length, comments: (doc.comments ?? []).length };
}
