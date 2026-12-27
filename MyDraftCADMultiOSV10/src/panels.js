// The panels around the drawing: their titles with a red button that folds them, the bars between
// them, the layers, the blocks, the library of parts, the properties and the command line.
import { ask, text } from './engine.js';
import { L, kindName, lang, lineName, nameOf } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button } from './ui.js';
import { mark, tile, toolbox } from './toolbox.js';
import * as talk from './ai/talk.js';

/** The kinds of tools: group, icon, words. */
export const GROUPS = [['line', 'tool:line', '선', 'Lines'], ['circle', 'tool:circle', '원', 'Circles'], ['curve', 'tool:arc_3p', '호·곡선', 'Curves'], ['ellipse', 'tool:ellipse', '타원', 'Ellipses'], ['poly', 'tool:polyline', '폴리라인', 'Polylines'], ['draw', 'tool:text', '글·해치', 'Text, hatch'], ['dim', 'tool:dim_h', '치수', 'Dimensions'], ['modify', 'tool:move', '수정', 'Modify'], ['block', 'tool:block_make', '블록', 'Blocks'], ['info', 'tool:info_distance', '재기', 'Measure']];

/** Smallest and usual sizes in pixels. */
export const SIZES = { left: { key: 'leftWide', least: 270, usual: 290 }, right: { key: 'rightWide', least: 270, usual: 290 }, bottom: { key: 'tall', least: 90, usual: 150 } };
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
export const strip = (app, p, tabs) => `<div class="strip">${fold(app, p)}${tabs.map(([act, g, t]) => `<button type="button" data-act="${act}" title="${esc(t)}">${icon(g)}<span>${esc(t)}</span></button>`).join('')}</div>`;

