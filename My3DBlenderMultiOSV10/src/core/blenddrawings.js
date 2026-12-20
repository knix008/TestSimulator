// Drawings (grease pencil) of a .blend file: those kept as curves since Blender 4.3 and the strokes of the versions before.
//
// Strokes keep the slot of their material, which says how they look (gpencildata.js). A drawing without materials - an annotation - has its layers speak for
// them: a colour for its lines, and an area of its own for each filled one.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { follow, listOf, record } from './blendfile.js';
import { BLEND_IDS } from './gpencilblend.js';
import { materialLook } from './blendlineart.js';
import { nameOf } from './blendmaterials.js';
import { recordAt, tidy } from './blendsettings.js';
import { columnsOf, groupNames, intsAt, readCurvesGeometry, rowOf, textOf, weightsOf } from './blendshapes.js';

const STYLE = { HIDDEN: 2, STROKE: 256, FILL: 512 };
const lerp = (a, b, t) => a + (b - a) * t;
/** A picture's own unit is one centimetre of stroke width. */
const WIDTH = 100;

/** The materials of a drawing, as what they mean for a stroke. */
function stylesOf(file, pointer, count, { say, image }) {
  const block = follow(file, pointer);
  const out = [];
  for (let i = 0; block && i < count; i++) {
    const ma = recordAt(file, file.ptr(block.data + i * file.pointer));
    const style = ma && recordAt(file, ma.get('gp_style'));
    if (!style) { out.push(null); continue; }
    const flag = style.get('flag') ?? 0;
    const name = nameOf(ma, 'Material');
    out.push({ name, say, look: materialLook(style, image), stroke: tidy(style.get('stroke_rgba')), fill: tidy(style.get('fill_rgba')), strokes: Boolean(flag & STYLE.STROKE), fills: Boolean(flag & STYLE.FILL), hidden: Boolean(flag & STYLE.HIDDEN) });
  }
  return out;
}
const PLAIN = { stroke: [0, 0, 0, 1], fill: [0.5, 0.5, 0.5, 1], strokes: true, fills: false, hidden: false };

const CAPS = ['ROUND', undefined];
/** A stroke of the file with all it holds, drawn with the material of its slot. */
function drawnStroke({ points, radius, strength, colors, weights, cyclic, slot, fillColor, fade = 1, caps = [0, 0], softness = 0, times, begun, turns, bent, frame }) {
  const widest = Math.max(1e-9, ...radius);
  const s = { points: points.map((p) => [...p]), width: tidy(widest * 2 * WIDTH), pressure: radius.map((r) => tidy(r / widest)), material: slot };
  if (frame != null) s.frame = frame;
  if (strength.some((x) => Math.abs(x - 1) > 1e-6)) s.strength = strength.map((x) => tidy(Math.max(0, x)));
  if (colors?.some((c) => c[3] > 0)) s.colors = colors.map((c) => tidy([...c]));
  if (weights && Object.keys(weights).length) s.weights = Object.fromEntries(Object.entries(weights).map(([k, w]) => [k, w.map(tidy)]));
  if (cyclic) s.cyclic = true;
  if (CAPS[caps[0]]) s.startCap = CAPS[caps[0]];
  if (CAPS[caps[1]]) s.endCap = CAPS[caps[1]];
  if (softness > 0) s.softness = tidy(softness);
  if (fillColor) s.fillTint = tidy([...fillColor]);
  if (fade !== 1) s.fillOpacity = tidy(fade);
  if (turns?.some(Boolean)) s.turns = turns.map(tidy);
  if (times?.some(Boolean)) { s.times = times.map(tidy); }
  if (begun) s.begun = tidy(begun);
  return { ...s, ...bent };
}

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

