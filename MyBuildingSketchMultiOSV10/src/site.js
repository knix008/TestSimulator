// The moving backgrounds of the start page: twenty places where something is built. Here is what they
// share (sky, sun, ground, camera) and the first, a tower that goes up inside its own blueprint while a
// crane turns; the timber village is in village.js, the others in scenes.js. Metres, y up.
import * as THREE from './vendor/three/three.module.js';
import { Village } from './village.js';
import { scene } from './scenes.js';

const [BX, BZ, BAY, H, FLOORS] = [6, 4, 4.2, 3.5, 10];
const [W, D] = [BX * BAY, BZ * BAY];
const GO = 46;
const STAY = 9;
const BACK = 4;
/** From where the first two are seen: distance, height, the height looked at; and what lies around them. */
const TOWER = { side: true, eyes: { far: [150, 46, 21], near: [92, 34, 24], above: [104, 118, 10], street: [112, 7, 24] }, back: { ground: 0x8fa97c, much: 0.55, fog: [135, 320] } };
const VILLAGE = { eyes: { far: [112, 40, 5], near: [70, 25, 5], above: [82, 96, 0], street: [66, 8, 8] }, back: { ground: 0x86ab62, much: 0.9, fog: [150, 420] } };
/** The others are described by the far view alone. */
const eyes = ([d, h, to]) => ({ far: [d, h, to], near: [d * 0.64, h * 0.68, to * 1.05], above: [d * 0.72, h + d * 0.62, to * 0.4], street: [d * 0.74, 7, to + 3] });
const clamp = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };
/** The same numbers every time, so the town does not jump about. */
const chance = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

