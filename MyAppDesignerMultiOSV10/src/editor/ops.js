// Design operations of the main window: creating layers and vectors, the clipboard, grouping, booleans,
// masks, components, arranging, pages, pictures and SVG, comments and search. Each one is one undo
// step (core.change) and leaves a sensible selection.
import { activeTab, app, change, editContext, measure, notify, popups, prompt, resolvedOf, selNodes, selRefs, showError, state, storedIds, t } from '../core.js';
import * as E from '../design/edit.js';
import {
  childrenOf, clone, cloneWithNewIds, createNode, createPage, FRAME_LIKE, findNode, imagePaint, insertNode, locate, newId, nextName, pageById, removeNodes, reparent, solid, walk,
} from '../design/model.js';
import { splitRef, setOverride, resetOverrides } from '../design/resolve.js';
import { apply as applyM, closestOnSegment, invert, pathBounds, pathNode, segments, shapePath, splitSegment, translatePath, unionBoxes } from '../design/geometry.js';
import { addAutoLayout } from '../design/layout.js';
import { createComponent, createInstance, detachInstance, combineAsVariants } from '../design/components.js';
import { addComment, findLayers, replaceText } from '../design/format.js';
import { importSvg } from '../design/svgimport.js';
import { assetById, buildPreset } from '../domain/assets.js';
import { addFlow, topFrames } from '../design/prototype.js';
import { setLine } from './canvas.js';
import { layerIcon } from './panels.js';
import * as native from '../platform/native.js';

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const tab = () => activeTab();
const doc = () => activeTab()?.doc;
const page = () => activeTab()?.page;

/** Selects layers (references) and redraws what shows the selection. */
export function select(refs, { quiet = false } = {}) {
  const unique = [...new Set(refs.filter(Boolean))];
  state.selection = unique;
  if (state.view?.vectorEdit && !unique.includes(state.view.vectorEdit.ref)) state.view.stopVectorEdit();
  state.view?.renderOverlay();
  if (!quiet) app.selectionChanged?.();
}

/** The page box of a stored layer's parent origin (page coordinates of its 0,0). */
function parentOrigin(parentId) {
  const p = parentId ? resolvedOf(parentId) : null;
  return p ? p._m : null;
}

const toParent = (parentId, pt) => { const m = parentOrigin(parentId); return m ? applyM(invert(m), pt) : { x: pt.x, y: pt.y }; };

// ───────────────────────── drawing (canvas api)

const NAMES = { FRAME: 'Frame', SECTION: 'Section', SLICE: 'Slice', RECTANGLE: 'Rectangle', LINE: 'Line', ARROW: 'Arrow', ELLIPSE: 'Ellipse', POLYGON: 'Polygon', STAR: 'Star', TEXT: 'Text' };

/** A layer drawn with a tool: box in page coordinates. Returns the new reference. */
export function createLayer(type, box, { container = null, line = null, autoWidth = false, tool = null } = {}) {
  const current = tab();
  if (!current) return null;
  const parentId = container && !splitRef(container).inInstance ? container : null;
  const a = toParent(parentId, { x: box.x, y: box.y });
  if (type === 'PRESET') return createPreset(tool, box, parentId, a);
  const node = createNode(type, { name: nextName(current.page, NAMES[type] ?? type), x: round(a.x), y: round(a.y), width: Math.max(1, round(box.width)), height: Math.max(type === 'LINE' || type === 'ARROW' ? 0 : 1, round(box.height)) });
  if (type === 'TEXT') {
    node.characters = '';
    node.textAutoResize = autoWidth ? 'width' : 'height';
    if (autoWidth) node.width = 10;
    node.height = Math.max(node.height, Math.round(node.fontSize * 1.21));
  }
  if (type === 'LINE' || type === 'ARROW') setLine(node, toParent(parentId, line.a), toParent(parentId, line.b));
  if (type === 'FRAME' && parentId) node.fills = [solid('#FFFFFF')];
  if (type === 'TEXT') {
    // Not an undo step yet: the canvas makes its creation and first typing one step.
    state.createBefore = { ref: node.id, before: current.begin() };
    insertNode(current.doc, current.page.id, parentId, node);
    current.settle();
    current.touch();
    state.view?.render();
    select([node.id]);
    afterDraw();
    return node.id;
  }
  change('op.create', (d, p) => {
    insertNode(d, p.id, parentId, node);
    // A frame or section drawn around layers of the same parent takes them in.
    if ((type === 'FRAME' || type === 'SECTION') && box.width > 2 && box.height > 2) {
      const list = parentId ? findNode(d, parentId).children : p.children;
      const inside = list.filter((c) => c !== node && c.x >= node.x && c.y >= node.y && c.x + c.width <= node.x + node.width && c.y + c.height <= node.y + node.height && !(c.rotation));
      for (const c of inside) reparent(d, c.id, node.id, null, { keepPosition: true });
      if (inside.length) for (const c of node.children) { c.x = round(c.x); c.y = round(c.y); }
    }
  });
  select([node.id]);
  afterDraw();
  return node.id;
}

