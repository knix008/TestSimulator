// The second building site behind the start page: a street where timber houses are put up one after
// another. A slab, a frame of studs, rafters, walls, roof boards, a garden. Metres, y up.
import * as THREE from './vendor/three/three.module.js';

const [ROUND, BAY, OUT] = [54, 1.25, 0.55];
const WALLS = [0xf1ead9, 0xc9714d, 0x8fb0b8, 0xe3c07c, 0xa9bd93, 0xd8d3ca];
const ROOFS = [0x7d4436, 0x4c5a68, 0x8d5a38, 0x3f5750];
/** Houses: x, z, turned, storeys, width, depth. The street runs along x at z = 15. */
const HOUSES = [
  [-46, 0, 0, 1, 12.5, 8], [-25, -1, 0, 2, 10, 8], [-4, 0, 0, 1, 12.5, 9], [17, -1, 0, 2, 11.25, 8], [39, 0, 0, 1, 12.5, 8],
  [-36, -25, 1, 2, 10, 8], [-14, -26, 0, 1, 12.5, 8], [9, -26, 0, 2, 10, 8], [31, -25, 1, 1, 11.25, 8],
  [-34, 31, 0, 1, 12.5, 8], [-10, 32, 0, 2, 10, 8],
];
const clamp = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const NONE = new THREE.Matrix4().makeScale(0, 0, 0);
const M = new THREE.Matrix4();
const [P, Q, S, UP, A, B] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0), new THREE.Vector3(), new THREE.Vector3()];

export class Village {
  /** `site` lends its materials and its ways to make boxes and bars. */
  constructor(site) {
    this.site = site;
    this.group = new THREE.Group();
    this.box = (m, w, h, d, x, y, z, to = this.group) => site.box(m, w, h, d, x, y, z, to);
    this.many = (g, m, n, to = this.group) => site.many(g, m, n, to);
    this.land();
    this.houses = HOUSES.map((h, i) => this.house(h, i));
    this.crane();
    this.lorries = [site.lorry(0, 12.6, 0, 0xc2452f, 0xa58156, this.group), site.lorry(0, 17.4, Math.PI, 0x2f6fb5, 0x9aa1aa, this.group)];
  }

