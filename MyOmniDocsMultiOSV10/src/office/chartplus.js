// More chart kinds for the extended renderer (chartx.js): true 3-D columns, bars, lines, areas and pies (turned,
// tilted, seen in perspective; columns as boxes, cylinders, cones or pyramids), pie of pie and bar of pie, and
// filled maps of the world's countries or of the provinces of Korea.
//
// Options on the chart:
//   view3d: { rotX (tilt, -90‥90), rotY (turn, 0‥360), perspective (0‥120), rightAngle, depth (% of a column's width
//             step, 20‥2000), height (% of the base, 5‥500) }
//   shape: 'box' | 'cylinder' | 'cone' | 'pyramid'                       (3-D columns and bars)
//   ofPie: { split: 'pos' | 'val' | 'percent', value, second (% of the first, 5‥200), gap (0‥500) }
//   map: { area: 'auto' | 'world' | 'korea', low, high (colours), extent: 'data' | 'all' }
// Every function gets the renderer's context (cx) and its helpers (h).
import { CHART_COLORS } from './chart.js';
import { WORLD, KOREA } from './mapshapes.js';

const D2R = Math.PI / 180;
const num = (v, d) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

/** The view of a 3-D chart, its defaults filled in. */
export function view3dOf(chart) {
  const v = chart.view3d ?? {};
  const pie = /^pie/.test(chart.kind ?? chart.type ?? '');
  return {
    rotX: Math.max(-90, Math.min(90, num(v.rotX, pie ? 30 : 15))),
    rotY: ((num(v.rotY, pie ? 0 : 20) % 360) + 360) % 360,
    perspective: v.rightAngle ? 0 : Math.max(0, Math.min(120, num(v.perspective, 30))),
    rightAngle: Boolean(v.rightAngle),
    depth: Math.max(20, Math.min(2000, num(v.depth, 100))),
    height: Math.max(5, Math.min(500, num(v.height, pie ? 25 : 100))),
  };
}

// ───────────────────────── a small 3-D scene

/** A camera over a box of the world: point → screen, and normal → facing the eye. */
function camera(view, size) {
  const a = view.rotY * D2R; const b = view.rotX * D2R;
  const [W, H, D] = size;
  const r = Math.hypot(W, H, D) / 2 || 1;
  const dist = view.perspective > 0 ? r * 2.2 * (60 / (view.perspective + 30)) + r : Infinity;
  const turn = ([x, y, z]) => {
    const px = x - W / 2; const py = y - H / 2; const pz = z - D / 2;
    const x1 = px * Math.cos(a) + pz * Math.sin(a);
    const z1 = -px * Math.sin(a) + pz * Math.cos(a);
    const y2 = py * Math.cos(b) + z1 * Math.sin(b);
    const z2 = -py * Math.sin(b) + z1 * Math.cos(b);
    return [x1, y2, z2];
  };
  const toEye = (p) => {
    const [x, y, z] = turn(p);
    const s = Number.isFinite(dist) ? dist / Math.max(dist * 0.2, dist + z) : 1;
    return [x * s, -y * s, z];
  };
  const facing = ([nx, ny, nz]) => {
    const x1 = nx * Math.cos(a) + nz * Math.sin(a);
    const z1 = -nx * Math.sin(a) + nz * Math.cos(a);
    const y2 = ny * Math.cos(b) + z1 * Math.sin(b);
    const z2 = -ny * Math.sin(b) + z1 * Math.cos(b);
    return [x1, y2, z2];
  };
  return { toEye, facing };
}

/** Fits eye points into a rectangle: returns the mapping. */
function fitter(points, rect) {
  const xs = points.map((p) => p[0]); const ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs); const x1 = Math.max(...xs); const y0 = Math.min(...ys); const y1 = Math.max(...ys);
  const k = Math.min(rect.w / (x1 - x0 || 1), rect.h / (y1 - y0 || 1));
  const ox = rect.x + (rect.w - (x1 - x0) * k) / 2 - x0 * k;
  const oy = rect.y + (rect.h - (y1 - y0) * k) / 2 - y0 * k;
  return (p) => [ox + p[0] * k, oy + p[1] * k];
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

/** A solid: faces (rings of world points) around a centre. */
function prism(base, top, axisDir) {
  // base, top: rings of points; top may be one point (an apex).
  const faces = [];
  const n = base.length;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    faces.push(top.length === 1 ? [base[i], base[j], top[0]] : [base[i], base[j], top[j], top[i]]);
  }
  faces.push([...base].reverse());
  if (top.length > 1) faces.push(top);
  void axisDir;
  return faces;
}

