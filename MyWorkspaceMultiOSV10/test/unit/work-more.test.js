import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { addGadget, bulkChange, cardColorOf, setBoardCardColor, setWatching, upgradeWorkspace } from '../../src/domain/store.js';
import { renderView } from '../../src/ui/pages.js';
import { SPACE_TEMPLATES, addSpace, pagesIn } from '../../src/domain/wiki.js';

const NOW = Date.parse('2026-12-08T09:00:00Z');

// The shop example: u1 runs the project, u2 and u3 develop, u4 tests, u5 only views.
function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const project = ws.projects[0];
  return { ws, project, user: (id) => ws.users.find((item) => item.id === id) };
}

describe('Board card colours', () => {
  test('a project administrator colours the cards; the colour follows priority, type, assignee or epic', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const board = project.boards[0];
    assert.throws(() => setBoardCardColor(ws, project.id, board.id, 'priority', 'u2'), /permission/);
    setBoardCardColor(ws, project.id, board.id, 'priority', 'u1');
    assert.equal(board.cardColor, 'priority');
    const issue = project.issues.find((item) => item.priorityId);
    assert.equal(cardColorOf(ws, project, issue, 'priority'), project.priorities.find((item) => item.id === issue.priorityId).color);
    assert.equal(cardColorOf(ws, project, issue, 'type'), project.issueTypes.find((item) => item.id === issue.typeId).color);
    const assigned = project.issues.filter((item) => item.assigneeId);
    const same = assigned.filter((item) => item.assigneeId === assigned[0].assigneeId);
    assert.ok(same.every((item) => cardColorOf(ws, project, item, 'assignee') === cardColorOf(ws, project, assigned[0], 'assignee')));
    assert.equal(cardColorOf(ws, project, { ...issue, assigneeId: '' }, 'assignee'), '');
    assert.equal(cardColorOf(ws, project, issue, 'none'), '');
    setBoardCardColor(ws, project.id, board.id, 'nonsense', 'u1');
    assert.equal(board.cardColor, 'none');

    setBoardCardColor(ws, project.id, board.id, 'type', 'u1');
    const html = renderView({ ws, project, user: user('u1'), ui: { view: 'board', boardId: board.id, screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(html, /class="card[^"]* colored" style="--card-color:#/);
    assert.match(html, /data-choose="card-color"/);
    const viewer = renderView({ ws, project, user: user('u5'), ui: { view: 'board', boardId: board.id, screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.doesNotMatch(viewer, /data-choose="card-color"/, 'only an administrator picks the colours');
    assert.match(viewer, / colored"/, 'everyone sees them');
  });
});

describe('Bulk change of more fields', () => {
  test('type, resolution and due date change on every chosen issue; sub-tasks keep their type', () => {
    const { ws, project } = workspace();
    const plain = project.issues.filter((item) => !['subtask', 'epic'].includes(item.typeId)).slice(0, 3);
    const sub = project.issues.find((item) => item.typeId === 'subtask');
    const ids = [...plain.map((item) => item.id), ...(sub ? [sub.id] : [])];
    const changed = bulkChange(ws, project.id, ids, 'type', 'task', 'u2');
    assert.ok(plain.every((item) => item.typeId === 'task'));
    if (sub) assert.equal(sub.typeId, 'subtask');
    assert.ok(changed <= plain.length);
    assert.throws(() => bulkChange(ws, project.id, ids, 'type', 'subtask', 'u2'), /field/);
    assert.throws(() => bulkChange(ws, project.id, ids, 'summary', 'x', 'u2'), /field/);

    const resolution = project.resolutions[0].id;
    bulkChange(ws, project.id, ids, 'resolution', resolution, 'u2');
    assert.ok(plain.every((item) => item.resolutionId === resolution));
    bulkChange(ws, project.id, ids, 'resolution', '', 'u2');
    assert.ok(plain.every((item) => !item.resolutionId));

    const due = new Date(NOW + 7 * 86400000).toISOString();
    assert.equal(bulkChange(ws, project.id, ids, 'due', due, 'u2'), ids.length);
    assert.ok(project.issues.filter((item) => ids.includes(item.id)).every((item) => item.due === due));
    assert.equal(bulkChange(ws, project.id, ids, 'due', due, 'u2'), 0, 'nothing to change twice');
    bulkChange(ws, project.id, ids, 'due', '', 'u2');
    assert.ok(project.issues.filter((item) => ids.includes(item.id)).every((item) => !item.due));
    assert.throws(() => bulkChange(ws, project.id, ids, 'due', due, 'u5'), /permission/);
  });

  test('watch all and stop watching set the state, whatever it was', () => {
    const { ws, project } = workspace();
    const [a, b] = project.issues;
    a.watchers = a.watchers.filter((id) => id !== 'u3');
    b.watchers = [...new Set([...b.watchers, 'u3'])];
    for (const issue of [a, b]) setWatching(ws, project.id, issue.id, 'u3', true);
    assert.ok(a.watchers.includes('u3') && b.watchers.includes('u3'));
    for (const issue of [a, b]) setWatching(ws, project.id, issue.id, 'u3', false);
    assert.ok(!a.watchers.includes('u3') && !b.watchers.includes('u3'));
  });
});

describe('Page archive', () => {
  test('an archived page and its children leave the tree and search, stay readable, and come back together', async () => {
    const { addPage, archivePage, archivedPages, canEditPage, canReadPage, searchPages } = await import('../../src/domain/wiki.js');
    const { searchAll } = await import('../../src/domain/search.js');
    const { ws } = workspace();
    const space = addSpace(ws, { name: 'Handbook', key: 'HBK' }, 'u1');
    const parent = addPage(ws, { spaceId: space.id, title: 'Old process', body: 'zebra steps' }, 'u1');
    const child = addPage(ws, { spaceId: space.id, parentId: parent.id, title: 'Old form', body: 'zebra form' }, 'u1');
    parent.editors = ['u1'];
    assert.throws(() => archivePage(ws, parent.id, true, 'u5'), /permission/, 'only its editors archive a page with editors');
    archivePage(ws, parent.id, true, 'u1');
    assert.ok(parent.archived && child.archived);
    assert.equal(child.archivedWith, parent.id);
    assert.ok(!pagesIn(ws, space.id, 'u1').some((page) => [parent.id, child.id].includes(page.id)), 'out of the tree');
    assert.deepEqual(pagesIn(ws, space.id, 'u1', { archived: true }).map((page) => page.id).sort(), [parent.id, child.id].sort());
    assert.deepEqual(archivedPages(ws, space.id, 'u1').map((page) => page.id), [parent.id], 'only the page archived itself is listed');
    assert.equal(searchPages(ws, 'zebra', 'u1').length, 0);
    assert.equal((searchAll(ws, 'zebra', 'u1').pages || []).length, 0);
    assert.ok(canReadPage(ws, parent, 'u1'), 'still readable');
    assert.equal(canEditPage(parent, 'u1'), false, 'read only');

    archivePage(ws, parent.id, false, 'u1');
    assert.ok(!parent.archived && !child.archived);
    assert.equal(child.parentId, parent.id);
    assert.equal(searchPages(ws, 'zebra', 'u1').length, 2);
  });
});

describe('Space templates', () => {
  test('a new workspace starts with a home page and the template pages under it, in the chosen language', () => {
    const { ws } = workspace();
    const blank = addSpace(ws, { name: 'Empty' }, 'u1');
    assert.equal(pagesIn(ws, blank.id, 'u1').length, 0);
    const space = addSpace(ws, { name: 'Testing', template: 'quality', language: 'en' }, 'u1');
    const pages = pagesIn(ws, space.id, 'u1');
    const template = SPACE_TEMPLATES.find((item) => item.id === 'quality');
    assert.equal(pages.length, template.pages.length + 1);
    const home = pages.find((page) => !page.parentId);
    assert.equal(home.title, 'Home');
    assert.match(home.body, /\[\[children\]\]/);
    const children = pages.filter((page) => page.parentId === home.id).map((page) => page.title);
    assert.deepEqual(children, ['Requirements specification (SRS)', 'Traceability matrix', 'Test plan', 'Test case specification', 'Test summary report'], 'pages read in the template order');
    const korean = addSpace(ws, { name: '팀', template: 'team', language: 'ko' }, 'u1');
    assert.ok(pagesIn(ws, korean.id, 'u1').some((page) => page.title === '홈'));
    assert.throws(() => addSpace(ws, { name: 'Bad', template: 'nope' }, 'u1'), /not-found/);
  });
});

describe('Filter-results gadget', () => {
  test('a dashboard gadget lists the issues of a saved filter and links to the whole list', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const filter = project.filters.find((item) => !item.ownerId) || project.filters[0];
    assert.throws(() => addGadget(project, 'filter', 'missing'), /not-found/);
    addGadget(project, 'filter', filter.id);
    const gadget = project.dashboard.at(-1);
    assert.equal(gadget.filterId, filter.id);
    const html = renderView({ ws, project, user: user('u1'), ui: { view: 'dashboard', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(html, new RegExp(`Filter results: ${filter.en || filter.ko}`));
    assert.match(html, new RegExp(`value="filter:${filter.id}"`), 'the add-gadget choice lists the saved filters');
    assert.match(html, new RegExp(`data-action="run-filter" data-id="${filter.id}"|No issues match`));
    project.filters = project.filters.filter((item) => item.id !== filter.id);
    const gone = renderView({ ws, project, user: user('u1'), ui: { view: 'dashboard', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(gone, /The filter is gone/);
  });
});
