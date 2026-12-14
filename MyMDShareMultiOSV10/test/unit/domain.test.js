// The small pure parts: front matter, note metadata, search, dates, paths, shortcuts, slides,
// math, diagrams, code colouring, ZIP files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { guessType, parseYaml, propertyAliases, propertyTags, setFrontmatter, splitFrontmatter, stringifyYaml } from '../../src/domain/frontmatter.js';
import { parseNote, tagParents } from '../../src/domain/metadata.js';
import { fuzzy, parseQuery, queryTerms, searchFiles, SORTS } from '../../src/domain/search.js';
import { addDays, applyTemplate, formatDate, isoWeek, parseDate } from '../../src/domain/dates.js';
import { basename, cleanName, dirname, extname, isCanvas, isImage, isNote, join, normalize, relativePath, stem, uniquePath } from '../../src/domain/paths.js';
import { conflicts, effectiveKeys, keyFromEvent, normalizeKey } from '../../src/domain/hotkeys.js';
import { splitSlides } from '../../src/notes/slides.js';
import { texToMathml } from '../../src/domain/tex.js';
import { renderDiagram } from '../../src/domain/diagrams.js';
import { highlightCode, languageOf } from '../../src/domain/highlight.js';
import { zip } from '../../src/export/files.js';

test('front matter: split, read, write back, and keep the body', () => {
  const s = splitFrontmatter('---\na: 1\n---\nbody');
  assert.deepEqual(s.frontmatter, { a: 1 });
  assert.equal(s.body, 'body');
  assert.equal(s.bodyStart, 3);
  assert.equal(splitFrontmatter('no front matter').frontmatter, null);
  assert.equal(setFrontmatter('---\na: 1\n---\nbody', { a: 2, t: ['x'] }), '---\na: 2\nt: \n  - x\n---\nbody');
  assert.match(setFrontmatter('body only', { k: 'v' }), /^---\nk: v\n---\nbody only$/);
});

test('YAML: numbers, booleans, dates as text, inline and block lists, round trip', () => {
  const y = parseYaml('a: 1\nb: [x, y]\nc: true\nd: 2024-01-02\ne:\n  - p\n  - q\nf: "quoted: text"\n');
  assert.deepEqual(y, { a: 1, b: ['x', 'y'], c: true, d: '2024-01-02', e: ['p', 'q'], f: 'quoted: text' });
  assert.deepEqual(parseYaml(stringifyYaml(y)), y);
});

test('property types are guessed from the name and the value', () => {
  assert.equal(guessType('tags', 'x'), 'tags');
  assert.equal(guessType('aliases', []), 'list');
  assert.equal(guessType('n', 3), 'number');
  assert.equal(guessType('b', false), 'checkbox');
  assert.equal(guessType('d', '2026-12-13'), 'date');
  assert.equal(guessType('dt', '2026-12-13T10:00'), 'datetime');
  assert.equal(guessType('s', 'words'), 'text');
  assert.deepEqual(propertyTags({ tags: ['a', '#b'] }), ['a', 'b']);
  assert.deepEqual(propertyAliases({ aliases: 'One' }), ['One']);
});

test('note metadata: links with their place, embeds, tags, headings, blocks, tasks', () => {
  const m = parseNote('---\ntags: [p]\naliases: [Al]\n---\n# H1\n## H2\ntext [[A]] [[B#h|b]] ![[img.png]] #t1 #t2/sub [md](C.md) ^id1\n- [ ] t\n- [x] done\n');
  assert.deepEqual(m.aliases, ['Al']);
  const links = m.links.map((l) => [l.path, l.embed, l.kind]);
  assert.deepEqual(links.slice(0, 3), [['A', false, 'wiki'], ['B', false, 'wiki'], ['img.png', true, 'wiki']]);
  assert.ok(m.links.some((l) => l.path === 'C.md' && l.kind === 'md'), JSON.stringify(m.links.map((l) => l.kind)));
  assert.equal(m.links[0].line, 6);
  const tags = m.tags.map((t) => t.tag);
  for (const t of ['p', 't1', 't2/sub']) assert.ok(tags.includes(t), `${t} in ${tags}`);
  assert.deepEqual(m.headings.map((h) => h.text), ['H1', 'H2']);
  assert.ok(m.blocks.some((b) => b.id === 'id1'));
  assert.deepEqual(m.tasks.map((t) => t.done), [false, true]);
  assert.deepEqual(tagParents('a/b/c'), ['a', 'a/b', 'a/b/c']);
});

