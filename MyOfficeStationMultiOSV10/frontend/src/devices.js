// Terminals at the doors: who is connected, who waits to be let in, virtual ones to try things.
import { L, eventName, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, form, say, showMenu } from './ui.js';
import { S, del, get, may, post, put } from './api.js';
import { ago, badge, empty, head, table } from './kit.js';
import { search } from './search.js';

let host; let app; let info = {};
export async function draw(h, a = app) {
  host = h; app = a; info = await get('settings');
  if (!host.isConnected) return;
  const admin = may('admin', 'devices');
  host.innerHTML = `${head(L('단말기', 'Terminals'), `${button('how', 'link', L('단말기 연결 방법', 'How to connect'))}${admin ? button('search', 'search', L('네트워크에서 장치 찾기', 'Find devices in the network')) + button('virtual', 'plus', L('가상 단말기', 'Virtual terminal'), { cls: 'primary' }) : ''}`)}<section class="cards"></section>`;
  host.onclick = act; live();
}
export function live() {
  const at = $('.cards', host); if (!at || !S.live) return;
  const admin = may('admin', 'devices');
  const state = (d) => (!d.approved ? badge('denied', L('승인 대기', 'Waiting')) : d.online ? badge('granted', L('연결됨', 'Online')) : badge('info', L('끊김', 'Offline')));
  at.innerHTML = S.live.devices.map((d) => `<article class="card device" data-sn="${esc(d.sn)}"><header>${icon('terminal')}<h3 title="${esc(d.name || d.sn)}">${esc(d.name || d.sn)}</h3>${state(d)}</header>
    <dl class="facts"><dt>${L('일련번호', 'Serial')}</dt><dd title="${esc(d.sn)}">${esc(d.sn)}</dd><dt>${L('모델', 'Model')}</dt><dd>${esc(d.model || '–')} ${esc(d.firmware)}</dd><dt>${L('주소', 'Address')}</dt><dd>${esc(d.ip || d.new_ip)}</dd><dt>${L('등록 인원', 'People')}</dt><dd>${d.people}</dd><dt>${L('마지막 연결', 'Last seen')}</dt><dd>${ago(d.seen)}</dd><dt>${L('보낼 명령', 'Commands')}</dt><dd>${d.waiting} ${d.failed ? badge('alarm', L(`실패 ${d.failed}`, `${d.failed} failed`)) : ''}</dd></dl>
    ${d.approved && d.new_ip ? `<p class="hint warn">${L(`다른 주소(${esc(d.new_ip)})에서 같은 일련번호가 연결하려 합니다. 단말기를 옮겼다면 다시 승인하세요.`, `The same serial number calls from ${esc(d.new_ip)}. If the terminal was moved, approve it again.`)}</p>` : ''}
    <footer>${admin && (!d.approved || d.new_ip) ? button('approve', 'check', L('승인', 'Approve'), { cls: 'primary' }) : ''}${d.simulated ? (may('operator', 'doors') ? button('tap', 'tap', L('출입 해 보기', 'Try to enter')) : '') + (may('operator', 'devices') ? button('happen', 'bell', L('상황 만들기', 'Make it happen')) : '') : ''}<i class="grow"></i>${admin ? button('more', 'gear', L('더 보기', 'More'), { text: false }) : ''}</footer></article>`).join('') || empty('terminal', L('아직 단말기가 없습니다. 실제 단말기에 서버 주소를 넣거나, 가상 단말기로 시험해 보세요.', 'No terminals yet: enter the server address at a real one, or try a virtual one.'));
}
const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
async function act(e) {
  const b = e.target.closest('.btn'); if (!b) return;
  const d = S.live.devices.find((x) => x.sn === b.closest('[data-sn]')?.dataset.sn);
  await run(async () => {
    if (b.dataset.act === 'how') await how();
    if (b.dataset.act === 'search') await search();
    if (b.dataset.act === 'virtual') await virtual();
    if (b.dataset.act === 'approve') { if (!d.approved) await letIn(d); else if (await confirm(L('단말기 승인', 'Approve terminal'), L(`일련번호 ${d.sn}, 주소 ${d.new_ip || d.ip}. 내 단말기가 맞는지 확인하세요. 승인하면 사용자 정보와 얼굴 사진을 이 단말기로 보냅니다.`, `Serial number ${d.sn}, address ${d.new_ip || d.ip}. Make sure it is yours: once approved, people and their face photos are sent to it.`), L('승인', 'Approve'))) await post(`devices/${encodeURIComponent(d.sn)}/approve`); }
    if (b.dataset.act === 'tap') await tap(d);
    if (b.dataset.act === 'happen') await happen(d);
    if (b.dataset.act === 'more') showMenu(more(d), b);
  })();
}
/** What an administrator can do with one. */
function more(d) {
  const at = `devices/${encodeURIComponent(d.sn)}`;
  return [
      ...(d.approved ? [{ icon: 'pen', label: L('이름 바꾸기', 'Rename'), run: run(async () => { const v = await form({ id: 'rename', icon: 'pen', title: L('이름 바꾸기', 'Rename'), fields: [{ k: 'name', label: L('이름', 'Name'), value: d.name || d.sn }], ok: L('저장', 'Save') }); if (v) await put(at, v); }) },
        ...(may('operator', 'access') ? [{ icon: 'send', label: L('사용자 내려보내기', 'Give it people'), run: run(() => givePeople(d)) }] : []),
        { icon: 'sync', label: L('모두 다시 보내기', 'Send everything again'), run: run(async () => { await post(`${at}/sync`); say(L('사용자와 권한을 모두 다시 보냅니다.', 'Sending all people and permissions again.')); }) },
        ...(d.fast && !d.simulated ? [{ icon: 'import', label: L('등록된 얼굴 가져오기', 'Bring its faces here'), run: run(async () => { await post(`${at}/collect`); say(L('단말기에 등록된 사람과 얼굴 특징을 한 번에 가져옵니다.', 'Its people and the numbers of their faces come here in one go.')); }) }] : []),
        { icon: 'list', label: L('명령 목록', 'Commands'), run: run(() => commands(d)) },
        { icon: 'power', label: L('다시 시작', 'Restart'), disabled: !d.online, run: run(async () => { if (await confirm(L('다시 시작', 'Restart'), L(`‘${d.name || d.sn}’을(를) 다시 시작할까요? 그동안 문이 동작하지 않을 수 있습니다.`, `Restart ${d.name || d.sn}? Its doors may not work meanwhile.`), L('다시 시작', 'Restart'))) await post(`${at}/reboot`); }) }, null] : []),
      { icon: 'trash', label: L('삭제', 'Delete'), run: run(async () => { if (await confirm(L('단말기 삭제', 'Delete terminal'), L(`‘${d.name || d.sn}’과(와) 그 문을 지웁니다. 단말기 안에 저장된 사용자는 남으니 단말기에서 따로 초기화하세요.`, `Deletes ${d.name || d.sn} and its doors here. People stored inside the terminal stay: reset it at the terminal.`), L('삭제', 'Delete'))) await del(at); }) },
  ];
}
/** For the menu of the right button. */
export function context(at) {
  const d = S.live?.devices.find((x) => x.sn === at.closest('[data-sn]')?.dataset.sn); if (!d) return [];
  const doors = S.live.doors.filter((x) => x.sn === d.sn);
  return [...(d.approved && doors.length && may('viewer', 'events') ? [{ icon: 'events', label: L('이 단말기의 기록', 'Events of this terminal'), run: () => app.go('events', { text: d.name || d.sn }) }, null] : []), ...(may('admin', 'devices') ? more(d) : [])];
}

