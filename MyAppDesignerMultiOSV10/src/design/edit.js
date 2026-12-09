// Editing operations on the stored document: grouping, frames around a selection, booleans, flatten,
// outline stroke, masks, align / distribute / tidy up, stacking order, flips, duplicates, the clipboard
// and field paths ("padding.t", "fills.0.color"). Pure functions of the document (no DOM), so the app
// and the tests share them. Layers are given by their stored ids; `ctx` (optional) tells where layers
// are on the page when they sit in rotated parents:
//   ctx.boxOf(id)          → the layer's axis-aligned box on the page { x, y, w, h }
//   ctx.toLocal(id, dx, dy) → a page-space move as a move in the layer's parent coordinates
import {
  absolutePosition, ancestors, childrenOf, clone, cloneWithNewIds, createNode, FRAME_LIKE, insertNode, locate, newId, nextName, removeNodes, rotatedBounds, uniqueName, walk,
} from './model.js';
import { flattenToPath, outlineStroke } from './boolean.js';
import { pathBounds, translatePath } from './geometry.js';

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** The page box of a stored layer without rotation in its ancestors (the app passes a better one). */
export function plainBox(doc, id) {
  const at = locate(doc, id);
  if (!at) return null;
  const origin = at.parent ? absolutePosition(doc, at.parent.id) : { x: 0, y: 0 };
  const b = rotatedBounds(at.node);
  return { x: origin.x + b.x, y: origin.y + b.y, w: b.width, h: b.height };
}

const boxFn = (doc, ctx) => (id) => ctx?.boxOf?.(id) ?? plainBox(doc, id);
const localFn = (ctx) => (id, dx, dy) => ctx?.toLocal?.(id, dx, dy) ?? { x: dx, y: dy };

/** Moves layers by a page-space delta. */
export function moveBy(doc, ids, dx, dy, ctx) {
  const toLocal = localFn(ctx);
  for (const id of ids) {
    const n = locate(doc, id)?.node;
    if (!n || n.locked) continue;
    const d = toLocal(id, dx, dy);
    n.x = round(n.x + d.x);
    n.y = round(n.y + d.y);
  }
}

// ───────────────────────── field paths

/** Reads "padding.t" / "fills.0.color" from an object. */
export function getPath(obj, path) {
  return String(path).split('.').reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
}

/** Writes a value at a path, creating objects (or arrays for numeric keys) on the way. */
export function setPath(obj, path, value) {
  const keys = String(path).split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (o[k] === undefined || o[k] === null || typeof o[k] !== 'object') o[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    o = o[k];
  }
  if (value === undefined) delete o[keys.at(-1)]; else o[keys.at(-1)] = value;
  return obj;
}

/** The first key of a path ("fills.0.color" → "fills"): instances override whole top-level fields. */
export const rootKey = (path) => String(path).split('.')[0];

// ───────────────────────── siblings and order

/** The layers that share the first layer's parent, in stacking order (bottom first). */
function sameParent(doc, ids) {
  const located = ids.map((id) => locate(doc, id)).filter(Boolean);
  if (!located.length) return null;
  const first = located[0];
  const parentId = first.parent?.id ?? null;
  const list = first.parent ? first.parent.children : first.page.children;
  const inside = located.filter((at) => (at.parent?.id ?? null) === parentId && at.page.id === first.page.id);
  inside.sort((a, b) => a.index - b.index);
  return { page: first.page, parent: first.parent, parentId, list, nodes: inside.map((at) => at.node), top: Math.max(...inside.map((at) => at.index)) };
}

