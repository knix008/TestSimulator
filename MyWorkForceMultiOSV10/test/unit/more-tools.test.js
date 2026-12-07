import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import {
  addComment, addWebLink, addWorklog, projectLabels, reactToComment, removeWebLink, renameLabel, updateWorklog, upgradeWorkspace,
} from '../../src/domain/store.js';
import { REACTIONS, reactionsOf } from '../../src/domain/reactions.js';
import { addPage, addSpace, archiveSpace, commentPage, inArchivedSpace, reactToPageComment, updatePage } from '../../src/domain/wiki.js';
import { searchAll } from '../../src/domain/search.js';
import { renderView } from '../../src/ui/pages.js';
import { renderNav } from '../../src/ui/chrome.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');

// The shop example: u1 runs the project, u2 and u3 develop, u4 tests, u5 only views.
function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  return { ws, project: ws.projects[0], user: (id) => ws.users.find((item) => item.id === id) };
}
const view = (ws, project, user, ui, settings = {}) => renderView({ ws, project, user, ui: { screenFind: {}, ...ui }, settings: { language: 'en', ...settings }, now: NOW });

describe('Web links on an issue', () => {
  test('an http(s) address is added once, shown with its name, and removed', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const issue = project.issues[0];
    const link = addWebLink(ws, project.id, issue.id, { url: 'https://example.com/design', title: 'Design' }, 'u2');
    assert.equal(addWebLink(ws, project.id, issue.id, { url: 'https://example.com/design' }, 'u2').id, link.id, 'the same address twice is one link');
    assert.throws(() => addWebLink(ws, project.id, issue.id, { url: 'javascript:alert(1)' }, 'u2'), /url-invalid/);
    assert.throws(() => addWebLink(ws, project.id, issue.id, { url: 'https://example.com' }, 'u5'), /permission/);
    const html = view(ws, project, user('u2'), { view: 'issue', issueId: issue.id, issueTab: 'links' });
    assert.match(html, /data-external="https:\/\/example.com\/design"[^>]*>Design<\/a>/);
    assert.ok(issue.history.some((entry) => entry.field === 'webLink' && entry.to === 'https://example.com/design'));
    removeWebLink(ws, project.id, issue.id, link.id, 'u2');
    assert.equal(issue.webLinks.length, 0);
  });
});

describe('Changing a work log', () => {
  test('time, day and note change; time spent and the remaining estimate move by the difference', () => {
    const { ws, project } = workspace();
    const issue = project.issues.find((item) => item.typeId === 'task');
    issue.worklogs = [];
    issue.timeSpent = 0;
    issue.remainingEstimate = 300;
    addWorklog(ws, project.id, issue.id, { minutes: 60, comment: 'first' }, 'u2');
    const log = issue.worklogs[0];
    assert.equal(issue.remainingEstimate, 240);
    updateWorklog(ws, project.id, issue.id, log.id, { minutes: 90, comment: 'longer', started: '2026-12-01T09:00:00' }, 'u2');
    assert.equal(log.minutes, 90);
    assert.equal(log.comment, 'longer');
    assert.equal(new Date(log.started).getDate(), 1);
    assert.equal(issue.timeSpent, 90);
    assert.equal(issue.remainingEstimate, 210);
    assert.throws(() => updateWorklog(ws, project.id, issue.id, log.id, { minutes: 10 }, 'u3'), /permission/, "someone else's log needs the right to delete");
    assert.throws(() => updateWorklog(ws, project.id, issue.id, log.id, { minutes: 0 }, 'u2'), /summary-required/);
  });
});

describe('Reactions on comments', () => {
  test('a reaction turns on and off per person; viewers of an issue cannot react, readers of a page can', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const issue = project.issues[0];
    const comment = addComment(ws, project.id, issue.id, 'Looks good', 'u2');
    assert.equal(reactToComment(ws, project.id, issue.id, comment.id, '👍', 'u3'), true);
    assert.equal(reactToComment(ws, project.id, issue.id, comment.id, '👍', 'u4'), true);
    assert.deepEqual(reactionsOf(comment), [{ emoji: '👍', people: ['u3', 'u4'] }]);
    assert.equal(reactToComment(ws, project.id, issue.id, comment.id, '👍', 'u3'), false);
    assert.throws(() => reactToComment(ws, project.id, issue.id, comment.id, '💩', 'u3'), /not-found/);
    assert.throws(() => reactToComment(ws, project.id, issue.id, comment.id, '👍', 'u5'), /permission/);
    const html = view(ws, project, user('u4'), { view: 'issue', issueId: issue.id });
    assert.match(html, /class="reaction mine"[^>]*data-emoji="👍"/);
    assert.match(html, /class="reaction-pick"/);
    assert.equal(REACTIONS.length, 6);
    const space = ws.spaces.find((item) => item.scope === 'company');
    const page = addPage(ws, { spaceId: space.id, title: 'Notes' }, 'u1');
    const note = commentPage(ws, page.id, 'Hello', 'u1');
    assert.equal(reactToPageComment(ws, page.id, note.id, '🎉', 'u5'), true);
    assert.deepEqual(note.reactions, { '🎉': ['u5'] });
  });
});

