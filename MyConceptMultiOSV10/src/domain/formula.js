// Formula properties: a small expression language in the spirit of Notion formulas.
//
//   prop("Price") * prop("Qty")                    numbers, + - * / % ^, comparisons == != > < >= <=
//   if(prop("Done"), "✅", "⏳")                   and / or / not (also && || !), cond ? a : b
//   concat(prop("Name"), " - ", format(prop("No")))  strings, + also joins strings
//   dateBetween(prop("Due"), now(), "days")        dates: now() today() dateAdd dateSubtract formatDate …
//   prop("Tags").length()                          method calls: x.f(a) is f(x, a)
//   let(x, 2, x * x)  ·  [1, 2, 3].sum()           lists, let
//
// parseFormula() turns the text into a tree once; evaluate() runs it for one row with a prop() reader.

export class FormulaError extends Error {
  constructor(message, at = null) {
    super(message);
    this.at = at;
  }
}

// ───────────────────────── tokens

const OPERATORS = ['==', '!=', '>=', '<=', '&&', '||', '>', '<', '+', '-', '*', '/', '%', '^', '!', '?', ':', '(', ')', ',', '.', '[', ']'];

function tokenize(text) {
  const tokens = [];
  let i = 0;
  const source = String(text ?? '');
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'" || c === '“' || c === '”') {
      const close = c === '“' ? '”' : c;
      let j = i + 1;
      let value = '';
      while (j < source.length && source[j] !== close && !(close === '”' && source[j] === '"')) {
        if (source[j] === '\\' && j + 1 < source.length) { const n = source[j + 1]; value += n === 'n' ? '\n' : n === 't' ? '\t' : n; j += 2; continue; }
        value += source[j++];
      }
      if (j >= source.length) throw new FormulaError('formula.unclosedString', i);
      tokens.push({ type: 'str', value, at: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const match = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(source.slice(i));
      tokens.push({ type: 'num', value: Number(match[0]), at: i });
      i += match[0].length;
      continue;
    }
    if (/[\p{L}_$]/u.test(c)) {
      const match = /^[\p{L}\p{N}_$]+/u.exec(source.slice(i));
      tokens.push({ type: 'id', value: match[0], at: i });
      i += match[0].length;
      continue;
    }
    const op = OPERATORS.find((candidate) => source.startsWith(candidate, i));
    if (!op) throw new FormulaError('formula.unexpected', i);
    tokens.push({ type: 'op', value: op, at: i });
    i += op.length;
  }
  tokens.push({ type: 'end', at: source.length });
  return tokens;
}

// ───────────────────────── parser (precedence climbing)

const BINARY = {
  '?': 1, '||': 2, or: 2, '&&': 3, and: 3, '==': 4, '!=': 4, '>': 5, '<': 5, '>=': 5, '<=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '^': 9,
};