/** Stacking order: 'front' | 'back' | 'forward' | 'backward' (within each parent). */
export function reorder(doc, ids, how) {
  const set = new Set(ids);
  const lists = new Set();
  walk(doc, (n, parent, depth, page) => { if (set.has(n.id)) lists.add(parent ? parent.children : page.children); });
  let changed = 0;
  for (const list of lists) {
    const before = list.map((n) => n.id).join();
    if (how === 'front' || how === 'back') {
      const picked = list.filter((n) => set.has(n.id));
      const rest = list.filter((n) => !set.has(n.id));
      list.splice(0, list.length, ...(how === 'front' ? [...rest, ...picked] : [...picked, ...rest]));
    } else if (how === 'forward') {
      for (let i = list.length - 2; i >= 0; i--) if (set.has(list[i].id) && !set.has(list[i + 1].id)) [list[i], list[i + 1]] = [list[i + 1], list[i]];
    } else if (how === 'backward') {
      for (let i = 1; i < list.length; i++) if (set.has(list[i].id) && !set.has(list[i - 1].id)) [list[i], list[i - 1]] = [list[i - 1], list[i]];
    }
    if (list.map((n) => n.id).join() !== before) changed += 1;
  }
  return changed;
}

// ───────────────────────── groups, frames, booleans, masks

/**
 * Wraps layers of one parent in a new container (GROUP, FRAME, BOOLEAN …) placed where the topmost of
 * them was; the layers keep their place on screen. Returns the container.
 */
export function wrap(doc, ids, type = 'GROUP', props = {}) {
  const sp = sameParent(doc, ids);
  if (!sp || !sp.nodes.length) return null;
  const { nodes, list, page, parentId } = sp;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const n of nodes) {
    const b = rotatedBounds(n);
    minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height);
  }
  const base = { GROUP: 'Group', FRAME: 'Frame', BOOLEAN: props.booleanOperation ? props.booleanOperation[0].toUpperCase() + props.booleanOperation.slice(1) : 'Union', COMPONENT: 'Component', SECTION: 'Section' }[type] ?? type;
  const container = createNode(type, {
    name: type === 'GROUP' || type === 'BOOLEAN' ? uniqueName(list, base) : nextName(page, base),
    x: round(minX), y: round(minY), width: round(maxX - minX), height: round(maxY - minY),
    ...(type === 'GROUP' ? {} : type === 'FRAME' ? { fills: [], clipsContent: false } : {}),
    ...props,
  });
  if (type === 'BOOLEAN') container.fills = clone(nodes.at(-1).fills?.length ? nodes.at(-1).fills : container.fills);
  const index = list.indexOf(nodes.at(-1));
  const pickedIds = new Set(nodes.map((n) => n.id));
  for (let i = list.length - 1; i >= 0; i--) if (pickedIds.has(list[i].id)) list.splice(i, 1);
  for (const n of nodes) { n.x = round(n.x - minX); n.y = round(n.y - minY); }
  container.children = nodes;
  const at = Math.min(index - nodes.length + 1, list.length);
  insertNode(doc, page.id, parentId, container, Math.max(0, at));
  return container;
}

export const groupLayers = (doc, ids) => wrap(doc, ids, 'GROUP');
export const frameLayers = (doc, ids) => wrap(doc, ids, 'FRAME');
export const booleanLayers = (doc, ids, op) => wrap(doc, ids, 'BOOLEAN', { booleanOperation: op });

/** Puts the children of groups, booleans and frames into their parent (same place on screen). Returns the freed ids. */
export function ungroup(doc, ids) {
  const freed = [];
  for (const id of ids) {
    const at = locate(doc, id);
    const n = at?.node;
    if (!n || !['GROUP', 'BOOLEAN', 'FRAME', 'SECTION'].includes(n.type) || !n.children?.length) continue;
    const list = at.parent ? at.parent.children : at.page.children;
    const index = list.indexOf(n);
    const kids = n.children;
    const angle = n.rotation ?? 0;
    for (const c of kids) {
      if (angle) {
        // A rotated container: the child's centre turns with it.
        const r = (angle * Math.PI) / 180;
        const cx = n.width / 2; const cy = n.height / 2;
        const px = c.x + c.width / 2 - cx; const py = c.y + c.height / 2 - cy;
        const qx = px * Math.cos(r) - py * Math.sin(r); const qy = px * Math.sin(r) + py * Math.cos(r);
        c.x = round(n.x + cx + qx - c.width / 2); c.y = round(n.y + cy + qy - c.height / 2);
        c.rotation = ((c.rotation ?? 0) + angle) % 360;
      } else { c.x = round(c.x + n.x); c.y = round(c.y + n.y); }
      if ((n.opacity ?? 1) < 1) c.opacity = round((c.opacity ?? 1) * n.opacity, 3);
    }
    list.splice(index, 1, ...kids);
    freed.push(...kids.map((c) => c.id));
  }
  return freed;
}

