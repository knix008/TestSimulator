// Who may use which door, and when: access groups and schedules; and how each door stands by the clock.
import { L, dayNames, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { S, del, get, may, post, put } from './api.js';
import { badge, empty, head, table } from './kit.js';
import { doorState, edit as editDoor } from './monitor.js';
import { holdWindow, holdWords, holding, release } from './doors.js';

let host; let app; let version = 0; let groups; let times; let doors; let lifts;
/** Schedule 1 is there always. */
const nameOf = (s) => (s.id === 1 ? L('항상', 'Always') : s.name);
const part = (t) => { const [h, m] = t.split(':').map(Number); return ((h * 60 + m) / 1440) * 100; };
const week = (s) => `<div class="week">${s.days.map((d, i) => `<span>${dayNames()[i]}</span><i>${d.map(([a, z]) => `<b style="left:${part(a)}%;width:${Math.max(1, part(z === '23:59' ? '24:00' : z) - part(a))}%" title="${a} ~ ${z}"></b>`).join('')}</i>`).join('')}<span></span><em><u>0</u><u>6</u><u>12</u><u>18</u><u>24</u></em></div>`;

export async function draw(h, a = app) {
  host = h; app = a; version = S.live?.version ?? 0;
  [groups, times, doors, lifts] = await Promise.all([get('groups'), get('schedules'), get('doors'), get('zones')]);
  lifts = lifts.filter((z) => z.kind === 'lift');
  if (!host.isConnected) return;
  const edit = may('operator', 'access'); const byDoor = app.filters.tab === 'doors';
  const tab = (v, g, t) => `<button type="button" class="btn ${v === byDoor ? 'on' : ''}" data-tab="${v ? 'doors' : ''}">${icon(g)}<span>${t}</span></button>`;
  const tabs = `<span class="segment">${tab(false, 'key', L('그룹과 일정', 'Groups and schedules'))}${tab(true, 'door', L('문 일정', 'Doors by the clock'))}</span>`;
  const make = edit ? button('time-new', 'clock', L('새 일정', 'New schedule'), { cls: 'primary' }) : '';
  host.onclick = act;
  if (byDoor) { const op = may('operator', 'doors'); host.innerHTML = `${head(L('출입 권한', 'Access'), `${tabs}${make}${op ? `<i class="line"></i>${button('hold', 'hold', L('강제 개방…', 'Keep doors open…'))}${button('release', 'release', L('강제 개방 모두 끝내기', 'End keeping doors open'))}` : ''}`)}<p class="hint">${L('문마다 저절로 열어 두거나 잠그는 시간을 고릅니다. 일정은 ‘그룹과 일정’에서 만듭니다. 화재 경보가 가장 먼저이고, 그다음이 손으로 한 잠금과 강제 개방, 그다음이 잠그는 일정과 열어 두는 일정입니다.', 'Choose for each door when it stands open or is locked by itself. Schedules are made under “Groups and schedules”. A fire alarm comes first, then what was locked or opened by hand, then the schedule that locks, then the one that opens.')}</p><section class="card scroll" id="rows"></section>`; host.onchange = change; byClock(); return; }
  const pens = (kind, id) => (edit ? `${button(`${kind}-edit`, 'pen', L('바꾸기', 'Change'), { text: false, cls: 'bare' })}${button(`${kind}-del`, 'trash', L('삭제', 'Delete'), { text: false, cls: 'bare' })}` : '');
  host.innerHTML = `${head(L('출입 권한', 'Access'), `${tabs}${edit ? button('group-new', 'group', L('새 그룹', 'New group'), { cls: 'primary' }) : ''}${make}`)}<div class="halves"><section><header class="sub"><h2>${icon('group')}${L('출입 그룹', 'Access groups')}</h2></header><p class="hint">${L('그룹은 “어느 문을, 언제” 쓸 수 있는지입니다. 사용자는 여러 그룹에 들 수 있습니다.', 'A group says which doors may be used, and when. A person can be in several.')}</p>
    ${groups.map((g) => `<article class="card item" data-id="${g.id}"><header><h3>${esc(g.name)}</h3><small>${L(`${g.people}명`, `${g.people} people`)}</small><span class="grow"></span>${pens('group')}</header><ul>${g.doors.map((d) => `<li>${icon('door')}<span>${esc(doors.find((x) => x.id === d.door)?.name ?? '?')}</span><small>${esc(nameOf(times.find((x) => x.id === d.schedule) ?? { name: '?' }))}</small></li>`).join('') || `<li><small>${L('문 없음', 'No doors')}</small></li>`}${lifts.map((z) => { const fl = g.floors.filter((x) => x.lift === z.id).map((x) => z.config.floors.find((f) => f.number === x.floor)?.name).filter(Boolean); return fl.length ? `<li>${icon('lift')}<span>${esc(z.name)}</span><small>${esc(fl.join(', '))}</small></li>` : ''; }).join('')}</ul></article>`).join('') || empty('group', L('아직 그룹이 없습니다.', 'No groups yet.'))}</section>
    <section><header class="sub"><h2>${icon('clock')}${L('일정', 'Schedules')}</h2></header><p class="hint">${L('요일마다 세 구간까지 정합니다.', 'Up to three spans for each day of the week.')}</p>
    ${times.map((s) => `<article class="card item" data-id="${s.id}"><header><h3>${esc(nameOf(s))}</h3><span class="grow"></span>${s.id === 1 ? '' : pens('time')}</header>${week(s)}</article>`).join('')}</section></div>`;
}
/** The doors with their schedules, and today as a line. */
function byClock() {
  const at = $('#rows', host); if (!at || at.contains(document.activeElement)) return;
  const admin = may('admin', 'doors'); const op = may('operator', 'doors'); const day = new Date().getDay(); const now = new Date(); const here = (((now.getHours() * 60 + now.getMinutes()) / 1440) * 100).toFixed(2);
  const rule = (d) => ({ open: 0, first: false, lock: 0, ...d.rule });
  const choose = (k, d) => { const v = rule(d)[k]; return admin ? `<select data-rule="${k}" aria-label="${esc(d.name)}: ${k === 'open' ? L('열어 두는 일정', 'Stands open') : L('잠그는 일정', 'Locked')}"><option value="0">${L('없음', 'None')}</option>${times.map((s) => `<option value="${s.id}" ${s.id === v ? 'selected' : ''}>${esc(nameOf(s))}</option>`).join('')}</select>` : esc(v ? nameOf(times.find((s) => s.id === v) ?? { name: '?' }) : '–'); };
  const spans = (id, cls, t) => (times.find((s) => s.id === id)?.days[day] ?? []).map(([a, z]) => `<b class="${cls}" style="left:${part(a)}%;width:${Math.max(1, part(z === '23:59' ? '24:00' : z) - part(a))}%" title="${t} ${a} ~ ${z}"></b>`).join('');
  const all = S.live?.doors ?? doors;
  at.innerHTML = all.length ? table([
    { label: L('출입문', 'Door'), cell: (d) => `<b>${esc(d.name)}</b>` }, { label: L('지금', 'Now'), cell: (d) => badge(...doorState(d)) },
    { label: L('열어 두는 일정', 'Stands open'), cell: (d) => choose('open', d) }, { label: L('첫 사람 뒤부터', 'After the first'), cls: 'mid', cell: (d) => `<input type="checkbox" data-rule="first" ${rule(d).first ? 'checked' : ''} ${admin && rule(d).open ? '' : 'disabled'} aria-label="${esc(d.name)}: ${L('첫 사람이 들어온 뒤부터 열어 두기', 'Only after the first person came in')}">` }, { label: L('잠그는 일정', 'Locked'), cell: (d) => choose('lock', d) },
    { label: L('오늘', 'Today'), cls: 'today', cell: (d) => `<i class="day">${spans(rule(d).open, 'opens', L('열어 둠', 'open'))}${spans(rule(d).lock, 'locks', L('잠김', 'locked'))}<u style="left:${here}%"></u></i>` },
    { label: L('강제 개방', 'Kept open by hand'), cell: (d) => `<span class="held">${op ? (d.forced ? button('release', 'release', L('강제 개방 끝내기', 'End keeping it open'), { text: false }) : button('hold', 'hold', L('강제 개방…', 'Keep it open…'), { text: false })) : ''}<small>${holding(d) ? esc(holdWords(d)) : ''}</small>${admin ? button('door-edit', 'pen', L('문 설정', 'Door settings'), { text: false }) : ''}</span>` },
  ], all) : empty('door', L('아직 문이 없습니다. 단말기를 먼저 연결하세요.', 'No doors yet: connect a terminal first.'));
  const b = $('.head [data-act=release]', host); if (b) b.disabled = !all.some((d) => d.forced);
}
export function live() { if (app?.filters.tab === 'doors' && S.live && S.live.version !== version) { version = S.live.version; byClock(); } }
async function change(e) {
  const k = e.target.dataset.rule; if (!k) return; const d = (S.live?.doors ?? doors).find((x) => String(x.id) === e.target.closest('[data-row]').dataset.row);
  const r = { open: 0, first: false, lock: 0, ways: [], two: false, second: 0, ...d.rule, [k]: k === 'first' ? e.target.checked : Number(e.target.value) };
  e.target.blur();
  try { await put(`doors/${d.id}`, { name: d.name, seconds: d.seconds, camera: d.camera, rule: r }); say(L(`‘${d.name}’의 일정을 바꿨습니다.`, `Changed the schedule of ${d.name}.`)); } catch (x) { say(problem(x), true); byClock(); }
}
async function act(e) {
  const t = e.target.closest('[data-tab]'); if (t) { app.go('access', { tab: t.dataset.tab }); return; }
  const b = e.target.closest('.btn'); if (!b) return;
  if (['hold', 'release', 'door-edit'].includes(b.dataset.act)) {
    const d = (S.live?.doors ?? doors).find((x) => String(x.id) === b.closest('[data-row]')?.dataset.row); b.blur();
    try { if (b.dataset.act === 'hold') await holdWindow(d ? [d.id] : []); else if (b.dataset.act === 'release') await release(d ? [d.id] : []); else await editDoor(d); } catch (x) { say(problem(x), true); }
    return;
  }
  const id = Number(b.closest('[data-id]')?.dataset.id); const [kind, what] = b.dataset.act.split('-');
  const one = (kind === 'group' ? groups : times).find((x) => x.id === id);
  try {
    if (what === 'del') { if (await confirm(L('삭제', 'Delete'), L(`‘${one.name}’을(를) 지울까요?`, `Delete ${one.name}?`), L('삭제', 'Delete'))) { await del(`${kind === 'group' ? 'groups' : 'schedules'}/${id}`); await draw(host); } } else if (await (kind === 'group' ? editGroup : editTime)(one)) await draw(host);
  } catch (x) { say(problem(x), true); }
}
const save = async (box, path, id, v) => { try { await (id ? put(`${path}/${id}`, v) : post(path, v)); return true; } catch (e) { $('.error', box).textContent = problem(e); return false; } };

async function editGroup(g) {
  const r = await dialog({
    id: 'group', icon: 'group', title: g ? g.name : L('새 출입 그룹', 'New access group'), width: 560,
    body: `<label class="field"><span>${L('이름', 'Name')}</span><input data-k="name" maxlength="80" value="${esc(g?.name)}" autofocus></label><h3>${L('문과 시간', 'Doors and times')}</h3>${doors.map((d) => { const l = g?.doors.find((x) => x.door === d.id); return `<div class="field wide"><label class="tick"><input type="checkbox" data-door="${d.id}" ${l ? 'checked' : ''}><span>${esc(d.name)}</span></label><select aria-label="${esc(d.name)}">${times.map((s) => `<option value="${s.id}" ${s.id === (l?.schedule ?? 1) ? 'selected' : ''}>${esc(nameOf(s))}</option>`).join('')}</select></div>`; }).join('') || `<small>${L('먼저 단말기를 연결하세요.', 'Connect a terminal first.')}</small>`}${lifts.map((z) => `<h3>${icon('lift')} ${esc(z.name)}</h3>${z.config.floors.map((f) => { const l = g?.floors.find((x) => x.lift === z.id && x.floor === f.number); return `<div class="field wide"><label class="tick"><input type="checkbox" data-lift="${z.id}" data-floor="${f.number}" ${l ? 'checked' : ''}><span>${esc(f.name)}</span></label><select aria-label="${esc(f.name)}">${times.map((s) => `<option value="${s.id}" ${s.id === (l?.schedule ?? 1) ? 'selected' : ''}>${esc(nameOf(s))}</option>`).join('')}</select></div>`; }).join('')}`).join('')}<p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    press: (b, box) => b !== 'ok' || save(box, 'groups', g?.id, { name: $('[data-k=name]', box).value, doors: [...box.querySelectorAll('[data-door]:checked')].map((i) => ({ door: Number(i.dataset.door), schedule: Number(i.closest('.field').querySelector('select').value) })), floors: [...box.querySelectorAll('[data-lift]:checked')].map((i) => ({ lift: Number(i.dataset.lift), floor: Number(i.dataset.floor), schedule: Number(i.closest('.field').querySelector('select').value) })) }),
  });
  return r === 'ok';
}
async function editTime(s) {
  const days = structuredClone(s?.days ?? [[], ...Array.from({ length: 5 }, () => [['09:00', '18:00']]), []]);
  const r = await dialog({
    id: 'schedule', icon: 'clock', title: s ? s.name : L('새 일정', 'New schedule'), width: 640,
    body: `<label class="field"><span>${L('이름', 'Name')}</span><input data-k="name" maxlength="80" value="${esc(s?.name)}" autofocus></label><div class="days"></div><p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const at = $('.days', box);
      const paint = () => { at.innerHTML = days.map((d, i) => `<div data-day="${i}"><b>${dayNames()[i]}</b><span class="spans">${d.map(([a, z], n) => `<span data-n="${n}"><input type="time" value="${a}" aria-label="${L('시작', 'From')}">~<input type="time" value="${z}" aria-label="${L('끝', 'To')}">${button('span-del', 'close', L('구간 지우기', 'Remove'), { text: false, cls: 'bare' })}</span>`).join('') || `<small>${L('출입 없음', 'No entry')}</small>`}</span>${button('span-add', 'plus', L('구간 추가', 'Add'), { text: false, cls: 'bare', off: d.length > 2 })}${button('span-copy', 'copy', L('모든 요일에 복사', 'Copy to every day'), { text: false, cls: 'bare' })}</div>`).join(''); };
      paint();
      at.onchange = (e) => { const x = e.target.closest('[data-n]'); days[x.closest('[data-day]').dataset.day][x.dataset.n] = [...x.querySelectorAll('input')].map((i) => i.value); };
      at.onclick = (e) => { const b = e.target.closest('.btn'); if (!b) return; const i = Number(b.closest('[data-day]').dataset.day); if (b.dataset.act === 'span-add') days[i].push(['09:00', '18:00']); if (b.dataset.act === 'span-del') days[i].splice(b.closest('[data-n]').dataset.n, 1); if (b.dataset.act === 'span-copy') days.forEach((_, n) => { days[n] = structuredClone(days[i]); }); box.edited = true; paint(); };
    },
    press: (b, box) => b !== 'ok' || save(box, 'schedules', s?.id, { name: $('[data-k=name]', box).value, days }),
  });
  return r === 'ok';
}
