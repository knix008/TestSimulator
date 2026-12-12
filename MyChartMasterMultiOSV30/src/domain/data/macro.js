// Macros of the data editor: the macro language spreadsheets use (a Basic), run against the whole workbook, and the
// recorder that writes it. Macros reach the workbook only — its sheets, cells, formats and the window's commands —
// never files, other programs or the network.
//
// Language
//   Sub / Function / Property Get | Let | Set with Optional (defaults, IsMissing), ByVal / ByRef and ParamArray
//   parameters; module variables (Dim / Private / Public / Global), Static, Const, Enum, Type (user-defined types),
//   classes (Class Name … End Class: fields, methods, properties, Class_Initialize / Class_Terminate, Me, Event /
//   RaiseEvent / WithEvents), sheet event blocks (Sheet "Name" … End Sheet), Option Base / Compare Text / Explicit.
//   Arrays: Dim a(9), a(1 To 5, 1 To 3), dynamic a() with ReDim [Preserve], Erase, UBound / LBound, Array, Split.
//   If / ElseIf / Else (block and one line), For … Step / Next, For Each, Do While | Until … Loop [While | Until],
//   While … Wend, Select Case (lists, To, Is), With, Exit, GoTo and labels (also line numbers), On Error Resume
//   Next | GoTo label | GoTo 0 | GoTo -1, Resume [Next | label], Err (Number, Description, Source, Raise, Clear),
//   End, Stop; operators ^ * / \ Mod + - & = <> < > <= >= Like Is TypeOf…Is Not And Or Xor Eqv Imp; &H / &O numbers,
//   #date# literals, line joins " _", ":" between statements, ' and Rem comments.
//   Objects: Collection, Dictionary (CreateObject("Scripting.Dictionary") or New Dictionary), Debug.Print.
// Workbook objects
//   Application (ScreenUpdating, DisplayAlerts, EnableEvents, Calculation, StatusBar, Intersect, Union, InputBox, Run,
//   Wait, Version, UserName, WorksheetFunction, Evaluate, worksheet functions by name), ThisWorkbook / ActiveWorkbook
//   (Name, Worksheets, Sheets, Names, Save, Protect, Unprotect), Worksheets / Sheets (Count, Item, Add, For Each),
//   Worksheet (Name, Index, Range, Cells, Rows, Columns, UsedRange, Activate, Delete, Copy, Move, Visible, Protect,
//   Unprotect, ProtectContents, Calculate, Next, Previous, Tab.Color), Range (Value, Value2, Formula, FormulaR1C1,
//   Text, Row, Column, Rows, Columns, Count, Address, Offset, Resize, Cells, Item, Range, EntireRow, EntireColumn, End,
//   CurrentRegion, Areas, Select, Activate, Clear*, Delete, Insert, Copy, Cut, PasteSpecial, FillDown / Right / Up /
//   Left, AutoFill, Sort, AutoFilter, Find, FindNext, Replace, Merge, UnMerge, MergeCells, MergeArea, Hidden,
//   ColumnWidth, RowHeight, AutoFit, NumberFormat, HorizontalAlignment, VerticalAlignment, WrapText, Font, Interior,
//   Borders, BorderAround, Name, AddComment, Comment, ClearComments, Hyperlinks.Add, HasFormula, Locked,
//   SpecialCells, Worksheet, Parent, Calculate), Names (Add, Item, Count, Delete, RefersTo), ActiveCell, Selection.
// Events (run by the window): Workbook_Open, Workbook_SheetChange, Workbook_SheetActivate, Workbook_SheetSelectionChange,
//   Workbook_BeforeSave, Worksheet_Change, Worksheet_SelectionChange, Worksheet_Activate — see `eventHandler`.
//
// A run works on `env` = { pages: [{ name, cells, sheet, hidden?, color? }], active, selection: { sheet, box, active },
// ui: { message(text, buttons, title) → button, input(prompt, title, default) → text | null, command(id), log(text),
// status(text), save() } }. The pages are changed in place: a changed one gets `changed`, a run that adds, removes,
// renames, moves or hides sheets sets env.structure. The window then takes the pages back.
import { columnIndex, currentWorkbook, evaluate, formatValue, isError, isFormula, parseRange, setWorkbook, shiftFormula, withNames } from './formula.js';
import { cellKey, cloneSheet, deleteCells, emptySheet, insertCells, parseInput, recalcSheet, sortBox, splitKey } from './sheet.js';
import { cellText, columnLetter } from './table.js';
import { formatCode } from './numfmt.js';

export class MacroError extends Error {
  constructor(message, line = 0, number = null, description = null) {
    super(message);
    this.line = line;
    this.number = number ?? ERROR_NUMBERS[String(message).split(':')[0]] ?? 1004;
    this.description = description;
  }
}
/** The run-time error numbers spreadsheets give (Err.Number). */
const ERROR_NUMBERS = { invalidCall: 5, overflow: 6, outOfMemory: 7, subscript: 9, fixedArray: 10, divZero: 11, typeMismatch: 13, tooLong: 18, noResume: 20, noMacro: 35, noFunction: 35,
  noLabel: 35, notDefined: 35, noObject: 91, noBlock: 92, objectRequired: 424, cannotCreate: 429, noMember: 438, wrongArgs: 450, duplicateKey: 457, noKey: 32811, noSheet: 9,
  badRange: 1004, protected: 1004, noCommand: 1004, formula: 1004, readOnly: 1004 };
const ERROR_TEXT = { 5: 'Invalid procedure call or argument', 6: 'Overflow', 9: 'Subscript out of range', 10: 'This array is fixed or temporarily locked', 11: 'Division by zero', 13: 'Type mismatch',
  18: 'User interrupt occurred', 20: 'Resume without error', 35: 'Sub or Function not defined', 91: 'Object variable or With block variable not set', 424: 'Object required', 429: "ActiveX component can't create object",
  438: "Object doesn't support this property or method", 450: 'Wrong number of arguments or invalid property assignment', 457: 'This key is already associated with an element of this collection', 1004: 'Application-defined or object-defined error' };
/** The text of an error number (Error(n), Err.Description). */
export const errorText = (n) => ERROR_TEXT[n] ?? `Application-defined or object-defined error`;

const KEYWORDS = new Set(['SUB', 'END', 'FUNCTION', 'PROPERTY', 'DIM', 'REDIM', 'PRESERVE', 'AS', 'CONST', 'IF', 'THEN', 'ELSE', 'ELSEIF', 'FOR', 'TO', 'STEP', 'NEXT', 'EACH', 'IN', 'DO', 'LOOP',
  'WHILE', 'UNTIL', 'WEND', 'EXIT', 'CALL', 'SELECT', 'CASE', 'WITH', 'AND', 'OR', 'NOT', 'XOR', 'EQV', 'IMP', 'MOD', 'IS', 'LIKE', 'SET', 'LET', 'NEW', 'PRIVATE', 'PUBLIC', 'GLOBAL', 'FRIEND',
  'STATIC', 'OPTION', 'BYVAL', 'BYREF', 'OPTIONAL', 'PARAMARRAY', 'TYPE', 'ENUM', 'GOTO', 'ON', 'RESUME', 'ERROR', 'ERASE', 'ME', 'TYPEOF', 'STOP', 'RAISEEVENT', 'WITHEVENTS', 'DECLARE', 'EVENT', 'IMPLEMENTS']);

// ───────────────────────── values

/** A date (spreadsheet serial days): kept apart from numbers so cells get a date format and text shows a date. */
export class VDate { constructor(v) { this.v = v; } }
const EPOCH = Date.UTC(1899, 11, 30);
const serialOf = (y, m, d, hh = 0, mm = 0, ss = 0) => (Date.UTC(y, m - 1, d, hh, mm, ss) - EPOCH) / 86400000;
const partsOf = (serial) => { const d = new Date(EPOCH + Math.round(serial * 86400000)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes(), ss: d.getUTCSeconds(), wd: d.getUTCDay() }; };
const pad = (n) => String(n).padStart(2, '0');
function dateText(serial) {
  const p = partsOf(serial);
  const day = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  const time = `${pad(p.hh)}:${pad(p.mm)}:${pad(p.ss)}`;
  if (Math.abs(serial) < 1 && serial !== 0) return time;
  return serial % 1 ? `${day} ${time}` : day;
}
/** Date text ("2024-03-01", "3/1/2024", "2024-03-01 10:30", "10:30 PM") as a serial, or null. */
function parseDateText(text) {
  const s = String(text ?? '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(s);
  if (m) return serialOf(+m[1], +m[2], +m[3], hour12(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(s);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return serialOf(y, +m[1], +m[2], hour12(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0)); }
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(s);
  if (m) return (hour12(+m[1], m[4]) * 3600 + +m[2] * 60 + +(m[3] ?? 0)) / 86400;
  const t = Date.parse(s);
  if (Number.isFinite(t)) { const d = new Date(t); return serialOf(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()); }
  return null;
}
const hour12 = (h, ap) => (!ap ? h : /pm/i.test(ap) ? (h % 12) + 12 : h % 12);
const nowSerial = () => { const d = new Date(); return serialOf(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) + d.getMilliseconds() / 86400000; };

/** An array: dims [[lower, upper], …], its elements in row-major order. */
export class VArray {
  constructor(dims, type = 'VARIANT', fixed = false, make = null) {
    this.dims = dims;
    this.type = type;
    this.fixed = fixed;
    const size = dims.reduce((n, [lo, hi]) => n * Math.max(0, hi - lo + 1), dims.length ? 1 : 0);
    this.data = Array.from({ length: size }, () => (make ? make() : defaultOf(type)));
  }
  offset(idx, ln) {
    if (idx.length !== this.dims.length) throw new MacroError('subscript', ln);
    let off = 0;
    for (let k = 0; k < this.dims.length; k++) {
      const [lo, hi] = this.dims[k];
      const i = Math.round(idx[k]);
      if (!(i >= lo && i <= hi)) throw new MacroError('subscript', ln);
      off = off * (hi - lo + 1) + (i - lo);
    }
    return off;
  }
  /** The elements as For Each sees them (column-major for several dimensions, as spreadsheets store arrays). */
  each() {
    if (this.dims.length < 2) return [...this.data];
    const out = [];
    const sizes = this.dims.map(([lo, hi]) => hi - lo + 1);
    const total = this.data.length;
    for (let n = 0; n < total; n++) {
      let rest = n; const idx = [];
      for (let k = 0; k < sizes.length; k++) { idx.push(rest % sizes[k]); rest = Math.floor(rest / sizes[k]); }
      let off = 0;
      for (let k = 0; k < sizes.length; k++) off = off * sizes[k] + idx[k];
      out.push(this.data[off]);
    }
    return out;
  }
  copy() { const a = new VArray(this.dims.map((d) => [...d]), this.type, this.fixed); a.data = this.data.map(copyValue); return a; }
  /** A 1-based 2D array from rows (what Range.Value reads). */
  static of2D(rows) {
    const h = rows.length; const w = Math.max(1, ...rows.map((r) => r.length));
    const a = new VArray([[1, h], [1, w]]);
    rows.forEach((row, r) => row.forEach((v, c) => { a.data[r * w + c] = v; }));
    return a;
  }
  /** A 0-based 1D array (Array, Split, Keys). */
  static of1D(list, lo = 0) { const a = new VArray([[lo, lo + list.length - 1]]); a.data = [...list]; return a; }
}
const MISSING = Object.freeze({ kind: 'missing' });
const NULLV = Object.freeze({ kind: 'null' });
const isObject = (v) => v != null && typeof v === 'object' && !(v instanceof VDate) && !(v instanceof VArray) && v !== MISSING && v !== NULLV;
const NUMERIC_TYPES = new Set(['INTEGER', 'LONG', 'LONGLONG', 'LONGPTR', 'BYTE', 'SINGLE', 'DOUBLE', 'CURRENCY', 'DECIMAL']);
function defaultOf(type) {
  if (NUMERIC_TYPES.has(type)) return 0;
  if (type === 'STRING') return '';
  if (type === 'BOOLEAN') return false;
  if (type === 'DATE') return new VDate(0);
  return null;
}
const copyValue = (v) => (v instanceof VArray ? v.copy() : v?.kind === 'udt' ? { kind: 'udt', type: v.type, fields: new Map([...v.fields].map(([k, x]) => [k, copyValue(x)])) } : v);
const bankers = (x) => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 ? r - 1 : r; };

function toNum(v, ln) {
  if (typeof v === 'number') return v;
  if (v instanceof VDate) return v.v;
  if (typeof v === 'boolean') return v ? -1 : 0;
  if (v == null || v === MISSING) return 0;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return 0;
    const n = Number(s.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
    if (/^&h[0-9a-f]+$/i.test(s)) return parseInt(s.slice(2), 16);
    if (/^(true|false)$/i.test(s)) return /^t/i.test(s) ? -1 : 0;
    const d = parseDateText(s);
    if (d != null && /[-/:]/.test(s)) return d;
  }
  if (v?.kind === 'range') return toNum(v.value(), ln);
  throw new MacroError('typeMismatch', ln);
}
function numText(n) {
  if (!Number.isFinite(n)) return String(n);
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = String(parseFloat(n.toPrecision(15)));
  return s.replace(/e\+?/, 'E+').replace('E+-', 'E-');
}
function toStr(v, ln) {
  if (v == null || v === MISSING) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return numText(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v instanceof VDate) return dateText(v.v);
  if (v === NULLV) throw new MacroError('invalidUseOfNull', ln, 94);
  if (v?.kind === 'range') return toStr(v.value(), ln);
  throw new MacroError('typeMismatch', ln);
}
function truthy(v, ln) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v == null || v === MISSING) return false;
  if (v instanceof VDate) return v.v !== 0;
  if (typeof v === 'string') {
    if (/^\s*true\s*$/i.test(v)) return true;
    if (/^\s*false\s*$/i.test(v) || v.trim() === '') return false;
    const n = Number(v);
    if (Number.isFinite(n)) return n !== 0;
    throw new MacroError('typeMismatch', ln);
  }
  if (v?.kind === 'range') return truthy(v.value(), ln);
  throw new MacroError('typeMismatch', ln);
}
function toDate(v, ln) {
  if (v instanceof VDate) return v;
  if (typeof v === 'number') return new VDate(v);
  if (typeof v === 'string') { const d = parseDateText(v); if (d == null) throw new MacroError('typeMismatch', ln); return new VDate(d); }
  if (v == null) return new VDate(0);
  return new VDate(toNum(v, ln));
}
function toBool(v, ln) {
  if (typeof v === 'string' && !/^\s*(true|false|-?\d+(\.\d+)?)\s*$/i.test(v)) throw new MacroError('typeMismatch', ln);
  return truthy(v, ln);
}
const INT_LIMITS = { INTEGER: [-32768, 32767], LONG: [-2147483648, 2147483647], BYTE: [0, 255], LONGLONG: [-(2 ** 63), 2 ** 63 - 1], LONGPTR: [-(2 ** 63), 2 ** 63 - 1] };
/** A value as a declared type (Dim x As Long: x = "2.5" keeps 2). */
function coerce(type, v, ln) {
  if (!type || type === 'VARIANT' || type === 'OBJECT' || v === MISSING) return v;
  if (INT_LIMITS[type]) {
    const n = bankers(toNum(v, ln));
    const [lo, hi] = INT_LIMITS[type];
    if (n < lo || n > hi) throw new MacroError('overflow', ln);
    return n;
  }
  if (type === 'CURRENCY') return Math.round(toNum(v, ln) * 10000) / 10000;
  if (type === 'SINGLE') return Math.fround(toNum(v, ln));
  if (NUMERIC_TYPES.has(type)) return toNum(v, ln);
  if (type === 'STRING') return toStr(v, ln);
  if (type === 'BOOLEAN') return toBool(v, ln);
  if (type === 'DATE') return toDate(v, ln);
  return v;
}
const textOf = (v) => (v instanceof VDate ? dateText(v.v) : typeof v === 'boolean' ? (v ? 'True' : 'False') : v == null ? '' : typeof v === 'number' ? numText(v) : String(v));

/** Like: ? one character, * any, # a digit, [abc] [a-z] [!abc] a set. */
function likeRegex(pattern, text) {
  let re = '';
  const p = String(pattern);
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '?') re += '.';
    else if (ch === '*') re += '[\\s\\S]*';
    else if (ch === '#') re += '\\d';
    else if (ch === '[') {
      const end = p.indexOf(']', i + 1);
      if (end < 0) { re += '\\['; continue; }
      let set = p.slice(i + 1, end);
      const neg = set.startsWith('!');
      if (neg) set = set.slice(1);
      re += `[${neg ? '^' : ''}${set.replace(/[\\\]^]/g, '\\$&')}]`;
      i = end;
    } else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, text ? 'i' : '');
}

// ───────────────────────── tokens

