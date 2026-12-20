// A mesh put together from pieces of another: each new vertex, corner and face names where it comes from, and everything the old one carried
// (UV maps, colours, groups, marks, attributes, materials, normals) follows. The steps that copy, cut or thicken meshes are built on this.
import { createMesh, edgeKey, edgeMap, v3 } from './mesh.js';

const lerp = (a, b, t) => (a == null ? b : b == null ? a : typeof a === 'number' ? a + (b - a) * t : Array.isArray(a) ? a.map((x, k) => lerp(x, b[k], t)) : t < 0.5 ? a : b);
const copy = (x) => (Array.isArray(x) ? [...x] : x);
/** A value by where it comes from: a number, or [a, b, t] for a place between two. */
const shared = (list, s, w) => (w ? (typeof list === 'number' ? list * w : Array.isArray(list) ? list.map((x) => shared(x, s, w)) : list) : 0);
const summed = (a, b) => (a == null ? b : Array.isArray(a) ? a.map((x, k) => summed(x, b[k])) : typeof a === 'number' ? a + b : a);
/** The same for a place that has a share in several, { mix: [[a, share], …] }. */
const blended = (list, mix) => mix.reduce((s, [i, w]) => (list[i] == null ? s : summed(s, shared(list[i], i, w))), undefined);
const largest = (mix) => mix.reduce((a, b) => (b.at(-1) > a.at(-1) ? b : a));
const taken = (list, s) => (s?.mix ? blended(list, s.mix) : typeof s === 'number' ? copy(list[s]) : s ? lerp(list[s[0]], list[s[1]], s[2]) : undefined);
const main = (s) => (s?.mix ? largest(s.mix)[0] : typeof s === 'number' ? s : s ? s[s[2] < 0.5 ? 0 : 1] : -1);
const whole = (type) => ['INT', 'BOOLEAN', 'INT8'].includes(type);
const blank = (list) => { const v = list.find((x) => x != null); return Array.isArray(v) ? v.map(() => 0) : typeof v === 'boolean' ? false : 0; };

/**
 * `verts`: places; `from`: the source of each; `faces`: [{ v: ring, f: source face, c: sources of its corners in that face's numbering, mat?, flat? }];
 * A source may also be { mix: [[vertex, share], …] }, for corners { mix: [[face, corner, share], …] }. `loose`: edges; `edgeFrom(a, b, f)`: the old ends [a, b] whose marks a new edge has (by default those its ends come from), null for none.
 */
