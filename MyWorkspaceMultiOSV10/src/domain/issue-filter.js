// Issue filters: the issue list, saved filters, queues, page lists and subscriptions pick issues with a set of
// ready-made conditions instead of a typed language. A filter is a plain object:
//
//   { text: 'payment', type: ['bug'], state: ['open'], assignee: ['me'], sort: { field: 'updated', dir: 'desc' } }
//
// Every condition is a list of wanted values (any one matches); all conditions must hold. The choices a person is
// offered come from what the project's issues actually hold (filterOptions), so nothing has to be learned or typed.

import { isDoneStatus, slaState } from './reports.js';
import { levelOf, securityLevels } from './security.js';
import { isTeamMember } from './teams.js';
import { COVERAGE, latestResults, REQ_CATEGORIES, RESULTS, TEST_LEVELS, traceOf, VERIFY_METHODS } from './requirements.js';

const DAY = 86400000;

const named = (list, id) => (list || []).find((item) => item.id === id) || null;
const names = (item) => [item?.ko, item?.en, item?.name].filter(Boolean);
const userOf = (ws, id) => (ws.users || []).find((user) => user.id === id) || null;
const person = (ws, id) => { const user = userOf(ws, id); return { id, names: [user?.name, user?.email, user?.login].filter(Boolean) }; };
const startOfDay = (time) => { const date = new Date(time); date.setHours(0, 0, 0, 0); return date.getTime(); };

const RANGE_PAST = [
  { id: 'today', ko: '오늘', en: 'Today', days: 0 },
  { id: '7d', ko: '최근 7일', en: 'Last 7 days', days: 7 },
  { id: '30d', ko: '최근 30일', en: 'Last 30 days', days: 30 },
  { id: '90d', ko: '최근 90일', en: 'Last 90 days', days: 90 },
];
const DUE_CHOICES = [
  { id: 'overdue', ko: '기한 지남', en: 'Overdue' },
  { id: 'today', ko: '오늘까지', en: 'Due today' },
  { id: '7d', ko: '7일 안', en: 'Within 7 days' },
  { id: '30d', ko: '30일 안', en: 'Within 30 days' },
  { id: 'none', ko: '기한 없음', en: 'No due date' },
];
const YES_NO = [{ id: 'yes', ko: '예', en: 'Yes' }, { id: 'no', ko: '아니요', en: 'No' }];

function within(time, range, now) {
  if (!Number.isFinite(time)) return false;
  const choice = RANGE_PAST.find((item) => item.id === range);
  if (!choice) return false;
  return time >= startOfDay(now) - choice.days * DAY;
}

function dueMatches(issue, project, wanted, now) {
  const due = issue.due ? Date.parse(issue.due) : NaN;
  const today = startOfDay(now);
  if (wanted === 'none') return !issue.due;
  if (!Number.isFinite(due)) return false;
  const done = isDoneStatus(project, issue.statusId);
  if (wanted === 'overdue') return !done && due < today;
  if (wanted === 'today') return due < today + DAY;
  if (wanted === '7d') return due < today + 8 * DAY;
  if (wanted === '30d') return due < today + 31 * DAY;
  return false;
}

function results(env) {
  if (!env.results) env.results = latestResults(env.project);
  return env.results;
}

/**
 * The conditions, in the order the filter bar shows them. A list condition says, for an issue, which values it
 * holds (values) and offers those found in the issues; a choice condition has fixed choices and a test (test).
 * `main` conditions are always in the bar; the others appear under "More".
 */
