import { reactionBar } from './reactions.js';
import { getLanguage } from '../i18n.js';
import { FORMS, visibleDocuments } from '../domain/documents.js';
import { archivedPages, backlinks, canEditPage, canReadPage, expandPage, inArchivedSpace, pagesIn, pageViewers, spacesToMoveInto, syncedBlocks, trashedPages } from '../domain/wiki.js';
import { isTeamMember, visibleSpaces } from '../domain/teams.js';
import { linkingProjects } from '../domain/links.js';
import { CREATE_FIELDS, MODULES, WEEK_DAYS, calendarOf, moduleOn, planItems } from '../domain/services.js';
import { renderMarkdown } from '../domain/markdown.js';
import { weekOrder } from '../domain/week.js';
import { conditionsOf, filterToText } from '../domain/issue-filter.js';
import { visibleFilters } from '../domain/store.js';
import { avatar, backButton, badge, button, empty, esc, itemActions, foldBox, formatWhen, icon, L, nameOf, options, pageHead, person } from './bits.js';
import { isWorkspaceAdmin } from '../domain/permissions.js';
import { markMentions } from './mentions.js';
import { starButton } from './stars.js';
import { canSeeIssue } from '../domain/security.js';
import { expandIssueMacros } from './issue-macros.js';
import { diffLines, diffStats } from '../domain/diff.js';
import { finderBar, issueFacets, issueVisible, keepBlock, matchesText, screenFind } from './finder.js';
import { renderListView } from './listview.js';
import { databaseView, embedDatabases } from './database.js';
import { pageIconMark, pageLook } from './pagelook.js';
import { richBars } from './richblocks.js';
import { editorPageHtml } from './pagechips.js';
import { publicPages, publicPath } from '../domain/publish.js';
import { dataUrl } from '../platform/data.js';
import { assistantOn } from '../domain/assist.js';

const DAY = { mon: ['월', 'Mon'], tue: ['화', 'Tue'], wed: ['수', 'Wed'], thu: ['목', 'Thu'], fri: ['금', 'Fri'], sat: ['토', 'Sat'], sun: ['일', 'Sun'] };

function pageAncestor(pages, page, ancestorId) {
  let current = page;
  const seen = new Set();
  while (current?.parentId && !seen.has(current.id)) {
    if (current.parentId === ancestorId) return true;
    seen.add(current.id);
    current = pages.find((item) => item.id === current.parentId);
  }
  return false;
}

const SCOPE = {
  company: ['회사 공용', 'Company', 'globe'],
  team: ['팀', 'Teams', 'team'],
  project: ['과제', 'Projects', 'folder'],
  personal: ['개인 공간', 'Personal space', 'user'],
};

const KIND_GLYPH = { page: 'book', blog: 'spark', board: 'board', table: 'columns' };

/** The workspace's badge: the first letter of its name. */
function spaceMark(space) {
  // A personal space is marked as in the navigation (chrome.js workspaceNav).
  if (space.scope === 'personal') return '~';
  return ([...String(space.name || space.key || '?').trim()][0] || '?').toUpperCase();
}

function fileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fileGlyph(file) {
  return /^image\//i.test(file.mime || '') ? 'image' : 'file';
}

/** Is this workspace unfolded in the left tree? The one in use is, unless it was folded by hand. */
export function spaceOpen(ctx, space, currentId) {
  const marks = ctx.ui.wsOpen || {};
  return marks[space.id] ?? space.id === currentId;
}

/** The left tree's pages under one parent, each with a fold arrow when it has children and a + for a child page. */
function sideTree(ctx, space, pages, parentId, openId, depth) {
  const folds = ctx.ui.pageFold || {};
  return pages.filter((page) => page.kind !== 'blog' && (page.parentId || '') === parentId).map((page) => {
    const kids = pages.some((item) => item.kind !== 'blog' && item.parentId === page.id);
    const folded = Boolean(kids && folds[page.id]);
    const canEdit = canEditPage(page, ctx.user?.id) && !inArchivedSpace(ctx.ws, page);
    const caret = kids
      ? `<button type="button" class="ws-caret" data-action="toggle-page" data-id="${esc(page.id)}" aria-expanded="${folded ? 'false' : 'true'}" title="${esc(folded ? L('펼치기', 'Expand') : L('접기', 'Collapse'))}">${icon(folded ? 'chevronRight' : 'chevronDown')}</button>`
      : '<span class="ws-caret-gap"></span>';
    const add = canEdit && page.kind === 'page' ? `<button type="button" class="ws-add" data-action="add-child" data-id="${esc(page.id)}" title="${esc(L('하위 페이지 추가', 'Add a child page'))}" aria-label="${esc(L('하위 페이지 추가', 'Add a child page'))}">${icon('plus')}</button>` : '';
    const row = `<div class="ws-row ws-page${page.id === openId ? ' active' : ''}" style="--depth:${depth + 1}">${caret}<button type="button" class="ws-name" data-action="open-article" data-id="${esc(page.id)}" data-space="${esc(space.id)}">${pageIconMark(page) || icon(KIND_GLYPH[page.kind] || 'book')}<span>${esc(page.title)}</span>${page.status === 'draft' ? `<small class="ws-tag">${L('초안', 'Draft')}</small>` : ''}</button>${add}</div>`;
    return row + (folded ? '' : sideTree(ctx, space, pages, page.id, openId, depth + 1));
  }).join('');
}

/** One workspace's pages as a tree (and its news), for the left navigation under that workspace. */
export function workspacePageTree(ctx, space, openId = '') {
  const pages = pagesIn(ctx.ws, space.id, ctx.user?.id);
  const tree = sideTree(ctx, space, pages, '', openId, 0);
  const news = pages.filter((page) => page.kind === 'blog').map((page) => `<div class="ws-row ws-page${page.id === openId ? ' active' : ''}" style="--depth:1"><span class="ws-caret-gap"></span><button type="button" class="ws-name" data-action="open-article" data-id="${esc(page.id)}" data-space="${esc(space.id)}">${icon('spark')}<span>${esc(page.title)}</span></button></div>`).join('');
  const none = !tree && !news && !space.archived ? `<div class="ws-row ws-empty" style="--depth:1"><span class="ws-caret-gap"></span><button type="button" class="ws-name muted" data-action="add-page" data-space="${esc(space.id)}">${icon('plus')}<span>${L('첫 페이지 만들기', 'Create the first page')}</span></button></div>` : '';
  return tree + news + none;
}

/** A workspace with no page chosen: its name, what it is for, and its top pages and latest changes. */
function workspaceHome(ctx, space, pages) {
  const find = screenFind(ctx);
  const words = find.q.trim().toLowerCase();
  const filtering = Boolean(words || find.kind);
  const found = filtering ? pages.filter((page) => (!find.kind || (page.kind || 'page') === find.kind) && (!words || `${page.title} ${page.body} ${(page.labels || []).join(' ')}`.toLowerCase().includes(words))) : [];
  const scope = SCOPE[space.scope || 'company'] || SCOPE.company;
  const top = pages.filter((page) => page.kind !== 'blog' && !page.parentId);
  const recent = [...pages].sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || ''))).slice(0, 8);
  const card = (page) => `<button type="button" class="doc-child" data-action="open-article" data-id="${esc(page.id)}">${pageIconMark(page) || icon(KIND_GLYPH[page.kind] || 'book')}<b>${esc(page.title)}</b><small>${esc(person(ctx.ws, page.authorId)?.name || '')} · ${esc(formatWhen(page.updated))}</small></button>`;
  return `<article class="panel-card doc-page ws-home">
    <nav class="doc-crumbs">${icon(scope[2])}<span>${esc(L(scope[0], scope[1]))}</span><span class="crumb-sep">›</span><span>${esc(space.key)}</span></nav>
    <header class="doc-head"><h1 class="doc-title"><span class="ws-badge big">${esc(spaceMark(space))}</span>${esc(space.name)}${starButton(ctx, 'space', space.id)}</h1><span class="grow"></span>
      ${space.archived ? '' : `<button type="button" class="small-button primary" data-action="add-page" data-space="${esc(space.id)}">${icon('plus')}<span>${L('새 페이지', 'New page')}</span></button>
      <button type="button" class="small-button" data-action="add-blog" data-space="${esc(space.id)}">${icon('spark')}<span>${L('소식', 'News')}</span></button>
      <button type="button" class="small-button" data-action="add-board" data-space="${esc(space.id)}">${icon('board')}<span>${L('칠판', 'Board')}</span></button>
      <button type="button" class="small-button" data-action="add-table" data-space="${esc(space.id)}">${icon('database')}<span>${L('데이터베이스', 'Database')}</span></button>`}
    </header>
    ${space.description ? `<div class="md doc-body">${renderMarkdown(space.description)}</div>` : `<p class="muted">${L('이 작업 공간에 팀의 문서를 페이지로 모읍니다. 페이지 아래에 하위 페이지를 만들어 장과 절처럼 나눌 수 있습니다.', 'Gather documents here as pages. Pages can hold child pages, like chapters and sections.')}</p>`}
    ${finderBar(ctx, [{ id: 'kind', label: L('종류', 'Kind'), options: [{ id: 'page', label: L('페이지', 'Page') }, { id: 'blog', label: L('소식', 'News') }, { id: 'board', label: L('칠판', 'Board') }, { id: 'table', label: L('데이터베이스', 'Database') }] }])}
    ${filtering ? `<section class="doc-children"><h2>${icon('search')}<span>${L('찾은 페이지', 'Pages found')}</span><span class="chip">${found.length}</span></h2>${found.length ? `<div class="doc-child-grid">${found.map(card).join('')}</div>` : `<p class="muted">${L('맞는 페이지가 없습니다.', 'No page matches.')}</p>`}</section>` : ''}
    <section class="doc-children"><h2>${icon('book')}<span>${L('페이지', 'Pages')}</span><span class="chip">${top.length}</span></h2>
      ${top.length ? `<div class="doc-child-grid">${top.map(card).join('')}</div>` : `<p class="muted">${L('아직 페이지가 없습니다.', 'No pages yet.')}</p>`}
    </section>
    ${recent.length ? `<section class="doc-children"><h2>${icon('clock')}<span>${L('최근 바뀐 페이지', 'Recently updated')}</span></h2>${recent.map((page) => `<button type="button" class="link-row" data-action="open-article" data-id="${esc(page.id)}">${pageIconMark(page) || icon(KIND_GLYPH[page.kind] || 'book')}<b>${esc(page.title)}</b><small>${esc(person(ctx.ws, page.versions?.[0]?.authorId || page.authorId)?.name || '')} · ${esc(formatWhen(page.updated))}</small></button>`).join('')}</section>` : ''}
  </article>`;
}

/** The page's files: a card per file, a drop area, and buttons to add more. */
function pageFiles(ctx, page, canEdit) {
  const list = (page.attachments || []).map((file) => `<div class="file-card">
      <span class="file-glyph">${/^image\//i.test(file.mime || '') && file.data ? `<img src="${esc(file.data)}" alt="">` : icon(fileGlyph(file))}</span>
      <span class="file-text"><a class="file-link" href="${esc(file.data || '')}" data-file="${esc(file.id)}" data-name="${esc(file.name)}" download="${esc(file.name)}">${esc(file.name)}</a><small>${esc(fileSize(file.size))}${file.authorId ? ` · ${esc(person(ctx.ws, file.authorId)?.name || '')}` : ''}${file.created ? ` · ${esc(formatWhen(file.created))}` : ''}</small></span>
      <a class="icon-button" href="${esc(file.data || '')}" download="${esc(file.name)}" title="${esc(L('내려받기', 'Download'))}" aria-label="${esc(L('내려받기', 'Download'))}">${icon('download')}</a>
      ${canEdit ? `<button type="button" class="icon-button" data-action="remove-page-file" data-id="${esc(page.id)}" data-file="${esc(file.id)}" title="${esc(L('파일 삭제', 'Remove the file'))}" aria-label="${esc(L('파일 삭제', 'Remove the file'))}">${icon('trash')}</button>` : ''}
    </div>`).join('');
  const drop = canEdit ? `<div class="file-drop" data-page-drop="${esc(page.id)}">${icon('paperclip')}<span>${L('파일을 여기로 끌어 놓거나', 'Drop files here or')}</span><button type="button" class="small-button" data-action="pick-page-file" data-id="${esc(page.id)}" data-kind="file" data-embed="0">${icon('plus')}<span>${L('파일 추가', 'Add files')}</span></button><small class="muted">${L('파일 하나에 700KB까지', 'Up to 700KB a file')}</small></div>` : '';
  return `<section class="doc-section" id="page-files"><h2>${icon('paperclip')}<span>${L('파일', 'Files')}</span><span class="chip">${(page.attachments || []).length}</span></h2>
    ${list ? `<div class="file-grid">${list}</div>` : (canEdit ? '' : empty(L('파일이 없습니다.', 'There are no files.')))}
    ${drop}
  </section>`;
}

/**
 * The page's comments as threads: each comment with its replies under it. An inline comment shows the
 * passage it is about, leads back to it in the text, and can be resolved (then its highlight goes away).
 */
