// Tracing a picture: the borders between dark and light as smooth closed outlines. A border is first walked along the pixels, then told by the fewest
// straight sides that stay within half a pixel of it, and those sides are bent into curves where they do not meet in a corner.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const way = (t, a, b) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
/** Twice the area of a triangle, by its side of turning. */
const turn = (a, b, c) => cross(sub(b, a), sub(c, a));
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mod = (i, n) => ((i % n) + n) % n;

export const TURNS = ['FOREGROUND', 'BACKGROUND', 'LEFT', 'RIGHT', 'MINORITY', 'MAJORITY', 'RANDOM'];

/** Which pixels of a picture are dark: the square of their brightness is at most `threshold`. Rows come out from the bottom up. */
export function darkPixels({ width, height, rgba }, threshold) {
  const top = rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray ? 255 : 1;
  const dark = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; const light = (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) / top; dark[(height - 1 - y) * width + x] = light * light <= threshold ? 1 : 0; }
  return dark;
}

/**
 * The borders of the dark parts: [{ points: [[x, y]], hole, area }], corner by corner of the pixels, the dark on the left of the way around a part.
 * `policy` says which way to go where two dark pixels touch only by a corner.
 */
export function borders(dark, w, h, policy = 'MINORITY', least = 2) {
  const map = Uint8Array.from(dark);
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && map[y * w + x] === 1;
  const coin = (x, y) => { let n = (x * 374761393 + y * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) & 1) === 1; };
  // Which kind there is more of round a corner, ring by ring.
  const more = (x, y) => { for (let r = 2; r < 5; r++) { let n = 0; for (let a = -r + 1; a <= r - 1; a++) n += (at(x + a, y + r - 1) ? 1 : -1) + (at(x + r - 1, y + a - 1) ? 1 : -1) + (at(x + a - 1, y - r) ? 1 : -1) + (at(x - r, y + a) ? 1 : -1); if (n) return n > 0; } return false; };
  const out = [];
  for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) {
    while (map[y * w + x]) {
      const hole = !dark[y * w + x];
      // Down along the left side of the topmost pixel, the part on the left hand.
      let [px, py, dx, dy] = [x, y + 1, 0, -1];
      const points = [];
      let area = 0;
      do {
        points.push([px, py]);
        px += dx;
        py += dy;
        area += px * dy;
        const ahead = (side) => at(px + (dx + side * dy - 1) / 2, py + (dy - side * dx - 1) / 2);
        const right = ahead(1);
        const left = ahead(-1);
        if (right && !left) {
          const go = { FOREGROUND: !hole, BACKGROUND: hole, LEFT: false, RIGHT: true, MAJORITY: more(px, py), MINORITY: !more(px, py), RANDOM: coin(px, py) }[policy];
          [dx, dy] = go ? [dy, -dx] : [-dy, dx];
        } else if (right) [dx, dy] = [dy, -dx];
        else if (!left) [dx, dy] = [-dy, dx];
      } while (px !== x || py !== y + 1);
      // What lies inside turns over, so that the holes in it show as parts next.
      for (let i = 0; i < points.length; i++) {
        const [a, b] = [points[i], points[(i + 1) % points.length]];
        if (a[1] === b[1]) continue;
        const row = Math.min(a[1], b[1]);
        for (let k = a[0]; k < w; k++) map[row * w + k] ^= 1;
      }
      if (Math.abs(area) > least) out.push({ points, hole, area: Math.abs(area) });
    }
  }
  return out;
}

