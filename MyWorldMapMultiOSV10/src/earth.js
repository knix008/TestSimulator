// The start page as a globe: it is turned, brought closer and pointed at; what was pointed at becomes 3D or a map.
// Beside it stand the search, the favourites, the forty places and the latest files, as a tree.
import { L, lang, nameOf } from './i18n.js';
import { icon } from './icons.js';
import { ask } from './engine.js';
import { esc, $, button } from './ui.js';
import { GROUPS, PLACES } from './places.js';
import { SITES, lately } from './home.js';
import { sunAt, NEAREST } from './globe.js';
import { liftFor } from './scene.js';
import { globeMenu } from './context.js';
import { group, root, twig, row, rows, tree, count } from './panels.js';

const DOCK = 332; const WHOLE = 2.15; const ALL = 1.3e7;
/** Is the start page a globe just now? */
export const shown = (app) => app.view === 'start' && app.s.homeView === 'earth';
const ball = (app) => (shown(app) ? app.backdrop : null);
const coords = (p) => `${Math.abs(p.lat).toFixed(3)}°${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(3)}°${p.lon < 0 ? 'W' : 'E'}`;

// ───────────── the page

export function draw(app, host, lost, ways) {
  const s = app.s;
  const tool = (act, g, words, on) => button(act, g, words, { text: false, on });
  host.innerHTML = `<aside class="dock"><header><img src="./assets/icon.svg" alt=""><div><h1>MyWorldMap <small>v${app.version}</small></h1><p>${L('지구본을 돌려 고른 곳을 3D로.', 'Turn the globe, see any part in 3D.')}</p></div></header>
      <div class="pairs">${button('new', 'file', L('새 지도', 'New map'), { cls: 'primary' })}${button('open', 'open', L('파일 열기', 'Open a file'))}${app.busy() ? button('goback', 'back', L('작업으로 돌아가기', 'Back to work')) : button('continue', 'back', L('이어서 하기', 'Go on with it'), { off: !app.final })}${button('tutorial', 'learn', L('튜토리얼', 'Tutorial'))}</div>
      <label class="search">${icon('search')}<input type="search" data-find value="${esc(app.asked ?? '')}" placeholder="${L('장소나 좌표, 그리고 Enter', 'Place or coordinates, then Enter')}" aria-label="${L('장소 찾기', 'Find a place')}" spellcheck="false"></label><div class="scroll" data-dock></div></aside>
    <div class="aloft">${lost}<div class="bar1">${ways}<label class="pick1" title="${L('지구본이 입을 지도', 'The map the globe wears')}">${icon('map')}<select data-earth-kind aria-label="${L('지구본의 지도', 'Map of the globe')}">${SITES.map(([id, ko, en]) => `<option value="${id}" ${s.earthKind === id ? 'selected' : ''}>${L(ko, en)}</option>`).join('')}</select></label><span class="grow"></span>${button('guide', 'guide', L('사용 설명서', 'User’s guide'), { text: false })}${button('settings-home', 'gear', L('시작 화면 설정', 'Start page settings'), { text: false })}</div></div>
    <div class="aim" data-aim hidden></div>
    <nav class="touch" aria-label="${L('지구본 도구', 'Globe tools')}">${tool('earth-in', 'plus', L('확대', 'Closer'))}${tool('earth-out', 'minus', L('축소', 'Farther'))}${tool('earth-whole', 'globe', L('지구 전체 보기', 'See the whole earth'))}<hr>${tool('earth-spin', 'play', L('저절로 돌기', 'Turn by itself'), false)}${tool('earth-names', 'text', L('이름 보이기', 'Show names'), s.earthNames)}${tool('earth-night', 'moon', L('낮과 밤', 'Day and night'), s.earthNight)}</nav>
    <p class="credits" data-made></p>`;
  dock(app); card(app); by(app); state(app);
  lately(app).then(() => dock(app));
}
/** The tree beside the globe. */
export function dock(app) {
  const box = shown(app) && $('[data-dock]'); if (!box) return;
  app.limbs ??= {}; app.shut ??= Object.fromEntries(GROUPS.slice(1).map((g) => [g[0], true]));
  const at = box.scrollTop; const held = box.contains(document.activeElement) ? document.activeElement.dataset.act : null; const on = (id) => app.aim?.id === id;
  const make = (act, words = L('바로 3D로 보기', 'See it in 3D at once')) => button(act, 'cube', words, { text: false, cls: 'bare' });
  const found = app.found ? [root(app, 'found', 'search', L('찾은 곳', 'Found'), button('unfind', 'close', L('지우기', 'Clear'), { text: false, cls: 'bare' }), rows(app.found.map((f, i) => row(`earth-found-${i}`, 'spot', f.name, on(`found-${i}`), make(`found-${i}`, L('바로 열기', 'Open it at once')), `${f.name}${f.more ? `, ${f.more}` : ''}`) + (f.more ? `<small class="more">${esc(f.more)}</small>` : '')), app.finding ? L('찾는 중…', 'Looking…') : L('찾지 못했습니다.', 'Nothing was found.')))] : [];
  box.innerHTML = tree(L('장소', 'Places'), [...found,
    root(app, 'kept', 'kept', L('즐겨찾기', 'Favourites'), count(app.s.favourites.length), rows(app.s.favourites.map((f, i) => row(`earth-kept-${i}`, 'make3d', f.name, on(`kept-${i}`), make(`favourite-${i}`))), L('아직 없습니다.', 'None yet.'))),
    root(app, 'ready', 'globe', L('준비된 위치', 'Ready places'), count(PLACES.length), GROUPS.map(([id, g, ko, en, l]) => group(`kinds-${id}`, g, L(ko, en), !app.shut[id], l.map((e) => twig(row(`earth-ready-${e.id}`, 'make3d', nameOf(e), on(e.id), make(`visit-${e.id}`), `${nameOf(e)} · ${L(e.k, e.e)}`)))))),
    root(app, 'lately', 'recent', L('최근 파일', 'Recent files'), count((app.recents ?? []).length), rows((app.recents ?? []).map((f, i) => row(`recent-${i}`, 'file', f.name, false, button(`unrecent-${i}`, 'close', L('목록에서 빼기', 'Take off the list'), { text: false, cls: 'bare' }), f.path ?? f.name)), L('아직 없습니다.', 'None yet.'))),
  ]);
  box.scrollTop = at; if (held) $(`[data-act="${CSS.escape(held)}"]`, box)?.focus({ preventScroll: true });
}

