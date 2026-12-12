// The data model of a workbook another spreadsheet program made (.xlsx): what of it this program reads and keeps.
//
// Such a program keeps its model in two places. The workbook lists the model's tables and their relationships in
// public XML (read here into this program's model: relationships, the tables' names on their sheets). The model
// itself — measure formulas, the compressed column store — is a binary part in a format without a public
// description: it is not read, it is kept byte for byte and written back when the workbook is saved again, with
// what it needs around it (the connections, the workbook tables the model reads, the list of its tables). The
// measures' names and the values the program last worked out for them (its CUBE cells' cache) are read, so CUBE
// cells here show those values.
//
// A workbook without that model (one this program made) gets its CUBE cells written as values for other programs,
// the formulas kept in this program's own part and put back when it opens the file. Pure, no DOM.
import { attr, decodeEntities, findAll, findFirst, parseXml, textOf } from './xml.js';
import { zipText } from './zip.js';

export const MODEL_PART = 'xl/model/item.data';
export const MODEL_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.model+data';
export const MODEL_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/powerPivotData';
const DATA_MODEL_EXT = '{FCE2AD5D-F65C-4FA6-A056-5C36A1767C68}';

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(text) {
  const s = atob(String(text ?? ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const U = (s) => String(s ?? '').toUpperCase();
/** A member expression made comparable: "[T].[C].&[v]" → "[T].[C].[V]". */
export const memberKey = (expr) => U(String(expr ?? '').trim().replace(/\]\s*\.\s*&?\s*\[/g, '].['));

/**
 * The data model of a workbook (its zip entries, the workbook XML text and its sheets [{ name, path }]): null when
 * there is none, else { model, fileModel } — `model` for this program (relationships, table names on their sheets,
 * the file's measures by name and their saved values), `fileModel` the parts kept for saving the workbook again.
 */
export function readFileModel(files, workbookText, sheets) {
  const extText = new RegExp(`<ext\\b[^>]*uri="${DATA_MODEL_EXT.replace(/[{}]/g, '\\$&')}"[\\s\\S]*?</ext>`, 'i').exec(workbookText ?? '')?.[0];
  if (!extText) return null;
  const ext = parseXml(extText);
  const modelTables = findAll(ext, 'modelTable').map((t) => ({ id: attr(t, 'id'), name: attr(t, 'name') ?? attr(t, 'id'), connection: attr(t, 'connection') }));
  if (!modelTables.length) return null;
  const relationships = findAll(ext, 'modelRelationship').map((r) => ({ from: { table: attr(r, 'fromTable'), column: attr(r, 'fromColumn') }, to: { table: attr(r, 'toTable'), column: attr(r, 'toColumn') } }))
    .filter((r) => r.from.table && r.from.column && r.to.table && r.to.column);
  // Connections: the model's own and those its tables are read through (kept as they are).
  const connText = zipText(files, 'xl/connections.xml') ?? '';
  const connections = [...connText.matchAll(/<connection\b[\s\S]*?<\/connection>|<connection\b[^>]*\/>/g)].map((m) => m[0]);
  const connName = (x) => decodeEntities(/\bname="([^"]*)"/.exec(x)?.[1] ?? '');
  const wanted = new Set(modelTables.map((t) => U(t.connection)));
  const kept = connections.filter((x) => wanted.has(U(connName(x))) || /\bmodel="1"/.test(x));
  // Workbook tables the model reads: connection → hidden workbook name → "Table[]" → the table part and its sheet.
  const workbook = parseXml(workbookText);
  const names = findAll(workbook, 'definedName').map((d) => ({ name: attr(d, 'name') ?? '', text: decodeEntities(textOf(d) ?? '') }));
  const tableParts = new Map();
  sheets.forEach((s, i) => {
    const rels = zipText(files, s.path.replace(/([^/]+)$/, '_rels/$1.rels')) ?? '';
    for (const m of rels.matchAll(/Target="([^"]*tables\/table\d+\.xml)"/g)) {
      const path = `xl/tables/${m[1].split('/').pop()}`;
      const tx = zipText(files, path) ?? '';
      const tn = decodeEntities(/<table\b[^>]*\bname="([^"]*)"/.exec(tx)?.[1] ?? '');
      if (tn) tableParts.set(U(tn), { name: tn, sheet: s.name, sheetIndex: i });
    }
  });
  const usedNames = [];
  const tables = [];
  for (const t of modelTables) {
    const conn = kept.find((x) => U(connName(x)) === U(t.connection));
    const source = conn ? decodeEntities(/<x15:rangePr\b[^>]*\bsourceName="([^"]*)"/.exec(conn)?.[1] ?? '') : '';
    const def = source ? names.find((n) => U(n.name) === U(source)) : null;
    const tableName = def ? /^([^[\]!]+)\[\]$/.exec(def.text.trim())?.[1] : null;
    const part = tableName ? tableParts.get(U(tableName)) : null;
    if (def) usedNames.push(def);
    if (part) tables.push({ name: t.name, table: part.name, sheet: part.sheet });
  }
  // Measures by name and the values last worked out for them: the model's cube cache (its CUBE cells' tuples).
  const measures = new Set();
  const values = [];
  const modelConnId = (() => { const x = connections.findIndex((c) => /\bmodel="1"/.test(c) && /\bid="(\d+)"/.test(c)); return x < 0 ? null : /\bid="(\d+)"/.exec(connections[x])[1]; })();
  for (const [path] of files) {
    if (!/^xl\/pivotCache\/pivotCacheDefinition\d+\.xml$/i.test(path)) continue;
    const pc = parseXml(zipText(files, path) ?? '');
    if (modelConnId && attr(findFirst(pc, 'cacheSource') ?? {}, 'connectionId') !== modelConnId) continue;
    for (const h of findAll(pc, 'cacheHierarchy')) {
      if (attr(h, 'measure') === '1' && attr(h, 'hidden') !== '1') { const n = /^\[Measures\]\.\[(.*)\]$/.exec(attr(h, 'uniqueName') ?? '')?.[1]; if (n) measures.add(n.replace(/\]\]/g, ']')); }
    }
    const fields = findAll(pc, 'cacheField').map((f) => findAll(f, 's').map((s) => attr(s, 'v')));
    const entries = findFirst(pc, 'entries');
    for (const e of entries ? [...findAll(entries, 'n'), ...findAll(entries, 's')] : []) {
      const tpls = findAll(e, 'tpl').map((tp) => fields[Number(attr(tp, 'fld'))]?.[Number(attr(tp, 'item'))]).filter(Boolean);
      if (!tpls.length) continue;
      const raw = attr(e, 'v');
      values.push({ m: tpls.map(memberKey).sort(), v: String(e.name).replace(/^.*:/, '') === 'n' && Number.isFinite(Number(raw)) ? Number(raw) : raw ?? '' });
    }
  }
  const model = {
    relationships,
    tables: tables.map((t) => ({ name: t.name, sheet: t.sheet })),
    ...(measures.size ? { fileMeasures: [...measures] } : {}),
    ...(values.length ? { fileValues: values } : {}),
  };
  const data = files.get(MODEL_PART);
  const fileModel = data ? {
    data: toBase64(data),
    ext: extText,
    connections: kept,
    names: usedNames,
    tables: tables.map((t) => ({ name: t.table, sheet: t.sheet })),
    modelTables: modelTables.map((t) => t.name),
    measures: [...measures],
  } : null;
  return { model, fileModel };
}