export const FILTER_FIELDS = [
  { id: 'type', ko: '유형', en: 'Type', main: true,
    values: (issue, env) => [{ id: issue.typeId, names: names(named(env.project.issueTypes, issue.typeId)) }],
    order: (env) => (env.project.issueTypes || []).map((item) => item.id),
    label: (id, env) => named(env.project.issueTypes, id) },
  { id: 'state', ko: '진행', en: 'Progress', main: true, choices: [{ id: 'open', ko: '끝나지 않음', en: 'Not done' }, { id: 'done', ko: '끝남', en: 'Done' }],
    test: (issue, wanted, env) => (wanted === 'done') === isDoneStatus(env.project, issue.statusId) },
  { id: 'status', ko: '상태', en: 'Status', main: true,
    values: (issue, env) => [{ id: issue.statusId, names: names(named(env.project.statuses, issue.statusId)) }],
    order: (env) => (env.project.statuses || []).map((item) => item.id),
    label: (id, env) => named(env.project.statuses, id) },
  { id: 'priority', ko: '우선순위', en: 'Priority', main: true,
    values: (issue, env) => [{ id: issue.priorityId, names: names(named(env.project.priorities, issue.priorityId)) }],
    order: (env) => (env.project.priorities || []).map((item) => item.id),
    label: (id, env) => named(env.project.priorities, id) },
  { id: 'assignee', ko: '담당', en: 'Assignee', main: true, me: true, none: true,
    values: (issue, env) => (issue.assigneeId ? [person(env.ws, issue.assigneeId)] : []),
    label: (id, env) => ({ name: userOf(env.ws, id)?.name || id }) },
  { id: 'label', ko: '라벨', en: 'Label', main: true, none: true,
    values: (issue) => (issue.labels || []).map((label) => ({ id: label, names: [label] })),
    label: (id) => ({ name: id }) },
  { id: 'reporter', ko: '보고자', en: 'Reporter', me: true,
    values: (issue, env) => (issue.reporterId ? [person(env.ws, issue.reporterId)] : []),
    label: (id, env) => ({ name: userOf(env.ws, id)?.name || id }) },
  { id: 'component', ko: '구성 요소', en: 'Component', none: true,
    values: (issue, env) => (issue.componentIds || []).map((id) => ({ id, names: names(named(env.project.components, id)) })),
    order: (env) => (env.project.components || []).map((item) => item.id),
    label: (id, env) => named(env.project.components, id) },
  { id: 'version', ko: '수정 버전', en: 'Fix version', none: true,
    values: (issue, env) => (issue.fixVersionIds || []).map((id) => ({ id, names: names(named(env.project.versions, id)) })),
    order: (env) => (env.project.versions || []).map((item) => item.id),
    label: (id, env) => named(env.project.versions, id) },
  { id: 'affects', ko: '영향 버전', en: 'Affects version',
    values: (issue, env) => (issue.affectsVersionIds || []).map((id) => ({ id, names: names(named(env.project.versions, id)) })),
    order: (env) => (env.project.versions || []).map((item) => item.id),
    label: (id, env) => named(env.project.versions, id) },
  { id: 'sprint', ko: '스프린트', en: 'Sprint', none: true,
    extra: (env) => ((env.project.sprints || []).some((sprint) => sprint.state === 'active') ? [{ id: 'open', ko: '진행 중 스프린트', en: 'Active sprint' }] : []),
    values: (issue, env) => {
      const sprint = named(env.project.sprints, issue.sprintId);
      return sprint ? [{ id: sprint.id, names: [sprint.name] }, ...(sprint.state === 'active' ? [{ id: 'open', names: [] }] : [])] : [];
    },
    order: (env) => (env.project.sprints || []).map((item) => item.id),
    label: (id, env) => ({ name: named(env.project.sprints, id)?.name || id }) },
  { id: 'epic', ko: '에픽', en: 'Epic', none: true,
    values: (issue, env) => { const epic = named(env.project.issues, issue.epicId); return epic ? [{ id: epic.id, names: [epic.key, epic.summary] }] : []; },
    label: (id, env) => { const epic = named(env.project.issues, id); return { name: epic ? `${epic.key} ${epic.summary}` : id }; } },
  { id: 'parent', ko: '상위 이슈', en: 'Parent',
    values: (issue, env) => { const parent = named(env.project.issues, issue.parentId); return parent ? [{ id: parent.id, names: [parent.key, parent.summary] }] : []; },
    label: (id, env) => { const parent = named(env.project.issues, id); return { name: parent ? `${parent.key} ${parent.summary}` : id }; } },
  { id: 'team', ko: '담당 팀', en: "Assignee's team",
    values: (issue, env) => (env.ws.teams || []).filter((team) => issue.assigneeId && isTeamMember(team, issue.assigneeId)).map((team) => ({ id: team.id, names: [team.name, team.key].filter(Boolean) })),
    label: (id, env) => ({ name: named(env.ws.teams, id)?.name || id }) },
  { id: 'linked', ko: '연결된 이슈', en: 'Linked to',
    values: (issue, env) => (issue.links || []).map((link) => named(env.project.issues, link.otherId)).filter(Boolean).map((other) => ({ id: other.id, names: [other.key] })),
    label: (id, env) => { const other = named(env.project.issues, id); return { name: other ? `${other.key} ${other.summary}` : id }; } },
  { id: 'due', ko: '기한', en: 'Due', choices: DUE_CHOICES, when: (env) => env.issues.some((issue) => issue.due),
    test: (issue, wanted, env) => dueMatches(issue, env.project, wanted, env.now) },
  { id: 'created', ko: '만든 날', en: 'Created', choices: RANGE_PAST,
    test: (issue, wanted, env) => within(Date.parse(issue.created), wanted, env.now) },
  { id: 'updated', ko: '바뀐 날', en: 'Updated', choices: RANGE_PAST,
    test: (issue, wanted, env) => within(Date.parse(issue.updated || issue.created), wanted, env.now) },
  { id: 'flagged', ko: '막힘 표시', en: 'Flagged', choices: YES_NO, when: (env) => env.issues.some((issue) => issue.flagged),
    test: (issue, wanted) => (wanted === 'yes') === Boolean(issue.flagged) },
  { id: 'votes', ko: '투표', en: 'Votes', choices: [{ id: 'any', ko: '투표 있음', en: 'Has votes' }, { id: 'me', ko: '내가 투표함', en: 'I voted' }], when: (env) => env.issues.some((issue) => (issue.votes || []).length),
    test: (issue, wanted, env) => (wanted === 'me' ? (issue.votes || []).includes(env.user?.id) : (issue.votes || []).length > 0) },
  { id: 'watching', ko: '관찰', en: 'Watching', choices: [{ id: 'me', ko: '내가 관찰 중', en: "I'm watching" }],
    test: (issue, wanted, env) => (issue.watchers || []).includes(env.user?.id) },
  { id: 'security', ko: '보안 수준', en: 'Security level', none: true, when: (env) => securityLevels(env.project).length > 0,
    values: (issue, env) => { const level = levelOf(env.project, issue); return level ? [{ id: level.id, names: [level.name] }] : []; },
    label: (id, env) => ({ name: securityLevels(env.project).find((level) => level.id === id)?.name || id }) },
  { id: 'sla', ko: '처리 기한(SLA)', en: 'Time limit (SLA)',
    choices: [{ id: 'breached', ko: '넘김', en: 'Breached' }, { id: 'ok', ko: '기한 안', en: 'Within limit' }, { id: 'met', ko: '지켜 끝냄', en: 'Met' }, { id: 'missed', ko: '넘겨 끝냄', en: 'Missed' }],
    when: (env) => env.issues.some((issue) => slaOf(issue, env)),
    test: (issue, wanted, env) => {
      const sla = slaOf(issue, env);
      if (!sla) return false;
      const state = isDoneStatus(env.project, issue.statusId) ? (sla.met ? 'met' : 'missed') : (sla.breached ? 'breached' : 'ok');
      return state === wanted;
    } },
  { id: 'coverage', ko: '커버리지', en: 'Coverage', choices: COVERAGE, when: (env) => env.issues.some((issue) => issue.typeId === 'requirement'),
    test: (issue, wanted, env) => issue.typeId === 'requirement' && traceOf(env.project, issue, results(env)).coverage === wanted },
  { id: 'suspect', ko: '재검증 필요', en: 'Suspect', choices: YES_NO, when: (env) => env.issues.some((issue) => issue.typeId === 'requirement'),
    test: (issue, wanted, env) => issue.typeId === 'requirement' && (wanted === 'yes') === Boolean(traceOf(env.project, issue, results(env)).suspect) },
  { id: 'result', ko: '최근 결과', en: 'Last result', choices: RESULTS, when: (env) => env.issues.some((issue) => issue.typeId === 'testcase'),
    test: (issue, wanted, env) => issue.typeId === 'testcase' && (results(env).get(issue.id)?.result || 'notrun') === wanted },
  { id: 'category', ko: '요구 분류', en: 'Requirement category', choices: REQ_CATEGORIES, when: (env) => env.issues.some((issue) => issue.req?.category),
    test: (issue, wanted) => issue.req?.category === wanted },
  { id: 'verification', ko: '검증 방법', en: 'Verification', choices: VERIFY_METHODS, when: (env) => env.issues.some((issue) => issue.req?.method),
    test: (issue, wanted) => issue.req?.method === wanted },
  { id: 'level', ko: '테스트 수준', en: 'Test level', choices: TEST_LEVELS, when: (env) => env.issues.some((issue) => issue.test?.level),
    test: (issue, wanted) => issue.test?.level === wanted },
];

