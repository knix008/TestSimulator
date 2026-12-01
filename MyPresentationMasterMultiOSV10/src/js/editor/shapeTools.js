// Merge Shapes (Union, Combine, Fragment, Intersect, Subtract), Convert to Freeform, Break
// Apart (Keynote) and Edit Points (drag points and handles, add / delete points, smooth /
// straight / corner points, open / close path).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { clamp, rotatePt, deepClone, uid } from '../core/util.js';
import { makeElement, findElement } from '../core/model.js';
import { shapeGeometry } from '../render/shapes.js';
import { renderSlide } from '../render/render.js';
import { parsePath, mapCmds, flattenCmds, booleanOp, fragment, ringsToBoxPath, boundsOfRings, splitSubpaths, serializePath, cmdsToNodes, nodesToCmds, splitSegment, setNodeType } from '../render/pathBool.js';
import { toast } from './dialogs.js';
import { canvas } from './canvas.js';
import { icon } from './uiIcons.js';

// ── geometry of an element ──
/** Outline commands in the element's own px box (0..w × 0..h). */
export function localCmds(e) {
  if (e.type === 'shape') {
    const g = shapeGeometry(e.shape || 'rect', e.w, e.h, e.adj);
    return parsePath(g.d);
  }
  if (e.type === 'freeform') return mapCmds(parsePath(e.path), (x, y) => [(x * e.w) / 1000, (y * e.h) / 1000]);
  if (e.type === 'image' && e.mask && e.mask !== 'rect') return parsePath(shapeGeometry(e.mask, e.w, e.h, e.maskAdj).d);
  return parsePath(`M0,0 L${e.w},0 L${e.w},${e.h} L0,${e.h} Z`);
}
/** Local px → slide px (flip, then rotate about the centre). */
export function toSlideFn(e) {
  const cx = e.w / 2, cy = e.h / 2;
  return (x, y) => {
    let lx = e.flipH ? e.w - x : x, ly = e.flipV ? e.h - y : y;
    const p = e.rot ? rotatePt(lx, ly, cx, cy, e.rot) : { x: lx, y: ly };
    return [p.x + e.x, p.y + e.y];
  };
}
export function toLocalFn(e) {
  const cx = e.w / 2, cy = e.h / 2;
  return (sx, sy) => {
    const p = e.rot ? rotatePt(sx - e.x, sy - e.y, cx, cy, -e.rot) : { x: sx - e.x, y: sy - e.y };
    return [e.flipH ? e.w - p.x : p.x, e.flipV ? e.h - p.y : p.y];
  };
}
function shapeInput(e) {
  const cmds = mapCmds(localCmds(e), toSlideFn(e));
  return { rings: flattenCmds(cmds, 2), rule: e.fillRule === 'evenodd' ? 'evenodd' : 'nonzero' };
}

const MERGEABLE = new Set(['shape', 'freeform', 'text', 'image', 'icon']);
export const MERGE_OPS = ['union', 'combine', 'fragment', 'intersect', 'subtract'];
export function canMerge() { const s = store.selected(); return s.length >= 2 && s.every((e) => MERGEABLE.has(e.type)); }

/** Freeform elements for result rings (slide px), styled like `proto`. */
function freeformFromRings(rings, proto, name) {
  const { d, box } = ringsToBoxPath(rings);
  return makeElement('freeform', {
    name, x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h), path: d, closed: true, fillRule: 'evenodd',
    fill: deepClone(proto.fill && proto.fill.type ? proto.fill : { type: 'solid', color: 'theme:accent1' }),
    line: deepClone(proto.line ? { head: 'none', tail: 'none', dash: 'solid', ...proto.line } : { color: 'theme:accent1', width: 0, dash: 'solid', head: 'none', tail: 'none' }),
    ...(proto.shadow ? { shadow: deepClone(proto.shadow) } : {}), ...(proto.glow ? { glow: deepClone(proto.glow) } : {}), ...(proto.format3d ? { format3d: deepClone(proto.format3d) } : {}),
    ...(proto.softEdge ? { softEdge: proto.softEdge } : {}), ...(proto.reflection ? { reflection: deepClone(proto.reflection) } : {}), opacity: proto.opacity ?? 1,
  });
}