/** The faces of a column or bar of a shape, from `lo` to `hi` along the axis (0 = x, 1 = y), around (c1, c2). */
function solidFaces(shape, axis, lo, hi, centre, half) {
  const ringAt = (t, scale) => {
    const k = shape === 'cylinder' || shape === 'cone' ? 16 : 4;
    const out = [];
    for (let i = 0; i < k; i += 1) {
      const ang = shape === 'cylinder' || shape === 'cone' ? (i / k) * Math.PI * 2 : (i / k) * Math.PI * 2 + Math.PI / 4;
      const r = (shape === 'cylinder' || shape === 'cone' ? 1 : Math.SQRT2) * scale;
      const u = centre[0] + Math.cos(ang) * half[0] * r; const w = centre[1] + Math.sin(ang) * half[1] * r;
      out.push(axis === 1 ? [u, t, w] : [t, u, w]);
    }
    return out;
  };
  const pointed = shape === 'cone' || shape === 'pyramid';
  const base = ringAt(lo, 1);
  const top = pointed ? [axis === 1 ? [centre[0], hi, centre[1]] : [hi, centre[0], centre[1]]] : ringAt(hi, 1);
  return prism(base, top);
}

/** Paints faces of solids, far solids first; a face is shown when it looks at the eye. */
function paintSolids(P, solids, cam, fit, h) {
  const out = [];
  for (const s of solids) {
    const centre = s.faces.flat().reduce((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]).map((v) => v / s.faces.flat().length);
    const depth = cam.toEye(centre)[2];
    const paths = [];
    for (const f of s.faces) {
      let n = norm(cross(sub(f[1], f[0]), sub(f[2], f[0])));
      const mid = f.reduce((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]).map((v) => v / f.length);
      if (n[0] * (mid[0] - centre[0]) + n[1] * (mid[1] - centre[1]) + n[2] * (mid[2] - centre[2]) < 0) n = n.map((v) => -v);
      const e = cam.facing(n);
      if (!s.both && e[2] > 1e-6) continue;
      const light = Math.max(-1, Math.min(1, -e[2] * 0.25 + e[1] * 0.55 - e[0] * 0.2));
      const pts = f.map((p) => fit(cam.toEye(p)));
      paths.push(`<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${h.f1(p[0])} ${h.f1(p[1])}`).join('')}Z" fill="${h.shade(s.color, light * 0.35 - 0.05)}" stroke="${h.shade(s.color, -0.35)}" stroke-width="0.5" stroke-opacity="${s.edge ?? 0.6}"${s.opacity ? ` fill-opacity="${s.opacity}"` : ''}/>`);
    }
    out.push([depth, paths.join(''), s]);
  }
  out.sort((a, b) => b[0] - a[0]);
  P.push(`<g class="chart-3d">${out.map((o) => o[1]).join('')}</g>`);
  return out.map((o) => o[2]);
}

// ───────────────────────── 3-D columns, bars, lines and areas

