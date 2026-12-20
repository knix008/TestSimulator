// Hair shaped by hand (Particle Edit): where each strand grows on the surface, its points, and the brushes that comb, cut and grow it.
//
// `system.hair.strands`: [{ f, t, b, pts, w }] — the face it grows from, which triangle of that face and where in it (b: three weights),
// its points in the frame of that triangle (so it turns with a bending surface), and how much each point holds its shape when it swings.
// Brushes work on strands laid out in the object's own space, and write them back.
import { Vector3 } from 'three';
import { evaluatedMesh, worldMatrix } from './doc.js';
import { v3 } from './mesh.js';
import { spawnList } from './physics.js';
import { triTree } from './trimesh.js';

export const HAIR_BRUSHES = {
  COMB: { en: 'Comb', ko: '빗질' }, SMOOTH: { en: 'Smooth', ko: '부드럽게' }, ADD: { en: 'Add', ko: '추가' }, LENGTH: { en: 'Length', ko: '길이' },
  PUFF: { en: 'Puff', ko: '부풀리기' }, CUT: { en: 'Cut', ko: '자르기' }, WEIGHT: { en: 'Weight', ko: '가중치' }, DELETE: { en: 'Delete', ko: '삭제' },
};
export const defaultHairBrush = () => ({ tool: 'COMB', radius: 50, strength: 0.5, invert: false, count: 5, addLength: 0, interpolate: true, weight: 1, mirrorX: false, keepLengths: true, keepRoots: true, deflect: true, deflectDistance: 0.02 });

const corners = (face, t) => [face[0], face[t + 1], face[t + 2]];
/** A triangle's own axes: along its first edge, across, and out of it. */
export function frameOf(verts, face, t, b) {
  const [p, q, r] = corners(face, t).map((i) => verts[i]);
  const x = v3.norm(v3.sub(q, p));
  const z = v3.norm(v3.cross(v3.sub(q, p), v3.sub(r, p)));
  return { at: v3.add(v3.add(v3.mul(p, b[0]), v3.mul(q, b[1])), v3.mul(r, b[2])), x, y: v3.cross(z, x), z };
}
const outOf = (fr, p) => v3.add(fr.at, v3.add(v3.mul(fr.x, p[0]), v3.add(v3.mul(fr.y, p[1]), v3.mul(fr.z, p[2]))));
const into = (fr, p) => { const d = v3.sub(p, fr.at); return [v3.dot(d, fr.x), v3.dot(d, fr.y), v3.dot(d, fr.z)]; };

/** The surface hair grows on: the shape after modifiers while its faces are still the mesh's own, else the mesh itself. */
export function ground(doc, obj, frame = doc.frame) {
  const base = obj.data;
  const now = evaluatedMesh(doc, obj, { frame });
  return now && now.faces.length === base.faces.length && now.faces.every((f, i) => f.length === base.faces[i].length) ? now : base;
}

const standing = (mesh, s) => s.t + 2 < (mesh.faces[s.f]?.length ?? 0);
/** The strands that are drawn: those whose face is still there, in the order of `editedStrands`. */
export const liveStrands = (doc, obj, system) => { const mesh = ground(doc, obj); return (system.hair?.strands ?? []).filter((s) => system.hair.loose || standing(mesh, s)); };
const through = (m) => { const q = new Vector3(); return (p) => { q.set(p[0], p[1], p[2]).applyMatrix4(m); return [q.x, q.y, q.z]; }; };

/** The strands in the object's space: [[p…]…]. A strand whose face is gone is left out (null). */
export function localStrands(doc, obj, system) {
  const mesh = ground(doc, obj);
  // Hair that was disconnected hangs in the world, wherever its surface goes.
  if (system.hair?.loose) { const local = through(worldMatrix(doc, obj).clone().invert()); return system.hair.strands.map((s) => s.pts.map(local)); }
  return (system.hair?.strands ?? []).map((s) => {
    if (!standing(mesh, s)) return null;
    const fr = frameOf(mesh.verts, mesh.faces[s.f], s.t, s.b);
    return s.pts.map((p) => outOf(fr, p));
  });
}

/** The strands in world space, as the particle system shows and renders them. */
export function editedStrands(doc, obj, system) {
  const m = worldMatrix(doc, obj);
  const q = new Vector3();
  return localStrands(doc, obj, system).filter(Boolean).map((s) => s.map((p) => { q.set(p[0], p[1], p[2]).applyMatrix4(m); return [q.x, q.y, q.z]; }));
}

