// The one cubic that runs closest to a row of places when the directions at its two ends are given: least squares over the length of the row, then a
// few rounds in which each place looks for its own nearest parameter. Where the squares have no sound answer, the cubic of a circular arc of the same
// length and one that is as high as the row are tried instead.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.sqrt(dot(a, a));
const along = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const apartSq = (a, b) => { const [x, y, z] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; return x * x + y * y + z * z; };

const place = (c, t) => { const s = 1 - t; const [w0, w1, w2, w3] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]; return [0, 1, 2].map((k) => w0 * c[0][k] + w1 * c[1][k] + w2 * c[2][k] + w3 * c[3][k]); };

/** Half the turn between the ends as an arc: the handle's share of the chord. `turn` is the cosine between the way out and the way in. */
function arcHandle(turn) {
  if (turn > 1 - 1e-8) return 0.25; if (turn < -1 + 1e-8) return 0.5; const half = Math.acos(turn) / 2; return (1 - Math.cos(half)) / (2 * Math.sin(half) ** 2);
}
/** The handle length an arc over the chord a–b would have, stretched to the length the row really has. */
function arcLength(a, b, ta, tb, length) {
  const way = [-tb[0], -tb[1], -tb[2]]; const turn = dot(ta, way); const chord = len(sub(b, a)); const spread = len(turn < 0 ? sub(ta, way) : along(ta, way, 1));
  const round = spread > 2.220446049250313e-16 ? Math.acos(Math.max(-Math.abs(turn), -1)) / spread : Math.PI / 2; return (arcHandle(turn) / 0.75) * (length * 1.75 / round - chord * 0.75);
}
const build = (a, b, ta, tb, la, lb) => [a, along(a, ta, la), along(b, tb, lb), b];

function squares(row, u, ta, tb, length) {
  const n = row.length; const [a, b] = [row[0], row[n - 1]]; let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0]; const across = dot(ta, tb);
  for (let i = 0; i < n; i++) {
    const t = u[i]; const s = 1 - t; const [b1, b2] = [3 * t * s * s, 3 * t * t * s]; const [near, far] = [s * s * (1 + 2 * t), t * t * (3 - 2 * t)]; const p = row[i];
    const rest = [p[0] - a[0] * near + b[0] * far, p[1] - a[1] * near + b[1] * far, p[2] - a[2] * near + b[2] * far];
    c00 += b1 * b1; c01 += b1 * b2 * across; c11 += b2 * b2; x0 += b1 * dot(ta, rest); x1 += b2 * dot(tb, rest);
  }
  let det = c00 * c11 - c01 * c01; if (Math.abs(det) < 1e-8) det = c00 * c11 * 1e-11;
  const [la, lb] = [-(x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det];
  const plain = () => { const l = arcLength(a, b, ta, tb, length); return Number.isFinite(l) ? l : len(sub(b, a)) / 3; };
  if (!(la >= 0) || !(lb >= 0)) { const l = plain(); return build(a, b, ta, tb, l, l); }
  // A handle that shoots far past the row is an accident of the numbers: the plain length then, and never further out than three times the row's own size.
  let cubic = build(a, b, ta, tb, la, lb); let weight = 0; let mid = [0, 0, 0]; let before = len(sub(row[0], row[n - 1]));
  for (let i = 0; i < n; i++) { const after = len(sub(row[i], row[(i + 1) % n])); const w = before + after; mid = along(mid, row[i], w); weight += w; before = after; }
  if (!weight) return cubic; mid = mid.map((x) => x / weight); let reach = 0; for (const p of row) reach = Math.max(reach, 9 * apartSq(p, mid));
  if (apartSq(cubic[1], mid) > reach || apartSq(cubic[2], mid) > reach) {
    const l = plain(); cubic = build(a, b, ta, tb, l, l);
    for (const k of [1, 2]) { const d = apartSq(cubic[k], mid); if (d > reach) cubic[k] = along(mid, sub(cubic[k], mid), Math.sqrt(reach / d)); }
  }
  return cubic;
}
/** As high over the chord as the row is, on either side of it. */
function heights(row, ta, tb) {
  const [a, b] = [row[0], row.at(-1)]; const chord = sub(b, a); const l = len(chord); const dir = l ? chord.map((x) => x / l) : chord;
  const side = (t) => { const d = along(t, dir, -dot(t, dir)); const m = len(d); return m ? d.map((x) => x / m) : d; }; const [sa, sb] = [side(ta), side(tb)]; let [ha, hb] = [0, 0];
  for (let i = 1; i < row.length - 1; i++) { const d = sub(row[i], a); ha = Math.max(ha, dot(d, sa)); hb = Math.max(hb, dot(d, sb)); }
  const reach = (h, t, s) => { const x = h / 0.75 / Math.abs(dot(t, s)); return x > 0 && x <= l + h ? x : l / 3; }; return build(a, b, ta, tb, reach(ha, ta, sa), reach(hb, tb, sb));
}
const errorOf = (cubic, row, u) => { let [worst, at] = [0, 0]; for (let i = 1; i < row.length - 1; i++) { const e = apartSq(place(cubic, u[i]), row[i]); if (e >= worst) [worst, at] = [e, i]; } return { error: worst, at }; };
/** One step of every place towards its nearest parameter; null when one leaves the row. */
function closer(cubic, row, u) {
  const [a, b, c, d] = cubic; const next = new Float64Array(u.length);
  for (let i = 0; i < u.length; i++) {
    const t = u[i]; const s = 1 - t; const off = sub(place(cubic, t), row[i]); const [v, w] = [[0, 0, 0], [0, 0, 0]];
    for (let k = 0; k < 3; k++) { v[k] = 3 * ((b[k] - a[k]) * s * s + 2 * (c[k] - a[k]) * s * t + (d[k] - c[k]) * t * t); w[k] = 6 * ((c[k] - 2 * b[k] + a[k]) * s + (d[k] - 2 * c[k] + b[k]) * t); }
    next[i] = t - dot(off, v) / (dot(v, v) + dot(off, w)); if (!Number.isFinite(next[i])) return null;
  }
  next.sort(); return next[0] < 0 || next[next.length - 1] > 1 ? null : next;
}
/** Fits one cubic to `row`. `ta` and `tb` point from the ends towards their handles. Gives the two handles, the squared error and where it is. */
export function fitOne(row, ta, tb, limit = 0) {
  const n = row.length; const [a, b] = [row[0], row[n - 1]]; let u = new Float64Array(n); for (let i = 1; i < n; i++) u[i] = u[i - 1] + len(sub(row[i], row[i - 1]));
  const length = u[n - 1]; if (n === 2) { const l = length / 3; return { left: along(a, ta, l), right: along(b, tb, l), error: 0, at: 0 }; }
  if (length) for (let i = 0; i < n; i++) u[i] /= length;
  let cubic = squares(row, u, ta, tb, length); let best = errorOf(cubic, row, u);
  const attempt = (next, at) => { const e = errorOf(next, row, at); if (best.error > e.error) { best = { ...e }; cubic = next; } };
  if (!(best.error < limit)) { const l = len(sub(b, a)) / 3; attempt(build(a, b, ta, tb, l, l), u); }
  if (!(best.error < limit)) attempt(heights(row, ta, tb), u);
  for (let round = 0, now = cubic; round < 4 && !(best.error < limit); round++) { const next = closer(now, row, u); if (!next) break; u = next; now = squares(row, u, ta, tb, length); attempt(now, u); }
  return { left: cubic[1], right: cubic[2], ...best };
}
