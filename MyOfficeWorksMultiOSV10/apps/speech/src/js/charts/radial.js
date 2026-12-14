// package charts: pie, doughnut, pie of pie / bar of pie, radar and sunburst.
import { esc, n2, text, line, textW, clip, fmtCode, axisScale, shade } from './util.js';
import { labelSvg, insideColor } from './render.js';

const isFin = (v) => v != null && Number.isFinite(v);
const RAD = Math.PI / 180;

function sliceD(cx, cy, R, ri, a0, a1) {
  const pt = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const frac = (a1 - a0) / (2 * Math.PI);
  if (frac >= 0.99999) {
    let d = `M${n2(cx + R)} ${n2(cy)} A${n2(R)} ${n2(R)} 0 1 1 ${n2(cx - R)} ${n2(cy)} A${n2(R)} ${n2(R)} 0 1 1 ${n2(cx + R)} ${n2(cy)} Z`;
    if (ri) d += ` M${n2(cx + ri)} ${n2(cy)} A${n2(ri)} ${n2(ri)} 0 1 0 ${n2(cx - ri)} ${n2(cy)} A${n2(ri)} ${n2(ri)} 0 1 0 ${n2(cx + ri)} ${n2(cy)} Z`;
    return d;
  }
  const large = frac > 0.5 ? 1 : 0;
  const [x0, y0] = pt(R, a0), [x1, y1] = pt(R, a1);
  if (ri) {
    const [u1, v1] = pt(ri, a1), [u0, v0] = pt(ri, a0);
    return `M${n2(x0)} ${n2(y0)} A${n2(R)} ${n2(R)} 0 ${large} 1 ${n2(x1)} ${n2(y1)} L${n2(u1)} ${n2(v1)} A${n2(ri)} ${n2(ri)} 0 ${large} 0 ${n2(u0)} ${n2(v0)} Z`;
  }
  return `M${n2(cx)} ${n2(cy)} L${n2(x0)} ${n2(y0)} A${n2(R)} ${n2(R)} 0 ${large} 1 ${n2(x1)} ${n2(y1)} Z`;
}
export { sliceD };

/** Slices of one series: [{ k, v, frac, a0, a1, mid, ex }] (angles in radians, 0 = 3 o'clock). */
export function pieSlices(ctx, s, startDeg) {
  const vals = s.values.map((v) => (isFin(v) ? Math.abs(v) : 0));
  const total = vals.reduce((a, b) => a + b, 0);
  let a = (startDeg - 90) * RAD;
  const out = [];
  vals.forEach((v, k) => {
    const frac = total > 0 ? v / total : 0;
    const a1 = a + frac * 2 * Math.PI;
    const ex = Math.max(0, +(s.points[k]?.explosion ?? s.src.explosion ?? 0)) / 100;
    out.push({ k, v: s.values[k], frac, a0: a, a1, mid: (a + a1) / 2, ex });
    a = a1;
  });
  return { slices: out, total };
}

function emptyRing(ctx, cx, cy, R, ri) {
  ctx.parts.push(`<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(R)}" fill="none" stroke="${esc(ctx.gc)}" stroke-width="1.5"/>`);
  if (ri) ctx.parts.push(`<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(ri)}" fill="none" stroke="${esc(ctx.gc)}" stroke-width="1.5"/>`);
}