function limit(app, p, v) {
  const { least } = SIZES[p];
  const most = p === 'bottom' ? innerHeight * 0.6 : innerWidth - 400 - (p === 'left' ? (app.s.right ? app.s.rightWide : 36) : (app.s.left ? app.s.leftWide : 36));
  return Math.round(Math.max(least, Math.min(most, v)));
}
export function arrange(app) {
  const { s } = app;
  for (const [p, id] of [['left', 'left'], ['right', 'right'], ['bottom', 'lower']]) {
    const box = $(`#${id}`);
    const was = box.classList.contains('folded');
    box.classList.toggle('folded', !s[p]);
    if (was === s[p] && app.ready) ({ left: () => left(app), right: () => right(app), bottom: () => lower(app) })[p]();
    const z = limit(app, p, s[SIZES[p].key] ?? SIZES[p].usual);
    box.style[p === 'bottom' ? 'height' : 'width'] = s[p] ? `${z}px` : '';
    const bar = $(`.splitter[data-split=${p}]`);
    bar.hidden = !s[p];
    bar.setAttribute('aria-valuenow', z);
  }
  $('#sides').hidden = app.view === 'start';
  const now = ['left', 'bottom', 'right'].map((p) => Boolean(s[p])).join();
  if ($('#sides').dataset.now !== now) { $('#sides').dataset.now = now; $('#sides').innerHTML = sides(app); }
  document.documentElement.style.setProperty('--beside', `${app.view === 'start' ? 0 : s.right ? limit(app, 'right', s.rightWide) : 36}px`);
}
export const splitter = (p) => `<div class="splitter ${p === 'bottom' ? 'flat' : ''}" data-split="${p}" role="separator" tabindex="0" aria-orientation="${p === 'bottom' ? 'horizontal' : 'vertical'}" title="${L('끌어서 크기 바꾸기, 두 번 눌러 처음 크기로', 'Drag to change the size, double-click for the usual one')}"></div>`;
export function wire(app) {
  const put = (p, v) => { app.s[SIZES[p].key] = limit(app, p, v); arrange(app); };
  const end = () => app.keep({});
  document.addEventListener('pointerdown', (e) => {
    const bar = e.target.closest?.('.splitter');
    if (!bar || e.button) return;
    e.preventDefault();
    const p = bar.dataset.split;
    const [x, y, from] = [e.clientX, e.clientY, $(p === 'bottom' ? '#lower' : `#${p}`)[p === 'bottom' ? 'offsetHeight' : 'offsetWidth']];
    try { bar.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ }
    bar.classList.add('on');
    bar.onpointermove = (m) => put(p, from + (p === 'left' ? m.clientX - x : p === 'right' ? x - m.clientX : y - m.clientY));
    bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; bar.classList.remove('on'); end(); };
  });
  document.addEventListener('dblclick', (e) => { const bar = e.target.closest?.('.splitter'); if (bar) { put(bar.dataset.split, SIZES[bar.dataset.split].usual); end(); } });
  document.addEventListener('keydown', (e) => {
    const p = e.target.dataset?.split;
    const by = p && { left: { ArrowLeft: -16, ArrowRight: 16 }, right: { ArrowLeft: 16, ArrowRight: -16 }, bottom: { ArrowUp: 16, ArrowDown: -16 } }[p][e.key];
    if (by) { e.preventDefault(); e.stopPropagation(); put(p, app.s[SIZES[p].key] + by); end(); }
  }, true);
  const root = $('#app');
  root.addEventListener('input', (e) => {
    const d = e.target.dataset;
    if ('filter' in d) { app.filter[d.filter] = e.target.value; sift(d.filter, e.target.value); }
  });
  root.addEventListener('change', (e) => { const t = e.target; if (t.dataset.prop) change(app, t); else if (t.dataset.entity) shape(app, t); else if ('frame' in t.dataset) app.do(() => ask('frame', { use: t.value })); else if (t.dataset.doc) app.do(() => ask('set_doc', { [t.dataset.doc]: t.value })); });
  root.addEventListener('dblclick', (e) => {
    const l = e.target.closest('[data-layer]');
    const b = e.target.closest('[data-block]');
    if (e.target.closest('.state')) return;
    if (l) app.run(`layer_edit-${l.dataset.layer}`); else if (b) app.run(`block_insert-${b.dataset.block}`);
  });
}
const sift = (what, words) => { const w = words.trim().toLowerCase(); for (const r of document.querySelectorAll(`[data-list=${what}] [data-name]`)) r.hidden = !r.dataset.name.toLowerCase().includes(w); for (const k of document.querySelectorAll(`[data-list=${what}] .part-group`)) k.hidden = ![...k.querySelectorAll('[data-name]')].some((x) => !x.hidden); };

const small = (act, g, words, more = {}) => button(act, g, words, { text: false, cls: 'bare', ...more });
const swatch = (c) => `<i class="ink" style="background:${esc(c)}"></i>`;
const nothing = (t) => `<p class="empty">${t}</p>`;
export const thumb = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// ───────────── left: tools, layers, blocks, library

