// The panels around the views: their titles with a red button that folds them, the bars between
// them that change their size, the places, maps and own things on the left and the properties on the right.
import { L, lang, nameOf, num, length, height, area, spot, wind } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button } from './ui.js';
import { LOOK, DETAILS } from './tools.js';
import { GROUPS } from './places.js';

/** Smallest and usual sizes in pixels; `middle` is the share of the map beside the 3D view, in percent. */
export const SIZES = { left: { key: 'leftWide', least: 250, usual: 300 }, right: { key: 'rightWide', least: 270, usual: 316 }, bottom: { key: 'tall', least: 120, usual: 240 }, middle: { key: 'share', least: 15, usual: 50 } };
const FOLD = { left: ['foldleft', 'unfoldleft', '왼쪽 패널', 'left panel'], right: ['foldright', 'unfoldright', '오른쪽 패널', 'right panel'], bottom: ['folddown', 'unfoldup', '아래 패널', 'lower panel'] };
/** The red button of a panel: folds it away or brings it back. */
export const fold = (app, p) => {
  const [shut, open, ko, en] = FOLD[p];
  const words = app.s[p] ? L(`${ko} 접기`, `Fold the ${en}`) : L(`${ko} 펴기`, `Unfold the ${en}`);
  return `<button type="button" class="btn bare fold-button" data-act="panel-${p}" aria-expanded="${app.s[p]}" title="${words}" aria-label="${words}">${icon(app.s[p] ? shut : open)}</button>`;
};
/** The blue buttons in the title bar of the window: one for each panel, filled while it is open. */
const sides = (app) => [['left', 'sideleft'], ['bottom', 'sidelower'], ['right', 'sideright']].map(([p, g]) => {
  const words = app.s[p] ? L(`${FOLD[p][2]} 접기`, `Fold the ${FOLD[p][3]}`) : L(`${FOLD[p][2]} 펴기`, `Unfold the ${FOLD[p][3]}`);
  return `<button type="button" class="btn bare side-button ${app.s[p] ? 'on' : ''}" data-act="side-${p}" aria-pressed="${Boolean(app.s[p])}" title="${words}" aria-label="${words}">${icon(g)}</button>`;
}).join('');
/** What is left of a folded side panel. */
const strip = (app, p, tabs) => `<div class="strip">${fold(app, p)}${tabs.map(([act, g, t]) => `<button type="button" data-act="${act}" title="${esc(t)}">${icon(g)}<span>${esc(t)}</span></button>`).join('')}</div>`;

