// package charts: 3-D charts — 3-D column / bar (clustered, stacked, 100 %, standard with series in
// depth; box, cylinder, cone, pyramid), 3-D line (ribbons), 3-D area, 3-D pie — and the projection
// used by the 3-D surface. Rotation X / Y, perspective, depth and right-angle axes come from
// chart.view3d (Format pane › 3-D Rotation); faces are lit by their normal.
import { esc, n2, text, textW, clip, fmtCode, axisScale, lit, shade } from './util.js';
import { stackValues, stackRunning } from './stats.js';
import { labelSvg } from './render.js';
import { pieSlices } from './radial.js';

const isFin = (v) => v != null && Number.isFinite(v);
const RAD = Math.PI / 180;
const LIGHT = (() => { const v = [-0.35, 0.85, -0.55]; const m = Math.hypot(...v); return v.map((x) => x / m); })();

/** Shade a face colour with a light factor (0..1.3). */
export const faceShade = (c, k) => lit(c, Math.max(0.35, Math.min(1.25, k)));

/**
 * Projection of a world box nx × 1 × nz (x = categories, y = 0..1 value, z = depth rows) into the
 * plot. Returns { P(x, y, z) → [sx, sy, depth], normal(n) → view z, walls(), axisLabels() }.
 */
export function project3d(ctx, { nx, ny = 1, nz }, sc, o = {}) {
  const v = ctx.r.view3d || {};
  const rx = (Number.isFinite(+v.rotX) ? +v.rotX : 15) * RAD;
  const ry = (Number.isFinite(+v.rotY) ? +v.rotY : 20) * RAD;
  const right = !!v.rightAngleAxes && !o.pie;
  const persp = right ? 0 : Math.max(0, Math.min(240, Number.isFinite(+v.perspective) ? +v.perspective : 30));
  const WX = Math.max(1, nx), HY = (o.hy || Math.max(1.2, WX * 0.62)) * ny, DZ = Math.max(0.3, nz) * Math.max(0.2, (+v.depthPercent || 100) / 100);
  const cx = WX / 2, cy = HY / 2, cz = DZ / 2;
  const size = Math.max(WX, HY, DZ);
  const cosY = Math.cos(ry), sinY = Math.sin(ry), cosX = Math.cos(rx), sinX = Math.sin(rx);
  const D = persp > 0 ? size * (1.1 + 60 / persp) : Infinity;
  const raw = (x, y, z) => {
    const X = x - cx, Y = y * HY / ny - cy, Z = z * (DZ / Math.max(0.3, nz)) - cz;
    let X1, Z1;
    if (right) { X1 = X + Z * Math.sin(ry) * 0.9; Z1 = Z; }
    else { X1 = X * cosY + Z * sinY; Z1 = -X * sinY + Z * cosY; }
    const Y2 = right ? Y + Z * Math.sin(rx) * 0.9 : Y * cosX + Z1 * sinX;
    const Z2 = right ? Z : -Y * sinX + Z1 * cosX;
    const s = Number.isFinite(D) ? D / (D + Z2) : 1;
    return [X1 * s, -Y2 * s, Z2];
  };
  // fit the box (and room for labels) into the plot
  const ls = ctx.fs * 0.85;
  const p0 = ctx.plot;
  const labL = o.noAxes ? 0 : Math.max(...(sc ? sc.ticks : [0]).map((t) => textW(fmtCode(t, ctx.r.axes.y.numFmt), ls))) + ctx.fs;
  const labB = o.noAxes ? 0 : ls * 2;
  const labR = o.noAxes || nz <= 1 ? ctx.fs * 0.5 : Math.min(p0.w * 0.25, Math.max(...ctx.series.map((s) => textW(s.name, ls)), 0) + ctx.fs);
  const plot = { x: p0.x + labL, y: p0.y + ctx.fs * 0.5, w: Math.max(1, p0.w - labL - labR), h: Math.max(1, p0.h - labB - ctx.fs * 0.5) };
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const x of [0, WX]) for (const y of [0, ny]) for (const z of [0, nz]) { const [a, b] = raw(x, y, z); bx0 = Math.min(bx0, a); bx1 = Math.max(bx1, a); by0 = Math.min(by0, b); by1 = Math.max(by1, b); }
  const k = Math.min(plot.w / Math.max(1e-6, bx1 - bx0), plot.h / Math.max(1e-6, by1 - by0));
  const ox = plot.x + (plot.w - (bx1 - bx0) * k) / 2 - bx0 * k, oy = plot.y + (plot.h - (by1 - by0) * k) / 2 - by0 * k;
  const P = (x, y, z) => { const [a, b, d] = raw(x, y, z); return [ox + a * k, oy + b * k, d]; };
  /** View-space z of a world normal (< 0 faces the viewer). */
  const viewZ = (n) => {
    const [X, Y, Z] = n;
    if (right) return Z - 0.0001 * X - 0.0001 * Y;
    const Z1 = -X * sinY + Z * cosY;
    return -Y * sinX + Z1 * cosX;
  };
  const lightOf = (n) => {
    const m = Math.hypot(...n) || 1;
    return 0.62 + 0.5 * Math.max(0, (n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]) / m);
  };
  const wallCol = ctx.dark ? '#3a3a3a' : '#f2f2f2', wallLine = ctx.dark ? '#ffffff30' : ctx.gc;
  const poly = (pts, fill, extra = '') => `<polygon points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}" fill="${esc(fill)}"${extra}/>`;
  /** Floor, back wall and side wall with value gridlines (behind the data). */
  const walls = () => {
    if (o.noAxes) return '';
    const g = [];
    const back = viewZ([0, 0, -1]) < 0 ? nz : 0;    // the wall facing the viewer from behind
    const side = viewZ([1, 0, 0]) < 0 ? 0 : WX;
    const floor = viewZ([0, 1, 0]) < 0 ? 0 : ny;
    g.push(poly([P(0, floor, 0), P(WX, floor, 0), P(WX, floor, nz), P(0, floor, nz)].map((p) => p.slice(0, 2)), wallCol, ` stroke="${wallLine}" stroke-width="0.6"`));
    g.push(poly([P(0, 0, back), P(WX, 0, back), P(WX, ny, back), P(0, ny, back)].map((p) => p.slice(0, 2)), wallCol, ` stroke="${wallLine}" stroke-width="0.6"`));
    g.push(poly([P(side, 0, 0), P(side, 0, nz), P(side, ny, nz), P(side, ny, 0)].map((p) => p.slice(0, 2)), shade(wallCol, -0.03), ` stroke="${wallLine}" stroke-width="0.6"`));
    if (sc && ctx.r.axes.y.majorGrid !== false && ctx.r.gridlines !== false) for (const t of sc.ticks) {
      const y = sc.pos(t) * ny;
      const a = P(0, y, back), b = P(WX, y, back), c = P(side, y, 0), d = P(side, y, nz);
      g.push(`<path d="M${n2(a[0])} ${n2(a[1])}L${n2(b[0])} ${n2(b[1])}M${n2(c[0])} ${n2(c[1])}L${n2(d[0])} ${n2(d[1])}" stroke="${wallLine}" stroke-width="0.8" fill="none"/>`);
    }
    return `<g data-part="walls">${g.join('')}</g>`;
  };
  /** Value labels on the left edge, category labels on the front edge, series labels on the depth edge. */
  const axisLabels = (cats, names, fmt, { horizontal } = {}) => {
    if (o.noAxes) return '';
    const g = [];
    const side = viewZ([1, 0, 0]) < 0 ? 0 : WX;
    const back = viewZ([0, 0, -1]) < 0 ? nz : 0;
    const front = back === nz ? 0 : nz;
    if (sc && ctx.r.axes.y.show !== false) for (const t of sc.ticks) {
      const [x, y] = horizontal ? P(sc.pos(t) * WX, 0, front) : P(side === 0 ? 0 : WX, sc.pos(t) * ny, front);
      if (horizontal) g.push(text(x, y + ls * 1.2, fmt(t), { size: ls, color: ctx.tc, anchor: 'middle' }));
      else g.push(text(x + (side === 0 ? -6 : 6), y, fmt(t), { size: ls, color: ctx.tc, anchor: side === 0 ? 'end' : 'start', baseline: 'central' }));
    }
    if (ctx.r.axes.x.show !== false) cats.forEach((c, i) => {
      if (horizontal) { const [x, y] = P(0, (i + 0.5) / cats.length * ny, front); g.push(text(x - 6, y, clip(c, ctx.plot.w * 0.25, ls), { size: ls, color: ctx.tc, anchor: 'end', baseline: 'central' })); return; }
      const [x, y] = P(i + 0.5, 0, front);
      g.push(text(x, y + ls * 1.3, clip(c, (plot.w / Math.max(1, cats.length)) * 1.2, ls), { size: ls, color: ctx.tc, anchor: 'middle' }));
    });
    if (names && nz > 1) names.forEach((nm, j) => {
      const [x, y] = P(side === 0 ? WX : 0, 0, j + 0.5);
      g.push(text(x + (side === 0 ? 6 : -6), y + ls * 0.4, clip(nm, labR, ls), { size: ls, color: ctx.tc, anchor: side === 0 ? 'start' : 'end' }));
    });
    return `<g data-part="axis-y">${g.join('')}</g>`;
  };
  return { P, viewZ, lightOf, walls, axisLabels, poly, WX, ny, nz };
}

