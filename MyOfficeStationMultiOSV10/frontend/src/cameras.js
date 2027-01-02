// Cameras, connected by ONVIF. Any ONVIF camera does; myofficestation-camera makes one of a webcam.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { S, del, desktop, get, invoke, may, post, put } from './api.js';
import { empty, head, rowsDo } from './kit.js';
import { look, watch } from './monitor.js';
import { discard, list, play, store } from './recordings.js';
import { search } from './search.js';

let host; let app; let all = []; let films = []; let f = {};
/** Of the camera program on this computer. */
const local = (c) => c.address.includes('//127.0.0.1:8719/');
const HOW = () => [['', L('녹화 안 함', 'No recording')], ['event', L('기록이 있을 때', 'Around events')], ['always', L('항상 녹화', 'All the time')]];
/** The size of the cameras in percent: small steps below 100, larger ones above, 100 in the middle. */
const LEAST = 50; const MOST = 300;
const sized = () => Math.min(MOST, Math.max(LEAST, Number(app.look.cameraSize) || 100));
const toPlace = (n) => (n <= 100 ? n - 100 : (n - 100) / 4); const ofPlace = (v) => (v <= 0 ? 100 + v : 100 + v * 4);
const zoom = () => `<i class="line"></i><span class="zoom" role="group" aria-label="${L('카메라 크기', 'Size of the cameras')}">${button('smaller', 'less', L('카메라 작게', 'Smaller'), { text: false })}<span class="scale"><button type="button" data-act="usual" title="${L('누르면 100%로', 'Press for 100%')}"></button><input type="range" min="-50" max="50" step="1" data-size aria-label="${L('카메라 크기', 'Size of the cameras')}"></span>${button('larger', 'larger', L('카메라 크게', 'Larger'), { text: false })}</span>`;
/** Shows the size; the pictures go on meanwhile. */
function size(n, keep = true) {
  const v = Math.min(MOST, Math.max(LEAST, Math.round(n))); if (keep) app.setLook({ cameraSize: v }); const at = $('.zoom', host); if (!at) return;
  $('.cards', host).style.setProperty('--size', v / 100); const bar = $('[data-size]', at); if (Number(bar.value) !== Math.round(toPlace(v)) || !keep) bar.value = toPlace(v); bar.setAttribute('aria-valuetext', `${v}%`);
  $('[data-act=usual]', at).textContent = `${v}%`; $('[data-act=smaller]', at).disabled = v <= LEAST; $('[data-act=larger]', at).disabled = v >= MOST;
}
export async function draw(h, a = app) {
  host = h; app = a; all = await get('cameras');
  if (!host.isConnected) return;
  const admin = may('admin', 'cameras');
  const tab = (v, g, t) => `<button type="button" class="btn ${(app.filters.tab === 'films') === v ? 'on' : ''}" data-films="${v}">${icon(g)}<span>${t}</span></button>`;
  const tabs = may(S.me.role === 'custom' ? 'viewer' : 'operator', 'recordings') ? `<span class="segment">${tab(false, 'camera', L('실시간', 'Live'))}${tab(true, 'record', L('녹화', 'Recordings'))}</span>` : '';
  if (app.filters.tab === 'films') { await recorded(tabs); return; }
  host.innerHTML = `${head(L('카메라', 'Cameras'), tabs + (admin ? (desktop ? button('webcam', 'render', L('이 컴퓨터의 웹캠 연결', 'Use this computer’s webcam')) : '') + button('search', 'search', L('네트워크에서 장치 찾기', 'Find devices in the network')) + button('new', 'plus', L('카메라 추가', 'Add camera'), { cls: 'primary' }) : '') + (all.length ? zoom() : ''))}<section class="cards wide ${all.length ? 'sized' : ''}">${all.map((c) => `<article class="card cam" data-id="${c.id}"><div class="live"></div><footer>${icon('camera')}<div><h3>${esc(c.name)}</h3><small title="${esc(c.model)}">${esc(c.model)}</small></div><i class="grow"></i>${admin ? `<select data-record aria-label="${L('녹화', 'Recording')}" title="${L('녹화', 'Recording')}">${HOW().map(([k, t]) => `<option value="${k}" ${k === (c.record ?? '') ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}${button('big', 'eye', L('크게 보기', 'Larger'), { text: false })}${desktop && local(c) ? button('window', 'render', L('카메라 프로그램 열기', 'Open the camera program'), { text: false }) : ''}${admin ? `${button('edit', 'pen', L('바꾸기', 'Change'), { text: false })}${button('del', 'trash', L('삭제', 'Delete'), { text: false })}` : ''}</footer></article>`).join('') || empty('camera', L('아직 카메라가 없습니다. ONVIF 카메라를 추가하세요. 이 컴퓨터의 웹캠은 카메라 프로그램(MyOfficeStation Camera)이 ONVIF 카메라로 만들어 줍니다.', 'No cameras yet: add an ONVIF camera. The camera program (MyOfficeStation Camera) turns this computer’s webcam into one.'))}</section>`;
  for (const a of host.querySelectorAll('[data-id]')) watch($('.live', a), a.dataset.id, () => a.isConnected);
  size(sized(), false);
  host.onclick = act; host.oninput = (e) => { if ('size' in e.target.dataset) size(ofPlace(Number(e.target.value))); };
  host.onchange = async (e) => { if ('record' in e.target.dataset) try { await put(`cameras/${e.target.closest('[data-id]').dataset.id}/record`, { record: e.target.value }); say(L('녹화 방식을 바꿨습니다.', 'Changed how it records.')); } catch (x) { say(problem(x), true); } };
}
async function recorded(tabs) {
  f = { day: app.filters.day ?? '', camera: app.filters.camera ?? '' };
  host.innerHTML = `${head(L('녹화', 'Recordings'), tabs)}<div class="filters"><input type="date" data-f="day" value="${esc(f.day)}" aria-label="${L('날짜', 'Day')}"><select data-f="camera" aria-label="${L('카메라', 'Camera')}"><option value="">${L('모든 카메라', 'All cameras')}</option>${all.map((c) => `<option value="${c.id}" ${String(c.id) === f.camera ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><i class="grow"></i><output></output></div><section class="card scroll" id="rows"></section>`;
  const fill = async () => { const v = await list($('#rows', host), f); films = v.rows ?? []; $('output', host).textContent = L(`${films.length}개 · 모두 ${((v.size ?? 0) / (1 << 30)).toFixed(2)} GB 사용`, `${films.length} · ${((v.size ?? 0) / (1 << 30)).toFixed(2)} GB in all`); };
  host.onclick = act;
  host.onchange = (e) => { if (e.target.dataset.f) { f[e.target.dataset.f] = e.target.value; fill().catch((x) => say(problem(x), true)); } };
  rowsDo($('#rows', host), async (id) => { if ((await play(films.find((r) => String(r.id) === id))) === 'delete') await fill(); });
  await fill();
}
async function act(e) {
  const t = e.target.closest('[data-films]'); if (t) { app.go('cameras', t.dataset.films === 'true' ? { tab: 'films' } : {}); return; }
  if (e.target.closest('[data-act=usual]')) { size(100); return; }
  const b = e.target.closest('.btn'); if (!b) return;
  if (b.dataset.act === 'smaller' || b.dataset.act === 'larger') { const n = sized(); size(b.dataset.act === 'larger' ? (Math.floor(n / 10) + 1) * 10 : (Math.ceil(n / 10) - 1) * 10); return; }
  const c = all.find((x) => String(x.id) === b.closest('[data-id]')?.dataset.id);
  try {
    if (b.dataset.act === 'webcam') {
      const w = await invoke('webcam', { on: true });
      const old = all.find((x) => x.address === w.address);
      const v = { name: old?.name ?? L('이 컴퓨터의 웹캠', 'Webcam of this computer'), ...w };
      if (old) await put(`cameras/${old.id}`, v); else await post('cameras', v);
      await draw(host);
    }
    if (b.dataset.act === 'search') { const h = host; await search(() => h === host && draw(host)); }
    if (b.dataset.act === 'window') await invoke('show_camera');
    if (b.dataset.act === 'big') await look(c.id, c.name);
    if ((b.dataset.act === 'new' || b.dataset.act === 'edit') && (await edit(c))) await draw(host);
    if (b.dataset.act === 'del' && (await confirm(L('카메라 삭제', 'Delete camera'), L(`‘${c.name}’을(를) 지울까요? 이미 저장된 사진은 남습니다.`, `Delete ${c.name}? Pictures already kept stay.`), L('삭제', 'Delete')))) { await del(`cameras/${c.id}`); if (desktop && local(c)) await invoke('webcam', { on: false }); await draw(host); }
  } catch (x) { say(problem(x), true); }
}
/** For the menu of the right button. */
export function context(at) {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  const row = at.closest('[data-row]');
  if (row) {
    const r = films.find((x) => String(x.id) === row.dataset.row); if (!r) return []; const again = () => $('[data-f=day]', host)?.dispatchEvent(new Event('change', { bubbles: true }));
    return [{ icon: 'play', label: L('재생', 'Play'), run: run(async () => { if ((await play(r)) === 'delete') again(); }) }, { icon: 'export', label: L('AVI로 저장', 'Save as AVI'), run: run(() => store(r)) }, ...(may('admin', 'recordings') ? [{ icon: 'trash', label: L('녹화 삭제', 'Delete recording'), run: run(async () => { if (await discard(r)) again(); }) }] : [])];
  }
  const c = all.find((x) => String(x.id) === at.closest('[data-id]')?.dataset.id); if (!c) return [];
  const films1 = may(S.me.role === 'custom' ? 'viewer' : 'operator', 'recordings') ? [{ icon: 'list', label: L('이 카메라의 녹화', 'Recordings of this camera'), run: () => app.go('cameras', { tab: 'films', camera: c.id }) }] : [];
  const how = may('admin', 'cameras') ? HOW().map(([k, t]) => ({ icon: { '': 'pause', event: 'bell', always: 'record' }[k], label: k ? L(`녹화: ${t}`, `Record: ${t}`) : t, checked: k === (c.record ?? ''), run: run(async () => { await put(`cameras/${c.id}/record`, { record: k }); await draw(host); say(L('녹화 방식을 바꿨습니다.', 'Changed how it records.')); }) })) : [];
  return [...films1, ...(how.length ? [null] : []), ...how];
}
/** Connects a new camera, perhaps one that was found. Answers its number, or 0. */
export const register = (found) => edit(null, found);
/** Answers the number of the camera when it was saved. */
export async function edit(c, found = {}) {
  let id = c?.id ?? 0;
  const t = (k, label, v, more = '') => `<label class="field"><span>${label}</span><input data-k="${k}" value="${esc(v)}" spellcheck="false" ${more}></label>`;
  const r = await dialog({
    id: 'camera-edit', icon: 'camera', title: c ? c.name : L('카메라 추가', 'Add camera'), width: 620,
    body: `<div class="finds">${button('find', 'search', L('네트워크에서 찾기', 'Find in the network'))}<div></div></div>${t('name', L('이름', 'Name'), c?.name ?? found.name ?? '', `placeholder="${L('비우면 카메라가 알려 준 이름', 'Empty: what the camera says')}"`)}${t('address', L('ONVIF 주소', 'ONVIF address'), c?.address ?? found.address ?? 'http://127.0.0.1:8719/onvif/device_service')}${t('login', L('사용자 이름', 'User name'), c?.login ?? 'admin', 'autocomplete="off"')}${t('password', L('비밀번호', 'Password'), '', `type="password" autocomplete="new-password" placeholder="${c ? L('그대로 두기', 'Keep as it is') : ''}"`)}<p class="error" role="alert"></p>`,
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
      try { const r1 = await (c ? put(`cameras/${c.id}`, v) : post('cameras', v)); id = r1?.id ?? id; return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  return r === 'ok' ? id : 0;
}
