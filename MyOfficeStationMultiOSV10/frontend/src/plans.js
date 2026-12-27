// Floor plans in 3D: the floors of the building with their doors, terminals, cameras and zones,
// and how they stand now. stage.js draws; here is what is shown and what can be done with it.
import { L, className, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, form, esc, pickFile, say, showMenu } from './ui.js';
import { S, del, get, may, post, put } from './api.js';
import { empty, head } from './kit.js';
import { doorState, edit as editDoor, look } from './monitor.js';
import { edit as editCamera, register } from './cameras.js';
import { tap, virtual } from './devices.js';
import { search } from './search.js';
import { MODELS, modelOf, usualHeight } from './gear.js';
import { Stage, nearest } from './stage.js';

let host; let app; let all = []; let one = null; let cams = []; let zones = []; let version = 0;
/** The pictures of the floors, by plan: { data (Base64), image }. */
let pictures = new Map();
/** The plans on the stage: one, or all of them above each other. */
let shown = [];
/** While it is laid out: { spots, walls, picture }, a copy; the chosen spot or wall; drawing walls or not. */
let laying = null; let chosen = -1; let wall = -1; let drawing = false; let drag = null; let press = null;
let stage; let hand = false; let clear = false; let round = 0;

/** Rooms and a corridor, for as long as there is no picture. */
const SAMPLE = '<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1200" viewBox="0 0 1000 600"><path fill="#cfd8d0" d="M0 0h1000v600H0z"/><path fill="#d9c6a5" d="M60 60h880v480H60z"/><path fill="#b9c7d6" d="M60 60h280v224H60zM620 60h320v224H620z"/><path fill="#c9ccd1" d="M340 60h280v224H340z"/><path fill="#e4ddd0" d="M60 284h880v100H60z"/><g stroke="#000" stroke-opacity=".06"><path d="M60 334h880M160 284v100M260 284v100M360 284v100M460 284v100M560 284v100M660 284v100M760 284v100M860 284v100"/></g></svg>';
const ROOMS = [[60, 60, 940, 60], [940, 60, 940, 540], [940, 540, 60, 540], [60, 540, 60, 60], [340, 60, 340, 120], [340, 180, 340, 284], [620, 60, 620, 120], [620, 180, 620, 284], [60, 284, 940, 284], [60, 384, 500, 384], [500, 384, 500, 540]].map(([a, b, c, d]) => [a, Math.round(b / 0.6), c, Math.round(d / 0.6)]);
const image = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('photo')); i.src = src; });
const kindOf = (b) => ({ '/': 'jpeg', i: 'png', U: 'webp' }[b[0]] ?? 'png');
let sample;
async function pictureOf(data) {
  if (!data) { sample ??= image(`data:image/svg+xml,${encodeURIComponent(SAMPLE)}`); return { data: null, image: await sample }; }
  return { data, image: await image(`data:image/${kindOf(data)};base64,${data}`) };
}

/** For the tests: the stage itself. */
export const onStage = () => stage;
export async function draw(h, a) {
  host = h; app = a; const mine = ++round;
  [all, cams, zones] = await Promise.all([get('plans'), get('cameras'), get('zones')]);
  if (!host.isConnected || mine !== round) return;
  version = S.live?.version ?? 0; laying = null; chosen = -1; wall = -1; drawing = false;
  const whole = a.filters.id === 'all' && all.length > 1;
  one = whole ? null : all.find((p) => String(p.id) === a.filters.id) ?? all.find((p) => p.level >= 1) ?? all[0] ?? null;
  shown = whole ? all : one ? [one] : [];
  pictures = new Map(await Promise.all(shown.map(async (p) => [p.id, await pictureOf(p.picture ? await get(`plans/${p.id}/picture`) : null)])));
  if (!host.isConnected || mine !== round) return;
  frame(); build();
}
const spotsOf = (p) => (laying && p === one ? laying.spots : p.spots);
const wallsOf = (p) => { const l = laying && p === one ? laying : p; return l.walls ?? (pictures.get(p.id).data ? [] : ROOMS); };
/** What the stage has to know of a spot; nothing for what is gone. */
const thing = (s) => { const f = face(s); return f ? { ...s, model: f.model, z: s.z ?? usualHeight(s.kind, f.model) } : {}; };