export class Site {
  constructor(host) {
    this.host = host;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    r.shadowMap.enabled = true;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    host.append(r.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 1, 900);
    this.time = GO * 0.56;
    this.mouse = [0, 0];
    this.near = [0, 0];
    this.slow = 0;
    this.mats = {};
    this.kind = 'tower';
    /** How far the picture is pushed up, in heights of the window: the cards cover its foot. */
    this.pushed = 0.13;
    this.speed = 1;
    this.clear = 0;
    this.build();
    addEventListener('pointermove', (e) => { this.mouse = [e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5]; }, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
    new ResizeObserver(() => this.resize()).observe(host);
  }

  mat(name, color, more = {}) { return this.mats[name] ??= new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...more }); }
  box(m, w, h, d, x = 0, y = 0, z = 0, to = this.root) {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, y + h / 2, z);
    o.castShadow = o.receiveShadow = true;
    to.add(o);
    return o;
  }
  many(g, m, n, to = this.root) {
    const o = new THREE.InstancedMesh(g, m, n);
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    to.add(o);
    return o;
  }
  /** Bars between points as one instanced mesh: masts, jibs, scaffolds. */
  bars(m, list, thick, to = this.root) {
    const o = this.many(new THREE.BoxGeometry(1, 1, 1), m, list.length, to);
    const [a, b, up, q, x] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0), new THREE.Quaternion(), new THREE.Matrix4()];
    list.forEach(([p, r], i) => {
      a.set(...p); b.set(...r);
      const l = a.distanceTo(b);
      q.setFromUnitVectors(up, b.clone().sub(a).normalize());
      o.setMatrixAt(i, x.compose(a.add(b).multiplyScalar(0.5), q, new THREE.Vector3(thick, l, thick)));
    });
    return o;
  }

  build() {
    const s = this.scene;
    this.sun = new THREE.DirectionalLight(0xffe2b8, 3.4);
    this.sun.position.set(-70, 78, 62);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -72, right: 72, top: 72, bottom: -60, near: 10, far: 260 });
    this.sun.shadow.normalBias = 0.12;
    this.sky = new THREE.HemisphereLight(0xcfe4ff, 0x8f8672, 1.5);
    this.root = new THREE.Group();
    this.worlds = { tower: { ...TOWER, group: this.root, place: (t) => this.place(this.storeys(t), t) } };
    s.add(this.sun, this.sky, this.root);
    // The ground, the dug-up site, a road.
    const flat = (m, w, d, x, y, z) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); o.rotation.x = -Math.PI / 2; o.position.set(x, y, z); o.receiveShadow = true; this.root.add(o); return o; };
    this.ground = flat(this.mat('ground', 0xa9b89a), 1600, 1600, 0, 0, 0);
    s.add(this.ground);
    flat(this.mat('earth', 0xb99a72), 66, 50, 4, 0.03, 3);
    flat(this.mat('road', 0x5c636c), 1600, 11, 0, 0.05, 36);
    const dash = this.many(new THREE.BoxGeometry(3, 0.04, 0.25), this.mat('mark', 0xf3f0e6), 60);
    const x = new THREE.Matrix4();
    for (let i = 0; i < 60; i++) dash.setMatrixAt(i, x.makeTranslation(-180 + i * 6, 0.09, 36));
    this.tower();
    this.crane();
    this.scaffold();
    this.yard();
    this.town();
  }

  /** What rises: columns, slabs, a core, and the panels that close the outside. */
  tower() {
    const t = this.rise = new THREE.Group();
    this.root.add(t);
    const concrete = this.mat('concrete', 0xc9c6be);
    const n = (BX + 1) * (BZ + 1);
    this.columns = this.many(new THREE.BoxGeometry(0.55, H, 0.55), concrete, n * FLOORS, t);
    this.slabs = Array.from({ length: FLOORS + 1 }, (_, k) => this.box(concrete, W + 1, 0.32, D + 1, 0, k * H - 0.16, 0, t));
    this.core = this.box(this.mat('core', 0xa9a69d), BAY * 1.7, 1, BAY * 1.5, 0, 0, 0, t);
    // Where each panel sits: x, z, turn.
    this.places = [];
    for (let i = 0; i < BX; i++) for (const z of [1, -1]) this.places.push([(i + 0.5) * BAY - W / 2, (z * D) / 2 + z * 0.55, 0]);
    for (let i = 0; i < BZ; i++) for (const a of [1, -1]) this.places.push([(a * W) / 2 + a * 0.55, (i + 0.5) * BAY - D / 2, Math.PI / 2]);
    this.panels = this.many(new THREE.BoxGeometry(BAY - 0.16, H - 0.55, 0.1), this.mat('glass', 0x9ed3e6, { roughness: 0.2, metalness: 0.12, emissive: 0xffc874, emissiveIntensity: 0, side: THREE.DoubleSide }), this.places.length * FLOORS, t);
    this.sills = this.many(new THREE.BoxGeometry(BAY + 0.02, 0.5, 0.34), this.mat('sill', 0xf0ece2, { roughness: 0.5 }), this.places.length * FLOORS, t);
    this.fins = this.many(new THREE.BoxGeometry(0.14, H, 0.42), this.mat('fin', 0xd9793f, { roughness: 0.5 }), this.places.length * FLOORS, t);
    // The blueprint it grows into.
    const lines = [];
    const [a, b] = [W / 2 + 0.7, D / 2 + 0.7];
    for (let k = 0; k <= FLOORS; k++) { const y = k * H; lines.push(-a, y, -b, a, y, -b, a, y, -b, a, y, b, a, y, b, -a, y, b, -a, y, b, -a, y, -b); }
    for (let i = 0; i <= BX; i++) for (const z of [b, -b]) { const p = i === 0 ? -a : i === BX ? a : i * BAY - W / 2; lines.push(p, 0, z, p, FLOORS * H, z); }
    for (let i = 1; i < BZ; i++) for (const p of [a, -a]) lines.push(p, 0, i * BAY - D / 2, p, FLOORS * H, i * BAY - D / 2);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    this.print = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x3a6df0, transparent: true, opacity: 0.42 }));
    t.add(this.print);
  }

  crane() {
    const c = this.lift = new THREE.Group();
    const yellow = this.mat('yellow', 0xf2b32e, { roughness: 0.5 });
    const [top, w] = [FLOORS * H + 10, 1.1];
    const mast = [];
    const corners = [[w, w], [-w, w], [-w, -w], [w, -w]];
    corners.forEach(([x, z], i) => { mast.push([[x, 0, z], [x, top, z]]); const [u, v] = corners[(i + 1) % 4]; for (let y = 0; y < top - 2; y += 2.2) { mast.push([[x, y, z], [u, y + 2.2, v]], [[x, y, z], [u, y, v]]); } });
    this.bars(yellow, mast, 0.17, c);
    c.position.set(-W / 2 - 6, 0, -D / 2 + 1);
    this.box(this.mat('dark', 0x4a515a), 6, 1, 6, 0, 0, 0, c);
    // What turns: the jib, the counterweight, the cab.
    const j = this.jib = new THREE.Group();
    j.position.y = top;
    c.add(j);
    const long = 37;
    const jib = [[[0, 0, 0.8], [long, 0, 0.8]], [[0, 0, -0.8], [long, 0, -0.8]], [[0, 1.7, 0], [long - 1, 1.5, 0]], [[0, 0, 0.8], [-13, 0, 0.8]], [[0, 0, -0.8], [-13, 0, -0.8]], [[0, 0, 0], [0, 8, 0]], [[0, 8, 0], [long * 0.72, 1.6, 0]], [[0, 8, 0], [-12, 0, 0]]];
    for (let x = 0; x < long - 2; x += 2) jib.push([[x, 0, 0.8], [x + 1, 1.7, 0]], [[x + 1, 1.7, 0], [x + 2, 0, 0.8]], [[x, 0, -0.8], [x + 1, 1.7, 0]], [[x + 1, 1.7, 0], [x + 2, 0, -0.8]], [[x, 0, -0.8], [x + 2, 0, 0.8]]);
    this.bars(yellow, jib, 0.19, j);
    this.box(this.mat('weight', 0x8d929a), 3, 2.4, 2, -11.5, -2.4, 0, j);
    this.box(this.mat('cab', 0xfafafa, { roughness: 0.4 }), 1.8, 2, 1.6, 1.6, -2.1, 1.7, j);
    this.cart = this.box(this.mat('dark'), 1.6, 0.5, 1.8, 0, -0.5, 0, j);
    this.rope = this.box(this.mat('dark'), 0.09, 1, 0.09, 0, 0, 0, j);
    const load = this.load = new THREE.Group();
    j.add(load);
    this.box(this.mat('steel', 0xb4502f, { roughness: 0.6 }), 6.5, 0.45, 0.5, 0, -2.6, 0, load);
    this.box(this.mat('steel'), 6.5, 0.45, 0.5, 0, -2.1, 0.1, load);
    this.bars(this.mat('dark'), [[[0, 0, 0], [-2.6, -1.7, 0]], [[0, 0, 0], [2.6, -1.7, 0]]], 0.07, load);
    this.root.add(c);
  }

  /** Tubes and boards on the front, as high as the work has come. */
  scaffold() {
    const z = D / 2 + 1.5;
    this.tubes = [];
    for (let k = 0; k < FLOORS; k++) {
      const g = new THREE.Group();
      const y = k * H;
      const list = [];
      for (let i = 0; i <= 4; i++) { const x = W / 2 - i * (BAY * 0.72); for (const d of [0, 1.4]) list.push([[x, y, z + d], [x, y + H, z + d]]); if (i < 4) list.push([[x, y + 1.1, z + 1.4], [x - BAY * 0.72, y + 1.1, z + 1.4]], [[x, y, z + 1.4], [x - BAY * 0.72, y + H, z + 1.4]]); }
      this.bars(this.mat('tube', 0x8f9aa8, { metalness: 0.5, roughness: 0.4 }), list, 0.09, g);
      this.box(this.mat('board', 0xcda06a), BAY * 2.88, 0.09, 1.3, W / 2 - BAY * 1.44, y + 0.02, z + 0.7, g);
      this.root.add(g);
      this.tubes.push(g);
    }
  }

  lorry(x, z, turn, tone, bed, to = this.root) {
    const g = new THREE.Group();
    this.box(this.mat(`cab${tone}`, tone, { roughness: 0.4 }), 2.1, 2.4, 2.4, 3.6, 0.7, 0, g);
    this.box(this.mat('pane', 0x2b3b49, { roughness: 0.2 }), 0.1, 0.9, 2, 4.68, 1.9, 0, g);
    this.box(this.mat(`bed${bed}`, bed), 6, bed === 0xa58156 ? 1.7 : 0.5, 2.4, -0.6, 1, 0, g);
    const wheel = this.many(new THREE.CylinderGeometry(0.55, 0.55, 0.4, 14), this.mat('tyre', 0x23272c), 6, g);
    const m = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    [[3.6, 1.1], [3.6, -1.1], [-1, 1.1], [-1, -1.1], [-2.6, 1.1], [-2.6, -1.1]].forEach(([a, b], i) => wheel.setMatrixAt(i, m.setPosition(a, 0.55, b)));
    g.position.set(x, 0, z); g.rotation.y = turn;
    to.add(g);
    return g;
  }

  /** Machines, huts, stacks, a fence. */
  yard() {
    this.lorry(21, 21, 0.3, 0x2f6fb5, 0xa58156);
    this.passing = [this.lorry(-60, 33.6, 0, 0xc2452f, 0x9aa1aa), this.lorry(60, 38.6, Math.PI, 0x2f8f6b, 0xa58156)];
    // The excavator: its body turns, its arm digs.
    const e = this.digger = new THREE.Group();
    const orange = this.mat('orange', 0xe8842a, { roughness: 0.5 });
    for (const z of [-1.2, 1.2]) this.box(this.mat('tyre'), 4.2, 0.9, 0.7, 0, 0, z, e);
    const body = this.body = new THREE.Group();
    body.position.y = 1;
    e.add(body);
    this.box(orange, 3.2, 1.5, 2.6, -0.5, 0, 0, body);
    this.box(this.mat('pane'), 1.3, 1.5, 1.1, 0.6, 1.4, 0.6, body);
    const arm = this.arm = new THREE.Group();
    arm.position.set(1, 0.8, -0.4);
    body.add(arm);
    this.bars(orange, [[[0, 0, 0], [3, 2.6, 0]]], 0.5, arm);
    const fore = this.fore = new THREE.Group();
    fore.position.set(3, 2.6, 0);
    arm.add(fore);
    this.bars(orange, [[[0, 0, 0], [1.6, -3, 0]]], 0.38, fore);
    this.box(this.mat('dark'), 1.1, 0.9, 1.2, 1.5, -3.8, 0, fore);
    e.position.set(27, 0, 8);
    this.root.add(e);
    const heap = new THREE.Mesh(new THREE.ConeGeometry(4.2, 2.6, 9), this.mat('earth'));
    heap.position.set(33.5, 1.2, 3); heap.castShadow = heap.receiveShadow = true;
    this.root.add(heap);
    // Huts, stacked beams, pallets of bricks.
    for (const [x, y, c] of [[-21, 0, 0xe9edf2], [-21, 2.7, 0x4b86c6]]) { this.box(this.mat(`hut${c}`, c), 8, 2.6, 3, x, y, 20); this.box(this.mat('pane'), 5.6, 0.9, 0.1, x, y + 1.1, 21.55); }
    for (let i = 0; i < 9; i++) this.box(this.mat('steel'), 8, 0.36, 0.42, -4, 0.1 + Math.floor(i / 3) * 0.45, 20 + (i % 3) * 0.8);
    for (let i = 0; i < 4; i++) this.box(this.mat('brick', 0xb5634a), 1.6, 1.3, 1.6, 6 + (i % 2) * 2.2, 0, 19.5 + Math.floor(i / 2) * 2.2);
    const post = this.many(new THREE.BoxGeometry(2.9, 1.7, 0.08), this.mat('fence', 0xf4f1e8), 40);
    const x = new THREE.Matrix4();
    for (let i = 0; i < 40; i++) { const side = i < 22; x.makeRotationY(side ? 0 : Math.PI / 2); x.setPosition(side ? -28 + i * 3 : i < 31 ? 37.5 : -29.5, 0.9, side ? 28.5 : -8 + ((i - 22) % 9) * 3 + (i < 31 ? 12 : 12)); post.setMatrixAt(i, x); }
  }

  /** The town around, paler with the distance, and its trees. */
  town() {
    const dice = chance(77);
    const spots = [];
    for (let i = -9; i <= 9; i++) for (let k = -8; k <= 3; k++) { const [x, z] = [i * 27 + dice() * 7, k * 25 + 6 + dice() * 5]; if ((Math.abs(x) < 46 && z > -34 && z < 42) || Math.abs(z - 36) < 17 || (x > -60 && x < 70 && z > 40)) continue; spots.push([x, z]); }
    const o = this.many(new THREE.BoxGeometry(1, 1, 1), this.mat('town', 0xffffff), spots.length);
    const [x, c] = [new THREE.Matrix4(), new THREE.Color()];
    const tones = [0xe9e4d8, 0xd9dee6, 0xe0c9b4, 0xcfd9d2, 0xc9d3df];
    spots.forEach(([a, b], i) => { const h = 6 + dice() ** 2 * 34; x.makeScale(11 + dice() * 8, h, 10 + dice() * 8); x.setPosition(a, h / 2, b); o.setMatrixAt(i, x); o.setColorAt(i, c.set(tones[Math.floor(dice() * tones.length)])); });
    const n = 90;
    const leaf = this.many(new THREE.IcosahedronGeometry(1.9, 1), this.mat('leaf', 0x6f9f57), n);
    const stem = this.many(new THREE.CylinderGeometry(0.18, 0.24, 2.4, 6), this.mat('stem', 0x7b5b3e), n);
    for (let i = 0; i < n; i++) { const a = -200 + i * 4.6 + dice(); const z = i % 2 ? 44 : 29.8 + (Math.abs(a) < 42 ? 100 : 0); const k = 0.8 + dice() * 0.6; stem.setMatrixAt(i, x.makeTranslation(a, 1.2, z)); x.makeScale(k, k * 1.15, k); x.setPosition(a, 3.6, z); leaf.setMatrixAt(i, x); }
  }

  /** Everything where it belongs when `p` storeys are done. */
  place(p, t) {
    const [m, q, v, one] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(1, 1, 1)];
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    let i = 0;
    for (let k = 0; k < FLOORS; k++) for (let a = 0; a <= BX; a++) for (let b = 0; b <= BZ; b++) {
      const g = ease((p - k) * 2.2 - (a + b) * 0.05);
      if (g <= 0) this.columns.setMatrixAt(i++, none); else { m.makeScale(1, g, 1); m.setPosition(a * BAY - W / 2, k * H + (g * H) / 2, b * BAY - D / 2); this.columns.setMatrixAt(i++, m); }
    }
    this.columns.instanceMatrix.needsUpdate = true;
    this.slabs.forEach((s, k) => { const g = k ? ease((p - (k - 1) - 0.55) * 2.3) : 1; s.visible = g > 0; s.position.y = k * H + (1 - g) * 5; s.scale.set(0.6 + 0.4 * g, 1, 0.6 + 0.4 * g); });
    const high = Math.max(0.5, Math.min(FLOORS, p + 1.2) * H + (p >= FLOORS ? 2.5 : 0));
    this.core.scale.y = high; this.core.position.y = high / 2;
    // Panels come from outside and follow three storeys behind.
    const up = new THREE.Vector3(0, 1, 0);
    i = 0;
    for (let k = 0; k < FLOORS; k++) this.places.forEach(([x, z, r], n) => {
      const g = ease((p - k - 2.6) * 1.6 - (n / this.places.length) * 0.9);
      if (g <= 0) { for (const o of [this.panels, this.sills, this.fins]) o.setMatrixAt(i, none); i++; return; }
      const far = (1 - g) * 7;
      const [ox, oz] = r ? [Math.sign(x), 0] : [0, Math.sign(z)];
      q.setFromAxisAngle(up, r);
      const y = k * H;
      this.panels.setMatrixAt(i, m.compose(v.set(x + ox * far, y + H / 2 + 0.28, z + oz * far), q, one));
      this.sills.setMatrixAt(i, m.compose(v.set(x + ox * far, y + 0.12, z + oz * far), q, one));
      const s = BAY / 2;
      this.fins.setMatrixAt(i, m.compose(v.set(x + ox * (far + 0.16) - (r ? 0 : s), y + H / 2, z + oz * (far + 0.16) - (r ? s : 0)), q, one));
      i++;
    });
    for (const o of [this.panels, this.sills, this.fins]) o.instanceMatrix.needsUpdate = true;
    this.tubes.forEach((g, k) => { g.visible = k < p + 0.3 && k > p - 5.5 && p < FLOORS + 2; });
    this.print.material.opacity = (this.dark ? 0.6 : 0.45) * (1 - 0.8 * clamp((p - FLOORS) / 2.6));
    // The crane swings from the stack to the work.
    const w = t * 0.16;
    this.jib.rotation.y = -0.35 + Math.sin(w) * 0.95;
    const out = 21 + Math.sin(w * 1.7) * 8;
    const drop = 13 + Math.sin(w * 2.3 + 1) * 6;
    this.cart.position.x = out;
    this.rope.position.set(out, -drop / 2, 0); this.rope.scale.y = drop;
    this.load.position.set(out, -drop, 0); this.load.rotation.y = Math.sin(w * 1.3) * 0.5;
    this.body.rotation.y = Math.sin(t * 0.35) * 0.9;
    this.arm.rotation.z = -0.25 + Math.sin(t * 0.7) * 0.28;
    this.fore.rotation.z = Math.sin(t * 0.7 + 1.2) * 0.45;
    this.passing[0].position.x = ((t * 7) % 300) - 150;
    this.passing[1].position.x = 150 - ((t * 6 + 90) % 300);
  }

  /** The storeys done at a moment of the round: up, a while finished, down again. */
  storeys(t) {
    const c = t % (GO + STAY + BACK);
    return c < GO ? (c / GO) * (FLOORS + 3.8) : c < GO + STAY ? FLOORS + 3.8 : (1 - ease((c - GO - STAY) / BACK)) * (FLOORS + 3.8);
  }

  /** How fast it goes (1: as it is meant, 0: not at all), how clear (0 to 1: gone), from where it is
   *  seen, in what light ('theme': by day, or by night in dark colours). */
  set({ speed = 1, clear = 0, view = 'far', light = 'theme' }) {
    Object.assign(this, { speed, clear, view, light });
    this.renderer.domElement.style.opacity = this.swapping ? 0 : 1 - clear;
    if (this.last) this.theme(...this.last);
    this.wake();
  }

  /** Makes a place when it is first wanted. */
  open(kind) {
    if (this.worlds[kind]) return;
    const w = kind === 'village' ? Object.assign(new Village(this), VILLAGE) : scene(kind, this);
    w.eyes ??= { ...eyes(w.eye), ...(w.street && { street: w.street }) };
    this.worlds[kind] = w;
    this.scene.add(w.group);
  }
  /** Shows another background; `soft` fades from one into the other. Only what is on show is kept,
   *  besides the first two. */
  change(kind, soft = false) {
    clearTimeout(this.swapping);
    this.swapping = 0;
    const look = this.renderer.domElement.style;
    const swap = () => {
      this.swapping = 0;
      const other = kind !== this.kind;
      this.open(kind);
      this.kind = kind;
      for (const [k, w] of Object.entries(this.worlds)) {
        w.group.visible = k === kind;
        if (k !== kind && w.dispose) { this.scene.remove(w.group); w.dispose(); delete this.worlds[k]; }
      }
      // One arrives while the work is well under way, not at an empty ground.
      if (other) this.time = (this.worlds[kind].round ?? GO) * 0.5;
      if (this.last) this.theme(...this.last);
      this.resize();
      look.opacity = 1 - this.clear;
    };
    if (kind === this.kind || !soft) { swap(); return; }
    look.opacity = 0;
    this.swapping = setTimeout(swap, 600);
  }

  /** Where the horizon runs, from 0 at the top of the window to 1 at its foot. */
  horizon() {
    const [d, h, to] = this.worlds[this.kind].eyes[this.view ?? 'far'];
    return Math.min(0.62, Math.max(0.06, 0.5 - (h - to) / d / Math.tan((this.camera.fov * Math.PI) / 360) / 2 - this.pushed));
  }
  /** Colours of the theme: the horizon melts into the page. A light of its own brings its own sky. */
  theme(colors, asked) {
    this.last = [colors, asked];
    const { back } = this.worlds[this.kind];
    const own = { day: '#e9f0f7', dusk: '#f3c7a0', night: '#101a2c' }[this.light];
    const [bg, accent] = [back.sky ?? own ?? colors.bg, colors.accent];
    const dusk = this.light === 'dusk';
    const dark = own ? this.light === 'night' : asked;
    this.dark = dark;
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const g = c.getContext('2d');
    const s = g.createLinearGradient(0, 0, 0, 256);
    const low = new THREE.Color(bg);
    const hex = (k) => `#${k.getHexString()}`;
    const edge = this.horizon();
    if (back.sky) { s.addColorStop(0, hex(low.clone().multiplyScalar(0.6))); s.addColorStop(edge, bg); } else {
      s.addColorStop(0, hex(low.clone().lerp(new THREE.Color(dark ? 0x0a1730 : dusk ? 0x5b6fa8 : 0x7fb2e6), dark ? 0.7 : 0.62)));
      s.addColorStop(edge * 0.7, hex(low.clone().lerp(new THREE.Color(dark ? 0x3a3560 : dusk ? 0xff9a62 : 0xffe3c2), dark ? 0.35 : 0.5)));
      s.addColorStop(edge, bg);
    }
    g.fillStyle = s;
    g.fillRect(0, 0, 4, 256);
    this.scene.background?.dispose?.();
    this.scene.background = new THREE.CanvasTexture(c);
    this.scene.background.colorSpace = THREE.SRGBColorSpace;
    this.scene.fog = new THREE.Fog(low, ...back.fog);
    this.print.material.color.set(accent);
    this.sun.color.set(dark ? 0x9db8ff : dusk ? 0xff9b5c : 0xffe2b8);
    this.sun.position.set(-70, dusk ? 34 : 78, 62);
    this.sun.intensity = dark ? 1.5 : dusk ? 2.8 : 3.4;
    this.sky.intensity = dark ? 0.55 : dusk ? 0.9 : 1.5;
    this.mats.glass.emissiveIntensity = dark ? 0.75 : dusk ? 0.4 : 0;
    this.mats.hill?.color.set(low).lerp(new THREE.Color(0x6f9a5c), dark ? 0.3 : 0.8);
    this.mats.ground.color.set(low).lerp(new THREE.Color(back.ground), back.much - (dark && !back.sky ? 0.3 : 0));
    this.ground.position.y = back.level ?? 0;
    this.draw();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.size = [w, h];
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // The tower stands where a wide window leaves room beside the cards; the village lies all across.
    const free = Math.max(0, w - 1240) / 4;
    this.camera.setViewOffset(w, h, this.worlds[this.kind].side ? -Math.max(w * 0.2, free > 80 ? w / 2 - free : 0) : 0, h * this.pushed, w, h);
    this.draw();
  }

  draw() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w) return;
    // The page may still have been settling when it was measured.
    if (w !== this.size?.[0] || h !== this.size[1]) { this.resize(); return; }
    this.near = this.near.map((v, i) => v + (this.mouse[i] - v) * 0.06);
    const a = 0.62 + Math.sin(this.time * 0.05) * 0.16 + this.near[0] * 0.25;
    const [far, up, to] = this.worlds[this.kind].eyes[this.view ?? 'far'];
    this.camera.position.set(Math.sin(a) * far, up + this.near[1] * up * 0.3, Math.cos(a) * far);
    this.camera.lookAt(0, to, 0);
    this.worlds[this.kind].place(this.time);
    this.renderer.render(this.scene, this.camera);
  }

  /** Runs while the start page is on show. A weak computer, or one asked for less motion, gets a still picture. */
  run(on) { this.on = on; if (on) { requestAnimationFrame(() => this.draw()); this.wake(); } }
  /** Nothing to do for a site that stands still or cannot be seen. */
  moves() { return this.speed > 0 && this.clear < 1; }
  wake() {
    if (this.going || !this.on || this.still || !this.moves() || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.going = true;
    let last = performance.now();
    const step = (now) => {
      if (!this.on || this.still || document.hidden || this.covered || !this.moves()) { this.going = false; return; }
      requestAnimationFrame(step);
      const dt = now - last;
      if (dt < 30) return;
      last = now;
      // Several long frames in a row: it is too much for this computer.
      this.slow = dt > 110 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
      if (this.slow > 12) { this.still = true; return; }
      this.time += (Math.min(dt, 100) / 1000) * this.speed;
      this.draw();
    };
    requestAnimationFrame(step);
  }
  /** The page was scrolled: nothing moves behind the cards. */
  cover(yes) { if (this.covered === yes) return; this.covered = yes; if (!yes) this.wake(); }
}
