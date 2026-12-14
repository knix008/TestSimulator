// Reading data files into a table (table.js): CSV / TSV / text (delimiter found by itself), JSON (records, arrays,
// column objects, Chart.js-style datasets), .xlsx workbooks, OpenDocument .ods, XML records, HTML tables, Markdown
// tables, and MyChartMaster's own .mychart (which also carries the chart). Pure (no DOM), async because ZIP
// entries are inflated by DecompressionStream.
import { moveFormula, shiftFormula } from './formula.js';
import { BUILTIN_FORMATS } from './numfmt.js';
import { columnLetter, createTable, fromMatrix, inferTypes, coerceNumbers, maxOf, minOf, uniqueNames } from './table.js';
import { isZip, readZip, zipText } from './zip.js';
import { isCompoundFile, readXls } from './xls.js';
import { modulesToSource, readVbaProject } from './vba.js';
import { mashupFromPart, queriesFromSection, readMashup } from './mashup.js';
import { readFileModel } from './xlsx-model.js';
import { tableFromXml } from './sheet-tables.js';
import { externalLinkFromXml, linkFormulaFromFile, readCoreProps, themeFromXml } from './office.js';
import { attr, childrenNamed, decodeEntities, findAll, findFirst, localName, parseXml, textOf } from './xml.js';
import { groupsFromLevels, readComments, readDrawing, readPageSetup, readPrintNames, readSparklines, readTabColor } from './xlsx-more.js';

/** Data formats this program reads: id → [extensions, label]. */
export const IMPORT_FORMATS = {
  mychart: [['mychart'], 'MyOfficeWorks'],
  csv: [['csv'], 'CSV'],
  tsv: [['tsv', 'tab'], 'TSV'],
  text: [['txt', 'dat', 'prn'], 'Text'],
  json: [['json', 'geojson'], 'JSON'],
  xlsx: [['xlsx', 'xlsm'], 'Workbook'],
  xls: [['xls'], '.xls (97-2003)'],
  ods: [['ods'], 'OpenDocument'],
  xml: [['xml'], 'XML'],
  html: [['html', 'htm'], 'HTML'],
  markdown: [['md', 'markdown'], 'Markdown'],
};
export const IMPORT_EXTENSIONS = Object.values(IMPORT_FORMATS).flatMap(([ext]) => ext);

const extensionOf = (name) => (/\.([^.\\/]+)$/.exec(String(name ?? ''))?.[1] ?? '').toLowerCase();

/** The format of a file from its name, then its first bytes. */
export function detectFormat(name, bytes) {
  const ext = extensionOf(name);
  const byExt = Object.entries(IMPORT_FORMATS).find(([, [exts]]) => exts.includes(ext))?.[0];
  // The first bytes win for the workbooks: an .xls that is really .xlsx (or the other way round) still opens.
  if (bytes && isCompoundFile(bytes) && (byExt === 'xlsx' || byExt === 'xls' || !byExt || byExt === 'text')) return 'xls';
  if (bytes && isZip(bytes) && byExt === 'xls') return 'xlsx';
  if (byExt && byExt !== 'text') return byExt;
  if (bytes && isZip(bytes)) return 'xlsx';
  const head = decodeText(bytes?.subarray?.(0, 4096) ?? new Uint8Array()).trimStart();
  if (/^[[{]/.test(head)) return head.includes('"mychart"') ? 'mychart' : 'json';
  if (/^<(!doctype html|html|table)/i.test(head)) return 'html';
  if (/^<\?xml|^</.test(head)) return 'xml';
  if (/^\|.*\|\s*\n\s*\|?\s*:?-{2,}/m.test(head)) return 'markdown';
  return byExt ?? 'csv';
}

/**
 * Text from bytes: a BOM decides (UTF-8, UTF-16 LE/BE); 'auto' tries UTF-8 and falls back to EUC-KR (Korea spreadsheet
 * CSV) and then Windows-1252 when the bytes are not valid UTF-8.
 */
export function decodeText(bytes, encoding = 'auto') {
  if (typeof bytes === 'string') return bytes;
  if (!bytes?.length) return '';
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (encoding !== 'auto') return new TextDecoder(encoding).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    for (const fallback of ['euc-kr', 'windows-1252']) {
      try { return new TextDecoder(fallback, { fatal: fallback === 'euc-kr' }).decode(bytes); } catch { /* next */ }
    }
    return new TextDecoder('utf-8').decode(bytes);
  }
}

// ───────────────────────── delimited text

/** The delimiter a text most likely uses: the one that splits the first lines into the same number of fields. */
export function guessDelimiter(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', '\t', ';', '|']) {
    const counts = lines.map((l) => splitDelimited(l, d)[0]?.length ?? 1);
    const first = counts[0] ?? 1;
    if (first < 2) continue;
    const same = counts.filter((c) => c === first).length;
    const score = same * 10 + first;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  if (bestScore < 0 && lines.some((l) => /\S\s{2,}\S|\S\s\S/.test(l))) return ' ';
  return best;
}

/** Rows of fields from delimited text, quotes ("a, b", "say ""hi""") and line breaks inside quotes kept. */
export function splitDelimited(text, delimiter = ',') {
  const rows = [];
  if (delimiter === ' ') {
    for (const line of String(text).split(/\r?\n/)) {
      if (!line.trim()) continue;
      rows.push([...line.trim().matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]));
    }
    return rows;
  }
  let row = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.trim() === '') { quoted = true; wasQuoted = true; field = ''; continue; }
    if (ch === delimiter) { row.push(wasQuoted ? field : field.trim()); field = ''; wasQuoted = false; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(wasQuoted ? field : field.trim());
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      field = '';
      wasQuoted = false;
      continue;
    }
    field += ch;
  }
  if (field !== '' || row.length) { row.push(wasQuoted ? field : field.trim()); if (row.length > 1 || row[0] !== '') rows.push(row); }
  return rows;
}

export function parseDelimited(text, options = {}) {
  const body = String(text).replace(/^﻿/, '');
  // "sep=;" on the first line (the spreadsheet's hint).
  const hint = /^sep=(.)\r?\n/i.exec(body);
  const delimiter = hint ? hint[1] : options.delimiter && options.delimiter !== 'auto' ? options.delimiter : guessDelimiter(body);
  const rows = splitDelimited(hint ? body.slice(hint[0].length) : body, delimiter);
  return { table: fromMatrix(rows, options), delimiter };
}

// ───────────────────────── JSON

