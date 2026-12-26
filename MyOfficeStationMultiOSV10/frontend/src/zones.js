// What reaches across doors: areas and who is inside, airlocks, fire alarms with their list of people, lifts.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, grid, say, showMenu } from './ui.js';
import { S, del, get, may, post, put } from './api.js';
import { badge, empty, head } from './kit.js';

let host; let all = []; let doors = []; let groups = []; let times = []; let version = 0;
const KINDS = () => ({ area: ['zones', L('구역', 'Area')], interlock: ['interlock', L('인터록', 'Interlock')], fire: ['fire', L('화재 경보', 'Fire alarm')], lift: ['lift', L('엘리베이터', 'Lift')], guard: ['guard', L('경비', 'Guard')] });
const RULES = () => ({ none: L('인원만 셈', 'Only count people'), soft: L('재입장이면 경보', 'Alarm when somebody enters twice'), hard: L('재입장 막기', 'Stop who enters twice') });
const ABOUT = () => ({
  area: L('들어가는 문과 나오는 문을 정하면 지금 안에 누가 있는지 압니다. 들어간 채로 다시 들어가는 것(안티패스백)과 정원 초과를 막을 수 있습니다.', 'Doors that lead in and out tell who is inside. Entering twice without leaving (anti-passback) and too many people can be stopped.'),
  interlock: L('한 번에 한 문만 열립니다. 하나가 열려 있으면 다른 문은 열리지 않습니다.', 'Only one of these doors opens at a time: while one is open, the others stay shut.'),
  fire: L('경보가 울리면 고른 문을 계속 열어 두고, 안에 있던 사람들의 명단을 만듭니다. 대피 장소의 단말기에 인증하면 안전으로 표시됩니다.', 'In an alarm the chosen doors stay open and everybody inside is listed. Who shows up at the terminal of the assembly point is marked as safe.'),
  guard: L('사람이 없는 동안 지키는 구역입니다. 경비 중에는 아무도 들어갈 수 없고, 문이 억지로 열리거나 감지기가 울리면 침입 경보가 납니다. 해제할 수 있는 그룹의 사람이 인증하면 경비가 풀리고 문이 열립니다.', 'Watched while nobody should be there. Nobody gets in, and a door forced open or a detector raises an intrusion alarm. Somebody of the groups that may end it just shows up at a door: the guard ends and the door opens.'),
  lift: L('엘리베이터 안의 단말기와 층입니다. 어느 층에 갈 수 있는지는 ‘출입 권한’의 그룹에서 정합니다.', 'The terminal in the lift and its floors. Who may go where is set in the groups under Access.'),
});
const nameOf = (id) => doors.find((d) => d.id === id)?.name ?? '?';
const inputs = (c) => c.inputs.map((i) => `${S.live?.devices.find((d) => d.sn === i.sn)?.name ?? i.sn} #${i.number}`).join(', ') || '–';
const timeName = (id) => (!id ? L('안 함', 'No') : id === 1 ? L('항상', 'Always') : times.find((s) => s.id === id)?.name ?? '?');
const names = (ids) => ids.map(nameOf).join(', ') || '–';

export async function draw(h) {
  host = h;
  version = S.live?.version ?? 0;
  await load();
}
/** The tools come with what they work on: nothing can be pressed before the doors are known. */
function frame() {
  host.innerHTML = `${head(L('구역', 'Zones'), may('admin', 'zones') ? button('new', 'plus', L('새 구역', 'New zone'), { cls: 'primary' }) : '')}<section class="cards wide zones"></section>`;
  host.onclick = act;
}
async function load() {
  const h = host;
  const [z, d, g, s] = await Promise.all([get('zones'), get('doors'), get('groups'), get('schedules')]);
  if (h !== host || !h.isConnected) return;
  [all, doors, groups, times] = [z, d, g, s];
  if (!$('.zones', host)) frame();
  fill();
}
export function live() { if (S.live && S.live.version !== version) { version = S.live.version; load().catch(() => {}); } }

