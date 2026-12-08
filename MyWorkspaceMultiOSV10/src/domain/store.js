import { toggleReactionOn } from './reactions.js';
import { applyRules } from './automation.js';
import { boardsFor, defaultFilters, defaultGadgets, defaultQueues, freshCatalog, GADGETS, ROLES } from './catalog.js';
import { deliver, setNotice, upgradeNotices } from './notices.js';
import { wouldCycle } from './dependencies.js';
import { allowed, isWorkspaceAdmin, rolesOf } from './permissions.js';
import { ensureServices } from './services.js';
import { DEFAULT_METHODS, ensureSpaceScopes, ensureTeams, isTeamMember, upgradeMethods } from './teams.js';
import { isDoneStatus } from './reports.js';
import { byId, clone, nowIso, uid } from './util.js';
import { ensureQualityTypes, upgradeQualityIssue } from './requirements.js';
import { ensureSchedule } from './schedule.js';
import { cleanFilter, upgradeConditions } from './issue-filter.js';

const ADMIN_PASSWORD = '1ad2eacc16cdeeeb72ee7b81fd6f7bfe:ae787768c29cc63daf18162c8b7869b4edba6dc449d4650323b8d2bd605650c2';

const EDITABLE = new Set([
  'summary', 'description', 'environment', 'typeId', 'priorityId', 'assigneeId', 'reporterId',
  'epicId', 'parentId', 'sprintId', 'storyPoints', 'originalEstimate', 'remainingEstimate', 'start', 'due',
  'rank', 'resolutionId', 'labels', 'componentIds', 'fixVersionIds', 'affectsVersionIds', 'fields',
  'req', 'test', 'exec',
]);

function mustProject(ws, projectId) {
  const project = (ws.projects || []).find((item) => item.id === projectId);
  if (!project) throw new Error('not-found');
  return project;
}

function mustIssue(project, issueId) {
  const issue = project.issues.find((item) => item.id === issueId || item.key === issueId);
  if (!issue) throw new Error('not-found');
  return issue;
}

function assertPerm(ws, project, actorId, perm) {
  if (!allowed(ws, project, actorId, perm)) throw new Error('permission');
}

function snapshot(value) {
  if (Array.isArray(value) || (value && typeof value === 'object')) return clone(value);
  return value ?? '';
}

function same(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function pushHistory(issue, actorId, field, from, to) {
  issue.history.push({ id: uid('h'), at: nowIso(), actorId, field, from: snapshot(from), to: snapshot(to) });
  issue.updated = nowIso();
}

function activity(project, entry) {
  const issue = project.issues.find((item) => item.id === entry.issueId);
  project.activity.unshift({ id: uid('a'), at: nowIso(), issueKey: issue?.key || entry.issueKey || '', ...entry });
  if (project.activity.length > 400) project.activity.length = 400;
}

function notify(ws, project, userIds, entry) {
  deliver(ws, project, userIds, entry, { issueId: entry.issueId || '' });
}

function watch(issue, userId) {
  if (userId && !(issue.watchers || []).includes(userId)) issue.watchers.push(userId);
}

export function upgradeIssue(issue) {
  issue.labels = issue.labels || [];
  issue.componentIds = issue.componentIds || [];
  issue.fixVersionIds = issue.fixVersionIds || [];
  issue.affectsVersionIds = issue.affectsVersionIds || [];
  issue.comments = issue.comments || [];
  issue.worklogs = issue.worklogs || [];
  issue.links = issue.links || [];
  issue.watchers = issue.watchers || [];
  issue.attachments = issue.attachments || [];
  issue.history = issue.history || [];
  issue.fields = issue.fields || {};
  issue.epicId = issue.epicId || '';
  issue.parentId = issue.parentId || '';
  issue.sprintId = issue.sprintId || '';
  issue.assigneeId = issue.assigneeId || '';
  issue.resolutionId = issue.resolutionId || '';
  issue.environment = issue.environment || '';
  issue.due = issue.due || '';
  issue.start = issue.start || '';
  // Requirements, test cases and test executions carry their structured part (requirements.js).
  upgradeQualityIssue(issue);
  return issue;
}

export function upgradeProject(project) {
  const catalog = freshCatalog();
  if (!Array.isArray(project.issueTypes)) project.issueTypes = catalog.issueTypes;
  if (!Array.isArray(project.priorities)) project.priorities = catalog.priorities;
  if (!Array.isArray(project.statuses)) project.statuses = catalog.statuses;
  if (!Array.isArray(project.resolutions)) project.resolutions = catalog.resolutions;
  if (!Array.isArray(project.transitions)) project.transitions = catalog.transitions;
  project.boards = Array.isArray(project.boards) && project.boards.length ? project.boards : boardsFor(project.type || 'software');
  project.sprints = project.sprints || [];
  project.components = project.components || [];
  project.versions = project.versions || [];
  project.issues = project.issues || [];
  project.filters = project.filters || defaultFilters();
  project.dashboard = project.dashboard || defaultGadgets();
  project.rules = project.rules || [];
  project.activity = project.activity || [];
  project.notifications = project.notifications || [];
  project.fields = project.fields || [];
  project.queues = project.queues || (project.type === 'service' ? defaultQueues() : []);
  // Saved filters and queues keep their conditions as a filter object (issue-filter.js).
  const builtIn = Object.fromEntries([...defaultFilters(), ...defaultQueues()].map((item) => [item.id, item.conditions]));
  for (const item of [...project.filters, ...project.queues]) upgradeConditions(item, builtIn);
  project.members = project.members || [];
  project.parentId = project.parentId || '';
  project.description = project.description || '';
  project.archived = Boolean(project.archived);
  if (project.allowAnyTransition == null) project.allowAnyTransition = true;
  project.seq = project.seq || 0;
  project.teamId = project.teamId || '';
  upgradeMethods(project);
  ensureQualityTypes(project);
  // The schedule (Gantt plan) is kept apart from the issues (schedule.js).
  ensureSchedule(project);
  for (const issue of project.issues) upgradeIssue(issue);
  return project;
}

export function upgradeWorkspace(data) {
  const ws = data && typeof data === 'object' ? data : {};
  ws.format = 'myworkspace';
  ws.version = 1;
  ws.kind = 'workspace';
  ws.users = Array.isArray(ws.users) ? ws.users : [];
  ws.groups = Array.isArray(ws.groups) ? ws.groups : [];
  ws.projects = Array.isArray(ws.projects) ? ws.projects : [];
  ws.dashboards = Array.isArray(ws.dashboards) ? ws.dashboards.filter((item) => item && item.userId && item.projectId && Array.isArray(item.gadgets)) : [];
  if (!ws.users.length) {
    const admin = { id: uid('u'), name: adminName(ws), login: 'admin', email: '', active: true, admin: true, passwordHash: ADMIN_PASSWORD };
    ws.users.push(admin);
    ws.currentUserId = admin.id;
  }
  ensureAdmin(ws);
  upgradeNotices(ws);
  for (const user of ws.users) if (user.active == null) user.active = true;
  for (const project of ws.projects) upgradeProject(project);
  if (!ws.users.some((user) => user.id === ws.currentUserId && user.active !== false)) {
    ws.currentUserId = ws.users.find((user) => user.active !== false)?.id || ws.users[0].id;
  }
  if (!ws.projects.some((project) => project.id === ws.activeProjectId)) ws.activeProjectId = ws.projects[0]?.id || null;
  ensureServices(ws);
  // Company → Teams → Projects, and the company / team / project page spaces.
  ensureTeams(ws);
  ensureSpaceScopes(ws);
  return ws;
}

/**
 * Every workspace has an administrator, marked with `admin: true` (the ID is free to change). A workspace
 * from before the mark gets it on the account with the ID "admin". Only a workspace with no administrator
 * at all — a new installation — gets the first account, admin / admin, which must change its password.
 */
/** The first account's name, in the workspace's language (an English example's is in English). */
const adminName = (ws) => (ws?.language === 'en' ? 'Administrator' : '관리자');

export function ensureAdmin(ws) {
  let changed = false;
  const users = ws.users || (ws.users = []);
  const unmarked = (user) => typeof user.admin !== 'boolean';
  let admins = users.filter((user) => user.admin === true);
  if (!admins.length) {
    const legacy = users.find((user) => unmarked(user) && String(user.login || '').toLowerCase() === 'admin')
      || users.find((user) => unmarked(user) && !user.login && (user.name === '관리자' || String(user.name || '').toLowerCase() === 'admin'));
    if (legacy) {
      legacy.admin = true;
      if (!legacy.login) legacy.login = 'admin';
      admins = [legacy];
      changed = true;
    }
  }
  if (!admins.length) {
    const taken = new Set(users.map((user) => String(user.login || '').toLowerCase()));
    let login = 'admin';
    for (let n = 2; taken.has(login); n += 1) login = `admin${n}`;
    const first = { id: users.some((user) => user.id === 'u-admin') ? uid('u') : 'u-admin', name: adminName(ws), login, email: '', active: true, admin: true, passwordHash: ADMIN_PASSWORD };
    users.push(first);
    admins = [first];
    changed = true;
  }
  for (const user of users) {
    if (unmarked(user)) { user.admin = false; changed = true; }
  }
  const admin = admins[0];
  if (!admin.name) { admin.name = adminName(ws); changed = true; }
  if (!admin.passwordHash && !admin.hasPassword) { admin.passwordHash = ADMIN_PASSWORD; changed = true; }
  // At least one administrator can always sign in.
  if (!admins.some((user) => user.active !== false)) { admin.active = true; changed = true; }
  return changed;
}

export function userByAccount(users, account) {
  const key = String(account || '').trim().toLowerCase();
  if (!key) return null;
  return (users || []).find((user) => String(user.login || '').toLowerCase() === key)
    || (users || []).find((user) => String(user.email || '').toLowerCase() === key)
    || (users || []).find((user) => String(user.name || '').toLowerCase() === key)
    || null;
}

export function blankWorkspace() {
  const admin = { id: uid('u'), name: '관리자', email: '', active: true };
  return upgradeWorkspace({
    currentUserId: admin.id,
    activeProjectId: null,
    users: [admin],
    groups: [],
    projects: [],
  });
}

function placeProject(ws, project, parentId) {
  const next = String(parentId || '');
  if (!next) {
    project.parentId = '';
    return;
  }
  if (next === project.id) throw new Error('parent-required');
  const parent = (ws.projects || []).find((item) => item.id === next);
  if (!parent) throw new Error('not-found');
  const seen = new Set([project.id, parent.id]);
  let current = parent;
  while (current?.parentId) {
    if (seen.has(current.parentId)) throw new Error('parent-required');
    seen.add(current.parentId);
    current = (ws.projects || []).find((item) => item.id === current.parentId);
  }
  project.parentId = parent.id;
}

export function newProject(ws, input, actorId) {
  const name = String(input.name || '').trim();
  const key = String(input.key || '').trim().toUpperCase();
  if (!name) throw new Error('name-required');
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) throw new Error('key-invalid');
  if (ws.projects.some((project) => project.key === key)) throw new Error('duplicate-key');
  const leadId = input.leadId || ws.currentUserId;
  if (!ws.users.some((user) => user.id === leadId)) throw new Error('not-found');
  const type = ['software', 'business', 'service'].includes(input.type) ? input.type : 'software';
  // A project is made inside a team: the chosen one, the parent's, or the first team the actor is in.
  const parentTeam = input.parentId ? (ws.projects || []).find((item) => item.id === input.parentId)?.teamId : '';
  const teams = ws.teams || [];
  const actor = (ws.users || []).find((user) => user.id === actorId);
  const team = teams.find((item) => item.id === (input.teamId || parentTeam))
    || teams.find((item) => isTeamMember(item, actorId || leadId)) || teams[0] || null;
  if (input.teamId && !team) throw new Error('not-found');
  if (team && actorId && !isWorkspaceAdmin(actor) && !isTeamMember(team, actorId)) throw new Error('permission');
  const methods = Array.isArray(input.methods) && input.methods.length ? input.methods : DEFAULT_METHODS[type];
  const project = upgradeProject({
    id: uid('p'),
    key,
    name,
    description: String(input.description || ''),
    type,
    leadId,
    category: input.category || '',
    seq: 0,
    created: nowIso(),
    ...freshCatalog(),
    boards: boardsFor(type),
    filters: defaultFilters(),
    dashboard: defaultGadgets(),
    queues: type === 'service' ? defaultQueues() : [],
    members: [{ userId: leadId, role: 'administrator' }],
    allowAnyTransition: true,
    parentId: '',
    teamId: team?.id || '',
    methods: [...methods],
  });
  if (input.parentId) {
    const parent = (ws.projects || []).find((item) => item.id === input.parentId);
    if (!parent) throw new Error('not-found');
    if (actorId && !allowed(ws, parent, actorId, 'admin')) throw new Error('permission');
    placeProject(ws, project, parent.id);
  }
  if (type === 'software') {
    const board = project.boards.find((item) => item.type === 'scrum');
    project.sprints.push({
      id: uid('s'), name: 'Sprint 1', goal: '', state: 'future',
      start: new Date().toISOString(), end: new Date(Date.now() + 14 * 86400000).toISOString(),
      boardId: board?.id || '', completedAt: '',
    });
  }
  ws.projects.push(project);
  ws.activeProjectId = project.id;
  return project;
}

