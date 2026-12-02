// package macros: JavaScript macros — the source scanner (top-level functions = macros), the line
// instrumentation the debugger uses (breakpoints / stepping / the current line of an error) and the
// proxies that make object-model collections callable (ActivePresentation.Slides(1).Shapes("Title 1")).
// DOM-free: used by the macro worker and by Node tests.

/**
 * Scans `src` and returns per line: { start (index of the first non-blank char), ok (a statement may
 * begin here), async (inside an async function / top level), depth } and the top-level functions.
 */
export function scanJs(src) {
  const s = String(src ?? '').replace(/\r\n?/g, '\n');
  const lines = s.split('\n');
  const info = [];
  const stack = [];            // { kind: 'async' | 'sync' | 'block' | 'object' | 'class' | 'tpl' }
  const fns = [];
  const bodies = [];           // function bodies { open, close, async } (offsets of '{' and '}')
  const topNames = new Set();  // names declared at the top level
  let i = 0, line = 0;
  const IDENT = /^[A-Za-z_$][\w$]*$/;
  const paramNames = (txt) => txt.split(',').map((x) => x.replace(/=[\s\S]*$/, '').replace(/^\s*\.\.\./, '').trim()).filter((x) => IDENT.test(x));
  const scopeOf = () => { for (let k = stack.length - 1; k >= 0; k--) if (stack[k].names) return stack[k].names; return topNames; };
  const declare = (text) => {
    const code = text.replace(/\/\/.*$/, '').replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
    const names = scopeOf();
    for (const m of code.matchAll(/\b(?:let|const|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
    for (const m of code.matchAll(/\b(?:let|const|var)\s+\{([^}]*)\}/g)) for (const n of m[1].split(',')) { const x = n.split(':').pop().replace(/=.*/, '').trim(); if (IDENT.test(x)) names.add(x); }
    for (const m of code.matchAll(/\b(?:let|const|var)\s+\[([^\]]*)\]/g)) for (const n of m[1].split(',')) { const x = n.replace(/=.*/, '').replace('...', '').trim(); if (IDENT.test(x)) names.add(x); }
    for (const m of code.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
    for (const m of code.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  };
  const visibleNames = () => { const out = new Set(topNames); for (const e of stack) if (e.names) for (const n of e.names) out.add(n); return [...out]; };
  let mode = null;             // null | "'" | '"' | '`' | '//' | '/*'
  let prevSig = '';            // previous significant character (outside strings / comments)
  let prevLineText = '';
  let lineStart = 0;
  const ctxAsync = () => { for (let k = stack.length - 1; k >= 0; k--) { const c = stack[k].kind; if (c === 'async') return true; if (c === 'sync' || c === 'class') return false; } return true; };
  const innermost = () => (stack.length ? stack[stack.length - 1].kind : 'top');
  const lookBack = (pos) => s.slice(Math.max(0, pos - 200), pos);
  const braceKind = (pos) => {
    const before = lookBack(pos).replace(/\s+$/, '');
    if (/\bclass\b[^{};]*$/.test(before) && !/=>\s*$/.test(before) && !/\)\s*$/.test(before)) return 'class';
    if (/=>$/.test(before)) {
      const head = before.slice(0, -2).replace(/\s+$/, '');
      if (head.endsWith(')')) {
        let d = 0, j = head.length - 1;
        for (; j >= 0; j--) { if (head[j] === ')') d++; else if (head[j] === '(') { d--; if (!d) break; } }
        return /\basync\s*$/.test(head.slice(0, j)) ? 'async' : 'sync';
      }
      return /\basync\s+[\w$]+$/.test(head) ? 'async' : 'sync';
    }
    if (before.endsWith(')')) {
      let d = 0, j = before.length - 1;
      for (; j >= 0; j--) { if (before[j] === ')') d++; else if (before[j] === '(') { d--; if (!d) break; } }
      const head = before.slice(0, j).replace(/\s+$/, '');
      if (/\b(if|for|while|switch|catch|with)$/.test(head)) return 'block';
      if (/\basync\s+function\s*\*?\s*[\w$]*$/.test(head) || /\basync\s+[\w$]+$/.test(head) || /\basync\s+(get|set|static)?\s*[\w$]+$/.test(head)) return 'async';
      if (/\bfunction\s*\*?\s*[\w$]*$/.test(head) || /[\w$]$/.test(head)) return 'sync';
      return 'block';
    }
    if (/(^|[;{}])$/.test(before) || /\b(else|try|finally|do)$/.test(before) || before === '') return innermost() === 'object' ? 'object' : 'block';
    if (/:$/.test(before)) return innermost() === 'object' ? 'object' : (/\b(case\b[^:]*|default)\s*:$/.test(before) ? 'block' : 'object');
    return 'object';
  };
  const newLine = () => {
    const text = lines[line] ?? '';
    const lead = /^\s*/.exec(text)[0].length;
    const first = text.slice(lead);
    let ok = mode === null && first.length > 0 && !first.startsWith('//') && !first.startsWith('/*');
    const kind = innermost();
    if (ok && (kind === 'object' || kind === 'class' || kind === 'tpl')) ok = false;
    if (ok && /^(\}|\)|\]|\.|,|\?|:|&&|\|\||\+|-|\*|\/|%|=|<|>|\(|\[|`|else\b|catch\b|finally\b|case\b|default\b|from\b|as\b)/.test(first)) ok = false;
    if (ok && prevSig && !/[;{}\w$)\]"'`]/.test(prevSig) && !(prevSig === ':' && /^\s*(case\b.*|default)\s*:\s*$/.test(prevLineText))) ok = false;
    if (ok && /\b(if|for|while)\s*\(.*\)\s*$|\belse\s*$|\bdo\s*$|=>\s*$/.test(prevLineText.replace(/\/\/.*$/, ''))) ok = false;
    if (ok && /^(function|async\s+function|class)\b/.test(first)) ok = false;   // declarations hoist: their body lines are instrumented instead
    info.push({ line: line + 1, start: lineStart + lead, ok, async: ctxAsync(), depth: stack.length, text, names: ok ? visibleNames() : [] });
  };
  newLine();
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (c === '\n') {
      if (mode === '//') mode = null;
      const t = lines[line];
      if (t.trim() && !/^\s*\/\//.test(t)) prevLineText = t;
      if (mode === null) declare(t);
      line++; i++; lineStart = i;
      newLine();
      continue;
    }
    if (mode === '//') { i++; continue; }
    if (mode === '/*') { if (c === '*' && n === '/') { mode = null; i += 2; } else i++; continue; }
    if (mode === "'" || mode === '"') { if (c === '\\') { i += 2; continue; } if (c === mode) { mode = null; prevSig = c; } i++; continue; }
    if (mode === '`') {
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { mode = null; prevSig = '`'; i++; continue; }
      if (c === '$' && n === '{') { stack.push({ kind: 'tpl' }); mode = null; i += 2; continue; }
      i++; continue;
    }
    if (c === '/' && n === '/') { mode = '//'; i += 2; continue; }
    if (c === '/' && n === '*') { mode = '/*'; i += 2; continue; }
    if (c === "'" || c === '"' || c === '`') { mode = c; i++; continue; }
    if (c === '/' && /[(,=:[!&|?{};]$|^$|\breturn$/.test(s.slice(0, i).replace(/\s+$/, '').slice(-8))) {
      // a regular expression literal
      let j = i + 1, cls = false;
      for (; j < s.length && s[j] !== '\n'; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === '[') cls = true; else if (s[j] === ']') cls = false; else if (s[j] === '/' && !cls) break; }
      i = j + 1; while (/[a-z]/i.test(s[i] || '')) i++;
      prevSig = '/'; continue;
    }
    if (c === '{') {
      const kind = braceKind(i);
      if (stack.length === 0 && (kind === 'async' || kind === 'sync')) {
        const m = /(?:(async)\s+)?function\s*\*?\s*([\w$]+)\s*\([^)]*\)\s*$/.exec(lookBack(i).replace(/\s+$/, ''));
        if (m) fns.push({ name: m[2], async: !!m[1], line: line + 1, params: (/\(([^)]*)\)\s*$/.exec(lookBack(i).replace(/\s+$/, ''))?.[1] || '').trim() });
      }
      const entry = { kind };
      if (kind === 'async' || kind === 'sync') {
        const head = lookBack(i).replace(/\s+$/, '');
        const pm = /\(([^()]*)\)\s*(?:=>)?$/.exec(head) || /([A-Za-z_$][\w$]*)\s*=>$/.exec(head);
        entry.names = new Set(pm ? paramNames(pm[1]) : []);
        entry.open = i;
      }
      stack.push(entry);
      prevSig = '{'; i++; continue;
    }
    if (c === '}') {
      const top = stack.pop();
      if (top?.kind === 'tpl') { mode = '`'; i++; continue; }
      if (top && top.open !== undefined) bodies.push({ open: top.open, close: i, async: top.kind === 'async' });
      prevSig = '}'; i++; continue;
    }
    if (!/\s/.test(c)) prevSig = c;
    i++;
  }
  return { lines: info, functions: fns, bodies };
}

