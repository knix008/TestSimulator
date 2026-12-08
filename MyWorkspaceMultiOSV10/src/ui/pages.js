import { backgroundSpeed, backgroundTransparency } from '../domain/settings.js';
import { mayAttach } from '../domain/attach.js';
import { fileButton, filesBox, refText } from './files.js';
import { WEEK_START_DAYS, weekOrder, weekStartKey } from '../domain/week.js';
import { GADGETS, LINK_TYPES, ROLES } from '../domain/catalog.js';
import { getLanguage } from '../i18n.js';
import { renderMarkdown } from '../domain/markdown.js';
import { conditionsOf, describeFilter, runFilter } from '../domain/issue-filter.js';
import { issueFilterBar, issueFilterState, issueFilterTools } from './issuefilter.js';
import { reactionBar } from './reactions.js';
import { burndown, burnup, createdResolved, cumulativeFlow, GROUP_FIELDS, groupIssues, inspect, pie, slaState, sprintReport, timeInStatus, timeReport, timesheet, velocity, versionReport } from '../domain/reports.js';
import { cardGrid } from './cardgrid.js';
import { calendarOf, controlChart, epicBurndown, groupLanes } from '../domain/services.js';
import { visibleDocuments } from '../domain/documents.js';
import { noticeChecked } from '../domain/notices.js';
import { allowed, isWorkspaceAdmin, orderedProjects, participatesIn, projectAncestors } from '../domain/permissions.js';
import { canReadPage } from '../domain/wiki.js';
import { activeSprint, canDeleteProject, cardColorOf, CARD_COLOR_MODES, findIssue, movesFrom, myDashboard, projectLabels, visibleFilters } from '../domain/store.js';
import { projectMethods, teamOfProject } from '../domain/teams.js';
import { methodChecks, teamsView, teamView } from './teams.js';
import { dateInputValue, formatDuration } from '../domain/util.js';
import { CUSTOM_KEYS } from '../themes.js';
import { formatCountdown, formatLockMinutes, LOCK_ATTEMPTS, LOCK_CHOICES, LOCK_MIN_MINUTES, lockPolicy } from '../domain/signin-lock.js';
import { avatar, backButton, badge, byId, empty, esc, itemActions, foldBox, formatWhen, icon, L, nameOf, options, pageHead, panelFrame, person, safeColor, typeBadge, userOptions } from './bits.js';
import { navLabel } from './chrome.js';
import { BACKGROUND_INTERVALS, BACKGROUNDS, knownBackground } from './background.js';
import { databaseConnection, encryptionPanel, schemaPanel, startupOptions } from './start.js';
import { assistantSettings } from './assistant.js';
import { approvalBlock, calendarView, documentsView, extensionsView, knowledgeView, openPageOf, openSpaceOf, pageInfoPanel, spaceInfoPanel, laneLabel, mailSettings, plansView, portalView, screenSection, swimlaneOptions } from './extra.js';
import { searchView } from './search.js';
import { auditDetail, auditView } from './audit.js';
import { documentPreview } from './extra.js';
import { starButton } from './stars.js';
import { levelOf, levelsFor, securityLevels } from '../domain/security.js';
import { subscriptionsOf } from '../domain/subscriptions.js';
import { archivedIssues } from '../domain/archive.js';
import { canSeeIssue } from '../domain/security.js';
import { timelineView } from './timeline.js';
import { executionsView, qualityBlock, requirementsView, testsView, traceView } from './quality.js';
import { scheduleView } from './schedule.js';
import { plannerView } from './planner.js';
import { issueDocList, projectDocsView } from './projectdocs.js';
import { blockersOf } from '../domain/dependencies.js';
import { finderBar, issueFacets, issueVisible, keepBlock, matchesText, screenFind } from './finder.js';

const dur = (value) => formatDuration(value, getLanguage());

/** The issue list's issues: those that pass the list's filter, in the order of the clicked heading. */
function filtered(ctx) {
  if (!ctx.project) return { issues: [] };
  return runFilter(ctx.ws, ctx.project, issueFilterState(ctx).conditions, { user: ctx.user, now: ctx.now, sort: ctx.ui.sort });
}

function need(ctx, title) {
  if (ctx.project) return '';
  return `<div class="page">${pageHead(title, '', ctx.ui.view)}<p>${L('과제 홈에서 과제를 만드세요.', 'Create a project from Project home.')}</p><button type="button" class="button primary" data-action="go" data-view="home">${icon('home')}<span>${esc(navLabel('home'))}</span></button></div>`;
}

export function showRight(ctx) {
  if (ctx.ui.view === 'knowledge') return Boolean(openPageOf(ctx) || openSpaceOf(ctx));
  // Lists: the chosen item shows on the right.
  if (ctx.ui.view === 'documents') return !ctx.ui.docId;
  if (ctx.ui.view === 'audit') return true;
  return Boolean(ctx.project) && ['board', 'backlog', 'issues', 'issue', 'roadmap', 'queues', 'health', 'filters', 'archive', 'notifications', 'requirements', 'trace', 'tests', 'executions'].includes(ctx.ui.view);
}

export function renderView(ctx) {
  if (ctx.ui.view === 'home') return home(ctx);
  if (ctx.ui.view === 'help') return help(ctx);
  if (ctx.ui.view === 'search') return searchView(ctx);
  if (ctx.ui.view === 'notifications' && !ctx.project) return notifications(ctx);
  if (ctx.ui.view === 'knowledge') return knowledgeView(ctx);
  if (ctx.ui.view === 'documents') return documentsView(ctx);
  if (ctx.ui.view === 'calendar') return calendarView(ctx);
  if (ctx.ui.view === 'portal') return portalView(ctx);
  if (ctx.ui.view === 'plans') return plansView(ctx);
  if (ctx.ui.view === 'extensions') return extensionsView(ctx);
  if (ctx.ui.view === 'settings') return settings(ctx);
  if (ctx.ui.view === 'project-settings') return projectSettings(ctx);
  if (ctx.ui.view === 'users') return usersAdmin(ctx);
  if (ctx.ui.view === 'audit') return auditView(ctx);
  if (ctx.ui.view === 'projects') return projectsAdmin(ctx);
  if (ctx.ui.view === 'teams') return teamsView(ctx);
  if (ctx.ui.view === 'team') return teamView(ctx);
  // The planner works with or without an open project (then: the person's own work everywhere).
  if (ctx.ui.view === 'planner') return plannerView(ctx);
  const missing = need(ctx, navLabel(ctx.ui.view));
  if (missing) return missing;
  const views = { board, backlog, roadmap, timeline: timelineView, issues, queues, dashboard, reports, releases, components, filters, archive: archiveView, people, health, notifications, settings, issue, requirements: requirementsView, trace: traceView, tests: testsView, executions: executionsView, schedule: scheduleView, 'project-docs': projectDocsView };
  return (views[ctx.ui.view] || home)(ctx);
}

function home(ctx) {
  if (!ctx.ws.projects.length) {
    const action = (name, glyph, ko, en, extra = '', primary = false) => `<button type="button" class="button${primary ? ' primary' : ''}" data-action="${name}" ${extra}>${icon(glyph)}<span>${L(ko, en)}</span></button>`;
    return `<div class="page home empty-home"><div class="center-empty">${icon('home')}
      <p>${L('과제를 생성하거나 여세요.', 'Create or open a project.')}</p>
      <div class="page-actions">
        ${action('new-project', 'plus', '새 과제', 'New project', '', true)}
        ${action('open-file', 'folder', '열기', 'Open')}
        ${action('browse-examples', 'box', '예제 고르기', 'Choose an example')}
        ${action('start-tutorial', 'play', '튜토리얼', 'Tutorial')}
      </div>
      <div class="page-actions">
        ${action('open-guide', 'book', '사용 설명서', "User's guide", 'data-id="guide"')}
        ${action('open-guide', 'play', '튜토리얼 문서', 'Tutorial document', 'data-id="tutorial"')}
        ${action('go', 'database', '설정 · 데이터베이스', 'Settings · Database', 'data-view="settings" data-section="database"')}
      </div>
    </div></div>`;
  }
  const find = screenFind(ctx);
  // My projects (the administrator: all), as in the left navigation; Company → Projects lists every project.
  const cards = orderedProjects(ctx.ws).filter((project) => {
    if (!participatesIn(ctx.ws, project, ctx.user?.id)) return false;
    if (!matchesText(find.q, project.key, project.name, project.description)) return false;
    if (find.kind && project.type !== find.kind) return false;
    if (find.state === 'archived') return Boolean(project.archived);
    if (find.state === 'active') return !project.archived;
    return true;
  }).map((project) => {
    const parent = projectAncestors(ctx.ws, project)[0];
    const kind = nameOf(project.type === 'service' ? { ko: '서비스', en: 'Service' } : project.type === 'business' ? { ko: '업무', en: 'Business' } : { ko: '소프트웨어', en: 'Software' });
    return `<button type="button" class="project-card${project.id === ctx.ws.activeProjectId ? ' active' : ''}" data-action="activate" data-id="${esc(project.id)}"><b>${icon('folder')}${esc(project.key)}</b><span>${esc(project.name)}</span><small>${parent ? `${esc(parent.key)} · ` : ''}${project.issues.length} · ${esc(kind)}</small></button>`;
  }).join('');
  return `<div class="page home">
    ${pageHead(L('과제 홈', 'Project home'), `<button type="button" class="button primary" data-action="new-project">${icon('plus')}<span>${L('새 과제', 'New project')}</span></button>`, 'home')}
    <div class="page-lead"><p>${L('이슈, 보드, 스프린트, 로드맵, 대시보드, 보고서를 한 작업 공간에서 다룹니다.', 'Issues, boards, sprints, the roadmap, dashboards and reports in one workspace.')}</p></div>
    <div class="page-actions page-actions-left">
      <button type="button" class="button" data-action="open-file">${icon('folder')}${L('열기', 'Open')}</button>
      <button type="button" class="button" data-action="browse-examples">${icon('box')}${L('예제 고르기', 'Choose an example')}</button>
      <button type="button" class="button" data-action="start-tutorial">${icon('play')}${L('튜토리얼', 'Tutorial')}</button>
      <button type="button" class="button" data-action="empty-workspace">${icon('close')}${L('빈 작업 공간', 'Empty workspace')}</button>
    </div>
    <h2>${icon('folder')}<span>${L('과제', 'Projects')}</span></h2>
    ${finderBar(ctx, [
      { id: 'kind', label: L('종류', 'Kind'), options: [{ id: 'software', label: L('소프트웨어', 'Software') }, { id: 'business', label: L('업무', 'Business') }, { id: 'service', label: L('서비스', 'Service') }] },
      { id: 'state', label: L('상태', 'State'), options: [{ id: 'active', label: L('사용', 'Active') }, { id: 'archived', label: L('보관', 'Archived') }] },
    ])}
    <div class="card-grid">${cards || empty(L('아직 없습니다.', 'Nothing here yet.'))}</div>
  </div>`;
}

function board(ctx) {
  const project = ctx.project;
  const current = project.boards.find((item) => item.id === ctx.ui.boardId) || project.boards[0];
  const sprint = current?.type === 'scrum' ? activeSprint(project, current.id) : null;
  const future = current?.type === 'scrum' ? project.sprints.find((item) => item.state === 'future' && item.boardId === current.id) : null;
  let issues = project.issues.filter((issue) => issue.typeId !== 'epic' && issue.typeId !== 'subtask');
  if (current?.type === 'scrum') issues = sprint ? issues.filter((issue) => issue.sprintId === sprint.id) : [];
  issues = issues.filter((issue) => issueVisible(ctx, issue));
  // Quick filters (all that are on must match): my issues, recently updated, and the project's saved filters.
  const quickOn = new Set(ctx.ui.quickFilters?.[current?.id] || []);
  const quick = [['mine', 'user', L('내 이슈만', 'Only my issues')], ['recent', 'clock', L('최근 갱신', 'Recently updated')], ...visibleFilters(project, ctx.user?.id).map((filter) => [`f:${filter.id}`, 'filter', L(filter.ko || filter.en, filter.en || filter.ko)])];
  for (const id of quickOn) {
    if (id === 'mine') issues = issues.filter((issue) => issue.assigneeId === ctx.user?.id);
    else if (id === 'recent') issues = issues.filter((issue) => Date.parse(issue.updated || issue.created || 0) >= (ctx.now || Date.now()) - 86400000);
    else if (id.startsWith('f:')) {
      const filter = visibleFilters(project, ctx.user?.id).find((item) => item.id === id.slice(2));
      if (filter) { const hit = new Set(runFilter(ctx.ws, project, conditionsOf(filter), { user: ctx.user, now: ctx.now }).issues.map((issue) => issue.id)); issues = issues.filter((issue) => hit.has(issue.id)); }
    }
  }
  const quickBar = `<div class="quick-filters" role="group" aria-label="${esc(L('빠른 필터', 'Quick filters'))}"><span class="muted">${L('빠른 필터', 'Quick filters')}</span>${quick.map(([id, glyph, label]) => `<button type="button" class="chip-toggle${quickOn.has(id) ? ' on' : ''}" data-action="quick-filter" data-id="${esc(id)}" aria-pressed="${quickOn.has(id)}">${icon(glyph)}<span>${esc(label)}</span></button>`).join('')}</div>`;
  const findBar = finderBar(ctx, issueFacets(ctx)) + quickBar;
  const head = `<div class="page-head">
      <h1>${icon('board')}${L('보드', 'Board')}</h1>
      <div class="page-actions">
        <select data-choose="board" title="${esc(L('보드', 'Board'))}">${options(project.boards, current?.id)}</select>
        ${swimlaneOptions(ctx.ui.swimlane)}
        ${cardColorSelect(ctx, current)}
        <button type="button" class="button" data-action="export-view">${icon('download')}<span>${L('내보내기', 'Export')}</span></button>
      </div>
      ${current?.type === 'scrum' ? `<div class="sprint-line">
        ${sprint ? `<span class="muted">${icon('play')}<b>${esc(sprint.name)}</b> · ${esc(formatWhen(sprint.start))} – ${esc(formatWhen(sprint.end))}</span><span class="grow"></span><button type="button" class="button" data-action="complete-sprint" data-id="${esc(sprint.id)}">${icon('check')}<span>${L('스프린트 완료', 'Complete sprint')}</span></button>` : '<span class="grow"></span>'}
        ${!sprint && future ? `<button type="button" class="button primary" data-action="start-sprint" data-id="${esc(future.id)}">${icon('play')}<span>${L('스프린트 시작', 'Start sprint')}</span></button>` : ''}
        <button type="button" class="button" data-action="new-sprint">${icon('plus')}<span>${L('스프린트', 'Sprint')}</span></button>
      </div>` : ''}
    </div>`;
  if (current?.type === 'scrum' && !sprint) {
    return `<div class="fill">${head}${findBar}<div class="page">${empty(L('진행 중인 스프린트가 없습니다. 계획된 스프린트를 시작하세요.', 'There is no active sprint. Start a planned one.'))}</div></div>`;
  }
  const columnBoard = (list) => (current?.columns || []).map((column) => {
    const status = byId(project.statuses, column.statusId);
    const cards = list.filter((issue) => issue.statusId === column.statusId).sort((a, b) => (a.rank || 0) - (b.rank || 0));
    const over = column.wip && cards.length > column.wip ? ' over' : '';
    return `<section class="column${over}" data-drop data-status="${esc(column.statusId)}">
      <header>${badge(nameOf(status), status?.color)}<b>${cards.length}</b>${column.wip ? `<small>/${column.wip}</small>` : ''}</header>
      <div class="cards" data-cards>${cards.map((issue) => card(ctx, issue, current?.cardColor)).join('')}</div>
    </section>`;
  }).join('');
  if ((ctx.ui.swimlane || 'none') === 'none') return `<div class="fill">${head}${findBar}<div class="board">${columnBoard(issues)}</div></div>`;
  const lanes = groupLanes(issues, ctx.ui.swimlane).map((lane) => `<section class="lane"><header>${esc(laneLabel(ctx, ctx.ui.swimlane, lane.id))}</header><div class="board">${columnBoard(lane.issues)}</div></section>`).join('');
  return `<div class="fill">${head}${findBar}<div class="lanes">${lanes}</div></div>`;
}

/** The board's card colours: everyone sees them; a project administrator picks them. */
function cardColorSelect(ctx, current) {
  if (!current || !(isWorkspaceAdmin(ctx.user) || allowed(ctx.ws, ctx.project, ctx.user?.id, 'admin'))) return '';
  const names = { none: L('없음', 'None'), priority: L('우선순위', 'Priority'), type: L('유형', 'Type'), assignee: L('담당', 'Assignee'), epic: L('에픽', 'Epic') };
  return `<label class="group-by" title="${esc(L('카드 왼쪽에 색 띠를 붙입니다.', 'A colour stripe on the left of each card.'))}">${icon('palette')}<span>${L('카드 색', 'Card colours')}</span><select data-choose="card-color">${CARD_COLOR_MODES.map((id) => `<option value="${id}"${(current.cardColor || 'none') === id ? ' selected' : ''}>${esc(names[id])}</option>`).join('')}</select></label>`;
}

function card(ctx, issue, colorMode = 'none') {
  const priority = byId(ctx.project.priorities, issue.priorityId);
  const points = issue.storyPoints != null ? `<span class="pts">${esc(issue.storyPoints)}</span>` : '';
  // No colour mode (or no value for this card) means no stripe: safeColor would turn '' into grey.
  const color = cardColorOf(ctx.ws, ctx.project, issue, colorMode);
  const stripe = color ? safeColor(color) : '';
  return `<article class="card${issue.id === ctx.ui.issueId ? ' selected' : ''}${issue.flagged ? ' flagged' : ''}${stripe ? ' colored' : ''}"${stripe ? ` style="--card-color:${stripe}"` : ''} data-card="${esc(issue.id)}" data-action="select-issue" data-id="${esc(issue.id)}">
    <div class="card-top">${typeBadge(ctx.project, issue.typeId)}<button type="button" class="key" data-action="open-issue" data-id="${esc(issue.id)}">${esc(issue.key)}</button><span class="card-move" title="${esc(L('끌어서 옮기기', 'Drag to move'))}" aria-hidden="true">${icon('move')}</span></div>
    <p>${esc(issue.summary)}</p>
    <div class="card-foot">${flagMark(issue)}${blockersOf(ctx.project, issue).open.length ? `<span class="card-blocked" title="${esc(L('먼저 끝나야 할 이슈가 남았습니다', 'Waiting for another issue'))}">${icon('lock')}</span>` : ''}<span class="pri" style="color:${safeColor(priority?.color)}">${esc(nameOf(priority))}</span>${points}${avatar(person(ctx.ws, issue.assigneeId))}</div>
  </article>`;
}

/** The mark of a flagged (held-up) issue on cards and rows. */
function flagMark(issue) {
  return issue.flagged ? `<span class="flag-mark" title="${esc(L('막힘 표시: 진행이 막혀 있습니다', 'Flagged: work is held up'))}">${icon('alert')}</span>` : '';
}

function backlog(ctx) {
  const project = ctx.project;
  let issues = project.issues.filter((issue) => issue.typeId !== 'epic' && !issue.parentId && issueVisible(ctx, issue));
  if (ctx.ui.epicId) issues = issues.filter((issue) => issue.epicId === ctx.ui.epicId);
  const buckets = [
    ...project.sprints.filter((sprint) => sprint.state !== 'closed').map((sprint) => ({ sprint, title: `${sprint.name} · ${nameOf({ ko: sprint.state === 'active' ? '진행' : '예정', en: sprint.state === 'active' ? 'Active' : 'Future' })}` })),
    { sprint: null, title: L('백로그', 'Backlog') },
  ];
  const body = buckets.map(({ sprint, title }) => {
    const rows = issues.filter((issue) => (sprint ? issue.sprintId === sprint.id : !issue.sprintId)).sort((a, b) => (a.rank || 0) - (b.rank || 0));
    const actions = sprint?.state === 'future' ? `<button type="button" class="small-button" data-action="start-sprint" data-id="${esc(sprint.id)}">${icon('play')}<span>${L('시작', 'Start')}</span></button>` : '';
    const complete = sprint?.state === 'active' ? `<button type="button" class="small-button" data-action="complete-sprint" data-id="${esc(sprint.id)}">${icon('check')}<span>${L('완료', 'Complete')}</span></button>` : '';
    const sprintRef = sprint ? { kind: 'sprint', projectId: project.id, id: sprint.id } : null;
    const sprintFiles = sprint && (sprint.attachments || []).length ? filesBox(ctx, sprintRef, { button: false }) : '';
    return `<section class="bucket" data-drop data-sprint="${esc(sprint?.id || '')}">
      <header${sprintRef && mayAttach(ctx.ws, sprintRef, ctx.user?.id) ? ` data-file-drop="${esc(refText(sprintRef))}"` : ''}><b>${esc(title)}</b><span class="muted">${sprint ? `${esc(formatWhen(sprint.start))} – ${esc(formatWhen(sprint.end))} ${esc(sprint.goal || '')}` : ''}</span><span class="grow"></span>${sprintRef ? fileButton(ctx, sprintRef, { label: false }) : ''}${actions}${complete}<span>${rows.length}</span></header>
      ${sprintFiles}
      <div class="rows" data-cards>${rows.map((issue) => row(ctx, issue)).join('') || `<p class="empty">${L('끌어 놓으세요.', 'Drop issues here.')}</p>`}</div>
    </section>`;
  }).join('');
  const closed = project.sprints.filter((sprint) => sprint.state === 'closed');
  return `<div class="page">${pageHead(L('백로그', 'Backlog'), `<button type="button" class="button" data-action="export-view">${icon('download')}<span>${L('내보내기', 'Export')}</span></button><button type="button" class="button" data-action="new-sprint">${icon('plus')}${L('스프린트', 'Sprint')}</button>`, 'backlog')}${finderBar(ctx, issueFacets(ctx))}${body}
    ${closed.length ? `<p class="muted">${L('완료한 스프린트', 'Completed sprints')}: ${closed.map((sprint) => esc(sprint.name)).join(', ')}</p>` : ''}</div>`;
}

