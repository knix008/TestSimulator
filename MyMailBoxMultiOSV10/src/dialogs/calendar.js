// The event window (time, repeating, people, reminder), adding a calendar or address book from a
// server or a file, and the reminders that are due.
import { api, errorText } from '../core.js';
import { attempt, ctx, mailAccounts } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { formHtml, readForm, iconButton, textButton, optionsHtml, switchHtml, row, emptyHtml } from '../ui/formkit.js';
import { REMINDERS, SHOW_AS, reminderText, collectionName, PALETTE, DAYS, weekdayName, parseRule, addDays, dayText, fromDay, wallText, zone, parsePeople, validEmail, whenText, dateText } from '../format.js';
import { catsHtml, toggleCat, avatarHtml } from './people.js';
import { openDialogKind } from './open.js';
import { importFiles } from '../mail/files.js';
import { placeMap } from '../ui/map.js';

const STATUS = () => ({ ACCEPTED: ['check', L('수락', 'Accepted')], TENTATIVE: ['question', L('미정', 'Tentative')], DECLINED: ['close', L('거절', 'Declined')], 'NEEDS-ACTION': ['hourglass', L('답장 없음', 'No answer')] });

/** The end shown for an all-day event is its last day; the engine keeps the day after. */
const shownEnd = (ev) => (ev.allDay ? dayText(addDays(fromDay(ev.end), -1)) : ev.end);

function ruleParts(rrule, start) {
  const r = parseRule(rrule);
  return {
    freq: r.freq, interval: r.interval, days: r.days.length ? r.days : [DAYS[new Date(start).getDay()]],
    monthly: r.freq === 'MONTHLY' && r.byday ? 'day' : 'date', end: r.until ? 'until' : r.count ? 'count' : 'never', count: r.count || 10,
    until: r.until || dayText(addDays(new Date(start), 90)),
  };
}
function ruleText(p, start, allDay) {
  if (!p.freq) return '';
  const d = new Date(start);
  const out = [`FREQ=${p.freq}`];
  if (p.interval > 1) out.push(`INTERVAL=${p.interval}`);
  if (p.freq === 'WEEKLY') out.push(`BYDAY=${DAYS.filter((x) => p.days.includes(x)).join(',') || DAYS[d.getDay()]}`);
  if (p.freq === 'MONTHLY') { const n = Math.ceil(d.getDate() / 7); out.push(p.monthly === 'day' ? `BYDAY=${n > 4 ? -1 : n}${DAYS[d.getDay()]}` : `BYMONTHDAY=${d.getDate()}`); }
  if (p.end === 'count') out.push(`COUNT=${Math.max(1, p.count)}`);
  // Until the end of that day where the user is, in the form the event's start has.
  if (p.end === 'until') out.push(`UNTIL=${allDay ? p.until.replace(/-/g, '') : new Date(`${p.until}T23:59:59`).toISOString().replace(/[-:]|\.\d+/g, '')}`);
  return out.join(';');
}

