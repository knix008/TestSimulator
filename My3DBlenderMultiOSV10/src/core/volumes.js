// What fills a space: a medium per cell as a material's volume tree describes it, with colours of its own for scattering, for what it
// takes away and for what it gives off. The renderer follows rays through it (mediaWalk) and asks how much light gets across (mediaThrough).
import { evalVolume, treeUses } from './nodes.js';
import { everyNode, objectRecord, rows } from './shadepoint.js';
import { phaseTable } from './shadelobes.js';
import { now } from './shutter.js';

/** Numbers per cell: scattering ×3, extinction ×3, glow ×3, how far forward it scatters. */
export const CELL = 10;

/**
 * A volume record from a tree: { min, max, n, sigma (the densest extinction), density…, medium? }. `grid`: { min, max, n, cell };
 * `inside`: the cells that count, all without it; `read(c)`: the named values of a cell (density, flame, temperature, color …).
 * `place`: the grid's box → the world, as a matrix, when it does not stand straight in it.
 */
export function mediumFromTree(graph, { id, grid, inside = null, read = null, object = null, place = null, images = null }) {
  const [nx, ny, nz] = grid.n;
  const cells = nx * ny * nz;
  const data = new Float32Array(cells * CELL);
  const fixed = !read && !place && [...everyNode(graph)].every((n) => !/^(TEX_|GEOMETRY_INFO|ATTRIBUTE|VOLUME_INFO|GROUP|SCRIPT)/.test(n.type));
  let [most, first, phase, single] = [0, null, null, true];
  let known = null;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = i + j * nx + k * nx * ny;
    if (inside && !inside[c]) continue;
    const volume = read?.(c) ?? null;
    // Nothing named is here: an empty cell of a simulation or a file.
    if (volume?.empty) continue;
    let v = fixed ? known : null;
    if (!v) {
      let position = [grid.min[0] + (i + 0.5) * grid.cell[0], grid.min[1] + (j + 0.5) * grid.cell[1], grid.min[2] + (k + 0.5) * grid.cell[2]];
      if (place) { const e = place.elements; position = [0, 1, 2].map((r) => e[r] * position[0] + e[r + 4] * position[1] + e[r + 8] * position[2] + e[r + 12]); }
      v = evalVolume(graph, { position, normal: [0, 0, 1], uv: [0, 0], volume, object, images });
      known = v;
    }
    if (!v) continue;
    const s = v.scatter ?? (v.absorb ? [0, 0, 0] : v.color.map((x) => x * v.density));
    const t = v.total ?? (v.absorb ? v.color.map((x) => (1 - x) * v.density) : [v.density, v.density, v.density]);
    // An Emission node wired as a volume only glows.
    const e = v.emission ?? [0, 0, 0];
    for (let q = 0; q < 3; q++) { data[c * CELL + q] = Math.max(0, s[q]); data[c * CELL + 3 + q] = Math.max(0, t[q], s[q]); data[c * CELL + 6 + q] = Math.max(0, e[q]); }
    data[c * CELL + 9] = v.anisotropy ?? 0;
    most = Math.max(most, data[c * CELL + 3], data[c * CELL + 4], data[c * CELL + 5]);
    phase ??= v.phase ?? null;
    if (!first) first = v; else if (single && (v.absorb !== first.absorb || Math.abs((v.anisotropy ?? 0) - (first.anisotropy ?? 0)) > 1e-4 || v.color.some((x, q) => Math.abs(x - first.color[q]) > 1e-3) || v.density > 0 && first.density > 0 && e.some((x, q) => Math.abs(x / v.density - first.emission[q] / first.density) > 1e-3))) single = false;
  }
  if (!first) return null;
  const glow = data.some((x, i) => i % CELL >= 6 && i % CELL < 9 && x > 0);
  if (most <= 0 && !glow) return null;
  // Something must happen often enough for the glow to be seen.
  const span = Math.max(...[0, 1, 2].map((q) => grid.max[q] - grid.min[q]));
  const sigma = Math.max(most, glow ? 4 / span : 0);
  const density = new Uint8Array(cells);
  const simple = single && !phase && !place && (!first.total || (first.absorb || first.total[0] > 0 && first.total.every((x) => Math.abs(x - first.total[0]) < 1e-6 * Math.max(1, x)))) && first.density > 0;
  for (let c = 0; c < cells; c++) density[c] = Math.round((Math.max(data[c * CELL + 3], data[c * CELL + 4], data[c * CELL + 5]) / sigma) * 255);
  const out = { id, min: grid.min, max: grid.max, n: grid.n, density, flame: null, sigma, albedo: [...first.color], emission: first.emission.map((x) => x / Math.max(1e-6, first.density)), flameColor: [0, 0, 0], anisotropy: first.anisotropy ?? 0, absorb: first.absorb };
  if (simple && first.absorb) { out.sigma = first.density; let top = 0; for (let c = 0; c < cells; c++) { const x = first.color.reduce((a, q, i) => Math.max(a, q < 1 ? data[c * CELL + 3 + i] / (1 - q) : 0), 0); top = Math.max(top, x); } out.sigma = top || first.density; for (let c = 0; c < cells; c++) density[c] = Math.round((first.color.reduce((a, q, i) => Math.max(a, q < 1 ? data[c * CELL + 3 + i] / (1 - q) : 0), 0) / out.sigma) * 255); }
  if (!simple) { out.medium = data; out.absorb = false; if (phase) out.phase = phase; }
  if (place) {
    const p = place.clone();
    out.inverse = rows(p.invert());
    out.box = { min: grid.min, max: grid.max };
    // Where it lies in the world, for those who only want to know that.
    const e = place.elements;
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((m) => [m & 1 ? grid.max[0] : grid.min[0], m & 2 ? grid.max[1] : grid.min[1], m & 4 ? grid.max[2] : grid.min[2]]).map((q) => [0, 1, 2].map((r) => e[r] * q[0] + e[r + 4] * q[1] + e[r + 8] * q[2] + e[r + 12]));
    out.min = [0, 1, 2].map((k) => Math.min(...corners.map((q) => q[k])));
    out.max = [0, 1, 2].map((k) => Math.max(...corners.map((q) => q[k])));
  }
  return out;
}

