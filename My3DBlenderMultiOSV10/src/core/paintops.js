// The operators of painting colours and weights that work on the whole mesh or on what is selected: filling, adjusting, dirt, smoothing, weights from a
// gradient or from bones, and choosing which faces or vertices can be painted. Strokes are in paintstroke.js. Setting names are the ones scripts use.
import { Matrix4 } from 'three';
import { autoWeights } from './armature.js';
import { activeBrush, falloffCurve, modeOfDoc, modeValue, setBrushValue, setModeValue } from './brushes.js';
import { activeObject, getObject, worldMatrix } from './doc.js';
import { takeUp, viewFor } from './livework.js';
import { edgeKey, edgeMap } from './mesh.js';
import { hiddenEdges, hideElements, revealElements } from './meshhide.js';
import { blendWeight, colorsOf, paintable } from './paintlayers.js';
import { hsvToRgb, rgbToHsv } from './paintcolor.js';
import { mirrorMap } from './shapekeys.js';
import { cornerNormals } from './sculptkit.js';
import { LiveMesh } from './sculptmesh.js';
import { failWith, surfaceUnder } from './sculptops.js';
import { activeGroup, addGroup, flipSide, normalizeAll, weightsOfVertex } from './vgroups.js';

const fail = failWith({
  MISS: ['That place is not on the surface', '그곳은 표면 위가 아닙니다'],
  NO_RIG: ['Nothing with bones moves this object', '이 물체를 움직이는 뼈대가 없습니다'],
  NO_WEIGHT: ['No vertex group has a weight there', '그곳에 가중치를 가진 꼭짓점 그룹이 없습니다'],
});
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** Only selected faces, or only selected vertices: one or the other, or neither. */
export function setPaintMask(doc, mode, kind, on) {
  setModeValue(doc, mode, 'faceMask', kind === 'faceMask' && on);
  setModeValue(doc, mode, 'vertMask', kind === 'vertMask' && on);
}

// ─────────────── colours

/** Changes every colour that may be painted: `fn([r, g, b], vertex, element)` gives the new one. */
export function eachColor(ctx, mesh, fn) {
  const layer = colorsOf(mesh);
  const only = paintable(ctx.doc, mesh);
  const face = only?.byFace && layer.corners ? mesh.faces.flatMap((f, k) => f.map(() => k)) : null;
  let count = 0;
  const next = layer.values.map((c, i) => {
    const v = layer.vert ? layer.vert[i] : i;
    if (only && !(face ? only.faces.has(face[i]) : only.verts.has(v))) return c;
    count++;
    const out = fn(c, v, i);
    const put = layer.floats ? out : out.map(clamp01);
    return c.length > 3 ? [put[0], put[1], put[2], put[3] ?? c[3]] : put.slice(0, 3);
  });
  if (!count) return 'CANCELLED';
  layer.store(next);
  return undefined;
}

/** How dirty each vertex is, 0 to 1: dents are dark, ridges light. */
export function dirtOf(mesh, { strength = 1, iterations = 1, clean = Math.PI, dirt = 0, only = false, normalize = true } = {}) {
  const live = new LiveMesh({ verts: mesh.verts, faces: mesh.faces, smooth: true });
  const normals = cornerNormals(live);
  const { start, list } = live.links();
  const { pos } = live;
  let tone = Float64Array.from(mesh.verts, (_, v) => {
    const sum = [0, 0, 0];
    for (let i = start[v]; i < start[v + 1]; i++) {
      const w = list[i] * 3;
      const d = [pos[w] - pos[v * 3], pos[w + 1] - pos[v * 3 + 1], pos[w + 2] - pos[v * 3 + 2]];
      const l = Math.hypot(...d) || 1;
      for (let k = 0; k < 3; k++) sum[k] += d[k] / l;
    }
    const n = Math.max(1, start[v + 1] - start[v]);
    return Math.acos(Math.max(-1, Math.min(1, (sum[0] * normals[v * 3] + sum[1] * normals[v * 3 + 1] + sum[2] * normals[v * 3 + 2]) / n)));
  });
  for (let k = 0; k < iterations; k++) {
    const was = tone;
    tone = was.map((t, v) => { let sum = t; for (let i = start[v]; i < start[v + 1]; i++) sum += strength * was[list[i]]; return sum / (1 + (start[v + 1] - start[v]) * strength); });
  }
  if (only) tone = tone.map((t) => Math.min(t, Math.PI / 2));
  let [lo, hi] = [dirt, only ? Math.min(clean, Math.PI / 2) : clean];
  if (normalize) { lo = Infinity; hi = -Infinity; for (const t of tone) { lo = Math.min(lo, t); hi = Math.max(hi, t); } }
  const span = hi - lo;
  return tone.map((t) => (span > 1e-12 ? clamp01((t - lo) / span) : 0));
}

