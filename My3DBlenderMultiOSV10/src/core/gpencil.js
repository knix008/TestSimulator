// Grease pencil: what a layer shows at a frame, its strokes as real surfaces (ribbons and fills) for the viewport and the renderer, and tools that
// change strokes. A stroke is { points, width, frame } with optional per-point pressure (thickness) and strength (opacity); a layer is
// { name, hide, color, strokes } plus fill, fillColor, opacity, thickness and keyed, and its look (gpencillook.js). The data's `modifiers` change what is
// drawn, not the strokes.
import { createMesh, triangulateFace, v3 } from './mesh.js';
import { alongStroke, fillLook, fillPlaces, lookOf, strokeLook } from './gpencillook.js';
import { LINE_ART_PROPS } from './lineartprops.js';
import { FALLOFFS } from './modifiers-more.js';
import { hsvToRgb, rgbToHsv } from './nodes.js';
import { PER_POINT, pickPoints, radiusAt, setRadii, strengthAt, walked } from './gpencilstroke.js';
import { eyeOnto, layerHidden, maskMesh, maskShape } from './gpencildata.js';
import { applyFull, ALL, DOES, frameShown, fullest, onLayer, onStroke } from './gpencilmods.js';

/** What a layer shows: everything, or when it is keyed, only the drawing that was last made at or before this frame. */
export function strokesAt(layer, frame) {
  if (!layer.keyed) return layer.strokes;
  let held = -Infinity;
  for (const s of layer.strokes) if ((s.frame ?? 0) <= frame && (s.frame ?? 0) > held) held = s.frame ?? 0;
  for (const f of layer.blanks ?? []) if (f <= frame && f > held) held = f;
  return layer.strokes.filter((s) => (s.frame ?? 0) === held);
}

/** The plane a stroke mostly lies in (Newell's method): its normal, or null when the stroke is a straight line. */
function strokeNormal(points) {
  let n = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const [a, b] = [points[i], points[(i + 1) % points.length]];
    n = v3.add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
  }
  const l = v3.len(n);
  return l > 1e-9 ? v3.mul(n, 1 / l) : null;
}

const planeOf = (pts) => strokeNormal(pts) ?? (Math.abs(v3.norm(v3.sub(pts[1] ?? pts[0], pts[0]))[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
/** Where a viewer stands, seen from a point: `eye` is a place, `way` a direction for parallel views. */
const toViewer = (viewer, p) => (viewer.eye ? v3.norm(v3.sub(viewer.eye, p)) : viewer.way);
/** Which way each point's flat side looks: the camera a line was made for, the active one when the layer says so, else the stroke's own plane. */
function flatSide(stroke, look, viewer) {
  const to = stroke.facing ?? (look?.facing === 'CAMERA' ? viewer : null);
  if (to) return (p) => toViewer(to, p);
  let plane = planeOf(stroke.points);
  // Where a picture has a right way round, the plane looks at the viewer.
  if (look && viewer && v3.dot(plane, toViewer(viewer, stroke.points[0])) < 0) plane = v3.mul(plane, -1);
  return () => plane;
}

/**
 * A flat ribbon along the stroke, as wide as it was drawn, lying in the stroke's plane. One unit of width is a centimetre. With a `look` it
 * carries the places of a texture: along the stroke, and from 0 to 1 across it.
 */
function addRibbon(mesh, stroke, thickness, first = 0, last = stroke.points.length - 1, look = null, viewer = null) {
  const pts = stroke.points;
  if (look && look.lineType !== 'LINE') { addStamps(mesh, stroke, thickness, first, last, look, viewer); return; }
  if (pts.length < 2 || last <= first) return;
  const half = ((stroke.width ?? 2) * thickness * 0.01) / 2;
  const normalAt = flatSide(stroke, look, viewer);
  const along = look ? alongStroke(stroke, look.pixelSize) : null;
  const base = mesh.verts.length;
  for (let i = first; i <= last; i++) {
    const p = pts[i];
    const before = pts[i === 0 && stroke.closedLine ? pts.length - 2 : Math.max(0, i - 1)];
    const after = pts[i === pts.length - 1 && stroke.closedLine ? 1 : Math.min(pts.length - 1, i + 1)];
    const side = v3.norm(v3.cross(normalAt(p), v3.norm(v3.sub(after, before))));
    const w = half * (stroke.pressure?.[i] ?? 1);
    mesh.verts.push(v3.add(p, v3.mul(side, w)), v3.sub(p, v3.mul(side, w)));
  }
  for (let i = 0; i < last - first; i++) {
    mesh.faces.push([base + i * 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2]);
    if (along) (mesh.uvs ??= []).push([[along[first + i], 1], [along[first + i], 0], [along[first + i + 1], 0], [along[first + i + 1], 1]]);
  }
}

const ROUND = Array.from({ length: 24 }, (_, i) => [Math.cos((i * Math.PI) / 12) / 2, Math.sin((i * Math.PI) / 12) / 2]);
const SQUARE = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
/** A dot or a square at each point of the stroke, as wide as the stroke is there, the whole picture on each. */
function addStamps(mesh, stroke, thickness, first, last, look, viewer) {
  const pts = stroke.points;
  const normalAt = flatSide(stroke, look, viewer);
  const shape = look.lineType === 'DOTS' ? ROUND : SQUARE;
  const angle = -((look.alignmentRotation * Math.PI) / 180 + (stroke.turn ?? 0));
  // Runs of one colour share their last point with the next: it belongs to that one.
  const end = last === pts.length - 1 ? last : last - 1;
  // Where they overlap the later ones lie on top.
  const step = Math.min(1e-4, 0.02 / pts.length);
  for (let i = first; i <= end; i++) {
    const n = normalAt(pts[i]);
    const size = (stroke.width ?? 2) * thickness * 0.01 * (stroke.pressure?.[i] ?? 1);
    if (size <= 0) continue;
    const way = look.alignment === 'OBJECT' ? [1, 0, 0] : look.alignment === 'FIXED' && viewer ? viewer.right : v3.sub(pts[Math.min(pts.length - 1, i + 1)], pts[i + 1 < pts.length ? i : Math.max(0, i - 1)]);
    let x = v3.sub(way, v3.mul(n, v3.dot(way, n)));
    x = v3.len(x) > 1e-9 ? v3.norm(x) : v3.norm(v3.cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n));
    const y = v3.cross(n, x);
    const [u, v] = [v3.add(v3.mul(x, Math.cos(angle)), v3.mul(y, Math.sin(angle))), v3.sub(v3.mul(y, Math.cos(angle)), v3.mul(x, Math.sin(angle)))];
    const at = v3.add(pts[i], v3.mul(n, step * i));
    const base = mesh.verts.length;
    for (const [a, b] of shape) mesh.verts.push(v3.add(at, v3.add(v3.mul(u, a * size), v3.mul(v, b * size))));
    mesh.faces.push(shape.map((_, k) => base + k));
    (mesh.uvs ??= []).push(shape.map(([a, b]) => [a + 0.5, b + 0.5]));
  }
}

/** A stroke's inside: the outline closed and made into triangles, concave shapes included. */
function addFill(mesh, stroke, look = null, viewer = null) {
  const pts = stroke.points;
  if (pts.length < 3 || !strokeNormal(pts)) return;
  const places = look ? fillPlaces(stroke, flatSide(stroke, { ...look, facing: 'PLANE' }, viewer)(pts[0]), look) : null;
  const base = mesh.verts.length;
  for (const p of pts) mesh.verts.push([...p]);
  const local = createMesh(pts.map((p) => [...p]), []);
  const ring = pts.map((_, i) => i);
  for (const t of triangulateFace(local, ring)) { mesh.faces.push([base + ring[t[0]], base + ring[t[1]], base + ring[t[2]]]); if (places) (mesh.uvs ??= []).push(t.map((i) => places[ring[i]])); }
}

/** What only newer drawings hold: materials of their own for strokes, round ends, closed lines, tints of fills. Others are drawn as they always were. */
const isNew = (s) => s.material != null || s.cyclic || s.startCap || s.endCap || s.softness || s.fillTint || s.fillOpacity != null || s.fading;

/**
 * Each visible layer as { color, fillColor, opacity, lines: mesh, fills: mesh } in the object's space, after the modifiers. Strokes of one layer
 * whose strength differs are drawn as parts of their own, each as opaque as its points on average. `lineLook` and `fillLook` say what else there is
 * to a part than its colour (gpencillook.js). `order` of a mesh says for each corner how far up the pile it lies: what is drawn later is on top.
 */
export function gpencilMeshes(data, frame, deform = null) {
  const out = [];
  const made = new Map();
  const partsOf = (layer) => {
    if (!made.has(layer)) { const shown = applyGPModifiers(data, layer, strokesAt(layer, frame), frame, deform); made.set(layer, !shown.strokes.length ? [] : shown.strokes.some(isNew) || data.pointOpacity || layer.tintFactor || layer.radiusOffset ? strokeParts(data, layer, shown, deform) : plainParts(layer, shown, deform)); }
    return made.get(layer);
  };
  let height = 0;
  for (const layer of data.layers) {
    if (layerHidden(data, layer)) continue;
    let parts = partsOf(layer);
    if (!parts.length) continue;
    if (layer.useMasks && layer.masks?.length) parts = masked(data, layer, parts, partsOf, deform);
    let top = height;
    const stack = (mesh) => { mesh.order = mesh.verts.map((_, i) => { const at = height + (mesh.order?.[i] ?? 0); if (at >= top) top = at + 1; return at; }); };
    for (const part of parts) {
      if (part.cut) {
        // Everything drawn so far loses what lies under it.
        const eye = deform?.viewer ?? eyeOnto(planeOf(part.fills.verts.concat(part.lines.verts)));
        const shape = maskShape([part.fills, part.lines], eye);
        for (let i = out.length - 1; i >= 0; i--) { for (const k of ['fills', 'lines']) if (out[i][k].faces.length) out[i][k] = maskMesh(out[i][k], shape, eye, true); if (!out[i].fills.faces.length && !out[i].lines.faces.length) out.splice(i, 1); }
        continue;
      }
      // Parts whose corners know their stroke are told apart by that; others lie on one another as they come.
      const ordered = part.fills.order || part.lines.order;
      const copy = { ...part, fills: { ...part.fills }, lines: { ...part.lines } };
      if (copy.fills.faces.length) { stack(copy.fills); if (!ordered) height = top; }
      if (copy.lines.faces.length) { stack(copy.lines); if (!ordered) height = top; }
      out.push(copy);
    }
    height = top;
  }
  return out;
}

/**
 * Which of what is drawn lies on which: `level` of each mesh, one for every corner, says how far up it is. Only what meets something below it is put
 * above that, so that a drawing of many strokes side by side stays flat. `flat`: all of it is brought to one depth (2D order), where strokes that stand apart may cover each
 * other from any side: unless the drawing lies in a plane, each stroke then has a level of its own. Returns the highest level.
 */
export function levelled(parts, { flat = false } = {}) {
  const meshes = parts.flatMap((p) => [p.fills, p.lines]).filter((m) => m.order?.length);
  const boxes = new Map();
  for (const m of meshes) m.order.forEach((at, i) => {
    const p = m.verts[i];
    const b = boxes.get(at);
    if (!b) boxes.set(at, [p[0], p[1], p[2], p[0], p[1], p[2], 0]);
    else for (let k = 0; k < 3; k++) { if (p[k] < b[k]) b[k] = p[k]; if (p[k] > b[k + 3]) b[k + 3] = p[k]; }
  });
  const rows = [...boxes].sort((a, b) => a[0] - b[0]).map((r) => r[1]);
  const sizes = [0, 1, 2].map((k) => rows.reduce((m, b) => Math.max(m, b[k + 3]), -Infinity) - rows.reduce((m, b) => Math.min(m, b[k]), Infinity));
  const apart = rows.length > 6000 || (flat && Math.min(...sizes) > 1e-3 * Math.max(...sizes));
  let top = 0;
  for (let i = 1; i < rows.length; i++) {
    const b = rows[i];
    // Too many to compare each with all: then each has a level of its own.
    if (apart) { b[6] = top = i; continue; }
    const pad = 1e-3 * Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    for (let j = 0; j < i; j++) { const a = rows[j]; if (a[6] >= b[6] && a[0] <= b[3] + pad && b[0] - pad <= a[3] && a[1] <= b[4] + pad && b[1] - pad <= a[4] && a[2] <= b[5] + pad && b[2] - pad <= a[5]) b[6] = a[6] + 1; }
    if (b[6] > top) top = b[6];
  }
  for (const m of meshes) m.level = m.order.map((at) => boxes.get(at)[6]);
  return top;
}
/** How much nearer to the eye each level is: more than a ray steps over when it goes on through something, and all of them together little. */
export const liftStep = (top) => Math.min(2e-4, Math.max(1.3e-4, 0.03 / Math.max(1, top)));
/** Moves a place towards the eye by so much: what is seen where stays as it is. `eye`: { position } or, when everything is seen the same way, { forward }. */
export function lifted(p, eye, by) {
  if (!by) return p;
  if (eye.forward) return v3.sub(p, v3.mul(eye.forward, by));
  const d = v3.sub(eye.position, p);
  const l = v3.len(d);
  return l > by * 2 ? v3.add(p, v3.mul(d, by / l)) : p;
}

/**
 * Where a drawing stands in depth, each place kept on its own ray so that the picture of it stays as it is. `front`: before everything else. `middle`:
 * all of it as far away as that place, so that what is drawn later hides what came before even where it lies behind. `eye` as for `lifted`, with both
 * where it is and where it looks. Returns the function that moves a place.
 */
export function standing(eye, { front = false, middle = null } = {}) {
  if (!front && !middle) return (p) => p;
  const deep = (p) => v3.dot(v3.sub(p, eye.at), eye.forward);
  const far = middle ? deep(middle) : 0;
  return (p) => {
    const own = deep(p);
    if (own <= 1e-6) return p;
    const to = (far > 1e-6 ? far : own) * (front ? 0.02 : 1);
    return eye.flat ? v3.add(p, v3.mul(eye.forward, to - own)) : v3.add(eye.at, v3.mul(v3.sub(p, eye.at), to / own));
  };
}
/** The middle of what is drawn, from its parts. */
export function middleOf(parts) {
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const p of parts) for (const m of [p.fills, p.lines]) for (const v of m.verts) for (let k = 0; k < 3; k++) { if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k]; }
  return lo[0] <= hi[0] ? lo.map((x, k) => (x + hi[k]) / 2) : [0, 0, 0];
}

