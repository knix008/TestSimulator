// Motion paths in the editor: every path animation is drawn on the slide (green start, red
// end, a ghost of the object at the end), custom paths are drawn with the Line / Curve /
// Freeform / Scribble tools, Edit Points moves the path's points and curve handles, a path can
// be dragged, reversed and locked / unlocked. Path model (Architecture.md Extension: show):
// a.path is relative to its own start (M0 0 …); the start sits at the element centre +
// a.pathStart (unlocked) or at the slide point a.pathOrigin (locked).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { uid } from '../core/util.js';
import { findElement } from '../core/model.js';
import { parsePath, pathToString, normalizePathStart, reversePath, smoothPath, samplePath, mapPath } from '../show/catalog.js';
import { canvas } from './canvas.js';
import { toast } from './dialogs.js';
import { ui } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
let editing = null;      // animation id whose points are being edited
let drawing = null;      // { tool, target, cleanup }
export const motionPath = { get editing() { return editing; }, get drawing() { return !!drawing; } };

const center = (e) => ({ x: e.x + e.w / 2, y: e.y + e.h / 2 });
/** Slide-space start point of a path animation. */
export function pathStartPoint(a, e) {
  if (a.pathLocked && a.pathOrigin) return { ...a.pathOrigin };
  const c = center(e);
  return { x: c.x + (a.pathStart?.x || 0), y: c.y + (a.pathStart?.y || 0) };
}
/** The path in slide coordinates (what the editor draws). */
export function displayPath(a, e) {
  const s = pathStartPoint(a, e);
  const segs = parsePath(a.path || 'M0 0 L200 0');
  const [x0, y0] = segs[0]?.p || [0, 0];
  return mapPath(a.path || 'M0 0 L200 0', ([x, y]) => [x - x0 + s.x, y - y0 + s.y]);
}
/** Store a path given in slide coordinates back into the animation. */
function setFromDisplay(a, e, d) {
  const segs = parsePath(d);
  const [sx, sy] = segs[0]?.p || [0, 0];
  a.path = normalizePathStart(d);
  if (a.pathLocked) a.pathOrigin = { x: sx, y: sy };
  else { const c = center(e); a.pathStart = { x: Math.round((sx - c.x) * 10) / 10, y: Math.round((sy - c.y) * 10) / 10 }; }
}

function update(label, id, fn, mergeKey) {
  store.change(label, () => { const a = store.slide.animations.find((x) => x.id === id); const f = a && findElement(store.slide, a.target); if (a && f) fn(a, f.el); }, { mergeKey });
}

export function reverseSelectedPath(id) {
  update(t('mp.reverse'), id, (a, e) => { const d = displayPath(a, e); setFromDisplay(a, e, reversePath(d)); });
}
export function toggleLock(id) {
  update(t('mp.lock'), id, (a, e) => {
    const s = pathStartPoint(a, e);
    a.pathLocked = !a.pathLocked;
    if (a.pathLocked) a.pathOrigin = s;
    else { const c = center(e); a.pathStart = { x: s.x - c.x, y: s.y - c.y }; }
  });
}
export function editPoints(id) { editing = editing === id ? null : id; canvas.drawOverlay(); }
export function stopEditing() { if (editing) { editing = null; canvas.drawOverlay(); } }

function showPaths() { return ui.rightTab === 'animate' || editing; }

