// Shape keys: mixing them, and the tools that order, copy, mirror and move them between meshes. The mesh itself is the basis.
//
//   mesh.shapeKeys   [{ name, value, verts, mute, min, max, lock, group, relative, frame, interpolation }]; all but the first three may be absent.
//                    `relative`: the name of the key it is told from, the basis when absent; `group`: a vertex group that says how much.
//   mesh.basisName, mesh.basisInterpolation   the basis as a key
//   mesh.keysRelative  false: keys in turn, by mesh.keyTime; `frame` is where each stands (the basis at 0)
//   mesh.activeKey   0 is the basis, n the nth of shapeKeys; mesh.soloKey: show the active one alone
import { renumberCurves } from './curverename.js';
import { v3 } from './mesh.js';
import { vertexIndex } from './vgroups.js';

export const KEY_INTERPOLATIONS = ['KEY_LINEAR', 'KEY_CARDINAL', 'KEY_CATMULL_ROM', 'KEY_BSPLINE'];
export const basisNameOf = (mesh) => mesh.basisName ?? 'Basis';
export const keyIndexOf = (mesh) => Math.max(0, Math.min(mesh.shapeKeys?.length ?? 0, mesh.activeKey ?? mesh.shapeKeys?.length ?? 0));
export const activeKey = (mesh) => mesh.shapeKeys?.[keyIndexOf(mesh) - 1] ?? null;