/** Faces of a prism / frustum standing on (x0..x1, z0..z1) from y0 to y1 (shape: box|cylinder|cone|pyramid). */
function solidFaces(pr, shape, x0, x1, y0, y1, z0, z1, horiz) {
  const N = shape === 'cylinder' || shape === 'cone' ? 18 : 4;
  const cxm = (x0 + x1) / 2, czm = (z0 + z1) / 2, rxx = (x1 - x0) / 2, rzz = (z1 - z0) / 2;
  const topScale = shape === 'cone' || shape === 'pyramid' ? 0 : 1;
  const ring = (y, s) => {
    const out = [];
    for (let i = 0; i < N; i++) {
      const a = N === 4 ? Math.PI / 4 + (i * Math.PI) / 2 : (i * 2 * Math.PI) / N;
      const kx = N === 4 ? Math.sign(Math.cos(a)) : Math.cos(a), kz = N === 4 ? Math.sign(Math.sin(a)) : Math.sin(a);
      out.push([cxm + kx * rxx * s, y, czm + kz * rzz * s]);
    }
    return out;
  };
  const bot = ring(y0, 1), top = ring(y1, topScale);
  const map = horiz ? (p) => [p[1], p[0], p[2]] : (p) => p;   // bar charts: values along x
  const faces = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const quad = [bot[i], bot[j], top[j], top[i]];
    const ex = (bot[i][0] + bot[j][0]) / 2 - cxm, ez = (bot[i][2] + bot[j][2]) / 2 - czm;
    faces.push({ pts: quad.map(map), n: map([ex, (rxx + rzz) / 2 * (1 - topScale) * 0.6, ez]) });
  }
  if (topScale) faces.push({ pts: top.map(map), n: map([0, 1, 0]) });
  faces.push({ pts: bot.map(map), n: map([0, -1, 0]) });
  return faces;
}