// ───────────── what was pointed at

/** The card of the chosen place. */
export function card(app) {
  const box = $('[data-aim]'); if (!box) return; const a = app.aim; box.hidden = !a; if (!a) { box.innerHTML = ''; return; }
  const fact = (g, label, v) => `<div class="field fact">${icon(g)}<span>${label}</span><b title="${esc(v)}">${esc(v)}</b></div>`; const km = (v) => Math.round(v / 100) / 10;
  const more = a.ready ? L(a.ready.k, a.ready.e) : '';
  box.innerHTML = `${a.ready ? `<img src="./assets/places/${a.ready.id}.webp" alt="" width="560" height="315">` : ''}<h2>${icon(a.whole ? 'globe' : a.ready || a.kept ? 'make3d' : 'spot')}<span title="${esc(a.name)}">${esc(a.name)}</span>${button('earth-drop', 'close', L('고르기 취소', 'Choose nothing'), { text: false, cls: 'bare' })}</h2>${more ? `<p>${esc(more)}</p>` : ''}
    ${a.country && nameOf(a.country) !== a.name ? fact('sheet', L('나라', 'Country'), nameOf(a.country)) : ''}${a.town && nameOf(a.town) !== a.name ? fact('city', L('가까운 도시', 'Nearest town'), nameOf(a.town)) : ''}${fact('degrees', L('좌표', 'Coordinates'), coords(a))}
    ${a.whole ? '' : a.point ? `<label class="field">${icon('width')}<span>${L('3D 크기', 'Size in 3D')}</span><input type="number" data-earth-size min="1" max="300" step="1" value="${Math.round(a.w / 1000)}" data-unit="km" aria-label="${L('3D로 볼 영역의 한 변', 'Side of the area for 3D')}"></label>` : fact('width', L('3D 크기', 'Size in 3D'), `${km(a.w)} × ${km(a.h)} km`)}
    <div class="stack">${a.whole ? button('earth-make', 'globe', L('지구본에서 열기', 'Open on the globe'), { cls: 'primary' }) : button('earth-make', 'cube', L('3D로 보기', 'See it in 3D'), { cls: 'primary' })}<div class="pairs">${button('earth-near', 'search', L('가까이', 'Fly closer'))}${button('earth-map', 'map', L('지도로', 'As a map'))}</div></div>`;
}
/** Chooses a place; `wide` metres of it are then flown to. */
function choose(app, a, wide) {
  const b = ball(app); if (!b) return;
  if (!a.whole) { a.country ??= ask('country', { lon: a.lon, lat: a.lat }); a.town ??= ask('near', { lon: a.lon, lat: a.lat, most: 1 })[0]; }
  app.aim = a; b.spinning = false; mark(app); card(app); dock(app);
  if (wide) b.show(a.lon, a.lat, wide); else b.draw();
}
/** The pins, the chosen area and the border of its country on the globe. */
function mark(app) {
  const b = ball(app); if (!b) return; const a = app.aim; const close = b.camera.far < 0.2;
  b.list = PLACES.filter((e) => a?.id !== e.id).map((e) => ({ kind: 'mark', points: [[e.lon, e.lat]], color: app.over1 === e.id ? '#e8820c' : '#d5342a', name: close || app.over1 === e.id ? nameOf(e) : '', on: app.over1 === e.id }));
  b.spot = a?.point ? [a.lon, a.lat] : null; b.area = a && !a.whole ? { lon: a.lon, lat: a.lat, w: a.w, h: a.h } : null; b.country = a?.country?.id ?? null;
  app.marked = close; state(app); b.draw();
}
const state = (app) => { const t = $('[data-act=earth-spin]'); if (t) { const on = Boolean(app.backdrop?.spinning); t.classList.toggle('on', on); t.setAttribute('aria-pressed', on); } };
const pinAt = (app, e) => { const b = app.backdrop; const r = b.canvas.getBoundingClientRect(); const [x, y] = [e.clientX - r.left, e.clientY - r.top]; let best = null; for (const q of PLACES) { const p = b.toScreen(q.lon, q.lat); const d = p && Math.hypot(p[0] - x, p[1] - 10 - y); if (p && d < 13 && (!best || d < best[1])) best = [q, d]; } return best?.[0]; };
const ready = (app, e, fly = true) => choose(app, { id: e.id, ready: e, name: nameOf(e), lon: e.lon, lat: e.lat, w: e.w * 1000, h: e.h * 1000 }, fly && 9e5);