export function updateProject(ws, projectId, patch, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  if (patch.name != null) {
    const name = String(patch.name).trim();
    if (!name) throw new Error('name-required');
    project.name = name;
  }
  if (patch.description != null) project.description = String(patch.description);
  if (patch.category != null) project.category = String(patch.category);
  if (patch.leadId) {
    if (!ws.users.some((user) => user.id === patch.leadId)) throw new Error('not-found');
    project.leadId = patch.leadId;
  }
  if (patch.allowAnyTransition != null) project.allowAnyTransition = Boolean(patch.allowAnyTransition);
  if (patch.defaultAssignee != null) project.defaultAssignee = patch.defaultAssignee === 'lead' ? 'lead' : '';
  if (patch.parentId != null && String(patch.parentId || '') !== (project.parentId || '')) {
    const next = String(patch.parentId || '');
    if (next) {
      const parent = (ws.projects || []).find((item) => item.id === next);
      if (!parent) throw new Error('not-found');
      if (!allowed(ws, parent, actorId, 'admin')) throw new Error('permission');
    }
    placeProject(ws, project, next);
  }
  return project;
}

export function setArchived(ws, projectId, archived, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  project.archived = Boolean(archived);
}

/**
 * Who may delete a project. Deleting is stronger than editing: an editor never may.
 * For now only the workspace administrator may; the project lead is the next to be allowed.
 */
export function canDeleteProject(ws, project, actorId) {
  const actor = (ws.users || []).find((user) => user.id === actorId);
  return Boolean(project) && isWorkspaceAdmin(actor);
}

/**
 * Deletes a project and what belongs only to it (its issues, files, approvals and links). Documents and pages
 * are managed apart from projects, so they stay: only the project's links to them go. A project with
 * sub-projects is refused.
 */
export function deleteProject(ws, projectId, actorId) {
  const project = mustProject(ws, projectId);
  if (!canDeleteProject(ws, project, actorId)) throw new Error('permission');
  if ((ws.projects || []).some((item) => item.parentId === project.id)) throw new Error('project-has-children');
  ws.projects = ws.projects.filter((item) => item.id !== project.id);
  const mine = (item) => item?.projectId === project.id;
  if (Array.isArray(ws.approvals)) ws.approvals = ws.approvals.filter((item) => !mine(item));
  if (Array.isArray(ws.dashboards)) ws.dashboards = ws.dashboards.filter((item) => !mine(item));
  if (Array.isArray(ws.notices)) ws.notices = ws.notices.filter((item) => !(item.scope === 'project' && item.targetId === project.id) && !mine(item));
  if (ws.activeProjectId === project.id) ws.activeProjectId = ws.projects.find((item) => !item.archived)?.id || ws.projects[0]?.id || null;
  return project;
}

