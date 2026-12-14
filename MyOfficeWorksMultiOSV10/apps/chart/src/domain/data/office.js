// The sheet's further objects and workbook tools, pure: diagram graphics, art text, signature lines, ink, embedded
// files and 3D models (how each is drawn as SVG); workbook themes (and their file part); arranging several objects
// (align, distribute, group, rotate, flip); the R1C1 reference style; the thesaurus's own word lists; the document's
// properties (docProps/core.xml) and Inspect Document; links to other workbooks. The window's side is
// src/sheet-office.js.
import { tokenize, isFormula } from './formula.js';
import { columnLetter } from './table.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r2 = (n) => Math.round(n * 100) / 100;

// ───────────────────────── themes

/** Workbook themes: 12 colours (dark 1, light 1, dark 2, light 2, accents 1–6, link, followed link) and two fonts. */
export const THEMES = {
  office: { colors: ['000000', 'FFFFFF', '44546A', 'E7E6E6', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72'], major: 'Calibri Light', minor: 'Calibri' },
  ocean: { colors: ['000000', 'FFFFFF', '17406D', 'DBEFF9', '0F6FC6', '009DD9', '0BD0D9', '10CF9B', '7CCA62', 'A5C249', '0080FF', '5EAEFF'], major: 'Georgia', minor: 'Verdana' },
  sunset: { colors: ['000000', 'FFFFFF', '4E3B30', 'FBEEC9', 'E84C22', 'FFBD47', 'B64926', 'FF8427', 'CC9900', 'B22600', 'CC9900', '666699'], major: 'Trebuchet MS', minor: 'Trebuchet MS' },
  forest: { colors: ['000000', 'FFFFFF', '2C3C1F', 'EBF0E1', '549E39', '8AB833', 'C0CF3A', '029676', '4AB5C4', '0989B1', '6B9F25', 'BA6906'], major: 'Cambria', minor: 'Cambria' },
  slate: { colors: ['000000', 'FFFFFF', '212745', 'B4DCFA', '4E67C8', '5ECCF3', 'A7EA52', '5DCEAF', 'FF8021', 'F14124', '56C7AA', '59A8D1'], major: 'Segoe UI', minor: 'Segoe UI' },
  violet: { colors: ['000000', 'FFFFFF', '373545', 'DCD8DC', '6F6F74', 'A3A1A5', 'B95D9E', '8B5BA1', '6C80BA', '46A9C3', '8E58B6', '7F6F6F'], major: 'Century Gothic', minor: 'Century Gothic' },
};
export const THEME_NAMES = Object.keys(THEMES);
/** The workbook's theme ({ name, colors, major, minor }), the default one when it has none. */
export function themeOf(book) {
  const t = book?.theme;
  const base = THEMES[t?.name] ?? THEMES.office;
  return { name: THEMES[t?.name] ? t.name : 'office', colors: Array.isArray(t?.colors) && t.colors.length === 12 ? t.colors : base.colors, major: t?.major || base.major, minor: t?.minor || base.minor };
}
/** The six accent colours as #rrggbb. */
export const accents = (theme) => (theme ?? themeOf(null)).colors.slice(4, 10).map((c) => `#${c}`);
const CLR_NAMES = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
/** xl/theme/theme1.xml of a theme. */
export function themeXml(theme) {
  const t = theme ?? themeOf(null);
  const clr = (k, i) => (i < 2 ? `<a:${k}><a:sysClr val="${i ? 'window' : 'windowText'}" lastClr="${t.colors[i]}"/></a:${k}>` : `<a:${k}><a:srgbClr val="${t.colors[i]}"/></a:${k}>`);
  const font = (f) => `<a:latin typeface="${esc(f)}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (w) => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${esc(t.name)}"><a:themeElements><a:clrScheme name="${esc(t.name)}">${CLR_NAMES.map(clr).join('')}</a:clrScheme><a:fontScheme name="${esc(t.name)}"><a:majorFont>${font(t.major)}</a:majorFont><a:minorFont>${font(t.minor)}</a:minorFont></a:fontScheme><a:fmtScheme name="${esc(t.name)}"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}
/** A theme read from a theme1.xml (null when it has no colour scheme). */
export function themeFromXml(xml) {
  const s = String(xml ?? '');
  const scheme = /<a:clrScheme\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/a:clrScheme>/.exec(s);
  if (!scheme) return null;
  const colors = CLR_NAMES.map((k) => { const m = new RegExp(`<a:${k}>[\\s\\S]*?(?:lastClr|val)="([0-9A-Fa-f]{6})"`).exec(scheme[2]); return m ? m[1].toUpperCase() : null; });
  if (colors.some((c) => !c)) return null;
  const font = (k) => new RegExp(`<a:${k}>\\s*<a:latin typeface="([^"]*)"`).exec(s)?.[1] ?? '';
  const name = Object.entries(THEMES).find(([, v]) => v.colors.join() === colors.join())?.[0] ?? 'custom';
  return { name, colors, major: font('majorFont') || 'Calibri Light', minor: font('minorFont') || 'Calibri' };
}

// ───────────────────────── diagram graphics

