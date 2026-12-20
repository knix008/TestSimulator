// Drawings (grease pencil) of a .blend file: those kept as curves since Blender 4.3 and the strokes of the versions before.
//
// A layer here has one colour and one fill, a file's layer as many as its materials. With one material the layer simply takes its colours; with
// several, each stroke says its own colour point by point and each filled one gets an area of its own.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { follow, listOf, record } from './blendfile.js';
import { nameOf } from './blendmaterials.js';
import { recordAt, tidy } from './blendsettings.js';
import { columnsOf, groupNames, intsAt, readCurvesGeometry, rowOf, textOf, weightsOf } from './blendshapes.js';
import { sampleSpline } from './doc.js';

const STYLE = { HIDDEN: 2, STROKE: 256, FILL: 512 };
const lerp = (a, b, t) => a + (b - a) * t;
/** A picture's own unit is one centimetre of stroke width. */
const WIDTH = 100;

/** The materials of a drawing, as what they mean for a stroke. */
function stylesOf(file, pointer, count, say) {
  const block = follow(file, pointer);
  const out = [];
  for (let i = 0; block && i < count; i++) {
    const ma = recordAt(file, file.ptr(block.data + i * file.pointer));
    const style = ma && recordAt(file, ma.get('gp_style'));
    if (!style) { out.push(null); continue; }
    const flag = style.get('flag') ?? 0;
    const name = nameOf(ma, 'Material');
    if ((style.get('stroke_style') ?? 0) !== 0) say(`material ${name}: a stroke texture`);
    if (flag & STYLE.FILL && (style.get('fill_style') ?? 0) !== 0) say(`material ${name}: a fill that is not one colour`);
    if ((style.get('mode') ?? 0) !== 0) say(`material ${name}: strokes of dots or squares`);
    out.push({ stroke: tidy(style.get('stroke_rgba')), fill: tidy(style.get('fill_rgba')), strokes: Boolean(flag & STYLE.STROKE), fills: Boolean(flag & STYLE.FILL), hidden: Boolean(flag & STYLE.HIDDEN) });
  }
  return out;
}
const PLAIN = { stroke: [0, 0, 0, 1], fill: [0.5, 0.5, 0.5, 1], strokes: true, fills: false, hidden: false };

/** What one stroke of the file becomes: a line, an area, or both. `one`: the layer has a single material and speaks for it. */
function strokesFrom({ points, radius, strength, colors, weights, cyclic, style, fillColor, frame }, one) {
  const out = [];
  if (style.hidden || points.length < 1) return out;
  const n = points.length;
  const widest = Math.max(1e-9, ...radius);
  const asLayer = one && style.fills && !cyclic && points.length > 2 && !fillColor;
  if (style.fills && !asLayer && n > 2) {
    const tint = fillColor ?? [0, 0, 0, 0];
    const color = [0, 1, 2].map((k) => tidy(lerp(style.fill[k], tint[k], tint[3])));
    out.push({ points: points.map((p) => [...p]), width: 0, area: true, fillColor: color, strength: points.map(() => tidy(style.fill[3])), ...(frame == null ? {} : { frame }) });
  }
  if (!style.strokes && !asLayer) return out;
  const close = cyclic && n > 2;
  const ring = (list) => (close ? [...list, Array.isArray(list[0]) ? [...list[0]] : list[0]] : list);
  const s = { points: ring(points), width: style.strokes ? tidy(widest * 2 * WIDTH) : 0, pressure: ring(radius.map((r) => tidy(r / widest))) };
  if (frame != null) s.frame = frame;
  const alpha = style.strokes ? style.stroke[3] : 1;
  if (alpha !== 1 || strength.some((x) => Math.abs(x - 1) > 1e-6)) s.strength = ring(strength.map((x) => tidy(Math.min(1, Math.max(0, x * alpha)))));
  const painted = colors?.some((c) => c[3] > 0);
  if (!one) s.colors = ring(points.map((_, i) => { const c = painted ? colors[i] : [0, 0, 0, 0]; return [...[0, 1, 2].map((k) => tidy(lerp(style.stroke[k], c[k], c[3]))), 1]; }));
  else if (painted) s.colors = ring(colors.map((c) => tidy([...c])));
  if (weights && Object.keys(weights).length) s.weights = Object.fromEntries(Object.entries(weights).map(([k, w]) => [k, ring(w.map(tidy))]));
  out.push(s);
  return out;
}

