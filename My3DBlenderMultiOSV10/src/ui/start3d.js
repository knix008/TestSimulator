// Real 3D scenes behind the start screen, drawn with three.js in the colours of the theme. Each builder fills a scene and returns
// step(time, pace): `time` runs with the chosen speed. Kept light: few materials, instances, 30 frames a second, and nothing while hidden.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ViewLook } from './viewlook.js';

const FRAME_MS = 1000 / 30;
const TAU = Math.PI * 2;
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
/** Rolling hills: smooth, endless, and the same at a place every time. */
const hill = (x, z) => 2.1 * Math.sin(x * 0.17 + 1.3 * Math.sin(z * 0.09)) + 1.5 * Math.sin(z * 0.21 + 0.8 * Math.sin(x * 0.13)) + 0.7 * Math.sin(x * 0.43 + z * 0.37) + 0.35 * Math.sin(x * 0.9 - z * 0.71);

/** A sheet of `nx` × `nz` quads whose heights are set by `at(x, z)`; its normals follow. */
function sheet(nx, nz, w, d) {
  const g = new THREE.PlaneGeometry(w, d, nx, nz).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  p.setUsage(THREE.DynamicDrawUsage);
  return { geometry: g, shape(at) { for (let i = 0; i < p.count; i++) p.setY(i, at(p.getX(i), p.getZ(i))); p.needsUpdate = true; g.computeVertexNormals(); } };
}
function lights(scene, c, { sun = 2.4, sky = 1.6, at = [6, 12, 8] } = {}) {
  scene.add(new THREE.HemisphereLight(c.dark ? 0xbfd0ff : 0xffffff, c.bg, c.dark ? sky : sky * 1.7));
  const key = new THREE.DirectionalLight(0xffffff, sun);
  key.position.set(...at);
  const rim = new THREE.DirectionalLight(c.accent, sun * 1.3);
  rim.position.set(-at[0], at[1] * 0.4, -at[2]);
  scene.add(key, rim);
}
const matte = (color, more) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, ...more });
const mixed = (a, b, k) => a.clone().lerp(b, k);
const place = new THREE.Object3D();

