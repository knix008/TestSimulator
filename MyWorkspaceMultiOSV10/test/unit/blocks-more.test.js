import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { texToMathml } from '../../src/domain/mathtex.js';
import { diagramKind, renderDiagram } from '../../src/domain/diagram.js';
import { highlight, languageOf } from '../../src/domain/syntax.js';
import { bookmarkLine, buttonBlocks, buttonContent, pressButton, renderMarkdown } from '../../src/domain/markdown.js';
import { htmlToMarkdown } from '../../src/domain/htmlmd.js';
import { filterSlash, SLASH_ITEMS } from '../../src/ui/slash.js';
import { linkPreview, pageMeta, privateAddress } from '../../server/linkpreview.mjs';

const roundTrip = (markdown) => htmlToMarkdown(renderMarkdown(markdown, [], { editing: true }));

describe('Equations', () => {
  test('fractions, roots, scripts and Greek letters become MathML', () => {
    const html = texToMathml('\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a} + \\alpha_1^2');
    assert.match(html, /^<math [^>]*><semantics>/);
    assert.match(html, /<mfrac>/);
    assert.match(html, /<msqrt>/);
    assert.match(html, /<mo>±<\/mo>/);
    assert.match(html, /<msubsup><mi>α<\/mi><mn>1<\/mn><mn>2<\/mn><\/msubsup>/);
    assert.match(html, /<annotation encoding="application\/x-tex">/);
  });
  test('a display puts limits under and over big operators; inline keeps them at the side', () => {
    assert.match(texToMathml('\\sum_{i=1}^{n} i', { display: true }), /display="block".*<munderover><mo[^>]*>∑<\/mo>/);
    assert.match(texToMathml('\\sum_{i=1}^{n} i'), /<msubsup><mo[^>]*>∑<\/mo>/);
    assert.match(texToMathml('\\lim_{x \\to 0} f', { display: true }), /<munder><mi mathvariant="normal">lim<\/mi>/);
  });
  test('matrices, cases, \\left…\\right, text and double-struck letters', () => {
    assert.match(texToMathml('\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}'), /<mo fence="true" stretchy="true">\(<\/mo><mtable><mtr><mtd><mn>1<\/mn><\/mtd><mtd><mn>2<\/mn><\/mtd><\/mtr><mtr>/);
    assert.match(texToMathml('f = \\begin{cases} 1 & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}'), /<mtext>otherwise<\/mtext>/);
    assert.match(texToMathml('\\left( \\frac{a}{b} \\right)'), /<mo fence="true" stretchy="true">\)<\/mo>/);
    assert.match(texToMathml('x \\in \\mathbb{R}'), /<mi>ℝ<\/mi>/);
    assert.match(texToMathml('\\sqrt[3]{8}'), /<mroot><mn>8<\/mn><mn>3<\/mn><\/mroot>/);
  });
  test('an unknown command shows in red as typed, and HTML in the TeX is escaped', () => {
    assert.match(texToMathml('\\nosuch x'), /<mtext mathcolor="#d93a3a">\\nosuch<\/mtext>/);
    const html = texToMathml('a < b <script>');
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;/);
  });
  test('inline $$…$$ in text renders and is written back the same', () => {
    const html = renderMarkdown('Area is $$\\pi r^2$$ and *more*');
    assert.match(html, /<span class="math-inline" data-math="\\pi r\^2" contenteditable="false"><math/);
    assert.match(html, /<em>more<\/em>/);
    assert.equal(roundTrip('Area is $$\\pi r^2$$ and *more*'), 'Area is $$\\pi r^2$$ and *more*');
  });
  test('a ```math block is drawn while reading, and shown as source with a preview while writing', () => {
    const md = '```math\n\\int_0^1 x\\,dx\n```';
    assert.match(renderMarkdown(md), /^<div class="math-block"><math [^>]*display="block"/);
    const editing = renderMarkdown(md, [], { editing: true });
    assert.match(editing, /<pre class="code-block" data-lang="math"[^>]*><code>\\int_0\^1 x\\,dx<\/code><\/pre><div class="code-preview" data-preview="1" contenteditable="false">/);
    assert.equal(htmlToMarkdown(editing), md);
  });
});

