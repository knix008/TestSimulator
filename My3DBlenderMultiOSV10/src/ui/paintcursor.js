// What is drawn over a view while sculpting and painting: the brush lying on the surface, its copies on the other side, its falloff and textures, the
// paint curve, the pivot, and the shapes of gestures. All of it is drawn on a canvas of its own, so that moving the pointer draws no scene again.
import { activeBrush, falloffCurve, modeValues } from '../core/brushes.js';
import { curveInView, paintCurveOf } from '../core/brushops.js';
import { fromLight } from '../core/paintcolor.js';
import { curveLine } from '../core/strokepath.js';
import { findTexture, textureSampler } from '../core/textures.js';
import { h } from './dom.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const css = (c, a = 1) => `rgb(${c.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, fromLight(x))) * 255)).join(' ')} / ${a})`;

/** A canvas over an element, drawn at most once a frame. `paint(g, width, height)` draws it. */
export function overlayCanvas(root, paint, testid = 'paint-overlay') {
  const el = h('canvas', { className: 'paint-overlay', dataset: { testid } });
  root.append(el);
  const win = () => el.ownerDocument.defaultView;
  let wanted = 0;
  let blank = true;
  const draw = () => {
    wanted = 0;
    const [w, hh] = [root.clientWidth, root.clientHeight];
    const k = Math.min(win().devicePixelRatio || 1, 2);
    if (el.width !== Math.round(w * k) || el.height !== Math.round(hh * k)) { el.width = Math.round(w * k); el.height = Math.round(hh * k); blank = true; }
    const g = el.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (!blank) g.clearRect(0, 0, el.width, el.height);
    g.setTransform(k, 0, 0, k, 0, 0);
    blank = paint(g, w, hh) === false;
  };
  return { el, draw: () => { if (!wanted) wanted = win().requestAnimationFrame(draw); }, dispose() { if (wanted) win().cancelAnimationFrame(wanted); el.remove(); } };
}

let unit = 1; // what a pixel of the screen is in the space drawn in
/** A line that is seen on light and on dark. */
export function outline(g, trace, color = '#fff', width = 1.4) {
  g.lineWidth = (width + 1.6) * unit;
  g.strokeStyle = 'rgba(0,0,0,.45)';
  g.beginPath();
  trace();
  g.stroke();
  g.lineWidth = width * unit;
  g.strokeStyle = color;
  g.beginPath();
  trace();
  g.stroke();
}

// ─────────────── pictures of the falloff and of textures

const kept = new Map();
const picture = (key, make) => { let c = kept.get(key); if (!c) { if (kept.size > 24) kept.clear(); c = make(); kept.set(key, c); } return c; };
function drawn(w, hh, at) {
  const c = document.createElement('canvas');
  [c.width, c.height] = [w, hh];
  const g = c.getContext('2d');
  const data = g.createImageData(w, hh);
  for (let y = 0, o = 0; y < hh; y++) for (let x = 0; x < w; x++, o += 4) { const v = Math.round(Math.max(0, Math.min(1, at(x, y))) * 255); data.data[o] = data.data[o + 1] = data.data[o + 2] = v; data.data[o + 3] = v; }
  g.putImageData(data, 0, 0);
  return c;
}
const falloffPicture = (values) => picture(`falloff|${values.curvePreset}|${JSON.stringify(values.curve)}|${values.hardness}`, () => { const f = falloffCurve(values.curvePreset, values.curve); const k = values.hardness; return drawn(64, 64, (x, y) => { const d = Math.hypot(x - 31.5, y - 31.5) / 31.5; return d >= 1 ? 0 : d < k ? 1 : f(k >= 1 ? 0 : (d - k) / (1 - k)); }); });