/** Top-level functions of a JavaScript module: the macros (those without required parameters can run alone). */
export function listJsMacros(src) {
  try {
    return scanJs(src).functions.map((f) => ({ name: f.name, kind: 'function', line: f.line, async: f.async, runnable: !f.params, private: f.name.startsWith('_') }));
  } catch { return []; }
}

/**
 * Inserts line markers: `await __D(m, n);` where a debugger may pause (async functions / top level)
 * and `__L(m, n);` elsewhere (keeps the current line for errors). m = module index, n = line.
 */
export function instrumentJs(src, moduleIndex, { debug = true, lines: withLines = true } = {}) {
  const s = String(src ?? '').replace(/\r\n?/g, '\n');
  const { lines, bodies, functions } = scanJs(s);
  const fnNames = new Set(functions.map((f) => f.name));
  const ins = [];   // [offset, order, text]
  for (const l of withLines ? lines : []) {
    if (!l.ok) continue;
    let marker;
    if (debug && l.async) {
      // the locals the debugger shows and the Immediate window reads (names not yet declared are skipped)
      const names = l.names.filter((n) => !n.startsWith('__') && !fnNames.has(n));
      const get = names.length ? `,()=>{const __o={};${names.map((n) => `try{__o[${JSON.stringify(n)}]=${n}}catch{}`).join('')}return __o}` : '';
      marker = `await __D(${moduleIndex},${l.line}${get});`;
    } else marker = `__L(${moduleIndex},${l.line});`;
    ins.push([l.start, 1, marker]);
  }
  if (debug && withLines) {
    // call depth for Step Over / Step Out
    for (const b of bodies) { ins.push([b.open + 1, 0, '__E();try{']); ins.push([b.close, 2, '}finally{__X();}']); }
  }
  for (const g of loopGuards(s)) ins.push(g);
  ins.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let out = '', last = 0;
  for (const [pos, , text] of ins) { out += s.slice(last, pos) + text; last = pos; }
  return out + s.slice(last);
}

