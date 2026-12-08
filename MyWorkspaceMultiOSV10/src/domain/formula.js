// Formulas for database properties: a small expression language, parsed here and never handed to eval.
//
//   prop("Price") * prop("Count")            another property of the same record, by name
//   if(prop("Done"), "✓", "")                 if(condition, then, else)
//   "Due " + formatDate(prop("Due"))           + joins text when either side is text
//   dateBetween(prop("End"), prop("Start"), "days")
//
// Values are numbers, text, true/false, dates ("YYYY-MM-DD") and lists; an empty property is "" (or 0 in sums).
// Operators: + - * / % ^, == != < <= > >=, and or not (also && || !), parentheses, unary minus.

const FUNCTIONS = {
  if: (c, a, b) => (truthy(c) ? a : b),
  concat: (...items) => items.map(text).join(''),
  join: (list, sep = ', ') => asList(list).map(text).join(text(sep)),
  length: (value) => (Array.isArray(value) ? value.length : text(value).length),
  contains: (value, part) => (Array.isArray(value) ? value.map(text).includes(text(part)) : text(value).toLowerCase().includes(text(part).toLowerCase())),
  lower: (value) => text(value).toLowerCase(),
  upper: (value) => text(value).toUpperCase(),
  trim: (value) => text(value).trim(),
  replace: (value, from, to) => text(value).split(text(from)).join(text(to)),
  slice: (value, start, end) => text(value).slice(number(start), end === undefined ? undefined : number(end)),
  empty: (value) => isEmpty(value),
  toNumber: (value) => number(value),
  format: (value) => text(value),
  round: (value, digits = 0) => { const f = 10 ** number(digits); return Math.round(number(value) * f) / f; },
  floor: (value) => Math.floor(number(value)),
  ceil: (value) => Math.ceil(number(value)),
  abs: (value) => Math.abs(number(value)),
  sqrt: (value) => Math.sqrt(number(value)),
  pow: (a, b) => number(a) ** number(b),
  min: (...items) => Math.min(...items.flatMap(asList).map(number)),
  max: (...items) => Math.max(...items.flatMap(asList).map(number)),
  sum: (...items) => items.flatMap(asList).reduce((total, item) => total + number(item), 0),
  average: (...items) => { const list = items.flatMap(asList); return list.length ? list.reduce((t, i) => t + number(i), 0) / list.length : 0; },
  now: () => dayText(Date.now()),
  today: () => dayText(Date.now()),
  dateAdd: (date, amount, unit = 'days') => shiftDate(date, number(amount), text(unit)),
  dateSubtract: (date, amount, unit = 'days') => shiftDate(date, -number(amount), text(unit)),
  dateBetween: (a, b, unit = 'days') => between(a, b, text(unit)),
  formatDate: (date) => text(date),
  year: (date) => (validDay(date) ? Number(text(date).slice(0, 4)) : ''),
  month: (date) => (validDay(date) ? Number(text(date).slice(5, 7)) : ''),
  day: (date) => (validDay(date) ? Number(text(date).slice(8, 10)) : ''),
};

/** The names of the functions, for the property dialog's help line. */
export const FORMULA_FUNCTIONS = Object.keys(FUNCTIONS);

export function truthy(value) {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value) && value !== '0' && value !== 'false';
}

export function isEmpty(value) {
  return value === '' || value === null || value === undefined || (Array.isArray(value) && !value.length);
}

function text(value) {
  if (Array.isArray(value)) return value.map(text).join(', ');
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(Math.round(value * 1e10) / 1e10) : '';
  return value === null || value === undefined ? '' : String(value);
}

function number(value) {
  if (typeof value === 'number') return value;
  if (value === true) return 1;
  if (value === false || value === '' || value === null || value === undefined) return 0;
  const n = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

const asList = (value) => (Array.isArray(value) ? value : [value]);
const validDay = (value) => /^\d{4}-\d{2}-\d{2}/.test(text(value));
const dayText = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (value) => Date.parse(`${text(value).slice(0, 10)}T00:00:00Z`);

function shiftDate(date, amount, unit) {
  if (!validDay(date)) return '';
  const d = new Date(dayMs(date));
  if (/^month/.test(unit)) d.setUTCMonth(d.getUTCMonth() + amount);
  else if (/^year/.test(unit)) d.setUTCFullYear(d.getUTCFullYear() + amount);
  else d.setUTCDate(d.getUTCDate() + amount * (/^week/.test(unit) ? 7 : 1));
  return dayText(d.getTime());
}

function between(a, b, unit) {
  if (!validDay(a) || !validDay(b)) return '';
  const days = Math.round((dayMs(a) - dayMs(b)) / 86400000);
  if (/^week/.test(unit)) return Math.trunc(days / 7);
  if (/^month/.test(unit)) return Math.trunc(days / 30.4375);
  if (/^year/.test(unit)) return Math.trunc(days / 365.25);
  return days;
}

// ── Reading a formula ──

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|([A-Za-z_][A-Za-z0-9_]*)|(==|!=|<=|>=|&&|\|\||[-+*/%^<>!(),]))/y;

function tokenize(source) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < source.length) {
    if (!source.slice(at).trim()) break;
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(source);
    if (!match) throw new Error(`formula: unexpected "${source.slice(at).trim().slice(0, 12)}"`);
    at = TOKEN.lastIndex;
    if (match[1] !== undefined) tokens.push({ kind: 'num', value: Number(match[1]) });
    else if (match[2] !== undefined) tokens.push({ kind: 'str', value: match[2].slice(1, -1).replace(/\\(.)/g, '$1') });
    else if (match[3] !== undefined) tokens.push({ kind: 'name', value: match[3] });
    else tokens.push({ kind: 'op', value: match[4] });
  }
  return tokens;
}

