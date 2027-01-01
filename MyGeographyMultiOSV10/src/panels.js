// The panels around the views: their titles with a red button that folds them, the bars between
// them that change their size, the maps and places on the left and the properties on the right.
import { L, nameOf, num, length, height, area, spot, wind } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button } from './ui.js';
import { LOOK, DETAILS } from './tools.js';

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
const row = (act, g, label, on, extra = '', tip = label) => `<div class="item ${on ? 'on' : ''}"><button type="button" data-act="${esc(act)}" title="${esc(tip)}">${icon(g)}<span>${esc(label)}</span></button>${extra}</div>`;
const drop = (act, words = L('지우기', 'Delete')) => button(act, 'trash', words, { text: false, cls: 'bare' });
const empty = (t) => `<p class="empty">${t}</p>`;
const field = (g, label, inside, tip = label) => `<label class="field" title="${esc(tip)}">${icon(g)}<span>${label}</span>${inside}</label>`;
const number = (key, v, min, max, step, unit, label) => `<input type="number" data-doc="${key}" value="${v}" min="${min}" max="${max}" step="${step}" data-unit="${unit}" aria-label="${esc(label)}">`;
const yes = (key, v, g, label) => `<label class="check">${icon(g)}<span>${label}</span><input type="checkbox" class="switch" data-doc="${key}" ${v ? 'checked' : ''}></label>`;
const select = (key, v, list, label) => `<select data-doc="${key}" aria-label="${esc(label)}">${list.map(([id, t]) => `<option value="${esc(id)}" ${String(id) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const fact = (g, label, v) => `<div class="field fact">${icon(g)}<span>${label}</span><b>${v}</b></div>`;

// ───────────── left: maps and places

const LEFT = [['maps', 'map', '지도', 'Maps'], ['places', 'mark', '장소', 'Places']];
export function left(app) {
  const box = $('#left');
  if (!app.s.left) { box.innerHTML = strip(app, 'left', LEFT.map(([id, g, k, e]) => [`tab-${id}`, g, L(k, e)])); return; }
  const at = app.shownLeft === app.left ? $('.scroll', box)?.scrollTop ?? 0 : 0;
  box.innerHTML = `<header class="tabs">${LEFT.map(([id, g, k, e]) => `<button type="button" class="${id === app.left ? 'on' : ''}" data-act="tab-${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}<span class="grow"></span>${fold(app, 'left')}</header>${app.left === 'places' ? finder(app) : ''}<div class="scroll">${app.left === 'places' ? places(app) : maps(app)}</div>`;
  app.shownLeft = app.left;
  $('.scroll', box).scrollTop = at;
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
  const other = (kind, l) => (l.length ? `<button type="button" class="fold ${app.far[kind] ? 'on' : ''}" data-act="far-${kind}">${icon('globe')}<b>${L('다른 나라 자료', 'For other countries')}</b><small>${l.length}</small></button>${app.far[kind] ? l.map((x) => one(kind, x, false)).join('') : ''}` : '');
  return `${title('map', L('바탕 지도', 'Base map'), plus('source-map', L('내 지도 더하기', 'Add a map of your own')))}${near.map((x) => one('map', x, x.id === doc.map)).join('')}${other('map', far)}
    ${title('layers', L('겹쳐 보기', 'Over the map'), plus('source-overlay', L('겹칠 지도 더하기', 'Add an overlay')))}${list('overlay').filter((x) => covers(x, doc.region)).map((x) => `<div class="item"><label for="over-${esc(x.id)}" title="${esc(x.by ?? '')}">${icon(x.icon)}<span>${esc(nameOf(x))}</span></label>${lock(x)}<input type="checkbox" id="over-${esc(x.id)}" data-overlay="${x.id}" ${doc.overlays.includes(x.id) ? 'checked' : ''}></div>`).join('')}
    ${title('terrain', L('고도 자료', 'Heights'), plus('source-height', L('고도 서버 더하기', 'Add a height server')))}${hNear.map((x) => one('height', x, x.id === doc.height)).join('')}${other('height', hFar)}
    ${title('import', L('내 고도 파일', 'My height files'), plus('import-heights', L('고도 파일 더하기', 'Add a height file')))}${app.mineHeights.map((o, i) => row(`goown-${i}`, 'terrain', o.name, false, drop(`unown-${i}`), `${o.name} · ${num(o.nx)} × ${num(o.ny)}`)).join('') || empty('GeoTIFF, HGT, ASC')}`;
}
const finder = (app) => `<label class="search">${icon('search')}<input type="search" data-find value="${esc(app.asked ?? '')}" placeholder="${L('장소나 좌표, 그리고 Enter', 'Place or coordinates, then Enter')}" aria-label="${L('장소 찾기', 'Find a place')}" spellcheck="false"></label>`;
export const KINDS = { line: ['measure', '거리', 'Distance'], area: ['area', '면적', 'Area'], cut: ['profile', '단면', 'Section'], sight: ['viewshed', '보이는 범위', 'What is seen'] };
export const SHAPES = { box: ['네모', 'Box'], round: ['원', 'Round'], hexagon: ['육각', 'Hexagon'], octagon: ['팔각', 'Octagon'], triangle: ['세모', 'Triangle'], l: ['ㄱ자', 'L shape'], u: ['ㄷ자', 'U shape'], cross: ['십자', 'Cross'], ring: ['고리', 'Ring'] };
export const RELIEF = { hill: ['언덕', 'Hill'], cone: ['뾰족한 산', 'Cone'], crater: ['화산 분화구', 'Crater'], ridge: ['능선', 'Ridge'], plateau: ['대지', 'Plateau'], basin: ['웅덩이', 'Basin'], level: ['평평하게', 'Made level'] };
const MOST = 40;
function places(app) {
  const { doc } = app;
  const on = (kind, id) => app.sel?.kind === kind && app.sel.id === id;
  const found = app.found ? `${title('search', L('찾은 곳', 'Found'), button('unfind', 'close', L('지우기', 'Clear'), { text: false, cls: 'bare' }))}${app.found.map((f, i) => row(`found-${i}`, 'spot', f.name, false, '', `${f.name}${f.more ? `, ${f.more}` : ''}`) + (f.more ? `<small class="more">${esc(f.more)}</small>` : '')).join('') || empty(app.finding ? L('찾는 중…', 'Looking…') : L('찾지 못했습니다.', 'Nothing was found.'))}` : '';
  return `${found}${title('mark', L('표식', 'Marks'), plus('tool-mark', L('표식 꽂기', 'Place a mark')))}${doc.marks.map((m) => row(`pick-mark-${m.id}`, 'mark', m.name, on('mark', m.id), drop(`drop-mark-${m.id}`))).join('') || empty(L('아직 없습니다.', 'None yet.'))}
    ${title('measure', L('잰 것', 'Measured'), plus('tool-line', L('거리 재기', 'Measure a distance')))}${doc.shapes.map((m) => row(`pick-shape-${m.id}`, KINDS[m.kind][0], m.name, on('shape', m.id), drop(`drop-shape-${m.id}`))).join('') || empty(L('아직 없습니다.', 'None yet.'))}
    ${title('route', L('경로 파일', 'Tracks'), plus('import-ways', L('GPX, KML, GeoJSON 열기', 'Open GPX, KML or GeoJSON')))}${doc.ways.map((m) => row(`pick-way-${m.id}`, 'route', m.name, on('way', m.id), drop(`drop-way-${m.id}`))).join('') || empty('GPX, KML, GeoJSON')}
    ${title('city', L('세운 건물', 'Put up'), plus('raise-building', L('건물 세우기: 고른 지점이나 영역 가운데에', 'Put up a building: at the chosen point or in the middle')))}${doc.buildings.slice(0, MOST).map((m) => row(`pick-building-${m.id}`, 'city', m.name || L('건물', 'Building'), on('building', m.id), drop(`drop-building-${m.id}`))).join('') || empty(L('아직 없습니다.', 'None yet.'))}${doc.buildings.length > MOST ? empty(L(`그리고 ${doc.buildings.length - MOST}개 더. 지도에서 눌러 고르세요.`, `And ${doc.buildings.length - MOST} more: click them on the map.`)) : ''}
    ${title('mountain', L('빚은 땅', 'Shaped land'), plus('raise-relief', L('언덕 만들기: 고른 지점이나 영역 가운데에', 'Raise a hill: at the chosen point or in the middle')))}${doc.relief.map((m) => row(`pick-relief-${m.id}`, 'mountain', m.name || L(...RELIEF[m.kind]), on('relief', m.id), drop(`drop-relief-${m.id}`))).join('') || empty(L('아직 없습니다.', 'None yet.'))}
    ${title('camera', L('3D 장면', '3D views'), plus('keepview', L('지금 장면 담아 두기', 'Keep this view')))}${doc.views.map((m) => row(`goview-${m.id}`, 'camera', m.name, false, drop(`drop-view-${m.id}`))).join('') || empty(L('아직 없습니다.', 'None yet.'))}`;
}

// ───────────── right: properties

const COLORS = ['#e0362c', '#e8820c', '#2f8f4a', '#1a8fc4', '#5560d8', '#c9437f'];
export function right(app) {
  const box = $('#right');
  if (!app.s.right) { box.innerHTML = strip(app, 'right', [['panel-right', 'globals', L('속성', 'Properties')]]); return; }
  const at = $('.scroll', box)?.scrollTop ?? 0;
  box.innerHTML = `<header class="tabs"><b>${icon('globals')}<span>${L('속성', 'Properties')}</span></b><span class="grow"></span>${fold(app, 'right')}</header><div class="scroll">${chosen(app)}${place(app)}${looks(app)}${facts(app)}</div>`;
  $('.scroll', box).scrollTop = at;
}
/** A building or a piece of shaped land. */
function raised(app, it, kind) {
  const n = (g, key, min, max, step, unit, ko, en) => field(g, L(ko, en), `<input type="number" data-item="${key}" value="${Math.round(it[key] * 100) / 100}" min="${min}" max="${max}" step="${step}" data-unit="${unit}" aria-label="${L(ko, en)}">`);
  const pick = (key, list, ko, en, g) => field(g, L(ko, en), `<select data-item="${key}" aria-label="${L(ko, en)}">${Object.entries(list).map(([id, w]) => `<option value="${id}" ${id === it[key] ? 'selected' : ''}>${L(...w)}</option>`).join('')}</select>`);
  const head = `${title(kind === 'building' ? 'city' : 'mountain', L('고른 것', 'Chosen'), button('unpick', 'close', L('선택 풀기', 'Let go'), { text: false, cls: 'bare' }))}${field('name', L('이름', 'Name'), `<input data-item="name" value="${esc(it.name)}" aria-label="${L('이름', 'Name')}" spellcheck="false">`)}`;
  const where = n('globe', 'lat', -84, 84, 0.0001, '°', '위도', 'Latitude') + n('degrees', 'lon', -180, 180, 0.0001, '°', '경도', 'Longitude');
  if (kind === 'building') return `${head}${pick('shape', SHAPES, '모양', 'Shape', 'form')}${field('palette', L('색', 'Colour'), `<input type="color" data-item="color" value="${it.color}" aria-label="${L('색', 'Colour')}">`)}${n('height', 'h', 1, 2000, 5, 'm', '높이', 'Height')}${n('width', 'w', 2, 3000, 5, 'm', '가로', 'Width')}${n('depth', 'd', 2, 3000, 5, 'm', '세로', 'Depth')}${n('offsetz', 'from', 0, 2000, 5, 'm', '바닥 높이', 'Base')}${n('turnby', 'turn', -360, 360, 5, '°', '방향', 'Turned')}${n('mass', 'taper', 0.02, 1.6, 0.1, '×', '위쪽 크기', 'Top size')}${where}`;
  return `${head}${pick('kind', RELIEF, '종류', 'Kind', 'form')}${n('height', 'h', 0, 9000, 10, 'm', '높이', 'Height')}${n('size', 'r', 10, 200000, 50, 'm', '반지름', 'Radius')}${n('length', 'length', 0, 400000, 100, 'm', '길이', 'Length')}${n('turnby', 'turn', -360, 360, 5, '°', '방향', 'Turned')}${n('wave', 'rough', 0, 1, 0.05, '', '거칠기', 'Roughness')}${where}`;
}
function chosen(app) {
  const it = app.chosen();
  if (it && ['building', 'relief'].includes(app.sel.kind)) return raised(app, it, app.sel.kind);
  if (it) {
    const { kind } = app.sel;
    const r = app.results[it.id];
    const more = kind === 'mark' ? `${fact('coord', L('좌표', 'Place'), spot(it.lon, it.lat))}${it.z !== undefined ? fact('height', L('높이', 'Height'), height(it.z)) : ''}` : r ? app.factsOf(it, r).map(([g, k, v]) => fact(g, k, v)).join('') : '';
    const own = it.kind === 'sight' ? field('person', L('눈높이', 'Eye above ground'), `<input type="number" data-item="eye" value="${it.eye}" min="0" max="500" step="0.1" data-unit="m" aria-label="${L('눈높이', 'Eye above ground')}">`) + field('size', L('거리 한계', 'As far as'), `<input type="number" data-item="reach" value="${it.reach}" min="0.1" max="200" step="1" data-unit="km" aria-label="${L('거리 한계', 'As far as')}">`) : it.kind === 'area' ? field('volume', L('기준 높이', 'Level'), `<input type="number" data-item="level" value="${Math.round((it.level ?? r?.level ?? 0) * 10) / 10}" min="-12000" max="9000" step="1" data-unit="m" aria-label="${L('기준 높이', 'Level')}">`, L('이 높이보다 위는 깎는 양, 아래는 채우는 양', 'Above it is cut, below it is fill')) : '';
    return `${title(kind === 'mark' ? 'mark' : kind === 'way' ? 'route' : KINDS[it.kind][0], L('고른 것', 'Chosen'), button('unpick', 'close', L('선택 풀기', 'Let go'), { text: false, cls: 'bare' }))}${field('name', L('이름', 'Name'), `<input data-item="name" value="${esc(it.name)}" aria-label="${L('이름', 'Name')}" spellcheck="false">`)}<div class="field">${icon('palette')}<span>${L('색', 'Colour')}</span><span class="dots" role="group" aria-label="${L('색', 'Colour')}">${COLORS.map((c) => `<button type="button" class="${c === it.color ? 'on' : ''}" data-color="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${c === it.color}"></button>`).join('')}</span></div>${own}${more}`;
  }
  const p = app.spot;
  if (!p) return '';
  return `${title('spot', L('이 지점', 'This point'), button('unspot', 'close', L('닫기', 'Close'), { text: false, cls: 'bare' }))}${fact('coord', L('좌표', 'Place'), spot(p.lon, p.lat))}${p.z === undefined ? '' : `${fact('height', L('높이', 'Height'), height(p.z))}${fact('slope', L('경사', 'Slope'), `${num(p.slope, 1)}°`)}${fact('compass', L('비탈 방향', 'Faces'), p.slope < 1 ? L('평지', 'Level') : `${wind(p.aspect)} ${num(p.aspect)}°`)}${p.house ? fact('city', L('건물 높이', 'Building'), height(p.house)) : ''}${p.sun ? fact('sun', L('지금 햇빛', 'Sun now'), p.sun) : ''}`}`;
}
function place(app) {
  const { region: r } = app.doc; const km = (v) => Math.round(v / 10) / 100;
  return `${title('newarea', L('영역', 'Area'), button('area-fit', 'fit', L('지금 보이는 지도를 영역으로', 'Take what the map shows'), { text: false, cls: 'bare' }))}${field('name', L('이름', 'Name'), `<input data-doc="name" value="${esc(app.doc.name)}" aria-label="${L('이름', 'Name')}" spellcheck="false">`)}
    ${field('globe', L('위도', 'Latitude'), number('region.lat', r.lat.toFixed(5), -84, 84, 0.01, '°', L('위도', 'Latitude')))}${field('degrees', L('경도', 'Longitude'), number('region.lon', r.lon.toFixed(5), -180, 180, 0.01, '°', L('경도', 'Longitude')))}
    ${field('width', L('가로', 'Width'), number('region.w', km(r.w), 0.2, 500, 1, 'km', L('가로', 'Width')))}${field('depth', L('세로', 'Height'), number('region.h', km(r.h), 0.2, 500, 1, 'km', L('세로', 'Height')))}
    ${field('terrain', L('땅', 'Ground'), select('ground', app.doc.ground, [['real', L('실제 고도', 'Real heights')], ['flat', L('평평한 땅', 'Level ground')], ['sea', L('바다', 'Open sea')]], L('땅', 'Ground')))}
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
