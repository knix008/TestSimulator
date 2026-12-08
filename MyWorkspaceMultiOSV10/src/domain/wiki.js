import { toggleReactionOn } from './reactions.js';
import { writingEmbed, writingExport } from './markdown.js';
import { deliver, inboxPush, setNotice } from './notices.js';
import { canSeeSpace, companySpace, teamSpace } from './teams.js';
import { linkingProjects, readableThroughProject } from './links.js';
import { SPACE_TEMPLATES, spaceTemplateById, templateBody, templateById } from './page-templates.js';
import { addProp, addRecord, ensureDatabase } from './database.js';
import { nowIso, uid } from './util.js';

function projectOf(ws, projectId) {
  return (ws.projects || []).find((item) => item.id === projectId) || null;
}

/**
 * Where a page goes when no workspace is named: pages are not a project's, so a page written from a project
 * goes to the project's team workspace (or the company's) and the project keeps a link to it.
 */
function homeSpace(ws, projectId) {
  const project = projectOf(ws, projectId);
  const team = project?.teamId ? (ws.teams || []).find((item) => item.id === project.teamId) : null;
  return team ? teamSpace(ws, team) : companySpace(ws);
}

/** A page's cover: one of these colour bands, or "file:ID" for one of the page's own pictures. */
export const PAGE_COVERS = {
  dawn: 'linear-gradient(120deg, #ff9a8b 0%, #ff6a88 55%, #ff99ac 100%)',
  ocean: 'linear-gradient(120deg, #2193b0 0%, #6dd5ed 100%)',
  forest: 'linear-gradient(120deg, #134e5e 0%, #71b280 100%)',
  dusk: 'linear-gradient(120deg, #41295a 0%, #2f0743 100%)',
  sand: 'linear-gradient(120deg, #f6d365 0%, #fda085 100%)',
  mint: 'linear-gradient(120deg, #a8edea 0%, #fed6e3 100%)',
  sky: 'linear-gradient(120deg, #89f7fe 0%, #66a6ff 100%)',
  slate: 'linear-gradient(120deg, #434343 0%, #8e9eab 100%)',
  lilac: 'linear-gradient(120deg, #c471f5 0%, #fa71cd 100%)',
  lime: 'linear-gradient(120deg, #d4fc79 0%, #96e6a1 100%)',
  ember: 'linear-gradient(120deg, #f12711 0%, #f5af19 100%)',
  paper: 'linear-gradient(120deg, #fdfbfb 0%, #ebedee 100%)',
};