export const DIAGRAM_LAYOUTS = ['list', 'process', 'cycle', 'hierarchy', 'pyramid', 'venn', 'matrix', 'radial'];
/** The items of a diagram graphic: [{ text, level }] from its lines (two leading spaces or a tab per level). */
export function diagramItems(o) {
  const list = Array.isArray(o?.items) ? o.items : String(o?.text ?? '').split('\n');
  return list.map((line) => { const m = /^(\s*)(.*)$/.exec(String(line)); const lead = m[1].replace(/\t/g, '  ').length; return { text: m[2].trim(), level: Math.min(4, Math.floor(lead / 2)) }; }).filter((x) => x.text);
}
const box = (x, y, w, h, fill, text, rx = 6, size = 12) => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(Math.max(2, w))}" height="${r2(Math.max(2, h))}" rx="${rx}" fill="${fill}" stroke="#ffffff" stroke-width="1.5"/>${label(x + w / 2, y + h / 2, text, size, w)}`;
function label(x, y, text, size, width, color = '#ffffff') {
  const max = Math.max(3, Math.floor(width / (size * 0.6)));
  const t = String(text).length > max ? `${String(text).slice(0, max - 1)}…` : String(text);
  return `<text x="${r2(x)}" y="${r2(y)}" fill="${color}" font-size="${size}" text-anchor="middle" dominant-baseline="central">${esc(t)}</text>`;
}
const arrowHead = (x1, y1, x2, y2, color = '#a5a5a5') => { const a = Math.atan2(y2 - y1, x2 - x1); const p = (d, s) => `${r2(x2 - 8 * Math.cos(a + s * d))},${r2(y2 - 8 * Math.sin(a + s * d))}`; return `<line x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" stroke="${color}" stroke-width="2"/><polygon points="${r2(x2)},${r2(y2)} ${p(0.5, 1)} ${p(0.5, -1)}" fill="${color}"/>`; };
/** A diagram graphic w × h: the items laid out as its layout says, in the theme's accents. */
export function diagramSvg(o, w, h, theme = null) {
  const items = diagramItems(o);
  const colors = accents(theme);
  const col = (i) => o.color && o.style === 'mono' ? o.color : colors[i % colors.length];
  const n = Math.max(1, items.length);
  const size = Math.max(8, Math.min(14, h / 8));
  const parts = [];
  const top = items.filter((x) => x.level === 0);
  switch (DIAGRAM_LAYOUTS.includes(o.layout) ? o.layout : 'list') {
    case 'process': {
      const gap = 18; const bw = (w - gap * (n - 1)) / n; const bh = Math.min(h * 0.6, 70);
      items.forEach((x, i) => { const bx = i * (bw + gap); parts.push(box(bx, (h - bh) / 2, bw, bh, col(i), x.text, 6, size)); if (i < n - 1) parts.push(arrowHead(bx + bw + 2, h / 2, bx + bw + gap - 2, h / 2)); });
      break;
    }
    case 'cycle': {
      const cx = w / 2; const cy = h / 2; const R = Math.min(w, h) / 2 - 24; const bw = Math.min(90, R * 1.1); const bh = Math.min(40, R * 0.55);
      items.forEach((x, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; const a2 = -Math.PI / 2 + (2 * Math.PI * (i + 0.5)) / n; parts.push(`<path d="M${r2(cx + R * Math.cos(a + 0.35))},${r2(cy + R * Math.sin(a + 0.35))} A${r2(R)},${r2(R)} 0 0 1 ${r2(cx + R * Math.cos(a2 + 0.2))},${r2(cy + R * Math.sin(a2 + 0.2))}" fill="none" stroke="#a5a5a5" stroke-width="2"/>`); parts.push(box(cx + R * Math.cos(a) - bw / 2, cy + R * Math.sin(a) - bh / 2, bw, bh, col(i), x.text, bh / 2, size)); });
      break;
    }
    case 'hierarchy': {
      // Each item under the nearest one before it of a lower level; levels are rows.
      const levels = Math.max(1, ...items.map((x) => x.level + 1));
      const rows = Array.from({ length: levels }, (_, l) => items.map((x, i) => ({ ...x, i })).filter((x) => x.level === l));
      const rh = h / levels; const bh = Math.min(rh * 0.6, 44);
      const pos = new Map();
      rows.forEach((row, l) => row.forEach((x, k) => { const bw = Math.min(110, w / row.length - 10); const bx = (w / row.length) * (k + 0.5) - bw / 2; pos.set(x.i, { x: bx + bw / 2, y: l * rh + (rh - bh) / 2, bw }); }));
      items.forEach((x, i) => { if (!x.level) return; let p = i - 1; while (p >= 0 && items[p].level >= x.level) p--; if (p < 0) return; const a = pos.get(p); const b = pos.get(i); parts.push(`<path d="M${r2(a.x)},${r2(a.y + bh)} V${r2((a.y + bh + b.y) / 2)} H${r2(b.x)} V${r2(b.y)}" fill="none" stroke="#a5a5a5" stroke-width="1.5"/>`); });
      items.forEach((x, i) => { const p = pos.get(i); parts.push(box(p.x - p.bw / 2, p.y, p.bw, bh, col(x.level), x.text, 4, size)); });
      break;
    }
    case 'pyramid': {
      const lh = h / n;
      items.forEach((x, i) => { const a = (w / 2) * (i / n); const b = (w / 2) * ((i + 1) / n); const y = i * lh; parts.push(`<polygon points="${r2(w / 2 - a)},${r2(y)} ${r2(w / 2 + a)},${r2(y)} ${r2(w / 2 + b)},${r2(y + lh)} ${r2(w / 2 - b)},${r2(y + lh)}" fill="${col(i)}" stroke="#ffffff" stroke-width="1.5"/>`); parts.push(label(w / 2, y + lh / 2 + (i ? 0 : lh / 6), x.text, size, Math.max(30, b * 1.6))); });
      break;
    }
    case 'venn': {
      const R = Math.min(h * 0.38, w / (n + 1)); const cy = h / 2;
      items.forEach((x, i) => { const cx = n === 1 ? w / 2 : R + ((w - 2 * R) * i) / (n - 1); parts.push(`<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(R)}" fill="${col(i)}" fill-opacity="0.55" stroke="#ffffff" stroke-width="1.5"/>`); parts.push(label(cx, cy, x.text, size, R * 1.4, '#1f1f1f')); });
      break;
    }
    case 'matrix': {
      const k = Math.ceil(Math.sqrt(n)); const rows = Math.ceil(n / k); const bw = w / k; const bh = h / rows;
      items.forEach((x, i) => parts.push(box((i % k) * bw + 2, Math.floor(i / k) * bh + 2, bw - 4, bh - 4, col(i), x.text, 4, size)));
      break;
    }
    case 'radial': {
      const cx = w / 2; const cy = h / 2; const rest = items.slice(1); const R = Math.min(w, h) / 2 - 22; const r0 = Math.min(w, h) / 5;
      rest.forEach((x, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, rest.length); const px = cx + R * Math.cos(a) * 0.85; const py = cy + R * Math.sin(a) * 0.85; parts.push(`<line x1="${r2(cx)}" y1="${r2(cy)}" x2="${r2(px)}" y2="${r2(py)}" stroke="#a5a5a5" stroke-width="2"/>`); parts.push(`<circle cx="${r2(px)}" cy="${r2(py)}" r="${r2(r0 * 0.8)}" fill="${col(i + 1)}" stroke="#ffffff" stroke-width="1.5"/>`); parts.push(label(px, py, x.text, size, r0 * 1.5)); });
      if (items[0]) { parts.push(`<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r0)}" fill="${col(0)}" stroke="#ffffff" stroke-width="2"/>`); parts.push(label(cx, cy, items[0].text, size, r0 * 1.8)); }
      break;
    }
    default: {
      const bh = h / n;
      items.forEach((x, i) => parts.push(box(x.level * 18, i * bh + 2, w - x.level * 18, bh - 4, col(x.level ? i + 1 : i), x.text, 4, size)));
    }
  }
  return `<svg class="sx-diagram" viewBox="0 0 ${r2(w)} ${r2(h)}" width="${r2(w)}" height="${r2(h)}" font-family="${esc(theme?.minor ?? 'Calibri')}, sans-serif" data-layout="${esc(o.layout ?? 'list')}">${parts.join('')}</svg>`;
}

