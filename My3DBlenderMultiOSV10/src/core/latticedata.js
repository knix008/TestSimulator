/** With `outside`, the points within follow the shell: each is the mean of the three lines between the faces across from each other. */
function shelled(d) {
  const [nu, nv, nw] = d.res; const at = (u, v, w) => d.points[u + nu * (v + nv * w)]; const line = (a, b, f) => a.map((x, k) => x + (b[k] - x) * f);
  return d.points.map((p, i) => {
    const u = i % nu; const v = Math.floor(i / nu) % nv; const w = Math.floor(i / (nu * nv)); if (!u || !v || !w || u === nu - 1 || v === nv - 1 || w === nw - 1) return p;
    const [a, b, c] = [line(at(0, v, w), at(nu - 1, v, w), u / (nu - 1)), line(at(u, 0, w), at(u, nv - 1, w), v / (nv - 1)), line(at(u, v, 0), at(u, v, nw - 1), w / (nw - 1))]; return p.map((_, k) => (a[k] + b[k] + c[k]) / 3);
  });
}
/** The bent points a lattice works with, held back where its own group says so. */
export function latticePoints(d) {
  const points = d.outside ? shelled(d) : d.points; const w = d.vertexGroup && d.vgroups?.find((g) => g.name === d.vertexGroup)?.w;
  return w ? points.map((p, i) => p.map((x, k) => d.rest[i][k] + (x - d.rest[i][k]) * (w[i] ?? 0))) : points;
}
/** Whether there is a point inside, so that "outside only" makes a difference. */
export const hasInside = (d) => d.res.every((n) => n > 2);