const facts = (rows) => `<dl class="facts">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd title="${esc(v)}">${esc(v)}</dd>`).join('')}</dl>`;
const INSIDE = {
  area: (z) => {
    const c = z.config; const n = z.people.length;
    return `<div class="count"><b>${n}</b><span>${c.most ? L(`명 안에 있음 / 정원 ${c.most}명`, `inside, at most ${c.most}`) : L('명 안에 있음', 'inside')}</span></div>${facts([[L('들어가는 문', 'Way in'), names(c.in)], [L('나오는 문', 'Way out'), names(c.out)], [L('재입장', 'Entering twice'), RULES()[c.rule]]])}
      <ul class="folk">${z.people.slice(0, 50).map((p) => `<li data-pin="${esc(p.pin)}">${icon(p.visitor ? 'visitor' : 'person')}<span>${esc(p.name || p.pin)}</span><small>${esc(p.at.slice(5, 16))}</small>${may('operator', 'zones') ? button('forgive', 'leave', L('안에 없는 것으로 하기', 'Count as not inside'), { text: false, cls: 'bare' }) : ''}</li>`).join('')}</ul>`;
  },
  interlock: (z) => `<ul class="folk">${z.config.doors.map((id) => { const d = doors.find((x) => x.id === id); return `<li>${icon(d?.sensor === 2 ? 'dooropen' : 'door')}<span>${esc(d?.name ?? '?')}</span>${badge(d?.sensor === 2 ? 'denied' : 'granted', d?.sensor === 2 ? L('열림', 'Open') : L('닫힘', 'Closed'))}</li>`; }).join('')}</ul>`,
  fire: (z) => {
    const c = z.config; const on = z.state !== ''; const left = z.people.filter((p) => !p.safe).length;
    const list = on ? `<div class="count ${left ? 'bad' : 'good'}"><b>${left}</b><span>${L(`명 확인 안 됨 / 전체 ${z.people.length}명`, `missing of ${z.people.length}`)}</span></div><ul class="folk">${z.people.map((p) => `<li data-one="${p.id}">${icon(p.safe ? 'check' : 'person')}<span>${esc(p.name || p.pin)}</span><small title="${esc(p.safe ? p.marked : p.place)}">${esc(p.safe ? `${p.safe.slice(11, 16)} ${p.marked}` : p.place)}</small>${may('operator', 'zones') ? button(p.safe ? 'unsafe' : 'safe', p.safe ? 'back' : 'shield', p.safe ? L('되돌리기', 'Undo') : L('안전 확인', 'Safe'), { text: !p.safe, cls: p.safe ? 'bare' : '' }) : ''}</li>`).join('')}</ul>` : '';
    return `${on ? `<p class="${z.state === 'fire' ? 'blaze' : 'hint'}">${icon('fire')}<span>${z.state === 'fire' ? L(`${z.since.slice(5, 16)}부터 화재 경보`, `Fire alarm since ${z.since.slice(5, 16)}`) : L(`${z.since.slice(5, 16)}부터 대피 훈련 (문은 열지 않음)`, `Drill since ${z.since.slice(5, 16)} (no doors are opened)`)}</span></p>` : ''}${list}
      ${on ? '' : facts([[L('열어 둘 문', 'Doors kept open'), names(c.doors)], [L('대피 장소', 'Assembly point'), names(c.points)], [L('경보 입력', 'Alarm input'), inputs(c)]])}
      ${may('operator', 'zones') ? `<div class="pair">${on ? button('off', 'check', L('경보 끝내기', 'End the alarm'), { cls: 'primary' }) : button('fire', 'fire', L('화재 경보 울리기', 'Raise the alarm')) + button('drill', 'people', L('대피 훈련', 'Drill'))}</div>` : ''}`;
  },
  guard: (z) => {
    const c = z.config; const on = z.state !== '';
    return `${z.state === 'alarm' ? `<p class="blaze">${icon('guard')}<span>${L(`${z.since.slice(5, 16)} 침입 경보`, `Intrusion at ${z.since.slice(5, 16)}`)}</span></p>` : ''}${facts([[L('상태', 'State'), on ? L(`${z.since.slice(5, 16)}부터 경비 중`, `Guarded since ${z.since.slice(5, 16)}`) : L('해제', 'Off')], [L('지키는 문', 'Doors'), names(c.doors)], [L('해제할 수 있는 그룹', 'May end it'), groups.filter((g) => c.keys.includes(g.id)).map((g) => g.name).join(', ') || '–'], [L('자동', 'By the clock'), timeName(c.auto)], [L('감지기 입력', 'Detectors'), inputs(c)]])}
      ${may('operator', 'zones') ? `<div class="pair">${on ? button('disarm', 'unlock', L('경비 해제', 'End the guard'), { cls: 'primary' }) : button('arm', 'guard', L('경비 시작', 'Guard it'))}</div>` : ''}`;
  },
  lift: (z) => `${facts([[L('단말기의 문', 'Door of the terminal'), nameOf(z.config.door)]])}<ul class="folk">${z.config.floors.map((f) => `<li>${icon('lift')}<span>${esc(f.name)}</span><small>${f.number}</small></li>`).join('')}</ul>`,
};
function fill() {
  const at = $('.zones', host); if (!at) return;
  const admin = may('admin', 'zones');
  at.innerHTML = all.map((z) => { const [g, t] = KINDS()[z.kind]; return `<article class="card zone ${['fire', 'alarm'].includes(z.state) ? 'burning' : ''}" data-id="${z.id}"><header>${icon(g)}<h3 title="${esc(z.name)}">${esc(z.name)}</h3>${badge('info', t)}${admin ? `${button('edit', 'pen', L('바꾸기', 'Change'), { text: false, cls: 'bare' })}${button('del', 'trash', L('삭제', 'Delete'), { text: false, cls: 'bare' })}` : ''}</header>${INSIDE[z.kind](z)}</article>`; }).join('')
    || empty('zones', L('아직 구역이 없습니다. 구역은 여러 문에 걸친 규칙입니다: 누가 안에 있는지, 동시에 열리면 안 되는 문, 화재 때 열 문, 엘리베이터 층.', 'No zones yet. A zone is a rule across doors: who is inside, doors that must not open together, what opens in a fire, floors of a lift.'));
}
async function act(e) {
  const b = e.target.closest('.btn'); if (!b) return;
  const z = all.find((x) => String(x.id) === b.closest('[data-id]')?.dataset.id); const what = b.dataset.act;
  try {
    if (what === 'new') { showMenu(Object.entries(KINDS()).map(([k, [g, t]]) => ({ icon: g, label: t, run: () => edit(k, null) })), b); return; }
    if (what === 'edit') { await edit(z.kind, z); return; }
    if (what === 'del') { if (!(await confirm(L('구역 삭제', 'Delete zone'), L(`‘${z.name}’을(를) 지울까요? 이 규칙은 더 이상 적용되지 않습니다.`, `Delete ${z.name}? Its rule no longer applies.`), L('삭제', 'Delete')))) return; await del(`zones/${z.id}`); }
    if (what === 'forgive') await post(`zones/${z.id}/forgive`, { pin: b.closest('[data-pin]').dataset.pin });
    if (what === 'safe' || what === 'unsafe') await put(`muster/${b.closest('[data-one]').dataset.one}`, { safe: what === 'safe' });
    if (what === 'drill') await post(`zones/${z.id}/alarm`, { on: true, drill: true });
    if (what === 'arm' || what === 'disarm') await post(`zones/${z.id}/guard`, { on: what === 'arm' });
    if (what === 'off') await post(`zones/${z.id}/alarm`, { on: false });
    if (what === 'fire') {
      if (!(await confirm(L('화재 경보', 'Fire alarm'), L(`${names(z.config.doors)}: 경보를 끝낼 때까지 열린 채로 둡니다. 울릴까요?`, `${names(z.config.doors)}: kept open until the alarm is ended. Raise it?`), L('경보 울리기', 'Raise the alarm')))) return;
      const { away } = await post(`zones/${z.id}/alarm`, { on: true });
      if (away.length) await dialog({ id: 'away', icon: 'fire', title: L('열지 못한 문', 'Doors that did not open'), body: `<p>${L('단말기가 연결되어 있지 않아 명령이 가지 않았습니다. 직접 가서 여세요.', 'Their terminals are not connected and did not hear it. Somebody has to open them by hand.')}</p><ul>${away.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` });
    }
    await load();
  } catch (x) { say(problem(x), true); }
}

const pick = (list, v, more = '') => `<select ${more}>${list.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(v ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
/** One line for each door with a choice. */
const byDoor = (list, of) => doors.map((d) => `<label class="field wide"><span>${esc(d.name)}</span>${pick(list, of(d.id), `data-door="${d.id}"`)}</label>`).join('') || `<small>${L('먼저 단말기를 연결하세요.', 'Connect a terminal first.')}</small>`;
const EDIT = {
  area: (c) => `<h3>${L('문', 'Doors')}</h3>${byDoor([['', L('관계없음', 'Not part of it')], ['in', L('들어가는 문', 'Way in')], ['out', L('나오는 문', 'Way out')], ['both', L('양쪽', 'Both ways')]], (id) => (c.in.includes(id) ? (c.out.includes(id) ? 'both' : 'in') : c.out.includes(id) ? 'out' : ''))}
    <h3>${L('규칙', 'Rules')}</h3><label class="field"><span>${L('재입장', 'Entering twice')}</span>${pick(Object.entries(RULES()), c.rule, 'data-k="rule"')}</label><label class="field"><span>${L('잊는 시간 (분)', 'Forget after (min)')}</span><input type="number" min="0" data-k="reset" value="${c.reset}"></label><label class="field"><span>${L('정원 (명)', 'At most (people)')}</span><input type="number" min="0" data-k="most" value="${c.most}"></label><p class="hint">${L('0은 제한 없음입니다. 나오는 문이 없으면 잊는 시간을 정해야 재입장을 막을 수 있습니다.', '0: no limit. Without a way out, stopping people needs a time after which the area forgets them.')}</p>`,
  interlock: (c) => `<h3>${L('함께 열리면 안 되는 문', 'Doors that must not open together')}</h3><div class="ticks tall">${doors.map((d) => `<label class="tick"><input type="checkbox" data-door="${d.id}" ${c.doors.includes(d.id) ? 'checked' : ''}><span>${esc(d.name)}</span></label>`).join('')}</div>`,
  fire: (c) => `<h3>${L('문', 'Doors')}</h3>${byDoor([['', L('그대로', 'As it is')], ['doors', L('열어 둠', 'Kept open')], ['points', L('대피 장소', 'Assembly point')]], (id) => (c.doors.includes(id) ? 'doors' : c.points.includes(id) ? 'points' : ''))}
    <h3>${L('명단에 넣을 구역', 'Areas whose people are listed')}</h3><div class="ticks">${all.filter((z) => z.kind === 'area').map((z) => `<label class="tick"><input type="checkbox" data-area="${z.id}" ${c.areas.includes(z.id) ? 'checked' : ''}><span>${esc(z.name)}</span></label>`).join('') || `<small>${L('구역(출입 인원)을 먼저 만들어야 안에 있던 사람을 압니다.', 'Who was inside is known only once there is an area.')}</small>`}</div><p class="hint">${L('아무것도 고르지 않으면 모든 구역입니다.', 'None chosen: all of them.')}</p>
    <h3>${L('화재 수신기가 연결된 입력', 'Inputs the fire panel hangs on')}</h3><div class="inputs"></div>`,
  guard: (c) => `<h3>${L('지키는 문', 'Doors')}</h3><div class="cols">${doors.map((d) => `<label class="tick"><input type="checkbox" data-door="${d.id}" ${c.doors.includes(d.id) ? 'checked' : ''}><span>${esc(d.name)}</span></label>`).join('')}</div>
    <h3>${L('경비를 해제할 수 있는 그룹', 'Groups that may end the guard')}</h3><div class="cols">${groups.map((g) => `<label class="tick"><input type="checkbox" data-key="${g.id}" ${c.keys.includes(g.id) ? 'checked' : ''}><span>${esc(g.name)}</span></label>`).join('')}</div>
    <h3>${L('시간', 'Time')}</h3><label class="field"><span>${L('자동 경비 일정', 'Guarded by schedule')}</span>${pick([[0, L('안 함', 'No')], ...times.filter((s) => s.id !== 1).map((s) => [s.id, s.name])], c.auto, 'data-k="auto"')}</label><label class="field"><span>${L('나갈 시간 (초)', 'Time to leave (s)')}</span><input type="number" min="0" max="3600" data-k="delay" value="${c.delay}"></label>
    <h3>${L('감지기가 연결된 입력', 'Inputs with detectors')}</h3><div class="inputs"></div>`,
  lift: (c) => `<label class="field"><span>${L('단말기의 문', 'Door of the terminal')}</span>${pick(doors.map((d) => [d.id, d.name]), c.door, 'data-k="door"')}</label><h3>${L('층', 'Floors')}</h3><p class="hint">${L('번호는 층 버튼을 여는 출력 번호입니다.', 'The number is that of the output for the floor’s button.')}</p><div class="floors"></div>`,
};
const BLANK = { area: { in: [], out: [], rule: 'hard', reset: 0, most: 0 }, interlock: { doors: [] }, fire: { doors: [], points: [], areas: [], inputs: [] }, guard: { doors: [], keys: [], auto: 0, delay: 30, inputs: [] }, lift: { door: 0, floors: [{ number: 1, name: '1F' }, { number: 2, name: '2F' }] } };
async function edit(kind, z) {
  const c = structuredClone(z?.config ?? BLANK[kind]); const [g, t] = KINDS()[kind];
  const r = await dialog({
    id: 'zone', icon: g, title: z?.name ?? t, width: 600,
    body: `<p class="note">${icon('info')}<span>${ABOUT()[kind]}</span></p><label class="field"><span>${L('이름', 'Name')}</span><input data-k="name" maxlength="80" value="${esc(z?.name)}" autofocus></label>${EDIT[kind](c)}<p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      if (kind === 'lift') grid($('.floors', box), [{ k: 'number', label: L('번호', 'Number'), type: 'number', min: 1, max: 128, width: 90 }, { k: 'name', label: L('이름', 'Name') }], c.floors, { add: L('층 추가', 'Add floor'), blank: (rows) => ({ number: Math.max(0, ...rows.map((f) => f.number)) + 1, name: '' }) });
      if (kind === 'fire' || kind === 'guard') { const sns = (S.live?.devices ?? []).filter((d) => d.approved).map((d) => [d.sn, d.name || d.sn]); grid($('.inputs', box), [{ k: 'sn', label: L('단말기', 'Terminal'), type: 'select', options: sns }, { k: 'number', label: L('입력 번호', 'Input'), type: 'number', min: 1, max: 64, width: 110 }], c.inputs, { add: L('입력 추가', 'Add input'), blank: () => ({ sn: sns[0]?.[0] ?? '', number: 1 }) }); }
    },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const v = (k) => $(`[data-k=${k}]`, box)?.value;
      const having = (...x) => [...box.querySelectorAll('[data-door]')].filter((i) => (i.type === 'checkbox' ? i.checked : x.includes(i.value))).map((i) => Number(i.dataset.door));
      const config = { area: () => ({ in: having('in', 'both'), out: having('out', 'both'), rule: v('rule'), reset: Number(v('reset')), most: Number(v('most')) }), interlock: () => ({ doors: having() }), guard: () => ({ doors: having(), keys: [...box.querySelectorAll('[data-key]:checked')].map((i) => Number(i.dataset.key)), auto: Number(v('auto')), delay: Number(v('delay')), inputs: c.inputs }), fire: () => ({ doors: having('doors'), points: having('points'), areas: [...box.querySelectorAll('[data-area]:checked')].map((i) => Number(i.dataset.area)), inputs: c.inputs }), lift: () => ({ door: Number(v('door')), floors: c.floors }) }[kind]();
      try { const n = { name: v('name'), kind, config }; await (z ? put(`zones/${z.id}`, n) : post('zones', n)); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  if (r === 'ok') await load();
}