// ───────────────────────── art text

/** Art text presets: fill, outline, effects. */
export const ARTTEXT_STYLES = {
  fill: { fill: 'accent1' },
  outline: { fill: 'none', stroke: 'accent2', strokeWidth: 1.5 },
  gradient: { gradient: ['accent1', 'accent5'] },
  shadow: { fill: 'accent2', shadow: true },
  glow: { fill: '#ffffff', stroke: 'accent1', glow: 'accent1' },
  reflect: { fill: 'accent4', reflect: true },
  gold: { gradient: ['#f6d365', '#b8860b'], stroke: '#7a5c00', strokeWidth: 0.8 },
  neon: { fill: '#ffffff', glow: '#ff00cc', stroke: '#ff00cc', strokeWidth: 0.8 },
};
export const ARTTEXT_NAMES = Object.keys(ARTTEXT_STYLES);
/** Art text w × h in its style (the text fills the box). */
export function artTextSvg(o, w, h, theme = null) {
  const st = ARTTEXT_STYLES[o.style] ?? ARTTEXT_STYLES.fill;
  const ac = accents(theme);
  const color = (c) => (c == null ? null : /^accent\d$/.test(c) ? ac[Number(c.slice(6)) - 1] : c);
  const id = `at${String(o.id ?? 'x').replace(/[^\w]/g, '')}`;
  const lines = String(o.text ?? '').split('\n');
  const size = Math.max(8, Math.min(h / (lines.length * (st.reflect ? 1.9 : 1.25)), (w / Math.max(1, ...lines.map((l) => l.length))) * 1.7));
  const defs = [];
  let fill = color(o.color) ?? color(st.fill) ?? ac[0];
  if (st.gradient && !o.color) { defs.push(`<linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color(st.gradient[0])}"/><stop offset="1" stop-color="${color(st.gradient[1])}"/></linearGradient>`); fill = `url(#${id}g)`; }
  let filter = '';
  if (st.shadow) { defs.push(`<filter id="${id}f"><feDropShadow dx="2" dy="3" stdDeviation="1.5" flood-opacity="0.45"/></filter>`); filter = ` filter="url(#${id}f)"`; }
  if (st.glow) { defs.push(`<filter id="${id}f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" result="b"/><feFlood flood-color="${color(st.glow)}"/><feComposite in2="b" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`); filter = ` filter="url(#${id}f)"`; }
  const stroke = st.stroke ? ` stroke="${color(st.stroke)}" stroke-width="${st.strokeWidth ?? 1}"` : '';
  const font = `font-family="${esc(o.font || theme?.major || 'Impact')}, Impact, sans-serif" font-weight="bold" font-size="${r2(size)}"`;
  const lh = size * 1.15;
  const y0 = (st.reflect ? h * 0.62 : h) / 2 - ((lines.length - 1) * lh) / 2;
  const textEl = (extra = '') => `<text x="${r2(w / 2)}" text-anchor="middle" dominant-baseline="central" ${font} fill="${fill}"${stroke}${extra}>${lines.map((l, i) => `<tspan x="${r2(w / 2)}" y="${r2(y0 + i * lh)}">${esc(l)}</tspan>`).join('')}</text>`;
  let body = textEl(filter);
  if (st.reflect) {
    defs.push(`<linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.5"/><stop offset="0.6" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="${id}k"><rect x="0" y="${r2(h * 0.62)}" width="${r2(w)}" height="${r2(h)}" fill="url(#${id}m)"/></mask>`);
    body += `<g mask="url(#${id}k)"><g transform="translate(0 ${r2(2 * (y0 + ((lines.length - 1) * lh) / 2) + size * 0.55)}) scale(1 -1)">${textEl()}</g></g>`;
  }
  return `<svg class="sx-arttext" viewBox="0 0 ${r2(w)} ${r2(h)}" width="${r2(w)}" height="${r2(h)}" data-style="${esc(o.style ?? 'fill')}" overflow="visible"><defs>${defs.join('')}</defs>${body}</svg>`;
}

// ───────────────────────── signature line

