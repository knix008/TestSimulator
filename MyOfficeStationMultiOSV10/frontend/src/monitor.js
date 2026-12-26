// What happens now: numbers of today, every door, the newest events.
import { L } from './i18n.js';
import { icon } from './icons.js';
import { $, button, dialog, esc, form, say } from './ui.js';
import { S, get, may, post, put } from './api.js';
import { problem } from './i18n.js';
import { badge, empty, eventColumns, head, jpeg, rowsDo, showEvent, table } from './kit.js';

let host; let app; let fresh = new Set();
/** The state of a door in one word and one colour. */
export const doorState = (d) => (!d.online ? ['info', L('단말기 끊김', 'Offline')] : d.alarm ? ['alarm', L('경보', 'Alarm')] : d.held ? ['alarm', L('비상 개방', 'Held open')] : d.sensor === 2 ? ['denied', L('열림', 'Open')] : d.sensor === 1 ? ['granted', L('닫힘', 'Closed')] : ['granted', L('정상', 'Normal')]);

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
  const { today, devices, doors, people, fires, visitors } = S.live;
  $('.fires', host).innerHTML = fires.map((z) => `<p class="${z.state === 'fire' ? 'blaze' : 'drill'}">${icon('fire')}<b>${esc(z.name)}</b><span>${z.state === 'fire' ? L('화재 경보: 문을 열어 두고 있습니다.', 'Fire alarm: doors are kept open.') : L('대피 훈련 중', 'Drill')}</span><i class="grow"></i>${button('to-zones', 'people', L('대피 명단', 'List of people'))}</p>`).join('');
  const on = devices.filter((d) => d.approved);
  const wait = devices.filter((d) => !d.approved).length;
  const tile = (glyph, n, text, to, cls = '') => `<button type="button" class="tile ${cls}" data-to="${to}">${icon(glyph)}<b>${n}</b><span>${text}</span></button>`;
  $('.tiles', host).innerHTML = tile('check', today.granted, L('오늘 승인', 'Granted today'), 'granted') + tile('close', today.denied, L('오늘 거부', 'Denied today'), 'denied') + tile('bell', today.alarm, L('오늘 경보', 'Alarms today'), 'alarm', today.alarm ? 'warn' : '') + tile('terminal', `${on.filter((d) => d.online).length}/${on.length}`, wait ? L(`단말기 · 승인 대기 ${wait}`, `Terminals · ${wait} waiting`) : L('연결된 단말기', 'Terminals online'), 'devices', wait ? 'warn' : '') + tile('people', people, visitors ? L(`사용자 · 방문 중 ${visitors}`, `People · ${visitors} visiting`) : L('사용자', 'People'), 'people');
  $('.doors', host).innerHTML = doors.length ? doors.map((d) => { const [c, t] = doorState(d); return `<article class="card door ${c}" data-door="${d.id}"><header>${icon(d.sensor === 2 ? 'dooropen' : 'door')}<h3 title="${esc(d.name)}">${esc(d.name)}</h3>${badge(c, t)}</header><small>${esc(d.device)} · ${L(`문 ${d.number}`, `door ${d.number}`)}</small><footer>${may('operator') ? button('open', 'dooropen', L('열기', 'Open'), { off: !d.online }) : ''}${d.alarm && may('operator') ? button('quiet', 'mute', L('경보 끄기', 'Silence')) : ''}${d.camera ? button('look', 'camera', L('카메라 보기', 'Look'), { text: false }) : ''}${may('admin') ? button('door-edit', 'pen', L('문 설정', 'Door settings'), { text: false }) : ''}</footer></article>`; }).join('') : empty('door', L('아직 출입문이 없습니다. 단말기를 연결하거나 예제를 넣어 보세요.', 'No doors yet: connect a terminal, or add the examples.'), may('admin') ? `<div class="pair">${button('to-devices', 'terminal', L('단말기로', 'To the terminals'))}${button('demo', 'plus', L('예제 데이터 넣기', 'Add examples'))}</div>` : '');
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
    if (b.dataset.act === 'look') look(d.camera, d.name);
    if (b.dataset.act === 'door-edit') await edit(d);
    if (b.dataset.act === 'to-zones') app.go('zones');
    if (b.dataset.act === 'to-devices') app.go('devices');
    if (b.dataset.act === 'demo') await demo();
  } catch (x) { say(problem(x), true); }
}
export async function demo() { const { lang } = await import('./i18n.js'); await post('demo', { ko: lang() === 'ko' }); say(L('예제 사용자, 가상 단말기, 2주 분량의 기록을 넣었습니다.', 'Added example people, a virtual terminal and two weeks of events.')); }

async function edit(d) {
  const cams = await get('cameras');
  const v = await form({ id: 'door', icon: 'door', title: L('출입문 설정', 'Door settings'), fields: [{ k: 'name', label: L('이름', 'Name'), value: d.name }, { k: 'seconds', label: L('열림 시간(초)', 'Open for (s)'), type: 'number', min: 1, max: 254, value: d.seconds }, { k: 'camera', label: L('카메라', 'Camera'), type: 'select', value: d.camera, options: [[0, L('없음', 'None')], ...cams.map((c) => [c.id, c.name])] }], ok: L('저장', 'Save'), note: L('카메라를 고르면 이 문에서 일이 생길 때 사진을 남깁니다.', 'With a camera, a picture is kept whenever something happens at this door.') });
  if (v) await put(`doors/${d.id}`, { ...v, camera: Number(v.camera) });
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
