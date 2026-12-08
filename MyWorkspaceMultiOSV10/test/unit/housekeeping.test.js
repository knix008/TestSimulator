import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { saveFilter, updateFilter, upgradeWorkspace, visibleFilters } from '../../src/domain/store.js';
import { archiveDoneIssues, archiveIssues, archivedIssues, restoreIssues, staleDoneIssues, workingProject } from '../../src/domain/archive.js';
import { dueState, runDueReminders } from '../../src/domain/reminders.js';
import { addSubscription } from '../../src/domain/subscriptions.js';
import { searchAll } from '../../src/domain/search.js';
import { activityText, renderView } from '../../src/ui/pages.js';

const DAY = 86400000;
const local = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = local(2026, 12, 7);

// The shop example: u1 runs the project, u2 and u3 develop, u4 tests, u5 only views.
function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const project = ws.projects[0];
  return { ws, project, user: (id) => ws.users.find((item) => item.id === id) };
}

describe('Archived issues', () => {
  test('an administrator archives an issue with its sub-tasks; it leaves the working screens and search', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const parent = project.issues.find((item) => project.issues.some((child) => child.parentId === item.id));
    const children = project.issues.filter((item) => item.parentId === parent.id);
    assert.throws(() => archiveIssues(ws, project, [parent.id], 'u2'), /permission/);
    assert.equal(archiveIssues(ws, project, [parent.id], 'u1'), 1 + children.length);
    assert.ok(children.every((child) => child.archived));
    assert.equal(parent.history.at(-1).field, 'archived');
    const working = workingProject(project);
    assert.ok(!working.issues.some((item) => item.id === parent.id));
    assert.ok(workingProject(project, parent.id).issues.some((item) => item.id === parent.id), 'the open one stays');
    assert.ok(!searchAll(ws, parent.key, 'u1').issues.some((hit) => hit.id === parent.id));

    const html = renderView({ ws, project: working, user: user('u1'), ui: { view: 'archive', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(html, new RegExp(`data-action="restore-issue" data-id="${parent.id}"`));
    assert.ok(!html.includes(`data-action="restore-issue" data-id="${children[0].id}"`), 'sub-tasks are listed under their parent');

    // Restoring a sub-task alone brings its parent (and the siblings) back.
    assert.equal(restoreIssues(ws, project, [children[0].id], 'u1'), 1 + children.length);
    assert.equal(archivedIssues(project).length, 0);
  });

  test('finished issues untouched for long enough are archived together', () => {
    const { ws, project } = workspace();
    const done = project.statuses.find((status) => status.category === 'done');
    const old = project.issues.filter((issue) => !issue.parentId).slice(0, 3);
    old.forEach((issue, at) => { issue.statusId = done.id; issue.updated = new Date(NOW - (at === 2 ? 10 : 120) * DAY).toISOString(); });
    const stale = staleDoneIssues(project, 90, NOW).map((issue) => issue.id);
    assert.ok(stale.includes(old[0].id) && stale.includes(old[1].id));
    assert.ok(!stale.includes(old[2].id), 'changed ten days ago');
    assert.ok(archiveDoneIssues(ws, project, 90, 'u1', NOW) >= 2);
    assert.equal(old[2].archived, undefined);
  });
});

describe('Due reminders', () => {
  test('the assignee hears once when an issue is due soon and once when it is overdue; a new due date reminds again', () => {
    setLanguage('en');
    const { ws, project } = workspace();
    const open = project.statuses.find((status) => status.category !== 'done');
    const issue = project.issues.find((item) => item.typeId === 'story');
    Object.assign(issue, { assigneeId: 'u2', statusId: open.id, due: '2026-12-08' });
    assert.equal(dueState(issue, NOW), 'soon');
    const mine = () => ws.inbox.filter((item) => item.userId === 'u2' && item.issueId === issue.id);
    assert.ok(runDueReminders(ws, 'u2', NOW) >= 1);
    assert.equal(mine().length, 1);
    assert.equal(mine()[0].kind, 'due-soon');
    assert.match(activityText({ ws, project }, mine()[0]), new RegExp(`${issue.key} .* is due soon \\(2026-12-08\\)`));
    runDueReminders(ws, 'u2', NOW + 3600000);
    assert.equal(mine().length, 1, 'once');
    runDueReminders(ws, 'u2', local(2026, 12, 9));
    assert.equal(mine()[0].kind, 'overdue');
    assert.equal(mine().length, 2);
    issue.due = '2026-12-10';
    runDueReminders(ws, 'u2', local(2026, 12, 9));
    assert.equal(mine().length, 3, 'the new due date');
    runDueReminders(ws, 'u3', local(2026, 12, 9));
    assert.equal(ws.inbox.filter((item) => item.userId === 'u3' && item.issueId === issue.id).length, 0, 'only the assignee');
  });

  test('finished and archived issues do not remind', () => {
    const { ws, project } = workspace();
    const done = project.statuses.find((status) => status.category === 'done');
    const [a, b] = project.issues.filter((item) => item.typeId === 'story');
    Object.assign(a, { assigneeId: 'u2', statusId: done.id, due: '2026-12-01' });
    Object.assign(b, { assigneeId: 'u2', due: '2026-12-01', archived: true });
    for (const other of project.issues) if (other !== a && other !== b && other.assigneeId === 'u2') other.due = '';
    assert.equal(runDueReminders(ws, 'u2', NOW), 0);
  });
});

describe('Private and shared filters', () => {
  test('a new filter is private unless shared; the owner shares it and replaces its conditions', () => {
    const { ws, project } = workspace();
    const mine = saveFilter(ws, project.id, { name: 'My bugs', conditions: { type: ['bug'] } }, 'u2');
    const builtIn = project.filters.find((filter) => !filter.ownerId);
    assert.ok(visibleFilters(project, 'u2').includes(mine));
    assert.ok(!visibleFilters(project, 'u3').includes(mine));
    assert.ok(visibleFilters(project, 'u3').includes(builtIn));
    assert.throws(() => updateFilter(ws, project.id, mine.id, { shared: true }, 'u3'), /permission/);
    assert.throws(() => addSubscription(ws, project.id, mine.id, { teamId: ws.teams[0].id }, 'u2'), /filter-private|permission/);
    updateFilter(ws, project.id, mine.id, { shared: true, conditions: { type: ['bug'], priority: ['high'] } }, 'u2');
    assert.ok(visibleFilters(project, 'u3').includes(mine));
    assert.deepEqual(mine.conditions, { type: ['bug'], priority: ['high'] });
    updateFilter(ws, project.id, mine.id, { shared: false }, 'u1');
    assert.ok(!visibleFilters(project, 'u3').includes(mine), 'an administrator may make it private');
  });
});