/** Pie slice labels (ctr / inEnd / outEnd / bestFit) with leader lines. */
function sliceLabels(ctx, s, slices, cx, cy, R, ri, out) {
  const ls = ctx.fs * 0.85;
  for (const sl of slices) {
    if (sl.frac <= 0) continue;
    const L = ctx.labelText(s, sl.k, sl.v, { percent: sl.frac });
    if (!L) continue;
    const opt = ctx.labelsFor(s, sl.k);
    let pos = opt.position || 'auto';
    if (pos === 'auto' || pos === 'bestFit') pos = sl.frac >= 0.06 && textW(L, ls) < R * 0.9 ? (ri ? 'ctr' : 'inEnd') : 'outEnd';
    const ox = Math.cos(sl.mid) * sl.ex * R, oy = Math.sin(sl.mid) * sl.ex * R;
    const color = ctx.pointColor(s, sl.k);
    if (pos === 'outEnd') {
      const r1 = R * 1.08 + (sl.ex * R), r2 = R * 1.18 + (sl.ex * R);
      const ex = cx + r2 * Math.cos(sl.mid), ey = cy + r2 * Math.sin(sl.mid);
      const right = Math.cos(sl.mid) >= 0;
      if (opt.leaderLines !== false && sl.frac < 0.06) out.push(`<path d="M${n2(cx + (R + sl.ex * R) * Math.cos(sl.mid))} ${n2(cy + (R + sl.ex * R) * Math.sin(sl.mid))}L${n2(ex)} ${n2(ey)}h${right ? 6 : -6}" stroke="${esc(ctx.dark ? '#bfbfbf' : '#7f7f7f')}" stroke-width="0.8" fill="none" class="leader"/>`);
      void r1;
      out.push(labelSvg(ctx, ex + (right ? 8 : -8), ey, L, { anchor: right ? 'start' : 'end', key: opt.legendKey ? color : null }));
    } else {
      const rr = pos === 'ctr' ? (ri ? (R + ri) / 2 : R * 0.5) : ri ? (R + ri) / 2 : R * 0.68;
      out.push(labelSvg(ctx, cx + ox + rr * Math.cos(sl.mid), cy + oy + rr * Math.sin(sl.mid), L, { color: insideColor(color), key: opt.legendKey ? color : null }));
    }
  }
}

export function drawPie(ctx) {
  const { r, plot, parts, series } = ctx;
  const s = series[0];
  const labelRoom = r.dataLabels.show && ['outEnd', 'bestFit', 'auto'].includes(r.dataLabels.position) ? 0.82 : 0.94;
  const maxEx = s ? Math.max(0, ...s.values.map((_, k) => +(s.points[k]?.explosion ?? s.src.explosion ?? 0))) / 100 : 0;
  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2;
  const R = Math.max(2, (Math.min(plot.w, plot.h) / 2) * labelRoom / (1 + maxEx));
  if (!s) return emptyRing(ctx, cx, cy, R, 0);
  const { slices, total } = pieSlices(ctx, s, r.firstSliceAngle);
  if (!(total > 0)) return emptyRing(ctx, cx, cy, R, 0);
  const g = [], labels = [];
  for (const sl of slices) {
    if (sl.frac <= 0) continue;
    const ox = Math.cos(sl.mid) * sl.ex * R, oy = Math.sin(sl.mid) * sl.ex * R;
    const color = ctx.pointColor(s, sl.k);
    const pt = s.points[sl.k] || {};
    const strokeDef = pt.line?.color || s.src.line?.color ? '' : ` stroke="${ctx.dark ? '#262626' : '#ffffff'}" stroke-width="1.2"`;
    g.push(`<path data-s="0" data-c="${sl.k}" d="${sliceD(cx + ox, cy + oy, R, 0, sl.a0, sl.a1)}"${ctx.paint(color, s, { k: sl.k, shape: 'slice' })}${strokeDef} stroke-linejoin="round"/>`);
  }
  sliceLabels(ctx, s, slices, cx, cy, R, 0, labels);
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...labels);
}