/** The code with strings, template texts, comments and regular expressions blanked (same offsets). */
export function maskJs(src) {
  const s = String(src);
  const out = s.split('');
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  const tpl = [];   // template nesting: brace depth inside ${ }
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (c === '/' && n === '/') { const e = s.indexOf('\n', i); const end = e < 0 ? s.length : e; blank(i, end); i = end; continue; }
    if (c === '/' && n === '*') { const e = s.indexOf('*/', i + 2); const end = e < 0 ? s.length : e + 2; blank(i, end); i = end; continue; }
    if (c === "'" || c === '"') { let j = i + 1; while (j < s.length && s[j] !== c && s[j] !== '\n') { if (s[j] === '\\') j++; j++; } blank(i + 1, j); i = j + 1; continue; }
    if (c === '`' || (c === '}' && tpl.length && tpl[tpl.length - 1] === 0)) {
      if (c === '}') tpl.pop();
      let j = i + 1;
      while (j < s.length && s[j] !== '`' && !(s[j] === '$' && s[j + 1] === '{')) { if (s[j] === '\\') j++; j++; }
      blank(i + 1, j);
      if (s[j] === '$') { tpl.push(0); i = j + 2; } else i = j + 1;
      continue;
    }
    if (tpl.length && c === '{') tpl[tpl.length - 1]++;
    if (tpl.length && c === '}' && tpl[tpl.length - 1] > 0) tpl[tpl.length - 1]--;
    if (c === '/' && /[(,=:[!&|?{};]$|^$|\breturn$/.test(s.slice(0, i).replace(/\s+$/, '').slice(-8))) {
      let j = i + 1, cls = false;
      for (; j < s.length && s[j] !== '\n'; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === '[') cls = true; else if (s[j] === ']') cls = false; else if (s[j] === '/' && !cls) break; }
      blank(i + 1, j); i = j + 1; continue;
    }
    i++;
  }
  return out.join('');
}

