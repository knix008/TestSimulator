// Values as scripts write them: True, None, 'text', (1, 2), {'a': 1}.
/** A value written as scripts write it. Nothing of it is run. */
export function parseLiteral(source) {
  const tokens = String(source).match(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|\w+|[()[\]{},:]|\S/gi) ?? [];
  let i = 0;
  const fail = () => { throw new SyntaxError('no value'); };
  const WORDS = { true: true, false: false, none: null, null: null };
  const list = (end) => { const out = []; while (tokens[i] !== end) { if (i >= tokens.length) fail(); out.push(value()); if (tokens[i] === ',') i++; else if (tokens[i] !== end) fail(); } i++; return out; };
  const value = () => {
    const t = tokens[i++];
    if (t === undefined) fail();
    if (t === '[') return list(']');
    if (t === '(') { const at = i; const out = list(')'); return out.length === 1 && tokens[i - 2] !== ',' && at ? out[0] : out; }
    if (t === '{') { const out = {}; while (tokens[i] !== '}') { const key = value(); if (tokens[i++] !== ':') fail(); out[String(key)] = value(); if (tokens[i] === ',') i++; else if (tokens[i] !== '}') fail(); } i++; return out; }
    if (/^['"]/.test(t)) return t.slice(1, -1).replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' }[c] ?? c));
    if (/^[-+.\d]/.test(t) && Number.isFinite(Number(t))) return Number(t);
    return t.toLowerCase() in WORDS ? WORDS[t.toLowerCase()] : fail();
  };
  try { const v = value(); return i === tokens.length ? v : undefined; } catch { return undefined; }
}
export const showLiteral = (v) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : v === null ? 'None' : Array.isArray(v) ? `[${v.map(showLiteral).join(', ')}]` : typeof v === 'string' ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${showLiteral(k)}: ${showLiteral(x)}`).join(', ')}}` : String(v));