/** A ready-made layer of a preset tool (screen, sticky note, table …) in the drawn box. */
function createPreset(tool, box, parentId, at) {
  const current = tab();
  const preset = app.toolPreset?.(tool);
  const node = preset ? buildPreset(preset, Math.max(8, round(box.width)), Math.max(8, round(box.height))) : null;
  if (!node) return null;
  node.x = round(at.x); node.y = round(at.y);
  node.name = nextName(current.page, node.name);
  change('op.create', (d, p) => {
    insertNode(d, p.id, parentId, node);
    if (preset === 'screen' && !(p.flows ?? []).length) addFlow(p, node.id, node.name);
  });
  select([node.id]);
  afterDraw();
  return node.id;
}

/** The eraser: deletes the layers it passed over (layers inside instances are hidden instead). */
export function eraseLayers(refs) {
  const unique = [...new Set(refs)].filter((r) => resolvedOf(r));
  // A layer whose parent is also erased goes with its parent.
  const set = new Set(unique);
  const top = unique.filter((r) => { let p = resolvedOf(r)?._parent; while (p) { if (set.has(p._ref)) return false; p = p._parent; } return true; });
  if (!top.length) return;
  const stored = storedIds(top.filter((r) => !splitRef(r).inInstance));
  const inner = top.filter((r) => splitRef(r).inInstance);
  change('op.erase', (d) => {
    E.deleteLayers(d, stored);
    for (const ref of inner) setOverride(d, ref, { visible: false });
  });
  select(state.selection.filter((r) => !top.includes(r)));
}

/** The eyedropper: the colour under the pointer becomes the fill of the selection (or is copied). */
export function pickColor(ref, point) {
  const n = ref ? resolvedOf(ref) : null;
  const paint = (n?.fills ?? []).find((f) => f.visible !== false && f.type === 'solid') ?? (n?.strokes ?? []).find((f) => f.visible !== false && f.type === 'solid');
  const color = paint?.color ?? (n ? null : state.view?.page?.background) ?? null;
  if (!color) return null;
  const targets = selRefs().filter((r) => r !== ref);
  if (targets.length) {
    change('op.pickColor', (d) => { for (const r of targets) setOverride(d, r, { fills: [solid(color, paint?.opacity ?? 1)] }); });
  } else {
    native.clipboardWrite(color.toUpperCase()).catch(() => {});
  }
  notify('info', t(targets.length ? 'status.colorApplied' : 'status.colorCopied', { color: color.toUpperCase() }));
  return color;
}

/** Puts a layer tree (from the insert library) at a page point, or in the middle of the view, inside the frame under it. */
function placeTree(node, point, images = null, label = 'op.insertAsset') {
  const current = tab();
  const p = point ?? viewCenter();
  const target = E.frameAt(state.view?.resolved ?? [], p, new Set());
  const parentId = node.type !== 'FRAME' || node.children?.length || point ? (target && !splitRef(target._ref).inInstance ? target._ref : null) : null;
  const corner = { x: p.x - (point ? 0 : node.width / 2), y: p.y - (point ? 0 : node.height / 2) };
  const local = toParent(parentId, corner);
  node.x = round(local.x); node.y = round(local.y);
  node.name = nextName(current.page, node.name);
  change(label, (d, pg) => { if (images) d.images = { ...(d.images ?? {}), ...images }; insertNode(d, pg.id, parentId, node); });
  select([node.id]);
  return node.id;
}

/** Inserts an item of the insert library (left panel) by its id: at a drop point, or in the middle of the view. */
export function insertAsset(id, point = null) {
  const current = tab();
  const item = assetById(id);
  if (!current || !item) return null;
  try {
    let node; let images = null;
    if (item.svg) {
      ({ node, images } = importSvg(item.svg, { name: item.name }));
      node.name = item.name;
      if (item.icon) { node.width = 24; node.height = 24; }
    } else node = item.build();
    const ref = placeTree(node, point, images);
    app.assetUsed?.(id);
    return ref;
  } catch (error) {
    showError('error.insertAsset', error, item.name);
    return null;
  }
}

/** The text drawn last, before it existed (for its one undo step). */
export function takeCreateBefore(ref) {
  const pending = state.createBefore;
  state.createBefore = null;
  return pending?.ref === ref ? pending.before : null;
}

function afterDraw() {
  if (!state.toolLocked && state.tool !== 'pen' && state.tool !== 'pencil') app.setTool?.('move');
}