/** A table from JSON data in the common shapes; throws 'import.jsonShape' when it holds no table. */
export function parseJsonData(value, options = {}) {
  let data = value;
  // Wrappers: { data: [...] }, { values: [...] }, { records | rows | items | results: [...] }, GeoJSON features.
  for (let depth = 0; depth < 3 && data && !Array.isArray(data) && typeof data === 'object'; depth++) {
    if (Array.isArray(data.features)) { data = data.features.map((f) => ({ ...(f.properties ?? {}) })); break; }
    if (Array.isArray(data.columns) && Array.isArray(data.rows)) {
      const names = data.columns.map((c, i) => (typeof c === 'object' && c ? c.name ?? c.label ?? c.id ?? columnLetter(i) : c));
      const rows = data.rows.map((r) => (Array.isArray(r) ? r : names.map((n) => r?.[n])));
      return finishTable(createTable(uniqueNames(names.map(String)), rows), options);
    }
    if (Array.isArray(data.labels) && Array.isArray(data.datasets)) {
      const names = ['Label', ...data.datasets.map((d, i) => d.label ?? `Series ${i + 1}`)];
      const rows = data.labels.map((label, i) => [label, ...data.datasets.map((d) => (typeof d.data?.[i] === 'object' && d.data[i] ? d.data[i].y : d.data?.[i]))]);
      return finishTable(createTable(uniqueNames(names.map(String)), rows), options);
    }
    const key = ['data', 'values', 'records', 'rows', 'items', 'results', 'table', 'series'].find((k) => data[k] != null);
    if (key) { data = data[key]; continue; }
    // { "A": [1, 2], "B": [3, 4] } — columns as arrays.
    const entries = Object.entries(data);
    if (entries.length && entries.every(([, v]) => Array.isArray(v))) {
      const length = maxOf(entries.map(([, v]) => v.length));
      return finishTable(createTable(entries.map(([k]) => k), Array.from({ length }, (_, i) => entries.map(([, v]) => v[i]))), options);
    }
    // { "Seoul": 9.7, "Busan": 3.4 } — one value per label.
    if (entries.length && entries.every(([, v]) => v == null || typeof v !== 'object')) {
      return finishTable(createTable(['Label', 'Value'], entries), options);
    }
    break;
  }
  if (!Array.isArray(data) || !data.length) throw new Error('import.jsonShape');
  if (data.every((r) => Array.isArray(r))) return fromMatrix(data, options);
  if (data.every((r) => r == null || typeof r !== 'object')) return finishTable(createTable(['Value'], data.map((v) => [v])), options);
  const names = [];
  const flat = data.map((r) => flatten(r ?? {}));
  for (const r of flat) for (const k of Object.keys(r)) if (!names.includes(k)) names.push(k);
  return finishTable(createTable(names, flat.map((r) => names.map((n) => r[n]))), options);
}