function row(ctx, issue) {
  const epic = findIssue(ctx.project, issue.epicId);
  return `<div class="issue-row${issue.id === ctx.ui.issueId ? ' selected' : ''}${issue.flagged ? ' flagged' : ''}" data-card="${esc(issue.id)}" data-action="select-issue" data-id="${esc(issue.id)}">
    ${typeBadge(ctx.project, issue.typeId)}
    <button type="button" class="key" data-action="open-issue" data-id="${esc(issue.id)}">${esc(issue.key)}</button>
    <span class="summary">${flagMark(issue)}${esc(issue.summary)}</span>
    ${epic ? badge(epic.key, '#7c3aed') : ''}
    <span class="pts">${issue.storyPoints ?? ''}</span>
    ${avatar(person(ctx.ws, issue.assigneeId))}
  </div>`;
}

function roadmap(ctx) {
  const epics = ctx.project.issues.filter((issue) => issue.typeId === 'epic' && issueVisible(ctx, issue));
  const bars = epics.map((epic) => {
    const children = ctx.project.issues.filter((issue) => issue.epicId === epic.id && issue.typeId !== 'subtask');
    const done = children.filter((issue) => byId(ctx.project.statuses, issue.statusId)?.category === 'done').length;
    const pct = children.length ? Math.round((done / children.length) * 100) : 0;
    return `<button type="button" class="epic-row" data-action="open-issue" data-id="${esc(epic.id)}"><span class="key">${icon('epic')}${esc(epic.key)}</span><b>${esc(epic.summary)}</b><span class="bar"><i style="width:${pct}%"></i></span><small>${done}/${children.length}</small></button>`;
  }).join('');
  return `<div class="page">${pageHead(L('로드맵', 'Roadmap'), '', 'roadmap')}${finderBar(ctx, issueFacets(ctx, ['status', 'assignee']))}${bars || empty(L('에픽이 없습니다.', 'There are no epics.'))}</div>`;
}

/**
 * The columns the issue list can show: [id, label, sortable, cell]. Key and summary are always there; the person
 * picks the others and their order is this list's (kept in the settings as issueColumns).
 */
const ISSUE_COLUMNS = [
  ['type', ['유형', 'Type'], false, (ctx, issue) => typeBadge(ctx.project, issue.typeId)],
  ['status', ['상태', 'Status'], true, (ctx, issue) => { const status = byId(ctx.project.statuses, issue.statusId); return badge(nameOf(status), status?.color); }],
  ['priority', ['우선순위', 'Priority'], true, (ctx, issue) => { const priority = byId(ctx.project.priorities, issue.priorityId); return `<span style="color:${safeColor(priority?.color)}">${esc(nameOf(priority))}</span>`; }],
  ['assignee', ['담당', 'Assignee'], true, (ctx, issue) => esc(person(ctx.ws, issue.assigneeId)?.name || '')],
  ['reporter', ['보고자', 'Reporter'], false, (ctx, issue) => esc(person(ctx.ws, issue.reporterId)?.name || '')],
  ['sprint', ['스프린트', 'Sprint'], false, (ctx, issue) => esc(byId(ctx.project.sprints, issue.sprintId)?.name || '')],
  ['points', ['포인트', 'Points'], true, (ctx, issue) => `${issue.storyPoints ?? ''}`],
  ['epic', ['에픽', 'Epic'], false, (ctx, issue) => { const epic = issue.epicId ? findIssue(ctx.project, issue.epicId) : null; return epic ? `<button type="button" class="key" data-action="open-issue" data-id="${esc(epic.id)}" title="${esc(epic.summary)}">${esc(epic.key)}</button>` : ''; }],
  ['labels', ['라벨', 'Labels'], false, (ctx, issue) => (issue.labels || []).map((label) => `<span class="label-chip">${esc(label)}</span>`).join(' ')],
  ['components', ['구성 요소', 'Components'], false, (ctx, issue) => esc((issue.componentIds || []).map((id) => byId(ctx.project.components, id)?.name).filter(Boolean).join(', '))],
  ['versions', ['수정 버전', 'Fix versions'], false, (ctx, issue) => esc((issue.fixVersionIds || []).map((id) => byId(ctx.project.versions, id)?.name).filter(Boolean).join(', '))],
  ['due', ['기한', 'Due'], true, (ctx, issue) => esc(issue.due ? formatWhen(issue.due) : '')],
  ['created', ['만든 날', 'Created'], true, (ctx, issue) => esc(formatWhen(issue.created))],
  ['updated', ['바뀐 날', 'Updated'], true, (ctx, issue) => esc(formatWhen(issue.updated))],
  ['votes', ['투표', 'Votes'], true, (ctx, issue) => `${(issue.votes || []).length || ''}`],
  ['spent', ['쓴 시간', 'Time spent'], false, (ctx, issue) => esc(issue.timeSpent ? dur(issue.timeSpent) : '')],
];

/** The columns this person chose, in the list's order; unknown names are dropped. */
function issueColumnsOf(ctx) {
  const chosen = Array.isArray(ctx.settings?.issueColumns) ? ctx.settings.issueColumns : ['type', 'status', 'priority', 'assignee', 'sprint', 'points'];
  return ISSUE_COLUMNS.filter(([id]) => chosen.includes(id));
}

/** The "Columns" drop-down: a check box per column. */
function columnPicker(ctx) {
  const chosen = new Set(issueColumnsOf(ctx).map(([id]) => id));
  return `<details class="column-pick"><summary class="button">${icon('columns')}<span>${L('열', 'Columns')}</span></summary><div class="column-menu">${ISSUE_COLUMNS.map(([id, label]) => `<label class="check"><input type="checkbox" data-issue-column="${id}"${chosen.has(id) ? ' checked' : ''}>${esc(L(...label))}</label>`).join('')}<button type="button" class="small-button" data-action="reset-issue-columns">${icon('undo')}<span>${L('기본으로', 'Default')}</span></button></div></details>`;
}

function issues(ctx) {
  const result = filtered(ctx);
  const project = ctx.project;
  const selected = new Set(ctx.ui.selected || []);
  const columns = issueColumnsOf(ctx);
  const sortHead = (field, label) => {
    const mark = ctx.ui.sort?.field === field ? (ctx.ui.sort.dir === 'asc' ? ' ↑' : ' ↓') : '';
    return `<th class="col-${field}"><button type="button" data-action="sort" data-field="${field}"><span>${label}${mark}</span></button></th>`;
  };
  const head = `<tr><th></th>${sortHead('key', L('키', 'Key'))}${columns.filter(([id]) => id === 'type').map(([id, label]) => `<th class="col-${id}">${esc(L(...label))}</th>`).join('')}${sortHead('summary', L('요약', 'Summary'))}${columns.filter(([id]) => id !== 'type').map(([id, label, sortable]) => (sortable ? sortHead(id, esc(L(...label))) : `<th class="col-${id}">${esc(L(...label))}</th>`)).join('')}</tr>`;
  const rowHtml = (issue) => `<tr class="${issue.id === ctx.ui.issueId ? 'active' : ''}${issue.flagged ? ' flagged' : ''}">
      <td><input type="checkbox" data-action="select-one" data-id="${esc(issue.id)}" ${selected.has(issue.id) ? 'checked' : ''}></td>
      <td><button type="button" class="key" data-action="open-issue" data-id="${esc(issue.id)}">${esc(issue.key)}</button></td>
      ${columns.filter(([id]) => id === 'type').map(([id, , , cell]) => `<td class="col-${id}">${cell(ctx, issue)}</td>`).join('')}
      <td class="summary">${flagMark(issue)}${esc(issue.summary)}</td>
      ${columns.filter(([id]) => id !== 'type').map(([id, , , cell]) => `<td class="col-${id}">${cell(ctx, issue)}</td>`).join('')}
    </tr>`;
  const span = columns.length + 3;
  // Grouped: a heading row per group with its count and points (an issue with two labels is in both).
  const groupField = GROUP_FIELDS.includes(ctx.ui.issueGroup) ? ctx.ui.issueGroup : '';
  const shown = result.issues.slice(0, 400);
  const body = groupField
    ? groupIssues(project, shown, groupField).map((group) => `<tr class="group-row"><td colspan="${span}">${icon('layers')}<b>${esc(groupLabel(ctx, groupField, group.id))}</b><span class="muted">${group.issues.length}${L('개', '')} · ${group.issues.reduce((sum, issue) => sum + (Number(issue.storyPoints) || 0), 0)}pt</span></td></tr>${group.issues.map(rowHtml).join('')}`).join('')
    : shown.map(rowHtml).join('');
  const bulk = selected.size ? `<div class="bulk"><b>${selected.size}</b>
      <select data-bulk="status">${options(project.statuses, '', L('상태 변경', 'Change status'))}</select>
      <select data-bulk="assignee">${userOptions(ctx.ws, '', L('담당 변경', 'Assign'))}</select>
      <select data-bulk="priority">${options(project.priorities, '', L('우선순위 변경', 'Change priority'))}</select>
      <select data-bulk="sprint"><option value="">${esc(L('스프린트 변경', 'Change sprint'))}</option><option value="-">${esc(L('백로그로', 'To the backlog'))}</option>${project.sprints.filter((sprint) => sprint.state !== 'closed').map((sprint) => `<option value="${esc(sprint.id)}">${esc(sprint.name)}</option>`).join('')}</select>
      <select data-bulk="move"><option value="">${esc(L('다른 과제로 옮기기', 'Move to a project'))}</option>${(ctx.ws.projects || []).filter((item) => item.id !== project.id && !item.archived).map((item) => `<option value="${esc(item.id)}">${esc(item.key)} · ${esc(item.name)}</option>`).join('')}</select>
      ${(project.versions || []).some((version) => !version.released) ? `<select data-bulk="version"><option value="">${esc(L('수정 버전 넣기', 'Add a fix version'))}</option>${project.versions.filter((version) => !version.released).map((version) => `<option value="${esc(version.id)}">${esc(version.name)}</option>`).join('')}</select>` : ''}
      ${(project.components || []).length ? `<select data-bulk="component"><option value="">${esc(L('구성 요소 넣기', 'Add a component'))}</option>${project.components.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('')}</select>` : ''}
      <select data-bulk="type"><option value="">${esc(L('유형 변경', 'Change type'))}</option>${(project.issueTypes || []).filter((type) => type.id !== 'subtask').map((type) => `<option value="${esc(type.id)}">${esc(nameOf(type))}</option>`).join('')}</select>
      ${(project.resolutions || []).length ? `<select data-bulk="resolution"><option value="">${esc(L('해결 변경', 'Change resolution'))}</option><option value="-">${esc(L('해결 없음', 'Unresolved'))}</option>${project.resolutions.map((item) => `<option value="${esc(item.id)}">${esc(nameOf(item))}</option>`).join('')}</select>` : ''}
      <label class="bulk-label" title="${esc(L('고른 이슈의 기한을 이 날로 바꿉니다', 'Set this due date on the chosen issues'))}">${icon('calendar')}<input type="date" data-bulk="due" aria-label="${esc(L('기한 변경', 'Change the due date'))}"></label>
      <button type="button" class="small-button" data-action="bulk-due-clear">${icon('calendar')}<span>${L('기한 지우기', 'Clear due date')}</span></button>
      <select data-bulk="watch"><option value="">${esc(L('관찰', 'Watching'))}</option><option value="on">${esc(L('모두 관찰', 'Watch all'))}</option><option value="off">${esc(L('관찰 그만', 'Stop watching'))}</option></select>
      <label class="bulk-label">${icon('tag')}<input data-bulk="label" placeholder="${esc(L('라벨 추가', 'Add a label'))}" aria-label="${esc(L('라벨 추가', 'Add a label'))}"></label>
      ${(() => {
        // The labels the chosen issues carry, to take one off all of them.
        const used = [...new Set(project.issues.filter((issue) => selected.has(issue.id)).flatMap((issue) => issue.labels || []))].sort();
        return used.length ? `<select data-bulk="unlabel"><option value="">${esc(L('라벨 빼기', 'Remove a label'))}</option>${used.map((label) => `<option value="${esc(label)}">${esc(label)}</option>`).join('')}</select>` : '';
      })()}
      <button type="button" class="small-button" data-action="bulk-flag" data-on="1">${icon('alert')}<span>${L('막힘 표시', 'Flag')}</span></button>
      <button type="button" class="small-button" data-action="bulk-flag" data-on="">${icon('alert')}<span>${L('표시 떼기', 'Unflag')}</span></button>
      ${isWorkspaceAdmin(ctx.user) || allowed(ctx.ws, project, ctx.user?.id, 'admin') ? `<button type="button" class="small-button" data-action="bulk-archive">${icon('box')}<span>${L('보관', 'Archive')}</span></button>` : ''}
      <button type="button" class="small-button danger" data-action="bulk-delete">${icon('trash')}<span>${L('삭제', 'Delete')}</span></button>
      <button type="button" class="small-button" data-action="clear-selection">${icon('close')}<span>${L('선택 해제', 'Clear')}</span></button>
    </div>` : '';
  const note = result.issues.length > 400 ? `<p class="muted">${L('400개까지 표시합니다.', 'Showing the first 400.')}</p>` : '';
  return `<div class="page">${pageHead(L('이슈', 'Issues'), `<button type="button" class="button" data-action="export-view">${icon('download')}<span>${L('내보내기', 'Export')}</span></button><button type="button" class="button" data-action="import-csv">${icon('upload')}<span>${L('CSV 가져오기', 'Import CSV')}</span></button><button type="button" class="button primary" data-action="new-issue">${icon('plus')}${L('이슈', 'Issue')}</button>`, 'issues')}
    ${issueFilterBar(ctx)}
    <div class="query-line"><span class="muted filter-count">${esc(L(`${result.issues.length}개 이슈`, `${result.issues.length} issue${result.issues.length === 1 ? '' : 's'}`))}</span>${issueFilterTools(ctx)}<span class="grow"></span>${groupSelect('data-issue-group', ctx.ui.issueGroup || 'none')}${columnPicker(ctx)}</div>
    ${bulk}${note}<div class="table-wrap"><table class="data">${head}${body}</table></div>
    ${result.issues.length ? '' : empty(L('조건에 맞는 이슈가 없습니다.', 'No issue matches the filter.'))}</div>`;
}

function queues(ctx) {
  const project = ctx.project;
  const queues = project.queues || [];
  const current = queues.find((queue) => queue.id === ctx.ui.queueId) || queues[0];
  const list = queues.map((queue) => {
    const count = runFilter(ctx.ws, project, conditionsOf(queue), { user: ctx.user, now: ctx.now }).issues.length;
    return `<button type="button" class="nav-button${queue.id === current?.id ? ' active' : ''}" data-action="queue" data-id="${esc(queue.id)}">${icon('list')}<span>${esc(nameOf(queue))}</span><i class="count">${count}</i></button>`;
  }).join('');
  const issues = current ? runFilter(ctx.ws, project, conditionsOf(current), { user: ctx.user, now: ctx.now }).issues.filter((issue) => issueVisible(ctx, issue)) : [];
  return `<div class="page">${pageHead(L('대기열', 'Queues'), '', 'queues')}${finderBar(ctx, issueFacets(ctx))}<div class="split-page"><div class="queue-list">${list || empty(L('대기열이 없습니다.', 'There are no queues.'))}</div><div>${issueLines(ctx, issues)}</div></div></div>`;
}

function issueLines(ctx, issues) {
  return issues.map((issue) => {
    const sla = slaState(ctx.project, issue, ctx.now);
    const flag = sla ? (sla.breached && byId(ctx.project.statuses, issue.statusId)?.category !== 'done' ? badge(L('초과', 'Breached'), '#e5484d') : badge(L('기한 안', 'Within limit'), '#30a46c')) : '';
    return `<button type="button" class="link-row" data-action="open-issue" data-id="${esc(issue.id)}">${typeBadge(ctx.project, issue.typeId)}<span class="key">${esc(issue.key)}</span><span>${esc(issue.summary)}</span>${flag}${avatar(person(ctx.ws, issue.assigneeId))}</button>`;
  }).join('') || empty(L('이슈가 없습니다.', 'There are no issues.'));
}

function dashboard(ctx) {
  const project = ctx.project;
  // Gadgets are cards: move, resize and enlarge them; × removes the gadget (cardgrid.js).
  const gadgetGlyph = { mine: 'user', sprint: 'play', statusPie: 'workflow', priorityPie: 'flag', activity: 'bolt', created: 'plus', filter: 'filter' };
  // Two dashboards: the project's, shared by everyone, and the person's own ("My dashboard").
  const mine = ctx.ui.dashboardScope === 'mine';
  const gadgets = mine ? (myDashboard(ctx.ws, project.id, ctx.user?.id)?.gadgets || []) : (project.dashboard || []);
  const scope = `<select data-choose="dashboard-scope" title="${esc(L('과제 대시보드는 모두가 함께 보고, 내 대시보드는 나만 봅니다.', 'Everyone shares the project dashboard; only you see My dashboard.'))}"><option value="project"${mine ? '' : ' selected'}>${esc(L('과제 대시보드', 'Project dashboard'))}</option><option value="mine"${mine ? ' selected' : ''}>${esc(L('내 대시보드', 'My dashboard'))}</option></select>`;
  const cards = gadgets.length ? cardGrid(ctx, `${mine ? 'mydash' : 'dashboard'}:${project.id}`, gadgets.map((gadget) => ({ id: gadget.id, glyph: gadgetGlyph[gadget.type], title: gadgetTitle(ctx, gadget), w: ['statusPie', 'priorityPie'].includes(gadget.type) ? 4 : 6, h: 9, closeAction: 'remove-gadget', body: gadgetBody(ctx, gadget) }))) : '';
  // A filter-results gadget is one per saved filter: the choice lists the filters the user can see.
  const filters = visibleFilters(project, ctx.user?.id);
  const choices = `<option value="">${esc(L('가젯 추가', 'Add a gadget'))}</option>${GADGETS.filter((item) => item.id !== 'filter').map((item) => `<option value="${esc(item.id)}">${esc(nameOf(item))}</option>`).join('')}${filters.length ? `<optgroup label="${esc(L('필터 결과', 'Filter results'))}">${filters.map((filter) => `<option value="filter:${esc(filter.id)}">${esc(nameOf(filter))}</option>`).join('')}</optgroup>` : ''}`;
  const none = mine ? L('내 대시보드에 가젯이 없습니다. 가젯 추가에서 고르세요.', 'My dashboard has no gadgets. Pick one from Add a gadget.') : L('가젯이 없습니다.', 'There are no gadgets.');
  return `<div class="page">${pageHead(L('대시보드', 'Dashboard'), `${scope}<select data-choose="gadget">${choices}</select>`, 'dashboard')}${cards || empty(none)}</div>`;
}

function gadgetTitle(ctx, gadget) {
  const kind = nameOf(GADGETS.find((item) => item.id === gadget.type));
  if (gadget.type !== 'filter') return kind;
  const filter = (ctx.project.filters || []).find((item) => item.id === gadget.filterId);
  return filter ? `${kind}: ${nameOf(filter)}` : kind;
}