/** A pen or pencil path (page coordinates) as a vector layer. */
export function createVector(path, { name = 'Vector', closed = false, pencil = false, paint = null } = {}) {
  const current = tab();
  if (!current) return null;
  const b = pathBounds(path);
  const first = path.subpaths?.[0]?.nodes?.[0];
  const target = first ? E.frameAt(state.view?.resolved ?? [], first, new Set()) : null;
  const parentId = target && !splitRef(target._ref).inInstance ? target._ref : null;
  const origin = toParent(parentId, { x: b.x, y: b.y });
  const node = createNode('VECTOR', {
    name: nextName(current.page, name), x: round(origin.x), y: round(origin.y), width: Math.max(0.01, round(b.width)), height: Math.max(0.01, round(b.height)),
    path: translatePath(path, -b.x, -b.y), fills: closed && !pencil ? [solid('#D9D9D9')] : [], strokes: [solid(paint?.color ?? '#000000', paint?.opacity ?? 1)], strokeWeight: paint?.weight ?? (pencil ? 2 : 1),
  });
  if (paint) { node.strokeCap = 'round'; node.strokeJoin = 'round'; }
  change('op.create', (d, p) => insertNode(d, p.id, parentId, node));
  select([node.id]);
  if (!state.toolLocked && !paint) app.setTool?.('move');
  return node.id;
}

/** Alt+drag: copies of the layers in place (the canvas moves the copies). */
export function duplicateInPlace(ids) {
  const stored = storedIds(ids);
  const copies = E.duplicate(doc(), stored);
  tab().settle();
  tab().touch();
  state.view?.render();
  state.selection = copies;
  return copies;
}

/** After a move: layers dropped into another frame (or out of one) change parent, staying in place. */
export function reparentOnDrop(ids, point) {
  if (!state.settings.reparentOnDrop) return;
  const d = doc();
  const exclude = new Set();
  for (const id of ids) { const n = findNode(d, id); if (n) walk(n, (x) => { exclude.add(x.id); }); }
  for (const id of ids) {
    const at = locate(d, id);
    if (!at || at.node.locked) continue;
    const target = E.frameAt(state.view?.resolved ?? [], point, exclude);
    const targetId = target && !splitRef(target._ref).inInstance ? target._ref : null;
    const currentParent = at.parent?.id ?? null;
    // Inside an auto-layout frame the drop point picks the place in the row / column.
    if (targetId && targetId === currentParent && (at.parent.layoutMode === 'horizontal' || at.parent.layoutMode === 'vertical') && at.node.layoutPositioning !== 'absolute') {
      const horizontal = at.parent.layoutMode === 'horizontal';
      const others = at.parent.children.filter((c) => c.id !== id);
      let index = others.length;
      for (let i = 0; i < others.length; i++) {
        const r = resolvedOf(others[i].id);
        if (!r) continue;
        const mid = horizontal ? r._box.x + r._box.width / 2 : r._box.y + r._box.height / 2;
        if ((horizontal ? point.x : point.y) < mid) { index = i; break; }
      }
      at.parent.children.splice(at.index, 1);
      at.parent.children.splice(index, 0, at.node);
      continue;
    }
    if (targetId === currentParent) continue;
    if (at.parent && (at.parent.layoutMode === 'horizontal' || at.parent.layoutMode === 'vertical') && !targetId) continue;
    reparent(d, id, targetId, null, { keepPosition: true });
  }
}

/** Live overrides of an instance's insides (typing into a text of an instance). */
export const setOverrideLive = (ref, patch) => setOverride(doc(), ref, patch);

/** Removes layers without an undo step (an empty text that was never typed). */
export function removeQuiet(refs) {
  removeNodes(doc(), storedIds(refs));
  state.selection = state.selection.filter((r) => !refs.includes(r));
}

// ───────────────────────── vector points

