// From a script's text to its words: comments out, #define, #if and #include followed.

export const TYPES = new Set(['float', 'int', 'color', 'point', 'vector', 'normal', 'string', 'matrix', 'void']);
const KEYWORDS = new Set([...TYPES, 'closure', 'output', 'if', 'else', 'for', 'while', 'do', 'return', 'break', 'continue', 'struct', 'public']);
const OPS = ['<<=', '>>=', '[[', ']]', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '&=', '|=', '^=', '++', '--', '<<', '>>'];
/** Headers whose contents are part of the language here. */
const HEADERS = /^(stdosl|oslutil|color2|color4|vector2|vector4|matrix33|stdcycles|node_color|node_math|node_noise|node_hash)\.h$/;

function tokenize(src, line0 = 1) {
  const out = [];
  let i = 0;
  let line = line0;
  let square = 0; // open single brackets: ']]' closes two of them unless metadata is open
  let meta = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(0[xX][0-9a-fA-F]+|(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)f?/.exec(src.slice(i, i + 48));
    if (num) { const s = num[0]; const whole = /^(\d+|0[xX][0-9a-fA-F]+)$/.test(s); out.push({ t: 'NUM', v: whole ? Number(s) : parseFloat(s), int: whole, line }); i += s.length; continue; }
    const name = /^[A-Za-z_]\w*/.exec(src.slice(i, i + 200));
    if (name) { out.push({ t: KEYWORDS.has(name[0]) ? name[0] : 'NAME', v: name[0], line }); i += name[0].length; continue; }
    if (c === '"') {
      let s = '';
      let k = i + 1;
      for (; k < src.length && src[k] !== '"'; k++) if (src[k] === '\\') { k++; s += { n: '\n', t: '\t', r: '\r' }[src[k]] ?? src[k]; } else s += src[k];
      if (k >= src.length) throw new Error(`Line ${line}: unterminated string`);
      if (out.at(-1)?.t === 'STR') out.at(-1).v += s; else out.push({ t: 'STR', v: s, line });
      i = k + 1;
      continue;
    }
    let op = OPS.find((o) => src.startsWith(o, i)) ?? c;
    if (op === ']]' && !meta) op = ']';
    if (op === ']]' && square) op = ']';
    if (op === '[[') meta++; else if (op === ']]') meta--; else if (op === '[') square++; else if (op === ']') square--;
    if (!'+-*/%=<>!(){}[],;?:.&|^~'.includes(op[0])) throw new Error(`Line ${line}: unexpected '${c}'`);
    out.push({ t: op, line });
    i += op.length;
  }
  return out;
}