/** {"a": {"b": 1}} → {"a.b": 1}; arrays become text. */
function flatten(object, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(object)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) flatten(value, name, out);
    else out[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

const finishTable = (table, options) => coerceNumbers(inferTypes(table, options), options);

// ───────────────────────── spreadsheets

/** Workbooks (.xlsx): every sheet's cells; strings from the shared table, dates left as numbers unless a date style. */
export async function parseXlsx(bytes, { sheet = 0, ...options } = {}) {
  const files = await readZip(bytes);
  const workbook = parseXml(zipText(files, 'xl/workbook.xml') ?? '');
  const rels = parseXml(zipText(files, 'xl/_rels/workbook.xml.rels') ?? '');
  const targets = Object.fromEntries(findAll(rels, 'Relationship').map((r) => [attr(r, 'Id'), attr(r, 'Target')]));
  const sheets = findAll(workbook, 'sheet').map((s) => {
    const target = targets[attr(s, 'id')] ?? '';
    return { name: attr(s, 'name') ?? 'Sheet', hidden: ['hidden', 'veryHidden'].includes(attr(s, 'state')), path: target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}` };
  });
  if (!sheets.length) throw new Error('import.noSheets');
  const shared = findAll(parseXml(zipText(files, 'xl/sharedStrings.xml') ?? ''), 'si').map((si) => findAll(si, 't').map(textOf).join('') || textOf(si));
  const stylesXml = parseXml(zipText(files, 'xl/styles.xml') ?? '');
  const dateStyles = xlsxDateStyles(stylesXml);
  const numberCodes = xlsxNumberFormats(stylesXml);
  const formatAt = new Map();
  const index = Math.max(0, Math.min(sheets.length - 1, Number(sheet) || 0));
  const xml = parseXml(zipText(files, sheets[index].path) ?? '');
  const matrix = [];
  // Formulas by sheet position; a shared formula's other cells take the first one's text, moved.
  const formulaAt = new Map();
  const sharedMasters = new Map();
  for (const row of findAll(xml, 'row')) {
    const r = Number(attr(row, 'r') ?? matrix.length + 1) - 1;
    const cells = [];
    let next = 0;
    for (const c of childrenNamed(row, 'c')) {
      const ref = attr(c, 'r');
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      const type = attr(c, 't');
      const v = findFirst(c, 'v');
      const f = findFirst(c, 'f');
      if (f) {
        const body = textOf(f).trim();
        const si = attr(f, 'si');
        if (body) { formulaAt.set(`${r},${col}`, `=${body}`); if (attr(f, 't') === 'shared' && si != null) sharedMasters.set(si, { r, c: col, text: `=${body}` }); }
        else if (si != null && sharedMasters.has(si)) { const m = sharedMasters.get(si); formulaAt.set(`${r},${col}`, shiftFormula(m.text, r - m.r, col - m.c)); }
      }
      // The cell's number format (not dates: those are read as date text).
      const styleId = Number(attr(c, 's') ?? -1);
      if (numberCodes.has(styleId) && !dateStyles.has(styleId)) formatAt.set(`${r},${col}`, numberCodes.get(styleId));
      let value = v ? textOf(v) : null;
      if (type === 's') value = shared[Number(value)] ?? '';
      else if (type === 'inlineStr') value = findAll(c, 't').map(textOf).join('');
      else if (type === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'str' || type === 'e') value = value ?? '';
      else if (value != null && value !== '') {
        const number = Number(value);
        value = dateStyles.has(Number(attr(c, 's') ?? -1)) ? excelDate(number) : number;
      }
      cells[col] = value;
    }
    matrix[r] = cells;
  }
  const dense = Array.from({ length: matrix.length }, (_, i) => matrix[i] ?? []);
  // Leading empty rows and columns (a table placed at C3) go.
  while (dense.length && !dense[0].some((v) => v != null && v !== '')) dense.shift();
  const left = minOf(dense.map((r) => { const i = r.findIndex((v) => v != null && v !== ''); return i < 0 ? Infinity : i; }));
  const rows = Number.isFinite(left) && left > 0 ? dense.map((r) => r.slice(left)) : dense;
  const table = fromMatrix(rows, options);
  // The formulas at their place in the data window's sheet (row 0: the column names).
  let extras = null;
  const sheetParts = xlsxSheetParts(xml, stylesXml, files, sheets[index].path, findAll(workbook, 'definedName'), index);
  // Formulas › Calculation options: manual in the file → manual on the sheet.
  sheetParts.sheetName = sheets[index].name;
  // This program's own parts of the sheet (newer objects, edit ranges, background picture) in place of what the
  // file format kept of them.
  const ownMore = readBookPart(files)?.sheetMore?.[index] ?? null;
  if (Array.isArray(ownMore?.objects)) { sheetParts.objects = ownMore.objects; sheetParts.any = true; }
  if (ownMore?.editRanges || ownMore?.background) sheetParts.any = true;
  // Links to other workbooks: "[1]Sheet1!A1" in the file → "[Book.xlsx]Sheet1!A1".
  const links = fileLinks(files);
  const linkFiles = links.map((l) => l.file);
  const calcPr = findFirst(workbook, 'calcPr');
  if (attr(calcPr, 'calcMode') === 'manual') { sheetParts.calc = { manual: true }; sheetParts.any = true; }
  // Iterative calculation: loops worked out up to iterateCount times, until values move less than iterateDelta.
  if (['1', 'true'].includes(attr(calcPr, 'iterate'))) { sheetParts.calc = { ...(sheetParts.calc ?? {}), iterate: true, max: Number(attr(calcPr, 'iterateCount') ?? 100) || 100, change: Number(attr(calcPr, 'iterateDelta') ?? 0.001) || 0.001 }; sheetParts.any = true; }
  if (formulaAt.size || formatAt.size || sheetParts.any) {
    const top = matrix.length - dense.length;
    const dc = Number.isFinite(left) ? left : 0;
    let filled = rows.length;
    while (filled > 0 && !rows[filled - 1].some((x) => x != null && x !== '')) filled--;
    const headed = table.rows.length < filled;
    const dr = (headed ? 0 : 1) - top;
    const cols = table.columns.length;
    const formulas = {};
    for (const [key, text] of formulaAt) {
      const [r, c] = key.split(',').map(Number);
      const R = r + dr;
      const C = c - dc;
      if (R >= 1 && C >= 0 && C < cols) formulas[`${R},${C}`] = moveFormula(linkFormulaFromFile(text, linkFiles), dr, -dc);
    }
    const formats = {};
    // Cell styles (font, fill, alignment, borders, unlocked), then the number format codes over them.
    for (const [key, style] of sheetParts.styles) {
      const [r, c] = key.split(',').map(Number);
      const R = r + dr;
      const C = c - dc;
      if (R < 0 || C < 0 || C >= cols) continue;
      // The header row's bold is the program's own; it is not kept as a format.
      const f = R === 0 && style.b && Object.keys(style).length === 1 ? null : style;
      if (f) formats[`${R},${C}`] = { ...f };
    }
    for (const [key, code] of formatAt) {
      const [r, c] = key.split(',').map(Number);
      const R = r + dr;
      const C = c - dc;
      if (R >= 1 && C >= 0 && C < cols) formats[`${R},${C}`] = { ...(formats[`${R},${C}`] ?? {}), fmt: 'custom', code };
    }
    const extra = placeSheetParts(sheetParts, dr, -dc, cols);
    if (ownMore?.editRanges) extra.editRanges = ownMore.editRanges;
    if (ownMore?.background) extra.background = ownMore.background;
    if (Object.keys(formulas).length || Object.keys(formats).length || Object.keys(extra).length) extras = { formulas, formats, widths: {}, ...extra };
  }
  const sheetMeta = sheets.map((s, i) => ({ hidden: s.hidden, color: i === index ? readTabColor(xml) : readTabColor(parseXml(zipText(files, s.path) ?? '')) }));
  // The workbook's own parts: this program's (when it wrote the file), else what the file format has of them —
  // the macro project, structure protection and the custom views.
  let book = readBookPart(files);
  const ownPart = Boolean(book);
  const ownViews = book?.sheetViews?.[index];
  if (book?.sheetViews) { book = { ...book }; delete book.sheetViews; }
  if (book?.sheetMore) { book = { ...book }; delete book.sheetMore; }
  // The theme, the document's properties and the linked workbooks' kept values, as the file has them.
  if (!book?.theme) { const theme = themeFromXml(zipText(files, 'xl/theme/theme1.xml')); if (theme && theme.name !== 'office') book = { ...(book ?? {}), theme }; }
  if (!book?.props) { const props = readCoreProps(zipText(files, 'docProps/core.xml')); if (Object.keys(props).some((k) => !['created', 'modified'].includes(k))) book = { ...(book ?? {}), props }; }
  if (!book?.links && links.length) book = { ...(book ?? {}), links };
  const views = Array.isArray(ownViews) && ownViews.length ? ownViews : fileViews(workbook, xml);
  if (views.length) extras = { formulas: {}, formats: {}, widths: {}, ...(extras ?? {}), views };
  if (!book?.macros && files.has('xl/vbaProject.bin')) {
    try {
      const project = readVbaProject(files.get('xl/vbaProject.bin'));
      const bookCode = attr(findFirst(workbook, 'workbookPr') ?? {}, 'codeName') ?? 'ThisWorkbook';
      const codeNames = new Map(sheets.map((s) => [decodeEntities(/<sheetPr\b[^>]*\bcodeName="([^"]*)"/.exec(zipText(files, s.path) ?? '')?.[1] ?? '').toUpperCase(), s.name]));
      const macros = modulesToSource(project.modules, (code) => (String(code).toUpperCase() === String(bookCode).toUpperCase() ? null : codeNames.get(String(code).toUpperCase()) ?? null));
      if (macros.trim()) book = { ...(book ?? {}), macros };
    } catch { /* a damaged macro project: the data still opens */ }
  }
  // Queries as other programs keep them (the data mashup package), when this program's own are not in the file.
  if (!book?.queries?.length) {
    try {
      const queries = await fileQueries(files, workbook, sheets.map((s) => s.name));
      if (queries.length) book = { ...(book ?? {}), queries };
    } catch { /* a damaged package: the data still opens */ }
  }
  // The data model of the program that made the file: its relationships and tables read, the model kept for saving.
  if (!book?.fileModel) {
    try {
      const found = readFileModel(files, zipText(files, 'xl/workbook.xml') ?? '', sheets);
      // A file this program wrote has the model as it was here (its own part): only the kept parts are added.
      if (found && ownPart) book = found.fileModel ? { ...book, fileModel: found.fileModel } : book;
      else if (found) {
        const own = book?.model ?? {};
        const model = { ...own, relationships: [...(own.relationships ?? []), ...found.model.relationships], tables: found.model.tables, ...(found.model.fileMeasures ? { fileMeasures: found.model.fileMeasures } : {}), ...(found.model.fileValues ? { fileValues: found.model.fileValues } : {}) };
        book = { ...(book ?? {}), model, ...(found.fileModel ? { fileModel: found.fileModel } : {}) };
      }
    } catch { /* a model this program cannot read: the data still opens */ }
  }
  // CUBE cells this program wrote as values for other programs: their formulas again.
  const cubeCells = book?.cubeCells?.[index];
  if (book?.cubeCells) { book = { ...book }; delete book.cubeCells; }
  if (cubeCells && typeof cubeCells === 'object') {
    extras = { formulas: {}, formats: {}, widths: {}, ...(extras ?? {}) };
    extras.formulas = { ...extras.formulas, ...cubeCells };
  }
  const wbProtect = findFirst(workbook, 'workbookProtection');
  if (!book?.protect && wbProtect && /^(1|true)$/i.test(attr(wbProtect, 'lockStructure') ?? '')) book = { ...(book ?? {}), protect: { structure: true } };
  return { table, sheets: sheets.map((s) => s.name), sheetMeta, sheet: index, extras, book };
}

/** The queries of the data mashup package in a custom XML part (other programs' queries), as this program's. */
async function fileQueries(files, workbook, sheetNames) {
  for (const [name, bytes] of files) {
    if (!/^customXml\/item\d*\.xml$/i.test(name)) continue;
    const pkg = mashupFromPart(bytes);
    if (!pkg) continue;
    const section = await readMashup(pkg);
    if (!section) return [];
    // A workbook name read by a query: its sheet and range (rows; a step makes the first the column names), or a
    // table of the sheet (its column names its own).
    const names = new Map(findAll(workbook, 'definedName').map((d) => [String(attr(d, 'name') ?? '').toUpperCase(), String(textOf(d) ?? '')]));
    const tables = new Map();
    for (const [path, data] of files) {
      if (!/^xl\/tables\/table\d+\.xml$/i.test(path)) continue;
      const tx = new TextDecoder().decode(data);
      const tn = /<table\b[^>]*\bname="([^"]*)"/.exec(tx)?.[1]; const ref = /<table\b[^>]*\bref="([^"]*)"/.exec(tx)?.[1];
      const sheetRel = [...files.keys()].find((k) => /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/i.test(k) && new TextDecoder().decode(files.get(k)).includes(path.replace(/^xl\//, '../')));
      const sheetIndex = sheetRel ? Number(/sheet(\d+)\.xml\.rels$/i.exec(sheetRel)[1]) - 1 : -1;
      if (tn && ref && sheetIndex >= 0) tables.set(decodeEntities(tn).toUpperCase(), { sheet: sheetNames[sheetIndex] ?? sheetNames[0], range: ref, headers: true });
    }
    const rangeOf = (n) => {
      const key = String(n).toUpperCase();
      if (tables.has(key)) return tables.get(key);
      const def = names.get(key);
      const m = def ? /^(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(decodeEntities(def).trim()) : null;
      if (!m) return null;
      return { sheet: (m[1] ?? m[2]).replace(/''/g, "'"), range: `${m[3]}${m[4]}${m[5] ? `:${m[5]}${m[6]}` : ''}`, headers: false };
    };
    return queriesFromSection(section, { rangeOf, id: (i) => `qx${i}${Date.now().toString(36)}` });
  }
  return [];
}

/** A sheet's custom views as the file format keeps them (names in the workbook, settings in the sheet). */
function fileViews(workbook, xml) {
  const names = new Map(findAll(workbook, 'customWorkbookView').map((v) => [String(attr(v, 'guid') ?? '').toUpperCase(), attr(v, 'name')]));
  const out = [];
  for (const v of findAll(xml, 'customSheetView')) {
    const name = names.get(String(attr(v, 'guid') ?? '').toUpperCase());
    if (!name) continue;
    const pane = findFirst(v, 'pane');
    const frozen = pane && attr(pane, 'state') === 'frozen';
    out.push({ name, zoom: (Number(attr(v, 'scale')) || 100) / 100, gridlines: attr(v, 'showGridLines') !== '0' && attr(v, 'showGridLines') !== 'false', ...(frozen ? { freeze: { rows: Number(attr(pane, 'ySplit')) || 0, cols: Number(attr(pane, 'xSplit')) || 0 } } : {}) });
  }
  return out;
}

/** The workbooks a file links to: [{ file, sheets: { name: rows } }] in the order of its external references. */
function fileLinks(files) {
  const wb = zipText(files, 'xl/workbook.xml') ?? '';
  const ids = [...wb.matchAll(/<externalReference\b[^>]*r:id="([^"]+)"/g)].map((m) => m[1]);
  if (!ids.length) return [];
  const rels = zipText(files, 'xl/_rels/workbook.xml.rels') ?? '';
  const target = (xml, id) => { const m = new RegExp(`<Relationship\\b[^>]*Id="${id}"[^>]*>`).exec(xml); return m ? decodeEntities(/Target="([^"]*)"/.exec(m[0])?.[1] ?? '') : null; };
  return ids.map((id) => {
    const t = target(rels, id);
    if (!t) return null;
    const path = t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`;
    const xml = zipText(files, path);
    if (!xml) return null;
    const name = path.split('/').pop();
    const own = zipText(files, path.replace(name, `_rels/${name}.rels`)) ?? '';
    const file = decodeEntities(/Target="([^"]*)"/.exec(own)?.[1] ?? name).replace(/^file:\/+/, '');
    return externalLinkFromXml(xml, decodeURIComponent(file));
  }).filter(Boolean);
}