/** A layer of ours from its strokes: what it says for all of them, when they have no materials. */
function layerOf(name, raw, { hide = false, opacity = 1, keyed = false, empty = [], slots = false }) {
  if (slots) {
    const shown = raw.find((s) => s.style)?.style ?? PLAIN;
    const layer = { name, hide, color: shown.stroke.slice(0, 3), strokes: raw.map(drawnStroke) };
    if (opacity !== 1) layer.opacity = tidy(opacity);
    if (keyed) layer.keyed = true;
    for (const frame of empty) layer.strokes.push({ points: [[0, 0, 0]], width: 0, frame });
    return layer;
  }
  const styles = new Set(raw.map((s) => s.style));
  const one = styles.size <= 1;
  const style = raw[0]?.style ?? PLAIN;
  const layer = { name, hide, color: style.stroke.slice(0, 3), strokes: [] };
  if (opacity !== 1) layer.opacity = tidy(opacity);
  if (one && style.fills) { layer.fill = raw.some((s) => !s.cyclic && s.points.length > 2 && !s.fillColor); layer.fillColor = style.fill.slice(0, 3); }
  // Textures, gradients and dots are the layer's as well; with several materials there is no one to speak for them all.
  if (one) Object.assign(layer, structuredClone(style.look ?? {}));
  else for (const s of styles) if (s?.look && Object.keys(s.look).length) s.say(`material ${s.name}: a texture, a gradient or dots on a layer of several materials`);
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
  const styles = stylesOf(file, gp.get('material_array'), gp.get('material_array_num') ?? gp.get('material_array_size') ?? 0, c);
  const drawings = follow(file, gp.get('drawing_array'));
  const drawingAt = (i) => {
    const base = drawings && i >= 0 ? recordAt(file, file.ptr(drawings.data + i * file.pointer)) : null;
    if (base && base.structName !== 'GreasePencilDrawing') { c.say('a drawing borrowed from another drawing'); return null; }
    return base;
  };
  const names = groupNames(file, gp.sub('vertex_group_names'));
  const layers = [];
  const own = columnsOf(file, gp.sub('layers_data'), gp.sub('attribute_storage'), 2, countLayers(file, gp));
  const layerGroups = [];
  let index = 0;
  const walk = (group, parent) => {
    for (const node of listOf(file, group.sub('children'))) {
      const base = node.sub('base') ?? node;
      const flag = base.get('flag') ?? 0;
      const held = { ...(flag & NODE.LOCK ? { lock: true } : {}), hide: Boolean(flag & NODE.HIDE) };
      if ((base.get('type') ?? 0) === 1) {
        const inner = node.has('children') ? node : record(file, file.structByName.get('GreasePencilLayerTreeGroup'), node.at);
        const name = textOf(file, base.get('name')) || 'Group';
        const tag = inner.get('color_tag') ?? -1;
        layerGroups.push({ name, parent, ...held, color: tag >= 0 ? `COLOR${tag + 1}` : 'NONE', expanded: Boolean(flag & NODE.EXPANDED), at: index - 1 });
        walk(inner, name);
        layerGroups.find((g) => g.name === name).at = index - 1;
        continue;
      }
      const order = index++;
      const layer = readLayer(file, node, base, { styles, drawingAt, names }, c);
      Object.assign(layer, held, parent ? { group: parent } : {});
      const [thicker, tint, pass] = ['radius_offset', 'tint_color', 'pass_index'].map((n) => own.get(n)?.[order]);
      if (flag & NODE.LIGHTS) layer.lights = true;
      if (flag & NODE.NO_GHOSTS) layer.noGhosts = true;
      if (thicker) layer.radiusOffset = tidy(thicker);
      if (tint?.[3]) Object.assign(layer, { tintColor: tidy(tint.slice(0, 3)), tintFactor: tidy(tint[3]) });
      if (pass) layer.pass = pass;
      const masks = listOf(file, node.sub('masks')).map((m) => ({ layer: textOf(file, m.get('layer_name')), hide: Boolean((m.get('flag') ?? 0) & 1), invert: Boolean((m.get('flag') ?? 0) & 2) }));
      if (masks.length) layer.masks = masks;
      if (!(flag & NODE.NO_MASKS) && masks.length) layer.useMasks = true;
      layers.push(layer);
    }
  };
  const root = recordAt(file, gp.get('root_group_ptr')) ?? gp.sub('root_group');
  if (root) walk(root, '');
  const active = layers.findIndex((l) => l.name === textOf(file, recordAt(file, gp.get('active_node'))?.get('name')));
  return { layers, activeLayer: active >= 0 ? active : Math.max(0, layers.length - 1), modifiers: [], ...(layerGroups.length ? { layerGroups } : {}), ...(names.length ? { groups: names } : {}), pointOpacity: true, ...((gp.get('flag') ?? 0) & 4 ? {} : { depthOrder: '2D' }), ...(layers.some((l) => l.keyed) ? ghostsOf(gp.sub('onion_skinning_settings')) : {}) };
}
/** How the drawings before and after show through, when the file says so. */
function ghostsOf(s) {
  if (!s) return {};
  const flag = s.get('flag') ?? 0;
  return { onion: {
    on: true, mode: ['ABSOLUTE', 'RELATIVE', 'SELECTED'][s.get('mode')] ?? 'RELATIVE', opacity: tidy(s.get('opacity') ?? 0.5), filter: { 1: 'KEYFRAME', 4: 'BREAKDOWN' }[s.get('filter')] ?? 'ALL',
    before: s.get('num_frames_before') ?? 1, after: s.get('num_frames_after') ?? 1, beforeColor: tidy([...s.get('color_before')]), afterColor: tidy([...s.get('color_after')]),
    colors: Boolean(flag & 1), fade: Boolean(flag & 2), loop: Boolean(flag & 4),
  } };
}
function countLayers(file, gp) {
  const root = recordAt(file, gp.get('root_group_ptr')) ?? gp.sub('root_group');
  const count = (g) => listOf(file, g.sub('children')).reduce((n, x) => n + ((x.sub('base') ?? x).get('type') === 1 ? count(x) : 1), 0);
  return root ? count(root) : 0;
}

