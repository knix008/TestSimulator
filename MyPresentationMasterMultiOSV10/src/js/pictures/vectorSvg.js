// Save as Picture › SVG: real vector SVG. Shapes, lines, freeforms, text boxes, tables, charts
// and icons become SVG primitives and <text>; pictures become <image> (with their crop, frame
// shape, border and derived bitmap). Element types without a vector form (video, 3-D models,
// equations …) fall back to a <foreignObject> holding the slide renderer's HTML for that one
// element. Text is laid out here (line wrapping measured with a canvas), so the file opens in
// any SVG viewer / editor without HTML support.
import { resolveColor, resolveFont } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { svgPaint, dashArray, markerDefs, backgroundCss } from '../render/fill.js';
import { shapeGeometry } from '../render/shapes.js';
import { renderChart } from '../render/charts.js';
import { iconSvg } from '../render/iconLib.js';
import { markers } from '../render/text.js';
import { elementHtml, chartOpts } from '../render/render.js';
import { pictureSource, maskGeometry, pictureBorder } from './picRender.js';

const PT = 96 / 72;
const esc = (s) => escapeHtml(String(s ?? ''));
const n2 = (v) => +(+v || 0).toFixed(2);

let measureCtx = null;
function measure(text, font) {
  if (!measureCtx) {
    try { measureCtx = (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4) : document.createElement('canvas')).getContext('2d'); } catch { measureCtx = null; }
  }
  if (!measureCtx) return text.length * 0.55 * (parseFloat(/(\d+(\.\d+)?)px/.exec(font)?.[1]) || 16);
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

