// Eighteen of the twenty moving backgrounds of the start page: something is built in each of them, out
// of the pieces of kit.js. The tower is in site.js, the timber village in village.js. Metres, y up.
// A scene is seen from the front right: x and z both positive stay low, or empty.
import * as THREE from './vendor/three/three.module.js';
import { Kit, dice, ease } from './kit.js';

const [CONCRETE, STEEL, BRICK, WOOD, WHITE, DARK, GRASS, ASPHALT] = [0xc9c6be, 0x8f9aa8, 0xb5634a, 0xd2a468, 0xf0ece2, 0x4a515a, 0x8fb56b, 0x5c636c];
const TONES = [0xc2452f, 0x2f6fb5, 0x2f8f6b, 0xe0a030, 0xe9edf2, 0x7a5aa6, 0xd9793f];
const TAU = Math.PI * 2;

/** `back`: ground colour, how much of it (the rest is the horizon), how high it lies, fog from and to, a
 *  sky of its own. `eye`: distance, height and the height looked at when seen from afar,
 *  `street` the same from the road where the usual one shows nothing. `side`: a tall
 *  one that stands beside the cards. */
const MAKERS = {
  bridge(site) {
    const k = new Kit(site, 54);
    k.water(420, 420, 0, -3, 0);
    for (const s of [-1, 1]) { k.box(GRASS, s * 125, -6, 0, 120, 6.4, 420); k.box(CONCRETE, s * 66, -4, 0, 4, 12.4, 14); k.box(GRASS, s * 128, 0, 0, 122, 8.3, 15); k.box(ASPHALT, s * 126, 8.3, 0, 122, 0.7, 11); }
    k.wood(60, 150, (x, z) => Math.abs(x) < 74 || Math.abs(z) < 13, { seed: 12 });
    for (const s of [-1, 1]) {
      const x = s * 32;
      k.tube(CONCRETE, x, -4, 0, 7, 4.5, 0, { how: 'rise' });
      for (let i = 0; i < 9; i++) for (const z of [-1, 1]) k.box(WHITE, x, 0.5 + i * 5, z * (6.6 - i * 0.55), 3, 5, 2.4, 1 + i * 1.25, { far: 7 });
      for (const y of [8.4, 26, 44]) k.box(WHITE, x, y, 0, 2.4, 1.8, y < 10 ? 13 : 6, 3 + y / 4);
      // The deck goes out to both sides at once, each piece on its own ropes.
      for (let i = 0; i < 7; i++) for (const e of [-1, 1]) {
        const c = x + e * (2.3 + i * 4.6);
        const from = 13 + i * 2.6;
        k.box(ASPHALT, c, 8, 0, 4.5, 1, 11, from, { far: -10 });
        for (const z of [-1, 1]) { k.box(STEEL, c, 9, z * 5.3, 4.5, 0.8, 0.25, from + 0.9, { how: 'pop' }); if (i) k.bar(0xe9edf2, [x, 26 + i * 2.7, z * 3], [c, 9, z * 5.2], 0.22, from + 1); }
      }
    }
    for (let i = 0; i < 4; i++) k.along(k.car(TONES[i]), [-110, 0.4, i % 2 ? 2.6 : -2.6], [110, 0.4, i % 2 ? 2.6 : -2.6], i % 2 ? 9 : -8, i * 54, [35, 48]).children.forEach((c) => { c.position.y += 8.6; });
    const barge = k.body([[0x3d5a78, 0, -3.4, 0, 20, 2.2, 9, 'hull'], [0xf2b32e, -4, -1.2, 0, 4, 3, 4], [WHITE, 6, -1.2, 0, 3, 3, 4]]);
    site.bars(k.mat(0xf2b32e), [[[-4, 1, 0], [7, 15, 0]], [[-4, 1, 1], [7, 15, 0]], [[7, 15, 0], [7, 6, 0]]], 0.45, barge);
    k.mover(barge, (o, t) => { o.position.set(Math.sin(t * 0.09) * 26, Math.sin(t * 0.8) * 0.25, 19); o.rotation.y = Math.sin(t * 0.09) * 0.2; });
    k.along(k.body([[WHITE, 0, -3.1, 0, 9, 1.8, 3.4, 'hull'], [0xc2452f, -1, -1.3, 0, 3, 1.8, 2.2]]), [16, 0, -190], [8, 0, 190], 7);
    return { kit: k, eye: [122, 36, 14], back: { ground: 0x4d9cc4, much: 0.9, level: -5, fog: [150, 400] } };
  },

  harbour(site) {
    const k = new Kit(site, 52);
    const d = dice(8);
    k.water(460, 240, 0, -3, 128);
    k.box(CONCRETE, 0, -6, -96, 460, 6.3, 208);
    for (let i = 0; i < 46; i++) k.box(DARK, -115 + i * 5, -2, 8.3, 1.4, 2, 0.7);
    // The ship and what is stacked on it.
    k.piece('hull', 0x23405e, [2, 0, 21], [92, 7, 17]); k.piece('hull', 0xb4402f, [2, -3.1, 21], [91, 1.2, 16.6]);
    k.box(WHITE, -36, 3.5, 21, 8, 14, 14); k.box('glass', -31.8, 13.6, 21, 0.4, 2, 12); k.box(0xd9793f, -39, 17.5, 21, 3, 4, 4);
    let n = 0;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 9; x++) for (let z = 0; z < 5; z++) if (y < 3 || d() < 0.6) k.box(TONES[Math.floor(d() * 7)], -24.5 + x * 6.4, 3.5 + y * 2.6, 15.4 + z * 2.8, 6, 2.5, 2.5, 1 + (n++ / 172) * 36, { far: 13 });
    for (let x = 0; x < 13; x++) for (let z = 0; z < 5; z++) for (let y = 0; y < 1 + Math.floor(d() * 4); y++) k.box(TONES[Math.floor(d() * 7)], -58 + x * 9.6, 0.3 + y * 2.6, -30 - z * 7.5, 9, 2.5, 2.8);
    [-20, 4, 27].forEach((x, i) => {
      const g = k.body([...[[-7, -2], [7, -2], [-7, 14], [7, 14]].map(([a, b]) => [0x2f6fb5, a, 0, b - 12, 1.1, 26, 1.1]), [0x2f6fb5, 0, 25, -4, 3, 1.6, 26], [0x2f6fb5, -7, 13, -6, 0.8, 1, 16], [0x2f6fb5, 7, 13, -6, 0.8, 1, 16], [0x2f6fb5, 0, 25, 15, 3, 1.3, 30], [WHITE, 0, 26.6, -10, 5, 3, 5], [0x2f6fb5, 0, 26, 0, 1, 11, 1]]);
      site.bars(k.mat(0x2f6fb5), [[[0, 37, 0], [0, 26, 28]], [[0, 37, 0], [0, 26, -15]]], 0.3, g);
      const box = k.body([[DARK, 0, 24, 0, 2.6, 0.8, 2], [DARK, 0, 12, 0, 0.12, 12, 0.12], [TONES[i], 0, 9.5, 0, 6, 2.5, 2.5]]);
      g.add(box);
      k.mover(g, (o, t) => { o.position.set(x + Math.sin(t * 0.07 + i) * 5, 0.3, 4); const f = Math.sin(t * 0.4 + i * 2); box.position.z = 6 + f * 14; box.children[2].position.y = 10.7 - Math.max(0, f) * -4; });
    });
    for (const i of [0, 1, 2]) k.along(k.body([[WHITE, 3.8, 0.6, 0, 2.2, 2.6, 2.4], [TONES[i], -1.5, 1.2, 0, 7.6, 2.5, 2.4], [DARK, 0, 0.3, 0, 10, 0.6, 2]]), [i % 2 ? 120 : -120, 0.3, -15 - i * 4], [i % 2 ? -120 : 120, 0.3, -15 - i * 4], 8, i * 60);
    k.town(Array.from({ length: 16 }, (_, i) => [-190 + i * 25, -108 - (i % 3) * 18]), undefined, { high: 16 });
    return { kit: k, eye: [128, 46, 10], back: { ground: 0xb9b6ae, much: 0.7, level: -5, fog: [150, 380] } };
  },

  stadium(site) {
    const k = new Kit(site, 52);
    const N = 40;
    k.plane(0xd8d2c4, 170, 140, 0, 0.05, 0);
    k.plane(0x4f9a4a, 62, 40, 0, 0.12, 0);
    for (let i = 0; i < 6; i++) k.plane(0x5cab55, 5.2, 40, -26 + i * 10.4, 0.16, 0);
    for (const [x, z, w, d] of [[0, 20, 62, 0.35], [0, -20, 62, 0.35], [31, 0, 0.35, 40], [-31, 0, 0.35, 40], [0, 0, 0.35, 40]]) k.box(WHITE, x, 0.12, z, w, 0.1, d);
    const at = (a, r) => [Math.sin(a) * (39 + r), Math.cos(a) * (28 + r)];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const wide = (r) => Math.hypot((39 + r) * Math.cos(a), (28 + r) * Math.sin(a)) * (TAU / N) + 0.3;
      // The outline of an ellipse: its tangent, not its angle, turns the pieces.
      const turn = [0, Math.atan2((28 + 6) * Math.sin(a), (39 + 6) * Math.cos(a)), 0];
      const from = (i / N) * 9;
      for (let r = 0; r < 7; r++) { const [x, z] = at(a, r * 2.6); k.box((i + (r > 3 ? 1 : 0)) % 4 ? 0x3f78b8 : 0xe9edf2, x, 0, z, wide(r * 2.6), 1.6 + r * 1.75 + (r > 3 ? 2 : 0), 2.7, 1 + from + r * 1.9, { how: 'rise', turn }); }
      const [x, z] = at(a, 19.6);
      k.box(CONCRETE, x, 0, z, 1, 21, 1.4, 16 + from * 0.7, { how: 'rise', turn });
      const [x1, z1] = at(a, 14.5);
      k.box(WHITE, x1, 21 + 0.6, z1, wide(14.5) + 0.9, 0.5, 12, 24 + from, { turn: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, turn[1], 0)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.12)) });
      if (i % 2) k.bar(STEEL, [x, 21, z], [...[at(a, 9)].flatMap(([u, v]) => [u, 26, v])], 0.35, 21 + from);
    }
    for (const [x, z] of [[-62, -46], [62, -46], [-62, 46]]) { k.box(STEEL, x, 0, z, 1.2, 38, 1.2, 36, { how: 'rise', long: 3 }); k.box(0xfff4cf, x, 38, z, 9, 4, 1, 39, { turn: [0, Math.atan2(x, z), 0] }); }
    k.crane(-54, 8, 40, 38, { look: -0.1 }); k.crane(50, -30, 36, 36, { look: 2.7, phase: 2 });
    k.wood(70, 170, (x, z) => Math.abs(x) < 86 && Math.abs(z) < 71, { seed: 5 });
    return { kit: k, eye: [130, 72, 4], street: [136, 20, 15], back: { ground: 0x8fb56b, much: 0.75, fog: [160, 420] } };
  },

  skyline(site) {
    const k = new Kit(site, 50);
    const d = dice(23);
    k.plane(0xb9bcc0, 190, 122, 0, 0.04, -24);
    for (let i = 0; i < 6; i++) k.plane(ASPHALT, 5, 122, -52.5 + i * 21, 0.07, -24);
    for (let i = 0; i < 5; i++) k.plane(ASPHALT, 210, 5, 0, 0.08, -60 + i * 21);
    const glass = ['glass', 'glass', 0x9bb7b0];
    for (let x = 0; x < 7; x++) for (let z = 0; z < 5; z++) {
      const [u, v] = [-63 + x * 21, -70.5 + z * 21];
      const mid = Math.exp(-((x - 2.6) ** 2 + (z - 1.6) ** 2) / 5);
      const n = Math.max(2, Math.round((3 + mid * 15) * (0.6 + d() * 0.7)));
      if (z === 3 && x === 4) { k.plane(0x7faa5e, 14, 14, u, 0.1, v); k.trees([[u - 4, v - 3], [u + 3, v + 4], [u + 4, v - 4], [u - 3, v + 4]]); continue; }
      const [w, e] = [11 + d() * 3, 11 + d() * 3];
      const from = 1 + Math.hypot(x - 2.6, z - 1.6) * 3.2 + d() * 3;
      const pane = glass[Math.floor(d() * 3)];
      for (let i = 0; i < n; i++) { const s = i > n * 0.7 && n > 8 ? 0.72 : 1; k.box(pane, u, 0.6 + i * 3.4, v, (w - 0.8) * s, 2.8, (e - 0.8) * s, from + i * 1.05 + 0.5, { how: 'rise' }); k.box(WHITE, u, 3.4 + i * 3.4, v, w * s, 0.6, e * s, from + i * 1.05 + 1.1, { far: 5 }); }
      if (n > 9) k.bar(STEEL, [u, n * 3.4, v], [u, n * 3.4 + 11, v], 0.5, from + n * 1.05 + 1.5);
    }
    k.crane(-22, -29, 66, 34, { look: 1 }); k.crane(20, -50, 52, 30, { look: 2, phase: 3, color: 0xd9793f });
    for (let i = 0; i < 8; i++) { const w = i % 4; k.along(k.car(TONES[i % 7]), i < 4 ? [-105, 0.1, -39 + w * 21 + 1.2] : [-31.5 + w * 21 + 1.2, 0.1, -85], i < 4 ? [105, 0.1, -39 + w * 21 + 1.2] : [-31.5 + w * 21 + 1.2, 0.1, 36], (i % 2 ? -1 : 1) * (7 + i * 0.6), i * 31); }
    return { kit: k, eye: [142, 58, 18], back: { ground: 0xa5b094, much: 0.7, fog: [150, 380] } };
  },

  wind(site) {
    const k = new Kit(site, 52);
    k.hills(0x7fae64, 190, { high: 60 });
    const mounds = [[-52, -30, 60, 13], [6, -52, 76, 16], [58, -22, 52, 10], [-14, 6, 60, 6]];
    for (const [x, z, w, h] of mounds) k.piece('ball', 0x86b368, [x, 0, z], [w, h * 2, w * 0.8]);
    const spin = (x, y, z, size, from, phase) => {
      const h = 34 * size;
      for (let i = 0; i < 4; i++) k.piece('taper', WHITE, [x, y + (h / 4) * (i + 0.5), z], [3.4 * size * (1 - i * 0.2), h / 4 + 0.1, 3.4 * size * (1 - i * 0.2)], from + i * 1.8, { far: 14 });
      k.tube(CONCRETE, x, y - 1, z, 3.6 * size, 1.4, from - 1.2, { how: 'rise' });
      const g = new THREE.Group();
      g.position.set(x, y + h + 0.6, z); g.rotation.y = 0.75;
      g.add(k.body([[WHITE, 0, -1 * size, -0.4, 2.4 * size, 2.2 * size, 6 * size]]));
      const hub = new THREE.Group(); hub.position.z = 3.2 * size;
      for (let i = 0; i < 3; i++) { const b = k.body([[WHITE, 0, 0.6 * size, 0, 1.5 * size, 17 * size, 0.35 * size], [0xc2452f, 0, 17.6 * size, 0, 1.5 * size, 1.6 * size, 0.36 * size]]); b.rotation.z = (i * TAU) / 3; hub.add(b); }
      hub.add(k.body([[DARK, 0, -0.9 * size, 0, 1.8 * size, 1.8 * size, 1.4 * size]]));
      g.add(hub);
      k.mover(g, (o, t, T) => { const s = Math.min(ease((T - from - 7.4) / 1.6), 1 - ease((T - 46.6) / 1.4)); o.scale.setScalar(Math.max(0.001, s)); o.visible = s > 0; hub.rotation.z = -(t * 0.75 + phase) * (T > from + 9 ? 1 : 0.4); });
    };
    [[-58, 11.5, -32, 1], [-36, 8.5, -26, 0.9], [-8, 14, -54, 1.1], [18, 14.6, -52, 1], [40, 4, -30, 0.85], [62, 9, -24, 1], [-22, 5, 4, 1.05], [6, 3.6, 10, 0.8]].forEach(([x, y, z, s], i) => spin(x, y, z, s, 2 + i * 3.6, i * 1.3));
    k.plane(0xd8c9a4, 230, 4, 0, 0.1, 27);
    const c = k.body([[0xf2b32e, 0, 0.8, 0, 9, 1.4, 3], [WHITE, 3.6, 2.2, 0, 1.9, 1.7, 2.6], [DARK, 0, 0, 0, 8, 0.9, 3.2]]);
    site.bars(k.mat(0xf2b32e), [[[-2, 2, 0], [-13, 33, -7]], [[-2, 2, 0.8], [-13, 33, -7]], [[-13, 33, -7], [-13, 20, -7]]], 0.5, c);
    k.mover(c, (o, t) => { o.position.set(-4 + Math.sin(t * 0.06) * 14, 0.1, 27); });
    k.along(k.body([[0x2f6fb5, 8, 0.8, 0, 3, 2.8, 2.5], [DARK, -1, 0.6, 0, 16, 0.7, 2.2], [WHITE, -3, 1.4, 0, 22, 1.1, 1.4]]), [-120, 0.1, 28.6], [120, 0.1, 28.6], 6);
    k.wood(80, 160, (x, z) => (Math.abs(z - 27) < 6) || mounds.some((m) => Math.hypot(x - m[0], (z - m[1]) * 1.2) < m[2] * 0.52), { seed: 71 });
    return { kit: k, eye: [128, 26, 20], back: { ground: 0x93bb6d, much: 0.85, fog: [160, 420] } };
  },

  hanok(site) {
    const k = new Kit(site, 54);
    const [TILE, RED, PLASTER, STONE] = [0x4b545c, 0x8f4a34, 0xf1ebdc, 0xb7b1a4];
    k.plane(0xdccfae, 78, 66, 0, 0.05, -4);
    /** A hall: stone base, round posts, white walls, a tiled roof whose eaves swing up at the corners. */
    const hall = (x, z, w, d, from, turned = false, h = 5) => {
      const q = turned ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2) : null;
      const to = (a, b) => (turned ? [x + b, z - a] : [x + a, z + b]);
      const put = (color, a, y, b, sx, sy, sz, at, o = {}) => { const [u, v] = to(a, b); k.piece(o.shape ?? 'box', color, [u, y + sy / 2, v], [sx, sy, sz], at, { ...o, turn: q && o.turn ? q.clone().multiply(o.turn) : q ?? o.turn ?? null }); };
      put(STONE, 0, 0, 0, w + 3, 0.6, d + 3, from, { how: 'rise' }); put(STONE, 0, 0.6, 0, w + 1.6, 0.5, d + 1.6, from + 0.7, { how: 'rise' });
      const n = Math.round(w / 3.4);
      for (let i = 0; i <= n; i++) for (const s of [-1, 1]) put(RED, -w / 2 + (i * w) / n, 1.1, (s * d) / 2, 0.75, h, 0.75, from + 1.6 + i * 0.35, { how: 'rise', shape: 'tube' });
      for (const s of [-1, 1]) { put(RED, 0, h + 0.8, (s * d) / 2, w + 0.8, 0.6, 0.6, from + 5); put(0x3f7f6a, 0, h + 1.35, (s * d) / 2, w + 1.6, 0.4, 0.9, from + 5.6); }
      for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const a = -w / 2 + ((i + 0.5) * w) / n; const door = i % 2 === (s > 0 ? 1 : 0); put(door ? WOOD : PLASTER, a, 1.1, (s * d) / 2 * 0.98, w / n - 0.8, h - 0.4, 0.3, from + 6.4 + i * 0.3, { how: 'rise' }); if (door) for (const e of [-0.25, 0.25]) put(0x7a5a38, a + (e * w) / n, 1.4, (s * d) / 2, 0.18, h - 1.2, 0.4, from + 7.6 + i * 0.3, { how: 'rise' }); }
      for (const s of [-1, 1]) put(PLASTER, (s * w) / 2, 1.1, 0, 0.3, h - 0.2, d - 0.8, from + 7, { how: 'rise' });
      // The curve of the roof: steep at the ridge, flat at the eaves.
      const rise = d * 0.42;
      const [R, L] = [6, 9];
      const line = (f) => [d / 2 * 1.5 * (1 - f), h + 1.5 + rise * (0.35 * f + 0.65 * f * f)];
      for (let r = 0; r < R; r++) for (const s of [-1, 1]) for (let i = 0; i < L; i++) {
        const [b0, y0] = line(r / R); const [b1, y1] = line((r + 1) / R);
        const long = w + 5 - r * 0.35;
        const u = (i + 0.5) / L * 2 - 1;
        const lift = (1 - r / R) ** 2 * 1.7;
        const slope = Math.atan2(y1 - y0, b0 - b1);
        const tilt = Math.atan((lift * 4 * u ** 3) / (long / 2));
        put(TILE, (u * long) / 2, (y0 + y1) / 2 + lift * u ** 4 - 0.25, (s * (b0 + b1)) / 2, long / L + 0.15, 0.45, Math.hypot(b0 - b1, y1 - y0) + 0.25, from + 10 + r * 1.1 + Math.abs(u) * 0.8, { turn: new THREE.Quaternion().setFromEuler(new THREE.Euler(s * slope, 0, tilt)) });
      }
      put(0x353c43, 0, h + 1.35 + rise, 0, w + 3.2, 0.9, 0.9, from + 17.4);
      for (const s of [-1, 1]) { put(0x353c43, (s * (w + 3.4)) / 2, h + 1.6 + rise, 0, 0.9, 1.7, 0.9, from + 18.2); k.facet(PLASTER, ...[[-1, 0], [1, 0], [0, 1]].map(([a, b]) => { const [u, v] = to((s * w) / 2, (a * d) / 2); return [u, h + 1.6 + b * rise * 0.86, v]; }), from + 9); }
    };
    hall(0, -24, 30, 11, 0.5, false, 6); hall(-27, -2, 20, 8, 6, true); hall(27, -5, 17, 8, 11, true); hall(-12, 22, 13, 6.5, 17, false, 4.4);
    for (const [x, z, w, d] of [[0, -37, 78, 0.9], [-39, -4, 0.9, 66], [39, -10, 0.9, 54], [-31, 29, 17, 0.9], [11, 29, 22, 0.9]]) { k.box(STONE, x, 0, z, w, 1.7, d); k.box(TILE, x, 1.7, z, w + (d < 1 ? 0 : 0.9), 0.5, d + (d < 1 ? 0.9 : 0)); }
    k.trees([[-33, -30, 1.2], [33, -30, 1.4], [10, 3, 1], [-34, 22, 1.1], [16, -13, 0.8]], { pine: true, leaf: 0x4f7f52 });
    k.wood(110, 150, (x, z) => Math.abs(x) < 46 && z > -43 && z < 36, { pine: true, leaf: 0x587f52, seed: 3 });
    k.hills(0x7c9a72, 190, { high: 90 });
    for (const [x, z, p] of [[6, -6, 0], [-9, 6, 2], [13, 8, 4]]) k.mover(k.body([[TONES[p], 0, 0.7, 0, 0.7, 1.1, 0.5], [0xe8c39e, 0, 1.8, 0, 0.5, 0.5, 0.5, 'ball'], [WOOD, 0.2, 2.3, 0, 3.6, 0.25, 0.25]]), (o, t) => { o.position.set(x + Math.sin(t * 0.3 + p) * 6, 0, z + Math.cos(t * 0.3 + p) * 4); o.rotation.y = t * 0.3 + p; });
    return { kit: k, eye: [92, 38, 5], back: { ground: 0x9cb173, much: 0.85, fog: [130, 380] } };
  },

  train(site) {
    const k = new Kit(site, 50);
    k.water(26, 420, -14, 0.45, 0, { high: 0.3, step: 5 });
    for (const x of [-28, 0]) k.box(0xc9b98f, x, 0, 0, 3, 0.4, 420);
    const N = 15;
    for (let i = 0; i < N; i++) {
      const x = -98 + i * 14;
      const from = 1 + i * 1.7;
      for (const z of [-3.2, 3.2]) k.box(0xd8c3a0, x, 0, z, 3, 13, 2.4, from, { how: 'rise', long: 2 });
      k.box(0xd8c3a0, x, 13, 0, 4.4, 1.6, 9.6, from + 1.6);
      if (i === N - 1) continue;
      // The arch between two piers, stone by stone, and the deck over it.
      for (let s = 0; s < 9; s++) { const a = Math.PI * (0.06 + (s / 8) * 0.88); k.piece('box', 0xc7ac84, [x + 7 - Math.cos(a) * 5.4, 11.2 + Math.sin(a) * 5, 0], [2.3, 1.3, 8.4], from + 2.4 + s * 0.15, { turn: [0, 0, Math.PI / 2 - a], how: 'pop', far: 4 }); }
      k.box(0xb99f78, x + 7, 16.8, 0, 14.1, 1.4, 9.8, from + 4.2);
      for (const z of [-4.6, 4.6]) k.box(0xd8c3a0, x + 7, 18.2, z, 14.1, 0.9, 0.5, from + 5);
      for (const z of [-0.8, 0.8]) k.box(DARK, x + 7, 18.2, z, 14.1, 0.25, 0.2, from + 5.4, { how: 'pop' });
      if (i % 2) { k.box(STEEL, x, 18.2, -4, 0.35, 7.5, 0.35, from + 6, { how: 'rise' }); k.box(STEEL, x, 25.2, -2, 0.3, 0.3, 4.4, from + 6.8, { how: 'pop' }); }
    }
    const parts = [];
    for (let i = 0; i < 6; i++) { const x = -i * 15.4; parts.push([i % 2 ? 0xe9edf2 : 0xf4f6f8, x, 0.6, 0, 14.6, 3.4, 3], [0xc2452f, x, 0.6, 0, 14.7, 0.7, 3.08], ['glass', x, 2.2, 0, 13, 1, 3.1], [DARK, x, 0, 0, 12, 0.7, 2.4]); }
    parts.push([0xf4f6f8, 8.2, 0.6, 0, 3, 2.4, 2.8, 'ball']);
    k.along(k.body(parts), [-190, 18.4, 0], [210, 18.4, 0], 26, -790, [33, 45.4]);
    k.crane(-30, -15, 34, 30, { look: -0.4, load: [0xd8c3a0, 4, 1.3, 3] }); k.crane(38, -15, 34, 30, { look: 0.5, phase: 2, load: [0xb99f78, 7, 1, 3] });
    k.town([[-66, -48], [-48, -62], [40, -52], [60, -66], [84, -50], [-88, -66], [18, -70]], [0xe9d9bd, 0xe0c4a4, 0xf0e6d2], { high: 8 });
    k.wood(130, 150, (x, z) => Math.abs(z) < 12 || Math.abs(x + 14) < 19 || (z < -40 && z > -74), { seed: 14 });
    k.hills(0x84a96c, 200, { high: 75 });
    k.along(k.body([[0x8a5a36, 0, 0.1, 0, 7, 1, 2.4, 'hull'], [WHITE, 0, 1, 0, 0.3, 5, 2]]), [-14, 0, -150], [-14, 0, 150], 3);
    return { kit: k, eye: [104, 32, 11], back: { ground: 0x94b96f, much: 0.85, fog: [140, 380] } };
  },

  airport(site) {
    const k = new Kit(site, 52);
    k.plane(0xb7babd, 250, 74, 0, 0.05, 2);
    k.plane(ASPHALT, 420, 15, 0, 0.08, 31);
    for (let i = 0; i < 26; i++) k.box(WHITE, -200 + i * 16, 0.08, 31, 7, 0.08, 0.6);
    // A long hall under a wave of a roof.
    const N = 18;
    for (let i = 0; i < N; i++) {
      const x = -60 + i * 7;
      const high = 13 + Math.sin(i * 0.75) * 2.6;
      const from = 1 + i * 1.05;
      for (const z of [-34, -14]) k.bar(WHITE, [x, 0, z], [x, high - (z < -20 ? 2 : 0), z], 0.8, from);
      k.box(CONCRETE, x + 3.5, 0, -24, 7, 0.8, 22, from, { how: 'rise' });
      k.box('glass', x + 3.5, 0.8, -14, 6.7, high - 2.6, 0.4, from + 3, { how: 'rise' }); k.box(CONCRETE, x + 3.5, 5, -24, 7, 0.5, 19, from + 2);
      for (let s = 0; s < 4; s++) { const f = (s + 0.5) / 4; k.piece('box', 0xe9edf2, [x + 3.5, high - 0.2 + Math.sin(f * Math.PI) * 2.8 - (1 - f) * 1.6, -40 + f * 32], [7.2, 0.5, 8.4], from + 4.5 + s * 0.5, { turn: [-Math.cos(f * Math.PI) * 0.28 - 0.05, 0, 0] }); }
    }
    for (let i = 0; i < 4; i++) { const x = -42 + i * 26; k.box(0xe9edf2, x, 4.5, -6, 3, 3, 14, 22 + i * 2, { how: 'slide', along: [0, -1], far: 10 }); k.box(DARK, x, 0, 0, 1, 4.5, 1, 21.6 + i * 2, { how: 'rise' }); }
    // The control tower.
    for (let i = 0; i < 9; i++) k.piece('tube', WHITE, [78, 2 + i * 4, -28], [6.4 - i * 0.22, 4.1, 6.4 - i * 0.22], 4 + i * 1.6);
    k.piece('tube', CONCRETE, [78, 37, -28], [12, 1.6, 12], 19); k.piece('taper', 'glass', [78, 39.8, -28], [14, 4, 14], 20.4, { turn: [Math.PI, 0, 0] }); k.piece('tube', WHITE, [78, 42.4, -28], [14.6, 1.2, 14.6], 21.6); k.bar(0xc2452f, [78, 43, -28], [78, 52, -28], 0.4, 22.6);
    const plane = (tone) => { const g = k.body([[WHITE, 0, 1.9, 0, 24, 3, 3, 'ball'], [WHITE, 0, 1.95, 0, 17, 2.9, 2.9], [0xe9edf2, -1, 2.3, 0, 4.6, 0.4, 26], [tone, -10.6, 3.4, 0, 3, 5.6, 0.5], [tone, -10.6, 3.2, 0, 2.4, 0.3, 9], [DARK, 1, 1, 5.6, 3.4, 1.4, 1.4], [DARK, 1, 1, -5.6, 3.4, 1.4, 1.4], [DARK, 7, 0, 0, 0.8, 2, 0.6], [DARK, -2, 0, 2, 0.8, 2, 0.6], [DARK, -2, 0, -2, 0.8, 2, 0.6], ['glass', 8.6, 3.4, 0, 1.6, 0.8, 1.9]]); return g; };
    for (let i = 0; i < 3; i++) { const p = plane(TONES[i]); p.rotation.y = -Math.PI / 2 * -1; p.position.set(-42 + i * 26 + 7, 0.1, 9); k.group.add(p); }
    k.mover(plane(TONES[3]), (o, t) => { const f = (t % 22) / 22; const x = -190 + f * f * 420; const up = Math.max(0, x - 10); o.position.set(x, 0.1 + up * up * 0.0024, 31); o.rotation.z = Math.min(0.24, up * 0.01); });
    k.along(plane(TONES[5]), [150, 0.1, 19], [-150, 0.1, 19], 7, 40);
    for (let i = 0; i < 3; i++) k.along(k.car(i ? 0xe0a030 : WHITE), [-110, 0.1, -3 + i * 3.2], [110, 0.1, -3 + i * 3.2], i % 2 ? -7 : 8, i * 50);
    k.wood(90, 180, (x, z) => (Math.abs(x) < 130 && z > -48 && z < 44) || Math.abs(z - 31) < 15, { seed: 61 });
    k.crane(-72, -40, 32, 32, { look: 0.2 });
    return { kit: k, eye: [122, 42, 8], back: { ground: 0x9dbd78, much: 0.8, fog: [160, 420] } };
  },

  lighthouse(site) {
    const k = new Kit(site, 48);
    k.water(520, 520, 0, 0, 0, { high: 1.1, step: 9 });
    const d = dice(19);
    k.piece('leaf', 0x8d8a80, [0, -2, 0], [56, 15, 44]); k.piece('leaf', 0x84a862, [-3, 1.4, -2], [42, 10.5, 32]);
    for (let i = 0; i < 26; i++) { const a = d() * TAU; const r = 23 + d() * 9; const s = 3 + d() * 6; k.piece('leaf', i % 3 ? 0x8d8a80 : 0x77746b, [Math.sin(a) * r * 1.15, -0.4, Math.cos(a) * r * 0.9], [s * 1.3, s, s], undefined, { turn: [a, a * 2, 0] }); }
    k.tube(0xb7b1a4, 0, 5, 0, 7.4, 1.8, 0.4, { how: 'rise' });
    for (let i = 0; i < 12; i++) k.piece('tube', Math.floor(i / 2) % 2 ? 0xc93f32 : 0xf6f2ea, [0, 8.1 + i * 2.8, 0], [10.4 - i * 0.42, 2.82, 10.4 - i * 0.42], 2 + i * 2, { far: 11 });
    for (let i = 0; i < 4; i++) k.box(DARK, 0, 12 + i * 7.6, 4.9 - i * 0.58, 1.1, 1.8, 0.7, 27 + i * 0.5, { how: 'pop' });
    k.piece('tube', DARK, [0, 40.6, 0], [9.4, 0.7, 9.4], 27); for (let i = 0; i < 14; i++) k.box(DARK, Math.sin((i / 14) * TAU) * 4.4, 40.9, Math.cos((i / 14) * TAU) * 4.4, 0.2, 1.4, 0.2, 28 + i * 0.1, { how: 'rise' });
    k.piece('tube', 0xffe9a8, [0, 43.2, 0], [4.6, 4.4, 4.6], 29.4); k.piece('cone', 0xc93f32, [0, 47.2, 0], [6.8, 3.6, 6.8], 31); k.piece('ball', DARK, [0, 49.4, 0], [1, 1, 1], 32);
    const beam = new THREE.Group();
    const light = new THREE.MeshBasicMaterial({ color: 0xffefb0, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, fog: false });
    for (const s of [0, Math.PI]) { const c = new THREE.Mesh(new THREE.ConeGeometry(9, 86, 24, 1, true).rotateZ(Math.PI / 2).translate(43, 0, 0), light); c.rotation.y = s; beam.add(c); }
    beam.position.y = 43.4;
    k.mover(beam, (o, t, T) => { o.visible = T > 32 && T < 43.5; o.rotation.y = t * 0.5; });
    // The keeper's house and a landing stage.
    k.box(WHITE, -13, 5.6, 4, 10, 4.4, 7, 20, { how: 'rise' }); k.piece('roof', 0xb4503a, [-13, 11.7, 4], [11.4, 3.6, 8.6], 23); k.box(BRICK, -15.6, 10, 4, 1, 4.6, 1, 24.6); for (const x of [-16, -10.4]) k.box('glass', x, 7, 7.5, 1.5, 1.6, 0.2, 24, { how: 'pop' });
    for (let i = 0; i < 9; i++) { k.box(WOOD, 14 + i * 3, 1.9, 17 + i * 1.2, 3.1, 0.35, 3.6, 24 + i * 0.7, { how: 'pop' }); k.box(0x7a5a38, 14 + i * 3, -3, 18.6 + i * 1.2, 0.45, 5, 0.45, 23.6 + i * 0.7, { how: 'rise' }); }
    const boat = (tone) => k.body([[0x8a5a36, 0, -0.5, 0, 9, 1.8, 3, 'hull'], [WHITE, 0, 1.4, 0, 0.25, 11, 0.25], [tone, -1.9, 2.6, 0, 3.4, 8, 0.2], [WHITE, 1.6, 2.2, 0, 2.6, 6, 0.2]]);
    [[0xf6f2ea, 62, 0.05, 0], [0xc93f32, 86, -0.036, 2], [0x2f6fb5, 112, 0.03, 4]].forEach(([c, r, w, p]) => k.mover(boat(c), (o, t) => { const a = t * w + p; o.position.set(Math.sin(a) * r, Math.sin(t + p) * 0.35, Math.cos(a) * r * 0.7 - 10); o.rotation.set(0, a + (w > 0 ? 0 : Math.PI), Math.sin(t * 0.8 + p) * 0.07); }));
    for (let i = 0; i < 6; i++) k.mover(k.body([[0xffffff, 0, 0, 0.8, 0.7, 0.14, 1.7], [0xffffff, 0, 0, -0.8, 0.7, 0.14, 1.7], [0xe9edf2, 0, -0.1, 0, 1.6, 0.4, 0.4]]), (o, t) => { const a = t * (0.2 + i * 0.02) + i; o.position.set(Math.sin(a) * (16 + i * 3), 28 + i * 3 + Math.sin(t * 0.9 + i) * 2, Math.cos(a) * (15 + i * 3)); o.rotation.y = a; o.children[0].rotation.x = Math.sin(t * 5 + i) * 0.5; o.children[1].rotation.x = -Math.sin(t * 5 + i) * 0.5; });
    return { kit: k, eye: [104, 30, 20], side: true, back: { ground: 0x3f8fbb, much: 0.95, level: -4, fog: [170, 480] } };
  },

  factory(site) {
    const k = new Kit(site, 52);
    k.plane(0xc4bfb4, 170, 104, 0, 0.05, -4);
    k.plane(ASPHALT, 420, 9, 0, 0.08, 33);
    // Six bays under a saw-tooth roof.
    for (let i = 0; i < 6; i++) {
      const x = -46 + i * 12;
      const from = 1 + i * 2.4;
      for (const z of [-30, -15, 0]) for (const s of i ? [1] : [0, 1]) k.bar(0x3f78b8, [x - 6 + s * 12, 0, z], [x - 6 + s * 12, 11, z], 0.8, from + (z + 30) / 15);
      for (const z of [-30, -15, 0]) k.box(0x3f78b8, x, 10.4, z, 12, 0.9, 0.7, from + 3 + (z + 30) / 15);
      k.box(BRICK, x, 0, 0.5, 11.8, 4, 0.6, from + 5, { how: 'rise' }); k.box('glass', x, 4, 0.5, 11, 3.6, 0.4, from + 6, { how: 'rise' }); k.box(WHITE, x, 7.6, 0.5, 11.8, 3.4, 0.6, from + 6.6, { how: 'rise' });
      k.piece('shed', 0x9aa6b2, [x, 13.4, -15], [31.6, 4.6, 12], from + 8, { turn: [0, Math.PI / 2, 0] });
      k.box('glass', x + (6.05), 11.6, -15, 0.2, 3.4, 29, from + 9.4, { how: 'pop' });
    }
    for (let i = 0; i < 6; i++) k.box(WHITE, -52.2, 0, -28 + i * 5.2, 0.6, 11, 5.1, 9 + i * 0.5, { how: 'rise' });
    [[42, -26, 5, 20], [54, -26, 5, 20], [42, -13, 5, 16], [54, -13, 5, 16]].forEach(([x, z, r, h], i) => { for (let j = 0; j < 5; j++) k.tube(j % 2 ? 0xdfe5ea : 0xf2f5f7, x, (j * h) / 5, z, r, h / 5, 8 + i * 2.4 + j * 0.9); k.piece('cone', 0xb9c3cc, [x, h + 1.4, z], [r * 2.1, 2.8, r * 2.1], 13 + i * 2.4); });
    for (const [z, y] of [[-26, 14], [-13, 10]]) k.bar(0xd9793f, [26, y, z], [49, y, z], 0.9, 24, { shape: 'tube' });
    [[-34, 34], [-22, 40]].forEach(([x, h], i) => { for (let j = 0; j < 8; j++) k.piece('tube', j > 5 && j % 2 ? 0xc2452f : j > 5 ? WHITE : BRICK, [x, (j + 0.5) * (h / 8), -40], [4.4 - j * 0.2, h / 8 + 0.05, 4.4 - j * 0.2], 5 + i * 3 + j * 1.3); k.smoke(x, h + 1, -40, { seen: [20 + i * 3, 46.4], size: 5 }); });
    for (let i = 0; i < 9; i++) k.bar(0xe0a030, [-74 + i * 2.3, i * 1.2, 4 - i * 1.5], [-71.7 + i * 2.3, (i + 1) * 1.2, 2.5 - i * 1.5], 1.5, 26 + i * 0.6);
    k.piece('cone', 0x8a6a48, [-78, 3, 7], [15, 6, 15]); k.box(CONCRETE, -36, 0, 15, 20, 7, 10, 20, { how: 'rise', long: 2.4 }); for (let i = 0; i < 5; i++) k.box('glass', -43.6 + i * 3.8, 2, 20.1, 2.4, 3, 0.2, 23 + i * 0.3, { how: 'pop' });
    for (let i = 0; i < 3; i++) k.mover(site.lorry(0, 0, 0, TONES[i], i % 2 ? 0x9aa1aa : 0xa58156, k.group), (o, t) => { const s = i % 2 ? -1 : 1; o.rotation.y = s > 0 ? 0 : Math.PI; o.position.set(s * ((((t * 7 + i * 80) % 260) + 260) % 260 - 130), 0.1, 33 + s * 2.2); });
    k.crane(20, -42, 40, 38, { look: -2.4 });
    k.wood(70, 170, (x, z) => (Math.abs(x) < 88 && z > -58 && z < 48) || Math.abs(z - 33) < 8, { seed: 45 });
    return { kit: k, eye: [122, 44, 7], back: { ground: 0x96b275, much: 0.75, fog: [150, 400] } };
  },

  dome(site) {
    const k = new Kit(site, 52);
    k.plane(0xdfd8c8, 96, 96, 0, 0.04, 0);
    const g = new THREE.IcosahedronGeometry(27, 3).attributes.position;
    const key = (p) => p.map((v) => v.toFixed(1)).join();
    const seen = new Set();
    const [lowest, top] = [-3, 27];
    const when = (y) => 3 + ((y - lowest) / (top - lowest)) * 24;
    for (let i = 0; i < g.count; i += 3) {
      const t = [0, 1, 2].map((j) => [g.getX(i + j), g.getY(i + j), g.getZ(i + j)]);
      if (Math.min(...t.map((p) => p[1])) < lowest) continue;
      const up = t.map(([x, y, z]) => [x, y + 3.4, z]);
      const mid = (up[0][1] + up[1][1] + up[2][1]) / 3 - 3.4;
      const at = when(mid) + ((Math.atan2(t[0][0], t[0][2]) + Math.PI) / TAU) * 3;
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const n = [key(t[a]), key(t[b])].sort().join('|'); if (seen.has(n)) continue; seen.add(n); const [p, q] = up[a][1] < up[b][1] ? [up[a], up[b]] : [up[b], up[a]]; k.bar(WHITE, p, q, 0.42, at, { long: 1.2 }); }
      // Every third panel stays open: one looks into the garden.
      if ((i / 3) % 3) { const s = 0.985; k.facet((i / 3) % 7 === 1 ? 0xbfe3d4 : 'glass', ...up.map(([x, y, z]) => [x * s, y * s, z * s]), at + 2.4); }
    }
    for (let i = 0; i < 36; i++) { const a = (i / 36) * TAU; k.box(CONCRETE, Math.sin(a) * 27.4, 0, Math.cos(a) * 27.4, 5, 1.6, 1.6, i * 0.07, { how: 'rise', turn: [0, a, 0] }); }
    const d = dice(6);
    const palms = Array.from({ length: 26 }, () => { const [a, r] = [d() * TAU, Math.sqrt(d()) * 20]; return [Math.sin(a) * r, Math.cos(a) * r, 0.8 + d() * 1.3]; });
    k.plane(0x7fae5e, 44, 44, 0, 0.1, 0); k.trees(palms, { leaf: 0x3f9a55 });
    for (const [x, z, r] of [[-38, 14, 10], [36, -18, 12]]) { k.piece('bowl', 0xe9edf2, [x, 0, z], [r * 2, r * 2, r * 2], 16, { how: 'pop', long: 3 }); k.box('glass', x + r * 0.5, 0.2, z + r * 0.72, 4, 4.4, 3, 20, { how: 'rise', turn: [0, 0.6, 0] }); }
    k.crane(-34, -22, 46, 42, { look: -0.4, load: [WHITE, 4, 0.4, 0.4] }); k.crane(10, -42, 46, 36, { look: -1.6, phase: 2, load: ['glass', 3, 2.4, 0.3] });
    k.wood(110, 160, (x, z) => Math.hypot(x, z) < 54, { seed: 27 });
    k.hills(0x87ad6c, 205, { high: 60 });
    return { kit: k, eye: [100, 36, 11], back: { ground: 0x95ba70, much: 0.85, fog: [140, 390] } };
  },

  twist(site) {
    const k = new Kit(site, 54);
    k.plane(0xd6d0c2, 74, 66, 0, 0.05, 0);
    const N = 34;
    const turn = (i) => i * 0.075;
    for (let i = 0; i < N; i++) {
      const from = 1.5 + i * 1.06;
      const s = 17 - i * 0.16;
      const y = 5 + i * 1.95;
      k.piece('box', WHITE, [0, y, 0], [s + 1.2, 0.42, s + 1.2], from, { turn: [0, turn(i), 0], far: 12 });
      k.piece('box', 'glass', [0, y + 1.1, 0], [s, 1.55, s], from + 3.2, { turn: [0, turn(i), 0], how: 'pop' });
      for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const [c, e] = [Math.cos(turn(i)), Math.sin(turn(i))]; const [u, v] = [(a * s) / 2, (b * s) / 2]; k.piece('box', 0xd9793f, [u * c + v * e, y + 1.1, -u * e + v * c], [0.8, 1.6, 0.8], from + 0.8, { turn: [0, turn(i), 0], how: 'rise' }); }
    }
    k.box(CONCRETE, 0, 0, 0, 7, 70, 7, 0.5, { how: 'rise', long: 34 });
    k.box('glass', 0, 0.2, 0, 26, 4.4, 26, 6, { how: 'rise', long: 2 }); k.box(WHITE, 0, 4.4, 0, 28, 0.6, 28, 7.4);
    // The crane climbs with the tower.
    const c = k.crane(0, 0, 0.01, 27, { load: [0xd9793f, 4, 0.8, 0.8] });
    const swing = k.movers.pop()[1];
    k.movers.push([c, (o, t, T) => { swing(o, t, T); o.position.y = 12 + Math.min(1, T / 38) * 66; o.visible = T < 41; }]);
    const d = dice(52);
    const spots = [];
    for (let x = -7; x <= 7; x++) for (let z = -6; z <= 3; z++) { const [u, v] = [x * 23 + d() * 6, z * 22 + d() * 5]; if ((Math.abs(u) < 44 && Math.abs(v) < 40) || (u > 0 && v > 10)) continue; spots.push([u, v]); }
    k.town(spots, undefined, { high: 17 });
    k.trees([[-22, 20], [-28, 10], [-30, -14], [24, -22], [30, -10], [-12, 27], [4, 28, 0.8], [28, 6, 0.8]]);
    for (const z of [38, 42]) k.plane(ASPHALT, 420, 4, 0, 0.06, z);
    for (let i = 0; i < 5; i++) k.along(k.car(TONES[i]), [-140, 0.1, i % 2 ? 38 : 42], [140, 0.1, i % 2 ? 38 : 42], i % 2 ? -9 : 8, i * 61);
    return { kit: k, eye: [138, 48, 32], side: true, back: { ground: 0xa3b487, much: 0.7, fog: [140, 370] } };
  },

  castle(site) {
    const k = new Kit(site, 54);
    const [STONE, PALE, SLATE] = [0xbdb4a0, 0xd3cab5, 0x4f6a86];
    k.piece('tube', 0x8fae66, [0, 1.4, -4], [104, 3, 88]); k.water(140, 124, 0, 0.5, -4, { high: 0.25, step: 6 });
    k.piece('tube', 0x86a65e, [0, -0.9, -4], [176, 2, 158]);
    const Y = 2.9;
    let n = 0;
    /** A wall laid course by course, battlements at the end. */
    const wall = (a, b, high, from) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); const c = Math.round(l / 4); const q = [0, Math.atan2(-(b[1] - a[1]), b[0] - a[0]), 0]; for (let y = 0; y < high / 2; y++) for (let i = 0; i < c; i++) { const f = (i + 0.5 + (y % 2 ? 0.12 : -0.12)) / c; k.box((i + y + n++) % 3 ? STONE : PALE, a[0] + (b[0] - a[0]) * f, Y + y * 2, a[1] + (b[1] - a[1]) * f, l / c - 0.1, 1.94, 2.6, from + y * 2.6 + f * 2.4, { turn: q, far: 6 }); } for (let i = 0; i < c * 2; i += 2) { const f = (i + 1) / (c * 2); k.box(PALE, a[0] + (b[0] - a[0]) * f, Y + high, a[1] + (b[1] - a[1]) * f, 2, 1.5, 0.9, from + high * 1.3 + 2 + f, { turn: q }); } };
    const tower = (x, z, r, high, from) => { for (let y = 0; y < high / 2.5; y++) k.piece('tube', y % 2 ? STONE : PALE, [x, Y + y * 2.5 + 1.25, z], [r * 2, 2.52, r * 2], from + y * 1.7); const top = Y + high; const end = from + (high / 2.5) * 1.7; k.piece('tube', PALE, [x, top + 0.6, z], [r * 2.4, 1.3, r * 2.4], end); k.piece('cone', SLATE, [x, top + 1.2 + r * 1.35, z], [r * 2.5, r * 2.7, r * 2.5], end + 1.4); k.bar(DARK, [x, top + r * 2.5, z], [x, top + r * 2.5 + 5, z], 0.25, end + 2.6); const f = k.body([[TONES[Math.abs(Math.round(x + z)) % 3], 1.6, 0, 0, 3, 1.7, 0.12]]); k.mover(f, (o, t, T) => { o.position.set(x, top + r * 2.5 + 3, z); o.rotation.y = 0.5 + Math.sin(t * 1.4 + x) * 0.35; o.visible = T > end + 3.4 && T < 47; }); for (const s of [0, 1]) k.box(DARK, x + Math.sin(0.62) * r, top - 5 - s * 6, z + Math.cos(0.62) * r, 0.7, 2, 0.7, end + 1, { how: 'pop', turn: [0, 0.62, 0] }); };
    wall([-32, -30], [32, -30], 12, 1); wall([-32, 22], [-32, -30], 12, 3); wall([32, -30], [32, 22], 10, 5); wall([-32, 22], [-7, 22], 10, 7); wall([7, 22], [32, 22], 8, 9);
    tower(-32, -30, 5.4, 22.5, 2); tower(32, -30, 5.4, 22.5, 4); tower(-32, 22, 5, 17.5, 7); tower(32, 22, 5, 15, 10); tower(-7, 22, 3.6, 15, 12); tower(7, 22, 3.6, 15, 13);
    for (let y = 0; y < 9; y++) k.box(y % 2 ? STONE : PALE, -6, Y + y * 2.7, -13, 22, 2.72, 16, 8 + y * 2, { far: 7 });
    for (const [x, z] of [[-17, -21], [5, -21], [-17, -5], [5, -5]]) tower(x, z, 3, 27.5, 9);
    k.piece('roof', SLATE, [-6, Y + 28.6, -13], [20, 8.6, 14], 30, { long: 2 }); for (let i = 0; i < 4; i++) k.box(0xffd98a, -13.5 + i * 5, Y + 13, -4.9, 1.6, 4, 0.3, 28 + i * 0.4, { how: 'pop' });
    k.box(WOOD, 0, Y, 22, 9, 8, 1.6, 24, { how: 'rise' }); for (let i = 0; i < 6; i++) k.box(WOOD, 0, 2.6, 26 + i * 3, 7, 0.5, 2.9, 25 + i * 0.6, { how: 'pop' });
    k.wood(120, 150, (x, z) => Math.hypot(x, (z + 4) * 1.1) < 92, { seed: 66 }); k.hills(0x7d9f69, 200, { high: 80 });
    k.crane(-44, 2, 34, 30, { look: 0, color: 0x9a6b3c, load: [STONE, 3, 2, 2.4], y: 2 });
    return { kit: k, eye: [118, 50, 11], back: { ground: 0x8fb067, much: 0.85, fog: [150, 400] } };
  },

  modules(site) {
    const k = new Kit(site, 52);
    const d = dice(37);
    k.plane(0xcfcabc, 120, 80, 0, 0.05, -4); k.plane(ASPHALT, 420, 9, 0, 0.08, 34);
    const tones = [0xe06a4c, 0xf0b542, 0x4fa3a5, 0xf3ede0, 0x6f8fc0, 0x9fbf6a];
    let i = 0;
    const high = [[3, 4, 5, 6, 5, 3, 2], [4, 6, 7, 8, 6, 5, 3], [2, 3, 5, 6, 7, 6, 4]];
    // Rooms made in a works, set on one another a little askew.
    for (let y = 0; y < 8; y++) for (let r = 0; r < 3; r++) for (let x = 0; x < 7; x++) {
      if (high[r][x] <= y) continue;
      const [u, v] = [-37 + x * 10.6 + ((y * 7 + r) % 3 - 1) * 1.5, -26 + r * 12 + (d() - 0.5) * 3.2];
      const from = 1 + (i++ / 104) * 34;
      const tone = tones[Math.floor(d() * 6)];
      k.box(tone, u, 0.4 + y * 3.8, v, 10, 3.6, 11, from, { far: 16, long: 2 });
      k.box(DARK, u, 0.85 + y * 3.8, v + 5.42, 8.6, 2.8, 0.3, from, { far: 16, long: 2 }); k.box('glass', u, 1 + y * 3.8, v + 5.55, 8.2, 2.5, 0.25, from, { far: 16, long: 2 });
      k.box(CONCRETE, u, 0.4 + y * 3.8, v + 6.6, 8.6, 0.2, 2, from + 2.2, { how: 'pop' }); k.box(STEEL, u, 0.6 + y * 3.8, v + 7.5, 8.6, 1, 0.12, from + 2.6, { how: 'pop' });
      if (high[r][x] === y + 1) { k.box(0x7fae5e, u, 4 + y * 3.8, v, 9.4, 0.4, 10.4, from + 6, { how: 'pop' }); k.piece('leaf', 0x5f9150, [u - 2.4, 5.6 + y * 3.8, v - 2], [2.8, 2.8, 2.8], from + 7, { how: 'pop' }); }
    }
    k.crane(-48, 8, 46, 48, { look: 0.3, load: [0xf0b542, 9, 3.4, 5] }); k.crane(46, -34, 50, 46, { look: 2.7, phase: 2, load: [0x4fa3a5, 9, 3.4, 5] });
    for (let j = 0; j < 3; j++) k.along(k.body([[WHITE, 6.4, 0.6, 0, 2.4, 2.8, 2.5], [DARK, 0, 0.6, 0, 12, 0.5, 2.6], [tones[j], -1, 1.1, 0, 10, 3.4, 3]]), [j % 2 ? 140 : -140, 0.1, j % 2 ? 31.8 : 36.2], [j % 2 ? -140 : 140, 0.1, j % 2 ? 31.8 : 36.2], 7, j * 90);
    k.town([[-96, -70], [-70, -78], [-40, -84], [-8, -80], [26, -86], [58, -78], [92, -72], [-118, -44], [118, -46]], undefined, { high: 16 });
    k.wood(70, 160, (x, z) => (Math.abs(x) < 64 && z > -48 && z < 42) || Math.abs(z - 34) < 9 || z < -60, { seed: 83 });
    return { kit: k, eye: [118, 40, 13], back: { ground: 0x9cba76, much: 0.8, fog: [150, 390] } };
  },

  blueprint(site) {
    const k = new Kit(site, 48);
    k.flat = true;
    const [LINE, FAINT, HOT] = [0xe8f3ff, 0x5d97e0, 0xffc83d];
    const ink = (c) => ({ emissive: c, emissiveIntensity: 0.7 });
    const thin = { more: ink(LINE), long: 1.1 };
    const hot = { more: ink(HOT), long: 1.1 };
    // The sheet: a fine grid with stronger lines, a frame round the drawing.
    const sheet = (step, reach, color, y, opacity) => { const p = []; for (let i = -reach; i <= reach; i += step) p.push(i, y, -reach, i, y, reach, -reach, y, i, reach, y, i); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); k.group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity }))); };
    sheet(4, 160, FAINT, 0.05, 0.35); sheet(20, 160, LINE, 0.08, 0.45);
    /** A frame of storeys and bays drawn line after line, with panes that fill in later. */
    const frame = (x, z, nx, nz, bay, n, h, from, pace) => {
      const [w, e] = [(nx * bay) / 2, (nz * bay) / 2];
      for (let y = 0; y <= n; y++) {
        const at = from + y * pace;
        for (let i = 0; i <= nx; i++) { k.bar(LINE, [x - w + i * bay, y * h, z - e], [x - w + i * bay, y * h, z + e], 0.2, at + i * 0.12, thin); if (y < n) for (let j = 0; j <= nz; j++) k.bar(LINE, [x - w + i * bay, y * h, z - e + j * bay], [x - w + i * bay, (y + 1) * h, z - e + j * bay], 0.26, at + 0.6 + (i + j) * 0.08, thin); }
        for (let j = 0; j <= nz; j++) k.bar(LINE, [x - w, y * h, z - e + j * bay], [x + w, y * h, z - e + j * bay], 0.2, at + 0.3 + j * 0.12, thin);
        if (y < n) for (let i = 0; i < nx; i++) k.box(FAINT, x - w + (i + 0.5) * bay, y * h + h * 0.22, z + e, bay * 0.72, h * 0.56, 0.1, at + 6 + i * 0.2, { how: 'pop', more: ink(FAINT) });
      }
      // Its measures, in another colour.
      for (const [a, b] of [[[x - w, 0.2, z + e + 5], [x + w, 0.2, z + e + 5]], [[x + w + 5, 0.2, z - e], [x + w + 5, 0.2, z + e]]]) { k.bar(HOT, a, b, 0.28, from + n * pace + 2, hot); for (const p of [a, b]) k.bar(HOT, [p[0] - 1, 0.2, p[2] - 1], [p[0] + 1, 0.2, p[2] + 1], 0.28, from + n * pace + 3, hot); }
      k.bar(HOT, [x - w - 4, 0, z + e], [x - w - 4, n * h, z + e], 0.28, from + n * pace + 2, hot);
    };
    frame(-6, -12, 5, 3, 6, 9, 4, 1, 2.3); frame(-46, 0, 3, 3, 6, 4, 4, 8, 2.6); frame(33, -24, 3, 2, 7, 6, 4, 12, 2.2); frame(22, 14, 4, 2, 5, 2, 4, 18, 3);
    for (const s of [-1, 1]) for (let i = 0; i <= 4; i++) k.bar(LINE, [12 + i * 5, 8, 14 + s * 5], [12 + i * 5, 12, 14], 0.22, 26 + i * 0.3, thin);
    k.bar(LINE, [12, 12, 14], [32, 12, 14], 0.26, 28, thin);
    // A pair of compasses walks its circle.
    const p = new THREE.Group();
    site.bars(k.mat(HOT, ink(HOT)), [[[0, 0, 0], [5, 17, 0]], [[10, 0, 0], [5, 17, 0]], [[5, 17, 0], [5, 21, 0]], [[2.6, 9, 0], [7.4, 9, 0]]], 0.4, p);
    k.mover(p, (o, t) => { o.position.set(-28, 0.1, 34); o.rotation.y = t * 0.45; });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(10, 0.12, 6, 72).rotateX(Math.PI / 2), k.mat(HOT, ink(HOT))); ring.position.set(-28, 0.1, 34); k.group.add(ring);
    return { kit: k, eye: [108, 46, 11], back: { ground: 0x1c55a8, much: 1, fog: [120, 330], sky: '#1b4c97' } };
  },

  moon(site) {
    const k = new Kit(site, 50);
    const d = dice(4);
    const [DUST, SHADE] = [0xa9a9ad, 0x8c8c92];
    for (let i = 0; i < 38; i++) { const a = d() * TAU; const r = 48 + d() * 120; const s = 5 + d() * 15; const [x, z] = [Math.sin(a) * r, Math.cos(a) * r]; for (let j = 0; j < 14; j++) { const b = (j / 14) * TAU; k.piece('leaf', DUST, [x + Math.sin(b) * s * 0.5, 0, z + Math.cos(b) * s * 0.5], [s * 0.28, s * 0.11, s * 0.28]); } k.piece('tube', SHADE, [x, 0, z], [s * 0.86, 0.12, s * 0.86]); }
    for (let i = 0; i < 70; i++) { const a = d() * TAU; const r = 20 + d() * 120; const s = 0.6 + d() * 2.4; k.piece('leaf', i % 2 ? DUST : SHADE, [Math.sin(a) * r, s * 0.2, Math.cos(a) * r], [s * 1.4, s, s]); }
    k.hills(0x9a9aa0, 200, { high: 60 });
    const domes = [[0, -4, 13], [-30, -12, 10], [24, -24, 9], [-14, -34, 8], [31, 2, 7]];
    domes.forEach(([x, z, r], i) => {
      const from = 1 + i * 5;
      k.tube(0xd9dde2, x, 0, z, r * 1.06, 1.6, from, { how: 'rise' });
      for (let j = 0; j < 12; j++) { const a = (j / 12) * TAU; let was = null; for (let s = 0; s <= 5; s++) { const b = (s / 5) * Math.PI / 2; const p = [x + Math.sin(a) * Math.cos(b) * r, 1.6 + Math.sin(b) * r, z + Math.cos(a) * Math.cos(b) * r]; if (was) k.bar(WHITE, was, p, 0.4, from + 1 + s * 0.7 + j * 0.05); was = p; } }
      k.piece('bowl', i % 2 ? 0xe6e9ed : 'glass', [x, 1.6, z], [r * 1.94, r * 1.94, r * 1.94], from + 5.4, { how: 'pop', long: 2 });
      if (i) { const l = Math.hypot(x, z + 4); const [u, v] = [x / l, (z + 4) / l]; k.bar(0xcdd3da, [u * 12.6, 1.9, -4 + v * 12.6], [x - u * r, 1.9, z - v * r], 3.4, from + 4, { shape: 'tube', long: 2 }); }
    });
    for (let i = 0; i < 12; i++) { const [x, z] = [-58 + (i % 4) * 8, 12 + Math.floor(i / 4) * 8]; k.bar(STEEL, [x, 0, z], [x, 3, z], 0.3, 22 + i * 0.7); k.box(0x2b4f9a, x, 3, z, 7, 0.25, 4.6, 23 + i * 0.7, { turn: [0.6, 0, 0] }); }
    k.tube(0xc4c7cc, 52, 0, -24, 10, 0.6); for (let i = 0; i < 8; i++) k.box(0xe0a030, 52 + Math.sin(i * TAU / 8) * 8, 0.6, -24 + Math.cos(i * TAU / 8) * 8, 1, 0.3, 1);
    const rocket = k.body([[WHITE, 0, 3, 0, 4.4, 14, 4.4, 'tube'], [0xc2452f, 0, 17, 0, 4.4, 6, 4.4, 'cone'], [DARK, 0, 1.6, 0, 3, 1.6, 3, 'tube'], [0xc2452f, 2.6, 1, 0, 2.6, 5, 0.4], [0xc2452f, -2.6, 1, 0, 2.6, 5, 0.4], [0xc2452f, 0, 1, 2.6, 0.4, 5, 2.6], [0xc2452f, 0, 1, -2.6, 0.4, 5, 2.6], ['glass', 0, 12, 1.9, 1.6, 1.6, 1, 'ball']]);
    const fire = k.body([[0xffb347, 0, -6, 0, 2.4, 7.4, 2.4, 'cone']]); fire.rotation.x = Math.PI; fire.position.y = -4; fire.children[0].material = new THREE.MeshBasicMaterial({ color: 0xffb347 }); rocket.add(fire);
    k.mover(rocket, (o, t, T) => { const f = T < 25 ? 1 - ease((T - 2) / 9) : ease((T - 34) / 10) ** 1.6; o.position.set(52, 0.6 + f * 120, -24); fire.visible = f > 0.002 && f < 0.999; fire.scale.y = 0.8 + Math.sin(t * 23) * 0.2; });
    const rover = k.body([[WHITE, 0, 1.2, 0, 4.6, 1, 2.6], ['glass', 0.6, 2.2, 0, 2, 1.4, 2], [0xe0a030, -2, 2.2, 0, 0.3, 2.6, 0.3], ...[-1.7, 0, 1.7].flatMap((x) => [-1.5, 1.5].map((z) => [DARK, x, 0, z, 1.3, 1.3, 0.6, 'ball']))]);
    k.mover(rover, (o, t) => { const a = t * 0.11; o.position.set(Math.sin(a) * 30 - 4, 0, 24 + Math.cos(a) * 9); o.rotation.y = a; });
    // The stars, and home.
    const far = []; for (let i = 0; i < 900; i++) { const [a, b] = [d() * TAU, d() * 1.3 - 0.05]; far.push(Math.sin(a) * Math.cos(b) * 600, Math.sin(b) * 600, Math.cos(a) * Math.cos(b) * 600); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(far, 3)); k.group.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false })));
    const earth = new THREE.Group(); earth.position.set(-250, 72, -260);
    earth.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 20), new THREE.MeshStandardMaterial({ color: 0x3a7fd0, fog: false, roughness: 0.6 })));
    for (let i = 0; i < 16; i++) { const [a, b] = [d() * TAU, (d() - 0.5) * 2.2]; const m = new THREE.Mesh(k.shape('leaf'), new THREE.MeshStandardMaterial({ color: i % 3 ? 0x5da35a : 0xf4f7fa, fog: false })); m.position.set(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)).multiplyScalar(23.5); m.scale.set(14 + d() * 12, 8 + d() * 8, 14); m.lookAt(earth.position); earth.add(m); }
    k.mover(earth, (o, t) => { o.rotation.y = t * 0.05; });
    return { kit: k, eye: [106, 30, 13], back: { ground: 0xa3a3a8, much: 1, fog: [260, 700], sky: '#05070f' } };
  },

  dam(site) {
    const k = new Kit(site, 54);
    for (const s of [-1, 1]) for (const [x, z, w, h] of [[88, -40, 110, 120], [98, 24, 100, 84], [76, -96, 110, 130], [112, 78, 90, 60]]) k.piece('leaf', (z + 100) % 3 ? 0x7f9a66 : 0x8b9a78, [s * x * (s > 0 && z > 0 ? 1.25 : 1), -6, z], [w, h, w * 0.9], undefined, { turn: [0, z * 0.1 + s, 0] });
    for (const s of [-1, 1]) for (let i = 0; i < 9; i++) k.piece('leaf', 0x9b9487, [s * (47 + (i % 3) * 4), i * 4, -14 + (i % 4) * 4], [13, 12, 15], undefined, { turn: [i, i * 2, 0] });
    // Blocks in an arch that leans on both sides of the valley.
    const [N, R] = [19, 74];
    const at = (i, y) => { const a = ((i + 0.5) / N - 0.5) * 1.42; const r = R - y * 0.12; return [Math.sin(a) * r, y, -Math.cos(a) * r + 58, -a]; };
    for (let c = 0; c < 11; c++) for (let i = 0; i < N; i++) { const [x, y, z, a] = at(i, c * 3.8); k.box((i + c) % 2 ? 0xd2cec4 : 0xc3beb2, x, y, z, 5.75 - c * 0.02, 3.74, 11.5 - c * 0.75, 1 + c * 2.9 + (Math.abs(i - 9) / 9) * 2.2, { turn: [0, a, 0], far: 11 }); }
    for (let i = 0; i < N; i++) { const [x, , z, a] = at(i, 42); k.box(ASPHALT, x, 41.8, z, 5.8, 0.5, 5.6, 33 + i * 0.2, { turn: [0, a, 0], how: 'pop' }); k.box(WHITE, x, 42.3, z, 5.8, 1, 0.3, 35 + i * 0.2, { turn: [0, a, 0], how: 'rise' }); }
    // The lake behind fills as the wall grows, the river in front goes on.
    const lake = k.water(210, 130, 0, 0, -82, { color: 0x3f93b8, step: 9 });
    const wave = k.movers.pop()[1];
    k.movers.push([lake, (o, t, T) => { wave(o, t, T); o.position.y = 1 + 33 * Math.min(ease((T - 4) / 32), 1 - ease((T - 49) / 5)); }]);
    k.water(24, 150, 0, 0.6, 72, { high: 0.4, step: 4 });
    // Water shot out of the foot of the wall, in arcs.
    for (const i of [-2, 0, 2]) {
      const [x, , z] = at(9 + i, 0);
      const g = k.body(Array.from({ length: 16 }, () => [0xe6f6fc, 0, 0, 0, 1, 1, 1, 'leaf']));
      k.mover(g, (o, t, T) => { const s = Math.min(ease((T - 37) / 1.6), 1 - ease((T - 47) / 1.5)); o.visible = s > 0; o.position.set(x, 0, z + 5.5); o.children.forEach((m, n) => { const f = ((n / 16 + t * 0.55) % 1); m.position.set(Math.sin(n * 7) * 0.4, 13 + f * 5 - f * f * 18, f * 20); m.scale.setScalar((1.5 + f * 2.6) * s + 0.01); }); });
    }
    k.smoke(0, 0.5, 8, { size: 9, high: 9, seen: [38, 48] });
    for (const x of [-24, 24]) { k.box(CONCRETE, x, 0, 26, 15, 8, 12, 26, { how: 'rise', long: 2.4 }); k.box('glass', x, 2, 32.1, 12, 3.4, 0.2, 29, { how: 'pop' }); k.box(0x3f78b8, x, 8, 26, 16, 1, 13, 30); }
    k.crane(-34, 14, 60, 44, { look: 0.8, load: [0xd2cec4, 4, 3, 4] }); k.crane(16, -34, 62, 40, { look: -1.6, phase: 2, load: [0xd2cec4, 4, 3, 4] });
    k.wood(80, 130, (x, z) => Math.abs(x) < 48 || z < 0, { seed: 9 });
    return { kit: k, eye: [128, 56, 15], back: { ground: 0x94aa72, much: 0.85, fog: [150, 420] } };
  },

  winter(site) {
    const k = new Kit(site, 52);
    const [LOG, LOG2, SNOW] = [0xa8713f, 0x8f5d33, 0xf6f9fc];
    k.plane(0xbcdcec, 54, 34, 8, 0.06, 22, { roughness: 0.15 });
    const d = dice(88);
    for (let i = 0; i < 30; i++) { const a = (i / 30) * TAU; k.piece('ball', SNOW, [8 + Math.sin(a) * 28, 0, 22 + Math.cos(a) * 18], [6 + d() * 3, 2 + d(), 5]); }
    /** A cabin of logs laid crosswise, its roof under snow. */
    const cabin = (x, z, w, e, n, from, turned) => {
      const pace = 12 / n;
      const put = (color, a, y, b, sx, sy, sz, t, o = {}) => k.piece(o.shape ?? 'box', color, turned ? [x + b, y, z - a] : [x + a, y, z + b], turned && !o.turn ? [sz, sy, sx] : [sx, sy, sz], t, o);
      for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
        const y = 0.6 + i * 0.92;
        const round = (p, q, t) => k.bar(i % 2 ? LOG : LOG2, p, q, 0.95, t, { shape: 'tube', long: 1 });
        const spot = (a, b) => (turned ? [x + b, y, z - a] : [x + a, y, z + b]);
        round(spot(-w / 2 - 0.9, (s * e) / 2), spot(w / 2 + 0.9, (s * e) / 2), from + i * pace + (s + 1) * 0.2);
        round(spot((s * w) / 2, -e / 2 - 0.9), spot((s * w) / 2, e / 2 + 0.9), from + i * pace + 0.5 + (s + 1) * 0.2);
      }
      const top = 0.6 + n * 0.92;
      put('glass', -w * 0.22, 2.9, e / 2 + 0.4, 2.4, 2, 0.4, from + 13, { how: 'pop' }); put('glass', w * 0.28, 2.9, e / 2 + 0.4, 2.4, 2, 0.4, from + 13.4, { how: 'pop' }); put(0x7a2f26, 0, 1.9, e / 2 + 0.4, 1.9, 3.6, 0.4, from + 13.8, { how: 'pop' });
      const turn = turned ? [0, Math.PI / 2, 0] : null;
      const h = e * 0.46;
      k.piece('roof', LOG2, [x, top + h / 2 - 0.3, z], [w + 1, h, e + 0.6], from + 14.6, { turn, long: 2 }); k.piece('roof', SNOW, [x, top + h / 2 + 0.55, z], [w + 3, h + 0.7, e + 3.4], from + 17, { turn, long: 2 });
      put(BRICK, w * 0.3, top + h * 0.75, -e * 0.16, 1.5, h + 1.4, 1.5, from + 18.4); const s = turned ? [x - e * 0.16, z - w * 0.3] : [x + w * 0.3, z - e * 0.16];
      k.smoke(s[0], top + h * 1.3 + 1.2, s[1], { size: 2.4, high: 14, color: 0xe3e8ee, seen: [from + 20, 46.4] });
    };
    cabin(-6, -10, 18, 13, 7, 1, false); cabin(-36, -4, 13, 10, 6, 6, true); cabin(26, -18, 13, 10, 6, 11, false); cabin(-26, -36, 14, 10, 6, 16, false); cabin(50, -4, 11, 9, 5, 19, true); cabin(-30, 24, 11, 9, 5, 14, true);
    for (const [x, z] of [[8, 1], [12, -6]]) for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) k.bar(i % 2 ? LOG : LOG2, [x - 4, 0.55 + r * 0.85, z + i * 1.05 + r * 0.5], [x + 4, 0.55 + r * 0.85, z + i * 1.05 + r * 0.5], 1, undefined, { shape: 'tube' });
    k.wood(170, 150, (x, z) => (Math.hypot(x - 8, (z - 22) * 1.4) < 34) || [[-6, -10, 15], [-36, -4, 12], [26, -18, 12], [-26, -36, 12], [50, -4, 11], [-30, 24, 11], [10, -2, 10]].some(([a, b, r]) => Math.hypot(x - a, z - b) < r), { pine: true, snow: true, leaf: 0x5d8a72, seed: 57 });
    k.hills(0xe9f0f6, 190, { high: 130 });
    [[0xc2452f, 0], [0x2f6fb5, 2.1], [0x2f8f6b, 4.2]].forEach(([c, p]) => k.mover(k.body([[c, 0, 1, 0, 0.9, 1.7, 0.7], [DARK, 0, 0.1, 0, 0.7, 1, 0.5], [0xe8c39e, 0, 2.7, 0, 0.7, 0.7, 0.7, 'ball'], [c, 0, 3.2, 0, 0.7, 0.6, 0.7, 'cone']]), (o, t) => { const a = t * 0.42 + p; o.position.set(8 + Math.sin(a) * 17, 0.1, 22 + Math.sin(a * 2) * 7); o.rotation.set(0, a, Math.sin(a * 2) * 0.12); }));
    const n = 700; const fall = new Float32Array(n * 3); for (let i = 0; i < n; i++) { fall[i * 3] = (d() - 0.5) * 190; fall[i * 3 + 1] = d() * 70; fall[i * 3 + 2] = (d() - 0.5) * 190; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(fall.slice(), 3));
    k.mover(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.75 })), (_, t) => { const p = g.attributes.position; for (let i = 0; i < n; i++) p.setXYZ(i, fall[i * 3] + Math.sin(t * 0.5 + i) * 2, (((fall[i * 3 + 1] - t * 4) % 70) + 70) % 70, fall[i * 3 + 2]); p.needsUpdate = true; }).frustumCulled = false;
    return { kit: k, eye: [96, 32, 7], back: { ground: 0xf4f8fb, much: 1, fog: [120, 360] } };
  },
};

/** Makes a scene: `group`, `place(t)`, `eye`, `back`, `dispose()`. */
export function scene(id, site) {
  const { kit, ...rest } = MAKERS[id](site);
  kit.finish();
  return { ...rest, group: kit.group, round: kit.round, place: (t) => kit.place(t), dispose: () => kit.dispose(), pieces: () => [...kit.sets.values()].filter((s) => !s.still).flatMap((s) => s.list) };
}
export const MADE = Object.keys(MAKERS);