export function draw3D(cx, h) {
  const { P, fs, tp, text, grid, labels, axes, chart, series, categories, count, kind, box } = cx;
  const view = view3dOf(chart);
  const horizontal = kind === 'bar3D';
  const n = Math.max(1, count); const m = Math.max(1, series.length);
  const all = series.flatMap((s) => s.values.slice(0, count)).filter((v) => v !== null);
  const ax = h.makeAxis(all.length ? Math.min(...all) : 0, all.length ? Math.max(...all) : 1, axes.value ?? {}, true);
  const step = view.depth / 100;
  const D = m * step;
  const L = n; // the length of the category axis
  const Hv = Math.max(2, n * 0.75); // the length of the value axis
  // World: x across, y up, z away from the eye. The value runs up (columns) or across (bars).
  const size = horizontal ? [Hv, L, D] : [L, Hv, D];
  const at = (cat, value, z) => (horizontal ? [ax.f(value) * Hv, L - cat, z] : [cat, ax.f(value) * Hv, z]);
  const cam = camera(view, size);
  const corners = [];
  for (const x of [0, size[0]]) for (const y of [0, size[1]]) for (const z of [0, size[2]]) corners.push(cam.toEye([x, y, z]));
  const valW = Math.max(...ax.ticks.map((v) => h.textW(h.fmtNum(v, ax.numFmt), fs))) + 10;
  const catW = horizontal ? Math.min((box.right - box.left) * 0.25, Math.max(...categories.map((c) => h.textW(c, fs)), fs) + 10) : 0;
  const serW = Math.min((box.right - box.left) * 0.22, Math.max(...series.map((s) => h.textW(s.name ?? '', fs)), 0) + 10);
  const rect = { x: box.left + (horizontal ? catW : valW), y: box.top + fs, w: box.right - box.left - (horizontal ? catW : valW) - serW, h: box.bottom - box.top - fs * 3.2 };
  if (rect.w < 20 || rect.h < 20) return;
  const fit = fitter(corners, rect);
  const scr = (p) => fit(cam.toEye(p));
  const poly = (pts, fill, extra = '') => `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${h.f1(p[0])} ${h.f1(p[1])}`).join('')}Z" fill="${fill}"${extra}/>`;
  // Walls and floor, then the gridlines on them.
  const [W, Hh] = size;
  const back = [[0, 0, D], [W, 0, D], [W, Hh, D], [0, Hh, D]];
  const side = [[0, 0, 0], [0, 0, D], [0, Hh, D], [0, Hh, 0]];
  const floor = [[0, 0, 0], [W, 0, 0], [W, 0, D], [0, 0, D]];
  const wall = chart.plotFill ?? '#f7f7f7';
  P.push(`<g class="chart-walls">${[back, side, floor].map((f) => poly(f.map(scr), wall, ` stroke="${grid}"`)).join('')}`);
  const showGrid = axes.value?.gridlines !== false;
  for (const v of ax.ticks) {
    const t = ax.f(v);
    const line = horizontal ? [[t * Hv, 0, 0], [t * Hv, 0, D], [t * Hv, Hh, D]] : [[0, t * Hv, 0], [0, t * Hv, D], [W, t * Hv, D]];
    if (showGrid) P.push(`<path d="${line.map(scr).map((p, i) => `${i ? 'L' : 'M'}${h.f1(p[0])} ${h.f1(p[1])}`).join('')}" fill="none" stroke="${axes.value?.gridColor ?? grid}"/>`);
    const [lx, ly] = scr(line[0]);
    if (!axes.value?.hidden) P.push(horizontal ? tp('value', lx, ly + fs * 1.2, h.fmtNum(v, ax.numFmt), fs, text) : tp('value', lx - 5, ly + fs * 0.35, h.fmtNum(v, ax.numFmt), fs, text, 'end'));
  }
  P.push('</g>');
  if (!axes.category?.hidden) {
    for (let i = 0; i < n; i += 1) {
      const p = horizontal ? scr([0, L - (i + 0.5), 0]) : scr([i + 0.5, 0, 0]);
      P.push(horizontal ? tp('category', p[0] - 5, p[1] + fs * 0.35, categories[i] ?? '', fs, text, 'end') : tp('category', p[0], p[1] + fs * 1.2, categories[i] ?? '', fs, text));
    }
  }
  if (m > 1 || kind !== 'column3D') series.forEach((s, k) => { const p = scr([W, 0, (k + 0.5) * step]); P.push(tp('legend', p[0] + 5, p[1] + fs * 0.35, s.name ?? '', fs, text, 'start')); });
  // The data.
  const gap = Math.max(0, num(chart.gapWidth, 150)) / 100;
  const thick = 1 / (1 + gap);
  const solids = [];
  const zero = Math.max(ax.min, Math.min(ax.max, 0));
  series.forEach((s, k) => {
    const deep = kind === 'line3D' ? 0.6 : thick;
    const z0 = k * step + (step * (1 - deep)) / 2; const z1 = z0 + step * deep;
    if (kind === 'column3D' || kind === 'bar3D') {
      for (let i = 0; i < n; i += 1) {
        const v = s.values[i];
        if (v === null || v === undefined || chart.hidden?.[i]) continue;
        const lo = Math.max(ax.min, Math.min(ax.max, Math.min(zero, v))); const hi = Math.max(ax.min, Math.min(ax.max, Math.max(zero, v)));
        const cat = i + 0.5;
        const p0 = at(cat, lo, 0); const p1 = at(cat, hi, 0);
        const axis = horizontal ? 0 : 1;
        const a = horizontal ? p0[0] : p0[1]; const b = horizontal ? p1[0] : p1[1];
        const down = v < zero;
        const centre = [horizontal ? L - cat : cat, (z0 + z1) / 2];
        const faces = solidFaces(chart.shape ?? 'box', axis, down ? b : a, down ? a : b, centre, [thick / 2, (step * thick) / 2]);
        solids.push({ faces, color: s.opt?.points?.[i] ?? s.color, label: labels ? { v, i, s, top: horizontal ? [Math.max(a, b), L - cat, z0] : [cat, Math.max(a, b), z0] } : null });
      }
    } else {
      const pts = [];
      for (let i = 0; i < n; i += 1) { const v = s.values[i]; pts.push(v === null || v === undefined ? null : at(i + 0.5, Math.max(ax.min, Math.min(ax.max, v)), 0)); }
      if (kind === 'line3D') {
        for (let i = 0; i + 1 < n; i += 1) {
          const a = pts[i]; const b = pts[i + 1];
          if (!a || !b) continue;
          solids.push({ faces: [[[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]]], color: s.color, both: true });
        }
      } else {
        const base = at(0, zero, 0)[1];
        const run = pts.map((p, i) => p ?? [i + 0.5, base, 0]);
        const front = [[run[0][0], base, z0], ...run.map((p) => [p[0], p[1], z0]), [run[run.length - 1][0], base, z0]];
        const backF = front.map((p) => [p[0], p[1], z1]);
        const faces = [front, backF];
        for (let i = 0; i + 1 < front.length; i += 1) faces.push([front[i], front[i + 1], backF[i + 1], backF[i]]);
        faces.push([front[front.length - 1], front[0], backF[0], backF[front.length - 1]]);
        solids.push({ faces, color: s.color });
      }
      if (labels) pts.forEach((p, i) => { if (p) solids.push({ faces: [], label: { v: s.values[i], i, s, top: [p[0], p[1], z0] } }); });
    }
  });
  paintSolids(P, solids.filter((x) => x.faces.length), cam, fit, h);
  for (const x of solids) {
    if (!x.label) continue;
    const [lx, ly] = scr(x.label.top);
    P.push(tp('labels', lx + (horizontal ? 6 : 0), ly - (horizontal ? -fs * 0.3 : 5), h.labelText(labels, { value: x.label.v, category: categories[x.label.i], series: x.label.s.name }), Math.max(8, fs * 0.85), text, horizontal ? 'start' : 'middle'));
  }
}