/** A layer seen only where its masks are, and not where those turned round are. */
function masked(data, layer, parts, partsOf, deform) {
  const eye = deform?.viewer ?? eyeOnto(planeOf(strokesAt(layer, 0)[0]?.points ?? parts[0].fills.verts.concat(parts[0].lines.verts)));
  const shapes = [[], []];
  let some = false;
  for (const m of layer.masks) {
    const other = data.layers.find((l) => l.name === m.layer);
    if (!other || other === layer || m.hide || layerHidden(data, other)) continue;
    if (!m.invert) some = true;
    shapes[Number(Boolean(m.invert))].push(...maskShape(partsOf(other).filter((p) => !p.cut).flatMap((p) => [p.fills, p.lines]), eye));
  }
  const through = (mesh) => { let m = mesh; if (some && m.faces.length) m = maskMesh(m, shapes[0], eye); if (shapes[1].length && m.faces.length) m = maskMesh(m, shapes[1], eye, true); return m; };
  return parts.map((p) => ({ ...p, lines: through(p.lines), fills: through(p.fills) })).filter((p) => p.lines.faces.length || p.fills.faces.length);
}

/** A layer whose strokes are all drawn with its own colours. */
function plainParts(layer, shown, deform) {
  const out = [];
  const look = lookOf(layer);
  const viewer = deform?.viewer ?? null;
  // A plain layer is drawn as it always was.
  const lined = look.lineType !== 'LINE' || look.facing !== 'PLANE' || look.strokeStyle !== 'SOLID' ? look : null;
  const second = shown.tint(look.fillColor2);
  const part = (color, fillColor, more) => ({ layer, color, fillColor, lineLook: strokeLook(look, color), fillLook: fillLook(look, fillColor, second), ...more });
  const filled = fillLook(look, shown.fillColor, second) ? look : null;
  const groups = new Map();
  for (const s of shown.strokes) {
    const strength = s.strength?.length ? Math.round((s.strength.reduce((a, b) => a + b, 0) / s.strength.length) * 20) / 20 : 1;
    if (!groups.has(strength)) groups.set(strength, []);
    groups.get(strength).push(s);
  }
  for (const [strength, strokes] of groups) {
    const [lines, fills] = [createMesh(), createMesh()];
    const coloured = [];
    const opacity = shown.opacity * strength;
    for (const s of strokes) {
      // An area the fill tool made has a colour of its own, and no line.
      if (s.area) { const area = createMesh(); addFill(area, s, filled, viewer); out.push(part(shown.color, shown.tint(s.fillColor ?? shown.fillColor), { opacity, lines: createMesh(), fills: area })); continue; }
      if (layer.fill) addFill(fills, s, filled, viewer);
      if (s.colors) coloured.push(s); else addRibbon(lines, s, layer.thickness ?? 1, 0, s.points.length - 1, lined, viewer);
    }
    out.push(part(shown.color, shown.fillColor, { opacity, lines, fills }));
    // Painted strokes: each run of segments of nearly one colour is a part.
    const parts = new Map();
    for (const s of coloured) {
      let from = 0;
      const shade = (i) => { const mean = [0, 1, 2, 3].map((c) => (s.colors[i][c] + s.colors[i + 1][c]) / 2); return lerp3(shown.color, mean, mean[3]).map((x) => Math.round(x * 24) / 24); };
      for (let i = 0; i + 1 < s.points.length; i++) {
        if (i + 2 < s.points.length && shade(i + 1).join() === shade(i).join()) continue;
        const c = shade(i);
        if (!parts.has(c.join())) parts.set(c.join(), part(c, shown.fillColor, { opacity, lines: createMesh(), fills: createMesh() }));
        addRibbon(parts.get(c.join()).lines, s, layer.thickness ?? 1, from, i + 1, lined, viewer);
        from = i + 1;
      }
    }
    out.push(...parts.values());
  }
  return out;
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));
/** A layer whose strokes each have their own way to look: what is drawn alike is one part, and `order` tells which stroke each corner belongs to. */
function strokeParts(data, layer, shown, deform) {
  const viewer = deform?.viewer ?? null;
  const parts = new Map();
  const layerLook = lookOf(layer);
  let [lastKey, run] = ['', 0];
  // A stroke that holds out cuts away what is under it, so nothing is put together across it.
  let cuts = 0;
  let cutting = false;
  const tinted = (c) => (layer.tintFactor ? lerp3(c, layer.tintColor ?? [0, 0, 0], layer.tintFactor) : c);
  shown.strokes.forEach((was, index) => {
    const style = was.material == null ? null : deform?.style?.(was.material);
    if (style?.hide) return;
    const look = style ?? layerLook;
    let s = was;
    if (layer.radiusOffset) s = setRadii({ ...s }, s.points.map((_, i) => Math.max(0, radiusAt(s, i) + layer.radiusOffset)));
    const [line, fill] = [style ? style.color : shown.color, style ? style.fillColor : shown.fillColor];
    const second = style ? look.fillColor2 : shown.tint(look.fillColor2);
    const into = (kind, color, opacity, made) => {
      const cut = Boolean(kind === 'fill' ? style?.fillHoldout : style?.strokeHoldout);
      if (cut !== cutting) { cutting = cut; cuts++; }
      // What lets something through has to be drawn in its turn, so it is not put together with what came before other things.
      const plain = opacity >= 1 && !made;
      let key = `${kind}|${color.map((x) => Math.round(x * 4096)).join()}|${Math.round(opacity * 200)}|${was.material ?? '-'}|${made ? JSON.stringify(made) : ''}|${cuts}`;
      if (key !== lastKey) { lastKey = key; run++; }
      if (!plain) key += `|${run}`;
      if (!parts.has(key)) parts.set(key, { layer, ...(cut ? { cut } : {}), color, fillColor: kind === 'fill' ? color : fill, opacity, lines: createMesh(), fills: createMesh(), lineLook: kind === 'fill' ? null : made, fillLook: kind === 'fill' ? made : null });
      const p = parts.get(key);
      return kind === 'fill' ? p.fills : p.lines;
    };
    const add = (mesh, order, put) => { mesh.order ??= []; put(mesh); while (mesh.order.length < mesh.verts.length) mesh.order.push(order); };
    const fills = s.area || (style ? style.showFill : layer.fill);
    if (fills && s.points.length > 2) {
      const own = s.area && !style ? shown.tint(s.fillColor ?? fill) : fill;
      const color = tinted(s.fillTint ? lerp3(own, s.fillTint, clamp01(s.fillTint[3])) : own);
      const made = fillLook(look, color, tinted(second));
      // An area without a material is as opaque as its strength says, as it always was.
      const opacity = clamp01(shown.opacity * (style ? style.fillAlpha : 1) * (s.fillOpacity ?? 1) * (s.area && !style && s.strength ? s.strength.reduce((a, b) => a + b, 0) / s.strength.length : 1));
      if (opacity > 0) add(into('fill', color, opacity, made), index * 2, (mesh) => addFill(mesh, s, made ? look : null, viewer));
    }
    if (s.area || (style && !style.showStroke)) return;
    const textured = look.lineType !== 'LINE' || look.facing !== 'PLANE' || look.strokeStyle !== 'SOLID' ? look : null;
    const soft = clamp01(s.softness ?? 0);
    const lined = textured ?? (soft > 0 ? look : null);
    const alpha = shown.opacity * (style ? style.alpha : 1);
    const closed = Boolean(s.cyclic) && s.points.length > 2;
    const n = s.points.length;
    if (closed) s = { ...pickPoints(s, [...Array(n).keys(), 0]), closedLine: true };
    const last = s.points.length - 1;
    const varies = data.pointOpacity || s.fading;
    const mean = s.strength ? s.strength.slice(0, n).reduce((a, b) => a + b, 0) / n : 1;
    const shade = (i) => {
      const j = Math.min(i + 1, last);
      const c = s.colors ? [0, 1, 2, 3].map((k) => (s.colors[i][k] + s.colors[j][k]) / 2) : null;
      const o = varies ? (strengthAt(s, i) + strengthAt(s, j)) / 2 : mean;
      return [...(c ? lerp3(line, c, clamp01(c[3])).map((x) => Math.round(x * 24) / 24) : line), Math.round(clamp01(o) * 40) / 40];
    };
    const draw = (from, to, look4) => {
      const color = tinted(look4.slice(0, 3));
      const opacity = clamp01(alpha * look4[3]);
      if (opacity <= 0) return;
      const made = strokeLook(look, color) ?? (soft > 0 && look.lineType === 'LINE' ? { kind: 'SOFT', soft, color } : null);
      add(into('line', color, opacity, made), index * 2 + 1, (mesh) => {
        addRibbon(mesh, s, layer.thickness ?? 1, from, to, lined, viewer);
        if (look.lineType === 'LINE') { if (from === 0 && !closed && s.startCap === 'ROUND') addCap(mesh, s, layer.thickness ?? 1, 0, lined, viewer); if (to === last && !closed && s.endCap === 'ROUND') addCap(mesh, s, layer.thickness ?? 1, last, lined, viewer); }
      });
    };
    if (last === 0) { draw(0, 0, shade(0)); return; }
    let from = 0;
    for (let i = 0; i < last; i++) {
      if (i + 1 < last && shade(i + 1).join() === shade(i).join()) continue;
      draw(from, i + 1, shade(i));
      from = i + 1;
    }
  });
  return [...parts.values()];
}

