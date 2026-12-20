// Geometry of USD prims as this program's data: the plain shapes (cube, sphere, cylinder, cone, capsule, plane) cut as USD's own viewers cut them,
// meshes with every primvar as an attribute or UV map, creases and corners, normals; basis curves as hair curves, NURBS curves as curves, points as
// point clouds. `get(name, time)` reads an attribute of the prim, `meta(name)` what else the attribute says (interpolation, typeName, elementSize).
import { createMesh, edgeKey } from './mesh.js';

const RADIAL = 10;
const flat = (v) => (Array.isArray(v) ? v.flat(Infinity) : v);
/** A point given across, around and along an axis, put where that axis says. */
const onAxis = (axis, u, v, w) => (axis === 'X' ? [w, u, v] : axis === 'Y' ? [v, w, u] : [u, v, w]);
const ring = (axis, r, w) => Array.from({ length: RADIAL }, (_, i) => { const a = (2 * Math.PI * i) / RADIAL; return onAxis(axis, r * Math.cos(a), r * Math.sin(a), w); });
const SIZES = { Cube: ['size'], Sphere: ['radius'], Cylinder: ['radius', 'height'], Cone: ['radius', 'height'], Capsule: ['radius', 'height'], Plane: ['width', 'length'] };
export const SHAPES = new Set(Object.keys(SIZES));
/** The attributes whose samples move a shape. */
export const shapeSizes = (type) => SIZES[type] ?? [];

/** A shape's points and faces at a time. */
export function shapeMesh(type, get, time = null) {
  const axis = get('axis') ?? 'Z';
  const n = (name, def) => { const v = get(name, time); return typeof v === 'number' ? v : def; };
  const verts = [];
  const faces = [];
  const add = (list) => { const at = verts.length; verts.push(...list); return at; };
  // Side bands between rings of RADIAL points, and fans from a point to a ring.
  const band = (a, b, flip = false) => { for (let i = 0; i < RADIAL; i++) { const j = (i + 1) % RADIAL; faces.push(flip ? [a + i, a + j, b + j, b + i] : [a + i, b + i, b + j, a + j]); } };
  const fan = (pole, r, up) => { for (let i = 0; i < RADIAL; i++) { const j = (i + 1) % RADIAL; faces.push(up ? [r + i, r + j, pole] : [r + j, r + i, pole]); } };
  if (type === 'Cube') {
    const s = n('size', 2) / 2;
    for (const z of [-s, s]) for (const [x, y] of [[-s, -s], [s, -s], [s, s], [-s, s]]) verts.push([x, y, z]);
    faces.push([0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]);
    return { verts, faces, smooth: false };
  }
  if (type === 'Plane') {
    const [w, l] = [n('width', 2) / 2, n('length', 2) / 2];
    for (const [u, v] of [[-w, -l], [w, -l], [w, l], [-w, l]]) verts.push(onAxis(axis, u, v, 0));
    faces.push([0, 1, 2, 3]);
    return { verts, faces, smooth: true };
  }
  if (type === 'Sphere') {
    const r = n('radius', 1);
    const south = add([onAxis(axis, 0, 0, -r)]);
    const rings = [];
    for (let k = 1; k < RADIAL; k++) { const a = -Math.PI / 2 + (Math.PI * k) / RADIAL; rings.push(add(ring(axis, r * Math.cos(a), r * Math.sin(a)))); }
    const north = add([onAxis(axis, 0, 0, r)]);
    fan(south, rings[0], false);
    for (let k = 0; k + 1 < rings.length; k++) band(rings[k], rings[k + 1]);
    fan(north, rings.at(-1), true);
    return { verts, faces, smooth: true };
  }
  if (type === 'Capsule') {
    const [r, h] = [n('radius', 0.5), n('height', 1) / 2];
    const caps = 4;
    const south = add([onAxis(axis, 0, 0, -h - r)]);
    const rings = [];
    for (let k = 1; k <= caps; k++) { const a = (Math.PI / 2) * (k / caps); rings.push(add(ring(axis, r * Math.sin(a), -h - r * Math.cos(a)))); }
    for (let k = caps; k >= 1; k--) { const a = (Math.PI / 2) * (k / caps); rings.push(add(ring(axis, r * Math.sin(a), h + r * Math.cos(a)))); }
    const north = add([onAxis(axis, 0, 0, h + r)]);
    fan(south, rings[0], false);
    for (let k = 0; k + 1 < rings.length; k++) band(rings[k], rings[k + 1]);
    fan(north, rings.at(-1), true);
    return { verts, faces, smooth: true };
  }
  // Cylinder and cone: a side, and closed ends whose rims are points of their own.
  const [r, h] = [n('radius', 1), n('height', 2) / 2];
  const bottom = add(ring(axis, r, -h));
  const top = add(ring(axis, type === 'Cone' ? 0 : r, h));
  band(bottom, top);
  const rimLow = add(ring(axis, r, -h));
  fan(add([onAxis(axis, 0, 0, -h)]), rimLow, false);
  if (type === 'Cylinder') { const rimHigh = add(ring(axis, r, h)); fan(add([onAxis(axis, 0, 0, h)]), rimHigh, true); }
  return { verts, faces, smooth: true };
}