/** How much the four keys about a place between two weigh, for a kind of interpolation. */
function shares(kind, t) {
  if (kind === 'KEY_LINEAR') return [0, 1 - t, t, 0];
  const [t2, t3] = [t * t, t * t * t];
  if (kind === 'KEY_BSPLINE') return [(1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
  const k = kind === 'KEY_CARDINAL' ? 0.71 : 0.5;
  return [-k * t3 + 2 * k * t2 - k * t, (2 - k) * t3 + (k - 3) * t2 + 1, (k - 2) * t3 + (3 - 2 * k) * t2 + k * t, k * t3 - k * t2];
}

/** The keys in turn, the basis first, as { verts, frame, interpolation }. */
export function keysInTime(mesh) {
  const all = [{ verts: mesh.verts, frame: 0, interpolation: mesh.basisInterpolation ?? 'KEY_LINEAR' }];
  for (const k of mesh.shapeKeys ?? []) all.push({ verts: k.verts, frame: k.frame ?? all.at(-1).frame + 10, interpolation: k.interpolation ?? 'KEY_LINEAR' });
  return all.sort((a, b) => a.frame - b.frame);
}

function inTime(mesh) {
  const keys = keysInTime(mesh).filter((k) => k.verts?.length === mesh.verts.length);
  const time = mesh.keyTime ?? 0;
  if (time <= keys[0].frame) return keys[0].verts;
  if (time >= keys.at(-1).frame) return keys.at(-1).verts;
  const i = keys.findLastIndex((k) => k.frame <= time);
  const four = [keys[Math.max(0, i - 1)], keys[i], keys[i + 1], keys[Math.min(keys.length - 1, i + 2)]];
  const t = (time - four[1].frame) / (four[2].frame - four[1].frame || 1);
  const a = shares(four[1].interpolation, t);
  const b = shares(four[2].interpolation, t);
  const w = a.map((x, n) => x + (b[n] - x) * t);
  return mesh.verts.map((_, v) => [0, 1, 2].map((c) => four.reduce((s, k, n) => s + w[n] * k.verts[v][c], 0)));
}

/** The points of a mesh as its shape keys leave them; the very same list when they do nothing. */
export function mixedKeys(mesh) {
  const keys = mesh.shapeKeys;
  if (!keys?.length) return mesh.verts;
  if (mesh.soloKey) {
    const key = activeKey(mesh);
    if (!key) return mesh.verts;
    return mesh.keysRelative === false ? key.verts : mix(mesh, [{ ...key, value: 1, mute: false }]);
  }
  return mesh.keysRelative === false ? inTime(mesh) : mix(mesh, keys);
}

function mix(mesh, keys) {
  let out = null;
  for (const key of keys) {
    if (!key.value || key.mute || key.verts?.length < mesh.verts.length) continue;
    const from = key.relative ? mesh.shapeKeys.find((k) => k.name === key.relative)?.verts ?? mesh.verts : mesh.verts;
    const w = key.group ? mesh.vgroups?.find((g) => g.name === key.group)?.w : null;
    const base = out ?? mesh.verts;
    out = base.map((v, i) => {
      const s = w ? key.value * (w[i] ?? 0) : key.value;
      const [a, b] = [from[i] ?? v, key.verts[i]];
      return s ? [v[0] + (b[0] - a[0]) * s, v[1] + (b[1] - a[1]) * s, v[2] + (b[2] - a[2]) * s] : v;
    });
  }
  return out ?? mesh.verts;
}

// ─────────────── changing the list

export function uniqueKeyName(mesh, name) {
  const taken = new Set([basisNameOf(mesh), ...(mesh.shapeKeys ?? []).map((k) => k.name)]);
  if (!taken.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const c = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(c)) return c; }
}

/** Puts the keys in a new order: `list` holds keys, and null for the basis. The first is the basis from now on. */
function arrange(mesh, list) {
  const old = mesh.shapeKeys;
  const first = list[0];
  if (first) {
    const verts = mesh.verts;
    mesh.verts = first.verts.map((v) => [...v]);
    const was = { name: basisNameOf(mesh), value: mesh.basisValue ?? 0, verts, ...(mesh.basisInterpolation ? { interpolation: mesh.basisInterpolation } : {}) };
    // What was told from the basis still is; what was told from the new basis is too, under its own name.
    for (const k of old) if (!k.relative && k !== first) k.relative = was.name;
    mesh.basisName = first.name;
    mesh.basisValue = first.value;
    if (first.interpolation) mesh.basisInterpolation = first.interpolation; else delete mesh.basisInterpolation;
    const at = list.indexOf(null);
    if (at >= 0) list[at] = was;
    for (const k of list) if (k.relative === first.name || !list.some((x) => x.name === k.relative)) delete k.relative;
  }
  mesh.shapeKeys = list.slice(1);
  renumberCurves(mesh.anim, 'shapeKeys', old.map((k) => mesh.shapeKeys.indexOf(k)));
}

export function moveKey(mesh, how) {
  const n = (mesh.shapeKeys?.length ?? 0) + 1;
  const at = keyIndexOf(mesh);
  if (n < 2) return false;
  // Top stops under the basis, unless it is there already: only then does it take the basis's place.
  const to = how === 'TOP' ? (at <= 1 || mesh.keysRelative === false ? 0 : 1) : how === 'BOTTOM' ? n - 1 : how === 'UP' ? (at - 1 + n) % n : (at + 1) % n;
  if (to === at) return false;
  const list = [null, ...mesh.shapeKeys];
  const [moved] = list.splice(at, 1);
  list.splice(to, 0, moved);
  arrange(mesh, list);
  mesh.activeKey = to;
  return true;
}

export function removeKey(mesh, at = keyIndexOf(mesh)) {
  if (!mesh.shapeKeys?.length) return false;
  const gone = at ? mesh.shapeKeys[at - 1] : null;
  if (gone?.lock || (at === 0 && mesh.basisLock)) return false;
  const list = [null, ...mesh.shapeKeys];
  list.splice(at, 1);
  if (gone) for (const k of mesh.shapeKeys) if (k.relative === gone.name) delete k.relative;
  arrange(mesh, list);
  mesh.activeKey = Math.max(0, at - 1);
  return true;
}

export function removeAllKeys(mesh, applyMix = false) {
  if (!mesh.shapeKeys?.length) return false;
  if (applyMix) mesh.verts = mixedKeys(mesh).map((v) => [...v]);
  renumberCurves(mesh.anim, 'shapeKeys', mesh.shapeKeys.map(() => -1));
  mesh.shapeKeys = [];
  for (const k of ['activeKey', 'soloKey', 'basisName', 'basisValue', 'basisInterpolation', 'basisLock', 'keysRelative', 'keyTime']) delete mesh[k];
  return true;
}

export function copyKey(mesh) {
  const at = keyIndexOf(mesh);
  const key = activeKey(mesh) ?? { name: basisNameOf(mesh), value: mesh.basisValue ?? 0, verts: mesh.verts };
  const copy = { ...structuredClone(key), name: uniqueKeyName(mesh, key.name) };
  arrange(mesh, [null, ...mesh.shapeKeys.slice(0, at), copy, ...mesh.shapeKeys.slice(at)]);
  mesh.activeKey = at + 1;
  return copy;
}

/** The active key's other side: what each point does is done by the point across the X axis. Points without one stay. */
export function mirrorKey(mesh, { topology = false } = {}) {
  const key = activeKey(mesh);
  const verts = key ? key.verts : mesh.verts;
  const across = mirrorMap(mesh, topology);
  const flip = (v) => [-v[0], v[1], v[2]];
  const next = verts.map((v, i) => (across[i] >= 0 ? flip(verts[across[i]]) : v));
  if (key) key.verts = next; else mesh.verts = next;
  return { mirrored: across.filter((x) => x >= 0).length, failed: across.filter((x) => x < 0).length };
}

/** Keys spread out in time again, ten frames apart. */
export function retimeKeys(mesh) {
  if (mesh.keysRelative !== false || !mesh.shapeKeys?.length) return false;
  mesh.shapeKeys.forEach((k, i) => { k.frame = (i + 1) * 10; });
  return true;
}

// ─────────────── across the X axis

/** For every vertex the one at its mirror place, or -1. By topology: the one as many edges from the same kind of neighbours. */
export function mirrorMap(mesh, topology = false) {
  if (topology) return mirrorByTopology(mesh);
  const near = vertexIndex(mesh.verts, 2e-5);
  return mesh.verts.map((v) => near([-v[0], v[1], v[2]]));
}

function mirrorByTopology(mesh) {
  const n = mesh.verts.length;
  const links = Array.from({ length: n }, () => new Set());
  for (const f of mesh.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; links[a].add(b); links[b].add(a); });
  for (const [a, b] of mesh.loose ?? []) { links[a].add(b); links[b].add(a); }
  // Each vertex gets a number from its neighbours' numbers, over and over, until no more kinds of vertices can be told apart.
  let hash = links.map((l) => l.size);
  for (let kinds = new Set(hash).size; ;) {
    const next = hash.map((h, i) => { let sum = Math.imul(h, 31); for (const j of links[i]) sum = (sum + Math.imul(hash[j], Math.imul(hash[j], 0x9e3779b1) ^ 0x5bd1e995)) | 0; return sum; });
    const count = new Set(next).size;
    if (count <= kinds) break;
    hash = next;
    kinds = count;
  }
  const same = new Map();
  hash.forEach((h, i) => { if (!same.has(h)) same.set(h, []); same.get(h).push(i); });
  return hash.map((h, i) => { const l = same.get(h); return l.length === 1 ? i : l.length === 2 ? (l[0] === i ? l[1] : l[0]) : -1; });
}

