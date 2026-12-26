// The panels around the drawing: their titles with a red button that folds them, the bars between
// them that change their size, the project panel, the library and the properties.
import { ask, scene } from './engine.js';
import { L, nameOf, param, column } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button } from './ui.js';
import * as forms from './forms.js';

/** Smallest and usual sizes in pixels; `middle` is the share of the plan beside the 3D view, in percent. */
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
  // Neither the plan nor the 3D view becomes narrower than can be used.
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
  $('#plan').style.flexGrow = part; $('#three').style.flexGrow = 100 - part;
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
    const [x, y, from] = [e.clientX, e.clientY, $({ bottom: '#lower', middle: '#plan' }[p] ?? `#${p}`)[p === 'bottom' ? 'offsetHeight' : 'offsetWidth']];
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

// ───────────── project

const head = (app) => `<header class="tabs">${[['browser', 'table', '탐색기', 'Project'], ['library', 'asset', '라이브러리', 'Library']].map(([id, g, k, e]) => `<button type="button" class="${id === app.left ? 'on' : ''}" data-act="tab-${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}<span class="grow"></span>${fold(app, 'left')}</header>`;
/** The title of a section: a picture, words, how many, a button. */
const title = (g, words, more = '') => `<h3>${icon(g)}<span>${words}</span>${more}</h3>`;
const plus = (act, words) => button(act, 'plus', words, { text: false, cls: 'bare' });
const row = (act, g, label, on, extra = '') => `<div class="item ${on ? 'on' : ''}"><button type="button" data-act="${esc(act)}" title="${esc(label)}">${icon(g)}<span>${esc(label)}</span></button>${extra}</div>`;
const drop = (v) => button(`drop-${v.id}`, 'trash', L('지우기', 'Delete'), { text: false, cls: 'bare' });
/** Kept views of some kinds. */
function kept(app, kinds, g, words, add) {
  const list = app.state.views.filter((v) => kinds.some((k) => k[0] === v.kind));
  return `${title(g, words, plus(add, L('추가', 'Add')))}${list.map((v) => row(`saved-${v.id}`, kinds.find((k) => k[0] === v.kind)[1], v.kind === 'sheet' ? `${v.number} ${v.name}` : v.name, app.drawing.id === v.id, drop(v))).join('')}`;
}
/** A picture for every category. */
export const CATS = { wall: 'wall', curtain: 'curtain', skin: 'skin', door: 'door', window: 'window', opening: 'opening', skylight: 'skylight', dormer: 'dormer', floor: 'floor', ceiling: 'ceiling', roof: 'roof', stair: 'stair', ramp: 'ramp', railing: 'railing', shaft: 'shaft', room: 'room', divider: 'divider', area: 'area', column: 'column', beam: 'beam', brace: 'brace', joists: 'joists', truss: 'truss', foundation: 'foundation', strip: 'strip', mat: 'mat', rebar: 'rebar', fabric: 'fabric', joint: 'joint', load: 'load', duct: 'duct', pipe: 'pipe', tray: 'tray', conduit: 'conduit', inline: 'inline', wire: 'wire', asset: 'asset', mass: 'mass', form: 'form', site: 'site', terrain: 'terrain', lot: 'lot', parking: 'parking', letters: 'letters', mline: 'mline', decal: 'decal', image: 'image', note: 'text', solid: 'cube', grid: 'grid', scan: 'scan' };

