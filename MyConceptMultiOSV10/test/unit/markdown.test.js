// Import / export (src/domain/markdown.js): Markdown both ways, CSV, HTML, plain text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { databaseCsv, guessColumnTypes, markdownToBlocks, pageToHtml, pageToMarkdown, pageToText, parseCsv, rowFromCsv, toCsv } from '../../src/domain/markdown.js';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { createBlock } from '../../src/domain/blocks.js';
import { createDatabase, createProperty, orderedProps } from '../../src/domain/database.js';
import { escapeHtml } from '../../src/domain/richtext.js';

const types = (blocks) => blocks.map((b) => b.type);

test('Markdown blocks: headings, lists, nesting, todos, quotes, dividers', () => {
  const { title, blocks } = markdownToBlocks('# Title\n\n## Sub\n\n- a\n    - nested\n- b\n\n1. one\n2. two\n\n- [ ] open\n- [x] done\n\n> quote\n\n---\n\ntext *it*', { takeTitle: true });
  assert.equal(title, 'Title');
  assert.deepEqual(types(blocks), ['h2', 'bulleted', 'bulleted', 'numbered', 'numbered', 'todo', 'todo', 'quote', 'divider', 'text']);
  assert.equal(blocks[1].children[0].text, 'nested');
  assert.equal(blocks[6].props.checked, true);
  assert.equal(blocks[9].text, 'text <i>it</i>');
});

test('Markdown blocks: fenced code, $$ equations, GFM tables, images, toggles, callouts', () => {
  const md = '```js\nconst x = 1;\n```\n\n$$\nx^2\n$$\n\n| a | b |\n| --- | --- |\n| 1 | **2** |\n\n![cap](https://x/y.png)\n\n<details>\n<summary>Open</summary>\n\ninside\n</details>\n\n> 💡 tip here\n\n> [!WARNING]\n> careful';
  const { blocks } = markdownToBlocks(md);
  assert.deepEqual(types(blocks), ['code', 'equation', 'table', 'image', 'toggle', 'callout', 'callout']);
  assert.equal(blocks[0].props.language, 'javascript');
  assert.equal(blocks[0].text, 'const x = 1;');
  assert.equal(blocks[1].props.tex, 'x^2');
  assert.deepEqual(blocks[2].props.rows, [['a', 'b'], ['1', '<b>2</b>']]);
  assert.equal(blocks[3].props.src, 'https://x/y.png');
  assert.equal(blocks[4].children[0].text, 'inside');
  assert.equal(blocks[5].props.icon, '💡');
  assert.equal(blocks[6].props.icon, '⚠️');
});

test('page → Markdown → blocks keeps the structure', () => {
  const ws = new Workspace(emptyWorkspaceData());
  const toggle = createBlock('toggle', 'More');
  toggle.children.push(createBlock('text', 'hidden'));
  const page = ws.createPage({
    title: 'Doc', icon: '📄',
    blocks: [createBlock('h1', 'Head'), createBlock('text', '<b>bold</b> and <code>c</code>'), createBlock('todo', 'task', { checked: true }), createBlock('code', 'x = 1', { language: 'python' }),
      createBlock('equation', '', { tex: 'a+b' }), createBlock('table', '', { rows: [['h1', 'h2'], ['v1', 'v|2']], headerRow: true }), toggle, createBlock('callout', 'note', { icon: '💡' }), createBlock('divider')],
  });
  const md = pageToMarkdown(ws, page, { language: 'en' });
  assert.ok(md.startsWith('# 📄 Doc'));
  assert.ok(md.includes('v\\|2'));
  const back = markdownToBlocks(md, { takeTitle: true });
  assert.equal(back.title, '📄 Doc');
  assert.deepEqual(types(back.blocks), ['h1', 'text', 'todo', 'code', 'equation', 'table', 'toggle', 'callout', 'divider']);
  assert.equal(back.blocks[1].text, '<b>bold</b> and <code>c</code>');
  assert.equal(back.blocks[3].props.language, 'python');
});

