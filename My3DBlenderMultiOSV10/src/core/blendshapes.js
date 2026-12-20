// The shapes of a .blend file that are not meshes: curves, texts, NURBS surfaces, metaballs, lattices, hair curves, point clouds and volumes.
// Each reader gives the data of the object type this program has for it.
import { Quaternion } from 'three';
import { follow, listOf, record } from './blendfile.js';
import { followed } from './blendnodes.js';
import { packedBytes } from './blendmaterials.js';
import { createMesh } from './mesh.js';
import { parseFont, registerFont } from './ttf.js';

/** A row of structs a pointer leads to. */
export function rowOf(file, pointer, count) {
  const block = follow(file, pointer);
  if (!block) return [];
  const struct = file.structs[block.index];
  const room = Math.floor(block.size / struct.size);
  return Array.from({ length: Math.min(count, room) }, (_, i) => record(file, struct, block.data + i * struct.size));
}
export const textOf = (file, pointer) => { const b = follow(file, pointer); return b ? file.text(b) : ''; };
const clean = (x) => Number(x.toPrecision(7));
const some = (list, x) => list.some((v) => Math.abs(v - x) > 1e-6);

// ─────────────── named columns of curves and point clouds

const VIEWS = { f: ['getFloat32', 4], i: ['getInt32', 4], s: ['getInt16', 2], c: ['getInt8', 1], u: ['getUint8', 1] };
/** How a column's values are laid out, by the number its kind has in custom data layers and in the attribute storage after them. */
const CUSTOM = { 10: 'f1', 11: 'i1', 17: 'u4', 21: 's2', 45: 'c1', 46: 'i2', 47: 'f4', 48: 'f3', 49: 'f2', 50: 'u1', 52: 'f4' };
const STORED = { 0: 'u1', 1: 'c1', 2: 's2', 3: 'i1', 4: 'i2', 5: 'f1', 6: 'f2', 7: 'f3', 9: 'u4', 10: 'f4', 11: 'f4' };
function column(file, block, kind, count, single = false) {
  if (!block || !kind) return null;
  const [get, size] = VIEWS[kind[0]];
  const width = Number(kind[1]);
  const at = (i, k) => file.view[get](block.data + ((single ? 0 : i) * width + k) * size, file.little);
  if (!single && block.size < count * width * size) return null;
  return Array.from({ length: count }, (_, i) => (width === 1 ? at(i, 0) : Array.from({ length: width }, (__, k) => at(i, k))));
}
/** Every named column of `count` rows: from custom data layers, from attribute storage (one `domain` of it), or both. */
export function columnsOf(file, data, storage, domain, count) {
  const out = new Map();
  const layers = data && follow(file, data.get('layers'));
  const struct = file.structByName.get('CustomDataLayer');
  for (let i = 0; layers && struct && i < (data.get('totlayer') ?? 0); i++) {
    const layer = record(file, struct, layers.data + i * struct.size);
    const values = column(file, follow(file, layer.get('data')), CUSTOM[layer.get('type')], count);
    if (values) { out.set(layer.get('name'), values); (out.types ??= {})[layer.get('name')] = layer.get('type'); }
  }
  for (const a of storage ? rowOf(file, storage.get('dna_attributes'), storage.get('dna_attributes_num') ?? 0) : []) {
    if (a.get('domain') !== domain) continue;
    const holder = followed(file, a.get('data'));
    const values = holder && column(file, follow(file, holder.get('data')), STORED[a.get('data_type')], count, a.get('storage_type') === 1);
    if (values) { out.set(textOf(file, a.get('name')), values); (out.types ??= {})[textOf(file, a.get('name'))] = `s${a.get('data_type')}`; }
  }
  return out;
}
/** Whole numbers at a pointer. */
export const intsAt = (file, pointer, count) => column(file, follow(file, pointer), 'i1', count) ?? [];

/** Per-point weights as { group: [] } for the groups in a list of names. */
export function weightsOf(file, pointer, count, names) {
  const out = {};
  rowOf(file, pointer, count).forEach((dv, i) => { for (const w of rowOf(file, dv.get('dw'), dv.get('totweight') ?? 0)) { const name = names[w.get('def_nr')]; if (name) (out[name] ??= new Array(count).fill(0))[i] = w.get('weight'); } });
  return out;
}
export const groupNames = (file, list) => listOf(file, list).map((g) => g.get('name'));