/** A material's tree that fills an object, or null. */
export const volumeTree = (materials) => materials.find((m) => m?.useNodes && m.nodes && treeUses(m.nodes, 'Volume'))?.nodes ?? null;

/** The air of the world, when its tree has a Volume: everywhere, worked out where the ray is. `bounds`: the scene's box. */
export function worldMedium(world, bounds, images = null) {
  if (!world?.nodes || !treeUses(world.nodes, 'Volume')) return null;
  const size = [0, 1, 2].map((k) => Math.max(1, bounds.max[k] - bounds.min[k]));
  let sigma = 0;
  let first = null;
  let fixed = true;
  for (let i = 0; i < 400; i++) {
    // Evenly spread places in and around the scene.
    const q = [0.754877, 0.569840, 0.438579].map((g, k) => bounds.min[k] - size[k] * 0.5 + size[k] * 2 * ((0.5 + g * i) % 1));
    const v = evalVolume(world.nodes, { position: q, normal: [0, 0, 1], uv: [0, 0], images });
    if (!v) return null;
    const c = cellOf(v);
    sigma = Math.max(sigma, c[3], c[4], c[5]);
    if (!first) first = { v, c }; else if (c.some((x, k) => Math.abs(x - first.c[k]) > 1e-6)) fixed = false;
  }
  const glow = first.c.some((x, k) => k >= 6 && k < 9 && x > 0);
  if (sigma <= 0 && !glow) return null;
  return { id: 'world', everywhere: true, sigma: Math.max(1e-6, fixed ? sigma : sigma * 1.5, glow ? 0.02 : 0), cell: fixed ? Float32Array.from(first.c) : null, nodes: fixed ? null : world.nodes, phase: first.v.phase ?? null, anisotropy: first.v.anisotropy ?? 0 };
}
function cellOf(v) {
  const s = v.scatter ?? (v.absorb ? [0, 0, 0] : v.color.map((x) => x * v.density));
  const t = v.total ?? (v.absorb ? v.color.map((x) => (1 - x) * v.density) : [v.density, v.density, v.density]);
  return [...s, ...t.map((x, k) => Math.max(x, s[k])), ...(v.emission ?? [0, 0, 0]), v.anisotropy ?? 0].map((x) => Math.max(-1e9, x));
}

// ─────────────── following rays

const apply = (m, p, w) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3] * w, m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7] * w, m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11] * w];

