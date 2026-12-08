import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { addWorklog, upgradeWorkspace } from '../../src/domain/store.js';
import { runFilter } from '../../src/domain/issue-filter.js';
import { timesheet } from '../../src/domain/reports.js';
import { releaseGroups, releaseNotes } from '../../src/domain/releasenotes.js';
import { addPage, addSpace, addColumn, addRow, copyPage, deletePage } from '../../src/domain/wiki.js';
import { renderView } from '../../src/ui/pages.js';
import { renderModal } from '../../src/ui/chrome.js';

const DAY = 24 * 3600000;
const NOW = Date.parse('2026-12-07T12:00:00Z');

// The shop example: u1 runs the project, u2 and u3 develop, u4 tests, u5 only views.
function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  return { ws, project: ws.projects[0], user: (id) => ws.users.find((item) => item.id === id) };
}

describe('Linked issues and teams in the issue filter', () => {
  test('"linked to" gives the issues linked to one issue, by its key or id', () => {
    const { ws, project } = workspace();
    const source = project.issues.find((issue) => (issue.links || []).length > 1);
    const linked = source.links.map((link) => project.issues.find((issue) => issue.id === link.otherId).key).sort();
    assert.deepEqual(runFilter(ws, project, { linked: [source.key] }).issues.map((issue) => issue.key).sort(), linked);
    assert.deepEqual(runFilter(ws, project, { linked: [source.id] }).issues.map((issue) => issue.key).sort(), linked);
    assert.equal(runFilter(ws, project, { linked: ['NOPE-1'] }).issues.length, 0);
  });

  test("the assignee's team picks the work of a team's people, by id, name or key", () => {
    const { ws, project } = workspace();
    const team = ws.teams[0];
    const people = new Set(team.members.map((member) => member.userId));
    const expected = project.issues.filter((issue) => people.has(issue.assigneeId) && issue.typeId !== 'epic').length;
    const work = (team) => runFilter(ws, project, { team: [team] }).issues.filter((issue) => issue.typeId !== 'epic').length;
    assert.ok(expected > 0);
    assert.equal(work(team.id), expected);
    assert.equal(work(team.name), expected);
    if (team.key) assert.equal(work(team.key), expected);
    assert.equal(work('nobody'), 0);
  });
});