/** A page icon: one emoji or a few letters, no markup. */
export function cleanIcon(value) {
  const text = String(value || '').replace(/[<>"'&\\\n\r\t]/g, '').trim();
  if (!text) return '';
  const parts = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter().segment(text)].map((part) => part.segment) : [...text];
  return parts.slice(0, 2).join('').slice(0, 16);
}

/** A page cover: a known colour band, a picture of its own ("file:ID"), or none. */
export function cleanCover(value, page = null) {
  const text = String(value || '').trim();
  if (Object.hasOwn(PAGE_COVERS, text)) return text;
  const file = /^file:([A-Za-z0-9_-]+)$/.exec(text);
  if (file && (!page || (page.attachments || []).some((item) => item.id === file[1] && /^image\//.test(item.mime || '')))) return text;
  return '';
}

function normalize(page) {
  page.parentId = page.parentId || '';
  page.spaceId = page.spaceId || '';
  page.labels = Array.isArray(page.labels) ? page.labels : [];
  page.comments = Array.isArray(page.comments) ? page.comments : [];
  page.watchers = Array.isArray(page.watchers) ? page.watchers : [];
  page.versions = Array.isArray(page.versions) ? page.versions : [];
  page.kind = ['blog', 'board', 'table'].includes(page.kind) ? page.kind : 'page';
  page.restricted = Boolean(page.restricted);
  page.status = ['draft', 'review', 'current'].includes(page.status) ? page.status : 'current';
  page.trashed = Boolean(page.trashed);
  page.likes = Array.isArray(page.likes) ? page.likes : [];
  page.attachments = Array.isArray(page.attachments) ? page.attachments : [];
  page.editors = Array.isArray(page.editors) ? page.editors : [];
  page.readers = Array.isArray(page.readers) ? page.readers : [];
  page.views = Number(page.views) || 0;
  page.viewers = page.viewers && typeof page.viewers === 'object' && !Array.isArray(page.viewers) ? page.viewers : {};
  page.shareToken = page.shareToken || '';
  page.editorId = page.editorId || '';
  page.editorAt = page.editorAt || '';
  page.shapes = Array.isArray(page.shapes) ? page.shapes : [];
  page.icon = cleanIcon(page.icon);
  page.cover = cleanCover(page.cover);
  // The views this page keeps of databases it shows ([[database:ID#VIEW]]); database.js cleans each.
  page.linkedViews = Array.isArray(page.linkedViews) ? page.linkedViews.filter((view) => view && typeof view === 'object' && view.id && view.source) : [];
  // A locked page keeps who locked it and when; nothing in it changes until someone who may edit unlocks it.
  if (page.locked && typeof page.locked === 'object') page.locked = { by: String(page.locked.by || ''), at: String(page.locked.at || '') };
  else delete page.locked;
  // A page published to the web (publish.js): its address name, and whether its sub-pages go along.
  if (page.publish && typeof page.publish === 'object' && page.publish.slug) {
    page.publish = { slug: String(page.publish.slug), children: Boolean(page.publish.children), index: Boolean(page.publish.index), at: String(page.publish.at || ''), by: String(page.publish.by || '') };
  } else delete page.publish;
  // A table page is a database (database.js); its older columns and rows are carried into it once.
  if (page.kind === 'table') ensureDatabase(page);
  return page;
}

export function ensureWiki(ws) {
  ws.articles = Array.isArray(ws.articles) ? ws.articles : [];
  ws.spaces = Array.isArray(ws.spaces) ? ws.spaces : [];
  for (const page of ws.articles) normalize(page);
  const loose = new Map();
  for (const page of ws.articles) {
    if (page.spaceId && ws.spaces.some((space) => space.id === page.spaceId)) continue;
    const projectId = page.projectId || '';
    if (!loose.has(projectId)) loose.set(projectId, []);
    loose.get(projectId).push(page);
  }
  for (const [projectId, pages] of loose) {
    const space = ws.spaces.find((item) => projectId && item.projectId === projectId) || homeSpace(ws, projectId);
    for (const page of pages) page.spaceId = space.id;
  }
  if (!ws.spaces.length && !ws.spaceRemoved?.company) companySpace(ws);
  return ws;
}

export function visiblePage(page, userId) {
  if (!page || page.trashed) return false;
  const editor = page.authorId === userId || (page.editors || []).includes(userId);
  if (page.status === 'draft' && !editor) return false;
  if (!page.restricted) return true;
  return editor || (page.readers || []).includes(userId);
}

export function canEditPage(page, userId) {
  if (!page || page.trashed || page.archived) return false;
  if (page.authorId === userId) return true;
  if (page.restricted || (page.editors || []).length) return (page.editors || []).includes(userId);
  return visiblePage(page, userId);
}

/**
 * May this person read the page: they see its workspace, or a project they take part in links the page or
 * its workspace — and the page itself is open to them (not a draft or a restricted page of someone else).
 */
export function canReadPage(ws, page, userId) {
  if (!page || !userId || !visiblePage(page, userId)) return false;
  const space = (ws.spaces || []).find((item) => item.id === page.spaceId);
  return canSeeSpace(ws, space, userId) || readableThroughProject(ws, 'page', page.id, userId);
}

/** A free workspace key made from the name's Latin letters, or WS, WS2, WS3 … when it has none. */
export function suggestSpaceKey(ws, name) {
  const letters = String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[0-9]+/, '');
  const base = (letters.length >= 2 ? letters : 'WS').slice(0, 8);
  const taken = new Set((ws.spaces || []).map((item) => item.key));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const key = `${base}${n}`.slice(0, 10);
    if (!taken.has(key)) return key;
  }
  return uid('WS').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

export function addSpace(ws, input, actorId) {
  ensureWiki(ws);
  const name = String(input.name || '').trim();
  if (!name) throw new Error('name-required');
  const key = String(input.key || '').trim().toUpperCase() || suggestSpaceKey(ws, name);
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) throw new Error('key-invalid');
  if (ws.spaces.some((item) => item.key === key)) throw new Error('duplicate-key');
  if (input.teamId && !(ws.teams || []).some((team) => team.id === input.teamId)) throw new Error('not-found');
  const space = {
    id: uid('sp'), key, name, projectId: '', teamId: input.teamId || '',
    scope: input.teamId ? 'team' : 'company',
    description: String(input.description || ''), authorId: actorId || '', updated: nowIso(),
  };
  ws.spaces.push(space);
  // Made for a project: the workspace is the company's (or the team's) and the project links it.
  const project = projectOf(ws, input.projectId);
  if (project) {
    project.docLinks = Array.isArray(project.docLinks) ? project.docLinks : [];
    project.docLinks.push({ id: uid('dl'), kind: 'space', refId: space.id, by: actorId || '', at: nowIso() });
  }
  if (input.template) fillSpace(ws, space, input.template, input.language, actorId);
  return space;
}

export { SPACE_TEMPLATES };

/** Starts a workspace from a space template: a home page that lists its children, and the template's pages under it. */
export function fillSpace(ws, space, templateId, language = 'ko', actorId = '') {
  const template = spaceTemplateById(templateId);
  if (!template) throw new Error('not-found');
  if (!template.pages.length) return [];
  const en = language === 'en';
  const intro = String(space.description || '').trim()
    || (en ? `This workspace was started from the "${template.en}" template. Fill in the pages below or add your own.`
      : `"${template.ko}" 템플릿으로 시작한 작업 공간입니다. 아래 페이지를 채우거나 새 페이지를 더하세요.`);
  const home = addPage(ws, { spaceId: space.id, title: en ? 'Home' : '홈', body: `# ${space.name}\n\n${intro}\n\n## ${en ? 'Pages' : '페이지'}\n\n[[children]]` }, actorId);
  const made = [home];
  // A new page goes to the front of the list, so the last is made first and the tree reads in the template's order.
  for (const id of [...template.pages].reverse()) {
    const page = templateById(id);
    if (!page) continue;
    made.push(addPage(ws, { spaceId: space.id, parentId: home.id, title: en ? page.en : page.ko, body: templateBody(page, en ? 'en' : 'ko') }, actorId));
  }
  return made;
}

function mustSpace(ws, spaceId) {
  ensureWiki(ws);
  const space = ws.spaces.find((item) => item.id === spaceId);
  if (!space) throw new Error('not-found');
  return space;
}

/** Renames a workspace or changes its description: its maker or an administrator. */
/** Counts a view of a page: the total, and per person how often and when last (page analytics). */
export function recordPageView(page, userId, at = nowIso()) {
  if (!page) return;
  page.views = (Number(page.views) || 0) + 1;
  if (!userId) return;
  page.viewers = page.viewers && typeof page.viewers === 'object' && !Array.isArray(page.viewers) ? page.viewers : {};
  const seen = page.viewers[userId] || { count: 0, at: '' };
  page.viewers[userId] = { count: (Number(seen.count) || 0) + 1, at };
}

/** Who viewed a page, most recent first: [{ userId, count, at }]. */
export function pageViewers(page) {
  return Object.entries(page?.viewers || {}).map(([userId, seen]) => ({ userId, count: Number(seen?.count) || 0, at: String(seen?.at || '') }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** The person's own personal space, if they made one. */
export function personalSpaceOf(ws, userId) {
  return (ws.spaces || []).find((space) => space.scope === 'personal' && space.ownerId === userId) || null;
}

/**
 * The person's personal space: one each, theirs alone until they open it to everyone.
 * Made when first asked for; `name` is the name in the person's language.
 */
export function addPersonalSpace(ws, userId, name) {
  ensureWiki(ws);
  const user = (ws.users || []).find((item) => item.id === userId);
  if (!user) throw new Error('permission');
  const have = personalSpaceOf(ws, userId);
  if (have) return have;
  const space = {
    id: uid('sp'), key: suggestSpaceKey(ws, `P${user.login || user.name || ''}`), name: String(name || '').trim() || `${user.name || user.login || ''}`,
    projectId: '', teamId: '', scope: 'personal', ownerId: userId, shared: false,
    description: '', authorId: userId, updated: nowIso(),
  };
  ws.spaces.push(space);
  return space;
}

export function updateSpace(ws, spaceId, patch, actorId, admin = false) {
  const space = mustSpace(ws, spaceId);
  if (!admin && space.authorId !== actorId) throw new Error('permission');
  if (patch.name != null) {
    const name = String(patch.name).trim();
    if (!name) throw new Error('name-required');
    space.name = name;
  }
  if (patch.description != null) space.description = String(patch.description);
  if (patch.where != null && space.scope === 'personal') {
    // A personal space stays its owner's; only whether others may read it changes.
    const where = String(patch.where);
    if (where !== 'personal' && where !== 'personal:shared') throw new Error('not-found');
    space.shared = where === 'personal:shared';
  } else if (patch.where != null) {
    const where = String(patch.where);
    const [kind, id] = where.includes(':') ? where.split(':') : ['company', ''];
    if (kind === 'team') {
      if (!(ws.teams || []).some((team) => team.id === id)) throw new Error('not-found');
      Object.assign(space, { scope: 'team', teamId: id, projectId: '' });
    } else if (kind === 'company' || !kind) Object.assign(space, { scope: 'company', teamId: '', projectId: '' });
    // A workspace belongs to a team or the company; a project links to it instead.
    else throw new Error('not-found');
  }
  space.updated = nowIso();
  return space;
}

/** Removes a workspace and every page in it (the trash too). Its maker or an administrator; returns how many pages went. */
export function deleteSpace(ws, spaceId, actorId, admin = false) {
  const space = mustSpace(ws, spaceId);
  if (!admin && space.authorId !== actorId) throw new Error('permission');
  const before = ws.articles.length;
  ws.articles = ws.articles.filter((page) => page.spaceId !== space.id);
  ws.spaces = ws.spaces.filter((item) => item.id !== space.id);
  // The company's or a team's workspace stays deleted: it is not made again when the workspace is opened.
  if (space.scope === 'company' || space.scope === 'team') {
    ws.spaceRemoved = { company: false, teams: [], ...(ws.spaceRemoved || {}) };
    if (space.scope === 'company') ws.spaceRemoved.company = true;
    else if (space.teamId && !ws.spaceRemoved.teams.includes(space.teamId)) ws.spaceRemoved.teams = [...ws.spaceRemoved.teams, space.teamId];
  }
  // Projects that linked the workspace (or its pages) drop the links.
  for (const project of ws.projects || []) {
    const gone = (link) => (link.kind === 'space' && link.refId === space.id) || (link.kind === 'page' && !ws.articles.some((page) => page.id === link.refId));
    if (Array.isArray(project.docLinks)) project.docLinks = project.docLinks.filter((link) => !gone(link));
    for (const issue of project.issues || []) if (Array.isArray(issue.docLinks)) issue.docLinks = issue.docLinks.filter((link) => !gone(link));
  }
  return before - ws.articles.length;
}

function spaceFor(ws, input) {
  if (input.spaceId) {
    const chosen = ws.spaces.find((item) => item.id === input.spaceId);
    if (!chosen) throw new Error('not-found');
    return chosen;
  }
  return homeSpace(ws, input.projectId || '');
}

function cleanLabel(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 32);
}

export function addPage(ws, input, actorId) {
  ensureWiki(ws);
  const title = String(input.title || '').trim();
  if (!title) throw new Error('name-required');
  const space = spaceFor(ws, input);
  if (space.archived) throw new Error('space-archived');
  const parentId = input.parentId || '';
  if (input.kind === 'blog' && parentId) throw new Error('parent-required');
  if (parentId) {
    const parent = ws.articles.find((item) => item.id === parentId);
    if (!parent || parent.spaceId !== space.id || parent.kind === 'blog') throw new Error('parent-required');
  }
  const page = normalize({
    id: uid('kb'),
    spaceId: space.id,
    parentId,
    title,
    body: String(input.body || ''),
    published: input.published !== false,
    authorId: actorId || '',
    updated: nowIso(),
    kind: ['blog', 'board', 'table'].includes(input.kind) ? input.kind : 'page',
    status: ['draft', 'review', 'current'].includes(input.status) ? input.status : 'current',
    labels: Array.isArray(input.labels) ? input.labels.map(cleanLabel).filter(Boolean) : [],
    restricted: Boolean(input.restricted),
    comments: [],
    watchers: actorId ? [actorId] : [],
    versions: [],
  });
  ws.articles.unshift(page);
  // People watching the workspace hear of a new page they may read (a draft stays quiet until it is published).
  const home = (ws.spaces || []).find((item) => item.id === page.spaceId);
  if (page.published && (home?.watchers || []).length) {
    inboxPush(ws, home.watchers.filter((userId) => canReadPage(ws, page, userId)), { actorId, issueId: '', issueKey: page.title, kind: 'page-new', pageId: page.id, spaceId: page.spaceId });
  }
  // Written from a project: the project links the page (the page itself is the workspace's).
  const project = projectOf(ws, input.projectId);
  if (project) {
    project.docLinks = Array.isArray(project.docLinks) ? project.docLinks : [];
    project.docLinks.push({ id: uid('dl'), kind: 'page', refId: page.id, by: actorId || '', at: nowIso() });
  }
  return page;
}

function mustPage(ws, pageId) {
  ensureWiki(ws);
  const page = ws.articles.find((item) => item.id === pageId);
  if (!page) throw new Error('not-found');
  return page;
}

function descendants(ws, pageId) {
  const out = [];
  const walk = (id) => {
    for (const child of ws.articles.filter((item) => item.parentId === id)) {
      out.push(child);
      walk(child.id);
    }
  };
  walk(pageId);
  return out;
}

function tell(ws, page, actorId, event) {
  const kind = event === 'comment' ? 'page-comment' : 'page';
  // The page's watchers, and the people who watch its whole workspace.
  const space = (ws.spaces || []).find((item) => item.id === page.spaceId);
  const readers = [...new Set([...(page.watchers || []), ...(space?.watchers || [])])].filter((userId) => canReadPage(ws, page, userId));
  // Projects that link the page (or its workspace) pass it on with their notice choices; otherwise the
  // watchers hear about it in the company inbox (pages are the company's or a team's, not a project's).
  const linking = [...new Set([...linkingProjects(ws, 'page', page.id), ...linkingProjects(ws, 'space', page.spaceId)])];
  if (linking.length) {
    for (const project of linking) deliver(ws, project, readers, { actorId, issueId: '', issueKey: page.title, kind }, { pageId: page.id, event });
    return;
  }
  inboxPush(ws, readers, { actorId, issueId: '', issueKey: page.title, kind, pageId: page.id, spaceId: page.spaceId });
}

/** The people named as @Name in a text (the longest names first, so "Kim Ann" wins over "Kim"). */
export function mentionsIn(ws, text) {
  const source = String(text || '');
  if (!source.includes('@')) return [];
  const users = (ws.users || []).filter((user) => user.active !== false && user.name).sort((a, b) => b.name.length - a.name.length);
  const found = [];
  let rest = source;
  for (const user of users) {
    const tag = `@${user.name}`;
    if (rest.includes(tag)) {
      found.push(user.id);
      rest = rest.split(tag).join(' ');
    }
  }
  return found;
}

/** Tells the people mentioned on a page who can see it; returns their ids. */
function tellMentioned(ws, page, ids, actorId, where) {
  const readers = ids.filter((userId) => userId !== actorId && canReadPage(ws, page, userId));
  inboxPush(ws, readers, { actorId, issueId: '', issueKey: page.title, kind: 'mention', where, pageId: page.id, spaceId: page.spaceId });
  return readers;
}

/**
 * Changes a page. Each change keeps the text before it as a version — except that with `coalesce`
 * (the editor saving by itself) one person's saves within ten minutes stay one version, and the
 * watchers hear about that run of edits once.
 */
export function updatePage(ws, pageId, patch, actorId, { coalesce = false } = {}) {
  const page = mustPage(ws, pageId);
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if (page.locked && ['title', 'body', 'icon', 'cover', 'labels', 'restricted', 'published'].some((key) => patch[key] != null)) throw new Error('page-locked');
  if (inArchivedSpace(ws, page)) throw new Error('space-archived');
  const title = patch.title != null ? String(patch.title).trim() : page.title;
  if (!title) throw new Error('name-required');
  const body = patch.body != null ? String(patch.body) : page.body;
  if (title !== page.title || body !== page.body) {
    const before = new Set(mentionsIn(ws, page.body));
    const sameRun = coalesce && page.lastEditBy === actorId && Date.now() - Date.parse(page.lastEditAt || 0) < 600_000;
    if (!sameRun) {
      page.versions.unshift({ id: uid('pv'), title: page.title, body: page.body, authorId: actorId || '', at: nowIso() });
      if (page.versions.length > 30) page.versions.length = 30;
    }
    page.lastEditBy = actorId || '';
    page.lastEditAt = nowIso();
    page.title = title;
    page.body = body;
    if (!sameRun) tell(ws, page, actorId, 'edit');
    tellMentioned(ws, page, mentionsIn(ws, body).filter((id) => !before.has(id)), actorId, 'page');
  }
  if (patch.published != null) page.published = Boolean(patch.published);
  if (patch.icon != null) page.icon = cleanIcon(patch.icon);
  if (patch.cover != null) {
    const cover = cleanCover(patch.cover, page);
    if (patch.cover && !cover) throw new Error('cover-unknown');
    page.cover = cover;
  }
  if (patch.restricted != null) {
    if (page.authorId !== actorId) throw new Error('permission');
    page.restricted = Boolean(patch.restricted);
  }
  if (patch.labels != null) {
    const raw = Array.isArray(patch.labels) ? patch.labels : String(patch.labels).split(/[,\s]+/);
    page.labels = raw.map(cleanLabel).filter(Boolean);
  }
  page.updated = nowIso();
  return page;
}

export function movePage(ws, pageId, parentId, actorId) {
  const page = mustPage(ws, pageId);
  if (page.kind === 'blog') throw new Error('parent-required');
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if (!parentId) {
    page.parentId = '';
    page.updated = nowIso();
    return page;
  }
  if (parentId === pageId) throw new Error('parent-required');
  const parent = mustPage(ws, parentId);
  if (parent.spaceId !== page.spaceId || parent.kind === 'blog') throw new Error('parent-required');
  if (descendants(ws, pageId).some((item) => item.id === parentId)) throw new Error('parent-required');
  page.parentId = parentId;
  page.updated = nowIso();
  return page;
}

/** The workspaces a person may move a page into: ones they can see, and of personal spaces only their own. */
export function spacesToMoveInto(ws, userId) {
  ensureWiki(ws);
  return ws.spaces.filter((space) => !space.removed && canSeeSpace(ws, space, userId) && (space.scope !== 'personal' || space.ownerId === userId));
}

/**
 * Moves a page, with every page under it, to another workspace. It lands at the top of that workspace (its
 * old parent stays behind); the pages under it keep their places under it. Returns how many pages moved.
 */
export function movePageToSpace(ws, pageId, spaceId, actorId) {
  const page = mustPage(ws, pageId);
  if (!canEditPage(page, actorId)) throw new Error('permission');
  const target = ws.spaces.find((space) => space.id === spaceId);
  if (!target) throw new Error('not-found');
  if (target.id === page.spaceId) return 0;
  if (!spacesToMoveInto(ws, actorId).includes(target)) throw new Error('permission');
  const moving = [page, ...(page.kind === 'blog' ? [] : descendants(ws, page.id))];
  const at = nowIso();
  for (const item of moving) {
    item.spaceId = target.id;
    item.updated = at;
  }
  page.parentId = '';
  return moving.length;
}

/** The pages under a page, at any depth (not counting pages already in the trash on their own). */
export function pageDescendants(ws, pageId) {
  return descendants(ws, pageId);
}

/** Moves a page to the trash, with its child pages; they come back together when it is restored. */
export function deletePage(ws, pageId, actorId) {
  const page = mustPage(ws, pageId);
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if (inArchivedSpace(ws, page)) throw new Error('space-archived');
  const at = nowIso();
  page.trashed = true;
  page.trashedWith = '';
  page.updated = at;
  for (const child of descendants(ws, pageId)) {
    if (child.trashed) continue;
    child.trashed = true;
    child.trashedWith = pageId;
    child.updated = at;
  }
  return page;
}

export function restoreTrashed(ws, pageId, actorId) {
  const page = mustPage(ws, pageId);
  if (!page.trashed) throw new Error('not-found');
  if (page.authorId !== actorId && !(page.editors || []).includes(actorId) && !canEditPage({ ...page, trashed: false }, actorId)) throw new Error('permission');
  page.trashed = false;
  page.trashedWith = '';
  // A child page brought back on its own, while its parent stays in the trash, goes to the top.
  const parent = ws.articles.find((item) => item.id === page.parentId);
  if (parent?.trashed) page.parentId = '';
  page.updated = nowIso();
  for (const child of ws.articles) {
    if (child.trashed && child.trashedWith === pageId) {
      child.trashed = false;
      child.trashedWith = '';
      child.updated = page.updated;
    }
  }
  return page;
}

export function purgePage(ws, pageId, actorId) {
  const page = mustPage(ws, pageId);
  if (!page.trashed || (page.authorId !== actorId && !(page.editors || []).includes(actorId) && !canEditPage({ ...page, trashed: false }, actorId))) throw new Error('permission');
  // The child pages that went to the trash with it go for good with it.
  ws.articles = ws.articles.filter((item) => item.id !== pageId && !(item.trashed && item.trashedWith === pageId));
}

/**
 * Adds a comment. `quote` is a passage of the page; with `inline` the comment is tied to that passage
 * in the text (shown highlighted there) until someone resolves it.
 */
export function commentPage(ws, pageId, body, actorId, quote = '', { inline = false, replyTo = '' } = {}) {
  const page = mustPage(ws, pageId);
  if (!visiblePage(page, actorId)) throw new Error('permission');
  const text = String(body || '').trim();
  if (!text) throw new Error('summary-required');
  const passage = String(quote || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (inline && !passage) throw new Error('summary-required');
  const parent = replyTo ? page.comments.find((item) => item.id === replyTo) : null;
  if (replyTo && !parent) throw new Error('not-found');
  const comment = { id: uid('pc'), authorId: actorId || '', body: text, quote: parent ? '' : passage, created: nowIso() };
  if (inline && !parent) { comment.inline = true; comment.resolved = false; }
  if (parent) comment.replyTo = parent.id;
  page.comments.push(comment);
  page.updated = nowIso();
  tell(ws, page, actorId, 'comment');
  tellMentioned(ws, page, mentionsIn(ws, text), actorId, 'comment');
  return comment;
}

/** Marks an inline comment resolved (its highlight goes away) or opens it again. Anyone who can edit the page, or its writer. */
export function resolvePageComment(ws, pageId, commentId, resolved, actorId) {
  const page = mustPage(ws, pageId);
  const comment = (page.comments || []).find((item) => item.id === commentId);
  if (!comment || !comment.inline) throw new Error('not-found');
  if (comment.authorId !== actorId && !canEditPage(page, actorId)) throw new Error('permission');
  comment.resolved = Boolean(resolved);
  comment.resolvedBy = resolved ? actorId : '';
  comment.resolvedAt = resolved ? nowIso() : '';
  return comment;
}

export function editPageComment(ws, pageId, commentId, body, actorId) {
  const page = mustPage(ws, pageId);
  const comment = (page.comments || []).find((item) => item.id === commentId);
  if (!comment) throw new Error('not-found');
  if (comment.authorId !== actorId) throw new Error('permission');
  const text = String(body || '').trim();
  if (!text) throw new Error('summary-required');
  comment.body = text;
  comment.edited = nowIso();
  return comment;
}

export function deletePageComment(ws, pageId, commentId, actorId) {
  const page = mustPage(ws, pageId);
  const comment = (page.comments || []).find((item) => item.id === commentId);
  if (!comment) throw new Error('not-found');
  if (comment.authorId !== actorId && page.authorId !== actorId) throw new Error('permission');
  page.comments = page.comments.filter((item) => item.id !== commentId && item.replyTo !== commentId);
}

/** Watches a whole workspace (new pages, changes and comments in it) or stops. Returns whether now watching. */
export function watchSpace(ws, spaceId, actorId) {
  ensureWiki(ws);
  const space = ws.spaces.find((item) => item.id === spaceId);
  if (!space) throw new Error('not-found');
  if (!actorId || !canSeeSpace(ws, space, actorId)) throw new Error('permission');
  space.watchers = Array.isArray(space.watchers) ? space.watchers : [];
  if (space.watchers.includes(actorId)) space.watchers = space.watchers.filter((id) => id !== actorId);
  else space.watchers.push(actorId);
  return space.watchers.includes(actorId);
}

export function watchPage(ws, pageId, actorId) {
  const page = mustPage(ws, pageId);
  if (!actorId || !visiblePage(page, actorId)) throw new Error('permission');
  const index = page.watchers.indexOf(actorId);
  if (index >= 0) page.watchers.splice(index, 1);
  else page.watchers.push(actorId);
  const watching = page.watchers.includes(actorId);
  setNotice(ws, actorId, 'page', pageId, { edit: watching, comment: watching });
  return watching;
}

export function restorePage(ws, pageId, versionId, actorId) {
  const page = mustPage(ws, pageId);
  const version = (page.versions || []).find((item) => item.id === versionId);
  if (!version) throw new Error('not-found');
  return updatePage(ws, pageId, { title: version.title, body: version.body }, actorId);
}

/** The pages of a workspace this person sees; archived pages only with { archived: true } (they leave the tree). */
export function pagesIn(ws, spaceId, userId, { archived = false } = {}) {
  return (ws.articles || []).filter((page) => page.spaceId === spaceId && visiblePage(page, userId) && (archived || !page.archived));
}

/**
 * Archives a page (on) or brings it back (off), with the pages under it. An archived page leaves the page tree
 * and search, stays readable through links, and cannot be edited until it comes back. Whoever may edit it does
 * this; it comes back for the same people.
 */
export function archivePage(ws, pageId, on, actorId) {
  const page = mustPage(ws, pageId);
  if (page.trashed) throw new Error('not-found');
  if (!canEditPage({ ...page, archived: false }, actorId)) throw new Error('permission');
  if (inArchivedSpace(ws, page)) throw new Error('space-archived');
  const at = nowIso();
  if (on) {
    if (page.archived) return page;
    Object.assign(page, { archived: true, archivedAt: at, archivedBy: actorId, archivedWith: '' });
    for (const child of descendants(ws, pageId)) {
      if (child.archived || child.trashed) continue;
      Object.assign(child, { archived: true, archivedAt: at, archivedBy: actorId, archivedWith: pageId });
    }
  } else {
    if (!page.archived) return page;
    for (const key of ['archived', 'archivedAt', 'archivedBy', 'archivedWith']) delete page[key];
    // Brought back on its own while its parent stays archived, it goes to the top of the tree.
    if (ws.articles.find((item) => item.id === page.parentId)?.archived) page.parentId = '';
    for (const child of ws.articles) {
      if (child.archived && child.archivedWith === pageId) for (const key of ['archived', 'archivedAt', 'archivedBy', 'archivedWith']) delete child[key];
    }
  }
  page.updated = at;
  return page;
}

/** The archived pages of a workspace this person sees (the ones archived themselves, not those that went along). */
export function archivedPages(ws, spaceId, userId) {
  return (ws.articles || []).filter((page) => page.spaceId === spaceId && page.archived && !page.archivedWith && visiblePage(page, userId));
}

export function trashedPages(ws, spaceId, userId) {
  // Pages that went with a parent come back with it, so only the page that was deleted is listed.
  return (ws.articles || []).filter((page) => page.spaceId === spaceId && page.trashed && !page.trashedWith && (page.authorId === userId || (page.editors || []).includes(userId) || canEditPage({ ...page, trashed: false }, userId)));
}

/**
 * Copies a page as a draft beside it. With `children`, the pages under it (that the person can read, not in
 * the trash) are copied too and keep their shape under the copy. Tables and boards keep their rows and shapes.
 * Comments, likes, views and history start empty. Returns the copy of the page itself.
 */
export function copyPage(ws, pageId, actorId, options = {}) {
  const page = mustPage(ws, pageId);
  if (!visiblePage(page, actorId)) throw new Error('permission');
  const deep = (value) => JSON.parse(JSON.stringify(value ?? []));
  const one = (source, parentId, title) => {
    const copy = addPage(ws, {
      spaceId: source.spaceId,
      parentId,
      title,
      body: source.body,
      kind: source.kind,
      labels: [...(source.labels || [])],
      status: 'draft',
    }, actorId);
    if (source.kind === 'table') { copy.db = deep(source.db); ensureDatabase(copy); }
    if (source.kind === 'board') copy.shapes = deep(source.shapes);
    return copy;
  };
  const english = /^[\x20-\x7e]*$/.test(page.title);
  const top = one(page, page.kind === 'blog' ? '' : page.parentId, String(options.title || '').trim() || (english ? `${page.title} copy` : `${page.title} 사본`));
  if (options.children && page.kind !== 'blog') {
    const walk = (fromId, toId) => {
      for (const child of ws.articles.filter((item) => item.parentId === fromId && !item.trashed && visiblePage(item, actorId))) {
        walk(child.id, one(child, toId, child.title).id);
      }
    };
    walk(page.id, top.id);
  }
  return top;
}

export function likePage(ws, pageId, actorId) {
  const page = mustPage(ws, pageId);
  if (!actorId || !visiblePage(page, actorId)) throw new Error('permission');
  const index = page.likes.indexOf(actorId);
  if (index >= 0) page.likes.splice(index, 1);
  else page.likes.push(actorId);
  return page.likes.includes(actorId);
}

export function setPageStatus(ws, pageId, status, actorId) {
  const page = mustPage(ws, pageId);
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if (!['draft', 'review', 'current'].includes(status)) throw new Error('name-required');
  page.status = status;
  page.updated = nowIso();
  return page;
}

export function setPageAccess(ws, pageId, patch, actorId) {
  const page = mustPage(ws, pageId);
  if (page.authorId !== actorId) throw new Error('permission');
  if (patch.restricted != null) page.restricted = Boolean(patch.restricted);
  if (patch.readers) page.readers = [...new Set(patch.readers.filter(Boolean))];
  if (patch.editors) page.editors = [...new Set(patch.editors.filter(Boolean))];
  page.updated = nowIso();
  return page;
}

export function shareLink(ws, pageId, actorId, on) {
  const page = mustPage(ws, pageId);
  if (page.authorId !== actorId) throw new Error('permission');
  page.shareToken = on ? (page.shareToken || uid('sh')) : '';
  return page.shareToken;
}

export function pageByShare(ws, token) {
  const key = String(token || '').trim();
  if (!key) return null;
  return (ws.articles || []).find((page) => page.shareToken && page.shareToken === key && !page.trashed) || null;
}

/**
 * Adds a file to a page. From the editor (embed on, the default) it also goes into the text;
 * from the page's file list (embed: false) it only joins the list.
 */
export function attachPage(ws, pageId, file, actorId, { embed = true } = {}) {
  const page = mustPage(ws, pageId);
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if ((file.size || 0) > 700_000 || String(file.data || '').length > 1_200_000) throw new Error('attachment-big');
  const item = { id: uid('f'), name: file.name || 'file', mime: file.mime || '', size: file.size || 0, data: file.data || '', created: nowIso(), authorId: actorId || '' };
  page.attachments.push(item);
  if (embed) page.body = `${page.body || ''}\n\n${writingEmbed(item)}\n`;
  page.updated = nowIso();
  return item;
}

export function removePageFile(ws, pageId, fileId, actorId) {
  const page = mustPage(ws, pageId);
  if (!canEditPage(page, actorId)) throw new Error('permission');
  page.attachments = page.attachments.filter((item) => item.id !== fileId);
  if (page.cover === `file:${fileId}`) page.cover = '';
}

export function addShape(ws, pageId, text, actorId) {
  const page = mustPage(ws, pageId);
  if (page.kind !== 'board' || !canEditPage(page, actorId)) throw new Error('permission');
  const label = String(text || '').trim();
  if (!label) throw new Error('name-required');
  page.shapes.push({ id: uid('sh'), text: label.slice(0, 80) });
  page.updated = nowIso();
  return page;
}

export function removeShape(ws, pageId, shapeId, actorId) {
  const page = mustPage(ws, pageId);
  if (!canEditPage(page, actorId)) throw new Error('permission');
  page.shapes = page.shapes.filter((item) => item.id !== shapeId);
}

/** A text property on a database page (see database.js for every kind). */
export function addColumn(ws, pageId, name, actorId) {
  const page = mustPage(ws, pageId);
  if (page.kind !== 'table' || !canEditPage(page, actorId)) throw new Error('permission');
  addProp(ws, pageId, { name, type: 'text' }, actorId);
  return page;
}

/** A record on a database page from cells in property order (or by property name). */
export function addRow(ws, pageId, cells, actorId) {
  const page = mustPage(ws, pageId);
  if (page.kind !== 'table' || !canEditPage(page, actorId)) throw new Error('permission');
  const values = {};
  page.db.props.forEach((prop, index) => {
    const given = Array.isArray(cells) ? cells[index] : (cells?.[prop.name] ?? cells?.[prop.id]);
    if (given !== undefined) values[prop.id] = String(given).trim();
  });
  addRecord(ws, pageId, values, actorId);
  return page;
}

/** Locks a page against changes by mistake (on) or unlocks it; anyone who may edit it may do either. */
export function lockPage(ws, pageId, on, actorId) {
  const page = mustPage(ws, pageId);
  if (page.trashed) throw new Error('not-found');
  if (!canEditPage(page, actorId)) throw new Error('permission');
  if (on) page.locked = { by: actorId || '', at: nowIso() };
  else delete page.locked;
  page.updated = nowIso();
  return page;
}

/**
 * The pages that point at this page and that the person may read, newest change first, each with how:
 * link ([[page:ID]]), include (an include or excerpt macro naming it), database (it shows this database),
 * synced (it shows a synced block that lives here).
 */
export function backlinks(ws, page, userId) {
  if (!page) return [];
  const syncedIds = [...String(page.body || '').matchAll(/\[\[synced:([A-Za-z0-9_-]+)\]\]/g)].map((match) => match[1]);
  const out = [];
  for (const other of ws.articles || []) {
    if (other.id === page.id || other.trashed || !canReadPage(ws, other, userId)) continue;
    const body = String(other.body || '');
    const kinds = [];
    if (body.includes(`[[page:${page.id}]]`)) kinds.push('link');
    for (const match of body.matchAll(/\[\[(?:excerpt-include|include):([^\]]+)\]\]/gi)) {
      if (findPageRef(ws, match[1], other, userId)?.id === page.id) { kinds.push('include'); break; }
    }
    if (page.kind === 'table' && (body.includes(`[[database:${page.id}]]`) || body.includes(`[[database:${page.id}#`))) kinds.push('database');
    if (syncedIds.some((id) => body.includes(`[[synced-ref:${id}]]`))) kinds.push('synced');
    if (kinds.length) out.push({ page: other, kinds });
  }
  return out.sort((a, b) => String(b.page.updated || '').localeCompare(String(a.page.updated || '')));
}

export function markEditing(ws, pageId, actorId, editing) {
  const page = mustPage(ws, pageId);
  page.editorId = editing ? (actorId || '') : '';
  page.editorAt = editing ? nowIso() : '';
  return page;
}

// ── Page macros (excerpt, include, page properties and page properties report)
//   [[excerpt]] … [[/excerpt]]            the part of a page other pages may pull in
//   [[include:Title]]                     another page, whole      ("KEY/Title" names its workspace)
//   [[excerpt-include:Title]]             another page's excerpt (its first paragraph when it has none)
//   [[properties]] … [[/properties]]      a two-column table of the page's properties (name | value)
//   [[properties-report:label]]           a table of the pages with that label and their properties
// A page link in the result is written [[page:<id>]]; the screen turns it into a link (ui/issue-macros.js).
// Only pages the reader may read are used: another page is never shown to someone who cannot open it.

const EXCERPT = /\[\[excerpt\]\]\s*\n?([\s\S]*?)\n?\s*\[\[\/excerpt\]\]/i;
const PROPERTIES = /\[\[properties\]\]\s*\n?([\s\S]*?)\n?\s*\[\[\/properties\]\]/i;

/** A page named in a macro: "Title" (this workspace first, then any other) or "KEY/Title". */
export function findPageRef(ws, ref, fromPage, userId) {
  const text = String(ref || '').trim();
  if (!text) return null;
  const pages = (ws.articles || []).filter((item) => !item.trashed && item.id !== fromPage?.id && item.kind !== 'board');
  const readable = (page) => !userId || canReadPage(ws, page, userId);
  const slash = text.indexOf('/');
  if (slash > 0) {
    const key = text.slice(0, slash).trim().toLowerCase();
    const title = text.slice(slash + 1).trim();
    const space = (ws.spaces || []).find((item) => String(item.key || '').toLowerCase() === key);
    const page = space && pages.find((item) => item.spaceId === space.id && item.title === title);
    if (page) return readable(page) ? page : null;
  }
  const same = pages.find((item) => item.spaceId === fromPage?.spaceId && item.title === text);
  if (same) return readable(same) ? same : null;
  return pages.find((item) => item.title === text && readable(item)) || null;
}

/** The excerpt of a page: what [[excerpt]] marks, else its first paragraph (headings and macros left out). */
export function pageExcerpt(page) {
  const body = String(page?.body || '').replace(/\r\n/g, '\n');
  const marked = body.match(EXCERPT);
  if (marked) return marked[1].trim();
  const blocks = body.split(/\n\s*\n/).map((block) => block.trim()).filter((block) => block && !/^#{1,6}\s/.test(block) && !/^\[\[[^\]]*\]\]$/.test(block) && !/^\|/.test(block));
  return blocks[0] || '';
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());

/** A page's properties, in order: [[name, value]] from the first two columns of its [[properties]] table. */
export function pageProperties(page) {
  const block = String(page?.body || '').replace(/\r\n/g, '\n').match(PROPERTIES);
  if (!block) return [];
  const lines = block[1].split('\n').filter((line) => line.trim().startsWith('|'));
  // A Markdown table's first row is its heading row (it stands above the |---| line): not a property.
  const start = lines.length > 1 && /^\|?\s*:?-{2,}/.test(lines[1].trim()) ? 2 : 0;
  return lines.slice(start).map(cells).filter((row) => row[0]).map((row) => [row[0].replace(/\*\*/g, ''), row[1] || '']);
}

/**
 * The page properties report: pages with the label (that the reader may read), one row each, one column per
 * property name (in the order they first appear). Newest change first.
 */
export function propertiesReport(ws, label, userId, fromPage = null) {
  const wanted = cleanLabel(label);
  const pages = (ws.articles || []).filter((page) => !page.trashed && page.id !== fromPage?.id && (page.labels || []).includes(wanted) && (!userId || canReadPage(ws, page, userId)));
  const rows = pages.map((page) => ({ page, props: pageProperties(page) }))
    .sort((a, b) => String(b.page.updated || '').localeCompare(String(a.page.updated || '')) || String(a.page.title).localeCompare(String(b.page.title)));
  // The columns in the order the rows (as listed) first name them.
  const columns = [];
  for (const row of rows) for (const [name] of row.props) if (!columns.includes(name)) columns.push(name);
  return { label: wanted, columns, rows: rows.map((row) => ({ page: row.page, values: Object.fromEntries(row.props) })) };
}

const tableCell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The original of a synced block: the page that holds [[synced:ID]] … [[/synced]] and the text inside. */
export function syncedBlock(ws, id, userId = '') {
  const open = `[[synced:${id}]]`;
  for (const page of ws.articles || []) {
    if (page.trashed || !String(page.body || '').includes(open)) continue;
    if (userId && !canReadPage(ws, page, userId)) continue;
    const body = String(page.body).replace(/\r\n/g, '\n');
    const start = body.indexOf(open) + open.length;
    const end = body.indexOf('[[/synced]]', start);
    return { page, text: (end < 0 ? body.slice(start) : body.slice(start, end)).trim() };
  }
  return null;
}

/** Every synced block the person can read: its id, its page and its first line (for the insert picker). */
export function syncedBlocks(ws, userId = '') {
  const found = [];
  for (const page of ws.articles || []) {
    if (page.trashed || (userId && !canReadPage(ws, page, userId))) continue;
    for (const match of String(page.body || '').matchAll(/\[\[synced:([A-Za-z0-9_-]+)\]\]\s*\n+([^\n]*)/g)) {
      found.push({ id: match[1], page, first: match[2].replace(/[#*>`[\]]/g, '').trim().slice(0, 60) });
    }
  }
  return found;
}

export function expandPage(ws, page, userId = '') {
  const source = String(page.body || '').replace(/\r\n/g, '\n');
  const pages = (ws.articles || []).filter((item) => item.spaceId === page.spaceId && !item.trashed);
  const heads = source.split('\n').filter((line) => /^#{1,6}\s+/.test(line)).map((line) => `- ${line.replace(/^#+\s+/, '')}`);
  let body = source.replace(/\[\[toc\]\]/gi, heads.join('\n'));
  // A synced block's copies show the original as it is now (or a note when the reader cannot see it).
  body = body.replace(/^\s*\[\[synced-ref:([A-Za-z0-9_-]+)\]\]\s*$/gim, (_match, id) => {
    const found = syncedBlock(ws, id, userId);
    return found ? `[[synced:${id}]]\n\n${found.text}\n\n[[/synced]]` : `[[synced-missing:${id}]]`;
  });
  body = body.replace(/\[\[children\]\]/gi, () => pages.filter((item) => item.parentId === page.id && (!userId || canReadPage(ws, item, userId))).map((item) => `- [[page:${item.id}]]`).join('\n'));
  // Another page's text goes in without its own macros (no page pulls in a page that pulls it in).
  const plain = (text) => String(text || '').replace(/\r\n/g, '\n').replace(/\[\[(?:excerpt-include|include|properties-report):[^\]]*\]\]/gi, '').replace(/\[\[\/?(?:excerpt|properties)\]\]/gi, '');
  // A page that is not there (or not to be seen) and a report with no page are worded by the screen.
  const missing = (ref) => `[[missing-page:${String(ref).trim()}]]`;
  body = body.replace(/\[\[excerpt-include:([^\]]+)\]\]/gi, (_match, ref) => {
    const other = findPageRef(ws, ref, page, userId);
    return other ? plain(pageExcerpt(other)) : missing(ref);
  });
  body = body.replace(/\[\[include:([^\]]+)\]\]/gi, (_match, ref) => {
    const other = findPageRef(ws, ref, page, userId);
    return other ? plain(other.body) : missing(ref);
  });
  body = body.replace(/\[\[properties-report:([^\]]+)\]\]/gi, (_match, label) => {
    const report = propertiesReport(ws, label, userId, page);
    if (!report.rows.length) return `[[empty-report:${report.label}]]`;
    // The first column's heading is worded by the screen (and by export) in the reader's language.
    const head = `| ${['', ...report.columns].map((name, at) => (at ? tableCell(name) : '[[page-column]]')).join(' | ')} |`;
    const line = `|${['', ...report.columns].map(() => ' --- ').join('|')}|`;
    const rows = report.rows.map((row) => `| [[page:${row.page.id}]] | ${report.columns.map((name) => tableCell(row.values[name] ?? '')).join(' | ')} |`);
    return [head, line, ...rows].join('\n');
  });
  // The page's own excerpt and properties show as they are; only the markers go.
  body = body.replace(/\[\[\/?(?:excerpt|properties)\]\]/gi, '');
  body = body.replace(/:::(note|info|warning)\n([\s\S]*?):::/gi, (_match, kind, text) => text.split('\n').map((line) => `> **${kind}** ${line}`).join('\n'));
  return body;
}

export function pageDocument(page, body) {
  const doc = writingExport(page.title || 'Page', body, page.attachments || []);
  return { filename: `${doc.filename}.html`, html: doc.html, markdown: doc.markdown };
}

export function searchPages(ws, text, userId) {
  const query = String(text || '').trim().toLowerCase();
  if (!query) return [];
  return (ws.articles || []).filter((page) => visiblePage(page, userId) && !page.archived && `${page.title}\n${page.body}\n${(page.labels || []).join(' ')}`.toLowerCase().includes(query));
}

/** Turns one person's reaction to a page comment on or off (reactions.js). Anyone who may read the page may react. */
export function reactToPageComment(ws, pageId, commentId, emoji, actorId) {
  const page = mustPage(ws, pageId);
  if (!visiblePage(page, actorId)) throw new Error('permission');
  const comment = page.comments.find((item) => item.id === commentId);
  if (!comment) throw new Error('not-found');
  return toggleReactionOn(comment, emoji, actorId);
}

/**
 * Puts a workspace away (or brings it back). An archived workspace keeps its pages, which can still be read;
 * it leaves the workspace list and search, and its pages cannot be changed until it comes back.
 * Its maker or the administrator does this, as with its other settings.
 */
export function archiveSpace(ws, spaceId, on, actorId, admin = false) {
  const space = mustSpace(ws, spaceId);
  if (!admin && space.authorId !== actorId) throw new Error('permission');
  if (on) {
    space.archived = true;
    space.archivedAt = nowIso();
    space.archivedBy = actorId || '';
  } else {
    delete space.archived;
    delete space.archivedAt;
    delete space.archivedBy;
  }
  space.updated = nowIso();
  return space;
}

/** Is the page in an archived workspace (read-only until the workspace comes back)? */
export function inArchivedSpace(ws, page) {
  return Boolean(page && (ws.spaces || []).find((space) => space.id === page.spaceId)?.archived);
}