// ───────────────────────── a 3-D pie

export function drawPie3D(cx, h) {
  const { P, fs, tp, labels, series, categories, count, box, chart } = cx;
  const view = view3dOf(chart);
  const values = series[0].values.slice(0, count).map((v) => Math.max(0, v ?? 0));
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const tilt = Math.max(0.12, Math.abs(Math.sin(view.rotX * D2R)));
  const W = box.right - box.left; const H = box.bottom - box.top;
  // Height of the side as a share of the radius.
  const edgeK = (view.height / 100) * 0.4 * Math.cos(view.rotX * D2R);
  const rx = Math.max(10, Math.min(W / 2 - 8, (H - 8) / (2 * tilt + edgeK)));
  const ry = rx * tilt; const edge = rx * edgeK;
  const cxp = (box.left + box.right) / 2; const cyp = box.top + (H - edge) / 2;
  const pt = (a, dy = 0) => [cxp + Math.cos(a) * rx, cyp + Math.sin(a) * ry + dy];
  const p2 = (a, dy) => pt(a, dy).map(h.f1).join(' ');
  let angle = (view.rotY - 90) * D2R;
  const slices = values.map((v, i) => { const a0 = angle; angle += (v / total) * Math.PI * 2; return { v, i, a0, a1: angle, color: series[0].opt?.points?.[i] ?? chart.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length] }; });
  const sides = []; const tops = [];
  for (const s of slices) {
    if (!(s.v > 0) || chart.hidden?.[s.i]) continue;
    // The outer wall shows where the edge faces the eye: angles whose sine is positive.
    for (let k = -1; k <= 2; k += 1) {
      const lo = Math.max(s.a0, k * 2 * Math.PI); const hi = Math.min(s.a1, k * 2 * Math.PI + Math.PI);
      if (hi - lo < 1e-4) continue;
      const large = hi - lo > Math.PI ? 1 : 0;
      sides.push(`<path d="M${p2(lo, 0)}A${h.f1(rx)} ${h.f1(ry)} 0 ${large} 1 ${p2(hi, 0)}L${p2(hi, edge)}A${h.f1(rx)} ${h.f1(ry)} 0 ${large} 0 ${p2(lo, edge)}Z" fill="${h.shade(s.color, -0.3)}" stroke="${h.shade(s.color, -0.45)}" stroke-width="0.5"/>`);
    }
    const a = s.a1 - s.a0;
    const d = a >= Math.PI * 2 - 1e-6
      ? `M${p2(0, 0)}A${h.f1(rx)} ${h.f1(ry)} 0 1 1 ${p2(Math.PI, 0)}A${h.f1(rx)} ${h.f1(ry)} 0 1 1 ${p2(0, 0)}Z`
      : `M${h.f1(cxp)} ${h.f1(cyp)}L${p2(s.a0, 0)}A${h.f1(rx)} ${h.f1(ry)} 0 ${a > Math.PI ? 1 : 0} 1 ${p2(s.a1, 0)}Z`;
    tops.push(`<path d="${d}" fill="${s.color}" stroke="#fff" stroke-width="1"/>`);
    const cfg = labels ?? { percent: true, value: false };
    if (a > 0.2) {
      const mid = (s.a0 + s.a1) / 2;
      const [lx, ly] = [cxp + Math.cos(mid) * rx * 0.62, cyp + Math.sin(mid) * ry * 0.62];
      tops.push(tp('labels', lx, ly + fs * 0.35, h.labelText(cfg, { value: s.v, category: categories[s.i], series: series[0].name, percent: s.v / total }), fs, '#fff', 'middle', ' font-weight="600"'));
    }
  }
  P.push('<g class="chart-3d">', ...sides, ...tops, '</g>');
}

// ───────────────────────── pie of pie and bar of pie