// ─────────────── curves

const SPLINE_KIND = { 0: 'POLY', 1: 'BEZIER', 4: 'NURBS' };
const POINT_BLEND = ['LINEAR', 'CARDINAL', 'BSPLINE', 'EASE'];

function splineOf(file, nurb, resolution) {
  const kind = SPLINE_KIND[nurb.get('type') & 7];
  const count = nurb.get('pntsu') ?? 0;
  const flag = nurb.get('flagu') ?? 0;
  const bezier = kind === 'BEZIER';
  const rows = rowOf(file, nurb.get(bezier ? 'bezt' : 'bp'), count);
  if (!kind || rows.length < count || !count) return null;
  const spline = { kind, cyclic: Boolean(flag & 1), points: [] };
  if (bezier) {
    const vecs = rows.map((r) => r.get('vec').map(clean));
    spline.points = vecs.map((v) => v.slice(3, 6));
    spline.handles = vecs.map((v) => [v.slice(0, 3), v.slice(6, 9)]);
    spline.handleTypes = rows.map((r) => [r.get('h1'), r.get('h2')].map((h) => ['FREE', 'AUTO', 'VECTOR', 'ALIGNED', 'AUTO', 'ALIGNED'][h ?? 0] ?? 'FREE'));
  } else {
    spline.points = rows.map((r) => { const v = r.get('vec').map(clean); return kind === 'NURBS' ? v : v.slice(0, 3); });
    if (kind === 'NURBS') Object.assign(spline, { order: nurb.get('orderu') ?? 4, endpoint: Boolean(flag & 2), bezierKnots: Boolean(flag & 4) });
  }
  // What most splines have the plain value of is left out: radius 1, no tilt, the curve's own resolution.
  const [radius, tilt] = [rows.map((r) => clean(r.get('radius') ?? 1)), rows.map((r) => clean(r.get('alfa') ?? 0))];
  if (some(radius, 1)) { spline.radius = radius; const how = POINT_BLEND[nurb.get('radius_interp') ?? 0]; if (how && how !== 'LINEAR') spline.radiusMode = how; }
  if (some(tilt, 0)) { spline.tilt = tilt; const how = POINT_BLEND[nurb.get('tilt_interp') ?? 0]; if (how && how !== 'LINEAR') spline.tiltMode = how; }
  if (nurb.get('resolu') && nurb.get('resolu') !== resolution) spline.resolution = nurb.get('resolu');
  if ((nurb.get('flag') ?? 1) & 1) spline.smooth = true;
  if (nurb.get('mat_nr')) spline.material = nurb.get('mat_nr');
  return spline;
}

/** Surface patches: spline rows with a second direction. */
function patchOf(file, nurb) {
  const [nu, nv] = [nurb.get('pntsu') ?? 0, nurb.get('pntsv') ?? 0];
  const rows = rowOf(file, nurb.get('bp'), nu * nv);
  if (rows.length < nu * nv || nu < 2 || nv < 2) return null;
  const side = (flag) => ({ cyclic: Boolean(flag & 1), endpoint: Boolean(flag & 2), bezier: Boolean(flag & 4) });
  const [u, v] = [side(nurb.get('flagu') ?? 0), side(nurb.get('flagv') ?? 0)];
  // Its two directions change places, as that is how the outside looks out here.
  const points = Array.from({ length: nu * nv }, (_, k) => rows[Math.floor(k / nv) + (k % nv) * nu].get('vec').map(clean));
  return {
    pointsU: nv, pointsV: nu, points, orderU: nurb.get('orderv') ?? 4, orderV: nurb.get('orderu') ?? 4, cyclicU: v.cyclic, cyclicV: u.cyclic,
    resolutionU: nurb.get('resolv') ?? 4, resolutionV: nurb.get('resolu') ?? 4, endpointU: v.endpoint, endpointV: u.endpoint, bezierU: v.bezier, bezierV: u.bezier,
  };
}