/** For every corner of a border how far on one straight side can go and stay within half a pixel. */
function reaches(p) {
  const n = p.length;
  const ends = new Array(n);
  for (let i = 0; i < n; i++) {
    const seen = new Set();
    let [lo, hi] = [[0, 0], [0, 0]];
    let k = i + 1;
    for (; k < i + n; k++) {
      const step = sub(p[k % n], p[(k - 1) % n]);
      seen.add(step[0] * 2 + step[1]);
      if (seen.size === 4) break;
      const d = sub(p[k % n], p[i]);
      if (cross(lo, d) < 0 || cross(hi, d) > 0) break;
      if (Math.abs(d[0]) <= 1 && Math.abs(d[1]) <= 1) continue;
      const a = [d[0] + (d[1] >= 0 && (d[1] > 0 || d[0] < 0) ? 1 : -1), d[1] + (d[0] <= 0 && (d[0] < 0 || d[1] < 0) ? 1 : -1)];
      if (cross(lo, a) >= 0) lo = a;
      const b = [d[0] + (d[1] <= 0 && (d[1] < 0 || d[0] < 0) ? 1 : -1), d[1] + (d[0] >= 0 && (d[0] > 0 || d[1] < 0) ? 1 : -1)];
      if (cross(hi, b) <= 0) hi = b;
    }
    ends[i] = k - 1;
  }
  // A side from i also holds for every start behind it.
  for (let i = 2 * n - 1; i >= 0; i--) { const j = i % n; const next = ends[(j + 1) % n] + (j + 1 === n ? n : 0); if (next < ends[j]) ends[j] = next; }
  return ends;
}

/** The sums that give the middle, the direction and the straying of any stretch of a border at once. */
function sums(p) {
  const s = [[0, 0, 0, 0, 0]];
  for (const q of p) { const [x, y] = sub(q, p[0]); const a = s.at(-1); s.push([a[0] + x, a[1] + y, a[2] + x * x, a[3] + x * y, a[4] + y * y]); }
  return s;
}
/** The corners of the polygon with the fewest sides, and of those the one nearest to the border. */
function polygon(p, s) {
  const n = p.length;
  const ends = reaches(p);
  const cost = (i, j) => {
    const k = j + 1 - i;
    const [a, b] = [s[i], s[j + 1]];
    const [x, y, xx, xy, yy] = b.map((v, c) => v - a[c]);
    const to = p[j % n];
    const m = [(p[i][0] + to[0]) / 2 - p[0][0], (p[i][1] + to[1]) / 2 - p[0][1]];
    const [ey, ex] = [to[0] - p[i][0], -(to[1] - p[i][1])];
    const A = (xx - 2 * x * m[0]) / k + m[0] * m[0];
    const B = (xy - x * m[1] - y * m[0]) / k + m[0] * m[1];
    const C = (yy - 2 * y * m[1]) / k + m[1] * m[1];
    return Math.sqrt(Math.max(0, ex * ex * A + 2 * ex * ey * B + ey * ey * C));
  };
  // From a corner a side may go as far as a straight one that starts a corner earlier and ends a corner later.
  const most = Array.from({ length: n }, (_, i) => { let c = ends[mod(i - 1, n)] - 1; if (i === 0) c -= n; if (c <= i) c = i + 1; return Math.min(c, n); });
  const row = [{ sides: 0, cost: 0, from: -1 }];
  for (let j = 1; j <= n; j++) row.push({ sides: Infinity, cost: Infinity, from: -1 });
  for (let i = 0; i < n; i++) for (let j = i + 1; j <= most[i]; j++) {
    const sides = row[i].sides + 1;
    if (sides > row[j].sides) continue;
    const c = row[i].cost + (j === n ? costTo(i, n) : cost(i, j));
    if (sides < row[j].sides || c < row[j].cost) row[j] = { sides, cost: c, from: i };
  }
  function costTo(i) {
    const k = n + 1 - i;
    const a = s[i];
    const [x, y, xx, xy, yy] = s[n].map((v, c) => v - a[c]);
    const m = [(p[i][0] - p[0][0]) / 2, (p[i][1] - p[0][1]) / 2];
    const [ey, ex] = [p[0][0] - p[i][0], -(p[0][1] - p[i][1])];
    const A = (xx - 2 * x * m[0]) / k + m[0] * m[0];
    const B = (xy - x * m[1] - y * m[0]) / k + m[0] * m[1];
    const C = (yy - 2 * y * m[1]) / k + m[1] * m[1];
    return Math.sqrt(Math.max(0, ex * ex * A + 2 * ex * ey * B + ey * ey * C));
  }
  const out = [];
  for (let j = row[n].from; j >= 0; j = row[j].from) { out.unshift(j); if (j === 0) break; }
  return out;
}