/** Shapes become vectors for point editing (rectangles, ellipses, polygons, stars, lines). */
export function convertToVector(ref) {
  const n = findNode(doc(), splitRef(ref).id);
  if (!n || splitRef(ref).inInstance || !['RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'ARROW'].includes(n.type)) return false;
  change('op.editPath', () => {
    const path = shapePath(n);
    n.type = 'VECTOR';
    n.path = path;
    n.windingRule = 'nonzero';
    for (const key of ['cornerRadius', 'cornerRadii', 'arc', 'pointCount', 'innerRadius']) delete n[key];
  });
  return true;
}

/** Puts a vector's path back at 0,0 of its box after points moved. */
export function normalizeVector(ref) {
  const n = findNode(doc(), splitRef(ref).id);
  if (!n?.path) return;
  const b = pathBounds(n.path);
  if (!Number.isFinite(b.x)) return;
  if (n.rotation || n.flipX || n.flipY) { n.width = Math.max(0.01, round(b.x + b.width)); n.height = Math.max(0.01, round(b.y + b.height)); return; }
  n.path = translatePath(n.path, -b.x, -b.y);
  n.x = round(n.x + b.x);
  n.y = round(n.y + b.y);
  n.width = Math.max(0.01, round(b.width));
  n.height = Math.max(0.01, round(b.height));
}

/** A click on the outline of a vector being edited adds a point there. */
export function insertVectorPoint(ref, p, tolerance) {
  const n = findNode(doc(), splitRef(ref).id);
  if (!n?.path) return false;
  let best = null;
  for (const seg of segments(n.path)) {
    const hit = closestOnSegment(seg, p);
    if (hit.distance <= tolerance && (!best || hit.distance < best.hit.distance)) best = { seg, hit };
  }
  if (!best) return false;
  change('op.editPath', () => {
    const node = findNode(doc(), n.id);
    const sub = node.path.subpaths[n.path.subpaths.indexOf(best.seg.sub)];
    const { seg, hit } = best;
    const a = sub.nodes[seg.i];
    const b = sub.nodes[(seg.i + 1) % sub.nodes.length];
    if (seg.straight) sub.nodes.splice(seg.i + 1, 0, pathNode(round(hit.point.x), round(hit.point.y)));
    else {
      const s = splitSegment(seg.a, seg.c1, seg.c2, seg.b, hit.t);
      a.out = s.aOut; b.in = s.bIn;
      sub.nodes.splice(seg.i + 1, 0, pathNode(s.point.x, s.point.y, s.inH, s.outH));
    }
  });
  return true;
}

/** Alt+click on a point: sharp ↔ smooth. */
export function togglePointCurve(ref, key) {
  const n = findNode(doc(), splitRef(ref).id);
  const [si, ni] = key.split(':').map(Number);
  const sub = n?.path?.subpaths?.[si];
  if (!sub) return;
  change('op.editPath', () => {
    const pt = sub.nodes[ni];
    if (pt.in || pt.out) { pt.in = null; pt.out = null; return; }
    const prev = sub.nodes[(ni - 1 + sub.nodes.length) % sub.nodes.length];
    const next = sub.nodes[(ni + 1) % sub.nodes.length];
    const dx = next.x - prev.x; const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const k = Math.min(Math.hypot(pt.x - prev.x, pt.y - prev.y), Math.hypot(next.x - pt.x, next.y - pt.y)) / 3;
    pt.in = { x: pt.x - (dx / len) * k, y: pt.y - (dy / len) * k };
    pt.out = { x: pt.x + (dx / len) * k, y: pt.y + (dy / len) * k };
  });
}

// ───────────────────────── clipboard

export async function copySelection({ cut = false } = {}) {
  const ids = storedIds();
  if (!ids.length) return;
  const text = E.copyLayers(doc(), ids, editContext());
  state.clipboard = text;
  await native.clipboardWrite(text).catch(() => {});
  if (cut) deleteSelection('op.cut');
  else notify('info', t('notice.copied', { count: ids.length }));
}

/** Pastes layers (from this app), an SVG drawing or plain text. `at`: page point (Paste here). */
export async function paste({ at = null } = {}) {
  const current = tab();
  if (!current) return;
  let text = await native.clipboardRead().catch(() => null);
  if (!text) text = state.clipboard;
  if (!text) return;
  const clip = E.readClipboard(text);
  if (clip) {
    // Into the selected frame (or the parent of the selected layer); otherwise onto the page.
    const target = selNodes()[0];
    const parent = target && FRAME_LIKE.has(target.type) && target.type !== 'INSTANCE' && !splitRef(target._ref).inInstance ? target._ref : (target?._parent && !splitRef(target._parent._ref).inInstance && target._parent.type !== 'INSTANCE' ? target._parent._ref : null);
    const sameDoc = clip.docId === current.doc.id;
    const ids = change('op.paste', (d, p) => E.pasteLayers(d, p.id, parent, clip, { at, offset: !at && sameDoc && !parent ? 10 : 0 }));
    select(ids ?? []);
    return;
  }
  if (/^\s*<(\?xml|svg)[\s>]/i.test(text)) { placeSvg(text, 'SVG', at); return; }
  const point = at ?? viewCenter();
  const node = createNode('TEXT', { name: text.slice(0, 40), characters: text, x: round(point.x), y: round(point.y), textAutoResize: 'width' });
  change('op.paste', (d, p) => insertNode(d, p.id, null, node));
  select([node.id]);
}

export function duplicateSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const copies = change('op.duplicate', (d) => E.duplicate(d, ids, { dx: 10, dy: 10 }));
  select(copies ?? []);
}

export function deleteSelection(label = 'op.delete') {
  const refs = selRefs();
  if (!refs.length) return;
  const stored = storedIds(refs);
  const inner = refs.filter((r) => splitRef(r).inInstance);
  change(label, (d) => {
    E.deleteLayers(d, stored);
    // Layers inside instances cannot be deleted: they are hidden.
    for (const ref of inner) setOverride(d, ref, { visible: false });
  });
  select([]);
}

// ───────────────────────── structure

export function groupSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const g = change('op.group', (d) => E.groupLayers(d, ids));
  if (g) select([g.id]);
}

export function frameSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const f = change('op.frame', (d) => E.frameLayers(d, ids));
  if (f) select([f.id]);
}

export function ungroupSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const freed = change('op.ungroup', (d) => E.ungroup(d, ids));
  select(freed ?? []);
}

export function booleanSelection(op) {
  const ids = storedIds();
  if (ids.length < 1) return;
  const b = change(`op.boolean.${op}`, (d) => E.booleanLayers(d, ids, op));
  if (b) select([b.id]);
}

export function maskSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const g = change('op.mask', (d) => E.maskLayers(d, ids));
  if (g) select([g.id]);
}

export function flattenSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const out = change('op.flatten', (d) => E.flatten(d, ids));
  select(out?.length ? out : ids);
}