const FILES = [
  { path: 'a/One.md', text: '---\ntags: [x]\nstatus: done\n---\nhello world\n- [ ] todo item\n## Head\nline two Hello', mtime: 2, ctime: 1 },
  { path: 'Two.md', text: '#y foo bar\nworld peace', mtime: 1, ctime: 2 },
].map((f) => ({ ...f, meta: parseNote(f.text) }));
const found = (q, options) => searchFiles(q, FILES, options).map((r) => r.path);

test('search: words, phrases, exclusion, OR, regular expressions, case', () => {
  assert.deepEqual(found('hello'), ['a/One.md']);
  assert.deepEqual(found('"hello world"'), ['a/One.md']);
  assert.deepEqual(found('world -hello'), ['Two.md']);
  assert.deepEqual(found('hello OR peace'), ['a/One.md', 'Two.md']);
  assert.deepEqual(found('/w.rld/'), ['a/One.md', 'Two.md']);
  assert.deepEqual(searchFiles('match-case:Hello', FILES)[0].matches.length, 1);
  assert.deepEqual(found(''), []);
});

test('search operators: file, path, content, line, section, tag, task, property', () => {
  assert.deepEqual(found('file:two'), ['Two.md']);
  assert.deepEqual(found('path:a'), ['a/One.md']);
  assert.deepEqual(found('content:peace'), ['Two.md']);
  assert.deepEqual(found('line:(foo bar)'), ['Two.md']);
  assert.deepEqual(found('section:(head hello)'), ['a/One.md']);
  assert.deepEqual(found('tag:#x'), ['a/One.md']);
  assert.deepEqual(found('tag:y'), ['Two.md']);
  assert.deepEqual(found('task:todo'), ['a/One.md']);
  assert.deepEqual(found('[status:done]'), ['a/One.md']);
  assert.deepEqual(found('[status:open]'), []);
});

test('search sorting and the highlighted words', () => {
  assert.deepEqual(SORTS, ['name', 'name-desc', 'modified', 'modified-old', 'created', 'created-old']);
  assert.deepEqual(found('world', { sort: 'modified' }), ['a/One.md', 'Two.md']);
  assert.deepEqual(found('world', { sort: 'created' }), ['Two.md', 'a/One.md']);
  assert.deepEqual(queryTerms(parseQuery('foo "bar baz" -qux').tree), ['foo', 'bar baz']);
});

test('fuzzy matching for the quick switcher: contiguous first, then initials', () => {
  assert.deepEqual(fuzzy('here', 'Start here').positions, [6, 7, 8, 9]);
  const loose = fuzzy('stt', 'Start here');
  assert.ok(loose && loose.positions.length === 3);
  assert.ok(fuzzy('art', 'Start').score > loose.score);
  assert.equal(fuzzy('zzz', 'Start').score, -1, 'no match');
});

test('dates: formats, parsing, ISO weeks, templates', () => {
  const d = new Date(2026, 11, 13, 9, 5);
  assert.equal(formatDate(d, 'YYYY-MM-DD ddd HH:mm'), '2026-12-13 Sun 09:05');
  assert.equal(formatDate(d, 'YYYY/MM/DD'), '2026/12/13');
  const p = parseDate('2026-12-13', 'YYYY-MM-DD');
  assert.equal(p.getFullYear(), 2026); assert.equal(p.getMonth(), 11); assert.equal(p.getDate(), 13);
  assert.equal(parseDate('nope', 'YYYY-MM-DD'), null);
  assert.deepEqual(isoWeek(new Date(2026, 0, 1)), { week: 1, year: 2026 });
  assert.deepEqual(isoWeek(new Date(2027, 0, 1)), { week: 53, year: 2026 });
  assert.equal(addDays(new Date(2026, 11, 31), 1).getFullYear(), 2027);
  assert.equal(applyTemplate('{{title}} {{date}} {{time:HH}}', { title: 'T', date: new Date(2026, 0, 2, 3, 4) }), 'T 2026-01-02 03');
});

