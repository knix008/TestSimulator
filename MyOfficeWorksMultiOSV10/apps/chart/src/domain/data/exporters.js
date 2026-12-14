// Writing the data table out: CSV, TSV, JSON (records), Markdown, HTML and xlsx (.xlsx). Pure, no DOM.
import { cellText, columnLetter } from './table.js';
import { writeZip } from './zip.js';
import { sourceToModules, writeVbaProject } from './vba.js';
import { buildMashup, MASHUP_NS, mashupPart, sectionText, uuid } from './mashup.js';
import { tableFormulaForFile, tableXml } from './sheet-tables.js';
import { sheetCells, OBJECT_PROPS } from './sheet.js';
import { corePropsXml, externalLinkXml, linkFormulaForFile, themeOf, themeXml } from './office.js';
import { cubeReadsFileModel, fileModelParts, isCubeFormula, MODEL_CONTENT_TYPE, MODEL_PART, MODEL_REL } from './xlsx-model.js';
import { commentsPart, drawingPart, fitToPageXml, IMAGE_CONTENT_TYPES, outlineLevels, pageSetupXml, printNames, sheetPrXml, sparklineExt } from './xlsx-more.js';

/** Data export formats: id → [extension, label, mime]. */
export const DATA_FORMATS = {
  csv: ['csv', 'CSV', 'text/csv'],
  tsv: ['tsv', 'TSV', 'text/tab-separated-values'],
  json: ['json', 'JSON', 'application/json'],
  markdown: ['md', 'Markdown', 'text/markdown'],
  html: ['html', 'HTML', 'text/html'],
  xlsx: ['xlsx', 'Workbook', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  xlsm: ['xlsm', 'Macro-enabled workbook', 'application/vnd.ms-excel.sheet.macroEnabled.12'],
};

const quote = (text, delimiter) => (/["\r\n]/.test(text) || text.includes(delimiter) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** CSV (with a BOM so spreadsheet programs read Korean as UTF-8), or any delimiter. */
export function toDelimited(table, delimiter = ',', { bom = delimiter === ',' } = {}) {
  const lines = [table.columns.map((c) => quote(c.name, delimiter)), ...table.rows.map((r) => r.map((v) => quote(cellText(v), delimiter)))];
  return `${bom ? '﻿' : ''}${lines.map((l) => l.join(delimiter)).join('\r\n')}\r\n`;
}

export function toJson(table) {
  return `${JSON.stringify(table.rows.map((r) => Object.fromEntries(table.columns.map((c, i) => [c.name, r[i] ?? null]))), null, 2)}\n`;
}

const mdCell = (text) => String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
export function toMarkdown(table, title = '') {
  const numeric = table.columns.map((c) => c.type === 'number');
  const head = `| ${table.columns.map((c) => mdCell(c.name)).join(' | ')} |`;
  const rule = `| ${numeric.map((n) => (n ? '---:' : '---')).join(' | ')} |`;
  const body = table.rows.map((r) => `| ${table.columns.map((_, i) => mdCell(cellText(r[i]))).join(' | ')} |`);
  return `${title ? `# ${mdCell(title)}\n\n` : ''}${[head, rule, ...body].join('\n')}\n`;
}

const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** An HTML table (just the <table>, or a whole page with `page`). */
export function toHtmlTable(table, { title = '', page = false } = {}) {
  const head = `<thead><tr>${table.columns.map((c) => `<th${c.type === 'number' ? ' class="num"' : ''}>${esc(c.name)}</th>`).join('')}</tr></thead>`;
  const body = `<tbody>${table.rows.map((r) => `<tr>${table.columns.map((c, i) => `<td${c.type === 'number' ? ' class="num"' : ''}>${esc(cellText(r[i]))}</td>`).join('')}</tr>`).join('\n')}</tbody>`;
  const html = `<table>${title && !page ? `<caption>${esc(title)}</caption>` : ''}${head}${body}</table>`;
  if (!page) return html;
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(title || 'Data')}</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#222}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 10px}th{background:#f2f4f7;text-align:left}.num{text-align:right}</style>
</head><body>${title ? `<h1>${esc(title)}</h1>` : ''}${html}</body></html>
`;
}

const xmlEsc = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** Spreadsheet number format codes for the data window's formats (formula.js formatValue). */
function numberFormatCode(fmt) {
  if (!fmt?.type || fmt.type === 'general') return null;
  if (fmt.type === 'custom') return fmt.code && !/^general$/i.test(fmt.code) ? fmt.code : null;
  const decimals = fmt.decimals ?? (fmt.type === 'percent' ? 0 : 2);
  const tail = decimals > 0 ? `.${'0'.repeat(decimals)}` : '';
  switch (fmt.type) {
    case 'number': return `0${tail}`;
    case 'thousands': return `#,##0${tail}`;
    case 'currency': return `"${fmt.symbol ?? '₩'}"#,##0${tail}`;
    case 'percent': return `0${tail}%`;
    case 'scientific': return `0${tail}E+00`;
    case 'date': return 'yyyy-mm-dd';
    case 'text': return '@';
    default: return null;
  }
}
const argb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '')); return m ? `FF${m[1].toUpperCase()}` : null; };
/** The file format's legacy 16-bit hash of a sheet protection password (hex). */
export function legacyPasswordHash(password) {
  const text = String(password ?? '');
  let h = 0;
  for (let i = text.length - 1; i >= 0; i--) { h = ((h >> 14) & 1) | ((h << 1) & 0x7fff); h ^= text.charCodeAt(i) & 0xff; }
  h = ((h >> 14) & 1) | ((h << 1) & 0x7fff);
  h ^= text.length; h ^= 0xce4b;
  return h.toString(16).toUpperCase().padStart(4, '0');
}
const XLSX_ERRORS = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)$/;

