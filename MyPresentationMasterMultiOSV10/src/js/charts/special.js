// package charts: funnel, treemap, surface (3-D surface / wireframe / contour / wireframe contour)
// and the region map (choropleth over simplified world countries or Korean provinces).
import { esc, n2, text, rect, line, textW, clip, fmtCode, axisScale, shade, mix } from './util.js';
import { labelSvg, insideColor } from './render.js';
import { hierarchy } from './radial.js';
import { project3d, faceShade } from './chart3d.js';
import { WORLD, KOREA } from './geodata.js';

const isFin = (v) => v != null && Number.isFinite(v);

// ── funnel ─────────────────────────────────────────────────────────────────────────────────

export function drawFunnel(ctx) {
  const { r, series, cats, plot, fs, tc, parts } = ctx;
  const s = series[0];
  if (!s) return;
  const n = Math.max(1, cats.length);
  const ls = fs * 0.85;
  const labW = r.axes.x.show === false ? 0 : Math.min(plot.w * 0.3, Math.max(0, ...cats.map((c) => textW(c, ls))) + fs * 0.8);
  const x0 = plot.x + labW, w = plot.w - labW;
  const band = plot.h / n, bh = band / (1 + r.gapWidth / 100);
  const max = Math.max(0, ...s.values.filter(isFin).map(Math.abs));
  const g = [], labels = [];
  s.values.forEach((v, k) => {
    const cy = plot.y + band * (k + 0.5);
    if (labW) g.push(text(x0 - fs * 0.4, cy, clip(cats[k], labW - fs * 0.6, ls), { size: ls, color: tc, anchor: 'end', baseline: 'central' }));
    if (!isFin(v) || !(max > 0)) return;
    const bw = (Math.abs(v) / max) * w;
    const color = ctx.pointColor(s, k);
    g.push(`<rect data-s="0" data-c="${k}" x="${n2(x0 + (w - bw) / 2)}" y="${n2(cy - bh / 2)}" width="${n2(bw)}" height="${n2(bh)}"${ctx.paint(color, s, { k, shape: 'barH' })}/>`);
    const L = ctx.labelText(s, k, v);
    if (L) labels.push(labelSvg(ctx, x0 + w / 2, cy, L, { color: bw > textW(L, ls) + 4 ? insideColor(color) : tc }));
  });
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...labels);
}

// ── treemap ────────────────────────────────────────────────────────────────────────────────

/** Squarified treemap layout: items [{ value }] into rect → [{ ...item, x, y, w, h }]. */
export function squarify(items, x, y, w, h) {
  const total = items.reduce((a, b) => a + b.value, 0);
  const out = [];
  if (!(total > 0) || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  const rest = items.filter((i) => i.value > 0).map((i) => ({ ...i, area: i.value * scale })).sort((a, b) => b.area - a.area);
  let rx = x, ry = y, rw = w, rh = h;
  const worst = (row, side) => { const s = row.reduce((a, b) => a + b.area, 0); const mx = Math.max(...row.map((r) => r.area)), mn = Math.min(...row.map((r) => r.area)); return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn)); };
  while (rest.length) {
    const side = Math.min(rw, rh);
    const row = [rest.shift()];
    while (rest.length && worst([...row, rest[0]], side) <= worst(row, side)) row.push(rest.shift());
    const s = row.reduce((a, b) => a + b.area, 0);
    if (rw >= rh) {   // column on the left
      const cw = s / rh;
      let yy = ry;
      for (const it of row) { const hh = it.area / cw; out.push({ ...it, x: rx, y: yy, w: cw, h: hh }); yy += hh; }
      rx += cw; rw -= cw;
    } else {
      const ch = s / rw;
      let xx = rx;
      for (const it of row) { const ww = it.area / ch; out.push({ ...it, x: xx, y: ry, w: ww, h: ch }); xx += ww; }
      ry += ch; rh -= ch;
    }
  }
  return out;
}

