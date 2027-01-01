// The word processor's windows and keys for whole tables, beside tabletools.js (which joins them in): the
// properties of a table and its cells in tabs, making a table of a set size, rows and columns put in and
// taken out, cells cleared, a block copied turned, commas and decimals, the caption, blocks of cells
// chosen and sized with the keyboard, and the bar of tools under a chosen table.
import { t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import * as fmt from './editor/format.js';
import * as tables from './editor/tables.js';
import * as ops from './editor/tableops.js';
import * as cells from './editor/tablecells.js';
import { setCellBorder } from './editor/tabledraw.js';
import { tableX, setTableX, cellX, setCellX, reframe, PATTERNS, DIRECTIONS } from './editor/tablelook.js';
import { KINDS, PICTURE_MODES, lineParts } from './editor/tablefx.js';
import { tablePlacementOf, setTablePlacement } from './editor/placement.js';
import { writeData } from './editor/clipboard.js';
import * as native from './platform/native.js';

const round = (v, k = 100) => Math.round(v * k) / k;
const MM = 72 / 25.4;
const mm = (pt) => round(pt / MM, 10);
const SIDES = ['top', 'right', 'bottom', 'left'];
const SIDE_ICONS = { top: 'valignTop', right: 'alignRight', bottom: 'valignBottom', left: 'alignLeft' };
/** Every kind of line a side can have: the four of CSS, then the finer ones. */
export const LINE_KINDS = ['solid', 'dashed', 'dotted', 'double', ...Object.keys(KINDS)];
const LINE_SIDES = ['all', 'outer', 'inner', 'innerH', 'innerV', ...SIDES];
const CROSSES = ['', 'down', 'up', 'both', 'middleH', 'middleV', 'plus'];

/** Whether a cell is a heading: those of the heading rows, unless it is marked as the other. */
const isHeading = (cell) => Boolean(cellX(cell).heading) !== cell.parentElement.rowIndex < tables.headerRows(cell.closest('table'));

/** What a kind's line is in CSS, and its finer name ('' none). */
export const lineOf = (kind) => (KINDS[kind] ? { style: KINDS[kind], kind } : { style: kind, kind: '' });

/** The lines of the chosen block on some sides (tableops.js setBlockBorders), with their finer kind. */
export function drawLines(root, sides, css, kind) {
  ops.setBlockBorders(root, sides, css);
  const block = ops.blockOf(root);
  if (!block) return;
  const grid = tables.gridOf(tables.caretCell(root).table);
  const has = (side, edge) => sides === 'all' || sides === side || (sides === 'outer' && edge) || (!edge && (sides === 'inner' || sides === (side === 'top' || side === 'bottom' ? 'innerH' : 'innerV')));
  for (const cell of block.cells) {
    const places = [];
    grid.forEach((l, r) => l.forEach((c, k) => { if (c === cell) places.push([r, k]); }));
    const [r, c] = places[0];
    const [r1, c1] = [r + cell.rowSpan - 1, c + cell.colSpan - 1];
    const edges = { top: r === block.r0, right: c1 === block.c1, bottom: r1 === block.r1, left: c === block.c0 };
    const beside = { top: grid[r - 1]?.[c], right: grid[r]?.[c1 + 1], bottom: grid[r1 + 1]?.[c], left: grid[r]?.[c - 1] };
    const back = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' };
    for (const side of SIDES) if (has(side, edges[side])) { setCellBorder(cell, side, css, kind); if (beside[side]) setCellBorder(beside[side], back[side], css, kind); }
  }
}

export function tableDialogs(ctx, { at, edit, form, num, sel, fail, zoom }) {
  const { C } = ctx;
  const view = () => ctx.view();
  const inTable = { enabled: () => Boolean(at()) };
  const check = (id, label, icon2, value) => ({ id, label: t(label), icon: icon2, type: 'checkbox', value: Boolean(value) });
  const tab = (id, icon2) => ({ id, label: t(`tableP.tab.${id}`), icon: icon2, type: 'tab' });
  const options = (prefix, list) => list.map((v) => [v, t(`${prefix}.${v || 'none'}`)]);
  const color = (id, label, value, usual = '#808080') => ({ id, label: t(label), icon: 'palette', type: 'color', value: value ?? '', usual });
  const four = (prefix, label, list, more = {}) => SIDES.map((s, i) => num(`${prefix}${s}`, `${label}.${s}`, SIDE_ICONS[s], list[i] ?? 0, { max: 400, ...more }));
  const isNew = (given, shown) => (id) => given[id] !== undefined && given[id] !== shown[id];

  // ───────────────────────── the properties of a table and its cells

  /** values: any of the fields below; only what differs from what is shown is changed. */
  async function tableProperties(values = null, first = '') {
    const here = at();
    if (!here) return false;
    const { table, cell } = here;
    const x = tableX(table);
    const c = cellX(cell);
    const p = x.place ?? {};
    const place = tablePlacementOf(table);
    const box = cell.getBoundingClientRect();
    const size = table.getBoundingClientRect();
    const px = (v) => mm((v / zoom()) * 0.75);
    const css = cell.style;
    const side = ['Top', 'Bottom', 'Left', 'Right'].findIndex((s) => css[`border${s}Style`] && css[`border${s}Style`] !== 'hidden');
    const name = ['Top', 'Bottom', 'Left', 'Right'][side];
    const own = name ? { width: (parseFloat(css[`border${name}Width`]) || 0.5) * (/px$/.test(css[`border${name}Width`]) ? 0.75 : 1), style: css[`border${name}Style`], color: fmt.rgbToHex(css[`border${name}Color`]) || '#000000' } : { width: 0.5, style: 'solid', color: '#000000' };
    const kind = c.kinds?.[{ Top: 0, Bottom: 2, Left: 3, Right: 1 }[name]] || own.style;
    const through = lineParts(c.diagonalDown) ?? lineParts(c.diagonalUp) ?? lineParts(c.middleH) ?? lineParts(c.middleV);
    const cross = c.middleH && c.middleV ? 'plus' : c.middleH ? 'middleH' : c.middleV ? 'middleV' : c.diagonalDown && c.diagonalUp ? 'both' : c.diagonalDown ? 'down' : c.diagonalUp ? 'up' : '';
    const fill = c.picture ? 'picture' : c.gradient ? 'gradient' : c.pattern ? 'pattern' : css.backgroundColor ? 'color' : '';
    const g = c.gradient ?? { colors: ['#ffffff', '#4f81bd'], angle: 90 };
    const m = x.margins ?? [3, 6, 3, 6];
    const cm = c.margins ?? m;
    const fields = [
      tab('place', 'objectSize'),
      num('width', 'size.width', 'widthIcon', px(size.width), { min: 5, max: 3000 }),
      num('height', 'size.height', 'heightIcon', px(size.height), { min: 2, max: 5000 }),
      check('fixed', 'tableP.fixed', 'lock', x.fixed),
      check('asChar', 'tableP.asChar', 'textTool', p.asChar),
      sel('wrap', 'insp.wrap', 'imageWrap', place.wrap, [['inline', t('wrap.topBottom')], ['square', t('wrap.square')], ['behind', t('wrap.behind')], ['front', t('wrap.front')]]),
      sel('relH', 'place.across', 'alignCenter', p.relH ?? '', [['', t('tableP.usual')], ...options('tableP.rel', ['paper', 'page', 'column', 'para'])]),
      sel('alignH', 'place.alignH', 'objectAlignCenter', p.alignH || (place.align === 'left' ? '' : place.align), options('tableP.alignH', ['', 'center', 'right', 'inside', 'outside'])),
      num('x', 'tableP.x', 'indentMore', mm(p.x ?? 0), { min: -1000, max: 1000 }),
      sel('relV', 'place.down', 'valignMiddle', p.relV ?? '', [['', t('tableP.usual')], ...options('tableP.rel', ['paper', 'page', 'para'])]),
      sel('alignV', 'place.alignV', 'objectAlignMiddle', p.alignV ?? '', options('tableP.alignV', ['', 'center', 'bottom', 'inside', 'outside'])),
      num('y', 'tableP.y', 'lineSpacing', mm(p.y ?? 0), { min: -1000, max: 2000 }),
      check('free', 'tableP.free', 'noWrap', p.free),
      check('overlap', 'tableP.overlap', 'objectForward', p.overlap),
      tab('margins', 'margins'),
      ...four('out', 'tableP.outer', x.outer ?? (p && Object.keys(p).length ? [0, 0, 0, 0] : [6, 0, 10, 0])),
      { id: 'captionHead', label: t('insp.caption'), icon: 'caption', type: 'head' },
      sel('captionSide', 'tableO.captionSide', 'caption', table.caption ? x.captionSide || 'top' : '', options('tableP.caption', ['', 'top', 'bottom', 'left', 'right'])),
      { id: 'caption', label: t('insp.caption'), icon: 'textTool', type: 'text', value: table.caption?.textContent.trim() ?? '' },
      num('captionGap', 'tableP.captionGap', 'paraSpacing', x.captionGap ?? 0, { max: 200 }),
      num('captionWidth', 'tableP.captionWidth', 'widthIcon', mm(x.captionWidth || 85), { min: 5, max: 400 }),
      sel('captionValign', 'tableP.captionValign', 'valignMiddle', x.captionValign ?? '', [['', t('valign.top')], ['middle', t('valign.middle')], ['bottom', t('valign.bottom')]]),
      check('captionFull', 'tableP.captionFull', 'tableFitPage', x.captionFull),
      tab('lines', 'tableBorders'),
      sel('scope', 'tableP.scope', 'mergeCells', cells.zoneOfBlock(here.root) ? 'one' : 'each', options('tableP.scope', ['each', 'one'])),
      sel('sides', 'cellB.sides', 'cellBorders', '', [['', t('cellB.keep')], ...LINE_SIDES.map((s) => [s, t(`cellB.${s}`)])]),
      sel('line', 'cellB.line', 'lineStyle', kind, [...LINE_KINDS.map((s) => [s, t(`lineStyle.${s}`)]), ['hidden', t('cellB.none')]]),
      num('lineWidth', 'cellB.width', 'lineWeight', own.width, { min: 0.25, max: 15, step: 0.25 }),
      color('lineColor', 'cellB.color', own.color, '#000000'),
      { id: 'crossHead', label: t('cellB.diagonal'), icon: 'cellDiagonal', type: 'head' },
      sel('cross', 'tableP.cross', 'cellDiagonal', cross, options('tableP.cross', CROSSES)),
      check('bent', 'tableP.bent', 'editGraphic', c.bent),
      num('crossWidth', 'cellB.width', 'lineWeight', through?.width ?? 0.5, { min: 0.25, max: 15, step: 0.25 }),
      color('crossColor', 'cellB.color', through?.color ?? '#000000', '#000000'),
      tab('fill', 'fillColor'),
      sel('fill', 'tableP.fill', 'fillColor', fill, options('tableP.fill', ['', 'color', 'pattern', 'gradient', 'picture'])),
      color('color', 'insp.cellShading', fmt.rgbToHex(css.backgroundColor) || '', '#dce6f2'),
      sel('pattern', 'cellB.pattern', 'cellPattern', c.pattern ?? 'down', Object.keys(PATTERNS).map((k) => [k, t(`pattern.${k}`)])),
      color('patternColor', 'cellB.patternColor', c.patternColor ?? '#808080'),
      sel('gradient', 'tableP.gradient', 'shading', g.kind ?? '', options('tableP.gradient', ['', 'radial', 'cone', 'square'])),
      color('from', 'tableP.from', g.colors[0], '#ffffff'),
      color('to', 'tableP.to', g.colors.at(-1), '#4f81bd'),
      num('angle', 'tableP.angle', 'rotateRight', g.angle ?? 0, { min: 0, max: 360, step: 15 }),
      num('cx', 'tableP.cx', 'objectAlignCenter', g.cx ?? 50, { min: 0, max: 100, step: 5 }),
      num('cy', 'tableP.cy', 'objectAlignMiddle', g.cy ?? 50, { min: 0, max: 100, step: 5 }),
      sel('mode', 'tableP.mode', 'picture', c.picture?.mode ?? '', Object.keys(PICTURE_MODES).map((k) => [k, t(`tableP.mode.${k || 'fill'}`)])),
      tab('table', 'table'),
      sel('break', 'tableP.break', 'pageBreak', x.whole ? 'whole' : x.keepRows ? 'rows' : 'lines', options('tableP.break', ['lines', 'rows', 'whole'])),
      check('repeat', 'tableP.repeat', 'tableHeader', !x.noRepeat),
      num('headerRows', 'insp.headerRows', 'tableHeader', tables.headerRows(table), { max: table.rows.length, step: 1 }),
      num('spacing', 'tableO.spacing', 'tableSpacing', x.spacing ?? 0, { max: 60 }),
      ...four('all', 'tableP.inner', m),
      { id: 'alt', label: t('insp.alt'), icon: 'altText', type: 'text', value: x.alt ?? '' },
      check('locked', 'tableP.locked', 'lock', x.locked),
      tab('cell', 'cellOptions'),
      num('cellWidth', 'size.width', 'widthIcon', px(box.width), { min: 1, max: 3000 }),
      num('cellHeight', 'size.height', 'heightIcon', px(box.height), { min: 1, max: 3000 }),
      sel('valign', 'insp.cellAlign', 'valignMiddle', css.verticalAlign || 'top', ['top', 'middle', 'bottom'].map((v) => [v, t(`valign.${v}`)])),
      sel('direction', 'cellO.direction', 'textDirection', c.direction ?? '', DIRECTIONS.map((d) => [d, t(`direction.${d || 'across'}`)])),
      sel('oneLine', 'tableP.oneLine', 'noWrap', c.squeeze ? 'squeeze' : c.noWrap ? 'keep' : '', options('tableP.oneLine', ['', 'keep', 'squeeze'])),
      check('own', 'cellO.own', 'margins', Boolean(c.margins)),
      ...four('in', 'cellO', cm),
      check('heading', 'tableP.heading', 'tableHeader', isHeading(cell)),
      check('protect', 'tableP.protect', 'lock', c.protect),
      check('inForm', 'tableP.inForm', 'edit', c.inForm),
      { id: 'name', label: t('tableP.name'), icon: 'tag', type: 'text', value: c.name ?? '' },
    ];
    const shown = Object.fromEntries(fields.filter((f) => !['tab', 'head'].includes(f.type)).map((f) => [f.id, f.value]));
    const given = await form({ title: t('cmd.tableProperties'), icon: 'tableProperties', width: 780, labelWidth: 170, columns: 2, tab: first, fields }, values);
    if (!given) return false;
    const is = isNew(given, shown);
    const any = (...ids) => ids.some(is);
    const v = { ...shown, ...given };
    // A picture for the cells is asked for when it is not given (`picture`: a data URL).
    let picture = given.picture ?? c.picture?.src ?? '';
    if (v.fill === 'picture' && (is('fill') || !picture) && !given.picture) {
      const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] }], { multiple: false });
      if (file) picture = await native.readPictureUrl(file);
      if (!picture) return false;
    }
    return edit((r) => {
      const now = tables.caretCell(r);
      if (!now) return false;
      const tbl = now.table;
      const chosen = ops.blockOf(r, now)?.cells ?? [now.cell];
      // ── the cells
      const one = v.scope === 'one';
      const more = {};
      const zone = { x: {} };
      const crossLine = `${v.crossWidth || 0.5}pt solid ${v.crossColor || '#000000'}`;
      if (any('cross', 'crossWidth', 'crossColor', 'bent')) {
        const to = one ? zone.x : more;
        Object.assign(to, { diagonalDown: /down|both/.test(v.cross) ? crossLine : '', diagonalUp: /up|both/.test(v.cross) ? crossLine : '', middleH: /middleH|plus/.test(v.cross) ? crossLine : '', middleV: /middleV|plus/.test(v.cross) ? crossLine : '', bent: v.bent });
      }
      if (any('fill', 'color', 'pattern', 'patternColor', 'gradient', 'from', 'to', 'angle', 'cx', 'cy', 'mode') || given.picture) {
        const look = {
          pattern: v.fill === 'pattern' ? v.pattern : '', patternColor: v.fill === 'pattern' ? v.patternColor || '#808080' : '',
          gradient: v.fill === 'gradient' ? { ...(v.gradient ? { kind: v.gradient, cx: v.cx, cy: v.cy } : {}), ...(v.angle ? { angle: v.angle } : {}), colors: [v.from || '#ffffff', v.to || '#4f81bd'] } : null,
          picture: v.fill === 'picture' ? { ...c.picture, src: picture, mode: v.mode } : null,
        };
        if (look.picture && !look.picture.mode) delete look.picture.mode;
        const shade = v.fill === 'color' || v.fill === 'pattern' ? v.color : '';
        if (one) { Object.assign(zone.x, look); zone.color = shade; } else { Object.assign(more, look); for (const el of chosen) el.style.backgroundColor = shade; }
      }
      const { style, kind: fine } = lineOf(v.line);
      const line = v.line === 'hidden' ? 'hidden' : `${v.lineWidth || 0.5}pt ${style} ${v.lineColor || '#000000'}`;
      if (one && (v.sides || Object.keys(zone.x).length || zone.color !== undefined)) {
        const old = cells.zoneOfBlock(r);
        const on = (s) => ['all', 'outer', s].includes(v.sides);
        zone.borders = SIDES.map((s, i) => (on(s) ? (line === 'hidden' ? '' : line) : old?.borders?.[i] ?? ''));
        zone.x = Object.fromEntries(Object.entries({ ...old?.x, ...zone.x }).filter(([, val]) => val));
        zone.color ??= old?.color;
        cells.setBlockZone(r, zone);
      } else if (v.sides) drawLines(r, v.sides, line, fine);
      if (is('direction')) more.direction = v.direction;
      if (is('oneLine')) Object.assign(more, { noWrap: v.oneLine === 'keep', squeeze: v.oneLine === 'squeeze' });
      if (any('own', 'intop', 'inright', 'inbottom', 'inleft')) more.margins = v.own ? SIDES.map((s) => Number(v[`in${s}`]) || 0) : [];
      for (const id of ['protect', 'inForm', 'name']) if (is(id)) more[id] = v[id];
      if (Object.keys(more).length) for (const el of chosen) setCellX(el, more.name && el !== now.cell ? { ...more, name: cellX(el).name ?? '' } : more);
      if (is('valign')) tables.setCellAlign(r, v.valign);
      // ── sizes
      if (any('cellWidth', 'cellHeight')) sizeCells(r, is('cellWidth') ? v.cellWidth : 0, is('cellHeight') ? v.cellHeight : 0);
      if (is('width')) { const widths = ops.columnWidths(tbl, zoom()); const all = widths.reduce((a, b) => a + b, 0); ops.setColumnWidths(tbl, widths.map((w) => (w / all) * v.width * MM)); }
      if (is('height')) { const rows = [...tbl.rows]; const hs = rows.map((row) => row.getBoundingClientRect().height); const all = hs.reduce((a, b) => a + b, 0); rows.forEach((row, i) => { row.style.height = `${round((hs[i] / all) * v.height * MM, 10)}pt`; }); }
      // ── the table
      const tx = {};
      for (const id of ['spacing', 'alt', 'locked', 'fixed', 'captionGap', 'captionValign', 'captionFull']) if (is(id)) tx[id] = v[id];
      if (is('captionWidth')) tx.captionWidth = round(v.captionWidth * MM);
      if (is('break')) Object.assign(tx, { whole: v.break === 'whole', keepRows: v.break === 'rows' });
      if (is('repeat')) tx.noRepeat = !v.repeat;
      if (any('alltop', 'allright', 'allbottom', 'allleft')) { const list = SIDES.map((s) => Number(v[`all${s}`]) || 0); tx.margins = list.join() === '3,6,3,6' ? [] : list; }
      if (any('outtop', 'outright', 'outbottom', 'outleft')) tx.outer = SIDES.map((s) => Number(v[`out${s}`]) || 0);
      if (is('captionSide') || is('caption')) { tx.captionSide = v.captionSide === 'top' ? '' : v.captionSide; setCaption(tbl, v.captionSide || (is('caption') && v.caption) ? v.caption || t('caption.table') : ''); }
      if (any('asChar', 'relH', 'relV', 'alignH', 'alignV', 'x', 'y', 'free', 'overlap')) {
        tx.place = { asChar: v.asChar };
        for (const id of ['relH', 'relV', 'alignH', 'alignV', 'free', 'overlap']) if (is(id)) tx.place[id] = v[id];
        if (is('x')) tx.place.x = round(v.x * MM);
        if (is('y')) tx.place.y = round(v.y * MM);
        // (Placed from somewhere, it is no letter of a line; a letter has no place.)
        if (v.asChar && is('asChar')) Object.assign(tx.place, { relH: '', relV: '', alignV: '', x: 0, y: 0 });
        if (!v.asChar && (tx.place.relV || tx.place.relH)) { tx.place.relV ??= p.relV || 'para'; tx.place.relH ??= p.relH || 'column'; }
      }
      if (is('alignH')) setTablePlacement(tbl, { align: v.alignH === 'center' ? 'center' : /right|outside/.test(v.alignH) ? 'right' : 'left' });
      if (Object.keys(tx).length) setTableX(tbl, tx);
      if (is('wrap')) setTablePlacement(tbl, { wrap: v.wrap });
      if (is('headerRows')) tables.setHeaderRows(r, Math.max(0, Math.round(v.headerRows)));
      if (is('heading')) setHeading(r, chosen, v.heading);
      return true;
    });
  }

  /** The caption of a table itself ('' takes it away). */
  function setCaption(table, text) {
    let caption = table.querySelector(':scope > caption');
    if (!text.trim()) { caption?.remove(); reframe(table); return; }
    if (!caption) { caption = document.createElement('caption'); table.prepend(caption); }
    if (caption.textContent.trim() !== text.trim()) caption.textContent = text;
    reframe(table);
  }
  /** Cells that are headings; whole rows of them at the top are shown again on every page. */
  function setHeading(root, chosen, on) {
    const { table } = tables.caretCell(root);
    const now = [...table.rows].map((row) => [...row.cells].map((el) => (chosen.includes(el) ? on : isHeading(el))));
    let n = 0;
    while (n < now.length && now[n].every(Boolean)) n += 1;
    if (n !== tables.headerRows(table)) tables.setHeaderRows(root, n);
    [...table.rows].forEach((row, r) => [...row.cells].forEach((el, c) => setCellX(el, { heading: now[r][c] !== r < n })));
  }
  /** The chosen cells' columns and rows as wide and high as said (mm; 0: as they are). */
  function sizeCells(root, width, height) {
    const block = ops.blockOf(root);
    const { table } = tables.caretCell(root);
    if (width) { const widths = ops.columnWidths(table, zoom()); for (let c = block.c0; c <= block.c1; c += 1) widths[c] = (width * MM) / Math.max(1, block.cells.length === 1 ? block.c1 - block.c0 + 1 : 1); ops.setColumnWidths(table, widths); }
    if (height) for (let r = block.r0; r <= block.r1; r += 1) table.rows[r].style.height = `${round((height * MM) / Math.max(1, block.cells.length === 1 ? block.r1 - block.r0 + 1 : 1), 10)}pt`;
  }

  // ───────────────────────── making a table

  /** values: { rows, cols, header, fit: 'text' | 'set', width, rowHeight (mm, 0: as low as its text), asChar } */
  async function tableCreate(values = null) {
    const given = await form({
      title: t('cmd.insertTable'), icon: 'table', width: 480, labelWidth: 200, fields: [
        num('rows', 'form.rows', 'rowBelow', 3, { min: 1, max: 500, step: 1, autofocus: true }),
        num('cols', 'form.cols', 'colRight', 3, { min: 1, max: 63, step: 1 }),
        check('header', 'form.headerRow', 'tableHeader', true),
        sel('fit', 'tableP.newWidth', 'tableFitPage', 'text', [['text', t('tableP.newText')], ['set', t('tableP.newSet')]]),
        num('width', 'size.width', 'widthIcon', 100, { min: 5, max: 1000 }),
        num('rowHeight', 'tableP.rowHeight', 'heightIcon', 0, { max: 500 }),
        check('asChar', 'tableP.asChar', 'textTool', false),
      ],
    }, values);
    if (!given) return false;
    const { rows = 3, cols = 3, header = true, fit = 'text', width = 100, rowHeight = 0, asChar = false } = given;
    return ctx.edit('table', (root) => {
      fmt.insertBlockHtml(root, tables.tableHtml(Math.max(1, Math.round(rows)), Math.max(1, Math.round(cols)), { header }));
      const table = tables.caretCell(root)?.table;
      if (!table) return false;
      tables.fitTableWidth(table, fit === 'set' ? (width * MM) / 0.75 : view().textWidth(table));
      if (rowHeight > 0) for (const row of table.rows) row.style.height = `${round(rowHeight * MM, 10)}pt`;
      if (asChar) setTableX(table, { place: { asChar: true } });
      return true;
    });
  }

  // ───────────────────────── rows, columns, cells

  /** values: { what: above | below | left | right | deleteRows | deleteCols, count } */
  async function tableRowsCols(values = null) {
    if (!at()) return false;
    const given = await form({ title: t('cmd.tableRowsCols'), icon: 'tableRowsCols', width: 460, labelWidth: 170, fields: [
      sel('what', 'tableP.what', 'tableRowsCols', 'below', options('tableP.what', ['above', 'below', 'left', 'right', 'deleteRows', 'deleteCols'])),
      num('count', 'tableP.count', 'listNumber', 1, { min: 1, max: 500, step: 1 }),
    ] }, values);
    if (!given) return false;
    const n = Math.max(1, Math.round(given.count) || 1);
    return edit((r) => {
      if (given.what === 'deleteRows' || given.what === 'deleteCols') return cells.removeLines(r, given.what === 'deleteRows' ? 'row' : 'col', { zoom: zoom(), count: n });
      return cells.addLines(r, /above|below/.test(given.what) ? 'row' : 'col', n, /below|right/.test(given.what), zoom());
    });
  }

  /** values: { what: text | cells } */
  async function cellsDelete(values = null) {
    const here = at();
    if (!here) return false;
    const whole = cells.wholeLines(here.root);
    const given = await form({ title: t('cmd.cellsDelete'), icon: 'cellsDelete', width: 460, labelWidth: 150, note: whole ? '' : t('tableP.deleteNote'), fields: [
      sel('what', 'tableP.delete', 'cellsDelete', 'text', options('tableP.delete', whole ? ['text', 'cells'] : ['text'])),
    ] }, values);
    if (!given) return false;
    return edit((r) => {
      if (given.what !== 'cells') return cells.emptyCells(r) > 0;
      const lines = cells.wholeLines(r);
      if (lines === 'all') return tables.deleteTable(r);
      return Boolean(lines) && cells.removeLines(r, lines, { zoom: zoom() });
    }) || fail('tableP.deleteNote');
  }

  async function tableCopyTurned() {
    const here = at();
    if (!here) return false;
    const html = cells.turnedBlock(here.root);
    if (!html) return false;
    const holder = document.createElement('template');
    holder.innerHTML = html;
    const text = [...holder.content.querySelectorAll('tr')].map((row) => [...row.children].map((x) => x.textContent.replace(/\u200b/g, '').trim()).join('\t')).join('\n');
    const done = await writeData({ html, text, img: null });
    if (done) ctx.notify('success', t('tableP.turned'));
    return done ? html : false;
  }

  const numbers = (fn, why) => () => { let n = 0; edit((r) => { n = fn(r); return n > 0; }); return n || fail(why); };
  const cellThousands = numbers((r) => cells.toggleThousands(r), 'tableP.noThousands');
  const cellDecimalMore = numbers((r) => cells.changeDecimals(r, 1), 'block.empty');
  const cellDecimalLess = numbers((r) => cells.changeDecimals(r, -1), 'block.empty');

  /** A caption of its own for the table, or away with it. */
  const tableCaption = () => edit((r) => {
    const now = tables.caretCell(r);
    if (!now) return false;
    if (now.table.caption) { setCaption(now.table, ''); return true; }
    const n = [...r.querySelectorAll('table > caption')].length + 1;
    setCaption(now.table, `${t('caption.table')} ${n}. `);
    return true;
  });

  // ───────────────────────── blocks of cells with the keyboard

  const caretInCell = (cell) => { const range = document.createRange(); range.selectNodeContents(cell.querySelector('p') ?? cell); range.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(range); ctx.rememberRange?.(); };
  const gridPlace = (table, cell) => { const grid = tables.gridOf(table); for (let r = 0; r < grid.length; r += 1) { const c = grid[r].indexOf(cell); if (c >= 0) return { grid, r, c }; } return { grid, r: 0, c: 0 }; };
  /** Stage 1: this cell, the arrows move it. 2: the arrows make the block larger. 3: the whole table. */
  function cellBlock() {
    const here = at();
    if (!here) return false;
    const v = view();
    const m = v.cellMode?.table === here.table && here.table.querySelector('.cell-selected') ? v.cellMode : null;
    if (!m) { v.cellMode = { table: here.table, a: here.cell, b: here.cell, stage: 1 }; tables.markCells(v.body, [here.cell]); } else if (m.stage === 1) m.stage = 2; else {
      const all = [...here.table.querySelectorAll('td, th')].filter((c) => c.closest('table') === here.table);
      v.cellMode = { table: here.table, a: all[0], b: all.at(-1), stage: 3 };
      tables.markCells(v.body, all);
    }
    showBar(v);
    return v.cellMode.stage;
  }
  const cellLine = (kind) => () => {
    const here = at();
    if (!here) return false;
    const block = ops.blockOf(here.root);
    const grid = tables.gridOf(here.table);
    const [a, b] = kind === 'row' ? [grid[block.r0][0], grid[block.r1].at(-1)] : [grid[0][block.c0], grid.at(-1)[block.c1]];
    const v = view();
    v.cellMode = { table: here.table, a, b, stage: 2 };
    tables.markCells(v.body, tables.cellBlock(here.table, a, b).cells);
    showBar(v);
    return true;
  };
  /** The whole table as one object: copied, cut, deleted or moved as it is. */
  function tableSelect() {
    const here = at();
    if (!here) return false;
    tables.markCells(view().body, null);
    const range = document.createRange();
    range.selectNode(here.table);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    view().showTableHandle(here.table);
    showBar(view(), here.table);
    return true;
  }
  const STEP = 96 / 25.4;
  function blockKey(event, v) {
    const arrow = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
    const marked = v.body.querySelector('.cell-selected');
    if (!arrow || !marked || event.metaKey) return false;
    const here = at();
    if (!here || marked.closest('table') !== here.table) return false;
    if (event.ctrlKey || event.altKey || event.shiftKey) {
      const how = event.ctrlKey ? 'table' : event.altKey ? 'line' : 'cells';
      const kind = arrow[0] ? 'row' : 'col';
      edit((r) => cells.resizeBlock(r, kind, (arrow[0] || arrow[1]) * STEP, how, zoom()));
      return true;
    }
    const m = v.cellMode;
    if (!m || m.table !== here.table) return false;
    const { grid, r, c } = gridPlace(m.table, m.b);
    const [span, across] = [m.b.rowSpan, m.b.colSpan];
    const next = grid[arrow[0] > 0 ? r + span : r + arrow[0]]?.[arrow[1] > 0 ? c + across : c + arrow[1]];
    if (next) {
      m.b = next;
      if (m.stage === 1) m.a = next;
      caretInCell(m.a);
      tables.markCells(v.body, tables.cellBlock(m.table, m.a, m.b).cells);
      showBar(v);
    }
    return true;
  }

  // ───────────────────────── the bar under a chosen table

  const BAR = ['tableProperties', 'cellBorders', 'mergeCells', 'splitCells', 'tableRowsCols', 'cellsDelete', 'tableRowsEven', 'tableColsEven', 'tableCaption', 'deleteTable'];
  /** The bar stands under the chosen cells (or the table chosen as one); with none chosen it is away. */
  function showBar(v, table = null) {
    const bar = v.tableBar;
    if (!bar) return;
    const list = [...v.body.querySelectorAll('.cell-selected')];
    const sel = getSelection();
    const one = table ?? (sel.rangeCount && !sel.isCollapsed && sel.getRangeAt(0).startContainer.nodeType === 1 ? sel.getRangeAt(0).startContainer.childNodes[sel.getRangeAt(0).startOffset] : null);
    const of = list.length ? list : one?.matches?.('table') && v.body.contains(one) ? [one] : null;
    bar.hidden = !of;
    if (!of) return;
    const all = ctx.commandsOf?.() ?? {};
    const word = (id) => escapeHtml(t(`cmd.${id}`).replace('…', ''));
    bar.setAttribute('aria-label', t('insp.table'));
    bar.innerHTML = BAR.filter((id) => all[id]).map((id) => `<button type="button" class="icon-button" data-table-command="${id}" title="${word(id)}" aria-label="${word(id)}" ${all[id].enabled?.() === false ? 'disabled' : ''}>${icon(all[id].icon)}</button>`).join('');
    const boxes = of.map((el) => el.getBoundingClientRect());
    const stack = v.stack.getBoundingClientRect();
    const left = Math.min(...boxes.map((b) => b.left));
    const bottom = Math.max(...boxes.map((b) => b.bottom));
    Object.assign(bar.style, { left: `${(left - stack.left) / v.zoom}px`, top: `${(bottom - stack.top + 10) / v.zoom}px`, scale: String(round(1 / v.zoom, 1000)) });
  }

  /** A table that has a place of its own on the page goes with the pointer. */
  function dragStanding(event, v, table) {
    const x = tableX(table);
    const start = { x: x.place?.x ?? 0, y: x.place?.y ?? 0 };
    const from = [event.clientX, event.clientY];
    const box = table.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.className = 'table-drag-guide corner';
    const put = (dx, dy) => Object.assign(ghost.style, { left: `${box.left + dx}px`, top: `${box.top + dy}px`, width: `${box.width}px`, height: `${box.height}px` });
    document.body.append(ghost);
    put(0, 0);
    let moved = false;
    const move = (e) => { const [dx, dy] = [e.clientX - from[0], e.clientY - from[1]]; moved ||= Math.hypot(dx, dy) > 3; put(dx, dy); };
    const up = (e) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      ghost.remove();
      if (!moved) { const cell = table.rows[0]?.cells[0]; if (cell) { caretInCell(cell); tableSelect(); } return; }
      const k = 0.75 / v.zoom;
      const [dx, dy] = [(e.clientX - from[0]) * k, (e.clientY - from[1]) * k];
      const { alignH, alignV } = x.place ?? {};
      ctx.edit('move', () => { setTableX(table, { place: { x: round(start.x + (/right|outside/.test(alignH ?? '') ? -dx : dx)), y: round(start.y + (/bottom|outside/.test(alignV ?? '') ? -dy : dy)) } }); return true; });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  function wireView(v) {
    const bar = document.createElement('div');
    bar.className = 'object-bar table-bar';
    bar.setAttribute('role', 'toolbar');
    bar.hidden = true;
    v.stack.appendChild(bar);
    v.tableBar = bar;
    bar.addEventListener('pointerdown', (event) => { event.preventDefault(); event.stopPropagation(); });
    bar.addEventListener('click', (event) => {
      const id = event.target.closest('[data-table-command]')?.dataset.tableCommand;
      if (id) Promise.resolve(ctx.run(id)).then(() => showBar(v)).catch(ctx.showError);
    });
    let wait = 0;
    const later = () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { if (v.body.isConnected) showBar(v); }); };
    for (const name of ['pointerup', 'keyup', 'input']) v.stack.addEventListener(name, later);
    v.body.addEventListener('keydown', (event) => {
      if (!blockKey(event, v)) { if (!['Shift', 'Control', 'Alt', 'F5'].includes(event.key) && !event.ctrlKey) v.cellMode = null; return; }
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    v.stack.addEventListener('pointerdown', (event) => {
      if (!event.target.closest?.('.object-bar')) v.cellMode = null;
      const table = v.handleTable;
      if (event.button === 0 && event.target.closest?.('.table-move-handle') && table?.isConnected && (/^(behind|front)$/.test(table.dataset.wrap ?? '') || /"relV"/.test(table.dataset.tx ?? ''))) {
        event.preventDefault();
        event.stopPropagation();
        if (tableX(table).locked) fail('tableP.isLocked'); else dragStanding(event, v, table);
      }
    }, true);
    // What cannot be changed is not typed in.
    let told = 0;
    v.body.addEventListener('beforeinput', (event) => {
      const cell = tables.caretCell(v.body)?.cell;
      if (!cell?.dataset.cx || !cellX(cell).protect) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (Date.now() - told > 3000) { told = Date.now(); fail('tableP.isProtected'); }
    }, true);
  }

  const commands = {
    tableProperties: C('cmd.tableProperties', 'tableProperties', () => tableProperties(), inTable),
    tableRowsCols: C('cmd.tableRowsCols', 'tableRowsCols', () => tableRowsCols(), inTable),
    cellsDelete: C('cmd.cellsDelete', 'cellsDelete', () => cellsDelete(), inTable),
    tableCopyTurned: C('cmd.tableCopyTurned', 'tableCopyTurned', () => tableCopyTurned(), inTable),
    cellThousands: C('cmd.cellThousands', 'cellThousands', () => cellThousands(), inTable),
    cellDecimalMore: C('cmd.cellDecimalMore', 'cellDecimalMore', () => cellDecimalMore(), inTable),
    cellDecimalLess: C('cmd.cellDecimalLess', 'cellDecimalLess', () => cellDecimalLess(), inTable),
    tableCaption: C('cmd.tableCaption', 'tableCaption', () => tableCaption(), { ...inTable, checked: () => Boolean(at()?.table.caption) }),
    cellBlock: C('cmd.cellBlock', 'cellBlock', () => cellBlock(), { ...inTable, key: 'F5' }),
    cellBlockRow: C('cmd.cellBlockRow', 'cellBlockRow', () => cellLine('row')(), inTable),
    cellBlockCol: C('cmd.cellBlockCol', 'cellBlockCol', () => cellLine('col')(), inTable),
    tableSelect: C('cmd.tableSelect', 'tableSelect', () => tableSelect(), inTable),
  };
  const menus = { calc: ['sep', 'cellThousands', 'cellDecimalMore', 'cellDecimalLess'], change: ['sep', 'tableRowsCols', 'cellsDelete', 'tableCopyTurned'], look: ['tableCaption', 'tableProperties'], choose: ['cellBlock', 'cellBlockRow', 'cellBlockCol', 'tableSelect'] };
  const api = { tableProperties, tableCreate, tableRowsCols, cellsDelete, tableCopyTurned, cellBlock, tableSelect };
  return { commands, menus, api, wireView };
}
