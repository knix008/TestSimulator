import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { saveFilter, upgradeWorkspace } from '../../src/domain/store.js';
import { addSecurityLevel, setIssueSecurity } from '../../src/domain/security.js';
import {
  addSubscription, nextRun, recipientsOf, removeSubscription, runDueSubscriptions, SUB_LIST,
} from '../../src/domain/subscriptions.js';
import { activityText, renderView } from '../../src/ui/pages.js';

// Local times, so the schedule reads as the person sees it.
const local = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

function workspace() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', local(2026, 12, 7, 8), 'en'));
  const project = ws.projects[0];
  const filter = saveFilter(ws, project.id, { name: 'Open stories', conditions: { type: ['story'] }, shared: true }, 'u2');
  return { ws, project, filter };
}

describe('Filter subscription schedule', () => {
  test('hourly, daily, weekly and monthly times come strictly after the given time', () => {
    const at = local(2026, 12, 7, 9, 30); // a Monday
    assert.equal(nextRun({ every: 'hourly' }, at), local(2026, 12, 7, 10));
    assert.equal(nextRun({ every: 'daily', hour: 9 }, at), local(2026, 12, 8, 9));
    assert.equal(nextRun({ every: 'daily', hour: 18 }, at), local(2026, 12, 7, 18));
    assert.equal(nextRun({ every: 'weekly', hour: 9, weekday: 1 }, at), local(2026, 12, 14, 9));
    assert.equal(nextRun({ every: 'weekly', hour: 9, weekday: 3 }, at), local(2026, 12, 9, 9));
    assert.equal(nextRun({ every: 'monthly', hour: 9, day: 7 }, at), local(2027, 1, 7, 9));
    assert.equal(nextRun({ every: 'monthly', hour: 9, day: 20 }, at), local(2026, 12, 20, 9));
  });

  test('the input is kept to known values; only the subscriber or an administrator removes it', () => {
    const { ws, project, filter } = workspace();
    const sub = addSubscription(ws, project.id, filter.id, { every: 'yearly', hour: 40, day: 31 }, 'u2');
    assert.equal(sub.every, 'daily');
    assert.equal(sub.hour, 23);
    assert.equal(sub.day, 28);
    assert.throws(() => addSubscription(ws, project.id, filter.id, { teamId: 'no-team' }, 'u2'), /permission/);
    assert.throws(() => removeSubscription(ws, project.id, filter.id, sub.id, 'u3'), /permission/);
    removeSubscription(ws, project.id, filter.id, sub.id, 'u1', true);
    assert.equal(filter.subscriptions.length, 0);
  });
});

describe('Running subscriptions', () => {
  test('a due subscription sends its issues to the inbox once, and catches up a missed time only once', () => {
    setLanguage('en');
    const { ws, project, filter } = workspace();
    const sub = addSubscription(ws, project.id, filter.id, { every: 'daily', hour: 9 }, 'u2');
    sub.created = new Date(local(2026, 12, 1, 8)).toISOString();
    const stories = project.issues.filter((issue) => issue.typeId === 'story');
    assert.deepEqual(runDueSubscriptions(ws, 'u1', local(2026, 12, 7, 10)), { ran: 0, delivered: 0 }, 'someone else\'s subscription');
    assert.deepEqual(runDueSubscriptions(ws, 'u2', local(2026, 12, 7, 10)), { ran: 1, delivered: 1 });
    const notice = ws.inbox.find((item) => item.userId === 'u2' && item.kind === 'filter');
    assert.equal(notice.count, stories.length);
    assert.equal(notice.filterId, filter.id);
    assert.deepEqual(notice.keys, stories.slice(0, SUB_LIST).map((issue) => issue.key));
    assert.match(activityText({ ws, project }, notice), new RegExp(`^Filter Open stories: ${stories.length} issues — `));
    // Again the same hour: not due. The next morning: due again.
    assert.equal(runDueSubscriptions(ws, 'u2', local(2026, 12, 7, 11)).ran, 0);
    assert.equal(runDueSubscriptions(ws, 'u2', local(2026, 12, 8, 9, 1)).ran, 1);
  });

  test('nothing matching sends nothing unless asked; a mail goes out when asked and the person has an address', () => {
    const { ws, project, filter } = workspace();
    filter.conditions = { text: 'no such thing anywhere' };
    const quiet = addSubscription(ws, project.id, filter.id, { every: 'hourly' }, 'u2');
    quiet.created = new Date(local(2026, 12, 7, 8)).toISOString();
    assert.deepEqual(runDueSubscriptions(ws, 'u2', local(2026, 12, 7, 9, 5)), { ran: 1, delivered: 0 });
    quiet.emptyToo = true;
    quiet.mail = true;
    ws.users.find((user) => user.id === 'u2').email = 'u2@example.com';
    assert.deepEqual(runDueSubscriptions(ws, 'u2', local(2026, 12, 7, 10, 5)), { ran: 1, delivered: 1 });
    const mail = ws.mailOutbox.find((item) => item.to === 'u2@example.com');
    assert.match(mail.subject, /Open stories/);
  });

  test('a team subscription reaches each member, each seeing only the issues they may see', () => {
    const { ws, project, filter } = workspace();
    const team = ws.teams.find((item) => item.members?.some?.((member) => (member.userId || member) === 'u2')) || ws.teams[0];
    const members = recipientsOf(ws, project, { teamId: team.id });
    assert.ok(members.length >= 2, 'the team has members who take part');
    const sub = addSubscription(ws, project.id, filter.id, { every: 'hourly', teamId: team.id }, members.includes('u2') ? 'u2' : members[0]);
    sub.created = new Date(local(2026, 12, 7, 8)).toISOString();
    const story = project.issues.find((issue) => issue.typeId === 'story');
    const level = addSecurityLevel(ws, project, { name: 'Only one', users: [sub.ownerId] }, 'u-admin');
    setIssueSecurity(ws, project, story.id, level.id, 'u-admin');
    runDueSubscriptions(ws, sub.ownerId, local(2026, 12, 7, 9, 5));
    const got = (userId) => ws.inbox.find((item) => item.userId === userId && item.kind === 'filter');
    assert.ok(got(sub.ownerId).keys.includes(story.key));
    const other = members.find((id) => id !== sub.ownerId && id !== 'u1' && id !== 'u-admin');
    assert.ok(other, 'a member outside the level');
    assert.ok(!got(other).keys.includes(story.key), 'hidden from a member outside the level');
  });

  test('the filters page shows the bell and each subscription in words', () => {
    setLanguage('en');
    const { ws, project, filter } = workspace();
    addSubscription(ws, project.id, filter.id, { every: 'weekly', weekday: 1, hour: 9, mail: true }, 'u2');
    const html = renderView({ ws, project, user: ws.users.find((user) => user.id === 'u2'), ui: { view: 'filters', screenFind: {} }, settings: { language: 'en' }, now: Date.now() });
    assert.match(html, /data-action="subscribe-filter" data-id="[^"]+"/);
    assert.match(html, /Weekly on Mon at 09:00 → [^<(]+\(mail\)/);
    assert.match(html, /data-action="unsubscribe-filter"/);
  });
});