const NODE = { HIDE: 1, LOCK: 2, LIGHTS: 16, NO_GHOSTS: 32, EXPANDED: 64, NO_MASKS: 128 };
function readLayer(file, node, base, { styles, drawingAt, names }, c) {
  const name = textOf(file, base.get('name')) || 'Layer';
  const say = (text) => c.say(`layer ${name}: ${text}`);
  const matrix = layerMatrix({ location: node.get('translation'), rotation: node.get('rotation'), scale: node.get('scale'), parent: node.get('parent') !== '0' ? node.get('parent') : null, inverse: node.get('parentinv') }, { ...c, say });
  const store = node.sub('frames_storage');
  const keys = intsAt(file, store?.get('keys'), store?.get('size') ?? 0);
  const frames = rowOf(file, store?.get('values'), store?.get('size') ?? 0);
  const raw = [];
  const empty = [];
  const keyed = frames.length > 1 || keys[0] > 1;
  frames.forEach((f, k) => {
    const drawing = drawingAt(f.get('drawing_index') ?? -1);
    const strokes = drawing ? strokesOf(file, drawing.sub('geometry'), { styles, names, matrix }) : [];
    if (!strokes.length && keyed) empty.push(keys[k]);
    for (const s of strokes) raw.push(keyed ? { ...s, frame: keys[k] } : s);
  });
  const layer = layerOf(name, raw, { opacity: node.get('opacity') ?? 1, keyed, slots: true });
  if (empty.length) layer.blanks = empty;
  if (BLEND_IDS[node.get('blend_mode')] && node.get('blend_mode')) layer.blend = BLEND_IDS[node.get('blend_mode')];
  return layer;
}