/** A signature line: an X, the line, the signer's name and title under it; once signed, the signature and the date. */
export function signatureSvg(o, w, h) {
  const y = h * 0.62;
  const signed = o.signed ? (o.sigImg ? `<image href="${esc(o.sigImg)}" x="${r2(w * 0.12)}" y="${r2(y - h * 0.5)}" width="${r2(w * 0.8)}" height="${r2(h * 0.48)}" preserveAspectRatio="xMidYMax meet"/>` : `<text x="${r2(w * 0.14)}" y="${r2(y - 6)}" font-family="'Segoe Script', 'Brush Script MT', cursive" font-size="${r2(Math.min(26, h * 0.3))}" fill="#1f3864">${esc(o.signed)}</text>`) : '';
  const date = o.signedAt ? `<text x="${r2(w - 4)}" y="${r2(y - 6)}" text-anchor="end" font-size="10" fill="#595959">${esc(o.signedAt)}</text>` : '';
  return `<svg class="sx-signature" viewBox="0 0 ${r2(w)} ${r2(h)}" width="${r2(w)}" height="${r2(h)}" font-family="Calibri, sans-serif"><rect width="100%" height="100%" fill="#ffffff"/>
<text x="4" y="${r2(y - 6)}" font-size="${r2(Math.min(28, h * 0.32))}" fill="#404040">✕</text>${signed}${date}
<line x1="4" y1="${r2(y)}" x2="${r2(w - 4)}" y2="${r2(y)}" stroke="#404040" stroke-width="1.2"/>
<text x="6" y="${r2(y + 15)}" font-size="11" fill="#262626">${esc(o.signer ?? '')}</text><text x="6" y="${r2(y + 29)}" font-size="10" fill="#595959">${esc(o.signTitle ?? '')}</text></svg>`;
}

// ───────────────────────── ink (Draw)

export const INK_TOOLS = { pen: { width: 2, alpha: 1 }, pencil: { width: 1, alpha: 0.8 }, highlighter: { width: 12, alpha: 0.4 } };
export const INK_COLORS = ['#000000', '#c00000', '#0070c0', '#00b050', '#7030a0', '#ffc000', '#ffff00', '#ff66cc'];
/** A smooth path through points [x, y, x, y …]. */
export function strokePath(pts) {
  if (!pts || pts.length < 2) return '';
  if (pts.length < 6) return `M${r2(pts[0])},${r2(pts[1])} L${r2(pts[pts.length - 2])},${r2(pts[pts.length - 1])}`;
  let d = `M${r2(pts[0])},${r2(pts[1])}`;
  for (let i = 2; i < pts.length - 2; i += 2) d += ` Q${r2(pts[i])},${r2(pts[i + 1])} ${r2((pts[i] + pts[i + 2]) / 2)},${r2((pts[i + 1] + pts[i + 3]) / 2)}`;
  return `${d} L${r2(pts[pts.length - 2])},${r2(pts[pts.length - 1])}`;
}
/** Strokes drawn in sheet pixels → an ink object's box and its strokes relative to it ({ x, y, w, h, strokes }). */
export function inkFromStrokes(strokes) {
  const xs = []; const ys = [];
  for (const s of strokes) for (let i = 0; i < s.pts.length; i += 2) { xs.push(s.pts[i]); ys.push(s.pts[i + 1]); }
  if (!xs.length) return null;
  const pad = Math.max(...strokes.map((s) => s.width)) / 2 + 2;
  const x = Math.min(...xs) - pad; const y = Math.min(...ys) - pad;
  const w = Math.max(8, Math.max(...xs) + pad - x); const h = Math.max(8, Math.max(...ys) + pad - y);
  return { x, y, w, h, strokes: strokes.map((s) => ({ ...s, pts: s.pts.map((v, i) => r2(v - (i % 2 ? y : x))) })) };
}
/** An ink object w × h (its strokes are kept in its own size o.w × o.h). */
export function inkSvg(o, w, h) {
  return `<svg class="sx-ink" viewBox="0 0 ${r2(o.w)} ${r2(o.h)}" width="${r2(w)}" height="${r2(h)}" preserveAspectRatio="none">${(o.strokes ?? []).map((s) => `<path d="${strokePath(s.pts)}" fill="none" stroke="${esc(s.color ?? '#000')}" stroke-width="${s.width ?? 2}" stroke-opacity="${s.alpha ?? 1}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}</svg>`;
}
/** The index of the stroke nearest a point of the object (its own units), or -1 when none is within `reach`. */
export function strokeAt(o, x, y, reach = 6) {
  let best = -1; let dist = Infinity;
  (o.strokes ?? []).forEach((s, k) => { for (let i = 0; i < s.pts.length; i += 2) { const d = Math.hypot(s.pts[i] - x, s.pts[i + 1] - y) - (s.width ?? 2) / 2; if (d < dist) { dist = d; best = k; } } });
  return dist <= reach ? best : -1;
}

// ───────────────────────── embedded files (Insert › Object)