/** Use as mask: the lowest selected layer masks the others; all are grouped. Returns the group. */
export function maskLayers(doc, ids) {
  const sp = sameParent(doc, ids);
  if (!sp || sp.nodes.length < 1) return null;
  const mask = sp.nodes[0];
  mask.isMask = true;
  mask.maskType = mask.maskType ?? 'alpha';
  const group = wrap(doc, sp.nodes.map((n) => n.id), 'GROUP');
  if (group) group.name = uniqueName(sp.list, 'Mask group');
  return group;
}

/** Flattens layers into a vector: one layer each, or several side by side into one. Booleans and groups become one shape. Returns the new ids. */
export function flatten(doc, ids) {
  // Several layers side by side become one vector (their union), as one shape to edit.
  if (ids.length > 1) {
    const merged = sameParent(doc, ids) ? booleanLayers(doc, ids, 'union') : null;
    if (merged) ids = [merged.id];
  }
  const out = [];
  for (const id of ids) {
    const at = locate(doc, id);
    const n = at?.node;
    if (!n || n.type === 'TEXT' || n.type === 'SLICE' || n.type === 'INSTANCE') continue;
    const path = flattenToPath(n);
    const b = pathBounds(path);
    if (!b || !Number.isFinite(b.x)) continue;
    const firstShape = n.children ? findPainted(n) : n;
    const vector = createNode('VECTOR', {
      id: n.id, name: n.name, x: round(b.x), y: round(b.y), width: round(Math.max(0.01, b.width)), height: round(Math.max(0.01, b.height)),
      path: translatePath(path, -b.x, -b.y), fills: clone(n.type === 'BOOLEAN' ? n.fills : firstShape?.fills ?? []), strokes: clone(firstShape?.strokes ?? []),
      strokeWeight: firstShape?.strokeWeight ?? 1, strokeAlign: 'center', effects: clone(n.effects ?? []), opacity: n.opacity ?? 1, blendMode: n.blendMode ?? 'normal',
      constraints: clone(n.constraints), exports: clone(n.exports ?? []), interactions: clone(n.interactions ?? []),
    });
    const list = at.parent ? at.parent.children : at.page.children;
    list.splice(at.index, 1, vector);
    out.push(vector.id);
  }
  return out;
}

function findPainted(n) {
  let found = null;
  walk(n, (c) => { if (!found && !c.children && (c.fills?.length || c.strokes?.length)) found = c; });
  return found;
}

