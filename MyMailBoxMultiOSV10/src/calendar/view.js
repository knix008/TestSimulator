// The calendar: day, work week, week, month and agenda; a small month and the list of calendars on
// the left. Events are drawn by dragging over free time and moved or lengthened by dragging them.
import { api } from '../core.js';
import { attempt, ctx, mailAccounts } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, emptyHtml } from '../ui/formkit.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { openDialogKind } from '../dialogs/open.js';
import { splitter } from '../ui/splitter.js';
import { pickDatePart, typeDatePart, yearMonthHtml } from '../ui/monthpicker.js';
import { dayNotes } from '../lunar.js';
import { DAY, startOfDay, addDays, sameDay, dayText, wallText, fromDay, dateText, timeText, longDate, whenText, weekdayName, collectionName, colorOf, inkOn, zone, repeatText, categoryName, personFull } from '../format.js';
import { exportItems, importFiles } from '../mail/files.js';

const MIN = 60000;
const TITLES = () => ({ day: L('일', 'Day'), work: L('근무 주', 'Work week'), week: L('주', 'Week'), month: L('월', 'Month'), agenda: L('일정 목록', 'Agenda') });
export const viewTitles = TITLES;
export const VIEW_ICONS = { day: 'calDay', work: 'calWork', week: 'calWeek', month: 'calMonth', agenda: 'calAgenda' };

/** Events of one day side by side: each gets a column and how many columns its group has. */
export function layoutDay(list) {
  const out = [];
  let group = []; let end = 0;
  const close = () => { const n = Math.max(0, ...group.map((x) => x.column)) + 1; for (const x of group) x.columns = n; out.push(...group); group = []; end = 0; };
  for (const o of [...list].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (group.length && o.from >= end) close();
    const taken = new Set(group.filter((x) => x.to > o.from).map((x) => x.column));
    let column = 0;
    while (taken.has(column)) column += 1;
    group.push({ ...o, column });
    end = Math.max(end, o.to);
  }
  close();
  return out;
}