// ─────────────── weights

/** The armature that moves an object. */
export const rigOf = (doc, obj) => [...(obj.modifiers ?? []).filter((m) => m.type === 'ARMATURE').map((m) => m.object), obj.parent].map((id) => getObject(doc, id)).find((o) => o?.type === 'ARMATURE') ?? null;

/** Weights were put into the active group: with Auto Normalize on the other groups of the bones give way, so that all add up to 1. */
export function settleWeights(doc, obj, mesh, verts, held = [activeGroup(mesh)]) {
  if (!modeValue(doc, 'WEIGHT', 'autoNormalize')) return;
  const bones = rigOf(doc, obj)?.data.bones.filter((b) => b.deform !== false).map((b) => b.name) ?? null;
  const groups = mesh.vgroups.filter((g) => held.includes(g) || !bones || bones.includes(g.name));
  for (const g of groups) if (!held.includes(g) && !g.lock) g.w = { ...g.w };
  normalizeAll(groups, verts, (g) => g.lock || held.includes(g));
}

/** How much a bone holds a point by its envelope: 1 inside its body, falling to 0 over `distance`. */
export function envelopeWeight(p, bone) {
  const { head: rh = 0.1, tail: rt = 0.05, distance = 0.25 } = bone.envelope ?? {};
  const axis = bone.tail.map((x, k) => x - bone.head[k]);
  const d = p.map((x, k) => x - bone.head[k]);
  const length2 = axis.reduce((s, x) => s + x * x, 0);
  const t = length2 ? (d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]) / length2 : 0;
  const u = clamp01(t);
  const far = Math.hypot(d[0] - axis[0] * u, d[1] - axis[1] * u, d[2] - axis[2] * u);
  const radius = rh + (rt - rh) * u;
  if (far <= radius) return 1;
  if (!(distance > 0) || far >= radius + distance) return 0;
  return 1 - ((far - radius) / distance) ** 2;
}

// ─────────────── selection

/** The faces of a loop: from a face across the sides that lie opposite the one given, both ways. */
export function faceLoop(mesh, face, side) {
  const edges = edgeMap(mesh);
  const out = new Set([face]);
  const walk = (f, k) => {
    for (;;) {
      const loop = mesh.faces[f];
      if (loop.length !== 4) return;
      const key = edgeKey(loop[k], loop[(k + 1) % 4]);
      const next = edges.get(key).faces.find((g) => g !== f);
      if (next === undefined || out.has(next) || mesh.faces[next].length !== 4) return;
      out.add(next);
      const there = mesh.faces[next];
      k = (there.findIndex((v, i) => edgeKey(v, there[(i + 1) % 4]) === key) + 2) % 4;
      f = next;
    }
  };
  walk(face, side);
  walk(face, (side + 2) % 4);
  return out;
}

const faceParts = (mesh, seeds) => {
  const byVert = mesh.verts.map(() => []);
  mesh.faces.forEach((face, f) => face.forEach((v) => byVert[v].push(f)));
  const seen = new Set(seeds);
  const stack = [...seen];
  while (stack.length) for (const v of mesh.faces[stack.pop()]) for (const f of byVert[v]) if (!seen.has(f)) { seen.add(f); stack.push(f); }
  return seen;
};
const vertParts = (mesh, seeds) => {
  const near = mesh.verts.map(() => []);
  for (const e of edgeMap(mesh).values()) { near[e.a].push(e.b); near[e.b].push(e.a); }
  const seen = new Set(seeds);
  const stack = [...seen];
  while (stack.length) for (const w of near[stack.pop()]) if (!seen.has(w)) { seen.add(w); stack.push(w); }
  return seen;
};

