// What the moving backgrounds of the start page are put together from (scenes.js): pieces that arrive
// one after another, stand for a while and go again, and things that never stop moving. Metres, y up.
import * as THREE from './vendor/three/three.module.js';

const clamp = (v) => Math.max(0, Math.min(1, v));
export const ease = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };
/** The same numbers every time: a place looks as it did yesterday. */
export const dice = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

const SHAPES = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  tube: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 20),
  taper: () => new THREE.CylinderGeometry(0.36, 0.5, 1, 20),
  cone: () => new THREE.ConeGeometry(0.5, 1, 18),
  ball: () => new THREE.IcosahedronGeometry(0.5, 2),
  leaf: () => new THREE.IcosahedronGeometry(0.5, 1),
  bowl: () => new THREE.SphereGeometry(0.5, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2),
  roof: () => prism([[-0.5, -0.5], [0.5, -0.5], [0, 0.5]]),
  shed: () => prism([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]]),
  hull: () => new THREE.ExtrudeGeometry(new THREE.Shape([[-0.5, -0.5], [0.34, -0.5], [0.5, 0], [0.34, 0.5], [-0.5, 0.5]].map((p) => new THREE.Vector2(...p))), { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5).rotateX(Math.PI / 2),
  /** Half of a unit square's plane; `skew` lays it into any triangle. */
  facet: () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)); g.computeVertexNormals(); return g; },
};
/** An outline in the zy plane drawn out along x: roofs and sheds with their ridge along x. */
function prism(points) {
  return new THREE.ExtrudeGeometry(new THREE.Shape(points.map((p) => new THREE.Vector2(...p))), { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(Math.PI / 2);
}

const [M, P, Q, S, UP, A, E] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0), new THREE.Vector3(), new THREE.Euler()];

export class Kit {
  /** `round`: seconds from the empty ground to the empty ground again. */
  constructor(site, round = 50) {
    this.site = site;
    this.round = round;
    this.group = new THREE.Group();
    this.sets = new Map();
    this.shapes = {};
    this.movers = [];
  }

  /** A colour as a material; the same one for every scene that asks for it. */
  mat(color, more = {}) { return color === 'glass' ? this.site.mat('glass') : this.site.mat(`k${color}${Object.values(more).join()}`, color, more); }
  /** One piece. `from`: the second it arrives, nothing: always there. `how`: drop, rise (grows from its
   *  foot), pop (from its middle), slide (from `far` metres along x or z). */
  piece(shape, color, [x, y, z], size, from, { how = 'drop', turn = null, long = 1.5, far = 9, along = null, more } = {}) {
    const key = `${shape}|${color}|${from === undefined}`;
    let set = this.sets.get(key);
    if (!set) this.sets.set(key, set = { shape, mat: this.mat(color, more), list: [], still: from === undefined });
    const q = turn instanceof THREE.Quaternion ? turn : turn ? new THREE.Quaternion().setFromEuler(E.set(...turn)) : null;
    set.list.push({ p: [x, y, z], s: size, q, from, how, long, far, along, g: -1 });
  }
  /** A box standing on `y`. */
  box(color, x, y, z, w, h, d, from, o) { this.piece('box', color, [x, y + h / 2, z], [w, h, d], from, o); }
  tube(color, x, y, z, r, h, from, o) { this.piece('tube', color, [x, y + h / 2, z], [r * 2, h, r * 2], from, o); }
  /** A bar from one point to another; it grows from the first. */
  bar(color, a, b, thick, from, o = {}) {
    A.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const l = A.length();
    this.piece(o.shape ?? 'box', color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [thick, l, thick], from, { how: 'rise', ...o, turn: new THREE.Quaternion().setFromUnitVectors(UP, A.normalize()) });
  }
  /** A flat triangle through three points. */
  facet(color, a, b, c, from, o = {}) {
    const [u, v] = [new THREE.Vector3(...b).sub(A.set(...a)), new THREE.Vector3(...c).sub(A)];
    const basis = new THREE.Matrix4().makeBasis(u, v, new THREE.Vector3().crossVectors(u, v).normalize()).setPosition(...a);
    this.piece('facet', color, [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], [1, 1, 1], from, { how: 'pop', more: { side: THREE.DoubleSide }, ...o });
    this.sets.get(`facet|${color}|${from === undefined}`).list.at(-1).basis = basis;
  }

  /** Something with a life of its own: `step(object, seconds, second of the round)`. */
  mover(object, step) { this.group.add(object); this.movers.push([object, step]); return object; }
  /** A small body of still boxes to be moved about: [colour, x, y, z, w, h, d, shape]. */
  body(parts) {
    const g = new THREE.Group();
    for (const [color, x, y, z, w, h, d, shape = 'box'] of parts) { const m = new THREE.Mesh(this.shape(shape), this.mat(color)); m.position.set(x, y + h / 2, z); m.scale.set(w, h, d); m.castShadow = m.receiveShadow = true; g.add(m); }
    return g;
  }
  shape(name) { return this.shapes[name] ??= SHAPES[name](); }

