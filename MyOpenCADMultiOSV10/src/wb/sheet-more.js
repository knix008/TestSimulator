// More spreadsheet commands: merging and splitting cells, text and background colours, borders, vertical
// alignment, filling a range down or right (relative references follow), XLSX import and export, binding an
// object's property to a cell, configuration tables (a row of a table chosen by name drives the aliases) and the
// grid zoom. Merges, borders and vertical alignment live in the cells' style (colspan, rowspan, border, valign).
import { zipSync, unzipSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { colIndex, colName } from '../core/expr.js';
import { formatNumber } from '../core/units.js';
import { defineCommand } from './registry.js';
import {
  SHEET_TYPE, setStyle, splitCell, cellName, cellsInRange, asCell, sheetFocus, evaluateSheet,
} from './spreadsheet.js';

const T = (app, ko, en) => (app.lang?.() === 'ko' ? ko : en);
const sheetObj = (doc, sheet) => {
  const obj = typeof sheet === 'string' ? doc.get(sheet) : sheet;
  if (!obj || obj.type !== SHEET_TYPE) throw Object.assign(new Error(`no spreadsheet ${sheet}`), { code: 'sheet.none' });
  return obj;
};
const clone = (v) => JSON.parse(JSON.stringify(v ?? {}));
const isFormula = (s) => typeof s === 'string' && s.trim().startsWith('=');

/** The rectangle a list of cells covers: { c0, c1, r0, r1 } (columns 0-based, rows 1-based). */
export function rectOf(list) {
  const ps = [].concat(list).map(splitCell).filter(Boolean);
  if (!ps.length) return null;
  return { c0: Math.min(...ps.map((p) => p.col)), c1: Math.max(...ps.map((p) => p.col)), r0: Math.min(...ps.map((p) => p.row)), r1: Math.max(...ps.map((p) => p.row)) };
}

// ───────────────────────── merging

/** Merges the rectangle of `list` into its top-left cell (the others are hidden; their contents stay). */
export function mergeCells(doc, sheet, list) {
  const r = rectOf(list);
  if (!r || (r.c0 === r.c1 && r.r0 === r.r1)) throw Object.assign(new Error('select two or more cells to merge'), { code: 'sheet.mergeOne' });
  const inside = cellsInRange(cellName(r.c0, r.r0), cellName(r.c1, r.r1));
  splitCells(doc, sheet, inside, { quiet: true });
  setStyle(doc, sheet, [cellName(r.c0, r.r0)], { colspan: r.c1 - r.c0 + 1 > 1 ? r.c1 - r.c0 + 1 : null, rowspan: r.r1 - r.r0 + 1 > 1 ? r.r1 - r.r0 + 1 : null });
}

/** Splits every merged cell among (or covering) `list`. */
export function splitCells(doc, sheet, list, { quiet = false } = {}) {
  const obj = sheetObj(doc, sheet);
  const owners = new Set();
  const cover = coveredCells(obj.props.Cells);
  for (const c of [].concat(list)) {
    const s = obj.props.Cells?.[c]?.style;
    if (s?.colspan || s?.rowspan) owners.add(c);
    if (cover.has(c)) owners.add(cover.get(c));
  }
  if (owners.size) setStyle(doc, sheet, [...owners], { colspan: null, rowspan: null });
  else if (!quiet) throw Object.assign(new Error('no merged cells there'), { code: 'sheet.noMerge' });
}

/** Cells hidden by merges: Map(covered cell → owner cell). */
export function coveredCells(cells) {
  const out = new Map();
  for (const [k, c] of Object.entries(cells ?? {})) {
    const cs = c?.style?.colspan ?? 1; const rs = c?.style?.rowspan ?? 1;
    if (cs <= 1 && rs <= 1) continue;
    const p = splitCell(k);
    for (let r = p.row; r < p.row + rs; r++) for (let col = p.col; col < p.col + cs; col++) if (r !== p.row || col !== p.col) out.set(cellName(col, r), k);
  }
  return out;
}

// ───────────────────────── borders

export const BORDER_MODES = ['all', 'outline', 'top', 'bottom', 'left', 'right', 'none'];

/** Borders: 'all' (every side of every cell), 'outline' (the rectangle's edge), one side of the edge, or 'none'. */
export function setBorders(doc, sheet, list, mode) {
  const obj = sheetObj(doc, sheet);
  const r = rectOf(list);
  if (!r) return;
  const cells = clone(obj.props.Cells);
  for (const cell of cellsInRange(cellName(r.c0, r.r0), cellName(r.c1, r.r1))) {
    const p = splitCell(cell);
    const old = new Set(String(cells[cell]?.style?.border ?? ''));
    const edge = { t: p.row === r.r0, b: p.row === r.r1, l: p.col === r.c0, r: p.col === r.c1 };
    let sides;
    if (mode === 'none') sides = new Set();
    else if (mode === 'all') sides = new Set('tblr');
    else if (mode === 'outline') { sides = old; for (const k of 'tblr') if (edge[k]) sides.add(k); }
    else { const k = mode[0]; sides = old; if (edge[k]) sides.add(k); }
    const text = [...'tblr'].filter((k) => sides.has(k)).join('');
    const next = { content: '', ...(cells[cell] ?? {}) };
    const style = { ...(next.style ?? {}) };
    if (text) style.border = text; else delete style.border;
    if (Object.keys(style).length) next.style = style; else delete next.style;
    if ((next.content ?? '') === '' && !next.alias && !next.style) delete cells[cell]; else cells[cell] = next;
  }
  doc.setProp(obj.name, 'Cells', cells);
}

// ───────────────────────── fill down / right

/** A formula moved by (dc, dr): references without "$" follow, "$A$1" stays; string literals are left alone. */
export function shiftFormula(text, dc, dr) {
  const parts = String(text).split(/("[^"]*"|<<[^>]*>>)/);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(/(?<![A-Za-z0-9_])(\$?)([A-Z]{1,3})(\$?)(\d{1,5})(?![A-Za-z0-9_(])/g, (all, d1, c, d2, r) => {
      const col = d1 ? colIndex(c) : colIndex(c) + dc; const row = d2 ? Number(r) : Number(r) + dr;
      if (col < 0 || row < 1) return '#REF';
      return `${d1}${colName(col)}${d2}${row}`;
    });
  }
  return parts.join('');
}

