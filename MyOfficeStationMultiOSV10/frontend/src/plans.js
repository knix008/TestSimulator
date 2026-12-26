// Floor plans: where the doors, cameras and zones are, and how they stand now.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, form, esc, pickFile, say, showMenu } from './ui.js';
import { S, del, get, may, post, put } from './api.js';
import { empty, head } from './kit.js';
import { doorState, edit as editDoor, look } from './monitor.js';

let host; let app; let all = []; let one = null; let cams = []; let zones = []; let picture = null;
/** While it is laid out: a copy of the spots, and the chosen one. */
let laying = null; let chosen = -1; let drag = null; let version = 0;

/** Rooms and a corridor, for as long as there is no picture. */
const SAMPLE = '<svg viewBox="0 0 1000 600" aria-hidden="true"><path fill="#eef2f7" d="M0 0h1000v600H0z"/><path fill="#fff" stroke="#5b6b80" stroke-width="8" d="M60 60h880v480H60z"/><path fill="#f3f7fd" d="M64 64h272v216H64zM344 64h272v216H344zM624 64h312v216H624zM64 384h432v152H64z"/><path fill="none" stroke="#5b6b80" stroke-width="6" d="M340 60v60M340 180v104M620 60v60M620 180v104M60 284h110M230 284h230M520 284h240M820 284h120M60 380h210M330 380h170v160"/><g fill="none" stroke="#b6c3d4" stroke-width="3"><path d="M110 110h70v44h-70zM110 190h70v44h-70zM400 120h150v60H400zM680 110h50v120h-50zM780 110h50v120h-50zM130 430h200v60H130z"/><circle cx="700" cy="460" r="34"/><circle cx="820" cy="460" r="34"/></g></svg>';