const CU = { SOLID: 1, FRONT: 2, BACK: 4, FILL_CAPS: 1 << 14, MAP_TAPER: 1 << 15 };
const TWIST = { 0: 'Z_UP', 3: 'MINIMUM', 4: 'TANGENT' };

/** What a curve's surface is made of, for curves and texts alike. */
const HANDLE = { 0: 'FREE', 1: 'AUTO', 2: 'VECTOR', 3: 'ALIGN' };
/** A bevel's corner drawn by hand, for curves and bevel modifiers. */
export function readProfile(file, pointer) {
  const block = pointer ? follow(file, pointer) : null;
  if (!block) return null;
  const rec = record(file, file.structs[block.index], block.data);
  const points = rowOf(file, rec.get('path'), rec.get('path_len') ?? 0).map((p) => {
    const [h1, h2] = [HANDLE[p.get('h1') ?? 1] ?? 'AUTO', HANDLE[p.get('h2') ?? 1] ?? 'AUTO'];
    const out = { x: clean(p.get('x') ?? 0), y: clean(p.get('y') ?? 0), h1, h2 };
    if (h1 === 'FREE' || h1 === 'ALIGN') out.left = [...(p.get('h1_loc') ?? [out.x, out.y])].map(clean);
    if (h2 === 'FREE' || h2 === 'ALIGN') out.right = [...(p.get('h2_loc') ?? [out.x, out.y])].map(clean);
    return out;
  });
  const flag = rec.get('flag') ?? 0;
  return points.length > 1 ? { points, straight: Boolean(flag & PROFILE_FLAG.STRAIGHT), even: Boolean(flag & PROFILE_FLAG.EVEN) } : null;
}
const PROFILE_FLAG = { STRAIGHT: 4, EVEN: 8 };

function sweepOf(file, cu) {
  const flag = cu.get('flag') ?? 0;
  const out = {};
  out.dimensions = flag & CU.SOLID ? '3D' : '2D';
  out.fillMode = flag & CU.FRONT ? (flag & CU.BACK ? 'HALF' : 'FRONT') : flag & CU.BACK ? 'BACK' : 'FULL';
  out.extrude = clean(cu.get('ext1') ?? 0);
  out.bevelDepth = clean(cu.get('bevel_radius') ?? cu.get('ext2') ?? 0);
  out.bevelResolution = cu.get('bevresol') ?? 0;
  out.offset = clean((cu.get('width') ?? 1) - 1);
  if (cu.get('bevel_mode') === 2) { out.bevelMode = 'PROFILE'; out.bevelProfile = readProfile(file, cu.get('bevel_profile')); }
  return out;
}

/** A curve object's data. `link` gives the object another one is here. */
export function readCurve(file, cu, { link, say }) {
  const resolution = cu.get('resolu') ?? 12;
  const splines = listOf(file, cu.sub('nurb')).map((n) => splineOf(file, n, resolution)).filter(Boolean);
  const sweep = sweepOf(file, cu);
  const flag = cu.get('flag') ?? 0;
  const data = { splines, resolution, bevelDepth: sweep.bevelDepth, dimensions: sweep.dimensions, fillMode: sweep.fillMode, extrude: sweep.extrude, bevelResolution: sweep.bevelResolution, offset: sweep.offset, smooth: splines.some((s) => s.smooth) };
  if (sweep.bevelMode) Object.assign(data, { bevelMode: sweep.bevelMode, bevelProfile: sweep.bevelProfile });
  for (const s of splines) if (!data.smooth || s.smooth) delete s.smooth;
  if (sweep.dimensions === '3D') { data.twist = TWIST[cu.get('twist_mode') ?? 3] ?? 'MINIMUM'; if ((cu.get('twist_smooth') ?? 0) > 0) data.twistSmooth = clean(cu.get('twist_smooth')); }
  if (flag & 128) data.pathStretch = true;
  if (!(flag & 64)) data.pathBounds = true;
  if (!(flag & 4096)) data.pathRadius = false;
  if (flag & CU.FILL_CAPS) data.fillCaps = true;
  if (cu.get('bevobj') && (cu.get('bevel_mode') ?? 1) === 1) data.bevelObject = link(cu.get('bevobj'));
  if (cu.get('taperobj')) { data.taperObject = link(cu.get('taperobj')); data.taperRadius = ['OVERRIDE', 'MULTIPLY', 'ADD'][cu.get('taper_radius_mode') ?? 0] ?? 'OVERRIDE'; if (flag & CU.MAP_TAPER) data.taperRange = 'PART'; }
  const [start, end] = [cu.get('bevfac1') ?? 0, cu.get('bevfac2') ?? 1];
  if (start > 0 || end < 1) Object.assign(data, { bevelStart: clean(start), bevelEnd: clean(end), bevelStartBy: ['RESOLUTION', 'SEGMENTS', 'SPLINE'][cu.get('bevfac1_mapping') ?? 0], bevelEndBy: ['RESOLUTION', 'SEGMENTS', 'SPLINE'][cu.get('bevfac2_mapping') ?? 0] });
  return data;
}