/** Copies the first row (down) or column (right) of the selection over the rest of it. */
export function fillCells(doc, sheet, list, direction = 'down') {
  const obj = sheetObj(doc, sheet);
  const r = rectOf(list);
  if (!r) return;
  const cells = clone(obj.props.Cells);
  for (let row = r.r0; row <= r.r1; row++) {
    for (let col = r.c0; col <= r.c1; col++) {
      const src = direction === 'down' ? cellName(col, r.r0) : cellName(r.c0, row);
      const dst = cellName(col, row);
      if (src === dst) continue;
      const s = cells[src];
      const dc = direction === 'down' ? 0 : col - r.c0; const dr = direction === 'down' ? row - r.r0 : 0;
      if (!s) { if (cells[dst]) { delete cells[dst].content; if (!cells[dst].alias && !cells[dst].style) delete cells[dst]; else cells[dst].content = ''; } continue; }
      const next = { ...(cells[dst] ?? {}), content: isFormula(s.content) ? shiftFormula(s.content, dc, dr) : s.content ?? '' };
      if (s.style) { const st = { ...s.style }; delete st.colspan; delete st.rowspan; if (Object.keys(st).length) next.style = st; }
      cells[dst] = next;
    }
  }
  doc.setProp(obj.name, 'Cells', cells);
}

// ───────────────────────── configuration tables

/** A configuration table: the top-left cell holds the active variant, the first row names the parameters (each
 *  becomes the alias of the active row's cell in its column), the first column names the variants. */
export function configurationTable(cells, range) {
  const [a, b] = String(range).split(':').map(asCell);
  const r = rectOf([a, b ?? a]);
  if (!r || r.c1 <= r.c0 || r.r1 <= r.r0) throw Object.assign(new Error('a configuration table needs a header row, a name column and one variant'), { code: 'sheet.badConfig' });
  const text = (c) => String(cells?.[c]?.content ?? '').trim();
  const params = []; const variants = [];
  for (let c = r.c0 + 1; c <= r.c1; c++) { const n = text(cellName(c, r.r0)); if (n) params.push({ col: c, alias: n }); }
  for (let row = r.r0 + 1; row <= r.r1; row++) { const n = text(cellName(r.c0, row)); if (n) variants.push({ name: n, row }); }
  return { rect: r, params, variants, active: text(cellName(r.c0, r.r0)) };
}