/** A layer of ours from its strokes: what it says for all of them, when they share one material. */
function layerOf(name, raw, { hide = false, opacity = 1, keyed = false, empty = [] }) {
  const styles = new Set(raw.map((s) => s.style));
  const one = styles.size <= 1;
  const style = raw[0]?.style ?? PLAIN;
  const layer = { name, hide, color: style.stroke.slice(0, 3), strokes: [] };
  if (opacity !== 1) layer.opacity = tidy(opacity);
  if (one && style.fills) { layer.fill = raw.some((s) => !s.cyclic && s.points.length > 2 && !s.fillColor); layer.fillColor = style.fill.slice(0, 3); }
  if (keyed) layer.keyed = true;
  layer.strokes = raw.flatMap((s) => strokesFrom(s, one));
  // A frame where nothing is drawn still hides what was there before: one point draws nothing.
  for (const frame of empty) layer.strokes.push({ points: [[0, 0, 0]], width: 0, frame });
  return layer;
}

/** A layer's own place: what moves its points into the object's space. `home` is the object's world matrix, `world(pointer)` another object's. */
function layerMatrix({ location, rotation, scale, parent, inverse }, c) {
  const own = new Matrix4().compose(new Vector3(...(location ?? [0, 0, 0])), new Quaternion().setFromEuler(new Euler(...(rotation ?? [0, 0, 0]), 'ZYX')), new Vector3(...(scale ?? [1, 1, 1])));
  const there = parent && c.world?.(parent);
  if (there) { own.premultiply(new Matrix4().fromArray(inverse)).premultiply(there).premultiply(c.home().clone().invert()); c.say('a layer that follows another object stays where it is now'); }
  const same = own.elements.every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-7);
  return same ? null : own;
}
const move = (m, p) => { if (!m) return p; const v = new Vector3(...p).applyMatrix4(m); return [v.x, v.y, v.z]; };
const round = (p) => p.map(tidy);

/** A drawing of Blender 4.3 and later. `c`: { say(text), world(pointer), home() }. */
export function readGreasePencil(file, gp, c) {
  const styles = stylesOf(file, gp.get('material_array'), gp.get('material_array_num') ?? gp.get('material_array_size') ?? 0, c.say);
  const drawings = follow(file, gp.get('drawing_array'));
  const drawingAt = (i) => {
    const base = drawings && i >= 0 ? recordAt(file, file.ptr(drawings.data + i * file.pointer)) : null;
    if (base && base.structName !== 'GreasePencilDrawing') { c.say('a drawing borrowed from another drawing'); return null; }
    return base;
  };
  const names = groupNames(file, gp.sub('vertex_group_names'));
  const layers = [];
  const offsets = columnsOf(file, gp.sub('layers_data'), null, 0, countLayers(file, gp)).get('radius_offset');
  let index = 0;
  const walk = (group, hidden) => {
    for (const node of listOf(file, group.sub('children'))) {
      const base = node.sub('base') ?? node;
      const hide = hidden || Boolean((base.get('flag') ?? 0) & 1);
      if ((base.get('type') ?? 0) === 1) { walk(node.has('children') ? node : record(file, file.structByName.get('GreasePencilLayerTreeGroup'), node.at), hide); continue; }
      const order = index++;
      layers.push(readLayer(file, node, base, { hide, styles, drawingAt, names, thicker: offsets?.[order] ?? 0 }, c));
    }
  };
  const root = recordAt(file, gp.get('root_group_ptr')) ?? gp.sub('root_group');
  if (root) walk(root, false);
  return { layers, activeLayer: Math.max(0, layers.length - 1), modifiers: [] };
}
function countLayers(file, gp) {
  const root = recordAt(file, gp.get('root_group_ptr')) ?? gp.sub('root_group');
  const count = (g) => listOf(file, g.sub('children')).reduce((n, x) => n + ((x.sub('base') ?? x).get('type') === 1 ? count(x) : 1), 0);
  return root ? count(root) : 0;
}