describe('Diagrams', () => {
  test('the first line names the kind', () => {
    assert.equal(diagramKind('flowchart LR\nA-->B'), 'flowchart');
    assert.equal(diagramKind('%% note\ngraph TD\nA-->B'), 'flowchart');
    assert.equal(diagramKind('sequence\nA->>B: hi'), 'sequence');
    assert.equal(diagramKind('pie\n"A": 1'), 'pie');
    assert.equal(diagramKind('hello'), '');
  });
  test('a flowchart draws each node once with its shape, labels on lines, and arrows', () => {
    const svg = renderDiagram('flowchart TD\nA[Start] --> B{Ready?}\nB -- yes --> C(Done)\nB -->|no| D((Wait))\nD -.-> A', true);
    assert.match(svg, /^<svg class="diagram-svg"/);
    for (const label of ['Start', 'Ready?', 'Done', 'Wait', 'yes', 'no']) assert.ok(svg.includes(`>${label}</text>`), label);
    assert.equal((svg.match(/class="dg-node"/g) || []).length, 4);
    assert.match(svg, /<polygon points=/);
    assert.match(svg, /<ellipse /);
    assert.match(svg, /stroke-dasharray="4 4"/);
    // D → A goes back up, so it bends instead of running over A → B.
    assert.match(svg, /<path d="M[^"]+ Q/);
  });
  test('left-to-right puts the second rank to the right of the first', () => {
    const svg = renderDiagram('graph LR\nA[One] --> B[Two]', true);
    const xs = [...svg.matchAll(/<text x="([\d.]+)"[^>]*>(One|Two)<\/text>/g)].map((match) => [match[2], Number(match[1])]);
    const at = Object.fromEntries(xs);
    assert.ok(at.Two > at.One + 40);
  });
  test('a sequence has a box per participant at top and bottom, and dashed replies', () => {
    const svg = renderDiagram('sequence\nparticipant A as Alice\nA ->> B: Hello\nB -->> A: Hi\nNote over A, B: done', true);
    assert.equal((svg.match(/>Alice<\/text>/g) || []).length, 2);
    assert.equal((svg.match(/>B<\/text>/g) || []).length, 2);
    assert.match(svg, />Hello<\/text>/);
    assert.match(svg, /stroke-dasharray="5 4"/);
    assert.match(svg, /fill="#fff7e0"/);
  });
  test('a pie has a slice per value and its share in the legend', () => {
    const svg = renderDiagram('pie Pets\n"Dogs" : 3\n"Cats" : 1', true);
    assert.match(svg, />Pets<\/text>/);
    assert.match(svg, />Dogs · 75%<\/text>/);
    assert.match(svg, />Cats · 25%<\/text>/);
  });
  test('mistakes give a readable message in the language asked, not a broken drawing', () => {
    assert.match(renderDiagram('flowchart TD\nA[ok] -->', true), /diagram-error.*a line needs a node at its end/);
    assert.match(renderDiagram('flowchart TD\nA[ok] -->', false), /선 끝에 노드가 필요합니다/);
    assert.match(renderDiagram('pie\nDogs', true), /write &quot;Label&quot; : number/);
    assert.match(renderDiagram('what', true), /Start with flowchart TD, sequence or pie/);
  });
  test('a ```diagram block draws while reading and writes back its source', () => {
    const md = '```diagram\nflowchart LR\nA --> B\n```';
    assert.match(renderMarkdown(md), /^<figure class="diagram"><svg/);
    assert.equal(roundTrip(md), md);
    assert.match(renderMarkdown('```mermaid\ngraph TD\nA-->B\n```'), /<figure class="diagram">/);
  });
});

