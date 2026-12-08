import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { runFilter } from '../../src/domain/issue-filter.js';
import { searchAll } from '../../src/domain/search.js';
import { findIssueByKey } from '../../src/domain/issue-macros.js';
import { resolveItems } from '../../src/domain/favorites.js';
import {
  addSecurityLevel, canSeeIssue, deleteSecurityLevel, levelsFor, projectFor, setIssueSecurity, updateSecurityLevel,
} from '../../src/domain/security.js';
import { renderRight, renderView } from '../../src/ui/pages.js';

const NOW = Date.parse('2026-12-07T09:00:00Z');

// The shop example: u1 runs the project (administrator), u2 and u3 develop, u4 tests, u5 only views.
function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const project = ws.projects[0];
  const user = (id) => ws.users.find((item) => item.id === id);
  const issue = project.issues.find((item) => item.typeId !== 'subtask' && item.typeId !== 'epic' && !project.issues.some((child) => child.parentId === item.id));
  return { ws, project, user, issue };
}

describe('Issue security levels', () => {
  test('only a project administrator makes levels, names are unique, and members are kept to known ones', () => {
    const { ws, project } = workspace();
    assert.throws(() => addSecurityLevel(ws, project, { name: 'Private' }, 'u2'), /permission/);
    const level = addSecurityLevel(ws, project, { name: 'Private', roles: ['tester', 'nobody'], users: ['u3', 'ghost'], reporter: 1 }, 'u1');
    assert.deepEqual(level.roles, ['tester']);
    assert.deepEqual(level.users, ['u3']);
    assert.equal(level.reporter, true);
    assert.equal(level.assignee, false);
    assert.throws(() => addSecurityLevel(ws, project, { name: 'private' }, 'u1'), /duplicate-name/);
    assert.throws(() => addSecurityLevel(ws, project, { name: ' ' }, 'u1'), /name-required/);
    updateSecurityLevel(ws, project, level.id, { name: 'Internal', assignee: true }, 'u-admin');
    assert.equal(level.name, 'Internal');
    assert.equal(level.assignee, true);
    assert.deepEqual(level.users, ['u3']);
  });

  test('an issue at a level is seen by its people and the administrators, and nowhere else', () => {
    const { ws, project, issue } = workspace();
    const level = addSecurityLevel(ws, project, { name: 'Testers', roles: ['tester'] }, 'u1');
    issue.reporterId = 'u1';
    issue.assigneeId = 'u1';
    setIssueSecurity(ws, project, issue.id, level.id, 'u1');
    assert.equal(canSeeIssue(ws, project, issue, 'u4'), true, 'a tester is in the level');
    assert.equal(canSeeIssue(ws, project, issue, 'u1'), true, 'the project administrator');
    assert.equal(canSeeIssue(ws, project, issue, 'u-admin'), true, 'the workspace administrator');
    assert.equal(canSeeIssue(ws, project, issue, 'u2'), false);

    // Every place issues are listed leaves it out for u2.
    assert.equal(projectFor(ws, project, 'u2').issues.some((item) => item.id === issue.id), false);
    assert.equal(projectFor(ws, project, 'u4'), project, 'nothing hidden: the same project');
    const all = runFilter(ws, projectFor(ws, project, 'u2'), {}, { now: NOW, user: ws.users.find((u) => u.id === 'u2') });
    assert.equal(all.issues.some((item) => item.id === issue.id), false);
    const hits = (userId) => searchAll(ws, issue.key, userId).issues.map((hit) => hit.id);
    assert.ok(hits('u4').includes(issue.id));
    assert.ok(!hits('u2').includes(issue.id));
    assert.equal(findIssueByKey(ws, issue.key, 'u2'), null);
    assert.ok(findIssueByKey(ws, issue.key, 'u4'));
    const starred = [{ kind: 'issue', id: issue.id }];
    assert.equal(resolveItems(ws, 'u2', starred).length, 0);
    assert.equal(resolveItems(ws, 'u4', starred).length, 1);
  });

  test('the reporter and the assignee are let in when the level says so; a sub-task follows its parent', () => {
    const { ws, project } = workspace();
    const parent = project.issues.find((item) => project.issues.some((child) => child.parentId === item.id));
    const child = project.issues.find((item) => item.parentId === parent.id);
    const level = addSecurityLevel(ws, project, { name: 'Mine', reporter: true }, 'u1');
    parent.reporterId = 'u2';
    parent.assigneeId = 'u3';
    child.assigneeId = 'u5';
    setIssueSecurity(ws, project, parent.id, level.id, 'u1');
    assert.equal(canSeeIssue(ws, project, parent, 'u2'), true);
    assert.equal(canSeeIssue(ws, project, parent, 'u3'), false);
    assert.equal(canSeeIssue(ws, project, child, 'u2'), true, "the parent's reporter sees the sub-task");
    assert.equal(canSeeIssue(ws, project, child, 'u4'), false, 'the sub-task is guarded by the parent');
    updateSecurityLevel(ws, project, level.id, { assignee: true }, 'u1');
    assert.equal(canSeeIssue(ws, project, parent, 'u3'), true);
    assert.equal(canSeeIssue(ws, project, child, 'u5'), true, "the sub-task's own assignee");
  });

  test('someone who is not an administrator picks only a level they are in; deleting a level opens its issues', () => {
    const { ws, project, issue } = workspace();
    const testers = addSecurityLevel(ws, project, { name: 'Testers', roles: ['tester'] }, 'u1');
    const devs = addSecurityLevel(ws, project, { name: 'Developers', roles: ['developer'] }, 'u1');
    assert.deepEqual(levelsFor(ws, project, issue, 'u2').map((level) => level.id), [devs.id]);
    assert.deepEqual(levelsFor(ws, project, issue, 'u1').map((level) => level.id), [testers.id, devs.id]);
    assert.throws(() => setIssueSecurity(ws, project, issue.id, testers.id, 'u2'), /security-not-member/);
    assert.throws(() => setIssueSecurity(ws, project, issue.id, devs.id, 'u5'), /permission/);
    setIssueSecurity(ws, project, issue.id, devs.id, 'u2');
    assert.equal(issue.securityLevelId, devs.id);
    assert.equal(canSeeIssue(ws, project, issue, 'u4'), false);
    assert.equal(deleteSecurityLevel(ws, project, devs.id, 'u1'), 1);
    assert.equal(issue.securityLevelId, '');
    assert.equal(canSeeIssue(ws, project, issue, 'u4'), true);
  });

  test('project settings list the levels, and the issue shows its level as a choice', () => {
    setLanguage('en');
    const { ws, project, issue, user } = workspace();
    const level = addSecurityLevel(ws, project, { name: 'Testers', roles: ['tester'], assignee: true }, 'u1');
    setIssueSecurity(ws, project, issue.id, level.id, 'u1');
    const ctx = (view) => ({ ws, project, user: user('u1'), ui: { view, issueId: issue.id, issueTab: 'details', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    const settings = renderView(ctx('project-settings'));
    assert.match(settings, /Security levels/);
    assert.match(settings, /data-action="edit-security-level" data-id="[^"]+"/);
    assert.match(settings, /Tester, Assignee/);
    assert.match(settings, /1 issue</);
    const detail = renderRight(ctx('issue'));
    assert.match(detail, /<select data-issue-security[^>]*>/);
    assert.match(detail, new RegExp(`<option value="${level.id}" selected`));
  });
});

describe('Security level in the issue filter', () => {
  test('a level (by id or name) finds the issues at it, and "none" the open ones', () => {
    const { ws, project, issue, user } = workspace();
    const level = addSecurityLevel(ws, project, { name: 'Testers', roles: ['tester'] }, 'u1');
    setIssueSecurity(ws, project, issue.id, level.id, 'u1');
    const ctx = { now: NOW, user: user('u1') };
    assert.deepEqual(runFilter(ws, project, { security: ['Testers'] }, ctx).issues.map((item) => item.id), [issue.id]);
    assert.deepEqual(runFilter(ws, project, { security: [level.id] }, ctx).issues.map((item) => item.id), [issue.id]);
    assert.equal(runFilter(ws, project, { security: ['none'] }, ctx).issues.some((item) => item.id === issue.id), false);
  });
});