export function outlineSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const out = change('op.outlineStroke', (d) => E.outlineStrokes(d, ids));
  select(out?.length ? out : ids);
}

/** Shift+A: auto layout on the selected frames, or a new auto-layout frame around other layers. */
export function autoLayoutSelection() {
  const sel = selNodes();
  if (!sel.length) return;
  const frames = sel.filter((n) => FRAME_LIKE.has(n.type) && n.type !== 'SECTION' && n.type !== 'INSTANCE' && !splitRef(n._ref).inInstance);
  if (frames.length === sel.length) {
    change('op.autoLayout', (d) => { for (const f of frames) addAutoLayout(findNode(d, f._ref), null, measure); });
    return;
  }
  const ids = storedIds();
  const f = change('op.autoLayout', (d) => {
    const frame = E.frameLayers(d, ids);
    if (frame) { frame.name = nextName(page(), 'Frame'); addAutoLayout(frame, null, measure); }
    return frame;
  });
  if (f) select([f.id]);
}

export function removeAutoLayout() {
  const ids = storedIds().filter((id) => { const n = findNode(doc(), id); return n?.layoutMode && n.layoutMode !== 'none'; });
  if (!ids.length) return;
  change('op.autoLayout', (d) => { for (const id of ids) findNode(d, id).layoutMode = 'none'; });
}

export function createComponentFromSelection() {
  const ids = storedIds();
  if (!ids.length) return;
  const comp = change('op.component', (d) => createComponent(d, ids));
  if (comp) select([comp.id]);
}

/** Several components become variants of one set. */
export function combineVariants() {
  const ids = storedIds().filter((id) => findNode(doc(), id)?.type === 'COMPONENT');
  if (!ids.length) return;
  const set = change('op.combineVariants', (d) => combineAsVariants(d, ids));
  if (set) select([set.id]);
}

export function detachSelection() {
  const refs = selNodes().filter((n) => n.type === 'INSTANCE' && !splitRef(n._ref).inInstance);
  if (!refs.length) return;
  change('op.detach', (d) => { for (const n of refs) detachInstance(d, n._ref, n); });
  select(refs.map((n) => n._ref));
}

export function resetSelection() {
  const refs = selRefs().filter((ref) => { const n = resolvedOf(ref); return n && (n.type === 'INSTANCE' || splitRef(ref).inInstance); });
  if (!refs.length) return;
  change('op.resetInstance', (d) => { for (const ref of refs) resetOverrides(d, ref); });
}

/** The main component of the selected instance: shown and selected (on its page). */
export function gotoMain() {
  const n = selNodes()[0];
  const mainId = n?._main ?? (n ? findNode(doc(), n._ref)?.mainId : null);
  if (!mainId) return;
  const at = locate(doc(), mainId);
  if (!at) { notify('info', t('notice.mainInLibrary')); return; }
  goTo(mainId, at.page.id);
}

/** An instance of a component at a page point (the view's centre without one). */
export function insertComponent(mainId, point = null) {
  const current = tab();
  if (!current) return null;
  const inst = createInstance(current.doc, mainId);
  if (!inst) return null;
  const p = point ?? viewCenter();
  const target = E.frameAt(state.view?.resolved ?? [], p, new Set());
  const parentId = target && !splitRef(target._ref).inInstance ? target._ref : null;
  const local = toParent(parentId, { x: p.x - (point ? 0 : inst.width / 2), y: p.y - (point ? 0 : inst.height / 2) });
  inst.x = round(local.x); inst.y = round(local.y);
  inst.name = nextName(current.page, inst.name);
  change('op.insertInstance', (d, pg) => insertNode(d, pg.id, parentId, inst));
  select([inst.id]);
  return inst.id;
}

// ───────────────────────── arrange

const parentBoxOf = (ids) => {
  if (ids.length !== 1) return null;
  const n = resolvedOf(ids[0]);
  const p = n?._parent;
  return p ? { x: p._box.x, y: p._box.y, w: p._box.width, h: p._box.height } : null;
};

export function alignSelection(how) {
  const ids = storedIds();
  if (!ids.length) return;
  change('op.align', (d) => E.align(d, ids, how, editContext(), parentBoxOf(ids)));
}

export function distributeSelection(axis) {
  const ids = storedIds();
  if (ids.length < 3) { notify('info', t('notice.selectThree')); return; }
  change('op.distribute', (d) => E.distribute(d, ids, axis, editContext()));
}

export function tidySelection() {
  const ids = storedIds();
  if (ids.length < 2) { notify('info', t('notice.selectTwo')); return; }
  change('op.tidyUp', (d) => E.tidyUp(d, ids, editContext()));
}

export function flipSelection(axis) {
  const ids = storedIds();
  if (!ids.length) return;
  change(axis === 'h' ? 'op.flipH' : 'op.flipV', (d) => E.flip(d, ids, axis, editContext()));
}

export function reorderSelection(how) {
  const ids = storedIds();
  if (!ids.length) return;
  change('op.order', (d) => E.reorder(d, ids, how));
}

