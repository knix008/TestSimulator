// Working time: every day of everybody, the sums, and the rules they come from.
import { L, dayNames, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, form, grid, say } from './ui.js';
import { del, get, may, post, put, query } from './api.js';
import { badge, csv, empty, head, rowsDo, saveFile, table, today } from './kit.js';
import { suggest } from './departments.js';

let host; let app; let f = {}; let tab = 'days'; let data = { days: [], people: [] }; let rules = null; let timer = 0; let asked = 0;
const STATE = () => ({ ok: ['granted', L('정상', 'Fine')], late: ['denied', L('지각', 'Late')], early: ['denied', L('조퇴', 'Left early')], absent: ['alarm', L('결근', 'Absent')], leave: ['info', L('휴가', 'Leave')], holiday: ['info', L('공휴일', 'Holiday')], off: ['info', L('휴무', 'Day off')], extra: ['granted', L('휴일 근무', 'Worked on a day off')], incomplete: ['denied', L('기록 부족', 'Incomplete')], '': ['info', L('진행 중', 'Going on')] });
const LEAVES = () => ({ annual: L('연차', 'Annual leave'), am: L('오전 반차', 'Morning off'), pm: L('오후 반차', 'Afternoon off'), sick: L('병가', 'Sick leave'), trip: L('출장', 'Business trip'), other: L('기타', 'Other') });
const hm = (m) => (m ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : '–');

export async function draw(h, a) {
  host = h; app = a; tab = ['sums', 'rules'].includes(a.filters.tab) ? a.filters.tab : 'days';
  f = { from: a.filters.from ?? `${today().slice(0, 8)}01`, to: a.filters.to ?? today(), department: a.filters.department ?? '', person: a.filters.person ?? '' };
  const t = (v, g, n) => `<button type="button" class="btn ${tab === v ? 'on' : ''}" data-tab="${v}">${icon(g)}<span>${n}</span></button>`;
  const i = (k, label, type, more = '') => `<label><span>${label}</span><input type="${type}" data-f="${k}" value="${esc(f[k])}" ${more}></label>`;
  const op = may('operator', 'attendance');
  host.innerHTML = `${head(L('근태', 'Working time'), `<span class="segment">${t('days', 'calendar', L('일별', 'By day'))}${t('sums', 'report', L('집계', 'Sums'))}${t('rules', 'clock', L('근무 규칙', 'Rules'))}</span>${tab === 'rules' ? '' : `${op ? button('stamp', 'pen', L('출입 보정', 'Add an entry')) + button('leave', 'plus', L('휴가 등록', 'Add leave')) : ''}${button('export', 'export', L('CSV 내보내기', 'Export CSV'))}`}`)}
    ${tab === 'rules' ? '<div class="halves"></div>' : `<div class="filters labelled">${i('from', L('시작일', 'From'), 'date')}${i('to', L('종료일', 'To'), 'date')}${i('department', L('부서', 'Department'), 'text', 'list="ways"')}<datalist id="ways"></datalist>${i('person', L('사용자', 'Person'), 'text')}<output></output></div><section class="card scroll" id="rows"></section>`}`; suggest(host);
  host.addEventListener('input', (e) => { const k = e.target.dataset.f; if (!k) return; f[k] = e.target.value; clearTimeout(timer); timer = setTimeout(load, 250); });
  host.addEventListener('click', act);
  if (tab !== 'rules') rowsDo($('#rows', host), (id) => { if (tab === 'days') { const r = data.days[id]; app.go('events', { text: r.pin, from: r.day, to: r.day }); } else app.go('attendance', { ...f, person: data.people[id].name }); });
  await load();
}
/** For the menu of the right button. */
export function context(at) {
  const i = at.closest('#rows [data-row]')?.dataset.row; if (i === undefined) return []; const r = (tab === 'days' ? data.days : data.people)[i]; if (!r) return [];
  return [...(tab === 'days' ? [{ icon: 'events', label: L('이날의 출입 기록', 'Events of this day'), run: () => app.go('events', { text: r.pin, from: r.day, to: r.day }) }] : []), ...(tab === 'days' ? [{ icon: 'person', label: L('이 사람만 보기', 'Only this person'), run: () => app.go('attendance', { ...f, person: r.name }) }, { icon: 'report', label: L('이 사람의 집계', 'Sums of this person'), run: () => app.go('attendance', { ...f, person: r.name, tab: 'sums' }) }] : [{ icon: 'calendar', label: L('날마다 보기', 'Day by day'), run: () => app.go('attendance', { ...f, person: r.name }) }])];
}
const dayColumns = () => [{ label: L('날짜', 'Day'), cell: (r) => esc(r.day) }, { label: L('이름', 'Name'), cell: (r) => `<b>${esc(r.name)}</b>` }, { label: L('부서', 'Department'), cell: (r) => esc(r.department || '–') }, { label: L('상태', 'State'), cell: (r) => badge(...STATE()[r.state]) },
  { label: L('출근', 'In'), cls: 'n', cell: (r) => esc(r.first ?? '–') }, { label: L('퇴근', 'Out'), cls: 'n', cell: (r) => esc(r.last ?? '–') }, { label: L('근무', 'Worked'), cls: 'n', cell: (r) => hm(r.worked) }, { label: L('지각', 'Late'), cls: 'n', cell: (r) => hm(r.late) }, { label: L('조퇴', 'Early'), cls: 'n', cell: (r) => hm(r.early) }, { label: L('연장', 'Overtime'), cls: 'n', cell: (r) => hm(r.overtime) }, { label: L('야간', 'Night'), cls: 'n', cell: (r) => hm(r.night) }, { label: L('휴일', 'Holiday'), cls: 'n', cell: (r) => hm(r.holiday) },
  { label: L('비고', 'Note'), cell: (r) => esc([r.leave && LEAVES()[r.leave], r.holidayName, r.hand && L('보정함', 'corrected')].filter(Boolean).join(', ') || '–') }];
