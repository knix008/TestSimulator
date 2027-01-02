// The land in 3D: the camera and the hands that move it, the light of the hour, and over the
// picture the names, rulers, scale and compass.
import { Painter, mul, look, lens, inverse, apply } from './gl.js';
import { L, length, height } from './i18n.js';
import { inks, gridOf, scaleBar, inBar, barAt, compass, round, unitFor, rulers, RULER } from './measure.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const RAD = Math.PI / 180;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const step = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const MODES = ['map', 'height', 'slope', 'aspect', 'heat', 'plain'];

export class View3D {
  /** `looks`: see LOOKS in scene.js. Callbacks: pick(place, event), menu(place, event), moved(), bar(at), hover(place). */
  constructor(host, looks, on = {}) {
    this.host = host; this.looks = looks; this.on = on;
    this.canvas = document.createElement('canvas');
    this.over = document.createElement('canvas');
    // The rulers have a sheet of their own: the mouse moves in them without a new picture of the land.
    this.edge = document.createElement('canvas');
    this.over.className = this.edge.className = 'measures';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', L('3D 지형', '3D land'));
    host.append(this.canvas, this.over, this.edge);
    this.painter = new Painter(this.canvas);
    this.camera = { x: 0, y: 0, z: 0, turn: 20, tilt: 42, far: 1.35 };
    this.sun = { azimuth: 150, altitude: 40 };
    this.names = []; this.marks = []; this.seen = new Map();
    this.hands();
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(host);
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.painter = new Painter(this.canvas); this.on.again?.(); });
  }

  // ───────────── the land

  setLand(l, keep = false) {
    this.land = l;
    this.size = Math.max(l.w, l.h);
    const f = (k) => l.z[Math.min(l.z.length - 1, k)];
    this.middle = f(Math.floor(l.ny / 2) * l.nx + Math.floor(l.nx / 2));
    this.painter.land(l);
    this.seen.clear();
    if (!keep) this.home(); else this.ground();
    this.draw();
  }
  /** The camera as it is at the beginning, or as a map stores it. */
  home(c = null) { Object.assign(this.camera, { x: 0, y: 0, turn: 20, tilt: 42, far: 1.35, lift: 0, ...c }); this.ground(); this.changed(); }
  /** The eye turns around a point on the land, or as far above or below it as the view was lifted. */
  ground() { if (!this.land) return; const { camera: c } = this; c.lift = clamp(c.lift ?? 0, -0.6, 1.5); c.z = this.groundAt(c.x, c.y) + c.lift; }
  groundAt(x, y) { return this.heightAt(x * this.size, y * this.size) * this.looks.up / this.size; }
  heightAt(x, y) {
    const l = this.land;
    const u = clamp((x / l.w + 0.5) * (l.nx - 1), 0, l.nx - 1); const v = clamp((0.5 - y / l.h) * (l.ny - 1), 0, l.ny - 1);
    const i = Math.min(l.nx - 2, Math.floor(u)); const j = Math.min(l.ny - 2, Math.floor(v)); const [a, b] = [u - i, v - j];
    const k = j * l.nx + i; const { z } = l;
    return (z[k] * (1 - a) + z[k + 1] * a) * (1 - b) + (z[k + l.nx] * (1 - a) + z[k + l.nx + 1] * a) * b;
  }
  inside(x, y) { return Math.abs(x) <= this.land.w / 2 && Math.abs(y) <= this.land.h / 2; }

  // ───────────── the camera

  resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    const r = Math.min(devicePixelRatio || 1, this.looks.sharp ?? 2);
    this.ratio = r; this.w = w; this.h = h;
    for (const c of [this.canvas, this.over, this.edge]) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    this.frame();
  }
  eye() { const { x, y, z, turn, tilt, far } = this.camera; const [s, c] = [Math.sin(turn * RAD), Math.cos(turn * RAD)]; const [st, ct] = [Math.sin(tilt * RAD), Math.cos(tilt * RAD)]; return [x - s * ct * far, y - c * ct * far, z + st * far]; }
  matrices() {
    const { x, y, z, turn, tilt, far } = this.camera;
    const e = this.eye();
    const up = tilt > 89 ? [Math.sin(turn * RAD), Math.cos(turn * RAD), 0] : [0, 0, 1];
    const view = look(e, [x, y, z], up);
    const near = clamp(far * 0.02, 0.00002, 0.05);
    const m = mul(lens(this.looks.fov ?? 40, this.w / this.h, near, far * 3 + 4), view);
    return { e, m, back: inverse(m) };
  }
  /** Pixels a metre where the camera looks. */
  scale() { return this.h / (2 * Math.tan((this.looks.fov ?? 40) * RAD / 2) * this.camera.far) / (this.size ?? 1); }
  setScale(s) { this.camera.far *= this.scale() / s; this.limit(); this.changed(); }
  limit() {
    const c = this.camera; const [a, b] = this.land ? [this.land.w / this.size / 2, this.land.h / this.size / 2] : [0.5, 0.5];
    c.far = clamp(c.far, 30 / (this.size ?? 1e4), 6); c.tilt = clamp(c.tilt, 2, 90); c.turn = ((c.turn % 360) + 360) % 360; c.x = clamp(c.x, -a, a); c.y = clamp(c.y, -b, b);
    this.ground();
    // The eye stays above the ground.
    if (this.land) for (let i = 0; i < 40; i++) { const e = this.eye(); if (Math.abs(e[0]) > a || Math.abs(e[1]) > b || e[2] > this.heightAt(e[0] * this.size, e[1] * this.size) * this.looks.up / this.size + 2 / this.size + 0.0006) break; c.tilt = Math.min(90, c.tilt + 1); }
  }
  changed() { this.limit(); this.seen.clear(); this.draw(); this.on.moved?.(); }
  turnTo(turn, tilt = this.camera.tilt) { const d = ((turn - this.camera.turn + 540) % 360) - 180; const [a, b] = [this.camera.turn, this.camera.tilt]; this.glide((t) => { this.camera.turn = a + d * t; this.camera.tilt = b + (tilt - b) * t; }); }
  /** To a place in metres; `far` is how wide the picture should be. */
  flyTo(x, y, wide) { const c = this.camera; const [a, b, f, l] = [c.x, c.y, c.far, c.lift ?? 0]; const to = wide ? clamp(wide / this.size * 1.35, 0.01, 3) : f; this.glide((t) => { c.x = a + (x / this.size - a) * t; c.y = b + (y / this.size - b) * t; c.far = f * (to / f) ** t; c.lift = l * (1 - t); }); }
  glide(f) {
    cancelAnimationFrame(this.going);
    if (this.looks.still) { f(1); this.changed(); return; }
    const from = performance.now();
    const go = (now) => { const t = clamp((now - from) / 450, 0, 1); f(t * t * (3 - 2 * t)); this.changed(); if (t < 1) this.going = requestAnimationFrame(go); };
    this.going = requestAnimationFrame(go);
  }

  hands() {
    const c = this.canvas;
    const touches = new Map();
    let held = null;
    const at = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const pan = (dx, dy) => { const s = this.camera; const k = 1 / (this.scale() * this.size); const [sn, cs] = [Math.sin(s.turn * RAD), Math.cos(s.turn * RAD)]; const up = dy / Math.max(0.3, Math.sin(s.tilt * RAD)); s.x += (-dx * cs + up * sn) * k; s.y += (dx * sn + up * cs) * k; };
    // With Ctrl everything follows the mouse, to the sides and up and down, however low the eye is.
    const shift = (dx, dy) => { const s = this.camera; const k = 1 / (this.scale() * this.size); const [sn, cs] = [Math.sin(s.turn * RAD), Math.cos(s.turn * RAD)]; const [st, ct] = [Math.sin(s.tilt * RAD), Math.cos(s.tilt * RAD)]; s.x += (-dx * cs + dy * sn * st) * k; s.y += (dx * sn + dy * cs * st) * k; s.lift = s.z + dy * ct * k - this.groundAt(s.x, s.y); };
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId); cancelAnimationFrame(this.going);
      const p = at(e);
      touches.set(e.pointerId, p);
      if (e.button === 0 && inBar(this.bar, ...p)) { held = { bar: [p[0] - this.bar[0], p[1] - this.bar[1]] }; return; }
      held = { from: p, p, moved: false, button: e.button, pan: e.button === 1 || e.button === 2 || e.shiftKey };
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.mouse = at(e); this.rule();
      if (!held) { this.hover(p); return; }
      if (held.bar) { this.on.bar?.(barAt(this.looks.rulers, this.bar, this.w, this.h, p[0] - held.bar[0], p[1] - held.bar[1])); this.draw(); return; }
      if (touches.size === 2) {
        const [a0, b0] = [...touches.values()]; touches.set(e.pointerId, p); const [a1, b1] = [...touches.values()];
        const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
        this.camera.far *= d(a0, b0) / d(a1, b1); pan((a1[0] + b1[0] - a0[0] - b0[0]) / 2, (a1[1] + b1[1] - a0[1] - b0[1]) / 2); held.moved = true; this.changed(); return;
      }
      if (!held.moved && Math.hypot(p[0] - held.from[0], p[1] - held.from[1]) < 4) return;
      held.moved = true;
      const [dx, dy] = [p[0] - held.p[0], p[1] - held.p[1]];
      held.p = p; touches.set(e.pointerId, p);
      const slide = e.ctrlKey || e.metaKey;
      if (slide) shift(dx, dy); else if (held.pan) pan(dx, dy); else { const k = 0.32 * (this.looks.turnSpeed ?? 100) / 100; this.camera.turn += dx * k; this.camera.tilt += dy * k; }
      c.style.cursor = slide || held.pan ? 'move' : 'grabbing';
      this.changed();
    });
    const up = (e) => {
      touches.delete(e.pointerId);
      const was = held; if (!touches.size) held = null;
      c.style.cursor = '';
      if (!was || was.bar || was.moved || e.type === 'pointercancel' || !this.land) return;
      const place = this.pick(...at(e));
      if (was.button === 2) this.on.menu?.(place, e); else if (was.button === 0) this.on.pick?.(place, e);
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { this.mouse = null; cancelAnimationFrame(this.hovering); this.on.hover?.(null); this.rule(); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('dblclick', (e) => { if (this.on.busy?.()) return; const p = this.pick(...at(e)); if (p) this.flyTo(p.x, p.y, this.camera.far * this.size / 1.35 * 0.5); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault(); cancelAnimationFrame(this.going);
      const k = Math.exp(clamp(e.deltaY, -240, 240) * 0.0014 * (this.looks.zoomSpeed ?? 100) / 100 * (this.looks.wheelTurn ? -1 : 1));
      // What lies under the mouse stays there.
      const p = this.pick(...at(e)); const s = this.camera; const was = s.far;
      s.far *= k; this.limit();
      if (p) { const t = 1 - s.far / was; s.x += (p.x / this.size - s.x) * t; s.y += (p.y / this.size - s.y) * t; }
      this.changed();
    }, { passive: false });
    c.addEventListener('keydown', (e) => {
      const s = this.camera; const k = e.shiftKey ? 3 : 1;
      const f = { ArrowLeft: () => pan(40 * k, 0), ArrowRight: () => pan(-40 * k, 0), ArrowUp: () => pan(0, 40 * k), ArrowDown: () => pan(0, -40 * k), '+': () => { s.far *= 0.85; }, '=': () => { s.far *= 0.85; }, '-': () => { s.far /= 0.85; }, q: () => { s.turn -= 5; }, e: () => { s.turn += 5; }, PageUp: () => { s.tilt += 4; }, PageDown: () => { s.tilt -= 4; } }[e.key];
      if (f && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); f(); this.changed(); }
    });
  }
  hover(p) { if (!this.land) return; cancelAnimationFrame(this.hovering); this.hovering = requestAnimationFrame(() => { this.on.hover?.(this.pick(...p)); }); }

  /** The place on the land under a point of the picture: metres from the middle and its height; or null. */
  pick(px, py) {
    if (!this.land || !this.w) return null;
    const { e, back } = this.matrices();
    const q = apply(back, [px / this.w * 2 - 1, 1 - py / this.h * 2, 1]);
    const d = [q[0] - e[0], q[1] - e[1], q[2] - e[2]]; const l = Math.hypot(...d);
    return this.hit(e, d.map((v) => v / l), 20);
  }
  hit(e, d, most) {
    const { land: l, size } = this; const up = this.looks.up / size;
    const [a, b] = [l.w / size / 2, l.h / size / 2];
    const top = l.max * up + 1e-6;
    // Only the part over the land and below its highest point counts.
    let [t0, t1] = [0, most];
    for (const [o, v, lo, hi] of [[e[0], d[0], -a, a], [e[1], d[1], -b, b], [e[2], d[2], -1e9, top]]) {
      if (Math.abs(v) < 1e-12) { if (o < lo || o > hi) return null; continue; }
      const [p, q] = [(lo - o) / v, (hi - o) / v];
      t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
    }
    if (t0 >= t1) return null;
    const over = (t) => e[2] + d[2] * t - this.heightAt((e[0] + d[0] * t) * size, (e[1] + d[1] * t) * size) * up;
    const flat = Math.hypot(d[0], d[1]);
    const dt = Math.max((1 / Math.max(l.nx, l.ny)) / Math.max(flat, 0.05), (t1 - t0) / 3000);
    let was = t0;
    if (over(t0) < 0) return null;
    for (let t = t0 + dt; was < t1; t += dt) {
      const at = Math.min(t, t1);
      if (over(at) <= 0) {
        let [p, q] = [was, at];
        for (let i = 0; i < 22; i++) { const m = (p + q) / 2; if (over(m) > 0) p = m; else q = m; }
        const [x, y] = [(e[0] + d[0] * q) * size, (e[1] + d[1] * q) * size];
        return { x: clamp(x, -l.w / 2, l.w / 2), y: clamp(y, -l.h / 2, l.h / 2), z: this.heightAt(x, y) };
      }
      was = at;
    }
    return null;
  }

  // ───────────── light

  /** Colours of the sun and the sky for a height of the sun in degrees. */
  light() {
    const { azimuth, altitude: a } = this.sun;
    const [s, c] = [Math.sin(azimuth * RAD), Math.cos(azimuth * RAD)]; const k = Math.cos(a * RAD);
    const day = step(-6, 12, a); const gold = step(-4, 1, a) * (1 - step(6, 24, a)); const night = 1 - step(-14, -2, a);
    const sun = mix([1.0, 0.45, 0.2], [1.0, 0.94, 0.84], step(1, 22, a)).map((v) => v * 1.25 * step(-0.6, 5, a) * (0.72 + 0.28 * step(2, 30, a)));
    const sky = mix([0.035, 0.05, 0.10], [0.40, 0.50, 0.64], day); const ground = mix([0.02, 0.025, 0.04], [0.24, 0.22, 0.19], day);
    const low = mix(mix([0.03, 0.05, 0.11], [0.74, 0.84, 0.93], day), [0.98, 0.66, 0.42], gold * 0.75); const top = mix([0.008, 0.012, 0.045], [0.22, 0.45, 0.78], day);
    const moon = night * 0.16;
    // Level ground in the sun is as bright as its map, no brighter.
    const level = sun[1] * Math.max(0, Math.sin(a * RAD)) + sky[1]; const calm = 1.04 / Math.max(1.04, level);
    return { uSun: [s * k, c * k, Math.sin(a * RAD)], uSunC: sun.map((v) => v * calm), uSkyC: sky.map((v, i) => v * calm + moon * [0.55, 0.65, 0.9][i]), uGroundC: ground, uHaze: low.map((v) => v ** 2.2), uRim: low, uTop: top, uGlow: mix([1, 0.5, 0.2], [0.9, 0.85, 0.7], step(4, 25, a)), uStars: night, uNight: 1 - step(-5, 3, a) };
  }

  // ───────────── drawing

  draw() { if (this.asked || this.hidden) return; this.asked = requestAnimationFrame(() => { this.asked = 0; this.frame(); }); }
  frame() {
    if (!this.w || this.lost) return;
    const { land: l, looks: o } = this;
    const { e, m, back } = this.matrices();
    const li = this.light();
    const s = { ...li, uM: m, uBack: back, uEye: e, ratio: this.ratio, back: [0, 0, 0], sky: true, uForce: clamp((o.shade ?? 100) / 100, 0, 1.5), uFog: o.haze ? 0.16 * o.haze / 50 : 0 };
    if (!o.sky) { const c = getComputedStyle(this.host).backgroundColor.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255); s.sky = false; s.back = c; s.uHaze = c.map((v) => v ** 2.2); }
    if (l) {
      const up = o.up; const inv = 1 / this.size;
      const cell = Math.max(l.w / (l.nx - 1), l.h / (l.ny - 1)); const drop = cell * Math.tan(clamp(this.sun.altitude, 0.3, 80) * RAD);
      const depth = Math.max(0.045, (l.max - l.min) * up * inv * 0.16);
      const water = o.water && o.level > l.min;
      const low = Math.min(l.min, l.max) * up * inv;
      const ground = gridOf(this.scale());
      const line = o.contours ? (o.step || l.step) : 1;
      Object.assign(s, { uUp: up, uSoft: o.shadows === false ? 1 : drop * 0.6 + 0.04, uMode: MODES.indexOf(o.mode), uStep: line, uBold: line * 5, uLines: o.contours ? 1 : 0, uSeen: l.seen ? 1 : 0, uMost: l.most ?? 1, uLow: Math.min(Math.max(l.min, o.mode === 'height' && l.min < 0 && l.max > 50 ? 0 : l.min), l.max), uHigh: l.max, uGrid: o.grid ? ground : [0, 0], uGridC: [0.95, 0.98, 1], uBase: low - depth, uDepth: depth + (l.max - l.min) * up * inv * 0.5, uSea: o.level * up * inv, uShallow: o.level ? 1.2 : 30, uScale: cell * 1.6, block: o.block !== false, town: o.town || o.things, things: o.things, water, uSkin: o.skin !== false && o.mode === 'map' ? 1 : 0, uPhoto: this.photo ? 1 : 0 });
      if (o.shadows === false) s.uSoft = 1;
    }
    this.painter.draw(s);
    this.m = m; this.e = e;
    this.paint();
  }
  /** Shares → pixels of the picture; null behind the eye. */
  screen(x, y, z) { const q = apply(this.m, [x, y, z]); return q[3] > 0 ? [(q[0] + 1) / 2 * this.w, (1 - q[1]) / 2 * this.h, q[3]] : null; }
  place(x, y, z, lift = 0) { return this.screen(x / this.size, y / this.size, (z * this.looks.up + lift) / this.size); }
  /** Nothing stands between the eye and a point. */
  clear(key, x, y, z) {
    let v = this.seen.get(key);
    if (v === undefined) {
      const p = [x / this.size, y / this.size, z * this.looks.up / this.size + 0.004]; const d = p.map((k, i) => k - this.e[i]); const n = Math.hypot(...d);
      v = !this.hit(this.e, d.map((k) => k / n), n * 0.996); this.seen.set(key, v);
    }
    return v;
  }

  paint() {
    const g = this.over.getContext('2d'); const { w, h, looks: o } = this;
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0); g.clearRect(0, 0, w, h);
    if (this.bare) return;
    this.rule();
    if (!this.land) return;
    const ink = this.ink ??= inks();
    const taken = o.compass ? [[w - 72, (o.rulers ? 22 : 0) + 8, 64, 64]] : [];
    if (this.bar && o.scaleBar) taken.push(this.bar);
    if (o.rulers) taken.push([0, 0, w, RULER]);
    if (o.edges) this.edges(g, ink, taken);
    this.label(g, ink, taken);
    if (this.still && o.rulers === 'both') this.ruled(g);
    this.bar = o.scaleBar ? scaleBar(g, w, h, ink, { scale: this.scale(), at: o.barAt, rulers: o.rulers, note: L('축척', 'Scale'), still: this.still }) : null;
    if (o.compass) compass(g, w - 40, (o.rulers ? 22 : 0) + 40, 28, this.camera.turn, ink);
  }

  /** The rulers on their sheet, 0 where the camera looks. Beside the map there is the upper one only. */
  rule() {
    if (!this.w || this.bare || this.still) return;
    const g = this.edge.getContext('2d'); g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0); g.clearRect(0, 0, this.w, this.h);
    if (this.looks.rulers) this.ruled(g, this.mouse);
  }
  ruled(g, mouse = null) {
    const c = this.camera; const { w, h } = this;
    rulers(g, w, h, this.ink ??= inks(), { scale: this.land ? this.scale() : 0, zero: (this.land && this.m && this.screen(c.x, c.y, c.z)) || [w / 2, h / 2], mouse, left: this.looks.rulers === 'both' });
  }

  /** Rulers along the two near edges of the block and up one of its corners. */
  edges(g, ink, taken) {
    const { land: l, size, looks: o } = this; const up = o.up / size;
    const [a, b] = [l.w / size / 2, l.h / size / 2];
    const base = l.min * up - Math.max(0.045, (l.max - l.min) * up * 0.16);
    const light = this.looks.sky ? '#ffffff' : ink.text; const dark = this.looks.sky ? 'rgba(10,20,35,.72)' : ink.band;
    const [nx, ny] = [this.e[0] > 0 ? 1 : -1, this.e[1] > 0 ? 1 : -1];
    const write = (t, x, y) => { if (x < -20 || y < -7 || x > this.w + 20 || y > this.h + 7) return; const r = [x - 20, y - 7, 40, 14]; if (taken.some((q) => q[0] < r[0] + r[2] && r[0] < q[0] + q[2] && q[1] < r[1] + r[3] && r[1] < q[1] + q[3])) return; taken.push(r); g.lineWidth = 3; g.strokeStyle = dark; g.strokeText(t, x, y); g.fillStyle = light; g.fillText(t, x, y); };
    g.save(); g.font = `11px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const most = 2 * (this.w + this.h);
    for (const along of ['x', 'y']) {
      const long = along === 'x' ? l.w : l.h;
      const p = (m, out) => (along === 'x' ? this.screen(m / size, ny * (b + out), base) : this.screen(nx * (a + out), m / size, base));
      const [s, t] = [p(-long / 2, 0), p(long / 2, 0)];
      if (!s || !t) continue;
      const px = Math.hypot(s[0] - t[0], s[1] - t[1]); if (px < 60) continue;
      // A corner close beside the eye is drawn endlessly long: steps are those of an edge that fits the view.
      const big = round(long / Math.max(2, Math.min(px, most) / 75)); const [unit, name] = unitFor(big);
      const ticks = new Path2D();
      for (let i = 0; i * big / 5 <= long + 1e-6; i++) { const m = i * big / 5 - long / 2; const [u, v] = [p(m, 0), p(m, i % 5 ? 0.008 : 0.018)]; if (u && v) { ticks.moveTo(u[0], u[1]); ticks.lineTo(v[0], v[1]); } }
      ticks.moveTo(s[0], s[1]); ticks.lineTo(t[0], t[1]);
      g.lineWidth = 3; g.strokeStyle = dark; g.stroke(ticks); g.lineWidth = 1.2; g.strokeStyle = light; g.stroke(ticks);
      for (let i = 0; i * big <= long + 1e-6; i++) { const q = p(i * big - long / 2, 0.042); if (q) write(`${Math.round(i * big / unit * 100) / 100}${i ? '' : ` ${name}`}`, q[0], q[1]); }
    }
    // Heights stand at the corner that is farthest to a side.
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ i, j, s: this.screen(i * a, j * b, base) })).filter((c) => c.s);
    const c = corners.sort((p, q) => p.s[0] - q.s[0])[0];
    if (c) {
      const at = (z) => this.screen(c.i * a, c.j * b, z * up);
      const [s, t] = [at(l.min), at(l.max)];
      const px = s && t ? Math.hypot(s[0] - t[0], s[1] - t[1]) : 0;
      if (px > 24) {
        const big = round((l.max - l.min) / Math.max(1, Math.min(px, most) / 34)); const [unit, name] = unitFor(big);
        const ticks = new Path2D(); ticks.moveTo(s[0], s[1]); ticks.lineTo(t[0], t[1]);
        const marks = [];
        for (let z = Math.ceil(l.min / big) * big; z <= l.max + 1e-6; z += big) { const q = at(z); if (q) { ticks.moveTo(q[0], q[1]); ticks.lineTo(q[0] - 7, q[1]); marks.push([z, q]); } }
        g.lineWidth = 3; g.strokeStyle = dark; g.stroke(ticks); g.lineWidth = 1.2; g.strokeStyle = light; g.stroke(ticks);
        g.textAlign = 'right';
        marks.forEach(([z, q], i) => { g.lineWidth = 3; g.strokeStyle = dark; const word = `${Math.round(z / unit * 100) / 100}${i === marks.length - 1 ? ` ${name}` : ''}`; g.strokeText(word, q[0] - 11, q[1]); g.fillStyle = light; g.fillText(word, q[0] - 11, q[1]); });
      }
    }
    g.restore();
  }

  /** Names of places and peaks, the nearer and the larger first; and the user's marks. */
  label(g, ink, taken) {
    const { w, h, looks: o } = this;
    g.save(); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const top = o.rulers ? RULER : 0;
    const free = (r) => !taken.some((q) => q[0] < r[0] + r[2] && r[0] < q[0] + q[2] && q[1] < r[1] + r[3] && r[1] < q[1] + q[3]);
    const one = (key, n, text, { mark, peak, color }) => {
      const p = this.place(n.x, n.y, n.z);
      if (!p || p[0] < 0 || p[0] > w || p[1] < 0 || p[1] > h) return false;
      g.font = `${mark || peak ? 600 : 500} ${mark ? 12.5 : 11.5}px ${ink.font}`;
      const wide = g.measureText(text).width + 12; const y = mark ? Math.max(top + 11, p[1] - 40) : p[1] - 26;
      const r = [Math.min(w - wide - 3, Math.max((o.rulers === 'both' ? RULER : 0) + 3, p[0] - wide / 2)), y - 9, wide, 18];
      if (!mark && !free(r)) return false;
      if (!this.clear(key, n.x, n.y, n.z)) return false;
      taken.push(r);
      g.strokeStyle = mark ? color : 'rgba(255,255,255,.85)'; g.lineWidth = mark ? 2 : 1; g.beginPath(); g.moveTo(p[0], y + 9); g.lineTo(p[0], p[1]); g.stroke();
      if (peak) { g.fillStyle = '#ffffff'; g.strokeStyle = '#7a3b12'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(p[0], p[1] - 5); g.lineTo(p[0] + 4.5, p[1] + 3); g.lineTo(p[0] - 4.5, p[1] + 3); g.closePath(); g.fill(); g.stroke(); }
      if (mark) { g.fillStyle = color; g.beginPath(); g.arc(p[0], p[1], 4.5, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); }
      g.fillStyle = mark ? color : 'rgba(18,28,44,.78)'; g.beginPath(); g.roundRect(...r, 5); g.fill();
      g.fillStyle = '#fff'; g.fillText(text, r[0] + wide / 2, y + 0.5);
      return true;
    };
    const tags = (this.tags ?? []).map((t) => { const p = this.place(t.x, t.y, t.z); g.font = `600 11.5px ${ink.font}`; const wide = g.measureText(t.text).width + 10; const y = p && p[1] > top ? Math.max(top + 2, p[1] - 26) : p?.[1] - 26; if (p) taken.push([p[0] - wide / 2, y, wide, 17]); return { ...t, p, y, wide }; });
    for (const m of this.marks) one(`m${m.id}`, m, m.name || '·', { mark: true, color: m.color });
    let n = 0;
    if (o.names) for (const [i, p] of this.names.entries()) { if (n >= (o.most ?? 40)) break; if (one(`n${i}`, p, p.what === 'peak' ? `${p.say}${p.ele ? ` ${height(p.ele)}` : ''}` : p.say, { peak: p.what === 'peak' })) n++; }
    for (const { p, y, wide, ...t } of tags) { if (!p) continue; g.font = `600 11.5px ${ink.font}`; g.fillStyle = t.color; g.beginPath(); g.roundRect(p[0] - wide / 2, y, wide, 17, 5); g.fill(); g.fillStyle = '#fff'; g.fillText(t.text, p[0], y + 9); }
    g.restore();
  }

  /** The picture as it stands, `wide` pixels across, with names and scale if wanted. */
  async picture(wide = 0, all = true) {
    this.still = true;
    const was = [this.ratio]; const k = wide ? wide / this.w : this.ratio;
    const size = (r) => { this.ratio = r; for (const c of [this.canvas, this.over]) { c.width = Math.round(this.w * r); c.height = Math.round(this.h * r); } this.frame(); };
    if (wide) size(Math.min(k, this.painter.most / this.w, this.painter.most / this.h)); else this.frame();
    const out = document.createElement('canvas'); out.width = this.canvas.width; out.height = this.canvas.height;
    const g = out.getContext('2d'); g.drawImage(this.canvas, 0, 0); if (all) g.drawImage(this.over, 0, 0);
    this.still = false; if (wide) size(was[0]); else this.frame();
    return out;
  }
  stop() { cancelAnimationFrame(this.asked); cancelAnimationFrame(this.going); this.hidden = true; this.watch.disconnect(); this.painter.stop(); this.canvas.remove(); this.over.remove(); this.edge.remove(); }
}
