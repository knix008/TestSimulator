// Files on the parts of a project: an issue, one comment of an issue, a schedule task, a sprint and a release.
// Each part keeps its files in its own `attachments` list (the same shape as page and document files:
// { id, name, mime, size, data (a data: URL), created, authorId }), so search, download and the file menu treat
// them alike. A target is named by a reference { kind, projectId, id, issueId? } — `issueId` only for a comment.
import { allowed } from './permissions.js';
import { ensureSchedule } from './schedule.js';
import { nowIso, uid } from './util.js';

/** The largest file kept in the workspace (bytes), and the largest data: URL that carries it. */
export const FILE_LIMIT = 700_000;
const DATA_LIMIT = 1_200_000;

export const ATTACH_KINDS = ['issue', 'comment', 'task', 'sprint', 'version'];

/** The object that holds the files of `ref`, with its project; throws 'not-found'. */
export function attachTarget(ws, ref) {
  const project = (ws.projects || []).find((item) => item.id === ref?.projectId);
  if (!project || !ATTACH_KINDS.includes(ref.kind)) throw new Error('not-found');
  let owner = null;
  if (ref.kind === 'issue') owner = (project.issues || []).find((item) => item.id === ref.id);
  if (ref.kind === 'comment') owner = (project.issues || []).find((item) => item.id === ref.issueId)?.comments?.find((item) => item.id === ref.id);
  if (ref.kind === 'task') owner = ensureSchedule(project).tasks.find((item) => item.id === ref.id);
  if (ref.kind === 'sprint') owner = (project.sprints || []).find((item) => item.id === ref.id);
  if (ref.kind === 'version') owner = (project.versions || []).find((item) => item.id === ref.id);
  if (!owner) throw new Error('not-found');
  if (!Array.isArray(owner.attachments)) owner.attachments = [];
  return { project, owner };
}

/** The files of `ref` (an empty list when it is gone). */
export function filesOf(ws, ref) {
  try { return attachTarget(ws, ref).owner.attachments; } catch { return []; }
}

/**
 * May this person add or remove files here? Anyone with the project's attach right; a comment's files only its
 * author (or someone who may delete in the project).
 */
export function mayAttach(ws, ref, actorId) {
  let found;
  try { found = attachTarget(ws, ref); } catch { return false; }
  if (!allowed(ws, found.project, actorId, 'attach')) return false;
  if (ref.kind === 'comment') return found.owner.authorId === actorId || allowed(ws, found.project, actorId, 'delete');
  return true;
}

/** Adds the files ({ name, mime, size, data }) to `ref`; returns the stored entries. Too big a file: 'attachment-big'. */
export function attachFiles(ws, ref, files, actorId) {
  const { owner } = attachTarget(ws, ref);
  if (!mayAttach(ws, ref, actorId)) throw new Error('permission');
  const list = [...(files || [])];
  if (list.some((file) => (file.size || 0) > FILE_LIMIT || String(file.data || '').length > DATA_LIMIT)) throw new Error('attachment-big');
  const at = nowIso();
  const added = list.map((file) => ({ id: uid('f'), name: String(file.name || 'file'), mime: String(file.mime || ''), size: Number(file.size) || 0, data: String(file.data || ''), created: at, authorId: actorId }));
  owner.attachments.push(...added);
  if (ref.kind === 'issue') owner.updated = at;
  return added;
}

/** Removes one file from `ref`. */
export function removeFile(ws, ref, fileId, actorId) {
  const { owner } = attachTarget(ws, ref);
  if (!mayAttach(ws, ref, actorId)) throw new Error('permission');
  owner.attachments = owner.attachments.filter((item) => item.id !== fileId);
  if (ref.kind === 'issue') owner.updated = nowIso();
}

/** Every file of a project's parts, for looking a file up by its id. */
export function projectFiles(project) {
  const issues = project.issues || [];
  return [
    ...issues.flatMap((issue) => issue.attachments || []),
    ...issues.flatMap((issue) => (issue.comments || []).flatMap((comment) => comment.attachments || [])),
    ...(project.schedule?.tasks || []).flatMap((task) => task.attachments || []),
    ...(project.sprints || []).flatMap((sprint) => sprint.attachments || []),
    ...(project.versions || []).flatMap((version) => version.attachments || []),
    ...(project.files || []),
  ];
}
