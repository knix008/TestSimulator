// Draw mode (package draw): drawing on the editing canvas —
// pens, pencil, highlighter (pressure → width, smoothing), the three erasers, lasso select,
// the on-slide ruler, Ink to Shape mode and the pen presets (settings 'drawPens').
// The canvas hands pointer-downs to the active tool (tool.onDown, editor/canvas.js startDraw).
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { Emitter, uid, boundsOf } from '../core/util.js';
import { makeElement, findElement } from '../core/model.js';
import { canvas, endsToBox } from '../editor/canvas.js';
import * as ops from '../editor/ops.js';
import * as G from './inkGeom.js';
import { recognizeShape, isCaret } from './recognize.js';
import { inkSvgBody } from '../render/ink.js';

export const PEN_WIDTHS = [1, 2, 3.5, 6, 10];          // px (≈ 0.25, 0.5, 1, 1.5, 2.5 mm)
export const HIGHLIGHTER_WIDTHS = [8, 15, 23, 30, 38];  // px (≈ 2 … 10 mm)
export const PEN_COLORS = ['#000000', '#ffffff', '#7f7f7f', '#e71224', '#ff6600', '#ffc114', '#ffff00', '#66cc00', '#33cccc', '#0099ff', '#004b8d', '#7030a0', '#ff66cc', '#8b4513', '#00b050', '#c00000'];
export const HIGHLIGHT_COLORS = ['#ffff00', '#00ff00', '#ff66cc', '#00ffff', '#ff6600', '#0066ff', '#ff00ff', '#ff0000', '#a0a0a0'];   // the same list as the slide show's highlighter (show/inkTools.js HL_SWATCHES)

export const DEFAULT_PENS = [
  { id: 'p1', tool: 'pen', color: '#000000', width: 2, effect: 'none' },
  { id: 'p2', tool: 'pen', color: '#e71224', width: 3.5, effect: 'none' },
  { id: 'p3', tool: 'pen', color: '#0099ff', width: 3.5, effect: 'galaxy' },
  { id: 'p4', tool: 'pencil', color: '#404040', width: 2, effect: 'none' },
  { id: 'p5', tool: 'highlighter', color: '#ffff00', width: 15, effect: 'none' },
  { id: 'p6', tool: 'highlighter', color: '#00ff00', width: 15, effect: 'none' },
];

class DrawState extends Emitter {
  constructor() {
    super();
    this.open = false;          // the Draw bar is shown
    this.tool = null;           // null | 'pen' | 'eraser' | 'lasso'
    this.penId = null;          // the active pen preset
    this.eraser = 'stroke';     // 'stroke' | 'point' | 'segment'
    this.ruler = null;          // { x, y, angle } (slide px, degrees) — the drawing edge
    this.inkToShape = false;
    this.session = null;        // the ink element strokes are being added to
    this.lastLine = null;       // Ink to Shape: the last line made (a "V" next to it adds a head)
  }
  get pens() { const p = settings.get('drawPens'); return Array.isArray(p) && p.length ? p : DEFAULT_PENS; }
  set pens(list) { settings.set('drawPens', list); this.emit('pens'); }
  get pen() { return this.pens.find((p) => p.id === this.penId) || null; }
  get smoothing() { const v = settings.get('drawSmoothing'); return typeof v === 'number' ? v : 0.5; }
  get usePressure() { return settings.get('drawPressure') !== false; }
  get touch() { return settings.get('drawTouch') !== false; }
  get eraserSize() { const v = settings.get('drawEraserSize'); return typeof v === 'number' ? v : 10; }
}
export const draw = new DrawState();

const changed = () => draw.emit('change');