/** { event } a new or changed one; { id, key, startMs, endMs } an occurrence of a stored one. */
export async function eventDialog({ id = '', key = '', startMs = 0, endMs = 0, event: given = null }, size) {
  const calendars = (await api('items', { kind: 'calendar' })).filter((c) => c.source?.kind !== 'ics');
  const stored = id ? await api('event', { id }) : null;
  const base = stored ?? { calendarId: calendars[0]?.id ?? 'calendar', title: '', location: '', geo: '', description: '', allDay: false, tz: zone(), rrule: '', reminder: ctx.settings().defaultReminder, showAs: 'busy', categories: [], private: false, importance: 1, attendees: [], ...given };
  const repeats = Boolean(stored?.rrule);
  // One day of a repeating event: its own times and changes are shown.
  const ev = structuredClone(repeats && key ? { ...base, ...(base.overrides?.[key] ?? {}), rrule: base.rrule } : base);
  if (repeats && key && !base.overrides?.[key]) {
    // In the zone the series was made in, so that a change for all of it stays exact.
    const length = new Date(base.end) - new Date(base.start);
    ev.start = key; ev.end = base.allDay ? dayText(new Date(`${key.slice(0, 10)}T00:00`).getTime() + length + 3600000) : wallText(new Date(key).getTime() + length);
  } else if (stored && !repeats && !ev.allDay && startMs) { ev.start = wallText(startMs); ev.end = wallText(endMs); ev.tz = zone(); }
  const readOnly = Boolean(stored && !calendars.some((c) => c.id === ev.calendarId));
  const mine = mailAccounts().map((a) => a.email.toLowerCase());
  const guest = Boolean(ev.organizer && !mine.includes(ev.organizer.toLowerCase()));
  let rule = ruleParts(ev.rrule, ev.start);
  let result = null;
  let busy = [];
  await openDialog({
    id: 'event', icon: 'eventNew', ...size, title: stored ? (ev.attendees.length ? L('모임', 'Meeting') : L('일정', 'Event')) : ev.attendees.length ? L('새 모임', 'New meeting') : L('새 일정', 'New event'), className: 'event-dialog',
    body: '<div class="event-form"></div>',
    buttons: [...(stored && !readOnly ? [{ id: 'delete', label: L('삭제', 'Delete'), icon: 'trash', danger: true }] : []), { id: 'export', label: L('파일로…', 'To a file…'), icon: 'exportFile' }, { id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, ...(readOnly ? [] : [{ id: 'ok', label: ev.attendees.length && !guest ? L('저장하고 보내기', 'Save and send') : L('저장', 'Save'), icon: 'check', primary: true }])],
    onMount: (box) => {
      const form = box.querySelector('.event-form');
      const repeatHtml = () => (rule.freq ? `<span class="repeat-more"><input type="number" data-r="interval" min="1" max="99" value="${rule.interval}" data-unit="${{ DAILY: L('일마다', 'day(s)'), WEEKLY: L('주마다', 'week(s)'), MONTHLY: L('개월마다', 'month(s)'), YEARLY: L('년마다', 'year(s)') }[rule.freq]}"/>
        ${rule.freq === 'WEEKLY' ? `<span class="day-picks">${DAYS.map((d, i) => `<button type="button" class="day-pick ${rule.days.includes(d) ? 'on' : ''}" data-day="${d}">${e(weekdayName(i, 'narrow'))}</button>`).join('')}</span>` : ''}
        ${rule.freq === 'MONTHLY' ? `<select data-r="monthly">${optionsHtml([['date', L(`매월 ${new Date(ev.start).getDate()}일`, `Day ${new Date(ev.start).getDate()}`)], ['day', (() => { const d = new Date(ev.start); const n = Math.ceil(d.getDate() / 7); return n > 4 ? L(`마지막 ${weekdayName(d.getDay(), 'long')}`, `Last ${weekdayName(d.getDay(), 'long')}`) : L(`${['첫', '둘', '셋', '넷'][n - 1]}째 ${weekdayName(d.getDay(), 'long')}`, `${['First', 'Second', 'Third', 'Fourth'][n - 1]} ${weekdayName(d.getDay(), 'long')}`); })()]], rule.monthly)}</select>` : ''}
        <select data-r="end">${optionsHtml([['never', L('계속', 'Forever')], ['until', L('이 날까지', 'Until')], ['count', L('횟수만큼', 'A number of times')]], rule.end)}</select>${rule.end === 'until' ? `<input type="date" data-r="until" value="${rule.until}"/>` : rule.end === 'count' ? `<input type="number" data-r="count" min="1" max="999" value="${rule.count}" data-unit="${L('번', 'times')}"/>` : ''}</span>` : '');
      const peopleHtml = () => ev.attendees.map((a, i) => { const s = STATUS()[a.status] ?? STATUS()['NEEDS-ACTION']; return `<div class="pick-row flat">${avatarHtml({ name: a.name || a.email })}<span class="grow two-lines"><b>${e(a.name || a.email)}</b><small class="muted">${icon(s[0], 'icon tiny')} ${s[1]}${busy.length ? '' : ''}</small></span>${guest ? '' : `<button type="button" class="small-button ${a.optional ? '' : 'on'}" data-optional="${i}">${a.optional ? L('선택', 'Optional') : L('필수', 'Required')}</button>${iconButton(`drop:${i}`, 'close', L('빼기', 'Remove'))}`}</div>`; }).join('');
      const map = placeMap({ language: () => getLanguage(), choose: readOnly ? null : (p) => { box.take(); ev.location = p.text; ev.geo = p.geo; const el = form.querySelector('[data-f="location"]'); if (el) el.value = p.text; } });
      const draw = () => {
        const cal = calendars.map((c) => [c.id, collectionName({ ...c, kind: 'calendar' }), 'today']);
        form.innerHTML = `<input type="text" class="event-title" data-f="title" value="${e(ev.title)}" placeholder="${L('제목', 'Title')}" ${stored ? '' : 'autofocus'}/>
          <div class="event-columns"><section class="form-rows">
          ${row('clock', L('시작', 'Starts'), `<input type="${ev.allDay ? 'date' : 'datetime-local'}" data-f="start" value="${e(ev.allDay ? ev.start.slice(0, 10) : ev.start.slice(0, 16))}"/>`)}
          ${row('clock', L('끝', 'Ends'), `<input type="${ev.allDay ? 'date' : 'datetime-local'}" data-f="end" value="${e(ev.allDay ? shownEnd(ev).slice(0, 10) : ev.end.slice(0, 16))}"/>`)}
          ${row('calDay', L('종일', 'All day'), switchHtml('data-f="allDay"', ev.allDay))}
          ${row('repeat', L('반복', 'Repeat'), `<select data-r="freq">${optionsHtml([['', L('안 함', 'Never')], ['DAILY', L('매일', 'Daily')], ['WEEKLY', L('매주', 'Weekly')], ['MONTHLY', L('매월', 'Monthly')], ['YEARLY', L('매년', 'Yearly')]], rule.freq)}</select>`)}${repeatHtml()}
          ${formHtml([{ id: 'location', label: L('장소', 'Location'), icon: 'place', value: ev.location }, { id: 'reminder', label: L('미리 알림', 'Reminder'), icon: 'bell', type: 'select', value: ev.reminder, options: [...new Set([...REMINDERS, ev.reminder])].sort((a, b) => a - b).map((m) => [m, reminderText(m)]) }, { id: 'showAs', label: L('표시', 'Show as'), icon: 'calWork', type: 'select', value: ev.showAs || 'busy', options: SHOW_AS() }, { id: 'calendarId', label: L('캘린더', 'Calendar'), icon: 'today', type: 'select', value: ev.calendarId, options: cal }, { id: 'private', label: L('비공개', 'Private'), icon: 'privateMark', type: 'switch', value: ev.private }, { id: 'important', label: L('중요', 'Important'), icon: 'importanceHigh', type: 'switch', value: ev.importance === 2 }])}
          </section><section class="event-people"><h4 class="form-title">${icon('people')}<span class="grow">${L('참석자', 'People')}</span>${guest ? '' : iconButton('book', 'contactCard', L('주소록에서', 'From the address book'))}</h4>${guest ? `<p class="muted">${L('주최자', 'Organizer')}: ${e(ev.organizerName || ev.organizer)}</p>` : `<input type="text" class="attendee-input" data-own-enter placeholder="${L('이메일 주소를 적고 Enter', 'An e-mail address, then Enter')}" list="attendee-list" autocomplete="off" spellcheck="false"/><datalist id="attendee-list"></datalist>`}${ev.attendees.length ? `<div class="pick-list attendees" aria-label="${L('초대한 사람', 'People invited')}">${peopleHtml()}</div>` : ''}<p class="busy-note people-note"></p><p class="busy-note same-time"></p><div class="map-place"></div></section></div>
          <div class="event-low"><div>${catsHtml(ev.categories)}</div><textarea data-f="description" rows="5" placeholder="${L('메모', 'Notes')}">${e(ev.description)}</textarea></div>`;
        if (readOnly) form.querySelectorAll('input,select,textarea,button').forEach((x) => { x.disabled = true; });
        const ok = box.querySelector('[data-dialog-button="ok"] span');
        form.querySelector('.map-place').append(map.element);
        if (ok) ok.textContent = ev.attendees.length && !guest ? L('저장하고 보내기', 'Save and send') : L('저장', 'Save');
        checkBusy();
      };
      box.take = () => {
        const v = readForm(form);
        ev.title = v.title; ev.location = v.location; ev.description = v.description; ev.reminder = Number(v.reminder); ev.showAs = v.showAs; ev.calendarId = v.calendarId ?? ev.calendarId; ev.private = v.private; ev.importance = v.important ? 2 : 1;
        if (v.start) { ev.start = v.start; }
        if (v.end) ev.end = ev.allDay ? dayText(addDays(fromDay(v.end), 1)) : v.end;
        for (const el of form.querySelectorAll('[data-r]')) rule[el.dataset.r] = el.type === 'number' ? Number(el.value) : el.value;
      };
      const span = () => new Date(ev.allDay ? `${ev.end}T00:00` : ev.end) - new Date(ev.allDay ? `${ev.start}T00:00` : ev.start);
      /** What else is on at that time. */
      const checkBusy = attempt(async () => {
        const from = new Date(ev.allDay ? `${ev.start}T00:00` : ev.start).getTime();
        const to = new Date(ev.allDay ? `${ev.end}T00:00` : ev.end).getTime();
        if (!(to > from) || to - from > 40 * 86400000) return;
        busy = (await api('events', { from, to })).filter((o) => o.id !== ev.id && o.startMs < to && o.endMs > from && !o.cancelled && o.showAs !== 'free' && !o.allDay);
        const el = form.querySelector('.same-time');
        if (el) el.innerHTML = busy.length ? `${icon('warning', 'icon tiny')}<span>${e(L(`같은 시간에: ${busy.slice(0, 3).map((o) => o.title).join(', ')}`, `At the same time: ${busy.slice(0, 3).map((o) => o.title).join(', ')}`))}</span>` : '';
      });
      const seek = (typing) => { if (ctx.settings().placeMap) map.look(ev.location, ev.geo, typing); };
      form.addEventListener('change', (event) => {
        const f = event.target.dataset?.f;
        if (f === 'location') { box.take(); seek(false); }
        const r = event.target.dataset?.r;
        const before = { start: ev.start, end: ev.end, length: span(), allDay: ev.allDay };
        if (f === 'start' || f === 'end') {
          box.take();
          if (f === 'start') { const s = new Date(ev.allDay ? `${ev.start}T00:00` : ev.start).getTime() + before.length; ev.end = ev.allDay ? dayText(s) : wallText(s); if (!ruleParts(ev.rrule, before.start).days.some((d) => !rule.days.includes(d)) && rule.freq === 'WEEKLY' && rule.days.length === 1) rule.days = [DAYS[new Date(ev.start).getDay()]]; } else if (span() <= 0) { ev.end = ev.allDay ? dayText(addDays(fromDay(ev.start), 1)) : wallText(new Date(ev.start).getTime() + 1800000); }
          draw();
        } else if (f === 'allDay') {
          box.take();
          ev.allDay = event.target.checked;
          if (ev.allDay) { const last = new Date(before.end); ev.start = before.start.slice(0, 10); ev.end = dayText(addDays(last, 1)); } else { ev.start = `${before.start.slice(0, 10)}T09:00`; ev.end = `${dayText(addDays(fromDay(before.end), -1))}T10:00`; ev.tz = zone(); }
          draw();
        } else if (r) { box.take(); draw(); }
      });
      form.addEventListener('click', attempt(async (event) => {
        if (toggleCat(event, ev)) return;
        const day = event.target.closest('[data-day]');
        const opt = event.target.closest('[data-optional]');
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (day) { box.take(); const d = day.dataset.day; rule.days = rule.days.includes(d) ? rule.days.filter((x) => x !== d) : [...rule.days, d]; draw(); }
        if (opt) { box.take(); const a = ev.attendees[Number(opt.dataset.optional)]; a.optional = !a.optional; draw(); }
        if (act?.startsWith('drop:')) { box.take(); ev.attendees.splice(Number(act.slice(5)), 1); draw(); }
        if (act === 'book') { box.take(); const r = await openDialogKind('addressbook', { fields: ['required', 'optional'] }); if (r) { await add(r.required, false); await add(r.optional, true); } }
      }));
      const add = async (list, optional = false) => {
        // Words without an address stay in the field, with a word about what is missing.
        if (!list.some((x) => x.email.startsWith('group:') || validEmail(x.email))) { const el = form.querySelector('.people-note'); if (el && list.length) el.innerHTML = `${icon('warning', 'icon tiny')} <span>${L('이메일 주소를 적으세요. 이름은 아래 목록이나 주소록에서 고릅니다.', 'Enter an e-mail address; choose names from the list or the address book.')}</span>`; return false; }
        for (const x of list) {
          // A group stands for its members.
          const people = x.email.startsWith('group:') ? (await api('item', { id: x.email.slice(6) }))?.members ?? [] : [x];
          for (const y of people.map((m) => (typeof m === 'string' ? { name: '', email: m } : m))) if (validEmail(y.email) && !ev.attendees.some((a) => a.email.toLowerCase() === y.email.toLowerCase())) ev.attendees.push({ name: y.name ?? '', email: y.email, status: 'NEEDS-ACTION', optional });
        }
        draw();
        form.querySelector('.attendee-input')?.focus();
        return true;
      };
      box.addLeft = async () => { const x = form.querySelector('.attendee-input')?.value.trim(); return !x || add(parsePeople(x)); };
      form.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing && event.target.classList.contains('attendee-input') && event.target.value.trim()) { event.preventDefault(); event.stopPropagation(); box.take(); add(parsePeople(event.target.value)); } }, true);
      form.addEventListener('input', attempt(async (event) => {
        if (event.target.dataset?.f === 'location') { box.take(); ev.geo = ''; seek(true); return; }
        if (!event.target.classList.contains('attendee-input')) return;
        const q = event.target.value;
        if (event.inputType === 'insertReplacementText' || !event.inputType) { if (validEmail(parsePeople(q)[0]?.email ?? '')) { box.take(); await add(parsePeople(q)); } return; }
        const found = (await api('suggest', { text: q })).filter((x) => !x.group);
        const dl = form.querySelector('#attendee-list');
        if (dl) dl.innerHTML = found.map((x) => `<option value="${e(x.name ? `${x.name} <${x.email}>` : x.email)}"></option>`).join('');
      }));
      draw();
      seek(false);
    },
    onButton: async (b, box) => {
      box.take();
      if (b === 'export') { const { exportItems } = await import('../mail/files.js'); if (stored) await exportItems('ics', { id: ev.id }); else ctx.notify('info', L('먼저 저장하세요', 'Save it first')); return false; }
      const account = mailAccounts().find((a) => a.email.toLowerCase() === ev.organizer?.toLowerCase()) ?? mailAccounts()[0];
      const scopes = async (title, yes) => {
        if (!repeats) return 'all';
        const a = await confirmDialog({ title, icon: 'repeat', message: L('반복되는 일정입니다. 어디까지 적용할까요?', 'This is a repeating event. Change how much of it?'), yes, no: L('이 일정만', 'This one only'), extra: { label: L('이 날부터', 'This and later'), icon: 'repeat' } });
        return { yes: 'all', no: 'this', extra: 'following' }[a] ?? null;
      };
      // An address still in the field is meant to be invited, too.
      if (b === 'ok' && !(await box.addLeft())) return false;
      try {
        if (b === 'delete') {
          const scope = await scopes(L('일정 삭제', 'Delete event'), L('모두', 'All of them'));
          if (!scope) return false;
          if (!repeats && await confirmDialog({ title: L('일정 삭제', 'Delete event'), message: L(`"${ev.title}" 일정을 삭제할까요?`, `Delete “${ev.title}”?`), detail: ev.attendees.length && !guest ? L('참석자에게 취소를 알립니다.', 'The people invited are told that it is cancelled.') : '', yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) !== 'yes') return false;
          await api('deleteEvent', { id: ev.id, scope, key, tell: ev.attendees.length > 0 && !guest, accountId: account?.id ?? 0 });
          result = 'deleted';
          return true;
        }
        if (!ev.title.trim()) ev.title = L('제목 없음', 'Untitled');
        ev.rrule = ruleText(rule, ev.start, ev.allDay);
        if (!ev.allDay) ev.tz ||= zone();
        const scope = await scopes(L('일정 저장', 'Save event'), L('모두', 'All of them'));
        if (!scope) return false;
        const invite = ev.attendees.length > 0 && !guest;
        if (invite && !account) throw new Error('no-account|');
        const out = structuredClone(ev);
        if (scope === 'this') out.rrule = '';
        result = await api('saveEvent', { event: out, scope, key, invite, accountId: account?.id ?? 0 });
        return true;
      } catch (error) { await ctx.fail(error); return false; }
    },
  });
  return result;
}

