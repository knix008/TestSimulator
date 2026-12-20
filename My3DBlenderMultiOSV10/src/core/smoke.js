// Smoke and fire: stable fluids in a box of cells. The box may follow the smoke (adaptive), moving things push the air, guides steer it, and a
// finer grid of density rides on the air to give detail the solver does not carry.
import { evaluatedMesh, isVisible, setFrame } from './doc.js';
import { v3, vertexNormals } from './mesh.js';
import { forceOf, prepareFields } from './fields.js';
import { airNeeded, startGuides, domainGrid, guideAt, runThrough, makeObstacles, simCache, simChanged, voxelize, worldVerts, defaultSmokeDomain } from './simulation.js';

const FIELDS = ['density', 'temperature', 'fuel', 'flame', 'u', 'v', 'w'];

export function createSmokeState(n) {
  const size = n[0] * n[1] * n[2];
  const f = () => new Float32Array(size);
  return { n, density: f(), temperature: f(), fuel: f(), flame: f(), u: f(), v: f(), w: f() };
}

/**
 * One smoke solver step on a box grid. `state`: { n, density, temperature, fuel, flame, u, v, w }, speeds in cells per step; `solid` marks cells in the
 * way, which move at solidU, solidV, solidW; `open` says which of the six sides (−X, +X, −Y, +Y, −Z, +Z) let air and smoke out.
 * Semi-Lagrangian advection, buoyancy, vorticity confinement, a pressure projection so the air stays incompressible.
 */
export function smokeStep(state, { buoyancy = 1.2, vorticity = 0.25, dissipation = 0.995, iterations = 24, dt = 1 } = {}) {
  const [nx, ny, nz] = state.n;
  const size = nx * ny * nz;
  const [sy, sz] = [nx, nx * ny];
  const { u, v, w } = state;
  // Forces: hot and dense air.
  for (let c = 0; c < size; c++) w[c] += dt * buoyancy * 0.05 * (state.temperature[c] - 0.1 * state.density[c]);

  if (vorticity > 0) {
    // Vorticity confinement puts back the swirl that advection smooths away.
    const [wx, wy, wz, mag] = [new Float32Array(size), new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1, c = 1 + j * sy + k * sz; i < nx - 1; i++, c++) {
      wx[c] = (w[c + sy] - w[c - sy] - v[c + sz] + v[c - sz]) / 2;
      wy[c] = (u[c + sz] - u[c - sz] - w[c + 1] + w[c - 1]) / 2;
      wz[c] = (v[c + 1] - v[c - 1] - u[c + sy] + u[c - sy]) / 2;
      mag[c] = Math.sqrt(wx[c] * wx[c] + wy[c] * wy[c] + wz[c] * wz[c]);
    }
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1, c = 1 + j * sy + k * sz; i < nx - 1; i++, c++) {
      let gx = (mag[c + 1] - mag[c - 1]) / 2;
      let gy = (mag[c + sy] - mag[c - sy]) / 2;
      let gz = (mag[c + sz] - mag[c - sz]) / 2;
      const len = Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-6;
      gx /= len; gy /= len; gz /= len;
      u[c] += dt * vorticity * (gy * wz[c] - gz * wy[c]);
      v[c] += dt * vorticity * (gz * wx[c] - gx * wz[c]);
      w[c] += dt * vorticity * (gx * wy[c] - gy * wx[c]);
    }
  }

  project(state, iterations);
  advect(state, dt);

  // Fuel burns into heat, flame and smoke; everything cools and fades.
  const [fade, cool, dim] = dt === 1 ? [dissipation, 0.985, 0.86] : [dissipation ** dt, 0.985 ** dt, 0.86 ** dt];
  const { density, temperature, fuel, flame } = state;
  const burned = state.burned?.length === size ? state.burned.fill(0) : (state.burned = new Float32Array(size));
  for (let c = 0; c < size; c++) {
    if (fuel[c] > 0.01) {
      const burn = Math.min(fuel[c], 0.12 * dt);
      burned[c] = burn;
      fuel[c] -= burn;
      temperature[c] += burn * 3;
      flame[c] = Math.min(1, flame[c] + burn * 6);
      density[c] += burn * 0.6;
    }
    density[c] *= fade;
    temperature[c] *= cool;
    flame[c] *= dim;
  }
  if (state.solid) for (let c = 0; c < size; c++) if (state.solid[c]) { density[c] = 0; temperature[c] = 0; fuel[c] = 0; flame[c] = 0; state.u[c] = state.solidU?.[c] ?? 0; state.v[c] = state.solidV?.[c] ?? 0; state.w[c] = state.solidW?.[c] ?? 0; }
  project(state, Math.ceil(iterations / 2));
  return state;
}