/** The value of an #if line. */
function truth(toks, line) {
  let p = 0;
  const APPLY = { '||': (a, b) => (a || b ? 1 : 0), '&&': (a, b) => (a && b ? 1 : 0), '==': (a, b) => (a === b ? 1 : 0), '!=': (a, b) => (a !== b ? 1 : 0), '<': (a, b) => (a < b ? 1 : 0), '>': (a, b) => (a > b ? 1 : 0), '<=': (a, b) => (a <= b ? 1 : 0), '>=': (a, b) => (a >= b ? 1 : 0), '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => (b ? Math.trunc(a / b) : 0), '%': (a, b) => (b ? a % b : 0) };
  const LEVELS = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
  const level = (n) => {
    if (n === LEVELS.length) {
      const u = toks[p++];
      if (!u) throw new Error(`Line ${line}: #if needs an expression`);
      if (u.t === '!') return level(n) ? 0 : 1;
      if (u.t === '-') return -level(n);
      if (u.t === '(') { const v = level(0); p++; return v; }
      return u.t === 'NUM' ? u.v : 0;
    }
    let a = level(n + 1);
    while (toks[p] && LEVELS[n].includes(toks[p].t)) { const { t } = toks[p++]; a = APPLY[t](a, level(n + 1)); }
    return a;
  };
  return Boolean(level(0));
}

/** The words of a script, each { t: kind, v: value, line }, ending in EOF. */
export function preprocess(src) {
  const plain = src.replace(/\r\n?/g, '\n').replace(/"(?:\\.|[^"\\\n])*"|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (s, at) => {
    if (s[0] === '"') return s;
    if (s.startsWith('/*') && (s.length < 4 || !s.endsWith('*/'))) throw new Error(`Line ${src.slice(0, at).split('\n').length}: unterminated comment`);
    return s.replace(/[^\n]/g, ' ');
  });
  const macros = new Map([['OSL_VERSION_MAJOR', { body: tokenize('1') }], ['OSL_VERSION_MINOR', { body: tokenize('13') }], ['OSL_VERSION', { body: tokenize('11300') }]]);
  const expand = (toks, hidden = new Set()) => {
    const out = [];
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      const m = tok.t === 'NAME' && !hidden.has(tok.v) ? macros.get(tok.v) : null;
      if (!m || (m.args && toks[i + 1]?.t !== '(')) { out.push(tok); continue; }
      let { body } = m;
      if (m.args) {
        const given = [[]];
        let depth = 1;
        for (i += 2; i < toks.length; i++) {
          const u = toks[i];
          if (u.t === '(') depth++;
          if (u.t === ')' && --depth === 0) break;
          if (u.t === ',' && depth === 1) given.push([]); else given.at(-1).push(u);
        }
        if (depth) throw new Error(`Line ${tok.line}: '${tok.v}' is not closed`);
        const put = new Map(m.args.map((a, n) => [a, expand(given[n] ?? [], hidden)]));
        body = body.flatMap((u) => (u.t === 'NAME' && put.has(u.v) ? put.get(u.v) : [u]));
      }
      out.push(...expand(body.map((u) => ({ ...u, line: tok.line })), new Set([...hidden, tok.v])));
    }
    return out;
  };
  const out = [];
  const ifs = []; // { on, taken }
  const lines = plain.split('\n');
  let kept = [];
  let first = 1;
  const flush = (next) => { if (kept.length) out.push(...expand(tokenize(kept.join('\n'), first))); kept = []; first = next; };
  const test = (text, line) => truth(expand(tokenize(text.replace(/defined\s*(?:\(\s*(\w+)\s*\)|(\w+))/g, (_, a, b) => (macros.has(a ?? b) ? '1' : '0')), line)), line);
  const top = (what, at) => ifs.at(-1) ?? (() => { throw new Error(`Line ${at}: #${what} without #if`); })();
  for (let n = 0; n < lines.length; n++) {
    const at = n + 1;
    const on = ifs.every((x) => x.on);
    const d = /^\s*#\s*(\w+)\s*(.*)$/.exec(lines[n]);
    if (!d) { kept.push(on ? lines[n] : ''); continue; }
    const what = d[1];
    let text = d[2];
    while (text.trimEnd().endsWith('\\') && n + 1 < lines.length) text = `${text.trimEnd().slice(0, -1)} ${lines[++n]}`;
    flush(n + 2);
    if (what === 'ifdef' || what === 'ifndef' || what === 'if') { const yes = on && (what === 'if' ? test(text, at) : macros.has(text.trim()) === (what === 'ifdef')); ifs.push({ on: yes, taken: yes || !on }); } else if (what === 'elif') { const x = top(what, at); x.on = !x.taken && test(text, at); x.taken ||= x.on; } else if (what === 'else') { const x = top(what, at); x.on = !x.taken; x.taken = true; } else if (what === 'endif') { top(what, at); ifs.pop(); } else if (!on) continue; else if (what === 'define') {
      const m = /^(\w+)(\(([^)]*)\))?\s*(.*)$/.exec(text);
      if (!m) throw new Error(`Line ${at}: #define needs a name`);
      macros.set(m[1], { args: m[2] ? m[3].split(',').map((x) => x.trim()).filter(Boolean) : null, body: tokenize(m[4], at) });
    } else if (what === 'undef') macros.delete(text.trim());
    else if (what === 'include') { const file = /["<]([^">]+)[">]/.exec(text)?.[1] ?? ''; if (!HEADERS.test(file.split('/').pop())) throw new Error(`Line ${at}: cannot include '${file}': a script node has only the standard headers`); } else if (what === 'error') throw new Error(`Line ${at}: ${text.trim()}`);
    else if (!['pragma', 'line', 'warning'].includes(what)) throw new Error(`Line ${at}: unknown directive #${what}`);
  }
  if (ifs.length) throw new Error(`Line ${lines.length}: #if without #endif`);
  flush(0);
  out.push({ t: 'EOF', line: lines.length });
  return out;
}
