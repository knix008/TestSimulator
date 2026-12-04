// User-defined languages (Language › Define your language…): a name, file extensions, four keyword
// groups, line and block comments, string quotes, operators and numbers, ignoring case or not. Each
// becomes a highlighter (a CodeMirror stream language) chosen by extension or from the Language menu.
// The definitions are stored with the app's data (localStorage, shared by every window).
import { StreamLanguage } from '@codemirror/language';

const STORE = 'mytextmaster.udl';

const words = (value) => (Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/)).map((w) => w.trim()).filter(Boolean);

/** A definition in its stored shape (missing or broken values get their defaults). */
export function normalizeLanguage(raw = {}) {
  const groups = Array.from({ length: 4 }, (_, i) => words(raw.keywords?.[i]));
  const block = Array.isArray(raw.blockComment) ? raw.blockComment.map(String) : ['', ''];
  return {
    name: String(raw.name ?? '').trim().slice(0, 40),
    extensions: words(raw.extensions).map((e) => e.replace(/^\*?\./, '').toLowerCase()),
    ignoreCase: raw.ignoreCase === true,
    keywords: groups,
    lineComment: words(raw.lineComment),
    blockComment: [block[0] ?? '', block[1] ?? ''],
    strings: words(raw.strings ?? '" \''),
    escape: typeof raw.escape === 'string' ? raw.escape.slice(0, 1) : '\\',
    operators: String(raw.operators ?? '+-*/%=<>!&|^~?:;,.()[]{}'),
    numbers: raw.numbers !== false,
  };
}

export function loadLanguages(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage?.getItem(STORE) ?? '[]');
    return Array.isArray(list) ? list.map(normalizeLanguage).filter((l) => l.name) : [];
  } catch { return []; }
}

export function storeLanguages(list, storage = globalThis.localStorage) {
  try { storage?.setItem(STORE, JSON.stringify(list.map(normalizeLanguage).filter((l) => l.name))); } catch { /* full or private */ }
  built.clear();
}

/** Prefix for user language names in the document's `syntax` (keeps them apart from built-in names). */
export const UDL_PREFIX = 'udl:';

/** The stream-language tokenizer of a definition. */
export function tokenizer(def) {
  const fold = (w) => (def.ignoreCase ? w.toLowerCase() : w);
  const groups = def.keywords.map((list) => new Set(list.map(fold)));
  const styles = ['keyword', 'typeName', 'builtin', 'atom'];
  const lineComments = def.lineComment;
  const [blockOpen, blockClose] = def.blockComment;
  const operators = new Set([...def.operators]);
  return {
    name: def.name,
    startState: () => ({ comment: false, quote: null }),
    token(stream, state) {
      if (state.comment) {
        if (blockClose && stream.skipTo(blockClose)) { stream.match(blockClose); state.comment = false; } else stream.skipToEnd();
        return 'comment';
      }
      if (state.quote) return readString(stream, state, def.escape);
      if (stream.eatSpace()) return null;
      for (const lc of lineComments) if (stream.match(lc)) { stream.skipToEnd(); return 'comment'; }
      if (blockOpen && stream.match(blockOpen)) { state.comment = true; return 'comment'; }
      for (const q of def.strings) if (stream.match(q)) { state.quote = q; return readString(stream, state, def.escape); }
      if (def.numbers && stream.match(/^(?:0x[\da-f]+|\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+)/i)) return 'number';
      if (stream.match(/^[\p{L}_$][\p{L}\p{N}_$-]*/u)) {
        const word = fold(stream.current());
        for (let i = 0; i < groups.length; i += 1) if (groups[i].has(word)) return styles[i];
        return 'variableName';
      }
      const ch = stream.next();
      return operators.has(ch) ? 'operator' : null;
    },
    languageData: { commentTokens: { line: lineComments[0], block: blockOpen ? { open: blockOpen, close: blockClose } : undefined } },
  };
}

function readString(stream, state, escape) {
  const quote = state.quote;
  while (!stream.eol()) {
    if (escape && stream.peek() === escape) { stream.next(); stream.next(); continue; }
    if (stream.match(quote)) { state.quote = null; return 'string'; }
    stream.next();
  }
  return 'string';
}

const built = new Map();

/**
 * The highlighter for `syntax` ('udl:Name') or, without one, for a file name's extension. nameOnly: the
 * language's name instead (status bar). null when no user language applies.
 */
export function userLanguage(syntax, fileName, nameOnly = false) {
  const list = loadLanguages();
  if (!list.length) return null;
  let def = null;
  if (syntax && String(syntax).startsWith(UDL_PREFIX)) def = list.find((l) => l.name === syntax.slice(UDL_PREFIX.length));
  else if (!syntax && fileName) {
    const ext = /\.([^.\\/]+)$/.exec(String(fileName).toLowerCase())?.[1];
    def = ext ? list.find((l) => l.extensions.includes(ext)) : null;
  }
  if (!def) return null;
  if (nameOnly) return def.name;
  const key = JSON.stringify(def);
  if (!built.has(key)) built.set(key, StreamLanguage.define(tokenizer(def)));
  return built.get(key);
}