/** Everything moves with the air: each cell takes what was where its air came from. Past an open side there is no smoke. */
function advect(state, dt) {
  const [nx, ny, nz] = state.n;
  const size = nx * ny * nz;
  const [sy, sz] = [nx, nx * ny];
  const from = FIELDS.map((k) => state[k]);
  const to = FIELDS.map(() => new Float32Array(size));
  const { u, v, w, open } = state;
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    const [x, y, z] = [i - dt * u[c], j - dt * v[c], k - dt * w[c]];
    const gone = open && ((open[0] && x < -0.5) || (open[1] && x > nx - 0.5) || (open[2] && y < -0.5) || (open[3] && y > ny - 0.5) || (open[4] && z < -0.5) || (open[5] && z > nz - 0.5));
    const fx = Math.max(0, Math.min(nx - 1.0001, x));
    const fy = Math.max(0, Math.min(ny - 1.0001, y));
    const fz = Math.max(0, Math.min(nz - 1.0001, z));
    const a = Math.floor(fx);
    const b = Math.floor(fy);
    const d = Math.floor(fz);
    const p = fx - a;
    const q = fy - b;
    const r = fz - d;
    const at = a + b * sy + d * sz;
    for (let n = gone ? 4 : 0; n < 7; n++) {
      const f = from[n];
      const c00 = f[at] * (1 - p) + f[at + 1] * p;
      const c10 = f[at + sy] * (1 - p) + f[at + sy + 1] * p;
      const c01 = f[at + sz] * (1 - p) + f[at + sz + 1] * p;
      const c11 = f[at + sy + sz] * (1 - p) + f[at + sy + sz + 1] * p;
      to[n][c] = (c00 * (1 - q) + c10 * q) * (1 - r) + (c01 * (1 - q) + c11 * q) * r;
    }
  }
  FIELDS.forEach((k, n) => { state[k] = to[n]; });
}

/** For every cell its six neighbours' places: itself at a wall or a solid (no flow), one past the end (pressure 0) outside an open side. */
function neighbours(state) {
  const [nx, ny, nz] = state.n;
  const { solid, open } = state;
  if (state.around && state.around.solid === solid && state.around.open === open && state.around.size === nx * ny * nz) return state.around.table;
  const size = nx * ny * nz;
  const table = new Int32Array(size * 6);
  const [sy, sz] = [nx, nx * ny];
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    const put = (n, inside, other, side) => { table[c * 6 + n] = inside ? (solid?.[other] ? c : other) : open?.[side] ? size : c; };
    put(0, i > 0, c - 1, 0); put(1, i < nx - 1, c + 1, 1); put(2, j > 0, c - sy, 2); put(3, j < ny - 1, c + sy, 3); put(4, k > 0, c - sz, 4); put(5, k < nz - 1, c + sz, 5);
  }
  state.around = { solid, open, size, table };
  return table;
}