function pageComments(ctx, page) {
  const editing = ctx.ui.commentEdit || '';
  const replying = ctx.ui.replyTo || '';
  const canEdit = canEditPage(page, ctx.user?.id);
  const all = page.comments || [];
  const one = (comment, reply) => {
    const who = person(ctx.ws, comment.authorId);
    const mine = comment.authorId === ctx.user?.id;
    const canDelete = mine || page.authorId === ctx.user?.id;
    if (editing === comment.id && mine) {
      return `<article class="comment editing${reply ? ' reply' : ''}" data-comment-id="${esc(comment.id)}"><header>${avatar(who)}<b>${esc(who?.name || '')}</b></header>
        <textarea id="comment-edit" rows="3">${esc(comment.body || '')}</textarea>
        <div class="inline"><span class="grow"></span><button type="button" class="small-button" data-action="cancel-page-comment">${icon('close')}<span>${L('취소', 'Cancel')}</span></button><button type="button" class="small-button primary" data-action="save-page-comment" data-id="${esc(page.id)}" data-comment="${esc(comment.id)}">${icon('save')}<span>${L('저장', 'Save')}</span></button></div></article>`;
    }
    const inline = comment.inline && !reply;
    const state = inline ? (comment.resolved
      ? `<span class="chip resolved">${icon('check')}${L('해결됨', 'Resolved')}</span>`
      : `<span class="chip inline-chip">${icon('quote')}${L('본문 댓글', 'Inline')}</span>`) : '';
    const resolve = inline && (mine || canEdit)
      ? `<button type="button" class="small-button" data-action="resolve-page-comment" data-id="${esc(page.id)}" data-comment="${esc(comment.id)}" data-on="${comment.resolved ? '0' : '1'}">${icon(comment.resolved ? 'restore' : 'check')}<span>${comment.resolved ? L('다시 열기', 'Reopen') : L('해결', 'Resolve')}</span></button>`
      : '';
    const quote = comment.quote
      ? (inline && !comment.resolved
        ? `<button type="button" class="comment-quote" data-action="jump-inline" data-comment="${esc(comment.id)}" title="${esc(L('본문에서 보기', 'Show it in the page'))}">${esc(comment.quote)}</button>`
        : `<blockquote>${esc(comment.quote)}</blockquote>`)
      : '';
    return `<article class="comment${reply ? ' reply' : ''}${comment.resolved ? ' is-resolved' : ''}${ctx.ui.inlineActive === comment.id ? ' flash' : ''}" data-comment-id="${esc(comment.id)}"><header>${avatar(who)}<b>${esc(who?.name || '')}</b><small>${esc(formatWhen(comment.created))}${comment.edited ? ` · ${L('고침', 'edited')}` : ''}</small>${state}<span class="grow"></span>
      ${resolve}
      ${!reply ? `<button type="button" class="icon-button" data-action="reply-page-comment" data-comment="${esc(comment.id)}" title="${esc(L('답글', 'Reply'))}" aria-label="${esc(L('답글', 'Reply'))}">${icon('comment')}</button>` : ''}
      ${mine ? `<button type="button" class="icon-button" data-action="edit-page-comment" data-comment="${esc(comment.id)}" title="${esc(L('고치기', 'Edit'))}" aria-label="${esc(L('고치기', 'Edit'))}">${icon('pencil')}</button>` : ''}
      ${canDelete ? `<button type="button" class="icon-button" data-action="delete-page-comment" data-id="${esc(page.id)}" data-comment="${esc(comment.id)}" title="${esc(L('삭제', 'Delete'))}" aria-label="${esc(L('삭제', 'Delete'))}">${icon('trash')}</button>` : ''}</header>
      ${quote}<div class="md">${markMentions(renderMarkdown(comment.body || ''), ctx.ws.users)}</div>${reactionBar(ctx, comment, 'page', Boolean(ctx.user), page.id)}</article>`;
  };
  const threads = all.filter((comment) => !comment.replyTo).map((comment) => {
    const replies = all.filter((item) => item.replyTo === comment.id).map((item) => one(item, true)).join('');
    const box = replying === comment.id
      ? `<div class="reply-box"><textarea id="reply-text" rows="2" placeholder="${esc(L('답글. @이름으로 사람을 부릅니다.', 'Reply. @name mentions someone.'))}"></textarea><div class="inline"><span class="grow"></span><button type="button" class="small-button" data-action="cancel-reply">${icon('close')}<span>${L('취소', 'Cancel')}</span></button><button type="button" class="small-button primary" data-action="send-reply" data-id="${esc(page.id)}" data-comment="${esc(comment.id)}">${icon('comment')}<span>${L('답글 남기기', 'Reply')}</span></button></div></div>`
      : '';
    return `<div class="comment-thread">${one(comment, false)}${replies || box ? `<div class="comment-replies">${replies}${box}</div>` : ''}</div>`;
  }).join('');
  const open = all.filter((comment) => comment.inline && !comment.resolved && !comment.replyTo).length;
  return `<section class="doc-section" id="page-comments"><h2>${icon('comment')}<span>${L('댓글', 'Comments')}</span><span class="chip">${all.length}</span>${open ? `<span class="chip inline-chip">${icon('quote')}${L(`본문 댓글 ${open}`, `${open} inline`)}</span>` : ''}</h2>
    <p class="muted comment-hint">${L('본문에서 글을 골라 그 부분에 댓글을 달 수 있습니다.', 'Select text in the page to comment on that passage.')}</p>
    ${threads || `<p class="muted">${L('첫 댓글을 남기세요.', 'Be the first to comment.')}</p>`}
    <div class="comment-box">${avatar(ctx.user)}<div class="comment-input">
      <textarea id="page-comment" rows="3" placeholder="${esc(L('댓글을 쓰세요. @이름으로 사람을 부르고, Ctrl+Enter로 남깁니다.', 'Write a comment. @name mentions someone; Ctrl+Enter posts it.'))}"></textarea>
      <div class="inline"><input id="page-quote" placeholder="${esc(L('인용할 문장 (선택)', 'Quote (optional)'))}"><button type="button" class="button primary" data-action="comment-page" data-id="${esc(page.id)}">${icon('comment')}<span>${L('댓글 남기기', 'Comment')}</span></button></div>
    </div></div>
  </section>`;
}

/** Two versions of a page side by side as one list: removed lines red, added lines green. */
function versionCompare(ctx, page) {
  const pick = ctx.ui.pageCompare;
  const all = [{ id: 'current', title: page.title, body: page.body, at: page.updated, authorId: page.authorId }, ...(page.versions || [])];
  const label = (item, at) => (item.id === 'current' ? L('지금', 'Now') : `v${all.length - at} · ${formatWhen(item.at)}`);
  const from = all.find((item) => item.id === pick.from) || all[1] || all[0];
  const to = all.find((item) => item.id === pick.to) || all[0];
  const choose = (field, chosen) => `<select data-choose="compare-${field}" data-id="${esc(page.id)}">${all.map((item, at) => `<option value="${esc(item.id)}"${item.id === chosen.id ? ' selected' : ''}>${esc(label(item, at))}</option>`).join('')}</select>`;
  const titleLine = from.title !== to.title ? `<p class="diff-title"><del>${esc(from.title)}</del> → <ins>${esc(to.title)}</ins></p>` : '';
  const parts = diffLines(from.body, to.body);
  const stats = diffStats(parts);
  // Long runs of unchanged lines fold to three lines of context on each side.
  const rows = [];
  parts.forEach((part, at) => {
    if (part.type === 'same') {
      const near = parts.slice(Math.max(0, at - 3), at + 4).some((other) => other.type !== 'same');
      if (!near) { if (rows.at(-1) !== '…') rows.push('…'); return; }
    }
    rows.push(part);
  });
  const body = rows.map((row) => (row === '…'
    ? '<div class="diff-line fold">⋯</div>'
    : `<div class="diff-line ${row.type}"><span class="diff-mark">${row.type === 'add' ? '+' : row.type === 'del' ? '−' : ''}</span><span>${esc(row.text) || '&nbsp;'}</span></div>`)).join('');
  return `<section class="version-compare">
    <header><b>${icon('columns')}<span>${L('판 비교', 'Compare versions')}</span></b>${choose('from', from)}<span>→</span>${choose('to', to)}
      <span class="diff-stats"><ins>+${stats.added}</ins> <del>−${stats.removed}</del></span><span class="grow"></span>
      <button type="button" class="icon-button" data-action="compare-close" title="${esc(L('닫기', 'Close'))}" aria-label="${esc(L('닫기', 'Close'))}">${icon('close')}</button></header>
    ${titleLine}
    <div class="diff-body">${stats.added || stats.removed ? body : `<p class="muted">${L('본문이 같습니다.', 'The text is the same.')}</p>`}</div>
  </section>`;
}

export function knowledgeView(ctx) {
  // Pages live in workspaces (spaces): the company's (everyone), each team's (its members), each project's (its people)
  // and any number made by hand. The left navigation lists them with their pages; this screen shows one, and
  // the right panel holds the workspace's or the page's properties.
  const spaces = visibleSpaces(ctx.ws, ctx.user?.id);
  const space = spaces.find((item) => item.id === ctx.ui.spaceId) || spaces.find((item) => item.projectId && item.projectId === ctx.project?.id) || spaces[0];
  if (space && ctx.ui.spaceId !== space.id) ctx.ui.spaceId = space.id;
  const pages = space ? pagesIn(ctx.ws, space.id, ctx.user?.id) : [];
  // An archived page is not in the tree but opens from a link or the workspace's archived list.
  const archivedOpen = space && ctx.ui.articleId ? pagesIn(ctx.ws, space.id, ctx.user?.id, { archived: true }).find((page) => page.id === ctx.ui.articleId && page.archived) : null;
  const shared = ctx.ui.shareToken ? (ctx.ws.articles || []).find((page) => page.shareToken === ctx.ui.shareToken && !page.trashed) : null;
  // A page linked from a project the person takes part in, in a workspace they do not see: read only.
  const linkedPage = !pages.some((page) => page.id === ctx.ui.articleId) && !archivedOpen ? linkedOnlyPage(ctx) : null;
  if (linkedPage) return linkedPageView(ctx, linkedPage);
  const open = pages.find((page) => page.id === ctx.ui.articleId) || archivedOpen || shared || null;
  if (!space) {
    return `<div class="ws-layout solo"><div class="ws-main"><div class="center-empty">${icon('layers')}<p>${L('작업 공간을 만들어 페이지를 모으세요.', 'Create a workspace to gather pages.')}</p><button type="button" class="button primary" data-action="ws-create-start">${icon('plus')}<span>${L('새 작업 공간', 'New workspace')}</span></button></div></div></div>`;
  }
  if (!open) return `<div class="ws-layout solo"><div class="ws-main">${workspaceHome(ctx, space, pages)}</div></div>`;
  const mayEdit = canEditPage(open, ctx.user?.id) && !inArchivedSpace(ctx.ws, open);
  // A locked page reads only, until someone who may edit it unlocks it.
  const canEdit = mayEdit && !open.locked;
  // A page opens ready to write for anyone who may edit it; "Preview" shows it as readers see it
  // (with live issue lists and highlighted mentions).
  const reading = !canEdit || ctx.ui.pageView === 'read';
  const editor = reading ? '' : docEditor(ctx, open);
  const freshEdit = open.editorId && open.editorId !== ctx.user?.id && Date.now() - Date.parse(open.editorAt || 0) < 120000;
  const compare = ctx.ui.pageCompare?.pageId === open.id ? versionCompare(ctx, open) : '';
  const board = open.kind === 'board' ? `<div class="card-grid">${(open.shapes || []).map((shape) => `<div class="panel-card"><b>${esc(shape.text)}</b>${canEdit ? `<button type="button" class="icon-button" data-action="remove-shape" data-id="${esc(open.id)}" data-shape="${esc(shape.id)}">${icon('trash')}</button>` : ''}</div>`).join('')}</div>${canEdit ? `<div class="inline"><input id="shape-text" placeholder="${esc(L('상자', 'Box'))}"><button type="button" class="button" data-action="add-shape" data-id="${esc(open.id)}">${icon('plus')}<span>${L('상자', 'Box')}</span></button></div>` : ''}` : '';
  // A table page is a database: views, typed properties, records that open as pages (ui/database.js).
  const table = open.kind === 'table' ? databaseView(ctx, open, canEdit && !open.archived) : '';
  const crumbs = [`<button type="button" class="crumb" data-action="open-workspace" data-id="${esc(space.id)}">${esc(space.name)}</button>`, ...pageTrail(pages, open).map((page) => `<button type="button" class="crumb" data-action="open-article" data-id="${esc(page.id)}">${esc(page.title)}</button>`)];
  const children = pages.filter((page) => page.parentId === open.id && page.kind !== 'blog');
  const childList = open.kind !== 'blog' ? `<section class="doc-children"><h2>${icon('layers')}<span>${L('하위 페이지', 'Child pages')}</span><span class="chip">${children.length}</span></h2>
      ${children.length ? `<div class="doc-child-grid">${children.map((page) => `<button type="button" class="doc-child" data-action="open-article" data-id="${esc(page.id)}">${pageIconMark(page) || icon(KIND_GLYPH[page.kind] || 'book')}<b>${esc(page.title)}</b><small>${esc(person(ctx.ws, page.authorId)?.name || '')} · ${esc(formatWhen(page.updated))}</small></button>`).join('')}</div>` : `<p class="muted">${L('하위 페이지가 없습니다. 이 페이지 아래에 장, 절처럼 나눠 쓸 페이지를 만들 수 있습니다.', 'No child pages yet. Add pages under this one, like chapters and sections.')}</p>`}
      ${canEdit && open.kind === 'page' ? `<button type="button" class="button" data-action="add-child" data-id="${esc(open.id)}">${icon('plus')}<span>${L('하위 페이지 추가', 'Add a child page')}</span></button>` : ''}
    </section>` : '';
  const mode = canEdit ? `<div class="seg doc-mode" role="group" aria-label="${esc(L('보기', 'View'))}">
      <button type="button" class="small-button${reading ? '' : ' primary'}" data-action="page-mode" data-id="edit">${icon('pencil')}<span>${L('편집', 'Edit')}</span></button>
      <button type="button" class="small-button${reading ? ' primary' : ''}" data-action="page-mode" data-id="read">${icon('eye')}<span>${L('미리 보기', 'Preview')}</span></button>
    </div>` : '';
  const article = `<article class="panel-card doc-page">
    <nav class="doc-crumbs" aria-label="${esc(L('위치', 'Location'))}">${icon('layers')}${crumbs.map((item, at) => (at ? `<span class="crumb-sep">›</span>${item}` : item)).join('')}${starButton(ctx, 'page', open.id)}<span class="grow"></span><span id="live-people" class="live-people" hidden></span>${assistantOn(ctx.ws) && open.kind !== 'table' ? `<button type="button" class="small-button assist-open" data-action="page-assist" data-id="${esc(open.id)}" title="${esc(L('AI 도우미: 요약, 다듬기, 번역, 질문, 초안 (선택한 글이 있으면 그 글에)', 'AI assistant: summarize, improve, translate, ask, draft (on the selected text, if any)'))}">${icon('sparkles')}<span>${L('AI', 'AI')}</span></button>` : ''}${mode}${itemActions(canEdit ? { action: 'save-page', attrs: `data-id="${esc(open.id)}"` } : null, { action: 'close-page', attrs: `data-id="${esc(open.id)}"` })}${canEdit ? `<button type="button" class="icon-button doc-trash" data-action="delete-article" data-id="${esc(open.id)}" title="${esc(L('휴지통으로 삭제', 'Move to the trash'))}" aria-label="${esc(L('휴지통으로 삭제', 'Move to the trash'))}">${icon('trash')}</button>` : ''}</nav>
    ${pageLook(ctx, open, canEdit && !open.archived)}
    ${editor ? '' : `<h1 class="doc-title">${esc(open.title)}</h1>`}
    ${open.archived ? `<p class="banner archived-banner">${icon('box')}<span>${esc(L(`보관한 페이지입니다 (${formatWhen(open.archivedAt)}, ${person(ctx.ws, open.archivedBy)?.name || ''}). 읽기만 할 수 있습니다.`, `This page is archived (${formatWhen(open.archivedAt)}, ${person(ctx.ws, open.archivedBy)?.name || ''}). It is read only.`))}</span>${canEditPage({ ...open, archived: false }, ctx.user?.id) && !open.archivedWith ? `<button type="button" class="small-button" data-action="archive-page" data-id="${esc(open.id)}" data-on="">${icon('restore')}<span>${L('보관 해제', 'Unarchive')}</span></button>` : ''}</p>` : ''}
    ${open.locked ? `<p class="banner lock-banner">${icon('lock')}<span>${esc(L(`잠긴 페이지입니다 (${person(ctx.ws, open.locked.by)?.name || ''}, ${formatWhen(open.locked.at)}). 실수로 바뀌지 않도록 읽기만 할 수 있습니다.`, `This page is locked (${person(ctx.ws, open.locked.by)?.name || ''}, ${formatWhen(open.locked.at)}) so it is not changed by mistake. It reads only.`))}</span>${mayEdit ? `<button type="button" class="small-button" data-action="page-lock" data-id="${esc(open.id)}" data-on="0">${icon('unlock')}<span>${L('잠금 풀기', 'Unlock')}</span></button>` : ''}</p>` : ''}
    ${freshEdit ? `<p class="banner">${esc(L(`${person(ctx.ws, open.editorId)?.name || ''} 님도 이 페이지를 쓰고 있습니다.`, `${person(ctx.ws, open.editorId)?.name || 'Someone'} is also writing this page.`))}</p>` : ''}
    ${compare}
    ${editor || `<div class="md doc-body reading" data-page="${esc(open.id)}">${embedDatabases(ctx, expandIssueMacros(markMentions(renderMarkdown(expandPage(ctx.ws, open, ctx.user?.id), open.attachments || []), ctx.ws.users), ctx, open), open)}</div>`}
    ${board}${table}
    ${editor ? `<div class="doc-save-bar">${itemActions({ action: 'save-page', attrs: `data-id="${esc(open.id)}"` }, { action: 'close-page', attrs: `data-id="${esc(open.id)}"` })}</div>` : ''}
    ${childList}
    ${backlinkSection(ctx, open)}
    ${pageFiles(ctx, open, canEdit)}
    ${pageComments(ctx, open)}</article>`;
  return `<div class="ws-layout solo"><div class="ws-main">${article}</div></div>`;
}

