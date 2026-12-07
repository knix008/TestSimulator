import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { addLink, cloneIssue, upgradeWorkspace } from '../../src/domain/store.js';
import { timeInStatus } from '../../src/domain/reports.js';
import { addPage, addSpace, movePageToSpace, spacesToMoveInto, addPersonalSpace } from '../../src/domain/wiki.js';
import { renderView } from '../../src/ui/pages.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-07T12:00:00Z');

// The shop example: u1 runs the project, u2 and u3 develop, u4 tests, u5 only views.
function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  return { ws, project: ws.projects[0], user: (id) => ws.users.find((item) => item.id === id) };
}

describe('Time in status', () => {
  test('each status gets the time between the changes, and the current status runs until now', () => {
    const { project } = workspace();
    const at = (days) => new Date(NOW - days * DAY).toISOString();
    const issue = {
      id: 'x', key: 'X-1', summary: 'x', statusId: 'review', created: at(10),
      history: [
        { field: 'status', from: 'todo', to: 'progress', at: at(8) },
        { field: 'status', from: 'progress', to: 'review', at: at(3) },
      ],
    };
    const other = { id: 'y', key: 'X-2', summary: 'y', statusId: 'todo', created: at(4), history: [] };
    const data = timeInStatus(project, [issue, other], NOW);
    const row = data.rows.find((item) => item.id === 'x');
    assert.equal(row.times.todo, 2 * DAY);
    assert.equal(row.times.progress, 5 * DAY);
    assert.equal(row.times.review, 3 * DAY);
    assert.equal(row.total, 10 * DAY);
    assert.equal(data.average.todo, 3 * DAY, 'two issues: 2 and 4 days');
    assert.equal(data.average.done, 0);
  });

  test('the report tab shows averages and one row per issue', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const html = renderView({ ws, project, user: user('u1'), ui: { view: 'reports', report: 'status-time', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(html, /data-id="status-time"/);
    assert.match(html, /class="data status-time"/);
    assert.match(html, /<tr class="status-time-average"><td colspan="2">Average<\/td>/);
  });
});

describe('Cloning with sub-tasks and links', () => {
  test('the copy gets the summary given, copies of the sub-tasks, and the same links', () => {
    const { ws, project } = workspace();
    const source = project.issues.find((item) => project.issues.some((child) => child.parentId === item.id));
    const children = project.issues.filter((item) => item.parentId === source.id);
    const other = project.issues.find((item) => item.id !== source.id && !item.parentId && !(source.links || []).some((link) => link.otherId === item.id));
    addLink(ws, project.id, source.id, 'relates', other.id, 'u1');
    const before = project.issues.length;
    const copy = cloneIssue(ws, project.id, source.id, 'u1', { summary: 'Second try', subtasks: true, links: true });
    assert.equal(copy.summary, 'Second try');
    const copied = project.issues.filter((item) => item.parentId === copy.id);
    assert.deepEqual(copied.map((item) => item.summary), children.map((item) => item.summary));
    assert.equal(project.issues.length, before + 1 + children.length);
    assert.ok(copy.links.some((link) => link.type === 'relates' && link.otherId === other.id));
    assert.ok(copy.links.some((link) => link.type === 'clones' && link.otherId === source.id));
    const plain = cloneIssue(ws, project.id, source.id, 'u1');
    assert.equal(plain.summary, `${source.summary} (2)`);
    assert.equal(project.issues.filter((item) => item.parentId === plain.id).length, 0);
  });
});

describe('Moving a page to another workspace', () => {
  test('the page and the pages under it move; it lands at the top; only workspaces one may use are offered', () => {
    const { ws } = workspace();
    const from = ws.spaces.find((item) => item.scope === 'company');
    const to = addSpace(ws, { name: 'Archive docs', key: 'ARCH' }, 'u1');
    const top = addPage(ws, { spaceId: from.id, title: 'Top' }, 'u1');
    const page = addPage(ws, { spaceId: from.id, title: 'Guide', parentId: top.id }, 'u1');
    const child = addPage(ws, { spaceId: from.id, title: 'Guide part', parentId: page.id }, 'u1');
    assert.equal(movePageToSpace(ws, page.id, to.id, 'u1'), 2);
    assert.equal(page.spaceId, to.id);
    assert.equal(page.parentId, '');
    assert.equal(child.spaceId, to.id);
    assert.equal(child.parentId, page.id);
    assert.equal(top.spaceId, from.id);
    const personal = addPersonalSpace(ws, 'u2', 'Mine');
    assert.ok(!spacesToMoveInto(ws, 'u1').includes(personal), "someone else's personal space");
    assert.throws(() => movePageToSpace(ws, top.id, personal.id, 'u1'), /permission/);
  });
});