/** Merge the selected shapes. Returns the new element ids. */
export function mergeShapes(op) {
  const els = store.selected();
  if (els.length < 2 || !els.every((e) => MERGEABLE.has(e.type))) { toast(t('tx.mergeNeedTwo')); return []; }
  if (els.some((e) => e.locked)) { toast(t('tx.mergeLocked')); return []; }
  const shapes = els.map(shapeInput);
  const proto = els[0];
  let results;
  try {
    if (op === 'fragment') results = fragment(shapes).map((comp) => freeformFromRings(comp, proto, t('tx.fragmentName')));
    else {
      const rings = booleanOp(shapes, op);
      results = rings.length ? (op === 'combine' || op === 'union' || op === 'subtract' || op === 'intersect' ? [freeformFromRings(rings, proto, t(`tx.merge${op[0].toUpperCase()}${op.slice(1)}`))] : []) : [];
    }
  } catch (e) { toast(String(e.message || e), { kind: 'error' }); return []; }
  if (!results.length) { toast(t('tx.mergeEmpty')); return []; }
  // the first shape's text stays with the merged shape
  if (proto.text && results.length && op !== 'fragment') results[0].text = deepClone(proto.text);
  const ids = els.map((e) => e.id);
  store.change(t(`tx.merge${op[0].toUpperCase()}${op.slice(1)}`), () => {
    const s = store.slide;
    const at = Math.max(0, s.elements.findIndex((e) => e.id === ids[0]));
    s.elements = s.elements.filter((e) => !ids.includes(e.id));
    s.elements.splice(Math.min(at, s.elements.length), 0, ...results);
    s.animations = (s.animations || []).map((a) => (a.target === ids[0] ? { ...a, target: results[0].id } : a)).filter((a) => !ids.includes(a.target));
  });
  store.select(results.map((r) => r.id));
  return results.map((r) => r.id);
}

/** Path commands → 1000-box path data. */
function boxPath(cmds, w, h) { return serializePath(mapCmds(cmds, (x, y) => [(x / Math.max(1e-6, w)) * 1000, (y / Math.max(1e-6, h)) * 1000])); }

/** Turn a shape into a freeform with the same outline (in place, same id). */
export function convertToFreeform(e) {
  if (e.type !== 'shape') return e;
  const cmds = localCmds(e);
  e.type = 'freeform';
  e.path = boxPath(cmds, e.w, e.h);
  e.closed = true;
  e.fillRule = 'nonzero';
  e.line = { head: 'none', tail: 'none', dash: 'solid', ...(e.line || {}) };
  if (!(e.line.width > 0)) e.line.width = 0;
  if (e.text && !e.text.paragraphs?.some((p) => p.runs.some((r) => r.text))) delete e.text;
  delete e.shape; delete e.adj;
  return e;
}
export function toFreeformSel() {
  const els = store.selected().filter((e) => e.type === 'shape' && !e.locked);
  if (!els.length) return;
  store.change(t('tx.toFreeform'), () => { for (const e of els) { const f = findElement(store.slide, e.id); if (f) convertToFreeform(f.el); } });
}