export function project(app) {
  const d = app.drawing;
  const levels = [...app.state.levels].reverse();
  const cuts = app.state.views.filter((v) => v.kind === 'section');
  return `${title('plan', L('평면도', 'Floor plans'), plus('level-add', L('레벨 추가', 'Add a level')))}${levels.map((l) => row(`level-${l.id}`, 'plan', l.name, d.kind === 'plan' && l.id === app.level, `<input type="number" step="100" data-level="${l.id}" value="${l.z}" aria-label="${L('높이', 'Height')} ${esc(l.name)}">`)).join('')}${title('ceilingplan', L('천장도', 'Ceiling plans'))}${levels.filter((l) => l.z >= 0).map((l) => row(`ceilings-${l.id}`, 'ceilingplan', l.name, d.kind === 'ceiling' && l.id === app.level)).join('')}${title('elevation', L('입면도', 'Elevations'))}${[['south', '남측', 'South'], ['north', '북측', 'North'], ['east', '동측', 'East'], ['west', '서측', 'West']].map(([id, k, e]) => row(`elevation-${id}`, 'elevation', L(k, e), d.kind === 'elevation' && d.side === id)).join('')}${title('section', L('단면도', 'Sections'), plus('tool-section', L('단면 추가', 'Add a section')))}${cuts.map((v) => row(`section-${v.id}`, 'section', v.name, d.id === v.id, drop(v))).join('') || `<p class="empty">${L('‘단면’ 도구로 평면에 선을 그으세요.', 'Draw a line in the plan with the Section tool.')}</p>`}${kept(app, [['camera', 'camera']], 'camera', L('카메라 뷰', 'Camera views'), 'camera')}${kept(app, [['callout', 'callout'], ['draft', 'draft'], ['legend', 'legend']], 'draft', L('확대·상세·범례', 'Callouts, details, legends'), 'draft')}${kept(app, [['sheet', 'sheet']], 'sheet', L('시트', 'Sheets'), 'sheet')}${kept(app, [['script', 'script']], 'script', L('스크립트', 'Scripts'), 'script')}${title('eye', L('보이는 부재', 'Shown in 3D'))}${row('only', 'storeys', L('이 층만 보기', 'This level only'), app.onlyLevel)}${app.lib.categories.filter((c) => app.state.count[c.id]).map((c) => `<label class="check"><input type="checkbox" data-cat="${c.id}" ${app.hidden.has(c.id) ? '' : 'checked'}>${icon(CATS[c.id] ?? 'cube')}<span>${esc(nameOf(c))}</span><small>${app.state.count[c.id].toLocaleString()}</small></label>`).join('')}`;
}

// ───────────── library