export function makeIssue(project, partial, actorId) {
  let key = partial.key;
  if (!key) {
    project.seq = (project.seq || 0) + 1;
    key = `${project.key}-${project.seq}`;
  } else {
    const number = Number(String(key).split('-').pop());
    if (Number.isFinite(number) && number > (project.seq || 0)) project.seq = number;
  }
  const reporterId = partial.reporterId || actorId || '';
  const assigneeId = partial.assigneeId || '';
  const watchers = partial.watchers ? [...partial.watchers] : [...new Set([reporterId, assigneeId].filter(Boolean))];
  const issue = upgradeIssue({
    id: partial.id || uid('i'),
    key,
    typeId: partial.typeId || 'task',
    summary: partial.summary ?? '',
    description: partial.description || '',
    statusId: partial.statusId || (partial.sprintId ? 'todo' : 'backlog'),
    priorityId: partial.priorityId || 'medium',
    resolutionId: partial.resolutionId || '',
    assigneeId,
    reporterId,
    labels: partial.labels ? [...partial.labels] : [],
    componentIds: partial.componentIds ? [...partial.componentIds] : [],
    fixVersionIds: partial.fixVersionIds ? [...partial.fixVersionIds] : [],
    affectsVersionIds: partial.affectsVersionIds ? [...partial.affectsVersionIds] : [],
    epicId: partial.epicId || '',
    parentId: partial.parentId || '',
    sprintId: partial.sprintId || '',
    rank: partial.rank ?? (project.issues.length + 1) * 10,
    storyPoints: partial.storyPoints ?? null,
    originalEstimate: partial.originalEstimate ?? null,
    remainingEstimate: partial.remainingEstimate ?? null,
    timeSpent: partial.timeSpent ?? 0,
    environment: partial.environment || '',
    start: partial.start || '',
    due: partial.due || '',
    created: partial.created || nowIso(),
    updated: partial.updated || partial.created || nowIso(),
    comments: partial.comments || [],
    worklogs: partial.worklogs || [],
    links: partial.links || [],
    watchers,
    attachments: partial.attachments || [],
    history: partial.history || [],
    fields: partial.fields ? { ...partial.fields } : {},
    ...(partial.req ? { req: clone(partial.req) } : {}),
    ...(partial.test ? { test: clone(partial.test) } : {}),
    ...(partial.exec ? { exec: clone(partial.exec) } : {}),
  });
  project.issues.push(issue);
  return issue;
}

export function transitionGate(project, issue, statusId, actorId, ws) {
  if (!issue || !statusId || issue.statusId === statusId) return null;
  if (!transitionAllowed(project, issue.statusId, statusId)) return 'transition-blocked';
  const rule = (project.transitions || []).find((item) => item.from === issue.statusId && item.to === statusId);
  if (!rule) return null;
  if (rule.validator === 'assignee' && !issue.assigneeId) return 'validator';
  if (rule.validator === 'points' && (issue.storyPoints == null || issue.storyPoints === '')) return 'validator';
  if (rule.condition === 'assignee' && issue.assigneeId !== actorId) return 'transition-blocked';
  if (rule.condition === 'role' && rule.role && !rolesOf(ws, project, actorId).includes(rule.role)) return 'transition-blocked';
  if (rule.approval && !(ws?.approvals || []).some((item) => item.issueId === issue.id && item.statusId === statusId && item.state === 'approved')) return 'approval-required';
  return null;
}

function applyStatus(ws, project, issue, statusId, actorId) {
  if (issue.statusId === statusId) return;
  const gate = transitionGate(project, issue, statusId, actorId, ws);
  if (gate) throw new Error(gate);
  assertPerm(ws, project, actorId, 'transition');
  const from = issue.statusId;
  const wasDone = isDoneStatus(project, from);
  const nowDone = isDoneStatus(project, statusId);
  issue.statusId = statusId;
  if (nowDone && !wasDone && !issue.resolutionId) issue.resolutionId = project.resolutions[0]?.id || 'fixed';
  if (!nowDone && wasDone) issue.resolutionId = '';
  pushHistory(issue, actorId, 'status', from, statusId);
  applyRules(project, { kind: 'transition', from, to: statusId }, issue, actorId);
  activity(project, { actorId, issueId: issue.id, kind: 'transition', from, to: statusId });
  notify(ws, project, issue.watchers, { actorId, issueId: issue.id, kind: 'transition', from, to: statusId });
}

export function transitionAllowed(project, from, to) {
  if (!to || from === to) return true;
  if (project.allowAnyTransition !== false) return true;
  return (project.transitions || []).some((item) => item.from === from && item.to === to);
}

export function movesFrom(project, statusId) {
  const named = (project.transitions || []).filter((item) => item.from === statusId);
  if (named.length) return named.map((item) => ({ to: item.to, ko: item.ko, en: item.en }));
  if (project.allowAnyTransition === false) return [];
  return (project.statuses || []).filter((status) => status.id !== statusId).map((status) => ({ to: status.id, ko: status.ko || status.name, en: status.en || status.name }));
}

export function createIssue(ws, projectId, partial, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'create');
  const summary = String(partial.summary || '').trim();
  if (!summary) throw new Error('summary-required');
  if ((partial.typeId || 'task') === 'subtask' && !partial.parentId) throw new Error('parent-required');
  const issue = makeIssue(project, { ...partial, summary }, actorId);
  if (!issue.assigneeId) issue.assigneeId = defaultAssignee(project, issue);
  applyRules(project, { kind: 'created' }, issue, actorId);
  if (isDoneStatus(project, issue.statusId) && !issue.resolutionId) issue.resolutionId = project.resolutions[0]?.id || 'fixed';
  watch(issue, issue.assigneeId);
  watch(issue, actorId);
  activity(project, { actorId, issueId: issue.id, kind: 'created' });
  notify(ws, project, issue.watchers, { actorId, issueId: issue.id, kind: 'created' });
  return issue;
}

export function updateIssue(ws, projectId, issueId, patch, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  const statusId = patch.statusId;
  const entries = Object.entries(patch).filter(([key]) => key !== 'statusId' && EDITABLE.has(key));
  if (entries.length) assertPerm(ws, project, actorId, 'edit');
  for (const [key, value] of entries) {
    if (key === 'assigneeId') assertPerm(ws, project, actorId, 'assign');
    const before = snapshot(issue[key]);
    const after = snapshot(value);
    if (same(before, after)) continue;
    issue[key] = snapshot(value);
    pushHistory(issue, actorId, key, before, issue[key]);
    if (key === 'assigneeId') {
      watch(issue, value);
      activity(project, { actorId, issueId: issue.id, kind: 'assign', userId: value || '' });
      notify(ws, project, [value, ...issue.watchers], { actorId, issueId: issue.id, kind: 'assign', userId: value || '' });
    }
  }
  // Given a component whose lead takes new work, an issue nobody has goes to that lead.
  if (patch.componentIds && !issue.assigneeId) {
    const to = defaultAssignee(project, issue);
    if (to) {
      issue.assigneeId = to;
      pushHistory(issue, actorId, 'assigneeId', '', to);
      watch(issue, to);
      notify(ws, project, [to], { actorId, issueId: issue.id, kind: 'assign', userId: to });
    }
  }
  if (statusId && statusId !== issue.statusId) applyStatus(ws, project, issue, statusId, actorId);
  upgradeQualityIssue(issue);
  return issue;
}

export function setCustomField(ws, projectId, issueId, fieldId, value, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'edit');
  const before = issue.fields[fieldId] ?? '';
  if (same(before, value)) return issue;
  issue.fields[fieldId] = value;
  pushHistory(issue, actorId, `field:${fieldId}`, before, value);
  return issue;
}