/** A half disc over an end of a stroke. */
function addCap(mesh, stroke, thickness, at, look, viewer) {
  const pts = stroke.points;
  const n = flatSide(stroke, look, viewer)(pts[at]);
  const r = ((stroke.width ?? 2) * thickness * 0.01 * (stroke.pressure?.[at] ?? 1)) / 2;
  if (r <= 0) return;
  const other = pts[at === 0 ? Math.min(1, pts.length - 1) : at - 1];
  let out = v3.sub(pts[at], other);
  const dot = pts.length < 2 || v3.len(out) < 1e-12;
  out = dot ? v3.norm(Math.abs(n[2]) < 0.9 ? v3.cross([0, 0, 1], n) : v3.cross([0, 1, 0], n)) : v3.norm(v3.sub(out, v3.mul(n, v3.dot(out, n))));
  const side = v3.cross(n, out);
  const along = look ? alongStroke(stroke, look.pixelSize)[at] : 0;
  const scale = look ? 500 / Math.max(1e-6, look.pixelSize) : 0;
  const base = mesh.verts.length;
  const turns = at === 0 && pts.length === 1 ? 24 : 12;
  const rim = Array.from({ length: turns + 1 }, (_, i) => { const a = turns === 24 ? (i * Math.PI) / 12 : -Math.PI / 2 + (i * Math.PI) / 12; return [Math.cos(a), Math.sin(a)]; });
  mesh.verts.push([...pts[at]], ...rim.map(([x, y]) => v3.add(pts[at], v3.add(v3.mul(out, x * r), v3.mul(side, y * r)))));
  const place = ([x, y]) => [along + (at === 0 ? -1 : 1) * x * r * scale, 0.5 + ((at === 0 ? 1 : -1) * y) / 2];
  for (let i = 0; i < turns; i++) { mesh.faces.push([base, base + 1 + i, base + 2 + i]); if (look) (mesh.uvs ??= []).push([[along, 0.5], place(rim[i]), place(rim[i + 1])]); }
}