export function drawDoughnut(ctx) {
  const { r, plot, parts, series } = ctx;
  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2;
  const s0 = series[0];
  const maxEx = s0 ? Math.max(0, ...s0.values.map((_, k) => +(s0.points[k]?.explosion ?? s0.src.explosion ?? 0))) / 100 : 0;
  const R = Math.max(2, (Math.min(plot.w, plot.h) / 2) * 0.94 / (1 + maxEx));
  const hole = R * (r.holeSize / 100);
  if (!series.length) return emptyRing(ctx, cx, cy, R, hole);
  const ringW = (R - hole) / series.length;
  const g = [], labels = [];
  let any = false;
  series.forEach((s, si) => {
    const Ro = R - si * ringW, Ri = Ro - ringW;
    const { slices, total } = pieSlices(ctx, s, r.firstSliceAngle);
    if (!(total > 0)) return;
    any = true;
    for (const sl of slices) {
      if (sl.frac <= 0) continue;
      const ex = si === 0 ? sl.ex : 0;
      const ox = Math.cos(sl.mid) * ex * R, oy = Math.sin(sl.mid) * ex * R;
      g.push(`<path data-s="${si}" data-c="${sl.k}" d="${sliceD(cx + ox, cy + oy, Ro, Ri, sl.a0, sl.a1)}"${ctx.paint(ctx.pointColor(s, sl.k), s, { k: sl.k, shape: 'slice' })} stroke="${ctx.dark ? '#262626' : '#ffffff'}" stroke-width="1.2" stroke-linejoin="round"/>`);
    }
    sliceLabels(ctx, s, slices, cx, cy, Ro, Ri, labels);
  });
  if (!any) return emptyRing(ctx, cx, cy, R, hole);
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...labels);
}

/** Pie of pie / bar of pie: which points go to the second plot. */
export function ofPieSplit(r, values) {
  const o = r.ofPie;
  const n = values.length;
  const abs = values.map((v) => (isFin(v) ? Math.abs(v) : 0));
  const total = abs.reduce((a, b) => a + b, 0);
  const second = new Set();
  if (o.splitType === 'val') abs.forEach((v, i) => { if (v < +o.splitPos) second.add(i); });
  else if (o.splitType === 'percent') abs.forEach((v, i) => { if (total && (v / total) * 100 < +o.splitPos) second.add(i); });
  else if (o.splitType === 'cust') (o.custom || []).forEach((i) => second.add(+i));
  else for (let i = Math.max(0, n - Math.max(0, Math.round(+o.splitPos || 0))); i < n; i++) second.add(i);
  return second;
}