/** Which points go to the second plot. */
export function ofPieSplit(values, o = {}) {
  const n = values.length;
  const total = values.reduce((a, b) => a + Math.max(0, b ?? 0), 0) || 1;
  const k = num(o.value, o.split === 'percent' ? 10 : o.split === 'val' ? 0 : Math.min(2, Math.max(0, n - 1)));
  return values.map((v, i) => {
    if (o.split === 'val') return (v ?? 0) < k;
    if (o.split === 'percent') return ((v ?? 0) / total) * 100 < k;
    return i >= n - Math.max(0, Math.round(k));
  });
}

export function drawOfPie(cx, h) {
  const { P, fs, tp, labels, series, categories, count, kind, box, chart, words, text } = cx;
  const o = chart.ofPie ?? {};
  const values = series[0].values.slice(0, count).map((v) => Math.max(0, v ?? 0));
  const second = ofPieSplit(values, o);
  const firstIdx = values.map((_, i) => i).filter((i) => !second[i]);
  const secIdx = values.map((_, i) => i).filter((i) => second[i]);
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const other = secIdx.reduce((a, i) => a + values[i], 0);
  const colorOf = (i) => series[0].opt?.points?.[i] ?? chart.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length];
  const W = box.right - box.left; const H = box.bottom - box.top;
  const size = Math.max(5, Math.min(200, num(o.second, 75))) / 100;
  const gapK = Math.max(0, Math.min(500, num(o.gap, 100))) / 100;
  // r (first) + gap + second plot, across the width.
  const r = Math.max(10, Math.min(H / 2 - 6, (W - 12) / (2 + gapK * 0.6 + 2 * size)));
  const r2 = r * size;
  const c1 = [box.left + (W - (2 * r + gapK * 0.6 * r + 2 * r2)) / 2 + r, (box.top + box.bottom) / 2];
  const c2 = [c1[0] + r + gapK * 0.6 * r + r2, c1[1]];
  const cfg = labels ?? { percent: true, value: false };
  const slice = (c, rr, a0, a1, color, value, cat, i) => {
    const a = a1 - a0;
    const p = (ang) => `${h.f1(c[0] + Math.cos(ang) * rr)} ${h.f1(c[1] + Math.sin(ang) * rr)}`;
    P.push(a >= Math.PI * 2 - 1e-6 ? `<circle cx="${h.f1(c[0])}" cy="${h.f1(c[1])}" r="${h.f1(rr)}" fill="${color}" stroke="#fff"/>` : `<path d="M${h.f1(c[0])} ${h.f1(c[1])}L${p(a0)}A${h.f1(rr)} ${h.f1(rr)} 0 ${a > Math.PI ? 1 : 0} 1 ${p(a1)}Z" fill="${color}" stroke="#fff" stroke-width="1"${i !== undefined ? ` data-point="${i}"` : ''}/>`);
    if (a > 0.25) { const mid = (a0 + a1) / 2; P.push(tp('labels', c[0] + Math.cos(mid) * rr * 0.62, c[1] + Math.sin(mid) * rr * 0.62 + fs * 0.35, h.labelText(cfg, { value, category: cat, series: series[0].name, percent: value / total }), fs, '#fff', 'middle', ' font-weight="600"')); }
  };
  // The first plot: its own points, and "Other" facing the second plot.
  const otherA = (other / total) * Math.PI * 2;
  let angle = otherA / 2;
  for (const i of firstIdx) { const a = (values[i] / total) * Math.PI * 2; slice(c1, r, angle, angle + a, colorOf(i), values[i], categories[i], i); angle += a; }
  if (other > 0) slice(c1, r, -otherA / 2, otherA / 2, '#d0d0d0', other, words.other ?? h.t('sheet.chx.other', null, 'Other'));
  if (!secIdx.length || other <= 0) return;
  // Lines from the edge of "Other" to the second plot.
  const e1 = [c1[0] + Math.cos(-otherA / 2) * r, c1[1] + Math.sin(-otherA / 2) * r];
  const e2 = [c1[0] + Math.cos(otherA / 2) * r, c1[1] + Math.sin(otherA / 2) * r];
  if (kind === 'barOfPie') {
    const bw = r2 * 0.55; const bh = r2 * 2;
    const x0 = c2[0] - bw / 2; let y = c2[1] - bh / 2;
    P.push(`<path class="chart-series-lines" d="M${h.f1(e1[0])} ${h.f1(e1[1])}L${h.f1(x0)} ${h.f1(y)}M${h.f1(e2[0])} ${h.f1(e2[1])}L${h.f1(x0)} ${h.f1(y + bh)}" stroke="${text}" stroke-opacity="0.6" fill="none"/>`);
    for (const i of secIdx) {
      const hh = (values[i] / other) * bh;
      P.push(`<rect x="${h.f1(x0)}" y="${h.f1(y)}" width="${h.f1(bw)}" height="${h.f1(hh)}" fill="${colorOf(i)}" stroke="#fff" data-point="${i}"/>`);
      if (hh > fs) P.push(tp('labels', x0 + bw + 4, y + hh / 2 + fs * 0.35, h.labelText(cfg, { value: values[i], category: categories[i], series: series[0].name, percent: values[i] / total }), fs, text, 'start'));
      y += hh;
    }
  } else {
    P.push(`<path class="chart-series-lines" d="M${h.f1(e1[0])} ${h.f1(e1[1])}L${h.f1(c2[0])} ${h.f1(c2[1] - r2)}M${h.f1(e2[0])} ${h.f1(e2[1])}L${h.f1(c2[0])} ${h.f1(c2[1] + r2)}" stroke="${text}" stroke-opacity="0.6" fill="none"/>`);
    let a = Math.PI - Math.PI * (secIdx.reduce((s, i) => s + values[i], 0) / other);
    for (const i of secIdx) { const span = (values[i] / other) * Math.PI * 2; slice(c2, r2, a, a + span, colorOf(i), values[i], categories[i], i); a += span; }
  }
}

