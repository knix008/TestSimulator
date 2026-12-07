// Archived issues: finished or abandoned work a project administrator puts away. An archived issue keeps its
// key, history and links but leaves the boards, lists, reports, search and planners; the project's
// "Archived issues" screen lists them and brings one back. A sub-task goes with its parent.

import { allowed, isWorkspaceAdmin } from './permissions.js';
import { nowIso, uid } from './util.js';

const DAY = 86400000;

export function isArchived(issue) {
  return Boolean(issue?.archived);
}

export function archivedIssues(project) {
  return (project?.issues || []).filter(isArchived);
}

/** The project as the working screens see it: without archived issues (except `keepId`, the one open). */
export function workingProject(project, keepId = '') {
  if (!project || !(project.issues || []).some(isArchived)) return project;
  return { ...project, issues: project.issues.filter((issue) => !issue.archived || issue.id === keepId) };
}

function mustAdmin(ws, project, actorId) {
  if (!project) throw new Error('not-found');
  const actor = (ws.users || []).find((user) => user.id === actorId);
  if (!isWorkspaceAdmin(actor) && !allowed(ws, project, actorId, 'admin')) throw new Error('permission');
}

function mark(issue, on, actorId) {
  if (Boolean(issue.archived) === on) return false;
  issue.history = Array.isArray(issue.history) ? issue.history : [];
  issue.history.push({ id: uid('h'), at: nowIso(), actorId, field: 'archived', from: !on, to: on });
  issue.archived = on;
  issue.archivedAt = on ? nowIso() : '';
  issue.archivedBy = on ? actorId : '';
  return true;
}

/** Archives issues (and their sub-tasks). Returns how many were archived. */
export function archiveIssues(ws, project, issueIds, actorId) {
  mustAdmin(ws, project, actorId);
  const ids = new Set(issueIds);
  let count = 0;
  for (const issue of project.issues || []) {
    if (ids.has(issue.id) || ids.has(issue.parentId)) if (mark(issue, true, actorId)) count += 1;
  }
  return count;
}

/** Brings issues back (and their sub-tasks); a sub-task alone brings its parent back too. */
export function restoreIssues(ws, project, issueIds, actorId) {
  mustAdmin(ws, project, actorId);
  const ids = new Set(issueIds);
  for (const issue of project.issues || []) if (ids.has(issue.id) && issue.parentId) ids.add(issue.parentId);
  let count = 0;
  for (const issue of project.issues || []) {
    if (ids.has(issue.id) || ids.has(issue.parentId)) if (mark(issue, false, actorId)) count += 1;
  }
  return count;
}

/** The finished issues untouched for `days` days (the ones "archive finished work" would put away). */
export function staleDoneIssues(project, days, now = Date.now()) {
  const done = new Set((project?.statuses || []).filter((status) => status.category === 'done').map((status) => status.id));
  const before = now - Math.max(0, Number(days) || 0) * DAY;
  return (project?.issues || []).filter((issue) => !issue.archived && !issue.parentId && done.has(issue.statusId)
    && (Date.parse(issue.updated || issue.created || '') || 0) <= before);
}

export function archiveDoneIssues(ws, project, days, actorId, now = Date.now()) {
  return archiveIssues(ws, project, staleDoneIssues(project, days, now).map((issue) => issue.id), actorId);
}
