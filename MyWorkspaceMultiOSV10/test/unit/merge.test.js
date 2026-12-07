import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { alreadyOpen, mergeWorkspace } from '../../src/domain/merge.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { setLanguage } from '../../src/i18n.js';
import { renderStart } from '../../src/ui/start.js';

const example = (id) => upgradeWorkspace(exampleWorkspace(id, Date.parse('2026-11-15T12:00:00Z'), 'en'));

describe('Adding an example to the workspace', () => {
  test('a second example joins the first: every project stays, people and teams are not doubled', () => {
    const ws = example('shop');
    const me = ws.users[0].id;
    const before = ws.projects.map((project) => project.key);
    const site = example('site');
    assert.equal(alreadyOpen(ws, site), false);
    const added = mergeWorkspace(ws, site, { meId: me });
    const merged = upgradeWorkspace(ws);
    assert.deepEqual(merged.projects.map((project) => project.key), [...before, 'SITE']);
    assert.equal(added.length, 1);
    // The same people (same e-mail) are not added twice; ids stay unique in every list.
    const emails = merged.users.map((user) => user.email).filter(Boolean);
    assert.equal(new Set(emails).size, emails.length);
    for (const key of ['users', 'teams', 'projects', 'spaces', 'documents', 'articles']) {
      const ids = (merged[key] || []).map((item) => item.id);
      assert.equal(new Set(ids).size, ids.length, key);
    }
    // Only one company page workspace; the new project's documents came along.
    assert.equal(merged.spaces.filter((space) => (space.scope || 'company') === 'company').length, 1);
    assert.ok(merged.documents.length > example('shop').documents.length);
  });

  test('the same example again is already open; a taken key gets the next free one', () => {
    const ws = example('shop');
    assert.equal(alreadyOpen(ws, example('shop')), true);
    const copy = example('shop');
    copy.projects[0].name = 'Shop copy';
    mergeWorkspace(ws, copy, { meId: ws.users[0].id });
    const moved = ws.projects.find((project) => project.name === 'Shop copy');
    assert.equal(moved.key, 'SHOP2');
    assert.ok(moved.issues.every((issue) => issue.key.startsWith('SHOP2-')));
    const ids = ws.projects.map((project) => project.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('the start page lists every project of the workspace', () => {
    setLanguage('en');
    const ws = example('shop');
    mergeWorkspace(ws, example('site'), { meId: ws.users[0].id });
    const html = renderStart({ ws, ui: { loginUser: ws.users[0].id }, settings: {}, user: ws.users[0] });
    assert.equal((html.match(/data-action="open-project"/g) || []).length, ws.projects.length);
    assert.ok(ws.projects.length >= 3);
  });
});