/** Keynote "Break Apart": every closed sub-path of a freeform (or a shape) becomes its own shape. */
export function breakApart() {
  const els = store.selected().filter((e) => (e.type === 'freeform' || e.type === 'shape') && !e.locked);
  if (!els.length) { toast(t('tx.breakNothing')); return []; }
  const made = [];
  store.change(t('tx.breakApart'), () => {
    const s = store.slide;
    for (const e0 of els) {
      const f = findElement(s, e0.id);
      if (!f) continue;
      const e = f.el;
      const subs = splitSubpaths(localCmds(e));
      if (subs.length < 2) continue;
      const pieces = subs.map((sp) => {
        const b = boundsOfRings(flattenCmds(sp.cmds, 2));
        const w = Math.max(1, b.w), hh = Math.max(1, b.h);
        const cmds = mapCmds(sp.cmds, (x, y) => [x - b.x, y - b.y]);
        // the piece's centre in slide space (flip / rotation of the whole shape)
        const [cx, cy] = toSlideFn(e)(b.x + b.w / 2, b.y + b.h / 2);
        const flipX = e.flipH, flipY = e.flipV;
        return makeElement('freeform', { ...deepClone({ fill: e.fill, line: e.line, shadow: e.shadow, glow: e.glow, format3d: e.format3d, opacity: e.opacity }),
          name: `${e.name || t('tx.piece')} ${0}`, x: cx - w / 2, y: cy - hh / 2, w, h: hh, rot: e.rot || 0, flipH: !!flipX, flipV: !!flipY,
          path: boxPath(cmds, w, hh), closed: sp.closed, fillRule: 'nonzero', id: uid('e') });
      });
      pieces.forEach((p, i) => { p.name = `${e.name || t('tx.piece')} ${i + 1}`; if (!p.shadow) delete p.shadow; if (!p.glow) delete p.glow; if (!p.format3d) delete p.format3d; });
      const idx = f.list.indexOf(e);
      f.list.splice(idx, 1, ...pieces);
      s.animations = (s.animations || []).filter((a) => a.target !== e.id);
      made.push(...pieces.map((p) => p.id));
    }
  });
  if (made.length) store.select(made); else toast(t('tx.breakNothing'));
  return made;
}

// ── Edit Points ──
const SVGNS = 'http://www.w3.org/2000/svg';
export { cmdsToNodes, nodesToCmds, splitSegment, setNodeType };
export const pointEdit = { id: null, subs: null, sel: null, drag: false };

export function startEditPoints(id = store.selection[0]) {
  const f = id && findElement(store.slide, id);
  if (!f || f.el.locked || !(f.el.type === 'freeform' || f.el.type === 'shape')) { toast(t('tx.editPointsNeed')); return; }
  if (f.el.type === 'shape') store.change(t('tx.toFreeform'), () => convertToFreeform(findElement(store.slide, id).el));
  const el = findElement(store.slide, id).el;
  pointEdit.id = id;
  pointEdit.subs = cmdsToNodes(localCmds(el));
  pointEdit.sel = null;
  canvas.drawOverlay();
  toast(t('tx.editPointsHint'));
}
export function stopEditPoints() {
  if (!pointEdit.id) return;
  pointEdit.id = null; pointEdit.subs = null; pointEdit.sel = null;
  canvas.drawOverlay();
}
export const editingPoints = () => !!pointEdit.id;

/** Write the nodes back (re-fitting the box to the new outline). live: only redraw the element. */
function commitNodes(live = false) {
  const f = findElement(store.slide, pointEdit.id);
  if (!f) return;
  const e = f.el;
  const cmds = nodesToCmds(pointEdit.subs);
  const b = boundsOfRings(flattenCmds(cmds, 2));
  if (live) {
    const tmp = { ...e };
    applyBox(tmp, cmds, b);
    const node = canvas.elNode(e.id);
    if (node) {
      const html = renderSlide({ id: 'tmp', elements: [tmp], background: { type: 'none' }, hideMaster: true }, store.doc, { mode: 'edit', mediaUrl: (mid) => store.mediaUrl(mid) }).querySelector('.el');
      if (html) { node.innerHTML = html.innerHTML; node.setAttribute('style', html.getAttribute('style')); }
    }
    return;
  }
  store.change(t('tx.editPoints'), () => { applyBox(findElement(store.slide, pointEdit.id).el, cmds, b); });
  // nodes follow the re-fitted box
  const e2 = findElement(store.slide, pointEdit.id).el;
  pointEdit.subs = cmdsToNodes(localCmds(e2));
}
function applyBox(e, cmds, b) {
  const w = Math.max(1, b.w), hh = Math.max(1, b.h);
  // keep the outline where it is on the slide: the new box's centre, in slide space
  const [cx, cy] = toSlideFn(e)(b.x + b.w / 2, b.y + b.h / 2);
  const shifted = mapCmds(cmds, (x, y) => [x - b.x, y - b.y]);
  e.path = serializePath(mapCmds(shifted, (x, y) => [(x / w) * 1000, (y / hh) * 1000]));
  e.closed = pointEdit.subs.some((s) => s.closed);
  e.x = cx - w / 2; e.y = cy - hh / 2; e.w = w; e.h = hh;
}