  land() {
    const { site } = this;
    const flat = (m, w, d, x, y, z) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); o.rotation.x = -Math.PI / 2; o.position.set(x, y, z); o.receiveShadow = true; this.group.add(o); };
    flat(site.mat('road', 0x5c636c), 1600, 9, 0, 0.05, 15);
    for (const z of [9.4, 20.6]) flat(site.mat('walkway', 0xd9d2c4), 1600, 1.8, 0, 0.06, z);
    const dash = this.many(new THREE.BoxGeometry(2.4, 0.04, 0.2), site.mat('mark', 0xf3f0e6), 70);
    for (let i = 0; i < 70; i++) dash.setMatrixAt(i, M.makeTranslation(-175 + i * 5, 0.09, 15));
    let s = 41;
    const dice = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    // Hills far off, finished houses between, trees everywhere but where the builders and the eye are.
    const hill = this.many(new THREE.IcosahedronGeometry(1, 3), site.mat('hill', 0x86a873), 16);
    for (let i = 0; i < 16; i++) { const a = Math.PI * (0.62 + (i / 15) * 1.76); const far = 190 + dice() * 70; const w = 48 + dice() * 40; hill.setMatrixAt(i, M.compose(P.set(Math.sin(a) * far, -4, Math.cos(a) * far), Q.identity(), S.set(w, 16 + dice() * 24, w))); }
    const spots = [];
    for (let x = -170; x <= 170; x += 21) for (const z of [-76, -52, 31, 55, 79]) { if ((z === 31 && Math.abs(x) < 66) || (z > 30 && x > -12 && x < 120)) continue; spots.push([x + dice() * 7, z + dice() * 6]); }
    const body = this.many(new THREE.BoxGeometry(1, 1, 1), site.mat('homes', 0xffffff), spots.length);
    const cap = this.many(gable(), site.mat('caps', 0xffffff), spots.length);
    const c = new THREE.Color();
    spots.forEach(([x, z], i) => {
      const [w, h, d] = [9 + dice() * 4, 3 + Math.round(dice()) * 2.8, 7 + dice() * 2];
      body.setMatrixAt(i, M.compose(P.set(x, h / 2, z), Q.identity(), S.set(w, h, d))); body.setColorAt(i, c.set(WALLS[Math.floor(dice() * WALLS.length)]));
      cap.setMatrixAt(i, M.compose(P.set(x, h, z), Q.identity(), S.set(w + 1, 2.8, d + 1))); cap.setColorAt(i, c.set(ROOFS[Math.floor(dice() * ROOFS.length)]));
    });
    const wood = [];
    const free = (x, z) => Math.abs(z - 15) > 7.5 && !HOUSES.some((h) => Math.abs(x - h[0]) < 9.5 && Math.abs(z - h[1]) < 9) && !spots.some((h) => Math.abs(x - h[0]) < 8 && Math.abs(z - h[1]) < 7);
    while (wood.length < 170) { const [x, z] = [(dice() - 0.5) * 340, -92 + dice() * 180]; if (free(x, z) && (Math.abs(x) > 60 || z < -12 || dice() < 0.25) && !(z > 20 && x > 4 && x < 80)) wood.push([x, z]); }
    const leaf = this.many(new THREE.IcosahedronGeometry(1.9, 1), site.mat('leaf', 0x6f9f57), wood.length);
    const stem = this.many(new THREE.CylinderGeometry(0.18, 0.24, 2.4, 6), site.mat('stem', 0x7b5b3e), wood.length);
    wood.forEach(([x, z], i) => { const k = 0.7 + dice() * 0.8; stem.setMatrixAt(i, M.makeTranslation(x, 1.2, z)); leaf.setMatrixAt(i, M.compose(P.set(x, 3.4 + k * 0.4, z), Q.identity(), S.set(k, k * 1.25, k))); });
  }

  house([x, z, turned, storeys, W, D], n) {
    const { site } = this;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (turned) g.rotation.y = Math.PI / 2;
    this.group.add(g);
    const high = storeys * 3 + 0.25;
    const rise = 3.1;
    const timber = site.mat('timber', 0xe0b36e, { roughness: 0.7 });
    const wall = site.mat(`skin${n % WALLS.length}`, WALLS[n % WALLS.length]);
    const tile = site.mat(`tile${n % ROOFS.length}`, ROOFS[n % ROOFS.length], { roughness: 0.75 });
    const [w, d] = [W / 2, D / 2];
    const slab = this.box(site.mat('concrete', 0xc9c6be), W + 0.8, 0.25, D + 0.8, 0, 0, 0, g);
    // Studs all round, a beam over each storey.
    const posts = [];
    for (let i = 0; i <= Math.round(W / BAY); i++) for (const v of [-d, d]) posts.push([-w + i * BAY, v]);
    for (let i = 1; i < Math.round(D / BAY); i++) for (const u of [-w, w]) posts.push([u, -d + (i * D) / Math.round(D / BAY)]);
    posts.sort((a, b) => a[0] + a[1] - b[0] - b[1]);
    const cube = new THREE.BoxGeometry(1, 1, 1);
    const studs = this.many(cube, timber, posts.length * storeys, g);
    const beams = this.many(cube, timber, 4 * storeys, g);
    const pairs = Math.round(W / BAY) + 1;
    const rafters = this.many(cube, timber, pairs * 2 + 1, g);
    // Walls come as boards two bays wide, each second one with a window.
    const boards = [];
    for (let k = 0; k < storeys; k++) for (const [long, off, side] of [[W, d, 0], [W, -d, 0], [D, w, 1], [D, -w, 1]]) { const c = Math.round(long / 2.5); for (let i = 0; i < c; i++) boards.push({ k, side, wide: long / c, at: -long / 2 + (long / c) * (i + 0.5), off: off + Math.sign(off) * 0.12, door: !k && !side && off > 0 && i === Math.floor(c / 2), pane: (i + k + n) % 2 === 0 }); }
    const skins = this.many(cube, wall, boards.length, g);
    const panes = this.many(cube, site.mat('glass', 0x9ed3e6, { roughness: 0.2, metalness: 0.12, emissive: 0xffc874, emissiveIntensity: 0 }), boards.length, g);
    const frames = this.many(cube, site.mat('sill', 0xf0ece2, { roughness: 0.5 }), boards.length, g);
    const door = this.box(site.mat('door', 0x7a3f2a), 1.1, 2.2, 0.14, boards.find((b) => b.door)?.at ?? 0, 0.25, d + 0.24, g);
    const ends = [-1, 1].map((s) => { const m = new THREE.Mesh(triangle(D, rise), wall); m.position.set(s * (w + 0.1), high, 0); m.rotation.y = Math.PI / 2; m.castShadow = true; g.add(m); return m; });
    const strips = this.many(cube, tile, 16, g);
    const flue = this.box(site.mat('brick', 0xb5634a), 0.8, 2.2, 0.8, w * 0.55, high + 1.7, -1.1, g);
    const porch = this.box(site.mat('timber'), 2.6, 0.16, 1.6, door.position.x, 2.75, d + 0.9, g);
    const green = this.many(new THREE.IcosahedronGeometry(1, 1), site.mat('hedge', 0x5d8f4c), 7, g);
    return { g, W, D, w, d, high, rise, storeys, slab, posts, studs, beams, pairs, rafters, boards, skins, panes, frames, door, ends, strips, flue, porch, green, shift: ((n * 0.382) % 1) * ROUND };
  }

  /** A bar of an instanced mesh from one point to another, `g` of its length grown. */
  bar(o, i, a, b, thick, g) {
    if (g <= 0) { o.setMatrixAt(i, NONE); return; }
    A.set(...a); B.set(...b).sub(A);
    const l = B.length() * g;
    Q.setFromUnitVectors(UP, B.normalize());
    o.setMatrixAt(i, M.compose(P.copy(A).addScaledVector(B, l / 2), Q, S.set(thick, l, thick)));
  }

  /** One house `t` seconds into its round: up in forty, lived in for ten, gone in the last ones. */
  raise(h, t) {
    const gone = 1 - ease((t - ROUND + 3) / 2.6);
    h.g.scale.setScalar(Math.max(0.001, gone));
    const { W, D, w, d, high, rise } = h;
    h.slab.scale.set(ease(t / 2.5), 1, ease(t / 2.5));
    const all = h.posts.length;
    const each = 9 / h.storeys;
    h.posts.forEach(([x, z], i) => { for (let k = 0; k < h.storeys; k++) this.bar(h.studs, i + k * all, [x, 0.25 + k * 3, z], [x, 3.2 + k * 3, z], 0.17, ease((t - 2.5 - k * each - (i / all) * each * 0.8) / 0.9)); });
    for (let k = 0; k < h.storeys; k++) [[[-w, -d], [w, -d]], [[w, -d], [w, d]], [[w, d], [-w, d]], [[-w, d], [-w, -d]]].forEach(([a, b], i) => this.bar(h.beams, k * 4 + i, [a[0], 3.15 + k * 3, a[1]], [b[0], 3.15 + k * 3, b[1]], 0.24, ease((t - 2.5 - each * (k + 0.75) - i * 0.25) / 1)));
    const [ed, ey] = [d + OUT, high - (rise * OUT) / d];
    for (let i = 0; i < h.pairs; i++) for (const s of [0, 1]) this.bar(h.rafters, i * 2 + s, [-w + (i * W) / (h.pairs - 1), ey, s ? ed : -ed], [-w + (i * W) / (h.pairs - 1), high + rise, 0], 0.18, ease((t - 12.5 - (i / h.pairs) * 5) / 1.3));
    this.bar(h.rafters, h.pairs * 2, [-w - 0.3, high + rise, 0], [w + 0.3, high + rise, 0], 0.24, ease((t - 17.5) / 1.5));
    h.boards.forEach((b, i) => {
      const from = 18 + (i / h.boards.length) * 9;
      const g = ease((t - from) / 1.2);
      const hide = () => { h.panes.setMatrixAt(i, NONE); h.frames.setMatrixAt(i, NONE); };
      if (g <= 0) { h.skins.setMatrixAt(i, NONE); hide(); return; }
      const y = 0.25 + b.k * 3;
      const set = (o, wide, tall, thick, up, more) => o.setMatrixAt(i, M.compose(b.side ? P.set(b.off + Math.sign(b.off) * more, up, b.at) : P.set(b.at, up, b.off + Math.sign(b.off) * more), Q.identity(), b.side ? S.set(thick, tall, wide) : S.set(wide, tall, thick)));
      set(h.skins, b.wide, 3 * g, 0.14, y + 1.5 * g, 0);
      const v = ease((t - from - 2) / 0.9);
      if (!b.pane || b.door || v <= 0) { hide(); return; }
      set(h.frames, 1.5 * v, 1.55 * v, 0.1, y + 1.6, 0.05); set(h.panes, 1.24 * v, 1.28 * v, 0.1, y + 1.6, 0.09);
    });
    const shown = (o, from, long = 1) => { const g = ease((t - from) / long); o.visible = g > 0; return g; };
    h.ends.forEach((e, i) => { e.scale.y = Math.max(0.001, shown(e, 26 + i * 0.6)); });
    h.door.scale.y = Math.max(0.001, shown(h.door, 28)); h.door.position.y = 0.25 + 1.1 * h.door.scale.y;
    // The roof is closed from the eaves up, each strip lowered onto the rafters.
    const slope = Math.hypot(ed, high + rise - ey);
    const tilt = Math.atan2(high + rise - ey, ed);
    for (let i = 0; i < 16; i++) {
      const [s, k] = [i % 2 ? 1 : -1, i >> 1];
      const g = ease((t - 28.5 - k * 0.95 - (i % 2) * 0.4) / 1.3);
      if (g <= 0) { h.strips.setMatrixAt(i, NONE); continue; }
      const f = (k + 0.5) / 8;
      Q.setFromAxisAngle(A.set(1, 0, 0), s * tilt);
      h.strips.setMatrixAt(i, M.compose(P.set(0, ey + (high + rise - ey) * f + 0.2 + (1 - g) * 6, s * ed * (1 - f)), Q, S.set((W + 1.3) * (0.3 + 0.7 * g), 0.16, slope / 8 + 0.06)));
    }
    h.flue.scale.y = Math.max(0.001, shown(h.flue, 37)); h.porch.scale.x = Math.max(0.001, shown(h.porch, 38));
    for (let i = 0; i < 7; i++) { const g = ease((t - 39 - i * 0.35) / 1); if (g <= 0) h.green.setMatrixAt(i, NONE); else { const k = (0.55 + (i % 3) * 0.16) * g; h.green.setMatrixAt(i, M.compose(P.set(-w + i * (W / 6), k * 0.7, d + (i === 3 ? 4 : 2.6)), Q.identity(), S.set(k * 1.2, k, k))); } }
    for (const o of [h.studs, h.beams, h.rafters, h.skins, h.panes, h.frames, h.strips, h.green]) o.instanceMatrix.needsUpdate = true;
  }

  /** A mobile crane on the street with a bundle of timber. */
  crane() {
    const { site } = this;
    const c = this.lift = new THREE.Group();
    const yellow = site.mat('yellow', 0xf2b32e, { roughness: 0.5 });
    const dark = site.mat('dark', 0x4a515a);
    this.box(yellow, 9, 1.1, 2.6, 0, 0.8, 0, c);
    this.box(site.mat('cab', 0xfafafa, { roughness: 0.4 }), 1.9, 1.7, 2.5, 3.6, 1.9, 0, c);
    this.box(site.mat('pane', 0x2b3b49, { roughness: 0.2 }), 0.1, 0.9, 2.1, 4.58, 2.4, 0, c);
    const wheel = this.many(new THREE.CylinderGeometry(0.6, 0.6, 0.5, 14), site.mat('tyre', 0x23272c), 8, c);
    [3.2, 1.4, -1.6, -3.2].forEach((x, i) => [1.15, -1.15].forEach((z, k) => wheel.setMatrixAt(i * 2 + k, M.makeRotationX(Math.PI / 2).setPosition(x, 0.6, z))));
    for (const [x, z] of [[4, 2.6], [4, -2.6], [-4, 2.6], [-4, -2.6]]) this.box(dark, 0.7, 0.9, 0.7, x, 0, z, c);
    const t = this.turn = new THREE.Group();
    t.position.set(-1.6, 1.9, 0);
    c.add(t);
    this.box(yellow, 3.4, 1.6, 2.4, -0.4, 0, 0, t);
    this.box(dark, 1.3, 1.5, 2.4, -2.5, 0, 0, t);
    this.reach = 21;
    const boom = [[0, 1.2, 0], [this.reach, 19, 0]];
    site.bars(yellow, [[boom[0], [this.reach * 0.55, 11, 0]]], 1, t);
    site.bars(site.mat('jib', 0xffd36a, { roughness: 0.5 }), [boom], 0.62, t);
    this.rope = this.box(dark, 0.09, 1, 0.09, this.reach, 0, 0, t);
    const load = this.load = new THREE.Group();
    t.add(load);
    for (let i = 0; i < 6; i++) this.box(site.mat('timber'), 5.6, 0.28, 0.34, 0, -2.6 + Math.floor(i / 3) * 0.3, (i % 3) * 0.38 - 0.38, load);
    site.bars(dark, [[[0, 0, 0], [-2.2, -1.9, 0]], [[0, 0, 0], [2.2, -1.9, 0]]], 0.07, load);
    c.position.set(6, 0, 11.6);
    this.group.add(c);
  }

  /** Everything where it belongs at a moment. */
  place(t) {
    for (const h of this.houses) this.raise(h, (t + h.shift) % ROUND);
    this.turn.rotation.y = 1.45 + Math.sin(t * 0.16) * 0.95;
    const drop = 10 + Math.sin(t * 0.31) * 3.6;
    this.rope.scale.y = drop; this.rope.position.set(this.reach, 19 - drop / 2, 0);
    this.load.position.set(this.reach, 19 - drop, 0); this.load.rotation.y = Math.sin(t * 0.21) * 0.6;
    // The near lane is kept free by the crane: lorries wait their turn behind it.
    this.lorries[0].position.set(-170 + ((t * 6 + 40) % 150), 0, 12.6);
    this.lorries[1].position.set(170 - ((t * 7 + 60) % 340), 0, 17.6);
  }
}

/** A gable end `wide` across and `rise` high, standing in the xy plane. */
function triangle(wide, rise) {
  const s = new THREE.Shape([new THREE.Vector2(-wide / 2, 0), new THREE.Vector2(wide / 2, 0), new THREE.Vector2(0, rise)]);
  return new THREE.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: false }).translate(0, 0, -0.07);
}
/** A ridge roof over the unit square, one high, its ridge along x. */
function gable() {
  const s = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]);
  return new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(Math.PI / 2);
}