/**
 * A workbook with one sheet (header row in bold, numbers as numbers). With `sheet` (the data window's
 * extras: formulas, formats, widths) the formulas are written with their results, and bold / italic / underline /
 * colours / alignment / number formats and column widths go with the cells.
 */
export async function toXlsx(table, { sheetName = 'Data', sheet = null, color = null, book = null, macros = false } = {}) {
  return toXlsxBook([{ name: sheetName, table, sheet, color }], { book, macros });
}

/** A custom view's id in the file: the same for a name on every sheet (made from the name). */
export function viewGuid(name) {
  let hex = '';
  for (let k = 0; hex.length < 32; k++) {
    let h = 2166136261 ^ k;
    for (const ch of `${k}:${String(name).toLowerCase()}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    hex += h.toString(16).padStart(8, '0');
  }
  hex = hex.slice(0, 32).toUpperCase();
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}}`;
}
/** View › Custom Views of a sheet as the file format's custom sheet views (zoom, gridlines, frozen panes). */
function customSheetViews(sheet) {
  const views = Array.isArray(sheet?.views) ? sheet.views.filter((v) => v?.name) : [];
  if (!views.length) return '';
  return `<customSheetViews>${views.map((v) => {
    const f = v.freeze && !v.freeze.none ? { rows: v.freeze.rows | 0, cols: v.freeze.cols | 0 } : null;
    const pane = f && (f.rows || f.cols) ? `<pane${f.cols ? ` xSplit="${f.cols}"` : ''}${f.rows ? ` ySplit="${f.rows}"` : ''} topLeftCell="${columnLetter(f.cols)}${f.rows + 1}" activePane="${f.rows && f.cols ? 'bottomRight' : f.rows ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
    const any = (o) => Boolean(o && Object.keys(o).length);
    return `<customSheetView guid="${viewGuid(v.name)}" scale="${Math.max(10, Math.min(400, Math.round((Number(v.zoom) || 1) * 100)))}"${v.gridlines === false ? ' showGridLines="0"' : ''}${any(v.hiddenRows) ? ' hiddenRows="1"' : ''}${any(v.hiddenCols) ? ' hiddenColumns="1"' : ''}${v.printArea ? ' printArea="1"' : ''} topLeftCell="A1">${pane}</customSheetView>`;
  }).join('')}</customSheetViews>`;
}
/** The custom views' names for the whole file (each with the first sheet that has it). */
function customWorkbookViews(list) {
  const seen = new Map();
  list.forEach((entry, i) => { for (const v of entry.sheet?.views ?? []) if (v?.name && !seen.has(v.name.toLowerCase())) seen.set(v.name.toLowerCase(), { name: v.name, sheetId: i + 1 }); });
  if (!seen.size) return '';
  return `<customWorkbookViews>${[...seen.values()].map((v) => `<customWorkbookView name="${xmlEsc(v.name)}" guid="${viewGuid(v.name)}" includePrintSettings="1" includeHiddenRowCol="1" windowWidth="1280" windowHeight="800" activeSheetId="${v.sheetId}"/>`).join('')}</customWorkbookViews>`;
}

/** The workbook's own parts (macros, queries, data model, change history, protection) as a custom XML part. */
export const BOOK_PART = 'customXml/mychartmaster.xml';
export const BOOK_NS = 'urn:mychartmaster:workbook';
const bookXml = (book) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbookParts xmlns="${BOOK_NS}">${xmlEsc(JSON.stringify(book))}</workbookParts>`;