/**
 * Adds a comment to an issue, or a reply to one of its comments (replyTo: that comment's id). A reply may itself
 * be answered; the writer of the comment answered hears about it.
 */
export function addComment(ws, projectId, issueId, body, actorId, { replyTo = '' } = {}) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'comment');
  const text = String(body || '').trim();
  if (!text) throw new Error('summary-required');
  const parent = replyTo ? issue.comments.find((item) => item.id === replyTo) : null;
  if (replyTo && !parent) throw new Error('not-found');
  const comment = { id: uid('c'), authorId: actorId, body: text, created: nowIso(), ...(parent ? { parentId: parent.id } : {}) };
  issue.comments.push(comment);
  issue.updated = comment.created;
  watch(issue, actorId);
  const mentioned = ws.users.filter((user) => user.name && text.includes(`@${user.name}`)).map((user) => user.id);
  activity(project, { actorId, issueId: issue.id, kind: 'comment' });
  notify(ws, project, [...issue.watchers, ...mentioned, ...(parent ? [parent.authorId] : [])], { actorId, issueId: issue.id, kind: 'comment' });
  return comment;
}

export function deleteComment(ws, projectId, issueId, commentId, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  const comment = issue.comments.find((item) => item.id === commentId);
  if (!comment) throw new Error('not-found');
  if (comment.authorId !== actorId) assertPerm(ws, project, actorId, 'delete');
  // The replies under it go with it.
  const gone = new Set([commentId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const item of issue.comments) if (item.parentId && gone.has(item.parentId) && !gone.has(item.id)) { gone.add(item.id); grew = true; }
  }
  issue.comments = issue.comments.filter((item) => !gone.has(item.id));
}

export function addWorklog(ws, projectId, issueId, { minutes, comment, started }, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'work');
  const amount = Math.round(Number(minutes));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('summary-required');
  issue.worklogs.push({ id: uid('w'), authorId: actorId, minutes: amount, comment: String(comment || ''), started: started || nowIso() });
  issue.timeSpent = (Number(issue.timeSpent) || 0) + amount;
  if (issue.remainingEstimate != null) issue.remainingEstimate = Math.max(0, Number(issue.remainingEstimate) - amount);
  issue.updated = nowIso();
  activity(project, { actorId, issueId: issue.id, kind: 'worklog', minutes: amount });
  return issue;
}

export function deleteWorklog(ws, projectId, issueId, worklogId, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'work');
  const log = issue.worklogs.find((item) => item.id === worklogId);
  if (!log) throw new Error('not-found');
  if (log.authorId !== actorId) assertPerm(ws, project, actorId, 'delete');
  issue.worklogs = issue.worklogs.filter((item) => item.id !== worklogId);
  issue.timeSpent = Math.max(0, (Number(issue.timeSpent) || 0) - log.minutes);
  if (issue.remainingEstimate != null) issue.remainingEstimate = Number(issue.remainingEstimate) + log.minutes;
}

export function addLink(ws, projectId, fromId, type, toRef, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'edit');
  const from = mustIssue(project, fromId);
  const to = project.issues.find((item) => item.id === toRef || item.key.toLowerCase() === String(toRef || '').trim().toLowerCase());
  if (!to) throw new Error('not-found');
  if (to.id === from.id) throw new Error('self-link');
  if (from.links.some((link) => link.type === type && link.direction === 'out' && link.otherId === to.id)) return;
  // "A blocks B" may not close a loop (B already blocking A, directly or through others).
  if (type === 'blocks' && wouldCycle(project, from.id, to.id)) throw new Error('dependency-cycle');
  const id = uid('l');
  from.links.push({ id, type, direction: 'out', otherId: to.id });
  to.links.push({ id, type, direction: 'in', otherId: from.id });
  activity(project, { actorId, issueId: from.id, kind: 'link', otherKey: to.key });
}

export function removeLink(ws, projectId, issueId, linkId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'edit');
  const issue = mustIssue(project, issueId);
  const link = issue.links.find((item) => item.id === linkId);
  if (!link) return;
  issue.links = issue.links.filter((item) => item.id !== linkId);
  const other = project.issues.find((item) => item.id === link.otherId);
  if (other) other.links = other.links.filter((item) => item.id !== linkId);
}

export function toggleWatch(ws, projectId, issueId, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'browse');
  if (issue.watchers.includes(actorId)) issue.watchers = issue.watchers.filter((id) => id !== actorId);
  else issue.watchers.push(actorId);
  const watching = issue.watchers.includes(actorId);
  setNotice(ws, actorId, 'issue', issue.id, { assign: watching, comment: watching, transition: watching });
}

/** Watch an issue or stop watching it (on: true / false), whatever the person did before. */
export function setWatching(ws, projectId, issueId, actorId, on) {
  const issue = mustIssue(mustProject(ws, projectId), issueId);
  if ((issue.watchers || []).includes(actorId) !== Boolean(on)) toggleWatch(ws, projectId, issueId, actorId);
}

/**
 * Bulk change of the fields the issue list's bar offers besides status, assignee and the lists: issue type,
 * resolution and due date. A sub-task keeps its type, and no issue becomes a sub-task this way (it has no parent).
 * Returns how many issues changed.
 */
export function bulkChange(ws, projectId, ids, field, value, actorId) {
  const project = mustProject(ws, projectId);
  const key = { type: 'typeId', resolution: 'resolutionId', due: 'due' }[field];
  if (!key) throw new Error('field');
  if (field === 'type' && (value === 'subtask' || !byId(project.issueTypes, value))) throw new Error('field');
  let count = 0;
  for (const id of ids) {
    const issue = project.issues.find((item) => item.id === id);
    if (!issue || (field === 'type' && issue.typeId === 'subtask')) continue;
    if ((issue[key] || '') === (value || '')) continue;
    updateIssue(ws, projectId, id, { [key]: value || '' }, actorId);
    count += 1;
  }
  return count;
}

export function addAttachment(ws, projectId, issueId, file, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'attach');
  if ((file.size || 0) > 700_000 || String(file.data || '').length > 1_200_000) throw new Error('attachment-big');
  issue.attachments.push({ id: uid('f'), name: file.name || 'file', mime: file.mime || '', size: file.size || 0, data: file.data || '', created: nowIso() });
  issue.updated = nowIso();
}

export function removeAttachment(ws, projectId, issueId, attachmentId, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'attach');
  issue.attachments = issue.attachments.filter((item) => item.id !== attachmentId);
}

/**
 * Copies an issue. `options`: summary (else "<summary> (2)"), subtasks (copy its sub-tasks under the copy),
 * links (the copy gets the same links to other issues). The copy is always linked as "clones" the source.
 */
export function cloneIssue(ws, projectId, issueId, actorId, options = {}) {
  const project = mustProject(ws, projectId);
  const source = mustIssue(project, issueId);
  const summary = String(options.summary || '').trim() || `${source.summary} (2)`;
  const copy = createIssue(ws, projectId, {
    typeId: source.typeId === 'subtask' ? 'task' : source.typeId,
    summary,
    description: source.description,
    priorityId: source.priorityId,
    assigneeId: source.assigneeId,
    labels: [...source.labels],
    componentIds: [...source.componentIds],
    epicId: source.epicId,
    storyPoints: source.storyPoints,
    originalEstimate: source.originalEstimate,
    remainingEstimate: source.originalEstimate,
    environment: source.environment,
    fields: { ...source.fields },
    sprintId: project.sprints.find((sprint) => sprint.id === source.sprintId && sprint.state !== 'closed') ? source.sprintId : '',
  }, actorId);
  addLink(ws, projectId, copy.id, 'clones', source.id, actorId);
  if (options.subtasks && source.typeId !== 'subtask') {
    for (const child of project.issues.filter((item) => item.parentId === source.id && !item.archived)) {
      createIssue(ws, projectId, {
        typeId: 'subtask', parentId: copy.id, summary: child.summary, description: child.description,
        priorityId: child.priorityId, assigneeId: child.assigneeId, labels: [...(child.labels || [])],
        storyPoints: child.storyPoints, originalEstimate: child.originalEstimate, remainingEstimate: child.originalEstimate,
        sprintId: copy.sprintId,
      }, actorId);
    }
  }
  if (options.links) {
    for (const link of source.links || []) {
      if (link.type === 'clones' || link.otherId === copy.id) continue;
      try {
        if (link.direction === 'out') addLink(ws, projectId, copy.id, link.type, link.otherId, actorId);
        else addLink(ws, projectId, link.otherId, link.type, copy.id, actorId);
      } catch { /* a link that would close a loop is left out */ }
    }
  }
  return copy;
}