export function nudgeSelection(dx, dy) {
  const ids = storedIds().filter((id) => { const n = findNode(doc(), id); return n && !(n.layoutPositioning !== 'absolute' && ['horizontal', 'vertical'].includes(locate(doc(), id)?.parent?.layoutMode)); });
  if (!ids.length) {
    // In an auto-layout row / column the arrows change the order.
    const id = storedIds()[0];
    const at = id ? locate(doc(), id) : null;
    if (!at?.parent) return;
    const forward = (at.parent.layoutMode === 'horizontal' ? dx : dy) > 0;
    change('op.order', () => { const list = at.parent.children; const i = list.indexOf(at.node); const j = Math.max(0, Math.min(list.length - 1, i + (forward ? 1 : -1))); list.splice(i, 1); list.splice(j, 0, at.node); });
    return;
  }
  change('op.nudge', (d) => E.moveBy(d, ids, dx, dy, editContext()));
}

/** Lock / unlock, show / hide the selection (Ctrl+Shift+L / H). */
export function toggleFlag(key) {
  const refs = selRefs();
  if (!refs.length) return;
  const nodes = refs.map(resolvedOf).filter(Boolean);
  const value = key === 'locked' ? !nodes.every((n) => n.locked) : !nodes.every((n) => n.visible !== false);
  change(key === 'locked' ? 'op.lock' : 'op.visibility', (d) => {
    for (const ref of refs) {
      if (splitRef(ref).inInstance) { if (key === 'visible') setOverride(d, ref, { visible: value }); continue; }
      const n = findNode(d, ref);
      if (n) n[key] = value;
    }
  });
}

export async function renameSelection(ref = selRefs()[0]) {
  const n = resolvedOf(ref);
  if (!n) return;
  const value = await prompt({ title: t('action.rename'), label: t('design.name'), value: n.name, icon: 'edit' });
  if (value === null || !value.trim()) return;
  change('op.rename', (d) => { if (splitRef(ref).inInstance) setOverride(d, ref, { name: value.trim() }); else { const s = findNode(d, ref); if (s) s.name = value.trim(); } });
}

// ───────────────────────── selecting

export function selectAll() {
  const sel = selNodes();
  // Inside a frame (a child selected): its siblings; otherwise the page's top layers.
  const parent = sel[0]?._parent;
  const list = parent ? parent.children ?? [] : state.view?.resolved ?? [];
  select(list.filter((n) => n.visible !== false && !n.locked).map((n) => n._ref));
}

export function selectChildren() {
  const kids = selNodes().flatMap((n) => n.children ?? []);
  if (kids.length) select(kids.map((n) => n._ref));
}

export function selectParent() {
  const parents = selNodes().map((n) => n._parent).filter(Boolean);
  if (parents.length) select(parents.map((n) => n._ref));
}

export function selectSibling(step) {
  const n = selNodes()[0];
  if (!n) return;
  const list = n._parent ? n._parent.children ?? [] : state.view?.resolved ?? [];
  const i = list.findIndex((x) => x._ref === n._ref);
  const next = list[(i + step + list.length) % list.length];
  if (next) select([next._ref]);
}

/** Layers like the selected one (same kind, same fill) on the page. */
export function selectMatching() {
  const n = selNodes()[0];
  if (!n) return;
  const key = (x) => `${x.type}|${JSON.stringify(x.fills ?? [])}|${x.styleIds ? JSON.stringify(x.styleIds) : ''}`;
  const want = key(n);
  const out = [];
  const visit = (x) => { if (key(x) === want) out.push(x._ref); for (const c of x.children ?? []) visit(c); };
  for (const r of state.view?.resolved ?? []) visit(r);
  select(out);
}

// ───────────────────────── pages

export function switchPage(id) {
  const current = tab();
  if (!current || !pageById(current.doc, id) || current.view.pageId === id) return;
  state.view?.finishText();
  current.view.pageId = id;
  state.selection = [];
  state.view?.render();
  app.afterChange?.();
}

export function addPage() {
  const current = tab();
  if (!current) return;
  const p = change('op.addPage', (d) => {
    const pg = createPage(`${t('page.default')} ${d.pages.length + 1}`);
    d.pages.push(pg);
    return pg;
  });
  if (p) switchPage(p.id);
}

/** A new empty screen right of the page's screens (the size of the last one), started as a flow if the page has none. */
export function addScreen() {
  const current = tab();
  if (!current) return null;
  const frames = topFrames(current.page).filter((f) => current.page.children.includes(f));
  const last = frames.at(-1);
  const w = last?.width ?? 393; const hh = last?.height ?? 852;
  const right = frames.reduce((m, f) => Math.max(m, (f.x ?? 0) + f.width), -80);
  const node = buildPreset('screen', w, hh);
  node.x = round(right + 80); node.y = round(last?.y ?? 0);
  node.name = nextName(current.page, t('screen.default'));
  change('op.addScreen', (d, pg) => { insertNode(d, pg.id, null, node); if (!(pg.flows ?? []).length) addFlow(pg, node.id, node.name); });
  select([node.id]);
  state.view?.zoomSelection();
  return node.id;
}