function tokenize(line, ln) {
  const out = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (ch === "'") break;
    if (/[A-Za-z_À-￿]/.test(ch)) {
      const m = /^[A-Za-z_À-￿][\wÀ-￿]*[$%&!#@]?/.exec(line.slice(i));
      const w = m[0].replace(/[$%&!#@]$/, '');
      if (w.toUpperCase() === 'REM') break;
      out.push(KEYWORDS.has(w.toUpperCase()) ? { t: 'kw', v: w.toUpperCase(), raw: w } : { t: 'id', v: w });
      i += m[0].length; continue;
    }
    if (ch === '&' && /[hHoO]/.test(line[i + 1] ?? '')) {
      const m = /^&([hH][0-9a-fA-F]+|[oO][0-7]+)&?/.exec(line.slice(i));
      if (m) { const body = m[1]; out.push({ t: 'num', v: parseInt(body.slice(1), /^[hH]/.test(body) ? 16 : 8) }); i += m[0].length; continue; }
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(line[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?[#!@%&]?/.exec(line.slice(i));
      out.push({ t: 'num', v: Number(m[0].replace(/[#!@%&]$/, '')) }); i += m[0].length; continue;
    }
    if (ch === '"') {
      let j = i + 1; let s = '';
      for (; j < line.length; j++) { if (line[j] === '"') { if (line[j + 1] === '"') { s += '"'; j++; continue; } break; } s += line[j]; }
      if (j >= line.length) throw new MacroError('unterminatedString', ln);
      out.push({ t: 'str', v: s }); i = j + 1; continue;
    }
    if (ch === '#') { const j = line.indexOf('#', i + 1); if (j > i) { out.push({ t: 'date', v: line.slice(i + 1, j) }); i = j + 1; continue; } }
    const two = line.slice(i, i + 2);
    if (['<=', '>=', '<>', ':=', '=<', '=>'].includes(two)) { out.push({ t: 'op', v: two === '=<' ? '<=' : two === '=>' ? '>=' : two }); i += 2; continue; }
    if ('+-*/\\^&=<>(),.:;'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    if (ch === '[') { const j = line.indexOf(']', i + 1); if (j > i) { out.push({ t: 'bracket', v: line.slice(i + 1, j) }); i = j + 1; continue; } }
    throw new MacroError(`unexpected:${ch}`, ln);
  }
  return out;
}
const isKw = (tk, v) => tk?.t === 'kw' && tk.v === v;
const isOpTk = (tk, v) => tk?.t === 'op' && tk.v === v;
const isWord = (tk, w) => (tk?.t === 'id' || tk?.t === 'kw') && String(tk.v).toUpperCase() === w;

/** The program as statements: lines joined at " _", labels taken off, split at ":" (a one-line If stays whole). */
function lines(source) {
  const raw = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let carry = ''; let carryLine = 0;
  raw.forEach((text, idx) => {
    const ln = idx + 1;
    if (!carry) carryLine = ln;
    const joined = carry + text;
    if (/\s_\s*$/.test(joined) || /^_\s*$/.test(joined)) { carry = joined.replace(/\s?_\s*$/, ' '); return; }
    carry = '';
    let body = joined;
    const lab = /^\s*([A-Za-z_À-￿][\wÀ-￿]*)\s*:(?!=)/.exec(body);
    if (lab && !KEYWORDS.has(lab[1].toUpperCase())) { out.push({ label: lab[1].toUpperCase(), toks: [], ln: carryLine }); body = body.slice(lab[0].length); }
    else { const num = /^\s*(\d+)(\s+|$)/.exec(body); if (num && !/^\s*\d+\s*[=(,.]/.test(body)) { out.push({ label: num[1], toks: [], ln: carryLine }); body = body.slice(num[0].length); } }
    const toks = tokenize(body, carryLine);
    if (!toks.length) return;
    if (isKw(toks[0], 'IF')) {
      const thenAt = toks.findIndex((tk) => isKw(tk, 'THEN'));
      if (thenAt >= 0 && thenAt < toks.length - 1) { out.push({ toks, ln: carryLine }); return; }
    }
    let cur = [];
    for (const tk of toks) { if (isOpTk(tk, ':')) { if (cur.length) out.push({ toks: cur, ln: carryLine }); cur = []; } else cur.push(tk); }
    if (cur.length) out.push({ toks: cur, ln: carryLine });
  });
  return out;
}

// ───────────────────────── expressions

function parseExpr(toks, pos, ln) {
  let i = pos;
  const peek = () => toks[i];
  const isOp = (v) => isOpTk(toks[i], v);
  const isK = (v) => isKw(toks[i], v);
  const dotted = () => {
    const parts = [];
    for (;;) { const tk = toks[i]; if (!tk || (tk.t !== 'id' && tk.t !== 'kw')) throw new MacroError('expectedName', ln); parts.push(String(tk.v).toUpperCase()); i++; if (isOp('.')) { i++; continue; } return parts.join('.'); }
  };
  const args = () => {
    const out = [];
    if (isOp(')')) return out;
    for (;;) {
      if (isOp(',')) { out.push({ k: 'missing' }); i++; continue; }
      if ((toks[i]?.t === 'id' || toks[i]?.t === 'kw') && isOpTk(toks[i + 1], ':=')) { const name = String(toks[i].v).toUpperCase(); i += 2; out.push({ k: 'named', name, e: expr() }); }
      else if (isK('BYVAL')) { i++; out.push(expr()); }
      else out.push(expr());
      if (isOp(',')) { i++; if (isOp(')')) out.push({ k: 'missing' }); continue; }
      return out;
    }
  };
  const postfix = (node) => {
    for (;;) {
      if (isOp('.')) { i++; const name = toks[i]; if (!name || (name.t !== 'id' && name.t !== 'kw')) throw new MacroError('expectedMember', ln); i++; node = { k: 'member', obj: node, name: name.t === 'kw' ? name.raw ?? name.v : name.v }; continue; }
      if (isOp('(')) { i++; const a = args(); if (!isOp(')')) throw new MacroError('expectedParen', ln); i++; node = { k: 'call', fn: node, args: a }; continue; }
      return node;
    }
  };
  const primary = () => {
    const tk = peek();
    if (!tk) throw new MacroError('expectedValue', ln);
    if (tk.t === 'num') { i++; return postfix({ k: 'lit', v: tk.v }); }
    if (tk.t === 'str') { i++; return postfix({ k: 'lit', v: tk.v }); }
    if (tk.t === 'date') { i++; const d = parseDateText(tk.v); if (d == null) throw new MacroError(`badDate:${tk.v}`, ln); return { k: 'lit', v: new VDate(d) }; }
    if (tk.t === 'bracket') { i++; return postfix({ k: 'eval', text: tk.v }); }
    if (isOpTk(tk, '(')) { i++; const e = expr(); if (!isOp(')')) throw new MacroError('expectedParen', ln); i++; return postfix({ k: 'paren', e }); }
    if (isOpTk(tk, '.')) { i++; const name = toks[i++]; if (!name) throw new MacroError('expectedMember', ln); return postfix({ k: 'member', obj: { k: 'with' }, name: name.raw ?? name.v }); }
    if (isOpTk(tk, '-') || isOpTk(tk, '+')) { i++; const e = power(); return tk.v === '-' ? { k: 'neg', x: e } : e; }
    if (isKw(tk, 'NOT')) { i++; return { k: 'not', x: compare() }; }
    if (isKw(tk, 'NEW')) { i++; return { k: 'new', cls: dotted() }; }
    if (isKw(tk, 'ME')) { i++; return postfix({ k: 'me' }); }
    if (isKw(tk, 'TYPEOF')) {
      i++;
      const x = postfix(primaryName());
      if (!isK('IS')) throw new MacroError('expectedIs', ln);
      i++;
      return { k: 'typeof', x, cls: dotted() };
    }
    if (isKw(tk, 'ERROR')) { i++; return postfix({ k: 'name', v: 'Error' }); }
    if (tk.t === 'id') { i++; return postfix({ k: 'name', v: tk.v }); }
    throw new MacroError(`unexpected:${tk.v}`, ln);
  };
  const primaryName = () => { const tk = toks[i]; if (isKw(tk, 'ME')) { i++; return { k: 'me' }; } if (!tk || tk.t !== 'id') throw new MacroError('expectedName', ln); i++; return { k: 'name', v: tk.v }; };
  const power = () => { let b = primary(); while (isOp('^')) { i++; b = { k: 'bin', op: '^', a: b, b: primary() }; } return b; };
  const unary = () => (isOp('-') ? (i++, { k: 'neg', x: unary() }) : isOp('+') ? (i++, unary()) : power());
  const mul = () => { let left = unary(); for (;;) { if (isOp('*') || isOp('/')) { const op = toks[i++].v; left = { k: 'bin', op, a: left, b: unary() }; } else return left; } };
  const idiv = () => { let left = mul(); while (isOp('\\')) { i++; left = { k: 'bin', op: '\\', a: left, b: mul() }; } return left; };
  const mod = () => { let left = idiv(); while (isK('MOD')) { i++; left = { k: 'bin', op: 'MOD', a: left, b: idiv() }; } return left; };
  const add = () => { let left = mod(); while (isOp('+') || isOp('-')) { const op = toks[i++].v; left = { k: 'bin', op, a: left, b: mod() }; } return left; };
  const concat = () => { let left = add(); while (isOp('&')) { i++; left = { k: 'bin', op: '&', a: left, b: add() }; } return left; };
  function compare() {
    let left = concat();
    for (;;) {
      const tk = peek();
      const op = tk && ((tk.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(tk.v)) || isKw(tk, 'IS') || isKw(tk, 'LIKE')) ? tk.v : null;
      if (!op) return left;
      i++;
      left = { k: 'bin', op, a: left, b: concat() };
    }
  }
  const not = () => (isK('NOT') ? (i++, { k: 'not', x: not() }) : compare());
  const level = (next, ops) => () => { let left = next(); for (;;) { const tk = peek(); if (!tk || tk.t !== 'kw' || !ops.includes(tk.v)) return left; i++; left = { k: 'bin', op: tk.v, a: left, b: next() }; } };
  const and = level(not, ['AND']);
  const or = level(and, ['OR']);
  const xor = level(or, ['XOR']);
  const eqv = level(xor, ['EQV']);
  const imp = level(eqv, ['IMP']);
  function expr() { return imp(); }
  const e = expr();
  return { e, pos: i };
}
/** One expression that must use every token. */
function wholeExpr(toks, ln) { const r = parseExpr(toks, 0, ln); if (r.pos < toks.length) throw new MacroError(`unexpected:${toks[r.pos].v}`, ln); return r.e; }

// ───────────────────────── declarations

/** Splits tokens at commas outside brackets. */
function splitTop(toks, sep = ',') {
  const out = []; let cur = []; let depth = 0;
  for (const tk of toks) {
    if (isOpTk(tk, '(')) depth++;
    if (isOpTk(tk, ')')) depth--;
    if (depth === 0 && isOpTk(tk, sep)) { out.push(cur); cur = []; continue; }
    cur.push(tk);
  }
  if (cur.length) out.push(cur);
  return out;
}
/** "name(dims) As [New] Type = value" (Dim, Public, Static, Const, Type fields, ReDim). */
function parseDecl(toks, ln, { constant = false } = {}) {
  return splitTop(toks).map((part) => {
    let j = 0;
    if (isKw(part[0], 'WITHEVENTS')) j++;
    const nameTk = part[j];
    if (!nameTk || (nameTk.t !== 'id' && nameTk.t !== 'kw')) throw new MacroError('expectedName', ln);
    const d = { name: String(nameTk.v).toUpperCase(), display: nameTk.raw ?? nameTk.v, dims: null, type: 'VARIANT', isNew: false, withEvents: j > 0 };
    j++;
    if (isOpTk(part[j], '(')) {
      let depth = 0; const inner = []; j++;
      for (; j < part.length; j++) { if (isOpTk(part[j], '(')) depth++; if (isOpTk(part[j], ')')) { if (depth === 0) break; depth--; } inner.push(part[j]); }
      j++;
      d.dims = inner.length ? splitTop(inner).map((dim) => {
        const to = dim.findIndex((tk) => isKw(tk, 'TO'));
        return to >= 0 ? [wholeExpr(dim.slice(0, to), ln), wholeExpr(dim.slice(to + 1), ln)] : [null, wholeExpr(dim, ln)];
      }) : [];
    }
    if (isKw(part[j], 'AS')) {
      j++;
      if (isKw(part[j], 'NEW')) { d.isNew = true; j++; }
      const names = [];
      while (part[j] && (part[j].t === 'id' || part[j].t === 'kw')) { names.push(String(part[j].v).toUpperCase()); j++; if (isOpTk(part[j], '.')) j++; else break; }
      d.type = names.join('.') || 'VARIANT';
      if (isOpTk(part[j], '*')) j += 2;
    }
    if (isOpTk(part[j], '=')) { d.init = wholeExpr(part.slice(j + 1), ln); j = part.length; }
    if (constant && !d.init) throw new MacroError('expectedValue', ln);
    return d;
  });
}
/** Parameters: [Optional] [ByVal | ByRef] [ParamArray] name[()] [As Type] [= default]. */
function parseParams(toks, ln) {
  return splitTop(toks).map((part) => {
    const p = { name: '', byVal: false, optional: false, paramArray: false, type: 'VARIANT', def: null };
    let j = 0;
    for (; j < part.length; j++) {
      if (isKw(part[j], 'OPTIONAL')) p.optional = true;
      else if (isKw(part[j], 'BYVAL')) p.byVal = true;
      else if (isKw(part[j], 'BYREF')) p.byVal = false;
      else if (isKw(part[j], 'PARAMARRAY')) p.paramArray = true;
      else break;
    }
    if (!part[j]) throw new MacroError('expectedName', ln);
    p.name = String(part[j].v).toUpperCase(); j++;
    if (isOpTk(part[j], '(')) j += 2;
    if (isKw(part[j], 'AS')) { j++; const names = []; while (part[j] && (part[j].t === 'id' || part[j].t === 'kw')) { names.push(String(part[j].v).toUpperCase()); j++; if (isOpTk(part[j], '.')) j++; else break; } p.type = names.join('.'); }
    if (isOpTk(part[j], '=')) p.def = wholeExpr(part.slice(j + 1), ln);
    return p;
  });
}

// ───────────────────────── program structure

/**
 * Parses a module into a program: { procs, props, vars, consts, classes, types, enums, sheets, base, compareText,
 * explicit }. Procedures are compiled to flat code at once, so mistakes show before a run.
 */
export function parseProgram(source) {
  const all = lines(source);
  const prog = { procs: {}, props: {}, vars: [], consts: [], classes: {}, types: {}, enums: {}, sheets: {}, events: [], base: 0, compareText: false, explicit: false };
  let i = 0;
  const endOf = (st, word) => isKw(st.toks[0], 'END') && isWord(st.toks[1], word);
  function scope(target, stop, allowBlocks) {
    while (i < all.length) {
      const st = all[i];
      if (st.label != null && !st.toks.length) { i++; continue; }
      if (stop && endOf(st, stop)) { i++; return; }
      const T = st.toks;
      let at = 0;
      while (['PUBLIC', 'PRIVATE', 'GLOBAL', 'FRIEND', 'STATIC'].includes(T[at]?.v) && T[at]?.t === 'kw') at++;
      const head = T[at];
      if (isKw(T[0], 'OPTION')) {
        const w = String(T[1]?.v ?? '').toUpperCase();
        if (w === 'BASE') prog.base = Number(T[2]?.v) === 1 ? 1 : 0;
        if (w === 'COMPARE') prog.compareText = String(T[2]?.v ?? '').toUpperCase() === 'TEXT';
        if (w === 'EXPLICIT') prog.explicit = true;
        i++; continue;
      }
      if (isWord(T[0], 'ATTRIBUTE') || isWord(T[0], 'VERSION') || /^DEF(INT|LNG|SNG|DBL|CUR|STR|BOOL|DATE|VAR|OBJ|BYTE|DEC|LNGLNG|LNGPTR)$/i.test(String(T[0]?.v ?? '')) || isKw(T[0], 'IMPLEMENTS') || isKw(head, 'DECLARE')) { i++; continue; }
      if (isKw(head, 'EVENT')) { prog.events.push(String(T[at + 1]?.v ?? '').toUpperCase()); i++; continue; }
      if (isKw(head, 'SUB') || isKw(head, 'FUNCTION') || isKw(head, 'PROPERTY')) { procedure(target, st, at); continue; }
      if (isKw(head, 'TYPE') && at + 1 < T.length && T[at + 1].t !== 'op') { typeBlock(st, at); continue; }
      if (isKw(head, 'ENUM')) { enumBlock(st, at); continue; }
      if (isKw(head, 'CONST')) { target.consts.push(...parseDecl(T.slice(at + 1), st.ln, { constant: true })); i++; continue; }
      if (isKw(head, 'DIM') || (at > 0 && head && !isKw(head, 'SUB'))) { target.vars.push(...parseDecl(T.slice(isKw(head, 'DIM') ? at + 1 : at), st.ln)); i++; continue; }
      if (allowBlocks && isWord(T[0], 'CLASS') && T[1]?.t === 'id') {
        const name = String(T[1].v);
        const cls = { name, procs: {}, props: {}, vars: [], consts: [] };
        i++;
        scope(cls, 'CLASS', false);
        prog.classes[name.toUpperCase()] = cls;
        continue;
      }
      if (allowBlocks && isWord(T[0], 'SHEET') && T[1]?.t === 'str') {
        const sh = { name: T[1].v, procs: {}, props: {}, vars: [], consts: [] };
        i++;
        scope(sh, 'SHEET', false);
        prog.sheets[sh.name.toUpperCase()] = sh;
        continue;
      }
      throw new MacroError('outsideSub', st.ln);
    }
    if (stop) throw new MacroError(`missingEnd${stop[0]}${stop.slice(1).toLowerCase()}`, all[all.length - 1]?.ln ?? 0);
  }
  function procedure(target, st, at) {
    const T = st.toks;
    let j = at;
    let kind = T[j].v === 'SUB' ? 'sub' : T[j].v === 'FUNCTION' ? 'function' : null;
    j++;
    if (!kind) { const w = T[j]?.v; kind = w === 'GET' || isWord(T[j], 'GET') ? 'get' : w === 'LET' ? 'let' : w === 'SET' ? 'set' : null; if (!kind) throw new MacroError('expectedName', st.ln); j++; }
    const nameTk = T[j];
    if (!nameTk || (nameTk.t !== 'id' && nameTk.t !== 'kw')) throw new MacroError('expectedName', st.ln);
    const name = nameTk.raw ?? nameTk.v;
    j++;
    let params = [];
    if (isOpTk(T[j], '(')) {
      let depth = 0; const inner = []; j++;
      for (; j < T.length; j++) { if (isOpTk(T[j], '(')) depth++; if (isOpTk(T[j], ')')) { if (depth === 0) break; depth--; } inner.push(T[j]); }
      j++;
      params = inner.length ? parseParams(inner, st.ln) : [];
    }
    let type = 'VARIANT';
    if (isKw(T[j], 'AS')) { type = String(T[j + 1]?.v ?? 'VARIANT').toUpperCase(); if (isOpTk(T[j + 2], '(')) type += '()'; }
    const endWord = kind === 'sub' ? 'SUB' : kind === 'function' ? 'FUNCTION' : 'PROPERTY';
    const body = [];
    i++;
    while (i < all.length && !(isKw(all[i].toks[0], 'END') && isWord(all[i].toks[1], endWord))) body.push(all[i++]);
    if (i >= all.length) throw new MacroError(kind === 'sub' ? 'missingEndSub' : kind === 'function' ? 'missingEndFunction' : 'missingEndProperty', st.ln);
    i++;
    const proc = { name, kind, params, type, line: st.ln, isStatic: T.slice(0, at).some((tk) => isKw(tk, 'STATIC')), isPrivate: T.slice(0, at).some((tk) => isKw(tk, 'PRIVATE')), statics: new Map(), ...compile(structure(body)) };
    const key = name.toUpperCase();
    if (kind === 'get' || kind === 'let' || kind === 'set') { (target.props[key] ??= {})[kind] = proc; return; }
    if (target.procs[key]) throw new MacroError(`duplicate:${name}`, st.ln);
    target.procs[key] = proc;
  }
  function typeBlock(st, at) {
    const name = String(st.toks[at + 1].v);
    const fields = [];
    i++;
    while (i < all.length && !(isKw(all[i].toks[0], 'END') && isKw(all[i].toks[1], 'TYPE'))) { if (all[i].toks.length) fields.push(...parseDecl(all[i].toks, all[i].ln)); i++; }
    if (i >= all.length) throw new MacroError('missingEndType', st.ln);
    i++;
    prog.types[name.toUpperCase()] = { name, fields };
  }
  function enumBlock(st, at) {
    const name = String(st.toks[at + 1]?.v ?? '');
    const members = [];
    i++;
    while (i < all.length && !(isKw(all[i].toks[0], 'END') && isKw(all[i].toks[1], 'ENUM'))) {
      const T = all[i].toks;
      if (T.length) members.push({ name: String(T[0].v).toUpperCase(), init: isOpTk(T[1], '=') ? wholeExpr(T.slice(2), all[i].ln) : null });
      i++;
    }
    if (i >= all.length) throw new MacroError('missingEndEnum', st.ln);
    i++;
    prog.enums[name.toUpperCase()] = members;
  }
  scope(prog, null, true);
  return prog;
}
/** Kept for the callers that only need to know the module is valid: the program (its procs) or an error. */
export const parseModule = parseProgram;

/** The Sub names of a module the Macros window lists (no parameters, not events of a sheet block), in order. */
export function macroNames(source) {
  try { return Object.values(parseProgram(source).procs).filter((p) => p.kind === 'sub' && !p.params.length && !p.isPrivate).map((p) => p.name); } catch { return []; }
}
/** How many procedures a module has (shown after Compile). */
export function procedureCount(source) {
  const prog = parseProgram(source);
  const count = (scope) => Object.keys(scope.procs).length + Object.values(scope.props).reduce((n, p) => n + Object.keys(p).length, 0);
  return count(prog) + Object.values(prog.classes).reduce((n, c) => n + count(c), 0) + Object.values(prog.sheets).reduce((n, s) => n + count(s), 0);
}

// ───────────────────────── statements

/** Builds structured statements from lines (If / For / Do / While / Select / With blocks, labels). */
function structure(list) {
  let i = 0;
  const kwAt = (st, k, at = 0) => isKw(st?.toks[at], k);
  function until(stop) {
    const out = [];
    while (i < list.length) {
      const st = list[i];
      if (st.label != null && !st.toks.length) { out.push({ k: 'label', name: st.label, ln: st.ln }); i++; continue; }
      if (stop(st)) return out;
      i++;
      out.push(one(st));
    }
    if (stop !== never) throw new MacroError('missingEnd', list[list.length - 1]?.ln ?? 0);
    return out;
  }
  const never = () => false;
  const endIf = (s) => kwAt(s, 'END') && kwAt(s, 'IF', 1);
  function oneLine(toks, ln) {
    // The statements of a one-line If arm, split at ":".
    const out = []; let cur = [];
    for (const tk of toks) { if (isOpTk(tk, ':')) { if (cur.length) out.push(one({ toks: cur, ln })); cur = []; } else cur.push(tk); }
    if (cur.length) out.push(one({ toks: cur, ln }));
    return out;
  }
  function one(st) {
    const T = st.toks; const ln = st.ln;
    if (kwAt(st, 'IF')) {
      const thenAt = T.findIndex((tk) => isKw(tk, 'THEN'));
      if (thenAt < 0) throw new MacroError('expectedThen', ln);
      const cond = wholeExpr(T.slice(1, thenAt), ln);
      if (thenAt < T.length - 1) {
        const rest = T.slice(thenAt + 1);
        // The Else of this If (not one inside a nested one-line If).
        let depth = 0; let elseAt = -1;
        rest.forEach((tk, k) => { if (elseAt >= 0) return; if (isKw(tk, 'IF')) depth++; if (isKw(tk, 'ELSE')) { if (depth === 0) elseAt = k; else depth--; } });
        const a = elseAt >= 0 ? rest.slice(0, elseAt) : rest;
        const b = elseAt >= 0 ? rest.slice(elseAt + 1) : null;
        return { k: 'if', arms: [{ cond, body: oneLine(a, ln) }], other: b ? oneLine(b, ln) : null, ln };
      }
      const arms = [{ cond, body: until((s) => kwAt(s, 'ELSEIF') || kwAt(s, 'ELSE') || endIf(s)) }];
      let other = null;
      for (;;) {
        const s = list[i];
        if (!s) throw new MacroError('missingEndIf', ln);
        if (kwAt(s, 'ELSEIF')) { i++; const th = s.toks.findIndex((tk) => isKw(tk, 'THEN')); arms.push({ cond: wholeExpr(s.toks.slice(1, th < 0 ? s.toks.length : th), s.ln), body: until((x) => kwAt(x, 'ELSEIF') || kwAt(x, 'ELSE') || endIf(x)) }); continue; }
        if (kwAt(s, 'ELSE')) { i++; other = until(endIf); continue; }
        if (endIf(s)) { i++; break; }
      }
      return { k: 'if', arms, other, ln };
    }
    if (kwAt(st, 'FOR')) {
      const endFor = (s) => kwAt(s, 'NEXT');
      if (kwAt(st, 'EACH', 1)) {
        const inAt = T.findIndex((tk) => isKw(tk, 'IN'));
        const target = wholeExpr(T.slice(2, inAt), ln);
        const src = wholeExpr(T.slice(inAt + 1), ln);
        const body = until(endFor); i++;
        return { k: 'foreach', target, src, body, ln };
      }
      const eq = T.findIndex((tk) => isOpTk(tk, '='));
      const toAt = T.findIndex((tk) => isKw(tk, 'TO'));
      const stepAt = T.findIndex((tk) => isKw(tk, 'STEP'));
      if (eq < 0 || toAt < 0) throw new MacroError('expectedTo', ln);
      const target = wholeExpr(T.slice(1, eq), ln);
      const from = wholeExpr(T.slice(eq + 1, toAt), ln);
      const to = wholeExpr(T.slice(toAt + 1, stepAt < 0 ? T.length : stepAt), ln);
      const step = stepAt >= 0 ? wholeExpr(T.slice(stepAt + 1), ln) : { k: 'lit', v: 1 };
      const body = until(endFor); i++;
      return { k: 'for', target, from, to, step, body, ln };
    }
    if (kwAt(st, 'DO')) {
      const pre = kwAt(st, 'WHILE', 1) ? 'while' : kwAt(st, 'UNTIL', 1) ? 'until' : null;
      const cond = pre ? wholeExpr(T.slice(2), ln) : null;
      const body = until((s) => kwAt(s, 'LOOP'));
      const end = list[i++];
      const post = kwAt(end, 'WHILE', 1) ? 'while' : kwAt(end, 'UNTIL', 1) ? 'until' : null;
      return { k: 'do', pre, cond, post, postCond: post ? wholeExpr(end.toks.slice(2), end.ln) : null, body, ln };
    }
    if (kwAt(st, 'WHILE')) { const cond = wholeExpr(T.slice(1), ln); const body = until((s) => kwAt(s, 'WEND')); i++; return { k: 'do', pre: 'while', cond, body, ln }; }
    if (kwAt(st, 'SELECT')) {
      const subject = wholeExpr(T.slice(isKw(T[1], 'CASE') ? 2 : 1), ln);
      const cases = []; let other = null;
      const caseEnd = (x) => kwAt(x, 'CASE') || (kwAt(x, 'END') && kwAt(x, 'SELECT', 1));
      until(caseEnd);
      for (;;) {
        const s = list[i];
        if (!s) throw new MacroError('missingEndSelect', ln);
        if (kwAt(s, 'END') && kwAt(s, 'SELECT', 1)) { i++; break; }
        i++;
        if (kwAt(s, 'CASE') && kwAt(s, 'ELSE', 1)) { other = until(caseEnd); continue; }
        const tests = splitTop(s.toks.slice(1)).map((part) => {
          if (isKw(part[0], 'IS')) return { op: part[1].v, e: wholeExpr(part.slice(2), s.ln) };
          const to = part.findIndex((tk) => isKw(tk, 'TO'));
          if (to >= 0) return { from: wholeExpr(part.slice(0, to), s.ln), to: wholeExpr(part.slice(to + 1), s.ln) };
          if (part[0]?.t === 'op' && ['<', '>', '<=', '>=', '<>', '='].includes(part[0].v)) return { op: part[0].v, e: wholeExpr(part.slice(1), s.ln) };
          return { op: '=', e: wholeExpr(part, s.ln) };
        });
        cases.push({ tests, body: until(caseEnd) });
      }
      return { k: 'select', subject, cases, other, ln };
    }
    if (kwAt(st, 'WITH')) { const obj = wholeExpr(T.slice(1), ln); const body = until((s) => kwAt(s, 'END') && kwAt(s, 'WITH', 1)); i++; return { k: 'with', obj, body, ln }; }
    if (kwAt(st, 'EXIT')) return { k: 'exit', what: String(T[1]?.v ?? 'SUB').toUpperCase(), ln };
    if (kwAt(st, 'DIM') || kwAt(st, 'STATIC') || ((kwAt(st, 'PRIVATE') || kwAt(st, 'PUBLIC')) && !kwAt(st, 'CONST', 1))) return { k: 'dim', vars: parseDecl(T.slice(1), ln), isStatic: kwAt(st, 'STATIC'), ln };
    if (kwAt(st, 'CONST') || kwAt(st, 'CONST', 1)) return { k: 'const', vars: parseDecl(T.slice(kwAt(st, 'CONST') ? 1 : 2), ln, { constant: true }), ln };
    if (kwAt(st, 'REDIM')) {
      const preserve = kwAt(st, 'PRESERVE', 1);
      return { k: 'redim', preserve, vars: parseDecl(T.slice(preserve ? 2 : 1), ln), ln };
    }
    if (kwAt(st, 'ERASE')) return { k: 'erase', names: splitTop(T.slice(1)).map((p) => String(p[0].v).toUpperCase()), ln };
    if (kwAt(st, 'ON') && kwAt(st, 'ERROR', 1)) {
      if (kwAt(st, 'RESUME', 2)) return { k: 'onerror', mode: 'next', ln };
      if (kwAt(st, 'GOTO', 2)) {
        const tk = T[3];
        if (tk?.t === 'num' && tk.v === 0) return { k: 'onerror', mode: 'off', ln };
        if (isOpTk(tk, '-')) return { k: 'onerror', mode: 'reset', ln };
        return { k: 'onerror', mode: 'goto', label: String(tk?.v ?? '').toUpperCase(), ln };
      }
      throw new MacroError('badStatement', ln);
    }
    if (kwAt(st, 'GOTO')) return { k: 'goto', label: String(T[1]?.v ?? '').toUpperCase(), ln };
    if (kwAt(st, 'RESUME')) {
      if (!T[1] || (T[1].t === 'num' && T[1].v === 0)) return { k: 'resume', mode: 'here', ln };
      if (isKw(T[1], 'NEXT')) return { k: 'resume', mode: 'next', ln };
      return { k: 'resume', mode: 'label', label: String(T[1].v).toUpperCase(), ln };
    }
    if (kwAt(st, 'STOP')) return { k: 'nop', ln };
    if (kwAt(st, 'END') && T.length === 1) return { k: 'end', ln };
    if (kwAt(st, 'RAISEEVENT')) { const e = wholeExpr(T.slice(1), ln); return { k: 'raise', name: String((e.fn ?? e).v).toUpperCase(), args: e.args ?? [], ln }; }
    if (kwAt(st, 'CALL')) return { k: 'call', e: wholeExpr(T.slice(1), ln), ln };
    if (kwAt(st, 'SET')) return assignment(T.slice(1), ln, true);
    if (kwAt(st, 'LET')) return assignment(T.slice(1), ln, false);
    if (kwAt(st, 'ELSE') || kwAt(st, 'ELSEIF') || kwAt(st, 'NEXT') || kwAt(st, 'LOOP') || kwAt(st, 'WEND') || kwAt(st, 'CASE') || kwAt(st, 'END')) throw new MacroError(`unexpected:${T[0].raw ?? T[0].v}`, ln);
    return assignment(T, ln, false);
  }
  function assignment(T, ln, isSet) {
    // target = value, or a call without brackets: Name arg1, arg2 / obj.Method arg, Named:=value / Debug.Print a; b
    let depth = 0; let eq = -1;
    for (let k = 0; k < T.length; k++) { if (isOpTk(T[k], '(')) depth++; else if (isOpTk(T[k], ')')) depth--; else if (depth === 0 && isOpTk(T[k], '=')) { eq = k; break; } }
    // "Debug.Print a, b = c": the part before "=" is no single target, so it is a call with a comparison.
    let target = null;
    if (eq > 0) { try { target = wholeExpr(T.slice(0, eq), ln); } catch (e) { if (isSet) throw e; } }
    if (target) return { k: 'set', target, value: wholeExpr(T.slice(eq + 1), ln), isSet, ln };
    const head = parseExpr(T, 0, ln);
    if (head.pos >= T.length) return { k: 'call', e: head.e, ln };
    // "Foo (x)" parsed as Foo((x)): a bare call whose first argument is in brackets — parse again as name + arguments.
    let fn = head.e; let j = head.pos;
    if (fn.k === 'call' && fn.fn.k !== 'call' && isOpTk(T[1], '(') && T[0].t === 'id') { fn = fn.fn; j = 1; }
    else if (fn.k === 'call' && fn.fn.k === 'member') { const p = parseExpr(T, 0, ln); fn = p.e; j = p.pos; }
    const args = [];
    while (j < T.length) {
      if (isOpTk(T[j], ',') || isOpTk(T[j], ';')) { if (isOpTk(T[j - 1], ',') || j === head.pos) args.push({ k: 'missing' }); j++; continue; }
      if ((T[j].t === 'id' || T[j].t === 'kw') && isOpTk(T[j + 1], ':=')) { const r = parseExpr(T, j + 2, ln); args.push({ k: 'named', name: String(T[j].v).toUpperCase(), e: r.e }); j = r.pos; continue; }
      if (isKw(T[j], 'BYVAL')) { j++; continue; }
      const r = parseExpr(T, j, ln); args.push(r.e); j = r.pos;
    }
    return { k: 'call', e: { k: 'call', fn, args, bare: true }, ln };
  }
  return until(never);
}

/** Flat code for a procedure body: plain statements and jumps (so GoTo, On Error and Resume work anywhere). */
function compile(list) {
  const code = [];
  const labels = {};
  const loops = [];
  let wd = 0; let slots = 0;
  const emit = (ins) => { ins.wd = wd; code.push(ins); return ins; };
  function block(stmts) { for (const st of stmts) one(st); }
  function one(st) {
    switch (st.k) {
      case 'label': labels[st.name] = { at: code.length, wd }; return;
      case 'if': {
        const ends = [];
        for (const arm of st.arms) { const j = emit({ op: 'jf', cond: arm.cond, ln: st.ln }); block(arm.body); ends.push(emit({ op: 'jmp', ln: st.ln })); j.to = code.length; }
        if (st.other) block(st.other);
        ends.forEach((e) => { e.to = code.length; });
        return;
      }
      case 'for': {
        const slot = slots++;
        const init = emit({ op: 'forinit', st, slot, ln: st.ln });
        const loop = { kind: 'FOR', exits: [] }; loops.push(loop);
        const start = code.length;
        block(st.body);
        emit({ op: 'fornext', st, slot, to: start, ln: st.ln });
        loops.pop();
        init.exit = code.length; loop.exits.forEach((e) => { e.to = code.length; });
        return;
      }
      case 'foreach': {
        const slot = slots++;
        const init = emit({ op: 'eachinit', st, slot, ln: st.ln });
        const loop = { kind: 'FOR', exits: [] }; loops.push(loop);
        const start = code.length;
        block(st.body);
        emit({ op: 'eachnext', st, slot, to: start, ln: st.ln });
        loops.pop();
        init.exit = code.length; loop.exits.forEach((e) => { e.to = code.length; });
        return;
      }
      case 'do': {
        const loop = { kind: 'DO', exits: [] }; loops.push(loop);
        const top = code.length;
        let pre = null;
        if (st.pre) pre = emit({ op: st.pre === 'while' ? 'jf' : 'jt', cond: st.cond, ln: st.ln });
        block(st.body);
        if (st.post) emit({ op: st.post === 'while' ? 'jt' : 'jf', cond: st.postCond, to: top, ln: st.ln });
        else emit({ op: 'jmp', to: top, ln: st.ln });
        loops.pop();
        if (pre) pre.to = code.length;
        loop.exits.forEach((e) => { e.to = code.length; });
        return;
      }
      case 'select': {
        const slot = slots++;
        emit({ op: 'eval', e: st.subject, slot, ln: st.ln });
        const ends = [];
        for (const cs of st.cases) { const j = emit({ op: 'case', slot, tests: cs.tests, ln: st.ln }); block(cs.body); ends.push(emit({ op: 'jmp', ln: st.ln })); j.to = code.length; }
        if (st.other) block(st.other);
        ends.forEach((e) => { e.to = code.length; });
        return;
      }
      case 'with': emit({ op: 'with', obj: st.obj, ln: st.ln }); wd++; block(st.body); wd--; emit({ op: 'endwith', ln: st.ln }); return;
      case 'exit': {
        if (st.what === 'FOR' || st.what === 'DO') {
          const loop = [...loops].reverse().find((l) => l.kind === st.what);
          if (!loop) throw new MacroError(`exitOutside:${st.what}`, st.ln);
          loop.exits.push(emit({ op: 'jmp', ln: st.ln }));
          return;
        }
        emit({ op: 'ret', ln: st.ln });
        return;
      }
      case 'goto': emit({ op: 'goto', label: st.label, ln: st.ln }); return;
      case 'onerror': emit({ op: 'onerror', mode: st.mode, label: st.label, ln: st.ln }); return;
      case 'resume': emit({ op: 'resume', mode: st.mode, label: st.label, ln: st.ln }); return;
      case 'end': emit({ op: 'end', ln: st.ln }); return;
      case 'nop': return;
      default: emit({ op: 'st', st, ln: st.ln });
    }
  }
  block(list);
  emit({ op: 'ret', ln: 0 });
  for (const ins of code) {
    if ((ins.op === 'goto' || (ins.op === 'onerror' && ins.mode === 'goto') || (ins.op === 'resume' && ins.mode === 'label'))) {
      const target = labels[ins.label];
      if (!target) throw new MacroError(`noLabel:${ins.label}`, ins.ln);
      ins.to = target.at;
    }
  }
  return { code, labels, slots };
}

// ───────────────────────── running

class EndRun { }
class ExitProc { }

const box1 = (r, c) => ({ r0: r, c0: c, r1: r, c1: c });
const MAX_ROWS = 1048576; const MAX_COLS = 16384;
const boxAddress = (b, absR = true, absC = true) => {
  const one = (r, c) => `${absC ? '$' : ''}${columnLetter(c)}${absR ? '$' : ''}${r + 1}`;
  if (b.c0 === 0 && b.c1 >= MAX_COLS - 1) return `${absR ? '$' : ''}${b.r0 + 1}:${absR ? '$' : ''}${b.r1 + 1}`;
  if (b.r0 === 0 && b.r1 >= MAX_ROWS - 1) return `${absC ? '$' : ''}${columnLetter(b.c0)}:${absC ? '$' : ''}${columnLetter(b.c1)}`;
  return b.r0 === b.r1 && b.c0 === b.c1 ? one(b.r0, b.c0) : `${one(b.r0, b.c0)}:${one(b.r1, b.c1)}`;
};
const plainAddress = (b) => boxAddress(b, false, false);
const quoteName = (n) => (/^[A-Za-z_][\w.]*$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`);
const XL = { XLDOWN: -4121, XLUP: -4162, XLTORIGHT: -4161, XLTOLEFT: -4159, XLCENTER: -4108, XLLEFT: -4131, XLRIGHT: -4152, XLTOP: -4160, XLBOTTOM: -4107, XLGENERAL: 1, XLJUSTIFY: -4130,
  XLASCENDING: 1, XLDESCENDING: 2, XLYES: 1, XLNO: 2, XLGUESS: 0, XLVALUES: -4163, XLFORMULAS: -4123, XLCOMMENTS: -4144, XLWHOLE: 1, XLPART: 2, XLBYROWS: 1, XLBYCOLUMNS: 2, XLNEXT: 1, XLPREVIOUS: 2,
  XLSHIFTDOWN: -4121, XLSHIFTTORIGHT: -4161, XLSHIFTUP: -4162, XLSHIFTTOLEFT: -4159, XLPASTEALL: -4104, XLPASTEVALUES: -4163, XLPASTEFORMATS: -4122, XLPASTEFORMULAS: -4123,
  XLCELLTYPECONSTANTS: 2, XLCELLTYPEFORMULAS: -4123, XLCELLTYPEBLANKS: 4, XLCELLTYPELASTCELL: 11, XLCELLTYPEVISIBLE: 12, XLCELLTYPECOMMENTS: -4144,
  XLCONTINUOUS: 1, XLLINESTYLENONE: -4142, XLNONE: -4142, XLTHIN: 2, XLMEDIUM: -4138, XLTHICK: 4, XLHAIRLINE: 1, XLDASH: -4115, XLDOT: -4118, XLDOUBLE: -4119,
  XLEDGELEFT: 7, XLEDGETOP: 8, XLEDGEBOTTOM: 9, XLEDGERIGHT: 10, XLINSIDEVERTICAL: 11, XLINSIDEHORIZONTAL: 12, XLDIAGONALDOWN: 5, XLDIAGONALUP: 6,
  XLCALCULATIONAUTOMATIC: -4105, XLCALCULATIONMANUAL: -4135, XLSHEETVISIBLE: -1, XLSHEETHIDDEN: 0, XLSHEETVERYHIDDEN: 2, XLAND: 1, XLOR: 2, XLFILLDEFAULT: 0, XLFILLSERIES: 2, XLFILLCOPY: 1,
  XLWORKSHEET: -4167, XLA1: 1, XLR1C1: -4150, XLUNDERLINESTYLESINGLE: 2, XLUNDERLINESTYLENONE: -4142, XLTOP10ITEMS: 3, XLFILTERVALUES: 7, XLMANUAL: -4135, XLAUTOMATIC: -4105, XLSOLID: 1, XLPATTERNNONE: -4142,
  XLCOLORINDEXNONE: -4142, XLCOLORINDEXAUTOMATIC: -4105, XLTHEMECOLORACCENT1: 5 };
const CONSTS = { VBCRLF: '\r\n', VBNEWLINE: '\r\n', VBLF: '\n', VBCR: '\r', VBTAB: '\t', VBNULLSTRING: '', VBNULLCHAR: '\0', VBBACK: '\b', VBFORMFEED: '\f', VBVERTICALTAB: '\v', TRUE: true, FALSE: false, NOTHING: null, EMPTY: null, NULL: NULLV,
  VBRED: 255, VBGREEN: 65280, VBBLUE: 16711680, VBBLACK: 0, VBWHITE: 16777215, VBYELLOW: 65535, VBCYAN: 16776960, VBMAGENTA: 16711935,
  VBOK: 1, VBCANCEL: 2, VBABORT: 3, VBRETRY: 4, VBIGNORE: 5, VBYES: 6, VBNO: 7, VBOKONLY: 0, VBOKCANCEL: 1, VBABORTRETRYIGNORE: 2, VBYESNOCANCEL: 3, VBYESNO: 4, VBRETRYCANCEL: 5,
  VBCRITICAL: 16, VBQUESTION: 32, VBEXCLAMATION: 48, VBINFORMATION: 64, VBDEFAULTBUTTON1: 0, VBDEFAULTBUTTON2: 256, VBDEFAULTBUTTON3: 512, VBAPPLICATIONMODAL: 0, VBSYSTEMMODAL: 4096,
  VBBINARYCOMPARE: 0, VBTEXTCOMPARE: 1, VBUPPERCASE: 1, VBLOWERCASE: 2, VBPROPERCASE: 3, VBSUNDAY: 1, VBMONDAY: 2, VBTUESDAY: 3, VBWEDNESDAY: 4, VBTHURSDAY: 5, VBFRIDAY: 6, VBSATURDAY: 7, VBUSESYSTEMDAYOFWEEK: 0,
  VBEMPTY: 0, VBNULL: 1, VBINTEGER: 2, VBLONG: 3, VBSINGLE: 4, VBDOUBLE: 5, VBCURRENCY: 6, VBDATE: 7, VBSTRING: 8, VBOBJECT: 9, VBERROR: 10, VBBOOLEAN: 11, VBVARIANT: 12, VBDECIMAL: 14, VBBYTE: 17, VBARRAY: 8192,
  VBOBJECTERROR: -2147221504, VBGENERALDATE: 0, VBLONGDATE: 1, VBSHORTDATE: 2, VBLONGTIME: 3, VBSHORTTIME: 4, VBUSEDEFAULT: -2, VBTRUE: -1, VBFALSE: 0, ...XL };
/** Named formats of Format(). */
const NAMED_FORMATS = { 'GENERAL NUMBER': 'General', CURRENCY: '$#,##0.00;($#,##0.00)', FIXED: '0.00', STANDARD: '#,##0.00', PERCENT: '0.00%', SCIENTIFIC: '0.00E+00', 'SHORT DATE': 'yyyy-mm-dd',
  'MEDIUM DATE': 'dd-mmm-yy', 'LONG DATE': 'dddd, mmmm d, yyyy', 'GENERAL DATE': 'yyyy-mm-dd hh:mm:ss', 'SHORT TIME': 'hh:mm', 'MEDIUM TIME': 'h:mm AM/PM', 'LONG TIME': 'h:mm:ss AM/PM' };
const QB = [0, 8388608, 32768, 8421376, 128, 8388736, 32896, 12632256, 8421504, 16711680, 65280, 16776960, 255, 16711935, 65535, 16777215];
const PALETTE = [0, 0, 16777215, 255, 65280, 16711680, 65535, 16711935, 16776960, 128, 32768, 8388608, 32896, 8388736, 8421376, 12632256, 8421504, 16751001, 6697881, 13434879, 16777164, 6684774,
  8421631, 13395456, 16764108, 8388608, 16711935, 65535, 16776960, 8388736, 128, 8421376, 16711680, 16763904, 16777164, 13434828, 10092543, 16764057, 13408767, 16751052, 10079487, 16737843, 13421619,
  52377, 52479, 39423, 26367, 10053222, 9868950, 6697728, 6723891, 13056, 13107, 13209, 6697881, 10040115, 3355443];
const colorHex = (v) => { if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase(); const n = Math.trunc(Number(v) || 0); return `#${[n & 255, (n >> 8) & 255, (n >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('')}`; };
const colorNumber = (hex) => { const m = /^#([0-9a-f]{6})$/i.exec(String(hex ?? '')); if (!m) return 16777215; return parseInt(m[1].slice(0, 2), 16) + parseInt(m[1].slice(2, 4), 16) * 256 + parseInt(m[1].slice(4, 6), 16) * 65536; };
const isDateFormat = (f) => f && (['date', 'time', 'datetime'].includes(f.fmt) || (f.fmt === 'custom' && /[yd]|m{3,}|h:|:s/i.test(f.code ?? '') && !/[0#]/.test(f.code ?? '')));

/**
 * Runs a Sub (or works out a Function) of a module against `env` (see the top of this file). `sheet`: the sheet
 * block whose procedure it is (events). Steps are limited (`maxSteps`) so a loop that never ends stops with an error.
 */
export function runMacro(source, name, env, { args = [], maxSteps = 2000000, sheet = null } = {}) {
  const prog = typeof source === 'string' ? parseProgram(source) : source;
  const rt = runtime(prog, env, maxSteps);
  return rt.call(name, args, sheet);
}
/** Which procedure handles an event on a sheet: { name, sheet } or null. */
export function eventHandler(source, event, sheetName = null) {
  let prog;
  try { prog = typeof source === 'string' ? parseProgram(source) : source; } catch { return null; }
  const key = String(event).toUpperCase();
  if (key.startsWith('WORKSHEET_') && sheetName) {
    const block = prog.sheets[String(sheetName).toUpperCase()];
    if (block?.procs[key]) return { name: block.procs[key].name, sheet: block.name };
  }
  if (prog.procs[key]) return { name: prog.procs[key].name, sheet: null };
  return null;
}

function runtime(prog, env, maxSteps) {
  let steps = 0;
  const tick = (ln) => { if (++steps > maxSteps) throw new MacroError('tooLong', ln); };
  const pages = env.pages;
  env.selection ??= { sheet: pages[env.active ?? 0]?.name, box: box1(0, 0), active: { r: 0, c: 0 } };
  const ui = env.ui ?? {};
  for (const p of pages) { p.sheet = p.sheet ? cloneSheet(p.sheet) : emptySheet(); p.cells = (p.cells ?? []).map((row) => [...(row ?? [])]); }
  const errObj = { kind: 'err', number: 0, description: '', source: '' };
  const app = { kind: 'app', screenUpdating: true, displayAlerts: true, enableEvents: env.enableEvents ?? true, calculation: -4105, statusBar: false, cutCopyMode: false };
  const moduleVars = new Map(); const moduleTypes = new Map();
  const consts = new Map();
  let clipboard = null;
  let lastFind = null;

  // ── the workbook
  const activeName = () => pages[env.active ?? 0]?.name;
  const pageIndex = (name) => pages.findIndex((p) => p.name.toUpperCase() === String(name ?? '').toUpperCase());
  const pageOf = (name, ln) => { const i = pageIndex(name ?? activeName()); if (i < 0) throw new MacroError(`noSheet:${name}`, ln); return pages[i]; };
  const fresh = (p) => {
    if (p.stale && !p.recalcing) {
      p.recalcing = true;
      try { p.cells = recalcSheet(p.cells, p.sheet); } finally { p.recalcing = false; }
      p.stale = false;
    }
    return p;
  };
  const touch = (p) => { p.changed = true; if (Object.keys(p.sheet.formulas).length) p.stale = true; };
  const guard = (p, r, c, ln) => {
    if (env.readOnly) throw new MacroError('readOnly', ln);
    if (p.sheet.protect?.on && !p.sheet.formats[cellKey(r, c)]?.unlocked) throw new MacroError('protected', ln);
  };
  const raw = (p, r, c) => fresh(p).cells[r]?.[c] ?? null;
  const read = (p, r, c) => {
    const v = raw(p, r, c);
    if (v === 'TRUE') return true;
    if (v === 'FALSE') return false;
    if (typeof v === 'number' && isDateFormat(p.sheet.formats[cellKey(r, c)])) return new VDate(v);
    if (v && typeof v === 'object') return cellText(v);
    return v;
  };
  const cellValue = (p, r, c, v) => {
    if (v instanceof VDate) {
      if (!isDateFormat(p.sheet.formats[cellKey(r, c)])) setFormat(p, r, c, { fmt: 'custom', code: v.v % 1 ? (Math.abs(v.v) < 1 ? 'hh:mm:ss' : 'yyyy-mm-dd hh:mm:ss') : 'yyyy-mm-dd' });
      return v.v;
    }
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (v == null || v === MISSING) return null;
    if (typeof v === 'string') return r === 0 ? (v === '' ? null : v) : parseInput(v);
    if (typeof v === 'number') return r === 0 ? numText(v) : v;
    if (v === NULLV) return null;
    if (v?.kind === 'range') return cellValue(p, r, c, v.value());
    throw new MacroError('typeMismatch');
  };
  const putCell = (p, r, c, v, ln) => {
    guard(p, r, c, ln);
    if (typeof v === 'string' && r > 0 && isFormula(v)) { writeFormula(p, r, c, v, ln); return; }
    while (p.cells.length <= r) p.cells.push([]);
    p.cells[r][c] = cellValue(p, r, c, v);
    delete p.sheet.formulas[cellKey(r, c)];
    touch(p);
  };
  const writeFormula = (p, r, c, f, ln) => {
    guard(p, r, c, ln);
    while (p.cells.length <= r) p.cells.push([]);
    if (f && isFormula(f) && r > 0) { p.sheet.formulas[cellKey(r, c)] = f.trim().replace(/^=\s*/, '='); p.cells[r][c] = null; p.stale = true; p.changed = true; return; }
    delete p.sheet.formulas[cellKey(r, c)];
    p.cells[r][c] = cellValue(p, r, c, f);
    touch(p);
  };
  const formatOf = (p, r, c) => p.sheet.formats[cellKey(r, c)] ?? {};
  function setFormat(p, r, c, patch) {
    const key = cellKey(r, c);
    const f = { ...(p.sheet.formats[key] ?? {}), ...patch };
    for (const k of Object.keys(f)) if (f[k] == null || f[k] === false) delete f[k];
    if (Object.keys(f).length) p.sheet.formats[key] = f; else delete p.sheet.formats[key];
    p.changed = true;
  }
  const used = (p) => {
    let r1 = -1; let c1 = -1;
    fresh(p).cells.forEach((row, r) => row?.forEach((v, c) => { if (v != null && v !== '') { r1 = Math.max(r1, r); c1 = Math.max(c1, c); } }));
    for (const key of Object.keys(p.sheet.formulas)) { const [r, c] = splitKey(key); r1 = Math.max(r1, r); c1 = Math.max(c1, c); }
    return { r0: 0, c0: 0, r1: Math.max(0, r1), c1: Math.max(0, c1) };
  };
  /** Book reader for formulas (other sheets as they are in this run). */
  const bookReader = (name) => { const i = pageIndex(name); if (i < 0) return null; const p = fresh(pages[i]); return p.cells; };
  function evalFormula(text, p) {
    const f = String(text).startsWith('=') ? String(text) : `=${text}`;
    fresh(p);
    const book = (name) => { const i = pageIndex(name); if (i < 0) return null; const q = fresh(pages[i]); return { get: (r, c) => q.cells[r]?.[c] ?? null, rows: q.cells.length, cols: Math.max(0, ...q.cells.map((r) => r?.length ?? 0)) }; };
    return withNames(p.sheet.names, () => evaluate(f, { get: (r, c) => p.cells[r]?.[c] ?? null, bounds: () => ({ rows: p.cells.length, cols: Math.max(0, ...p.cells.map((r) => r?.length ?? 0)) }), book }));
  }
  const formulaValue = (v) => (v === 'TRUE' ? true : v === 'FALSE' ? false : v);

  // ── objects
  const rangeOf = (sheet, box, areas = null) => {
    const rg = { kind: 'range', sheet, box, areas: areas && areas.length > 1 ? areas : null };
    rg.value = () => read(pageOf(sheet), box.r0, box.c0);
    return rg;
  };
  const areasOf = (rg) => rg.areas ?? [rg.box];
  const eachCell = (rg, fn) => { for (const b of areasOf(rg)) for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) fn(r, c); };
  const sheetObj = (name) => ({ kind: 'sheet', name });
  const pageOfObj = (o, ln) => pageOf(o.sheet ?? o.name, ln);
  const parseAddr = (text, ln) => {
    const s = String(text).replace(/\$/g, '').trim();
    const bang = s.lastIndexOf('!');
    const sheet = bang >= 0 ? s.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'") : null;
    const body = bang >= 0 ? s.slice(bang + 1) : s;
    const parts = body.split(',');
    const boxes = parts.map((part) => {
      const t = part.trim();
      if (/^\d+:\d+$/.test(t)) { const [a, b] = t.split(':').map(Number); return { r0: Math.min(a, b) - 1, r1: Math.max(a, b) - 1, c0: 0, c1: MAX_COLS - 1 }; }
      if (/^[A-Za-z]+:[A-Za-z]+$/.test(t)) { const [a, b] = t.split(':').map((x) => columnIndex(x.toUpperCase())); return { r0: 0, r1: MAX_ROWS - 1, c0: Math.min(a, b), c1: Math.max(a, b) }; }
      const b = parseRange(t.toUpperCase());
      if (!b || !Number.isFinite(b.r1) || !Number.isFinite(b.c1)) return null;
      return { r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 };
    });
    if (boxes.some((b) => !b)) return null;
    return { sheet, boxes };
  };
  const nameRange = (p, name) => {
    for (const q of [p, ...pages]) {
      const ref = q.sheet.names?.[String(name).toUpperCase()] ?? Object.entries(q.sheet.names ?? {}).find(([k]) => k.toUpperCase() === String(name).toUpperCase())?.[1];
      if (ref) { const a = parseAddr(String(ref).replace(/^=/, ''), 0); if (a) return rangeOf(a.sheet ? pageOf(a.sheet).name : q.name, a.boxes[0], a.boxes); }
    }
    return null;
  };
  function rangeFrom(sheet, args, ln, base = null) {
    if (args.length >= 2 && args[0]?.kind === 'range' && args[1]?.kind === 'range') {
      const a = args[0].box; const b = args[1].box;
      return rangeOf(args[0].sheet, { r0: Math.min(a.r0, b.r0), c0: Math.min(a.c0, b.c0), r1: Math.max(a.r1, b.r1), c1: Math.max(a.c1, b.c1) });
    }
    if (args.length >= 2) {
      const a = rangeFrom(sheet, [args[0]], ln, base); const b = rangeFrom(sheet, [args[1]], ln, base);
      return rangeFrom(sheet, [a, b], ln);
    }
    if (args[0]?.kind === 'range') return args[0];
    const text = toStr(args[0], ln);
    const a = parseAddr(text, ln);
    if (!a) { const named = nameRange(pageOf(sheet, ln), text); if (named) return named; throw new MacroError(`badRange:${text}`, ln); }
    const sh = a.sheet ? pageOf(a.sheet, ln).name : sheet;
    const boxes = base ? a.boxes.map((b) => ({ r0: b.r0 + base.r0, c0: b.c0 + base.c0, r1: b.r1 + base.r0, c1: b.c1 + base.c0 })) : a.boxes;
    return rangeOf(sh, boxes[0], boxes);
  }
  const cellsOf = (sheet, args, ln) => {
    if (!args.length) return rangeOf(sheet, { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 });
    const r = Math.round(toNum(args[0], ln)) - 1;
    const c = args[1] == null || args[1] === MISSING ? 0 : typeof args[1] === 'string' && /^[A-Za-z]+$/.test(args[1]) ? columnIndex(args[1].toUpperCase()) : Math.round(toNum(args[1], ln)) - 1;
    if (r < 0 || c < 0) throw new MacroError('badRange', ln);
    return rangeOf(sheet, box1(r, c));
  };
  const rowsOf = (rg) => ({ ...rangeOf(rg.sheet, rg.box), part: 'rows' });
  const colsOf = (rg) => ({ ...rangeOf(rg.sheet, rg.box), part: 'cols' });
  const entireRow = (rg) => rangeOf(rg.sheet, { r0: rg.box.r0, r1: rg.box.r1, c0: 0, c1: MAX_COLS - 1 });
  const entireCol = (rg) => rangeOf(rg.sheet, { r0: 0, r1: MAX_ROWS - 1, c0: rg.box.c0, c1: rg.box.c1 });
  /** A range clipped to what a sheet holds (whole rows or columns, the whole sheet). */
  const clip = (rg) => { const u = used(pageOf(rg.sheet)); const b = rg.box; return { r0: b.r0, c0: b.c0, r1: Math.min(b.r1, Math.max(b.r0, u.r1)), c1: Math.min(b.c1, Math.max(b.c0, u.c1)) }; };
  const isWhole = (b) => b.r1 - b.r0 >= MAX_ROWS - 1 || b.c1 - b.c0 >= MAX_COLS - 1;
  const newCollection = () => ({ kind: 'collection', items: [] });
  const newDictionary = () => ({ kind: 'dictionary', map: new Map(), compare: 0 });
  const dictKey = (d, k) => (k == null ? '\u0000empty' : typeof k === 'string' ? `s:${d.compare ? k.toLowerCase() : k}` : typeof k === 'number' ? `n:${k}` : typeof k === 'boolean' ? `n:${k ? -1 : 0}` : k instanceof VDate ? `n:${k.v}` : k);
  const newUdt = (typeName, ln) => {
    const t = prog.types[typeName];
    if (!t) throw new MacroError(`noType:${typeName}`, ln);
    const u = { kind: 'udt', type: t.name, fields: new Map() };
    for (const f of t.fields) u.fields.set(f.name, initialValue(f, null, ln));
    return u;
  };
  const instances = [];
  function newObject(cls, ln) {
    const key = String(cls).toUpperCase();
    if (key === 'COLLECTION' || key === 'VBA.COLLECTION') return newCollection();
    if (key === 'DICTIONARY' || key === 'SCRIPTING.DICTIONARY') return newDictionary();
    const def = prog.classes[key];
    if (!def) throw new MacroError(`noClass:${cls}`, ln, 429);
    const obj = { kind: 'obj', cls: def, fields: new Map(), types: new Map(), listeners: [] };
    const scope = { vars: obj.fields, types: obj.types };
    for (const c of def.consts) obj.fields.set(c.name, evalNode(c.init, frameFor(null, obj), ln));
    for (const v of def.vars) { obj.fields.set(v.name, initialValue(v, scope, ln)); obj.types.set(v.name, v.dims ? 'VARIANT' : v.type); }
    instances.push(obj);
    if (def.procs.CLASS_INITIALIZE) invoke(def.procs.CLASS_INITIALIZE, [], [], null, obj, ln);
    return obj;
  }
  function initialValue(decl, scope, ln, f = null) {
    if (decl.dims) {
      if (!decl.dims.length) return new VArray([], decl.type, false);
      const dims = decl.dims.map(([lo, hi]) => [lo ? Math.round(toNum(evalNode(lo, f ?? frameFor(null, null), ln), ln)) : prog.base, Math.round(toNum(evalNode(hi, f ?? frameFor(null, null), ln), ln))]);
      return new VArray(dims, decl.type, true, prog.types[decl.type] ? () => newUdt(decl.type, ln) : null);
    }
    if (decl.isNew) return newObject(decl.type, ln);
    if (prog.types[decl.type]) return newUdt(decl.type, ln);
    return defaultOf(decl.type);
  }

  // ── names
  function frameFor(proc, me) { return { vars: new Map(), types: new Map(), proc, me, withs: [], slots: [], onError: null, inHandler: false, errPc: -1, sheet: null }; }
  /** Where a name lives: its scope map (local, the object's fields, the module), or null. */
  function scopeOf(N, f) {
    if (f.vars.has(N)) return { vars: f.vars, types: f.types };
    if (f.me && f.me.fields.has(N)) return { vars: f.me.fields, types: f.me.types };
    if (moduleVars.has(N)) return { vars: moduleVars, types: moduleTypes };
    return null;
  }
  const enumValue = (N) => consts.has(N) ? consts.get(N) : undefined;

  // ── objects: members
  function member(obj, name, args, named, ln, write = undefined, isSet = false) {
    const N = String(name).toUpperCase();
    if (obj == null) throw new MacroError('noObject', ln);
    if (obj instanceof VArray || typeof obj !== 'object' || obj instanceof VDate) throw new MacroError('objectRequired', ln);
    switch (obj.kind) {
      case 'app': return appMember(N, args, named, ln, write);
      case 'wsf': return worksheetFunction(N, args, ln, true);
      case 'book': return bookMember(N, args, named, ln, write);
      case 'sheets': return sheetsMember(N, args, named, ln);
      case 'sheet': return sheetMember(obj, N, args, named, ln, write);
      case 'range': return rangeMember(obj, N, args, named, ln, write);
      case 'font': case 'interior': case 'borders': case 'border': case 'tab': return styleMember(obj, N, args, ln, write);
      case 'comment': return commentMember(obj, N, args, ln, write);
      case 'names': return namesMember(N, args, named, ln);
      case 'name': return nameMember(obj, N, ln, write);
      case 'hyperlinks': return hyperlinksMember(obj, N, args, named, ln);
      case 'collection': return collectionMember(obj, N, args, named, ln);
      case 'dictionary': return dictionaryMember(obj, N, args, ln, write);
      case 'err': return errMember(N, args, ln, write);
      case 'debug': if (N === 'PRINT') { ui.log?.(args.map((a) => textOf(plain(a, ln))).join(' ')); return undefined; } if (N === 'ASSERT') { if (!truthy(args[0], ln)) throw new MacroError('assert', ln); return undefined; } break;
      case 'udt': {
        if (!obj.fields.has(N)) throw new MacroError(`noMember:${name}`, ln);
        if (write !== undefined) { obj.fields.set(N, copyValue(write)); return undefined; }
        const v = obj.fields.get(N);
        return args.length ? index(v, args, ln) : v;
      }
      case 'obj': return objectMember(obj, N, args, named, ln, write, isSet);
      default: break;
    }
    throw new MacroError(`noMember:${name}`, ln);
  }
  function objectMember(obj, N, args, named, ln, write, isSet) {
    const def = obj.cls;
    const prop = def.props[N];
    if (write !== undefined) {
      if (prop && (isSet ? prop.set ?? prop.let : prop.let ?? prop.set)) { invoke(isSet ? prop.set ?? prop.let : prop.let ?? prop.set, [...args, write], [], null, obj, ln); return undefined; }
      if (obj.fields.has(N) && !isPrivateField(def, N)) { setScoped({ vars: obj.fields, types: obj.types }, N, write, ln, obj); return undefined; }
      throw new MacroError(`noMember:${N}`, ln);
    }
    if (prop?.get) return invoke(prop.get, args, [], null, obj, ln);
    const proc = def.procs[N] ?? Object.values(def.procs).find((p) => p.name.toUpperCase().endsWith(`_${N}`));
    if (proc) return invoke(proc, args, [], named, obj, ln);
    if (obj.fields.has(N) && !isPrivateField(def, N)) { const v = obj.fields.get(N); return args.length ? index(v, args, ln) : v; }
    throw new MacroError(`noMember:${N}`, ln);
  }
  const isPrivateField = () => false;

  function appMember(N, args, named, ln, write) {
    switch (N) {
      case 'WORKSHEETFUNCTION': return { kind: 'wsf' };
      case 'ACTIVESHEET': return sheetObj(activeName());
      case 'ACTIVEWORKBOOK': case 'THISWORKBOOK': return { kind: 'book' };
      case 'WORKBOOKS': return { kind: 'book' };
      case 'ACTIVECELL': case 'SELECTION': case 'RANGE': case 'CELLS': case 'WORKSHEETS': case 'SHEETS': case 'ROWS': case 'COLUMNS': case 'NAMES': return global(N, args, named, ln);
      case 'RUN': { if (!args.length) throw new MacroError('expectedValue', ln); return call(toStr(args[0], ln), args.slice(1)); }
      case 'SCREENUPDATING': case 'DISPLAYALERTS': case 'ENABLEEVENTS': case 'CUTCOPYMODE': case 'DISPLAYSTATUSBAR': case 'ASKTOUPDATELINKS': case 'INTERACTIVE': {
        const key = { SCREENUPDATING: 'screenUpdating', DISPLAYALERTS: 'displayAlerts', ENABLEEVENTS: 'enableEvents', CUTCOPYMODE: 'cutCopyMode' }[N];
        if (write !== undefined) { if (key) app[key] = N === 'CUTCOPYMODE' ? write : truthy(write, ln); if (N === 'ENABLEEVENTS') env.enableEvents = app.enableEvents; if (N === 'CUTCOPYMODE' && !truthy(write, ln)) clipboard = null; return undefined; }
        return key ? app[key] : true;
      }
      case 'CALCULATION': if (write !== undefined) { app.calculation = toNum(write, ln); for (const p of pages) { if (app.calculation === -4135) p.sheet.calc = { manual: true }; else delete p.sheet.calc; p.changed = true; } return undefined; } return app.calculation;
      case 'STATUSBAR': if (write !== undefined) { app.statusBar = write; ui.status?.(write === false ? '' : toStr(write, ln)); return undefined; } return app.statusBar;
      case 'CALCULATE': case 'CALCULATEFULL': for (const p of pages) { p.stale = true; fresh(p); } return undefined;
      case 'INTERSECT': return intersect(args.filter((a) => a?.kind === 'range'), ln);
      case 'UNION': return union(args.filter((a) => a?.kind === 'range'), ln);
      case 'INPUTBOX': { const v = ui.input?.(toStr(args[0] ?? named.PROMPT, ln), toStr(args[1] ?? named.TITLE ?? '', ln), toStr(args[2] ?? named.DEFAULT ?? '', ln)); if (v == null) return false; const type = toNum(args[7] ?? named.TYPE ?? 2, ln); if (type === 1) return toNum(v, ln); if (type === 8) return rangeFrom(activeName(), [v], ln); return v; }
      case 'WAIT': case 'ONTIME': case 'VOLATILE': case 'QUIT': case 'GOTO': case 'SENDKEYS': return N === 'WAIT' ? true : undefined;
      case 'VERSION': return '16.0';
      case 'NAME': return 'MyChartMaster';
      case 'USERNAME': return ui.userName?.() ?? 'User';
      case 'OPERATINGSYSTEM': return 'MyChartMaster';
      case 'DECIMALSEPARATOR': return '.';
      case 'THOUSANDSSEPARATOR': return ',';
      case 'PATHSEPARATOR': return '\\';
      case 'EVALUATE': return evaluateText(toStr(args[0], ln), ln);
      case 'CALLER': return env.caller ?? null;
      case 'ACTIVEWINDOW': return { kind: 'window' };
      case 'CONVERTFORMULA': return toStr(args[0], ln);
      default: return worksheetFunction(N, args, ln, false);
    }
  }
  function worksheetFunction(N, args, ln, strict) {
    const p = pageOf(activeName(), ln);
    const parts = args.map((a) => formulaArg(a, ln));
    const v = evalFormula(`=${N}(${parts.join(',')})`, p);
    if (isError(v) || (v && typeof v === 'object' && v.error)) {
      if (strict) throw new MacroError(`formula:${v.error ?? v}`, ln);
      return v.error ?? String(v);
    }
    if (v && typeof v === 'object' && Array.isArray(v.values)) return VArray.of2D(v.values.map((row) => row.map(formulaValue)));
    if (Array.isArray(v)) return VArray.of2D(v.map((row) => (Array.isArray(row) ? row.map(formulaValue) : [formulaValue(row)])));
    return formulaValue(v);
  }
  function formulaArg(a, ln) {
    if (a?.kind === 'range') return (a.sheet && a.sheet !== activeName() ? `${quoteName(a.sheet)}!` : '') + plainAddress(a.box);
    if (a instanceof VArray) {
      if (a.dims.length === 2) { const [, [lo, hi]] = a.dims; const w = hi - lo + 1; const rows = []; for (let k = 0; k < a.data.length; k += w) rows.push(a.data.slice(k, k + w).map((x) => formulaArg(x, ln)).join(',')); return `{${rows.join(';')}}`; }
      return `{${a.data.map((x) => formulaArg(x, ln)).join(',')}}`;
    }
    if (typeof a === 'string') return `"${a.replace(/"/g, '""')}"`;
    if (typeof a === 'boolean') return a ? 'TRUE' : 'FALSE';
    if (a == null || a === MISSING) return '';
    return String(toNum(a, ln));
  }
  function evaluateText(text, ln) {
    const a = parseAddr(text, ln);
    if (a && !/[()+*/^&"]/.test(text)) return rangeOf(a.sheet ? pageOf(a.sheet, ln).name : activeName(), a.boxes[0], a.boxes);
    const named = nameRange(pageOf(activeName()), text);
    if (named) return named;
    const v = evalFormula(text, pageOf(activeName()));
    if (isError(v)) return v.error ?? String(v);
    if (v && typeof v === 'object' && Array.isArray(v.values)) return VArray.of2D(v.values);
    return formulaValue(v);
  }
  function intersect(list, ln) {
    if (!list.length) return null;
    let b = { ...list[0].box };
    for (const rg of list.slice(1)) {
      if (rg.sheet.toUpperCase() !== list[0].sheet.toUpperCase()) throw new MacroError('badRange', ln);
      b = { r0: Math.max(b.r0, rg.box.r0), c0: Math.max(b.c0, rg.box.c0), r1: Math.min(b.r1, rg.box.r1), c1: Math.min(b.c1, rg.box.c1) };
      if (b.r0 > b.r1 || b.c0 > b.c1) return null;
    }
    return rangeOf(list[0].sheet, b);
  }
  function union(list, ln) {
    if (!list.length) throw new MacroError('invalidCall', ln);
    const boxes = list.flatMap(areasOf);
    return rangeOf(list[0].sheet, boxes[0], boxes);
  }
  function bookMember(N, args, named, ln, write) {
    switch (N) {
      case 'NAME': return env.bookName ?? 'Book1';
      case 'FULLNAME': case 'PATH': return env.bookPath ?? '';
      case 'WORKSHEETS': case 'SHEETS': return args.length ? sheetsMember('ITEM', args, named, ln) : { kind: 'sheets' };
      case 'ACTIVESHEET': return sheetObj(activeName());
      case 'NAMES': return { kind: 'names' };
      case 'SAVE': ui.save?.(); return undefined;
      case 'SAVED': return write !== undefined ? undefined : false;
      case 'CLOSE': case 'ACTIVATE': case 'REFRESHALL': return N === 'REFRESHALL' ? (ui.command?.('refreshAll'), undefined) : undefined;
      case 'PROTECT': env.protectStructure = true; env.structure = true; return undefined;
      case 'UNPROTECT': env.protectStructure = false; env.structure = true; return undefined;
      case 'PROTECTSTRUCTURE': return Boolean(env.protectStructure);
      case 'ITEM': return { kind: 'book' };
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  const structureGuard = (ln) => { if (env.protectStructure) throw new MacroError('protected', ln); env.structure = true; };
  function sheetsMember(N, args, named, ln) {
    switch (N) {
      case 'COUNT': return pages.length;
      case 'ITEM': {
        const k = args[0];
        const i = typeof k === 'number' ? Math.round(k) - 1 : pageIndex(toStr(k, ln));
        if (!(i >= 0 && i < pages.length)) throw new MacroError(`noSheet:${textOf(k)}`, ln);
        return sheetObj(pages[i].name);
      }
      case 'ADD': {
        structureGuard(ln);
        const before = args[0] ?? named.BEFORE; const after = args[1] ?? named.AFTER;
        const count = Math.max(1, Math.round(toNum(args[2] ?? named.COUNT ?? 1, ln)));
        let at = before?.kind === 'sheet' ? pageIndex(before.name) : after?.kind === 'sheet' ? pageIndex(after.name) + 1 : (env.active ?? 0);
        let made = null;
        for (let k = 0; k < count; k++) {
          const name = uniqueName('Sheet');
          pages.splice(at, 0, { name, cells: [[]], sheet: emptySheet(), from: null, changed: true });
          made = name; at++;
        }
        env.active = pageIndex(made);
        env.selection = { sheet: made, box: box1(0, 0), active: { r: 0, c: 0 } };
        return sheetObj(made);
      }
      case 'SELECT': return undefined;
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  const uniqueName = (base) => { const names = new Set(pages.map((p) => p.name.toLowerCase())); for (let n = pages.length + 1; ; n++) { const name = `${base}${n}`; if (!names.has(name.toLowerCase())) return name; } };
  function sheetMember(sh, N, args, named, ln, write) {
    const p = pageOf(sh.name, ln);
    switch (N) {
      case 'RANGE': return rangeFrom(p.name, args, ln);
      case 'CELLS': return cellsOf(p.name, args, ln);
      case 'ROWS': return args.length ? rowsAt(p.name, args[0], ln) : rowsOf(rangeOf(p.name, { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 }));
      case 'COLUMNS': return args.length ? colsAt(p.name, args[0], ln) : colsOf(rangeOf(p.name, { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 }));
      case 'NAME':
        if (write !== undefined) {
          structureGuard(ln);
          const name = toStr(write, ln).trim();
          if (!name || /[\\/?*[\]:]/.test(name) || name.length > 31 || pages.some((q) => q !== p && q.name.toLowerCase() === name.toLowerCase())) throw new MacroError('badName', ln, 1004);
          if (env.selection.sheet?.toUpperCase() === p.name.toUpperCase()) env.selection.sheet = name;
          sh.name = name; p.name = name; return undefined;
        }
        return p.name;
      case 'CODENAME': return `Sheet${pages.indexOf(p) + 1}`;
      case 'INDEX': return pages.indexOf(p) + 1;
      case 'ACTIVATE': case 'SELECT': { env.active = pages.indexOf(p); env.selection = { sheet: p.name, box: box1(0, 0), active: { r: 0, c: 0 } }; return undefined; }
      case 'USEDRANGE': return rangeOf(p.name, used(p));
      case 'DELETE': {
        structureGuard(ln);
        if (pages.length < 2) throw new MacroError('lastSheet', ln, 1004);
        const i = pages.indexOf(p);
        pages.splice(i, 1);
        if ((env.active ?? 0) >= pages.length || env.active === i) env.active = Math.max(0, Math.min(i, pages.length - 1));
        else if (env.active > i) env.active -= 1;
        env.selection = { sheet: activeName(), box: box1(0, 0), active: { r: 0, c: 0 } };
        return true;
      }
      case 'COPY': case 'MOVE': {
        structureGuard(ln);
        const before = args[0] ?? named.BEFORE; const after = args[1] ?? named.AFTER;
        const from = pages.indexOf(p);
        if (N === 'MOVE') pages.splice(from, 1);
        const target = before?.kind === 'sheet' ? pageIndex(before.name) : after?.kind === 'sheet' ? pageIndex(after.name) + 1 : pages.length;
        const item = N === 'MOVE' ? p : { name: uniqueCopyName(p.name), cells: fresh(p).cells.map((r) => [...(r ?? [])]), sheet: cloneSheet(p.sheet), from: null, changed: true, copyOf: p.from ?? null };
        pages.splice(target, 0, item);
        if (N === 'COPY') { env.active = target; env.selection = { sheet: item.name, box: box1(0, 0), active: { r: 0, c: 0 } }; }
        else env.active = pageIndex(env.selection.sheet ?? activeName()) >= 0 ? pageIndex(env.selection.sheet ?? activeName()) : 0;
        return undefined;
      }
      case 'VISIBLE':
        if (write !== undefined) { structureGuard(ln); const v = typeof write === 'boolean' ? write : toNum(write, ln) === -1; if (!v && pages.filter((q) => !q.hidden).length < 2 && !p.hidden) throw new MacroError('lastSheet', ln, 1004); p.hidden = !v; return undefined; }
        return p.hidden ? 0 : -1;
      case 'PROTECT': p.sheet.protect = { on: true, ...(args[0] ?? named.PASSWORD ? { password: toStr(args[0] ?? named.PASSWORD, ln) } : {}) }; p.changed = true; return undefined;
      case 'UNPROTECT': {
        const pw = toStr(args[0] ?? named.PASSWORD ?? '', ln);
        if (p.sheet.protect?.password && p.sheet.protect.password !== pw) throw new MacroError('badPassword', ln, 1004);
        delete p.sheet.protect; p.changed = true; return undefined;
      }
      case 'PROTECTCONTENTS': return Boolean(p.sheet.protect?.on);
      case 'CALCULATE': p.stale = true; fresh(p); return undefined;
      case 'NEXT': { const i = pages.indexOf(p); return i + 1 < pages.length ? sheetObj(pages[i + 1].name) : null; }
      case 'PREVIOUS': { const i = pages.indexOf(p); return i > 0 ? sheetObj(pages[i - 1].name) : null; }
      case 'PARENT': return { kind: 'book' };
      case 'TAB': return { kind: 'tab', page: p };
      case 'NAMES': return { kind: 'names', page: p };
      case 'HYPERLINKS': return { kind: 'hyperlinks', range: rangeOf(p.name, { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 }) };
      case 'AUTOFILTERMODE': if (write !== undefined) { if (!truthy(write, ln)) showAll(p); return undefined; } return Object.keys(p.sheet.hiddenRows ?? {}).length > 0;
      case 'SHOWALLDATA': showAll(p); return undefined;
      case 'PASTE': if (clipboard) paste(rangeOf(p.name, env.selection.box), 'all', ln); return undefined;
      case 'TYPE': return -4167;
      case 'COMMENTS': return VArray.of1D(Object.keys(p.sheet.notes ?? {}).map((k) => { const [r, c] = splitKey(k); return { kind: 'comment', range: rangeOf(p.name, box1(r, c)) }; }), 1);
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  const uniqueCopyName = (base) => { const names = new Set(pages.map((p) => p.name.toLowerCase())); for (let n = 2; ; n++) { const name = `${base} (${n})`; if (!names.has(name.toLowerCase())) return name; } };
  const showAll = (p) => { if (p.sheet.hiddenRows) { delete p.sheet.hiddenRows; p.changed = true; } };
  function rowsAt(sheet, k, ln) {
    if (typeof k === 'string' && /^\d+:\d+$/.test(k)) { const [a, b] = k.split(':').map(Number); return rangeOf(sheet, { r0: a - 1, r1: b - 1, c0: 0, c1: MAX_COLS - 1 }); }
    const r = Math.round(toNum(k, ln)) - 1; return rangeOf(sheet, { r0: r, r1: r, c0: 0, c1: MAX_COLS - 1 });
  }
  function colsAt(sheet, k, ln) {
    if (typeof k === 'string') { const [a, b] = k.split(':').map((x) => columnIndex(x.toUpperCase())); return rangeOf(sheet, { r0: 0, r1: MAX_ROWS - 1, c0: a, c1: b ?? a }); }
    const c = Math.round(toNum(k, ln)) - 1; return rangeOf(sheet, { r0: 0, r1: MAX_ROWS - 1, c0: c, c1: c });
  }

  /** Range.Value as one value (one cell) or a 1-based 2D array. */
  function rangeValues(rg, cellFn = (p, r, c) => read(p, r, c)) {
    const p = pageOf(rg.sheet);
    const b = isWhole(rg.box) ? clip(rg) : rg.box;
    if (b.r0 === b.r1 && b.c0 === b.c1) return cellFn(p, b.r0, b.c0);
    const rows = [];
    for (let r = b.r0; r <= b.r1; r++) { const row = []; for (let c = b.c0; c <= b.c1; c++) row.push(cellFn(p, r, c)); rows.push(row); }
    return VArray.of2D(rows);
  }
  function writeValues(rg, v, ln, formulas = false) {
    const p = pageOf(rg.sheet, ln);
    for (const b0 of areasOf(rg)) {
      const b = isWhole(b0) ? { ...b0, r1: Math.min(b0.r1, b0.r0 + Math.max(0, used(p).r1 - b0.r0)), c1: Math.min(b0.c1, b0.c0 + Math.max(0, used(p).c1 - b0.c0)) } : b0;
      const h = b.r1 - b.r0 + 1; const w = b.c1 - b.c0 + 1;
      const at = (r, c) => {
        if (!(v instanceof VArray)) return v;
        if (v.dims.length === 2) { const [[lo0, hi0], [lo1, hi1]] = v.dims; const rr = lo0 + r; const cc = lo1 + c; return rr <= hi0 && cc <= hi1 ? v.data[(rr - lo0) * (hi1 - lo1 + 1) + (cc - lo1)] : '#N/A'; }
        const [[lo, hi]] = v.dims; return lo + c <= hi ? v.data[c] : '#N/A';
      };
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
        const x = at(r, c);
        if (formulas) {
          const text = textOf(x);
          writeFormula(p, b.r0 + r, b.c0 + c, isFormula(text) && !(v instanceof VArray) ? shiftFormula(text, r, c) : x, ln);
        } else putCell(p, b.r0 + r, b.c0 + c, x, ln);
      }
    }
  }
  function rangeText(p, r, c) {
    const v = raw(p, r, c);
    const f = formatOf(p, r, c);
    if (v == null) return '';
    if (f.fmt === 'custom') return formatCode(v, f.code ?? 'General').text;
    if (f.fmt && f.fmt !== 'general') return formatValue(v, { type: f.fmt, decimals: f.dec, symbol: f.sym }, 'en');
    return cellText(v);
  }
  /** A formula in R1C1 form from A1 form at (r, c), and back. */
  const toR1C1 = (formula, r, c) => String(formula).replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g, (m, ac, col, ar, row) => {
    const cc = columnIndex(col); const rr = Number(row) - 1;
    return `R${ar ? rr + 1 : rr === r ? '' : `[${rr - r}]`}C${ac ? cc + 1 : cc === c ? '' : `[${cc - c}]`}`;
  });
  const fromR1C1 = (formula, r, c) => String(formula).replace(/R(\[-?\d+\]|\d+)?C(\[-?\d+\]|\d+)?/g, (m, rp, cp) => {
    const rel = (part, base) => (part == null ? { v: base, abs: false } : part.startsWith('[') ? { v: base + Number(part.slice(1, -1)), abs: false } : { v: Number(part) - 1, abs: true });
    const R = rel(rp, r); const C = rel(cp, c);
    return `${C.abs ? '$' : ''}${columnLetter(C.v)}${R.abs ? '$' : ''}${R.v + 1}`;
  });

  function rangeMember(rg, N, args, named, ln, write) {
    const p = pageOf(rg.sheet, ln);
    const b = rg.box;
    if (rg.part === 'rows' || rg.part === 'cols') {
      if (N === 'COUNT') return rg.part === 'rows' ? b.r1 - b.r0 + 1 : b.c1 - b.c0 + 1;
      if (N === 'ITEM' || N === '') { const k = Math.round(toNum(args[0], ln)) - 1; return rg.part === 'rows' ? rangeOf(rg.sheet, { r0: b.r0 + k, r1: b.r0 + k, c0: b.c0, c1: b.c1 }) : rangeOf(rg.sheet, { r0: b.r0, r1: b.r1, c0: b.c0 + k, c1: b.c0 + k }); }
    }
    switch (N) {
      case 'VALUE': case 'VALUE2': case '':
        if (write !== undefined) { writeValues(rg, write, ln); return undefined; }
        if (args.length) return rangeMember(rg, 'ITEM', args, named, ln);
        return rangeValues(rg, N === 'VALUE2' ? (q, r, c) => { const v = read(q, r, c); return v instanceof VDate ? v.v : v; } : undefined);
      case 'FORMULA': case 'FORMULALOCAL': case 'FORMULA2': case 'FORMULAARRAY':
        if (write !== undefined) { writeValues(rg, write, ln, true); return undefined; }
        return rangeValues(rg, (q, r, c) => q.sheet.formulas[cellKey(r, c)] ?? textOf(read(q, r, c)));
      case 'FORMULAR1C1': case 'FORMULAR1C1LOCAL':
        if (write !== undefined) { eachCell(rg, (r, c) => { const text = textOf(write); writeFormula(p, r, c, isFormula(text) ? fromR1C1(text, r, c) : write, ln); }); return undefined; }
        return rangeValues(rg, (q, r, c) => { const f = q.sheet.formulas[cellKey(r, c)]; return f ? toR1C1(f, r, c) : textOf(read(q, r, c)); });
      case 'HASFORMULA': { let any = false; let all = true; eachCell(rg, (r, c) => { if (p.sheet.formulas[cellKey(r, c)]) any = true; else all = false; }); return all ? true : any ? NULLV : false; }
      case 'TEXT': return rangeText(p, b.r0, b.c0);
      case 'NUMBERFORMAT': case 'NUMBERFORMATLOCAL':
        if (write !== undefined) { const code = toStr(write, ln); eachCell(rg, (r, c) => setFormat(p, r, c, code === 'General' ? { fmt: null, code: null } : code === '@' ? { fmt: 'text', code: null } : { fmt: 'custom', code })); return undefined; }
        { const f = formatOf(p, b.r0, b.c0); return f.fmt === 'custom' ? f.code : f.fmt === 'text' ? '@' : f.fmt === 'percent' ? '0%' : f.fmt === 'date' ? 'yyyy-mm-dd' : 'General'; }
      case 'HORIZONTALALIGNMENT': {
        const map = { '-4108': 'center', '-4131': 'left', '-4152': 'right', 1: null, '-4130': 'justify', 7: 'center' };
        if (write !== undefined) { const v = map[String(toNum(write, ln))] ?? null; eachCell(rg, (r, c) => setFormat(p, r, c, { align: v })); return undefined; }
        return { center: -4108, left: -4131, right: -4152, justify: -4130 }[formatOf(p, b.r0, b.c0).align] ?? 1;
      }
      case 'VERTICALALIGNMENT': {
        const map = { '-4160': 'top', '-4108': 'middle', '-4107': 'bottom' };
        if (write !== undefined) { const v = map[String(toNum(write, ln))] ?? null; eachCell(rg, (r, c) => setFormat(p, r, c, { valign: v })); return undefined; }
        return { top: -4160, middle: -4108, bottom: -4107 }[formatOf(p, b.r0, b.c0).valign] ?? -4107;
      }
      case 'WRAPTEXT': if (write !== undefined) { eachCell(rg, (r, c) => setFormat(p, r, c, { wrap: truthy(write, ln) })); return undefined; } return Boolean(formatOf(p, b.r0, b.c0).wrap);
      case 'ORIENTATION': if (write !== undefined) { eachCell(rg, (r, c) => setFormat(p, r, c, { rot: toNum(write, ln) || null })); return undefined; } return formatOf(p, b.r0, b.c0).rot ?? 0;
      case 'INDENTLEVEL': if (write !== undefined) { eachCell(rg, (r, c) => setFormat(p, r, c, { indent: toNum(write, ln) || null })); return undefined; } return formatOf(p, b.r0, b.c0).indent ?? 0;
      case 'LOCKED': if (write !== undefined) { eachCell(rg, (r, c) => setFormat(p, r, c, { unlocked: !truthy(write, ln) })); return undefined; } return !formatOf(p, b.r0, b.c0).unlocked;
      case 'FONT': return { kind: 'font', range: rg };
      case 'INTERIOR': return { kind: 'interior', range: rg };
      case 'BORDERS': return args.length ? { kind: 'border', range: rg, which: toNum(args[0], ln) } : { kind: 'borders', range: rg };
      case 'BORDERAROUND': { const style = toNum(args[0] ?? named.LINESTYLE ?? 1, ln); borderEdges(rg, [7, 8, 9, 10], style === -4142 ? null : { w: toNum(args[1] ?? named.WEIGHT ?? 2, ln) }); return undefined; }
      case 'ROW': return b.r0 + 1;
      case 'COLUMN': return b.c0 + 1;
      case 'ROWS': return args.length ? rangeMember(rowsOf(rg), 'ITEM', args, named, ln) : rowsOf(rg);
      case 'COLUMNS': return args.length ? rangeMember(colsOf(rg), 'ITEM', args, named, ln) : colsOf(rg);
      case 'COUNT': case 'COUNTLARGE': return areasOf(rg).reduce((n, x) => n + (x.r1 - x.r0 + 1) * (x.c1 - x.c0 + 1), 0);
      case 'ADDRESS': {
        const absR = args[0] ?? named.ROWABSOLUTE; const absC = args[1] ?? named.COLUMNABSOLUTE;
        const ext = truthy(args[4] ?? named.EXTERNAL ?? false, ln);
        const text = areasOf(rg).map((x) => boxAddress(x, absR == null ? true : truthy(absR, ln), absC == null ? true : truthy(absC, ln))).join(',');
        return ext ? `[${env.bookName ?? 'Book1'}]${quoteName(rg.sheet)}!${text}` : text;
      }
      case 'OFFSET': {
        const dr = Math.round(toNum(args[0] ?? named.ROWOFFSET ?? 0, ln)); const dc = Math.round(toNum(args[1] ?? named.COLUMNOFFSET ?? 0, ln));
        const nb = { r0: b.r0 + dr, c0: b.c0 + dc, r1: b.r1 + dr, c1: b.c1 + dc };
        if (nb.r0 < 0 || nb.c0 < 0) throw new MacroError('badRange', ln);
        return rangeOf(rg.sheet, nb);
      }
      case 'RESIZE': {
        const h = args[0] == null || args[0] === MISSING ? b.r1 - b.r0 + 1 : Math.round(toNum(args[0], ln));
        const w = args[1] == null || args[1] === MISSING ? b.c1 - b.c0 + 1 : Math.round(toNum(args[1], ln));
        if (h < 1 || w < 1) throw new MacroError('badRange', ln);
        return rangeOf(rg.sheet, { r0: b.r0, c0: b.c0, r1: b.r0 + h - 1, c1: b.c0 + w - 1 });
      }
      case 'CELLS': case 'ITEM': {
        if (!args.length) return rg;
        if (args.length === 1 && b.c1 > b.c0) {
          const n = Math.round(toNum(args[0], ln)) - 1; const w = b.c1 - b.c0 + 1;
          return rangeOf(rg.sheet, box1(b.r0 + Math.floor(n / w), b.c0 + (n % w)));
        }
        const r = Math.round(toNum(args[0], ln)) - 1;
        const c = args[1] == null || args[1] === MISSING ? 0 : typeof args[1] === 'string' ? columnIndex(args[1].toUpperCase()) - b.c0 : Math.round(toNum(args[1], ln)) - 1;
        if (b.r0 + r < 0 || b.c0 + c < 0) throw new MacroError('badRange', ln);
        return rangeOf(rg.sheet, box1(b.r0 + r, b.c0 + c));
      }
      case 'RANGE': return rangeFrom(rg.sheet, args, ln, b);
      case 'ENTIREROW': return entireRow(rg);
      case 'ENTIRECOLUMN': return entireCol(rg);
      case 'END': {
        const dir = toNum(args[0], ln);
        const step = { '-4121': [1, 0], '-4162': [-1, 0], '-4161': [0, 1], '-4159': [0, -1] }[String(dir)] ?? [1, 0];
        let r = b.r0; let c = b.c0;
        const u = used(p);
        const filled = (y, x) => { const v = raw(p, y, x); return v != null && v !== ''; };
        const inside = (y, x) => y >= 0 && x >= 0 && y < MAX_ROWS && x < MAX_COLS;
        const next = (y, x) => [y + step[0], x + step[1]];
        let [nr, nc] = next(r, c);
        if (!inside(nr, nc)) return rangeOf(rg.sheet, box1(r, c));
        if (filled(r, c) && filled(nr, nc)) { while (inside(nr, nc) && filled(nr, nc)) { r = nr; c = nc; [nr, nc] = next(r, c); } }
        else {
          r = nr; c = nc;
          while (!filled(r, c)) { [nr, nc] = next(r, c); const beyond = step[0] > 0 ? nr > u.r1 : step[1] > 0 ? nc > u.c1 : !inside(nr, nc); if (beyond || !inside(nr, nc)) { if (step[0] > 0) r = step[0] > 0 && r > u.r1 ? MAX_ROWS - 1 : MAX_ROWS - 1; if (step[1] > 0) c = MAX_COLS - 1; if (step[0] < 0) r = 0; if (step[1] < 0) c = 0; break; } r = nr; c = nc; }
        }
        return rangeOf(rg.sheet, box1(r, c));
      }
      case 'CURRENTREGION': return rangeOf(rg.sheet, currentRegion(p, b.r0, b.c0));
      case 'AREAS': return args.length ? rangeOf(rg.sheet, areasOf(rg)[Math.round(toNum(args[0], ln)) - 1] ?? b) : { kind: 'collection', items: areasOf(rg).map((x) => ({ key: null, value: rangeOf(rg.sheet, x) })) };
      case 'SELECT': case 'ACTIVATE': {
        const i = pageIndex(rg.sheet);
        if (i !== (env.active ?? 0)) env.active = i;
        env.selection = N === 'ACTIVATE' && env.selection.sheet?.toUpperCase() === rg.sheet.toUpperCase() && inBox(env.selection.box, b.r0, b.c0) ? { ...env.selection, active: { r: b.r0, c: b.c0 } } : { sheet: rg.sheet, box: isWhole(b) ? clipSelection(b) : { ...b }, active: { r: b.r0, c: b.c0 } };
        return undefined;
      }
      case 'CLEARCONTENTS': clearRange(rg, 'contents', ln); return undefined;
      case 'CLEARFORMATS': clearRange(rg, 'formats', ln); return undefined;
      case 'CLEAR': clearRange(rg, 'all', ln); return undefined;
      case 'CLEARCOMMENTS': case 'CLEARNOTES': eachCell(rg, (r, c) => { if (p.sheet.notes?.[cellKey(r, c)]) { delete p.sheet.notes[cellKey(r, c)]; p.changed = true; } }); return undefined;
      case 'DELETE': case 'INSERT': {
        const shift = toNum(args[0] ?? named.SHIFT ?? 0, ln);
        const wholeRows = b.c0 === 0 && b.c1 >= MAX_COLS - 1; const wholeCols = b.r0 === 0 && b.r1 >= MAX_ROWS - 1;
        const axis = wholeRows ? 'row' : wholeCols ? 'col' : (shift === -4159 || shift === -4161) ? 'col' : 'row';
        if (!wholeRows && !wholeCols) { shiftCells(p, b, N === 'INSERT', axis, ln); return true; }
        guardBox(p, b, ln);
        const at = axis === 'row' ? b.r0 : b.c0; const n = axis === 'row' ? b.r1 - b.r0 + 1 : b.c1 - b.c0 + 1;
        const out = N === 'INSERT' ? insertCells(fresh(p).cells, p.sheet, axis, at, n) : deleteCells(fresh(p).cells, p.sheet, axis, at, n);
        p.cells = out.cells; p.sheet = out.sheet; p.changed = true; p.stale = false;
        return true;
      }
      case 'COPY': case 'CUT': {
        const dest = args.find((a) => a?.kind === 'range') ?? named.DESTINATION;
        const block = copyOut(rg);
        if (N === 'CUT' && dest) clearRange(rg, 'all', ln);
        if (!dest) { clipboard = { ...block, cut: N === 'CUT' ? rg : null }; app.cutCopyMode = N === 'CUT' ? 2 : 1; return undefined; }
        pasteBlock(block, dest, 'all', ln);
        return undefined;
      }
      case 'PASTESPECIAL': {
        if (!clipboard) throw new MacroError('noClipboard', ln, 1004);
        const kind = toNum(args[0] ?? named.PASTE ?? -4104, ln);
        paste(rg, kind === -4163 ? 'values' : kind === -4122 ? 'formats' : kind === -4123 ? 'formulas' : 'all', ln, truthy(args[3] ?? named.TRANSPOSE ?? false, ln));
        return undefined;
      }
      case 'FILLDOWN': case 'FILLUP': case 'FILLRIGHT': case 'FILLLEFT': {
        const down = N === 'FILLDOWN'; const up = N === 'FILLUP'; const right = N === 'FILLRIGHT';
        const src = down ? { r: b.r0 } : up ? { r: b.r1 } : right ? { c: b.c0 } : { c: b.c1 };
        for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) {
          const sr = src.r ?? r; const sc = src.c ?? c;
          if (sr === r && sc === c) continue;
          copyCell(p, sr, sc, p, r, c, 'all', ln);
        }
        return undefined;
      }
      case 'AUTOFILL': {
        const dest = args[0] ?? named.DESTINATION;
        if (dest?.kind !== 'range') throw new MacroError('badRange', ln);
        autoFill(p, b, dest.box, toNum(args[1] ?? named.TYPE ?? 0, ln), ln);
        return true;
      }
      case 'SORT': {
        const keys = [[args[0] ?? named.KEY1, args[1] ?? named.ORDER1], [args[3] ?? named.KEY2, args[4] ?? named.ORDER2], [args[6] ?? named.KEY3, args[7] ?? named.ORDER3]].filter(([k]) => k != null && k !== MISSING);
        const header = toNum(args[8] ?? named.HEADER ?? 2, ln);
        const box = isWhole(b) ? clip(rg) : { ...b };
        const hasHeader = header === 1 || (header === 0 && typeof raw(p, box.r0, box.c0) === 'string');
        const body = { ...box, r0: box.r0 + (hasHeader ? 1 : 0) };
        guardBox(p, body, ln);
        // Stable sorts from the last key to the first give the order of all keys.
        for (const [key, order] of [...keys].reverse()) {
          const col = key?.kind === 'range' ? key.box.c0 : typeof key === 'string' ? rangeFrom(p.name, [key], ln).box.c0 : body.c0;
          const out = sortBox(fresh(p).cells, p.sheet, { ...body, r0: Math.max(1, body.r0) }, col, toNum(order ?? 1, ln) === 2 ? -1 : 1, 'en');
          p.cells = out.cells; p.sheet = out.sheet;
        }
        p.changed = true;
        return undefined;
      }
      case 'AUTOFILTER': {
        const box = currentRegion(p, b.r0, b.c0);
        const field = args[0] ?? named.FIELD;
        if (field == null || field === MISSING) { showAll(p); return undefined; }
        const col = box.c0 + Math.round(toNum(field, ln)) - 1;
        const c1 = args[1] ?? named.CRITERIA1; const op = toNum(args[2] ?? named.OPERATOR ?? 1, ln); const c2 = args[3] ?? named.CRITERIA2;
        const test = (v) => {
          const one = (crit) => {
            if (crit instanceof VArray) return crit.data.some((x) => one(x));
            const text = textOf(crit);
            const m = /^(<>|>=|<=|=|>|<)?(.*)$/.exec(text);
            const opr = m[1] ?? '='; const want = m[2];
            const num = Number(want); const vn = typeof v === 'number' ? v : Number(v);
            if (want !== '' && Number.isFinite(num) && Number.isFinite(vn)) return { '=': vn === num, '<>': vn !== num, '>': vn > num, '<': vn < num, '>=': vn >= num, '<=': vn <= num }[opr];
            const re = likeRegex(want, true);
            const hit = re.test(textOf(v));
            return opr === '<>' ? !hit : opr === '=' ? hit : { '>': textOf(v) > want, '<': textOf(v) < want, '>=': textOf(v) >= want, '<=': textOf(v) <= want }[opr];
          };
          const a = c1 == null ? true : one(c1);
          if (c2 == null || c2 === MISSING) return a;
          return op === 2 ? a || one(c2) : a && one(c2);
        };
        const hidden = { ...(p.sheet.hiddenRows ?? {}) };
        for (let r = box.r0 + 1; r <= box.r1; r++) { if (test(read(p, r, col))) delete hidden[r]; else hidden[r] = true; }
        if (Object.keys(hidden).length) p.sheet.hiddenRows = hidden; else delete p.sheet.hiddenRows;
        p.changed = true;
        return true;
      }
      case 'FIND': case 'FINDNEXT': case 'FINDPREVIOUS': {
        const search = N === 'FIND' ? { what: textOf(plain(args[0] ?? named.WHAT, ln)), whole: toNum(args[3] ?? named.LOOKAT ?? 2, ln) === 1, matchCase: truthy(args[6] ?? named.MATCHCASE ?? false, ln), formulas: toNum(args[2] ?? named.LOOKIN ?? -4123, ln) === -4123, range: rg } : lastFind;
        if (!search) return null;
        if (N === 'FIND') lastFind = search;
        const after = N === 'FIND' ? (args[1] ?? named.AFTER) : args[0];
        const box = isWhole(search.range.box) ? clip(search.range) : search.range.box;
        const hits = [];
        const q = search.matchCase ? search.what : search.what.toLowerCase();
        for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) {
          const texts = [rangeText(p, r, c), search.formulas ? p.sheet.formulas[cellKey(r, c)] : null].filter((x) => x != null && x !== '');
          if (texts.some((tx) => { const t = search.matchCase ? tx : tx.toLowerCase(); return search.whole ? t === q : t.includes(q); })) hits.push({ r, c });
        }
        if (!hits.length) return null;
        const from = after?.kind === 'range' ? after.box : null;
        const order = (h) => (h.r - box.r0) * (box.c1 - box.c0 + 1) + (h.c - box.c0);
        let hit;
        if (N === 'FINDPREVIOUS') hit = from ? [...hits].reverse().find((h) => order(h) < order({ r: from.r0, c: from.c0 })) ?? hits[hits.length - 1] : hits[hits.length - 1];
        else hit = from ? hits.find((h) => order(h) > order({ r: from.r0, c: from.c0 })) ?? hits[0] : (N === 'FIND' && hits[0].r === box.r0 && hits[0].c === box.c0 && hits.length > 1 ? hits[1] : hits[0]);
        return rangeOf(rg.sheet, box1(hit.r, hit.c));
      }
      case 'REPLACE': {
        const what = textOf(plain(args[0] ?? named.WHAT, ln)); const repl = textOf(plain(args[1] ?? named.REPLACEMENT, ln));
        const whole = toNum(args[2] ?? named.LOOKAT ?? 2, ln) === 1; const matchCase = truthy(args[5] ?? named.MATCHCASE ?? false, ln);
        if (!what) return false;
        const box = isWhole(b) ? clip(rg) : b;
        const re = new RegExp(what.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '[\\s\\S]*').replace(/\\\?/g, '.'), matchCase ? 'g' : 'gi');
        let any = false;
        for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) {
          const f = p.sheet.formulas[cellKey(r, c)];
          const input = f ?? (raw(p, r, c) == null ? '' : cellText(raw(p, r, c)));
          if (!input) continue;
          const hit = whole ? (matchCase ? input === what : input.toLowerCase() === what.toLowerCase()) : (re.lastIndex = 0, re.test(input));
          if (!hit) continue;
          const out = whole ? repl : input.replace(re, () => repl);
          if (f) writeFormula(p, r, c, out, ln); else putCell(p, r, c, out, ln);
          any = true;
        }
        return any;
      }
      case 'MERGE': case 'UNMERGE': {
        const merges = (p.sheet.merges ?? []).filter((m) => !(m.r0 <= b.r1 && m.r1 >= b.r0 && m.c0 <= b.c1 && m.c1 >= b.c0));
        if (N === 'MERGE') {
          const across = truthy(args[0] ?? named.ACROSS ?? false, ln);
          if (across) for (let r = b.r0; r <= b.r1; r++) { if (b.c1 > b.c0) merges.push({ r0: r, r1: r, c0: b.c0, c1: b.c1 }); }
          else if (b.r1 > b.r0 || b.c1 > b.c0) merges.push({ ...b });
        }
        if (merges.length) p.sheet.merges = merges; else delete p.sheet.merges;
        p.changed = true;
        return undefined;
      }
      case 'MERGECELLS':
        if (write !== undefined) return rangeMember(rg, truthy(write, ln) ? 'MERGE' : 'UNMERGE', [], {}, ln);
        return (p.sheet.merges ?? []).some((m) => m.r0 <= b.r0 && m.r1 >= b.r1 && m.c0 <= b.c0 && m.c1 >= b.c1 && (m.r1 > m.r0 || m.c1 > m.c0));
      case 'MERGEAREA': { const m = (p.sheet.merges ?? []).find((x) => x.r0 <= b.r0 && x.r1 >= b.r0 && x.c0 <= b.c0 && x.c1 >= b.c0); return rangeOf(rg.sheet, m ? { ...m } : box1(b.r0, b.c0)); }
      case 'HIDDEN': {
        const wholeRows = b.c1 - b.c0 >= MAX_COLS - 1;
        const key = wholeRows ? 'hiddenRows' : 'hiddenCols';
        if (write !== undefined) {
          const set = { ...(p.sheet[key] ?? {}) };
          for (let k = wholeRows ? b.r0 : b.c0; k <= (wholeRows ? b.r1 : b.c1); k++) { if (truthy(write, ln)) set[k] = true; else delete set[k]; }
          if (Object.keys(set).length) p.sheet[key] = set; else delete p.sheet[key];
          p.changed = true; return undefined;
        }
        return Boolean(p.sheet[key]?.[wholeRows ? b.r0 : b.c0]);
      }
      case 'COLUMNWIDTH': {
        if (write !== undefined) { const px = Math.max(24, Math.min(1200, Math.round(toNum(write, ln) * 7 + 5))); for (let c = b.c0; c <= Math.min(b.c1, b.c0 + 1000); c++) p.sheet.widths[c] = px; p.changed = true; return undefined; }
        return Math.round((((p.sheet.widths[b.c0] ?? 96) - 5) / 7) * 100) / 100;
      }
      case 'ROWHEIGHT': {
        if (write !== undefined) { const px = Math.max(8, Math.min(600, Math.round(toNum(write, ln) * 4 / 3))); const h = { ...(p.sheet.heights ?? {}) }; for (let r = b.r0; r <= Math.min(b.r1, b.r0 + 10000); r++) h[r] = px; p.sheet.heights = h; p.changed = true; return undefined; }
        return Math.round(((p.sheet.heights?.[b.r0] ?? 24) * 3 / 4) * 100) / 100;
      }
      case 'AUTOFIT': {
        const wholeRows = b.c1 - b.c0 >= MAX_COLS - 1;
        if (wholeRows) { if (p.sheet.heights) { for (let r = b.r0; r <= b.r1; r++) delete p.sheet.heights[r]; } p.changed = true; return undefined; }
        const u = used(p);
        for (let c = b.c0; c <= Math.min(b.c1, u.c1); c++) {
          let width = 0;
          for (let r = 0; r <= u.r1; r++) width = Math.max(width, rangeText(p, r, c).length);
          p.sheet.widths[c] = Math.max(24, Math.min(1200, Math.round(width * 7.5 + 16)));
        }
        p.changed = true;
        return undefined;
      }
      case 'NAME': {
        if (write !== undefined) { const name = toStr(write, ln).replace(/^=/, ''); defineName(p, name, `${quoteName(rg.sheet)}!${boxAddress(b)}`, ln); return undefined; }
        const hit = Object.entries(p.sheet.names ?? {}).find(([, ref]) => { const a = parseAddr(String(ref).replace(/^=/, ''), ln); return a && a.boxes[0].r0 === b.r0 && a.boxes[0].c0 === b.c0 && a.boxes[0].r1 === b.r1 && a.boxes[0].c1 === b.c1; });
        return hit ? { kind: 'name', page: p, name: hit[0] } : null;
      }
      case 'ADDCOMMENT': case 'NOTETEXT': {
        if (N === 'NOTETEXT' && !args.length) return p.sheet.notes?.[cellKey(b.r0, b.c0)] ?? '';
        const text = toStr(args[0] ?? named.TEXT ?? '', ln);
        if (N === 'ADDCOMMENT' && p.sheet.notes?.[cellKey(b.r0, b.c0)]) throw new MacroError('hasComment', ln, 1004);
        p.sheet.notes = { ...(p.sheet.notes ?? {}), [cellKey(b.r0, b.c0)]: text };
        p.changed = true;
        return { kind: 'comment', range: rangeOf(rg.sheet, box1(b.r0, b.c0)) };
      }
      case 'COMMENT': return p.sheet.notes?.[cellKey(b.r0, b.c0)] != null ? { kind: 'comment', range: rangeOf(rg.sheet, box1(b.r0, b.c0)) } : null;
      case 'HYPERLINKS': return { kind: 'hyperlinks', range: rg };
      case 'SPECIALCELLS': {
        const type = toNum(args[0] ?? named.TYPE, ln);
        const box = clip(isWhole(b) ? rangeOf(rg.sheet, b) : rg);
        const boxes = [];
        const u = used(p);
        if (type === 11) return rangeOf(rg.sheet, box1(u.r1, u.c1));
        for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) {
          const f = p.sheet.formulas[cellKey(r, c)]; const v = raw(p, r, c);
          const hit = type === 2 ? !f && v != null && v !== '' : type === -4123 ? Boolean(f) : type === 4 ? !f && (v == null || v === '') : type === 12 ? !p.sheet.hiddenRows?.[r] && !p.sheet.hiddenCols?.[c] : type === -4144 ? p.sheet.notes?.[cellKey(r, c)] != null : false;
          if (hit) boxes.push(box1(r, c));
        }
        if (!boxes.length) throw new MacroError('noCells', ln, 1004);
        return rangeOf(rg.sheet, boxes[0], mergeBoxes(boxes));
      }
      case 'WORKSHEET': return sheetObj(rg.sheet);
      case 'PARENT': return sheetObj(rg.sheet);
      case 'CALCULATE': p.stale = true; fresh(p); return undefined;
      case 'SHOW': case 'ACTIVATEPREVIOUS': return undefined;
      case 'DIRTY': p.stale = true; return undefined;
      case 'HEIGHT': return (b.r1 - b.r0 + 1) * 18;
      case 'WIDTH': return (b.c1 - b.c0 + 1) * 64;
      case 'LEFT': return b.c0 * 64;
      case 'TOP': return b.r0 * 18;
      case 'STYLE': return 'Normal';
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  const inBox = (b, r, c) => r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1;
  const clipSelection = (b) => ({ r0: b.r0, c0: b.c0, r1: Math.min(b.r1, b.r0 + 9999), c1: Math.min(b.c1, b.c0 + 999) });
  function mergeBoxes(boxes) {
    // Cells next to each other along a row join into one area (fewer areas to walk).
    const out = [];
    for (const b of boxes) { const last = out[out.length - 1]; if (last && last.r0 === b.r0 && last.r1 === b.r1 && last.c1 + 1 === b.c0) last.c1 = b.c1; else out.push({ ...b }); }
    return out;
  }
  function currentRegion(p, r0, c0) {
    const filled = (r, c) => { const v = raw(p, r, c); return (v != null && v !== '') || p.sheet.formulas[cellKey(r, c)] != null; };
    let b = { r0, c0, r1: r0, c1: c0 };
    for (let changed = true, guardN = 0; changed && guardN < 100000; guardN++) {
      changed = false;
      const grow = (nb) => { b = nb; changed = true; };
      if (b.r0 > 0) for (let c = Math.max(0, b.c0 - 1); c <= b.c1 + 1; c++) if (filled(b.r0 - 1, c)) { grow({ ...b, r0: b.r0 - 1 }); break; }
      for (let c = Math.max(0, b.c0 - 1); c <= b.c1 + 1; c++) if (filled(b.r1 + 1, c)) { grow({ ...b, r1: b.r1 + 1 }); break; }
      if (b.c0 > 0) for (let r = Math.max(0, b.r0 - 1); r <= b.r1 + 1; r++) if (filled(r, b.c0 - 1)) { grow({ ...b, c0: b.c0 - 1 }); break; }
      for (let r = Math.max(0, b.r0 - 1); r <= b.r1 + 1; r++) if (filled(r, b.c1 + 1)) { grow({ ...b, c1: b.c1 + 1 }); break; }
    }
    return b;
  }
  const guardBox = (p, b, ln) => { if (env.readOnly) throw new MacroError('readOnly', ln); if (p.sheet.protect?.on) throw new MacroError('protected', ln); };
  function clearRange(rg, what, ln) {
    const p = pageOf(rg.sheet, ln);
    for (const b0 of areasOf(rg)) {
      const b = isWhole(b0) ? { ...b0, r1: Math.min(b0.r1, used(p).r1), c1: Math.min(b0.c1, used(p).c1) } : b0;
      for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) {
        if (what !== 'formats') { guard(p, r, c, ln); const key = cellKey(r, c); if (p.cells[r]) p.cells[r][c] = null; delete p.sheet.formulas[key]; }
        if (what !== 'contents') { delete p.sheet.formats[cellKey(r, c)]; }
        if (what === 'all' && p.sheet.notes) delete p.sheet.notes[cellKey(r, c)];
      }
      if (what !== 'contents') p.sheet.merges = (p.sheet.merges ?? []).filter((m) => !(m.r0 >= b.r0 && m.r1 <= b.r1 && m.c0 >= b.c0 && m.c1 <= b.c1));
    }
    touch(p);
  }
  function shiftCells(p, b, insert, axis, ln) {
    guardBox(p, b, ln);
    // Cells move inside the rows (or columns) of the box only — the rest of the sheet stays.
    const h = b.r1 - b.r0 + 1; const w = b.c1 - b.c0 + 1;
    const u = used(p);
    const snapshot = (r, c) => ({ v: raw(p, r, c), f: p.sheet.formulas[cellKey(r, c)] ?? null, fm: p.sheet.formats[cellKey(r, c)] ?? null });
    const put = (r, c, x, dr, dc) => { while (p.cells.length <= r) p.cells.push([]); p.cells[r][c] = x?.f ? null : x?.v ?? null; const key = cellKey(r, c); if (x?.f) p.sheet.formulas[key] = shiftFormula(x.f, dr, dc); else delete p.sheet.formulas[key]; if (x?.fm) p.sheet.formats[key] = x.fm; else delete p.sheet.formats[key]; };
    if (axis === 'row') {
      for (let c = b.c0; c <= b.c1; c++) {
        const col = []; for (let r = b.r0; r <= u.r1 + h; r++) col.push(snapshot(r, c));
        const moved = insert ? [...Array.from({ length: h }, () => null), ...col] : col.slice(h);
        moved.forEach((x, k) => put(b.r0 + k, c, x, insert ? h : -h, 0));
        for (let r = b.r0 + moved.length; r <= u.r1 + h; r++) put(r, c, null, 0, 0);
      }
    } else {
      for (let r = b.r0; r <= b.r1; r++) {
        const row = []; for (let c = b.c0; c <= u.c1 + w; c++) row.push(snapshot(r, c));
        const moved = insert ? [...Array.from({ length: w }, () => null), ...row] : row.slice(w);
        moved.forEach((x, k) => put(r, b.c0 + k, x, 0, insert ? w : -w));
        for (let c = b.c0 + moved.length; c <= u.c1 + w; c++) put(r, c, null, 0, 0);
      }
    }
    touch(p); p.stale = true;
  }
  function copyOut(rg) {
    const p = pageOf(rg.sheet);
    const b = isWhole(rg.box) ? clip(rg) : rg.box;
    const cells = [];
    for (let r = b.r0; r <= b.r1; r++) { const row = []; for (let c = b.c0; c <= b.c1; c++) row.push({ v: raw(p, r, c), f: p.sheet.formulas[cellKey(r, c)] ?? null, fm: p.sheet.formats[cellKey(r, c)] ? { ...p.sheet.formats[cellKey(r, c)] } : null }); cells.push(row); }
    return { cells, origin: { r: b.r0, c: b.c0 }, sheet: rg.sheet };
  }
  function pasteBlock(block, dest, mode, ln, transpose = false) {
    const p = pageOf(dest.sheet, ln);
    const h = block.cells.length; const w = block.cells[0]?.length ?? 0;
    // A destination larger than the block (a whole multiple) is filled with repeats.
    const dh = dest.box.r1 - dest.box.r0 + 1; const dw = dest.box.c1 - dest.box.c0 + 1;
    const reps = [(transpose ? w : h), (transpose ? h : w)];
    const ry = !isWhole(dest.box) && dh > reps[0] && dh % reps[0] === 0 ? dh / reps[0] : 1;
    const rx = !isWhole(dest.box) && dw > reps[1] && dw % reps[1] === 0 ? dw / reps[1] : 1;
    for (let yy = 0; yy < ry; yy++) for (let xx = 0; xx < rx; xx++) {
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
        const x = block.cells[r][c];
        const tr = dest.box.r0 + yy * reps[0] + (transpose ? c : r); const tc = dest.box.c0 + xx * reps[1] + (transpose ? r : c);
        if (mode !== 'formats') {
          if (x.f && mode !== 'values') writeFormula(p, tr, tc, shiftFormula(x.f, tr - block.origin.r - r + (transpose ? r - c : 0) + r, tc - block.origin.c - c + (transpose ? c - r : 0) + c), ln);
          else putCell(p, tr, tc, x.v === 'TRUE' ? true : x.v === 'FALSE' ? false : x.v, ln);
        }
        if (mode === 'all' || mode === 'formats') { const key = cellKey(tr, tc); if (x.fm) p.sheet.formats[key] = { ...x.fm }; else if (mode === 'formats' || mode === 'all') delete p.sheet.formats[key]; p.changed = true; }
      }
    }
  }
  function paste(dest, mode, ln, transpose = false) {
    pasteBlock(clipboard, dest, mode, ln, transpose);
    if (clipboard.cut) { clearRange(clipboard.cut, 'all', ln); clipboard = null; }
  }
  function copyCell(sp, sr, sc, dp, tr, tc, mode, ln) {
    const f = sp.sheet.formulas[cellKey(sr, sc)];
    if (f) writeFormula(dp, tr, tc, shiftFormula(f, tr - sr, tc - sc), ln);
    else putCell(dp, tr, tc, read(sp, sr, sc), ln);
    const fm = sp.sheet.formats[cellKey(sr, sc)];
    const key = cellKey(tr, tc);
    if (fm) dp.sheet.formats[key] = { ...fm }; else delete dp.sheet.formats[key];
  }
  function autoFill(p, src, dest, type, ln) {
    // Numbers and dates continue a series (the step of the source), text and formulas repeat (formulas move).
    const down = dest.r1 > src.r1 || dest.r0 < src.r0;
    const lines = down ? src.c1 - src.c0 + 1 : src.r1 - src.r0 + 1;
    for (let k = 0; k < lines; k++) {
      const seq = [];
      const len = down ? src.r1 - src.r0 + 1 : src.c1 - src.c0 + 1;
      for (let j = 0; j < len; j++) seq.push(down ? [src.r0 + j, src.c0 + k] : [src.r0 + k, src.c0 + j]);
      const vals = seq.map(([r, c]) => raw(p, r, c));
      const numeric = type !== 1 && vals.every((v) => typeof v === 'number') && !seq.some(([r, c]) => p.sheet.formulas[cellKey(r, c)]);
      const step = numeric ? (len > 1 ? (vals[len - 1] - vals[0]) / (len - 1) : type === 2 ? 1 : 0) : 0;
      const total = down ? dest.r1 - dest.r0 + 1 : dest.c1 - dest.c0 + 1;
      for (let j = len; j < total; j++) {
        const [tr, tc] = down ? [dest.r0 + j, src.c0 + k] : [src.r0 + k, dest.c0 + j];
        const [sr, sc] = seq[j % len];
        if (numeric) { putCell(p, tr, tc, vals[len - 1] + step * (j - len + 1), ln); const fm = p.sheet.formats[cellKey(sr, sc)]; if (fm) p.sheet.formats[cellKey(tr, tc)] = { ...fm }; }
        else copyCell(p, sr, sc, p, tr, tc, 'all', ln);
      }
    }
  }
  function defineName(p, name, ref, ln) {
    if (!/^[A-Za-z_\\À-￿][\w.À-￿]*$/.test(name) || /^[A-Za-z]{1,3}\d+$/.test(name)) throw new MacroError('badName', ln, 1004);
    p.sheet.names = { ...(p.sheet.names ?? {}), [name]: String(ref).replace(/^=/, '') };
    p.changed = true;
  }
  function borderEdges(rg, which, style) {
    const p = pageOf(rg.sheet);
    const b = rg.box;
    for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) {
      const f = formatOf(p, r, c);
      let sides = f.bd ?? '';
      const want = new Set();
      if (which.includes(8) && r === b.r0) want.add('t');
      if (which.includes(9) && r === b.r1) want.add('b');
      if (which.includes(7) && c === b.c0) want.add('l');
      if (which.includes(10) && c === b.c1) want.add('r');
      if (which.includes(12) && r < b.r1) want.add('b');
      if (which.includes(12) && r > b.r0) want.add('t');
      if (which.includes(11) && c < b.c1) want.add('r');
      if (which.includes(11) && c > b.c0) want.add('l');
      for (const s of want) sides = style ? (sides.includes(s) ? sides : sides + s) : sides.replace(s, '');
      sides = 'tblr'.split('').filter((s) => sides.includes(s)).join('');
      setFormat(p, r, c, { bd: sides || null, bw: style && style.w >= 4 ? 2 : style ? f.bw ?? null : sides ? f.bw ?? null : null, bc: style?.color ?? (sides ? f.bc ?? null : null) });
    }
  }
  function styleMember(obj, N, args, ln, write) {
    if (obj.kind === 'tab') {
      if (N === 'COLOR') { if (write !== undefined) { obj.page.color = write === false || toNum(write, ln) === -4142 ? null : colorHex(write); env.structure = true; return undefined; } return obj.page.color ? colorNumber(obj.page.color) : false; }
      if (N === 'COLORINDEX') { if (write !== undefined) { obj.page.color = toNum(write, ln) < 0 ? null : colorHex(PALETTE[toNum(write, ln)] ?? 0); env.structure = true; return undefined; } return -4142; }
      throw new MacroError(`noMember:${N}`, ln);
    }
    const rg = obj.range;
    const p = pageOf(rg.sheet, ln);
    const first = formatOf(p, rg.box.r0, rg.box.c0);
    const each = (patch) => eachCell(rg, (r, c) => setFormat(p, r, c, patch));
    if (obj.kind === 'borders' || obj.kind === 'border') {
      const which = obj.kind === 'border' ? [obj.which] : [7, 8, 9, 10, 11, 12];
      if (obj.kind === 'borders' && (N === 'ITEM' || N === '')) return { kind: 'border', range: rg, which: toNum(args[0], ln) };
      if (N === 'LINESTYLE') { if (write !== undefined) { borderEdges(rg, which, toNum(write, ln) === -4142 ? null : { w: 2 }); return undefined; } return first.bd ? 1 : -4142; }
      if (N === 'WEIGHT') { if (write !== undefined) { borderEdges(rg, which, { w: toNum(write, ln) }); return undefined; } return first.bw >= 2 ? 4 : 2; }
      if (N === 'COLOR') { if (write !== undefined) { borderEdges(rg, which, { w: 2, color: colorHex(write) }); return undefined; } return first.bc ? colorNumber(first.bc) : 0; }
      if (N === 'COLORINDEX') { if (write !== undefined) { borderEdges(rg, which, { w: 2, color: colorHex(PALETTE[toNum(write, ln)] ?? 0) }); return undefined; } return 1; }
      throw new MacroError(`noMember:${N}`, ln);
    }
    if (obj.kind === 'interior') {
      if (N === 'COLOR') { if (write !== undefined) { each({ fill: colorHex(write) }); return undefined; } return first.fill ? colorNumber(first.fill) : 16777215; }
      if (N === 'COLORINDEX') { if (write !== undefined) { const n = toNum(write, ln); each({ fill: n < 0 ? null : colorHex(PALETTE[n] ?? 16777215) }); return undefined; } return first.fill ? Math.max(1, PALETTE.indexOf(colorNumber(first.fill))) : -4142; }
      if (N === 'PATTERN') { if (write !== undefined) { if (toNum(write, ln) === -4142) each({ fill: null }); return undefined; } return first.fill ? 1 : -4142; }
      if (N === 'THEMECOLOR' || N === 'TINTANDSHADE' || N === 'PATTERNCOLORINDEX' || N === 'PATTERNCOLOR') return write !== undefined ? undefined : 0;
      throw new MacroError(`noMember:${N}`, ln);
    }
    const key = { BOLD: 'b', ITALIC: 'i', UNDERLINE: 'u', STRIKETHROUGH: 's', COLOR: 'color', SIZE: 'fs', NAME: 'ff', COLORINDEX: 'color', SUPERSCRIPT: 'sup', SUBSCRIPT: 'sub' }[N];
    if (key === undefined) { if (N === 'THEMECOLOR' || N === 'FONTSTYLE' || N === 'SHADOW' || N === 'OUTLINEFONT') return write !== undefined ? undefined : 0; throw new MacroError(`noMember:${N}`, ln); }
    if (write !== undefined) {
      let v;
      if (N === 'COLORINDEX') v = toNum(write, ln) < 0 ? null : colorHex(PALETTE[toNum(write, ln)] ?? 0);
      else if (key === 'color') v = colorHex(write);
      else if (key === 'fs') v = toNum(write, ln);
      else if (key === 'ff') v = toStr(write, ln);
      else if (key === 'u') v = typeof write === 'number' ? write !== -4142 && write !== 0 : truthy(write, ln);
      else v = truthy(write, ln);
      each({ [key]: v || (key === 'fs' ? null : v) });
      return undefined;
    }
    if (key === 'color') return N === 'COLORINDEX' ? (first.color ? Math.max(1, PALETTE.indexOf(colorNumber(first.color))) : -4105) : first.color ? colorNumber(first.color) : 0;
    if (key === 'fs') return first.fs ?? 11;
    if (key === 'ff') return first.ff ?? 'Calibri';
    if (key === 'u') return first.u ? 2 : -4142;
    return Boolean(first[key]);
  }
  function commentMember(obj, N, args, ln, write) {
    const rg = obj.range; const p = pageOf(rg.sheet, ln); const key = cellKey(rg.box.r0, rg.box.c0);
    switch (N) {
      case 'TEXT': if (args.length || write !== undefined) { p.sheet.notes = { ...(p.sheet.notes ?? {}), [key]: toStr(args[0] ?? write, ln) }; p.changed = true; return undefined; } return p.sheet.notes?.[key] ?? '';
      case 'DELETE': if (p.sheet.notes) { delete p.sheet.notes[key]; p.changed = true; } return undefined;
      case 'PARENT': return rg;
      case 'AUTHOR': return ui.userName?.() ?? 'User';
      case 'VISIBLE': case 'SHAPE': return write !== undefined ? undefined : false;
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  function hyperlinksMember(obj, N, args, named, ln) {
    const p = pageOf(obj.range.sheet, ln);
    if (N === 'ADD') {
      const anchor = args[0] ?? named.ANCHOR; const address = toStr(args[1] ?? named.ADDRESS ?? '', ln); const sub = toStr(args[2] ?? named.SUBADDRESS ?? '', ln);
      const text = args[4] ?? named.TEXTTODISPLAY;
      const rg = anchor?.kind === 'range' ? anchor : obj.range;
      const key = cellKey(rg.box.r0, rg.box.c0);
      p.sheet.links = { ...(p.sheet.links ?? {}), [key]: address || (sub ? `#${sub}` : '') };
      if (text != null && text !== MISSING) putCell(p, rg.box.r0, rg.box.c0, toStr(text, ln), ln); else if (raw(p, rg.box.r0, rg.box.c0) == null) putCell(p, rg.box.r0, rg.box.c0, address || sub, ln);
      p.changed = true;
      return undefined;
    }
    if (N === 'COUNT') { const b = obj.range.box; return Object.keys(p.sheet.links ?? {}).filter((k) => { const [r, c] = splitKey(k); return inBox(b, r, c); }).length; }
    if (N === 'DELETE') { const b = obj.range.box; for (const k of Object.keys(p.sheet.links ?? {})) { const [r, c] = splitKey(k); if (inBox(b, r, c)) delete p.sheet.links[k]; } p.changed = true; return undefined; }
    throw new MacroError(`noMember:${N}`, ln);
  }
  function namesMember(N, args, named, ln, page = null) {
    const p = page ?? pageOf(activeName(), ln);
    const all = () => pages.flatMap((q) => Object.keys(q.sheet.names ?? {}).map((name) => ({ kind: 'name', page: q, name })));
    switch (N) {
      case 'ADD': {
        const name = toStr(args[0] ?? named.NAME, ln);
        const ref = args[1] ?? named.REFERSTO;
        defineName(p, name, ref?.kind === 'range' ? `${quoteName(ref.sheet)}!${boxAddress(ref.box)}` : toStr(ref, ln), ln);
        return { kind: 'name', page: p, name };
      }
      case 'COUNT': return all().length;
      case 'ITEM': case '': {
        const k = args[0];
        if (typeof k === 'number') { const n = all()[Math.round(k) - 1]; if (!n) throw new MacroError('subscript', ln); return n; }
        const n = all().find((x) => x.name.toUpperCase() === toStr(k, ln).toUpperCase());
        if (!n) throw new MacroError('subscript', ln);
        return n;
      }
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  function nameMember(obj, N, ln, write) {
    const ref = obj.page.sheet.names?.[obj.name];
    switch (N) {
      case 'NAME': if (write !== undefined) { const v = ref; delete obj.page.sheet.names[obj.name]; defineName(obj.page, toStr(write, ln), v, ln); obj.name = toStr(write, ln); return undefined; } return obj.name;
      case 'REFERSTO': if (write !== undefined) { defineName(obj.page, obj.name, toStr(write, ln), ln); return undefined; } return `=${ref ?? ''}`;
      case 'REFERSTORANGE': { const a = parseAddr(String(ref ?? ''), ln); if (!a) throw new MacroError('badRange', ln); return rangeOf(a.sheet ? pageOf(a.sheet, ln).name : obj.page.name, a.boxes[0], a.boxes); }
      case 'VALUE': return `=${ref ?? ''}`;
      case 'DELETE': delete obj.page.sheet.names[obj.name]; obj.page.changed = true; return undefined;
      case 'VISIBLE': return true;
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  function collectionMember(col, N, args, named, ln) {
    const find = (k) => {
      if (typeof k === 'number' || k instanceof VDate) { const i = Math.round(toNum(k, ln)) - 1; if (!(i >= 0 && i < col.items.length)) throw new MacroError('subscript', ln); return i; }
      const key = toStr(k, ln).toLowerCase();
      const i = col.items.findIndex((x) => x.key === key);
      if (i < 0) throw new MacroError('invalidCall', ln);
      return i;
    };
    switch (N) {
      case 'ADD': {
        const item = args[0] ?? named.ITEM; const key = args[1] ?? named.KEY; const before = args[2] ?? named.BEFORE; const after = args[3] ?? named.AFTER;
        const k = key == null || key === MISSING ? null : toStr(key, ln).toLowerCase();
        if (k != null && col.items.some((x) => x.key === k)) throw new MacroError('duplicateKey', ln);
        const entry = { key: k, value: item };
        if (before != null && before !== MISSING) col.items.splice(find(before), 0, entry);
        else if (after != null && after !== MISSING) col.items.splice(find(after) + 1, 0, entry);
        else col.items.push(entry);
        return undefined;
      }
      case 'COUNT': return col.items.length;
      case 'ITEM': case '': return col.items[find(args[0])].value;
      case 'REMOVE': col.items.splice(find(args[0]), 1); return undefined;
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  function dictionaryMember(d, N, args, ln, write) {
    switch (N) {
      case 'ADD': { const k = dictKey(d, args[0]); if (d.map.has(k)) throw new MacroError('duplicateKey', ln); d.map.set(k, { key: args[0], value: args[1] }); return undefined; }
      case 'EXISTS': return d.map.has(dictKey(d, args[0]));
      case 'ITEM': case '': {
        const k = dictKey(d, args[0]);
        if (write !== undefined) { const old = d.map.get(k); d.map.set(k, { key: old?.key ?? args[0], value: write }); return undefined; }
        if (!d.map.has(k)) d.map.set(k, { key: args[0], value: null });
        return d.map.get(k).value;
      }
      case 'KEY': if (write !== undefined) { const k = dictKey(d, args[0]); const old = d.map.get(k); if (!old) throw new MacroError('noKey', ln); d.map.delete(k); d.map.set(dictKey(d, write), { key: write, value: old.value }); return undefined; } break;
      case 'KEYS': return VArray.of1D([...d.map.values()].map((x) => x.key));
      case 'ITEMS': return VArray.of1D([...d.map.values()].map((x) => x.value));
      case 'COUNT': return d.map.size;
      case 'REMOVE': { const k = dictKey(d, args[0]); if (!d.map.has(k)) throw new MacroError('noKey', ln); d.map.delete(k); return undefined; }
      case 'REMOVEALL': d.map.clear(); return undefined;
      case 'COMPAREMODE': if (write !== undefined) { if (d.map.size) throw new MacroError('invalidCall', ln); d.compare = toNum(write, ln); return undefined; } return d.compare;
      default: break;
    }
    throw new MacroError(`noMember:${N}`, ln);
  }
  function errMember(N, args, ln, write) {
    switch (N) {
      case 'NUMBER': if (write !== undefined) { errObj.number = toNum(write, ln); return undefined; } return errObj.number;
      case 'DESCRIPTION': if (write !== undefined) { errObj.description = toStr(write, ln); return undefined; } return errObj.description;
      case 'SOURCE': if (write !== undefined) { errObj.source = toStr(write, ln); return undefined; } return errObj.source;
      case 'CLEAR': errObj.number = 0; errObj.description = ''; errObj.source = ''; return undefined;
      case 'RAISE': {
        const n = Math.round(toNum(args[0], ln));
        const desc = args[2] != null && args[2] !== MISSING ? toStr(args[2], ln) : errorText(n);
        throw new MacroError('raised', ln, n, desc);
      }
      case 'LASTDLLERROR': case 'HELPCONTEXT': return 0;
      case 'HELPFILE': return '';
      default: throw new MacroError(`noMember:${N}`, ln);
    }
  }
  function global(N, args, named, ln) {
    const sel = env.selection;
    switch (N) {
      case 'RANGE': return rangeFrom(activeName(), args, ln);
      case 'CELLS': return cellsOf(activeName(), args, ln);
      case 'ROWS': return args.length ? rowsAt(activeName(), args[0], ln) : rowsOf(rangeOf(activeName(), { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 }));
      case 'COLUMNS': return args.length ? colsAt(activeName(), args[0], ln) : colsOf(rangeOf(activeName(), { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLS - 1 }));
      case 'ACTIVECELL': return rangeOf(sel.sheet ?? activeName(), box1(sel.active.r, sel.active.c));
      case 'SELECTION': return rangeOf(sel.sheet ?? activeName(), sel.box);
      case 'WORKSHEETS': case 'SHEETS': return args.length ? sheetsMember('ITEM', args, named, ln) : { kind: 'sheets' };
      case 'ACTIVESHEET': return sheetObj(activeName());
      case 'ACTIVEWORKBOOK': case 'THISWORKBOOK': case 'WORKBOOKS': return { kind: 'book' };
      case 'APPLICATION': return { kind: 'app' };
      case 'WORKSHEETFUNCTION': return { kind: 'wsf' };
      case 'ERR': return errObj;
      case 'DEBUG': return { kind: 'debug' };
      case 'NAMES': return args.length ? namesMember('ITEM', args, named, ln) : { kind: 'names' };
      case 'INTERSECT': return intersect(args.filter((a) => a?.kind === 'range'), ln);
      case 'UNION': return union(args.filter((a) => a?.kind === 'range'), ln);
      case 'CALCULATE': return appMember('CALCULATE', args, named, ln);
      case 'EVALUATE': return evaluateText(toStr(args[0], ln), ln);
      default: return undefined;
    }
  }
  // A sheet's own name as a global (Sheet1.Range(…)): its code name or its name.
  const sheetByCode = (N) => { const m = /^SHEET(\d+)$/.exec(N); const i = m ? Number(m[1]) - 1 : -1; if (i >= 0 && i < pages.length) return sheetObj(pages[i].name); const j = pageIndex(N); return j >= 0 && /^[A-Z_][\w]*$/i.test(pages[j].name) ? sheetObj(pages[j].name) : undefined; };

  // ── built-in functions
  const s0 = (a, ln) => toStr(plain(a[0], ln), ln);
  const n = (v, ln) => toNum(plain(v, ln), ln);
  const optional = (v) => v != null && v !== MISSING;
  const compareMode = (v) => (optional(v) ? toNum(v) === 1 : prog.compareText);
  const fmt = (v, code, ln) => {
    const c = NAMED_FORMATS[String(code).toUpperCase()] ?? code;
    const val = plain(v, ln);
    if (/^(YES\/NO|TRUE\/FALSE|ON\/OFF)$/i.test(code)) { const [y, no] = code.split('/'); return truthy(val, ln) ? y : no; }
    if (val == null) return '';
    if (!c || c === 'General') return textOf(val);
    const x = val instanceof VDate ? val.v : typeof val === 'boolean' ? (val ? -1 : 0) : typeof val === 'number' ? val : Number.isFinite(Number(val)) && String(val).trim() !== '' ? Number(val) : (() => { const d = parseDateText(val); return d ?? val; })();
    if (/^[<>!@&]+$/.test(c) && typeof x === 'string') return c.includes('>') ? x.toUpperCase() : c.includes('<') ? x.toLowerCase() : x;
    return formatCode(x, c).text;
  };
  const dateArg = (v, ln) => toDate(plain(v, ln), ln).v;
  const interval = (s) => String(s).toLowerCase();
  function dateAdd(kind, k, serial) {
    const p = partsOf(serial);
    const time = serial - Math.floor(serial);
    const addMonths = (m) => { const y = p.y + Math.floor((p.m - 1 + m) / 12); const mm = ((p.m - 1 + m) % 12 + 12) % 12 + 1; const last = new Date(Date.UTC(y, mm, 0)).getUTCDate(); return serialOf(y, mm, Math.min(p.d, last)) + time; };
    switch (kind) {
      case 'yyyy': return addMonths(12 * k);
      case 'q': return addMonths(3 * k);
      case 'm': return addMonths(k);
      case 'y': case 'd': case 'w': return serial + k;
      case 'ww': return serial + 7 * k;
      case 'h': return serial + k / 24;
      case 'n': return serial + k / 1440;
      case 's': return serial + k / 86400;
      default: throw new MacroError('invalidCall');
    }
  }
  function dateDiff(kind, a, b) {
    const pa = partsOf(a); const pb = partsOf(b);
    switch (kind) {
      case 'yyyy': return pb.y - pa.y;
      case 'q': return (pb.y * 4 + Math.floor((pb.m - 1) / 3)) - (pa.y * 4 + Math.floor((pa.m - 1) / 3));
      case 'm': return (pb.y * 12 + pb.m) - (pa.y * 12 + pa.m);
      case 'y': case 'd': return Math.floor(b) - Math.floor(a);
      case 'w': return Math.trunc((Math.floor(b) - Math.floor(a)) / 7);
      case 'ww': return Math.floor((Math.floor(b) - partsOf(b).wd) / 7) - Math.floor((Math.floor(a) - partsOf(a).wd) / 7);
      case 'h': return Math.floor(Math.round(b * 24 * 3600) / 3600) - Math.floor(Math.round(a * 24 * 3600) / 3600);
      case 'n': return Math.floor(Math.round(b * 86400) / 60) - Math.floor(Math.round(a * 86400) / 60);
      case 's': return Math.round(b * 86400) - Math.round(a * 86400);
      default: throw new MacroError('invalidCall');
    }
  }
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const typeName = (v) => {
    if (v == null) return 'Empty';
    if (v === NULLV) return 'Null';
    if (typeof v === 'string') return 'String';
    if (typeof v === 'boolean') return 'Boolean';
    if (typeof v === 'number') return Number.isInteger(v) ? (Math.abs(v) < 32768 ? 'Integer' : 'Long') : 'Double';
    if (v instanceof VDate) return 'Date';
    if (v instanceof VArray) return `${v.type === 'VARIANT' ? 'Variant' : v.type[0] + v.type.slice(1).toLowerCase()}()`;
    return { range: 'Range', sheet: 'Worksheet', book: 'Workbook', app: 'Application', collection: 'Collection', dictionary: 'Dictionary', err: 'ErrObject', font: 'Font', interior: 'Interior', borders: 'Borders', border: 'Border', comment: 'Comment', name: 'Name', names: 'Names', sheets: 'Sheets', wsf: 'WorksheetFunction', obj: v.cls?.name, udt: v.type }[v.kind] ?? 'Object';
  };
  const varType = (v) => {
    if (v instanceof VArray) return 8192 + 12;
    if (v == null) return 0;
    if (v === NULLV) return 1;
    if (typeof v === 'number') return Number.isInteger(v) ? (Math.abs(v) < 32768 ? 2 : 3) : 5;
    if (v instanceof VDate) return 7;
    if (typeof v === 'string') return 8;
    if (typeof v === 'boolean') return 11;
    return 9;
  };
  const BUILTIN = {
    MSGBOX: (a, ln, nm) => ui.message?.(s0([a[0] ?? nm.PROMPT], ln), Math.round(n(a[1] ?? nm.BUTTONS ?? 0, ln)), toStr(plain(a[2] ?? nm.TITLE ?? '', ln), ln)) ?? 1,
    INPUTBOX: (a, ln, nm) => ui.input?.(s0([a[0] ?? nm.PROMPT], ln), toStr(plain(a[1] ?? nm.TITLE ?? '', ln), ln), toStr(plain(a[2] ?? nm.DEFAULT ?? '', ln), ln)) ?? '',
    RUNCOMMAND: (a, ln) => { if (env.readOnly) throw new MacroError('readOnly', ln); ui.command?.(s0(a, ln)); return undefined; },
    LEN: (a, ln) => (a[0] instanceof VArray ? 0 : a[0]?.kind === 'udt' ? a[0].fields.size * 4 : s0(a, ln).length), LENB: (a, ln) => s0(a, ln).length * 2,
    LEFT: (a, ln) => s0(a, ln).slice(0, Math.max(0, n(a[1], ln))), RIGHT: (a, ln) => { const s = s0(a, ln); const k = Math.max(0, n(a[1], ln)); return k ? s.slice(-k) : ''; },
    MID: (a, ln) => { const s = s0(a, ln); const st = n(a[1], ln) - 1; if (st < 0) throw new MacroError('invalidCall', ln); return optional(a[2]) ? s.slice(st, st + n(a[2], ln)) : s.slice(st); },
    UCASE: (a, ln) => s0(a, ln).toUpperCase(), LCASE: (a, ln) => s0(a, ln).toLowerCase(), TRIM: (a, ln) => s0(a, ln).replace(/^ +| +$/g, ''), LTRIM: (a, ln) => s0(a, ln).replace(/^ +/, ''), RTRIM: (a, ln) => s0(a, ln).replace(/ +$/, ''),
    INSTR: (a, ln) => {
      const hasStart = a.length >= 3 && (typeof plain(a[0], ln) === 'number');
      const start = hasStart ? n(a[0], ln) : 1; const s = toStr(plain(hasStart ? a[1] : a[0], ln), ln); const q = toStr(plain(hasStart ? a[2] : a[1], ln), ln);
      const text = compareMode(hasStart ? a[3] : a[2]);
      if (start < 1) throw new MacroError('invalidCall', ln);
      return (text ? s.toLowerCase().indexOf(q.toLowerCase(), start - 1) : s.indexOf(q, start - 1)) + 1;
    },
    INSTRREV: (a, ln) => { const s = s0(a, ln); const q = toStr(plain(a[1], ln), ln); const start = optional(a[2]) && n(a[2], ln) > 0 ? n(a[2], ln) : s.length; const text = compareMode(a[3]); const i = (text ? s.toLowerCase().lastIndexOf(q.toLowerCase(), start - q.length) : s.lastIndexOf(q, start - q.length)); return q === '' ? start : i + 1; },
    REPLACE: (a, ln) => {
      const s = s0(a, ln); const find = toStr(plain(a[1], ln), ln); const repl = toStr(plain(a[2], ln), ln);
      const start = optional(a[3]) ? n(a[3], ln) : 1; const count = optional(a[4]) ? n(a[4], ln) : -1; const text = compareMode(a[5]);
      if (!find) return s.slice(start - 1);
      const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), text ? 'gi' : 'g');
      let k = 0;
      return s.slice(start - 1).replace(re, (m) => (count < 0 || k++ < count ? repl : m));
    },
    SPACE: (a, ln) => ' '.repeat(Math.max(0, n(a[0], ln))), STRING: (a, ln) => { const ch = typeof plain(a[1], ln) === 'number' ? String.fromCharCode(n(a[1], ln)) : toStr(plain(a[1], ln), ln).charAt(0); return ch.repeat(Math.max(0, n(a[0], ln))); },
    STRREVERSE: (a, ln) => [...s0(a, ln)].reverse().join(''),
    STRCOMP: (a, ln) => { const x = s0(a, ln); const y = toStr(plain(a[1], ln), ln); const text = compareMode(a[2]); const p = text ? x.toLowerCase() : x; const q = text ? y.toLowerCase() : y; return p < q ? -1 : p > q ? 1 : 0; },
    STRCONV: (a, ln) => { const s = s0(a, ln); const k = n(a[1], ln); if (k & 3 === 3 || k === 3) return s.toLowerCase().replace(/(^|[\s\-_])(\p{L})/gu, (m, sp, ch) => sp + ch.toUpperCase()); if (k === 1) return s.toUpperCase(); if (k === 2) return s.toLowerCase(); return s; },
    CHR: (a, ln) => String.fromCharCode(n(a[0], ln)), CHRW: (a, ln) => String.fromCharCode(n(a[0], ln)), ASC: (a, ln) => { const s = s0(a, ln); if (!s) throw new MacroError('invalidCall', ln); return s.charCodeAt(0); }, ASCW: (a, ln) => { const s = s0(a, ln); if (!s) throw new MacroError('invalidCall', ln); return s.charCodeAt(0); },
    FORMAT: (a, ln, nm) => fmt(a[0], optional(a[1] ?? nm.FORMAT) ? toStr(plain(a[1] ?? nm.FORMAT, ln), ln) : '', ln),
    FORMATNUMBER: (a, ln) => { const d = optional(a[1]) ? n(a[1], ln) : 2; return formatCode(n(a[0], ln), `#,##0${d > 0 ? `.${'0'.repeat(d)}` : ''}`).text; },
    FORMATPERCENT: (a, ln) => { const d = optional(a[1]) ? n(a[1], ln) : 2; return formatCode(n(a[0], ln), `0${d > 0 ? `.${'0'.repeat(d)}` : ''}%`).text; },
    FORMATCURRENCY: (a, ln) => { const d = optional(a[1]) ? n(a[1], ln) : 2; return formatCode(n(a[0], ln), `$#,##0${d > 0 ? `.${'0'.repeat(d)}` : ''}`).text; },
    FORMATDATETIME: (a, ln) => { const v = dateArg(a[0], ln); const k = optional(a[1]) ? n(a[1], ln) : 0; return k === 0 ? dateText(v) : formatCode(v, ['', 'dddd, mmmm d, yyyy', 'yyyy-mm-dd', 'h:mm:ss AM/PM', 'hh:mm'][k] ?? 'yyyy-mm-dd').text; },
    CSTR: (a, ln) => s0(a, ln), CINT: (a, ln) => coerce('INTEGER', plain(a[0], ln), ln), CLNG: (a, ln) => coerce('LONG', plain(a[0], ln), ln), CLNGLNG: (a, ln) => coerce('LONGLONG', plain(a[0], ln), ln), CLNGPTR: (a, ln) => coerce('LONG', plain(a[0], ln), ln),
    CBYTE: (a, ln) => coerce('BYTE', plain(a[0], ln), ln), CDBL: (a, ln) => n(a[0], ln), CSNG: (a, ln) => Math.fround(n(a[0], ln)), CCUR: (a, ln) => coerce('CURRENCY', plain(a[0], ln), ln), CDEC: (a, ln) => n(a[0], ln),
    CBOOL: (a, ln) => toBool(plain(a[0], ln), ln), CDATE: (a, ln) => toDate(plain(a[0], ln), ln), CVDATE: (a, ln) => toDate(plain(a[0], ln), ln), CVAR: (a, ln) => plain(a[0], ln), CVERR: (a, ln) => `#ERR${n(a[0], ln)}`,
    VAL: (a, ln) => { const m = /^\s*[-+]?(\d[\d\s]*\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(s0(a, ln).replace(/^\s*&h([0-9a-f]+).*/i, (x, h) => String(parseInt(h, 16)))); return m ? Number(m[0].replace(/\s/g, '')) : 0; },
    STR: (a, ln) => { const x = n(a[0], ln); return (x >= 0 ? ' ' : '') + numText(x); }, HEX: (a, ln) => (Math.round(n(a[0], ln)) >>> 0).toString(16).toUpperCase().replace(/^F{4}(?=[0-9A-F]{4}$)/, ''), OCT: (a, ln) => (Math.round(n(a[0], ln)) >>> 0).toString(8),
    INT: (a, ln) => Math.floor(n(a[0], ln)), FIX: (a, ln) => Math.trunc(n(a[0], ln)), ABS: (a, ln) => Math.abs(n(a[0], ln)), SQR: (a, ln) => { const x = n(a[0], ln); if (x < 0) throw new MacroError('invalidCall', ln); return Math.sqrt(x); }, SGN: (a, ln) => Math.sign(n(a[0], ln)),
    EXP: (a, ln) => Math.exp(n(a[0], ln)), LOG: (a, ln) => { const x = n(a[0], ln); if (x <= 0) throw new MacroError('invalidCall', ln); return Math.log(x); }, SIN: (a, ln) => Math.sin(n(a[0], ln)), COS: (a, ln) => Math.cos(n(a[0], ln)), TAN: (a, ln) => Math.tan(n(a[0], ln)), ATN: (a, ln) => Math.atan(n(a[0], ln)),
    ROUND: (a, ln) => { const d = optional(a[1]) ? n(a[1], ln) : 0; const f = 10 ** d; return bankers(n(a[0], ln) * f) / f; },
    RND: (a, ln) => { if (optional(a[0]) && n(a[0], ln) === 0) return lastRnd; lastRnd = Math.random(); return lastRnd; }, RANDOMIZE: () => undefined,
    IIF: (a, ln) => (truthy(plain(a[0], ln), ln) ? a[1] : a[2]), CHOOSE: (a, ln) => { const i = Math.trunc(n(a[0], ln)); return i >= 1 && i < a.length ? a[i] : null; },
    SWITCH: (a, ln) => { for (let k = 0; k + 1 < a.length; k += 2) if (truthy(plain(a[k], ln), ln)) return a[k + 1]; return NULLV; },
    NOW: () => new VDate(nowSerial()), DATE: () => new VDate(Math.floor(nowSerial())), TIME: () => new VDate(nowSerial() % 1), TIMER: () => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000; },
    DATESERIAL: (a, ln) => { const y = n(a[0], ln); const m = n(a[1], ln); const d = n(a[2], ln); return new VDate((Date.UTC(y < 100 ? (y < 30 ? 2000 + y : 1900 + y) : y, m - 1, d) - EPOCH) / 86400000); },
    TIMESERIAL: (a, ln) => new VDate((n(a[0], ln) * 3600 + n(a[1], ln) * 60 + n(a[2], ln)) / 86400),
    DATEVALUE: (a, ln) => new VDate(Math.floor(dateArg(a[0], ln))), TIMEVALUE: (a, ln) => new VDate(dateArg(a[0], ln) % 1),
    YEAR: (a, ln) => partsOf(dateArg(a[0], ln)).y, MONTH: (a, ln) => partsOf(dateArg(a[0], ln)).m, DAY: (a, ln) => partsOf(dateArg(a[0], ln)).d,
    HOUR: (a, ln) => partsOf(dateArg(a[0], ln)).hh, MINUTE: (a, ln) => partsOf(dateArg(a[0], ln)).mm, SECOND: (a, ln) => partsOf(dateArg(a[0], ln)).ss,
    WEEKDAY: (a, ln) => { const first = optional(a[1]) && n(a[1], ln) > 0 ? n(a[1], ln) : 1; return ((partsOf(dateArg(a[0], ln)).wd - (first - 1) + 7) % 7) + 1; },
    WEEKDAYNAME: (a, ln) => { const first = optional(a[2]) && n(a[2], ln) > 0 ? n(a[2], ln) : 1; const name = DAYS[(n(a[0], ln) - 1 + first - 1) % 7]; return optional(a[1]) && truthy(plain(a[1], ln), ln) ? name.slice(0, 3) : name; },
    MONTHNAME: (a, ln) => { const name = MONTHS[n(a[0], ln) - 1]; if (!name) throw new MacroError('invalidCall', ln); return optional(a[1]) && truthy(plain(a[1], ln), ln) ? name.slice(0, 3) : name; },
    DATEADD: (a, ln) => new VDate(dateAdd(interval(s0(a, ln)), n(a[1], ln), dateArg(a[2], ln))),
    DATEDIFF: (a, ln) => dateDiff(interval(s0(a, ln)), dateArg(a[1], ln), dateArg(a[2], ln)),
    DATEPART: (a, ln) => { const k = interval(s0(a, ln)); const p = partsOf(dateArg(a[1], ln)); const serial = dateArg(a[1], ln); return { yyyy: p.y, q: Math.floor((p.m - 1) / 3) + 1, m: p.m, y: Math.floor(serial) - Math.floor(serialOf(p.y, 1, 1)) + 1, d: p.d, w: p.wd + 1, ww: Math.floor((Math.floor(serial) - Math.floor(serialOf(p.y, 1, 1)) + partsOf(serialOf(p.y, 1, 1)).wd) / 7) + 1, h: p.hh, n: p.mm, s: p.ss }[k]; },
    ISNUMERIC: (a, ln) => { const v = plain(a[0], ln); if (typeof v === 'number' || typeof v === 'boolean') return true; if (v == null || v instanceof VArray || isObject(v)) return v == null ? true : false; return typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.replace(/,/g, ''))); },
    ISEMPTY: (a, ln) => { const v = plain(a[0], ln); return v == null; }, ISNULL: (a, ln) => plain(a[0], ln) === NULLV, ISDATE: (a, ln) => { const v = plain(a[0], ln); return v instanceof VDate || (typeof v === 'string' && parseDateText(v) != null); },
    ISARRAY: (a) => a[0] instanceof VArray, ISOBJECT: (a) => isObject(a[0]) || a[0] === null, ISMISSING: (a) => a[0] === MISSING, ISERROR: (a, ln) => { const v = plain(a[0], ln); return typeof v === 'string' && /^#(ERR\d+|N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!)$/.test(v); },
    TYPENAME: (a) => typeName(a[0]), VARTYPE: (a) => varType(a[0]),
    RGB: (a, ln) => (n(a[0], ln) & 255) + (n(a[1], ln) & 255) * 256 + (n(a[2], ln) & 255) * 65536, QBCOLOR: (a, ln) => QB[n(a[0], ln)] ?? 0,
    UBOUND: (a, ln) => { const arr = a[0]; if (!(arr instanceof VArray)) throw new MacroError('typeMismatch', ln); const d = optional(a[1]) ? n(a[1], ln) - 1 : 0; if (!arr.dims[d]) throw new MacroError('subscript', ln); return arr.dims[d][1]; },
    LBOUND: (a, ln) => { const arr = a[0]; if (!(arr instanceof VArray)) throw new MacroError('typeMismatch', ln); const d = optional(a[1]) ? n(a[1], ln) - 1 : 0; if (!arr.dims[d]) throw new MacroError('subscript', ln); return arr.dims[d][0]; },
    ARRAY: (a) => VArray.of1D(a.map((x) => (x === MISSING ? null : x)), prog.base),
    SPLIT: (a, ln) => { const s = s0(a, ln); const sep = optional(a[1]) ? toStr(plain(a[1], ln), ln) : ' '; const limit = optional(a[2]) ? n(a[2], ln) : -1; if (s === '') return new VArray([[0, -1]]); let parts = sep === '' ? [s] : s.split(sep); if (limit > 0 && parts.length > limit) parts = [...parts.slice(0, limit - 1), parts.slice(limit - 1).join(sep)]; return VArray.of1D(parts); },
    JOIN: (a, ln) => { if (!(a[0] instanceof VArray)) throw new MacroError('typeMismatch', ln); return a[0].data.map((x) => toStr(plain(x, ln), ln)).join(optional(a[1]) ? toStr(plain(a[1], ln), ln) : ' '); },
    FILTER: (a, ln) => { if (!(a[0] instanceof VArray)) throw new MacroError('typeMismatch', ln); const q = toStr(plain(a[1], ln), ln); const inc = optional(a[2]) ? truthy(plain(a[2], ln), ln) : true; const text = compareMode(a[3]); return VArray.of1D(a[0].data.map((x) => toStr(x, ln)).filter((x) => (text ? x.toLowerCase().includes(q.toLowerCase()) : x.includes(q)) === inc)); },
    CREATEOBJECT: (a, ln) => { const cls = s0(a, ln).toUpperCase(); if (cls === 'SCRIPTING.DICTIONARY') return newDictionary(); if (cls === 'VBA.COLLECTION' || cls === 'COLLECTION') return newCollection(); throw new MacroError('cannotCreate', ln); },
    GETOBJECT: (a, ln) => { throw new MacroError('cannotCreate', ln); },
    ERROR: (a, ln) => (optional(a[0]) ? errorText(n(a[0], ln)) : errObj.description), ERL: () => 0,
    DOEVENTS: () => 0, BEEP: () => undefined, ENVIRON: () => '', SHELL: (a, ln) => { throw new MacroError('notAllowed', ln, 5); }, KILL: (a, ln) => { throw new MacroError('notAllowed', ln, 5); },
    NZ: (a) => (a[0] == null ? a[1] ?? 0 : a[0]), EVALUATE: (a, ln) => evaluateText(s0(a, ln), ln),
    DEBUGPRINT: (a, ln) => { ui.log?.(a.map((x) => textOf(plain(x, ln))).join(' ')); return undefined; },
    INTERSECT: (a, ln) => intersect(a.filter((x) => x?.kind === 'range'), ln), UNION: (a, ln) => union(a.filter((x) => x?.kind === 'range'), ln),
  };
  let lastRnd = Math.random();
  /** A value without its object wrapper: a range gives its value. */
  function plain(v, ln) { return v?.kind === 'range' ? rangeMember(v, 'VALUE', [], {}, ln) : v; }

  // ── calls
  function call(name, args, sheet = null, ln = 0, refs = []) {
    const N = String(name).toUpperCase();
    const block = sheet ? prog.sheets[String(sheet).toUpperCase()] : null;
    const proc = block?.procs[N] ?? prog.procs[N] ?? Object.values(prog.sheets).map((s) => s.procs[N]).find(Boolean);
    if (!proc) throw new MacroError(`noMacro:${name}`, ln);
    return invoke(proc, args, refs, null, null, ln, block);
  }
  /**
   * Calls a procedure. `args` are values; `refs` the caller's places (for ByRef: written back after the call);
   * `named` arguments by parameter name; `me` the object of a class procedure.
   */
  function invoke(proc, args, refs = [], named = null, me = null, ln = 0, block = null) {
    const f = frameFor(proc, me);
    f.sheet = block?.name ?? null;
    const params = proc.params;
    const byName = named ?? {};
    params.forEach((p, i) => {
      let v;
      if (p.paramArray) { v = VArray.of1D(args.slice(i).map((x) => (x === MISSING ? null : x))); f.vars.set(p.name, v); f.types.set(p.name, 'VARIANT'); return; }
      v = i < args.length ? args[i] : byName[p.name] !== undefined ? byName[p.name] : MISSING;
      if (v === MISSING) {
        if (p.def) v = evalNode(p.def, f, ln);
        else if (!p.optional) throw new MacroError('wrongArgs', ln);
        else v = p.type === 'VARIANT' ? MISSING : defaultOf(p.type);
      }
      if (p.byVal) v = copyValue(v);
      f.vars.set(p.name, v === MISSING ? MISSING : coerce(p.type, v, ln));
      f.types.set(p.name, p.type);
    });
    if (args.length > params.length && !params.some((p) => p.paramArray)) throw new MacroError('wrongArgs', ln);
    if (proc.kind === 'function' || proc.kind === 'get') { f.vars.set(proc.name.toUpperCase(), defaultOf(proc.type.replace(/\(\)$/, ''))); f.types.set(proc.name.toUpperCase(), proc.type.endsWith('()') ? 'VARIANT' : proc.type); }
    for (const [k, v] of proc.statics) { f.vars.set(k, v); f.statics = f.statics ?? new Set(); f.statics.add(k); }
    try { exec(proc, f); } finally {
      if (f.statics) for (const k of f.statics) proc.statics.set(k, f.vars.get(k));
    }
    // ByRef: what the procedure left in its parameters goes back to the caller's variables.
    params.forEach((p, i) => { if (!p.byVal && !p.paramArray && refs[i]) refs[i](f.vars.get(p.name)); });
    return proc.kind === 'function' || proc.kind === 'get' ? f.vars.get(proc.name.toUpperCase()) : undefined;
  }
  /** Runs a procedure's flat code (with its error handling). */
  function exec(proc, f) {
    const code = proc.code;
    f.slots = new Array(proc.slots);
    let pc = 0;
    for (;;) {
      const ins = code[pc];
      if (!ins) return;
      if (f.withs.length > ins.wd) f.withs.length = ins.wd;
      tick(ins.ln);
      try {
        const next = step(ins, f, pc);
        if (next < 0) return;
        pc = next;
      } catch (e) {
        if (e instanceof EndRun || e instanceof ExitProc) throw e;
        const err = e instanceof MacroError ? e : new MacroError(e?.message ?? 'internal', ins.ln, 1004, null);
        if (!err.line) err.line = ins.ln;
        if (err.message === 'tooLong') throw err;
        if (!f.onError || f.inHandler) throw err;
        errObj.number = err.number; errObj.description = err.description ?? errorText(err.number); errObj.source = 'MyChartMaster';
        if (f.onError === 'next') { pc += 1; continue; }
        f.inHandler = true; f.errPc = pc; pc = f.onError.to;
      }
    }
  }
  function step(ins, f, pc) {
    switch (ins.op) {
      case 'st': statement(ins.st, f); return pc + 1;
      case 'jmp': case 'goto': return ins.to;
      case 'jf': return truthy(val(ins.cond, f, ins.ln), ins.ln) ? pc + 1 : ins.to;
      case 'jt': return truthy(val(ins.cond, f, ins.ln), ins.ln) ? ins.to : pc + 1;
      case 'forinit': {
        const st = ins.st;
        const from = toNum(val(st.from, f, ins.ln), ins.ln); const to = toNum(val(st.to, f, ins.ln), ins.ln); const stp = toNum(val(st.step, f, ins.ln), ins.ln);
        f.slots[ins.slot] = { to, step: stp };
        assign(st.target, from, f, ins.ln, false);
        return (stp >= 0 ? from <= to : from >= to) ? pc + 1 : ins.exit;
      }
      case 'fornext': {
        const s = f.slots[ins.slot];
        const v = toNum(val(ins.st.target, f, ins.ln), ins.ln) + s.step;
        assign(ins.st.target, v, f, ins.ln, false);
        return (s.step >= 0 ? v <= s.to : v >= s.to) ? ins.to : pc + 1;
      }
      case 'eachinit': {
        const src = evalNode(ins.st.src, f, ins.ln);
        let items;
        if (src?.kind === 'range') { items = []; const p = pageOf(src.sheet, ins.ln); for (const b0 of areasOf(src)) { const b = isWhole(b0) ? clip(rangeOf(src.sheet, b0)) : b0; if (src.part === 'rows') for (let r = b.r0; r <= b.r1; r++) items.push(rangeOf(src.sheet, { r0: r, r1: r, c0: b0.c0, c1: b0.c1 })); else if (src.part === 'cols') for (let c = b.c0; c <= b.c1; c++) items.push(rangeOf(src.sheet, { r0: b0.r0, r1: b0.r1, c0: c, c1: c })); else for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) items.push(rangeOf(p.name, box1(r, c))); } }
        else if (src instanceof VArray) items = src.each();
        else if (src?.kind === 'collection') items = src.items.map((x) => x.value);
        else if (src?.kind === 'dictionary') items = [...src.map.values()].map((x) => x.key);
        else if (src?.kind === 'sheets' || src?.kind === 'book') items = pages.map((p) => sheetObj(p.name));
        else if (src?.kind === 'names') items = pages.flatMap((q) => Object.keys(q.sheet.names ?? {}).map((name) => ({ kind: 'name', page: q, name })));
        else if (src?.kind === 'borders') items = [7, 8, 9, 10].map((w) => ({ kind: 'border', range: src.range, which: w }));
        else if (src?.kind === 'obj') { const p = src.cls.props.NEWENUM ?? src.cls.props._NEWENUM; items = p?.get ? (() => { const x = invoke(p.get, [], [], null, src, ins.ln); return x?.kind === 'collection' ? x.items.map((y) => y.value) : x instanceof VArray ? x.data : []; })() : []; }
        else if (src == null) throw new MacroError('noObject', ins.ln);
        else throw new MacroError('typeMismatch', ins.ln);
        f.slots[ins.slot] = { items, i: 0 };
        if (!items.length) return ins.exit;
        assign(ins.st.target, items[0], f, ins.ln, true);
        return pc + 1;
      }
      case 'eachnext': {
        const s = f.slots[ins.slot];
        s.i++;
        if (s.i >= s.items.length) return pc + 1;
        assign(ins.st.target, s.items[s.i], f, ins.ln, true);
        return ins.to;
      }
      case 'eval': f.slots[ins.slot] = val(ins.e, f, ins.ln); return pc + 1;
      case 'case': {
        const v = f.slots[ins.slot];
        const hit = ins.tests.some((t) => {
          if (t.from) return cmp(v, val(t.from, f, ins.ln), ins.ln) >= 0 && cmp(v, val(t.to, f, ins.ln), ins.ln) <= 0;
          const d = cmp(v, val(t.e, f, ins.ln), ins.ln);
          return { '=': d === 0, '<>': d !== 0, '<': d < 0, '>': d > 0, '<=': d <= 0, '>=': d >= 0 }[t.op];
        });
        return hit ? pc + 1 : ins.to;
      }
      case 'with': f.withs.push(evalNode(ins.obj, f, ins.ln)); return pc + 1;
      case 'endwith': f.withs.pop(); return pc + 1;
      case 'ret': return -1;
      case 'end': throw new EndRun();
      case 'onerror':
        if (ins.mode === 'next') f.onError = 'next';
        else if (ins.mode === 'goto') f.onError = { to: ins.to };
        else if (ins.mode === 'off') f.onError = null;
        else { f.inHandler = false; }
        if (ins.mode !== 'reset') { errObj.number = 0; errObj.description = ''; }
        if (ins.mode === 'reset') { errObj.number = 0; errObj.description = ''; }
        return pc + 1;
      case 'resume': {
        if (!f.inHandler) throw new MacroError('noResume', ins.ln);
        f.inHandler = false;
        errObj.number = 0; errObj.description = '';
        if (ins.mode === 'here') return f.errPc;
        if (ins.mode === 'next') return f.errPc + 1;
        return ins.to;
      }
      default: throw new MacroError('badStatement', ins.ln);
    }
  }
  function statement(st, f) {
    const ln = st.ln;
    switch (st.k) {
      case 'set': assign(st.target, evalNode(st.value, f, ln), f, ln, st.isSet); return;
      case 'call': callStatement(st.e, f, ln); return;
      case 'dim': {
        for (const d of st.vars) {
          if (st.isStatic && f.proc?.statics.has(d.name)) { f.vars.set(d.name, f.proc.statics.get(d.name)); (f.statics ??= new Set()).add(d.name); continue; }
          f.vars.set(d.name, initialValue(d, { vars: f.vars, types: f.types }, ln, f));
          f.types.set(d.name, d.dims ? 'VARIANT' : d.type);
          if (st.isStatic) { (f.statics ??= new Set()).add(d.name); f.proc?.statics.set(d.name, f.vars.get(d.name)); }
        }
        return;
      }
      case 'const': for (const d of st.vars) f.vars.set(d.name, coerce(d.type, val(d.init, f, ln), ln)); return;
      case 'redim': {
        for (const d of st.vars) {
          const scope = scopeOf(d.name, f) ?? { vars: f.vars, types: f.types };
          const old = scope.vars.get(d.name);
          if (old instanceof VArray && old.fixed) throw new MacroError('fixedArray', ln);
          const dims = d.dims.map(([lo, hi]) => [lo ? Math.round(toNum(val(lo, f, ln), ln)) : prog.base, Math.round(toNum(val(hi, f, ln), ln))]);
          const type = d.type !== 'VARIANT' ? d.type : old instanceof VArray ? old.type : 'VARIANT';
          const arr = new VArray(dims, type, false, prog.types[type] ? () => newUdt(type, ln) : null);
          if (st.preserve && old instanceof VArray && old.dims.length) {
            if (old.dims.length !== dims.length || old.dims.slice(0, -1).some(([lo, hi], k) => lo !== dims[k][0] || hi !== dims[k][1])) throw new MacroError('subscript', ln);
            const idx = (flat, a) => { const out = []; let rest = flat; for (let k = a.dims.length - 1; k >= 0; k--) { const size = a.dims[k][1] - a.dims[k][0] + 1; out.unshift(a.dims[k][0] + (rest % size)); rest = Math.floor(rest / size); } return out; };
            old.data.forEach((v, flat) => { const at = idx(flat, old); const last = at[at.length - 1]; if (last <= dims[dims.length - 1][1]) arr.data[arr.offset(at, ln)] = v; });
          }
          scope.vars.set(d.name, arr);
        }
        return;
      }
      case 'erase': for (const name of st.names) { const scope = scopeOf(name, f); const a = scope?.vars.get(name); if (a instanceof VArray) scope.vars.set(name, a.fixed ? new VArray(a.dims, a.type, true) : new VArray([], a.type, false)); } return;
      case 'raise': {
        const me = f.me;
        if (!me) return;
        const args = st.args.map((x) => val(x, f, ln));
        for (const l of me.listeners) { const proc = l.owner.cls.procs[`${l.field}_${st.name}`]; if (proc) invoke(proc, args, [], null, l.owner, ln); else { const top = prog.procs[`${l.field}_${st.name}`]; if (top && !l.owner.cls) invoke(top, args, [], null, null, ln); } }
        return;
      }
      default: throw new MacroError('badStatement', ln);
    }
  }
  /** A call statement: a Sub, a method, a function whose result is dropped. */
  function callStatement(e, f, ln) {
    if (e.k === 'name') {
      const N = e.v.toUpperCase();
      if (BUILTIN[N]) { BUILTIN[N]([], ln, {}); return; }
      const proc = findProc(N, f);
      if (proc) { invokeProc(proc, [], f, ln); return; }
      const v = evalNode(e, f, ln);
      if (v?.kind === 'obj') return;
      throw new MacroError(`noMacro:${e.v}`, ln);
    }
    if (e.k === 'call') {
      if (e.fn.k === 'name') {
        const N = e.fn.v.toUpperCase();
        if (!scopeOf(N, f)) {
          const named = namedArgs(e.args, f, ln);
          if (BUILTIN[N]) { BUILTIN[N](positional(e.args, f, ln), ln, named); return; }
          const proc = findProc(N, f);
          if (proc) { invokeProc(proc, e.args, f, ln); return; }
          const g = global(N, positional(e.args, f, ln), named, ln);
          if (g !== undefined) return;
          throw new MacroError(`noMacro:${e.fn.v}`, ln);
        }
      }
      if (e.fn.k === 'member') {
        const obj = evalNode(e.fn.obj, f, ln);
        if (obj?.kind === 'debug' && /^print$/i.test(e.fn.name)) { ui.log?.(positional(e.args, f, ln).map((x) => textOf(plain(x, ln))).join(' ')); return; }
        if (obj?.kind === 'obj') { const proc = obj.cls.procs[e.fn.name.toUpperCase()]; if (proc) { invokeProc(proc, e.args, f, ln, obj); return; } }
        member(obj, e.fn.name, positional(e.args, f, ln), namedArgs(e.args, f, ln), ln);
        return;
      }
    }
    if (e.k === 'member') {
      const obj = evalNode(e.obj, f, ln);
      if (obj?.kind === 'obj') { const proc = obj.cls.procs[e.name.toUpperCase()]; if (proc) { invokeProc(proc, [], f, ln, obj); return; } }
      member(obj, e.name, [], {}, ln);
      return;
    }
    evalNode(e, f, ln);
  }
  const positional = (args, f, ln) => args.filter((a) => a.k !== 'named').map((a) => (a.k === 'missing' ? MISSING : evalNode(a, f, ln)));
  const namedArgs = (args, f, ln) => Object.fromEntries(args.filter((a) => a.k === 'named').map((a) => [a.name, evalNode(a.e, f, ln)]));
  function findProc(N, f) {
    if (f.me) { const p = f.me.cls.procs[N]; if (p) return p; }
    if (f.sheet) { const p = prog.sheets[f.sheet.toUpperCase()]?.procs[N]; if (p) return p; }
    return prog.procs[N] ?? null;
  }
  /** Calls a user procedure with argument expressions (ByRef places are written back). */
  function invokeProc(proc, argNodes, f, ln, me = null) {
    const pos = argNodes.filter((a) => a.k !== 'named');
    const args = pos.map((a) => (a.k === 'missing' ? MISSING : evalNode(a, f, ln)));
    const refs = pos.map((a) => refOf(a, f, ln));
    const named = namedArgs(argNodes, f, ln);
    // Named arguments for ByRef parameters are passed by value.
    return invoke(proc, args, refs, named, me ?? (proc && f.me && f.me.cls.procs[proc.name.toUpperCase()] === proc ? f.me : null), ln, f.sheet ? prog.sheets[f.sheet.toUpperCase()] : null);
  }
  /** Where a ByRef argument writes back: a variable, an array element, an object field — or null (a value). */
  function refOf(a, f, ln) {
    if (a.k === 'name') { const N = a.v.toUpperCase(); const scope = scopeOf(N, f); if (scope) return (v) => setScoped(scope, N, v, ln); return null; }
    if (a.k === 'call' && a.fn.k === 'name') { const scope = scopeOf(a.fn.v.toUpperCase(), f); const arr = scope?.vars.get(a.fn.v.toUpperCase()); if (arr instanceof VArray) { const idx = a.args.map((x) => toNum(val(x, f, ln), ln)); return (v) => { arr.data[arr.offset(idx, ln)] = v; }; } }
    return null;
  }
  function setScoped(scope, N, v, ln, owner = null) {
    const type = scope.types?.get(N);
    const value = type && !(v instanceof VArray) && !isObject(v) ? coerce(type, v, ln) : v;
    scope.vars.set(N, value);
    // WithEvents: an object put in a field of an object (or the module) tells it who listens.
    if (owner && value?.kind === 'obj' && owner.cls?.vars?.some((d) => d.name === N && d.withEvents)) value.listeners.push({ owner, field: N });
  }

  // ── expressions
  function index(v, args, ln) {
    if (v instanceof VArray) { const idx = args.map((a) => toNum(plain(a, ln), ln)); return v.data[v.offset(idx, ln)]; }
    if (v?.kind === 'range') return rangeMember(v, 'ITEM', args, {}, ln);
    if (v?.kind === 'collection') return collectionMember(v, 'ITEM', args, {}, ln);
    if (v?.kind === 'dictionary') return dictionaryMember(v, 'ITEM', args, ln);
    if (v?.kind === 'sheets' || v?.kind === 'book') return sheetsMember('ITEM', args, {}, ln);
    if (v?.kind === 'names') return namesMember('ITEM', args, {}, ln);
    if (v?.kind === 'borders') return { kind: 'border', range: v.range, which: toNum(args[0], ln) };
    if (v?.kind === 'obj') { const def = v.cls; const dflt = def.props.ITEM?.get ?? def.procs.ITEM; if (dflt) return invoke(dflt, args, [], null, v, ln); }
    if (typeof v === 'string' && !args.length) return v;
    throw new MacroError('typeMismatch', ln);
  }
  function lookupName(n, f, ln) {
    const N = n.v.toUpperCase();
    const scope = scopeOf(N, f);
    if (scope) { const v = scope.vars.get(N); return v === MISSING ? MISSING : v; }
    if (consts.has(N)) return consts.get(N);
    if (N in CONSTS) return CONSTS[N];
    const g = global(N, [], {}, ln);
    if (g !== undefined) return g;
    if (BUILTIN[N]) return BUILTIN[N]([], ln, {});
    const proc = findProc(N, f);
    if (proc) return invokeProc(proc, [], f, ln);
    const prop = f.me?.cls.props[N]?.get ?? prog.props[N]?.get;
    if (prop) return invoke(prop, [], [], null, f.me, ln);
    if (prog.enums[N]) return { kind: 'enum', name: N };
    const sh = sheetByCode(N);
    if (sh) return sh;
    if (prog.explicit) throw new MacroError(`notDefined:${n.v}`, ln);
    f.vars.set(N, null);
    return null;
  }
  function evalNode(node, f, ln) {
    switch (node.k) {
      case 'lit': return node.v;
      case 'missing': return MISSING;
      case 'paren': { const v = evalNode(node.e, f, ln); return v?.kind === 'range' ? plain(v, ln) : v; }
      case 'neg': { const v = val(node.x, f, ln); if (v == null) return 0; if (v instanceof VDate) return new VDate(-v.v); return -toNum(v, ln); }
      case 'not': { const v = val(node.x, f, ln); return typeof v === 'number' ? ~v : typeof v === 'boolean' ? !v : !truthy(v, ln); }
      case 'with': { const w = f.withs[f.withs.length - 1]; if (w === undefined) throw new MacroError('noBlock', ln); return w; }
      case 'me': if (!f.me) throw new MacroError('invalidMe', ln); return f.me;
      case 'named': return evalNode(node.e, f, ln);
      case 'new': return newObject(node.cls, ln);
      case 'eval': return evaluateText(node.text, ln);
      case 'typeof': { const v = evalNode(node.x, f, ln); return typeName(v).toUpperCase() === node.cls.split('.').pop() || (node.cls === 'OBJECT' && isObject(v)); }
      case 'name': return lookupName(node, f, ln);
      case 'member': {
        const obj = node.obj.k === 'name' && prog.enums[node.obj.v.toUpperCase()] ? { kind: 'enum', name: node.obj.v.toUpperCase() } : evalNode(node.obj, f, ln);
        if (obj?.kind === 'enum') { const k = node.name.toUpperCase(); if (!consts.has(k)) throw new MacroError(`noMember:${node.name}`, ln); return consts.get(k); }
        return member(obj, node.name, [], {}, ln);
      }
      case 'call': {
        const args = positional(node.args, f, ln);
        const named = namedArgs(node.args, f, ln);
        if (node.fn.k === 'member') {
          const obj = evalNode(node.fn.obj, f, ln);
          if (obj?.kind === 'obj') { const proc = obj.cls.procs[node.fn.name.toUpperCase()]; if (proc) return invokeProc(proc, node.args, f, ln, obj); }
          // obj.Prop(i) on a property without arguments: the property's value, then its element.
          if (obj?.kind === 'udt') return member(obj, node.fn.name, args, named, ln);
          return member(obj, node.fn.name, args, named, ln);
        }
        if (node.fn.k === 'name') {
          const N = node.fn.v.toUpperCase();
          const scope = scopeOf(N, f);
          if (scope) {
            const v = scope.vars.get(N);
            const proc = findProc(N, f);
            // Inside a Function its name is the result: Name(…) with arguments calls it again.
            if (proc && !(v instanceof VArray) && !isObject(v) && f.proc === proc) return invokeProc(proc, node.args, f, ln);
            return index(v, args, ln);
          }
          if (BUILTIN[N]) return BUILTIN[N](args, ln, named);
          const proc = findProc(N, f);
          if (proc) return invokeProc(proc, node.args, f, ln);
          const g = global(N, args, named, ln);
          if (g !== undefined) return g;
          const prop = f.me?.cls.props[N]?.get ?? prog.props[N]?.get;
          if (prop) return invoke(prop, args, [], null, f.me, ln);
          throw new MacroError(`noFunction:${node.fn.v}`, ln);
        }
        return index(evalNode(node.fn, f, ln), args, ln);
      }
      case 'bin': return binary(node, f, ln);
      default: throw new MacroError('badExpression', ln);
    }
  }
  /** A value (objects with a default value give it; a range gives its value). */
  function val(node, f, ln) { const v = evalNode(node, f, ln); return v?.kind === 'range' ? plain(v, ln) : v === MISSING ? null : v; }
  function binary(node, f, ln) {
    if (node.op === 'IS') { const a = evalNode(node.a, f, ln); const b = evalNode(node.b, f, ln); return a === b || (a?.kind === 'range' && b?.kind === 'range' && a.sheet === b.sheet && JSON.stringify(a.box) === JSON.stringify(b.box)) || (a?.kind === 'sheet' && b?.kind === 'sheet' && a.name === b.name); }
    const a = val(node.a, f, ln); const b = val(node.b, f, ln);
    if (a === NULLV || b === NULLV) return ['AND', 'OR'].includes(node.op) ? NULLV : NULLV;
    switch (node.op) {
      case '+': {
        if (typeof a === 'string' && typeof b === 'string') return a + b;
        if (a == null && typeof b === 'string') return b;
        if (b == null && typeof a === 'string') return a;
        if (a instanceof VDate || b instanceof VDate) return new VDate(toNum(a, ln) + toNum(b, ln));
        return toNum(a, ln) + toNum(b, ln);
      }
      case '-': if (a instanceof VDate && !(b instanceof VDate)) return new VDate(a.v - toNum(b, ln)); return toNum(a, ln) - toNum(b, ln);
      case '*': return toNum(a, ln) * toNum(b, ln);
      case '/': { const d = toNum(b, ln); if (d === 0) throw new MacroError(toNum(a, ln) === 0 ? 'overflow' : 'divZero', ln); return toNum(a, ln) / d; }
      case '\\': { const d = bankers(toNum(b, ln)); if (d === 0) throw new MacroError('divZero', ln); return Math.trunc(bankers(toNum(a, ln)) / d); }
      case 'MOD': { const d = bankers(toNum(b, ln)); if (d === 0) throw new MacroError('divZero', ln); return bankers(toNum(a, ln)) % d; }
      case '^': return toNum(a, ln) ** toNum(b, ln);
      case '&': return textOf(a) + textOf(b);
      case '=': return cmp(a, b, ln) === 0;
      case '<>': return cmp(a, b, ln) !== 0;
      case '<': return cmp(a, b, ln) < 0;
      case '>': return cmp(a, b, ln) > 0;
      case '<=': return cmp(a, b, ln) <= 0;
      case '>=': return cmp(a, b, ln) >= 0;
      case 'LIKE': return likeRegex(toStr(b, ln), prog.compareText).test(toStr(a, ln));
      case 'AND': return typeof a === 'boolean' && typeof b === 'boolean' ? a && b : typeof a === 'boolean' || typeof b === 'boolean' ? (logical(a, ln) & logical(b, ln)) !== 0 && (typeof a === 'boolean' && typeof b === 'boolean') ? true : bitResult(logical(a, ln) & logical(b, ln), a, b) : bankers(toNum(a, ln)) & bankers(toNum(b, ln));
      case 'OR': return typeof a === 'boolean' && typeof b === 'boolean' ? a || b : bitResult(logical(a, ln) | logical(b, ln), a, b);
      case 'XOR': return typeof a === 'boolean' && typeof b === 'boolean' ? a !== b : bitResult(logical(a, ln) ^ logical(b, ln), a, b);
      case 'EQV': return typeof a === 'boolean' && typeof b === 'boolean' ? a === b : bitResult(~(logical(a, ln) ^ logical(b, ln)), a, b);
      case 'IMP': return typeof a === 'boolean' && typeof b === 'boolean' ? !a || b : bitResult(~logical(a, ln) | logical(b, ln), a, b);
      default: throw new MacroError(`badOperator:${node.op}`, ln);
    }
  }
  const logical = (v, ln) => (typeof v === 'boolean' ? (v ? -1 : 0) : bankers(toNum(v, ln)));
  const bitResult = (n, a, b) => (typeof a === 'boolean' && typeof b === 'boolean' ? n !== 0 : (typeof a === 'boolean' || typeof b === 'boolean') && (n === 0 || n === -1) ? n !== 0 : n);
  function cmp(a, b, ln) {
    const num = (v) => (typeof v === 'number' ? v : v instanceof VDate ? v.v : typeof v === 'boolean' ? (v ? -1 : 0) : null);
    const x = num(a); const y = num(b);
    if (x != null && y != null) return x - y;
    if (x != null && b == null) return x;
    if (y != null && a == null) return -y;
    if (x != null && typeof b === 'string') { const n2 = Number(b); if (b.trim() !== '' && Number.isFinite(n2)) return x - n2; return -1; }
    if (y != null && typeof a === 'string') { const n1 = Number(a); if (a.trim() !== '' && Number.isFinite(n1)) return n1 - y; return 1; }
    let s = textOf(a); let t = textOf(b);
    if (prog.compareText) { s = s.toLowerCase(); t = t.toLowerCase(); }
    return s < t ? -1 : s > t ? 1 : 0;
  }
  function assign(target, value, f, ln, isSet) {
    // Without Set an object's value is taken (a range gives its value); with Set the object itself.
    const v = !isSet && value?.kind === 'range' ? rangeValues(value) : value === MISSING ? null : value;
    if (target.k === 'name') {
      const N = target.v.toUpperCase();
      const scope = scopeOf(N, f);
      if (scope) { if (!isSet && isObject(scope.vars.get(N)) && scope.vars.get(N)?.kind === 'range') { rangeMember(scope.vars.get(N), 'VALUE', [], {}, ln, v); return; } setScoped(scope, N, v instanceof VArray && !isSet ? v.copy() : v?.kind === 'udt' ? copyValue(v) : v, ln, f.me && scope.vars === f.me.fields ? f.me : null); if (scope.vars === moduleVars && v?.kind === 'obj' && prog.vars.some((d) => d.name === N && d.withEvents)) v.listeners.push({ owner: { cls: null }, field: N }); return; }
      const prop = f.me?.cls.props[N] ?? prog.props[N];
      if (prop && (prop.let || prop.set)) { invoke(isSet ? prop.set ?? prop.let : prop.let ?? prop.set, [v], [], null, f.me, ln); return; }
      if (['RANGE', 'CELLS', 'ACTIVECELL', 'SELECTION'].includes(N)) { rangeMember(global(N, [], {}, ln), 'VALUE', [], {}, ln, v); return; }
      if (prog.explicit) throw new MacroError(`notDefined:${target.v}`, ln);
      f.vars.set(N, v);
      return;
    }
    if (target.k === 'member') {
      const obj = target.obj.k === 'with' ? evalNode(target.obj, f, ln) : evalNode(target.obj, f, ln);
      member(obj, target.name, [], {}, ln, v, isSet);
      return;
    }
    if (target.k === 'call') {
      const args = positional(target.args, f, ln);
      if (target.fn.k === 'name') {
        const N = target.fn.v.toUpperCase();
        const scope = scopeOf(N, f);
        const holder = scope?.vars.get(N);
        if (holder instanceof VArray) { const idx = args.map((a) => toNum(plain(a, ln), ln)); holder.data[holder.offset(idx, ln)] = holder.type !== 'VARIANT' && !isObject(v) ? coerce(holder.type, v, ln) : v; return; }
        if (holder?.kind === 'dictionary') { dictionaryMember(holder, 'ITEM', args, ln, v); return; }
        if (holder?.kind === 'range') { rangeMember(rangeMember(holder, 'ITEM', args, {}, ln), 'VALUE', [], {}, ln, v); return; }
        if (N === 'MID' && args.length >= 2) {
          const ref = refOf(target.args[0], f, ln);
          const s = toStr(val(target.args[0], f, ln), ln); const st = toNum(args[1], ln) - 1; const len = args[2] != null ? toNum(args[2], ln) : toStr(v, ln).length;
          const repl = toStr(v, ln).slice(0, Math.min(len, s.length - st));
          ref?.(s.slice(0, st) + repl + s.slice(st + repl.length));
          return;
        }
        const prop = f.me?.cls.props[N] ?? prog.props[N];
        if (prop && (prop.let || prop.set)) { invoke(isSet ? prop.set ?? prop.let : prop.let ?? prop.set, [...args, v], [], null, f.me, ln); return; }
      }
      if (target.fn.k === 'member') {
        const obj = evalNode(target.fn.obj, f, ln);
        const N = target.fn.name.toUpperCase();
        if (obj?.kind === 'dictionary' && N === 'ITEM') { dictionaryMember(obj, 'ITEM', args, ln, v); return; }
        if (obj?.kind === 'comment' || obj?.kind === 'obj' || obj?.kind === 'udt') {
          if (obj.kind === 'udt' || (obj.kind === 'obj' && obj.fields.has(N) && obj.fields.get(N) instanceof VArray)) { const arr = obj.fields.get(N); if (arr instanceof VArray) { arr.data[arr.offset(args.map((a) => toNum(a, ln)), ln)] = v; return; } }
          member(obj, target.fn.name, args, {}, ln, v, isSet);
          return;
        }
        const inner = member(obj, target.fn.name, args, {}, ln);
        if (inner?.kind === 'range') { rangeMember(inner, 'VALUE', [], {}, ln, v); return; }
        if (inner?.kind === 'border' || inner?.kind === 'font') { member(inner, '', [], {}, ln, v); return; }
        throw new MacroError('badAssignment', ln);
      }
      const obj = evalNode(target, f, ln);
      if (obj?.kind === 'range') { rangeMember(obj, 'VALUE', [], {}, ln, v); return; }
    }
    throw new MacroError('badAssignment', ln);
  }

  // ── start: module variables, constants and enums, then the procedure
  const initFrame = frameFor(null, null);
  for (const [name, members] of Object.entries(prog.enums)) {
    let next = 0;
    for (const m of members) { const v = m.init ? Math.round(toNum(val(m.init, initFrame, 0), 0)) : next; consts.set(m.name, v); consts.set(`${name}.${m.name}`, v); next = v + 1; }
  }
  for (const c of prog.consts) consts.set(c.name, coerce(c.type, val(c.init, initFrame, 0), 0));
  for (const d of prog.vars) { moduleVars.set(d.name, initialValue(d, null, 0, initFrame)); moduleTypes.set(d.name, d.dims ? 'VARIANT' : d.type); }
  for (const s of Object.values(prog.sheets)) for (const d of s.vars) { moduleVars.set(d.name, initialValue(d, null, 0, initFrame)); moduleTypes.set(d.name, d.dims ? 'VARIANT' : d.type); }

  return {
    call(name, args, sheet) {
      const before = currentWorkbook();
      setWorkbook(bookReader);
      // An event's Target: { range: { sheet, box } } from the window becomes a Range; { ref: holder } is a ByRef
      // argument (Cancel) whose value comes back in holder.value; { worksheet: name } is that Worksheet (Sh).
      const given = args.map((a) => (a && typeof a === 'object' && a.range?.box ? rangeOf(a.range.sheet ?? activeName(), a.range.box) : a && typeof a === 'object' && a.worksheet ? sheetObj(pageOf(a.worksheet).name) : a && typeof a === 'object' && a.ref ? a.ref.value : a));
      const refs = args.map((a) => (a && typeof a === 'object' && a.ref ? (v) => { a.ref.value = v; } : null));
      try { return call(name, given, sheet, 0, refs); }
      catch (e) { if (e instanceof EndRun) return undefined; throw e; }
      finally {
        setWorkbook(before);
        for (const p of pages) fresh(p);
        for (const obj of instances) if (obj.cls.procs.CLASS_TERMINATE) { try { invoke(obj.cls.procs.CLASS_TERMINATE, [], [], null, obj, 0); } catch { /* ignored at the end of a run */ } }
      }
    },
  };
}

// ───────────────────────── recording

/** A cell or range address for recorded code. */
const addr = (b) => (b.r0 === b.r1 && b.c0 === b.c1 ? `${columnLetter(b.c0)}${b.r0 + 1}` : `${columnLetter(b.c0)}${b.r0 + 1}:${columnLetter(b.c1)}${b.r1 + 1}`);
const quote = (s) => `"${String(s).replace(/"/g, '""')}"`;
/** One recorded step as a line of code: { kind: 'select' | 'value' | 'formula' | 'command' | 'sheet', … }. */
export function recordLine(step) {
  switch (step.kind) {
    case 'select': return `    Range(${quote(addr(step.box))}).Select`;
    case 'value': return `    Range(${quote(addr(step.box))}).Value = ${typeof step.value === 'number' ? step.value : typeof step.value === 'boolean' ? (step.value ? 'True' : 'False') : quote(step.value ?? '')}`;
    case 'formula': return `    Range(${quote(addr(step.box))}).Formula = ${quote(step.formula)}`;
    case 'command': return `    RunCommand ${quote(step.id)}`;
    case 'sheet': return `    Sheets(${quote(step.name)}).Activate`;
    default: return '';
  }
}
/** A recorded macro as a Sub. */
export function recordedSub(name, steps, description = '') {
  const clean = String(name).replace(/[^\wÀ-￿]/g, '_').replace(/^(\d)/, '_$1') || 'Macro1';
  const body = [];
  let last = null;
  for (const st of steps) { const line = recordLine(st); if (line && line !== last) body.push(line); last = line; }
  return [`Sub ${clean}()`, ...(description ? [`    ' ${description}`] : []), ...body, 'End Sub', ''].join('\n');
}
/** Puts a Sub into a module (replacing one with the same name). */
export function upsertSub(module, code) {
  const name = /^\s*(?:Public\s+|Private\s+)?Sub\s+([\wÀ-￿]+)/im.exec(code)?.[1];
  if (!name) return `${module ?? ''}\n${code}`.trim();
  const re = new RegExp(`(^|\\n)\\s*(?:Public\\s+|Private\\s+)?Sub\\s+${name}\\b[\\s\\S]*?\\nEnd Sub[^\\n]*`, 'i');
  const text = String(module ?? '');
  return re.test(text) ? text.replace(re, `$1${code.trim()}`) : `${text.trim()}\n\n${code.trim()}\n`.trim();
}
/** Removes a Sub from a module. */
export function removeSub(module, name) {
  const re = new RegExp(`(^|\\n)\\s*(?:Public\\s+|Private\\s+)?Sub\\s+${String(name).replace(/[^\wÀ-￿]/g, '')}\\b[\\s\\S]*?\\nEnd Sub[^\\n]*\\n?`, 'i');
  return String(module ?? '').replace(re, '$1').trim();
}
/**
 * The module's Functions as cell functions for the formula engine: NAME → (args) → value. `envOf()` gives the
 * workbook as it is when a cell calls (read-only: a cell function changes nothing).
 */
export function userFunctions(module, envOf) {
  let prog;
  try { prog = parseProgram(module); } catch { return {}; }
  const out = {};
  for (const p of Object.values(prog.procs)) {
    if (p.kind !== 'function' || p.isPrivate) continue;
    out[p.name.toUpperCase()] = (args) => {
      const env = { ...(envOf?.() ?? { pages: [{ name: 'Sheet1', cells: [], sheet: null }], active: 0 }), readOnly: true };
      const v = runMacro(prog, p.name, env, { args: args.map((a) => (a === 'TRUE' ? true : a === 'FALSE' ? false : a)), maxSteps: 200000 });
      if (v instanceof VDate) return v.v;
      if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
      if (v instanceof VArray) return v.data[0] ?? '';
      if (v?.kind === 'range') return null;
      return v;
    };
  }
  return out;
}
export { evaluate };