// ─────────────── primvars

const TYPES = [
  [/^(float|double|half)$/, 'FLOAT', 1], [/^(int|uint|int64|uint64|uchar)$/, 'INT', 1], [/^bool$/, 'BOOLEAN', 1],
  [/^(float2|double2|half2|texCoord2[fdh])$/, 'FLOAT2', 2], [/^(float3|double3|half3|vector3[fdh]|normal3[fdh]|point3[fdh]|texCoord3[fdh])$/, 'FLOAT_VECTOR', 3],
  [/^color3[fdh]$/, 'FLOAT_COLOR', 3], [/^color4[fdh]$/, 'FLOAT_COLOR', 4], [/^quat[fdh]$/, 'QUATERNION', 4], [/^int2$/, 'INT32_2D', 2],
];
/** What a primvar's type is here: [type, width] or null; `uv`: texture coordinates. */
export function primvarType(typeName) {
  const base = String(typeName ?? '').replace(/\[\]$/, '');
  const found = TYPES.find(([re]) => re.test(base));
  return found ? { type: found[1], width: found[2], array: String(typeName).endsWith('[]') } : null;
}
const COLOURS = new Set(['FLOAT_COLOR']);
/** A value as this type holds it: numbers, or lists of numbers; colours get their alpha. */
const shape = (type, v) => {
  const x = Array.isArray(v) ? v.flat(Infinity).map(Number) : Number(v);
  if (type === 'BOOLEAN') return Boolean(Array.isArray(x) ? x[0] : x);
  if (type === 'FLOAT_COLOR') return x.length === 3 ? [...x, 1] : x;
  return x;
};

/**
 * Every primvar of a prim, spread over the elements it says: [{ name, type, domain: POINT|FACE|CORNER|CURVE, values, uv }]. `sizes`: { points, faces, corners,
 * curves }, `cornerPoint(k)` the point of corner k, `cornerFace(k)` its face, `pointCurve(i)` a point's curve. Constants become one value on every point;
 * strings and non-lists are left alone, as the reference leaves them.
 */