/** Lays the texture of a brush where it will work: round the pointer, over the whole view, or on its stencil. */
function drawTexture(g, app, values, second, alpha, { x, y, px, width, height }) {
  const id = second ? values.maskTexture : values.texture;
  const block = findTexture(app.doc, id);
  if (!block) return;
  const mapping = second ? values.maskMapping : values.textureMapping;
  if (mapping === '3D' || mapping === 'RANDOM') return; // these change with the place and with each dab
  const [scale, offset, angle] = second ? [values.maskScale, values.maskOffset, values.maskAngle] : [values.textureScale, values.textureOffset, values.textureAngle];
  const sampler = () => textureSampler(app.doc, app.images, block);
  const key = `${id}|${JSON.stringify([block, scale, offset])}|${app.images?.[block.image]?.version ?? 0}`;
  g.globalAlpha = alpha;
  if (mapping === 'TILED') {
    const [w, hh] = [Math.ceil(width / 4), Math.ceil(height / 4)];
    const [c, s] = [Math.cos(angle * DEG), Math.sin(angle * DEG)];
    g.drawImage(picture(`${key}|${w}|${hh}|${Math.round(px)}|${angle}`, () => { const at = sampler(); return drawn(w, hh, (i, j) => { const [u, v] = [(i * 4) / px, (height - j * 4) / px]; return at((u * c + v * s) * scale[0] + offset[0], (v * c - u * s) * scale[1] + offset[1], 0).intensity; }); }), 0, 0, width, height);
  } else {
    const image = picture(key, () => { const at = sampler(); return drawn(128, 128, (i, j) => at(((i + 0.5) / 64 - 1) * scale[0] + offset[0], (1 - (j + 0.5) / 64) * scale[1] + offset[1], 0).intensity); });
    const [at, size] = mapping === 'STENCIL' ? (second ? [values.maskStencilPosition, values.maskStencilSize] : [values.stencilPosition, values.stencilSize]) : [[x, height - y], [px, px]];
    g.save();
    g.translate(at[0], height - at[1]);
    g.rotate(-angle * DEG);
    if (mapping !== 'STENCIL') { g.beginPath(); g.arc(0, 0, px, 0, TAU); g.clip(); }
    g.drawImage(image, -size[0], -size[1], size[0] * 2, size[1] * 2);
    g.globalAlpha = 1;
    if (mapping === 'STENCIL') outline(g, () => g.rect(-size[0], -size[1], size[0] * 2, size[1] * 2), second ? '#ffd166' : '#fff', 1);
    g.restore();
  }
  g.globalAlpha = 1;
}

// ─────────────── the brush

/** A circle lying on the surface, as the screen shows it. */
function ring(g, view, point, normal, radius) {
  const a = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const u = cross(normal, a);
  const l = Math.hypot(...u) || 1;
  for (let k = 0; k < 3; k++) u[k] /= l;
  const v = cross(normal, u);
  for (let i = 0; i <= 48; i++) {
    const [c, s] = [Math.cos((i / 48) * TAU) * radius, Math.sin((i / 48) * TAU) * radius];
    const at = view.project([point[0] + u[0] * c + v[0] * s, point[1] + u[1] * c + v[1] * s, point[2] + u[2] * c + v[2] * s]);
    if (at[2] <= 0) return;
    if (i) g.lineTo(at[0], at[1]); else g.moveTo(at[0], at[1]);
  }
}

/** The other places a dab lands by the mirror and radial symmetry of the mode. */
function* copies(point, mode) {
  const axes = [mode.symmetryX, mode.symmetryY, mode.symmetryZ];
  const turns = [mode.radialX, mode.radialY, mode.radialZ];
  for (let bits = 0; bits < 8; bits++) {
    if ([0, 1, 2].some((k) => (bits >> k) & 1 && !axes[k])) continue;
    const p = point.map((c, k) => ((bits >> k) & 1 ? -c : c));
    if (bits) yield p;
    for (let k = 0; k < 3; k++) {
      const [a, b] = [(k + 1) % 3, (k + 2) % 3];
      for (let i = 1; i < (turns[k] ?? 1); i++) { const [c, s] = [Math.cos((i / turns[k]) * TAU), Math.sin((i / turns[k]) * TAU)]; const q = [...p]; q[a] = p[a] * c - p[b] * s; q[b] = p[a] * s + p[b] * c; yield q; }
    }
  }
}

/**
 * Draws the brush at the pointer. `view`: the object's own view (brushview.js) or null for a picture; `hit`: what is under the pointer; `px`: the radius in
 * pixels; `invert`: Ctrl is held; `busy`: a stroke is going on; `zoom`: how much larger the canvas draws, with lines as thin as ever.
 */