const GROUP = { living: 'asset', bedroom: 'bed', kitchen: 'pot', dining: 'dining', bath: 'bath', office: 'desk', school: 'learn', medical: 'cross', shop: 'bag', light: 'lamp', decor: 'pictureframe', equip: 'fan', outdoor: 'tree', work: 'meeting', props: 'clip', computer: 'computer', serverroom: 'server', security: 'shield', kids: 'blocks', storage: 'drawers', accessories: 'vase', plants: 'leaf', appliances: 'washer', fixed: 'bricks', landscape: 'bench', sport: 'ball', cafe: 'cup', hotel: 'bell', worship: 'arch', stage: 'spotlight', factory: 'factory', traffic: 'car', laundry: 'broom', barrierfree: 'wheel' };
const PAGE = 48;
/** The kinds within a group: the last word of a name that several pieces share. */
function kinds(app, g, list) {
  const of = app.kinds ??= new Map();
  const k = `${g.id} ${document.documentElement.lang}`;
  if (!of.has(k)) {
    const n = new Map();
    for (const a of list) { const w = tail(a); if (/^[^\d]{2,}$/.test(w)) n.set(w, (n.get(w) ?? 0) + 1); }
    of.set(k, [...n].filter((x) => x[1] > 1).sort((a, b) => b[1] - a[1]).slice(0, 14));
  }
  return of.get(k);
}
const tail = (a) => nameOf(a).replace(/\s*[(（].*$/, '').replace(/[\s\d.×x*]+(인용|단|구|cm|mm|U|L)?$/i, '').trim().split(/\s+/).at(-1).toLowerCase();
const piece = (app, id, name, tip, canvas) => `<button type="button" draggable="true" class="piece ${app.tool === 'asset' && app.typeOf('asset') === id ? 'on' : ''}" data-piece="${esc(id)}" title="${esc(tip)}">${canvas}<span>${esc(name)}</span></button>`;
export function library(app) {
  const words = app.search.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (t) => words.every((w) => t.includes(w));
  const mine = app.state.components.filter((c) => fits(c.name.toLowerCase()));
  app.byGroup ??= Map.groupBy(app.lib.assets, (a) => a.group);
  let total = 0;
  const groups = app.lib.groups.map((g) => {
    const all = app.byGroup.get(g.id) ?? [];
    const found = words.length ? all.filter((a) => fits(`${a.ko} ${a.en} ${a.tags} ${g.ko} ${g.en}`.toLowerCase())) : all;
    if (!found.length) return '';
    total += found.length;
    const open = words.length ? !app.shut.has(g.id) : app.shelves.has(g.id);
    const kind = app.kindOf.get(g.id) ?? '';
    const list = kind && !words.length ? found.filter((a) => tail(a) === kind) : found;
    const most = app.more.get(g.id) ?? PAGE;
    return `<button type="button" class="fold ${open ? 'on' : ''}" data-shelf="${g.id}" aria-expanded="${open}">${icon(GROUP[g.id] ?? 'asset')}<b>${esc(nameOf(g))}</b><small>${found.length}</small></button>${!open ? '' : `${words.length ? '' : `<div class="kinds">${kinds(app, g, all).map(([w, n]) => `<button type="button" class="${w === kind ? 'on' : ''}" data-kind-of="${g.id}" data-word="${esc(w)}" title="${esc(w)} ${n}"><span>${esc(w.replace(/^(tv|led|ups|ac|pc|ev|mri|ct)(?=\P{L}|\p{Script=Hangul}|$)/iu, (x) => x.toUpperCase()).replace(/^[a-z]/, (x) => x.toUpperCase()))}</span><small>${n}</small></button>`).join('')}</div>`}<div class="pieces">${list.slice(0, most).map((a) => piece(app, a.id, nameOf(a), `${nameOf(a)}  ${a.size.map(Math.round).join(' × ')} mm`, `<canvas data-sketch="${a.id}" width="96" height="72"></canvas>`)).join('')}</div>${list.length > most ? `<button type="button" class="btn more" data-more-of="${g.id}">${icon('down')}<span>${L(`${list.length - most}개 더 보기`, `${list.length - most} more`)}</span></button>` : ''}`}`;
  }).join('');
  return `<label class="search">${icon('search')}<input type="search" data-search placeholder="${L(`${app.lib.assets.length.toLocaleString()}가지에서 찾기`, `Search ${app.lib.assets.length.toLocaleString()} pieces`)}" value="${esc(app.search)}"></label><div class="scroll">${title('component', L('내 부품', 'My components'), plus('component', L('부품 만들기', 'Make a component')))}${mine.length ? `<div class="pieces">${mine.map((c) => piece(app, c.id, c.name, c.name, `<canvas data-component="${esc(c.id)}" width="96" height="72"></canvas>`)).join('')}</div>` : ''}${title('drawers', L('분류', 'Categories'), `<small>${total.toLocaleString()}</small>`)}${groups || `<p class="empty">${L('찾는 것이 없습니다.', 'Nothing found.')}</p>`}</div>`;
}
/** Clicks on the shelves of the library. */
export function shelf(app, b) {
  const d = b.dataset;
  if (d.shelf) { const set = app.search.trim() ? app.shut : app.shelves; if (!set.delete(d.shelf)) set.add(d.shelf); }
  if (d.kindOf) { const same = app.kindOf.get(d.kindOf) === d.word; if (same) app.kindOf.delete(d.kindOf); else app.kindOf.set(d.kindOf, d.word); app.more.delete(d.kindOf); }
  if (d.moreOf) app.more.set(d.moreOf, (app.more.get(d.moreOf) ?? PAGE) + PAGE * 2);
  app.leftPanel();
}

export function left(app) {
  const box = $('#left');
  if (!app.s.left) { box.innerHTML = strip(app, 'left', [['tab-browser', 'table', L('탐색기', 'Project')], ['tab-library', 'asset', L('라이브러리', 'Library')]]); return; }
  const at = app.shownLeft === app.left ? $('.scroll', box)?.scrollTop ?? 0 : app.leftAt?.[app.left] ?? 0;
  if (app.shownLeft && app.shownLeft !== app.left) (app.leftAt ??= {})[app.shownLeft] = $('.scroll', box)?.scrollTop ?? 0;
  box.innerHTML = `${head(app)}${app.left === 'library' ? library(app) : `<div class="scroll">${project(app)}</div>`}`;
  app.shownLeft = app.left;
  $('.scroll', box).scrollTop = at;
  if (app.left === 'library') paint(app);
}

/** Pieces are drawn when they come into sight, a few at a time, and remembered. */
function paint(app) {
  app.sketches ??= new Map();
  app.eyes?.disconnect();
  const queue = [];
  const show = (c, id) => { const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); g.drawImage(app.sketches.get(id), 0, 0); };
  const make = (c) => {
    const id = c.dataset.sketch;
    if (!app.sketches.has(id)) { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; forms.paintTris(o, forms.sketchTris(app, scene({ id }, 'asset'))); app.sketches.set(id, o); }
    show(c, id);
  };
  let going = false;
  const work = () => { const from = performance.now(); while (queue.length && performance.now() - from < 10) { const c = queue.shift(); if (c.isConnected) make(c); } going = queue.length > 0; if (going) requestAnimationFrame(work); };
  app.eyes = new IntersectionObserver((l, o) => { for (const x of l) if (x.isIntersecting) { o.unobserve(x.target); queue.push(x.target); } if (queue.length && !going) { going = true; requestAnimationFrame(work); } }, { root: $('#left .scroll'), rootMargin: '120px' });
  for (const c of document.querySelectorAll('#left canvas[data-sketch]')) if (app.sketches.has(c.dataset.sketch)) show(c, c.dataset.sketch); else app.eyes.observe(c);
  for (const c of document.querySelectorAll('#left canvas[data-component]')) forms.paintTris(c, forms.sketchTris(app, scene({ component: app.state.components.find((x) => x.id === c.dataset.component) }, 'previewComponent')));
}