/** Workbooks (.xlsx) of several sheets ([{ name, table, sheet }]): one worksheet each, strings and styles shared. */
export async function toXlsxBook(list, { book = null, macros = false } = {}) {
  // The sheets' custom views go with the workbook's own parts too (all their settings, for this program).
  const views = Object.fromEntries(list.map((e, i) => [i, e.sheet?.views]).filter(([, v]) => Array.isArray(v) && v.length));
  if (Object.keys(views).length) book = { ...(book ?? {}), sheetViews: views };
  // What the file format has no place for, kept for this program: the newer objects (diagram graphics, ink, 3D models …
  // other programs see their shapes), the ranges editable on a protected sheet and the sheet's background picture.
  const NEW_KINDS = new Set(['diagram', 'arttext', 'signature', 'file', 'ink', 'model3d']);
  const more = Object.fromEntries(list.map((e, i) => {
    const s = e.sheet ?? {};
    const x = {};
    if ((s.objects ?? []).some((o) => NEW_KINDS.has(o.kind) || OBJECT_PROPS.some((k) => o[k] != null && !['layout', 'items', 'style'].includes(k)))) x.objects = s.objects;
    if (s.editRanges?.length) x.editRanges = s.editRanges;
    if (s.background) x.background = s.background;
    return [i, x];
  }).filter(([, x]) => Object.keys(x).length));
  if (Object.keys(more).length) book = { ...(book ?? {}), sheetMore: more };
  // Links to other workbooks: the file format's "[1]Sheet1!A1" form, the values kept for each as its cached data.
  const linkFiles = (book?.links ?? []).map((l) => l.file).filter(Boolean);
  // The data model another program made (kept from the file this came from): written back as it was, with the
  // workbook tables it reads (their ranges as the sheets are now). Without it, CUBE cells go out as values.
  const fileModel = book?.fileModel ? fileModelParts(book.fileModel, {
    sheetNames: list.map((e, i) => String(e.name ?? '').replace(/[\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`),
    headers: (i) => list[i].table.columns.map((c) => c.name),
    rows: (i) => list[i].table.rows.length + 1,
    firstId: 1 + (book?.queries ?? []).filter((q) => q && q.name).length,
    esc: (x) => xmlEsc(x),
  }) : null;
  const cubeCells = {};
  const fileModelSource = book?.fileModel ?? null;
  if (book?.fileModel) { book = { ...book }; delete book.fileModel; }
  if (book?.cubeCells) { book = { ...book }; delete book.cubeCells; }
  // A macro-enabled workbook (.xlsm): the macro module as a macro project, the sheets with the code names it uses.
  const macroEnabled = Boolean(macros);
  const codeNames = list.map((_, i) => `Sheet${i + 1}`);
  const strings = [];
  const index = new Map();
  const shared = (text) => { if (!index.has(text)) { index.set(text, strings.length); strings.push(text); } return index.get(text); };
  // Styles: fonts, fills, number formats and cell formats, made as the cells need them.
  const fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const numFmts = [];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const pick = (list, item) => { let i = list.indexOf(item); if (i < 0) { list.push(item); i = list.length - 1; } return i; };
  const styleCache = new Map();
  const styleOf = (format, header) => {
    const f = { ...(header ? { b: true } : {}), ...(format ?? {}) };
    delete f.cf; // conditional formats are drawn by the program, not written as cell styles
    const key = JSON.stringify(f);
    if (styleCache.has(key)) return styleCache.get(key);
    let id = 0;
    if (Object.keys(f).length) {
      const color = argb(f.color);
      const size = Number(f.fs) > 0 ? Math.round(Number(f.fs) * 10) / 10 : 11;
      const fontName = f.ff ? String(f.ff).split(',')[0].replace(/["']/g, '').trim() || 'Calibri' : 'Calibri';
      const font = `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.u2 ? '<u val="double"/>' : f.u ? '<u/>' : ''}${f.s ? '<strike/>' : ''}${f.sup ? '<vertAlign val="superscript"/>' : f.sub ? '<vertAlign val="subscript"/>' : ''}<sz val="${size}"/>${color ? `<color rgb="${color}"/>` : ''}<name val="${xmlEsc(fontName)}"/></font>`;
      const fontId = pick(fonts, font);
      const fillColor = argb(f.fill);
      const fillId = fillColor ? pick(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${fillColor}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
      const code = numberFormatCode({ type: f.fmt, decimals: f.dec, symbol: f.sym, code: f.code });
      let numFmtId = 0;
      if (code) { let k = numFmts.indexOf(code); if (k < 0) { numFmts.push(code); k = numFmts.length - 1; } numFmtId = 164 + k; }
      // Cell borders (bd: 'tblr', bw 2 = a thick bottom edge).
      const side = (name, on, thick = false) => (on ? `<${name} style="${thick ? 'medium' : 'thin'}"><color auto="1"/></${name}>` : `<${name}/>`);
      const borderId = f.bd ? pick(borders, `<border>${side('left', f.bd.includes('l'))}${side('right', f.bd.includes('r'))}${side('top', f.bd.includes('t'))}${side('bottom', f.bd.includes('b'), f.bw === 2)}<diagonal/></border>`) : 0;
      // Alignment: horizontal, vertical (va), indent (ind), wrap; `unlocked` cells stay open on a protected sheet.
      const al = [];
      if (['left', 'center', 'right', 'justify', 'distributed'].includes(f.align)) al.push(`horizontal="${f.align}"`);
      else if (f.ind > 0) al.push('horizontal="left"');
      const vertical = { top: 'top', middle: 'center', bottom: 'bottom' }[f.va];
      if (vertical) al.push(`vertical="${vertical}"`);
      if (f.ind > 0) al.push(`indent="${Math.round(f.ind)}"`);
      if (f.wrap) al.push('wrapText="1"');
      if (f.shrink && !f.wrap) al.push('shrinkToFit="1"');
      const prot = [f.unlocked ? 'locked="0"' : '', f.fhidden ? 'hidden="1"' : ''].filter(Boolean);
      const inner = `${al.length ? `<alignment ${al.join(' ')}/>` : ''}${prot.length ? `<protection ${prot.join(' ')}/>` : ''}`;
      id = pick(xfs, `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${fontId ? ' applyFont="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${fillId ? ' applyFill="1"' : ''}${numFmtId ? ' applyNumberFormat="1"' : ''}${al.length ? ' applyAlignment="1"' : ''}${f.unlocked ? ' applyProtection="1"' : ''}${inner ? `>${inner}</xf>` : '/>'}`);
    }
    styleCache.set(key, id);
    return id;
  };
  // Sheet names: allowed characters, at most 31, each different.
  const used = new Set();
  const names = list.map((entry, i) => {
    const base = String(entry.name ?? '').replace(/[\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 28)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
  let anyFormula = false;
  let mediaCount = 1;
  let userTables = 0;
  const sheetXml = (table, sheet, i) => {
  const formulas = sheet?.formulas ?? {};
  if (Object.keys(formulas).length) anyFormula = true;
  const formats = sheet?.formats ?? {};
  const cell = (r, c, value) => {
    const ref = `${columnLetter(c)}${r + 1}`;
    const style = styleOf(formats[`${r},${c}`], r === 0);
    const s = style ? ` s="${style}"` : '';
    let formula = r > 0 ? formulas[`${r},${c}`] : null;
    // A CUBE cell other programs cannot work out (no model of theirs to read): its value, the formula kept here.
    if (formula && isCubeFormula(formula) && !(fileModel && cubeReadsFileModel(formula, fileModelSource))) {
      (cubeCells[i] ??= {})[`${r},${c}`] = formula;
      formula = null;
    }
    // Table references in the file's form ("[@Price]" → "Sales[[#This Row],[Price]]").
    if (formula && sheet?.tables) formula = tableFormulaForFile(formula, sheet, r, c);
    if (formula && linkFiles.length) formula = linkFormulaForFile(formula, linkFiles);
    if (formula) {
      const f = `<f>${xmlEsc(formula.slice(1))}</f>`;
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${s}>${f}<v>${value}</v></c>`;
      if (XLSX_ERRORS.test(String(value ?? ''))) return `<c r="${ref}"${s} t="e">${f}<v>${xmlEsc(value)}</v></c>`;
      if (value === 'TRUE' || value === 'FALSE') return `<c r="${ref}"${s} t="b">${f}<v>${value === 'TRUE' ? 1 : 0}</v></c>`;
      return `<c r="${ref}"${s} t="str">${f}<v>${xmlEsc(value ?? '')}</v></c>`;
    }
    if (value == null || value === '') return style ? `<c r="${ref}"${s}/>` : '';
    if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
    return `<c r="${ref}" t="s"${s}><v>${shared(String(value))}</v></c>`;
  };
  // Rows: hidden rows and row heights (pixels → points).
  // Outline levels (Data › Group): rows and columns.
  const rowLevels = outlineLevels(sheet?.outline?.rows);
  const colLevels = outlineLevels(sheet?.outline?.cols);
  const rowAttrs = (r) => `${rowLevels.get(r) ? ` outlineLevel="${rowLevels.get(r)}"` : ''}${sheet?.hiddenRows?.[r] ? ' hidden="1"' : ''}${sheet?.heights?.[r] ? ` ht="${Math.round(sheet.heights[r] * 0.75 * 100) / 100}" customHeight="1"` : ''}`;
  const rows = [
    `<row r="1"${rowAttrs(0)}>${table.columns.map((c, i) => cell(0, i, c.name)).join('')}</row>`,
    ...table.rows.map((r, ri) => `<row r="${ri + 2}"${rowAttrs(ri + 1)}>${r.map((v, ci) => cell(ri + 1, ci, v)).join('')}</row>`),
  ];
  const widths = table.columns.map((c, i) => (sheet?.widths?.[i] ? Math.round((sheet.widths[i] / 7) * 10) / 10 : Math.min(60, Math.max(8, c.name.length + 2, ...table.rows.slice(0, 200).map((r) => cellText(r[i]).length + 2)))));
  // Frozen panes: the sheet's own (rows above, columns left of the cell), or the header row.
  const freeze = sheet?.freeze ? (sheet.freeze.none ? { rows: 0, cols: 0 } : { rows: sheet.freeze.rows | 0, cols: sheet.freeze.cols | 0 }) : { rows: 1, cols: 0 };
  const pane = freeze.rows || freeze.cols
    ? `<pane${freeze.cols ? ` xSplit="${freeze.cols}"` : ''}${freeze.rows ? ` ySplit="${freeze.rows}"` : ''} topLeftCell="${columnLetter(freeze.cols)}${freeze.rows + 1}" activePane="${freeze.rows && freeze.cols ? 'bottomRight' : freeze.rows ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
    : '';
  const ref = (b) => (b.r0 === b.r1 && b.c0 === b.c1 ? `${columnLetter(b.c0)}${b.r0 + 1}` : `${columnLetter(b.c0)}${b.r0 + 1}:${columnLetter(b.c1)}${b.r1 + 1}`);
  // Sheet protection (the legacy password hash of the file format).
  const protect = sheet?.protect?.on ? `<sheetProtection${sheet.protect.password ? ` password="${legacyPasswordHash(sheet.protect.password)}"` : ''} sheet="1" objects="1" scenarios="1"/>` : '';
  const merges = (sheet?.merges ?? []).filter((m) => m.r1 > m.r0 || m.c1 > m.c0);
  const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${ref(m)}"/>`).join('')}</mergeCells>` : '';
  // Data validation: lists, numbers, dates, text length and formulas, with the stop / warning style.
  const VALID_TYPES = { list: 'list', whole: 'whole', decimal: 'decimal', date: 'date', textLength: 'textLength', custom: 'custom' };
  const OPS = { between: 'between', notBetween: 'notBetween', eq: 'equal', ne: 'notEqual', gt: 'greaterThan', lt: 'lessThan', ge: 'greaterThanOrEqual', le: 'lessThanOrEqual' };
  const operand = (x, type) => {
    const s = String(x ?? '').trim();
    if (s.startsWith('=')) return s.slice(1);
    if (type === 'date') { const d = Date.parse(s); if (Number.isFinite(d)) return String(Math.round(d / 86400000) + 25569); }
    return s === '' ? '0' : (Number.isFinite(Number(s)) ? s : `"${s.replace(/"/g, '""')}"`);
  };
  const valids = (sheet?.valid ?? []).filter((v) => v?.box && VALID_TYPES[v.type]);
  const validXml = valids.length ? `<dataValidations count="${valids.length}">${valids.map((v) => {
    const type = VALID_TYPES[v.type];
    const list = String(v.list ?? '').trim();
    const f1 = type === 'list'
      ? (list.startsWith('=') || /^\$?[A-Za-z]{1,3}\$?\d+(:\$?[A-Za-z]{1,3}\$?\d+)?$/.test(list) || sheet?.names?.[list] ? list.replace(/^=/, '') : `"${list.split(/[,;]/).map((x) => x.trim()).filter(Boolean).join(',').replace(/"/g, '""')}"`)
      : type === 'custom' ? String(v.formula ?? '').replace(/^=/, '') : operand(v.a, type);
    const two = type !== 'list' && type !== 'custom' && ['between', 'notBetween'].includes(v.op ?? 'between');
    const op = type !== 'list' && type !== 'custom' && (v.op ?? 'between') !== 'between' ? ` operator="${OPS[v.op] ?? 'between'}"` : '';
    const msg = v.msg ? ` showErrorMessage="1" error="${xmlEsc(String(v.msg).slice(0, 225))}"` : ' showErrorMessage="1"';
    return `<dataValidation type="${type}"${op}${v.strict === false ? ' errorStyle="warning"' : ''}${v.noBlank ? '' : ' allowBlank="1"'}${type === 'list' && v.dropdown === false ? ' showDropDown="1"' : ''}${msg} sqref="${ref(v.box)}"><formula1>${xmlEsc(f1)}</formula1>${two ? `<formula2>${xmlEsc(operand(v.b, type))}</formula2>` : ''}</dataValidation>`;
  }).join('')}</dataValidations>` : '';
  // Links: web and mail addresses through the sheet's relationships, cell addresses as places in the file.
  const rels = [];
  const links = Object.entries(sheet?.links ?? {}).map(([key, text]) => {
    const [r, c] = key.split(',').map(Number);
    const target = String(text ?? '').trim();
    if (!target || !Number.isInteger(r) || !Number.isInteger(c)) return '';
    const at = `${columnLetter(c)}${r + 1}`;
    if (/^(https?|mailto|ftp):/i.test(target) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(target)) {
      const url = /^(https?|mailto|ftp):/i.test(target) ? target : target.includes('@') ? `mailto:${target}` : `https://${target}`;
      rels.push(url);
      return `<hyperlink ref="${at}" r:id="rId${rels.length}"/>`;
    }
    return `<hyperlink ref="${at}" location="${xmlEsc(target.replace(/^#/, ''))}" display="${xmlEsc(target)}"/>`;
  }).filter(Boolean);
  const linkXml = links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : '';
  const hiddenCols = sheet?.hiddenCols ?? {};
  const maxRow = Math.max(0, ...rowLevels.values());
  const maxCol = Math.max(0, ...colLevels.values());
  const formatPr = maxRow || maxCol ? `<sheetFormatPr defaultRowHeight="15"${maxRow ? ` outlineLevelRow="${maxRow}"` : ''}${maxCol ? ` outlineLevelCol="${maxCol}"` : ''}/>` : '';
  // Pictures, shapes and text boxes: a drawing part of their own, the pictures in xl/media.
  const drawing = drawingPart(sheet?.objects, mediaCount);
  if (drawing) mediaCount += drawing.media.length;
  // Notes and comment threads: a comments part and the legacy drawing that shows them.
  const comments = commentsPart(sheet, i + 1);
  // Workbook tables of the kept data model on this sheet (relationships after the links, drawing and notes).
  const firstTableRel = rels.length + (drawing ? 1 : 0) + (comments ? 2 : 0) + 1;
  const tables = (fileModel?.tables ?? []).filter((x) => x.sheetIndex === i);
  // The sheet's own tables (Insert › Table), numbered after the kept model's.
  for (const t of sheet?.tables ?? []) {
    if (tables.some((x) => /name="([^"]*)"/.exec(x.xml)?.[1]?.toUpperCase() === t.name.toUpperCase())) continue;
    const id = (fileModel?.tables?.length ?? 0) + (++userTables);
    const calc = Object.fromEntries(Object.entries(sheet.formulas ?? {}).map(([k, f]) => { const [r, c] = k.split(',').map(Number); return [k, tableFormulaForFile(f, sheet, r, c)]; }));
    tables.push({ sheetIndex: i, path: `xl/tables/table${id}.xml`, xml: tableXml(t, sheetCells(table), id, calc) });
  }
  const tablePartsXml = tables.length ? `<tableParts count="${tables.length}">${tables.map((_, k) => `<tablePart r:id="rId${firstTableRel + k}"/>`).join('')}</tableParts>` : '';
  const xmlSheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${sheetPrXml(list[i].color, fitToPageXml(sheet), macroEnabled ? codeNames[i] : null)}<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>${formatPr}${widths.length ? `<cols>${widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"${hiddenCols[k] ? ' hidden="1"' : ''}${colLevels.get(k) ? ` outlineLevel="${colLevels.get(k)}"` : ''}/>`).join('')}</cols>` : ''}<sheetData>${rows.join('')}</sheetData>${protect}${customSheetViews(sheet)}${mergeXml}${validXml}${linkXml}${pageSetupXml(sheet)}${drawing ? `<drawing r:id="rId${rels.length + 1}"/>` : ''}${comments ? `<legacyDrawing r:id="rId${rels.length + (drawing ? 3 : 2)}"/>` : ''}${tablePartsXml}${sparklineExt(sheet?.sparks, names[i])}</worksheet>`;
  return { xml: xmlSheet, rels, drawing, comments, tables, firstTableRel };
  };
  const sheets = list.map((entry, i) => sheetXml(entry.table, entry.sheet, i));
  if (Object.keys(cubeCells).length) book = { ...(book ?? {}), cubeCells };
  const withBook = Boolean(book && typeof book === 'object' && Object.keys(book).length);
  // Defined names of every sheet, kept to their sheet (a range on the sheet, or a value).
  const quoteSheet = (name) => `'${name.replace(/'/g, "''")}'`;
  const defined = list.flatMap((entry, i) => Object.entries(entry.sheet?.names ?? {}).filter(([k]) => k && !/[\s!"#$%&'()*+,\-/:;<=>?@[\]^`{|}~]/.test(k) && !/^\d/.test(k)).map(([k, v]) => {
    const def = String(v ?? '').trim().replace(/^=/, '');
    const m = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(def);
    const body = m ? `${quoteSheet(names[i])}!$${m[1].toUpperCase()}$${m[2]}${m[3] ? `:$${m[3].toUpperCase()}$${m[4]}` : ''}` : def;
    return `<definedName name="${xmlEsc(k)}" localSheetId="${i}">${xmlEsc(body)}</definedName>`;
  }));
  const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((x) => `<si><t xml:space="preserve">${xmlEsc(x)}</t></si>`).join('')}</sst>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((code, k) => `<numFmt numFmtId="${164 + k}" formatCode="${xmlEsc(code)}"/>`).join('')}</numFmts>` : ''}<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs></styleSheet>`;
  // Formulas › Calculation options: manual when a sheet asks for it (one setting for the whole file).
  const manual = list.some((entry) => entry.sheet?.calc?.manual);
  const loop = list.find((entry) => entry.sheet?.calc?.iterate)?.sheet.calc;
  const iterate = loop ? ` iterate="1" iterateCount="${loop.max ?? 100}" iterateDelta="${loop.change ?? 0.001}"` : '';
  const calc = manual ? `<calcPr calcId="191029" calcMode="manual"${iterate}/>` : anyFormula || iterate ? `<calcPr calcId="191029"${anyFormula ? ' fullCalcOnLoad="1"' : ''}${iterate}/>` : '';
  // Page layout: print area and print titles are names of their sheet.
  defined.push(...list.flatMap((entry, i) => printNames(entry.sheet, names[i], i)));
  // Queries also in the form other programs read (the data mashup package): each a connection-only query; a sheet
  // range a query reads becomes a workbook name the query reads it through.
  const queries = (book?.queries ?? []).filter((q) => q && q.name);
  let mashup = null;
  if (queries.length) {
    const sourceNames = new Map();
    queries.forEach((q) => {
      if (q.source?.kind !== 'sheet') return;
      const box = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(String(q.source.range ?? '').trim());
      const sheetName = names.find((n) => n.toUpperCase() === String(q.source.sheet ?? '').toUpperCase()) ?? names[0];
      if (!box) return;
      const nm = `QuerySource${sourceNames.size + 1}`;
      sourceNames.set(q, nm);
      defined.push(`<definedName name="${nm}">${xmlEsc(`${quoteSheet(sheetName)}!$${box[1].toUpperCase()}$${box[2]}${box[3] ? `:$${box[3].toUpperCase()}$${box[4]}` : ''}`)}</definedName>`);
    });
    const section = sectionText(queries, { sourceName: (q) => sourceNames.get(q) ?? null });
    mashup = { part: mashupPart(await buildMashup(section, queries)), connections: queryConnectionList(queries) };
  }
  if (fileModel) defined.push(...fileModel.names);
  // One connections part: the queries' (unless the kept model has a connection of that name) and the model's.
  const queryConnections = mashup ? mashup.connections.filter((x) => !fileModel?.connectionNames.includes(String(/\bname="([^"]*)"/.exec(x)?.[1] ?? '').toUpperCase())) : [];
  const allConnections = [...queryConnections, ...(fileModel?.connections ?? [])];
  const connectionsPart = allConnections.length ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<connections xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="xr16" xmlns:xr16="http://schemas.microsoft.com/office/spreadsheetml/2017/revision16">${allConnections.join('')}</connections>` : null;
  const modelTables = sheets.flatMap((x) => x.tables);
  const drawings = sheets.map((x, i) => (x.drawing ? i : -1)).filter((i) => i >= 0);
  const imageExts = [...new Set(sheets.flatMap((x) => (x.drawing?.media ?? []).map((m) => m.ext)))];
  return writeZip([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${imageExts.map((e) => `<Default Extension="${e}" ContentType="${IMAGE_CONTENT_TYPES[e]}"/>`).join('')}${macroEnabled ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' : ''}<Override PartName="/xl/workbook.xml" ContentType="${macroEnabled ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'}"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}${drawings.map((i) => `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('')}${sheets.some((x) => x.comments) ? '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' : ''}${sheets.map((x, i) => (x.comments ? `<Override PartName="/xl/comments${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>` : '')).join('')}${mashup ? '<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>' : ''}${connectionsPart ? '<Override PartName="/xl/connections.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.connections+xml"/>' : ''}${fileModel ? `<Default Extension="data" ContentType="${MODEL_CONTENT_TYPE}"/>` : ''}${modelTables.map((x) => `<Override PartName="/${x.path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`).join('')}<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${linkFiles.map((_, k) => `<Override PartName="/xl/externalLinks/externalLink${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml"/>`).join('')}<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: 'docProps/core.xml', data: corePropsXml(book?.props) },
    { name: 'xl/theme/theme1.xml', data: themeXml(themeOf(book)) },
    ...linkFiles.flatMap((file, k) => [{ name: `xl/externalLinks/externalLink${k + 1}.xml`, data: externalLinkXml(book.links[k]) }, { name: `xl/externalLinks/_rels/externalLink${k + 1}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLinkPath" Target="${xmlEsc(file)}" TargetMode="External"/></Relationships>` }]),
    // Formulas are calculated again when spreadsheet programs open the file.
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${macroEnabled ? '<workbookPr codeName="ThisWorkbook"/>' : ''}${book?.protect?.structure ? '<workbookProtection lockStructure="1"/>' : ''}${list[0]?.hidden ? `<bookViews><workbookView activeTab="${Math.max(0, list.findIndex((e) => !e.hidden))}"/></bookViews>` : ''}<sheets>${names.map((name, i) => `<sheet name="${xmlEsc(name)}" sheetId="${i + 1}"${list[i].hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${linkFiles.length ? `<externalReferences>${linkFiles.map((_, k) => `<externalReference r:id="rId${sheets.length + 20 + k}"/>`).join('')}</externalReferences>` : ''}${defined.length ? `<definedNames>${defined.join('')}</definedNames>` : ''}${calc}${customWorkbookViews(list)}${fileModel ? `<extLst>${fileModel.ext}</extLst>` : ''}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${withBook ? `<Relationship Id="rId${sheets.length + 3}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../${BOOK_PART}"/>` : ''}${macroEnabled ? `<Relationship Id="rId${sheets.length + 4}" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>` : ''}${mashup ? `<Relationship Id="rId${sheets.length + 5}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/item1.xml"/>` : ''}${connectionsPart ? `<Relationship Id="rId${sheets.length + 6}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/connections" Target="connections.xml"/>` : ''}${fileModel ? `<Relationship Id="rId${sheets.length + 7}" Type="${MODEL_REL}" Target="model/item.data"/>` : ''}<Relationship Id="rId${sheets.length + 8}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>${linkFiles.map((_, k) => `<Relationship Id="rId${sheets.length + 20 + k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink" Target="externalLinks/externalLink${k + 1}.xml"/>`).join('')}</Relationships>` },
    { name: 'xl/styles.xml', data: styles },
    ...sheets.map((data, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: data.xml })),
    ...sheets.flatMap((data, i) => (data.rels.length || data.drawing || data.comments || data.tables.length ? [{ name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${data.rels.map((url, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEsc(url)}" TargetMode="External"/>`).join('')}${data.drawing ? `<Relationship Id="rId${data.rels.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${i + 1}.xml"/>` : ''}${data.comments ? `<Relationship Id="rId${data.rels.length + (data.drawing ? 2 : 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments${i + 1}.xml"/><Relationship Id="rId${data.rels.length + (data.drawing ? 3 : 2)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="../drawings/vmlDrawing${i + 1}.vml"/>` : ''}${data.tables.map((x, k) => `<Relationship Id="rId${data.firstTableRel + k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/${x.path.split('/').pop()}"/>`).join('')}</Relationships>` }] : [])),
    ...sheets.flatMap((data, i) => (data.drawing ? [{ name: `xl/drawings/drawing${i + 1}.xml`, data: data.drawing.xml }, ...(data.drawing.relsXml ? [{ name: `xl/drawings/_rels/drawing${i + 1}.xml.rels`, data: data.drawing.relsXml }] : []), ...data.drawing.media.map((m) => ({ name: m.name, data: m.data }))] : [])),
    ...sheets.flatMap((data, i) => (data.comments ? [{ name: `xl/comments${i + 1}.xml`, data: data.comments.xml }, { name: `xl/drawings/vmlDrawing${i + 1}.vml`, data: data.comments.vml }] : [])),
    { name: 'xl/sharedStrings.xml', data: sst },
    ...(withBook ? [{ name: BOOK_PART, data: bookXml(book) }] : []),
    ...(mashup ? [
      { name: 'customXml/item1.xml', data: mashup.part },
      { name: 'customXml/itemProps1.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<ds:datastoreItem ds:itemID="{${uuid().toUpperCase()}}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${MASHUP_NS}"/></ds:schemaRefs></ds:datastoreItem>` },
      { name: 'customXml/_rels/item1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps" Target="itemProps1.xml"/></Relationships>' },
    ] : []),
    ...(connectionsPart ? [{ name: 'xl/connections.xml', data: connectionsPart }] : []),
    ...(fileModel ? [{ name: MODEL_PART, data: fileModel.data }] : []),
    ...modelTables.map((x) => ({ name: x.path, data: x.xml })),
    ...(macroEnabled ? [{ name: 'xl/vbaProject.bin', data: writeVbaProject(sourceToModules(book?.macros ?? '', (name) => codeNames[names.indexOf(name)] ?? null)) }] : []),
  ]);
}

/** One connection per query (connection only), as other programs list queries: the connection elements. */
function queryConnectionList(queries) {
  const conn = (q, i) => {
    const location = q.name.replace(/"/g, '""');
    const text = `Provider=Microsoft.Mashup.OleDb.1;Data Source=$Workbook$;Location="${location}";Extended Properties=""`;
    return `<connection id="${i + 1}" keepAlive="1" name="${xmlEsc(`Query - ${q.name}`)}" description="${xmlEsc(`Connection to the '${q.name}' query in the workbook.`)}" type="5" refreshedVersion="8" background="1"><dbPr connection="${xmlEsc(text)}" command="${xmlEsc(`SELECT * FROM [${q.name.replace(/]/g, ']]')}]`)}"/></connection>`;
  };
  return queries.map(conn);
}
/** Text of a data export (everything but xlsx). */
export function exportData(table, format, { title = '' } = {}) {
  switch (format) {
    case 'tsv': return toDelimited(table, '\t', { bom: false });
    case 'json': return toJson(table);
    case 'markdown': return toMarkdown(table, title);
    case 'html': return toHtmlTable(table, { title, page: true });
    default: return toDelimited(table, ',');
  }
}
