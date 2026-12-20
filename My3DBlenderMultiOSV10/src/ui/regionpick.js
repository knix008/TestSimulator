// What a box, a lasso or a circle on the screen touches, in Object Mode.

const DENSE = 3000; // a mesh with more faces than this has a corner wherever a region may lie
const APART = 6; // pixels between the places looked at along an edge

/** Does a shape drawn from `at(i)`, the places of its corners on the screen, have an edge through the region? */
export function edgesTouch(mesh, at, inside) {
  if (mesh.faces.length > DENSE) return false;
  const seen = new Set();
  const across = (i, j) => {
    const key = i < j ? i * 1e6 + j : j * 1e6 + i;
    if (seen.has(key)) return false;
    seen.add(key);
    const [a, b] = [at(i), at(j)];
    if (a.z > 1 || b.z > 1) return false;
    const n = Math.min(400, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / APART));
    for (let k = 1; k < n; k++) { const s = k / n; if (inside({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, z: a.z })) return true; }
    return false;
  };
  for (const f of mesh.faces) for (let k = 0; k < f.length; k++) if (across(f[k], f[(k + 1) % f.length])) return true;
  for (const [i, j] of mesh.edges ?? []) if (across(i, j)) return true;
  return false;
}
