import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { moveIssue, toggleVote, upgradeWorkspace } from '../../src/domain/store.js';
import { burnup } from '../../src/domain/reports.js';
import { deleteSpace } from '../../src/domain/wiki.js';
import { ensureSpaceScopes } from '../../src/domain/teams.js';
import { renderView } from '../../src/ui/pages.js';
import { renderNav } from '../../src/ui/chrome.js';

const NOW = Date.parse('2026-12-07T09:00:00Z');
const workspace = () => {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const admin = ws.users.find((user) => user.admin) || ws.users[0];
  return { ws, admin };
};

describe('Issues: votes, moving issues, burnup, quick filters', () => {
  test('a vote counts once per person, again takes it back; not for the reporter', () => {
    const { ws, admin } = workspace();
    const project = ws.projects[0];
    const issue = project.issues.find((item) => item.reporterId && item.reporterId !== admin.id);
    assert.equal(toggleVote(ws, project.id, issue.id, admin.id), true);
    assert.deepEqual(issue.votes, [admin.id]);
    assert.equal(toggleVote(ws, project.id, issue.id, admin.id), false);
    assert.throws(() => toggleVote(ws, project.id, issue.id, issue.reporterId), /vote-own|permission/);
  });

  test('an issue moves with its sub-tasks, gets the next key there and leaves the old project\'s things', () => {
    const { ws, admin } = workspace();
    const [from, to] = ws.projects;
    assert.ok(to, 'the example has a second project');
    const parent = from.issues.find((item) => from.issues.some((child) => child.parentId === item.id)) || from.issues.find((item) => item.typeId !== 'subtask' && item.typeId !== 'epic');
    const children = from.issues.filter((item) => item.parentId === parent.id).length;
    const oldKey = parent.key;
    const before = to.issues.length;
    moveIssue(ws, from.id, parent.id, to.id, admin.id);
    assert.equal(to.issues.length, before + 1 + children);
    assert.ok(parent.key.startsWith(`${to.key}-`));
    assert.deepEqual(parent.oldKeys, [oldKey]);
    assert.equal(parent.sprintId, '');
    assert.ok(to.statuses.some((status) => status.id === parent.statusId));
    assert.ok(!from.issues.some((item) => item.id === parent.id || item.parentId === parent.id));
    assert.throws(() => moveIssue(ws, to.id, parent.id, to.id, admin.id), /same-project/);
  });

  test('burnup: scope over the sprint and done work up to today', () => {
    const { ws } = workspace();
    const project = ws.projects[0];
    const sprint = project.sprints.find((item) => item.start && item.end);
    const data = burnup(project, sprint, NOW);
    assert.ok(data.days.length >= 2);
    for (const day of data.days) {
      assert.ok(day.scope >= 0);
      if (day.done != null) assert.ok(day.done <= day.scope + 1e-9);
    }
  });

  test('board quick filters are offered and "only my issues" narrows the cards', () => {
    setLanguage('en');
    const { ws, admin } = workspace();
    const project = ws.projects[0];
    const ctx = (quick) => ({ ws, project, user: admin, settings: {}, now: NOW, ui: { view: 'board', screenFind: {}, quickFilters: quick } });
    const all = renderView(ctx({}));
    assert.match(all, /data-action="quick-filter" data-id="mine"/);
    const board = project.boards[0];
    const mine = renderView(ctx({ [board.id]: ['mine'] }));
    const count = (html) => (html.match(/data-card="/g) || []).length;
    assert.ok(count(mine) <= count(all));
    assert.match(mine, /chip-toggle on/);
  });
});

describe('Deleting a workspace', () => {
  test('the company workspace stays deleted after the workspace is opened again', () => {
    const { ws, admin } = workspace();
    const company = ws.spaces.find((space) => space.scope === 'company');
    deleteSpace(ws, company.id, admin.id, true);
    ensureSpaceScopes(ws);
    upgradeWorkspace(ws);
    assert.ok(!ws.spaces.some((space) => space.scope === 'company'));
    const team = ws.spaces.find((space) => space.scope === 'team');
    if (team) {
      deleteSpace(ws, team.id, admin.id, true);
      upgradeWorkspace(ws);
      assert.ok(!ws.spaces.some((space) => space.id === team.id || (space.scope === 'team' && space.teamId === team.teamId)));
    }
  });

  test('each workspace in the left tree has its own delete button for those who may delete it', () => {
    setLanguage('en');
    const { ws, admin } = workspace();
    const html = renderNav({ ws, project: ws.projects[0], user: admin, settings: {}, ui: { view: 'knowledge', ready: true } });
    const spaces = (html.match(/data-action="open-workspace"/g) || []).length;
    assert.ok(spaces > 0);
    assert.equal((html.match(/data-action="delete-workspace"/g) || []).length, spaces);
  });
});