/** Removes the part of the velocity that compresses the air. Walls let none through, and solids push it along as they move. */
function project(state, iterations) {
  const [nx, ny, nz] = state.n;
  const { u, v, w, solid, solidU, solidV, solidW, open } = state;
  const size = nx * ny * nz;
  const [sy, sz] = [nx, nx * ny];
  const div = new Float32Array(size);
  const p = new Float32Array(size + 1);
  if (solid) for (let c = 0; c < size; c++) if (solid[c]) { u[c] = solidU ? solidU[c] : 0; v[c] = solidV ? solidV[c] : 0; w[c] = solidW ? solidW[c] : 0; }
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    div[c] = 0.5 * (u[i < nx - 1 ? c + 1 : c] - u[i > 0 ? c - 1 : c] + v[j < ny - 1 ? c + sy : c] - v[j > 0 ? c - sy : c] + w[k < nz - 1 ? c + sz : c] - w[k > 0 ? c - sz : c]);
  }
  const T = neighbours(state);
  for (let it = 0; it < iterations; it++) {
    for (let c = 0, o = 0; c < size; c++, o += 6) {
      if (solid && solid[c]) continue;
      p[c] = (p[T[o]] + p[T[o + 1]] + p[T[o + 2]] + p[T[o + 3]] + p[T[o + 4]] + p[T[o + 5]] - div[c]) / 6;
    }
  }
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (solid && solid[c]) continue;
    const o = c * 6;
    u[c] -= 0.5 * (p[T[o + 1]] - p[T[o]]);
    v[c] -= 0.5 * (p[T[o + 3]] - p[T[o + 2]]);
    w[c] -= 0.5 * (p[T[o + 5]] - p[T[o + 4]]);
    if ((i === 0 && !open?.[0]) || (i === nx - 1 && !open?.[1])) u[c] = 0;
    if ((j === 0 && !open?.[2]) || (j === ny - 1 && !open?.[3])) v[c] = 0;
    if ((k === 0 && !open?.[4]) || (k === nz - 1 && !open?.[5])) w[c] = 0;
  }
}

// ─────────────── the box that follows the smoke

/** The same air in another box of cells; what lies outside the new one is left behind, and new cells start still and clear. */
function rewindow(state, lo, n) {
  const [from, old] = [state.lo, state.n];
  if (from.every((x, k) => x === lo[k]) && old.every((x, k) => x === n[k])) return;
  const move = (f, scale) => {
    const [ox, oy, oz] = old.map((x) => x * scale);
    const [nx, ny, nz] = n.map((x) => x * scale);
    const [dx, dy, dz] = lo.map((x, k) => (x - from[k]) * scale);
    const out = new Float32Array(nx * ny * nz);
    const [a, b] = [Math.max(0, -dx), Math.min(nx, ox - dx)];
    if (b > a) for (let k = Math.max(0, -dz); k < Math.min(nz, oz - dz); k++) for (let j = Math.max(0, -dy); j < Math.min(ny, oy - dy); j++) { const s = dx + (j + dy) * ox + (k + dz) * ox * oy; out.set(f.subarray(s + a, s + b), a + j * nx + k * nx * ny); }
    return out;
  };
  for (const k of FIELDS) state[k] = move(state[k], 1);
  if (state.hi) for (const k of ['density', 'flame']) state.hi[k] = move(state.hi[k], state.hi.by);
  state.lo = [...lo];
  state.n = [...n];
  state.solid = null;
  state.around = null;
}

/** The box around everything worth keeping (in cells of the whole domain), or null when there is none. */
function smokeBox(state, threshold) {
  const [nx, ny, nz] = state.n;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-1, -1, -1];
  const { density, fuel, flame, temperature } = state;
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (density[c] <= threshold && fuel[c] <= threshold && flame[c] <= threshold && temperature[c] <= threshold * 4) continue;
    if (i < lo[0]) lo[0] = i; if (i > hi[0]) hi[0] = i; if (j < lo[1]) lo[1] = j; if (j > hi[1]) hi[1] = j; if (k < lo[2]) lo[2] = k; if (k > hi[2]) hi[2] = k;
  }
  return hi[0] < 0 ? null : { lo: lo.map((x, a) => x + state.lo[a]), hi: hi.map((x, a) => x + state.lo[a]) };
}

// ─────────────── detail the solver does not carry