/** Copies of the selected screens next to them (on the right), for the next step of a flow. */
export function duplicateScreen() {
  const ids = storedIds().filter((id) => { const at = locate(doc(), id); return at && !at.parent && FRAME_LIKE.has(at.node.type); });
  if (!ids.length) return;
  const gap = 80;
  const copies = change('op.duplicateScreen', (d) => ids.map((id) => { const w = locate(d, id).node.width; return E.duplicate(d, [id], { dx: w + gap, dy: 0 })[0]; }));
  select(copies ?? []);
  state.view?.zoomSelection();
}

export async function renamePage(id) {
  const pg = pageById(doc(), id);
  if (!pg) return;
  const value = await prompt({ title: t('page.rename'), label: t('design.name'), value: pg.name, icon: 'pagesPanel' });
  if (value?.trim()) change('op.renamePage', (d) => { pageById(d, id).name = value.trim(); });
}

export function duplicatePage(id) {
  const pg = pageById(doc(), id);
  if (!pg) return;
  const copy = change('op.addPage', (d) => {
    const source = pageById(d, id);
    const out = { ...clone(source), id: newId('p'), name: `${source.name} ${t('page.copy')}` };
    out.children = source.children.map((c) => cloneWithNewIds(c).node);
    out.flows = [];
    d.pages.splice(d.pages.indexOf(source) + 1, 0, out);
    return out;
  });
  if (copy) switchPage(copy.id);
}

export function deletePage(id) {
  const d = doc();
  if (!d || d.pages.length < 2) { notify('info', t('notice.lastPage')); return; }
  const index = d.pages.findIndex((p) => p.id === id);
  change('op.deletePage', (x) => { x.pages = x.pages.filter((p) => p.id !== id); });
  const current = tab();
  if (!pageById(current.doc, current.view.pageId)) switchPage(current.doc.pages[Math.max(0, index - 1)].id);
}

export function movePage(id, step) {
  change('op.order', (d) => { const i = d.pages.findIndex((p) => p.id === id); const j = i + step; if (i < 0 || j < 0 || j >= d.pages.length) return; const [p] = d.pages.splice(i, 1); d.pages.splice(j, 0, p); });
}

// ───────────────────────── layers panel drag and drop

/** Moves a layer before / after / into another (layers panel). */
export function dropLayer(id, targetRef, where) {
  const d = doc();
  if (!d || splitRef(targetRef).inInstance || id === targetRef) return;
  const target = locate(d, targetRef);
  const moving = locate(d, id);
  if (!target || !moving) return;
  let inside = false; for (let p = target; p; p = p.parent ? locate(d, p.parent.id) : null) if (p.node.id === id) inside = true;
  if (inside) return;
  change('op.order', (x) => {
    if (where === 'inside' && childrenOf(target.node) && ['FRAME', 'GROUP', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'BOOLEAN'].includes(target.node.type)) { reparent(x, id, targetRef, null, { keepPosition: true }); return; }
    const parentId = target.parent?.id ?? null;
    if ((moving.parent?.id ?? null) !== parentId) reparent(x, id, parentId, null, { keepPosition: true });
    const list = parentId ? findNode(x, parentId).children : pageById(x, target.page.id).children;
    const from = list.findIndex((n) => n.id === id);
    const [node] = list.splice(from, 1);
    let to = list.findIndex((n) => n.id === targetRef);
    // The panel lists the top layer first: "above" in the panel is after in the list.
    if (where === 'before') to += 1;
    list.splice(Math.max(0, to), 0, node);
  });
  select([id]);
}

// ───────────────────────── pictures and SVG

export function viewCenter() {
  const v = state.view;
  if (!v) return { x: 0, y: 0 };
  const r = v.viewport.getBoundingClientRect();
  return v.toPage(r.left + r.width / 2, r.top + r.height / 2);
}

const imageSize = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve({ width: img.naturalWidth || 200, height: img.naturalHeight || 200 }); img.onerror = () => resolve({ width: 200, height: 200 }); img.src = src; });

/** Pictures as rectangles with an image fill (the image tool, drops, File › Place image). */
export async function placeImages(list, point = null) {
  const current = tab();
  if (!current || !list.length) return [];
  const placed = [];
  const at = point ?? viewCenter();
  for (const [i, item] of list.entries()) {
    const size = await imageSize(item.src);
    const k = Math.min(1, 800 / Math.max(size.width, size.height));
    placed.push({ id: newId('img'), src: item.src, name: item.name, width: Math.round(size.width * k), height: Math.round(size.height * k), natural: size, offset: i * 24 });
  }
  const target = E.frameAt(state.view?.resolved ?? [], at, new Set());
  const parentId = target && !splitRef(target._ref).inInstance ? target._ref : null;
  const ids = change('op.placeImage', (d, p) => placed.map((img) => {
    d.images = d.images ?? {};
    d.images[img.id] = { src: img.src, width: img.natural.width, height: img.natural.height };
    const local = toParent(parentId, { x: at.x - (point ? 0 : img.width / 2) + img.offset, y: at.y - (point ? 0 : img.height / 2) + img.offset });
    const node = createNode('RECTANGLE', { name: img.name || 'Image', x: round(local.x), y: round(local.y), width: img.width, height: img.height, fills: [imagePaint(img.id, 'fill')] });
    insertNode(d, p.id, parentId, node);
    return node.id;
  }));
  select(ids ?? []);
  if (!state.toolLocked) app.setTool?.('move');
  return ids ?? [];
}

