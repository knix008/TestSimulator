// The building in 3D: floors with their walls, and on them what is in gear.js. There is one stage
// for as long as the program runs; it draws only when something changed.
import * as THREE from './three/three.module.js';
import { OrbitControls } from './three/OrbitControls.js';
import { RoomEnvironment } from './three/RoomEnvironment.js';
import { DOOR, DOOR_HIGH, MODELS, door, gear, own } from './gear.js';
import { ITEMS, interior } from './interior.js';

const HIGH = 2.7; const THICK = 0.14; const SLAB = 0.18;
/** Gives back what a thing took of the graphics card. A box can have a material for each side. */
const waste = (o) => { o.geometry?.dispose(); for (const m of [o.material ?? []].flat()) if (own(m)) { m.map?.dispose(); m.dispose(); } };
const rad = (d) => (d * Math.PI) / 180;

/** The nearest place on a wall: { x, z, off, side (degrees to look away from it), along }. Metres. */
export function nearest(walls, x, z) {
  let best = null;
  walls.forEach(([ax, az, bx, bz], i) => {
    const dx = bx - ax; const dz = bz - az; const n = Math.hypot(dx, dz) || 1; const k = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (n * n)));
    const px = ax + dx * k; const pz = az + dz * k; const off = Math.hypot(x - px, z - pz);
    if (best && off >= best.off) return;
    // Which side of the wall it is on.
    const s = (x - ax) * dz - (z - az) * dx >= 0 ? 1 : -1; const nx = (dz / n) * s; const nz = (-dx / n) * s;
    best = { i, x: px, z: pz, off, k, n, nx, nz, turn: Math.atan2(nx, nz) * 180 / Math.PI };
  });
  return best;
}

export class Stage {
  constructor() {
    this.view = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    Object.assign(this.view, { toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.86 });
    this.view.shadowMap.enabled = true; this.view.shadowMap.type = THREE.PCFShadowMap;
    this.canvas = this.view.domElement; this.canvas.tabIndex = -1;
    this.scene = new THREE.Scene();
    const env = new THREE.PMREMGenerator(this.view); this.scene.environment = env.fromScene(new RoomEnvironment(), 0.04).texture; this.scene.environmentIntensity = 0.5; env.dispose();
    this.sun = new THREE.DirectionalLight('#fff4e2', 1.9); this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.02; this.scene.add(this.sun, this.sun.target);
    this.eye = new THREE.PerspectiveCamera(38, 1, 0.05, 600);
    this.turn = new OrbitControls(this.eye, this.canvas);
    Object.assign(this.turn, { maxPolarAngle: 1.5, minDistance: 0.35, maxDistance: 160, screenSpacePanning: false, zoomToCursor: true });
    this.turn.addEventListener('change', () => this.draw());
    this.canvas.addEventListener('webglcontextrestored', () => this.draw());
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.floors = []; this.ray = new THREE.Raycaster(); this.placed = () => {}; this.clear = false;
  }
  /** Shows the picture in `box`, and tells `placed` after every drawing. */
  attach(box, placed) {
    this.placed = placed; box.prepend(this.canvas); this.size?.disconnect(); this.size = new ResizeObserver(() => this.fit()); this.size.observe(box); this.fit();
  }
  fit() {
    const b = this.canvas.parentElement; if (!b?.clientWidth || !b.clientHeight) return;
    this.view.setPixelRatio(Math.min(2, devicePixelRatio)); this.view.setSize(b.clientWidth, b.clientHeight, false); this.eye.aspect = b.clientWidth / b.clientHeight; this.eye.updateProjectionMatrix(); this.draw();
  }
  draw() { if (this.wanted) return; this.wanted = requestAnimationFrame(() => { this.wanted = 0; this.frame(); }); }
  frame() {
    if (!this.canvas.isConnected) return;
    const now = performance.now(); const step = Math.min(0.1, (now - (this.last ?? now)) / 1000); this.last = now; let more = false;
    if (this.flight) {
      const f = this.flight; f.k = Math.min(1, f.k + step / 0.7 + 0.001); const e = 1 - (1 - f.k) ** 3; this.eye.position.lerpVectors(f.from, f.to, e); this.turn.target.lerpVectors(f.at, f.look, e);
      if (f.k >= 1) this.flight = null; else more = true; this.turn.update();
    }
    for (const f of this.floors) for (const o of f.things) {
      if (!o) continue;
      const { leaf, wanted } = o.userData; if (leaf && Math.abs(leaf.rotation.y - wanted) > 0.004) { leaf.rotation.y += (wanted - leaf.rotation.y) * Math.min(1, step * 6 + 0.02); more = true; }
      // From afar a device would be a dot: it is drawn larger there, and true to size nearby.
      if (o.userData.grows) { const k = Math.min(4.5, Math.max(1, this.eye.position.distanceTo(o.getWorldPosition(new THREE.Vector3())) / 3.2)); if (o.userData.body.scale.x !== k) o.userData.body.scale.setScalar(k); }
    }
    this.view.render(this.scene, this.eye); this.placed();
    if (more) this.draw(); else this.last = undefined;
  }