export function drawOfPie(ctx) {
  const { r, plot, parts, series, W } = ctx;
  const s = series[0];
  const o = r.ofPie;
  const bar = o.type === 'bar';
  const ratio = Math.max(0.05, Math.min(2, +o.secondSize / 100 || 0.75));
  const gapF = Math.max(0, +o.gapWidth || 100) / 100;
  // R main + gap + second (pie radius ratio·R or bar width) must fit the width
  const R = Math.max(2, Math.min(plot.h / 2 * 0.86, plot.w / (2 + gapF * 0.6 + (bar ? ratio * 1.1 : ratio * 2)) * 0.95));
  const cx = plot.x + plot.w / 2 - (R * (gapF * 0.6 + (bar ? ratio * 1.1 : ratio * 2))) / 2, cy = plot.y + plot.h / 2;
  if (!s) return emptyRing(ctx, cx, cy, R, 0);
  const vals = s.values.map((v) => (isFin(v) ? Math.abs(v) : 0));
  const second = ofPieSplit(r, s.values);
  const mainIdx = vals.map((_, i) => i).filter((i) => !second.has(i));
  const secIdx = [...second].filter((i) => i < vals.length).sort((a, b) => a - b);
  const other = secIdx.reduce((a, i) => a + vals[i], 0);
  const total = vals.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return emptyRing(ctx, cx, cy, R, 0);
  const g = [], labels = [];
  // main pie: the "Other" slice centred on the right (3 o'clock)
  const otherFrac = other / total;
  let a = otherFrac / 2 * 2 * Math.PI;
  const stroke = ` stroke="${ctx.dark ? '#262626' : '#ffffff'}" stroke-width="1.2"`;
  const mainSlices = [];
  for (const i of mainIdx) {
    const frac = vals[i] / total;
    const a1 = a + frac * 2 * Math.PI;
    mainSlices.push({ k: i, v: s.values[i], frac, a0: a, a1, mid: (a + a1) / 2, ex: Math.max(0, +(s.points[i]?.explosion ?? 0)) / 100 });
    a = a1;
  }
  for (const sl of mainSlices) if (sl.frac > 0) g.push(`<path data-s="0" data-c="${sl.k}" d="${sliceD(cx + Math.cos(sl.mid) * sl.ex * R, cy + Math.sin(sl.mid) * sl.ex * R, R, 0, sl.a0, sl.a1)}"${ctx.paint(ctx.pointColor(s, sl.k), s, { k: sl.k })}${stroke}/>`);
  const oa0 = -otherFrac * Math.PI, oa1 = otherFrac * Math.PI;
  const otherColor = ctx.dark ? '#7f7f7f' : '#a5a5a5';
  if (otherFrac > 0) g.push(`<path data-s="0" data-c="${vals.length}" class="ofpie-other" d="${sliceD(cx, cy, R, 0, oa0, oa1)}" fill="${otherColor}"${stroke}/>`);
  sliceLabels(ctx, s, mainSlices, cx, cy, R, 0, labels);
  if (otherFrac > 0 && ctx.labelsFor(s, -1)) labels.push(labelSvg(ctx, cx + R * 0.62, cy, `${W.other}${ctx.r.dataLabels.percent ? ` ${fmtCode(otherFrac, '0%')}` : ''}`, { color: '#ffffff' }));
  // second plot
  const sx = cx + R + R * gapF * 0.6;
  const lc = ctx.dark ? '#bfbfbf' : '#7f7f7f';
  const p0 = [cx + R * Math.cos(oa0), cy + R * Math.sin(oa0)], p1 = [cx + R * Math.cos(oa1), cy + R * Math.sin(oa1)];
  if (bar) {
    const bw = R * ratio * 0.9, bh = R * 2 * ratio;
    const bx = sx + R * 0.1, by0 = cy - bh / 2;
    let y = by0;
    secIdx.forEach((i) => {
      const h = other > 0 ? (vals[i] / other) * bh : 0;
      g.push(`<rect data-s="0" data-c="${i}" x="${n2(bx)}" y="${n2(y)}" width="${n2(bw)}" height="${n2(h)}"${ctx.paint(ctx.pointColor(s, i), s, { k: i })}${stroke}/>`);
      const L = ctx.labelText(s, i, s.values[i], { percent: vals[i] / total });
      if (L) labels.push(labelSvg(ctx, bx + bw + 4, y + h / 2, L, { anchor: 'start' }));
      y += h;
    });
    g.push(line(p0[0], p0[1], bx, by0, lc, 0.8), line(p1[0], p1[1], bx, by0 + bh, lc, 0.8));
  } else {
    const R2 = R * ratio, cx2 = sx + R2;
    let b = -Math.PI / 2 + 0;
    const sec = [];
    // the second pie's slices are centred on its left
    let span = 0;
    for (const i of secIdx) span += other > 0 ? vals[i] / other : 0;
    b = Math.PI - span * Math.PI;
    for (const i of secIdx) {
      const frac = other > 0 ? vals[i] / other : 0;
      const b1 = b + frac * 2 * Math.PI;
      sec.push({ k: i, v: s.values[i], frac: vals[i] / total, a0: b, a1: b1, mid: (b + b1) / 2, ex: 0 });
      if (frac > 0) g.push(`<path data-s="0" data-c="${i}" d="${sliceD(cx2, cy, R2, 0, b, b1)}"${ctx.paint(ctx.pointColor(s, i), s, { k: i })}${stroke}/>`);
      b = b1;
    }
    sliceLabels(ctx, s, sec, cx2, cy, R2, 0, labels);
    const t0 = [cx2 + R2 * Math.cos(-Math.PI / 2 - 0.35), cy + R2 * Math.sin(-Math.PI / 2 - 0.35)], t1 = [cx2 + R2 * Math.cos(Math.PI / 2 + 0.35), cy + R2 * Math.sin(Math.PI / 2 + 0.35)];
    if (r.seriesLines !== false) g.push(line(p0[0], p0[1], t0[0], t0[1], lc, 0.8), line(p1[0], p1[1], t1[0], t1[1], lc, 0.8));
  }
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...labels);
}

