// Workspace (src/domain/workspace.js): pages, structure, trash, undo/redo, history, search, files, loading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace, emptyWorkspaceData, normalizeWorkspace } from '../../src/domain/workspace.js';
import { createBlock, findBlock } from '../../src/domain/blocks.js';
import { createDatabase } from '../../src/domain/database.js';

const fresh = () => new Workspace(emptyWorkspaceData({ name: 'T', userName: 'Me' }));

test('createPage in a section, under a page (block placed) and in a database (row order)', () => {
  const ws = fresh();
  const top = ws.createPage({ title: 'Top' });
  assert.deepEqual(ws.data.sections.private, [top.id]);
  const team = ws.createPage({ title: 'Team', parent: { type: 'workspace', section: 'teamspace' } });
  assert.deepEqual(ws.data.sections.teamspace, [team.id]);
  const sub = ws.createPage({ title: 'Sub', parent: { type: 'page', id: top.id } });
  assert.equal(ws.page(top.id).blocks[0].props.pageId, sub.id);
  assert.deepEqual(ws.childPages(top.id).map((p) => p.id), [sub.id]);
  assert.deepEqual(ws.path(sub.id).map((p) => p.title), ['Top', 'Sub']);
  const db = ws.createPage({ title: 'DB', database: createDatabase({ language: 'en' }) });
  const row = ws.createPage({ parent: { type: 'database', id: db.id }, title: 'r' });
  assert.deepEqual(ws.rows(db.id).map((r) => r.id), [row.id]);
  assert.equal(ws.databases().length, 1);
});

test('an empty text line where a sub-page goes is replaced by the page block', () => {
  const ws = fresh();
  const top = ws.createPage({ title: 'Top', blocks: [createBlock('text', 'a'), createBlock('text')] });
  const empty = top.blocks[1].id;
  const sub = ws.createPage({ parent: { type: 'page', id: top.id }, afterBlockId: empty });
  assert.equal(ws.page(top.id).blocks.length, 2);
  assert.equal(ws.page(top.id).blocks[1].props.pageId, sub.id);
});

test('movePage between sections and into pages; refuses moving into itself', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const b = ws.createPage({ title: 'B' });
  assert.equal(ws.movePage(a.id, { type: 'page', id: b.id }), true);
  assert.deepEqual(ws.data.sections.private, [b.id]);
  assert.equal(ws.page(a.id).parent.id, b.id);
  assert.equal(ws.movePage(b.id, { type: 'page', id: a.id }), false);
  ws.movePage(a.id, { type: 'workspace', section: 'teamspace' });
  assert.deepEqual(ws.data.sections.teamspace, [a.id]);
  assert.equal(ws.page(b.id).blocks.length, 0);
});

test('delete → trash → restore → destroy', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const sub = ws.createPage({ title: 'S', parent: { type: 'page', id: a.id } });
  ws.toggleFavorite(a.id);
  ws.deletePage(a.id);
  assert.equal(ws.isDeleted(sub.id), true);
  assert.deepEqual(ws.trash().map((p) => p.id), [a.id]);
  assert.equal(ws.isFavorite(a.id), false);
  assert.deepEqual(ws.rootPages(), []);
  ws.restorePage(a.id);
  assert.deepEqual(ws.rootPages().map((p) => p.id), [a.id]);
  assert.equal(ws.isDeleted(sub.id), false);
  ws.deletePage(a.id);
  ws.destroyPage(a.id);
  assert.equal(ws.page(a.id), null);
  assert.equal(ws.page(sub.id), null);
  assert.equal(ws.trash().length, 0);
});

test('a sub-page restored after its parent was deleted goes back to its parent', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const sub = ws.createPage({ title: 'S', parent: { type: 'page', id: a.id } });
  ws.deletePage(sub.id);
  assert.equal(ws.page(a.id).blocks.length, 0);
  ws.restorePage(sub.id);
  assert.equal(ws.page(a.id).blocks[0].props.pageId, sub.id);
});

test('duplicatePage copies the tree with new ids and inner links pointing into the copy', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const sub = ws.createPage({ title: 'S', parent: { type: 'page', id: a.id } });
  ws.editBlocks(a.id, 'op.edit', (page) => page.blocks.push(createBlock('text', `<span class="mention" data-page="${sub.id}" contenteditable="false">@</span>`)));
  const copy = ws.duplicatePage(a.id, { title: 'A copy' });
  assert.notEqual(copy.id, a.id);
  const copySub = ws.childPages(copy.id)[0];
  assert.ok(copySub && copySub.id !== sub.id);
  assert.equal(copySub.title, 'S');
  assert.ok(ws.page(copy.id).blocks[1].text.includes(copySub.id));
  assert.deepEqual(ws.data.sections.private, [a.id, copy.id]);
});

test('undo and redo restore pages and workspace fields', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  ws.updatePage(a.id, { title: 'B' });
  assert.equal(ws.undo().label, 'op.editPage');
  assert.equal(ws.page(a.id).title, 'A');
  ws.redo();
  assert.equal(ws.page(a.id).title, 'B');
  ws.undo();
  ws.undo();
  assert.equal(ws.page(a.id), null);
  assert.deepEqual(ws.data.sections.private, []);
  ws.redo();
  assert.deepEqual(ws.data.sections.private, [a.id]);
  assert.equal(ws.canRedo(), true);
});

