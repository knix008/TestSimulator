// Cloth as masses joined by springs, stepped implicitly (Baraff and Witkin 1998; buckling after Choi and Ko 2002). Lengths are world units, time is
// counted in frames, forces in thousandths: a body falls gravity/1000 a frame each frame.
//
// A sheet holds typed arrays: x, v (positions and velocities), old/goal (where held points come from and go to over the frame), mass, held (0 free … 1 held).
// Springs are kept as arrays of their own by kind; each has its matrix block, so a step is: gather forces and blocks, solve for the change of speed
// with conjugate gradients, meet obstacles, move.
const EPS = 1.1920929e-7;

/** Force of a spring pushed shorter than its rest: it buckles, so the push levels off (a polynomial fit of the bent beam). */
const buckle = (x) => (((-11.541 * x + 34.193) * x - 39.083) * x + 23.116) * x - 9.713;
const buckleSlope = (x) => ((-46.164 * x + 102.579) * x - 78.166) * x + 23.116;
function pushBack(length, rest, k, first) {
  const bent = k * buckle(length / rest); const straight = first * (length - rest);
  return bent < straight ? [straight, -first] : [bent, -k * buckleSlope(length / rest)];
}

export class SpringSystem {
  constructor(count, pairs) {
    this.n = count; this.pairs = pairs;
    const m = pairs.length;
    this.a = new Int32Array(m); this.b = new Int32Array(m); pairs.forEach(([a, b], i) => { this.a[i] = a; this.b[i] = b; });
    this.x = new Float64Array(count * 3); this.v = new Float64Array(count * 3); this.f = new Float64Array(count * 3);
    this.mass = new Float64Array(count); this.fixed = new Uint8Array(count);
    this.dxd = new Float64Array(count * 6); this.dvd = new Float64Array(count * 6); // diagonals of dF/dx and dF/dv (xx yy zz xy xz yz)
    this.dx = new Float64Array(m * 6); this.dv = new Float64Array(m * 6); this.used = new Uint8Array(m);
    this.dV = new Float64Array(count * 3);
    for (const k of ['r', 'c', 's', 'rhs']) this[k] = new Float64Array(count * 3);
    this.A = new Float64Array(count * 6); this.O = new Float64Array(m * 6);
  }
  clear() { this.f.fill(0); this.dxd.fill(0); this.dvd.fill(0); this.dx.fill(0); this.dv.fill(0); this.used.fill(0); }
  /** Adds a block to both ends of a pair: J on the ends themselves, -J between them. */
  block(p, xx, yy, zz, xy, xz, yz, dxOrDv) {
    const d = dxOrDv ? this.dxd : this.dvd; const o = dxOrDv ? this.dx : this.dv;
    for (const i of [this.a[p] * 6, this.b[p] * 6]) { d[i] += xx; d[i + 1] += yy; d[i + 2] += zz; d[i + 3] += xy; d[i + 4] += xz; d[i + 5] += yz; }
    const i = p * 6; o[i] -= xx; o[i + 1] -= yy; o[i + 2] -= zz; o[i + 3] -= xy; o[i + 4] -= xz; o[i + 5] -= yz; this.used[p] = 1;
  }
  /** A spring along its length. `mode`: 'both' resists being pushed and pulled alike, 'buckle' bends when pushed, 'pull' gives way when pushed. `most`: the strongest it pulls (0: no end). `first`: how hard it resists before it buckles. */
  spring(p, rest, pull, pullDamp, push, pushDamp, mode, most = 0, first = push) {
    const { x, v, f } = this; const a = this.a[p] * 3; const b = this.b[p] * 3;
    const ex = x[b] - x[a], ey = x[b + 1] - x[a + 1], ez = x[b + 2] - x[a + 2];
    const length = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const k = length > EPS ? 1 / length : 0; const nx = ex * k, ny = ey * k, nz = ez * k;
    let force; let along; let across; let damp;
    if (length >= rest || mode === 'both') {
      force = pull * (length - rest); if (most > 0 && force > most) force = most;
      damp = pullDamp; along = -pull; across = length > EPS ? -pull * (1 - rest / length) : -pull;
      if (mode !== 'both' && across > 0) across = 0;
    } else if (mode === 'buckle') { [force, along] = pushBack(length, rest, push, first); damp = pushDamp; across = 0; } else return;
    const speed = (v[b] - v[a]) * nx + (v[b + 1] - v[a + 1]) * ny + (v[b + 2] - v[a + 2]) * nz;
    force += damp * speed;
    f[a] += nx * force; f[a + 1] += ny * force; f[a + 2] += nz * force; f[b] -= nx * force; f[b + 1] -= ny * force; f[b + 2] -= nz * force;
    const r = along - across;
    this.block(p, across + r * nx * nx, across + r * ny * ny, across + r * nz * nz, r * nx * ny, r * nx * nz, r * ny * nz, true);
    if (damp) this.block(p, -damp * nx * nx, -damp * ny * ny, -damp * nz * nz, -damp * nx * ny, -damp * nx * nz, -damp * ny * nz, false);
  }
  /** A spring from a point to a place in the world that itself moves. */
  hold(i, place, speed, k, damp) {
    const { x, v, f } = this; const a = i * 3;
    const ex = place[0] - x[a], ey = place[1] - x[a + 1], ez = place[2] - x[a + 2];
    const length = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (length <= EPS) return;
    const nx = ex / length, ny = ey / length, nz = ez / length;
    const s = (speed[0] - v[a]) * nx + (speed[1] - v[a + 1]) * ny + (speed[2] - v[a + 2]) * nz;
    const force = k * length + damp * s;
    f[a] += nx * force; f[a + 1] += ny * force; f[a + 2] += nz * force;
    const d = i * 6;
    this.dxd[d] -= k; this.dxd[d + 1] -= k; this.dxd[d + 2] -= k;
    if (damp) { const t = this.dvd; t[d] -= damp * nx * nx; t[d + 1] -= damp * ny * ny; t[d + 2] -= damp * nz * nz; t[d + 3] -= damp * nx * ny; t[d + 4] -= damp * nx * nz; t[d + 5] -= damp * ny * nz; }
  }
  drag(k) { const { f, v, dvd, n } = this; for (let i = 0; i < n * 3; i++) f[i] -= k * v[i]; for (let i = 0; i < n; i++) { dvd[i * 6] -= k; dvd[i * 6 + 1] -= k; dvd[i * 6 + 2] -= k; } }
  /** out = M·w, where M has the blocks `d` on its diagonal and `o` between the ends of the pairs. */
  times(d, o, w, out) {
    const { n, a, b, used } = this;
    for (let i = 0; i < n; i++) {
      const p = i * 3, q = i * 6; const x = w[p], y = w[p + 1], z = w[p + 2];
      out[p] = d[q] * x + d[q + 3] * y + d[q + 4] * z; out[p + 1] = d[q + 3] * x + d[q + 1] * y + d[q + 5] * z; out[p + 2] = d[q + 4] * x + d[q + 5] * y + d[q + 2] * z;
    }
    for (let s = 0; s < used.length; s++) {
      if (!used[s]) continue;
      const q = s * 6; const i = a[s] * 3, j = b[s] * 3; const xx = o[q], yy = o[q + 1], zz = o[q + 2], xy = o[q + 3], xz = o[q + 4], yz = o[q + 5];
      let x = w[j], y = w[j + 1], z = w[j + 2];
      out[i] += xx * x + xy * y + xz * z; out[i + 1] += xy * x + yy * y + yz * z; out[i + 2] += xz * x + yz * y + zz * z;
      x = w[i]; y = w[i + 1]; z = w[i + 2];
      out[j] += xx * x + xy * y + xz * z; out[j + 1] += xy * x + yy * y + yz * z; out[j + 2] += xz * x + yz * y + zz * z;
    }
  }
  /** The change of speed over a step: (M - dt·dF/dv - dt²·dF/dx)·dV = dt·(F + dt·dF/dx·v). Leaves the new speeds in v. */
  solve(dt, tolerance = 0.01, rounds = 100) {
    const { n, f, v, dxd, dvd, dx, dv, A, O, rhs, r, c, s, dV, mass, fixed } = this;
    this.times(dxd, dx, v, rhs);
    for (let i = 0; i < n * 3; i++) rhs[i] = dt * f[i] + dt * dt * rhs[i];
    for (let i = 0; i < n; i++) { const q = i * 6; for (let k = 0; k < 6; k++) A[q + k] = -dt * dvd[q + k] - dt * dt * dxd[q + k]; A[q] += mass[i]; A[q + 1] += mass[i]; A[q + 2] += mass[i]; }
    for (let i = 0; i < O.length; i++) O[i] = -dt * dv[i] - dt * dt * dx[i];
    const clean = (w) => { for (let i = 0; i < n; i++) if (fixed[i]) w[i * 3] = w[i * 3 + 1] = w[i * 3 + 2] = 0; };
    const dot = (p, q) => { let t = 0; for (let i = 0; i < p.length; i++) t += p[i] * q[i]; return t; };
    dV.fill(0); clean(rhs); r.set(rhs); c.set(r);
    let now = dot(r, r); const enough = tolerance * tolerance * now; let round = 0;
    while (now > enough && round < rounds) {
      this.times(A, O, c, s); clean(s);
      const t = now / dot(c, s);
      for (let i = 0; i < n * 3; i++) { dV[i] += t * c[i]; r[i] -= t * s[i]; }
      const was = now; now = dot(r, r);
      const k = now / was; for (let i = 0; i < n * 3; i++) c[i] = r[i] + k * c[i];
      round++;
    }
    for (let i = 0; i < n * 3; i++) v[i] += dV[i];
    return round;
  }
}