/** Where a point of the object's space sits on the mesh: { f, t, b }. */
export function rootAt(tree, faces, p) {
  const hit = tree.closest(p);
  const face = faces[hit.face];
  let t = 0;
  for (let i = 0; i + 2 < face.length; i++) if (face[i + 1] === hit.verts[1] && face[i + 2] === hit.verts[2]) t = i;
  return { f: hit.face, t, b: hit.weights };
}
const round = (p) => p.map((x) => Math.round(x * 1e6) / 1e6);

/** Writes strands of the object's space back; `keep` gives each its old root (index → strand) or null for a new one found under its first point. */
export function storeStrands(mesh, list, loose = null) {
  let tree = null;
  const out = loose && through(loose);
  return list.map(({ pts, w, root, sel = root?.sel, hide = root?.hide }) => {
    const r = root ?? rootAt(tree ??= triTree(mesh.verts, mesh.faces), mesh.faces, pts[0]);
    const fr = out ? null : frameOf(mesh.verts, mesh.faces[r.f], r.t, r.b);
    return { f: r.f, t: r.t, b: root ? r.b : round(r.b), pts: pts.map((p) => round(out ? out(p) : into(fr, p))), w, ...(sel?.length === pts.length && sel.some(Boolean) ? { sel: [...sel] } : {}), ...(hide ? { hide: true } : {}) };
  });
}

/** Turns a hair system's own strands into ones shaped by hand, looking just the same. Does nothing when they already are. */
export function makeEditable(doc, obj, system) {
  if (system.hair || system.kind !== 'HAIR' || obj.type !== 'MESH' || !obj.data.faces.length) return false;
  const inverse = worldMatrix(doc, obj).clone().invert();
  const q = new Vector3();
  const local = (p) => { q.set(p[0], p[1], p[2]).applyMatrix4(inverse); return [q.x, q.y, q.z]; };
  const n = Math.max(1, system.hairSegments);
  const g = v3.mul(doc.gravity, system.gravity * 0.02);
  const list = spawnList(doc, obj, system).map((s) => ({ pts: Array.from({ length: n + 1 }, (_, i) => { const t = (i / n) * system.hairLength; return local(v3.add(v3.add(s.start, v3.mul(s.dir, t)), v3.mul(g, t * t))); }), w: Array(n + 1).fill(1) }));
  system.hair = { strands: storeStrands(ground(doc, obj), list) };
  return true;
}

// ─────────────── brushes

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const lengthsOf = (s) => s.slice(1).map((p, i) => v3.dist(p, s[i]));
/** Every segment back to its length, from the root out: the direction stays, so a pulled tip drags the rest only as far as it must. */
function keepLength(s, lengths) { for (let i = 1; i < s.length; i++) { const d = v3.sub(s[i], s[i - 1]); const l = v3.len(d); s[i] = v3.add(s[i - 1], v3.mul(l > 1e-12 ? v3.mul(d, 1 / l) : [0, 0, 1], lengths[i - 1])); } }
/** The point `at` (0…length) along a strand. */
function pointAt(s, lengths, at) {
  let left = at;
  for (let i = 0; i < lengths.length; i++) { if (left <= lengths[i] || i === lengths.length - 1) return v3.lerp(s[i], s[i + 1], lengths[i] > 1e-12 ? Math.min(1, left / lengths[i]) : 0); left -= lengths[i]; }
  return s.at(-1);
}
/** The same shape with `count` points, up to `upTo` of its length. */
export function respace(s, count, upTo = Infinity) {
  const lengths = lengthsOf(s);
  const all = Math.min(upTo, lengths.reduce((a, b) => a + b, 0));
  return Array.from({ length: count }, (_, i) => (i ? pointAt(s, lengths, (all * i) / (count - 1)) : [...s[0]]));
}

/**
 * One touch of a brush. `near(p)` says how far a point (object space) is from the middle of the brush, 0 at it and 1 at its rim; `delta` is the
 * way the brush moved (object space, for combing); `hit` { point, normal } is where it touches the surface (for adding). Options are those of
 * defaultHairBrush. With `mirrorX` the same is done on the other side of X = 0. Returns how many strands changed.
 */
