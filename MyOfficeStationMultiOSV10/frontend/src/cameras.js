// Cameras, connected by ONVIF. Any ONVIF camera does; myofficestation-camera makes one of a webcam.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { del, desktop, get, invoke, may, post, put } from './api.js';
import { empty, head } from './kit.js';
import { look, watch } from './monitor.js';

let host; let all = [];
/** Of the camera program on this computer. */
const local = (c) => c.address.includes('//127.0.0.1:8719/');
export async function draw(h) {
  host = h; all = await get('cameras');
  if (!host.isConnected) return;
  const admin = may('admin');
  host.innerHTML = `${head(L('카메라', 'Cameras'), admin ? (desktop ? button('webcam', 'render', L('이 컴퓨터의 웹캠 연결', 'Use this computer’s webcam')) : '') + button('new', 'plus', L('카메라 추가', 'Add camera'), { cls: 'primary' }) : '')}<section class="cards wide">${all.map((c) => `<article class="card cam" data-id="${c.id}"><div class="live"></div><footer>${icon('camera')}<div><h3>${esc(c.name)}</h3><small>${esc(c.model)}</small></div><i class="grow"></i>${button('big', 'eye', L('크게 보기', 'Larger'), { text: false })}${desktop && local(c) ? button('window', 'render', L('카메라 프로그램 열기', 'Open the camera program'), { text: false }) : ''}${admin ? `${button('edit', 'pen', L('바꾸기', 'Change'), { text: false })}${button('del', 'trash', L('삭제', 'Delete'), { text: false })}` : ''}</footer></article>`).join('') || empty('camera', L('아직 카메라가 없습니다. ONVIF 카메라를 추가하세요. 이 컴퓨터의 웹캠은 카메라 프로그램(MyOfficeStation Camera)이 ONVIF 카메라로 만들어 줍니다.', 'No cameras yet: add an ONVIF camera. The camera program (MyOfficeStation Camera) turns this computer’s webcam into one.'))}</section>`;
  for (const a of host.querySelectorAll('[data-id]')) watch($('.live', a), a.dataset.id, () => a.isConnected);
  host.onclick = act;
}
async function act(e) {
  const b = e.target.closest('.btn'); if (!b) return;
  const c = all.find((x) => String(x.id) === b.closest('[data-id]')?.dataset.id);
  try {
    if (b.dataset.act === 'webcam') {
      const w = await invoke('webcam', { on: true });
      const old = all.find((x) => x.address === w.address);
      const v = { name: old?.name ?? L('이 컴퓨터의 웹캠', 'Webcam of this computer'), ...w };
      if (old) await put(`cameras/${old.id}`, v); else await post('cameras', v);
      await draw(host);
    }
    if (b.dataset.act === 'window') await invoke('show_camera');
    if (b.dataset.act === 'big') await look(c.id, c.name);
    if ((b.dataset.act === 'new' || b.dataset.act === 'edit') && (await edit(c))) await draw(host);
    if (b.dataset.act === 'del' && (await confirm(L('카메라 삭제', 'Delete camera'), L(`‘${c.name}’을(를) 지울까요? 이미 저장된 사진은 남습니다.`, `Delete ${c.name}? Pictures already kept stay.`), L('삭제', 'Delete')))) { await del(`cameras/${c.id}`); if (desktop && local(c)) await invoke('webcam', { on: false }); await draw(host); }
  } catch (x) { say(problem(x), true); }
}
async function edit(c) {
  const t = (k, label, v, more = '') => `<label class="field"><span>${label}</span><input data-k="${k}" value="${esc(v)}" spellcheck="false" ${more}></label>`;
  const r = await dialog({
    id: 'camera-edit', icon: 'camera', title: c ? c.name : L('카메라 추가', 'Add camera'), width: 620,
    body: `<div class="finds">${button('find', 'search', L('네트워크에서 찾기', 'Find in the network'))}<div></div></div>${t('name', L('이름', 'Name'), c?.name ?? '', `placeholder="${L('비우면 카메라가 알려 준 이름', 'Empty: what the camera says')}"`)}${t('address', L('ONVIF 주소', 'ONVIF address'), c?.address ?? 'http://127.0.0.1:8719/onvif/device_service')}${t('login', L('사용자 이름', 'User name'), c?.login ?? 'admin', 'autocomplete="off"')}${t('password', L('비밀번호', 'Password'), '', `type="password" autocomplete="new-password" placeholder="${c ? L('그대로 두기', 'Keep as it is') : ''}"`)}<p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('연결하고 저장', 'Connect and save'), true]],
    mount: (box) => {
      const list = $('.finds > div', box);
      box.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-address]');
        if (a) { $('[data-k=address]', box).value = a.dataset.address; if (!$('[data-k=name]', box).value) $('[data-k=name]', box).value = a.dataset.name; }
        if (!e.target.closest('[data-act=find]')) return;
        list.textContent = L('찾는 중…', 'Looking…');
        try { const f = await get('cameras/discover'); list.innerHTML = f.map((x) => `<button type="button" class="btn" data-address="${esc(x.address)}" data-name="${esc(x.name)}">${icon('camera')}<span>${esc(x.name || x.address)}</span></button>`).join('') || L('찾은 카메라가 없습니다. 주소를 직접 입력하세요.', 'None found: enter the address.'); } catch (x) { list.textContent = problem(x); }
      });
    },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const v = Object.fromEntries([...box.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value]));
      try { await (c ? put(`cameras/${c.id}`, v) : post('cameras', v)); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  return r === 'ok';
}
