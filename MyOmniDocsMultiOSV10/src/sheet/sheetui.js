// The spreadsheet's commands, menus, tool bars, panels and dialogs. The editor (sheeteditor.js)
// draws and edits the grid; everything here turns a command into `ops` for the core.
import { SheetEditor, stripComputed } from './sheeteditor.js';
import { colName, cellName, rangeName, parseRange, MAX_ROWS, MAX_COLS } from './refs.js';
import { chartSvg } from '../office/chart.js';
import { sidePanel, bottomPanel, bottomEmpty, section, row, num, text, select, color, toggle, seg, buttons, actions, empty } from '../office/panel.js';
import { swatchMenu, bodyDialog, formRow, formRows, opt, fontNames } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { tablesPart } from './tables.js';
import { chartsPart, chxIconOf } from './chx.js';
import { auditPart } from './audit.js';
import { pageLayoutPart } from './pagelayout.js';
import { windowsPart } from './windows.js';
import { analysisPart, customLists } from './analysis.js';
import { miscPart } from './misc.js';
import { shapesPart } from './shapes.js';

export const SHEET_FORMATS = [
  { id: 'xlsx', name: 'Spreadsheet (.xlsx)', key: 'format.xlsx', extensions: ['xlsx'] },
  { id: 'ods', name: 'OpenDocument Spreadsheet (.ods)', key: 'format.ods', extensions: ['ods'] },
  { id: 'xls', name: 'Spreadsheet 97-2003 (.xls)', key: 'format.xls', extensions: ['xls'] },
  { id: 'csv', name: 'CSV (.csv)', key: 'format.csv', extensions: ['csv'] },
  { id: 'tsv', name: 'TSV (.tsv)', key: 'format.tsv', extensions: ['tsv'] },
  { id: 'html', name: 'HTML (.html)', key: 'format.html', extensions: ['html'] },
];

const NUM_FORMATS = () => {
  const ko = getLanguage() === 'ko';
  return [
    ['general', 'General', 'shNumGeneral'],
    ['number', '#,##0.00', 'shNumber'],
    ['currency', ko ? '₩#,##0' : '$#,##0.00', 'shCurrency'],
    ['accounting', ko ? '_-₩* #,##0_-;-₩* #,##0_-;_-₩* "-"_-;_-@_-' : '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', 'money'],
    ['shortDate', 'yyyy-mm-dd', 'calendar'],
    ['longDate', ko ? 'yyyy"년" m"월" d"일" dddd' : 'dddd, mmmm d, yyyy', 'shDateLong'],
    ['time', 'h:mm:ss', 'clock'],
    ['percent', '0.00%', 'percent'],
    ['fraction', '# ?/?', 'shFraction'],
    ['scientific', '0.00E+00', 'shScientific'],
    ['text', '@', 'textTool'],
  ];
};
const numFormatId = (code) => NUM_FORMATS().find(([, c]) => c === (code || 'General'))?.[0] ?? 'custom';