/** How many metres of a place that was found are made 3D. */
export const sideOf = (f) => Math.min(60000, Math.max(3000, f.size * 1.1));
/** How wide a country is, from its bounds, with some room. */
const spanOf = (q) => Math.max((q[3] - q[1]) * 111320, (q[2] - q[0]) * 111320 * Math.cos((q[1] + q[3]) / 2 * Math.PI / 180), 20000) * 1.1;
/** Chooses the pin or the place under the mouse. */
function take(app, p, e) {
  const pin = pinAt(app, e); if (pin) { ready(app, pin, false); return; }
  const country = ask('country', p); const town = ask('near', { ...p, most: 1 })[0]; const side = (app.aim?.point ? app.aim.w : app.s.size * 1000);
  choose(app, { id: 'point', point: true, name: country ? nameOf(country) : L('바다', 'The sea'), lon: p.lon, lat: p.lat, w: side, h: side, country, town });
}

/** What the globe of the start page tells. */
export const ears = (app) => ({
  key: (s) => app.keyFor(s),
  pick(p, e) {
    if (!shown(app)) return;
    if (p || pinAt(app, e)) take(app, p, e); else drop(app);
  },
  menu(p, e) { if (!shown(app)) return; const on = p || pinAt(app, e); if (on) take(app, p, e); state(app); globeMenu(app, on, e); },
  hover() { const e = window.event; if (!shown(app) || !e?.clientX) return; const was = app.over1; app.over1 = pinAt(app, e)?.id; if (app.over1) app.backdrop.canvas.style.cursor = 'pointer'; if (was !== app.over1) mark(app); },
  moved() { if (!shown(app)) return; if (app.marked !== app.backdrop.camera.far < 0.2) mark(app); else state(app); },
});
const by = (app) => { const p = $('[data-made]'); if (p) p.textContent = app.backdrop?.source?.by ?? ''; };
export const drop = (app) => { app.aim = null; mark(app); card(app); dock(app); };

