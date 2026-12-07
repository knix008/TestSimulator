// Issue security levels: a project keeps levels, and an issue set to a level
// is seen only by the level's people. A level names project roles, teams and people, and may let the
// reporter and the assignee in. A sub-task follows its parent's level.
// The workspace administrator and the project's administrators always see every issue (they set the levels).
//
// Like the rest of the program's access rules (projects, pages, documents), this decides what the screens,
// search, macros and lists show; the data service hands each signed-in person the workspace as a whole.

import { allowed, isWorkspaceAdmin, rolesOf } from './permissions.js';
import { isTeamMember } from './teams.js';
import { nowIso, uid } from './util.js';

export const LEVEL_ROLES = ['administrator', 'developer', 'tester', 'customer', 'viewer'];

const actorOf = (ws, userId) => (ws.users || []).find((user) => user.id === userId) || null;

function cleanMembers(input = {}, ws) {
  const known = (list, ids) => [...new Set((Array.isArray(list) ? list : []).filter((id) => ids.has(id)))];
  return {
    roles: known(input.roles, new Set(LEVEL_ROLES)),
    teams: known(input.teams, new Set((ws.teams || []).map((team) => team.id))),
    users: known(input.users, new Set((ws.users || []).map((user) => user.id))),
    reporter: Boolean(input.reporter),
    assignee: Boolean(input.assignee),
  };
}

function mustAdmin(ws, project, actorId) {
  if (!project) throw new Error('not-found');
  if (!isWorkspaceAdmin(actorOf(ws, actorId)) && !allowed(ws, project, actorId, 'admin')) throw new Error('permission');
}

export function securityLevels(project) {
  return Array.isArray(project?.securityLevels) ? project.securityLevels : [];
}

export function addSecurityLevel(ws, project, input, actorId) {
  mustAdmin(ws, project, actorId);
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  project.securityLevels = securityLevels(project);
  if (project.securityLevels.some((level) => level.name.toLowerCase() === name.toLowerCase())) throw new Error('duplicate-name');
  const level = { id: uid('sec'), name, description: String(input.description || ''), ...cleanMembers(input, ws), updated: nowIso() };
  project.securityLevels.push(level);
  return level;
}

export function updateSecurityLevel(ws, project, levelId, input, actorId) {
  mustAdmin(ws, project, actorId);
  const level = securityLevels(project).find((item) => item.id === levelId);
  if (!level) throw new Error('not-found');
  if (input.name != null) {
    const name = String(input.name).trim();
    if (!name) throw new Error('name-required');
    if (securityLevels(project).some((item) => item.id !== levelId && item.name.toLowerCase() === name.toLowerCase())) throw new Error('duplicate-name');
    level.name = name;
  }
  if (input.description != null) level.description = String(input.description);
  Object.assign(level, cleanMembers({ ...level, ...input }, ws), { updated: nowIso() });
  return level;
}

/** Removes a level; its issues become open to the project again. Returns how many issues it had. */
export function deleteSecurityLevel(ws, project, levelId, actorId) {
  mustAdmin(ws, project, actorId);
  const before = securityLevels(project).length;
  project.securityLevels = securityLevels(project).filter((level) => level.id !== levelId);
  if (project.securityLevels.length === before) throw new Error('not-found');
  let count = 0;
  for (const issue of project.issues || []) if (issue.securityLevelId === levelId) { issue.securityLevelId = ''; count += 1; }
  return count;
}

/** Whether the person is one of a level's people for this issue. */
export function inSecurityLevel(ws, project, level, issue, userId) {
  if (!level || !userId) return false;
  if ((level.users || []).includes(userId)) return true;
  if (level.reporter && issue?.reporterId === userId) return true;
  if (level.assignee && issue?.assigneeId === userId) return true;
  if ((level.teams || []).some((teamId) => isTeamMember((ws.teams || []).find((team) => team.id === teamId), userId))) return true;
  const roles = rolesOf(ws, project, userId);
  return (level.roles || []).some((role) => roles.includes(role));
}

/** The level that guards an issue: its own, or its parent's (a sub-task follows its parent). */
export function levelOf(project, issue) {
  const own = issue?.securityLevelId || (issue?.parentId ? (project.issues || []).find((item) => item.id === issue.parentId)?.securityLevelId : '');
  return own ? securityLevels(project).find((level) => level.id === own) || null : null;
}

/** May this person see the issue? (Taking part in the project is checked elsewhere.) */
export function canSeeIssue(ws, project, issue, userId) {
  if (!issue) return false;
  const level = levelOf(project, issue);
  if (!level) return true;
  const actor = actorOf(ws, userId);
  if (!actor || actor.active === false) return false;
  if (isWorkspaceAdmin(actor) || allowed(ws, project, userId, 'admin')) return true;
  // The parent's level lets in the parent's reporter and assignee too.
  const guarded = issue.securityLevelId ? issue : (project.issues || []).find((item) => item.id === issue.parentId) || issue;
  return inSecurityLevel(ws, project, level, guarded, userId) || inSecurityLevel(ws, project, level, issue, userId);
}

/** The project as this person sees it: the same project with only the issues they may see. */
export function projectFor(ws, project, userId) {
  if (!project || !securityLevels(project).length) return project;
  const issues = (project.issues || []).filter((issue) => canSeeIssue(ws, project, issue, userId));
  return issues.length === (project.issues || []).length ? project : { ...project, issues };
}

/**
 * Sets an issue's level ('' for none). A project administrator may set any level; anyone else who may edit the
 * issue may only choose a level they are in themselves (so nobody hides an issue from themselves by mistake).
 */
export function setIssueSecurity(ws, project, issueId, levelId, actorId) {
  const issue = (project?.issues || []).find((item) => item.id === issueId);
  if (!issue) throw new Error('not-found');
  if (!allowed(ws, project, actorId, 'edit')) throw new Error('permission');
  const level = levelId ? securityLevels(project).find((item) => item.id === levelId) : null;
  if (levelId && !level) throw new Error('not-found');
  const admin = isWorkspaceAdmin(actorOf(ws, actorId)) || allowed(ws, project, actorId, 'admin');
  if (level && !admin && !inSecurityLevel(ws, project, level, issue, actorId)) throw new Error('security-not-member');
  issue.securityLevelId = level ? level.id : '';
  issue.updated = nowIso();
  return issue;
}

/** The levels this person may give an issue. */
export function levelsFor(ws, project, issue, userId) {
  const admin = isWorkspaceAdmin(actorOf(ws, userId)) || allowed(ws, project, userId, 'admin');
  return securityLevels(project).filter((level) => admin || inSecurityLevel(ws, project, level, issue, userId));
}
