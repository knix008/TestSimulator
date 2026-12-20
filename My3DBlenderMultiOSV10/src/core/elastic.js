// Pulls, twists and scalings that go through a whole surface as through something elastic: most in the middle of the brush and never quite
// nothing. They reach every vertex, so each dab is one plain run over the numbers.
const SHEAR = 1 / (4 * Math.PI);

/** The numbers of a pull: the softened sizes squared, how much each counts, and what all of it is multiplied by. Several sizes together fall off faster. */
function pullOf(radius, preservation, scale) {
  const a = SHEAR;
  const b = a / (4 * (1 - Math.min(0.99, preservation)));
  const c = 2 * (3 * a - 2 * b) * 20;
  const e = scale.map((k) => (radius * k) ** 2);
  const inverse = scale.map((k) => 1 / (radius * k));
  const w = scale.length === 1 ? [1] : scale.length === 2 ? [1, -1] : [1, -(e[2] - e[0]) / (e[2] - e[1]), (e[1] - e[0]) / (e[2] - e[1])];
  const whole = scale.length === 1 ? 1 : scale.length === 2 ? inverse[0] - inverse[1] : inverse[0] + w[1] * inverse[1] + w[2] * inverse[2];
  return { a, b, e, w, by: c / whole };
}

/** The vertices a stroke may move, each with its share: free of the mask and of what its auto-mask holds. */
const shareOf = ({ live, auto }) => {
  const { vertGone, hideV, mask } = live;
  return (v) => { if (vertGone[v] || hideV[v]) return 0; const f = mask ? 1 - (mask[v] ?? 0) : 1; return f && auto ? f * auto.factor(v) : f; };
};

/** Adds moves to the places, and keeps what the stroke has to know about them. */
function mover(stroke) {
  const { live: { pos }, orig, mode, moved } = stroke;
  const [lx, ly, lz] = [mode.lockX ? 0 : 1, mode.lockY ? 0 : 1, mode.lockZ ? 0 : 1];
  let most = stroke.grown * stroke.grown;
  return {
    by(v, x, y, z) {
      const o = v * 3;
      pos[o] += x * lx; pos[o + 1] += y * ly; pos[o + 2] += z * lz;
      const dx = pos[o] - orig[o], dy = pos[o + 1] - orig[o + 1], dz = pos[o + 2] - orig[o + 2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d > most) most = d;
      moved.add(v);
    },
    done() { stroke.grown = Math.sqrt(most); },
  };
}

/** Draws everything along `way`: the places the distances are taken from are `from`. */
export function pullAll(stroke, from, { at, way, radius, preservation, scale, strength }) {
  const { a, b, e, w, by } = pullOf(radius, preservation, scale);
  const [e0, e1 = 1, e2 = 1] = e;
  const [w0, w1 = 0, w2 = 0] = w;
  const [cx, cy, cz] = at;
  const [wx, wy, wz] = way;
  const share = shareOf(stroke);
  const move = mover(stroke);
  const near = a - b;
  for (let v = 0, n = stroke.live.vertCount; v < n; v++) {
    const f = share(v);
    if (!f) continue;
    const x = from[v * 3] - cx, y = from[v * 3 + 1] - cy, z = from[v * 3 + 2] - cz;
    const r2 = x * x + y * y + z * z;
    const q0 = 1 / Math.sqrt(r2 + e0);
    let sum = w0 * (near * q0 + (b * r2 + (a * e0) / 2) * q0 * q0 * q0);
    if (w1) { const q = 1 / Math.sqrt(r2 + e1); sum += w1 * (near * q + (b * r2 + (a * e1) / 2) * q * q * q); }
    if (w2) { const q = 1 / Math.sqrt(r2 + e2); sum += w2 * (near * q + (b * r2 + (a * e2) / 2) * q * q * q); }
    const k = by * sum * f * strength;
    move.by(v, wx * k, wy * k, wz * k);
  }
  move.done();
}

/** Twists everything round an axis, or scales it away from the middle: gone along in four steps, as the way bends while it is gone. */
export function turnAll(stroke, from, { at, axis, radius, preservation, scaling, amount }) {
  const b = SHEAR / (4 * (1 - Math.min(0.99, preservation)));
  const c = 2 * (3 * SHEAR - 2 * b) * amount;
  const near = scaling ? 2 * b - SHEAR : -SHEAR;
  const e = radius * radius;
  const [ax, ay, az] = axis;
  const share = shareOf(stroke);
  const move = mover(stroke);
  let px = 0, py = 0, pz = 0;
  const push = (x, y, z) => {
    const q = 1 / Math.sqrt(x * x + y * y + z * z + e);
    const k = c * q * q * q * (near + 1.5 * e * q * q);
    if (scaling) { px = x * k; py = y * k; pz = z * k; } else { px = (ay * z - az * y) * k; py = (az * x - ax * z) * k; pz = (ax * y - ay * x) * k; }
  };
  for (let v = 0, n = stroke.live.vertCount; v < n; v++) {
    const f = share(v) / 6;
    if (!f) continue;
    const x = from[v * 3] - at[0], y = from[v * 3 + 1] - at[1], z = from[v * 3 + 2] - at[2];
    push(x, y, z);
    let sx = px, sy = py, sz = pz;
    push(x + px * 0.5, y + py * 0.5, z + pz * 0.5);
    sx += 2 * px; sy += 2 * py; sz += 2 * pz;
    push(x + px * 0.5, y + py * 0.5, z + pz * 0.5);
    sx += 2 * px; sy += 2 * py; sz += 2 * pz;
    push(x + px, y + py, z + pz);
    move.by(v, (sx + px) * f, (sy + py) * f, (sz + pz) * f);
  }
  move.done();
}
