// Ways from face to face over a surface with seams in it: whether two corners that lie side by side in space belong together on the surface too.
// A way goes the shortest from middle to middle, over seams as well; the first seam it meets says how far the surface holds together.
import { edgeKey, v3 } from './mesh.js';

/** How many faces far a way is followed. */
export const waySteps = (precision) => (precision > 0 ? Math.max(1, Math.round(64 * precision)) : 0);

/** The faces around each face as [face, whether a seam lies between], and the middles of all. `islands`: a number for every face; ways stay inside one. */
export function seamWays(mesh, islands) {
  const middles = mesh.faces.map((f) => f.reduce((s, v) => s.map((x, k) => x + mesh.verts[v][k] / f.length), [0, 0, 0]));
  const edges = new Map();
  mesh.faces.forEach((f, i) => f.forEach((v, k) => { const key = edgeKey(v, f[(k + 1) % f.length]); if (edges.has(key)) edges.get(key).push(i); else edges.set(key, [i]); }));
  const around = mesh.faces.map((f, i) => {
    const out = [];
    // The last corner's edge is the last to be tried: of ways equally long the order decides.
    for (let n = 0; n < f.length; n++) {
      const k = (2 * f.length - 2 - n) % f.length;
      const key = edgeKey(f[k], f[(k + 1) % f.length]);
      for (const j of edges.get(key)) if (j !== i && islands[j] === islands[i]) out.push([j, Boolean(mesh.marks?.seam?.[key])]);
    }
    return out;
  });
  return { middles, around, known: new Map() };
}

/** The last face before the first seam on the way between two faces; null when no seam is met, or the way takes more than `steps` faces. */
export function seamOnWay(ways, from, to, steps) {
  if (from === to || !steps) return null;
  const key = `${from},${to},${steps}`;
  if (!ways.known.has(key)) ways.known.set(key, search(ways, from, to, steps));
  return ways.known.get(key);
}
const { fround } = Math;
function search({ middles, around }, from, to, steps) {
  const gap = (a, b) => fround(v3.dist(middles[a], middles[b]));
  const seen = new Map([[from, { cost: 0, steps: 0, by: null, seam: false }]]);
  const done = new Set();
  const heap = [[0, from]];
  const push = (item) => { let i = heap.push(item) - 1; while (i) { const up = (i - 1) >> 1; if (heap[up][0] <= heap[i][0]) break; [heap[up], heap[i]] = [heap[i], heap[up]]; i = up; } };
  const pop = () => {
    const [top, last] = [heap[0], heap.pop()];
    if (!heap.length) return top;
    heap[0] = last;
    for (let i = 0; ;) {
      let small = i;
      for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[small][0]) small = c;
      if (small === i) return top;
      [heap[small], heap[i]] = [heap[i], heap[small]];
      i = small;
    }
  };
  while (heap.length) {
    const [, face] = pop();
    if (face === to) {
      if (seen.get(to).steps > steps) return null;
      let met = null;
      for (let f = to; f !== from; f = seen.get(f).by) if (seen.get(f).seam) met = seen.get(f).by;
      return met;
    }
    if (done.has(face)) continue;
    done.add(face);
    const here = seen.get(face);
    for (const [next, seam] of around[face]) {
      if (done.has(next)) continue;
      const cost = fround(here.cost + gap(face, next));
      if (seen.has(next) && seen.get(next).cost <= cost) continue;
      seen.set(next, { cost, steps: here.steps + 1, by: face, seam });
      push([fround(cost + gap(next, to)), next]);
    }
  }
  return null;
}