const FILE_GLYPHS = [[/\.(xlsx?|xlsm|ods|csv)$/i, '#217346', 'X'], [/\.(docx?|odt|rtf)$/i, '#2b579a', 'W'], [/\.(pptx?|odp)$/i, '#d24726', 'P'], [/\.pdf$/i, '#c00000', 'PDF'], [/\.(zip|7z|rar)$/i, '#7f6000', 'ZIP'], [/\.(png|jpe?g|gif|bmp|svg|webp)$/i, '#7030a0', 'IMG'], [/\.(txt|md|json|xml)$/i, '#595959', 'TXT']];
/** An embedded file shown as an icon with its name. */
export function fileSvg(o, w, h) {
  const name = String(o.fileName ?? 'file');
  const [, color, tag] = FILE_GLYPHS.find(([re]) => re.test(name)) ?? [null, '#404040', name.split('.').pop()?.slice(0, 4).toUpperCase() || '?'];
  const s = Math.min(w, h - 16) * 0.8;
  const x = (w - s * 0.78) / 2; const y = 4;
  return `<svg class="sx-fileobj" viewBox="0 0 ${r2(w)} ${r2(h)}" width="${r2(w)}" height="${r2(h)}" font-family="Calibri, sans-serif"><path d="M${r2(x)},${r2(y)} h${r2(s * 0.55)} l${r2(s * 0.23)},${r2(s * 0.23)} v${r2(s * 0.77)} h${r2(-s * 0.78)} z" fill="#ffffff" stroke="#8c8c8c"/><rect x="${r2(x - 3)}" y="${r2(y + s * 0.42)}" width="${r2(s * 0.62)}" height="${r2(s * 0.32)}" rx="2" fill="${color}"/><text x="${r2(x - 3 + s * 0.31)}" y="${r2(y + s * 0.58)}" fill="#fff" font-size="${r2(Math.max(7, s * 0.17))}" font-weight="bold" text-anchor="middle" dominant-baseline="central">${esc(tag)}</text><text x="${r2(w / 2)}" y="${r2(h - 4)}" font-size="11" text-anchor="middle" fill="#262626">${esc(name.length > 28 ? `${name.slice(0, 26)}…` : name)}</text></svg>`;
}
/** The bytes of a data URL (null when it is not one). */
export function dataUrlBytes(url) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(String(url ?? ''));
  if (!m) return null;
  if (!m[2]) return { mime: m[1], bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
  const bin = atob(m[3]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { mime: m[1] || 'application/octet-stream', bytes };
}

// ───────────────────────── 3D models

const MAX_FACES = 6000;
/** A 3D model file (OBJ, or STL text or binary) → a mesh { v: [x, y, z …] in −1…1, f: [a, b, c …] }; null when unreadable. */
export function parseModel(bytes, name = '') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = () => new TextDecoder().decode(u8);
  let v = []; let f = [];
  if (/\.stl$/i.test(name) || (!/\.obj$/i.test(name) && u8.length > 84)) {
    const head = new TextDecoder().decode(u8.slice(0, 80));
    const count = u8.length >= 84 ? new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(80, true) : -1;
    if (count >= 0 && 84 + count * 50 === u8.length) {
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      for (let i = 0; i < count; i++) { const at = 84 + i * 50 + 12; for (let k = 0; k < 9; k++) v.push(dv.getFloat32(at + k * 4, true)); f.push(i * 3, i * 3 + 1, i * 3 + 2); }
    } else if (/^\s*solid/i.test(head)) {
      const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m;
      const s = text();
      while ((m = re.exec(s))) v.push(Number(m[1]), Number(m[2]), Number(m[3]));
      for (let i = 0; i + 2 < v.length / 3; i += 3) f.push(i, i + 1, i + 2);
    }
  }
  if (!f.length) {
    const s = text();
    for (const line of s.split(/\r?\n/)) {
      const p = line.trim().split(/\s+/);
      if (p[0] === 'v' && p.length >= 4) v.push(Number(p[1]), Number(p[2]), Number(p[3]));
      else if (p[0] === 'f' && p.length >= 4) {
        const n = v.length / 3;
        const ids = p.slice(1).map((x) => { const k = parseInt(x, 10); return k < 0 ? n + k : k - 1; });
        for (let k = 1; k + 1 < ids.length; k++) f.push(ids[0], ids[k], ids[k + 1]);
      }
    }
  }
  if (!f.length || v.some((x) => !Number.isFinite(x))) return null;
  // Fewer faces for a large model (every k-th), the points fitted into −1…1.
  if (f.length / 3 > MAX_FACES) { const k = Math.ceil(f.length / 3 / MAX_FACES); const g = []; for (let i = 0; i < f.length; i += 3 * k) g.push(f[i], f[i + 1], f[i + 2]); f = g; }
  const used = [...new Set(f)].sort((a, b) => a - b);
  const map = new Map(used.map((x, i) => [x, i]));
  if (used.some((x) => x < 0 || x * 3 + 2 >= v.length)) return null;
  const pts = used.flatMap((x) => [v[x * 3], v[x * 3 + 1], v[x * 3 + 2]]);
  const lo = [0, 1, 2].map((k) => Math.min(...pts.filter((_, i) => i % 3 === k)));
  const hi = [0, 1, 2].map((k) => Math.max(...pts.filter((_, i) => i % 3 === k)));
  const mid = lo.map((a, k) => (a + hi[k]) / 2);
  const span = Math.max(...hi.map((b, k) => b - lo[k])) / 2 || 1;
  v = pts.map((x, i) => Math.round(((x - mid[i % 3]) / span) * 1e4) / 1e4);
  f = f.map((x) => map.get(x));
  return { v, f };
}
/** A 3D model w × h as seen from (yaw, pitch) degrees, its faces shaded by a light from the viewer. */
export function modelSvg(o, w, h) {
  const mesh = o.mesh;
  if (!mesh?.v?.length) return `<svg viewBox="0 0 ${r2(w)} ${r2(h)}" width="${r2(w)}" height="${r2(h)}"></svg>`;
  const yaw = ((o.yaw ?? 30) * Math.PI) / 180; const pitch = ((o.pitch ?? 20) * Math.PI) / 180;
  const cy = Math.cos(yaw); const sy = Math.sin(yaw); const cp = Math.cos(pitch); const sp = Math.sin(pitch);
  const s = Math.min(w, h) * 0.42;
  const P = [];
  for (let i = 0; i < mesh.v.length; i += 3) {
    const x = mesh.v[i]; const y = mesh.v[i + 1]; const z = mesh.v[i + 2];
    const x1 = x * cy + z * sy; const z1 = -x * sy + z * cy;
    const y2 = y * cp - z1 * sp; const z2 = y * sp + z1 * cp;
    P.push([w / 2 + x1 * s, h / 2 - y2 * s, z2]);
  }
  const base = o.color ?? '#4472c4';
  const rgb = [1, 3, 5].map((k) => parseInt(base.slice(k, k + 2), 16) || 0);
  const faces = [];
  for (let i = 0; i < mesh.f.length; i += 3) {
    const a = P[mesh.f[i]]; const b = P[mesh.f[i + 1]]; const c = P[mesh.f[i + 2]];
    if (!a || !b || !c) continue;
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2]; const vx = c[0] - a[0]; const vy = c[1] - a[1]; const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const light = 0.35 + 0.65 * Math.abs(nz / len);
    faces.push({ z: (a[2] + b[2] + c[2]) / 3, d: `${r2(a[0])},${r2(a[1])} ${r2(b[0])},${r2(b[1])} ${r2(c[0])},${r2(c[1])}`, color: `rgb(${rgb.map((x) => Math.round(x * light)).join(',')})` });
  }
  faces.sort((p, q) => p.z - q.z);
  return `<svg class="sx-model3d" viewBox="0 0 ${r2(w)} ${r2(h)}" width="${r2(w)}" height="${r2(h)}">${faces.map((x) => `<polygon points="${x.d}" fill="${x.color}" stroke="${x.color}" stroke-width="0.3"/>`).join('')}</svg>`;
}

