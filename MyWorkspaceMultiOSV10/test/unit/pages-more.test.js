import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { addVersion, upgradeWorkspace } from '../../src/domain/store.js';
import { runFilter } from '../../src/domain/issue-filter.js';
import { versionReport } from '../../src/domain/reports.js';
import { addRecent, RECENT_MAX, resolveItems, starredItems, toggleStar } from '../../src/domain/favorites.js';
import { addPage, addSpace, expandPage, findPageRef, pageExcerpt, pageProperties, propertiesReport, setPageStatus } from '../../src/domain/wiki.js';
import { issueMacrosToMarkdown } from '../../src/domain/issue-macros.js';
import { expandIssueMacros } from '../../src/ui/issue-macros.js';
import { renderView } from '../../src/ui/pages.js';
import { renderNav } from '../../src/ui/chrome.js';

const NOW = Date.parse('2026-12-07T09:00:00Z');
const DAY = 86400000;
const workspace = () => {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const admin = ws.users.find((user) => user.admin) || ws.users[0];
  const other = ws.users.find((user) => user.id !== admin.id && !user.admin);
  return { ws, admin, other };
};
const ids = (found) => (found.issues || found).map((issue) => issue.id);

describe('Votes in the issue filter', () => {
  test('"has votes" and "I voted" pick issues, and sorting by votes puts the most voted first', () => {
    const { ws, admin, other } = workspace();
    const project = ws.projects[0];
    const [a, b] = project.issues.filter((issue) => issue.typeId !== 'subtask');
    a.votes = [admin.id, other.id];
    b.votes = [other.id];
    const ctx = { now: NOW, user: admin };
    assert.deepEqual(ids(runFilter(ws, project, { votes: ['me'] }, ctx)), [a.id]);
    assert.deepEqual(new Set(ids(runFilter(ws, project, { votes: ['me'] }, { ...ctx, user: other }))), new Set([a.id, b.id]));
    const ordered = runFilter(ws, project, { votes: ['any'], sort: { field: 'votes', dir: 'desc' } }, ctx);
    assert.deepEqual(ids(ordered), [a.id, b.id]);
  });
});

describe('Version report', () => {
  test('progress, the scope and done lines, a predicted date from the recent pace, and the open issues', () => {
    const { ws, admin } = workspace();
    const project = ws.projects[0];
    const version = addVersion(ws, project.id, { name: '2.0', startDate: new Date(NOW - 20 * DAY).toISOString() }, admin.id);
    const done = project.statuses.find((status) => status.category === 'done');
    const open = project.statuses.find((status) => status.category !== 'done');
    const issues = project.issues.filter((issue) => issue.typeId !== 'subtask' && issue.typeId !== 'epic').slice(0, 4);
    issues.forEach((issue, at) => {
      issue.fixVersionIds = [version.id];
      issue.storyPoints = 2;
      issue.created = new Date(NOW - 20 * DAY).toISOString();
      // Two finished five days ago, two still open.
      issue.statusId = at < 2 ? done.id : open.id;
      issue.history = at < 2 ? [{ field: 'status', from: open.id, to: done.id, at: new Date(NOW - 5 * DAY).toISOString() }] : [];
    });
    const report = versionReport(project, version, NOW);
    assert.equal(report.total, 8);
    assert.equal(report.done, 4);
    assert.equal(report.remaining, 4);
    assert.deepEqual(new Set(report.open), new Set(issues.slice(2).map((issue) => issue.id)));
    assert.ok(report.pace > 0);
    // 4 points left at 4 points per 14 days: about 14 days from now.
    assert.ok(Math.abs(report.predicted - (NOW + 14 * DAY)) <= DAY, `predicted ${new Date(report.predicted).toISOString()}`);
    assert.equal(report.days.at(-1).done, 4);
    assert.equal(report.days[0].done, 0);
  });

  test('the Reports screen offers it with a version choice', () => {
    setLanguage('en');
    const { ws, admin } = workspace();
    const project = ws.projects[0];
    addVersion(ws, project.id, { name: '9.9' }, admin.id);
    const html = renderView({ ws, project, user: admin, ui: { view: 'reports', report: 'version', screenFind: {} }, settings: { language: 'en' }, now: NOW });
    assert.match(html, /data-id="version"/);
    assert.match(html, /data-report-version/);
    assert.match(html, /9\.9/);
  });
});

