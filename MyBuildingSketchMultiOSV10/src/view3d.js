// The 3D view: solids by material, furniture as instances, edges as lines, picking and section boxes.
import * as THREE from './vendor/three/three.module.js';
import { Orbit } from './orbit.js';
import { ask, scene as fetchScene } from './engine.js';
import { inks, stepOf, rulers, scaleBar, barAt, inBar } from './measure.js';
import { MODES, materialOf, lightOf, reach, wild, backdrop } from './modes.js';

export class View3D {
  constructor(host, { materials, onPick, onMenu, onScale = () => {}, facts = () => ({ bones: [], levels: [0], ground: 0 }) }) {
    this.host = host;
    this.facts = facts;
    this.materials = Object.fromEntries(materials.map((m) => [m.id, m]));
    this.cache = new Map();
    this.style = 'shaded';
    this.o = { shadows: 'fine', sky: true, sharp: 2, fov: 45, grid: true, rulers: true, scaleBar: true, scaleAt: null, unit: 'mm' };
    this.decals = new Map();
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.localClippingEnabled = true;
    host.append(r.domElement);
    this.scene = new THREE.Scene();
    // Millimetres in the engine, metres here; z stays up.
    this.root = new THREE.Group();
    this.root.scale.setScalar(0.001);
    this.scene.add(this.root);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(30, -35, 25);
    this.controls = new Orbit(this.camera, r.domElement);
    this.controls.addEventListener('change', () => this.draw());
    this.sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sky = new THREE.HemisphereLight(0xdfeeff, 0x9a9486, 1.7);
    this.scene.add(this.sun, this.sun.target, this.sky);
    // The building throws its shadow on the ground around it.
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.22 }));
    this.floor.receiveShadow = true;
    this.floor.visible = false;
    this.scene.add(this.floor);
    this.picked = new THREE.Group();
    // Scanned points stay while the building is loaded anew.
    this.scans = new THREE.Group();
    // By night the lamps nearest to each other's gaps give light; the bones are the parts that carry.
    this.lamps = new THREE.Group();
    this.bones = new THREE.Group();
    this.root.add(this.picked, this.scans, this.lamps, this.bones);
    this.scene.add(this.grid = groundGrid());
    this.measures(onScale);
    let down = null;
    r.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    r.domElement.addEventListener('pointerup', (e) => {
      if (this.walking) return;
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const id = this.pick(e);
      if (e.button === 2) onMenu(id, e); else if (e.button === 0) onPick(id, e.shiftKey || e.ctrlKey);
    });
    r.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this.resize()).observe(host);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // A view nobody has turned yet is fitted anew to its new shape.
    if (this.fitted && !this.walking && this.camera.position.equals(this.fitted.at)) this.look(this.fitted.from);
    this.draw();
  }

  draw() {
    if (this.waiting || !this.host.clientWidth) return;
    this.waiting = true;
    requestAnimationFrame(() => { this.waiting = false; if (!this.busy && !this.walking) { this.span(); this.net(); this.renderer.render(this.scene, this.camera); this.over(); } });
  }
  /** How far the building reaches from the eye. */
  span() { if (!this.reach) return; const d = this.camera.position.distanceTo(this.sun.target.position); reach(Math.max(0, d - this.reach), d + this.reach); }

  // ───────────── the grid on the ground, the rulers and the scale

  /** The scale bar is dragged over the picture; the rulers follow the mouse. */
  measures(onScale) {
    const c = this.sheet = document.createElement('canvas');
    c.className = 'measures';
    this.host.append(c);
    const h = this.host;
    let held = null;
    const at = (e) => { const r = h.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const free = () => this.o.scaleBar && !this.walking && !this.busy;
    h.addEventListener('pointerdown', (e) => {
      const [x, y] = at(e);
      if (e.button || !free() || !inBar(this.bar, x, y)) return;
      // Before the camera hears of it.
      e.stopPropagation();
      held = [x - this.bar[0], y - this.bar[1]];
      if (e.isTrusted) h.setPointerCapture(e.pointerId);
    }, true);
    h.addEventListener('pointermove', (e) => {
      const [x, y] = this.mouse = at(e);
      if (held) { e.stopPropagation(); this.o.scaleAt = barAt(this.o, this.bar, h.clientWidth, h.clientHeight, x - held[0], y - held[1]); }
      this.renderer.domElement.style.cursor = held || (free() && !e.buttons && inBar(this.bar, x, y)) ? 'move' : '';
      this.overSoon();
    }, true);
    const end = (e) => { if (!held) return; held = null; e.stopPropagation(); onScale(this.o.scaleAt); };
    h.addEventListener('pointerup', end, true);
    h.addEventListener('pointercancel', end, true);
    h.addEventListener('pointerleave', () => { this.mouse = null; this.overSoon(); });
  }
  /** Pixels a millimetre at the point the view turns around. Nearer things are larger, farther ones smaller. */
  get scale() { return this.host.clientHeight / (2000 * Math.tan((this.camera.fov * Math.PI) / 360) * Math.max(0.01, this.camera.position.distanceTo(this.controls.target))); }
  /** The grid on the ground takes the step that fits the distance. */
  net() {
    const u = this.grid.material.uniforms;
    this.grid.visible = this.o.grid && !this.walking && Boolean(this.box) && this.scale > 0;
    if (!this.grid.visible) return;
    const step = stepOf(this.o, this.scale) / 1000;
    const t = this.controls.target;
    const wide = Math.max((this.reach ?? 10) * 3, step * 40);
    // The plane follows the view in whole squares, its lines stay where they are.
    const mid = [t.x, t.y].map((v) => Math.round(v / step) * step);
    this.grid.position.set(...mid, (this.ground ?? 0) + 0.02);
    this.grid.scale.set(wide, wide, 1);
    u.every.value = step; u.wide.value = wide;
    const mode = MODES[this.style];
    u.ink.value.set(mode.back ? (mode.dark ? 0xbcd4f0 : 0x39444f) : this.dark ? 0xc3cfdd : 0x2f3a46);
  }
  overSoon() {
    if (this.overWaits || this.waiting) return;
    this.overWaits = true;
    requestAnimationFrame(() => { this.overWaits = false; this.over(); });
  }
  /** Rulers and scale over the picture: lengths at the point the view turns around, along the screen.
   *  Looking straight at a side the numbers are the coordinates of the building. */
  over() {
    const c = this.sheet;
    const [w, h, r] = [this.host.clientWidth, this.host.clientHeight, devicePixelRatio];
    if (!w || !h) return;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    const g = c.getContext('2d');
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, w, h);
    this.bar = null;
    if (this.walking || this.busy || !(this.o.scaleBar || this.o.rulers)) return;
    const ink = inks();
    const { scale } = this;
    if (!(scale > 0)) return;
    if (this.o.scaleBar) this.bar = scaleBar(g, w, h, ink, { o: this.o, scale, at: this.o.scaleAt });
    if (!this.o.rulers) return;
    this.camera.updateMatrixWorld();
    const e = this.camera.matrixWorld.elements;
    const t = this.controls.target;
    const at = [t.x, t.y, t.z];
    // Along the screen, or along the axis of the building that (nearly) runs with it: then with its own numbers.
    const [across, up] = [0, 4].map((i) => {
      const d = [e[i], e[i + 1], e[i + 2]];
      const k = d.findIndex((v) => Math.abs(v) > 0.99);
      return k < 0 ? { at: d[0] * at[0] + d[1] * at[1] + d[2] * at[2], way: 1 } : { at: at[k] * Math.sign(d[k]), way: Math.sign(d[k]) };
    });
    rulers(g, w, h, ink, { o: this.o, scale, zero: [w / 2 - across.at * 1000 * scale, h / 2 + up.at * 1000 * scale], mouse: this.mouse, way: [across.way, up.way] });
  }

  background(color, dark) {
    Object.assign(this, { page: color, dark });
    this.air();
    this.edgeColor = dark ? 0x10151c : 0x2c3440;
    this.lines();
    this.draw();
  }

  /** How it looks and turns: from the settings. */
  set({ style, shadows, sky, sharp, fov, turn, zoom, glide, ...measures }) {
    const o = this.o;
    Object.assign(o, { shadows, sky, sharp, fov }, measures);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, sharp));
    this.renderer.shadowMap.type = shadows === 'plain' ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    const size = shadows === 'plain' ? 1024 : 2048;
    if (this.sun.shadow.mapSize.x !== size) { this.sun.shadow.mapSize.set(size, size); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    Object.assign(this.controls, { rotateSpeed: turn, zoomSpeed: zoom, enableDamping: glide });
    clearInterval(this.gliding);
    if (glide) this.gliding = setInterval(() => { if (!document.hidden && this.host.clientWidth && !this.walking) this.controls.update(); }, 16);
    if (!this.walking && this.camera.fov !== fov) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); if (this.fitted && this.camera.position.equals(this.fitted.at)) this.look(this.fitted.from); }
    for (const m of this.cache.values()) m.needsUpdate = true;
    this.restyle(style);
  }

  /** A sky over the page colour; line drawings and see-through models stand on the plain colour, others on their own. */
  air() {
    this.scene.background?.dispose?.();
    const mode = MODES[this.style];
    if (mode.back) { this.scene.background = backdrop(mode.back, mode.stars); return; }
    if (!this.o.sky || !mode.sky) { this.scene.background = new THREE.Color(this.page); return; }
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const g = c.getContext('2d');
    const s = g.createLinearGradient(0, 0, 0, 256);
    const mix = (to, k) => `#${new THREE.Color(this.page).lerp(new THREE.Color(to), k).getHexString()}`;
    s.addColorStop(0, mix(this.dark ? 0x1c3f78 : 0x7db2ea, this.dark ? 0.5 : 0.6));
    s.addColorStop(0.5, mix(this.dark ? 0x3a4a6e : 0xd6e8f8, this.dark ? 0.3 : 0.65));
    s.addColorStop(0.62, mix(this.dark ? 0x2c313a : 0xefeadf, 0.6));
    s.addColorStop(1, mix(this.dark ? 0x1d2127 : 0xd9d3c5, 0.6));
    g.fillStyle = s;
    g.fillRect(0, 0, 4, 256);
    this.scene.background = new THREE.CanvasTexture(c);
    this.scene.background.colorSpace = THREE.SRGBColorSpace;
  }

  /** The project changed its materials: everything gets them anew. */
  setMaterials(list) {
    this.materials = Object.fromEntries(list.map((m) => [m.id, m]));
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
    this.restyle(this.style);
  }

  /** Point clouds: [{id, bytes}], sixteen bytes a point (x y z in mm, colour). */
  setScans(list) {
    for (const o of [...this.scans.children]) { o.geometry.dispose(); o.material.dispose(); this.scans.remove(o); }
    for (const { bytes } of list) {
      const b = new THREE.InterleavedBuffer(new Float32Array(bytes.slice().buffer), 4);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.InterleavedBufferAttribute(b, 3, 0));
      const c = new Uint8Array((bytes.length / 16) * 3);
      for (let i = 0, k = 12; k < bytes.length; k += 16) { c[i++] = bytes[k]; c[i++] = bytes[k + 1]; c[i++] = bytes[k + 2]; }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3, true));
      this.scans.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true })));
    }
    this.draw();
  }

  /** Where the camera stands and looks, in millimetres. */
  eye() { const mm = (v) => v.toArray().map((x) => Math.round(x * 1000)); return { eye: mm(this.camera.position), look: mm(this.controls.target), fov: this.camera.fov }; }
  goTo({ eye, look, fov }) {
    this.controls.upright();
    this.camera.position.set(...eye.map((v) => v / 1000));
    this.controls.target.set(...look.map((v) => v / 1000));
    if (fov > 5 && fov < 120) this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.draw();
  }

  material(id) {
    const key = `${this.style}:${id}`;
    // A colour may stand in the place of a material: filters, results.
    const m = () => this.materials[id] ?? (id[0] === '#' ? { color: id, rough: 0.8, metal: 0, opacity: 1 } : this.materials.concrete);
    if (!this.cache.has(key)) this.cache.set(key, materialOf(this.style, id, m(), this.levels ?? [0]));
    return this.cache.get(key);
  }

  /** The one material of all lines, as the mode wants them. */
  lines() {
    const l = this.line ??= new THREE.LineBasicMaterial({ transparent: true });
    const [color, opacity] = MODES[this.style].lines ?? ['own', 0];
    l.color.set(color === 'own' ? this.edgeColor ?? 0x2c3440 : color === 'bright' ? (this.dark ? 0xd5e2f2 : 0x24405f) : color);
    l.opacity = opacity;
    return l;
  }

  /** Takes away what only one mode shows. */
  bare() {
    for (const o of this.root.children.filter((x) => x.userData.fine)) { o.geometry.dispose(); this.root.remove(o); }
    for (const g of [this.lamps, this.bones]) { for (const o of g.children) o.geometry?.dispose(); g.clear(); }
  }

  /** What only this mode shows: lines of the furniture, lines by hand, the bones, the light of the lamps. */
  dress() {
    const mode = MODES[this.style];
    const add = (o) => { o.userData.fine = true; o.raycast = () => {}; this.root.add(o); return o; };
    if (mode.wild && this.edges) add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(wild(this.edges, mode.wild), 3)), this.lines()));
    if (mode.fine) {
      for (const o of this.root.children.filter((x) => x.isInstancedMesh && x.count)) {
        if (o.geometry.attributes.position.count > 45000) continue;
        const g = new THREE.EdgesGeometry(o.geometry, 28);
        if (mode.wild) g.setAttribute('position', new THREE.BufferAttribute(wild(g.attributes.position.array, 1), 3));
        // The renderer draws anything many times that says so.
        const l = add(new THREE.LineSegments(g, this.lines()));
        Object.assign(l, { isInstancedMesh: true, count: o.count, instanceMatrix: o.instanceMatrix, instanceColor: null, morphTexture: null, frustumCulled: false });
      }
    }
    if (mode.bones) {
      const ids = new Set(this.facts().bones);
      const steel = this.cache.get('bones') ?? new THREE.MeshStandardMaterial({ color: mode.bones, roughness: 0.6, emissive: mode.bones, emissiveIntensity: 0.22 });
      this.cache.set('bones', steel);
      for (const o of this.root.children) {
        const own = o.userData.ids;
        if (!own) continue;
        const at = [];
        for (let i = 0; i < own.length; i++) if (ids.has(own[i])) at.push(i);
        if (!at.length) continue;
        const from = o.geometry.attributes.position.array;
        const p = new Float32Array(at.length * 9);
        at.forEach((i, k) => p.set(from.subarray(i * 9, i * 9 + 9), k * 9));
        const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3));
        g.computeVertexNormals();
        const b = new THREE.Mesh(g, steel);
        b.userData = { ids: at.map((i) => own[i]) };
        this.bones.add(b);
      }
    }
    if (mode.lamps) this.glow();
  }

  /** Eight lamps far from each other shine; where the model has none, light stands in the middle of its storeys. */
  glow() {
    const all = [];
    const m = new THREE.Matrix4();
    for (const o of this.root.children) {
      if (o.userData.mat !== 'lamp') continue;
      o.geometry.boundingBox ?? o.geometry.computeBoundingBox();
      const c = o.geometry.boundingBox.getCenter(new THREE.Vector3());
      if (!o.isInstancedMesh) all.push(c);
      else for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); all.push(c.clone().applyMatrix4(m)); }
    }
    if (!all.length && this.core && !this.core.isEmpty()) {
      const [lo, hi] = [this.core.min, this.core.max];
      for (let z = lo.z + 2; z < hi.z && all.length < 8; z += Math.max(3.3, (hi.z - lo.z) / 4)) for (const u of [0.3, 0.7]) all.push(new THREE.Vector3(lo.x + (hi.x - lo.x) * u, (lo.y + hi.y) / 2, z).multiplyScalar(1000));
    }
    const chosen = all.splice(0, 1);
    while (chosen.length < 8 && all.length) {
      const far = all.map((p) => Math.min(...chosen.map((c) => c.distanceToSquared(p))));
      chosen.push(all.splice(far.indexOf(Math.max(...far)), 1)[0]);
    }
    for (const p of chosen) { const l = new THREE.PointLight(0xffc777, 26, 14, 1.8); l.position.copy(p).add(new THREE.Vector3(0, 0, -150)); this.lamps.add(l); }
  }

  /** Sun and sky as the mode wants them, and as low as a studied sun stands. */
  mood() {
    const { sun, sky } = lightOf(MODES[this.style]);
    this.sun.color.set(sun[0]); this.sun.intensity = sun[1];
    this.sky.color.set(sky[0]); this.sky.groundColor.set(sky[1]);
    this.sky.intensity = sky[2] * (this.way ? 0.3 + 0.7 * Math.max(0, Math.min(1, this.way[2] * 2)) : 1);
  }

  /** What shiny things mirror in the realistic mode: a plain sky over a plain ground. */
  around(on) {
    if (on && !this.mirror) {
      const s = new THREE.Scene();
      const g = new THREE.SphereGeometry(10, 24, 16);
      const c = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < c.length / 3; i++) { const z = g.attributes.position.getZ(i) / 10; new THREE.Color(0xe9eff5).lerp(new THREE.Color(z > 0 ? 0x4c8fdc : 0x8a8377), Math.min(1, Math.abs(z) * 1.6)).toArray(c, i * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
      const p = new THREE.PMREMGenerator(this.renderer);
      this.mirror = p.fromScene(s, 0.02).texture;
      p.dispose();
    }
    this.scene.environment = on ? this.mirror : null;
    this.scene.environmentIntensity = 0.75;
    this.renderer.toneMapping = on ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 0.95;
  }

  clear() {
    this.bare();
    for (const o of [...this.root.children]) {
      if ([this.picked, this.scans, this.lamps, this.bones].includes(o)) continue;
      o.geometry?.dispose();
      if (o.userData.decal) o.material.dispose();
      this.root.remove(o);
    }
  }

  load(args = {}) {
    const s = fetchScene(args);
    this.clear();
    const { main, pieces } = s.head;
    const solid = (p) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(s.floats(p.at, p.n * 9), 3));
      g.computeVertexNormals();
      return g;
    };
    for (const p of main.parts) {
      const o = new THREE.Mesh(solid(p), this.material(p.mat));
      o.userData = { mat: p.mat, ids: s.ints(p.at + p.n * 36, p.n) };
      o.castShadow = o.receiveShadow = (this.materials[p.mat]?.opacity ?? 1) === 1;
      this.root.add(o);
    }
    this.edges = main.edges.n ? s.floats(main.edges.at, main.edges.n * 6).slice() : null;
    if (main.edges.n) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(s.floats(main.edges.at, main.edges.n * 6), 3));
      const l = new THREE.LineSegments(g, this.lines());
      l.userData.edges = true;
      this.root.add(l);
    }
    const m = new THREE.Matrix4();
    for (const piece of pieces) {
      const { at, n } = piece.places;
      const f = s.floats(at, n * 5);
      const u = s.ints(at, n * 5);
      const ids = Array.from({ length: n }, (_, i) => u[i * 5 + 4]);
      for (const p of piece.parts) {
        const o = new THREE.InstancedMesh(solid(p), this.material(p.mat), n);
        for (let i = 0; i < n; i++) o.setMatrixAt(i, m.makeRotationZ(f[i * 5 + 3]).setPosition(f[i * 5], f[i * 5 + 1], f[i * 5 + 2]));
        o.userData = { mat: p.mat, places: ids };
        o.receiveShadow = true;
        this.root.add(o);
      }
    }
    this.pictures(args);
    // Metres before the first picture too: the box is measured in world units.
    this.root.updateMatrixWorld(true);
    this.box = new THREE.Box3();
    this.core = new THREE.Box3(); // the building without its ground, trees and furniture
    if (!main.parts.length && !pieces.length && this.scans.children.length) this.box.expandByObject(this.scans);
    ({ levels: this.levels, ground: this.ground } = this.facts());
    for (const [k, m] of this.cache) if (k.startsWith('levels:')) { m.dispose(); this.cache.delete(k); }
    for (const o of this.root.children) if (o.userData.mat && !['grass', 'asphalt', 'paving'].includes(o.userData.mat)) { this.box.expandByObject(o); if (!o.isInstancedMesh) this.core.expandByObject(o); }
    this.light();
    this.restyle(this.style);
  }

  /** Pictures on walls: a flat piece each, with its picture as the texture. */
  pictures({ hide = [], only, box } = {}) {
    if (hide.includes('decal')) return;
    for (const d of ask('decals')) {
      if (!d.image || (only !== undefined && only !== d.level) || (box && d.quad.every((p) => p.some((v, i) => v < box[0][i] || v > box[1][i])))) continue;
      let t = this.decals.get(d.image);
      if (!t) { t = new THREE.TextureLoader().load(d.image, () => this.draw()); t.colorSpace = THREE.SRGBColorSpace; this.decals.set(d.image, t); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(d.quad.flat()), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.computeVertexNormals();
      const o = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: t, roughness: 0.9, side: THREE.DoubleSide }));
      o.userData = { decal: d.id };
      this.root.add(o);
    }
  }

  light() {
    if (this.box.isEmpty()) return;
    const c = this.box.getCenter(new THREE.Vector3());
    const r = Math.max(this.box.getSize(new THREE.Vector3()).length() / 2, 5);
    this.sun.position.copy(c).add(new THREE.Vector3(...(this.way ?? MODES[this.style].way ?? [-0.36, -0.6, 0.72])).normalize().multiplyScalar(r * 2.6));
    this.sun.target.position.copy(c);
    this.reach = r;
    let low = this.box.min.z;
    for (const o of this.root.children) if (o.userData.mat && !o.isInstancedMesh) { o.geometry.boundingBox ?? o.geometry.computeBoundingBox(); low = Math.min(low, o.geometry.boundingBox.min.z * 0.001); }
    this.floor.position.set(c.x, c.y, low - 0.02);
    this.floor.scale.set(r * 8, r * 8, 1);
    Object.assign(this.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: r * 5 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.normalBias = r / 700;
  }

  restyle(style) {
    this.style = MODES[style] ? style : 'shaded';
    const mode = MODES[this.style];
    this.bare();
    for (const o of this.root.children) {
      if (o.userData.mat) o.material = this.material(o.userData.mat);
      // Among the bones neither furniture nor ground is in the way.
      if (o.userData.mat) o.visible = !(mode.bones && (o.isInstancedMesh || ['grass', 'asphalt', 'paving', 'leaf', 'soil'].includes(o.userData.mat)));
      if (o.userData.edges) o.visible = Boolean(mode.lines) && !mode.wild;
      if (o.userData.decal) o.visible = !mode.bones && !mode.add && !mode.none;
    }
    this.dress();
    this.lines();
    this.around(Boolean(mode.real));
    this.mood();
    const shadow = this.o.shadows !== 'off';
    this.floor.visible = shadow && Boolean(mode.shadow);
    this.sun.castShadow = shadow && Boolean(mode.shadow || mode.cast);
    if (this.box) this.light();
    if (this.page) this.air();
    this.draw();
  }

  /** Looks at the whole model from a side: iso, top, south, north, east, west. */
  look(from = 'iso') {
    if (!this.box || this.box.isEmpty()) return;
    this.controls.upright();
    const box = this.core.isEmpty() ? this.box : this.core;
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
    const d = { iso: [-0.75, -1, 0.65], top: [0, -0.001, 1], south: [0, -1, 0.05], north: [0, 1, 0.05], east: [1, 0, 0.05], west: [-1, 0, 0.05] }[from];
    this.camera.fov = this.o.fov;
    this.camera.near = Math.max(0.1, r / 500);
    this.camera.far = r * 40 + 500;
    this.camera.updateProjectionMatrix();
    // As near as all eight corners stay in the picture with some air around them.
    const way = new THREE.Vector3(...d).normalize();
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    for (let k = 0, far = r * 1.1; k < 120; k++, far *= 1.04) {
      this.camera.position.copy(c).addScaledVector(way, far);
      this.camera.lookAt(c);
      this.camera.updateMatrixWorld(true);
      if (corners.every((p) => { const q = p.clone().project(this.camera); return Math.abs(q.x) < 0.8 && Math.abs(q.y) < 0.78 && q.z < 1; })) break;
    }
    this.controls.target.copy(c);
    this.controls.update();
    this.fitted = { from, at: this.camera.position.clone() };
    this.draw();
  }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const seen = this.root.children.filter((o) => o.visible && !o.userData.fine && (o.userData.mat || o.userData.decal));
    // The bones lie behind the see-through faces, yet they are what one points at.
    const h = ray.intersectObjects(this.bones.children, false)[0] ?? ray.intersectObjects(seen, false)[0];
    if (!h) return 0;
    if (h.object.userData.decal) return h.object.userData.decal;
    return h.object.userData.ids ? h.object.userData.ids[h.faceIndex] : h.object.userData.places[h.instanceId];
  }

  /** Boxes around the chosen elements ([[lo, hi], …] in mm). */
  mark(boxes, color) {
    for (const o of [...this.picked.children]) { o.geometry.dispose(); this.picked.remove(o); }
    for (const b of boxes) {
      const [lo, hi] = b.map((p) => new THREE.Vector3(...p));
      const g = new THREE.BoxGeometry(...hi.clone().sub(lo).addScalar(60).toArray());
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthTest: false }));
      const l = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color, depthTest: false }));
      for (const o of [m, l]) { o.position.copy(lo.clone().add(hi).multiplyScalar(0.5)); o.renderOrder = 9; this.picked.add(o); }
    }
    this.draw();
  }

  /** The sun from a direction [x, y, z] of the model, or back to the usual light with null. */
  shine(way) {
    this.way = way;
    this.sun.visible = !way || way[2] > 0;
    this.mood();
    if (this.box) this.light();
    this.draw();
  }

  // ───────────── walking through

  walk(on, floor = 0) {
    if (on === Boolean(this.walking)) return;
    const el = this.renderer.domElement;
    if (!on) {
      const w = this.walking;
      this.walking = null;
      cancelAnimationFrame(w.frame);
      for (const [t, f, target] of w.events) target.removeEventListener(t, f, true);
      this.controls.enabled = true;
      this.camera.fov = this.o.fov;
      this.look();
      return;
    }
    const c = this.box?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
    const s = this.box?.getSize(new THREE.Vector3()) ?? new THREE.Vector3(10, 10, 3);
    // From before the south side, looking at the building.
    const w = this.walking = { at: new THREE.Vector3(c.x, c.y - s.y / 2 - 9, floor + 1.6), yaw: Math.PI / 2, pitch: 0, keys: new Set(), path: [], last: performance.now(), events: [] };
    this.controls.enabled = false;
    this.controls.upright();
    this.grid.visible = false;
    this.over();
    const on2 = (t, f, target) => { target.addEventListener(t, f, true); w.events.push([t, f, target]); };
    let drag = null;
    on2('pointerdown', (e) => { drag = [e.clientX, e.clientY]; el.setPointerCapture?.(e.pointerId); }, el);
    on2('pointermove', (e) => { if (!drag) return; w.yaw += (e.clientX - drag[0]) * 0.004; w.pitch = Math.max(-1.3, Math.min(1.3, w.pitch + (e.clientY - drag[1]) * 0.004)); drag = [e.clientX, e.clientY]; }, el);
    on2('pointerup', () => { drag = null; }, el);
    const known = /^(Key[WASDQE]|Arrow\w+|Shift\w+)$/;
    on2('keydown', (e) => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || !known.test(e.code)) return; e.preventDefault(); e.stopPropagation(); w.keys.add(e.code); }, window);
    on2('keyup', (e) => w.keys.delete(e.code), window);
    on2('blur', () => w.keys.clear(), window);
    const step = (now) => {
      const dt = Math.min(0.1, (now - w.last) / 1000);
      w.last = now;
      const k = (...n) => n.some((x) => w.keys.has(x));
      const v = (k('ShiftLeft', 'ShiftRight') ? 6 : 2.2) * dt;
      if (k('ArrowLeft')) w.yaw += 1.6 * dt;
      if (k('ArrowRight')) w.yaw -= 1.6 * dt;
      const [f, r] = [(k('KeyW', 'ArrowUp') ? v : 0) - (k('KeyS', 'ArrowDown') ? v : 0), (k('KeyD') ? v : 0) - (k('KeyA') ? v : 0)];
      w.at.x += Math.cos(w.yaw) * f + Math.sin(w.yaw) * r;
      w.at.y += Math.sin(w.yaw) * f - Math.cos(w.yaw) * r;
      w.at.z += (k('KeyE') ? v : 0) - (k('KeyQ') ? v : 0);
      if (w.play) this.follow((now - w.play.from) / 1000);
      this.camera.position.copy(w.at);
      this.camera.lookAt(w.at.x + Math.cos(w.yaw) * Math.cos(w.pitch), w.at.y + Math.sin(w.yaw) * Math.cos(w.pitch), w.at.z + Math.sin(w.pitch));
      this.renderer.render(this.scene, this.camera);
      w.frame = requestAnimationFrame(step);
    };
    this.camera.fov = 65; this.camera.near = 0.05; this.camera.updateProjectionMatrix();
    w.frame = requestAnimationFrame(step);
  }

  /** Remembers where the walker stands; the kept places make a path. */
  keepPlace() { const w = this.walking; w.path.push([w.at.x, w.at.y, w.at.z, w.yaw, w.pitch]); return w.path.length; }
  /** Moves along the kept places, 3 s from one to the next. Resolves at the end. */
  playPath() {
    const w = this.walking;
    return new Promise((done) => { w.play = { from: performance.now(), done }; });
  }
  follow(t) {
    const w = this.walking;
    const p = w.path;
    const n = p.length - 1;
    const at = Math.min(t / 3, n);
    const i = Math.min(Math.floor(at), n - 1);
    const u = at - i;
    const g = (k) => p[Math.max(0, Math.min(n, k))];
    const v = [0, 1, 2, 3, 4].map((k) => { const [a, b, c, d] = [g(i - 1)[k], g(i)[k], g(i + 1)[k], g(i + 2)[k]]; return 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3); });
    w.at.set(v[0], v[1], v[2]); w.yaw = v[3]; w.pitch = v[4];
    if (at >= n) { const { done } = w.play; w.play = null; done(); }
  }

  // ───────────── a picture in soft light

  /** Adds up many pictures, each lit from another spot of the sky or the sun. onStep(done 0…1) may answer false to stop. */
  async render(canvas, { width = 1600, height = 900, passes = 96, onStep = () => true } = {}) {
    const r = this.renderer;
    const keep = { bg: this.scene.background, aspect: this.camera.aspect, sky: this.sky.intensity, sun: this.sun.intensity, color: this.sun.color.clone(), at: this.sun.position.clone(), way: this.way, visible: this.sun.visible, style: this.style, ratio: r.getPixelRatio() };
    if (!['shaded', 'plain', 'white', 'clay'].includes(this.style)) this.restyle('plain');
    const lines = this.root.children.filter((o) => o.userData.edges);
    lines.forEach((o) => { o.visible = false; });
    this.picked.visible = this.grid.visible = false;
    this.busy = true;
    this.over();
    const target = new THREE.WebGLRenderTarget(width, height, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d');
    const px = new Uint8Array(width * height * 4);
    const sum = new Float32Array(width * height * 3);
    const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
    const back = Uint8ClampedArray.from({ length: 4097 }, (_, i) => { const v = i / 4096; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });
    const image = new ImageData(width, height);
    const c = this.sun.target.position;
    const way = new THREE.Vector3(...(keep.way ?? [-0.36, -0.6, 0.72])).normalize();
    this.camera.aspect = width / height;
    this.scene.background = new THREE.Color(0xcfe2f2);
    this.sky.intensity = 0.35;
    this.sun.visible = true;
    let n = 0;
    const show = () => {
      for (let i = 0, j = 0, y = height - 1; y >= 0; y--) for (let x = 0, k = y * width * 3; x < width; x++, i += 4, k += 3, j++) { for (let q = 0; q < 3; q++) image.data[i + q] = back[Math.min(4096, Math.round((sum[k + q] / n) * 4096))]; image.data[i + 3] = 255; }
      g.putImageData(image, 0, 0);
    };
    try {
      for (; n < passes;) {
        // A quarter of the passes is the sun with a soft edge, the others are places of the sky.
        const direct = n % 4 === 0;
        const d = direct ? way.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(0.025)) : (() => { const a = n * 2.399963; const z = Math.sqrt(1 - ((n + 0.5) % passes) / passes); const q = Math.sqrt(1 - z * z); return new THREE.Vector3(Math.cos(a) * q, Math.sin(a) * q, Math.max(z, 0.06)); })();
        this.sun.position.copy(c).add(d.normalize().multiplyScalar(this.reach * 2.6));
        this.sun.color.set(direct ? 0xfff0d6 : 0xdbe9ff);
        this.sun.intensity = direct ? (way.z > 0 ? 9 : 0) : 2.6;
        this.camera.setViewOffset(width, height, (n * 0.618) % 1 - 0.5, (n * 0.382) % 1 - 0.5, width, height);
        r.setRenderTarget(target);
        r.render(this.scene, this.camera);
        r.readRenderTargetPixels(target, 0, 0, width, height, px);
        r.setRenderTarget(null);
        for (let i = 0, k = 0; i < px.length; i += 4, k += 3) { sum[k] += linear[px[i]]; sum[k + 1] += linear[px[i + 1]]; sum[k + 2] += linear[px[i + 2]]; }
        n++;
        if (n % 8 === 0 || n === passes) show();
        await new Promise((f) => setTimeout(f));
        if (onStep(n / passes) === false) break;
      }
      if (n) show();
    } finally {
      target.dispose();
      r.setRenderTarget(null);
      this.camera.clearViewOffset();
      this.camera.aspect = keep.aspect;
      this.camera.updateProjectionMatrix();
      this.scene.background = keep.bg;
      this.sky.intensity = keep.sky; this.sun.intensity = keep.sun; this.sun.color.copy(keep.color); this.sun.position.copy(keep.at); this.sun.visible = keep.visible;
      this.picked.visible = true;
      this.busy = false;
      this.restyle(keep.style);
    }
  }

  /** The view as a PNG address, at most `most` pixels wide. */
  picture(most = 0) {
    this.span();
    // The grid belongs to the screen, not to the picture.
    this.grid.visible = false;
    this.renderer.render(this.scene, this.camera);
    this.draw();
    const from = this.renderer.domElement;
    if (!most || from.width <= most) return from.toDataURL('image/png');
    const c = document.createElement('canvas');
    c.width = most; c.height = Math.round((from.height * most) / from.width);
    c.getContext('2d').drawImage(from, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }
}

/** A grid without end on the ground: every large square holds 5 × 5 small ones. It fades away from
 *  the building and wherever its lines would stand closer than the picture can show. */
function groundGrid() {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    uniforms: { every: { value: 5 }, wide: { value: 100 }, ink: { value: new THREE.Color(0x2f3a46) } },
    vertexShader: 'uniform float wide; varying vec2 P; void main() { P = position.xy * wide; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float every, wide; uniform vec3 ink; varying vec2 P;
      float lines(float s, float thick) { vec2 c = P / s; vec2 w = fwidth(c); vec2 l = 1.0 - smoothstep(vec2(0.0), w * thick, abs(fract(c - 0.5) - 0.5)); l *= 1.0 - smoothstep(vec2(0.12), vec2(0.4), w); return max(l.x, l.y); }
      void main() { float a = max(lines(every, 1.3) * 0.46, lines(every / 5.0, 1.0) * 0.2) * (1.0 - smoothstep(0.35, 1.0, length(P) / wide)); if (a < 0.01) discard; gl_FragColor = vec4(ink, a);
#include <colorspace_fragment>
      }`,
  });
  const g = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
  g.frustumCulled = false;
  g.visible = false;
  return g;
}