export function deleteIssue(ws, projectId, issueId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'delete');
  const issue = mustIssue(project, issueId);
  const ids = new Set([issue.id, ...project.issues.filter((item) => item.parentId === issue.id).map((item) => item.id)]);
  activity(project, { actorId, issueId: issue.id, issueKey: issue.key, kind: 'delete' });
  project.issues = project.issues.filter((item) => !ids.has(item.id));
  for (const item of project.issues) {
    item.links = item.links.filter((link) => !ids.has(link.otherId));
    if (ids.has(item.epicId)) item.epicId = '';
    if (ids.has(item.parentId)) item.parentId = '';
  }
}

export function rankIssues(project, orderedIds) {
  orderedIds.forEach((id, index) => {
    const issue = project.issues.find((item) => item.id === id);
    if (issue) issue.rank = (index + 1) * 10;
  });
}

export function createSprint(ws, projectId, input, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'sprint');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  if (input.start && input.end && Date.parse(input.end) < Date.parse(input.start)) throw new Error('sprint-dates');
  const sprint = {
    id: uid('s'), name, goal: String(input.goal || ''), state: 'future',
    start: input.start || '', end: input.end || '',
    boardId: input.boardId || project.boards.find((board) => board.type === 'scrum')?.id || project.boards[0]?.id || '',
    completedAt: '',
  };
  project.sprints.push(sprint);
  return sprint;
}

export function updateSprint(ws, projectId, sprintId, patch, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'sprint');
  const sprint = project.sprints.find((item) => item.id === sprintId);
  if (!sprint) throw new Error('not-found');
  if (patch.name != null && String(patch.name).trim()) sprint.name = String(patch.name).trim();
  if (patch.goal != null) sprint.goal = String(patch.goal);
  if (patch.start != null) sprint.start = patch.start;
  if (patch.end != null) sprint.end = patch.end;
  if (sprint.start && sprint.end && Date.parse(sprint.end) < Date.parse(sprint.start)) throw new Error('sprint-dates');
  return sprint;
}

export function startSprint(ws, projectId, sprintId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'sprint');
  const sprint = project.sprints.find((item) => item.id === sprintId);
  if (!sprint || sprint.state !== 'future') throw new Error('sprint-state');
  if (!sprint.start || !sprint.end) throw new Error('sprint-dates');
  if (project.sprints.some((item) => item.state === 'active' && item.boardId === sprint.boardId)) throw new Error('sprint-active');
  sprint.state = 'active';
  activity(project, { actorId, kind: 'sprint', state: 'active', sprintId });
  return sprint;
}

export function completeSprint(ws, projectId, sprintId, destination, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'sprint');
  const sprint = project.sprints.find((item) => item.id === sprintId);
  if (!sprint || sprint.state !== 'active') throw new Error('sprint-state');
  const dest = destination && destination !== 'backlog' ? project.sprints.find((item) => item.id === destination) : null;
  if (destination && destination !== 'backlog' && (!dest || dest.state === 'closed')) throw new Error('not-found');
  for (const issue of project.issues) {
    if (issue.sprintId !== sprint.id || isDoneStatus(project, issue.statusId)) continue;
    if (dest) issue.sprintId = dest.id;
    else {
      issue.sprintId = '';
      if (issue.statusId === 'todo') issue.statusId = 'backlog';
    }
  }
  sprint.state = 'closed';
  sprint.completedAt = nowIso();
  activity(project, { actorId, kind: 'sprint', state: 'closed', sprintId });
  return sprint;
}

export function addVersion(ws, projectId, input, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  const version = { id: uid('v'), name, description: String(input.description || ''), released: false, releaseDate: '', startDate: input.startDate || '' };
  project.versions.push(version);
  return version;
}

export function releaseVersion(ws, projectId, versionId, released, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const version = project.versions.find((item) => item.id === versionId);
  if (!version) throw new Error('not-found');
  version.released = Boolean(released);
  version.releaseDate = released ? nowIso() : '';
  activity(project, { actorId, kind: 'release', versionId, name: version.name });
}

export function addComponent(ws, projectId, input, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  const component = { id: uid('c'), name, description: String(input.description || ''), leadId: input.leadId || actorId };
  project.components.push(component);
  return component;
}

/** Changes a component: name, description, lead, and whether its lead gets new issues nobody was given. */
export function updateComponent(ws, projectId, componentId, patch, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const component = project.components.find((item) => item.id === componentId);
  if (!component) throw new Error('not-found');
  if (patch.name != null) {
    const name = String(patch.name).trim();
    if (!name) throw new Error('name-required');
    component.name = name;
  }
  if (patch.description != null) component.description = String(patch.description);
  if (patch.leadId != null) {
    if (patch.leadId && !ws.users.some((user) => user.id === patch.leadId)) throw new Error('not-found');
    component.leadId = patch.leadId;
  }
  if (patch.autoAssign != null) component.autoAssign = Boolean(patch.autoAssign);
  return component;
}

/** Removes a component; its issues simply lose it. */
export function deleteComponent(ws, projectId, componentId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  if (!project.components.some((item) => item.id === componentId)) throw new Error('not-found');
  project.components = project.components.filter((item) => item.id !== componentId);
  for (const issue of project.issues) if ((issue.componentIds || []).includes(componentId)) issue.componentIds = issue.componentIds.filter((id) => id !== componentId);
}

/**
 * Who gets an issue nobody was given: the lead of its first component that assigns automatically, else the
 * project lead when the project says so (project.defaultAssignee 'lead'), else nobody.
 */
export function defaultAssignee(project, issue) {
  for (const id of issue.componentIds || []) {
    const component = (project.components || []).find((item) => item.id === id);
    if (component?.autoAssign && component.leadId) return component.leadId;
  }
  return project.defaultAssignee === 'lead' ? project.leadId || '' : '';
}

const PHOTO_LIMIT = 500_000;

function profileInput(input) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  const photo = String(input.photo || '');
  if (photo) {
    if (!photo.startsWith('data:image/')) throw new Error('photo-invalid');
    if (photo.length > PHOTO_LIMIT) throw new Error('attachment-big');
  }
  return {
    name,
    email: String(input.email || '').trim(),
    phone: String(input.phone || '').trim(),
    jobTitle: String(input.jobTitle || '').trim(),
    team: String(input.team || '').trim(),
    photo,
  };
}

export function addUser(ws, input) {
  const fields = profileInput(input);
  if (fields.email && ws.users.some((user) => String(user.email || '').toLowerCase() === fields.email.toLowerCase())) throw new Error('duplicate-user');
  const user = { id: uid('u'), ...fields, active: true };
  ws.users.push(user);
  return user;
}

export function updateProfile(ws, userId, input, actorId) {
  const user = ws.users.find((item) => item.id === userId);
  if (!user) throw new Error('not-found');
  const actor = ws.users.find((item) => item.id === actorId);
  if (!actor || (actor.id !== user.id && !isWorkspaceAdmin(actor))) throw new Error('permission');
  const fields = profileInput(input);
  if (fields.email && ws.users.some((item) => item.id !== user.id && String(item.email || '').toLowerCase() === fields.email.toLowerCase())) throw new Error('duplicate-user');
  Object.assign(user, fields);
  return user;
}

