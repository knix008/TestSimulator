// Printing a help document (src/print/docprint.js, renderDocSheets in src/print/render.js): the page's
// CSS kept to the sheets, the document split between its blocks, and one SVG sheet per part.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { documentParts, scopeCss, splitBlocks } from '../../src/print/docprint.js';
import { renderDocSheets, sheetGeometry } from '../../src/print/render.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('the document CSS applies only inside the sheets; no dark mode on paper', () => {
  const css = scopeCss(`/* note */
:root { --text: #111; }
html { scroll-behavior: smooth; }
body { margin: 0; color: var(--text); }
h1, h2 { line-height: 1.3; }
main > p:first-child { margin: 0; }
@media (prefers-color-scheme: dark) { :root { --text: #eee; } }
@media print { .topbar { display: none; } }
@font-face { font-family: X; src: url(x.woff); }`);
  assert.match(css, /^\.mapd-doc \{ --text: #111; \}/m);
  assert.match(css, /^\.mapd-doc \{ margin: 0;/m, 'body is the sheet itself');
  assert.match(css, /^\.mapd-doc h1, \.mapd-doc h2 \{/m);
  assert.match(css, /^\.mapd-doc main > p:first-child \{/m);
  assert.match(css, /@media print \{\n\.mapd-doc \.topbar \{/);
  assert.doesNotMatch(css, /#eee|prefers-color-scheme|font-face/);
  assert.doesNotMatch(css.replace(/\.mapd-doc[^{]*\{[^}]*\}/g, '').replace(/@media print \{\s*\}/, ''), /\{/, 'every rule is scoped');
});

test('blocks split into sheets: whole blocks only, headings stay with what follows, a tall block alone', () => {
  const blocks = (heights) => { let y = 0; return heights.map((h) => { const b = { top: y, bottom: y + h }; y += h; return b; }); };
  assert.deepEqual(splitBlocks(blocks([30, 30, 30, 30]), 100), [[0, 2], [3, 3]]);
  assert.deepEqual(splitBlocks(blocks([150, 20]), 100), [[0, 0], [1, 1]], 'a block taller than a sheet gets one of its own');
  // Block 2 is a heading that would end the first sheet: it moves on with block 3.
  assert.deepEqual(splitBlocks(blocks([40, 40, 10, 60]), 100, (i) => i === 2), [[0, 1], [2, 3]]);
  assert.deepEqual(splitBlocks([], 100), []);
});

test('the user\'s guide: its content, pictures with full addresses and loaded at once, scoped CSS', () => {
  const html = fs.readFileSync(path.join(root, 'docs', 'UsersGuide.html'), 'utf8');
  const parts = documentParts(html, 'http://app.local/docs/UsersGuide.html');
  assert.match(parts.title, /MyAppDesigner/);
  assert.ok(parts.content.length > 10000, 'the guide text');
  assert.doesNotMatch(parts.content, /loading="lazy"|class="topbar"|nav class="toc"/);
  assert.match(parts.content, /src="http:\/\/app\.local\/docs\/[^"]+\.(?:jpg|png|svg)"/);
  assert.match(parts.css, /\.mapd-doc main \{ border: 0 !important/);
});

test('document sheets: one SVG per part with the text in a foreignObject, header and footer, page range', () => {
  const options = { paper: 'A4', orientation: 'portrait', margin: 'normal', header: true, footer: true, headerText: '', footerText: '', fit: 'actual', range: 'all' };
  const g = sheetGeometry(options);
  assert.ok(Math.abs(g.W - 210 * 96 / 25.4) < 0.01 && g.area.h < g.H);
  const t = (key, v) => (key === 'print.sheetOf' ? `${v.n}/${v.total}` : key);
  const all = renderDocSheets(['<h1>One</h1>', '<p>Two</p>', '<p>Three</p>'], options, { css: '.mapd-doc p{}', title: 'Guide', t });
  assert.equal(all.count, 3);
  assert.equal(all.total, 3);
  assert.match(all.pages[0].svg, /<foreignObject [^>]*><div xmlns="http:\/\/www\.w3\.org\/1999\/xhtml" class="mapd-doc"[^>]*><style>\.mapd-doc p\{\}<\/style><main><h1>One<\/h1><\/main>/);
  assert.doesNotMatch(all.pages[1].svg, /<style>/, 'the CSS once');
  assert.match(all.pages[2].svg, />Guide</);
  assert.match(all.pages[2].svg, />3\/3</);
  const some = renderDocSheets(['a', 'b', 'c'], { ...options, range: 'custom', from: 2, to: 3 }, { t });
  assert.equal(some.count, 2);
  assert.equal(some.total, 3);
});