// ─────────────── to another mesh

/** A point near one triangle, put in the same way near another: along the corners, and off the plane by as much as the size differs. */
function acrossTriangles(p, from, to) {
  const normal = (t) => v3.cross(v3.sub(t[1], t[0]), v3.sub(t[2], t[0]));
  const [na, nb] = [normal(from), normal(to)];
  const [la, lb] = [v3.len(na), v3.len(nb)];
  if (la < 1e-20 || lb < 1e-20) return v3.add(to[0], v3.sub(p, from[0]));
  const [ua, ub] = [v3.mul(na, 1 / la), v3.mul(nb, 1 / lb)];
  const d = v3.sub(p, from[0]);
  const off = v3.dot(d, ua);
  const q = v3.sub(d, v3.mul(ua, off));
  const [e1, e2] = [v3.sub(from[1], from[0]), v3.sub(from[2], from[0])];
  const s = v3.dot(v3.cross(q, e2), ua) / la;
  const t = v3.dot(v3.cross(e1, q), ua) / la;
  return v3.add(v3.add(v3.add(to[0], v3.mul(v3.sub(to[1], to[0]), s)), v3.mul(v3.sub(to[2], to[0]), t)), v3.mul(ub, off * Math.sqrt(lb / la)));
}

/**
 * A key of one mesh as it would be on another with the same points. 'OFFSET': each moves as much. 'RELATIVE_FACE' and 'RELATIVE_EDGE': as each
 * moves to the faces, or the edges, about it. `clamp`: every point as far as it goes on the first mesh.
 */