// ───────────────────────── several objects: align, distribute, group, rotate, flip

/**
 * Aligns objects to the first's edge or middle, or spreads three or more evenly (`how`: left, center, right, top,
 * middle, bottom, distributeH, distributeV). `at(o)` gives an object's { x, y } in sheet pixels and `place(x, y)`
 * the anchor { r, c, dx, dy } of a point. Returns the moved objects (only those that changed), by id.
 */
export function arrangeObjects(objects, ids, how, at, place) {
  const list = objects.filter((o) => ids.includes(o.id)).map((o) => ({ o, ...at(o) }));
  if (list.length < 2) return {};
  const out = {};
  const put = (x, o, nx, ny) => { const p = place(Math.max(0, nx), Math.max(0, ny)); if (p.r !== o.r || p.c !== o.c || p.dx !== o.dx || p.dy !== o.dy) out[o.id] = { ...o, ...p }; };
  const minX = Math.min(...list.map((x) => x.x)); const maxX = Math.max(...list.map((x) => x.x + x.o.w));
  const minY = Math.min(...list.map((x) => x.y)); const maxY = Math.max(...list.map((x) => x.y + x.o.h));
  for (const x of list) {
    if (how === 'left') put(x, x.o, minX, x.y);
    if (how === 'right') put(x, x.o, maxX - x.o.w, x.y);
    if (how === 'center') put(x, x.o, (minX + maxX) / 2 - x.o.w / 2, x.y);
    if (how === 'top') put(x, x.o, x.x, minY);
    if (how === 'bottom') put(x, x.o, x.x, maxY - x.o.h);
    if (how === 'middle') put(x, x.o, x.x, (minY + maxY) / 2 - x.o.h / 2);
  }
  if ((how === 'distributeH' || how === 'distributeV') && list.length >= 3) {
    const h = how === 'distributeH';
    const sorted = [...list].sort((a, b) => (h ? a.x - b.x : a.y - b.y));
    const total = sorted.reduce((s, x) => s + (h ? x.o.w : x.o.h), 0);
    const gap = ((h ? maxX - minX : maxY - minY) - total) / (sorted.length - 1);
    let pos = h ? minX : minY;
    for (const x of sorted) { if (h) put(x, x.o, pos, x.y); else put(x, x.o, x.x, pos); pos += (h ? x.o.w : x.o.h) + gap; }
  }
  return out;
}
/** The objects of a group, or the object alone. */
export const groupOf = (objects, o) => (o?.grp ? objects.filter((x) => x.grp === o.grp) : o ? [o] : []);
/** A rotation in degrees kept in 0…359. */
export const turn = (deg, by) => ((Math.round((Number(deg) || 0) + by) % 360) + 360) % 360;
/** The CSS transform of an object's rotation and flips ('' when none). */
export function objectTransform(o) {
  const parts = [];
  if (o.rot) parts.push(`rotate(${o.rot}deg)`);
  if (o.flipH) parts.push('scaleX(-1)');
  if (o.flipV) parts.push('scaleY(-1)');
  return parts.join(' ');
}

// ───────────────────────── R1C1 reference style

const rc = (n, abs, here, letter) => (abs ? `${letter}${n + 1}` : n === here ? letter : `${letter}[${n - here}]`);
/** A formula in R1C1 notation as seen from cell (r, c) (0-based, as the sheet keeps them). */
export function toR1C1(formula, r, c) {
  if (!isFormula(formula)) return formula;
  let tokens;
  try { tokens = tokenize(formula.slice(1)); } catch { return formula; }
  const cell = (p) => `${rc(p.r, p.ar, r, 'R')}${rc(p.c, p.ac, c, 'C')}`;
  return `=${tokens.map((tk) => {
    const pre = tk.prefix ?? '';
    if (tk.t === 'ref') return `${pre}${cell(tk)}${tk.spill ? '#' : ''}`;
    if (tk.t === 'range') return `${pre}${cell(tk.a)}:${cell(tk.b)}`;
    if (tk.t === 'cols') return `${pre}${rc(tk.a.c, tk.a.ac, c, 'C')}:${rc(tk.b.c, tk.b.ac, c, 'C')}`;
    if (tk.t === 'rows') return `${pre}${rc(tk.a.r, tk.a.ar, r, 'R')}:${rc(tk.b.r, tk.b.ar, r, 'R')}`;
    return tk.s;
  }).join('')}`;
}
const PART = String.raw`(\[-?\d+\]|\d+)?`;
const RC_RE = new RegExp(String.raw`(?<![A-Za-z0-9_.\]])(?:R${PART}C${PART}(?::R${PART}C${PART})?|R${PART}:R${PART}|C${PART}:C${PART})(?![A-Za-z0-9_(])`, 'gi');
/** R1C1 text typed in cell (r, c) → the formula in A1 notation (text in quotes is left alone). */
export function fromR1C1(text, r, c) {
  if (!isFormula(text)) return text;
  const one = (x, here) => (x == null ? { n: here, abs: false } : x[0] === '[' ? { n: here + Number(x.slice(1, -1)), abs: false } : { n: Number(x) - 1, abs: true });
  const A = (row, col) => `${col.abs ? '$' : ''}${columnLetter(Math.max(0, col.n))}${row.abs ? '$' : ''}${Math.max(0, row.n) + 1}`;
  return text.split(/("(?:[^"]|"")*")/).map((part, i) => (i % 2 ? part : part.replace(RC_RE, (m, r1, c1, r2_, c2, ra, rb, ca, cb) => {
    if (ra !== undefined || rb !== undefined || /^R[^C]*:R/i.test(m)) { const a = one(ra, r); const b = one(rb, r); return `${a.abs ? '$' : ''}${a.n + 1}:${b.abs ? '$' : ''}${b.n + 1}`; }
    if (/^C/i.test(m)) { const a = one(ca, c); const b = one(cb, c); return `${a.abs ? '$' : ''}${columnLetter(a.n)}:${b.abs ? '$' : ''}${columnLetter(b.n)}`; }
    const first = A(one(r1, r), one(c1, c));
    return m.includes(':') ? `${first}:${A(one(r2_, r), one(c2, c))}` : first;
  }))).join('');
}
/** A cell's address in R1C1 (R3C2). */
export const r1c1Address = (r, c) => `R${r + 1}C${c + 1}`;

