// Documents and pages are managed on their own (Documents, and the page workspaces); a project does not own them.
// A project, or one of its issues, keeps links to them and may hold files of its own:
//
//   project.docLinks / issue.docLinks   [{ id, kind: 'doc' | 'page' | 'space', refId, by, at }]
//   project.files                       [{ id, name, mime, size, data, by, created }]
//
// A link points at the original (never a copy). Linking a team document, page or workspace to a project lets
// that project's people read it; a private document stays its author's alone, linked or not.
import { allowed, participatesIn } from './permissions.js';
import { nowIso, uid } from './util.js';

export const LINK_KINDS = ['doc', 'page', 'space'];

const FILE_LIMIT = 700_000;

function listOf(owner, key) {
  if (!Array.isArray(owner[key])) owner[key] = [];
  return owner[key];
}

/** The project's own links (issue: false) or one issue's. */
export function linksOf(owner) {
  return Array.isArray(owner?.docLinks) ? owner.docLinks : [];
}

/** Projects that link this document, page or workspace, directly or through one of their issues. */
export function linkingProjects(ws, kind, refId) {
  return (ws?.projects || []).filter((project) => linksOf(project).some((link) => link.kind === kind && link.refId === refId)
    || (project.issues || []).some((issue) => linksOf(issue).some((link) => link.kind === kind && link.refId === refId)));
}

/** True when a project this person takes part in links the item. */
export function readableThroughProject(ws, kind, refId, userId) {
  if (!userId) return false;
  return linkingProjects(ws, kind, refId).some((project) => participatesIn(ws, project, userId));
}

function mustProject(ws, projectId) {
  const project = (ws.projects || []).find((item) => item.id === projectId);
  if (!project) throw new Error('not-found');
  return project;
}

function ownerOf(project, issueId) {
  if (!issueId) return project;
  const issue = (project.issues || []).find((item) => item.id === issueId);
  if (!issue) throw new Error('not-found');
  return issue;
}

function target(ws, kind, refId) {
  if (kind === 'doc') return (ws.documents || []).find((item) => item.id === refId) || null;
  if (kind === 'page') return (ws.articles || []).find((item) => item.id === refId && !item.trashed) || null;
  if (kind === 'space') return (ws.spaces || []).find((item) => item.id === refId) || null;
  return null;
}

/**
 * Links a document, page or workspace to a project (or to one of its issues). The person needs Edit in the
 * project and must be able to open what they link. A second link to the same item is not made.
 */
export function linkToProject(ws, projectId, { kind, refId, issueId = '' }, actorId, canOpen = () => true) {
  const project = mustProject(ws, projectId);
  if (!allowed(ws, project, actorId, 'edit')) throw new Error('permission');
  if (!LINK_KINDS.includes(kind)) throw new Error('not-found');
  const item = target(ws, kind, refId);
  if (!item || !canOpen(kind, item)) throw new Error('not-found');
  const owner = ownerOf(project, issueId);
  const links = listOf(owner, 'docLinks');
  const known = links.find((link) => link.kind === kind && link.refId === refId);
  if (known) return known;
  const link = { id: uid('dl'), kind, refId, by: actorId || '', at: nowIso() };
  links.push(link);
  return link;
}

export function unlinkFromProject(ws, projectId, linkId, actorId, issueId = '') {
  const project = mustProject(ws, projectId);
  if (!allowed(ws, project, actorId, 'edit')) throw new Error('permission');
  const owner = ownerOf(project, issueId);
  owner.docLinks = linksOf(owner).filter((link) => link.id !== linkId);
}

/** A file kept by the project itself (a contract, a drawing, a spreadsheet …). */
export function attachProjectFile(ws, projectId, file, actorId) {
  const project = mustProject(ws, projectId);
  if (!allowed(ws, project, actorId, 'attach')) throw new Error('permission');
  if ((file.size || 0) > FILE_LIMIT || String(file.data || '').length > 1_200_000) throw new Error('attachment-big');
  const item = { id: uid('f'), name: file.name || 'file', mime: file.mime || '', size: file.size || 0, data: file.data || '', by: actorId || '', created: nowIso() };
  listOf(project, 'files').push(item);
  return item;
}

export function removeProjectFile(ws, projectId, fileId, actorId) {
  const project = mustProject(ws, projectId);
  const file = (project.files || []).find((item) => item.id === fileId);
  if (!file) throw new Error('not-found');
  // The person who added it, or someone who may delete in the project.
  if (file.by !== actorId && !allowed(ws, project, actorId, 'delete')) throw new Error('permission');
  project.files = project.files.filter((item) => item.id !== fileId);
}

/** What a link shows: the item's title and whether it still exists. */
export function describeLink(ws, link) {
  const item = target(ws, link.kind, link.refId);
  if (!item) return { ...link, missing: true, title: '' };
  if (link.kind === 'space') return { ...link, title: item.name || item.key || '', item };
  return { ...link, title: item.title || '', item };
}

/**
 * Older workspaces let a project own pages and documents. They move out of the project:
 *  - a project's workspace becomes its team's (or the company's) and the project keeps a link to it;
 *  - a document shared with "the project" is shared with the project's team, and the project links it;
 *  - a document's issue key becomes a link on that issue.
 */
export function separateFromProjects(ws) {
  const projects = ws.projects || [];
  const projectOf = (id) => projects.find((item) => item.id === id) || null;
  const addLink = (owner, kind, refId, by = '') => {
    const links = listOf(owner, 'docLinks');
    if (!links.some((link) => link.kind === kind && link.refId === refId)) links.push({ id: uid('dl'), kind, refId, by, at: nowIso() });
  };
  for (const project of projects) {
    project.files = Array.isArray(project.files) ? project.files : [];
    project.docLinks = Array.isArray(project.docLinks) ? project.docLinks : [];
  }
  for (const space of ws.spaces || []) {
    if (space.scope !== 'project') {
      if (space.projectId) space.projectId = '';
      continue;
    }
    const project = projectOf(space.projectId);
    const teamId = project?.teamId && (ws.teams || []).some((team) => team.id === project.teamId) ? project.teamId : '';
    Object.assign(space, { scope: teamId ? 'team' : 'company', teamId, projectId: '' });
    if (project) addLink(project, 'space', space.id, space.authorId || '');
  }
  for (const page of ws.articles || []) if (page.projectId) page.projectId = '';
  for (const doc of ws.documents || []) {
    if (doc.visibility === 'workspace') doc.visibility = 'company';
    const project = projectOf(doc.projectId);
    if (doc.visibility === 'project') {
      const teamId = project?.teamId && (ws.teams || []).some((team) => team.id === project.teamId) ? project.teamId : '';
      doc.visibility = teamId ? 'team' : 'company';
      doc.teamId = teamId;
    }
    if (!['private', 'team', 'company'].includes(doc.visibility)) doc.visibility = 'private';
    doc.teamId = doc.visibility === 'team' ? (doc.teamId || '') : '';
    // A private document was only stamped with the project it was written in: it stays unlinked.
    if (project && doc.visibility !== 'private') addLink(project, 'doc', doc.id, doc.authorId || '');
    const key = String(doc.issueKey || '').trim().toUpperCase();
    if (key) {
      for (const host of projects) {
        const issue = (host.issues || []).find((item) => item.key === key);
        if (issue) { addLink(issue, 'doc', doc.id, doc.authorId || ''); break; }
      }
    }
    delete doc.projectId;
    delete doc.issueKey;
  }
  return ws;
}