function frame() {
  const admin = may('admin', 'plans'); const line = '<i class="line"></i>';
  const tools = laying ? `${button('put', 'plus', L('도면에 놓기, 새로 등록', 'Put on the plan, connect new'))}${button('off', 'trash', L('도면에서 빼기', 'Take off the plan'), { off: chosen < 0 && wall < 0 })}${line}${button('walls', 'wall', L('벽 그리기', 'Draw walls'), { on: drawing })}${button('picture', 'picture', L('그림 고르기', 'Choose a picture'))}${button('plain', 'close', L('그림 지우기', 'Remove the picture'), { off: !pictures.get(one.id).data })}${line}${button('stop', 'back', L('취소', 'Cancel'))}${button('keep', 'save', L('저장', 'Save'))}`
    : admin ? `${button('new', 'plus', L('새 도면', 'New plan'))}${one ? `${line}${button('put', 'camera', L('장치 놓기, 새로 등록', 'Place or connect a device'))}${button('lay', 'pen', L('배치 바꾸기', 'Change the layout'))}${button('name', 'file', L('이름, 층, 크기', 'Name, floor, size'))}${button('del', 'trash', L('도면 삭제', 'Delete plan'))}` : ''}` : '';
  const floor = (id, name, on, glyph) => `<button type="button" class="btn ${on ? 'on' : ''}" data-plan="${id}">${icon(glyph)}<span>${esc(name)}</span></button>`;
  const views = shown.length ? `<div class="views" role="toolbar" aria-label="${L('보기', 'View')}">${button('turning', 'cube', L('끌어서 회전 (오른쪽 단추: 이동)', 'Drag to turn (right button: move)'), { text: false, on: !hand })}${button('moving', 'move', L('끌어서 이동 (오른쪽 단추: 회전)', 'Drag to move (right button: turn)'), { text: false, on: hand })}${button('left', 'turnleft', L('왼쪽으로 돌리기', 'Turn left'), { text: false })}${button('right', 'turnright', L('오른쪽으로 돌리기', 'Turn right'), { text: false })}${button('nearer', 'zoomin', L('가까이', 'Nearer'), { text: false })}${button('farther', 'zoomout', L('멀리', 'Farther'), { text: false })}${button('above', 'top', L('위에서 보기', 'From above'), { text: false })}${button('whole', 'home', L('처음 위치', 'Whole floor'), { text: false })}${button('glass', 'eye', L('벽 투명하게', 'See through the walls'), { text: false, on: clear })}</div>` : '';
  const hint = drawing ? L('바닥에서 끌어 벽을 그립니다. 벽을 누르면 고르고, 휴지통으로 지웁니다. 화면을 돌릴 때는 오른쪽 단추로 끕니다.', 'Drag on the floor to draw a wall. Click a wall to choose it, the bin removes it. Turn the view with the right button.') : L('문과 장치를 끌어 옮깁니다. 벽 가까이에 놓으면 벽에 붙습니다. 고른 것은 화살표 키로도 움직입니다.', 'Drag doors and devices. Near a wall they are fixed to it. The chosen one also moves with the arrow keys.');
  // The canvas is kept: it is only moved to the new page.
  host.innerHTML = `${head(L('도면', 'Floor plans'), `${all.length && !laying ? `<span class="segment">${all.map((p) => floor(p.id, p.name, p === one, 'plan')).join('')}${all.length > 1 ? floor('all', L('모든 층', 'All floors'), !one, 'zones') : ''}</span>` : ''}${tools}`)}${laying ? `<p class="hint">${hint}</p>` : ''}
    <section class="card plan">${shown.length ? `<div class="sheet ${laying ? 'laying' : ''} ${drawing ? 'drawing' : ''}" tabindex="0" aria-label="${L('3D 도면. 화살표 키로 이동하고 Shift와 화살표 키로 돌립니다.', 'Floor plan in 3D. The arrow keys move, with Shift they turn.')}"><div class="spots"></div>${views}<div class="props" hidden></div></div>` : empty('plan', L('아직 도면이 없습니다. 층마다 도면을 만들고 문, 단말기, 카메라를 놓으면 건물을 3D로 보면서 상태를 확인하고 바로 열 수 있습니다.', 'No plans yet. Make one for each floor and put doors, terminals and cameras on it: you see the building in 3D, how everything stands, and open doors from there.'))}</section>`;
  host.onclick = act; host.onkeydown = keys;
  const sheet = $('.sheet', host); if (!sheet) return;
  // Before the stage gets it: what is grabbed must not turn the view.
  sheet.addEventListener('pointerdown', grab, true); sheet.onpointermove = move; sheet.onpointerup = drop; sheet.onpointercancel = () => { drag = null; if (stage) stage.turn.enabled = true; };
  sheet.oncontextmenu = (e) => e.preventDefault();
  try { stage ??= new Stage(); stage.attach(sheet, place); stage.hand(hand); } catch (x) { console.error(x); stage = null; sheet.classList.add('flat'); $('.views', sheet).innerHTML = `<p class="hint warn">${L('이 화면에서는 3D를 그릴 수 없습니다(WebGL 꺼짐). 목록으로 보여 줍니다.', '3D cannot be drawn here (WebGL is off): shown as a list.')}</p>`; }
  marks(); props();
}
/** Puts the building on the stage. `stay` keeps the point of view. */
function build(stay = false) {
  if (!stage || !shown.length) return;
  stage.clear = clear;
  stage.build(shown.map((p) => { const { data, image: i } = pictures.get(p.id); return { width: p.width, shape: i.naturalWidth / i.naturalHeight, picture: i, sample: !data && !(laying && p === one ? laying : p).walls, walls: wallsOf(p), spots: spotsOf(p).map(thing) }; }), stay);
  states();
}
const HELLO = 6000;
/** What somebody was told at this reader a moment ago. */
function greeting(s) {
  const door = S.live.doors.find((d) => d.sn === s.sn && d.number === s.door);
  const e = S.events.find((x) => x.sn === s.sn && ['granted', 'denied'].includes(x.class) && (!s.door || x.door === door?.name)); if (!e) return null;
  const age = Date.now() - new Date(e.at.replace(' ', 'T')).getTime(); return age < HELLO ? { e, left: HELLO - age } : null;
}
/** What a mark shows: picture, colour, name, state in words, model; nothing when it is gone. */
function face(s) {
  const f = (glyph, color, name, text, model = '') => ({ glyph, color, name, text, model });
  if (s.kind === 'camera') { const c = cams.find((x) => x.id === s.id); return c ? f('camera', 'info', c.name, L('카메라', 'Camera'), modelOf('camera', s.model, c.model)) : null; }
  if (s.kind === 'device') { const d = S.live?.devices.find((x) => x.sn === s.sn); if (!d) return null; const door = S.live.doors.find((x) => x.sn === s.sn && x.number === s.door); return f('terminal', d.online ? 'granted' : 'denied', `${d.name || d.sn}${door ? ` · ${door.name}` : ''}`, d.online ? L('연결됨', 'Online') : L('끊김', 'Offline'), modelOf('device', s.model, d.model)); }
  if (s.kind === 'door') { const d = S.live?.doors.find((x) => x.id === s.id); if (!d) return null; const [c, t] = doorState(d); return f(d.mode === 'lock' ? 'lock' : d.sensor === 2 ? 'dooropen' : 'door', c, d.name, t); }
  const z = zones.find((x) => x.id === s.id); if (!z) return null;
  const glyph = { area: 'zones', interlock: 'interlock', fire: 'fire', lift: 'lift', guard: 'guard' }[z.kind];
  return z.kind === 'area' ? f(glyph, 'granted', z.name, L(`${z.people.length}명`, `${z.people.length} inside`)) : f(glyph, ['fire', 'alarm'].includes(z.state) ? 'alarm' : z.state ? 'denied' : 'granted', z.name, z.state === 'armed' ? L('경비 중', 'Guarded') : z.state ? L('경보', 'Alarm') : L('정상', 'Normal'));
}
let later = 0;
/** Lights, displays and door leaves as things stand. */
function states() {
  if (!stage) return; let next = 0;
  shown.forEach((p, n) => spotsOf(p).forEach((s, i) => {
    const f = face(s); if (!f) return;
    if (s.kind === 'door') stage.state(n, i, { color: f.color, open: S.live.doors.find((x) => x.id === s.id)?.sensor === 2 });
    else if (s.kind === 'device') {
      const d = S.live.devices.find((x) => x.sn === s.sn); const g = d.online ? greeting(s) : null; if (g) next = Math.max(next, g.left);
      stage.state(n, i, { on: d.online, color: !d.online ? 'off' : g ? (g.e.class === 'granted' ? 'granted' : 'alarm') : 'info', tone: g ? (g.e.class === 'granted' ? 'good' : 'bad') : '', title: g ? g.e.name || L('모르는 사람', 'Unknown') : S.live.doors.find((x) => x.sn === s.sn && x.number === s.door)?.name ?? d.name, text: g ? className(g.e.class) : new Date().toLocaleTimeString('sv', { hour: '2-digit', minute: '2-digit' }) });
    } else stage.state(n, i, { color: f.color });
  }));
  clearTimeout(later); if (next) later = setTimeout(() => { if (host.isConnected) states(); }, next + 60);
}
function marks() {
  const at = $('.spots', host); if (!at) return;
  const focus = at.contains(document.activeElement) ? document.activeElement.dataset.at : null;
  at.innerHTML = shown.map((p, n) => spotsOf(p).map((s, i) => { const f = face(s); return f ? `<button type="button" class="spot k-${s.kind} ${f.color} ${laying && i === chosen ? 'on' : ''}" data-spot="${i}" data-at="${n}:${i}" title="${esc(`${f.name} · ${f.text}`)}" aria-label="${esc(`${f.name} · ${f.text}`)}">${icon(f.glyph)}<b>${esc(f.name)}</b></button>` : ''; }).join('') + (one ? '' : `<button type="button" class="spot floor" data-plan="${p.id}" data-floor="${n}">${icon('plan')}<b>${esc(p.name)}</b></button>`)).join('');
  if (focus) $(`[data-at="${focus}"]`, at)?.focus();
  place();
}
/** The marks go where the stage has drawn their things. */
function place() {
  if (!stage) return;
  for (const b of host.querySelectorAll('.spots .spot')) {
    const p = b.dataset.floor ? stage.corner(Number(b.dataset.floor)) : stage.where(...b.dataset.at.split(':').map(Number));
    b.style.display = p ? '' : 'none'; if (p) { b.style.left = `${p[0].toFixed(1)}px`; b.style.top = `${p[1].toFixed(1)}px`; }
  }
}
export function live() {
  if (!shown.length || !S.live || drag) return;
  if (S.live.version !== version && !laying) { version = S.live.version; const h = host; get('zones').then((z) => { if (h === host && h.isConnected) { zones = z; if (!drag) { marks(); states(); } } }).catch(() => {}); }
  marks(); states();
}