/** Makes `variant` the active row: its cells get the parameter aliases (Sheet.width reads the active value). */
export function setConfiguration(doc, sheet, range, variant) {
  const obj = sheetObj(doc, sheet);
  const t = configurationTable(obj.props.Cells, range);
  const v = t.variants.find((x) => x.name === variant);
  if (!v) throw Object.assign(new Error(`no variant ${variant}`), { code: 'sheet.noVariant' });
  const cells = clone(obj.props.Cells);
  for (const { col, alias } of t.params) {
    for (const [k, c] of Object.entries(cells)) if (c.alias === alias) { delete c.alias; if ((c.content ?? '') === '' && !c.style) delete cells[k]; }
    const at = cellName(col, v.row);
    cells[at] = { content: '', ...(cells[at] ?? {}), alias };
  }
  const head = cellName(t.rect.c0, t.rect.r0);
  cells[head] = { ...(cells[head] ?? {}), content: variant };
  doc.setProp(obj.name, 'Cells', cells);
  return t.params.map((p) => p.alias);
}

// ───────────────────────── property binding

/** Binds `object.prop` to a cell: the property's expression becomes Sheet.alias (or Sheet.A1). */
export function bindProperty(doc, sheet, cell, objName, prop) {
  const obj = sheetObj(doc, sheet);
  const c = asCell(cell);
  if (!c) throw Object.assign(new Error(`not a cell: ${cell}`), { code: 'sheet.badCell' });
  if (!doc.get(objName)) throw Object.assign(new Error(`no object ${objName}`), { code: 'sheet.noObject' });
  const ref = obj.props.Cells?.[c]?.alias ?? c;
  doc.setExpression(objName, prop, `${obj.name}.${ref}`);
  return `${obj.name}.${ref}`;
}

// ───────────────────────── XLSX

const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlUnescape = (s) => String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
  + '</styleSheet>';