/** A NURBS surface object: its patches, each a surface of its own here, and the splines among them that are only lines, as a curve's data or null. */
export function readSurface(file, cu) {
  const patches = [];
  const splines = [];
  for (const n of listOf(file, cu.sub('nurb'))) {
    const patch = patchOf(file, n);
    const line = patch ? null : splineOf(file, n, cu.get('resolu') ?? 12);
    if (patch) patches.push(patch);
    else if (line) { delete line.smooth; splines.push(line); }
  }
  return { patches, lines: splines.length ? { splines, resolution: cu.get('resolu') ?? 12, bevelDepth: 0 } : null };
}

// ─────────────── text

const fonts = new Map();
/** The family a font in the file is known by here, or null when it is the built-in one or an outside file. */
function fontOf(file, pointer, say) {
  const font = followed(file, pointer);
  if (!font) return null;
  const path = font.get('name') ?? '';
  if (path === '<builtin>') return null;
  const label = (font.sub('id')?.get('name') ?? 'VF').slice(2);
  const bytes = packedBytes(file, font.get('packedfile'));
  if (!bytes) { say(`its font ${label} is an outside file; the built-in one is used`); return null; }
  const family = `${label} (file)`;
  if (fonts.get(family) === bytes.length) return family;
  try { registerFont(family, parseFont(Uint8Array.from(bytes))); } catch { say(`its font ${label} is of a kind that is not read here`); return null; }
  fonts.set(family, bytes.length);
  return family;
}