/** Every corner of the polygon moved, by half a pixel at most, to where the lines through its two sides fit best. */
function settled(p, s, po) {
  const [n, m] = [p.length, po.length];
  const line = po.map((i, k) => {
    let j = po[(k + 1) % m];
    if (j <= i) j += n;
    const turns = Math.floor(j / n);
    const r = j % n;
    const all = s[n];
    const [x, y, xx, xy, yy] = s[r + 1].map((v, c) => v - s[i][c] + turns * all[c]);
    const count = j + 1 - i;
    const mid = [x / count, y / count];
    let [a, b, c] = [xx / count - mid[0] * mid[0], xy / count - mid[0] * mid[1], yy / count - mid[1] * mid[1]];
    const big = (a + c + Math.sqrt((a - c) ** 2 + 4 * b * b)) / 2;
    a -= big;
    c -= big;
    const l = Math.abs(a) >= Math.abs(c) ? Math.hypot(a, b) : Math.hypot(b, c);
    const dir = !l ? [0, 0] : Math.abs(a) >= Math.abs(c) ? [-b / l, a / l] : [-c / l, b / l];
    return { mid, dir };
  });
  const form = line.map(({ mid, dir }) => { const d = dot(dir, dir); if (!d) return [0, 0, 0, 0, 0, 0]; const v = [dir[1], -dir[0], mid[1] * dir[0] - mid[0] * dir[1]]; return [v[0] * v[0], v[0] * v[1], v[0] * v[2], v[1] * v[1], v[1] * v[2], v[2] * v[2]].map((x) => x / d); });
  return po.map((at, k) => {
    const q0 = form[(k + m - 1) % m];
    const q1 = form[k];
    const q = q0.map((x, i) => x + q1[i]);
    const own = sub(p[at], p[0]);
    const value = ([x, y]) => q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x + q[3] * y * y + 2 * q[4] * y + q[5];
    let best = null;
    for (;;) {
      const det = q[0] * q[3] - q[1] * q[1];
      if (Math.abs(det) > 1e-12) { best = [(-q[2] * q[3] + q[4] * q[1]) / det, (q[2] * q[1] - q[4] * q[0]) / det]; break; }
      // Two sides in one line say nothing of where along it the corner is: at the foot of the old one.
      const v = q[0] > q[3] ? [-q[1], q[0]] : q[3] ? [-q[3], q[1]] : [1, 0];
      const d = dot(v, v);
      const c = -v[1] * own[1] - v[0] * own[0];
      [v[0] * v[0], v[0] * v[1], v[0] * c, v[1] * v[1], v[1] * c, c * c].forEach((x, i) => { q[i] += x / d; });
    }
    if (Math.abs(best[0] - own[0]) <= 0.5 && Math.abs(best[1] - own[1]) <= 0.5) return [best[0] + p[0][0], best[1] + p[0][1]];
    let least = value(own);
    let found = own;
    const tryOut = (x, y) => { const v = value([x, y]); if (v < least) { least = v; found = [x, y]; } };
    for (const side of [-0.5, 0.5]) {
      const y = own[1] + side;
      if (q[0]) { const x = -(q[1] * y + q[2]) / q[0]; if (Math.abs(x - own[0]) <= 0.5) tryOut(x, y); }
      const x = own[0] + side;
      if (q[3]) { const z = -(q[1] * x + q[4]) / q[3]; if (Math.abs(z - own[1]) <= 0.5) tryOut(x, z); }
    }
    for (const a of [-0.5, 0.5]) for (const b of [-0.5, 0.5]) tryOut(own[0] + a, own[1] + b);
    return [found[0] + p[0][0], found[1] + p[0][1]];
  });
}