const BACKLINK_KIND = { link: ['링크', 'Link'], include: ['포함', 'Included'], database: ['데이터베이스', 'Database'], synced: ['동기화 블록', 'Synced block'] };

/** The pages that point at this one (links, includes, embedded databases, synced blocks), that the reader may open. */
function backlinkSection(ctx, page) {
  const found = backlinks(ctx.ws, page, ctx.user?.id);
  if (!found.length) return '';
  return `<section class="doc-backlinks" data-fold="page-backlinks"><h2>${icon('link')}<span>${L('이 페이지를 가리키는 페이지', 'Pages that point here')}</span><span class="chip">${found.length}</span></h2>
    <ul class="backlink-list">${found.map(({ page: other, kinds }) => `<li><button type="button" class="backlink" data-action="open-article" data-id="${esc(other.id)}" data-space="${esc(other.spaceId || '')}">${pageIconMark(other) || icon(KIND_GLYPH[other.kind] || 'book')}<b>${esc(other.title)}</b><span class="backlink-kinds">${kinds.map((kind) => `<span class="chip">${esc(L(...BACKLINK_KIND[kind]))}</span>`).join('')}</span><small>${esc(formatWhen(other.updated))}</small></button></li>`).join('')}</ul>
  </section>`;
}

/** Locking and publishing a page (in its details panel). */
function publishSection(ctx, open) {
  const mayEdit = canEditPage(open, ctx.user?.id) && !inArchivedSpace(ctx.ws, open);
  const lock = open.locked
    ? `<div class="info-row">${icon('lock')}<span>${L('잠금', 'Locked')}</span><b>${esc(person(ctx.ws, open.locked.by)?.name || '')} · ${esc(formatWhen(open.locked.at))}</b></div>`
    : `<div class="info-row">${icon('unlock')}<span>${L('잠금', 'Locked')}</span><b>${esc(L('꺼짐', 'Off'))}</b></div>`;
  const lockButton = mayEdit ? `<button type="button" class="small-button${open.locked ? ' primary' : ''}" data-action="page-lock" data-id="${esc(open.id)}" data-on="${open.locked ? '0' : '1'}" title="${esc(L('잠그면 편집자도 내용을 바꿀 수 없고, 편집할 수 있는 사람이 풀 수 있습니다.', 'Locked, not even editors change it; anyone who may edit can unlock it.'))}">${icon(open.locked ? 'unlock' : 'lock')}<span>${open.locked ? L('잠금 풀기', 'Unlock') : L('페이지 잠그기', 'Lock the page')}</span></button>` : '';
  const site = open.publish ? publicPages(ctx.ws) : null;
  const path = site ? publicPath(ctx.ws, open.id, site) : '';
  const url = path ? `${dataUrl()}${path}` : '';
  // A page under a published page that goes along shows its address too (it is published with it).
  const inherited = !open.publish ? publicPages(ctx.ws).get(open.id) : null;
  const inheritedUrl = inherited ? `${dataUrl()}${publicPath(ctx.ws, open.id)}` : '';
  const closed = open.restricted || open.status === 'draft';
  let publish = '';
  if (open.publish) {
    publish = `<div class="publish-box">
      <label class="prop"><span>${L('주소 이름', 'Address name')}</span><input data-publish="slug" data-id="${esc(open.id)}" value="${esc(open.publish.slug)}" ${mayEdit ? '' : 'disabled'} spellcheck="false"></label>
      <div class="publish-url"><input readonly value="${esc(url)}" aria-label="${esc(L('공개 주소', 'Public address'))}"><button type="button" class="icon-button" data-action="publish-copy" data-url="${esc(url)}" title="${esc(L('주소 복사', 'Copy the address'))}">${icon('copy')}</button><button type="button" class="icon-button" data-action="publish-open" data-url="${esc(url)}" title="${esc(L('브라우저에서 열기', 'Open in the browser'))}">${icon('globe')}</button></div>
      <label class="check"><input type="checkbox" data-publish="children" data-id="${esc(open.id)}" ${open.publish.children ? 'checked' : ''} ${mayEdit ? '' : 'disabled'}><span>${L('하위 페이지도 함께 (목차가 있는 사이트)', 'Sub-pages too (a site with a page list)')}</span></label>
      <label class="check"><input type="checkbox" data-publish="index" data-id="${esc(open.id)}" ${open.publish.index ? 'checked' : ''} ${mayEdit ? '' : 'disabled'}><span>${L('검색 엔진에 보이기', 'Let search engines list it')}</span></label>
      <p class="muted small">${esc(L('다른 컴퓨터에서는 주소의 127.0.0.1 대신 이 데이터 서비스 컴퓨터의 주소로 엽니다. 초안·제한 페이지와 공개하지 않은 다른 페이지는 보이지 않습니다.', 'From another computer, use the address of the computer running the data service instead of 127.0.0.1. Drafts, restricted pages and pages not published stay hidden.'))}</p>
      ${mayEdit ? `<button type="button" class="small-button danger" data-action="page-publish" data-id="${esc(open.id)}" data-on="0">${icon('close')}<span>${L('게시 중지', 'Stop publishing')}</span></button>` : ''}
    </div>`;
  } else if (inherited) {
    publish = `<p class="muted small">${esc(L(`"${inherited.root.title}" 페이지와 함께 게시되어 있습니다.`, `Published along with "${inherited.root.title}".`))}</p><div class="publish-url"><input readonly value="${esc(inheritedUrl)}" aria-label="${esc(L('공개 주소', 'Public address'))}"><button type="button" class="icon-button" data-action="publish-copy" data-url="${esc(inheritedUrl)}">${icon('copy')}</button><button type="button" class="icon-button" data-action="publish-open" data-url="${esc(inheritedUrl)}">${icon('globe')}</button></div>`;
  } else if (mayEdit && open.kind !== 'board') {
    publish = closed
      ? `<p class="muted small">${esc(L('초안이나 제한된 페이지는 웹에 게시할 수 없습니다.', 'A draft or a restricted page cannot be published.'))}</p>`
      : `<button type="button" class="small-button" data-action="page-publish" data-id="${esc(open.id)}" data-on="1" title="${esc(L('로그인 없이 누구나 읽을 수 있는 웹 페이지로 엽니다.', 'Opens it as a web page anyone can read without signing in.'))}">${icon('globe')}<span>${L('웹에 게시', 'Publish to the web')}</span></button>`;
  } else {
    publish = `<p class="muted small">${esc(L('게시하지 않았습니다.', 'Not published.'))}</p>`;
  }
  return `<section data-fold="page-publish"><h3>${icon('globe')}<span>${L('잠금과 게시', 'Lock & publish')}</span></h3>
    ${lock}${lockButton ? `<div class="info-actions">${lockButton}</div>` : ''}
    <div class="publish-head">${icon('globe')}<b>${L('웹에 게시', 'Publish to the web')}</b>${open.publish || inherited ? `<span class="chip ok">${L('게시 중', 'Live')}</span>` : ''}</div>
    ${publish}
  </section>`;
}

/** The open page when the person reads it only through a project's link (not through its workspace). */
function linkedOnlyPage(ctx) {
  if (!ctx.ui.articleId) return null;
  const page = (ctx.ws.articles || []).find((item) => item.id === ctx.ui.articleId);
  if (!page || page.trashed) return null;
  const space = (ctx.ws.spaces || []).find((item) => item.id === page.spaceId);
  if (visibleSpaces(ctx.ws, ctx.user?.id).some((item) => item.id === space?.id)) return null;
  return canReadPage(ctx.ws, page, ctx.user?.id) ? page : null;
}

function linkedPageView(ctx, page) {
  const space = (ctx.ws.spaces || []).find((item) => item.id === page.spaceId);
  return `<div class="ws-layout solo"><div class="ws-main"><article class="panel-card doc-page">
    <nav class="doc-crumbs">${icon('link')}<span>${esc(space?.name || '')}</span><span class="crumb-sep">›</span><span>${esc(page.title)}</span></nav>
    <p class="banner">${icon('eye')}<span>${esc(L('과제의 링크로 읽는 페이지입니다. 고치려면 이 작업 공간의 사람이어야 합니다.', 'You read this page through a project\'s link. To change it you must belong to its workspace.'))}</span></p>
    <h1 class="doc-title">${esc(page.title)}</h1>
    <div class="md doc-body reading" data-page="${esc(page.id)}">${embedDatabases(ctx, expandIssueMacros(markMentions(renderMarkdown(expandPage(ctx.ws, page, ctx.user?.id), page.attachments || []), ctx.ws.users), ctx, page), page)}</div>
  </article></div></div>`;
}

const WHERE = (space) => (space.scope === 'personal' ? (space.shared ? 'personal:shared' : 'personal') : space.scope === 'team' && space.teamId ? `team:${space.teamId}` : '');

/** The workspace shown on the Pages screen (when no page is open), if the signed-in person may see it. */
export function openSpaceOf(ctx) {
  if (ctx.ui.view !== 'knowledge') return null;
  const spaces = visibleSpaces(ctx.ws, ctx.user?.id);
  return spaces.find((item) => item.id === ctx.ui.spaceId) || null;
}

/**
 * Turns a panel's titled sections (<section data-fold="id"><h3>title</h3>…</section>) into foldable boxes,
 * the same as the left navigation's.
 */
function foldSections(ctx, html) {
  return html.replace(/<section data-fold="([^"]+)"([^>]*)><h3>([\s\S]*?)<\/h3>([\s\S]*?)<\/section>/g, (_match, id, attrs, head, body) => foldBox(ctx, 'side', id, head, body, { attrs }));
}

/** The right panel beside a workspace: its name, description, who sees it, its trash, and deleting it. */
export function spaceInfoPanel(ctx) {
  return foldSections(ctx, spaceInfoHtml(ctx));
}