/** Lay out a TextBody inside rect → SVG <text> elements. */
export function textSvg(tb, theme, rect, { defaultColor = 'theme:text' } = {}) {
  if (!tb || !tb.paragraphs?.some((p) => p.runs?.some((r) => r.text))) return '';
  const fit = tb.fit && tb.fit < 1 ? tb.fit : 1;
  const ins = tb.inset || { l: 10, t: 6, r: 10, b: 6 };
  const x0 = rect.x + ins.l, maxW = Math.max(4, rect.w - ins.l - ins.r);
  const marks = markers(tb.paragraphs);
  const lines = [];
  let y = 0;
  tb.paragraphs.forEach((p, pi) => {
    const first = p.runs[0] || {};
    const baseSize = (first.size || 18) * PT * fit;
    const lv = p.level || 0;
    const indent = p.marL != null ? p.marL * fit : (lv * 1.4 * (first.size || 18) + (marks[pi] ? (first.size || 18) * 1.1 : 0)) * PT * fit;
    y += (p.spaceBefore || 0) * PT * fit;
    // tokens: words and spaces with their run style
    const toks = [];
    for (const r of p.runs) {
      if (!r.text) continue;
      const size = (r.size || first.size || 18) * PT * fit;
      const family = (resolveFont(r.font || first.font, theme) || 'sans-serif').replace(/"/g, "'");
      const font = `${r.i ? 'italic ' : ''}${r.b ? '700 ' : ''}${size}px ${family}`;
      const style = { size, family, b: !!r.b, i: !!r.i, u: !!r.u, s: !!r.s, color: resolveColor(r.color || first.color || defaultColor, theme), font, baseline: r.baseline };
      for (const part of String(r.text).split(/(\s+|\n)/)) if (part) toks.push({ text: part, style, nl: part === '\n' });
    }
    const avail = Math.max(4, maxW - indent);
    let line = { toks: [], w: 0, size: baseSize };
    const flush = () => { lines.push({ ...line, p, indent, marker: lines.some((l) => l.pi === pi) ? null : marks[pi], pi, avail }); line = { toks: [], w: 0, size: baseSize }; };
    for (const tk of toks) {
      if (tk.nl) { flush(); continue; }
      const w = measure(tk.text, tk.style.font);
      if (tb.wrap !== false && line.w + w > avail && line.toks.length && !/^\s+$/.test(tk.text)) flush();
      if (!line.toks.length && /^\s+$/.test(tk.text) && lines.some((l) => l.pi === pi)) continue;
      line.toks.push({ ...tk, w });
      line.w += w;
      line.size = Math.max(line.size, tk.style.size);
    }
    flush();
    const last = lines[lines.length - 1];
    last.after = (p.spaceAfter || 0) * PT * fit;
  });
  // vertical placement
  let total = 0;
  for (const l of lines) { l.lh = l.p.lineExact ? l.p.lineExact * PT * fit : l.size * (l.p.lineHeight || 1.15); total += l.lh + (l.after || 0); }
  total += lines.reduce((a, l, i) => a + (i && l.pi !== lines[i - 1].pi ? (l.p.spaceBefore || 0) * PT * fit : 0), 0);
  const innerH = rect.h - ins.t - ins.b;
  let cy = rect.y + ins.t + (tb.vAlign === 'middle' ? (innerH - total) / 2 : tb.vAlign === 'bottom' ? innerH - total : 0);
  const out = [];
  lines.forEach((l, i) => {
    if (i && l.pi !== lines[i - 1].pi) cy += (l.p.spaceBefore || 0) * PT * fit;
    const base = cy + (l.lh - l.size) / 2 + l.size * 0.82;
    const align = l.p.align || 'left';
    const lineW = l.toks.reduce((a, t) => a + t.w, 0) - (l.toks.length && /^\s+$/.test(l.toks.at(-1).text) ? l.toks.at(-1).w : 0);
    let x = x0 + l.indent + (align === 'center' ? (l.avail - lineW) / 2 : align === 'right' ? l.avail - lineW : 0);
    if (l.marker) {
      const f = l.toks[0]?.style || { size: l.size, family: 'sans-serif', color: resolveColor(defaultColor, theme) };
      const mc = resolveColor(l.p.bullet?.color || f.color, theme);
      out.push(`<text x="${n2(x0 + l.indent - f.size * 1.1)}" y="${n2(base)}" font-family="${esc(f.family)}" font-size="${n2(f.size)}" fill="${esc(mc)}">${esc(l.marker)}</text>`);
    }
    const spans = l.toks.map((tk) => {
      const st = tk.style;
      const deco = [st.u ? 'underline' : '', st.s ? 'line-through' : ''].filter(Boolean).join(' ');
      const shift = st.baseline === 'super' ? ` baseline-shift="super"` : st.baseline === 'sub' ? ` baseline-shift="sub"` : '';
      const s = `<tspan x="${n2(x)}" font-family="${esc(st.family)}" font-size="${n2(st.size)}"${st.b ? ' font-weight="700"' : ''}${st.i ? ' font-style="italic"' : ''} fill="${esc(st.color)}"${deco ? ` text-decoration="${deco}"` : ''}${shift}>${esc(tk.text)}</tspan>`;
      x += tk.w;
      return s;
    }).join('');
    if (spans) out.push(`<text y="${n2(base)}" xml:space="preserve">${spans}</text>`);
    cy += l.lh + (l.after || 0);
  });
  return out.join('');
}

let uid = 0;
function shadowFilter(e, theme, defs) {
  const sh = e.shadow;
  if (!sh || (sh.kind && sh.kind !== 'outer')) return '';
  const id = `vs-sh${++uid}`;
  const c = resolveColor(sh.color || '#00000080', theme);
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
  defs.push(`<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="${n2(sh.dx ?? 4)}" dy="${n2(sh.dy ?? 6)}" stdDeviation="${n2((sh.blur ?? 10) / 2)}" flood-color="${m ? `#${m[1]}` : c}" flood-opacity="${m && m[2] ? (parseInt(m[2], 16) / 255).toFixed(3) : 1}"/></filter>`);
  return ` filter="url(#${id})"`;
}

function strokeAttrs(ln, theme, fallbackColor = null) {
  const lw = ln?.width || 0;
  if (!(lw > 0) && !fallbackColor) return { attrs: ' stroke="none"', lw: 0 };
  const w = lw > 0 ? lw : 1;
  const dash = dashArray(ln?.dash, w);
  return { attrs: ` stroke="${esc(resolveColor(ln?.color || fallbackColor || '#000000', theme))}" stroke-width="${n2(w)}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linejoin="round"`, lw: w };
}

/** One element as SVG (in slide coordinates). */
export function elementSvg(e, ctx, defs) {
  if (e.hidden) return '';
  const theme = ctx.theme;
  const id = `ve${++uid}`;
  const tf = [`translate(${n2(e.x)},${n2(e.y)})`];
  if (e.rot) tf.push(`rotate(${n2(e.rot)},${n2(e.w / 2)},${n2(e.h / 2)})`);
  if (e.flipH || e.flipV) tf.push(`translate(${e.flipH ? n2(e.w) : 0},${e.flipV ? n2(e.h) : 0}) scale(${e.flipH ? -1 : 1},${e.flipV ? -1 : 1})`);
  const op = e.opacity != null && e.opacity < 1 ? ` opacity="${n2(e.opacity)}"` : '';
  const filt = shadowFilter(e, theme, defs);
  let body = '';
  switch (e.type) {
    case 'shape': {
      const g = shapeGeometry(e.shape || 'rect', e.w, e.h, e.adj);
      const { defs: d, paint } = svgPaint(e.fill, theme, `${id}-f`, ctx.mediaUrl);
      if (d) defs.push(d);
      const st = strokeAttrs(e.line, theme);
      body = `<path d="${g.d}" fill="${g.noFill ? 'none' : paint}"${st.attrs}/>`;
      for (const x of g.extra || []) body += `<path d="${x.d}" fill="${x.fill === 'darken' ? 'rgba(0,0,0,.22)' : x.fill === 'lighten' ? 'rgba(255,255,255,.28)' : 'none'}"${st.attrs}/>`;
      const tr = g.text || { x: 0, y: 0, w: e.w, h: e.h };
      body += textSvg(e.text, theme, tr);
      break;
    }
    case 'text': {
      const { defs: d, paint } = svgPaint(e.fill, theme, `${id}-f`, ctx.mediaUrl);
      if (d) defs.push(d);
      const st = strokeAttrs(e.line, theme);
      if (paint !== 'none' || st.lw) body = `<rect width="${n2(e.w)}" height="${n2(e.h)}" fill="${paint}"${st.attrs}/>`;
      body += textSvg(e.text, theme, { x: 0, y: 0, w: e.w, h: e.h });
      break;
    }
    case 'line': {
      const ln = e.line || {};
      const color = resolveColor(ln.color || 'theme:text', theme);
      const lw = Math.max(0.5, ln.width || 1);
      const mk = markerDefs(ln, color, `${id}-m`);
      if (mk.defs) defs.push(mk.defs);
      const kind = e.connector?.kind || e.lineKind || 'straight';
      const path = kind === 'elbow' ? `M0,0 L${e.w / 2},0 L${e.w / 2},${e.h} L${e.w},${e.h}` : kind === 'curved' ? `M0,0 C${e.w / 2},0 ${e.w / 2},${e.h} ${e.w},${e.h}` : `M0,0 L${e.w},${e.h}`;
      const dash = dashArray(ln.dash, lw);
      body = `<path d="${path}" fill="none" stroke="${esc(color)}" stroke-width="${n2(lw)}" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''}${mk.start ? ` marker-start="${mk.start}"` : ''}${mk.end ? ` marker-end="${mk.end}"` : ''}/>`;
      break;
    }
    case 'freeform': {
      const { defs: d, paint } = svgPaint(e.closed ? e.fill : { type: 'none' }, theme, `${id}-f`, ctx.mediaUrl);
      if (d) defs.push(d);
      const st = strokeAttrs(e.line, theme);
      body = `<path d="${e.path}" transform="scale(${n2(e.w / 1000)},${n2(e.h / 1000)})" vector-effect="non-scaling-stroke" fill="${paint}"${st.attrs} stroke-linecap="round"${e.fillRule ? ` fill-rule="${e.fillRule}"` : ''}/>`;
      if (e.text) body += textSvg(e.text, theme, { x: 0, y: 0, w: e.w, h: e.h });
      break;
    }
    case 'image': {
      if (!e.media) return '';
      const src = pictureSource(e, theme);
      const url = ctx.mediaUrl(src.media) || ctx.mediaUrl(e.media);
      if (!url) return '';
      const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
      const iw = e.w / Math.max(0.01, 1 - c.l - c.r), ih = e.h / Math.max(0.01, 1 - c.t - c.b);
      const clip = `${id}-c`;
      const shape = e.mask && e.mask !== 'rect' ? `<path d="${maskGeometry(e.mask, e.w, e.h, e.maskAdj).d}"/>` : `<rect width="${n2(e.w)}" height="${n2(e.h)}" rx="${n2(e.radius || 0)}"/>`;
      defs.push(`<clipPath id="${clip}">${shape}</clipPath>`);
      body = `<g clip-path="url(#${clip})"><image href="${esc(url)}" x="${n2(-c.l * iw)}" y="${n2(-c.t * ih)}" width="${n2(iw)}" height="${n2(ih)}" preserveAspectRatio="none"/></g>${pictureBorder(e, ctx).replace(/ style="[^"]*"/, '').replace('<svg ', `<svg x="${n2(-((e.line?.width || 0) + 2))}" y="${n2(-((e.line?.width || 0) + 2))}" `)}`;
      break;
    }
    case 'table': {
      const st = e.style || {};
      const accent = resolveColor(st.accent || 'theme:accent1', theme);
      const bc = resolveColor(st.borderColor || '#bfc5cc', theme), bw = st.borderWidth ?? 1;
      const cols = e.cols || [];
      const xs = [0]; for (const w of cols) xs.push(xs.at(-1) + w);
      const ys = [0]; for (const r of e.rows || []) ys.push(ys.at(-1) + r.h);
      (e.rows || []).forEach((r, ri) => r.cells.forEach((cell, ci) => {
        if (cell.merged) return;
        const x = xs[ci], y = ys[ri], w = xs[Math.min(cols.length, ci + (cell.colSpan || 1))] - x, hh = ys[Math.min(e.rows.length, ri + (cell.rowSpan || 1))] - y;
        const header = st.header && ri === 0;
        let bg = cell.fill?.color ? resolveColor(cell.fill.color, theme) : null;
        let bgOp = 1;
        if (!bg) {
          if (header) bg = accent;
          else if (st.firstCol && ci === 0) { bg = accent; bgOp = 0.2; }
          else if (st.banded && ri % 2 === (st.header ? 1 : 0)) { bg = accent; bgOp = 0.12; }
        }
        body += `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(hh)}" fill="${bg || 'none'}"${bgOp < 1 ? ` fill-opacity="${bgOp}"` : ''} stroke="${esc(bc)}" stroke-width="${n2(bw)}"/>`;
        const tb = cell.text ? { ...cell.text, vAlign: cell.text.vAlign || 'middle', inset: cell.text.inset || { l: 8, t: 4, r: 8, b: 4 } } : null;
        body += textSvg(tb, theme, { x, y, w, h: hh }, { defaultColor: header && !cell.styled ? '#ffffff' : 'theme:text' });
      }));
      break;
    }
    case 'chart':
      body = renderChart(e.chart, e.w, e.h, chartOpts({ theme }, id)).replace('<svg ', '<svg x="0" y="0" ');
      break;
    case 'icon':
      body = `<svg width="${n2(e.w)}" height="${n2(e.h)}" viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet">${iconSvg(e.icon, resolveColor(e.color, theme), 24).replace(/^<svg[^>]*>/, '<g fill="none" stroke="' + esc(resolveColor(e.color, theme)) + '" color="' + esc(resolveColor(e.color, theme)) + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">').replace(/<\/svg>$/, '</g>')}</svg>`;
      break;
    case 'group': {
      // children are in slide coordinates: undo the group's translation for them
      const kids = (e.children || []).map((k) => elementSvg(k, ctx, defs)).join('');
      return `<g transform="${e.rot ? `rotate(${n2(e.rot)},${n2(e.x + e.w / 2)},${n2(e.y + e.h / 2)})` : ''}"${op}${filt}>${kids}</g>`;
    }
    default: {
      // no vector form: the renderer's HTML for this element only
      const html = elementHtml({ ...e, x: 0, y: 0, rot: 0, flipH: false, flipV: false }, { ...ctx, prefix: id });
      body = `<foreignObject x="0" y="0" width="${n2(e.w)}" height="${n2(e.h)}" overflow="visible"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${n2(e.w)}px;height:${n2(e.h)}px">${html}</div></foreignObject>`;
      ctx.usedFallback = (ctx.usedFallback || 0) + 1;
    }
  }
  return `<g transform="${tf.join(' ')}"${op}${filt}>${body}</g>`;
}

/**
 * Elements (or a whole slide) → standalone SVG document.
 * opts: { doc, slide, els (null = the slide with background and master), mediaUrl, margin, scale }
 */
export function vectorSvg({ doc, slide, els = null, mediaUrl, box, scale = 1 }) {
  const theme = doc.theme;
  const ctx = { mode: 'print', doc, theme, prefix: 'vs', mediaUrl, usedFallback: 0 };
  const defs = [];
  let content = '';
  if (!els) {
    const bg = slide?.background || doc.master?.background || doc.theme.background || { type: 'solid', color: theme.colors.bg };
    const { defs: d, paint } = svgPaint(bg, theme, 'vs-bg', mediaUrl);
    if (d) defs.push(d);
    content += `<rect width="${doc.size.w}" height="${doc.size.h}" fill="${paint === 'none' ? esc(backgroundCss(slide, doc, mediaUrl)) : paint}"/>`;
    if (!slide.hideMaster) for (const e of doc.master?.elements || []) content += elementSvg(e, ctx, defs);
    for (const e of slide.elements) content += elementSvg(e, ctx, defs);
  } else for (const e of els) content += elementSvg(e, ctx, defs);
  const W = box.w, H = box.h;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n2(W * scale)}" height="${n2(H * scale)}" viewBox="${n2(box.x)} ${n2(box.y)} ${n2(W)} ${n2(H)}">`
    + (defs.length ? `<defs>${defs.join('')}</defs>` : '') + content + '</svg>';
  return { svg, fallbacks: ctx.usedFallback };
}