function drawSolid(pr, ctx, faces, color, attrs, extraPaint) {
  const out = [];
  const vis = faces.map((f) => ({ ...f, vz: pr.viewZ(f.n), sp: f.pts.map((p) => pr.P(...p)) })).filter((f) => f.vz < 1e-9);
  vis.sort((a, b) => b.sp.reduce((s, p) => s + p[2], 0) / b.sp.length - a.sp.reduce((s, p) => s + p[2], 0) / a.sp.length);
  for (const f of vis) out.push(pr.poly(f.sp, faceShade(color, pr.lightOf(f.n)), ` stroke="${esc(shade(color, -0.25))}" stroke-width="0.4" stroke-linejoin="round"${extraPaint || ''}`));
  return `<g ${attrs}>${out.join('')}</g>`;
}

export function draw3d(ctx) {
  const k = ctx.r.kind;
  if (k === 'pie') return draw3dPie(ctx);
  return draw3dCartesian(ctx);
}

function draw3dCartesian(ctx) {
  const { r, series, cats, parts } = ctx;
  const k = r.kind;
  const horiz = k === 'bar';
  const nC = Math.max(1, cats.length);
  const grouping = r.grouping;
  const standard = grouping === 'standard' && k !== 'bar';
  const nz = standard ? Math.max(1, series.length) : 1;
  const vals = series.map((s) => s.values);
  let lo = 0, hi = 0, stacked = null;
  if ((k === 'column' || k === 'bar') && (grouping === 'stacked' || grouping === 'percent')) { stacked = stackValues(vals, grouping); lo = stacked.min; hi = stacked.max; }
  else if ((k === 'area' || k === 'line') && (grouping === 'stacked' || grouping === 'percent')) { stacked = stackRunning(vals, grouping); lo = Math.min(0, stacked.min); hi = stacked.max; }
  else for (const v of vals.flat()) if (isFin(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const sc = axisScale(lo, hi, r.axes.y, 6);
  if (grouping === 'percent') sc.ticks = sc.ticks.filter((t) => t <= 100 + 1e-9);
  const pr = project3d(ctx, { nx: horiz ? Math.max(2, nC * 1.4) : nC, ny: horiz ? nC : 1, nz }, sc, { hy: horiz ? 1 : undefined });
  // horizontal bars: x = value, y = category
  const g = [pr.walls()];
  const solids = [];
  const pos = (v) => Math.max(0, Math.min(1, sc.pos(v)));
  const zeroP = pos(Math.min(Math.max(0, sc.min), sc.max));
  const shape = r.shape3d || 'box';
  const gapF = Math.max(0, r.gapWidth) / 100;
  const lab = [];
  if (k === 'column' || k === 'bar') {
    const nS = Math.max(1, series.length);
    const perCat = standard || stacked ? 1 : nS;
    const bw = 1 / (perCat + gapF);
    series.forEach((s, si) => {
      s.values.forEach((v, ci) => {
        if (!isFin(v)) return;
        let a = zeroP, b = pos(v);
        if (stacked) { const seg = stacked.rows[si][ci]; if (!seg) return; a = pos(seg.a); b = pos(seg.b); }
        const slot = standard || stacked ? 0 : si;
        const c0 = ci + (1 - bw * perCat) / 2 + slot * bw, c1 = c0 + bw;
        const z0 = standard ? si + 0.2 : 0.2, z1 = standard ? si + 0.8 : 0.8;
        const color = ctx.pointColor(s, ci);
        let faces;
        if (horiz) faces = solidFaces(pr, shape, c0 * pr.ny / nC, c1 * pr.ny / nC, Math.min(a, b) * pr.WX, Math.max(a, b) * pr.WX, z0, z1, true);
        else faces = solidFaces(pr, shape, c0, c1, Math.min(a, b), Math.max(a, b), z0, z1, false);
        const cen = horiz ? pr.P((a + b) / 2 * pr.WX, (c0 + c1) / 2 * pr.ny / nC, (z0 + z1) / 2) : pr.P((c0 + c1) / 2, (a + b) / 2, (z0 + z1) / 2);
        solids.push({ depth: cen[2], svg: drawSolid(pr, ctx, faces, color, `data-s="${s.vi}" data-c="${ci}"`) });
        const L = ctx.labelText(s, ci, v);
        if (L) { const tp = horiz ? pr.P(Math.max(a, b) * pr.WX, (c0 + c1) / 2 * pr.ny / nC, z0) : pr.P((c0 + c1) / 2, Math.max(a, b), z0); lab.push(labelSvg(ctx, tp[0] + (horiz ? 4 : 0), tp[1] - (horiz ? 0 : ctx.fs * 0.6), L, { anchor: horiz ? 'start' : 'middle' })); }
      });
    });
  } else if (k === 'area' || k === 'line') {
    series.forEach((s, si) => {
      const z0 = standard ? si + (k === 'line' ? 0.3 : 0.1) : 0.1, z1 = standard ? si + (k === 'line' ? 0.7 : 0.9) : 0.9;
      const color = s.color;
      const top = [], bot = [];
      s.values.forEach((v, ci) => {
        let a = zeroP, b = pos(isFin(v) ? v : 0);
        if (stacked) { const seg = stacked.rows[si][ci]; a = pos(seg.a); b = pos(seg.b); }
        top.push([ci + 0.5, b]); bot.push([ci + 0.5, a]);
      });
      if (top.length < 1) return;
      const faces = [];
      if (k === 'area') {
        const prof = top.concat(bot.slice().reverse());
        faces.push({ pts: prof.map(([x, y]) => [x, y, z0]), n: [0, 0, -1] }, { pts: prof.map(([x, y]) => [x, y, z1]).reverse(), n: [0, 0, 1] });
        for (let i = 0; i + 1 < top.length; i++) {
          const [xa, ya] = top[i], [xb, yb] = top[i + 1];
          faces.push({ pts: [[xa, ya, z0], [xb, yb, z0], [xb, yb, z1], [xa, ya, z1]], n: [-(yb - ya), (xb - xa), 0] });
        }
        const L0 = top[0], L1 = bot[0], R0 = top[top.length - 1], R1 = bot[bot.length - 1];
        faces.push({ pts: [[L1[0], L1[1], z0], [L0[0], L0[1], z0], [L0[0], L0[1], z1], [L1[0], L1[1], z1]], n: [-1, 0, 0] });
        faces.push({ pts: [[R0[0], R0[1], z0], [R1[0], R1[1], z0], [R1[0], R1[1], z1], [R0[0], R0[1], z1]], n: [1, 0, 0] });
      } else {
        for (let i = 0; i + 1 < top.length; i++) {
          const [xa, ya] = top[i], [xb, yb] = top[i + 1];
          const th = 0.025;
          faces.push({ pts: [[xa, ya, z0], [xb, yb, z0], [xb, yb, z1], [xa, ya, z1]], n: [-(yb - ya), (xb - xa), 0] });
          faces.push({ pts: [[xa, ya - th, z0], [xb, yb - th, z0], [xb, yb, z0], [xa, ya, z0]], n: [0, 0, -1] });
        }
      }
      const cen = pr.P(top.length / 2, 0.5, (z0 + z1) / 2);
      solids.push({ depth: cen[2] + (standard ? 0 : -si * 1e-3), svg: drawSolid(pr, ctx, faces, color, `data-s="${s.vi}"`) });
      // markers for builds by category
      top.forEach(([x, y], ci) => { const p = pr.P(x, y, z0); solids.push({ depth: -1e9, svg: `<circle data-s="${s.vi}" data-c="${ci}" cx="${n2(p[0])}" cy="${n2(p[1])}" r="0.6" fill-opacity="0"/>` }); const L = ctx.labelText(s, ci, s.values[ci]); if (L) lab.push(labelSvg(ctx, p[0], p[1] - ctx.fs * 0.6, L)); });
    });
  }
  solids.sort((a, b) => b.depth - a.depth);
  g.push(...solids.map((x) => x.svg));
  g.push(pr.axisLabels(cats, standard ? series.map((s) => s.name) : null, (t) => fmtCode(t, grouping === 'percent' && (!r.axes.y.numFmt || r.axes.y.numFmt === 'General') ? '0"%"' : r.axes.y.numFmt), { horizontal: horiz }));
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...lab);
}

function draw3dPie(ctx) {
  const { r, series, plot, parts } = ctx;
  const s = series[0];
  if (!s) return;
  const v = r.view3d || {};
  const elev = Math.max(10, Math.min(90, Number.isFinite(+v.rotX) ? +v.rotX : 30)) * RAD;
  const start = (Number.isFinite(+v.rotY) ? +v.rotY : 0) + r.firstSliceAngle;
  const { slices, total } = pieSlices(ctx, s, start);
  if (!(total > 0)) return;
  const maxEx = Math.max(0, ...slices.map((x) => x.ex));
  const thickF = 0.12 * Math.max(0.2, (+v.depthPercent || 100) / 100) * Math.cos(elev) + 0.02;
  const Rx = Math.max(4, Math.min(plot.w / 2, (plot.h / (Math.sin(elev) + thickF * 2)) ) * 0.92 / (1 + maxEx));
  const Ry = Rx * Math.sin(elev), H = Rx * thickF * 2;
  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2 - H / 2;
  const P = (a, rr, dx, dy, down) => [cx + dx + rr * Rx * Math.cos(a), cy + dy + rr * Ry * Math.sin(a) + (down ? H : 0)];
  const items = [];
  const lab = [];
  for (const sl of slices) {
    if (sl.frac <= 0) continue;
    const color = ctx.pointColor(s, sl.k);
    const dx = Math.cos(sl.mid) * sl.ex * Rx, dy = Math.sin(sl.mid) * sl.ex * Ry;
    const g = [];
    // radial cut faces
    for (const a of [sl.a0, sl.a1]) {
      const p1 = P(a, 1, dx, dy), p2 = P(a, 1, dx, dy, true), c1 = [cx + dx, cy + dy], c2 = [cx + dx, cy + dy + H];
      g.push({ d: Math.sin(a) * 0.5, svg: `<polygon points="${[c1, p1, p2, c2].map((p) => p.map(n2).join(',')).join(' ')}" fill="${esc(faceShade(color, 0.72))}" stroke="${esc(shade(color, -0.3))}" stroke-width="0.4"/>` });
    }
    // outer wall: the front part (sin > 0)
    const steps = Math.max(4, Math.ceil(((sl.a1 - sl.a0) / (2 * Math.PI)) * 64));
    const wall = [];
    for (let i = 0; i <= steps; i++) { const a = sl.a0 + ((sl.a1 - sl.a0) * i) / steps; wall.push({ a, front: Math.sin(a) > -0.02 }); }
    const runs = [];
    let cur = [];
    for (const w of wall) { if (w.front) cur.push(w.a); else if (cur.length) { runs.push(cur); cur = []; } }
    if (cur.length) runs.push(cur);
    for (const run of runs) {
      if (run.length < 2) continue;
      const top = run.map((a) => P(a, 1, dx, dy)), bottom = run.map((a) => P(a, 1, dx, dy, true)).reverse();
      g.push({ d: 1, svg: `<polygon points="${top.concat(bottom).map((p) => p.map(n2).join(',')).join(' ')}" fill="${esc(faceShade(color, 0.78))}" stroke="${esc(shade(color, -0.3))}" stroke-width="0.4"/>` });
    }
    // top face
    const topPts = [[cx + dx, cy + dy]];
    for (let i = 0; i <= steps; i++) topPts.push(P(sl.a0 + ((sl.a1 - sl.a0) * i) / steps, 1, dx, dy));
    g.sort((a, b) => a.d - b.d);
    const topSvg = `<polygon points="${topPts.map((p) => p.map(n2).join(',')).join(' ')}"${ctx.paint(color, s, { k: sl.k, shape: 'slice' })} stroke="${esc(shade(color, -0.2))}" stroke-width="0.5" stroke-linejoin="round"/>`;
    items.push({ depth: Math.sin(sl.mid), svg: `<g data-s="0" data-c="${sl.k}">${g.map((x) => x.svg).join('')}${topSvg}</g>` });
    const L = ctx.labelText(s, sl.k, sl.v, { percent: sl.frac });
    if (L) { const pos = ctx.labelsFor(s, sl.k)?.position; const out = pos === 'outEnd' || (pos !== 'ctr' && pos !== 'inEnd' && sl.frac < 0.06); const [lx, ly] = P(sl.mid, out ? 1.18 : 0.62, dx, dy); lab.push(labelSvg(ctx, lx, ly, L, { color: out ? ctx.tc : '#ffffff', anchor: out ? (Math.cos(sl.mid) >= 0 ? 'start' : 'end') : 'middle' })); }
  }
  items.sort((a, b) => a.depth - b.depth);
  parts.push(`<g data-part="plotArea">${items.map((x) => x.svg).join('')}</g>`, ...lab);
}