const TABS = [['tools', 'pen', '도구', 'Tools'], ['layers', 'layers', '레이어', 'Layers'], ['blocks', 'blocks', '블록', 'Blocks'], ['library', 'drawers', '부품', 'Parts']];
export function left(app) {
  if (app.view === 'model') { app.solid.left(); return; }
  const box = $('#left');
  if (!app.s.left) { box.innerHTML = strip(app, 'left', TABS.map(([id, g, k, e]) => [`tab-${id}`, g, L(k, e)])); return; }
  const was = $('.scroll', box)?.scrollTop ?? 0;
  const now = app.s.leftNow;
  const same = box.dataset.tab === now;
  // The tools stay as they are until their list changes.
  const key = now === 'tools' ? JSON.stringify([lang(), app.s.mine, app.s.shut]) : '';
  if (key && same && box.dataset.key === key && $('#tools', box)) { app.marks(); return; }
  box.dataset.tab = now;
  box.dataset.key = key;
  box.innerHTML = `<header class="tabs">${tabs(TABS, now, 'tab')}<span class="grow"></span>${fold(app, 'left')}</header>${({ tools, layers, blocks, library })[now](app)}`;
  if (now === 'tools') { if (app.filter.tools) app.seek($('#find-tool')); app.marks(); }
  if (same) $('.scroll', box).scrollTop = was;
  if (now !== 'tools' && app.filter[now]) sift(now, app.filter[now]);
}
/** The tabs of a side panel: only the open one shows its name, the others tell it. */
export const tabs = (list, now, act) => list.map(([id, g, k, e]) => `<button type="button" class="${id === now ? 'on' : ''}" data-act="${act}-${id}" title="${L(k, e)}" aria-label="${L(k, e)}">${icon(g)}<span>${L(k, e)}</span></button>`).join('');
export const toolTile = (t) => tile(`tool-${t.id}`, `tool:${t.id}`, nameOf(t), `${nameOf(t)}  [${t.keys[0]}]`);
function tools(app) {
  const mine = app.s.mine.filter((id) => app.tool[id]);
  const set = ([key, g, k, e]) => ({ key, act: `group-${key}`, icon: g, name: L(k, e), tools: (key === 'mine' ? mine.map((id) => app.tool[id]) : app.table.tools.filter((t) => t.group === key)).map(toolTile) });
  return toolbox(app, { sets: [...(mine.length ? [['mine', 'mytools', '내 도구', 'Mine']] : []), ...GROUPS].map(set), pick: tile('tool-', 'select', L('선택', 'Select'), `${L('선택', 'Select')} (Esc)`), find: L('도구 찾기', 'Find a tool') });
}
const search = (app, id, words) => `<label class="search">${icon('search')}<input type="search" data-filter="${id}" value="${esc(app.filter[id] ?? '')}" placeholder="${words}" aria-label="${words}" spellcheck="false"></label>`;
function layers(app) {
  const { current, layers: all } = ask('layers');
  const every = (k, v) => all.every((l) => l[k] === v);
  const row = (l) => {
    const flag = (k, on, off, words) => `<button type="button" class="state ${l[k] ? '' : 'off'}" data-act="layer_flag-${k}-${esc(l.name)}" title="${words}" aria-label="${words}" aria-pressed="${l[k]}">${icon(l[k] ? on : off)}</button>`;
    return `<div class="layer ${l.name === current ? 'on' : ''}" data-layer="${esc(l.name)}" data-name="${esc(l.name)}">${flag('shown', 'eye', 'minus', L('보이기', 'Shown'))}${flag('locked', 'lock', 'unlock', L('잠그기', 'Locked'))}${flag('print', 'print', 'minus', L('인쇄하기', 'Printed'))}${flag('construction', 'construction', 'minus', L('보조선 레이어', 'Construction layer'))}<button type="button" class="name" data-act="layer-${esc(l.name)}" title="${esc(`${l.name} · ${lineName(l.line)} · ${l.width} mm`)}">${swatch(l.color)}<span>${esc(l.name)}</span><small>${l.count}</small></button></div>`;
  };
  return `<div class="panel-bar">${small('layer_add', 'plus', L('레이어 추가', 'Add a layer'))}${small('layer_edit', 'pen', L('현재 레이어 고치기', 'Change the current layer'))}${small('layer_remove', 'trash', L('현재 레이어 지우기', 'Delete the current layer'))}${small('layer_select', 'select', L('이 레이어의 객체 고르기', 'Select what is on it'))}<i class="line"></i>${small(`layer_all-shown-${!every('shown', true)}`, every('shown', true) ? 'minus' : 'eye', every('shown', true) ? L('모두 숨기기', 'Hide all') : L('모두 보이기', 'Show all'))}${small(`layer_all-locked-${!every('locked', true)}`, every('locked', true) ? 'unlock' : 'lock', every('locked', true) ? L('모두 풀기', 'Unlock all') : L('모두 잠그기', 'Lock all'))}</div>${search(app, 'layers', L('레이어 찾기', 'Find a layer'))}<div class="scroll" data-list="layers">${all.map(row).join('')}</div>`;
}
function blocks(app) {
  const all = ask('blocks');
  if (!all.some((b) => b.name === app.block)) app.block = all[0]?.name ?? '';
  const has = Boolean(app.block);
  const act = (a, g, w, off = !has) => small(a, g, w, { off });
  return `<div class="panel-bar">${act('block_insert', 'tool:insert', L('넣기', 'Insert'))}${act('block_edit', 'blockedit', L('블록 고치기', 'Change the block'))}${act('block_rename', 'name', L('이름 바꾸기', 'Rename'))}${act('block_save', 'save', L('파일로 저장', 'Save as a file'))}${act('block_keep', 'drawers', L('내 부품에 넣기', 'Add to my parts'))}${act('block_remove', 'trash', L('지우기', 'Delete'))}<i class="line"></i>${act('block_new', 'plus', L('빈 블록 만들기', 'New empty block'), false)}${act('block_import', 'import', L('파일을 블록으로', 'A file as a block'), false)}</div>${search(app, 'blocks', L('블록 찾기', 'Find a block'))}<div class="scroll" data-list="blocks">${all.length ? `<div class="parts">${all.map((b) => `<button type="button" class="part ${b.name === app.block ? 'on' : ''}" data-act="block-${esc(b.name)}" data-block="${esc(b.name)}" data-name="${esc(b.name)}" title="${esc(b.name)} · ${L(`${b.used}번 씀`, `used ${b.used}×`)}">${picture(() => text('block_thumb', { name: b.name }))}<span>${esc(b.name)}</span></button>`).join('')}</div>` : nothing(L('블록이 없습니다. 객체를 고르고 ‘블록 만들기’를 누르거나, ‘부품’에서 가져오세요.', 'No blocks yet. Select entities and choose Make a block, or take one from Parts.'))}</div>`;
}
const picture = (get) => { try { return `<img src="${thumb(get())}" alt="" draggable="false">`; } catch { return icon('blocks'); } };
function library(app) {
  const groups = [...(app.mine.length ? [{ ko: '내 부품', en: 'My parts', items: app.mine.map((m) => ({ ...m, ko: m.name, en: m.name, mine: true })) }] : []), ...app.parts];
  return `${search(app, 'library', L('부품 찾기', 'Find a part'))}<div class="scroll" data-list="library">${groups.map((g) => `<section class="part-group"><h3>${icon('drawers')}<span>${esc(nameOf(g))}</span><small>${g.items.length}</small></h3><div class="parts">${g.items.map((p) => `<button type="button" class="part" data-act="part-${esc(p.id)}" data-name="${esc(`${p.ko} ${p.en}`)}" title="${esc(nameOf(p))}">${p.mine ? `<img src="${p.thumb}" alt="" draggable="false">` : `<img src="./samples/parts/${p.id}.svg" alt="" loading="lazy" draggable="false">`}<span>${esc(nameOf(p))}</span></button>`).join('')}</div></section>`).join('') || nothing(L('부품이 없습니다.', 'No parts.'))}</div>`;
}