// ─────────────── per-point values

const valuesOf = (stroke, key) => stroke[key] ?? stroke.points.map(() => 1);
const pick = pickPoints;
const copyStroke = (s) => ({ ...s, points: s.points.map((p) => [...p]), ...(s.pressure ? { pressure: [...s.pressure] } : {}), ...(s.strength ? { strength: [...s.strength] } : {}), ...(s.colors ? { colors: s.colors.map((c) => [...c]) } : {}), ...(s.fillTint ? { fillTint: [...s.fillTint] } : {}), ...(s.weights ? { weights: Object.fromEntries(Object.entries(s.weights).map(([k, w]) => [k, [...w]])) } : {}) });

// ─────────────── modifiers

const HOOK_FALLOFF = { def: 'SMOOTH', options: FALLOFFS };

/** What each grease pencil modifier holds, as Blender's line-art modifiers do. `layer`: a layer's name to limit it to, '' for all. */
export const GP_MODIFIERS = {
  THICKNESS: { en: 'Thickness', ko: '두께', props: { factor: { def: 2, min: 0, step: 0.1 } } },
  OFFSET: { en: 'Offset', ko: '오프셋', props: { location: { def: [0, 0, 0] }, scale: { def: 1, step: 0.1 } } },
  NOISE: { en: 'Noise', ko: '노이즈', props: { factor: { def: 0.05, min: 0, step: 0.01 }, seed: { def: 1, int: true, step: 1 }, stepFrames: { def: 0, min: 0, int: true, step: 1 } } },
  SMOOTH: { en: 'Smooth', ko: '부드럽게', props: { factor: { def: 0.5, min: 0, max: 1, step: 0.05 }, steps: { def: 2, min: 1, int: true, step: 1 } } },
  SIMPLIFY: { en: 'Simplify', ko: '단순화', props: { tolerance: { def: 0.02, min: 0, step: 0.005 } } },
  SUBDIVIDE: { en: 'Subdivide', ko: '세분', props: { levels: { def: 1, min: 1, max: 5, int: true, step: 1 } } },
  ARRAY: { en: 'Array', ko: '배열', props: { count: { def: 3, min: 1, int: true, step: 1 }, offset: { def: [1, 0, 0] } } },
  MIRROR: { en: 'Mirror', ko: '대칭', props: { x: { def: true }, y: { def: false }, z: { def: false } } },
  BUILD: { en: 'Build', ko: '빌드', props: { start: { def: 1, int: true, step: 1 }, length: { def: 24, min: 1, int: true, step: 1 } } },
  TINT: { en: 'Tint', ko: '색조', props: { color: { def: [1, 0, 0], color: true }, factor: { def: 0.5, min: 0, max: 1, step: 0.05 } } },
  LENGTH: { en: 'Length', ko: '길이', props: { startFactor: { def: 0.1, step: 0.05, min: -1 }, endFactor: { def: 0.1, step: 0.05, min: -1 } } },
  DASH: { en: 'Dot Dash', ko: '점선', props: { dash: { def: 3, min: 1, int: true, step: 1 }, gap: { def: 2, min: 1, int: true, step: 1 }, offset: { def: 0, int: true, step: 1 } } },
  MULTIPLE: { en: 'Multiple Strokes', ko: '여러 겹 스트로크', props: { count: { def: 3, min: 1, max: 50, int: true, step: 1 }, distance: { def: 0.05, step: 0.01 }, fade: { def: 0, min: 0, max: 1, step: 0.05 } } },
  TIME: { en: 'Time Offset', ko: '시간 이동', props: { frames: { def: 0, int: true, step: 1 }, speed: { def: 1, min: 0, step: 0.1 } } },
  HUE_SATURATION: { en: 'Hue/Saturation', ko: '색조/채도', props: { hue: { def: 0, min: -0.5, max: 0.5, step: 0.01 }, saturation: { def: 1, min: 0, max: 4, step: 0.05 }, value: { def: 1, min: 0, max: 4, step: 0.05 } } },
  ENVELOPE: { en: 'Envelope', ko: '엔벌로프', props: { spread: { def: 5, min: 1, max: 100, int: true, step: 1 }, thickness: { def: 1, min: 0, step: 0.1 } } },
  ARMATURE: { en: 'Armature', ko: '아마추어', follows: true, props: { object: { def: null, object: 'ARMATURE' } } },
  LATTICE: { en: 'Lattice', ko: '래티스', follows: true, props: { object: { def: null, object: 'LATTICE' } } },
  HOOK: { en: 'Hook', ko: '훅', follows: true, props: { object: { def: null, object: true }, strength: { def: 1, min: 0, max: 1, step: 0.05 }, radius: { def: 0, min: 0, step: 0.1 }, falloffType: HOOK_FALLOFF } },
  SHRINKWRAP: { en: 'Shrinkwrap', ko: '슈링크랩', follows: true, props: { object: { def: null, object: 'MESH' }, offset: { def: 0.01, step: 0.01 } } },
  OUTLINE: { en: 'Outline', ko: '윤곽선', props: { thickness: { def: 1, min: 0.1, step: 0.1 } } },
  OPACITY: { en: 'Opacity', ko: '불투명도', props: { factor: { def: 0.5, min: 0, max: 2, step: 0.05 } } },
  LINEART: { en: 'Line Art', ko: '라인 아트', props: LINE_ART_PROPS },
  TEXTURE: { en: 'Texture Mapping', ko: '텍스처 매핑', props: {
    mode: { def: 'STROKE', options: ['STROKE', 'FILL', 'STROKE_AND_FILL'] },
    fitMethod: { def: 'CONSTANT_LENGTH', options: ['CONSTANT_LENGTH', 'FIT_STROKE'], when: (m) => m.mode !== 'FILL' }, uvOffset: { def: 0, step: 0.05, when: (m) => m.mode !== 'FILL' }, uvScale: { def: 1, min: 0, step: 0.1, when: (m) => m.mode !== 'FILL' }, alignmentRotation: { def: 0, min: -90, max: 90, step: 5, when: (m) => m.mode !== 'FILL' },
    fillRotation: { def: 0, step: 5, when: (m) => m.mode !== 'STROKE' }, fillOffset: { def: [0, 0], when: (m) => m.mode !== 'STROKE' }, fillScale: { def: 1, min: 0.01, max: 100, step: 0.1, when: (m) => m.mode !== 'STROKE' },
  } },
  WEIGHT_ANGLE: { en: 'Vertex Weight Angle', ko: '각도로 가중치', props: { targetGroup: { def: 'Group' }, axis: { def: 'Y', options: ['X', 'Y', 'Z'] }, space: { def: 'LOCAL', options: ['LOCAL', 'WORLD'] }, angle: { def: 0, min: 0, max: 180, step: 5 }, minimumWeight: { def: 0, min: 0, max: 1, step: 0.05 }, multiply: { def: false }, invertOutput: { def: false } } },
  WEIGHT_PROXIMITY: { en: 'Vertex Weight Proximity', ko: '거리로 가중치', props: { targetGroup: { def: 'Group' }, object: { def: null, object: true }, distanceStart: { def: 0, min: 0, step: 0.1 }, distanceEnd: { def: 20, min: 0, step: 0.1 }, minimumWeight: { def: 0, min: 0, max: 1, step: 0.05 }, multiply: { def: false }, invertOutput: { def: false } } },
};

fullest(GP_MODIFIERS);
/** A new modifier with the first, fewer settings, as files from before keep them, or with all there are. */
export function createGPModifier(type, full = false) {
  const spec = GP_MODIFIERS[type];
  if (!spec) throw new Error(`Unknown grease pencil modifier: ${type}`);
  const m = { type, name: spec.en, enabled: true, layer: '', ...(full ? { full: true } : {}) };
  for (const [key, p] of Object.entries(full ? spec.props : spec.old)) m[key] = typeof p.def === 'object' ? structuredClone(p.def) : p.def;
  return m;
}
/** The settings a modifier shows: those it was made with. */
export const gpModifierProps = (m) => { const spec = GP_MODIFIERS[m.type]; return m.full ? spec.props : spec.old; };