export function hairDab(doc, obj, system, { near, delta = [0, 0, 0], hit = null, reach = null, ...options }) {
  const o = { ...defaultHairBrush(), ...options };
  const mesh = ground(doc, obj);
  const laid = localStrands(doc, obj, system);
  const list = system.hair.strands.map((s, i) => ({ pts: laid[i], w: s.w ?? Array(s.pts.length).fill(1), root: s, old: s })).filter((s) => s.pts);
  // Hidden hair is out of reach; where points are selected, only they are brushed.
  const some = system.hair.strands.some((s) => !s.hide && s.sel?.some(Boolean));
  for (const s of list) { s.out = Boolean(s.old.hide) || (some && !s.old.sel?.some(Boolean)); s.only = some ? s.old.sel : null; }
  const touched = new Set();
  const surface = { tree: null };
  const flip = (p) => [-p[0], p[1], p[2]];
  const before = [...list];
  for (const side of o.mirrorX ? [1, -1] : [1]) {
    const see = side > 0 ? near : (p) => near(flip(p));
    if (o.tool === 'ADD') { if (hit) addStrands(o, list, before, hit, side > 0 ? (p) => p : flip, touched, mesh, surface, system, reach); } else brush(o, list.filter((s) => !s.out), see, side > 0 ? delta : flip(delta), touched, mesh);
  }
  if (!touched.size) return 0;
  if (o.deflect && ['COMB', 'SMOOTH', 'PUFF'].includes(o.tool)) {
    // Hair that was pushed under the skin comes back out of it.
    const tree = surface.tree ??= triTree(mesh.verts, mesh.faces);
    const off = Math.max(0, o.deflectDistance);
    for (const s of touched) {
      if (s.gone) continue;
      const lengths = o.keepLengths ? s.lengths : null;
      const tie = (i) => { const d = v3.sub(s.pts[i], s.pts[i - 1]); const l = v3.len(d); if (lengths && l > 1e-12) s.pts[i] = v3.add(s.pts[i - 1], v3.mul(d, lengths[i - 1] / l)); };
      for (let i = 1; i < s.pts.length; i++) {
        tie(i);
        const c = tree.closest(s.pts[i], Math.max(off, 1e-9) + v3.dist(s.pts[i], s.pts[0]));
        if (!c) continue;
        const height = v3.dot(v3.sub(s.pts[i], c.point), c.normal);
        // Half the distance at the first points: they have to leave the skin somewhere.
        const want = off * Math.min(1, i / 2);
        if (height < want) { s.pts[i] = v3.add(c.point, v3.mul(c.normal, want)); tie(i); }
      }
    }
  }
  const changed = list.filter((s) => touched.has(s) && !s.gone);
  // Combed off their roots, strands find a new place on the skin.
  for (const s of changed) if (!o.keepRoots && s.movedRoot) s.root = null;
  const stored = new Map(storeStrands(mesh, changed, system.hair.loose ? worldMatrix(doc, obj) : null).map((s, i) => [changed[i], s]));
  system.hair = { ...system.hair, strands: list.filter((s) => !s.gone).map((s) => stored.get(s) ?? s.old) };
  return touched.size;
}