export function assemble(mesh, verts, from, faces, loose = [], { edgeFrom = null } = {}) {
  const { verts: _v, faces: _f, loose: _l, uvs, uvLayers, faceMat, colors, vgroups, shapeKeys, selV, selF, selE, marks, attributes, cornerNormals, faceSmooth, faceSets, faceStrength, faceMarks, mask, skin, skinRoot, skinLoose, hideV, hideE, hideF, uvPins, uvSel, uvSelE, ...rest } = mesh;
  const out = createMesh(verts, faces.map((x) => x.v), structuredClone(rest));
  out.loose = loose;
  const corners = (map) => faces.map((x) => { const own = map[x.f]; return own && x.c ? x.c.map((s) => (s?.mix ? s.mix.reduce((sum, [f, k, w]) => (map[f]?.[k] ? summed(sum, shared(map[f][k], k, w)) : sum), undefined) : taken(own, s)) ?? [0, 0]) : null; });
  if (uvs) out.uvs = corners(uvs);
  if (uvLayers) out.uvLayers = uvLayers.map((l) => ({ ...l, uvs: l.uvs ? corners(l.uvs) : l.uvs }));
  if (cornerNormals) out.cornerNormals = corners(cornerNormals).map((f) => f?.map(v3.norm) ?? null);
  const perFace = (list, none) => faces.map((x) => (x.f == null ? none : copy(list[x.f]) ?? none));
  if (faceMat || faces.some((x) => x.mat)) out.faceMat = faces.map((x) => Math.max(0, x.mat ?? faceMat?.[x.f] ?? 0));
  if (faceSmooth) out.faceSmooth = perFace(faceSmooth, Boolean(mesh.smooth));
  if (faces.some((x) => x.flat)) out.faceSmooth = faces.map((x, i) => !x.flat && (out.faceSmooth?.[i] ?? Boolean(mesh.smooth)));
  if (faceSets) out.faceSets = perFace(faceSets, 1);
  if (faceStrength) out.faceStrength = perFace(faceStrength, 0);
  if (faceMarks) out.faceMarks = perFace(faceMarks, false);
  if (colors) out.colors = from.map((s) => taken(colors, s) ?? [1, 1, 1]);
  if (mask) out.mask = from.map((s) => taken(mask, s) ?? 0);
  for (const [name, list] of Object.entries({ skin, skinRoot, skinLoose })) if (list) { const own = {}; from.forEach((s, i) => { const v = list[main(s)]; if (v != null) own[i] = copy(v); }); out[name] = own; }
  out.vgroups = (vgroups ?? []).map((g) => {
    const w = {};
    from.forEach((s, i) => { if (typeof s === 'number') { if (g.w[s] != null) w[i] = g.w[s]; } else if (s?.mix) { if (s.mix.some(([k]) => g.w[k] != null)) w[i] = s.mix.reduce((sum, [k, x]) => sum + (g.w[k] ?? 0) * x, 0); } else if (s && (g.w[s[0]] != null || g.w[s[1]] != null)) w[i] = (g.w[s[0]] ?? 0) * (1 - s[2]) + (g.w[s[1]] ?? 0) * s[2]; });
    return { ...g, w };
  });
  const origin = edgeFrom ?? ((a, b) => { const [x, y] = [main(from[a]), main(from[b])]; return x === y ? null : [x, y]; });
  const ringEdges = (fn) => { faces.forEach((x) => x.v.forEach((a, k) => fn(a, x.v[(k + 1) % x.v.length], x))); for (const [a, b] of loose) fn(a, b, null); };
  if (marks && Object.keys(marks).length) {
    out.marks = {};
    ringEdges((a, b, x) => { const o = origin(a, b, x); if (!o) return; const k = edgeKey(...o); for (const kind of Object.keys(marks)) if (marks[kind][k]) (out.marks[kind] ??= {})[edgeKey(a, b)] = marks[kind][k]; });
  }
  if (attributes) {
    const starts = []; let at = 0; for (const f of mesh.faces) { starts.push(at); at += f.length; }
    let numbers = null;
    out.attributes = {};
    for (const [name, a] of Object.entries(attributes)) {
      const list = a.values ?? a;
      const none = blank(list);
      const get = (s) => (whole(a.type) || typeof none === 'boolean' ? copy(list[main(s)]) : taken(list, s)) ?? copy(none);
      let values;
      if (a.domain === 'FACE') values = faces.map((x) => (x.f == null ? copy(none) : copy(list[x.f])));
      else if (a.domain === 'CORNER') values = faces.flatMap((x) => x.v.map((_, k) => { const s = x.c?.[k]; if (s?.mix) { const [f, c] = largest(s.mix); return whole(a.type) || typeof none === 'boolean' ? copy(list[starts[f] + c]) : blended(list, s.mix.map(([g, q, t]) => [starts[g] + q, t])) ?? copy(none); } return s == null || x.f == null ? copy(none) : get(typeof s === 'number' ? starts[x.f] + s : [starts[x.f] + s[0], starts[x.f] + s[1], s[2]]); }));
      else if (a.domain === 'EDGE') {
        numbers ??= new Map([...edgeMap(mesh).keys()].map((k, i) => [k, i]));
        const seen = new Set(); values = [];
        ringEdges((p, q, x) => { const k = edgeKey(p, q); if (seen.has(k)) return; seen.add(k); const o = origin(p, q, x); const i = o ? numbers.get(edgeKey(...o)) : undefined; values.push(i === undefined ? copy(none) : copy(list[i])); });
      } else values = from.map((s) => (s == null ? copy(none) : get(s)));
      out.attributes[name] = { ...a, values };
    }
  }
  return out;
}