export function readText(file, cu, { link, say }) {
  const str = follow(file, cu.get('str'));
  const raw = str ? file.bytes.subarray(str.data, str.data + Math.min(str.size, cu.get('len') || str.size)) : new Uint8Array();
  const end = raw.indexOf(0);
  const sweep = sweepOf(file, cu);
  const box = rowOf(file, cu.get('tb'), Math.max(1, cu.get('totbox') ?? 1));
  const data = {
    body: new TextDecoder().decode(end >= 0 ? raw.subarray(0, end) : raw), size: clean(cu.get('fsize') ?? 1), extrude: sweep.extrude, align: ['LEFT', 'CENTER', 'RIGHT', 'JUSTIFY', 'FLUSH'][cu.get('spacemode') ?? 0] ?? 'LEFT',
    alignY: ['TOP_BASELINE', 'TOP', 'CENTER', 'BOTTOM_BASELINE', 'BOTTOM'][cu.get('align_y') ?? 0] ?? 'TOP_BASELINE', font: fontOf(file, cu.get('vfont'), say),
    // Spacing is a factor there and an addition here: the font's own steps decide how much.
    characterSpacing: clean(cu.get('spacing') ?? 1), wordSpacing: clean(cu.get('wordspace') ?? 1), lineHeight: clean(cu.get('linedist') ?? 1), shear: clean(cu.get('shear') ?? 0), offset: [clean(cu.get('xof') ?? 0), clean(cu.get('yof') ?? 0)],
    bevelDepth: sweep.bevelDepth, bevelResolution: sweep.bevelResolution, outline: sweep.offset, fillMode: sweep.fillMode, resolution: cu.get('resolu') ?? 12, metrics: 'BOX',
  };
  if (sweep.bevelMode) Object.assign(data, { bevelMode: sweep.bevelMode, bevelProfile: sweep.bevelProfile });
  const boxes = box.map((b) => ({ x: clean(b.get('x') ?? 0), y: clean(b.get('y') ?? 0), width: clean(b.get('w') ?? 0), height: clean(b.get('h') ?? 0) }));
  if (boxes.length > 1) { data.boxes = boxes; data.activeBox = Math.max(0, (cu.get('actbox') ?? 1) - 1); } else if (boxes[0] && (boxes[0].width || boxes[0].height || boxes[0].x || boxes[0].y)) data.box = boxes[0];
  const overflow = ['NONE', 'SCALE', 'TRUNCATE'][cu.get('overflow') ?? 0];
  if (overflow && overflow !== 'NONE') data.overflow = overflow;
  for (const [key, field] of [['fontBold', 'vfontb'], ['fontItalic', 'vfonti'], ['fontBoldItalic', 'vfontbi']]) if (cu.get(field) && cu.get(field) !== cu.get('vfont')) { const own = fontOf(file, cu.get(field), say); if (own) data[key] = own; }
  if (cu.get('textoncurve')) { data.onCurve = link(cu.get('textoncurve')); }
  const total = Array.from(data.body).length;
  const chars = rowOf(file, cu.get('strinfo'), total).map((c) => {
    const [flag, kern, mat] = [c.get('flag') ?? 0, c.get('kern') ?? 0, c.get('mat_nr') ?? 0];
    return { ...(flag & 1 ? { b: true } : {}), ...(flag & 2 ? { i: true } : {}), ...(flag & 4 ? { u: true } : {}), ...(flag & 16 ? { s: true } : {}), ...(kern ? { kern: clean(kern) } : {}), ...(mat > 0 ? { mat } : {}) };
  });
  if (chars.some((c) => Object.keys(c).length)) data.chars = chars;
  if (chars.some((c) => c.s)) data.smallCapsScale = clean(cu.get('smallcaps_scale') ?? 0.75);
  if (chars.some((c) => c.u)) { data.underlinePosition = clean(cu.get('ulpos') ?? 0); data.underlineHeight = clean(cu.get('ulheight') ?? 0.05); }
  return data;
}

// ─────────────── metaballs, lattices

const META_KIND = { 0: 'BALL', 4: 'CAPSULE', 5: 'PLANE', 6: 'ELLIPSOID', 7: 'CUBE' };
export function readMeta(file, mb) {
  const elements = listOf(file, mb.sub('elems')).map((e) => {
    const out = { ...((e.get('flag') ?? 0) & 8 ? { hide: true } : {}), co: [e.get('x'), e.get('y'), e.get('z')].map(clean), radius: clean(e.get('rad') ?? 2), stiffness: clean(e.get('s') ?? 2) };
    const kind = META_KIND[e.get('type') ?? 0] ?? 'BALL';
    if (kind !== 'BALL') { out.kind = kind; out.size = [e.get('expx') ?? 1, e.get('expy') ?? 1, e.get('expz') ?? 1].map(clean); }
    const q = e.get('quat');
    if (q && (some([q[0]], 1) || some(q.slice(1), 0))) { const r = new Quaternion(q[1], q[2], q[3], q[0]).normalize(); out.rotation = [r.x, r.y, r.z, r.w].map(clean); }
    if ((e.get('flag') ?? 0) & 2) out.negative = true;
    return out;
  });
  return { elements, threshold: clean(mb.get('thresh') ?? 0.6), resolution: clean(mb.get('wiresize') ?? 0.4) };
}

const KEY_KIND = ['KEY_LINEAR', 'KEY_CARDINAL', 'KEY_BSPLINE', 'KEY_CATMULL_ROM'];
export function readLattice(file, lt, say) {
  const res = [lt.get('pntsu'), lt.get('pntsv'), lt.get('pntsw')].map((x) => Math.max(1, x ?? 2));
  const count = res[0] * res[1] * res[2];
  const points = rowOf(file, lt.get('def'), count).map((p) => p.get('vec').slice(0, 3).map(clean));
  const [from, step] = [[lt.get('fu'), lt.get('fv'), lt.get('fw')], [lt.get('du'), lt.get('dv'), lt.get('dw')]];
  const rest = [];
  for (let w = 0; w < res[2]; w++) for (let v = 0; v < res[1]; v++) for (let u = 0; u < res[0]; u++) rest.push([from[0] + u * step[0], from[1] + v * step[1], from[2] + w * step[2]].map(clean));
  const kinds = [lt.get('typeu'), lt.get('typev'), lt.get('typew')].map((k) => KEY_KIND[k] ?? 'KEY_BSPLINE');
  return { res, rest, points: points.length === count ? points : rest.map((p) => [...p]), kinds, ...((lt.get('flag') ?? 0) & 2 ? { outside: true } : {}) };
}

