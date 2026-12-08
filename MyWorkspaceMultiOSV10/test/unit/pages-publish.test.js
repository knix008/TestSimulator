import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { addPage, backlinks, lockPage, setPageAccess, updatePage } from '../../src/domain/wiki.js';
import { addRecord, startDatabase } from '../../src/domain/database.js';
import { cleanSlug, findPublished, publicBody, publicPages, publicPath, publishedHtml, publishPage } from '../../src/domain/publish.js';
import { htmlToMarkdown } from '../../src/domain/htmlmd.js';
import { editorPageHtml, pageChip } from '../../src/ui/pagechips.js';
import { filterSlash } from '../../src/ui/slash.js';
import { guardSave, viewFor } from '../../server/guard.mjs';

const NOW = Date.parse('2026-12-08T09:00:00Z');

/** The shop example with a company workspace page "Guide" (u1 writes it; u2 also edits) and a few others. */
function setup() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const space = ws.spaces.find((item) => item.scope === 'company');
  const guide = addPage(ws, { spaceId: space.id, title: 'Guide', body: 'Start here.' }, 'u1');
  guide.editors = ['u1', 'u2'];
  return { ws, space, guide };
}

describe('Page lock', () => {
  test('a locked page refuses changes to its text until someone who may edit unlocks it', () => {
    const { ws, guide } = setup();
    lockPage(ws, guide.id, true, 'u1');
    assert.equal(guide.locked.by, 'u1');
    assert.throws(() => updatePage(ws, guide.id, { body: 'changed' }, 'u2'), /page-locked/);
    assert.throws(() => updatePage(ws, guide.id, { title: 'New' }, 'u1'), /page-locked/);
    assert.throws(() => lockPage(ws, guide.id, false, 'u5'), /permission/);
    lockPage(ws, guide.id, false, 'u2');
    assert.equal(guide.locked, undefined);
    updatePage(ws, guide.id, { body: 'changed' }, 'u2');
    assert.equal(guide.body, 'changed');
  });
  test('a locked database takes no new records', () => {
    const { ws, space } = setup();
    const db = addPage(ws, { spaceId: space.id, title: 'Tasks', kind: 'table' }, 'u1');
    startDatabase(ws, db.id, true, 'u1');
    lockPage(ws, db.id, true, 'u1');
    assert.throws(() => addRecord(ws, db.id, {}, 'u1'), /page-locked/);
  });
  test('the service refuses a save that changes a locked page, and lets an editor unlock it', () => {
    const { ws, guide } = setup();
    lockPage(ws, guide.id, true, 'u1');
    let mine = viewFor(ws, 'u2');
    mine.articles.find((item) => item.id === guide.id).body = 'sneaky';
    assert.throws(() => guardSave(ws, mine, 'u2'), (error) => error.message === 'permission' && /locked/.test(error.detail));
    mine = viewFor(ws, 'u2');
    mine.articles.find((item) => item.id === guide.id).likes = ['u2'];
    assert.doesNotThrow(() => guardSave(ws, mine, 'u2'));
    mine = viewFor(ws, 'u2');
    delete mine.articles.find((item) => item.id === guide.id).locked;
    assert.doesNotThrow(() => guardSave(ws, mine, 'u2'));
    const reader = viewFor(ws, 'u5');
    delete reader.articles.find((item) => item.id === guide.id).locked;
    assert.throws(() => guardSave(ws, reader, 'u5'), /permission/);
  });
  test('the lock survives loading the workspace again', () => {
    const { ws, guide } = setup();
    lockPage(ws, guide.id, true, 'u1');
    const again = upgradeWorkspace(structuredClone(ws));
    assert.equal(again.articles.find((item) => item.id === guide.id).locked.by, 'u1');
  });
});

