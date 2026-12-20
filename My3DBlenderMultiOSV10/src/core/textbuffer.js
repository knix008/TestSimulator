// Editing plain text: what the text editor's and the console's commands do to { body, anchor, caret }. Positions count characters from the start;
// the selection runs from the anchor to the caret. Nothing here knows of a screen.
//
//   text.tabs   indents with tab characters; otherwise with four spaces
export const TAB = 4;
const unitOf = (t) => (t.tabs ? '\t' : ' '.repeat(TAB));

export const MOVES = ['LINE_BEGIN', 'LINE_END', 'FILE_TOP', 'FILE_BOTTOM', 'PREVIOUS_CHARACTER', 'NEXT_CHARACTER', 'PREVIOUS_WORD', 'NEXT_WORD', 'PREVIOUS_LINE', 'NEXT_LINE', 'PREVIOUS_PAGE', 'NEXT_PAGE'];
export const DELETES = ['NEXT_CHARACTER', 'PREVIOUS_CHARACTER', 'NEXT_WORD', 'PREVIOUS_WORD'];

/** Puts the two ends inside the text, whatever was done to it meanwhile. */
export function settle(t) {
  t.body ??= '';
  for (const key of ['anchor', 'caret']) t[key] = Math.max(0, Math.min(t.body.length, Math.round(Number(t[key]) || 0)));
  return t;
}
export const rangeOf = (t) => [Math.min(t.anchor, t.caret), Math.max(t.anchor, t.caret)];
export const selectedText = (t) => t.body.slice(...rangeOf(t));
export const lineStart = (body, at) => body.lastIndexOf('\n', at - 1) + 1;
export const lineEnd = (body, at) => { const i = body.indexOf('\n', at); return i < 0 ? body.length : i; };
/** Line and column, from 0. */
export const placeOf = (body, at) => { let line = 0; for (let i = body.indexOf('\n'); i >= 0 && i < at; i = body.indexOf('\n', i + 1)) line++; return [line, at - lineStart(body, at)]; };
export function offsetOf(body, line, column = 0) {
  let at = 0;
  for (let i = 0; i < line; i++) { const next = body.indexOf('\n', at); if (next < 0) break; at = next + 1; }
  return Math.min(at + Math.max(0, column), lineEnd(body, at));
}
const put = (t, anchor, caret = anchor) => { t.anchor = anchor; t.caret = caret; return settle(t); };

/** Puts text in place of the selection. With `over` it goes over what follows on the line instead of pushing it on. */
export function insert(t, text, over = false) {
  let [a, b] = rangeOf(t);
  if (over && a === b) b = Math.min(lineEnd(t.body, a), a + (text.includes('\n') ? text.indexOf('\n') : text.length));
  t.body = t.body.slice(0, a) + text + t.body.slice(b);
  put(t, a + text.length);
  return true;
}