  /** floors: [{ width, shape, picture (an image or null), walls, more (things that cannot be
   *  chosen), spots: [{ kind, model, x, y, z, turn, size }] }].
   *  Places in thousandths. `stay` keeps the point of view. */
  build(floors, stay = false) {
    for (const f of this.floors) f.root.traverse(waste);
    this.world.clear();
    // So far apart that one looks into each floor from the usual point of view.
    const storey = Math.max(6.2, ...floors.map((f) => (f.width / f.shape) * 0.78));
    this.floors = floors.map((f, n) => {
      const w = f.width; const d = w / f.shape; const root = new THREE.Group(); root.position.y = n * storey; this.world.add(root);
      const out = { root, w, d, walls: f.walls.map(([a, b, c, e]) => [(a / 1000 - 0.5) * w, (b / 1000 - 0.5) * d, (c / 1000 - 0.5) * w, (e / 1000 - 0.5) * d]), things: [], pieces: [], spots: f.spots };
      const side = new THREE.MeshStandardMaterial({ color: '#aab4c0', roughness: 0.8 }); const top = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.72 });
      if (f.picture) { const t = new THREE.Texture(f.picture); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true; top.map = t; } else top.color.set('#dfe5ec');
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, SLAB, d), [side, side, top, side, side, side]); slab.position.y = -SLAB / 2; slab.receiveShadow = slab.castShadow = true; slab.userData.floor = n; root.add(slab); out.slab = slab;
      for (const s of f.more ?? []) { const o = this.thing(out, s, n, -1); o.traverse((m) => { delete m.userData.spot; }); }
      f.spots.forEach((s, i) => { out.things.push(this.thing(out, s, n, i)); });
      this.wall(out);
      return out;
    });
    const w = Math.max(6, ...this.floors.map((f) => f.w)); const d = Math.max(6, ...this.floors.map((f) => f.d)); const h = (this.floors.length - 1) * storey; const r = Math.hypot(w, d) / 2 + h * 0.6;
    this.extent = { w, d, h, r };
    this.sun.position.set(r * 0.7, h + r * 1.5, r * 0.55); this.sun.target.position.set(0, h / 2, 0); Object.assign(this.sun.shadow.camera, { left: -r * 1.2, right: r * 1.2, top: r * 1.2, bottom: -r * 1.2, near: 0.5, far: r * 4 + h }); this.sun.shadow.camera.updateProjectionMatrix();
    if (!stay) this.home(false);
    this.draw();
  }
  at(f, s) { return [(s.x / 1000 - 0.5) * f.w, (s.y / 1000 - 0.5) * f.d]; }
  thing(f, s, n, i) {
    if (!s.kind) return null;
    // A camera or terminal that is only planned looks like one.
    const planned = s.kind === 'item' && !ITEMS[s.model]; const kind = planned ? (MODELS.camera[s.model] ? 'camera' : 'device') : s.kind;
    const [x, z] = this.at(f, s); let o; const near = nearest(f.walls, x, z); const fixed = near && near.off < 0.45;
    if (s.kind === 'door') { o = door(); o.position.set(x, 0, z); o.rotation.y = fixed ? Math.atan2(-(f.walls[near.i][3] - f.walls[near.i][1]), f.walls[near.i][2] - f.walls[near.i][0]) : rad(s.turn ?? 0); if (fixed) { o.position.x = near.x; o.position.z = near.z; } }
    else if (s.kind === 'zone') { o = new THREE.Group(); const m = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.03, 48), new THREE.MeshStandardMaterial({ color: '#111', emissive: '#22c55e', emissiveIntensity: 0.9, transparent: true, opacity: 0.55 })); m.position.y = 0.02; o.add(m); o.position.set(x, 0, z); o.userData.state = (v) => m.material.emissive.set({ granted: '#22c55e', denied: '#f59e0b', alarm: '#ef4444' }[v.color] ?? '#3b82f6'); }
    else if (kind === 'item') {
      const it = ITEMS[s.model]; const k = (s.size ?? 100) / 100; o = new THREE.Group(); const body = interior(s.model, k); o.add(body); o.position.set(x, (s.z ?? it.up) / 100, z); o.rotation.y = rad(s.turn ?? 0); o.userData.high = it.h * (it.into ? 1 : k);
      if (it.into && fixed) { const w = f.walls[near.i]; o.position.x = near.x; o.position.z = near.z; o.rotation.y = Math.atan2(-(w[3] - w[1]), w[2] - w[0]); }
    } else {
      const y = (s.z ?? 130) / 100; o = new THREE.Group(); const body = gear(kind, s.model, fixed ? 0 : y); o.add(body); o.position.set(x, y, z); o.rotation.y = rad(s.turn ?? 0); o.userData = { state: body.userData.state, body, grows: fixed };
      if (fixed) { o.position.x = near.x + near.nx * (THICK / 2 + 0.002); o.position.z = near.z + near.nz * (THICK / 2 + 0.002); }
      if (planned) body.userData.state({ color: 'off', on: false });
      if (kind === 'camera') { const a = rad(74); const c = new THREE.Mesh(new THREE.CircleGeometry(5.2, 40, -Math.PI / 2 - a / 2, a), new THREE.MeshBasicMaterial({ color: '#3b9dff', transparent: true, opacity: 0.17, depthWrite: false, side: THREE.DoubleSide })); c.rotation.x = -Math.PI / 2; c.position.y = 0.025 - y; c.renderOrder = 2; c.userData.sight = true; o.add(c); }
    }
    o.traverse((m) => { if (!m.userData.sight) m.userData.spot = [n, i]; }); f.root.add(o); return o;
  }
  /** Walls, with a gap for each door in them. */
  wall(f) {
    for (const p of f.pieces) { f.root.remove(p); p.geometry.dispose(); } f.pieces = [];
    f.paint ??= [new THREE.MeshStandardMaterial({ color: '#f3f1ec', roughness: 0.85 }), new THREE.MeshStandardMaterial({ color: '#66707d', roughness: 0.7 }), new THREE.MeshStandardMaterial({ color: '#f3f1ec', emissive: '#2f7ff0', emissiveIntensity: 0.5 })];
    for (const m of f.paint) { m.transparent = this.clear; m.opacity = this.clear ? 0.24 : 1; m.depthWrite = !this.clear; m.needsUpdate = true; }
    const [face, cap, marked] = f.paint;
    f.walls.forEach(([ax, az, bx, bz], i) => {
      const n = Math.hypot(bx - ax, bz - az); const angle = Math.atan2(-(bz - az), bx - ax); const own1 = i === f.marked ? marked : face;
      const piece = (from, to, low, high) => { if (to - from < 0.01) return; const m = new THREE.Mesh(new THREE.BoxGeometry(to - from, high - low, THICK), [own1, own1, cap, own1, own1, own1]); const k = (from + to) / 2 / n; m.position.set(ax + (bx - ax) * k, (low + high) / 2, az + (bz - az) * k); m.rotation.y = angle; m.castShadow = !this.clear; m.receiveShadow = true; m.userData.wall = i; f.root.add(m); f.pieces.push(m); };
      const gaps = [...f.spots, ...(f.more ?? [])].map((s) => [s, s.kind === 'door' ? { w: DOOR, low: 0, high: DOOR_HIGH + 0.05 } : ITEMS[s.model]?.into ? { ...ITEMS[s.model], w: ITEMS[s.model].w * ((s.size ?? 100) / 100) } : null]).filter(([, h]) => h).map(([s, h]) => { const p = nearest(f.walls, ...this.at(f, s)); const up = h.low ? (s.z ?? h.up) / 100 - h.low : 0; return p && p.i === i && p.off < 0.45 ? { at: p.k * n, half: h.w / 2 + (h.low ? 0 : 0.05), low: h.low + up, high: Math.min(HIGH, h.high + up) } : null; }).filter(Boolean).sort((a, b) => a.at - b.at);
      let from = -THICK / 2; for (const g of gaps) { const a = Math.max(from, g.at - g.half); const b = Math.min(n + THICK / 2, g.at + g.half); piece(from, a, 0, HIGH); if (g.low > 0.01) piece(a, b, 0, g.low); if (HIGH - g.high > 0.01) piece(a, b, g.high, HIGH); from = Math.max(from, b); } piece(from, n + THICK / 2, 0, HIGH);
    });
  }
  /** Other walls, while they are drawn. */
  walls(n, list) { const f = this.floors[n]; f.walls = list.map(([a, b, c, e]) => [(a / 1000 - 0.5) * f.w, (b / 1000 - 0.5) * f.d, (c / 1000 - 0.5) * f.w, (e / 1000 - 0.5) * f.d]); this.wall(f); this.draw(); }
  /** Seen through or not. */
  glass(on) { this.clear = on; for (const f of this.floors) this.wall(f); this.draw(); }
  markWall(n, i) { const f = this.floors[n]; if (f && f.marked !== i) { f.marked = i; this.wall(f); this.draw(); } }
  /** How the thing at a spot stands now. */
  state(n, i, s) { this.floors[n]?.things[i]?.userData.state?.(s); this.draw(); }

  /** Where a spot is in the picture, in points; nothing when it is behind the viewer. */
  where(n, i) {
    const o = this.floors[n]?.things[i]; if (!o) return null;
    const v = o.getWorldPosition(new THREE.Vector3()); v.y += o.userData.leaf ? DOOR_HIGH + 0.45 : o.userData.high ? o.userData.high + 0.15 : o.userData.grows ? 0.2 * o.userData.body.scale.x : 0.3; v.project(this.eye); if (v.z > 1) return null;
    return [((v.x + 1) / 2) * this.canvas.clientWidth, ((1 - v.y) / 2) * this.canvas.clientHeight];
  }
  /** The left front corner of a floor, for its name. */
  corner(n) { const f = this.floors[n]; if (!f) return null; const v = new THREE.Vector3(-f.w / 2, f.root.position.y, f.d / 2).project(this.eye); return v.z > 1 ? null : [((v.x + 1) / 2) * this.canvas.clientWidth, ((1 - v.y) / 2) * this.canvas.clientHeight]; }
  aim(e) { const r = this.canvas.getBoundingClientRect(); this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.eye); }
  /** What is under the pointer: { spot: [floor, number] }, { wall }, { floor } or nothing. */
  pick(e) {
    this.aim(e); const h = this.ray.intersectObjects(this.floors.map((f) => f.root), true).filter((x) => !x.object.userData.sight);
    // Walls that are seen through let the pointer through as well.
    const first = h.find((x) => x.object.userData.spot || x.object.userData.floor !== undefined || !this.clear) ?? h[0]; if (!first) return null;
    const u = first.object.userData; const floor = this.floors.findIndex((f) => { let o = first.object; while (o && o !== f.root) o = o.parent; return Boolean(o); });
    return { floor, spot: u.spot, wall: u.wall };
  }
  /** The place under the pointer, `high` metres above floor `n`: thousandths, or nothing. */
  point(e, n = 0, high = 0) {
    this.aim(e); const f = this.floors[n]; const p = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(f.root.position.y + high)), new THREE.Vector3());
    if (!p) return null; const k = (v) => Math.round(Math.min(1000, Math.max(0, v))); return { x: k((p.x / f.w + 0.5) * 1000), y: k((p.z / f.d + 0.5) * 1000) };
  }
  /** On the wall when there is one within reach: { x, y, turn }. `deep`: half the depth of a thing that
   *  stands with its back to it. */
  snap(n, p, deep = 0, reach = 0.6 + deep) {
    const f = this.floors[n]; const w = nearest(f.walls, ...this.at(f, p)); if (!w || w.off > reach) return p;
    // Kept a little off the wall, so that it stays on its side.
    const off = THICK / 2 + 0.02 + deep; return { x: Math.round(((w.x + w.nx * off) / f.w + 0.5) * 1000), y: Math.round(((w.z + w.nz * off) / f.d + 0.5) * 1000), turn: (Math.round(w.turn) + 360) % 360 };
  }
  /** Moves one thing while it is dragged. */
  move(n, i, s) {
    const f = this.floors[n]; const old = f.things[i]; const known = old?.userData.leaf?.rotation.y; if (old) { f.root.remove(old); old.traverse(waste); }
    f.spots[i] = s; f.things[i] = this.thing(f, s, n, i); if (known !== undefined) f.things[i].userData.leaf.rotation.y = known; if (s.kind === 'door' || ITEMS[s.model]?.into) this.wall(f); this.draw();
  }

  /** Small pictures of things: [[key, object]] → Map of key to an address. Nothing of it is seen. */
  pictures(list, w = 120, h = 88) {
    const out = new Map(); const scene = new THREE.Scene(); scene.environment = this.scene.environment; scene.environmentIntensity = 0.55; const sun = new THREE.DirectionalLight('#fff4e2', 2); sun.position.set(2, 4, 3); scene.add(sun);
    const eye = new THREE.PerspectiveCamera(26, w / h, 0.01, 100); const ratio = this.view.getPixelRatio(); this.view.setPixelRatio(1); this.view.setSize(w, h, false);
    for (const [key, o] of list) {
      scene.add(o); const box = new THREE.Box3().setFromObject(o); const c = box.getCenter(new THREE.Vector3()); const r = box.getSize(new THREE.Vector3()).length() / 2;
      eye.position.copy(c).add(new THREE.Vector3(0.62, 0.5, 1).setLength((r / Math.sin(rad(13))) * 0.86)); eye.lookAt(c); this.view.render(scene, eye); out.set(key, this.canvas.toDataURL('image/png')); scene.remove(o); o.traverse(waste);
    }
    this.view.setPixelRatio(ratio); this.fit(); if (this.canvas.isConnected && this.floors.length) this.view.render(this.scene, this.eye); return out;
  }
  go(to, look, smooth = true) {
    const t = new THREE.Vector3(...to); const l = new THREE.Vector3(...look);
    if (smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches) { this.flight = { k: 0, from: this.eye.position.clone(), to: t, at: this.turn.target.clone(), look: l }; } else { this.flight = null; this.eye.position.copy(t); this.turn.target.copy(l); this.turn.update(); }
    this.draw();
  }
  /** Far enough to see everything, whatever the shape of the window. */
  far() { const { w, d, h } = this.extent; const v = Math.tan(rad(this.eye.fov / 2)); return Math.max((d * 0.86 + h * 1.15 + 2) / 2 / v, (w * 1.08) / 2 / v / this.eye.aspect) * 1.12 + d * 0.3; }
  home(smooth = true) { const { h } = this.extent; const r = this.far(); this.go([r * 0.2, h / 2 + r * 0.76, r * 0.62], [0, h / 2, this.extent.d * 0.05], smooth); }
  above() { const { w, d, h } = this.extent; const v = Math.tan(rad(this.eye.fov / 2)); this.go([0, h + Math.max(d / 2 / v, w / 2 / v / this.eye.aspect) * 1.12 + HIGH, 0.02], [0, h, 0]); }
  /** Stands in front of the thing at a spot. */
  close(n, i) {
    const o = this.floors[n]?.things[i]; if (!o) return; const p = o.getWorldPosition(new THREE.Vector3()); const a = o.rotation.y; const door1 = Boolean(o.userData.leaf); const r = door1 ? 4.2 : o.userData.grows === undefined ? 5 : 0.95; if (door1) p.y += 1.1;
    this.go([p.x + Math.sin(a + 0.42) * r, p.y + r * (o.userData.body ? 0.1 : 0.35), p.z + Math.cos(a + 0.42) * r], [p.x, p.y, p.z]);
  }
  spin(d) { const v = this.eye.position.clone().sub(this.turn.target); v.applyAxisAngle(new THREE.Vector3(0, 1, 0), rad(d)); v.add(this.turn.target); this.go(v.toArray(), this.turn.target.toArray()); }
  tilt(d) { const s = new THREE.Spherical().setFromVector3(this.eye.position.clone().sub(this.turn.target)); s.phi = Math.min(1.5, Math.max(0.01, s.phi + rad(d))); this.go(new THREE.Vector3().setFromSpherical(s).add(this.turn.target).toArray(), this.turn.target.toArray()); }
  zoom(k) { const v = this.eye.position.clone().sub(this.turn.target); v.setLength(Math.min(160, Math.max(0.35, v.length() * k))).add(this.turn.target); this.go(v.toArray(), this.turn.target.toArray()); }
  shift(x, z) { const v = this.eye.position.clone().sub(this.turn.target); const k = v.length() * 0.08; const a = Math.atan2(v.x, v.z); const m = new THREE.Vector3(x * Math.cos(a) + z * Math.sin(a), 0, z * Math.cos(a) - x * Math.sin(a)).multiplyScalar(k); this.go(this.eye.position.clone().add(m).toArray(), this.turn.target.clone().add(m).toArray()); }
  /** What the left button does: turns, or moves. */
  hand(on) { this.turn.mouseButtons = { LEFT: on ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: on ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN }; this.turn.touches = { ONE: on ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }; }
}