/**
 * Deadline checks on every loop iteration: `while (__T(),(c))`, `for (a; __T(),(c); b)`, `do … while (__T(),(c))`,
 * and `__T();` at the start of a for…of / for…in body. Returns insertions [offset, order, text].
 */
export function loopGuards(src) {
  const m = maskJs(src);
  const ins = [];
  const close = (open) => { let d = 0; for (let k = open; k < m.length; k++) { if (m[k] === '(') d++; else if (m[k] === ')') { d--; if (!d) return k; } } return -1; };
  for (const hit of m.matchAll(/\b(while|for)\s*(?:await\s*)?\(/g)) {
    const open = hit.index + hit[0].length - 1;
    const end = close(open);
    if (end < 0) continue;
    const head = m.slice(open + 1, end);
    if (hit[1] === 'while') { ins.push([open + 1, 1, '__T(),(']); ins.push([end, 1, ')']); continue; }
    // for: the condition between the two top-level semicolons, or the body of for…of / for…in
    let d = 0;
    const semis = [];
    for (let k = 0; k < head.length; k++) { const ch = head[k]; if ('([{'.includes(ch)) d++; else if (')]}'.includes(ch)) d--; else if (ch === ';' && !d) semis.push(k); }
    if (semis.length >= 2) {
      const a = open + 1 + semis[0] + 1, b = open + 1 + semis[1];
      if (m.slice(a, b).trim()) { ins.push([a, 1, '__T(),(']); ins.push([b, 1, ')']); } else ins.push([a, 1, '__T()']);
      continue;
    }
    let k = end + 1;
    while (k < m.length && /\s/.test(m[k])) k++;
    if (m[k] === '{') ins.push([k + 1, 0, '__T();']);
    else { ins.push([k, 0, '{__T();']); ins.push([stmtEnd(m, k), 2, '}']); }
  }
  return ins;
}
function stmtEnd(m, k) {
  let d = 0;
  for (; k < m.length; k++) {
    const ch = m[k];
    if ('([{'.includes(ch)) d++;
    else if (')]}'.includes(ch)) { if (!d) return k; d--; } else if (ch === ';' && !d) return k + 1;
    else if (ch === '\n' && !d) return k;
  }
  return m.length;
}

// ───────────── callable proxies ─────────────
export const RAW = Symbol('raw');
const cache = new WeakMap();
const isHost = (v) => v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && typeof v.then !== 'function' && (v.__typeName || Object.getPrototypeOf(v) !== Object.prototype);
/** The object itself behind a wrapper. */
export const unwrap = (v) => (v && (typeof v === 'object' || typeof v === 'function') && v[RAW] ? v[RAW] : v);

/** Wraps an object-model value for JavaScript: collections become callable (Item), results are wrapped too. */
export function wrap(v) {
  if (v && typeof v.then === 'function') return v.then(wrap);
  if (!isHost(v)) return v;
  if (cache.has(v)) return cache.get(v);
  const callable = typeof v.Item === 'function' || v.__default === 'Item';
  const target = callable ? (() => {}) : {};
  const p = new Proxy(target, {
    apply: (_, __, args) => wrap(v.Item(...args.map(unwrap))),
    get: (_, k) => {
      if (k === RAW) return v;
      if (k === Symbol.iterator) return typeof v.__items === 'function' ? function* it() { for (const x of v.__items()) yield wrap(x); } : undefined;
      if (k === 'then' || k === Symbol.toPrimitive) {
        if (k === Symbol.toPrimitive && v.__default && v.__default !== 'Item') return () => { const d = v[v.__default]; return typeof d === 'function' ? d.call(v) : d; };
        return undefined;
      }
      if (k === 'toString') return () => { const d = v.__default && v.__default !== 'Item' ? v[v.__default] : null; return d != null && typeof d !== 'object' ? String(d) : `[${v.__typeName || 'Object'}]`; };
      const val = v[k];
      if (typeof val === 'function') return (...a) => wrap(val.apply(v, a.map(unwrap)));
      return wrap(val);
    },
    set: (_, k, val) => { v[k] = unwrap(val); return true; },
    has: (_, k) => k in v,
  });
  cache.set(v, p);
  return p;
}