const CLASSES = [[/[,.]/, 1], [/[{}[\]()]/, 2], [/[+\-=~%/<>^*&|]/, 3], [/['"]/, 4], [/\s/, 5], [/[\\@#$:;?!£€]/, 6]];
const classOf = (c) => (c === undefined ? 0 : CLASSES.find(([re]) => re.test(c))?.[1] ?? 7);
/** How far a cursor inside one line goes by words. */
function wordStep(line, at, forward) {
  let i = at + (forward ? 1 : -1);
  const kind = classOf(line[forward ? i : i - 1]);
  while (forward ? i < line.length : i > 0) { if (classOf(line[forward ? i : i - 1]) !== kind) break; i += forward ? 1 : -1; }
  return i;
}
/** At an indent made of spaces, one step is one indent: how many characters that is, 0 for elsewhere. */
function indentStep(t, at, forward) {
  if (t.tabs) return 0;
  const from = lineStart(t.body, at);
  const column = at - from;
  if (/[^ ]/.test(t.body.slice(from, at))) return 0;
  if (!forward) return column ? (column - 1) % TAB + 1 : 0;
  const n = TAB - (column % TAB);
  return t.body.slice(at, at + n) === ' '.repeat(n) ? n : 0;
}
function stepFrom(t, at, type) {
  const { body } = t;
  const forward = type.startsWith('NEXT');
  const [from, to] = [lineStart(body, at), lineEnd(body, at)];
  if (type.endsWith('CHARACTER')) return Math.max(0, Math.min(body.length, at + (forward ? 1 : -1) * (indentStep(t, at, forward) || 1)));
  if (forward) {
    if (at < to) return from + wordStep(body.slice(from, to), at - from, true);
    if (at >= body.length) return at;
    return lineEnd(body, at + 1) === at + 1 ? at + 1 : stepFrom(t, at + 1, type);
  }
  if (at > from) return from + wordStep(body.slice(from, to), at - from, false);
  if (!at) return 0;
  return lineStart(body, at - 1) === at - 1 ? at - 1 : stepFrom(t, at - 1, type);
}

/** Moves the cursor; `select` leaves the other end of the selection where it is. `page` is how many lines a page has. */
export function move(t, type, { select = false, page = 20 } = {}) {
  settle(t);
  const { body } = t;
  const [a, b] = rangeOf(t);
  const held = !select && a !== b;
  const at = !held || type.startsWith('LINE') ? t.caret : type.startsWith('PREVIOUS') ? a : b;
  const byLines = (n) => { const [line, column] = placeOf(body, at); return line + n < 0 ? (n < -1 ? 0 : at) : offsetOf(body, line + n, line + n > placeOf(body, body.length)[0] ? Infinity : column); };
  const to = { LINE_BEGIN: () => lineStart(body, at), LINE_END: () => lineEnd(body, at), FILE_TOP: () => 0, FILE_BOTTOM: () => body.length, PREVIOUS_LINE: () => byLines(-1), NEXT_LINE: () => (lineEnd(body, at) === body.length ? at : byLines(1)),
    PREVIOUS_PAGE: () => byLines(-page), NEXT_PAGE: () => byLines(page) }[type]?.()
    // Without reaching further, leaving a selection by the arrows stops at its end.
    ?? (held && type.endsWith('CHARACTER') ? at : stepFrom(t, at, type));
  put(t, select ? t.anchor : to, to);
  return true;
}

/** Deletes the selection, or what lies next to the cursor. */
export function remove(t, type = 'NEXT_CHARACTER') {
  settle(t);
  let [a, b] = rangeOf(t);
  if (a === b) { const to = stepFrom(t, a, type); [a, b] = [Math.min(a, to), Math.max(a, to)]; }
  if (a === b) return false;
  t.body = t.body.slice(0, a) + t.body.slice(b);
  put(t, a);
  return true;
}

/** The lines the selection touches: their number and text, where the first one starts, and where the last one ends. */
function blockOf(t) {
  const [a, b] = rangeOf(t);
  const from = lineStart(t.body, a);
  const to = lineEnd(t.body, b);
  return { from, to, lines: t.body.slice(from, to).split('\n') };
}
/** Rewrites those lines; each end of the selection moves with its line. `stay`: a selection's start at a line's start stays there. */
function rewrite(t, change) {
  const { from, to, lines } = blockOf(t);
  const next = lines.map(change);
  const spread = t.anchor !== t.caret;
  const moved = (at, first) => {
    const [line, column] = placeOf(t.body.slice(from), at - from);
    const grown = next[line].length - lines[line].length;
    const before = next.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    return from + before + (first && spread && !column ? 0 : Math.max(0, column + grown));
  };
  const back = t.caret < t.anchor;
  const [anchor, caret] = [moved(t.anchor, !back), moved(t.caret, back)];
  t.body = t.body.slice(0, from) + next.join('\n') + t.body.slice(to);
  // The selection ends up running forward, as the reference leaves it.
  put(t, Math.min(anchor, caret), Math.max(anchor, caret));
  return next.some((l, i) => l !== lines[i]);
}

/** Indents the selected lines, or puts in spaces up to the next stop. */
export function indent(t) {
  settle(t);
  if (t.anchor !== t.caret) return rewrite(t, (l) => (l ? unitOf(t) + l : l));
  const column = t.caret - lineStart(t.body, t.caret);
  return insert(t, t.tabs ? '\t' : ' '.repeat(TAB - (column % TAB)));
}
export const unindent = (t) => rewrite(settle(t), (l) => (l.startsWith(unitOf(t)) ? l.slice(unitOf(t).length) : l));

/** Comments lines out or back in. Switching takes them in only when every line that says anything is out. */
export function comment(t, type = 'TOGGLE', mark = '#') {
  settle(t);
  const out = type === 'TOGGLE' ? !blockOf(t).lines.every((l) => !l || l.startsWith(mark)) : type === 'COMMENT';
  return rewrite(t, (l) => (out ? (l ? mark + l : l) : l.startsWith(mark) ? l.slice(mark.length) : l));
}

/** Moves the selected lines past the line above or below them. */
export function moveLines(t, direction = 'DOWN') {
  settle(t);
  const { from, to } = blockOf(t);
  const block = t.body.slice(from, to);
  const ends = rangeOf(t);
  if (direction === 'UP') {
    if (!from) return false;
    const start = lineStart(t.body, from - 1);
    const above = t.body.slice(start, from - 1);
    t.body = `${t.body.slice(0, start)}${block}\n${above}${t.body.slice(to)}`;
    put(t, ...ends.map((x) => x - above.length - 1));
    return true;
  }
  if (to >= t.body.length) return false;
  const end = lineEnd(t.body, to + 1);
  const below = t.body.slice(to + 1, end);
  t.body = `${t.body.slice(0, from)}${below}\n${block}${t.body.slice(end)}`;
  put(t, ...ends.map((x) => x + below.length + 1));
  return true;
}
/** A copy of the cursor's line under it; not of several lines. */
export function duplicateLine(t) {
  settle(t);
  const { from, to, lines } = blockOf(t);
  if (lines.length > 1) return false;
  t.body = `${t.body.slice(0, to)}\n${t.body.slice(from, to)}${t.body.slice(to)}`;
  return true;
}

/** A new line, indented like this one: one step more after a colon, one less after a statement that ends a block. */
export function lineBreak(t) {
  settle(t);
  if (t.anchor !== t.caret) {
    // A selection is replaced first; the line that comes of it says how far to indent.
    const [a] = rangeOf(t);
    remove(t);
    t.caret = t.anchor = a;
  }
  const from = lineStart(t.body, t.caret);
  const before = t.body.slice(from, t.caret);
  const unit = unitOf(t);
  let lead = before.match(t.tabs ? /^\t*/ : /^ */)[0];
  const said = before.replace(/(["'])(?:\\.|(?!\1).)*\1/g, 's').replace(/#.*$/, '').trim();
  if (said.endsWith(':')) lead += unit;
  else if (/^(return|continue|break|pass|yield)\b/.test(t.body.slice(from, lineEnd(t.body, from)).trim())) lead = lead.slice(unit.length);
  return insert(t, `\n${lead}`);
}

export const selectAll = (t) => put(t, 0, t.body.length);
export const selectLine = (t) => { settle(t); const [a, b] = rangeOf(t); return put(t, lineStart(t.body, a), lineEnd(t.body, b)); };
export function selectWord(t, at = t.caret) {
  const { body } = t;
  const kind = classOf(body[at] === '\n' ? undefined : body[at]) || classOf(body[at - 1]);
  let [a, b] = [at, at];
  while (a > 0 && body[a - 1] !== '\n' && classOf(body[a - 1]) === kind) a--;
  while (b < body.length && body[b] !== '\n' && classOf(body[b]) === kind) b++;
  return put(t, a, b);
}
export const jump = (t, line) => put(t, offsetOf(settle(t).body, Math.max(1, line) - 1));

/** Turns the indents into tabs, or every tab into spaces up to its stop. */
export function convertWhitespace(t, type = 'SPACES') {
  settle(t);
  const ends = [t.anchor, t.caret].map((x) => placeOf(t.body, x));
  const flat = (line) => { let out = ''; for (const c of line) out += c === '\t' ? ' '.repeat(TAB - (out.length % TAB)) : c; return out; };
  const before = t.body;
  t.body = before.split('\n').map((line) => {
    const even = flat(line);
    if (type === 'SPACES') return even;
    const lead = flat(line.match(/^[ \t]*/)[0]).length;
    return '\t'.repeat(Math.floor(lead / TAB)) + ' '.repeat(lead % TAB) + line.replace(/^[ \t]*/, '');
  }).join('\n');
  t.tabs = type === 'TABS';
  put(t, ...ends.map(([l, c]) => offsetOf(t.body, l, c)));
  return true;
}

/** Every place where `needle` is, in order: [start, end). */
export function findAll(body, needle, { matchCase = false } = {}) {
  if (!needle) return [];
  const [text, want] = matchCase ? [body, needle] : [body.toLowerCase(), needle.toLowerCase()];
  // Lower case can be longer than the text itself in a few scripts: then letters are compared as they are.
  if (text.length !== body.length) return findAll(body, needle, { matchCase: true });
  const out = [];
  for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + want.length)) out.push([i, i + want.length]);
  return out;
}
/** Selects the next place after the cursor. `wrap` goes on from the top. */
export function findNext(t, needle, { matchCase = false, wrap = true } = {}) {
  settle(t);
  const all = findAll(t.body, needle, { matchCase });
  const hit = all.find(([a]) => a >= rangeOf(t)[1]) ?? (wrap ? all[0] : null);
  if (!hit) return false;
  put(t, ...hit);
  return true;
}
/** Replaces the selection when it is what is looked for, and goes to the next one. */
export function replaceNext(t, needle, by, options = {}) {
  settle(t);
  const same = options.matchCase ? selectedText(t) === needle : selectedText(t).toLowerCase() === needle.toLowerCase();
  if (needle && same) insert(t, by);
  else if (!needle) return false;
  return findNext(t, needle, options) || same;
}
export function replaceAll(t, needle, by, options = {}) {
  settle(t);
  const all = findAll(t.body, needle, options);
  if (!all.length) return 0;
  let out = '';
  let from = 0;
  for (const [a, b] of all) { out += t.body.slice(from, a) + by; from = b; }
  const end = out.length;
  t.body = out + t.body.slice(from);
  put(t, end);
  return all.length;
}

// ─────────────── words and colours

const PY = { key: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case',
  own: 'True False None self bpy print len range int float str bool list dict tuple set abs min max sum round sorted reversed enumerate zip map filter any all isinstance getattr setattr hasattr super open repr type object' };
const JS = { key: 'break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await',
  own: 'true false null undefined bpy print console Math Object Array Map Set String Number Boolean JSON Promise Symbol NaN Infinity' };
const OSL = { key: 'break closure color continue do else emit float for if illuminance illuminate int matrix normal output point public return string struct vector void while shader surface displacement volume',
  own: 'P I N Ng dPdu dPdv Ps u v time dtime dPdtime Ci M_PI M_2PI M_E noise mix texture diffuse microfacet emission transparent refraction dot cross normalize length sin cos tan pow sqrt fmod floor ceil clamp smoothstep abs min max' };
const LANGUAGES = { py: PY, js: JS, mjs: JS, osl: OSL, glsl: OSL };
const sets = new Map();
/** Which language a text's name says it is written in: 'py', 'js', 'osl', or '' for plain text. */
export const languageOf = (name = '') => { const e = name.split('.').pop().toLowerCase(); return LANGUAGES[e] ? (e === 'mjs' ? 'js' : e) : name.includes('.') ? '' : 'py'; };
const wordsOf = (language) => {
  if (!sets.has(language)) { const l = LANGUAGES[language] ?? { key: '', own: '' }; sets.set(language, { key: new Set(l.key.split(' ')), own: new Set(l.own.split(' ')) }); }
  return sets.get(language);
};
/** The mark that turns a line into a comment. */
export const commentMark = (name) => (['py', ''].includes(languageOf(name)) ? '#' : '//');

/**
 * The colours of a text: [{ text, kind }] covering it all. Kinds: '' plain, 'key' a word of the language, 'own' a built-in name, 'num', 'str', 'rem' a
 * comment, 'sym' a sign, 'dec' a decorator.
 */
export function colourise(body, language) {
  if (!language) return [{ text: body, kind: '' }];
  const { key, own } = wordsOf(language);
  const rem = language === 'py' ? '#[^\\n]*' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)';
  const long = language === 'py' ? `"""[\\s\\S]*?(?:"""|$)|'''[\\s\\S]*?(?:'''|$)|` : language === 'js' ? '`(?:\\\\[\\s\\S]|[^`\\\\])*(?:`|$)|' : '';
  const re = new RegExp(`(${rem})|(${long}"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?)|(\\b(?:0[xXbBoO][\\da-fA-F_]+|\\d[\\d_]*(?:\\.[\\d_]*)?(?:[eE][+-]?\\d+)?)\\b)|([\\p{L}_$][\\p{L}\\p{N}_$]*)|${language === 'py' ? '(@[\\w.]+)' : '(\\b\\B)'}|([+\\-=~%/<>^*&|!:;,.()[\\]{}]+)`, 'gu');
  const out = [];
  const add = (text, kind) => { if (!text) return; if (out.at(-1)?.kind === kind) out.at(-1).text += text; else out.push({ text, kind }); };
  let from = 0;
  for (const m of body.matchAll(re)) {
    add(body.slice(from, m.index), '');
    const word = m[4];
    add(m[0], m[1] ? 'rem' : m[2] ? 'str' : m[3] ? 'num' : word ? (key.has(word) ? 'key' : own.has(word) ? 'own' : '') : m[5] ? 'dec' : 'sym');
    from = m.index + m[0].length;
  }
  add(body.slice(from), '');
  return out;
}

/** The name being written before a place: 'bpy.ops.me' → { start, path: ['bpy', 'ops'], word: 'me' }. */
export function wordBefore(body, at) {
  const [whole] = body.slice(lineStart(body, at), at).match(/(?:[\p{L}_$][\p{L}\p{N}_$]*\.)*[\p{L}_$]?[\p{L}\p{N}_$]*$/u);
  const parts = whole.split('.');
  const word = parts.pop();
  return { start: at - word.length, path: parts, word };
}
/** Words that could follow: the text's own, then the language's. `names(path)` gives what is inside a dotted name. */
export function completions(body, at, language, names = () => null) {
  const { start, path, word } = wordBefore(body, at);
  let pool;
  if (path.length) pool = names(path) ?? [];
  else {
    if (!word) return { start, word, list: [] };
    const { key, own } = wordsOf(language);
    pool = [...new Set([...(body.slice(0, start) + ' ' + body.slice(at)).match(/[\p{L}_$][\p{L}\p{N}_$]*/gu) ?? []])].sort().concat([...key, ...own], names([]) ?? []);
  }
  const low = word.toLowerCase();
  return { start, word, list: [...new Set(pool)].filter((x) => x !== word && x.toLowerCase().startsWith(low)) };
}
/** The longest start all of them share. */
export const sharedStart = (list) => list.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }, list[0] ?? '');