const BUILDERS = {
  /** A field of blocks that rises and sinks in waves. */
  cubefield({ scene, camera, c }) {
    const n = 44;
    scene.fog = new THREE.Fog(c.bg, 18, 46);
    lights(scene, c);
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 6, 0.9), matte(0xffffff), n * n);
    const [low, high, tint] = [mixed(c.bg, c.text, c.dark ? 0.16 : 0.45), c.accent, new THREE.Color()];
    scene.add(mesh);
    return (time) => {
      const a = time * 0.05;
      camera.position.set(Math.sin(a) * 20, 11.5, Math.cos(a) * 20);
      camera.lookAt(0, -1.5, 0);
      for (let i = 0; i < n * n; i++) {
        const [x, z] = [(i % n) - n / 2 + 0.5, Math.floor(i / n) - n / 2 + 0.5];
        const y = Math.sin(Math.hypot(x, z) * 0.42 - time * 0.9) * 0.9 + Math.sin(x * 0.31 + time * 0.5) * 0.6 + Math.cos(z * 0.27 - time * 0.4) * 0.6;
        place.position.set(x, y - 3.5, z); place.rotation.set(0, 0, 0); place.scale.setScalar(1); place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
        mesh.setColorAt(i, tint.copy(low).lerp(high, Math.max(0, y / 2.1) ** 1.6));
      }
      mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
    };
  },
  /** The first shapes of any scene, on a slow turntable. */
  studio({ scene, camera, c, environment }) {
    environment(0.75);
    lights(scene, c, { sky: 0.6 });
    const shapes = [new THREE.TorusKnotGeometry(0.8, 0.27, 140, 20), new THREE.IcosahedronGeometry(1.15, 0), new THREE.TorusGeometry(0.9, 0.36, 24, 60), new THREE.ConeGeometry(0.95, 1.9, 48), new THREE.BoxGeometry(1.5, 1.5, 1.5), new THREE.SphereGeometry(1.05, 48, 32), new THREE.CylinderGeometry(0.8, 0.8, 1.7, 48), new THREE.OctahedronGeometry(1.2, 0)];
    const looks = [[c.accent, 0.25, 0.65], [mixed(c.text, c.bg, 0.25), 0.18, 1], [mixed(c.accent, c.text, 0.55), 0.35, 0.2], [mixed(c.bg, c.text, 0.35), 0.5, 0.1]];
    const items = Array.from({ length: 24 }, (_, i) => {
      const [color, roughness, metalness] = looks[(i * 5 + (i >> 3)) % looks.length];
      const mesh = new THREE.Mesh(shapes[i % shapes.length], new THREE.MeshStandardMaterial({ color, roughness, metalness }));
      const ring = i % 3;
      scene.add(mesh);
      return { mesh, turn: (i / 24) * TAU * 3, far: 4.6 + ring * 3.3, high: (ring - 1) * 2.5, own: 0.25 + (i % 5) * 0.08 };
    });
    return (time) => {
      camera.position.set(0, 1.2, 15); camera.lookAt(0, 0, 0);
      for (const o of items) {
        const a = o.turn + time * 0.07;
        o.mesh.position.set(Math.cos(a) * o.far * 1.35, o.high + Math.sin(time * o.own + o.turn) * 0.7, Math.sin(a) * o.far * 0.8);
        o.mesh.rotation.set(time * o.own * 0.7 + o.turn, time * o.own + o.turn, 0);
      }
    };
  },
  /** Low hills passing under the camera, with their mesh showing. */
  terrain({ scene, camera, c }) {
    scene.fog = new THREE.Fog(c.bg, 14, 44);
    lights(scene, c, { sun: 2.8, at: [-10, 7, -6] });
    const land = sheet(88, 64, 88, 60);
    scene.add(new THREE.Mesh(land.geometry, matte(mixed(c.bg, c.text, c.dark ? 0.2 : 0.14), { flatShading: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
    scene.add(new THREE.Mesh(land.geometry, new THREE.MeshBasicMaterial({ color: c.accent, wireframe: true, transparent: true, opacity: 0.32 })));
    return (time) => {
      const [move, side] = [time * 1.6, Math.sin(time * 0.06) * 6];
      // The mesh moves with whole quads, so that its lines stand still on the land.
      const [step, x0] = [60 / 64, Math.round(side)];
      const z0 = Math.floor(move / step) * step;
      land.shape((x, z) => hill(x + x0, z - z0));
      for (const m of scene.children) if (m.isMesh) m.position.set(x0 - side, 0, move - z0 - 18);
      camera.position.set(0, 5.6 + hill(side, 12 - move) * 0.25, 12);
      camera.lookAt(Math.sin(time * 0.09) * 3, 1.2, -10);
      camera.rotation.z += Math.sin(time * 0.11) * 0.04;
    };
  },
  /** Open water under a low sun in the accent colour. */
  ocean({ scene, camera, c, environment }) {
    scene.fog = new THREE.Fog(c.bg, 16, 52);
    environment(0.5);
    lights(scene, c, { sun: 3.2, at: [0, 5, -16] });
    const water = sheet(110, 70, 90, 56);
    const mesh = new THREE.Mesh(water.geometry, matte(mixed(mixed(c.bg, new THREE.Color(0x1f6fa8), c.dark ? 0.6 : 0.7), c.accent, 0.08), { roughness: 0.28, metalness: 0.45 }));
    mesh.position.z = -16;
    scene.add(mesh);
    const sun = new THREE.Mesh(new THREE.CircleGeometry(4.2, 64), new THREE.MeshBasicMaterial({ color: mixed(c.accent, new THREE.Color(0xffffff), 0.25), fog: false }));
    sun.position.set(0, 4.8, -43);
    scene.add(sun);
    return (time) => {
      water.shape((x, z) => 0.42 * Math.sin(x * 0.32 + time * 0.8) + 0.34 * Math.sin(z * 0.45 + time * 1.05 + x * 0.12) + 0.16 * Math.sin((x + z) * 0.9 - time * 1.5) + 0.08 * Math.sin(x * 1.7 - z * 1.3 + time * 2.1));
      camera.position.set(Math.sin(time * 0.07) * 3, 3.1 + Math.sin(time * 0.5) * 0.18, 9);
      camera.lookAt(0, 2.6, -20);
      camera.rotation.z += Math.sin(time * 0.33) * 0.012;
    };
  },
  /** Towers at night, flown through. */
  city({ scene, camera, c }) {
    scene.fog = new THREE.Fog(c.bg, 16, 62);
    lights(scene, c, { sun: 1.6 });
    const r = seeded(11);
    const [across, deep] = [22, 40];
    const windows = document.createElement('canvas');
    windows.width = 32; windows.height = 64;
    const g = windows.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, 32, 64);
    for (let y = 2; y < 64; y += 6) for (let x = 2; x < 32; x += 6) { g.fillStyle = `rgba(255,255,255,${r() < 0.42 ? 0.35 + r() * 0.65 : 0.03})`; g.fillRect(x, y, 3, 3); }
    const lit = new THREE.CanvasTexture(windows);
    lit.colorSpace = THREE.SRGBColorSpace;
    const wall = matte(mixed(c.bg, c.text, c.dark ? 0.16 : 0.62), { emissive: mixed(c.accent, new THREE.Color(0xffffff), 0.2), emissiveMap: lit, emissiveIntensity: c.dark ? 1.3 : 0.8 });
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), [wall, wall, matte(mixed(c.bg, c.text, c.dark ? 0.12 : 0.4)), matte(c.bg), wall, wall], across * deep);
    mesh.frustumCulled = false;
    const towers = Array.from({ length: across * deep }, (_, i) => { const x = (i % across) - across / 2 + 0.5; return { x: x * 3 + Math.sign(x) * 1.2, z: Math.floor(i / across), w: 1.3 + r() * 1.1, d: 1.3 + r() * 1.1, h: 1.2 + r() ** 3 * 13 }; });
    scene.add(mesh);
    const span = deep * 3;
    return (time) => {
      const move = time * 2.2;
      towers.forEach((b, i) => {
        place.position.set(b.x, -4, ((b.z * 3 + move) % span) - span + 14); place.rotation.set(0, 0, 0); place.scale.set(b.w, b.h, b.d); place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      camera.position.set(Math.sin(time * 0.12) * 1.1, 4.4 + Math.sin(time * 0.17) * 1.2, 12);
      camera.lookAt(Math.sin(time * 0.1) * 4, 0.5, -14);
      camera.rotation.z += Math.sin(time * 0.12) * 0.05;
    };
  },
  /** A spiral of stars, seen from above its plane. */
  galaxy({ scene, camera, c }) {
    const r = seeded(5);
    const n = 14000;
    const [at, color, tint] = [new Float32Array(n * 3), new Float32Array(n * 3), new THREE.Color()];
    const core = c.dark ? new THREE.Color(0xfff3dd) : c.text;
    for (let i = 0; i < n; i++) {
      const far = 0.1 + r() ** 1.4 * 13;
      const arm = (Math.floor(r() * 4) / 4) * TAU + far * 0.42 + (r() - 0.5) * (r() ** 2) * 2.2 + (r() - 0.5) * TAU * Math.exp(-far * 0.9);
      const thick = (r() - 0.5) * 1.7 * Math.exp(-far * 0.16) * Math.min(1, far * 0.7);
      at.set([Math.cos(arm) * far, thick, Math.sin(arm) * far], i * 3);
      tint.copy(core).lerp(c.accent, Math.min(1, far / 7)).multiplyScalar(c.dark ? 0.45 + r() * 0.75 : 1).toArray(color, i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(at, 3));
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    const dot = document.createElement('canvas');
    dot.width = dot.height = 32;
    const p = dot.getContext('2d');
    const glow = p.createRadialGradient(16, 16, 0, 16, 16, 16);
    glow.addColorStop(0, '#fff'); glow.addColorStop(0.35, 'rgba(255,255,255,.55)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
    p.fillStyle = glow; p.fillRect(0, 0, 32, 32);
    const stars = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.15, map: new THREE.CanvasTexture(dot), vertexColors: true, transparent: true, depthWrite: false, blending: c.dark ? THREE.AdditiveBlending : THREE.NormalBlending }));
    scene.add(stars);
    return (time) => {
      stars.rotation.y = time * 0.045;
      const lift = 7.5 + Math.sin(time * 0.05) * 2.5;
      camera.position.set(0, lift, 13); camera.lookAt(0, -0.6, 0);
    };
  },
  /** Rings flown through, each turned a little further. */
  tunnel({ scene, camera, c }) {
    scene.fog = new THREE.Fog(c.bg, 6, 46);
    lights(scene, c, { sun: 1.8, at: [3, 6, 10] });
    const n = 46;
    const [plain, bright] = [matte(mixed(c.bg, c.text, 0.32), { metalness: 0.5, roughness: 0.35 }), matte(c.accent, { emissive: c.accent, emissiveIntensity: c.dark ? 0.55 : 0.2 })];
    const g = new THREE.TorusGeometry(4.4, 0.16, 4, 6);
    const rings = Array.from({ length: n }, (_, i) => { const m = new THREE.Mesh(g, i % 4 ? plain : bright); scene.add(m); return m; });
    const bend = (z, time) => [Math.sin(z * 0.07 + time * 0.13) * 2.4 - Math.sin(time * 0.13) * 2.4, Math.cos(z * 0.055 + time * 0.1) * 1.6 - Math.cos(time * 0.1) * 1.6];
    return (time) => {
      rings.forEach((m, i) => {
        const z = -((((i - time * 2.4) % n) + n) % n) + 2;
        m.position.set(...bend(z, time), z);
        m.rotation.z = z * 0.075 + time * 0.12;
      });
      camera.position.set(0, 0, 3);
      camera.lookAt(...bend(-9, time), -9);
    };
  },
  /** Bands of cloth twisting through the air. */
  bands({ scene, camera, c }) {
    lights(scene, c, { sun: 2.6 });
    const [n, count] = [150, 7];
    const bands = Array.from({ length: count }, (_, k) => {
      const g = new THREE.PlaneGeometry(1, 1, n, 6);
      g.attributes.position.setUsage(THREE.DynamicDrawUsage);
      const m = new THREE.Mesh(g, matte(mixed(c.accent, k % 2 ? c.text : c.bg, (k % 4) * 0.2), { side: THREE.DoubleSide, roughness: 0.38, metalness: 0.25 }));
      m.frustumCulled = false;
      scene.add(m);
      return { p: g.attributes.position, g, k };
    });
    return (time) => {
      for (const { p, g, k } of bands) {
        for (let i = 0; i < p.count; i++) {
          const [u, v] = [(i % (n + 1)) / n, Math.floor(i / (n + 1)) / 6 - 0.5];
          const [x, phase] = [(u - 0.5) * 38, k * 0.83];
          const twist = u * 5 + time * 0.35 + phase;
          const y = Math.sin(u * 6 + time * 0.4 + phase) * 1.8 + (k - (count - 1) / 2) * 1.5;
          const z = Math.cos(u * 4.4 - time * 0.3 + phase * 2) * 2.6 - 3;
          p.setXYZ(i, x, y + Math.cos(twist) * v * 1.9, z + Math.sin(twist) * v * 1.9);
        }
        p.needsUpdate = true;
        g.computeVertexNormals();
      }
      camera.position.set(Math.sin(time * 0.08) * 2, 0.6, 13); camera.lookAt(0, 0, -2);
    };
  },
  /** Cut stones drifting, with light on their faces. */
  crystals({ scene, camera, c, environment }) {
    environment(0.9);
    scene.fog = new THREE.Fog(c.bg, 14, 34);
    lights(scene, c, { sky: 0.5 });
    const r = seeded(23);
    const n = 130;
    const mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.12, metalness: 0.75, flatShading: true }), n);
    mesh.frustumCulled = false;
    const stones = Array.from({ length: n }, (_, i) => {
      mesh.setColorAt(i, mixed(c.accent, r() < 0.5 ? c.text : c.bg, r() * 0.6));
      return { x: (r() - 0.5) * 34, y: (r() - 0.5) * 20, z: -r() * 24 + 5, s: 0.25 + r() ** 2 * 1.1, tall: 1.2 + r() * 1.3, a: r() * TAU, w: 0.12 + r() * 0.35, up: 0.1 + r() * 0.25 };
    });
    scene.add(mesh);
    return (time) => {
      stones.forEach((o, i) => {
        place.position.set(o.x + Math.sin(time * 0.2 + o.a) * 0.5, ((((o.y + time * o.up) + 11) % 22) + 22) % 22 - 11, o.z);
        place.rotation.set(o.a, time * o.w + o.a, Math.sin(time * o.w) * 0.4); place.scale.set(o.s, o.s * o.tall, o.s); place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      camera.position.set(Math.sin(time * 0.06) * 2.5, Math.sin(time * 0.05), 13); camera.lookAt(0, 0, -4);
    };
  },
  /** A ball of little cubes that comes apart and finds itself again. */
  voxels({ scene, camera, c }) {
    lights(scene, c);
    const r = seeded(3);
    const cells = [];
    const R = 7;
    for (let x = -R; x <= R; x++) for (let y = -R; y <= R; y++) for (let z = -R; z <= R; z++) { const far = Math.hypot(x, y, z); if (far <= R + 0.2 && far > R - 1.15) cells.push({ v: new THREE.Vector3(x, y, z).multiplyScalar(0.5), out: 1.5 + r() * 3.4, a: r() * TAU, late: (y / R + 1) * 0.55 + r() * 0.35 }); }
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.46, 0.46), matte(0xffffff, { roughness: 0.4 }), cells.length);
    mesh.frustumCulled = false;
    cells.forEach((o, i) => mesh.setColorAt(i, mixed(c.accent, i % 5 ? mixed(c.bg, c.text, 0.4) : c.text, (o.v.y / 3.5 + 1) * 0.4)));
    scene.add(mesh);
    return (time) => {
      cells.forEach((o, i) => {
        // Closed for a while, then open: a wave from the bottom up.
        const k = Math.min(1, Math.max(0, Math.sin(time * 0.32 - o.late) * 1.5 - 0.1));
        const open = k * k * (3 - 2 * k);
        place.position.copy(o.v).multiplyScalar(1 + open * o.out);
        place.rotation.set(open * o.a, open * o.a * 1.7, 0); place.scale.setScalar(1 - open * 0.35); place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.rotation.set(0.25, time * 0.12, 0);
      camera.position.set(0, 0.6, 14); camera.lookAt(0, 0, 0);
    };
  },
};
export const SCENES = Object.keys(BUILDERS);