test('paths: parts, joining, cleaning, relative links, free names, kinds', async () => {
  assert.deepEqual([basename('a/b.md'), dirname('a/b.md'), extname('a/b.md'), stem('a/b.md')], ['b.md', 'a', 'md', 'b']);
  assert.equal(join('a', '../b', 'c.md'), 'b/c.md');
  assert.equal(normalize('a//./b/../c'), 'a/c');
  assert.equal(cleanName('a:b?c'), 'a-b-c');
  assert.equal(relativePath('a/b/c.md', 'a/d/e.png'), '../d/e.png');
  assert.equal(await uniquePath('a.md', (p) => p === 'a.md' || p === 'a 1.md'), 'a 2.md');
  assert.ok(isNote('x.md') && !isNote('x.canvas'));
  assert.ok(isCanvas('x.canvas'));
  assert.ok(isImage('x.PNG'));
});

test('shortcuts: canonical text, from key events (Cmd = Ctrl), defaults and clashes', () => {
  assert.equal(normalizeKey('shift+ctrl+p'), 'Ctrl+Shift+P');
  assert.equal(normalizeKey('cmd+k'), 'Ctrl+K');
  assert.equal(keyFromEvent({ key: 'p', code: 'KeyP', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+P');
  assert.equal(keyFromEvent({ key: '!', code: 'Digit1', shiftKey: true }), 'Shift+1');
  assert.equal(keyFromEvent({ key: 'Control', code: 'ControlLeft', ctrlKey: true }), '');
  const catalog = [{ id: 'a', defaultKey: 'Ctrl+N' }, { id: 'b', defaultKey: 'Ctrl+O' }, { id: 'c', defaultKey: '' }];
  const keys = effectiveKeys(catalog, { b: 'ctrl+n', c: 'Alt+C' });
  assert.deepEqual(keys, { a: 'Ctrl+N', b: 'Ctrl+N', c: 'Alt+C' });
  assert.deepEqual([...conflicts(keys)], [['Ctrl+N', ['a', 'b']]]);
});

test('slides: a line of --- splits the note, front matter is not a slide', () => {
  assert.equal(splitSlides('---\ntags: [a]\n---\n# A\n\n---\n\n# B\n\n---\n# C').length, 3);
  assert.equal(splitSlides('# Only one').length, 1);
});

test('math: TeX becomes MathML (fractions, roots, scripts, Greek, display)', () => {
  const m = texToMathml('\\frac{a}{b}+\\sqrt{x}+x^2_i+\\alpha', true);
  assert.match(m, /^<math[^>]*display="block"/);
  for (const tag of ['<mfrac>', '<msqrt>', '<msubsup>|<msup>', 'α']) assert.match(m, new RegExp(tag));
  assert.match(texToMathml('x', false), /^<math(?![^>]*display="block")/);
});

test('diagrams: flowcharts and sequence diagrams become SVG; unknown kinds say so', () => {
  const flow = renderDiagram('graph TD\nA[Start] --> B{Choice}\nB -->|yes| C\nB -->|no| D');
  assert.match(flow, /^<svg class="dg"/);
  for (const label of ['Start', 'Choice', 'yes']) assert.match(flow, new RegExp(label));
  assert.match(renderDiagram('sequenceDiagram\nAlice->>Bob: hi\nBob-->>Alice: hello'), /Alice[\s\S]*Bob[\s\S]*hi/);
  assert.doesNotMatch(renderDiagram('nonsense diagram'), /^<svg class="dg"[^>]*>[\s\S]*<\/svg>$/);
});

test('code colouring: keywords, numbers, comments, strings; text is escaped', () => {
  assert.equal(highlightCode('const a = 1; // c', 'js'), '<span class="tok-kw">const</span> a <span class="tok-op">=</span> <span class="tok-num">1</span>; <span class="tok-com">// c</span>');
  assert.equal(languageOf('py'), 'python');
  assert.doesNotMatch(highlightCode('"<b>"', 'js'), /<b>/);
  assert.doesNotMatch(highlightCode('<b>', 'nolanguage'), /<b>/);
});

test('ZIP: stored entries with UTF-8 names that read back', () => {
  const bytes = zip([{ name: '노트.md', data: 'hello' }, { name: 'a/b.txt', data: new Uint8Array([1, 2, 3]) }]);
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50, 'local header');
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50, 'end of central directory');
  assert.equal(view.getUint16(end + 10, true), 2, 'two entries');
  assert.equal(new TextDecoder().decode(bytes.slice(30, 30 + view.getUint16(26, true))), '노트.md');
});