/** Where a ray is inside a volume: [near, far], or null. */
export function mediumSpan(v, o, d, tMax) {
  if (v.everywhere) return [0, tMax];
  const box = v.box ?? v;
  if (v.inverse) { o = apply(v.inverse, o, 1); d = apply(v.inverse, d, 0); }
  let near = 0;
  let far = tMax;
  for (let k = 0; k < 3; k++) {
    const inv = 1 / d[k];
    let t0 = (box.min[k] - o[k]) * inv;
    let t1 = (box.max[k] - o[k]) * inv;
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > near) near = t0;
    if (t1 < far) far = t1;
    if (near > far) return null;
  }
  return [near, far];
}

/** Values between the cells around a point: `width` numbers a cell, `count` of them from `from` on, into `out`. */
function between(v, field, width, p, out, count) {
  const [nx, ny, nz] = v.n;
  const box = v.box ?? v;
  if (v.inverse) p = apply(v.inverse, p, 1);
  const place = (k, n) => { const x = ((p[k] - box.min[k]) / (box.max[k] - box.min[k])) * n - 0.5; const f = Math.max(0, Math.min(n - 1, x)); const i = Math.min(Math.floor(f), Math.max(0, n - 2)); return [i, f - i, n > 1 ? 1 : 0]; };
  const [[i, u, di], [j, w, dj], [k, t, dk]] = [place(0, nx), place(1, ny), place(2, nz)];
  for (let q = 0; q < count; q++) out[q] = 0;
  for (let c = 0; c < 8; c++) {
    const g = (c & 1 ? u : 1 - u) * (c & 2 ? w : 1 - w) * (c & 4 ? t : 1 - t);
    if (g <= 0) continue;
    const at = (i + (c & 1 ? di : 0) + (j + (c & 2 ? dj : 0)) * nx + (k + (c & 4 ? dk : 0)) * nx * ny) * width;
    for (let q = 0; q < count; q++) out[q] += field[at + q] * g;
  }
  return out;
}

/** How far what is at a point travels in one unit of time; nothing beyond the cells. */
function flowAt(b, p, out) {
  const [nx, ny, nz] = b.n;
  const box = b.box ?? b;
  if (b.inverse) p = apply(b.inverse, p, 1);
  const [x, y, z] = [0, 1, 2].map((k) => ((p[k] - box.min[k]) / (box.max[k] - box.min[k])) * b.n[k] - 0.5);
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  out[0] = out[1] = out[2] = 0;
  for (let c = 0; c < 8; c++) {
    const [a, e, f] = [i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2)];
    if (a < 0 || e < 0 || f < 0 || a >= nx || e >= ny || f >= nz) continue;
    const g = (c & 1 ? x - i : 1 - x + i) * (c & 2 ? y - j : 1 - y + j) * (c & 4 ? z - k : 1 - z + k);
    const at = (a + e * nx + f * nx * ny) * 3;
    for (let q = 0; q < 3; q++) out[q] += b.field[at + q] * g;
  }
  return out;
}
const flow = [0, 0, 0];
/** Where what is at a point now was when the grids were as they are written; null when that is outside them. Two steps, so that it follows bends. */
function carried(v, p) {
  const t = now - v.blur.offset;
  flowAt(v.blur, p, flow);
  flowAt(v.blur, [p[0] - flow[0] * t, p[1] - flow[1] * t, p[2] - flow[2] * t], flow);
  const from = [p[0] - flow[0] * t, p[1] - flow[1] * t, p[2] - flow[2] * t];
  const box = v.box ?? v;
  const q = v.inverse ? apply(v.inverse, from, 1) : from;
  return q.some((x, k) => x < box.min[k] || x > box.max[k]) ? null : from;
}

const cell = new Float64Array(CELL);
const one = new Float64Array(1);
/** The medium at a point: CELL numbers, in an array used again by the next call. */
export function mediumAt(v, p, images = null) {
  if (v.cell) { cell.set(v.cell); return cell; }
  if (v.nodes) { const m = evalVolume(v.nodes, { position: p, normal: [0, 0, 1], uv: [0, 0], images }); if (m) cell.set(cellOf(m)); else cell.fill(0); return cell; }
  if (v.blur && now !== null) { p = carried(v, p); if (!p) { cell.fill(0); return cell; } }
  if (v.medium) return between(v, v.medium, CELL, p, cell, CELL);
  const d = (between(v, v.density, 1, p, one, 1)[0] / 255) * v.sigma;
  const flame = v.flame ? (between(v, v.flame, 1, p, one, 1)[0] / 255) * v.sigma : 0;
  for (let k = 0; k < 3; k++) {
    cell[k] = v.absorb ? 0 : d * v.albedo[k];
    cell[3 + k] = v.absorb ? d * (1 - v.albedo[k]) : d;
    cell[6 + k] = v.emission[k] * d + v.flameColor[k] * flame;
  }
  cell[9] = v.anisotropy ?? 0;
  return cell;
}