/** The room a panel may take. */
function limit(app, p, v) {
  const { least } = SIZES[p];
  // Neither the map nor the 3D view becomes narrower than can be used.
  if (p === 'middle') { const edge = Math.min(45, Math.max(least, 22000 / ($('#views').clientWidth || 1000))); return Math.round(Math.max(edge, Math.min(100 - edge, v)) * 10) / 10; }
  const most = p === 'bottom' ? innerHeight * 0.65 : innerWidth - 380 - (p === 'left' ? (app.s.right ? app.s.rightWide : 36) : (app.s.left ? app.s.leftWide : 36));
  return Math.round(Math.max(least, Math.min(most, v)));
}
export function arrange(app) {
  const s = app.s;
  for (const [p, id] of [['left', 'left'], ['right', 'right'], ['bottom', 'lower']]) {
    const box = $(`#${id}`);
    const was = box.classList.contains('folded');
    box.classList.toggle('folded', !s[p]);
    if (was === s[p] && app.ready) ({ left: () => app.leftPanel(), right: () => app.rightPanel(), bottom: () => app.lower() })[p]();
    const z = limit(app, p, s[SIZES[p].key] ?? SIZES[p].usual);
    box.style[p === 'bottom' ? 'height' : 'width'] = s[p] ? `${z}px` : '';
    const bar = $(`.splitter[data-split=${p}]`);
    bar.hidden = !s[p];
    bar.setAttribute('aria-valuenow', z);
  }
  const part = limit(app, 'middle', s.share);
  const middle = $('.splitter[data-split=middle]');
  middle.hidden = app.view !== 'split';
  middle.setAttribute('aria-valuenow', Math.round(part));
  $('#flat').style.flexGrow = part; $('#three').style.flexGrow = 100 - part;
  $('#sides').hidden = app.view === 'start';
  const now = ['left', 'bottom', 'right'].map((p) => Boolean(s[p])).join();
  if ($('#sides').dataset.now !== now) { $('#sides').dataset.now = now; const had = document.activeElement?.closest?.('#sides button')?.dataset.act; $('#sides').innerHTML = sides(app); if (had) $(`#sides [data-act=${had}]`).focus(); }
  document.documentElement.style.setProperty('--beside', `${app.view === 'start' ? 0 : s.right ? limit(app, 'right', s.rightWide) : 36}px`);
}
export const splitter = (p) => `<div class="splitter ${p === 'bottom' ? 'flat' : ''}" data-split="${p}" role="separator" tabindex="0" aria-orientation="${p === 'bottom' ? 'horizontal' : 'vertical'}" title="${L('끌어서 크기 바꾸기, 두 번 눌러 처음 크기로', 'Drag to change the size, double-click for the usual one')}"></div>`;
export function wire(app) {
  const put = (p, v) => { app.s[SIZES[p].key] = limit(app, p, v); arrange(app); };
  const end = () => { app.keep({}); app.arrange(); };
  document.addEventListener('pointerdown', (e) => {
    const bar = e.target.closest?.('.splitter');
    if (!bar || e.button) return;
    e.preventDefault();
    const p = bar.dataset.split;
    const [x, y, from] = [e.clientX, e.clientY, $({ bottom: '#lower', middle: '#flat' }[p] ?? `#${p}`)[p === 'bottom' ? 'offsetHeight' : 'offsetWidth']];
    try { bar.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ }
    bar.classList.add('on');
    bar.onpointermove = (m) => put(p, p === 'middle' ? ((from + m.clientX - x) / ($('#views').clientWidth - bar.offsetWidth)) * 100 : from + (p === 'left' ? m.clientX - x : p === 'right' ? x - m.clientX : y - m.clientY));
    bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; bar.classList.remove('on'); end(); };
  });
  document.addEventListener('dblclick', (e) => { const bar = e.target.closest?.('.splitter'); if (bar) { put(bar.dataset.split, SIZES[bar.dataset.split].usual); end(); } });
  document.addEventListener('keydown', (e) => {
    const p = e.target.dataset?.split;
    const by = p && { left: { ArrowLeft: -16, ArrowRight: 16 }, right: { ArrowLeft: 16, ArrowRight: -16 }, bottom: { ArrowUp: 16, ArrowDown: -16 }, middle: { ArrowLeft: -2, ArrowRight: 2 } }[p][e.key];
    if (by) { e.preventDefault(); e.stopPropagation(); put(p, app.s[SIZES[p].key] + by); end(); }
  }, true);
}

// ───────────── rows that every panel shares

const title = (g, words, more = '') => `<h3>${icon(g)}<span>${words}</span>${more}</h3>`;
const plus = (act, words) => button(act, 'plus', words, { text: false, cls: 'bare' });
export const row = (act, g, label, on, extra = '', tip = label) => `<div class="item ${on ? 'on' : ''}"><button type="button" data-act="${esc(act)}" title="${esc(tip)}">${icon(g)}<span>${esc(label)}</span></button>${extra}</div>`;
const drop = (act, words = L('지우기', 'Delete')) => button(act, 'trash', words, { text: false, cls: 'bare' });
const empty = (t) => `<p class="empty">${t}</p>`;