/** An XLSX workbook (bytes) of one sheet: values, formulas (with their computed values), bold, merges, widths. */
export function writeXlsx(cells, { values = {}, widths = {}, name = 'Sheet1' } = {}) {
  const rows = new Map();
  for (const [k, c] of Object.entries(cells ?? {})) {
    const p = splitCell(k);
    if (!p) continue;
    if (!rows.has(p.row)) rows.set(p.row, []);
    rows.get(p.row).push({ k, p, c });
  }
  const body = [...rows.keys()].sort((a, b) => a - b).map((r) => {
    const cs = rows.get(r).sort((a, b) => a.p.col - b.p.col).map(({ k, c }) => {
      const s = c.style?.bold ? ' s="1"' : '';
      const content = c.content ?? '';
      const v = values[k];
      if (isFormula(content)) {
        const f = `<f>${xmlEscape(content.trim().slice(1))}</f>`;
        if (typeof v === 'number') return `<c r="${k}"${s}>${f}<v>${v}</v></c>`;
        return `<c r="${k}"${s} t="str">${f}<v>${xmlEscape(v ?? '')}</v></c>`;
      }
      if (content === '') return s ? `<c r="${k}"${s}/>` : '';
      if (typeof v === 'number' && /^[-+]?(\d|\.\d)[\d.eE+-]*$/.test(content.trim())) return `<c r="${k}"${s}><v>${v}</v></c>`;
      return `<c r="${k}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(content.startsWith("'") ? content.slice(1) : content)}</t></is></c>`;
    }).join('');
    return `<row r="${r}">${cs}</row>`;
  }).join('');
  const merges = [];
  for (const [k, c] of Object.entries(cells ?? {})) {
    const cs = c?.style?.colspan ?? 1; const rs = c?.style?.rowspan ?? 1;
    if (cs > 1 || rs > 1) { const p = splitCell(k); merges.push(`<mergeCell ref="${k}:${cellName(p.col + cs - 1, p.row + rs - 1)}"/>`); }
  }
  const cols = Object.entries(widths ?? {}).map(([c, w]) => { const i = colIndex(c) + 1; return `<col min="${i}" max="${i}" width="${formatNumber(w / 7, 2)}" customWidth="1"/>`; });
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + (cols.length ? `<cols>${cols.join('')}</cols>` : '') + `<sheetData>${body}</sheetData>`
    + (merges.length ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : '') + '</worksheet>';
  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + `<sheets><sheet name="${xmlEscape(String(name).slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet,
    'xl/styles.xml': STYLES_XML,
  };
  const zip = {};
  for (const [k, v] of Object.entries(files)) zip[k] = strToU8(v);
  return zipSync(zip, { level: 6 });
}

const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? xmlUnescape(m[1]) : null; };
const textOf = (xml) => [...String(xml).matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => xmlUnescape(m[1])).join('');

/** The first worksheet of an XLSX workbook as cells (formulas start with "="), plus merges and column widths. */
export function readXlsx(bytes) {
  const files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const read = (p) => (files[p] ? strFromU8(files[p]) : null);
  const shared = [];
  const ss = read('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));
  let path = 'xl/worksheets/sheet1.xml';
  const wb = read('xl/workbook.xml'); const rels = read('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const first = /<sheet\s[^>]*>/.exec(wb)?.[0];
    const rid = first && (attr(first, 'r:id') ?? attr(first, 'id'));
    const rel = rid && [...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((t) => attr(t, 'Id') === rid);
    const target = rel && attr(rel, 'Target');
    if (target) path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const sheet = read(path) ?? read(Object.keys(files).find((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)) ?? '');
  if (!sheet) throw Object.assign(new Error('no worksheet in the workbook'), { code: 'sheet.noWorksheet' });
  const cells = {};
  for (const m of sheet.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const head = ` ${m[1]}`; const inner = m[2] ?? '';
    const ref = asCell(attr(head, 'r'));
    if (!ref) continue;
    const t = attr(head, 't');
    const f = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(inner);
    const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
    let content;
    if (f) content = `=${xmlUnescape(f[1]).replace(/\b([A-Z][A-Z0-9.]*)\(/g, (all, fn) => `${fn.toLowerCase()}(`)}`;
    else if (t === 's') content = shared[Number(v?.[1])] ?? '';
    else if (t === 'inlineStr') content = textOf(inner);
    else if (t === 'b') content = v?.[1] === '1' ? 'true' : 'false';
    else content = v ? xmlUnescape(v[1]) : '';
    if (content !== '') cells[ref] = { content };
  }
  for (const m of sheet.matchAll(/<mergeCell\s[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g)) {
    const a = splitCell(m[1]); const b = splitCell(m[2]);
    const k = cellName(a.col, a.row);
    cells[k] = { content: '', ...(cells[k] ?? {}) };
    cells[k].style = { ...(cells[k].style ?? {}), ...(b.col > a.col ? { colspan: b.col - a.col + 1 } : {}), ...(b.row > a.row ? { rowspan: b.row - a.row + 1 } : {}) };
  }
  const widths = {};
  for (const m of sheet.matchAll(/<col\s[^>]*>/g)) {
    const min = Number(attr(m[0], 'min')); const max = Number(attr(m[0], 'max')); const w = Number(attr(m[0], 'width'));
    if (Number.isFinite(w) && min >= 1 && max - min < 64) for (let i = min; i <= max; i++) widths[colName(i - 1)] = Math.round(w * 7);
  }
  return { cells, widths };
}

// ───────────────────────── zoom

/** The grid zoom (every open grid follows it). */
export const sheetZoom = { value: 1, listeners: new Set() };
export function setSheetZoom(v) {
  sheetZoom.value = Math.min(3, Math.max(0.5, Math.round(v * 100) / 100));
  for (const fn of sheetZoom.listeners) { try { fn(sheetZoom.value); } catch { /* a closed grid */ } }
  return sheetZoom.value;
}

// ───────────────────────── commands

const focused = (app) => app.hasDoc() && sheetFocus.name && app.doc().get(sheetFocus.name)?.type === SHEET_TYPE && sheetFocus.cells.length > 0;
const curStyle = (app, key) => (focused(app) ? app.doc().get(sheetFocus.name)?.props.Cells?.[sheetFocus.cell]?.style?.[key] : undefined);
async function edit(app, label, fn) {
  try { const out = app.transact(label, fn); await app.recompute(); return out ?? true; } catch (error) { app.notify('error', error?.message ?? String(error)); return null; }
}
function targetSheet(app) {
  if (!app.hasDoc()) return null;
  const sel = (app.selectedObjects?.() ?? []).filter((n) => app.doc().get(n)?.type === SHEET_TYPE);
  if (sel.length) return sel[0];
  if (sheetFocus.name && app.doc().get(sheetFocus.name)?.type === SHEET_TYPE) return sheetFocus.name;
  const all = app.doc().ofType(SHEET_TYPE);
  return all.length === 1 ? all[0].name : null;
}

defineCommand('sheet.mergeCells', {
  icon: 'sheetMerge', ko: '셀 병합', en: 'Merge cells', tipKo: '선택한 셀들을 하나로 합칩니다(왼쪽 위 셀의 내용이 보입니다).', tipEn: 'Merges the selected cells into one (the top-left cell\'s content shows).',
  enabled: (app) => focused(app) && sheetFocus.cells.length > 1,
  run: (app) => edit(app, T(app, '셀 병합', 'Merge cells'), () => mergeCells(app.doc(), sheetFocus.name, sheetFocus.cells)),
});
defineCommand('sheet.splitCells', {
  icon: 'sheetSplit', ko: '셀 분할', en: 'Split cells', tipKo: '병합한 셀을 다시 나눕니다.', tipEn: 'Splits merged cells apart again.',
  enabled: (app) => focused(app) && Boolean(curStyle(app, 'colspan') || curStyle(app, 'rowspan')),
  run: (app) => edit(app, T(app, '셀 분할', 'Split cells'), () => splitCells(app.doc(), sheetFocus.name, sheetFocus.cells)),
});

for (const [id, key, icon, ko, en, tipKo, tipEn, fallback] of [
  ['sheet.textColor', 'color', 'sheetTextColor', '글자 색', 'Text color', '선택한 셀의 글자 색을 정합니다.', 'Sets the text colour of the selected cells.', '#d93025'],
  ['sheet.backgroundColor', 'background', 'sheetBackground', '배경 색', 'Background color', '선택한 셀의 배경 색을 정합니다.', 'Sets the background colour of the selected cells.', '#fff3b0'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn, enabled: focused,
    run: async (app) => {
      const v = await app.form({ ko, en, icon, fields: [
        { key: 'color', kind: 'color', ko: '색', en: 'Colour', value: curStyle(app, key) ?? fallback },
        { key: 'clear', kind: 'bool', ko: '색 지우기', en: 'Remove the colour', value: false },
      ] });
      if (!v) return null;
      return edit(app, T(app, ko, en), () => setStyle(app.doc(), sheetFocus.name, sheetFocus.cells, { [key]: v.clear ? null : v.color }));
    },
  });
}

const BORDER_WORDS = { all: ['모든 테두리', 'All borders'], outline: ['바깥 테두리', 'Outline'], top: ['위 테두리', 'Top border'], bottom: ['아래 테두리', 'Bottom border'], left: ['왼쪽 테두리', 'Left border'], right: ['오른쪽 테두리', 'Right border'], none: ['테두리 없음', 'No borders'] };
defineCommand('sheet.borders', {
  icon: 'sheetBorders', ko: '테두리', en: 'Borders', tipKo: '선택한 셀에 테두리를 긋거나 지웁니다.', tipEn: 'Draws or removes borders on the selected cells.',
  enabled: focused,
  run: async (app) => {
    const v = await app.form({ ko: '테두리', en: 'Borders', icon: 'sheetBorders', fields: [
      { key: 'mode', kind: 'enum', ko: '테두리', en: 'Borders', value: 'all', options: BORDER_MODES.map((m) => ({ value: m, ko: BORDER_WORDS[m][0], en: BORDER_WORDS[m][1] })) },
    ] });
    if (!v) return null;
    return edit(app, T(app, '테두리', 'Borders'), () => setBorders(app.doc(), sheetFocus.name, sheetFocus.cells, v.mode));
  },
});

for (const [id, valign, icon, ko, en, tipEn] of [
  ['sheet.alignTop', 'top', 'sheetAlignTop', '위쪽 맞춤', 'Align top', 'Puts the text of the selected cells at the top.'],
  ['sheet.alignMiddle', 'middle', 'sheetAlignMiddle', '세로 가운데 맞춤', 'Align middle', 'Centres the text of the selected cells vertically.'],
  ['sheet.alignBottom', 'bottom', 'sheetAlignBottom', '아래쪽 맞춤', 'Align bottom', 'Puts the text of the selected cells at the bottom.'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo: `선택한 셀의 글자를 ${ko}합니다.`, tipEn, enabled: focused, checked: (app) => curStyle(app, 'valign') === valign,
    run: (app) => edit(app, T(app, ko, en), () => setStyle(app.doc(), sheetFocus.name, sheetFocus.cells, { valign: curStyle(app, 'valign') === valign ? null : valign })),
  });
}

defineCommand('sheet.fillDown', {
  icon: 'sheetFillDown', ko: '아래로 채우기', en: 'Fill down', tipKo: '선택 범위의 첫 행을 아래 행들에 복사합니다(상대 참조는 따라 바뀝니다).', tipEn: 'Copies the first row of the selection down (relative references follow).',
  enabled: (app) => focused(app) && sheetFocus.cells.length > 1,
  run: (app) => edit(app, T(app, '아래로 채우기', 'Fill down'), () => fillCells(app.doc(), sheetFocus.name, sheetFocus.cells, 'down')),
});
defineCommand('sheet.fillRight', {
  icon: 'sheetFillRight', ko: '오른쪽으로 채우기', en: 'Fill right', tipKo: '선택 범위의 첫 열을 오른쪽 열들에 복사합니다(상대 참조는 따라 바뀝니다).', tipEn: 'Copies the first column of the selection to the right (relative references follow).',
  enabled: (app) => focused(app) && sheetFocus.cells.length > 1,
  run: (app) => edit(app, T(app, '오른쪽으로 채우기', 'Fill right'), () => fillCells(app.doc(), sheetFocus.name, sheetFocus.cells, 'right')),
});

defineCommand('sheet.importXlsx', {
  icon: 'sheetImportXlsx', ko: 'XLSX 가져오기', en: 'Import XLSX', tipKo: 'XLSX 통합 문서의 첫 시트를 새 스프레드시트로 가져옵니다.', tipEn: 'Imports the first sheet of an XLSX workbook into a new spreadsheet.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.xlsx', multiple: true });
    let last = null;
    for (const f of files ?? []) {
      try {
        const { cells, widths } = readXlsx(new Uint8Array(await f.arrayBuffer()));
        const label = String(f.name ?? 'XLSX').replace(/\.[^.]+$/, '');
        app.transact(T(app, 'XLSX 가져오기', 'Import XLSX'), () => { last = app.doc().addObject(SHEET_TYPE, { label, props: { Cells: cells, ColumnWidths: widths } }).name; });
      } catch (error) { app.notify('error', error?.message ?? String(error)); }
    }
    if (last) { await app.recompute(); app.openSheet(last); }
    return last;
  },
});
defineCommand('sheet.exportXlsx', {
  icon: 'sheetExportXlsx', ko: 'XLSX 내보내기', en: 'Export XLSX', tipKo: '스프레드시트를 XLSX 통합 문서로 저장합니다(수식과 계산된 값을 함께).', tipEn: 'Saves the spreadsheet as an XLSX workbook (formulas with their computed values).',
  enabled: (app) => Boolean(targetSheet(app)),
  run: async (app) => {
    const n = targetSheet(app); const doc = app.doc(); const obj = doc.get(n);
    const values = doc.results.get(n)?.values ?? evaluateSheet(doc, obj).values;
    const bytes = writeXlsx(obj.props.Cells, { values, widths: obj.props.ColumnWidths, name: obj.label || n });
    await app.saveFile(`${obj.label || n}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return bytes;
  },
});