// ─────────────── hair curves, points, volumes

/** A CurvesGeometry as a curve object's splines. Catmull-Rom hair becomes Bézier points with the same path. */
export function readCurvesGeometry(file, geometry) {
  const [points, curves] = [geometry.get('point_size') ?? geometry.get('point_num') ?? 0, geometry.get('curve_size') ?? geometry.get('curve_num') ?? 0];
  const starts = intsAt(file, geometry.get('curve_offsets'), curves + 1);
  const storage = geometry.sub('attribute_storage');
  return { starts, points: columnsOf(file, geometry.sub('point_data'), storage, 0, points), curves: columnsOf(file, geometry.sub('curve_data'), storage, 4, curves), pointData: geometry.sub('point_data'), count: points };
}

export function readHairCurves(file, data) {
  const g = readCurvesGeometry(file, data.sub('geometry'));
  const at = g.points.get('position') ?? [];
  const radius = g.points.get('radius');
  const kinds = g.curves.get('curve_type');
  const cyclic = g.curves.get('cyclic');
  const splines = [];
  let widest = 0;
  for (const r of radius ?? []) widest = Math.max(widest, r);
  for (let c = 0; c + 1 < g.starts.length; c++) {
    const [a, b] = [g.starts[c], g.starts[c + 1]];
    const points = at.slice(a, b).map((p) => p.map(clean));
    if (!points.length) continue;
    const n = points.length;
    const round = Boolean(cyclic?.[c]);
    const kind = kinds?.[c] ?? 0;
    const s = { kind: kind === 1 ? 'POLY' : kind === 3 ? 'NURBS' : 'BEZIER', cyclic: round, points };
    if (kind === 0) {
      const p = (i) => points[round ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
      s.handles = points.map((q, i) => { const d = [0, 1, 2].map((k) => (p(i + 1)[k] - p(i - 1)[k]) / 6); return [q.map((x, k) => x - d[k]), q.map((x, k) => x + d[k])]; });
      if (n === 1) delete s.handles;
    } else if (kind === 2) {
      const [l, r] = [g.points.get('handle_left'), g.points.get('handle_right')];
      if (l && r) s.handles = points.map((_, i) => [l[a + i].map(clean), r[a + i].map(clean)]);
    } else if (kind === 3) {
      const mode = g.curves.get('knots_mode')?.[c] ?? 0;
      Object.assign(s, { order: g.curves.get('nurbs_order')?.[c] ?? 4, endpoint: mode === 1 || mode === 3, bezierKnots: mode === 2 || mode === 3 });
      const w = g.points.get('nurbs_weight');
      s.points = points.map((q, i) => [...q, w?.[a + i] ?? 1]);
    }
    const steps = g.curves.get('resolution')?.[c];
    if (steps) s.resolution = steps;
    if (radius && widest > 0) s.radius = points.map((_, i) => clean(radius[a + i] / widest));
    const tilt = g.points.get('tilt');
    if (tilt && some(tilt.slice(a, b), 0)) s.tilt = tilt.slice(a, b).map(clean);
    splines.push(s);
  }
  // Hair is drawn with a thickness of its own: four sides are enough for it.
  return { splines, resolution: 4, dimensions: '3D', fillMode: 'FULL', extrude: 0, bevelDepth: clean(radius ? widest : 0.005), bevelResolution: 0, offset: 0, smooth: true };
}

export function readPointCloud(file, data) {
  const count = data.get('totpoint') ?? 0;
  const columns = columnsOf(file, data.sub('pdata'), data.sub('attribute_storage'), 0, count);
  return createMesh((columns.get('position') ?? []).map((p) => p.map(clean)), []);
}
