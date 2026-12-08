import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import {
  addComponent, createIssue, defaultAssignee, deleteComponent, toggleFlag, updateComponent, updateIssue, updateProject, upgradeWorkspace,
} from '../../src/domain/store.js';
import { runFilter } from '../../src/domain/issue-filter.js';
import { addPage, commentPage, pageViewers, recordPageView, updatePage, watchSpace } from '../../src/domain/wiki.js';
import { activityText, renderRight, renderView } from '../../src/ui/pages.js';
import { pageInfoPanel, spaceInfoPanel } from '../../src/ui/extra.js';

const NOW = Date.parse('2026-12-07T09:00:00Z');

// The shop example: u1 runs the project, u2 and u3 develop, u4 tests, u5 only views.
function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const project = ws.projects[0];
  return { ws, project, user: (id) => ws.users.find((item) => item.id === id) };
}

describe('Flagging an issue', () => {
  test('an editor flags and unflags; it is kept in the history and found with flagged', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    // A story on the board: one in the active sprint.
    const active = project.sprints.find((sprint) => sprint.state === 'active');
    const issue = project.issues.find((item) => item.typeId === 'story' && item.sprintId === active.id);
    assert.throws(() => toggleFlag(ws, project.id, issue.id, 'u5'), /permission/);
    assert.equal(toggleFlag(ws, project.id, issue.id, 'u2'), true);
    assert.equal(issue.history.at(-1).field, 'flagged');
    const found = (filter) => runFilter(ws, project, filter, { now: NOW, user: user('u1') }).issues.map((item) => item.id);
    assert.deepEqual(found({ flagged: ['yes'] }), [issue.id]);
    assert.ok(!found({ flagged: ['no'] }).includes(issue.id));
    const board = renderView({ ws, project, user: user('u1'), ui: { view: 'board', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(board, new RegExp(`class="card[^"]* flagged" data-card="${issue.id}"`));
    const side = renderRight({ ws, project, user: user('u1'), ui: { view: 'issue', issueId: issue.id, issueTab: 'details', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(side, /data-action="toggle-flag"[^>]*>.*Remove the flag/s);
    assert.equal(toggleFlag(ws, project.id, issue.id, 'u2'), false);
    assert.deepEqual(found({ flagged: ['yes'] }), []);
  });
});

describe('Default assignee', () => {
  test('a component whose lead takes new work gets the unassigned issues; else the project lead when asked', () => {
    const { ws, project } = workspace();
    const component = addComponent(ws, project.id, { name: 'Payments', leadId: 'u3' }, 'u1');
    assert.equal(defaultAssignee(project, { componentIds: [component.id] }), '', 'not until it assigns automatically');
    updateComponent(ws, project.id, component.id, { autoAssign: true }, 'u1');
    const made = createIssue(ws, project.id, { summary: 'Refund button', componentIds: [component.id], assigneeId: '' }, 'u2');
    assert.equal(made.assigneeId, 'u3');
    const chosen = createIssue(ws, project.id, { summary: 'Chosen', componentIds: [component.id], assigneeId: 'u4' }, 'u2');
    assert.equal(chosen.assigneeId, 'u4', 'a chosen assignee stays');

    // Given the component later: an issue nobody has goes to the lead.
    const later = createIssue(ws, project.id, { summary: 'Later', assigneeId: '' }, 'u2');
    assert.equal(later.assigneeId, '');
    updateIssue(ws, project.id, later.id, { componentIds: [component.id] }, 'u2');
    assert.equal(later.assigneeId, 'u3');

    updateProject(ws, project.id, { defaultAssignee: 'lead' }, 'u1');
    const plain = createIssue(ws, project.id, { summary: 'Plain', assigneeId: '' }, 'u2');
    assert.equal(plain.assigneeId, project.leadId);
    assert.throws(() => updateComponent(ws, project.id, component.id, { name: 'x' }, 'u2'), /permission/);
    deleteComponent(ws, project.id, component.id, 'u1');
    assert.equal(made.componentIds.length, 0);
  });
});

describe('Page views and watching a workspace', () => {
  test('views count per person and show in the page and workspace panels', () => {
    setLanguage('en');
    const { ws, user } = workspace();
    const space = ws.spaces.find((item) => item.scope === 'company');
    const page = addPage(ws, { spaceId: space.id, title: 'Release notes', body: 'Hello' }, 'u1');
    recordPageView(page, 'u2', '2026-12-07T08:00:00Z');
    recordPageView(page, 'u2', '2026-12-07T09:00:00Z');
    recordPageView(page, 'u3', '2026-12-07T08:30:00Z');
    assert.equal(page.views, 3);
    assert.deepEqual(pageViewers(page).map((seen) => [seen.userId, seen.count]), [['u2', 2], ['u3', 1]]);
    const ctx = { ws, user: user('u1'), ui: { view: 'knowledge', spaceId: space.id, articleId: page.id, screenFind: {} }, settings: { language: 'en' }, now: NOW };
    const panel = pageInfoPanel(ctx);
    assert.match(panel, /Viewed by/);
    assert.match(panel, /2 people/);
    const spacePanel = spaceInfoPanel({ ...ctx, ui: { ...ctx.ui, articleId: '' } });
    assert.match(spacePanel, /Most viewed/);
    assert.match(spacePanel, /Release notes<\/span><small>3 views/);
  });

  test('a workspace watcher hears of new pages, changes and comments; only readers do', () => {
    setLanguage('en');
    const { ws } = workspace();
    const space = ws.spaces.find((item) => item.scope === 'company');
    assert.equal(watchSpace(ws, space.id, 'u4'), true);
    const page = addPage(ws, { spaceId: space.id, title: 'Holiday plan', body: 'Draft' }, 'u1');
    const notices = () => (ws.inbox || []).filter((item) => item.userId === 'u4').map((item) => item.kind);
    assert.deepEqual(notices(), ['page-new']);
    assert.match(activityText({ ws, project: null }, ws.inbox.find((item) => item.userId === 'u4')), /created the page Holiday plan/);
    updatePage(ws, page.id, { body: 'Final' }, 'u1');
    commentPage(ws, page.id, 'Looks good', 'u2');
    assert.deepEqual(notices().sort(), ['page', 'page-comment', 'page-new']);
    assert.equal(watchSpace(ws, space.id, 'u4'), false);
    updatePage(ws, page.id, { body: 'Again' }, 'u2');
    assert.equal(notices().length, 3, 'no more after stopping');
  });
});