/** One more or one fewer decimal in a number format. */
export function stepDecimals(code, dir) {
  let fmtCode = code && code !== 'General' ? code : '0';
  return fmtCode.split(';').map((part) => {
    if (/^@$/.test(part)) return part;
    const m = /0(\.0*)?/.exec(part.replace(/"[^"]*"/g, (q) => ' '.repeat(q.length)));
    if (!m) return part;
    const at = m.index + 1;
    const decimals = m[1] ? m[1].length - 1 : 0;
    if (dir > 0) return decimals ? `${part.slice(0, at + decimals + 1)}0${part.slice(at + decimals + 1)}` : `${part.slice(0, at)}.0${part.slice(at)}`;
    if (!decimals) return part;
    return decimals === 1 ? `${part.slice(0, at)}${part.slice(at + 2)}` : `${part.slice(0, at + decimals)}${part.slice(at + decimals + 1)}`;
  }).join(';');
}

const BORDER_PRESETS = [['all', 'tableBorders'], ['outside', 'shBorderOutside'], ['inside', 'shBorderInside'], ['top', 'shBorderTop'], ['bottom', 'shBorderBottom'], ['left', 'shBorderLeft'], ['right', 'shBorderRight'], ['thickOutside', 'shBorderThick'], ['doubleBottom', 'shBorderDouble'], ['none', 'shBorderNone']];
const FUNCTION_CATEGORIES = ['math', 'statistics', 'logical', 'lookup', 'text', 'date', 'financial', 'information', 'engineering', 'database'];

export function sheetKind(app) {
  const ed = () => app.activeEditor('sheet');
  const has = () => Boolean(ed());
  const C = (label, glyph, run, extra = {}) => ({ label, icon: glyph, run, enabled: has, ...extra });
  const style = (label, patch) => () => ed()?.styleSelection(label, patch);
  const toggleStyle = (key) => () => { const e = ed(); if (e) e.styleSelection(key, { [key]: !e.activeStyle()[key] }); };
  const checkedStyle = (key, value = true) => () => has() && (ed().activeStyle()[key] ?? false) === value;
  const at = () => ed().sel.active;
  const S = () => ed().sheetIndex;
  const rowsOf = () => { const r = ed().range; return { at: r.r1, count: r.r2 - r.r1 + 1 }; };
  const colsOf = () => { const r = ed().range; return { at: r.c1, count: r.c2 - r.c1 + 1 }; };
  const panelState = app.panelState('sheet', { left: 'functions', right: 'format', bottom: 'problems' });

  const autoSum = (fn = 'SUM') => {
    const e = ed();
    if (!e) return;
    const range = e.range;
    // A selected block: the result goes under each column. One cell: the numbers above (or to the left).
    if (range.r2 > range.r1 || range.c2 > range.c1) {
      const r = range.r2 + 1;
      const ops = [];
      for (let c = range.c1; c <= range.c2; c += 1) ops.push({ op: 'set', sheet: S(), r, c, input: `=${fn}(${cellName(range.r1, c)}:${cellName(range.r2, c)})` });
      e.apply('autoSum', ops);
      return;
    }
    const { r, c } = e.sel.active;
    let top = r - 1;
    while (top >= 0 && e.cell(top, c)?.k === 'n') top -= 1;
    let ref = '';
    if (top < r - 1) ref = `${cellName(top + 1, c)}:${cellName(r - 1, c)}`;
    else {
      let left = c - 1;
      while (left >= 0 && e.cell(r, left)?.k === 'n') left -= 1;
      if (left < c - 1) ref = `${cellName(r, left + 1)}:${cellName(r, c - 1)}`;
    }
    e.beginEdit('edit', `=${fn}(${ref})`);
    if (!ref) { const pos = fn.length + 2; e.input.setSelectionRange(pos, pos); }
  };

  const commands = {
    // edit
    'sh.pasteSpecial': C('sheet.pasteSpecial', 'shPasteSpecial', () => pasteSpecial(), { key: 'Ctrl+Alt+V' }),
    'sh.fillDown': C('sheet.fillDown', 'shFillDown', () => ed().fillDirection('down'), { key: 'Ctrl+D' }),
    'sh.fillRight': C('sheet.fillRight', 'shFillRight', () => ed().fillDirection('right'), { key: 'Ctrl+R' }),
    'sh.clearAll': C('sheet.clearAll', 'clear', () => ed().clearSelection('all')),
    'sh.clearContents': C('sheet.clearContents', 'shClearContents', () => ed().clearSelection('contents')),
    'sh.clearFormats': C('sheet.clearFormats', 'clearFormat', () => ed().clearSelection('formats')),
    'sh.clearComments': C('sheet.clearComments', 'commentDelete', () => ed().clearSelection('comments')),
    'sh.insertCells': C('sheet.insertCells', 'shInsertCells', () => shiftCells(true)),
    'sh.deleteCells': C('sheet.deleteCells', 'shDeleteCells', () => shiftCells(false)),
    'sh.goTo': C('sheet.goTo', 'goTo', async () => { const v = await formDialog({ title: t('sheet.goTo'), icon: 'goTo', fields: [{ id: 'ref', label: t('sheet.reference'), icon: 'goTo', value: '', placeholder: 'A1, B2:D9, Sheet2!A1', autofocus: true }] }); if (v?.ref) ed().goTo(v.ref); }, { key: 'Ctrl+G' }),
    // rows, columns, sheets
    'sh.insertRowAbove': C('sheet.insertRowAbove', 'rowAbove', () => { const { at: r, count } = rowsOf(); ed().apply('insertRows', [{ op: 'insertRows', sheet: S(), at: r, count }]); }),
    'sh.insertRowBelow': C('sheet.insertRowBelow', 'rowBelow', () => { const { at: r, count } = rowsOf(); ed().apply('insertRows', [{ op: 'insertRows', sheet: S(), at: r + count, count }]); }),
    'sh.insertColLeft': C('sheet.insertColLeft', 'colLeft', () => { const { at: c, count } = colsOf(); ed().apply('insertCols', [{ op: 'insertCols', sheet: S(), at: c, count }]); }),
    'sh.insertColRight': C('sheet.insertColRight', 'colRight', () => { const { at: c, count } = colsOf(); ed().apply('insertCols', [{ op: 'insertCols', sheet: S(), at: c + count, count }]); }),
    'sh.deleteRows': C('sheet.deleteRows', 'rowDelete', () => { const { at: r, count } = rowsOf(); ed().apply('deleteRows', [{ op: 'deleteRows', sheet: S(), at: r, count }]); }),
    'sh.deleteCols': C('sheet.deleteCols', 'colDelete', () => { const { at: c, count } = colsOf(); ed().apply('deleteCols', [{ op: 'deleteCols', sheet: S(), at: c, count }]); }),
    'sh.rowHeight': C('sheet.rowHeight', 'shRowHeight', () => sizeDialog('row')),
    'sh.colWidth': C('sheet.colWidth', 'shColWidth', () => sizeDialog('col')),
    'sh.autoFitCols': C('sheet.autoFitCols', 'shAutoFitCol', () => { const { at: c, count } = colsOf(); ed().apply('autoFit', [{ op: 'autoFit', sheet: S(), cols: Array.from({ length: Math.min(count, 500) }, (_, i) => c + i) }]); }),
    'sh.autoFitRows': C('sheet.autoFitRows', 'shAutoFitRow', () => { const { at: r, count } = rowsOf(); ed().apply('autoFit', [{ op: 'autoFit', sheet: S(), rows: Array.from({ length: Math.min(count, 5000) }, (_, i) => r + i) }]); }),
    'sh.hideRows': C('sheet.hideRows', 'shHideRows', () => { const { at: r, count } = rowsOf(); ed().apply('hide', [{ op: 'hide', sheet: S(), rows: Array.from({ length: Math.min(count, 5000) }, (_, i) => r + i), hidden: true }]); }),
    'sh.unhideRows': C('sheet.unhideRows', 'shShowRows', () => { const range = ed().range; const rows = (ed().sheet.hiddenRows ?? []).filter((r) => r >= range.r1 - 1 && r <= range.r2 + 1); ed().apply('unhide', [{ op: 'hide', sheet: S(), rows: rows.length ? rows : ed().sheet.hiddenRows ?? [], hidden: false }]); }),
    'sh.hideCols': C('sheet.hideCols', 'shHideCols', () => { const { at: c, count } = colsOf(); ed().apply('hide', [{ op: 'hide', sheet: S(), cols: Array.from({ length: Math.min(count, 500) }, (_, i) => c + i), hidden: true }]); }),
    'sh.unhideCols': C('sheet.unhideCols', 'shShowCols', () => { const range = ed().range; const cols = (ed().sheet.hiddenCols ?? []).filter((c) => c >= range.c1 - 1 && c <= range.c2 + 1); ed().apply('unhide', [{ op: 'hide', sheet: S(), cols: cols.length ? cols : ed().sheet.hiddenCols ?? [], hidden: false }]); }),
    'sh.insertSheet': C('sheet.addSheet', 'pageAdd', () => ed().apply('addSheet', [{ op: 'addSheet', at: S() + 1 }]).then(() => ed().showSheet(S() + 1)), { key: 'Shift+F11' }),
    'sh.deleteSheet': C('sheet.deleteSheet', 'pageDelete', async () => {
      if (ed().book.sheets.length < 2) { app.notify('warning', t('sheet.lastSheetKept')); return; }
      if ((await confirmDialog({ title: t('sheet.deleteSheet'), message: t('sheet.deleteSheetAsk', { name: ed().sheet.name }), yes: t('sheet.deleteSheet'), danger: true, icon: 'trash' })) === 'yes') ed().apply('deleteSheet', [{ op: 'deleteSheet', sheet: S() }]);
    }),
    'sh.renameSheet': C('sheet.renameSheet', 'pageRename', async () => { const v = await formDialog({ title: t('sheet.renameSheet'), icon: 'pageRename', fields: [{ id: 'name', label: t('sheet.sheetName'), icon: 'pageRename', value: ed().sheet.name, autofocus: true }] }); if (v?.name?.trim()) ed().apply('renameSheet', [{ op: 'renameSheet', sheet: S(), name: v.name.trim() }]); }),
    'sh.duplicateSheet': C('sheet.duplicateSheet', 'pageDuplicate', () => ed().apply('copySheet', [{ op: 'copySheet', sheet: S(), at: S() + 1 }]).then(() => ed().showSheet(S() + 1))),
    'sh.moveSheetLeft': C('sheet.moveSheetLeft', 'pagePrev', () => { const s = S(); if (s > 0) ed().apply('moveSheet', [{ op: 'moveSheet', from: s, to: s - 1 }]).then(() => ed().showSheet(s - 1)); }, { enabled: () => has() && S() > 0 }),
    'sh.moveSheetRight': C('sheet.moveSheetRight', 'pageNext', () => { const s = S(); if (s < ed().book.sheets.length - 1) ed().apply('moveSheet', [{ op: 'moveSheet', from: s, to: s + 1 }]).then(() => ed().showSheet(s + 1)); }, { enabled: () => has() && S() < ed().book.sheets.length - 1 }),
    'sh.tabColor': C('sheet.tabColor', 'shTabColor', (anchor) => swatchMenu(anchor ?? app.anchor('sh.tabColor'), (c) => ed().apply('sheetColor', [{ op: 'sheetColor', sheet: S(), color: c }]), { none: true, current: ed().sheet.color })),
    'sh.hideSheet': C('sheet.hideSheet', 'shHideSheet', () => { if (ed().book.sheets.filter((s) => !s.hidden).length < 2) return; const s = S(); ed().apply('hideSheet', [{ op: 'hideSheet', sheet: s, hidden: true }]).then(() => ed().showSheet(ed().book.sheets.findIndex((x) => !x.hidden))); }),
    'sh.unhideSheet': C('sheet.unhideSheet', 'shShowSheet', () => {
      const hidden = ed().book.sheets.map((s, i) => [s, i]).filter(([s]) => s.hidden);
      if (!hidden.length) { app.notify('info', t('sheet.noHiddenSheets')); return; }
      showMenu(hidden.map(([s, i]) => ({ label: s.name, icon: 'shShowSheet', run: () => ed().apply('unhideSheet', [{ op: 'hideSheet', sheet: i, hidden: false }]).then(() => ed().showSheet(i)) })), app.anchor('sh.unhideSheet'));
    }),
    // insert
    'sh.chart': C('sheet.chart', 'chartIcon', () => chartDialog()),
    'sh.editChart': C('sheet.editChart', 'shChartEdit', () => chartDialog(ed().selectedObject?.id), { enabled: () => has() && ed().selectedObject?.kind === 'chart' }),
    'sh.picture': C('sheet.picture', 'picture', () => app.choosePicture().then((file) => file && insertPicture(ed(), file))),
    'sh.comment': C('sheet.comment', 'commentAdd', () => commentDialog()),
    'sh.link': C('sheet.link', 'link', () => linkDialog(), { key: 'Ctrl+K' }),
    'sh.insertFunction': C('sheet.insertFunction', 'shFunction', () => functionDialog(), { key: 'Shift+F3' }),
    'sh.autoSum': C('sheet.autoSum', 'shSum', () => autoSum('SUM'), { key: 'Alt+=' }),
    'sh.autoAverage': C('sheet.average', 'shAverage', () => autoSum('AVERAGE')),
    'sh.autoCount': C('sheet.count', 'shCount', () => autoSum('COUNT')),
    'sh.autoMax': C('sheet.max', 'shMax', () => autoSum('MAX')),
    'sh.autoMin': C('sheet.min', 'shMin', () => autoSum('MIN')),
    'sh.insertDate': C('sheet.insertDate', 'calendar', () => ed().apply('date', [{ op: 'set', sheet: S(), ...at(), input: localDate(new Date()) }])),
    'sh.insertTime': C('sheet.insertTime', 'clock', () => ed().apply('time', [{ op: 'set', sheet: S(), ...at(), input: new Date().toTimeString().slice(0, 8) }])),
    // format
    'sh.formatCells': C('sheet.formatCells', 'shFormatCells', () => formatCellsDialog(), { key: 'Ctrl+1' }),
    'sh.bold': C('cmd.bold', 'bold', toggleStyle('bold'), { key: 'Ctrl+B', checked: checkedStyle('bold') }),
    'sh.italic': C('cmd.italic', 'italic', toggleStyle('italic'), { key: 'Ctrl+I', checked: checkedStyle('italic') }),
    'sh.underline': C('cmd.underline', 'underline', toggleStyle('underline'), { key: 'Ctrl+U', checked: checkedStyle('underline') }),
    'sh.strike': C('cmd.strike', 'strike', toggleStyle('strike'), { key: 'Ctrl+5', checked: checkedStyle('strike') }),
    'sh.fontGrow': C('cmd.fontGrow', 'fontUp', () => ed().styleSelection('fontSize', { size: Math.min(409, (ed().activeStyle().size ?? 11) + 1) }), { key: 'Ctrl+Shift+.' }),
    'sh.fontShrink': C('cmd.fontShrink', 'fontDown', () => ed().styleSelection('fontSize', { size: Math.max(1, (ed().activeStyle().size ?? 11) - 1) }), { key: 'Ctrl+Shift+,' }),
    'sh.textColor': C('cmd.textColor', 'textColor', (anchor) => swatchMenu(anchor ?? app.anchor('sh.textColor'), (c, ref) => { panelState.lastText = c; ed().styleSelection('color', { color: c, ...(ref ? { colorTheme: ref } : {}) }); }, { auto: true, current: ed().activeStyle().color, theme: misc.themeSwatches() })),
    'sh.fillColor': C('sheet.fillColor', 'fillColor', (anchor) => swatchMenu(anchor ?? app.anchor('sh.fillColor'), (c, ref) => { panelState.lastFill = c; ed().styleSelection('fill', { fill: c, ...(ref ? { fillTheme: ref } : {}) }); }, { none: true, current: ed().activeStyle().fill, theme: misc.themeSwatches() })),
    'sh.borders': C('sheet.borders', 'tableBorders', (anchor) => showMenu([...BORDER_PRESETS.map(([id, glyph]) => ({ label: t(`sheet.border.${id}`), icon: glyph, run: () => border(id) })), 'sep', { label: `${t('sheet.borderMore')}…`, icon: 'shFormatCells', run: () => formatCellsDialog('border') }], anchor ?? app.anchor('sh.borders'))),
    'sh.alignLeft': C('cmd.alignLeft', 'alignLeft', style('align', { hAlign: 'left' }), { checked: checkedStyle('hAlign', 'left') }),
    'sh.alignCenter': C('cmd.alignCenter', 'alignCenter', style('align', { hAlign: 'center' }), { checked: checkedStyle('hAlign', 'center') }),
    'sh.alignRight': C('cmd.alignRight', 'alignRight', style('align', { hAlign: 'right' }), { checked: checkedStyle('hAlign', 'right') }),
    'sh.alignTop': C('cmd.cellTop', 'valignTop', style('valign', { vAlign: 'top' }), { checked: checkedStyle('vAlign', 'top') }),
    'sh.alignMiddle': C('cmd.cellMiddle', 'valignMiddle', style('valign', { vAlign: 'middle' }), { checked: checkedStyle('vAlign', 'middle') }),
    'sh.alignBottom': C('cmd.cellBottom', 'valignBottom', style('valign', { vAlign: 'bottom' }), { checked: () => has() && (ed().activeStyle().vAlign ?? 'bottom') === 'bottom' }),
    'sh.wrap': C('sheet.wrap', 'shWrap', toggleStyle('wrap'), { checked: checkedStyle('wrap') }),
    'sh.indentMore': C('cmd.indent', 'indentMore', () => ed().styleSelection('indent', { indent: Math.min(15, (ed().activeStyle().indent ?? 0) + 1) })),
    'sh.indentLess': C('cmd.outdent', 'indentLess', () => ed().styleSelection('indent', { indent: Math.max(0, (ed().activeStyle().indent ?? 0) - 1) || null })),
    'sh.mergeCenter': C('sheet.mergeCenter', 'mergeCells', () => merge('center'), { checked: () => has() && Boolean(ed().mergeAt(at().r, at().c)) }),
    'sh.mergeMenu': C('sheet.merge', 'mergeCells', (anchor) => showMenu([
      { label: t('sheet.mergeCenter'), icon: 'mergeCells', run: () => merge('center') },
      { label: t('sheet.mergeAcross'), icon: 'shMergeAcross', run: () => merge('across') },
      { label: t('sheet.mergeOnly'), icon: 'shMergeOnly', run: () => merge('merge') },
      'sep', { label: t('sheet.unmerge'), icon: 'splitCell', run: () => ed().apply('unmerge', [{ op: 'unmerge', sheet: S(), range: ed().range }]) },
    ], anchor ?? app.anchor('sh.mergeMenu')), { sameAs: 'sh.mergeCenter' }),
    'sh.unmerge': C('sheet.unmerge', 'splitCell', () => ed().apply('unmerge', [{ op: 'unmerge', sheet: S(), range: ed().range }])),
    'sh.percent': C('sheet.percent', 'percent', style('numFmt', { numFmt: '0%' }), { key: 'Ctrl+Shift+5' }),
    'sh.comma': C('sheet.comma', 'shComma', style('numFmt', { numFmt: '#,##0' })),
    'sh.currency': C('sheet.currency', 'shCurrency', () => ed().styleSelection('numFmt', { numFmt: NUM_FORMATS()[2][1] }), { key: 'Ctrl+Shift+4' }),
    'sh.decInc': C('sheet.decInc', 'shDecInc', () => ed().styleSelection('numFmt', { numFmt: stepDecimals(ed().activeStyle().numFmt, 1) })),
    'sh.decDec': C('sheet.decDec', 'shDecDec', () => ed().styleSelection('numFmt', { numFmt: stepDecimals(ed().activeStyle().numFmt, -1) })),
    'sh.numFmtMenu': C('sheet.numberFormat', 'shNumber', (anchor) => showMenu([...NUM_FORMATS().map(([id, code, glyph]) => ({ label: t(`sheet.num.${id}`), icon: glyph, checked: (ed().activeStyle().numFmt || 'General') === code ? true : undefined, run: () => ed().styleSelection('numFmt', { numFmt: code === 'General' ? null : code }) })), 'sep', { label: `${t('sheet.num.more')}…`, icon: 'shFormatCells', run: () => formatCellsDialog('number') }], anchor ?? app.anchor('sh.numFmtMenu'))),
    'sh.conditional': C('sheet.conditional', 'shConditional', (anchor) => showMenu([
      ...['greater', 'less', 'between', 'equal', 'textContains', 'duplicate'].map((id) => ({ label: `${t(`sheet.cf.${id}`)}…`, icon: 'shConditional', run: () => conditionalDialog(id) })),
      'sep', ...['top', 'bottom', 'aboveAverage', 'belowAverage'].map((id) => ({ label: `${t(`sheet.cf.${id}`)}…`, icon: 'shTopBottom', run: () => conditionalDialog(id) })),
      'sep', { label: t('sheet.cf.dataBar'), icon: 'shDataBar', run: () => addRule({ type: 'dataBar', colors: ['#638ec6'] }) },
      { label: t('sheet.cf.colorScale'), icon: 'shColorScale', run: () => addRule({ type: 'colorScale', colors: ['#f8696b', '#ffeb84', '#63be7b'] }) },
      { label: t('sheet.cf.colorScale2'), icon: 'shColorScale2', run: () => addRule({ type: 'colorScale', colors: ['#ffffff', '#5a8ac6'] }) },
      'sep', { label: t('sheet.cf.clearSelection'), icon: 'clear', run: () => clearRules(true) },
      { label: t('sheet.cf.clearSheet'), icon: 'trash', run: () => clearRules(false) },
    ], anchor ?? app.anchor('sh.conditional'))),
    'sh.formatPainter': C('cmd.formatPainter', 'formatPainter', () => { const e = ed(); e.painter = e.painter ? null : { sheet: S(), range: e.range }; app.refresh(); app.notify('info', t(e.painter ? 'sheet.painterOn' : 'sheet.painterOff')); }, { checked: () => has() && Boolean(ed().painter) }),
    // data
    'sh.sortAsc': C('sheet.sortAsc', 'shSortAsc', () => quickSort(true)),
    'sh.sortDesc': C('sheet.sortDesc', 'shSortDesc', () => quickSort(false)),
    'sh.sortCustom': C('sheet.sortCustom', 'sort', () => sortDialog()),
    'sh.filter': C('sheet.filter', 'filter', () => toggleFilter(), { key: 'Ctrl+Shift+L', checked: () => has() && Boolean(ed().sheet.filter) }),
    'sh.clearFilter': C('sheet.clearFilter', 'filterClear', () => { const f = ed().sheet.filter; if (f) ed().apply('clearFilter', Object.keys(f.columns ?? {}).map((col) => ({ op: 'filterColumn', sheet: S(), col: Number(col), criteria: null }))); }, { enabled: () => has() && Boolean(ed().sheet.filter && Object.keys(ed().sheet.filter.columns ?? {}).length) }),
    'sh.removeDuplicates': C('sheet.removeDuplicates', 'shDedupe', () => dedupeDialog()),
    'sh.textToColumns': C('sheet.textToColumns', 'columns', () => textToColumnsDialog()),
    'sh.validation': C('sheet.validation', 'shValidation', () => validationDialog()),
    'sh.clearValidation': C('sheet.clearValidation', 'shValidationClear', () => {
      const e = ed(); const range = e.range;
      const ops = (e.sheet.validation ?? []).map((v, i) => [v, i]).filter(([v]) => overlaps(v.range, range)).reverse().map(([, i]) => ({ op: 'validation', sheet: S(), index: i, rule: null }));
      if (ops.length) e.apply('clearValidation', ops);
    }),
    'sh.names': C('sheet.names', 'tag', () => namesDialog(), { key: 'Ctrl+F3' }),
    'sh.defineName': C('sheet.defineName', 'shDefineName', async () => {
      const v = await formDialog({ title: t('sheet.defineName'), icon: 'shDefineName', fields: [{ id: 'name', label: t('sheet.name'), icon: 'tag', value: '', autofocus: true }, { id: 'ref', label: t('sheet.reference'), icon: 'goTo', value: `${ed().quotedSheet()}!${absolute(rangeName(ed().range))}` }] });
      if (v?.name?.trim()) ed().apply('name', [{ op: 'name', name: v.name.trim(), ref: v.ref }]);
    }),
    // view
    'sh.freeze': C('sheet.freeze', 'shFreeze', () => { const { r, c } = at(); ed().apply('freeze', [{ op: 'freeze', sheet: S(), rows: r, cols: c }]); }, { checked: () => has() && Boolean(ed().sheet.freeze?.rows || ed().sheet.freeze?.cols) }),
    'sh.freezeRow': C('sheet.freezeRow', 'shFreezeRow', () => ed().apply('freeze', [{ op: 'freeze', sheet: S(), rows: 1, cols: 0 }])),
    'sh.freezeCol': C('sheet.freezeCol', 'shFreezeCol', () => ed().apply('freeze', [{ op: 'freeze', sheet: S(), rows: 0, cols: 1 }])),
    'sh.unfreeze': C('sheet.unfreeze', 'shUnfreeze', () => ed().apply('freeze', [{ op: 'freeze', sheet: S(), rows: 0, cols: 0 }]), { enabled: () => has() && Boolean(ed().sheet.freeze?.rows || ed().sheet.freeze?.cols) }),
    'sh.gridlines': C('sheet.gridlines', 'grid', () => ed().apply('gridlines', [{ op: 'gridlines', sheet: S(), show: ed().sheet.gridlines === false }]), { checked: () => has() && ed().sheet.gridlines !== false }),
    // pivot tables, sparklines, what-if analysis, outline, protection
    'sh.pivot': C('sheet.pivot', 'shPivot', () => pivotDialog()),
    'sh.pivotEdit': C('sheet.pivotEdit', 'shPivotEdit', () => pivotDialog(pivotAt()), { enabled: () => has() && Boolean(pivotAt()) }),
    'sh.pivotRefresh': C('sheet.pivotRefresh', 'shPivotRefresh', () => { const p = pivotAt() ?? (ed().sheet.pivots ?? [])[0]; if (p) ed().apply('refreshPivot', [{ op: 'refreshPivot', sheet: S(), id: p.id }]); }, { enabled: () => has() && Boolean((ed().sheet.pivots ?? []).length) }),
    'sh.pivotRefreshAll': C('sheet.pivotRefreshAll', 'shPivotRefreshAll', () => ed().apply('refreshPivot', [{ op: 'refreshPivot' }]), { enabled: () => has() && ed().book.sheets.some((s) => (s.pivots ?? []).length) }),
    'sh.pivotDelete': C('sheet.pivotDelete', 'shPivotDelete', () => { const p = pivotAt(); if (p) ed().apply('pivotDelete', [{ op: 'pivot', sheet: S(), id: p.id, pivot: null }]); }, { enabled: () => has() && Boolean(pivotAt()) }),
    'sh.sparkLine': C('sheet.sparkLine', 'shSparkLine', () => sparklineDialog('line')),
    'sh.sparkColumn': C('sheet.sparkColumn', 'shSparkColumn', () => sparklineDialog('column')),
    'sh.sparkWinLoss': C('sheet.sparkWinLoss', 'shSparkWinLoss', () => sparklineDialog('winLoss')),
    'sh.sparkClear': C('sheet.sparkClear', 'shSparkClear', () => clearSparklines(), { enabled: () => has() && sparksIn(ed().range).length > 0 }),
    'sh.goalSeek': C('sheet.goalSeek', 'shGoalSeek', () => goalSeekDialog()),
    'sh.scenarios': C('sheet.scenarios', 'shScenario', () => scenarioManager()),
    'sh.dataTable': C('sheet.dataTable', 'shDataTable', () => dataTableDialog()),
    'sh.group': C('sheet.group', 'shGroup', () => groupLines(true)),
    'sh.ungroup': C('sheet.ungroup', 'shUngroup', () => groupLines(false)),
    'sh.hideDetail': C('sheet.hideDetail', 'shHideDetail', () => detail(true), { enabled: () => has() && hasOutline() }),
    'sh.showDetail': C('sheet.showDetail', 'shShowDetail', () => detail(false), { enabled: () => has() && hasOutline() }),
    'sh.clearOutline': C('sheet.clearOutline', 'shClearOutline', () => ed().apply('clearOutline', [{ op: 'clearOutline', sheet: S() }]), { enabled: () => has() && hasOutline() }),
    'sh.subtotal': C('sheet.subtotal', 'shSubtotal', () => subtotalDialog()),
    'sh.removeSubtotals': C('sheet.removeSubtotals', 'shSubtotalRemove', () => { const e = ed(); let range = e.range; if (range.r1 === range.r2) range = currentRegion(e, range.r1, range.c1); e.apply('removeSubtotals', [{ op: 'removeSubtotals', sheet: S(), range }]); }),
    'sh.protectSheet': C('sheet.protectSheet', 'shProtectSheet', () => protectSheet(), { checked: () => has() && Boolean(ed().sheet.protection) }),
    'sh.protectBook': C('sheet.protectBook', 'shProtectBook', () => protectBook(), { checked: () => has() && Boolean(ed().book.protection) }),
    'sh.lockCells': C('sheet.lockCells', 'shLockCell', () => { const e = ed(); e.styleSelection('locked', { locked: e.activeStyle().locked === false ? null : false }); }, { checked: () => has() && ed().activeStyle().locked !== false }),
  };
  const tbl = tablesPart({ app, ed, S, has, C, currentRegion, looksLikeHeader, panelState, pivotAt: () => pivotAt() });
  Object.assign(commands, tbl.commands);
  const chx = chartsPart({ app, ed, S, has, C, pivotAt: () => pivotAt() });
  Object.assign(commands, chx.commands);
  const aud = auditPart({ app, ed, S, has, C });
  const pgl = pageLayoutPart({ app, ed, S, has, C });
  const win = windowsPart({ app, ed, S, has, C });
  Object.assign(commands, aud.commands, pgl.commands, win.commands);
  const ana = analysisPart({ app, ed, S, has, C });
  Object.assign(commands, ana.commands);
  const misc = miscPart({ app, ed, S, has, C, panelState });
  Object.assign(commands, misc.commands);
  const shp = shapesPart({ app, ed, S, has, C, panelState });
  Object.assign(commands, shp.commands);
  shp.share(commands);

  // ───────────────────────── small actions

  function merge(mode) {
    const e = ed();
    const range = e.range;
    if (range.r1 === range.r2 && range.c1 === range.c2) {
      if (e.mergeAt(range.r1, range.c1)) e.apply('unmerge', [{ op: 'unmerge', sheet: S(), range: e.mergeAt(range.r1, range.c1) }]);
      return;
    }
    if (e.mergeAt(range.r1, range.c1) && mode === 'center') { e.apply('unmerge', [{ op: 'unmerge', sheet: S(), range }]); return; }
    // Merging keeps only the top-left value (spreadsheets say so first).
    let values = 0;
    for (let r = range.r1; r <= range.r2 && values < 2; r += 1) for (let c = range.c1; c <= range.c2; c += 1) if (e.cell(r, c)?.d) values += 1;
    const go = () => e.apply('merge', [{ op: 'merge', sheet: S(), range, mode }]);
    if (values > 1) confirmDialog({ title: t('sheet.merge'), message: t('sheet.mergeLoses'), yes: t('sheet.merge'), icon: 'mergeCells' }).then((a) => { if (a === 'yes') go(); });
    else go();
  }

  function border(preset, styleName = 'thin', colorValue = '#000000') {
    ed().apply('border', [{ op: 'border', sheet: S(), ranges: ed().usedRanges(), preset, style: styleName, color: colorValue }]);
  }

  async function quickSort(asc) {
    const e = ed();
    let range = e.range;
    // One cell: the block of data around it, with a header when the first row is text over numbers.
    if (range.r1 === range.r2 && range.c1 === range.c2) range = currentRegion(e, range.r1, range.c1);
    const header = looksLikeHeader(e, range);
    e.apply('sort', [{ op: 'sort', sheet: S(), range, keys: [{ col: e.sel.active.c, asc }], header, caseSensitive: false }]);
  }

  function toggleFilter() {
    const e = ed();
    // Inside a table: its own filter buttons.
    const inTable = tbl.here();
    if (inTable) { e.apply('filter', [{ op: 'tableUpdate', sheet: S(), table: inTable.name, patch: { filterButton: !inTable.filterButton } }]); return; }
    if (e.sheet.filter) { e.apply('filter', [{ op: 'filter', sheet: S(), range: null }]); return; }
    let range = e.range;
    if (range.r1 === range.r2) range = currentRegion(e, range.r1, range.c1);
    e.apply('filter', [{ op: 'filter', sheet: S(), range }]);
  }

  function addRule(rule) {
    ed().apply('conditional', [{ op: 'conditional', sheet: S(), index: null, rule: { range: ed().range, ...rule } }]);
  }

  function clearRules(onlySelection) {
    const e = ed();
    const range = e.range;
    const ops = (e.sheet.conditional ?? []).map((rule, i) => [rule, i]).filter(([rule]) => !onlySelection || overlaps(rule.range, range)).reverse().map(([, i]) => ({ op: 'conditional', sheet: S(), index: i, rule: null }));
    if (ops.length) e.apply('clearConditional', ops);
  }

  // ───────────────────────── dialogs

  async function sizeDialog(kind) {
    const e = ed();
    const current = kind === 'row' ? (e.sheet.rowHeights?.[e.sel.active.r] ?? e.sheet.defaultRowHeight ?? 22) : (e.sheet.colWidths?.[e.sel.active.c] ?? e.sheet.defaultColWidth ?? 72);
    const v = await formDialog({ title: t(kind === 'row' ? 'sheet.rowHeight' : 'sheet.colWidth'), icon: kind === 'row' ? 'shRowHeight' : 'shColWidth', fields: [{ id: 'size', label: t(kind === 'row' ? 'sheet.height' : 'sheet.width'), icon: 'ruler', type: 'number', value: current, min: 0, max: 2000, unit: 'px', autofocus: true }] });
    if (!v) return;
    const size = Math.max(0, Math.round(v.size));
    if (kind === 'row') { const { at: r, count } = rowsOf(); e.apply('rowHeight', [{ op: 'rowHeight', sheet: S(), rows: Array.from({ length: Math.min(count, 5000) }, (_, i) => r + i), height: size }]); } else { const { at: c, count } = colsOf(); e.apply('colWidth', [{ op: 'colWidth', sheet: S(), cols: Array.from({ length: Math.min(count, 500) }, (_, i) => c + i), width: size }]); }
  }

  async function shiftCells(insert) {
    const options = insert ? [['down', t('sheet.shiftDown')], ['right', t('sheet.shiftRight')], ['row', t('sheet.wholeRow')], ['col', t('sheet.wholeCol')]] : [['up', t('sheet.shiftUp')], ['left', t('sheet.shiftLeft')], ['row', t('sheet.wholeRow')], ['col', t('sheet.wholeCol')]];
    const v = await formDialog({ title: t(insert ? 'sheet.insertCells' : 'sheet.deleteCells'), icon: insert ? 'shInsertCells' : 'shDeleteCells', fields: [{ id: 'shift', label: t('sheet.shift'), icon: 'shInsertCells', type: 'select', value: options[0][0], options }] });
    if (!v) return;
    if (v.shift === 'row') app.run(insert ? 'sh.insertRowAbove' : 'sh.deleteRows');
    else if (v.shift === 'col') app.run(insert ? 'sh.insertColLeft' : 'sh.deleteCols');
    else ed().apply(insert ? 'insertCells' : 'deleteCells', [{ op: insert ? 'insertCells' : 'deleteCells', sheet: S(), range: ed().range, shift: v.shift }]);
  }

  async function pasteSpecial() {
    const e = ed();
    const v = await bodyDialog({
      title: t('sheet.pasteSpecial'), glyph: 'shPasteSpecial', width: 440,
      body: formRows([
        formRow('paste', t('sheet.pasteWhat'), `<select data-ps="what">${['all', 'values', 'formulas', 'formats', 'noBorders', 'widths'].map((id) => opt(id, t(`sheet.paste.${id}`), 'all')).join('')}</select>`),
        formRow('shTranspose', t('sheet.transpose'), '<label class="switch-wrap"><input type="checkbox" data-ps="transpose"/><span class="switch"></span></label>'),
        formRow('shSkipBlanks', t('sheet.skipBlanks'), '<label class="switch-wrap"><input type="checkbox" data-ps="skip"/><span class="switch"></span></label>'),
      ]),
      read: (box) => ({ what: box.querySelector('[data-ps="what"]').value, transpose: box.querySelector('[data-ps="transpose"]').checked, skip: box.querySelector('[data-ps="skip"]').checked }),
    });
    if (!v) return;
    if (e.clip) {
      const clip = e.clip;
      const target = e.range;
      e.apply('pasteSpecial', [{ op: 'copy', sheet: clip.sheet, from: clip.range, toSheet: S(), to: { r: target.r1, c: target.c1 }, what: v.what, transpose: v.transpose, cut: false, skipBlanks: v.skip }]);
    } else {
      const text = await app.readText();
      e.pasteText(text, '', v.what, v.transpose);
    }
  }

  async function commentDialog() {
    const e = ed();
    const { r, c } = e.sel.active;
    const current = e.cell(r, c)?.note;
    const v = await formDialog({ title: t('sheet.comment'), icon: 'commentAdd', fields: [{ id: 'text', label: t('sheet.commentText'), icon: 'comment', value: current?.text ?? '', autofocus: true }] });
    if (!v) return;
    e.apply('comment', [{ op: 'comment', sheet: S(), r, c, note: v.text.trim() ? { author: app.author(), text: v.text.trim() } : null }]);
  }

  async function linkDialog() {
    const e = ed();
    const { r, c } = e.sel.active;
    const cell = e.cell(r, c);
    const v = await formDialog({ title: t('sheet.link'), icon: 'link', fields: [{ id: 'url', label: t('sheet.linkAddress'), icon: 'link', value: cell?.link ?? 'https://', autofocus: true }, { id: 'text', label: t('sheet.linkText'), icon: 'textTool', value: cell?.d ?? '' }] });
    if (!v) return;
    const ops = [{ op: 'link', sheet: S(), r, c, url: v.url.trim() && v.url.trim() !== 'https://' ? v.url.trim() : null }];
    if (v.text && v.text !== cell?.d) ops.unshift({ op: 'set', sheet: S(), r, c, input: v.text });
    else if (!cell?.d && v.url) ops.unshift({ op: 'set', sheet: S(), r, c, input: v.url });
    e.apply('link', ops);
  }

  async function functionDialog() {
    const e = ed();
    const list = e.functions.length ? e.functions : await app.core('sheet.functions', { lang: getLanguage() }).catch(() => []);
    let picked = null;
    const categories = [...new Set(list.map((f) => f.category))];
    const draw = (box) => {
      const query = box.querySelector('[data-fn="q"]').value.trim().toUpperCase();
      const cat = box.querySelector('[data-fn="cat"]').value;
      const items = list.filter((f) => (!cat || f.category === cat) && (!query || f.name.includes(query) || (f.description ?? '').toUpperCase().includes(query)));
      box.querySelector('.fn-list').innerHTML = items.slice(0, 400).map((f) => `<button type="button" class="fn-item ${picked === f.name ? 'active' : ''}" data-fn-pick="${escapeHtml(f.name)}">${icon('shFunction')}<b>${escapeHtml(f.name)}</b><span>${escapeHtml(f.description ?? '')}</span></button>`).join('') || `<div class="muted">${escapeHtml(t('sheet.noFunctions'))}</div>`;
      const info = list.find((f) => f.name === picked);
      box.querySelector('.fn-info').innerHTML = info ? `<code>${escapeHtml(info.syntax ?? info.name)}</code><p>${escapeHtml(info.description ?? '')}</p>` : `<p class="muted">${escapeHtml(t('sheet.pickFunction'))}</p>`;
    };
    const name = await bodyDialog({
      title: t('sheet.insertFunction'), glyph: 'shFunction', width: 640,
      body: `<div class="fn-dialog"><div class="fn-search"><input type="text" data-fn="q" placeholder="${escapeHtml(t('sheet.searchFunction'))}" autofocus/><select data-fn="cat"><option value="">${escapeHtml(t('sheet.allCategories'))}</option>${categories.map((c) => opt(c, t(`sheet.cat.${c}`, null, c), '')).join('')}</select></div><div class="fn-list"></div><div class="fn-info"></div></div>`,
      onMount: (box) => {
        draw(box);
        box.addEventListener('input', () => draw(box));
        box.addEventListener('change', () => draw(box));
        box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-fn-pick]'); if (b) { picked = b.dataset.fnPick; draw(box); } });
        box.addEventListener('dblclick', (ev) => { if (ev.target.closest('[data-fn-pick]')) box.closest('.dialog')?.querySelector('[data-dialog-button="ok"]')?.click(); });
      },
      read: () => picked,
    });
    if (!name) return;
    const current = e.mode === 'ready' ? '' : e.input.value;
    if (e.mode === 'ready') e.beginEdit('edit', `=${name}(`);
    else { const field = e.input; const pos = field.selectionStart; field.setRangeText(`${current.startsWith('=') ? '' : '='}${name}(`, pos, field.selectionEnd, 'end'); e.bar.value = field.value; e.placeInput(); }
  }

  async function formatCellsDialog(focus = 'number') {
    const e = ed();
    const st = e.activeStyle();
    const fonts = fontNames(app);
    const numId = numFormatId(st.numFmt);
    const cell = e.cell(e.sel.active.r, e.sel.active.c);
    const sample = cell && typeof cell.v === 'number' ? cell.v : 1234.5678;
    const rows = [
      `<h4 class="dialog-section" ${focus === 'number' ? 'data-focus' : ''}>${icon('shNumber')}${escapeHtml(t('sheet.fmt.number'))}</h4>`,
      formRow('shNumber', t('sheet.fmt.category'), `<select data-fc="cat">${[...NUM_FORMATS().map(([id]) => opt(id, t(`sheet.num.${id}`), numId)), opt('custom', t('sheet.num.custom'), numId)].join('')}</select>`),
      formRow('edit', t('sheet.fmt.code'), `<input type="text" data-fc="code" value="${escapeHtml(st.numFmt ?? 'General')}" spellcheck="false"/>`),
      formRow('eye', t('sheet.fmt.sample'), '<output data-fc="sample" class="fc-sample"></output>'),
      `<h4 class="dialog-section">${icon('alignCenter')}${escapeHtml(t('sheet.fmt.alignment'))}</h4>`,
      formRow('alignLeft', t('sheet.fmt.hAlign'), `<select data-fc="hAlign">${['general', 'left', 'center', 'right', 'justify', 'fill', 'centerAcross'].map((id) => opt(id, t(`sheet.h.${id}`), st.hAlign ?? 'general')).join('')}</select>`),
      formRow('valignMiddle', t('sheet.fmt.vAlign'), `<select data-fc="vAlign">${['top', 'middle', 'bottom'].map((id) => opt(id, t(`sheet.v.${id}`), st.vAlign ?? 'bottom')).join('')}</select>`),
      formRow('shWrap', t('sheet.wrap'), `<label class="switch-wrap"><input type="checkbox" data-fc="wrap" ${st.wrap ? 'checked' : ''}/><span class="switch"></span></label>`),
      formRow('indentMore', t('sheet.fmt.indent'), `<input type="number" data-fc="indent" min="0" max="15" step="1" value="${st.indent ?? 0}"/>`),
      formRow('rotateRight', t('sheet.fmt.rotate'), `<input type="number" data-fc="rotate" min="-90" max="90" step="5" value="${st.rotate ?? 0}" data-unit="°"/>`),
      `<h4 class="dialog-section">${icon('font')}${escapeHtml(t('sheet.fmt.font'))}</h4>`,
      formRow('font', t('sheet.fmt.fontName'), `<select data-fc="font">${[...new Set([st.font ?? 'Malgun Gothic', ...fonts])].map((f) => opt(f, f, st.font ?? 'Malgun Gothic')).join('')}</select>`),
      formRow('fontUp', t('sheet.fmt.size'), `<input type="number" data-fc="size" min="1" max="409" step="0.5" value="${st.size ?? 11}" data-unit="pt"/>`),
      formRow('bold', t('sheet.fmt.style'), ['bold', 'italic', 'underline', 'strike'].map((k) => `<label class="check-chip"><input type="checkbox" data-fc="${k}" ${st[k] ? 'checked' : ''}/>${icon(k)}</label>`).join('')),
      formRow('textColor', t('sheet.fmt.color'), `<input type="color" data-fc="color" value="${st.color ?? '#000000'}"/>`),
      `<h4 class="dialog-section" ${focus === 'border' ? 'data-focus' : ''}>${icon('tableBorders')}${escapeHtml(t('sheet.fmt.borderFill'))}</h4>`,
      formRow('fillColor', t('sheet.fillColor'), `<span class="fc-fill"><label class="check-chip"><input type="checkbox" data-fc="hasFill" ${st.fill ? 'checked' : ''}/>${escapeHtml(t('sheet.fmt.useFill'))}</label><input type="color" data-fc="fill" value="${st.fill ?? '#ffff00'}"/></span>`),
      formRow('tableBorders', t('sheet.fmt.borderPreset'), `<select data-fc="border">${opt('', t('sheet.fmt.keepBorder'), '')}${BORDER_PRESETS.map(([id]) => opt(id, t(`sheet.border.${id}`), '')).join('')}</select>`),
      formRow('lineWeight', t('sheet.fmt.borderStyle'), `<select data-fc="borderStyle">${['thin', 'medium', 'thick', 'dashed', 'dotted', 'double', 'hair'].map((id) => opt(id, t(`sheet.line.${id}`), 'thin')).join('')}</select>`),
      formRow('lineColor', t('sheet.fmt.borderColor'), '<input type="color" data-fc="borderColor" value="#000000"/>'),
      `<h4 class="dialog-section" ${focus === 'protection' ? 'data-focus' : ''}>${icon('shLockCell')}${escapeHtml(t('sheet.fmt.protection'))}</h4>`,
      formRow('shLockCell', t('sheet.fmt.locked'), `<label class="switch-wrap"><input type="checkbox" data-fc="locked" ${st.locked === false ? '' : 'checked'}/><span class="switch"></span></label>`),
      formRow('eye', t('sheet.fmt.hidden'), `<label class="switch-wrap"><input type="checkbox" data-fc="hidden" ${st.hidden ? 'checked' : ''}/><span class="switch"></span></label>`),
    ];
    const v = await bodyDialog({
      title: t('sheet.formatCells'), glyph: 'shFormatCells', width: 560, body: `<div class="fc-dialog">${formRows(rows, 140)}</div>`,
      onMount: (box) => {
        const code = box.querySelector('[data-fc="code"]');
        const cat = box.querySelector('[data-fc="cat"]');
        const preview = () => app.core('sheet.formatSample', { value: sample, numFmt: code.value || 'General' }).then((s) => { box.querySelector('[data-fc="sample"]').textContent = s; }).catch(() => {});
        cat.addEventListener('change', () => { const f = NUM_FORMATS().find(([id]) => id === cat.value); if (f) code.value = f[1]; preview(); });
        code.addEventListener('input', () => { cat.value = numFormatId(code.value); preview(); });
        preview();
        box.querySelector('[data-focus]')?.scrollIntoView({ block: 'start' });
      },
      read: (box) => {
        const get = (k) => box.querySelector(`[data-fc="${k}"]`);
        return {
          patch: {
            numFmt: get('code').value && get('code').value !== 'General' ? get('code').value : null,
            hAlign: get('hAlign').value === 'general' ? null : get('hAlign').value,
            vAlign: get('vAlign').value === 'bottom' ? null : get('vAlign').value,
            wrap: get('wrap').checked || null,
            indent: Number(get('indent').value) || null,
            rotate: Number(get('rotate').value) || null,
            font: get('font').value || null,
            size: Number(get('size').value) || 11,
            bold: get('bold').checked || null, italic: get('italic').checked || null, underline: get('underline').checked || null, strike: get('strike').checked || null,
            color: get('color').value !== '#000000' ? get('color').value : null,
            fill: get('hasFill').checked ? get('fill').value : null,
            locked: get('locked').checked ? null : false,
            hidden: get('hidden').checked || null,
          },
          border: get('border').value, borderStyle: get('borderStyle').value, borderColor: get('borderColor').value,
        };
      },
    });
    if (!v) return;
    const ops = [{ op: 'style', sheet: S(), ranges: e.usedRanges(), patch: v.patch }];
    if (v.border) ops.push({ op: 'border', sheet: S(), ranges: e.usedRanges(), preset: v.border, style: v.borderStyle, color: v.borderColor });
    e.apply('formatCells', ops);
  }

  async function sortDialog() {
    const e = ed();
    let range = e.range;
    if (range.r1 === range.r2) range = currentRegion(e, range.r1, range.c1);
    const header = looksLikeHeader(e, range);
    const cols = [];
    for (let c = range.c1; c <= range.c2; c += 1) cols.push([c, header && e.cell(range.r1, c)?.d ? `${colName(c)} — ${e.cell(range.r1, c).d}` : `${t('sheet.column')} ${colName(c)}`]);
    const keyRow = (i) => formRow(i ? 'sortRows' : 'sort', i ? t('sheet.thenBy') : t('sheet.sortBy'), `<select data-sort-col="${i}">${i ? opt('', t('sheet.none'), '') : ''}${cols.map(([c, label]) => opt(c, label, i ? '' : e.sel.active.c)).join('')}</select><select data-sort-dir="${i}">${opt('asc', t('sheet.ascending'), 'asc')}${opt('desc', t('sheet.descending'), 'asc')}${customLists().map((l, j) => opt(`list:${j}`, l.join(', '), 'asc')).join('')}</select>`);
    const v = await bodyDialog({
      title: t('sheet.sortCustom'), glyph: 'sort', width: 560,
      body: formRows([formRow('table', t('sheet.range'), `<input type="text" data-sort="range" value="${rangeName(range)}"/>`), formRow('tableHeader', t('sheet.hasHeader'), `<label class="switch-wrap"><input type="checkbox" data-sort="header" ${header ? 'checked' : ''}/><span class="switch"></span></label>`), keyRow(0), keyRow(1), keyRow(2), formRow('caseChange', t('sheet.caseSensitive'), '<label class="switch-wrap"><input type="checkbox" data-sort="case"/><span class="switch"></span></label>')]),
      read: (box) => ({
        range: parseRange(box.querySelector('[data-sort="range"]').value) ?? range,
        header: box.querySelector('[data-sort="header"]').checked,
        caseSensitive: box.querySelector('[data-sort="case"]').checked,
        keys: [0, 1, 2].map((i) => ({ col: box.querySelector(`[data-sort-col="${i}"]`).value, dir: box.querySelector(`[data-sort-dir="${i}"]`).value })).filter((k) => k.col !== '').map((k) => ({ col: Number(k.col), asc: k.dir !== 'desc', ...(k.dir.startsWith('list:') ? { custom: customLists()[Number(k.dir.slice(5))] ?? [] } : {}) })),
      }),
    });
    if (v) e.apply('sort', [{ op: 'sort', sheet: S(), range: v.range, keys: v.keys, header: v.header, caseSensitive: v.caseSensitive }]);
  }

  async function conditionalDialog(type) {
    const e = ed();
    const needs = { greater: 1, less: 1, equal: 1, between: 2, textContains: 1, top: 1, bottom: 1 }[type] ?? 0;
    const presets = [['red', '#ffc7ce', '#9c0006'], ['yellow', '#ffeb9c', '#9c5700'], ['green', '#c6efce', '#006100'], ['redText', null, '#9c0006'], ['bold', null, null], ['blue', '#ddebf7', '#1f4e78']];
    const v = await bodyDialog({
      title: t(`sheet.cf.${type}`), glyph: 'shConditional', width: 480,
      body: formRows([
        formRow('table', t('sheet.range'), `<input type="text" data-cf="range" value="${rangeName(e.range)}"/>`),
        needs >= 1 ? formRow('edit', type === 'top' || type === 'bottom' ? t('sheet.cf.count') : t('sheet.cf.value'), `<input type="text" data-cf="v1" value="${type === 'top' || type === 'bottom' ? '10' : ''}" autofocus/>`) : '',
        needs >= 2 ? formRow('edit', t('sheet.cf.and'), '<input type="text" data-cf="v2" value=""/>') : '',
        formRow('palette', t('sheet.cf.format'), `<select data-cf="preset">${presets.map(([id]) => opt(id, t(`sheet.cf.preset.${id}`), 'red')).join('')}</select>`),
      ]),
      read: (box) => {
        const range = parseRange(box.querySelector('[data-cf="range"]').value);
        if (!range) return null;
        const values = [box.querySelector('[data-cf="v1"]')?.value ?? '', box.querySelector('[data-cf="v2"]')?.value ?? ''].slice(0, needs);
        const [, fill, fg] = presets.find(([id]) => id === box.querySelector('[data-cf="preset"]').value);
        const style = { ...(fill ? { fill } : {}), ...(fg ? { color: fg } : {}), ...(box.querySelector('[data-cf="preset"]').value === 'bold' ? { bold: true } : {}) };
        const rule = { range, style };
        if (['greater', 'less', 'equal', 'between'].includes(type)) Object.assign(rule, { type: 'cellIs', op: type === 'equal' ? 'equal' : type, values });
        else if (type === 'textContains') Object.assign(rule, { type, values });
        else if (type === 'top' || type === 'bottom') Object.assign(rule, { type, rank: Number(values[0]) || 10 });
        else Object.assign(rule, { type });
        return rule;
      },
    });
    if (v) e.apply('conditional', [{ op: 'conditional', sheet: S(), index: null, rule: v }]);
  }

  async function validationDialog() {
    const e = ed();
    const range = e.range;
    const current = (e.sheet.validation ?? []).findIndex((v) => overlaps(v.range, range));
    const rule = current >= 0 ? e.sheet.validation[current] : { type: 'list', op: 'between', values: [], list: [], allowBlank: true, error: '' };
    const v = await bodyDialog({
      title: t('sheet.validation'), glyph: 'shValidation', width: 520,
      body: formRows([
        formRow('table', t('sheet.range'), `<input type="text" data-dv="range" value="${rangeName(current >= 0 ? rule.range : range)}"/>`),
        formRow('shValidation', t('sheet.dv.allow'), `<select data-dv="type">${['list', 'whole', 'decimal', 'date', 'time', 'textLength', 'custom'].map((id) => opt(id, t(`sheet.dv.${id}`), rule.type)).join('')}</select>`),
        formRow('sort', t('sheet.dv.op'), `<select data-dv="op">${['between', 'notBetween', 'equal', 'notEqual', 'greater', 'less', 'greaterOrEqual', 'lessOrEqual'].map((id) => opt(id, t(`sheet.op.${id}`), rule.op ?? 'between')).join('')}</select>`),
        formRow('edit', t('sheet.dv.values'), `<input type="text" data-dv="values" value="${escapeHtml(rule.type === 'list' ? (rule.list ?? []).join(', ') : (rule.values ?? []).join(', '))}" placeholder="${escapeHtml(t('sheet.dv.valuesTip'))}"/>`),
        formRow('check', t('sheet.dv.allowBlank'), `<label class="switch-wrap"><input type="checkbox" data-dv="blank" ${rule.allowBlank !== false ? 'checked' : ''}/><span class="switch"></span></label>`),
        formRow('info', t('sheet.dv.prompt'), `<input type="text" data-dv="prompt" value="${escapeHtml(rule.prompt ?? '')}"/>`),
        formRow('warning', t('sheet.dv.error'), `<input type="text" data-dv="error" value="${escapeHtml(rule.error ?? '')}"/>`),
      ]),
      extraButtons: current >= 0 ? [{ id: 'remove', label: t('sheet.clearValidation'), icon: 'trash', danger: true }] : [],
      read: (box) => {
        const get = (k) => box.querySelector(`[data-dv="${k}"]`);
        const r = parseRange(get('range').value);
        if (!r) return null;
        const type = get('type').value;
        const parts = get('values').value.split(',').map((s) => s.trim()).filter(Boolean);
        return { range: r, type, op: get('op').value, values: type === 'list' ? [] : parts, list: type === 'list' ? parts : [], allowBlank: get('blank').checked, prompt: get('prompt').value, error: get('error').value };
      },
    });
    if (v) e.apply('validation', [{ op: 'validation', sheet: S(), index: current >= 0 ? current : null, rule: v }]);
  }

  async function chartDialog(id = null) {
    const e = ed();
    const existing = id ? (e.sheet.charts ?? []).find((c) => c.id === id) : null;
    let range = e.range;
    if (!existing && range.r1 === range.r2 && range.c1 === range.c2) range = currentRegion(e, range.r1, range.c1);
    const chart = existing ?? { type: 'column', title: '', data: rangeName(range), seriesInRows: false, headers: true, legend: 'right' };
    // The preview draws the range being charted (headers in the first row, labels in the first column).
    const rangeData = (ref, inRows) => {
      const g = parseRange(String(ref ?? '').split('!').pop());
      if (!g) return null;
      const r2 = Math.min(g.r2, g.r1 + 60), c2 = Math.min(g.c2, g.c1 + 24);
      const val = (r, c) => { const cell = e.cell(r, c); if (!cell) return null; const v = typeof cell.v === 'object' && cell.v ? null : cell.v; return v; };
      const txt = (r, c) => { const cell = e.cell(r, c); return cell ? String(cell.d ?? cell.v ?? '') : ''; };
      const labels = g.c1 < c2 && [...Array(r2 - g.r1)].some((_, i) => typeof val(g.r1 + 1 + i, g.c1) === 'string');
      const c0 = labels ? g.c1 + 1 : g.c1;
      const rows = [...Array(Math.max(0, r2 - g.r1))].map((_, i) => g.r1 + 1 + i);
      const cols = [...Array(Math.max(0, c2 - c0 + 1))].map((_, i) => c0 + i);
      const num = (r, c) => { const v = val(r, c); return typeof v === 'number' ? v : Number(v) || 0; };
      if (!rows.length || !cols.length) return null;
      return inRows
        ? { categories: cols.map((c) => txt(g.r1, c)), series: rows.map((r) => ({ name: labels ? txt(r, g.c1) : '', values: cols.map((c) => num(r, c)) })) }
        : { categories: rows.map((r) => (labels ? txt(r, g.c1) : String(r - g.r1))), series: cols.map((c) => ({ name: txt(g.r1, c), values: rows.map((r) => num(r, c)) })) };
    };
    const preview = (box) => {
      const kind = box.querySelector('[data-ch="type"]').value;
      const sample = rangeData(box.querySelector('[data-ch="data"]').value, box.querySelector('[data-ch="rows"]').checked) ?? existing
        ?? { categories: ['A', 'B', 'C', 'D'], series: [{ name: '1', values: [4, 7, 3, 6] }, { name: '2', values: [2, 5, 6, 3] }] };
      box.querySelector('.chart-preview').innerHTML = chartSvg({ ...sample, kind, title: box.querySelector('[data-ch="title"]').value, legend: box.querySelector('[data-ch="legend"]').value }, 300, 180, { background: '#fff' });
      box.querySelectorAll('[data-ch-kind]').forEach((b) => b.classList.toggle('active', b.dataset.chKind === kind));
    };
    const v = await bodyDialog({
      title: t(existing ? 'sheet.editChart' : 'sheet.chart'), glyph: 'chartIcon', width: 600,
      body: `<div class="chart-kinds labelled">${chx.kindButtons().map(({ k, label, glyph }) => `<button type="button" class="chart-kind" data-ch-kind="${k}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>
        <div class="chart-form">${formRows([
          `<input type="hidden" data-ch="type" value="${chart.type ?? chart.kind ?? 'column'}"/>`,
          formRow('table', t('sheet.chartData'), `<input type="text" data-ch="data" value="${escapeHtml(chart.data)}"/>`),
          formRow('textTool', t('sheet.chartTitle'), `<input type="text" data-ch="title" value="${escapeHtml(chart.title ?? '')}"/>`),
          formRow('list', t('sheet.chartLegend'), `<select data-ch="legend">${['right', 'bottom', 'top', 'left', 'none'].map((id) => opt(id, t(`chart.legend.${id}`), chart.legend ?? 'right')).join('')}</select>`),
          formRow('rotateRight', t('sheet.seriesInRows'), `<label class="switch-wrap"><input type="checkbox" data-ch="rows" ${chart.seriesInRows ? 'checked' : ''}/><span class="switch"></span></label>`),
        ], 130)}<div class="chart-preview"></div></div>`,
      onMount: (box) => {
        preview(box);
        box.addEventListener('click', (ev) => { const b = ev.target.closest('[data-ch-kind]'); if (b) { box.querySelector('[data-ch="type"]').value = b.dataset.chKind; preview(box); } });
        box.addEventListener('input', () => preview(box));
        box.addEventListener('change', () => preview(box));
      },
      read: (box) => {
        const data = box.querySelector('[data-ch="data"]').value.trim();
        if (!parseRange(data.split('!').pop())) return null;
        return { type: box.querySelector('[data-ch="type"]').value, data, title: box.querySelector('[data-ch="title"]').value, legend: box.querySelector('[data-ch="legend"]').value, seriesInRows: box.querySelector('[data-ch="rows"]').checked, headers: true };
      },
    });
    if (!v) return;
    if (existing) { e.apply('chart', [{ op: 'chart', sheet: S(), id, chart: { ...stripComputed(existing), ...v } }]); return; }
    // A new chart: to the right of the data, in view.
    const g = e.geo;
    const x = Math.round((g.x(Math.min(range.c2 + 1, MAX_COLS - 1)) + 16) / e.zoom);
    const y = Math.round(g.y(range.r1) / e.zoom);
    const newId = `c${Date.now().toString(36)}`;
    await e.apply('chart', [{ op: 'chart', sheet: S(), id: newId, chart: { id: newId, ...v, x, y, w: 480, h: 290 } }]);
    e.selectObject({ kind: 'chart', id: newId });
  }

  async function dedupeDialog() {
    const e = ed();
    let range = e.range;
    if (range.r1 === range.r2) range = currentRegion(e, range.r1, range.c1);
    const header = looksLikeHeader(e, range);
    const cols = [];
    for (let c = range.c1; c <= range.c2; c += 1) cols.push(c);
    const v = await bodyDialog({
      title: t('sheet.removeDuplicates'), glyph: 'shDedupe', width: 460,
      body: formRows([formRow('table', t('sheet.range'), `<code>${rangeName(range)}</code>`), formRow('tableHeader', t('sheet.hasHeader'), `<label class="switch-wrap"><input type="checkbox" data-dd="header" ${header ? 'checked' : ''}/><span class="switch"></span></label>`), formRow('columns', t('sheet.columns'), `<span class="check-list">${cols.map((c) => `<label class="check-chip"><input type="checkbox" data-dd-col="${c}" checked/>${escapeHtml(header && e.cell(range.r1, c)?.d ? e.cell(range.r1, c).d : colName(c))}</label>`).join('')}</span>`)]),
      read: (box) => ({ header: box.querySelector('[data-dd="header"]').checked, cols: [...box.querySelectorAll('[data-dd-col]:checked')].map((el) => Number(el.dataset.ddCol)) }),
    });
    if (v?.cols.length) {
      const before = e.sheet.rows;
      await e.apply('removeDuplicates', [{ op: 'removeDuplicates', sheet: S(), range, cols: v.cols, header: v.header }]);
      app.notify('success', t('sheet.duplicatesRemoved', { n: Math.max(0, before - e.sheet.rows) }));
    }
  }

  async function textToColumnsDialog() {
    const e = ed();
    const v = await formDialog({ title: t('sheet.textToColumns'), icon: 'columns', fields: [{ id: 'delimiter', label: t('sheet.delimiter'), icon: 'columns', type: 'select', value: ',', options: [[',', t('sheet.delim.comma')], ['\t', t('sheet.delim.tab')], [';', t('sheet.delim.semicolon')], [' ', t('sheet.delim.space')], ['|', '|']] }] });
    if (v) e.apply('textToColumns', [{ op: 'textToColumns', sheet: S(), range: e.range, delimiter: v.delimiter }]);
  }

  async function namesDialog() {
    const e = ed();
    const names = e.book.names ?? [];
    const v = await bodyDialog({
      title: t('sheet.names'), glyph: 'tag', width: 520, ok: t('action.close'),
      body: names.length ? `<div class="names-list">${names.map((n) => `<div class="names-row"><b>${escapeHtml(n.name)}</b><code>${escapeHtml(n.ref)}</code><button type="button" class="icon-button" data-name-del="${escapeHtml(n.name)}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('')}</div>` : `<p class="muted">${escapeHtml(t('sheet.noNames'))}</p>`,
      onMount: (box) => box.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-name-del]');
        if (!b) return;
        e.apply('name', [{ op: 'name', name: b.dataset.nameDel, ref: null }]);
        b.closest('.names-row').remove();
      }),
      read: () => true,
    });
    void v;
  }

  // ───────────────────────── pivot tables, sparklines, what-if, outline, protection

  /** The pivot table under the active cell (or `r`, `c`). */
  function pivotAt(r = ed()?.sel.active.r, c = ed()?.sel.active.c) {
    const e = ed();
    return e ? (e.sheet.pivots ?? []).find((p) => p.range && r >= p.range.r1 && r <= p.range.r2 && c >= p.range.c1 && c <= p.range.c2) ?? null : null;
  }
  /** Sparklines whose cells are in `range`: [{ group, gi, ii, item }]. */
  function sparksIn(range) {
    const out = [];
    (ed()?.sheet.sparklines ?? []).forEach((g, gi) => g.items.forEach((item, ii) => { if (range && item.r >= range.r1 && item.r <= range.r2 && item.c >= range.c1 && item.c <= range.c2) out.push({ group: g, gi, ii, item }); }));
    return out;
  }
  const hasOutline = () => Object.keys(ed().sheet.rowLevels ?? {}).length > 0 || Object.keys(ed().sheet.colLevels ?? {}).length > 0;
  const PIVOT_FUNCS = ['sum', 'count', 'average', 'min', 'max', 'product'];
  const SUBTOTAL_FUNCS = ['sum', 'count', 'average', 'max', 'min', 'product', 'countNums', 'stdev', 'var'];
  const fieldsOf = (source) => app.core('sheet.pivotFields', { id: ed().id, sheet: S(), source });

  /** The edited pivot table; fields that only a slicer filters keep their filter unless they became report filters. */
  const withSlicerFilters = (old, next) => {
    const slicerFields = (old.slicerFields ?? []).filter((f) => !next.filters.some((x) => x.field === f));
    return { ...old, ...next, range: null, slicerFields, filters: [...next.filters, ...(old.filters ?? []).filter((x) => slicerFields.includes(x.field))] };
  };

  async function pivotDialog(existing = null) {
    const e = ed();
    let range = e.range;
    if (!existing && range.r1 === range.r2 && range.c1 === range.c2) range = currentRegion(e, range.r1, range.c1);
    const source = existing?.source ?? `${e.quotedSheet()}!${rangeName(range)}`;
    const roles = {}; const funcs = {}; const items = {};
    if (existing) {
      for (const f of existing.rows ?? []) roles[f] = 'rows';
      for (const f of existing.cols ?? []) roles[f] = 'cols';
      for (const f of existing.filters ?? []) { if (!roles[f.field] && !existing.slicerFields?.includes(f.field)) roles[f.field] = 'filter'; items[f.field] = f.items?.length === 1 ? f.items[0] : ''; }
      for (const v of existing.values ?? []) { if (!roles[v.field]) roles[v.field] = 'values'; funcs[v.field] = v.func ?? 'sum'; }
    }
    let info = await fieldsOf(source).catch(() => ({ fields: [], items: [] }));
    const roleOpts = (cur) => ['', 'rows', 'cols', 'values', 'filter'].map((id) => opt(id, t(`sheet.pv.role.${id || 'none'}`), cur ?? '')).join('');
    const fieldRows = () => (info.fields.length
      ? info.fields.map((f, i) => formRow('tag', f, `<select data-pv-role="${i}">${roleOpts(roles[f])}</select><select data-pv-func="${i}">${PIVOT_FUNCS.map((id) => opt(id, t(`sheet.fn.${id}`), funcs[f] ?? 'sum')).join('')}</select><select data-pv-item="${i}">${opt('', t('sheet.pv.all'), items[f] ?? '')}${(info.items[i] ?? []).slice(0, 200).map((it) => opt(it, it || t('sheet.blanks'), items[f] ?? '')).join('')}</select>`)).join('')
      : `<p class="muted">${escapeHtml(t('sheet.pv.noFields'))}</p>`);
    const sync = (box) => box.querySelectorAll('[data-pv-role]').forEach((el) => {
      const i = el.dataset.pvRole;
      box.querySelector(`[data-pv-func="${i}"]`).disabled = el.value !== 'values';
      box.querySelector(`[data-pv-item="${i}"]`).disabled = el.value !== 'filter';
    });
    const near = `${colName(Math.min(MAX_COLS - 1, range.c2 + 2))}${range.r1 + 1}`;
    const v = await bodyDialog({
      title: t(existing ? 'sheet.pivotEdit' : 'sheet.pivot'), glyph: existing ? 'shPivotEdit' : 'shPivot', width: 640,
      body: `<div class="pv-dialog">${formRows([
        formRow('table', t('sheet.pv.source'), `<input type="text" data-pv="source" value="${escapeHtml(source)}" spellcheck="false"/>`),
        existing ? '' : formRow('pageAdd', t('sheet.pv.place'), `<select data-pv="place">${opt('new', t('sheet.pv.newSheet'), 'new')}${opt('here', t('sheet.pv.thisSheet'), 'new')}</select><input type="text" data-pv="at" value="${near}" spellcheck="false"/>`),
        formRow('shSubtotal', t('sheet.pv.subtotals'), `<label class="switch-wrap"><input type="checkbox" data-pv="subtotals" ${existing?.subtotals === false ? '' : 'checked'}/><span class="switch"></span></label>`),
        formRow('shSum', t('sheet.pv.grandTotals'), `<label class="switch-wrap"><input type="checkbox" data-pv="totals" ${existing && existing.colTotals === false ? '' : 'checked'}/><span class="switch"></span></label>`),
      ], 150)}<h4 class="dialog-section">${icon('list')}${escapeHtml(t('sheet.pv.fields'))}</h4><div class="pv-fields form-rows" style="--label-col:150px">${fieldRows()}</div></div>`,
      onMount: (box) => {
        sync(box);
        box.addEventListener('change', async (ev) => {
          if (ev.target.matches('[data-pv="source"]')) {
            info = await fieldsOf(ev.target.value).catch(() => ({ fields: [], items: [] }));
            box.querySelector('.pv-fields').innerHTML = fieldRows();
          }
          sync(box);
        });
      },
      read: (box) => {
        const p = { source: box.querySelector('[data-pv="source"]').value.trim(), rows: [], cols: [], values: [], filters: [], subtotals: box.querySelector('[data-pv="subtotals"]').checked };
        p.rowTotals = box.querySelector('[data-pv="totals"]').checked;
        p.colTotals = p.rowTotals;
        info.fields.forEach((f, i) => {
          const role = box.querySelector(`[data-pv-role="${i}"]`)?.value;
          if (role === 'rows' || role === 'cols') p[role].push(f);
          if (role === 'values') p.values.push({ field: f, func: box.querySelector(`[data-pv-func="${i}"]`).value });
          if (role === 'filter') { const item = box.querySelector(`[data-pv-item="${i}"]`).value; p.filters.push({ field: f, items: item ? [item] : null }); }
        });
        if (!p.values.length && !p.rows.length && !p.cols.length) { app.notify('warning', t('sheet.pv.pickField')); return null; }
        const place = box.querySelector('[data-pv="place"]')?.value ?? 'here';
        const at = parseRange(box.querySelector('[data-pv="at"]')?.value ?? '') ?? { r1: 0, c1: 0 };
        return { pivot: p, place, at };
      },
    });
    if (!v) return;
    if (existing) { await e.apply('pivotEdit', [{ op: 'pivot', sheet: S(), id: existing.id, pivot: withSlicerFilters(existing, v.pivot) }]); return; }
    if (v.place === 'new') {
      const at = S() + 1;
      await e.apply('pivot', [{ op: 'addSheet', at }, { op: 'pivot', sheet: at, id: '', pivot: { ...v.pivot, r: 2, c: 0 } }]);
      if (e.sheetIndex === at) e.select(2, 0);
    } else await e.apply('pivot', [{ op: 'pivot', sheet: S(), id: '', pivot: { ...v.pivot, r: v.at.r1, c: v.at.c1 } }]);
  }

  async function sparklineDialog(kind) {
    const e = ed();
    let range = e.range;
    if (range.r1 === range.r2 && range.c1 === range.c2) range = currentRegion(e, range.r1, range.c1);
    const next = Math.min(MAX_COLS - 1, range.c2 + 1);
    const glyph = { line: 'shSparkLine', column: 'shSparkColumn', winLoss: 'shSparkWinLoss' }[kind];
    const v = await formDialog({
      title: t({ line: 'sheet.sparkLine', column: 'sheet.sparkColumn', winLoss: 'sheet.sparkWinLoss' }[kind]), icon: glyph,
      fields: [
        { id: 'data', label: t('sheet.spark.data'), icon: 'table', value: rangeName(range), autofocus: true },
        { id: 'location', label: t('sheet.spark.location'), icon: 'goTo', value: rangeName({ r1: range.r1, c1: next, r2: range.r2, c2: next }) },
      ],
    });
    if (!v) return;
    const data = parseRange(v.data.split('!').pop());
    const loc = parseRange(v.location);
    const prefix = v.data.includes('!') ? `${v.data.slice(0, v.data.lastIndexOf('!'))}!` : '';
    if (!data || !loc) { app.notify('warning', t('sheet.spark.bad')); return; }
    const items = [];
    const n = Math.max(loc.r2 - loc.r1, loc.c2 - loc.c1) + 1;
    if (n === 1) items.push({ r: loc.r1, c: loc.c1, data: prefix + rangeName(data) });
    else if (loc.c1 === loc.c2 && data.r2 - data.r1 + 1 === n) for (let i = 0; i < n; i += 1) items.push({ r: loc.r1 + i, c: loc.c1, data: prefix + rangeName({ ...data, r1: data.r1 + i, r2: data.r1 + i }) });
    else if (loc.r1 === loc.r2 && data.c2 - data.c1 + 1 === n) for (let i = 0; i < n; i += 1) items.push({ r: loc.r1, c: loc.c1 + i, data: prefix + rangeName({ ...data, c1: data.c1 + i, c2: data.c1 + i }) });
    else { app.notify('warning', t('sheet.spark.bad')); return; }
    await e.apply('sparkline', [{ op: 'sparkline', sheet: S(), group: { type: kind, items, markers: false, high: kind !== 'winLoss', low: false, negative: kind !== 'line' } }]);
  }

  function clearSparklines() {
    const e = ed();
    const groups = new Map();
    for (const h of sparksIn(e.range)) { if (!groups.has(h.gi)) groups.set(h.gi, []); groups.get(h.gi).push(h.ii); }
    const ops = [...groups].sort((a, b) => b[0] - a[0]).map(([gi, iis]) => {
      const g = e.sheet.sparklines[gi];
      const left = g.items.filter((_, ii) => !iis.includes(ii));
      return { op: 'sparkline', sheet: S(), index: gi, group: left.length ? { ...g, items: left } : null };
    });
    if (ops.length) e.apply('sparkClear', ops);
  }

  /** Changes one setting of the sparkline group under the active cell. */
  function sparkSetting(patch) {
    const e = ed();
    const hit = sparksIn({ r1: e.sel.active.r, c1: e.sel.active.c, r2: e.sel.active.r, c2: e.sel.active.c })[0];
    if (hit) e.apply('sparkline', [{ op: 'sparkline', sheet: S(), index: hit.gi, group: { ...hit.group, ...patch } }]);
  }

  async function goalSeekDialog() {
    const e = ed();
    const v = await formDialog({
      title: t('sheet.goalSeek'), icon: 'shGoalSeek',
      fields: [
        { id: 'set', label: t('sheet.gs.set'), icon: 'shFunction', value: cellName(e.sel.active.r, e.sel.active.c), autofocus: true },
        { id: 'to', label: t('sheet.gs.to'), icon: 'shGoalSeek', value: '' },
        { id: 'change', label: t('sheet.gs.change'), icon: 'edit', value: '' },
      ],
    });
    if (!v) return;
    try {
      const res = await app.core('sheet.goalSeek', { id: e.id, sheet: S(), set: v.set.trim(), to: v.to.trim(), change: v.change.trim() });
      const at = parseRange(v.change.trim());
      await e.apply('goalSeek', [{ op: 'set', sheet: S(), r: at.r1, c: at.c1, input: String(res.value) }]);
      app.notify(res.ok ? 'success' : 'warning', t(res.ok ? 'sheet.gs.found' : 'sheet.gs.notFound', { value: fmtNumber(res.value), result: fmtNumber(res.result) }));
    } catch (error) {
      const message = String(error?.message ?? error);
      app.notify('warning', message.startsWith('invalid:') ? message.slice(8).trim() : message);
    }
  }

  /** The scenario manager: the list, then what is chosen (show, add, edit, delete, summary). */
  async function scenarioManager() {
    for (;;) {
      const e = ed();
      const list = e.sheet.scenarios ?? [];
      let action = null;
      await bodyDialog({
        title: t('sheet.scenarios'), glyph: 'shScenario', width: 560, ok: t('action.close'),
        body: `<div class="names-list sc-list">${list.length ? list.map((s, i) => `<div class="names-row"><b>${escapeHtml(s.name)}</b><code>${escapeHtml((s.cells ?? []).map((a) => cellName(a.r, a.c)).join(', '))}</code><button type="button" class="icon-button" data-sc="show:${i}" title="${escapeHtml(t('sheet.sc.show'))}" aria-label="${escapeHtml(t('sheet.sc.show'))}">${icon('eye')}</button><button type="button" class="icon-button" data-sc="edit:${i}" title="${escapeHtml(t('sheet.sc.edit'))}" aria-label="${escapeHtml(t('sheet.sc.edit'))}">${icon('edit')}</button><button type="button" class="icon-button" data-sc="delete:${i}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('') : `<p class="muted">${escapeHtml(t('sheet.sc.none'))}</p>`}</div>
          <div class="insp-buttons sc-actions"><button type="button" class="insp-button" data-sc="add">${icon('plus')}<span>${escapeHtml(t('sheet.sc.add'))}</span></button>${list.length ? `<button type="button" class="insp-button" data-sc="summary">${icon('docProps')}<span>${escapeHtml(t('sheet.sc.summary'))}</span></button>` : ''}</div>`,
        onMount: (box) => box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-sc]');
          if (!b) return;
          action = b.dataset.sc;
          box.closest('.popup, .dialog')?.querySelector('[data-dialog-button="ok"]')?.click();
        }),
        read: () => true,
      });
      if (!action) return;
      const [kind, arg] = action.split(':');
      const i = Number(arg);
      if (kind === 'show') await e.apply('showScenario', [{ op: 'showScenario', sheet: S(), index: i }]);
      else if (kind === 'delete') await e.apply('scenario', [{ op: 'scenario', sheet: S(), index: i, scenario: null }]);
      else if (kind === 'summary') {
        const r = await formDialog({ title: t('sheet.sc.summary'), icon: 'docProps', fields: [{ id: 'results', label: t('sheet.sc.results'), icon: 'shFunction', value: cellName(e.sel.active.r, e.sel.active.c), autofocus: true }] });
        if (r) await e.apply('scenarioSummary', [{ op: 'scenarioSummary', sheet: S(), results: r.results }]);
        return;
      } else {
        const cur = kind === 'edit' ? list[i] : null;
        const cellsText = cur ? cur.cells.map((a) => cellName(a.r, a.c)).join(',') : rangeName(e.range);
        const f = await formDialog({
          title: t(cur ? 'sheet.sc.edit' : 'sheet.sc.add'), icon: 'shScenario',
          fields: [
            { id: 'name', label: t('sheet.sc.name'), icon: 'tag', value: cur?.name ?? '', autofocus: true },
            { id: 'cells', label: t('sheet.sc.cells'), icon: 'goTo', value: cellsText },
            { id: 'values', label: t('sheet.sc.values'), icon: 'edit', value: cur ? cur.values.join(', ') : '', placeholder: t('sheet.dv.valuesTip') },
            { id: 'comment', label: t('sheet.sc.comment'), icon: 'comment', value: cur?.comment ?? '' },
          ],
        });
        if (f) {
          const cells = [];
          for (const part of f.cells.split(/[,;]/)) { const g = parseRange(part.trim()); if (g) for (let r = g.r1; r <= g.r2 && cells.length < 32; r += 1) for (let c = g.c1; c <= g.c2 && cells.length < 32; c += 1) cells.push({ r, c }); }
          const typed = f.values.split(',').map((s) => s.trim());
          const values = cells.map((a, k) => (typed[k] ? typed[k] : e.cell(a.r, a.c)?.i ?? ''));
          await e.apply('scenario', [{ op: 'scenario', sheet: S(), index: cur ? i : null, scenario: { name: f.name, comment: f.comment, cells, values } }]);
        }
      }
    }
  }

  async function dataTableDialog() {
    const e = ed();
    const range = e.range;
    const v = await formDialog({
      title: t('sheet.dataTable'), icon: 'shDataTable', note: t('sheet.dt.note', { range: rangeName(range) }),
      fields: [
        { id: 'rowInput', label: t('sheet.dt.row'), icon: 'shFreezeRow', value: '', autofocus: true },
        { id: 'colInput', label: t('sheet.dt.col'), icon: 'shFreezeCol', value: '' },
      ],
    });
    if (!v) return;
    const op = { op: 'dataTable', sheet: S(), range };
    if (v.rowInput.trim()) op.rowInput = v.rowInput.trim();
    if (v.colInput.trim()) op.colInput = v.colInput.trim();
    await e.apply('dataTable', [op]);
  }

  async function groupLines(group) {
    const e = ed();
    // The raw selection: e.range clips whole rows / columns to the used area.
    const range = e.sel.ranges[0];
    let axis = range.c1 === 0 && range.c2 >= MAX_COLS - 1 ? 'rows' : range.r1 === 0 && range.r2 >= MAX_ROWS - 1 ? 'cols' : null;
    if (!axis) {
      const v = await formDialog({ title: t(group ? 'sheet.group' : 'sheet.ungroup'), icon: group ? 'shGroup' : 'shUngroup', fields: [{ id: 'axis', label: t('sheet.ol.what'), icon: group ? 'shGroup' : 'shUngroup', type: 'select', value: 'rows', options: [['rows', t('sheet.ol.rows')], ['cols', t('sheet.ol.cols')]] }] });
      if (!v) return;
      axis = v.axis;
    }
    const from = axis === 'rows' ? range.r1 : range.c1;
    const to = axis === 'rows' ? range.r2 : range.c2;
    await e.apply(group ? 'group' : 'ungroup', [{ op: group ? 'group' : 'ungroup', sheet: S(), axis, from, to }]);
  }

  /** Hides or shows the group the active cell is in (rows first, then columns). */
  function detail(hide) {
    const e = ed();
    const { r, c } = e.sel.active;
    const lv = (levels, i) => Number(levels?.[i] ?? 0);
    const s = e.sheet;
    const near = (levels, i) => lv(levels, i) > 0 || lv(levels, i - 1) > lv(levels, i) || lv(levels, i + 1) > lv(levels, i);
    const axis = near(s.rowLevels, r) ? 'rows' : near(s.colLevels, c) ? 'cols' : null;
    if (!axis) { app.notify('info', t('sheet.ol.none')); return; }
    e.apply(hide ? 'hideDetail' : 'showDetail', [{ op: 'outlineCollapse', sheet: S(), axis, at: axis === 'rows' ? r : c, collapsed: hide }]);
  }

  async function subtotalDialog() {
    const e = ed();
    let range = e.range;
    if (range.r1 === range.r2) range = currentRegion(e, range.r1, range.c1);
    const cols = [];
    for (let c = range.c1; c <= range.c2; c += 1) cols.push([c, e.cell(range.r1, c)?.d || `${t('sheet.column')} ${colName(c)}`]);
    const lastNum = [...cols].reverse().find(([c]) => e.cell(range.r1 + 1, c)?.k === 'n')?.[0] ?? range.c2;
    const v = await bodyDialog({
      title: t('sheet.subtotal'), glyph: 'shSubtotal', width: 520,
      body: formRows([
        formRow('table', t('sheet.range'), `<code>${rangeName(range)}</code>`),
        formRow('sortRows', t('sheet.st.groupBy'), `<select data-st="by">${cols.map(([c, label]) => opt(c, label, range.c1)).join('')}</select>`),
        formRow('shFunction', t('sheet.st.func'), `<select data-st="func">${SUBTOTAL_FUNCS.map((id) => opt(id, t(`sheet.fn.${id}`), 'sum')).join('')}</select>`),
        formRow('columns', t('sheet.st.cols'), `<span class="check-list">${cols.map(([c, label]) => `<label class="check-chip"><input type="checkbox" data-st-col="${c}" ${c === lastNum ? 'checked' : ''}/>${escapeHtml(label)}</label>`).join('')}</span>`),
        formRow('refresh', t('sheet.st.replace'), '<label class="switch-wrap"><input type="checkbox" data-st="replace" checked/><span class="switch"></span></label>'),
      ]),
      read: (box) => {
        const picked = [...box.querySelectorAll('[data-st-col]:checked')].map((el) => Number(el.dataset.stCol));
        return picked.length ? { groupBy: Number(box.querySelector('[data-st="by"]').value), func: box.querySelector('[data-st="func"]').value, cols: picked, replace: box.querySelector('[data-st="replace"]').checked } : null;
      },
    });
    if (v) await e.apply('subtotal', [{ op: 'subtotal', sheet: S(), range, ...v }]);
  }

  const ALLOW = ['selectLocked', 'selectUnlocked', 'formatCells', 'formatColumns', 'formatRows', 'insertColumns', 'insertRows', 'insertHyperlinks', 'deleteColumns', 'deleteRows', 'sort', 'autoFilter', 'pivotTables', 'objects', 'scenarios'];
  const hasPassword = (p) => Boolean(p?.password && (p.password.hash || p.password.hashValue));

  async function protectSheet() {
    const e = ed();
    const p = e.sheet.protection;
    if (p) {
      let password = '';
      if (hasPassword(p)) {
        const v = await formDialog({ title: t('sheet.unprotectSheet'), icon: 'shProtectSheet', fields: [{ id: 'password', label: t('sheet.pr.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
        if (!v) return;
        password = v.password;
      }
      await e.apply('unprotectSheet', [{ op: 'unprotectSheet', sheet: S(), password }]);
      return;
    }
    const v = await bodyDialog({
      title: t('sheet.protectSheet'), glyph: 'shProtectSheet', width: 520,
      body: `${formRows([formRow('lock', t('sheet.pr.password'), '<input type="password" data-pr="password" value="" autocomplete="new-password" autofocus/>'), formRow('lock', t('sheet.pr.confirm'), '<input type="password" data-pr="confirm" value="" autocomplete="new-password"/>')])}<h4 class="dialog-section">${icon('check')}${escapeHtml(t('sheet.pr.allow'))}</h4><div class="check-list pr-allow">${ALLOW.map((k) => `<label class="check-row"><input type="checkbox" data-pr-allow="${k}" ${k.startsWith('select') ? 'checked' : ''}/><span>${escapeHtml(t(`sheet.pr.${k}`))}</span></label>`).join('')}</div>`,
      read: (box) => {
        const pw = box.querySelector('[data-pr="password"]').value;
        if (pw !== box.querySelector('[data-pr="confirm"]').value) { app.notify('warning', t('sheet.pr.mismatch')); return null; }
        const allow = {};
        for (const el of box.querySelectorAll('[data-pr-allow]')) allow[el.dataset.prAllow] = el.checked;
        return { password: pw, allow };
      },
    });
    if (v) await e.apply('protectSheet', [{ op: 'protectSheet', sheet: S(), password: v.password, allow: v.allow }]);
  }

  async function protectBook() {
    const e = ed();
    const p = e.book.protection;
    if (p) {
      let password = '';
      if (hasPassword(p)) {
        const v = await formDialog({ title: t('sheet.unprotectBook'), icon: 'shProtectBook', fields: [{ id: 'password', label: t('sheet.pr.password'), icon: 'lock', type: 'password', value: '', autofocus: true }] });
        if (!v) return;
        password = v.password;
      }
      await e.apply('unprotectBook', [{ op: 'unprotectBook', password }]);
      return;
    }
    const v = await formDialog({ title: t('sheet.protectBook'), icon: 'shProtectBook', note: t('sheet.pr.bookNote'), fields: [{ id: 'password', label: t('sheet.pr.password'), icon: 'lock', type: 'password', value: '', autofocus: true }, { id: 'confirm', label: t('sheet.pr.confirm'), icon: 'lock', type: 'password', value: '' }] });
    if (!v) return;
    if (v.password !== v.confirm) { app.notify('warning', t('sheet.pr.mismatch')); return; }
    await e.apply('protectBook', [{ op: 'protectBook', password: v.password, structure: true }]);
  }

  // ───────────────────────── menus

  function menus(menuItems) {
    const e = ed();
    const fnMenu = (cat) => ({ label: t(`sheet.cat.${cat}`), icon: 'shFunction', items: (e?.functions ?? []).filter((f) => f.category === cat).slice(0, 60).map((f) => ({ label: f.name, icon: 'shFunction', tip: f.description, run: () => { if (e.mode === 'ready') e.beginEdit('edit', `=${f.name}(`); } })) });
    return {
      edit: [
        ...menuItems(['undo', 'redo', 'sep', 'cut', 'copy', 'paste', 'sh.pasteSpecial', 'sep', 'sh.fillDown', 'sh.fillRight']),
        { label: t('sheet.clear'), icon: 'clear', items: menuItems(['sh.clearAll', 'sh.clearContents', 'sh.clearFormats', 'sh.clearComments']) },
        ...menuItems(['sep', 'sh.insertCells', 'sh.deleteCells', 'sep', 'selectAll', 'find', 'replace', 'sh.goTo', 'sh.goToSpecial', 'sep', 'hanja', 'hanjaToHangul', 'sep', 'settings']),
      ],
      insert: [
        ...menuItems(['sh.insertRowAbove', 'sh.insertRowBelow', 'sh.insertColLeft', 'sh.insertColRight', 'sep', 'sh.insertSheet', 'sep', 'sh.pivot', 'sh.chart', 'sh.pivotChart', 'sh.picture']),
        ...shp.insertItems(menuItems),
        { label: t('sheet.sparklines'), icon: 'shSparkLine', items: menuItems(['sh.sparkLine', 'sh.sparkColumn', 'sh.sparkWinLoss', 'sep', 'sh.sparkClear']) },
        ...tbl.insertMenu(menuItems),
        ...menuItems(['sep', 'sh.comment', 'sh.link', 'sep', 'sh.insertFunction', 'sh.insertDate', 'sh.insertTime']),
      ],
      format: [
        ...menuItems(['sh.formatCells', 'sep']),
        { label: t('submenu.font'), icon: 'font', items: menuItems(['sh.bold', 'sh.italic', 'sh.underline', 'sh.strike', 'sep', 'sh.fontGrow', 'sh.fontShrink', 'sep', 'sh.textColor', 'sh.fillColor']) },
        { label: t('submenu.align'), icon: 'alignCenter', items: menuItems(['sh.alignLeft', 'sh.alignCenter', 'sh.alignRight', 'sep', 'sh.alignTop', 'sh.alignMiddle', 'sh.alignBottom', 'sep', 'sh.wrap', 'sh.indentMore', 'sh.indentLess']) },
        { label: t('sheet.numberFormat'), icon: 'shNumber', items: [...NUM_FORMATS().map(([id, code, glyph]) => ({ label: t(`sheet.num.${id}`), icon: glyph, disabled: !e, run: () => e.styleSelection('numFmt', { numFmt: code === 'General' ? null : code }) })), 'sep', ...menuItems(['sh.decInc', 'sh.decDec'])] },
        { label: t('sheet.borders'), icon: 'tableBorders', items: BORDER_PRESETS.map(([id, glyph]) => ({ label: t(`sheet.border.${id}`), icon: glyph, disabled: !e, run: () => border(id) })) },
        { label: t('sheet.merge'), icon: 'mergeCells', items: [{ label: t('sheet.mergeCenter'), icon: 'mergeCells', disabled: !e, run: () => merge('center') }, { label: t('sheet.mergeAcross'), icon: 'shMergeAcross', disabled: !e, run: () => merge('across') }, { label: t('sheet.mergeOnly'), icon: 'shMergeOnly', disabled: !e, run: () => merge('merge') }, ...menuItems(['sh.unmerge'])] },
        'sep',
        { label: t('sheet.rowsCols'), icon: 'shRowHeight', items: menuItems(['sh.rowHeight', 'sh.autoFitRows', 'sh.hideRows', 'sh.unhideRows', 'sep', 'sh.colWidth', 'sh.autoFitCols', 'sh.hideCols', 'sh.unhideCols']) },
        { label: t('sheet.sheetMenu'), icon: 'pageRename', items: menuItems(['sh.renameSheet', 'sh.tabColor', 'sh.duplicateSheet', 'sh.moveSheetLeft', 'sh.moveSheetRight', 'sep', 'sh.hideSheet', 'sh.unhideSheet', 'sh.deleteSheet']) },
        'sep', ...shp.formatItems(menuItems),
        'sep', { label: t('sheet.conditional'), icon: 'shConditional', disabled: !e, run: () => app.run('sh.conditional') },
        ...menuItems(['sh.formatPainter', 'sh.clearFormats']),
        'sep', ...pgl.formatMenu(menuItems),
      ],
      data: [
        ...menuItems(['sh.sortAsc', 'sh.sortDesc', 'sh.sortCustom', 'sep', 'sh.filter', 'sh.clearFilter', 'sep', 'sh.removeDuplicates', 'sh.textToColumns', 'sep', 'sh.validation', 'sh.clearValidation', 'sep']),
        ...ana.dataItems(menuItems), 'sep',
        { label: t('sheet.pivotMenu'), icon: 'shPivot', items: menuItems(['sh.pivot', 'sh.pivotEdit', 'sh.pivotRefresh', 'sh.pivotRefreshAll', 'sep', 'sh.pivotDelete']) },
        { label: t('sheet.whatIf'), icon: 'shGoalSeek', items: menuItems(['sh.goalSeek', 'sh.scenarios', 'sh.dataTable', 'sep', 'sh.solver']) },
        ana.analysisMenu(menuItems),
        { label: t('sheet.outline'), icon: 'shGroup', items: menuItems(['sh.group', 'sh.ungroup', 'sep', 'sh.hideDetail', 'sh.showDetail', 'sh.clearOutline', 'sep', 'sh.subtotal', 'sh.removeSubtotals']) },
        { label: t('sheet.protection'), icon: 'shProtectSheet', items: menuItems(['sh.protectSheet', 'sh.protectBook', 'sep', 'sh.lockCells']) },
        ...menuItems(['sep', 'sh.names', 'sh.defineName']),
      ],
      formulas: [
        ...menuItems(['sh.insertFunction', 'sep', 'sh.autoSum', 'sh.autoAverage', 'sh.autoCount', 'sh.autoMax', 'sh.autoMin', 'sep']),
        ...FUNCTION_CATEGORIES.map(fnMenu),
        'sep', ...menuItems(['sh.names', 'sh.defineName']),
        'sep', ...aud.formulasMenu(menuItems), ...menuItems(['sh.goToSpecial']),
      ],
      view: [
        { label: t('submenu.zoom'), icon: 'zoomIn', items: menuItems(['zoomIn', 'zoomOut', 'zoom100']) },
        'sep', ...pgl.viewMenu(menuItems), 'sep', ...win.viewMenu(menuItems),
        'sep', ...menuItems(['sh.freeze', 'sh.freezeRow', 'sh.freezeCol', 'sh.unfreeze', 'sep', 'sh.gridlines', 'sh.showFormulas', 'sh.watchWindow', 'sep', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'sep']),
        { label: `${t('cmd.themeMenu')}…`, icon: 'palette', run: () => app.run('themeMenu') },
        ...menuItems(['language', 'sep', 'home']),
      ],
    };
  }

  /** Right click on the cells. */
  function cellMenu(e, event) {
    const items = app.menuItems(['cut', 'copy', 'paste', 'sh.pasteSpecial', 'sep']);
    const range = e.sel.ranges[0];
    const wholeRows = range.c1 === 0 && range.c2 >= MAX_COLS - 1;
    const wholeCols = range.r1 === 0 && range.r2 >= MAX_ROWS - 1;
    if (wholeRows) items.push(...app.menuItems(['sh.insertRowAbove', 'sh.insertRowBelow', 'sh.deleteRows', 'sep', 'sh.rowHeight', 'sh.autoFitRows', 'sh.hideRows', 'sh.unhideRows']));
    else if (wholeCols) items.push(...app.menuItems(['sh.insertColLeft', 'sh.insertColRight', 'sh.deleteCols', 'sep', 'sh.colWidth', 'sh.autoFitCols', 'sh.hideCols', 'sh.unhideCols']));
    else {
      items.push({ label: t('menu.insert'), icon: 'iconInsert', items: app.menuItems(['sh.insertCells', 'sep', 'sh.insertRowAbove', 'sh.insertRowBelow', 'sh.insertColLeft', 'sh.insertColRight']) });
      items.push({ label: t('action.delete'), icon: 'trash', items: app.menuItems(['sh.deleteCells', 'sep', 'sh.deleteRows', 'sh.deleteCols']) });
      items.push(...app.menuItems(['sh.clearContents']));
    }
    items.push('sep', { label: t('sheet.sort'), icon: 'sort', items: app.menuItems(['sh.sortAsc', 'sh.sortDesc', 'sh.sortCustom']) }, ...app.menuItems(['sh.filter', 'sep', 'sh.comment', 'sh.link', 'sep', 'sh.formatCells', 'sh.conditional']));
    if (pivotAt()) items.push('sep', ...app.menuItems(['sh.pivotEdit', 'sh.pivotRefresh', 'sh.pivotDelete']));
    items.push(...tbl.cellMenuItems());
    items.push(...aud.cellMenuItems());
    items.push(...misc.cellMenuItems());
    items.push(...app.menuItems(shp.cellMenuItems()));
    if (sparksIn(e.range).length) items.push('sep', ...app.menuItems(['sh.sparkClear']));
    if (wholeRows || wholeCols) items.push('sep', ...app.menuItems(['sh.group', 'sh.ungroup']));
    const cell = e.cell(e.sel.active.r, e.sel.active.c);
    if (cell?.link) items.push({ label: t('sheet.openLink'), icon: 'hyperlink', run: () => app.openLink(cell.link) });
    const list = (e.sheet.validation ?? []).find((v) => v.type === 'list' && v.range && e.sel.active.r >= v.range.r1 && e.sel.active.r <= v.range.r2 && e.sel.active.c >= v.range.c1 && e.sel.active.c <= v.range.c2);
    if (list) items.unshift({ label: t('sheet.pickFromList'), icon: 'list', items: (list.list ?? []).map((value) => ({ label: value, icon: 'check', run: () => e.apply('typing', [{ op: 'set', sheet: S(), ...e.sel.active, input: value }]) })) }, 'sep');
    items.push(...(app.extraMenu?.('sheet') ?? []));
    showMenu(items, { left: event.clientX, top: event.clientY });
  }

  function sheetTabMenu(e, event) {
    showMenu(app.menuItems(['sh.insertSheet', 'sh.deleteSheet', 'sh.renameSheet', 'sh.duplicateSheet', 'sep', 'sh.moveSheetLeft', 'sh.moveSheetRight', 'sh.tabColor', 'sep', 'sh.hideSheet', 'sh.unhideSheet']), { left: event.clientX, top: event.clientY });
  }

  function sheetObjectMenu(e, event) {
    const obj = e.selectedObject;
    const items = [...tbl.objectMenuItems(e)];
    items.push(...chx.objectMenuItems(e));
    items.push(...misc.objectMenuItems(e));
    items.push({ label: t('action.delete'), icon: 'trash', danger: true, run: () => e.deleteObject() });
    showMenu(items, { left: event.clientX, top: event.clientY });
  }

  /** The drop-down of a filter header: sort, and the values to show. */
  async function filterMenu(e, col, anchor, tableName = null) {
    const tb = tableName ? (e.sheet.tables ?? []).find((x) => x.name === tableName) : null;
    const f = tb ? { range: { ...tb.range, r2: tb.range.r2 - (tb.totals ? 1 : 0) }, columns: tb.filter ?? {} } : e.sheet.filter;
    if (!f) return;
    const lastRow = tb ? f.range.r2 : Math.max(f.range.r2, e.sheet.rows - 1);
    const values = new Map();
    for (let r = f.range.r1 + 1; r <= lastRow; r += 1) { const d = e.cell(r, col)?.d ?? ''; values.set(d, (values.get(d) ?? 0) + 1); }
    const current = f.columns?.[col] ?? f.columns?.[String(col)];
    const shown = new Set(current?.values ?? [...values.keys()]);
    const sorted = [...values.keys()].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    const v = await bodyDialog({
      title: t('sheet.filterColumn', { col: colName(col) }), glyph: 'filter', width: 420,
      body: `<div class="filter-dialog"><div class="insp-buttons"><button type="button" class="insp-button" data-fl="asc">${icon('shSortAsc')}<span>${escapeHtml(t('sheet.sortAsc'))}</span></button><button type="button" class="insp-button" data-fl="desc">${icon('shSortDesc')}<span>${escapeHtml(t('sheet.sortDesc'))}</span></button></div>
        <div class="filter-cond">${formRows([formRow('filter', t('sheet.condition'), `<select data-fl="op">${opt('', t('sheet.none'), current?.op ?? '')}${['>', '<', '>=', '<=', '=', '<>', 'contains', 'beginsWith', 'endsWith'].map((o) => opt(o, t(`sheet.cond.${o}`, null, o), current?.op ?? '')).join('')}</select><input type="text" data-fl="value" value="${escapeHtml(current?.value ?? '')}"/>`)], 90)}</div>
        <input type="text" data-fl="search" placeholder="${escapeHtml(t('sheet.searchValues'))}"/>
        <label class="check-row"><input type="checkbox" data-fl="all" ${shown.size === values.size ? 'checked' : ''}/><b>${escapeHtml(t('sheet.selectAllValues'))}</b></label>
        <div class="filter-values">${sorted.map((val) => `<label class="check-row"><input type="checkbox" data-fl-value="${escapeHtml(val)}" ${shown.has(val) ? 'checked' : ''}/><span>${escapeHtml(val || t('sheet.blanks'))}</span><i>${values.get(val)}</i></label>`).join('')}</div></div>`,
      onMount: (box) => {
        box.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-fl="asc"], [data-fl="desc"]');
          if (b) { e.apply('sort', [{ op: 'sort', sheet: S(), range: { ...f.range, r2: lastRow }, keys: [{ col, asc: b.dataset.fl === 'asc' }], header: true }]); box.closest('.dialog')?.querySelector('[data-dialog-button="cancel"]')?.click(); }
        });
        box.querySelector('[data-fl="all"]').addEventListener('change', (ev) => box.querySelectorAll('[data-fl-value]').forEach((el) => { if (!el.closest('label').hidden) el.checked = ev.target.checked; }));
        box.querySelector('[data-fl="search"]').addEventListener('input', (ev) => { const q = ev.target.value.toLowerCase(); box.querySelectorAll('[data-fl-value]').forEach((el) => { el.closest('label').hidden = q && !el.dataset.flValue.toLowerCase().includes(q); }); });
      },
      read: (box) => {
        const op = box.querySelector('[data-fl="op"]').value;
        if (op) return { criteria: { op, value: box.querySelector('[data-fl="value"]').value } };
        const checked = [...box.querySelectorAll('[data-fl-value]')].filter((el) => el.checked).map((el) => el.dataset.flValue);
        return { criteria: checked.length === values.size ? null : { values: checked } };
      },
    });
    if (!v || (v.criteria === null && !current)) return;
    if (tb) e.apply('filter', [{ op: 'tableFilter', sheet: S(), table: tb.name, col, criteria: v.criteria }]);
    else e.apply('filter', [{ op: 'filterColumn', sheet: S(), col, criteria: v.criteria }]);
    void anchor;
  }

  // ───────────────────────── tool bars

  const toolbar = [
    ['new', 'open', 'save', 'print'],
    ['undo', 'redo'],
    ['cut', 'copy', 'paste', 'sh.formatPainter'],
    ['sh.insertFunction', 'sh.autoSum', 'sh.sortAsc', 'sh.sortDesc', 'sh.filter'],
    ['sh.chart', 'sh.picture', 'sh.shape', 'sh.comment', 'sh.link'],
    ['sh.insertRowAbove', 'sh.insertColLeft', 'sh.freeze', 'find', 'dictation'],
    ['zoom'],
  ];

  function renderFormatbar(host, h) {
    const fonts = fontNames(app);
    host.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">
      <div class="tool-group format-fields">
        <select id="sh-font" class="fb-font" data-icon="font" title="${escapeHtml(t('tip.font'))}" aria-label="${escapeHtml(t('tip.font'))}">${[...new Set(['Malgun Gothic', ...fonts])].map((f) => `<option value="${escapeHtml(f)}" data-font="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')}</select>
        <span class="stepper fb-size" title="${escapeHtml(t('tip.fontSize'))}">
          <button class="tool-button stepper-button-tool" data-command="sh.fontShrink" title="${escapeHtml(h.tip('sh.fontShrink'))}" aria-label="${escapeHtml(t('cmd.fontShrink'))}">${icon('minus')}</button>
          <input class="stepper-value" id="sh-size" type="text" inputmode="decimal" value="11" aria-label="${escapeHtml(t('tip.fontSize'))}" />
          <span class="stepper-unit" aria-hidden="true">pt</span>
          <button class="tool-button stepper-button-tool" data-command="sh.fontGrow" title="${escapeHtml(h.tip('sh.fontGrow'))}" aria-label="${escapeHtml(t('cmd.fontGrow'))}">${icon('plus')}</button>
        </span>
      </div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['sh.bold', 'sh.italic', 'sh.underline', 'sh.strike'])}
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group">${h.split('sh.textColor')}${h.split('sh.fillColor')}${h.split('sh.borders', true)}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['sh.alignLeft', 'sh.alignCenter', 'sh.alignRight', 'sh.alignTop', 'sh.alignMiddle', 'sh.alignBottom', 'sh.wrap'])}
      <div class="tool-group">${h.split('sh.mergeMenu', true, 'sh.mergeCenter')}</div>
      <span class="tool-sep" aria-hidden="true"></span>
      <div class="tool-group format-fields"><select id="sh-numfmt" class="fb-style" data-icon="shNumber" title="${escapeHtml(t('sheet.numberFormat'))}" aria-label="${escapeHtml(t('sheet.numberFormat'))}">${[...NUM_FORMATS().map(([id, , glyph]) => `<option value="${id}" data-icon="${glyph}">${escapeHtml(t(`sheet.num.${id}`))}</option>`), `<option value="custom" data-icon="shFormatCells">${escapeHtml(t('sheet.num.custom'))}</option>`].join('')}</select></div>
      ${h.group(['sh.currency', 'sh.percent', 'sh.comma', 'sh.decInc', 'sh.decDec'])}
      <span class="tool-sep" aria-hidden="true"></span>
      ${h.group(['sh.conditional', 'sh.formatCells'])}
    </div></div>`;
  }

  function formatbarState(host) {
    const e = ed();
    for (const el of host.querySelectorAll('select, input')) el.disabled = !e;
    if (!e) return;
    const st = { ...e.activeStyle(), ...(shp.formatbarState() ?? {}) };
    app.setSelect(host.querySelector('#sh-font'), st.font ?? 'Malgun Gothic');
    const size = host.querySelector('#sh-size');
    if (size && document.activeElement !== size) size.value = String(st.size ?? 11);
    app.setSelect(host.querySelector('#sh-numfmt'), numFormatId(st.numFmt));
  }

  function formatbarChange(el) {
    const e = ed();
    if (!e) return false;
    if (shp.formatbarChange(el.id, el.value)) return true;
    if (el.id === 'sh-font') { e.styleSelection('font', { font: el.value }); e.focus(); return true; }
    if (el.id === 'sh-size') { const n = parseFloat(el.value); if (n > 0) e.styleSelection('fontSize', { size: Math.min(409, n) }); e.focus(); return true; }
    if (el.id === 'sh-numfmt') {
      if (el.value === 'custom') { formatCellsDialog('number'); return true; }
      const code = NUM_FORMATS().find(([id]) => id === el.value)?.[1];
      e.styleSelection('numFmt', { numFmt: code === 'General' ? null : code });
      e.focus();
      return true;
    }
    return false;
  }

  // ───────────────────────── panels

  const LEFT_TABS = () => [['functions', 'shFunction', t('sheet.panel.functions')], ['names', 'tag', t('sheet.panel.names')], ['sheets', 'pagesPanel', t('sheet.panel.sheets')]];
  const RIGHT_TABS = () => [['format', 'shFormatCells', t('sheet.panel.format')], ['object', 'chartIcon', t('sheet.panel.object')], ['analysis', 'shData', t('sheet.panel.analysis')], ['table', 'shTblDesign', t('sheet.tbl.design')], ['sheet', 'docProps', t('sheet.panel.sheet')], ['review', 'shMiscReview', t('sheet.misc.review')]];

  /** The analysis tab: the pivot table and sparkline at the active cell, outline, what-if and protection. */
  function analysisBody(e) {
    const s = e.sheet;
    const out = [];
    const p = pivotAt();
    if (p) {
      const cached = panelState.pvFields;
      if (!cached || cached.source !== p.source) {
        panelState.pvFields = { source: p.source, fields: [] };
        fieldsOf(p.source).then((info) => { panelState.pvFields = { source: p.source, fields: info.fields }; app.renderPanels('right'); }).catch(() => {});
      }
      const roleOf = (f) => (p.rows.includes(f) ? 'rows' : p.cols.includes(f) ? 'cols' : p.values.some((v) => v.field === f) ? 'values' : p.filters.some((x) => x.field === f) && !p.slicerFields?.includes(f) ? 'filter' : '');
      out.push(section('shPivot', `${t('sheet.pivotMenu')} · ${p.name || p.id}`, [
        row('table', t('sheet.pv.source'), `<code>${escapeHtml(p.source)}</code>`),
        ...(panelState.pvFields.fields ?? []).map((f, i) => row('tag', f, select(`pvRole:${i}`, roleOf(f), ['', 'rows', 'cols', 'values', 'filter'].map((id) => [id, t(`sheet.pv.role.${id || 'none'}`)])))),
        ...p.values.map((v, i) => row('shSum', v.field, select(`pvFunc:${i}`, v.func ?? 'sum', PIVOT_FUNCS.map((id) => [id, t(`sheet.fn.${id}`)])))),
        row('shSubtotal', t('sheet.pv.subtotals'), toggle('pvSubtotals', p.subtotals !== false)),
        row('shSum', t('sheet.pv.grandTotals'), toggle('pvTotals', p.colTotals !== false)),
        buttons([['sh.pivotEdit', 'shPivotEdit', t('sheet.pivotEdit')], ['sh.pivotRefresh', 'shPivotRefresh', t('sheet.pivotRefresh')], ['sh.pivotDelete', 'shPivotDelete', t('sheet.pivotDelete')]]),
      ].join('')));
    } else out.push(section('shPivot', t('sheet.pivotMenu'), buttons([['sh.pivot', 'shPivot', t('sheet.pivot')], ['sh.pivotRefreshAll', 'shPivotRefreshAll', t('sheet.pivotRefreshAll')]])));
    const spark = sparksIn({ r1: e.sel.active.r, c1: e.sel.active.c, r2: e.sel.active.r, c2: e.sel.active.c })[0];
    if (spark) {
      const g = spark.group;
      out.push(section('shSparkLine', t('sheet.sparklines'), [
        row('shSparkLine', t('sheet.spark.type'), seg('spType', g.type ?? 'line', [['line', 'shSparkLine', t('sheet.sparkLine')], ['column', 'shSparkColumn', t('sheet.sparkColumn')], ['winLoss', 'shSparkWinLoss', t('sheet.sparkWinLoss')]])),
        row('table', t('sheet.spark.data'), text('spData', spark.item.data)),
        row('lineColor', t('sheet.spark.color'), color('spColor', g.color, '#376092', false)),
        row('fillColor', t('sheet.spark.negativeColor'), color('spNegColor', g.negativeColor, '#d00000', false)),
        ...['markers', 'high', 'low', 'first', 'last', 'negative'].map((k) => row('check', t(`sheet.spark.${k}`), toggle(`sp:${k}`, g[k]))),
        buttons([['sh.sparkClear', 'shSparkClear', t('sheet.sparkClear')]]),
      ].join('')));
    } else out.push(section('shSparkLine', t('sheet.sparklines'), buttons([['sh.sparkLine', 'shSparkLine', t('sheet.sparkLine')], ['sh.sparkColumn', 'shSparkColumn', t('sheet.sparkColumn')], ['sh.sparkWinLoss', 'shSparkWinLoss', t('sheet.sparkWinLoss')]])));
    out.push(section('shGroup', t('sheet.outline'), [
      buttons([['sh.group', 'shGroup', t('sheet.group')], ['sh.ungroup', 'shUngroup', t('sheet.ungroup')], ['sh.hideDetail', 'shHideDetail', t('sheet.hideDetail')], ['sh.showDetail', 'shShowDetail', t('sheet.showDetail')], ['sh.subtotal', 'shSubtotal', t('sheet.subtotal')], ['sh.clearOutline', 'shClearOutline', t('sheet.clearOutline')]]),
      row('rowBelow', t('sheet.ol.summaryBelow'), toggle('olBelow', s.summaryBelow !== false)),
      row('colRight', t('sheet.ol.summaryRight'), toggle('olRight', s.summaryRight !== false)),
    ].join('')));
    const scenarios = s.scenarios ?? [];
    out.push(ana.panelSections(e));
    out.push(section('shGoalSeek', t('sheet.whatIf'), [
      buttons([['sh.goalSeek', 'shGoalSeek', t('sheet.goalSeek')], ['sh.scenarios', 'shScenario', t('sheet.scenarios')], ['sh.dataTable', 'shDataTable', t('sheet.dataTable')]]),
      scenarios.map((x, i) => `<div class="insp-list-row">${icon('shScenario')}<span>${escapeHtml(x.name)}</span><button type="button" class="icon-button" data-act="scShow:${i}" title="${escapeHtml(t('sheet.sc.show'))}" aria-label="${escapeHtml(t('sheet.sc.show'))}">${icon('eye')}</button></div>`).join(''),
    ].join('')));
    out.push(section('shProtectSheet', t('sheet.protection'), [
      row('shProtectSheet', t('sheet.pr.sheetState'), `<code>${escapeHtml(t(s.protection ? 'sheet.pr.on' : 'sheet.pr.off'))}</code>`),
      row('shProtectBook', t('sheet.pr.bookState'), `<code>${escapeHtml(t(e.book.protection ? 'sheet.pr.on' : 'sheet.pr.off'))}</code>`),
      buttons([['sh.protectSheet', 'shProtectSheet', t(s.protection ? 'sheet.unprotectSheet' : 'sheet.protectSheet')], ['sh.protectBook', 'shProtectBook', t(e.book.protection ? 'sheet.unprotectBook' : 'sheet.protectBook')], ['sh.lockCells', 'shLockCell', t('sheet.lockCells')]]),
    ].join('')));
    return out.join('');
  }

  function renderLeft(host, open) {
    const e = ed();
    const tab = panelState.left;
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'functions') {
      const q = (panelState.fnQuery ?? '').toUpperCase();
      const cat = panelState.fnCat ?? '';
      const list = e.functions.filter((f) => (!cat || f.category === cat) && (!q || f.name.includes(q)));
      body = `<div class="panel-search"><input type="text" data-f="fnQuery" value="${escapeHtml(panelState.fnQuery ?? '')}" placeholder="${escapeHtml(t('sheet.searchFunction'))}"/></div>
        <div class="panel-search">${select('fnCat', cat, [['', t('sheet.allCategories')], ...FUNCTION_CATEGORIES.map((c) => [c, t(`sheet.cat.${c}`)])], 'shFunction')}</div>
        <div class="fn-panel-list">${list.slice(0, 300).map((f) => `<button type="button" class="nav-item fn-panel-item" data-act="fn:${escapeHtml(f.name)}" title="${escapeHtml(`${f.syntax ?? f.name}\n${f.description ?? ''}`)}">${icon('shFunction')}<b>${escapeHtml(f.name)}</b><span>${escapeHtml(f.description ?? '')}</span></button>`).join('') || empty('info', t('sheet.noFunctions'))}</div>`;
    } else if (tab === 'names') {
      const names = e.book.names ?? [];
      body = `${buttons([['sh.defineName', 'shDefineName', t('sheet.defineName')], ['sh.names', 'tag', t('sheet.names')]])}${names.length ? names.map((n) => `<button type="button" class="nav-item" data-act="goto:${escapeHtml(n.ref)}">${icon('tag')}<b>${escapeHtml(n.name)}</b><span>${escapeHtml(n.ref)}</span></button>`).join('') : empty('info', t('sheet.noNames'))}`;
    } else {
      body = `${buttons([['sh.insertSheet', 'pageAdd', t('sheet.addSheet')], ['sh.duplicateSheet', 'pageDuplicate', t('sheet.duplicateSheet')]])}${e.book.sheets.map((s, i) => `<button type="button" class="nav-item ${i === e.sheetIndex ? 'active' : ''}" data-act="sheet:${i}">${icon(s.hidden ? 'shHideSheet' : 'csvFile')}<b>${escapeHtml(s.name)}</b><span>${escapeHtml(t('sheet.sheetSize', { rows: s.rows ?? 0, cols: s.cols ?? 0 }))}</span></button>`).join('')}`;
    }
    host.innerHTML = sidePanel({ side: 'left', open, tabs: LEFT_TABS(), tab, body, glyph: 'navigator' });
  }

  function renderRight(host, open) {
    const e = ed();
    let tab = panelState.right;
    if (e?.selectedObject && panelState.autoObject !== e.selectedObject.id) { panelState.autoObject = e.selectedObject.id; tab = panelState.right = 'object'; }
    let body = '';
    if (!e) body = empty('info', t('bottom.noDocument'));
    else if (tab === 'format') {
      const st = e.activeStyle();
      const fonts = fontNames(app);
      const range = e.sel.ranges[e.sel.ranges.length - 1];
      body = [
        section('table', t('sheet.selection'), `<div class="insp-note"><code>${escapeHtml(rangeName(range))}</code></div>`),
        section('shNumber', t('sheet.fmt.number'), [
          row('shNumber', t('sheet.fmt.category'), select('numFmt', numFormatId(st.numFmt), [...NUM_FORMATS().map(([id, , glyph]) => [id, t(`sheet.num.${id}`), glyph]), ['custom', t('sheet.num.custom'), 'shFormatCells']], 'shNumber')),
          row('edit', t('sheet.fmt.code'), text('numCode', st.numFmt ?? 'General')),
          buttons([['sh.decInc', 'shDecInc', t('sheet.decInc')], ['sh.decDec', 'shDecDec', t('sheet.decDec')]], { compact: true }),
        ].join('')),
        section('font', t('sheet.fmt.font'), [
          row('font', t('sheet.fmt.fontName'), select('font', st.font ?? 'Malgun Gothic', [...new Set([st.font ?? 'Malgun Gothic', ...fonts])].map((f) => [f, f]), 'font')),
          row('fontUp', t('sheet.fmt.size'), num('size', st.size ?? 11, 1, 409, 1, 'pt')),
          buttons([['sh.bold', 'bold', t('cmd.bold')], ['sh.italic', 'italic', t('cmd.italic')], ['sh.underline', 'underline', t('cmd.underline')], ['sh.strike', 'strike', t('cmd.strike')]], { compact: true }),
          row('textColor', t('sheet.fmt.color'), color('color', st.color, '#000000')),
          row('fillColor', t('sheet.fillColor'), color('fill', st.fill, '#ffff00')),
        ].join('')),
        section('alignCenter', t('sheet.fmt.alignment'), [
          row('alignLeft', t('sheet.fmt.hAlign'), seg('hAlign', st.hAlign ?? 'general', [['general', 'shNumGeneral', t('sheet.h.general')], ['left', 'alignLeft', t('sheet.h.left')], ['center', 'alignCenter', t('sheet.h.center')], ['right', 'alignRight', t('sheet.h.right')]])),
          row('valignMiddle', t('sheet.fmt.vAlign'), seg('vAlign', st.vAlign ?? 'bottom', [['top', 'valignTop', t('sheet.v.top')], ['middle', 'valignMiddle', t('sheet.v.middle')], ['bottom', 'valignBottom', t('sheet.v.bottom')]])),
          row('shWrap', t('sheet.wrap'), toggle('wrap', st.wrap)),
          row('indentMore', t('sheet.fmt.indent'), num('indent', st.indent ?? 0, 0, 15, 1)),
          row('rotateRight', t('sheet.fmt.rotate'), num('rotate', st.rotate ?? 0, -90, 90, 5, '°')),
          buttons([['sh.mergeCenter', 'mergeCells', t('sheet.mergeCenter')], ['sh.unmerge', 'splitCell', t('sheet.unmerge')]]),
        ].join('')),
        section('tableBorders', t('sheet.borders'), `<div class="insp-buttons compact">${BORDER_PRESETS.map(([id, glyph]) => `<button type="button" class="icon-button insp-cmd" data-act="border:${id}" title="${escapeHtml(t(`sheet.border.${id}`))}" aria-label="${escapeHtml(t(`sheet.border.${id}`))}">${icon(glyph)}</button>`).join('')}</div>`),
        section('shConditional', t('sheet.conditional'), (e.sheet.conditional ?? []).length ? (e.sheet.conditional ?? []).map((r, i) => `<div class="insp-list-row">${icon('shConditional')}<span>${escapeHtml(rangeName(r.range))} · ${escapeHtml(t(`sheet.cf.kind.${r.type}`, null, r.type))}</span><button type="button" class="icon-button" data-act="cfDel:${i}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('') : `<div class="insp-note muted">${escapeHtml(t('sheet.cf.none'))}</div>`),
      ].join('');
    } else if (tab === 'object') {
      const obj = e.selectedObject;
      const chart = obj?.kind === 'chart' ? e.sheet.charts.find((c) => c.id === obj.id) : null;
      const shape = shp.objectPanel(e);
      if (shape) body = shape;
      else if (tbl.objectPanel(e, obj)) body = tbl.objectPanel(e, obj);
      else if (misc.objectPanel(e, obj)) body = misc.objectPanel(e, obj);
      else if (chart) {
        body = [
          section('chartIcon', t('sheet.chart'), [
            chx.panelRows(chart).kindRow,
            row('textTool', t('sheet.chartTitle'), text('chartTitle', chart.title ?? '')),
            row('table', t('sheet.chartData'), text('chartData', chart.data ?? '')),
            row('list', t('sheet.chartLegend'), select('chartLegend', chart.legend ?? 'right', ['right', 'bottom', 'top', 'left', 'none'].map((id) => [id, t(`chart.legend.${id}`)]))),
            row('rotateRight', t('sheet.seriesInRows'), toggle('chartRows', chart.seriesInRows)),
            row('position', 'X', num('objX', chart.x, 0, 100000, 1, 'px')), row('position', 'Y', num('objY', chart.y, 0, 100000, 1, 'px')),
            row('resetSize', t('insp.width'), num('objW', chart.w, 40, 5000, 1, 'px')), row('resetSize', t('insp.height'), num('objH', chart.h, 40, 5000, 1, 'px')),
            actions([['deleteObject', 'trash', t('action.delete')]]),
          ].join('')),
          chx.panelRows(chart).section,
        ].join('');
      } else body = shp.emptyPanel();
    } else if (tab === 'review') {
      body = misc.panel(e);
    } else if (tab === 'analysis') {
      body = analysisBody(e);
    } else if (tab === 'table') {
      body = tbl.panel(e);
    } else {
      const s = e.sheet;
      body = [
        section('docProps', t('sheet.panel.sheet'), [
          row('pageRename', t('sheet.sheetName'), text('sheetName', s.name)),
          row('shTabColor', t('sheet.tabColor'), color('tabColor', s.color, '#4472c4')),
          row('grid', t('sheet.gridlines'), toggle('gridlines', s.gridlines !== false)),
          row('shFreezeRow', t('sheet.freezeRows'), num('freezeRows', s.freeze?.rows ?? 0, 0, 1000, 1)),
          row('shFreezeCol', t('sheet.freezeCols'), num('freezeCols', s.freeze?.cols ?? 0, 0, 200, 1)),
          row('shRowHeight', t('sheet.defaultRowHeight'), `<code>${s.defaultRowHeight ?? 22}px</code>`),
          row('csvFile', t('sheet.usedRange'), `<code>${s.rows && s.cols ? rangeName({ r1: 0, c1: 0, r2: s.rows - 1, c2: s.cols - 1 }) : '—'}</code>`),
        ].join('')),
        section('docProps', t('sheet.book'), [
          row('textTool', t('doc.title'), text('bookTitle', e.book.props?.title ?? '')),
          row('user', t('doc.author'), text('bookAuthor', e.book.props?.author ?? '')),
          row('pagesPanel', t('sheet.sheetCount'), `<code>${e.book.sheets.length}</code>`),
        ].join('')),
      ].join('');
    }
    host.innerHTML = sidePanel({ side: 'right', open, tabs: RIGHT_TABS(), tab, body, glyph: 'inspector' });
  }

  function renderBottom(host, open) {
    const e = ed();
    const errors = [];
    if (e) e.cells.forEach((map, sheet) => map.forEach((cell) => { if (cell.k === 'e') errors.push({ sheet, ...cell }); }));
    const tab = panelState.bottom;
    let body;
    if (!e) body = bottomEmpty(t('bottom.noDocument'));
    else if (tab === 'problems') body = errors.length ? `<ol class="bottom-list">${errors.slice(0, 500).map((c) => `<li><button class="bottom-item" data-act="cell:${c.sheet}:${c.r}:${c.c}">${icon('error')}<span class="bottom-num">${escapeHtml(e.book.sheets[c.sheet]?.name ?? '')}!${cellName(c.r, c.c)}</span><span class="bottom-text"><b>${escapeHtml(c.d ?? '')}</b> ${escapeHtml(c.i ?? '')}</span></button></li>`).join('')}</ol>` : bottomEmpty(t('sheet.noErrors'));
    else body = (panelState.found ?? []).length ? `<ol class="bottom-list">${panelState.found.slice(0, 1000).map((c) => (c.shape ? `<li><button class="bottom-item" data-act="shapeFound:${c.sheet}:${escapeHtml(c.shape)}">${icon('slShapes')}<span class="bottom-num">${escapeHtml(e.book.sheets[c.sheet]?.name ?? '')}</span><span class="bottom-text">${escapeHtml(c.text)}</span></button></li>` : `<li><button class="bottom-item" data-act="cell:${c.sheet}:${c.r}:${c.c}">${icon('search')}<span class="bottom-num">${escapeHtml(e.book.sheets[c.sheet]?.name ?? '')}!${cellName(c.r, c.c)}</span><span class="bottom-text">${escapeHtml(e.cell(c.r, c.c, c.sheet)?.d ?? '')}</span></button></li>`)).join('')}</ol>` : bottomEmpty(t('sheet.noFound'));
    host.innerHTML = bottomPanel({ open, tabs: [['problems', 'problems', t('sheet.panel.errors'), errors.length], ['found', 'search', t('sheet.panel.found'), (panelState.found ?? []).length]], tab, body });
  }

  function onAct(act) {
    const e = ed();
    if (!e) return;
    const [kind, ...rest] = act.split(':');
    const arg = rest.join(':');
    if (kind === 'shapeFound') { const [sheet, id] = arg.split(/:(.*)/s); shp.showFound(Number(sheet), id); return; }
    if (shp.onAct(act)) return;
    if (tbl.onAct(kind, arg)) return;
    if (chx.onAct(kind, arg)) return;
    if (misc.onAct(kind, arg)) return;
    if (kind === 'fn') { if (e.mode === 'ready') e.beginEdit('edit', `=${arg}(`); else { e.input.setRangeText(`${arg}(`, e.input.selectionStart, e.input.selectionEnd, 'end'); e.bar.value = e.input.value; e.input.focus(); } return; }
    if (kind === 'goto') { e.goTo(arg); return; }
    if (kind === 'sheet') { e.showSheet(Number(arg)); return; }
    if (kind === 'border') { border(arg); return; }
    if (kind === 'cfDel') { e.apply('conditional', [{ op: 'conditional', sheet: S(), index: Number(arg), rule: null }]); return; }
    if (kind === 'deleteObject') { e.deleteObject(); return; }
    if (kind === 'scShow') { e.apply('showScenario', [{ op: 'showScenario', sheet: S(), index: Number(arg) }]); return; }
    if (kind === 'cell') { const [sheet, r, c] = arg.split(':').map(Number); if (sheet !== e.sheetIndex) e.showSheet(sheet); e.select(r, c); e.focus(); return; }
    if (kind === 'clear') {
      const key = arg;
      if (key === 'color' || key === 'fill') e.styleSelection(key, { [key]: null });
      if (key === 'tabColor') e.apply('sheetColor', [{ op: 'sheetColor', sheet: S(), color: null }]);
    }
  }

  function onField(key, value, el) {
    const e = ed();
    if (!e) return;
    const n = Number(value);
    if (shp.onField(key, value, el)) return;
    if (tbl.onField(key, value, el)) return;
    if (chx.onField(key, value, el)) return;
    if (misc.onField(key, value, el)) return;
    switch (key) {
      case 'fnQuery': panelState.fnQuery = value; app.renderPanels('left'); el.ownerDocument.querySelector('[data-f="fnQuery"]')?.focus(); return;
      case 'fnCat': panelState.fnCat = value; app.renderPanels('left'); return;
      case 'numFmt': { if (value === 'custom') { formatCellsDialog('number'); return; } const code = NUM_FORMATS().find(([id]) => id === value)?.[1]; e.styleSelection('numFmt', { numFmt: code === 'General' ? null : code }); return; }
      case 'numCode': e.styleSelection('numFmt', { numFmt: value && value !== 'General' ? value : null }); return;
      case 'font': e.styleSelection('font', { font: value }); return;
      case 'size': if (n > 0) e.styleSelection('fontSize', { size: n }); return;
      case 'color': case 'fill': e.styleSelection(key, { [key]: value }); return;
      case 'wrap': e.styleSelection('wrap', { wrap: el.checked || null }); return;
      case 'indent': e.styleSelection('indent', { indent: n || null }); return;
      case 'rotate': e.styleSelection('rotate', { rotate: n || null }); return;
      case 'hAlign': e.styleSelection('align', { hAlign: value === 'general' ? null : value }); return;
      case 'vAlign': e.styleSelection('valign', { vAlign: value === 'bottom' ? null : value }); return;
      case 'sheetName': if (value.trim()) e.apply('renameSheet', [{ op: 'renameSheet', sheet: S(), name: value.trim() }]); return;
      case 'tabColor': e.apply('sheetColor', [{ op: 'sheetColor', sheet: S(), color: value }]); return;
      case 'gridlines': e.apply('gridlines', [{ op: 'gridlines', sheet: S(), show: el.checked }]); return;
      case 'freezeRows': case 'freezeCols': e.apply('freeze', [{ op: 'freeze', sheet: S(), rows: key === 'freezeRows' ? n : e.sheet.freeze?.rows ?? 0, cols: key === 'freezeCols' ? n : e.sheet.freeze?.cols ?? 0 }]); return;
      case 'bookTitle': e.apply('props', [{ op: 'props', title: value }]); return;
      case 'bookAuthor': e.apply('props', [{ op: 'props', author: value }]); return;
      case 'olBelow': e.apply('outlineSettings', [{ op: 'outlineSettings', sheet: S(), summaryBelow: el.checked }]); return;
      case 'olRight': e.apply('outlineSettings', [{ op: 'outlineSettings', sheet: S(), summaryRight: el.checked }]); return;
      case 'spType': sparkSetting({ type: value }); return;
      case 'spColor': sparkSetting({ color: value }); return;
      case 'spNegColor': sparkSetting({ negativeColor: value }); return;
      case 'spData': {
        const hit = sparksIn({ r1: e.sel.active.r, c1: e.sel.active.c, r2: e.sel.active.r, c2: e.sel.active.c })[0];
        if (hit) e.apply('sparkline', [{ op: 'sparkline', sheet: S(), index: hit.gi, group: { ...hit.group, items: hit.group.items.map((it, ii) => (ii === hit.ii ? { ...it, data: value.trim() } : it)) } }]);
        return;
      }
      case 'pvSubtotals': case 'pvTotals': {
        const p = pivotAt();
        if (p) e.apply('pivotEdit', [{ op: 'pivot', sheet: S(), id: p.id, pivot: key === 'pvSubtotals' ? { ...p, subtotals: el.checked } : { ...p, rowTotals: el.checked, colTotals: el.checked } }]);
        return;
      }
      default: break;
    }
    if (key.startsWith('sp:')) { sparkSetting({ [key.slice(3)]: el.checked }); return; }
    if (key.startsWith('pvRole:') || key.startsWith('pvFunc:')) {
      const p = pivotAt();
      if (!p) return;
      const i = Number(key.split(':')[1]);
      const next = { ...p, rows: [...p.rows], cols: [...p.cols], values: p.values.map((v) => ({ ...v })), filters: p.filters.map((f) => ({ ...f })) };
      if (key.startsWith('pvFunc:')) { if (next.values[i]) next.values[i].func = value; } else {
        const f = panelState.pvFields?.fields?.[i];
        if (!f) return;
        next.rows = next.rows.filter((x) => x !== f); next.cols = next.cols.filter((x) => x !== f);
        next.values = next.values.filter((x) => x.field !== f); next.filters = next.filters.filter((x) => x.field !== f);
        if (value === 'rows' || value === 'cols') next[value].push(f);
        if (value === 'values') next.values.push({ field: f, func: 'sum', name: '' });
        if (next.slicerFields) next.slicerFields = next.slicerFields.filter((x) => x !== f);
        if (value === 'filter') next.filters.push({ field: f, items: null });
      }
      e.apply('pivotEdit', [{ op: 'pivot', sheet: S(), id: p.id, pivot: next }]);
      return;
    }
    const obj = e.selectedObject;
    if (!obj) return;
    if (obj.kind !== 'chart') return;
    const list = e.sheet.charts;
    const current = list.find((x) => x.id === obj.id);
    if (!current) return;
    const patch = { chartType: { type: value }, chartTitle: { title: value }, chartData: { data: value }, chartLegend: { legend: value }, chartRows: { seriesInRows: el.checked }, objX: { x: n }, objY: { y: n }, objW: { w: n }, objH: { h: n } }[key];
    if (patch) e.apply(obj.kind, [{ op: obj.kind, sheet: S(), id: obj.id, [obj.kind]: stripComputed({ ...current, ...patch }) }]);
  }

  function onSeg(key, value) { onField(key, value, { checked: false }); }

  function status(e) {
    const items = [];
    const info = e.selectionInfo();
    items.push(`<span class="status-item" title="${escapeHtml(t('sheet.selection'))}">${icon('table')}<span>${escapeHtml(info.name)}</span></span>`);
    items.push(`<span class="status-item" title="${escapeHtml(t('sheet.panel.sheet'))}">${icon('csvFile')}<span>${escapeHtml(e.sheet.name)} (${e.sheetIndex + 1}/${e.book.sheets.length})</span></span>`);
    if (e.mode !== 'ready') items.push(`<span class="status-item modified">${icon('edit')}<span>${escapeHtml(t(e.mode === 'enter' ? 'sheet.modeEnter' : 'sheet.modeEdit'))}</span></span>`);
    items.push(shp.status());
    const stats = panelState.stats;
    if (stats && stats.count > 1) {
      if (stats.numbers) items.push(`<span class="status-item">${icon('shAverage')}<span>${escapeHtml(t('sheet.stat.average'))}: ${fmtNumber(stats.average)}</span></span>`, `<span class="status-item">${icon('shSum')}<span>${escapeHtml(t('sheet.stat.sum'))}: ${fmtNumber(stats.sum)}</span></span>`);
      items.push(`<span class="status-item">${icon('shCount')}<span>${escapeHtml(t('sheet.stat.count'))}: ${stats.count}</span></span>`);
    }
    return items.join('');
  }

  /** The selection's sum, average and count for the status bar (asked of the core). */
  async function updateStats(e) {
    const ranges = e.usedRanges();
    const size = ranges.reduce((s, r) => s + (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1), 0);
    if (size < 2) { panelState.stats = null; return; }
    panelState.stats = await app.core('sheet.stats', { id: e.id, sheet: e.sheetIndex, ranges }).catch(() => null);
  }

  async function find(query, opts) {
    const e = ed();
    if (!e || !query) { panelState.found = []; return []; }
    panelState.found = await app.core('sheet.find', { id: e.id, query, matchCase: opts.caseSensitive, wholeCell: opts.wholeWord, regex: opts.regex, formulas: false }).catch(() => []);
    panelState.found = [...panelState.found, ...shp.find(query, opts)];
    return panelState.found;
  }

  return {
    type: 'sheet',
    commands,
    menuIcons: { edit: 'edit', insert: 'iconInsert', format: 'font', data: 'shData', formulas: 'shFunction', review: 'shMiscReview', view: 'eye' },
    menus: (menuItems) => misc.extendMenus(menus(menuItems), menuItems),
    toolbar,
    renderFormatbar,
    formatbarState,
    formatbarChange,
    renderLeft, renderRight, renderBottom,
    leftTabs: LEFT_TABS, rightTabs: RIGHT_TABS,
    onAct, onField, onSeg,
    status,
    updateStats,
    find,
    formats: SHEET_FORMATS,
    defaultFormat: 'xlsx',
    replaceInShapes: shp.replaceAll,
    ensure: shp.ensure,
    hooks: { cellMenu, sheetTabMenu, sheetObjectMenu, filterMenu, afterTyping: ana.afterTyping, shapeHooks: () => shp.hooks() },
    create: (host, ctx, book) => new SheetEditor(host, ctx, book),
    afterSelection: (e) => {
      // The format painter: the copied formats go to the new selection.
      if (e.painter && !e.dragging) {
        const p = e.painter;
        e.painter = null;
        // A target larger than the copied block gets the block repeated over it (one cell: the block once).
        const target = e.range;
        const h = p.range.r2 - p.range.r1 + 1; const w = p.range.c2 - p.range.c1 + 1;
        const ops = [];
        for (let r = target.r1; r <= Math.max(target.r1, target.r2 - h + 1) && ops.length < 2000; r += h) {
          for (let c = target.c1; c <= Math.max(target.c1, target.c2 - w + 1) && ops.length < 2000; c += w) ops.push({ op: 'copy', sheet: p.sheet, from: p.range, toSheet: e.sheetIndex, to: { r, c }, what: 'formats' });
        }
        e.apply('formatPainter', ops);
      }
    },
  };
}

