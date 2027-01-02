// What happens now: numbers of today, every door, the newest events.
import { L } from './i18n.js';
import { icon } from './icons.js';
import { $, button, dialog, esc, say } from './ui.js';
import { S, get, may, post, put } from './api.js';
import { problem } from './i18n.js';
import { holdWindow, holdWords, holding, lockAll, release } from './doors.js';
import { badge, empty, eventColumns, head, jpeg, rowsDo, showEvent, table } from './kit.js';

let host; let app; let fresh = new Set();
/** The state of a door in one word and one colour. */
export const doorState = (d) => (!d.online ? ['info', L('단말기 끊김', 'Offline')] : d.alarm ? ['alarm', L('경보', 'Alarm')] : d.mode === 'fire' ? ['alarm', L('비상 개방', 'Held open')] : d.mode === 'lock' ? ['denied', L('잠김', 'Locked')] : d.mode === 'force' ? ['denied', L('강제 개방', 'Kept open')] : d.mode === 'open' ? ['granted', L('개방 시간', 'Open hours')] : d.sensor === 2 ? ['denied', L('열림', 'Open')] : d.sensor === 1 ? ['granted', L('닫힘', 'Closed')] : ['granted', L('정상', 'Normal')]);

export function draw(h, a) {
  host = h; app = a; fresh = new Set();
  if (!S.live) { host.innerHTML = empty('sync', L('불러오는 중…', 'Loading…')); return; }
  host.innerHTML = `${head(L('모니터', 'Monitor'))}<section class="fires"></section><section class="tiles"></section><div class="monitor-body"><section class="doors"></section><section class="log card"><h2>${icon('events')}${L('실시간 기록', 'Live events')}</h2><div class="scroll"></div></section></div>`;
  rowsDo($('.log', host), (id) => showEvent(S.events.find((e) => String(e.id) === id), app.go));
  host.addEventListener('click', act);
  fill();
}
export function live(f) {
  if (!$('.tiles', host)) { draw(host, app); return; }
  fresh = new Set(f.map((e) => e.id));
  fill();
}
function fill() {
  const { today, devices, doors, people, fires, guards, visitors } = S.live;
  $('.fires', host).innerHTML = fires.map((z) => `<p class="${z.state === 'fire' ? 'blaze' : 'drill'}">${icon('fire')}<b>${esc(z.name)}</b><span>${z.state === 'fire' ? L('화재 경보: 문을 열어 두고 있습니다.', 'Fire alarm: doors are kept open.') : L('대피 훈련 중', 'Drill')}</span><i class="grow"></i>${button('to-zones', 'people', L('대피 명단', 'List of people'))}</p>`).join('') + guards.filter((z) => z.state === 'alarm').map((z) => `<p class="blaze">${icon('guard')}<b>${esc(z.name)}</b><span>${L('경비 중인 구역에 누군가 있습니다.', 'Somebody is where nobody should be.')}</span><i class="grow"></i>${button('to-zones', 'zones', L('구역으로', 'To the zones'))}</p>`).join('');
  const on = devices.filter((d) => d.approved);
  const wait = devices.filter((d) => !d.approved).length;
  const tile = (glyph, n, text, to, cls = '') => `<button type="button" class="tile ${cls}" data-to="${to}">${icon(glyph)}<b>${n}</b><span>${text}</span></button>`;
  $('.tiles', host).innerHTML = tile('check', today.granted, L('오늘 승인', 'Granted today'), 'granted') + tile('close', today.denied, L('오늘 거부', 'Denied today'), 'denied') + tile('bell', today.alarm, L('오늘 경보', 'Alarms today'), 'alarm', today.alarm ? 'warn' : '') + tile('terminal', `${on.filter((d) => d.online).length}/${on.length}`, wait ? L(`단말기 · 승인 대기 ${wait}`, `Terminals · ${wait} waiting`) : L('연결된 단말기', 'Terminals online'), 'devices', wait ? 'warn' : '') + tile('people', people, visitors ? L(`사용자 · 방문 중 ${visitors}`, `People · ${visitors} visiting`) : L('사용자', 'People'), 'people');
  $('.doors', host).innerHTML = doors.length ? doors.map((d) => { const [c, t] = doorState(d); return `<article class="card door ${c}" data-door="${d.id}"><header>${icon(d.mode === 'lock' ? 'lock' : d.mode === 'force' ? 'hold' : d.sensor === 2 ? 'dooropen' : 'door')}<h3 title="${esc(d.name)}">${esc(d.name)}</h3>${badge(c, t)}</header><small>${esc(d.device)} · ${L(`문 ${d.number}`, `door ${d.number}`)}${holding(d) ? ` · <b>${esc(holdWords(d))}</b>` : ''}</small><footer>${may('operator', 'doors') ? button('open', 'dooropen', L('열기', 'Open'), { off: !d.online }) : ''}${d.alarm && may('operator', 'doors') ? button('quiet', 'mute', L('경보 끄기', 'Silence')) : ''}${may('operator', 'doors') ? button(d.locked ? 'unlock' : 'lock', d.locked ? 'unlock' : 'lock', d.locked ? L('잠금 풀기', 'Unlock') : L('잠그기', 'Lock'), { text: false }) + (d.forced ? button('release', 'release', L('강제 개방 끝내기', 'End keeping it open'), { text: false }) : button('hold', 'hold', L('강제 개방…', 'Keep it open…'), { text: false })) : ''}${d.camera ? button('look', 'camera', L('카메라 보기', 'Look'), { text: false }) : ''}${may('admin', 'doors') ? button('door-edit', 'pen', L('문 설정', 'Door settings'), { text: false }) : ''}</footer></article>`; }).join('') : empty('door', L('아직 출입문이 없습니다. 단말기를 연결하거나 예제를 넣어 보세요.', 'No doors yet: connect a terminal, or add the examples.'), may('admin', 'devices') ? `<div class="pair">${button('to-devices', 'terminal', L('단말기로', 'To the terminals'))}${may('admin') ? button('demo', 'plus', L('예제 데이터 넣기', 'Add examples')) : ''}</div>` : '');
  $('.log .scroll', host).innerHTML = S.events.length ? table(eventColumns().map((c, i) => (i ? c : { ...c, cell: (e) => esc(e.at.slice(5)) })), S.events.slice(0, 100)) : empty('events', L('아직 기록이 없습니다.', 'Nothing has happened yet.'));
  for (const r of host.querySelectorAll('.log [data-row]')) if (fresh.has(Number(r.dataset.row))) r.classList.add('new');
}
async function act(e) {
  const t = e.target.closest('[data-to]');
  if (t) { const v = t.dataset.to; if (v === 'devices' || v === 'people') app.go(v); else app.go('events', { class: v, from: S.live && new Date().toLocaleDateString('sv') }); return; }
  const b = e.target.closest('.btn'); if (!b) return;
  const d = S.live.doors.find((x) => String(x.id) === b.closest('[data-door]')?.dataset.door);
  try {
    if (b.dataset.act === 'open') { await post(`doors/${d.id}/open`); say(L(`‘${d.name}’에 열기 명령을 보냈습니다.`, `Told ${d.name} to open.`)); }
    if (b.dataset.act === 'quiet') await post(`doors/${d.id}/quiet`);
    if (b.dataset.act === 'lock' || b.dataset.act === 'unlock') await post('lockdown', { on: b.dataset.act === 'lock', doors: [d.id] });
    if (b.dataset.act === 'hold') await holdWindow([d.id]);
    if (b.dataset.act === 'release') await release([d.id]);
    if (b.dataset.act === 'look') look(d.camera, d.name);
    if (b.dataset.act === 'door-edit') await edit(d);
    if (b.dataset.act === 'to-zones') app.go('zones');
    if (b.dataset.act === 'to-devices') app.go('devices');
    if (b.dataset.act === 'demo') await demo();
  } catch (x) { say(problem(x), true); }
}
/** For the menu of the right button. */
export function context(at) {
  const see = may('viewer', 'events'); const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  const e = S.events.find((x) => String(x.id) === at.closest('.log [data-row]')?.dataset.row);
  if (e) return [{ icon: 'eye', label: L('자세히 보기', 'Look at it'), run: () => showEvent(e, app.go) }, ...(see && e.pin ? [{ icon: 'person', label: L('이 사람의 기록', 'Events of this person'), run: () => app.go('events', e.name ? { person: e.name } : { text: e.pin }) }] : []), ...(see && e.door ? [{ icon: 'door', label: L('이 문의 기록', 'Events at this door'), run: () => app.go('events', { door: e.door }) }] : [])];
  const d = S.live?.doors.find((x) => String(x.id) === at.closest('.door[data-door]')?.dataset.door);
  const op = may('operator', 'doors'); const times = may('viewer', 'access') ? [{ icon: 'clock', label: L('문 일정', 'Schedules of the doors'), run: () => app.go('access', { tab: 'doors' }) }] : [];
  if (d) return [...(see ? [{ icon: 'events', label: L('이 문의 기록', 'Events at this door'), run: () => app.go('events', { door: d.name }) }] : []), ...times];
  if (at.closest('.tile')) return [];
  return [...(op ? [{ icon: 'hold', label: L('강제 개방…', 'Keep doors open…'), run: () => holdWindow() }, { icon: 'release', label: L('강제 개방 모두 끝내기', 'End keeping doors open'), disabled: !S.live?.doors.some((x) => x.forced), run: run(() => release()) }, { icon: 'lock', label: L('모든 문 잠그기', 'Lock every door'), run: () => lockAll(true) }, { icon: 'unlock', label: L('모든 문 잠금 풀기', 'Unlock every door'), disabled: !S.live?.doors.some((x) => x.locked), run: () => lockAll(false) }] : []), ...times];
}
export async function demo() { const { lang } = await import('./i18n.js'); await post('demo', { ko: lang() === 'ko' }); say(L('예제 사용자, 가상 단말기, 2주 분량의 기록을 넣었습니다.', 'Added example people, a virtual terminal and two weeks of events.')); }