/** An SVG drawing as editable layers. */
export function placeSvg(text, name = 'SVG', point = null) {
  const current = tab();
  if (!current) return null;
  try {
    const { node, images } = importSvg(text, { name });
    const at = point ?? viewCenter();
    node.x = round(at.x - (point ? 0 : node.width / 2));
    node.y = round(at.y - (point ? 0 : node.height / 2));
    change('op.placeSvg', (d, p) => { d.images = { ...(d.images ?? {}), ...images }; insertNode(d, p.id, null, node); });
    select([node.id]);
    return node.id;
  } catch (error) {
    showError('error.svg', error, name);
    return null;
  }
}

// ───────────────────────── comments

export async function newComment({ nodeId, x, y }) {
  const text = await prompt({ title: t('comments.new'), label: t('comments.text'), value: '', icon: 'comment' });
  if (!text?.trim()) return;
  const c = change('op.comment', (d, p) => addComment(d, { pageId: p.id, nodeId, x, y, author: state.settings.authorName, text: text.trim() }));
  if (c) openComment(c.id);
}

export function openComment(id) {
  state.activeComment = id;
  app.updateSettings?.({ rightTab: 'comments', showRightPanel: true });
  app.renderRight?.();
  state.view?.renderOverlay();
}

export function gotoComment(id) {
  const c = (doc()?.comments ?? []).find((x) => x.id === id);
  if (!c) return;
  switchPage(c.pageId);
  state.activeComment = id;
  const base = c.nodeId ? resolvedOf(c.nodeId) : null;
  const p = base ? applyM(base._m, { x: c.x, y: c.y }) : { x: c.x, y: c.y };
  state.view?.fitBox({ x: p.x - 200, y: p.y - 150, width: 400, height: 300 }, { max: Math.max(1, state.view.zoom) });
  app.renderRight?.();
}

// ───────────────────────── going to a layer

/** Shows a layer: its page, selected, zoomed to. */
export function goTo(ref, pageId = null) {
  if (pageId) switchPage(pageId);
  state.view?.render();
  select([ref]);
  const n = resolvedOf(ref);
  if (n) {
    let open = n._parent;
    while (open) { state.expanded.add(open._ref); open = open._parent; }
    state.view.zoomSelection();
  }
  app.renderLeft?.();
}

// ───────────────────────── find and replace

export function findResults({ text, inNames = true, inText = true, matchCase = false, allPages = true }) {
  const d = doc();
  if (!d || !String(text ?? '').trim()) return [];
  const found = findLayers(d, String(text), { inNames, inText, caseSensitive: matchCase, pageId: allPages ? null : page().id });
  return found.slice(0, 500).map(({ page: pg, node }) => {
    const path = [];
    for (let at = locate(d, node.id); at?.parent; at = locate(d, at.parent.id)) path.unshift(at.parent.name);
    const chars = node.type === 'TEXT' ? String(node.characters ?? '') : '';
    return { ref: node.id, pageId: pg.id, name: node.name, icon: layerIcon(node), snippet: chars.length > 60 ? `${chars.slice(0, 60)}…` : chars, page: pg.name, path: [pg.name, ...path].join(' / ') };
  });
}

export function findSelectAll(query) {
  const results = findResults(query).filter((r) => r.pageId === page().id);
  select(results.map((r) => r.ref));
  if (results.length) state.view?.zoomSelection();
}

export function findReplace(query) {
  const count = change('op.replace', (d, p) => replaceText(d, String(query.text ?? ''), String(query.replace ?? ''), { caseSensitive: Boolean(query.matchCase), pageId: query.allPages ? null : p.id }));
  notify('success', t('notice.replaced', { count: count ?? 0 }));
  return count ?? 0;
}

// ───────────────────────── text

/** Bold / italic / underline / size steps for selected text layers. */
export function textStyle(patchFor) {
  const nodes = selNodes().filter((n) => n.type === 'TEXT');
  if (!nodes.length) return;
  change('op.text', (d) => {
    for (const n of nodes) {
      const patch = patchFor(n);
      if (splitRef(n._ref).inInstance) setOverride(d, n._ref, patch);
      else Object.assign(findNode(d, n._ref), patch);
    }
  });
}

export const hasText = () => selNodes().some((n) => n.type === 'TEXT');

/** The union of the selection's boxes (page coordinates). */
export const selectionBox = () => unionBoxes(selNodes().map((n) => n._box));

/** Popups: find results go back to the find popup. */
export function postFindResults(query) { popups.post('find', { type: 'find-results', results: findResults(query) }); }