const FIELD = new Map(FILTER_FIELDS.map((field) => [field.id, field]));

function slaOf(issue, env) {
  if (!env.calendarRead) {
    env.calendarRead = true;
    env.calendar = (env.ws.calendars || []).find((item) => item.id === env.ws.calendarId) || null;
  }
  return slaState(env.project, issue, env.now, env.calendar);
}

function environment(ws, project, ctx = {}) {
  return {
    ws,
    project,
    issues: project?.issues || [],
    now: ctx.now ?? Date.now(),
    user: ctx.user ?? (ws.users || []).find((user) => user.id === ws.currentUserId) ?? null,
  };
}

/** A filter with only known conditions, each a list of non-empty strings; text trimmed; sort kept if valid. */
export function cleanFilter(filter) {
  const out = {};
  const source = filter && typeof filter === 'object' ? filter : {};
  const text = String(source.text || '').trim();
  if (text) out.text = text;
  for (const field of FILTER_FIELDS) {
    const raw = source[field.id];
    const list = (Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : [raw]).map((value) => String(value).trim()).filter(Boolean);
    if (list.length) out[field.id] = [...new Set(list)];
  }
  if (source.sort && SORT_FIELDS.includes(source.sort.field)) out.sort = { field: source.sort.field, dir: source.sort.dir === 'desc' ? 'desc' : 'asc' };
  return out;
}

