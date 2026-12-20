// Steps along edges made smooth (subpixel morphological antialiasing, Jimenez and others, 2012): edges are found by brightness, the line each belongs to is
// followed to both ends, and how much of a pixel lies beyond that line decides how much it takes from its neighbour. Rows are counted from below here.

const [SPAN, DIAGONAL] = [16, 20];
const bits = (x) => Math.trunc(x * 255 + 1e-9) / 255;

/** What a line from (x1, y1) to (x2, y2) leaves of the pixel from x to x + 1, below and above. */
function under(x1, y1, x2, y2, x) {
  const slope = (y2 - y1) / (x2 - x1);
  const [a, b] = [y1 + slope * (x - x1), y1 + slope * (x + 1 - x1)];
  if (!((x >= x1 && x < x2) || (x + 1 > x1 && x + 1 <= x2))) return [0, 0];
  if (Math.sign(a) === Math.sign(b) || Math.abs(a) < 1e-4 || Math.abs(b) < 1e-4) { const m = (a + b) / 2; return m < 0 ? [-m, 0] : [0, m]; }
  const at = -y1 / slope + x1;
  const part = at - Math.floor(at);
  const [p, q] = [at > x1 ? (a * part) / 2 : 0, at < x2 ? (b * (1 - part)) / 2 : 0];
  return (Math.abs(p) > Math.abs(q) ? p : -q) < 0 ? [Math.abs(p), Math.abs(q)] : [Math.abs(q), Math.abs(p)];
}
const plus = (a, b) => [a[0] + b[0], a[1] + b[1]];

/** Straight lines: the share taken by the crossing edges at both ends (0…4 each) and the way to either end. */
function straightArea(e1, e2, left, right) {
  const d = left + right + 1;
  // 1: an edge above the end, 3: one below, 4: both.
  const start = e1 === 1 ? 0.5 : e1 === 3 ? -0.5 : null;
  const end = e2 === 1 ? 0.5 : e2 === 3 ? -0.5 : null;
  const first = (y) => under(0, y, d / 2, 0, left);
  const second = (y) => under(d / 2, 0, d, y, left);
  if (e1 === 0 && e2 === 0) return [0, 0];
  if (e2 === 0) return start !== null && left <= right ? first(start) : [0, 0];
  if (e1 === 0) return end !== null && left >= right ? second(end) : [0, 0];
  if (e1 === 4 && e2 === 4) return [0, 0];
  if (e1 !== 4 && e2 !== 4 && start === end) {
    const k = Math.min(1, d / 32);
    const soft = (a) => { const b = Math.sqrt(a * 2) * 0.5; return b + (a - b) * k; };
    return plus(first(start).map(soft), second(end).map(soft));
  }
  const a = start ?? -end;
  return under(0, a, d, -a, left);
}

const FINE = 30;
/** How much of a pixel is on one side of a line, counted on a grid of points. */
function beside(x1, y1, x2, y2, px, py) {
  if (x1 === x2 && y1 === y2) return 1;
  const [mx, my, a, b] = [(x1 + x2) / 2, (y1 + y2) / 2, y2 - y1, x1 - x2];
  let n = 0;
  for (let i = 0; i < FINE; i++) for (let j = 0; j < FINE; j++) if (a * (px + i / (FINE - 1) - mx) + b * (py + j / (FINE - 1) - my) > 0) n++;
  return n / (FINE * FINE);
}
// Where the line may start and end beside the diagonal, for each pair of crossing edges: both ways a line may go on are averaged.
const DIAGONALS = {
  '0,0': [[1, 1, 1, 1], [1, 0, 1, 0]], '1,0': [[1, 0, 0, 0], [1, 0, 1, 0]], '0,2': [[0, 0, 1, 0], [1, 0, 1, 0]], '1,2': [[1, 0, 1, 0]], '2,0': [[1, 1, 0, 0], [1, 1, 1, 0]], '3,0': [[1, 1, 0, 0], [1, 0, 1, 0]], '2,2': [[1, 1, 1, 0]],
  '3,2': [[1, 1, 1, 0], [1, 0, 1, 0]], '0,1': [[0, 0, 1, 1], [1, 0, 1, 1]], '1,1': [[1, 0, 1, 1]], '0,3': [[0, 0, 1, 1], [1, 0, 1, 0]], '1,3': [[1, 0, 1, 1], [1, 0, 1, 0]], '2,1': [[1, 1, 1, 1]], '3,1': [[1, 1, 1, 1], [1, 0, 1, 1]],
  '2,3': [[1, 1, 1, 1], [1, 1, 1, 0]], '3,3': [[1, 1, 1, 1], [1, 0, 1, 0]],
};
function diagonalArea(e1, e2, left, right) {
  const d = left + right + 1;
  const ways = DIAGONALS[`${e1},${e2}`];
  const sum = ways.map(([x1, y1, x2, y2]) => [1 - beside(x1, y1, x2 + d, y2 + d, 1 + left, left), beside(x1, y1, x2 + d, y2 + d, 1 + left, 1 + left)]).reduce(plus);
  return sum.map((x) => x / ways.length);
}

