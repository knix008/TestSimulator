// Search: the query language of the search pane, embedded ```query``` blocks and the graph's filters.
//
//   word other        both words, anywhere in the file (AND)
//   "exact phrase"    the phrase
//   a OR b            either
//   -word             not
//   ( … )             grouping
//   /regex/           a regular expression
//   file:name  path:folder  tag:#tag  content:word  line:(a b)  block:(a b)  section:(a b)
//   task:x  task-todo:x  task-done:x  [property]  [property:value]
//   match-case: / ignore-case:   (prefix the whole query or an operator)
import { splitFrontmatter } from './frontmatter.js';
import { basename, stem } from './paths.js';

const OPERATORS = ['file', 'path', 'tag', 'content', 'line', 'block', 'section', 'task', 'task-todo', 'task-done', 'match-case', 'ignore-case'];

function tokenize(query) {
  const tokens = [];
  let i = 0;
  const s = String(query);
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')') { tokens.push({ t: c }); i++; continue; }
    if (c === '-' && s[i + 1] && !/\s/.test(s[i + 1])) { tokens.push({ t: 'not' }); i++; continue; }
    if (c === '"') {
      const end = s.indexOf('"', i + 1);
      const text = s.slice(i + 1, end < 0 ? s.length : end);
      tokens.push({ t: 'term', kind: 'phrase', text });
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (c === '/') {
      let j = i + 1;
      while (j < s.length && !(s[j] === '/' && s[j - 1] !== '\\')) j++;
      if (j < s.length) {
        tokens.push({ t: 'term', kind: 'regex', text: s.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
    }
    if (c === '[') {
      const end = s.indexOf(']', i);
      if (end > 0) {
        const inner = s.slice(i + 1, end);
        const k = inner.indexOf(':');
        tokens.push({ t: 'term', kind: 'property', key: (k >= 0 ? inner.slice(0, k) : inner).trim(), text: k >= 0 ? inner.slice(k + 1).trim().replace(/^"|"$/g, '') : null });
        i = end + 1;
        continue;
      }
    }
    // A word, possibly "operator:" followed by a word, a phrase or a group.
    let j = i;
    while (j < s.length && !/[\s()]/.test(s[j])) j++;
    const word = s.slice(i, j);
    const op = /^([a-z-]+):(.*)$/.exec(word);
    if (op && OPERATORS.includes(op[1])) {
      i = i + op[1].length + 1;
      if (op[1] === 'match-case' || op[1] === 'ignore-case') { tokens.push({ t: 'case', value: op[1] === 'match-case' }); continue; }
      tokens.push({ t: 'op', name: op[1] });
      continue;
    }
    if (word === 'OR') tokens.push({ t: 'or' });
    else tokens.push({ t: 'term', kind: 'word', text: word });
    i = j;
  }
  return tokens;
}

/** Parses a query into a tree: { and: [...] } | { or: [...] } | { not } | { term } | { op, arg }. */
export function parseQuery(query) {
  const tokens = tokenize(query);
  let pos = 0;
  let matchCase = false;
  const peek = () => tokens[pos];
  function orExpr() {
    const parts = [andExpr()];
    while (peek()?.t === 'or') { pos++; parts.push(andExpr()); }
    return parts.length === 1 ? parts[0] : { or: parts };
  }
  function andExpr() {
    const parts = [];
    while (pos < tokens.length && peek().t !== ')' && peek().t !== 'or') {
      const unit = unary();
      if (unit) parts.push(unit);
    }
    return parts.length === 1 ? parts[0] : { and: parts };
  }
  function unary() {
    const tok = tokens[pos++];
    if (!tok) return null;
    if (tok.t === 'case') { matchCase = tok.value; return null; }
    if (tok.t === 'not') { const inner = unary(); return inner ? { not: inner } : null; }
    if (tok.t === '(') { const inner = orExpr(); if (peek()?.t === ')') pos++; return inner; }
    if (tok.t === 'op') {
      const next = peek();
      if (!next || next.t === ')' || next.t === 'or') return { op: tok.name, arg: { and: [] } };
      return { op: tok.name, arg: unary() ?? { and: [] } };
    }
    if (tok.t === 'term') return { term: tok };
    return null;
  }
  const tree = tokens.length ? orExpr() : { and: [] };
  return { tree, matchCase };
}

const isEmpty = (node) => node.and && !node.and.length;

/** The words and phrases a result line should highlight. */
export function queryTerms(tree, out = []) {
  if (!tree) return out;
  if (tree.term && (tree.term.kind === 'word' || tree.term.kind === 'phrase')) out.push(tree.term.text);
  if (tree.term?.kind === 'regex') out.push({ regex: tree.term.text });
  for (const k of ['and', 'or']) if (tree[k]) tree[k].forEach((n) => queryTerms(n, out));
  if (tree.op && ['content', 'line', 'block', 'section', 'task', 'task-todo', 'task-done'].includes(tree.op)) queryTerms(tree.arg, out);
  return out;
}

/**
 * Tests one file. `file` = { path, text, meta } (text/meta null for attachments).
 * Returns null (no match) or { matches: [{ line, start, end }] } for the content parts that matched.
 */
export function matchFile(parsed, file) {
  const { tree, matchCase } = parsed;
  const norm = (s) => (matchCase ? String(s) : String(s).toLowerCase());
  const text = file.text ?? '';
  const lines = text.split('\n');
  const matches = [];
  const termTest = (term, hay, record = null) => {
    if (term.kind === 'regex') {
      let re;
      try { re = new RegExp(term.text, matchCase ? 'g' : 'gi'); } catch { return false; }
      const found = re.test(hay);
      if (found && record) { re.lastIndex = 0; record(re); }
      return found;
    }
    if (term.kind === 'property') return false;
    const needle = norm(term.text);
    if (!needle) return true;
    return norm(hay).includes(needle);
  };
  const recordIn = (term, lineIndexes) => {
    for (const k of lineIndexes) {
      const line = lines[k];
      if (term.kind === 'regex') {
        let re;
        try { re = new RegExp(term.text, matchCase ? 'g' : 'gi'); } catch { return; }
        let m;
        while ((m = re.exec(line)) && m[0].length) matches.push({ line: k, start: m.index, end: m.index + m[0].length });
      } else {
        const hay = norm(line);
        const needle = norm(term.text);
        if (!needle) continue;
        let at = hay.indexOf(needle);
        while (at >= 0) { matches.push({ line: k, start: at, end: at + needle.length }); at = hay.indexOf(needle, at + needle.length); }
      }
    }
  };
  const allLines = lines.map((_, k) => k);

  // A tree tested against a "scope" of text: the whole file, one line, a block, a section, a task.
  function test(node, scope) {
    if (node.and) return node.and.every((n) => test(n, scope));
    if (node.or) return node.or.some((n) => test(n, scope));
    if (node.not) return !test(node.not, { ...scope, record: false });
    if (node.term) {
      const term = node.term;
      if (term.kind === 'property') return propertyTest(term);
      // Plain words also match the file name.
      const hit = termTest(term, scope.text) || (scope.whole && termTest(term, stem(file.path)));
      if (hit && scope.record !== false) recordIn(term, scope.lines);
      return hit;
    }
    if (node.op) return opTest(node.op, node.arg, scope);
    return true;
  }

  function propertyTest(term) {
    const fm = file.meta?.frontmatter;
    if (!fm) return false;
    const key = Object.keys(fm).find((k) => norm(k) === norm(term.key));
    if (key === undefined) return false;
    if (term.text == null) return true;
    const values = Array.isArray(fm[key]) ? fm[key] : [fm[key]];
    if (term.text === 'null' || term.text === '') return values.every((v) => v == null || v === '');
    return values.some((v) => v != null && norm(String(v)).includes(norm(term.text)));
  }

  function opTest(op, arg, scope) {
    const sub = (t, lineIdx) => ({ text: t, lines: lineIdx, whole: false, record: scope.record });
    switch (op) {
      case 'file': return isEmpty(arg) || test(arg, { text: basename(file.path), lines: [], whole: false, record: false });
      case 'path': return isEmpty(arg) || test(arg, { text: file.path, lines: [], whole: false, record: false });
      case 'content': return test(arg, { text, lines: allLines, whole: false, record: scope.record });
      case 'tag': {
        const tags = (file.meta?.tags ?? []).map((t) => `#${t.tag}`);
        const want = collectWords(arg).map((w) => (w.startsWith('#') ? w : `#${w}`));
        return want.every((w) => tags.some((t) => norm(t) === norm(w) || norm(t).startsWith(`${norm(w)}/`)));
      }
      case 'line': return lines.some((l, k) => test(arg, sub(l, [k])));
      case 'block': return blocksOf(lines).some((b) => test(arg, sub(b.lines.map((k) => lines[k]).join('\n'), b.lines)));
      case 'section': return sectionsOf(lines).some((b) => test(arg, sub(b.lines.map((k) => lines[k]).join('\n'), b.lines)));
      case 'task': case 'task-todo': case 'task-done': {
        const tasks = (file.meta?.tasks ?? []).filter((t) => op === 'task' || (op === 'task-done' ? t.done : !t.done));
        if (isEmpty(arg)) { tasks.forEach((t) => matches.push({ line: t.line, start: 0, end: 0 })); return tasks.length > 0; }
        return tasks.filter((t) => test(arg, sub(t.text, [t.line]))).length > 0;
      }
      default: return false;
    }
  }

  const { body } = splitFrontmatter(text);
  const ok = test(tree, { text: body + (file.meta?.frontmatter ? `\n${JSON.stringify(file.meta.frontmatter)}` : ''), lines: allLines, whole: true });
  if (!ok) return null;
  const seen = new Set();
  const unique = matches.filter((m) => { const k = `${m.line}:${m.start}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.line - b.line || a.start - b.start);
  return { matches: unique };
}

function collectWords(node, out = []) {
  if (!node) return out;
  if (node.term) out.push(node.term.text ?? '');
  for (const k of ['and', 'or']) if (node[k]) node[k].forEach((n) => collectWords(n, out));
  return out.filter(Boolean);
}

/** Paragraph-like blocks: runs of non-empty lines. */
function blocksOf(lines) {
  const out = [];
  let cur = [];
  lines.forEach((l, k) => {
    if (l.trim()) cur.push(k);
    else if (cur.length) { out.push({ lines: cur }); cur = []; }
  });
  if (cur.length) out.push({ lines: cur });
  return out;
}

/** Heading sections: a heading and the lines up to the next heading. */
function sectionsOf(lines) {
  const out = [];
  let cur = [];
  lines.forEach((l, k) => {
    if (/^#{1,6}\s/.test(l) && cur.length) { out.push({ lines: cur }); cur = []; }
    cur.push(k);
  });
  if (cur.length) out.push({ lines: cur });
  return out;
}

export const SORTS = ['name', 'name-desc', 'modified', 'modified-old', 'created', 'created-old'];

/**
 * Searches files: [{ path, text, meta, mtime, ctime }] → [{ path, matches }] sorted.
 * An empty query finds nothing.
 */
export function searchFiles(query, files, { sort = 'name', limit = 2000 } = {}) {
  if (!String(query ?? '').trim()) return [];
  const parsed = parseQuery(query);
  const out = [];
  for (const file of files) {
    const result = matchFile(parsed, file);
    if (result) out.push({ path: file.path, matches: result.matches, mtime: file.mtime ?? 0, ctime: file.ctime ?? 0 });
    if (out.length >= limit) break;
  }
  const by = {
    name: (a, b) => a.path.localeCompare(b.path),
    'name-desc': (a, b) => b.path.localeCompare(a.path),
    modified: (a, b) => b.mtime - a.mtime,
    'modified-old': (a, b) => a.mtime - b.mtime,
    created: (a, b) => b.ctime - a.ctime,
    'created-old': (a, b) => a.ctime - b.ctime,
  }[sort] ?? ((a, b) => a.path.localeCompare(b.path));
  return out.sort(by);
}

/** Fuzzy match for the quick switcher and the command palette: score (higher better) or -1, and the matched positions. */
export function fuzzy(needle, hay) {
  const n = String(needle).toLowerCase().replace(/\s+/g, ' ').trim();
  const h = String(hay).toLowerCase();
  if (!n) return { score: 0, positions: [] };
  const direct = h.indexOf(n);
  if (direct >= 0) {
    const positions = [...Array(n.length).keys()].map((k) => direct + k);
    return { score: 1000 - direct - h.length * 0.1 + (direct === 0 ? 200 : 0), positions };
  }
  // Every word of the needle somewhere, in any order.
  const words = n.split(' ');
  if (words.length > 1 && words.every((w) => h.includes(w))) {
    const positions = words.flatMap((w) => { const at = h.indexOf(w); return [...Array(w.length).keys()].map((k) => at + k); });
    return { score: 600 - h.length * 0.1, positions };
  }
  const positions = [];
  let k = 0;
  let gaps = 0;
  for (let i = 0; i < h.length && k < n.length; i++) {
    if (h[i] === n[k]) { if (positions.length && positions[positions.length - 1] !== i - 1) gaps++; positions.push(i); k++; }
  }
  if (k < n.length) return { score: -1, positions: [] };
  return { score: 300 - gaps * 10 - h.length * 0.1, positions };
}