/** True when the filter has no condition at all (every issue matches). */
export function isEmptyFilter(filter) {
  const clean = cleanFilter(filter);
  return !clean.text && !FILTER_FIELDS.some((field) => clean[field.id]);
}

function matchesText(issue, text) {
  const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [issue.key, issue.summary, issue.description, issue.environment, ...(issue.labels || []), ...(issue.comments || []).map((comment) => comment.body)]
    .filter(Boolean).join('\n').toLowerCase();
  return words.every((word) => hay.includes(word));
}

function matchesField(issue, field, wanted, env) {
  if (field.test) return wanted.some((value) => field.test(issue, value, env));
  const held = field.values(issue, env);
  return wanted.some((value) => {
    const want = value.toLowerCase();
    if (want === 'none') return held.length === 0;
    const target = want === 'me' && field.me ? String(env.user?.id || '\u0000').toLowerCase() : want;
    return held.some((item) => String(item.id).toLowerCase() === target || item.names.some((name) => String(name).toLowerCase() === target));
  });
}

/** Does one issue pass the filter? */
export function issueMatches(ws, project, issue, filter, ctx = {}) {
  const env = ctx.env || environment(ws, project, ctx);
  const clean = cleanFilter(filter);
  if (!matchesText(issue, clean.text)) return false;
  for (const field of FILTER_FIELDS) {
    const wanted = clean[field.id];
    if (wanted && !matchesField(issue, field, wanted, env)) return false;
  }
  return true;
}

