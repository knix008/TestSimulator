// The server's own check of who may see and change what. The program hides and blocks the same things on
// screen; this keeps them hidden and blocked for anyone who talks to the data service directly.
//
//   viewFor(ws, userId)              the workspace as one person may see it (sent by GET /api/workspace)
//   guardSave(previous, next, userId) puts back what the person could not see and throws 'permission' when
//                                     the save changes something they may not change (PUT /api/workspace)
//
// The workspace administrator sees and saves everything; both functions leave their workspace as it is.
import { allowed, isWorkspaceAdmin } from '../src/domain/permissions.js';
import { canSeeIssue } from '../src/domain/security.js';
import { canEditPage, canReadPage } from '../src/domain/wiki.js';
import { formAdditionOnly } from '../src/domain/database.js';
import { canSeeDocument } from '../src/domain/documents.js';
import { canManageTeam, canSeeSpace, isTeamLead, teamOfProject } from '../src/domain/teams.js';
import { upgradeWorkspace } from '../src/domain/store.js';

const userOf = (ws, userId) => (ws?.users || []).find((user) => user.id === userId) || null;

/** An empty value (missing, null, '', [], {}) is the same as no value: the program fills those in as it pleases. */
function bare(value) {
  if (value == null || value === '') return undefined;
  if (Array.isArray(value)) return value.length ? value.map((item) => bare(item) ?? null) : undefined;
  if (typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const inner = bare(value[key]);
      if (inner !== undefined) out[key] = inner;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return value;
}
/** Equal in content, whatever the order of the keys. */
const same = (a, b) => JSON.stringify(bare(a) ?? null) === JSON.stringify(bare(b) ?? null);
/** An item's identity: its ID, or (for a log line without one) its content. */
const keyOf = (item) => (item && item.id != null ? `id:${item.id}` : `json:${JSON.stringify(bare(item) ?? null)}`);
const byId = (list) => new Map((list || []).map((item) => [item.id, item]));

/** Workspace parts only the administrator sees: keys, hooks with their secrets, the mail waiting to go out. */
const ADMIN_ONLY = ['apiTokens', 'webhooks', 'mailOutbox'];
/** Workspace settings only the administrator changes. */
const ADMIN_SETTINGS = ['modules', 'mail', 'sso', 'security', 'mode', 'calendarId', 'assistant'];

/** Project settings that need the project's administrator (store.js asks for 'admin' to change them). */
const PROJECT_ADMIN_KEYS = [
  'key', 'name', 'description', 'type', 'leadId', 'category', 'issueTypes', 'priorities', 'statuses', 'resolutions',
  'transitions', 'boards', 'queues', 'allowAnyTransition', 'parentId', 'components', 'versions', 'rules', 'fields',
  'archived', 'securityLevels', 'defaultAssignee',
];
/** Project settings the project's administrator or the lead of its team changes (teams.js moves projects). */
const PROJECT_TEAM_KEYS = ['members', 'teamId', 'methods'];

/** Which permission a change to one issue field needs; a field not listed needs 'edit'. Any one of the list will do. */
const ISSUE_FIELD_PERMS = {
  statusId: ['transition'], resolutionId: ['transition'],
  assigneeId: ['assign', 'edit'],
  comments: ['comment', 'delete'],
  worklogs: ['work', 'delete'], timeSpent: ['work', 'delete'], remainingEstimate: ['work', 'edit'],
  attachments: ['attach'],
  sprintId: ['sprint', 'edit'], rank: ['sprint', 'edit'],
  archived: ['admin'], archivedAt: ['admin'], archivedBy: ['admin'],
  // Anyone who sees the issue may watch it, vote, and leave the trail every change leaves.
  watchers: ['browse'], votes: ['browse'], updated: ['browse'], history: ['browse'], reminded: ['browse'],
};
/** Page fields a reader may change: talking about it, liking, watching, and the "who is writing" mark. */
const PAGE_READER_KEYS = new Set(['comments', 'likes', 'watchers', 'viewers', 'views', 'editorId', 'editorAt', 'updated']);

function deny(detail) {
  const error = new Error('permission');
  error.detail = detail;
  return error;
}

/** A page as its reader would know it, out of the trash (the trash shows pages one may still restore). */
const unTrashed = (page) => ({ ...page, trashed: false });

// ── What one person may see ─────────────────────────────────────────────────────────────────────────────

function hiddenIssueIds(ws, project, userId) {
  return new Set((project.issues || []).filter((issue) => !canSeeIssue(ws, project, issue, userId)).map((issue) => issue.id));
}

function pageHidden(ws, page, userId) {
  return !canReadPage(ws, unTrashed(page), userId);
}

/** The rules, list by list: which items of a stored workspace this person may not see. */
function hiddenRules(ws, userId) {
  const rules = [];
  const pagesShown = new Set((ws.articles || []).filter((page) => !pageHidden(ws, page, userId)).map((page) => page.spaceId));
  rules.push({ path: (w) => w.articles, set: (w, list) => { w.articles = list; }, hidden: (page) => pageHidden(ws, page, userId) });
  rules.push({ path: (w) => w.spaces, set: (w, list) => { w.spaces = list; }, hidden: (space) => !canSeeSpace(ws, space, userId) && !pagesShown.has(space.id) });
  rules.push({ path: (w) => w.documents, set: (w, list) => { w.documents = list; }, hidden: (doc) => !canSeeDocument(ws, doc, userId) });
  rules.push({ path: (w) => w.inbox, set: (w, list) => { w.inbox = list; }, hidden: (item) => Boolean(item.userId) && item.userId !== userId });
  rules.push({ path: (w) => w.notices, set: (w, list) => { w.notices = list; }, hidden: (item) => Boolean(item.userId) && item.userId !== userId });
  // Personal dashboards belong to their owner alone.
  rules.push({ path: (w) => w.dashboards, set: (w, list) => { w.dashboards = list; }, hidden: (item) => item.userId !== userId });
  for (const project of ws.projects || []) {
    const hidden = hiddenIssueIds(ws, project, userId);
    const find = (w) => (w.projects || []).find((item) => item.id === project.id);
    const list = (key, test) => rules.push({
      path: (w) => find(w)?.[key],
      set: (w, items) => { const target = find(w); if (target) target[key] = items; },
      hidden: test,
    });
    list('issues', (issue) => hidden.has(issue.id));
    list('activity', (entry) => hidden.has(entry.issueId));
    list('notifications', (entry) => (Boolean(entry.userId) && entry.userId !== userId) || hidden.has(entry.issueId));
    list('filters', (filter) => filter.shared === false && Boolean(filter.ownerId) && filter.ownerId !== userId);
  }
  return rules;
}

/** The workspace as one person may see it. The administrator's is the whole workspace. */
export function viewFor(ws, userId) {
  if (!ws) return ws;
  const copy = structuredClone(ws);
  if (isWorkspaceAdmin(userOf(ws, userId))) return copy;
  for (const rule of hiddenRules(ws, userId)) {
    const items = rule.path(copy);
    if (Array.isArray(items)) rule.set(copy, items.filter((item) => !rule.hidden(item)));
  }
  for (const key of ADMIN_ONLY) if (key in copy) copy[key] = [];
  if (copy.sso && typeof copy.sso === 'object') copy.sso = { ...copy.sso, clientSecret: '' };
  // A person sees the people, not their other people's mail settings or anything else private to them.
  return copy;
}

// ── What one person may change ──────────────────────────────────────────────────────────────────────────

/**
 * Puts each item the person could not see back where it was: whatever the save says about it (it cannot know
 * of it) is replaced by the stored item, and a deletion of it is undone.
 */
function restoreHidden(previous, next, userId) {
  for (const rule of hiddenRules(previous, userId)) {
    const before = rule.path(previous);
    if (!Array.isArray(before)) continue;
    const hidden = before.map((item, index) => ({ item, index })).filter(({ item }) => rule.hidden(item));
    if (!hidden.length) continue;
    const ids = new Set(hidden.map(({ item }) => keyOf(item)));
    const after = Array.isArray(rule.path(next)) ? rule.path(next).filter((item) => !ids.has(keyOf(item))) : null;
    if (!after) continue;
    for (const { item, index } of hidden) after.splice(Math.min(index, after.length), 0, structuredClone(item));
    rule.set(next, after);
  }
  for (const key of ADMIN_ONLY) {
    if (key === 'mailOutbox') {
      // Mail the program queues (a mention, a filter subscription) is welcome; mail already waiting stays as it was.
      const older = byId(previous.mailOutbox);
      next.mailOutbox = (Array.isArray(next.mailOutbox) ? next.mailOutbox : []).filter((item) => !older.has(item.id));
      continue;
    }
    if (key in previous) next[key] = structuredClone(previous[key]);
    else delete next[key];
  }
  for (const key of ADMIN_SETTINGS) {
    if (key in previous) next[key] = structuredClone(previous[key]);
    else delete next[key];
  }
  // Other people's records are theirs and the administrator's: name, mail, settings stay as stored.
  const people = byId(previous.users);
  next.users = (next.users || []).map((user) => (user.id !== userId && people.has(user.id) ? structuredClone(people.get(user.id)) : user));
}

function checkIssues(previous, project, before, after, userId) {
  const may = (perms) => perms.some((perm) => allowed(previous, project, userId, perm));
  const older = byId(before.issues);
  const newer = byId(after.issues);
  for (const issue of after.issues || []) {
    const old = older.get(issue.id);
    if (!old) {
      if (!may(['create'])) throw deny(`create ${project.key}`);
      continue;
    }
    if (same(old, issue)) continue;
    for (const key of new Set([...Object.keys(old), ...Object.keys(issue)])) {
      if (same(old[key], issue[key])) continue;
      if (!may(ISSUE_FIELD_PERMS[key] || ['edit'])) throw deny(`${key} ${issue.key}`);
    }
  }
  for (const issue of before.issues || []) {
    if (!newer.has(issue.id) && !may(['delete'])) throw deny(`delete ${issue.key}`);
  }
}

function checkFilters(previous, project, before, after, userId) {
  const admin = allowed(previous, project, userId, 'admin');
  const older = byId(before.filters);
  const newer = byId(after.filters);
  const others = (filter) => (filter?.subscriptions || []).filter((sub) => sub.ownerId !== userId);
  for (const filter of after.filters || []) {
    const old = older.get(filter.id);
    if (!old || same(old, filter) || admin) continue;
    const { subscriptions: a, ...restOld } = old;
    const { subscriptions: b, ...restNew } = filter;
    // One's own subscriptions to a filter one sees are one's own; the filter itself is its owner's.
    if (!same(restOld, restNew) && old.ownerId && old.ownerId !== userId) throw deny(`filter ${filter.id}`);
    if (!same(others(old), others(filter))) throw deny(`subscription ${filter.id}`);
  }
  for (const filter of before.filters || []) {
    if (!newer.has(filter.id) && !admin && filter.ownerId && filter.ownerId !== userId) throw deny(`filter ${filter.id}`);
  }
}

function checkProjects(previous, next, userId) {
  const older = byId(previous.projects);
  for (const project of next.projects || []) {
    const before = older.get(project.id);
    if (!before) continue;
    const admin = allowed(previous, before, userId, 'admin');
    if (!admin) {
      for (const key of PROJECT_ADMIN_KEYS) if (!same(before[key], project[key])) throw deny(`${key} ${before.key}`);
      const lead = isTeamLead(teamOfProject(previous, before), userId);
      for (const key of PROJECT_TEAM_KEYS) if (!lead && !same(before[key], project[key])) throw deny(`${key} ${before.key}`);
      if (!same(before.sprints, project.sprints) && !allowed(previous, before, userId, 'sprint')) throw deny(`sprints ${before.key}`);
    }
    checkIssues(previous, before, before, project, userId);
    checkFilters(previous, before, before, project, userId);
  }
}

/** Whether a save changes a locked page in more than its lock (and what readers may change anyway). */
function changedBeyondLock(old, page) {
  return [...new Set([...Object.keys(old), ...Object.keys(page)])].some((key) => key !== 'locked' && !PAGE_READER_KEYS.has(key) && !same(old[key], page[key]));
}

function checkPages(previous, next, userId) {
  const older = byId(previous.articles);
  const newer = byId(next.articles);
  const spaces = byId(previous.spaces);
  for (const page of next.articles || []) {
    const old = older.get(page.id);
    if (!old) {
      // A new page goes in a workspace the person sees (or one made in the same save).
      const space = spaces.get(page.spaceId);
      if (space && !canSeeSpace(previous, space, userId)) throw deny(`page in ${space.key}`);
      continue;
    }
    if (same(old, page)) continue;
    const content = [...new Set([...Object.keys(old), ...Object.keys(page)])].some((key) => !PAGE_READER_KEYS.has(key) && !same(old[key], page[key]));
    // A reader may add records to a database through an open form, and change nothing else in it.
    const formOnly = content && !canEditPage(unTrashed(old), userId) && canReadPage(previous, unTrashed(old), userId) && formAdditionOnly(old, page, userId, same);
    if (content && !formOnly && !canEditPage(unTrashed(old), userId)) throw deny(`page ${old.id}`);
    if (content && spaces.get(old.spaceId)?.archived) throw deny(`page ${old.id} in an archived workspace`);
    // A locked page changes only by being unlocked first (the lock itself needs edit rights, checked above).
    if (content && old.locked && page.locked && changedBeyondLock(old, page)) throw deny(`page ${old.id} is locked`);
  }
  for (const page of previous.articles || []) {
    if (!newer.has(page.id) && !canEditPage(unTrashed(page), userId)) throw deny(`page ${page.id}`);
  }
}

/** A workspace's settings (name, who sees it, archived) are its maker's; anyone who sees it may watch it. */
function checkSpaces(previous, next, userId) {
  const older = byId(previous.spaces);
  const newer = byId(next.spaces);
  for (const space of next.spaces || []) {
    const old = older.get(space.id);
    if (!old || same(old, space) || old.authorId === userId) continue;
    const { watchers: a, ...restOld } = old;
    const { watchers: b, ...restNew } = space;
    if (!same(restOld, restNew)) throw deny(`workspace ${old.key}`);
    const others = (list) => (list || []).filter((id) => id !== userId);
    if (!same(others(a), others(b))) throw deny(`workspace watchers ${old.key}`);
  }
  for (const space of previous.spaces || []) {
    if (!newer.has(space.id) && space.authorId !== userId) throw deny(`workspace ${space.key}`);
  }
}

function checkDocuments(previous, next, userId) {
  const older = byId(previous.documents);
  const newer = byId(next.documents);
  for (const doc of next.documents || []) {
    const old = older.get(doc.id);
    if (old && !same(old, doc) && old.authorId !== userId) throw deny(`document ${old.id}`);
    if (!old && doc.authorId && doc.authorId !== userId) throw deny('document author');
  }
  for (const doc of previous.documents || []) {
    if (!newer.has(doc.id) && doc.authorId !== userId) throw deny(`document ${doc.id}`);
  }
}

function checkTeams(previous, next, userId) {
  const older = byId(previous.teams);
  const newer = byId(next.teams);
  // A workspace with no teams yet gets its first one from whoever opens it (teams.js ensureTeams).
  if (!(previous.teams || []).length) return;
  for (const team of next.teams || []) {
    const old = older.get(team.id);
    if (!old) throw deny('team new');
    if (!same(old, team) && !canManageTeam(previous, old, userId)) throw deny(`team ${old.key}`);
  }
  for (const team of previous.teams || []) if (!newer.has(team.id)) throw deny(`team ${team.key}`);
}

/**
 * Checks one person's save against the stored workspace and fixes it up in place: hidden items come back,
 * administrator-only parts stay as stored. Throws 'permission' (with a detail) for a change they may not make.
 */
export function guardSave(stored, next, userId) {
  if (!stored || !next) return next;
  const actor = userOf(stored, userId);
  if (isWorkspaceAdmin(actor)) return next;
  if (!actor || actor.active === false) throw deny('no person');
  // Compared with the stored workspace brought up to date the way the program does when it opens it.
  const previous = upgradeWorkspace(structuredClone(stored));
  restoreHidden(previous, next, userId);
  checkProjects(previous, next, userId);
  checkPages(previous, next, userId);
  checkSpaces(previous, next, userId);
  checkDocuments(previous, next, userId);
  checkTeams(previous, next, userId);
  return next;
}