describe('Code colours', () => {
  test('languages and their short names', () => {
    assert.equal(languageOf('JS'), 'javascript');
    assert.equal(languageOf('py'), 'python');
    assert.equal(languageOf('c#'), 'csharp');
    assert.equal(languageOf('yml'), 'yaml');
    assert.equal(languageOf('brainfuck'), '');
  });
  test('keywords, strings, numbers, comments and function names get their colour', () => {
    const html = highlight('const a = 1; // note\nfunction f(x) { return "s" + x; }', 'js');
    assert.match(html, /<span class="hl-k">const<\/span>/);
    assert.match(html, /<span class="hl-n">1<\/span>/);
    assert.match(html, /<span class="hl-c">\/\/ note<\/span>/);
    assert.match(html, /<span class="hl-f">f<\/span>/);
    assert.match(html, /<span class="hl-s">"s"<\/span>/);
  });
  test('Python, SQL (any case), JSON keys, HTML tags, CSS and diffs', () => {
    assert.match(highlight('def f():\n    return None  # c', 'python'), /<span class="hl-k">def<\/span>.*<span class="hl-l">None<\/span>.*<span class="hl-c"># c<\/span>/s);
    assert.match(highlight('select id from t', 'sql'), /<span class="hl-k">select<\/span> id <span class="hl-k">from<\/span>/);
    assert.match(highlight('{"a": true}', 'json'), /<span class="hl-a">"a"<\/span>: <span class="hl-l">true<\/span>/);
    assert.match(highlight('<a href="x">', 'html'), /&lt;<span class="hl-t">a<\/span> <span class="hl-a">href<\/span>=<span class="hl-s">"x"<\/span>&gt;/);
    assert.match(highlight('p { color: #fff; }', 'css'), /<span class="hl-a">color<\/span>: <span class="hl-n">#fff<\/span>/);
    assert.match(highlight('+new\n-old', 'diff'), /<span class="hl-add">\+new<\/span>\n<span class="hl-del">-old<\/span>/);
  });
  test('code is always escaped, also in an unknown language', () => {
    assert.equal(highlight('<b>&</b>', 'nothing'), '&lt;b&gt;&amp;&lt;/b&gt;');
    assert.doesNotMatch(highlight('"<img onerror=x>"', 'js'), /<img/);
  });
  test('a fenced block keeps its language through the editor', () => {
    const md = '```python\nprint("hi")\n```';
    const html = renderMarkdown(md);
    assert.match(html, /<pre class="code-block" data-lang="python" data-label="Python"><code><span class="hl-t">print<\/span>/);
    assert.equal(roundTrip(md), md);
    assert.equal(roundTrip('```\nplain <text>\n```'), '```\nplain <text>\n```');
  });
});

describe('Bookmarks', () => {
  test('a bookmark line becomes a card that links to the address, and is written back the same', () => {
    const line = bookmarkLine('https://example.com/a?b=1&c=2', 'Example | site', 'What it is', 'https://example.com/p.png');
    assert.equal(line, '[[bookmark:https://example.com/a?b=1&c=2 | Example site | What it is | https://example.com/p.png]]');
    const html = renderMarkdown(line);
    assert.match(html, /<div class="bookmark" data-bookmark="https:\/\/example.com\/a\?b=1&amp;c=2"/);
    assert.match(html, /<b class="bookmark-title">Example site<\/b><span class="bookmark-desc">What it is<\/span>/);
    assert.match(html, /<img src="https:\/\/example.com\/p.png"/);
    assert.equal(roundTrip(line), line);
  });
  test('only the address is needed; the host stands in for a title; other schemes stay text', () => {
    assert.equal(bookmarkLine('https://example.com'), '[[bookmark:https://example.com]]');
    assert.match(renderMarkdown('[[bookmark:https://example.com/x]]'), /<b class="bookmark-title">example.com<\/b>/);
    assert.doesNotMatch(renderMarkdown('[[bookmark:javascript:alert(1)]]'), /class="bookmark"/);
  });
  test('the service reads the Open Graph title, description and picture (relative made absolute)', () => {
    const meta = pageMeta('<html><head><title>Plain</title><meta property="og:title" content="Rich &amp; full"><meta name="description" content="About it"><meta property="og:image" content="/img/a.png"></head>', 'https://site.test/page');
    assert.deepEqual(meta, { title: 'Rich & full', description: 'About it', image: 'https://site.test/img/a.png' });
    assert.equal(pageMeta('<title> Only a title </title>', 'https://x.test').title, 'Only a title');
  });
  test('addresses inside this computer or the local network are refused', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.4', '172.20.0.1', '169.254.1.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.equal(privateAddress(ip), true, ip);
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(privateAddress(ip), false, ip);
  });
  test('a preview follows redirects, checks every hop, and stops at a private one', async () => {
    const pages = {
      'https://a.test/': { status: 301, location: 'https://b.test/x' },
      'https://b.test/x': { status: 200, type: 'text/html; charset=utf-8', body: '<title>B page</title><meta name="description" content="Bee">' },
      'https://c.test/': { status: 302, location: 'http://inside.test/' },
    };
    const fetchImpl = async (url) => {
      const page = pages[url];
      const body = new TextEncoder().encode(page.body || '');
      return { status: page.status, ok: page.status < 300, headers: new Map([['location', page.location], ['content-type', page.type || '']]), body: new Response(body).body };
    };
    const check = async (url) => { if (url.hostname === 'inside.test') throw new Error('url-private'); };
    assert.deepEqual(await linkPreview('https://a.test/', { fetchImpl, check }), { url: 'https://b.test/x', title: 'B page', description: 'Bee', image: '' });
    await assert.rejects(linkPreview('https://c.test/', { fetchImpl, check }), /url-private/);
    await assert.rejects(linkPreview('ftp://x.test/', { fetchImpl, check: async (url) => { if (!/^https?:$/.test(url.protocol)) throw new Error('url-invalid'); } }), /url-invalid/);
  });
});

describe('Toggle headings and buttons', () => {
  test('a toggle heading keeps its level both ways', () => {
    const md = '[[toggle:h2]] Chapter\n\nInside\n\n[[/toggle]]';
    const html = renderMarkdown(md);
    assert.match(html, /<details class="toggle toggle-h2" data-toggle="1" data-heading="2"><summary>Chapter<\/summary>/);
    assert.equal(roundTrip(md), md);
  });
  test('a button shows just its label while reading, and its content while writing', () => {
    const md = 'Top\n\n[[button:Add a row]]\n\n- [ ] {{today}} by {{me}}\n\n[[/button]]\n\nEnd';
    const reading = renderMarkdown(md);
    assert.match(reading, /<div class="page-button"><button type="button" class="page-button-run" data-action="page-button" data-sig="[a-z0-9]+">Add a row<\/button><\/div>/);
    assert.doesNotMatch(reading, /\{\{today\}\}/);
    const writing = renderMarkdown(md, [], { editing: true });
    assert.match(writing, /<div class="button-block" data-button-block="1"><div class="button-block-label" data-button-label="1">Add a row<\/div><div class="button-block-body"><ul><li class="task-item"/);
    assert.equal(htmlToMarkdown(writing), md);
  });
  test('pressing a button puts its content (filled in) right under it; another press adds again', () => {
    const md = '[[button:Log]]\n\n- {{today}} {{me}}\n\n[[/button]]\n\nEnd';
    const [block] = buttonBlocks(md);
    assert.equal(block.label, 'Log');
    const once = pressButton(md, block.sig, { me: 'Kim', now: '2026-12-08T10:30:00' });
    assert.equal(once, '[[button:Log]]\n\n- {{today}} {{me}}\n\n[[/button]]\n\n- 2026-12-08 Kim\n\nEnd');
    const twice = pressButton(once, block.sig, { me: 'Lee', now: '2026-12-09T08:00:00' });
    assert.match(twice, /\[\[\/button\]\]\n\n- 2026-12-09 Lee\n\n- 2026-12-08 Kim\n\nEnd$/);
    assert.equal(buttonContent('{{now}}', { now: '2026-12-08T07:05:00' }), '2026-12-08 07:05');
    assert.equal(pressButton(md, 'nope'), null);
  });
  test('a button inside a code block is only text', () => {
    assert.equal(buttonBlocks('```\n[[button:X]]\nA\n[[/button]]\n```').length, 0);
  });
});

describe('The / menu offers the new blocks', () => {
  test('equation, inline equation, diagram, bookmark, button and toggle headings are there', () => {
    const ids = SLASH_ITEMS.map((item) => item.id);
    for (const id of ['math', 'imath', 'diagram', 'bookmark', 'button', 'th1', 'th2', 'th3']) assert.ok(ids.includes(id), id);
    assert.equal(filterSlash('수식')[0].id, 'math');
    assert.equal(filterSlash('flow')[0].id, 'diagram');
    assert.equal(filterSlash('bookm')[0].id, 'bookmark');
  });
});
