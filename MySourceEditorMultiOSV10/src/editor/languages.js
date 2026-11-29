// Syntax highlighting for each language id of the Rust core (crates/srccore/src/lang.rs — the same ids): a Lezer
// grammar where CodeMirror has one, else a legacy stream mode. Loaded on demand (each is its own chunk).
import { StreamLanguage, LanguageSupport } from '@codemirror/language';
import { streamMode } from '../domain/wordfile.js';

const legacy = (load) => () => load().then((mode) => new LanguageSupport(StreamLanguage.define(mode)));

/** Batch files: comments, labels, variables, keywords (no stock mode). */
const batchMode = {
  name: 'batch',
  startState: () => ({}),
  token(stream) {
    if (stream.sol() && stream.match(/^\s*(rem\s.*|::.*)$/i)) return 'comment';
    if (stream.sol() && stream.match(/^\s*:[\w.-]+/)) return 'labelName';
    if (stream.match(/^%~?[\w]*%?|^![\w]+!/)) return 'variableName';
    if (stream.match(/^"[^"]*"?/)) return 'string';
    if (stream.match(/^@?(echo|set|if|else|for|goto|call|exit|setlocal|endlocal|shift|pause|cd|pushd|popd|not|exist|defined|errorlevel|in|do|start)\b/i)) return 'keyword';
    if (stream.match(/^\d+/)) return 'number';
    stream.next();
    return null;
  },
};

/** Makefiles: comments, variables, targets, recipes. */
const makeMode = {
  name: 'makefile',
  startState: () => ({}),
  token(stream) {
    if (stream.match(/^#.*/)) return 'comment';
    if (stream.sol() && stream.match(/^[\w.%/$(){} -]+(?=\s*::?(?!=))/)) return 'definition';
    if (stream.sol() && stream.match(/^(?:export\s+|override\s+)?[A-Za-z_]\w*(?=\s*(?::=|\?=|\+=|=))/)) return 'variableName';
    if (stream.match(/^\$[({][^)}]*[)}]|^\$[@<^+?*%]/)) return 'variableName.special';
    if (stream.match(/^(ifeq|ifneq|ifdef|ifndef|else|endif|include|-include|define|endef|export|override|vpath)\b/)) return 'keyword';
    if (stream.match(/^"(?:[^"\\]|\\.)*"?|^'[^']*'?/)) return 'string';
    stream.next();
    return null;
  },
};

export const LOADERS = {
  c: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  cpp: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  objc: legacy(() => import('@codemirror/legacy-modes/mode/clike').then((m) => m.objectiveC)),
  csharp: legacy(() => import('@codemirror/legacy-modes/mode/clike').then((m) => m.csharp)),
  java: () => import('@codemirror/lang-java').then((m) => m.java()),
  kotlin: legacy(() => import('@codemirror/legacy-modes/mode/clike').then((m) => m.kotlin)),
  scala: legacy(() => import('@codemirror/legacy-modes/mode/clike').then((m) => m.scala)),
  groovy: legacy(() => import('@codemirror/legacy-modes/mode/groovy').then((m) => m.groovy)),
  dart: legacy(() => import('@codemirror/legacy-modes/mode/clike').then((m) => m.dart)),
  swift: legacy(() => import('@codemirror/legacy-modes/mode/swift').then((m) => m.swift)),
  javascript: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true })),
  typescript: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true, typescript: true })),
  go: () => import('@codemirror/lang-go').then((m) => m.go()),
  rust: () => import('@codemirror/lang-rust').then((m) => m.rust()),
  php: () => import('@codemirror/lang-php').then((m) => m.php()),
  python: () => import('@codemirror/lang-python').then((m) => m.python()),
  ruby: legacy(() => import('@codemirror/legacy-modes/mode/ruby').then((m) => m.ruby)),
  lua: legacy(() => import('@codemirror/legacy-modes/mode/lua').then((m) => m.lua)),
  perl: legacy(() => import('@codemirror/legacy-modes/mode/perl').then((m) => m.perl)),
  julia: legacy(() => import('@codemirror/legacy-modes/mode/julia').then((m) => m.julia)),
  elixir: legacy(() => import('@codemirror/legacy-modes/mode/ruby').then((m) => m.ruby)),
  r: legacy(() => import('@codemirror/legacy-modes/mode/r').then((m) => m.r)),
  matlab: legacy(() => import('@codemirror/legacy-modes/mode/octave').then((m) => m.octave)),
  pascal: legacy(() => import('@codemirror/legacy-modes/mode/pascal').then((m) => m.pascal)),
  vb: legacy(() => import('@codemirror/legacy-modes/mode/vb').then((m) => m.vb)),
  fortran: legacy(() => import('@codemirror/legacy-modes/mode/fortran').then((m) => m.fortran)),
  verilog: legacy(() => import('@codemirror/legacy-modes/mode/verilog').then((m) => m.verilog)),
  vhdl: legacy(() => import('@codemirror/legacy-modes/mode/vhdl').then((m) => m.vhdl)),
  haskell: legacy(() => import('@codemirror/legacy-modes/mode/haskell').then((m) => m.haskell)),
  erlang: legacy(() => import('@codemirror/legacy-modes/mode/erlang').then((m) => m.erlang)),
  shell: legacy(() => import('@codemirror/legacy-modes/mode/shell').then((m) => m.shell)),
  powershell: legacy(() => import('@codemirror/legacy-modes/mode/powershell').then((m) => m.powerShell)),
  batch: legacy(() => Promise.resolve(batchMode)),
  sql: () => import('@codemirror/lang-sql').then((m) => m.sql()),
  asm: legacy(() => import('@codemirror/legacy-modes/mode/gas').then((m) => m.gas)),
  html: () => import('@codemirror/lang-html').then((m) => m.html()),
  xml: () => import('@codemirror/lang-xml').then((m) => m.xml()),
  css: () => import('@codemirror/lang-css').then((m) => m.css()),
  scss: () => import('@codemirror/lang-sass').then((m) => m.sass()),
  less: () => import('@codemirror/lang-less').then((m) => m.less()),
  json: () => import('@codemirror/lang-json').then((m) => m.json()),
  yaml: () => import('@codemirror/lang-yaml').then((m) => m.yaml()),
  toml: legacy(() => import('@codemirror/legacy-modes/mode/toml').then((m) => m.toml)),
  ini: legacy(() => import('@codemirror/legacy-modes/mode/properties').then((m) => m.properties)),
  markdown: () => Promise.all([import('@codemirror/lang-markdown'), import('@codemirror/language-data').catch(() => null)]).then(([m, data]) => m.markdown(data ? { codeLanguages: data.languages } : {})),
  makefile: legacy(() => Promise.resolve(makeMode)),
  cmake: legacy(() => import('@codemirror/legacy-modes/mode/cmake').then((m) => m.cmake)),
  dockerfile: legacy(() => import('@codemirror/legacy-modes/mode/dockerfile').then((m) => m.dockerFile)),
  diff: legacy(() => import('@codemirror/legacy-modes/mode/diff').then((m) => m.diff)),
  plaintext: () => Promise.resolve([]),
};