const TILE = 32;
let tile = null;
/** A repeating block of small swirls: noise with everything coarser than two cells taken out, and its curl, so it neither gathers nor thins. */
function swirls() {
  if (tile) return tile;
  let s = 1234567;
  const random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  const at = (i, j, k) => (i & 31) + (j & 31) * TILE + (k & 31) * TILE * TILE;
  const potential = [0, 1, 2].map(() => {
    const raw = Float32Array.from({ length: TILE ** 3 }, random);
    const soft = (f, step) => { let g = f; for (const d of [[step, 0, 0], [0, step, 0], [0, 0, step]]) { const h = new Float32Array(TILE ** 3); for (let k = 0; k < TILE; k++) for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) h[at(i, j, k)] = g[at(i, j, k)] / 2 + (g[at(i + d[0], j + d[1], k + d[2])] + g[at(i - d[0], j - d[1], k - d[2])]) / 4; g = h; } return g; };
    const fine = soft(raw, 1);
    const coarse = soft(fine, 2);
    return fine.map((x, i) => x - coarse[i]);
  });
  const out = new Float32Array(TILE ** 3 * 3);
  let sum = 0;
  for (let k = 0; k < TILE; k++) for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
    const d = (f, a) => f[at(i + (a === 0), j + (a === 1), k + (a === 2))] - f[at(i - (a === 0), j - (a === 1), k - (a === 2))];
    const c = [d(potential[2], 1) - d(potential[1], 2), d(potential[0], 2) - d(potential[2], 0), d(potential[1], 0) - d(potential[0], 1)];
    out.set(c, at(i, j, k) * 3);
    sum += c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  }
  const scale = 1 / Math.sqrt(sum / TILE ** 3);
  tile = out.map((x) => x * scale);
  return tile;
}