const kept = new Map();
const straightAt = (e1, e2, u, v) => {
  const key = ((e1 * 5 + e2) * SPAN + u) * SPAN + v;
  let a = kept.get(key);
  if (!a) { a = straightArea(e1, e2, u * u, v * v).map(bits); kept.set(key, a); }
  return a;
};
const keptDiagonals = new Map();
const diagonalAt = (e1, e2, left, right) => {
  const [l, r] = [Math.min(DIAGONAL - 1, left), Math.min(DIAGONAL - 1, right)];
  const key = ((e1 * 4 + e2) * DIAGONAL + l) * DIAGONAL + r;
  let a = keptDiagonals.get(key);
  if (!a) { a = diagonalArea(e1, e2, l, r).map(bits); keptDiagonals.set(key, a); }
  return a;
};

/** `threshold`: the least step in brightness that is an edge. `contrast`: how many times fainter than its strongest neighbour an edge may be. `rounding`: how far corners are rounded. */
export function smooth(img, { threshold = 0.1, contrast = 2, rounding = 0.25, steps = 16, diagonalSteps = 8 } = {}) {
  const { width: w, height: h, data } = img;
  const flip = (y) => h - 1 - y;
  const level = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (flip(y) * w + x) * 4; level[y * w + x] = img.grey ? data[i] : 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; }
  const hold = (x, n) => (x < 0 ? 0 : x >= n ? n - 1 : x);
  const L = (x, y) => level[hold(y, h) * w + hold(x, w)];
  const side = new Uint8Array(w * h); const below = new Uint8Array(w * h);
  let some = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = L(x, y); const [l, t] = [L(x - 1, y), L(x, y - 1)];
    const [a, b] = [Math.abs(c - l), Math.abs(c - t)];
    if (a < threshold && b < threshold) continue;
    const most = Math.max(a, b, Math.abs(c - L(x + 1, y)), Math.abs(c - L(x, y + 1)), Math.abs(l - L(x - 2, y)), Math.abs(t - L(x, y - 2)));
    if (a >= threshold && contrast * a >= most) { side[y * w + x] = 1; some = true; }
    if (b >= threshold && contrast * b >= most) { below[y * w + x] = 1; some = true; }
  }
  if (!some) return img;

  const R = (x, y) => side[hold(y, h) * w + hold(x, w)];
  const G = (x, y) => below[hold(y, h) * w + hold(x, w)];
  /** Goes along a line from a pixel, two at a time, to its end. `along`: the line's own edges, `cross`: those across it. */
  const follow = (along, cross, dir) => {
    let at = dir > 0 ? 1 : 0;
    const far = dir * 2 * steps + (dir > 0 ? 1.25 : -0.25);
    for (;;) {
      const [near, next] = [at, at + dir];
      const [n0, n1] = [along(near, 0), along(next, 0)];
      const [c0, c1, d0, d1] = [cross(near, 0), cross(next, 0), cross(near, -1), cross(next, -1)];
      const [m0, m1] = [along(near, -1), along(next, -1)];
      const full = 0.875 * (0.75 * n0 + 0.25 * n1) + 0.125 * (0.75 * m0 + 0.25 * m1) > 0.8281;
      at += 2 * dir;
      if (full && !c0 && !c1 && !d0 && !d1 && (dir > 0 ? at + 0.25 < far : at - 0.25 > far)) continue;
      let more = 0;
      if (dir < 0) { if (n0) { more = 1; if (n1 && !d0 && !c0) more = 2; } } else if (n0 && !d0 && !c0) { more = 1; if (n1 && !d1 && !c1) more = 2; }
      // The last pixel of the line.
      return dir < 0 ? at + 3 - more : at - 3 + more;
    }
  };
  const area = (d1, d2, e1, e2) => {
    const [u, v] = [Math.sqrt(d1), Math.sqrt(d2)];
    const [a, b] = [Math.min(SPAN - 2, Math.floor(u)), Math.min(SPAN - 2, Math.floor(v))];
    const [f, g] = [u - a, v - b];
    const p = [straightAt(e1, e2, a, b), straightAt(e1, e2, a + 1, b), straightAt(e1, e2, a, b + 1), straightAt(e1, e2, a + 1, b + 1)];
    return [0, 1].map((k) => (p[0][k] * (1 - f) + p[1][k] * f) * (1 - g) + (p[2][k] * (1 - f) + p[3][k] * f) * g);
  };
  const round = (pair, d1, d2, across) => {
    const [near, far] = [d1 <= d2 ? 1 : 0, d2 <= d1 ? 1 : 0];
    const k = (1 - rounding) / (near + far);
    const hit = (o) => near * k * across(-d1, o) + far * k * across(d2 + 1, o);
    const keep = (x) => Math.max(0, Math.min(1, x));
    return [pair[0] * keep(1 - hit(1)), pair[1] * keep(1 - hit(-2))];
  };
  /** Along a diagonal: how far it goes, whether it ended there, and the edges at its end. */
  const diagonal = (x, y, dx, dy, shifted) => {
    let [n, on, r, g] = [-1, 1, 0, 0];
    while (n < diagonalSteps - 1 && on > 0.9) { x += dx; y += dy; n++; r = shifted ? R(x + 1, y) : R(x, y); g = G(x, y); on = (r + g) / 2; }
    return [n, on, g];
  };
  const take = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let left = side[i];
    if (below[i]) {
      let pair = [0, 0];
      {
        let [a, aOn] = [0, 0];
        if (left) { const s = diagonal(x, y, -1, 1, false); a = s[0] + (s[2] > 0.9 ? 1 : 0); aOn = s[1]; }
        const [b, bOn] = diagonal(x, y, 1, -1, false);
        if (a + b > 2) {
          pair = plus(pair, diagonalAt(...ends1(R, G, x, y, a, b, aOn, bOn), a, b));
        }
      }
      {
        const [a, aOn] = diagonal(x, y, -1, -1, true);
        let [b, bOn] = [0, 0];
        if (R(x + 1, y)) { const s = diagonal(x, y, 1, 1, true); b = s[0] + (s[2] > 0.9 ? 1 : 0); bOn = s[1]; }
        if (a + b > 2) {
          const e1 = aOn >= 0.9 ? 0 : 2 * G(x - a - 1, y - a) + R(x - a, y - a - 1);
          const e2 = bOn >= 0.9 ? 0 : 2 * G(x + b + 1, y + b) + R(x + b + 1, y + b);
          const [p, q] = diagonalAt(e1, e2, a, b);
          pair = plus(pair, [q, p]);
        }
      }
      if (pair[0] + pair[1] === 0) {
        const x1 = x + follow((a, b) => G(x + a, y + b), (a, b) => R(x + a, y + b), -1);
        const x2 = x + follow((a, b) => G(x + a, y + b), (a, b) => R(x + a, y + b), 1);
        const cross = (at) => Math.round(4 * (0.75 * R(at, y) + 0.25 * R(at, y - 1)));
        pair = round(area(x - x1, x2 - x, cross(x1), cross(x2 + 1)), x - x1, x2 - x, (a, o) => R(x + a, y + o));
      } else left = 0;
      take[i * 4] = pair[0]; take[i * 4 + 1] = pair[1];
    }
    if (left) {
      const y1 = y + follow((a, b) => R(x + b, y + a), (a, b) => G(x + b, y + a), -1);
      const y2 = y + follow((a, b) => R(x + b, y + a), (a, b) => G(x + b, y + a), 1);
      const cross = (at) => Math.round(4 * (0.75 * G(x, at) + 0.25 * G(x - 1, at)));
      const pair = round(area(y - y1, y2 - y, cross(y1), cross(y2 + 1)), y - y1, y2 - y, (a, o) => G(x + o, y + a));
      take[i * 4 + 2] = pair[0]; take[i * 4 + 3] = pair[1];
    }
  }

  const out = { width: w, height: h, data: new Float32Array(data), ...(img.grey ? { grey: true } : {}), ...(img.place ? { place: img.place } : {}) };
  const T = (x, y, k) => take[(hold(y, h) * w + hold(x, w)) * 4 + k];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [right, up, down, left] = [T(x + 1, y, 3), T(x, y + 1, 1), T(x, y, 0), T(x, y, 2)];
    if (right + up + down + left < 1e-5) continue;
    const level = Math.max(right, left) > Math.max(up, down);
    const [p, q] = level ? [right, left] : [up, down];
    const o = (flip(y) * w + x) * 4;
    for (let c = 0; c < 4; c++) {
      const C = (a, b) => data[(flip(hold(b, h)) * w + hold(a, w)) * 4 + c];
      const here = data[o + c];
      const [a, b] = level ? [C(x + 1, y), C(x - 1, y)] : [C(x, y + 1), C(x, y - 1)];
      out.data[o + c] = (p * (here + (a - here) * p) + q * (here + (b - here) * q)) / (p + q);
    }
  }
  return out;
}
/** The crossing edges at both ends of a diagonal that goes down to the right. */
function ends1(R, G, x, y, a, b, aOn, bOn) {
  // Read a quarter off the pixel's middle, so that one reading tells two edges.
  const e1 = aOn >= 0.9 ? 0 : 2 * G(x - a - 1, y + a) + R(x - a, y + a);
  const e2 = bOn >= 0.9 ? 0 : 2 * G(x + b + 1, y - b) + R(x + b + 1, y - b - 1);
  return [e1, e2];
}
