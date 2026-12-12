// Macros of the data editor: a small Basic (the macro language spreadsheets use) run against the sheet, and the
// recorder that writes it. Macros reach only the workbook's cells, formats and commands — no files, no programs.
//
//   Sub Name() … End Sub, Function Name(a, b) … Name = … End Function (usable in cells as =NAME(…))
//   Dim / Const, = assignment, If … Then / ElseIf / Else / End If (and one-line If), For … To … Step / Next,
//   For Each c In Range("A1:A9") / Next, Do While|Until … Loop, Do … Loop While|Until, While … Wend,
//   Select Case … Case … Case Else … End Select, With … End With, Exit Sub|Function|For|Do, Call, ' comments, _ joins lines
//   Range("A1"), Range("A1:B3"), Cells(r, c), ActiveCell, Selection, Worksheets("Name").Range(…), .Offset(r, c), .Resize(h, w),
//   .Value, .Formula, .Text, .Row, .Column, .Count, .Address, .Font.Bold|Italic|Underline|Color|Size, .Interior.Color,
//   .NumberFormat, .HorizontalAlignment, .Select, .ClearContents, .ClearFormats, .Clear, .Copy Destination,
//   MsgBox, InputBox, RunCommand "id", WorksheetFunction.Name(…), Len Left Right Mid UCase LCase Trim InStr Replace
//   CStr CInt CLng CDbl CBool Int Fix Abs Sqr Round Rnd IIf Now Date Year Month Day IsNumeric IsEmpty RGB Chr Asc Format
import { addressOf, evaluate, parseRange } from './formula.js';

export class MacroError extends Error {
  constructor(message, line = 0) { super(message); this.line = line; }
}
const KEYWORDS = new Set(['SUB', 'END', 'FUNCTION', 'DIM', 'AS', 'CONST', 'IF', 'THEN', 'ELSE', 'ELSEIF', 'FOR', 'TO', 'STEP', 'NEXT', 'EACH', 'IN', 'DO', 'LOOP', 'WHILE', 'UNTIL', 'WEND', 'EXIT', 'CALL',
  'SELECT', 'CASE', 'WITH', 'AND', 'OR', 'NOT', 'XOR', 'MOD', 'IS', 'SET', 'NEW', 'PRIVATE', 'PUBLIC', 'OPTION', 'EXPLICIT', 'BYVAL', 'BYREF', 'OPTIONAL']);

// ───────────────────────── tokens