/** Draws the point editor into the canvas overlay (called after every overlay redraw). */
export function drawPointOverlay() {
  if (!pointEdit.id) return;
  const f = findElement(store.slide, pointEdit.id);
  if (!f || !store.selection.includes(pointEdit.id)) { pointEdit.id = null; return; }
  const e = f.el;
  const ov = canvas.overlay;
  ov.querySelectorAll('.sel-handle').forEach((x) => { x.style.display = 'none'; });
  const z = canvas.zoom, hl = canvas.host.offsetLeft, ht = canvas.host.offsetTop;
  const toS = toSlideFn(e);
  const S = (x, y) => { const [sx, sy] = toS(x, y); return [hl + sx * z, ht + sy * z]; };
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'pt-overlay');
  svg.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none';
  const mk = (tag, attrs) => { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.appendChild(n); return n; };
  // segments (hit targets: click adds a point)
  pointEdit.subs.forEach((sp, si) => {
    const n = sp.nodes.length;
    const segs = sp.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
      const p0 = S(a.x, a.y), p3 = S(b.x, b.y), p1 = a.out ? S(...a.out) : p0, p2 = b.in ? S(...b.in) : p3;
      const d = `M${p0} C${p1} ${p2} ${p3}`;
      mk('path', { d, fill: 'none', stroke: '#ef4444', 'stroke-width': 1.5, 'stroke-dasharray': '4 3' });
      const hit = mk('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 12, class: 'pt-seg', 'data-sp': si, 'data-i': i });
      hit.style.pointerEvents = 'stroke';
      hit.style.cursor = 'copy';
      hit.addEventListener('pointerdown', (ev) => onSegDown(ev, si, i, e));
      hit.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); pointMenu(ev, { si, seg: i, at: ev }); });
    }
  });
  // handles of the selected point (and its neighbours)
  const sel = pointEdit.sel;
  if (sel) {
    const sp = pointEdit.subs[sel.si];
    const show = [sel.i, (sel.i - 1 + sp.nodes.length) % sp.nodes.length, (sel.i + 1) % sp.nodes.length];
    for (const idx of new Set(show)) {
      const n = sp.nodes[idx];
      if (!n) continue;
      for (const which of ['in', 'out']) {
        if (!n[which] || (idx !== sel.i && ((which === 'in' && idx !== show[2]) || (which === 'out' && idx !== show[1])))) continue;
        const a = S(n.x, n.y), b = S(...n[which]);
        mk('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: '#2563eb', 'stroke-width': 1 });
        const c = mk('circle', { cx: b[0], cy: b[1], r: 4.5, fill: '#fff', stroke: '#2563eb', 'stroke-width': 1.5, class: 'pt-handle', 'data-which': which });
        c.style.pointerEvents = 'all'; c.style.cursor = 'move';
        c.addEventListener('pointerdown', (ev) => onHandleDown(ev, sel.si, idx, which, e));
      }
    }
  }
  // anchors
  pointEdit.subs.forEach((sp, si) => sp.nodes.forEach((n, i) => {
    const [x, y] = S(n.x, n.y);
    const on = sel && sel.si === si && sel.i === i;
    const r = mk('rect', { x: x - 4.5, y: y - 4.5, width: 9, height: 9, fill: on ? '#2563eb' : '#111827', stroke: '#fff', 'stroke-width': 1.2, class: 'pt-node', 'data-sp': si, 'data-i': i });
    r.style.pointerEvents = 'all'; r.style.cursor = 'move';
    r.addEventListener('pointerdown', (ev) => onNodeDown(ev, si, i, e));
    r.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); pointEdit.sel = { si, i }; pointMenu(ev, { si, i }); });
  }));
  ov.appendChild(svg);
}