// ───────────── right: properties

export const penWords = {
  color: (v) => (v == null ? L('레이어 색', 'By layer') : v), width: (v) => (v == null ? L('레이어 굵기', 'By layer') : `${v} mm`), line: (v) => (v == null ? L('레이어 선', 'By layer') : lineName(v)),
};
export const WIDTHS = [0, 0.05, 0.09, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.53, 0.6, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11];
const VARIES = '\u0001';
export const field = (g, words, inside) => `<label class="field">${icon(g)}<span title="${esc(words)}">${esc(words)}</span>${inside}</label>`;
const fact = (g, words, value) => `<div class="field fact">${icon(g)}<span>${esc(words)}</span><b title="${esc(value)}">${esc(value)}</b></div>`;
const select = (attr, value, list) => `<select ${attr}>${list.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const number = (attr, v, unit = '') => `<input type="number" ${attr} data-unit="${esc(unit)}" step="any" value="${+Number(v).toPrecision(12)}">`;
const words = (attr, v) => `<input ${attr} value="${esc(v)}" spellcheck="false">`;
export const head = (g, t, more = '') => `<h3>${icon(g)}<span>${t}</span>${more}</h3>`;
const deg = (v) => (v * 180) / Math.PI;

/** What can be changed of one entity: key, icon, words, how to read it, how to write it. */
function parts(s, u, app) {
  const P = (k, ko, en, v = s[k], put) => [0, 1].map((i) => [`${k}.${i}`, i ? 'tool:dim_v' : 'tool:dim_h', `${L(ko, en)} ${'XY'[i]}`, 'number', v[i], u, put ?? ((n) => ({ [k]: i ? [v[0], n] : [n, v[1]] }))]);
  const len = (k, ko, en, g = 'width') => [k, g, L(ko, en), 'number', s[k], u, (n) => ({ [k]: n })];
  const ang = (k, ko, en) => [k, 'angle', L(ko, en), 'number', deg(s[k] ?? 0), '°', (n) => ({ [k]: (n * Math.PI) / 180 })];
  const raw = (k, ko, en, g = 'tool:scale') => [k, g, L(ko, en), 'number', s[k] ?? 0, '', (n) => ({ [k]: n })];
  const say = (k, ko, en, g = 'text') => [k, g, L(ko, en), k === 'text' ? 'area' : 'text', s[k] ?? '', '', (n) => ({ [k]: n })];
  const yes = (k, ko, en) => [k, 'check', L(ko, en), 'check', s[k], '', (n) => ({ [k]: n })];
  const pick = (k, ko, en, list, g = 'options') => [k, g, L(ko, en), list, s[k], '', (n) => ({ [k]: n })];
  const line = () => { const d = [s.b[0] - s.a[0], s.b[1] - s.a[1]]; const l = Math.hypot(...d); const a = Math.atan2(d[1], d[0]); const to = (r, t) => ({ b: [s.a[0] + r * Math.cos(t), s.a[1] + r * Math.sin(t)] }); return [['length', 'length', L('길이', 'Length'), 'number', l, u, (n) => to(n, a)], ['angle', 'angle', L('각도', 'Angle'), 'number', deg(a), '°', (n) => to(l, (n * Math.PI) / 180)]]; };
  switch (s.kind) {
    case 'point': return P('p', '위치', 'Position');
    case 'line': return [...P('a', '시작', 'Start'), ...P('b', '끝', 'End'), ...line()];
    case 'circle': return [...P('c', '중심', 'Centre'), len('r', '반지름', 'Radius', 'radius'), ['d', 'tool:dim_diameter', L('지름', 'Diameter'), 'number', s.r * 2, u, (n) => ({ r: n / 2 })]];
    case 'arc': return [...P('c', '중심', 'Centre'), len('r', '반지름', 'Radius', 'radius'), ang('from', '시작 각', 'From'), ang('sweep', '벌림 각', 'Sweep')];
    case 'ellipse': return [...P('c', '중심', 'Centre'), ...P('major', '긴 반지름', 'Major'), raw('ratio', '짧은 비율', 'Ratio'), ang('from', '시작 각', 'From'), ang('sweep', '벌림 각', 'Sweep')];
    case 'poly': return [yes('closed', '닫힘', 'Closed')];
    case 'fit': return [yes('closed', '닫힘', 'Closed')];
    case 'spline': return [raw('degree', '차수', 'Degree', 'unit')];
    case 'text': return [say('text', '글', 'Text'), len('height', '높이', 'Height', 'height'), ang('angle', '각도', 'Angle'), ...P('p', '위치', 'Position'), pick('along', '가로 맞춤', 'Aligned', [['left', L('왼쪽', 'Left')], ['center', L('가운데', 'Centre')], ['right', L('오른쪽', 'Right')]], 'align'), raw('stretch', '글자 폭', 'Stretch', 'width'), say('font', '글꼴', 'Font', 'font')];
    case 'dim': { const names = Object.keys(ask('doc').styles); return [say('text', '글 (비우면 잰 값)', 'Text (empty: measured)'), ...(names.length ? [['style', 'tool:dim_aligned', L('모양', 'Look'), [['', L('기본', 'Usual')], ...names.map((n) => [n, n])], s.style ?? '', '', (n) => ({ style: n })]] : []), ...P('at', '치수선', 'Line at')]; }
    case 'leader': return [say('text', '글', 'Text')];
    case 'hatch': return [pick('pattern', '무늬', 'Pattern', app.table.patterns.map((p) => [p[0], L(p[1], p[2])]), 'tool:hatch'), raw('scale', '크기', 'Scale'), ang('angle', '각도', 'Angle')];
    case 'insert': return [...P('p', '위치', 'Position'), raw('sx', '크기 X', 'Scale X'), raw('sy', '크기 Y', 'Scale Y'), ang('angle', '각도', 'Angle'), raw('cols', '열', 'Columns', 'tool:array'), raw('rows', '행', 'Rows', 'tool:array_polar'), len('dx', '열 간격', 'Column step'), len('dy', '행 간격', 'Row step', 'height')];
    case 'image': return [...P('p', '위치', 'Position'), ['wide', 'width', L('너비', 'Width'), 'number', Math.hypot(...s.u), u, (n) => { const k = n / Math.hypot(...s.u); return { u: s.u.map((x) => x * k), v: s.v.map((x) => x * k) }; }]];
    default: return [];
  }
}
let shown = [];
export function right(app) {
  if (app.view === 'model') { app.solid.right(); return; }
  const box = $('#right');
  const many = app.state.selection.length;
  const name = L('속성', 'Properties');
  if (!app.s.right) { box.innerHTML = strip(app, 'right', [['panel-right', 'options', name]]); return; }
  const was = $('.scroll', box)?.scrollTop ?? 0;
  const u = app.state.unit === 'none' ? '' : app.state.unit;
  let body;
  shown = [];
  if (many) {
    const p = ask('props');
    const list = ask('layers').layers.map((l) => [l.name, l.name]);
    const mixed = (v, options) => (v.length ? options : [[VARIES, L('여러 값', 'Varies')], ...options]);
    const one = many === 1 ? p.entities[0] : null;
    const kinds = Object.entries(p.kinds).map(([k, n]) => `${kindName(k)} ${n}`).join(', ');
    body = `${head('select', L(`${many}개 선택`, `${many} selected`), `<small>${esc(one ? kindName(one.entity.shape.kind) : kinds)}</small>`)}${field('layers', L('레이어', 'Layer'), select('data-prop="layer"', p.layers[0] ?? VARIES, mixed(p.layers, list)))}${field('colour', L('색', 'Colour'), `<button type="button" class="btn ink-button" data-act="colour-selection">${p.color.length ? `${p.color[0] ? swatch(p.color[0]) : icon('layers')}<span>${esc(penWords.color(p.color[0]))}</span>` : `<span>${L('여러 값', 'Varies')}</span>`}</button>`)}${field('thickness', L('굵기', 'Width'), select('data-prop="width"', p.width.length ? p.width[0] ?? '' : VARIES, mixed(p.width, [['', penWords.width(null)], ...[...new Set([...WIDTHS, ...p.width.filter((x) => x != null)])].sort((a, b) => a - b).map((w) => [w, `${w} mm`])])))}${field('linetype', L('선 종류', 'Line type'), select('data-prop="line"', p.line.length ? p.line[0] ?? '' : VARIES, mixed(p.line, [['', penWords.line(null)], ...app.table.lines.map((l) => [l[0], lineName(l[0])])])))}`;
    if (one) {
      shown = parts(one.entity.shape, u, app);
      const input = ([k, g, w, kind, v, unit], i) => {
        const a = `data-entity="${i}" aria-label="${esc(w)}"`;
        return field(g, w, Array.isArray(kind) ? select(a, v, kind) : kind === 'number' ? number(a, v, unit) : kind === 'check' ? `<input type="checkbox" ${a} ${v ? 'checked' : ''}>` : kind === 'area' ? `<textarea ${a} rows="2">${esc(v)}</textarea>` : words(a, v));
      };
      const f = (n) => `${+n.toFixed(app.dims.decimals + 1)} ${u}`;
      body += `${head('gear', L('형상', 'Geometry'))}${shown.map(input).join('')}${head('ruler', L('잰 값', 'Measured'))}${one.length ? fact('length', L('길이', 'Length'), f(one.length)) : ''}${one.area != null ? fact('area', L('넓이', 'Area'), `${f(one.area)}²`.replace(/ ²$/, '')) : ''}${one.label ? fact('ruler', L('치수', 'Dimension'), one.label) : ''}${fact('number', L('번호', 'Number'), String(one.entity.id))}`;
    } else body += `${head('select', L('종류', 'Kinds'))}${Object.entries(p.kinds).map(([k, n]) => fact('check', kindName(k), String(n))).join('')}`;
  } else {
    const d = ask('doc');
    const b = ask('bounds');
    const f = (n) => `${+n.toFixed(d.dims.decimals)} ${u}`;
    const { layers: all } = ask('layers');
    body = `${head('units', L('기준', 'Basics'))}${field('unit', L('단위', 'Unit'), select('data-doc="unit"', d.unit, app.table.units.map((x) => [x, x === 'none' ? L('없음', 'None') : x === 'um' ? 'µm' : x])))}${Object.keys(d.frames).length ? field('tool:frame', L('좌표계', 'Coordinates'), select('data-frame', d.frame, [['', L('도면', 'The drawing')], ...Object.keys(d.frames).map((n) => [n, n])])) : ''}${Object.keys(d.styles).length ? field('tool:dim_aligned', L('새 치수 모양', 'New dimensions'), select('data-doc="style"', d.style, [['', L('기본', 'Usual')], ...Object.keys(d.styles).map((n) => [n, n])])) : ''}${fact('papersheet', L('용지', 'Paper'), `${d.paper.name} ${d.paper.width} × ${d.paper.height}`)}${fact('scalebar', L('축척', 'Scale'), `1 : ${+d.paper.scale.toPrecision(6)}`)}${fact('grid', L('격자', 'Grid'), `${d.grid.x} × ${d.grid.y}${d.grid.isometric ? ' ◇' : ''}`)}<div class="stack">${button('drawing', 'options', L('도면 설정…', 'Drawing settings…'))}${button('page', 'papersheet', L('용지와 축척…', 'Paper and scale…'))}</div>${head('number', L('내용', 'Contents'))}${fact('check', L('객체', 'Entities'), String(app.state.count))}${fact('layers', L('레이어', 'Layers'), String(all.length))}${fact('blocks', L('블록', 'Blocks'), String(ask('blocks').length))}${b ? fact('width', L('너비', 'Width'), f(b[1][0] - b[0][0])) + fact('height', L('높이', 'Height'), f(b[1][1] - b[0][1])) : ''}${head('eye', L('보기', 'Views'), small('view_add', 'plus', L('지금 보기 기억', 'Keep this view')))}${Object.keys(d.views).map((v) => `<div class="item"><button type="button" data-act="view-${esc(v)}" title="${esc(v)}">${icon('eye')}<span>${esc(v)}</span></button>${small(`view_drop-${esc(v)}`, 'trash', L('지우기', 'Delete'))}</div>`).join('') || nothing(L('이름 붙인 보기가 없습니다.', 'No named views.'))}`;
  }
  box.innerHTML = `<header class="tabs"><b>${icon('options')}<span>${name}</span></b><span class="grow"></span>${many ? small('select-none', 'close', L('선택 풀기', 'Select nothing')) : ''}${fold(app, 'right')}</header><div class="scroll"><div id="ask"></div>${body}</div><footer class="ends3" id="ends" hidden></footer>`;
  app.prompt();
  $('.scroll', box).scrollTop = was;
}
function change(app, t) {
  const v = t.value;
  if (v === VARIES) return;
  const k = t.dataset.prop;
  app.do(() => ask('set_pen', k === 'layer' ? { layer: v } : { pen: { [k]: v === '' ? null : k === 'width' ? Number(v) : v } }));
}
function shape(app, t) {
  const [, , , kind, was, , put] = shown[t.dataset.entity];
  const v = t.type === 'checkbox' ? t.checked : kind === 'number' ? (t.value === '' ? was : Number(t.value)) : t.value;
  if (v === was) return;
  app.do(() => ask('set_shape', { id: app.state.selection[0], with: put(v) }));
}

/** The buttons that end what is at work, at the foot of the right panel. */
export const ends = () => `${button('finish', 'check', L('확인', 'Apply'), { cls: 'primary', tip: `${L('확인', 'Apply')} (Enter)` })}${button('stop', 'close', L('끝내기', 'End'), { tip: `${L('끝내기', 'End')} (Esc)` })}`;
/** What the program waits for stands in the empty command line. */
export function waits(words) {
  const c = $('#command');
  if (!c) return;
  c.dataset.usual ??= c.placeholder;
  const t = words || c.dataset.usual;
  if (c.placeholder !== t) c.placeholder = t;
}

// ───────────── below: the command line, or the talk with an AI

const BELOW = [['command', 'commandline', '명령', 'Command'], ['ai', 'ai', 'AI', 'AI']];
export function lower(app) {
  const box = $('#lower');
  const kept = $('#command')?.value ?? '';
  const had = document.activeElement?.id === 'command';
  const top = tabs(BELOW, app.s.lowerNow, 'lowertab');
  if (app.s.lowerNow === 'ai') {
    box.innerHTML = `<header class="tabs">${top}${talk.head(app)}${fold(app, 'bottom')}</header>${app.s.bottom ? '<div class="scroll" id="talk" role="log"></div>' : ''}`;
    talk.show(app);
    return;
  }
  if (app.view === 'model') {
    const words = L('명령 이름, 자리(10,20 · @5,0 · @30<45), 길이', 'A command, a place (10,20 · @5,0 · @30<45), a length');
    box.innerHTML = `<header class="tabs">${top}<input id="command" value="${esc(kept)}" spellcheck="false" autocomplete="off" aria-label="${L('명령줄', 'Command line')}" placeholder="${words}">${small('commands3', 'search', L('명령 모두 보기…', 'All commands…'))}${small('clearlog', 'purge', L('기록 지우기', 'Clear the messages'))}${fold(app, 'bottom')}</header>${app.s.bottom ? '<div class="scroll" id="log" role="log"></div>' : ''}`;
    if (had) $('#command').focus();
    log(app);
    return;
  }
  box.innerHTML = `<header class="tabs">${top}<input id="command" value="${esc(kept)}" spellcheck="false" autocomplete="off" list="command-words" aria-label="${L('명령줄', 'Command line')}" placeholder="${L('도구 이름, 좌표(10,20 · @5,0 · @30<45), 숫자, 계산식', 'A tool, a point (10,20 · @5,0 · @30<45), a number, a formula')}"><datalist id="command-words">${app.table.tools.flatMap((t) => t.keys.slice(0, 1).map((k) => `<option value="${esc(k)}">${esc(nameOf(t))}</option>`)).join('')}</datalist>${small('calculator', 'formula', L('계산기로 쓰기 (cal)', 'Use as a calculator (cal)'), { on: app.state.calculator })}${small('runscript', 'script', L('명령 파일 실행…', 'Run a command file…'))}${small('clearlog', 'purge', L('기록 지우기', 'Clear the messages'))}${fold(app, 'bottom')}</header>${app.s.bottom ? '<div class="scroll" id="log" role="log"></div>' : ''}`;
  if (had) $('#command').focus();
  log(app);
}
export function log(app) {
  const at = $('#log');
  if (!at) return;
  at.innerHTML = app.log.slice(-200).map((l) => `<p class="${l.kind}">${l.kind === 'in' ? '&gt; ' : ''}${esc(l.text)}</p>`).join('');
  at.scrollTop = at.scrollHeight;
}