const WAYS = () => ({ face: L('얼굴', 'Face'), card: L('카드', 'Card'), password: L('비밀번호', 'Password'), finger: L('지문', 'Fingerprint'), palm: L('손바닥', 'Palm'), qr: L('QR 출입증', 'QR pass') });
/** Name, camera, and how the door stands and what it asks for. */
export async function edit(d) {
  const [cams, times, groups] = await Promise.all([get('cameras'), get('schedules'), get('groups')]);
  const r = { open: 0, first: false, lock: 0, ways: [], two: false, second: 0, ...d.rule };
  const field = (label, inner) => `<label class="field"><span>${label}</span>${inner}</label>`;
  const choose = (k, v, list) => `<select data-k="${k}">${list.map(([i, t]) => `<option value="${i}" ${i === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const tick = (k, on, text, more = 'data-k') => `<label class="tick"><input type="checkbox" ${more}="${k}" ${on ? 'checked' : ''}><span>${text}</span></label>`;
  const hours = [[0, L('없음', 'None')], ...times.map((s) => [s.id, s.id === 1 ? L('항상', 'Always') : s.name])];
  await dialog({
    id: 'door', icon: 'door', title: L('출입문 설정', 'Door settings'), width: 560,
    body: `${field(L('이름', 'Name'), `<input data-k="name" maxlength="80" value="${esc(d.name)}" autofocus>`)}${field(L('열림 시간(초)', 'Open for (s)'), `<input type="number" min="1" max="254" data-k="seconds" value="${d.seconds}">`)}${field(L('카메라', 'Camera'), choose('camera', d.camera, [[0, L('없음', 'None')], ...cams.map((c) => [c.id, c.name])]))}
      <p class="note">${icon('info')}<span>${L('카메라를 고르면 이 문에서 일이 생길 때 사진을 남깁니다.', 'With a camera, a picture is kept whenever something happens at this door.')}</span></p>
      <h3>${L('시간에 따라', 'By the clock')}</h3>${field(L('열어 두는 일정', 'Stands open'), choose('open', r.open, hours))}<div class="after">${tick('first', r.first, L('첫 사람이 들어온 뒤부터 열어 두기', 'Only after the first person came in'))}</div>${field(L('잠그는 일정', 'Locked'), choose('lock', r.lock, hours))}
      <h3>${L('본인 확인', 'Showing who one is')}</h3><p class="hint">${L('고른 것을 모두 보여야 열립니다. 고르지 않으면 단말기가 받는 아무 방법이나 됩니다.', 'All that is chosen has to be shown. Nothing chosen: whatever the terminal takes.')}</p><div class="cols">${Object.entries(WAYS()).map(([k, t]) => tick(k, r.ways.includes(k), t, 'data-way')).join('')}</div>
      <h3>${L('두 사람', 'Two people')}</h3>${tick('two', r.two, L('두 사람이 차례로 인증해야 열기', 'Opens when two people show up one after the other'))}<div class="second">${field(L('한 사람은', 'One of them from'), choose('second', r.second, [[0, L('누구나', 'Anybody')], ...groups.map((g) => [g.id, g.name])]))}</div><p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => { const show = () => { $('.after', box).hidden = $('[data-k=open]', box).value === '0'; $('.second', box).hidden = !$('[data-k=two]', box).checked; }; box.addEventListener('change', show); show(); },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const v = Object.fromEntries([...box.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.type === 'checkbox' ? i.checked : i.dataset.k === 'name' ? i.value : Number(i.value)]));
      const { name, seconds, camera, ...rule } = v;
      try { await put(`doors/${d.id}`, { name, seconds, camera, rule: { ...rule, ways: [...box.querySelectorAll('[data-way]:checked')].map((i) => i.dataset.way) } }); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
}
/** A window with the moving picture of a camera. */
export function look(id, name) {
  let on = true;
  return dialog({ id: 'camera', icon: 'camera', title: name, width: 720, body: '<div class="live"></div>', buttons: [['ok', 'check', L('닫기', 'Close'), true]], mount: (box) => watch($('.live', box), id, () => on && box.isConnected) }).then((r) => { on = false; return r; });
}
/** Picture after picture for as long as `wanted` says. */
export async function watch(at, id, wanted) {
  at.innerHTML = empty('sync', L('연결하는 중…', 'Connecting…'));
  let img = null;
  while (wanted()) {
    const t = performance.now();
    try {
      const b = await get(`cameras/${id}/frame`);
      if (!wanted()) return;
      if (!img) { at.innerHTML = '<img alt="">'; img = at.firstChild; }
      img.src = jpeg(b);
      await new Promise((r) => { setTimeout(r, Math.max(120, 400 - (performance.now() - t))); });
    } catch (e) {
      if (!wanted()) return;
      img = null; at.innerHTML = empty('camera', problem(e));
      await new Promise((r) => { setTimeout(r, 4000); });
    }
  }
}