function dragLoop(ev, move, up) {
  ev.preventDefault(); ev.stopPropagation();
  // window listeners: the overlay is redrawn (its nodes replaced) while dragging
  const win = ev.currentTarget.ownerDocument.defaultView;
  const mv = (e2) => { if (e2.pointerId === ev.pointerId) move(e2); };
  const end = (e2) => { if (e2.pointerId !== ev.pointerId) return; win.removeEventListener('pointermove', mv); win.removeEventListener('pointerup', end); win.removeEventListener('pointercancel', end); up(e2); };
  win.addEventListener('pointermove', mv);
  win.addEventListener('pointerup', end);
  win.addEventListener('pointercancel', end);
}
function localAt(ev, e) { const p = canvas.toSlide(ev); return toLocalFn(e)(p.x, p.y); }

function onNodeDown(ev, si, i, e) {
  if (ev.button === 2) return;
  const sp = pointEdit.subs[si];
  if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); ev.stopPropagation(); deletePoint(si, i); return; }
  pointEdit.sel = { si, i };
  const n = sp.nodes[i];
  const start = localAt(ev, e), n0 = { x: n.x, y: n.y, in: n.in && [...n.in], out: n.out && [...n.out] };
  let moved = false;
  dragLoop(ev, (e2) => {
    const p = localAt(e2, e);
    const dx = p[0] - start[0], dy = p[1] - start[1];
    if (!moved && Math.hypot(dx, dy) * canvas.zoom < 2) return;
    moved = true;
    n.x = n0.x + dx; n.y = n0.y + dy;
    if (n0.in) n.in = [n0.in[0] + dx, n0.in[1] + dy];
    if (n0.out) n.out = [n0.out[0] + dx, n0.out[1] + dy];
    commitNodes(true); redrawOnly();
  }, () => { if (moved) commitNodes(false); canvas.drawOverlay(); });
}
function onHandleDown(ev, si, i, which, e) {
  const n = pointEdit.subs[si].nodes[i];
  dragLoop(ev, (e2) => {
    const p = localAt(e2, e);
    n[which] = p;
    const other = which === 'in' ? 'out' : 'in';
    if ((n.type === 'smooth' || n.type === 'straight') && n[other]) {
      const dx = n.x - p[0], dy = n.y - p[1], len = Math.hypot(dx, dy) || 1;
      const keep = n.type === 'smooth' ? len : Math.hypot(n[other][0] - n.x, n[other][1] - n.y);
      n[other] = [n.x + (dx / len) * keep, n.y + (dy / len) * keep];
    }
    commitNodes(true); redrawOnly();
  }, () => { commitNodes(false); canvas.drawOverlay(); });
}
function onSegDown(ev, si, i, e) {
  if (ev.button === 2) return;
  // a click on a segment adds a point there (and drags it)
  const sp = pointEdit.subs[si];
  const p = localAt(ev, e);
  const u = nearestU(sp, i, p);
  const ni = splitSegment(sp, i, u);
  pointEdit.sel = { si, i: ni };
  onNodeDown(ev, si, ni, e);
}
function nearestU(sp, i, p) {
  const n = sp.nodes.length, a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
  const p0 = [a.x, a.y], p1 = a.out || p0, p3 = [b.x, b.y], p2 = b.in || p3;
  let best = 0.5, bd = Infinity;
  for (let k = 1; k < 64; k++) {
    const u = k / 64, m = 1 - u;
    const x = m * m * m * p0[0] + 3 * m * m * u * p1[0] + 3 * m * u * u * p2[0] + u * u * u * p3[0];
    const y = m * m * m * p0[1] + 3 * m * m * u * p1[1] + 3 * m * u * u * p2[1] + u * u * u * p3[1];
    const d = Math.hypot(x - p[0], y - p[1]);
    if (d < bd) { bd = d; best = u; }
  }
  return best;
}
function redrawOnly() {
  canvas.overlay.querySelectorAll('.pt-overlay').forEach((x) => x.remove());
  drawPointOverlay();
}

