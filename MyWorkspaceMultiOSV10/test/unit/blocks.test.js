import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { addPage, addSpace, attachPage, cleanCover, cleanIcon, expandPage, PAGE_COVERS, removePageFile, syncedBlocks, updatePage } from '../../src/domain/wiki.js';
import { renderMarkdown } from '../../src/domain/markdown.js';
import { htmlToMarkdown } from '../../src/domain/htmlmd.js';
import { filterSlash, SLASH_ITEMS, slashQuery } from '../../src/ui/slash.js';
import { dropPlace } from '../../src/ui/blockdrag.js';
import { coverStyle, pageIconMark, pageLook } from '../../src/ui/pagelook.js';
import { embedDatabases } from '../../src/ui/database.js';

const NOW = Date.parse('2026-12-08T09:00:00Z');

function setup() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const space = addSpace(ws, { name: 'Notes' }, 'u1');
  const page = addPage(ws, { spaceId: space.id, title: 'Plan', body: 'Hello' }, 'u1');
  return { ws, space, page };
}

const BLOCKS = `# Plan

[[toggle]] More details

Hidden text

[[/toggle]]

[[columns]]

Left side

[[column]]

Right side

[[/columns]]

[[synced:sb1]]

Shared words

[[/synced]]`;

describe('Container blocks', () => {
  test('toggle, columns and synced blocks render as their own elements', () => {
    const html = renderMarkdown(BLOCKS, []);
    assert.match(html, /<details class="toggle" data-toggle="1"><summary>More details<\/summary><div class="toggle-body"><p>Hidden text<\/p><\/div><\/details>/);
    assert.match(html, /<div class="columns" data-columns="2"><div class="md-column" data-column="1"><p>Left side<\/p><\/div><div class="md-column" data-column="1"><p>Right side<\/p><\/div><\/div>/);
    assert.match(html, /<div class="synced" data-synced="sb1"><p>Shared words<\/p><\/div>/);
  });

  test('toggles open while editing, so their text can be written', () => {
    assert.match(renderMarkdown(BLOCKS, [], { editing: true }), /<details class="toggle" data-toggle="1" open>/);
  });

  test('the editor turns the blocks back into the same text', () => {
    assert.equal(htmlToMarkdown(renderMarkdown(BLOCKS, [], { editing: true })).trim(), BLOCKS);
  });

  test('a synced copy shows the original as it is now; a missing one leaves a note', () => {
    const { ws, space, page } = setup();
    updatePage(ws, page.id, { body: BLOCKS }, 'u1');
    const other = addPage(ws, { spaceId: space.id, title: 'Copy', body: 'Top\n\n[[synced-ref:sb1]]\n\n[[synced-ref:gone]]' }, 'u1');
    const found = syncedBlocks(ws, 'u1').filter((item) => item.id === 'sb1');
    assert.equal(found.length, 1);
    assert.equal(found[0].first, 'Shared words');
    let body = expandPage(ws, other, 'u1');
    assert.match(body, /\[\[synced:sb1\]\]\n\nShared words\n\n\[\[\/synced\]\]/);
    assert.match(body, /\[\[synced-missing:gone\]\]/);
    updatePage(ws, page.id, { body: BLOCKS.replace('Shared words', 'Changed words') }, 'u1');
    body = expandPage(ws, other, 'u1');
    assert.match(body, /Changed words/);
  });

  test('a database line becomes that database inside the page; an unknown one a note', () => {
    const { ws, space } = setup();
    const db = addPage(ws, { spaceId: space.id, title: 'Tasks', kind: 'table' }, 'u1');
    const ctx = { ws, user: { id: 'u1' }, ui: {} };
    const html = embedDatabases(ctx, `<p>[[database:${db.id}]]</p><p>[[database:nope]]</p>`);
    assert.match(html, /class="db-embed"/);
    assert.match(html, /data-action="open-article" data-id="[^"]+">Tasks<\/button>/);
    assert.match(html, /macro-missing/);
  });
});

