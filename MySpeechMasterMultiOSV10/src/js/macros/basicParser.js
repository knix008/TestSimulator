// package macros: BASIC macro subset — tokenizer + recursive-descent parser (DOM-free; runs in the macro
// worker and in Node tests). The interpreter is basicInterp.js. Every node carries `line` (1-based
// source line) so errors and the debugger can name the line.
//
// Supported: Option Explicit/Compare/Base, Dim/Private/Public/Static/Global/ReDim [Preserve]/Const,
// Enum, Sub/Function (Optional, ByVal/ByRef, ParamArray, defaults), Set/Let/assignment, Call and
// call statements with or without parentheses, named arguments (:=), If/ElseIf/Else (block and
// single-line), For/To/Step/Next, For Each/In/Next, Do [While|Until]…Loop [While|Until], While…Wend,
// Select Case (lists, To ranges, Is comparisons), With blocks, Exit Sub/Function/For/Do,
// On Error Resume Next / GoTo label / GoTo 0, GoTo, labels, Resume [Next|label], Debug.Print,
// End, Stop, Erase, comments (' and Rem), line continuation ( _), ':' statement separator.
// Everything else (file I/O, Declare, Type, Property, …) is a compile error with its line number.

export class BasicSyntaxError extends Error {
  constructor(msg, line, module = '') {
    super(msg);
    this.name = 'BasicSyntaxError';
    this.line = line;
    this.module = module;
  }
}

// ───────────── tokenizer ─────────────

const ID_START = /[A-Za-z_À-￿]/;
const ID_CHAR = /[A-Za-z0-9_À-￿]/;