describe('Timesheet', () => {
  test('minutes per person per day over the last days; older work is left out', () => {
    const { ws, project } = workspace();
    for (const issue of project.issues) issue.worklogs = [];
    const [a, b] = project.issues;
    const today = new Date(NOW).toISOString();
    addWorklog(ws, project.id, a.id, { minutes: 90, comment: 'one', started: today }, 'u2');
    addWorklog(ws, project.id, b.id, { minutes: 30, comment: 'two', started: today }, 'u2');
    addWorklog(ws, project.id, a.id, { minutes: 60, comment: 'three', started: new Date(NOW - 2 * DAY).toISOString() }, 'u3');
    addWorklog(ws, project.id, a.id, { minutes: 600, comment: 'old', started: new Date(NOW - 30 * DAY).toISOString() }, 'u3');
    const data = timesheet(project.issues, NOW, 14);
    assert.equal(data.days.length, 14);
    const day = data.days.at(-1);
    const u2 = data.rows.find((row) => row.userId === 'u2');
    const u3 = data.rows.find((row) => row.userId === 'u3');
    assert.equal(u2.days[day], 120);
    assert.equal(u2.total, 120);
    assert.deepEqual(u2.issues.map((item) => item.issueId), [a.id, b.id]);
    assert.equal(u3.total, 60, 'the 30-day-old log is outside the two weeks');
    assert.equal(data.totals[day], 120);
    assert.equal(data.total, 180);
    assert.equal(data.rows[0].userId, 'u2', 'most hours first');
  });

  test('the report tab shows one row per person and a total row', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    addWorklog(ws, project.id, project.issues[0].id, { minutes: 120, comment: 'x', started: new Date(NOW).toISOString() }, 'u2');
    const html = renderView({ ws, project, user: user('u1'), ui: { view: 'reports', report: 'timesheet', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(html, /data-id="timesheet"/);
    assert.match(html, /class="data timesheet"/);
    assert.match(html, /<tr class="timesheet-total"><td>Total<\/td>/);
  });
});

describe('Release notes', () => {
  test('finished issues are grouped by type in the project order; unfinished ones are apart; sub-tasks are left out', () => {
    const { project } = workspace();
    const version = project.versions[0];
    const { groups, open, total } = releaseGroups(project, version.id);
    assert.ok(total > 0);
    const order = project.issueTypes.map((type) => type.id);
    const seen = groups.map((group) => order.indexOf(group.typeId));
    assert.deepEqual(seen, [...seen].sort((x, y) => x - y));
    for (const group of groups) for (const issue of group.issues) assert.equal(issue.typeId, group.typeId);
    assert.ok([...groups.flatMap((group) => group.issues), ...open].every((issue) => issue.typeId !== 'subtask'));
    const text = releaseNotes(project, version.id, true);
    assert.match(text, new RegExp(`^# ${project.name} ${version.name} release notes`));
    for (const group of groups) for (const issue of group.issues) assert.ok(text.includes(`- **${issue.key}** ${issue.summary}`));
  });

  test('a version with unfinished issues lists them under their own heading', () => {
    const { project } = workspace();
    const version = project.versions.find((item) => releaseGroups(project, item.id).open.length);
    const text = releaseNotes(project, version.id, true);
    assert.match(text, /## Not finished yet \(\d+\)/);
    assert.match(releaseNotes(project, version.id, false), /## 아직 끝나지 않은 이슈/);
    assert.throws(() => releaseNotes(project, 'missing'), /not-found/);
  });

  test('the version card offers the notes, and the dialog shows them with a workspace to keep them in', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const html = renderView({ ws, project, user: user('u1'), ui: { view: 'releases', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(html, /data-action="release-notes" data-id="/);
    const modal = renderModal({ ws, project, user: user('u1'), ui: { modal: { kind: 'release-notes', id: project.versions[0].id } }, settings: { language: 'en' }, now: NOW });
    assert.match(modal, /<textarea name="notes"/);
    assert.match(modal, /<select name="spaceId">/);
    assert.match(modal, /data-action="copy-release-notes"/);
  });
});

describe('Copying a page with the pages under it', () => {
  test('the copy and its children keep their shape; trashed pages and table rows are handled', () => {
    const { ws } = workspace();
    const space = addSpace(ws, { name: 'Docs', key: 'DOCS' }, 'u1');
    const top = addPage(ws, { spaceId: space.id, title: 'Guide' }, 'u1');
    const part = addPage(ws, { spaceId: space.id, title: 'Part', parentId: top.id }, 'u1');
    addPage(ws, { spaceId: space.id, title: 'Detail', parentId: part.id }, 'u1');
    const gone = addPage(ws, { spaceId: space.id, title: 'Gone', parentId: top.id }, 'u1');
    deletePage(ws, gone.id, 'u1');
    const table = addPage(ws, { spaceId: space.id, title: 'Numbers', parentId: top.id, kind: 'table' }, 'u1');
    addColumn(ws, table.id, 'A', 'u1');
    addRow(ws, table.id, {}, 'u1');
    const before = ws.articles.length;
    const copy = copyPage(ws, top.id, 'u1', { children: true, title: 'Guide 2' });
    assert.equal(copy.title, 'Guide 2');
    assert.equal(copy.status, 'draft');
    assert.equal(ws.articles.length, before + 4, 'Guide, Part, Detail and Numbers; not the trashed page');
    const kids = ws.articles.filter((page) => page.parentId === copy.id);
    assert.deepEqual(kids.map((page) => page.title).sort(), ['Numbers', 'Part']);
    const partCopy = kids.find((page) => page.title === 'Part');
    assert.deepEqual(ws.articles.filter((page) => page.parentId === partCopy.id).map((page) => page.title), ['Detail']);
    const tableCopy = kids.find((page) => page.title === 'Numbers');
    assert.equal(tableCopy.db.records.length, table.db.records.length);
    assert.notEqual(tableCopy.db.records, table.db.records, 'records are copied, not shared');
    const plain = copyPage(ws, top.id, 'u1');
    assert.equal(plain.title, 'Guide copy');
    assert.equal(ws.articles.filter((page) => page.parentId === plain.id).length, 0);
  });

  test('the copy dialog counts the pages under it', () => {
    setLanguage('en');
    const { ws, user, project } = workspace();
    const space = addSpace(ws, { name: 'Docs', key: 'DOCS' }, 'u1');
    const top = addPage(ws, { spaceId: space.id, title: 'Guide' }, 'u1');
    addPage(ws, { spaceId: space.id, title: 'Part', parentId: top.id }, 'u1');
    const modal = renderModal({ ws, project, user: user('u1'), ui: { modal: { kind: 'copy-page', id: top.id } }, settings: { language: 'en' }, now: NOW });
    assert.match(modal, /name="children" checked/);
    assert.match(modal, /Copy the pages under it too \(1\)/);
  });
});