/**
 * Sets a person's login ID (administrator only). IDs are 2-32 letters, digits, '.', '_' or '-', unique
 * regardless of case. The administrator's own ID can change as well.
 */
export function setLogin(ws, userId, login, actorId) {
  const actor = (ws.users || []).find((item) => item.id === actorId);
  if (!isWorkspaceAdmin(actor)) throw new Error('permission');
  const user = (ws.users || []).find((item) => item.id === userId);
  if (!user) throw new Error('not-found');
  const next = String(login || '').trim();
  if (!/^[A-Za-z0-9._-]{2,32}$/.test(next)) throw new Error('login-invalid');
  // The administrator may change their ID too: being administrator is a mark, not the ID "admin".
  if ((ws.users || []).some((item) => item.id !== user.id && String(item.login || '').toLowerCase() === next.toLowerCase())) throw new Error('duplicate-login');
  user.login = next;
  return user;
}

/** Makes a person an administrator or not (administrators only). At least one active administrator stays. */
export function setAdmin(ws, userId, on, actorId) {
  const actor = (ws.users || []).find((item) => item.id === actorId);
  if (!isWorkspaceAdmin(actor)) throw new Error('permission');
  const user = (ws.users || []).find((item) => item.id === userId);
  if (!user) throw new Error('not-found');
  if (!on && !(ws.users || []).some((item) => item.id !== user.id && isWorkspaceAdmin(item))) throw new Error('admin-required');
  user.admin = Boolean(on);
  return user;
}

export function setUserActive(ws, userId, active) {
  const user = ws.users.find((item) => item.id === userId);
  if (!user) throw new Error('not-found');
  if (!active && ws.users.filter((item) => item.active !== false).length <= 1) throw new Error('permission');
  // The last administrator who can sign in stays able to.
  if (!active && user.admin === true && !ws.users.some((item) => item.id !== user.id && item.admin === true && item.active !== false)) throw new Error('admin-required');
  user.active = Boolean(active);
}

/**
 * Deletes a person (administrator only; not oneself, not the last active administrator). The account is gone —
 * its ID, contact details, photo, memberships and sign-in — so the person cannot sign in. What they wrote
 * (issues, comments, documents, pages) stays, under their name: the record keeps only the name, marked deleted.
 */
export function deleteUser(ws, userId, actorId) {
  const actor = (ws.users || []).find((item) => item.id === actorId);
  if (!isWorkspaceAdmin(actor)) throw new Error('permission');
  const user = (ws.users || []).find((item) => item.id === userId);
  if (!user || user.deleted) throw new Error('not-found');
  if (user.id === actorId) throw new Error('permission');
  if (isWorkspaceAdmin(user) && !(ws.users || []).some((item) => item.id !== user.id && !item.deleted && item.active !== false && isWorkspaceAdmin(item))) throw new Error('admin-required');
  Object.assign(user, { deleted: true, deletedAt: nowIso(), active: false, admin: false, login: '', email: '', phone: '', jobTitle: '', team: '', photo: '', mustChangePassword: false });
  delete user.passwordHash;
  delete user.hasPassword;
  // Memberships go; what the person made stays theirs.
  for (const project of ws.projects || []) {
    project.members = (project.members || []).filter((member) => member.userId !== user.id);
    if (project.leadId === user.id) project.leadId = actorId;
    for (const issue of project.issues || []) issue.watchers = (issue.watchers || []).filter((id) => id !== user.id);
  }
  for (const team of ws.teams || []) {
    team.members = (team.members || []).filter((member) => member.userId !== user.id);
    if (team.leadId === user.id) team.leadId = actorId;
  }
  for (const page of ws.articles || []) page.watchers = (page.watchers || []).filter((id) => id !== user.id);
  if (Array.isArray(ws.notices)) ws.notices = ws.notices.filter((item) => item.userId !== user.id);
  return user;
}

export function setMember(ws, projectId, userId, role, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  if (!ws.users.some((user) => user.id === userId)) throw new Error('not-found');
  project.members = project.members.filter((member) => member.userId !== userId);
  if (role) {
    if (!ROLES.some((item) => item.id === role)) throw new Error('not-found');
    project.members.push({ userId, role });
  }
}

export function addGroup(ws, name, actorId, projectId) {
  if (projectId) assertPerm(ws, mustProject(ws, projectId), actorId, 'admin');
  const label = String(name || '').trim();
  if (!label) throw new Error('name-required');
  const group = { id: uid('g'), name: label, userIds: [] };
  ws.groups.push(group);
  return group;
}

export function toggleGroupUser(ws, groupId, userId) {
  const group = ws.groups.find((item) => item.id === groupId);
  if (!group) throw new Error('not-found');
  group.userIds = group.userIds || [];
  if (group.userIds.includes(userId)) group.userIds = group.userIds.filter((id) => id !== userId);
  else group.userIds.push(userId);
}

export function saveFilter(ws, projectId, { name, conditions, shared = false }, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'browse');
  const label = String(name || '').trim();
  if (!label) throw new Error('name-required');
  const filter = { id: uid('f'), ko: label, en: label, conditions: cleanFilter(conditions), ownerId: actorId, shared: Boolean(shared) };
  project.filters.push(filter);
  return filter;
}

/**
 * The saved filters a person sees: shared ones, their own, and the project's built-in ones. A filter saved
 * before filters could be private (no `shared`) counts as shared.
 */
export function visibleFilters(project, userId) {
  return (project?.filters || []).filter((filter) => filter.shared !== false || !filter.ownerId || filter.ownerId === userId);
}

function mustOwnFilter(ws, project, filterId, actorId) {
  const filter = (project.filters || []).find((item) => item.id === filterId);
  if (!filter) throw new Error('not-found');
  if (filter.ownerId !== actorId) assertPerm(ws, project, actorId, 'admin');
  return filter;
}

/** The owner (or a project administrator) renames a filter, changes its conditions, or shares it or not. */
export function updateFilter(ws, projectId, filterId, patch, actorId) {
  const project = mustProject(ws, projectId);
  const filter = mustOwnFilter(ws, project, filterId, actorId);
  if (patch.name != null) {
    const label = String(patch.name).trim();
    if (!label) throw new Error('name-required');
    filter.ko = label;
    filter.en = label;
  }
  if (patch.conditions != null) filter.conditions = cleanFilter(patch.conditions);
  if (patch.shared != null) filter.shared = Boolean(patch.shared);
  return filter;
}

export function deleteFilter(ws, projectId, filterId, actorId) {
  const project = mustProject(ws, projectId);
  const filter = project.filters.find((item) => item.id === filterId);
  if (!filter) return;
  if (filter.ownerId && filter.ownerId !== actorId) assertPerm(ws, project, actorId, 'admin');
  project.filters = project.filters.filter((item) => item.id !== filterId);
}

/** How a board colours its cards: a stripe by priority, issue type, assignee or epic ('none': no stripe). */
export const CARD_COLOR_MODES = ['none', 'priority', 'type', 'assignee', 'epic'];
const CARD_PALETTE = ['#3a6cf0', '#e5484d', '#30a46c', '#f59e0b', '#7c3aed', '#0ea5e9', '#db2777', '#0f766e', '#ea580c', '#64748b'];