function gadgetBody(ctx, gadget) {
  const project = ctx.project;
  const type = gadget.type;
  if (type === 'filter') {
    const filter = visibleFilters(project, ctx.user?.id).find((item) => item.id === gadget.filterId);
    if (!filter) return empty(L('필터가 없거나 볼 수 없습니다.', 'The filter is gone or not shared with you.'));
    const issues = runFilter(ctx.ws, project, conditionsOf(filter), { user: ctx.user, now: ctx.now }).issues.filter((issue) => issueVisible(ctx, issue));
    const more = `<p class="gadget-foot"><button type="button" class="link" data-action="run-filter" data-id="${esc(filter.id)}">${esc(L(`이슈 ${issues.length}개 모두 보기`, `See all ${issues.length} issues`))}</button></p>`;
    return issues.length ? `${issueLines(ctx, issues.slice(0, 8))}${more}` : empty(L('맞는 이슈가 없습니다.', 'No issues match.'));
  }
  if (type === 'mine') return issueLines(ctx, runFilter(ctx.ws, project, { assignee: ['me'], state: ['open'] }, { user: ctx.user, now: ctx.now }).issues.filter((issue) => issueVisible(ctx, issue)).slice(0, 8));
  if (type === 'activity') return `<div class="feed">${feed(ctx, 8)}</div>`;
  if (type === 'sprint') {
    const sprint = project.sprints.find((item) => item.state === 'active');
    if (!sprint) return empty(L('진행 중인 스프린트가 없습니다.', 'There is no active sprint.'));
    const report = sprintReport(project, sprint);
    const pct = report.pointsTotal ? Math.round((report.pointsDone / report.pointsTotal) * 100) : 0;
    return `<p><b>${esc(sprint.name)}</b></p><p class="muted">${esc(sprint.goal || '')}</p><div class="bar"><i style="width:${pct}%"></i></div><p>${report.pointsDone} / ${report.pointsTotal}</p>`;
  }
  if (type === 'statusPie' || type === 'priorityPie') return pieBlock(ctx, type === 'statusPie' ? 'status' : 'priority');
  if (type === 'created') return bars(createdResolved(project, ctx.now, 8).map((row) => ({ label: formatWhen(row.to), a: row.created, b: row.resolved })), ['#3a6cf0', '#30a46c']);
  return '';
}

/** Report tabs in groups: sprints, flow, distribution and time, epics. */
const REPORT_GROUPS = [
  ['sprint', ['스프린트', 'Sprints'], [['burndown', 'chart', ['번다운', 'Burndown']], ['burnup', 'chart', ['번업', 'Burnup']], ['velocity', 'bolt', ['속도', 'Velocity']], ['sprint', 'play', ['스프린트 보고서', 'Sprint report']]]],
  ['flow', ['흐름', 'Flow'], [['flow', 'workflow', ['누적 흐름', 'Cumulative flow']], ['created', 'plus', ['생성과 해결', 'Created and resolved']], ['control', 'columns', ['제어 차트', 'Control chart']]]],
  ['spread', ['분포와 시간', 'Distribution and time'], [['pie', 'chart', ['분포', 'Distribution']], ['time', 'clock', ['시간', 'Time tracking']], ['status-time', 'workflow', ['상태별 시간', 'Time in status']], ['timesheet', 'calendar', ['작업 시간표', 'Timesheet']]]],
  ['epic', ['에픽과 버전', 'Epics and versions'], [['epic', 'epic', ['에픽 번다운', 'Epic burndown']], ['version', 'tag', ['버전 보고서', 'Version report']]]],
];

/** The version the version report shows: the chosen one, else the first unreleased, else the last. */
function reportVersion(ctx) {
  const versions = ctx.project.versions || [];
  return versions.find((item) => item.id === ctx.ui.reportVersion) || versions.find((item) => !item.released) || versions.at(-1) || null;
}

/** Fields the group-by choice offers, with their names. */
const GROUP_LABEL = {
  none: ['묶지 않음', 'No grouping'], status: ['상태', 'Status'], priority: ['우선순위', 'Priority'], type: ['유형', 'Type'], assignee: ['담당', 'Assignee'], reporter: ['보고자', 'Reporter'],
  epic: ['에픽', 'Epic'], sprint: ['스프린트', 'Sprint'], component: ['구성 요소', 'Component'], version: ['수정 버전', 'Fix version'], label: ['라벨', 'Label'], resolution: ['해결', 'Resolution'],
};

function groupSelect(attr, value, withNone = true) {
  const ids = [...(withNone ? ['none'] : []), ...GROUP_FIELDS];
  return `<label class="group-by" title="${esc(L('항목을 분류해서 묶습니다.', 'Group the items by a field.'))}">${icon('layers')}<span>${L('묶기', 'Group by')}</span><select ${attr}>${ids.map((id) => `<option value="${id}"${id === value ? ' selected' : ''}>${esc(L(...GROUP_LABEL[id]))}</option>`).join('')}</select></label>`;
}

/** The name of one group value of a field. */
export function groupLabel(ctx, field, id) {
  const project = ctx.project;
  if (id === 'none' || id === 'unassigned') return field === 'assignee' || field === 'reporter' ? L('담당 없음', 'Unassigned') : L('없음', 'None');
  if (field === 'status') return nameOf(byId(project.statuses, id)) || id;
  if (field === 'priority') return nameOf(byId(project.priorities, id)) || id;
  if (field === 'type') return nameOf(byId(project.issueTypes, id)) || id;
  if (field === 'assignee' || field === 'reporter') return person(ctx.ws, id)?.name || id;
  if (field === 'epic') { const epic = findIssue(project, id); return epic ? `${epic.key} ${epic.summary}` : id; }
  if (field === 'sprint') return byId(project.sprints, id)?.name || id;
  if (field === 'component') return byId(project.components, id)?.name || id;
  if (field === 'version') return byId(project.versions, id)?.name || id;
  if (field === 'resolution') return nameOf(byId(project.resolutions, id)) || id;
  return id;
}

function groupColor(ctx, field, id, index) {
  const project = ctx.project;
  const colors = ['#3a6cf0', '#30a46c', '#f5a524', '#e5484d', '#7c3aed', '#0ea5e9', '#64748b', '#db2777', '#0d9488', '#ea580c', '#4f46e5', '#84cc16'];
  if (id === 'none' || id === 'unassigned') return '#94a3b8';
  const own = field === 'status' ? byId(project.statuses, id)?.color : field === 'priority' ? byId(project.priorities, id)?.color : field === 'type' ? byId(project.issueTypes, id)?.color : '';
  return safeColor(own || colors[index % colors.length]);
}

function reports(ctx) {
  const current = ctx.ui.report || 'burndown';
  const nav = `<div class="tabs tab-groups">${REPORT_GROUPS.map(([gid, name, items]) => `<span class="tab-group" data-group="${gid}"><small>${esc(L(...name))}</small><span class="tab-group-items">${items.map(([id, glyph, label]) => `<button type="button" class="tab${current === id ? ' active' : ''}" data-action="report" data-id="${id}">${icon(glyph)}<span>${esc(L(...label))}</span></button>`).join('')}</span></span>`).join('')}</div>`;
  // Reports that list issues can group them.
  let grouping = ['sprint', 'time', 'control'].includes(current) ? groupSelect('data-report-group', ctx.ui.reportGroup || (current === 'time' ? 'assignee' : 'none'), current !== 'time') : '';
  if (current === 'version' && (ctx.project.versions || []).length) {
    const chosen = reportVersion(ctx);
    grouping = `<label class="group-by" title="${esc(L('보고서에 볼 버전', 'The version to report on'))}">${icon('tag')}<span>${L('버전', 'Version')}</span><select data-report-version>${ctx.project.versions.map((item) => `<option value="${esc(item.id)}"${item.id === chosen?.id ? ' selected' : ''}>${esc(item.name)}${item.released ? ` (${esc(L('출시됨', 'released'))})` : ''}</option>`).join('')}</select></label>`;
  }
  const body = current === 'pie' ? reportBody(ctx) : `<div class="report panel-card">${reportBody(ctx)}</div>`;
  return `<div class="page">${pageHead(L('보고서', 'Reports'), grouping, 'reports')}${finderBar(ctx, issueFacets(ctx))}${nav}${body}</div>`;
}

function reportBody(ctx) {
  const project = ctx.project;
  if (ctx.ui.report === 'burnup') {
    const sprint = project.sprints.find((item) => item.state === 'active') || project.sprints.filter((item) => item.state === 'closed').at(-1);
    const data = burnup(project, sprint, ctx.now);
    if (!data) return empty(L('시작과 끝이 있는 스프린트가 필요합니다.', 'A sprint with a start and an end is needed.'));
    const unitText = data.pointed ? L('스토리 포인트', 'Story points') : L('이슈 수', 'Issues');
    return `<p>${esc(sprint.name)} · ${esc(formatWhen(sprint.start))} – ${esc(formatWhen(sprint.end))} · ${L('범위', 'Scope')} ${Math.round(data.total)}</p>${lineChart(data.days.map((day) => ({ t: day.t, ideal: day.scope, remaining: day.done })), { unit: unitText, idealLabel: L('범위', 'Scope'), actualLabel: L('완료', 'Done'), now: ctx.now })}`;
  }
  if (ctx.ui.report === 'velocity') {
    const rows = velocity(project);
    if (!rows.length) return empty(L('완료한 스프린트가 없습니다.', 'There is no completed sprint.'));
    return bars(rows.map((row) => ({ label: row.name, a: row.committed, b: row.completed })), ['#94a3b8', '#3a6cf0']);
  }
  if (ctx.ui.report === 'flow') {
    const rows = cumulativeFlow(project, ctx.now, 14);
    return stacked(rows);
  }
  if (ctx.ui.report === 'created') return bars(createdResolved(project, ctx.now).map((row) => ({ label: formatWhen(row.to), a: row.created, b: row.resolved })), ['#3a6cf0', '#30a46c']);
  if (ctx.ui.report === 'pie') {
    // One card per field: move, resize, enlarge or hide each (cardgrid.js); every chart fits its card.
    const fields = [['status', 'workflow', 4], ['priority', 'flag', 4], ['type', 'layers', 4], ['assignee', 'user', 6], ['epic', 'epic', 6], ['sprint', 'backlog', 4], ['component', 'component', 4], ['label', 'tag', 4]];
    return cardGrid(ctx, `report-pie:${project.id}`, fields.map(([field, glyph, w]) => ({ id: field, glyph, title: L(...GROUP_LABEL[field]), w, h: 9, body: pieBlock(ctx, field) })));
  }
  if (ctx.ui.report === 'status-time') {
    // How long issues stay in each status: the averages as bars, then each issue (longest first).
    const issues = project.issues.filter((issue) => issue.typeId !== 'epic' && issueVisible(ctx, issue));
    const data = timeInStatus(project, issues, ctx.now || Date.now());
    if (!data.rows.length) return empty(L('이슈가 없습니다.', 'There are no issues.'));
    const days = (ms) => (ms ? (ms / 86400000).toFixed(1) : '–');
    const statuses = project.statuses.filter((status) => data.average[status.id] > 0 || data.rows.some((row) => row.times[status.id]));
    const chart = bars(statuses.map((status) => ({ label: `${nameOf(status)} ${days(data.average[status.id])}${L('일', 'd')}`, a: data.average[status.id] / 86400000, b: 0 })), ['#3a6cf0', 'transparent']);
    const rows = [...data.rows].sort((a, b) => b.total - a.total).slice(0, 60).map((row) => `<tr><td><button type="button" class="key" data-action="open-issue" data-id="${esc(row.id)}">${esc(row.key)}</button></td><td class="status-time-summary">${esc(row.summary)}</td>${statuses.map((status) => `<td class="num">${days(row.times[status.id])}</td>`).join('')}<td class="num"><b>${days(row.total)}</b></td></tr>`).join('');
    return `<p class="muted">${L('상태마다 이슈가 머문 평균 일수와 이슈별 일수입니다. 상태 기록으로 계산합니다.', 'The average days issues stayed in each status, and each issue\'s days, from the status history.')}</p>${chart}
      <table class="data status-time"><tr><th>${L('키', 'Key')}</th><th>${L('요약', 'Summary')}</th>${statuses.map((status) => `<th class="num">${esc(nameOf(status))}</th>`).join('')}<th class="num">${L('합계(일)', 'Total (days)')}</th></tr>
      <tr class="status-time-average"><td colspan="2">${L('평균', 'Average')}</td>${statuses.map((status) => `<td class="num">${days(data.average[status.id])}</td>`).join('')}<td></td></tr>${rows}</table>`;
  }
  if (ctx.ui.report === 'timesheet') {
    // Hours each person logged per day over the last two weeks; a person's row lists the issues behind the hours.
    const data = timesheet(project.issues.filter((issue) => issueVisible(ctx, issue)), ctx.now || Date.now(), 14);
    if (!data.rows.length) return empty(L('최근 14일 동안 기록한 작업 시간이 없습니다.', 'No work was logged in the last 14 days.'));
    const hours = (minutes) => (minutes ? (minutes / 60).toFixed(minutes % 60 ? 1 : 0) : '');
    const head = data.days.map((day) => {
      const date = new Date(`${day}T00:00:00`);
      const weekend = date.getDay() === 0 || date.getDay() === 6;
      return `<th class="num${weekend ? ' weekend' : ''}" title="${esc(day)}">${date.getMonth() + 1}/${date.getDate()}</th>`;
    }).join('');
    const rows = data.rows.map((row) => {
      const worked = row.issues.slice(0, 6).map((item) => {
        const issue = findIssue(project, item.issueId);
        return issue ? `<button type="button" class="key" data-action="open-issue" data-id="${esc(issue.id)}" title="${esc(`${issue.summary} · ${dur(item.minutes)}`)}">${esc(issue.key)}</button>` : '';
      }).join(' ');
      return `<tr><td class="timesheet-person">${esc(person(ctx.ws, row.userId)?.name || L('알 수 없음', 'Unknown'))}<div class="timesheet-issues">${worked}</div></td>${data.days.map((day) => `<td class="num${row.days[day] ? ' logged' : ''}">${hours(row.days[day])}</td>`).join('')}<td class="num"><b>${hours(row.total)}</b></td></tr>`;
    }).join('');
    return `<p class="muted">${L('최근 14일 동안 사람마다 날짜별로 기록한 작업 시간(시간 단위)입니다. 이슈의 작업 기록으로 계산합니다.', 'Hours each person logged per day over the last 14 days, from the issues\' work logs.')}</p>
      <div class="table-scroll"><table class="data timesheet"><tr><th>${L('사람', 'Person')}</th>${head}<th class="num">${L('합계', 'Total')}</th></tr>${rows}
      <tr class="timesheet-total"><td>${L('합계', 'Total')}</td>${data.days.map((day) => `<td class="num">${hours(data.totals[day])}</td>`).join('')}<td class="num"><b>${hours(data.total)}</b></td></tr></table></div>`;
  }
  if (ctx.ui.report === 'time') {
    const field = GROUP_FIELDS.includes(ctx.ui.reportGroup) ? ctx.ui.reportGroup : 'assignee';
    const rows = timeReport(project, project.issues.filter((issue) => issueVisible(ctx, issue)), field);
    return `<table class="data"><tr><th>${esc(L(...GROUP_LABEL[field]))}</th><th>${L('이슈', 'Issues')}</th><th>${L('추정', 'Estimate')}</th><th>${L('남음', 'Remaining')}</th><th>${L('기록', 'Logged')}</th></tr>
      ${rows.map((row) => `<tr><td>${esc(groupLabel(ctx, field, row.id))}</td><td>${row.count}</td><td>${esc(dur(row.original))}</td><td>${esc(dur(row.remaining))}</td><td>${esc(dur(row.spent))}</td></tr>`).join('')}</table>`;
  }
  if (ctx.ui.report === 'sprint') {
    const sprint = project.sprints.find((item) => item.state === 'active') || project.sprints.filter((item) => item.state === 'closed').at(-1);
    const report = sprintReport(project, sprint);
    if (!report) return empty(L('스프린트가 없습니다.', 'There is no sprint.'));
    const list = (ids) => ids.map((id) => findIssue(project, id)).filter((issue) => issue && issueVisible(ctx, issue)).map((issue) => `<button type="button" class="link-row" data-action="open-issue" data-id="${esc(issue.id)}">${icon('issues')}<span class="key">${esc(issue.key)}</span><span>${esc(issue.summary)}</span></button>`).join('') || empty(L('없음', 'None'));
    const field = GROUP_FIELDS.includes(ctx.ui.reportGroup) ? ctx.ui.reportGroup : 'none';
    const grouped = (ids) => {
      if (field === 'none') return list(ids);
      const issues = ids.map((id) => findIssue(project, id)).filter(Boolean);
      return groupIssues(project, issues, field).map((group) => `<div class="group-block"><h4 class="group-head">${esc(groupLabel(ctx, field, group.id))}<small class="nav-count">${group.issues.length}</small></h4>${list(group.issues.map((issue) => issue.id))}</div>`).join('');
    };
    return `<h2>${esc(sprint.name)}</h2><p>${report.pointsDone} / ${report.pointsTotal}</p><h3>${L('완료', 'Completed')}</h3>${grouped(report.completed)}<h3>${L('남음', 'Remaining')}</h3>${grouped(report.incomplete)}`;
  }
  if (ctx.ui.report === 'control') {
    const data = controlChart(project, ctx.now);
    const points = data.points.filter((point) => issueVisible(ctx, findIssue(project, point.id)));
    if (!points.length) return empty(L('완료까지 상태가 바뀐 이슈가 없습니다.', 'No issue has moved through to done.'));
    const field = GROUP_FIELDS.includes(ctx.ui.reportGroup) ? ctx.ui.reportGroup : 'none';
    if (field !== 'none') {
      // Average cycle time per group.
      const groups = groupIssues(project, points.map((point) => findIssue(project, point.id)).filter(Boolean), field).map((group) => {
        const days = group.issues.map((issue) => points.find((point) => point.id === issue.id)?.days || 0);
        return { label: groupLabel(ctx, field, group.id), a: days.reduce((sum, v) => sum + v, 0) / Math.max(1, days.length), b: data.average };
      });
      return `<p>${L('평균', 'Average')} ${data.average.toFixed(1)} ${L('일', 'days')} · ${esc(L(...GROUP_LABEL[field]))}${L('별 평균', ' averages')}</p>${bars(groups, ['#3a6cf0', '#94a3b8'])}`;
    }
    return `<p>${L('평균', 'Average')} ${data.average.toFixed(1)} ${L('일', 'days')}</p>${bars(points.slice(0, 16).map((point) => ({ label: point.key, a: point.days, b: data.average })), ['#3a6cf0', '#94a3b8'])}`;
  }
  if (ctx.ui.report === 'version') {
    const version = reportVersion(ctx);
    if (!version) return empty(L('버전이 없습니다. 설정 → 버전에서 만드세요.', 'There is no version. Add one in Settings → Versions.'));
    const data = versionReport(project, version, ctx.now);
    const unit = data.pointed ? L('포인트', 'points') : L('개', 'issues');
    const percent = data.total ? Math.round((data.done / data.total) * 100) : 0;
    const when = data.predicted ? formatWhen(new Date(data.predicted).toISOString()) : L('예측할 수 없음 (최근 14일에 끝낸 일이 없음)', 'Cannot predict (nothing finished in the last 14 days)');
    const facts = [
      [L('진행', 'Progress'), `${Math.round(data.done)} / ${Math.round(data.total)} ${unit} · ${percent}%`],
      [L('출시 예정일', 'Release date'), version.releaseDate ? formatWhen(version.releaseDate) : L('정하지 않음', 'Not set')],
      [version.released ? L('출시', 'Released') : L('예상 완료일', 'Predicted'), version.released ? formatWhen(version.releaseDate) : when],
      [L('최근 속도', 'Recent pace'), `${data.pace.toFixed(2)} ${unit} / ${L('일', 'day')}`],
    ];
    const open = data.open.map((id) => findIssue(project, id)).filter((issue) => issue && issueVisible(ctx, issue));
    const list = open.map((issue) => `<button type="button" class="link-row" data-action="open-issue" data-id="${esc(issue.id)}">${icon('issues')}<span class="key">${esc(issue.key)}</span><span>${esc(issue.summary)}</span></button>`).join('') || empty(L('남은 이슈가 없습니다.', 'No issue is left.'));
    return `<h2>${icon('tag')} ${esc(version.name)}${data.late ? ` <span class="version-late">${esc(L('늦어질 예정', 'Running late'))}</span>` : ''}</h2>
      <dl class="version-facts">${facts.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
      <div class="progress version-progress" title="${percent}%"><span style="width:${percent}%"></span></div>
      ${lineChart(data.days.map((day) => ({ t: day.t, ideal: day.scope, remaining: day.done })), { unit: data.pointed ? L('스토리 포인트', 'Story points') : L('이슈 수', 'Issues'), idealLabel: L('범위', 'Scope'), actualLabel: L('완료', 'Done'), now: ctx.now })}
      <h3>${L('남은 이슈', 'Remaining issues')} <small class="nav-count">${open.length}</small></h3>${list}`;
  }
  if (ctx.ui.report === 'epic') {
    const epics = project.issues.filter((issue) => issue.typeId === 'epic');
    const epic = epics.find((issue) => issue.id === ctx.ui.epicId) || epics[0];
    const data = epicBurndown(project, epic, ctx.now);
    if (!data) return empty(L('에픽이 없습니다.', 'There is no epic.'));
    const unitText = data.pointed ? L('남은 포인트', 'Points remaining') : L('남은 이슈 수', 'Issues remaining');
    return `<p>${esc(epic.key)} ${esc(epic.summary)} · ${L('합계', 'Total')} ${Math.round(data.total)}</p>${lineChart(data.days.map((day) => ({ t: day.t, ideal: day.total, remaining: day.remaining })), { unit: unitText, idealLabel: L('전체 범위', 'Total scope'), actualLabel: L('남은 작업', 'Remaining work'), now: ctx.now })}`;
  }
  const sprint = project.sprints.find((item) => item.state === 'active');
  const data = burndown(project, sprint, ctx.now);
  if (!data) return empty(L('진행 중인 스프린트의 시작과 끝이 필요합니다.', 'The active sprint needs a start and an end.'));
  const unitText = data.pointed ? L('남은 스토리 포인트', 'Story points remaining') : L('남은 이슈 수', 'Issues remaining');
  return `<p>${esc(sprint.name)} · ${esc(formatWhen(sprint.start))} – ${esc(formatWhen(sprint.end))} · ${L('합계', 'Total')} ${Math.round(data.total)}${data.pointed ? L(' 포인트', ' points') : L('개', ' issues')}</p>${lineChart(data.days, { unit: unitText, idealLabel: L('이상적인 추세', 'Guideline'), actualLabel: L('남은 작업', 'Remaining work'), now: ctx.now })}`;
}