defineCommand('sheet.bindProperty', {
  icon: 'sheetBindProperty', ko: '속성 연결', en: 'Bind property', tipKo: '다른 객체의 속성이 현재 셀 값을 따르게 합니다(속성 식이 시트.셀이 됩니다).', tipEn: 'Makes another object\'s property follow the current cell (its expression becomes Sheet.cell).',
  enabled: (app) => focused(app) && app.doc().list().some((o) => o.type !== SHEET_TYPE),
  run: async (app) => {
    const doc = app.doc();
    const objs = doc.list().filter((o) => o.type !== SHEET_TYPE);
    const pick = (app.selectedObjects?.() ?? []).find((n) => doc.get(n) && doc.get(n).type !== SHEET_TYPE) ?? objs[0].name;
    const numeric = (o) => Object.entries(o.props).filter(([, v]) => typeof v === 'number').map(([k]) => k);
    const v = await app.form({ ko: '속성 연결', en: 'Bind property', icon: 'sheetBindProperty', fields: [
      { key: 'object', kind: 'enum', ko: '객체', en: 'Object', value: pick, options: objs.map((o) => ({ value: o.name, ko: o.label || o.name, en: o.label || o.name })) },
      { key: 'prop', kind: 'string', ko: '속성 (예: Length)', en: 'Property (e.g. Length)', value: numeric(doc.get(pick))[0] ?? '' },
    ] });
    if (!v) return null;
    const prop = String(v.prop ?? '').trim();
    if (!prop || !(prop.split('.')[0] in (doc.get(v.object)?.props ?? {}))) { app.notify('error', T(app, `속성이 없습니다: ${prop}`, `No such property: ${prop}`)); return null; }
    return edit(app, T(app, '속성 연결', 'Bind property'), () => bindProperty(doc, sheetFocus.name, sheetFocus.cell, v.object, prop));
  },
});

