// A project's Documents & files: links to documents, pages and workspaces that live on their own (the project
// does not own them), and the files the project keeps itself. An issue can link documents the same way.
import { FORMS, canSeeDocument, visibleDocuments } from '../domain/documents.js';
import { describeLink } from '../domain/links.js';
import { allowed } from '../domain/permissions.js';
import { canSeeSpace, visibleSpaces } from '../domain/teams.js';
import { canReadPage, pagesIn } from '../domain/wiki.js';
import { empty, esc, formatWhen, icon, L, nameOf, pageHead, person } from './bits.js';

const KIND = {
  doc: ['file', ['문서', 'Document']],
  page: ['book', ['페이지', 'Page']],
  space: ['layers', ['작업 공간', 'Workspace']],
};

const SHARE = { private: ['나만', 'Only me'], team: ['팀', 'Team'], company: ['회사 전체', 'Company'] };

function size(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

/** Where the linked item lives and who reads it, in a few words. */
function placeOf(ctx, link) {
  const item = link.item;
  if (!item) return '';
  if (link.kind === 'doc') {
    const share = SHARE[item.visibility] || SHARE.private;
    const team = item.visibility === 'team' ? (ctx.ws.teams || []).find((t) => t.id === item.teamId)?.name : '';
    return `${L('문서', 'Documents')} · ${L(share[0], share[1])}${team ? ` · ${team}` : ''}`;
  }
  if (link.kind === 'page') return (ctx.ws.spaces || []).find((space) => space.id === item.spaceId)?.name || '';
  return item.scope === 'team' ? `${L('팀', 'Team')} · ${(ctx.ws.teams || []).find((t) => t.id === item.teamId)?.name || ''}` : L('회사 전체', 'Company');
}

function readable(ctx, link) {
  const item = link.item;
  if (!item) return false;
  if (link.kind === 'doc') return canSeeDocument(ctx.ws, item, ctx.user?.id);
  if (link.kind === 'page') return canReadPage(ctx.ws, item, ctx.user?.id);
  return canSeeSpace(ctx.ws, item, ctx.user?.id);
}

/** One row of links: open, where it lives, who linked it, and Remove for people who may edit the project. */
function linkRows(ctx, links, { issueId = '', edit = false } = {}) {
  return links.map((raw) => {
    const link = describeLink(ctx.ws, raw);
    const [glyph, kind] = KIND[link.kind] || KIND.doc;
    const ok = !link.missing && readable(ctx, link);
    const title = link.missing ? L('(지워진 항목)', '(deleted)') : (ok ? link.title : L('(열 수 없는 문서 — 만든 사람만 봅니다)', '(cannot open — private to its author)'));
    const open = ok
      ? `<button type="button" class="link-title" data-action="open-link" data-kind="${esc(link.kind)}" data-ref="${esc(link.refId)}">${icon(glyph)}<b>${esc(title)}</b></button>`
      : `<span class="link-title muted">${icon(link.missing ? 'alert' : 'lock')}<b>${esc(title)}</b></span>`;
    const remove = edit ? `<button type="button" class="icon-button" data-action="unlink-doc" data-id="${esc(link.id)}"${issueId ? ` data-issue="${esc(issueId)}"` : ''} title="${esc(L('링크 지우기 (원본은 그대로)', 'Remove the link (the original stays)'))}" aria-label="${esc(L('링크 지우기', 'Remove the link'))}">${icon('close')}</button>` : '';
    return `<tr><td>${open}</td><td>${esc(L(kind[0], kind[1]))}</td><td>${esc(ok ? placeOf(ctx, link) : '')}</td><td>${esc(person(ctx.ws, link.by)?.name || '')}</td><td>${esc(formatWhen(link.at || ''))}</td><td class="actions">${remove}</td></tr>`;
  }).join('');
}

function linkTable(rows) {
  return `<table class="data link-table"><thead><tr><th>${L('제목', 'Title')}</th><th>${L('종류', 'Kind')}</th><th>${L('있는 곳', 'Where it lives')}</th><th>${L('링크한 사람', 'Linked by')}</th><th>${L('링크한 날', 'Linked')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** The project's Documents & files screen. */
export function projectDocsView(ctx) {
  const project = ctx.project;
  const edit = allowed(ctx.ws, project, ctx.user?.id, 'edit');
  const attach = allowed(ctx.ws, project, ctx.user?.id, 'attach');
  const remove = allowed(ctx.ws, project, ctx.user?.id, 'delete');
  const actions = [
    edit ? `<button type="button" class="button primary" data-action="project-doc-link">${icon('link')}<span>${L('문서 링크', 'Link a document')}</span></button>` : '',
    edit ? `<button type="button" class="button" data-action="project-new-doc">${icon('file')}<span>${L('새 문서', 'New document')}</span></button>` : '',
    edit ? `<button type="button" class="button" data-action="project-new-page">${icon('book')}<span>${L('새 페이지', 'New page')}</span></button>` : '',
    attach ? `<button type="button" class="button" data-action="pick-project-file">${icon('paperclip')}<span>${L('파일 첨부', 'Attach files')}</span></button>` : '',
  ].join('');
  const links = project.docLinks || [];
  const issueLinks = (project.issues || []).filter((issue) => (issue.docLinks || []).length);
  const issueRows = issueLinks.map((issue) => `<tr class="link-issue-row"><td colspan="6"><button type="button" class="link-title" data-action="open-issue" data-id="${esc(issue.id)}">${icon('issues')}<b>${esc(issue.key)}</b><span>${esc(issue.summary)}</span></button></td></tr>${linkRows(ctx, issue.docLinks, { issueId: issue.id, edit })}`).join('');
  const files = (project.files || []).map((file) => {
    const mayRemove = remove || file.by === ctx.user?.id;
    return `<tr><td><a class="link-title file-link" href="${esc(file.data || '')}" download="${esc(file.name)}">${icon(/^image\//i.test(file.mime || '') ? 'image' : 'paperclip')}<b>${esc(file.name)}</b></a></td><td>${esc(size(file.size))}</td><td>${esc(person(ctx.ws, file.by)?.name || '')}</td><td>${esc(formatWhen(file.created || ''))}</td><td class="actions">${mayRemove ? `<button type="button" class="icon-button" data-action="remove-project-file" data-file="${esc(file.id)}" title="${esc(L('파일 지우기', 'Remove the file'))}" aria-label="${esc(L('파일 지우기', 'Remove the file'))}">${icon('trash')}</button>` : ''}</td></tr>`;
  }).join('');
  return `<div class="page project-docs">
    ${pageHead(L('문서와 파일', 'Documents & files'), actions, 'project-docs')}
    <p class="muted">${L('문서와 페이지는 과제와 따로 관리됩니다. 여기에는 원본으로 가는 링크와 이 과제가 직접 가진 파일이 모입니다. 팀 문서를 링크하면 이 과제 사람도 읽을 수 있습니다.', 'Documents and pages are managed apart from projects. This screen gathers links to the originals and the files this project keeps itself. Linking a team document lets this project\'s people read it.')}</p>
    <section class="panel-card"><h2>${icon('link')}<span>${L('링크한 문서와 페이지', 'Linked documents and pages')}</span><span class="chip">${links.length}</span></h2>
      ${links.length ? linkTable(linkRows(ctx, links, { edit })) : empty(L('링크한 문서가 없습니다. "문서 링크"로 문서, 페이지, 작업 공간을 이어 두세요.', 'Nothing is linked yet. Use "Link a document" to link a document, a page or a workspace.'))}
    </section>
    <section class="panel-card"><h2>${icon('issues')}<span>${L('이슈에 링크한 문서', 'Documents linked to issues')}</span><span class="chip">${issueLinks.reduce((n, issue) => n + issue.docLinks.length, 0)}</span></h2>
      ${issueRows ? linkTable(issueRows) : empty(L('이슈에 링크한 문서가 없습니다. 이슈의 "문서" 칸에서 링크합니다.', 'No issue links a document. Link one from an issue\'s Documents box.'))}
    </section>
    <section class="panel-card project-files" data-project-drop="${esc(project.id)}"><h2>${icon('paperclip')}<span>${L('첨부 파일', 'Attached files')}</span><span class="chip">${(project.files || []).length}</span></h2>
      <p class="muted">${L('계약서, 도면, 표처럼 과제가 직접 가진 파일입니다. 여기에 파일을 끌어다 놓아도 됩니다 (파일 하나 700 KB까지).', 'Files the project keeps itself, such as contracts, drawings and sheets. You can drop files here too (up to 700 KB each).')}</p>
      ${files ? `<table class="data"><thead><tr><th>${L('파일', 'File')}</th><th>${L('크기', 'Size')}</th><th>${L('올린 사람', 'Added by')}</th><th>${L('올린 날', 'Added')}</th><th></th></tr></thead><tbody>${files}</tbody></table>` : empty(L('첨부한 파일이 없습니다.', 'No files yet.'))}
    </section>
  </div>`;
}

/** The window that picks what to link: documents, pages or workspaces the person may open. */
export function linkPicker(ctx) {
  const modal = ctx.ui.modal || {};
  const tab = ['doc', 'page', 'space'].includes(modal.tab) ? modal.tab : 'doc';
  const owner = modal.issueId ? (ctx.project.issues || []).find((issue) => issue.id === modal.issueId) : ctx.project;
  const have = new Set((owner?.docLinks || []).map((link) => `${link.kind}:${link.refId}`));
  const userId = ctx.user?.id;
  let items = [];
  if (tab === 'doc') {
    items = visibleDocuments(ctx.ws, userId).map((doc) => ({ id: doc.id, title: doc.title, sub: `${nameOf(FORMS.find((form) => form.id === doc.templateId)) || ''} · ${person(ctx.ws, doc.authorId)?.name || ''}`, lock: doc.visibility === 'private' }));
  } else if (tab === 'page') {
    for (const space of visibleSpaces(ctx.ws, userId)) {
      for (const page of pagesIn(ctx.ws, space.id, userId)) items.push({ id: page.id, title: page.title, sub: space.name });
    }
  } else {
    items = visibleSpaces(ctx.ws, userId).map((space) => ({ id: space.id, title: space.name, sub: space.scope === 'team' ? L('팀 작업 공간', 'Team workspace') : L('회사 작업 공간', 'Company workspace') }));
  }
  const tabs = Object.entries(KIND).map(([id, [glyph, label]]) => `<button type="button" class="tab${tab === id ? ' active' : ''}" data-action="doc-link-tab" data-id="${id}">${icon(glyph)}<span>${esc(L(label[0], label[1]))}</span></button>`).join('');
  const rows = items.map((item) => {
    const linked = have.has(`${tab}:${item.id}`);
    const text = `${item.title} ${item.sub}`.toLowerCase();
    return `<button type="button" class="link-pick${linked ? ' linked' : ''}" data-action="link-doc" data-kind="${tab}" data-ref="${esc(item.id)}" data-text="${esc(text)}" ${linked ? 'disabled' : ''}>${icon(KIND[tab][0])}<span class="grow"><b>${esc(item.title || L('(제목 없음)', '(untitled)'))}</b><small>${esc(item.sub)}</small></span>${item.lock ? `<span class="chip" title="${esc(L('나만 보는 문서: 링크해도 다른 사람은 열 수 없습니다', 'Private: others cannot open it even when linked'))}">${icon('lock')}${esc(L('나만', 'Only me'))}</span>` : ''}${linked ? `<span class="chip">${icon('check')}${esc(L('링크됨', 'Linked'))}</span>` : ''}</button>`;
  }).join('');
  const where = modal.issueId ? (owner?.key || '') : `${ctx.project.key} · ${ctx.project.name}`;
  return `<div class="modal-back"><div class="modal link-picker" role="dialog" aria-label="${esc(L('문서 링크', 'Link a document'))}">
    <h2>${icon('link')}<span class="grow">${esc(L(`문서 링크 — ${where}`, `Link a document — ${where}`))}</span><button type="button" class="icon-button popup-close" data-action="modal-cancel" aria-label="${esc(L('닫기', 'Close'))}">${icon('close')}</button></h2>
    <div class="modal-body">
      <div class="tabs">${tabs}</div>
      <label class="quick-search">${icon('search')}<input id="link-filter" data-link-filter placeholder="${esc(L('제목으로 찾기', 'Find by title'))}" autocomplete="off"></label>
      <div class="link-list">${rows || empty(L('링크할 수 있는 항목이 없습니다.', 'There is nothing you can link.'))}</div>
      <p class="muted">${L('링크는 원본을 가리킵니다. 링크를 지워도 원본은 그대로입니다.', 'A link points at the original. Removing the link leaves the original as it is.')}</p>
    </div>
  </div></div>`;
}

/** The issue's documents in its side panel: one line per link, Open and Remove, and "Link a document". */
export function issueDocList(ctx, issue) {
  const edit = allowed(ctx.ws, ctx.project, ctx.user?.id, 'edit');
  const rows = (issue.docLinks || []).map((raw) => {
    const link = describeLink(ctx.ws, raw);
    const ok = !link.missing && readable(ctx, link);
    const glyph = (KIND[link.kind] || KIND.doc)[0];
    const title = link.missing ? L('(지워진 항목)', '(deleted)') : ok ? link.title : L('(열 수 없음)', '(cannot open)');
    const open = ok
      ? `<button type="button" class="link-title" data-action="open-link" data-kind="${esc(link.kind)}" data-ref="${esc(link.refId)}" title="${esc(placeOf(ctx, link))}">${icon(glyph)}<span>${esc(title)}</span></button>`
      : `<span class="link-title muted">${icon('lock')}<span>${esc(title)}</span></span>`;
    const remove = edit ? `<button type="button" class="icon-button" data-action="unlink-doc" data-id="${esc(link.id)}" data-issue="${esc(issue.id)}" title="${esc(L('링크 지우기 (원본은 그대로)', 'Remove the link (the original stays)'))}" aria-label="${esc(L('링크 지우기', 'Remove the link'))}">${icon('close')}</button>` : '';
    return `<div class="link-row">${open}${remove}</div>`;
  }).join('');
  const add = edit ? `<button type="button" class="small-button" data-action="project-doc-link" data-issue="${esc(issue.id)}">${icon('link')}<span>${L('문서 링크', 'Link a document')}</span></button>` : '';
  return `${rows || `<p class="muted">${L('링크한 문서가 없습니다.', 'No linked documents.')}</p>`}${add}`;
}