export function readPrimvars(prim, time, { sizes, cornerPoint, cornerFace, pointCurve, skip = () => false }) {
  const out = [];
  for (const [full, attr] of prim.attrs) {
    if (!full.startsWith('primvars:') || full.endsWith(':indices') || skip(full)) continue;
    const kind = primvarType(attr.typeName);
    if (!kind?.array) continue;
    const name = full.slice(9);
    let raw = attrValue(attr, time);
    if (!Array.isArray(raw) || !raw.length) continue;
    const lookup = flat(attrValue(prim.attrs.get(`${full}:indices`), time));
    const value = (i) => raw[lookup ? lookup[i] : i];
    const how = attr.interpolation ?? 'constant';
    let domain; let count; let pick;
    if (how === 'constant') { if (raw.length !== 1 && !(lookup?.length === 1)) continue; domain = 'POINT'; count = sizes.points; pick = () => value(0); }
    else if (how === 'vertex' || how === 'varying') { domain = 'POINT'; count = sizes.points; pick = value; }
    else if (how === 'uniform') { domain = sizes.curves != null ? 'CURVE' : 'FACE'; count = sizes.curves ?? sizes.faces; pick = value; }
    else if (how === 'faceVarying') { if (sizes.corners == null) continue; domain = 'CORNER'; count = sizes.corners; pick = value; }
    else continue;
    if ((lookup ?? raw).length < (how === 'constant' ? 1 : count)) continue;
    const values = Array.from({ length: count }, (_, i) => shape(kind.type, pick(i)));
    out.push({ name, type: kind.type, domain, values, constant: how === 'constant', uv: kind.type === 'FLOAT2' && (domain === 'POINT' || domain === 'CORNER'), colour: COLOURS.has(kind.type) });
  }
  return out;
  function attrValue(a, t) { if (!a) return null; const s = a.samples; if (!s?.length || t == null) return a.value ?? s?.[0]?.[1] ?? null; let best = s[0]; for (const x of s) if (x[0] <= t) best = x; return best[1]; }
}