function spaceInfoHtml(ctx) {
  const space = openSpaceOf(ctx);
  if (!space) return '';
  const manage = isWorkspaceAdmin(ctx.user) || space.authorId === ctx.user?.id;
  const pages = pagesIn(ctx.ws, space.id, ctx.user?.id);
  const trash = trashedPages(ctx.ws, space.id, ctx.user?.id);
  const archived = archivedPages(ctx.ws, space.id, ctx.user?.id);
  const teams = (ctx.ws.teams || []);
  // Projects do not own a workspace; the ones that link it are listed (their people may read it).
  const linking = linkingProjects(ctx.ws, 'space', space.id);
  const where = WHERE(space);
  const scopeName = { company: L('회사 전체', 'Whole company'), team: L('팀', 'Team'), personal: L('개인 공간', 'Personal space') }[space.scope || 'company'] || L('회사 전체', 'Whole company');
  const whereText = space.scope === 'team' ? (teams.find((team) => team.id === space.teamId)?.name || '')
    : space.scope === 'personal' ? (space.shared ? L('모두 봅니다', 'Everyone') : `${person(ctx.ws, space.ownerId)?.name || ''} ${L('만 봅니다', 'only')}`)
    : L('모두 봅니다', 'Everyone');
  const row = (glyph, label, value) => `<div class="info-row">${icon(glyph)}<span>${esc(label)}</span><b>${value}</b></div>`;
  const latest = [...pages].sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))[0];
  const popular = pages.filter((page) => Number(page.views) > 0).sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0)).slice(0, 5);
  const whereSelect = space.scope === 'personal' ? `<select data-space-field="where" data-id="${esc(space.id)}" aria-label="${esc(L('보는 사람', 'Who sees it'))}">
      <option value="personal"${where === 'personal' ? ' selected' : ''}>${esc(L('나만', 'Only me'))}</option>
      <option value="personal:shared"${where === 'personal:shared' ? ' selected' : ''}>${esc(L('회사 전체 — 모두 읽기', 'Whole company — everyone reads'))}</option>
    </select>` : `<select data-space-field="where" data-id="${esc(space.id)}" aria-label="${esc(L('보는 사람', 'Who sees it'))}">
      <option value=""${where ? '' : ' selected'}>${esc(L('회사 전체 — 모두', 'Whole company — everyone'))}</option>
      ${teams.length ? `<optgroup label="${esc(L('팀 — 팀원만', 'A team — its members'))}">${teams.map((team) => `<option value="team:${esc(team.id)}"${where === `team:${team.id}` ? ' selected' : ''}>${esc(team.name)}</option>`).join('')}</optgroup>` : ''}
    </select>`;
  return `<div class="page-info space-info">
    <section data-fold="space-main"><h3>${icon('layers')}<span>${L('작업 공간', 'Workspace')}</span></h3>
      ${manage ? `<label class="prop"><span>${L('이름', 'Name')}</span><input data-space-field="name" data-id="${esc(space.id)}" value="${esc(space.name)}" aria-label="${esc(L('이름', 'Name'))}"></label>
      <label class="prop prop-top"><span>${L('설명', 'Description')}</span><textarea data-space-field="description" data-id="${esc(space.id)}" rows="4" placeholder="${esc(L('이 작업 공간에 무엇을 모으는지', 'What this workspace gathers'))}">${esc(space.description || '')}</textarea></label>
      <label class="prop"><span>${L('보는 사람', 'Who sees it')}</span>${whereSelect}</label>` : `${row('tag', L('이름', 'Name'), esc(space.name))}${row('eye', L('보는 사람', 'Who sees it'), esc(`${scopeName} · ${whereText}`))}`}
    </section>
    <section data-fold="space-details"><h3>${icon('info')}<span>${L('정보', 'Details')}</span></h3>
      ${row('idCard', L('키', 'Key'), esc(space.key))}
      ${row('user', L('만든 사람', 'Created by'), esc(person(ctx.ws, space.authorId)?.name || L('없음', 'None')))}
      ${row('book', L('페이지', 'Pages'), String(pages.length))}
      ${row('folder', L('링크한 과제', 'Linked from'), linking.length ? linking.map((item) => esc(`${item.key} · ${item.name}`)).join('<br>') : esc(L('없음', 'None')))}
      ${row('clock', L('마지막 변경', 'Last change'), latest ? `${esc(formatWhen(latest.updated))}<small>${esc(latest.title)}</small>` : esc(L('없음', 'None')))}
      ${space.archived ? `<p class="archived-note">${icon('box')}<span>${esc(L(`보관한 작업 공간입니다 (${formatWhen(space.archivedAt)}). 페이지는 읽을 수만 있습니다.`, `This workspace is archived (${formatWhen(space.archivedAt)}). Its pages can only be read.`))}</span></p>` : ''}
      ${manage ? `<div class="info-actions"><button type="button" class="small-button" data-action="archive-space" data-id="${esc(space.id)}" data-on="${space.archived ? '' : '1'}" title="${esc(space.archived ? L('작업 공간을 다시 목록에 놓고 고칠 수 있게 합니다', 'Put the workspace back in the list and allow changes') : L('작업 공간을 목록에서 치우고 읽기 전용으로 둡니다 (지우지 않음)', 'Take the workspace out of the list and keep it read-only (nothing is deleted)'))}">${icon(space.archived ? 'restore' : 'box')}<span>${space.archived ? L('작업 공간 되살리기', 'Restore the workspace') : L('작업 공간 보관', 'Archive the workspace')}</span></button></div>` : ''}
      <div class="info-actions"><button type="button" class="small-button${(space.watchers || []).includes(ctx.user?.id) ? ' primary' : ''}" data-action="watch-space" data-id="${esc(space.id)}" title="${esc(L('이 작업 공간의 새 페이지, 수정, 댓글을 알림으로 받습니다', 'Get notices of new pages, changes and comments in this workspace'))}">${icon('bell')}<span>${(space.watchers || []).includes(ctx.user?.id) ? L('작업 공간 관찰 중', 'Watching the workspace') : L('작업 공간 관찰', 'Watch the workspace')}</span></button></div>
    </section>
    ${popular.length ? `<section data-fold="space-popular"><h3>${icon('chart')}<span>${L('많이 본 페이지', 'Most viewed')}</span></h3>
      ${popular.map((page) => `<button type="button" class="link-row" data-action="open-article" data-id="${esc(page.id)}">${icon('book')}<span>${esc(page.title)}</span><small>${esc(L(`${page.views}회`, `${page.views} view${page.views === 1 ? '' : 's'}`))}</small></button>`).join('')}
    </section>` : ''}
    ${space.archived ? '' : `<section data-fold="space-create"><h3>${icon('plus')}<span>${L('만들기', 'Create')}</span></h3>
      <div class="info-actions">
        <button type="button" class="small-button primary" data-action="add-page" data-space="${esc(space.id)}">${icon('book')}<span>${L('새 페이지', 'New page')}</span></button>
        <button type="button" class="small-button" data-action="add-blog" data-space="${esc(space.id)}">${icon('spark')}<span>${L('소식', 'News')}</span></button>
        <button type="button" class="small-button" data-action="add-board" data-space="${esc(space.id)}">${icon('board')}<span>${L('칠판', 'Board')}</span></button>
        <button type="button" class="small-button" data-action="add-table" data-space="${esc(space.id)}">${icon('database')}<span>${L('데이터베이스', 'Database')}</span></button>
      </div>
    </section>`}
    <section data-fold="space-archived"><h3>${icon('box')}<span>${L('보관한 페이지', 'Archived pages')}</span><span class="chip">${archived.length}</span></h3>
      ${archived.length ? archived.map((page) => `<div class="version-row"><button type="button" class="version-text" data-action="open-article" data-id="${esc(page.id)}"><b>${esc(page.title)}</b><small>${esc(formatWhen(page.archivedAt))}</small></button>${canEditPage({ ...page, archived: false }, ctx.user?.id) ? `<button type="button" class="icon-button" data-action="archive-page" data-id="${esc(page.id)}" data-on="" title="${esc(L('보관 해제', 'Unarchive'))}" aria-label="${esc(L('보관 해제', 'Unarchive'))}">${icon('restore')}</button>` : ''}</div>`).join('') : `<p class="muted">${L('보관한 페이지가 없습니다.', 'No archived pages.')}</p>`}
    </section>
    <section data-fold="space-trash"><h3>${icon('trash')}<span>${L('휴지통', 'Trash')}</span><span class="chip">${trash.length}</span></h3>
      ${trash.length ? trash.map((page) => `<div class="version-row"><span class="version-text"><b>${esc(page.title)}</b><small>${esc(formatWhen(page.updated))}</small></span><button type="button" class="icon-button" data-action="restore-trashed" data-id="${esc(page.id)}" title="${esc(L('되돌리기', 'Restore'))}" aria-label="${esc(L('되돌리기', 'Restore'))}">${icon('restore')}</button><button type="button" class="icon-button" data-action="purge-page" data-id="${esc(page.id)}" title="${esc(L('영구 삭제', 'Delete for good'))}" aria-label="${esc(L('영구 삭제', 'Delete for good'))}">${icon('trash')}</button></div>`).join('') : `<p class="muted">${L('휴지통이 비어 있습니다.', 'The trash is empty.')}</p>`}
    </section>
    ${manage ? `<section class="side-foot"><button type="button" class="small-button danger" data-action="delete-workspace" data-id="${esc(space.id)}">${icon('trash')}<span>${L('작업 공간 삭제', 'Delete the workspace')}</span></button></section>` : ''}
  </div>`;
}

/** The open page, if the Pages screen shows one the signed-in person may read. */
export function openPageOf(ctx) {
  if (ctx.ui.view !== 'knowledge' || !ctx.ui.articleId) return null;
  const page = (ctx.ws.articles || []).find((item) => item.id === ctx.ui.articleId);
  if (!page || page.trashed) return null;
  if (ctx.ui.shareToken && page.shareToken === ctx.ui.shareToken) return page;
  const space = visibleSpaces(ctx.ws, ctx.user?.id).find((item) => item.id === page.spaceId);
  return space && pagesIn(ctx.ws, space.id, ctx.user?.id, { archived: true }).some((item) => item.id === page.id) ? page : null;
}

/** The right panel beside an open page: where it sits, who made it, its state, sharing, exports and versions. */
export function pageInfoPanel(ctx) {
  return foldSections(ctx, pageInfoHtml(ctx));
}

