// What a soft body meets: the points of its mesh in the shells round other things' faces, its edges run through by those faces, its faces pierced by their edges.
import { TriBoxes } from './clothcontact.js';

export const makeSoftWall = (x, tris, { outer = 0.02, inner = 0.2, damping = 0.1 } = {}) => ({ before: x, after: x, x: Float64Array.from(x), tris, boxes: new TriBoxes(x, tris, 0), outer: Math.fround(outer), inner: Math.fround(inner), damping, at: NaN });

/** Stands a wall where it is when `when` of the frame has gone. */
export function placeWall(w, when) {
  const { before, after, x } = w; if (w.at === when || (before === after && w.settled)) return;
  for (let i = 0; i < x.length; i++) x[i] = before[i] + (after[i] - before[i]) * when; w.boxes.fit(x); w.at = when; w.settled = before === after;
}

const box = new Float64Array(6); const N = [0, 0, 0];
/** The way a triangle faces, into N. */
function facing(x, a, b, c) {
  const ux = x[b] - x[a], uy = x[b + 1] - x[a + 1], uz = x[b + 2] - x[a + 2], vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2];
  N[0] = uy * vz - uz * vy; N[1] = uz * vx - ux * vz; N[2] = ux * vy - uy * vx; const l = Math.sqrt(N[0] * N[0] + N[1] * N[1] + N[2] * N[2]); if (!l) return false; N[0] /= l; N[1] /= l; N[2] /= l; return true;
}
/** Whether p, moved along N, lies in the triangle. */
function over(p, o, x, tri) {
  for (let i = 0; i < 3; i++) {
    const a = tri[i] * 3, b = tri[(i + 1) % 3] * 3; const ex = x[b] - x[a], ey = x[b + 1] - x[a + 1], ez = x[b + 2] - x[a + 2], px = p[o] - x[a], py = p[o + 1] - x[a + 1], pz = p[o + 2] - x[a + 2];
    if ((ey * pz - ez * py) * N[0] + (ez * px - ex * pz) * N[1] + (ex * py - ey * px) * N[2] < 0) return false;
  }
  return true;
}
/** How far along a→b a line goes through a triangle (0…1), or -1. */
function through(p, a, b, x, tri) {
  const o = tri[0] * 3, q = tri[1] * 3, r = tri[2] * 3; const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
  const e1x = x[q] - x[o], e1y = x[q + 1] - x[o + 1], e1z = x[q + 2] - x[o + 2], e2x = x[r] - x[o], e2y = x[r + 1] - x[o + 1], e2z = x[r + 2] - x[o + 2];
  const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x; const det = e1x * hx + e1y * hy + e1z * hz; if (Math.abs(det) < 1e-12) return -1;
  const sx = p[a] - x[o], sy = p[a + 1] - x[o + 1], sz = p[a + 2] - x[o + 2]; const u = (sx * hx + sy * hy + sz * hz) / det; if (u < 0 || u > 1) return -1;
  const cx = sy * e1z - sz * e1y, cy = sz * e1x - sx * e1z, cz = sx * e1y - sy * e1x; const v = (dx * cx + dy * cy + dz * cz) / det; if (v < 0 || u + v > 1) return -1;
  const t = (e2x * cx + e2y * cy + e2z * cz) / det; return t < 0 || t > 1 ? -1 : t;
}
const around = (p, ids, grow) => { for (let k = 0; k < 3; k++) { let lo = Infinity, hi = -Infinity; for (const i of ids) { const c = p[i * 3 + k]; if (c < lo) lo = c; if (c > hi) hi = c; } box[k] = lo - grow; box[k + 3] = hi + grow; } return box; };

/** The walls a body comes near at all: those whose box, grown by their shell, meets the body's. */
export const nearWalls = (walls, span) => walls.filter(({ x, outer, inner }) => {
  if (!x.length) return false; const grow = Math.max(outer, inner); const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < x.length; i++) { const k = i % 3; if (x[i] < lo[k]) lo[k] = x[i]; if (x[i] > hi[k]) hi[k] = x[i]; }
  return lo.every((v, k) => span[k] <= hi[k] + grow && span[k + 3] >= v - grow);
});

const hit = { out: new Float64Array(8), under: new Float64Array(8) }; // push, hits, loss, the faces' own speed
/** Points near faces: pushed the way each face looks, the harder the deeper, up to `inner` under it; from a tenth of `outer` on the push fades to nothing. Outside of one face they are no longer pulled out through others.
 * They come to move as the faces do, by the damping of the last of them. */