/** A Mesh prim's points, faces, normals, creases, UV maps and attributes. `get(name, time)`; `want` { uvs, colors, attributes }. */
export function readMesh(prim, get, { time = null, want = { uvs: true, colors: true, attributes: true } } = {}) {
  const points = get('points', time);
  const counts = flat(get('faceVertexCounts', time));
  const indices = flat(get('faceVertexIndices', time));
  if (!points?.length) return null;
  const verts = points.map((p) => [p[0], p[1], p[2]]);
  const left = get('orientation') === 'leftHanded';
  const faces = [];
  const corners = []; // the file's corner of each of ours
  let k = 0;
  for (const n of counts ?? []) {
    const list = Array.from({ length: n }, (_, c) => k + c);
    if (left) list.reverse();
    corners.push(...list);
    faces.push(list.map((c) => indices[c]));
    k += n;
  }
  const mesh = createMesh(verts, faces);
  const faceOf = []; counts?.forEach((n, f) => { for (let c = 0; c < n; c++) faceOf.push(f); });
  // Normals: their own, on corners, make the shading smooth.
  const normalAttr = prim.attrs.has('primvars:normals') ? 'primvars:normals' : prim.attrs.has('normals') ? 'normals' : null;
  const normals = normalAttr ? get(normalAttr, time) : null;
  if (normals?.length) {
    const lookup = flat(get(`${normalAttr}:indices`, time));
    const how = prim.attrs.get(normalAttr).interpolation ?? 'vertex';
    const n = (i) => { const v = normals[lookup ? lookup[i] : i]; return v ? [v[0], v[1], v[2]] : [0, 0, 1]; };
    let c = 0;
    mesh.cornerNormals = faces.map((f, fi) => f.map((p) => { const corner = corners[c++]; return how === 'faceVarying' ? n(corner) : how === 'uniform' ? n(fi) : how === 'constant' ? n(0) : n(p); }));
    // A face whose corners all point one way is flat; the others are smooth.
    const flatFace = (list) => list.every((v) => Math.abs(v[0] - list[0][0]) + Math.abs(v[1] - list[0][1]) + Math.abs(v[2] - list[0][2]) < 1e-6);
    const faceSmooth = mesh.cornerNormals.map((list) => !flatFace(list));
    mesh.smooth = faceSmooth.some(Boolean);
    if (mesh.smooth && !faceSmooth.every(Boolean)) mesh.faceSmooth = faceSmooth;
  } else mesh.smooth = (get('subdivisionScheme') ?? 'catmullClark') !== 'none';
  // Creases: sharpness s as √(s/10), at most 1, on edges and on corners.
  const crease = (s) => Math.min(1, Math.sqrt(Math.max(0, s) / 10));
  const ci = flat(get('creaseIndices', time)); const cl = flat(get('creaseLengths', time)); const cs = flat(get('creaseSharpnesses', time));
  if (ci?.length && cl?.length && cs?.length) {
    const perEdge = cs.length !== cl.length;
    let at = 0; let e = 0;
    cl.forEach((len, run) => {
      for (let i = 0; i + 1 < len; i++) { const s = perEdge ? cs[e++] : cs[run]; ((mesh.marks ??= {}).crease ??= {})[edgeKey(ci[at + i], ci[at + i + 1])] = crease(s); }
      at += len;
    });
  }
  const vi = flat(get('cornerIndices', time)); const vs = flat(get('cornerSharpnesses', time));
  if (vi?.length && vs?.length) {
    const values = verts.map(() => 0);
    vi.forEach((v, i) => { if (v < values.length) values[v] = crease(vs[i] ?? vs[0]); });
    (mesh.attributes ??= {}).crease_vert = { domain: 'POINT', type: 'FLOAT', values };
  }
  // Primvars: UV maps, colours and the rest.
  const rows = readPrimvars(prim, time, { sizes: { points: verts.length, faces: faces.length, corners: corners.length }, skip: (n) => n.startsWith('primvars:skel:') || n.startsWith('primvars:blender:') });
  const layers = [];
  for (const row of rows) {
    if (row.uv) {
      if (!want.uvs || row.constant) continue;
      let c = 0;
      const uvs = faces.map((f) => f.map((p) => { const corner = corners[c++]; const v = row.domain === 'CORNER' ? row.values[corner] : row.values[p]; return [v[0], v[1]]; }));
      layers.push({ name: row.name, uvs });
      continue;
    }
    if (row.colour ? !want.colors : !want.attributes) continue;
    let values = row.values;
    let domain = row.domain;
    if (row.domain === 'CORNER') values = corners.map((c) => row.values[c]);
    else if (row.colour && row.domain === 'FACE') { values = faces.flatMap((f, fi) => f.map(() => row.values[fi])); domain = 'CORNER'; }
    (mesh.attributes ??= {})[row.name] = { domain, type: row.type, values };
    if (row.colour && !mesh.activeColor) mesh.activeColor = row.name;
  }
  if (layers.length) {
    const first = Math.max(0, layers.findIndex((l) => l.name === 'st'));
    mesh.uvs = layers[first].uvs;
    if (layers.length > 1 || layers[0].name !== 'UVMap') { mesh.uvLayers = layers.map((l, i) => ({ name: l.name, uvs: i === first ? null : l.uvs })); mesh.uvActive = first; mesh.uvRender = layers[first].name; }
  }
  const velocity = want.attributes ? get('velocities', time) : null;
  if (velocity?.length === verts.length) (mesh.attributes ??= {}).velocity = { domain: 'POINT', type: 'FLOAT_VECTOR', values: velocity.map((v) => [v[0], v[1], v[2]]) };
  return { mesh, faceOf };
}

// ─────────────── curves and points