export function parseFormula(text) {
  const tokens = tokenize(text);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const expectOp = (value) => {
    const token = next();
    if (token.type !== 'op' || token.value !== value) throw new FormulaError('formula.expected', token.at);
    return token;
  };
  const opOf = (token) => (token.type === 'op' ? token.value : token.type === 'id' && (token.value === 'and' || token.value === 'or') ? token.value : null);

  function primary() {
    const token = next();
    if (token.type === 'num') return { kind: 'lit', value: token.value };
    if (token.type === 'str') return { kind: 'lit', value: token.value };
    if (token.type === 'op' && token.value === '(') {
      const inner = expression(0);
      expectOp(')');
      return inner;
    }
    if (token.type === 'op' && token.value === '[') {
      const items = [];
      if (!(peek().type === 'op' && peek().value === ']')) {
        do items.push(expression(0)); while (peek().type === 'op' && peek().value === ',' && next());
      }
      expectOp(']');
      return { kind: 'list', items };
    }
    if (token.type === 'op' && (token.value === '-' || token.value === '!')) return { kind: 'unary', op: token.value, arg: unary() };
    if (token.type === 'id') {
      if (token.value === 'not') return { kind: 'unary', op: '!', arg: unary() };
      if (token.value === 'true' || token.value === 'false') return { kind: 'lit', value: token.value === 'true' };
      if (peek().type === 'op' && peek().value === '(') {
        next();
        const args = [];
        if (!(peek().type === 'op' && peek().value === ')')) {
          do args.push(expression(0)); while (peek().type === 'op' && peek().value === ',' && next());
        }
        expectOp(')');
        return { kind: 'call', name: token.value, args, at: token.at };
      }
      return { kind: 'var', name: token.value, at: token.at };
    }
    throw new FormulaError(token.type === 'end' ? 'formula.incomplete' : 'formula.unexpected', token.at);
  }

  function postfix(node) {
    for (;;) {
      const token = peek();
      if (token.type === 'op' && token.value === '.') {
        next();
        const name = next();
        if (name.type !== 'id') throw new FormulaError('formula.expected', name.at);
        const args = [node];
        if (peek().type === 'op' && peek().value === '(') {
          next();
          if (!(peek().type === 'op' && peek().value === ')')) {
            do args.push(expression(0)); while (peek().type === 'op' && peek().value === ',' && next());
          }
          expectOp(')');
        }
        node = { kind: 'call', name: name.value, args, at: name.at };
        continue;
      }
      return node;
    }
  }

  function unary() {
    return postfix(primary());
  }

  function expression(minPrec) {
    let left = unary();
    for (;;) {
      const token = peek();
      const op = opOf(token);
      const prec = op ? BINARY[op] : undefined;
      if (prec == null || prec < minPrec) return left;
      next();
      if (op === '?') {
        const then = expression(0);
        expectOp(':');
        const otherwise = expression(prec);
        left = { kind: 'call', name: 'if', args: [left, then, otherwise] };
        continue;
      }
      // ^ is right-associative.
      const right = expression(op === '^' ? prec : prec + 1);
      left = { kind: 'binary', op: op === 'and' ? '&&' : op === 'or' ? '||' : op, left, right };
    }
  }

  const tree = expression(0);
  if (peek().type !== 'end') throw new FormulaError('formula.unexpected', peek().at);
  return tree;
}

// ───────────────────────── values

const isDate = (value) => value instanceof Date;
const isList = Array.isArray;

export function toText(value) {
  if (value == null) return '';
  if (isDate(value)) return formatDateValue(value);
  if (value && typeof value === 'object' && value.range) return `${formatDateValue(value.start)} → ${formatDateValue(value.end)}`;
  if (isList(value)) return value.map(toText).join(', ');
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e10) / 1e10);
  return String(value);
}

function formatDateValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return date.getHours() || date.getMinutes() ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}` : day;
}

const toNumber = (value) => {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (isDate(value)) return value.getTime();
  if (value == null || value === '') return 0;
  const number = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number) ? number : NaN;
};

const truthy = (value) => (isList(value) ? value.length > 0 : Boolean(value) && value !== '0');
const isEmptyValue = (value) => value == null || value === '' || (isList(value) && value.length === 0) || (typeof value === 'number' && Number.isNaN(value));

function equals(a, b) {
  if (isDate(a) && isDate(b)) return a.getTime() === b.getTime();
  if (isList(a) && isList(b)) return a.length === b.length && a.every((x, i) => equals(x, b[i]));
  if (typeof a === 'number' || typeof b === 'number') return toNumber(a) === toNumber(b);
  return toText(a) === toText(b);
}

function compare(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b);
  return toNumber(a) - toNumber(b);
}

const UNITS = { years: 'y', year: 'y', y: 'y', quarters: 'q', quarter: 'q', months: 'M', month: 'M', M: 'M', weeks: 'w', week: 'w', w: 'w', days: 'd', day: 'd', d: 'd', hours: 'h', hour: 'h', h: 'h', minutes: 'm', minute: 'm', m: 'm', seconds: 's', second: 's', s: 's', millis: 'ms', ms: 'ms' };

function dateAdd(date, amount, unit) {
  if (!isDate(date)) return null;
  const d = new Date(date.getTime());
  const n = toNumber(amount);
  switch (UNITS[unit] ?? 'd') {
    case 'y': d.setFullYear(d.getFullYear() + n); break;
    case 'q': d.setMonth(d.getMonth() + 3 * n); break;
    case 'M': d.setMonth(d.getMonth() + n); break;
    case 'w': d.setDate(d.getDate() + 7 * n); break;
    case 'd': d.setDate(d.getDate() + n); break;
    case 'h': d.setHours(d.getHours() + n); break;
    case 'm': d.setMinutes(d.getMinutes() + n); break;
    case 's': d.setSeconds(d.getSeconds() + n); break;
    default: d.setTime(d.getTime() + n);
  }
  return d;
}

function dateBetween(a, b, unit) {
  if (!isDate(a) || !isDate(b)) return null;
  const ms = a.getTime() - b.getTime();
  switch (UNITS[unit] ?? 'd') {
    case 'y': return Math.trunc(monthDiff(a, b) / 12);
    case 'q': return Math.trunc(monthDiff(a, b) / 3);
    case 'M': return monthDiff(a, b);
    case 'w': return Math.trunc(ms / (7 * 86400000));
    case 'd': return Math.trunc(Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / 86400000));
    case 'h': return Math.trunc(ms / 3600000);
    case 'm': return Math.trunc(ms / 60000);
    case 's': return Math.trunc(ms / 1000);
    default: return ms;
  }
}

function monthDiff(a, b) {
  let months = (a.getFullYear() - b.getFullYear()) * 12 + (a.getMonth() - b.getMonth());
  if (months > 0 && a.getDate() < b.getDate()) months--;
  if (months < 0 && a.getDate() > b.getDate()) months++;
  return months;
}

function formatDateWith(date, pattern = 'YYYY-MM-DD') {
  if (!isDate(date)) return '';
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const tokens = {
    YYYY: () => String(date.getFullYear()), YY: () => pad(date.getFullYear() % 100), MMMM: () => months[date.getMonth()], MMM: () => months[date.getMonth()].slice(0, 3),
    MM: () => pad(date.getMonth() + 1), M: () => String(date.getMonth() + 1), DD: () => pad(date.getDate()), D: () => String(date.getDate()),
    dddd: () => days[date.getDay()], ddd: () => days[date.getDay()].slice(0, 3), HH: () => pad(date.getHours()), H: () => String(date.getHours()),
    hh: () => pad(date.getHours() % 12 || 12), h: () => String(date.getHours() % 12 || 12), mm: () => pad(date.getMinutes()), ss: () => pad(date.getSeconds()), A: () => (date.getHours() < 12 ? 'AM' : 'PM'),
  };
  return String(pattern).replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|ss|A/g, (token) => tokens[token]());
}

function toDate(value) {
  if (isDate(value)) return value;
  if (typeof value === 'number') return new Date(value);
  if (value && typeof value === 'object' && value.start) return toDate(value.start);
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(String(value ?? ''));
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0));
}

const num = (fn) => (...args) => fn(...args.map(toNumber));
const flat = (args) => args.flatMap((value) => (isList(value) ? value : [value]));
const numbers = (args) => flat(args).map(toNumber).filter((n) => Number.isFinite(n));

/** The functions formulas can call (also offered in the formula editor). */
export const FUNCTIONS = {
  // logic
  if: { lazy: true, fn: (ev, cond, a, b) => (truthy(ev(cond)) ? ev(a) : b ? ev(b) : null) },
  ifs: { lazy: true, fn: (ev, ...args) => { for (let i = 0; i + 1 < args.length; i += 2) if (truthy(ev(args[i]))) return ev(args[i + 1]); return args.length % 2 ? ev(args.at(-1)) : null; } },
  and: { fn: (...args) => args.every(truthy) },
  or: { fn: (...args) => args.some(truthy) },
  not: { fn: (value) => !truthy(value) },
  empty: { fn: (value) => isEmptyValue(value) },
  equal: { fn: (a, b) => equals(a, b) },
  unequal: { fn: (a, b) => !equals(a, b) },
  // text
  length: { fn: (value) => (isList(value) ? value.length : toText(value).length) },
  concat: { fn: (...args) => (args.every(isList) && args.length ? args.flat() : args.map(toText).join('')) },
  join: { fn: (list, separator = '') => (isList(list) ? list.map(toText).join(toText(separator)) : toText(list)) },
  contains: { fn: (value, part) => (isList(value) ? value.some((x) => equals(x, part)) : toText(value).includes(toText(part))) },
  test: { fn: (value, pattern) => { try { return new RegExp(toText(pattern)).test(toText(value)); } catch { return false; } } },
  match: { fn: (value, pattern) => { try { return toText(value).match(new RegExp(toText(pattern), 'g')) ?? []; } catch { return []; } } },
  replace: { fn: (value, pattern, replacement = '') => { try { return toText(value).replace(new RegExp(toText(pattern)), toText(replacement)); } catch { return toText(value); } } },
  replaceAll: { fn: (value, pattern, replacement = '') => { try { return toText(value).replace(new RegExp(toText(pattern), 'g'), toText(replacement)); } catch { return toText(value); } } },
  lower: { fn: (value) => toText(value).toLowerCase() },
  upper: { fn: (value) => toText(value).toUpperCase() },
  trim: { fn: (value) => toText(value).trim() },
  repeat: { fn: (value, times) => toText(value).repeat(Math.max(0, Math.min(1000, toNumber(times) || 0))) },
  substring: { fn: (value, start, end) => toText(value).substring(toNumber(start), end == null ? undefined : toNumber(end)) },
  slice: { fn: (value, start, end) => (isList(value) ? value.slice(toNumber(start), end == null ? undefined : toNumber(end)) : toText(value).slice(toNumber(start), end == null ? undefined : toNumber(end))) },
  split: { fn: (value, separator = ',') => toText(value).split(toText(separator)) },
  format: { fn: (value) => toText(value) },
  toNumber: { fn: (value) => { const n = toNumber(value); return Number.isFinite(n) ? n : null; } },
  link: { fn: (label, url) => `${toText(label)} (${toText(url)})` },
  style: { fn: (value) => toText(value) },
  // numbers
  add: { fn: num((a, b) => a + b) }, subtract: { fn: num((a, b) => a - b) }, multiply: { fn: num((a, b) => a * b) }, divide: { fn: num((a, b) => (b === 0 ? null : a / b)) },
  mod: { fn: num((a, b) => a % b) }, pow: { fn: num((a, b) => a ** b) },
  abs: { fn: num(Math.abs) }, sqrt: { fn: num(Math.sqrt) }, cbrt: { fn: num(Math.cbrt) }, exp: { fn: num(Math.exp) }, ln: { fn: num(Math.log) }, log10: { fn: num(Math.log10) }, log2: { fn: num(Math.log2) },
  sign: { fn: num(Math.sign) }, ceil: { fn: num(Math.ceil) }, floor: { fn: num(Math.floor) },
  round: { fn: (value, places = 0) => { const p = 10 ** toNumber(places); return Math.round(toNumber(value) * p) / p; } },
  min: { fn: (...args) => { const list = numbers(args); return list.length ? Math.min(...list) : null; } },
  max: { fn: (...args) => { const list = numbers(args); return list.length ? Math.max(...list) : null; } },
  sum: { fn: (...args) => numbers(args).reduce((a, b) => a + b, 0) },
  mean: { fn: (...args) => { const list = numbers(args); return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null; } },
  median: { fn: (...args) => { const list = numbers(args).sort((a, b) => a - b); if (!list.length) return null; const m = Math.floor(list.length / 2); return list.length % 2 ? list[m] : (list[m - 1] + list[m]) / 2; } },
  pi: { fn: () => Math.PI }, e: { fn: () => Math.E },
  // lists
  at: { fn: (list, index) => (isList(list) ? list.at(toNumber(index)) ?? null : null) },
  first: { fn: (list) => (isList(list) ? list[0] ?? null : list) },
  last: { fn: (list) => (isList(list) ? list.at(-1) ?? null : list) },
  sort: { fn: (list) => (isList(list) ? [...list].sort(compare) : list) },
  reverse: { fn: (list) => (isList(list) ? [...list].reverse() : toText(list).split('').reverse().join('')) },
  unique: { fn: (list) => (isList(list) ? list.filter((x, i) => list.findIndex((y) => equals(x, y)) === i) : list) },
  includes: { fn: (list, value) => (isList(list) ? list.some((x) => equals(x, value)) : toText(list).includes(toText(value))) },
  count: { fn: (list) => (isList(list) ? list.length : isEmptyValue(list) ? 0 : 1) },
  // dates
  now: { fn: () => new Date() },
  today: { fn: () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); } },
  date: { fn: (value) => (isDate(value) ? value.getDate() : toDate(value)?.getDate() ?? null) },
  day: { fn: (value) => toDate(value)?.getDay() ?? null },
  week: { fn: (value) => { const d = toDate(value); if (!d) return null; const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 86400000 + 1) / 7); } },
  month: { fn: (value) => { const d = toDate(value); return d ? d.getMonth() + 1 : null; } },
  year: { fn: (value) => toDate(value)?.getFullYear() ?? null },
  hour: { fn: (value) => toDate(value)?.getHours() ?? null },
  minute: { fn: (value) => toDate(value)?.getMinutes() ?? null },
  dateAdd: { fn: (value, amount, unit = 'days') => dateAdd(toDate(value), amount, toText(unit)) },
  dateSubtract: { fn: (value, amount, unit = 'days') => dateAdd(toDate(value), -toNumber(amount), toText(unit)) },
  dateBetween: { fn: (a, b, unit = 'days') => dateBetween(toDate(a), toDate(b), toText(unit)) },
  formatDate: { fn: (value, pattern) => formatDateWith(toDate(value), pattern == null ? 'YYYY-MM-DD' : toText(pattern)) },
  parseDate: { fn: (value) => toDate(value) },
  timestamp: { fn: (value) => toDate(value)?.getTime() ?? null },
  fromTimestamp: { fn: (value) => new Date(toNumber(value)) },
  dateStart: { fn: (value) => (value && typeof value === 'object' && value.range ? value.start : toDate(value)) },
  dateEnd: { fn: (value) => (value && typeof value === 'object' && value.range ? value.end : value && typeof value === 'object' && value.end ? toDate(value.end) : toDate(value)) },
  // Formula 2.0 additions
  dateRange: { fn: (start, end) => { const a = toDate(start); const b = toDate(end); return a ? { start: a, end: b ?? a, range: true } : null; } },
  flat: { fn: (list) => (isList(list) ? list.flat(Infinity) : list) },
  padStart: { fn: (value, length, pad = ' ') => toText(value).padStart(toNumber(length) || 0, toText(pad) || ' ') },
  padEnd: { fn: (value, length, pad = ' ') => toText(value).padEnd(toNumber(length) || 0, toText(pad) || ' ') },
  unstyle: { fn: (value) => toText(value) },
  name: { fn: (value) => (isList(value) ? value.map(toText) : toText(value)) },
  email: { fn: (value) => (isList(value) ? value.map((v) => (v && typeof v === 'object' ? v.email ?? '' : '')) : '') },
  formatNumber: { fn: (value, places) => { const n = toNumber(value); return Number.isFinite(n) ? n.toLocaleString('en-US', places == null ? {} : { minimumFractionDigits: toNumber(places), maximumFractionDigits: toNumber(places) }) : ''; } },
  // id / meta
  id: { fn: () => '' },
};

/**
 * Runs a parsed formula. `prop(name)` reads a property of the row (null when there is none: the
 * formula still runs, as Notion does with an empty value).
 */
export function evaluate(tree, { prop = () => null, id = '' } = {}) {
  const ctx = { id };
  const scope = new Map();
  let steps = 0;
  const ev = (node) => {
    if (++steps > 200000) throw new FormulaError('formula.tooLong');
    switch (node.kind) {
      case 'lit': return node.value;
      case 'list': return node.items.map(ev);
      case 'var': {
        if (scope.has(node.name)) return scope.get(node.name);
        if (FUNCTIONS[node.name] && !FUNCTIONS[node.name].lazy && FUNCTIONS[node.name].fn.length === 0) return FUNCTIONS[node.name].fn();
        throw new FormulaError('formula.unknownName', node.at);
      }
      case 'unary': {
        const value = ev(node.arg);
        return node.op === '-' ? -toNumber(value) : !truthy(value);
      }
      case 'binary': {
        if (node.op === '&&') return truthy(ev(node.left)) && truthy(ev(node.right));
        if (node.op === '||') return truthy(ev(node.left)) || truthy(ev(node.right));
        const a = ev(node.left);
        const b = ev(node.right);
        switch (node.op) {
          case '+':
            if (typeof a === 'string' || typeof b === 'string') return toText(a) + toText(b);
            if (isList(a) && isList(b)) return [...a, ...b];
            return toNumber(a) + toNumber(b);
          case '-': return isDate(a) && isDate(b) ? a.getTime() - b.getTime() : toNumber(a) - toNumber(b);
          case '*': return toNumber(a) * toNumber(b);
          case '/': return toNumber(b) === 0 ? null : toNumber(a) / toNumber(b);
          case '%': return toNumber(a) % toNumber(b);
          case '^': return toNumber(a) ** toNumber(b);
          case '==': return equals(a, b);
          case '!=': return !equals(a, b);
          case '>': return compare(a, b) > 0;
          case '<': return compare(a, b) < 0;
          case '>=': return compare(a, b) >= 0;
          case '<=': return compare(a, b) <= 0;
          default: throw new FormulaError('formula.unexpected');
        }
      }
      case 'call': {
        if (node.name === 'prop') {
          const name = toText(ev(node.args[0]));
          return prop(name);
        }
        if (node.name === 'let' || node.name === 'lets') {
          // let(name, value, body) · lets(n1, v1, n2, v2, …, body)
          const args = node.args;
          const saved = [];
          for (let i = 0; i + 1 < args.length - 1; i += 2) {
            const name = args[i].kind === 'var' ? args[i].name : toText(ev(args[i]));
            saved.push([name, scope.get(name), scope.has(name)]);
            scope.set(name, ev(args[i + 1]));
          }
          const result = ev(args.at(-1));
          for (const [name, value, had] of saved.reverse()) { if (had) scope.set(name, value); else scope.delete(name); }
          return result;
        }
        if (['map', 'filter', 'find', 'findIndex', 'some', 'every'].includes(node.name)) {
          const list = ev(node.args[0]);
          if (!isList(list)) return null;
          const body = node.args[1];
          const run = (item, index) => {
            const had = [scope.has('current'), scope.get('current'), scope.has('index'), scope.get('index')];
            scope.set('current', item);
            scope.set('index', index);
            const value = ev(body);
            if (had[0]) scope.set('current', had[1]); else scope.delete('current');
            if (had[2]) scope.set('index', had[3]); else scope.delete('index');
            return value;
          };
          if (node.name === 'map') return list.map(run);
          if (node.name === 'filter') return list.filter((x, i) => truthy(run(x, i)));
          if (node.name === 'find') return list.find((x, i) => truthy(run(x, i))) ?? null;
          if (node.name === 'findIndex') return list.findIndex((x, i) => truthy(run(x, i)));
          if (node.name === 'some') return list.some((x, i) => truthy(run(x, i)));
          return list.every((x, i) => truthy(run(x, i)));
        }
        const def = FUNCTIONS[node.name];
        if (!def) throw new FormulaError('formula.unknownFunction', node.at);
        if (def.lazy) return def.fn(ev, ...node.args);
        if (node.name === 'id') return ctx.id;
        return def.fn(...node.args.map(ev));
      }
      default: throw new FormulaError('formula.unexpected');
    }
  };
  return ev(tree);
}

/** Parses and runs in one go; errors come back as { error } instead of throwing. */
export function runFormula(expression, context) {
  if (!String(expression ?? '').trim()) return { value: null };
  try {
    return { value: evaluate(parseFormula(expression), context) };
  } catch (error) {
    return { error: error instanceof FormulaError ? error.message : 'formula.error', value: null };
  }
}

/** The kind of a formula result, for sorting, filtering and showing it. */
export function valueKind(value) {
  if (value == null) return 'empty';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'checkbox';
  if (isDate(value)) return 'date';
  if (isList(value)) return 'list';
  return 'text';
}

/** The property names a formula reads (prop("…")), for renaming properties. */
export function propNames(expression) {
  return [...String(expression ?? '').matchAll(/prop\(\s*["“']([^"”']+)["”']\s*\)/g)].map((m) => m[1]);
}

/** The formula with prop("old") renamed to prop("new"). */
export function renameProp(expression, from, to) {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(expression ?? '').replace(new RegExp(`prop\\(\\s*(["“'])${escaped}(["”'])\\s*\\)`, 'g'), `prop("${to.replace(/"/g, '\\"')}")`);
}