/** Where a frame falls in a layer's drawings: when the one shown began, when the next begins, and how many strokes the one before it has. */
export function drawingSpan(layer, frame) {
  if (!layer.keyed) return { start: 1, next: Infinity, before: 0 };
  const keys = keysOf(layer);
  const k = keys.findLastIndex((f) => f <= frame);
  return { start: keys[k] ?? 1, next: keys[k + 1] ?? Infinity, before: k > 0 ? layer.strokes.filter((s) => (s.frame ?? 0) === keys[k - 1]).length : 0 };
}
/** The frames a keyed layer has drawings at, empty ones included, in order. */
export const keysOf = (layer) => [...new Set([...layer.strokes.map((s) => s.frame ?? 0), ...(layer.blanks ?? [])])].sort((a, b) => a - b);

/** Weights a modifier worked out, into its group: turned about, times what was there, and no lower than it says. */
function setWeights(stroke, m, values) {
  const name = m.targetGroup || 'Group';
  const was = stroke.weights?.[name];
  (stroke.weights ??= {})[name] = values.map((w, i) => Math.max(m.minimumWeight, (m.invertOutput ? 1 - w : w) * (m.multiply ? was?.[i] ?? 0 : 1)));
}

const hashNoise = (a, b, c) => { const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A layer's strokes and colours as its modifiers leave them, in order; the strokes themselves are left alone. `deform` (doc.js, strokeDeformer)
 * does the work of those that follow another object; without it they change nothing.
 */
export function applyGPModifiers(data, layer, strokes, frame, deform = null) {
  // Guides for filling are no part of the drawing.
  let list = strokes.filter((s) => !s.guide).map((s) => copyStroke(walked(s)));
  let color = layer.color ?? [0, 0, 0];
  let fillColor = layer.fillColor ?? layer.color ?? [0.5, 0.5, 0.5];
  let opacity = layer.opacity ?? 1;
  // A change of colour reaches painted points and filled areas as well.
  const shades = [];
  const tint = (c) => shades.reduce((x, f) => f(x), c);
  const recolour = (f) => { shades.push(f); color = f(color); fillColor = f(fillColor); for (const s of list) if (s.colors) s.colors = s.colors.map((c) => [...f(c), c[3]]); };
  let now = frame;
  for (const m of data.modifiers ?? []) {
    if (m.enabled === false || ((!m.full || m.type === 'LINEART') && (m.layer ? m.layer !== layer.name : m.type === 'LINEART' && layer !== data.layers[0]))) continue;
    if (m.full) {
      if (m.type !== 'LINEART' && !onLayer(data, layer, m)) continue;
      if (m.type === 'TIME') {
        if (!layer.keyed) continue;
        const at = frameShown(m, frame, deform?.range ?? [1, 250]);
        now = at ?? -Infinity;
        list = at == null ? [] : strokesAt(layer, at).map((s) => copyStroke(walked(s)));
        continue;
      }
      if (ALL[m.type] || DOES[m.type]) {
        list = applyFull(list, m, {
          data, layer, frame: now, ...drawingSpan(layer, now), size: layer.thickness ?? 1, fps: deform?.fps ?? 24, deform,
          strokeColor: (s) => (s.material == null ? null : deform?.style?.(s.material)?.color) ?? color, fillColor: (s) => (s.material == null ? null : deform?.style?.(s.material)?.fillColor) ?? fillColor,
        });
        continue;
      }
    }
    const left = m.full && m.type !== 'LINEART' ? list.filter((s) => !onStroke(s, m, deform)) : [];
    const every = list;
    if (left.length) list = list.filter((s) => !left.includes(s));
    // With a group, what moves or thickens a point does so by its weight; points without one stay.
    const held = m.group ? list.map((s) => ({ s, points: s.points, pressure: valuesOf(s, 'pressure') })) : null;
    switch (m.type) {
      case 'THICKNESS': for (const s of list) s.pressure = valuesOf(s, 'pressure').map((x) => x * m.factor); break;
      case 'OFFSET': for (const s of list) s.points = s.points.map((p) => v3.add(v3.mul(p, m.scale ?? 1), m.location ?? [0, 0, 0])); break;
      case 'NOISE': {
        const step = m.stepFrames > 0 ? Math.floor(frame / m.stepFrames) : 0;
        list.forEach((s, k) => { s.points = s.points.map((p, i) => [0, 1, 2].map((c) => p[c] + hashNoise(i + 1, k + m.seed * 13 + step * 7, c) * m.factor)); });
        break;
      }
      case 'SMOOTH': for (const s of list) smoothStroke(s, m.factor, m.steps); break;
      case 'SIMPLIFY': for (const s of list) simplifyStroke(s, m.tolerance); break;
      case 'SUBDIVIDE': for (const s of list) for (let n = 0; n < m.levels; n++) subdivideStroke(s); break;
      case 'ARRAY': {
        const copies = [];
        for (let n = 1; n < m.count; n++) for (const s of list) { const c = copyStroke(s); c.points = c.points.map((p) => v3.add(p, v3.mul(m.offset, n))); copies.push(c); }
        list = [...list, ...copies];
        break;
      }
      case 'MIRROR': {
        const copies = [];
        for (const [axis, on] of [[0, m.x], [1, m.y], [2, m.z]]) {
          if (!on) continue;
          for (const s of [...list, ...copies]) { const c = copyStroke(s); c.points = c.points.map((p) => p.map((x, k) => (k === axis ? -x : x))); copies.push(c); }
        }
        list = [...list, ...copies];
        break;
      }
      case 'BUILD': {
        // Strokes appear one after another, point by point, over `length` frames.
        const total = list.reduce((n, s) => n + s.points.length, 0);
        let left = Math.round(total * Math.max(0, Math.min(1, (frame - m.start) / m.length)));
        const kept = [];
        for (const s of list) {
          if (left <= 1) break;
          const n = Math.min(s.points.length, left);
          kept.push(pick(s, Array.from({ length: n }, (_, i) => i)));
          left -= n;
        }
        list = kept;
        break;
      }
      case 'LENGTH': for (const s of list) lengthen(s, m.startFactor, m.endFactor); break;
      case 'DASH': list = list.flatMap((s) => {
        if (s.area) return [s];
        const runs = [];
        const period = m.dash + m.gap;
        let run = [];
        s.points.forEach((_, i) => { const at = (((i - m.offset) % period) + period) % period; if (at <= m.dash) run.push(i); if (at >= m.dash || i === s.points.length - 1) { if (run.length > 1) runs.push(run); run = []; } });
        return runs.map((r) => pick(s, r));
      }); break;
      case 'MULTIPLE': list = list.flatMap((s) => {
        if (s.area || m.count < 2) return [s];
        const normal = strokeNormal(s.points) ?? [0, 0, 1];
        return Array.from({ length: m.count }, (_, n) => {
          const c = copyStroke(s);
          const t = n / (m.count - 1) - 0.5;
          c.points = s.points.map((p, i, all) => v3.add(p, v3.mul(v3.norm(v3.cross(normal, v3.sub(all[Math.min(all.length - 1, i + 1)], all[Math.max(0, i - 1)]))), t * m.distance * (m.count - 1))));
          if (m.fade > 0) c.strength = valuesOf(s, 'strength').map((x) => x * (1 - Math.abs(t) * 2 * m.fade));
          return c;
        });
      }); break;
      case 'TIME': if (layer.keyed) list = strokesAt(layer, Math.floor((frame + m.frames) * m.speed)).map(copyStroke); break;
      case 'HUE_SATURATION': recolour((c) => { const [h, s, v] = rgbToHsv(c); return hsvToRgb([(h + m.hue + 1) % 1, Math.min(1, s * m.saturation), v * m.value]); }); break;
      case 'ENVELOPE': for (const s of list) {
        // The line through points `spread` apart, as wide as what it spans.
        if (s.area) continue;
        const pts = s.points;
        const pressure = valuesOf(s, 'pressure');
        const next = pts.map((_, i) => { const r = pts.slice(Math.max(0, i - m.spread), i + m.spread + 1); return v3.mul(r.reduce((a, b) => v3.add(a, b), [0, 0, 0]), 1 / r.length); });
        s.pressure = pts.map((_, i) => { let reach = 0; for (let k = Math.max(0, i - m.spread); k <= Math.min(pts.length - 1, i + m.spread); k++) { const a = next[Math.max(0, i - 1)]; const b = next[Math.min(pts.length - 1, i + 1)]; const along = v3.norm(v3.sub(b, a)); const d = v3.sub(pts[k], next[i]); reach = Math.max(reach, v3.len(v3.sub(d, v3.mul(along, v3.dot(d, along))))); } return pressure[i] + ((2 * reach) / ((s.width ?? 2) * (layer.thickness ?? 1) * 0.01)) * m.thickness; });
        s.points = next;
      } break;
      case 'ARMATURE': case 'LATTICE': case 'HOOK': case 'SHRINKWRAP': {
        if (!deform || m.object == null) break;
        // All points at once, so that the other object is worked out once.
        const names = [...new Set(list.flatMap((s) => Object.keys(s.weights ?? {})))];
        const groups = names.map((name) => ({ name, w: {} }));
        let at = 0;
        for (const s of list) { groups.forEach((g) => s.weights?.[g.name]?.forEach((w, i) => { if (w) g.w[at + i] = w; })); at += s.points.length; }
        const moved = deform(list.flatMap((s) => s.points), groups, m);
        at = 0;
        for (const s of list) { s.points = moved.slice(at, at + s.points.length); at += s.points.length; }
        break;
      }
      case 'OUTLINE': list = list.map((s) => {
        // A line becomes the line around it, as far out as the stroke was wide.
        if (s.area) return s;
        const normal = strokeNormal(s.points) ?? (Math.abs(v3.norm(v3.sub(s.points[1], s.points[0]))[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
        const half = ((s.width ?? 2) * (layer.thickness ?? 1) * 0.01) / 2;
        const side = (sign) => s.points.map((p, i, all) => v3.add(p, v3.mul(v3.norm(v3.cross(normal, v3.sub(all[Math.min(all.length - 1, i + 1)], all[Math.max(0, i - 1)]))), sign * half * (s.pressure?.[i] ?? 1))));
        const ring = [...side(1), ...side(-1).reverse()];
        return { width: m.thickness, frame: s.frame, points: [...ring, [...ring[0]]] };
      }); break;
      // The lines of the scene as it is now: the modifier makes them, nothing is drawn by hand.
      case 'LINEART': list = [...list, ...(deform?.lineArt?.(m) ?? []).map(copyStroke)]; break;
      case 'TEXTURE': for (const s of list) {
        if (m.mode !== 'FILL') { s.uv = { fit: m.fitMethod === 'FIT_STROKE', offset: m.uvOffset, scale: m.uvScale }; s.turn = (s.turn ?? 0) + (m.alignmentRotation * Math.PI) / 180; }
        if (m.mode !== 'STROKE') s.fillUv = { rotation: (m.fillRotation * Math.PI) / 180, offset: m.fillOffset, scale: m.fillScale };
      } break;
      case 'WEIGHT_ANGLE': {
        // How square to a direction each piece of the stroke runs, seen along an axis: the direction starts at the next axis and turns with the angle.
        const k = 'XYZ'.indexOf(m.axis);
        const [a, b] = [[2, 1], [0, 2], [0, 1]][k];
        const turn = (m.angle * Math.PI) / 180;
        const sign = k === 2 ? 1 : -1;
        const world = m.space === 'WORLD' && deform?.toWorld;
        const origin = world ? deform.toWorld([0, 0, 0]) : null;
        for (const s of list) setWeights(s, m, s.points.map((_, i) => {
          const j = Math.max(1, i);
          let d = v3.sub(s.points[j], s.points[j - 1]);
          if (world) d = v3.sub(deform.toWorld(d), origin);
          d = v3.norm(d);
          const [x, y] = [d[a], d[b]];
          const l = Math.hypot(x, y);
          return l < 1e-6 ? 1 - Math.sin(Math.PI / 3) : 1 - Math.abs((x * Math.sin(turn) - y * Math.cos(turn) * sign) / l);
        }));
        break;
      }
      case 'WEIGHT_PROXIMITY': {
        const at = m.object == null ? null : deform?.origin?.(m.object);
        if (!at) break;
        const span = m.distanceEnd - m.distanceStart || 1e-9;
        for (const s of list) setWeights(s, m, s.points.map((p) => Math.min(1, Math.max(0, (v3.dist(deform.toWorld(p), at) - m.distanceStart) / span))));
        break;
      }
      case 'TINT': recolour((c) => lerp3(c, m.color, m.factor)); break;
      case 'OPACITY': opacity = Math.max(0, Math.min(1, opacity * m.factor)); break;
      default:
    }
    for (const { s, points, pressure } of held ?? []) {
      if (s.points.length !== points.length) continue;
      const w = s.weights?.[m.group] ?? [];
      s.points = s.points.map((p, i) => lerp3(points[i], p, w[i] ?? 0));
      if (s.pressure) s.pressure = s.pressure.map((x, i) => pressure[i] + (x - pressure[i]) * (w[i] ?? 0));
    }
    if (left.length) list = every;
  }
  const dots = (data.modifiers ?? []).some((m) => m.full && m.enabled !== false);
  return { strokes: list.filter((s) => s.points.length > 1 || (s.points.length && (dots || s.startCap === 'ROUND'))), color, fillColor, opacity, tint };
}

// ─────────────── sculpting

export const GP_SCULPT_TOOLS = ['SMOOTH', 'THICKNESS', 'STRENGTH', 'GRAB', 'PUSH', 'TWIST', 'PINCH', 'RANDOMIZE'];
const falloff = (d, r) => { const x = 1 - d / r; return x <= 0 ? 0 : x * x * (3 - 2 * x); };

/**
 * A sculpt brush dragged along `path` over the strokes, each point answering by how near the brush passes. Grab holds the points it first
 * touched and carries them; push moves whatever it passes. `normal`: the axis twist turns about (towards the viewer). Returns how many points moved.
 */
export function sculptStrokes(strokes, tool, path, { radius = 0.2, strength = 0.5, normal = [0, 0, 1], invert = false, seed = 1 } = {}) {
  if (!path.length) return 0;
  const sign = invert ? -1 : 1;
  let touched = 0;
  const held = tool === 'GRAB' ? strokes.map((s) => s.points.map((p) => falloff(v3.dist(p, path[0]), radius))) : null;
  const axis = v3.norm(normal);
  for (let n = 0; n < path.length; n++) {
    const c = path[n];
    const delta = n > 0 ? v3.sub(path[n], path[n - 1]) : [0, 0, 0];
    strokes.forEach((s, k) => {
      if (tool === 'GRAB') {
        if (!n) return;
        s.points = s.points.map((p, i) => { const w = held[k][i]; if (w <= 0) return p; touched++; return v3.add(p, v3.mul(delta, w)); });
        return;
      }
      // Push moves what the brush leaves from, by how far it went.
      const from = tool === 'PUSH' && n > 0 ? path[n - 1] : c;
      const weights = s.points.map((p) => falloff(v3.dist(p, from), radius) * strength);
      if (!weights.some((w) => w > 0)) return;
      touched += weights.filter((w) => w > 0).length;
      switch (tool) {
        case 'SMOOTH': {
          const was = s.points;
          s.points = was.map((p, i) => (i === 0 || i === was.length - 1 || weights[i] <= 0 ? p : v3.add(p, v3.mul(v3.sub(v3.mul(v3.add(was[i - 1], was[i + 1]), 0.5), p), weights[i]))));
          break;
        }
        case 'THICKNESS': s.pressure = valuesOf(s, 'pressure').map((x, i) => Math.max(0, Math.min(10, x + weights[i] * 0.1 * sign))); break;
        case 'STRENGTH': s.strength = valuesOf(s, 'strength').map((x, i) => Math.max(0, Math.min(1, x + weights[i] * 0.1 * sign))); break;
        case 'PUSH': s.points = s.points.map((p, i) => v3.add(p, v3.mul(delta, weights[i]))); break;
        case 'PINCH': s.points = s.points.map((p, i) => v3.add(p, v3.mul(v3.sub(c, p), weights[i] * 0.1 * sign))); break;
        case 'TWIST': s.points = s.points.map((p, i) => {
          if (weights[i] <= 0) return p;
          const angle = weights[i] * 0.1 * sign;
          const r = v3.sub(p, c);
          const along = v3.mul(axis, v3.dot(r, axis));
          const flat = v3.sub(r, along);
          const turned = v3.add(v3.mul(flat, Math.cos(angle)), v3.mul(v3.cross(axis, flat), Math.sin(angle)));
          return v3.add(v3.add(c, along), turned);
        }); break;
        case 'RANDOMIZE': s.points = s.points.map((p, i) => (weights[i] <= 0 ? p : [0, 1, 2].map((d) => p[d] + hashNoise(i + n * 31, k + seed, d) * radius * 0.1 * weights[i]))); break;
        default: throw new Error(`Unknown sculpt tool: ${tool}`);
      }
    });
  }
  return touched;
}

// ─────────────── interpolation

/** A stroke resampled to `count` points evenly along its length, its pressures and strengths with it. */
function resampleStroke(stroke, count) {
  const pts = stroke.points;
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + v3.dist(pts[i - 1], pts[i]));
  const total = along.at(-1) || 1;
  const [pressure, strength] = [valuesOf(stroke, 'pressure'), valuesOf(stroke, 'strength')];
  const out = { ...stroke, points: [], pressure: [], strength: [] };
  let j = 0;
  for (let n = 0; n < count; n++) {
    const want = (n / Math.max(1, count - 1)) * total;
    while (j + 2 < pts.length && along[j + 1] < want) j++;
    const span = along[j + 1] - along[j] || 1;
    const t = pts.length > 1 ? Math.max(0, Math.min(1, (want - along[j]) / span)) : 0;
    const k = Math.min(j + 1, pts.length - 1);
    out.points.push(lerp3(pts[j], pts[k], t));
    out.pressure.push(pressure[j] + (pressure[k] - pressure[j]) * t);
    out.strength.push(strength[j] + (strength[k] - strength[j]) * t);
  }
  return out;
}

const EASE = { LINEAR: (t) => t, EASE_IN: (t) => t * t, EASE_OUT: (t) => 1 - (1 - t) * (1 - t), EASE_IN_OUT: (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)) };
export const GP_EASINGS = Object.keys(EASE);

/** The drawings either side of a frame on a keyed layer: the frames they were made at, or null. */
export function neighbourDrawings(layer, frame) {
  const frames = [...new Set(layer.strokes.map((s) => s.frame ?? 0))].sort((a, b) => a - b);
  return { before: frames.filter((f) => f < frame).at(-1) ?? null, after: frames.find((f) => f > frame) ?? null };
}

/**
 * New strokes at `frame`, part way from the drawing before it to the one after, stroke by stroke in the order they were drawn. Strokes the other
 * drawing has no partner for are left out, as in Blender. Returns the strokes made, or null when there is no drawing on both sides.
 */
export function interpolateDrawing(layer, frame, easing = 'LINEAR') {
  const { before, after } = neighbourDrawings(layer, frame);
  if (before == null || after == null) return null;
  const [a, b] = [layer.strokes.filter((s) => (s.frame ?? 0) === before), layer.strokes.filter((s) => (s.frame ?? 0) === after)];
  const t = (EASE[easing] ?? EASE.LINEAR)((frame - before) / (after - before));
  const made = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const count = Math.max(a[i].points.length, b[i].points.length, 2);
    const [p, q] = [resampleStroke(a[i], count), resampleStroke(b[i], count)];
    made.push({
      ...a[i], frame, width: (a[i].width ?? 2) + ((b[i].width ?? 2) - (a[i].width ?? 2)) * t,
      points: p.points.map((x, k) => lerp3(x, q.points[k], t)),
      pressure: p.pressure.map((x, k) => x + (q.pressure[k] - x) * t),
      strength: p.strength.map((x, k) => x + (q.strength[k] - x) * t),
    });
  }
  layer.keyed = true;
  layer.strokes = [...layer.strokes.filter((s) => (s.frame ?? 0) !== frame), ...made];
  return made;
}

// ─────────────── tools

/** Each interior point pulled towards its neighbours. */
export function smoothStroke(stroke, factor = 0.5, passes = 1) {
  for (let pass = 0; pass < passes; pass++) {
    stroke.points = stroke.points.map((p, i, all) => {
      if (i === 0 || i === all.length - 1) return p;
      return v3.add(p, v3.mul(v3.sub(v3.mul(v3.add(all[i - 1], all[i + 1]), 0.5), p), factor));
    });
  }
  return stroke;
}

/** Fewer points where they add little: Ramer-Douglas-Peucker. */
export function simplifyStroke(stroke, tolerance = 0.01) {
  const pts = stroke.points;
  const keep = new Array(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const walk = (a, b) => {
    let far = -1;
    let most = tolerance;
    const axis = v3.sub(pts[b], pts[a]);
    const length = v3.len(axis) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = v3.len(v3.cross(axis, v3.sub(pts[i], pts[a]))) / length;
      if (d > most) { most = d; far = i; }
    }
    if (far >= 0) { keep[far] = true; walk(a, far); walk(far, b); }
  };
  if (pts.length > 2) walk(0, pts.length - 1);
  Object.assign(stroke, pick(stroke, pts.map((_, i) => i).filter((i) => keep[i])));
  return stroke;
}

/** A point halfway along each segment. */
export function subdivideStroke(stroke) {
  const out = [];
  stroke.points.forEach((p, i, all) => { out.push(p); if (i + 1 < all.length) out.push(v3.mul(v3.add(p, all[i + 1]), 0.5)); });
  const between = (v) => v.flatMap((x, i) => (i + 1 < v.length ? [x, Array.isArray(x) ? x.map((y, c) => (y + v[i + 1][c]) / 2) : (x + v[i + 1]) / 2] : [x]));
  for (const key of PER_POINT) if (stroke[key] && key !== 'ht') stroke[key] = between(stroke[key]);
  if (stroke.weights) stroke.weights = Object.fromEntries(Object.entries(stroke.weights).map(([k, w]) => [k, between(w)]));
  stroke.points = out;
  return stroke;
}

/** Rubs out what is within `radius` of a point. A stroke cut in the middle becomes two. Returns how many points went. */
export function eraseAt(layer, point, radius) {
  let gone = 0;
  const next = [];
  for (const s of layer.strokes) {
    let run = [];
    s.points.forEach((p, i) => {
      if (v3.dist(p, point) <= radius) { gone++; if (run.length > 1) next.push(pick(s, run)); run = []; } else run.push(i);
    });
    if (run.length > 1) next.push(pick(s, run));
  }
  layer.strokes = next;
  return gone;
}

/** Makes a stroke longer at its ends by a share of its length, straight on; a negative share cuts it shorter. */
function lengthen(stroke, start, end) {
  const total = (p) => p.reduce((s, q, i) => (i ? s + v3.dist(q, p[i - 1]) : 0), 0);
  const length = total(stroke.points);
  const one = (share) => {
    if (share > 0) { const p = stroke.points; p[p.length - 1] = v3.add(p.at(-1), v3.mul(v3.norm(v3.sub(p.at(-1), p.at(-2))), share * length)); return; }
    let cut = -share * length;
    while (cut > 0 && stroke.points.length > 1) {
      const p = stroke.points;
      const d = v3.dist(p.at(-1), p.at(-2));
      if (d > cut) { p[p.length - 1] = lerp3(p.at(-1), p.at(-2), cut / d); return; }
      cut -= d;
      Object.assign(stroke, pick(stroke, p.slice(0, -1).map((_, i) => i)));
    }
  };
  const turn = () => Object.assign(stroke, pick(stroke, stroke.points.map((_, i) => stroke.points.length - 1 - i)));
  if (end) one(end);
  if (start && stroke.points.length > 1) { turn(); one(start); turn(); }
}

/** Colour laid on the points near a brush's path: DRAW mixes it in, BLUR evens it out, ERASE takes it off. Returns how many points changed. */
export function paintStrokes(strokes, path, { color = [1, 0, 0], radius = 0.3, strength = 0.5, mode = 'DRAW' } = {}) {
  let touched = 0;
  for (const s of strokes) {
    // A filled area has one colour, and answers inside as well as at its edge.
    if (s.area) {
      if (mode === 'DRAW' && path.some((c) => insideArea(s, c))) { s.fillColor = lerp3(s.fillColor, color, strength); touched++; }
      continue;
    }
    for (const c of path) s.points.forEach((p, i) => {
      const k = falloff(v3.dist(p, c), radius) * strength;
      if (k <= 0) return;
      s.colors ??= s.points.map(() => [...color, 0]);
      const was = s.colors[i];
      if (mode === 'ERASE') was[3] *= 1 - k;
      else if (mode === 'BLUR') { const [a, b] = [s.colors[Math.max(0, i - 1)], s.colors[Math.min(s.points.length - 1, i + 1)]]; s.colors[i] = was.map((x, n) => x + ((a[n] + b[n] + x) / 3 - x) * k); } else s.colors[i] = [...(was[3] > 0 ? lerp3(was, color, k) : color), was[3] + (1 - was[3]) * k];
      touched++;
    });
  }
  return touched;
}

/** Weights of a group laid on the points near a brush's path. */
export function weightStrokes(strokes, path, { group = 'Group', weight = 1, radius = 0.3, strength = 0.5 } = {}) {
  let touched = 0;
  for (const s of strokes) for (const c of path) s.points.forEach((p, i) => {
    const k = falloff(v3.dist(p, c), radius) * strength;
    if (k <= 0) return;
    const w = ((s.weights ??= {})[group] ??= s.points.map(() => 0));
    w[i] += (weight - w[i]) * k;
    touched++;
  });
  return touched;
}

/** Two directions along the plane across `normal`. */
const planeAxes = (normal) => { const n = v3.norm(normal); const u = v3.norm(v3.cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n)); return [u, v3.cross(n, u)]; };
const insideArea = (stroke, c) => {
  const n = strokeNormal(stroke.points);
  if (!n) return false;
  const [u, v] = planeAxes(n);
  const flat = (p) => [v3.dot(p, u), v3.dot(p, v)];
  const [x, y] = flat(c);
  let inside = false;
  stroke.points.forEach((p, i, all) => { const [a, b] = [flat(p), flat(all[(i + 1) % all.length])]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside; });
  return inside;
};