export function drawTreemap(ctx) {
  const { plot, parts, pal, fs, series } = ctx;
  const root = hierarchy(ctx);
  const s = series[0];
  if (!(root.value > 0)) return;
  const g = [], labels = [];
  const stroke = ctx.dark ? '#262626' : '#ffffff';
  const ls = fs * 0.8;
  const tops = squarify(root.children.map((c, i) => ({ node: c, value: c.value, i })), plot.x, plot.y, plot.w, plot.h);
  const leafCell = (node, x, y, w, h, color) => {
    const col = node.leaf && s?.points[node.k]?.color ? s.points[node.k].color : color;
    g.push(`<rect data-s="0" data-c="${node.leaf ? node.k : 'g'}" x="${n2(x)}" y="${n2(y)}" width="${n2(Math.max(0, w))}" height="${n2(Math.max(0, h))}"${node.leaf && s ? ctx.paint(col, s, { k: node.k }) : ` fill="${esc(col)}"`} stroke="${stroke}" stroke-width="1"/>`);
    const L = node.leaf ? ctx.labelText(s, node.k, node.value, { category: node.name }) : '';
    if (L && w > ls * 2 && h > ls * 1.4) {
      const lines = L.split(', ');
      lines.forEach((t, i) => { if (ls * 1.2 * (i + 1) < h - 2) labels.push(text(x + 4, y + ls * 1.15 * (i + 1), clip(t, w - 6, ls), { size: ls, color: insideColor(col) })); });
    }
  };
  const lay = (node, x, y, w, h, color, depth) => {
    if (!node.children.length) { leafCell(node, x, y, w, h, color); return; }
    const banner = depth >= 1 && ctx.r.treemapLabels !== 'overlap' && h > ls * 3.2 ? ls * 1.5 : 0;
    if (depth >= 1) {
      // parent label (banner)
      if (banner) { g.push(rect(x, y, w, banner, shade(color, -0.15), ` stroke="${stroke}" stroke-width="1"`)); labels.push(text(x + 4, y + banner * 0.72, clip(node.name, w - 6, ls), { size: ls, color: insideColor(color), weight: 'bold' })); }
    }
    const kids = squarify(node.children.map((c) => ({ node: c, value: c.value })), x, y + banner, w, h - banner);
    kids.forEach((kd, i) => lay(kd.node, kd.x, kd.y, kd.w, kd.h, depth >= 1 ? shade(color, (i % 3) * 0.08) : color, depth + 1));
  };
  for (const t of tops) lay(t.node, t.x, t.y, t.w, t.h, pal[t.i % pal.length], t.node.children.length ? 1 : 1);
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...labels);
}

// ── surface ────────────────────────────────────────────────────────────────────────────────

function surfaceBands(ctx, zs) {
  const { r, pal } = ctx;
  const lo = Math.min(...zs), hi = Math.max(...zs);
  const sc = axisScale(isFinite(lo) ? lo : 0, isFinite(hi) ? hi : 1, r.axes.y, 7);
  const bands = [];
  for (let i = 0; i + 1 < sc.ticks.length; i++) bands.push({ a: sc.ticks[i], b: sc.ticks[i + 1], color: pal[i % pal.length] });
  if (!bands.length) bands.push({ a: sc.min, b: sc.max, color: pal[0] });
  const bandOf = (z) => { for (const b of bands) if (z <= b.b + 1e-12) return b; return bands[bands.length - 1]; };
  return { sc, bands, bandOf };
}