/** Outline stroke: the stroke becomes a filled vector (the fill, if any, stays as its own layer). Returns the new ids. */
export function outlineStrokes(doc, ids) {
  const out = [];
  for (const id of ids) {
    const at = locate(doc, id);
    const n = at?.node;
    if (!n || !n.strokes?.some((s) => s.visible !== false) || (n.strokeWeight ?? 0) <= 0) continue;
    const path = outlineStroke(n);
    if (!path) continue;
    const b = pathBounds(path);
    if (!b) continue;
    const r = ((n.rotation ?? 0) * Math.PI) / 180;
    const vector = createNode('VECTOR', {
      name: `${n.name}`, x: round(n.x + b.x), y: round(n.y + b.y), width: round(Math.max(0.01, b.width)), height: round(Math.max(0.01, b.height)),
      path: translatePath(path, -b.x, -b.y), fills: clone(n.strokes), strokes: [], rotation: 0,
    });
    if (r) {
      // Keep the rotation: the outline turns about the shape's centre like the shape did.
      vector.rotation = n.rotation;
      const cx = n.width / 2; const cy = n.height / 2;
      const vx = b.x + b.width / 2 - cx; const vy = b.y + b.height / 2 - cy;
      const qx = vx * Math.cos(r) - vy * Math.sin(r); const qy = vx * Math.sin(r) + vy * Math.cos(r);
      vector.x = round(n.x + cx + qx - b.width / 2); vector.y = round(n.y + cy + qy - b.height / 2);
    }
    const list = at.parent ? at.parent.children : at.page.children;
    if (n.fills?.some((f) => f.visible !== false) && n.type !== 'LINE' && n.type !== 'ARROW' && !(n.type === 'VECTOR' && !n.path?.subpaths?.some((s) => s.closed))) {
      n.strokes = [];
      list.splice(at.index + 1, 0, vector);
      const group = wrap(doc, [n.id, vector.id], 'GROUP');
      if (group) { group.name = n.name; out.push(group.id); }
    } else {
      vector.id = n.id;
      vector.effects = clone(n.effects ?? []);
      vector.constraints = clone(n.constraints);
      list.splice(at.index, 1, vector);
      out.push(vector.id);
    }
  }
  return out;
}

// ───────────────────────── align, distribute, tidy up

/**
 * Aligns layers: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'. Several layers align to
 * their common box; one layer to its parent frame (`parentBox`, page coordinates). Returns how many moved.
 */
export function align(doc, ids, how, ctx, parentBox = null) {
  const box = boxFn(doc, ctx);
  const boxes = ids.map((id) => ({ id, b: box(id) })).filter((x) => x.b);
  if (!boxes.length) return 0;
  const target = boxes.length === 1 ? parentBox : {
    x: Math.min(...boxes.map((x) => x.b.x)), y: Math.min(...boxes.map((x) => x.b.y)),
    r: Math.max(...boxes.map((x) => x.b.x + x.b.w)), btm: Math.max(...boxes.map((x) => x.b.y + x.b.h)),
  };
  if (!target) return 0;
  const T = { x: target.x, y: target.y, r: target.r ?? target.x + target.w, btm: target.btm ?? target.y + target.h };
  let moved = 0;
  for (const { id, b } of boxes) {
    let dx = 0; let dy = 0;
    if (how === 'left') dx = T.x - b.x;
    else if (how === 'right') dx = T.r - (b.x + b.w);
    else if (how === 'center') dx = (T.x + T.r) / 2 - (b.x + b.w / 2);
    else if (how === 'top') dy = T.y - b.y;
    else if (how === 'bottom') dy = T.btm - (b.y + b.h);
    else if (how === 'middle') dy = (T.y + T.btm) / 2 - (b.y + b.h / 2);
    if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) { moveBy(doc, [id], dx, dy, ctx); moved += 1; }
  }
  return moved;
}

/** Equal gaps between three or more layers along 'h' or 'v' (the outer two stay). */
export function distribute(doc, ids, axis, ctx) {
  const box = boxFn(doc, ctx);
  const items = ids.map((id) => ({ id, b: box(id) })).filter((x) => x.b);
  if (items.length < 3) return 0;
  const [pos, size] = axis === 'h' ? ['x', 'w'] : ['y', 'h'];
  items.sort((a, b) => a.b[pos] - b.b[pos]);
  const start = items[0].b[pos];
  const end = Math.max(...items.map((x) => x.b[pos] + x.b[size]));
  const total = items.reduce((s, x) => s + x.b[size], 0);
  const gap = (end - start - total) / (items.length - 1);
  let at = start;
  let moved = 0;
  for (const { id, b } of items) {
    const d = at - b[pos];
    if (Math.abs(d) > 1e-6) { moveBy(doc, [id], axis === 'h' ? d : 0, axis === 'h' ? 0 : d, ctx); moved += 1; }
    at += b[size] + gap;
  }
  return moved;
}