/** The workbook's own parts this program wrote into the file (macros, queries, data model …), or null. */
function readBookPart(files) {
  const xml = zipText(files, 'customXml/mychartmaster.xml');
  const m = xml ? /<workbookParts\b[^>]*>([\s\S]*)<\/workbookParts>/.exec(xml) : null;
  if (!m) return null;
  try {
    const book = JSON.parse(decodeEntities(m[1]));
    return book && typeof book === 'object' && !Array.isArray(book) ? book : null;
  } catch {
    return null;
  }
}

/** "A1:B3" → a box (zero-based), or null. */
function refBox(ref) {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(String(ref ?? '').trim());
  if (!m) return null;
  const r0 = Number(m[2]) - 1;
  const c0 = columnIndex(m[1]);
  return { r0, c0, r1: m[3] ? Number(m[4]) - 1 : r0, c1: m[3] ? columnIndex(m[3]) : c0 };
}

/**
 * The parts of an xlsx worksheet beyond values and formulas, at the file's own positions: merged cells, hidden
 * rows and columns, row heights, frozen panes, protection, data validation, links, the sheet's defined names and
 * the cells' styles (font, fill, alignment, borders, unlocked).
 */
function xlsxSheetParts(xml, styles, files, sheetPath, definedNames, sheetIndex) {
  const out = { merges: [], hiddenRows: [], hiddenCols: [], heights: new Map(), freeze: null, protect: false, valid: [], links: [], names: [], styles: new Map(), any: false };
  for (const m of findAll(xml, 'mergeCell')) { const b = refBox(attr(m, 'ref')); if (b && (b.r1 > b.r0 || b.c1 > b.c0)) out.merges.push(b); }
  for (const row of findAll(xml, 'row')) {
    const r = Number(attr(row, 'r')) - 1;
    if (!(r >= 0)) continue;
    if (attr(row, 'hidden') === '1' || attr(row, 'hidden') === 'true') out.hiddenRows.push(r);
    const ht = Number(attr(row, 'ht'));
    if ((attr(row, 'customHeight') === '1' || attr(row, 'customHeight') === 'true') && ht > 0) out.heights.set(r, Math.round(ht / 0.75));
  }
  for (const col of findAll(xml, 'col')) {
    if (attr(col, 'hidden') !== '1' && attr(col, 'hidden') !== 'true') continue;
    const min = Number(attr(col, 'min'));
    const max = Math.min(Number(attr(col, 'max')), min + 512);
    for (let c = min; c <= max; c++) out.hiddenCols.push(c - 1);
  }
  const pane = findFirst(xml, 'pane');
  if (pane && attr(pane, 'state') === 'frozen') out.freeze = { rows: Math.trunc(Number(attr(pane, 'ySplit')) || 0), cols: Math.trunc(Number(attr(pane, 'xSplit')) || 0) };
  const prot = findFirst(xml, 'sheetProtection');
  out.protect = Boolean(prot) && ['1', 'true'].includes(attr(prot, 'sheet'));
  // Data validation.
  const TYPES = { list: 'list', whole: 'whole', decimal: 'decimal', date: 'date', textLength: 'textLength', custom: 'custom' };
  const OPS = { between: 'between', notBetween: 'notBetween', equal: 'eq', notEqual: 'ne', greaterThan: 'gt', lessThan: 'lt', greaterThanOrEqual: 'ge', lessThanOrEqual: 'le' };
  const operand = (text, type) => {
    const s = String(text ?? '').trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) return type === 'date' ? excelDate(Number(s)) : s;
    if (/^".*"$/.test(s)) return s.slice(1, -1).replace(/""/g, '"');
    return s ? `=${s}` : '';
  };
  for (const v of findAll(xml, 'dataValidation')) {
    const type = TYPES[attr(v, 'type')];
    const box = refBox(String(attr(v, 'sqref') ?? '').split(/\s+/)[0]);
    if (!type || !box) continue;
    const f1 = textOf(findFirst(v, 'formula1') ?? {}).trim();
    const f2 = textOf(findFirst(v, 'formula2') ?? {}).trim();
    const rule = { type, op: OPS[attr(v, 'operator')] ?? 'between', strict: attr(v, 'errorStyle') == null || attr(v, 'errorStyle') === 'stop', noBlank: !['1', 'true'].includes(attr(v, 'allowBlank')), box };
    if (type === 'list') rule.list = /^".*"$/.test(f1) ? f1.slice(1, -1).replace(/""/g, '"') : `=${f1}`;
    else if (type === 'custom') rule.formula = `=${f1}`;
    else { rule.a = operand(f1, type); rule.b = operand(f2, type); }
    if (attr(v, 'error')) rule.msg = String(attr(v, 'error'));
    out.valid.push(rule);
  }
  // Links: external ones through the sheet's relationships, places in the file by their location.
  const relPath = sheetPath.replace(/([^/]+)$/, '_rels/$1.rels');
  const rels = Object.fromEntries(findAll(parseXml(zipText(files, relPath) ?? ''), 'Relationship').map((r) => [attr(r, 'Id'), attr(r, 'Target')]));
  for (const h of findAll(xml, 'hyperlink')) {
    const box = refBox(attr(h, 'ref'));
    const id = attr(h, 'id');
    const target = id && rels[id] ? rels[id] : attr(h, 'location');
    if (box && target) out.links.push({ r: box.r0, c: box.c0, target: String(target) });
  }
  // Defined names that belong to this sheet (or to the whole file) and point into it or hold a value.
  for (const d of definedNames) {
    const name = String(attr(d, 'name') ?? '');
    const local = attr(d, 'localSheetId');
    // The program's own hidden names (print settings, the data model's tables …) are not the user's.
    if (!name || /^_xl(nm|cn|pm|_)?\./i.test(name) || (local != null && Number(local) !== sheetIndex)) continue;
    const body = textOf(d).trim();
    const bang = body.lastIndexOf('!');
    const box = refBox(bang >= 0 ? body.slice(bang + 1) : body);
    if (box) out.names.push({ name, box });
    else if (bang < 0 && body) out.names.push({ name, value: body });
  }
  // Outline levels, sparklines, pictures and shapes, print area and titles.
  const levels = (nodes, key) => new Map(nodes.flatMap((n) => { const lv = Number(attr(n, 'outlineLevel')) || 0; if (!lv) return []; if (key === 'r') return [[Number(attr(n, 'r')) - 1, lv]]; const out = []; for (let c = Number(attr(n, 'min')); c <= Math.min(Number(attr(n, 'max')), Number(attr(n, 'min')) + 512); c++) out.push([c - 1, lv]); return out; }));
  out.outline = { rows: groupsFromLevels(levels(findAll(xml, 'row'), 'r')), cols: groupsFromLevels(levels(findAll(xml, 'col'), 'c')) };
  out.sparks = readSparklines(xml);
  out.objects = readDrawing(files, sheetPath, zipText);
  // Tables (Insert › Table): the table parts the sheet's relationships point to.
  out.tables = findAll(parseXml(zipText(files, relPath) ?? ''), 'Relationship').filter((r) => /\/table$/.test(String(attr(r, 'Type') ?? ''))).map((r) => {
    const target = String(attr(r, 'Target') ?? '');
    const path = target.startsWith('/') ? target.slice(1) : `${sheetPath.replace(/[^/]+$/, '')}${target}`.replace(/[^/]+\/\.\.\//g, '');
    const text = zipText(files, path);
    return text ? tableFromXml(text) : null;
  }).filter(Boolean);
  Object.assign(out, readPrintNames(definedNames, sheetIndex));
  // Page setup and manual breaks; notes and comment threads.
  Object.assign(out, readPageSetup(xml));
  Object.assign(out, readComments(files, sheetPath, zipText));
  out.styles = xlsxCellStyles(xml, styles);
  out.any = Boolean(out.tables.length || out.outline.rows.length || out.outline.cols.length || out.sparks.length || out.objects.length || out.printArea || out.printTitles ||out.merges.length || out.hiddenRows.length || out.hiddenCols.length || out.heights.size || (out.freeze && !(out.freeze.rows === 1 && !out.freeze.cols))
    || out.protect || out.valid.length || out.links.length || out.names.length || out.styles.size || out.pageSetup || out.pageBreaks || Object.keys(out.notes).length || Object.keys(out.threads).length);
  return out;
}

