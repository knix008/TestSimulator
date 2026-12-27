// Finds cameras and terminals in the network, and leads on to connecting them.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, dialog, esc } from './ui.js';
import { get, may, post } from './api.js';
import { badge, empty } from './kit.js';
import { register } from './cameras.js';
import { how } from './devices.js';

const KINDS = () => ({
  camera: ['camera', L('ONVIF 카메라', 'ONVIF camera')], terminal: ['terminal', L('출입 단말기', 'Terminal')],
  stream: ['record', L('영상 장치', 'Video device')], closed: ['lock', L('전용 단말기', 'Closed terminal')], other: ['link', L('그 밖의 장치', 'Something else')],
});
const HINTS = () => ({
  stream: L('장치 설정에서 ONVIF를 켠 뒤 다시 찾으세요.', 'Turn ONVIF on at the device, then search again.'),
  closed: L('제조사가 공개하지 않은 프로토콜이라 연결할 수 없습니다.', 'It speaks its maker’s own protocol: it cannot be connected.'),
});
const ORDER = ['camera', 'terminal', 'stream', 'closed', 'other'];

/** Searches at once. `added` is called with the number of each camera that was connected from here. */
export function search(added = () => {}) {
  let v = { running: true, done: 0, total: 0, ranges: [], found: [] }; let bad = '';
  const cameras = may('admin', 'cameras'); const terminals = may('admin', 'devices');
  return dialog({
    id: 'search', icon: 'search', title: L('네트워크에서 장치 찾기', 'Find devices in the network'), width: 860,
    body: `<div class="filters"><input type="search" data-range spellcheck="false" aria-label="${L('찾을 범위', 'Range')}" placeholder="${L('비우면 이 컴퓨터의 네트워크 · 예: 192.168.10.0/24', 'Empty: the networks of this computer · e.g. 192.168.10.0/24')}">${button('again', 'search', L('찾기', 'Search'))}<i class="grow"></i><label class="tick"><input type="checkbox" data-rest><span></span></label></div><progress max="1" value="0" aria-label="${L('진행', 'Progress')}"></progress><p class="hint" role="status"></p><div class="scroll tall results"></div><p class="error" role="alert"></p>`,
    buttons: [['ok', 'close', L('닫기', 'Close')]],
    mount: (box) => {
      const show = () => {
        const kinds = KINDS(); const hints = HINTS(); const others = v.found.filter((f) => f.kind === 'other' && !f.known).length;
        const all = v.found.filter((f) => f.kind !== 'other' || f.known || $('[data-rest]', box).checked).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.host.localeCompare(b.host, 'en', { numeric: true }));
        $('.tick span', box).textContent = L(`그 밖의 장치도 보기 (${others})`, `Show other devices too (${others})`);
        $('progress', box).value = v.total ? v.done / v.total : v.running ? 0 : 1; $('progress', box).style.visibility = v.running ? '' : 'hidden';
        $('.hint', box).textContent = `${v.running ? L('찾는 중…', 'Searching…') : L(`찾기를 마쳤습니다. 장치 ${v.found.length}개.`, `Done: ${v.found.length} found.`)} ${v.ranges.join(', ')}`;
        $('[data-act=again]', box).disabled = v.running; $('.error', box).textContent = bad;
        const todo = (f) => (f.known ? badge(f.known.state === 'added' ? 'granted' : 'denied', f.known.state === 'added' ? L('등록됨', 'Connected') : L('승인 대기', 'Waiting'))
          : f.kind === 'camera' && cameras ? button('connect', 'plus', L('등록', 'Connect')) : f.kind === 'terminal' && terminals ? button('how', 'link', L('연결 방법', 'How to connect')) : `<small>${esc(hints[f.kind] ?? '')}</small>`);
        $('.results', box).innerHTML = all.length ? `<table class="list plain"><thead><tr><th>${L('종류', 'Kind')}</th><th>${L('이름', 'Name')}</th><th>${L('주소', 'Address')}</th><th></th></tr></thead><tbody>${all.map((f) => `<tr data-host="${esc(f.address || f.host)}"><td><span class="kind">${icon(kinds[f.kind][0])}${esc(kinds[f.kind][1])}</span></td><td>${esc(f.known?.name || f.name || '–')}</td><td>${esc(f.host)}</td><td class="end">${todo(f)}</td></tr>`).join('')}</tbody></table>`
          : v.running ? '' : empty('search', L('찾은 장치가 없습니다. 장치가 켜져 있고 이 서버와 같은 네트워크에 있는지 확인하거나, 위에 다른 범위를 넣어 보세요.', 'Nothing found. See that the devices are on and in the network of this server, or enter another range above.'));
      };
      const follow = async () => { while (box.isConnected) { v = await get('search'); if (box.isConnected) show(); if (!v.running) return; await new Promise((r) => setTimeout(r, 400)); } };
      const begin = async () => { bad = ''; try { v = await post('search', { range: $('[data-range]', box).value.trim() }); show(); await follow(); } catch (x) { bad = problem(x); v.running = false; show(); } };
      $('[data-rest]', box).onchange = show;
      $('[data-range]', box).onkeydown = (e) => { if (e.key === 'Enter' && !v.running) { e.preventDefault(); e.stopPropagation(); begin(); } };
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]'); if (!b) return;
        if (b.dataset.act === 'again') begin();
        if (b.dataset.act === 'how') how();
        if (b.dataset.act === 'connect') { const f = v.found.find((x) => (x.address || x.host) === b.closest('[data-host]').dataset.host); const id = await register({ address: f.address, name: f.name }); if (id) { await added(id); if (box.isConnected) { v = await get('search'); show(); } } }
      });
      show(); begin();
    },
  });
}