/** Moves the fine density and flame on by one step, with the solver's air and small swirls as strong as the air is unsteady there. */
function fineStep(state, { dt, strength, scale, shift, dissipation }) {
  const { hi, u, v, w, solid, burned } = state;
  const [nx, ny, nz] = state.n;
  const by = hi.by;
  const [hx, hy, hz] = state.n.map((x) => x * by);
  const [sy, sz] = [nx, nx * ny];
  const [hsy, hsz] = [hx, hx * hy];
  const size = nx * ny * nz;
  // How unsteady: each cell's air against the mean of those around it, the smallest swirls the solver has.
  const unrest = new Float32Array(size);
  let fastest = 0;
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    fastest = Math.max(fastest, Math.abs(u[c]), Math.abs(v[c]), Math.abs(w[c]));
    let e = 0;
    for (const f of [u, v, w]) { const m = (f[i ? c - 1 : c] + f[i < nx - 1 ? c + 1 : c] + f[j ? c - sy : c] + f[j < ny - 1 ? c + sy : c] + f[k ? c - sz : c] + f[k < nz - 1 ? c + sz : c]) / 6; e += (f[c] - m) ** 2; }
    unrest[c] = Math.sqrt(e);
  }
  // Only where there is, or may arrive, something.
  const reach = Math.ceil(fastest * dt) + 1;
  const busy = new Uint8Array(size);
  for (let k = 0; k < hz; k++) for (let j = 0; j < hy; j++) for (let i = 0, c = j * hsy + k * hsz; i < hx; i++, c++) if (hi.density[c] > 1e-5 || hi.flame[c] > 1e-5) busy[((i / by) | 0) + ((j / by) | 0) * sy + ((k / by) | 0) * sz] = 1;
  let wide = busy;
  for (const [step, count, pos] of [[1, nx, (c) => c % nx], [sy, ny, (c) => Math.floor(c / sy) % ny], [sz, nz, (c) => Math.floor(c / sz)]]) {
    const next = new Uint8Array(size);
    for (let c = 0; c < size; c++) if (wide[c]) { const at = pos(c); for (let d = Math.max(-reach, -at); d <= Math.min(reach, count - 1 - at); d++) next[c + d * step] = 1; }
    wide = next;
  }
  const density = new Float32Array(hi.density.length);
  const flame = new Float32Array(hi.density.length);
  const S = swirls();
  const force = strength * 2 ** (-5 / 6) * 2;
  const fade = dissipation ** dt;
  const dim = 0.86 ** dt;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = i + j * sy + k * sz;
    const burn = burned[c];
    if ((!wide[c] && !burn) || solid?.[c]) continue;
    for (let kk = k * by; kk < (k + 1) * by; kk++) for (let jj = j * by; jj < (j + 1) * by; jj++) for (let ii = i * by; ii < (i + 1) * by; ii++) {
      const x = Math.max(0, Math.min(nx - 1.0001, (ii + 0.5) / by - 0.5));
      const y = Math.max(0, Math.min(ny - 1.0001, (jj + 0.5) / by - 0.5));
      const z = Math.max(0, Math.min(nz - 1.0001, (kk + 0.5) / by - 0.5));
      const [a, b, d] = [x | 0, y | 0, z | 0];
      const [p, q, r] = [x - a, y - b, z - d];
      const at = a + b * sy + d * sz;
      const sample = (f) => ((f[at] * (1 - p) + f[at + 1] * p) * (1 - q) + (f[at + sy] * (1 - p) + f[at + sy + 1] * p) * q) * (1 - r) + ((f[at + sz] * (1 - p) + f[at + sz + 1] * p) * (1 - q) + (f[at + sy + sz] * (1 - p) + f[at + sy + sz + 1] * p) * q) * r;
      let [vx, vy, vz] = [sample(u), sample(v), sample(w)];
      const e = sample(unrest) * force;
      if (e > 1e-6) {
        // The swirls belong to places in the domain, whatever box the smoke is in, and drift as time goes on.
        const X = (ii + state.lo[0] * by) * scale + shift;
        const Y = (jj + state.lo[1] * by) * scale + shift * 0.7;
        const Z = (kk + state.lo[2] * by) * scale - shift * 0.4;
        const [A, B, D] = [Math.floor(X), Math.floor(Y), Math.floor(Z)];
        const [P, Q, R] = [X - A, Y - B, Z - D];
        for (let g = 0; g < 8; g++) {
          const weight = (g & 1 ? P : 1 - P) * (g & 2 ? Q : 1 - Q) * (g & 4 ? R : 1 - R) * e;
          const o = (((A + (g & 1)) & 31) + ((B + ((g >> 1) & 1)) & 31) * TILE + ((D + (g >> 2)) & 31) * TILE * TILE) * 3;
          vx += S[o] * weight; vy += S[o + 1] * weight; vz += S[o + 2] * weight;
        }
      }
      const X = Math.max(0, Math.min(hx - 1.0001, ii - dt * by * vx));
      const Y = Math.max(0, Math.min(hy - 1.0001, jj - dt * by * vy));
      const Z = Math.max(0, Math.min(hz - 1.0001, kk - dt * by * vz));
      const [A, B, D] = [X | 0, Y | 0, Z | 0];
      const [P, Q, R] = [X - A, Y - B, Z - D];
      const o = A + B * hsy + D * hsz;
      const take = (f) => ((f[o] * (1 - P) + f[o + 1] * P) * (1 - Q) + (f[o + hsy] * (1 - P) + f[o + hsy + 1] * P) * Q) * (1 - R) + ((f[o + hsz] * (1 - P) + f[o + hsz + 1] * P) * (1 - Q) + (f[o + hsy + hsz] * (1 - P) + f[o + hsy + hsz + 1] * P) * Q) * R;
      const h = ii + jj * hsy + kk * hsz;
      density[h] = (take(hi.density) + burn * 0.6) * fade;
      flame[h] = Math.min(1, take(hi.flame) + burn * 6) * dim;
    }
  }
  hi.density = density;
  hi.flame = flame;
}

const dissolve = (fields, speed, log, dt) => {
  const less = dt / Math.max(1, speed);
  const keep = Math.max(0, 1 - less);
  for (const f of fields) for (let c = 0; c < f.length; c++) if (f[c] > 0) f[c] = log ? f[c] * keep : Math.max(0, f[c] - less);
};