/** Kind, height and direction of the chosen thing. */
function props() {
  const at = $('.props', host); if (!at) return;
  const s = laying?.spots[chosen]; const f = s && face(s); at.hidden = !f || s.kind === 'zone'; if (at.hidden) return;
  const kinds = MODELS[s.kind];
  at.innerHTML = `<h3>${esc(f.name)}</h3>${kinds ? `<label class="field"><span>${L('모양', 'Looks like')}</span><select data-p="model">${Object.entries(kinds).map(([k, [name]]) => `<option value="${k}" ${k === f.model ? 'selected' : ''}>${esc(name())}</option>`).join('')}</select></label><label class="field"><span>${L('높이 (cm)', 'Height (cm)')}</span><input type="number" min="0" max="600" step="5" data-p="z" value="${s.z ?? usualHeight(s.kind, f.model)}"></label>` : ''}<label class="field"><span>${L('방향 (도)', 'Direction (°)')}</span><input type="number" min="-15" max="360" step="15" data-p="turn" value="${s.turn ?? 0}"></label>`;
  at.oninput = (e) => {
    const k = e.target.dataset.p; if (!k) return; if (k === 'model') { s.model = e.target.value; s.z = usualHeight(s.kind, s.model); $('[data-p=z]', at).value = s.z; } else { const v = Math.round(Number(e.target.value)); if (e.target.value === '' || !Number.isFinite(v)) return; s[k] = k === 'turn' ? ((v % 360) + 360) % 360 : Math.min(600, Math.max(0, v)); if (k === 'turn' && v !== s.turn) e.target.value = s.turn; }
    stage?.move(0, chosen, thing(s)); states();
  };
}
function choose(i, w = -1) { chosen = i; wall = w; stage?.markWall(0, w); for (const b of host.querySelectorAll('.spot[data-spot]')) b.classList.toggle('on', Number(b.dataset.spot) === i); const off = $('[data-act=off]', host); if (off) off.disabled = i < 0 && w < 0; props(); }

