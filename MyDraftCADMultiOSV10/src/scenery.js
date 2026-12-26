// The moving backgrounds of the start page: twelve things a draughtsman might draw, drawn anew in
// every frame on one canvas. The same functions make the small pictures of the choice.
const TAU = Math.PI * 2;
const { sin, cos, floor, hypot, min, max, atan2, sqrt } = Math;
/** Always the same "random" number for the same i. */
const luck = (i) => { const v = sin(i * 127.1 + 311.7) * 43758.5453; return v - floor(v); };

function line(g, pts, close) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); if (close) g.closePath(); g.stroke(); }
function ring(g, x, y, r) { g.beginPath(); g.arc(x, y, max(0, r), 0, TAU); g.stroke(); }
function dot(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
function gear(g, x, y, r, n, a) {
  const pts = [];
  for (let i = 0; i < n; i++) for (const [t, k] of [[-0.32, 0.9], [-0.16, 1.08], [0.16, 1.08], [0.32, 0.9]]) { const b = a + ((i + t) / n) * TAU; pts.push([x + cos(b) * r * k, y + sin(b) * r * k]); }
  line(g, pts, true); ring(g, x, y, r * 0.72); ring(g, x, y, r * 0.2);
  for (let i = 0; i < 5; i++) { const b = a + (i / 5) * TAU; ring(g, x + cos(b) * r * 0.46, y + sin(b) * r * 0.46, r * 0.13); }
}
function net(g, w, h, step) { g.beginPath(); for (let x = 0; x <= w; x += step) { g.moveTo(x, 0); g.lineTo(x, h); } for (let y = 0; y <= h; y += step) { g.moveTo(0, y); g.lineTo(w, y); } g.stroke(); }

/** (context, width, height, seconds, unit length, ink(i, strength)) */
const SCENES = {
  blueprint(g, w, h, t, u, ink) {
    g.strokeStyle = ink(0, 0.12); g.lineWidth = 1; net(g, w, h, u);
    // A plate that is drawn, stroke by stroke, dimensioned and drawn again.
    const cx = w * 0.5, cy = h * 0.5, a = u * 6, b = u * 4;
    const part = [...[[-a, -b], [a, -b], [a, b], [-a, b], [-a, -b]].map(([x, y]) => [cx + x, cy + y])];
    const phase = (t * 0.12) % 1.25;
    const upto = (pts, k) => { let left = k * pts.slice(1).reduce((s, p, i) => s + hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0); const out = [pts[0]]; for (let i = 1; i < pts.length && left > 0; i++) { const l = hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); const f = min(1, left / l); out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]); left -= l; } return out; };
    const k = (from, to) => max(0, min(1, (phase - from) / (to - from)));
    g.lineWidth = 2; g.strokeStyle = ink(0, 0.8); line(g, upto(part, k(0, 0.3)));
    const circle = (x, y, r, f) => { if (f > 0) { g.beginPath(); g.arc(cx + x, cy + y, r, -1.57, -1.57 + TAU * f); g.stroke(); } };
    circle(0, 0, u * 2.4, k(0.25, 0.5)); circle(0, 0, u * 1.4, k(0.35, 0.55));
    for (const [i, [x, y]] of [[-a * 0.8, -b * 0.72], [a * 0.8, -b * 0.72], [a * 0.8, b * 0.72], [-a * 0.8, b * 0.72]].entries()) circle(x, y, u * 0.5, k(0.45 + i * 0.04, 0.6 + i * 0.04));
    g.lineWidth = 1; g.strokeStyle = ink(1, 0.7); g.setLineDash([u * 0.7, u * 0.2, u * 0.12, u * 0.2]);
    line(g, upto([[cx - a - u, cy], [cx + a + u, cy]], k(0.6, 0.7))); line(g, upto([[cx, cy - b - u], [cx, cy + b + u]], k(0.65, 0.75))); g.setLineDash([]);
    g.strokeStyle = ink(2, 0.8); const f = k(0.75, 0.95);
    if (f > 0) { line(g, [[cx - a * f, cy + b + u * 2], [cx + a * f, cy + b + u * 2]]); line(g, [[cx + a + u * 2, cy - b * f], [cx + a + u * 2, cy + b * f]]); }
  },
  gears(g, w, h, t, u, ink) {
    g.lineWidth = 1.6;
    // Two trains right across the page, the upper one behind the title, each wheel driven by the last.
    for (const [row, [y0, x0]] of [[0.24, 0.03], [0.74, 0.07]].entries()) {
      let [x, y, n, a] = [w * x0, h * y0, 18, t * (row ? -0.3 : 0.35)];
      for (let i = 0; x < w + u * 6 && i < 40; i++) {
        const k = i + row * 3;
        const size = (u * 3 * n) / 18;
        g.strokeStyle = ink(k, 0.62); gear(g, x, y, size, n, a);
        const m = [12, 24, 15, 20, 11, 26, 14, 18][k % 8];
        // Up when it is below its line, down when above: the train keeps to its height.
        const d = (y > h * y0 ? -1 : 1) * [0.7, 0.5, 0.35, 0.65, 0.8, 0.4, 0.55, 0.3][k % 8];
        const far = size + (u * 3 * m) / 18;
        // The next wheel turns the other way, its teeth in the gaps of this one.
        a = d + Math.PI + Math.PI / m - ((a - d) * n) / m;
        x += cos(d) * far; y += sin(d) * far; n = m;
      }
    }
  },
  curves(g, w, h, t, u, ink) {
    g.lineWidth = 1.3;
    for (const [i, [fx, fy, a, b, c]] of [[0.24, 0.4, 7, 3, 4.4], [0.72, 0.56, 11, 4, 6.5], [0.5, 0.2, 5, 3, 3]].entries()) {
      const k = (u * 5.6) / a;
      const turn = t * 0.06 * (i % 2 ? -1 : 1);
      const pts = [];
      for (let j = 0; j <= 620; j++) { const p = (j / 620) * TAU * b; pts.push([w * fx + k * ((a - b) * cos(p + turn) + c * cos(((a - b) / b) * p - turn)), h * fy + k * ((a - b) * sin(p + turn) - c * sin(((a - b) / b) * p - turn))]); }
      g.strokeStyle = ink(i * 2, 0.55); line(g, pts);
      const p = t * 0.8; g.fillStyle = ink(i * 2, 0.9);
      dot(g, w * fx + k * ((a - b) * cos(p + turn) + c * cos(((a - b) / b) * p - turn)), h * fy + k * ((a - b) * sin(p + turn) - c * sin(((a - b) / b) * p - turn)), u * 0.16);
    }
  },
  cubes(g, w, h, t, u, ink) {
    const s = u * 1.5, dx = s * 0.866;
    g.lineWidth = 1;
    for (let j = -1; j < h / (s * 1.5) + 2; j++) for (let i = -1; i < w / (2 * dx) + 1; i++) {
      const x = i * 2 * dx + (j % 2 ? dx : 0), y = j * s * 1.5;
      const z = sin(x * 0.006 + t * 0.7) + cos(y * 0.008 - t * 0.5);
      const top = y - z * s * 0.35;
      for (const [k, pts] of [[0.34, [[0, -s], [dx, -s / 2], [0, 0], [-dx, -s / 2]]], [0.2, [[-dx, -s / 2], [0, 0], [0, s], [-dx, s / 2]]], [0.1, [[dx, -s / 2], [0, 0], [0, s], [dx, s / 2]]]]) { g.fillStyle = ink(floor((z + 2) * 1.2), k * (0.6 + z * 0.22)); g.beginPath(); pts.forEach(([a, b], q) => (q ? g.lineTo(x + a, top + b) : g.moveTo(x + a, top + b))); g.closePath(); g.fill(); }
    }
  },
  linkage(g, w, h, t, u, ink) {
    // Crank and rocker: the traced points draw their curves.
    const at = (a, cx, cy) => {
      const [r1, r2, r3, d] = [u * 1.8, u * 6, u * 4.4, u * 6];
      const A = [cx + r1 * cos(a), cy + r1 * sin(a)], D = [cx + d, cy];
      const l = hypot(D[0] - A[0], D[1] - A[1]), q = atan2(D[1] - A[1], D[0] - A[0]);
      const b = q - Math.acos(max(-1, min(1, (r2 * r2 + l * l - r3 * r3) / (2 * r2 * l))));
      const B = [A[0] + r2 * cos(b), A[1] + r2 * sin(b)];
      return { A, B, D, P: [A[0] + r2 * 0.5 * cos(b) + u * 3 * sin(b), A[1] + r2 * 0.5 * sin(b) - u * 3 * cos(b)] };
    };
    for (const [i, [fx, fy]] of [[0.12, 0.62], [0.42, 0.44], [0.72, 0.7]].entries()) {
      const [cx, cy] = [w * fx, h * fy];
      const { A, B, D, P } = at(t * (0.9 + i * 0.2) + i * 2, cx, cy);
      g.lineWidth = 1.3; g.strokeStyle = ink(i + 3, 0.6); line(g, Array.from({ length: 121 }, (_, j) => at((j / 120) * TAU, cx, cy).P));
      g.strokeStyle = ink(i, 0.75); g.lineWidth = u * 0.22; g.lineCap = 'round'; line(g, [[cx, cy], A]); line(g, [A, B, P], true); line(g, [B, D]);
      g.lineWidth = 1.4; g.fillStyle = ink(i, 0.9); for (const [x, y] of [[cx, cy], A, B, D, P]) dot(g, x, y, u * 0.24);
    }
  },
  truss(g, w, h, t, u, ink) {
    const n = 14, s = (w * 1.04) / n, y = h * 0.66, high = s * 0.9;
    const load = ((t * 0.09) % 1.2) * n - 1;
    const dip = (i) => { const d = i - load; const e = max(0, 1 - Math.abs(d) / 6); return sin((min(max(i, 0), n) / n) * Math.PI) * u * 1.1 * (0.35 + e); };
    const lo = (i) => [i * s - w * 0.02, y + dip(i)], up = (i) => [(i + 0.5) * s - w * 0.02, y - high * (1 + 0.5 * sin(((i + 0.5) / n) * Math.PI)) + dip(i + 0.5)];
    g.lineWidth = 3; g.strokeStyle = ink(0, 0.65); line(g, Array.from({ length: n + 1 }, (_, i) => lo(i))); line(g, Array.from({ length: n }, (_, i) => up(i)));
    g.lineWidth = 1.6;
    for (let i = 0; i < n; i++) { g.strokeStyle = ink(1, 0.6); line(g, [lo(i), up(i)]); g.strokeStyle = ink(4, 0.6); line(g, [up(i), lo(i + 1)]); }
    g.fillStyle = ink(0, 0.8); for (let i = 0; i <= n; i++) { dot(g, ...lo(i), u * 0.17); if (i < n) dot(g, ...up(i), u * 0.17); }
    if (load > -0.5 && load < n + 0.5) { const [x, b] = lo(load); g.strokeStyle = ink(2, 0.9); g.lineWidth = 2; line(g, [[x, b - u * 3], [x, b - u * 0.2]]); line(g, [[x - u * 0.35, b - u * 0.8], [x, b - u * 0.2], [x + u * 0.35, b - u * 0.8]]); }
  },
  orbits(g, w, h, t, u, ink) {
    const [cx, cy] = [w * 0.5, h * 0.5];
    g.lineWidth = 1;
    for (let i = 1; i <= 8; i++) {
      const a = u * (2 + i * 2.2), e = 0.15 + luck(i) * 0.35, b = a * sqrt(1 - e * e), turn = luck(i + 9) * 3 + t * 0.01;
      const at = (p) => { const [x, y] = [a * (cos(p) - e), b * sin(p)]; return [cx + x * cos(turn) - y * sin(turn), cy + (x * sin(turn) + y * cos(turn)) * 0.62]; };
      g.strokeStyle = ink(i, 0.42); line(g, Array.from({ length: 121 }, (_, j) => at((j / 120) * TAU)));
      const m = (t * 3) / i ** 1.5 + i * 2; let E = m; for (let j = 0; j < 5; j++) E = m + e * sin(E);
      const [x, y] = at(E); g.strokeStyle = ink(i, 0.3); line(g, [[cx, cy], [x, y]]); g.fillStyle = ink(i, 0.85); dot(g, x, y, u * (0.18 + luck(i + 4) * 0.24));
    }
    g.fillStyle = ink(5, 0.7); dot(g, cx, cy, u * 0.7);
  },
  snowflakes(g, w, h, t, u, ink) {
    const koch = (n) => { let p = [[0, -1], [0.866, 0.5], [-0.866, 0.5], [0, -1]]; for (let k = 0; k < n; k++) p = p.slice(1).flatMap((b, i) => { const a = p[i]; const [dx, dy] = [(b[0] - a[0]) / 3, (b[1] - a[1]) / 3]; const c = [a[0] + dx, a[1] + dy]; return [...(i ? [] : [a]), c, [c[0] + dx * 0.5 + dy * 0.866, c[1] + dy * 0.5 - dx * 0.866], [a[0] + 2 * dx, a[1] + 2 * dy], b]; }); return p; };
    const shape = SCENES.koch ??= koch(3);
    g.lineWidth = 1.2;
    for (let i = 0; i < 26; i++) {
      const r = u * (0.7 + luck(i) * 2.2), v = 0.3 + luck(i + 50) * 0.7;
      const y = ((luck(i + 7) * (h + 4 * r) + t * u * v) % (h + 4 * r)) - 2 * r, x = luck(i + 99) * w + sin(t * 0.3 + i) * u, a = t * 0.12 * (i % 2 ? 1 : -1) + i;
      g.strokeStyle = ink(i, 0.35 + v * 0.3); line(g, shape.map(([p, q]) => [x + r * (p * cos(a) - q * sin(a)), y + r * (p * sin(a) + q * cos(a))]), true);
    }
  },
  tiles(g, w, h, t, u, ink) {
    // Quarter circles on squares; now and then one square turns.
    const s = u * 2.2; g.lineWidth = u * 0.2; g.lineCap = 'butt';
    for (let j = 0; j * s < h; j++) for (let i = 0; i * s < w; i++) {
      const k = luck(i * 31 + j * 17), beat = t * 0.14 + k * 7, n = floor(beat), f = min(1, (beat - n) * 6);
      const a = (floor(luck(i * 13 + j * 7 + 1) * 4) + n + f * f * (3 - 2 * f)) * 1.5708;
      g.save(); g.translate((i + 0.5) * s, (j + 0.5) * s); g.rotate(a); g.strokeStyle = ink((i + j) % 7, 0.42);
      g.beginPath(); g.arc(-s / 2, -s / 2, s / 2, 0, 1.5708); g.stroke(); g.beginPath(); g.arc(s / 2, s / 2, s / 2, Math.PI, 4.7124); g.stroke(); g.restore();
    }
  },
  contours(g, w, h, t, u, ink) {
    // Lines of the same height on a moving ground (marching squares)
    const s = max(10, u * 0.62), nx = floor(w / s) + 2, ny = floor(h / s) + 2;
    const f = (x, y) => sin(x * 0.0052 + t * 0.12) * 1.2 + cos(y * 0.0071 - t * 0.09) + 0.8 * sin((x + y) * 0.0043 + t * 0.07) + 0.6 * cos(hypot(x - w * 0.6, y - h * 0.4) * 0.011 - t * 0.2);
    const v = new Float32Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = f(i * s, j * s);
    for (let q = -7; q <= 7; q++) {
      const c = q * 0.4; g.strokeStyle = ink(q + 7, q % 5 ? 0.38 : 0.7); g.lineWidth = q % 5 ? 1 : 1.8; g.beginPath();
      for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const [a, b, d, e] = [v[j * nx + i] - c, v[j * nx + i + 1] - c, v[(j + 1) * nx + i + 1] - c, v[(j + 1) * nx + i] - c]; const p = [];
        if (a > 0 !== b > 0) p.push([(i + a / (a - b)) * s, j * s]); if (b > 0 !== d > 0) p.push([(i + 1) * s, (j + b / (b - d)) * s]); if (d > 0 !== e > 0) p.push([(i + e / (e - d)) * s, (j + 1) * s]); if (e > 0 !== a > 0) p.push([i * s, (j + a / (a - e)) * s]);
        for (let k = 0; k + 1 < p.length; k += 2) { g.moveTo(...p[k]); g.lineTo(...p[k + 1]); }
      }
      g.stroke();
    }
  },
  solids(g, w, h, t, u, ink) {
    const phi = 1.618;
    const cube = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
    const ico = [[0, 1, phi], [0, -1, phi], [0, 1, -phi], [0, -1, -phi], [1, phi, 0], [-1, phi, 0], [1, -phi, 0], [-1, -phi, 0], [phi, 0, 1], [-phi, 0, 1], [phi, 0, -1], [-phi, 0, -1]];
    const octa = [[1.5, 0, 0], [-1.5, 0, 0], [0, 1.5, 0], [0, -1.5, 0], [0, 0, 1.5], [0, 0, -1.5]];
    for (const [i, [p, side, fx, fy, r]] of [[cube, 2, 0.18, 0.42, 2.2], [ico, 2, 0.5, 0.56, 2.6], [octa, 2.13, 0.82, 0.4, 2.2]].entries()) {
      const [a, b] = [t * 0.3 + i, t * 0.21 + i * 2];
      const q = p.map(([x, y, z]) => { const [x1, z1] = [x * cos(a) - z * sin(a), x * sin(a) + z * cos(a)]; const [y1, z2] = [y * cos(b) - z1 * sin(b), y * sin(b) + z1 * cos(b)]; const k = (r * u * 6) / (6 - z2); return [w * fx + x1 * k, h * fy + y1 * k, z2]; });
      for (let m = 0; m < p.length; m++) for (let n = m + 1; n < p.length; n++) if (Math.abs(hypot(p[m][0] - p[n][0], p[m][1] - p[n][1], p[m][2] - p[n][2]) - side) < 0.05) { const back = q[m][2] + q[n][2] < -0.3; g.lineWidth = back ? 1 : 2; g.setLineDash(back ? [u * 0.25, u * 0.2] : []); g.strokeStyle = ink(i * 2, back ? 0.35 : 0.75); line(g, [q[m], q[n]]); }
      g.setLineDash([]);
    }
  },
  waves(g, w, h, t, u, ink) {
    // A turning pointer and the curve it writes; its harmonics below
    g.lineWidth = 2;
    for (const [i, n] of [1, 3, 5].entries()) {
      const y = h * (0.24 + i * 0.26), x0 = w * 0.16; let [x, yy] = [x0, y];
      const reach = (s) => { let v = 0; for (let k = 1; k <= n; k += 2) v += (sin(s * k) / k) * u * 2.2; return v; };
      for (let k = 1; k <= n; k += 2) { g.lineWidth = 1; g.strokeStyle = ink(i * 2, 0.4); ring(g, x, yy, (u * 2.2) / k); const a = t * 1.1 * k; const p = [x + (cos(a) * u * 2.2) / k, yy - (sin(a) * u * 2.2) / k]; g.lineWidth = 2; g.strokeStyle = ink(i * 2, 0.8); line(g, [[x, yy], p]); [x, yy] = p; }
      const x1 = w * 0.32; g.lineWidth = 1; g.setLineDash([4, 5]); g.strokeStyle = ink(i * 2, 0.5); line(g, [[x, yy], [x1, yy]]); g.setLineDash([]);
      g.lineWidth = 2; g.strokeStyle = ink(i * 2, 0.7); line(g, Array.from({ length: 260 }, (_, j) => [x1 + (j / 260) * w * 0.68, y - reach(t * 1.1 - j * 0.055)]));
    }
  },
};
const HUES = [212, 262, 8, 158, 32, 330, 190];
const inks = (dark) => (i, a) => `hsl(${HUES[((i % HUES.length) + HUES.length) % HUES.length]} ${dark ? 72 : 62}% ${dark ? 66 : 44}% / ${a})`;