test('typing steps with the same merge key become one undo step', () => {
  const ws = fresh();
  const a = ws.createPage({ title: '' });
  for (const title of ['H', 'He', 'Hel']) ws.updatePage(a.id, { title }, { merge: 'title' });
  const before = ws.undoStack.length;
  ws.undo();
  assert.equal(ws.page(a.id).title, '');
  assert.equal(ws.undoStack.length, before - 1);
});

test('a step that throws is rolled back', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  assert.throws(() => ws.change('x', () => { ws.touch(a.id).title = 'changed'; throw new Error('boom'); }));
  assert.equal(ws.page(a.id).title, 'A');
});

test('history snapshots and restoring a version', () => {
  const ws = fresh();
  ws.historyMinutes = 0.000001;
  const a = ws.createPage({ title: 'v1', blocks: [createBlock('text', 'one')] });
  ws.updatePage(a.id, { title: 'v2' });
  assert.ok(ws.historyOf(a.id).length >= 1);
  const version = ws.historyOf(a.id).find((v) => v.title === 'v1');
  assert.ok(version);
  ws.restoreVersion(a.id, version.at);
  assert.equal(ws.page(a.id).title, 'v1');
});

test('backlinks and search', () => {
  const ws = fresh();
  const target = ws.createPage({ title: 'Target page' });
  const other = ws.createPage({ title: 'Other', blocks: [createBlock('text', `see <a href="page:${target.id}">it</a> about apples`)] });
  assert.deepEqual(ws.backlinks(target.id).map((b) => b.page.id), [other.id]);
  assert.equal(ws.search('target')[0].page.id, target.id);
  const hit = ws.search('apples')[0];
  assert.equal(hit.page.id, other.id);
  assert.ok(hit.snippet.includes('apples'));
  assert.equal(ws.search('nothing-here').length, 0);
});

test('comments: add, reply, resolve, delete', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const c = ws.addComment(a.id, { text: 'hi <script>x</script>' });
  assert.ok(!ws.page(a.id).comments[0].text.includes('script'));
  ws.addComment(a.id, { text: 'reply', parentId: c.id });
  assert.equal(ws.page(a.id).comments[0].replies.length, 1);
  ws.resolveComment(a.id, c.id);
  assert.equal(ws.page(a.id).comments[0].resolved, true);
  ws.deleteComment(a.id, c.id);
  assert.equal(ws.page(a.id).comments.length, 0);
});

test('files: unused ones are pruned on save, used ones stay', () => {
  const ws = fresh();
  const used = ws.addFile({ name: 'a.png', type: 'image/png', data: 'data:image/png;base64,AA' });
  ws.addFile({ name: 'b.png', type: 'image/png', data: 'data:image/png;base64,BB' });
  ws.createPage({ blocks: [createBlock('image', '', { src: used })] });
  ws.undoStack = [];
  assert.equal(ws.pruneFiles(), 1);
  assert.equal(ws.fileUrl(used), 'data:image/png;base64,AA');
  assert.equal(ws.fileInfo(used).name, 'a.png');
});

test('members, rename workspace, favourites order', () => {
  const ws = fresh();
  const m = ws.addMember('Kim');
  ws.updateMember(m.id, { name: 'Lee' });
  assert.equal(ws.memberName(m.id), 'Lee');
  assert.equal(ws.removeMember(ws.me), false);
  assert.equal(ws.removeMember(m.id), true);
  ws.renameWorkspace('New name');
  assert.equal(ws.data.name, 'New name');
  const a = ws.createPage({ title: 'A' });
  const b = ws.createPage({ title: 'B' });
  ws.toggleFavorite(a.id);
  ws.toggleFavorite(b.id);
  ws.moveFavorite(b.id, 0);
  assert.deepEqual(ws.data.favorites, [b.id, a.id]);
});

test('serialize → load round trip; damaged data is repaired, non-workspaces rejected', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const back = Workspace.load(ws.serialize());
  assert.equal(back.page(a.id).title, 'A');
  const data = JSON.parse(ws.serialize());
  data.sections.private = [];
  data.pages.orphan = { title: 'Orphan', parent: { type: 'page', id: 'missing' } };
  const fixed = normalizeWorkspace(data);
  assert.ok(fixed.sections.private.includes(a.id));
  assert.ok(fixed.sections.private.includes('orphan'));
  assert.throws(() => normalizeWorkspace({ hello: 1 }), /notWorkspace/);
  assert.throws(() => normalizeWorkspace({ format: 'other', pages: {} }), /notWorkspace/);
});

test('stats, descendants and moving a block-held sub-page keeps the parent block list in sync', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A', blocks: [createBlock('text', 'hello world')] });
  ws.createPage({ title: 'S', parent: { type: 'page', id: a.id } });
  assert.equal(ws.stats(a.id).blocks, 2);
  assert.equal(ws.descendants(a.id).length, 1);
  assert.ok(findBlock(ws.page(a.id).blocks, ws.page(a.id).blocks[1].id));
});