export function holdPoints(sheet, walls, choke) {
  const { x, v, f, hold } = sheet;
  for (let i = 0; i < sheet.n; i++) {
    const p = i * 3; hit.out[3] = hit.under[3] = 0;
    for (const w of walls) w.boxes.each(around(x, [i], Math.max(w.outer, w.inner)), 0, (id) => {
      const tri = w.tris[id]; const a = tri[0] * 3, b = tri[1] * 3, c = tri[2] * 3; if (!facing(w.x, a, b, c)) return;
      const d = (x[p] - w.x[a]) * N[0] + (x[p + 1] - w.x[a + 1]) * N[1] + (x[p + 2] - w.x[a + 2]) * N[2]; if (d <= -w.inner || d >= w.outer || !over(x, p, w.x, tri)) return;
      const push = Math.exp(-5 * d) * (d > 0.1 * w.outer ? ((d - w.outer) / (0.9 * w.outer)) ** 2 : 1); const h = d > 0 ? hit.out : hit.under; if (!h[3]) h.fill(0);
      h[3]++; h[4] = 50 * w.damping * (d > 0 ? 1 - d / w.outer : 1);
      for (let k = 0; k < 3; k++) { h[k] += push * N[k]; h[5 + k] += (w.after[a + k] + w.after[b + k] + w.after[c + k] - w.before[a + k] - w.before[b + k] - w.before[c + k]) / 3; }
    });
    const h = hit.out[3] ? hit.out : hit.under; if (!h[3]) continue; if (h === hit.under) { hold[i] = Math.max(hold[i], choke); sheet.deep = true; }
    for (let k = 0; k < 3; k++) f[p + k] += h[k] - h[4] * (v[p + k] - h[5 + k] / h[3]);
  }
}
/** Edges with a face across them: both ends are pushed out, by the share of the edge that is behind the face and by how straight it goes through. */
export function holdEdges(sheet, w, choke) {
  const { x, f, hold } = sheet;
  for (const s of sheet.springs) {
    if (s.kind !== 'EDGE') continue; const a = s.a * 3, b = s.b * 3;
    w.boxes.each(around(x, [s.a, s.b], 0), 0, (id) => {
      const tri = w.tris[id]; const t = through(x, a, b, w.x, tri); if (t < 0 || !facing(w.x, tri[0] * 3, tri[1] * 3, tri[2] * 3)) return;
      const rise = (x[b] - x[a]) * N[0] + (x[b + 1] - x[a + 1]) * N[1] + (x[b + 2] - x[a + 2]) * N[2]; const share = (rise > 0 ? t : t - 1) * (rise / Math.hypot(x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]));
      for (let k = 0; k < 3; k++) { f[a + k] += share * N[k]; f[b + k] += share * N[k]; } hold[s.a] = Math.max(hold[s.a], choke); hold[s.b] = Math.max(hold[s.b], choke);
    });
  }
}
/** Corners of the walls near a soft face's plane stop it for as long as they are there. Which ones is the reference's own oddity, kept so that files move alike:
 * the corner is looked for in the triangle as if the face's second corner stood at the origin. */
const from = new Float64Array(3);
function held({ x, hold }, face, walls) {
  const a = face[0] * 3, b = face[1] * 3, c = face[2] * 3; if (!facing(x, a, b, c)) return; const bx = x[b], by = x[b + 1], bz = x[b + 2];
  for (const { x: p, outer } of walls) for (let i = 0; i < p.length; i += 3) {
    const d = (p[i] - bx) * N[0] + (p[i + 1] - by) * N[1] + (p[i + 2] - bz) * N[2]; if (d >= outer || d <= -outer) continue;
    from[0] = p[i] - bx; from[1] = p[i + 1] - by; from[2] = p[i + 2] - bz; if (over(from, 0, x, face)) { for (const k of face) hold[k] = 1; return; }
  }
}
/** Faces that an edge goes through: their corners leave the way that edge's face looks, and keep no speed while it lasts. Those that come after a free one in the mesh are pushed a tenth as hard. */
export function holdFaces(sheet, walls) {
  const { x, f, hold } = sheet; let push = 5;
  for (const face of (sheet.tris ??= sheet.faces.flatMap((q) => Array.from({ length: q.length - 2 }, (_, i) => [q[0], q[i + 1], q[i + 2]])))) {
    let pierced = false;
    for (const w of walls) w.boxes.each(around(x, face, 0), 0, (id) => {
      const tri = w.tris[id]; if (![0, 1, 2].some((i) => through(w.x, tri[i] * 3, tri[(i + 1) % 3] * 3, x, face) >= 0) || !facing(w.x, tri[0] * 3, tri[1] * 3, tri[2] * 3)) return;
      pierced = true; for (const i of face) { for (let k = 0; k < 3; k++) f[i * 3 + k] += push * N[k]; hold[i] = 1; }
    });
    if (!pierced) push = 0.5;
    held(sheet, face, walls);
  }
}