// ───────────── properties

/** A picture for every property. */
const ROW = { ty: 'types', name: 'name', number: 'number', client: 'person', address: 'address', author: 'pen', width: 'width', depth: 'depth', height: 'height', height2: 'height', thick: 'thick', sill: 'sill', at: 'length', offset: 'offsetz', offset2: 'offsetz', base: 'offsetz', curb: 'offsetz', slope: 'tilt', lean: 'tilt', fall: 'tilt', batter: 'tilt', rot: 'turnby', turn: 'turnby', dir: 'turnby', angle: 'angle', arc: 'arc', bulge: 'arc', shape: 'stylecard', style: 'stylecard', material: 'materials', flip: 'swap', mirror: 'mirror', exterior: 'bricks', glass: 'glasspane', railGlass: 'glasspane', open: 'stair', op: 'slidedoor', slide: 'slidedoor', keynote: 'keynote', mark: 'tag', phase: 'phases', gone: 'purge', option: 'options', workset: 'worksets', assembly: 'assembly', text: 'text', prefix: 'text', suffix: 'text', color: 'colours', case: 'combos', use: 'area', form: 'form', count: 'bars', rows: 'bars', cols: 'grid', sashes: 'window', leaves: 'door', panel: 'panels', row: 'layers', mullion: 'curtain', fin: 'curtain', overhang: 'eaves', cut: 'eaves', fascia: 'roof', gutter: 'roof', peak: 'roof', tread: 'stair', riser: 'stair', steps: 'stair', winder: 'stair', storeys: 'storeys', rail: 'railing', railHeight: 'railing', gap: 'railing', bar: 'rebar', tie: 'rebar', cover: 'layers', face: 'fabric', lap: 'fabric', sheetWidth: 'width', sheetLength: 'length', bolt: 'joint', end: 'joint', fx: 'force', fy: 'force', fz: 'force', load: 'weight', flow: 'flow', insul: 'layers', lining: 'layers', flex: 'conduit', module: 'grid', edge: 'mat', edgeWidth: 'width', off: 'offset', lock: 'lock', mode: 'measure', datum: 'coord', part: 'detail', to: 'viewref', size: 'size', scale: 'size', dx: 'width', dy: 'depth', top: 'up', flat: 'floor', step: 'grid', maxCoverage: 'ratios', maxRatio: 'ratios', accessible: 'wheel', rise: 'height', fire: 'shield', w: 'width', d: 'depth', h: 'height', '=length': 'length', '=area': 'area', '=volume': 'volume', '=cut': 'cutheight', '=fill': 'terrain' };
/** Puts its picture before every row, so that pictures, words and values stand in three columns. */
export function decorate(box) {
  for (const f of box.querySelectorAll('.field, .check')) {
    if (f.firstElementChild?.matches('svg')) continue;
    const c = f.querySelector('[data-key], [data-info]');
    f.insertAdjacentHTML('afterbegin', icon(ROW[f.dataset.fact ?? c?.dataset.key ?? c?.dataset.info] ?? 'params'));
  }
}
const fact = (k, words, v) => `<div class="field fact" data-fact="${k}"><span>${words}</span><b>${v}</b></div>`;

