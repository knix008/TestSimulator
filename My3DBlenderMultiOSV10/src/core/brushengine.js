// A brush stroke on a LiveMesh: every kind of sculpt brush, and painting and masking with one. A stroke is made of dabs; a dab
// gathers the vertices under the brush, works out how strongly each takes part (falloff, mask, facing, auto-masking, texture), and
// moves or colours them. All in the object's own space; `view` (brushview.js) says what the screen has to do with it.
import { BRUSH_SETTINGS, MODE_SETTINGS, curveTable, falloffCurve, spacingAttenuation, tableAt } from './brushes.js';
import { AutoMask, usesAutomask } from './automask.js';
import { blendTexel, jitterColor, rampAt } from './paintcolor.js';
import { BoundaryTool, PoseTool } from './brushpose.js';
import { ClothBrush } from './brushcloth.js';
import { ClothSheet } from './clothsheet.js';
import { pullAll, turnAll } from './elastic.js';
import { IndexSet } from './indexset.js';
import { dyntopoSteps } from './sculptmesh.js';

const TARGET = 0.01; // how strongly cloth is drawn to where a pose or boundary brush wants it
const DEG = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-20 ? mul(a, 1 / l) : [0, 0, 0]; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Brushes that take hold where the stroke begins and always work from the shape it had then. */
const HOLDS = new Set(['GRAB', 'ELASTIC_DEFORM', 'THUMB', 'ROTATE', 'POSE', 'BOUNDARY']);
/** Brushes that work from the drag of the pointer, so that their first dab does nothing. */
const NEEDS_DRAG = new Set(['PAINT', 'PLANE', 'PINCH', 'GRAB', 'ELASTIC_DEFORM', 'SNAKE_HOOK', 'THUMB', 'NUDGE', 'CLAY_STRIPS', 'MULTIPLANE_SCRAPE', 'TOPOLOGY', 'CLAY_THUMB', 'DISPLACEMENT_SMEAR', 'SMEAR']);
const NO_SMOOTH_AFTER = new Set(['SMOOTH', 'MASK', 'DRAW_FACE_SETS', 'PAINT', 'SMEAR', 'DISPLACEMENT_SMEAR', 'CLOTH']);
/** Brushes that can pile up, or not. */
const PILES = new Set(['DRAW', 'DRAW_SHARP', 'CREASE', 'BLOB', 'INFLATE', 'CLAY', 'CLAY_STRIPS', 'CLAY_THUMB', 'ROTATE', 'PLANE']);
/** Brushes that go by how far the place on the surface moved, not the pointer. */
const ALONG = new Set(['TOPOLOGY', 'SMEAR', 'DISPLACEMENT_SMEAR']);
const COLOR_TYPES = new Set(['PAINT', 'SMEAR']);
export const usesDrag = (type) => NEEDS_DRAG.has(type);
export const holdsPlace = (values) => HOLDS.has(values.type);

/** The symmetric copies of a dab: each a matrix of three rows and a shift. The first leaves everything where it is. */
export function symmetryPasses(mode, box = null, center = null, radius = 0) {
  const out = [];
  const radial = [mode.radialX ?? 1, mode.radialY ?? 1, mode.radialZ ?? 1];
  const on = [mode.symmetryX, mode.symmetryY, mode.symmetryZ];
  for (let bits = 0; bits < 8; bits++) {
    if ([0, 1, 2].some((k) => (bits >> k) & 1 && !on[k])) continue;
    const s = [0, 1, 2].map((k) => ((bits >> k) & 1 ? -1 : 1));
    const base = [[s[0], 0, 0], [0, s[1], 0], [0, 0, s[2]]];
    out.push({ m: base, t: [0, 0, 0] });
    for (let axis = 0; axis < 3; axis++) for (let i = 1; i < radial[axis]; i++) {
      const angle = (2 * Math.PI * i) / radial[axis];
      const [c, n] = [Math.cos(angle), Math.sin(angle)];
      const [p, q] = [(axis + 1) % 3, (axis + 2) % 3];
      const rot = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      rot[axis][axis] = 1; rot[p][p] = c; rot[p][q] = -n; rot[q][p] = n; rot[q][q] = c;
      out.push({ m: rot.map((row) => [0, 1, 2].map((k) => row[0] * base[0][k] + row[1] * base[1][k] + row[2] * base[2][k])), t: [0, 0, 0] });
    }
  }
  const tiles = [mode.tileX, mode.tileY, mode.tileZ];
  if (box && center && tiles.some(Boolean)) {
    // The brush goes round: copies of it a tile apart, wherever one still reaches the object.
    const step = (mode.tileOffset ?? [1, 1, 1]).map((x) => Math.max(0.01, x));
    const range = tiles.map((t, k) => (t ? [Math.ceil((box[k] - radius - center[k]) / step[k]), Math.floor((box[k + 3] + radius - center[k]) / step[k])] : [0, 0]));
    const [plain] = [out.slice()];
    for (let x = range[0][0]; x <= range[0][1]; x++) for (let y = range[1][0]; y <= range[1][1]; y++) for (let z = range[2][0]; z <= range[2][1]; z++) {
      if (!x && !y && !z) continue;
      for (const pass of plain) out.push({ m: pass.m, t: [x * step[0], y * step[1], z * step[2]] });
    }
  }
  return out;
}
const turn = (pass, v) => [dot(pass.m[0], v), dot(pass.m[1], v), dot(pass.m[2], v)];
const place = (pass, p) => { const q = turn(pass, p); return [q[0] + pass.t[0], q[1] + pass.t[1], q[2] + pass.t[2]]; };