/** Fields to choose who is registered at a terminal. People come by access groups: a new terminal is
 *  in none, so without an answer it would know nobody. */
async function whom(d) {
  if (!may('operator', 'access')) return { html: `<p class="hint">${L('사용자를 내려보내려면 출입 권한을 바꿀 수 있는 계정이 필요합니다.', 'Giving it people takes an account that may change access.')}</p>`, mount() {}, read: () => ({}) };
  const groups = await get('groups'); const name = L(`${d.name || d.sn} 출입`, `Access at ${d.name || d.sn}`).slice(0, 80); const all = S.live.people;
  const way = (v, t, on) => `<label class="tick"><input type="radio" name="whom" value="${v}" ${on ? 'checked' : ''}><span>${t}</span></label>`;
  return {
    html: `<h3>${L('이 단말기로 들어올 수 있는 사람', 'Who may come in here')}</h3>${way('all', L(`지금 등록된 모든 사용자 (${all}명)`, `Everybody registered now (${all})`))}${way('groups', L('고른 출입 그룹의 사람', 'The people of access groups'))}<div class="ticks whom">${groups.map((g) => `<label class="tick"><input type="checkbox" data-g="${g.id}"><span>${esc(g.name)} <small>${L(`${g.people}명`, `${g.people} people`)}</small></span></label>`).join('') || `<small>${L('아직 그룹이 없습니다.', 'No groups yet.')}</small>`}</div>${way('', L('나중에 정하기 (아무도 내려보내지 않음)', 'Later (nobody is sent)'))}
      <p class="note">${icon('info')}<span>${L(`서버에 저장된 얼굴, 카드, 비밀번호가 함께 내려갑니다. ‘모든 사용자’는 출입 그룹 ‘${esc(name)}’을(를) 만들어 넣습니다. 그 뒤에 새로 등록한 사람은 그룹에 넣어야 이 단말기로 내려갑니다.`, `Faces, cards and passwords kept at the server go along. “Everybody” makes the access group “${esc(name)}”. Who is registered later gets here once they are put in a group.`)}</span></p>`,
    mount: (box) => { const show = () => { $('.whom', box).hidden = $('[name=whom]:checked', box)?.value !== 'groups'; }; box.addEventListener('change', show); show(); },
    /** Nothing when there is no answer yet. */
    read: (box) => { const v = $('[name=whom]:checked', box)?.value; if (v === undefined) return null; const ids = [...box.querySelectorAll('[data-g]:checked')].map((i) => Number(i.dataset.g)); return v === 'all' ? { people: 'all', name } : v === 'groups' ? (ids.length ? { people: 'groups', groups: ids } : null) : {}; },
  };
}
async function ask(d, o) {
  const w = await whom(d);
  await dialog({
    ...o, width: 560, body: `${o.note}${w.html}<p class="error" role="alert"></p>`, mount: w.mount, buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', o.icon, o.ok, true]],
    press: async (b, box) => {
      if (b !== 'ok') return true; const bad = $('.error', box); const v = w.read(box);
      if (!v || (o.must && !v.people)) { bad.textContent = L('누구를 내려보낼지 고르세요.', 'Choose whom to send.'); return false; }
      try { const r = await post(`devices/${encodeURIComponent(d.sn)}/${o.to}`, v); if (v.people) say(r?.people === undefined ? L('등록된 사용자를 단말기로 내려보냅니다.', 'Its people are on the way.') : L(`사용자 ${r.people}명을 단말기로 내려보냅니다.`, `${r.people} people are on the way to it.`)); return true; } catch (x) { bad.textContent = problem(x); return false; }
    },
  });
}
const letIn = (d) => ask(d, { id: 'approve', icon: 'check', title: L('단말기 승인', 'Approve terminal'), to: 'approve', ok: L('승인', 'Approve'), note: `<p>${L(`일련번호 <b>${esc(d.sn)}</b>, 주소 ${esc(d.new_ip || d.ip)}. 내 단말기가 맞는지 확인하세요. 승인하면 고른 사람의 정보와 얼굴을 이 단말기로 보냅니다.`, `Serial number <b>${esc(d.sn)}</b>, address ${esc(d.new_ip || d.ip)}. Make sure it is yours: once approved, the chosen people and their faces are sent to it.`)}</p>` });
const givePeople = (d) => ask(d, { id: 'give', icon: 'send', title: L(`${d.name || d.sn} · 사용자 내려보내기`, `${d.name || d.sn} · give it people`), to: 'people', must: true, ok: L('내려보내기', 'Send'), note: `<p>${L('서버에 저장된 사용자를 이 단말기에 등록하고, 그 문으로 들어올 수 있게 합니다. 이미 있는 사람은 그대로입니다.', 'Registers people of the server at this terminal and lets them in at its doors. Who is there already stays.')}</p>` });
/** A new virtual terminal; answers its serial number. */
export async function virtual() {
  const v = await form({ id: 'virtual', icon: 'terminal', title: L('가상 단말기', 'Virtual terminal'), note: L('실제 단말기와 같은 프로토콜로 이 서버에 연결하는 연습용 단말기입니다.', 'A practice terminal: it talks to this server in the same protocol as a real one.'), fields: [{ k: 'name', label: L('이름', 'Name'), value: L('가상 단말기', 'Virtual terminal') }, { k: 'doors', label: L('문 개수', 'Doors'), type: 'number', min: 1, max: 8, value: 2 }, { k: 'osdp', label: L('종류', 'Kind'), type: 'select', value: 0, options: [[0, L('얼굴·카드 단말기', 'Face and card terminal')], [1, L('컨트롤러 + OSDP 카드 리더', 'Controller with OSDP card readers')]] }], ok: L('추가', 'Add') });
  return v ? (await post('devices/virtual', { ...v, osdp: v.osdp === '1' })).sn : '';
}
export async function how() {
  if (!info.terminalPort) info = await get('settings');
  const at = (info.addresses?.length ? info.addresses : ['127.0.0.1']).map((a) => `<code>${esc(a)}</code>`).join(', ');
  dialog({ id: 'how', icon: 'link', title: L('단말기 연결 방법', 'How to connect a terminal'), width: 560, body: `<ol class="steps"><li>${L('단말기 메뉴에서 통신 설정의 “클라우드 서버(ADMS)”를 엽니다.', 'At the terminal open the communication settings, “Cloud server (ADMS)”.')}</li><li>${L('서버 주소', 'Server address')}: ${at}</li><li>${L('서버 포트', 'Server port')}: <code>${info.terminalPort}</code></li><li>${info.https ? L('HTTPS를 켤 수 있습니다(설정 › 보안 연결의 인증서). 도메인 이름 사용은 끕니다.', 'HTTPS may be turned on (certificate under Settings › Encryption); the domain name off.') : L('HTTPS와 도메인 이름 사용은 끕니다.', 'Turn HTTPS and the domain name off.')}</li><li>${L('잠시 뒤 이 화면에 “승인 대기”로 나타나면 일련번호를 확인하고 승인합니다.', 'Soon it appears here as “Waiting”: check the serial number and approve it.')}</li></ol><p class="note">${icon('info')}<span>${L('HTTPS를 쓰지 않으면 연결은 암호화되지 않으므로 단말기 전용 네트워크에서 쓰세요. 방화벽에서 위 포트를 열어야 할 수 있습니다.', 'Without HTTPS the connection is not encrypted: keep terminals in a network of their own. The firewall may have to let the port through.')}</span></p>` });
}
/** `at`: the number of the door to begin with. */
export async function tap(d, at = 0) {
  // Not every account may see people or visitors: their numbers can be typed then.
  const [people, visitors, zones] = await Promise.all([get('people').catch(() => []), get('visitors').catch(() => []), get('zones')]);
  for (const v of visitors) if (v.state === 'in') people.push({ pin: v.pin, name: L(`방문자 ${v.name}`, `Visitor ${v.name}`) });
  const doors = S.live.doors.filter((x) => x.sn === d.sn); const osdp = d.config?.includes('"osdp":true');
  const lift = (n) => zones.find((z) => z.kind === 'lift' && z.config.door === doors.find((x) => String(x.number) === String(n))?.id);
  const field = (label, inner) => `<label class="field"><span>${label}</span>${inner}</label>`;
  const ways = [['', L('아무거나', 'Any')], ['face', L('얼굴', 'Face')], ['card', L('카드', 'Card')], ['password', L('비밀번호', 'Password')], ['finger', L('지문', 'Fingerprint')], ['palm', L('손바닥', 'Palm')], ['qr', L('QR 출입증', 'QR pass')], ['number', L('카드 번호를 직접', 'A card number')], ['text', L('QR 코드의 글자를 직접', 'The text of a QR code')]].filter(([w]) => !osdp || w === '' || w === 'number');
  await dialog({
    id: 'tap', icon: 'tap', title: d.name || d.sn, width: 460,
    body: `${field(L('방법', 'By'), `<select data-k="way">${ways.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select>`)}${field(L('사람', 'Person'), people.length ? `<select data-k="pin">${people.map((p) => `<option value="${esc(p.pin)}">${esc(p.name)} (${esc(p.pin)})</option>`).join('')}<option value="999999999">${L('모르는 사람', 'Somebody unknown')}</option></select>` : `<input data-k="pin" inputmode="numeric" maxlength="9" placeholder="${L('번호', 'Number')}">`)}${field(L('읽을 내용', 'What is read'), '<input data-k="read" spellcheck="false" autocomplete="off">')}${field(L('문', 'Door'), `<select data-k="door">${doors.map((x) => `<option value="${x.number}" ${x.number === at ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`)}${field(L('층', 'Floor'), '<select data-k="floor"></select>')}${osdp ? `<p class="hint">${L('사람의 카드가 가상 OSDP 리더(보안 채널)와 컨트롤러를 거쳐 갑니다.', 'The person’s card travels through a virtual OSDP reader (secure channel) and the controller.')} <span class="lines"></span></p>` : ''}<p class="result" role="status"></p>`,
    mount: async (box) => {
      const [door, floor, way] = ['door', 'floor', 'way'].map((k) => $(`[data-k=${k}]`, box));
      const show = () => { const z = lift(door.value); floor.closest('.field').hidden = !z; floor.innerHTML = z ? z.config.floors.map((f) => `<option value="${f.number}">${esc(f.name)}</option>`).join('') : '<option value="0"></option>'; };
      const by = () => { const raw = ['number', 'text'].includes(way.value); $('[data-k=read]', box).closest('.field').hidden = !raw; $('[data-k=pin]', box).closest('.field').hidden = raw; };
      door.onchange = show; way.onchange = by; show(); by();
      if (osdp) { const all = await get(`devices/${encodeURIComponent(d.sn)}/readers`).catch(() => []); $('.lines', box).textContent = all.map((r) => L(`리더 ${r.door}: ${r.problem || (r.secure ? '암호화 연결됨' : '연결 중')}`, `Reader ${r.door}: ${r.problem || (r.secure ? 'connected, encrypted' : 'connecting')}`)).join(' · '); }
    },
    buttons: [['ok', 'close', L('닫기', 'Close')], ['try', 'tap', L('인증하기', 'Try'), true]],
    press: async (b, box) => {
      if (b !== 'try') return true;
      const at = $('.result', box); const v = (k) => $(`[data-k=${k}]`, box).value.trim(); const way = v('way');
      const what = way === 'number' ? { card: v('read') } : way === 'text' ? { qr: v('read') } : { pin: v('pin'), way };
      try { const { event } = await post('tap', { sn: d.sn, ...what, door: Number(v('door')), floor: Number(v('floor')) }); at.innerHTML = badge([0, 3].includes(event) ? 'granted' : event >= 940 ? 'info' : 'denied', eventName(event)); } catch (x) { at.textContent = problem(x); }
      return false;
    },
  });
}
/** What may happen at a door besides somebody coming. */
async function happen(d) {
  const doors = S.live.doors.filter((x) => x.sn === d.sn);
  const kinds = { forced: L('문이 강제로 열림', 'Door forced open'), held: L('문이 오래 열려 있음', 'Door held open'), closed: L('문을 닫음', 'Door closed'), tamper: L('단말기 뜯김', 'Terminal tampered with'), duress: L('협박 신호', 'Duress'), exit: L('나가기 버튼', 'Exit button'), input: L('입력 켜짐 (화재 수신기 등)', 'Input on (a fire panel, say)'), 'input-off': L('입력 꺼짐', 'Input off') };
  await dialog({
    id: 'happen', icon: 'bell', title: L('상황 만들기', 'Make it happen'), width: 460,
    body: `<label class="field"><span>${L('일어날 일', 'What')}</span><select data-k="what">${Object.entries(kinds).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select></label><label class="field"><span>${L('문 또는 입력', 'Door or input')}</span><select data-k="door">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}">${n}${doors.find((x) => x.number === n) ? ` · ${esc(doors.find((x) => x.number === n).name)}` : ''}</option>`).join('')}</select></label><p class="result" role="status"></p>`,
    buttons: [['ok', 'close', L('닫기', 'Close')], ['try', 'bell', L('일으키기', 'Do it'), true]],
    press: async (b, box) => { if (b !== 'try') return true; const what = $('[data-k=what]', box).value; const at = $('.result', box); try { await post(`devices/${encodeURIComponent(d.sn)}/happen`, { what, door: Number($('[data-k=door]', box).value) }); at.innerHTML = badge('info', kinds[what]); } catch (x) { at.textContent = problem(x); } return false; },
  });
}
async function commands(d) {
  const all = await get(`devices/${encodeURIComponent(d.sn)}/commands`);
  const states = { queued: ['info', L('대기', 'Waiting')], sent: ['info', L('보냄', 'Sent')], done: ['granted', L('완료', 'Done')], failed: ['alarm', L('실패', 'Failed')] };
  dialog({ id: 'commands', icon: 'list', title: L('명령 목록', 'Commands'), width: 860, body: all.length ? `<div class="scroll tall">${table([{ label: '#', cell: (c) => c.id }, { label: L('상태', 'State'), cell: (c) => badge(...(states[c.state] ?? ['info', c.state])) }, { label: L('응답', 'Answer'), cell: (c) => esc(c.ret ?? '–') }, { label: L('명령', 'Command'), cls: 'code', cell: (c) => `<code title="${esc(c.body)}">${esc(c.body)}</code>` }], all)}</div>` : empty('list', L('보낸 명령이 없습니다.', 'No commands.')) });
}