/** A flow's speeds at its corners, in world units a second: its own movement and out along its normals. */
function flowMotion(doc, flow, was, fps) {
  const s = flow.smokeFlow;
  if (!s.useVelocity) return null;
  const now = worldVerts(doc, flow);
  const mesh = s.velocityNormal ? evaluatedMesh(doc, flow) : null;
  const out = mesh ? vertexNormals({ ...mesh, verts: now }) : null;
  const before = was?.length === now.length ? was : now;
  return now.map((p, i) => { const own = v3.mul(v3.sub(p, before[i]), fps * (s.velocityFactor ?? 1)); return out ? v3.add(own, v3.mul(out[i], s.velocityNormal)) : own; });
}

/** Smoke in cells that something has moved into goes to the free cells beside them instead of vanishing. */
function pushAside(state, solid) {
  const [nx, ny, nz] = state.n;
  for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
    if (!solid[c] || (state.density[c] < 1e-6 && state.fuel[c] < 1e-6)) continue;
    const free = [];
    for (let r = 1; r <= 3 && !free.length; r++) for (let z = Math.max(0, k - r); z <= Math.min(nz - 1, k + r); z++) for (let y = Math.max(0, j - r); y <= Math.min(ny - 1, j + r); y++) for (let x = Math.max(0, i - r); x <= Math.min(nx - 1, i + r); x++) {
      if (Math.max(Math.abs(x - i), Math.abs(y - j), Math.abs(z - k)) !== r) continue;
      const o = x + y * nx + z * nx * ny;
      if (!solid[o]) free.push(o);
    }
    for (const f of [state.density, state.fuel, state.temperature, state.flame]) { const part = f[c] / (free.length || 1); for (const o of free) f[o] += part; f[c] = 0; }
    if (state.hi && free.length) {
      const { by, density } = state.hi;
      const block = (o, fn) => { const [x, y, z] = [o % nx, Math.floor(o / nx) % ny, Math.floor(o / (nx * ny))]; for (let a = 0; a < by; a++) for (let b = 0; b < by; b++) for (let d = 0; d < by; d++) fn(x * by + d + (y * by + b) * nx * by + (z * by + a) * nx * ny * by * by); };
      let sum = 0;
      block(c, (h) => { sum += density[h]; density[h] = 0; });
      for (const o of free) block(o, (h) => { density[h] += sum / (free.length * by ** 3); });
    }
  }
}

/** Bakes a smoke domain over the frame range. Flows are every object with `smokeFlow`, in the domain's box. */
export function bakeSmoke(doc, domain, { start = doc.frameStart, end = doc.frameEnd, onProgress = null } = {}) {
  runThrough(doc, smokeFrames(doc, domain, { start, end }), { start, end, onProgress });
  return simCache.get(domain.id);
}