/** The sheet parts moved to the data window's sheet (rows by `dr`, columns by `dc`), inside `cols` columns. */
function placeSheetParts(parts, dr, dc, cols) {
  const out = {};
  const move = (b) => ({ r0: b.r0 + dr, r1: b.r1 + dr, c0: b.c0 + dc, c1: b.c1 + dc });
  const fits = (b) => b.r0 >= 0 && b.c0 >= 0 && b.c0 < cols;
  const merges = parts.merges.map(move).filter(fits).map((b) => ({ ...b, c1: Math.min(b.c1, cols - 1) })).filter((b) => b.r1 > b.r0 || b.c1 > b.c0);
  if (merges.length) out.merges = merges;
  const hiddenRows = Object.fromEntries(parts.hiddenRows.map((r) => r + dr).filter((r) => r >= 0).map((r) => [r, true]));
  if (Object.keys(hiddenRows).length) out.hiddenRows = hiddenRows;
  const hiddenCols = Object.fromEntries(parts.hiddenCols.map((c) => c + dc).filter((c) => c >= 0 && c < cols).map((c) => [c, true]));
  if (Object.keys(hiddenCols).length) out.hiddenCols = hiddenCols;
  const heights = Object.fromEntries([...parts.heights].map(([r, h]) => [r + dr, h]).filter(([r]) => r >= 0));
  if (Object.keys(heights).length) out.heights = heights;
  // The header row frozen is the program's default; anything else is kept.
  if (parts.freeze) {
    const rows = Math.max(0, parts.freeze.rows + dr);
    const fc = Math.max(0, parts.freeze.cols + dc);
    if (rows !== 1 || fc) out.freeze = { rows, cols: fc };
  }
  if (parts.protect) out.protect = { on: true };
  const valid = parts.valid.map((v) => ({ ...v, box: move(v.box) })).filter((v) => fits(v.box)).map((v) => ({ ...v, box: { ...v.box, r0: Math.max(0, v.box.r0), c1: Math.min(v.box.c1, cols - 1) } }));
  if (valid.length) out.valid = valid;
  const links = Object.fromEntries(parts.links.map((l) => [l.r + dr, l.c + dc, l.target]).filter(([r, c]) => r >= 0 && c >= 0 && c < cols).map(([r, c, target]) => [`${r},${c}`, target]));
  if (Object.keys(links).length) out.links = links;
  const ref = (b) => (b.r0 === b.r1 && b.c0 === b.c1 ? `${columnLetter(b.c0)}${b.r0 + 1}` : `${columnLetter(b.c0)}${b.r0 + 1}:${columnLetter(b.c1)}${b.r1 + 1}`);
  const names = Object.fromEntries(parts.names.map((n) => (n.value != null ? [n.name, n.value] : fits(move(n.box)) ? [n.name, ref(move(n.box))] : null)).filter(Boolean));
  if (Object.keys(names).length) out.names = names;
  const span = ([a, b], d) => (b + d >= 0 ? [Math.max(0, a + d), b + d] : null);
  const rowsG = (parts.outline?.rows ?? []).map((g) => span(g, dr)).filter(Boolean);
  const colsG = (parts.outline?.cols ?? []).map((g) => span(g, dc)).filter((g) => g && g[0] < cols);
  if (rowsG.length || colsG.length) out.outline = { ...(rowsG.length ? { rows: rowsG } : {}), ...(colsG.length ? { cols: colsG } : {}) };
  if (parts.calc) out.calc = { ...parts.calc };
  // Sparklines: their source moved like the cells when it is on this sheet (no sheet name, or this one's).
  const sparks = {};
  for (const sp of parts.sparks ?? []) {
    const r = sp.r + dr;
    const c = sp.c + dc;
    if (r < 0 || c < 0) continue;
    const bang = sp.src.lastIndexOf('!');
    const b = /^\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?$/i.test(sp.src.slice(bang + 1)) ? refBox(sp.src.slice(bang + 1).replace(/\$/g, '')) : null;
    const own = bang < 0 || sp.src.slice(0, bang).replace(/^'|'$/g, '') === parts.sheetName;
    sparks[`${r},${c}`] = { src: b && own ? ref(move(b)) : sp.src, type: sp.type, ...(sp.color ? { color: sp.color } : {}) };
  }
  if (Object.keys(sparks).length) out.sparks = sparks;
  const tables = (parts.tables ?? []).map((t) => ({ ...t, ...move(t) })).filter((t) => fits(t) && t.r1 > t.r0).map((t) => ({ ...t, c1: Math.min(t.c1, cols - 1) }));
  if (tables.length) out.tables = tables;
  const objects = (parts.objects ?? []).map((o, k) => ({ id: `x${k + 1}`, ...o, r: Math.max(0, o.r + dr), c: Math.max(0, o.c + dc) }));
  if (objects.length) out.objects = objects;
  if (parts.printArea) { const b = move(parts.printArea); if (b.r1 >= 0 && b.c1 >= 0) out.printArea = { r0: Math.max(0, b.r0), c0: Math.max(0, b.c0), r1: b.r1, c1: b.c1 }; }
  if (parts.pageSetup) out.pageSetup = { ...parts.pageSetup };
  if (parts.pageBreaks) {
    const rows = parts.pageBreaks.rows.map((r) => r + dr).filter((r) => r > 0);
    const cl = parts.pageBreaks.cols.map((c) => c + dc).filter((c) => c > 0 && c < cols);
    if (rows.length || cl.length) out.pageBreaks = { rows, cols: cl };
  }
  const shiftKeys = (obj) => Object.fromEntries(Object.entries(obj ?? {}).map(([k, v]) => { const [r, c] = k.split(',').map(Number); return [r + dr, c + dc, v]; }).filter(([r, c]) => r >= 0 && c >= 0 && c < cols).map(([r, c, v]) => [`${r},${c}`, v]));
  const notes = shiftKeys(parts.notes);
  if (Object.keys(notes).length) out.notes = notes;
  const threads = shiftKeys(parts.threads);
  if (Object.keys(threads).length) out.threads = threads;
  if (parts.printTitles) {
    const t = { rows: parts.printTitles.rows ? span(parts.printTitles.rows, dr) : null, cols: parts.printTitles.cols ? span(parts.printTitles.cols, dc) : null };
    if (t.rows || t.cols) out.printTitles = t;
  }
  return out;
}