export function drawRadar(ctx) {
  const { r, series, cats, plot, fs, tc, gc, parts } = ctx;
  const ls = fs * 0.85;
  const nCats = cats.length;
  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2;
  const maxLbl = Math.max(0, ...cats.map((s) => textW(s, ls)));
  const R = Math.max(4, Math.min(plot.w / 2 - Math.min(maxLbl, plot.w * 0.2) - fs * 0.6, plot.h / 2 - ls * 1.4));
  const vals = series.flatMap((s) => s.values.filter(isFin));
  const sc = axisScale(Math.min(0, ...vals), Math.max(0, ...vals), r.axes.y, 5);
  const n = Math.max(nCats, 1);
  const ang = (i) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  const P = (i, v) => { const rr = Math.max(0, Math.min(1, sc.pos(v))) * R; return [cx + rr * Math.cos(ang(i)), cy + rr * Math.sin(ang(i))]; };
  const g = [];
  if (r.axes.y.majorGrid !== false && r.gridlines !== false) {
    for (const t of sc.ticks) {
      if (t === sc.min) continue;
      const pts = [];
      for (let i = 0; i < n; i++) pts.push(P(i, t));
      g.push(`<polygon points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}" fill="none" stroke="${esc(gc)}" stroke-width="1"/>`);
    }
  }
  for (let i = 0; i < nCats; i++) {
    const [x, y] = P(i, sc.max);
    g.push(line(cx, cy, x, y, gc));
    if (r.axes.x.show === false) continue;
    const lx = cx + (R + fs * 0.5) * Math.cos(ang(i)), ly = cy + (R + fs * 0.5) * Math.sin(ang(i));
    const cs = Math.cos(ang(i));
    const anchor = Math.abs(cs) < 0.2 ? 'middle' : cs > 0 ? 'start' : 'end';
    g.push(text(lx, ly + (Math.sin(ang(i)) > 0.5 ? ls * 0.6 : Math.sin(ang(i)) < -0.5 ? -ls * 0.2 : ls * 0.3), cats[i], { size: ls, color: tc, anchor }));
  }
  if (r.axes.y.show !== false && r.axes.y.labelPos !== 'none') for (const t of sc.ticks) {
    const [x, y] = P(0, t);
    g.push(text(x + 3, y, fmtCode(t, r.axes.y.numFmt), { size: ls * 0.85, color: tc, baseline: 'central' }));
  }
  parts.push(`<g data-part="axis-y">${g.join('')}</g>`);
  const style = r.radarStyle;
  const labels = [];
  for (const s of series) {
    const pts = [];
    for (let i = 0; i < nCats; i++) pts.push(P(i, isFin(s.values[i]) ? s.values[i] : sc.min));
    if (!pts.length) continue;
    const ln = s.src.line || {};
    const w = Math.max(0.5, +ln.width || Math.max(1.5, fs * 0.16));
    const filled = style === 'filled';
    parts.push(`<polygon data-s="${s.vi}" points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}"${filled ? ctx.paint(s.color, s, {}) + ' fill-opacity="0.55"' : ` fill="${esc(s.color)}" fill-opacity="0.08"`} stroke="${esc(ln.color || s.color)}" stroke-width="${n2(w)}" stroke-linejoin="round"/>`);
    for (let i = 0; i < nCats; i++) {
      if (!isFin(s.values[i])) continue;
      const [x, y] = pts[i];
      const sym = s.src.marker?.symbol || (style === 'marker' ? 'circle' : 'none');
      const sz = +(s.src.marker?.size) || Math.max(4, fs * 0.44);
      if (sym !== 'none') parts.push(`<circle data-s="${s.vi}" data-c="${i}" cx="${n2(x)}" cy="${n2(y)}" r="${n2(sz / 2)}" fill="${esc(s.src.marker?.fill || ctx.pointColor(s, i))}"/>`);
      else parts.push(`<circle data-s="${s.vi}" data-c="${i}" cx="${n2(x)}" cy="${n2(y)}" r="1" fill-opacity="0"/>`);
      const L = ctx.labelText(s, i, s.values[i]);
      if (L) labels.push(labelSvg(ctx, x, y - fs * 0.5, L));
    }
  }
  parts.push(...labels);
}