/** Tidy up: the layers arranged in a grid of rows and columns with even gaps (sorted by where they are). */
export function tidyUp(doc, ids, ctx) {
  const box = boxFn(doc, ctx);
  const items = ids.map((id) => ({ id, b: box(id) })).filter((x) => x.b);
  if (items.length < 2) return 0;
  const avgH = items.reduce((s, x) => s + x.b.h, 0) / items.length;
  // Rows: layers whose centres are within half an average height.
  items.sort((a, b) => a.b.y + a.b.h / 2 - (b.b.y + b.b.h / 2));
  const rows = [];
  for (const it of items) {
    const row = rows.at(-1);
    if (row && Math.abs(it.b.y + it.b.h / 2 - row.cy) < avgH / 2) { row.items.push(it); row.cy = row.items.reduce((s, x) => s + x.b.y + x.b.h / 2, 0) / row.items.length; } else rows.push({ items: [it], cy: it.b.y + it.b.h / 2 });
  }
  for (const r of rows) r.items.sort((a, b) => a.b.x - b.b.x);
  const cols = Math.max(...rows.map((r) => r.items.length));
  const colW = Array.from({ length: cols }, (_, c) => Math.max(...rows.map((r) => r.items[c]?.b.w ?? 0)));
  const rowH = rows.map((r) => Math.max(...r.items.map((x) => x.b.h)));
  const gaps = [];
  for (const r of rows) for (let i = 1; i < r.items.length; i++) gaps.push(r.items[i].b.x - (r.items[i - 1].b.x + r.items[i - 1].b.w));
  for (let i = 1; i < rows.length; i++) gaps.push(Math.min(...rows[i].items.map((x) => x.b.y)) - Math.max(...rows[i - 1].items.map((x) => x.b.y + x.b.h)));
  const gap = Math.max(0, Math.round(gaps.length ? gaps.reduce((s, g) => s + g, 0) / gaps.length : 10));
  const x0 = Math.min(...items.map((x) => x.b.x));
  let y = Math.min(...items.map((x) => x.b.y));
  let moved = 0;
  rows.forEach((r, ri) => {
    let x = x0;
    r.items.forEach((it, ci) => {
      const dx = x - it.b.x; const dy = y - it.b.y;
      if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) { moveBy(doc, [it.id], dx, dy, ctx); moved += 1; }
      x += colW[ci] + gap;
    });
    y += rowH[ri] + gap;
  });
  return moved;
}

// ───────────────────────── flips

/** Flips layers horizontally ('h') or vertically ('v') about the selection's centre. */
export function flip(doc, ids, axis, ctx) {
  const box = boxFn(doc, ctx);
  const boxes = ids.map((id) => ({ id, b: box(id) })).filter((x) => x.b);
  if (!boxes.length) return 0;
  const cx = (Math.min(...boxes.map((x) => x.b.x)) + Math.max(...boxes.map((x) => x.b.x + x.b.w))) / 2;
  const cy = (Math.min(...boxes.map((x) => x.b.y)) + Math.max(...boxes.map((x) => x.b.y + x.b.h))) / 2;
  for (const { id, b } of boxes) {
    const n = locate(doc, id)?.node;
    if (!n || n.locked) continue;
    if (axis === 'h') { n.flipX = !n.flipX; if (n.rotation) n.rotation = -n.rotation; moveBy(doc, [id], 2 * (cx - (b.x + b.w / 2)), 0, ctx); } else { n.flipY = !n.flipY; if (n.rotation) n.rotation = -n.rotation; moveBy(doc, [id], 0, 2 * (cy - (b.y + b.h / 2)), ctx); }
  }
  return boxes.length;
}

// ───────────────────────── duplicate, delete

/** Copies layers next to themselves (each just above its original); offset in parent units. Returns the new ids. */
export function duplicate(doc, ids, { dx = 0, dy = 0 } = {}) {
  const out = [];
  for (const id of ids) {
    const at = locate(doc, id);
    if (!at) continue;
    const { node } = cloneWithNewIds(at.node);
    node.x = round(node.x + dx);
    node.y = round(node.y + dy);
    const list = at.parent ? at.parent.children : at.page.children;
    list.splice(list.indexOf(at.node) + 1, 0, node);
    out.push(node.id);
  }
  return out;
}

