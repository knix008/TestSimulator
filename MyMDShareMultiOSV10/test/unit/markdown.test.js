// Markdown reading view: blocks, inline marks, wiki links, embeds, callouts, tasks, math, code,
// footnotes, front matter, headings and the HTML clean-up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { countWords, parseWikiTarget, plainText, renderInline, renderMarkdown, sanitizeHtml, sectionOf, slug } from '../../src/domain/markdown.js';

const html = (text, options = {}) => renderMarkdown(text, options).html;

test('headings carry their line, text and id; the heading list is returned', () => {
  const r = renderMarkdown('# One\n\n## Two words\n\ntext\n\n### Three');
  assert.match(r.html, /<h1 data-line="0" data-heading="One" id="One">One<\/h1>/);
  assert.match(r.html, /<h2[^>]*data-heading="Two words"/);
  assert.deepEqual(r.headings.map((h) => [h.level, h.text]), [[1, 'One'], [2, 'Two words'], [3, 'Three']]);
});

test('front matter is split off and returned, not shown as text', () => {
  const r = renderMarkdown('---\ntags: [a, b]\ntitle: T\n---\n# Body');
  assert.deepEqual(r.frontmatter.tags, ['a', 'b']);
  assert.equal(r.frontmatter.title, 'T');
  assert.doesNotMatch(r.html, /tags:/);
  assert.match(r.html, /<h1/);
});

test('inline marks: bold, italic, strike, highlight, code, links', () => {
  const out = renderInline('**b** *i* ~~s~~ ==h== `c` [x](https://e.com)');
  assert.match(out, /<strong>b<\/strong>/);
  assert.match(out, /<em>i<\/em>/);
  assert.match(out, /<del>s<\/del>|<s>s<\/s>/);
  assert.match(out, /<mark>h<\/mark>/);
  assert.match(out, /<code>c<\/code>/);
  assert.match(out, /href="https:\/\/e\.com"/);
});

test('wiki links: target, heading, block and alias', () => {
  assert.deepEqual(parseWikiTarget('Note#Head|alias'), { path: 'Note', sub: 'Head', alias: 'alias', block: '', heading: 'Head' });
  assert.deepEqual(parseWikiTarget('Note#^blk'), { path: 'Note', sub: '^blk', alias: '', block: 'blk', heading: '' });
  const out = html('see [[Other|shown]] and [[Plain]]');
  assert.match(out, /class="internal-link" data-href="Other"[^>]*>shown<\/a>/);
  assert.match(out, /data-href="Plain"[^>]*>Plain<\/a>/);
});

test('tags become links; a tag needs a letter and stops at punctuation', () => {
  const out = html('#tag and #nested/tag, not #123 or a#b');
  assert.match(out, /data-tag="tag"/);
  assert.match(out, /data-tag="nested\/tag"/);
  assert.doesNotMatch(out, /data-tag="123"/);
  assert.doesNotMatch(out, /data-tag="b"/);
});

test('callouts: type, title, folding, body', () => {
  const out = html('> [!warning]- Careful\n> body text');
  assert.match(out, /class="callout[^"]*" data-callout="warning"/);
  assert.match(out, /Careful/);
  assert.match(out, /body text/);
  const plain = html('> just a quote');
  assert.match(plain, /<blockquote/);
});

test('task lists render check boxes, checked ones checked', () => {
  const out = html('- [ ] open\n- [x] done');
  assert.equal((out.match(/type="checkbox"/g) ?? []).length, 2);
  assert.equal((out.match(/checked/g) ?? []).length >= 1, true);
});

test('ordered, nested and loose lists', () => {
  const out = html('1. one\n2. two\n    - inner\n');
  assert.match(out, /<ol/);
  assert.match(out, /<ul/);
  assert.match(out, /inner/);
});

test('tables with alignment', () => {
  const out = html('| a | b |\n| :-- | --: |\n| 1 | 2 |');
  assert.match(out, /<table/);
  assert.match(out, /<th[^>]*>a<\/th>/);
  assert.match(out, /text-align:\s*right/);
});

test('code blocks keep their language, escape the text and get a copy button in the given language', () => {
  const out = html('```js\nconst a = "<b>";\n```', { copyLabel: '복사' });
  assert.match(out, /<pre[^>]*class="code-block language-js"/);
  assert.match(out, /data-copy-code>복사</);
  assert.doesNotMatch(out, /<b>/);
});

test('math: inline and display are marked for the view (MathML is made there)', () => {
  assert.match(html('Energy $E = mc^2$ here'), /<span class="math">E = mc\^2<\/span>/);
  assert.match(html('$$\n\\frac{a}{b}\n$$'), /<div class="math-block"[^>]*>\\frac\{a\}\{b\}<\/div>/);
  assert.doesNotMatch(html('a $5 and $6 b'), /class="math"/, 'prices are not math');
});

test('footnotes: a reference before its definition is numbered and linked; unknown labels stay text', () => {
  const out = html('Text[^1] and [^x]\n\n[^1]: The note.\n\n```\n[^x]: in code\n```');
  assert.match(out, /<sup class="footnote-ref"><a href="#fn-1" id="fnref-1">\[1\]<\/a><\/sup>/);
  assert.match(out, /<section class="footnotes">[\s\S]*<li id="fn-1">The note\./);
  assert.match(out, /and \[\^x\]/, 'a definition inside code does not count');
});

test('comments (%% … %%) are not shown', () => {
  assert.doesNotMatch(html('visible %%hidden%% text'), /hidden/);
});

test('embeds: images and note embeds are marked for the view to fill', () => {
  const out = html('![[pic.png]]\n\n![[Other note]]');
  assert.match(out, /pic\.png/);
  assert.match(out, /Other note/);
});

test('raw HTML is cleaned: no scripts, no event handlers, no javascript: links', () => {
  const dirty = '<p onclick="x()">a</p><script>alert(1)</script><a href="javascript:alert(1)">l</a><img src=x onerror=alert(1)>';
  const clean = sanitizeHtml(dirty);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /onclick|onerror/i);
  assert.doesNotMatch(clean, /javascript:/i);
});

test('section of a heading: from the heading to the next one of the same level or higher', () => {
  const text = '# A\na1\n## B\nb1\n# C\nc1';
  const s = sectionOf(text, 'B');
  assert.ok(s, 'found');
  const body = typeof s === 'string' ? s : text.split('\n').slice(s.from, s.to + 1).join('\n');
  assert.match(body, /b1/);
  assert.doesNotMatch(body, /c1/);
});

test('word count counts words in any script; plain text drops the marks', () => {
  assert.deepEqual(countWords('one two three'), { words: 3, characters: 13 });
  assert.equal(countWords('한국어 문장 입니다').words, 3);
  assert.equal(countWords('**bold** text').words, 2);
  assert.equal(plainText('**bold** [[link|alias]]').includes('**'), false);
  assert.equal(slug('Hello World!').length > 0, true);
});