/** Source → tokens { t: 'id'|'num'|'str'|'date'|'op'|'nl'|'eof', v, line, sp } (sp: whitespace before). */
export function tokenize(src, module = '') {
  const s = String(src ?? '').replace(/\r\n?/g, '\n');
  const out = [];
  let i = 0, line = 1, sp = false, stmtStart = true;
  const push = (t, v) => { out.push({ t, v, line, sp }); sp = false; stmtStart = t === 'nl'; };
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === ' ') { if (sp !== 'cont') sp = true; i++; continue; }
    // line continuation: " _" at the end of a line (comments may not follow it)
    if (c === '_' && sp && /^_[ \t]*(\n|$)/.test(s.slice(i, i + 40))) {
      const nl = s.indexOf('\n', i);
      if (nl < 0) { i = s.length; break; }
      i = nl + 1; line++; sp = 'cont'; continue;
    }
    if (c === '\n') { if (out.length && out[out.length - 1].t !== 'nl') push('nl', '\n'); else stmtStart = true; i++; line++; sp = false; continue; }
    if (c === "'") { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '"') {
      let j = i + 1, v = '';
      for (;;) {
        if (j >= s.length || s[j] === '\n') throw new BasicSyntaxError('Expected: end of string (")', line, module);
        if (s[j] === '"') { if (s[j + 1] === '"') { v += '"'; j += 2; continue; } break; }
        v += s[j++];
      }
      i = j + 1;
      push('str', v);
      continue;
    }
    if (c === '#') {
      const m = /^#([^#\n]{1,40})#/.exec(s.slice(i));
      if (m && /\d/.test(m[1])) { push('date', m[1].trim()); i += m[0].length; continue; }
      push('op', '#'); i++; continue;
    }
    if (c === '&' && /[hHoO]/.test(s[i + 1] || '')) {
      const hex = /[hH]/.test(s[i + 1]);
      const m = (hex ? /^&[hH]([0-9A-Fa-f]+)[&%^]?/ : /^&[oO]([0-7]+)[&%^]?/).exec(s.slice(i));
      if (m) {
        let v = parseInt(m[1], hex ? 16 : 8);
        // &HFFFF is -1 (Integer), &HFFFFFFFF& is -1 (Long), as in BASIC
        if (!m[0].endsWith('&') && m[1].length <= 4 && v > 0x7fff && v <= 0xffff) v -= 0x10000;
        else if (v > 0x7fffffff && v <= 0xffffffff) v -= 0x100000000;
        push('num', v); i += m[0].length; continue;
      }
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1] || '') && !(out.length && (out[out.length - 1].t === 'id' || out[out.length - 1].v === ')') && !sp))) {
      const m = /^(\d*\.?\d+(?:[eE][+-]?\d+)?|\d+\.)([%&!#@^]?)/.exec(s.slice(i));
      push('num', Number(m[1])); i += m[0].length; continue;
    }
    if (ID_START.test(c) || (c === '[' && /\]/.test(s.slice(i, i + 80)))) {
      let name;
      if (c === '[') { const j = s.indexOf(']', i); name = s.slice(i + 1, j); i = j + 1; }
      else {
        let j = i + 1;
        while (j < s.length && ID_CHAR.test(s[j])) j++;
        name = s.slice(i, j);
        // type-declaration suffixes: Left$, count%, total#
        if (/[$%&!#@]/.test(s[j] || '') && !ID_CHAR.test(s[j + 1] || '') && !(s[j] === '!' && ID_START.test(s[j + 1] || '')) && !(s[j] === '&' && s[j + 1] !== ' ' && s[j + 1] !== undefined && s[j + 1] !== '\n' && s[j + 1] !== ')' && s[j + 1] !== ',')) j++;
        i = j;
        name = name.replace(/[$%&!#@]$/, (x) => (x === '$' || x === '%' || x === '#' || x === '!' || x === '@' || x === '&' ? '' : x));
      }
      if (stmtStart && /^rem$/i.test(name)) { while (i < s.length && s[i] !== '\n') i++; continue; }
      push('id', name);
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '<>' || two === '<=' || two === '>=' || two === ':=' || two === '=<' || two === '=>') { push('op', two === '=<' ? '<=' : two === '=>' ? '>=' : two); i += 2; continue; }
    if (c === ':') { push('nl', ':'); i++; continue; }
    if ('+-*/\\^&=<>(),.;!'.includes(c)) { push('op', c); i++; continue; }
    throw new BasicSyntaxError(`Invalid character '${c}'`, line, module);
  }
  if (out.length && out[out.length - 1].t !== 'nl') push('nl', '\n');
  out.push({ t: 'eof', v: null, line, sp: false });
  return out;
}

// ───────────── parser ─────────────

const UNSUPPORTED = {
  open: 'Open', close: 'Close', 'line input': 'Line Input', input: 'Input #', write: 'Write #', get: 'Get', put: 'Put', seek: 'Seek', lock: 'Lock', unlock: 'Unlock',
  kill: 'Kill', mkdir: 'MkDir', rmdir: 'RmDir', chdir: 'ChDir', chdrive: 'ChDrive', name: 'Name … As', filecopy: 'FileCopy', setattr: 'SetAttr',
  declare: 'Declare', event: 'Event', raiseevent: 'RaiseEvent', implements: 'Implements',
  appactivate: 'AppActivate', sendkeys: 'SendKeys', savesetting: 'SaveSetting', deletesetting: 'DeleteSetting', reset: 'Reset', width: 'Width #',
  load: 'Load', unload: 'Unload', randomize: null,
};
const SECURITY = new Set(['open', 'close', 'kill', 'mkdir', 'rmdir', 'chdir', 'chdrive', 'filecopy', 'setattr', 'declare', 'appactivate', 'sendkeys', 'savesetting', 'deletesetting', 'input', 'write', 'get', 'put', 'seek', 'lock', 'unlock', 'reset', 'width']);

const TYPES = new Set(['integer', 'long', 'longlong', 'longptr', 'single', 'double', 'currency', 'decimal', 'byte', 'boolean', 'string', 'date', 'variant', 'object']);

const kw = (tok, word) => tok && tok.t === 'id' && tok.v.toLowerCase() === word;

class Parser {
  constructor(tokens, module) { this.tk = tokens; this.p = 0; this.module = module; }
  get cur() { return this.tk[this.p]; }
  peek(n = 1) { return this.tk[this.p + n]; }
  next() { return this.tk[this.p++]; }
  err(msg, tok = this.cur) { return new BasicSyntaxError(msg, tok?.line ?? 0, this.module); }
  is(word, n = 0) { return kw(this.tk[this.p + n], word); }
  isOp(v, n = 0) { const t = this.tk[this.p + n]; return t && t.t === 'op' && t.v === v; }
  atEnd() { const t = this.cur; return t.t === 'nl' || t.t === 'eof'; }
  eat(word) { if (this.is(word)) { this.p++; return true; } return false; }
  eatOp(v) { if (this.isOp(v)) { this.p++; return true; } return false; }
  want(word) { if (!this.eat(word)) throw this.err(`Expected: ${word[0].toUpperCase()}${word.slice(1)}`); }
  wantOp(v) { if (!this.eatOp(v)) throw this.err(`Expected: ${v}`); }
  ident(what = 'identifier') {
    const t = this.cur;
    if (t.t !== 'id') throw this.err(`Expected: ${what}`);
    this.p++;
    return t.v;
  }
  endStmt() {
    if (this.cur.t === 'nl') { this.p++; return; }
    if (this.cur.t === 'eof') return;
    throw this.err(`Expected: end of statement (found '${this.cur.v}')`);
  }
  skipNl() { while (this.cur.t === 'nl') this.p++; }

  // ── module ──
  moduleBody() {
    const mod = { name: this.module, procs: [], decls: [], explicit: false, compareText: false, base: 0, enums: [], types: [] };
    this.skipNl();
    while (this.cur.t !== 'eof') {
      const line = this.cur.line;
      if (this.is('option')) {
        this.next();
        if (this.eat('explicit')) mod.explicit = true;
        else if (this.eat('compare')) { mod.compareText = this.is('text'); this.next(); }
        else if (this.eat('base')) mod.base = Number(this.next().v) || 0;
        else if (this.eat('private')) this.want('module');
        else throw this.err('Expected: Explicit, Compare, Base or Private Module');
        this.endStmt();
      } else if (this.is('attribute')) {
        while (!this.atEnd()) this.next();
        this.endStmt();
      } else {
        let vis = null;
        if (this.is('public') || this.is('private') || this.is('global') || this.is('friend')) vis = this.next().v.toLowerCase();
        if (this.is('static') && (this.is('sub', 1) || this.is('function', 1))) this.next();
        if (this.is('sub') || this.is('function') || this.is('property')) mod.procs.push(this.proc(vis, line));
        else if (this.is('type')) mod.types.push(this.typeDecl(vis));
        else if (this.is('enum')) mod.enums.push(this.enumDecl(vis));
        else if (this.is('const')) { this.next(); mod.decls.push({ ...this.constList(line), scope: vis === 'private' ? 'module' : vis ? 'global' : 'module' }); this.endStmt(); }
        else if (vis || this.is('dim')) {
          if (!vis) this.next();
          else if (this.is('dim')) this.next();
          if (this.is('withevents')) this.next();
          if (this.is('declare') || this.is('event')) throw this.unsupported(this.cur);
          if (this.is('const')) { this.next(); mod.decls.push({ ...this.constList(line), scope: vis === 'public' || vis === 'global' ? 'global' : 'module' }); this.endStmt(); continue; }
          mod.decls.push({ ...this.dimList(line, 'dim'), scope: vis === 'public' || vis === 'global' ? 'global' : 'module' });
          this.endStmt();
        } else if (this.cur.t === 'id' && UNSUPPORTED[this.cur.v.toLowerCase()] !== undefined) throw this.unsupported(this.cur);
        else throw this.err('Only comments, declarations and procedures may appear outside a procedure');
      }
      this.skipNl();
    }
    return mod;
  }

  unsupported(tok) {
    const k = tok.v.toLowerCase();
    const what = UNSUPPORTED[k] || tok.v;
    return this.err(SECURITY.has(k) ? `'${what}' is not available in macros: macros run in a sandbox without file or system access` : `'${what}' statement is not supported by the BASIC macro subset`, tok);
  }

  enumDecl(vis) {
    const line = this.cur.line;
    this.want('enum');
    const name = this.ident('enum name');
    this.endStmt();
    const items = [];
    for (;;) {
      this.skipNl();
      if (this.is('end') && this.is('enum', 1)) { this.p += 2; this.endStmt(); break; }
      if (this.cur.t === 'eof') throw this.err('Expected: End Enum');
      const n = this.ident('enum member');
      const e = this.eatOp('=') ? this.expr() : null;
      items.push({ name: n, expr: e });
      this.endStmt();
    }
    return { name, items, line, scope: vis === 'private' ? 'module' : 'global' };
  }

  /** Type Name … End Type (user-defined type; members may be arrays and other Types). */
  typeDecl(vis) {
    const line = this.cur.line;
    this.want('type');
    const name = this.ident('type name');
    this.endStmt();
    const members = [];
    for (;;) {
      this.skipNl();
      if (this.is('end') && this.is('type', 1)) { this.p += 2; this.endStmt(); break; }
      if (this.cur.t === 'eof' || this.is('end')) throw this.err('Expected: End Type');
      const d = this.dimList(this.cur.line, 'type');
      members.push(...d.vars);
      this.endStmt();
    }
    return { name, members, line, scope: vis === 'private' ? 'module' : 'global' };
  }

  proc(vis, line) {
    let kind = this.next().v.toLowerCase();
    if (kind === 'property') {
      const k = this.next();
      if (!k || k.t !== 'id' || !['get', 'let', 'set'].includes(k.v.toLowerCase())) throw this.err('Expected: Get, Let or Set', k);
      kind = k.v.toLowerCase();
    }
    const name = this.ident('procedure name');
    const params = [];
    if (this.eatOp('(')) {
      if (!this.isOp(')')) {
        do {
          const p = { optional: false, byval: false, paramArray: false, isArray: false, type: null, def: null };
          for (;;) {
            if (this.eat('optional')) p.optional = true;
            else if (this.eat('byval')) p.byval = true;
            else if (this.eat('byref')) p.byval = false;
            else if (this.eat('paramarray')) p.paramArray = true;
            else break;
          }
          p.name = this.ident('parameter name');
          if (this.eatOp('(')) { this.wantOp(')'); p.isArray = true; }
          if (this.eat('as')) p.type = this.typeName();
          if (this.eatOp('=')) p.def = this.expr();
          params.push(p);
        } while (this.eatOp(','));
      }
      this.wantOp(')');
    }
    let retType = null;
    if ((kind === 'function' || kind === 'get') && this.eat('as')) { retType = this.typeName(); if (this.eatOp('(')) this.wantOp(')'); }
    this.endStmt();
    const body = this.block([kind === 'sub' ? 'end sub' : kind === 'function' ? 'end function' : 'end property']);
    const endLine = this.cur.line;
    this.p += 2;
    this.endStmt();
    return { k: 'proc', kind, name, params, body, line, endLine, isPrivate: vis === 'private', retType };
  }

  typeName() {
    let n = this.ident('type name');
    while (this.eatOp('.')) n += `.${this.ident('type name')}`;
    if (this.eatOp('*')) this.next();   // String * 10
    return n.toLowerCase();
  }

  /** Statements until one of `ends` ('end if', 'else', 'next' …) begins a statement; the terminator is not consumed. */
  block(ends) {
    const out = [];
    for (;;) {
      this.skipNl();
      if (this.cur.t === 'eof') throw this.err(`Expected: ${ends.map((e) => e.replace(/\b\w/g, (c) => c.toUpperCase())).join(' or ')}`);
      if (this.atTerminator(ends)) return out;
      const st = this.statement(ends);
      if (st) out.push(st);
    }
  }

  atTerminator(ends) {
    for (const e of ends) {
      const w = e.split(' ');
      if (w.every((x, i) => this.is(x, i))) {
        // "End" alone is the End statement, not a terminator
        if (w.length === 1 && w[0] === 'end') continue;
        return true;
      }
    }
    return false;
  }

  dimList(line, scope) {
    const vars = [];
    do {
      if (this.is('withevents')) this.next();
      const name = this.ident('variable name');
      let dims = null;
      if (this.eatOp('(')) {
        dims = [];
        if (!this.isOp(')')) {
          do {
            const a = this.expr();
            if (this.eat('to')) dims.push([a, this.expr()]);
            else dims.push([null, a]);
          } while (this.eatOp(','));
        } else dims = 'dynamic';
        this.wantOp(')');
      }
      let type = null, isNew = false;
      if (this.eat('as')) { if (this.eat('new')) isNew = true; type = this.typeName(); }
      vars.push({ name, dims, type, isNew });
    } while (this.eatOp(','));
    return { k: 'dim', line, vars, scopeKind: scope };
  }

  constList(line) {
    const items = [];
    do {
      const name = this.ident('constant name');
      if (this.eat('as')) this.typeName();
      this.wantOp('=');
      items.push({ name, expr: this.expr() });
    } while (this.eatOp(','));
    return { k: 'const', line, items };
  }

  /** One statement (and its block). `ends` lets a single-line If stop at Else. */
  statement(ends = []) {
    const t = this.cur, line = t.line;
    if (t.t === 'op' && t.v === '.') return this.simple(line);   // .Member = … inside With
    if (t.t === 'num') { this.next(); if (this.cur.t === 'nl' && this.cur.v === ':') this.next(); return { k: 'label', name: String(t.v), line }; }
    if (t.t !== 'id') throw this.err(`Syntax error (unexpected '${t.v}')`);
    const w = t.v.toLowerCase();
    // label "name:" (not "name:=")
    const n1 = this.peek();
    if (n1 && n1.t === 'nl' && n1.v === ':' && !['else', 'end', 'exit', 'loop', 'next', 'wend', 'stop', 'beep', 'doevents'].includes(w) && !this.isKnownStatement(w)) {
      this.p += 2;
      return { k: 'label', name: t.v.toLowerCase(), line };
    }
    switch (w) {
      case 'dim': case 'static': this.next(); { const d = this.dimList(line, w); this.endStmt(); return d; }
      case 'private': case 'public': case 'global':
        throw this.err(`'${t.v}' cannot be used inside a procedure (use Dim)`);
      case 'const': this.next(); { const c = this.constList(line); this.endStmt(); return c; }
      case 'redim': return this.redim(line);
      case 'set': { this.next(); const target = this.postfix(true); this.wantOp('='); const e = this.expr(); this.endStmt(); return { k: 'assign', target, expr: e, set: true, line }; }
      case 'let': { this.next(); const target = this.postfix(true); this.wantOp('='); const e = this.expr(); this.endStmt(); return { k: 'assign', target, expr: e, set: false, line }; }
      case 'call': {
        this.next();
        const target = this.postfix(false);
        this.endStmt();
        return { k: 'callst', target, args: null, line };
      }
      case 'if': return this.ifStmt(line);
      case 'for': return this.next() && (this.is('each') ? this.forEach(line) : this.forStmt(line));
      case 'do': return this.doStmt(line);
      case 'while': return this.whileStmt(line);
      case 'select': return this.selectStmt(line);
      case 'with': return this.withStmt(line);
      case 'exit': {
        this.next();
        const what = this.ident('Sub, Function, For or Do').toLowerCase();
        if (!['sub', 'function', 'for', 'do', 'property'].includes(what)) throw this.err('Expected: Sub, Function, For or Do');
        this.endStmt();
        return { k: 'exit', what, line };
      }
      case 'on': {
        this.next();
        if (!this.eat('error')) {
          if (this.is('local') && this.is('error', 1)) this.p += 2;
          else throw this.err("'On … GoTo/GoSub' is not supported by the BASIC macro subset");
        }
        if (this.eat('resume')) { this.want('next'); this.endStmt(); return { k: 'onerror', mode: 'next', line }; }
        this.want('goto');
        const tok = this.next();
        if (tok.t === 'num' && tok.v === 0) { this.endStmt(); return { k: 'onerror', mode: 'zero', line }; }
        if (tok.t === 'op' && tok.v === '-' && this.cur.t === 'num') { this.next(); this.endStmt(); return { k: 'onerror', mode: 'zero', line }; }
        this.endStmt();
        return { k: 'onerror', mode: 'goto', label: String(tok.v).toLowerCase(), line };
      }
      case 'goto': { this.next(); const l = this.next(); this.endStmt(); return { k: 'goto', label: String(l.v).toLowerCase(), line }; }
      case 'resume': {
        this.next();
        if (this.eat('next')) { this.endStmt(); return { k: 'resume', mode: 'next', line }; }
        if (this.atEnd() || (this.cur.t === 'num' && this.cur.v === 0)) { if (!this.atEnd()) this.next(); this.endStmt(); return { k: 'resume', mode: 'retry', line }; }
        const l = this.next();
        this.endStmt();
        return { k: 'resume', mode: 'label', label: String(l.v).toLowerCase(), line };
      }
      case 'end': {
        const n = this.peek();
        if (n.t === 'id' && ['if', 'sub', 'function', 'select', 'with', 'enum', 'type', 'property'].includes(n.v.toLowerCase())) throw this.err(ends.length ? `Expected: ${ends.map((e) => e.replace(/\b\w/g, (c) => c.toUpperCase())).join(' or ')} (found 'End ${n.v}')` : `'End ${n.v}' without a matching block`);
        this.next();
        this.endStmt();
        return { k: 'end', line };
      }
      case 'stop': this.next(); this.endStmt(); return { k: 'stop', line };
      case 'gosub': { this.next(); const l = this.next(); this.endStmt(); return { k: 'gosub', label: String(l.v).toLowerCase(), line }; }
      case 'return': this.next(); this.endStmt(); return { k: 'return', line };
      case 'lset': case 'rset': { this.next(); const target = this.postfix(true); this.wantOp('='); const e = this.expr(); this.endStmt(); return { k: 'lset', right: w === 'rset', target, expr: e, line }; }
      case 'beep': this.next(); this.endStmt(); return { k: 'nop', line };
      case 'erase': {
        this.next();
        const names = [];
        do names.push(this.ident()); while (this.eatOp(','));
        this.endStmt();
        return { k: 'erase', names, line };
      }
      case 'debug':
        if (this.isOp('.', 1) && this.is('print', 2)) return this.printStmt(line);
        break;
      case 'else': case 'elseif': case 'next': case 'loop': case 'wend': case 'case':
        throw this.err(`'${t.v}' without a matching block`);
      case 'sub': case 'function': case 'property':
        throw this.err('Expected: End Sub (a procedure cannot be declared inside another)');
      default:
        // a variable may be called Name / Width / Input …: only the statement forms are refused
        if (UNSUPPORTED[w] && !this.isOp('=', 1) && !this.isOp('.', 1) && !(this.isOp('(', 1) && !this.peek().sp)) throw this.unsupported(t);
        if (w === 'print' && !this.isOp('=', 1)) throw this.unsupported({ ...t, v: 'print' === w ? 'Print #' : t.v });
    }
    return this.simple(line);
  }

  isKnownStatement(w) { return ['dim', 'const', 'set', 'let', 'call', 'if', 'for', 'do', 'while', 'select', 'with', 'exit', 'on', 'goto', 'resume', 'redim', 'erase', 'debug'].includes(w); }

  /** Assignment or call statement. */
  simple(line) {
    const target = this.postfix(true);
    if (this.eatOp('=')) {
      const e = this.expr();
      this.endStmt();
      return { k: 'assign', target, expr: e, set: false, line };
    }
    if (this.atEnd()) { this.endStmt(); return { k: 'callst', target, args: null, line }; }
    const args = this.argList(true);
    this.endStmt();
    return { k: 'callst', target, args, line };
  }

  printStmt(line) {
    this.p += 3;
    const items = [];
    while (!this.atEnd()) {
      if (this.eatOp(';')) { items.push({ sep: ';' }); continue; }
      if (this.eatOp(',')) { items.push({ sep: ',' }); continue; }
      items.push({ e: this.expr() });
    }
    this.endStmt();
    return { k: 'print', items, line };
  }

  redim(line) {
    this.next();
    const preserve = this.eat('preserve');
    const vars = [];
    do {
      let name = this.ident('array name');
      const path = [name];
      while (this.isOp('.')) { this.next(); path.push(this.ident('field name')); }   // ReDim b.Tags(…) — an array field of a Type
      name = path.join('.');
      this.wantOp('(');
      const dims = [];
      do {
        const a = this.expr();
        if (this.eat('to')) dims.push([a, this.expr()]);
        else dims.push([null, a]);
      } while (this.eatOp(','));
      this.wantOp(')');
      let type = null;
      if (this.eat('as')) type = this.typeName();
      vars.push({ name, dims, type });
    } while (this.eatOp(','));
    this.endStmt();
    return { k: 'redim', preserve, vars, line };
  }

  ifStmt(line) {
    this.next();
    const cond = this.expr();
    this.want('then');
    if (this.cur.t === 'nl' && this.cur.v === '\n' || this.cur.t === 'eof') {
      // block If
      this.endStmt();
      const arms = [{ cond, body: this.block(['elseif', 'else', 'end if']) }];
      let other = null;
      for (;;) {
        if (this.eat('elseif')) {
          const c = this.expr();
          this.want('then');
          this.endStmt();
          arms.push({ cond: c, body: this.block(['elseif', 'else', 'end if']) });
        } else if (this.is('else') && !this.is('if', 1)) {
          this.next();
          if (this.cur.t === 'nl') this.next();
          other = this.block(['end if']);
        } else if (this.is('else') && this.is('if', 1)) {
          // "Else If" on one line = nested block If inside Else
          this.next();
          other = [this.ifStmt(this.cur.line)];
          this.want('end'); this.want('if'); this.endStmt();
          return { k: 'if', arms, other, line };
        } else break;
      }
      this.want('end'); this.want('if');
      this.endStmt();
      return { k: 'if', arms, other, line };
    }
    // single-line If: If c Then a : b Else c : d
    const was = this._singleIf;
    this._singleIf = true;
    try {
      const body = [], other = [];
      let into = body;
      for (;;) {
        if (this.cur.t === 'nl' && this.cur.v === ':') { this.next(); continue; }
        if (this.cur.t === 'nl' || this.cur.t === 'eof') break;
        if (this.is('else')) { this.next(); into = other; continue; }
        if (this.is('end') && this.is('if', 1)) { this.p += 2; break; }
        if (this.cur.t === 'num' && into.length === 0) { into.push({ k: 'goto', label: String(this.next().v), line }); continue; }
        const st = this.inlineStatement();
        into.push(st);
      }
      if (this.cur.t === 'nl') this.next();
      return { k: 'if', arms: [{ cond, body }], other: other.length ? other : null, line };
    } finally { this._singleIf = was; }
  }

  /** A statement inside a single-line If: stops at ':' / Else / end of line without consuming the line end. */
  inlineStatement() {
    const line = this.cur.line;
    const save = this.tk;
    // find the end of this inline statement (':' or Else at depth 0, or newline)
    let j = this.p, depth = 0;
    for (; j < save.length; j++) {
      const t = save[j];
      if (t.t === 'eof' || (t.t === 'nl' && (t.v === '\n' || depth === 0))) break;
      if (t.t === 'op' && t.v === '(') depth++;
      if (t.t === 'op' && t.v === ')') depth--;
      if (depth === 0 && kw(t, 'else') && j > this.p) break;
    }
    const slice = [...save.slice(this.p, j), { t: 'nl', v: '\n', line, sp: false }, { t: 'eof', v: null, line, sp: false }];
    const sub = new Parser(slice, this.module);
    sub._singleIf = false;
    const st = sub.statement();
    this.p = j;
    return st || { k: 'nop', line };
  }

  forStmt(line) {
    const v = this.postfix(true);
    this.wantOp('=');
    const from = this.expr();
    this.want('to');
    const to = this.expr();
    const step = this.eat('step') ? this.expr() : null;
    this.endStmt();
    const body = this.block(['next']);
    this.next();
    if (!this.atEnd()) { this.postfix(true); while (this.eatOp(',')) this.postfix(true); }
    this.endStmt();
    return { k: 'for', v, from, to, step, body, line };
  }

  forEach(line) {
    this.next();
    const v = this.postfix(true);
    this.want('in');
    const coll = this.expr();
    this.endStmt();
    const body = this.block(['next']);
    this.next();
    if (!this.atEnd()) this.postfix(true);
    this.endStmt();
    return { k: 'foreach', v, coll, body, line };
  }

  doStmt(line) {
    this.next();
    let pre = null, post = null;
    if (this.is('while') || this.is('until')) { const until = this.next().v.toLowerCase() === 'until'; pre = { until, cond: this.expr() }; }
    this.endStmt();
    const body = this.block(['loop']);
    this.next();
    if (this.is('while') || this.is('until')) { const until = this.next().v.toLowerCase() === 'until'; post = { until, cond: this.expr() }; }
    this.endStmt();
    return { k: 'do', pre, post, body, line };
  }

  whileStmt(line) {
    this.next();
    const cond = this.expr();
    this.endStmt();
    const body = this.block(['wend']);
    this.next();
    this.endStmt();
    return { k: 'do', pre: { until: false, cond }, post: null, body, line };
  }

  selectStmt(line) {
    this.next();
    this.want('case');
    const e = this.expr();
    this.endStmt();
    const cases = [];
    let other = null;
    this.skipNl();
    while (this.is('case')) {
      this.next();
      if (this.eat('else')) {
        if (this.cur.t === 'nl') this.next();
        other = this.block(['case', 'end select']);
        continue;
      }
      const tests = [];
      do {
        if (this.eat('is')) {
          const op = this.next();
          if (op.t !== 'op' || !['=', '<>', '<', '>', '<=', '>='].includes(op.v)) throw this.err('Expected: comparison operator', op);
          tests.push({ k: 'is', op: op.v, e: this.expr() });
        } else {
          const a = this.expr();
          if (this.eat('to')) tests.push({ k: 'range', a, b: this.expr() });
          else tests.push({ k: 'val', e: a });
        }
      } while (this.eatOp(','));
      if (this.cur.t === 'nl') this.next();
      cases.push({ tests, body: this.block(['case', 'end select']) });
    }
    this.want('end'); this.want('select');
    this.endStmt();
    return { k: 'select', e, cases, other, line };
  }

  withStmt(line) {
    this.next();
    const obj = this.expr();
    this.endStmt();
    const body = this.block(['end with']);
    this.p += 2;
    this.endStmt();
    return { k: 'with', obj, body, line };
  }

  /** Argument list: a, , b, name:=c. `stmt`: a call statement without parentheses. */
  argList(stmt) {
    const args = [];
    const close = stmt ? null : ')';
    if (!stmt && this.isOp(')')) return args;
    for (;;) {
      if (this.isOp(',')) { args.push({ v: null }); this.next(); continue; }
      if ((stmt && (this.atEnd() || (this.is('else') && this._singleIf))) || (close && this.isOp(close))) { if (args.length && args[args.length - 1].trailing) args.push({ v: null }); break; }
      let name = null;
      if (this.cur.t === 'id' && this.isOp(':=', 1)) { name = this.next().v; this.next(); }
      const byval = this.eat('byval');
      const v = this.expr();
      args.push({ v, name, byval });
      if (!this.eatOp(',')) break;
      if ((stmt && this.atEnd()) || (close && this.isOp(close))) { args.push({ v: null }); break; }
    }
    return args;
  }

  // ── expressions (BASIC precedence, lowest first) ──
  expr() { return this.imp(); }
  imp() { let a = this.eqv(); while (this.is('imp')) { this.next(); a = { k: 'bin', op: 'imp', a, b: this.eqv(), line: a.line }; } return a; }
  eqv() { let a = this.xor(); while (this.is('eqv')) { this.next(); a = { k: 'bin', op: 'eqv', a, b: this.xor(), line: a.line }; } return a; }
  xor() { let a = this.or(); while (this.is('xor')) { this.next(); a = { k: 'bin', op: 'xor', a, b: this.or(), line: a.line }; } return a; }
  or() { let a = this.and(); while (this.is('or') || this.is('orelse')) { this.next(); a = { k: 'bin', op: 'or', a, b: this.and(), line: a.line }; } return a; }
  and() { let a = this.not(); while (this.is('and') || this.is('andalso')) { this.next(); a = { k: 'bin', op: 'and', a, b: this.not(), line: a.line }; } return a; }
  not() { if (this.is('not')) { const line = this.next().line; return { k: 'un', op: 'not', a: this.not(), line }; } return this.cmp(); }
  cmp() {
    let a = this.concat();
    for (;;) {
      const t = this.cur;
      if (t.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.v)) { this.next(); a = { k: 'bin', op: t.v, a, b: this.concat(), line: t.line }; continue; }
      if (kw(t, 'is')) { this.next(); a = { k: 'bin', op: 'is', a, b: this.concat(), line: t.line }; continue; }
      if (kw(t, 'like')) { this.next(); a = { k: 'bin', op: 'like', a, b: this.concat(), line: t.line }; continue; }
      return a;
    }
  }
  concat() { let a = this.add(); while (this.isOp('&')) { const line = this.next().line; a = { k: 'bin', op: '&', a, b: this.add(), line }; } return a; }
  add() {
    let a = this.mod();
    while (this.isOp('+') || this.isOp('-')) { const t = this.next(); a = { k: 'bin', op: t.v, a, b: this.mod(), line: t.line }; }
    return a;
  }
  mod() { let a = this.idiv(); while (this.is('mod')) { const line = this.next().line; a = { k: 'bin', op: 'mod', a, b: this.idiv(), line }; } return a; }
  idiv() { let a = this.mul(); while (this.isOp('\\')) { const line = this.next().line; a = { k: 'bin', op: '\\', a, b: this.mul(), line }; } return a; }
  mul() {
    let a = this.neg();
    while (this.isOp('*') || this.isOp('/')) { const t = this.next(); a = { k: 'bin', op: t.v, a, b: this.neg(), line: t.line }; }
    return a;
  }
  neg() {
    if (this.isOp('-')) { const line = this.next().line; return { k: 'un', op: '-', a: this.neg(), line }; }
    if (this.isOp('+')) { this.next(); return this.neg(); }
    return this.pow();
  }
  pow() {
    let a = this.postfix(false);
    while (this.isOp('^')) {
      const line = this.next().line;
      // -2 ^ 2 = -4: the exponent may carry its own sign
      const b = this.isOp('-') ? (this.next(), { k: 'un', op: '-', a: this.postfix(false), line }) : this.postfix(false);
      a = { k: 'bin', op: '^', a, b, line };
    }
    return a;
  }

  primary() {
    const t = this.cur, line = t.line;
    if (t.t === 'num') { this.next(); return { k: 'lit', v: t.v, line }; }
    if (t.t === 'str') { this.next(); return { k: 'lit', v: t.v, line }; }
    if (t.t === 'date') { this.next(); return { k: 'date', v: t.v, line }; }
    if (t.t === 'op' && t.v === '(') {
      this.next();
      const e = this.expr();
      this.wantOp(')');
      return { k: 'paren', e, line };
    }
    if (t.t === 'op' && t.v === '.') { this.next(); return { k: 'mem', obj: null, name: this.memberName(), line }; }   // With member
    if (t.t === 'op' && t.v === '!') { this.next(); return { k: 'bang', obj: null, name: this.memberName(), line }; }
    if (t.t === 'id') {
      const w = t.v.toLowerCase();
      if (w === 'true' || w === 'false') { this.next(); return { k: 'lit', v: w === 'true', line }; }
      if (w === 'nothing') { this.next(); return { k: 'nothing', line }; }
      if (w === 'empty') { this.next(); return { k: 'empty', line }; }
      if (w === 'null') { this.next(); return { k: 'null', line }; }
      if (w === 'new') { this.next(); return { k: 'new', cls: this.typeName(), line }; }
      if (w === 'typeof') { this.next(); const a = this.postfix(false); this.want('is'); return { k: 'typeof', a, cls: this.typeName(), line }; }
      if (w === 'addressof') throw this.err("'AddressOf' is not supported by the BASIC macro subset");
      if (['then', 'else', 'to', 'step', 'end', 'next', 'loop', 'and', 'or', 'not', 'mod', 'is', 'like', 'xor', 'eqv', 'imp'].includes(w)) throw this.err(`Expected: expression (found '${t.v}')`);
      this.next();
      return { k: 'id', name: t.v, line };
    }
    if (t.t === 'nl' || t.t === 'eof') throw this.err('Expected: expression');
    throw this.err(`Expected: expression (found '${t.v}')`);
  }

  memberName() {
    const t = this.cur;
    if (t.t !== 'id') throw this.err('Expected: identifier after .');
    this.next();
    return t.v;
  }

  /** Primary + .member / (args) / !name chains. `stmt`: at statement start, "(" after a space ends the chain. */
  postfix(stmt) {
    let e = this.primary();
    for (;;) {
      if (this.isOp('.') && (!this.cur.sp || this.cur.sp === 'cont')) { this.next(); e = { k: 'mem', obj: e, name: this.memberName(), line: e.line }; continue; }
      if (this.isOp('!')) { this.next(); e = { k: 'bang', obj: e, name: this.memberName(), line: e.line }; continue; }
      if (this.isOp('(') && !(stmt && this.cur.sp && e.k !== 'call')) {
        if (stmt && this.cur.sp) break;
        this.next();
        const args = this.argList(false);
        this.wantOp(')');
        e = { k: 'call', fn: e, args, line: e.line };
        continue;
      }
      break;
    }
    return e;
  }
}

/** Parses one module's source. Throws BasicSyntaxError("…", line). */
export function parseModule(src, name = 'Module1') {
  const p = new Parser(tokenize(src, name), name);
  return p.moduleBody();
}

/** Parses statements typed in the Immediate window ("? expr" prints). */
export function parseImmediate(src) {
  const text = String(src || '').trim();
  const q = /^(\?|print\b)/i.exec(text);
  const p = new Parser(tokenize(q ? text.slice(q[0].length) : text, 'Immediate'), 'Immediate');
  if (q) {
    const items = [];
    while (!p.atEnd()) {
      if (p.eatOp(';') || p.eatOp(',')) { items.push({ sep: ';' }); continue; }
      items.push({ e: p.expr() });
    }
    return [{ k: 'print', items, line: 1 }];
  }
  const out = [];
  p.skipNl();
  while (p.cur.t !== 'eof') { const st = p.statement(); if (st) out.push(st); p.skipNl(); }
  return out;
}

/** The procedures (Sub without required parameters = runnable macro) of a module source. */
export function listProcedures(src, name = 'Module1') {
  try {
    const m = parseModule(src, name);
    return m.procs.map((p) => ({ name: p.name, kind: p.kind, line: p.line, private: p.isPrivate, runnable: p.kind === 'sub' && !p.isPrivate && p.params.every((x) => x.optional || x.paramArray) }));
  } catch {
    // a module that does not compile still lists its Subs (as a BASIC editor does)
    const out = [];
    String(src || '').split(/\r?\n/).forEach((l, i) => {
      const m = /^\s*(?:(public|private)\s+)?(?:static\s+)?(sub|function)\s+([A-Za-z_][\w]*)\s*\(([^)]*)\)/i.exec(l);
      if (m) out.push({ name: m[3], kind: m[2].toLowerCase(), line: i + 1, private: /private/i.test(m[1] || ''), runnable: m[2].toLowerCase() === 'sub' && !/private/i.test(m[1] || '') && !m[4].trim() });
    });
    return out;
  }
}