/** The share of each colour of light that gets through along a way (ratio tracking); null when nothing does. */
export function mediaThrough(media, o, d, tMax, random, images) {
  const tr = [1, 1, 1];
  for (const v of media) {
    const span = mediumSpan(v, o, d, tMax);
    if (!span) continue;
    if (v.cell) { const far = span[1] - span[0]; for (let c = 0; c < 3; c++) tr[c] *= Math.exp(-v.cell[3 + c] * far); continue; }
    let t = span[0];
    for (let guard = 0; guard < 1024; guard++) {
      t += -Math.log(1 - random()) / v.sigma;
      if (t >= span[1]) break;
      const m = mediumAt(v, [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], images);
      for (let c = 0; c < 3; c++) tr[c] *= Math.max(0, 1 - m[3 + c] / v.sigma);
      const most = Math.max(...tr);
      if (most < 0.1) { if (random() > 0.5) return null; for (let c = 0; c < 3; c++) tr[c] *= 2; }
    }
  }
  return Math.max(...tr) > 0 ? tr : null;
}

/**
 * Follows a ray through all the media up to tMax. `carry` (the light's colours) changes on the way, `glow(color)` gets what the media give off.
 * Answers where the ray scatters: { t, p, v, g }, null when it comes through, or { lost: true }.
 */
export function mediaWalk(media, o, d, tMax, random, carry, glow, images) {
  const spans = [];
  for (const v of media) { const s = mediumSpan(v, o, d, tMax); if (s && s[1] > s[0]) spans.push({ v, near: s[0], far: s[1] }); }
  let t = 0;
  for (let guard = 0; guard < 8192; guard++) {
    let sigma = 0;
    let next = Infinity;
    for (const s of spans) { if (t >= s.far) continue; if (t < s.near) { next = Math.min(next, s.near); continue; } sigma += s.v.sigma; next = Math.min(next, s.far); }
    if (next === Infinity) return null;
    if (sigma <= 0) { t = next; continue; }
    const step = -Math.log(1 - random()) / sigma;
    if (t + step >= next) { t = next; continue; }
    t += step;
    let pick = random() * sigma;
    let v = null;
    for (const s of spans) { if (t >= s.far || t < s.near) continue; v = s.v; pick -= v.sigma; if (pick <= 0) break; }
    if (!v) continue;
    const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const m = mediumAt(v, p, images);
    const top = Math.max(v.sigma, m[3], m[4], m[5]);
    if (m[6] > 0 || m[7] > 0 || m[8] > 0) glow([(carry[0] * m[6]) / top, (carry[1] * m[7]) / top, (carry[2] * m[8]) / top]);
    // Scatter as often as the light carried would, else go on with what is left: right for every colour at once.
    let [hits, all] = [0, 0];
    for (let c = 0; c < 3; c++) { const w = Math.max(1e-6, carry[c]); hits += w * m[c]; all += w * (m[c] + Math.max(0, top - m[3 + c])); }
    const chance = all > 0 ? hits / all : 0;
    if (chance > 0 && random() < chance) { for (let c = 0; c < 3; c++) carry[c] *= m[c] / (top * chance); return { t, p, v, g: m[9] }; }
    for (let c = 0; c < 3; c++) carry[c] *= Math.max(0, 1 - m[3 + c] / top) / (1 - chance || 1);
    const most = Math.max(carry[0], carry[1], carry[2]);
    if (most < 1e-3) { if (random() > 0.2) return { lost: true }; for (let c = 0; c < 3; c++) carry[c] *= 5; }
  }
  return { lost: true };
}

const shapeOf = (v, g) => (v.phase ? phaseTable(v.phase) : { at: (c) => (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * c) ** 1.5), sample: (r) => { if (Math.abs(g) < 1e-3) return 1 - 2 * r; const q = (1 - g * g) / (1 - g + 2 * g * r); return Math.max(-1, Math.min(1, (1 + g * g - q * q) / (2 * g))); } });
/** How a medium throws light about at a place: { at(cosine), sample(random) }. */
export const phaseAt = (event) => shapeOf(event.v, Math.max(-0.99, Math.min(0.99, event.g ?? 0)));

export { objectRecord };