const bezier = (t, a, b, c, d) => { const s = 1 - t; return [0, 1].map((k) => s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * d[k]); };
/** Where a curve runs along a direction, or −1. */
function tangentAt(a, b, c, d, dir) {
  const [A, B, C] = [cross(sub(b, a), dir), cross(sub(c, b), dir), cross(sub(d, c), dir)];
  const [x, y, z] = [A - 2 * B + C, -2 * A + 2 * B, A];
  const r = y * y - 4 * x * z;
  if (!x || r < 0) return -1;
  const s = Math.sqrt(r);
  const [t1, t2] = [(-y + s) / (2 * x), (-y - s) / (2 * x)];
  return t1 >= 0 && t1 <= 1 ? t1 : t2 >= 0 && t2 <= 1 ? t2 : -1;
}

/** Each corner as a piece of curve from the middle of one side to the middle of the next, or as a corner: { corner, c: [first, second, end], v, alpha, bend }. */
function bent(v, sharp) {
  const m = v.length;
  return v.map((_, j) => {
    const [a, b, c] = [v[(j + m - 1) % m], v[j], v[(j + 1) % m]];
    const end = way(0.5, c, b);
    const d = sub(c, a);
    const box = Math.abs(d[0]) + Math.abs(d[1]);
    let alpha = 4 / 3;
    if (box) { const dd = Math.abs(turn(a, b, c) / box); alpha = (dd > 1 ? 1 - 1 / dd : 0) / 0.75; }
    if (alpha >= sharp) return { corner: true, c: [b, b, end], v: b, alpha: alpha, side: 0 };
    const k = Math.min(1, Math.max(0.55, alpha));
    return { corner: false, c: [way(0.5 + 0.5 * k, a, b), way(0.5 + 0.5 * k, c, b), end], v: b, alpha: k, side: Math.sign(turn(a, b, c)) };
  });
}