/** Maps without detail of their own: after which level which other one goes on. */
const FINER = { bluemarble: ['esri-imagery', 7], atlas: ['esri-street', 5], 'atlas-plain': ['esri-gray', 5], 'atlas-dark': ['esri-dark', 5], s2: ['esri-imagery', 14] };
export const deep = (app, id, { atlas = true } = {}) => { const s = app.source(id); const f = FINER[id] && (atlas || !s.atlas) && app.source(FINER[id][0]); return f ? { ...s, finer: f, upto: FINER[id][1], by: [...new Set([s.by, f.by])].filter(Boolean).join(' · ') } : s; };
/** The globe as the settings have it. */
export function dress(app) {
  const b = ball(app); if (!b) return; const { s } = app; const kind = SITES.find((x) => x[0] === s.earthKind) ?? SITES[1];
  b.setSource(deep(app, kind[3])); b.canvas.style.opacity = 1;
  Object.assign(b.looks, { tool: 'select', names: s.earthNames, borders: s.borders, sunlit: s.earthNight || Boolean(kind[4]), side: !s.earthNight && kind[4] === 'side', zoomSpeed: s.wheelSpeed, wheelTurn: s.wheelTurn, still: s.still, most: 90 });
  b.sun = sunAt(Date.now()); b.move = [Math.min(0.5, DOCK / (b.w || 1280)), 0];
  if (!app.earthCame) { app.earthCame = true; Object.assign(b.camera, { lon: lang() === 'ko' ? 127 : 10, lat: 24, far: WHOLE }); }
  app.earthOn = true; by(app); mark(app);
}
/** Coming to the page: the globe turns until something is chosen. */
export function enter(app) { const b = ball(app); if (!b) return; dress(app); if (!app.aim) spin(app, app.s.earthSpin); }
/** Leaving it: the earth behind the cards has neither pins nor names. */
export function strip(app) { const b = app.backdrop; if (!b || !app.earthOn) return false; app.earthOn = false; cancelAnimationFrame(b.going); Object.assign(b, { list: [], spot: null, area: null, country: null }); Object.assign(b.looks, { names: false, borders: false }); return true; }
function spin(app, on) { const b = app.backdrop; b.spin(on && !app.s.still ? Math.max(0.6, (app.s.siteRate / 50) ** 2 * 3) : 0); state(app); }

