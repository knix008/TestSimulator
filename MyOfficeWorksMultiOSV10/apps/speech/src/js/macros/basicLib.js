// package macros: BASIC macro runtime values, conversions, Format and the built-in functions
// (DOM-free). Values: number, string, boolean, Date, undefined = Empty, null = Null,
// NOTHING, VArr (arrays), Collection, Dictionary and host (object model) objects.

export class BasicError extends Error {
  constructor(number, description, line = 0) {
    super(description);
    this.name = 'BasicError';
    this.number = number;
    this.description = description;
    this.line = line;
  }
}
export const ERR = {
  5: 'Invalid procedure call or argument', 6: 'Overflow', 7: 'Out of memory', 9: 'Subscript out of range', 10: 'This array is fixed or temporarily locked',
  11: 'Division by zero', 13: 'Type mismatch', 35: 'Sub or Function not defined', 91: 'Object variable or With block variable not set', 92: 'For loop not initialized',
  94: 'Invalid use of Null', 424: 'Object required', 429: "ActiveX component can't create object", 438: "Object doesn't support this property or method",
  449: 'Argument not optional', 450: 'Wrong number of arguments or invalid property assignment', 457: 'This key is already associated with an element of this collection',
  5941: 'The requested member of the collection does not exist', 1004: 'Application-defined or object-defined error',
};
export const err = (n, extra = '') => new BasicError(n, extra ? `${ERR[n] || 'Error'}: ${extra}` : (ERR[n] || 'Application-defined or object-defined error'));

export const NOTHING = Object.freeze({ __nothing: true, toString: () => 'Nothing' });
export const isNothing = (v) => v === NOTHING;
export const MISSING = Object.freeze({ __missing: true });

export class VArr {
  constructor(dims, fill = undefined) {
    this.dims = dims.map(([lb, ub]) => ({ lb, ub }));
    const n = this.dims.reduce((a, d) => a * Math.max(0, d.ub - d.lb + 1), 1);
    this.data = new Array(this.dims.length ? n : 0);
    for (let i = 0; i < this.data.length; i++) this.data[i] = typeof fill === 'function' ? fill() : fill;
    this.fill = fill;
  }
  static from(list, lb = 0) { const a = new VArr([[lb, lb + list.length - 1]]); a.data = list.slice(); return a; }
  offset(idx) {
    if (idx.length !== this.dims.length) throw err(9);
    let off = 0;
    for (let k = 0; k < idx.length; k++) {
      const d = this.dims[k];
      const i = Math.round(toNum(idx[k]));
      if (i < d.lb || i > d.ub) throw err(9);
      off = off * (d.ub - d.lb + 1) + (i - d.lb);
    }
    return off;
  }
  get(idx) { return this.data[this.offset(idx)]; }
  set(idx, v) { this.data[this.offset(idx)] = v; }
  /** ReDim [Preserve]: only the last dimension keeps its values when preserving (as in BASIC). */
  redim(dims, preserve) {
    const old = this;
    const next = new VArr(dims, this.fill);
    if (preserve && old.dims.length) {
      if (old.dims.length !== next.dims.length) throw err(9);
      if (old.dims.length === 1) {
        for (let i = next.dims[0].lb; i <= Math.min(next.dims[0].ub, old.dims[0].ub); i++) if (i >= old.dims[0].lb) next.data[i - next.dims[0].lb] = old.data[i - old.dims[0].lb];
      } else {
        const walk = (k, idx) => {
          if (k === old.dims.length) { try { next.set(idx, old.get(idx)); } catch { /* outside */ } return; }
          for (let i = old.dims[k].lb; i <= old.dims[k].ub; i++) walk(k + 1, [...idx, i]);
        };
        walk(0, []);
      }
    }
    this.dims = next.dims; this.data = next.data;
  }
  toArray() { return this.data.slice(); }
}

export class Collection {
  constructor() { this.items = []; }
  _index(key) {
    if (typeof key === 'string') { const i = this.items.findIndex((x) => x.key != null && x.key.toLowerCase() === key.toLowerCase()); if (i < 0) throw err(5); return i; }
    const i = Math.round(toNum(key)) - 1;
    if (i < 0 || i >= this.items.length) throw err(9);
    return i;
  }
  Add(item, key, before, after) {
    if (key !== undefined && key !== MISSING) { key = toStr(key); if (this.items.some((x) => x.key != null && x.key.toLowerCase() === key.toLowerCase())) throw err(457); }
    else key = null;
    const rec = { v: item, key };
    if (before !== undefined && before !== MISSING) this.items.splice(this._index(before), 0, rec);
    else if (after !== undefined && after !== MISSING) this.items.splice(this._index(after) + 1, 0, rec);
    else this.items.push(rec);
  }
  Item(key) { return this.items[this._index(key)].v; }
  Remove(key) { this.items.splice(this._index(key), 1); }
  get Count() { return this.items.length; }
  __items() { return this.items.map((x) => x.v); }
}
Collection.prototype.Add.params = ['Item', 'Key', 'Before', 'After'];
Collection.prototype.__default = 'Item';
Collection.prototype.__typeName = 'Collection';

