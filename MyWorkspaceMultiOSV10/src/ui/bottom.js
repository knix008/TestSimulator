// The bottom panel: what is happening around the screen in front of you, gathered from what the program already
// keeps — the project's activity, your notifications, the chosen issue's comments, and the project's documents
// and files. Its tabs stay put while you move between screens; Ctrl+Shift+3 shows or hides it.
import { findIssue } from '../domain/store.js';
import { describeLink } from '../domain/links.js';
import { esc, formatWhen, icon, L, person } from './bits.js';
import { activityText, inboxGlyph } from './pages.js';

export const BOTTOM_TABS = ['activity', 'notices', 'comments', 'files'];

function tabLabel(id) {
  return {
    activity: ['clock', L('활동', 'Activity')],
    notices: ['bell', L('알림', 'Notifications')],
    comments: ['comment', L('의견', 'Comments')],
    files: ['paperclip', L('문서와 파일', 'Documents & files')],
  }[id];
}

const none = (text) => `<p class="muted bottom-empty">${esc(text)}</p>`;

function activityTab(ctx) {
  const project = ctx.project;
  if (!project) return none(L('과제를 열면 그 과제의 활동이 여기에 나옵니다.', 'Open a project to see its activity here.'));
  const rows = (project.activity || []).slice(0, 40).map((item) => `<button type="button" class="bottom-row" data-action="open-issue" data-id="${esc(item.issueId || '')}" ${item.issueId && findIssue(project, item.issueId) ? '' : 'disabled'}>${icon('clock')}<span>${esc(activityText(ctx, item))}</span><small>${esc(formatWhen(item.at))}</small></button>`).join('');
  return rows || none(L('아직 활동이 없습니다.', 'No activity yet.'));
}

function noticesTab(ctx) {
  const me = ctx.user?.id;
  const mine = [
    ...(ctx.project?.notifications || []).filter((item) => item.userId === me).map((item) => ({ item, inbox: false })),
    ...(ctx.ws.inbox || []).filter((item) => item.userId === me).map((item) => ({ item, inbox: true })),
  ].sort((a, b) => String(b.item.at || '').localeCompare(String(a.item.at || ''))).slice(0, 40);
  const rows = mine.map(({ item, inbox }) => (inbox
    ? `<button type="button" class="bottom-row${item.read ? '' : ' unread'}" data-action="open-inbox" data-id="${esc(item.id)}">${icon(inboxGlyph(item))}<span>${esc(activityText(ctx, item))}</span><small>${esc(formatWhen(item.at))}</small></button>`
    : `<button type="button" class="bottom-row${item.read ? '' : ' unread'}" data-action="mark-read" data-id="${esc(item.id)}" data-issue="${esc(item.issueId || '')}">${icon('bell')}<span>${esc(activityText(ctx, item))}</span><small>${esc(formatWhen(item.at))}</small></button>`)).join('');
  return rows || none(L('알림이 없습니다.', 'No notifications.'));
}

function commentsTab(ctx) {
  const issue = ctx.project && ctx.ui.issueId ? findIssue(ctx.project, ctx.ui.issueId) : null;
  if (!issue) return none(L('이슈를 고르면 그 이슈의 의견이 여기에 나옵니다.', 'Choose an issue to see its comments here.'));
  // A comment opens the issue at that comment.
  const rows = (issue.comments || []).slice().reverse().map((comment) => `<button type="button" class="bottom-comment" data-action="open-issue-comment" data-id="${esc(issue.id)}" data-comment="${esc(comment.id)}" title="${esc(L('이슈에서 이 의견 보기', 'Show this comment in the issue'))}"><b>${esc(person(ctx.ws, comment.authorId)?.name || '')}</b><small>${esc(formatWhen(comment.created || ''))}</small><span>${esc(String(comment.body || '').replace(/\s+/g, ' ').slice(0, 240))}</span></button>`).join('');
  const head = `<div class="bottom-sub"><button type="button" class="link-title" data-action="open-issue" data-id="${esc(issue.id)}">${icon('issues')}<b>${esc(issue.key)}</b><span>${esc(issue.summary)}</span></button><span class="grow"></span><button type="button" class="small-button" data-action="issue-comments" data-id="${esc(issue.id)}">${icon('comment')}<span>${L('의견 쓰기', 'Write a comment')}</span></button></div>`;
  return head + (rows || none(L('의견이 없습니다.', 'No comments yet.')));
}