function paletteColor(id) {
  let hash = 0;
  for (const ch of String(id)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return CARD_PALETTE[hash % CARD_PALETTE.length];
}

/** A project administrator picks the board's card colours; everyone on the board sees them. */
export function setBoardCardColor(ws, projectId, boardId, mode, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const board = (project.boards || []).find((item) => item.id === boardId);
  if (!board) throw new Error('not-found');
  board.cardColor = CARD_COLOR_MODES.includes(mode) ? mode : 'none';
  return board;
}

/** The stripe colour of one card on a board coloured by `mode`, or '' for none. */
export function cardColorOf(ws, project, issue, mode) {
  if (mode === 'priority') return byId(project.priorities, issue.priorityId)?.color || '';
  if (mode === 'type') return byId(project.issueTypes, issue.typeId)?.color || '';
  if (mode === 'assignee') return issue.assigneeId ? paletteColor(issue.assigneeId) : '';
  if (mode === 'epic') return issue.epicId ? (byId(project.issues, issue.epicId)?.color || paletteColor(issue.epicId)) : '';
  return '';
}

/** A new gadget of a known kind; a filter-results gadget names one of the saved filters in `filters`. */
function makeGadget(type, filterId, filters) {
  if (!GADGETS.some((item) => item.id === type)) throw new Error('not-found');
  if (type !== 'filter') return { id: uid('g'), type };
  if (!(filters || []).some((item) => item.id === filterId)) throw new Error('not-found');
  return { id: uid('g'), type, filterId };
}

/** Adds a gadget to the project's dashboard, the one everybody in the project sees. */
export function addGadget(project, type, filterId = '') {
  project.dashboard.push(makeGadget(type, filterId, project.filters));
}

export function removeGadget(project, gadgetId) {
  project.dashboard = project.dashboard.filter((item) => item.id !== gadgetId);
}

/**
 * A person's own dashboard for one project (ws.dashboards: { id, userId, projectId, gadgets }), or null before
 * the first gadget. Only its owner sees it (the data service hides the others'); its filter gadgets may use the
 * owner's private filters.
 */
export function myDashboard(ws, projectId, userId) {
  return (ws.dashboards || []).find((item) => item.userId === userId && item.projectId === projectId) || null;
}

export function addMyGadget(ws, projectId, userId, type, filterId = '') {
  const project = mustProject(ws, projectId);
  if (!userId) throw new Error('permission');
  const gadget = makeGadget(type, filterId, visibleFilters(project, userId));
  ws.dashboards = Array.isArray(ws.dashboards) ? ws.dashboards : [];
  let board = myDashboard(ws, projectId, userId);
  if (!board) { board = { id: uid('db'), userId, projectId, gadgets: [] }; ws.dashboards.push(board); }
  board.gadgets.push(gadget);
  return gadget;
}

export function removeMyGadget(ws, projectId, userId, gadgetId) {
  const board = myDashboard(ws, projectId, userId);
  if (board) board.gadgets = board.gadgets.filter((item) => item.id !== gadgetId);
}

export function addStatus(ws, projectId, input, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  const category = ['new', 'indeterminate', 'done'].includes(input.category) ? input.category : 'new';
  const status = { id: uid('st'), ko: name, en: name, category, color: input.color || '#3a6cf0' };
  project.statuses.push(status);
  return status;
}

export function removeStatus(ws, projectId, statusId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  if (project.issues.some((issue) => issue.statusId === statusId)) throw new Error('status-used');
  project.statuses = project.statuses.filter((status) => status.id !== statusId);
  project.transitions = project.transitions.filter((item) => item.from !== statusId && item.to !== statusId);
  for (const board of project.boards) board.columns = board.columns.filter((column) => column.statusId !== statusId);
}

export function addTransition(ws, projectId, input, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const name = String(input.name || '').trim();
  if (!name || !input.from || !input.to) throw new Error('name-required');
  project.transitions.push({
    id: uid('t'), from: input.from, to: input.to, ko: name, en: name,
    condition: ['assignee', 'role'].includes(input.condition) ? input.condition : '',
    role: input.role || '',
    validator: ['assignee', 'points'].includes(input.validator) ? input.validator : '',
    approval: Boolean(input.approval),
    approverId: input.approverId || '',
  });
}

export function removeTransition(ws, projectId, transitionId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  project.transitions = project.transitions.filter((item) => item.id !== transitionId);
}

export function addColumn(ws, projectId, boardId, statusId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const board = project.boards.find((item) => item.id === boardId);
  if (!board || board.columns.some((column) => column.statusId === statusId)) return;
  board.columns.push({ id: uid('c'), statusId, wip: null });
}

export function setColumnWip(ws, projectId, boardId, columnId, wip, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const column = project.boards.find((item) => item.id === boardId)?.columns.find((item) => item.id === columnId);
  if (column) column.wip = wip == null || wip === '' ? null : Math.max(0, Number(wip) || 0);
}

export function addField(ws, projectId, input, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  const type = ['text', 'number', 'select', 'date', 'user'].includes(input.type) ? input.type : 'text';
  const options = type === 'select' ? String(input.options || '').split(/[,，]/).map((item) => item.trim()).filter(Boolean) : [];
  const field = { id: uid('cf'), ko: name, en: name, name, type, options };
  project.fields.push(field);
  return field;
}

export function removeField(ws, projectId, fieldId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  project.fields = project.fields.filter((field) => field.id !== fieldId);
}

export function addRule(ws, projectId, input, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const name = String(input.name || '').trim() || (input.then || 'rule');
  project.rules.push({
    id: uid('r'), ko: name, en: name, enabled: true,
    when: input.when === 'transition' ? 'transition' : 'created',
    typeId: input.typeId || '', statusId: input.statusId || '',
    then: ['assign', 'priority', 'label', 'watch'].includes(input.then) ? input.then : 'watch',
    userId: input.userId || '', priorityId: input.priorityId || '', label: input.label || '',
  });
}

export function deleteRule(ws, projectId, ruleId, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  project.rules = project.rules.filter((rule) => rule.id !== ruleId);
}

export function markRead(project, notificationId, userId) {
  const item = project.notifications.find((entry) => entry.id === notificationId && entry.userId === userId);
  if (item) item.read = true;
}

export function markAllRead(project, userId) {
  for (const item of project.notifications) if (item.userId === userId) item.read = true;
}

export function workspaceDocument(ws) {
  return { ...clone(ws), format: 'myworkspace', version: 1, kind: 'workspace' };
}

export function projectDocument(ws, projectId) {
  const project = mustProject(ws, projectId);
  const ids = new Set([project.leadId, ...project.members.map((member) => member.userId)]);
  for (const issue of project.issues) {
    ids.add(issue.assigneeId);
    ids.add(issue.reporterId);
    for (const watcher of issue.watchers || []) ids.add(watcher);
  }
  return {
    format: 'myworkspace', version: 1, kind: 'project',
    users: ws.users.filter((user) => ids.has(user.id)),
    groups: clone(ws.groups),
    project: clone(project),
  };
}

export function readDocument(data) {
  // 'myworkforce' is the format name files saved under the program's earlier name carry.
  if (!data || !['myworkspace', 'myworkforce'].includes(data.format)) throw new Error('file-invalid');
  if (data.kind === 'project') {
    if (!data.project) throw new Error('file-invalid');
    return { mode: 'project', users: data.users || [], groups: data.groups || [], project: data.project };
  }
  if (!Array.isArray(data.projects) || !Array.isArray(data.users)) throw new Error('file-invalid');
  return { mode: 'workspace', workspace: data };
}

export function mergeProject(ws, project, users = [], groups = []) {
  upgradeProject(project);
  for (const user of users) if (!ws.users.some((item) => item.id === user.id)) ws.users.push(user);
  for (const group of groups) if (!ws.groups.some((item) => item.id === group.id)) ws.groups.push(group);
  const index = ws.projects.findIndex((item) => item.id === project.id);
  if (index >= 0) ws.projects[index] = project;
  else ws.projects.push(project);
  ws.activeProjectId = project.id;
}

export const findProject = (ws, id) => ws.projects.find((project) => project.id === id) || null;
export const findIssue = (project, id) => project?.issues.find((issue) => issue.id === id || issue.key === id) || null;
export const findUser = (ws, id) => ws.users.find((user) => user.id === id) || null;

/** A vote for an issue (anyone who may see it, except its reporter); voting again takes it back. */
export function toggleVote(ws, projectId, issueId, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'browse');
  if (issue.reporterId && issue.reporterId === actorId) throw new Error('vote-own');
  issue.votes = Array.isArray(issue.votes) ? issue.votes : [];
  if (issue.votes.includes(actorId)) issue.votes = issue.votes.filter((id) => id !== actorId);
  else issue.votes.push(actorId);
  return issue.votes.includes(actorId);
}

