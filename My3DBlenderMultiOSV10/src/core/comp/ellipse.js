// Reading a picture over the ellipse one pixel covers in it: what keeps a stretched or squeezed picture free of steps.

const STEPS = 256;
const WEIGHTS = Float64Array.from({ length: STEPS }, (_, i) => (Math.exp((-2 * i) / (STEPS - 1)) - Math.exp(-2)) / (1 - Math.exp(-2)));

/**
 * `(u, v, ux, vx, uy, vy, out, o)`: the place as a share of the picture (y down) and how it changes to the next pixel across and down. `hold` goes on with the edge outside,
 * otherwise there is nothing there. `sharp`: the least ellipse is smaller.
 */
export function ellipseSampler(img, hold, sharp = !hold) {
  const { width: w, height: h, data } = img;
  const root = Math.sqrt(w);
  const q = h / root;
  const low = (sharp ? 0.765625 : 1.5625) / w;
  return (u, v, du, dv, eu, ev, out, o) => {
    const [ax, ay, bx, by] = [du * root, dv * q, eu * root, ev * q];
    let A = ay * ay + by * by;
    let B = -2 * (ax * ay + bx * by);
    let C = ax * ax + bx * bx;
    let F = A * C - B * B * 0.25;
    // Both half axes and the turn of the ellipse; neither may be so short that it misses the pixels.
    let [a2, b2, turn] = [0, 0, 0];
    if (F <= 1e-5) { a2 = Math.max(A, C); turn = 0.5 * (Math.atan2(B, A - C) + Math.PI); } else {
      const r = Math.hypot(A - C, B);
      const d = A + C - r;
      a2 = d <= 0 ? Math.max(A, C) : (2 * F) / d;
      b2 = (2 * F) / (A + C + r);
      turn = 0.5 * (Math.atan2(B, A - C) + Math.PI);
    }
    if (b2 < low) {
      if (a2 < low) { B = 0; A = C = low; F = A * C; } else {
        b2 = low;
        const cc = Math.cos(turn) ** 2;
        A = a2 * (1 - cc) + b2 * cc; B = (b2 - a2) * Math.sin(2 * turn); C = a2 * cc + b2 * (1 - cc); F = a2 * b2;
      }
    }
    const [ue, ve] = [root * Math.sqrt(C), root * Math.sqrt(A)];
    const k = STEPS / (F * w);
    A *= k; B *= k; C *= k;
    let [U, V] = [u * w, v * h];
    const far = STEPS - 1;
    const [x0, x1] = [Math.floor(U - Math.min(ue, far)), Math.ceil(U + Math.min(ue, far))];
    const [y0, y1] = [Math.floor(V - Math.min(ve, far)), Math.ceil(V + Math.min(ve, far))];
    let [r, g, b, a, sum] = [0, 0, 0, 0, 0];
    // An ellipse wholly outside reads nothing, also where the edge goes on; rows are counted from below.
    if (!(x1 >= 0 && x0 < w && V + Math.min(ve, far) > 0 && V - Math.min(ve, far) < h + 1) || !(x1 - x0 < 1e6)) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; return; }
    U -= 0.5; V -= 0.5;
    for (let y = y0; y <= y1; y++) {
      const t = y - V;
      const row = y < 0 ? (hold ? 0 : -1) : y >= h ? (hold ? h - 1 : -1) : y;
      for (let x = x0; x <= x1; x++) {
        const s = x - U;
        const at = A * s * s + B * s * t + C * t * t;
        if (!(at < STEPS)) continue;
        const weight = WEIGHTS[at < 0 ? 0 : Math.floor(at)];
        sum += weight;
        const column = x < 0 ? (hold ? 0 : -1) : x >= w ? (hold ? w - 1 : -1) : x;
        if (row < 0 || column < 0) continue;
        const i = (row * w + column) * 4;
        r += data[i] * weight; g += data[i + 1] * weight; b += data[i + 2] * weight; a += data[i + 3] * weight;
      }
    }
    const one = sum ? 1 / sum : 0;
    out[o] = r * one; out[o + 1] = g * one; out[o + 2] = b * one; out[o + 3] = a * one;
  };
}

/** Goes over places kept in pairs, with how each changes from its neighbour: pixels share that by twos. The reference program counts the change against the whole picture, so the ellipse is nearly always the least one. */
export function gradients(w, h, at, each) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    // Rows are counted from below.
    const up = h - 1 - y;
    const a = x - (x & 1); const b = Math.min(w - 1, a + 1);
    const c = h - 1 - (up - (up & 1)); const d = Math.max(0, c - 1);
    const [p, q] = [(y * w + a) * 2, (y * w + b) * 2];
    const [r, s] = [(c * w + x) * 2, (d * w + x) * 2];
    each(i, at[i * 2], at[i * 2 + 1], (at[q] - at[p]) / w, (at[q + 1] - at[p + 1]) / w, (at[s] - at[r]) / h, (at[s + 1] - at[r + 1]) / h);
  }
}
