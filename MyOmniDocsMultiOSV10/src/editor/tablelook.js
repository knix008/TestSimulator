// What a table and its cells have beyond rows and spans (docscore/src/objx.rs TableX, CellX): the room
// in the cells, the space between them, the parts of the style shown, the caption's side; a cell's own
// room, its diagonal lines, its pattern and the direction of its text. Each is kept whole as JSON in a
// data attribute (data-tx, data-cx); the CSS beside it, the same that the core writes, shows it.
import { lineParts, encoded, PICTURE_MODES, gradientCss, crossLines, kindsLook, zoneLayers, frameOf } from './tablefx.js';

export { lineParts };
const round = (v) => Math.round(v * 100) / 100;
const parse = (text) => { try { return text ? JSON.parse(text) : {}; } catch { return {}; } };
/** Without what says nothing ("", 0, false, an empty list or object), in the order of the core's fields. */
const tidy = (x, order) => Object.fromEntries(order.filter((k) => x[k] && (typeof x[k] !== 'object' || Object.keys(x[k]).length)).map((k) => [k, x[k]]));
const four = (m) => (m?.length === 4 ? m.map((v) => `${round(Math.max(0, v))}pt`).join(' ') : '');

// ───────────────────────── tables

const TABLE_FIELDS = ['margins', 'spacing', 'keepRows', 'indent', 'alt', 'look', 'captionSide', 'captionGap', 'captionWidth', 'captionFull', 'captionValign', 'outer', 'whole', 'noRepeat', 'plainHeads', 'locked', 'fixed', 'place', 'zones', 'tight'];
const PLACE_FIELDS = ['asChar', 'beside', 'followed', 'anchored', 'relH', 'relV', 'alignH', 'alignV', 'x', 'y', 'side', 'free', 'overlap', 'lineBelow', 'hold', 'leads', 'z', 'above', 'below', 'gap', 'lead'];
export const tableX = (table) => parse(table.dataset.tx);
const widthOf = (table) => parseFloat(table.style.width) * (/px$/.test(table.style.width) ? 0.75 : 1) || 0;

/** Changes what `change` names; the rest stays (a place is changed part by part). */
export function setTableX(table, change) {
  const old = tableX(table);
  const more = change.place ? { place: tidy({ ...old.place, ...change.place }, PLACE_FIELDS) } : {};
  const x = tidy({ ...old, ...change, ...more }, TABLE_FIELDS);
  if (Object.keys(x).length) table.dataset.tx = JSON.stringify(x); else delete table.dataset.tx;
  if (x.look) table.dataset.look = x.look; else delete table.dataset.look;
  if (x.alt) table.setAttribute('aria-label', x.alt); else table.removeAttribute('aria-label');
  const s = table.style;
  const put = (name, value) => { if (value) s.setProperty(name, value); else s.removeProperty(name); };
  put('--cm', four(x.margins));
  s.borderCollapse = x.spacing ? 'separate' : '';
  s.borderSpacing = x.spacing ? `${round(x.spacing)}pt` : '';
  s.captionSide = x.captionSide === 'bottom' ? 'bottom' : '';
  const beside = /^(left|right)$/.test(x.captionSide ?? '');
  put('--cw', beside ? `${round(x.captionWidth > 0 ? x.captionWidth : 85)}pt` : '');
  put('--cg', x.captionGap ? `${round(x.captionGap)}pt` : '');
  if (beside) table.dataset.caption = x.captionValign ? `${x.captionSide} ${x.captionValign}` : x.captionSide; else delete table.dataset.caption;
  if (x.plainHeads) table.dataset.heads = 'plain'; else delete table.dataset.heads;
  if (old.zones || x.zones) zoned(table, x);
  if (!reframe(table, x, old) && 'indent' in change && s.marginLeft !== 'auto' && !s.float) s.marginLeft = x.indent ? `${round(x.indent)}pt` : '';
  if (!table.getAttribute('style')) table.removeAttribute('style');
  return x;
}