/** Whether a CUBE formula only reads what the kept model has (its tables and measures): it stays a formula then. */
export function cubeReadsFileModel(formula, fileModel) {
  if (!fileModel) return false;
  const tables = new Set((fileModel.modelTables ?? []).map(U));
  const measures = new Set((fileModel.measures ?? []).map(U));
  const refs = [...String(formula).matchAll(/"([^"]*)"/g)].map((m) => m[1]).filter((s) => s.startsWith('['));
  for (const r of refs) {
    const parts = [...r.matchAll(/\[((?:[^\]]|\]\])*)\]/g)].map((m) => m[1]);
    if (!parts.length) continue;
    if (U(parts[0]) === 'MEASURES') { if (!measures.has(U(parts[1]))) return false; } else if (!tables.has(U(parts[0]))) return false;
  }
  return true;
}
export const isCubeFormula = (f) => /^=.*\bCUBE[A-Z]*\s*\(/i.test(String(f ?? ''));

/**
 * The kept model's parts for a workbook being written: `sheetNames` its sheets, `headers(i)` the column names of
 * sheet i, `rows(i)` its row count with the column names; null when the model cannot go back (a sheet or a column
 * name it reads is gone). → { data, ext, names (definedName XML), connections (XML, ids from `firstId`),
 * tables: [{ sheetIndex, xml, path }] }
 */
export function fileModelParts(fileModel, { sheetNames, headers, rows, firstId = 1, firstTable = 1, esc }) {
  if (!fileModel?.data || !fileModel.ext) return null;
  const tables = [];
  for (const t of fileModel.tables ?? []) {
    const i = sheetNames.findIndex((n) => U(n) === U(t.sheet));
    if (i < 0) return null;
    const cols = headers(i).map((h) => String(h ?? '').trim());
    if (!cols.length || cols.some((c) => !c) || new Set(cols.map(U)).size !== cols.length) return null;
    const id = firstTable + tables.length;
    const last = Math.max(2, rows(i));
    const ref = `A1:${colLetter(cols.length - 1)}${last}`;
    tables.push({ sheetIndex: i, path: `xl/tables/table${id}.xml`, xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${id}" name="${esc(t.name)}" displayName="${esc(t.name)}" ref="${ref}" totalsRowShown="0"><autoFilter ref="${ref}"/><tableColumns count="${cols.length}">${cols.map((c, k) => `<tableColumn id="${k + 1}" name="${esc(c)}"/>`).join('')}</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>` });
  }
  const connections = (fileModel.connections ?? []).map((x, k) => x.replace(/(<connection\b[^>]*?\s)id="\d+"/, `$1id="${firstId + k}"`));
  return {
    data: fromBase64(fileModel.data),
    ext: fileModel.ext,
    names: (fileModel.names ?? []).map((n) => `<definedName name="${esc(n.name)}" hidden="1">${esc(n.text)}</definedName>`),
    connections,
    connectionNames: connections.map((x) => U(decodeEntities(/\bname="([^"]*)"/.exec(x)?.[1] ?? ''))),
    tables,
  };
}
function colLetter(c) { let s = ''; let n = c + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