/** A calendar or address book: a new one here, one on a CalDAV/CardDAV server, or a subscription to an .ics address. */
export async function collectionDialog({ contacts = false, item = null }, size) {
  let mode = 'local';
  let found = null;
  let done = null;
  const presets = await api('presets').catch(() => []);
  const urls = presets.filter((x) => (contacts ? x.carddav : x.caldav));
  const word = contacts ? L('주소록', 'address book') : L('캘린더', 'calendar');
  await openDialog({
    id: 'collection', icon: contacts ? 'contactCard' : 'today', ...size, title: item ? L(`${word} 설정`, `${contacts ? 'Address book' : 'Calendar'} settings`) : L(`${word} 추가`, `Add ${contacts ? 'an' : 'a'} ${word}`),
    body: `${item ? '' : `<div class="tabs" role="tablist">${[['local', 'desktop', L('이 컴퓨터에', 'On this computer')], ['dav', 'server', contacts ? 'CardDAV' : 'CalDAV'], ...(contacts ? [] : [['ics', 'hyperlink', L('인터넷 캘린더 구독', 'Subscribe')]]), ['file', 'importFile', L('파일에서', 'From a file')]].map(([m, g, n]) => `<button type="button" class="tab" data-tab="${m}">${icon(g)}<span>${n}</span></button>`).join('')}</div>`}<div class="collection-form"></div><div class="add-result" aria-live="polite"></div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: item ? L('저장', 'Save') : L('추가', 'Add'), icon: 'check', primary: true }],
    onMount: (box) => {
      const form = box.querySelector('.collection-form');
      box.say = (html) => { box.querySelector('.add-result').innerHTML = html; };
      const draw = () => {
        box.querySelectorAll('[data-tab]').forEach((t) => t.classList.toggle('active', t.dataset.tab === mode));
        const color = { id: 'color', label: L('색', 'Colour'), icon: 'palette', type: 'colors', value: item?.color ?? PALETTE[Math.floor(Math.random() * PALETTE.length)], wide: true };
        form.innerHTML = `<div class="form-rows">${formHtml(mode === 'local' ? [{ id: 'name', label: L('이름', 'Name'), icon: 'edit', value: item ? collectionName({ ...item, kind: contacts ? 'book' : 'calendar' }) : '', autofocus: true }, contacts ? null : color]
          : mode === 'ics' ? [{ id: 'name', label: L('이름', 'Name'), icon: 'edit', value: '' }, { id: 'url', label: L('주소', 'Address'), icon: 'hyperlink', value: '', placeholder: 'https://…/calendar.ics' }, color, { type: 'note', label: L('읽기 전용으로 보이고 때마다 새로 받습니다. 공휴일이나 학사 일정처럼 공개된 캘린더에 쓰세요.', 'Shown read-only and fetched again from time to time: for public calendars such as holidays.') }]
            : mode === 'file' ? [{ type: 'note', label: contacts ? L('vCard(.vcf)나 CSV 파일의 연락처를 가져옵니다.', 'Imports contacts from vCard (.vcf) or CSV files.') : L('iCalendar(.ics) 파일의 일정을 가져옵니다.', 'Imports events from iCalendar (.ics) files.'), icon: 'importFile' }]
              : [{ id: 'service', label: L('서비스', 'Service'), icon: 'globe', type: 'select', value: '', options: [['', L('직접 입력', 'Type the address')], ...urls.map((x) => [contacts ? x.carddav : x.caldav, x.name])] }, { id: 'url', label: L('서버 주소', 'Server address'), icon: 'server', value: '', placeholder: 'https://dav.example.com/' }, { id: 'user', label: L('사용자 이름', 'User name'), icon: 'user', value: mailAccounts()[0]?.email ?? '' }, { id: 'password', label: L('암호 (앱 암호)', 'Password (app password)'), icon: 'lock', type: 'password', value: '' }])}</div>${found ? `<div class="pick-list">${found.map((c, i) => `<label class="pick-row flat"><input type="checkbox" data-found="${i}" checked/><i class="cat-dot" style="background:${e(c.color || '#888888')}"></i><span class="grow">${e(c.name || c.url)}</span></label>`).join('')}</div>` : ''}`;
      };
      box.addEventListener('click', (event) => { const t = event.target.closest('[data-tab]'); if (t) { mode = t.dataset.tab; found = null; box.say(''); draw(); } });
      form.addEventListener('change', (event) => { if (event.target.dataset.f === 'service') form.querySelector('[data-f="url"]').value = event.target.value; });
      box.draw = draw;
      draw();
    },
    onButton: async (b, box) => {
      const v = readForm(box);
      const kind = contacts ? 'book' : 'calendar';
      try {
        if (mode === 'local') { if (!v.name.trim()) { box.querySelector('[data-f="name"]').focus(); return false; } done = await api('putItem', { kind, item: { visible: true, source: { kind: 'local' }, ...item, name: v.name.trim(), color: v.color ?? item?.color ?? '' } }); return true; }
        if (mode === 'file') { done = await importFiles({ accept: contacts ? '.vcf,.csv' : '.ics' }); return Boolean(done); }
        box.say(`<p class="test-line">${icon('sync', 'icon spin')}<span>${L('서버에 연결하는 중…', 'Connecting…')}</span></p>`);
        if (mode === 'ics') { if (!/^(https?|webcal):\/\//i.test(v.url)) throw new Error('address|'); done = await api('putItem', { kind, item: { name: v.name.trim() || new URL(v.url.replace(/^webcal/i, 'https')).hostname, color: v.color, visible: true, source: { kind: 'ics', url: v.url.trim() } } }); await api('refreshCollections'); return true; }
        const login = { url: v.url.trim(), user: v.user.trim(), password: v.password, contacts };
        if (!found) {
          const keep = v;
          found = await api('connectDav', login);
          box.draw();
          for (const k of ['service', 'url', 'user', 'password']) { const el = box.querySelector(`[data-f="${k}"]`); if (el) el.value = keep[k]; }
          box.say(found.length ? `<p class="test-line good">${icon('check')}<span>${L('추가할 것을 고르고 "추가"를 누르세요.', 'Choose which to add and press “Add”.')}</span></p>` : `<p class="test-line bad">${icon('error')}<span>${L('이 서버에서 찾은 것이 없습니다.', 'Nothing was found on this server.')}</span></p>`);
          if (!found.length) found = null;
          return false;
        }
        done = await api('connectDav', { ...login, chosen: [...box.querySelectorAll('[data-found]')].filter((x) => x.checked).map((x) => found[Number(x.dataset.found)].url) });
        return true;
      } catch (error) { box.say(`<p class="test-line bad">${icon('error')}<span>${e(errorText(error))}</span></p>`); return false; }
    },
  });
  return done;
}

export async function remindersDialog(p, size) {
  await openDialog({
    id: 'reminders', icon: 'bell', ...size, className: 'reminders-dialog',
    body: `<div class="pick-list reminders"></div><div class="form-rows">${formHtml([{ id: 'minutes', label: L('다시 알림', 'Remind me again'), icon: 'snooze', type: 'select', value: 5, options: [5, 10, 15, 30, 60, 120, 1440].map((m) => [m, m < 60 ? L(`${m}분 뒤`, `in ${m} min`) : m < 1440 ? L(`${m / 60}시간 뒤`, `in ${m / 60} h`) : L('내일', 'tomorrow')]) }])}</div>`,
    buttons: [{ id: 'later', label: L('나중에', 'Snooze'), icon: 'snooze' }, { id: 'dismiss', label: L('모두 닫기', 'Dismiss all'), icon: 'check', primary: true }],
    onMount: (box, close) => {
      const list = box.querySelector('.reminders');
      box.keys = [];
      const draw = attempt(async () => {
        const all = await api('reminders');
        box.keys = all.map((r) => r.key);
        if (!all.length) { close('cancel'); return; }
        list.innerHTML = all.map((r) => `<div class="pick-row flat" data-key="${e(r.key)}">${icon({ event: 'today', task: 'taskNew', mail: 'flag' }[r.kind])}<span class="grow two-lines"><b>${e(r.title || L('제목 없음', 'Untitled'))}</b><small class="muted">${e(r.kind === 'event' ? whenText({ startMs: r.at, endMs: r.end, allDay: r.allDay }) : dateText(r.at, { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}${r.location ? ` · ${e(r.location)}` : ''}</small></span>${r.kind === 'task' ? textButton('done', 'check', L('완료', 'Done')) : ''}${iconButton('close', 'close', L('닫기', 'Dismiss'))}</div>`).join('') || emptyHtml('bell', L('알림이 없습니다', 'No reminders'));
      });
      list.addEventListener('click', attempt(async (event) => {
        const act = event.target.closest('[data-act]')?.dataset.act;
        const key = event.target.closest('[data-key]')?.dataset.key;
        if (act === 'done') await api('finishTask', { id: key.split(':')[1], done: true });
        if (act === 'close') await api('snoozeReminders', { keys: [key], minutes: 0 });
        if (act) await draw();
      }));
      draw();
    },
    onButton: async (b, box) => { await api('snoozeReminders', { keys: box.keys, minutes: b === 'later' ? Number(readForm(box).minutes) : 0 }); return true; },
  });
  return null;
}
