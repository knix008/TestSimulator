// What tables of the HWP family have beyond the plain ones, as the core draws it (docscore/src/tablefx.rs,
// the same names): where a table stands on the page, lines of more kinds than CSS has, lines through a
// cell, fills that go over from colour to colour, pictures behind a cell, areas of cells with a look of
// their own. No DOM is needed here: everything is text made from the kept JSON.
const round = (v) => Math.round(v * 100) / 100;
const pt = (v) => `${round(v)}pt`;

/** Width, style and colour of a line ("1pt dashed #ff0000"), or null. */
export function lineParts(line) {
  if (!line || line === 'none' || line === 'hidden') return null;
  const w = /([\d.]+)pt/.exec(line);
  if (w && !Number(w[1])) return null;
  return { width: w ? Number(w[1]) : 0.5, style: /dashed|dotted|double/.exec(line)?.[0] ?? 'solid', color: /#[0-9a-f]{6}/i.exec(line)?.[0].toLowerCase() ?? '#000000' };
}

export const encoded = (svg) => `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E')}")`;
const ink = (color) => color.replace('#', '%23');

/** How a picture lies behind a cell: [repeat, position, size]. */
export const PICTURE_MODES = {
  '': ['no-repeat', '0 0', '100% 100%'],
  tile: ['repeat', '0 0', 'auto'],
  'tile-top': ['repeat-x', '0 0', 'auto'],
  'tile-bottom': ['repeat-x', '0 100%', 'auto'],
  'tile-left': ['repeat-y', '0 0', 'auto'],
  'tile-right': ['repeat-y', '100% 0', 'auto'],
  center: ['no-repeat', '50% 50%', 'auto'],
  'center-top': ['no-repeat', '50% 0', 'auto'],
  'center-bottom': ['no-repeat', '50% 100%', 'auto'],
  left: ['no-repeat', '0 50%', 'auto'],
  'left-top': ['no-repeat', '0 0', 'auto'],
  'left-bottom': ['no-repeat', '0 100%', 'auto'],
  right: ['no-repeat', '100% 50%', 'auto'],
  'right-top': ['no-repeat', '100% 0', 'auto'],
  'right-bottom': ['no-repeat', '100% 100%', 'auto'],
  zoom: ['no-repeat', '50% 50%', 'contain'],
};

/** The finer kinds of line, each with the nearest of the four of CSS. */
export const KINDS = {
  'dash-dot': 'dashed', 'dash-dot-dot': 'dashed', 'long-dash': 'dashed', circle: 'dotted',
  'thin-thick': 'double', 'thick-thin': 'double', 'thin-thick-thin': 'double', wave: 'solid', 'double-wave': 'double',
  raised: 'solid', sunken: 'solid', 'raised-thin': 'solid', 'sunken-thin': 'solid',
};

export function gradientCss(g) {
  if (!g?.colors?.length) return '';
  const colors = g.colors.length === 1 ? [g.colors[0], g.colors[0]] : g.colors;
  const last = colors.length - 1;
  const stop = (i) => g.stops?.[i] ?? (i / last) * 100;
  const list = colors.map((c, i) => `${c} ${round(stop(i))}%`).join(',');
  const at = `${round(g.cx ?? 0)}% ${round(g.cy ?? 0)}%`;
  if (g.kind === 'radial' || g.kind === 'square') return `radial-gradient(${g.kind === 'square' ? 'ellipse' : 'circle'} farthest-side at ${at},${colors.map((c, i) => `${c} ${round(100 - stop(i))}%`).reverse().join(',')})`;
  if (g.kind === 'cone') return `conic-gradient(from ${round(g.angle ?? 0)}deg at ${at},${list})`;
  return `linear-gradient(${round(180 - (g.angle ?? 0))}deg,${list})`;
}

/** The lines through a cell's middle and corners: [border, path over a 100 × 100 box]. */
export const crossPaths = (x) => [
  [x.diagonalDown, x.bent ? 'M0 0L40 50H60L100 100' : 'M0 0L100 100'],
  [x.diagonalUp, x.bent ? 'M0 100L40 50H60L100 0' : 'M0 100L100 0'],
  [x.middleH, 'M0 50H100'],
  [x.middleV, 'M50 0V100'],
].filter(([border]) => lineParts(border));
export function crossLines(x) {
  return crossPaths(x).map(([border, path]) => {
    const p = lineParts(border);
    const dash = { dashed: " stroke-dasharray='4 3'", dotted: " stroke-dasharray='1 2'" }[p.style] ?? '';
    return `<path d='${path}' fill='none' stroke='${ink(p.color)}' stroke-width='${round(p.width)}pt'${dash} vector-effect='non-scaling-stroke'/>`;
  }).join('');
}

// ───────────────────────── lines of finer kinds

/** A colour nearer to white (`by` > 0) or to black. */
function shade(color, by) {
  const n = parseInt(color.slice(1), 16);
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(by > 0 ? v + (255 - v) * by : v * (1 + by)).toString(16).padStart(2, '0')).join('')}`;
}
const DASHES = { 'dash-dot': [15, 4.5, 1.5, 4.5], 'dash-dot-dot': [15, 4.5, 1.5, 4.5, 1.5, 4.5], 'long-dash': [15, 4.5], circle: [0, 2.25] };
/**
 * One side's line of a finer kind as SVG parts: along the top (or, `down`, the left) edge of its box, or the
 * opposite one (`far`). `w`: how wide it is (px).
 */
function kindLine(kind, w, color, down, far, id) {
  const sign = far ? -1 : 1;
  // `from` … `from + thick`, as parts of the width from the top (left) of the line.
  const along = (from, thick, paint, more = '') => {
    const at = round((far ? from + thick / 2 - 1 : from + thick / 2) * w);
    const places = down ? `x1='${at}' y1='0' x2='${at}' y2='100%25'` : `x1='0' y1='${at}' x2='100%25' y2='${at}'`;
    return `<line ${places} stroke='${ink(paint)}' stroke-width='${round(thick * w)}'${more}/>`;
  };
  let parts;
  if (DASHES[kind]) parts = along(0, 1, color, ` stroke-dasharray='${DASHES[kind].map((v) => round(v * w)).join(' ')}'${kind === 'circle' ? " stroke-linecap='round'" : ''}`);
  else if (kind === 'thin-thick') parts = along(0, 0.2, color) + along(0.6, 0.4, color);
  else if (kind === 'thick-thin') parts = along(0, 0.4, color) + along(0.8, 0.2, color);
  else if (kind === 'thin-thick-thin') parts = along(0, 0.2, color) + along(0.35, 0.3, color) + along(0.8, 0.2, color);
  else if (kind === 'wave' || kind === 'double-wave') {
    const n = kind === 'wave' ? 1 : 2;
    const h = round(w / n);
    const step = round(Math.max(2, h * 1.5));
    const zig = down ? `M${round(h * 0.2)} 0L${round(h * 0.8)} ${round(step / 2)}L${round(h * 0.2)} ${step}` : `M0 ${round(h * 0.8)}L${round(step / 2)} ${round(h * 0.2)}L${step} ${round(h * 0.8)}`;
    parts = `<pattern id='${id}' width='${down ? h : step}' height='${down ? step : h}' patternUnits='userSpaceOnUse'><path d='${zig}' fill='none' stroke='${ink(color)}' stroke-width='${round(Math.max(0.6, h / 4))}'/></pattern>`
      + `<rect x='${down && far ? -w : 0}' y='${!down && far ? -w : 0}' width='${down ? w : '100%25'}' height='${down ? '100%25' : w}' fill='url(%23${id})'/>`;
  } else {
    // 3D ones: the light side and the dark one.
    const [light, dark] = [shade(color, 0.65), shade(color, -0.35)];
    const raised = kind.startsWith('raised');
    parts = along(0, 0.5, raised ? light : dark) + along(0.5, 0.5, raised ? dark : light);
  }
  return sign < 0 ? `<svg ${down ? 'x' : 'y'}='100%25' width='100%25' height='100%25' overflow='visible'>${parts}</svg>` : parts;
}
const SIDES = ['top', 'right', 'bottom', 'left'];
/**
 * The finer lines of a cell whose sides are `borders` (CSS texts): { image, inset, sides } — drawn over the
 * cell, its own lines not shown there — or null. (`data-kinds` in the style sheets.)
 */
export function kindsLook(x, borders) {
  const sides = [];
  const inset = [];
  let svg = '';
  SIDES.forEach((side, i) => {
    const p = lineParts(borders[i]);
    inset.push(p ? -round(p.width) : 0);
    const kind = x.kinds?.[i];
    if (!p || KINDS[kind] !== p.style) return;
    sides.push(side);
    svg += kindLine(kind, round((p.width * 4) / 3), p.color, i % 2 === 1, i === 1 || i === 2, side[0]);
  });
  if (!sides.length) return null;
  return { image: encoded(`<svg xmlns='http://www.w3.org/2000/svg'>${svg}</svg>`), inset: inset.map((v) => (v ? `${v}pt` : '0')).join(' '), sides: sides.join(' ') };
}

// ───────────────────────── areas of cells

/** The images of the areas of a table, the first on top: [{ image, size, repeat, position }]. `xs`, `ys`: where its columns and rows begin, and the end (0 … 1). */
export function zoneLayers(zones, xs, ys, cellLayers) {
  const out = [];
  for (const zone of zones ?? []) {
    const [r0, c0, r1, c1] = zone.at ?? [];
    const [x0, x1, y0, y1] = [xs[c0], xs[Math.min(c1 + 1, xs.length - 1)], ys[r0], ys[Math.min(r1 + 1, ys.length - 1)]];
    if (!(x1 > x0 && y1 > y0)) continue;
    const part = (from, size) => (size >= 0.9999 ? 0 : round((from / (1 - size)) * 10000) / 100);
    const position = `${part(x0, x1 - x0)}% ${part(y0, y1 - y0)}%`;
    const size = `${round((x1 - x0) * 100)}% ${round((y1 - y0) * 100)}%`;
    const line = (border, path) => { const p = lineParts(border); return p ? `<path d='${path}' fill='none' stroke='${ink(p.color)}' stroke-width='${round(p.width * 2)}pt'${{ dashed: " stroke-dasharray='6 4'", dotted: " stroke-dasharray='2 3'" }[p.style] ?? ''} vector-effect='non-scaling-stroke'/>` : ''; };
    const [t, r, b, l] = zone.borders ?? [];
    const edges = line(t, 'M0 0H100') + line(r, 'M100 0V100') + line(b, 'M0 100H100') + line(l, 'M0 0V100') + crossLines(zone.x ?? {});
    const svg = (inner) => encoded(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'>${inner}</svg>`);
    if (edges) out.push({ image: svg(edges), size, position, repeat: 'no-repeat' });
    const [fill] = cellLayers(zone.x ?? {});
    if (fill) out.push({ image: fill.image, size, position, repeat: 'no-repeat' });
    if (zone.color) out.push({ image: svg(`<rect width='100' height='100' fill='${ink(zone.color)}'/>`), size, position, repeat: 'no-repeat' });
  }
  return out;
}