  plane(color, w, d, x, y, z, more) { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.mat(color, more)); o.rotation.x = -Math.PI / 2; o.position.set(x, y, z); o.receiveShadow = true; this.group.add(o); return o; }
  /** Water that rises and falls in facets. */
  water(w, d, x, y, z, { color = 0x4d9cc4, high = 0.45, step = 7 } = {}) {
    const g = new THREE.PlaneGeometry(w, d, Math.round(w / step), Math.round(d / step)).rotateX(-Math.PI / 2);
    const o = new THREE.Mesh(g, this.mat(color, { flatShading: true, roughness: 0.35 }));
    o.position.set(x, y, z); o.receiveShadow = true;
    const at = g.attributes.position;
    return this.mover(o, (_, t) => { for (let i = 0; i < at.count; i++) { const [a, b] = [at.getX(i), at.getZ(i)]; at.setY(i, (Math.sin(a * 0.21 + t * 0.9) + Math.sin(b * 0.27 - t * 0.7 + a * 0.08)) * high * 0.5); } at.needsUpdate = true; });
  }
  /** Trees at places [x, z, size]. */
  trees(spots, { leaf = 0x6f9f57, pine = false, snow = false } = {}) {
    for (const [x, z, k = 1] of spots) {
      this.piece('tube', 0x7b5b3e, [x, k * 1.1, z], [0.45 * k, 2.2 * k, 0.45 * k]);
      if (pine) for (let i = 0; i < 3; i++) this.piece('cone', snow && i ? 0xf2f6fa : leaf, [x, (2.7 + i * 1.5) * k, z], [(4.2 - i) * k, 2.6 * k, (4.2 - i) * k]);
      else this.piece('leaf', leaf, [x, 3.7 * k, z], [3.8 * k, 4.4 * k, 3.8 * k]);
    }
  }
  /** Trees strewn about a field, off the places `taken(x, z)` and out of the way of the eye. */
  wood(n, wide, taken, o = {}) {
    const d = dice(o.seed ?? 91);
    const spots = [];
    for (let i = 0; i < n * 12 && spots.length < n; i++) { const [x, z] = [(d() - 0.5) * wide * 2, (d() - 0.62) * wide * 1.7]; if (!taken(x, z) && !(x > 0 && z > 8 && Math.abs(Math.atan2(x, z) - 0.62) < 0.55 && Math.hypot(x, z) > 24)) spots.push([x, z, 0.75 + d() * 0.8]); }
    this.trees(spots, o);
  }
  hills(color, far = 215, o = {}) {
    const d = dice(o.seed ?? 17);
    for (let i = 0; i < 14; i++) { const a = Math.PI * (0.66 + (i / 13) * 1.62); const r = far + d() * 60; const w = 95 + d() * 75; this.piece('ball', color, [Math.sin(a) * r, -5, Math.cos(a) * r], [w, (o.high ?? 44) * (0.6 + d() * 0.9), w]); }
  }
  /** Houses of a town far off. */
  town(spots, tones = [0xe9e4d8, 0xd9dee6, 0xe0c9b4, 0xcfd9d2], o = {}) {
    const d = dice(o.seed ?? 33);
    for (const [x, z] of spots) { const h = (o.high ?? 12) * (0.5 + d() ** 2 * 1.6); this.box(tones[Math.floor(d() * tones.length)], x, 0, z, 10 + d() * 6, h, 9 + d() * 6); }
  }
  /** A tower crane that swings to and fro over what is built. */
  crane(x, z, high, reach, { phase = 0, swing = 0.9, look = 0, color = 0xf2b32e, y = 0, load = [0xb4502f, 6, 0.8, 1] } = {}) {
    const n = Math.ceil(high / 3.2);
    const h = high / n;
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) this.bar(color, [x + a, y, z + b], [x + a, y + high, z + b], 0.24);
    for (let i = 0; i < n; i++) for (const [a, b, c, d] of [[1, 1, -1, 1], [-1, 1, -1, -1], [-1, -1, 1, -1], [1, -1, 1, 1]]) this.bar(color, [x + a, y + i * h, z + b], [x + c, y + (i + 1) * h, z + d], 0.14);
    const top = new THREE.Group();
    top.position.set(x, y + high, z);
    const bars = [[[0, 0, 0.7], [reach, 0, 0.7]], [[0, 0, -0.7], [reach, 0, -0.7]], [[0, 1.6, 0], [reach - 1, 1.4, 0]], [[0, 0, 0], [0, 6, 0]], [[0, 6, 0], [reach * 0.7, 1.5, 0]], [[0, 6, 0], [-9, 0, 0]], [[0, 0, 0.7], [-10, 0, 0.7]], [[0, 0, -0.7], [-10, 0, -0.7]]];
    for (let i = 0; i < reach - 2; i += 2.4) bars.push([[i, 0, 0.7], [i + 1.2, 1.6, 0]], [[i + 1.2, 1.6, 0], [i + 2.4, 0, -0.7]]);
    this.site.bars(this.mat(color), bars, 0.2, top);
    top.add(this.body([[0x8d929a, -9, -2, 0, 2.4, 2.2, 1.8], [0xfafafa, 1.4, -2, 1.5, 1.6, 1.9, 1.5]]));
    const rope = this.body([[0x4a515a, 0, -1, 0, 0.1, 1, 0.1]]);
    const hung = this.body([[load[0], 0, -load[2] - 0.2, 0, load[1], load[2], load[3]]]);
    top.add(rope, hung);
    return this.mover(top, (g, t) => {
      g.rotation.y = look + Math.sin(t * 0.17 + phase) * swing;
      const out = reach * (0.6 + Math.sin(t * 0.29 + phase) * 0.28);
      const drop = Math.min(high * 0.5, 9 + Math.sin(t * 0.37 + phase) * 5);
      rope.position.x = out; rope.scale.y = drop;
      hung.position.set(out, -drop, 0); hung.rotation.y = Math.sin(t * 0.23) * 0.5;
    });
  }
  /** Something that goes along a line and begins again: `body`, from, to, metres a second. */
  along(body, a, b, speed, late = 0, seen = null) {
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    body.rotation.y = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
    return this.mover(body, (o, t, T) => { const f = (((t * speed + late) % l) + l) % l / l; o.position.set(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f); if (seen) o.visible = T > seen[0] && T < seen[1]; });
  }
  car(color) { return this.body([[color, 0, 0.35, 0, 4.2, 0.9, 1.8], [0x2b3b49, -0.2, 1.2, 0, 2.2, 0.75, 1.6]]); }
  /** Smoke or steam: balls that rise, grow and vanish. */
  smoke(x, y, z, { color = 0xf4f4f2, size = 3, high = 16, seen = null } = {}) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(this.shape('leaf'), this.mat(color)); g.add(m); }
    this.mover(g, (o, t, T) => { o.visible = !seen || (T > seen[0] && T < seen[1]); o.children.forEach((m, i) => { const f = (t * 0.09 + i / 6) % 1; m.position.set(f * f * 7, f * high, -f * 2); m.scale.setScalar(Math.max(0.001, size * Math.sin(Math.PI * Math.min(1, f * 1.02)) * (0.5 + f))); }); });
  }

  /** Every kind of piece becomes one mesh. */
  finish() {
    for (const set of this.sets.values()) {
      const o = set.mesh = new THREE.InstancedMesh(this.shape(set.shape), set.mat, set.list.length);
      o.castShadow = !this.flat && set.shape !== 'facet';
      o.receiveShadow = true;
      o.frustumCulled = false;
      this.group.add(o);
      if (set.still) set.list.forEach((p, i) => o.setMatrixAt(i, this.at(p, 1)));
    }
    this.high = Math.max(1, ...[...this.sets.values()].filter((s) => !s.still).flatMap((s) => s.list.map((p) => p.p[1])));
    return this;
  }
  /** Where a piece is when `g` of its way is done. */
  at(p, g) {
    if (g <= 0) return M.makeScale(0, 0, 0);
    const [x, y, z] = p.p;
    if (p.basis) { M.makeTranslation(x, y, z).scale(S.setScalar(g)).multiply(T.makeTranslation(-x, -y, -z)).multiply(p.basis); return M; }
    if (p.q) Q.copy(p.q); else Q.identity();
    P.set(x, y, z);
    S.set(...p.s);
    if (p.how === 'rise') { P.addScaledVector(A.set(0, 1, 0).applyQuaternion(Q), (-p.s[1] / 2) * (1 - g)); S.y *= g; }
    else if (p.how === 'pop') S.multiplyScalar(g);
    else if (p.how === 'slide') { P.x += (p.along?.[0] ?? 1) * p.far * (1 - g); P.z += (p.along?.[1] ?? 0) * p.far * (1 - g); S.multiplyScalar(0.4 + 0.6 * g); }
    else { P.y += p.far * (1 - g); S.multiplyScalar(0.4 + 0.6 * g); }
    return M.compose(P, Q, S);
  }
  /** The scene at a moment. Only pieces that are on their way are worked out. */
  place(t) {
    const T0 = t % this.round;
    const end = this.round - 5;
    for (const set of this.sets.values()) {
      if (set.still) continue;
      let moved = false;
      set.list.forEach((p, i) => {
        // What stands highest goes first.
        const g = T0 < end ? ease((T0 - p.from) / p.long) : 1 - ease((T0 - end - (1 - p.p[1] / this.high) * 2.4) / 1.9);
        if (g === p.g) return;
        p.g = g;
        set.mesh.setMatrixAt(i, this.at(p, g));
        moved = true;
      });
      if (moved) set.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const [o, step] of this.movers) step(o, t, T0);
  }
  /** Gives back what the graphics card holds; shared materials stay. */
  dispose() {
    const kept = new Set(Object.values(this.site.mats));
    this.group.traverse((o) => { o.geometry?.dispose(); if (o.material && !kept.has(o.material)) o.material.dispose(); if (o.isInstancedMesh) o.dispose(); });
  }
}
const T = new THREE.Matrix4();
