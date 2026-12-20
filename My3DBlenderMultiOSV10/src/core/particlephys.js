// How particles of a system act on each other: flocks (boids) and liquids (double density relaxation, after Clavet, Beaudoin and Poulin).
// Everything here works on lists of { p, v }, in world space, and knows nothing about the scene.
import { v3 } from './mesh.js';

/** Who is within `reach` of whom: each pair once, as fn(i, j, distance, the way from i to j). */
export function eachPair(list, reach, fn) {
  const grid = new Map();
  const cellOf = (p) => [Math.floor(p[0] / reach), Math.floor(p[1] / reach), Math.floor(p[2] / reach)];
  list.forEach((b, i) => {
    const [x, y, z] = cellOf(b.p);
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const j of grid.get(`${x + dx},${y + dy},${z + dz}`) ?? []) {
        const d = v3.sub(list[j].p, b.p);
        const l = v3.len(d);
        // Two at one place have no direction between them: give them one, always the same.
        if (l < reach) fn(i, j, l, l > 1e-9 ? v3.mul(d, 1 / l) : v3.norm([Math.sin(i * 12.9 + j), Math.sin(i * 7.2 + j * 3.1), Math.cos(i + j * 5.3)]));
      }
    }
    const key = `${x},${y},${z}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  });
}

/** What each boid wants to do, as an acceleration: keep apart, fly as its neighbours do, stay with them, and go to the goal. */
export function boidWishes(list, system, goal = null) {
  const view = Math.max(1e-3, system.boidDistance ?? 1);
  const near = list.map(() => ({ n: 0, away: [0, 0, 0], v: [0, 0, 0], p: [0, 0, 0] }));
  eachPair(list, view, (i, j, l, dir) => {
    const push = 1 - l / view;
    near[i].away = v3.add(near[i].away, v3.mul(dir, -push)); near[j].away = v3.add(near[j].away, v3.mul(dir, push));
    near[i].v = v3.add(near[i].v, list[j].v); near[j].v = v3.add(near[j].v, list[i].v);
    near[i].p = v3.add(near[i].p, list[j].p); near[j].p = v3.add(near[j].p, list[i].p);
    near[i].n++; near[j].n++;
  });
  const top = system.boidSpeed ?? 3;
  return list.map((b, i) => {
    const s = near[i];
    let wish = [0, 0, 0];
    if (s.n) {
      // The mean push, so that a crowd does not burst.
      wish = v3.mul(s.away, ((system.boidSeparate ?? 1) * top * 3) / s.n);
      wish = v3.add(wish, v3.mul(v3.sub(v3.mul(s.v, 1 / s.n), b.v), (system.boidAlign ?? 1) * 4));
      wish = v3.add(wish, v3.mul(v3.sub(v3.mul(s.p, 1 / s.n), b.p), (system.boidCohere ?? 1) * 2));
    }
    if (goal) { const d = v3.sub(goal, b.p); const l = v3.len(d); if (l > 1e-6) wish = v3.add(wish, v3.mul(v3.sub(v3.mul(d, Math.min(top, l * 2) / l), b.v), (system.boidGoal ?? 1) * 1.5)); }
    const l = v3.len(wish);
    const most = top * 4;
    return l > most ? v3.mul(wish, most / l) : wish;
  });
}

/** A flying boid neither stops nor passes its top speed. */
export function boidSpeedLimit(v, system) {
  const top = system.boidSpeed ?? 3;
  const l = v3.len(v);
  if (l > top) return v3.mul(v, top / l);
  return l > 1e-6 && l < top * 0.3 ? v3.mul(v, (top * 0.3) / l) : v;
}

// What the kernels add up to for particles half a reach apart on a grid: the liquid at rest.
const REST = 2.67;
/** Pushes the particles of a liquid apart where they are crowded and draws them gently together where they are not, by moving them. */
export function relaxFluid(list, system) {
  const h = Math.max(1e-3, system.fluidRadius ?? 0.2);
  const pairs = [];
  const density = new Float64Array(list.length);
  const close = new Float64Array(list.length);
  eachPair(list, h, (i, j, l, dir) => {
    const q = 1 - l / h;
    pairs.push([i, j, q, dir]);
    density[i] += q * q; density[j] += q * q;
    close[i] += q * q * q; close[j] += q * q * q;
  });
  const stiff = (system.fluidStiffness ?? 0.5) * 0.06 * h;
  for (const [i, j, q, dir] of pairs) {
    const pressure = Math.max(-0.15, (density[i] + density[j]) / 2 / REST - 1);
    const near = (close[i] + close[j]) / 2 / REST;
    const move = Math.min(h * 0.12, stiff * (pressure * q + near * q * q * 2));
    for (let k = 0; k < 3; k++) { list[i].p[k] -= dir[k] * move; list[j].p[k] += dir[k] * move; }
  }
  return pairs;
}

/** Viscosity: neighbours come to move alike. `amount` 0…1 for one step. */
export function thickenFluid(list, pairs, amount) {
  if (!(amount > 0)) return;
  for (const [i, j, q] of pairs) {
    const w = Math.min(0.5, amount * q * 0.5);
    for (let k = 0; k < 3; k++) { const d = (list[j].v[k] - list[i].v[k]) * w; list[i].v[k] += d; list[j].v[k] -= d; }
  }
}

/** A strand's segments brought back to their lengths, the root held. */
export function holdStrand(points, lengths, passes = 4) {
  for (let n = 0; n < passes; n++) for (let i = 1; i < points.length; i++) {
    const d = v3.sub(points[i], points[i - 1]);
    const l = v3.len(d) || 1e-9;
    const fix = v3.mul(d, (lengths[i - 1] - l) / l);
    if (i === 1) points[i] = v3.add(points[i], fix);
    else { points[i] = v3.add(points[i], v3.mul(fix, 0.5)); points[i - 1] = v3.sub(points[i - 1], v3.mul(fix, 0.5)); }
  }
}