/** A small still picture of one of them. */
export function picture(canvas, kind, dark) {
  // Drawn as on a small page and made smaller: thin lines, and the whole of every scene.
  const [w, h, k] = [560, 310, 0.75];
  canvas.width = w * k; canvas.height = h * k;
  const g = canvas.getContext('2d');
  g.scale(k, k);
  g.save(); SCENES[kind](g, w, h, 7.4, 17, inks(dark)); g.restore();
}
export class Scenery {
  constructor(host) {
    this.canvas = document.createElement('canvas');
    host.append(this.canvas);
    this.host = host;
    this.kind = 'blueprint'; this.speed = 1; this.clear = 0; this.t = 6; this.on = false;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    new ResizeObserver(() => { this.sized = false; this.once(); }).observe(host);
    document.addEventListener('visibilitychange', () => this.run(this.wanted));
  }
  theme(c, dark) { this.c = c; this.dark = dark; this.once(); }
  set({ kind = this.kind, speed = this.speed, clear = this.clear }) { Object.assign(this, { kind, speed, clear }); this.canvas.style.opacity = 1 - clear; this.once(); }
  once() { if (this.wanted && !this.on) this.paint(); }
  run(on) {
    this.wanted = on;
    const go = on && !document.hidden;
    if (go === this.on) { this.once(); return; }
    this.on = go;
    this.last = 0;
    if (go) requestAnimationFrame((n) => this.frame(n));
  }
  frame(now) {
    if (!this.on) return;
    requestAnimationFrame((n) => this.frame(n));
    // Thirty pictures a second are plenty for something behind the page.
    if (this.last && now - this.last < 30) return;
    const step = this.last ? min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    if (step && (!this.speed || this.reduced.matches)) return;
    this.t += step * this.speed;
    this.paint();
  }
  paint() {
    const [w, h] = [this.host.clientWidth, this.host.clientHeight];
    if (!w || !h || !this.c) return;
    const d = min(1.5, devicePixelRatio || 1);
    if (!this.sized) { this.canvas.width = w * d; this.canvas.height = h * d; this.sized = true; }
    const g = this.canvas.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, w, h);
    g.save(); SCENES[this.kind](g, w, h, this.t, max(16, h / 26), inks(this.dark)); g.restore();
  }
}