/** A round step for about `count` axis ticks up to `max` (1, 2, 5 × 10ⁿ). */
function niceStep(max, count = 5) {
  const raw = Math.max(1e-9, max / count);
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = [1, 2, 5, 10].find((n) => n * power >= raw) * power;
  return Math.max(unit, max <= 5 ? 1 : unit);
}

/**
 * A burndown chart as usually drawn: days along the x axis (dates, weekends shaded), remaining work up the y
 * axis with gridlines and its unit, the ideal guideline dashed from the total down to zero, the actual remaining
 * work as a line with a dot per day, a "today" marker, and the legend above.
 * days = [{ t, ideal, remaining }] (remaining is null for days still to come).
 */
function lineChart(days, { unit = '', idealLabel = '', actualLabel = '', now = Date.now() } = {}) {
  const width = 760;
  const height = 300;
  const left = 54;
  const right = 18;
  const top = 14;
  const bottom = 48;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const peak = Math.max(1, ...days.map((day) => Math.max(day.ideal || 0, day.remaining || 0)));
  const step = niceStep(peak);
  const max = Math.ceil(peak / step) * step;
  const x = (index) => left + (days.length === 1 ? plotW / 2 : (index / (days.length - 1)) * plotW);
  const y = (value) => top + plotH - (value / max) * plotH;
  const date = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const parts = [];
  // Weekends.
  const slot = days.length > 1 ? plotW / (days.length - 1) : plotW;
  days.forEach((day, index) => {
    const weekday = day.t ? new Date(day.t).getDay() : 1;
    if (weekday === 0 || weekday === 6) parts.push(`<rect x="${(x(index) - slot / 2).toFixed(1)}" y="${top}" width="${slot.toFixed(1)}" height="${plotH}" class="chart-weekend"/>`);
  });
  // Y axis: gridlines, values, title.
  for (let value = 0; value <= max + 1e-9; value += step) {
    const gy = y(value).toFixed(1);
    parts.push(`<line x1="${left}" y1="${gy}" x2="${width - right}" y2="${gy}" class="${value === 0 ? 'chart-axis' : 'chart-grid'}"/><text x="${left - 8}" y="${(Number(gy) + 4).toFixed(1)}" class="chart-tick" text-anchor="end">${Number(value.toFixed(2))}</text>`);
  }
  parts.push(`<line x1="${left}" y1="${top}" x2="${left}" y2="${top + plotH}" class="chart-axis"/>`);
  if (unit) parts.push(`<text x="14" y="${top + plotH / 2}" class="chart-title" text-anchor="middle" transform="rotate(-90 14 ${top + plotH / 2})">${esc(unit)}</text>`);
  // X axis: a tick per day, a date label on about eight of them, title.
  const every = Math.max(1, Math.ceil(days.length / 8));
  days.forEach((day, index) => {
    const gx = x(index).toFixed(1);
    parts.push(`<line x1="${gx}" y1="${top + plotH}" x2="${gx}" y2="${top + plotH + 4}" class="chart-axis"/>`);
    if (index % every === 0 || index === days.length - 1) parts.push(`<text x="${gx}" y="${top + plotH + 17}" class="chart-tick" text-anchor="middle">${esc(day.t ? date(day.t) : String(index + 1))}</text>`);
  });
  parts.push(`<text x="${left + plotW / 2}" y="${height - 6}" class="chart-title" text-anchor="middle">${esc(L('날짜', 'Date'))}</text>`);
  // Today.
  const todayIndex = days.findIndex((day, index) => day.t && new Date(day.t).toDateString() === new Date(now).toDateString() && index >= 0);
  if (todayIndex >= 0) parts.push(`<line x1="${x(todayIndex).toFixed(1)}" y1="${top}" x2="${x(todayIndex).toFixed(1)}" y2="${top + plotH}" class="chart-today"/><text x="${(x(todayIndex) + 4).toFixed(1)}" y="${top + 10}" class="chart-today-text">${esc(L('오늘', 'Today'))}</text>`);
  // Lines.
  const line = (pick, cls) => {
    const points = days.map((day, index) => ({ index, value: pick(day), day })).filter((point) => point.value != null);
    if (!points.length) return { path: '', points };
    return { path: `<path d="${points.map((point, k) => `${k ? 'L' : 'M'}${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ')}" class="${cls}"/>`, points };
  };
  const ideal = line((day) => day.ideal, 'chart-ideal');
  const actual = line((day) => day.remaining, 'chart-actual');
  parts.push(ideal.path, actual.path);
  for (const point of actual.points) {
    parts.push(`<circle cx="${x(point.index).toFixed(1)}" cy="${y(point.value).toFixed(1)}" r="3.5" class="chart-dot"><title>${esc(`${point.day.t ? date(point.day.t) : point.index + 1} · ${actualLabel} ${Number(point.value.toFixed(2))}${point.day.ideal != null ? ` · ${idealLabel} ${Number(point.day.ideal.toFixed(2))}` : ''}`)}</title></circle>`);
  }
  const last = actual.points[actual.points.length - 1];
  if (last) parts.push(`<text x="${(x(last.index) + 6).toFixed(1)}" y="${(y(last.value) - 6).toFixed(1)}" class="chart-value">${Number(last.value.toFixed(2))}</text>`);
  const legend = `<div class="chart-legend"><span><i class="lg-ideal"></i>${esc(idealLabel)}</span><span><i class="lg-actual"></i>${esc(actualLabel)}</span>${todayIndex >= 0 ? `<span><i class="lg-today"></i>${esc(L('오늘', 'Today'))}</span>` : ''}<span><i class="lg-weekend"></i>${esc(L('주말', 'Weekend'))}</span></div>`;
  return `${legend}<svg class="chart burndown-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(`${idealLabel} / ${actualLabel}`)}">${parts.join('')}</svg>`;
}

function bars(rows, colors) {
  const max = Math.max(1, ...rows.flatMap((row) => [row.a, row.b]));
  return `<div class="bars">${rows.map((row) => `<div class="bar-col"><div class="bar-pair"><i style="height:${(row.a / max) * 100}%;background:${colors[0]}"></i><i style="height:${(row.b / max) * 100}%;background:${colors[1]}"></i></div><small>${esc(row.label)}</small></div>`).join('')}</div>`;
}

function stacked(rows) {
  const max = Math.max(1, ...rows.map((row) => row.new + row.indeterminate + row.done));
  return `<div class="bars">${rows.map((row) => `<div class="bar-col"><div class="stack" style="height:120px"><i style="height:${(row.done / max) * 100}%;background:#30a46c"></i><i style="height:${(row.indeterminate / max) * 100}%;background:#f5a524"></i><i style="height:${(row.new / max) * 100}%;background:#94a3b8"></i></div><small>${esc(formatWhen(row.t))}</small></div>`).join('')}</div>`;
}

function pieBlock(ctx, field) {
  const slices = pie(ctx.project, ctx.project.issues.filter((issue) => issue.typeId !== 'epic' && issueVisible(ctx, issue)), field);
  if (!slices.length) return empty(L('이슈가 없습니다.', 'There are no issues.'));
  const painted = slices.map((slice, index) => ({ ...slice, label: groupLabel(ctx, field, slice.id), color: groupColor(ctx, field, slice.id, index) }));
  const total = painted.reduce((sum, slice) => sum + slice.value, 0) || 1;
  let angle = -Math.PI / 2;
  const paths = painted.map((slice) => {
    const delta = (slice.value / total) * Math.PI * 2;
    const start = angle;
    angle += delta;
    const title = `<title>${esc(`${slice.label} · ${slice.value} (${Math.round((slice.value / total) * 100)}%)`)}</title>`;
    if (slice.value === total) return `<circle cx="70" cy="70" r="64" fill="${slice.color}">${title}</circle>`;
    const arc = (value) => [70 + 64 * Math.cos(value), 70 + 64 * Math.sin(value)];
    const [x1, y1] = arc(start);
    const [x2, y2] = arc(angle);
    return `<path d="M70,70 L${x1},${y1} A64,64 0 ${delta > Math.PI ? 1 : 0} 1 ${x2},${y2} Z" fill="${slice.color}">${title}</path>`;
  }).join('');
  const legend = painted.map((slice) => `<li title="${esc(slice.label)}"><i style="background:${slice.color}"></i><span>${esc(slice.label)}</span><b>${slice.value}</b><small>${Math.round((slice.value / total) * 100)}%</small></li>`).join('');
  return `<div class="pie"><svg viewBox="0 0 140 140" preserveAspectRatio="xMidYMid meet">${paths}<circle cx="70" cy="70" r="30" class="pie-hole"/><text x="70" y="75" text-anchor="middle" class="pie-total">${total}</text></svg><ul>${legend}</ul></div>`;
}

function releases(ctx) {
  const project = ctx.project;
  const find = screenFind(ctx);
  const cards = project.versions.filter((version) => {
    if (!matchesText(find.q, version.name, version.description)) return false;
    if (find.state === 'released') return Boolean(version.released);
    if (find.state === 'open') return !version.released;
    return true;
  }).map((version) => {
    const issues = project.issues.filter((issue) => (issue.fixVersionIds || []).includes(version.id));
    const done = issues.filter((issue) => byId(project.statuses, issue.statusId)?.category === 'done').length;
    const pct = issues.length ? Math.round((done / issues.length) * 100) : 0;
    return `<article class="panel-card"><header><b>${esc(version.name)}</b>${version.released ? badge(L('출시', 'Released'), '#30a46c') : badge(L('예정', 'Unreleased'), '#3a6cf0')}</header><p>${esc(version.description || '')}</p><div class="bar"><i style="width:${pct}%"></i></div><p class="muted">${done}/${issues.length}${version.releaseDate ? ` · ${esc(formatWhen(version.releaseDate))}` : ''}</p>${filesBox(ctx, { kind: 'version', projectId: project.id, id: version.id }, { empty: '' })}<button type="button" class="small-button" data-action="release-notes" data-id="${esc(version.id)}">${icon('file')}<span>${L('릴리스 노트', 'Release notes')}</span></button><button type="button" class="small-button" data-action="release" data-id="${esc(version.id)}" data-on="${version.released ? '0' : '1'}">${icon(version.released ? 'undo' : 'release')}<span>${version.released ? L('출시 취소', 'Unrelease') : L('출시', 'Release')}</span></button></article>`;
  }).join('');
  return `<div class="page">${pageHead(L('릴리스', 'Releases'), `<button type="button" class="button" data-action="new-version">${icon('plus')}${L('버전', 'Version')}</button>`, 'releases')}${finderBar(ctx, [{ id: 'state', label: L('상태', 'State'), options: [{ id: 'open', label: L('예정', 'Unreleased') }, { id: 'released', label: L('출시', 'Released') }] }])}<div class="card-grid">${cards || empty(L('버전이 없습니다.', 'There are no versions.'))}</div></div>`;
}

function components(ctx) {
  const find = screenFind(ctx);
  const manage = managesProject(ctx, ctx.project);
  const cards = ctx.project.components.filter((component) => matchesText(find.q, component.name, component.description, person(ctx.ws, component.leadId)?.name) && (!find.lead || component.leadId === find.lead)).map((component) => {
    const count = ctx.project.issues.filter((issue) => (issue.componentIds || []).includes(component.id)).length;
    const counted = `<p class="muted">${esc(L(`이슈 ${count}개`, `${count} issue${count === 1 ? '' : 's'}`))}</p>`;
    if (!manage) return `<article class="panel-card"><header><b>${esc(component.name)}</b>${avatar(person(ctx.ws, component.leadId))}</header><p>${esc(component.description || '')}</p>${component.autoAssign && component.leadId ? `<p class="muted">${esc(L('새 이슈는 책임자에게', 'New issues go to the lead'))}</p>` : ''}${counted}</article>`;
    const id = esc(component.id);
    return `<article class="panel-card component-card"><header><input class="component-name" data-component-field="name" data-id="${id}" value="${esc(component.name)}" aria-label="${esc(L('이름', 'Name'))}"><button type="button" class="icon-button" data-action="delete-component" data-id="${id}" title="${esc(L('삭제', 'Delete'))}">${icon('trash')}</button></header>
      <textarea data-component-field="description" data-id="${id}" rows="2" placeholder="${esc(L('설명', 'Description'))}">${esc(component.description || '')}</textarea>
      <label class="form-row"><span>${icon('shield')}${L('책임자', 'Lead')}</span><select data-component-field="leadId" data-id="${id}">${userOptions(ctx.ws, component.leadId || '', L('없음', 'None'))}</select></label>
      <label class="check">${icon('user')}<input type="checkbox" data-component-field="autoAssign" data-id="${id}"${component.autoAssign ? ' checked' : ''}>${L('담당 없는 새 이슈를 책임자에게', 'Give new unassigned issues to the lead')}</label>
      ${counted}</article>`;
  }).join('');
  const leads = (ctx.ws.users || []).filter((user) => ctx.project.components.some((component) => component.leadId === user.id)).map((user) => ({ id: user.id, label: user.name }));
  return `<div class="page">${pageHead(L('구성 요소', 'Components'), `<button type="button" class="button" data-action="new-component">${icon('plus')}${L('구성 요소', 'Component')}</button>`, 'components')}${finderBar(ctx, [{ id: 'lead', label: L('책임', 'Lead'), options: leads }])}<div class="card-grid">${cards || empty(L('구성 요소가 없습니다.', 'There are no components.'))}</div>${labelSection(ctx, manage)}</div>`;
}

/** The project's labels with how many issues carry each; its administrator renames, merges or removes them. */
function labelSection(ctx, manage) {
  const find = screenFind(ctx);
  const labels = projectLabels(ctx.project).filter((item) => matchesText(find.q, item.name));
  const rows = labels.map((item) => `<div class="label-row"><span class="label-chip">${icon('tag')}${esc(item.name)}</span><small class="muted">${esc(L(`이슈 ${item.count}개`, `${item.count} issue${item.count === 1 ? '' : 's'}`))}</small>${manage ? `<input class="label-rename" data-label-rename="${esc(item.name)}" value="${esc(item.name)}" aria-label="${esc(L('새 이름 (같은 이름이 있으면 합칩니다)', 'New name (merges into a label of that name)'))}" title="${esc(L('이름을 바꾸고 Enter. 이미 있는 라벨 이름이면 합칩니다.', 'Rename and press Enter. A name already in use merges the two.'))}"><button type="button" class="icon-button" data-action="delete-label" data-id="${esc(item.name)}" title="${esc(L('모든 이슈에서 빼기', 'Remove from every issue'))}" aria-label="${esc(L('라벨 지우기', 'Delete the label'))}">${icon('trash')}</button>` : ''}</div>`).join('');
  return `<section class="label-section panel-card"><header><b>${icon('tag')}${L('라벨', 'Labels')}</b><span class="chip">${labels.length}</span></header>${rows || `<p class="muted">${L('라벨이 없습니다.', 'There are no labels.')}</p>`}</section>`;
}

const WEEKDAYS = [['일', 'Sun'], ['월', 'Mon'], ['화', 'Tue'], ['수', 'Wed'], ['목', 'Thu'], ['금', 'Fri'], ['토', 'Sat']];

/** A subscription's schedule and recipients in words. */
export function subscriptionText(ctx, sub) {
  const hour = `${String(sub.hour).padStart(2, '0')}:00`;
  const when = {
    hourly: L('매시 정각', 'Every hour'),
    daily: L(`매일 ${hour}`, `Daily at ${hour}`),
    weekly: L(`매주 ${WEEKDAYS[sub.weekday]?.[0] || ''}요일 ${hour}`, `Weekly on ${WEEKDAYS[sub.weekday]?.[1] || ''} at ${hour}`),
    monthly: L(`매달 ${sub.day}일 ${hour}`, `Monthly on day ${sub.day} at ${hour}`),
  }[sub.every] || '';
  const team = sub.teamId ? (ctx.ws.teams || []).find((item) => item.id === sub.teamId)?.name : '';
  const who = team ? L(`${team} 팀`, `Team ${team}`) : (person(ctx.ws, sub.ownerId)?.name || '');
  const extras = [sub.mail ? L('메일', 'mail') : '', sub.emptyToo ? L('결과 없어도', 'even when empty') : ''].filter(Boolean).join(' · ');
  return `${when} → ${who}${extras ? ` (${extras})` : ''}`;
}

/** Archived issues of the project: when, by whom, and a button to bring each back. */
function archiveView(ctx) {
  const raw = (ctx.ws.projects || []).find((item) => item.id === ctx.project.id) || ctx.project;
  const admin = isWorkspaceAdmin(ctx.user) || allowed(ctx.ws, raw, ctx.user?.id, 'admin');
  const find = screenFind(ctx);
  const list = archivedIssues(raw).filter((issue) => canSeeIssue(ctx.ws, raw, issue, ctx.user?.id) && !(issue.parentId && raw.issues.some((item) => item.id === issue.parentId && item.archived)))
    .filter((issue) => matchesText(find.q, issue.key, issue.summary))
    .sort((a, b) => String(b.archivedAt || '').localeCompare(String(a.archivedAt || '')));
  const rows = list.map((issue) => {
    const subs = raw.issues.filter((item) => item.parentId === issue.id).length;
    return `<div class="issue-row archive-row${issue.id === ctx.ui.issueId ? ' selected' : ''}" data-action="select-issue" data-id="${esc(issue.id)}">
      ${typeBadge(raw, issue.typeId)}<button type="button" class="key" data-action="open-issue" data-id="${esc(issue.id)}">${esc(issue.key)}</button>
      <span class="summary">${esc(issue.summary)}${subs ? `<small class="muted"> · ${esc(L(`하위 작업 ${subs}개`, `${subs} sub-task${subs === 1 ? '' : 's'}`))}</small>` : ''}</span>
      <small class="muted">${esc(person(ctx.ws, issue.archivedBy)?.name || '')} · ${esc(formatWhen(issue.archivedAt))}</small>
      ${admin ? `<button type="button" class="small-button" data-action="restore-issue" data-id="${esc(issue.id)}">${icon('restore')}<span>${L('되살리기', 'Restore')}</span></button>` : '<span></span>'}
    </div>`;
  }).join('');
  const actions = admin ? `<button type="button" class="button" data-action="archive-done">${icon('box')}<span>${L('완료한 이슈 보관…', 'Archive finished issues…')}</span></button>` : '';
  return `<div class="page">${pageHead(L('보관한 이슈', 'Archived issues'), actions, 'archive')}${finderBar(ctx)}<p class="muted">${L('보관한 이슈는 보드, 목록, 보고서, 검색에서 빠집니다. 키와 기록, 연결은 그대로 남습니다.', 'Archived issues leave boards, lists, reports and search; their keys, history and links stay.')}</p><div class="list">${rows || empty(L('보관한 이슈가 없습니다.', 'There are no archived issues.'))}</div></div>`;
}

function filters(ctx) {
  const find = screenFind(ctx);
  const listConditions = issueFilterState(ctx).conditions;
  const listEmpty = !Object.keys(listConditions).length;
  const admin = isWorkspaceAdmin(ctx.user) || allowed(ctx.ws, ctx.project, ctx.user?.id, 'admin');
  const subRows = (filter) => subscriptionsOf(filter).map((sub) => `<div class="filter-sub">${icon('bell')}<span>${esc(subscriptionText(ctx, sub))}</span>${sub.lastRun ? `<small class="muted">${esc(L('마지막', 'Last'))} ${esc(formatWhen(sub.lastRun))}</small>` : ''}${sub.ownerId === ctx.user?.id || admin ? `<button type="button" class="icon-button" data-action="unsubscribe-filter" data-filter="${esc(filter.id)}" data-id="${esc(sub.id)}" title="${esc(L('구독 취소', 'Unsubscribe'))}">${icon('close')}</button>` : ''}</div>`).join('');
  const mine = (filter) => filter.ownerId === ctx.user?.id || admin;
  const shareBadge = (filter) => (filter.shared === false
    ? `<span class="filter-share private" title="${esc(L('나만 봅니다', 'Only you see it'))}">${icon('lock')}${L('나만', 'Private')}</span>`
    : `<span class="filter-share" title="${esc(L('과제의 모두가 봅니다', 'Everyone in the project sees it'))}">${icon('people')}${L('공유', 'Shared')}</span>`);
  const ownerTools = (filter) => (mine(filter) && filter.ownerId ? `<button type="button" class="icon-button" data-action="share-filter" data-id="${esc(filter.id)}" title="${esc(filter.shared === false ? L('공유하기', 'Share') : L('나만 보기로', 'Make private'))}">${icon(filter.shared === false ? 'people' : 'lock')}</button><button type="button" class="icon-button" data-action="update-filter-conditions" data-id="${esc(filter.id)}" title="${esc(L('이슈 목록의 지금 조건으로 바꾸기', "Replace with the issue list's current conditions"))}"${listEmpty ? ' disabled' : ''}>${icon('save')}</button>` : '');
  const english = getLanguage() === 'en';
  const words = (filter) => describeFilter(ctx.ws, ctx.project, conditionsOf(filter), english, { user: ctx.user, now: ctx.now }) || L('모든 이슈', 'All issues');
  const list = visibleFilters(ctx.project, ctx.user?.id).filter((filter) => matchesText(find.q, nameOf(filter), words(filter))).map((filter) => `<div class="filter-item"><div class="link-row"><button type="button" data-action="run-filter" data-id="${esc(filter.id)}">${icon('filter')}<b>${esc(nameOf(filter))}</b><small>${esc(words(filter))}</small></button>${filter.ownerId ? shareBadge(filter) : ''}${ownerTools(filter)}<button type="button" class="icon-button" data-action="subscribe-filter" data-id="${esc(filter.id)}" title="${esc(L('구독: 정해진 때마다 결과를 알림으로 받기', 'Subscribe: get the results as a notice on a schedule'))}">${icon('bell')}</button><button type="button" class="icon-button" data-action="delete-filter" data-id="${esc(filter.id)}">${icon('trash')}</button></div>${subRows(filter)}</div>`).join('');
  const now = describeFilter(ctx.ws, ctx.project, listConditions, english, { user: ctx.user, now: ctx.now });
  return `<div class="page">${pageHead(L('필터', 'Filters'), `<button type="button" class="button" data-action="go" data-view="issues">${icon('list')}<span>${L('이슈 목록에서 조건 고르기', 'Pick conditions in the issue list')}</span></button><button type="button" class="button" data-action="save-filter"${listEmpty ? ' disabled' : ''}>${icon('save')}<span>${L('지금 조건 저장', 'Save the current conditions')}</span></button>`, 'filters')}${finderBar(ctx)}<p class="muted">${esc(now ? `${L('이슈 목록의 지금 조건', "The issue list's current conditions")}: ${now}` : L('이슈 목록에서 고른 조건이 없습니다. 이슈 목록 위의 칸에서 고른 뒤 저장합니다.', 'No conditions are picked in the issue list. Pick them in the bar above the list, then save.'))}</p>${list || empty(L('필터가 없습니다.', 'There are no filters.'))}</div>`;
}

function adminOnly(ctx, title, view) {
  if (isWorkspaceAdmin(ctx.user)) return '';
  return `<div class="page">${pageHead(title, '', view)}<p>${L('관리자 계정으로 로그인해야 합니다.', 'Sign in with the administrator account.')}</p></div>`;
}

function usersAdmin(ctx) {
  const blocked = adminOnly(ctx, L('사용자', 'Users'), 'users');
  if (blocked) return blocked;
  const project = ctx.project;
  const find = screenFind(ctx);
  const rows = ctx.ws.users.filter((user) => {
    // A deleted person is no account any more (their name stays only on what they wrote).
    if (user.deleted) return false;
    const teams = (ctx.ws.teams || []).filter((team) => (team.members || []).some((item) => item.userId === user.id));
    if (!matchesText(find.q, user.name, user.login, user.email, user.phone, user.jobTitle, ...teams.map((team) => team.name))) return false;
    if (find.team && !teams.some((team) => team.id === find.team)) return false;
    if (find.active === 'yes' && user.active === false) return false;
    if (find.active === 'no' && user.active !== false) return false;
    return true;
  }).map((user) => {
    const teams = (ctx.ws.teams || []).filter((team) => (team.members || []).some((item) => item.userId === user.id));
    const role = '';
    const teamChips = teams.map((team) => `<button type="button" class="chip" data-action="open-team" data-id="${esc(team.id)}">${icon('team')}${esc(team.name)}</button>`).join(' ');
    return `<tr><td>${avatar(user)} ${esc(user.name)}</td><td>${esc(user.jobTitle || '')}</td><td>${teamChips || `<span class="muted">${esc(user.team || '')}</span>`}</td><td>${esc(user.phone || '')}</td><td>${esc(user.login || '')}${user.mustChangePassword ? ` <span class="chip access-view" title="${esc(L('다음 로그인 때 새 암호를 정해야 합니다.', 'Must choose a new password at the next sign-in.'))}">${icon('key')}${L('암호 변경 필요', 'Must change password')}</span>` : ''}</td><td>${esc(user.email || '')}</td>${role}<td><label class="check admin-check" title="${esc(L('관리자 권한', 'Administrator rights'))}"><input type="checkbox" data-user-admin="${esc(user.id)}" ${isWorkspaceAdmin({ ...user, active: true }) ? 'checked' : ''}>${icon('shield')}</label></td><td><input type="checkbox" data-user-active="${esc(user.id)}" ${user.active !== false ? 'checked' : ''}></td><td class="row-actions"><button type="button" class="icon-button" data-action="edit-profile" data-id="${esc(user.id)}" title="${esc(L('정보 고치기', 'Edit'))}" aria-label="${esc(L('정보 고치기', 'Edit'))}">${icon('pencil')}</button>${user.id === ctx.user?.id ? '' : `<button type="button" class="icon-button danger" data-action="delete-user" data-id="${esc(user.id)}" title="${esc(L('사용자 삭제', 'Delete the user'))}" aria-label="${esc(L('사용자 삭제', 'Delete the user'))}">${icon('trash')}</button>`}</td></tr>`;
  }).join('');
  const roleHead = '';
  return `<div class="page">${pageHead(L('사용자', 'Users'), `<button type="button" class="button" data-action="go" data-view="teams">${icon('team')}<span>${L('팀', 'Teams')}</span></button><button type="button" class="button" data-action="set-password">${icon('key')}<span>${L('암호', 'Password')}</span></button><button type="button" class="button primary" data-action="new-user">${icon('plus')}<span>${L('새 사용자', 'New user')}</span></button>`, 'users')}
    ${finderBar(ctx, [
      { id: 'team', label: L('팀', 'Team'), options: (ctx.ws.teams || []).map((team) => ({ id: team.id, label: team.name })) },
      { id: 'active', label: L('사용', 'Active'), options: [{ id: 'yes', label: L('사용', 'Active') }, { id: 'no', label: L('중지', 'Inactive') }] },
    ])}
    <p class="muted">${L('회사의 모든 계정입니다. 팀을 누르면 그 팀으로 가고, 과제의 보기·편집·책임자 권한은 과제의 사람과 권한에서 정합니다. 사용 칸을 끄면 로그인할 수 없습니다.', 'Every account in the company. A team opens that team; View, Edit and Lead on a project are set in its People & access. Turning Active off stops the sign-in.')}</p>
    <table class="data"><tr><th>${L('이름', 'Name')}</th><th>${L('직급', 'Title')}</th><th>${L('팀', 'Team')}</th><th>${L('휴대폰', 'Phone')}</th><th>${L('아이디', 'Account')}</th><th>${L('메일', 'Email')}</th>${roleHead}<th>${L('관리자', 'Admin')}</th><th>${L('사용', 'Active')}</th><th></th></tr>${rows}</table>
  </div>`;
}

function managesProject(ctx, project) {
  return allowed(ctx.ws, project, ctx.user?.id, 'admin');
}

function projectsAdmin(ctx) {
  const typeName = (type) => nameOf(type === 'service' ? { ko: '서비스', en: 'Service' } : type === 'business' ? { ko: '업무', en: 'Business' } : { ko: '소프트웨어', en: 'Software' });
  const leadName = (id) => ctx.ws.users.find((user) => user.id === id)?.name || '';
  const find = screenFind(ctx);
  const rows = orderedProjects(ctx.ws).filter((project) => {
    if (!matchesText(find.q, project.key, project.name, project.description, leadName(project.leadId))) return false;
    if (find.kind && project.type !== find.kind) return false;
    if (find.state === 'archived') return Boolean(project.archived);
    if (find.state === 'active') return !project.archived;
    return true;
  }).map((project) => {
    const manage = managesProject(ctx, project);
    const depth = projectAncestors(ctx.ws, project).length;
    const name = manage ? `<input data-managed="name" data-id="${esc(project.id)}" value="${esc(project.name)}" aria-label="${esc(L('이름', 'Name'))}">` : esc(project.name);
    const lead = manage ? `<select data-managed="lead" data-id="${esc(project.id)}" aria-label="${esc(L('책임자', 'Lead'))}">${userOptions(ctx.ws, project.leadId, '')}</select>` : esc(leadName(project.leadId));
    const archive = manage ? ` <button type="button" class="small-button row-icon" data-action="archive-project" data-id="${esc(project.id)}" data-on="${project.archived ? '0' : '1'}" title="${esc(project.archived ? L('보관 해제', 'Unarchive') : L('보관', 'Archive'))}" aria-label="${esc(project.archived ? L('보관 해제', 'Unarchive') : L('보관', 'Archive'))}">${icon(project.archived ? 'restore' : 'box')}</button>` : '';
    const participants = manage ? ` <button type="button" class="small-button row-icon" data-action="project-participants" data-id="${esc(project.id)}" title="${esc(L('사람과 권한', 'People & access'))}" aria-label="${esc(L('사람과 권한', 'People & access'))}">${icon('people')}</button>` : '';
    const configure = manage ? ` <button type="button" class="small-button row-icon" data-action="open-project-settings" data-id="${esc(project.id)}" title="${esc(L('설정', 'Settings'))}" aria-label="${esc(L('설정', 'Settings'))}">${icon('settings')}</button>` : '';
    const remove = canDeleteProject(ctx.ws, project, ctx.user?.id) ? ` <button type="button" class="small-button danger row-icon" data-action="delete-project" data-id="${esc(project.id)}" title="${esc(L('삭제 (관리자만)', 'Delete (administrator only)'))}" aria-label="${esc(L('삭제', 'Delete'))}">${icon('trash')}</button>` : '';
    const child = manage ? ` <button type="button" class="small-button row-icon" data-action="new-project" data-parent="${esc(project.id)}" title="${esc(L('하위 과제', 'Sub-project'))}" aria-label="${esc(L('하위 과제', 'Sub-project'))}">${icon('subtask')}</button>` : '';
    return `<tr class="open-row" data-open-project="${esc(project.id)}" title="${esc(L('두 번 누르면 엽니다', 'Double-click to open'))}">
      <td class="nest" style="padding-left:${8 + depth * 16}px">${esc(project.key)}</td>
      <td>${name}</td>
      <td>${esc(typeName(project.type))}</td>
      <td>${esc((ctx.ws.teams || []).find((team) => team.id === project.teamId)?.name || '')}</td>
      <td>${lead}</td>
      <td>${project.archived ? L('보관', 'Archived') : L('사용', 'Active')}</td>
      <td class="row-actions"><button type="button" class="small-button row-icon" data-action="activate" data-id="${esc(project.id)}" title="${esc(L('열기', 'Open'))}" aria-label="${esc(L('열기', 'Open'))}">${icon('folder')}</button>${child}${participants}${configure}${archive}${remove}</td>
    </tr>`;
  }).join('');
  return `<div class="page">${pageHead(L('과제', 'Projects'), `<button type="button" class="button primary" data-action="new-project">${icon('plus')}<span>${L('새 과제', 'New project')}</span></button>`, 'projects')}
    ${finderBar(ctx, [
      { id: 'kind', label: L('종류', 'Kind'), options: [{ id: 'software', label: L('소프트웨어', 'Software') }, { id: 'business', label: L('업무', 'Business') }, { id: 'service', label: L('서비스', 'Service') }] },
      { id: 'state', label: L('상태', 'State'), options: [{ id: 'active', label: L('사용', 'Active') }, { id: 'archived', label: L('보관', 'Archived') }] },
    ])}
    <table class="data"><tr><th>${L('키', 'Key')}</th><th>${L('이름', 'Name')}</th><th>${L('종류', 'Type')}</th><th>${L('팀', 'Team')}</th><th>${L('책임자', 'Lead')}</th><th>${L('상태', 'State')}</th><th></th></tr>${rows || `<tr><td colspan="7">${L('과제가 없습니다.', 'There are no projects.')}</td></tr>`}</table>
  </div>`;
}

function people(ctx) {
  const find = screenFind(ctx);
  const rows = ctx.ws.users.filter((user) => {
    const member = ctx.project.members.find((item) => item.userId === user.id);
    if (!matchesText(find.q, user.name, user.email, user.login, user.phone, user.jobTitle, user.team)) return false;
    if (find.role && (member?.role || '') !== find.role) return false;
    if (find.active === 'yes' && user.active === false) return false;
    if (find.active === 'no' && user.active !== false) return false;
    return true;
  }).map((user) => {
    const member = ctx.project.members.find((item) => item.userId === user.id);
    const edit = isWorkspaceAdmin(ctx.user) || user.id === ctx.user?.id
      ? `<button type="button" class="icon-button" data-action="edit-profile" data-id="${esc(user.id)}">${icon('pencil')}</button>`
      : '';
    return `<tr><td>${avatar(user)} ${esc(user.name)}</td><td>${esc(user.jobTitle || '')}</td><td>${esc(user.team || '')}</td><td>${esc(user.phone || '')}</td><td>${esc(user.email || '')}</td><td><select data-member="${esc(user.id)}">${options(ROLES, member?.role || '', L('역할 없음', 'No role'))}</select></td><td><input type="checkbox" data-user-active="${esc(user.id)}" ${user.active !== false ? 'checked' : ''}></td><td>${edit}</td></tr>`;
  }).join('');
  const groups = ctx.ws.groups.map((group) => `<article class="panel-card"><header><b>${esc(nameOf(group))}</b></header><div class="checks">${ctx.ws.users.map((user) => `<label class="check"><input type="checkbox" data-group="${esc(group.id)}" data-user="${esc(user.id)}" ${(group.userIds || []).includes(user.id) ? 'checked' : ''}>${esc(user.name)}</label>`).join('')}</div></article>`).join('');
  return `<div class="page">${pageHead(L('사람', 'People'), `<button type="button" class="button" data-action="new-user">${icon('plus')}${L('사람', 'Person')}</button><button type="button" class="button" data-action="new-group">${icon('people')}${L('그룹', 'Group')}</button><button type="button" class="button" data-action="set-password">${icon('lock')}${L('암호', 'Password')}</button>`, 'people')}
    ${finderBar(ctx, [
      { id: 'team', label: L('팀', 'Team'), options: (ctx.ws.teams || []).map((team) => ({ id: team.id, label: team.name })) },
      { id: 'active', label: L('사용', 'Active'), options: [{ id: 'yes', label: L('사용', 'Active') }, { id: 'no', label: L('중지', 'Inactive') }] },
    ])}
    <p class="muted">${L('책임자는 항상 관리자입니다. 위 선택은 이 과제의 역할입니다.', 'The lead is always an administrator. The choice above is the role on this project.')}</p>
    <table class="data"><tr><th>${L('이름', 'Name')}</th><th>${L('직급', 'Title')}</th><th>${L('팀', 'Team')}</th><th>${L('휴대폰', 'Phone')}</th><th>${L('메일', 'Email')}</th><th>${L('역할', 'Role')}</th><th>${L('사용', 'Active')}</th><th></th></tr>${rows}</table>
    <h2>${L('그룹', 'Groups')}</h2><div class="card-grid">${groups}</div></div>`;
}

function health(ctx) {
  const texts = {
    'orphan-subtask': L('상위가 없는 하위 작업', 'Sub-task without a parent'),
    'done-unresolved': L('해결이 없는 완료', 'Done without a resolution'),
    'unassigned-sprint': L('스프린트의 미배정', 'Unassigned in the sprint'),
    'sla-breached': L('기한을 넘김', 'Past the time limit'),
    blocked: L('다른 이슈에 막힘', 'Blocked by another issue'),
  };
  const find = screenFind(ctx);
  const items = inspect(ctx.project, ctx.now, calendarOf(ctx.ws)).filter((item) => {
    const issue = findIssue(ctx.project, item.issueId);
    if (find.code && item.code !== find.code) return false;
    if (find.level && item.severity !== find.level) return false;
    return matchesText(find.q, issue?.key, issue?.summary, texts[item.code], item.code);
  }).map((item) => {
    const issue = findIssue(ctx.project, item.issueId);
    return `<button type="button" class="link-row" data-action="open-issue" data-id="${esc(item.issueId)}">${icon('alert')}${badge(item.severity === 'error' ? L('오류', 'Error') : L('주의', 'Warning'), item.severity === 'error' ? '#e5484d' : '#f5a524')}<span class="key">${esc(issue?.key || '')}</span><span>${esc(texts[item.code] || item.code)}</span><span>${esc(issue?.summary || '')}</span></button>`;
  }).join('');
  return `<div class="page">${pageHead(L('점검', 'Health'), '', 'health')}${finderBar(ctx, [
    { id: 'code', label: L('종류', 'Kind'), options: Object.entries(texts).map(([id, label]) => ({ id, label })) },
    { id: 'level', label: L('수준', 'Level'), options: [{ id: 'error', label: L('오류', 'Error') }, { id: 'warning', label: L('주의', 'Warning') }] },
  ])}${items || empty(L('문제가 없습니다.', 'Nothing needs attention.'))}</div>`;
}

function noticeBox(scope, id, event, checked, ko, en) {
  return `<label class="check"><input type="checkbox" data-notice="${scope}" data-id="${esc(id)}" data-event="${event}" ${checked ? 'checked' : ''}>${L(ko, en)}</label>`;
}

function noticeSettings(ctx) {
  const userId = ctx.user?.id;
  if (!userId) return '';
  const projectRows = orderedProjects(ctx.ws).map((project) => {
    const on = (event, fallback) => noticeChecked(ctx.ws, userId, 'project', project.id, event, fallback);
    return `<div class="notice-row"><b>${esc(project.key)} ${esc(project.name)}</b>${noticeBox('project', project.id, 'watch', on('watch', true), '관찰하는 이슈', 'Issues I watch')}${noticeBox('project', project.id, 'created', on('created', false), '새 이슈', 'New issues')}${noticeBox('project', project.id, 'assign', on('assign', false), '담당', 'Assignment')}${noticeBox('project', project.id, 'comment', on('comment', false), '의견', 'Comments')}${noticeBox('project', project.id, 'transition', on('transition', false), '상태', 'Status')}${noticeBox('project', project.id, 'page', on('page', false), '페이지', 'Pages')}</div>`;
  }).join('');
  const projectId = ctx.project?.id || '';
  // The pages and documents this project links (they are not the project's own; it keeps links to them).
  const links = ctx.project?.docLinks || [];
  const has = (kind, id) => links.some((link) => link.kind === kind && link.refId === id);
  const pages = projectId ? (ctx.ws.articles || []).filter((page) => canReadPage(ctx.ws, page, userId) && (has('page', page.id) || has('space', page.spaceId))) : [];
  const pageRows = pages.map((page) => {
    const watching = (page.watchers || []).includes(userId);
    const on = (event) => noticeChecked(ctx.ws, userId, 'page', page.id, event, watching);
    return `<div class="notice-row"><b>${esc(page.title)}</b>${noticeBox('page', page.id, 'edit', on('edit'), '수정', 'Edits')}${noticeBox('page', page.id, 'comment', on('comment'), '의견', 'Comments')}</div>`;
  }).join('');
  const documents = projectId ? visibleDocuments(ctx.ws, userId).filter((doc) => has('doc', doc.id)) : [];
  const documentRows = documents.map((doc) => `<div class="notice-row"><b>${esc(doc.title)}</b>${noticeBox('document', doc.id, 'edit', noticeChecked(ctx.ws, userId, 'document', doc.id, 'edit', false), '내용', 'Content')}</div>`).join('');
  const issues = (ctx.project?.issues || []).filter((issue) => (issue.watchers || []).includes(userId));
  const issueRows = issues.map((issue) => {
    const on = (event) => noticeChecked(ctx.ws, userId, 'issue', issue.id, event, true);
    return `<div class="notice-row"><b>${esc(issue.key)}</b><span>${esc(issue.summary)}</span>${noticeBox('issue', issue.id, 'assign', on('assign'), '담당', 'Assignment')}${noticeBox('issue', issue.id, 'comment', on('comment'), '의견', 'Comments')}${noticeBox('issue', issue.id, 'transition', on('transition'), '상태', 'Status')}</div>`;
  }).join('');
  const block = (glyph, title, hint, rows, emptyText) => `<section><h2>${icon(glyph)}<span>${title}</span></h2><p class="muted">${hint}</p><div class="notice-list">${rows || empty(emptyText)}</div></section>`;
  return `<div class="notice-settings">
    <h2>${icon('bell')}<span>${L('알림 설정', 'Notification settings')}</span></h2>
    <p class="muted">${L('이 선택은 현재 사용자에게만 적용됩니다.', 'These choices apply only to the current user.')}</p>
    <label class="check">${icon('clock')}<input type="checkbox" data-setting="dueReminders"${ctx.settings?.dueReminders !== false ? ' checked' : ''}>${L('내가 맡은 이슈의 기한이 내일·오늘이거나 지나면 알리기', 'Remind me when an issue I am assigned is due tomorrow or today, or overdue')}</label>
    ${block('folder', L('과제', 'Projects'), L('과제마다 받을 일을 고릅니다. 관찰하는 이슈를 끄면 그 과제에서는 관찰 중에도 알림이 오지 않습니다.', 'Choose what each project sends. Turning off watched issues stops those notices in that project.'), projectRows, L('과제가 없습니다.', 'There are no projects.'))}
    ${block('book', L('페이지', 'Pages'), L('이 과제가 링크한 페이지마다 수정과 의견을 따로 받습니다.', 'Each page this project links can send edits and comments separately.'), pageRows, L('페이지가 없습니다.', 'There are no pages.'))}
    ${block('file', L('문서', 'Documents'), L('문서 내용이 바뀌면 알립니다.', 'Hear when a document changes.'), documentRows, L('문서가 없습니다.', 'There are no documents.'))}
    ${block('issues', L('이슈', 'Issues'), L('관찰 중인 이슈에서 받을 일을 고릅니다.', 'Choose what each issue you watch sends.'), issueRows, L('관찰 중인 이슈가 없습니다.', 'You are not watching an issue.'))}
  </div>`;
}

function notifications(ctx) {
  const find = screenFind(ctx);
  const mine = [
    ...(ctx.project?.notifications || []).filter((item) => item.userId === ctx.user?.id).map((item) => ({ item, inbox: false })),
    ...(ctx.ws.inbox || []).filter((item) => item.userId === ctx.user?.id).map((item) => ({ item, inbox: true })),
  ].sort((a, b) => String(b.item.at || '').localeCompare(String(a.item.at || '')));
  const items = mine.filter(({ item }) => {
    if (find.read === 'unread' && item.read) return false;
    if (find.read === 'read' && !item.read) return false;
    return matchesText(find.q, activityText(ctx, item), item.issueKey);
  }).map(({ item, inbox }) => (inbox
    ? `<button type="button" class="link-row${item.read ? '' : ' unread'}" data-action="open-inbox" data-id="${esc(item.id)}">${icon(inboxGlyph(item))}<span>${esc(activityText(ctx, item))}</span><small>${esc(formatWhen(item.at))}</small></button>`
    : `<button type="button" class="link-row${item.read ? '' : ' unread'}" data-action="mark-read" data-id="${esc(item.id)}" data-issue="${esc(item.issueId || '')}">${icon('bell')}<span>${esc(activityText(ctx, item))}</span><small>${esc(formatWhen(item.at))}</small></button>`)).join('');
  return `<div class="page">${pageHead(L('알림', 'Notifications'), `<button type="button" class="button" data-action="mark-all-read">${icon('check')}<span>${L('모두 읽음', 'Mark all read')}</span></button>`, 'notifications')}${finderBar(ctx, [{ id: 'read', label: L('상태', 'State'), options: [{ id: 'unread', label: L('안 읽음', 'Unread') }, { id: 'read', label: L('읽음', 'Read') }] }])}${items || empty(L('알림이 없습니다.', 'There are no notifications.'))}${noticeSettings(ctx)}</div>`;
}

const WEEKDAY_NAME = { mon: ['월', 'Mon'], tue: ['화', 'Tue'], wed: ['수', 'Wed'], thu: ['목', 'Thu'], fri: ['금', 'Fri'], sat: ['토', 'Sat'], sun: ['일', 'Sun'] };
const WEEKDAY_LONG = { mon: ['월요일', 'Monday'], sun: ['일요일', 'Sunday'], sat: ['토요일', 'Saturday'] };

/** Settings → Calendar: the first day of the week, with the order it gives. */
function calendarSettings(ctx) {
  const first = weekStartKey(ctx.settings?.weekStart);
  const order = weekOrder(first).map((day) => `<span class="week-preview-day${day === 'sat' || day === 'sun' ? ' weekend' : ''}">${esc(L(...WEEKDAY_NAME[day]))}</span>`).join('');
  return `<section><h2>${icon('calendar')}<span>${L('달력', 'Calendar')}</span></h2>
      <label class="form-row"><span>${icon('calendar')}${L('주 시작 요일', 'First day of the week')}</span><select data-week-start>${WEEK_START_DAYS.map((day) => `<option value="${day}" ${day === first ? 'selected' : ''}>${esc(L(...WEEKDAY_LONG[day]))}</option>`).join('')}</select></label>
      <div class="week-preview" aria-label="${esc(L('요일 순서', 'Order of the days'))}">${order}</div>
      <p class="muted">${L('근무 달력과 할 일 달력(주간·월간·연간)과 그 내보내기가 이 요일부터 한 주를 보여 줍니다.', 'The work calendar and the planner (week, month and year), and their exports, start each week on this day.')}</p>
    </section>`;
}

function startSettings(ctx) {
  const settings = ctx.settings || {};
  const current = knownBackground(settings.background);
  const speed = backgroundSpeed(settings.backgroundSpeed);
  const interval = BACKGROUND_INTERVALS.includes(Number(settings.backgroundInterval)) ? Number(settings.backgroundInterval) : 0;
  const transparency = backgroundTransparency(settings.backgroundTransparency);
  const intervalLabel = (seconds) => (seconds ? L(`${seconds}초`, `${seconds}s`) : L('끄기', 'Off'));
  const flag = (key, glyph, ko, en) => `<label class="check">${icon(glyph)}<input type="checkbox" data-setting="${key}" ${settings[key] !== false ? 'checked' : ''}>${L(ko, en)}</label>`;
  return `<section><h2>${icon('home')}<span>${L('시작 화면', 'Start page')}</span></h2>
      ${flag('showStartPage', 'spark', '프로그램을 열면 시작 화면을 표시', 'Show the start page when the program opens')}
      ${flag('showWelcome', 'play', '로그인 후 튜토리얼 실행 여부 묻기', 'Ask whether to run the tutorial after signing in')}
      ${flag('startShowProjects', 'folder', '과제 표시', 'Show projects')}
      ${flag('startShowExamples', 'box', '예제 표시', 'Show examples')}
      ${flag('startShowBackground', 'spark', '배경 고르기 표시', 'Show the background picker')}
      <button type="button" class="button" data-action="start-screen">${icon('spark')}<span>${L('시작 화면 열기', 'Open the start page')}</span></button>
    </section>
    <section><h2>${icon('spark')}<span>${L('시작 화면 배경', 'Start page background')}</span></h2>
      <label class="form-row"><span>${L('배경', 'Background')}</span><select data-bg="kind">${BACKGROUNDS.map((item) => `<option value="${item.id}" ${item.id === current ? 'selected' : ''}>${esc(L(item.ko, item.en))}</option>`).join('')}</select></label>
      <button type="button" class="button" data-action="shuffle-background">${icon('spark')}<span>${L('다른 배경', 'Another background')}</span></button>
      <label class="form-row"><span>${L('속도', 'Speed')}</span><span class="start-speed"><input type="range" min="0" max="100" step="1" value="${speed}" data-bg="speed" title="${esc(L('0%는 멈춤, 100%가 가장 빠름', '0% is still, 100% is the fastest'))}"><output>${speed}%</output></span></label>
      <label class="form-row"><span>${L('투명도', 'Transparency')}</span><span class="start-speed"><input type="range" min="0" max="100" step="5" value="${transparency}" data-bg="transparency" title="${esc(L('0%는 불투명, 높을수록 배경이 옅어집니다', '0% is opaque; higher fades the background'))}"><output>${transparency}%</output></span></label>
      <label class="check">${icon('sun')}<input type="checkbox" data-bg="random" ${settings.backgroundRandom ? 'checked' : ''}>${L('시작할 때 무작위로', 'Random at start')}</label>
      <label class="form-row"><span>${L('자동으로 바꾸기', 'Change automatically')}</span><select data-bg="interval">${BACKGROUND_INTERVALS.map((seconds) => `<option value="${seconds}" ${interval === seconds ? 'selected' : ''}>${intervalLabel(seconds)}</option>`).join('')}</select></label>
    </section>`;
}

function parentOptions(ctx, project) {
  const blocked = new Set([project.id]);
  const walk = (id) => {
    for (const child of ctx.ws.projects || []) {
      if (child.parentId === id && !blocked.has(child.id)) {
        blocked.add(child.id);
        walk(child.id);
      }
    }
  };
  walk(project.id);
  const choices = (ctx.ws.projects || []).filter((item) => !blocked.has(item.id) && (item.id === project.parentId || managesProject(ctx, item)));
  return [`<option value="">${esc(L('없음', 'None'))}</option>`, ...choices.map((item) => `<option value="${esc(item.id)}"${item.id === (project.parentId || '') ? ' selected' : ''}>${esc(item.key)} · ${esc(item.name)}</option>`)].join('');
}

/** The issue's security level: who may see it. Shown once the project has levels; a sub-task shows its parent's. */
function issueSecurity(ctx, project, issue) {
  if (!securityLevels(project).length) return '';
  const label = L('보안 수준', 'Security level');
  if (issue.parentId && !issue.securityLevelId) {
    const inherited = levelOf(project, issue);
    return prop(label, `<span class="muted">${esc(inherited ? `${inherited.name} · ${L('상위 이슈를 따름', 'from the parent')}` : L('없음 · 상위 이슈를 따름', 'None · follows the parent'))}</span>`);
  }
  const choices = levelsFor(ctx.ws, project, issue, ctx.user?.id);
  const own = securityLevels(project).find((level) => level.id === issue.securityLevelId);
  // A level the person may not choose but the issue already has stays listed so the select shows the truth.
  const list = own && !choices.includes(own) ? [own, ...choices] : choices;
  return prop(label, `<select data-issue-security title="${esc(L('이 수준의 사람과 과제 관리자만 이 이슈를 봅니다.', 'Only the level\'s people and the project administrators see this issue.'))}">${options(list, issue.securityLevelId || '', L('없음 — 과제의 모두', 'None — everyone in the project'))}</select>`);
}

/** Who a level lets in, as a short line. */
function levelPeople(ctx, level) {
  const parts = [
    ...(level.roles || []).map((id) => nameOf(ROLES.find((role) => role.id === id) || { name: id })),
    ...(level.teams || []).map((id) => (ctx.ws.teams || []).find((team) => team.id === id)?.name).filter(Boolean),
    ...(level.users || []).map((id) => person(ctx.ws, id)?.name).filter(Boolean),
    level.reporter ? L('보고자', 'Reporter') : '',
    level.assignee ? L('담당자', 'Assignee') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : L('과제 관리자만', 'Project administrators only');
}

function securitySection(ctx, project) {
  const levels = securityLevels(project).map((level) => {
    const count = (project.issues || []).filter((issue) => issue.securityLevelId === level.id).length;
    return `<li class="security-level"><span class="security-level-name">${icon('shield')}<b>${esc(level.name)}</b><small class="muted">${esc(L(`이슈 ${count}개`, `${count} issue${count === 1 ? '' : 's'}`))}</small></span>
      <span class="muted security-level-people">${esc(levelPeople(ctx, level))}</span>
      <span class="security-level-actions"><button type="button" class="icon-button" data-action="edit-security-level" data-id="${esc(level.id)}" title="${esc(L('고치기', 'Edit'))}">${icon('pencil')}</button><button type="button" class="icon-button" data-action="delete-security-level" data-id="${esc(level.id)}" title="${esc(L('삭제', 'Delete'))}">${icon('trash')}</button></span></li>`;
  }).join('');
  return `<section><h2>${icon('shield')}<span>${L('보안 수준', 'Security levels')}</span></h2>
    <p class="muted">${L('이슈에 보안 수준을 주면 그 수준의 사람(역할·팀·사람·보고자·담당자)과 과제 관리자만 그 이슈를 봅니다. 하위 작업은 상위 이슈를 따릅니다.', 'An issue given a security level is seen only by the level\'s people (roles, teams, people, reporter, assignee) and the project administrators. Sub-tasks follow their parent.')}</p>
    <ul class="plain">${levels}</ul><button type="button" class="small-button" data-action="new-security-level">${icon('shield')}<span>${L('보안 수준 추가', 'Add a security level')}</span></button></section>`;
}

function projectConfiguration(ctx, project) {
  const transitions = project.transitions.map((item) => `<li><span>${esc(nameOf(byId(project.statuses, item.from)))} → ${esc(nameOf(byId(project.statuses, item.to)))}</span> <b>${esc(nameOf(item))}</b> <button type="button" class="icon-button" data-action="delete-transition" data-id="${esc(item.id)}">${icon('trash')}</button></li>`).join('');
  const statuses = project.statuses.map((status) => `<li>${badge(nameOf(status), status.color)} <button type="button" class="icon-button" data-action="delete-status" data-id="${esc(status.id)}">${icon('trash')}</button></li>`).join('');
  const rules = project.rules.map((rule) => `<li>${esc(nameOf(rule))} <button type="button" class="icon-button" data-action="delete-rule" data-id="${esc(rule.id)}">${icon('trash')}</button></li>`).join('');
  const fields = project.fields.map((field) => `<li>${esc(nameOf(field))} <small>${esc(field.type)}</small> <button type="button" class="icon-button" data-action="delete-field" data-id="${esc(field.id)}">${icon('trash')}</button></li>`).join('');
  const team = teamOfProject(ctx.ws, project);
  const teamChoices = (ctx.ws.teams || []).map((item) => `<option value="${esc(item.id)}"${item.id === team?.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('');
  return `<section><h2>${icon('folder')}<span>${L('과제', 'Project')}</span></h2>
      <label class="form-row"><span>${icon('tag')}${L('이름', 'Name')}</span><input data-project="name" value="${esc(project.name)}"></label>
      <label class="form-row"><span>${icon('pencil')}${L('설명', 'Description')}</span><textarea data-project="description" rows="3">${esc(project.description || '')}</textarea></label>
      <label class="form-row"><span>${icon('team')}${L('팀', 'Team')}</span><select data-project-team="${esc(project.id)}">${teamChoices}</select></label>
      <label class="form-row"><span>${icon('shield')}${L('책임자', 'Lead')}</span><select data-project="leadId">${userOptions(ctx.ws, project.leadId, '')}</select></label>
      <label class="form-row"><span>${icon('subtask')}${L('상위 과제', 'Parent project')}</span><select data-project="parentId">${parentOptions(ctx, project)}</select></label>
      <label class="form-row"><span>${icon('user')}${L('기본 담당', 'Default assignee')}</span><select data-project="defaultAssignee" title="${esc(L('담당 없이 만든 이슈를 누구에게 줄지 (구성 요소의 자동 담당이 먼저)', 'Who gets an issue made without an assignee (a component\'s automatic lead comes first)'))}"><option value=""${project.defaultAssignee !== 'lead' ? ' selected' : ''}>${esc(L('없음', 'Unassigned'))}</option><option value="lead"${project.defaultAssignee === 'lead' ? ' selected' : ''}>${esc(L('과제 책임자', 'The project lead'))}</option></select></label>
      <label class="check"><input type="checkbox" data-project="allowAnyTransition" ${project.allowAnyTransition !== false ? 'checked' : ''}> ${L('보드에서 어떤 상태로든 옮길 수 있음', 'Cards on the board may move to any status')}</label>
      <div class="page-actions"><button type="button" class="button" data-action="${project.archived ? 'unarchive' : 'archive'}">${icon(project.archived ? 'restore' : 'box')}<span>${project.archived ? L('보관 해제', 'Unarchive') : L('과제 보관', 'Archive project')}</span></button>
      <button type="button" class="button" data-action="project-participants" data-id="${esc(project.id)}">${icon('people')}<span>${L('사람과 권한', 'People & access')}</span></button>
      <button type="button" class="button" data-action="archive-done">${icon('box')}<span>${L('완료한 이슈 보관…', 'Archive finished issues…')}</span></button></div>
    </section>
    <section><h2>${icon('layers')}<span>${L('관리 방법', 'Management methods')}</span></h2><p class="muted">${L('이 과제를 어떻게 진행할지 고릅니다. 고른 방법의 화면만 왼쪽 탐색에 나옵니다.', 'Choose how this project is run. Only the chosen methods appear in the navigation.')}</p>${methodChecks(projectMethods(project), `data-method-project="${esc(project.id)}"`)}</section>
    <section><h2>${icon('workflow')}<span>${L('작업 흐름', 'Workflow')}</span></h2><ul class="plain">${statuses}</ul><button type="button" class="small-button" data-action="new-status">${icon('workflow')}<span>${L('상태 추가', 'Add status')}</span></button><ul class="plain">${transitions}</ul><button type="button" class="small-button" data-action="new-transition">${icon('workflow')}<span>${L('전이 추가', 'Add transition')}</span></button></section>
    <section><h2>${icon('tag')}<span>${L('필드', 'Fields')}</span></h2><ul class="plain">${fields}</ul><button type="button" class="small-button" data-action="new-field">${icon('tag')}<span>${L('필드 추가', 'Add field')}</span></button></section>
    <section><h2>${icon('bolt')}<span>${L('자동화', 'Automation')}</span></h2><ul class="plain">${rules}</ul><button type="button" class="small-button" data-action="new-rule">${icon('bolt')}<span>${L('규칙 추가', 'Add a rule')}</span></button></section>
    ${securitySection(ctx, project)}
    ${screenSection(project)}`;
}

function projectSettings(ctx) {
  const title = L('과제 설정', 'Project settings');
  const missing = need(ctx, title);
  if (missing) return missing;
  if (!managesProject(ctx, ctx.project)) {
    return `<div class="page">${pageHead(title, '', 'project-settings')}<p>${L('권한이 없습니다.', 'You do not have permission.')}</p></div>`;
  }
  const blocks = [
    ['project', L('과제', 'Project')],
    ['methods', L('관리 방법', 'Management methods')],
    ['workflow', L('작업 흐름', 'Workflow')],
    ['fields', L('필드', 'Fields')],
    ['rules', L('자동화', 'Automation')],
    ['security', L('보안 수준', 'Security levels')],
    ['screen', L('만들기 화면', 'Create screen')],
  ];
  const find = screenFind(ctx);
  const html = projectConfiguration(ctx, ctx.project);
  const parts = html.split(/(?=<section>)/);
  const shown = parts.filter((part) => {
    const titleText = part.match(/<h2>(?:<[^>]+>)*([^<]+)/)?.[1] || '';
    if (find.section && !titleText.includes(blocks.find((item) => item[0] === find.section)?.[1] || '')) return false;
    return keepBlock(find.q, part);
  }).join('');
  return `<div class="page settings">${pageHead(title, '', 'project-settings')}${finderBar(ctx, [{ id: 'section', label: L('분류', 'Section'), options: blocks.map(([id, label]) => ({ id, label })) }])}${shown ? `<div class="settings-grid">${shown}</div>` : empty(L('찾는 설정이 없습니다.', 'No setting matches.'))}</div>`;
}

/** How long an account waits after too many failed sign-ins in a row; locked accounts and their release. */
const LOCK_PAGE = 6;
const lockStart = (ctx, count) => Math.min(Math.max(0, Number(ctx.ui.lockPage) || 0), Math.max(0, Math.ceil(count / LOCK_PAGE) - 1)) * LOCK_PAGE;
function lockPager(ctx, count) {
  if (count <= LOCK_PAGE) return '';
  const pages = Math.ceil(count / LOCK_PAGE);
  const page = lockStart(ctx, count) / LOCK_PAGE;
  return `<div class="inline lock-pager"><button type="button" class="icon-button" data-action="lock-page" data-step="-1" ${page ? '' : 'disabled'} aria-label="${esc(L('이전', 'Previous'))}">&lt;</button><span>${page + 1} / ${pages} · ${esc(L(`${count}개 계정`, `${count} accounts`))}</span><button type="button" class="icon-button" data-action="lock-page" data-step="1" ${page + 1 < pages ? '' : 'disabled'} aria-label="${esc(L('다음', 'Next'))}">&gt;</button></div>`;
}

export function signInLockSettings(ctx) {
  const policy = lockPolicy(ctx.ws);
  const lang = getLanguage();
  const admin = isWorkspaceAdmin(ctx.user);
  const off = admin ? '' : 'disabled';
  const custom = Boolean(ctx.ui.lockCustom) || !LOCK_CHOICES.includes(policy.minutes);
  const choices = LOCK_CHOICES.map((minutes) => `<option value="${minutes}" ${!custom && minutes === policy.minutes ? 'selected' : ''}>${esc(formatLockMinutes(minutes, lang))}</option>`).join('')
    + `<option value="custom" ${custom ? 'selected' : ''}>${esc(L('직접 정하기…', 'Custom…'))}</option>`;
  const unit = ctx.ui.lockUnit || (policy.minutes % 1440 === 0 ? 'day' : policy.minutes % 60 === 0 ? 'hour' : 'minute');
  const per = { minute: 1, hour: 60, day: 1440 }[unit] || 1;
  const amount = Math.max(1, Math.round(policy.minutes / per));
  const units = [['minute', L('분', 'minutes')], ['hour', L('시간', 'hours')], ['day', L('일', 'days')]]
    .map(([id, label]) => `<option value="${id}" ${id === unit ? 'selected' : ''}>${esc(label)}</option>`).join('');
  const customRow = custom ? `<div class="form-row"><span>${L('직접 정한 시간', 'Custom wait')}</span><span class="login-lock-custom"><input type="number" data-lock="amount" min="1" step="1" value="${esc(amount)}" ${off}><select data-lock="unit" ${off}>${units}</select></span></div>` : '';
  const now = Date.now();
  const locks = (ctx.ui.signinLocks || []).filter((item) => item.until > now);
  const list = admin
    ? `<h3>${icon('lock')}<span>${L('잠긴 계정', 'Locked accounts')}</span></h3>
      ${ctx.ui.signinLocks == null ? `<p class="muted">${L('"새로 고침"을 누르면 지금 잠긴 계정을 봅니다.', 'Press Refresh to see the accounts locked now.')}</p>`
        : locks.length ? `${lockPager(ctx, locks.length)}<div class="login-lock-list">${locks.slice(lockStart(ctx, locks.length), lockStart(ctx, locks.length) + LOCK_PAGE).map((item) => `<div class="link-row"><b>${esc(item.account)}</b><small>${esc(L(`${formatCountdown(item.until - now, 'ko')} 남음`, `${formatCountdown(item.until - now, 'en')} left`))}</small><button type="button" class="small-button" data-action="release-signin-lock" data-account="${esc(item.account)}">${icon('unlock')}<span>${L('잠금 풀기', 'Unlock')}</span></button></div>`).join('')}</div>`
        : empty(L('잠긴 계정이 없습니다.', 'No account is locked.'))}
      <button type="button" class="button" data-action="refresh-signin-locks">${icon('undo')}<span>${L('새로 고침', 'Refresh')}</span></button>`
    : `<p class="muted">${icon('info')}${L('관리자만 바꿀 수 있습니다.', 'Only an administrator can change this.')}</p>`;
  return `<section class="signin-lock-card"><h2>${icon('lock')}<span>${L('로그인 잠금', 'Sign-in lock')}</span></h2>
    <p class="muted">${esc(L(
      `로그인을 ${LOCK_ATTEMPTS}번 연달아 실패하면 그 계정은 정한 시간 동안 로그인할 수 없습니다. ${formatLockMinutes(LOCK_MIN_MINUTES, 'ko')}보다 짧게 정할 수 없습니다.`,
      `After ${LOCK_ATTEMPTS} failed sign-ins in a row, the account waits this long before it may try again. It cannot be shorter than ${formatLockMinutes(LOCK_MIN_MINUTES, 'en')}.`,
    ))}</p>
    <label class="form-row"><span>${L('기다리는 시간', 'Wait')}</span><select data-lock="choice" ${off}>${choices}</select></label>
    ${customRow}
    <p class="muted">${icon('clock')}<span>${esc(L(`지금 설정: ${formatLockMinutes(policy.minutes, 'ko')}`, `Now: ${formatLockMinutes(policy.minutes, 'en')}`))}</span></p>
    ${list}
  </section>`;
}

/**
 * The settings window: a list of tabs down the left, and the chosen tab's settings beside it — one subject per
 * tab, laid out to fit the window, so there is no scroll bar and nothing is cut off. The company's settings
 * (sign-in lock, database, encryption, schema, mail) are the administrator's tabs.
 */
export const SETTINGS_TABS = [
  { id: 'start', glyph: 'home', ko: '시작 화면', en: 'Start page' },
  { id: 'look', glyph: 'palette', ko: '모양', en: 'Appearance' },
  { id: 'calendar', glyph: 'calendar', ko: '달력', en: 'Calendar' },
  { id: 'computer', glyph: 'play', ko: '이 컴퓨터', en: 'This computer' },
  { id: 'signin', glyph: 'lock', ko: '로그인 잠금', en: 'Sign-in lock', admin: true },
  { id: 'database', glyph: 'database', ko: '데이터베이스', en: 'Database', admin: true },
  { id: 'encryption', glyph: 'key', ko: '저장 데이터 암호화', en: 'Encryption at rest', admin: true },
  { id: 'schema', glyph: 'table', ko: '스키마', en: 'Schema', admin: true },
  { id: 'mail', glyph: 'globe', ko: '메일', en: 'Mail', admin: true },
  { id: 'assistant', glyph: 'sparkles', ko: 'AI 도우미', en: 'AI assistant', admin: true },
];

function settings(ctx) {
  const admin = isWorkspaceAdmin(ctx.user);
  const tabs = SETTINGS_TABS.filter((tab) => admin || !tab.admin);
  const tab = tabs.find((item) => item.id === ctx.ui.settingsTab) || tabs[0];
  const colors = ctx.settings.customTheme ? CUSTOM_KEYS.map((key) => `<label class="form-row"><span>${esc(key)}</span><input type="color" data-custom-color="${esc(key)}" value="${esc(ctx.settings.customTheme[key] || '#888888')}"></label>`).join('') : '';
  const look = `<section><h2>${icon('palette')}<span>${L('모양', 'Appearance')}</span></h2>
      <label class="form-row"><span>${icon('file')}${L('글자 크기', 'Text size')}</span><input data-font="size" type="number" min="12" max="20" value="${esc(ctx.settings.fontSize)}"></label>
      <button type="button" class="button" data-action="edit-custom-theme">${icon('settings')}<span>${L('사용자 정의 테마 설정', 'Custom theme settings')}</span></button>
    </section>${colors ? `<section><h2>${icon('palette')}<span>${L('사용자 정의 색', 'Custom colors')}</span></h2><div class="settings-colors">${colors}</div></section>` : ''}`;
  const body = {
    start: () => startSettings(ctx),
    look: () => look,
    calendar: () => calendarSettings(ctx),
    computer: () => startupOptions(ctx),
    signin: () => signInLockSettings(ctx),
    database: () => databaseConnection(ctx),
    encryption: () => `<section><h2>${icon('key')}<span>${L('저장 데이터 암호화', 'Encryption at rest')}</span></h2><div class="start-grid">${encryptionPanel(ctx)}</div></section>`,
    schema: () => `<section><h2>${icon('table')}<span>${L('스키마', 'Schema')}</span></h2>${schemaPanel(ctx)}</section>`,
    mail: () => mailSettings(ctx),
    assistant: () => assistantSettings(ctx),
  }[tab.id]();
  const list = tabs.map((item) => `<button type="button" class="settings-tab${item.id === tab.id ? ' active' : ''}" data-action="settings-tab" data-id="${item.id}" role="tab" aria-selected="${item.id === tab.id ? 'true' : 'false'}">${icon(item.glyph)}<span>${esc(L(item.ko, item.en))}</span>${item.admin ? `<small class="settings-tab-admin" title="${esc(L('관리자 설정', 'Administrator setting'))}">${icon('shield')}</small>` : ''}</button>`).join('');
  const role = admin
    ? `<span class="settings-role admin">${icon('shield')}<span>${L('관리자 설정', 'Administrator settings')}</span></span>`
    : `<span class="settings-role">${icon('user')}<span>${L('내 설정', 'My settings')}</span></span>`;
  const note = admin ? '' : `<p class="muted settings-admin-note">${icon('lock')}<span>${L('로그인 잠금, 데이터베이스, 메일 설정은 관리자로 로그인해야 보입니다.', 'Sign-in lock, database and mail settings show when you sign in as the administrator.')}</span></p>`;
  return `<div class="settings-window-page">
    <aside class="settings-side">
      <h1 class="settings-title">${icon('settings')}<span>${L('설정', 'Settings')}</span></h1>
      ${role}
      <nav class="settings-tabs" role="tablist" aria-orientation="vertical">${list}</nav>
      ${note}
    </aside>
    <div class="settings-pane settings-${tab.id}" role="tabpanel">${body}</div>
  </div>`;
}

function help(ctx) {
  const find = screenFind(ctx);
  const open = (id, glyph, ko, en, tipKo, tipEn) => {
    const html = `<button type="button" class="button" data-action="open-guide" data-id="${id}">${icon(glyph)}<span>${L(ko, en)}</span></button><p class="muted">${L(tipKo, tipEn)}</p>`;
    if (find.kind && find.kind !== id) return '';
    return keepBlock(find.q, html);
  };
  return `<div class="page help-page">${pageHead(L('도움말', 'Help'), '', 'help')}
    ${finderBar(ctx, [{ id: 'kind', label: L('문서', 'Document'), options: [{ id: 'guide', label: L('사용 설명서', "User's guide") }, { id: 'tutorial', label: L('튜토리얼', 'Tutorial') }] }])}
    <p>${L('사용 설명서와 튜토리얼 문서는 각각 별도의 창에서 열립니다.', 'The user guide and the tutorial document each open in their own window.')}</p>
    <div class="doc-launch">
      ${open('guide', 'book', '사용 설명서', "User's Guide", '메뉴, 이슈, 계획, 문서를 설명합니다.', 'Menus, issues, planning and documents.')}
      ${open('tutorial', 'play', '튜토리얼 문서', 'Tutorial document', '각 단계를 그 화면과 함께 봅니다.', 'Every step with its screen.')}
    </div>
  </div>`;
}

/** What an issue is waiting for (open issues that block it) and what waits for it. */
function blockedBanner(ctx, current) {
  const waits = blockersOf(ctx.project, current).open;
  if (!waits.length) return '';
  const links = waits.map((other) => `<button type="button" class="key" data-action="open-issue" data-id="${esc(other.id)}">${esc(other.key)}</button> ${esc(other.summary)}`).join(', ');
  return `<p class="banner bad blocked-banner">${icon('lock')}<span>${L('먼저 끝나야 할 이슈', 'Waiting for')}: ${links}</span></p>`;
}

function issue(ctx) {
  const current = findIssue(ctx.project, ctx.ui.issueId);
  if (!current) return `<div class="page">${empty(L('이슈를 고르세요.', 'Choose an issue.'))}</div>`;
  const tabs = [['details', 'book', L('설명과 의견', 'Description & comments')], ['work', 'clock', L('작업 기록', 'Work log')], ['history', 'list', L('기록', 'History')], ['links', 'link', L('연결', 'Links')]];
  const children = ctx.project.issues.filter((item) => (item.parentId === current.id || (current.typeId === 'epic' && item.epicId === current.id && item.id !== current.id)) && issueVisible(ctx, item));
  const issueRef = { kind: 'issue', projectId: ctx.project.id, id: current.id };
  return `<div class="page issue"${mayAttach(ctx.ws, issueRef, ctx.user?.id) ? ` data-file-drop="${esc(refText(issueRef))}"` : ''}>
    <div class="issue-title">${typeBadge(ctx.project, current.typeId)}<span class="key">${esc(current.key)}</span>${starButton(ctx, 'issue', current.id)}${current.flagged ? `<span class="flag-badge">${icon('alert')}${L('막힘', 'Flagged')}</span>` : ''}</div>
    ${current.archived ? `<p class="banner archived-banner">${icon('box')}<span>${esc(L(`보관한 이슈입니다 (${formatWhen(current.archivedAt)}). 보드와 목록에 나오지 않습니다.`, `This issue is archived (${formatWhen(current.archivedAt)}); boards and lists leave it out.`))}</span>${allowed(ctx.ws, ctx.project, ctx.user?.id, 'admin') || isWorkspaceAdmin(ctx.user) ? `<button type="button" class="small-button" data-action="restore-issue" data-id="${esc(current.id)}">${icon('restore')}<span>${L('되살리기', 'Restore')}</span></button>` : ''}</p>` : ''}
    <input class="summary-input" data-field="summary" data-live value="${esc(current.summary)}">
    ${blockedBanner(ctx, current)}
    <div class="tabs item-tabs">${tabs.map(([id, glyph, label]) => `<button type="button" class="tab${(ctx.ui.issueTab === 'comments' ? 'details' : ctx.ui.issueTab) === id ? ' active' : ''}" data-action="issue-tab" data-id="${id}">${icon(glyph)}<span>${label}</span></button>`).join('')}${itemActions({ action: 'save-issue', attrs: `data-id="${esc(current.id)}"` }, { action: 'close-issue', attrs: `data-id="${esc(current.id)}"` })}</div>
    ${ctx.ui.issueTab === 'work' || ctx.ui.issueTab === 'history' || ctx.ui.issueTab === 'links' ? finderBar(ctx) : ''}
    ${issueTab(ctx, current)}
    ${approvalBlock(ctx, current)}
    ${children.length ? `<h3>${current.typeId === 'epic' ? L('안의 이슈', 'Issues inside') : L('하위 작업', 'Sub-tasks')}</h3>${issueLines(ctx, children)}` : ''}
    ${current.typeId !== 'subtask' && current.typeId !== 'epic' ? `<button type="button" class="small-button" data-action="create-subtask">${icon('subtask')}<span>${L('하위 작업', 'Sub-task')}</span></button>` : ''}
  </div>`;
}

function issueTab(ctx, issue) {
  if (ctx.ui.issueTab === 'work') {
    const list = issue.worklogs.filter((log) => matchesText(screenFind(ctx).q, log.comment, person(ctx.ws, log.authorId)?.name, dur(log.minutes))).map((log) => `<div class="link-row"><span>${esc(dur(log.minutes))} · ${esc(person(ctx.ws, log.authorId)?.name || '')}</span><span>${esc(log.comment || '')}</span><small class="muted">${esc(formatWhen(log.started))}</small>${log.authorId === ctx.user?.id || allowed(ctx.ws, ctx.project, ctx.user?.id, 'delete') ? `<button type="button" class="icon-button" data-action="edit-worklog" data-id="${esc(log.id)}" title="${esc(L('작업 기록 고치기', 'Edit the work log'))}" aria-label="${esc(L('작업 기록 고치기', 'Edit the work log'))}">${icon('pencil')}</button>` : ''}<button type="button" class="icon-button" data-action="delete-worklog" data-id="${esc(log.id)}">${icon('trash')}</button></div>`).join('');
    return `${list}<div class="inline"><input id="work-minutes" placeholder="1h 30m"><input id="work-note" placeholder="${esc(L('메모', 'Note'))}"><button type="button" class="button" data-action="add-worklog">${icon('clock')}<span>${L('기록', 'Log')}</span></button></div>`;
  }
  if (ctx.ui.issueTab === 'history') {
    return issue.history.slice().reverse().filter((entry) => matchesText(screenFind(ctx).q, historyText(ctx, entry), entry.field)).map((entry) => `<div class="link-row"><span>${esc(historyText(ctx, entry))}</span><small>${esc(formatWhen(entry.at))}</small></div>`).join('') || empty(L('기록이 없습니다.', 'There is no history.'));
  }
  if (ctx.ui.issueTab === 'links') {
    const list = (issue.links || []).filter((link) => {
      const other = findIssue(ctx.project, link.otherId);
      return matchesText(screenFind(ctx).q, link.type, other?.key, other?.summary);
    }).map((link) => {
      const type = LINK_TYPES.find((item) => item.id === link.type);
      const other = findIssue(ctx.project, link.otherId);
      const label = link.direction === 'out' ? nameOf(type) : (ctx.settings.language === 'en' ? type?.inverseEn : type?.inverseKo);
      return `<div class="link-row"><span>${esc(label || link.type)}</span><button type="button" class="key" data-action="open-issue" data-id="${esc(other?.id || '')}">${icon('link')}${esc(other?.key || '')}</button><span>${esc(other?.summary || '')}</span><button type="button" class="icon-button" data-action="remove-link" data-id="${esc(link.id)}">${icon('trash')}</button></div>`;
    }).join('');
    // Web addresses the issue points to: a design, a log, a ticket in another system.
    const edit = allowed(ctx.ws, ctx.project, ctx.user?.id, 'edit');
    const web = (issue.webLinks || []).filter((link) => matchesText(screenFind(ctx).q, link.url, link.title)).map((link) => `<div class="link-row web-link"><span>${icon('globe')}</span><a href="${esc(link.url)}" data-external="${esc(link.url)}" rel="noopener noreferrer">${esc(link.title || link.url)}</a><small class="muted">${esc(link.title ? link.url : '')}</small>${edit ? `<button type="button" class="icon-button" data-action="remove-web-link" data-id="${esc(link.id)}" title="${esc(L('웹 링크 빼기', 'Remove the web link'))}" aria-label="${esc(L('웹 링크 빼기', 'Remove the web link'))}">${icon('trash')}</button>` : ''}</div>`).join('');
    const webAdd = edit ? `<div class="inline web-link-add"><input id="web-link-url" type="url" placeholder="https://" aria-label="${esc(L('웹 주소', 'Web address'))}"><input id="web-link-title" placeholder="${esc(L('이름 (선택)', 'Name (optional)'))}" aria-label="${esc(L('이름', 'Name'))}"><button type="button" class="button" data-action="add-web-link">${icon('globe')}<span>${L('웹 링크', 'Web link')}</span></button></div>` : '';
    return `${list}<div class="inline"><select id="link-type">${options(LINK_TYPES, 'relates')}</select><input id="link-key" placeholder="SHOP-1"><button type="button" class="button" data-action="add-link">${icon('link')}<span>${L('연결', 'Link')}</span></button></div>
      <h4 class="web-links-head">${icon('globe')}<span>${L('웹 링크', 'Web links')}</span><span class="chip">${(issue.webLinks || []).length}</span></h4>${web || `<p class="muted">${L('웹 링크가 없습니다.', 'No web links.')}</p>`}${webAdd}`;
  }
  return `${qualityBlock(ctx, issue)}<div class="desc-tools"><button type="button" class="small-button" data-action="toggle-preview">${icon(ctx.ui.preview ? 'pencil' : 'eye')}<span>${ctx.ui.preview ? L('편집', 'Edit') : L('미리 보기', 'Preview')}</span></button></div>
    ${ctx.ui.preview ? `<article class="md">${renderMarkdown(issue.description || '')}</article>` : `<textarea data-field="description" data-live rows="12">${esc(issue.description || '')}</textarea>`}
    ${issueComments(ctx, issue)}`;
}

/**
 * The issue's comments under its description: each comment with its replies indented under it (a reply can be
 * answered again), Reply opens a box right under that comment, and a box at the end adds a new comment.
 */
function issueComments(ctx, issue) {
  const comments = issue.comments || [];
  const ids = new Set(comments.map((item) => item.id));
  const childrenOf = (id) => comments.filter((item) => (id ? item.parentId === id : !item.parentId || !ids.has(item.parentId)));
  const q = screenFind(ctx).q;
  const matches = (comment) => matchesText(q, comment.body, person(ctx.ws, comment.authorId)?.name)
    || childrenOf(comment.id).some(matches);
  const may = (action) => allowed(ctx.ws, ctx.project, ctx.user?.id, action);
  const one = (comment, depth) => {
    const who = person(ctx.ws, comment.authorId);
    const replying = ctx.ui.issueReplyTo === comment.id;
    const remove = comment.authorId === ctx.user?.id || may('delete')
      ? `<button type="button" class="icon-button" data-action="delete-comment" data-id="${esc(comment.id)}" title="${esc(L('의견 지우기 (답글도 함께)', 'Delete the comment (and its replies)'))}" aria-label="${esc(L('의견 지우기', 'Delete the comment'))}">${icon('trash')}</button>` : '';
    const reply = may('comment') ? `<button type="button" class="small-button" data-action="reply-issue-comment" data-id="${esc(comment.id)}">${icon('comment')}<span>${L('답글', 'Reply')}</span></button>` : '';
    const box = replying ? `<div class="comment-reply-box"><textarea id="issue-reply-body" rows="2" placeholder="${esc(L(`${who?.name || ''} 님께 답글 · Ctrl+Enter로 등록`, `Reply to ${who?.name || ''} · Ctrl+Enter to add`))}"></textarea><div class="inline"><button type="button" class="button primary" data-action="add-issue-reply" data-id="${esc(comment.id)}">${icon('comment')}<span>${L('답글 등록', 'Add the reply')}</span></button><button type="button" class="button" data-action="cancel-issue-reply">${icon('close')}<span>${L('취소', 'Cancel')}</span></button></div></div>` : '';
    const replies = childrenOf(comment.id).filter(matches).map((child) => one(child, depth + 1)).join('');
    const ref = { kind: 'comment', projectId: ctx.project.id, id: comment.id, issueId: issue.id };
    const drop = mayAttach(ctx.ws, ref, ctx.user?.id) ? ` data-file-drop="${esc(refText(ref))}"` : '';
    const files = (comment.attachments || []).length ? filesBox(ctx, ref, { button: false }) : '';
    return `<article class="comment${depth ? ' reply' : ''}" data-comment="${esc(comment.id)}" style="--depth:${Math.min(depth, 4)}"${drop}><header>${avatar(who)}<b>${esc(who?.name || '')}</b><small>${esc(formatWhen(comment.created))}</small><span class="grow"></span>${reply}${fileButton(ctx, ref, { label: false })}${remove}</header><div class="md">${renderMarkdown(comment.body)}</div>${reactionBar(ctx, comment, 'issue', may('comment'))}${files}${box}${replies ? `<div class="comment-replies">${replies}</div>` : ''}</article>`;
  };
  const list = childrenOf('').filter(matches).map((comment) => one(comment, 0)).join('');
  const add = may('comment') ? `<div class="comment-new"><textarea id="comment-body" rows="3" placeholder="${esc(L('의견을 적습니다. @이름으로 알리고, Ctrl+Enter로 등록합니다.', 'Write a comment. @name notifies that person; Ctrl+Enter adds it.'))}"></textarea><button type="button" class="button" data-action="add-comment">${icon('comment')}<span>${L('의견 등록', 'Add the comment')}</span></button></div>` : '';
  return `<section class="issue-comments" id="issue-comments"><h3>${icon('comment')}<span>${L('의견', 'Comments')}</span><span class="chip">${comments.length}</span></h3>${list || `<p class="muted">${L('아직 의견이 없습니다.', 'No comments yet.')}</p>`}${add}</section>`;
}

export function renderRight(ctx) {
  if (!showRight(ctx)) return '';
  let glyph = 'issues';
  let title = L('이슈', 'Issue');
  const issueBox = () => foldBox(ctx, 'side', 'issue-preview', `${icon('issues')}<span>${L('고른 이슈', 'Chosen issue')}</span>`, preview(ctx));
  const plain = (body) => `<section class="nav-sect plain"><div class="nav-sect-body">${body}</div></section>`;
  let inner = ctx.ui.view === 'knowledge' ? '' : plain(preview(ctx));
  if (ctx.ui.view === 'knowledge') {
    const page = openPageOf(ctx);
    glyph = page ? 'info' : 'layers';
    title = page ? L('페이지 정보', 'Page details') : L('작업 공간 속성', 'Workspace properties');
    inner = page ? pageInfoPanel(ctx) : spaceInfoPanel(ctx);
  } else if (ctx.ui.view === 'backlog') {
    glyph = 'epic';
    title = L('에픽', 'Epics');
    const epics = ctx.project.issues.filter((issue) => issue.typeId === 'epic');
    const epicList = `<button type="button" class="nav-button${ctx.ui.epicId ? '' : ' active'}" data-action="epic-filter" data-id="">${icon('epic')}<span>${L('모든 에픽', 'All epics')}</span></button>${epics.map((epic) => `<button type="button" class="nav-button${ctx.ui.epicId === epic.id ? ' active' : ''}" data-action="epic-filter" data-id="${esc(epic.id)}">${icon('epic')}<span>${esc(epic.summary)}</span></button>`).join('')}`;
    inner = `${plain(epicList)}${issueBox()}`;
  } else if (ctx.ui.view === 'issue') {
    glyph = 'list';
    title = L('세부 사항', 'Details');
    inner = fields(ctx);
  } else if (ctx.ui.view === 'documents') {
    glyph = 'file';
    title = L('문서', 'Document');
    inner = documentPreview(ctx);
  } else if (ctx.ui.view === 'audit') {
    glyph = 'info';
    title = L('기록 내용', 'Entry');
    inner = auditDetail(ctx);
  }
  return panelFrame(ctx.settings.showRightPanel !== false, 'right', glyph, title, `<div class="side">${inner}</div>`);
}

function preview(ctx) {
  const issue = findIssue(ctx.project, ctx.ui.issueId);
  if (!issue) return empty(L('이슈를 고르면 여기에 나옵니다.', 'Choose an issue to see it here.'));
  const moves = movesFrom(ctx.project, issue.statusId).map((move) => `<button type="button" class="small-button" data-action="transition" data-to="${esc(move.to)}">${icon('workflow')}<span>${esc(nameOf(move))}</span></button>`).join('');
  return `<div class="preview">${typeBadge(ctx.project, issue.typeId)}<button type="button" class="key" data-action="open-issue" data-id="${esc(issue.id)}">${esc(issue.key)}</button><p>${esc(issue.summary)}</p><div class="wrap">${moves}</div></div>`;
}

function fields(ctx) {
  const issue = findIssue(ctx.project, ctx.ui.issueId);
  if (!issue) return empty(L('이슈를 고르세요.', 'Choose an issue.'));
  const project = ctx.project;
  const sla = slaState(project, issue, ctx.now);
  const moves = movesFrom(project, issue.statusId).map((move) => `<button type="button" class="small-button" data-action="transition" data-to="${esc(move.to)}">${icon('workflow')}<span>${esc(nameOf(move))}</span></button>`).join('');
  const checks = (list, key) => list.map((item) => `<label class="check"><input type="checkbox" data-multi="${key}" value="${esc(item.id)}" ${(issue[key] || []).includes(item.id) ? 'checked' : ''}>${esc(item.name || nameOf(item))}</label>`).join('');
  const custom = project.fields.map((field) => {
    const value = issue.fields?.[field.id] ?? '';
    let control = `<input data-custom="${esc(field.id)}" value="${esc(value)}">`;
    if (field.type === 'number') control = `<input data-custom="${esc(field.id)}" data-parse="number" value="${esc(value)}">`;
    if (field.type === 'date') control = `<input type="date" data-custom="${esc(field.id)}" data-parse="date" value="${esc(String(value).slice(0, 10))}">`;
    if (field.type === 'user') control = `<select data-custom="${esc(field.id)}">${userOptions(ctx.ws, value, L('없음', 'None'))}</select>`;
    if (field.type === 'select') control = `<select data-custom="${esc(field.id)}">${options((field.options || []).map((option) => ({ id: option, name: option })), value, L('없음', 'None'))}</select>`;
    return prop(nameOf(field), control);
  }).join('');
  const watching = (issue.watchers || []).includes(ctx.user?.id);
  const box = (id, glyph, title, body, count = null) => foldBox(ctx, 'side', id, `${icon(glyph)}<span>${title}</span>${count != null ? `<small class="nav-count">${count}</small>` : ''}`, body);
  return `<div class="props">${box('issue-main', 'workflow', L('상태와 담당', 'Status and people'), `
    ${sla ? `<p class="banner${sla.breached && byId(project.statuses, issue.statusId)?.category !== 'done' ? ' bad' : ''}">${L('기한', 'Limit')} ${esc(formatWhen(new Date(sla.due).toISOString()))} · ${sla.hours}h</p>` : ''}
    <div class="wrap">${moves}</div>
    ${prop(L('상태', 'Status'), `<select data-field="statusId">${options(project.statuses, issue.statusId)}</select>`)}
    ${prop(L('해결', 'Resolution'), `<select data-field="resolutionId">${options(project.resolutions, issue.resolutionId, L('없음', 'None'))}</select>`)}
    ${prop(L('우선순위', 'Priority'), `<select data-field="priorityId">${options(project.priorities, issue.priorityId)}</select>`)}
    ${prop(L('담당', 'Assignee'), `<select data-field="assigneeId">${userOptions(ctx.ws, issue.assigneeId)}</select>`)}
    ${prop(L('보고자', 'Reporter'), `<select data-field="reporterId">${userOptions(ctx.ws, issue.reporterId, '')}</select>`)}
    ${issueSecurity(ctx, project, issue)}`)}
    ${box('issue-plan', 'backlog', L('계획', 'Planning'), `
    ${prop(L('에픽', 'Epic'), `<select data-field="epicId">${options(project.issues.filter((item) => item.typeId === 'epic'), issue.epicId, L('없음', 'None'))}</select>`)}
    ${prop(L('스프린트', 'Sprint'), `<select data-field="sprintId">${options(project.sprints.filter((sprint) => sprint.state !== 'closed' || sprint.id === issue.sprintId), issue.sprintId, L('없음', 'None'))}</select>`)}
    ${prop(L('포인트', 'Points'), `<input data-field="storyPoints" data-parse="number" value="${issue.storyPoints ?? ''}">`)}
    ${prop(L('추정', 'Estimate'), `<input data-field="originalEstimate" data-parse="duration" value="${esc(dur(issue.originalEstimate))}">`)}
    ${prop(L('남음', 'Remaining'), `<input data-field="remainingEstimate" data-parse="duration" value="${esc(dur(issue.remainingEstimate))}">`)}
    ${prop(L('기록', 'Logged'), `<span>${esc(dur(issue.timeSpent))}</span>`)}`)}
    ${box('issue-dates', 'calendar', L('날짜와 라벨', 'Dates and labels'), `
    ${prop(L('시작', 'Start'), `<input type="date" data-field="start" data-parse="date" value="${esc(dateInputValue(issue.start))}">`)}
    ${prop(L('기한', 'Due'), `<input type="date" data-field="due" data-parse="date" value="${esc(dateInputValue(issue.due))}">`)}
    ${prop(L('라벨', 'Labels'), `<input data-field="labels" data-parse="labels" value="${esc((issue.labels || []).join(', '))}">`)}
    ${prop(L('환경', 'Environment'), `<input data-field="environment" data-live value="${esc(issue.environment || '')}">`)}`)}
    ${box('issue-components', 'component', L('구성 요소', 'Components'), `<div class="checks">${checks(project.components, 'componentIds') || `<p class="muted">${L('구성 요소가 없습니다.', 'There are no components.')}</p>`}</div>`, (issue.componentIds || []).length)}
    ${box('issue-versions', 'release', L('수정 버전', 'Fix versions'), `<div class="checks">${checks(project.versions, 'fixVersionIds') || `<p class="muted">${L('버전이 없습니다.', 'There are no versions.')}</p>`}</div>`, (issue.fixVersionIds || []).length)}
    ${custom ? box('issue-fields', 'tag', L('사용자 정의 필드', 'Custom fields'), custom) : ''}
    ${box('issue-watchers', 'eye', L('관찰', 'Watchers'), `<div class="avatars">${(issue.watchers || []).map((id) => avatar(person(ctx.ws, id))).join('')}</div>
    <button type="button" class="small-button" data-action="toggle-watch">${icon('eye')}<span>${watching ? L('관찰 그만', 'Stop watching') : L('관찰', 'Watch')}</span></button>`, (issue.watchers || []).length)}
    ${box('issue-votes', 'flag', L('투표', 'Votes'), `<p class="muted">${esc(L(`${(issue.votes || []).length}표`, `${(issue.votes || []).length} vote${(issue.votes || []).length === 1 ? '' : 's'}`))}</p>
    <button type="button" class="small-button" data-action="toggle-vote" ${issue.reporterId === ctx.user?.id ? `disabled title="${esc(L('자기가 보고한 이슈에는 투표할 수 없습니다.', 'You cannot vote for an issue you reported.'))}"` : ''}>${icon('flag')}<span>${(issue.votes || []).includes(ctx.user?.id) ? L('투표 취소', 'Remove vote') : L('투표', 'Vote')}</span></button>`, (issue.votes || []).length)}
    ${box('issue-files', 'paperclip', L('첨부', 'Attachments'), filesBox(ctx, { kind: 'issue', projectId: project.id, id: issue.id }), (issue.attachments || []).length)}
    ${box('issue-docs', 'file', L('문서', 'Documents'), issueDocList(ctx, issue), (issue.docLinks || []).length)}
    ${box('issue-actions', 'settings', L('이슈 작업', 'Issue actions'), `<div class="page-actions">${(isWorkspaceAdmin(ctx.user) || allowed(ctx.ws, project, ctx.user?.id, 'admin')) && !issue.parentId ? `<button type="button" class="button" data-action="${issue.archived ? 'restore-issue' : 'archive-issue'}" data-id="${esc(issue.id)}">${icon(issue.archived ? 'restore' : 'box')}<span>${issue.archived ? L('되살리기', 'Restore') : L('보관', 'Archive')}</span></button>` : ''}<button type="button" class="button" data-action="toggle-flag">${icon('alert')}<span>${issue.flagged ? L('막힘 표시 떼기', 'Remove the flag') : L('막힘 표시', 'Flag as held up')}</span></button>${issue.typeId !== 'subtask' ? `<button type="button" class="button" data-action="move-issue">${icon('move')}<span>${L('다른 과제로 옮기기', 'Move to another project')}</span></button>` : ''}<button type="button" class="button" data-action="clone-issue">${icon('copy')}<span>${L('복제', 'Clone')}</span></button><button type="button" class="button danger" data-action="delete-issue">${icon('trash')}<span>${L('삭제', 'Delete')}</span></button></div>`)}
  </div>`;
}

function prop(label, control) {
  return `<label class="prop"><span>${label}</span>${control}</label>`;
}

function feed(ctx, count) {
  const find = screenFind(ctx);
  return (ctx.project?.activity || []).filter((item) => {
    const issue = findIssue(ctx.project, item.issueId);
    if (issue && !issueVisible(ctx, issue)) return false;
    return matchesText(find.q, activityText(ctx, item), item.issueKey);
  }).slice(0, count).map((item) => `<button type="button" class="link-row" data-action="open-issue" data-id="${esc(item.issueId || '')}">${icon('clock')}<span>${esc(activityText(ctx, item))}</span><small>${esc(formatWhen(item.at))}</small></button>`).join('') || empty(L('활동이 없습니다.', 'There is no activity.'));
}

/** The icon of a company inbox notice. */
export function inboxGlyph(item) {
  return { mention: 'user', filter: 'filter', 'due-soon': 'clock', overdue: 'alert', automation: 'bolt' }[item?.kind] || 'book';
}

export function activityText(ctx, item) {
  const who = person(ctx.ws, item.actorId)?.name || '';
  const key = item.issueKey || (ctx.project ? findIssue(ctx.project, item.issueId)?.key : '') || '';
  if (item.kind === 'created') return L(`${who} 님이 ${key} 을(를) 만들었습니다`, `${who} created ${key}`);
  if (item.kind === 'comment') return L(`${who} 님이 ${key} 에 의견을 남겼습니다`, `${who} commented on ${key}`);
  if (item.kind === 'transition') return L(`${who} 님이 ${key} 의 상태를 바꿨습니다`, `${who} moved ${key}`);
  if (item.kind === 'assign') return L(`${who} 님이 ${key} 의 담당을 바꿨습니다`, `${who} assigned ${key}`);
  if (item.kind === 'worklog') return L(`${who} 님이 ${key} 에 시간을 기록했습니다`, `${who} logged time on ${key}`);
  if (item.kind === 'sprint') return item.state === 'active' ? L(`${who} 님이 스프린트를 시작했습니다`, `${who} started a sprint`) : L(`${who} 님이 스프린트를 완료했습니다`, `${who} completed a sprint`);
  if (item.kind === 'release') return L(`${who} 님이 버전을 출시했습니다`, `${who} released a version`);
  if (item.kind === 'delete') return L(`${who} 님이 ${key} 을(를) 지웠습니다`, `${who} deleted ${key}`);
  if (item.kind === 'link') return L(`${who} 님이 ${key} 을(를) 연결했습니다`, `${who} linked ${key}`);
  if (item.kind === 'page') return L(`${who} 님이 「${key}」 페이지를 고쳤습니다`, `${who} updated the page ${key}`);
  if (item.kind === 'mention') return item.where === 'comment'
    ? L(`${who} 님이 「${key}」 페이지의 댓글에서 회원님을 언급했습니다`, `${who} mentioned you in a comment on ${key}`)
    : L(`${who} 님이 「${key}」 페이지에서 회원님을 언급했습니다`, `${who} mentioned you on the page ${key}`);
  if (item.kind === 'page-new') return L(`${who} 님이 「${key}」 페이지를 새로 만들었습니다`, `${who} created the page ${key}`);
  if (item.kind === 'page-comment') return L(`${who} 님이 「${key}」 페이지에 의견을 남겼습니다`, `${who} commented on the page ${key}`);
  if (item.kind === 'document') return L(`${who} 님이 「${key}」 문서를 고쳤습니다`, `${who} updated the document ${key}`);
  if (item.kind === 'due-soon') return L(`${key} 「${item.summary || ''}」 기한이 다가옵니다 (${item.due})`, `${key} "${item.summary || ''}" is due soon (${item.due})`);
  if (item.kind === 'overdue') return L(`${key} 「${item.summary || ''}」 기한이 지났습니다 (${item.due})`, `${key} "${item.summary || ''}" is overdue (${item.due})`);
  if (item.kind === 'automation') {
    const by = person(ctx.ws, item.by)?.name || '';
    const what = item.text || L(`항목 「${item.summary || ''}」`, `record "${item.summary || ''}"`);
    return L(`「${key}」 자동화${by ? ` (${by})` : ''}: ${what}`, `${key} automation${by ? ` (${by})` : ''}: ${what}`);
  }
  if (item.kind === 'filter') {
    const count = Number(item.count) || 0;
    const keys = (item.keys || []).slice(0, 5).join(', ');
    return L(`필터 「${key}」: 이슈 ${count}개${keys ? ` — ${keys}${count > 5 ? ' …' : ''}` : ''}`, `Filter ${key}: ${count} issue${count === 1 ? '' : 's'}${keys ? ` — ${keys}${count > 5 ? ' …' : ''}` : ''}`);
  }
  return L(`${who} 님이 ${key} 을(를) 고쳤습니다`, `${who} updated ${key}`);
}

function historyText(ctx, entry) {
  const who = person(ctx.ws, entry.actorId)?.name || '';
  const show = (value) => {
    if (Array.isArray(value)) return value.join(', ');
    if (value && typeof value === 'object') return JSON.stringify(value);
    return value || L('없음', 'empty');
  };
  return L(`${who} · ${entry.field}: ${show(entry.from)} → ${show(entry.to)}`, `${who} · ${entry.field}: ${show(entry.from)} → ${show(entry.to)}`);
}