function brush(o, list, near, delta, touched, mesh) {
  const strength = Math.max(0, Math.min(1, o.strength));
  const fallAt = (p) => { const d = near(p); return d < 1 ? smooth(1 - d) : 0; };
  const held = (s, i) => (s.only && !s.only[i] ? 0 : fallAt(s.pts[i]));
  const start = (s) => { s.lengths ??= lengthsOf(s.pts); touched.add(s); };
  if (o.tool === 'SMOOTH') {
    // Each stretch of hair leans towards how its neighbours lie there.
    const inside = list.filter((s) => !s.gone && s.pts.some((p) => near(p) < 1));
    const most = Math.max(0, ...inside.map((s) => s.pts.length));
    const mean = Array.from({ length: most }, () => [0, 0, 0]);
    for (const s of inside) for (let i = 1; i < s.pts.length; i++) mean[i] = v3.add(mean[i], v3.norm(v3.sub(s.pts[i], s.pts[i - 1])));
    for (const s of inside) {
      start(s);
      const old = s.pts.map((p) => [...p]);
      for (let i = 1; i < s.pts.length; i++) {
        const d = v3.sub(old[i], old[i - 1]);
        const l = v3.len(d);
        const k = s.only && !s.only[i] ? 0 : fallAt(old[i]) * strength;
        const way = v3.len(mean[i]) > 1e-9 && l > 1e-12 ? v3.norm(v3.lerp(v3.mul(d, 1 / l), v3.norm(mean[i]), k)) : v3.mul(d, 1 / (l || 1));
        s.pts[i] = v3.add(s.pts[i - 1], v3.mul(way, l));
      }
    }
    return;
  }
  for (const s of list) {
    if (s.gone) continue;
    if (o.tool === 'COMB') {
      const k = s.pts.map((_, i) => held(s, i) * strength * 2);
      if (!k.some((x) => x > 0)) continue;
      start(s);
      const anchor = s.pts[0];
      s.pts = s.pts.map((p, i) => (i === 0 && o.keepRoots ? p : v3.add(p, v3.mul(delta, Math.min(1, k[i])))));
      if (v3.dist(anchor, s.pts[0]) > 1e-12) s.movedRoot = true;
      if (o.keepLengths) keepLength(s.pts, s.lengths);
      else s.lengths = lengthsOf(s.pts);
    } else if (o.tool === 'CUT') {
      // Cut where it first enters the brush.
      const lengths = lengthsOf(s.pts);
      const all = lengths.reduce((a, b) => a + b, 0);
      const steps = Math.max(8, (s.pts.length - 1) * 8);
      let at = -1;
      for (let i = 0; i <= steps && at < 0; i++) if (near(pointAt(s.pts, lengths, (all * i) / steps)) < 1) at = (all * i) / steps;
      if (at < 0) continue;
      start(s);
      if (at < all * 0.02) s.gone = true;
      else { s.pts = respace(s.pts, s.pts.length, at); s.lengths = lengthsOf(s.pts); }
    } else if (o.tool === 'LENGTH') {
      const k = Math.max(...s.pts.map(fallAt)) * strength;
      if (k <= 0) continue;
      start(s);
      const times = o.invert ? 1 / (1 + k * 0.1) : 1 + k * 0.1;
      s.pts = s.pts.map((p) => v3.add(s.pts[0], v3.mul(v3.sub(p, s.pts[0]), times)));
      s.lengths = lengthsOf(s.pts);
    } else if (o.tool === 'PUFF') {
      // Stands up off the skin, turning about its root; inverted it lies down.
      const k = Math.max(...s.pts.map(fallAt)) * strength * 0.5;
      if (k <= 0) continue;
      start(s);
      const fr = frameOf(mesh.verts, mesh.faces[s.root.f], s.root.t, s.root.b);
      let total = 0;
      const all = s.lengths.reduce((a, b) => a + b, 0);
      s.pts = s.pts.map((p, i) => {
        if (!i) return p;
        total += s.lengths[i - 1];
        const d = v3.sub(p, s.pts[0]);
        const flat = v3.sub(d, v3.mul(fr.z, v3.dot(d, fr.z)));
        const to = o.invert ? (v3.len(flat) > 1e-9 ? v3.mul(v3.norm(flat), total) : d) : v3.mul(fr.z, total);
        return v3.add(s.pts[0], v3.lerp(d, to, k * Math.min(1, total / all + 0.5)));
      });
      keepLength(s.pts, s.lengths);
    } else if (o.tool === 'WEIGHT') {
      const k = s.pts.map((_, i) => held(s, i) * strength);
      if (!k.some((x) => x > 0)) continue;
      start(s);
      const target = o.invert ? 0 : o.weight;
      s.w = s.w.map((w, i) => Math.round((w + (target - w) * k[i]) * 1e4) / 1e4);
    } else if (o.tool === 'DELETE') {
      if (!s.pts.some((p) => near(p) < 1)) continue;
      start(s);
      s.gone = true;
    }
  }
}