function pageInfoHtml(ctx) {
  const open = openPageOf(ctx);
  if (!open) return '';
  const canEdit = canEditPage(open, ctx.user?.id) && !inArchivedSpace(ctx.ws, open);
  const owner = open.authorId === ctx.user?.id;
  const pages = pagesIn(ctx.ws, open.spaceId, ctx.user?.id);
  const space = (ctx.ws.spaces || []).find((item) => item.id === open.spaceId);
  const statusName = { draft: L('초안', 'Draft'), review: L('검토', 'Review'), current: L('게시', 'Published') };
  const kindName = { blog: L('소식', 'News'), board: L('칠판', 'Board'), table: L('데이터베이스', 'Database'), page: L('페이지', 'Page') }[open.kind] || L('페이지', 'Page');
  const liked = (open.likes || []).includes(ctx.user?.id);
  const watching = (open.watchers || []).includes(ctx.user?.id);
  const lastBy = open.versions?.[0]?.authorId || open.authorId;
  const row = (glyph, label, value) => `<div class="info-row">${icon(glyph)}<span>${esc(label)}</span><b>${value}</b></div>`;
  const people = (ctx.ws.users || []).filter((user) => user.active !== false && user.id !== open.authorId).map((user) => `<option value="${esc(user.id)}">${esc(user.name)}</option>`).join('');
  const named = (ids) => (ids || []).map((id) => person(ctx.ws, id)?.name).filter(Boolean).map(esc).join(', ') || esc(L('없음', 'None'));
  const versions = (open.versions || []).map((version, at) => `<div class="version-row"><span class="version-no">v${(open.versions || []).length - at}</span><span class="version-text"><b>${esc(version.title)}</b><small>${esc(person(ctx.ws, version.authorId)?.name || '')} · ${esc(formatWhen(version.at))}</small></span><button type="button" class="icon-button" data-action="compare-page" data-id="${esc(open.id)}" data-from="${esc(version.id)}" data-to="current" title="${esc(L('지금과 비교', 'Compare with now'))}" aria-label="${esc(L('지금과 비교', 'Compare with now'))}">${icon('columns')}</button>${canEdit ? `<button type="button" class="icon-button" data-action="restore-page" data-id="${esc(open.id)}" data-version="${esc(version.id)}" title="${esc(L('이 판으로 되돌리기', 'Restore this version'))}" aria-label="${esc(L('되돌리기', 'Restore'))}">${icon('restore')}</button>` : ''}</div>`).join('');
  const openInline = (open.comments || []).filter((comment) => comment.inline && !comment.resolved && !comment.replyTo).length;
  const viewers = pageViewers(open);
  return `<div class="page-info">
    <section data-fold="page-details"><h3>${icon('info')}<span>${L('개요', 'Overview')}</span></h3>
      ${row('layers', L('작업 공간', 'Workspace'), esc(space?.name || ''))}
      ${row('book', L('종류', 'Kind'), esc(kindName))}
      ${row('user', L('만든 사람', 'Created by'), esc(person(ctx.ws, open.authorId)?.name || ''))}
      ${row('clock', L('마지막 수정', 'Last updated'), `${esc(formatWhen(open.updated))}<small>${esc(person(ctx.ws, lastBy)?.name || '')}</small>`)}
      ${row('eye', L('조회', 'Views'), `${open.views || 0}<small>${esc(L(`${viewers.length}명`, `${viewers.length} ${viewers.length === 1 ? 'person' : 'people'}`))}</small>`)}
      ${row('restore', L('판', 'Versions'), String((open.versions || []).length + 1))}
      <div class="info-row">${icon('tag')}<span>${L('라벨', 'Labels')}</span><b>${(open.labels || []).map((label) => badge(label, '#0f9f6e')).join(' ') || esc(L('없음', 'None'))}</b></div>
    </section>
    ${canEdit ? `<section data-fold="page-place"><h3>${icon('settings')}<span>${L('상태와 위치', 'State and place')}</span></h3>
      <label class="prop"><span>${L('상태', 'Status')}</span><select data-choose="page-status" data-id="${esc(open.id)}">${['draft', 'review', 'current'].map((id) => `<option value="${id}"${open.status === id ? ' selected' : ''}>${statusName[id]}</option>`).join('')}</select></label>
      <label class="prop"><span>${L('작업 공간', 'Workspace')}</span><select data-choose="page-space" data-id="${esc(open.id)}" title="${esc(L('다른 작업 공간으로 옮기면 하위 페이지도 함께 갑니다', 'Moving to another workspace takes the pages under it too'))}">${spacesToMoveInto(ctx.ws, ctx.user?.id).concat(spacesToMoveInto(ctx.ws, ctx.user?.id).some((item) => item.id === open.spaceId) || !space ? [] : [space]).map((item) => `<option value="${esc(item.id)}"${item.id === open.spaceId ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>
      ${open.kind !== 'blog' ? `<label class="prop"><span>${L('상위 페이지', 'Parent')}</span><select data-choose="page-parent" data-id="${esc(open.id)}"><option value="">${L('최상위', 'Top')}</option>${pages.filter((page) => page.kind !== 'blog' && page.id !== open.id && !pageAncestor(pages, page, open.id)).map((page) => `<option value="${esc(page.id)}"${page.id === open.parentId ? ' selected' : ''}>${esc(page.title)}</option>`).join('')}</select></label>` : ''}
    </section>` : `<section data-fold="page-place"><h3>${icon('settings')}<span>${L('상태', 'Status')}</span></h3>${row('flag', L('상태', 'Status'), esc(statusName[open.status] || statusName.current))}</section>`}
    <section data-fold="page-together"><h3>${icon('bolt')}<span>${L('함께하기', 'Together')}</span></h3>
      <div class="info-actions">
        <button type="button" class="small-button${liked ? ' primary' : ''}" data-action="like-page" data-id="${esc(open.id)}">${icon('flag')}<span>${L('좋아요', 'Like')} ${(open.likes || []).length}</span></button>
        <button type="button" class="small-button${watching ? ' primary' : ''}" data-action="watch-page" data-id="${esc(open.id)}">${icon('bell')}<span>${watching ? L('관찰 중', 'Watching') : L('관찰', 'Watch')}</span></button>
        <button type="button" class="small-button" data-action="jump" data-target="page-comments">${icon('comment')}<span>${L('댓글', 'Comments')} ${(open.comments || []).length}${openInline ? ` · ${L('본문', 'inline')} ${openInline}` : ''}</span></button>
        <button type="button" class="small-button" data-action="jump" data-target="page-files">${icon('paperclip')}<span>${L('파일', 'Files')} ${(open.attachments || []).length}</span></button>
      </div>
    </section>
    ${viewers.length ? `<section data-fold="page-viewers"><h3>${icon('eye')}<span>${L('본 사람', 'Viewed by')}</span></h3>
      <div class="viewer-list">${viewers.slice(0, 12).map((seen) => `<div class="viewer-row">${avatar(person(ctx.ws, seen.userId))}<span>${esc(person(ctx.ws, seen.userId)?.name || '')}</span><small>${esc(L(`${seen.count}회`, `${seen.count}×`))} · ${esc(formatWhen(seen.at))}</small></div>`).join('')}${viewers.length > 12 ? `<p class="muted">${esc(L(`외 ${viewers.length - 12}명`, `and ${viewers.length - 12} more`))}</p>` : ''}</div>
    </section>` : ''}
    <section data-fold="page-access"><h3>${icon('lock')}<span>${L('권한과 공유', 'Access & sharing')}</span></h3>
      ${row('lock', L('제한', 'Restricted'), open.restricted ? esc(L('켜짐', 'On')) : esc(L('꺼짐', 'Off')))}
      ${row('pencil', L('편집자', 'Editors'), named(open.editors))}
      ${row('eye', L('읽는 사람', 'Readers'), named(open.readers))}
      ${owner ? `<div class="info-actions">
        <button type="button" class="small-button${open.restricted ? ' primary' : ''}" data-action="restrict-page" data-id="${esc(open.id)}">${icon('lock')}<span>${open.restricted ? L('제한 풀기', 'Unrestrict') : L('제한', 'Restrict')}</span></button>
        <button type="button" class="small-button" data-action="share-link" data-id="${esc(open.id)}" data-on="${open.shareToken ? '0' : '1'}">${icon('link')}<span>${open.shareToken ? L('공개 링크 끄기', 'Turn off the link') : L('공개 링크', 'Public link')}</span></button>
      </div>
      ${open.shareToken ? `<p class="muted info-token">${esc(open.shareToken)}</p>` : ''}
      <div class="info-grant"><select id="page-editor" aria-label="${esc(L('편집자', 'Editor'))}">${people}</select><button type="button" class="small-button" data-action="grant-edit" data-id="${esc(open.id)}">${icon('pencil')}<span>${L('편집자로', 'As editor')}</span></button></div>
      <div class="info-grant"><select id="page-reader" aria-label="${esc(L('읽는 사람', 'Reader'))}">${people}</select><button type="button" class="small-button" data-action="grant-read" data-id="${esc(open.id)}">${icon('eye')}<span>${L('읽는 사람으로', 'As reader')}</span></button></div>` : ''}
    </section>
    ${publishSection(ctx, open)}
    <section data-fold="page-export"><h3>${icon('download')}<span>${L('내보내기', 'Export')}</span></h3>
      <div class="info-actions">
        <button type="button" class="small-button" data-action="export-page" data-id="${esc(open.id)}" data-format="html">${icon('download')}<span>HTML</span></button>
        <button type="button" class="small-button" data-action="export-page" data-id="${esc(open.id)}" data-format="doc">${icon('file')}<span>${L('워드', 'Word')}</span></button>
        <button type="button" class="small-button" data-action="export-page" data-id="${esc(open.id)}" data-format="pdf">${icon('printer')}<span>PDF</span></button>
        <button type="button" class="small-button" data-action="export-page" data-id="${esc(open.id)}" data-format="md">${icon('codeBlock')}<span>Markdown</span></button>
        <button type="button" class="small-button" data-action="copy-page" data-id="${esc(open.id)}">${icon('copy')}<span>${L('복사본', 'Copy')}</span></button>
        ${canEdit ? `<button type="button" class="small-button" data-action="archive-page" data-id="${esc(open.id)}" data-on="1" title="${esc(L('트리와 검색에서 빼고 읽기 전용으로 둡니다. 하위 페이지도 함께입니다.', 'Takes it and its child pages out of the tree and search, read only.'))}">${icon('box')}<span>${L('보관', 'Archive')}</span></button>` : ''}
        ${canEdit ? `<button type="button" class="small-button danger" data-action="delete-article" data-id="${esc(open.id)}">${icon('trash')}<span>${L('휴지통으로', 'To trash')}</span></button>` : ''}
      </div>
    </section>
    <section data-fold="page-versions" id="page-versions"><h3>${icon('restore')}<span>${L('이전 판', 'Earlier versions')}</span><span class="chip">${(open.versions || []).length}</span></h3>
      ${versions || `<p class="muted">${L('아직 이전 판이 없습니다.', 'No earlier versions yet.')}</p>`}
    </section>
  </div>`;
}

const SHARE = {
  private: ['나만', 'Only me'],
  team: ['팀', 'Team'],
  company: ['회사 전체', 'Company'],
};

/** How a document is shared, in words: "Team · Design" for a team. */
function shareText(ctx, doc) {
  const pair = SHARE[doc.visibility] || SHARE.private;
  const team = doc.visibility === 'team' ? (ctx.ws.teams || []).find((item) => item.id === doc.teamId)?.name : '';
  return team ? `${L(pair[0], pair[1])} · ${team}` : L(pair[0], pair[1]);
}

/** Where a document is linked: each project, and each issue (as its key) the reader may see. */
export function linkedFrom(ws, kind, refId, userId = ws.currentUserId) {
  const out = [];
  for (const project of ws.projects || []) {
    if ((project.docLinks || []).some((link) => link.kind === kind && link.refId === refId)) out.push({ project, issue: null });
    for (const issue of project.issues || []) {
      if (userId && !canSeeIssue(ws, project, issue, userId)) continue;
      if ((issue.docLinks || []).some((link) => link.kind === kind && link.refId === refId)) out.push({ project, issue });
    }
  }
  return out;
}

function linkedChips(ctx, kind, refId) {
  const places = linkedFrom(ctx.ws, kind, refId);
  if (!places.length) return `<span class="muted">${esc(L('링크한 과제 없음', 'Not linked from a project'))}</span>`;
  return places.map(({ project, issue }) => issue
    ? `<button type="button" class="chip link-chip" data-action="open-linked" data-project="${esc(project.id)}" data-issue="${esc(issue.id)}" title="${esc(issue.summary)}">${icon('issues')}${esc(issue.key)}</button>`
    : `<button type="button" class="chip link-chip" data-action="open-linked" data-project="${esc(project.id)}" title="${esc(project.name)}">${icon('folder')}${esc(project.key)}</button>`).join('');
}

/**
 * Where documents are kept, like the spaces of a wiki: everything one may open, one's own, the company's,
 * and each team's (the teams the person belongs to; an administrator sees every team).
 */
export function docLocations(ctx) {
  const me = ctx.user?.id;
  const admin = isWorkspaceAdmin(ctx.user);
  const teams = (ctx.ws.teams || []).filter((team) => admin || isTeamMember(team, me));
  return [
    { id: 'all', glyph: 'layers', label: L('전체', 'All') },
    { id: 'mine', glyph: 'user', label: L('내 문서', 'Mine') },
    { id: 'company', glyph: 'globe', label: L('회사', 'Company') },
    ...teams.map((team) => ({ id: `team:${team.id}`, glyph: 'team', label: team.name, teamId: team.id })),
  ];
}

/** The documents kept in one location that this person may open. */
function documentRows(ctx, tab) {
  const find = screenFind(ctx);
  const me = ctx.user?.id;
  // Documents do not follow the open project: the same list shows whichever project is open.
  const visible = visibleDocuments(ctx.ws, me);
  const inPlace = (doc) => {
    if (tab === 'mine') return doc.authorId === me;
    if (tab === 'company') return doc.visibility === 'company';
    if (tab.startsWith('team:')) return doc.visibility === 'team' && doc.teamId === tab.slice(5);
    return true;
  };
  return visible.filter((doc) => {
    if (!inPlace(doc)) return false;
    const form = formOf(doc);
    const author = person(ctx.ws, doc.authorId)?.name || '';
    if (!matchesText(find.q, doc.title, nameOf(form), author)) return false;
    if (find.template && doc.templateId !== find.template) return false;
    if (find.share && doc.visibility !== find.share) return false;
    return true;
  });
}

/** A document's form; an uploaded file is a document of the form "File". */
function formOf(doc) {
  return FORMS.find((item) => item.id === doc.templateId) || (doc.templateId === 'file' ? { id: 'file', ko: '파일', en: 'File' } : null);
}

/** The window for a new document: the templates (forms) with a preview of the chosen one. */
export function docTemplatePicker(ctx) {
  const modal = ctx.ui.modal || {};
  const pick = FORMS.some((item) => item.id === modal.pick) ? modal.pick : FORMS[0].id;
  const chosen = FORMS.find((item) => item.id === pick);
  const english = getLanguage() === 'en';
  const place = docLocations(ctx).find((item) => item.id === modal.place);
  const target = (ctx.ws.projects || []).find((item) => item.id === modal.linkProject);
  const cards = FORMS.map((item) => `<button type="button" class="tpl-card${item.id === pick ? ' active' : ''}" data-action="doc-template-pick" data-id="${esc(item.id)}" data-text="${esc(`${item.ko} ${item.en}`.toLowerCase())}"><span class="tpl-icon">${icon(item.id === 'deliverable' ? 'spark' : 'file')}</span><span class="tpl-text"><b>${esc(nameOf(item))}</b></span></button>`).join('');
  const where = [
    place && place.id !== 'all' && place.id !== 'mine' ? L(`${place.label}에 공유해 만듭니다.`, `Made shared with ${place.label}.`) : L('나만 보는 문서로 만들어지고, 나중에 공유합니다.', 'Made private to you; share it later.'),
    target ? L(`과제 ${target.key}의 '문서와 파일'에 링크됩니다.`, `Linked from ${target.key} (Documents & files).`) : '',
  ].filter(Boolean).join(' ');
  return `<div class="modal-back"><div class="modal template-picker doc-template-picker" role="dialog" aria-label="${esc(L('새 문서', 'New document'))}">
    <h2>${icon('plus')}<span class="grow">${esc(L('새 문서 — 템플릿 고르기', 'New document — choose a template'))}</span><button type="button" class="icon-button popup-close" data-action="modal-cancel" aria-label="${esc(L('닫기', 'Close'))}">${icon('close')}</button></h2>
    <div class="modal-foot tpl-actions"><button type="button" class="button" data-action="modal-cancel">${icon('close')}<span>${L('취소', 'Cancel')}</span></button><button type="button" class="button primary" data-action="use-form" data-id="${esc(pick)}">${icon('plus')}<span>${L('만들기', 'Create')}</span></button></div>
    <div class="tpl-body">
      <div class="tpl-list"><div class="tpl-cards">${cards}</div></div>
      <div class="tpl-preview"><div class="tpl-preview-head"><b>${esc(nameOf(chosen))}</b><small>${esc(where)}</small></div><div class="md doc-body tpl-preview-body">${renderMarkdown(english ? chosen.bodyEn : chosen.bodyKo)}</div></div>
    </div>
  </div></div>`;
}

/**
 * Documents is where documents are kept (a store, not a gallery of templates). The locations — all, mine,
 * the company's, each team's — are tabs; "New document" asks for a template, "Upload a file" keeps a file
 * as a document. A document opens in a tab of its own; < > move between open documents.
 */
export function documentsView(ctx) {
  const places = docLocations(ctx);
  const tab = places.some((item) => item.id === ctx.ui.docTab) ? ctx.ui.docTab : 'all';
  const all = ctx.ws.documents || [];
  const openIds = (ctx.ui.docTabs || []).filter((id) => all.some((doc) => doc.id === id));
  const active = openIds.includes(ctx.ui.docId) ? ctx.ui.docId : '';
  const strip = docTabStrip(ctx, tab, openIds, active, places);
  if (active) {
    const doc = all.find((item) => item.id === active);
    return `<div class="page doc-page doc-page-open">${strip}${documentEditor(ctx, doc)}</div>`;
  }
  const docFacets = [
    { id: 'template', label: L('양식', 'Form'), options: [...FORMS, { id: 'file', ko: '파일', en: 'File' }].map((item) => ({ id: item.id, label: nameOf(item) })) },
    { id: 'share', label: L('공유', 'Share'), options: Object.entries(SHARE).map(([id, pair]) => ({ id, label: L(pair[0], pair[1]) })) },
  ];
  const rows = documentRows(ctx, tab);
  const columns = [
    { id: 'title', label: L('제목', 'Title'), width: 320, value: (doc) => doc.title || '', html: (doc) => `${icon(doc.templateId === 'file' ? 'paperclip' : 'file')} <b>${esc(doc.title || L('(제목 없음)', '(untitled)'))}</b>` },
    { id: 'form', label: L('양식', 'Form'), width: 140, value: (doc) => nameOf(formOf(doc)) || '' },
    { id: 'author', label: L('작성자', 'Author'), width: 140, value: (doc) => person(ctx.ws, doc.authorId)?.name || '' },
    { id: 'share', label: L('공유', 'Shared'), width: 140, value: (doc) => shareText(ctx, doc) },
    { id: 'linked', label: L('링크한 곳', 'Linked from'), width: 140, value: (doc) => linkedFrom(ctx.ws, 'doc', doc.id).map(({ project, issue }) => issue ? issue.key : project.key).join(', ') },
    { id: 'files', label: L('첨부', 'Files'), width: 80, align: 'right', value: (doc) => (doc.attachments || []).length },
    { id: 'updated', label: L('수정', 'Updated'), width: 170, value: (doc) => doc.updated || doc.created || '', html: (doc) => esc(formatWhen(doc.updated || doc.created || '')) },
  ];
  const place = places.find((item) => item.id === tab);
  const lead = `<p class="muted doc-store-lead">${esc(tab === 'all' ? L('열 수 있는 모든 문서입니다. 문서는 과제와 따로 보관되고, 과제와 이슈에는 링크로 붙습니다.', 'Every document you may open. Documents are kept apart from projects; projects and issues link them.') : tab === 'mine' ? L('내가 만든 문서입니다. 공유하기 전에는 나만 봅니다.', 'Documents you made. Until you share them, only you see them.') : L(`${place?.label || ''}에 공유된 문서입니다.`, `Documents shared with ${place?.label || ''}.`))}</p>`;
  // One row: the search and categories on the left, New document and Upload on the right.
  const actions = `<div class="doc-store-head">${finderBar(ctx, docFacets)}<span class="grow"></span><button type="button" class="button primary" data-action="new-doc">${icon('plus')}<span>${L('새 문서', 'New document')}</span></button>
    <button type="button" class="button" data-action="upload-doc">${icon('paperclip')}<span>${L('파일 올리기', 'Upload a file')}</span></button></div>`;
  const body = renderListView({
    id: 'documents',
    columns,
    rows,
    state: ctx.settings?.listViews?.documents || { sort: { col: 'updated', dir: 'desc' } },
    empty: tab === 'mine' ? L('만든 문서가 없습니다. "새 문서"로 만드세요.', 'You have no documents. Make one with New document.') : L('이곳에 보관된 문서가 없습니다.', 'No document is kept here.'),
    rowAttrs: (doc) => `data-action="select-doc" data-id="${esc(doc.id)}" data-open-doc="${esc(doc.id)}" title="${esc(L('눌러서 고르고, 두 번 눌러 열기', 'Click to choose, double-click to open'))}"`,
    selected: (doc) => doc.id === ctx.ui.docSelected,
  });
  return `<div class="page doc-page">${strip}${lead}${actions}${body}</div>`;
}

/** The tab row: the locations, then one tab per open document; < > on the right move between them. */
function docTabStrip(ctx, tab, openIds, active, places = docLocations(ctx)) {
  const lists = places
    .map((place) => `<button type="button" class="tab doc-list-tab${!active && tab === place.id ? ' active' : ''}" data-action="doc-tab" data-id="${esc(place.id)}" title="${esc(place.label)}">${icon(place.glyph)}<span>${esc(place.label)}</span></button>`).join('');
  const docs = openIds.map((id) => {
    const doc = (ctx.ws.documents || []).find((item) => item.id === id);
    return `<span class="tab doc-tab${id === active ? ' active' : ''}" role="tab" aria-selected="${id === active ? 'true' : 'false'}"><button type="button" class="doc-tab-open" data-action="open-doc" data-id="${esc(id)}" title="${esc(doc.title || '')}">${icon('file')}<span>${esc(doc.title || L('(제목 없음)', '(untitled)'))}</span></button><button type="button" class="doc-tab-close" data-action="close-doc" data-id="${esc(id)}" title="${esc(L('탭 닫기', 'Close the tab'))}" aria-label="${esc(L('탭 닫기', 'Close the tab'))}">${icon('close')}</button></span>`;
  }).join('');
  const many = openIds.length > 1;
  const steps = openIds.length ? `<span class="doc-tab-steps">
      <button type="button" class="icon-button" data-action="doc-step" data-step="-1" ${many ? '' : 'disabled'} title="${esc(L('이전 문서 탭', 'Previous document tab'))}" aria-label="${esc(L('이전 문서 탭', 'Previous document tab'))}">&lt;</button>
      <button type="button" class="icon-button" data-action="doc-step" data-step="1" ${many ? '' : 'disabled'} title="${esc(L('다음 문서 탭', 'Next document tab'))}" aria-label="${esc(L('다음 문서 탭', 'Next document tab'))}">&gt;</button>
    </span>` : '';
  return `<div class="doc-tabbar">${pageHeadInline(L('문서', 'Documents'))}<div class="tabs doc-lists">${lists}</div><div class="doc-tabs" role="tablist">${docs}</div>${steps}</div>`;
}

function pageHeadInline(title) {
  return `<h1 class="doc-tabbar-title">${icon('file')}<span>${esc(title)}</span></h1>`;
}

/** The document chosen in the list, on the right: what it is and the start of its text; Open and Print. */
export function documentPreview(ctx) {
  const doc = (ctx.ws.documents || []).find((item) => item.id === ctx.ui.docSelected);
  if (!doc) return empty(L('목록에서 문서를 고르면 여기에 나옵니다. 두 번 누르면 엽니다.', 'Choose a document in the list to see it here. Double-click to open it.'));
  const form = nameOf(FORMS.find((item) => item.id === doc.templateId)) || '';
  const linked = linkedFrom(ctx.ws, 'doc', doc.id).map(({ project, issue }) => issue ? issue.key : project.key).join(', ');
  const rows = [
    ['file', L('양식', 'Form'), form],
    ['user', L('작성자', 'Author'), person(ctx.ws, doc.authorId)?.name || ''],
    ['globe', L('공유', 'Shared'), shareText(ctx, doc)],
    ['link', L('링크한 곳', 'Linked from'), linked || '—'],
    ['clock', L('수정', 'Updated'), formatWhen(doc.updated || doc.created || '')],
    ['paperclip', L('첨부', 'Files'), String((doc.attachments || []).length)],
  ].map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${esc(label)}</span></dt><dd>${esc(value)}</dd>`).join('');
  return `<div class="doc-side">
    <h3 class="doc-side-title">${esc(doc.title || L('(제목 없음)', '(untitled)'))}</h3>
    <div class="page-actions doc-side-actions"><button type="button" class="button primary" data-action="open-doc" data-id="${esc(doc.id)}">${icon('file')}<span>${L('열기', 'Open')}</span></button><button type="button" class="button" data-action="print-doc" data-id="${esc(doc.id)}">${icon('printer')}<span>${L('인쇄', 'Print')}</span></button></div>
    <dl class="doc-side-meta">${rows}</dl>
    <div class="md doc-side-preview">${renderMarkdown(doc.body || '', doc.attachments || [])}</div>
  </div>`;
}