function grab(e) {
  if (e.target.closest('.views, .props')) return;
  press = { x: e.clientX, y: e.clientY, moved: false }; if (e.button) return;
  const b = e.target.closest('[data-spot]');
  if (!laying || !stage) return;
  const p = b ? { spot: [0, Number(b.dataset.spot)] } : stage.pick(e);
  if (drawing) { const from = stage.point(e); if (!from || b) return; // The wall whose foot is there, else the one that is seen there.
    const f = stage.floors[0]; const foot = nearest(f.walls, ...stage.at(f, from)); drag = { wall: -1, from: joint(from), hit: foot && foot.off < 0.3 ? foot.i : p?.wall ?? -1 }; }
  else if (p?.spot) { choose(p.spot[1]); const s = laying.spots[chosen]; drag = { high: s.kind === 'zone' ? 0 : s.kind === 'door' ? 1 : (thing(s).z ?? 0) / 100 }; b?.focus(); } else return;
  e.preventDefault(); stage.turn.enabled = false; e.currentTarget.setPointerCapture(e.pointerId);
}
/** Ends and corners that are there already attract the end of a new wall; almost straight becomes straight. */
function joint(p, from = null) {
  const f = stage.floors[0]; const far = (q) => Math.hypot(((q[0] - p.x) / 1000) * f.w, ((q[1] - p.y) / 1000) * f.d);
  const near = wallsOf(one).flatMap(([a, b, c, d]) => [[a, b], [c, d]]).filter((q) => far(q) < 0.4).sort((a, b) => far(a) - far(b))[0]; if (near) return { x: near[0], y: near[1] };
  if (from) { const dx = Math.abs(p.x - from.x) * f.w; const dy = Math.abs(p.y - from.y) * f.d; if (dy < dx * 0.14) return { x: p.x, y: from.y }; if (dx < dy * 0.14) return { x: from.x, y: p.y }; }
  return p;
}
function move(e) {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.moved = true;
  if (!drag || !press?.moved) return;
  const p = stage.point(e, 0, drag.high ?? 0); if (!p) return;
  if (drawing) {
    laying.walls ??= wallsOf(one).map((w) => [...w]); if (drag.wall < 0) { laying.walls.push([]); drag.wall = laying.walls.length - 1; }
    laying.walls.splice(drag.wall, 1); const to = joint(p, drag.from); laying.walls.splice(drag.wall, 0, [drag.from.x, drag.from.y, to.x, to.y]); stage.walls(0, laying.walls); return;
  }
  const s = laying.spots[chosen]; const q = s.kind === 'zone' ? p : stage.snap(0, p); s.x = q.x; s.y = q.y; if (q.turn !== undefined) s.turn = q.turn;
  stage.move(0, chosen, thing(s)); states(); const t = $('[data-p=turn]', host); if (t) t.value = s.turn ?? 0;
}
function drop() {
  // The click that ends a drag comes right after this; one by the keyboard, later, is a click.
  setTimeout(() => { press = null; });
  if (stage) stage.turn.enabled = true; const d = drag; drag = null; if (!d) return;
  if (drawing) {
    if (d.wall < 0) { choose(-1, d.hit); return; }
    const [a, b, c, e] = laying.walls[d.wall]; const f = stage.floors[0]; if (Math.hypot(((a - c) / 1000) * f.w, ((b - e) / 1000) * f.d) < 0.3) laying.walls.splice(d.wall, 1);
    build(true); choose(-1);
  } else marks();
}
function keys(e) {
  if (!stage || !e.target.closest('.sheet') || e.target.closest('.props')) return;
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; const b = e.target.closest('[data-spot]');
  if (laying && (b || chosen >= 0) && by) {
    e.preventDefault(); if (b) choose(Number(b.dataset.spot)); const s = laying.spots[chosen]; const to = (v) => Math.min(1000, Math.max(0, v)); s.x = to(s.x + by[0] * 5); s.y = to(s.y + by[1] * 5); stage.move(0, chosen, thing(s)); states();
  } else if (laying && e.key === 'Delete' && (chosen >= 0 || wall >= 0)) { e.preventDefault(); off(); }
  else if (by) { e.preventDefault(); if (e.shiftKey) { if (by[0]) stage.spin(by[0] * 15); else stage.tilt(by[1] * 10); } else stage.shift(...by); }
  else if (['+', '=', '-'].includes(e.key)) { e.preventDefault(); stage.zoom(e.key === '-' ? 1.25 : 0.8); }
  else if (e.key === 'Home') { e.preventDefault(); stage.home(); }
}
/** A picture of at most 2000 points, as a JPEG. */
async function small(url) {
  const i = await image(url); const k = Math.min(1, 2000 / Math.max(i.naturalWidth, i.naturalHeight));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(i.naturalWidth * k)), height: Math.max(1, Math.round(i.naturalHeight * k)) });
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
let fresh;
function begin() { laying = { spots: structuredClone(one.spots), walls: one.walls ? structuredClone(one.walls) : null }; chosen = -1; wall = -1; drawing = false; fresh = undefined; frame(); }
const save = (v) => put(`plans/${one.id}`, { name: one.name, spots: one.spots, ...v });
const show = (id) => { if (app.filters.id === String(id)) return draw(host, app); app.go('plans', { id }); return null; };
/** A new thing in the middle of the floor, ready to be dragged. */
function put1(s) { if (!laying) begin(); laying.spots.push({ x: 500, y: 560, ...s }); chosen = laying.spots.length - 1; wall = -1; drawing = false; frame(); build(true); }
/** What is not on this plan yet, and ways to connect something new. */
function rest() {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  const there = laying?.spots ?? one.spots; const free = (kind, list) => list.filter((x) => !there.some((s) => s.kind === kind && s.id === x.id));
  // A terminal has a reader at each of its doors.
  const readers = S.live.devices.filter((d) => d.approved).flatMap((d) => { const doors = S.live.doors.filter((x) => x.sn === d.sn); return (doors.length ? doors : [{ number: 0 }]).map((x) => ({ d, x })); }).filter(({ d, x }) => !there.some((s) => s.kind === 'device' && s.sn === d.sn && (s.door === x.number || !s.door)));
  const seen = async (id) => { cams = await get('cameras'); if (id) put1({ kind: 'camera', id }); };
  const appear = async (sn) => { for (let i = 0; i < 60 && !S.live.devices.some((d) => d.sn === sn); i++) await new Promise((r) => setTimeout(r, 100)); if (S.live.devices.some((d) => d.sn === sn)) put1({ kind: 'device', sn, door: 1 }); };
  const fresh1 = [...(may('admin', 'cameras') ? [{ icon: 'plus', label: L('새 카메라 등록…', 'Connect a new camera…'), run: run(async () => seen(await register())) }] : []), ...(may('admin', 'devices') ? [{ icon: 'plus', label: L('새 가상 단말기…', 'New virtual terminal…'), run: run(async () => { const sn = await virtual(); if (sn) await appear(sn); }) }] : []), ...(may('admin', 'cameras') || may('admin', 'devices') ? [{ icon: 'search', label: L('네트워크에서 장치 찾기…', 'Find devices in the network…'), run: run(async () => { let last = 0; await search((id) => { last = id; }); if (last) await seen(last); }) }] : [])];
  const old = [...[['door', 'door', S.live.doors], ['camera', 'camera', cams], ['zone', 'zones', zones]].flatMap(([kind, glyph, list]) => free(kind, list).map((x) => ({ icon: glyph, label: x.name, run: () => put1({ kind, id: x.id }) }))), ...readers.map(({ d, x }) => ({ icon: 'terminal', label: `${d.name || d.sn}${x.name ? ` · ${x.name}` : ''}`, run: () => put1({ kind: 'device', sn: d.sn, door: x.number }) }))];
  return [...fresh1, ...(fresh1.length && old.length ? [null] : []), ...old];
}
function off() {
  if (wall >= 0) { laying.walls ??= wallsOf(one).map((w) => [...w]); laying.walls.splice(wall, 1); } else laying.spots.splice(chosen, 1);
  chosen = -1; wall = -1; frame(); build(true);
}
const fields = (v) => [{ k: 'name', label: L('이름', 'Name'), value: v.name }, { k: 'level', label: L('층 (지하는 음수)', 'Floor (negative: below ground)'), type: 'number', min: -20, max: 200, value: v.level }, { k: 'width', label: L('그림의 실제 가로 길이 (m)', 'Real width of the picture (m)'), type: 'number', min: 3, max: 500, value: v.width }];
const whole = (v) => ({ name: v.name, level: Math.round(v.level ?? 1), width: Math.round(v.width ?? 20) });
async function act(e) {
  // The end of a drag is no click.
  if (press?.moved && e.target.closest('.sheet') && !e.target.closest('.views, .props')) { press = null; return; }
  const p = e.target.closest('[data-plan]'); if (p) { app.go('plans', { id: p.dataset.plan }); return; }
  const s = e.target.closest('[data-spot]'); if (s && !laying) { const [n, i] = s.dataset.at.split(':').map(Number); menu(n, i, s); return; }
  if (e.target === stage?.canvas && !laying) { const h = stage.pick(e); if (h?.spot) menu(...h.spot, { x: e.clientX, y: e.clientY }); else if (h && !one) app.go('plans', { id: shown[h.floor].id }); return; }
  const b = e.target.closest('.btn'); if (!b) return;
  try {
    switch (b.dataset.act) {
      case 'new': { const level = all.length ? Math.max(...all.map((x) => x.level)) + 1 : 1; const v = await form({ id: 'plan', icon: 'plan', title: L('새 도면', 'New plan'), fields: fields({ name: level > 0 ? L(`${level}층`, `Floor ${level}`) : L(`지하 ${1 - level}층`, `Basement ${1 - level}`), level, width: 20 }), note: L('만든 다음 ‘배치 바꾸기’에서 그림을 고르고 벽을 그리고 문과 장치를 놓습니다.', 'After that, choose a picture, draw walls and place doors and devices under “Change the layout”.'), ok: L('만들기', 'Make') }); if (v) { const { id } = await post('plans', { ...whole(v), spots: [] }); await show(id); } break; }
      case 'name': { const v = await form({ id: 'plan', icon: 'plan', title: L('이름, 층, 크기', 'Name, floor, size'), fields: fields(one), ok: L('저장', 'Save') }); if (v) { await save(whole(v)); await draw(host, app); } break; }
      case 'del': if (await confirm(L('도면 삭제', 'Delete plan'), L(`‘${one.name}’ 도면을 지울까요? 문과 장치는 그대로 있습니다.`, `Delete the plan ${one.name}? Doors and devices stay.`), L('삭제', 'Delete'))) { await del(`plans/${one.id}`); if (app.filters.id) app.go('plans'); else await draw(host, app); } break;
      case 'lay': begin(); build(true); break;
      case 'put': { const list = rest(); if (list.length) showMenu(list, b); else say(L('모두 도면에 있습니다.', 'Everything is on the plan.')); break; }
      case 'off': off(); break;
      case 'walls': drawing = !drawing; chosen = -1; wall = -1; frame(); build(true); break;
      case 'picture': { const f = await pickFile('image/png,image/jpeg,image/webp,image/svg+xml', 'url'); if (f) { try { fresh = await small(f.url); pictures.set(one.id, await pictureOf(fresh)); } finally { URL.revokeObjectURL(f.url); } frame(); build(); } break; }
      case 'plain': fresh = ''; pictures.set(one.id, await pictureOf(null)); frame(); build(); break;
      case 'stop': await draw(host, app); break;
      case 'keep': await save({ spots: laying.spots, walls: laying.walls, ...(fresh === undefined ? {} : { picture: fresh }) }); say(L('저장했습니다.', 'Saved.')); await draw(host, app); break;
      case 'turning': case 'moving': hand = b.dataset.act === 'moving'; stage.hand(hand); for (const [k, on] of [['turning', !hand], ['moving', hand]]) $(`[data-act=${k}]`, host).classList.toggle('on', on); break;
      case 'left': stage.spin(-30); break;
      case 'right': stage.spin(30); break;
      case 'nearer': stage.zoom(0.7); break;
      case 'farther': stage.zoom(1.4); break;
      case 'above': stage.above(); break;
      case 'whole': stage.home(); break;
      case 'glass': clear = !clear; stage.glass(clear); b.classList.toggle('on', clear); break;
      default:
    }
  } catch (x) { say(problem(x), true); }
}
/** What can be done at a mark. */
function menu(n, i, at) {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  const plan = shown[n]; const s = plan.spots[i]; const f = face(s); if (!f) return;
  const near = { icon: 'search', label: L('가까이 보기', 'Go there'), disabled: !stage, run: () => stage.close(n, i) };
  const without = async () => { await put(`plans/${plan.id}`, { name: plan.name, spots: plan.spots.filter((x) => x !== s) }); await draw(host, app); };
  const away = may('admin', 'plans') ? [{ icon: 'close', label: L('도면에서 빼기', 'Take off the plan'), run: run(without) }] : [];
  if (s.kind === 'zone') { showMenu([near, { icon: 'zones', label: L('구역 화면으로', 'To the zones'), run: () => app.go('zones') }, ...away], at); return; }
  if (s.kind === 'camera') {
    const c = cams.find((x) => x.id === s.id); const admin = may('admin', 'cameras');
    showMenu([{ icon: 'eye', label: L('화면 보기', 'Look'), run: () => look(c.id, c.name) }, near, ...(admin || away.length ? [null] : []), ...(admin ? [{ icon: 'pen', label: L('카메라 설정', 'Camera settings'), run: run(async () => { if (await editCamera(c)) await draw(host, app); }) }] : []), ...away,
      ...(admin ? [{ icon: 'trash', label: L('카메라 삭제', 'Delete camera'), run: run(async () => { if (await confirm(L('카메라 삭제', 'Delete camera'), L(`‘${c.name}’의 등록을 지울까요? 이미 저장된 사진은 남습니다.`, `Delete ${c.name}? Pictures already kept stay.`), L('삭제', 'Delete'))) { await del(`cameras/${c.id}`); if (away.length) await without(); else await draw(host, app); } }) }] : [])], at);
    return;
  }
  if (s.kind === 'device') {
    const d = S.live.devices.find((x) => x.sn === s.sn); const admin = may('admin', 'devices');
    showMenu([near, ...(d.simulated && may('operator', 'doors') ? [{ icon: 'tap', label: L('출입 해 보기', 'Try to enter'), run: run(() => tap(d, s.door)) }] : []), { icon: 'terminal', label: L('단말기 화면으로', 'To the terminals'), run: () => app.go('devices') }, ...(admin || away.length ? [null] : []), ...away,
      ...(admin ? [{ icon: 'trash', label: L('단말기 삭제', 'Delete terminal'), run: run(async () => { if (await confirm(L('단말기 삭제', 'Delete terminal'), L(`‘${d.name || d.sn}’과(와) 그 문을 모두 지웁니다. 단말기 안에 저장된 사용자는 남으니 단말기에서 따로 초기화하세요.`, `Deletes ${d.name || d.sn} and all its doors here. People stored inside the terminal stay: reset it at the terminal.`), L('삭제', 'Delete'))) { await del(`devices/${encodeURIComponent(d.sn)}`); if (away.length) await without(); else await draw(host, app); } }) }] : [])], at);
    return;
  }
  const d = S.live.doors.find((x) => x.id === s.id); const op = may('operator', 'doors');
  showMenu([...(op ? [{ icon: 'dooropen', label: L('열기', 'Open'), disabled: !d.online, run: run(async () => { await post(`doors/${d.id}/open`); say(L(`‘${d.name}’에 열기 명령을 보냈습니다.`, `Told ${d.name} to open.`)); }) }, { icon: d.locked ? 'unlock' : 'lock', label: d.locked ? L('잠금 풀기', 'Unlock') : L('잠그기', 'Lock'), run: run(() => post('lockdown', { on: !d.locked, doors: [d.id] })) }, ...(d.alarm ? [{ icon: 'mute', label: L('경보 끄기', 'Silence'), run: run(() => post(`doors/${d.id}/quiet`)) }] : [])] : []),
    ...(d.camera ? [{ icon: 'camera', label: L('카메라 보기', 'Look'), run: () => look(d.camera, d.name) }] : []), near, ...(may('viewer', 'events') ? [{ icon: 'events', label: L('이 문의 기록', 'Events at this door'), run: () => app.go('events', { door: d.name }) }] : []), ...(may('admin', 'doors') || away.length ? [null] : []), ...(may('admin', 'doors') ? [{ icon: 'pen', label: L('문 설정', 'Door settings'), run: run(() => editDoor(d)) }] : []), ...away], at);
}