export function deletePoint(si = pointEdit.sel?.si, i = pointEdit.sel?.i) {
  if (si == null || i == null) return;
  const sp = pointEdit.subs[si];
  if (sp.nodes.length <= 2) { toast(t('tx.pointMin')); return; }
  sp.nodes.splice(i, 1);
  pointEdit.sel = null;
  commitNodes(false);
  canvas.drawOverlay();
}
export function addPointAfter(si = pointEdit.sel?.si, i = pointEdit.sel?.i) {
  if (si == null || i == null) return;
  const sp = pointEdit.subs[si];
  if (!sp.closed && i >= sp.nodes.length - 1) i = sp.nodes.length - 2;
  const ni = splitSegment(sp, i, 0.5);
  pointEdit.sel = { si, i: ni };
  commitNodes(false); canvas.drawOverlay();
}
export function setPointType(type) {
  const sel = pointEdit.sel;
  if (!sel) return;
  const sp = pointEdit.subs[sel.si];
  setNodeType(sp.nodes[sel.i], type, sp, sel.i);
  commitNodes(false); canvas.drawOverlay();
}
export function toggleClosed(si = pointEdit.sel?.si ?? 0, at = pointEdit.sel?.i) {
  const sp = pointEdit.subs[si];
  if (!sp) return;
  if (sp.closed) {
    // open the path at the selected point (it is doubled: the path now starts and ends there)
    const i = at ?? 0;
    const nodes = [...sp.nodes.slice(i), ...sp.nodes.slice(0, i)];
    const first = nodes[0];
    nodes.push({ ...first, in: first.in && [...first.in], out: null, type: 'corner' });
    nodes[0] = { ...first, in: null };
    sp.nodes = nodes;
    sp.closed = false;
  } else sp.closed = true;
  commitNodes(false);
  canvas.drawOverlay();
}
function pointMenu(ev, at) {
  const sel = pointEdit.sel;
  const sp = pointEdit.subs[at.si];
  const node = at.i != null ? sp.nodes[at.i] : null;
  const items = [];
  if (at.seg != null) items.push({ label: t('tx.addPoint'), icon: icon('pointAdd'), action: () => { const e = findElement(store.slide, pointEdit.id).el; const u = nearestU(sp, at.seg, localAt(at.at, e)); pointEdit.sel = { si: at.si, i: splitSegment(sp, at.seg, u) }; commitNodes(false); canvas.drawOverlay(); } });
  if (node) {
    items.push({ label: t('tx.addPoint'), icon: icon('pointAdd'), action: () => addPointAfter(at.si, at.i) });
    items.push({ label: t('tx.deletePoint'), icon: icon('pointDel'), action: () => deletePoint(at.si, at.i) });
    items.push({ separator: true });
    for (const [type, ic] of [['smooth', 'pointSmooth'], ['straight', 'pointStraight'], ['corner', 'pointCorner']]) items.push({ label: t(`tx.pt_${type}`), icon: icon(ic), checked: node.type === type, action: () => { pointEdit.sel = { si: at.si, i: at.i }; setPointType(type); } });
  }
  items.push({ separator: true }, { label: t(sp.closed ? 'tx.openPath' : 'tx.closePath'), icon: icon(sp.closed ? 'pathOpen' : 'pathClose'), action: () => toggleClosed(at.si, at.i ?? sel?.i) },
    { label: t('tx.exitEditPoints'), icon: icon('close'), action: () => stopEditPoints() });
  window.ContextMenu?.show(ev.clientX, ev.clientY, items);
}

export const _test = { clamp };