describe('Page links and backlinks', () => {
  test('pages that link, include, show the database or a synced block of a page are listed, newest first', () => {
    const { ws, space, guide } = setup();
    guide.body = 'Start here.\n\n[[synced:sb1]]\n\nShared words\n\n[[/synced]]';
    const linking = addPage(ws, { spaceId: space.id, title: 'Linking', body: `See [[page:${guide.id}]] first.` }, 'u1');
    const including = addPage(ws, { spaceId: space.id, title: 'Including', body: '[[include:Guide]]' }, 'u1');
    const syncing = addPage(ws, { spaceId: space.id, title: 'Syncing', body: '[[synced-ref:sb1]]' }, 'u1');
    addPage(ws, { spaceId: space.id, title: 'Unrelated', body: 'Nothing here' }, 'u1');
    linking.updated = '2026-12-08T10:00:00Z';
    including.updated = '2026-12-08T11:00:00Z';
    syncing.updated = '2026-12-08T09:30:00Z';
    const found = backlinks(ws, guide, 'u1');
    assert.deepEqual(found.map((item) => [item.page.title, item.kinds.join(',')]), [['Including', 'include'], ['Linking', 'link'], ['Syncing', 'synced']]);
  });
  test('a database shown in a page points back at the database; pages one cannot read are left out', () => {
    const { ws, space } = setup();
    const db = addPage(ws, { spaceId: space.id, title: 'Tasks', kind: 'table' }, 'u1');
    const host = addPage(ws, { spaceId: space.id, title: 'Board page', body: `[[database:${db.id}#lv1]]` }, 'u1');
    const secret = addPage(ws, { spaceId: space.id, title: 'Secret', body: `[[database:${db.id}]]` }, 'u1');
    setPageAccess(ws, secret.id, { restricted: true }, 'u1');
    assert.deepEqual(backlinks(ws, db, 'u5').map((item) => item.page.id), [host.id]);
    assert.equal(backlinks(ws, db, 'u1').length, 2);
  });
  test('a page link is a chip while writing and [[page:ID]] in the text; code keeps the marker', () => {
    const { ws, guide } = setup();
    const html = editorPageHtml(ws, `Read [[page:${guide.id}]] now\n\n\`\`\`\n[[page:${guide.id}]]\n\`\`\``);
    assert.match(html, new RegExp(`<span class="page-chip" data-page-link="${guide.id}" contenteditable="false">Guide</span>`));
    assert.match(html, new RegExp(`<pre class="code-block"><code>\\[\\[page:${guide.id}\\]\\]</code></pre>`));
    assert.equal(htmlToMarkdown(html), `Read [[page:${guide.id}]] now\n\n\`\`\`\n[[page:${guide.id}]]\n\`\`\``);
    assert.match(pageChip(ws, 'gone'), /class="page-chip missing"/);
    assert.equal(filterSlash('page li')[0].id, 'pagelink');
  });
});

