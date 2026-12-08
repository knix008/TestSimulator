// Filter subscriptions: a person subscribes a saved filter on a schedule, and at each time the
// filter's issues arrive in the inbox (and, when mail is set up, as a mail) of the person or of a team's members.
//
// The program has no server-side scheduler: the subscriber's own program runs their subscriptions while it is
// open (app.js runSubscriptions), and a time missed while it was closed is caught up once, not once per slot.
// Each recipient gets the issues *they* may see (security levels and project access apply per person).

import { participatesIn } from './permissions.js';
import { conditionsOf, runFilter } from './issue-filter.js';
import { projectFor } from './security.js';
import { workingProject } from './archive.js';
import { queueMail } from './services.js';
import { inboxPush } from './notices.js';
import { isTeamMember } from './teams.js';
import { nowIso, uid } from './util.js';

export const SUB_EVERY = ['hourly', 'daily', 'weekly', 'monthly'];
const HOUR = 3600000;
/** How many issue keys a notice and a mail list (the rest is counted). */
export const SUB_LIST = 20;

const clampInt = (value, low, high, fallback) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : fallback;
};

function filterOf(ws, projectId, filterId) {
  const project = (ws.projects || []).find((item) => item.id === projectId);
  const filter = (project?.filters || []).find((item) => item.id === filterId);
  if (!project || !filter) throw new Error('not-found');
  return { project, filter };
}

export function subscriptionsOf(filter) {
  return Array.isArray(filter?.subscriptions) ? filter.subscriptions : [];
}

/**
 * Subscribes the actor to a filter. `input`: every (hourly|daily|weekly|monthly), hour (0–23), weekday
 * (0 Sunday … 6), day (1–28), teamId ('' for only the actor), emptyToo (send when nothing matches), mail.
 */
export function addSubscription(ws, projectId, filterId, input, actorId) {
  const { project, filter } = filterOf(ws, projectId, filterId);
  if (!participatesIn(ws, project, actorId)) throw new Error('permission');
  const teamId = String(input.teamId || '');
  if (teamId && !isTeamMember((ws.teams || []).find((team) => team.id === teamId), actorId)) throw new Error('permission');
  // A private filter is only its owner's: its results do not go to a team.
  if (teamId && filter.shared === false) throw new Error('filter-private');
  if (filter.shared === false && filter.ownerId && filter.ownerId !== actorId) throw new Error('permission');
  const sub = {
    id: uid('sub'), ownerId: actorId, teamId,
    every: SUB_EVERY.includes(input.every) ? input.every : 'daily',
    hour: clampInt(input.hour, 0, 23, 9), weekday: clampInt(input.weekday, 0, 6, 1), day: clampInt(input.day, 1, 28, 1),
    emptyToo: Boolean(input.emptyToo), mail: Boolean(input.mail),
    created: nowIso(), lastRun: '',
  };
  filter.subscriptions = [...subscriptionsOf(filter), sub];
  return sub;
}

/** The subscriber or a project administrator removes a subscription. */
export function removeSubscription(ws, projectId, filterId, subId, actorId, admin = false) {
  const { filter } = filterOf(ws, projectId, filterId);
  const sub = subscriptionsOf(filter).find((item) => item.id === subId);
  if (!sub) throw new Error('not-found');
  if (sub.ownerId !== actorId && !admin) throw new Error('permission');
  filter.subscriptions = subscriptionsOf(filter).filter((item) => item.id !== subId);
}

/** The first scheduled time strictly after `after` (a time in ms), in local time. */
export function nextRun(sub, after) {
  const at = new Date(after);
  if (sub.every === 'hourly') {
    at.setMinutes(0, 0, 0);
    at.setTime(at.getTime() + HOUR);
    return at.getTime();
  }
  const slot = new Date(at);
  slot.setHours(sub.hour, 0, 0, 0);
  if (sub.every === 'daily') {
    if (slot.getTime() <= after) slot.setDate(slot.getDate() + 1);
    return slot.getTime();
  }
  if (sub.every === 'weekly') {
    slot.setDate(slot.getDate() + ((sub.weekday - slot.getDay() + 7) % 7));
    if (slot.getTime() <= after) slot.setDate(slot.getDate() + 7);
    return slot.getTime();
  }
  slot.setDate(sub.day);
  if (slot.getTime() <= after) slot.setMonth(slot.getMonth() + 1, sub.day);
  return slot.getTime();
}

/** Who receives a subscription: its owner, or the members of its team who take part in the project. */
export function recipientsOf(ws, project, sub) {
  const active = (id) => (ws.users || []).some((user) => user.id === id && user.active !== false);
  if (!sub.teamId) return active(sub.ownerId) ? [sub.ownerId] : [];
  const team = (ws.teams || []).find((item) => item.id === sub.teamId);
  return (ws.users || []).filter((user) => user.active !== false && isTeamMember(team, user.id) && participatesIn(ws, project, user.id)).map((user) => user.id);
}

/** The filter's issues as one person sees them. */
export function filterResults(ws, project, filter, userId, now = Date.now()) {
  const user = (ws.users || []).find((item) => item.id === userId);
  try {
    return runFilter(ws, projectFor(ws, workingProject(project), userId), conditionsOf(filter), { user, now }).issues || [];
  } catch {
    return null;
  }
}

/**
 * Runs the owner's subscriptions that are due at `now`. Returns { ran, delivered }: how many subscriptions ran
 * and how many notices went out. A subscription runs at most once per call however many times it missed.
 */
export function runDueSubscriptions(ws, ownerId, now = Date.now(), english = false) {
  let ran = 0;
  let delivered = 0;
  for (const project of ws.projects || []) {
    if (project.archived) continue;
    for (const filter of project.filters || []) {
      for (const sub of subscriptionsOf(filter)) {
        if (sub.ownerId !== ownerId) continue;
        const since = Date.parse(sub.lastRun || sub.created || '') || now;
        if (nextRun(sub, since) > now) continue;
        ran += 1;
        sub.lastRun = new Date(now).toISOString();
        const name = (english ? filter.en || filter.ko : filter.ko || filter.en) || '';
        for (const userId of recipientsOf(ws, project, sub)) {
          const issues = filterResults(ws, project, filter, userId, now);
          if (!issues || (!issues.length && !sub.emptyToo)) continue;
          const keys = issues.slice(0, SUB_LIST).map((issue) => issue.key);
          inboxPush(ws, [userId], {
            actorId: '', kind: 'filter', issueId: '', issueKey: name,
            projectId: project.id, filterId: filter.id, count: issues.length, keys,
          });
          delivered += 1;
          const email = (ws.users || []).find((user) => user.id === userId)?.email;
          if (sub.mail && email) {
            const lines = issues.slice(0, SUB_LIST).map((issue) => `${issue.key}  ${issue.summary}`);
            if (issues.length > SUB_LIST) lines.push(english ? `… and ${issues.length - SUB_LIST} more` : `… 외 ${issues.length - SUB_LIST}개`);
            queueMail(ws, {
              id: `${sub.id}-${userId}-${now}`, to: email,
              subject: english ? `[${project.key}] Filter "${name}": ${issues.length} issue(s)` : `[${project.key}] 필터 「${name}」: 이슈 ${issues.length}개`,
              body: `${filter.query || ''}\n\n${lines.join('\n') || (english ? 'No issues match.' : '맞는 이슈가 없습니다.')}`,
            });
          }
        }
      }
    }
  }
  return { ran, delivered };
}