/** Flags an issue as held up (an impediment) or takes the flag off; boards and lists mark a flagged issue. */
export function toggleFlag(ws, projectId, issueId, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'edit');
  const next = !issue.flagged;
  issue.history = Array.isArray(issue.history) ? issue.history : [];
  pushHistory(issue, actorId, 'flagged', Boolean(issue.flagged), next);
  issue.flagged = next;
  return next;
}

/**
 * Moves an issue (with its sub-tasks) to another project: it gets the next key there (the old key is kept in
 * oldKeys), the same status, type and priority when the project has them (else the nearest), and leaves behind
 * what belongs to the old project (sprint, versions, components, epic, custom fields).
 */
export function moveIssue(ws, fromProjectId, issueId, toProjectId, actorId) {
  const from = mustProject(ws, fromProjectId);
  const to = mustProject(ws, toProjectId);
  if (from.id === to.id) throw new Error('same-project');
  const issue = mustIssue(from, issueId);
  if (issue.typeId === 'subtask') throw new Error('move-subtask');
  assertPerm(ws, from, actorId, 'edit');
  assertPerm(ws, to, actorId, 'create');
  const family = [issue, ...from.issues.filter((item) => item.parentId === issue.id)];
  const moving = new Set(family.map((item) => item.id));
  const nameOfStatus = (status) => String(status?.en || status?.name || status?.ko || '').toLowerCase();
  const statusFor = (statusId) => {
    if (to.statuses.some((status) => status.id === statusId)) return statusId;
    const old = from.statuses.find((status) => status.id === statusId);
    return (to.statuses.find((status) => nameOfStatus(status) === nameOfStatus(old))
      || to.statuses.find((status) => status.category === old?.category)
      || to.statuses[0])?.id || statusId;
  };
  const fieldIds = new Set((to.fields || []).map((field) => field.id));
  for (const item of family) {
    const oldKey = item.key;
    to.seq = (to.seq || 0) + 1;
    item.key = `${to.key}-${to.seq}`;
    item.oldKeys = [...(item.oldKeys || []), oldKey];
    item.statusId = statusFor(item.statusId);
    if (!(to.issueTypes || []).some((type) => type.id === item.typeId)) item.typeId = item.typeId === 'subtask' ? 'subtask' : 'task';
    if (!(to.priorities || []).some((priority) => priority.id === item.priorityId)) item.priorityId = (to.priorities || []).find((priority) => priority.id === 'medium')?.id || to.priorities?.[0]?.id || item.priorityId;
    if (item.resolutionId && !(to.resolutions || []).some((resolution) => resolution.id === item.resolutionId)) item.resolutionId = to.resolutions?.[0]?.id || '';
    item.sprintId = '';
    item.fixVersionIds = [];
    item.affectsVersionIds = [];
    item.componentIds = [];
    if (item.epicId && !moving.has(item.epicId)) item.epicId = '';
    item.fields = Object.fromEntries(Object.entries(item.fields || {}).filter(([id]) => fieldIds.has(id)));
    pushHistory(item, actorId, 'project', `${from.key} (${oldKey})`, `${to.key} (${item.key})`);
  }
  from.issues = from.issues.filter((item) => !moving.has(item.id));
  // What stays behind no longer points at the epic that left.
  for (const item of from.issues) if (moving.has(item.epicId)) item.epicId = '';
  to.issues.push(...family);
  activity(from, { actorId, issueId: issue.id, issueKey: issue.oldKeys.at(-1), kind: 'move', to: to.key });
  activity(to, { actorId, issueId: issue.id, kind: 'move', from: from.key });
  return issue;
}

export function activeSprint(project, boardId) {
  return project?.sprints.find((sprint) => sprint.boardId === boardId && sprint.state === 'active')
    || project?.sprints.find((sprint) => sprint.state === 'active')
    || null;
}

// ── Web links, work log changes and comment reactions ──

/** A web address an issue points to (a design, a log, a ticket elsewhere): issue.webLinks [{ id, url, title, by, at }]. */
export function addWebLink(ws, projectId, issueId, { url, title }, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'edit');
  const address = String(url || '').trim();
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(address)) throw new Error('url-invalid');
  issue.webLinks = Array.isArray(issue.webLinks) ? issue.webLinks : [];
  if (issue.webLinks.some((link) => link.url === address)) return issue.webLinks.find((link) => link.url === address);
  const link = { id: uid('wl'), url: address, title: String(title || '').trim(), by: actorId, at: nowIso() };
  issue.webLinks.push(link);
  pushHistory(issue, actorId, 'webLink', '', address);
  issue.updated = link.at;
  return link;
}

export function removeWebLink(ws, projectId, issueId, linkId, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'edit');
  const link = (issue.webLinks || []).find((item) => item.id === linkId);
  if (!link) throw new Error('not-found');
  issue.webLinks = issue.webLinks.filter((item) => item.id !== linkId);
  pushHistory(issue, actorId, 'webLink', link.url, '');
  issue.updated = nowIso();
}

/**
 * Changes a work log: how long, when, and its note. The writer changes their own; changing someone else's
 * needs the right to delete. Time spent and the remaining estimate move by the difference.
 */
export function updateWorklog(ws, projectId, issueId, worklogId, { minutes, comment, started }, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'work');
  const log = issue.worklogs.find((item) => item.id === worklogId);
  if (!log) throw new Error('not-found');
  if (log.authorId !== actorId) assertPerm(ws, project, actorId, 'delete');
  const amount = minutes == null ? log.minutes : Math.round(Number(minutes));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('summary-required');
  const change = amount - log.minutes;
  log.minutes = amount;
  if (comment != null) log.comment = String(comment);
  if (started) {
    const at = Date.parse(started);
    if (Number.isNaN(at)) throw new Error('date-invalid');
    log.started = new Date(at).toISOString();
  }
  issue.timeSpent = Math.max(0, (Number(issue.timeSpent) || 0) + change);
  if (issue.remainingEstimate != null) issue.remainingEstimate = Math.max(0, Number(issue.remainingEstimate) - change);
  issue.updated = nowIso();
  return log;
}

/** Turns one person's reaction to an issue comment on or off (reactions.js). Needs the right to comment. */
export function reactToComment(ws, projectId, issueId, commentId, emoji, actorId) {
  const project = mustProject(ws, projectId);
  const issue = mustIssue(project, issueId);
  assertPerm(ws, project, actorId, 'comment');
  const comment = issue.comments.find((item) => item.id === commentId);
  if (!comment) throw new Error('not-found');
  return toggleReactionOn(comment, emoji, actorId);
}

/** The labels a project uses, with how many issues carry each, most used first. */
export function projectLabels(project) {
  const counts = new Map();
  for (const issue of project?.issues || []) for (const label of issue.labels || []) counts.set(label, (counts.get(label) || 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Renames a label on every issue of the project (merging it into another when that name is taken), or takes it
 * off every issue when the new name is empty. Needs the project's administrator. Returns how many issues changed.
 */
export function renameLabel(ws, projectId, from, to, actorId) {
  const project = mustProject(ws, projectId);
  assertPerm(ws, project, actorId, 'admin');
  const old = String(from || '').trim();
  const name = String(to || '').trim().replace(/\s+/g, '-');
  if (!old) throw new Error('name-required');
  if (name === old) return 0;
  let count = 0;
  for (const issue of project.issues || []) {
    if (!(issue.labels || []).includes(old)) continue;
    const before = [...issue.labels];
    const next = issue.labels.filter((label) => label !== old);
    if (name && !next.includes(name)) next.splice(before.indexOf(old), 0, name);
    issue.labels = next;
    pushHistory(issue, actorId, 'labels', before, [...next]);
    count += 1;
  }
  return count;
}