const sumColumns = () => [{ label: L('번호', 'Number'), cell: (r) => esc(r.pin) }, { label: L('이름', 'Name'), cell: (r) => `<b>${esc(r.name)}</b>` }, { label: L('부서', 'Department'), cell: (r) => esc(r.department || '–') }, { label: L('근무제', 'Shift'), cell: (r) => esc(r.shift ?? '–') },
  ...[['days', L('출근일', 'Days')], ['lateDays', L('지각', 'Late')], ['earlyDays', L('조퇴', 'Early')], ['absentDays', L('결근', 'Absent')], ['leaveDays', L('휴가', 'Leave')]].map(([k, label]) => ({ label, cls: 'n', cell: (r) => r[k] ?? 0 })),
  ...[['planned', L('정해진 시간', 'Planned')], ['worked', L('근무', 'Worked')], ['overtime', L('연장', 'Overtime')], ['night', L('야간', 'Night')], ['holiday', L('휴일', 'Holiday')]].map(([k, label]) => ({ label, cls: 'n', cell: (r) => hm(r[k] ?? 0) }))];
async function load() {
  const n = ++asked; const h = host;
  try {
    if (tab === 'rules') { rules = await get('shifts'); if (h.isConnected) fillRules(); return; }
    const v = await get(`attendance/report?${query(f)}`);
    if (n !== asked || !h.isConnected) return;
    data = { days: v.days.map((r, i) => ({ ...r, i })), people: v.people.map((r, i) => ({ ...r, i })) };
    const rows = tab === 'days' ? data.days : data.people;
    $('output', h).textContent = tab === 'days' ? L(`${rows.length}줄${rows.length > 1000 ? ' 중 1000줄' : ''}`, `${rows.length > 1000 ? '1000 of ' : ''}${rows.length} lines`) : L(`${rows.length}명`, `${rows.length} people`);
    $('#rows', h).innerHTML = rows.length ? table(tab === 'days' ? dayColumns() : sumColumns(), rows.slice(0, 1000), 'i') : empty('calendar', L('이 기간에 해당하는 기록이 없습니다.', 'Nothing in this time.'));
  } catch (e) { if (h.isConnected) { const at = $('#rows, .halves', h); at.innerHTML = empty('info', problem(e)); } }
}
function fillRules() {
  const admin = may('admin', 'attendance'); const op = may('operator', 'attendance');
  const kept = rules.leaves;
  $('.halves', host).innerHTML = `<section><header class="sub"><h2>${icon('clock')}${L('근무제', 'Shifts')}</h2><span class="grow"></span>${admin ? button('shift-new', 'plus', L('새 근무제', 'New shift'), { cls: 'primary' }) : ''}</header><p class="hint">${L('근무 시간과 쉬는 시간, 지각·조퇴·연장을 세는 기준입니다. 사용자마다 다르게 정하지 않으면 ‘기본’을 씁니다.', 'Hours, breaks, and what counts as late, early or overtime. Whoever has no shift of their own gets the usual one.')}</p>
    ${rules.shifts.map((s) => `<article class="card item" data-id="${s.id}"><header><h3>${esc(s.name)}</h3>${s.id === rules.usual ? badge('granted', L('기본', 'Usual')) : ''}<small>${L(`따로 정한 사람 ${s.people}명`, `${s.people} with it on their own`)}</small><span class="grow"></span>${admin ? button('shift-edit', 'pen', L('바꾸기', 'Change'), { text: false, cls: 'bare' }) + button('shift-del', 'trash', L('삭제', 'Delete'), { text: false, cls: 'bare' }) : ''}</header><ul>${s.config.days.map((d, i) => (d ? `<li><small>${dayNames()[i]}</small><span>${d[0]} ~ ${d[1]}${d[1] <= d[0] ? L(' (다음 날)', ' (next day)') : ''}</span></li>` : '')).join('')}<li><small>${L('쉬는 시간', 'Breaks')}</small><span>${s.config.breaks.map((b) => b.join(' ~ ')).join(', ') || '–'}</span></li></ul></article>`).join('') || empty('clock', L('아직 근무제가 없습니다. 만들기 전에는 출입 시각과 사이 시간만 보입니다.', 'No shifts yet: until then only entries and the time between them are shown.'))}</section>
    <section><header class="sub"><h2>${icon('calendar')}${L('공휴일', 'Holidays')}</h2><span class="grow"></span>${admin ? button('holidays', 'pen', L('바꾸기', 'Change')) : ''}</header><article class="card item"><ul>${rules.holidays.map((x) => `<li><small>${esc(x.day)}</small><span>${esc(x.name)}</span></li>`).join('') || `<li><small>${L('없음', 'None')}</small></li>`}</ul></article>
    <header class="sub"><h2>${icon('leave')}${L('휴가', 'Leave')}</h2><span class="grow"></span>${op ? button('leave', 'plus', L('휴가 등록', 'Add leave')) : ''}</header><article class="card item"><ul>${kept.map((l) => `<li data-id="${l.id}"><small>${esc(l.starts)}${l.ends === l.starts ? '' : ` ~ ${esc(l.ends)}`}</small><span>${esc(l.name ?? l.pin)} · ${esc(LEAVES()[l.kind] ?? l.kind)}${l.note ? ` · ${esc(l.note)}` : ''}</span>${op ? button('leave-del', 'trash', L('삭제', 'Delete'), { text: false, cls: 'bare' }) : ''}</li>`).join('') || `<li><small>${L('없음', 'None')}</small></li>`}</ul></article></section>`;
}
async function act(e) {
  const t = e.target.closest('[data-tab]'); if (t) { app.go('attendance', { ...(tab === 'rules' ? {} : f), tab: t.dataset.tab === 'days' ? '' : t.dataset.tab }); return; }
  const b = e.target.closest('.btn'); if (!b) return;
  const id = Number(b.closest('[data-id]')?.dataset.id);
  try {
    const what = b.dataset.act;
    if (what === 'export') {
      const cols = tab === 'days' ? dayColumns() : sumColumns(); const text = (h) => { const d = document.createElement('i'); d.innerHTML = h; const v = d.textContent; return v === '–' ? '' : v; };
      await saveFile(`${tab === 'days' ? 'working-days' : 'working-time'}-${f.from}-${f.to}.csv`, csv([cols.map((c) => c.label), ...(tab === 'days' ? data.days : data.people).map((r) => cols.map((c) => text(String(c.cell(r)))))])); return;
    }
    if (what === 'stamp' || what === 'leave') {
      const people = (await get('people')).map((p) => [p.pin, `${p.name} (${p.pin})`]);
      const who = { k: 'pin', label: L('사용자', 'Person'), type: 'select', options: people, value: people[0]?.[0] };
      const v = what === 'stamp'
        ? await form({ id: 'stamp', icon: 'pen', title: L('출입 보정', 'Add an entry'), note: L('빠뜨린 출입을 손으로 넣습니다. 표에 ‘보정함’으로 보이고, 누가 왜 넣었는지 작업 이력에 남습니다.', 'An entry somebody forgot. It is shown as corrected, and who added it stays in the audit log.'), fields: [who, { k: 'at', label: L('시각', 'Time'), type: 'datetime-local', value: `${today()}T09:00` }, { k: 'reason', label: L('이유', 'Reason') }], ok: L('추가', 'Add') })
        : await form({ id: 'leave', icon: 'calendar', title: L('휴가 등록', 'Add leave'), fields: [who, { k: 'kind', label: L('종류', 'Kind'), type: 'select', options: Object.entries(LEAVES()) }, { k: 'starts', label: L('시작일', 'From'), type: 'date', value: today() }, { k: 'ends', label: L('종료일', 'Until'), type: 'date', value: today() }, { k: 'note', label: L('메모', 'Note') }], ok: L('추가', 'Add') });
      if (!v) return; await post(what === 'stamp' ? 'stamps' : 'leaves', v);
    } else if (what === 'leave-del') await del(`leaves/${id}`);
    else if (what === 'holidays') { if (!(await editHolidays())) return; } else if (what === 'shift-new' || what === 'shift-edit') { if (!(await editShift(rules.shifts.find((s) => s.id === id)))) return; } else if (what === 'shift-del') { const s = rules.shifts.find((x) => x.id === id); if (!(await confirm(L('근무제 삭제', 'Delete shift'), L(`‘${s.name}’을(를) 지울까요?`, `Delete ${s.name}?`), L('삭제', 'Delete')))) return; await del(`shifts/${id}`); } else return;
    await load();
  } catch (x) { say(problem(x), true); }
}
async function editHolidays() {
  const all = structuredClone(rules.holidays);
  return (await dialog({ id: 'holidays', icon: 'calendar', title: L('공휴일', 'Holidays'), width: 520, body: '<div class="grid-at"></div><p class="error" role="alert"></p>', buttons: [['', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]], mount: (box) => grid($('.grid-at', box), [{ k: 'day', label: L('날짜', 'Day'), type: 'date', width: 160 }, { k: 'name', label: L('이름', 'Name') }], all, { blank: () => ({ day: today(), name: '' }) }), press: async (b, box) => { if (b !== 'ok') return true; try { await put('holidays', { holidays: all }); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; } } })) === 'ok';
}
async function editShift(s) {
  const c = structuredClone(s?.config ?? { days: [null, ...Array.from({ length: 5 }, () => ['09:00', '18:00']), null], breaks: [['12:00', '13:00']], late: 5, early: 5, overtime: 30, night: ['22:00', '06:00'] });
  const n = (k, label) => `<label class="field"><span>${label}</span><input type="number" min="0" max="240" data-k="${k}" value="${c[k]}"></label>`;
  const span = (k, i, v) => `<input type="time" data-${k}="${i}" data-end="0" value="${v[0]}" aria-label="${L('시작', 'From')}">~<input type="time" data-${k}="${i}" data-end="1" value="${v[1]}" aria-label="${L('끝', 'To')}">`;
  return (await dialog({
    id: 'shift', icon: 'clock', title: s?.name ?? L('새 근무제', 'New shift'), width: 640,
    body: `<label class="field"><span>${L('이름', 'Name')}</span><input data-k="name" maxlength="80" value="${esc(s?.name)}" autofocus></label><label class="tick"><input type="checkbox" data-k="usual" ${!s || s.id === rules.usual ? 'checked' : ''}><span>${L('따로 정하지 않은 모든 사람의 기본 근무제', 'The usual one for everybody without their own')}</span></label><div class="days"></div><h3>${L('세는 기준 (분)', 'What counts (minutes)')}</h3>${n('late', L('지각으로 보지 않음', 'Not yet late'))}${n('early', L('조퇴로 보지 않음', 'Not yet early'))}${n('overtime', L('연장은 이만큼부터', 'Overtime from'))}<div class="field"><span>${L('야간 시간', 'Night hours')}</span><span class="pair">${span('night', 0, c.night)}</span></div><p class="hint">${L('끝이 시작보다 이르면 다음 날 끝나는 야간 근무입니다. 법정 수당 계산과 다를 수 있으니 급여에 쓰기 전에 기준을 확인하세요.', 'An end before the start means the next day. Check these rules against your law and contracts before using the sums for pay.')}</p><p class="error" role="alert"></p>`,
    buttons: [['', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const at = $('.days', box);
      const paint = () => { at.innerHTML = `${c.days.map((d, i) => `<div><b>${dayNames()[i]}</b><label class="tick"><input type="checkbox" data-on="${i}" ${d ? 'checked' : ''}><span>${L('근무', 'Work')}</span></label><span class="spans">${d ? `<span>${span('day', i, d)}</span>` : `<small>${L('쉼', 'Off')}</small>`}</span></div>`).join('')}${c.breaks.map((b, i) => `<div><b></b><span class="tick">${L('쉬는 시간', 'Break')}</span><span class="spans"><span>${span('break', i, b)}</span></span><button type="button" class="btn bare" data-less="${i}" title="${L('지우기', 'Remove')}" aria-label="${L('지우기', 'Remove')}">${icon('trash')}</button></div>`).join('')}<div>${button('break', 'plus', L('쉬는 시간 추가', 'Add a break'), { off: c.breaks.length > 4 })}</div>`; };
      paint();
      box.addEventListener('change', (e) => { const d = e.target.dataset; if (d.on) { c.days[d.on] = e.target.checked ? ['09:00', '18:00'] : null; paint(); } if (d.day) c.days[d.day][d.end] = e.target.value; if (d.break) c.breaks[d.break][d.end] = e.target.value; if (d.night) c.night[d.end] = e.target.value; });
      at.onclick = (e) => { const x = e.target.closest('.btn'); if (!x) return; if (x.dataset.less) c.breaks.splice(x.dataset.less, 1); else c.breaks.push(['15:00', '15:15']); box.edited = true; paint(); };
    },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const v = (k) => Number($(`[data-k=${k}]`, box).value);
      const body = { name: $('[data-k=name]', box).value, usual: $('[data-k=usual]', box).checked, config: { ...c, late: v('late'), early: v('early'), overtime: v('overtime') } };
      try { await (s ? put(`shifts/${s.id}`, body) : post('shifts', body)); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  })) === 'ok';
}