export const SORT_FIELDS = ['rank', 'key', 'summary', 'type', 'status', 'priority', 'assignee', 'points', 'votes', 'created', 'updated', 'due'];

function sortValue(issue, field, env) {
  const { project, ws } = env;
  const index = (list, id) => { const at = (list || []).findIndex((item) => item.id === id); return at < 0 ? 999 : at; };
  if (field === 'priority') return -index(project.priorities, issue.priorityId);
  if (field === 'status') return index(project.statuses, issue.statusId);
  if (field === 'type') return index(project.issueTypes, issue.typeId);
  if (field === 'points') return issue.storyPoints == null || issue.storyPoints === '' ? -1 : Number(issue.storyPoints);
  if (field === 'votes') return (issue.votes || []).length;
  if (field === 'created') return Date.parse(issue.created) || 0;
  if (field === 'updated') return Date.parse(issue.updated || issue.created) || 0;
  if (field === 'due') return Date.parse(issue.due) || Number.MAX_SAFE_INTEGER;
  if (field === 'key') return issue.key || '';
  if (field === 'summary') return issue.summary || '';
  if (field === 'assignee') return userOf(ws, issue.assigneeId)?.name || '￿';
  return Number(issue.rank) || 0;
}

export function sortIssues(issues, sort, env) {
  const field = SORT_FIELDS.includes(sort?.field) ? sort.field : 'rank';
  const dir = sort?.dir === 'desc' ? -1 : 1;
  return issues.slice().sort((a, b) => {
    const left = sortValue(a, field, env);
    const right = sortValue(b, field, env);
    const delta = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' });
    return delta * dir || String(a.key).localeCompare(String(b.key), undefined, { numeric: true });
  });
}

/**
 * The project's issues that pass the filter, ordered by options.sort, else the filter's own sort, else rank.
 * Returns { issues }.
 */
export function runFilter(ws, project, filter, ctx = {}) {
  if (!project) return { issues: [] };
  const env = environment(ws, project, ctx);
  const clean = cleanFilter(filter);
  const issues = (project.issues || []).filter((issue) => issueMatches(ws, project, issue, clean, { env }));
  return { issues: sortIssues(issues, ctx.sort || clean.sort, env) };
}

/**
 * The choices of every condition the bar offers for this project: what the issues hold, with how many hold each,
 * plus "me" / "none" where they make sense. A condition with nothing to choose is left out.
 * Returns [{ id, ko, en, main, options: [{ id, ko, en, name, count }] }].
 */
export function filterOptions(ws, project, ctx = {}) {
  if (!project) return [];
  const env = environment(ws, project, ctx);
  const out = [];
  for (const field of FILTER_FIELDS) {
    if (field.when && !field.when(env)) continue;
    let options;
    if (field.choices) {
      options = field.choices.map((choice) => ({ id: choice.id, ko: choice.ko, en: choice.en, count: env.issues.filter((issue) => field.test(issue, choice.id, env)).length }));
      if (!field.when && !options.some((option) => option.count)) continue;
    } else {
      const counts = new Map();
      let empty = 0;
      for (const issue of env.issues) {
        const held = field.values(issue, env).filter((item) => item.id !== 'open');
        if (!held.length) empty += 1;
        for (const item of held) counts.set(item.id, (counts.get(item.id) || 0) + 1);
      }
      if (!counts.size) continue;
      const order = field.order ? field.order(env) : [];
      const ids = [...counts.keys()].sort((a, b) => {
        const x = order.indexOf(a);
        const y = order.indexOf(b);
        if (x >= 0 || y >= 0) return (x < 0 ? 1e9 : x) - (y < 0 ? 1e9 : y);
        return String(field.label(a, env)?.name || a).localeCompare(String(field.label(b, env)?.name || b), undefined, { numeric: true, sensitivity: 'base' });
      });
      options = ids.map((id) => {
        const label = field.label(id, env) || {};
        return { id, ko: label.ko, en: label.en, name: label.name || label.ko || label.en || id, count: counts.get(id) };
      });
      if (field.extra) options = [...field.extra(env).map((item) => ({ ...item, count: env.issues.filter((issue) => matchesField(issue, field, [item.id], env)).length })), ...options];
      if (field.me && env.user) options.unshift({ id: 'me', ko: '나', en: 'Me', count: env.issues.filter((issue) => matchesField(issue, field, ['me'], env)).length });
      if (field.none && empty) options.push({ id: 'none', ko: '없음', en: 'None', count: empty });
    }
    out.push({ id: field.id, ko: field.ko, en: field.en, main: Boolean(field.main), options });
  }
  return out;
}