/** Each styled cell's format in the program's terms (b, i, u, s, fs, ff, color, fill, align, va, ind, wrap, bd, bw, unlocked). */
function xlsxCellStyles(xml, styles) {
  const rgb = (el) => { const v = el ? String(attr(el, 'rgb') ?? '') : ''; return /^[0-9a-f]{8}$/i.test(v) ? `#${v.slice(2).toLowerCase()}` : /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : null; };
  const on = (el, name) => { const x = findFirst(el, name); return Boolean(x) && !['0', 'false', 'none'].includes(String(attr(x, 'val') ?? '1')); };
  const fontsEl = findFirst(styles, 'fonts');
  const fonts = fontsEl ? childrenNamed(fontsEl, 'font') : [];
  const baseFont = fonts[0];
  const baseSize = Number(attr(findFirst(baseFont ?? {}, 'sz') ?? {}, 'val')) || 11;
  const baseName = String(attr(findFirst(baseFont ?? {}, 'name') ?? {}, 'val') ?? 'Calibri');
  const fillsEl = findFirst(styles, 'fills');
  const fills = fillsEl ? childrenNamed(fillsEl, 'fill') : [];
  const bordersEl = findFirst(styles, 'borders');
  const borders = bordersEl ? childrenNamed(bordersEl, 'border') : [];
  const xfsEl = findFirst(styles, 'cellXfs');
  const xfs = xfsEl ? childrenNamed(xfsEl, 'xf') : [];
  const cache = new Map();
  const formatOf = (id) => {
    if (cache.has(id)) return cache.get(id);
    const xf = xfs[id];
    const f = {};
    if (xf) {
      const font = fonts[Number(attr(xf, 'fontId') ?? 0)];
      if (font && Number(attr(xf, 'fontId') ?? 0) !== 0) {
        if (on(font, 'b')) f.b = true;
        if (on(font, 'i')) f.i = true;
        if (on(font, 'u')) { if (/double/i.test(String(attr(findFirst(font, 'u'), 'val') ?? ''))) f.u2 = true; else f.u = true; }
        const va = String(attr(findFirst(font, 'vertAlign') ?? {}, 'val') ?? '');
        if (va === 'superscript') f.sup = true; else if (va === 'subscript') f.sub = true;
        if (on(font, 'strike')) f.s = true;
        const size = Number(attr(findFirst(font, 'sz') ?? {}, 'val'));
        if (size > 0 && size !== baseSize) f.fs = size;
        const name = attr(findFirst(font, 'name') ?? {}, 'val');
        if (name && name !== baseName) f.ff = String(name);
        const color = rgb(findFirst(font, 'color'));
        if (color && color !== '#000000') f.color = color;
      }
      const pattern = findFirst(fills[Number(attr(xf, 'fillId') ?? 0)] ?? {}, 'patternFill');
      if (pattern && attr(pattern, 'patternType') === 'solid') { const fill = rgb(findFirst(pattern, 'fgColor')); if (fill) f.fill = fill; }
      const border = borders[Number(attr(xf, 'borderId') ?? 0)];
      if (border && Number(attr(xf, 'borderId') ?? 0) !== 0) {
        const sides = [['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right']].filter(([, n]) => { const el = findFirst(border, n); return el && attr(el, 'style') && attr(el, 'style') !== 'none'; });
        if (sides.length) {
          f.bd = sides.map(([k]) => k).join('');
          const bottom = String(attr(findFirst(border, 'bottom') ?? {}, 'style') ?? '');
          if (/medium|thick/.test(bottom)) f.bw = 2;
        }
      }
      const al = findFirst(xf, 'alignment');
      if (al) {
        const h = attr(al, 'horizontal');
        if (['left', 'center', 'right', 'justify', 'distributed'].includes(h)) f.align = h;
        const v = { top: 'top', center: 'middle', bottom: 'bottom' }[attr(al, 'vertical')];
        if (v && v !== 'bottom') f.va = v;
        const indent = Number(attr(al, 'indent'));
        if (indent > 0) { f.ind = Math.min(15, Math.round(indent)); if (f.align === 'left') delete f.align; }
        if (['1', 'true'].includes(attr(al, 'wrapText'))) f.wrap = true;
        if (['1', 'true'].includes(attr(al, 'shrinkToFit'))) f.shrink = true;
      }
      const pr = findFirst(xf, 'protection');
      if (pr && ['0', 'false'].includes(attr(pr, 'locked'))) f.unlocked = true;
      if (pr && ['1', 'true'].includes(attr(pr, 'hidden'))) f.fhidden = true;
    }
    const value = Object.keys(f).length ? f : null;
    cache.set(id, value);
    return value;
  };
  const out = new Map();
  for (const row of findAll(xml, 'row')) {
    const r = Number(attr(row, 'r')) - 1;
    let next = 0;
    for (const c of childrenNamed(row, 'c')) {
      const ref = attr(c, 'r');
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      const id = Number(attr(c, 's') ?? 0);
      if (!(r >= 0) || !id) continue;
      const f = formatOf(id);
      if (f) out.set(`${r},${col}`, f);
    }
  }
  return out;
}