export function drawSurface(ctx) {
  const { r, series, cats, parts, fs, tc } = ctx;
  const nx = cats.length, ny = series.length;
  const Z = series.map((s) => s.values.map((v) => (isFin(v) ? v : 0)));
  const zs = Z.flat();
  if (nx < 2 || ny < 2 || !zs.length) { parts.push(text(ctx.plot.x + ctx.plot.w / 2, ctx.plot.y + ctx.plot.h / 2, '—', { size: fs, color: tc, anchor: 'middle' })); return; }
  const { sc, bands, bandOf } = surfaceBands(ctx, zs);
  // legend: value bands
  if (r.legend !== 'none' && ctx.legendBox) {
    const lb = ctx.legendBox, ls = fs * 0.8, rowH = ls * 1.5;
    const g = [];
    bands.forEach((b, i) => {
      const lab = `${fmtCode(b.a, r.axes.y.numFmt)}-${fmtCode(b.b, r.axes.y.numFmt)}`;
      if (lb.vertical) { const y = lb.y + i * rowH; if (y + rowH > lb.y + lb.h) return; g.push(rect(lb.x, y + rowH * 0.2, ls * 0.8, ls * 0.8, b.color), text(lb.x + ls * 1.2, y + rowH / 2, clip(lab, lb.w - ls * 1.3, ls), { size: ls, color: tc, baseline: 'central' })); }
      else { const cw = lb.w / bands.length; const x = lb.x + i * cw; g.push(rect(x + 2, lb.y + 2, ls * 0.8, ls * 0.8, b.color), text(x + ls * 1.2 + 2, lb.y + 2 + ls * 0.4, clip(lab, cw - ls * 1.4, ls), { size: ls, color: tc, baseline: 'central' })); }
    });
    parts.push(`<g data-part="legend">${g.join('')}</g>`);
  }
  const interp = (fx, fy) => {   // bilinear over the grid (fx 0..nx-1, fy 0..ny-1)
    const i = Math.min(nx - 2, Math.max(0, Math.floor(fx))), j = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
    const tx = fx - i, ty = fy - j;
    return Z[j][i] * (1 - tx) * (1 - ty) + Z[j][i + 1] * tx * (1 - ty) + Z[j + 1][i] * (1 - tx) * ty + Z[j + 1][i + 1] * tx * ty;
  };
  const style = r.surfaceStyle;
  const wire = style === 'wireframe' || style === 'contourWireframe';
  if (style === 'contour' || style === 'contourWireframe') {
    // top view
    const ls = fs * 0.85;
    const p = ctx.plot;
    const labW = Math.max(0, ...series.map((s) => textW(s.name, ls))) + fs * 0.6;
    const plot = { x: p.x + labW, y: p.y + fs * 0.3, w: Math.max(1, p.w - labW - fs * 0.5), h: Math.max(1, p.h - ls * 1.8) };
    const X = (fx) => plot.x + (fx / (nx - 1)) * plot.w, Y = (fy) => plot.y + plot.h - (fy / (ny - 1)) * plot.h;
    const sub = Math.max(2, Math.min(10, Math.floor(Math.min(plot.w / nx, plot.h / ny) / 6)));
    const g = [];
    if (!wire) {
      for (let j = 0; j < (ny - 1) * sub; j++) for (let i = 0; i < (nx - 1) * sub; i++) {
        const z = interp((i + 0.5) / sub, (j + 0.5) / sub);
        const x0 = X(i / sub), x1 = X((i + 1) / sub), y0 = Y((j + 1) / sub), y1 = Y(j / sub);
        g.push(`<rect x="${n2(x0)}" y="${n2(y0)}" width="${n2(x1 - x0 + 0.4)}" height="${n2(y1 - y0 + 0.4)}" fill="${esc(bandOf(z).color)}"/>`);
      }
    }
    // iso lines (marching squares) at the band edges
    const iso = [];
    for (const b of bands.slice(0, -1)) {
      const lvl = b.b;
      const N = sub * 2;
      for (let j = 0; j < (ny - 1) * N; j++) for (let i = 0; i < (nx - 1) * N; i++) {
        const fx0 = i / N, fx1 = (i + 1) / N, fy0 = j / N, fy1 = (j + 1) / N;
        const c = [interp(fx0, fy0), interp(fx1, fy0), interp(fx1, fy1), interp(fx0, fy1)];
        const pts = [];
        const edge = (a, bb, pa, pb) => { if ((c[a] - lvl) * (c[bb] - lvl) < 0) { const t = (lvl - c[a]) / (c[bb] - c[a]); pts.push([pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t]); } };
        const P0 = [fx0, fy0], P1 = [fx1, fy0], P2 = [fx1, fy1], P3 = [fx0, fy1];
        edge(0, 1, P0, P1); edge(1, 2, P1, P2); edge(2, 3, P2, P3); edge(3, 0, P3, P0);
        for (let q = 0; q + 1 < pts.length; q += 2) iso.push(`M${n2(X(pts[q][0]))} ${n2(Y(pts[q][1]))}L${n2(X(pts[q + 1][0]))} ${n2(Y(pts[q + 1][1]))}`);
      }
      if (wire) g.push(`<path d="${iso.splice(0).join('')}" stroke="${esc(b.color)}" stroke-width="1.4" fill="none"/>`);
    }
    if (!wire && iso.length) g.push(`<path d="${iso.join('')}" stroke="${ctx.dark ? '#00000055' : '#ffffff88'}" stroke-width="0.6" fill="none"/>`);
    g.push(`<rect x="${n2(plot.x)}" y="${n2(plot.y)}" width="${n2(plot.w)}" height="${n2(plot.h)}" fill="none" stroke="${esc(ctx.gc)}"/>`);
    // data-s / data-c marks for builds
    series.forEach((s, j) => cats.forEach((_, i) => g.push(`<circle data-s="${s.vi}" data-c="${i}" cx="${n2(X(i))}" cy="${n2(Y(j))}" r="0.6" fill-opacity="0"/>`)));
    cats.forEach((c, i) => g.push(text(X(i), plot.y + plot.h + ls * 1.3, clip(c, plot.w / nx, ls), { size: ls, color: tc, anchor: 'middle' })));
    series.forEach((s, j) => g.push(text(plot.x - fs * 0.4, Y(j), s.name, { size: ls, color: tc, anchor: 'end', baseline: 'central' })));
    parts.push(`<g data-part="plotArea">${g.join('')}</g>`);
    return;
  }
  // 3-D surface: projected mesh
  const pr = project3d(ctx, { nx: nx - 1, ny: 1, nz: ny - 1 }, sc);
  const sub = Math.max(1, Math.min(4, Math.floor(24 / Math.max(nx, ny))));
  const quads = [];
  for (let j = 0; j < (ny - 1) * sub; j++) for (let i = 0; i < (nx - 1) * sub; i++) {
    const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => { const z = interp(a / sub, b / sub); return { x: a / sub, z: b / sub, y: z }; });
    const pts = c.map((q) => pr.P(q.x, sc.pos(q.y), q.z));
    const avg = c.reduce((a, q) => a + q.y, 0) / 4;
    const depth = pts.reduce((a, p) => a + p[2], 0) / 4;
    quads.push({ pts, depth, color: bandOf(avg).color, nrm: [c[0], c[1], c[3]] });
  }
  quads.sort((a, b) => b.depth - a.depth);
  const g = [pr.walls()];
  for (const q of quads) {
    const pts = q.pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ');
    if (wire) g.push(`<polygon points="${pts}" fill="none" stroke="${esc(q.color)}" stroke-width="1"/>`);
    else g.push(`<polygon points="${pts}" fill="${esc(faceShade(q.color, 0.85))}" stroke="${esc(shade(q.color, -0.15))}" stroke-width="0.4" stroke-linejoin="round"/>`);
  }
  series.forEach((s, j) => cats.forEach((_, i) => { const [x, y] = pr.P(i, sc.pos(Z[j][i]), j); g.push(`<circle data-s="${s.vi}" data-c="${i}" cx="${n2(x)}" cy="${n2(y)}" r="0.6" fill-opacity="0"/>`); }));
  g.push(pr.axisLabels(cats, series.map((s) => s.name), (t) => fmtCode(t, r.axes.y.numFmt)));
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`);
}

// ── map ────────────────────────────────────────────────────────────────────────────────────

function decodeRing(s, k) {
  const pts = [];
  let i = 0, x = 0, y = 0;
  const next = () => { let r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20 && i < s.length); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { x += next(); y += next(); pts.push([x / k, y / k]); }
  return pts;
}
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKC').replace(/[\s.,'’()\-_]/g, '');
const ALIASES = {
  korea: 'KR', southkorea: 'KR', republicofkorea: 'KR', 한국: 'KR', 남한: 'KR', northkorea: 'KP', 북한: 'KP', 조선: 'KP',
  usa: 'US', us: 'US', unitedstates: 'US', america: 'US', 미국: 'US', uk: 'GB', britain: 'GB', greatbritain: 'GB', england: 'GB', 영국: 'GB',
  russia: 'RU', 러시아: 'RU', china: 'CN', 중국: 'CN', japan: 'JP', 일본: 'JP', taiwan: 'TW', 대만: 'TW', vietnam: 'VN', 베트남: 'VN', iran: 'IR', syria: 'SY',
  czechia: 'CZ', czechrepublic: 'CZ', laos: 'LA', bolivia: 'BO', venezuela: 'VE', tanzania: 'TZ', drc: 'CD', congodr: 'CD', uae: 'AE', 독일: 'DE', 프랑스: 'FR', 캐나다: 'CA', 호주: 'AU', 인도: 'IN', 브라질: 'BR',
};
let _idx = null;
function geoIndex() {
  if (_idx) return _idx;
  const world = new Map(), korea = new Map(), wl = [], kl = [];
  WORLD.forEach(([a2, a3, numc, en, ko, rings], i) => {
    const item = { id: a2 || numc, en, ko, rings, k: 10, i };
    wl.push(item);
    for (const key of [a2, a3, numc, en, ko]) if (key) world.set(norm(key), item);
  });
  for (const [al, a2] of Object.entries(ALIASES)) { const it = wl.find((x) => x.id === a2); if (it) world.set(norm(al), it); }
  KOREA.forEach(([code, ko, en, short, rings], i) => {
    const item = { id: code, en, ko, rings, k: 100, i };
    kl.push(item);
    for (const key of [code, ko, en, short, en.replace(/-do$/i, ''), en.replace(/-si$/i, '')]) if (key) korea.set(norm(key), item);
  });
  _idx = { world, korea, wl, kl };
  return _idx;
}
/** Which region set the categories name ('world' | 'korea') and the matched items per category. */
export function mapMatch(cats, region = 'auto') {
  const ix = geoIndex();
  const kHits = cats.map((c) => ix.korea.get(norm(c)) || null), wHits = cats.map((c) => ix.world.get(norm(c)) || null);
  const kn = kHits.filter(Boolean).length, wn = wHits.filter(Boolean).length;
  const useK = region === 'korea' || (region === 'auto' && kn > wn);
  return { set: useK ? 'korea' : 'world', hits: useK ? kHits : wHits, all: useK ? ix.kl : ix.wl };
}
const miller = (lon, lat) => [lon, -1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)) * 180 / Math.PI];

export function drawMap(ctx) {
  const { r, series, cats, plot, parts, fs, tc } = ctx;
  const s = series[0];
  const m = mapMatch(cats, r.map.region);
  const proj = m.set === 'korea' ? (lon, lat) => [lon * Math.cos((36 * Math.PI) / 180), -lat] : miller;
  const decoded = new Map();
  const ringsOf = (it) => { if (!decoded.has(it)) decoded.set(it, it.rings.split(' ').filter(Boolean).map((x) => decodeRing(x, it.k).map(([a, b]) => proj(a, b)))); return decoded.get(it); };
  // fit: the matched regions (all regions when none matched)
  const hitItems = m.hits.filter(Boolean);
  const fitItems = hitItems.length ? hitItems : m.all;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of fitItems) for (const ring of ringsOf(it)) for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!isFinite(x0)) return;
  const padF = 0.06;
  const bw = (x1 - x0) * (1 + 2 * padF) || 1, bh = (y1 - y0) * (1 + 2 * padF) || 1;
  const k = Math.min(plot.w / bw, plot.h / bh);
  const ox = plot.x + (plot.w - bw * k) / 2 - (x0 - (x1 - x0) * padF) * k, oy = plot.y + (plot.h - bh * k) / 2 - (y0 - (y1 - y0) * padF) * k;
  const T = ([x, y]) => [ox + x * k, oy + y * k];
  const vals = s ? s.values.filter(isFin) : [];
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const base = s?.color || ctx.pal[0];
  const cMin = r.map.minColor || mix('#ffffff', base, 0.18), cMax = r.map.maxColor || shade(base, -0.25), cMid = r.map.midColor || null;
  const colorOf = (v) => {
    if (!isFin(v) || !(hi > lo)) return isFin(v) ? cMax : null;
    const t = (v - lo) / (hi - lo);
    if (cMid) return t < 0.5 ? mix(cMin, cMid, t * 2) : mix(cMid, cMax, (t - 0.5) * 2);
    return mix(cMin, cMax, t);
  };
  const g = [], labels = [];
  const empty = ctx.dark ? '#3a3a3a' : '#e7e7e7', stroke = ctx.dark ? '#262626' : '#ffffff';
  const hitSet = new Set(hitItems);
  // context regions inside the frame
  for (const it of m.all) {
    if (hitSet.has(it)) continue;
    const d = ringsOf(it).map((ring) => `M${ring.map((p) => T(p).map(n2).join(' ')).join('L')}Z`).join('');
    g.push(`<path d="${d}" fill="${empty}" stroke="${stroke}" stroke-width="0.5"/>`);
  }
  m.hits.forEach((it, kk) => {
    if (!it) return;
    const v = s?.values[kk];
    const col = s?.points[kk]?.color || colorOf(v) || empty;
    const rings = ringsOf(it);
    const d = rings.map((ring) => `M${ring.map((p) => T(p).map(n2).join(' ')).join('L')}Z`).join('');
    g.push(`<path data-s="0" data-c="${kk}" d="${d}" fill="${esc(col)}" stroke="${stroke}" stroke-width="0.7"><title>${esc(`${cats[kk]}: ${isFin(v) ? fmtCode(v, r.dataLabels.numFmt) : ''}`)}</title></path>`);
    const L = r.map.labels !== 'none' || r.dataLabels.show ? (r.dataLabels.show ? ctx.labelText(s, kk, v) : cats[kk]) : '';
    if (L) {
      const big = rings.reduce((a, b) => (b.length > a.length ? b : a), rings[0] || []);
      const cx = big.reduce((a, p) => a + p[0], 0) / Math.max(1, big.length), cy = big.reduce((a, p) => a + p[1], 0) / Math.max(1, big.length);
      const [tx, ty] = T([cx, cy]);
      labels.push(labelSvg(ctx, tx, ty, L, { color: insideColor(col), size: fs * 0.7 }));
    }
  });
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...labels);
  if (r.legend !== 'none' && ctx.legendBox && vals.length) parts.push(mapLegend(ctx, lo, hi, cMin, cMid, cMax));
  void tc; void line;
}

/** Colour scale legend of the map chart. */
export function mapLegend(ctx, lo, hi, cMin, cMid, cMax) {
  const lb = ctx.legendBox, ls = ctx.fs * 0.8;
  const id = `${ctx.idp}-ml`;
  const stops = cMid ? `<stop offset="0" stop-color="${esc(cMin)}"/><stop offset="0.5" stop-color="${esc(cMid)}"/><stop offset="1" stop-color="${esc(cMax)}"/>` : `<stop offset="0" stop-color="${esc(cMin)}"/><stop offset="1" stop-color="${esc(cMax)}"/>`;
  const f = (v) => fmtCode(v, ctx.r.dataLabels.numFmt);
  if (lb.vertical) {
    ctx.defs.push(`<linearGradient id="${id}" x1="0" y1="1" x2="0" y2="0">${stops}</linearGradient>`);
    const h = Math.min(lb.h * 0.7, ctx.fs * 10), y = lb.y + (lb.h - h) / 2, x = lb.x + ls * 0.3;
    return `<g data-part="legend">${rect(x, y, ls, h, `url(#${id})`)}${text(x + ls * 1.4, y + ls * 0.4, f(hi), { size: ls, color: ctx.tc, baseline: 'central' })}${text(x + ls * 1.4, y + h - ls * 0.2, f(lo), { size: ls, color: ctx.tc, baseline: 'central' })}</g>`;
  }
  ctx.defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>`);
  const w = Math.min(lb.w * 0.6, ctx.fs * 14), x = lb.x + (lb.w - w) / 2, y = lb.y + 2;
  return `<g data-part="legend">${rect(x, y, w, ls * 0.8, `url(#${id})`)}${text(x, y + ls * 1.9, f(lo), { size: ls, color: ctx.tc })}${text(x + w, y + ls * 1.9, f(hi), { size: ls, color: ctx.tc, anchor: 'end' })}</g>`;
}