export function drawBrush(g, app, { zoom = 1, ...at }) { unit = 1 / zoom; try { drawAt(g, app, at); } finally { unit = 1; } }
function drawAt(g, app, { mode, view = null, hit = null, x, y, px, invert = false, busy = false, width, height }) {
  const { values } = activeBrush(app.doc, mode);
  const set = modeValues(app.doc, mode);
  if (!set.showCursor) return;
  if (!busy) {
    const spot = { x, y, px, width, height };
    // A stencil shows where it lies even while its picture is not wanted.
    if (values.texture && (values.overlay || values.textureMapping === 'STENCIL')) drawTexture(g, app, values, false, values.overlay ? values.overlayAlpha : 0, spot);
    if (values.maskTexture && (values.overlayMask || values.maskMapping === 'STENCIL')) drawTexture(g, app, values, true, values.overlayMask ? values.overlayMaskAlpha : 0, spot);
    if (values.overlayFalloff) { g.globalAlpha = values.overlayFalloffAlpha; g.drawImage(falloffPicture(values), x - px, y - px, px * 2, px * 2); g.globalAlpha = 1; }
  } else for (const second of [false, true]) if ((second ? values.maskMapping : values.textureMapping) === 'STENCIL') drawTexture(g, app, values, second, 0, { x, y, px, width, height });
  const subtracts = (values.direction === 'SUBTRACT') !== invert && mode === 'SCULPT';
  const color = css(subtracts ? values.cursorSubtract : values.cursorAdd);
  if (hit && view) {
    const radius = px * view.pixel(hit.point);
    outline(g, () => ring(g, view, hit.point, hit.normal, radius), color);
    g.globalAlpha = 0.45;
    if (values.strength < 1 && values.strength > 0.02) outline(g, () => ring(g, view, hit.point, hit.normal, radius * values.strength), color, 1);
    g.globalAlpha = 1;
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, 2, 0, TAU);
    g.fill();
    for (const p of copies(hit.point, set)) { const at = view.project(p); if (at[2] <= 0) continue; outline(g, () => g.arc(at[0], at[1], 2.5, 0, TAU), color, 1); }
  } else {
    outline(g, () => g.arc(x, y, px, 0, TAU), color);
    if (mode !== 'SCULPT' && values.strength < 1 && values.strength > 0.02) { g.globalAlpha = 0.45; outline(g, () => g.arc(x, y, px * values.strength, 0, TAU), color, 1); g.globalAlpha = 1; }
  }
  if (values.type === 'MULTIPLANE_SCRAPE' && values.scrapePreview && hit && view && !busy) planes(g, view, hit, px * view.pixel(hit.point), values.scrapeAngle, color);
}

/** The two planes of a multiplane brush, as the roof they make. */
function planes(g, view, hit, radius, angle, color) {
  const { point, normal } = hit;
  const side = [view.toward[1] * normal[2] - view.toward[2] * normal[1], view.toward[2] * normal[0] - view.toward[0] * normal[2], view.toward[0] * normal[1] - view.toward[1] * normal[0]];
  const l = Math.hypot(...side);
  if (l < 1e-6) return;
  const u = side.map((c) => c / l);
  const drop = Math.tan((angle / 2) * DEG);
  const at = (s) => view.project(point.map((c, k) => c + u[k] * radius * s - normal[k] * radius * Math.abs(s) * drop));
  const [a, b, c] = [at(-1), at(0), at(1)];
  g.globalAlpha = 0.6;
  outline(g, () => { g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(c[0], c[1]); }, color, 1);
  g.globalAlpha = 1;
}