/** "BC12" → 54 (zero-based column). */
function columnIndex(ref) {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Style indices (cellXfs) whose number format is a date. */
function xlsxDateStyles(styles) {
  const custom = new Map(findAll(styles, 'numFmt').map((f) => [Number(attr(f, 'numFmtId')), String(attr(f, 'formatCode') ?? '')]));
  const isDate = (id) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (custom.has(id) && /[ymd]/i.test(custom.get(id).replace(/"[^"]*"|\[[^\]]*\]/g, '')) && !/0\.0|#/.test(custom.get(id)));
  const xfs = findFirst(styles, 'cellXfs');
  const out = new Set();
  childrenNamed(xfs ?? {}, 'xf').forEach((xf, i) => { if (isDate(Number(attr(xf, 'numFmtId') ?? 0))) out.add(i); });
  return out;
}

/** Number format codes of the cell styles that have one (not General): style index → code. */
function xlsxNumberFormats(styles) {
  const custom = new Map(findAll(styles, 'numFmt').map((f) => [Number(attr(f, 'numFmtId')), String(attr(f, 'formatCode') ?? '')]));
  const xfs = findFirst(styles, 'cellXfs');
  const out = new Map();
  childrenNamed(xfs ?? {}, 'xf').forEach((xf, i) => {
    const id = Number(attr(xf, 'numFmtId') ?? 0);
    const code = custom.get(id) ?? BUILTIN_FORMATS[id];
    if (id && code && !/^general$/i.test(code) && code !== '@') out.set(i, code);
  });
  return out;
}

/** A spreadsheet serial date as "YYYY-MM-DD" (with the time when it has one). */
export function excelDate(serial) {
  const ms = Math.round((serial - 25569) * 86400000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return serial;
  const iso = d.toISOString();
  return serial % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

/** .xls (97-2003) (.xls): the chosen sheet's values (hidden sheets left out); leading empty rows and columns go. */
export function parseXls(bytes, { sheet = 0, ...options } = {}) {
  const book = readXls(bytes, { toDate: (n, date1904) => excelDate(date1904 ? n + 1462 : n) });
  const visible = book.sheets.filter((x) => !x.hidden);
  const list = visible.length ? visible : book.sheets;
  const index = Math.max(0, Math.min(list.length - 1, Number(sheet) || 0));
  return { table: fromMatrix(trimMatrix(list[index].rows), options), sheets: list.map((x) => x.name), sheet: index, extras: null };
}

/** Rows without the empty rows above and the empty columns left of the table (a table placed at C3). */
function trimMatrix(dense) {
  const rows = dense.map((r) => r ?? []);
  while (rows.length && !rows[0].some((v) => v != null && v !== '')) rows.shift();
  const left = minOf(rows.map((r) => { const i = r.findIndex((v) => v != null && v !== ''); return i < 0 ? Infinity : i; }));
  return Number.isFinite(left) && left > 0 ? rows.map((r) => r.slice(left)) : rows;
}

/** OpenDocument spreadsheet (.ods): the chosen sheet; repeated rows and cells expanded (capped). */
export async function parseOds(bytes, { sheet = 0, ...options } = {}) {
  const files = await readZip(bytes);
  const content = parseXml(zipText(files, 'content.xml') ?? '');
  const tables = findAll(content, 'table').filter((t) => /table/.test(t.name));
  if (!tables.length) throw new Error('import.noSheets');
  const index = Math.max(0, Math.min(tables.length - 1, Number(sheet) || 0));
  const rows = [];
  for (const row of findAll(tables[index], 'table-row')) {
    const cells = [];
    for (const cell of (row.children ?? []).filter((c) => c.name && /table-cell$/.test(localName(c.name)))) {
      const repeat = Math.min(256, Number(attr(cell, 'number-columns-repeated') ?? 1));
      const type = attr(cell, 'value-type');
      const value = type === 'float' || type === 'percentage' || type === 'currency' ? Number(attr(cell, 'value'))
        : type === 'date' ? String(attr(cell, 'date-value') ?? '').slice(0, 10)
          : findAll(cell, 'p').map(textOf).join('\n') || null;
      for (let i = 0; i < repeat; i++) cells.push(value);
    }
    while (cells.length && (cells[cells.length - 1] == null || cells[cells.length - 1] === '')) cells.pop();
    const repeat = Math.min(1000, Number(attr(row, 'number-rows-repeated') ?? 1));
    for (let i = 0; i < repeat; i++) rows.push([...cells]);
  }
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return { table: fromMatrix(rows, options), sheets: tables.map((t) => attr(t, 'name') ?? 'Sheet'), sheet: index };
}

// ───────────────────────── markup

/** The tables of an HTML page: [{ name, rows }] (caption or "Table n"). */
/**
 * What a paste brings, from the clipboard's text and HTML: a table copied from a web page or a document — HTML with
 * a table whose plain text has no tabs — becomes tab-separated rows; otherwise the plain text as it is.
 */
export function clipboardText(plain = '', html = '') {
  const text = String(plain ?? '');
  if (html && /<table/i.test(html) && !text.includes('\t')) {
    const [first] = htmlTables(String(html));
    if (first?.rows.length) return first.rows.map((row) => row.map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\r\n');
  }
  return text;
}

/** Cells as an HTML table (what spreadsheets and documents take from the clipboard along with the text). */
export function clipboardHtml(rows) {
  const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<table>${rows.map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</table>`;
}

export function htmlTables(html) {
  const root = parseXml(html, { html: true });
  return findAll(root, 'table').map((table, i) => {
    const rows = findAll(table, 'tr').filter((tr) => {
      // Rows of nested tables belong to those.
      let owner = null;
      const find = (node, current) => { for (const c of node.children ?? []) { if (c === tr) { owner = current; return; } if (c.name) find(c, c.name === 'table' ? c : current); } };
      find(table, table);
      return owner === table;
    }).map((tr) => {
      const out = [];
      for (const cell of (tr.children ?? []).filter((c) => c.name === 'td' || c.name === 'th')) {
        const span = Math.min(50, Number(cell.attrs.colspan ?? 1) || 1);
        const text = textOf(cell);
        for (let k = 0; k < span; k++) out.push(text);
      }
      return out;
    }).filter((r) => r.length);
    const caption = findFirst(table, 'caption');
    return { name: caption ? textOf(caption) : `Table ${i + 1}`, rows };
  }).filter((t) => t.rows.length);
}

/** Markdown pipe tables: [{ name, rows }] (the heading above names each). */
export function markdownTables(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let heading = '';
  for (let i = 0; i < lines.length; i++) {
    const h = /^#{1,6}\s+(.*)$/.exec(lines[i]);
    if (h) { heading = h[1].trim(); continue; }
    if (!/\|/.test(lines[i]) || !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) continue;
    const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|').replace(/^\*\*(.*)\*\*$/, '$1'));
    const rows = [cells(lines[i])];
    let j = i + 2;
    for (; j < lines.length && /\|/.test(lines[j]) && lines[j].trim(); j++) rows.push(cells(lines[j]));
    out.push({ name: heading || `Table ${out.length + 1}`, rows });
    i = j - 1;
  }
  return out;
}

/**
 * XML records: the element whose children repeat most (rows), each child's attributes and child elements (or
 * its text) as columns. <row><name>A</name><value>3</value></row> and <item name="A" value="3"/> both work.
 */
export function xmlRecords(text) {
  const root = parseXml(text);
  let best = null;
  const visit = (node) => {
    const kids = (node.children ?? []).filter((c) => c.name);
    const counts = new Map();
    for (const k of kids) counts.set(k.name, (counts.get(k.name) ?? 0) + 1);
    for (const [name, count] of counts) if (count >= 2 && (!best || count > best.count)) best = { node, name, count };
    kids.forEach(visit);
  };
  visit(root);
  if (!best) throw new Error('import.xmlShape');
  const records = (best.node.children ?? []).filter((c) => c.name === best.name).map((record) => {
    const out = { ...record.attrs };
    for (const child of (record.children ?? []).filter((c) => c.name)) out[localName(child.name)] = textOf(child);
    if (!Object.keys(out).length) out[localName(record.name)] = textOf(record);
    return out;
  });
  const names = [];
  for (const r of records) for (const k of Object.keys(r)) if (!names.includes(k)) names.push(k);
  return { name: best.name, rows: [names, ...records.map((r) => names.map((n) => r[n] ?? null))] };
}

// ───────────────────────── one entry point

/**
 * Reads a data file. Returns { format, table, sheets?, sheet?, delimiter?, chart? (for .mychart: the saved document) }.
 * options: { header, delimiter, encoding, decimal, sheet, maxRows }.
 */
export async function importData(bytes, name = '', options = {}) {
  const format = options.format ?? detectFormat(name, bytes);
  const opts = { header: options.header ?? 'auto', decimal: options.decimal ?? 'auto', maxRows: options.maxRows ?? Infinity };
  const text = () => decodeText(bytes, options.encoding ?? 'auto');
  switch (format) {
    case 'mychart': {
      const doc = JSON.parse(text());
      if (!doc || doc.format !== 'mychart' || !doc.data) throw new Error('import.notChart');
      return { format, document: doc, table: doc.data };
    }
    case 'json': return { format, table: parseJsonData(JSON.parse(text()), opts) };
    case 'xlsx': return { format, ...(await parseXlsx(bytes, { ...opts, sheet: options.sheet })) };
    case 'xls': return { format, ...parseXls(bytes, { ...opts, sheet: options.sheet }) };
    case 'ods': return { format, ...(await parseOds(bytes, { ...opts, sheet: options.sheet })) };
    case 'html': {
      const tables = htmlTables(text());
      if (!tables.length) throw new Error('import.noTables');
      const index = Math.max(0, Math.min(tables.length - 1, Number(options.sheet) || 0));
      return { format, table: fromMatrix(tables[index].rows, opts), sheets: tables.map((t) => t.name), sheet: index };
    }
    case 'markdown': {
      const tables = markdownTables(text());
      if (!tables.length) throw new Error('import.noTables');
      const index = Math.max(0, Math.min(tables.length - 1, Number(options.sheet) || 0));
      return { format, table: fromMatrix(tables[index].rows, { ...opts, header: opts.header === 'auto' ? 'yes' : opts.header }), sheets: tables.map((t) => t.name), sheet: index };
    }
    case 'xml': {
      const records = xmlRecords(text());
      return { format, table: fromMatrix(records.rows, { ...opts, header: 'yes' }) };
    }
    case 'tsv': return { format, ...parseDelimited(text(), { ...opts, delimiter: '\t' }) };
    default: return { format: format === 'text' ? 'text' : 'csv', ...parseDelimited(text(), { ...opts, delimiter: options.delimiter ?? 'auto' }) };
  }
}

/**
 * Every sheet of a workbook (xlsx, xls, ods) or every table of an HTML / Markdown page: [{ name, table, extras }],
 * the empty ones left out; null for a file of one table. `first` is a result of importData already read.
 */
export async function importSheets(bytes, name = '', options = {}, first = null) {
  const done = first ?? (await importData(bytes, name, options));
  if (!Array.isArray(done.sheets) || done.sheets.length < 2) return null;
  const out = [];
  for (let i = 0; i < done.sheets.length; i++) {
    const r = i === (done.sheet ?? 0) ? done : await importData(bytes, name, { ...options, format: done.format, sheet: i });
    const empty = !r.table.rows.length && r.table.columns.every((c) => !String(c.name ?? '').trim() || /^[A-Z]{1,3}$/.test(c.name));
    if (!empty) out.push({ name: done.sheets[i], table: r.table, extras: r.extras ?? null, color: done.sheetMeta?.[i]?.color ?? null, hidden: Boolean(done.sheetMeta?.[i]?.hidden) });
  }
  return out.length ? out : null;
}

/** A table from pasted text: tab-separated (spreadsheets), else CSV / Markdown / HTML / JSON as it looks. */
export async function importPasted(text, options = {}) {
  const s = String(text ?? '').trim();
  if (!s) throw new Error('import.empty');
  if (/^[[{]/.test(s)) { try { return importData(s, 'clip.json', options); } catch { /* not JSON */ } }
  if (/<table/i.test(s)) return importData(s, 'clip.html', options);
  if (/^\|.*\|\s*\n\s*\|?\s*:?-{2,}/m.test(s)) return importData(s, 'clip.md', options);
  if (s.includes('\t')) return importData(s, 'clip.tsv', options);
  return importData(s, 'clip.csv', options);
}
