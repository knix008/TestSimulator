// The word processor's table tools beside rows, columns and merging: the styles' gallery, formulas and
// block sums, series, even rows and columns, fitting, splitting and joining, tables to text, borders
// with diagonal lines and patterns, cell and table options, sorting by several keys, rows turned into
// columns. wordobjects.js joins them with the picture and review tools. Every function that asks takes
// the answers instead (`values`).
import { formDialog } from './ui/dialog.js';
import { t } from './i18n.js';
import * as fmt from './editor/format.js';
import * as tables from './editor/tables.js';
import * as ops from './editor/tableops.js';
import { tableX, setTableX, cellX, setCellX, lineParts, PATTERNS, DIRECTIONS } from './editor/tablelook.js';
import { tableStyle, lookOf, installTableStyles, ALL_TABLE_STYLES, LOOK_PARTS } from './editor/tablestyles.js';
import { recalculate, calcFields, calcOf, usualFormula, numberIn, formatNumber, NUMBER_FORMATS, Calculator, columnName } from './editor/tableformula.js';
import { openTableStyles, styleName } from './ui/tablewindows.js';
import { customLists } from './sheet/analysis.js';
import { icon } from './icons.js';
import { tableDialogs, drawLines, lineOf, LINE_KINDS } from './tabledialogs.js';
import { splitInto } from './editor/tablecells.js';
import { escapeHtml } from './ui/dom.js';

const round = (v) => Math.round(v * 100) / 100;
const BORDER_SIDES = ['all', 'outer', 'inner', 'innerH', 'innerV', 'top', 'right', 'bottom', 'left'];