/** The paint curve of the brush with its points and handles. */
export function drawPaintCurve(g, doc, mode, height, at = (p) => p) {
  const curve = paintCurveOf(doc, mode);
  if (!curve?.points.length) return;
  const shown = curveInView(curve, height).map((p) => ({ ...p, co: at(p.co), left: at(p.left), right: at(p.right) }));
  if (shown.length > 1) { const line = curveLine(shown); outline(g, () => line.forEach((q, i) => { const [x, y] = [q.x ?? q[0], q.y ?? q[1]]; if (i) g.lineTo(x, y); else g.moveTo(x, y); }), '#fff', 1.2); }
  const dot = ([x, y], on, size) => { g.beginPath(); g.rect(x - size, y - size, size * 2, size * 2); g.fillStyle = on ? '#ef8b3c' : '#fff'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#000'; g.stroke(); };
  for (const p of shown) {
    g.strokeStyle = 'rgba(239,139,60,.8)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(...p.left);
    g.lineTo(...p.co);
    g.lineTo(...p.right);
    g.stroke();
    dot(p.left, p.sel & 1, 2.5);
    dot(p.right, p.sel & 4, 2.5);
    dot(p.co, p.sel & 2, 3.5);
  }
}

/** The sculpting pivot. */
export function drawPivot(g, view, point) {
  const [x, y, w] = view.project(point);
  if (w <= 0) return;
  outline(g, () => { g.arc(x, y, 5, 0, TAU); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + dx * 5, y + dy * 5); g.lineTo(x + dx * 11, y + dy * 11); } }, '#ffd166', 1.2);
}

/** A shape being drawn with the pointer: a box, a loop, or a line with the side it takes shaded. */
export function drawShape(g, { kind, points, flip = false, limit = false, width, height }) {
  if (!points.length) return;
  g.setLineDash([]);
  if (kind === 'LINE' || kind === 'GRADIENT') {
    const [a, b] = [points[0], points.at(-1)];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l = Math.hypot(...d);
    if (kind === 'LINE' && l > 1) {
      const far = width + height;
      const side = flip ? -1 : 1;
      const n = [(-d[1] / l) * side * 60, (d[0] / l) * side * 60];
      const e = limit ? 0 : far;
      const [p, q] = [[a[0] - (d[0] / l) * e, a[1] - (d[1] / l) * e], [b[0] + (d[0] / l) * e, b[1] + (d[1] / l) * e]];
      const fade = g.createLinearGradient(a[0], a[1], a[0] + n[0], a[1] + n[1]);
      fade.addColorStop(0, 'rgba(255,255,255,.28)');
      fade.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = fade;
      g.beginPath();
      g.moveTo(...p); g.lineTo(...q); g.lineTo(q[0] + n[0], q[1] + n[1]); g.lineTo(p[0] + n[0], p[1] + n[1]);
      g.fill();
      if (!limit) { g.globalAlpha = 0.5; outline(g, () => { g.moveTo(...p); g.lineTo(...q); }, '#fff', 1); g.globalAlpha = 1; }
    }
    outline(g, () => { g.moveTo(...a); g.lineTo(...b); });
    if (kind === 'GRADIENT') for (const [p, fill] of [[a, '#ef4444'], [b, '#3b82f6']]) { g.beginPath(); g.arc(p[0], p[1], 5, 0, TAU); g.fillStyle = fill; g.fill(); outline(g, () => g.arc(p[0], p[1], 5, 0, TAU), '#fff', 1); }
    return;
  }
  const loop = kind === 'BOX' ? (([a, b]) => [a, [b[0], a[1]], b, [a[0], b[1]]])([points[0], points.at(-1)]) : points;
  const trace = () => { loop.forEach((p, i) => { if (i) g.lineTo(...p); else g.moveTo(...p); }); g.closePath(); };
  g.beginPath();
  trace();
  g.fillStyle = 'rgba(255,255,255,.10)';
  g.fill('evenodd');
  g.setLineDash([5, 4]);
  outline(g, trace, '#fff', 1.1);
  g.setLineDash([]);
  if (kind === 'POLYLINE') for (const p of points) { g.beginPath(); g.arc(p[0], p[1], 3, 0, TAU); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#000'; g.stroke(); }
}

/** A few words next to the pointer. */
export function drawNote(g, text, x, y) {
  g.font = '12px system-ui, sans-serif';
  const w = g.measureText(text).width;
  g.fillStyle = 'rgba(20,20,20,.75)';
  g.beginPath();
  g.roundRect(x, y - 13, w + 12, 18, 4);
  g.fill();
  g.fillStyle = '#fff';
  g.fillText(text, x + 6, y);
}
