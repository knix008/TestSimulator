// The table on a slide: cells picked by dragging, merged and split, filled, bordered and aligned; rows and
// columns added, removed, resized and evened out; the table's header, total and banded parts.
import { blockText, cellsIn, colsOf, evenCols, evenRows, heightsOf, insertCol, insertRow, mergeCells, newCell, ownerOf, removeCol, removeRow, rowsOf, setBorders, splitCell, wholeBlock, widthsOf } from './tablemodel.js';
import { section, row, num, select, seg, toggle, actions, buttons } from '../office/panel.js';
import { swatchMenu } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog } from '../ui/dialog.js';
import { pointerDrag } from '../ui/dom.js';
import { t } from '../i18n.js';
import { tablePen } from './tablepen.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const BORDERS = ['all', 'none', 'outside', 'inside', 'insideH', 'insideV', 'top', 'bottom', 'left', 'right', 'down', 'up', 'cross'];
const BORDER_ICONS = { all: 'tableBorders', none: 'shBorderNone', outside: 'shBorderOutside', inside: 'shBorderInside', insideH: 'slBorderH', insideV: 'slBorderV', top: 'shBorderTop', bottom: 'shBorderBottom', left: 'shBorderLeft', right: 'shBorderRight', down: 'slBorderDown', up: 'slBorderUp', cross: 'slBorderCross' };