/** New strands on the skin around where the brush touches it, like the hair beside them (`others`) or straight out. `place` puts them on their side. */
function addStrands(o, list, others, hit, place, touched, mesh, surface, system, reach) {
  const tree = surface.tree ??= triTree(mesh.verts, mesh.faces);
  const n = Math.max(1, system.hairSegments);
  const side = v3.norm(v3.cross(hit.normal, Math.abs(hit.normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const up = v3.cross(hit.normal, side);
  const r = reach ?? 0.1;
  for (let i = 0; i < Math.max(1, o.count); i++) {
    // Spread evenly over the brush, turned differently by how much hair there is: the same strokes give the same hair.
    const a = i * 2.399963 + others.length * 0.7 + i;
    const d = r * Math.sqrt((i + 0.5) / Math.max(1, o.count)) * (o.count > 1 ? 1 : 0);
    const c = tree.closest(place(v3.add(hit.point, v3.add(v3.mul(side, Math.cos(a) * d), v3.mul(up, Math.sin(a) * d)))));
    const root = { f: c.face, t: 0, b: c.weights };
    const face = mesh.faces[c.face];
    for (let t = 0; t + 2 < face.length; t++) if (face[t + 1] === c.verts[1] && face[t + 2] === c.verts[2]) root.t = t;
    const fr = frameOf(mesh.verts, face, root.t, root.b);
    let pts = null;
    if (o.interpolate && others.length) {
      // The nearest three, the nearer the more, each as it stands in its own frame.
      const best = others.map((s) => ({ s, d: v3.dist(s.pts[0], fr.at) })).sort((x, y) => x.d - y.d).slice(0, 3);
      const shares = best.map((b) => 1 / (b.d + 1e-6));
      const sum = shares.reduce((x, y) => x + y, 0);
      // What stands out of the skin there stands out of it here; what lies along it keeps its way.
      const laid = best.map(({ s }) => { const p = respace(s.pts, n + 1); const out = s.root ? frameOf(mesh.verts, mesh.faces[s.root.f], s.root.t, s.root.b).z : fr.z; return p.map((q) => { const e = v3.sub(q, p[0]); const high = v3.dot(e, out); return v3.add(v3.sub(e, v3.mul(out, high)), v3.mul(fr.z, high)); }); });
      pts = Array.from({ length: n + 1 }, (_, k) => v3.add(fr.at, laid.reduce((v, shape, j) => v3.add(v, v3.mul(shape[k], shares[j] / sum)), [0, 0, 0])));
      if (o.addLength > 0) { const l = lengthsOf(pts); const all = l.reduce((x, y) => x + y, 0); if (all > 1e-9) pts = pts.map((p) => v3.add(fr.at, v3.mul(v3.sub(p, fr.at), o.addLength / all))); }
    } else { const length = o.addLength > 0 ? o.addLength : system.hairLength; pts = Array.from({ length: n + 1 }, (_, k) => v3.add(fr.at, v3.mul(fr.z, (length * k) / n))); }
    const made = { pts, w: Array(n + 1).fill(1), root: { ...root, b: round(root.b) }, old: null };
    list.push(made);
    touched.add(made);
  }
}

/** Gives every strand `keys` points. */
export function rekeyHair(doc, obj, system, keys) {
  const count = Math.max(2, Math.round(keys));
  const laid = localStrands(doc, obj, system);
  const list = system.hair.strands.map((s, i) => laid[i] && { pts: respace(laid[i], count), w: Array.from({ length: count }, (_, k) => { const at = (k / (count - 1)) * ((s.w?.length ?? 1) - 1); const a = Math.floor(at); return s.w ? s.w[a] + ((s.w[a + 1] ?? s.w[a]) - s.w[a]) * (at - a) : 1; }), root: s }).filter(Boolean);
  system.hair = { ...system.hair, strands: storeStrands(ground(doc, obj), list, system.hair.loose ? worldMatrix(doc, obj) : null) };
  system.hairSegments = count - 1;
}

/** Copies the strands of one side of X = 0 to the other, in place of what is there. `from`: 1 for the +X side. */
export function mirrorHair(doc, obj, system, from = 1) {
  const mesh = ground(doc, obj);
  const laid = localStrands(doc, obj, system);
  const kept = system.hair.strands.filter((_, i) => laid[i] && laid[i][0][0] * from > -1e-9);
  const copies = system.hair.strands.map((s, i) => (laid[i] && laid[i][0][0] * from > 1e-6 ? { pts: laid[i].map((p) => [-p[0], p[1], p[2]]), w: [...(s.w ?? laid[i].map(() => 1))], root: null } : null)).filter(Boolean);
  system.hair = { ...system.hair, strands: [...kept, ...storeStrands(mesh, copies, system.hair.loose ? worldMatrix(doc, obj) : null)] };
}
