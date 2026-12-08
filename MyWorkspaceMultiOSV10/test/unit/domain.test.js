import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, toMarkdown } from '../../src/domain/export.js';
import { escapeHtml, renderMarkdown } from '../../src/domain/markdown.js';
import { allowed } from '../../src/domain/permissions.js';
import { filterFromText, filterOptions, filterToText, runFilter, upgradeConditions } from '../../src/domain/issue-filter.js';
import { burndown, slaState, statusAt, velocity } from '../../src/domain/reports.js';
import { sampleWorkspace } from '../../src/domain/sample.js';
import { addComment, addLink, completeSprint, createIssue, readDocument, updateIssue } from '../../src/domain/store.js';

describe('Sample workspace', () => {
const now = Date.parse('2026-11-15T12:00:00');
const ws = sampleWorkspace(now);
const shop = ws.projects.find((project) => project.key === 'SHOP');
const support = ws.projects.find((project) => project.key === 'SUP');
const keys = (result) => result.issues.map((issue) => issue.key);

test('an empty filter returns every issue ordered by rank', () => {
  const result = runFilter(ws, shop, {});
  assert.equal(result.issues.length, shop.issues.length);
  const ranks = result.issues.map((issue) => issue.rank);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
});

test('types, progress, labels and words match, by id or by name in either language', () => {
  assert.deepEqual(keys(runFilter(ws, shop, { type: ['bug'] })).sort(), keys(runFilter(ws, shop, { type: ['결함'] })).sort());
  assert.ok(keys(runFilter(ws, shop, { type: ['bug'] })).includes('SHOP-11'));
  assert.ok(keys(runFilter(ws, shop, { state: ['open'] })).every((key) => shop.issues.find((issue) => issue.key === key).statusId !== 'done'));
  assert.ok(keys(runFilter(ws, shop, { label: ['frontend'] })).includes('SHOP-9'));
  assert.ok(keys(runFilter(ws, shop, { text: '결제' })).includes('SHOP-9'));
});

test('conditions all hold; the values of one condition are alternatives', () => {
  const both = keys(runFilter(ws, shop, { type: ['bug'], state: ['done'] }));
  assert.ok(both.includes('SHOP-5'));
  assert.ok(!both.includes('SHOP-11'));
  const types = keys(runFilter(ws, shop, { type: ['bug', 'story'] }));
  assert.ok(types.includes('SHOP-11') && types.length > keys(runFilter(ws, shop, { type: ['bug'] })).length);
});

test('me, nobody, the active sprint and priority order', () => {
  assert.ok(keys(runFilter(ws, shop, { assignee: ['me'] })).includes('SHOP-1'));
  assert.ok(keys(runFilter(ws, shop, { assignee: ['none'] })).includes('SHOP-12'));
  const sprint = keys(runFilter(ws, shop, { sprint: ['open'] }));
  assert.ok(sprint.includes('SHOP-9'));
  assert.ok(!sprint.includes('SHOP-3'));
  const high = keys(runFilter(ws, shop, { priority: ['highest', 'high'] }));
  assert.ok(high.includes('SHOP-11'));
  const ranked = runFilter(ws, shop, { priority: ['highest', 'high'], sort: { field: 'priority', dir: 'desc' } }).issues;
  assert.equal(ranked[0].priorityId, 'highest');
});

test('dates and the service time limit', () => {
  assert.ok(keys(runFilter(ws, shop, { created: ['30d'] }, { now })).includes('SHOP-18'));
  const late = runFilter(ws, support, { sla: ['breached'] }, { now });
  assert.deepEqual(keys(late), ['SUP-1']);
  const met = slaState(support, support.issues.find((issue) => issue.key === 'SUP-3'), now);
  assert.equal(met.met, true);
  assert.equal(met.breached, false);
});

test('the choices come from what the issues hold', () => {
  const options = filterOptions(ws, shop, { now });
  const label = options.find((field) => field.id === 'label');
  assert.ok(label.options.some((option) => option.id === 'frontend' && option.count > 0));
  const used = new Set(shop.issues.flatMap((issue) => issue.labels || []));
  assert.deepEqual(new Set(label.options.map((option) => option.id).filter((id) => id !== 'none')), used);
  const status = options.find((field) => field.id === 'status');
  assert.ok(status.options.every((option) => shop.issues.some((issue) => issue.statusId === option.id)));
  assert.ok(options.find((field) => field.id === 'assignee').options.some((option) => option.id === 'me'));
  assert.ok(!filterOptions(ws, shop, { now }).some((field) => field.id === 'sla'));
  assert.ok(filterOptions(ws, support, { now }).some((field) => field.id === 'sla'));
});

test('a filter goes to one line of text and back', () => {
  const filter = { text: 'pay now', type: ['bug', 'story'], state: ['open'], sort: { field: 'updated', dir: 'desc' } };
  assert.deepEqual(filterFromText(filterToText(filter)), filter);
  assert.deepEqual(filterFromText('nonsense=1; type=bug'), { type: ['bug'] });
});

test('a built-in filter kept without conditions gets them by id; others get none', () => {
  const builtIn = { 'q-free': { assignee: ['none'], state: ['open'] } };
  const queue = upgradeConditions({ id: 'q-free', query: 'anything' }, builtIn);
  assert.deepEqual(queue, { id: 'q-free', conditions: { assignee: ['none'], state: ['open'] } });
  assert.deepEqual(upgradeConditions({ id: 'f-own', query: 'anything' }, builtIn), { id: 'f-own', conditions: {} });
});

test('a viewer cannot create, and comments reach watchers', () => {
  assert.equal(allowed(ws, shop, 'u5', 'create'), false);
  assert.throws(() => createIssue(ws, shop.id, { summary: '보면 안 됨' }, 'u5'), /permission/);
  const before = shop.notifications.length;
  const issue = createIssue(ws, shop.id, { typeId: 'task', summary: '알림 확인', assigneeId: 'u3' }, 'u2');
  assert.ok(shop.notifications.some((item) => item.issueId === issue.id && item.userId === 'u3' && item.kind === 'created'));
  addComment(ws, shop.id, issue.id, '@김서연 확인', 'u2');
  assert.ok(shop.notifications.length > before);
  assert.throws(() => addLink(ws, shop.id, issue.id, 'relates', issue.key, 'u2'), /self-link/);
});

test('completing a sprint returns unfinished work to the backlog', () => {
  const copy = sampleWorkspace(now);
  const project = copy.projects.find((item) => item.key === 'SHOP');
  completeSprint(copy, project.id, 's3', 'backlog', 'u1');
  const todo = project.issues.find((issue) => issue.key === 'SHOP-10');
  const done = project.issues.find((issue) => issue.key === 'SHOP-21');
  assert.equal(todo.sprintId, '');
  assert.equal(todo.statusId, 'backlog');
  assert.equal(done.sprintId, 's3');
  assert.equal(project.sprints.find((sprint) => sprint.id === 's3').state, 'closed');
});

test('burndown, velocity and status history', () => {
  const sprint = shop.sprints.find((item) => item.id === 's3');
  const chart = burndown(shop, sprint, now);
  assert.equal(chart.total, 28);
  const latest = [...chart.days].reverse().find((day) => day.remaining != null);
  assert.equal(latest.remaining, 23);
  const speeds = velocity(shop);
  assert.deepEqual(speeds.map((item) => item.completed), [10, 13]);
  const issue = shop.issues.find((item) => item.key === 'SHOP-21');
  const before = Date.parse(issue.history[0].at) - 1000;
  assert.equal(statusAt(issue, before), 'progress');
  assert.equal(statusAt(issue, now), 'done');
});

test('markdown escapes markup and csv carries a header', () => {
  assert.equal(escapeHtml('<script>'), '&lt;script&gt;');
  assert.ok(!renderMarkdown('<script>alert(1)</script>').includes('<script'));
  const csv = toCsv(ws, shop, shop.issues.slice(0, 1), 'ko');
  assert.ok(csv.startsWith('\uFEFF키,'));
  assert.ok(toMarkdown(ws, shop, shop.issues.slice(0, 1), 'ko').includes(shop.issues[0].key));
});

test('a document without the workspace mark is rejected', () => {
  assert.throws(() => readDocument({}), /file-invalid/);
});

test('a transition records history', () => {
  const copy = sampleWorkspace(now);
  const project = copy.projects.find((item) => item.key === 'SHOP');
  updateIssue(copy, project.id, 'i10', { statusId: 'progress' }, 'u2');
  const issue = project.issues.find((item) => item.id === 'i10');
  assert.equal(issue.statusId, 'progress');
  assert.equal(issue.history.at(-1).to, 'progress');
});
});
