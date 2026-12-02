// package tables: Task Pane sections for tables (Table Design · Table Layout · Showcase table) and
// the spreadsheet (XLSX) worksheet object. One label column + one control column (styles/pane.css).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { debounce } from '../core/util.js';
import { h, section, row, numField, select, seg, check, ibtn, colorButton } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as O from './tableOps.js';
import * as D from './tableDialogs.js';
import { styleThumbSvg } from './styles.js';
import { MARGIN_PRESETS, marginPresetOf } from './grid.js';
import { BEVELS } from './tableRender.js';
import { FUNCTIONS } from './formula.js';

const pxToPt = (px) => Math.round(px * 72 / 96 * 100) / 100;
const ptToPx = (pt) => pt * 96 / 72;
const ibrow = (...b) => h('div', { class: 'ibtn-row' }, ...b);

let hooked = false;
function hook() {
  if (hooked) return;
  hooked = true;
  const re = debounce(() => import('../editor/inspector.js').then((m) => m.refreshInspector()), 30);
  store.on('tableSel', () => { if (!document.querySelector('#inspector:active')) re(); });
}

export function tableSections(e) {
  hook();
  const el = O.curTable() || e;
  const st = el.style || {};
  const rect = O.curRect(el) || { r0: 0, c0: 0, r1: 0, c1: 0 };
  const cell = el.rows[rect.r0]?.cells[rect.c0] || {};
  const tb = cell.text || {};
  const multi = !O.curTable();
  if (multi) return [section(t('i.table'), 'table', row('', ibrow(ibtn('tblStyles', t('tbl.styles'), () => D.stylesDialog()))))];

  // ── Table Design: styles + options ──
  const gal = h('button', { type: 'button', class: 'tbl-style-btn', title: D.currentStyleLabel(el), 'data-testid': 'tbl-style-btn', html: `${styleThumbSvg(st.styleId, store.doc.theme, st)}${icon('caret')}` });   // the name is the tooltip (labels are never cut)
  gal.addEventListener('mousedown', (ev) => ev.preventDefault());
  gal.addEventListener('click', () => D.stylesPopover(gal));
  const opt = (key, label) => check(t(label), !!st[key], (v) => O.setOption(key, v));
  const design = section(t('tbl.design'), 'tblStyles',
    row(t('tbl.styles'), gal),
    row('', h('div', { class: 'insp-grid2 tbl-opts' }, opt('header', 'tbl.opt.header'), opt('firstCol', 'tbl.opt.firstCol'), opt('totalRow', 'tbl.opt.totalRow'), opt('lastCol', 'tbl.opt.lastCol'), opt('banded', 'tbl.opt.banded'), opt('bandedCols', 'tbl.opt.bandedCols'))),
    row('', ibrow(ibtn('tblClear', t('cmd.tblClear'), () => O.clearTable()))),
  );

  // ── Borders ──
  const pen = O.pen;
  const weights = O.PEN_WEIGHTS.map((w) => ({ value: String(w), label: `${w} pt` }));
  const bb = (k) => ibtn(`tblBorder_${k}`, '', () => O.applyBorders(k), { title: t(`cmd.tblBorder_${k}`) });
  const toolBtn = (k, ic, label) => ibtn(ic, t(label), () => O.setTableTool(k), { cls: O.tool.kind === k ? 'on' : '' });
  const borders = section(t('tbl.borders'), 'tblBorder_all',
    row(t('tbl.penStyle'), select(O.PEN_DASHES.map((d) => ({ value: d, label: t(`tbl.dash.${d}`) })), pen.dash, (v) => { pen.dash = v; })),
    row(t('tbl.penWeight'), select(weights, String(pxToPt(pen.width)), (v) => { pen.width = ptToPx(Number(v)); })),
    row(t('tbl.penColor'), colorButton(pen.color, (v) => { pen.color = v || '#000000'; }, { allowNone: false })),
    row(t('tbl.borders'), ibrow(bb('all'), bb('outside'), bb('inside'), bb('none'), bb('top'), bb('bottom'))),
    row('', ibrow(bb('left'), bb('right'), bb('insideH'), bb('insideV'), bb('diagDown'), bb('diagUp'))),
    row(t('tbl.drawBorders'), ibrow(toolBtn('draw', 'tblDrawTable', 'cmd.tblDrawTable'), toolBtn('erase', 'tblEraser', 'cmd.tblEraser'))),
  );

  // ── Shading and effects ──
  const fillNow = cell.fill?.type === 'solid' ? cell.fill.color : null;
  const shadowKey = Object.entries(O.TABLE_SHADOWS).find(([, v]) => v && el.shadow && v.kind === el.shadow.kind && v.dy === el.shadow.dy)?.[0] || 'none';
  const reflKey = Object.entries(O.TABLE_REFLECTIONS).find(([, v]) => v && el.reflection && v.size === el.reflection.size)?.[0] || 'none';
  const effects = section(t('tbl.effects'), 'tblShading',
    row(t('tbl.shading'), colorButton(fillNow, (v) => O.setShading(v)), ibtn('refresh', '', () => O.resetShading(), { title: t('tbl.shadingReset') })),
    row(t('tbl.bevel'), select([{ value: 'none', label: t('i.none') }, ...BEVELS.map((b) => ({ value: b, label: t(`tbl.bv.${b}`) }))], cell.bevel?.kind || 'none', (v) => O.setBevel(v))),
    row(t('tbl.tableShadow'), select(Object.keys(O.TABLE_SHADOWS).map((k) => ({ value: k, label: t(`tbl.sh.${k}`) })), shadowKey, (v) => O.setTableShadow(v))),
    row(t('tbl.tableReflection'), select(Object.keys(O.TABLE_REFLECTIONS).map((k) => ({ value: k, label: t(`tbl.rf.${k}`) })), reflKey, (v) => O.setTableReflection(v))),
  );

  // ── Rows & columns ──
  const rowH = el.rows[rect.r0]?.h || 0, colW = el.cols[rect.c0] || 0;
  const cmd = (ic, key, fn) => ibtn(ic, '', fn, { title: t(key) });
  const layout = section(t('tbl.layout'), 'tblInsBelow',
    row(t('tbl.rowHeight'), numField(pxToPt(rowH), { min: 4, max: 1000, step: 1, decimals: 2, unit: 'pt', onChange: (v) => O.setRowHeight(ptToPx(v)) })),
    row(t('tbl.colWidth'), numField(pxToPt(colW), { min: 4, max: 2000, step: 1, decimals: 2, unit: 'pt', onChange: (v) => O.setColWidth(ptToPx(v)) })),
    row(t('tbl.insert'), ibrow(cmd('tblInsAbove', 'cmd.tblInsertAbove', () => O.insertRows('above')), cmd('tblInsBelow', 'cmd.tblInsertBelow', () => O.insertRows('below')), cmd('tblInsLeft', 'cmd.tblInsertLeft', () => O.insertCols('left')), cmd('tblInsRight', 'cmd.tblInsertRight', () => O.insertCols('right')))),
    row(t('tbl.delete'), ibrow(cmd('tblDelRows', 'cmd.tblDeleteRows', () => O.deleteRows()), cmd('tblDelCols', 'cmd.tblDeleteCols', () => O.deleteCols()), cmd('tblDelTable', 'cmd.tblDeleteTable', () => O.deleteTable()))),
    row(t('tbl.select'), ibrow(cmd('tblSelRow', 'cmd.tblSelectRow', () => O.selectRow()), cmd('tblSelCol', 'cmd.tblSelectCol', () => O.selectCol()), cmd('tblSelTable', 'cmd.tblSelectTable', () => O.selectTable()))),
    row(t('tbl.distribute'), ibrow(cmd('tblDistRows', 'cmd.tblDistributeRows', () => O.distributeRows()), cmd('tblDistCols', 'cmd.tblDistributeCols', () => O.distributeCols()))),
    row(t('tbl.mergeSplit'), ibrow(cmd('tblMerge', 'cmd.tblMerge', () => O.merge()), cmd('tblSplit', 'cmd.tblSplit', () => D.splitDialog()))),
  );

  // ── Cell ──
  const mp = marginPresetOf(tb.inset);
  const cellSec = section(t('tbl.cell'), 'tblMargins',
    row(t('tbl.margins'), select([...Object.keys(MARGIN_PRESETS).map((k) => ({ value: k, label: t(`tbl.m.${k}`) })), { value: 'custom', label: t('tbl.m.custom') }], mp, (v) => { if (v === 'custom') D.marginsDialog(); else O.setMargins(MARGIN_PRESETS[v]); })),
    row(t('tbl.textDir'), select(['horz', 'vert', 'vert270', 'wordArtVert'].map((d) => ({ value: d, label: t(`tbl.dir.${d}`) })), tb.dir || 'horz', (v) => O.setTextDir(v))),
    row(t('i.vAlign'), seg([{ value: 'top', icon: 'vTop', title: t('tbl.va.top') }, { value: 'middle', icon: 'vMid', title: t('tbl.va.middle') }, { value: 'bottom', icon: 'vBot', title: t('tbl.va.bottom') }], tb.vAlign || 'middle', (v) => O.setVAlign(v))),
    row(t('cmd.textAlign'), seg([{ value: 'left', icon: 'tAlignL', title: t('cmd.alignTextL') }, { value: 'center', icon: 'tAlignC', title: t('cmd.alignTextC') }, { value: 'right', icon: 'tAlignR', title: t('cmd.alignTextR') }, { value: 'justify', icon: 'tAlignJ', title: t('cmd.alignTextJ') }], tb.paragraphs?.[0]?.align || 'left', (v) => O.setHAlign(v))),
  );

  // ── Showcase: header / footer counts, alternating rows, numbers, formulas, sort, rules ──
  const nf = cell.numFmt || { kind: 'auto' };
  const fmt = D.numFmtControls(nf, (f) => O.setNumFmt(f));
  let fn = 'SUM';
  const showcase = section(t('tbl.showcase'), 'tblFormula',
    row(t('tbl.opt.headerRows'), numField(st.header ? st.headerRows ?? 1 : 0, { min: 0, max: 5, onChange: (v) => O.setCount('headerRows', v) })),
    row(t('tbl.opt.headerCols'), numField(st.firstCol ? st.headerCols ?? 1 : 0, { min: 0, max: 5, onChange: (v) => O.setCount('headerCols', v) })),
    row(t('tbl.opt.footerRows'), numField(st.totalRow ? st.footerRows ?? 1 : 0, { min: 0, max: 5, onChange: (v) => O.setCount('footerRows', v) })),
    row(t('tbl.bandColor'), colorButton(st.bandColor || null, (v) => O.setBandColor(v))),
    row(t('tbl.numFmt'), fmt.kind),
    ['number', 'currency', 'percent'].includes(nf.kind) ? row(t('tbl.decimals'), fmt.decimals) : null,
    nf.kind === 'currency' ? row(t('tbl.currency'), fmt.symbol) : null,
    ['number', 'currency'].includes(nf.kind) ? row('', fmt.sep) : null,
    nf.kind === 'date' ? row(t('tbl.dateFmt'), fmt.date) : null,
    row(t('tbl.formula'), select(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'PRODUCT', 'MEDIAN'].filter((f) => FUNCTIONS.includes(f)).map((f) => ({ value: f, label: f })), fn, (v) => { fn = v; }), ibtn('tblFormula', '', () => O.quickFormula(fn), { title: t('cmd.tblFormula') })),
    row(t('tbl.sort'), ibrow(cmd('tblSortAsc', 'cmd.tblSortAsc', () => O.sortBy(true)), cmd('tblSortDesc', 'cmd.tblSortDesc', () => O.sortBy(false)), cmd('tblRules', 'cmd.tblConditional', () => D.rulesDialog()))),
  );
  return [design, borders, effects, layout, cellSec, showcase];
}

export function worksheetSections(e) {
  return [section(t('tbl.worksheet'), 'tblSheet',
    row(t('tbl.wsData'), ibrow(ibtn('tblSheet', t('cmd.tblEditSheet'), () => D.worksheetDialog(e)))),
    row('', check(t('tbl.wsGrid'), e.showGrid !== false, (v) => store.change(t('tbl.wsGrid'), () => { const x = store.selected().find((y) => y.id === e.id); if (x) x.showGrid = v; }))),
    row('', check(t('tbl.wsHeaders'), !!e.showHeaders, (v) => store.change(t('tbl.wsHeaders'), () => { const x = store.selected().find((y) => y.id === e.id); if (x) x.showHeaders = v; }))),
  )];
}