export async function draw(h, a) {
  host = h; app = a;
  [all, cams, zones] = await Promise.all([get('plans'), get('cameras'), get('zones')]);
  if (!host.isConnected) return;
  version = S.live?.version ?? 0; laying = null; chosen = -1;
  one = all.find((p) => String(p.id) === a.filters.id) ?? all[0] ?? null;
  picture = one?.picture ? await get(`plans/${one.id}/picture`) : null;
  if (!host.isConnected) return;
  frame();
}
function frame() {
  const admin = may('admin', 'plans');
  const line = '<i class="line"></i>';
  const tools = laying ? `${button('put', 'plus', L('도면에 놓기', 'Put on the plan'))}${button('off', 'trash', L('도면에서 빼기', 'Take off the plan'), { off: chosen < 0 })}${line}${button('picture', 'picture', L('그림 고르기', 'Choose a picture'))}${button('plain', 'close', L('그림 지우기', 'Remove the picture'), { off: !picture })}${line}${button('stop', 'back', L('취소', 'Cancel'))}${button('keep', 'save', L('저장', 'Save'))}`
    : admin ? `${button('new', 'plus', L('새 도면', 'New plan'))}${one ? `${line}${button('lay', 'pen', L('배치 바꾸기', 'Change the layout'))}${button('name', 'file', L('이름 바꾸기', 'Rename'))}${button('del', 'trash', L('도면 삭제', 'Delete plan'))}` : ''}` : '';
  host.innerHTML = `${head(L('도면', 'Floor plans'), `${all.length && !laying ? `<span class="segment">${all.map((p) => `<button type="button" class="btn ${p === one ? 'on' : ''}" data-plan="${p.id}">${icon('plan')}<span>${esc(p.name)}</span></button>`).join('')}</span>` : ''}${tools}`)}${laying ? `<p class="hint">${L('아이콘을 끌어 옮기고, 고른 것은 화살표 키로도 움직입니다.', 'Drag the marks; the chosen one also moves with the arrow keys.')}</p>` : ''}
    <section class="card plan">${one ? `<div class="sheet ${laying ? 'laying' : ''}">${picture ? `<img src="data:image/${{ '/': 'jpeg', i: 'png', U: 'webp' }[picture[0]] ?? 'png'};base64,${picture}" alt="${esc(one.name)}" draggable="false">` : SAMPLE}<div class="spots"></div></div>` : empty('plan', L('아직 도면이 없습니다. 건물 그림을 넣고 문과 카메라를 올려 두면 한눈에 상태를 보고 바로 열 수 있습니다.', 'No plans yet. Put doors and cameras on a picture of the building to see how they stand and open them from there.'))}</section>`;
  // As large as it fits: that needs the shape of the picture.
  const img = $('.sheet img', host); if (img) img.decode().then(() => img.parentElement.style.setProperty('--shape', img.naturalWidth / img.naturalHeight)).catch(() => {});
  host.onclick = act;
  host.onpointerdown = grab; host.onpointermove = move; host.onpointerup = host.onpointercancel = () => { drag = null; };
  host.onkeydown = nudge;
  marks();
}
/** What a mark shows: picture, colour, name, state in words; nothing when it is gone. */
function face(s) {
  if (s.kind === 'camera') { const c = cams.find((x) => x.id === s.id); return c && ['camera', 'info', c.name, L('카메라', 'Camera')]; }
  if (s.kind === 'door') { const d = S.live?.doors.find((x) => x.id === s.id); if (!d) return null; const [c, t] = doorState(d); return [d.mode === 'lock' ? 'lock' : d.sensor === 2 ? 'dooropen' : 'door', c, d.name, t]; }
  const z = zones.find((x) => x.id === s.id); if (!z) return null;
  const glyph = { area: 'zones', interlock: 'interlock', fire: 'fire', lift: 'lift', guard: 'guard' }[z.kind];
  return z.kind === 'area' ? [glyph, 'granted', z.name, L(`${z.people.length}명`, `${z.people.length} inside`)] : [glyph, ['fire', 'alarm'].includes(z.state) ? 'alarm' : z.state ? 'denied' : 'granted', z.name, z.state === 'armed' ? L('경비 중', 'Guarded') : z.state ? L('경보', 'Alarm') : L('정상', 'Normal')];
}
function marks() {
  const at = $('.spots', host); if (!at) return;
  const focus = at.contains(document.activeElement) ? document.activeElement.dataset.spot : null;
  at.innerHTML = (laying ?? one.spots).map((s, i) => { const f = face(s); return f ? `<button type="button" class="spot ${f[1]} ${laying && i === chosen ? 'on' : ''}" data-spot="${i}" style="left:${s.x / 10}%;top:${s.y / 10}%" title="${esc(`${f[2]} · ${f[3]}`)}" aria-label="${esc(`${f[2]} · ${f[3]}`)}">${icon(f[0])}<b>${esc(f[2])}</b></button>` : ''; }).join('');
  if (focus) $(`[data-spot="${focus}"]`, at)?.focus();
}
export function live() {
  if (!one || !S.live) return;
  if (S.live.version !== version && !laying) { version = S.live.version; const h = host; get('zones').then((z) => { if (h === host && h.isConnected) { zones = z; if (!drag) marks(); } }).catch(() => {}); }
  if (!drag) marks();
}
function grab(e) {
  const b = e.target.closest('[data-spot]'); if (!laying || !b) return;
  e.preventDefault(); chosen = Number(b.dataset.spot); drag = true; host.setPointerCapture(e.pointerId);
  marks(); $('[data-act=off]', host).disabled = false; $(`[data-spot="${chosen}"]`, host)?.focus();
}
const to = (v) => Math.round(Math.min(1000, Math.max(0, v)));
function move(e) {
  if (!drag) return;
  const r = $('.sheet', host).getBoundingClientRect(); const s = laying[chosen];
  s.x = to(((e.clientX - r.left) / r.width) * 1000); s.y = to(((e.clientY - r.top) / r.height) * 1000);
  const b = $(`[data-spot="${chosen}"]`, host); b.style.left = `${s.x / 10}%`; b.style.top = `${s.y / 10}%`;
}
function nudge(e) {
  const by = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
  const b = e.target.closest('[data-spot]'); if (!laying || !by || !b) return;
  e.preventDefault(); chosen = Number(b.dataset.spot); const s = laying[chosen]; s.x = to(s.x + by[0]); s.y = to(s.y + by[1]); marks(); $('[data-act=off]', host).disabled = false;
}
/** A picture of at most 2000 points, as a JPEG. */
async function small(url) {
  const i = await new Promise((ok, no) => { const x = new Image(); x.onload = () => ok(x); x.onerror = () => no(new Error('photo')); x.src = url; });
  const k = Math.min(1, 2000 / Math.max(i.naturalWidth, i.naturalHeight));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(i.naturalWidth * k)), height: Math.max(1, Math.round(i.naturalHeight * k)) });
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
let fresh;
function begin() { laying = structuredClone(one.spots); chosen = -1; fresh = undefined; frame(); }
const save = (v) => put(`plans/${one.id}`, { name: one.name, spots: one.spots, ...v });
const show = (id) => { if (app.filters.id === String(id)) return draw(host, app); app.go('plans', { id }); return null; };
/** Doors, cameras and zones that are not on the plan yet. */
function rest() {
  const free = (kind, list) => list.filter((x) => !laying.some((s) => s.kind === kind && s.id === x.id));
  const put1 = (kind, x) => () => { laying.push({ kind, id: x.id, x: 500, y: 500 }); chosen = laying.length - 1; frame(); };
  return [['door', 'door', S.live.doors], ['camera', 'camera', cams], ['zone', 'zones', zones]].flatMap(([kind, glyph, list]) => free(kind, list).map((x) => ({ icon: glyph, label: x.name, run: put1(kind, x) })));
}
async function act(e) {
  const p = e.target.closest('[data-plan]'); if (p) { app.go('plans', { id: p.dataset.plan }); return; }
  const s = e.target.closest('[data-spot]'); if (s && !laying) { menu(one.spots[s.dataset.spot], s); return; }
  const b = e.target.closest('.btn'); if (!b) return;
  try {
    switch (b.dataset.act) {
      case 'new': { const v = await form({ id: 'plan', icon: 'plan', title: L('새 도면', 'New plan'), fields: [{ k: 'name', label: L('이름', 'Name'), value: L('1층', 'Ground floor') }], note: L('만든 다음 ‘배치 바꾸기’에서 그림을 고르고 문을 놓습니다.', 'After that, choose a picture and place the doors under “Change the layout”.'), ok: L('만들기', 'Make') }); if (v) { const { id } = await post('plans', { name: v.name, spots: [] }); await show(id); } break; }
      case 'name': { const v = await form({ id: 'plan', icon: 'plan', title: L('이름 바꾸기', 'Rename'), fields: [{ k: 'name', label: L('이름', 'Name'), value: one.name }], ok: L('저장', 'Save') }); if (v) { await save(v); await draw(host, app); } break; }
      case 'del': if (await confirm(L('도면 삭제', 'Delete plan'), L(`‘${one.name}’ 도면을 지울까요? 문과 카메라는 그대로 있습니다.`, `Delete the plan ${one.name}? Doors and cameras stay.`), L('삭제', 'Delete'))) { await del(`plans/${one.id}`); if (app.filters.id) app.go('plans'); else await draw(host, app); } break;
      case 'lay': begin(); break;
      case 'put': { const list = rest(); if (list.length) showMenu(list, b); else say(L('모두 도면에 있습니다.', 'Everything is on the plan.')); break; }
      case 'off': laying.splice(chosen, 1); chosen = -1; frame(); break;
      case 'picture': { const f = await pickFile('image/png,image/jpeg,image/webp,image/svg+xml', 'url'); if (f) { try { picture = await small(f.url); fresh = picture; } finally { URL.revokeObjectURL(f.url); } frame(); } break; }
      case 'plain': picture = null; fresh = ''; frame(); break;
      case 'stop': await draw(host, app); break;
      case 'keep': await save({ spots: laying, ...(fresh === undefined ? {} : { picture: fresh }) }); say(L('저장했습니다.', 'Saved.')); await draw(host, app); break;
      default:
    }
  } catch (x) { say(problem(x), true); }
}
/** What can be done at a mark. */
function menu(s, at) {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  if (s.kind === 'camera') { const c = cams.find((x) => x.id === s.id); look(c.id, c.name); return; }
  if (s.kind === 'zone') { app.go('zones'); return; }
  const d = S.live.doors.find((x) => x.id === s.id); const op = may('operator', 'doors');
  const list = [...(op ? [{ icon: 'dooropen', label: L('열기', 'Open'), disabled: !d.online, run: run(async () => { await post(`doors/${d.id}/open`); say(L(`‘${d.name}’에 열기 명령을 보냈습니다.`, `Told ${d.name} to open.`)); }) }, { icon: d.locked ? 'unlock' : 'lock', label: d.locked ? L('잠금 풀기', 'Unlock') : L('잠그기', 'Lock'), run: run(() => post('lockdown', { on: !d.locked, doors: [d.id] })) }, ...(d.alarm ? [{ icon: 'mute', label: L('경보 끄기', 'Silence'), run: run(() => post(`doors/${d.id}/quiet`)) }] : [])] : []),
    ...(d.camera ? [{ icon: 'camera', label: L('카메라 보기', 'Look'), run: () => look(d.camera, d.name) }] : []), ...(may('viewer', 'events') ? [{ icon: 'events', label: L('이 문의 기록', 'Events at this door'), run: () => app.go('events', { door: d.name }) }] : []), ...(may('admin', 'doors') ? [null, { icon: 'pen', label: L('문 설정', 'Door settings'), run: run(() => editDoor(d)) }] : [])];
  if (list.length) showMenu(list, at);
}