// ───────────────────────── where it stands

export const CAPTION_WIDTH = 85;
const EMPTY = (x) => !x || !Object.keys(x).length;

/**
 * How a table stands among the text: the parts of its style, or null for one that only has its side (as
 * those made here). t: { x, wrap, align, width (pt), caption (has one), pageLeft (pt) }.
 */
export function frameOf({ x, wrap = '', align = '', width = 0, caption = false, pageLeft = 0, lines = [0, 0] }) {
  const p = x.place ?? {};
  const beside = /^(left|right)$/.test(x.captionSide ?? '') && caption;
  if (EMPTY(x.place) && !x.outer?.length && !beside) return null;
  const m = x.outer?.length === 4 ? [...x.outer] : EMPTY(x.place) ? [6, 0, 10, 0] : [0, 0, 0, 0];
  const room = beside ? (x.captionGap ?? 0) + (x.captionWidth > 0 ? x.captionWidth : CAPTION_WIDTH) : 0;
  const left = x.captionSide === 'left';
  m[left ? 3 : 1] += room;
  const shift = (p.asChar ? ((p.lead ?? 0) + (x.indent ?? 0)) / 2 : p.x ?? 0) + (left ? room : -room) / 2;
  const down = !p.asChar && p.relV === 'para' && !p.alignV ? p.y ?? 0 : 0;
  const top = round(m[0] + (p.above ?? 0) + down - lines[0]);
  const bottom = round(m[2] + (p.below ?? 0) + (p.gap ?? 0) - lines[1]);
  const aside = (p.x ?? 0) - (p.relH === 'paper' ? pageLeft : 0);
  if (wrap === 'square') {
    return align === 'right' ? { float: 'right', margin: `${pt(top)} ${pt(Math.max(0, aside))} ${pt(bottom)} ${pt(m[3])}` } : { float: 'left', margin: `${pt(top)} ${pt(m[1])} ${pt(bottom)} ${pt(aside + m[3])}` };
  }
  if (wrap === 'behind' || wrap === 'front') return { position: 'absolute', zIndex: wrap === 'behind' ? '-1' : '1', margin: `${pt(top)} 0 0 ${pt(aside + m[3])}` };
  const out = { marginTop: pt(top), marginBottom: pt(bottom) };
  if (align === 'center') {
    if (shift === 0) return { ...out, marginLeft: 'auto', marginRight: 'auto' };
    return { ...out, marginLeft: `calc((100% - ${pt(width)}) / 2 + ${pt(shift)})` };
  }
  if (align === 'right') return { ...out, marginLeft: 'auto', marginRight: pt(m[1] + (p.asChar ? 0 : p.x ?? 0)) };
  return { ...out, marginLeft: pt(m[3] + (p.asChar ? (x.indent ?? 0) + (p.lead ?? 0) : aside)) };
}