/** What the outer lines of a table add over and under its rows on the page, pt (tablefx.rs lines_outside). */
function linesOutside(table, x) {
  if (!x.tight || x.spacing > 0) return [0, 0];
  const usual = table.dataset.borders === 'grid' ? 1 : 0;
  const half = (cell, side) => {
    const { [`border${side}Style`]: style, [`border${side}Width`]: width } = cell.style;
    if (/none|hidden/.test(style)) return 0;
    const wide = style ? parseFloat(width) * (/pt$/.test(width) ? 4 / 3 : 1) || 0 : usual;
    return wide > 0 ? Math.max(1, Math.floor(wide + 0.01)) * 0.375 : 0;
  };
  const rows = [...table.rows];
  const most = (cells, side) => cells.reduce((m, c) => Math.max(m, half(c, side)), 0);
  return [most([...(rows[0]?.cells ?? [])], 'Top'), most(rows.flatMap((r, i) => [...r.cells].filter((c) => i + c.rowSpan >= rows.length)), 'Bottom')];
}

/** Writes how a table stands among the text once more (tablefx.js frameOf). → whether it has such a place. */
export function reframe(table, x = tableX(table), old = x) {
  const s = table.style;
  const { wrap = '', align = '' } = table.dataset;
  const caption = Boolean(table.querySelector(':scope > caption')?.textContent.trim());
  const pageLeft = parseFloat(getComputedStyle(table).getPropertyValue('--page-left')) || 0;
  const lines = linesOutside(table, x);
  const frame = frameOf({ x, wrap, align, width: widthOf(table), caption, pageLeft, lines });
  const had = frame || frameOf({ x: old, wrap, align, width: 1, caption: true });
  if (!had) return false;
  const side = align || (s.marginLeft === 'auto' ? (s.marginRight === 'auto' ? 'center' : 'right') : s.float === 'right' ? 'right' : '');
  for (const k of ['float', 'position', 'zIndex', 'margin']) s[k] = '';
  if (frame) {
    if (side && side !== 'left' && !align) table.dataset.align = side;
    Object.assign(s, frameOf({ x, wrap: wrap || (/float/.test(table.getAttribute('style') ?? '') ? 'square' : ''), align: side, width: widthOf(table), caption, pageLeft, lines }));
  } else {
    // Back to one that only has its side.
    delete table.dataset.align;
    if (wrap === 'square') { const d = `${table.dataset.dist ?? 6}pt`; s.float = side === 'right' ? 'right' : 'left'; s.margin = side === 'right' ? `0 0 ${d} ${d}` : `0 ${d} ${d} 0`; } else if (side === 'center' || side === 'right') { s.marginLeft = 'auto'; if (side === 'center') s.marginRight = 'auto'; }
  }
  return Boolean(frame);
}

/** The areas of cells with a look of their own, behind the cells. */
function zoned(table, x) {
  const s = table.style;
  for (const k of ['backgroundImage', 'backgroundSize', 'backgroundRepeat', 'backgroundPosition']) s[k] = '';
  if (!x.zones?.length) return;
  const share = (list) => { const all = list.reduce((a, b) => a + b, 0) || 1; let sum = 0; return [0, ...list.map((v) => { sum += v; return sum / all; })]; };
  const rows = [...table.rows];
  const heights = rows.map((r) => r.getBoundingClientRect().height || parseFloat(r.style.height) || 1);
  const cols = [...table.querySelectorAll(':scope > colgroup > col')].map((c) => parseFloat(c.style.width) || 1);
  const n = Math.max(1, ...rows.map((r) => [...r.cells].reduce((k, c) => k + c.colSpan, 0)));
  const layers = zoneLayers(x.zones, share(cols.length ? cols : Array(n).fill(1)), share(heights), backgrounds);
  s.backgroundImage = layers.map((l) => l.image).join(', ');
  s.backgroundSize = layers.map((l) => l.size).join(', ');
  s.backgroundRepeat = layers.map((l) => l.repeat).join(', ');
  s.backgroundPosition = layers.map((l) => l.position).join(', ');
}

// ───────────────────────── cells