export class Dictionary {
  constructor() { this.map = new Map(); this.CompareMode = 0; }
  _k(k) { const key = k instanceof Date ? k.getTime() : k; return this.CompareMode === 1 && typeof key === 'string' ? key.toLowerCase() : key; }
  Add(key, item) { const k = this._k(key); if (this.map.has(k)) throw err(457); this.map.set(k, { key, v: item }); }
  Exists(key) { return this.map.has(this._k(key)); }
  Item(key) { const r = this.map.get(this._k(key)); if (!r) { this.map.set(this._k(key), { key, v: undefined }); return undefined; } return r.v; }
  __setItem(args, v) { const k = this._k(args[0]); const r = this.map.get(k); if (r) r.v = v; else this.map.set(k, { key: args[0], v }); }
  Remove(key) { if (!this.map.delete(this._k(key))) throw err(32811 in ERR ? 32811 : 5); }
  RemoveAll() { this.map.clear(); }
  Keys() { return VArr.from([...this.map.values()].map((r) => r.key)); }
  Items() { return VArr.from([...this.map.values()].map((r) => r.v)); }
  get Count() { return this.map.size; }
  __items() { return [...this.map.values()].map((r) => r.key); }
}
Dictionary.prototype.Add.params = ['Key', 'Item'];
Dictionary.prototype.__default = 'Item';
Dictionary.prototype.__typeName = 'Dictionary';

/** VBScript.RegExp subset (Pattern, Global, IgnoreCase, MultiLine, Test, Replace, Execute). */
export class RegExpObj {
  constructor() { this.Pattern = ''; this.Global = false; this.IgnoreCase = false; this.MultiLine = false; }
  _re(g) { return new RegExp(this.Pattern, `${g || this.Global ? 'g' : ''}${this.IgnoreCase ? 'i' : ''}${this.MultiLine ? 'm' : ''}`); }
  Test(s) { return this._re(false).test(toStr(s)); }
  Replace(s, r) { return toStr(s).replace(this._re(), toStr(r).replace(/\$(\d)/g, '$$$1')); }
  Execute(s) {
    const c = new Collection();
    const str = toStr(s);
    const re = this._re(true);
    let m;
    while ((m = re.exec(str))) {
      const sub = new Collection();
      m.slice(1).forEach((x) => sub.Add(x ?? ''));
      c.Add({ Value: m[0], FirstIndex: m.index, Length: m[0].length, SubMatches: sub, __default: 'Value', __typeName: 'Match' });
      if (!this.Global) break;
      if (m[0] === '') re.lastIndex++;
    }
    return c;
  }
}
RegExpObj.prototype.__typeName = 'IRegExp2';