/** Draw the paths over the slide (canvas 'overlayDone'). */
function drawPaths(ov, P) {
  const s = store.slide;
  if (!s || !store.doc) return;
  const anims = (s.animations || []).filter((a) => a.kind === 'path' && a.path);
  if (!anims.length) return;
  const sel = new Set(store.selection);
  const z = canvas.zoom;
  const o = P(0, 0);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'mp-layer');
  svg.setAttribute('width', store.doc.size.w * z); svg.setAttribute('height', store.doc.size.h * z);
  svg.setAttribute('viewBox', `0 0 ${store.doc.size.w} ${store.doc.size.h}`);
  svg.style.cssText = `position:absolute;left:${o.x}px;top:${o.y}px;overflow:visible;pointer-events:none`;
  ov.appendChild(svg);
  const sw = 1.6 / z;
  for (const a of anims) {
    const f = findElement(s, a.target);
    if (!f) continue;
    const e = f.el;
    if (!showPaths() && !sel.has(e.id)) continue;
    const d = displayPath(a, e);
    const on = sel.has(e.id) || editing === a.id;
    const pts = samplePath(d, 40);
    const end = pts.at(-1), st = pts[0];
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'mp-path');
    g.dataset.anim = a.id;
    g.innerHTML = `<path d="${d}" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="${sw * 2.4}"/><path class="mp-line" d="${d}" fill="none" stroke="${on ? '#2563eb' : '#64748b'}" stroke-width="${sw * 1.4}" stroke-dasharray="${6 / z} ${4 / z}"/>`
      + `<path d="M${st.x - 7 / z} ${st.y - 6 / z} L${st.x + 7 / z} ${st.y} L${st.x - 7 / z} ${st.y + 6 / z} Z" fill="#22c55e" transform="rotate(${st.a} ${st.x} ${st.y})"/>`
      + `<path d="M${end.x - 7 / z} ${end.y - 6 / z} L${end.x + 7 / z} ${end.y} L${end.x - 7 / z} ${end.y + 6 / z} Z" fill="#ef4444" transform="rotate(${end.a} ${end.x} ${end.y})"/>`
      + (on ? `<rect x="${end.x - e.w / 2}" y="${end.y - e.h / 2}" width="${e.w}" height="${e.h}" fill="none" stroke="#2563eb" stroke-opacity=".5" stroke-dasharray="${3 / z} ${3 / z}" stroke-width="${sw}"/>` : '')
      + (a.pathLocked ? `<text x="${st.x + 8 / z}" y="${st.y - 8 / z}" font-size="${12 / z}" fill="#f59e0b">🔒</text>` : '');
    svg.appendChild(g);
    // drag the whole path along its stroke
    const hit = document.createElementNS(NS, 'path');
    hit.setAttribute('d', d); hit.setAttribute('fill', 'none'); hit.setAttribute('stroke', 'transparent'); hit.setAttribute('stroke-width', String(12 / z));
    hit.style.pointerEvents = 'stroke';
    hit.style.cursor = 'move';
    hit.addEventListener('pointerdown', (ev) => dragPath(ev, a, e));
    g.appendChild(hit);
    if (editing === a.id) pointHandles(ov, P, a, e, d);
  }
}

function dragPath(ev, a, e) {
  if (ev.button !== 0) return;
  ev.stopPropagation(); ev.preventDefault();
  store.select([e.id]);
  const p0 = canvas.toSlide(ev);
  const d0 = displayPath(a, e);
  const mv = (m) => {
    const p = canvas.toSlide(m);
    const dx = p.x - p0.x, dy = p.y - p0.y;
    update(t('mp.move'), a.id, (aa, ee) => setFromDisplay(aa, ee, mapPath(d0, ([x, y]) => [x + dx, y + dy])), `mp-move-${a.id}`);
  };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

function pointHandles(ov, P, a, e, d) {
  const segs = parsePath(d);
  segs.forEach((s, si) => {
    for (let k = 0; k < s.p.length; k += 2) {
      const isEnd = k === s.p.length - 2;
      const pp = P(s.p[k], s.p[k + 1]);
      const hd = document.createElement('div');
      hd.className = `sel-handle mp-pt${isEnd ? '' : ' mp-ctl'}`;
      hd.style.left = `${pp.x}px`; hd.style.top = `${pp.y}px`;
      if (!isEnd) { hd.style.borderRadius = '50%'; hd.style.background = '#dbeafe'; }
      hd.title = isEnd ? t('mp.point') : t('mp.handle');
      hd.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation(); ev.preventDefault();
        const mv = (m) => {
          const p = canvas.toSlide(m);
          const copy = segs.map((x) => ({ c: x.c, p: [...x.p] }));
          const dx = p.x - copy[si].p[k], dy = p.y - copy[si].p[k + 1];
          copy[si].p[k] = p.x; copy[si].p[k + 1] = p.y;
          // an end point drags its curve handles along
          if (isEnd) {
            if (copy[si].c === 'C') { copy[si].p[2] += dx; copy[si].p[3] += dy; }
            if (copy[si + 1]?.c === 'C') { copy[si + 1].p[0] += dx; copy[si + 1].p[1] += dy; }
          }
          update(t('mp.editPoints'), a.id, (aa, ee) => setFromDisplay(aa, ee, pathToString(copy)), `mp-pt-${a.id}`);
        };
        const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
        addEventListener('pointermove', mv); addEventListener('pointerup', up);
      });
      ov.appendChild(hd);
    }
  });
}

/**
 * Draw a custom motion path for the selected element.
 * @param tool 'pathLine' | 'pathCurve' | 'pathFreeform' | 'pathScribble'
 * @param onDone (d in slide coordinates, element) → void
 */