/** One document filling the page: its own header (title, form, author, issue, sharing, export) over the text and its preview. */
function documentEditor(ctx, open) {
  const owner = open.authorId === ctx.user?.id;
  const form = nameOf(FORMS.find((item) => item.id === open.templateId)) || '';
  const author = person(ctx.ws, open.authorId)?.name || '';
  // Only me / a team / the whole company. A team is one the author belongs to (an administrator: any).
  const myTeams = (ctx.ws.teams || []).filter((team) => isTeamMember(team, ctx.user?.id) || isWorkspaceAdmin(ctx.user));
  const shareButtons = Object.keys(SHARE).map((id) => {
    const pair = SHARE[id];
    const glyph = id === 'private' ? 'lock' : id === 'team' ? 'team' : 'globe';
    const disabled = !owner || (id === 'team' && !myTeams.length) ? 'disabled' : '';
    return `<button type="button" class="small-button${open.visibility === id ? ' primary' : ''}" data-action="share-doc" data-id="${esc(open.id)}" data-visibility="${id}" ${disabled}>${icon(glyph)}<span>${esc(L(pair[0], pair[1]))}</span></button>`;
  }).join('');
  const teamPick = open.visibility === 'team' && owner
    ? `<select class="doc-team" data-doc-team="${esc(open.id)}" aria-label="${esc(L('공유할 팀', 'Team to share with'))}">${myTeams.map((team) => `<option value="${esc(team.id)}"${team.id === open.teamId ? ' selected' : ''}>${esc(team.name)}</option>`).join('')}</select>`
    : (open.visibility === 'team' ? `<span class="chip">${icon('team')}${esc((ctx.ws.teams || []).find((team) => team.id === open.teamId)?.name || '')}</span>` : '');
  const exportButtons = [['html', 'download', 'HTML'], ['doc', 'file', L('워드', 'Word')], ['pdf', 'printer', 'PDF'], ['md', 'file', 'Markdown']]
    .map(([format, glyph, label]) => `<button type="button" class="small-button" data-action="export-doc" data-id="${esc(open.id)}" data-format="${format}">${icon(glyph)}<span>${label}</span></button>`).join('');
  const files = (open.attachments || []).map((file) => `<span class="doc-file">${icon('paperclip')}<a class="file-link" href="${esc(file.data || '')}" data-file="${esc(file.id)}" data-name="${esc(file.name)}" download="${esc(file.name)}">${esc(file.name)}</a>${owner ? `<button type="button" class="icon-button" data-action="remove-doc-file" data-id="${esc(open.id)}" data-file="${esc(file.id)}" title="${esc(L('첨부 지우기', 'Remove'))}">${icon('trash')}</button>` : ''}</span>`).join('');
  const mode = ctx.ui.docMode || 'split';
  const modes = owner ? [['edit', 'pencil', L('편집', 'Edit')], ['split', 'columns', L('나란히', 'Side by side')], ['read', 'eye', L('미리보기', 'Preview')]]
    .map(([id, glyph, label]) => `<button type="button" class="small-button${mode === id ? ' primary' : ''}" data-action="doc-mode" data-id="${id}">${icon(glyph)}<span>${label}</span></button>`).join('') : '';
  const preview = `<div class="doc-preview md" id="doc-preview">${renderMarkdown(open.body || '', open.attachments || [])}</div>`;
  const text = `<textarea id="doc-body" class="doc-source" data-doc="body" spellcheck="false" placeholder="${esc(L('Markdown으로 씁니다. # 제목, - 목록, **굵게**', 'Write in Markdown. # heading, - list, **bold**'))}">${esc(open.body || '')}</textarea>`;
  const area = !owner ? preview : mode === 'edit' ? text : mode === 'read' ? preview : `${text}${preview}`;
  return `<article class="doc-editor-full${owner ? '' : ' read-only'} mode-${owner ? mode : 'read'}" data-doc-id="${esc(open.id)}">
    <header class="doc-head">
      ${owner ? `<input id="doc-title" class="doc-title-input" data-doc="title" value="${esc(open.title)}" placeholder="${esc(L('제목', 'Title'))}">` : `<h2 class="doc-title-input">${esc(open.title)}</h2>`}
      <div class="doc-meta">
        ${starButton(ctx, 'document', open.id)}
        <span class="chip">${icon('file')}${esc(form)}</span>
        <span class="chip">${icon('user')}${esc(author)}</span>
        <span class="muted">${icon('clock')}${esc(formatWhen(open.updated || open.created || ''))}</span>
        <span class="doc-linked" title="${esc(L('이 문서를 링크한 과제와 이슈 (과제의 문서와 파일 화면에서 링크합니다)', 'Projects and issues that link this document (link it from a project\'s Documents & files screen)'))}">${icon('link')}${linkedChips(ctx, 'doc', open.id)}</span>
        <span class="doc-share">${shareButtons}${teamPick}</span>
        <span class="grow"></span>
        <button type="button" class="small-button" data-action="print" title="${esc(L('인쇄 (Ctrl+P)', 'Print (Ctrl+P)'))}">${icon('printer')}<span>${L('인쇄', 'Print')}</span></button>
        <span class="doc-export">${exportButtons}</span>
        ${owner ? `<button type="button" class="icon-button" data-action="delete-doc" data-id="${esc(open.id)}" title="${esc(L('문서 삭제', 'Delete the document'))}">${icon('trash')}</button>` : ''}
      </div>
    </header>
    <div class="tabs item-tabs doc-mode-row">${modes ? `<span class="doc-modes">${modes}</span>` : ''}${itemActions(owner ? { action: 'save-doc', attrs: `data-id="${esc(open.id)}"` } : null, { action: 'close-doc', attrs: `data-id="${esc(open.id)}"` })}</div>
    <div class="doc-body-area">${area}</div>
    <footer class="doc-files">${icon('paperclip')}<b>${L('첨부', 'Attachments')}</b>${files || `<span class="muted">${L('없음', 'None')}</span>`}
      ${owner ? `<span class="grow"></span><button type="button" class="small-button" data-action="pick-doc-file" data-id="${esc(open.id)}" data-kind="image">${icon('image')}<span>${L('이미지', 'Image')}</span></button><button type="button" class="small-button" data-action="pick-doc-file" data-id="${esc(open.id)}" data-kind="file">${icon('paperclip')}<span>${L('파일', 'File')}</span></button>` : ''}
    </footer>
  </article>`;
}

export function calendarView(ctx) {
  const find = screenFind(ctx);
  const current = (ctx.ws.calendars || []).find((calendar) => calendar.id === (find.calendar || ctx.ws.calendarId)) || calendarOf(ctx.ws) || ctx.ws.calendars?.[0];
  const cards = (ctx.ws.calendars || []).filter((calendar) => matchesText(find.q, calendar.name, calendar.timezone, ...(calendar.holidays || []))).map((calendar) => `<button type="button" class="panel-card${calendar.id === ctx.ws.calendarId ? ' active' : ''}" data-action="use-calendar" data-id="${esc(calendar.id)}"><b>${icon('calendar')}${esc(calendar.name)}</b><small>${esc(calendar.timezone)}</small><small>${calendar.id === ctx.ws.calendarId ? L('기한에 사용 중', 'Used for time limits') : L('선택하면 기한이 근무 시간을 따릅니다', 'Choose it to count time limits in working hours')}</small></button>`).join('');
  const grid = current ? weekOrder(ctx.settings?.weekStart).filter((day) => WEEK_DAYS.includes(day)).map((day) => {
    const window = current.week?.[day];
    return `<div class="cal-day${window ? '' : ' off'}"><b>${L(DAY[day][0], DAY[day][1])}</b><span>${window ? `${esc(window[0])}–${esc(window[1])}` : L('쉼', 'Off')}</span></div>`;
  }).join('') : '';
  const holidays = (current?.holidays || []).filter((day) => matchesText(find.q, day, current?.name)).map((day) => `<li>${esc(day)}</li>`).join('');
  return `<div class="page">${pageHead(L('근무 달력', 'Work calendar'), '', 'calendar')}${finderBar(ctx, [{ id: 'calendar', label: L('달력', 'Calendar'), options: (ctx.ws.calendars || []).map((calendar) => ({ id: calendar.id, label: calendar.name })) }])}
    <p class="muted">${L('장애와 요청의 기한은 고른 달력의 근무 시간으로 셉니다. 달력을 고르지 않으면 24시간을 셉니다.', 'Time limits for incidents and requests follow the selected calendar. With no calendar, they use 24-hour time.')}</p>
    <div class="card-grid">${cards || empty(L('달력이 없습니다.', 'There is no calendar.'))}</div>
    ${current ? `<div class="cal-grid">${grid}</div><h2>${L('휴일', 'Holidays')}</h2><ul class="plain">${holidays || `<li>${L('없습니다.', 'None.')}</li>`}</ul>` : ''}
    <div class="form-cards"><section class="panel-card"><header><b>${icon('plus')}<span>${L('새 달력', 'New calendar')}</span></b></header><div class="inline"><input id="calendar-name" placeholder="${esc(L('이름', 'Name'))}"><input id="calendar-zone" value="Asia/Seoul" placeholder="${esc(L('시간대', 'Time zone'))}"><button type="button" class="button" data-action="add-calendar">${icon('calendar')}<span>${L('달력 추가', 'Add a calendar')}</span></button></div></section>
    <section class="panel-card"><header><b>${icon('calendar')}<span>${L('휴일 추가', 'Add a holiday')}</span></b></header><div class="inline"><input id="holiday" type="date"><button type="button" class="button" data-action="add-holiday" ${current ? '' : 'disabled'}>${icon('plus')}<span>${L('추가', 'Add')}</span></button></div></section></div></div>`;
}

