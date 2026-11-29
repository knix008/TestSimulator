// Lists the text keys the sources use that no dictionary has (Korean or English): literal t('key') calls, the
// command table's label keys, and the families built from ids (menus, panels, kinds, text operations …).
// Usage: node scripts/i18n-keys.mjs [--all]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : []; });
const files = walk(path.join(root, 'src')).filter((f) => !f.includes(`${path.sep}i18n${path.sep}`) && !f.endsWith('i18n.js'));
const used = new Set();
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
  for (const m of s.matchAll(/label: '([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
  for (const m of s.matchAll(/titleKey[^']*'([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
  for (const m of s.matchAll(/showError\('([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
  for (const m of s.matchAll(/withProgress\('([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
}
const families = {
  menu: ['file', 'edit', 'search', 'project', 'format', 'view', 'tools', 'help', 'home'],
  kind: ['function', 'method', 'prototype', 'class', 'struct', 'union', 'enum', 'enumerator', 'interface', 'trait', 'impl', 'extension', 'namespace', 'module', 'package', 'macro', 'typedef', 'variable', 'constant', 'field', 'property', 'heading', 'section', 'key', 'selector', 'label', 'target', 'table', 'view', 'index', 'procedure', 'trigger', 'stage', 'element'],
  panel: ['symbols', 'relations', 'bookmarks', 'clips', 'info', 'symbolsShort', 'relationsShort', 'bookmarksShort', 'clipsShort', 'infoShort', 'explorer'],
  bottom: ['messages', 'results', 'context', 'output', 'console', 'info'],
  'project.kind': ['si4', 'si3', 'list'],
  palette: ['default', 'sourceInsight', 'ultraEdit', 'monokai', 'solarized', 'github', 'mono'],
  eol: ['crlf', 'lf', 'cr'],
  format: ['jsonFormat', 'jsonMinify', 'jsonSort', 'xmlFormat', 'xmlMinify', 'reindent'],
  'relations': ['callers', 'callees', 'refs', 'types', 'callersShort', 'calleesShort', 'refsShort', 'typesShort'],
  'relations.empty': ['callers', 'callees', 'refs', 'types'],
  'start.toolName': ['symbolBrowse', 'findInFiles', 'compare', 'sort', 'columns', 'encoding', 'stats', 'charmap', 'hash', 'macros', 'script', 'snippets', 'usertools', 'foldercompare'],
  'start.tool': ['symbolBrowse', 'findInFiles', 'compare', 'sort', 'columns', 'encoding', 'stats', 'charmap', 'hash', 'macros', 'script', 'snippets', 'usertools', 'foldercompare'],
  sample: ['c', 'cpp', 'java', 'python', 'javascript', 'go', 'rust', 'html', 'sql', 'markdown', 'json', 'korean'],
  fc: ['same', 'different', 'onlyA', 'onlyB'],
  'tutorial.chapter': ['start', 'editor', 'browse', 'search', 'tools', 'finish'],
  textop: ['sortAsc', 'sortDesc', 'sortNumeric', 'sortLength', 'sortNatural', 'sortReverse', 'shuffle', 'uniqueLines', 'uniqueAdjacent', 'duplicatesOnly', 'trimTrailing', 'trimLeading', 'trimBoth', 'removeBlank', 'collapseBlank', 'tabsToSpaces', 'spacesToTabs', 'leadingSpacesToTabs', 'upper', 'lower', 'title', 'sentence', 'invert', 'camel', 'pascal', 'snake', 'kebab', 'constant', 'joinLines', 'wrap', 'numberLines', 'unnumberLines', 'reverseChars', 'base64Encode', 'base64Decode', 'urlEncode', 'urlDecode', 'htmlEscape', 'htmlUnescape', 'jsonEscape', 'jsonUnescape', 'cEscape', 'cUnescape', 'hexEncode', 'hexDecode', 'rot13', 'toAsciiOnly', 'toFullwidth', 'toHalfwidth', 'csvToTsv', 'tsvToCsv', 'alignColumns', 'insertColumn', 'fillColumn', 'numberColumn', 'deleteColumn'],
  submenu: ['openMore', 'exportAs', 'projectMenu', 'selection', 'lines', 'comment', 'folding', 'case', 'whitespace', 'lineOps', 'encode', 'formatting', 'eols', 'encodings', 'reopenAs', 'languages', 'languagesAll', 'palettes', 'tabsize', 'display', 'bookmarksMenu', 'rightTabs', 'bottomTabs', 'zoom', 'appearance', 'macroMenu', 'relationsMenu'],
};
for (const [prefix, ids] of Object.entries(families)) for (const id of ids) used.add(`${prefix}.${id}`);
const tut = readFileSync(path.join(root, 'src/ui/tutorial.js'), 'utf8');
for (const m of tut.matchAll(/\{ id: '([a-zA-Z]+)', chapter/g)) { used.add(`tutorial.${m[1]}.title`); used.add(`tutorial.${m[1]}.text`); }
const progress = readFileSync(path.join(root, 'src/core/core.js'), 'utf8').match(/LONG_METHODS = new Set\(\[([^\]]*)\]/)[1].match(/'([a-zA-Z]+)'/g).map((x) => x.slice(1, -1));
for (const m of progress) used.add(`progress.method.${m}`);

const dict = await import(`file://${path.join(root, 'src/i18n/ko.js').replace(/\\/g, '/')}`);
const base = await import(`file://${path.join(root, 'src/i18n/base-texts.js').replace(/\\/g, '/')}`);
const enDict = await import(`file://${path.join(root, 'src/i18n/en.js').replace(/\\/g, '/')}`);
const have = new Set([...Object.keys(dict.default), ...Object.keys(base.ko)]);
const haveEn = new Set([...Object.keys(enDict.default), ...Object.keys(base.en)]);
let app = new Set();
if (!process.argv.includes('--shell-only')) {
  globalThis.document = undefined;
  const texts = readFileSync(path.join(root, 'src/i18n/app-texts.js'), 'utf8');
  for (const m of texts.matchAll(/'([a-zA-Z0-9_.]+)': \[/g)) app.add(m[1]);
}
const missing = [...used].filter((k) => !app.has(k) && !(have.has(k) && haveEn.has(k))).sort();
console.log(missing.join('\n'));
console.error(`${missing.length} missing of ${used.size} used`);