const BENT = ['CATMULL_ROM', null, 'BEZIER', 'NURBS'];
const TYPES = ['FREE', 'AUTO', 'VECTOR', 'ALIGN'];
function strokesOf(file, geometry, { styles, names, matrix }) {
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
    const points = at.slice(a, b);
    const [radius, strength, colors] = [cut('radius', 0.01), cut('opacity', 1), column('vertex_color')?.slice(a, b) ?? null];
    const held = Object.fromEntries(Object.entries(weights).map(([n, w]) => [n, w.slice(a, b)]).filter(([, w]) => w.some((x) => x > 0)));
    const kind = g.curves.get('curve_type')?.[k] ?? 1;
    const cyclic = Boolean(g.curves.get('cyclic')?.[k]);
    const of = (name) => g.curves.get(name)?.[k];
    const bent = BENT[kind] ? { kind: BENT[kind], ...((of('resolution') ?? 12) !== 12 ? { resolution: of('resolution') } : {}) } : {};
    if (kind === 2) {
      const sides = ['left', 'right'];
      bent.handles = points.map((p, i) => sides.map((side) => round(move(matrix, column(`handle_${side}`)?.[a + i] ?? p))));
      bent.ht = points.map((_, i) => sides.map((side) => TYPES[column(`handle_type_${side}`)?.[a + i] ?? 0]));
    }
    if (kind === 3) Object.assign(bent, { order: of('nurbs_order') ?? 4, ...(of('knots_mode') ? { knots: of('knots_mode') } : {}), ...(column('nurbs_weight') ? { nw: column('nurbs_weight').slice(a, b) } : {}) });
    const [tint, slot] = [of('fill_color'), of('material_index') ?? 0];
    out.push({
      points: points.map((p) => round(move(matrix, p))), radius: radius.map((r) => Math.max(0, r)), strength, colors, weights: held, cyclic, slot, style: styles[slot], fillColor: tint?.[3] > 0 ? tint : null,
      fade: of('fill_opacity') ?? 1, caps: [of('start_cap') ?? 0, of('end_cap') ?? 0], softness: of('softness') ?? 0, begun: of('init_time') ?? 0, times: column('delta_time')?.slice(a, b), turns: column('rotation')?.slice(a, b), bent,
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
/** A drawing from before Blender 4.3 (and the annotations of any version), whose strokes are thick in pixels of a thousandth of a metre. */
export function readOldDrawing(file, gpd, c) {
  const styles = stylesOf(file, gpd.get('mat'), gpd.get('totcol') ?? 0, c);
  const names = groupNames(file, gpd.sub('vertex_group_names'));
  const factor = gpd.get('pixfactor') || 1;
  const layers = listOf(file, gpd.sub('layers')).map((gpl) => {
    const name = gpl.get('info') || 'Layer';
    const say = (text) => c.say(`layer ${name}: ${text}`);
    const flag = gpl.get('flag') ?? 0;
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
        const slot = gps.get('mat_nr') ?? 0;
        const style = styles[slot] ?? fallback;
        raw.push({
          slot, fade: gps.get('fill_opacity_fac') ?? 1, caps: gps.get('caps') ?? [0, 0], softness: gps.has('hardeness') ? 1 - gps.get('hardeness') : 0, begun: 0, times: pts[0].has('time') ? pts.map((p) => p.get('time')) : null, turns: pts[0].has('uv_rot') ? pts.map((p) => p.get('uv_rot')) : null,
          points: pts.map((p) => round(move(matrix, [p.get('x'), p.get('y'), p.get('z')]))), radius: pts.map((p) => (thick / 2000) * factor * (p.get('pressure') ?? 1)), strength: pts.map((p) => p.get('strength') ?? 1),
          colors: pts[0].has('vert_color') ? pts.map((p) => p.get('vert_color')) : null, weights: weightsOf(file, gps.get('dvert'), total, names), cyclic: Boolean((gps.get('flag') ?? 0) & 128), style, fillColor: tint?.[3] > 0 ? tint : null,
          ...(keyed ? { frame } : {}),
        });
      }
      if (!drawn && keyed) empty.push(frame);
    }
    const layer = layerOf(name, raw, { hide: Boolean(flag & 1), opacity: gpl.get('opacity') ?? 1, keyed, empty, slots: styles.length > 0 });
    if (gpl.get('pass_index')) layer.pass = gpl.get('pass_index');
    if (BLEND_IDS[gpl.get('blend_mode')] && gpl.get('blend_mode')) layer.blend = BLEND_IDS[gpl.get('blend_mode')];
    return layer;
  });
  return { layers, activeLayer: Math.max(0, layers.length - 1), modifiers: [], ...(names.length ? { groups: names } : {}), ...(styles.length ? { pointOpacity: true } : {}) };
}