export function transferKey(source, key, target, mode = 'OFFSET', clamp = false) {
  const from = key.relative ? source.shapeKeys.find((k) => k.name === key.relative)?.verts ?? source.verts : source.verts;
  const n = target.verts.length;
  if (source.verts.length !== n) return null;
  if (mode === 'OFFSET') return target.verts.map((v, i) => v3.add(v, v3.sub(key.verts[i], from[i])));
  const sums = target.verts.map(() => [0, 0, 0]);
  const counts = new Uint32Array(n);
  const put = (i, p) => { for (let k = 0; k < 3; k++) sums[i][k] += p[k]; counts[i]++; };
  if (mode === 'RELATIVE_FACE') {
    for (const f of target.faces) f.forEach((i, c) => {
      const [a, b] = [f[(c + f.length - 1) % f.length], f[(c + 1) % f.length]];
      put(i, acrossTriangles(key.verts[i], [from[i], from[a], from[b]], [target.verts[i], target.verts[a], target.verts[b]]));
    });
  } else {
    const na = pointNormals(source, from);
    const nb = pointNormals(target, target.verts);
    const seen = new Set();
    const edge = (i, j) => {
      for (const [a, b] of [[i, j], [j, i]]) put(a, acrossTriangles(key.verts[a], [from[a], from[b], v3.add(from[a], v3.mul(na[a], v3.dist(from[a], from[b])))], [target.verts[a], target.verts[b], v3.add(target.verts[a], v3.mul(nb[a], v3.dist(target.verts[a], target.verts[b])))]));
    };
    for (const f of target.faces) f.forEach((i, c) => { const j = f[(c + 1) % f.length]; const id = i < j ? i * n + j : j * n + i; if (!seen.has(id)) { seen.add(id); edge(i, j); } });
    for (const [i, j] of target.loose ?? []) edge(i, j);
  }
  const out = target.verts.map((v, i) => (counts[i] ? v3.mul(sums[i], 1 / counts[i]) : [...v]));
  return clamp ? clampMoves(from, key.verts, target.verts, out) : out;
}

function pointNormals(mesh, verts) {
  const out = verts.map(() => [0, 0, 0]);
  for (const f of mesh.faces) f.forEach((i, c) => {
    const [a, b] = [v3.norm(v3.sub(verts[f[(c + f.length - 1) % f.length]], verts[i])), v3.norm(v3.sub(verts[f[(c + 1) % f.length]], verts[i]))];
    const w = Math.acos(Math.max(-1, Math.min(1, v3.dot(a, b))));
    const no = v3.norm(f.reduce((s, _, k) => v3.add(s, v3.cross(verts[f[k]], verts[f[(k + 1) % f.length]])), [0, 0, 0]));
    for (let k = 0; k < 3; k++) out[i][k] += no[k] * w;
  });
  return out.map((v) => v3.norm(v));
}

const clampMoves = (from, key, base, out) => out.map((p, i) => {
  const move = v3.sub(p, base[i]);
  const own = v3.dist(key[i], from[i]);
  const l = v3.len(move);
  return l > 1e-12 ? v3.add(base[i], v3.mul(move, own / l)) : p;
});