/** The patterns: one 8 × 8 tile of each (objx.rs PATTERNS). */
export const PATTERNS = {
  horizontal: 'M0 4H8',
  vertical: 'M4 0V8',
  down: 'M-2 -2L10 10M-2 6L2 10M6 -2L10 2',
  up: 'M-2 10L10 -2M-2 2L2 -2M6 10L10 6',
  cross: 'M0 4H8M4 0V8',
  diagonal: 'M-2 -2L10 10M-2 10L10 -2',
  p10: 'M1 1h1v1h-1zM5 5h1v1h-1z',
  p25: 'M0 1h2v2h-2zM4 1h2v2h-2zM2 5h2v2h-2zM6 5h2v2h-2z',
  p50: 'M0 0h2v2h-2zM4 0h2v2h-2zM2 2h2v2h-2zM6 2h2v2h-2zM0 4h2v2h-2zM4 4h2v2h-2zM2 6h2v2h-2zM6 6h2v2h-2z',
};
export const DIRECTIONS = ['', 'down', 'up', 'vertical'];
const CELL_FIELDS = ['margins', 'diagonalDown', 'diagonalUp', 'direction', 'noWrap', 'pattern', 'patternColor', 'kinds', 'middleH', 'middleV', 'bent', 'squeeze', 'gradient', 'picture', 'name', 'heading', 'protect', 'inForm'];
export const cellX = (cell) => parse(cell.dataset.cx);

/** What a cell's pictures are: [{ image, size, repeat, position }] (the lines through it, then the pattern, the gradient and the picture under them). */
export function backgrounds(x) {
  const lines = crossLines(x);
  const out = [];
  const whole = { size: '100% 100%', repeat: 'no-repeat', position: '0 0' };
  if (lines) out.push({ ...whole, image: encoded(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'>${lines}</svg>`) });
  if (PATTERNS[x.pattern]) {
    const color = (x.patternColor || '#808080').replace('#', '%23');
    const paint = x.pattern.startsWith('p') ? `fill='${color}'` : `fill='none' stroke='${color}' stroke-width='1'`;
    out.push({ image: encoded(`<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><path d='${PATTERNS[x.pattern]}' ${paint}/></svg>`), size: '8px 8px', repeat: 'repeat', position: '0 0' });
  }
  const gradient = gradientCss(x.gradient);
  if (gradient) out.push({ ...whole, image: gradient });
  if (x.picture?.src?.startsWith('data:image/')) { const [repeat, position, size] = PICTURE_MODES[x.picture.mode ?? ''] ?? PICTURE_MODES['']; out.push({ image: `url("${x.picture.src}")`, size, repeat, position }); }
  return out;
}

/** Draws the finer kinds of a cell's lines over it (after its lines or their kinds changed). */
export function redrawKinds(cell, x = cellX(cell)) {
  const s = cell.style;
  const borders = ['Top', 'Right', 'Bottom', 'Left'].map((k) => { const w = s[`border${k}Width`]; const px = parseFloat(w) || 0; return s[`border${k}Style`] && w ? `${/px$/.test(w) ? px * 0.75 : px}pt ${s[`border${k}Style`]} ${hexOf(s[`border${k}Color`])}` : ''; });
  const look = x.kinds?.some(Boolean) ? kindsLook(x, borders) : null;
  if (look) { cell.dataset.kinds = look.sides; s.setProperty('--ki', look.image); s.setProperty('--ko', look.inset); } else if (cell.dataset.kinds) { delete cell.dataset.kinds; s.removeProperty('--ki'); s.removeProperty('--ko'); }
}
const hexOf = (color) => { const m = /rgba?\((\d+)\D+(\d+)\D+(\d+)/.exec(color); return m ? `#${m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}` : /^#/.test(color) ? color : '#000000'; };

export function setCellX(cell, change) {
  const x = tidy({ ...cellX(cell), ...change }, CELL_FIELDS);
  if (!x.pattern) delete x.patternColor;
  if (x.kinds && !x.kinds.some(Boolean)) delete x.kinds;
  if (Object.keys(x).length) cell.dataset.cx = JSON.stringify(x); else delete cell.dataset.cx;
  const s = cell.style;
  const images = backgrounds(x);
  s.padding = four(x.margins);
  s.backgroundImage = images.map((i) => i.image).join(', ');
  s.backgroundSize = images.map((i) => i.size).join(', ');
  s.backgroundRepeat = images.map((i) => i.repeat).join(', ');
  s.backgroundPosition = images.some((i) => i.position !== '0 0') ? images.map((i) => i.position).join(', ') : '';
  redrawKinds(cell, x);
  s.writingMode = { down: 'vertical-rl', up: 'sideways-lr', vertical: 'vertical-rl' }[x.direction] ?? '';
  s.textOrientation = { down: 'sideways', vertical: 'upright' }[x.direction] ?? '';
  s.whiteSpace = x.noWrap ? 'nowrap' : '';
  if (!cell.getAttribute('style')) cell.removeAttribute('style');
  return x;
}