defineCommand('sheet.configurationTable', {
  icon: 'sheetConfiguration', ko: '구성 표', en: 'Configuration table', tipKo: '선택한 표에서 이름으로 고른 행이 매개변수 별칭을 갖게 합니다(첫 행 = 매개변수, 첫 열 = 구성 이름).', tipEn: 'The row chosen by name in the selected table gets the parameter aliases (first row = parameters, first column = configuration names).',
  enabled: (app) => focused(app) && sheetFocus.cells.length > 3,
  run: async (app) => {
    const doc = app.doc(); const obj = doc.get(sheetFocus.name);
    const r = rectOf(sheetFocus.cells);
    const range = `${cellName(r.c0, r.r0)}:${cellName(r.c1, r.r1)}`;
    let t;
    try { t = configurationTable(obj.props.Cells, range); } catch (error) { app.notify('error', error.message); return null; }
    if (!t.variants.length || !t.params.length) { app.notify('error', T(app, '첫 행에 매개변수 이름, 첫 열에 구성 이름을 넣으세요.', 'Put parameter names in the first row and configuration names in the first column.')); return null; }
    const v = await app.form({ ko: '구성 표', en: 'Configuration table', icon: 'sheetConfiguration', fields: [
      { key: 'variant', kind: 'enum', ko: '구성', en: 'Configuration', value: t.active || t.variants[0].name, options: t.variants.map((x) => ({ value: x.name, ko: x.name, en: x.name })) },
    ] });
    if (!v) return null;
    return edit(app, T(app, '구성 표', 'Configuration table'), () => setConfiguration(doc, sheetFocus.name, range, v.variant));
  },
});

for (const [id, icon, ko, en, tipKo, tipEn, fn] of [
  ['sheet.zoomIn', 'sheetZoomIn', '표 확대', 'Zoom in', '표를 크게 봅니다.', 'Shows the grid larger.', (z) => z * 1.25],
  ['sheet.zoomOut', 'sheetZoomOut', '표 축소', 'Zoom out', '표를 작게 봅니다.', 'Shows the grid smaller.', (z) => z / 1.25],
  ['sheet.zoomReset', 'sheetZoomReset', '표 원래 크기', 'Reset zoom', '표를 원래 크기로 봅니다.', 'Shows the grid at its normal size.', () => 1],
]) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled: (app) => app.hasDoc(), run: () => setSheetZoom(fn(sheetZoom.value)) });
}