/** Numbers that look random and are the same every time. */
export function seeded(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Stroke {
  /**
   * `values`: every setting of the brush; `mode`: those of the mode. `invert`: Ctrl is held, or the brush subtracts. `alt`: the smoothing that Shift
   * gives. `textures`: { main, mask }, each (x, y, z) → { intensity, r, g, b }. `dyntopo(radius, point)`: the longest edge wanted there, or null.
   */
  constructor(live, { values, mode = {}, view, invert = false, seed = 1, textures = {}, dyntopo = null, dyntopoMethod = 'SUBDIVIDE_COLLAPSE', multires = null, pivot = null, gravity = null, alt = false, colliders = [] }) {
    this.live = live;
    this.alt = alt;
    this.colliders = colliders;
    this.values = { ...Object.fromEntries(Object.entries(BRUSH_SETTINGS).map(([k, s]) => [k, s.def])), ...values };
    this.mode = { ...Object.fromEntries(Object.entries(MODE_SETTINGS).map(([k, s]) => [k, s.def])), ...mode };
    for (const key of Object.keys(this.values)) if (/^auto[A-Z]/.test(key) && key !== 'autoSmooth' && typeof this.values[key] === 'boolean' && this.mode[key]) {
      this.values[key] = true;
      // What was switched on for the mode comes with the mode's numbers.
      for (const other of { autoBoundary: ['autoSteps'], autoSetBoundary: ['autoSteps'], autoCavity: ['autoCavityFactor', 'autoCavityBlur', 'autoCavityCurveOn', 'autoCavityCurve'], autoCavityInverted: ['autoCavityFactor', 'autoCavityBlur', 'autoCavityCurveOn', 'autoCavityCurve'], autoStartNormal: ['autoStartLimit', 'autoStartFalloff'], autoViewNormal: ['autoViewLimit', 'autoViewFalloff', 'autoViewOcclusion'] }[key] ?? []) this.values[other] = this.mode[other];
    }
    this.type = this.values.type;
    this.view = view;
    this.sign = (this.values.direction === 'SUBTRACT' ? -1 : 1) * (invert ? -1 : 1);
    this.random = seeded(seed);
    this.textures = textures;
    this.dyntopo = dyntopo;
    this.dyntopoSteps = dyntopoSteps(dyntopoMethod);
    this.multires = multires;
    this.pivot = pivot;
    this.gravityDirection = gravity;
    this.orig = live.pos.slice();
    this.origNormals = live.normals.slice();
    this.origMask = live.mask?.slice() ?? null;
    this.origColors = live.colors?.slice() ?? null;
    this.grown = 0; // how far any vertex is from where it was
    this.moved = new IndexSet(live.vertCount);
    this.count = 0;
    this.idx = new Int32Array(1024);
    this.dist = new Float64Array(1024);
    this.fac = new Float64Array(1024);
    this.curve = falloffCurve(this.values.curvePreset, this.values.curve);
    this.overlap = spacingAttenuation(this.values);
    // Without accumulation a stroke is laid on the surface as it was when it began; Draw Sharp has it the other way round.
    this.accumulates = PILES.has(this.type) ? this.values.accumulate !== (this.type === 'DRAW_SHARP') : true;
    if (['ANCHORED', 'DRAG_DOT'].includes(this.values.strokeMethod)) this.accumulates = false;
    this.restores = (HOLDS.has(this.type) && !(this.type === 'BOUNDARY' && this.values.boundaryType === 'SMOOTH')) || (this.type !== 'CLOTH' && ['ANCHORED', 'DRAG_DOT'].includes(this.values.strokeMethod));
    this.angle = 0;
    this.layer = null;
    this.strokeHue = [this.random(), this.random(), this.random()];
    this.changed = { shape: false, mask: false, sets: false, color: false };
    this.travelled = 0;
    if (COLOR_TYPES.has(this.type) && !live.colors) { live.colors = new Array(live.vertCount).fill([1, 1, 1]); this.origColors = live.colors.slice(); }
    if (this.type === 'DRAW_FACE_SETS' && !live.sets) live.sets = new Int32Array(live.tri.length / 3).fill(1);
    this.origSets = this.type === 'DRAW_FACE_SETS' ? live.sets.slice() : null;
  }

  /** The place on the surface under a screen point. Brushes that do not pile up see the surface as it was. */
  hit(x, y) {
    const { origin, direction } = this.view.ray(x, y);
    const was = this.accumulates || this.remadeMesh ? null : this.orig;
    const found = this.live.raycast(origin, direction, was ? { was, grow: this.grown } : {});
    if (!found) return null;
    let best = -1;
    let most = Infinity;
    const p = was ?? this.live.pos;
    for (let k = 0; k < 3; k++) { const v = this.live.tri[found.triangle * 3 + k]; const d = (p[v * 3] - found.point[0]) ** 2 + (p[v * 3 + 1] - found.point[1]) ** 2 + (p[v * 3 + 2] - found.point[2]) ** 2; if (d < most) { most = d; best = v; } }
    return { point: found.point, normal: found.normal, triangle: found.triangle, vertex: best };
  }

  /**
   * One dab: { x, y, pressure, tilt: [x, y], radius }. `radius` (the object's own space) stands in for the brush's. Returns the number of vertices
   * that took part, or null when the pointer is off the surface.
   */
  dab({ x, y, pressure = 1, tilt = null, radius = null, angle = null, size = null, at = null }) {
    const { values, live, type } = this;
    const first = !this.begun;
    const hit = first || !(HOLDS.has(type) || type === 'SNAKE_HOOK' || (type === 'CLOTH' && values.clothType === 'GRAB')) ? (at ?? this.hit(x, y)) : null;
    if (first && !hit) return null;
    if (first) {
      this.begun = { ...hit, x, y };
      this.center = hit.point;
      this.held = hit.point;
      this.grabFrom = hit.point;
      this.drag = [0, 0, 0];
      this.vertex = hit.vertex;
      this.startSet = live.sets ? live.sets[hit.triangle] : 1;
      const px = size ?? values.size;
      this.baseRadius = radius ?? (values.lockSize === 'VIEW' ? this.view.pixel(hit.point) * px : values.radius);
      this.pixel = this.view.pixel(hit.point);
      if (usesAutomask(values)) this.auto = new AutoMask(live, values, { at: hit, view: this.view, pos: this.orig, normals: this.origNormals });
    } else if (hit) { this.center = hit.point; this.vertex = hit.vertex; this.triangle = hit.triangle; } else if (!(HOLDS.has(type) || type === 'SNAKE_HOOK' || type === 'CLOTH')) return null;
    this.slide = this.lastCenter ? sub(this.center, this.lastCenter) : [0, 0, 0];
    this.lastCenter = this.center;
    this.pressure = pressure;
    this.tilt = tilt;
    this.mouse = [x, y];
    this.radius = (radius ?? (size ? size * this.view.pixel(this.center) : this.baseRadius)) * (values.pressureSize ? pressure : 1);
    if (!(this.radius > 0)) return 0;
    // The drag: on the plane through where the stroke took hold that faces the viewer, or for brushes that go along the surface, along it.
    const now = ALONG.has(type) ? this.center : this.view.onPlane(x, y, this.held);
    const moved = first ? [0, 0, 0] : sub(now, this.grabFrom);
    this.step = moved;
    if (HOLDS.has(type) || (type === 'CLOTH' && values.clothType === 'GRAB')) this.drag = add(this.drag, moved); else this.drag = moved;
    this.grabFrom = now;
    if (type === 'SNAKE_HOOK') { if (!first) { this.before = this.center; this.center = add(this.center, moved); this.held = this.center; } this.grabFrom = this.center; if (!first) this.grabFrom = now; }
    const alongScreen = angle ?? this.rake(x, y);
    this.angle = alongScreen;
    if (type === 'ROTATE') this.turned = this.turnOf(x, y, first);
    if (this.restores) this.restore();
    this.began = true;
    this.begunCount = (this.begunCount ?? 0) + 1;
    const passes = symmetryPasses(this.mode, live.bounds(), this.center, this.radius);
    this.passCount = passes.length;
    this.feather = this.mode.feather && passes.length > 1 ? 1 / passes.reduce((sum, pass) => { const d = len(sub(place(pass, this.center), this.center)); return sum + (d <= 2 * this.radius ? (2 * this.radius - d) / (2 * this.radius) : 0); }, 0) : 1;
    const detail = this.dyntopo && !['GRAB', 'ELASTIC_DEFORM', 'THUMB', 'ROTATE', 'POSE', 'BOUNDARY', 'CLOTH', 'MASK', 'SMOOTH', 'PAINT', 'SMEAR', 'DRAW_FACE_SETS', 'LAYER', 'DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR'].includes(type) ? this.dyntopo(this.radius, this.center) : null;
    let total = 0;
    this.moved.clear();
    this.prepare(first);
    for (const [k, pass] of passes.entries()) {
      this.pass = pass;
      this.passIndex = k;
      this.at = place(pass, this.center);
      if (detail) { const done = live.refine(this.at, this.radius * 1.2, detail, this.dyntopoSteps); if (done.split || done.collapsed) this.remade(); }
      total += this.act(first) ?? 0;
      if (values.autoSmooth > 0 && !NO_SMOOTH_AFTER.has(type) && !this.alt) this.smoothPass(values.autoSmooth * (values.pressureStrength ? (values.inverseSmoothPressure ? 1 - pressure : pressure) : 1));
      if (values.topologyRake > 0 && live.remade && !first) this.rakePass(values.topologyRake);
      if (this.mode.gravity > 0 && type !== 'CLOTH' && !COLOR_TYPES.has(type) && type !== 'MASK' && type !== 'DRAW_FACE_SETS') this.gravityPass();
    }
    this.flush();
    return total;
  }

  /** After triangles were split or joined the surface as it was no longer has the same vertices: from here on it is the one there is. */
  remade() {
    const { live } = this;
    const was = this.orig.length;
    this.remadeMesh = true;
    if (live.pos.length > was) { const [a, b] = [live.pos.slice(), live.normals.slice()]; a.set(this.orig); b.set(this.origNormals); for (let v = this.knownVerts ?? 0; v < live.vertCount; v++) for (let k = 0; k < 3; k++) { if (v * 3 + k >= was) { a[v * 3 + k] = live.pos[v * 3 + k]; b[v * 3 + k] = live.normals[v * 3 + k]; } } this.orig = a; this.origNormals = b; }
    for (let v = this.knownVerts ?? this.startVerts ?? live.vertCount; v < live.vertCount; v++) for (let k = 0; k < 3; k++) { this.orig[v * 3 + k] = live.pos[v * 3 + k]; this.origNormals[v * 3 + k] = live.normals[v * 3 + k]; }
    this.knownVerts = live.vertCount;
  }

  // ─────────────── direction of the stroke

  /** The direction the pointer goes on screen, steadied over a few pixels. */
  rake(x, y) {
    const last = this.rakeFrom;
    if (!last) { this.rakeFrom = [x, y]; return this.angle; }
    const [dx, dy] = [x - last[0], y - last[1]];
    if (Math.hypot(dx, dy) < 5) return this.angle;
    this.rakeFrom = [last[0] + dx * 0.9, last[1] + dy * 0.9];
    return Math.atan2(-dy, dx);
  }

  turnOf(x, y, first) {
    const [cx, cy] = this.view.project(this.begun.point);
    const now = Math.atan2(cy - y, x - cx);
    if (first || this.turnFrom === undefined) {
      if (Math.hypot(x - cx, y - cy) > 4) this.turnFrom = now;
      return 0;
    }
    let d = now - this.lastTurn || 0;
    if (this.lastTurn === undefined) d = now - this.turnFrom;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    this.lastTurn = now;
    this.turnSum = (this.turnSum ?? 0) + d;
    return this.turnSum;
  }

  // ─────────────── which vertices, and how much

  room(n) {
    if (n <= this.idx.length) return;
    const size = Math.max(n, this.idx.length * 2);
    for (const key of ['idx', 'dist', 'fac']) { const b = new this[key].constructor(size); b.set(this[key]); this[key] = b; }
  }

  /** The vertices within `radius` of a point (or of a line along the view), in idx and dist; returns their number. */
  gather(center, radius, { was = false, projected = this.values.falloffShape === 'PROJECTED', hidden = false } = {}) {
    const { live } = this;
    // A brush that holds on to its place finds the same ones dab after dab, as it goes by where they were.
    const held = was && (this.restores || this.type === 'CLOTH') && !this.remadeMesh && !projected && !hidden ? ((this.found ??= [])[this.passIndex] ??= { radius: -1, center }) : null;
    if (held && held.radius === radius && held.center.every((x, k) => x === center[k])) { this.room(held.idx.length); this.idx.set(held.idx); this.dist.set(held.dist); this.count = held.idx.length; return this.count; }
    const { tri, stampV, hideV } = live;
    const pos = was ? this.orig : live.pos;
    const along = projected ? this.towardPass() : null;
    const reach = radius + (was ? this.grown : 0);
    const line = projected ? live.nearLine(center, along, reach) : null;
    const many = line ? line.length : live.reach(center, reach);
    const tris = line ?? live.found;
    const stamp = ++live.stamp;
    const r2 = radius * radius;
    let n = 0;
    this.room(Math.min(many * 3, live.vertCount));
    const { idx, dist } = this;
    const [cx, cy, cz] = center;
    for (let i = 0; i < many; i++) {
      const o = tris[i] * 3;
      for (let k = o; k < o + 3; k++) {
        const v = tri[k];
        if (stampV[v] === stamp) continue;
        stampV[v] = stamp;
        if (!hidden && hideV[v]) continue;
        let x = pos[v * 3] - cx, y = pos[v * 3 + 1] - cy, z = pos[v * 3 + 2] - cz;
        if (along) { const d = x * along[0] + y * along[1] + z * along[2]; x -= along[0] * d; y -= along[1] * d; z -= along[2] * d; }
        const d2 = x * x + y * y + z * z;
        if (d2 < r2) { idx[n] = v; dist[n] = Math.sqrt(d2); n++; }
      }
    }
    this.count = n;
    if (held) Object.assign(held, { radius, center: center.slice(), idx: idx.slice(0, n), dist: dist.slice(0, n) });
    return n;
  }

  towardPass() { return turn(this.pass, this.view.toward); }

  hardnessNow() { const h = this.values.hardness; return this.values.pressureHardness ? h * this.pressure : h; }

  /** The falloff at a distance, hardness in: 1 across the hard middle, then down to 0 at the edge. */
  falloffAt(d, radius = this.radius) {
    const h = this.hard ?? 0;
    let t = d / radius;
    if (t >= 1) return 0;
    if (h > 0) t = h >= 1 ? 0 : t < h ? 0 : (t - h) / (1 - h);
    return this.curve(t);
  }

  /** fac[i] for what was gathered: falloff × free of the mask × facing × auto-mask × texture. */
  weigh({ was = false, falloff = true, radius = this.radius, mask = true, texture = true } = {}) {
    const { live, values, idx, dist, fac, count, auto } = this;
    this.hard = this.hardnessNow();
    const normals = was ? this.origNormals : live.normals;
    const toward = values.frontface || values.falloffAngleOn ? this.towardPass() : null;
    const limit = Math.cos(values.falloffAngle * DEG);
    const tex = texture && this.textures.main ? this.textureAt(was) : null;
    const cut = texture && this.textures.mask ? this.maskTextureAt(was) : null;
    for (let i = 0; i < count; i++) {
      const v = idx[i];
      let f = falloff ? this.falloffAt(dist[i], radius) : 1;
      if (mask && live.mask) f *= 1 - (live.mask[v] ?? 0);
      if (f && toward) {
        const d = normals[v * 3] * toward[0] + normals[v * 3 + 1] * toward[1] + normals[v * 3 + 2] * toward[2];
        if (values.frontface) f *= Math.max(0, d);
        if (values.falloffAngleOn) f *= d <= limit ? 0 : Math.min(1, (d - limit) / Math.max(1e-6, 1 - limit) * 2);
      }
      if (f && auto) f *= auto.factor(v);
      if (f && cut) f *= this.masking(cut(v));
      if (f && tex) f *= tex(v);
      fac[i] = f;
    }
    return count;
  }

  masking(value) {
    const how = this.values.pressureMasking;
    if (how === 'CUTOFF') return value >= 1 - this.pressure ? 1 : 0;
    if (how === 'RAMP') { const x = (value - (1 - this.pressure)) / Math.max(1e-6, this.pressure); return Math.max(0, Math.min(1, x)) * 1; }
    return value;
  }

  /** Where in its texture a vertex lies: the mapping of the brush. */
  textureSpace(key) {
    const { values, view, radius } = this;
    const mask = key === 'mask';
    const mapping = mask ? values.maskMapping : values.textureMapping;
    const scale = mask ? values.maskScale : values.textureScale;
    const offset = mask ? values.maskOffset : values.textureOffset;
    let angle = (mask ? values.maskAngle : values.textureAngle) * DEG;
    if (!mask && values.textureRake) angle += this.angle;
    if (!mask && values.textureRandom) { this.spin ??= {}; if (this.spin.dab !== this.begunCount) this.spin = { dab: this.begunCount, by: this.random() * values.textureRandomAngle * DEG }; angle += this.spin.by; }
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const px = Math.max(1e-6, radius / view.pixel(this.center));
    const jump = mapping === 'RANDOM' ? (this.jumps?.dab === this.begunCount ? this.jumps : (this.jumps = { dab: this.begunCount, at: [this.random() * 100, this.random() * 100] })).at : [0, 0];
    // Symmetric copies show the texture as the first one does.
    const inverse = (p) => { const q = sub(p, this.pass.t); const { m } = this.pass; return [m[0][0] * q[0] + m[1][0] * q[1] + m[2][0] * q[2], m[0][1] * q[0] + m[1][1] * q[1] + m[2][1] * q[2], m[0][2] * q[0] + m[1][2] * q[1] + m[2][2] * q[2]]; };
    let area = null;
    if (mapping === 'AREA_PLANE') {
      const normal = this.areaNormalNow ?? this.begun.normal;
      const here = view.onPlane(this.mouse[0], this.mouse[1], this.center);
      const side = sub(view.onPlane(this.mouse[0] + 10, this.mouse[1], this.center), here);
      const y = unit(cross(normal, side));
      area = { x: cross(y, normal), y };
    }
    const stencil = mask ? [values.maskStencilPosition, values.maskStencilSize] : [values.stencilPosition, values.stencilSize];
    return (p) => {
      let x;
      let y;
      let z = 0;
      let inside = true;
      const q = this.passIndex ? inverse(p) : p;
      if (mapping === '3D') [x, y, z] = q;
      else if (mapping === 'AREA_PLANE') { const d = sub(q, this.center); x = dot(d, area.x) / radius; y = dot(d, area.y) / radius; } else {
        const [sx, sy] = view.project(q);
        if (mapping === 'TILED') { x = sx / px; y = (view.height - sy) / px; } else if (mapping === 'STENCIL') {
          x = (sx - stencil[0][0]) / Math.max(1, stencil[1][0]);
          y = (view.height - sy - stencil[0][1]) / Math.max(1, stencil[1][1]);
        } else { x = (sx - this.mouse[0]) / px; y = (this.mouse[1] - sy) / px; }
      }
      if (angle && mapping !== '3D') [x, y] = [x * c + y * s, y * c - x * s];
      if (mapping === 'STENCIL') inside = Math.abs(x) <= 1 && Math.abs(y) <= 1;
      return inside ? [(x + jump[0]) * scale[0] + offset[0], (y + jump[1]) * scale[1] + offset[1], z * scale[2] + offset[2]] : null;
    };
  }

  textureAt(was) {
    const space = this.textureSpace('main');
    const pos = was ? this.orig : this.live.pos;
    const { main } = this.textures;
    const bias = this.values.textureBias;
    return (v) => { const at = space([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]); return at ? main(at[0], at[1], at[2]).intensity + bias : 0; };
  }

  maskTextureAt(was) {
    const space = this.textureSpace('mask');
    const pos = was ? this.orig : this.live.pos;
    return (v) => { const at = space([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]); return at ? this.textures.mask(at[0], at[1], at[2]).intensity : 0; };
  }

  // ─────────────── moving

  /** Puts a vertex somewhere, unless an axis is locked. */
  put(v, x, y, z) {
    const { live, mode } = this;
    const { pos } = live;
    const o = v * 3;
    if (mode.lockX) x = pos[o];
    if (mode.lockY) y = pos[o + 1];
    if (mode.lockZ) z = pos[o + 2];
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
    const { orig } = this;
    if (o + 2 < orig.length) { const dx = x - orig[o], dy = y - orig[o + 1], dz = z - orig[o + 2]; const d = dx * dx + dy * dy + dz * dz; if (d > this.grown * this.grown) this.grown = Math.sqrt(d); }
    this.moved.add(v);
  }

  shift(v, x, y, z) { const { pos } = this.live; this.put(v, pos[v * 3] + x, pos[v * 3 + 1] + y, pos[v * 3 + 2] + z); }

  /** Puts everything this stroke has moved back where it was. */
  restore() {
    const { live } = this;
    if (!this.all) return;
    const all = this.all.items();
    const { orig } = this;
    const { pos } = live;
    for (let i = 0; i < all.length; i++) { const o = all[i] * 3; pos[o] = orig[o]; pos[o + 1] = orig[o + 1]; pos[o + 2] = orig[o + 2]; }
    this.back = this.all;
    if (this.changed.mask && live.mask) for (const v of this.maskedAll ?? []) { live.mask[v] = this.origMask?.[v] ?? 0; this.redraw(v); }
    if (this.changed.color) for (const v of this.coloredAll ?? []) { live.colors[v] = this.origColors[v]; this.redraw(v); }
    if (this.changed.sets && this.origSets) for (let t = 0; t < this.origSets.length; t++) if (live.sets[t] !== this.origSets[t]) { live.sets[t] = this.origSets[t]; live.dirty.add(t); }
    this.grown = 0;
    if (this.layer) this.layer.fill(0);
  }

  /** Takes the whole stroke back. False when the mesh has other triangles now: then it has to be taken up anew. */
  cancel() {
    const { live } = this;
    if (this.remadeMesh) return false;
    const moved = [];
    for (let v = 0; v < live.vertCount; v++) if (live.pos[v * 3] !== this.orig[v * 3] || live.pos[v * 3 + 1] !== this.orig[v * 3 + 1] || live.pos[v * 3 + 2] !== this.orig[v * 3 + 2]) { for (let k = 0; k < 3; k++) live.pos[v * 3 + k] = this.orig[v * 3 + k]; moved.push(v); }
    for (const v of moved) { live.refreshNormal(v); this.redraw(v); }
    live.settle?.(moved);
    if (this.changed.mask) { live.mask = this.origMask; for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) live.dirty.add(t); }
    if (this.changed.color && live.colors && this.origColors) for (let v = 0; v < live.vertCount; v++) if (live.colors[v] !== this.origColors[v]) { live.colors[v] = this.origColors[v]; this.redraw(v); }
    this.restore();
    return true;
  }

  redraw(v) { const { live } = this; for (let c = live.head[v]; c >= 0; c = live.next[c]) live.dirty.add((c / 3) | 0); }

  flush() {
    const { live } = this;
    if (this.back) { this.moved.addAll(this.back); this.back = null; }
    if (!this.moved.size) return;
    this.changed.shape = true;
    if (this.restores) { this.all ??= new IndexSet(live.vertCount); this.all.addAll(this.moved); }
    live.settle(this.moved);
    this.moved.clear();
  }

  /** Between symmetric passes and smoothing steps normals are brought up to date only where a brush reads them. */
  refreshMoved() { const { live } = this; for (const v of this.moved) live.refreshNormal(v); }

  // ─────────────── the surface under the brush

  /** The normal of the area round a point: that of the vertices that face the viewer, the nearer the more. */
  areaNormal(center, radius, was) { return this.area(center, radius, was).normal; }

  area(center, radius, was) {
    const { live } = this;
    const pos = was ? this.orig : live.pos;
    const normals = was ? this.origNormals : live.normals;
    const toward = this.towardPass();
    const count = this.gather(center, radius, { was });
    const sums = [[0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0]];
    const { idx, dist } = this;
    for (let i = 0; i < count; i++) {
      const o = idx[i] * 3;
      const p = 1 - dist[i] / radius;
      const w = Math.max(0, Math.min(1, 3 * p * p - 2 * p * p * p));
      const [nx, ny, nz] = [normals[o], normals[o + 1], normals[o + 2]];
      const s = sums[nx * toward[0] + ny * toward[1] + nz * toward[2] > 0 ? 0 : 1];
      s[0] += nx * w; s[1] += ny * w; s[2] += nz * w;
      // The middle of the area leans toward the middle of the brush.
      const k = 1 - w;
      s[3] += center[0] + (pos[o] - center[0]) * k; s[4] += center[1] + (pos[o + 1] - center[1]) * k; s[5] += center[2] + (pos[o + 2] - center[2]) * k;
      s[6]++;
    }
    const side = sums[0][6] ? sums[0] : sums[1];
    const n = [side[0], side[1], side[2]];
    const normal = len(n) > 1e-12 ? unit(n) : len([sums[1][0], sums[1][1], sums[1][2]]) > 1e-12 ? unit([sums[1][0], sums[1][1], sums[1][2]]) : unit(toward);
    return { normal, center: side[6] ? [side[3] / side[6], side[4] / side[6], side[5] / side[6]] : center };
  }

  planeNormal(was) {
    const { values } = this;
    const own = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1], VIEW: this.view.toward }[values.sculptPlane];
    return own ?? this.areaNormal(this.center, this.radius * values.normalRadius, was);
  }

  /** What every symmetric copy of a dab shares: the normal, worked out where the brush really is and turned for the copies. */
  prepare(first) {
    const { values, type } = this;
    this.pass = { m: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
    this.passIndex = 0;
    const plain = ['SMOOTH', 'MASK', 'PAINT', 'SMEAR', 'DRAW_FACE_SETS', 'SIMPLIFY', 'TOPOLOGY', 'DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR'].includes(type);
    if (plain && values.textureMapping !== 'AREA_PLANE') { if (type === 'PAINT' || type === 'MASK' || type === 'SMEAR') this.areaNormalNow = this.begun.normal; return; }
    const holds = HOLDS.has(type);
    const keeps = type === 'SNAKE_HOOK' ? (this.sign < 0) !== (values.normalWeight > 0) : holds;
    if (first || !(values.originalNormal || keeps)) this.areaNormalNow = this.planeNormal(!this.accumulates && !this.remadeMesh);
    if (values.falloffShape === 'PROJECTED' && type !== 'SNAKE_HOOK') { const { toward } = this.view; this.areaNormalNow = unit(sub(this.areaNormalNow, mul(toward, dot(this.areaNormalNow, toward)))); }
    if (this.tilt && values.tiltStrength) {
      const t = this.tilt;
      const [a, b] = [this.view.onPlane(0, 0, this.center), this.view.onPlane(100, 0, this.center)];
      const right = unit(sub(b, a));
      const up = unit(sub(this.view.onPlane(0, 0, this.center), this.view.onPlane(0, 100, this.center)));
      this.areaNormalNow = unit(add(this.areaNormalNow, add(mul(right, t[0] * values.tiltStrength), mul(up, -t[1] * values.tiltStrength))));
    }
  }

  get normal() { return turn(this.pass, this.areaNormalNow); }

  get dragNow() { return turn(this.pass, this.drag); }
  /** The way the brush itself went over the surface since the dab before. */
  get slideNow() { return turn(this.pass, this.slide); }

  /** How strong the brush is: its setting squared, with pressure, spacing and overlapping copies in. */
  force() {
    const { values, type, sign, feather } = this;
    const root = values.strength;
    const alpha = root * root;
    const p = values.pressureStrength ? this.pressure : 1;
    const o = this.overlap;
    const half = (1 + o) / 2;
    switch (type) {
      case 'CLAY': return 0.25 * alpha * sign * p ** 4 * half * feather;
      case 'CLAY_STRIPS': return 0.3 * alpha * sign * p ** 1.5 * half * feather;
      case 'CLAY_THUMB': return 1.3 * alpha * sign * o * feather;
      case 'MASK': return alpha * sign * p * half * feather;
      case 'INFLATE': return (sign > 0 ? 0.25 : 0.125) * alpha * sign * p * o * feather;
      case 'MULTIPLANE_SCRAPE': return alpha * sign * p * half * feather;
      case 'PLANE': return sign > 0 ? alpha * p * half * feather : -0.5 * alpha * p * o * feather;
      case 'SMOOTH': return alpha * sign * p * feather;
      case 'PINCH': return (sign > 0 ? 1 : 0.25) * alpha * sign * p * o * feather;
      case 'NUDGE': return alpha * p * half * feather;
      case 'THUMB': case 'ROTATE': return alpha * p * feather;
      case 'POSE': return feather;
      case 'GRAB': case 'SNAKE_HOOK': case 'BOUNDARY': return root * feather;
      case 'ELASTIC_DEFORM': return root * feather;
      case 'CLOTH': return values.clothType === 'GRAB' ? root * feather : alpha * sign * p * o * feather;
      case 'DISPLACEMENT_ERASER': return alpha * p * o * feather;
      case 'SIMPLIFY': return 1;
      case 'PAINT': return root * p * o * feather;
      case 'DISPLACEMENT_SMEAR': case 'SMEAR': case 'TOPOLOGY': return alpha * p * o * feather;
      default: return alpha * sign * p * o * feather;
    }
  }

  // ─────────────── the brushes

  act(first) {
    const { type } = this;
    this.strength = this.force();
    if (first && NEEDS_DRAG.has(type)) { if (type === 'PLANE') this.planeNow(); return 0; }
    return this[`do_${type}`]?.(first) ?? 0;
  }

  /** The usual way: the vertices under the brush with their strength, handed to `fn(v, f)`. */
  each(options, fn) {
    const was = Boolean(options.was);
    this.gather(options.at ?? this.at, options.radius ?? this.radius, { was, projected: options.projected });
    this.weigh({ ...options, radius: options.radius ?? this.radius });
    const { idx, fac, count } = this;
    let n = 0;
    for (let i = 0; i < count; i++) if (fac[i]) { fn(idx[i], fac[i], i); n++; }
    return n;
  }

  get was() { return !this.accumulates && !this.remadeMesh; }

  /** How far a drawing brush goes: along its normal, or with a texture's own colours as the direction. */
  offset() { const d = mul(this.normal, this.radius * this.strength); return d; }

  do_DRAW() {
    const { values } = this;
    if (values.textureColor && this.textures.main) {
      // The texture's red, green and blue are how far to go along the screen's right, up and the normal.
      const space = this.textureSpace('main');
      const normal = this.normal;
      const side = turn(this.pass, unit(sub(this.view.onPlane(this.mouse[0] + 10, this.mouse[1], this.center), this.view.onPlane(this.mouse[0], this.mouse[1], this.center))));
      const up = unit(cross(normal, side));
      const right = cross(up, normal);
      const { pos } = this.live;
      const k = this.radius * this.strength;
      return this.each({ texture: false }, (v, f) => {
        const at = space([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
        if (!at) return;
        const { r, g, b } = this.textures.main(at[0], at[1], at[2]);
        const d = add(add(mul(right, r), mul(up, g)), mul(normal, b));
        this.shift(v, d[0] * f * k, d[1] * f * k, d[2] * f * k);
      });
    }
    const d = this.offset();
    return this.each({}, (v, f) => this.shift(v, d[0] * f, d[1] * f, d[2] * f));
  }

  do_DRAW_SHARP() { const d = this.offset(); return this.each({ was: !this.remadeMesh }, (v, f) => this.shift(v, d[0] * f, d[1] * f, d[2] * f)); }

  do_INFLATE() {
    const k = this.radius * this.strength;
    const { normals } = this.live;
    return this.each({}, (v, f) => this.shift(v, normals[v * 3] * f * k, normals[v * 3 + 1] * f * k, normals[v * 3 + 2] * f * k));
  }

  /** Draws along the normal and pulls together (crease) or apart (blob) across it. */
  crease(way) {
    const d = this.offset();
    const { normal, at, values } = this;
    const { pos } = this.live;
    const pinch = (values.pinchFactor * values.pinchFactor * Math.abs(this.strength) * way) / Math.max(1e-9, values.strength * values.strength); // as strong whatever the brush's own strength
    return this.each({}, (v, f) => {
      const x = at[0] - pos[v * 3], y = at[1] - pos[v * 3 + 1], z = at[2] - pos[v * 3 + 2];
      const n = x * normal[0] + y * normal[1] + z * normal[2];
      const k = pinch * f;
      this.shift(v, (x - normal[0] * n) * k + d[0] * f, (y - normal[1] * n) * k + d[1] * f, (z - normal[2] * n) * k + d[2] * f);
    });
  }

  do_CREASE() { return this.crease(1); }

  do_BLOB() { return this.crease(-1); }

  do_PINCH() {
    const { normal, at, strength } = this;
    const { pos } = this.live;
    const x = unit(cross(normal, this.dragNow));
    if (!len(x)) return 0;
    return this.each({}, (v, f) => {
      const d = [at[0] - pos[v * 3], at[1] - pos[v * 3 + 1], at[2] - pos[v * 3 + 2]];
      const [a, b] = [dot(d, x), dot(d, normal)];
      const k = f * strength;
      this.shift(v, (x[0] * a + normal[0] * b) * k, (x[1] * a + normal[1] * b) * k, (x[2] * a + normal[2] * b) * k);
    });
  }

  /** Builds up to a plane a little above the surface. */
  do_CLAY() {
    const { values, normal, strength } = this;
    const { pos } = this.live;
    const at = add(this.at, mul(normal, this.radius * Math.abs(0.4 + values.planeOffset) * (strength < 0 ? -1 : 1)));
    const k = Math.abs(strength);
    return this.each({}, (v, f) => {
      const d = (at[0] - pos[v * 3]) * normal[0] + (at[1] - pos[v * 3 + 1]) * normal[1] + (at[2] - pos[v * 3 + 2]) * normal[2];
      this.shift(v, normal[0] * d * f * k, normal[1] * d * f * k, normal[2] * d * f * k);
    });
  }

  /** The brush's own square: x across the stroke, y along it, z up, −1 … 1 inside. */
  square(center, normal, scale = [1, 1, 1], along = this.dragNow) {
    const x = unit(cross(normal, along));
    if (!len(x)) return null;
    const y = unit(cross(normal, x));
    const r = this.radius;
    return (px, py, pz) => { const d = [px - center[0], py - center[1], pz - center[2]]; return [dot(d, x) / (r * scale[0]), dot(d, y) / (r * scale[1]), dot(d, normal) / (r * scale[2])]; };
  }

  get screenRight() { const [x, y] = this.mouse; return sub(this.view.onPlane(x + 10, y, this.center), this.view.onPlane(x, y, this.center)); }

  /** The distance to the middle of a square with round corners, 1 at its edge; above 1 outside. */
  tipDistance(x, y, roundness, hardness) {
    x = Math.abs(x); y = Math.abs(y);
    if (x > 1 || y > 1) return 2;
    const side = 1 - roundness;
    const past = Math.min(1, Math.max(0, hardness));
    if (Math.min(x, y) > side) { const d = Math.hypot(x - side, y - side) / Math.max(1e-9, roundness); return d > 1 ? 2 : d < past ? 0 : (d - past) / (1 - past || 1); }
    if (Math.max(x, y) > side && roundness > 0) { const d = (Math.max(x, y) - side) / roundness; return d < past ? 0 : (d - past) / (1 - past || 1); }
    return 0;
  }

  do_CLAY_STRIPS() {
    const { values, strength } = this;
    const { pos } = this.live;
    const flip = strength < 0;
    const area = this.area(this.at, this.radius * values.normalRadius, this.was);
    const normal = this.normal;
    const up = this.radius * (0.18 + values.planeOffset) * (flip ? -1 : 1);
    const at = add(area.center, mul(normal, up));
    const box = this.square(area.center, normal, [values.tipScaleX, 1, 1.25]);
    if (!box) return 0;
    const k = Math.abs(strength);
    const hard = this.hardnessNow();
    this.gather(area.center, this.radius * Math.hypot(1, 1, 1.25));
    this.weigh({ falloff: false });
    const { idx, fac, count } = this;
    let n = 0;
    for (let i = 0; i < count; i++) {
      if (!fac[i]) continue;
      const v = idx[i];
      const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      const q = box(p[0], p[1], p[2]);
      if (Math.abs(q[2]) > 1) continue;
      const r = this.tipDistance(q[0], q[1], values.tipRoundness, hard);
      if (r > 1) continue;
      const h = dot(sub(p, at), normal);
      if (flip ? h <= 0 : h >= 0) continue;
      const f = fac[i] * this.curve(r) * Math.max(0, 1 - Math.abs(h) / this.radius) * k; // the further from the plane, the less
      this.shift(v, -normal[0] * h * f, -normal[1] * h * f, -normal[2] * h * f);
      n++;
    }
    return n;
  }

  /** Drags the clay along under a plane that tips forward as the stroke goes on. */
  do_CLAY_THUMB() {
    const { at, normal, strength } = this;
    const { pos } = this.live;
    const x = unit(cross(normal, this.dragNow));
    if (!len(x)) return 0;
    const y = unit(cross(normal, x));
    if (!this.passIndex) {
      this.front = Math.min(60, (this.front ?? 0) + 0.8);
      // The pen's pressure counts as the mean of the last ten dabs, so it builds up.
      (this.pressures ??= []).push(this.pressure);
      if (this.pressures.length > 10) this.pressures.shift();
    }
    const tilt = this.front * DEG;
    const tipped = add(mul(normal, Math.cos(tilt)), mul(y, Math.sin(tilt)));
    const force = (strength * this.pressures.reduce((sum, p) => sum + p, 0)) / 10;
    return this.each({}, (v, f) => {
      const d = dot(sub(at, [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]), tipped) * f * force;
      this.shift(v, tipped[0] * d, tipped[1] * d, tipped[2] * d);
    });
  }

  /** The plane this dab flattens to. A steadied one stays near the one before. */
  planeNow() {
    const { values, radius } = this;
    const areaRadius = radius * values.areaRadius * (values.pressureAreaRadius ? this.pressure : 1);
    let normal = this.areaNormalNow;
    let { center: middle } = this.area(this.center, areaRadius, this.was || (values.originalPlane && !this.remadeMesh));
    const last = this.plane;
    if (last && values.stabilizeNormal) normal = unit(lerp(normal, last.normal, values.stabilizeNormal));
    if (last && values.stabilizePlane) middle = lerp(middle, last.middle, values.stabilizePlane);
    const below = this.sign < 0 && values.planeInversion !== 'SWAP_DEPTH_AND_HEIGHT';
    const on = add(middle, mul(normal, radius * values.planeOffset * (below ? -1 : 1)));
    this.plane = { normal, middle, at: add(this.center, mul(normal, dot(sub(on, this.center), normal))) };
  }

  /** Flattens toward the plane of the area: what lies above by its height setting, what lies below by its depth. */
  do_PLANE() {
    const { values, radius } = this;
    const { pos } = this.live;
    let { strength } = this;
    const swap = values.planeInversion === 'SWAP_DEPTH_AND_HEIGHT' && strength < 0;
    if (swap) strength = values.strength ** 2 * (values.pressureStrength ? this.pressure : 1) * ((1 + this.overlap) / 2) * this.feather;
    const [height, depth] = swap ? [values.planeDepth, values.planeHeight] : [values.planeHeight, values.planeDepth];
    if (!this.passIndex) this.planeNow();
    const normal = turn(this.pass, this.plane.normal);
    const at = place(this.pass, this.plane.at);
    const limit = values.planeTrimOn ? (radius * values.planeTrim) ** 2 : Infinity;
    // What lies above is reached as far as the height says, what lies below as far as the depth, the brush being half a ball to each side.
    const reach = (h) => (h > 0 ? height : depth);
    this.gather(this.at, radius * 1.5);
    this.weigh({ falloff: false });
    const { idx, fac, count } = this;
    let n = 0;
    for (let i = 0; i < count; i++) {
      if (!fac[i]) continue;
      const v = idx[i];
      const p = sub([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], at);
      const h = dot(p, normal);
      if (h * h > limit || reach(h) <= 0) continue;
      const flat2 = Math.max(0, dot(p, p) - h * h);
      const f = fac[i] * this.falloffAt(Math.sqrt(flat2 + (h / reach(h)) ** 2));
      if (!f) continue;
      const k = -h * f * strength * reach(h); // a shallow side is also a weak one
      this.shift(v, normal[0] * k, normal[1] * k, normal[2] * k);
      n++;
    }
    return n;
  }

  do_MULTIPLANE_SCRAPE() {
    const { values, radius } = this;
    const { pos } = this.live;
    const normal = this.normal;
    const x = unit(cross(normal, this.dragNow));
    if (!len(x)) return 0;
    const y = unit(cross(normal, x));
    const flip = this.strength < 0;
    const { at } = this;
    let angle = values.scrapeAngle;
    if (values.scrapeDynamic) {
      // The angle the surface has here, taken from the normals on either side of the stroke.
      const sides = [[0, 0, 0], [0, 0, 0]];
      this.gather(this.at, radius * values.normalRadius, { was: this.was });
      for (let i = 0; i < this.count; i++) { const o = this.idx[i] * 3; const s = sides[dot(sub([pos[o], pos[o + 1], pos[o + 2]], this.at), x) > 0 ? 0 : 1]; for (let k = 0; k < 3; k++) s[k] += this.live.normals[o + k]; }
      const [a, b] = sides.map(unit);
      const seen = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / DEG * (dot(cross(a, b), y) > 0 ? 1 : -1);
      const last = this.scrape ?? seen;
      if (!this.passIndex) this.scrape = last + (seen - last) * 0.2;
      angle = this.scrape;
      if (flip) angle = -angle;
      this.strength = Math.abs(this.strength);
    } else if (flip) angle = -angle;
    const half = (angle / 2) * DEG;
    // Two planes that meet along the stroke, one for each side.
    const planes = [1, -1].map((side) => add(mul(normal, Math.cos(half)), mul(x, side * Math.sin(half))));
    this.planes = { at, normals: planes, along: y };
    const k = Math.abs(this.strength);
    // The brush is half as long along the stroke as across it.
    return this.each({ falloff: false }, (v, f) => {
      const p = sub([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], at);
      const along = dot(p, y);
      f *= this.falloffAt(Math.sqrt(dot(p, p) + 3 * along * along));
      if (!f) return;
      const n = planes[dot(p, x) > 0 ? 0 : 1];
      const h = dot(p, n);
      if (angle >= 0 ? h <= 0 : h >= 0) return;
      const d = -h * f * k;
      this.shift(v, n[0] * d, n[1] * d, n[2] * d);
    });
  }

  /** Raises the surface by one height and no more, however often the stroke crosses itself. */
  do_LAYER() {
    const { live, values, strength } = this;
    const base = values.persistent && live.persistent?.pos.length === live.pos.length ? live.persistent : null;
    const from = base ? base.pos : this.orig;
    const normals = base ? base.normals : this.origNormals;
    const amount = base ? base.layer : (this.layer ??= new Float64Array(live.vertCount));
    const { pos } = live;
    const k = Math.abs(strength);
    const way = strength < 0 ? -1 : 1;
    return this.each({ was: !this.remadeMesh }, (v, f) => {
      const fade = f * k;
      let a = amount[v] + fade * way * (1.05 - Math.abs(amount[v]));
      a = Math.max(-1, Math.min(1, a));
      amount[v] = a;
      const h = a * values.height;
      const o = v * 3;
      const t = [from[o] + normals[o] * h, from[o + 1] + normals[o + 1] * h, from[o + 2] + normals[o + 2] * h];
      this.shift(v, (t[0] - pos[o]) * f, (t[1] - pos[o + 1]) * f, (t[2] - pos[o + 2]) * f);
    });
  }

  // Smoothing

  /** The mean of a vertex's neighbours; a border is smoothed only along itself. */
  mean(v, pos = this.live.pos) {
    const { live } = this;
    if (live.remade) {
      const ring = live.ring(v, true);
      if (!ring.length) return null;
      const out = [0, 0, 0];
      for (const w of ring) for (let k = 0; k < 3; k++) out[k] += pos[w * 3 + k];
      return mul(out, 1 / ring.length);
    }
    const { start, list, border } = live.links();
    const edge = border[v];
    let x = 0, y = 0, z = 0, n = 0;
    for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; if (edge && !border[w]) continue; x += pos[w * 3]; y += pos[w * 3 + 1]; z += pos[w * 3 + 2]; n++; }
    if (edge && start[v + 1] - start[v] <= 2) return null; // a corner stays
    return n ? [x / n, y / n, z / n] : null;
  }

  smoothPass(strength, was = false) {
    const steps = Math.min(4, Math.floor(strength * 4));
    const last = 4 * (strength - steps / 4);
    this.gather(this.at, this.radius, { was });
    this.weigh({ was, texture: false });
    const { idx, fac, count } = this;
    const next = new Float64Array(count * 3);
    for (let s = 0; s <= steps; s++) {
      const k = s === steps ? last : 1;
      if (k <= 0) continue;
      const { pos } = this.live;
      for (let i = 0; i < count; i++) { const m = fac[i] ? this.mean(idx[i]) : null; for (let a = 0; a < 3; a++) next[i * 3 + a] = m ? (m[a] - pos[idx[i] * 3 + a]) * fac[i] * k : 0; }
      for (let i = 0; i < count; i++) if (fac[i]) this.shift(idx[i], next[i * 3], next[i * 3 + 1], next[i * 3 + 2]);
    }
    return count;
  }

  do_SMOOTH() {
    const { values, strength } = this;
    if (values.smoothType === 'SURFACE') return this.surfaceSmooth(Math.abs(strength));
    if (strength > 0) return this.smoothPass(strength);
    // Inverted it brings out what smoothing takes away, as it was when the stroke began.
    this.details ??= new Map();
    const { details } = this;
    return this.each({}, (v, f) => {
      let d = details.get(v);
      if (!d) { const m = this.mean(v, this.orig); d = m ? [m[0] - this.orig[v * 3], m[1] - this.orig[v * 3 + 1], m[2] - this.orig[v * 3 + 2]] : [0, 0, 0]; details.set(v, d); }
      const k = strength * f;
      this.shift(v, d[0] * k, d[1] * k, d[2] * k);
    });
  }

  surfaceSmooth(strength) {
    const { values } = this;
    const { pos } = this.live;
    const [alpha, beta] = [values.surfaceShape, values.surfaceCurrent];
    this.gather(this.at, this.radius);
    this.weigh({ texture: false });
    const { idx, fac, count } = this;
    const b = this.surfaceB ??= new Float64Array(pos.length);
    for (let s = 0; s < values.surfaceIterations; s++) {
      const means = [];
      for (let i = 0; i < count; i++) {
        const v = idx[i];
        const m = this.mean(v) ?? [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
        means.push(m);
        for (let k = 0; k < 3; k++) b[v * 3 + k] = m[k] - (this.orig[v * 3 + k] * alpha + pos[v * 3 + k] * (1 - alpha));
      }
      const moves = [];
      for (let i = 0; i < count; i++) {
        const v = idx[i];
        const around = this.mean(v, b) ?? [0, 0, 0];
        const t = [0, 1, 2].map((k) => means[i][k] - (b[v * 3 + k] * beta + around[k] * (1 - beta)) - pos[v * 3 + k]);
        moves.push(mul(t, Math.min(1, fac[i] * strength)));
      }
      for (let i = 0; i < count; i++) this.shift(idx[i], ...moves[i]);
    }
    return count;
  }

  /** Lines edges up with the stroke: vertices go toward those of their neighbours that lie along it or across it. */
  rakePass(strength) {
    const { live } = this;
    const { pos } = live;
    const along = unit(this.dragNow);
    if (!len(along)) return;
    const steps = Math.floor(strength * 5);
    for (let s = 0; s <= steps; s++) {
      const k = s === steps ? 5 * (strength - steps / 5) : 1;
      if (k <= 0) continue;
      this.refreshMoved();
      const moves = [];
      this.each({ texture: false }, (v, f) => {
        const n = [live.normals[v * 3], live.normals[v * 3 + 1], live.normals[v * 3 + 2]];
        const ring = live.ring(v, true);
        if (ring.length < 4) return;
        const here = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
        const sum = [0, 0, 0];
        let weight = 0;
        for (const w of ring) {
          const p = [pos[w * 3], pos[w * 3 + 1], pos[w * 3 + 2]];
          let d = sub(p, here);
          d = unit(sub(d, mul(n, dot(d, n))));
          const c = dot(d, along);
          const g = (2 * Math.abs(Math.abs(c) - 0.5)) ** 2 + 0.01;
          for (let a = 0; a < 3; a++) sum[a] += p[a] * g;
          weight += g;
        }
        const t = sub(mul(sum, 1 / weight), here);
        const h = dot(t, n);
        moves.push([v, (t[0] - n[0] * h) * f * k, (t[1] - n[1] * h) * f * k, (t[2] - n[2] * h) * f * k]);
      });
      for (const m of moves) this.shift(...m);
    }
  }

  gravityPass() {
    const down = turn(this.pass, this.gravityDirection ?? [0, 0, -1]);
    const k = this.mode.gravity * this.radius * this.radius * 0.5 * (this.values.pressureStrength ? this.pressure : 1) * this.overlap * this.feather;
    this.each({ texture: false }, (v, f) => this.shift(v, down[0] * k * f, down[1] * k * f, down[2] * k * f));
  }

  // Dragging

  do_GRAB() {
    const { values } = this;
    const { orig } = this;
    const drag = this.alongNormal(this.dragNow);
    const from = values.grabActive ? [0, 1, 2].map((k) => orig[this.begun.vertex * 3 + k]) : null;
    if (from) this.at = place(this.pass, from);
    // Only what faces the way the drag goes, when the silhouette alone is wanted.
    const side = values.grabSilhouette ? Math.sign(dot(turn(this.pass, this.begun.normal), drag)) || 1 : 0;
    const away = side ? unit(drag) : null;
    const { origNormals, strength } = this;
    return this.each({ was: true }, (v, f) => {
      if (away) { const d = side * (origNormals[v * 3] * away[0] + origNormals[v * 3 + 1] * away[1] + origNormals[v * 3 + 2] * away[2]); f *= Math.max(0, d); }
      const k = f * strength;
      if (k) this.shift(v, drag[0] * k, drag[1] * k, drag[2] * k);
    });
  }

  /**
   * A drag turned toward the surface's normal by the brush's normal weight, all the way with Ctrl. It is made longer the more the normal
   * points at the viewer, so that the surface keeps up with the pointer.
   */
  alongNormal(drag) {
    let weight = this.values.normalWeight;
    if (this.sign < 0) weight = weight === 0 ? 1 : 0;
    if (!weight) return drag;
    const { normal } = this;
    const toward = this.towardPass();
    const c = dot(normal, toward);
    const seen = Math.abs(1 - c * c);
    const reach = dot(normal, drag) * weight * (seen > 1.2e-7 ? 1 / seen : 1);
    return add(mul(drag, 1 - weight), mul(normal, reach));
  }

  do_THUMB() {
    const normal = this.normal;
    const d = mul(cross(cross(normal, this.dragNow), normal), this.strength);
    return this.each({ was: true }, (v, f) => this.shift(v, d[0] * f, d[1] * f, d[2] * f));
  }

  do_NUDGE() {
    const normal = this.normal;
    const d = mul(cross(cross(normal, this.dragNow), normal), this.strength);
    return this.each({}, (v, f) => this.shift(v, d[0] * f, d[1] * f, d[2] * f));
  }

  do_ROTATE() {
    const angle = (this.turned ?? 0) * Math.sign(dot(this.areaNormalNow, this.view.toward) || 1);
    const axis = this.normal;
    const flip = this.pass.m[0][0] * (this.pass.m[1][1] * this.pass.m[2][2] - this.pass.m[1][2] * this.pass.m[2][1]) - this.pass.m[0][1] * (this.pass.m[1][0] * this.pass.m[2][2] - this.pass.m[1][2] * this.pass.m[2][0]) + this.pass.m[0][2] * (this.pass.m[1][0] * this.pass.m[2][1] - this.pass.m[1][1] * this.pass.m[2][0]) < 0 ? -1 : 1;
    const { at, orig, strength } = this;
    return this.each({ was: true }, (v, f) => {
      const p = sub([orig[v * 3], orig[v * 3 + 1], orig[v * 3 + 2]], at);
      const a = angle * f * strength * flip;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const n = cross(axis, p);
      const k = dot(axis, p) * (1 - c);
      this.shift(v, p[0] * c + n[0] * s + axis[0] * k - p[0], p[1] * c + n[1] * s + axis[1] * k - p[1], p[2] * c + n[2] * s + axis[2] * k - p[2]);
    });
  }

  do_SNAKE_HOOK() {
    const { values, strength } = this;
    const { pos } = this.live;
    const drag = this.alongNormal(this.dragNow);
    const { radius } = this;
    // It takes hold where the pointer was and brings that along.
    const at = sub(this.at, this.dragNow);
    this.at = at;
    if (values.snakeType === 'ELASTIC') {
      pullAll(this, pos, { at, way: drag, radius, preservation: 0.4, scale: [1, 2, 4], strength });
      return 1;
    }
    // Below a half the hook thins out as it is drawn, above it fills.
    const pinch = 2 * (0.5 - values.pinchFactor) * (len(drag) / radius);
    const spin = values.rakeFactor ? this.snakeTurn(values.rakeFactor) : null;
    const way = unit(drag);
    return this.each({}, (v, f) => {
      const k = f * strength;
      let d = mul(drag, k);
      if (pinch || spin) {
        const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
        if (pinch) {
          let off = add(sub(p, at), drag);
          off = sub(off, mul(way, dot(off, way)));
          const fade = pinch * k * (pinch > 0 ? Math.min(1, dot(off, off) / (radius * radius)) : 1);
          d = sub(d, mul(off, fade));
        }
        if (spin) { const q = sub(p, at); d = add(d, mul(sub(spin(q), q), k)); }
      }
      this.shift(v, d[0], d[1], d[2]);
    });
  }

  /** The hook turns with the path it is drawn along: a point follows the pointer at a quarter of the brush, and the line to it gives the turn. */
  snakeTurn(factor) {
    if (!this.passIndex) {
      this.rakeTurn = null;
      const now = this.held;
      const follow = (this.follow ??= sub(now, this.drag));
      const lag = this.radius * 0.25;
      const far = len(sub(follow, now));
      const a = unit(sub(follow, now));
      const b = unit(sub(sub(follow, this.drag), now));
      if (len(this.drag) && len(a) && len(b) && len(sub(a, b)) > 1e-5) {
        const axis = cross(a, b);
        const angle = Math.atan2(len(axis), dot(a, b)) * factor * Math.min(1, far / lag);
        this.rakeTurn = { axis: unit(axis), angle };
      }
      if (far > lag) this.follow = lerp(follow, now, Math.min(1, far - lag));
    }
    if (!this.rakeTurn) return null;
    const u = turn(this.pass, this.rakeTurn.axis);
    const angle = this.rakeTurn.angle * this.handedness;
    const [c, n] = [Math.cos(angle), Math.sin(angle)];
    return (p) => add(add(mul(p, c), mul(cross(u, p), n)), mul(u, dot(u, p) * (1 - c)));
  }

  /** Every vertex with its freedom from the mask: for brushes whose reach has no end. */
  everyVertex(fn) {
    const { live, auto } = this;
    for (let v = 0; v < live.vertCount; v++) {
      if (live.vertGone[v] || live.hideV[v]) continue;
      let f = live.mask ? 1 - (live.mask[v] ?? 0) : 1;
      if (f && auto) f *= auto.factor(v);
      if (f) fn(v, f);
    }
  }

  do_ELASTIC_DEFORM() {
    const { values, orig, at, radius, strength } = this;
    const kind = values.elasticType;
    const drag = this.dragNow;
    if (kind.startsWith('GRAB')) {
      const way = this.alongNormal(drag);
      pullAll(this, orig, { at, way, radius, preservation: values.volumePreservation, scale: { GRAB_BISCALE: [1, 2], GRAB_TRISCALE: [1, 2, 4] }[kind] ?? [1], strength });
      return 1;
    }
    // Scaling and twisting by how far the pointer went from where it took hold: to the right one way, to the left the other.
    const mirrored = kind === 'TWIST' ? this.handedness : 1;
    const amount = len(drag) * strength * (this.mouse[0] > this.begun.x ? 1 : -1) * mirrored;
    turnAll(this, orig, { at, axis: this.normal, radius, preservation: values.volumePreservation, scaling: kind === 'SCALE', amount });
    return 1;
  }

  /** −1 in copies that are mirror images. */
  get handedness() { const { m } = this.pass; return dot(m[0], cross(m[1], m[2])) < 0 ? -1 : 1; }

  /** Slides vertices over the surface without changing it: along their own edges, the more an edge lies the way of the drag. */
  do_TOPOLOGY() {
    const { values, live, at, strength } = this;
    const { pos } = live;
    const drag = unit(this.dragNow);
    const { start, list, border } = live.remade ? { start: null } : live.links();
    const moves = [];
    this.each({ texture: false, was: !this.remadeMesh }, (v, f) => {
      const here = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      let way = drag;
      if (values.slideType === 'PINCH') way = unit(sub(at, here)); else if (values.slideType === 'EXPAND') way = unit(sub(here, at));
      const ring = start ? null : live.ring(v, true);
      if (border?.[v]) return;
      let [x, y, z] = [0, 0, 0];
      for (let i = ring ? 0 : start[v], end = ring ? ring.length : start[v + 1]; i < end; i++) {
        const w = (ring ? ring[i] : list[i]) * 3;
        const [a, b, c] = [pos[w] - here[0], pos[w + 1] - here[1], pos[w + 2] - here[2]];
        const l = Math.hypot(a, b, c);
        if (!l) continue;
        const k = (2 * (a * way[0] + b * way[1] + c * way[2])) / l;
        if (k <= 0) continue;
        x += a * k; y += b * k; z += c * k;
      }
      const k = f * Math.abs(strength);
      moves.push(v, x * k, y * k, z * k);
    });
    for (let i = 0; i < moves.length; i += 4) this.shift(moves[i], moves[i + 1], moves[i + 2], moves[i + 3]);
    return this.count;
  }

  do_POSE(first) {
    this.pose ??= [];
    const tool = (this.pose[this.passIndex] ??= new PoseTool(this, this.values));
    if (first) return 0;
    return tool.move(this);
  }

  do_BOUNDARY(first) {
    this.bounds ??= [];
    const tool = (this.bounds[this.passIndex] ??= new BoundaryTool(this, this.values));
    if (first && this.values.boundaryType !== 'SMOOTH') return 0;
    return tool.move(this);
  }

  /** Draws vertices to their places (v → [x, y, z]) through cloth, so that what is not held gives way and folds. */
  simulateTo(goals) {
    const { live, values } = this;
    if (!this.sheet) {
      this.sheet = new ClothSheet(live, { mass: values.clothMass, damping: values.clothDamping, soft: values.clothSoftBody, colliders: values.clothCollision ? this.colliders : [] });
      const all = [];
      for (let v = 0; v < live.vertCount; v++) if (!live.vertGone[v] && !live.hideV[v]) all.push(v);
      this.sheet.take(all, (v) => (live.mask ? 1 - (live.mask[v] ?? 0) : 1) * (this.auto ? this.auto.factor(v) : 1));
    }
    for (const [v, p] of goals) this.sheet.aim(v, p[0], p[1], p[2], TARGET);
    if (this.passIndex < this.passCount - 1) return;
    this.sheet.step();
    this.sheet.show(this.moved, this.mode);
  }

  do_CLOTH(first) { this.cloth ??= new ClothBrush(this); return this.cloth.dab(this, first); }

  do_SIMPLIFY() { return this.gather(this.at, this.radius); }

  // Mask, face sets

  do_MASK() {
    const { live, values, strength } = this;
    live.mask ??= new Array(live.vertCount).fill(0);
    const { mask } = live;
    this.maskedAll ??= new Set();
    if (values.maskTool === 'SMOOTH' || this.alt) {
      const { start, list } = live.links();
      const next = [];
      const k = Math.abs(strength);
      this.each({ mask: false }, (v, f) => {
        let sum = mask[v] ?? 0;
        let n = 1;
        for (let i = start[v]; i < start[v + 1]; i++) { sum += mask[list[i]] ?? 0; n++; }
        next.push([v, (mask[v] ?? 0) + (sum / n - (mask[v] ?? 0)) * f * k]);
      });
      for (const [v, m] of next) { mask[v] = Math.max(0, Math.min(1, m)); this.maskedAll.add(v); this.redraw(v); }
      live.maskChanged = this.changed.mask = true;
      return next.length;
    }
    const n = this.each({ mask: false }, (v, f) => {
      const m = mask[v] ?? 0;
      const k = strength * f;
      mask[v] = Math.max(0, Math.min(1, k > 0 ? m + k * (1 - m) : m + k * m));
      this.maskedAll.add(v);
      this.redraw(v);
    });
    live.maskChanged = this.changed.mask = true;
    return n;
  }

  /** Evens out the borders between face sets: their vertices slide along them toward the middle of their neighbours on the border. */
  relaxSets() {
    const { live } = this;
    const { pos, normals, tri, sets } = live;
    const at = (v) => { let one = 0; for (let c = live.head[v]; c >= 0; c = live.next[c]) { const s = sets[(c / 3) | 0]; if (one && s !== one) return true; one = s; } return false; };
    const { start, list, border } = live.links();
    const moves = [];
    this.each({ texture: false }, (v, f) => {
      const rim = at(v);
      let [x, y, z, n] = [0, 0, 0, 0];
      for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; if ((rim && !at(w)) || (border[v] && !border[w])) continue; x += pos[w * 3]; y += pos[w * 3 + 1]; z += pos[w * 3 + 2]; n++; }
      if (n < 2) return;
      const o = v * 3;
      const d = [x / n - pos[o], y / n - pos[o + 1], z / n - pos[o + 2]];
      const out = d[0] * normals[o] + d[1] * normals[o + 1] + d[2] * normals[o + 2];
      const k = Math.min(1, f * Math.abs(this.strength));
      moves.push(v, (d[0] - normals[o] * out) * k, (d[1] - normals[o + 1] * out) * k, (d[2] - normals[o + 2] * out) * k);
    });
    for (let i = 0; i < moves.length; i += 4) this.shift(moves[i], moves[i + 1], moves[i + 2], moves[i + 3]);
    return tri.length ? this.count : 0;
  }

  do_DRAW_FACE_SETS(first) {
    const { live } = this;
    if (!live.sets) return 0;
    if (this.alt) return this.relaxSets();
    if (first && this.passIndex === 0) {
      // Ctrl goes on with the set the stroke begins on; otherwise it is a new one.
      let most = 0;
      for (let t = 0; t < live.triCount; t++) if (!live.triGone[t] && live.sets[t] > most) most = live.sets[t];
      this.paintSet = this.sign < 0 ? this.startSet : most + 1;
    }
    const { tri, pos, face } = live;
    const hard = new Set();
    for (const t of live.near(this.at, this.radius)) {
      if (live.hideT[t]) continue;
      let [x, y, z] = [0, 0, 0];
      let mask = 0;
      for (let k = 0; k < 3; k++) { const v = tri[t * 3 + k]; x += pos[v * 3]; y += pos[v * 3 + 1]; z += pos[v * 3 + 2]; mask += live.mask?.[v] ?? 0; }
      const d = Math.hypot(x / 3 - this.at[0], y / 3 - this.at[1], z / 3 - this.at[2]);
      if (d > this.radius || mask / 3 >= 0.5 || this.falloffAt(d) * Math.abs(this.strength) <= 0.05) continue;
      if (this.auto && [0, 1, 2].every((k) => this.auto.factor(tri[t * 3 + k]) < 0.5)) continue;
      hard.add(t);
    }
    const whole = live.remade ? null : new Set([...hard].map((t) => face[t]));
    for (const t of whole ? this.trisOf(whole, hard) : hard) if (live.sets[t] !== this.paintSet) { live.sets[t] = this.paintSet; live.dirty.add(t); live.setsChanged = this.changed.sets = true; }
    return hard.size;
  }

  /** A face takes a set as a whole, however many triangles it is drawn with: its triangles lie side by side in the list. */
  trisOf(faces, seeds) {
    const { live } = this;
    const out = new Set(seeds);
    for (const t of seeds) { for (let s = t - 1; s >= 0 && faces.has(live.face[s]) && live.face[s] === live.face[t]; s--) out.add(s); for (let s = t + 1; s < live.triCount && live.face[s] === live.face[t]; s++) out.add(s); }
    return out;
  }

  // Colour

  /** The colour this dab paints with, jitter and gradient in. */
  colorNow() {
    const { values } = this;
    let color = this.sign < 0 ? values.secondaryColor : values.color;
    if (values.colorType === 'GRADIENT') {
      const at = values.gradientStroke === 'PRESSURE' ? this.pressure : this.begunCount / values.gradientSpacing;
      color = rampAt(values.gradient, values.gradientStroke === 'SPACING_REPEAT' ? at % 1 : Math.min(1, at)).slice(0, 3);
    }
    if (values.colorJitter) color = jitterColor(color, values, [0, 1, 2].map((k) => ([values.strokeHue, values.strokeSaturation, values.strokeValue][k] ? this.strokeHue[k] : this.random())));
    return color;
  }

  do_PAINT() {
    const { live, values } = this;
    const { colors } = live;
    const { strength } = this;
    const flow = values.flow * (values.pressureFlow ? this.pressure : 1);
    const wetMix = values.wetMix * (values.pressureWetMix ? this.pressure : 1);
    this.coloredAll ??= new Set();
    if (this.alt) return this.blurColors(Math.abs(strength));
    if (!this.passIndex) this.dabColor = this.colorNow();
    let color = this.dabColor;
    if (wetMix > 0) {
      // What lies under the brush comes along with it.
      const sum = [0, 0, 0];
      let n = 0;
      this.gather(this.at, this.radius * values.wetRadius);
      for (let i = 0; i < this.count; i++) { const c = colors[this.idx[i]]; for (let k = 0; k < 3; k++) sum[k] += c[k]; n++; }
      const picked = n ? mul(sum, 1 / n) : color;
      this.wet ??= [];
      const held = this.wet[this.passIndex] ? lerp(this.wet[this.passIndex], picked, 1 - values.wetPersistence) : picked;
      this.wet[this.passIndex] = held;
      color = lerp(color, held, wetMix);
    }
    const round = values.tipRoundness >= 1 && values.tipScaleX >= 1;
    const square = round ? null : this.square(this.at, this.normal ?? this.begun.normal, [values.tipScaleX, 1, 1], turn(this.pass, this.screenRight));
    const { pos } = live;
    const dens = values.density < 1 ? values.density : null;
    // A stroke is laid over the colours as they were, once, however many dabs overlap: what is gathered is how much paint each vertex took.
    this.laid ??= new Map();
    const tex = this.textures.main ? this.textureSpace('main') : null;
    return this.each({ texture: false, falloff: !square, radius: square ? this.radius * Math.SQRT2 : this.radius }, (v, f) => {
      if (square) { const q = square(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); const r = this.tipDistance(q[0], q[1], values.tipRoundness, this.hard); if (r > 1) return; f *= this.curve(r); }
      if (dens !== null && this.random() > dens) return;
      let paint = color;
      if (tex) { const at = tex([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]); if (!at) return; const s = this.textures.main(at[0], at[1], at[2]); paint = [s.r * color[0], s.g * color[1], s.b * color[2]]; f *= s.a ?? 1; }
      const fade = Math.min(1, f * flow);
      const had = this.laid.get(v) ?? { paint: [0, 0, 0], a: 0 };
      const a = fade + had.a * (1 - fade);
      const mix = a > 0 ? [0, 1, 2].map((k) => (paint[k] * fade + had.paint[k] * had.a * (1 - fade)) / a) : paint;
      this.laid.set(v, { paint: mix, a });
      colors[v] = blendTexel(this.origColors[v] ?? colors[v], mix, a * Math.min(1, strength), values.blend, true).map((x) => Math.min(1, x));
      this.coloredAll.add(v);
      this.redraw(v);
      live.colorsChanged = this.changed.color = true;
    });
  }

  blurColors(strength) {
    const { live } = this;
    const { colors } = live;
    const { start, list } = live.links();
    const next = [];
    this.coloredAll ??= new Set();
    this.each({ texture: false }, (v, f) => {
      const sum = [0, 0, 0];
      let n = 0;
      for (let i = start[v]; i < start[v + 1]; i++) { const c = colors[list[i]]; for (let k = 0; k < 3; k++) sum[k] += c[k]; n++; }
      if (n) next.push([v, lerp(colors[v], mul(sum, 1 / n), Math.min(1, f * strength))]);
    });
    for (const [v, c] of next) { colors[v] = c; this.coloredAll.add(v); this.redraw(v); }
    live.colorsChanged = this.changed.color = true;
    return next.length;
  }

  do_SMEAR() {
    const { live, values, strength, at } = this;
    const { pos, colors } = live;
    if (this.alt) return this.blurColors(Math.abs(strength));
    this.coloredAll ??= new Set();
    const drag = unit(this.dragNow);
    const { start, list } = live.links();
    const next = [];
    this.each({ texture: false }, (v, f) => {
      const here = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      const way = values.smearType === 'PINCH' ? unit(sub(at, here)) : values.smearType === 'EXPAND' ? unit(sub(here, at)) : drag;
      const sum = [0, 0, 0];
      let total = 0;
      // Colour comes from the neighbours the stroke comes from, the straighter the more.
      for (let i = start[v]; i < start[v + 1]; i++) {
        const w = list[i];
        const c = -dot(way, unit(sub([pos[w * 3], pos[w * 3 + 1], pos[w * 3 + 2]], here)));
        if (c <= 0) continue;
        for (let k = 0; k < 3; k++) sum[k] += colors[w][k] * c;
        total += c;
      }
      if (total > 0) next.push([v, lerp(colors[v], mul(sum, 1 / total), Math.min(1, f * values.strength * this.feather * (values.pressureStrength ? this.pressure : 1)))]);
    });
    for (const [v, c] of next) { colors[v] = c; this.coloredAll.add(v); this.redraw(v); }
    live.colorsChanged = this.changed.color = true;
    return next.length;
  }

  // Multiresolution: `multires.limit` is where the surface lies without its sculpted detail

  do_DISPLACEMENT_ERASER() {
    const limit = this.multires?.limit;
    if (!limit) return 0;
    const { pos } = this.live;
    const k = Math.min(1, this.strength);
    return this.each({}, (v, f) => { const o = v * 3; this.shift(v, (limit[o] - pos[o]) * f * k, (limit[o + 1] - pos[o + 1]) * f * k, (limit[o + 2] - pos[o + 2]) * f * k); });
  }

  do_DISPLACEMENT_SMEAR() {
    const limit = this.multires?.limit;
    if (!limit) return 0;
    const { values, live, at } = this;
    const { pos } = live;
    const before = pos.slice();
    const k = Math.min(1, this.strength);
    const drag = unit(this.dragNow);
    const { start, list } = live.links();
    return this.each({}, (v, f) => {
      const o = v * 3;
      const here = [before[o], before[o + 1], before[o + 2]];
      const way = values.smearType === 'PINCH' ? unit(sub(at, here)) : values.smearType === 'EXPAND' ? unit(sub(here, at)) : drag;
      const sum = [before[o] - limit[o], before[o + 1] - limit[o + 1], before[o + 2] - limit[o + 2]];
      let total = 1;
      for (let i = start[v]; i < start[v + 1]; i++) {
        const w = list[i] * 3;
        const c = -dot(way, unit(sub([limit[w], limit[w + 1], limit[w + 2]], [limit[o], limit[o + 1], limit[o + 2]])));
        if (c <= 0) continue;
        for (let a = 0; a < 3; a++) sum[a] += (before[w + a] - limit[w + a]) * c;
        total += c;
      }
      const t = [0, 1, 2].map((a) => limit[o + a] + sum[a] / total);
      this.put(v, pos[o] + (t[0] - pos[o]) * f * k, pos[o + 1] + (t[1] - pos[o + 1]) * f * k, pos[o + 2] + (t[2] - pos[o + 2]) * f * k);
    });
  }

  finish() { (this.cloth?.sheet ?? this.sheet)?.finish(); }
}

/** A texture's strength curve, for callers that hold a table. */
export const readTable = (points) => { const table = curveTable(points); return (x) => tableAt(table, x); };