/** The commands of this page: `earth-…`. */
export async function run(app, what) {
  const [a, ...more] = what.split('-'); const id = more.join('-'); const b = ball(app); if (!b) return; const aim = app.aim;
  const zoom = (k) => { b.spin(0); const from = b.camera.far; const to = Math.min(6, Math.max(NEAREST, from * k)); if (app.s.still) { b.camera.far = to; b.changed(); return; } const start = performance.now(); const go = (now) => { const t = Math.min(1, (now - start) / 220); b.camera.far = from * (to / from) ** t; b.changed(); if (t < 1) b.going = requestAnimationFrame(go); }; cancelAnimationFrame(b.going); b.going = requestAnimationFrame(go); };
  switch (a) {
    case 'in': zoom(1 / 1.8); break;
    case 'out': zoom(1.8); break;
    case 'whole': b.show(b.camera.lon, 20, ALL); break;
    case 'spin': { const on = !b.spinning; app.keep({ earthSpin: on }); spin(app, on); break; }
    case 'names': case 'night': { const k = a === 'names' ? 'earthNames' : 'earthNight'; app.keep({ [k]: !app.s[k] }); const t = $(`[data-act=earth-${a}]`); t.classList.toggle('on', app.s[k]); t.setAttribute('aria-pressed', app.s[k]); const on = b.spinning; dress(app); if (on) spin(app, true); break; }
    case 'ready': ready(app, PLACES.find((x) => x.id === id)); break;
    case 'kept': { const f = app.s.favourites[id]; choose(app, { id: `kept-${id}`, kept: Number(id), name: f.name, lon: f.lon, lat: f.lat, w: f.w, h: f.h }, Math.max(6e5, f.w * 8)); break; }
    case 'found': {
      const f = app.found[id]; const whole = ['country', 'sea', 'lake'].includes(f.kind); const side = sideOf(f); const c = f.kind === 'country' ? ask('country', { id: f.id }) : null;
      const q = c?.bounds; const wide = q ? spanOf(q) : f.kind === 'sea' ? 4e6 : f.kind === 'lake' ? 6e5 : Math.max(5e5, side * 8);
      choose(app, { id: `found-${id}`, found: f, whole, point: !whole, name: f.name, lon: f.lon, lat: f.lat, w: side, h: side, country: c ?? undefined }, wide); break;
    }
    case 'near': if (aim) b.show(aim.lon, aim.lat, Math.max(b.w / b.scale() * 0.3, aim.w * 1.6)); break;
    case 'country': { const c = aim?.country; if (!c) break; const q = c.bounds; const wide = spanOf(q); choose(app, { id: 'country', found: { kind: 'country', id: c.id }, whole: true, name: nameOf(c), lon: ((q[0] + q[2]) / 2 + 540) % 360 - 180, lat: (q[1] + q[3]) / 2, w: wide / 3, h: wide / 3, country: c }, wide); break; }
    case 'drop': drop(app); break;
    case 'make': await make(app, aim); break;
    case 'map': if (aim && await app.leave()) { await app.opened(app.fresh({ name: aim.name }), { view: 'map' }); app.flat.show(aim.lon, aim.lat, Math.max(aim.w * 3, 2e4)); app.look({ lon: aim.lon, lat: aim.lat }); } break;
  }
}
async function make(app, a) {
  if (!a) return;
  if (a.ready) { await app.visit(a.ready.id); return; }
  if (a.kept !== undefined) { await app.run(`favourite-${a.kept}`); return; }
  if (a.whole) { await app.goTo(a.found); return; }
  if (await app.leave()) await app.opened(app.fresh({ name: a.town && a.id === 'point' ? nameOf(a.town) : a.name, region: { lon: a.lon, lat: a.lat, w: a.w, h: a.h }, look: { up: liftFor(a) } }));
}
export function wire(app) {
  document.addEventListener('change', (e) => { const d = e.target.dataset; if ('earthKind' in d) { app.keep({ earthKind: e.target.value }); const on = app.backdrop?.spinning; dress(app); if (on) spin(app, true); } });
  const size = (e) => { if ('earthSize' in e.target.dataset && app.aim) { const v = Math.min(300, Math.max(1, Number(e.target.value) || 1)) * 1000; Object.assign(app.aim, { w: v, h: v }); mark(app); } };
  document.addEventListener('input', size); document.addEventListener('change', size);
}
/** Keys of the page; true: taken. */
export function key(app, e) { const act = { '+': 'in', '=': 'in', '-': 'out', Home: 'whole', Escape: 'drop' }[e.key]; if (!act || !shown(app)) return false; e.preventDefault(); run(app, act); return true; }