/** The faces of a mesh as `assemble` takes them, with `to` giving each vertex its new number; `turn`: the other way round, from the same first corner. */
export const facesOf = (mesh, to = (i) => i, turn = false, more = null) => mesh.faces.map((face, f) => {
  const c = face.map((_, k) => (turn ? (face.length - k) % face.length : k));
  return { v: c.map((k) => to(face[k])), f, c, ...more?.(f) };
});

/** Only some of a mesh: vertices `keepV`, faces `keepF`, loose edges given. */
export function part(mesh, keepV, faces, loose) {
  const number = new Int32Array(mesh.verts.length).fill(-1);
  const from = [];
  mesh.verts.forEach((_, i) => { if (keepV(i)) { number[i] = from.length; from.push(i); } });
  return assemble(mesh, from.map((i) => [...mesh.verts[i]]), from, faces.map((f) => ({ v: mesh.faces[f].map((i) => number[i]), f, c: mesh.faces[f].map((_, k) => k) })), loose.map(([a, b]) => [number[a], number[b]]));
}

/** What lies on the side of a plane across `axis` where `side` (1 or −1) points, cut where it goes through. `near` counts as on it. */
export function halved(mesh, axis, side, near = 0) {
  const d = mesh.verts.map((v) => v[axis] * side);
  const sideOf = d.map((x) => (Math.abs(x) <= near ? 0 : Math.sign(x)));
  const flat = (v, i) => (sideOf[i] ? [...v] : v.map((x, k) => (k === axis ? 0 : x)));
  if (!sideOf.includes(-1)) return sideOf.includes(0) ? { ...mesh, verts: mesh.verts.map(flat) } : mesh;
  const verts = []; const from = []; const number = new Map();
  const at = (i) => { if (!number.has(i)) { number.set(i, verts.length); verts.push(flat(mesh.verts[i], i)); from.push(i); } return number.get(i); };
  const cut = (a, b) => {
    const [x, y] = a < b ? [a, b] : [b, a]; const key = `${x}_${y}`;
    if (!number.has(key)) { const t = d[x] / (d[x] - d[y]); number.set(key, verts.length); const p = v3.lerp(mesh.verts[x], mesh.verts[y], t); verts.push(p); from.push([x, y, t]); }
    return number.get(key);
  };
  mesh.verts.forEach((_, i) => { if (sideOf[i] >= 0) at(i); });
  const faces = []; const loose = [];
  mesh.faces.forEach((face, f) => {
    if (face.every((i) => sideOf[i] >= 0) && face.some((i) => sideOf[i] > 0)) { faces.push({ v: face.map(at), f, c: face.map((_, k) => k) }); return; }
    if (!face.some((i) => sideOf[i] > 0)) { if (face.every((i) => sideOf[i] === 0)) faces.push({ v: face.map(at), f, c: face.map((_, k) => k) }); return; }
    const v = []; const c = [];
    face.forEach((a, k) => {
      const j = (k + 1) % face.length; const b = face[j];
      if (sideOf[a] >= 0) { v.push(at(a)); c.push(k); }
      if (sideOf[a] * sideOf[b] < 0) { v.push(cut(a, b)); c.push([k, j, Math.abs(d[a]) / (Math.abs(d[a]) + Math.abs(d[b]))]); }
    });
    if (v.length > 2) faces.push({ v, f, c });
  });
  for (const [a, b] of mesh.loose ?? []) { if (sideOf[a] < 0 && sideOf[b] < 0) continue; if (sideOf[a] >= 0 && sideOf[b] >= 0) loose.push([at(a), at(b)]); else if (sideOf[a] * sideOf[b] < 0) loose.push(sideOf[a] > 0 ? [at(a), cut(a, b)] : [cut(a, b), at(b)]); }
  return assemble(mesh, verts, from, faces, loose, { edgeFrom: (p, q, x) => { const [a, b] = [from[p], from[q]]; if (typeof a === 'number' && typeof b === 'number') return a === b ? null : [a, b]; if (typeof a !== 'number' && typeof b !== 'number') return null; const [one, two] = typeof a === 'number' ? [a, b] : [b, a]; return two[0] === one || two[1] === one ? [two[0], two[1]] : null; } });
}