// ───────────── dates (OLE automation dates) ─────────────
const OA_EPOCH = Date.UTC(1899, 11, 30);
export function dateToOa(d) {
  const local = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  return (local - OA_EPOCH) / 86400000;
}
export function oaToDate(n) {
  const ms = OA_EPOCH + Math.round(n * 86400000);
  const u = new Date(ms);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds(), u.getUTCMilliseconds());
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function parseDate(s) {
  const t = String(s).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(t);
  if (m) return mk(+m[1], +m[2], +m[3], m[4], m[5], m[6], m[7]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(t);
  if (m) { let y = +m[3]; if (y < 100) y += y < 30 ? 2000 : 1900; return mk(y, +m[1], +m[2], m[4], m[5], m[6], m[7]); }   // BASIC date literals are m/d/y
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(t);
  if (m) return mk(1899, 12, 30, m[1], m[2], m[3], m[4]);
  const mi = MONTHS.findIndex((x) => new RegExp(`\\b${x.slice(0, 3)}`, 'i').test(t));
  m = /(\d{1,2})\D+(\d{4})/.exec(t);
  if (mi >= 0 && m) return mk(+m[2], mi + 1, +m[1]);
  const d = new Date(t);
  if (!Number.isNaN(d.getTime())) return d;
  return null;
  function mk(y, mo, d, h = 0, mi2 = 0, s2 = 0, ap) {
    let hh = +h || 0;
    if (ap) { if (/pm/i.test(ap) && hh < 12) hh += 12; if (/am/i.test(ap) && hh === 12) hh = 0; }
    const r = new Date(y, mo - 1, d, hh, +mi2 || 0, +s2 || 0);
    return Number.isNaN(r.getTime()) ? null : r;
  }
}

// ───────────── conversions ─────────────
export function isObj(v) { return v !== null && typeof v === 'object' && !(v instanceof Date) && !(v instanceof VArr); }
/** The value of an object used where a value is needed (its default member: TextRange → Text). */
export function defaultValue(v) {
  let guard = 0;
  while (isObj(v) && v !== NOTHING && guard++ < 5) {
    const d = v.__default;
    if (!d) throw err(438, 'the object has no default value');
    const x = v[d];
    v = typeof x === 'function' ? x.call(v) : x;
  }
  if (v === NOTHING) throw err(91);
  return v;
}
export function numericString(s) {
  const t = String(s).trim();
  if (!t) return null;
  if (/^&H[0-9A-F]+$/i.test(t)) return parseInt(t.slice(2), 16);
  if (/^&O[0-7]+$/i.test(t)) return parseInt(t.slice(2), 8);
  const c = t.replace(/,(?=\d{3}(\D|$))/g, '').replace(/^\$/, '');
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(c)) return Number(c);
  return null;
}
export function toNum(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? -1 : 0;
  if (v === undefined) return 0;
  if (v === null) throw err(94);
  if (typeof v === 'string') { const n = numericString(v); if (n === null) throw err(13, `"${v.length > 30 ? `${v.slice(0, 30)}…` : v}" is not a number`); return n; }
  if (v instanceof Date) return dateToOa(v);
  if (v === MISSING) throw err(449);
  if (isObj(v)) return toNum(defaultValue(v));
  throw err(13);
}
export function fmtNumber(n) {
  if (!Number.isFinite(n)) return n > 0 ? '1.#INF' : n < 0 ? '-1.#INF' : '-1.#IND';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e15 || a < 1e-5)) {
    const [m, e] = n.toExponential(14).split('e');
    return `${String(Number(m))}E${e[0] === '-' ? '-' : '+'}${e.replace(/^[+-]/, '').padStart(2, '0')}`;
  }
  return String(Number(n.toPrecision(15)));
}
export function fmtDate(d) {
  const p = (x) => String(x).padStart(2, '0');
  const datePart = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const hasTime = d.getHours() || d.getMinutes() || d.getSeconds();
  const isTimeOnly = d.getFullYear() === 1899 && d.getMonth() === 11 && d.getDate() === 30;
  const h12 = d.getHours() % 12 || 12;
  const timePart = `${h12}:${p(d.getMinutes())}:${p(d.getSeconds())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  if (isTimeOnly) return timePart;
  return hasTime ? `${datePart} ${timePart}` : datePart;
}
export function toStr(v) {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return fmtNumber(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v === undefined || v === MISSING) return '';
  if (v === null) throw err(94);
  if (v instanceof Date) return fmtDate(v);
  if (v instanceof VArr) throw err(13, 'an array cannot be used as a string');
  if (isObj(v)) return toStr(defaultValue(v));
  return String(v);
}
export function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === undefined) return false;
  if (v === null) throw err(94);
  if (typeof v === 'string') {
    if (/^\s*true\s*$/i.test(v)) return true;
    if (/^\s*false\s*$/i.test(v)) return false;
    const n = numericString(v);
    if (n === null) throw err(13, `"${v}" is not True or False`);
    return n !== 0;
  }
  if (v instanceof Date) return dateToOa(v) !== 0;
  if (isObj(v)) return toBool(defaultValue(v));
  throw err(13);
}
export function toDate(v) {
  if (v instanceof Date) return v;
  if (typeof v === 'number' || typeof v === 'boolean') return oaToDate(toNum(v));
  if (typeof v === 'string') { const d = parseDate(v); if (!d) throw err(13, `"${v}" is not a date`); return d; }
  if (v === undefined) return oaToDate(0);
  if (isObj(v)) return toDate(defaultValue(v));
  throw err(13);
}
/** Banker's rounding (BASIC CInt / CLng / Round). */
export function bankRound(n, digits = 0) {
  const f = 10 ** digits;
  const x = n * f;
  const r = Math.round(x);
  const exact = Math.abs(x % 1) === 0.5 || Math.abs(Math.abs(x - Math.trunc(x)) - 0.5) < 1e-9;
  return (exact ? (r % 2 === 0 ? r : r - 1) : r) / f;
}
export function toInt(v, lo = -32768, hi = 32767) {
  const n = bankRound(toNum(v));
  if (n < lo || n > hi) throw err(6);
  return n;
}
/** Coerces a value to a declared type (Dim x As …). */
export function coerce(v, type) {
  if (!type || type === 'variant') return v;
  switch (type) {
    case 'integer': return toInt(v);
    case 'long': case 'longptr': return toInt(v, -2147483648, 2147483647);
    case 'longlong': return toInt(v, -9.2e18, 9.2e18);
    case 'byte': return toInt(v, 0, 255);
    case 'single': case 'double': case 'decimal': return toNum(v);
    case 'currency': return Math.round(toNum(v) * 10000) / 10000;
    case 'string': return toStr(v);
    case 'boolean': return toBool(v);
    case 'date': return toDate(v);
    default: return v;   // objects and host types
  }
}
export function defaultFor(type) {
  switch (type) {
    case 'integer': case 'long': case 'longlong': case 'longptr': case 'byte': case 'single': case 'double': case 'currency': case 'decimal': return 0;
    case 'string': return '';
    case 'boolean': return false;
    case 'date': return oaToDate(0);
    case 'variant': case null: case undefined: return undefined;
    default: return NOTHING;
  }
}

export function typeName(v) {
  if (v === undefined) return 'Empty';
  if (v === null) return 'Null';
  if (v === NOTHING) return 'Nothing';
  if (typeof v === 'string') return 'String';
  if (typeof v === 'boolean') return 'Boolean';
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) <= 32767 ? 'Integer' : Number.isInteger(v) && Math.abs(v) <= 2147483647 ? 'Long' : 'Double';
  if (v instanceof Date) return 'Date';
  if (v instanceof VArr) return 'Variant()';
  if (v?.__typeName) return v.__typeName;
  return v?.constructor?.name || 'Object';
}
export function varType(v) {
  if (v === undefined) return 0;
  if (v === null) return 1;
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) <= 32767 ? 2 : Number.isInteger(v) && Math.abs(v) <= 2147483647 ? 3 : 5;
  if (typeof v === 'string') return 8;
  if (typeof v === 'boolean') return 11;
  if (v instanceof Date) return 7;
  if (v instanceof VArr) return 8204;
  return 9;
}

// ───────────── Format ─────────────
function groupThousands(intStr) { return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function formatNumberPattern(n, pat) {
  const secs = pat.split(';');
  let p = secs[0];
  if (n < 0 && secs[1] !== undefined && secs[1] !== '') { p = secs[1]; n = -n; } else if (n === 0 && secs[2] !== undefined && secs[2] !== '') p = secs[2];
  // literals
  const lits = [];
  p = p.replace(/"([^"]*)"|\\(.)/g, (m, a, b) => { lits.push(a ?? b); return `\u0001${lits.length - 1}\u0001`; });
  const pct = (p.match(/%/g) || []).length;
  let v = n * 100 ** pct;
  const sci = /[eE][+-]0+/.exec(p);
  const core = /[0#,.]+/.exec(p.replace(/[eE][+-]0+/, ''));
  if (!core) return restore(p, lits);
  const spec = core[0];
  const [ip, fp = ''] = spec.split('.');
  const decimals = (fp.match(/[0#]/g) || []).length;
  const minDec = (fp.match(/0/g) || []).length;
  const minInt = (ip.match(/0/g) || []).length;
  const thousands = /[0#],[0#]/.test(ip);
  let scaleCommas = /,+$/.exec(ip.replace(/[^0#,]/g, ''));
  if (scaleCommas && !thousands) v /= 1000 ** scaleCommas[0].length;
  let out;
  let expStr = '';
  if (sci) {
    const neg = v < 0; let a = Math.abs(v);
    let e = a === 0 ? 0 : Math.floor(Math.log10(a)) - (minInt > 1 ? minInt - 1 : 0);
    a = a / 10 ** e;
    let s = bankRound(a, decimals).toFixed(decimals);
    if (Number(s) >= 10 ** Math.max(1, minInt)) { e++; s = (Number(s) / 10).toFixed(decimals); }
    const ed = sci[0].length - 2;
    expStr = `${sci[0][0]}${e < 0 ? '-' : sci[0][1] === '+' ? '+' : ''}${String(Math.abs(e)).padStart(ed, '0')}`;
    out = (neg ? '-' : '') + s;
  } else {
    const neg = v < 0;
    const fixed = (Math.round(Math.abs(v) * 10 ** decimals) / 10 ** decimals).toFixed(decimals);
    let [i, f = ''] = fixed.split('.');
    while (f.length > minDec && f.endsWith('0')) f = f.slice(0, -1);
    if (i === '0' && minInt === 0) i = '';
    i = i.padStart(minInt, '0');
    if (thousands) i = groupThousands(i);
    out = (neg && (Number(fixed) !== 0) ? '-' : '') + i + (decimals && (f.length || fp.includes('.')) ? `.${f}` : (spec.includes('.') && !decimals ? '.' : ''));
    if (spec.endsWith('.') && !f.length) out = out.replace(/\.$/, '.');
  }
  const idx = p.indexOf(spec);
  let res = p.slice(0, idx) + out + expStr + p.slice(idx + spec.length).replace(/[eE][+-]0+/, '');
  return restore(res, lits);
}
function restore(s, lits) { return s.replace(/\u0001(\d+)\u0001/g, (m, i) => lits[+i]); }
function formatDatePattern(d, pat) {
  const p2 = (x) => String(x).padStart(2, '0');
  const ampm = /am\/pm|a\/p/i.test(pat);
  const hours = ampm ? (d.getHours() % 12 || 12) : d.getHours();
  const tokens = /(yyyy|yy|y|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|nn|n|ss|s|AM\/PM|am\/pm|A\/P|a\/p|q|w|ww|"[^"]*"|\\.|.)/g;
  const parts = [...pat.matchAll(tokens)].map((m) => m[0]);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    const prev = parts.slice(0, i).reverse().find((x) => /^[a-z]/i.test(x) && !/^[:\- /.,]$/.test(x));
    const next = parts.slice(i + 1).find((x) => /^[a-z]/i.test(x));
    const minuteCtx = (prev && /^h/i.test(prev)) || (next && /^s/i.test(next));
    switch (t.toLowerCase()) {
      case 'yyyy': out += d.getFullYear(); break;
      case 'yy': out += p2(d.getFullYear() % 100); break;
      case 'y': out += Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000); break;
      case 'mmmm': out += MONTHS[d.getMonth()]; break;
      case 'mmm': out += MONTHS[d.getMonth()].slice(0, 3); break;
      case 'mm': out += minuteCtx ? p2(d.getMinutes()) : p2(d.getMonth() + 1); break;
      case 'm': out += minuteCtx ? d.getMinutes() : d.getMonth() + 1; break;
      case 'dddd': out += DAYS[d.getDay()]; break;
      case 'ddd': out += DAYS[d.getDay()].slice(0, 3); break;
      case 'dd': out += p2(d.getDate()); break;
      case 'd': out += d.getDate(); break;
      case 'hh': out += p2(hours); break;
      case 'h': out += hours; break;
      case 'nn': out += p2(d.getMinutes()); break;
      case 'n': out += d.getMinutes(); break;
      case 'ss': out += p2(d.getSeconds()); break;
      case 's': out += d.getSeconds(); break;
      case 'am/pm': out += t === 'AM/PM' ? (d.getHours() < 12 ? 'AM' : 'PM') : (d.getHours() < 12 ? 'am' : 'pm'); break;
      case 'a/p': out += t === 'A/P' ? (d.getHours() < 12 ? 'A' : 'P') : (d.getHours() < 12 ? 'a' : 'p'); break;
      case 'q': out += Math.floor(d.getMonth() / 3) + 1; break;
      case 'w': out += d.getDay() + 1; break;
      default:
        if (t.startsWith('"')) out += t.slice(1, -1);
        else if (t.startsWith('\\')) out += t.slice(1);
        else out += t;
    }
  }
  return out;
}
const NAMED = {
  'general number': (n) => fmtNumber(n), currency: (n) => formatNumberPattern(n, '$#,##0.00;($#,##0.00)'), fixed: (n) => formatNumberPattern(n, '0.00'),
  standard: (n) => formatNumberPattern(n, '#,##0.00'), percent: (n) => formatNumberPattern(n, '0.00%'), scientific: (n) => formatNumberPattern(n, '0.00E+00'),
  'yes/no': (n) => (n ? 'Yes' : 'No'), 'true/false': (n) => (n ? 'True' : 'False'), 'on/off': (n) => (n ? 'On' : 'Off'),
};
const NAMED_DATE = {
  'general date': (d) => fmtDate(d), 'long date': (d) => formatDatePattern(d, 'dddd, mmmm d, yyyy'), 'medium date': (d) => formatDatePattern(d, 'dd-mmm-yy'),
  'short date': (d) => formatDatePattern(d, 'yyyy-mm-dd'), 'long time': (d) => formatDatePattern(d, 'h:nn:ss AM/PM'), 'medium time': (d) => formatDatePattern(d, 'hh:nn AM/PM'),
  'short time': (d) => formatDatePattern(d, 'hh:nn'),
};
export function basicFormat(v, pat) {
  if (v === null) return '';
  if (pat === undefined || pat === MISSING || pat === '') return toStr(v);
  const p = toStr(pat);
  const lower = p.toLowerCase();
  if (NAMED_DATE[lower]) return NAMED_DATE[lower](toDate(v));
  if (v instanceof Date || (typeof v === 'string' && numericString(v) === null && parseDate(v) && /[ymdhns]/i.test(p) && !/[0#]/.test(p))) return formatDatePattern(toDate(v), p);
  if (NAMED[lower]) return NAMED[lower](toNum(v));
  if (typeof v === 'string' && numericString(v) === null) {
    if (p.startsWith('>')) return v.toUpperCase();
    if (p.startsWith('<')) return v.toLowerCase();
    if (/@/.test(p)) { let i = 0; const chars = [...v]; const n = (p.match(/@/g) || []).length; const pad = Math.max(0, n - chars.length); return p.replace(/@/g, () => (i++ < pad ? ' ' : chars[i - 1 - pad] ?? '')); }
    return v;
  }
  if (/[0#]/.test(p) || /%/.test(p)) return formatNumberPattern(toNum(v), p);
  if (/[ymdhns]/i.test(p)) return formatDatePattern(toDate(v), p);
  return toStr(v);
}

// ───────────── Like ─────────────
export function likeToRegExp(pat, textCompare) {
  let re = '';
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i];
    if (c === '*') re += '[\\s\\S]*';
    else if (c === '?') re += '[\\s\\S]';
    else if (c === '#') re += '\\d';
    else if (c === '[') {
      const j = pat.indexOf(']', i + 1);
      if (j < 0) throw err(93 in ERR ? 93 : 5, 'Invalid pattern string');
      let body = pat.slice(i + 1, j);
      const neg = body.startsWith('!');
      if (neg) body = body.slice(1);
      re += `[${neg ? '^' : ''}${body.replace(/[\\\]^]/g, '\\$&')}]`;
      i = j;
    } else re += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, textCompare ? 'i' : '');
}

// ───────────── built-in functions ─────────────
const opt = (v) => v !== undefined && v !== MISSING;
const str = (v) => toStr(v);
const num = (v) => toNum(v);
const int = (v) => Math.trunc(toNum(v));
function needArgs(args, n, name) { for (let i = 0; i < n; i++) if (args[i] === MISSING || (args.length <= i)) throw err(449, name); }
function compareMode(v, ctx) { return opt(v) ? toNum(v) === 1 : !!ctx.compareText; }
function instr(args, ctx) {
  let start = 1, a, b, cmp;
  if (args.length >= 3 && (typeof args[0] === 'number' || (opt(args[0]) && numericString(args[0]) !== null && args.length >= 3 && typeof args[1] === 'string'))) { start = int(args[0]); a = args[1]; b = args[2]; cmp = args[3]; } else { a = args[0]; b = args[1]; cmp = args[2]; }
  if (a === null || b === null) return null;
  if (start < 1) throw err(5);
  let s1 = str(a), s2 = str(b);
  if (compareMode(cmp, ctx)) { s1 = s1.toLowerCase(); s2 = s2.toLowerCase(); }
  if (start > s1.length && s2 !== '') return 0;
  return s1.indexOf(s2, start - 1) + 1;
}
function dateAdd(interval, n, d) {
  const x = new Date(toDate(d).getTime());
  const k = Math.trunc(toNum(n));
  switch (str(interval).toLowerCase()) {
    case 'yyyy': x.setFullYear(x.getFullYear() + k); break;
    case 'q': x.setMonth(x.getMonth() + 3 * k); break;
    case 'm': x.setMonth(x.getMonth() + k); break;
    case 'y': case 'd': case 'w': x.setDate(x.getDate() + k); break;
    case 'ww': x.setDate(x.getDate() + 7 * k); break;
    case 'h': x.setHours(x.getHours() + k); break;
    case 'n': x.setMinutes(x.getMinutes() + k); break;
    case 's': x.setSeconds(x.getSeconds() + k); break;
    default: throw err(5, `interval "${str(interval)}"`);
  }
  return x;
}
function dateDiff(interval, d1, d2) {
  const a = toDate(d1), b = toDate(d2);
  const days = (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000;
  switch (str(interval).toLowerCase()) {
    case 'yyyy': return b.getFullYear() - a.getFullYear();
    case 'q': return (b.getFullYear() - a.getFullYear()) * 4 + Math.floor(b.getMonth() / 3) - Math.floor(a.getMonth() / 3);
    case 'm': return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
    case 'y': case 'd': return Math.round(days);
    case 'w': return Math.trunc(days / 7);
    case 'ww': return Math.floor((days + a.getDay()) / 7);
    case 'h': return Math.trunc((b - a) / 3600000);
    case 'n': return Math.trunc((b - a) / 60000);
    case 's': return Math.trunc((b - a) / 1000);
    default: throw err(5, `interval "${str(interval)}"`);
  }
}
let _seed = 0.5;
let _last = 0.5;
function rnd(arg) {
  if (opt(arg) && toNum(arg) === 0) return _last;
  if (opt(arg) && toNum(arg) < 0) { _seed = Math.abs(Math.sin(toNum(arg))) % 1; }
  _seed = (_seed * 9301 + 49297) % 233280 / 233280;
  _last = (Math.random() + _seed) % 1;
  return _last;
}
/** name (lower case) → (args[], ctx) → value. ctx: { host, compareText, interp }. */
export const BUILTINS = {
  len: (a) => (a[0] === null ? null : a[0] instanceof VArr ? (() => { throw err(13); })() : str(a[0]).length),
  left: (a) => (a[0] === null ? null : str(a[0]).slice(0, Math.max(0, int(a[1])))),
  right: (a) => { if (a[0] === null) return null; const s = str(a[0]); const n = int(a[1]); if (n < 0) throw err(5); return n ? s.slice(-n) : ''; },
  mid: (a) => { if (a[0] === null) return null; const s = str(a[0]); const st = int(a[1]); if (st < 1) throw err(5); return opt(a[2]) ? s.substr(st - 1, Math.max(0, int(a[2]))) : s.slice(st - 1); },
  instr: (a, ctx) => instr(a, ctx),
  instrrev: (a, ctx) => {
    if (a[0] === null || a[1] === null) return null;
    let s1 = str(a[0]), s2 = str(a[1]);
    const start = opt(a[2]) ? int(a[2]) : -1;
    if (compareMode(a[3], ctx)) { s1 = s1.toLowerCase(); s2 = s2.toLowerCase(); }
    return s1.lastIndexOf(s2, start === -1 ? s1.length : start - s2.length) + 1;
  },
  replace: (a, ctx) => {
    const s = str(a[0]), f = str(a[1]), r = str(a[2]);
    const start = opt(a[3]) ? int(a[3]) : 1;
    let count = opt(a[4]) ? int(a[4]) : -1;
    if (f === '') return s.slice(start - 1);
    const text = compareMode(a[5], ctx);
    const src = s.slice(start - 1);
    let out = '', i = 0;
    const hay = text ? src.toLowerCase() : src, needle = text ? f.toLowerCase() : f;
    while (count !== 0) {
      const j = hay.indexOf(needle, i);
      if (j < 0) break;
      out += src.slice(i, j) + r;
      i = j + f.length;
      if (count > 0) count--;
    }
    return out + src.slice(i);
  },
  ucase: (a) => (a[0] === null ? null : str(a[0]).toUpperCase()),
  lcase: (a) => (a[0] === null ? null : str(a[0]).toLowerCase()),
  trim: (a) => (a[0] === null ? null : str(a[0]).replace(/^ +| +$/g, '')),
  ltrim: (a) => (a[0] === null ? null : str(a[0]).replace(/^ +/, '')),
  rtrim: (a) => (a[0] === null ? null : str(a[0]).replace(/ +$/, '')),
  space: (a) => ' '.repeat(Math.max(0, int(a[0]))),
  string: (a) => { const c = typeof a[1] === 'number' ? String.fromCharCode(a[1]) : str(a[1])[0] || ''; return c.repeat(Math.max(0, int(a[0]))); },
  strreverse: (a) => [...str(a[0])].reverse().join(''),
  strcomp: (a, ctx) => { let x = str(a[0]), y = str(a[1]); if (compareMode(a[2], ctx)) { x = x.toLowerCase(); y = y.toLowerCase(); } return x < y ? -1 : x > y ? 1 : 0; },
  strconv: (a) => { const s = str(a[0]); const m = int(a[1]); return m === 1 ? s.toUpperCase() : m === 2 ? s.toLowerCase() : m === 3 ? s.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()) : s; },
  split: (a) => { const s = str(a[0]); const d = opt(a[1]) ? str(a[1]) : ' '; let parts = s === '' ? [] : d === '' ? [s] : s.split(d); if (opt(a[2]) && int(a[2]) > 0 && parts.length > int(a[2])) { const n = int(a[2]); parts = [...parts.slice(0, n - 1), parts.slice(n - 1).join(d)]; } return VArr.from(parts, 0); },
  join: (a) => { if (!(a[0] instanceof VArr)) throw err(13); return a[0].data.map((x) => toStr(x)).join(opt(a[1]) ? str(a[1]) : ' '); },
  asc: (a) => { const s = str(a[0]); if (!s) throw err(5); return s.charCodeAt(0); },
  ascw: (a) => { const s = str(a[0]); if (!s) throw err(5); return s.charCodeAt(0); },
  chr: (a) => String.fromCharCode(int(a[0])),
  chrw: (a) => String.fromCharCode(int(a[0])),
  cstr: (a) => str(a[0]),
  cint: (a) => toInt(a[0]),
  clng: (a) => toInt(a[0], -2147483648, 2147483647),
  clnglng: (a) => toInt(a[0], -9.2e18, 9.2e18),
  cbyte: (a) => toInt(a[0], 0, 255),
  cdbl: (a) => num(a[0]),
  csng: (a) => num(a[0]),
  ccur: (a) => Math.round(num(a[0]) * 10000) / 10000,
  cdec: (a) => num(a[0]),
  cbool: (a) => toBool(a[0]),
  cdate: (a) => toDate(a[0]),
  datevalue: (a) => { const d = toDate(a[0]); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); },
  timevalue: (a) => { const d = toDate(a[0]); return new Date(1899, 11, 30, d.getHours(), d.getMinutes(), d.getSeconds()); },
  cvar: (a) => a[0],
  val: (a) => { const m = /^\s*([+-]?(\d[\d ]*\.?\d*|\.\d+)([eE][+-]?\d+)?|&H[0-9A-F]+|&O[0-7]+)/i.exec(str(a[0])); if (!m) return 0; const t = m[1].replace(/ /g, ''); return /^&H/i.test(t) ? parseInt(t.slice(2), 16) : /^&O/i.test(t) ? parseInt(t.slice(2), 8) : Number(t); },
  str: (a) => { const n = num(a[0]); return (n >= 0 ? ' ' : '') + fmtNumber(n); },
  format: (a) => basicFormat(a[0], a[1]),
  formatnumber: (a) => { const d = opt(a[1]) ? int(a[1]) : 2; return formatNumberPattern(num(a[0]), `#,##0${d > 0 ? `.${'0'.repeat(d)}` : ''}`); },
  formatpercent: (a) => { const d = opt(a[1]) ? int(a[1]) : 2; return formatNumberPattern(num(a[0]), `0${d > 0 ? `.${'0'.repeat(d)}` : ''}%`); },
  formatcurrency: (a) => { const d = opt(a[1]) ? int(a[1]) : 2; return formatNumberPattern(num(a[0]), `$#,##0${d > 0 ? `.${'0'.repeat(d)}` : ''}`); },
  formatdatetime: (a) => { const f = opt(a[1]) ? int(a[1]) : 0; return [NAMED_DATE['general date'], NAMED_DATE['long date'], NAMED_DATE['short date'], NAMED_DATE['long time'], NAMED_DATE['short time']][f](toDate(a[0])); },
  hex: (a) => { let n = Math.round(num(a[0])); if (n < 0) n += n >= -32768 ? 0x10000 : 0x100000000; return n.toString(16).toUpperCase(); },
  oct: (a) => { let n = Math.round(num(a[0])); if (n < 0) n += n >= -32768 ? 0x10000 : 0x100000000; return n.toString(8); },
  abs: (a) => (a[0] === null ? null : Math.abs(num(a[0]))),
  sgn: (a) => Math.sign(num(a[0])),
  int: (a) => Math.floor(num(a[0])),
  fix: (a) => Math.trunc(num(a[0])),
  round: (a) => bankRound(num(a[0]), opt(a[1]) ? int(a[1]) : 0),
  sqr: (a) => { const n = num(a[0]); if (n < 0) throw err(5); return Math.sqrt(n); },
  exp: (a) => Math.exp(num(a[0])),
  log: (a) => { const n = num(a[0]); if (n <= 0) throw err(5); return Math.log(n); },
  sin: (a) => Math.sin(num(a[0])), cos: (a) => Math.cos(num(a[0])), tan: (a) => Math.tan(num(a[0])), atn: (a) => Math.atan(num(a[0])),
  rnd: (a) => rnd(a[0]),
  randomize: () => { _seed = (Date.now() % 1000) / 1000; },
  now: () => new Date(new Date().setMilliseconds(0)),
  date: () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); },
  time: () => { const d = new Date(); return new Date(1899, 11, 30, d.getHours(), d.getMinutes(), d.getSeconds()); },
  timer: () => { const d = new Date(); return (d - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 1000; },
  year: (a) => toDate(a[0]).getFullYear(), month: (a) => toDate(a[0]).getMonth() + 1, day: (a) => toDate(a[0]).getDate(),
  hour: (a) => toDate(a[0]).getHours(), minute: (a) => toDate(a[0]).getMinutes(), second: (a) => toDate(a[0]).getSeconds(),
  weekday: (a) => { const fd = opt(a[1]) ? int(a[1]) || 1 : 1; return ((toDate(a[0]).getDay() - (fd - 1) + 7) % 7) + 1; },
  weekdayname: (a) => { const fd = opt(a[2]) ? int(a[2]) || 1 : 1; const n = DAYS[(int(a[0]) - 1 + fd - 1) % 7]; return opt(a[1]) && toBool(a[1]) ? n.slice(0, 3) : n; },
  monthname: (a) => { const n = MONTHS[int(a[0]) - 1]; if (!n) throw err(5); return opt(a[1]) && toBool(a[1]) ? n.slice(0, 3) : n; },
  dateadd: (a) => dateAdd(a[0], a[1], a[2]),
  datediff: (a) => dateDiff(a[0], a[1], a[2]),
  datepart: (a) => { const d = toDate(a[1]); return ({ yyyy: d.getFullYear(), q: Math.floor(d.getMonth() / 3) + 1, m: d.getMonth() + 1, d: d.getDate(), w: d.getDay() + 1, h: d.getHours(), n: d.getMinutes(), s: d.getSeconds(), y: Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000) })[str(a[0]).toLowerCase()] ?? (() => { throw err(5); })(); },
  dateserial: (a) => new Date(int(a[0]), int(a[1]) - 1, int(a[2])),
  timeserial: (a) => new Date(1899, 11, 30, int(a[0]), int(a[1]), int(a[2])),
  isnumeric: (a) => typeof a[0] === 'number' || typeof a[0] === 'boolean' || (typeof a[0] === 'string' && numericString(a[0]) !== null) || a[0] === undefined,
  isdate: (a) => a[0] instanceof Date || (typeof a[0] === 'string' && !!parseDate(a[0])),
  isempty: (a) => a[0] === undefined,
  isnull: (a) => a[0] === null,
  isarray: (a) => a[0] instanceof VArr,
  isobject: (a) => isObj(a[0]) || a[0] === NOTHING,
  ismissing: (a) => a[0] === MISSING,
  iserror: () => false,
  typename: (a) => typeName(a[0]),
  vartype: (a) => varType(a[0]),
  lbound: (a) => { if (!(a[0] instanceof VArr)) throw err(13); const d = a[0].dims[(opt(a[1]) ? int(a[1]) : 1) - 1]; if (!d) throw err(9); return d.lb; },
  ubound: (a) => { if (!(a[0] instanceof VArr)) throw err(13); const d = a[0].dims[(opt(a[1]) ? int(a[1]) : 1) - 1]; if (!d) throw err(9); return d.ub; },
  array: (a) => VArr.from(a.map((x) => (x === MISSING ? undefined : x)), 0),
  iif: (a) => (toBool(a[0]) ? a[1] : a[2]),
  choose: (a) => { const i = int(a[0]); return i >= 1 && i < a.length ? a[i] : null; },
  switch: (a) => { for (let i = 0; i + 1 < a.length; i += 2) if (toBool(a[i])) return a[i + 1]; return null; },
  nz: (a) => (a[0] === null || a[0] === undefined ? (opt(a[1]) ? a[1] : '') : a[0]),
  rgb: (a) => (Math.max(0, Math.min(255, int(a[0])))) + (Math.max(0, Math.min(255, int(a[1]))) << 8) + (Math.max(0, Math.min(255, int(a[2]))) << 16),
  qbcolor: (a) => [0x000000, 0x800000, 0x008000, 0x808000, 0x000080, 0x800080, 0x008080, 0xC0C0C0, 0x808080, 0xFF0000, 0x00FF00, 0xFFFF00, 0x0000FF, 0xFF00FF, 0x00FFFF, 0xFFFFFF][int(a[0]) & 15],
  doevents: () => 0,
  environ: () => '',   // no system access in the sandbox
  createobject: (a) => {
    const n = str(a[0]).toLowerCase();
    if (n === 'scripting.dictionary') return new Dictionary();
    if (n === 'vbscript.regexp') return new RegExpObj();
    throw err(429, `CreateObject("${str(a[0])}") is not allowed: macros run in a sandbox without system access (only Scripting.Dictionary and VBScript.RegExp)`);
  },
  getobject: () => { throw err(429, 'GetObject is not allowed in the macro sandbox'); },
  shell: () => { throw err(5, 'Shell is not allowed: macros run in a sandbox without system access'); },
  dir: () => { throw err(5, 'Dir is not allowed: macros run in a sandbox without file access'); },
  curdir: () => '',
  filelen: () => { throw err(5, 'File access is not allowed in macros'); },
  msgbox: (a, ctx) => ctx.host.msgBox(opt(a[0]) ? toStr(a[0]) : '', opt(a[1]) ? int(a[1]) : 0, opt(a[2]) ? toStr(a[2]) : ''),
  inputbox: (a, ctx) => ctx.host.inputBox(opt(a[0]) ? toStr(a[0]) : '', opt(a[1]) ? toStr(a[1]) : '', opt(a[2]) ? toStr(a[2]) : ''),
};
BUILTINS.left$ = BUILTINS.left;
/** Built-ins that may be called without parentheses / arguments in an expression. */
export const ZERO_ARG = new Set(['now', 'date', 'time', 'timer', 'rnd', 'randomize', 'doevents', 'curdir']);
/** Minimum argument counts (Argument not optional). */
export const MIN_ARGS = { len: 1, left: 2, right: 2, mid: 2, instr: 2, instrrev: 2, replace: 3, ucase: 1, lcase: 1, trim: 1, ltrim: 1, rtrim: 1, space: 1, string: 2, split: 1, join: 1, asc: 1, chr: 1, cstr: 1, cint: 1, clng: 1, cdbl: 1, csng: 1, cbool: 1, cdate: 1, val: 1, format: 1, abs: 1, int: 1, fix: 1, round: 1, sqr: 1, year: 1, month: 1, day: 1, hour: 1, minute: 1, second: 1, dateadd: 3, datediff: 3, dateserial: 3, timeserial: 3, rgb: 3, iif: 3, lbound: 1, ubound: 1, msgbox: 1, inputbox: 1, createobject: 1, typename: 1, vartype: 1, strcomp: 2, weekday: 1, monthname: 1, hex: 1, oct: 1 };
export { needArgs };