/** A filter as one line of text (the form a page's issue list keeps): `type=bug,story; state=open; text=payment`. */
export function filterToText(filter) {
  const clean = cleanFilter(filter);
  const parts = FILTER_FIELDS.filter((field) => clean[field.id]).map((field) => `${field.id}=${clean[field.id].map((value) => value.replace(/[;,]/g, ' ')).join(',')}`);
  if (clean.text) parts.unshift(`text=${clean.text.replace(/;/g, ' ')}`);
  if (clean.sort) parts.push(`sort=${clean.sort.field} ${clean.sort.dir}`);
  return parts.join('; ');
}

/** Reads a filter from the one-line form filterToText writes: `field=a,b; field=c; text=words; sort=field dir`. */
export function filterFromText(text) {
  const filter = {};
  for (const part of String(text || '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const id = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (!value) continue;
    if (id === 'text') filter.text = value;
    else if (id === 'sort') { const [field, dir] = value.split(/\s+/); filter.sort = { field, dir }; }
    else if (FIELD.has(id)) filter[id] = value.split(',').map((item) => item.trim()).filter(Boolean);
  }
  return cleanFilter(filter);
}

/** A saved filter's or a queue's conditions. */
export function conditionsOf(item) {
  return cleanFilter(item?.conditions);
}

/**
 * Gives a saved filter or a queue its conditions object. One kept from before conditions existed gets the
 * built-in conditions of the same id (defaults: id → conditions), else none.
 */
export function upgradeConditions(item, defaults = {}) {
  if (!item || typeof item !== 'object') return item;
  if (!item.conditions || typeof item.conditions !== 'object') item.conditions = cleanFilter(defaults[item.id]);
  delete item.query;
  return item;
}

/** The filter in words, for a list of saved filters or an export's subtitle: "Type: Bug · Progress: Not done". */
export function describeFilter(ws, project, filter, english = false, ctx = {}) {
  const clean = cleanFilter(filter);
  const env = environment(ws, project || { issues: [] }, ctx);
  const word = (item) => (english ? item?.en || item?.ko : item?.ko || item?.en) || item?.name || '';
  const parts = [];
  if (clean.text) parts.push(`${english ? 'Words' : '낱말'}: ${clean.text}`);
  for (const field of FILTER_FIELDS) {
    const values = clean[field.id];
    if (!values) continue;
    const shown = values.map((value) => {
      if (value === 'me' && field.me) return english ? 'Me' : '나';
      if (value === 'none' && field.none) return english ? 'None' : '없음';
      if (field.choices) return word(field.choices.find((choice) => choice.id === value)) || value;
      if (value === 'open' && field.extra) return english ? 'Active sprint' : '진행 중 스프린트';
      if (!project) return value;
      return word(field.label(value, env)) || value;
    });
    parts.push(`${word(field)}: ${shown.join(', ')}`);
  }
  return parts.join(' · ');
}