export function portalView(ctx) {
  const project = ctx.project;
  if (!project) return `<div class="page">${pageHead(L('고객 포털', 'Customer portal'), '', 'portal')}${empty(L('과제를 여세요.', 'Open a project.'))}</div>`;
  const requests = project.issues.filter((issue) => (issue.typeId === 'request' || issue.typeId === 'incident') && issueVisible(ctx, issue));
  const rows = requests.map((issue) => `<button type="button" class="link-row" data-action="open-issue" data-id="${esc(issue.id)}">${icon('request')}<span class="key">${esc(issue.key)}</span><span>${esc(issue.summary)}</span>${badge(nameOf(project.statuses.find((status) => status.id === issue.statusId)), project.statuses.find((status) => status.id === issue.statusId)?.color)}</button>`).join('');
  return `<div class="page">${pageHead(L('고객 포털', 'Customer portal'), '', 'portal')}${finderBar(ctx, issueFacets(ctx, ['type', 'status', 'assignee']))}
    <p class="muted">${L('요청과 장애를 등록하고 진행을 봅니다.', 'Register a request or an incident and follow it.')}</p>
    <div class="inline"><input id="portal-summary" placeholder="${esc(L('무슨 일이 필요합니까?', 'What do you need?'))}"><select id="portal-type"><option value="request">${L('요청', 'Request')}</option><option value="incident">${L('장애', 'Incident')}</option></select><button type="button" class="button primary" data-action="portal-create">${icon('plus')}<span>${L('등록', 'Register')}</span></button></div>
    ${rows || empty(L('등록된 요청이 없습니다.', 'There are no requests.'))}</div>`;
}

export function plansView(ctx) {
  const find = screenFind(ctx);
  const projects = [...new Set(planItems(ctx.ws).map((item) => item.project))];
  const items = planItems(ctx.ws).filter((item) => {
    if (!matchesText(find.q, item.project, item.label, item.kind)) return false;
    if (find.kind && item.kind !== find.kind) return false;
    if (find.project && item.project !== find.project) return false;
    return true;
  });
  // A row opens what it names: an epic opens its issue, a version opens its project's releases.
  const rows = items.map((item) => `<button type="button" class="link-row" data-action="planner-open" data-project="${esc(item.projectId)}" data-kind="${item.kind === 'version' ? 'version' : 'issue'}" data-id="${esc(item.id)}" title="${esc(item.kind === 'version' ? L('릴리스에서 열기', 'Open in Releases') : L('이슈 열기', 'Open the issue'))}"><span>${esc(item.project)}</span>${badge(item.kind === 'version' ? L('버전', 'Version') : L('에픽', 'Epic'), item.kind === 'version' ? '#3a6cf0' : '#7c3aed')}<b>${esc(item.label)}</b><small>${esc(formatWhen(item.at))}</small></button>`).join('');
  return `<div class="page">${pageHead(L('교차 계획', 'Cross-project plan'), '', 'plans')}${finderBar(ctx, [
    { id: 'kind', label: L('종류', 'Kind'), options: [{ id: 'version', label: L('버전', 'Version') }, { id: 'epic', label: L('에픽', 'Epic') }] },
    { id: 'project', label: L('과제', 'Project'), options: projects.map((key) => ({ id: key, label: key })) },
  ])}
    <p class="muted">${L('과제의 버전과 기한이 있는 에픽을 한 줄로 봅니다.', 'Versions and epics that have a due date, across projects.')}</p>
    ${rows || empty(L('날짜가 있는 계획이 없습니다.', 'Nothing has a date yet.'))}</div>`;
}

export function mailSettings(ctx) {
  const mail = ctx.ws.mail || {};
  const security = mail.security || (mail.secure ? 'ssl' : 'starttls');
  const modes = [
    { id: 'starttls', name: 'STARTTLS (587)' },
    { id: 'ssl', name: 'SSL (465)' },
    { id: 'none', name: L('없음', 'None') },
  ];
  const queued = (ctx.ws.mailOutbox || []).slice(0, 8).map((message) => `<div class="link-row"><span>${esc(message.to)}</span><span>${esc(message.subject)}</span><small>${esc(message.state)}</small>${message.error ? `<small>${esc(message.error)}</small>` : ''}</div>`).join('');
  const failed = (ctx.ws.mailOutbox || []).some((message) => message.state === 'error');
  return `<section><h2>${icon('globe')}<span>${L('메일', 'Mail')}</span></h2>
    <p class="muted">${L('회사 밖의 메일 서버로 보냅니다. 호스트에는 smtp.example.com 같은 외부 주소를 넣으세요. 587은 STARTTLS, 465는 SSL입니다.', 'Messages leave through a mail server outside this company. Put an external host such as smtp.example.com. Port 587 is STARTTLS and port 465 is SSL.')}</p>
    <label class="form-row"><span>${L('호스트', 'Host')}</span><input data-mail="host" value="${esc(mail.host || '')}" placeholder="smtp.example.com"></label>
    <label class="form-row"><span>${L('포트', 'Port')}</span><input data-mail="port" inputmode="numeric" value="${esc(mail.port || (security === 'ssl' ? 465 : 587))}"></label>
    <label class="form-row"><span>${L('보안', 'Security')}</span><select data-mail="security">${options(modes, security)}</select></label>
    <label class="form-row"><span>${L('보내는 주소', 'From')}</span><input data-mail="from" value="${esc(mail.from || '')}" placeholder="workspace@example.com"></label>
    <label class="form-row"><span>${L('계정', 'Account')}</span><input data-mail="user" value="${esc(mail.user || '')}" autocomplete="off"></label>
    <label class="form-row"><span>${L('암호', 'Password')}</span><input data-mail="password" type="password" value="" autocomplete="new-password" placeholder="${esc(mail.hasPassword ? L('저장됨', 'Saved') : '')}"></label>
    ${mail.hasPassword ? `<p class="muted">${L('암호는 이 서버에만 남습니다. 바꾸려면 새 암호를 입력하세요.', 'The password stays on this server. Type a new one to replace it.')}</p>` : ''}
    <div class="inline"><input id="mail-test-to" type="email" placeholder="${esc(L('시험으로 받을 주소', 'Address for a test message'))}"><button type="button" class="button" data-action="mail-test">${icon('globe')}<span>${L('시험 발송', 'Send a test')}</span></button></div>
    ${failed ? `<button type="button" class="button" data-action="mail-retry">${icon('undo')}<span>${L('실패한 메일 다시 보내기', 'Send the failed messages again')}</span></button>` : ''}
    ${queued || empty(L('보낼 메일이 없습니다. 호스트를 저장하면 알림이 그 서버로 나갑니다.', 'Nothing is waiting. After a host is saved, notices go out through that server.'))}
  </section>`;
}

export function extensionsView(ctx) {
  // Modules, tokens, web hooks and sign-in providers are the company's: the administrator's screen.
  if (!isWorkspaceAdmin(ctx.user)) return `<div class="page">${pageHead(L('확장', 'Extensions'), '', 'extensions')}<p>${L('관리자 계정으로 로그인해야 합니다.', 'Sign in with the administrator account.')}</p></div>`;
  const find = screenFind(ctx);
  const modules = MODULES.filter((item) => {
    if (!matchesText(find.q, nameOf(item), item.id)) return false;
    if (find.state === 'on') return moduleOn(ctx.ws, item.id);
    if (find.state === 'off') return !moduleOn(ctx.ws, item.id);
    return true;
  }).map((item) => `<label class="check"><input type="checkbox" data-module="${esc(item.id)}" ${moduleOn(ctx.ws, item.id) ? 'checked' : ''}>${esc(nameOf(item))}</label>`).join('');
  const hooks = (ctx.ws.webhooks || []).filter((hook) => matchesText(find.q, hook.url, ...(hook.events || [])) && (!find.area || find.area === 'hooks')).map((hook) => `<div class="link-row"><span>${esc(hook.url)}</span><small>${esc((hook.events || []).join(', ') || L('모든 사건', 'Every event'))}</small><button type="button" class="icon-button" data-action="delete-webhook" data-id="${esc(hook.id)}">${icon('trash')}</button></div>`).join('');
  const tokens = (ctx.ws.apiTokens || []).filter((token) => matchesText(find.q, token.name, token.token) && (!find.area || find.area === 'tokens')).map((token) => `<div class="link-row"><b>${esc(token.name)}</b><code>${esc(token.token)}</code><button type="button" class="icon-button" data-action="delete-token" data-id="${esc(token.id)}">${icon('trash')}</button></div>`).join('');
  const sso = ctx.ws.sso || {};
  const area = find.area || '';
  const show = (id) => !area || area === id;
  const moduleBlock = `<section><h2>${icon('layers')}<span>${L('모듈', 'Modules')}</span></h2><p class="muted">${L('관리 프로그램이 나중에 패키지를 이 목록에 올립니다. 지금은 기본 모듈을 켜고 끕니다.', 'The administration app will publish packages into this list later. For now, turn the built-in modules on or off.')}</p><div class="checks">${modules}</div></section>`;
  const hookBlock = `<section><h2>${icon('link')}<span>${L('웹훅', 'Webhooks')}</span></h2><p class="muted">${L('이슈 활동이 생기면 데이터 서비스가 이 주소로 JSON을 보냅니다.', 'When an issue changes, the data service posts JSON to this address.')}</p>${hooks}<div class="inline"><input id="hook-url" placeholder="https://example.com/hook"><input id="hook-events" placeholder="created,transition"><button type="button" class="button" data-action="add-webhook">${icon('bolt')}<span>${L('추가', 'Add')}</span></button></div></section>`;
  const tokenBlock = `<section><h2>${icon('key')}<span>${L('외부 API', 'External API')}</span></h2><p class="muted">GET /api/rest/issues · GET /api/rest/articles · GET /api/rest/documents · Authorization: Bearer</p>${tokens}<div class="inline"><input id="token-name" placeholder="${esc(L('이름', 'Name'))}"><button type="button" class="button" data-action="add-token">${icon('lock')}<span>${L('토큰', 'Token')}</span></button></div></section>`;
  const ssoBlock = `<section><h2>${icon('login')}<span>${L('로그인 공급자', 'Sign-in provider')}</span></h2><p class="muted">${L('발급자 주소가 있으면 그 공급자로 들어갑니다. 비어 있으면 이 작업 공간의 사람을 씁니다.', 'When an issuer is set, sign-in goes to that provider. Otherwise this workspace uses its own people.')}</p>
      <label class="form-row"><span>${L('발급자', 'Issuer')}</span><input data-sso="issuer" value="${esc(sso.issuer || '')}" placeholder="https://idp.example.com"></label>
      <label class="form-row"><span>${L('클라이언트', 'Client')}</span><input data-sso="clientId" value="${esc(sso.clientId || '')}"></label>
      <label class="form-row"><span>${L('비밀', 'Secret')}</span><input data-sso="clientSecret" type="password" value="${esc(sso.clientSecret || '')}"></label>
      <button type="button" class="button" data-action="start-sso">${icon('globe')}<span>${L('공급자로 이동', 'Continue to the provider')}</span></button>
    </section>`;
  return `<div class="page settings">${pageHead(L('확장', 'Extensions'), '', 'extensions')}
    ${finderBar(ctx, [
      { id: 'area', label: L('분류', 'Section'), options: [{ id: 'modules', label: L('모듈', 'Modules') }, { id: 'hooks', label: L('웹훅', 'Webhooks') }, { id: 'tokens', label: L('토큰', 'Tokens') }, { id: 'mail', label: L('메일', 'Mail') }, { id: 'sso', label: L('로그인', 'Sign-in') }] },
      { id: 'state', label: L('모듈', 'Module'), options: [{ id: 'on', label: L('켜짐', 'On') }, { id: 'off', label: L('꺼짐', 'Off') }] },
    ])}
    ${extensionGroup('features', 'layers', L('기능', 'Features'), [show('modules') ? keepBlock(find.q, moduleBlock) : ''])}
    ${extensionGroup('connect', 'link', L('연동', 'Connections'), [show('hooks') ? keepBlock(find.q, hookBlock) : '', show('tokens') ? keepBlock(find.q, tokenBlock) : '', show('sso') ? keepBlock(find.q, ssoBlock) : ''])}
    ${extensionGroup('notify', 'bell', L('알림', 'Notifications'), [show('mail') ? keepBlock(find.q, mailSettings(ctx)) : ''])}
  </div>`;
}

function extensionGroup(id, glyph, title, parts) {
  const body = parts.join('');
  return body.trim() ? `<div class="settings-group" data-group="${id}"><h2 class="settings-group-title">${icon(glyph)}<span>${title}</span></h2><div class="settings-grid">${body}</div></div>` : '';
}

export function approvalBlock(ctx, issue) {
  const rows = (ctx.ws.approvals || []).filter((item) => item.issueId === issue.id);
  if (!rows.length) return '';
  return `<h3>${L('승인', 'Approvals')}</h3>${rows.map((item) => `<div class="link-row"><span>${esc(nameOf(ctx.project.statuses.find((status) => status.id === item.statusId)) || item.statusId)}</span><b>${esc(item.state)}</b>${item.state === 'pending' ? `<button type="button" class="small-button" data-action="decide-approval" data-id="${esc(item.id)}" data-state="approved">${icon('check')}<span>${L('승인', 'Approve')}</span></button><button type="button" class="small-button" data-action="decide-approval" data-id="${esc(item.id)}" data-state="rejected">${icon('close')}<span>${L('거절', 'Reject')}</span></button>` : `<small>${esc(person(ctx.ws, item.decidedBy)?.name || '')}</small>`}</div>`).join('')}`;
}

export function screenSection(project) {
  const chosen = project.screen?.create;
  const boxes = CREATE_FIELDS.filter((field) => field[0] !== 'summary').map(([id, ko, en]) => `<label class="check"><input type="checkbox" data-screen="${esc(id)}" ${!chosen?.length || chosen.includes(id) ? 'checked' : ''}>${L(ko, en)}</label>`).join('');
  return `<section><h2>${L('만들기 화면', 'Create screen')}</h2><p class="muted">${L('새 이슈 창에 둘 칸입니다. 요약은 항상 있습니다.', 'Fields on the new-issue dialog. Summary is always there.')}</p><div class="checks">${boxes}</div></section>`;
}

export function laneLabel(ctx, mode, id) {
  if (id === 'all') return '';
  if (id === 'none') return L('없음', 'None');
  if (mode === 'assignee') return person(ctx.ws, id)?.name || id;
  if (mode === 'epic') return ctx.project.issues.find((issue) => issue.id === id)?.summary || id;
  return nameOf(ctx.project.priorities.find((item) => item.id === id)) || id;
}