// The left panel is a tree: sections are its roots, groups and rows hang below them on lines.
const level = (html) => html.replace(/aria-level="(\d)"/g, (_, n) => `aria-level="${Number(n) + 1}"`);
export const twig = (html, state = '') => `<div class="twig" role="treeitem" aria-level="1"${state}>${html}</div>`;
const kids = (list) => `<div class="kids" role="group">${level(list.join(''))}</div>`;
const knob = (act, g, words, open, end = '') => `<button type="button" class="fold ${open ? 'on' : ''}" data-act="${act}" title="${esc(words)}">${icon(g)}<b>${esc(words)}</b>${end}</button>`;
export const count = (n) => `<small>${n}</small>`;
/** A group that opens and closes; its children are given as a list of rows. */
export const group = (act, g, words, open, list) => twig(knob(act, g, words, open, count(list.length)) + (open ? kids(list) : ''), ` aria-expanded="${open}"`);
/** A root of the tree with the button that adds to it. */
export const root = (app, id, g, words, more, list) => { const open = !app.limbs[id]; return twig(`<h3>${knob(`limb-${id}`, g, words, open)}${more}</h3>${open ? kids(list) : ''}`, ` aria-expanded="${open}"`); };
export const tree = (words, list) => `<div class="tree" role="tree" aria-label="${esc(words)}">${list.join('')}</div>`;
export const rows = (list, none) => (list.length ? list.map((x) => twig(x)) : [twig(empty(none))]);
/** The arrow keys walk through the tree: up, down, open or into, close or out. */
export const walkTree = (app) => document.addEventListener('keydown', (e) => {
  const now = e.target.closest?.('.tree .twig'); if (!now || e.ctrlKey || e.metaKey || e.altKey) return;
  const all = [...now.closest('.tree').querySelectorAll('.twig')]; const main = (t) => t?.querySelector(':scope > .fold, :scope > h3 > .fold, :scope > .item > button, :scope > .item > input');
  const go = (t) => { main(t)?.focus(); main(t)?.scrollIntoView({ block: 'nearest' }); };
  const able = all.filter(main); const at = able.indexOf(now); const open = now.getAttribute('aria-expanded');
  const f = { ArrowUp: () => go(able[at - 1]), ArrowDown: () => go(able[at + 1]), Home: () => go(able[0]), End: () => go(able.at(-1)),
    ArrowRight: () => (open === 'false' ? app.run(main(now).dataset.act) : open && go(able[at + 1]?.parentElement.parentElement === now ? able[at + 1] : null)),
    ArrowLeft: () => (open === 'true' ? app.run(main(now).dataset.act) : go(now.parentElement.closest('.twig'))) }[e.key];
  if (!f) return; e.preventDefault(); e.stopPropagation(); f();
});
const field = (g, label, inside, tip = label) => `<label class="field" title="${esc(tip)}">${icon(g)}<span>${label}</span>${inside}</label>`;
const number = (key, v, min, max, step, unit, label) => `<input type="number" data-doc="${key}" value="${v}" min="${min}" max="${max}" step="${step}" data-unit="${unit}" aria-label="${esc(label)}">`;
const yes = (key, v, g, label) => `<label class="check">${icon(g)}<span>${label}</span><input type="checkbox" class="switch" data-doc="${key}" ${v ? 'checked' : ''}></label>`;
const select = (key, v, list, label) => `<select data-doc="${key}" aria-label="${esc(label)}">${list.map(([id, t]) => `<option value="${esc(id)}" ${String(id) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const fact = (g, label, v) => `<div class="field fact">${icon(g)}<span>${label}</span><b>${v}</b></div>`;

// ───────────── left: places, maps and what the user put there

const LEFT = [['places', 'globe', '장소', 'Places'], ['maps', 'layers', '지도', 'Maps'], ['mine', 'mark', '내 표시', 'Mine']];
export function left(app) {
  const box = $('#left');
  if (!app.s.left) { box.innerHTML = strip(app, 'left', LEFT.map(([id, g, k, e]) => [`tab-${id}`, g, L(k, e)])); return; }
  const at = app.shownLeft === app.left ? $('.scroll', box)?.scrollTop ?? 0 : 0; const held = document.activeElement?.closest?.('#left .tree') ? document.activeElement.dataset.act : null;
  app.limbs ??= {};
  box.innerHTML = `<header class="tabs">${LEFT.map(([id, g, k, e]) => `<button type="button" class="${id === app.left ? 'on' : ''}" data-act="tab-${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}<span class="grow"></span>${fold(app, 'left')}</header>${app.left === 'places' ? finder(app) : ''}<div class="scroll">${({ places, maps, mine })[app.left](app)}</div>`;
  app.shownLeft = app.left;
  $('.scroll', box).scrollTop = at; if (held) $(`[data-act="${CSS.escape(held)}"]`, box)?.focus({ preventScroll: true });
}
/** A source covers the place, and its key is there. */
const covers = (s, r) => !s.area || (r.lon >= s.area[0] && r.lon <= s.area[2] && r.lat >= s.area[1] && r.lat <= s.area[3]);
function maps(app) {
  const { doc, s } = app;
  const list = (kind) => app.sources.filter((x) => x.kind === kind);
  const lock = (x) => (x.key && !s.service[x.key] ? button('settings-service', 'key', L('키가 필요합니다. 설정에서 넣으세요.', 'Needs a key: set it in Settings.'), { text: false, cls: 'bare' }) : x.own ? drop(`unsource-${x.id}`) : '');
  const one = (kind, x, on) => row(`${kind}-${x.id}`, x.icon, nameOf(x), on, lock(x), `${nameOf(x)}${x.by ? ` · ${x.by}` : ''}`);
  const here = (kind, now) => { const all = list(kind); const [near, far] = [all.filter((x) => covers(x, doc.region) || x.id === now), all.filter((x) => !covers(x, doc.region) && x.id !== now)]; return [near, far]; };
  const [near, far] = here('map', doc.map); const [hNear, hFar] = here('height', doc.height);
  const other = (kind, l) => (l.length ? [group(`far-${kind}`, 'globe', L('다른 나라 자료', 'For other countries'), Boolean(app.far[kind]), l.map((x) => twig(one(kind, x, false))))] : []);
  const over = (x) => `<div class="item"><label for="over-${esc(x.id)}" title="${esc(x.by ?? '')}">${icon(x.icon)}<span>${esc(nameOf(x))}</span></label>${lock(x)}<input type="checkbox" id="over-${esc(x.id)}" data-overlay="${x.id}" ${doc.overlays.includes(x.id) ? 'checked' : ''}></div>`;
  return tree(L('지도', 'Maps'), [
    root(app, 'map', 'map', L('바탕 지도', 'Base map'), plus('source-map', L('내 지도 더하기', 'Add a map of your own')), [...near.map((x) => twig(one('map', x, x.id === doc.map))), ...other('map', far)]),
    root(app, 'over', 'layers', L('겹쳐 보기', 'Over the map'), plus('source-overlay', L('겹칠 지도 더하기', 'Add an overlay')), list('overlay').filter((x) => covers(x, doc.region)).map((x) => twig(over(x)))),
    root(app, 'height', 'terrain', L('고도 자료', 'Heights'), plus('source-height', L('고도 서버 더하기', 'Add a height server')), [...hNear.map((x) => twig(one('height', x, x.id === doc.height))), ...other('height', hFar)]),
    root(app, 'files', 'import', L('내 고도 파일', 'My height files'), plus('import-heights', L('고도 파일 더하기', 'Add a height file')), rows(app.mineHeights.map((o, i) => row(`goown-${i}`, 'terrain', o.name, false, drop(`unown-${i}`), `${o.name} · ${num(o.nx)} × ${num(o.ny)}`)), 'GeoTIFF, HGT, ASC')),
  ]);
}
const finder = (app) => `<label class="search">${icon('search')}<input type="search" data-find value="${esc(app.asked ?? '')}" placeholder="${L('장소나 좌표, 그리고 Enter', 'Place or coordinates, then Enter')}" aria-label="${L('장소 찾기', 'Find a place')}" spellcheck="false"></label>`;
export const KINDS = { line: ['measure', '거리', 'Distance'], area: ['area', '면적', 'Area'], cut: ['profile', '단면', 'Section'], sight: ['viewshed', '보이는 범위', 'What is seen'] };
/** What was found, the favourites and the forty places; the small globe beside a name only flies there. */
function places(app) {
  app.shut ??= Object.fromEntries(GROUPS.slice(1).map((g) => [g[0], true]));
  const see = (id) => button(`see-${id}`, 'aerial', L('3D 없이 그곳만 보기', 'Only look there, without 3D'), { text: false, cls: 'bare' });
  const found = app.found ? [root(app, 'found', 'search', L('찾은 곳', 'Found'), button('unfind', 'close', L('지우기', 'Clear'), { text: false, cls: 'bare' }), rows(app.found.map((f, i) => row(`found-${i}`, 'spot', f.name, false, '', `${f.name}${f.more ? `, ${f.more}` : ''}`) + (f.more ? `<small class="more">${esc(f.more)}</small>` : '')), app.finding ? L('찾는 중…', 'Looking…') : L('찾지 못했습니다.', 'Nothing was found.')))] : [];
  const here = (e) => app.doc.picked && app.doc.region.lon === e.lon && app.doc.region.lat === e.lat;
  const list = GROUPS.map(([id, g, ko, en, l]) => group(`kinds-${id}`, g, L(ko, en), !app.shut[id], l.map((e) => twig(row(`visit-${e.id}`, 'make3d', nameOf(e), here(e), see(e.id), `${nameOf(e)} · ${L(e.k, e.e)}`)))));
  return tree(L('장소', 'Places'), [...found,
    root(app, 'kept', 'kept', L('즐겨찾기', 'Favourites'), button('favour', 'plus', L('지금 영역을 즐겨찾기에', 'Keep the area as a favourite'), { text: false, cls: 'bare', off: !app.doc.picked }), rows(app.s.favourites.map((f, i) => row(`favourite-${i}`, 'make3d', f.name, false, drop(`unfavour-${i}`), `${f.name} · ${num(f.w / 1000, 1)} × ${num(f.h / 1000, 1)} km`)), L('아직 없습니다.', 'None yet.'))),
    root(app, 'ready', 'globe', L('준비된 위치', 'Ready places'), count(GROUPS.reduce((n, g) => n + g[4].length, 0)), list),
  ]);
}
/** Marks, measures, tracks and views. */
function mine(app) {
  const { doc } = app;
  const on = (kind, id) => app.sel?.kind === kind && app.sel.id === id;
  const none = L('아직 없습니다.', 'None yet.');
  return tree(L('내 표시', 'Mine'), [
    root(app, 'marks', 'mark', L('표식', 'Marks'), plus('tool-mark', L('표식 꽂기', 'Place a mark')), rows(doc.marks.map((m) => row(`pick-mark-${m.id}`, 'mark', m.name, on('mark', m.id), drop(`drop-mark-${m.id}`))), none)),
    root(app, 'shapes', 'measure', L('잰 것', 'Measured'), plus('tool-line', L('거리 재기', 'Measure a distance')), rows(doc.shapes.map((m) => row(`pick-shape-${m.id}`, KINDS[m.kind][0], m.name, on('shape', m.id), drop(`drop-shape-${m.id}`))), none)),
    root(app, 'ways', 'route', L('경로 파일', 'Tracks'), plus('import-ways', L('GPX, KML, GeoJSON 열기', 'Open GPX, KML or GeoJSON')), rows(doc.ways.map((m) => row(`pick-way-${m.id}`, 'route', m.name, on('way', m.id), drop(`drop-way-${m.id}`))), 'GPX, KML, GeoJSON')),
    root(app, 'views', 'camera', L('3D 장면', '3D views'), plus('keepview', L('지금 장면 담아 두기', 'Keep this view')), rows(doc.views.map((m) => row(`goview-${m.id}`, 'camera', m.name, false, drop(`drop-view-${m.id}`))), none)),
  ]);
}

// ───────────── right: properties

const COLORS = ['#e0362c', '#e8820c', '#2f8f4a', '#1a8fc4', '#5560d8', '#c9437f'];
export function right(app) {
  const box = $('#right');
  if (!app.s.right) { box.innerHTML = strip(app, 'right', [['panel-right', 'globals', L('속성', 'Properties')]]); return; }
  const at = $('.scroll', box)?.scrollTop ?? 0;
  box.innerHTML = `<header class="tabs"><b>${icon('globals')}<span>${L('속성', 'Properties')}</span></b><span class="grow"></span>${fold(app, 'right')}</header><div class="scroll">${chosen(app)}${nation(app)}${place(app)}${app.doc.picked ? looks(app) + facts(app) : ''}</div>`;
  $('.scroll', box).scrollTop = at;
}
function chosen(app) {
  const it = app.chosen();
  if (it) {
    const { kind } = app.sel;
    const r = app.results[it.id];
    const more = kind === 'mark' ? `${fact('coord', L('좌표', 'Place'), spot(it.lon, it.lat))}${it.z !== undefined ? fact('height', L('높이', 'Height'), height(it.z)) : ''}` : r ? app.factsOf(it, r).map(([g, k, v]) => fact(g, k, v)).join('') : '';
    const own = it.kind === 'sight' ? field('person', L('눈높이', 'Eye above ground'), `<input type="number" data-item="eye" value="${it.eye}" min="0" max="500" step="0.1" data-unit="m" aria-label="${L('눈높이', 'Eye above ground')}">`) + field('size', L('거리 한계', 'As far as'), `<input type="number" data-item="reach" value="${it.reach}" min="0.1" max="200" step="1" data-unit="km" aria-label="${L('거리 한계', 'As far as')}">`) : it.kind === 'area' ? field('volume', L('기준 높이', 'Level'), `<input type="number" data-item="level" value="${Math.round((it.level ?? r?.level ?? 0) * 10) / 10}" min="-12000" max="9000" step="1" data-unit="m" aria-label="${L('기준 높이', 'Level')}">`, L('이 높이보다 위는 깎는 양, 아래는 채우는 양', 'Above it is cut, below it is fill')) : '';
    return `${title(kind === 'mark' ? 'mark' : kind === 'way' ? 'route' : KINDS[it.kind][0], L('고른 것', 'Chosen'), button('unpick', 'close', L('선택 풀기', 'Let go'), { text: false, cls: 'bare' }))}${field('name', L('이름', 'Name'), `<input data-item="name" value="${esc(it.name)}" aria-label="${L('이름', 'Name')}" spellcheck="false">`)}<div class="field">${icon('palette')}<span>${L('색', 'Colour')}</span><span class="dots" role="group" aria-label="${L('색', 'Colour')}">${COLORS.map((c) => `<button type="button" class="${c === it.color ? 'on' : ''}" data-color="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${c === it.color}"></button>`).join('')}</span></div>${own}${more}`;
  }
  const p = app.spot;
  if (!p) return '';
  const t = p.town;
  return `${title('spot', L('이 지점', 'This point'), button('unspot', 'close', L('닫기', 'Close'), { text: false, cls: 'bare' }))}${fact('coord', L('좌표', 'Place'), spot(p.lon, p.lat, 3))}${app.country && !['globe', 'map'].includes(app.view) ? fact('sheet', L('나라', 'Country'), esc(nameOf(app.country))) : ''}${t ? fact('address', L('가까운 도시', 'Nearest town'), `${esc(nameOf(t))}${t.away > 1000 ? ` · ${length(t.away, 0)}` : ''}`) : ''}${p.z === undefined ? '' : `${fact('height', L('높이', 'Height'), height(p.z))}${fact('slope', L('경사', 'Slope'), `${num(p.slope, 1)}°`)}${fact('compass', L('비탈 방향', 'Faces'), p.slope < 1 ? L('평지', 'Level') : `${wind(p.aspect)} ${num(p.aspect)}°`)}${p.house ? fact('city', L('건물 높이', 'Building'), height(p.house)) : ''}${p.sun ? fact('sun', L('지금 햇빛', 'Sun now'), p.sun) : ''}`}<div class="stack">${button('here', 'make3d', L('이 둘레를 3D로', 'The land around it in 3D'))}</div>`;
}
/** How many people, in the words of the language. */
const people = (n) => (lang() === 'ko' ? (n >= 1e8 ? `${num(n / 1e8, 2)}억 명` : n >= 1e4 ? `${num(n / 1e4, n < 1e6 ? 1 : 0)}만 명` : `${num(n)}명`) : n >= 1e6 ? `${num(n / 1e6, 1)} million` : num(n));
const money = (m) => (lang() === 'ko' ? (m >= 1e6 ? `${num(m / 1e6, 2)}조 달러` : `${num(m / 100)}억 달러`) : m >= 1e6 ? `$${num(m / 1e6, 2)} trillion` : `$${num(m / 1000, 1)} billion`);
const PARTS = { Asia: '아시아', Europe: '유럽', Africa: '아프리카', 'North America': '북아메리카', 'South America': '남아메리카', Oceania: '오세아니아', Antarctica: '남극' };
/** The country that was clicked. */
function nation(app) {
  const c = app.country;
  // Beside the 3D view there is room for its name only: see “this point”.
  if (!c || app.chosen() || !['globe', 'map'].includes(app.view)) return '';
  const top = c.capital;
  return `${title('sheet', esc(nameOf(c)), button('nation-close', 'close', L('닫기', 'Close'), { text: false, cls: 'bare' }))}${top ? fact('city', L('수도', 'Capital'), esc(nameOf(top))) : ''}${fact('globe', L('대륙', 'Continent'), lang() === 'ko' ? PARTS[c.continent] ?? esc(c.continent) : esc(c.continent))}
    ${c.pop > 0 ? fact('person', L(`인구 (${c.popYear}년)`, `People (${c.popYear})`), people(c.pop)) : ''}${c.gdp > 0 ? fact('bars', L(`총생산 (${c.gdpYear}년)`, `GDP (${c.gdpYear})`), money(c.gdp)) : ''}${fact('area', L('넓이', 'Area'), c.area > 1e9 && app.s.units !== 'ft' ? `${num(c.area / 1e6)} km²` : area(c.area))}${c.pop > 0 ? fact('grid', L('인구 밀도', 'Density'), `${num(c.pop / (c.area / 1e6), 1)} /km²`) : ''}
    <div class="stack">${button('nation', 'fit', L('나라 전체 보기', 'See the whole country'))}${top ? button('capital', 'city', L('수도로 날아가기', 'Fly to the capital')) : ''}</div>`;
}
function place(app) {
  if (!app.doc.picked) return `${title('newarea', L('3D로 볼 영역', 'Area for 3D'))}<p class="empty">${L('지구본이나 지도에서 끌어서 고르면 그곳이 3D로 나옵니다.', 'Drag over the globe or the map: what you choose is shown in 3D.')}</p><div class="stack">${button('tool-area-new', 'newarea', L('영역 고르기', 'Choose the area'), { cls: 'primary' })}${button('area-fit', 'fit', L('보이는 곳의 가운데를 3D로', 'The middle of the view in 3D'))}</div>`;
  const { region: r } = app.doc; const km = (v) => Math.round(v / 10) / 100;
  return `${title('newarea', L('영역', 'Area'), button('area-fit', 'fit', L('지금 보이는 지도를 영역으로', 'Take what the map shows'), { text: false, cls: 'bare' }))}${field('name', L('이름', 'Name'), `<input data-doc="name" value="${esc(app.doc.name)}" aria-label="${L('이름', 'Name')}" spellcheck="false">`)}
    ${field('globe', L('위도', 'Latitude'), number('region.lat', r.lat.toFixed(5), -84, 84, 0.01, '°', L('위도', 'Latitude')))}${field('degrees', L('경도', 'Longitude'), number('region.lon', r.lon.toFixed(5), -180, 180, 0.01, '°', L('경도', 'Longitude')))}
    ${field('width', L('가로', 'Width'), number('region.w', km(r.w), 0.2, 1000, 1, 'km', L('가로', 'Width')))}${field('depth', L('세로', 'Height'), number('region.h', km(r.h), 0.2, 1000, 1, 'km', L('세로', 'Height')))}
    ${field('mountain', L('정밀도', 'Detail'), `<select data-setting="detail" aria-label="${L('정밀도', 'Detail')}">${DETAILS.map(([id, a, b]) => `<option value="${id}" ${id === app.s.detail ? 'selected' : ''}>${L(a, b)}</option>`).join('')}</select>`)}
    <div class="stack">${button('make', 'make3d', app.stale ? L('3D 만들기', 'Make it 3D') : L('3D 다시 만들기', 'Make it again'), { cls: app.stale ? 'primary' : '' })}</div>`;
}
function looks(app) {
  const o = app.doc.look;
  const lift = app.scene?.land ? app.scene.land : { min: 0, max: 1000, step: 100 };
  return `${title('modes', L('3D 모양', 'Look in 3D'), button('look-usual', 'reset', L('처음 모양으로', 'As at first'), { text: false, cls: 'bare' }))}${field('map', L('겉모습', 'Surface'), select('look.mode', o.mode, LOOK.map(([id, , ko, en]) => [id, L(ko, en)]), L('겉모습', 'Surface')))}
    ${field('exaggerate', L('높이 배율', 'Heights times'), number('look.up', o.up, 0.5, 10, 0.5, '×', L('높이 배율', 'Heights times')))}${field('shade', L('음영 세기', 'Shading'), number('look.shade', o.shade, 0, 150, 10, '%', L('음영 세기', 'Shading')))}${field('haze', L('안개', 'Haze'), number('look.haze', o.haze, 0, 100, 5, '%', L('안개', 'Haze')))}
    ${yes('look.shadows', o.shadows, 'shadow', L('그림자', 'Shadows'))}${yes('look.town', o.town, 'city', L('건물', 'Buildings'))}${o.town ? yes('look.skin', o.skin, 'facade', L('건물 겉면', 'Walls and roofs')) : ''}${yes('look.things', o.things, 'tree', L('나무와 다리', 'Trees and bridges'))}${yes('look.names', o.names, 'text', L('지명', 'Names'))}${yes('look.contours', o.contours, 'contour', L('등고선', 'Contours'))}
    ${o.contours ? field('height', L('등고선 간격', 'Contours every'), number('look.step', o.step || lift.step, 1, 1000, 5, 'm', L('등고선 간격', 'Contours every'))) : ''}
    ${yes('look.water', o.water, 'water', L('물 채우기', 'Fill with water'))}${o.water ? field('flood', L('물 높이', 'Water level'), number('look.level', o.level, -500, 9000, 1, 'm', L('물 높이', 'Water level'))) : ''}
    ${yes('look.grid', o.grid, 'fivegrid', L('거리 격자', 'Grid'))}${yes('look.edges', o.edges, 'edges', L('둘레 눈금', 'Scale along the edges'))}${yes('look.block', o.block, 'block', L('땅속 단면', 'Cut sides'))}${yes('look.sky', o.sky, 'skyline', L('하늘', 'Sky'))}${yes('look.compass', o.compass, 'north', L('나침반', 'Compass'))}`;
}
function facts(app) {
  const l = app.scene?.land;
  if (!l || app.stale) return '';
  return `${title('info', L('지형', 'The land'))}${fact('up', L('가장 높은 곳', 'Highest'), height(l.max))}${fact('down', L('가장 낮은 곳', 'Lowest'), height(l.min))}${fact('swap', L('높이 차', 'Difference'), height(l.max - l.min))}${fact('floor', L('넓이', 'Area'), area(l.w * l.h))}${fact('grid', L('점 간격', 'Points every'), length(l.cell?.[0] ?? l.cell ?? l.w / (l.nx - 1), 1))}${app.scene.houses ? fact('storeys', L('건물 수', 'Buildings'), num(app.scene.houses)) : ''}`;
}