/** Pieces of curve in a row made one where a single one stays within `limit` of the polygon and the old curve. */
function joined(list, limit) {
  const m = list.length;
  const at = (i) => list[mod(i, m)];
  const areas = [0];
  for (let i = 1; i <= m; i++) { const [a, b] = [at(i - 1), at(i)]; areas.push(areas.at(-1) + (b.corner ? 0 : (0.3 * b.alpha * (4 - b.alpha) * turn(a.c[2], b.v, b.c[2])) / 2) + turn(list[0].v, a.c[2], b.c[2]) / 2); }
  // One curve for the pieces i+1 … j.
  const one = (i, j) => {
    const side = at(i + 1).side;
    if (!side || j - i >= m) return null;
    const first = sub(at(i + 1).v, at(i).v);
    const long = Math.hypot(...first);
    for (let k = i + 1; k < j; k++) {
      const next = sub(at(k + 1).v, at(k).v);
      if (at(k + 1).side !== side || Math.sign(cross(first, sub(at(k + 2).v, at(k + 1).v))) !== side) return null;
      const after = sub(at(k + 2).v, at(k + 1).v);
      if (dot(first, after) < long * Math.hypot(...after) * -0.999847695156 || !next) return null;
    }
    const [p0, p1, p2, p3] = [at(i).c[2], at(i + 1).v, at(j).v, at(j).c[2]];
    const i0 = mod(i, m);
    const j0 = mod(j, m);
    let area = areas[j0] - areas[i0] - turn(list[0].v, p0, p3) / 2;
    if (i0 >= j0) area += areas[m];
    const [A1, A2, A3] = [turn(p0, p1, p2), turn(p0, p1, p3), turn(p0, p2, p3)];
    const A4 = A1 + A3 - A2;
    if (A2 === A1 || A3 === A4) return null;
    const t = A3 / (A3 - A4);
    const s = A2 / (A2 - A1);
    const whole = (A2 * t) / 2;
    if (!whole) return null;
    const alpha = 2 - Math.sqrt(4 - area / whole / 0.3);
    if (!Number.isFinite(alpha)) return null;
    const [c0, c1] = [way(t * alpha, p0, p1), way(s * alpha, p3, p2)];
    let off = 0;
    for (let k = i + 1; k < j; k++) {
      const [a, b] = [at(k).v, at(k + 1).v];
      const u = tangentAt(p0, c0, c1, p3, sub(b, a));
      const d = far(a, b);
      if (u < 0 || !d) return null;
      const q = bezier(u, p0, c0, c1, p3);
      const e = turn(a, b, q) / d;
      if (Math.abs(e) > limit || dot(sub(b, a), sub(q, a)) < 0 || dot(sub(a, b), sub(q, b)) < 0) return null;
      off += e * e;
    }
    for (let k = i; k < j; k++) {
      const [a, b] = [at(k).c[2], at(k + 1).c[2]];
      const u = tangentAt(p0, c0, c1, p3, sub(b, a));
      const d = far(a, b);
      if (u < 0 || !d) return null;
      let e = turn(a, b, bezier(u, p0, c0, c1, p3)) / d;
      let f = (turn(a, b, at(k + 1).v) / d) * 0.75 * at(k + 1).alpha;
      if (f < 0) { e = -e; f = -f; }
      if (e < f - limit) return null;
      if (e < f) off += (e - f) ** 2;
    }
    return { corner: false, c: [c0, c1, p3], off };
  };
  const row = [{ count: 0, off: 0 }];
  for (let j = 1; j <= m; j++) {
    const was = row[j - 1];
    let best = { count: was.count + 1, off: was.off, from: j - 1, made: at(j) };
    for (let i = j - 2; i >= 0; i--) {
      const made = one(i, j);
      if (!made) break;
      const here = { count: row[i].count + 1, off: row[i].off + made.off, from: i, made };
      if (here.count < best.count || (here.count === best.count && here.off < best.off)) best = here;
    }
    row.push(best);
  }
  const out = [];
  for (let j = m; j > 0; j = row[j].from) out.unshift(row[j].made);
  return out;
}

/**
 * A border as a closed curve: { points, handles: [[left, right]] }. `sharp`: below it corners are rounded; `limit`: how far, in pixels, curves may stray
 * when they are made one.
 */
export function outlineCurve(points, { sharp = 1, limit = 0.2 } = {}) {
  const s = sums(points);
  const corners = settled(points, s, polygon(points, s));
  if (corners.length < 2) return null;
  let list = bent(corners, sharp);
  if (limit > 0) list = joined(list, limit);
  const out = { points: [], handles: [] };
  const n = list.length;
  const third = (a, b) => way(1 / 3, a, b);
  list.forEach((piece, k) => {
    const start = list[(k + n - 1) % n].c[2];
    const next = piece.corner ? piece.c[0] : null;
    const before = list[(k + n - 1) % n];
    out.points.push(start);
    out.handles.push([before.corner ? third(start, before.c[0]) : before.c[1], next ? third(start, next) : piece.c[0]]);
    if (next) { out.points.push(next); out.handles.push([third(next, start), third(next, piece.c[2])]); }
  });
  return out;
}

/** All outlines of a picture, in pixels from its bottom left corner: [{ points, handles, hole }]. */
export function traceImage(picture, { threshold = 0.5, policy = 'MINORITY', sharp = 1, limit = 0.2 } = {}) {
  const dark = darkPixels(picture, threshold);
  return borders(dark, picture.width, picture.height, policy).flatMap((b) => { const c = outlineCurve(b.points, { sharp, limit }); return c ? [{ ...c, hole: b.hole }] : []; });
}