export function createCalendarView(host) {
  const s = () => ctx.settings();
  let day = startOfDay();
  let mini = startOfDay();
  let calendars = [];
  let events = [];
  let range = [0, 0];
  let chosen = null;
  let scrolled = false;
  let search = '';
  host.innerHTML = `<div class="cal-grid"><aside class="folder-pane cal-side"><div class="pane-title">${icon('today')}<span class="grow">${L('캘린더', 'Calendars')}</span>${iconButton('add-calendar', 'plus', L('캘린더 추가…', 'Add a calendar…'))}</div><div class="mini-month"></div><div class="cal-list"></div></aside><div class="split"></div>
    <section class="cal-main"><div class="pane-title cal-title"></div><div class="cal-body" tabindex="0"></div></section></div>`;
  const grid = host.querySelector('.cal-grid');
  const body = host.querySelector('.cal-body');
  const calOf = (id) => calendars.find((c) => c.id === id);
  const colour = (o) => { const c = ctx.state.categories.find((x) => o.categories?.includes(x.id)); return c?.color || calOf(o.calendarId)?.color || colorOf(o.calendarId); };
  const readOnly = (o) => calOf(o.calendarId)?.source?.kind === 'ics';
  const weekStart = (d) => addDays(startOfDay(d), -((new Date(d).getDay() - s().weekStart + 7) % 7));

  function period() {
    const view = s().calendarView;
    if (view === 'day') return [day, addDays(day, 1)];
    if (view === 'week') { const a = weekStart(day); return [a, addDays(a, 7)]; }
    if (view === 'work') { const a = addDays(startOfDay(day), -((day.getDay() + 6) % 7)); return [a, addDays(a, 5)]; }
    if (view === 'agenda') return [day, addDays(day, 30)];
    const first = weekStart(new Date(day.getFullYear(), day.getMonth(), 1));
    const last = new Date(day.getFullYear(), day.getMonth() + 1, 0);
    return [first, addDays(weekStart(last), 7)];
  }
  const step = (n) => { const v = s().calendarView; day = v === 'day' ? addDays(day, n) : v === 'month' ? new Date(day.getFullYear(), day.getMonth() + n, 1) : v === 'agenda' ? addDays(day, 30 * n) : addDays(day, 7 * n); mini = day; load(); };
  /** The same day in another month (its last day when the month is shorter). */
  const goToMonth = (year, month) => { day = new Date(year, month, Math.min(day.getDate(), new Date(year, month + 1, 0).getDate())); mini = day; load(); };
  /** The day whose year and month the title names: the first one shown (a month's own first day). */
  const headDay = () => (s().calendarView === 'month' ? day : period()[0]);
  /** The title, as HTML. */
  const heading = () => {
    if (search) return `<b>${L('검색 결과 (앞뒤 1년)', 'Search results (a year either way)')}</b>`;
    const [a, b] = period(); const last = addDays(b, -1); const v = s().calendarView;
    const days = v === 'month' ? '' : v === 'day' ? dateText(day, { day: 'numeric', weekday: 'long' })
      : `${dateText(a, { day: 'numeric' })} – ${dateText(last, a.getMonth() === last.getMonth() ? { day: 'numeric' } : { month: 'long', day: 'numeric' })}`;
    return `${yearMonthHtml(headDay())}${days ? `<b class="cal-days">${e(days)}</b>` : ''}`;
  };

  let wanted = 0;
  const load = attempt(async () => {
    const mine = ++wanted;
    const [a, b] = search ? [addDays(startOfDay(), -365), addDays(startOfDay(), 366)] : period();
    const [list, found] = await Promise.all([api('items', { kind: 'calendar' }), api('events', { from: a.getTime(), to: b.getTime() })]);
    if (mine !== wanted) return;
    calendars = list; events = found.filter((o) => !search || `${o.title} ${o.location} ${o.description} ${(o.attendees ?? []).map(personFull).join(' ')}`.toLowerCase().includes(search)).map((o) => ({ ...o, color: '' })); range = [a, b];
    for (const o of events) o.color = colour(o);
    draw();
    drawMini();
    ctx.selectionChanged?.();
  });
  /** The lunar date, solar term and traditional day beside a day of the plan (not in the small month). */
  const notesHtml = (d) => {
    const n = dayNotes(d, s());
    if (!n.lunar && !n.names.length) return '';
    return `<span class="day-notes" title="${e([...n.names.map((x) => x.name), n.full].filter(Boolean).join(' · '))}">${n.names.map((x) => `<em class="${x.kind}">${e(x.name)}</em>`).join('')}${n.lunar ? `<small>${L('음', 'L')} ${e(n.lunar)}</small>` : ''}</span>`;
  };
  const onDay = (o, d) => (o.allDay ? fromDay(o.start) <= d && fromDay(o.end) > d : o.startMs < addDays(d, 1).getTime() && Math.max(o.endMs, o.startMs + 1) > d.getTime());
  const long = (o) => o.allDay || o.endMs - o.startMs >= DAY;

  const drawMini = attempt(async () => {
    const first = weekStart(new Date(mini.getFullYear(), mini.getMonth(), 1));
    const busy = new Set();
    for (const o of await api('events', { from: first.getTime(), to: addDays(first, 42).getTime() })) for (let d = startOfDay(o.allDay ? fromDay(o.start) : o.startMs); o.allDay ? d < fromDay(o.end) : d.getTime() < Math.max(o.endMs, o.startMs + 1); d = addDays(d, 1)) busy.add(dayText(d));
    const [a, b] = period();
    if (!host.querySelector('.mini-month .date-part-input')) host.querySelector('.mini-month').innerHTML = `<header>${iconButton('mini-prev', 'chevronLeft', L('이전 달', 'Previous month'))}<span class="grow">${yearMonthHtml(mini, 'mini-pick')}</span>${iconButton('mini-next', 'chevronRight', L('다음 달', 'Next month'))}</header><div class="mini-grid ${s().weekNumbers ? 'numbered' : ''}">${s().weekNumbers ? '<span></span>' : ''}${Array.from({ length: 7 }, (x, i) => `<span class="mini-head">${e(weekdayName((i + s().weekStart) % 7, 'narrow'))}</span>`).join('')}${Array.from({ length: 42 }, (x, i) => { const d = addDays(first, i); return `${s().weekNumbers && i % 7 === 0 ? `<span class="week-number">${weekNumber(d)}</span>` : ''}<button type="button" data-day="${dayText(d)}" class="${d.getMonth() === mini.getMonth() ? '' : 'out'} ${sameDay(d, new Date()) ? 'today' : ''} ${d >= a && d < b ? 'in' : ''} ${busy.has(dayText(d)) ? 'busy' : ''} ${d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : ''}">${d.getDate()}</button>`; }).join('')}</div>`;
    host.querySelector('.cal-list').innerHTML = calendars.map((c) => `<div class="cal-row" data-calendar="${e(c.id)}"><label class="grow"><input type="checkbox" ${c.visible !== false ? 'checked' : ''} style="--c:${c.color || colorOf(c.id)}"/><span>${e(collectionName({ ...c, kind: 'calendar' }))}</span></label>${c.source?.kind === 'ics' ? icon('hyperlink', 'icon tiny') : c.source?.kind === 'caldav' ? icon('server', 'icon tiny') : ''}${iconButton('calendar-menu', 'more', L('캘린더 메뉴', 'Calendar menu'))}</div>`).join('')
      + `<h4 class="cal-shows">${L('함께 표시', 'Also show')}</h4>${[['showLunar', L('음력', 'Lunar dates')], ['showTerms', L('24절기', 'Solar terms')], ['showFeasts', L('명절·복날', 'Traditional days')]].map(([id, name]) => `<div class="cal-row"><label class="grow"><input type="checkbox" data-show="${id}" ${s()[id] ? 'checked' : ''} style="--c:var(--accent)"/><span>${name}</span></label></div>`).join('')}`;
  });
  const weekNumber = (d) => { const x = addDays(startOfDay(d), 3 - ((d.getDay() + 6) % 7)); const first = new Date(x.getFullYear(), 0, 4); return 1 + Math.round((x - addDays(first, -((first.getDay() + 6) % 7)) - 3 * DAY) / (7 * DAY)); };

  const label = (o) => `${e(o.title || L('제목 없음', 'Untitled'))}`;
  const marks = (o) => `${o.rrule || o.repeats ? icon('repeat', 'icon tiny') : ''}${o.private ? icon('privateMark', 'icon tiny') : ''}${o.attendees?.length ? icon('people', 'icon tiny') : ''}`;
  const cls = (o) => `event ${o.showAs === 'free' ? 'free' : ''} ${o.showAs === 'tentative' || o.myStatus === 'TENTATIVE' || o.myStatus === 'NEEDS-ACTION' ? 'tentative' : ''} ${o.cancelled ? 'cancelled' : ''} ${o.endMs < Date.now() ? 'past' : ''} ${chosen === keyOf(o) ? 'on' : ''}`;
  const keyOf = (o) => `${o.id}|${o.key ?? ''}|${o.startMs}`;
  const chip = (o, extra = '') => `<button type="button" class="${cls(o)} chip-event ${o.allDay ? 'all-day' : ''}" data-event="${e(keyOf(o))}" style="--c:${o.color};--ink:${inkOn(o.color)}" title="${e(`${o.title}\n${whenText(o)}${o.location ? `\n${o.location}` : ''}`)}">${extra}${o.allDay ? '' : `<small>${e(timeText(o.startMs))}</small>`}<span>${label(o)}</span>${marks(o)}</button>`;

  function draw() {
    const v = s().calendarView;
    if (!host.querySelector('.cal-title .date-part-input')) host.querySelector('.cal-title').innerHTML = `${iconButton('prev', 'chevronLeft', L('이전', 'Previous'))}<button type="button" class="small-button" data-act="today" title="${L('오늘로', 'Go to today')}">${icon('today')}<span>${L('오늘', 'Today')}</span></button>${iconButton('next', 'chevronRight', L('다음', 'Next'))}<span class="grow cal-heading">${heading()}</span><span class="view-tabs">${Object.entries(TITLES()).map(([id, name]) => `<button type="button" class="list-tab ${v === id ? 'on' : ''}" data-view="${id}">${name}</button>`).join('')}</span>`;
    body.dataset.view = search ? 'agenda' : v;
    if (search) drawAgenda(); else if (v === 'month') drawMonth(); else if (v === 'agenda') drawAgenda(); else drawDays();
  }
  function drawAgenda() {
    const days = [];
    for (let d = range[0]; d < range[1]; d = addDays(d, 1)) { const l = events.filter((o) => onDay(o, d)); if (l.length) days.push([d, l]); }
    body.innerHTML = days.length ? `<div class="agenda">${days.map(([d, l]) => `<section><h3 class="${sameDay(d, new Date()) ? 'today' : ''}"><b>${d.getDate()}</b><span>${e(dateText(d, { month: 'long', weekday: 'long' }))}</span>${notesHtml(d)}</h3><div>${l.map((o) => `<button type="button" class="${cls(o)} agenda-event" data-event="${e(keyOf(o))}" style="--c:${o.color}"><span class="agenda-time">${o.allDay ? L('하루 종일', 'All day') : `${e(timeText(o.startMs))} – ${e(timeText(o.endMs))}`}</span><b>${label(o)}</b><span class="muted grow">${e(o.location)}</span>${marks(o)}</button>`).join('')}</div></section>`).join('')}</div>` : emptyHtml('calAgenda', search ? L('찾은 일정이 없습니다', 'Nothing found') : L('앞으로 30일 동안 일정이 없습니다', 'Nothing in the next 30 days'), '', `<button type="button" class="small-button" data-act="new">${icon('eventNew')}<span>${L('새 일정', 'New event')}</span></button>`);
  }
  function drawMonth() {
    const weeks = Math.round((range[1] - range[0]) / (7 * DAY));
    const height = body.clientHeight - 28;
    const room = Math.max(1, Math.floor((height / weeks - 26) / 21));
    body.innerHTML = `<div class="month ${s().weekNumbers ? 'numbered' : ''}" style="--weeks:${weeks}"><div class="month-head">${s().weekNumbers ? '<span></span>' : ''}${Array.from({ length: 7 }, (x, i) => { const n = (i + s().weekStart) % 7; return `<span class="${n === 0 ? 'sun' : n === 6 ? 'sat' : ''}">${e(weekdayName(n))}</span>`; }).join('')}</div>${Array.from({ length: weeks }, (x, w) => {
      const from = addDays(range[0], w * 7);
      // Events of several days keep one line through the week.
      const lines = [];
      const place = (o) => { const a = Math.max(0, Math.round((startOfDay(o.allDay ? fromDay(o.start) : o.startMs) - from) / DAY)); const end = o.allDay ? fromDay(o.end) : startOfDay(Math.max(o.startMs, o.endMs - 1)).getTime() + DAY; const b = Math.min(7, Math.round((end - from) / DAY)); let n = 0; while (lines[n]?.slice(a, b).some(Boolean)) n += 1; lines[n] ??= Array(7).fill(null); for (let i = a; i < b; i += 1) lines[n][i] = { o, first: i === a, span: b - a }; };
      const week = events.filter((o) => o.startMs < addDays(from, 7).getTime() + DAY && Array.from({ length: 7 }, (y, i) => onDay(o, addDays(from, i))).some(Boolean));
      week.filter(long).forEach(place); week.filter((o) => !long(o)).forEach(place);
      return `<div class="month-week">${s().weekNumbers ? `<span class="week-number">${weekNumber(from)}</span>` : ''}${Array.from({ length: 7 }, (y, i) => {
        const d = addDays(from, i);
        const cells = lines.map((l) => l[i]);
        const shown = cells.length > room ? cells.slice(0, room - 1) : cells;
        const hidden = cells.slice(shown.length).filter(Boolean).length;
        return `<div class="month-day ${d.getMonth() === day.getMonth() ? '' : 'out'} ${sameDay(d, new Date()) ? 'today' : ''} ${d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : ''}" data-date="${dayText(d)}"><div class="month-top"><button type="button" class="month-number" data-open-day="${dayText(d)}">${d.getDate() === 1 ? e(dateText(d, { month: 'short', day: 'numeric' })) : d.getDate()}</button>${notesHtml(d)}</div>${shown.map((c) => (!c ? '<span class="month-gap"></span>' : c.first ? (long(c.o) ? `<span class="month-span" style="--span:${c.span}">${chip({ ...c.o, allDay: true, start: c.o.allDay ? c.o.start : dayText(c.o.startMs), end: c.o.allDay ? c.o.end : dayText(addDays(c.o.endMs, 1)) })}</span>` : chip(c.o)) : '<span class="month-gap"></span>')).join('')}${hidden ? `<button type="button" class="more" data-open-day="${dayText(d)}">+${hidden}${L('개 더', ' more')}</button>` : ''}</div>`;
      }).join('')}</div>`;
    }).join('')}</div>`;
  }
  const hourHeight = () => 48;
  function drawDays() {
    const days = Array.from({ length: Math.round((range[1] - range[0]) / DAY) }, (x, i) => addDays(range[0], i));
    const h = hourHeight();
    const top = body.querySelector('.days-scroll')?.scrollTop;
    const slot = s().slotMinutes;
    body.innerHTML = `<div class="days" style="--n:${days.length};--hour:${h}px;--slot:${(h * slot) / 60}px"><div class="days-head ${s().showLunar || s().showTerms || s().showFeasts ? 'noted' : ''}"><span class="zone-name">${e(dateText(new Date(), { timeZoneName: 'short', hour: 'numeric' }).replace(/.*(GMT\S*|[A-Z]{3,4})\s*$/, '$1').slice(0, 8))}</span>${days.map((d) => `<button type="button" class="day-head ${sameDay(d, new Date()) ? 'today' : ''} ${d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : ''}" data-open-day="${dayText(d)}"><b>${d.getDate()}</b><span>${e(weekdayName(d.getDay(), days.length > 1 ? 'short' : 'long'))}</span>${notesHtml(d)}</button>`).join('')}</div>
      <div class="days-all"><span class="zone-name">${L('종일', 'All day')}</span>${days.map((d) => `<div class="all-cell" data-date="${dayText(d)}">${events.filter((o) => long(o) && onDay(o, d)).map((o) => chip(o)).join('')}</div>`).join('')}</div>
      <div class="days-scroll"><div class="days-body"><div class="hours">${Array.from({ length: 24 }, (x, i) => `<span style="top:${i * h}px">${i ? e(dateText(new Date(2023, 0, 1, i), { hour: 'numeric' })) : ''}</span>`).join('')}</div>${days.map((d) => {
        const parts = events.filter((o) => !long(o) && onDay(o, d)).map((o) => ({ o, from: Math.max(0, (o.startMs - d) / MIN), to: Math.min(1440, Math.max((o.endMs - d) / MIN, (o.startMs - d) / MIN + 24)) }));
        return `<div class="day-column ${d.getDay() === 0 || d.getDay() === 6 ? 'weekend' : ''} ${sameDay(d, new Date()) ? 'today' : ''}" data-date="${dayText(d)}"><div class="work-time" style="top:${s().dayStart * h}px;height:${(s().dayEnd - s().dayStart) * h}px"></div>${layoutDay(parts).map(({ o, from, to, column, columns }) => `<div class="${cls(o)} time-event ${to - from < 40 ? 'short' : ''}" tabindex="0" role="button" data-event="${e(keyOf(o))}" style="--c:${o.color};top:${(from * h) / 60}px;height:${((to - from) * h) / 60 - 2}px;left:${(column / columns) * 100}%;width:calc(${100 / columns}% - 4px)" title="${e(`${o.title}\n${whenText(o)}${o.location ? `\n${o.location}` : ''}`)}"><b>${label(o)}</b><small>${e(timeText(o.startMs))} – ${e(timeText(o.endMs))}${o.location ? ` · ${e(o.location)}` : ''}</small><span class="event-marks">${marks(o)}</span>${readOnly(o) ? '' : '<i class="event-edge"></i>'}</div>`).join('')}${sameDay(d, new Date()) ? `<i class="now-line" style="top:${((Date.now() - d) / 3600000) * h}px"></i>` : ''}</div>`;
      }).join('')}</div></div></div>`;
    const scroller = body.querySelector('.days-scroll');
    scroller.scrollTop = scrolled && top !== undefined ? top : Math.max(0, s().dayStart * h - 12);
    scrolled = true;
    // The columns under the head keep their width whether or not there is a scroll bar.
    body.querySelector('.days').style.setProperty('--bar', `${scroller.offsetWidth - scroller.clientWidth}px`);
  }
  const find = (key) => events.find((o) => keyOf(o) === key);
  const editor = (o) => ({ id: o.id, key: o.key ?? '', startMs: o.startMs, endMs: o.endMs });
  const edit = attempt(async (o) => { if (await openDialogKind('event', editor(o))) await load(); });
  const create = attempt(async (event = {}) => {
    const start = event.start ? null : new Date(Math.max(day.getTime() + s().dayStart * 3600000, sameDay(day, new Date()) ? Math.ceil(Date.now() / (30 * MIN)) * 30 * MIN : 0));
    if (await openDialogKind('event', { event: { ...(start ? { start: wallText(start), end: wallText(start.getTime() + 3600000) } : {}), ...event } })) await load();
  });
  /** Moves or lengthens an event; a day of a repeating one asks how far the change goes. */
  const place = attempt(async (o, startMs, endMs, allDay = o.allDay) => {
    if (startMs === o.startMs && endMs === o.endMs && allDay === o.allDay) return;
    const stored = await api('event', { id: o.id });
    let scope = 'all';
    if (stored.rrule) {
      const a = await confirmDialog({ title: L('일정 옮기기', 'Move the event'), icon: 'repeat', message: L('반복되는 일정입니다. 이 일정만 옮길까요?', 'This is a repeating event. Move only this one?'), yes: L('이 일정만', 'This one only'), no: L('취소', 'Cancel') });
      if (a !== 'yes') { draw(); return; }
      scope = 'this';
    }
    const guests = stored.attendees.length > 0 && mailAccounts().some((a) => a.email.toLowerCase() === stored.organizer.toLowerCase());
    let invite = false;
    if (guests) { const a = await confirmDialog({ title: L('모임 시간 변경', 'Change the meeting'), icon: 'people', message: L('바뀐 시간을 참석자에게 알릴까요?', 'Tell the people invited about the new time?'), yes: L('알리기', 'Tell them'), no: L('알리지 않기', 'Don’t tell') }); if (a === 'cancel') { draw(); return; } invite = a === 'yes'; }
    const base = scope === 'this' ? { ...stored, ...(stored.overrides?.[o.key] ?? {}), rrule: '' } : stored;
    const to = (startMs2, endMs2, whole) => ({ ...base, allDay: whole, start: whole ? dayText(startMs2) : wallText(startMs2), end: whole ? dayText(endMs2) : wallText(endMs2), tz: whole ? '' : zone() });
    const account = mailAccounts().find((a) => a.email.toLowerCase() === stored.organizer.toLowerCase())?.id ?? 0;
    const save = (event) => api('saveEvent', { event, scope, key: o.key ?? '', invite, accountId: account });
    await save(to(startMs, endMs, allDay));
    ctx.done({ label: L('일정 옮기기', 'Move the event'), undo: async () => { await api('saveEvent', { event: stored, scope: 'all', key: '', invite, accountId: account }); }, redo: () => save(to(startMs, endMs, allDay)) });
    await load();
  });
  const remove = attempt(async (o) => {
    const stored = await api('event', { id: o.id });
    const mine = !stored.organizer || mailAccounts().some((a) => a.email.toLowerCase() === stored.organizer.toLowerCase());
    const tell = stored.attendees.length > 0 && mine;
    let scope = 'all';
    if (stored.rrule) {
      const a = await confirmDialog({ title: L('일정 삭제', 'Delete event'), icon: 'trash', danger: true, message: L(`"${o.title}"은(는) 반복되는 일정입니다.`, `“${o.title}” repeats.`), detail: tell ? L('참석자에게 취소를 알립니다.', 'The people invited are told.') : '', yes: L('이 일정만 삭제', 'Delete this one'), no: L('취소', 'Cancel'), extra: { label: L('모두 삭제', 'Delete all'), icon: 'trash', danger: true } });
      scope = { yes: 'this', extra: 'all' }[a];
      if (!scope) return;
    } else if (await confirmDialog({ title: L('일정 삭제', 'Delete event'), message: L(`"${o.title || L('제목 없음', 'Untitled')}" 일정을 삭제할까요?`, `Delete “${o.title || 'Untitled'}”?`), detail: tell ? L('참석자에게 취소를 알립니다.', 'The people invited are told that it is cancelled.') : '', yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) !== 'yes') return;
    await api('deleteEvent', { id: o.id, scope, key: o.key ?? '', tell, accountId: 0 });
    if (!tell) ctx.done({ label: L('일정 삭제', 'Delete event'), undo: () => api('saveEvent', { event: stored, scope: 'all', key: '', invite: false }), redo: () => api('deleteEvent', { id: o.id, scope, key: o.key ?? '', tell: false }) });
    chosen = null;
    await load();
  });
  const quickSave = attempt(async (o, patch) => { const stored = await api('event', { id: o.id }); await api('saveEvent', { event: { ...stored, ...patch }, scope: 'all', key: '', invite: false }); await load(); });
  const menu = (o, at) => showMenu([
    { label: L('열기…', 'Open…'), icon: 'edit', key: 'Enter', run: () => edit(o) },
    { label: L('복제', 'Duplicate'), icon: 'copy', disabled: readOnly(o), run: attempt(async () => { const x = await api('event', { id: o.id }); await create({ ...x, id: '', uid: '', organizer: '', organizerName: '', attendees: [], overrides: {}, exdates: [], start: o.allDay ? o.start : wallText(o.startMs), end: o.allDay ? o.end : wallText(o.endMs), tz: zone(), rrule: '' }); }) },
    { label: L('범주', 'Categories'), icon: 'categories', disabled: readOnly(o), items: ctx.state.categories.map((c) => ({ label: categoryName(c), flag: `<span class="menu-swatch" style="background:${c.color}"></span>`, checked: o.categories?.includes(c.id), run: () => quickSave(o, { categories: o.categories?.includes(c.id) ? o.categories.filter((x) => x !== c.id) : [...(o.categories ?? []), c.id] }) })) },
    { label: L('참석자에게 메일…', 'Mail the people…'), icon: 'mailNew', disabled: !o.attendees?.length, run: () => ctx.compose({ kind: 'new', to: o.attendees.map((a) => ({ name: a.name, email: a.email })), subject: o.title }) },
    'sep',
    { label: L('인쇄…', 'Print…'), icon: 'print', run: () => import('../print.js').then((p) => p.printEvent(o)) },
    { label: L('파일로 내보내기…', 'Export to a file…'), icon: 'exportFile', run: attempt(() => exportItems('ics', { id: o.id })) },
    'sep',
    { label: L('삭제', 'Delete'), icon: 'trash', key: 'Delete', danger: true, disabled: readOnly(o), run: () => remove(o) },
  ], at);

  // ───────────── the mouse on the grid
  const minutesAt = (column, y) => { const r = column.getBoundingClientRect(); return Math.max(0, Math.min(1440, ((y - r.top) / hourHeight()) * 60)); };
  const snap = (m) => { const n = Math.min(s().slotMinutes, 30); return Math.round(m / n) * n; };
  body.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const box = event.target.closest('[data-event]');
    if (box) {
      const o = find(box.dataset.event);
      if (!o) return;
      chosen = keyOf(o);
      body.querySelectorAll('.event.on').forEach((x) => x.classList.remove('on'));
      box.classList.add('on');
      body.focus({ preventScroll: true });
      if (readOnly(o)) return;
      dragEvent(event, o, box);
      return;
    }
    const column = event.target.closest('.day-column');
    if (column) dragNew(event, column);
  });
  function dragNew(event, column) {
    event.preventDefault();
    body.focus({ preventScroll: true });
    const slot = s().slotMinutes;
    const from = Math.floor(minutesAt(column, event.clientY) / slot) * slot;
    let to = from + slot;
    const mark = document.createElement('div');
    mark.className = 'new-mark';
    column.append(mark);
    const show = () => { const a = Math.min(from, to); const b = Math.max(from + (to <= from ? slot : 0), to); mark.style.top = `${(a * hourHeight()) / 60}px`; mark.style.height = `${((b - a) * hourHeight()) / 60}px`; const base = fromDay(column.dataset.date).getTime(); mark.textContent = `${timeText(base + a * MIN)} – ${timeText(base + b * MIN)}`; mark.range = [base + a * MIN, base + b * MIN]; };
    show();
    let moved = false;
    const move = (ev) => { const m = minutesAt(column, ev.clientY); const next = m > from ? Math.ceil(m / slot) * slot : Math.floor(m / slot) * slot; if (Math.abs(ev.clientY - event.clientY) > 4) moved = true; if (moved && next !== to) { to = next; show(); } };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      const [a, b] = mark.range;
      if (moved) create({ start: wallText(a), end: wallText(b) }).then(() => mark.remove());
      else setTimeout(() => mark.remove(), 1200);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
  function dragEvent(event, o, box) {
    const edge = event.target.classList.contains('event-edge');
    const timed = box.classList.contains('time-event');
    const length = o.endMs - o.startMs;
    const startColumn = box.closest('[data-date]');
    const grab = timed ? minutesAt(box.closest('.day-column'), event.clientY) - (o.startMs - fromDay(startColumn.dataset.date)) / MIN : 0;
    let result = null;
    const move = (ev) => {
      if (!result && Math.hypot(ev.clientX - event.clientX, ev.clientY - event.clientY) < 5) return;
      document.body.classList.add(edge ? 'dragging-edge' : 'dragging-event');
      const under = document.elementsFromPoint(ev.clientX, ev.clientY);
      const column = under.find((x) => x.classList?.contains('day-column'));
      const cell = under.find((x) => x.classList?.contains('month-day') || x.classList?.contains('all-cell'));
      if (edge) { const d = fromDay(startColumn.dataset.date).getTime(); const end = Math.max(o.startMs + 15 * MIN, d + snap(minutesAt(startColumn, ev.clientY)) * MIN); result = [o.startMs, end, false]; box.style.height = `${((end - Math.max(o.startMs, d)) / 3600000) * hourHeight() - 2}px`; box.querySelector('small').textContent = `${timeText(o.startMs)} – ${timeText(end)}`; return; }
      if (column) {
        const a = fromDay(column.dataset.date).getTime() + snap(minutesAt(column, ev.clientY) - grab) * MIN;
        const span = o.allDay ? 3600000 : length;
        result = [a, a + span, false];
        if (timed) { column.append(box); box.style.left = '0'; box.style.width = 'calc(100% - 4px)'; box.style.top = `${((a - fromDay(column.dataset.date)) / 3600000) * hourHeight()}px`; box.querySelector('small').textContent = `${timeText(a)} – ${timeText(a + span)}`; }
      } else if (cell) {
        body.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop'));
        cell.classList.add('drop');
        const to = fromDay(cell.dataset.date).getTime();
        if (cell.classList.contains('all-cell') && !o.allDay) result = [to, addDays(to, 1).getTime(), true];
        else { const n = Math.round((to - fromDay(startColumn.dataset.date)) / DAY); result = o.allDay ? [addDays(fromDay(o.start), n).getTime(), addDays(fromDay(o.end), n).getTime(), true] : [addDays(o.startMs, n).getTime(), addDays(o.startMs, n).getTime() + length, false]; }
      }
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      document.body.classList.remove('dragging-edge', 'dragging-event');
      if (result) { suppress = true; setTimeout(() => { suppress = false; }, 50); const same = o.allDay && result[2] ? dayText(result[0]) === o.start.slice(0, 10) : result[0] === o.startMs && result[1] === o.endMs && result[2] === o.allDay; if (same) draw(); else place(o, ...result); }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
  let suppress = false;
  body.addEventListener('dblclick', (event) => {
    const box = event.target.closest('[data-event]');
    if (box) { const o = find(box.dataset.event); if (o) edit(o); return; }
    const column = event.target.closest('.day-column');
    if (column) { const slot = s().slotMinutes; const a = fromDay(column.dataset.date).getTime() + Math.floor(minutesAt(column, event.clientY) / slot) * slot * MIN; create({ start: wallText(a), end: wallText(a + Math.max(slot, 30) * MIN) }); return; }
    const cell = event.target.closest('.month-day, .all-cell');
    if (cell && !event.target.closest('button')) create({ allDay: true, start: cell.dataset.date, end: dayText(addDays(fromDay(cell.dataset.date), 1)) });
  });
  let card = null;
  const closeCard = () => { card?.remove(); card = null; };
  body.addEventListener('click', (event) => {
    const open = event.target.closest('[data-open-day]');
    if (open) { day = fromDay(open.dataset.openDay); ctx.updateSettings({ calendarView: 'day' }); load(); return; }
    if (event.target.closest('[data-act="new"]')) { create(); return; }
    const box = event.target.closest('[data-event]');
    if (!box || suppress) return;
    const o = find(box.dataset.event);
    if (o) showCard(o, box);
  });
  /** A small card with what the event is; the whole event opens from it. */
  function showCard(o, box) {
    closeCard();
    card = document.createElement('div');
    card.className = 'event-card popup-menu';
    card.innerHTML = `<header style="--c:${o.color}"><b>${label(o)}</b>${iconButton('edit', 'edit', L('열기', 'Open'))}${readOnly(o) ? '' : iconButton('remove', 'trash', L('삭제', 'Delete'))}${iconButton('close', 'close', L('닫기', 'Close'))}</header><p>${icon('clock')}<span>${e(whenText(o))}</span></p>${o.rrule ? `<p>${icon('repeat')}<span>${e(repeatText(o.rrule))}</span></p>` : ''}${o.location ? `<p>${icon('place')}<span>${e(o.location)}</span></p>` : ''}${o.attendees?.length ? `<p>${icon('people')}<span>${e(o.attendees.slice(0, 6).map((a) => a.name || a.email).join(', '))}${o.attendees.length > 6 ? ` +${o.attendees.length - 6}` : ''}</span></p>` : ''}${o.organizer ? `<p>${icon('user')}<span>${e(personFull({ name: o.organizerName, email: o.organizer }))}</span></p>` : ''}${o.description ? `<p>${icon('notes')}<span class="card-notes">${e(o.description.slice(0, 500))}</span></p>` : ''}<p>${icon('today')}<span class="muted">${e(collectionName({ ...calOf(o.calendarId), kind: 'calendar' }))}</span></p>`;
    document.body.append(card);
    const r = box.getBoundingClientRect();
    card.style.left = `${Math.max(8, r.right + 8 + card.offsetWidth < innerWidth ? r.right + 8 : r.left - card.offsetWidth - 8 > 0 ? r.left - card.offsetWidth - 8 : Math.min(r.left, innerWidth - card.offsetWidth - 8))}px`;
    card.style.top = `${Math.max(8, Math.min(r.top, innerHeight - card.offsetHeight - 8))}px`;
    const mine = card;
    const away = (event) => { if (mine.contains(event.target)) return; removeEventListener('pointerdown', away, true); if (card === mine) closeCard(); };
    setTimeout(() => addEventListener('pointerdown', away, true));
    card.addEventListener('click', (event) => { const act = event.target.closest('[data-act]')?.dataset.act; if (!act) return; closeCard(); if (act === 'edit') edit(o); if (act === 'remove') remove(o); });
  }
  body.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const at = { left: event.clientX, top: event.clientY };
    const box = event.target.closest('[data-event]');
    closeCard();
    if (box) { const o = find(box.dataset.event); if (o) menu(o, at); return; }
    const column = event.target.closest('.day-column');
    const date = event.target.closest('[data-date]')?.dataset.date;
    const slot = s().slotMinutes;
    const start = column ? fromDay(date).getTime() + Math.floor(minutesAt(column, event.clientY) / slot) * slot * MIN : 0;
    showMenu([
      { label: L('새 일정…', 'New event…'), icon: 'eventNew', run: () => create(start ? { start: wallText(start), end: wallText(start + 3600000) } : date ? { allDay: true, start: date, end: dayText(addDays(fromDay(date), 1)) } : {}) },
      { label: L('새 종일 일정…', 'New all-day event…'), icon: 'calDay', disabled: !date, run: () => create({ allDay: true, start: date, end: dayText(addDays(fromDay(date), 1)) }) },
      { label: L('오늘로', 'Go to today'), icon: 'today', run: () => commands.today() },
    ], at);
  });
  body.addEventListener('keydown', (event) => {
    const o = chosen && find(chosen);
    if (event.key === 'Enter' && o) { event.preventDefault(); closeCard(); edit(o); }
    if (event.key === 'Escape') closeCard();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); step(event.key === 'ArrowLeft' ? -1 : 1); }
  });
  body.addEventListener('wheel', (event) => { if (s().calendarView === 'month' && Math.abs(event.deltaY) > 20 && !wheeling) { wheeling = true; setTimeout(() => { wheeling = false; }, 260); step(event.deltaY > 0 ? 1 : -1); } }, { passive: true });
  let wheeling = false;

  host.addEventListener('click', attempt(async (event) => {
    const view = event.target.closest('[data-view]')?.dataset.view;
    if (view && view !== body.dataset.view) { ctx.updateSettings({ calendarView: view }); await load(); return; }
    const pick = event.target.closest('.mini-grid [data-day]');
    if (pick) { day = fromDay(pick.dataset.day); mini = day; await load(); return; }
    const act = event.target.closest('[data-act]')?.dataset.act;
    if (act === 'prev') step(-1);
    if (act === 'next') step(1);
    if (act === 'today') commands.today();
    if (act === 'mini-prev' || act === 'mini-next') { mini = new Date(mini.getFullYear(), mini.getMonth() + (act === 'mini-next' ? 1 : -1), 1); drawMini(); }
    const part = /^(mini-)?pick-(year|month)$/.exec(act ?? '');
    if (part) pickDatePart(event.target.closest('[data-act]'), part[2], part[1] ? mini : headDay(), goToMonth);
    if (act === 'add-calendar') { if (await openDialogKind('collection')) await load(); }
    if (act === 'calendar-menu') calendarMenu(calOf(event.target.closest('[data-calendar]').dataset.calendar), event.target.closest('button'));
  }));
  host.addEventListener('dblclick', (event) => {
    const button = event.target.closest('.date-part');
    const part = /^(mini-)?pick-(year|month)$/.exec(button?.dataset.act ?? '');
    if (part) typeDatePart(button, part[2], part[1] ? mini : headDay(), goToMonth);
  });
  host.querySelector('.cal-list').addEventListener('change', attempt(async (event) => { const { show } = event.target.dataset; if (show) { ctx.updateSettings({ [show]: event.target.checked }); return; } const c = calOf(event.target.closest('[data-calendar]')?.dataset.calendar); if (c) { c.visible = event.target.checked; await api('putItem', { kind: 'calendar', item: c }); await load(); } }));
  host.querySelector('.cal-list').addEventListener('contextmenu', (event) => { const r = event.target.closest('[data-calendar]'); if (r) { event.preventDefault(); calendarMenu(calOf(r.dataset.calendar), { left: event.clientX, top: event.clientY }); } });
  const calendarMenu = (c, at) => showMenu([
    { label: L('이름과 색…', 'Name and colour…'), icon: 'edit', run: attempt(async () => { if (await openDialogKind('collection', { item: c })) await load(); }) },
    { label: L('이것만 보기', 'Show only this'), icon: 'eye', run: attempt(async () => { for (const x of calendars) if ((x.visible !== false) !== (x.id === c.id)) await api('putItem', { kind: 'calendar', item: { ...x, visible: x.id === c.id } }); await load(); }) },
    { label: L('지금 새로 고침', 'Refresh now'), icon: 'sync', disabled: !c.source || c.source.kind === 'local', run: attempt(async () => { await api('refreshCollections'); await load(); }) },
    { label: L('파일로 내보내기…', 'Export to a file…'), icon: 'exportFile', run: attempt(() => exportItems('ics', { parent: c.id })) },
    { label: L('파일에서 가져오기…', 'Import from a file…'), icon: 'importFile', disabled: c.source?.kind === 'ics', run: attempt(async () => { await importFiles({ accept: '.ics', parent: c.id }); await load(); }) },
    'sep',
    { label: L('삭제', 'Delete'), icon: 'trash', danger: true, disabled: c.id === 'calendar', run: attempt(async () => { if (await confirmDialog({ title: L('캘린더 삭제', 'Delete calendar'), message: L(`"${collectionName({ ...c, kind: 'calendar' })}" 캘린더를 삭제할까요?`, `Delete the calendar “${collectionName({ ...c, kind: 'calendar' })}”?`), detail: c.source?.kind && c.source.kind !== 'local' ? L('서버의 일정은 그대로 남습니다.', 'The events on the server stay.') : L('안의 일정도 모두 지워집니다. 되돌릴 수 없습니다.', 'Its events are deleted too. This cannot be undone.'), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) === 'yes') { await api('deleteItem', { id: c.id }); await load(); } }) },
  ], at);

  splitter(host.querySelector('.split'), { get: () => s().leftWidth, set: (v) => grid.style.setProperty('--folders', `${v}px`), done: (v) => ctx.updateSettings({ leftWidth: v }, { quiet: true }), min: 200, max: 480 });
  const layout = () => { grid.classList.toggle('no-folders', !s().leftOpen); grid.style.setProperty('--folders', `${Math.max(200, s().leftWidth)}px`); };
  let sized = 0;
  new ResizeObserver(() => { clearTimeout(sized); sized = setTimeout(() => { if (host.offsetWidth && calendars.length) draw(); }, 60); }).observe(body);
  // The line of the present moves on.
  setInterval(() => { const line = host.offsetWidth && body.querySelector('.now-line'); if (line) line.style.top = `${((Date.now() - startOfDay()) / 3600000) * hourHeight()}px`; }, 60000);

  const commands = {
    newEvent: () => create(), newMeeting: () => create({ attendees: [] }), today: () => { day = startOfDay(); mini = day; scrolled = false; load(); }, previous: () => step(-1), next: () => step(1),
    delete: () => { const o = chosen && find(chosen); if (o && !readOnly(o)) remove(o); },
    print: () => import('../print.js').then((p) => p.printCalendar(s().calendarView, range[0], range[1], events, heading())),
    refresh: attempt(async () => { await api('refreshCollections'); await load(); }),
    addCalendar: attempt(async () => { if (await openDialogKind('collection')) await load(); }),
  };
  return {
    el: host, commands, create, load, go: (d) => { day = startOfDay(d); mini = day; return load(); },
    show() { layout(); load(); body.focus({ preventScroll: true }); },
    settingsChanged() { layout(); load(); },
    news(what) { if (what.has('calendar') || what.has('lists')) load(); },
    status: () => `${L('일정', 'Events')} ${events.length}`,
    setSearch(text) { search = text.trim().toLowerCase(); load(); },
    events: () => events, hasSelection: () => Boolean(chosen && find(chosen)),
  };
}