describe('Slash menu', () => {
  test('"/" opens only at the start of a word', () => {
    assert.equal(slashQuery('/'), '');
    assert.equal(slashQuery('Some text /tog'), 'tog');
    assert.equal(slashQuery('Some /h'), 'h');
    assert.equal(slashQuery('a/b'), null);
    assert.equal(slashQuery('/tog more'), null);
    assert.equal(slashQuery('http://x'), null);
  });

  test('typing narrows the list, names first, and both languages match', () => {
    assert.equal(filterSlash('').length, SLASH_ITEMS.length);
    assert.equal(filterSlash('tog')[0].id, 'toggle');
    assert.equal(filterSlash('토글')[0].id, 'toggle');
    assert.equal(filterSlash('callout')[0].format, 'panel');
    assert.ok(filterSlash('database').some((item) => item.format === 'embed'));
    assert.deepEqual(filterSlash('zzzz'), []);
  });

  test('every item runs a bar command or an editor action', () => {
    for (const item of SLASH_ITEMS) assert.ok(item.format || item.action, item.id);
    assert.equal(new Set(SLASH_ITEMS.map((item) => item.id)).size, SLASH_ITEMS.length);
  });
});

describe('Block moving', () => {
  test('a block goes before the first block whose middle is below the pointer', () => {
    const blocks = ['a', 'b', 'c'];
    const rects = (block) => ({ a: { top: 0, height: 20 }, b: { top: 20, height: 40 }, c: { top: 60, height: 20 } })[block];
    assert.equal(dropPlace(blocks, 5, rects).before, 'a');
    assert.equal(dropPlace(blocks, 30, rects).before, 'b');
    assert.equal(dropPlace(blocks, 45, rects).before, 'c');
    assert.equal(dropPlace(blocks, 75, rects).before, null);
  });
});

describe('Page icon and cover', () => {
  test('icons are one or two characters with no markup', () => {
    assert.equal(cleanIcon(' 🚀 '), '🚀');
    assert.equal(cleanIcon('👨‍👩‍👧'), '👨‍👩‍👧');
    assert.equal(cleanIcon('<b>X'), 'bX');
    assert.equal(cleanIcon(''), '');
  });

  test('covers are a known band or a picture of the page', () => {
    assert.equal(cleanCover('ocean'), 'ocean');
    assert.equal(cleanCover('nope'), '');
    assert.equal(cleanCover('file:f1'), 'file:f1');
    assert.equal(cleanCover('file:f1', { attachments: [] }), '');
  });

  test('editors set and clear them; a picture cover goes with its file', () => {
    const { ws, page } = setup();
    updatePage(ws, page.id, { icon: '📘', cover: 'forest' }, 'u1');
    assert.equal(page.icon, '📘');
    assert.equal(page.cover, 'forest');
    assert.equal(page.versions.length, 0, 'a look change is not a text version');
    assert.throws(() => updatePage(ws, page.id, { cover: 'bogus' }, 'u1'), /cover-unknown/);
    const file = attachPage(ws, page.id, { name: 'sky.png', mime: 'image/png', size: 10, data: 'data:image/png;base64,AAAA' }, 'u1', { embed: false });
    updatePage(ws, page.id, { cover: `file:${file.id}` }, 'u1');
    assert.match(coverStyle(page), /url\("data:image\/png;base64,AAAA"\)/);
    removePageFile(ws, page.id, file.id, 'u1');
    assert.equal(page.cover, '');
    updatePage(ws, page.id, { icon: '' }, 'u1');
    assert.equal(page.icon, '');
    page.editors = ['u1'];
    assert.throws(() => updatePage(ws, page.id, { icon: '🔥' }, 'u5'), /permission/);
  });

  test('the look shows its parts, and the picker only for an editor who opened it', () => {
    const { ws, page } = setup();
    updatePage(ws, page.id, { icon: '📘', cover: 'dawn' }, 'u1');
    const ctx = { ws, user: { id: 'u1' }, ui: { pageLook: { pageId: page.id, tab: 'cover' } } };
    const html = pageLook(ctx, page, true);
    assert.match(html, /class="page-cover" style="background:linear-gradient/);
    assert.match(html, /<button type="button" class="page-icon"/);
    assert.equal((html.match(/class="look-cover[ "]/g) || []).length, Object.keys(PAGE_COVERS).length);
    const reader = pageLook({ ...ctx, ui: {} }, page, false);
    assert.doesNotMatch(reader, /look-picker|data-action/);
    assert.match(reader, /<span class="page-icon">📘<\/span>/);
    assert.equal(pageIconMark(page), '<span class="page-mark" aria-hidden="true">📘</span>');
    assert.equal(pageLook({ ...ctx, ui: {} }, { ...page, icon: '', cover: '' }, false), '');
  });
});
