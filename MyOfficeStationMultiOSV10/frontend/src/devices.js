// Terminals at the doors: who is connected, who waits to be let in, virtual ones to try things.
import { L, eventName, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, form, say, showMenu } from './ui.js';
import { S, del, get, may, post, put } from './api.js';
import { ago, badge, empty, head, table } from './kit.js';

let host; let info = {};
export async function draw(h) {
  host = h; info = await get('settings');
  if (!host.isConnected) return;
  const admin = may('admin');
  host.innerHTML = `${head(L('단말기', 'Terminals'), `${button('how', 'link', L('단말기 연결 방법', 'How to connect'))}${admin ? button('virtual', 'plus', L('가상 단말기', 'Virtual terminal'), { cls: 'primary' }) : ''}`)}<section class="cards"></section>`;
  host.onclick = act; live();
}
export function live() {
  const at = $('.cards', host); if (!at || !S.live) return;
  const admin = may('admin');
  const state = (d) => (!d.approved ? badge('denied', L('승인 대기', 'Waiting')) : d.online ? badge('granted', L('연결됨', 'Online')) : badge('info', L('끊김', 'Offline')));
  at.innerHTML = S.live.devices.map((d) => `<article class="card device" data-sn="${esc(d.sn)}"><header>${icon('terminal')}<h3 title="${esc(d.name || d.sn)}">${esc(d.name || d.sn)}</h3>${state(d)}</header>
    <dl class="facts"><dt>${L('일련번호', 'Serial')}</dt><dd title="${esc(d.sn)}">${esc(d.sn)}</dd><dt>${L('모델', 'Model')}</dt><dd>${esc(d.model || '–')} ${esc(d.firmware)}</dd><dt>${L('주소', 'Address')}</dt><dd>${esc(d.ip || d.new_ip)}</dd><dt>${L('등록 인원', 'People')}</dt><dd>${d.people}</dd><dt>${L('마지막 연결', 'Last seen')}</dt><dd>${ago(d.seen)}</dd><dt>${L('보낼 명령', 'Commands')}</dt><dd>${d.waiting} ${d.failed ? badge('alarm', L(`실패 ${d.failed}`, `${d.failed} failed`)) : ''}</dd></dl>
    ${d.approved && d.new_ip ? `<p class="hint warn">${L(`다른 주소(${esc(d.new_ip)})에서 같은 일련번호가 연결하려 합니다. 단말기를 옮겼다면 다시 승인하세요.`, `The same serial number calls from ${esc(d.new_ip)}. If the terminal was moved, approve it again.`)}</p>` : ''}
    <footer>${admin && (!d.approved || d.new_ip) ? button('approve', 'check', L('승인', 'Approve'), { cls: 'primary' }) : ''}${d.simulated && may('operator') ? button('tap', 'tap', L('출입 해 보기', 'Try to enter')) : ''}<i class="grow"></i>${admin ? button('more', 'gear', L('더 보기', 'More'), { text: false }) : ''}</footer></article>`).join('') || empty('terminal', L('아직 단말기가 없습니다. 실제 단말기에 서버 주소를 넣거나, 가상 단말기로 시험해 보세요.', 'No terminals yet: enter the server address at a real one, or try a virtual one.'));
}
async function act(e) {
  const b = e.target.closest('.btn'); if (!b) return;
  const d = S.live.devices.find((x) => x.sn === b.closest('[data-sn]')?.dataset.sn);
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  await run(async () => {
    if (b.dataset.act === 'how') how();
    if (b.dataset.act === 'virtual') { const v = await form({ id: 'virtual', icon: 'terminal', title: L('가상 단말기', 'Virtual terminal'), note: L('실제 단말기와 같은 프로토콜로 이 서버에 연결하는 연습용 단말기입니다.', 'A practice terminal: it talks to this server in the same protocol as a real one.'), fields: [{ k: 'name', label: L('이름', 'Name'), value: L('가상 단말기', 'Virtual terminal') }, { k: 'doors', label: L('문 개수', 'Doors'), type: 'number', min: 1, max: 8, value: 2 }], ok: L('추가', 'Add') }); if (v) await post('devices/virtual', v); }
    if (b.dataset.act === 'approve') { if (await confirm(L('단말기 승인', 'Approve terminal'), L(`일련번호 ${d.sn}, 주소 ${d.new_ip || d.ip}. 내 단말기가 맞는지 확인하세요. 승인하면 사용자 정보와 얼굴 사진을 이 단말기로 보냅니다.`, `Serial number ${d.sn}, address ${d.new_ip || d.ip}. Make sure it is yours: once approved, people and their face photos are sent to it.`), L('승인', 'Approve'))) await post(`devices/${encodeURIComponent(d.sn)}/approve`); }
    if (b.dataset.act === 'tap') await tap(d);
    if (b.dataset.act === 'more') {
      const at = `devices/${encodeURIComponent(d.sn)}`;
      showMenu([
        ...(d.approved ? [{ icon: 'pen', label: L('이름 바꾸기', 'Rename'), run: run(async () => { const v = await form({ id: 'rename', icon: 'pen', title: L('이름 바꾸기', 'Rename'), fields: [{ k: 'name', label: L('이름', 'Name'), value: d.name || d.sn }], ok: L('저장', 'Save') }); if (v) await put(at, v); }) },
          { icon: 'sync', label: L('모두 다시 보내기', 'Send everything again'), run: run(async () => { await post(`${at}/sync`); say(L('사용자와 권한을 모두 다시 보냅니다.', 'Sending all people and permissions again.')); }) },
          { icon: 'list', label: L('명령 목록', 'Commands'), run: run(() => commands(d)) },
          { icon: 'power', label: L('다시 시작', 'Restart'), disabled: !d.online, run: run(async () => { if (await confirm(L('다시 시작', 'Restart'), L(`‘${d.name || d.sn}’을(를) 다시 시작할까요? 그동안 문이 동작하지 않을 수 있습니다.`, `Restart ${d.name || d.sn}? Its doors may not work meanwhile.`), L('다시 시작', 'Restart'))) await post(`${at}/reboot`); }) }, null] : []),
        { icon: 'trash', label: L('삭제', 'Delete'), run: run(async () => { if (await confirm(L('단말기 삭제', 'Delete terminal'), L(`‘${d.name || d.sn}’과(와) 그 문을 지웁니다. 단말기 안에 저장된 사용자는 남으니 단말기에서 따로 초기화하세요.`, `Deletes ${d.name || d.sn} and its doors here. People stored inside the terminal stay: reset it at the terminal.`), L('삭제', 'Delete'))) await del(at); }) },
      ], b);
    }
  })();
}
function how() {
  const at = (info.addresses?.length ? info.addresses : ['127.0.0.1']).map((a) => `<code>${esc(a)}</code>`).join(', ');
  dialog({ id: 'how', icon: 'link', title: L('단말기 연결 방법', 'How to connect a terminal'), width: 560, body: `<ol class="steps"><li>${L('단말기 메뉴에서 통신 설정의 “클라우드 서버(ADMS)”를 엽니다.', 'At the terminal open the communication settings, “Cloud server (ADMS)”.')}</li><li>${L('서버 주소', 'Server address')}: ${at}</li><li>${L('서버 포트', 'Server port')}: <code>${info.terminalPort}</code></li><li>${L('HTTPS와 도메인 이름 사용은 끕니다.', 'Turn HTTPS and the domain name off.')}</li><li>${L('잠시 뒤 이 화면에 “승인 대기”로 나타나면 일련번호를 확인하고 승인합니다.', 'Soon it appears here as “Waiting”: check the serial number and approve it.')}</li></ol><p class="note">${icon('info')}<span>${L('연결은 암호화되지 않으므로 단말기 전용 네트워크에서 쓰세요. 방화벽에서 위 포트를 열어야 할 수 있습니다.', 'The connection is not encrypted: keep terminals in a network of their own. The firewall may have to let the port through.')}</span></p>` });
}
async function tap(d) {
  const people = await get('people');
  const doors = S.live.doors.filter((x) => x.sn === d.sn);
  await dialog({
    id: 'tap', icon: 'tap', title: d.name || d.sn, width: 460,
    body: `<label class="field"><span>${L('사람', 'Person')}</span><select data-k="pin">${people.map((p) => `<option value="${p.pin}">${esc(p.name)} (${p.pin})</option>`).join('')}<option value="999999999">${L('모르는 사람', 'Somebody unknown')}</option></select></label><label class="field"><span>${L('문', 'Door')}</span><select data-k="door">${doors.map((x) => `<option value="${x.number}">${esc(x.name)}</option>`).join('')}</select></label><p class="result" role="status"></p>`,
    buttons: [['ok', 'close', L('닫기', 'Close')], ['try', 'tap', L('인증하기', 'Try'), true]],
    press: async (b, box) => {
      if (b !== 'try') return true;
      const at = $('.result', box);
      try { const { event } = await post('tap', { sn: d.sn, pin: $('[data-k=pin]', box).value, door: Number($('[data-k=door]', box).value) }); at.innerHTML = badge(event === 0 ? 'granted' : 'denied', eventName(event)); } catch (x) { at.textContent = problem(x); }
      return false;
    },
  });
}
async function commands(d) {
  const all = await get(`devices/${encodeURIComponent(d.sn)}/commands`);
  const states = { queued: ['info', L('대기', 'Waiting')], sent: ['info', L('보냄', 'Sent')], done: ['granted', L('완료', 'Done')], failed: ['alarm', L('실패', 'Failed')] };
  dialog({ id: 'commands', icon: 'list', title: L('명령 목록', 'Commands'), width: 860, body: all.length ? `<div class="scroll tall">${table([{ label: '#', cell: (c) => c.id }, { label: L('상태', 'State'), cell: (c) => badge(...(states[c.state] ?? ['info', c.state])) }, { label: L('응답', 'Answer'), cell: (c) => esc(c.ret ?? '–') }, { label: L('명령', 'Command'), cls: 'code', cell: (c) => `<code title="${esc(c.body)}">${esc(c.body)}</code>` }], all)}</div>` : empty('list', L('보낸 명령이 없습니다.', 'No commands.')) });
}
