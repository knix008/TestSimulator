// Rich text (src/domain/richtext.js): sanitizing, plain text, inline Markdown both ways, helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countWords, decodeEntities, escapeHtml, fromPlain, highlight, inlineToMarkdown, isEmptyRich, linkedPages, markdownInline, plainText, safeHref, sanitizeInline } from '../../src/domain/richtext.js';

test('sanitize keeps the allowed inline tags and maps aliases', () => {
  assert.equal(sanitizeInline('<strong>a</strong> <em>b</em> <del>c</del> <u>d</u> <code>e</code>'), '<b>a</b> <i>b</i> <s>c</s> <u>d</u> <code>e</code>');
});

test('sanitize strips scripts, styles, event handlers and unsafe links (XSS)', () => {
  const out = sanitizeInline('<img src=x onerror=alert(1)><script>alert(1)</script><style>p{}</style><a href="javascript:alert(1)">bad</a><b onclick="x()">ok</b>');
  assert.ok(!/script|onerror|onclick|javascript|<img|<style/i.test(out), out);
  assert.ok(out.includes('<b>ok</b>'));
  assert.ok(out.includes('bad'));
});

test('sanitize balances unclosed and stray tags', () => {
  assert.equal(sanitizeInline('<b>bold <i>both</b> tail'), '<b>bold <i>both</i></b><i> tail</i>');
  assert.equal(sanitizeInline('</b>x'), 'x');
  assert.equal(sanitizeInline('<b>open'), '<b>open</b>');
});

test('sanitize turns block tags into line breaks and drops a trailing break', () => {
  assert.equal(sanitizeInline('<p>one</p><div>two</div>'), 'one<br>two');
  assert.equal(sanitizeInline('a<br>'), 'a');
});

test('sanitize keeps colours, mentions and equations', () => {
  assert.equal(sanitizeInline('<span data-color="red">r</span>'), '<span data-color="red">r</span>');
  assert.equal(sanitizeInline('<span style="color: red">r</span>'), '<span data-color="red">r</span>');
  assert.equal(sanitizeInline('<span data-bg="blue">x</span>'), '<span data-bg="blue">x</span>');
  assert.ok(sanitizeInline('<span class="mention mention-page" data-page="abc">Title</span>').startsWith('<span class="mention" data-page="abc" contenteditable="false">'));
  assert.ok(sanitizeInline('<span class="eq" data-tex="x^2">x</span>').includes('data-tex="x^2"'));
  assert.equal(sanitizeInline('<span data-color="nope">x</span>'), 'x');
});

test('links: safe schemes kept, bare domains get https', () => {
  assert.equal(safeHref('https://a.com'), 'https://a.com');
  assert.equal(safeHref('www.a.com'), 'https://www.a.com');
  assert.equal(safeHref('page:abc'), 'page:abc');
  assert.equal(safeHref('javascript:x'), '');
  assert.equal(sanitizeInline('<a href="mailto:a@b.c">m</a>'), '<a href="mailto:a@b.c">m</a>');
});

test('plainText decodes entities, keeps line breaks and TeX of equations', () => {
  assert.equal(plainText('a &amp; b<br><b>c</b>'), 'a & b\nc');
  assert.equal(plainText('<span class="eq" data-tex="x^2" contenteditable="false">junk</span>'), 'x^2');
  assert.equal(decodeEntities('&#65;&#x42;&lt;'), 'AB<');
});

test('fromPlain / escapeHtml / isEmptyRich', () => {
  assert.equal(fromPlain('a<b\nc'), 'a&lt;b<br>c');
  assert.equal(escapeHtml(`"'&`), '&quot;&#39;&amp;');
  assert.equal(isEmptyRich('<br>'), true);
  assert.equal(isEmptyRich('​ '), true);
  assert.equal(isEmptyRich('<span class="mention" data-page="x">@</span>'), false);
});

test('inline Markdown → rich text', () => {
  assert.equal(markdownInline('**b** *i* `c` ~~s~~'), '<b>b</b> <i>i</i> <code>c</code> <s>s</s>');
  assert.equal(markdownInline('[l](https://x.y)'), '<a href="https://x.y">l</a>');
  assert.ok(markdownInline('$x^2$').includes('data-tex="x^2"'));
  assert.equal(markdownInline('a <b> c'), 'a &lt;b&gt; c');
  assert.equal(markdownInline('\\*not italic\\*'), '*not italic*');
});

test('rich text → inline Markdown round trip', () => {
  const md = '**b** *i* `c` [l](https://x.y) ~~s~~';
  assert.equal(inlineToMarkdown(markdownInline(md)), md);
  assert.equal(inlineToMarkdown('<span class="mention" data-page="p1" contenteditable="false">x</span>', { pageTitle: () => 'Page', pageLink: (id) => `${id}.md` }), '[Page](p1.md)');
});

test('linkedPages, highlight and countWords', () => {
  assert.deepEqual(linkedPages('<a href="page:a">x</a><span class="mention" data-page="b">y</span>').sort(), ['a', 'b']);
  assert.equal(highlight('Hello world', 'world'), 'Hello <mark>world</mark>');
  assert.equal(countWords('hello world'), 2);
  assert.equal(countWords('안녕하세요 세계'), 2);
});