/** Two meshes as one: layers of the first, with what the second has under the same names. Materials keep their numbers. */
export function joined(a, b) {
  const n = a.verts.length;
  const nf = a.faces.length;
  const out = { ...a, verts: [...a.verts, ...b.verts], faces: [...a.faces, ...b.faces.map((f) => f.map((i) => i + n))], loose: [...(a.loose ?? []), ...(b.loose ?? []).map(([x, y]) => [x + n, y + n])], selV: [], selF: [] };
  delete out.selE;
  const faceLists = (x, y) => (x || y ? [...(x ?? a.faces.map(() => null)), ...(y ?? b.faces.map(() => null))] : null);
  out.uvs = faceLists(a.uvs, b.uvs);
  if (a.uvLayers) out.uvLayers = a.uvLayers.map((l) => { const other = (b.uvLayers ?? []).find((m) => m.name === l.name); return l.uvs || other?.uvs ? { ...l, uvs: faceLists(l.uvs, other?.uvs) } : l; });
  if (a.cornerNormals || b.cornerNormals) out.cornerNormals = faceLists(a.cornerNormals, b.cornerNormals);
  if (a.faceMat || b.faceMat) out.faceMat = [...(a.faceMat ?? a.faces.map(() => 0)), ...(b.faceMat ?? b.faces.map(() => 0))];
  if (a.faceSmooth || b.faceSmooth || Boolean(a.smooth) !== Boolean(b.smooth)) { out.smooth = true; out.faceSmooth = [...(a.faceSmooth ?? a.faces.map(() => Boolean(a.smooth))), ...(b.faceSmooth ?? b.faces.map(() => Boolean(b.smooth)))]; }
  for (const [key, none] of [['faceSets', 1], ['faceStrength', 0], ['faceMarks', false]]) if (a[key]) out[key] = [...Array.from({ length: nf }, (_, i) => a[key][i] ?? none), ...b.faces.map((_, i) => b[key]?.[i] ?? none)];
  if (a.colors) out.colors = [...a.colors, ...(b.colors ?? b.verts.map(() => [1, 1, 1]))];
  if (a.mask) out.mask = [...a.mask, ...(b.mask ?? b.verts.map(() => 0))];
  out.vgroups = (a.vgroups ?? []).map((g) => { const w = { ...g.w }; const other = (b.vgroups ?? []).find((x) => x.name === g.name); if (other) for (const [i, x] of Object.entries(other.w)) w[Number(i) + n] = x; return { ...g, w }; });
  if (a.marks || b.marks) {
    out.marks = structuredClone(a.marks ?? {});
    for (const [kind, list] of Object.entries(b.marks ?? {})) for (const [k, v] of Object.entries(list)) { const [x, y] = k.split('_').map(Number); (out.marks[kind] ??= {})[edgeKey(x + n, y + n)] = v; }
  }
  if (a.attributes) {
    out.attributes = {};
    const size = { POINT: b.verts.length, FACE: b.faces.length, CORNER: b.faces.reduce((s, f) => s + f.length, 0) };
    let edges = null;
    for (const [name, at] of Object.entries(a.attributes)) {
      const list = at.values ?? at; const other = b.attributes?.[name]; const domain = at.domain ?? 'POINT'; const none = blank(list);
      const own = other && (other.domain ?? 'POINT') === domain ? other.values ?? other : null;
      if (domain === 'EDGE') {
        // Loose edges come last in the count: the first's, then the second's, each behind all faces'.
        edges ??= [edgeMap(a), edgeMap(b)].map((m) => [...m.values()].map((e) => e.faces.length > 0));
        const parts = [list, own ?? edges[1].map(() => none)].map((l, k) => [l.filter((_, i) => edges[k][i]), l.filter((_, i) => !edges[k][i])]);
        out.attributes[name] = { ...at, values: [...parts[0][0], ...parts[1][0], ...parts[0][1], ...parts[1][1]].map(copy) };
      } else out.attributes[name] = { ...at, values: [...list, ...(own ?? Array.from({ length: size[domain] }, () => none))].map(copy) };
    }
  }
  return out;
}