// ───────────────────────── thesaurus (the built-in word lists; the window asks the web for more)

const SYN_EN = [
  ['big', 'large', 'huge', 'great', 'vast', 'major'], ['small', 'little', 'tiny', 'minor', 'slight'], ['good', 'fine', 'excellent', 'great', 'positive'], ['bad', 'poor', 'negative', 'inferior'],
  ['increase', 'rise', 'grow', 'gain', 'expand'], ['decrease', 'fall', 'drop', 'decline', 'reduce'], ['fast', 'quick', 'rapid', 'swift'], ['slow', 'gradual', 'sluggish'],
  ['total', 'sum', 'whole', 'aggregate'], ['average', 'mean', 'typical', 'normal'], ['sales', 'revenue', 'turnover', 'income'], ['cost', 'expense', 'price', 'charge'],
  ['profit', 'gain', 'earnings', 'return'], ['loss', 'deficit', 'shortfall'], ['high', 'tall', 'elevated', 'top'], ['low', 'short', 'reduced', 'bottom'], ['start', 'begin', 'open', 'launch'],
  ['end', 'finish', 'close', 'complete'], ['show', 'display', 'present', 'reveal'], ['change', 'alter', 'modify', 'adjust'], ['important', 'key', 'significant', 'essential', 'main'],
  ['new', 'recent', 'fresh', 'modern'], ['old', 'previous', 'former', 'past'], ['result', 'outcome', 'effect', 'consequence'], ['plan', 'scheme', 'strategy', 'design'],
  ['goal', 'target', 'aim', 'objective'], ['report', 'account', 'statement', 'summary'], ['customer', 'client', 'buyer', 'purchaser'], ['company', 'firm', 'business', 'enterprise'],
];
const SYN_KO = [
  ['매출', '판매액', '수익', '판매'], ['비용', '경비', '지출', '원가'], ['이익', '수익', '이윤', '흑자'], ['손실', '손해', '적자'], ['증가', '상승', '확대', '성장'], ['감소', '하락', '축소', '저하'],
  ['합계', '총계', '총합', '전체'], ['평균', '보통', '중간값'], ['목표', '목적', '지향점'], ['계획', '설계', '방안', '전략'], ['결과', '성과', '결말', '효과'], ['보고서', '리포트', '보고', '요약'],
  ['고객', '손님', '구매자', '거래처'], ['회사', '기업', '업체', '법인'], ['중요', '핵심', '주요', '긴요'], ['빠른', '신속한', '재빠른'], ['느린', '더딘', '완만한'], ['시작', '개시', '출발', '착수'],
  ['종료', '마감', '완료', '끝'], ['변경', '수정', '조정', '변화'], ['새로운', '신규', '최신'], ['이전', '과거', '종전'], ['크다', '거대하다', '방대하다'], ['작다', '적다', '미세하다'],
];
/** Words of like meaning from the built-in lists (the word itself left out). */
export function synonymsOf(word) {
  const w = String(word ?? '').trim().toLowerCase();
  if (!w) return [];
  const out = new Set();
  for (const set of [...SYN_EN, ...SYN_KO]) if (set.includes(w)) for (const x of set) if (x !== w) out.add(x);
  return [...out];
}
/** The address that gives words of like meaning for an English word (a keyless word service), or null. */
export const synonymUrl = (word) => (/^[a-z][a-z' -]{0,40}$/i.test(String(word ?? '').trim()) ? `https://api.datamuse.com/words?rel_syn=${encodeURIComponent(String(word).trim().toLowerCase())}&max=20` : null);
/** The web answer's words. */
export function synonymsFromAnswer(text) {
  try { const list = JSON.parse(text); return Array.isArray(list) ? list.map((x) => x?.word).filter((x) => typeof x === 'string') : []; } catch { return []; }
}

// ───────────────────────── document properties, Inspect Document

export const PROP_KEYS = ['title', 'subject', 'creator', 'keywords', 'category', 'description', 'lastModifiedBy', 'status'];
const CORE_TAGS = { title: 'dc:title', subject: 'dc:subject', creator: 'dc:creator', keywords: 'cp:keywords', category: 'cp:category', description: 'dc:description', lastModifiedBy: 'cp:lastModifiedBy', status: 'cp:contentStatus' };
/** docProps/core.xml of the workbook's properties ({ title, … created, modified as ISO times }). */
export function corePropsXml(props = {}, now = new Date().toISOString()) {
  const p = props ?? {};
  const time = (k, v) => `<dcterms:${k} xsi:type="dcterms:W3CDTF">${esc(String(v).replace(/\.\d+Z$/, 'Z'))}</dcterms:${k}>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${PROP_KEYS.filter((k) => p[k]).map((k) => `<${CORE_TAGS[k]}>${esc(p[k])}</${CORE_TAGS[k]}>`).join('')}${time('created', p.created ?? now)}${time('modified', now)}</cp:coreProperties>`;
}
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** The properties of a docProps/core.xml. */
export function readCoreProps(xml) {
  const s = String(xml ?? '');
  const out = {};
  for (const k of PROP_KEYS) { const m = new RegExp(`<${CORE_TAGS[k]}(?:\\s[^>]*)?>([\\s\\S]*?)</${CORE_TAGS[k]}>`).exec(s); if (m && m[1].trim()) out[k] = unesc(m[1]); }
  for (const k of ['created', 'modified']) { const m = new RegExp(`<dcterms:${k}[^>]*>([^<]*)</dcterms:${k}>`).exec(s); if (m) out[k] = m[1]; }
  return out;
}
/**
 * What a workbook holds that its author may not want to pass on: [{ kind, count }] for comments and notes,
 * properties and personal information, hidden sheets, rows and columns, hidden objects, links to other
 * workbooks, macros, custom XML (this program's own parts). `sheets` [{ name, sheet, formulas, hidden }].
 */
export function inspectDocument(book, sheets) {
  const found = [];
  const add = (kind, count) => { if (count) found.push({ kind, count }); };
  let notes = 0; let threads = 0; let rows = 0; let cols = 0; let objs = 0; let links = 0; let hiddenSheets = 0;
  for (const x of sheets ?? []) {
    const s = x.sheet ?? {};
    notes += Object.keys(s.notes ?? {}).length; threads += Object.keys(s.threads ?? {}).length;
    rows += (s.hiddenRows ?? []).length; cols += (s.hiddenCols ?? []).length;
    objs += (s.objects ?? []).filter((o) => o.hidden).length;
    links += Object.values(s.formulas ?? x.formulas ?? {}).filter((f) => /\[[^\]@#]+\.[a-z]{2,4}\]/i.test(f)).length;
    if (x.hidden) hiddenSheets++;
  }
  add('comments', notes + threads);
  add('properties', Object.keys(book?.props ?? {}).filter((k) => PROP_KEYS.includes(k) && book.props[k]).length);
  add('hiddenSheets', hiddenSheets);
  add('hiddenRowsCols', rows + cols);
  add('hiddenObjects', objs);
  add('links', links);
  add('macros', book?.macros?.trim() ? 1 : 0);
  add('changes', book?.changes?.log?.length ?? 0);
  return found;
}

// ───────────────────────── links to other workbooks

const LINK_RE = /(?:'\[([^\]]+)\]((?:[^']|'')+)'|\[([^\]@#]+\.[A-Za-z]{2,5})\]([^!'[\]():,;\s]+))!/g;
/** The other workbooks a sheet's formulas read ({ "Book.xlsx": Set of sheet names }). */
export function linkedBooks(formulas) {
  const out = new Map();
  for (const f of Object.values(formulas ?? {})) {
    if (!isFormula(f)) continue;
    for (const m of String(f).matchAll(LINK_RE)) { const file = m[1] ?? m[3]; const sheet = (m[2] ?? m[4]).replace(/''/g, "'"); if (!out.has(file)) out.set(file, new Set()); out.get(file).add(sheet); }
  }
  return out;
}
/** The values kept for linked workbooks as the formula engine reads them: { "[BOOK.XLSX]SHEET1": rows }. */
export function linkRows(links) {
  const out = {};
  for (const l of links ?? []) for (const [sheet, rows] of Object.entries(l.sheets ?? {})) out[`[${l.file}]${sheet}`.toUpperCase()] = rows;
  return out;
}
/** Formulas reading a workbook: `[old]` names turned to `[new]` (Change Source). */
export function relinkFormula(formula, from, to) {
  if (!isFormula(formula)) return formula;
  const esc2 = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return formula.replace(new RegExp(`\\[${esc2}\\]`, 'gi'), `[${to}]`);
}
/** The file format's own form of a link in a file: `[n]Sheet!A1` for the n-th linked workbook; and back. */
export function linkFormulaForFile(formula, files) {
  if (!isFormula(formula) || !files.length) return formula;
  return formula.replace(/\[([^\]@#]+\.[A-Za-z]{2,5})\]/g, (m, file) => { const i = files.findIndex((f) => f.toLowerCase() === file.toLowerCase()); return i < 0 ? m : `[${i + 1}]`; });
}
export function linkFormulaFromFile(formula, files) {
  if (!isFormula(formula) || !files.length) return formula;
  return formula.replace(/\[(\d+)\](?=[^\]!]*!|'?[^']*'!)/g, (m, n) => (files[Number(n) - 1] ? `[${files[Number(n) - 1]}]` : m));
}
/** xl/externalLinks/externalLinkN.xml for a linked workbook (its kept values as the cached data). */
export function externalLinkXml(link) {
  const sheets = Object.keys(link.sheets ?? {});
  const cell = (v, r, c) => (v == null || v === '' ? '' : typeof v === 'number' ? `<cell r="${columnLetter(c)}${r + 1}"><v>${v}</v></cell>` : `<cell r="${columnLetter(c)}${r + 1}" t="str"><v>${esc(v)}</v></cell>`);
  const data = sheets.map((s, i) => `<sheetData sheetId="${i}">${(link.sheets[s] ?? []).map((row, r) => { const cs = (row ?? []).map((v, c) => cell(v, r, c)).join(''); return cs ? `<row r="${r + 1}">${cs}</row>` : ''; }).join('')}</sheetData>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><externalBook r:id="rId1"><sheetNames>${sheets.map((s) => `<sheetName val="${esc(s)}"/>`).join('')}</sheetNames><sheetDataSet>${data}</sheetDataSet></externalBook></externalLink>`;
}
/** A linked workbook from its externalLinkN.xml and the file name its relationship points at. */
export function externalLinkFromXml(xml, file) {
  const s = String(xml ?? '');
  const names = [...s.matchAll(/<sheetName val="([^"]*)"/g)].map((m) => unesc(m[1]));
  const sheets = Object.fromEntries(names.map((n) => [n, []]));
  for (const m of s.matchAll(/<sheetData sheetId="(\d+)"[^>]*>([\s\S]*?)<\/sheetData>/g)) {
    const rows = [];
    for (const cm of m[2].matchAll(/<cell r="([A-Z]+)(\d+)"([^>]*)>\s*<v>([\s\S]*?)<\/v>/g)) {
      const c = [...cm[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1; const r = Number(cm[2]) - 1;
      (rows[r] ??= [])[c] = /t="(str|s|e)"/.test(cm[3]) ? unesc(cm[4]) : /t="b"/.test(cm[3]) ? cm[4] === '1' : Number(cm[4]);
    }
    const name = names[Number(m[1])];
    if (name != null) sheets[name] = Array.from(rows, (row) => Array.from(row ?? [], (v) => v ?? null));
  }
  return { file: String(file).split(/[\\/]/).pop(), sheets };
}