export const VB_CONSTANTS = {
  vbcrlf: '\r\n', vbnewline: '\r\n', vbcr: '\r', vblf: '\n', vbtab: '\t', vbnullstring: '', vbnullchar: '\0', vbback: '\b', vbformfeed: '\f', vbverticaltab: '\v',
  vbokonly: 0, vbokcancel: 1, vbabortretryignore: 2, vbyesnocancel: 3, vbyesno: 4, vbretrycancel: 5,
  vbcritical: 16, vbquestion: 32, vbexclamation: 48, vbinformation: 64, vbdefaultbutton1: 0, vbdefaultbutton2: 256, vbdefaultbutton3: 512, vbapplicationmodal: 0, vbsystemmodal: 4096, vbmsgboxsetforeground: 65536,
  vbok: 1, vbcancel: 2, vbabort: 3, vbretry: 4, vbignore: 5, vbyes: 6, vbno: 7,
  vbtrue: -1, vbfalse: 0, vbusedefault: -2, vbbinarycompare: 0, vbtextcompare: 1,
  vbblack: 0x000000, vbred: 0x0000FF, vbgreen: 0x00FF00, vbyellow: 0x00FFFF, vbblue: 0xFF0000, vbmagenta: 0xFF00FF, vbcyan: 0xFFFF00, vbwhite: 0xFFFFFF,
  vbsunday: 1, vbmonday: 2, vbtuesday: 3, vbwednesday: 4, vbthursday: 5, vbfriday: 6, vbsaturday: 7,
  vbuppercase: 1, vblowercase: 2, vbpropercase: 3,
  vbempty: 0, vbnull: 1, vbinteger: 2, vblong: 3, vbsingle: 4, vbdouble: 5, vbcurrency: 6, vbdate: 7, vbstring: 8, vbobject: 9, vberror: 10, vbboolean: 11, vbvariant: 12, vbarray: 8192,
  vbgeneraldate: 0, vblongdate: 1, vbshortdate: 2, vblongtime: 3, vbshorttime: 4,
};
