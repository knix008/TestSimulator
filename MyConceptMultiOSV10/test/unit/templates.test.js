// Templates (src/domain/templates.js): every template installs cleanly into a fresh workspace.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, TEMPLATE_CATEGORIES, installTemplate, seedWorkspace } from '../../src/domain/templates.js';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { walk } from '../../src/domain/blocks.js';
import { orderedProps, valueText } from '../../src/domain/database.js';

const fresh = () => new Workspace(emptyWorkspaceData({ name: 'T', userName: 'Me' }));

for (const language of ['ko', 'en']) {
  for (const template of TEMPLATES) {
    test(`template "${template.id}" (${language}) installs without leftovers`, () => {
      const ws = fresh();
      const top = installTemplate(ws, template, { language });
      assert.ok(ws.page(top.id), 'top page exists');
      assert.ok(TEMPLATE_CATEGORIES.includes(template.category));
      assert.ok(top.title, 'has a title');
      for (const page of Object.values(ws.pages)) {
        walk(page.blocks, (block) => {
          assert.ok(!block.inlineDb && !block.subpage, `unresolved spec block in ${page.title}`);
          assert.ok(block.id && block.type, 'block has id and type');
          if (block.type === 'page' || block.type === 'database') assert.ok(ws.page(block.props.pageId), 'page block points at a page');
        });
        if (page.database) {
          assert.ok(page.database.views.length >= 1);
          for (const view of page.database.views) if (view.group?.prop) assert.ok(page.database.properties[view.group.prop], `group prop of ${view.name}`);
        }
      }
      // Rendering every value of every row never throws.
      for (const db of ws.databases()) for (const row of ws.rows(db.id)) for (const prop of orderedProps(db)) valueText(ws, row, prop, { language });
      assert.equal(ws.undoStack.length, 1, 'one undo step');
    });
  }
}

test('"projects": two-way relation and rollups resolve', () => {
  const ws = fresh();
  installTemplate(ws, TEMPLATES.find((t) => t.id === 'projects'), { language: 'en' });
  const projects = ws.databases().find((d) => d.title === 'Projects');
  const tasks = ws.databases().find((d) => d.title === 'Tasks');
  assert.ok(projects && tasks);
  const rel = orderedProps(projects).find((p) => p.type === 'relation');
  assert.equal(rel.databaseId, tasks.id);
  assert.ok(rel.relatedPropId && tasks.database.properties[rel.relatedPropId]);
  const site = ws.rows(projects.id).find((r) => r.title === 'Website redesign');
  const progress = orderedProps(projects).find((p) => p.name === 'Progress');
  const count = orderedProps(projects).find((p) => p.name === 'Task count');
  assert.equal(valueText(ws, site, progress), '66.7%');
  assert.equal(valueText(ws, site, count), '3');
  const back = ws.rows(tasks.id).find((r) => r.title === 'Sitemap');
  assert.deepEqual(back.props[rel.relatedPropId], [site.id]);
});

test('inline databases of "getting-started" are placed in the page, and seeding leaves no undo', () => {
  const ws = fresh();
  const page = seedWorkspace(ws, 'en');
  const blocks = [];
  walk(ws.page(page.id).blocks, (b) => { blocks.push(b); });
  const db = blocks.find((b) => b.type === 'database');
  assert.ok(db && ws.page(db.props.pageId).database.inline);
  assert.equal(ws.undoStack.length, 0);
  assert.equal(ws.dirty, false);
});
