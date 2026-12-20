// Cutting the selected edges into equal parts and dividing the faces beside them, by which of a face's edges are cut: a grid when all of a
// triangle's or quad's are, strips between two cut edges, and the ways to turn a corner. New points can bulge along the normals or be shaken.
import { edgeKey, selectedEdges, setEdgeSelection, setFaceSelection, v3 } from './mesh.js';
import { angleNormals, faceKit, inOrder, insertAll, mixVert } from './meshkit.js';
import { seededRandom } from './seededrandom.js';
import { layeredNoise } from './texturenoise.js';

/** A normal that leans less than this along an edge does not bulge it. */
const LEVEL = Math.sqrt(5e-5);
/** Between two points with normals: where the round surface through both is. Each normal says how far it bulges; they are mixed on the way. */
function onArc(a, b, na, nb, t) {
  const chord = v3.sub(b, a);
  const length = v3.len(chord);
  const flat = v3.lerp(a, b, t);
  if (length < 1e-12) return flat;
  const d = v3.mul(chord, 1 / length);
  const bulge = (n, side) => {
    const sin = side * v3.dot(n, d);
    const up = v3.sub(n, v3.mul(d, v3.dot(n, d)));
    const size = v3.len(up);
    if (Math.abs(sin) < LEVEL || size < 1e-7) return flat;
    const angle = Math.asin(Math.max(-1, Math.min(1, sin)));
    const radius = length / 2 / sin;
    const turn = angle * (2 * t - 1);
    return v3.add(v3.add(v3.lerp(a, b, 0.5), v3.mul(d, radius * Math.sin(turn))), v3.mul(up, (radius * (Math.cos(turn) - Math.cos(angle))) / size));
  };
  return v3.lerp(bulge(na, -1), bulge(nb, 1), t);
}

/** How far a full shake goes, as a part of the edge's length. */
const SHAKE = 0.4;
const { fround } = Math;
const ROUGH = layeredNoise('IMPROVED_PERLIN', 1, false, 15);
/** Two directions across a normal. */
function acrossTo(n) {
  const l = Math.hypot(n[0], n[1]);
  if (l * l < 2 ** -23) return [[n[2] < 0 ? -1 : 1, 0, 0], [0, 1, 0]];
  const x = [n[1] / l, -n[0] / l, 0];
  return [x, v3.cross(n, x)];
}

/**
 * `corner`: how a quad with two neighbouring cut edges turns ('INNERVERT', 'PATH', 'STRAIGHT_CUT', 'FAN'). `ngon`: without it faces next to a cut
 * edge are divided too, down to triangles and quads. `fractal` shakes the points by that much of an edge's length, `alongNormal` (0…1) only up and
 * down. `grid`: faces with every edge cut are filled, `single`: ones with just one cut edge are divided. Returns how many edges were cut.
 */