export function tablePart(app, { ed, has, C }) {
  const pen = { color: '#000000', width: 1, dash: 'solid' };
  const table = (e = ed()) => (e?.selected?.length === 1 && e.selected[0].type === 'table' ? e.selected[0] : null);
  const hasTable = () => has() && Boolean(table());
  /** The cells commands work on: the dragged block, the cell being typed in, else the whole table. */
  function block(e, el = table(e)) {
    if (!el) return null;
    const t0 = el.table; const whole = { r0: 0, c0: 0, r1: rowsOf(t0) - 1, c1: colsOf(t0) - 1 };
    const b = e.cells?.id === el.id ? e.cells : e.editing?.id === el.id && e.editing.cell ? { r0: e.editing.cell[0], c0: e.editing.cell[1], r1: e.editing.cell[0], c1: e.editing.cell[1] } : null;
    if (!b) return { ...whole, all: true };
    return wholeBlock(t0, { r0: Math.min(b.r0, whole.r1), c0: Math.min(b.c0, whole.c1), r1: Math.min(b.r1, whole.r1), c1: Math.min(b.c1, whole.c1) });
  }
  /** Changes the table; the cells stay picked (`next`: the block picked afterwards). */
  function act(label, fn, next = null) {
    const e = ed(); const el = table(e);
    if (!el) return;
    const b = block(e, el); const typing = e.editing?.cell;
    if (e.editing) e.finishEditing();
    e.change(label, () => fn(e.find(el.id), b));
    const to = next?.(b) ?? (b.all ? null : b);
    if (to) { const [R, K] = [rowsOf(el.table) - 1, colsOf(el.table) - 1]; e.cells = { id: el.id, r0: Math.min(to.r0, R), c0: Math.min(to.c0, K), r1: Math.min(to.r1, R), c1: Math.min(to.c1, K) }; } else e.cells = null;
    if (typing && !next && to && to.r0 === to.r1) { const [r, c] = ownerOf(el.table, Math.min(typing[0], rowsOf(el.table) - 1), Math.min(typing[1], colsOf(el.table) - 1)); e.cells = null; e.startEditing(el.id, [r, c]); } else e.drawSelection();
    app.renderPanels('right');
  }
  const each = (label, fn) => act(label, (el, b) => { for (const [r, c, cell] of cellsIn(el.table, b)) fn(cell, r, c); });

  const addRow = (after) => act('tableRow', (el, b) => insertRow(el, after ? b.r1 + 1 : b.r0), (b) => { const r = after ? b.r1 + 1 : b.r0; return { r0: r, c0: 0, r1: r, c1: 1e6 }; });
  const addCol = (after) => act('tableCol', (el, b) => insertCol(el, after ? b.c1 + 1 : b.c0), (b) => { const c = after ? b.c1 + 1 : b.c0; return { r0: 0, c0: c, r1: 1e6, c1: c }; });
  const dropRows = () => act('tableRow', (el, b) => { if (b.r1 - b.r0 + 1 >= rowsOf(el.table)) { ed().slide.elements = ed().slide.elements.filter((x) => x !== el); return; } for (let r = b.r1; r >= b.r0; r -= 1) removeRow(el, r); }, () => null);
  const dropCols = () => act('tableCol', (el, b) => { if (b.c1 - b.c0 + 1 >= colsOf(el.table)) { ed().slide.elements = ed().slide.elements.filter((x) => x !== el); return; } for (let c = b.c1; c >= b.c0; c -= 1) removeCol(el, c); }, () => null);
  async function split(arg) {
    const v = given(arg) ?? await formDialog({ title: t('cmd.splitCell'), icon: 'splitCell', fields: [
      { id: 'rows', label: t('table.rows'), icon: 'rowBelow', type: 'number', value: 1, min: 1, max: 20, step: 1 },
      { id: 'cols', label: t('table.cols'), icon: 'colRight', type: 'number', value: 2, min: 1, max: 20, step: 1 },
    ] });
    const n = (x) => Math.max(1, Math.min(20, Math.round(Number(x)) || 1));
    if (v) act('splitCell', (el, b) => splitCell(el, b.r0, b.c0, n(v.rows), n(v.cols)), (b) => ({ r0: b.r0, c0: b.c0, r1: b.r0, c1: b.c0 }));
  }
  const border = (which) => act('cellBorders', (el, b) => setBorders(el.table, b, which, which === 'none' ? { ...pen, width: 0 } : pen));
  function borderMenu(anchor) {
    showMenu([...BORDERS.map((k) => ({ label: t(`slide.border.${k}`), icon: BORDER_ICONS[k], run: () => border(k) })), 'sep',
      { label: t('slide.color'), icon: 'lineColor', run: () => swatchMenu(anchor, (c) => { pen.color = c ?? '#000000'; app.renderPanels('right'); }, { current: pen.color }) },
      { label: t('slide.lineWidth'), icon: 'lineWeight', items: [0.5, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => ({ label: `${w} pt`, icon: 'lineWeight', checked: pen.width === w ? true : undefined, run: () => { pen.width = w; app.renderPanels('right'); } })) },
      { label: t('slide.dash'), icon: 'linePattern', items: ['solid', 'dash', 'dot', 'dashDot', 'longDash'].map((d) => ({ label: t(`slide.dash.${d}`), icon: 'linePattern', checked: pen.dash === d ? true : undefined, run: () => { pen.dash = d; app.renderPanels('right'); } })) },
    ], anchor);
  }
  const fill = (color) => each('cellFill', (cell) => { if (color) cell.fill = { type: 'solid', color }; else cell.fill = { type: 'none' }; });
  const pick = (what) => {
    const e = ed(); const el = table(e); const b = block(e, el); const [R, K] = [rowsOf(el.table) - 1, colsOf(el.table) - 1];
    if (e.editing) e.finishEditing();
    e.cells = { id: el.id, ...(what === 'row' ? { r0: b.r0, r1: b.r1, c0: 0, c1: K } : what === 'col' ? { r0: 0, r1: R, c0: b.c0, c1: b.c1 } : { r0: 0, c0: 0, r1: R, c1: K }) };
    e.drawSelection(); app.renderPanels('right');
  };

  // ───────────────────────── on the slide

  const cellAt = (e, el, event) => { const td = document.elementsFromPoint(event.clientX, event.clientY).find((n) => n.matches?.('td[data-r]') && e.canvas.contains(n)); const own = td?.closest('.sp-el'); return td && own?.dataset.id === el.id ? [Number(td.dataset.r), Number(td.dataset.c)] : null; };
  const places = (list) => { let at = 0; return list.map((v) => (at += v)); };
  function overlay(e) {
    const el = table(e);
    if (!el) { if (!e.selection.length) e.cells = null; return ''; }
    const s = e.scale; let html = '';
    const xs = places(widthsOf(el)); const hs = heightsOf(el); const k = el.h / Math.max(1, hs.reduce((a, b) => a + b, 0)); const ys = places(hs).map((y) => y * k);
    if (e.cells?.id === el.id) {
      const b = block(e, el);
      const tds = [...e.canvas.querySelectorAll(`.sp-el[data-id="${CSS.escape(el.id)}"] td[data-r]`)].filter((td) => Number(td.dataset.r) >= b.r0 && Number(td.dataset.r) <= b.r1 && Number(td.dataset.c) >= b.c0 && Number(td.dataset.c) <= b.c1);
      const f = e.frame.getBoundingClientRect(); const rects = tds.map((td) => td.getBoundingClientRect());
      if (rects.length) { const [x0, y0, x1, y1] = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top)), Math.max(...rects.map((r) => r.right)), Math.max(...rects.map((r) => r.bottom))]; html += `<div class="sl-cells" style="left:${x0 - f.left}px;top:${y0 - f.top}px;width:${x1 - x0}px;height:${y1 - y0}px"></div>`; }
    }
    if (!el.rot && !el.locked) {
      html += xs.slice(0, -1).map((x, i) => `<i class="sl-col-edge" data-col-edge="${i}" style="left:${(el.x + x) * s}px;top:${el.y * s}px;height:${el.h * s}px"></i>`).join('');
      html += ys.slice(0, -1).map((y, i) => `<i class="sl-row-edge" data-row-edge="${i}" style="left:${el.x * s}px;top:${(el.y + y) * s}px;width:${el.w * s}px"></i>`).join('');
    }
    return html;
  }
  function overlayDown(e, event) {
    const el = table(e);
    if (!el) return false;
    const col = event.target.closest?.('[data-col-edge]'); const rowEdge = event.target.closest?.('[data-row-edge]');
    if (col || rowEdge) {
      if (e.editing) e.finishEditing();
      const before = e.snapshot(); const i = Number((col ?? rowEdge).dataset[col ? 'colEdge' : 'rowEdge']);
      const w0 = [...widthsOf(el)]; const h0 = [...heightsOf(el)]; const height = el.h;
      pointerDrag(event, {
        threshold: 1,
        move: (dx, dy) => {
          if (col) { const d = Math.max(8 - w0[i], Math.min(w0[i + 1] - 8, dx / e.scale)); el.table.colWidths = w0.map((w, k) => (k === i ? w + d : k === i + 1 ? w - d : w)); } else { const d = Math.max(6 - h0[i], dy / e.scale); el.table.rowHeights = h0.map((h, k) => (k === i ? h + d : h)); el.h = height + d; }
          e.renderElement(el); e.drawSelection();
        },
        end: (ev, moved) => { if (moved) e.pushed('tableSize', before); },
      });
      return true;
    }
    // A press near the table's edge moves it; inside it picks cells (a click goes on to typing).
    if (event.target.closest?.('[data-handle]')) return false;
    const at = cellAt(e, el, event);
    if (!at || el.locked) return false;
    const p = e.point(event); const rim = 5 / e.scale;
    if (p.x < el.x + rim || p.y < el.y + rim || p.x > el.x + el.w - rim || p.y > el.y + el.h - rim) return false;
    if (e.editing) e.finishEditing();
    const from = event.shiftKey && e.cells?.id === el.id ? [e.cells.r0, e.cells.c0] : at;
    let picked = event.shiftKey;
    const put = (to) => { const b = wholeBlock(el.table, { r0: from[0], c0: from[1], r1: to[0], c1: to[1] }); e.cells = { id: el.id, ...b }; e.drawSelection(); };
    if (picked) put(at); else e.cells = null;
    pointerDrag(event, {
      move: (dx, dy, ev) => { const to = cellAt(e, el, ev); if (to && (picked || to[0] !== at[0] || to[1] !== at[1])) { picked = true; put(to); } },
      end: (ev) => { if (picked) { app.renderPanels('right'); return; } e.cells = null; const [r, c] = ownerOf(el.table, ...at); e.startEditing(el.id, [r, c], { x: ev.clientX, y: ev.clientY }); },
    });
    return true;
  }
  /** Keys with cells picked: Delete empties them, copy takes them as text; true when done. */
  function cellKey(e, event) {
    const el = table(e);
    if (!el || e.cells?.id !== el.id) return false;
    if (event.key === 'Delete' || event.key === 'Backspace') { each('cellClear', (cell) => { cell.text = newCell(cell).text; }); return true; }
    if (event.key === 'Escape') { e.cells = null; e.drawSelection(); return true; }
    if (event.key === 'Enter' || event.key === 'F2') { const { r0, c0 } = e.cells; e.cells = null; e.startEditing(el.id, [r0, c0]); return true; }
    return false;
  }
  const cellsText = (e) => { const el = table(e); return el && e.cells?.id === el.id ? blockText(el.table, block(e, el)) : null; };
  /** Rows and columns copied as text go into the cells from the first picked one on; true when pasted. */
  function pasteCells(e, text) {
    const el = table(e);
    if (!el || e.cells?.id !== el.id || !text) return false;
    const grid = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t')); const b = block(e, el);
    act('paste', (x) => {
      grid.forEach((line, i) => { if (b.r0 + i >= rowsOf(x.table)) insertRow(x, rowsOf(x.table)); line.forEach((value, j) => { const [r, c] = [b.r0 + i, b.c0 + j]; const cell = x.table.rows[r]?.[c]; if (!cell || cell.hMerge || cell.vMerge) return; const body = newCell(cell).text; body.paragraphs[0].runs[0].text = value; cell.text = body; }); });
    });
    return true;
  }

  // ───────────────────────── the panel

  function tableSection(e, el, fillRows) {
    const b = block(e, el); const first = cellsIn(el.table, b)[0]?.[2]; const ins = first?.text?.insets ?? [7.2, 3.6, 7.2, 3.6];
    const all = b.all;
    const colW = widthsOf(el).slice(b.c0, b.c1 + 1); const rowH = heightsOf(el).slice(b.r0, b.r1 + 1);
    return section('table', t('slide.table'), [
      row('tableHeader', t('slide.headerRow'), toggle('firstRow', el.table.firstRow !== false)),
      row('shTblTotalRow', t('slide.totalRow'), toggle('lastRow', Boolean(el.table.lastRow))),
      row('shTblFirstCol', t('slide.firstCol'), toggle('firstCol', Boolean(el.table.firstCol))),
      row('shTblLastCol', t('slide.lastCol'), toggle('lastCol', Boolean(el.table.lastCol))),
      row('table', t('slide.bandRows'), toggle('bandRows', el.table.bandRows !== false)),
      row('shTblBandedCols', t('slide.bandCols'), toggle('bandCols', Boolean(el.table.bandCols))),
      buttons([['sl.tableStyle', 'slTableStyle', t('slide.tableStyle')]]),
      actions([['tableAddRow', 'rowBelow', t('cmd.rowBelow')], ['tableAddCol', 'colRight', t('cmd.colRight')], ['tableDelRow', 'rowDelete', t('cmd.rowDelete')], ['tableDelCol', 'colDelete', t('cmd.colDelete')]]),
    ].join('')) + section('cellShading', t('slide.cellFill'), fillRows(first?.fill ?? { type: 'none' })) + section('cellOptions', all ? t('slide.allCells') : t('slide.pickedCells'), [
      buttons([['sl.mergeCells', 'mergeCells', t('cmd.mergeCells')], ['sl.splitCell', 'splitCell', t('cmd.splitCell')], ['sl.cellFill', 'cellShading', t('slide.cellFill')], ['sl.cellBorders', 'cellBorders', t('slide.cellBorders')], ['sl.rowsEven', 'rowsEven', t('slide.rowsEven')], ['sl.colsEven', 'colsEven', t('slide.colsEven')]]),
      row('valignMiddle', t('sheet.fmt.vAlign'), seg('cellVAlign', first?.text?.vAlign ?? 'middle', [['top', 'valignTop', t('sheet.v.top')], ['middle', 'valignMiddle', t('sheet.v.middle')], ['bottom', 'valignBottom', t('sheet.v.bottom')]])),
      row('sizeWidth', t('slide.colWidth'), num('cellColW', colW.reduce((a, v) => a + v, 0) / colW.length, 8, 5000, 1, 'pt')),
      row('sizeHeight', t('slide.rowHeight'), num('cellRowH', rowH.reduce((a, v) => a + v, 0) / rowH.length, 6, 5000, 1, 'pt')),
      ...[['cellInsL', 0, 'left'], ['cellInsT', 1, 'top'], ['cellInsR', 2, 'right'], ['cellInsB', 3, 'bottom']].map(([k, i, side]) => row('margins', t(`slide.inset.${side}`), num(k, ins[i], 0, 200, 1, 'pt'))),
      row('lineWeight', t('slide.borderWidth'), num('cellPenW', pen.width, 0.25, 30, 0.25, 'pt')),
      row('linePattern', t('slide.dash'), select('cellPenDash', pen.dash, ['solid', 'dash', 'dot', 'dashDot', 'longDash'].map((d) => [d, t(`slide.dash.${d}`)]))),
    ].join(''));
  }
  function onField(key, value, input, e) {
    const el = table(e); const n = Number(value);
    if (!el) return false;
    if (['lastRow', 'firstCol', 'lastCol', 'bandCols'].includes(key)) { e.updateSelected('table', (x) => { if (input?.checked) x.table[key] = true; else delete x.table[key]; }); return true; }
    if (key === 'cellVAlign') { each('vAlign', (cell) => { cell.text = { ...(cell.text ?? { paragraphs: [{ runs: [{ text: '' }] }] }), vAlign: value }; }); return true; }
    if (key === 'cellPenW') { pen.width = Math.max(0.25, n || 1); return true; }
    if (key === 'cellPenDash') { pen.dash = value; return true; }
    if (key === 'cellColW' && n > 0) { act('tableSize', (x, b) => { const w = widthsOf(x); for (let i = b.c0; i <= b.c1; i += 1) w[i] = n; x.w = w.reduce((a, v) => a + v, 0); }); return true; }
    if (key === 'cellRowH' && n > 0) { act('tableSize', (x, b) => { const h = heightsOf(x); for (let i = b.r0; i <= b.r1; i += 1) h[i] = n; x.h = h.reduce((a, v) => a + v, 0); }); return true; }
    const side = { cellInsL: 0, cellInsT: 1, cellInsR: 2, cellInsB: 3 }[key];
    if (side !== undefined) { each('insets', (cell) => { const ins = [...(cell.text?.insets ?? [7.2, 3.6, 7.2, 3.6])]; ins[side] = Math.max(0, n || 0); cell.text = { ...(cell.text ?? { paragraphs: [{ runs: [{ text: '' }] }] }), insets: ins }; }); return true; }
    return false;
  }
  function onAct(kind) {
    const run = { tableAddRow: () => addRow(true), tableAddCol: () => addCol(true), tableDelRow: () => { const e = ed(); if (block(e).all) e.cells = { id: table(e).id, r0: rowsOf(table(e).table) - 1, r1: rowsOf(table(e).table) - 1, c0: 0, c1: 0 }; dropRows(); }, tableDelCol: () => { const e = ed(); if (block(e).all) { const k = colsOf(table(e).table) - 1; e.cells = { id: table(e).id, r0: 0, r1: 0, c0: k, c1: k }; } dropCols(); } }[kind];
    if (!run || !hasTable()) return false;
    run();
    return true;
  }

  const on = { enabled: hasTable };
  const commands = {
    'sl.rowAbove': C('cmd.rowAbove', 'rowAbove', () => addRow(false), on),
    'sl.rowBelow': C('cmd.rowBelow', 'rowBelow', () => addRow(true), on),
    'sl.colLeft': C('cmd.colLeft', 'colLeft', () => addCol(false), on),
    'sl.colRight': C('cmd.colRight', 'colRight', () => addCol(true), on),
    'sl.rowDelete': C('cmd.rowDelete', 'rowDelete', () => dropRows(), on),
    'sl.colDelete': C('cmd.colDelete', 'colDelete', () => dropCols(), on),
    'sl.pickRow': C('slide.pickRow', 'slPickRow', () => pick('row'), on),
    'sl.pickCol': C('slide.pickCol', 'slPickCol', () => pick('col'), on),
    'sl.mergeCells': C('cmd.mergeCells', 'mergeCells', () => act('mergeCells', (el, b) => mergeCells(el.table, b)), { enabled: () => { if (!hasTable()) return false; const b = block(ed()); return cellsIn(table().table, b).length > 1; } }),
    'sl.splitCell': C('cmd.splitCell', 'splitCell', split, on),
    'sl.cellFill': C('slide.cellFill', 'cellShading', (arg) => (given(arg) ? fill(given(arg).color) : swatchMenu(app.anchor('sl.cellFill'), fill, { none: true })), on),
    'sl.cellBorders': C('slide.cellBorders', 'cellBorders', (arg) => { const v = given(arg); if (!v) { borderMenu(app.anchor('sl.cellBorders')); return; } Object.assign(pen, v.pen ?? {}); border(v.which); }, on),
    'sl.cellVAlign': C('slide.cellVAlign', 'valignTop', (arg) => (given(arg) ? onField('cellVAlign', given(arg).to, null, ed()) : showMenu(['top', 'middle', 'bottom'].map((v) => ({ label: t(`sheet.v.${v}`), icon: { top: 'valignTop', middle: 'valignMiddle', bottom: 'valignBottom' }[v], run: () => onField('cellVAlign', v, null, ed()) })), app.anchor('sl.cellVAlign'))), on),
    'sl.rowsEven': C('slide.rowsEven', 'rowsEven', () => act('tableSize', (el, b) => evenRows(el, b)), on),
    'sl.colsEven': C('slide.colsEven', 'colsEven', () => act('tableSize', (el, b) => evenCols(el, b)), on),
    'sl.drawTable': C('tbgap.drawTable', 'tbDrawTable', () => tablePen(ed(), 'draw'), { checked: () => has() && ed().tablePen?.kind === 'draw' }),
    'sl.tableEraser': C('tbgap.eraser', 'tbTableEraser', () => tablePen(ed(), 'erase'), { enabled: () => has() && (Boolean(ed().tablePen) || Boolean(ed().slide?.elements.some((x) => x.type === 'table'))), checked: () => has() && ed().tablePen?.kind === 'erase' }),
  };
  const menuIds = ['sl.rowAbove', 'sl.rowBelow', 'sl.colLeft', 'sl.colRight', 'sep', 'sl.rowDelete', 'sl.colDelete', 'sep', 'sl.pickRow', 'sl.pickCol', 'sep', 'sl.mergeCells', 'sl.splitCell', 'sep', 'sl.cellFill', 'sl.cellBorders', 'sl.cellVAlign', 'sl.rowsEven', 'sl.colsEven', 'sep', 'sl.drawTable', 'sl.tableEraser', 'sep', 'sl.tableStyle'];
  const firstCell = (e) => { const el = table(e); return el ? cellsIn(el.table, block(e, el))[0]?.[2] : null; };
  return { commands, menuIds, section: tableSection, each, firstCell, overlay, overlayDown, onField, onAct, hooks: { cellKey, cellsText, pasteCells } };
}