/** The same, a frame each time it is asked. `own`: settings in place of the domain's; `keep(made)` takes what is made instead of the shared cache. */
export function* smokeFrames(doc, domain, { start, end, own = null, keep = (made) => simCache.set(domain.id, made) }) {
  const s0 = { ...defaultSmokeDomain(), noise: false, adaptive: false, dissolve: false, ...domain.smoke, ...own };
  setFrame(doc, start);
  const grid = domainGrid(doc, domain, s0.res);
  const N = grid.n;
  const state = createSmokeState(N);
  state.lo = [0, 0, 0];
  const by = s0.noise ? Math.max(2, Math.min(6, Math.round(s0.noiseScale ?? 2))) : 1;
  const flows = doc.objects.filter((o) => o.smokeFlow && o !== domain && isVisible(doc, o));
  const frames = {};
  const obstacles = makeObstacles(doc, domain, grid);
  const was = new Map();
  startGuides(domain);
  const keepAir = airNeeded(doc, domain);
  let shift = 0;
  const made = { kind: 'SMOKE', min: grid.min, max: grid.max, n: N.map((x) => x * by), start, end: start, frames, fps: doc.fps };
  if (by > 1) state.hi = { by, density: new Float32Array(state.density.length * by ** 3), flame: new Float32Array(state.density.length * by ** 3) };
  for (let f = start; f <= end; f++) {
    setFrame(doc, f);
    const settings = { ...s0, ...domain.smoke, ...own };
    const pace = Math.max(0, settings.timeScale ?? 1);
    const steps = Math.max(1, Math.ceil(pace - 1e-9));
    const dt = pace / steps;
    const running = flows.filter((flow) => f >= flow.smokeFlow.start && f <= flow.smokeFlow.end);
    if (settings.adaptive) {
      // The box: around the smoke and whatever gives off more, with room for how far the air can carry it.
      const grow = Math.max(0, Math.round(settings.adaptiveGrow ?? 0));
      const seen = smokeBox(state, settings.adaptiveThreshold ?? 0.02);
      let [lo, hi] = seen ? [seen.lo, seen.hi] : [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
      for (const flow of running) for (const p of worldVerts(doc, flow)) for (let k = 0; k < 3; k++) { const c = Math.floor((p[k] - grid.min[k]) / grid.cell[k]); lo[k] = Math.min(lo[k], c); hi[k] = Math.max(hi[k], c); }
      let fastest = 0;
      for (const q of [state.u, state.v, state.w]) for (let c = 0; c < q.length; c++) if (q[c] > fastest) fastest = q[c]; else if (-q[c] > fastest) fastest = -q[c];
      const room = Math.max(1, Math.round(settings.adaptiveMargin ?? 4)) + Math.ceil(Math.min(fastest * pace, 8));
      if (lo[0] === Infinity) { lo = N.map((n) => n >> 1); hi = [...lo]; }
      lo = lo.map((x, k) => Math.max(-grow, Math.min(N[k] + grow - 4, x - room)));
      hi = hi.map((x, k) => Math.max(lo[k] + 3, Math.min(N[k] + grow - 1, x + room)));
      rewindow(state, lo, hi.map((x, k) => x - lo[k] + 1));
      const free = settings.borders === 'OPEN';
      state.open = [0, 1, 2].flatMap((k) => [free || grow > 0 || lo[k] > 0, free || grow > 0 || hi[k] < N[k] - 1]);
    } else state.open = settings.borders === 'OPEN' ? state.open ?? Array(6).fill(true) : null;
    const [nx, ny, nz] = state.n;
    const size = nx * ny * nz;
    const box = { min: grid.min.map((x, k) => x + state.lo[k] * grid.cell[k]), cell: grid.cell, n: state.n };
    // World units a second → cells a step.
    const unit = grid.cell.map((c) => 1 / (c * doc.fps * Math.max(0.1, pace)));
    const wall = obstacles.at(f, box, state.lo);
    if (wall) {
      const fresh = wall.solid !== state.solid;
      if (fresh && wall.moving) pushAside(state, wall.solid);
      state.solid = wall.solid;
      const scaled = (k) => wall.velocity && Float32Array.from({ length: size }, (_, c) => wall.velocity[c * 3 + k] * unit[k]);
      [state.solidU, state.solidV, state.solidW] = [scaled(0), scaled(1), scaled(2)];
    } else state.solid = null;
    for (const flow of running) {
      const s = flow.smokeFlow;
      const motion = flowMotion(doc, flow, was.get(flow), doc.fps);
      const { mask, velocity } = voxelize(doc, flow, box, { motion: motion ?? [] });
      for (let c = 0; c < size; c++) {
        if (!mask[c] || state.solid?.[c]) continue;
        const amount = s.amount * 0.4 * pace;
        if (s.kind === 'FIRE' || s.kind === 'BOTH') { state.fuel[c] = Math.min(1.5, state.fuel[c] + amount); state.temperature[c] += s.temperature * 0.2 * pace; }
        if (s.kind === 'SMOKE' || s.kind === 'BOTH') { state.density[c] = Math.min(1.5, state.density[c] + amount); state.temperature[c] += s.temperature * 0.2 * pace; }
        if (motion) { state.u[c] = velocity[c * 3] * unit[0]; state.v[c] = velocity[c * 3 + 1] * unit[1]; state.w[c] = velocity[c * 3 + 2] * unit[2]; }
        state.u[c] += s.velocity[0] * 0.05 * pace;
        state.v[c] += s.velocity[1] * 0.05 * pace;
        state.w[c] += s.velocity[2] * 0.05 * pace;
      }
      if (state.hi && s.kind !== 'FIRE') {
        const fine = voxelize(doc, flow, { min: box.min, cell: grid.cell.map((c) => c / by), n: state.n.map((x) => x * by) });
        for (let c = 0; c < fine.length; c++) if (fine[c]) state.hi.density[c] = Math.min(1.5, state.hi.density[c] + s.amount * 0.4 * pace);
      }
    }
    for (const flow of flows) if (flow.smokeFlow.useVelocity) was.set(flow, worldVerts(doc, flow));
    const place = (x, y, z) => [box.min[0] + (x + 0.5) * grid.cell[0], box.min[1] + (y + 0.5) * grid.cell[1], box.min[2] + (z + 0.5) * grid.cell[2]];
    // Force fields blow the air (as in Blender, where smoke has its field weights): the force at each cell's centre,
    // in the same units the flows' velocities are given.
    const fields = prepareFields(doc, { exclude: domain, weights: settings.fieldWeights }).filter((r) => r.kind !== 'BOID' && r.f.source !== domain.id);
    if (fields.length) {
      for (let z = 0, c = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, c++) {
        if (state.solid?.[c]) continue;
        const p = place(x, y, z);
        const vel = [state.u[c] / 0.05, state.v[c] / 0.05, state.w[c] / 0.05];
        for (const ready of fields) {
          const force = forceOf(ready, p, vel);
          state.u[c] += (force[0] * 0.05 * pace) / doc.fps;
          state.v[c] += (force[1] * 0.05 * pace) / doc.fps;
          state.w[c] += (force[2] * 0.05 * pace) / doc.fps;
        }
      }
    }
    const guide = guideAt(doc, domain, settings, box, f, state.lo);
    for (let s = 0; s < steps; s++) {
      if (guide) steer(state, guide, unit, steps);
      smokeStep(state, { buoyancy: settings.buoyancy * settings.heat, vorticity: settings.vorticity, dissipation: settings.dissipation, dt });
      if (state.hi) { shift += 0.15 * dt * (settings.noiseTime ?? 1); fineStep(state, { dt, strength: settings.noiseStrength ?? 1, scale: Math.max(0.05, settings.noisePosition ?? 1), shift, dissipation: settings.dissipation }); }
      if (settings.dissolve) {
        dissolve([state.density, state.temperature], settings.dissolveSpeed ?? 25, settings.dissolveLog !== false, dt);
        if (state.hi) dissolve([state.hi.density], settings.dissolveSpeed ?? 25, settings.dissolveLog !== false, dt);
      }
    }
    const max = box.min.map((x, k) => (state.lo[k] + state.n[k] === N[k] ? grid.max[k] : x + state.n[k] * grid.cell[k]));
    const seen = state.hi ?? state;
    frames[f] = { density: packField(seen.density), flame: packField(seen.flame), n: state.n.map((x) => x * by), min: box.min, max, cells: size };
    if (keepAir) {
      const air = new Float32Array(size * 3);
      for (let c = 0; c < size; c++) { air[c * 3] = state.u[c] / unit[0]; air[c * 3 + 1] = state.v[c] / unit[1]; air[c * 3 + 2] = state.w[c] / unit[2]; }
      frames[f].air = { n: [...state.n], min: box.min, cell: grid.cell, velocity: air };
    }
    made.end = f;
    keep(made);
    simChanged();
    yield f;
  }
}

/** Draws the air towards a guide's speeds, where it has any. */
function steer(state, guide, unit, steps) {
  const k = 1 - (1 - guide.share) ** (1 / steps);
  [state.u, state.v, state.w].forEach((f, a) => {
    const off = new Float32Array(f.length);
    for (let c = 0; c < f.length; c++) if (guide.weight[c] > 0) off[c] = guide.velocity[c * 3 + a] * unit[a] - f[c];
    const soft = guide.blur(off);
    for (let c = 0; c < f.length; c++) if (guide.weight[c] > 0 && !state.solid?.[c]) f[c] += k * soft[c];
  });
}

const packField = (field) => { const out = new Uint8Array(field.length); for (let i = 0; i < field.length; i++) out[i] = Math.min(255, Math.round(Math.max(0, field[i]) * 170)); return out; };