/** A BasisCurves prim as hair curves data: { sizes, attributes }. Bézier curves keep every third point with its handles; B-splines become NURBS of order 4. */
export function readBasisCurves(prim, get, time = null) {
  const points = get('points', time);
  const counts = flat(get('curveVertexCounts', time)) ?? [];
  if (!points?.length || !counts.length) return null;
  const type = get('type') ?? 'cubic';
  const basis = get('basis') ?? 'bezier';
  const periodic = get('wrap') === 'periodic';
  const kind = type === 'linear' ? 1 : basis === 'bezier' ? 2 : basis === 'bspline' ? 3 : 0;
  const sizes = []; const position = []; const left = []; const right = []; const from = []; // `from`: the file's point of each of ours
  let at = 0;
  const P = (i) => [points[i][0], points[i][1], points[i][2]];
  for (const n of counts) {
    if (kind === 2) {
      const count = periodic ? Math.floor(n / 3) : Math.floor((n - 1) / 3) + 1;
      sizes.push(count);
      for (let c = 0; c < count; c++) {
        const i = at + 3 * c;
        position.push(P(i)); from.push(i);
        const prev = c > 0 ? at + 3 * c - 1 : periodic ? at + n - 1 : null;
        const next = c < count - 1 || periodic ? at + 3 * c + 1 : null;
        const reflect = (k) => P(i).map((x, j) => 2 * x - points[k][j]);
        right.push(next != null ? P(next) : prev != null ? reflect(prev) : P(i));
        left.push(prev != null ? P(prev) : next != null ? reflect(next) : P(i));
      }
    } else { sizes.push(n); for (let i = at; i < at + n; i++) { position.push(P(i)); from.push(i); } }
    at += n;
  }
  const attributes = { position: { domain: 'POINT', type: 'FLOAT_VECTOR', values: position } };
  const curveOfPoint = []; sizes.forEach((n, c) => { for (let i = 0; i < n; i++) curveOfPoint.push(c); });
  // Varying values sit on segment ends: for Bézier curves, our points.
  const ends = (values) => (values.length === position.length ? (i) => values[i] : (i) => values[from[i]]);
  const widths = flat(get('widths', time));
  if (widths?.length) {
    const how = prim.attrs.get('widths')?.interpolation ?? (widths.length === 1 ? 'constant' : 'vertex');
    const w = how === 'constant' ? () => widths[0] : how === 'uniform' ? (i) => widths[curveOfPoint[i]] : ends(widths);
    attributes.radius = { domain: 'POINT', type: 'FLOAT', values: position.map((_, i) => (w(i) ?? 0) / 2) };
  }
  if (kind === 2) {
    attributes.handle_left = { domain: 'POINT', type: 'FLOAT_VECTOR', values: left };
    attributes.handle_right = { domain: 'POINT', type: 'FLOAT_VECTOR', values: right };
    for (const side of ['handle_type_left', 'handle_type_right']) attributes[side] = { domain: 'POINT', type: 'INT8', values: position.map(() => 0) };
  }
  if (kind) attributes.curve_type = { domain: 'CURVE', type: 'INT8', values: sizes.map(() => kind) };
  if (kind === 3) attributes.nurbs_order = { domain: 'CURVE', type: 'INT8', values: sizes.map(() => 4) };
  if (periodic) attributes.cyclic = { domain: 'CURVE', type: 'BOOLEAN', values: sizes.map(() => true) };
  for (const row of readPrimvars(prim, time, { sizes: { points: points.length, curves: counts.length } })) {
    if (row.uv && row.domain === 'POINT') row.type = 'FLOAT2';
    const values = row.domain === 'CURVE' ? row.values : position.map((_, i) => row.values[from[i]]);
    attributes[row.name] = { domain: row.domain, type: row.type, values };
  }
  const velocity = get('velocities', time);
  if (velocity?.length === points.length) attributes.velocity = { domain: 'POINT', type: 'FLOAT_VECTOR', values: from.map((i) => [velocity[i][0], velocity[i][1], velocity[i][2]]) };
  return { sizes, attributes };
}