const BINARY = [
  ['or', '||'], ['and', '&&'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%'], ['^'],
];

/** Parses a formula into a tree; throws an Error whose message starts with "formula:" when it cannot. */
export function parseFormula(source) {
  const tokens = tokenize(String(source || ''));
  let at = 0;
  const peek = () => tokens[at];
  const isOp = (token, ...ops) => token && ((token.kind === 'op' && ops.includes(token.value)) || (token.kind === 'name' && ops.includes(token.value)));
  const expect = (value) => {
    if (!isOp(peek(), value)) throw new Error(`formula: "${value}" expected`);
    at += 1;
  };
  const level = (depth) => {
    if (depth >= BINARY.length) return unary();
    let left = level(depth + 1);
    while (isOp(peek(), ...BINARY[depth])) {
      const op = tokens[at].value;
      at += 1;
      // ^ is right-associative.
      const right = op === '^' ? level(depth) : level(depth + 1);
      left = { kind: 'bin', op: op === '||' ? 'or' : op === '&&' ? 'and' : op, left, right };
    }
    return left;
  };
  const unary = () => {
    if (isOp(peek(), '-')) { at += 1; return { kind: 'neg', value: unary() }; }
    if (isOp(peek(), '!', 'not')) { at += 1; return { kind: 'not', value: unary() }; }
    return primary();
  };
  const primary = () => {
    const token = peek();
    if (!token) throw new Error('formula: unexpected end');
    at += 1;
    if (token.kind === 'num' || token.kind === 'str') return { kind: 'lit', value: token.value };
    if (token.kind === 'op' && token.value === '(') { const inner = level(0); expect(')'); return inner; }
    if (token.kind === 'name') {
      if (token.value === 'true' || token.value === 'false') return { kind: 'lit', value: token.value === 'true' };
      if (!isOp(peek(), '(')) throw new Error(`formula: unknown name "${token.value}"`);
      at += 1;
      const args = [];
      if (!isOp(peek(), ')')) {
        args.push(level(0));
        while (isOp(peek(), ',')) { at += 1; args.push(level(0)); }
      }
      expect(')');
      if (token.value === 'prop') {
        if (args.length !== 1 || args[0].kind !== 'lit') throw new Error('formula: prop("Name") takes one name');
        return { kind: 'prop', name: String(args[0].value) };
      }
      if (!FUNCTIONS[token.value]) throw new Error(`formula: unknown function "${token.value}"`);
      return { kind: 'call', name: token.value, args };
    }
    throw new Error(`formula: unexpected "${token.value}"`);
  };
  const tree = level(0);
  if (at < tokens.length) throw new Error(`formula: unexpected "${tokens[at].value}"`);
  return tree;
}

/** The names of the properties a formula reads (prop("…")). */
export function formulaProps(tree, found = new Set()) {
  if (!tree) return found;
  if (tree.kind === 'prop') found.add(tree.name);
  for (const child of [tree.left, tree.right, tree.value, ...(tree.args || [])]) if (child && typeof child === 'object') formulaProps(child, found);
  return found;
}

function compare(a, b) {
  if (typeof a === 'number' || typeof b === 'number') return number(a) - number(b);
  return text(a).localeCompare(text(b));
}

/** Works a parsed formula out; `read(name)` gives a property's value. */
export function evalFormula(tree, read) {
  const run = (node) => {
    switch (node.kind) {
      case 'lit': return node.value;
      case 'prop': return read(node.name);
      case 'neg': return -number(run(node.value));
      case 'not': return !truthy(run(node.value));
      case 'call': {
        // "if" works out only the side it takes.
        if (node.name === 'if') return truthy(run(node.args[0])) ? (node.args[1] ? run(node.args[1]) : '') : (node.args[2] ? run(node.args[2]) : '');
        return FUNCTIONS[node.name](...node.args.map(run));
      }
      case 'bin': {
        if (node.op === 'and') return truthy(run(node.left)) && truthy(run(node.right));
        if (node.op === 'or') return truthy(run(node.left)) || truthy(run(node.right));
        const a = run(node.left);
        const b = run(node.right);
        switch (node.op) {
          case '+': return (typeof a === 'string' && a !== '' && Number.isNaN(Number(a))) || (typeof b === 'string' && b !== '' && Number.isNaN(Number(b))) ? text(a) + text(b) : number(a) + number(b);
          case '-': return number(a) - number(b);
          case '*': return number(a) * number(b);
          case '/': return number(b) === 0 ? '' : number(a) / number(b);
          case '%': return number(b) === 0 ? '' : number(a) % number(b);
          case '^': return number(a) ** number(b);
          case '==': return compare(a, b) === 0;
          case '!=': return compare(a, b) !== 0;
          case '<': return compare(a, b) < 0;
          case '<=': return compare(a, b) <= 0;
          case '>': return compare(a, b) > 0;
          case '>=': return compare(a, b) >= 0;
          default: return '';
        }
      }
      default: return '';
    }
  };
  return run(tree);
}

/** A formula's result, or { error } when it does not read. */
export function runFormula(source, read) {
  try {
    return { value: evalFormula(parseFormula(source), read) };
  } catch (error) {
    return { error: String(error.message || error).replace(/^formula:\s*/, '') };
  }
}