describe('Starred and recently viewed', () => {
  test('a star is the person\'s own, toggles, and lists only what still exists and may be seen', () => {
    const { ws, admin, other } = workspace();
    const project = ws.projects[0];
    const issue = project.issues[0];
    assert.equal(toggleStar(ws, admin.id, 'issue', issue.id), true);
    assert.equal(toggleStar(ws, admin.id, 'project', project.id), true);
    assert.deepEqual(starredItems(ws, admin.id).map((item) => item.kind), ['project', 'issue']);
    assert.equal(starredItems(ws, other.id).length, 0);
    assert.equal(toggleStar(ws, admin.id, 'issue', issue.id), false);
    assert.deepEqual(starredItems(ws, admin.id).map((item) => item.kind), ['project']);
    assert.throws(() => toggleStar(ws, admin.id, 'nonsense', 'x'), /not-found/);
    // Gone items drop out of the list.
    toggleStar(ws, admin.id, 'issue', 'gone');
    assert.equal(starredItems(ws, admin.id).some((item) => item.id === 'gone'), false);
  });

  test('the recent list puts the newest first, keeps each item once, and stops at its size', () => {
    let list = [];
    for (let at = 0; at < RECENT_MAX + 5; at += 1) list = addRecent(list, 'page', `p${at}`);
    assert.equal(list.length, RECENT_MAX);
    list = addRecent(list, 'page', 'p10');
    assert.equal(list[0].id, 'p10');
    assert.equal(list.filter((item) => item.id === 'p10').length, 1);
  });

  test('the navigation shows the starred and the recent items, and a page that cannot be read is left out', () => {
    setLanguage('en');
    const { ws, admin, other } = workspace();
    const space = ws.spaces[0];
    const secret = addPage(ws, { spaceId: space.id, title: 'Secret draft' }, admin.id);
    setPageStatus(ws, secret.id, 'draft', admin.id);
    const project = ws.projects[0];
    toggleStar(ws, admin.id, 'project', project.id);
    assert.equal(resolveItems(ws, other.id, [{ kind: 'page', id: secret.id }]).length, 0);
    assert.equal(resolveItems(ws, admin.id, [{ kind: 'page', id: secret.id }]).length, 1);
    const nav = renderNav({ ws, ui: { view: 'board' }, settings: {}, project, user: admin, recent: [{ kind: 'page', id: secret.id }] });
    assert.match(nav, /Starred/);
    assert.match(nav, /Recently viewed/);
    assert.match(nav, /Secret draft/);
    assert.match(nav, /class="star-button on"[^>]*data-kind="project"/);
  });
});

describe('Page macros: excerpt, include, page properties and their report', () => {
  const pages = () => {
    const { ws, admin, other } = workspace();
    const home = addSpace(ws, { name: 'Handbook', key: 'BOOK' }, admin.id);
    const away = addSpace(ws, { name: 'Projects', key: 'PRJ' }, admin.id);
    const intro = addPage(ws, { spaceId: home.id, title: 'Intro', body: '# Intro\n\nFirst words.\n\n[[excerpt]]\nThe short story.\n[[/excerpt]]\n\nMore.' }, admin.id);
    const plain = addPage(ws, { spaceId: away.id, title: 'Plain', body: '# Plain\n\nOnly a paragraph.\n\nAnd another.' }, admin.id);
    const alpha = addPage(ws, { spaceId: away.id, title: 'Alpha', labels: ['status-page'], body: '[[properties]]\n| Property | Value |\n| --- | --- |\n| Owner | Kim |\n| Due | 2026-12-31 |\n[[/properties]]\n\nText.' }, admin.id);
    const beta = addPage(ws, { spaceId: away.id, title: 'Beta', labels: ['status-page'], body: '[[properties]]\n| Property | Value |\n| --- | --- |\n| Owner | Lee |\n| Risk | High |\n[[/properties]]' }, admin.id);
    return { ws, admin, other, home, away, intro, plain, alpha, beta };
  };

  test('an excerpt is the marked part, else the first paragraph; properties come from the marked table', () => {
    const { intro, plain, alpha } = pages();
    assert.equal(pageExcerpt(intro), 'The short story.');
    assert.equal(pageExcerpt(plain), 'Only a paragraph.');
    assert.deepEqual(pageProperties(alpha), [['Owner', 'Kim'], ['Due', '2026-12-31']]);
  });

  test('include and excerpt-include find a page by title or KEY/Title, and never show a page the reader cannot read', () => {
    const { ws, admin, other, home, intro, plain } = pages();
    const host = addPage(ws, { spaceId: home.id, title: 'Host', body: '[[include:PRJ/Plain]]\n\n[[excerpt-include:Intro]]\n\n[[include:Nowhere]]' }, admin.id);
    assert.equal(findPageRef(ws, 'Intro', host, admin.id)?.id, intro.id);
    assert.equal(findPageRef(ws, 'PRJ/Plain', host, admin.id)?.id, plain.id);
    const body = expandPage(ws, host, admin.id);
    assert.match(body, /Only a paragraph\.\n\nAnd another\./);
    assert.match(body, /The short story\./);
    assert.doesNotMatch(body, /First words/);
    assert.match(body, /\[\[missing-page:Nowhere\]\]/);
    // A draft is the writer's own: someone else gets the "not found" note, not its text.
    setPageStatus(ws, plain.id, 'draft', admin.id);
    const seen = expandPage(ws, host, other.id);
    assert.doesNotMatch(seen, /Only a paragraph/);
    assert.match(seen, /\[\[missing-page:PRJ\/Plain\]\]/);
  });

  test('the properties report lists the labelled pages with a column per property, linked', () => {
    const { ws, admin, home, alpha, beta } = pages();
    const report = propertiesReport(ws, 'status-page', admin.id);
    assert.deepEqual(report.columns, ['Owner', 'Due', 'Risk']);
    assert.deepEqual(new Set(report.rows.map((row) => row.page.id)), new Set([alpha.id, beta.id]));
    const host = addPage(ws, { spaceId: home.id, title: 'Status', body: '[[properties-report:status-page]]\n\n[[properties-report:none-here]]' }, admin.id);
    const body = expandPage(ws, host, admin.id);
    assert.match(body, /\| \[\[page-column\]\] \| Owner \| Due \| Risk \|/);
    assert.match(body, new RegExp(`\\| \\[\\[page:${alpha.id}\\]\\] \\| Kim \\| 2026-12-31 \\|  \\|`));
    assert.match(body, /\[\[empty-report:none-here\]\]/);
  });

  test('the screen turns page links into links and the notes into words; export writes titles', () => {
    setLanguage('en');
    const { ws, admin, alpha } = pages();
    const ctx = { ws, user: admin, now: NOW, project: ws.projects[0] };
    const html = expandIssueMacros(`<p>[[page:${alpha.id}]] [[missing-page:Gone]] [[empty-report:x]]</p>`, ctx, null);
    assert.match(html, new RegExp(`data-action="open-article" data-id="${alpha.id}"`));
    assert.match(html, /The page &quot;Gone&quot; is not there, or you cannot see it\./);
    assert.match(html, /No page has the label &quot;x&quot;\./);
    const text = issueMacrosToMarkdown(ws, `[[page:${alpha.id}]] [[missing-page:Gone]]`, admin, '', true);
    assert.match(text, /\*\*Alpha\*\*/);
    assert.match(text, /Gone \(page not found or not visible\)/);
  });
});

