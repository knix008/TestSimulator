// Material removal simulation (no DOM): the stock as a tri-dexel model (cam-dexel.js: rays along X, Y and Z
// holding the intervals of material), every move sampled at half a cell and the cutter removed at each sample.
// The result is a voxel mesh of what is left with per-vertex colours: untouched stock grey, cut surfaces shaded
// by height, and cuts below the part's own surface (gouges) red.
import { createTriDexel, cutAt, dexelVolume, dexelMesh, intersectIntervals, partRays } from '../cad/cam-dexel.js';
import { dropCutter } from '../cad/cam-geom.js';
import { cutterOf, expandMoves, stockBox, stockVolume } from './cam-lib.js';

/** Trims a box tri-dexel to a cylinder about Z (rays outside the circle emptied, side rays cut to the chord). */
function trimToCylinder(td, s) {
  for (const g of Object.values(td.grids)) {
    for (let j = 0; j < g.nv; j++) for (let i = 0; i < g.nu; i++) {
      const u = g.u0 + (i + 0.5) * g.hu; const v = g.v0 + (j + 0.5) * g.hv;
      const k = j * g.nu + i;
      if (g.name === 'z') { if (Math.hypot(u - s.cx, v - s.cy) > s.r) g.rays[k] = []; continue; }
      // x rays: (u, v) = (y, z); y rays: (u, v) = (x, z).
      const off = g.name === 'x' ? u - s.cy : u - s.cx;
      if (Math.abs(off) >= s.r) { g.rays[k] = []; continue; }
      const h = Math.sqrt(s.r * s.r - off * off); const c = g.name === 'x' ? s.cx : s.cy;
      g.rays[k] = intersectIntervals(g.rays[k], [c - h, c + h]);
    }
  }
}

/** Trims a box tri-dexel to a solid stock: every ray keeps only the material inside the solid's mesh. */
function trimToSolid(td, mesh) {
  for (const g of Object.values(td.grids)) {
    const inside = partRays(mesh, g);
    for (let k = 0; k < g.rays.length; k++) g.rays[k] = intersectIntervals(g.rays[k], Array.from(inside[k]));
  }
}

/**
 * Runs the paths ([{ moves, tool }]) over the stock. Options: cell (mm), model (machiningModel, for the gouge
 * check), tol. Returns { mesh, removed, before, after, gouges, rapidCuts, samples }.
 */
export function simulateStock(stock, paths, { cell = 1, model = null, tol = 0.05, maxCells = 4e6 } = {}) {
  const b = stockBox(stock);
  const cells = ((b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0)) / cell ** 3;
  if (cells > maxCells) cell *= Math.cbrt(cells / maxCells);
  const td = createTriDexel(b, cell);
  if (stock.kind === 'cylinder') trimToCylinder(td, stock);
  if (stock.kind === 'solid' && stock.mesh) trimToSolid(td, stock.mesh);
  const before = dexelVolume(td);
  let rapidCuts = 0; let samples = 0;
  const step = cell * 0.5;
  for (const tp of paths) {
    const cutter = cutterOf(tp.tool);
    let pos = null;
    for (const m of expandMoves(tp.moves)) {
      if (!m.p || m.k === 'dwell') continue;
      if (!pos) { pos = m.p; continue; }
      const L = Math.hypot(m.p[0] - pos[0], m.p[1] - pos[1], m.p[2] - pos[2]);
      const n = Math.max(1, Math.ceil(L / step));
      for (let s = 1; s <= n; s++) {
        const t = s / n;
        const cut = cutAt(td, cutter, pos[0] + (m.p[0] - pos[0]) * t, pos[1] + (m.p[1] - pos[1]) * t, pos[2] + (m.p[2] - pos[2]) * t);
        if (cut && m.k === 'r') rapidCuts++;
        samples++;
      }
      pos = m.p;
    }
  }
  const after = dexelVolume(td);
  const mesh = dexelMesh(td);
  // The part's surface height over each Z ray (a fine flat probe), for the gouge check.
  let gouges = 0; const gouged = new Set();
  if (model) {
    const grid = model.grid(); const probe = { type: 'flat', r: 1e-4, rc: 0 };
    const g = td.grids.z;
    for (let j = 0; j < g.nv; j++) for (let i = 0; i < g.nu; i++) {
      const x = g.u0 + (i + 0.5) * g.hu; const y = g.v0 + (j + 0.5) * g.hv;
      if (x < model.lo[0] || x > model.hi[0] || y < model.lo[1] || y > model.hi[1]) continue;
      const h = dropCutter(grid, probe, x, y, -Infinity);
      if (!Number.isFinite(h)) continue;
      const ray = g.rays[j * g.nu + i];
      const top = ray.length ? ray[ray.length - 1] : -Infinity;
      if (h > model.lo[2] + 1e-6 && top < h - tol) { gouges++; gouged.add(`${i},${j}`); }
    }
  }
  mesh.colors = colorsOf(mesh, b, td, gouged);
  return { mesh, removed: before - after, before, after, volume: stockVolume(stock), gouges, rapidCuts, samples, cell };
}

/** Per-vertex colours: stock faces grey, cut faces by height (deep blue → light cyan), gouges red. */
function colorsOf(mesh, b, td, gouged) {
  const V = mesh.vertices; const C = new Float32Array(V.length);
  const g = td.grids.z; const e = td.cell * 1e-3;
  const onStock = (x, y, z) => Math.abs(z - b.z1) < e || Math.abs(z - b.z0) < e || Math.abs(x - b.x0) < e || Math.abs(x - b.x1) < e || Math.abs(y - b.y0) < e || Math.abs(y - b.y1) < e;
  const span = Math.max(1e-9, b.z1 - b.z0);
  // dexelMesh writes 4 vertices per quad: colour each quad as a whole.
  for (let q = 0; q < V.length / 12; q++) {
    let cx = 0; let cy = 0; let cz = 0; let stock = true;
    for (let k = 0; k < 4; k++) { const o = q * 12 + k * 3; cx += V[o] / 4; cy += V[o + 1] / 4; cz += V[o + 2] / 4; }
    for (let k = 0; k < 4; k++) { const o = q * 12 + k * 3; if (!onStock(V[o], V[o + 1], V[o + 2])) stock = false; }
    // A quad on a stock side plane whose centre is on it too counts as stock.
    if (!stock && onStock(cx, cy, cz) && (Math.abs(cz - b.z1) < e || Math.abs(cz - b.z0) < e)) stock = true;
    let col;
    if (stock) col = [0.62, 0.64, 0.68];
    else {
      const i = Math.floor((cx - g.u0) / g.hu); const j = Math.floor((cy - g.v0) / g.hv);
      if (gouged.has(`${i},${j}`)) col = [0.9, 0.18, 0.18];
      else { const t = Math.max(0, Math.min(1, (cz - b.z0) / span)); col = [0.15 + 0.35 * t, 0.35 + 0.45 * t, 0.75 + 0.2 * t]; }
    }
    for (let k = 0; k < 4; k++) { const o = q * 12 + k * 3; C[o] = col[0]; C[o + 1] = col[1]; C[o + 2] = col[2]; }
  }
  return C;
}