/** Draws one of SCENES on a canvas of its own. The same face as AnimatedBackground (background.js); throws where there is no WebGL. */
export class SceneBackground {
  constructor(canvas, { colors, speed = () => 1, kind, onReady = null }) {
    this.canvas = canvas;
    this.kind = kind;
    this.colors = colors;
    this.speed = speed;
    this.frames = 0;
    // A scene starts in the middle of its movement.
    this.time = 20;
    this.wanted = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    // Seen as the viewport is. (With any tone mapping the shaders of this program read the numbers of a ViewLook: without one nothing is drawn.)
    this.look3d = new ViewLook(this.renderer);
    this.look3d.use({ viewTransform: 'FILMIC' });
    this.build();
    this.loop = this.loop.bind(this);
    this.onVisibility = () => { this.last = 0; if (!document.hidden && this.wanted) this.start(); };
    document.addEventListener('visibilitychange', this.onVisibility);
    this.watch = new ResizeObserver(() => { this.resize(); if (this.ready) this.draw(); });
    this.watch.observe(canvas);
    // The shaders are made ready beside the page, not in the first frame of the program.
    this.renderer.compileAsync(this.scene, this.camera).catch(() => {}).then(() => { if (this.gone) return; this.ready = true; this.draw(); onReady?.(); });
  }