// ───────────────────────── helpers

export function chartIconOf(kind) {
  return { column: 'shChartColumn', columnStacked: 'shChartColumnStacked', bar: 'shChartBar', barStacked: 'shChartBarStacked', line: 'shChartLine', lineMarkers: 'shChartLineMarkers', area: 'shChartArea', areaStacked: 'shChartAreaStacked', pie: 'shChartPie', doughnut: 'shChartDoughnut', scatter: 'shChartScatter', radar: 'shChartRadar' }[kind] ?? chxIconOf(kind);
}

/** yyyy-mm-dd of the local day (toISOString would give the UTC day: yesterday or tomorrow near midnight). */
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const overlaps = (a, b) => a && b && a.r1 <= b.r2 && a.r2 >= b.r1 && a.c1 <= b.c2 && a.c2 >= b.c1;
const absolute = (ref) => ref.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');
const fmtNumber = (v) => (Number.isFinite(v) ? (Math.abs(v) >= 1e15 ? v.toExponential(4) : (+v.toFixed(6)).toLocaleString()) : '—');

/** The block of filled cells around (r, c) (as Ctrl+A in a block). */
export function currentRegion(e, r, c) {
  const filled = (rr, cc) => rr >= 0 && cc >= 0 && Boolean(e.cell(rr, cc)?.d);
  let r1 = r; let r2 = r; let c1 = c; let c2 = c;
  let grew = true;
  while (grew) {
    grew = false;
    const rowHas = (rr) => { for (let cc = c1 - 1; cc <= c2 + 1; cc += 1) if (filled(rr, cc)) return true; return false; };
    const colHas = (cc) => { for (let rr = r1 - 1; rr <= r2 + 1; rr += 1) if (filled(rr, cc)) return true; return false; };
    if (r1 > 0 && rowHas(r1 - 1)) { r1 -= 1; grew = true; }
    if (rowHas(r2 + 1)) { r2 += 1; grew = true; }
    if (c1 > 0 && colHas(c1 - 1)) { c1 -= 1; grew = true; }
    if (colHas(c2 + 1)) { c2 += 1; grew = true; }
    if (r2 - r1 > 200000 || c2 - c1 > 2000) break;
  }
  return { r1, c1, r2, c2 };
}