/**
 * The area around a point that the visible lines close in, as a stroke to fill: seen along `normal`, on a grid, with openings up to `gap`
 * wide taken as closed. Null when the point is on a line, or nothing holds the area in.
 */
export function fillStrokes(data, frame, point, normal, { gap = 0.05, color = [0.8, 0.2, 0.1], cells = 400, layers = data.layers.filter((l) => !l.hide), dilate = 1, smooth = 0.7, invert = false, extra = [] } = {}) {
  const [u, v] = planeAxes(normal);
  const flat = (p) => [v3.dot(p, u), v3.dot(p, v)];
  const lines = [...layers.flatMap((l) => strokesAt(l, frame)).filter((s) => !s.area), ...extra].map((s) => { const at = (s.kind ? walked(s) : s).points.map(flat); return s.cyclic && at.length > 2 ? [...at, at[0]] : at; });
  if (!lines.length) return null;
  const all = lines.flat();
  const lo = [0, 1].map((k) => Math.min(...all.map((p) => p[k])) - gap * 2);
  const hi = [0, 1].map((k) => Math.max(...all.map((p) => p[k])) + gap * 2);
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-6) / cells;
  // A margin of two cells, so that the outside is always connected.
  const [w, h] = [0, 1].map((k) => Math.ceil((hi[k] - lo[k]) / size) + 5);
  const cell = (p) => [Math.floor((p[0] - lo[0]) / size) + 2, Math.floor((p[1] - lo[1]) / size) + 2];
  const wall = new Uint8Array(w * h);
  for (const line of lines) for (let i = 0; i + 1 < line.length; i++) {
    const n = Math.max(1, Math.ceil(Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]) / (size * 0.5)));
    for (let k = 0; k <= n; k++) { const [x, y] = cell([0, 1].map((c) => line[i][c] + ((line[i + 1][c] - line[i][c]) * k) / n)); wall[y * w + x] = 1; }
  }
  const flood = (blocked, seeds) => {
    const got = new Uint8Array(w * h);
    const stack = seeds.filter((p) => !blocked[p]);
    for (const p of stack) got[p] = 1;
    while (stack.length) { const p = stack.pop(); const x = p % w; for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < w * h && !got[q] && !blocked[q]) { got[q] = 1; stack.push(q); } }
    return got;
  };
  // Thicker by half the gap, two banks of an opening meet.
  const grow = (from, r) => {
    if (r < 1) return from;
    const out = new Uint8Array(w * h);
    const R = Math.ceil(r);
    const disc = [];
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (i * i + j * j <= r * r) disc.push([i, j]);
    for (let p = 0; p < from.length; p++) if (from[p]) { const [x, y] = [p % w, Math.floor(p / w)]; for (const [i, j] of disc) if (x + i >= 0 && y + j >= 0 && x + i < w && y + j < h) out[(y + j) * w + x + i] = 1; }
    return out;
  };
  const reach = gap / 2 / size;
  const thick = grow(wall, reach);
  const [sx, sy] = cell(flat(point));
  if (sx < 0 || sy < 0 || sx >= w || sy >= h || wall[sy * w + sx]) return null;
  // Close to a line the thicker wall covers the point itself: start from the nearest free cell.
  let start = sy * w + sx;
  if (thick[start]) {
    const open = flood(wall, [start]);
    let best = Infinity;
    for (let p = 0; p < thick.length; p++) if (!thick[p] && open[p]) { const d = (p % w - sx) ** 2 + (Math.floor(p / w) - sy) ** 2; if (d < best) { best = d; start = p; } }
    if (best > (reach * 2 + 2) ** 2) return null;
  }
  let area = flood(thick, [start]);
  const shape = (cellsOn) => {
    const outline = traceOutline(cellsOn, w, h);
    if (outline.length < 3) return null;
    const depth = v3.dot(point, v3.norm(normal));
    const n = v3.norm(normal);
    const points = outline.map(([x, y]) => { const [a, b] = [(x - 2) * size + lo[0], (y - 2) * size + lo[1]]; return v3.add(v3.add(v3.mul(u, a), v3.mul(v, b)), v3.mul(n, depth)); });
    // Steps of the grid are taken off in two halves, as the line is closed.
    const half = points.length >> 1;
    const part = (p) => (smooth > 0 ? simplifyStroke(smoothStroke({ points: p }, 0.5, 2), size * smooth).points : p);
    const closed = [...part(points.slice(0, half + 1)), ...part([...points.slice(half), points[0]]).slice(1, -1)];
    return closed.length < 3 ? null : { points: closed, width: 0, area: true, fillColor: [...color] };
  };
  if (invert) {
    // Everything the area does not reach, piece by piece.
    const rest = area.map((x) => (x ? 0 : 1));
    if (dilate + reach < 0) rest.set(grow(area, -dilate - reach).map((x) => (x ? 0 : 1)));
    const out = [];
    for (let p = rest.indexOf(1); p >= 0; p = rest.indexOf(1, p)) {
      const got = flood(rest.map((x) => 1 - x), [p]);
      for (let q = p; q < got.length; q++) if (got[q]) rest[q] = 0;
      const made = got.reduce((n, x) => n + x, 0) > 4 ? shape(got) : null;
      if (made) out.push(made);
    }
    return out.length ? out : null;
  }
  if (area[0]) return null; // it runs out to the outside
  // Back out to the lines, and over them a little, so that no seam shows between line and colour.
  area = reach + dilate >= 0 ? grow(area, reach + dilate) : grow(area.map((x) => 1 - x), -reach - dilate).map((x) => 1 - x);
  return shape(area);
}