describe('Publishing to the web', () => {
  test('a page gets an address name from its title; names stay unique; a name in use is refused', () => {
    assert.equal(cleanSlug('Release Notes 2026!'), 'release-notes-2026');
    assert.equal(cleanSlug('  출시 노트 '), '출시-노트');
    const { ws, space, guide } = setup();
    assert.equal(publishPage(ws, guide.id, { on: true }, 'u1').slug, 'guide');
    const other = addPage(ws, { spaceId: space.id, title: 'Guide', body: 'Second' }, 'u1');
    assert.equal(publishPage(ws, other.id, { on: true }, 'u1').slug, 'guide-2');
    assert.throws(() => publishPage(ws, other.id, { on: true, slug: 'guide' }, 'u1'), /slug-taken/);
    assert.throws(() => publishPage(ws, guide.id, { on: true }, 'u5'), /permission/);
    publishPage(ws, other.id, { on: false }, 'u1');
    assert.equal(other.publish, undefined);
  });
  test('drafts and restricted pages cannot go out', () => {
    const { ws, space } = setup();
    const draft = addPage(ws, { spaceId: space.id, title: 'Draft', body: 'x', status: 'draft' }, 'u1');
    draft.status = 'draft';
    assert.throws(() => publishPage(ws, draft.id, { on: true }, 'u1'), /publish-private/);
    const closed = addPage(ws, { spaceId: space.id, title: 'Closed', body: 'x' }, 'u1');
    setPageAccess(ws, closed.id, { restricted: true }, 'u1');
    assert.throws(() => publishPage(ws, closed.id, { on: true }, 'u1'), /publish-private/);
  });
  test('with sub-pages, a site: open sub-pages come along, a restricted one never does', () => {
    const { ws, space, guide } = setup();
    const one = addPage(ws, { spaceId: space.id, parentId: guide.id, title: 'Chapter one', body: 'One' }, 'u1');
    const deep = addPage(ws, { spaceId: space.id, parentId: one.id, title: 'Section', body: 'Deep' }, 'u1');
    const hidden = addPage(ws, { spaceId: space.id, parentId: guide.id, title: 'Hidden', body: 'No' }, 'u1');
    setPageAccess(ws, hidden.id, { restricted: true }, 'u1');
    publishPage(ws, guide.id, { on: true }, 'u1');
    assert.deepEqual([...publicPages(ws).keys()], [guide.id]);
    publishPage(ws, guide.id, { on: true, children: true }, 'u1');
    assert.deepEqual([...publicPages(ws).keys()].sort(), [guide.id, one.id, deep.id].sort());
    assert.equal(publicPath(ws, deep.id), `/p/guide/${deep.id}`);
    assert.equal(findPublished(ws, 'guide', hidden.id), null);
    const page = publishedHtml(ws, 'guide', deep.id, { english: true });
    assert.equal(page.status, 200);
    assert.match(page.html, /<nav class="site-nav"/);
    assert.match(page.html, new RegExp(`href="/p/guide/${deep.id}" class="here" aria-current="page">Section</a>`));
    assert.doesNotMatch(page.html, /Hidden/);
  });
  test('only what is public shows: links to published pages work, others become names or go; buttons and issue lists go', () => {
    const { ws, space, guide } = setup();
    const shared = addPage(ws, { spaceId: space.id, title: 'Shared', body: 'Shared body' }, 'u1');
    const plain = addPage(ws, { spaceId: space.id, title: 'Plain', body: 'Plain body' }, 'u1');
    const secret = addPage(ws, { spaceId: space.id, title: 'Secret plan', body: 'Do not show' }, 'u1');
    setPageAccess(ws, secret.id, { restricted: true }, 'u1');
    publishPage(ws, shared.id, { on: true }, 'u1');
    guide.body = [`Links: [[page:${shared.id}]], [[page:${plain.id}]], [[page:${secret.id}]].`, '[[include:Shared]]', '[[include:Plain]]',
      '[[button:Add]]', '', '- {{today}}', '', '[[/button]]', '[[issues:SHOP | type=bug]]', 'See [[issue:SHOP-1]].'].join('\n\n');
    publishPage(ws, guide.id, { on: true }, 'u1');
    const body = publicBody(ws, guide);
    assert.match(body, /\[Shared\]\(\/p\/shared\)/);
    assert.match(body, /\*\*Plain\*\*/);
    assert.doesNotMatch(body, /Secret|Do not show|Plain body|\[\[button|\{\{today\}\}|\[\[issues/);
    assert.match(body, /Shared body/);
    assert.match(body, /`SHOP-1`/);
  });
  test('the page is a whole HTML page with no scripts; search engines are kept away unless asked; 404 for others', () => {
    const { ws, guide } = setup();
    guide.icon = '📘';
    guide.body = 'Hello **world**\n\n```math\nx^2\n```';
    publishPage(ws, guide.id, { on: true }, 'u1');
    const page = publishedHtml(ws, 'guide', '', { english: true });
    assert.equal(page.status, 200);
    assert.match(page.html, /^<!DOCTYPE html><html lang="en">/);
    assert.match(page.html, /<title>Guide<\/title>/);
    assert.match(page.html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(page.html, /<strong>world<\/strong>/);
    assert.match(page.html, /<div class="math-block"><math/);
    assert.match(page.html, /<div class="icon" aria-hidden="true">📘<\/div>/);
    assert.doesNotMatch(page.html, /<script/i);
    publishPage(ws, guide.id, { on: true, index: true }, 'u1');
    assert.doesNotMatch(publishedHtml(ws, 'guide').html, /noindex/);
    assert.equal(publishedHtml(ws, 'nothing').status, 404);
    assert.match(publishedHtml(ws, 'nothing', '', { english: false }).html, /공개되어 있지 않거나/);
    publishPage(ws, guide.id, { on: false }, 'u1');
    assert.equal(publishedHtml(ws, 'guide').status, 404);
  });
  test('a published database shows its records as a table, and so does one shown in a published page', () => {
    const { ws, space, guide } = setup();
    const db = addPage(ws, { spaceId: space.id, title: 'Tasks', kind: 'table' }, 'u1');
    startDatabase(ws, db.id, true, 'u1');
    const titleId = db.db.props[0].id;
    addRecord(ws, db.id, { [titleId]: 'Write the docs' }, 'u1');
    guide.body = `Our tasks:\n\n[[database:${db.id}#lv1]]`;
    publishPage(ws, guide.id, { on: true }, 'u1');
    assert.match(publishedHtml(ws, 'guide').html, /<td>Write the docs<\/td>/);
    publishPage(ws, db.id, { on: true }, 'u1');
    assert.match(publishedHtml(ws, 'tasks').html, /<table><thead><tr><th>[^<]+<\/th>/);
  });
});