/** A header row: the first row is text and the row under it has a number in some column. */
export function looksLikeHeader(e, range) {
  if (range.r2 <= range.r1) return false;
  let text = 0; let numbers = 0;
  for (let c = range.c1; c <= range.c2; c += 1) {
    const top = e.cell(range.r1, c);
    if (top?.k === 's') text += 1;
    if (e.cell(range.r1 + 1, c)?.k === 'n') numbers += 1;
  }
  return text > 0 && (numbers > 0 || text === range.c2 - range.c1 + 1);
}

/** A picture file as an image over the cells (at the active cell). */
export async function insertPicture(e, file) {
  if (!e) return;
  const src = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
  const size = await new Promise((resolve) => { const img = new Image(); img.onload = () => resolve([img.naturalWidth, img.naturalHeight]); img.onerror = () => resolve([320, 240]); img.src = src; });
  const scale = Math.min(1, 480 / size[0], 360 / size[1]);
  const g = e.geo;
  const id = `i${Date.now().toString(36)}`;
  // Over the shapes that are there.
  const z = (e.sheet.shapes ?? []).length ? { z: Math.max(0, ...[...e.sheet.shapes, ...(e.sheet.images ?? [])].map((x) => x.z ?? 0)) + 1 } : {};
  await e.apply('picture', [{ op: 'image', sheet: e.sheetIndex, id, image: { id, x: Math.round(g.x(e.sel.active.c) / e.zoom), y: Math.round(g.y(e.sel.active.r) / e.zoom), w: Math.round(size[0] * scale), h: Math.round(size[1] * scale), src, ...z } }]);
  e.selectObject({ kind: 'image', id });
}
