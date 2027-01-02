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
import { MODELS, gear, modelOf, usualHeight } from './gear.js';
import { GROUPS, ITEMS, interior } from './interior.js';
import { holdWindow, release } from './doors.js';
import { trace } from './trace.js';
import { Stage, nearest } from './stage.js';

let host; let app; let all = []; let one = null; let cams = []; let zones = []; let version = 0;
/** The pictures of the floors, by plan: { data (Base64), image }. */
let pictures = new Map();
/** The plans on the stage: one, or all of them above each other. */
let shown = [];
/** While it is laid out: { spots, walls, picture }, a copy; the chosen spot or wall; drawing walls or not. */
let laying = null; let chosen = -1; let wall = -1; let drawing = false; let drag = null; let press = null;
/** When a drag ended: the menu of the right button does not open then. What the panel offers; what is being carried out of it. */
let swung = 0; let press0 = null; let stock = []; let carry = null; let thumbs = null; const folded = new Set();
let stage; let hand = false; let clear = false; let round = 0;

/** Rooms and a corridor, for as long as there is no picture. */
const SAMPLE = '<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1200" viewBox="0 0 1000 600"><path fill="#cfd8d0" d="M0 0h1000v600H0z"/><path fill="#d9c6a5" d="M60 60h880v480H60z"/><path fill="#b9c7d6" d="M60 60h280v224H60zM620 60h320v224H620z"/><path fill="#c9ccd1" d="M340 60h280v224H340z"/><path fill="#e4ddd0" d="M60 284h880v100H60z"/><g stroke="#000" stroke-opacity=".06"><path d="M60 334h880M160 284v100M260 284v100M360 284v100M460 284v100M560 284v100M660 284v100M760 284v100M860 284v100"/></g></svg>';
const ROOMS = [[60, 60, 940, 60], [940, 60, 940, 540], [940, 540, 60, 540], [60, 540, 60, 60], [340, 60, 340, 120], [340, 180, 340, 284], [620, 60, 620, 120], [620, 180, 620, 284], [60, 284, 940, 284], [60, 384, 500, 384], [500, 384, 500, 540]].map(([a, b, c, d]) => [a, Math.round(b / 0.6), c, Math.round(d / 0.6)]);
/** What stands there, as things of the plan; the floor is 20 m wide then. */
const SET = [['desk', 145, 132], ['desk', 145, 212], ['meeting', 475, 150], ['table', 690, 170], ['table', 800, 170], ['meeting', 230, 462], ['sofa', 720, 405, 0], ['plant', 590, 262], ['plant', 915, 515], ['reception', 620, 480, 90]].map(([model, x, y, turn = 0]) => ({ kind: 'item', model, x, y: Math.round(y / 0.6), turn }));
const sample1 = (p) => SET.map((s) => ({ ...s, size: Math.min(400, Math.max(30, Math.round(p.width * 5))) }));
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
/** Furniture, or a camera or terminal that is only planned: its kind, when it has one. */
const planned = (model) => Object.keys(MODELS).find((k) => MODELS[k][model]);
const heightOf = (s, model) => (s.kind === 'item' ? ITEMS[model]?.up ?? usualHeight(planned(model), model) : usualHeight(s.kind, model));
/** What the stage has to know of a spot; nothing for what is gone. */
const thing = (s) => { const f = face(s); return f ? { ...s, model: f.model, z: s.z ?? heightOf(s, f.model) } : {}; };
/** With its back to a wall: how deep it is. */
const deep = (s) => { const it = ITEMS[s.model]; return s.kind === 'item' && it && !it.into ? (it.d / 2) * ((s.size ?? 100) / 100) : 0; };
/** Where a thing goes that is let go at `p`. */
const settle = (s, p) => (s.kind === 'zone' || (s.kind === 'item' && ITEMS[s.model] && !ITEMS[s.model].wall && !ITEMS[s.model].into) ? p : stage.snap(0, p, deep(s)));