export const deleteLayers = (doc, ids) => removeNodes(doc, ids).length;

// ───────────────────────── clipboard

export const CLIP_MARK = 'myappdesigner/layers';

/** The clipboard text of layers: their trees (page positions), the pictures and styles they use. */
export function copyLayers(doc, ids, ctx) {
  const box = boxFn(doc, ctx);
  const layers = [];
  for (const id of ids) {
    const at = locate(doc, id);
    if (!at) continue;
    const n = clone(at.node);
    const b = box(id);
    const origin = at.parent ? absolutePosition(doc, at.parent.id) : { x: 0, y: 0 };
    n.x = round(n.x + origin.x);
    n.y = round(n.y + origin.y);
    layers.push({ node: n, box: b });
  }
  const imageIds = new Set();
  const styleIds = new Set();
  for (const { node } of layers) walk(node, (n) => {
    for (const p of [...(n.fills ?? []), ...(n.strokes ?? [])]) if (p?.type === 'image' && p.imageId) imageIds.add(p.imageId);
    for (const s of Object.values(n.styleIds ?? {})) if (s) styleIds.add(s);
  });
  return JSON.stringify({
    kind: CLIP_MARK, docId: doc.id, layers,
    images: Object.fromEntries([...imageIds].filter((i) => doc.images?.[i]).map((i) => [i, doc.images[i]])),
    styles: Object.fromEntries([...styleIds].filter((i) => doc.styles?.[i]).map((i) => [i, doc.styles[i]])),
  });
}

export function readClipboard(text) {
  try {
    const data = JSON.parse(text);
    return data?.kind === CLIP_MARK && Array.isArray(data.layers) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Pastes layers into `parentId` (null: the page). `at` (page coordinates) places the pasted group's
 * top-left there; without it the layers keep their page position (offset when they would cover the originals).
 * Returns the new ids.
 */
export function pasteLayers(doc, pageId, parentId, clip, { at = null, offset = 0 } = {}) {
  doc.images = { ...(clip.images ?? {}), ...(doc.images ?? {}) };
  for (const [id, style] of Object.entries(clip.styles ?? {})) if (!doc.styles?.[id]) { doc.styles = doc.styles ?? {}; doc.styles[id] = style; }
  const minX = Math.min(...clip.layers.map((l) => l.node.x));
  const minY = Math.min(...clip.layers.map((l) => l.node.y));
  const origin = parentId ? absolutePosition(doc, parentId) : { x: 0, y: 0 };
  const out = [];
  for (const { node: original } of clip.layers) {
    const { node } = cloneWithNewIds(original);
    const px = at ? at.x + (original.x - minX) : original.x + offset;
    const py = at ? at.y + (original.y - minY) : original.y + offset;
    node.x = round(px - origin.x);
    node.y = round(py - origin.y);
    insertNode(doc, pageId, parentId, node);
    out.push(node.id);
  }
  return out;
}

// ───────────────────────── frames and parents

/** The id of the deepest frame-like layer on the page whose box contains a page point (not in `exclude`), or null. */
export function frameAt(roots, p, exclude = new Set()) {
  let found = null;
  const visit = (n) => {
    if (exclude.has(n._ref) || n.visible === false) return;
    const b = n._box;
    if (!b || p.x < b.x || p.y < b.y || p.x > b.x + (b.width ?? b.w) || p.y > b.y + (b.height ?? b.h)) return;
    if ((FRAME_LIKE.has(n.type) && n.type !== 'INSTANCE') || n.type === 'SECTION') {
      if (!String(n._ref).includes('/')) found = n;
      for (const c of n.children ?? []) visit(c);
    }
  };
  for (const r of roots) visit(r);
  return found;
}

export { ancestors, childrenOf, newId };