export function right(app) {
  const box = $('#right');
  const ids = [...app.selected];
  const got = ids.length ? ask('get', { ids: ids.slice(0, 200) }) : [];
  const e = got[0];
  const same = got.every((g) => g.elem.cat === e.elem.cat);
  const cat = e && app.lib.categories.find((c) => c.id === e.elem.cat);
  const name = !e ? L('프로젝트', 'Project') : same ? nameOf(cat) : L('여러 종류', 'Several kinds');
  const glyph = !e ? 'info' : CATS[e.elem.cat] ?? 'cube';
  if (!app.s.right) { box.innerHTML = strip(app, 'right', [['panel-right', glyph, name]]); return; }
  const key = ids.join();
  const at = app.shownRight === key ? $('.scroll', box)?.scrollTop ?? 0 : 0;
  app.shownRight = key;
  const top = `<header class="tabs"><b>${icon(glyph)}<span>${esc(name)}${got.length > 1 ? ` (${ids.length})` : e ? ` #${e.elem.id}` : ''}</span></b><span class="grow"></span>${fold(app, 'right')}</header>`;
  if (!e) {
    const i = app.state.info;
    box.innerHTML = `${top}<div class="scroll">${title('name', L('개요', 'Overview'))}<label class="field"><span>${L('이름', 'Name')}</span><input data-info="name" value="${esc(app.state.name)}"></label>${[['client', '건축주', 'Client'], ['address', '주소', 'Address'], ['author', '작성자', 'Author'], ['number', '도면 번호', 'Number']].map(([k, a, b]) => `<label class="field"><span>${L(a, b)}</span><input data-info="${k}" value="${esc(i[k] ?? '')}"></label>`).join('')}${title('params', L('기준', 'Settings of the project'))}<div class="stack acts">${button('units', 'units', L('단위·기준점·북쪽…', 'Units, base point, north…'))}${button('cutheight', 'cutheight', L('평면 자르는 높이…', 'Cut height of the plan…'))}${button('transfer', 'transfer', L('다른 건물의 기준 가져오기…', 'Standards of another building…'))}</div><p class="empty">${L('부재를 누르면 속성이 여기에 나옵니다.', 'Click an element to see its properties here.')}</p></div>`;
  } else {
    const values = same ? Object.keys(e.values).filter((k) => got.every((g) => k in g.values)) : [];
    const val = (k) => (got.every((g) => g.values[k] === e.values[k]) ? +e.values[k].toFixed(2) : '');
    const types = same ? app.typesOf(e.elem.cat, e.elem.ty) : [];
    const sum = (k, by, d) => (got.reduce((a, g) => a + (g[k] ?? 0), 0) / by).toFixed(d);
    const facts = `${e.length > 1 ? fact('=length', L('길이', 'Length'), `${sum('length', 1000, 2)} m`) : ''}${e.area > 1 ? fact('=area', L('면적', 'Area'), `${sum('area', 1e6, 2)} m²`) : ''}${e.volume > 1 ? fact('=volume', L('체적', 'Volume'), `${sum('volume', 1e9, 3)} m³`) : ''}${e.elem.cat === 'terrain' ? ((w) => fact('=cut', L('절토', 'Cut'), `${w[0].toFixed(1)} m³`) + fact('=fill', L('성토', 'Fill'), `${w[1].toFixed(1)} m³`))(ask('earthwork', { ids })) : ''}`;
    const sizes = values.map((k) => { const f = e.elem.p['=']?.[k]; return `<label class="field ${f ? 'tied' : ''}" ${f ? `title="${esc(f)}"` : ''}><span>${f ? '<i>ƒ</i> ' : ''}${esc(param(k))}</span><input type="number" step="any" data-key="${k}" value="${val(k)}" ${f ? 'readonly' : ''}></label>`; }).join('');
    const kind = `${types.length ? `<label class="field"><span>${L('유형', 'Type')}</span><select data-key="ty">${types.map((t) => `<option value="${esc(t.id)}" ${got.every((g) => g.elem.ty === t.id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` : ''}${e.elem.cat === 'room' ? ['name', 'number'].map((k) => `<label class="field"><span>${column(k)}</span><input data-key="${k}" value="${esc(e.elem.p[k] ?? '')}"></label>`).join('') : ''}`;
    const acts = [...forms.fitting(app, got), ['copy', 'copy', '복사', 'Copy'], ['up', 'up', '위층으로 복사', 'Copy to the level above'], ['array', 'array', '배열…', 'Array…'], ['rotate', 'rotate', '90° 돌리기', 'Turn 90°'], ['mirror', 'mirror', '좌우 대칭 복사', 'Mirrored copy'], ['delete', 'trash', '지우기', 'Delete']];
    const part = (g, words, html) => (html ? title(g, words) + html : '');
    box.innerHTML = `${top}<div class="scroll">${part('types', L('유형', 'Type'), kind)}${part('measure', L('크기', 'Sizes'), sizes)}${part('params', L('속성', 'Properties'), forms.extras(app, got, same))}${part('bars', L('값', 'Amounts'), facts)}${title('wand', L('명령', 'Commands'))}<div class="stack acts">${acts.map(([a, g, k, x]) => button(a, g, L(k, x))).join('')}</div></div>`;
  }
  decorate(box);
  $('.scroll', box).scrollTop = at;
}