const cache = new Map();
const userDefs = new Map();

/** The user's languages (UltraEdit wordfiles, src/domain/wordfile.js): highlighting through a stream mode. */
export function registerUserLanguages(defs) {
  for (const id of [...cache.keys()]) if (id.startsWith('user:')) cache.delete(id);
  userDefs.clear();
  for (const d of defs) userDefs.set(d.id, d);
}
export const userLanguage = (id) => userDefs.get(id) ?? null;

/** The highlighting extension of a language (an empty list for plain text or an unknown id). */
export function loadLanguage(id) {
  if (String(id).startsWith('user:')) {
    if (!cache.has(id)) {
      const def = userDefs.get(id);
      // wordfile.js is in the main bundle anyway (code intel, the tool windows): imported directly
      cache.set(id, Promise.resolve(def ? new LanguageSupport(StreamLanguage.define(streamMode(def))) : []));
    }
    return cache.get(id);
  }
  const load = LOADERS[id] ?? LOADERS.plaintext;
  if (!cache.has(id)) cache.set(id, load().catch((error) => { console.warn('language', id, error); cache.delete(id); return []; }));
  return cache.get(id);
}

/** The languages (from the core) grouped for menus: popular first. */
export const POPULAR = ['c', 'cpp', 'csharp', 'java', 'javascript', 'typescript', 'python', 'go', 'rust', 'php', 'kotlin', 'swift', 'html', 'css', 'json', 'xml', 'yaml', 'markdown', 'sql', 'shell', 'plaintext'];

/** Comment tokens for a language, from the core's table (`lineComment`, `blockComment`). */
export function commentsOf(languages, id) {
  const l = languages.find((x) => x.id === id);
  return { line: l?.lineComment ?? null, block: l?.blockComment ?? null };
}