describe('Personal spaces', () => {
  test('one per person, the owner\'s alone until opened to everyone; the scope survives an upgrade', async () => {
    const { addPersonalSpace, personalSpaceOf, updateSpace, canReadPage: readable } = await import('../../src/domain/wiki.js');
    const { canSeeSpace, ensureSpaceScopes } = await import('../../src/domain/teams.js');
    const { ws, admin, other } = workspace();
    const mine = addPersonalSpace(ws, other.id, 'My notes');
    assert.equal(addPersonalSpace(ws, other.id, 'Again').id, mine.id);
    assert.equal(personalSpaceOf(ws, other.id).id, mine.id);
    assert.equal(mine.scope, 'personal');
    const third = ws.users.find((user) => user.id !== admin.id && user.id !== other.id && !user.admin);
    const page = addPage(ws, { spaceId: mine.id, title: 'Diary' }, other.id);
    assert.equal(canSeeSpace(ws, mine, other.id), true);
    assert.equal(canSeeSpace(ws, mine, third.id), false);
    assert.equal(readable(ws, page, third.id), false);
    assert.throws(() => updateSpace(ws, mine.id, { where: 'personal:shared' }, third.id), /permission/);
    updateSpace(ws, mine.id, { where: 'personal:shared' }, other.id);
    assert.equal(canSeeSpace(ws, mine, third.id), true);
    assert.throws(() => updateSpace(ws, mine.id, { where: 'company' }, other.id), /not-found/);
    ensureSpaceScopes(ws);
    assert.equal(mine.scope, 'personal');
  });

  test('the navigation offers to make one, and shows it first once made', async () => {
    setLanguage('en');
    const { addPersonalSpace } = await import('../../src/domain/wiki.js');
    const { ws, admin } = workspace();
    const ctx = () => ({ ws, ui: { view: 'board' }, settings: {}, project: ws.projects[0], user: admin, recent: [] });
    assert.match(renderNav(ctx()), /data-action="create-personal-space"/);
    addPersonalSpace(ws, admin.id, 'Admin space');
    const nav = renderNav(ctx());
    assert.doesNotMatch(nav, /data-action="create-personal-space"/);
    const first = nav.match(/class="nav-sub-open"[^>]*title="([^"]*)"/);
    assert.equal(first?.[1], 'Admin space');
  });
});