function frame() {
  const admin = may('admin', 'plans'); const line = '<i class="line"></i>';
  const shelf = `${button('shelf', 'sideleft', L('놓을 것 패널 여닫기', 'Things to place, open or closed'), { on: app.look.shelf !== false })}${line}`;
  const tools = laying ? `${shelf}${button('put', 'plus', L('도면에 놓기, 새로 등록', 'Put on the plan, connect new'))}${button('twin', 'copy', L('하나 더 (Ctrl+D)', 'Another one (Ctrl+D)'), { off: laying.spots[chosen]?.kind !== 'item' })}${button('off', 'trash', L('도면에서 빼기', 'Take off the plan'), { off: chosen < 0 && wall < 0 })}${line}${button('walls', 'wall', L('벽 그리기', 'Draw walls'), { on: drawing })}${button('picture', 'picture', L('도면 그림 고르기', 'Choose a picture'))}${button('trace', 'trace', L('그림에서 벽을 찾아 3D로 만들기', 'Find the walls in the picture'), { off: !pictures.get(one.id).data })}${button('plain', 'close', L('그림 지우기', 'Remove the picture'), { off: !pictures.get(one.id).data })}${line}${button('stop', 'back', L('취소', 'Cancel'))}${button('keep', 'save', L('저장', 'Save'))}`
    : admin ? `${one ? shelf : ''}${button('new', 'plus', L('새 도면', 'New plan'))}${button('intake', 'trace', L('도면 그림으로 새 층을 3D로 만들기', 'Make a new floor of a drawing'))}${one ? `${line}${button('put', 'camera', L('장치 놓기, 새로 등록', 'Place or connect a device'))}${button('lay', 'pen', L('배치 바꾸기', 'Change the layout'))}${button('name', 'file', L('이름, 층, 크기', 'Name, floor, size'))}${button('del', 'trash', L('도면 삭제', 'Delete plan'))}` : ''}` : '';
  const floor = (id, name, on, glyph) => `<button type="button" class="btn ${on ? 'on' : ''}" data-plan="${id}">${icon(glyph)}<span>${esc(name)}</span></button>`;
  const views = shown.length ? `<div class="views" role="toolbar" aria-label="${L('보기', 'View')}">${button('turning', 'cube', L('끌어서 회전 (오른쪽 단추: 이동)', 'Drag to turn (right button: move)'), { text: false, on: !hand })}${button('moving', 'move', L('끌어서 이동 (오른쪽 단추: 회전)', 'Drag to move (right button: turn)'), { text: false, on: hand })}${button('left', 'turnleft', L('왼쪽으로 돌리기', 'Turn left'), { text: false })}${button('right', 'turnright', L('오른쪽으로 돌리기', 'Turn right'), { text: false })}${button('nearer', 'zoomin', L('가까이', 'Nearer'), { text: false })}${button('farther', 'zoomout', L('멀리', 'Farther'), { text: false })}${button('above', 'top', L('위에서 보기', 'From above'), { text: false })}${button('whole', 'home', L('처음 위치', 'Whole floor'), { text: false })}${button('glass', 'eye', L('벽 투명하게', 'See through the walls'), { text: false, on: clear })}</div>` : '';
  const hint = drawing ? L('바닥에서 끌어 벽을 그립니다. 벽을 누르면 고르고, 휴지통으로 지웁니다. 화면을 돌릴 때는 오른쪽 단추로 끕니다.', 'Drag on the floor to draw a wall. Click a wall to choose it, the bin removes it. Turn the view with the right button.') : L('왼쪽에서 끌어다 놓고, 놓은 것은 끌어 옮깁니다. 벽 가까이에서는 벽에 붙습니다. 고른 것은 화살표 키로 움직이고 R 키로 돌립니다. 벽을 누르면 실제 길이를 넣을 수 있습니다.', 'Drag things in from the left, and drag them about. Near a wall they stand against it. The chosen one moves with the arrow keys and turns with R. Click a wall to enter its real length.');
  const down = $('.stocks', host)?.scrollTop ?? 0;
  // The canvas is kept: it is only moved to the new page.
  host.innerHTML = `${head(L('도면', 'Floor plans'), `${all.length && !laying ? `<span class="segment">${all.map((p) => floor(p.id, p.name, p === one, 'plan')).join('')}${all.length > 1 ? floor('all', L('모든 층', 'All floors'), !one, 'zones') : ''}</span>` : ''}${tools}`)}${laying ? `<p class="hint">${hint}</p>` : ''}
    <section class="card plan ${shelved() ? 'shelved' : ''}">${shelved() ? '<aside class="stocks scroll" tabindex="-1"></aside>' : ''}${shown.length ? `<div class="sheet ${laying ? 'laying' : ''} ${drawing ? 'drawing' : ''}" tabindex="0" aria-label="${L('3D 도면. 화살표 키로 이동하고 Shift와 화살표 키로 돌립니다.', 'Floor plan in 3D. The arrow keys move, with Shift they turn.')}"><div class="spots"></div>${views}<div class="props" hidden></div></div>` : empty('plan', L('아직 도면이 없습니다. 층마다 도면을 만들고 문, 단말기, 카메라를 놓으면 건물을 3D로 보면서 상태를 확인하고 바로 열 수 있습니다.', 'No plans yet. Make one for each floor and put doors, terminals and cameras on it: you see the building in 3D, how everything stands, and open doors from there.'))}</section>`;
  host.onclick = act; host.onkeydown = keys;
  const sheet = $('.sheet', host); if (!sheet) return; $('.stocks', host)?.addEventListener('pointerdown', lift);
  // Before the stage gets it: what is grabbed must not turn the view.
  sheet.addEventListener('pointerdown', grab, true); sheet.onpointermove = move; sheet.onpointerup = drop; sheet.onpointercancel = () => { drag = null; if (stage) stage.turn.enabled = true; };
  sheet.oncontextmenu = (e) => { e.preventDefault(); press0 = e; };
  try { stage ??= new Stage(); stage.attach(sheet, place); stage.hand(hand); } catch (x) { console.error(x); stage = null; sheet.classList.add('flat'); $('.views', sheet).innerHTML = `<p class="hint warn">${L('이 화면에서는 3D를 그릴 수 없습니다(WebGL 꺼짐). 목록으로 보여 줍니다.', '3D cannot be drawn here (WebGL is off): shown as a list.')}</p>`; }
  marks(); props(); palette(); const list = $('.stocks', host); if (list) list.scrollTop = down;
}
const shelved = () => Boolean(one && may('admin', 'plans') && app.look.shelf !== false);
/** Puts the building on the stage. `stay` keeps the point of view. */
function build(stay = false) {
  if (!stage || !shown.length) return;
  stage.clear = clear;
  stage.build(shown.map((p) => { const { data, image: i } = pictures.get(p.id); const own = laying && p === one ? laying : p; return { width: own.width ?? p.width, shape: i.naturalWidth / i.naturalHeight, picture: i, more: !data && !own.walls && !own.spots.some((s) => s.kind === 'item') ? sample1(p) : [], walls: wallsOf(p), spots: spotsOf(p).map(thing) }; }), stay);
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
  if (s.kind === 'item') { const it = ITEMS[s.model]; const k = planned(s.model); return it ? f('chair', 'info', it.name(), L('가구·건축', 'Furniture'), s.model) : k ? f(k === 'camera' ? 'camera' : 'terminal', 'info', MODELS[k][s.model][0](), L('자리만 정함 (연결 안 됨)', 'Planned, not connected'), s.model) : null; }
  const z = zones.find((x) => x.id === s.id); if (!z) return null;
  const glyph = { area: 'zones', interlock: 'interlock', fire: 'fire', lift: 'lift', guard: 'guard' }[z.kind];
  return z.kind === 'area' ? f(glyph, 'granted', z.name, L(`${z.people.length}명`, `${z.people.length} inside`)) : f(glyph, ['fire', 'alarm'].includes(z.state) ? 'alarm' : z.state ? 'denied' : 'granted', z.name, z.state === 'armed' ? L('경비 중', 'Guarded') : z.state ? L('경보', 'Alarm') : L('정상', 'Normal'));
}
let later = 0;
/** Lights, displays and door leaves as things stand. */
function states() {
  if (!stage) return; let next = 0;
  shown.forEach((p, n) => spotsOf(p).forEach((s, i) => {
    const f = face(s); if (!f || s.kind === 'item') return;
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
  at.innerHTML = shown.map((p, n) => spotsOf(p).map((s, i) => { const f = s.kind === 'item' && !laying ? null : face(s); return f ? `<button type="button" class="spot k-${s.kind} ${f.color} ${laying && i === chosen ? 'on' : ''}" data-spot="${i}" data-at="${n}:${i}" title="${esc(`${f.name} · ${f.text}`)}" aria-label="${esc(`${f.name} · ${f.text}`)}">${icon(f.glyph)}<b>${esc(f.name)}</b></button>` : ''; }).join('') + (one ? '' : `<button type="button" class="spot floor" data-plan="${p.id}" data-floor="${n}">${icon('plan')}<b>${esc(p.name)}</b></button>`)).join('');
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
  if (!shown.length || !S.live || drag || carry) return;
  if (S.live.version !== version && !laying) { version = S.live.version; const h = host; get('zones').then((z) => { if (h === host && h.isConnected) { zones = z; if (!drag) { marks(); states(); } } }).catch(() => {}); }
  marks(); states(); palette();
}

/** Kind, height and direction of the chosen thing. */
function props() {
  const at = $('.props', host); if (!at) return;
  if (laying && wall >= 0) { measure(at); return; }
  const s = laying?.spots[chosen]; const f = s && face(s); at.hidden = !f || s.kind === 'zone'; if (at.hidden) return;
  const fixed = s.kind === 'item' && planned(s.model); const kinds = s.kind === 'item' ? (fixed ? MODELS[fixed] : Object.fromEntries(Object.entries(ITEMS).filter(([, x]) => x.group === ITEMS[s.model].group).map(([k, x]) => [k, [x.name]]))) : MODELS[s.kind];
  const free = fixed ? rest().old.filter((x) => x.kind === fixed) : [];
  at.innerHTML = `<h3>${esc(f.name)}</h3>${kinds ? `<label class="field"><span>${L('모양', 'Looks like')}</span><select data-p="model">${Object.entries(kinds).map(([k, [name]]) => `<option value="${k}" ${k === f.model ? 'selected' : ''}>${esc(name())}</option>`).join('')}</select></label><label class="field"><span>${L('높이 (cm)', 'Height (cm)')}</span><input type="number" min="0" max="600" step="5" data-p="z" value="${s.z ?? heightOf(s, f.model)}"></label>` : ''}${s.kind === 'item' && !fixed ? `<label class="field"><span>${ITEMS[s.model].into ? L('너비 (%)', 'Width (%)') : L('크기 (%)', 'Size (%)')}</span><input type="number" min="30" max="400" step="10" data-p="size" value="${s.size ?? 100}"></label>` : ''}${fixed ? `<label class="field"><span>${L('연결', 'Is really')}</span><select data-p="link"><option value="">${L('자리만 정함', 'Planned only')}</option>${free.map((x, i) => `<option value="${i}">${esc(x.label)}</option>`).join('')}</select></label>` : ''}<label class="field"><span>${L('방향 (도)', 'Direction (°)')}</span><input type="number" min="-15" max="360" step="15" data-p="turn" value="${s.turn ?? 0}"></label>`;
  at.oninput = (e) => {
    const k = e.target.dataset.p; if (!k) return; if (k === 'link') { const x = free[e.target.value]; if (x) { Object.assign(s, { ...x.make(), model: s.model }); frame(); build(true); } return; } if (k === 'size') { const v = Math.round(Number(e.target.value)); if (!(v >= 30 && v <= 400)) return; s.size = v; stage?.move(0, chosen, thing(s)); return; } if (k === 'model') { s.model = e.target.value; s.z = heightOf(s, s.model); $('[data-p=z]', at).value = s.z; } else { const v = Math.round(Number(e.target.value)); if (e.target.value === '' || !Number.isFinite(v)) return; s[k] = k === 'turn' ? ((v % 360) + 360) % 360 : Math.min(600, Math.max(0, v)); if (k === 'turn' && v !== s.turn) e.target.value = s.turn; }
    stage?.move(0, chosen, thing(s)); states();
  };
}
/** The real length of the chosen wall: with it the whole floor gets its true size. */
function measure(at) {
  const f = stage?.floors[0]; const w = f?.walls[wall]; at.hidden = !w; if (!w) return; const now = Math.hypot(w[2] - w[0], w[3] - w[1]);
  at.innerHTML = `<h3>${L('벽', 'Wall')}</h3><label class="field"><span>${L('길이 (m)', 'Length (m)')}</span><input type="number" min="0.1" max="500" step="0.1" data-p="length" value="${now.toFixed(2)}"></label><p class="hint">${L('실제 길이를 넣으면 층 전체의 크기가 그에 맞춰집니다.', 'Enter the real length: the whole floor is scaled to it.')}</p>`;
  at.oninput = null; at.onchange = (e) => { const v = Number(e.target.value); if (!(v > 0)) return; const width = Math.round(f.w * (v / now) * 100) / 100; laying.width = Math.min(500, Math.max(3, width)); const k = wall; build(); choose(-1, k); };
}
function choose(i, w = -1) { chosen = i; wall = w; stage?.markWall(0, w); for (const b of host.querySelectorAll('.spot[data-spot]')) b.classList.toggle('on', Number(b.dataset.spot) === i); const off = $('[data-act=off]', host); if (off) off.disabled = i < 0 && w < 0; const twin = $('[data-act=twin]', host); if (twin) twin.disabled = laying?.spots[i]?.kind !== 'item'; props(); }

function grab(e) {
  if (e.target.closest('.views, .props')) return;
  press = { x: e.clientX, y: e.clientY, moved: false }; if (e.button) return;
  const b = e.target.closest('[data-spot]');
  if (!laying || !stage) return;
  const p = b ? { spot: [0, Number(b.dataset.spot)] } : stage.pick(e);
  if (drawing) { const from = stage.point(e); if (!from || b) return; // The wall whose foot is there, else the one that is seen there.
    const f = stage.floors[0]; const foot = nearest(f.walls, ...stage.at(f, from)); drag = { wall: -1, from: joint(from), hit: foot && foot.off < 0.3 ? foot.i : p?.wall ?? -1 }; }
  else if (p?.spot) { choose(p.spot[1]); const s = laying.spots[chosen]; drag = { high: s.kind === 'zone' || ITEMS[s.model] ? 0 : s.kind === 'door' ? 1 : (thing(s).z ?? 0) / 100 }; b?.focus(); } else return;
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
  slide(p);
}
/** The chosen thing goes to a place, or to the wall near it. */
function slide(p) {
  const s = laying.spots[chosen]; const q = settle(s, p); s.x = q.x; s.y = q.y; if (q.turn !== undefined) s.turn = q.turn;
  stage.move(0, chosen, thing(s)); states(); const t = $('[data-p=turn]', host); if (t) t.value = s.turn ?? 0;
}
function drop() {
  // The click that ends a drag comes right after this; one by the keyboard, later, is a click.
  if (press?.moved) swung = performance.now(); setTimeout(() => { press = null; });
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
  } else if (laying && chosen >= 0 && e.key.toLowerCase() === 'r' && !e.ctrlKey) { e.preventDefault(); rotate(e.shiftKey ? -45 : 45); }
  else if (laying && chosen >= 0 && e.key.toLowerCase() === 'd' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); twin(); }
  else if (laying && e.key === 'Delete' && (chosen >= 0 || wall >= 0)) { e.preventDefault(); off(); }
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
function begin() {
  laying = { spots: structuredClone(one.spots), walls: one.walls ? structuredClone(one.walls) : null, width: one.width };
  // The rooms of the sample are ordinary walls and things from here on.
  if (!pictures.get(one.id).data && !laying.walls) { laying.walls = structuredClone(ROOMS); laying.sample = true; if (!laying.spots.some((s) => s.kind === 'item')) laying.spots.push(...sample1(one)); }
  chosen = -1; wall = -1; drawing = false; fresh = undefined; frame(); }
const save = (v) => put(`plans/${one.id}`, { name: one.name, spots: one.spots, ...v });
const show = (id) => { if (app.filters.id === String(id)) return draw(host, app); app.go('plans', { id }); return null; };
/** A new thing, in the middle of the floor or at `at`, ready to be dragged. */
function put1(s, at = null) { if (!laying) begin(); const n = laying.spots.length; laying.spots.push({ x: 500 + ((n % 5) - 2) * (at ? 0 : 24), y: 560, ...s, ...at }); chosen = laying.spots.length - 1; wall = -1; drawing = false; frame(); build(true); }
/** Another one of the chosen furniture, beside it. */
function twin() { const s = laying?.spots[chosen]; if (s?.kind !== 'item') return; const f = stage?.floors[0]; const w = ((ITEMS[s.model]?.w ?? 0.5) * ((s.size ?? 100) / 100) + 0.1) * 1000; const a = ((s.turn ?? 0) * Math.PI) / 180; const k = (v) => Math.min(1000, Math.max(0, Math.round(v))); put1({ ...s }, { x: k(s.x + (Math.cos(a) * w) / (f?.w ?? 20)), y: k(s.y - (Math.sin(a) * w) / (f?.d ?? 12)) }); }
function rotate(by) { const s = laying?.spots[chosen]; if (!s || s.kind === 'zone') return; s.turn = ((((s.turn ?? 0) + by) % 360) + 360) % 360; stage?.move(0, chosen, thing(s)); states(); props(); }

// ───────── The panel at the left: what can be placed

/** What can be dragged onto the floor: { group, icon or model, label, make() → a spot, or ask(at) → asks first }. */
function offers() {
  const { fresh1, old } = rest(); const ready = old.map((x) => ({ ...x, group: 'mine' })); const more = fresh1.map((x) => ({ ...x, group: 'new' }));
  const gearOf = Object.entries(MODELS).flatMap(([kind, all]) => Object.entries(all).map(([model, [name]]) => ({ group: 'gear', model, kind, icon: kind === 'camera' ? 'camera' : 'terminal', label: name(), make: () => ({ kind: 'item', model, turn: 0 }) })));
  return [...ready, ...more, ...gearOf, ...Object.entries(ITEMS).map(([model, x]) => ({ group: x.group, model, icon: 'chair', label: x.name(), make: () => ({ kind: 'item', model, turn: 0 }) }))];
}
function palette() {
  const at = $('.stocks', host); if (!at || (carry && at.dataset.key)) return; const next = offers(); const key = JSON.stringify([next.map((x) => [x.group, x.label]), thumbs !== null]);
  if (at.dataset.key === key) { stock = next; return; } at.dataset.key = key; stock = next;
  const groups = [['mine', 'door', L('등록된 문과 장치', 'Doors and devices')], ['new', 'plus', L('새로 등록', 'Connect new')], ['gear', 'camera', L('카메라·단말기 자리', 'Planned devices')], ...GROUPS()];
  const note = { mine: L('모두 도면에 있습니다.', 'All are on the plan.'), gear: L('아직 등록하지 않은 장치의 자리를 정합니다. 나중에 ‘연결’에서 실제 장치를 고릅니다.', 'Places for devices that are not connected yet. Choose the real one later.') };
  const one1 = (x, i) => `<button type="button" class="thing ${x.model ? '' : 'line1'}" data-put="${i}" title="${esc(x.label)}">${x.model && thumbs?.get(x.model) ? `<img src="${thumbs.get(x.model)}" alt="" draggable="false">` : icon(x.icon)}<span>${esc(x.label)}</span></button>`;
  at.innerHTML = `<header><h2>${L('놓을 것', 'Things to place')}</h2><small>${L('끌어서 도면에 놓으세요', 'Drag them onto the plan')}</small></header>${groups.map(([g, glyph, t]) => { const mine = stock.map((x, i) => [x, i]).filter(([x]) => x.group === g); return !mine.length && !note[g] ? '' : `<details data-g="${g}" ${folded.has(g) ? '' : 'open'}><summary>${icon(glyph)}<span>${t}</span><em>${mine.length}</em></summary>${(g === 'gear' || !mine.length) && note[g] ? `<p class="hint">${note[g]}</p>` : ''}<div class="things">${mine.map(([x, i]) => one1(x, i)).join('')}</div></details>`; }).join('')}`;
  for (const d of at.querySelectorAll('details')) d.ontoggle = () => { if (d.open) folded.delete(d.dataset.g); else folded.add(d.dataset.g); };
  // The small pictures are made once, after the plan itself is there.
  if (!thumbs && stage) setTimeout(() => { if (thumbs || !stage || !host.isConnected) return; thumbs = stage.pictures([...Object.entries(MODELS).flatMap(([kind, all]) => Object.keys(all).map((m) => [m, gear(kind, m)])), ...Object.keys(ITEMS).map((m) => [m, interior(m)])]); palette(); }, 60);
}
/** Takes something out of the panel. The view is drawn anew on the way, so the window listens. */
function lift(e) {
  const b = e.target.closest('[data-put]'); if (!b || e.button || !stage) return; const x = stock[b.dataset.put]; if (!x) return;
  carry = { x, from: [e.clientX, e.clientY], on: false, inside: false, was: Boolean(laying) }; try { b.releasePointerCapture(e.pointerId); } catch { /* it had none */ }
  for (const [t, f] of CARRY) addEventListener(t, f, true);
}
const overSheet = (e) => { const r = $('.sheet', host)?.getBoundingClientRect(); return r && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom; };
function carrying(e) {
  if (!carry.on) { if (Math.hypot(e.clientX - carry.from[0], e.clientY - carry.from[1]) < 5) return; carry.on = true; carry.ghost = document.createElement('div'); carry.ghost.className = 'carried'; carry.ghost.innerHTML = `${thumbs?.get(carry.x.model) ? `<img src="${thumbs.get(carry.x.model)}" alt="">` : icon(carry.x.icon)}<span>${esc(carry.x.label)}</span>`; document.body.append(carry.ghost); }
  e.preventDefault(); const p = overSheet(e) ? stage.point(e) : null; carry.at = p;
  if (carry.x.make) {
    if (p && !carry.inside) { carry.inside = true; put1(carry.x.make(), p); } else if (!p && carry.inside) { carry.inside = false; takeBack(); }
    if (p) slide(p);
  }
  carry.ghost.hidden = carry.inside; carry.ghost.style.left = `${e.clientX + 12}px`; carry.ghost.style.top = `${e.clientY + 10}px`;
}
/** What was carried in is out again; a layout that began only for it ends. */
function takeBack() { laying.spots.splice(chosen, 1); chosen = -1; if (!carry.was) { laying = null; } frame(); build(true); }
function lay(e) {
  const c = carry; for (const [t, f] of CARRY) removeEventListener(t, f, true); c.ghost?.remove();
  if (!c.on) { carry = null; return; }
  // The click that comes now is the end of this drag.
  swung = performance.now(); if (e.type !== 'pointerup' && c.inside) takeBack(); carry = null;
  if (e.type === 'pointerup' && !c.x.make && c.at) c.x.ask(c.at); else { marks(); palette(); if (c.inside) $('.spot.on', host)?.focus(); }
}
const CARRY = [['pointermove', (e) => carrying(e)], ['pointerup', (e) => lay(e)], ['pointercancel', (e) => lay(e)], ['keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); lay(e); } }]];

// ───────── A drawing becomes a building

/** Walls, doors and windows of the picture take the place of those that are there. */
function build3d(openings = true) {
  const i = pictures.get(one.id).image; const k = Math.min(1, 1500 / Math.max(i.naturalWidth, i.naturalHeight)); const c = Object.assign(document.createElement('canvas'), { width: Math.round(i.naturalWidth * k), height: Math.round(i.naturalHeight * k) });
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0, c.width, c.height); const r = trace(g.getImageData(0, 0, c.width, c.height), laying.width);
  if (!r.walls.length) { say(L('그림에서 벽을 찾지 못했습니다. 벽이 진하게 그려진 똑바른 도면인지 확인하거나 ‘벽 그리기’로 그리세요.', 'No walls were found. The drawing should be straight, with dark walls; or draw them by hand.'), true); return; }
  laying.walls = r.walls; laying.spots = laying.spots.filter((s) => !(s.kind === 'item' && ITEMS[s.model]?.into)); if (openings) laying.spots.push(...r.items); laying.sample = false; chosen = -1; wall = -1; frame(); build();
  const n = (m) => (openings ? r.items.filter((x) => x.model === m).length : 0); say(L(`벽 ${r.walls.length}개, 문 ${n('entry')}개, 창문 ${n('window')}개를 만들었습니다. 도면과 맞는지 확인하고 고치세요.`, `Made ${r.walls.length} walls, ${n('entry')} doors and ${n('window')} windows. Check them against the drawing.`));
}
const ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml';
const MAKES = () => [{ k: 'walls', label: L('벽 찾아 세우기', 'Find the walls'), type: 'check', value: true }, { k: 'openings', label: L('문과 창문도', 'Doors and windows too'), type: 'check', value: true }];
const ABOUT = () => L('똑바로 그려진 도면에서 진한 벽을 찾아 세웁니다. 비스듬하거나 둥근 벽은 직접 그려야 합니다. 크기를 모르면 어림값을 넣고, 나중에 벽을 눌러 실제 길이를 넣으세요.', 'Dark walls of a straight drawing are put up. Slanted or round ones have to be drawn by hand. If you do not know the width, guess; later click a wall and enter its real length.');
/** Lets the user choose a picture: its data, or nothing. */
async function choosePicture() { const f = await pickFile(ACCEPT, 'url'); if (!f) return null; try { return await small(f.url); } finally { URL.revokeObjectURL(f.url); } }
/** A new picture under the layout; the furniture of the sample goes with the sample. */
async function lay1(data, v) {
  if (laying.sample) { laying.walls = []; laying.spots = laying.spots.filter((s) => s.kind !== 'item'); laying.sample = false; }
  laying.width = Math.min(500, Math.max(3, Math.round((v.width || laying.width) * 100) / 100)); fresh = data; pictures.set(one.id, await pictureOf(data)); if (v.walls) build3d(v.openings); else { frame(); build(); }
}
/** What is not on this plan yet, and ways to connect something new. */
function rest() {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  const there = laying?.spots ?? one.spots; const free = (kind, list) => list.filter((x) => !there.some((s) => s.kind === kind && s.id === x.id));
  // A terminal has a reader at each of its doors.
  const readers = S.live.devices.filter((d) => d.approved).flatMap((d) => { const doors = S.live.doors.filter((x) => x.sn === d.sn); return (doors.length ? doors : [{ number: 0 }]).map((x) => ({ d, x })); }).filter(({ d, x }) => !there.some((s) => s.kind === 'device' && s.sn === d.sn && (s.door === x.number || !s.door)));
  const seen = async (id, at) => { cams = await get('cameras'); if (id) { put1({ kind: 'camera', id }, at); if (at) slide(at); } };
  const appear = async (sn, at) => { for (let i = 0; i < 60 && !S.live.devices.some((d) => d.sn === sn); i++) await new Promise((r) => setTimeout(r, 100)); if (S.live.devices.some((d) => d.sn === sn)) { put1({ kind: 'device', sn, door: 1 }, at); if (at) slide(at); } };
  const asks = (o) => ({ ...o, ask: (at) => run(() => o.does(at))(), run: run(() => o.does()) });
  const fresh1 = [...(may('admin', 'cameras') ? [asks({ icon: 'camera', label: L('새 카메라 등록…', 'Connect a new camera…'), does: async (at) => seen(await register(), at) })] : []), ...(may('admin', 'devices') ? [asks({ icon: 'terminal', label: L('새 가상 단말기…', 'New virtual terminal…'), does: async (at) => { const sn = await virtual(); if (sn) await appear(sn, at); } })] : []), ...(may('admin', 'cameras') || may('admin', 'devices') ? [asks({ icon: 'search', label: L('네트워크에서 장치 찾기…', 'Find devices in the network…'), does: async (at) => { let last = 0; await search((id) => { last = id; }); if (last) await seen(last, at); } })] : [])];
  const entry = (o) => ({ ...o, run: () => put1(o.make()) });
  const old = [...[['door', 'door', S.live.doors], ['camera', 'camera', cams], ['zone', 'zones', zones]].flatMap(([kind, glyph, list]) => free(kind, list).map((x) => entry({ kind, icon: glyph, label: x.name, make: () => ({ kind, id: x.id }) }))), ...readers.map(({ d, x }) => entry({ kind: 'device', icon: 'terminal', label: `${d.name || d.sn}${x.name ? ` · ${x.name}` : ''}`, make: () => ({ kind: 'device', sn: d.sn, door: x.number }) }))];
  return { fresh1, old };
}
function off() {
  if (wall >= 0) { laying.walls ??= wallsOf(one).map((w) => [...w]); laying.walls.splice(wall, 1); } else laying.spots.splice(chosen, 1);
  chosen = -1; wall = -1; frame(); build(true);
}
const fields = (v) => [{ k: 'name', label: L('이름', 'Name'), value: v.name }, { k: 'level', label: L('층 (지하는 음수)', 'Floor (negative: below ground)'), type: 'number', min: -20, max: 200, value: v.level }, { k: 'width', label: L('그림의 실제 가로 길이 (m)', 'Real width of the picture (m)'), type: 'number', min: 3, max: 500, value: v.width }];
const whole = (v) => ({ name: v.name, level: Math.round(v.level ?? 1), width: Math.round((v.width ?? 20) * 100) / 100 });
async function act(e) {
  // The end of a drag is no click.
  if (press?.moved && e.target.closest('.sheet') && !e.target.closest('.views, .props')) { press = null; return; }
  const t = e.target.closest('[data-put]'); if (t) { if (performance.now() - swung < 250) return; const x = stock[t.dataset.put]; if (x?.make) put1(x.make()); else x?.ask(null); return; }
  if (laying && !drawing && e.target === stage?.canvas) { const h = stage.pick(e); if (!h?.spot) choose(-1, h?.wall ?? -1); return; }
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
      case 'put': { const r = rest(); const list = [...r.fresh1, ...(r.fresh1.length && r.old.length ? [null] : []), ...r.old]; if (list.length) showMenu(list, b); else say(L('모두 도면에 있습니다.', 'Everything is on the plan.')); break; }
      case 'off': off(); break;
      case 'twin': twin(); break;
      case 'shelf': app.setLook({ shelf: app.look.shelf === false }); frame(); build(true); break;
      case 'walls': drawing = !drawing; chosen = -1; wall = -1; frame(); build(true); break;
      case 'picture': { const data = await choosePicture(); if (!data) break; const v = await form({ id: 'drawing', icon: 'picture', title: L('도면 그림', 'The drawing'), note: ABOUT(), fields: [{ k: 'width', label: L('그림의 실제 가로 길이 (m)', 'Real width of the picture (m)'), type: 'number', min: 3, max: 500, value: laying.width }, ...MAKES()], ok: L('넣기', 'Use it') }); if (v) await lay1(data, v); break; }
      case 'trace': if (!laying.walls?.length || await confirm(L('그림에서 3D로 만들기', 'Find the walls'), L('지금 있는 벽, 일반 문, 창문을 그림에서 찾은 것으로 바꿉니다. 장치와 가구는 그대로 있습니다.', 'The walls, plain doors and windows that are there are replaced by those of the picture. Devices and furniture stay.'), L('바꾸기', 'Replace'))) build3d(); break;
      case 'intake': {
        const data = await choosePicture(); if (!data) break; const level = all.length ? Math.max(...all.map((x) => x.level)) + 1 : 1;
        const v = await form({ id: 'drawing', icon: 'trace', title: L('도면 그림으로 새 층 만들기', 'A new floor of a drawing'), width: 500, note: ABOUT(), fields: [...fields({ name: L(`${level}층`, `Floor ${level}`), level, width: 20 }), ...MAKES()], ok: L('만들기', 'Make') }); if (!v) break;
        const { id } = await post('plans', { ...whole(v), spots: [] }); const mine = app.filters.id === String(id); if (!mine) app.go('plans', { id });
        for (let i = 0; i < 100 && one?.id !== id; i++) await new Promise((r) => { setTimeout(r, 50); }); if (one?.id !== id) break;
        begin(); await lay1(data, v); break;
      }
      case 'plain': fresh = ''; laying.walls ??= []; pictures.set(one.id, await pictureOf(null)); frame(); build(); break;
      case 'stop': await draw(host, app); break;
      case 'keep': await save({ spots: laying.spots, walls: laying.walls, width: laying.width, ...(fresh === undefined ? {} : { picture: fresh }) }); say(L('저장했습니다.', 'Saved.')); await draw(host, app); break;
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
/** For the menu of the right button. */
export function context(at) {
  if (performance.now() - swung < 400 || carry) return false; // It was a drag.
  if (at.closest('.stocks')) { const x = stock[at.closest('[data-put]')?.dataset.put]; return x ? [{ icon: x.icon, label: L(`도면 가운데에 놓기: ${x.label}`, `Put in the middle: ${x.label}`), run: () => (x.make ? put1(x.make()) : x.ask(null)) }, { icon: 'sideleft', label: L('놓을 것 패널 닫기', 'Close this panel'), run: () => $('[data-act=shelf]', host).click() }] : []; }
  const sheet = at.closest('.sheet'); if (!sheet) return []; const b = at.closest('[data-at]'); let spot = b ? b.dataset.at.split(':').map(Number) : null; let w = -1; let floor = 0;
  if (!spot && at === stage?.canvas && press0) { const h = stage.pick(press0); spot = h?.spot ?? null; if (laying) w = h?.wall ?? -1; floor = h?.floor ?? 0; }
  const view = stage ? [null, { icon: 'top', label: L('위에서 보기', 'From above'), run: () => stage.above() }, { icon: 'home', label: L('처음 위치', 'Whole floor'), run: () => stage.home() }, { icon: 'eye', label: L('벽 투명하게', 'See through the walls'), checked: clear, run: () => $('[data-act=glass]', host).click() }] : [];
  if (!laying) return spot ? commands(...spot) : [...(one ? [] : [{ icon: 'next', label: L(`‘${shown[floor]?.name}’ 열기`, `Open ${shown[floor]?.name}`), run: () => app.go('plans', { id: shown[floor].id }) }]), ...view];
  if (spot) {
    choose(spot[1]); const s = laying.spots[chosen]; const round1 = s.kind === 'zone' ? [] : [{ icon: 'turnleft', label: L('왼쪽으로 45° 돌리기', 'Turn left by 45°'), run: () => rotate(45) }, { icon: 'turnright', label: L('오른쪽으로 45° 돌리기', 'Turn right by 45°'), run: () => rotate(-45) }];
    return [...round1, ...(s.kind === 'item' ? [{ icon: 'copy', label: L('하나 더', 'Another one'), run: twin }] : []), { icon: 'search', label: L('가까이 보기', 'Go there'), run: () => stage.close(0, chosen) }, null, { icon: 'trash', label: L('도면에서 빼기', 'Take off the plan'), run: off }];
  }
  if (w >= 0) { choose(-1, w); return [{ icon: 'rule', label: L('실제 길이 넣기', 'Enter the real length'), run: () => $('[data-p=length]', host)?.focus() }, { icon: 'trash', label: L('벽 지우기', 'Remove this wall'), run: off }, ...view]; }
  return view;
}
/** What can be done at a mark. */
const menu = (n, i, at) => { const list = commands(n, i); if (list.length) showMenu(list, at); };
function commands(n, i) {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  const plan = shown[n]; const s = plan.spots[i]; const f = face(s); if (!f) return [];
  const near = { icon: 'search', label: L('가까이 보기', 'Go there'), disabled: !stage, run: () => stage.close(n, i) };
  const without = async () => { await put(`plans/${plan.id}`, { name: plan.name, spots: plan.spots.filter((x) => x !== s) }); await draw(host, app); };
  const away = may('admin', 'plans') ? [{ icon: 'close', label: L('도면에서 빼기', 'Take off the plan'), run: run(without) }] : [];
  if (s.kind === 'item') return [near, ...away];
  if (s.kind === 'zone') return [near, { icon: 'zones', label: L('구역 화면으로', 'To the zones'), run: () => app.go('zones') }, ...away];
  if (s.kind === 'camera') {
    const c = cams.find((x) => x.id === s.id); const admin = may('admin', 'cameras');
    return [{ icon: 'eye', label: L('화면 보기', 'Look'), run: () => look(c.id, c.name) }, near, ...(admin || away.length ? [null] : []), ...(admin ? [{ icon: 'pen', label: L('카메라 설정', 'Camera settings'), run: run(async () => { if (await editCamera(c)) await draw(host, app); }) }] : []), ...away,
      ...(admin ? [{ icon: 'trash', label: L('카메라 삭제', 'Delete camera'), run: run(async () => { if (await confirm(L('카메라 삭제', 'Delete camera'), L(`‘${c.name}’의 등록을 지울까요? 이미 저장된 사진은 남습니다.`, `Delete ${c.name}? Pictures already kept stay.`), L('삭제', 'Delete'))) { await del(`cameras/${c.id}`); if (away.length) await without(); else await draw(host, app); } }) }] : [])];
  }
  if (s.kind === 'device') {
    const d = S.live.devices.find((x) => x.sn === s.sn); const admin = may('admin', 'devices');
    return [near, ...(d.simulated && may('operator', 'doors') ? [{ icon: 'tap', label: L('출입 해 보기', 'Try to enter'), run: run(() => tap(d, s.door)) }] : []), { icon: 'terminal', label: L('단말기 화면으로', 'To the terminals'), run: () => app.go('devices') }, ...(admin || away.length ? [null] : []), ...away,
      ...(admin ? [{ icon: 'trash', label: L('단말기 삭제', 'Delete terminal'), run: run(async () => { if (await confirm(L('단말기 삭제', 'Delete terminal'), L(`‘${d.name || d.sn}’과(와) 그 문을 모두 지웁니다. 단말기 안에 저장된 사용자는 남으니 단말기에서 따로 초기화하세요.`, `Deletes ${d.name || d.sn} and all its doors here. People stored inside the terminal stay: reset it at the terminal.`), L('삭제', 'Delete'))) { await del(`devices/${encodeURIComponent(d.sn)}`); if (away.length) await without(); else await draw(host, app); } }) }] : [])];
  }
  const d = S.live.doors.find((x) => x.id === s.id); const op = may('operator', 'doors');
  return [...(op ? [{ icon: 'dooropen', label: L('열기', 'Open'), disabled: !d.online, run: run(async () => { await post(`doors/${d.id}/open`); say(L(`‘${d.name}’에 열기 명령을 보냈습니다.`, `Told ${d.name} to open.`)); }) }, { icon: d.locked ? 'unlock' : 'lock', label: d.locked ? L('잠금 풀기', 'Unlock') : L('잠그기', 'Lock'), run: run(() => post('lockdown', { on: !d.locked, doors: [d.id] })) }, d.forced ? { icon: 'release', label: L('강제 개방 끝내기', 'End keeping it open'), run: run(() => release([d.id])) } : { icon: 'hold', label: L('강제 개방…', 'Keep it open…'), run: run(() => holdWindow([d.id])) }, ...(d.alarm ? [{ icon: 'mute', label: L('경보 끄기', 'Silence'), run: run(() => post(`doors/${d.id}/quiet`)) }] : [])] : []),
    ...(d.camera ? [{ icon: 'camera', label: L('카메라 보기', 'Look'), run: () => look(d.camera, d.name) }] : []), near, ...(may('viewer', 'events') ? [{ icon: 'events', label: L('이 문의 기록', 'Events at this door'), run: () => app.go('events', { door: d.name }) }] : []), ...(may('admin', 'doors') || away.length ? [null] : []), ...(may('admin', 'doors') ? [{ icon: 'pen', label: L('문 설정', 'Door settings'), run: run(() => editDoor(d)) }] : []), ...away];
}
