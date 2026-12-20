// One cloth over time: which springs a mesh gets, the forces on it, and the steps of a frame. The numbers are stepped by clothsolver.js.
import { SpringSystem } from './clothsolver.js';

/** Rows of [a, b] as one number, whichever way round. */
const pairKey = (a, b, n) => (a < b ? a * n + b : b * n + a);
const normalOf = (x, face) => {
  // Newell: right for faces that are not flat, and for any number of corners.
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < face.length; i++) {
    const a = face[i] * 3, b = face[(i + 1) % face.length] * 3;
    nx += (x[a + 1] - x[b + 1]) * (x[a + 2] + x[b + 2]); ny += (x[a + 2] - x[b + 2]) * (x[a] + x[b]); nz += (x[a] - x[b]) * (x[a + 1] + x[b + 1]);
  }
  const l = Math.hypot(nx, ny, nz) || 1; return [nx / l, ny / l, nz / l];
};
/** How far two faces are folded about the edge from i to j: 0 flat. */
function fold(x, i, j, na, nb) {
  const e = [x[j * 3] - x[i * 3], x[j * 3 + 1] - x[i * 3 + 1], x[j * 3 + 2] - x[i * 3 + 2]]; const l = Math.hypot(...e) || 1;
  const cx = na[1] * nb[2] - na[2] * nb[1], cy = na[2] * nb[0] - na[0] * nb[2], cz = na[0] * nb[1] - na[1] * nb[0];
  return Math.atan2((cx * e[0] + cy * e[1] + cz * e[2]) / l, na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2]);
}

/**
 * Springs of a mesh. `rest` are its corners at rest (flat numbers), `weights` what vertex groups say for each corner: { struct, shear, bend, internal, shrink, … }.
 * Gives { springs: [{ kind, a, b, rest, w, … }], mean }: STRUCT along edges, SHEAR across faces, BEND either about an edge (faces, fold) or between corners two springs
 * apart, SEW along loose edges, INTERNAL through the inside.
 */
export function springsOf(rest, faces, edges, set, weights, inner = []) {
  const n = rest.length / 3; const out = []; const taken = new Set();
  // The same sum as a step makes, so a sheet that has not moved is at rest to the last digit.
  const apart = (a, b) => { const x = rest[b * 3] - rest[a * 3], y = rest[b * 3 + 1] - rest[a * 3 + 1], z = rest[b * 3 + 2] - rest[a * 3 + 2]; return Math.sqrt(x * x + y * y + z * z); };
  const half = (name, a, b) => { const w = weights[name]; return w ? (w[a] + w[b]) / 2 : 0; };
  const kept = (i) => 1 - (weights.shrink ? set.shrinkMin + weights.shrink[i] * (set.shrinkMax - set.shrinkMin) : set.shrinkMin);
  const shrunk = (a, b) => Math.sqrt(kept(a) * kept(b));
  const beside = new Map();
  faces.forEach((f, id) => f.forEach((a, i) => { const k = pairKey(a, f[(i + 1) % f.length], n); const at = beside.get(k); if (at) at.push(id); else beside.set(k, [id]); }));
  let sum = 0;
  for (const [a, b] of edges) {
    const key = pairKey(a, b, n); const sides = beside.get(key);
    if (!sides && set.sewing) { out.push({ kind: 'SEW', a, b, rest: 0, w: 1 }); taken.add(key); continue; }
    const s = { kind: 'STRUCT', a, b, rest: apart(a, b) * shrunk(a, b), w: half('struct', a, b) };
    sum += s.rest; out.push(s); taken.add(key);
    if (sides?.length === 2 && set.bendingModel !== 'LINEAR') {
      const [fa, fb] = sides.map((id) => faces[id]); if (fa[(fa.indexOf(a) + 1) % fa.length] !== b) { s.a = b; s.b = a; } s.faces = [fa, fb]; s.bendW = half('bend', a, b); s.fold = fold(rest, s.a, s.b, normalOf(rest, fa), normalOf(rest, fb));
    }
  }
  const count = out.filter((s) => s.kind === 'STRUCT').length; const mean = count ? sum / count : 1;
  const crossed = []; const across = Array.from({ length: n }, () => []);
  for (const f of faces) for (let i = 0; i < f.length; i++) for (let j = i + 2; j < f.length; j++) {
    if (i === 0 && j === f.length - 1) continue;
    const [a, b] = f[i] < f[j] ? [f[i], f[j]] : [f[j], f[i]]; const s = { kind: 'SHEAR', a, b, rest: apart(a, b) * shrunk(a, b), w: half('shear', a, b) };
    if (set.bendingModel !== 'LINEAR') {
      const there = f.slice(i, j + 1); const back = [...f.slice(j), ...f.slice(0, i + 1)]; const turned = there[0] === b; // the part that runs from a to b comes first
      s.faces = turned ? [there, back] : [back, there]; s.bendW = half('bend', a, b); s.fold = fold(rest, a, b, normalOf(rest, s.faces[0]), normalOf(rest, s.faces[1]));
    }
    out.push(s); taken.add(pairKey(a, b, n)); crossed.push([a, b]); across[a].push(b); across[b].push(a);
  }
  // Bending between corners that two diagonals join, from the lower number on.
  if (set.bendingModel === 'LINEAR') for (const [a, b] of crossed) for (const c of across[b]) {
    const key = pairKey(a, c, n); if (c === a || taken.has(key)) continue;
    taken.add(key); out.push({ kind: 'BEND', a, b: c, rest: apart(a, c), w: half('bend', a, c) });
  }
  for (const [a, b] of inner) out.push({ kind: 'INTERNAL', a, b, rest: apart(a, b) * shrunk(a, b), w: half('internal', a, b) });
  return { springs: out, mean };
}