const BLEND_NAMES = ['regular', 'hard light', 'add', 'subtract', 'multiply', 'divide'];
function readLayer(file, node, base, { hide, styles, drawingAt, names, thicker }, c) {
  const name = textOf(file, base.get('name')) || 'Layer';
  const say = (text) => c.say(`layer ${name}: ${text}`);
  if (node.get('blend_mode')) say(`blend mode ${BLEND_NAMES[node.get('blend_mode')] ?? node.get('blend_mode')}`);
  if (listOf(file, node.sub('masks')).length && (base.get('flag') ?? 0) & 32) say('masks');
  const matrix = layerMatrix({ location: node.get('translation'), rotation: node.get('rotation'), scale: node.get('scale'), parent: node.get('parent') !== '0' ? node.get('parent') : null, inverse: node.get('parentinv') }, { ...c, say });
  const store = node.sub('frames_storage');
  const keys = intsAt(file, store?.get('keys'), store?.get('size') ?? 0);
  const frames = rowOf(file, store?.get('values'), store?.get('size') ?? 0);
  const raw = [];
  const empty = [];
  const keyed = frames.length > 1 || keys[0] > 1;
  frames.forEach((f, k) => {
    const drawing = drawingAt(f.get('drawing_index') ?? -1);
    const strokes = drawing ? strokesOf(file, drawing.sub('geometry'), { styles, names, matrix, thicker }) : [];
    if (!strokes.length && keyed) empty.push(keys[k]);
    for (const s of strokes) raw.push(keyed ? { ...s, frame: keys[k] } : s);
  });
  return layerOf(name, raw, { hide, opacity: node.get('opacity') ?? 1, keyed, empty });
}