describe('Project labels', () => {
  test('labels are counted, renamed, merged and removed on every issue', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const [a, b, c] = project.issues;
    a.labels = ['ui', 'web'];
    b.labels = ['web'];
    c.labels = ['frontend'];
    for (const issue of project.issues.slice(3)) issue.labels = [];
    assert.deepEqual(projectLabels(project), [{ name: 'web', count: 2 }, { name: 'frontend', count: 1 }, { name: 'ui', count: 1 }]);
    assert.equal(renameLabel(ws, project.id, 'web', 'frontend', 'u1'), 2);
    assert.deepEqual(a.labels, ['ui', 'frontend']);
    assert.deepEqual(projectLabels(project).find((item) => item.name === 'frontend').count, 3);
    assert.equal(renameLabel(ws, project.id, 'ui', '', 'u1'), 1);
    assert.deepEqual(a.labels, ['frontend']);
    assert.throws(() => renameLabel(ws, project.id, 'frontend', 'x', 'u2'), /permission/);
    const html = view(ws, project, user('u1'), { view: 'components' });
    assert.match(html, /data-label-rename="frontend"/);
    assert.match(html, /data-action="delete-label" data-id="frontend"/);
  });
});

describe('Archiving a workspace', () => {
  test('its pages stay readable but cannot change, it leaves search, and the navigation keeps it aside', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const space = addSpace(ws, { name: 'Old docs', key: 'OLD' }, 'u2');
    const page = addPage(ws, { spaceId: space.id, title: 'Retired plan', body: 'zebra' }, 'u2');
    assert.ok(searchAll(ws, 'zebra', 'u2').pages.length);
    assert.throws(() => archiveSpace(ws, space.id, true, 'u3'), /permission/);
    archiveSpace(ws, space.id, true, 'u2');
    assert.ok(inArchivedSpace(ws, page));
    assert.throws(() => updatePage(ws, page.id, { body: 'changed' }, 'u2'), /space-archived/);
    assert.throws(() => addPage(ws, { spaceId: space.id, title: 'More' }, 'u2'), /space-archived/);
    assert.equal(searchAll(ws, 'zebra', 'u2').pages.length, 0);
    const nav = renderNav({ ws, project, user: user('u2'), ui: { view: 'board' }, settings: { language: 'en' }, now: NOW });
    assert.match(nav, /data-action="toggle-archived-spaces"/);
    assert.ok(!nav.includes('Old docs'), 'folded away until asked for');
    const open = renderNav({ ws, project, user: user('u2'), ui: { view: 'board', showArchivedSpaces: true }, settings: { language: 'en' }, now: NOW });
    assert.match(open, /nav-sub[^"]*archived/);
    archiveSpace(ws, space.id, false, 'u2');
    assert.doesNotThrow(() => updatePage(ws, page.id, { body: 'changed' }, 'u2'));
  });
});

describe('Issue list columns', () => {
  test('the chosen columns show in the list order; key and summary always do', () => {
    setLanguage('en');
    const { ws, project, user } = workspace();
    const plain = view(ws, project, user('u1'), { view: 'issues' });
    assert.match(plain, /class="col-status"/);
    assert.ok(!plain.includes('class="col-labels"'));
    assert.match(plain, /class="column-pick"/);
    const chosen = view(ws, project, user('u1'), { view: 'issues' }, { issueColumns: ['labels', 'due', 'status'] });
    const head = chosen.slice(chosen.indexOf('<table class="data">'), chosen.indexOf('</tr>', chosen.indexOf('<table class="data">')));
    const order = [...head.matchAll(/class="col-([a-z]+)"/g)].map((match) => match[1]);
    assert.deepEqual(order, ['key', 'summary', 'status', 'labels', 'due']);
  });
});