export class ClothSheet {
  /** `x`: where the corners are (flat, world). `set`: the settings (clothSettings). `weights`: as for springsOf, with `pin` too. */
  constructor({ x, rest = x, faces, edges, set, weights = {}, inner = [] }) {
    this.set = set; this.faces = faces; this.weights = weights; this.n = x.length / 3;
    const { springs, mean } = springsOf(rest, faces, edges, set, weights, inner);
    this.springs = springs; this.mean = mean;
    this.sys = new SpringSystem(this.n, springs.map((s) => [s.a, s.b]));
    this.sys.x.set(x); this.sys.mass.fill(set.mass);
    this.rush = [0, 0, 0]; this.mean3 = [0, 0, 0];
    this.from = Float64Array.from(x); this.to = Float64Array.from(x);
    // A held corner's weight counts to its fourth power; nearly 1 is nailed.
    this.held = new Float64Array(this.n); if (weights.pin) for (let i = 0; i < this.n; i++) { const w = weights.pin[i] ** 4; this.held[i] = w; if (w >= 0.999) this.sys.fixed[i] = 1; }
  }
  /** New rest shape (a mesh that changes by its own animation). */
  reshape(rest) { const { springs } = springsOf(rest, this.faces, this.springs.filter((s) => s.kind === 'STRUCT' || s.kind === 'SEW').map((s) => [s.a, s.b]), this.set, this.weights, this.springs.filter((s) => s.kind === 'INTERNAL').map((s) => [s.a, s.b])); springs.forEach((s, i) => { this.springs[i].rest = s.rest; if (s.faces) this.springs[i].fold = s.fold; }); }
  /**
   * One frame. `to`: where the mesh itself would be at its end (held corners go there). `gravity` [x,y,z] in world units, `field(point, speed, wind, force)`
   * adds what blows and what pulls at a place to those two, for something that moves at `speed` units a second, at `fps` frames a second,
   * `meet(sheet, dt, at)` handles what is touched: it may change the speeds, `at` is how far into the frame the step is.
   */
  frame(to, { gravity, field = null, fps = 24, meet = null }) {
    const { set, sys, n } = this; const { x, v, fixed } = sys;
    this.from.set(this.to); this.to.set(to);
    const whole = Math.fround(set.timeScale); const dt = Math.fround(whole / set.quality);
    const at = [0, 0, 0]; const speed = [0, 0, 0];
    // Counted in single precision, as the reference does: at some qualities that makes one step more.
    for (let step = 0; step < whole; step = Math.fround(step + dt)) {
      for (let i = 0; i < n * 3; i++) if (fixed[(i / 3) | 0]) v[i] = (this.to[i] - this.from[i]) / whole;
      sys.clear();
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) sys.f[i * 3 + k] += sys.mass[i] * gravity[k] * 0.001;
      if (set.airDamping) sys.drag(set.airDamping * 0.01);
      if (field) this.blow(field, fps);
      if (set.usePressure) this.press(gravity);
      this.pull();
      for (let i = 0; i < n; i++) if (!fixed[i] && this.held[i] > 1e-7) {
        for (let k = 0; k < 3; k++) { const a = this.from[i * 3 + k], b = this.to[i * 3 + k]; at[k] = a + (b - a) * (step / whole); speed[k] = (b - a) / whole; }
        sys.hold(i, at, speed, (this.held[i] * set.pinStiffness) / this.mean, 0);
      }
      sys.solve(dt);
      meet?.(this, dt, (step + dt) / whole, step / whole);
      for (let i = 0; i < n * 3; i++) x[i] += v[i] * dt;
      if (set.usePressure && set.fluidDensity) this.slosh(dt);
      for (let i = 0; i < n; i++) if (fixed[i]) for (let k = i * 3; k < i * 3 + 3; k++) x[k] = this.from[k] + (this.to[k] - this.from[k]) * Math.min(1, (step + dt) / whole);
    }
  }
  /** The faces cut into triangles, for what acts on surfaces. */
  get tris() { return this.cut ??= this.faces.flatMap((f) => Array.from({ length: f.length - 2 }, (_, i) => [f[0], f[i + 1], f[i + 2]])); }
  /** Wind pushes faces along their normals, other fields push them whole; threads without faces take both as points. */
  blow(field, fps) {
    const { x, v, f } = this.sys; const { n, tris } = this;
    const wind = new Float64Array(n * 3); const pull = new Float64Array(n * 3); const p = [0, 0, 0], s = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const w = [0, 0, 0], g = [0, 0, 0]; for (let k = 0; k < 3; k++) { p[k] = x[i * 3 + k]; s[k] = v[i * 3 + k] * fps; }
      field(p, s, w, g); for (let k = 0; k < 3; k++) { wind[i * 3 + k] = w[k]; pull[i * 3 + k] = g[k]; }
    }
    if (!tris.length) { for (let i = 0; i < n * 3; i++) f[i] += ((wind[i] + pull[i]) * 0.01) / fps; return; }
    for (const t of tris) {
      const m = this.slant(t); const on = t.map((i) => wind[i * 3] * m[0] + wind[i * 3 + 1] * m[1] + wind[i * 3 + 2] * m[2]); const all = on[0] + on[1] + on[2]; const size = Math.hypot(...m);
      if (!size) continue;
      t.forEach((i, c) => { for (let k = 0; k < 3; k++) f[i * 3 + k] += ((((on[c] + all) * m[k]) / size + (pull[i * 3 + k] + pull[t[0] * 3 + k] + pull[t[1] * 3 + k] + pull[t[2] * 3 + k]) * size) / 12) * (0.02 / fps); });
    }
  }
  /** A triangle's normal, as long as its area. */
  slant([a, b, c]) {
    const { x } = this.sys; const p = a * 3, q = b * 3, r = c * 3;
    const ux = x[q] - x[p], uy = x[q + 1] - x[p + 1], uz = x[q + 2] - x[p + 2], wx = x[r] - x[p], wy = x[r + 1] - x[p + 1], wz = x[r + 2] - x[p + 2];
    return [(uy * wz - uz * wy) / 2, (uz * wx - ux * wz) / 2, (ux * wy - uy * wx) / 2];
  }
  volume() { const { x } = this.sys; const w = this.weights.pressure; let v = 0; for (const t of this.tris) { if (w && t.some((i) => !w[i])) continue; const m = this.slant(t); const p = t[0] * 3; v += (x[p] * m[0] + x[p + 1] * m[1] + x[p + 2] * m[2]) / 3; } return v; }
  /** Air inside, which spreads as the volume grows, and liquid that presses harder the deeper it is and sloshes as the cloth speeds up. Faces with a corner that the group leaves out take none. */
  press(gravity) {
    const { set, tris, n } = this; const { x, f } = this.sys; const now = this.volume(); const first = this.firstVolume ??= now; const aim = set.pressureVolume ? set.targetVolume : first;
    const air = (set.pressure + (aim && now ? Math.min(aim / now - 1, Math.abs(set.pressure) + 200) : 0)) * set.pressureFactor; const at = new Float64Array(n).fill(air);
    if (set.fluidDensity) {
      const deep = set.fluidDensity * (aim && now ? aim / now : 1); const mid = [0, 0, 0]; let area = 0;
      for (const t of tris) { const m = Math.hypot(...this.slant(t)); area += m; for (let k = 0; k < 3; k++) mid[k] += (m * (x[t[0] * 3 + k] + x[t[1] * 3 + k] + x[t[2] * 3 + k])) / 3; }
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) at[i] += deep * (gravity[k] - this.rush[k]) * (x[i * 3 + k] - mid[k] / (area || 1));
    }
    const w = this.weights.pressure;
    for (const t of tris) {
      if (w && t.some((i) => !w[i])) continue;
      const m = this.slant(t); for (const i of t) for (let k = 0; k < 3; k++) f[i * 3 + k] += ((at[i] + at[t[0]] + at[t[1]] + at[t[2]]) / 12) * (w ? w[i] : 1) * m[k];
    }
  }
  /** How the whole cloth speeds up, evened out over the steps: what the liquid inside feels besides gravity. */
  slosh(dt) {
    const { n } = this; const { v } = this.sys; const old = 0.25 ** dt;
    for (let k = 0; k < 3; k++) { let t = 0; for (let i = 0; i < n; i++) t += v[i * 3 + k]; t /= n; this.rush[k] = old * this.rush[k] + ((1 - old) * 1000 * (t - this.mean3[k])) / dt; this.mean3[k] = t; }
  }
  pull() {
    const { set, sys, mean, springs } = this; const pushed = set.bendingModel === 'LINEAR' ? 'pull' : 'buckle'; const upTo = (name, w) => set[name] + w * Math.abs((set[`${name}Max`] ?? set[name]) - set[name]);
    for (let i = 0; i < springs.length; i++) {
      const s = springs[i];
      if (s.kind === 'STRUCT') sys.spring(i, s.rest, upTo('tension', s.w) / mean, set.tensionDamping, upTo('compression', s.w) / mean, set.compressionDamping, pushed);
      else if (s.kind === 'SHEAR') sys.spring(i, s.rest, upTo('shear', s.w) / mean, set.shearDamping, 0, 0, 'pull');
      else if (s.kind === 'BEND') { const k = upTo('bending', s.w) / (20 * mean); sys.spring(i, s.rest, 0, 0, k, 0, 'buckle', 0, k * set.bendingDamping); }
      else if (s.kind === 'SEW') sys.spring(i, s.rest, upTo('tension', s.w) / mean, set.tensionDamping, 0, 0, 'pull', set.sewingForce);
      else sys.spring(i, s.rest, upTo('internalTension', s.w) / mean, set.tensionDamping, upTo('internalCompression', s.w) / mean, set.compressionDamping, pushed);
      if (s.faces) this.turn(s, upTo('bending', s.bendW) * s.rest * 0.1);
    }
  }
  /** Two faces sharing an edge turn back towards their fold at rest. */
  turn(s, k) {
    const { x, v, f } = this.sys; const [fa, fb] = s.faces; const na = normalOf(x, fa); const nb = normalOf(x, fb);
    const mid = (w, face, c) => { let t = 0; for (const i of face) t += w[i * 3 + c]; return t / face.length; };
    let speed = 0;
    for (let c = 0; c < 3; c++) { const e = (v[s.a * 3 + c] + v[s.b * 3 + c]) / 2; speed += (mid(v, fa, c) - e) * na[c] + (mid(v, fb, c) - e) * nb[c]; }
    const force = k * (this.foldNow(s, na, nb) - s.fold) - this.set.bendingDamping * speed;
    for (let c = 0; c < 3; c++) {
      for (const i of fa) f[i * 3 + c] += (na[c] * force) / fa.length;
      for (const i of fb) f[i * 3 + c] += (nb[c] * force) / fb.length;
      const e = (na[c] + nb[c]) * force * 0.5; f[s.a * 3 + c] -= e; f[s.b * 3 + c] -= e;
    }
  }
  foldNow(s, na, nb) { return fold(this.sys.x, s.a, s.b, na, nb); }
}