  build() {
    const look = this.colors();
    this.look = JSON.stringify([look.bg, look.accent, look.text]);
    this.clear();
    const color = (text, other) => { try { return new THREE.Color(/^#[0-9a-f]{3,6}$|^rgb/i.test(text) ? text : other); } catch { return new THREE.Color(other); } };
    const c = { bg: color(look.bg, '#222222'), accent: color(look.accent, '#e8873a'), text: color(look.text, look.dark ? '#ffffff' : '#222222'), dark: look.dark };
    this.scene = new THREE.Scene();
    this.scene.background = c.bg;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    const environment = (strength) => {
      const maker = new THREE.PMREMGenerator(this.renderer);
      this.around = maker.fromScene(new RoomEnvironment(), 0.04);
      maker.dispose();
      this.scene.environment = this.around.texture;
      this.scene.environmentIntensity = strength;
    };
    this.step = BUILDERS[this.kind]({ scene: this.scene, camera: this.camera, c, environment });
    this.resize();
    this.step(this.time);
  }

  clear() {
    this.around?.dispose();
    this.around = null;
    this.scene?.traverse((o) => { o.geometry?.dispose(); for (const m of [o.material].flat()) { m?.map?.dispose(); m?.emissiveMap?.dispose(); m?.dispose(); } o.dispose?.(); });
  }

  resize() {
    const [w, h] = [this.canvas.clientWidth || 1, this.canvas.clientHeight || 1];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** One picture, now. */
  draw() {
    this.step(this.time);
    this.renderer.render(this.scene, this.camera);
    this.frames++;
  }

  start() { this.wanted = true; if (!this.request && !document.hidden && !this.gone) this.request = requestAnimationFrame(this.loop); }

  loop(now) {
    this.request = 0;
    if (this.gone || document.hidden || !this.wanted) return;
    this.request = requestAnimationFrame(this.loop);
    const past = now - (this.last || now - FRAME_MS);
    if (past < FRAME_MS - 2) return;
    this.last = now;
    if (!this.ready) return;
    const speed = this.speed();
    this.time += (Math.min(past, 100) / 1000) * speed;
    const look = this.colors();
    if (JSON.stringify([look.bg, look.accent, look.text]) !== this.look) this.build(); else if (!speed && this.frames > 1) return;
    this.draw();
  }

  destroy() {
    this.gone = true;
    cancelAnimationFrame(this.request);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.watch.disconnect();
    this.clear();
    this.look3d.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