function filesTab(ctx) {
  const project = ctx.project;
  if (!project) return none(L('과제를 열면 그 과제가 링크한 문서와 파일이 여기에 나옵니다.', 'Open a project to see the documents it links and its files here.'));
  const glyph = { doc: 'file', page: 'book', space: 'layers' };
  const links = (project.docLinks || []).map((raw) => describeLink(ctx.ws, raw)).filter((link) => !link.missing).map((link) => `<button type="button" class="bottom-row" data-action="open-link" data-kind="${esc(link.kind)}" data-ref="${esc(link.refId)}">${icon(glyph[link.kind] || 'file')}<span>${esc(link.title)}</span><small>${esc(formatWhen(link.at || ''))}</small></button>`).join('');
  // A file opens in the program's file viewer (src/ui/fileview.js), which also downloads it.
  const files = (project.files || []).map((file) => `<button type="button" class="bottom-row" data-action="view-project-file" data-project="${esc(project.id)}" data-id="${esc(file.id)}" title="${esc(L('파일 보기', 'View the file'))}">${icon(/^image\//i.test(file.mime || '') ? 'image' : 'paperclip')}<span>${esc(file.name)}</span><small>${esc(formatWhen(file.created || ''))}</small></button>`).join('');
  const all = `<div class="bottom-sub"><span class="muted">${esc(L('과제와 따로 관리되는 문서로 가는 링크와, 과제가 가진 파일', 'Links to documents kept apart from the project, and the project\'s own files'))}</span><span class="grow"></span><button type="button" class="small-button" data-action="go" data-view="project-docs">${icon('paperclip')}<span>${L('문서와 파일 화면', 'Documents & files screen')}</span></button></div>`;
  return all + ((links + files) || none(L('링크한 문서도 첨부 파일도 없습니다.', 'No linked documents and no files.')));
}

export function renderBottom(ctx) {
  const tab = BOTTOM_TABS.includes(ctx.settings?.bottomTab) ? ctx.settings.bottomTab : 'activity';
  const count = {
    notices: [...(ctx.project?.notifications || []), ...(ctx.ws.inbox || [])].filter((item) => item.userId === ctx.user?.id && !item.read).length,
    comments: ctx.project && ctx.ui.issueId ? (findIssue(ctx.project, ctx.ui.issueId)?.comments || []).length : 0,
    files: ctx.project ? (ctx.project.docLinks || []).length + (ctx.project.files || []).length : 0,
  };
  const tabs = BOTTOM_TABS.map((id) => {
    const [glyph, label] = tabLabel(id);
    return `<button type="button" class="bottom-tab${id === tab ? ' active' : ''}" data-action="bottom-tab" data-id="${id}" role="tab" aria-selected="${id === tab ? 'true' : 'false'}">${icon(glyph)}<span>${esc(label)}</span>${count[id] ? `<small class="chip">${count[id]}</small>` : ''}</button>`;
  }).join('');
  const body = { activity: activityTab, notices: noticesTab, comments: commentsTab, files: filesTab }[tab](ctx);
  // Fold and unfold like the side panels: folded, only this bar stays (its tabs still open the panel).
  const open = ctx.settings?.showBottomPanel !== false;
  const label = open ? L('아래 패널 접기', 'Fold the bottom panel') : L('아래 패널 펴기', 'Unfold the bottom panel');
  const toggle = `<button type="button" class="icon-button" data-action="toggle-panel" data-id="bottom" title="${esc(`${label} · Ctrl+Shift+3`)}" aria-label="${esc(label)}" aria-expanded="${open ? 'true' : 'false'}">${icon(open ? 'foldDown' : 'foldUp')}</button>`;
  return `<div class="bottom-head" role="tablist">${tabs}<span class="grow"></span>${toggle}</div>${open ? `<div class="bottom-body">${body}</div>` : ''}`;
}