// ── tools ──
export function setOpen(on) {
  draw.open = on;
  if (!on) setTool(null);
  changed();
}
export function selectPen(id) {
  draw.penId = id;
  activate('pen');
}
export function setEraser(mode) {
  if (mode) draw.eraser = mode;
  activate('eraser');
}
export function setLasso() { activate('lasso'); }
export function setTool(kind) {
  if (!kind) { draw.tool = null; if (canvas.tool?.draw) canvas.setTool(null); hideLive(); changed(); return; }
  activate(kind);
}
function activate(kind) {
  if (!store.doc) return;
  if (kind === 'pen' && !draw.pen) draw.penId = draw.pens[0]?.id;
  draw.tool = kind;
  draw.session = null;
  if (!draw.open) draw.open = true;
  // its pointer goes with the tool, so it shows over objects too (canvas.setTool)
  canvas.setTool({ kind: 'draw', draw: kind, sticky: true, cursor: kind === 'pen' ? penCursor(draw.pen) : kind === 'eraser' ? eraserCursor() : 'crosshair', onDown: (e, p) => onDown(e, p) });
  canvas.scroll.style.touchAction = draw.touch ? 'none' : '';
  changed();
}
function penCursor(pen) {
  const c = pen?.color || '#000';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M3 21l2-6L16 4l4 4L9 19z" fill="${c}" stroke="#fff" stroke-width="1"/><circle cx="3.5" cy="20.5" r="1.5" fill="${c}" stroke="#000" stroke-width=".5"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 2 22, crosshair`;
}
function eraserCursor() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M3 15l8-8 8 8-5 5H8z" fill="#f9a8d4" stroke="#831843" stroke-width="1.2"/><path d="M7 11l8 8" stroke="#831843" stroke-width="1.2"/></svg>';
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 4 20, cell`;
}

// ── pen presets ──
export function addPen(tool = 'pen', props = {}) {
  const base = tool === 'highlighter' ? { color: '#ffff00', width: 15 } : tool === 'pencil' ? { color: '#404040', width: 2 } : { color: '#000000', width: 2 };
  const pen = { id: uid('pen'), tool, effect: 'none', ...base, ...props };
  draw.pens = [...draw.pens, pen];
  selectPen(pen.id);
  return pen;
}
export function updatePen(id, props) {
  draw.pens = draw.pens.map((p) => (p.id === id ? { ...p, ...props } : p));
  if (draw.penId === id && draw.tool === 'pen') activate('pen');
  changed();
}
export function removePen(id = draw.penId) {
  const list = draw.pens.filter((p) => p.id !== id);
  draw.pens = list.length ? list : DEFAULT_PENS;
  if (draw.penId === id) { draw.penId = null; if (draw.tool === 'pen') setTool(null); }
  changed();
}
export function resetPens() { draw.pens = DEFAULT_PENS; changed(); }

// ── live layer (strokes being drawn, the lasso loop, the eraser circle) ──
let live = null;
function liveLayer() {
  if (live?.isConnected) return live;
  live = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  live.id = 'draw-live';
  live.setAttribute('class', 'draw-live');
  canvas.stage.appendChild(live);
  return live;
}
function placeLive() {
  const L = liveLayer();
  const d = store.doc, z = canvas.zoom;
  L.style.cssText = `position:absolute;left:${canvas.host.offsetLeft}px;top:${canvas.host.offsetTop}px;width:${d.size.w * z}px;height:${d.size.h * z}px;pointer-events:none;overflow:visible;z-index:6`;
  L.setAttribute('viewBox', `0 0 ${d.size.w} ${d.size.h}`);
  return L;
}
function hideLive() { if (live) live.innerHTML = ''; }

/** Pointer capture on the scroll box: the slide is redrawn under the pointer while erasing. */
function capture(e, move, up) {
  const tgt = canvas.scroll;
  try { tgt.setPointerCapture(e.pointerId); } catch { /* */ }
  const mv = (ev) => { if (ev.pointerId === e.pointerId) move(ev); };
  const end = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    tgt.removeEventListener('pointermove', mv); tgt.removeEventListener('pointerup', end); tgt.removeEventListener('pointercancel', end);
    try { tgt.releasePointerCapture(e.pointerId); } catch { /* */ }
    up(ev);
  };
  tgt.addEventListener('pointermove', mv);
  tgt.addEventListener('pointerup', end);
  tgt.addEventListener('pointercancel', end);
}
const pointPressure = (e) => (draw.usePressure && e.pointerType !== 'mouse' && e.pressure > 0 ? e.pressure : 0.5);
function eventsOf(ev) { const list = ev.getCoalescedEvents?.(); return list && list.length ? list : [ev]; }

function onDown(e, p) {
  if (e.pointerType === 'touch' && !draw.touch) return;   // Draw with Touch off: touch scrolls / selects
  if (!store.slide) return;
  if (draw.tool === 'pen') return penDown(e, p);
  if (draw.tool === 'eraser') return eraserDown(e, p);
  if (draw.tool === 'lasso') return lassoDown(e, p);
}

// ── pen / pencil / highlighter ──
function penDown(e, p0) {
  const pen = draw.pen;
  if (!pen) return;
  const L = placeLive();
  const t0 = e.timeStamp || performance.now();
  const stroke = { tool: pen.tool, color: pen.color, width: pen.width, effect: pen.effect || 'none', opacity: pen.tool === 'highlighter' ? 0.5 : 1, pts: [[p0.x, p0.y, pointPressure(e), t0]] };
  const z = canvas.zoom;
  const paint = () => {
    const pts = draw.ruler ? G.snapToRuler(stroke.pts, draw.ruler, 24 / z) : stroke.pts;
    const d = store.doc.size;
    L.innerHTML = inkSvgBody({ id: 'live', w: d.w, h: d.h, view: { w: d.w, h: d.h }, strokes: [{ ...stroke, pts }] }, { idPrefix: 'drawlive', hit: false, resolve: (c) => c });
  };
  paint();
  capture(e, (ev) => {
    for (const c of eventsOf(ev)) {
      const p = canvas.toSlide(c);
      const last = stroke.pts.at(-1);
      if (Math.hypot(p.x - last[0], p.y - last[1]) < 0.6 / z) continue;
      stroke.pts.push([p.x, p.y, pointPressure(c), c.timeStamp || performance.now()]);
    }
    paint();
  }, () => {
    hideLive();
    if (draw.ruler) stroke.pts = G.snapToRuler(stroke.pts, draw.ruler, 24 / z);
    commitStroke(stroke);
  });
}

/** Smoothing + simplification, then Ink to Shape or into an ink element. */
export function commitStroke(stroke, { now = performance.now() } = {}) {
  // Ink to Shape reads the stroke as drawn (smoothing would round the corners off)
  if (draw.inkToShape && stroke.tool !== 'highlighter' && toShape(stroke)) return null;
  let pts = stroke.pts;
  if (pts.length > 2 && !draw.ruler) pts = G.smoothPoints(pts, draw.smoothing);
  pts = G.simplifyPoints(pts, 0.25);
  return addInk({ ...stroke, pts }, now);
}

function sig(el) { return `${el.x},${el.y},${el.w},${el.h},${el.rot},${el.flipH},${el.flipV},${el.strokes.length}`; }

/** Adds a stroke (slide coordinates, absolute event times) to the ink being drawn or a new ink element. */
export function addInk(stroke, now = performance.now()) {
  const slide = store.slide;
  const sess = draw.session;
  const start = stroke.pts[0][3] ?? now;
  const end = stroke.pts.at(-1)[3] ?? now;
  let target = sess && sess.slideId === slide.id ? findElement(slide, sess.elId)?.el : null;
  if (target && (target.type !== 'ink' || sig(target) !== sess.sig || start - sess.lastEnd > 2500)) target = null;
  if (target) {
    const b = G.strokesBounds([stroke]), tb = { x: target.x - 160, y: target.y - 160, w: target.w + 320, h: target.h + 320 };
    if (b.x > tb.x + tb.w || b.x + b.w < tb.x || b.y > tb.y + tb.h || b.y + b.h < tb.y) target = null;
  }
  const base = target ? sess.lastT + Math.min(Math.max(0, start - sess.lastEnd), 600) : 0;
  const rel = { ...stroke, pts: stroke.pts.map((q) => [q[0], q[1], q[2], Math.round(base + ((q[3] ?? start) - start))]) };
  let el;
  if (target) {
    store.change(t('draw.ink'), () => {
      const abs = G.toSlideStrokes(target);
      Object.assign(target, G.inkFromSlideStrokes([...abs, rel]));
    });
    el = findElement(store.slide, target.id).el;
  } else {
    el = makeElement('ink', { name: t('draw.inkName'), ...G.inkFromSlideStrokes([rel]) });
    ops.insertElement(el, { select: false, label: t('draw.ink') });
  }
  draw.session = { slideId: slide.id, elId: el.id, lastEnd: end, lastT: G.inkDuration(el.strokes), sig: sig(el) };
  draw.emit('ink', el);
  return el;
}

// ── Ink to Shape ──
/** Converts one stroke into a shape (or an arrow head onto the last line); true when it did. */
export function toShape(s) {
  const line = { color: s.color || '#000000', width: Math.max(1, Math.round(s.width * 10) / 10), dash: 'solid', head: 'none', tail: 'none' };
  // a "V" drawn at the end of the last converted line turns it into an arrow
  const caret = isCaret(s.pts);
  const last = draw.lastLine && findElement(store.slide, draw.lastLine)?.el;
  if (caret && last?.type === 'line') {
    const [a, b] = lineEndsOf(last);
    const tol = Math.max(28, caret.size * 0.8);
    const atB = Math.hypot(caret.tip.x - b.x, caret.tip.y - b.y) < tol, atA = Math.hypot(caret.tip.x - a.x, caret.tip.y - a.y) < tol;
    if (atB || atA) { ops.updateEl(last.id, t('draw.inkToShape'), (x) => { x.line = { ...x.line, [atB ? 'tail' : 'head']: 'triangle' }; }); return true; }
  }
  const r = recognizeShape(s.pts);
  if (!r) return false;
  const el = shapeElementFor(r, line);
  if (!el) return false;
  ops.insertElement(el, { select: false, label: t('draw.inkToShape') });
  draw.lastLine = el.type === 'line' ? el.id : null;
  draw.emit('shape', el, r);
  return true;
}
function lineEndsOf(e) {
  const x1 = e.flipH ? e.x + e.w : e.x, x2 = e.flipH ? e.x : e.x + e.w;
  const y1 = e.flipV ? e.y + e.h : e.y, y2 = e.flipV ? e.y : e.y + e.h;
  return [{ x: x1, y: y1 }, { x: x2, y: y2 }];
}
/** A recogniser result → a line / shape / freeform element with the ink's colour and width. */
export function shapeElementFor(r, line) {
  const name = t(`draw.shape.${r.kind}`);
  if (r.kind === 'line' || r.kind === 'arrow') {
    return makeElement('line', { name, ...endsToBox(r.a, r.b), rot: 0, line: { ...line, tail: r.kind === 'arrow' ? 'triangle' : 'none' } });
  }
  if (r.shape) {
    return makeElement('shape', { name, shape: r.shape, x: r.x, y: r.y, w: Math.max(4, r.w), h: Math.max(4, r.h), rot: r.rot || 0, flipH: !!r.flipH, flipV: !!r.flipV,
      adj: r.adj || null, fill: { type: 'none' }, line });
  }
  if (r.poly) {
    const b = boundsOf(r.poly.map(([x, y]) => ({ x, y, w: 0, h: 0 })));
    const w = Math.max(1, b.w), h = Math.max(1, b.h);
    const path = `${r.poly.map(([x, y], i) => `${i ? 'L' : 'M'}${Math.round(((x - b.x) / w) * 1000)} ${Math.round(((y - b.y) / h) * 1000)}`).join(' ')} Z`;
    return makeElement('freeform', { name, x: b.x, y: b.y, w, h, path, closed: true, fill: { type: 'none' }, line });
  }
  return null;
}
/** Convert to Shape: every stroke of the selected ink that looks like a shape becomes one. */
export function convertSelectionToShapes() {
  const inks = store.selected().filter((e) => e.type === 'ink');
  let n = 0;
  const made = [];
  store.change(t('draw.convertShape'), () => {
    for (const el of inks) {
      const abs = G.toSlideStrokes(el);
      const keep = [];
      for (const s of abs) {
        const r = s.tool !== 'highlighter' ? recognizeShape(s.pts) : null;
        const sh = r && shapeElementFor(r, { color: s.color, width: Math.max(1, s.width), dash: 'solid', head: 'none', tail: 'none' });
        if (sh) { store.slide.elements.push(sh); made.push(sh.id); n++; } else keep.push(s);
      }
      const list = store.slide.elements;
      if (!keep.length) { const i = list.findIndex((x) => x.id === el.id); if (i >= 0) list.splice(i, 1); store.slide.animations = (store.slide.animations || []).filter((a) => a.target !== el.id); }
      else if (keep.length !== abs.length) Object.assign(el, G.inkFromSlideStrokes(keep));
    }
  });
  if (made.length) store.select(made);
  return n;
}
export function setInkToShape(on = !draw.inkToShape) {
  draw.inkToShape = on;
  if (on && draw.tool !== 'pen') selectPen(draw.pens.find((p) => p.tool !== 'highlighter')?.id || draw.pens[0].id);
  changed();
}

// ── erasers ──
function inkEls() { return (store.slide?.elements || []).filter((e) => e.type === 'ink' && !e.locked && !e.hidden); }
function eraserDown(e, p0) {
  const L = placeLive();
  const z = canvas.zoom;
  const r = draw.eraser === 'point' ? draw.eraserSize : 6 / z;
  const key = `erase-${uid('x')}`;
  const ring = (p) => { L.innerHTML = `<circle cx="${p.x}" cy="${p.y}" r="${r}" fill="rgba(236,72,153,.15)" stroke="#ec4899" stroke-width="${1 / z}"/>`; };
  const at = (p) => { ring(p); eraseAt(p.x, p.y, r, key); };
  at(p0);
  capture(e, (ev) => { for (const c of eventsOf(ev)) at(canvas.toSlide(c)); }, () => { hideLive(); draw.session = null; });
}
/** Erases at a point on the current slide with the current eraser; returns true when ink changed. */
export function eraseAt(x, y, r, mergeKey = null) {
  const plan = [];
  for (const el of inkEls()) {
    const pad = r + 40;
    if (x < el.x - pad || x > el.x + el.w + pad || y < el.y - pad || y > el.y + el.h + pad) { if (!el.rot) continue; }
    const abs = G.toSlideStrokes(el);
    const next = G.erase(draw.eraser, abs, x, y, r);
    if (next.length !== abs.length || next.some((s, i) => s !== abs[i])) plan.push([el.id, next]);
  }
  if (!plan.length) return false;
  store.change(t('draw.eraser'), () => {
    const s = store.slide;
    for (const [id, next] of plan) {
      const f = findElement(s, id);
      if (!f) continue;
      if (!next.length) { f.list.splice(f.list.indexOf(f.el), 1); s.animations = (s.animations || []).filter((a) => a.target !== id); }
      else Object.assign(f.el, G.inkFromSlideStrokes(next));
    }
  }, { mergeKey });
  return true;
}
/** Erase All Ink on Slide. */
export function clearSlideInk() {
  const ids = new Set(inkEls().map((e) => e.id));
  if (!ids.size) return 0;
  store.change(t('draw.clearInk'), () => {
    const s = store.slide;
    s.elements = s.elements.filter((e) => !ids.has(e.id));
    s.animations = (s.animations || []).filter((a) => !ids.has(a.target));
  });
  store.select(store.selection.filter((id) => !ids.has(id)));
  return ids.size;
}

// ── lasso select ──
function lassoDown(e, p0) {
  // a press inside the current selection moves it (the lasso stays the tool)
  const sel = store.selected();
  if (sel.length) {
    const b = boundsOf(sel);
    if (p0.x >= b.x && p0.x <= b.x + b.w && p0.y >= b.y && p0.y <= b.y + b.h) { canvas.startMove(e, p0, false); return; }
  }
  const L = placeLive();
  const z = canvas.zoom;
  const poly = [[p0.x, p0.y]];
  const paint = () => { L.innerHTML = `<path d="M${poly.map((q) => `${q[0]} ${q[1]}`).join(' L')}${poly.length > 2 ? ' Z' : ''}" fill="rgba(59,130,246,.08)" stroke="#2563eb" stroke-width="${1.5 / z}" stroke-dasharray="${5 / z} ${4 / z}"/>`; };
  paint();
  capture(e, (ev) => {
    for (const c of eventsOf(ev)) { const p = canvas.toSlide(c); const l = poly.at(-1); if (Math.hypot(p.x - l[0], p.y - l[1]) > 2 / z) poly.push([p.x, p.y]); }
    paint();
  }, () => { hideLive(); lassoSelect(poly); });
}
/**
 * Selects what the loop encloses: objects entirely inside it, and ink strokes mostly inside it.
 * Ink elements only partly enclosed are split so the enclosed strokes become an object of their own.
 */
export function lassoSelect(poly) {
  if (poly.length < 3 || Math.abs(polyArea(poly)) < 16) { store.select([]); return []; }
  const s = store.slide;
  const pick = [], splits = [];
  for (const el of s.elements) {
    if (el.hidden || el.locked) continue;
    if (el.type === 'ink') {
      const abs = G.toSlideStrokes(el);
      const inside = abs.map((st) => G.lassoFraction(st.pts, poly) >= 0.75);
      const n = inside.filter(Boolean).length;
      if (!n) continue;
      if (n === abs.length) pick.push(el.id);
      else splits.push({ el, abs, inside });
    } else if (G.boxInLasso(el, poly)) pick.push(el.id);
  }
  if (splits.length) {
    store.change(t('draw.lasso'), () => {
      for (const { el, abs, inside } of splits) {
        const f = findElement(store.slide, el.id);
        if (!f) continue;
        const part = makeElement('ink', { name: el.name || t('draw.inkName'), ...G.inkFromSlideStrokes(abs.filter((_, i) => inside[i])) });
        Object.assign(f.el, G.inkFromSlideStrokes(abs.filter((_, i) => !inside[i])));
        f.list.splice(f.list.indexOf(f.el) + 1, 0, part);
        pick.push(part.id);
      }
    });
  }
  store.select(pick);
  draw.emit('lasso', pick);
  return pick;
}
function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }

// ── ink of the selection / slide ──
export const selectedInk = () => store.selected().filter((e) => e.type === 'ink');
export function inkTargets() { const s = selectedInk(); return s.length ? s : (store.slide?.elements || []).filter((e) => e.type === 'ink' && !e.hidden); }

/** Recolour / re-width / effect for the selected ink (inspector, pen menu with ink selected). */
export function restyleSelectedInk(props, label = t('draw.ink')) {
  ops.updateSel(label, (x) => {
    if (x.type !== 'ink') return;
    for (const s of x.strokes) {
      if (props.color !== undefined) s.color = props.color;
      if (props.width !== undefined) s.width = props.width / (Math.sqrt(Math.abs((x.w / (x.view?.w || x.w)) * (x.h / (x.view?.h || x.h)))) || 1);
      if (props.effect !== undefined) s.effect = props.effect;
      if (props.opacity !== undefined) s.opacity = props.opacity;
      if (props.tool !== undefined) { s.tool = props.tool; if (props.tool === 'highlighter' && props.opacity === undefined) s.opacity = 0.5; else if (props.opacity === undefined && s.opacity === 0.5) s.opacity = 1; }
    }
  }, props.live ? 'ink-style' : undefined);
}

/** Animations › Replay on the selected ink (duration = the drawing time, 0.5 … 20 s). */
export function addReplayAnimation(effect = 'replay') {
  const inks = selectedInk();
  if (!inks.length) return [];
  const made = [];
  store.change(t('draw.addReplayAnim'), () => {
    const s = store.slide;
    s.animations ||= [];
    inks.forEach((el, i) => {
      const dur = Math.min(20, Math.max(0.5, Math.round(G.inkDuration(el.strokes) / 100) / 10));
      const a = { id: uid('a'), target: el.id, kind: effect === 'rewind' ? 'exit' : 'entrance', effect, start: i > 0 ? 'after' : 'click', duration: dur, delay: 0, repeat: 1, byParagraph: false };
      s.animations.push(a);
      made.push(a);
    });
  });
  return made;
}

// keep state in step with the canvas (Esc, another tool)
export function initDrawMode() {
  canvas.on('tool', (tool) => { if (!tool?.draw && draw.tool) { draw.tool = null; canvas.scroll.style.touchAction = ''; hideLive(); changed(); } });
  store.on('slide', () => { draw.session = null; draw.lastLine = null; });
  store.on('doc', () => { draw.session = null; draw.lastLine = null; if (!store.doc) setTool(null); });
}
