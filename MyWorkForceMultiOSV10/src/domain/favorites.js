// Starred items and recently viewed ones, kept for each person.
// Stars live on the person (ws.users[].starred), so they follow them to every computer; the recent list
// changes with every look and is kept on this computer (the caller stores it, see app.js).
// An item is { kind, id }: kind is 'issue', 'page', 'project', 'space' or 'document'.

import { participatesIn } from './permissions.js';
import { canSeeDocument } from './documents.js';
import { canSeeSpace } from './teams.js';
import { canReadPage } from './wiki.js';
import { canSeeIssue } from './security.js';

export const STAR_KINDS = ['issue', 'page', 'project', 'space', 'document'];
export const RECENT_MAX = 15;

const sameItem = (a, b) => a.kind === b.kind && a.id === b.id;

export function isStarred(user, kind, id) {
  return (user?.starred || []).some((item) => item.kind === kind && item.id === id);
}

/** Stars an item or takes the star away; true when it is starred afterwards. */
export function toggleStar(ws, userId, kind, id, now = new Date().toISOString()) {
  if (!STAR_KINDS.includes(kind) || !id) throw new Error('not-found');
  const user = (ws.users || []).find((item) => item.id === userId);
  if (!user) throw new Error('permission');
  const list = Array.isArray(user.starred) ? user.starred : [];
  if (list.some((item) => sameItem(item, { kind, id }))) {
    user.starred = list.filter((item) => !sameItem(item, { kind, id }));
    return false;
  }
  user.starred = [{ kind, id, at: now }, ...list];
  return true;
}

/** The recent list with this item first (seen again, it moves up); at most RECENT_MAX. */
export function addRecent(list, kind, id, now = new Date().toISOString()) {
  if (!STAR_KINDS.includes(kind) || !id) return Array.isArray(list) ? list : [];
  const rest = (Array.isArray(list) ? list : []).filter((item) => !sameItem(item, { kind, id }));
  return [{ kind, id, at: now }, ...rest].slice(0, RECENT_MAX);
}

/** What an item is now: its title, where it is, the project it belongs to; null when gone or not to be seen. */
export function resolveItem(ws, userId, item) {
  if (!item?.id) return null;
  if (item.kind === 'project') {
    const project = (ws.projects || []).find((each) => each.id === item.id);
    return project && participatesIn(ws, project, userId) ? { ...item, title: project.name, sub: project.key, glyph: 'folder' } : null;
  }
  if (item.kind === 'issue') {
    for (const project of ws.projects || []) {
      const issue = (project.issues || []).find((each) => each.id === item.id);
      if (!issue) continue;
      return participatesIn(ws, project, userId) && canSeeIssue(ws, project, issue, userId) ? { ...item, title: issue.summary, sub: issue.key, projectId: project.id, glyph: 'issues' } : null;
    }
    return null;
  }
  if (item.kind === 'page') {
    const page = (ws.articles || []).find((each) => each.id === item.id);
    if (!page || !canReadPage(ws, page, userId)) return null;
    const space = (ws.spaces || []).find((each) => each.id === page.spaceId);
    return { ...item, title: page.title, sub: space?.name || '', spaceId: page.spaceId, glyph: 'book' };
  }
  if (item.kind === 'space') {
    const space = (ws.spaces || []).find((each) => each.id === item.id);
    return space && canSeeSpace(ws, space, userId) ? { ...item, title: space.name, sub: space.key || '', glyph: 'layers' } : null;
  }
  if (item.kind === 'document') {
    const doc = (ws.documents || []).find((each) => each.id === item.id);
    return doc && canSeeDocument(ws, doc, userId) ? { ...item, title: doc.title, sub: '', glyph: 'file' } : null;
  }
  return null;
}

/** The items of a list that still exist and may be seen, with their titles. */
export function resolveItems(ws, userId, list) {
  return (Array.isArray(list) ? list : []).map((item) => resolveItem(ws, userId, item)).filter(Boolean);
}

/** The person's starred items, newest star first. */
export function starredItems(ws, userId) {
  const user = (ws.users || []).find((item) => item.id === userId);
  return resolveItems(ws, userId, user?.starred);
}