/** A NurbsCurves prim as a curve object's data: one NURBS spline a curve, with its weights, order and whether its knots reach the ends. */
export function readNurbsCurves(prim, get, time = null) {
  const points = get('points', time);
  const counts = flat(get('curveVertexCounts', time)) ?? [];
  if (!points?.length || !counts.length) return null;
  const orders = flat(get('order', time)) ?? [];
  const knots = flat(get('knots', time)) ?? [];
  const weights = flat(get('pointWeights', time));
  const widths = flat(get('widths', time));
  const how = prim.attrs.get('widths')?.interpolation ?? (widths?.length === 1 ? 'constant' : 'vertex');
  const splines = [];
  let at = 0; let k = 0;
  counts.forEach((n, c) => {
    const order = orders[c] ?? 4;
    const own = knots.slice(k, k + n + order);
    k += n + order;
    const endpoint = own.length === n + order && own.slice(0, order).every((x) => x === own[0]) && own.slice(-order).every((x) => x === own.at(-1));
    const pts = Array.from({ length: n }, (_, i) => [points[at + i][0], points[at + i][1], points[at + i][2], weights?.[at + i] ?? 1]);
    const radius = Array.from({ length: n }, (_, i) => (widths?.length ? (how === 'constant' ? widths[0] : how === 'uniform' ? widths[c] : widths[at + i]) ?? 0.2 : 0.2) / 2);
    splines.push({ kind: 'NURBS', points: pts, order: Math.min(order, n), endpoint, cyclic: false, radius });
    at += n;
  });
  return { splines, dimensions: '3D', bevelDepth: 1, resolution: 2 };
}

/** A Points prim as point cloud data: positions, radii from the widths, velocities and every primvar. */
export function readPoints(prim, get, time = null) {
  const points = get('points', time);
  if (!points?.length) return null;
  const attributes = { position: { domain: 'POINT', type: 'FLOAT_VECTOR', values: points.map((p) => [p[0], p[1], p[2]]) } };
  const widths = flat(get('widths', time));
  if (widths?.length) attributes.radius = { domain: 'POINT', type: 'FLOAT', values: points.map((_, i) => (widths.length === 1 ? widths[0] : widths[i] ?? 0) / 2) };
  for (const row of readPrimvars(prim, time, { sizes: { points: points.length } })) attributes[row.name] = { domain: 'POINT', type: row.type, values: row.values };
  const velocity = get('velocities', time);
  if (velocity?.length === points.length) attributes.velocity = { domain: 'POINT', type: 'FLOAT_VECTOR', values: velocity.map((v) => [v[0], v[1], v[2]]) };
  return { attributes };
}

/** A PointInstancer's points: positions, which prototype, turn, size and which are hidden, as named attributes of a point cloud. */
export function readInstancer(prim, get, time = null) {
  const positions = get('positions', time);
  if (!positions?.length) return null;
  const n = positions.length;
  const list = (name, w, def) => { const v = get(name, time); return Array.from({ length: n }, (_, i) => (v?.[i] != null ? flat(v[i]).slice(0, w) : def)); };
  const ids = flat(get('ids', time));
  const hidden = new Set(flat(get('invisibleIds', time)) ?? []);
  const attributes = {
    position: { domain: 'POINT', type: 'FLOAT_VECTOR', values: positions.map((p) => [p[0], p[1], p[2]]) },
    proto_index: { domain: 'POINT', type: 'INT', values: Array.from({ length: n }, (_, i) => flat(get('protoIndices', time))?.[i] ?? 0) },
    orientation: { domain: 'POINT', type: 'QUATERNION', values: list('orientations', 4, [1, 0, 0, 0]) },
    scale: { domain: 'POINT', type: 'FLOAT_VECTOR', values: list('scales', 3, [1, 1, 1]) },
    mask: { domain: 'POINT', type: 'BOOLEAN', values: Array.from({ length: n }, (_, i) => !hidden.has(ids ? ids[i] : i)) },
  };
  const velocity = get('velocities', time);
  if (velocity?.length === n) attributes.velocity = { domain: 'POINT', type: 'FLOAT_VECTOR', values: velocity.map((v) => [v[0], v[1], v[2]]) };
  return { attributes };
}