export function drawCustomPath(tool, onDone) {
  cancelDrawing();
  const el = store.selected()[0];
  if (!el) { toast(t('mp.selectFirst'), { kind: 'warn' }); return; }
  const stage = document.getElementById('canvas-stage');
  const cap = document.createElement('div');
  cap.className = 'mp-capture';
  cap.style.cssText = 'position:absolute;inset:0;z-index:50;cursor:crosshair;';
  const svg = document.createElementNS(NS, 'svg');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none';
  cap.appendChild(svg);
  stage.appendChild(cap);
  const host = () => ({ l: canvas.host.offsetLeft, t: canvas.host.offsetTop, z: canvas.zoom });
  const toScreen = (p) => { const h2 = host(); return [h2.l + p.x * h2.z, h2.t + p.y * h2.z]; };
  const pts = [];
  let live = null, pressed = false, freehand = false;
  const preview = () => {
    const all = live ? [...pts, live] : pts;
    if (!all.length) { svg.innerHTML = ''; return; }
    const sp = all.map(toScreen);
    const d = tool === 'pathCurve' && sp.length > 2 ? smoothPath(sp) : `M${sp.map(([x, y]) => `${x} ${y}`).join(' L')}`;
    svg.innerHTML = `<path d="${d}" fill="none" stroke="#2563eb" stroke-width="2" stroke-dasharray="6 4"/>`;
  };
  const finish = () => {
    const list = pts.length >= 2 ? pts : null;
    cancelDrawing();
    if (!list) return;
    let d;
    if (tool === 'pathCurve') d = smoothPath(list.map((p) => [p.x, p.y]));
    else if (tool === 'pathScribble' || tool === 'pathFreeform') d = `M${simplify(list).map((p) => `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`).join(' L')}`;
    else d = `M${list[0].x} ${list[0].y} L${list.at(-1).x} ${list.at(-1).y}`;
    onDone?.(d, el);
  };
  const down = (ev) => {
    if (ev.button !== 0) return;
    ev.stopPropagation(); ev.preventDefault();
    const p = canvas.toSlide(ev);
    pressed = true; freehand = false;
    try { cap.setPointerCapture(ev.pointerId); } catch { /* */ }
    if (tool === 'pathLine' || tool === 'pathScribble') { pts.length = 0; pts.push(p); }
    else pts.push(p);
    preview();
  };
  const move = (ev) => {
    const p = canvas.toSlide(ev);
    if (pressed && (tool === 'pathScribble' || tool === 'pathFreeform')) { freehand = true; pts.push(p); live = null; }
    else if (pressed && tool === 'pathLine') live = p;
    else if (pts.length && (tool === 'pathCurve' || tool === 'pathFreeform')) live = p;
    preview();
  };
  const upH = (ev) => {
    if (!pressed) return;
    pressed = false;
    if (tool === 'pathLine') { pts.push(canvas.toSlide(ev)); finish(); }
    else if (tool === 'pathScribble') finish();
    else if (freehand) { /* freeform: freehand part ends, clicks go on */ }
  };
  const dbl = (ev) => { ev.preventDefault(); ev.stopPropagation(); if (tool === 'pathCurve' || tool === 'pathFreeform') { live = null; if (pts.length > 2) pts.pop(); finish(); } };
  const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); cancelDrawing(); } else if (ev.key === 'Enter') { ev.preventDefault(); live = null; finish(); } };
  cap.addEventListener('pointerdown', down);
  cap.addEventListener('pointermove', move);
  cap.addEventListener('pointerup', upH);
  cap.addEventListener('dblclick', dbl);
  cap.addEventListener('contextmenu', (ev) => { ev.preventDefault(); live = null; finish(); });
  window.addEventListener('keydown', key, true);
  drawing = { tool, cleanup: () => { cap.remove(); window.removeEventListener('keydown', key, true); } };
  toast(t(`mp.hint.${tool}`));
}
export function cancelDrawing() { if (drawing) { drawing.cleanup(); drawing = null; } }

/** Fewer points for hand drawn paths (Ramer–Douglas–Peucker, 1.5 px). */
function simplify(pts, eps = 1.5) {
  if (pts.length < 3) return pts;
  const dist = (p, a, b) => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / l; };
  let idx = 0, max = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = dist(pts[i], pts[0], pts.at(-1)); if (d > max) { max = d; idx = i; } }
  if (max <= eps) return [pts[0], pts.at(-1)];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/** New path animation from a drawn path (slide coordinates). */
export function pathAnimationFromDrawing(d, el, extra = {}) {
  const a = { id: uid('a'), target: el.id, kind: 'path', effect: 'custom', start: 'click', duration: 2, delay: 0, repeat: 1, pathLocked: false, ...extra };
  const segs = parsePath(d);
  const [sx, sy] = segs[0].p;
  a.path = normalizePathStart(d);
  a.pathStart = { x: Math.round(sx - (el.x + el.w / 2)), y: Math.round(sy - (el.y + el.h / 2)) };
  return a;
}

let wired = false;
export function initMotionPaths() {
  if (wired) return;
  wired = true;
  canvas.on('overlayDone', (ov, P) => drawPaths(ov, P));
  store.on('slide', () => { stopEditing(); cancelDrawing(); });
}