export function swimlaneOptions(current) {
  const modes = [['none', L('없음', 'None')], ['assignee', L('담당', 'Assignee')], ['epic', L('에픽', 'Epic')], ['priority', L('우선순위', 'Priority')]];
  return `<label class="group-by" title="${L('보드를 가로 줄로 나눕니다.', 'Split the board into rows.')}">${icon('layers')}<span>${L('가로 줄', 'Rows')}</span><select data-choose="swimlane">${options(modes.map(([id, name]) => ({ id, name })), current || 'none')}</select></label>`;
}


/** The pages above this one, from the top. */
function pageTrail(pages, page) {
  const trail = [];
  const seen = new Set([page.id]);
  let current = pages.find((item) => item.id === page.parentId);
  while (current && !seen.has(current.id)) {
    trail.unshift(current);
    seen.add(current.id);
    current = pages.find((item) => item.id === current.parentId);
  }
  return [...trail, page];
}

/** Formatting buttons: [format, icon, Korean, English, shortcut]. A '|' starts a new group. */
const DOC_TOOLS = [
  ['undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z'], ['redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y'], '|',
  ['p', 'paragraph', '본문', 'Body text', ''], ['h1', 'h1', '제목 1', 'Heading 1', ''], ['h2', 'h2', '제목 2', 'Heading 2', ''], ['h3', 'h3', '제목 3', 'Heading 3', ''], ['h4', 'h4', '제목 4', 'Heading 4', ''], ['h5', 'h5', '제목 5', 'Heading 5', ''], ['h6', 'h6', '제목 6', 'Heading 6', ''], '|',
  ['bold', 'bold', '굵게', 'Bold', 'Ctrl+B'], ['italic', 'italic', '기울임', 'Italic', 'Ctrl+I'], ['strike', 'strike', '취소선', 'Strikethrough', ''], ['code', 'code', '코드', 'Inline code', ''], '|',
  ['ul', 'list', '글머리 목록', 'Bulleted list', ''], ['ol', 'listNumber', '번호 목록', 'Numbered list', ''], ['task', 'check', '할 일 목록', 'Task list', ''], ['panel', 'info', '패널 (정보·주의·경고)', 'Panel (info, note, warning)', ''], ['status', 'tag', '상태 표시', 'Status label', ''], ['quote', 'quote', '인용', 'Quote', ''], ['pre', 'codeBlock', '코드 블록', 'Code block', ''], ['hr', 'divider', '구분선', 'Divider', ''], '|',
  ['link', 'link', '링크', 'Link', ''], ['table', 'table', '표', 'Table', ''], ['toc', 'toc', '목차 넣기', 'Insert a table of contents', ''], ['children', 'layers', '하위 페이지 목록 넣기', 'Insert the child page list', ''], ['issue', 'issues', '이슈 넣기 (한 이슈 또는 질의 목록)', 'Insert issues (one issue or a query list)', ''], '|',
  ['toggle', 'chevronRight', '토글 (접었다 펴는 블록)', 'Toggle (a block that folds)', ''], ['columns2', 'columns', '두 단', 'Two columns', ''], ['math-inline', 'sigma', '수식 (줄 안) · 블록 수식은 / 메뉴의 "수식 블록"', 'Equation (inline) · for a block, "Equation block" in the / menu', ''], ['diagram', 'diagram', '다이어그램 (흐름도·순서도·원그래프)', 'Diagram (flowchart, sequence, pie)', ''], ['bookmark', 'bookmark', '북마크 (주소를 카드로)', 'Bookmark (an address as a card)', ''], ['button', 'pointer', '버튼 (누르면 정해 둔 내용 넣기)', 'Button (puts in preset content)', ''], ['synced', 'restore', '동기화 블록 (다른 페이지에 같은 내용으로 보이기)', 'Synced block (shows the same in other pages)', ''], ['embed', 'database', '데이터베이스·동기화 블록 넣기', 'Insert a database or a synced block', ''], '|',
  ['excerpt', 'copy', '발췌 표시 (다른 페이지가 가져다 쓰는 부분)', 'Mark an excerpt (the part other pages can pull in)', ''], ['properties', 'database', '페이지 속성 표', 'Page properties table', ''], ['pagemacro', 'book', '다른 페이지 넣기 · 발췌 넣기 · 속성 보고서', 'Include a page, its excerpt, or a properties report', ''],
];

/** What the embed bar offers: databases (their live views) and synced blocks (shown here as they are there). */
function embedChoices(ctx, page) {
  const readable = (item) => canReadPage(ctx.ws, item, ctx.user?.id);
  const databases = (ctx.ws.articles || []).filter((item) => item.kind === 'table' && !item.trashed && readable(item));
  const synced = syncedBlocks(ctx.ws, ctx.user?.id).filter((item) => item.page.id !== page.id);
  const group = (label, items) => (items.length ? `<optgroup label="${esc(label)}">${items.join('')}</optgroup>` : '');
  return group(L('데이터베이스', 'Databases'), databases.map((item) => `<option value="database:${esc(item.id)}">${esc(item.title)}</option>`))
    + group(L('동기화 블록', 'Synced blocks'), synced.map((item) => `<option value="synced-ref:${esc(item.id)}">${esc(item.page.title)} · ${esc(item.first || item.id)}</option>`))
    || `<option value="">${esc(L('넣을 데이터베이스나 동기화 블록이 없습니다', 'No database or synced block to insert'))}</option>`;
}

/** The pages a page may include: those the writer can read, as "KEY/Title" (its own workspace's first). */
function pageChoices(ctx, page) {
  const spaces = new Map((ctx.ws.spaces || []).map((space) => [space.id, space]));
  const pages = (ctx.ws.articles || []).filter((item) => !item.trashed && item.id !== page.id && item.kind !== 'board' && canReadPage(ctx.ws, item, ctx.user?.id));
  pages.sort((a, b) => (a.spaceId === page.spaceId ? 0 : 1) - (b.spaceId === page.spaceId ? 0 : 1) || String(spaces.get(a.spaceId)?.name || '').localeCompare(String(spaces.get(b.spaceId)?.name || '')) || String(a.title).localeCompare(String(b.title)));
  return pages.map((item) => {
    const space = spaces.get(item.spaceId);
    const ref = item.spaceId === page.spaceId ? item.title : `${space?.key || ''}/${item.title}`;
    return `<option value="${esc(ref)}">${esc(space?.name || '')} › ${esc(item.title)}</option>`;
  }).join('') || `<option value="">${esc(L('넣을 페이지가 없습니다', 'There is no page to include'))}</option>`;
}

/** Every label used on a page the writer can read (for the properties report). */
function pageLabels(ctx) {
  const labels = new Set();
  for (const item of ctx.ws.articles || []) if (!item.trashed && canReadPage(ctx.ws, item, ctx.user?.id)) for (const label of item.labels || []) labels.add(label);
  return [...labels].sort();
}

/** A page in edit mode: title, formatting bar, the document itself, and Markdown source on request. */
function docEditor(ctx, page) {
  const draft = ctx.ui.pageDraft?.id === page.id ? ctx.ui.pageDraft : null;
  const source = Boolean(ctx.ui.pageSource);
  const html = draft?.html ?? editorPageHtml(ctx.ws, page.body || '', page.attachments || []);
  const tools = DOC_TOOLS.map((tool) => (tool === '|'
    ? '<span class="doc-tool-sep"></span>'
    : `<button type="button" class="doc-tool" data-format="${tool[0]}" title="${esc(L(tool[2], tool[3]))}${tool[4] ? ` · ${tool[4]}` : ''}" aria-label="${esc(L(tool[2], tool[3]))}" ${source ? 'disabled' : ''}>${icon(tool[1])}</button>`)).join('');
  return `<div class="doc-editor" data-page="${esc(page.id)}">
    <input id="page-title" class="doc-title-input" value="${esc(draft?.title ?? page.title)}" placeholder="${esc(L('제목', 'Title'))}" aria-label="${esc(L('제목', 'Title'))}">
    <div class="doc-toolbar" role="toolbar" aria-label="${esc(L('서식', 'Formatting'))}">${tools}
      <span class="doc-tool-sep"></span>
      <button type="button" class="doc-tool" data-action="insert-mention" title="${esc(L('사람 언급 (@)', 'Mention someone (@)'))}" aria-label="${esc(L('사람 언급', 'Mention someone'))}">${icon('user')}</button>
      <button type="button" class="doc-tool" data-action="pick-page-file" data-id="${esc(page.id)}" data-kind="image" title="${esc(L('이미지 넣기', 'Insert an image'))}" aria-label="${esc(L('이미지', 'Image'))}">${icon('image')}</button>
      <button type="button" class="doc-tool" data-action="pick-page-file" data-id="${esc(page.id)}" data-kind="file" title="${esc(L('파일 첨부', 'Attach a file'))}" aria-label="${esc(L('파일', 'File'))}">${icon('paperclip')}</button>
      <span class="grow"></span>
      <button type="button" class="doc-tool${source ? ' active' : ''}" data-action="page-source" title="${esc(source ? L('문서로 쓰기', 'Write as a document') : L('Markdown 원본 보기', 'Show the Markdown source'))}" aria-pressed="${source ? 'true' : 'false'}">${icon('codeBlock')}</button>
    </div>
    <div class="doc-issue-bar" hidden>
      <select id="doc-issue-mode" aria-label="${esc(L('넣을 것', 'What to insert'))}"><option value="one">${L('이슈 하나', 'One issue')}</option><option value="list">${L('이슈 목록', 'Issue list')}</option></select>
      <select id="doc-issue-project" aria-label="${esc(L('과제', 'Project'))}">${(ctx.ws.projects || []).filter((item) => !item.archived).map((item) => `<option value="${esc(item.key)}"${item.id === ctx.project?.id ? ' selected' : ''}>${esc(item.key)} · ${esc(item.name)}</option>`).join('')}</select>
      <input id="doc-issue-text" placeholder="${esc(L('이슈 하나: 키 (예: PAY-12)', 'One issue: its key (e.g. PAY-12)'))}" aria-label="${esc(L('이슈 키', 'Issue key'))}">
      <select id="doc-issue-filter" aria-label="${esc(L('목록의 필터', "The list's filter"))}" title="${esc(L('이슈 목록: 어떤 이슈를 보일지', 'Issue list: which issues it shows'))}">${issueListChoices(ctx)}</select>
      <button type="button" class="small-button" data-format="issue-apply">${icon('check')}<span>${L('넣기', 'Insert')}</span></button>
    </div>
    ${richBars()}
    <div class="doc-link-bar" hidden><input id="doc-link-url" placeholder="https://" aria-label="${esc(L('링크 주소', 'Link address'))}"><button type="button" class="small-button" data-format="link-apply">${icon('check')}<span>${L('넣기', 'Insert')}</span></button></div>
    <div class="doc-page-bar" hidden>
      <select id="doc-page-mode" aria-label="${esc(L('넣을 것', 'What to insert'))}"><option value="link">${L('페이지 링크', 'Link to the page')}</option><option value="include">${L('페이지 전체', 'Whole page')}</option><option value="excerpt-include">${L('페이지의 발췌', "The page's excerpt")}</option><option value="properties-report">${L('속성 보고서 (라벨)', 'Properties report (label)')}</option></select>
      <select id="doc-page-ref" aria-label="${esc(L('페이지', 'Page'))}">${pageChoices(ctx, page)}</select>
      <input id="doc-page-label" hidden placeholder="${esc(L('라벨 (예: 회의록)', 'Label (e.g. meeting-notes)'))}" aria-label="${esc(L('라벨', 'Label'))}" list="doc-page-labels"><datalist id="doc-page-labels">${pageLabels(ctx).map((label) => `<option value="${esc(label)}">`).join('')}</datalist>
      <button type="button" class="small-button" data-format="pagemacro-apply">${icon('check')}<span>${L('넣기', 'Insert')}</span></button>
    </div>
    <div class="doc-embed-bar" hidden>
      <select id="doc-embed-choice" aria-label="${esc(L('넣을 것', 'What to insert'))}">${embedChoices(ctx, page)}</select>
      <button type="button" class="small-button" data-format="embed-apply">${icon('check')}<span>${L('넣기', 'Insert')}</span></button>
    </div>
    <div id="page-doc" class="md doc-body doc-writing" contenteditable="true" spellcheck="true" data-page="${esc(page.id)}" ${source ? 'hidden' : ''}>${html.trim() ? html : '<p><br></p>'}</div>
    <textarea id="page-body" class="doc-source" rows="18" ${source ? '' : 'hidden'} spellcheck="false">${esc(draft?.markdown ?? page.body ?? '')}</textarea>
    <div class="doc-edit-foot">
      <label class="form-row"><span>${icon('tag')}${L('라벨', 'Labels')}</span><input id="page-labels" value="${esc((page.labels || []).join(' '))}" placeholder="${esc(L('띄어쓰기로 나눕니다', 'Separated by spaces'))}"></label>
      <span class="grow"></span>
      <span id="page-save-state" class="save-state" aria-live="polite">${esc(L('바뀐 내용은 저절로 저장됩니다', 'Changes save by themselves'))}</span>
    </div>
  </div>`;
}

/**
 * What a page's issue list can show: a few ready-made sets for the project chosen in the bar, then each
 * project's saved filters (value "KEY|conditions"; an empty key means the project chosen in the bar).
 */
function issueListChoices(ctx) {
  const ready = [
    ['', L('모든 이슈', 'All issues')],
    ['state=open', L('끝나지 않은 이슈', 'Issues not done')],
    ['assignee=me; state=open', L('내 미해결 이슈', 'My open issues')],
    ['sprint=open', L('진행 중 스프린트', 'Active sprint')],
    ['state=done', L('끝난 이슈', 'Done issues')],
  ].map(([text, label]) => `<option value="|${esc(text)}">${esc(label)}</option>`).join('');
  const saved = (ctx.ws.projects || []).filter((item) => !item.archived).map((item) => {
    const list = visibleFilters(item, ctx.user?.id);
    if (!list.length) return '';
    return `<optgroup label="${esc(`${item.key} · ${L('저장한 필터', 'Saved filters')}`)}">${list.map((filter) => `<option value="${esc(`${item.key}|${filterToText(conditionsOf(filter))}`)}">${esc(nameOf(filter))}</option>`).join('')}</optgroup>`;
  }).join('');
  return `<optgroup label="${esc(L('준비된 목록', 'Ready-made lists'))}">${ready}</optgroup>${saved}`;
}