test('inline databases export as a Markdown table, rows as links', () => {
  const ws = new Workspace(emptyWorkspaceData());
  const host = ws.createPage({ title: 'Host' });
  const db = ws.createPage({ title: 'Tasks', parent: { type: 'page', id: host.id }, blockType: 'database', database: createDatabase({ language: 'en', inline: true }) });
  ws.createPage({ parent: { type: 'database', id: db.id }, title: 'Row one' });
  const md = pageToMarkdown(ws, ws.page(host.id), { language: 'en' });
  assert.ok(md.includes('**Tasks**'));
  assert.ok(md.includes('| Row one |'));
});

test('CSV: quotes, line breaks, separators and BOM', () => {
  assert.deepEqual(parseCsv('﻿a,b\n"x, y","say ""hi"""\n"multi\nline",2\n'), [['a', 'b'], ['x, y', 'say "hi"'], ['multi\nline', '2']]);
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  const csv = toCsv([['a', 'b,c'], ['"q"', 'x']]);
  assert.equal(csv, '﻿a,"b,c"\r\n"""q""",x\r\n');
  assert.deepEqual(parseCsv(csv), [['a', 'b,c'], ['"q"', 'x']]);
});

test('CSV column types are guessed', () => {
  const header = ['Name', 'Price', 'Done', 'When', 'Site', 'Mail', 'Kind', 'Tags', 'Notes'];
  const body = [
    ['a', '1,200', 'yes', '2026-01-02', 'https://a', 'a@b.cc', 'Red', 'p, q', 'long free text one'],
    ['b', '3', 'no', '2026-02-03', 'https://b', 'c@d.ee', 'Red', 'q', 'another note here'],
    ['c', '4.5', 'yes', '2026-03-04', 'https://c', 'e@f.gg', 'Blue', 'p', 'third different text'],
  ];
  assert.deepEqual(guessColumnTypes(header, body), ['title', 'number', 'checkbox', 'date', 'url', 'email', 'select', 'multi_select', 'text']);
});

test('database → CSV → rows round trip', () => {
  const ws = new Workspace(emptyWorkspaceData());
  const database = createDatabase({ language: 'en', properties: [createProperty('number', 'Price'), createProperty('select', 'Kind'), createProperty('checkbox', 'Done')] });
  const db = ws.createPage({ title: 'DB', database });
  const props = orderedProps(db);
  const values = rowFromCsv(ws, props, ['Apple', '3', 'Fruit', 'Yes'], 'en');
  ws.createPage({ parent: { type: 'database', id: db.id }, title: values.title, props: values.props });
  const csv = databaseCsv(ws, ws.page(db.id), ws.rows(db.id), { language: 'en' });
  assert.deepEqual(parseCsv(csv), [['Name', 'Price', 'Kind', 'Done'], ['Apple', '3', 'Fruit', 'Yes']]);
});

test('HTML export is a standalone, escaped document', () => {
  const ws = new Workspace(emptyWorkspaceData());
  const page = ws.createPage({ title: 'A <b>', blocks: [createBlock('bulleted', 'one'), createBlock('bulleted', 'two'), createBlock('code', '<x>', { language: 'html' }), createBlock('equation', '', { tex: '\\frac{a}{b}' })] });
  const html = pageToHtml(ws, page, { language: 'en' });
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes(`<title>${escapeHtml('A <b>')}</title>`));
  assert.equal((html.match(/<ul>/g) ?? []).length, 1);
  assert.ok(html.includes('<mfrac>'));
  assert.ok(!html.includes('<x>'));
});

test('plain text export', () => {
  const ws = new Workspace(emptyWorkspaceData());
  const page = ws.createPage({ title: 'T', blocks: [createBlock('todo', 'a', { checked: true }), createBlock('numbered', 'b'), createBlock('divider')] });
  assert.equal(pageToText(ws, page, 'en'), 'T\n\n☑ a\n1. b\n────────');
});