// ───────────────────────── filled maps

const fold = (s) => String(s ?? '').trim().toLowerCase().normalize('NFKC').replace(/[\s.'’-]+/g, '');
const lookups = new WeakMap();
function lookup(set) {
  if (!lookups.has(set)) {
    const m = new Map();
    set.regions.forEach((r, i) => r[0].forEach((name) => { if (!m.has(fold(name))) m.set(fold(name), i); }));
    lookups.set(set, m);
  }
  return lookups.get(set);
}

/** The map set a chart's places are in, and each place's region (or -1). */
export function mapRegions(categories, area = 'auto') {
  const find = (set) => categories.map((c) => lookup(set).get(fold(c)) ?? -1);
  if (area === 'world') return { set: WORLD, at: find(WORLD), name: 'world' };
  if (area === 'korea') return { set: KOREA, at: find(KOREA), name: 'korea' };
  const kr = find(KOREA); const w = find(WORLD);
  const hits = (a) => a.filter((i) => i >= 0).length;
  return hits(kr) > hits(w) ? { set: KOREA, at: kr, name: 'korea' } : { set: WORLD, at: w, name: 'world' };
}

/** The bounds of a region's path: of its largest part (a country's far islands do not count). */
function boundsOf(d) {
  let best = null;
  for (const part of d.split('M').filter(Boolean)) {
    const nums = part.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) { x0 = Math.min(x0, nums[i]); x1 = Math.max(x1, nums[i]); y0 = Math.min(y0, nums[i + 1]); y1 = Math.max(y1, nums[i + 1]); }
    const b = { x0, y0, x1, y1, a: (x1 - x0) * (y1 - y0) };
    if (!best || b.a > best.a) best = b;
  }
  return best ?? { x0: 0, y0: 0, x1: 0, y1: 0, a: 0 };
}

const mix = (a, b, k) => {
  const of = (c) => { const n = parseInt(String(c).replace('#', ''), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const [x, y] = [of(a), of(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
};

export function drawFilledMap(cx, h) {
  const { P, fs, tp, text, labels, series, categories, count, box, chart } = cx;
  const o = chart.map ?? {};
  const { set, at } = mapRegions(categories.slice(0, count), o.area ?? 'auto');
  const values = series[0].values.slice(0, count);
  const numeric = values.some((v) => v !== null);
  const nums = values.filter((v) => v !== null);
  const lo = nums.length ? Math.min(...nums) : 0; const hi = nums.length ? Math.max(...nums) : 1;
  const low = /^#[0-9a-f]{6}$/i.test(o.low ?? '') ? o.low : '#deebf7';
  const high = /^#[0-9a-f]{6}$/i.test(o.high ?? '') ? o.high : (series[0].opt?.color || chart.colors?.[0] || '#1f4e79');
  const fills = new Map();
  categories.slice(0, count).forEach((c, i) => {
    const r = at[i];
    if (r < 0) return;
    fills.set(r, numeric ? (values[i] === null ? null : mix(low, high, hi > lo ? (values[i] - lo) / (hi - lo) : 1)) : chart.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length]);
  });
  // What is shown: the places with data (with some room around them), or the whole map.
  let vb = { x0: 0, y0: 0, x1: set.width, y1: set.height };
  if ((o.extent ?? (set === WORLD ? 'data' : 'all')) === 'data' && fills.size) {
    const b = [...fills.keys()].map((r) => boundsOf(set.regions[r][1]));
    vb = { x0: Math.min(...b.map((x) => x.x0)), y0: Math.min(...b.map((x) => x.y0)), x1: Math.max(...b.map((x) => x.x1)), y1: Math.max(...b.map((x) => x.y1)) };
    const pad = Math.max(8, (vb.x1 - vb.x0) * 0.08, (vb.y1 - vb.y0) * 0.08);
    vb = { x0: Math.max(0, vb.x0 - pad), y0: Math.max(0, vb.y0 - pad), x1: Math.min(set.width, vb.x1 + pad), y1: Math.min(set.height, vb.y1 + pad) };
  }
  const legendW = numeric && chart.legend !== 'none' ? fs * 5 : 0;
  const rect = { x: box.left, y: box.top, w: box.right - box.left - legendW, h: box.bottom - box.top };
  const k = Math.min(rect.w / (vb.x1 - vb.x0 || 1), rect.h / (vb.y1 - vb.y0 || 1));
  const ox = rect.x + (rect.w - (vb.x1 - vb.x0) * k) / 2 - vb.x0 * k;
  const oy = rect.y + (rect.h - (vb.y1 - vb.y0) * k) / 2 - vb.y0 * k;
  const id = `m${Math.random().toString(36).slice(2, 8)}`;
  P.push(`<defs><clipPath id="${id}"><rect x="${h.f1(rect.x)}" y="${h.f1(rect.y)}" width="${h.f1(rect.w)}" height="${h.f1(rect.h)}"/></clipPath></defs>`);
  P.push(`<g class="chart-map" clip-path="url(#${id})"><g transform="translate(${h.f1(ox)} ${h.f1(oy)}) scale(${k.toFixed(4)})" stroke="#ffffff" stroke-width="${(0.8 / k).toFixed(3)}" stroke-linejoin="round">`);
  set.regions.forEach((r, i) => { P.push(`<path d="${r[1]}" fill="${fills.get(i) ?? '#e7e6e6'}"${fills.has(i) ? ` data-region="${i}"` : ''}/>`); });
  P.push('</g></g>');
  if (labels) {
    categories.slice(0, count).forEach((c, i) => {
      if (at[i] < 0) return;
      const b = boundsOf(set.regions[at[i]][1]);
      const x = ox + ((b.x0 + b.x1) / 2) * k; const y = oy + ((b.y0 + b.y1) / 2) * k;
      if (x < rect.x || x > rect.x + rect.w) return;
      P.push(tp('labels', x, y + fs * 0.3, h.labelText(labels, { value: values[i], category: c, series: series[0].name }), Math.max(7, fs * 0.8), text));
    });
  }
  if (legendW) {
    const x = box.right - legendW + fs; const y0 = box.top + fs; const hh = Math.min(rect.h - fs * 2, fs * 10);
    const gid = `${id}g`;
    P.push(`<defs><linearGradient id="${gid}" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${low}"/><stop offset="1" stop-color="${high}"/></linearGradient></defs><rect class="chart-map-scale" x="${h.f1(x)}" y="${h.f1(y0)}" width="${h.f1(fs)}" height="${h.f1(hh)}" fill="url(#${gid})"/>`);
    P.push(tp('legend', x + fs * 1.3, y0 + fs * 0.7, h.fmtNum(hi), fs, text, 'start'), tp('legend', x + fs * 1.3, y0 + hh, h.fmtNum(lo), fs, text, 'start'));
  }
  const missing = categories.slice(0, count).filter((c, i) => at[i] < 0 && String(c).trim());
  if (missing.length) P.push(`<desc class="chart-map-missing">${h.escapeHtml(missing.join(', '))}</desc>`);
}

// ───────────────────────── styles and quick layouts

/** The keys a chart style sets (all of them are taken away first, so a style replaces the one before). */
export const STYLE_KEYS = ['style', 'colors', 'fill', 'plotFill', 'fonts', 'dataLabels', 'gapWidth', 'overlap'];
const WHITE = { all: { color: '#ffffff' } };
/** The chart styles of the gallery: what each one sets, beside the value axis's gridlines (grid: false | colour). */
export const CHART_STYLES = [
  { id: 1 },
  { id: 2, dataLabels: { value: true }, grid: false },
  { id: 3, plotFill: '#f2f2f2', grid: '#ffffff' },
  { id: 4, colors: ['#1f4e79', '#2e75b6', '#5b9bd5', '#9dc3e6', '#bdd7ee', '#deebf7'] },
  { id: 5, colors: ['#385723', '#548235', '#70ad47', '#a9d18e', '#c5e0b4', '#e2f0d9'], dataLabels: { value: true } },
  { id: 6, colors: ['#843c0c', '#c55a11', '#ed7d31', '#f4b183', '#f8cbad', '#fbe5d6'], gapWidth: 50 },
  { id: 7, fill: '#404040', fonts: WHITE, grid: '#595959', colors: ['#5b9bd5', '#ed7d31', '#a5a5a5', '#ffc000', '#4472c4', '#70ad47'] },
  { id: 8, fill: '#1f3864', fonts: WHITE, grid: '#2f4b7c', colors: ['#9dc3e6', '#ffd966', '#a9d18e', '#f4b183', '#c9c9c9', '#8faadc'], dataLabels: { value: true } },
  { id: 9, colors: ['#8dd3c7', '#fdb462', '#bebada', '#fb8072', '#80b1d3', '#b3de69'], plotFill: '#fafafa', grid: false },
  { id: 10, colors: ['#e63946', '#f4a261', '#2a9d8f', '#264653', '#e9c46a', '#8338ec'], gapWidth: 80, overlap: -10 },
  { id: 11, colors: ['#262626', '#595959', '#7f7f7f', '#a6a6a6', '#bfbfbf', '#d9d9d9'], grid: '#bfbfbf' },
  { id: 12, fill: '#f2f2f2', plotFill: '#ffffff', gapWidth: 300, grid: false, dataLabels: { value: true } },
];

/** The change that gives a chart a style (keys set to undefined go away). */
export function stylePatch(chart, id) {
  const s = CHART_STYLES.find((x) => x.id === Number(id)) ?? CHART_STYLES[0];
  const patch = Object.fromEntries(STYLE_KEYS.map((k) => [k, undefined]));
  for (const k of STYLE_KEYS) if (s[k] !== undefined) patch[k] = s[k];
  patch.style = s.id === 1 ? undefined : s.id;
  const axes = JSON.parse(JSON.stringify(chart.axes ?? {}));
  const value = { ...(axes.value ?? {}) };
  delete value.gridlines; delete value.gridColor;
  if (s.grid === false) value.gridlines = false;
  else if (s.grid) value.gridColor = s.grid;
  if (Object.keys(value).length) axes.value = value; else delete axes.value;
  patch.axes = Object.keys(axes).length ? axes : undefined;
  return patch;
}

/** The quick layouts: title, legend, data labels, axis titles, gridlines and the data table. */
export const QUICK_LAYOUTS = [
  { id: 1, title: true, legend: 'right' },
  { id: 2, title: true, legend: 'top', labels: true, hideValue: true, grid: false },
  { id: 3, title: true, legend: 'bottom' },
  { id: 4, legend: 'bottom', labels: true },
  { id: 5, title: true, legend: 'none', valueTitle: true, table: true },
  { id: 6, title: true, legend: 'right', valueTitle: true },
  { id: 7, legend: 'right', valueTitle: true, categoryTitle: true, categoryGrid: true },
  { id: 8, title: true, legend: 'none', valueTitle: true, categoryTitle: true },
  { id: 9, title: true, legend: 'right', valueTitle: true, categoryTitle: true },
  { id: 10, title: true, legend: 'right', labels: true, gap: 50 },
  { id: 11, legend: 'right' },
];

/** The change a quick layout makes; `words`: { title, axisTitle } for the titles it adds. */
export function layoutPatch(chart, id, words) {
  const l = QUICK_LAYOUTS.find((x) => x.id === Number(id)) ?? QUICK_LAYOUTS[0];
  const axes = JSON.parse(JSON.stringify(chart.axes ?? {}));
  const value = { ...(axes.value ?? {}) }; const category = { ...(axes.category ?? {}) };
  if (l.valueTitle) value.title ||= words.axisTitle; else delete value.title;
  if (l.categoryTitle) category.title ||= words.axisTitle; else delete category.title;
  if (l.hideValue) value.hidden = true; else delete value.hidden;
  if (l.grid === false) value.gridlines = false; else delete value.gridlines;
  if (l.categoryGrid) category.gridlines = true; else delete category.gridlines;
  for (const [k, o] of [['value', value], ['category', category]]) if (Object.keys(o).length) axes[k] = o; else delete axes[k];
  return {
    title: l.title ? chart.title || words.title : '',
    legend: l.legend,
    dataLabels: l.labels ? { value: true } : undefined,
    dataTable: l.table || undefined,
    gapWidth: l.gap,
    axes: Object.keys(axes).length ? axes : undefined,
    layout: l.id,
  };
}

/** The look of a chart, without its data and place: what a chart template keeps. */
export const TEMPLATE_SKIP = ['id', 'data', 'seriesRefs', 'pivot', 'computed', 'categories', 'series', 'x', 'y', 'w', 'h', 'title', 'seriesInRows', 'headers', 'anchor', 'readRefs', 'hidden', 'z'];
export function chartLook(chart) {
  const out = {};
  for (const [k, v] of Object.entries(chart ?? {})) if (!TEMPLATE_SKIP.includes(k) && v !== undefined && v !== null) out[k] = v;
  if (out.kind && !out.type) out.type = out.kind;
  delete out.kind;
  // Titles of axes are words of one chart, not of its look.
  if (out.axes) { const a = JSON.parse(JSON.stringify(out.axes)); for (const o of Object.values(a)) if (o && typeof o === 'object') delete o.title; out.axes = a; }
  return out;
}