export function tableTools(ctx) {
  const { C, keeping } = ctx;
  installTableStyles();
  const view = () => ctx.view();
  /** The caret's cell, row and table (the last place of the caret when a panel has the focus). */
  function at() {
    if (!ctx.onDoc()) return null;
    const range = ctx.lastRange();
    const node = range?.startContainer;
    if (!node?.isConnected || !view()?.el.contains(node)) return null;
    const cell = (node.nodeType === 1 ? node : node.parentElement)?.closest('td, th');
    const root = fmt.editableRoot(node) ?? view().body;
    return cell && root.contains(cell) ? { cell, row: cell.parentElement, table: cell.closest('table'), root } : null;
  }
  const inTable = { enabled: () => Boolean(at()) };
  // (Measured as it is without its pages: what the layout puts between its rows is no part of the table.)
  const edit = (fn) => {
    const rules = view()?.pushStyle;
    const was = rules?.textContent ?? '';
    const done = ctx.edit('table', (r) => { if (rules) rules.textContent = ''; return fn(r); });
    if (!done && rules && !rules.textContent) rules.textContent = was; if (done) ctx.renderRightPanel(); return done; };
  const fail = (key) => { ctx.notify('info', t(key)); return false; };
  const zoom = () => view().zoom || 1;
  const form = (params, values) => (values ? Promise.resolve(values) : keeping(() => formDialog(params)));
  const num = (id, label, icon2, value, more = {}) => ({ id, label: t(label), icon: icon2, type: 'number', value: round(value), min: 0, step: 0.5, ...more });
  const sel = (id, label, icon2, value, options) => ({ id, label: t(label), icon: icon2, type: 'select', value, options });

  // ── styles

  /** values: { style, look } */
  async function tableStyles(values = null) {
    const here = at();
    if (!here) return false;
    const { table } = here;
    const given = values ?? await keeping(() => openTableStyles({ style: table.dataset.style ?? '', look: lookOf(table) }));
    if (!given) return false;
    return edit((r) => {
      const now = tables.caretCell(r);
      if (!now) return false;
      if (given.style !== undefined) applyStyle(now.table, given.style);
      if (given.look !== undefined) setLook(now.table, given.look);
      return true;
    });
  }
  function applyStyle(table, id) {
    table.dataset.style = id;
    const { borders } = tableStyle(id) ?? {};
    if (borders) { table.dataset.borders = borders; table.className = borders; }
  }
  function setLook(table, look) {
    const parts = LOOK_PARTS.filter((p) => look.includes(p)).join('');
    const usual = tableStyle(table.dataset.style)?.look ?? 'h';
    const same = parts.length === usual.length && [...parts].every((p) => usual.includes(p));
    setTableX(table, { look: same ? '' : parts || '-' });
  }
  const toggleLook = (part) => edit((r) => {
    const now = tables.caretCell(r);
    if (!now) return false;
    const look = lookOf(now.table);
    setLook(now.table, look.includes(part) ? look.replace(part, '') : look + part);
    return true;
  });

  // ── formulas

  /** values: { formula, format } */
  async function tableFormula(values = null, field = null) {
    const here = field ? { cell: field.closest('td, th') } : at();
    if (!here?.cell) return false;
    const { cell } = here;
    const old = calcFields(cell).find((f) => f.closest('td, th') === cell);
    const now = old ? calcOf(old) : { formula: usualFormula(cell), format: '' };
    const table = cell.closest('table');
    const place = new Calculator(table).place.get(cell);
    const formats = [...new Set([now.format, ...NUMBER_FORMATS])];
    const given = await form({
      title: t('cmd.tableFormula'), icon: 'tableFormula', width: 520, labelWidth: 150, note: t('formula.note'),
      fields: [
        { id: 'cell', label: t('formula.cell'), icon: 'table', type: 'info', value: `${columnName(place.c)}${place.r + 1}` },
        { id: 'formula', label: t('formula.formula'), icon: 'tableFormula', type: 'text', value: now.formula },
        sel('format', 'formula.format', 'numberFormat', now.format, formats.map((f) => [f, f ? `${f}  →  ${formatNumber(f.includes('%') ? 0.256 : 1234.5, f)}` : t('formula.plain')])),
      ],
    }, values);
    if (!given?.formula?.trim()) return false;
    let result = null;
    edit(() => { result = ops.putFormula(cell, given.formula, given.format ?? ''); recalculate(table); return true; });
    if (result?.error) ctx.notify('info', t(`formula.error.${result.error}`));
    return result;
  }
  function tableRecalc() {
    let changed = 0;
    const v = view();
    if (!calcFields(v.body).length && !calcFields(v.notes).length) return fail('formula.none');
    ctx.edit('table', () => { changed = recalculate(v.body) + recalculate(v.notes); return changed > 0; });
    ctx.notify('success', t('formula.done', { n: changed }));
    return changed;
  }
  const blockCalc = (fn) => {
    const here = at();
    if (!here) return false;
    // The format of the numbers: with thousands when the cells write them so.
    const texts = [...here.table.querySelectorAll('.cell-selected')].map((c) => c.textContent);
    const decimals = Math.max(0, ...texts.filter((x) => numberIn(x) !== null).map((x) => (/\.(\d+)/.exec(x)?.[1] ?? '').length));
    const comma = texts.some((x) => /\d,\d{3}/.test(x));
    const format = comma || (decimals && fn !== 'AVERAGE') ? `${comma ? '#,##0' : '0'}${decimals ? `.${'0'.repeat(decimals)}` : ''}` : '';
    let out = null;
    edit((r) => { out = ops.blockCalc(r, fn, format); return Boolean(out?.made); });
    if (out && !out.made) ctx.notify('info', out.value === null ? t('block.empty') : t('block.result', { name: t(`block.${fn}`), value: formatNumber(out.value, '#,##0.######'), n: out.count }));
    return out;
  };
  function cellSeries() {
    let n = 0;
    edit((r) => { n = ops.fillSeries(r, customLists()); return n > 0; });
    return n || fail('series.hint');
  }

  // ── sizes, two tables, text

  const change = (fn, hint) => () => edit(fn) || fail(hint);
  const tableRowsEven = change((r) => ops.distributeRows(r, zoom()), 'table.no');
  const tableColsEven = change((r) => ops.distributeColumns(r, zoom()), 'table.no');
  const fit = (how) => change((r) => ops.fitTable(r, how, { zoom: zoom(), width: view().textWidth(tables.caretCell(r).table) }), 'table.no');
  const tableBreak = change((r) => ops.splitTable(r), 'table.breakHint');
  const tableJoin = change((r) => ops.joinTables(r), 'table.joinHint');
  const tableTranspose = change((r) => ops.transpose(r), 'table.no');
  async function splitCells(values = null) {
    if (!at()) return false;
    const given = await form({ title: t('cmd.splitCells'), icon: 'cellsSplit', fields: [
      num('cols', 'form.cols', 'colRight', 2, { min: 1, max: 40, step: 1 }),
      num('rows', 'form.rows', 'rowBelow', 1, { min: 1, max: 40, step: 1 }),
      { id: 'even', label: t('tableP.even'), icon: 'rowsEven', type: 'checkbox', value: false },
      { id: 'merge', label: t('tableP.mergeFirst'), icon: 'mergeCells', type: 'checkbox', value: false },
    ] }, values);
    if (!given) return false;
    return edit((r) => splitInto(r, Math.round(given.rows) || 1, Math.round(given.cols) || 1, { even: given.even, merge: given.merge, zoom: zoom() }));
  }
  async function tableToText(values = null) {
    if (!at()) return false;
    const given = await form({ title: t('cmd.tableToText'), icon: 'tableToText', fields: [
      sel('separator', 'toText.separator', 'tabStops', '\t', [['\t', t('toText.tab')], [', ', t('toText.comma')], ['; ', t('toText.semicolon')], [' | ', t('toText.bar')], ['paragraph', t('toText.paragraph')]]),
    ] }, values);
    return Boolean(given) && edit((r) => ops.tableToText(r, given.separator));
  }

  // ── borders, cells, the table

  /** values: { sides, line, width, color, diagonal, pattern, patternColor, shading } */
  async function cellBorders(values = null) {
    const here = at();
    if (!here) return false;
    const x = cellX(here.cell);
    // The line the cell has of its own (a side's, else a diagonal one): what the dialog begins with.
    const css = here.cell.style;
    const side = ['Top', 'Bottom', 'Left', 'Right'].find((s) => css[`border${s}Style`] && css[`border${s}Style`] !== 'hidden');
    const own = side ? { width: parseFloat(css[`border${side}Width`]) || 0.5, style: css[`border${side}Style`], color: fmt.rgbToHex(css[`border${side}Color`]) || '#000000' } : lineParts(x.diagonalDown) ?? lineParts(x.diagonalUp);
    const given = await form({
      title: t('cmd.cellBorders'), icon: 'cellBorders', width: 500, labelWidth: 170,
      fields: [
        sel('sides', 'cellB.sides', 'tableBorders', 'all', [['', t('cellB.keep')], ...BORDER_SIDES.map((s) => [s, t(`cellB.${s}`)])]),
        sel('line', 'cellB.line', 'lineStyle', (side && x.kinds?.[{ Top: 0, Right: 1, Bottom: 2, Left: 3 }[side]]) || (own?.style ?? 'solid'), [...LINE_KINDS.map((s) => [s, t(`lineStyle.${s}`)]), ['hidden', t('cellB.none')], ['', t('cellB.table')]]),
        num('width', 'cellB.width', 'lineWeight', own?.width ?? 0.5, { min: 0.25, max: 12, step: 0.25 }),
        { id: 'color', label: t('cellB.color'), icon: 'lineColor', type: 'color', value: own?.color ?? '#000000' },
        sel('diagonal', 'cellB.diagonal', 'cellDiagonal', x.diagonalDown && x.diagonalUp ? 'both' : x.diagonalDown ? 'down' : x.diagonalUp ? 'up' : '', [['', t('cellB.none')], ['down', '＼'], ['up', '／'], ['both', '╳']]),
        sel('pattern', 'cellB.pattern', 'cellPattern', x.pattern ?? '', [['', t('cellB.none')], ...Object.keys(PATTERNS).map((p) => [p, t(`pattern.${p}`)])]),
        { id: 'patternColor', label: t('cellB.patternColor'), icon: 'palette', type: 'color', value: x.patternColor ?? '#808080' },
      ],
    }, values);
    if (!given) return false;
    const line = given.line === '' ? '' : given.line === 'hidden' ? 'hidden' : `${given.width || 0.5}pt ${lineOf(given.line ?? 'solid').style} ${given.color ?? '#000000'}`;
    const diag = given.line && given.line !== 'hidden' ? line : `${given.width || 0.5}pt solid ${given.color ?? '#000000'}`;
    return edit((r) => {
      if (given.sides) drawLines(r, given.sides, line, lineOf(given.line ?? 'solid').kind);
      const more = {};
      if (given.diagonal !== undefined) { more.diagonalDown = /down|both/.test(given.diagonal) ? diag : ''; more.diagonalUp = /up|both/.test(given.diagonal) ? diag : ''; }
      if (given.pattern !== undefined) { more.pattern = given.pattern; more.patternColor = given.pattern ? given.patternColor ?? '#808080' : ''; }
      return ops.setCells(r, more);
    });
  }

  const usualMargins = (table) => tableX(table).margins ?? [3, 6, 3, 6];
  /** values: { valign, direction, own, top, right, bottom, left, noWrap, shading } */
  async function cellOptions(values = null) {
    const here = at();
    if (!here) return false;
    const x = cellX(here.cell);
    const m = x.margins ?? usualMargins(here.table);
    const given = await form({
      title: t('cmd.cellOptions'), icon: 'cellOptions', width: 480, labelWidth: 190,
      fields: [
        sel('valign', 'insp.cellAlign', 'valignMiddle', here.cell.style.verticalAlign || 'top', ['top', 'middle', 'bottom'].map((v) => [v, t(`valign.${v}`)])),
        sel('direction', 'cellO.direction', 'textDirection', x.direction ?? '', DIRECTIONS.map((d) => [d, t(`direction.${d || 'across'}`)])),
        { id: 'noWrap', label: t('cellO.noWrap'), icon: 'noWrap', type: 'checkbox', value: Boolean(x.noWrap) },
        { id: 'own', label: t('cellO.own'), icon: 'margins', type: 'checkbox', value: Boolean(x.margins) },
        ...['top', 'right', 'bottom', 'left'].map((s, i) => num(s, `cellO.${s}`, { top: 'valignTop', right: 'alignRight', bottom: 'valignBottom', left: 'alignLeft' }[s], m[i], { max: 100 })),
      ],
    }, values);
    if (!given) return false;
    return edit((r) => {
      if (given.valign) tables.setCellAlign(r, given.valign);
      const more = {};
      if (given.direction !== undefined) more.direction = given.direction;
      if (given.noWrap !== undefined) more.noWrap = given.noWrap;
      if (given.own !== undefined) more.margins = given.own ? ['top', 'right', 'bottom', 'left'].map((s, i) => Number(given[s] ?? m[i]) || 0) : [];
      return ops.setCells(r, more);
    });
  }

  /** values: { caption, captionSide, headerRows, keepRows, top … left, spacing, indent, alt } */
  async function tableOptions(values = null) {
    const here = at();
    if (!here) return false;
    const { table } = here;
    const x = tableX(table);
    const m = usualMargins(table);
    const given = await form({
      title: t('cmd.tableOptions'), icon: 'tableOptions', width: 520, labelWidth: 210, maxHeight: 460,
      fields: [
        { id: 'caption', label: t('insp.caption'), icon: 'textTool', type: 'text', value: table.querySelector(':scope > caption')?.textContent ?? '' },
        sel('captionSide', 'tableO.captionSide', 'caption', x.captionSide ?? '', [['', t('tableO.above')], ['bottom', t('tableO.below')]]),
        num('headerRows', 'insp.headerRows', 'tableHeader', tables.headerRows(table), { max: table.rows.length, step: 1 }),
        { id: 'keepRows', label: t('tableO.keepRows'), icon: 'keepLines', type: 'checkbox', value: Boolean(x.keepRows) },
        ...['top', 'right', 'bottom', 'left'].map((s, i) => num(s, `cellO.${s}`, { top: 'valignTop', right: 'alignRight', bottom: 'valignBottom', left: 'alignLeft' }[s], m[i], { max: 100 })),
        num('spacing', 'tableO.spacing', 'tableSpacing', x.spacing ?? 0, { max: 40 }),
        num('indent', 'tableO.indent', 'indentMore', x.indent ?? 0, { max: 400 }),
        { id: 'alt', label: t('insp.alt'), icon: 'altText', type: 'text', value: x.alt ?? '' },
      ],
    }, values);
    if (!given) return false;
    return edit((r) => {
      const now = tables.caretCell(r);
      if (!now) return false;
      if (given.caption !== undefined) setCaption(now.table, given.caption);
      const more = {};
      for (const k of ['captionSide', 'keepRows', 'spacing', 'indent', 'alt']) if (given[k] !== undefined) more[k] = given[k];
      if (given.top !== undefined) { const list = ['top', 'right', 'bottom', 'left'].map((s, i) => Number(given[s] ?? m[i]) || 0); more.margins = list.join() === '3,6,3,6' ? [] : list; }
      setTableX(now.table, more);
      if (given.headerRows !== undefined) tables.setHeaderRows(r, Math.max(0, Math.round(given.headerRows)));
      return true;
    });
  }
  function setCaption(table, text) {
    let caption = table.querySelector(':scope > caption');
    if (!text.trim()) { caption?.remove(); return; }
    if (!caption) { caption = document.createElement('caption'); table.prepend(caption); }
    if (caption.textContent !== text) caption.textContent = text;
  }

  // ── order

  /** values: { header, matchCase, keys: [{ col, type, descending }] } or the dialog's col0, type0, dir0 … */
  async function tableSort(values = null) {
    const here = at();
    if (!here) return false;
    const { table } = here;
    const place = new Calculator(table).place.get(here.cell);
    const columns = Math.max(...[...table.rows].map((row) => [...row.cells].reduce((n, c) => n + c.colSpan, 0)));
    const heads = [...(table.rows[0]?.cells ?? [])];
    const label = (c) => `${columnName(c)}${heads[c]?.textContent.trim() ? ` — ${heads[c].textContent.trim().slice(0, 24)}` : ''}`;
    const cols = Array.from({ length: columns }, (_, c) => [String(c), label(c)]);
    const key = (i) => [
      sel(`col${i}`, i ? 'sort.then' : 'sort.by', 'tableSort', i ? '' : String(place.c), i ? [['', t('sort.none')], ...cols] : cols),
      sel(`type${i}`, 'sort.type', 'numberFormat', 'auto', ['auto', 'text', 'number', 'date'].map((k) => [k, t(`sort.${k}`)])),
      sel(`dir${i}`, 'sort.order', 'sortRows', 'asc', [['asc', t('sort.asc')], ['desc', t('sort.desc')]]),
    ];
    const given = await form({ title: t('cmd.tableSort'), icon: 'tableSort', width: 500, labelWidth: 170, fields: [...key(0), ...key(1), ...key(2),
      { id: 'header', label: t('sort.header'), icon: 'tableHeader', type: 'checkbox', value: tables.headerRows(table) > 0 },
      { id: 'matchCase', label: t('sort.case'), icon: 'caseChange', type: 'checkbox', value: false }] }, values);
    if (!given) return false;
    const keys = given.keys ?? [0, 1, 2].filter((i) => given[`col${i}`] !== '' && given[`col${i}`] !== undefined).map((i) => ({ col: Number(given[`col${i}`]), type: given[`type${i}`], descending: given[`dir${i}`] === 'desc' }));
    return edit((r) => {
      // (The rows move: the caret goes with its cell, or is put back there.)
      const now = tables.caretCell(r);
      const done = Boolean(now) && ops.sortTable(r, keys, given);
      if (done) { recalculate(now.table); if (!tables.caretCell(r)) ops.caretTo(now.cell.querySelector('p') ?? now.cell); }
      return done;
    }) || fail('sort.merged');
  }

  const more = tableDialogs(ctx, { at, edit, form, num, sel, fail, zoom });

  const commands = {
    ...more.commands,
    tableStyles: C('cmd.tableStyles', 'tableStyles', () => tableStyles(), inTable),
    tableFormula: C('cmd.tableFormula', 'tableFormula', () => tableFormula(), inTable),
    tableRecalc: C('cmd.tableRecalc', 'tableRecalc', () => tableRecalc(), { enabled: () => ctx.onDoc() }),
    blockSum: C('cmd.blockSum', 'blockSum', () => blockCalc('SUM'), inTable),
    blockAverage: C('cmd.blockAverage', 'blockAverage', () => blockCalc('AVERAGE'), inTable),
    blockProduct: C('cmd.blockProduct', 'blockProduct', () => blockCalc('PRODUCT'), inTable),
    cellSeries: C('cmd.cellSeries', 'cellSeries', () => cellSeries(), inTable),
    tableRowsEven: C('cmd.tableRowsEven', 'rowsEven', () => tableRowsEven(), inTable),
    tableColsEven: C('cmd.tableColsEven', 'colsEven', () => tableColsEven(), inTable),
    tableFitContent: C('cmd.tableFitContent', 'tableFitContent', () => fit('content')(), inTable),
    tableFitPage: C('cmd.tableFitPage', 'tableFitPage', () => fit('page')(), inTable),
    tableFitFixed: C('cmd.tableFitFixed', 'tableFitFixed', () => fit('fixed')(), inTable),
    splitCells: C('cmd.splitCells', 'cellsSplit', () => splitCells(), inTable),
    tableBreak: C('cmd.tableBreak', 'tableBreak', () => tableBreak(), inTable),
    tableJoin: C('cmd.tableJoin', 'tableJoin', () => tableJoin(), inTable),
    tableToText: C('cmd.tableToText', 'tableToText', () => tableToText(), inTable),
    tableTranspose: C('cmd.tableTranspose', 'tableTranspose', () => tableTranspose(), inTable),
    tableSort: C('cmd.tableSort', 'tableSort', () => tableSort(), inTable),
    cellBorders: C('cmd.cellBorders', 'cellBorders', () => cellBorders(), inTable),
    cellOptions: C('cmd.cellOptions', 'cellOptions', () => cellOptions(), inTable),
    tableOptions: C('cmd.tableOptions', 'tableOptions', () => tableOptions(), inTable),
  };
  const menus = {
    calc: ['tableFormula', 'tableRecalc', 'sep', 'blockSum', 'blockAverage', 'blockProduct', 'sep', 'cellSeries', ...more.menus.calc],
    size: ['tableRowsEven', 'tableColsEven', 'sep', 'tableFitContent', 'tableFitPage', 'tableFitFixed'],
    change: ['splitCells', 'tableBreak', 'tableJoin', 'sep', 'tableTranspose', 'tableToText', ...more.menus.change],
    look: ['tableStyles', 'cellBorders', 'cellOptions', 'tableOptions', ...more.menus.look],
    choose: more.menus.choose,
    context: ['tableFormula', 'cellSeries', 'splitCells', 'tableRowsCols', 'cellsDelete', 'sep', 'tableStyles', 'cellBorders', 'cellOptions', 'tableOptions', 'tableCaption', 'tableProperties'],
  };

  // ── the right panel

  function panelRows(here, { row, seg, buttons }) {
    const look = lookOf(here.table);
    const x = cellX(here.cell);
    const parts = LOOK_PARTS.map((p) => `<button type="button" class="segment ${look.includes(p) ? 'active' : ''}" data-insp-seg="tableLook" data-value="${p}" aria-pressed="${look.includes(p)}" title="${escapeHtml(t(`look.${p}`))}" aria-label="${escapeHtml(t(`look.${p}`))}">${icon(`look${p.toUpperCase()}`)}</button>`).join('');
    return [
      row('tableStyles', t('look.parts'), `<span class="segmented insp-seg insp-look">${parts}</span>`),
      row('textDirection', t('cellO.direction'), seg('cellDirection', x.direction ?? '', DIRECTIONS.map((d) => [d, `dir${d ? d[0].toUpperCase() + d.slice(1) : 'Across'}`, t(`direction.${d || 'across'}`)]))),
      buttons(['tableStyles', 'cellBorders', 'cellOptions', 'tableOptions', 'tableProperties', 'tableRowsCols', 'tableFormula', 'tableSort'].map((id) => [id, commands[id].icon, t(`cmd.${id}`).replace('…', '')])),
    ].join('');
  }
  function panelClick(key, value) {
    if (key === 'tableLook') { toggleLook(value); return true; }
    if (key === 'cellDirection') { edit((r) => ops.setCells(r, { direction: value })); return true; }
    return false;
  }

  const opened = new WeakSet();
  /** Once for every text that is opened: its formulas worked out again (what cannot be stays as the file has it). */
  function prepare(root) {
    if (opened.has(root)) return;
    opened.add(root);
    if (calcFields(root).length) recalculate(root, { keepErrors: true });
  }
  function doubleClick(target) {
    const field = target.closest?.('.field[data-field^="calc:"]');
    if (!field) return false;
    tableFormula(null, field).catch(ctx.showError);
    return true;
  }

  const api = { ...more.api, tableStyles, toggleLook, tableFormula, tableRecalc, blockCalc, cellSeries, splitCells, tableToText, cellBorders, cellOptions, tableOptions, tableSort, styleName, styles: ALL_TABLE_STYLES, setCellX };
  return { commands, menus, api, panelRows, panelClick, prepare, doubleClick, wireView: more.wireView };
}