export function subdivideEdges(mesh, cuts = 1, { smooth = 0, fractal = 0, alongNormal = 0, seed = 0, ngon = true, corner = 'INNERVERT', grid: filled = true, single = !ngon } = {}) {
  const edges = selectedEdges(mesh);
  if (!edges.length || cuts < 1) return 0;
  const turnBy = !ngon && corner === 'STRAIGHT_CUT' ? 'INNERVERT' : corner;
  const bent = smooth !== 0 || fractal !== 0;
  const kit = faceKit(mesh);
  const normal = bent ? angleNormals(mesh) : [];
  const moved = [];
  const at = (v) => moved[v] ?? mesh.verts[v];
  const chosen = new Set();
  const random = seededRandom(seed);
  const start = [0, 1, 2].map(() => fround(fround(random()) * 200));
  /** A rough place in space decides how far a point goes. */
  const shake = (at, n, length) => {
    const [x, y, z] = at.map((c, k) => fround(fround(fround(c) + start[k]) * 10));
    const [s, t] = acrossTo(n);
    const way = v3.add(v3.mul(n, ROUGH(x, y, z) - 0.5), v3.mul(v3.add(v3.mul(s, ROUGH(y, x, z) - 0.5), v3.mul(t, ROUGH(y, z, x) - 0.5)), 1 - alongNormal));
    return v3.mul(way, fractal * length * SHAKE);
  };
  /** A new point `t` of the way between two others. */
  const point = (a, b, t) => {
    const v = mixVert(mesh, a, b, t);
    chosen.add(v);
    if (bent) {
      const mixed = v3.lerp(normal[a], normal[b], t);
      normal[v] = v3.len(mixed) > 1e-9 ? v3.norm(mixed) : normal[a];
      const flat = v3.lerp(at(a), at(b), t);
      const round = smooth ? v3.lerp(flat, onArc(at(a), at(b), normal[a], normal[b], t), smooth) : flat;
      moved[v] = fractal ? v3.add(round, shake(flat, v3.lerp(normal[a], normal[b], 0.5), v3.len(v3.sub(at(b), at(a))))) : round;
    }
    return v;
  };
  const onEdge = new Map();
  for (const { a, b } of edges) {
    onEdge.set(edgeKey(a, b), Array.from({ length: cuts }, (_, i) => [(i + 1) / (cuts + 1), point(Math.min(a, b), Math.max(a, b), (i + 1) / (cuts + 1))]));
    chosen.add(a); chosen.add(b);
  }
  if (fractal) {
    // Each end goes by the last of its edges.
    const reach = new Map();
    for (const { a, b } of inOrder(mesh, edges)) for (const v of [a, b]) reach.set(v, [v3.len(v3.sub(mesh.verts[a], mesh.verts[b])), v3.lerp(normal[a], normal[b], 0.5)]);
    for (const [v, [length, n]] of reach) moved[v] = v3.add(mesh.verts[v], shake(mesh.verts[v], n, length));
  }
  const before = mesh.faces.slice();
  insertAll(mesh, onEdge);
  before.forEach((face, f) => {
    const n = face.length;
    const cut = face.flatMap((a, i) => (onEdge.has(edgeKey(a, face[(i + 1) % n])) ? [i] : []));
    if (!cut.length) return;
    // What each corner of the old face counts for at a point.
    const share = new Map(face.map((v, i) => [v, face.map((_, k) => (k === i ? 1 : 0))]));
    const mix = (a, b, t) => share.get(a).map((x, i) => x * (1 - t) + share.get(b)[i] * t);
    /** The points cut into side `i`, on the way round. */
    const side = (i) => {
      const [a, b] = [face[i % n], face[(i + 1) % n]];
      const list = onEdge.get(edgeKey(a, b));
      const run = (a < b ? list : [...list].reverse()).map((x) => x[1]);
      run.forEach((v, k) => share.set(v, mix(a, b, (k + 1) / (cuts + 1))));
      return run;
    };
    const inner = (a, b, t) => { const v = point(a, b, t); share.set(v, mix(a, b, t)); return v; };
    const c = (i) => face[(i + n) % n];
    const rings = [];
    const grid = (rows) => { for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k + 1 < rows[r].length; k++) rings.push([rows[r][k], rows[r][k + 1], rows[r + 1][k + 1], rows[r + 1][k]]); };
    if (n === 4 && cut.length === 4 && filled) {
      const [low, right, high, left] = [side(0), side(1), side(2).reverse(), side(3).reverse()];
      const columns = low.map((v, k) => left.map((_, r) => inner(v, high[k], (r + 1) / (cuts + 1))));
      const rows = left.map((v, r) => [v, ...columns.map((run) => run[r]), right[r]]);
      grid([[c(0), ...low, c(1)], ...rows, [c(3), ...high, c(2)]]);
    } else if (n === 3 && cut.length === 3 && filled) {
      const [low, right, left] = [side(0), side(1), side(2).reverse()];
      const rows = [[c(0), ...low, c(1)], ...left.map((v, r) => [v, ...Array.from({ length: cuts - r - 1 }, (_, k) => inner(v, right[r], (k + 1) / (cuts - r))), right[r]]), [c(2)]];
      for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k + 1 < rows[r].length; k++) { rings.push([rows[r][k], rows[r][k + 1], rows[r + 1][k]]); if (k + 1 < rows[r + 1].length) rings.push([rows[r][k + 1], rows[r + 1][k + 1], rows[r + 1][k]]); }
    } else if (n === 4 && cut.length === 3) {
      const s = [0, 1, 2, 3].find((i) => !cut.includes(i)) + 2;
      const [low, right, left] = [side(s), side(s + 1), side(s + 3).reverse()];
      const half = Math.ceil(cuts / 2);
      rings.push([c(s), low[0], left[0]], [low[cuts - 1], c(s + 1), right[0]]);
      for (let i = 0; i + 1 < half; i++) rings.push([low[i], low[i + 1], left[i + 1], left[i]], [low[cuts - 2 - i], low[cuts - 1 - i], right[i], right[i + 1]]);
      rings.push(cuts % 2 ? [left[half - 1], low[half - 1], right[half - 1]] : [left[half - 1], low[half - 1], low[half], right[half - 1]]);
      for (let i = half - 1; i + 1 < cuts; i++) rings.push([left[i], right[i], right[i + 1], left[i + 1]]);
      rings.push([left[cuts - 1], right[cuts - 1], c(s + 2), c(s + 3)]);
    } else if (cut.length === 2) {
      const beside = cut[0] + 1 === cut[1] ? cut[1] : (cut[1] + 1) % n === cut[0] ? cut[0] : null;
      // From the corner both run to, or along each other.
      const s = beside ?? cut[1];
      const q = side(s);
      const p = side(beside == null ? cut[0] : s + n - 1).reverse();
      if (n === 4 && beside != null && turnBy === 'INNERVERT') {
        const mid = p.map((v, i) => inner(v, q[i], 0.5));
        const opposite = c(s + 2);
        rings.push([c(s), q[0], mid[0], p[0]]);
        for (let i = 0; i + 1 < cuts; i++) rings.push([p[i], mid[i], mid[i + 1], p[i + 1]], [q[i], q[i + 1], mid[i + 1], mid[i]]);
        rings.push([mid[cuts - 1], q[cuts - 1], c(s + 1), opposite], [c(s + 3), p[cuts - 1], mid[cuts - 1], opposite]);
      } else if (n === 4 && beside != null && turnBy === 'FAN') {
        const opposite = c(s + 2);
        rings.push([p[0], c(s), q[0], opposite], [c(s + 3), p[cuts - 1], opposite], [q[cuts - 1], c(s + 1), opposite]);
        for (let i = 0; i + 1 < cuts; i++) rings.push([p[i + 1], p[i], opposite], [q[i], q[i + 1], opposite]);
      } else {
        const between = []; for (let i = beside ?? cut[0] + 1; beside == null && i <= cut[1]; i++) between.push(c(i));
        const rest = []; for (let i = s + 1; rest.length < n - Math.max(1, between.length); i++) rest.push(c(i));
        rings.push([p[0], ...(beside == null ? between : [c(s)]), q[0]]);
        for (let i = 0; i + 1 < cuts; i++) rings.push([p[i + 1], p[i], q[i], q[i + 1]]);
        if (n === 4 && beside != null && turnBy === 'PATH') rings.push([c(s + 3), p[cuts - 1], q[cuts - 1], c(s + 1)], [c(s + 3), c(s + 1), c(s + 2)]);
        else rings.push([p[cuts - 1], q[cuts - 1], ...rest]);
      }
    } else if (cut.length === 1 && single && n <= 4) {
      const s = cut[0];
      const run = [c(s), ...side(s), c(s + 1)];
      const [far, near] = [c(s + 2), c(s + 3)];
      if (n === 3) for (let i = 0; i + 1 < run.length; i++) rings.push([run[i], run[i + 1], far]);
      else {
        const half = Math.ceil(cuts / 2);
        for (let i = 0; i < half; i++) rings.push([run[i], run[i + 1], near], [run[cuts - i], run[cuts + 1 - i], far]);
        rings.push(cuts % 2 ? [near, run[half], far] : [run[half], run[half + 1], far, near]);
      }
    }
    if (!rings.length) return;
    rings.forEach((ring, i) => { const corners = ring.map((v) => share.get(v)); if (i) kit.add(ring, f, corners); else kit.set(f, ring, f, corners); });
  });
  if (bent) moved.forEach((p, v) => { const d = v3.sub(p, mesh.verts[v]); mesh.verts[v] = p; for (const key of mesh.shapeKeys ?? []) key.verts[v] = v3.add(key.verts[v], d); });
  const mode = mesh.selMode ?? 'vert';
  const on = (v) => chosen.has(v);
  if (mode === 'face') setFaceSelection(mesh, mesh.faces.flatMap((face, f) => (face.every(on) ? [f] : [])));
  else if (mode === 'edge') {
    const keys = new Set((mesh.loose ?? []).filter((e) => e.every(on)).map(([a, b]) => edgeKey(a, b)));
    for (const face of mesh.faces) face.forEach((a, i) => { const b = face[(i + 1) % face.length]; if (on(a) && on(b)) keys.add(edgeKey(a, b)); });
    setEdgeSelection(mesh, [...keys]);
  } else mesh.selV = [...chosen];
  return edges.length;
}