function strokesOf(file, geometry, { styles, names, matrix, thicker }) {
  const g = readCurvesGeometry(file, geometry);
  const at = g.points.get('position') ?? [];
  const own = groupNames(file, geometry.sub('vertex_group_names'));
  const column = (name) => g.points.get(name);
  const weights = weightsIn(file, g, own.length ? own : names);
  const out = [];
  for (let k = 0; k + 1 < g.starts.length; k++) {
    const [a, b] = [g.starts[k], g.starts[k + 1]];
    if (b <= a) continue;
    const cut = (name, fallback) => { const list = column(name); return list ? list.slice(a, b) : Array(b - a).fill(fallback); };
    let points = at.slice(a, b);
    let [radius, strength, colors] = [cut('radius', 0.01), cut('opacity', 1), column('vertex_color')?.slice(a, b) ?? null];
    const held = Object.fromEntries(Object.entries(weights).map(([n, w]) => [n, w.slice(a, b)]).filter(([, w]) => w.some((x) => x > 0)));
    const kind = g.curves.get('curve_type')?.[k] ?? 1;
    const cyclic = Boolean(g.curves.get('cyclic')?.[k]);
    if (kind !== 1) {
      // A bent stroke: the path walked, its thickness and colours between the points.
      const path = alongCurve(g, a, b, kind, cyclic, g.curves.get('resolution')?.[k] ?? 12, k);
      const mix = (list) => (list ? path.map(({ i, j, t }) => (Array.isArray(list[i]) ? list[i].map((x, n) => lerp(x, list[j][n], t)) : lerp(list[i], list[j], t))) : null);
      [points, radius, strength, colors] = [path.map((p) => p.at), mix(radius), mix(strength), mix(colors)];
      for (const n of Object.keys(held)) held[n] = mix(held[n]);
    }
    const tint = g.curves.get('fill_color')?.[k];
    const fade = g.curves.get('fill_opacity')?.[k] ?? 1;
    const base = styles[g.curves.get('material_index')?.[k] ?? 0] ?? PLAIN;
    out.push({
      points: points.map((p) => round(move(matrix, p))), radius: radius.map((r) => Math.max(0, r + thicker)), strength, colors, weights: held, cyclic,
      style: fade < 1 && base.fills ? { ...base, fill: [...base.fill.slice(0, 3), base.fill[3] * fade] } : base, fillColor: tint?.[3] > 0 ? tint : null,
    });
  }
  return out;
}
/** The weights of every point of a drawing by group name. */
function weightsIn(file, g, names) {
  const layers = follow(file, g.pointData?.get('layers'));
  const struct = file.structByName.get('CustomDataLayer');
  for (let i = 0; layers && struct && i < (g.pointData.get('totlayer') ?? 0); i++) {
    const layer = record(file, struct, layers.data + i * struct.size);
    if (layer.get('type') === 2) return weightsOf(file, layer.get('data'), g.count, names);
  }
  return {};
}
/** A bent curve as places between its points: { at, i, j, t }. */
function alongCurve(g, a, b, kind, cyclic, steps, k) {
  const points = g.points.get('position').slice(a, b);
  const n = b - a;
  const spans = cyclic ? n : n - 1;
  const spline = { kind: kind === 3 ? 'NURBS' : 'BEZIER', cyclic, points };
  if (kind === 2) spline.handles = points.map((_, i) => [g.points.get('handle_left')[a + i], g.points.get('handle_right')[a + i]]);
  if (kind === 0) {
    const p = (i) => points[cyclic ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
    spline.handles = points.map((q, i) => { const d = q.map((_, x) => (p(i + 1)[x] - p(i - 1)[x]) / 6); return [q.map((x, y) => x - d[y]), q.map((x, y) => x + d[y])]; });
  }
  if (kind === 3) Object.assign(spline, { order: g.curves.get('nurbs_order')?.[k] ?? 4, endpoint: [1, 3].includes(g.curves.get('knots_mode')?.[k] ?? 0), points: points.map((q, i) => [...q, g.points.get('nurbs_weight')?.[a + i] ?? 1]) });
  const path = sampleSpline(spline, steps);
  const last = Math.max(1, path.length - (cyclic ? 0 : 1));
  return path.map((p, x) => { const u = Math.min(spans, (x / last) * spans); const i = Math.min(n - 1, Math.floor(u)); return { at: p, i, j: cyclic ? (i + 1) % n : Math.min(n - 1, i + 1), t: u - i }; });
}

/** A drawing from before Blender 4.3 (and the annotations of any version), whose strokes are thick in pixels of a thousandth of a metre. */
export function readOldDrawing(file, gpd, c) {
  const styles = stylesOf(file, gpd.get('mat'), gpd.get('totcol') ?? 0, c.say);
  const names = groupNames(file, gpd.sub('vertex_group_names'));
  const factor = gpd.get('pixfactor') || 1;
  const layers = listOf(file, gpd.sub('layers')).map((gpl) => {
    const name = gpl.get('info') || 'Layer';
    const say = (text) => c.say(`layer ${name}: ${text}`);
    const flag = gpl.get('flag') ?? 0;
    if (gpl.get('blend_mode')) say(`blend mode ${BLEND_NAMES[gpl.get('blend_mode')] ?? gpl.get('blend_mode')}`);
    const parent = gpl.get('parent');
    const matrix = layerMatrix({ location: gpl.get('location'), rotation: gpl.get('rotation'), scale: gpl.get('scale')?.some(Boolean) ? gpl.get('scale') : [1, 1, 1], parent: parent !== '0' ? parent : null, inverse: gpl.get('inverse') }, { ...c, say });
    // A drawing without materials (an annotation) takes its colour from the layer.
    const color = gpl.get('color') ?? [0, 0, 0, 1];
    const fallback = { ...PLAIN, stroke: tidy([...color.slice(0, 3), color[3] || 1]) };
    const frames = listOf(file, gpl.sub('frames'));
    const keyed = frames.length > 1 || (frames[0]?.get('framenum') ?? 1) > 1;
    const raw = [];
    const empty = [];
    for (const gpf of frames) {
      const frame = gpf.get('framenum') ?? 1;
      let drawn = 0;
      for (const gps of listOf(file, gpf.sub('strokes'))) {
        const total = gps.get('totpoints') ?? 0;
        const pts = rowOf(file, gps.get('points'), total);
        if (!pts.length) continue;
        if (!((gps.get('flag') ?? 0) & 1) && !styles.length) { say('a stroke drawn on the screen, not in the scene'); continue; }
        drawn++;
        const thick = styles.length ? (gps.get('thickness') ?? 1) + (gpl.get('line_change') ?? 0) : gpl.get('thickness') || gps.get('thickness') || 1;
        const tint = gps.get('vert_color_fill');
        const style = styles[gps.get('mat_nr') ?? 0] ?? fallback;
        raw.push({
          points: pts.map((p) => round(move(matrix, [p.get('x'), p.get('y'), p.get('z')]))), radius: pts.map((p) => (thick / 2000) * factor * (p.get('pressure') ?? 1)), strength: pts.map((p) => p.get('strength') ?? 1),
          colors: pts[0].has('vert_color') ? pts.map((p) => p.get('vert_color')) : null, weights: weightsOf(file, gps.get('dvert'), total, names), cyclic: Boolean((gps.get('flag') ?? 0) & 128), style, fillColor: tint?.[3] > 0 ? tint : null,
          ...(keyed ? { frame } : {}),
        });
      }
      if (!drawn && keyed) empty.push(frame);
    }
    return layerOf(name, raw, { hide: Boolean(flag & 1), opacity: gpl.get('opacity') ?? 1, keyed, empty });
  });
  return { layers, activeLayer: Math.max(0, layers.length - 1), modifiers: [] };
}