function tokenize(line, ln) {
  const out = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (ch === "'") break;
    if (/[A-Za-z_À-￿]/.test(ch)) {
      const m = /^[A-Za-z_À-￿][\wÀ-￿]*[$%&!#]?/.exec(line.slice(i));
      const w = m[0].replace(/[$%&!#]$/, '');
      if (w.toUpperCase() === 'REM') break;
      out.push(KEYWORDS.has(w.toUpperCase()) ? { t: 'kw', v: w.toUpperCase() } : { t: 'id', v: w });
      i += m[0].length; continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(line[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(line.slice(i));
      out.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue;
    }
    if (ch === '"') {
      let j = i + 1; let s = '';
      for (; j < line.length; j++) { if (line[j] === '"') { if (line[j + 1] === '"') { s += '"'; j++; continue; } break; } s += line[j]; }
      if (j >= line.length) throw new MacroError('unterminatedString', ln);
      out.push({ t: 'str', v: s }); i = j + 1; continue;
    }
    if (ch === '#') { const j = line.indexOf('#', i + 1); if (j > i) { out.push({ t: 'date', v: line.slice(i + 1, j) }); i = j + 1; continue; } }
    const two = line.slice(i, i + 2);
    if (['<=', '>=', '<>', ':='].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/\\^&=<>(),.:'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    throw new MacroError(`unexpected:${ch}`, ln);
  }
  return out;
}

/** The program as statements: lines joined at " _", split at ":" (outside strings), tokenized. */
function lines(source) {
  const raw = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let carry = ''; let carryLine = 0;
  raw.forEach((text, idx) => {
    const ln = idx + 1;
    if (!carry) carryLine = ln;
    const joined = carry + text;
    if (/\s_\s*$/.test(joined)) { carry = joined.replace(/\s_\s*$/, ' '); return; }
    carry = '';
    const toks = tokenize(joined, carryLine);
    // Split at ":" statement separators (not inside strings — those are already tokens).
    let cur = [];
    for (const tk of toks) { if (tk.t === 'op' && tk.v === ':') { if (cur.length) out.push({ toks: cur, ln: carryLine }); cur = []; } else cur.push(tk); }
    if (cur.length) out.push({ toks: cur, ln: carryLine });
  });
  return out;
}

// ───────────────────────── expressions

function parseExpr(toks, pos, ln) {
  let i = pos;
  const peek = () => toks[i];
  const isOp = (v) => toks[i]?.t === 'op' && toks[i].v === v;
  const isKw = (v) => toks[i]?.t === 'kw' && toks[i].v === v;
  const binary = (next, ops) => () => {
    let left = next();
    for (;;) {
      const tk = peek();
      const op = tk && ((tk.t === 'op' && ops.includes(tk.v)) || (tk.t === 'kw' && ops.includes(tk.v))) ? tk.v : null;
      if (!op) return left;
      i++;
      left = { k: 'bin', op, a: left, b: next() };
    }
  };
  const postfix = (node) => {
    for (;;) {
      if (isOp('.')) { i++; const name = toks[i]; if (!name || (name.t !== 'id' && name.t !== 'kw')) throw new MacroError('expectedMember', ln); i++; node = { k: 'member', obj: node, name: name.v }; continue; }
      if (isOp('(')) { i++; const args = []; if (!isOp(')')) { for (;;) { if (isOp(',')) { args.push({ k: 'missing' }); i++; continue; } args.push(expr()); if (isOp(',')) { i++; continue; } break; } } if (!isOp(')')) throw new MacroError('expectedParen', ln); i++; node = { k: 'call', fn: node, args }; continue; }
      return node;
    }
  };
  const primary = () => {
    const tk = peek();
    if (!tk) throw new MacroError('expectedValue', ln);
    if (tk.t === 'num') { i++; return postfix({ k: 'lit', v: tk.v }); }
    if (tk.t === 'str') { i++; return postfix({ k: 'lit', v: tk.v }); }
    if (tk.t === 'date') { i++; return { k: 'lit', v: tk.v }; }
    if (tk.t === 'op' && tk.v === '(') { i++; const e = expr(); if (!isOp(')')) throw new MacroError('expectedParen', ln); i++; return postfix(e); }
    if (tk.t === 'op' && tk.v === '.') { i++; const name = toks[i++]; return postfix({ k: 'member', obj: { k: 'with' }, name: name.v }); }
    if (tk.t === 'op' && (tk.v === '-' || tk.v === '+')) { i++; const e = power(); return tk.v === '-' ? { k: 'neg', x: e } : e; }
    if (tk.t === 'kw' && tk.v === 'NOT') { i++; return { k: 'not', x: compare() }; }
    if (tk.t === 'kw' && tk.v === 'NEW') { i++; return primary(); }
    if (tk.t === 'id') { i++; return postfix({ k: 'name', v: tk.v }); }
    throw new MacroError(`unexpected:${tk.v}`, ln);
  };
  const power = () => { let b = primary(); while (isOp('^')) { i++; b = { k: 'bin', op: '^', a: b, b: primary() }; } return b; };
  const unary = () => (isOp('-') ? (i++, { k: 'neg', x: unary() }) : power());
  const mul = () => { let left = unary(); for (;;) { if (isOp('*') || isOp('/') || isOp('\\')) { const op = toks[i++].v; left = { k: 'bin', op, a: left, b: unary() }; } else if (isKw('MOD')) { i++; left = { k: 'bin', op: 'MOD', a: left, b: unary() }; } else return left; } };
  const add = binary(mul, ['+', '-']);
  const concat = binary(add, ['&']);
  const compare = binary(concat, ['=', '<>', '<', '>', '<=', '>=', 'IS']);
  const not = () => (isKw('NOT') ? (i++, { k: 'not', x: not() }) : compare());
  const and = binary(not, ['AND']);
  const or = binary(and, ['OR', 'XOR']);
  function expr() { return or(); }
  const e = expr();
  return { e, pos: i };
}

// ───────────────────────── program structure

/** Parses a module into its procedures: { NAME: { name, kind: 'sub' | 'function', params, body: statements } }. */
export function parseModule(source) {
  const all = lines(source);
  const procs = {};
  let i = 0;
  const kw = (st, k, at = 0) => st.toks[at]?.t === 'kw' && st.toks[at].v === k;
  while (i < all.length) {
    let st = all[i];
    let at = 0;
    if (kw(st, 'PRIVATE') || kw(st, 'PUBLIC')) at = 1;
    if (kw(st, 'OPTION', 0)) { i++; continue; }
    if (kw(st, 'SUB', at) || kw(st, 'FUNCTION', at)) {
      const kind = st.toks[at].v === 'SUB' ? 'sub' : 'function';
      const name = st.toks[at + 1]?.v;
      if (!name) throw new MacroError('expectedName', st.ln);
      const params = [];
      let j = at + 2;
      if (st.toks[j]?.v === '(') {
        j++;
        while (j < st.toks.length && st.toks[j].v !== ')') {
          const tk = st.toks[j];
          if (tk.t === 'id') { params.push(tk.v.toUpperCase()); j++; if (st.toks[j]?.t === 'kw' && st.toks[j].v === 'AS') j += 2; continue; }
          j++;
        }
      }
      const body = [];
      i++;
      while (i < all.length && !(kw(all[i], 'END') && all[i].toks[1]?.t === 'kw' && all[i].toks[1].v === (kind === 'sub' ? 'SUB' : 'FUNCTION'))) body.push(all[i++]);
      if (i >= all.length) throw new MacroError(kind === 'sub' ? 'missingEndSub' : 'missingEndFunction', st.ln);
      i++;
      procs[name.toUpperCase()] = { name, kind, params, body: block(body), line: st.ln };
      continue;
    }
    if (kw(st, 'DIM') || kw(st, 'CONST')) { i++; continue; }
    throw new MacroError('outsideSub', st.ln);
  }
  return procs;
}
/** The Sub names of a module (the Macros window lists them), in order. */
export function macroNames(source) {
  try { return Object.values(parseModule(source)).filter((p) => p.kind === 'sub' && !p.params.length).map((p) => p.name); } catch { return []; }
}

/** Builds structured statements from lines (If / For / Do / While / Select / With blocks). */
function block(list) {
  let i = 0;
  const kwAt = (st, k, at = 0) => st?.toks[at]?.t === 'kw' && st.toks[at].v === k;
  function until(stop) {
    const out = [];
    while (i < list.length) {
      const st = list[i];
      if (stop(st)) return out;
      i++;
      out.push(one(st));
    }
    return out;
  }
  function one(st) {
    const T = st.toks; const ln = st.ln;
    if (kwAt(st, 'IF')) {
      const thenAt = T.findIndex((tk) => tk.t === 'kw' && tk.v === 'THEN');
      if (thenAt < 0) throw new MacroError('expectedThen', ln);
      const cond = parseExpr(T, 1, ln).e;
      if (thenAt < T.length - 1) {
        // One-line If: If x Then a Else b
        const rest = T.slice(thenAt + 1);
        const elseAt = rest.findIndex((tk) => tk.t === 'kw' && tk.v === 'ELSE');
        const a = elseAt >= 0 ? rest.slice(0, elseAt) : rest; const b = elseAt >= 0 ? rest.slice(elseAt + 1) : null;
        return { k: 'if', arms: [{ cond, body: [one({ toks: a, ln })] }], other: b ? [one({ toks: b, ln })] : null, ln };
      }
      const arms = [{ cond, body: until((s) => kwAt(s, 'ELSEIF') || kwAt(s, 'ELSE') || (kwAt(s, 'END') && kwAt(s, 'IF', 1))) }];
      let other = null;
      while (i < list.length) {
        const s = list[i];
        if (kwAt(s, 'ELSEIF')) { i++; arms.push({ cond: parseExpr(s.toks, 1, s.ln).e, body: until((x) => kwAt(x, 'ELSEIF') || kwAt(x, 'ELSE') || (kwAt(x, 'END') && kwAt(x, 'IF', 1))) }); continue; }
        if (kwAt(s, 'ELSE')) { i++; other = until((x) => kwAt(x, 'END') && kwAt(x, 'IF', 1)); continue; }
        if (kwAt(s, 'END') && kwAt(s, 'IF', 1)) { i++; break; }
      }
      return { k: 'if', arms, other, ln };
    }
    if (kwAt(st, 'FOR')) {
      const endFor = (s) => kwAt(s, 'NEXT');
      if (kwAt(st, 'EACH', 1)) {
        const name = T[2].v.toUpperCase();
        const inAt = T.findIndex((tk) => tk.t === 'kw' && tk.v === 'IN');
        const src = parseExpr(T, inAt + 1, ln).e;
        const body = until(endFor); i++;
        return { k: 'foreach', name, src, body, ln };
      }
      const name = T[1].v.toUpperCase();
      const toAt = T.findIndex((tk) => tk.t === 'kw' && tk.v === 'TO');
      const stepAt = T.findIndex((tk) => tk.t === 'kw' && tk.v === 'STEP');
      const from = parseExpr(T.slice(0, toAt), 3, ln).e;
      const to = parseExpr(T.slice(0, stepAt < 0 ? T.length : stepAt), toAt + 1, ln).e;
      const step = stepAt >= 0 ? parseExpr(T, stepAt + 1, ln).e : { k: 'lit', v: 1 };
      const body = until(endFor); i++;
      return { k: 'for', name, from, to, step, body, ln };
    }
    if (kwAt(st, 'DO')) {
      const pre = kwAt(st, 'WHILE', 1) ? 'while' : kwAt(st, 'UNTIL', 1) ? 'until' : null;
      const cond = pre ? parseExpr(T, 2, ln).e : null;
      const body = until((s) => kwAt(s, 'LOOP'));
      const end = list[i++];
      const post = kwAt(end, 'WHILE', 1) ? 'while' : kwAt(end, 'UNTIL', 1) ? 'until' : null;
      return { k: 'do', pre, cond, post, postCond: post ? parseExpr(end.toks, 2, end.ln).e : null, body, ln };
    }
    if (kwAt(st, 'WHILE')) { const cond = parseExpr(T, 1, ln).e; const body = until((s) => kwAt(s, 'WEND')); i++; return { k: 'do', pre: 'while', cond, body, ln }; }
    if (kwAt(st, 'SELECT')) {
      const subject = parseExpr(T, 2, ln).e;
      const cases = []; let other = null;
      until((s) => kwAt(s, 'CASE') || (kwAt(s, 'END') && kwAt(s, 'SELECT', 1)));
      while (i < list.length) {
        const s = list[i];
        if (kwAt(s, 'END') && kwAt(s, 'SELECT', 1)) { i++; break; }
        i++;
        if (kwAt(s, 'CASE') && kwAt(s, 'ELSE', 1)) { other = until((x) => kwAt(x, 'CASE') || (kwAt(x, 'END') && kwAt(x, 'SELECT', 1))); continue; }
        // Case 1, 2 To 5, Is > 9
        const tests = []; let j = 1;
        while (j < s.toks.length) {
          if (s.toks[j].t === 'kw' && s.toks[j].v === 'IS') { const op = s.toks[j + 1].v; const r = parseExpr(s.toks, j + 2, s.ln); tests.push({ op, e: r.e }); j = r.pos; }
          else { const r = parseExpr(s.toks, j, s.ln); j = r.pos; if (s.toks[j]?.t === 'kw' && s.toks[j].v === 'TO') { const r2 = parseExpr(s.toks, j + 1, s.ln); tests.push({ from: r.e, to: r2.e }); j = r2.pos; } else tests.push({ op: '=', e: r.e }); }
          if (s.toks[j]?.v === ',') j++;
        }
        cases.push({ tests, body: until((x) => kwAt(x, 'CASE') || (kwAt(x, 'END') && kwAt(x, 'SELECT', 1))) });
      }
      return { k: 'select', subject, cases, other, ln };
    }
    if (kwAt(st, 'WITH')) { const obj = parseExpr(T, 1, ln).e; const body = until((s) => kwAt(s, 'END') && kwAt(s, 'WITH', 1)); i++; return { k: 'with', obj, body, ln }; }
    if (kwAt(st, 'EXIT')) return { k: 'exit', what: T[1]?.v, ln };
    if (kwAt(st, 'DIM') || kwAt(st, 'CONST')) {
      const out = [];
      for (let j = 1; j < T.length; j++) {
        if (T[j].t === 'id' && (j === 1 || T[j - 1].v === ',')) {
          const name = T[j].v.toUpperCase();
          const eq = T[j + 1]?.v === '=' ? parseExpr(T, j + 2, ln) : null;
          out.push({ name, init: eq ? eq.e : null });
          if (eq) j = eq.pos - 1;
        }
      }
      return { k: 'dim', vars: out, ln };
    }
    if (kwAt(st, 'CALL')) { const e = parseExpr(T, 1, ln).e; return { k: 'expr', e, ln }; }
    if (kwAt(st, 'SET')) return assignment(T.slice(1), ln);
    if (kwAt(st, 'END')) return { k: 'exit', what: 'SUB', ln };
    return assignment(T, ln);
  }
  function assignment(T, ln) {
    // target = value, or a call without parentheses: Name arg1, arg2 / obj.Method arg, Named:=value
    const eq = topLevelIndex(T, '=');
    if (eq > 0) { const target = parseExpr(T.slice(0, eq), 0, ln).e; return { k: 'set', target, value: parseExpr(T, eq + 1, ln).e, ln }; }
    const head = parseExpr(T, 0, ln);
    if (head.pos >= T.length) return { k: 'expr', e: head.e, ln };
    const args = [];
    let j = head.pos;
    while (j < T.length) {
      if (T[j].t === 'id' && T[j + 1]?.v === ':=') { const r = parseExpr(T, j + 2, ln); args.push({ k: 'named', name: T[j].v.toUpperCase(), e: r.e }); j = r.pos; }
      else { const r = parseExpr(T, j, ln); args.push(r.e); j = r.pos; }
      if (T[j]?.v === ',') j++;
    }
    return { k: 'expr', e: { k: 'call', fn: head.e, args, bare: true }, ln };
  }
  return until(() => false);
}
function topLevelIndex(T, v) { let depth = 0; for (let i = 0; i < T.length; i++) { const tk = T[i]; if (tk.t === 'op' && tk.v === '(') depth++; else if (tk.t === 'op' && tk.v === ')') depth--; else if (depth === 0 && tk.t === 'op' && tk.v === v) return i; } return -1; }

// ───────────────────────── running

class Exit { constructor(what) { this.what = what; } }
const box1 = (r, c) => ({ r0: r, c0: c, r1: r, c1: c });
const truthy = (v) => (typeof v === 'string' ? v !== '' && v.toUpperCase() !== 'FALSE' && v !== '0' : Boolean(v));
const toNum = (v) => { if (typeof v === 'number') return v; if (typeof v === 'boolean') return v ? -1 : 0; if (v == null || v === '') return 0; const n = Number(v); if (Number.isFinite(n)) return n; throw new MacroError('typeMismatch'); };
const toStr = (v) => (v == null ? '' : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));

/**
 * Runs a Sub (or evaluates a Function) of a module. `host` reaches the workbook:
 *   get(sheet, r, c), set(sheet, r, c, v), formula(sheet, r, c) / setFormula(sheet, r, c, f | null), format(sheet, r, c, patch),
 *   select(sheet, box, active), selection() → { sheet, box, active }, sheetOf(name) → name | null, activeSheet(),
 *   message(text) / input(prompt, def) → text, command(id), clear(sheet, box, what), evaluate(formula) → value (WorksheetFunction)
 * Steps are limited (`maxSteps`) so a loop that never ends stops with an error.
 */
export function runMacro(source, name, host, { args = [], maxSteps = 200000 } = {}) {
  const procs = typeof source === 'string' ? parseModule(source) : source;
  const proc = procs[String(name).toUpperCase()];
  if (!proc) throw new MacroError(`noMacro:${name}`);
  let steps = 0;
  const tick = (ln) => { if (++steps > maxSteps) throw new MacroError('tooLong', ln); };

  const rangeObj = (sheet, box, active = null) => ({ kind: 'range', sheet, box, active: active ?? { r: box.r0, c: box.c0 } });
  const parseAddr = (text, ln) => { const b = parseRange(String(text).replace(/\$/g, '').trim()); if (!b || !Number.isFinite(b.r1) || !Number.isFinite(b.c1)) throw new MacroError(`badRange:${text}`, ln); return { r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 }; };
  const sheetObj = (n) => ({ kind: 'sheet', name: n });
  const valueOf = (rg) => host.get(rg.sheet, rg.box.r0, rg.box.c0);
  const each = (rg, fn) => { for (let r = rg.box.r0; r <= rg.box.r1; r++) for (let c = rg.box.c0; c <= rg.box.c1; c++) fn(r, c); };

  /** A member of an object (property read, or a method with its arguments). */
  function member(obj, name, args, ln, write = undefined) {
    const N = name.toUpperCase();
    if (obj?.kind === 'app') {
      if (N === 'WORKSHEETFUNCTION') return { kind: 'wsf' };
      if (N === 'ACTIVESHEET') return sheetObj(host.activeSheet());
      if (N === 'ACTIVECELL' || N === 'SELECTION' || N === 'RANGE' || N === 'CELLS' || N === 'WORKSHEETS' || N === 'SHEETS') return global(N, args, ln);
      if (N === 'RUN') { if (!args.length) throw new MacroError('expectedValue', ln); return callProc(toStr(args[0]), args.slice(1), ln); }
      if (N === 'SCREENUPDATING' || N === 'DISPLAYALERTS' || N === 'CALCULATION' || N === 'ENABLEEVENTS') return write !== undefined ? undefined : true;
      if (N === 'CALCULATE') { host.command?.('calculateNow'); return undefined; }
      throw new MacroError(`noMember:${name}`, ln);
    }
    if (obj?.kind === 'wsf') {
      const parts = args.map((a) => (a?.kind === 'range' ? (a.sheet && a.sheet !== host.activeSheet() ? `'${a.sheet}'!` : '') + (a.box.r0 === a.box.r1 && a.box.c0 === a.box.c1 ? addressOf(a.box.r0, a.box.c0) : `${addressOf(a.box.r0, a.box.c0)}:${addressOf(a.box.r1, a.box.c1)}`) : typeof a === 'string' ? `"${a.replace(/"/g, '""')}"` : typeof a === 'boolean' ? (a ? 'TRUE' : 'FALSE') : String(toNum(a))));
      const v = host.evaluate(`=${N}(${parts.join(',')})`);
      if (v && v.error) throw new MacroError(`formula:${v.error}`, ln);
      return v;
    }
    if (obj?.kind === 'sheet') {
      if (N === 'RANGE' || N === 'CELLS') return cellsOf(obj.name, N, args, ln);
      if (N === 'NAME') return obj.name;
      if (N === 'ACTIVATE' || N === 'SELECT') { host.activate?.(obj.name); return undefined; }
      if (N === 'USEDRANGE') return rangeObj(obj.name, host.used(obj.name));
      throw new MacroError(`noMember:${name}`, ln);
    }
    if (obj?.kind === 'font' || obj?.kind === 'interior') {
      const key = obj.kind === 'interior' ? { COLOR: 'fill', PATTERN: null, COLORINDEX: null }[N] : { BOLD: 'b', ITALIC: 'i', UNDERLINE: 'u', STRIKETHROUGH: 's', COLOR: 'color', SIZE: 'fs', NAME: 'ff' }[N];
      if (key === undefined) throw new MacroError(`noMember:${name}`, ln);
      if (write !== undefined) {
        if (key == null) return undefined;
        const v = key === 'color' || key === 'fill' ? colorText(write) : key === 'fs' ? toNum(write) : key === 'ff' ? toStr(write) : truthy(write);
        each(obj.range, (r, c) => host.format(obj.range.sheet, r, c, { [key]: v }));
        return undefined;
      }
      const f = host.formatOf?.(obj.range.sheet, obj.range.box.r0, obj.range.box.c0) ?? {};
      return key === 'color' || key === 'fill' ? colorNumber(f[key]) : key ? f[key] ?? (key === 'fs' ? 11 : key === 'ff' ? '' : false) : 0;
    }
    if (obj?.kind !== 'range') throw new MacroError(`noMember:${name}`, ln);
    const rg = obj;
    switch (N) {
      case 'VALUE': case 'VALUE2': case 'TEXT':
        if (write !== undefined) { const vals = Array.isArray(write) ? write : null; let k = 0; each(rg, (r, c) => { host.setFormula(rg.sheet, r, c, null); host.set(rg.sheet, r, c, vals ? vals[k++] ?? null : write); }); return undefined; }
        return N === 'TEXT' ? host.text?.(rg.sheet, rg.box.r0, rg.box.c0) ?? toStr(valueOf(rg)) : valueOf(rg);
      case 'FORMULA': case 'FORMULAR1C1': case 'FORMULALOCAL':
        if (write !== undefined) { const f = toStr(write); each(rg, (r, c) => { if (f.startsWith('=')) host.setFormula(rg.sheet, r, c, rg.box.r0 === r && rg.box.c0 === c ? f : host.shiftFormula(f, r - rg.box.r0, c - rg.box.c0)); else { host.setFormula(rg.sheet, r, c, null); host.set(rg.sheet, r, c, write); } }); return undefined; }
        return host.formula(rg.sheet, rg.box.r0, rg.box.c0) ?? toStr(valueOf(rg));
      case 'NUMBERFORMAT': if (write !== undefined) { each(rg, (r, c) => host.format(rg.sheet, r, c, { fmt: 'custom', code: toStr(write) })); return undefined; } return host.formatOf?.(rg.sheet, rg.box.r0, rg.box.c0)?.code ?? 'General';
      case 'HORIZONTALALIGNMENT': if (write !== undefined) { const map = { '-4108': 'center', '-4131': 'left', '-4152': 'right', CENTER: 'center', LEFT: 'left', RIGHT: 'right' }; each(rg, (r, c) => host.format(rg.sheet, r, c, { align: map[toStr(write).toUpperCase()] ?? map[toStr(write)] ?? null })); return undefined; } return host.formatOf?.(rg.sheet, rg.box.r0, rg.box.c0)?.align ?? 'general';
      case 'WRAPTEXT': if (write !== undefined) { each(rg, (r, c) => host.format(rg.sheet, r, c, { wrap: truthy(write) })); return undefined; } return Boolean(host.formatOf?.(rg.sheet, rg.box.r0, rg.box.c0)?.wrap);
      case 'FONT': return { kind: 'font', range: rg };
      case 'INTERIOR': return { kind: 'interior', range: rg };
      case 'ROW': return rg.box.r0 + 1;
      case 'COLUMN': return rg.box.c0 + 1;
      case 'COUNT': return (rg.box.r1 - rg.box.r0 + 1) * (rg.box.c1 - rg.box.c0 + 1);
      case 'ROWS': return rangeObj(rg.sheet, rg.box);
      case 'COLUMNS': return rangeObj(rg.sheet, rg.box);
      case 'ADDRESS': return rg.box.r0 === rg.box.r1 && rg.box.c0 === rg.box.c1 ? `$${addressOf(rg.box.r0, rg.box.c0).replace(/(\d)/, '$$$1')}` : `${addressOf(rg.box.r0, rg.box.c0)}:${addressOf(rg.box.r1, rg.box.c1)}`;
      case 'OFFSET': { const dr = toNum(args[0] ?? 0); const dc = toNum(args[1] ?? 0); const b = { r0: rg.box.r0 + dr, c0: rg.box.c0 + dc, r1: rg.box.r1 + dr, c1: rg.box.c1 + dc }; if (b.r0 < 0 || b.c0 < 0) throw new MacroError('badRange', ln); return rangeObj(rg.sheet, b); }
      case 'RESIZE': { const h = args[0] == null || args[0]?.k === 'missing' ? rg.box.r1 - rg.box.r0 + 1 : toNum(args[0]); const w = args[1] == null ? rg.box.c1 - rg.box.c0 + 1 : toNum(args[1]); return rangeObj(rg.sheet, { r0: rg.box.r0, c0: rg.box.c0, r1: rg.box.r0 + h - 1, c1: rg.box.c0 + w - 1 }); }
      case 'CELLS': { const r = toNum(args[0]) - 1; const c = args[1] != null ? toNum(args[1]) - 1 : 0; return rangeObj(rg.sheet, box1(rg.box.r0 + r, rg.box.c0 + c)); }
      case 'ENTIREROW': return rangeObj(rg.sheet, { r0: rg.box.r0, r1: rg.box.r1, c0: 0, c1: Math.max(0, host.used(rg.sheet).c1) });
      case 'ENTIRECOLUMN': return rangeObj(rg.sheet, { r0: 0, r1: Math.max(0, host.used(rg.sheet).r1), c0: rg.box.c0, c1: rg.box.c1 });
      case 'END': {
        // .End(xlDown = -4121, xlUp = -4162, xlToRight = -4161, xlToLeft = -4159)
        const dir = toNum(args[0]);
        const step = { '-4121': [1, 0], '-4162': [-1, 0], '-4161': [0, 1], '-4159': [0, -1] }[String(dir)] ?? [1, 0];
        let r = rg.box.r0; let c = rg.box.c0; const u = host.used(rg.sheet);
        const filled = (y, x) => { const v = host.get(rg.sheet, y, x); return v != null && v !== ''; };
        for (let k = 0; k < 1048576; k++) { const nr = r + step[0]; const nc = c + step[1]; if (nr < 0 || nc < 0 || nr > u.r1 + 1 || nc > u.c1 + 1) break; if (filled(r, c) && !filled(nr, nc)) break; r = nr; c = nc; if (!filled(r, c) && step[0] + step[1] < 0) continue; }
        return rangeObj(rg.sheet, box1(r, c));
      }
      case 'SELECT': case 'ACTIVATE': host.select(rg.sheet, rg.box, rg.active); return undefined;
      case 'CLEARCONTENTS': host.clear(rg.sheet, rg.box, 'values'); return undefined;
      case 'CLEARFORMATS': host.clear(rg.sheet, rg.box, 'formats'); return undefined;
      case 'CLEAR': case 'DELETE': host.clear(rg.sheet, rg.box, 'all'); return undefined;
      case 'COPY': {
        const dest = args.find((a) => a?.kind === 'range') ?? args[0];
        if (!dest || dest.kind !== 'range') { host.command?.('copy'); return undefined; }
        for (let r = rg.box.r0; r <= rg.box.r1; r++) for (let c = rg.box.c0; c <= rg.box.c1; c++) {
          const tr = dest.box.r0 + r - rg.box.r0; const tc = dest.box.c0 + c - rg.box.c0;
          const f = host.formula(rg.sheet, r, c);
          if (f) host.setFormula(dest.sheet, tr, tc, host.shiftFormula(f, tr - r, tc - c)); else { host.setFormula(dest.sheet, tr, tc, null); host.set(dest.sheet, tr, tc, host.get(rg.sheet, r, c)); }
          const fm = host.formatOf?.(rg.sheet, r, c); if (fm) host.format(dest.sheet, tr, tc, fm);
        }
        return undefined;
      }
      case 'AUTOFIT': host.command?.('autofit'); return undefined;
      default: throw new MacroError(`noMember:${name}`, ln);
    }
  }
  function cellsOf(sheet, N, args, ln) {
    if (N === 'RANGE') {
      if (args.length === 2 && args[0]?.kind === 'range' && args[1]?.kind === 'range') { const a = args[0].box; const b = args[1].box; return rangeObj(sheet, { r0: Math.min(a.r0, b.r0), c0: Math.min(a.c0, b.c0), r1: Math.max(a.r1, b.r1), c1: Math.max(a.c1, b.c1) }); }
      return rangeObj(sheet, parseAddr(toStr(args[0]), ln));
    }
    if (!args.length) return rangeObj(sheet, { r0: 0, c0: 0, r1: 1048575, c1: 16383 });
    return rangeObj(sheet, box1(toNum(args[0]) - 1, toNum(args[1] ?? 1) - 1));
  }
  function global(N, args, ln) {
    const sel = host.selection();
    switch (N) {
      case 'RANGE': case 'CELLS': return cellsOf(host.activeSheet(), N, args, ln);
      case 'ACTIVECELL': return rangeObj(sel.sheet, box1(sel.active.r, sel.active.c));
      case 'SELECTION': return rangeObj(sel.sheet, sel.box, sel.active);
      case 'WORKSHEETS': case 'SHEETS': {
        if (!args.length) return { kind: 'sheets' };
        const n = typeof args[0] === 'number' ? host.sheetNames()[args[0] - 1] : host.sheetOf(toStr(args[0]));
        if (!n) throw new MacroError(`noSheet:${toStr(args[0])}`, ln);
        return sheetObj(n);
      }
      case 'ACTIVESHEET': return sheetObj(host.activeSheet());
      case 'APPLICATION': return { kind: 'app' };
      case 'WORKSHEETFUNCTION': return { kind: 'wsf' };
      default: return undefined;
    }
  }
  const BUILTIN = {
    MSGBOX: (a) => { host.message(toStr(a[0])); return 1; },
    INPUTBOX: (a) => host.input(toStr(a[0]), toStr(a[2] ?? '')) ?? '',
    RUNCOMMAND: (a) => { host.command(toStr(a[0])); return undefined; },
    LEN: (a) => toStr(a[0]).length, LEFT: (a) => toStr(a[0]).slice(0, toNum(a[1])), RIGHT: (a) => { const s = toStr(a[0]); const n = toNum(a[1]); return n ? s.slice(-n) : ''; },
    MID: (a) => { const s = toStr(a[0]); const st = toNum(a[1]) - 1; return a[2] == null ? s.slice(st) : s.slice(st, st + toNum(a[2])); },
    UCASE: (a) => toStr(a[0]).toUpperCase(), LCASE: (a) => toStr(a[0]).toLowerCase(), TRIM: (a) => toStr(a[0]).trim(), LTRIM: (a) => toStr(a[0]).trimStart(), RTRIM: (a) => toStr(a[0]).trimEnd(),
    INSTR: (a) => (a.length >= 3 ? toStr(a[1]).indexOf(toStr(a[2]), toNum(a[0]) - 1) + 1 : toStr(a[0]).indexOf(toStr(a[1])) + 1),
    REPLACE: (a) => toStr(a[0]).split(toStr(a[1])).join(toStr(a[2])), SPACE: (a) => ' '.repeat(toNum(a[0])), STRING: (a) => toStr(a[1]).charAt(0).repeat(toNum(a[0])), STRREVERSE: (a) => [...toStr(a[0])].reverse().join(''),
    CSTR: (a) => toStr(a[0]), CINT: (a) => Math.round(toNum(a[0])), CLNG: (a) => Math.round(toNum(a[0])), CDBL: (a) => toNum(a[0]), CSNG: (a) => toNum(a[0]), CBOOL: (a) => truthy(a[0]), VAL: (a) => parseFloat(toStr(a[0])) || 0,
    INT: (a) => Math.floor(toNum(a[0])), FIX: (a) => Math.trunc(toNum(a[0])), ABS: (a) => Math.abs(toNum(a[0])), SQR: (a) => Math.sqrt(toNum(a[0])), SGN: (a) => Math.sign(toNum(a[0])), EXP: (a) => Math.exp(toNum(a[0])), LOG: (a) => Math.log(toNum(a[0])),
    ROUND: (a) => { const f = 10 ** toNum(a[1] ?? 0); return Math.round(toNum(a[0]) * f) / f; }, RND: () => Math.random(), IIF: (a) => (truthy(a[0]) ? a[1] : a[2]),
    NOW: () => host.evaluate('=NOW()'), DATE: () => Math.floor(host.evaluate('=NOW()')), TIME: () => host.evaluate('=NOW()') % 1, YEAR: (a) => host.evaluate(`=YEAR(${toNum(a[0])})`), MONTH: (a) => host.evaluate(`=MONTH(${toNum(a[0])})`), DAY: (a) => host.evaluate(`=DAY(${toNum(a[0])})`),
    ISNUMERIC: (a) => a[0] !== '' && a[0] != null && Number.isFinite(Number(a[0])), ISEMPTY: (a) => a[0] == null || a[0] === '', ISDATE: (a) => !Number.isNaN(Date.parse(toStr(a[0]))),
    RGB: (a) => toNum(a[0]) + toNum(a[1]) * 256 + toNum(a[2]) * 65536, CHR: (a) => String.fromCharCode(toNum(a[0])), ASC: (a) => toStr(a[0]).charCodeAt(0) || 0,
    FORMAT: (a) => { const v = host.evaluate(`=TEXT(${typeof a[0] === 'number' ? a[0] : `"${toStr(a[0]).replace(/"/g, '""')}"`},"${toStr(a[1] ?? 'General').replace(/"/g, '""')}")`); return v?.error ? toStr(a[0]) : v; },
    UBOUND: (a) => (Array.isArray(a[0]) ? a[0].length - 1 : 0), LBOUND: () => 0, ARRAY: (a) => [...a], SPLIT: (a) => toStr(a[0]).split(a[1] == null ? ' ' : toStr(a[1])), JOIN: (a) => (Array.isArray(a[0]) ? a[0].map(toStr).join(a[1] == null ? ' ' : toStr(a[1])) : ''),
    DEBUGPRINT: (a) => { host.log?.(a.map(toStr).join(' ')); return undefined; },
  };
  const CONSTS = { VBCRLF: '\r\n', VBLF: '\n', VBCR: '\r', VBTAB: '\t', VBNULLSTRING: '', TRUE: true, FALSE: false, NOTHING: null, EMPTY: null, XLDOWN: -4121, XLUP: -4162, XLTORIGHT: -4161, XLTOLEFT: -4159,
    XLCENTER: -4108, XLLEFT: -4131, XLRIGHT: -4152, VBRED: 255, VBGREEN: 65280, VBBLUE: 16711680, VBBLACK: 0, VBWHITE: 16777215, VBYELLOW: 65535, VBOK: 1, VBYES: 6, VBNO: 7, VBYESNO: 4, VBOKONLY: 0, VBINFORMATION: 64, VBEXCLAMATION: 48, VBCRITICAL: 16, VBQUESTION: 32 };

  function callProc(nm, args, ln) {
    const p = procs[String(nm).toUpperCase()];
    if (!p) throw new MacroError(`noMacro:${nm}`, ln);
    return invoke(p, args);
  }
  function invoke(p, args) {
    const vars = new Map();
    p.params.forEach((n, i) => vars.set(n, args[i] ?? null));
    if (p.kind === 'function') vars.set(p.name.toUpperCase(), null);
    const frame = { vars, withs: [] };
    try { runBlock(p.body, frame); } catch (e) { if (!(e instanceof Exit) || !['SUB', 'FUNCTION'].includes(e.what)) throw e; }
    return p.kind === 'function' ? vars.get(p.name.toUpperCase()) : undefined;
  }
  function evalNode(n, f, ln) {
    switch (n.k) {
      case 'lit': return n.v;
      case 'missing': return null;
      case 'neg': return -toNum(evalNode(n.x, f, ln));
      case 'not': { const v = evalNode(n.x, f, ln); return typeof v === 'number' ? ~v : !truthy(v); }
      case 'with': return f.withs[f.withs.length - 1];
      case 'named': return evalNode(n.e, f, ln);
      case 'name': {
        const N = n.v.toUpperCase();
        if (f.vars.has(N)) return f.vars.get(N);
        if (N in CONSTS) return CONSTS[N];
        const g = global(N, [], ln);
        if (g !== undefined) return g;
        if (BUILTIN[N]) return BUILTIN[N]([]);
        if (procs[N]) return callProc(N, [], ln);
        f.vars.set(N, null);
        return null;
      }
      case 'member': { const obj = evalNode(n.obj, f, ln); return member(obj, n.name, [], ln); }
      case 'call': {
        const args = n.args.map((a) => (a.k === 'missing' ? null : evalNode(a, f, ln)));
        if (n.fn.k === 'member') return member(evalNode(n.fn.obj, f, ln), n.fn.name, args, ln);
        if (n.fn.k === 'name') {
          const N = n.fn.v.toUpperCase();
          if (f.vars.has(N) && Array.isArray(f.vars.get(N))) return f.vars.get(N)[toNum(args[0])];
          if (N === 'DEBUG') return undefined;
          const g = global(N, args, ln);
          if (g !== undefined) return g;
          if (BUILTIN[N]) return BUILTIN[N](args);
          if (procs[N]) return callProc(N, args, ln);
          throw new MacroError(`noFunction:${n.fn.v}`, ln);
        }
        const target = evalNode(n.fn, f, ln);
        if (target?.kind === 'range' && args.length) return member(target, 'CELLS', args, ln);
        return target;
      }
      case 'bin': {
        const a = evalNode(n.a, f, ln); const b = evalNode(n.b, f, ln);
        const av = a?.kind === 'range' ? valueOf(a) : a; const bv = b?.kind === 'range' ? valueOf(b) : b;
        switch (n.op) {
          case '+': return typeof av === 'string' && typeof bv === 'string' ? av + bv : toNum(av) + toNum(bv);
          case '-': return toNum(av) - toNum(bv);
          case '*': return toNum(av) * toNum(bv);
          case '/': { const d = toNum(bv); if (d === 0) throw new MacroError('divZero', ln); return toNum(av) / d; }
          case '\\': return Math.trunc(toNum(av) / toNum(bv));
          case 'MOD': return toNum(av) % toNum(bv);
          case '^': return toNum(av) ** toNum(bv);
          case '&': return toStr(av) + toStr(bv);
          case '=': return cmp(av, bv) === 0;
          case '<>': return cmp(av, bv) !== 0;
          case '<': return cmp(av, bv) < 0;
          case '>': return cmp(av, bv) > 0;
          case '<=': return cmp(av, bv) <= 0;
          case '>=': return cmp(av, bv) >= 0;
          case 'AND': return typeof av === 'number' && typeof bv === 'number' ? av & bv : truthy(av) && truthy(bv);
          case 'OR': return typeof av === 'number' && typeof bv === 'number' ? av | bv : truthy(av) || truthy(bv);
          case 'XOR': return truthy(av) !== truthy(bv);
          case 'IS': return a === b;
          default: throw new MacroError(`badOperator:${n.op}`, ln);
        }
      }
      default: throw new MacroError('badExpression', ln);
    }
  }
  const val = (n, f, ln) => { const v = evalNode(n, f, ln); return v?.kind === 'range' ? valueOf(v) : v; };
  function cmp(a, b) {
    if (typeof a === 'number' || typeof b === 'number') { const x = typeof a === 'number' ? a : Number(a); const y = typeof b === 'number' ? b : Number(b); if (Number.isFinite(x) && Number.isFinite(y)) return x - y; }
    return toStr(a) < toStr(b) ? -1 : toStr(a) > toStr(b) ? 1 : 0;
  }
  function assign(target, value, f, ln) {
    const v = value?.kind === 'range' ? valueOf(value) : value;
    if (target.k === 'name') {
      const N = target.v.toUpperCase();
      const g = ['RANGE', 'CELLS', 'ACTIVECELL', 'SELECTION'].includes(N) ? global(N, [], ln) : undefined;
      if (g?.kind === 'range') { member(g, 'VALUE', [], ln, v); return; }
      f.vars.set(N, value?.kind ? value : v);
      return;
    }
    if (target.k === 'member') { member(evalNode(target.obj, f, ln), target.name, [], ln, v); return; }
    if (target.k === 'call') {
      if (target.fn.k === 'name' && f.vars.has(target.fn.v.toUpperCase()) && Array.isArray(f.vars.get(target.fn.v.toUpperCase()))) { f.vars.get(target.fn.v.toUpperCase())[toNum(val(target.args[0], f, ln))] = v; return; }
      const obj = evalNode(target, f, ln);
      if (obj?.kind === 'range') { member(obj, 'VALUE', [], ln, v); return; }
    }
    throw new MacroError('badAssignment', ln);
  }
  function runBlock(list, f) {
    for (const st of list) {
      tick(st.ln);
      switch (st.k) {
        case 'set': assign(st.target, evalNode(st.value, f, st.ln), f, st.ln); break;
        case 'expr': {
          const e = st.e;
          if (e.k === 'call' && e.bare) {
            // Name arg, arg — a Sub, a method, or a function whose result is dropped.
            const args = e.args.filter((a) => a.k !== 'named').map((a) => evalNode(a, f, st.ln));
            const named = Object.fromEntries(e.args.filter((a) => a.k === 'named').map((a) => [a.name, evalNode(a.e, f, st.ln)]));
            if (named.DESTINATION) args.push(named.DESTINATION);
            if (e.fn.k === 'member') { member(evalNode(e.fn.obj, f, st.ln), e.fn.name, args, st.ln); break; }
            if (e.fn.k === 'name') { const N = e.fn.v.toUpperCase(); if (N === 'DEBUG') break; if (BUILTIN[N]) { BUILTIN[N](args); break; } callProc(N, args, st.ln); break; }
          }
          if (e.k === 'name' && procs[e.v.toUpperCase()]) { callProc(e.v, [], st.ln); break; }
          evalNode(e, f, st.ln);
          break;
        }
        case 'dim': for (const v of st.vars) f.vars.set(v.name, v.init ? val(v.init, f, st.ln) : null); break;
        case 'if': {
          const arm = st.arms.find((a) => truthy(val(a.cond, f, st.ln)));
          if (arm) runBlock(arm.body, f); else if (st.other) runBlock(st.other, f);
          break;
        }
        case 'for': {
          const from = toNum(val(st.from, f, st.ln)); const to = toNum(val(st.to, f, st.ln)); const step = toNum(val(st.step, f, st.ln));
          if (step === 0) throw new MacroError('zeroStep', st.ln);
          try { for (let x = from; step > 0 ? x <= to : x >= to; x = toNum(f.vars.get(st.name)) + step) { f.vars.set(st.name, x); tick(st.ln); runBlock(st.body, f); } } catch (e) { if (!(e instanceof Exit && e.what === 'FOR')) throw e; }
          break;
        }
        case 'foreach': {
          const src = evalNode(st.src, f, st.ln);
          const items = src?.kind === 'range' ? (() => { const out = []; each(src, (r, c) => out.push(rangeObj(src.sheet, box1(r, c)))); return out; })() : Array.isArray(src) ? src : [];
          try { for (const it of items) { f.vars.set(st.name, it); tick(st.ln); runBlock(st.body, f); } } catch (e) { if (!(e instanceof Exit && e.what === 'FOR')) throw e; }
          break;
        }
        case 'do': {
          try {
            for (;;) {
              tick(st.ln);
              if (st.pre === 'while' && !truthy(val(st.cond, f, st.ln))) break;
              if (st.pre === 'until' && truthy(val(st.cond, f, st.ln))) break;
              runBlock(st.body, f);
              if (st.post === 'while' && !truthy(val(st.postCond, f, st.ln))) break;
              if (st.post === 'until' && truthy(val(st.postCond, f, st.ln))) break;
            }
          } catch (e) { if (!(e instanceof Exit && e.what === 'DO')) throw e; }
          break;
        }
        case 'select': {
          const v = val(st.subject, f, st.ln);
          const hit = st.cases.find((cs) => cs.tests.some((t) => (t.from ? cmp(v, val(t.from, f, st.ln)) >= 0 && cmp(v, val(t.to, f, st.ln)) <= 0 : (() => { const w = val(t.e, f, st.ln); const d = cmp(v, w); return { '=': d === 0, '<>': d !== 0, '<': d < 0, '>': d > 0, '<=': d <= 0, '>=': d >= 0 }[t.op]; })())));
          if (hit) runBlock(hit.body, f); else if (st.other) runBlock(st.other, f);
          break;
        }
        case 'with': f.withs.push(evalNode(st.obj, f, st.ln)); try { runBlock(st.body, f); } finally { f.withs.pop(); } break;
        case 'exit': throw new Exit(st.what);
        default: throw new MacroError('badStatement', st.ln);
      }
    }
  }
  return invoke(proc, args);
}
const colorText = (v) => { if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return v; const n = Math.trunc(Number(v) || 0); const r = n & 255; const g = (n >> 8) & 255; const b = (n >> 16) & 255; return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`; };
const colorNumber = (hex) => { const m = /^#([0-9a-f]{6})$/i.exec(String(hex ?? '')); if (!m) return 16777215; const r = parseInt(m[1].slice(0, 2), 16); const g = parseInt(m[1].slice(2, 4), 16); const b = parseInt(m[1].slice(4, 6), 16); return r + g * 256 + b * 65536; };

// ───────────────────────── recording

/** A cell or range address for recorded code. */
const addr = (b) => (b.r0 === b.r1 && b.c0 === b.c1 ? addressOf(b.r0, b.c0) : `${addressOf(b.r0, b.c0)}:${addressOf(b.r1, b.c1)}`);
const quote = (s) => `"${String(s).replace(/"/g, '""')}"`;
/** One recorded step as a line of code: { kind: 'select' | 'value' | 'formula' | 'command', … }. */
export function recordLine(step) {
  switch (step.kind) {
    case 'select': return `    Range(${quote(addr(step.box))}).Select`;
    case 'value': return `    Range(${quote(addr(step.box))}).Value = ${typeof step.value === 'number' ? step.value : typeof step.value === 'boolean' ? (step.value ? 'True' : 'False') : quote(step.value ?? '')}`;
    case 'formula': return `    Range(${quote(addr(step.box))}).Formula = ${quote(step.formula)}`;
    case 'command': return `    RunCommand ${quote(step.id)}`;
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
/** The module's Functions as cell functions for the formula engine: NAME → (args) → value. */
export function userFunctions(module, host) {
  let procs;
  try { procs = parseModule(module); } catch { return {}; }
  const out = {};
  for (const p of Object.values(procs)) if (p.kind === 'function') out[p.name.toUpperCase()] = (args) => runMacro(procs, p.name, host, { args, maxSteps: 50000 });
  return out;
}
export { evaluate };