export function registerPaintOps(register, { num, int, bool, choice, deg, hidden, getOp }) {
  const inMode = (...modes) => (ctx) => modes.includes(ctx.doc.mode) && activeObject(ctx.doc)?.type === 'MESH';
  const op = (id, en, ko, icon, poll, props, exec, extra = {}) => register({ id, en, ko, icon, props, category: 'paint', poll, ...extra, exec: (ctx, p) => { ctx.problem = null; const obj = activeObject(ctx.doc); return exec(ctx, p, obj.data, obj); } });
  const colors = inMode('VERTEX_PAINT');
  const weights = inMode('WEIGHT_PAINT');
  const brush = (ctx) => activeBrush(ctx.doc, modeOfDoc(ctx.doc)).values;

  for (const [id, mode, en, ko, icon] of [['vertex', 'VERTEX_PAINT', 'Vertex Paint', '버텍스 페인트', 'vertex-paint'], ['weight', 'WEIGHT_PAINT', 'Weight Paint', '웨이트 페인트', 'weight'], ['texture', 'TEXTURE_PAINT', 'Texture Paint', '텍스처 페인트', 'texture']]) {
    op(`paint.${id}_paint_toggle`, `${en} Mode`, `${ko} 모드`, icon, (ctx) => activeObject(ctx.doc)?.type === 'MESH', [], (ctx) => getOp('object.mode_set').exec(ctx, { mode: ctx.doc.mode === mode ? 'OBJECT' : mode }), { undo: false, category: 'mode' });
  }

  // ─────────────── colours
  op('paint.vertex_color_set', 'Set Vertex Colors', '색 채우기', 'color', colors, [bool('use_alpha', 'Affect Alpha', '알파에도 적용', true)], (ctx, p, mesh) => { const { color } = brush(ctx); return eachColor(ctx, mesh, () => (p.use_alpha ? [...color, 1] : [...color])); }, { key: 'Ctrl+X' });
  op('paint.vertex_color_invert', 'Invert', '반전', 'color', colors, [], (ctx, p, mesh) => eachColor(ctx, mesh, ([r, g, b]) => [1 - r, 1 - g, 1 - b]));
  op('paint.vertex_color_levels', 'Levels', '레벨', 'curve', colors, [num('offset', 'Offset', '더하기', 0, -1, 1, 0.05), num('gain', 'Gain', '곱하기', 1, 0, 10, 0.1)], (ctx, p, mesh) => eachColor(ctx, mesh, (c) => [0, 1, 2].map((k) => p.gain * (c[k] + p.offset))));
  op('paint.vertex_color_brightness_contrast', 'Brightness/Contrast', '밝기·대비', 'light', colors, [num('brightness', 'Brightness', '밝기', 0, -100, 100, 1), num('contrast', 'Contrast', '대비', 0, -100, 100, 1)], (ctx, p, mesh) => {
    const [b, half] = [p.brightness / 100, p.contrast / 200];
    const gain = p.contrast > 0 ? 1 / Math.max(1e-6, 1 - 2 * half) : 1 + 2 * half;
    const offset = p.contrast > 0 ? gain * (b - half) : gain * b - half;
    return eachColor(ctx, mesh, (c) => [0, 1, 2].map((k) => gain * c[k] + offset));
  });
  op('paint.vertex_color_hsv', 'Hue/Saturation/Value', '색조·채도·명도', 'color', colors, [num('h', 'Hue', '색조', 0.5, 0, 1, 0.01), num('s', 'Saturation', '채도', 1, 0, 2, 0.05), num('v', 'Value', '명도', 1, 0, 2, 0.05)],
    (ctx, p, mesh) => eachColor(ctx, mesh, (c) => { const [h, s, v] = rgbToHsv(c); return hsvToRgb([(h + p.h - 0.5 + 1) % 1, s * p.s, v * p.v]); }));
  op('paint.vertex_color_from_weight', 'From Weights', '가중치에서 만들기', 'weight', (ctx) => colors(ctx) && activeObject(ctx.doc).data.vgroups?.length > 0, [], (ctx, p, mesh) => { const { w } = activeGroup(mesh); return eachColor(ctx, mesh, (c, v) => { const k = w[v] ?? 0; return [k, k, k, 1]; }); });
  op('paint.vertex_color_smooth', 'Smooth Vertex Colors', '색 부드럽게', 'color', colors, [], (ctx, p, mesh) => {
    const layer = colorsOf(mesh);
    const only = paintable(ctx.doc, mesh);
    // The colours that meet at a vertex, of the faces that may be painted, become their mean; colours on vertices blend with their neighbours.
    const sum = mesh.verts.map(() => [0, 0, 0, 0]);
    const take = (v, c) => { for (let k = 0; k < 3; k++) sum[v][k] += c[k]; sum[v][3]++; };
    if (layer.corners) { let at = 0; mesh.faces.forEach((face, f) => face.forEach((v) => { const c = layer.values[at++]; if (!only?.byFace || only.faces.has(f)) take(v, c); })); } else {
      layer.values.forEach((c, v) => take(v, c));
      for (const e of edgeMap(mesh).values()) { take(e.a, layer.values[e.b]); take(e.b, layer.values[e.a]); }
    }
    return eachColor(ctx, mesh, (c, v) => (sum[v][3] ? [0, 1, 2].map((k) => sum[v][k] / sum[v][3]) : c));
  });
  op('paint.vertex_color_dirt', 'Dirty Vertex Colors', '때 묻히기', 'color', colors, [num('blur_strength', 'Blur Strength', '흐리기 강도', 1, 0.01, 1, 0.05), int('blur_iterations', 'Blur Iterations', '흐리기 반복', 1, 0, 40), num('clean_angle', 'Highlight Angle', '밝은 각도', Math.PI, 0, Math.PI, 0.05), num('dirt_angle', 'Dirt Angle', '어두운 각도', 0, 0, Math.PI, 0.05), bool('dirt_only', 'Dirt Only', '때만'), bool('normalize', 'Normalize', '정규화', true)], (ctx, p, mesh) => {
    const tone = dirtOf(mesh, { strength: p.blur_strength, iterations: p.blur_iterations, clean: p.clean_angle, dirt: p.dirt_angle, only: p.dirt_only, normalize: p.normalize });
    return eachColor(ctx, mesh, (c, v) => [0, 1, 2].map((k) => c[k] * tone[v]));
  });
  op('paint.brush_colors_flip', 'Swap Colors', '색 맞바꾸기', 'refresh', inMode('VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT', 'SCULPT'), [], (ctx) => {
    const mode = modeOfDoc(ctx.doc);
    const { color, secondaryColor } = brush(ctx);
    setBrushValue(ctx.doc, mode, 'color', [...secondaryColor]);
    setBrushValue(ctx.doc, mode, 'secondaryColor', [...color]);
  }, { key: 'X', undo: false });

  // ─────────────── weights
  op('paint.weight_set', 'Set Weight', '가중치 채우기', 'weight', weights, [], (ctx, p, mesh, obj) => {
    const only = paintable(ctx.doc, mesh);
    const verts = only ? [...only.verts] : mesh.verts.map((_, i) => i);
    if (!verts.length || activeGroup(mesh)?.lock) return 'CANCELLED';
    const group = activeGroup(mesh) ?? addGroup(mesh);
    const { weight } = brush(ctx);
    const w = { ...group.w };
    for (const v of verts) w[v] = weight;
    group.w = w;
    // With symmetry the other side is filled too, in the other side's group when that is on.
    const mode = (key) => modeValue(ctx.doc, 'WEIGHT', key);
    const held = [group];
    if (mode('symmetryX')) {
      const across = mirrorMap(mesh);
      const other = mode('mirrorWeights') ? mesh.vgroups.find((g) => g.name === flipSide(group.name)) ?? group : group;
      const there = { ...other.w };
      for (const v of verts) if (across[v] >= 0) there[across[v]] = weight;
      other.w = there;
      if (other !== group) held.push(other);
    }
    mesh.vgroups = [...mesh.vgroups];
    settleWeights(ctx.doc, obj, mesh, verts, held);
    return undefined;
  }, { key: 'Ctrl+X' });
  op('paint.weight_gradient', 'Weight Gradient', '가중치 그라디언트', 'curve', weights, [choice('type', 'Type', '종류', 'LINEAR', ['LINEAR', 'RADIAL']), hidden('xstart', 0, 'int'), hidden('xend', 0, 'int'), hidden('ystart', 0, 'int'), hidden('yend', 0, 'int'), bool('flip', 'Flip', '뒤집기'), hidden('cursor', 5, 'int')], (ctx, p, mesh, obj) => {
    const view = viewFor(ctx, obj);
    const only = paintable(ctx.doc, mesh);
    if (activeGroup(mesh)?.lock) return 'CANCELLED';
    let [from, to] = [[p.xstart, view.height - p.ystart], [p.xend, view.height - p.yend]];
    if (p.flip) [from, to] = [to, from];
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const length2 = dx * dx + dy * dy;
    if (!length2) return 'CANCELLED';
    const group = activeGroup(mesh) ?? addGroup(mesh);
    const values = brush(ctx);
    // The smooth falloff of a gradient is the curve itself, as drawn in the brush's settings.
    const fall = falloffCurve(values.curvePreset === 'SMOOTH' ? 'CUSTOM' : values.curvePreset, values.curve);
    const restrict = modeValue(ctx.doc, 'WEIGHT', 'groupRestrict');
    const gone = new Set(mesh.hideV ?? []);
    const w = { ...group.w };
    const done = [];
    mesh.verts.forEach((q, v) => {
      if (gone.has(v) || (only && !only.verts.has(v)) || (restrict && w[v] === undefined)) return;
      const [x, y, depth] = view.project(q);
      if (depth <= 0) return;
      const t = p.type === 'LINEAR' ? ((x - from[0]) * dx + (y - from[1]) * dy) / length2 : Math.hypot(x - from[0], y - from[1]) / Math.sqrt(length2);
      const k = t >= 1 ? 0 : fall(Math.max(0, t));
      if (k <= 0) return;
      w[v] = blendWeight(w[v] ?? 0, values.weight, clamp01(k * values.strength), values.blend);
      done.push(v);
    });
    if (!done.length) return 'CANCELLED';
    group.w = w;
    mesh.vgroups = [...mesh.vgroups];
    settleWeights(ctx.doc, obj, mesh, done);
    return undefined;
  }, { gesture: 'GRADIENT', key: 'Shift+A' });
  const under = (ctx, obj, location) => { const { live } = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc); const hit = surfaceUnder(live, viewFor(ctx, obj), location); if (!hit) fail(ctx, 'MISS'); return hit.vertex; };
  const withGroups = (ctx) => weights(ctx) && activeObject(ctx.doc).data.vgroups?.length > 0;
  op('paint.weight_sample', 'Sample Weight', '가중치 집기', 'eyedropper', withGroups, [hidden('location', [0, 0])], (ctx, p, mesh, obj) => { setBrushValue(ctx.doc, 'WEIGHT', 'weight', clamp01(activeGroup(mesh).w[under(ctx, obj, p.location)] ?? 0)); }, { picks: true, key: 'Shift+X', undo: false });
  op('paint.weight_sample_group', 'Sample Group', '그룹 집기', 'eyedropper', withGroups, [hidden('location', [0, 0]), hidden('group', '')], (ctx, p, mesh, obj) => {
    const found = weightsOfVertex(mesh, under(ctx, obj, p.location));
    if (!found.length) fail(ctx, 'NO_WEIGHT');
    mesh.activeGroup = (found.find((x) => x.group.name === p.group) ?? found.reduce((a, b) => (b.weight > a.weight ? b : a))).index;
  }, { picks: 'GROUP', key: 'Ctrl+Shift+X', undo: false });
  op('paint.weight_from_bones', 'Weight from Bones', '뼈에서 가중치 만들기', 'bone', weights, [choice('type', 'Type', '종류', 'AUTOMATIC', ['AUTOMATIC', 'ENVELOPES'])], (ctx, p, mesh, obj) => {
    const rig = rigOf(ctx.doc, obj);
    const bending = rig?.data.bones.filter((b) => b.deform !== false) ?? [];
    if (!bending.length) fail(ctx, 'NO_RIG');
    const across = new Matrix4().copy(worldMatrix(ctx.doc, rig)).invert().multiply(worldMatrix(ctx.doc, obj));
    const only = paintable(ctx.doc, mesh);
    const picked = bending.filter((b) => b.sel);
    const bones = picked.length ? picked : bending;
    const made = new Map();
    if (p.type === 'AUTOMATIC') {
      const all = { verts: mesh.verts, vgroups: [] };
      autoWeights(all, { ...rig.data, bones: bending }, across);
      for (const bone of bones) made.set(bone.name, all.vgroups.find((g) => g.name === bone.name).w);
    } else {
      const m = across.elements;
      const places = mesh.verts.map(([x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]);
      for (const bone of bones) { const w = {}; places.forEach((q, v) => { const k = envelopeWeight(q, bone); if (k > 0) w[v] = k; }); made.set(bone.name, w); }
    }
    mesh.vgroups = [...(mesh.vgroups ?? [])];
    for (const [name, w] of made) {
      let group = mesh.vgroups.find((g) => g.name === name);
      if (group?.lock) continue;
      if (!group) { group = { name, w: {} }; mesh.vgroups.push(group); }
      if (!only) group.w = w;
      else { const next = { ...group.w }; for (const v of only.verts) if (w[v] === undefined) delete next[v]; else next[v] = w[v]; group.w = next; }
    }
    return undefined;
  });

  // ─────────────── which faces, which vertices
  const masking = (kind) => (ctx) => inMode('VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT')(ctx) && modeValue(ctx.doc, modeOfDoc(ctx.doc), kind);
  const [byFace, byVert] = [masking('faceMask'), masking('vertMask')];
  const hiddenF = (mesh) => new Set(mesh.hideF ?? []);
  const hiddenV = (mesh) => new Set(mesh.hideV ?? []);
  const putFaces = (mesh, faces) => { const gone = hiddenF(mesh); delete mesh.selE; mesh.selF = [...faces].filter((f) => !gone.has(f)).sort((a, b) => a - b); mesh.selV = [...new Set(mesh.selF.flatMap((f) => mesh.faces[f]))]; };
  const putVerts = (mesh, verts) => { const gone = hiddenV(mesh); const away = hiddenF(mesh); delete mesh.selE; const set = new Set([...verts].filter((v) => !gone.has(v))); mesh.selV = [...set].sort((a, b) => a - b); mesh.selF = mesh.faces.flatMap((face, f) => (!away.has(f) && face.every((v) => set.has(v)) ? [f] : [])); };
  const ACTION = choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT']);
  const everything = (all, now, action) => {
    const how = action === 'TOGGLE' ? (now.length ? 'DESELECT' : 'SELECT') : action;
    if (how === 'INVERT') { const had = new Set(now); return all.filter((i) => !had.has(i)); }
    return how === 'SELECT' ? all : [];
  };
  const visible = (count, gone) => Array.from({ length: count }, (_, i) => i).filter((i) => !gone.has(i));
  const select = { category: 'select' };
  op('paint.face_select_all', 'All Faces', '모든 면', 'select-all', byFace, [ACTION], (ctx, p, mesh) => putFaces(mesh, everything(visible(mesh.faces.length, hiddenF(mesh)), mesh.selF ?? [], p.action)), { ...select, key: 'A' });
  op('paint.vert_select_all', 'All Vertices', '모든 꼭짓점', 'select-all', byVert, [ACTION], (ctx, p, mesh) => putVerts(mesh, everything(visible(mesh.verts.length, hiddenV(mesh)), mesh.selV ?? [], p.action)), { ...select, key: 'A' });
  const STEP = bool('face_step', 'Face Step', '모서리로도 번지기', true);
  // Faces next to each other share a vertex; without the step, an edge.
  const faceEdge = (mesh, grow, step) => {
    const now = new Set(mesh.selF ?? []);
    const out = new Set(now);
    if (step) {
      const gone = hiddenF(mesh);
      const touched = new Set();
      mesh.faces.forEach((face, f) => { if (now.has(f) === grow && !gone.has(f)) face.forEach((v) => touched.add(v)); });
      mesh.faces.forEach((face, f) => { if (now.has(f) !== grow && face.some((v) => touched.has(v))) { if (grow) out.add(f); else out.delete(f); } });
    } else for (const e of edgeMap(mesh).values()) { const on = e.faces.filter((f) => now.has(f)); if (on.length && on.length < e.faces.length) for (const f of e.faces) { if (grow) out.add(f); else out.delete(f); } }
    return out;
  };
  const vertEdge = (mesh, grow, step) => {
    const now = new Set(mesh.selV ?? []);
    const out = new Set(now);
    const edges = edgeMap(mesh);
    const away = hiddenEdges(mesh, edges);
    for (const [key, e] of edges) { if (away.has(key) || now.has(e.a) === now.has(e.b)) continue; if (grow) { out.add(e.a); out.add(e.b); } else { out.delete(e.a); out.delete(e.b); } }
    if (step) { const gone = hiddenF(mesh); mesh.faces.forEach((face, f) => { if (gone.has(f) || !face.some((v) => now.has(v) === grow)) return; for (const v of face) if (grow) out.add(v); else out.delete(v); }); }
    return out;
  };
  for (const [name, en, ko, grow, key] of [['more', 'Select More', '더 선택', true, 'Ctrl+Num+'], ['less', 'Select Less', '덜 선택', false, 'Ctrl+Num-']]) {
    op(`paint.face_select_${name}`, en, ko, `select-${name}`, byFace, [STEP], (ctx, p, mesh) => putFaces(mesh, faceEdge(mesh, grow, p.face_step)), { ...select, key });
    op(`paint.vert_select_${name}`, en, ko, `select-${name}`, byVert, [STEP], (ctx, p, mesh) => putVerts(mesh, vertEdge(mesh, grow, p.face_step)), { ...select, key });
  }
  op('paint.face_select_linked', 'Select Linked', '연결된 것 선택', 'select-linked', byFace, [], (ctx, p, mesh) => putFaces(mesh, faceParts(mesh, mesh.selF ?? [])), { ...select, key: 'Ctrl+L' });
  op('paint.vert_select_linked', 'Select Linked Vertices', '연결된 꼭짓점 선택', 'select-linked', byVert, [], (ctx, p, mesh) => putVerts(mesh, vertParts(mesh, mesh.selV ?? [])), { ...select, key: 'Ctrl+L' });
  const pickAt = (ctx, p, mesh, obj) => {
    if (p.face !== null || p.vertex !== null) return { face: p.face, vertex: p.vertex };
    const live = new LiveMesh(mesh);
    const hit = surfaceUnder(live, viewFor(ctx, obj), p.location);
    if (!hit) fail(ctx, 'MISS');
    return { face: live.face[hit.triangle], vertex: hit.vertex, point: hit.point };
  };
  const PLACE = [hidden('location', [0, 0]), hidden('face', null), hidden('vertex', null)];
  const change = (now, part, off) => { const out = new Set(now ?? []); for (const i of part) if (off) out.delete(i); else out.add(i); return out; };
  op('paint.face_select_linked_pick', 'Select Linked Pick', '가리킨 것과 연결된 면 선택', 'select-linked', byFace, [bool('deselect', 'Deselect', '선택 빼기'), ...PLACE], (ctx, p, mesh, obj) => putFaces(mesh, change(mesh.selF, faceParts(mesh, [pickAt(ctx, p, mesh, obj).face]), p.deselect)), { ...select, picks: true, key: 'L' });
  op('paint.vert_select_linked_pick', 'Select Linked Vertices Pick', '가리킨 것과 연결된 꼭짓점 선택', 'select-linked', byVert, [bool('select', 'Select', '선택', true), ...PLACE], (ctx, p, mesh, obj) => putVerts(mesh, change(mesh.selV, vertParts(mesh, [pickAt(ctx, p, mesh, obj).vertex]), !p.select)), { ...select, picks: true, key: 'L' });
  op('paint.face_select_loop', 'Select Loop', '면 고리 선택', 'select-row', byFace, [bool('select', 'Select', '선택', true), bool('extend', 'Extend', '더하기'), ...PLACE, hidden('side', null)], (ctx, p, mesh, obj) => {
    const at = pickAt(ctx, p, mesh, obj);
    const loop = mesh.faces[at.face];
    let { side } = p;
    if (side === null) {
      // The side of the face nearest the pointer: the loop runs across it.
      const far = (k) => { const [a, b] = [mesh.verts[loop[k]], mesh.verts[loop[(k + 1) % loop.length]]]; const d = b.map((x, i) => x - a[i]); const q = (at.point ?? a).map((x, i) => x - a[i]); const t = clamp01((q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / Math.max(1e-20, d[0] ** 2 + d[1] ** 2 + d[2] ** 2)); return Math.hypot(...q.map((x, i) => x - d[i] * t)); };
      side = loop.map((_, k) => k).reduce((a, b) => (far(b) < far(a) ? b : a));
    }
    putFaces(mesh, change(p.extend || !p.select ? mesh.selF : [], faceLoop(mesh, at.face, side), !p.select));
  }, { ...select, picks: 'LOOP' });
  op('paint.vert_select_ungrouped', 'Select Ungrouped', '그룹 없는 꼭짓점 선택', 'select-all', (ctx) => byVert(ctx) && activeObject(ctx.doc).data.vgroups?.length > 0, [bool('extend', 'Extend', '더하기')], (ctx, p, mesh) => {
    const free = mesh.verts.flatMap((_, v) => (mesh.vgroups.some((g) => g.w[v] !== undefined) ? [] : [v]));
    putVerts(mesh, p.extend ? [...(mesh.selV ?? []), ...free] : free);
  }, select);
  const OTHERS = bool('unselected', 'Unselected', '선택 안 된 것');
  op('paint.face_select_hide', 'Hide Faces', '면 숨기기', 'hide', byFace, [OTHERS], (ctx, p, mesh) => {
    const now = new Set(mesh.selF ?? []);
    const faces = mesh.faces.flatMap((_, f) => (now.has(f) !== p.unselected ? [f] : []));
    if (!faces.length) return 'CANCELLED';
    hideElements(mesh, { faces });
    return undefined;
  }, { key: 'H' });
  op('paint.vert_select_hide', 'Hide Vertices', '꼭짓점 숨기기', 'hide', byVert, [OTHERS], (ctx, p, mesh) => {
    const now = new Set(mesh.selV ?? []);
    const verts = mesh.verts.flatMap((_, v) => (now.has(v) !== p.unselected ? [v] : []));
    if (!verts.length) return 'CANCELLED';
    hideElements(mesh, { verts });
    return undefined;
  }, { key: 'H' });
  op('paint.face_vert_reveal', 'Reveal Faces/Vertices', '숨긴 것 보이기', 'show', (ctx) => byFace(ctx) || byVert(ctx), [bool('select', 'Select', '선택', true)], (ctx, p, mesh) => {
    const faces = byFace(ctx);
    const had = new Set(faces ? mesh.selF ?? [] : mesh.selV ?? []);
    const was = revealElements(mesh);
    if (!was.verts.length && !was.faces.length) return 'CANCELLED';
    if (p.select) for (const i of faces ? was.faces : was.verts) had.add(i);
    if (faces) putFaces(mesh, had); else putVerts(mesh, had);
    return undefined;
  }, { key: 'Alt+H' });
}