// ── sunburst ──

/** Hierarchy of the rows: catLevels (outer → inner) + the leaf categories, values summed. */
export function hierarchy(ctx) {
  const { r, series, catIdx, cats } = ctx;
  const s = series[0];
  const root = { name: '', value: 0, children: [], depth: 0 };
  if (!s) return root;
  catIdx.forEach((ci, k) => {
    const v = s.values[k];
    if (!isFin(v) || v <= 0) return;
    const path = r.catLevels.map((lv) => (lv?.[ci] == null ? '' : String(lv[ci]))).filter((x) => x !== '');
    path.push(cats[k]);
    let node = root;
    path.forEach((name, d) => {
      const leaf = d === path.length - 1;
      let ch = leaf ? null : node.children.find((c) => c.name === name && !c.leaf);
      if (!ch) { ch = { name, value: leaf ? v : 0, children: [], depth: d + 1, leaf, k: leaf ? k : null }; node.children.push(ch); }
      node = ch;
    });
  });
  // non-leaf values were added for each passing row: recompute bottom-up for safety
  const fix = (n) => { if (n.children.length) n.value = n.children.reduce((a, c) => a + fix(c), 0); return n.value; };
  fix(root);
  return root;
}
const depthOf = (n) => (n.children.length ? 1 + Math.max(...n.children.map(depthOf)) : 0);

export function drawSunburst(ctx) {
  const { plot, parts, pal, fs } = ctx;
  const root = hierarchy(ctx);
  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2;
  const R = Math.max(4, Math.min(plot.w, plot.h) / 2 * 0.96);
  const levels = Math.max(1, depthOf(root));
  if (!(root.value > 0)) return emptyRing(ctx, cx, cy, R, 0);
  const inner = R * 0.12, ringW = (R - inner) / levels;
  const g = [], labels = [];
  const s = ctx.series[0];
  const walk = (node, a0, a1, color, ti) => {
    let a = a0;
    node.children.forEach((ch, i) => {
      const span = (ch.value / node.value) * (a1 - a0);
      const c = node === root ? pal[i % pal.length] : shade(color, Math.min(0.5, 0.18 * (ch.depth - 1)));
      const col = ch.leaf && s?.points[ch.k]?.color ? s.points[ch.k].color : c;
      const ri = inner + (ch.depth - 1) * ringW, ro = ch.leaf ? R : ri + ringW;
      g.push(`<path data-s="0" data-c="${ch.leaf ? ch.k : `g${node === root ? i : ti}`}" d="${sliceD(cx, cy, ro, ri, a, a + span)}" fill="${esc(col)}" stroke="${ctx.dark ? '#262626' : '#ffffff'}" stroke-width="1"/>`);
      const mid = a + span / 2, rr = (ri + (ch.leaf ? ri + ringW : ro)) / 2;
      const arc = span * rr;
      const ls = fs * 0.75;
      const L = ch.leaf ? ctx.labelText(s, ch.k, ch.value, { category: ch.name }) : (ctx.r.dataLabels.show ? ch.name : '');
      if (L && arc > ls * 1.4 && ringW > ls * 1.5) {
        let rot = (mid * 180) / Math.PI;
        const flip = Math.cos(mid) < 0;
        if (flip) rot += 180;
        const x = cx + rr * Math.cos(mid), y = cy + rr * Math.sin(mid);
        labels.push(`<text x="${n2(x)}" y="${n2(y)}" font-size="${n2(ls)}" fill="${esc(insideColor(col))}" text-anchor="middle" dominant-baseline="central" transform="rotate(${n2(rot)} ${n2(x)} ${n2(y)})">${esc(clip(L, ringW * (ch.leaf ? 1.6 : 0.95), ls))}</text>`);
      }
      if (ch.children.length) walk(ch, a, a + span, c, node === root ? i : ti);
      a += span;
    });
  };
  walk(root, -Math.PI / 2, Math.PI * 1.5, null, 0);
  parts.push(`<g data-part="plotArea">${g.join('')}</g>`, ...labels);
}