/** The outer border of a set of cells, as grid corners in order. */
function traceOutline(area, w, h) {
  const first = area.indexOf(1);
  if (first < 0) return [];
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && area[y * w + x] === 1;
  const start = [first % w, Math.floor(first / w)];
  // Along the edges with the cells on the left-hand side: from the first cell's upper side, going right.
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const ahead = (x, y, d) => { const right = [[x, y], [x - 1, y], [x - 1, y - 1], [x, y - 1]][d]; const left = [[x, y - 1], [x, y], [x - 1, y], [x - 1, y - 1]][d]; return [on(...left), on(...right)]; };
  let [x, y] = start;
  let d = 0;
  const out = [];
  do {
    out.push([x, y]);
    x += DIRS[d][0];
    y += DIRS[d][1];
    const [left, right] = ahead(x, y, d);
    if (left) d = (d + 3) % 4; else if (!right) d = (d + 1) % 4;
  } while ((x !== start[0] || y !== start[1] || d !== 0) && out.length < w * h * 4);
  return out;
}

/** All of it, as one mesh: for turning a drawing into ordinary geometry. */
export function gpencilToMesh(data, frame, deform = null) {
  const out = createMesh();
  for (const part of gpencilMeshes(data, frame, deform)) {
    for (const piece of [part.fills, part.lines]) {
      const base = out.verts.length;
      for (const v of piece.verts) out.verts.push(v);
      if (piece.uvs || out.uvs) { out.uvs ??= out.faces.map(() => null); out.uvs.push(...(piece.uvs ?? piece.faces.map(() => null))); }
      for (const f of piece.faces) out.faces.push(f.map((i) => i + base));
    }
  }
  return out;
}
