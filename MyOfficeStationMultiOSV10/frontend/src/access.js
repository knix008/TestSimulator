// Who may use which door, and when: access groups and schedules.
import { L, dayNames, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { del, get, may, post, put } from './api.js';
import { empty, head } from './kit.js';

let host; let groups; let times; let doors; let lifts;
/** Schedule 1 is there always. */
const nameOf = (s) => (s.id === 1 ? L('항상', 'Always') : s.name);
const part = (t) => { const [h, m] = t.split(':').map(Number); return ((h * 60 + m) / 1440) * 100; };
const week = (s) => `<div class="week">${s.days.map((d, i) => `<span>${dayNames()[i]}</span><i>${d.map(([a, z]) => `<b style="left:${part(a)}%;width:${Math.max(1, part(z === '23:59' ? '24:00' : z) - part(a))}%" title="${a} ~ ${z}"></b>`).join('')}</i>`).join('')}<span></span><em><u>0</u><u>6</u><u>12</u><u>18</u><u>24</u></em></div>`;

export async function draw(h) {
  host = h;
  [groups, times, doors, lifts] = await Promise.all([get('groups'), get('schedules'), get('doors'), get('zones')]);
  lifts = lifts.filter((z) => z.kind === 'lift');
  if (!host.isConnected) return;
  const edit = may('operator');
  const pens = (kind, id) => (edit ? `${button(`${kind}-edit`, 'pen', L('바꾸기', 'Change'), { text: false, cls: 'bare' })}${button(`${kind}-del`, 'trash', L('삭제', 'Delete'), { text: false, cls: 'bare' })}` : '');
  host.innerHTML = `${head(L('출입 권한', 'Access'))}<div class="halves"><section><header class="sub"><h2>${icon('group')}${L('출입 그룹', 'Access groups')}</h2><span class="grow"></span>${edit ? button('group-new', 'plus', L('새 그룹', 'New group'), { cls: 'primary' }) : ''}</header><p class="hint">${L('그룹은 “어느 문을, 언제” 쓸 수 있는지입니다. 사용자는 여러 그룹에 들 수 있습니다.', 'A group says which doors may be used, and when. A person can be in several.')}</p>
    ${groups.map((g) => `<article class="card item" data-id="${g.id}"><header><h3>${esc(g.name)}</h3><small>${L(`${g.people}명`, `${g.people} people`)}</small><span class="grow"></span>${pens('group')}</header><ul>${g.doors.map((d) => `<li>${icon('door')}<span>${esc(doors.find((x) => x.id === d.door)?.name ?? '?')}</span><small>${esc(nameOf(times.find((x) => x.id === d.schedule) ?? { name: '?' }))}</small></li>`).join('') || `<li><small>${L('문 없음', 'No doors')}</small></li>`}${lifts.map((z) => { const fl = g.floors.filter((x) => x.lift === z.id).map((x) => z.config.floors.find((f) => f.number === x.floor)?.name).filter(Boolean); return fl.length ? `<li>${icon('lift')}<span>${esc(z.name)}</span><small>${esc(fl.join(', '))}</small></li>` : ''; }).join('')}</ul></article>`).join('') || empty('group', L('아직 그룹이 없습니다.', 'No groups yet.'))}</section>
    <section><header class="sub"><h2>${icon('clock')}${L('일정', 'Schedules')}</h2><span class="grow"></span>${edit ? button('time-new', 'plus', L('새 일정', 'New schedule'), { cls: 'primary' }) : ''}</header><p class="hint">${L('요일마다 세 구간까지 정합니다.', 'Up to three spans for each day of the week.')}</p>
    ${times.map((s) => `<article class="card item" data-id="${s.id}"><header><h3>${esc(nameOf(s))}</h3><span class="grow"></span>${s.id === 1 ? '' : pens('time')}</header>${week(s)}</article>`).join('')}</section></div>`;
  host.onclick = act;
}
async function act(e) {
  const b = e.target.closest('.btn'); if (!b) return;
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
