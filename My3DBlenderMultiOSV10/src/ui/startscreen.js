// What the program opens with, in the design of MyUMLMaker's start page: a moving background behind a scrolling board of
// translucent cards on a three-column grid. A card moves by its handle (a see-through copy follows the pointer and a dashed outline
// shows where it lands) and resizes by its corner; double-clicking the corner fits it to its content again.
import { h, replace, svg, themeSwatch } from './dom.js';
import { t, getLanguage } from './i18n.js';
import { icon } from './icons.js';
import { ANIMATIONS } from './background.js';
import { BACKDROPS, backdropOf, createBackdrop } from './backdrop.js';
import { SCENES } from './start3d.js';
import { TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_KINDS, TRANSITION_SPEEDS, playPreview } from './transition.js';
import { COLS, GAP, ROW, autoArrange, cardsOf, compact, layoutValue, place, rowsFor } from './startlayout.js';
import { THEMES, themesByMode } from '../core/themes.js';

const drawing = (inner, size, viewBox) => svg(`<svg width="${size}" height="${size}" viewBox="${viewBox}" aria-hidden="true">${inner}</svg>`);

const BG_NAMES = {
  cubefield: ['Block Field', '블록 들판', '#f59e0b', 'M3 14l4-2 4 2-4 2zM13 10l4-2 4 2-4 2zM3 14v4l4 2 4-2v-4M13 10v8l4 2 4-2v-8'],
  studio: ['Turntable', '턴테이블', '#38bdf8', 'M21 17c0 2-4 3.500-9 3.500S3 19 3 17s4-3.500 9-3.500 9 1.500 9 3.500zM12 3l4.500 2.500v5L12 13l-4.500-2.500v-5z'],
  terrain: ['Hills', '언덕', '#22c55e', 'M2 19l6-10 4 6 3-4 7 8zM8 9l1 10M15 11l-1 8'],
  ocean: ['Ocean', '바다', '#0ea5e9', 'M7 11a5 5 0 0 1 10 0M2 15c3-3 6-3 10 0s7 3 10 0M2 19c3-3 6-3 10 0s7 3 10 0'],
  city: ['City Flight', '도시 비행', '#a78bfa', 'M3 21V9h5v12M8 21V4h6v17M14 21v-9h6v9M10.500 8h1M10.500 12h1M16.500 15h1'],
  galaxy: ['Galaxy', '은하', '#e879f9', 'M12 12c2-3 6-1 5 3s-8 5-11 1S5 4 12 4M12 12c-2 3-5 1-4-1'],
  tunnel: ['Tunnel', '터널', '#f97316', 'M12 2l9 5v10l-9 5-9-5V7zM12 7l4.500 2.500v5L12 17l-4.500-2.500v-5z'],
  bands: ['Silk Bands', '비단 띠', '#fb7185', 'M2 6c6-5 8 7 20 1v4C10 17 8 5 2 10zM2 15c6-4 8 6 20 1'],
  crystals: ['Crystals', '크리스털', '#2dd4bf', 'M12 2l6 8-6 12-6-12zM6 10h12M12 2l-2 8 2 12 2-12z'],
  voxels: ['Voxel Ball', '복셀 공', '#eab308', 'M9 4h6v5H9zM4 9h5v6H4zM15 9h5v6h-5zM9 15h6v5H9zM9 9h6v6H9z'],
  wirecubes: ['Wire Cubes', '철사 큐브', '#f59e0b', 'M12 3l7 4v10l-7 4-7-4V7zM5 7l7 4 7-4M12 11v10'],
  floorgrid: ['Floor Grid', '바닥 격자', '#14b8a6', 'M3 20L9 6M21 20L15 6M3 20h18M6 13h12M8 8h8M12 6v14'],
  nodegraph: ['Node Graph', '노드 그래프', '#3b82f6', 'M3 5h6v5H3zM15 14h6v5h-6zM9 7.500c5 0 1 9 6 9'],
  meshwave: ['Mesh Wave', '메시 물결', '#8b5cf6', 'M3 9c3-3 6-3 9 0s6 3 9 0M3 15c3-3 6-3 9 0s6 3 9 0M7 7v10M12 9v6M17 8v9'],
  keyframes: ['Keyframes', '키프레임', '#f97316', 'M7 5l3 3-3 3-3-3zM16 5l3 3-3 3-3-3zM11 14l3 3-3 3-3-3zM2 8h22M2 17h22'],
  raytrace: ['Light Paths', '빛의 경로', '#22c55e', 'M3 20L11 5l5 9 5-8'],
  aurora: ['Aurora', '오로라', '#10b981', 'M3 18c3-10 5-12 7-12s1 8 4 8 3-6 7-9'],
  waves: ['Waves', '물결', '#0ea5e9', 'M3 8c3-3 6-3 9 0s6 3 9 0M3 13c3-3 6-3 9 0s6 3 9 0M3 18c3-3 6-3 9 0s6 3 9 0'],
  particles: ['Particles', '입자', '#ec4899', 'M6 7h.01M15 5h.01M19 12h.01M10 13h.01M5 18h.01M15 19h.01'],
  constellation: ['Constellation', '별자리', '#6366f1', 'M5 6l7 4 7-5M12 10l-3 9 10-3'],
  bubbles: ['Bubbles', '거품', '#06b6d4', 'M14 14a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM20 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  gridflow: ['Flowing Grid', '격자 흐름', '#64748b', 'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18'],
  starfield: ['Star Field', '별빛', '#eab308', 'M12 3l2.600 6 6.400.600-4.800 4.200 1.400 6.200-5.600-3.300L6.400 20l1.400-6.200L3 9.600 9.400 9z'],
  snow: ['Snow', '눈', '#38bdf8', 'M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9'],
  fireflies: ['Fireflies', '반딧불', '#a3e635', 'M7 8h.01M17 7h.01M14 16h.01M6 18h.01'],
  ripples: ['Ripples', '잔물결', '#2dd4bf', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM17.500 12a5.500 5.500 0 1 1-11 0 5.500 5.500 0 0 1 11 0z'],
  hexagons: ['Honeycomb', '벌집', '#d97706', 'M8 3l4 2.300v4.600L8 12.200 4 9.900V5.300zM16 3l4 2.300v4.600l-4 2.300-4-2.300V5.300z'],
  orbits: ['Orbits', '궤도', '#a855f7', 'M22 12c0 2.200-4.500 4-10 4S2 14.200 2 12s4.500-4 10-4 10 1.800 10 4zM14.500 12a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z'],
  lava: ['Lava Lamp', '라바 램프', '#ef4444', 'M8 3h8l1 3-1 3c3 3 3 12-4 12S5 12 8 9L7 6z'],
  ribbons: ['Ribbons', '리본', '#f43f5e', 'M3 7c5-4 7 8 12 4s4-5 6-5M3 15c5-4 7 8 12 4s4-5 6-5'],
};

/** The backgrounds as [id, name], for the preferences. */
export const backgroundOptions = () => BACKDROPS.map((kind) => [kind, `${t(BG_NAMES[kind][0], BG_NAMES[kind][1])}${SCENES.includes(kind) ? ' (3D)' : ''}`]);

const CHANGE_NAMES = {
  flip: ['Flip', '뒤집기', 'M12 3v18M9 6L3 9v6l6 3zM15 6l6 3v6l-6 3z'], flipUp: ['Flip Up', '위로 뒤집기', 'M3 12h18M6 9l3-6h6l3 6zM6 15l3 6h6l3-6z'],
  cube: ['Cube', '큐브', 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9'], cubeUp: ['Cube Up', '큐브 위로', 'M4 9l8-5 8 5-8 5zM4 9v7l8 5 8-5V9M12 21v-7'],
  carousel: ['Carousel', '회전목마', 'M8 7h8v9H8zM5 9H2v5h3M19 9h3v5h-3M6 20c4 1.500 8 1.500 12 0'], door: ['Door', '문', 'M5 21V3l10 2.500V21M15 5h4v16M3 21h18M12 12v1.500'],
  swing: ['Swing', '간판', 'M3 4h18M6 4l2 14h8l2-14'], page: ['Page', '책장', 'M12 5v15M12 5C9 3 6 3 3 4v14c3-1 6-1 9 2M12 5l7-2v14l-7 3'],
  fold: ['Fold', '접기', 'M4 4h16v7H4zM4 11l3 9h10l3-9'], zoom: ['Fly Through', '통과', 'M9 9h6v6H9zM3 3l4 4M21 3l-4 4M3 21l4-4M21 21l-4-4'],
  tilt: ['Tilt', '기울이기', 'M7 5h10l4 14H3zM5 12h14'], spin: ['Spin', '소용돌이', 'M20 12a8 8 0 1 1-3-6.200M20 3v5h-5'],
  slide: ['Slide', '옆으로', 'M3 6h9v12H3zM15 8h6v8h-6'], rise: ['Rise', '위로', 'M6 3h12v8H6zM8 15h8v6H8'],
  drop: ['Drop', '떨어뜨리기', 'M5 13h14v8H5zM12 2v8M9 7l3 3 3-3'], iris: ['Iris', '조리개', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  wipe: ['Wipe', '닦아내기', 'M3 5h18v14H3zM11 5v14M14 12h5M17 9.500l2.500 2.500-2.500 2.500'], twist: ['Twist', '비틀기', 'M6 3c0 9 12 9 12 18M18 3c0 9-12 9-12 18M8 7h8M8 17h8'],
  blur: ['Blur', '흐림', 'M12 4v.010M7 7v.010M17 7v.010M5 12v.010M12 12v.010M19 12v.010M7 17v.010M17 17v.010M12 20v.010'], random: ['Random', '무작위', 'M4 4h16v16H4zM8.500 8.500h.010M15.500 8.500h.010M12 12h.010M8.500 15.500h.010M15.500 15.500h.010'], none: ['None', '없음', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM6 6l12 12'],
};
const EASE_NAMES = { smooth: ['Smooth', '부드럽게'], soft: ['Soft', '은은하게'], snappy: ['Snappy', '빠르게 시작'], spring: ['Spring', '튕기듯'], linear: ['Even', '일정하게'] };
const DEPTH_NAMES = { near: ['Near', '가까이'], normal: ['Normal', '보통'], far: ['Far', '멀리'] };
const SPEED_NAMES = { verySlow: ['Very Slow', '아주 느리게'], slow: ['Slow', '느리게'], normal: ['Normal', '보통'], fast: ['Fast', '빠르게'], veryFast: ['Very Fast', '아주 빠르게'] };
/** How the start screen and the workspace change places, as the settings say. */
export const changeOf = (settings) => ({ kind: TRANSITION_KINDS.includes(settings.startChange) ? settings.startChange : 'cube', duration: settings.startChangeMs ?? 650, ease: settings.startChangeEase ?? 'smooth', depth: settings.startChangeDepth ?? 'normal' });
/** Choices for the preferences and the card: [id, name]. */
export const changeOptions = () => ({
  kind: TRANSITION_KINDS.map((id) => [id, t(...CHANGE_NAMES[id])]), ease: TRANSITION_EASES.map((id) => [id, t(...EASE_NAMES[id])]),
  depth: TRANSITION_DEPTHS.map((id) => [id, t(...DEPTH_NAMES[id])]), speed: TRANSITION_SPEEDS.map(([id, ms]) => [String(ms), t(...SPEED_NAMES[id])]),
});

export const LEVELS = {
  beginner: { en: 'Beginner', ko: '초급' },
  intermediate: { en: 'Intermediate', ko: '중급' },
  advanced: { en: 'Advanced', ko: '고급' },
};
const words = (o) => (getLanguage() === 'en' ? o.en : o.ko);

let manifest = null;
/** The list of sample projects; shipped with the program. */
export async function loadSamples() {
  if (manifest) return manifest;
  const response = await fetch('./sample/index.json');
  if (!response.ok) throw new Error('The sample list is missing');
  manifest = await response.json();
  return manifest;
}

/** Sample projects with level chips: one-line tiles in their own section of the start screen, a gallery of pictures in File › Samples. */
export function sampleBrowser(app, state, { onOpen, tiles = false }) {
  const chips = h('div', { className: 'level-chips', dataset: { testid: 'sample-levels' } });
  const grid = h('div', { className: tiles ? 'sample-tiles' : 'sample-grid', dataset: { testid: 'sample-grid' } });
  const fill = async () => {
    let list;
    try { list = await loadSamples(); } catch (error) { grid.replaceChildren(h('div', { className: 'note-line' }, error.message)); return; }
    const count = (level) => list.filter((s) => s.level === level).length;
    replace(chips, ...[['all', { en: 'All', ko: '전체' }], ...Object.entries(LEVELS)].map(([id, name]) => h('button', {
      type: 'button', className: `level-chip${state.level === id ? ' on' : ''}`, dataset: { testid: `sample-level-${id}` },
      onClick: () => { state.level = id; fill(); },
    }, `${words(name)} ${id === 'all' ? list.length : count(id)}`)));
    grid.replaceChildren(...list.filter((s) => state.level === 'all' || s.level === state.level).map((s) => h('button', {
      type: 'button', className: `sample-card${tiles ? ' start-tile' : ''}`, title: `${words(s.title)}\n${words(s.description)}`, dataset: { testid: `sample-${s.id}` }, onClick: () => onOpen(s),
    },
    h('img', { src: `./sample/${s.thumb}`, alt: '', loading: 'lazy', draggable: false }),
    h(tiles ? 'b' : 'strong', null, words(s.title)),
    h('small', null, h('span', { className: `level-${s.level}` }, words(LEVELS[s.level])), ` · ${s.topics.slice(0, 2).join(', ')}`))));
  };
  fill();
  return { chips, grid, refresh: fill };
}

const FIT_SHRINK_ROWS = 1;
const START_CARDS = ['hero', 'actions', 'recent', 'templates', 'samples', 'theme', 'background', 'change'];
const DEFAULT_SPAN = { hero: 3, actions: 2, recent: 1, templates: 3, samples: 3, theme: 3, background: 3, change: 3 };

/** A see-through copy of the dragged card that follows the pointer. */
function dragGhost(element, event, container) {
  const rect = element.getBoundingClientRect();
  const offX = event.clientX - rect.left;
  const offY = event.clientY - rect.top;
  const ghost = element.cloneNode(true);
  ghost.classList.add('start-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  // A copy must not answer for the card it was made from.
  for (const node of [ghost, ...ghost.querySelectorAll('*')]) for (const name of [...node.getAttributeNames()]) if (name.startsWith('data-')) node.removeAttribute(name);
  Object.assign(ghost.style, { width: `${rect.width}px`, height: `${rect.height}px`, transformOrigin: `${offX}px ${offY}px`, gridColumn: 'auto', gridRow: 'auto' });
  let last = { x: event.clientX, y: event.clientY };
  const put = () => {
    const c = container.getBoundingClientRect();
    ghost.style.left = `${last.x - offX - c.left}px`;
    ghost.style.top = `${last.y - offY - c.top}px`;
  };
  put();
  container.append(ghost);
  return {
    topLeft: () => ({ x: last.x - offX, y: last.y - offY }),
    move(next) { last = { x: next.clientX, y: next.clientY }; put(); },
    destroy: () => ghost.remove(),
  };
}

/** [−] [slider bar] [value] [+]. */
function rangeStepper({ name, label, min, max, step, suffix, value, onChange }) {
  const clamp = (next) => Math.max(min, Math.min(max, Math.round(next / step) * step));
  const fill = h('span', { className: 'range-fill' });
  const thumb = h('span', { className: 'range-thumb' });
  const bar = h('div', { className: 'range-bar', role: 'slider', tabIndex: 0, title: label, ariaLabel: label, dataset: { testid: name } }, fill, thumb);
  const field = h('input', { type: 'number', min, max, step, ariaLabel: label, dataset: { testid: `${name}-value` } });
  const down = h('button', { type: 'button', className: 'range-step', title: `${label} −`, dataset: { step: `${name}:down` } }, '−');
  const up = h('button', { type: 'button', className: 'range-step', title: `${label} +`, dataset: { step: `${name}:up` } }, '+');
  let current = value;
  const show = () => {
    const fraction = Math.max(0, Math.min(1, (current - min) / (max - min || 1)));
    fill.style.width = `${fraction * 100}%`;
    thumb.style.left = `${fraction * 100}%`;
    field.value = String(current);
    down.disabled = current <= min;
    up.disabled = current >= max;
  };
  const set = (next) => { const v = clamp(next); if (v !== current) { current = v; onChange(v); } show(); };
  down.addEventListener('click', () => set(current - step));
  up.addEventListener('click', () => set(current + step));
  const commit = () => { const n = Number(field.value); if (field.value.trim() !== '' && Number.isFinite(n)) set(n); else show(); };
  field.addEventListener('blur', commit);
  field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') commit(); });
  const fromPointer = (x) => { const r = bar.getBoundingClientRect(); return min + ((x - r.left) / (r.width || 1)) * (max - min); };
  bar.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    bar.focus();
    set(fromPointer(event.clientX));
    const move = (e) => set(fromPointer(e.clientX));
    const done = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', done); window.removeEventListener('pointercancel', done); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  });
  bar.addEventListener('keydown', (e) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : 0;
    if (delta) { e.preventDefault(); e.stopPropagation(); set(current + delta); }
  });
  show();
  return h('span', { className: 'range-stepper', dataset: { range: name } }, down, bar, h('span', { className: 'range-value' }, field, suffix ? h('span', { className: 'range-suffix' }, suffix) : null), up);
}

export function createStartScreen(app, actions) {
  const settings = app.settings;
  const speed = () => settings.startBgSpeed ?? 100;
  const opacity = () => settings.startCardOpacity ?? 85;
  const scroller = h('div', { className: 'start-scroll' });
  const root = h('div', { className: 'start', dataset: { testid: 'start-screen' } }, scroller);
  const colors = () => {
    const style = getComputedStyle(root);
    const read = (name) => style.getPropertyValue(name).trim();
    const bg = read('--bg') || '#222222';
    const hex = /^#[0-9a-f]{6}$/i.test(bg) ? parseInt(bg.slice(1), 16) : 0x222222;
    const lum = (0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255)) / 255;
    return { bg, accent: read('--accent'), accent2: read('--accent'), text: read('--text'), danger: read('--danger'), dark: lum < 0.45 };
  };
  const backdrop = createBackdrop(root, { colors, speed: () => Math.max(0, Number(speed()) || 0) / 100 });
  let shuffleTimer = 0;
  const applyOpacity = () => root.style.setProperty('--start-card-alpha', `${opacity()}%`);
  const setBackground = (kind) => {
    settings.startBg = kind;
    actions.saveSettings();
    backdrop.show(kind);
    root.querySelectorAll('[data-bg-card]').forEach((c) => c.classList.toggle('on', c.dataset.bgCard === kind));
  };
  const interval = () => settings.startBgInterval ?? 30;
  const nextBackground = () => {
    const i = BACKDROPS.indexOf(backdropOf(settings));
    setBackground(BACKDROPS[(i + 1) % BACKDROPS.length]);
  };
  const runShuffle = () => {
    clearInterval(shuffleTimer);
    if (!settings.startBgShuffle) return;
    shuffleTimer = setInterval(nextBackground, interval() * 1000);
  };

  // ── The board
  const board = h('div', { className: 'start-board', dataset: { testid: 'start-board' } });
  const outline = h('div', { className: 'card-drop-outline', ariaHidden: 'true' });
  const cards = {};
  let drag = null;
  let measured = {};
  let burst = { at: 0, n: 0 };
  let burstRetry = 0;
  let rects = new Map();
  const saved = () => cardsOf(settings.startLayout, START_CARDS, DEFAULT_SPAN, measured);
  const cellStyle = (cell) => ({ gridColumn: `${cell.col + 1} / span ${cell.w}`, gridRow: `${cell.row + 1} / span ${cell.h}` });
  const render = () => {
    const base = saved();
    const shown = drag?.target ? place(base, drag.id, drag.target) : base;
    for (const [id, el] of Object.entries(cards)) {
      const mine = drag?.id === id;
      const cell = mine ? base[id] : shown[id];
      Object.assign(el.style, cellStyle(cell), { height: cell.fit ? '' : `${cell.h * ROW - GAP}px` });
      el.classList.toggle('fit', cell.fit);
      el.classList.toggle('fixed-height', !cell.fit);
      el.classList.toggle('drag-origin', mine && drag.mode === 'move');
      el.classList.toggle('resizing', mine && drag.mode === 'resize');
    }
    if (drag?.target) {
      const cell = shown[drag.id];
      Object.assign(outline.style, cellStyle(cell), { height: `${cell.h * ROW - GAP}px` });
      if (!outline.isConnected) board.append(outline);
    } else outline.remove();
    // The other cards slide to their new places rather than jumping.
    const now = new Map();
    for (const [id, el] of Object.entries(cards)) {
      const rect = el.getBoundingClientRect();
      now.set(id, rect);
      const old = rects.get(id);
      if (!old || el.classList.contains('drag-origin')) continue;
      const dx = old.left - rect.left;
      const dy = old.top + rects.scroll - (rect.top + scroller.scrollTop);
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 180, easing: 'ease-out' });
    }
    now.scroll = scroller.scrollTop;
    rects = now;
  };
  // Fit cards take the height of their content, measured in rows.
  const measure = () => {
    if (root.style.display === 'none' || !root.isConnected) return;
    const next = {};
    for (const [id, el] of Object.entries(cards)) if (el.classList.contains('fit') && el.offsetHeight) next[id] = rowsFor(el.offsetHeight);
    // Growing always applies; shrinking by a single row does not, so a card whose height depends on where compaction put it
    // cannot flip between two heights.
    const changed = Object.keys(next).filter((key) => measured[key] === undefined || next[key] > measured[key] || measured[key] - next[key] > FIT_SHRINK_ROWS);
    if (!changed.length) return;
    const now = performance.now();
    if (now - burst.at > 1000) burst = { at: now, n: 0 };
    if (burst.n > 12) { clearTimeout(burstRetry); burstRetry = setTimeout(measure, 1100); return; }
    burst.n += 1;
    measured = { ...measured, ...Object.fromEntries(changed.map((key) => [key, next[key]])) };
    render();
    measure();
  };
  const sizes = new ResizeObserver(() => measure());
  sizes.observe(board);
  const saveLayout = (next) => {
    settings.startLayout = layoutValue(compact(next));
    actions.saveSettings();
    render();
  };
  const follow = (move, done) => {
    const up = (event) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      done(event);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const autoScroll = (event) => {
    const rect = scroller.getBoundingClientRect();
    if (event.clientY > rect.bottom - 36) scroller.scrollTop += 14;
    else if (event.clientY < rect.top + 36) scroller.scrollTop -= 14;
  };
  const columnWidth = () => (board.getBoundingClientRect().width - GAP * (COLS - 1)) / COLS;
  const cellAt = (x, y, w) => {
    const rect = board.getBoundingClientRect();
    return { col: Math.max(0, Math.min(COLS - w, Math.round((x - rect.left) / (columnWidth() + GAP)))), row: Math.max(0, Math.round((y - rect.top) / ROW)) };
  };
  const startMove = (event, id) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const ghost = dragGhost(cards[id], event, board);
    const base = saved();
    const cell = base[id];
    let target = { col: cell.col, row: cell.row };
    drag = { id, mode: 'move', target };
    render();
    follow((moved) => {
      // Scroll first: the ghost is placed against the board, which scrolling moves.
      autoScroll(moved);
      ghost.move(moved);
      const point = ghost.topLeft();
      const next = cellAt(point.x, point.y, cell.w);
      if (next.col !== target.col || next.row !== target.row) {
        target = next;
        drag = { id, mode: 'move', target };
        render();
      }
    }, (ended) => {
      ghost.destroy();
      drag = null;
      if (ended.type === 'pointerup' && (target.col !== cell.col || target.row !== cell.row)) saveLayout(place(base, id, target));
      else render();
    });
  };
  const startResize = (event, id) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = cards[id].getBoundingClientRect();
    const size = columnWidth();
    const base = saved();
    const cell = base[id];
    const { clientX: startX, clientY: startY } = event;
    let target = { w: cell.w, h: cell.h };
    drag = { id, mode: 'resize', target: null };
    render();
    follow((moved) => {
      autoScroll(moved);
      const w = Math.max(1, Math.min(COLS - cell.col, Math.round((rect.width + moved.clientX - startX + GAP) / (size + GAP))));
      const hh = Math.max(4, Math.round((rect.height + moved.clientY - startY + GAP) / ROW));
      if (w !== target.w || hh !== target.h) {
        target = { w, h: hh };
        drag = { id, mode: 'resize', target: { ...target, fit: false } };
        render();
      }
    }, (ended) => {
      drag = null;
      if (ended.type === 'pointerup' && (target.w !== cell.w || target.h !== cell.h)) saveLayout(place(base, id, { ...target, fit: false }));
      else render();
    });
  };
  const GRIP = () => drawing('<g fill="currentColor"><circle cx="10.500" cy="1.500" r="1.100"/><circle cx="6" cy="6" r="1.100"/><circle cx="10.500" cy="6" r="1.100"/><circle cx="1.500" cy="10.500" r="1.100"/><circle cx="6" cy="10.500" r="1.100"/><circle cx="10.500" cy="10.500" r="1.100"/></g>', 14, '0 0 12 12');
  const makeCard = (id, iconName, title, body, { extra = null, bare = false } = {}) => {
    const handle = h('button', { type: 'button', className: 'card-handle', title: t('Move card', '카드 옮기기'), ariaLabel: t('Move card', '카드 옮기기'), dataset: { cardHandle: id }, onPointerdown: (e) => startMove(e, id) }, icon('move4', 15));
    const grip = h('span', {
      className: 'card-resize', title: t('Resize card (double-click to fit its content)', '카드 크기 조절 (두 번 클릭하면 내용에 맞춤)'), dataset: { cardResize: id },
      onPointerdown: (e) => startResize(e, id),
      onDblclick: () => saveLayout(place(saved(), id, { fit: true })),
    }, GRIP());
    const el = h('section', { className: `start-card start-card-${id}${bare ? ' bare' : ''}`, dataset: { testid: `start-card-${id}`, card: id } },
      bare ? h('span', { className: 'card-handle-float' }, handle)
        : h('h2', null, handle, icon(iconName, 16), h('span', { className: 'start-card-title' }, title), h('span', { className: 'grow' }), extra),
      h('div', { className: 'card-body' }, ...body),
      grip);
    cards[id] = el;
    board.append(el);
    sizes.observe(el);
  };

  // ── Contents (rebuilt when the language changes)
  const tile = (id, iconName, color, label, tip, onClick, flag) => {
    const mark = flag ?? icon(iconName, 20);
    if (!flag) mark.style.color = color;
    return h('button', { type: 'button', className: 'start-tile', title: tip, dataset: { testid: id }, onClick }, flag ? h('span', { className: 'flag-slot' }, mark) : mark, h('b', null, label), h('small', null, tip));
  };
  const button = (id, iconName, label, onClick, { primary = false, title = null } = {}) => h('button', { type: 'button', className: `start-btn${primary ? ' primary' : ''}`, title, dataset: { testid: id }, onClick }, icon(iconName, 16), h('span', null, label));
  const bgTiles = (kinds) => h('div', { className: 'bg-grid fives' }, kinds.map((kind) => {
    const [en, ko, color, path] = BG_NAMES[kind];
    return h('button', { type: 'button', className: `bg-tile${kind === backdropOf(settings) ? ' on' : ''}`, title: t(en, ko), dataset: { bgCard: kind }, onClick: () => setBackground(kind) },
      drawing(`<path d="${path}" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`, 18, '0 0 24 24'), h('span', null, t(en, ko)));
  }));
  // The change between this screen and the workspace, with a small stage that shows it.
  const changeCard = () => {
    const face = (cls, name, ...lines) => h('div', { className: `tp-face ${cls}` }, h('b', null, name), ...lines);
    const row = () => h('i', { className: 'tp-row' }, h('u'), h('u'), h('u'));
    const stage = h('div', { className: 'transition-preview', ariaHidden: 'true', dataset: { testid: 'start-change-preview' } },
      face('tp-start', t('Start', '시작'), row(), row()), face('tp-editor', t('Workspace', '작업 화면'), h('i', { className: 'tp-bar' }), h('i', { className: 'tp-work' }, h('u'), h('s'))));
    const show = () => { playPreview(stage, changeOf(settings)); };
    const set = (key, v) => { settings[key] = v; actions.saveSettings(); show(); };
    const names = changeOptions();
    const now = changeOf(settings);
    const grid = h('div', { className: 'bg-grid sevens', role: 'radiogroup', ariaLabel: t('Screen Change', '화면 전환 효과') }, names.kind.map(([id, name]) => h('button', {
      type: 'button', role: 'radio', ariaChecked: String(id === now.kind), className: `bg-tile${id === now.kind ? ' on' : ''}`, title: name, dataset: { change: id },
      onClick: () => { for (const b of grid.children) { b.classList.toggle('on', b.dataset.change === id); b.ariaChecked = String(b.dataset.change === id); } set('startChange', id); },
    }, drawing(`<path d="${CHANGE_NAMES[id][2]}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`, 16, '0 0 24 24'), h('span', null, name))));
    const pick = (id, label, key, value, options) => h('label', { className: 'start-interval' }, label, h('select', { dataset: { testid: id }, onChange: (e) => set(key, key === 'startChangeMs' ? Number(e.target.value) : e.target.value) }, options.map(([v, name]) => h('option', { value: v, selected: v === String(value) }, name))));
    return h('div', { className: 'transition-card' },
      h('div', { className: 'transition-side' }, stage, h('button', { type: 'button', className: 'start-btn small', dataset: { testid: 'start-change-play' }, onClick: show }, icon('play', 12), h('span', null, t('Preview', '미리 보기')))),
      h('div', { className: 'transition-main' }, grid,
        h('div', { className: 'start-controls' },
          pick('start-change-speed', t('Speed', '속도'), 'startChangeMs', now.duration, names.speed), pick('start-change-ease', t('Movement', '움직임'), 'startChangeEase', now.ease, names.ease), pick('start-change-depth', t('Depth', '깊이감'), 'startChangeDepth', now.depth, names.depth),
          h('label', { className: 'start-check' }, h('input', { type: 'checkbox', checked: settings.startChangeBack !== false, dataset: { testid: 'start-change-back' }, onChange: (e) => { settings.startChangeBack = e.target.checked; actions.saveSettings(); } }), h('span', null, t('Also when coming back here', '시작 화면으로 돌아올 때도'))))));
  };
  const themeTile = (theme) => h('button', {
    type: 'button', className: `bg-tile st-theme-tile${settings.theme === theme.id ? ' on' : ''}`, title: actions.themeName(theme), dataset: { startTheme: theme.id },
    onClick: () => {
      settings.theme = theme.id;
      actions.saveSettings();
      actions.applyTheme();
      root.querySelectorAll('[data-start-theme]').forEach((c) => c.classList.toggle('on', c.dataset.startTheme === theme.id));
      const note = root.querySelector('.start-card-note');
      if (note) note.textContent = actions.themeName(theme);
    },
  }, themeSwatch(theme, 14), h('span', null, actions.themeName(theme)));
  const themeGroup = (mode, iconName, name) => h('section', { className: 'st-theme-group', dataset: { themeKind: mode } },
    h('h3', null, icon(iconName, 14), h('span', null, name)),
    h('div', { className: 'bg-grid st-theme-tiles' }, themesByMode(mode).map(themeTile)));

  const groupWatch = [];
  let gridWatchers = groupWatch;
  const closeLastRow = (grid) => {
    const items = [...grid.children];
    for (const item of items) item.style.gridColumn = '';
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const over = items.length % columns;
    if (items.length && over) items.at(-1).style.gridColumn = `span ${columns - over + 1}`;
  };
  const watchGrids = () => {
    for (const w of gridWatchers) w.disconnect();
    gridWatchers = [];
    for (const grid of board.querySelectorAll('.start-actions, .sample-tiles, .template-grid, .bg-grid')) {
      const check = () => closeLastRow(grid);
      const resized = new ResizeObserver(check);
      resized.observe(grid);
      const changed = new MutationObserver(check);
      changed.observe(grid, { childList: true });
      gridWatchers.push(resized, changed);
      check();
    }
  };
  const baseName = (p) => p.split(/[\\/]/).pop();
  const dirName = (p) => p.slice(0, Math.max(0, p.length - baseName(p).length - 1));
  // The samples by level, each level a group with its own heading and count, as MyUMLMaker groups its samples.
  const LEVEL_ICONS = { beginner: ['tutorial', '#22c55e'], intermediate: ['samples', '#f59e0b'], advanced: ['physics', '#ef4444'] };
  const sampleGroups = () => {
    const host = h('div', { className: 'sample-groups', dataset: { testid: 'sample-groups' } });
    loadSamples().then((list) => {
      replace(host, ...Object.entries(LEVELS).map(([level, name]) => {
        const items = list.filter((s) => s.level === level);
        const [glyph, color] = LEVEL_ICONS[level];
        const mark = icon(glyph, 14);
        mark.style.color = color;
        return h('section', { className: 'sample-group', dataset: { sampleGroup: level, testid: `sample-group-${level}` } },
          h('h3', null, mark, h('span', null, words(name)), h('span', { className: 'sample-count' }, String(items.length))),
          h('div', { className: 'sample-tiles' }, items.map((s) => h('button', {
            type: 'button', className: 'sample-card start-tile', title: `${words(s.title)}\n${words(s.description)}`, dataset: { testid: `sample-${s.id}` }, onClick: () => actions.openSample(s),
          },
          h('img', { src: `./sample/${s.thumb}`, alt: '', loading: 'lazy', draggable: false }),
          h('b', null, words(s.title)),
          h('small', null, s.topics.slice(0, 3).join(', '))))));
      }));
      const note = cards.samples?.querySelector('.start-card-note');
      if (note) note.textContent = String(list.length);
      watchGrids();
    }).catch((error) => replace(host, h('div', { className: 'note-line' }, error.message)));
    return host;
  };
  // New: the starting points Blender offers (General, 2D Animation, Sculpting, VFX, Video Editing) and the workspaces they open.
  const TEMPLATES = [
    ['general', 'prim-cube', '#3b82f6', ['General', '일반'], ['A cube, a light and a camera', '큐브, 조명, 카메라'], () => actions.newProject()],
    ['empty', 'add', '#22c55e', ['Empty Scene', '빈 장면'], ['Nothing at all', '아무것도 없는 장면'], () => actions.newEmpty()],
    ['modeling', 'mesh', '#0ea5e9', ['Modeling', '모델링'], ['The cube in Edit Mode', '편집 모드의 큐브'], () => actions.template('modeling')],
    ['sculpting', 'tool-brush', '#f97316', ['Sculpting', '스컬프팅'], ['A dense sphere and the brushes', '조밀한 구와 브러시'], () => actions.template('sculpting')],
    ['animation', 'ed-timeline', '#a855f7', ['Animation', '애니메이션'], ['Timeline, Dope Sheet and Graph', '타임라인·도프 시트·그래프'], () => actions.template('animation')],
    ['gpencil', 'gpencil', '#ec4899', ['2D Animation', '2D 애니메이션'], ['A Grease Pencil to draw on', '그림을 그릴 그리스 펜슬'], () => actions.template('gpencil')],
    ['shading', 'material', '#eab308', ['Shading', '셰이딩'], ['Materials and their nodes', '재질과 노드'], () => actions.template('shading')],
    ['geonodes', 'mod-nodes', '#14b8a6', ['Geometry Nodes', '지오메트리 노드'], ['Build shapes from nodes', '노드로 모양 만들기'], () => actions.template('geonodes')],
    ['vfx', 'ed-clip', '#64748b', ['VFX', 'VFX'], ['Motion tracking a movie clip', '동영상 모션 트래킹'], () => actions.template('tracking')],
    ['video', 'ed-sequencer', '#ef4444', ['Video Editing', '영상 편집'], ['Strips on the sequencer', '시퀀서의 스트립'], () => actions.template('video')],
  ];
  const INTERVALS = [10, 20, 30, 60, 120, 300];
  const intervalLabel = (n) => (n < 60 ? t(`Every ${n} s`, `${n}초마다`) : t(`Every ${n / 60} min`, `${n / 60}분마다`));
  const build = () => {
    const top = scroller.scrollTop;
    rects = new Map();
    measured = {};
    for (const el of Object.values(cards)) { sizes.unobserve(el); el.remove(); }
    for (const key of Object.keys(cards)) delete cards[key];
    const big = (id, iconName, label, onClick, { primary = false, title = null, extra = null } = {}) => h('button', { type: 'button', className: `start-btn big${primary ? ' primary' : ''}`, title: title ?? label, dataset: { testid: id }, onClick }, icon(iconName, 16), h('span', null, label), extra);
    makeCard('hero', 'home', '', [
      h('img', { className: 'start-icon', src: './icon.png', width: 76, height: 76, alt: '' }),
      h('div', { className: 'start-hero-text' },
        h('h1', null, h('span', null, 'My3DBlender'), h('small', null, `v${__APP_VERSION__}`)),
        h('p', null, t('Modeling, sculpting, nodes, animation, simulation, rendering and video in one program.', '모델링·스컬프팅·노드·애니메이션·시뮬레이션·렌더링·영상 편집을 한 프로그램에서.'))),
      h('div', { className: 'start-hero-actions' },
        h('div', { className: 'start-docs', role: 'group', ariaLabel: t('Help', '도움말') },
          big('start-guide', 'guide', t("User's Guide", '사용 설명서'), () => actions.openDoc('UsersGuide'), { title: t('Everything the program does', '프로그램의 모든 기능') }),
          big('start-tutorial-doc', 'bookmark', t('Tutorial Document', '튜토리얼 문서'), () => actions.openDoc('Tutorial'), { title: t('The tutorial course, written out', '튜토리얼 교재 (문서)') }),
          big('start-tutorial-video', 'video', t('Tutorial Video', '튜토리얼 동영상'), () => actions.openVideo(), { title: t('Watch the tutorial', '튜토리얼을 영상으로 봅니다') })),
        big('start-help', 'help', t('Help', '도움말'), (e) => actions.helpMenu(e.currentTarget), { title: t('Guides, feature coverage and information', '설명서, 기능 구현 현황, 정보'), extra: icon('down', 10) }),
        big('start-tutorial', 'tutorial', t('Start Tutorial', '튜토리얼 시작'), () => actions.startTutorial(), { primary: true, title: t('Learn by doing, step by step', '따라 하며 배우기') })),
    ], { bare: true });
    makeCard('actions', 'grid', t('Shortcuts', '바로 가기'), [h('div', { className: 'start-actions' },
      tile('start-action-open', 'open', '#f59e0b', t('Open...', '열기...'), t('A saved .my3d project', '저장한 .my3d 프로젝트'), () => actions.open()),
      tile('start-import', 'import', '#14b8a6', t('Import...', '가져오기...'), t('.blend, FBX, glTF, USD, OBJ, SVG…', '.blend, FBX, glTF, USD, OBJ, SVG…'), () => actions.importMenu()),
      tile('start-action-samples', 'samples', '#10b981', t('Sample Gallery...', '샘플 모음...'), t('Every sample with its picture', '그림과 함께 보는 모든 샘플'), () => actions.samples()),
      tile('start-action-tutorial', 'tutorial', '#22c55e', t('Start Tutorial', '튜토리얼 시작'), t('Learn by doing, step by step', '기능을 하나씩 따라 해 봅니다'), () => actions.startTutorial()),
      tile('start-action-theme', 'palette', '#a855f7', t('Theme Settings', '테마 설정'), t('Pick a theme and its colours', '테마를 고르고 색을 바꿉니다'), () => actions.preferences('theme')),
      tile('start-action-language', null, null, getLanguage() === 'en' ? '한국어' : 'English', t('Switch between Korean and English', '화면 언어를 바꿉니다'), () => actions.toggleLanguage(), actions.flag()),
      tile('start-action-preferences', 'settings', '#64748b', t('Preferences...', '환경 설정...'), t('Language, themes, keys, add-ons', '언어, 테마, 단축키, 애드온'), () => actions.preferences()),
      tile('start-action-start', 'home', '#f97316', t('Start Screen Settings', '시작 화면 설정'), t('What the start screen shows', '시작 화면에 보일 항목을 정합니다'), () => actions.preferences('start')),
      tile('start-action-about', 'ed-info', '#0ea5e9', t('About...', '프로그램 정보...'), t('Version and who made it', '버전과 만든 사람을 봅니다'), () => actions.about()),
      actions.canExit ? tile('start-action-exit', 'power', '#ef4444', t('Exit', '끝내기'), t('Quit My3DBlender', '프로그램을 닫습니다'), () => actions.exit()) : null,
    )]);
    // Recent: projects, and the folders they are in.
    const recent = actions.recentFiles();
    const folders = [...new Set(recent.map(dirName).filter(Boolean))];
    const sub = (iconName, label, clear) => h('h3', { className: 'start-sub' }, icon(iconName, 14), h('span', null, label), h('span', { className: 'grow' }), clear);
    const clearButton = (id, label, onClick) => h('button', { type: 'button', className: 'start-btn small danger', title: label, dataset: { testid: id }, onClick }, icon('delete', 13), h('span', null, label));
    const empty = (id, text) => h('div', { className: 'start-empty', dataset: { testid: id } }, icon('ed-info', 14), h('span', null, text));
    makeCard('recent', 'clock', t('Recent', '최근 항목'), [
      sub('clock', t('Recent projects', '최근 프로젝트'), recent.length ? clearButton('start-clear-recent', t('Clear', '지우기'), () => { actions.setRecent([]); build(); }) : null),
      recent.length
        ? h('div', { className: 'start-list', dataset: { testid: 'start-recent' } }, recent.map((p) => h('div', { className: 'start-row' },
          h('button', { type: 'button', className: 'start-link', title: p, onClick: () => actions.openRecent(p) }, icon('ed-view3d', 16), h('span', { className: 'name' }, baseName(p).replace(/\.[^.]+$/, '')), h('span', { className: 'path' }, dirName(p))),
          h('button', { type: 'button', className: 'start-row-remove', title: t('Remove from list', '목록에서 제거'), onClick: () => { actions.setRecent(actions.recentFiles().filter((x) => x !== p)); build(); } }, icon('close', 12)))))
        : empty('start-recent-empty', t('No recent projects yet.', '최근에 연 프로젝트가 없습니다.')),
      sub('folder-clock', t('Recent folders', '최근 폴더'), null),
      folders.length
        ? h('div', { className: 'start-list', dataset: { testid: 'start-folders' } }, folders.map((dir) => h('div', { className: 'start-row' },
          h('button', { type: 'button', className: 'start-link', title: dir, onClick: () => actions.open(dir) }, icon('folder', 16), h('span', { className: 'name' }, baseName(dir) || dir), h('span', { className: 'path' }, dir)))))
        : empty('start-folders-empty', t('No recent folders yet.', '최근에 쓴 폴더가 없습니다.')),
    ]);
    makeCard('templates', 'template', t('New', '새로 만들기'), [h('div', { className: 'template-grid', dataset: { testid: 'start-templates' } },
      TEMPLATES.map(([id, glyph, color, name, tip, run]) => tile(`start-template-${id}`, glyph, color, t(...name), t(...tip), run)))],
    { extra: h('span', { className: 'start-card-note' }, String(TEMPLATES.length)) });
    makeCard('samples', 'samples', t('Sample Projects', '샘플 프로젝트'), [sampleGroups()], { extra: h('span', { className: 'start-card-note' }, '') });
    makeCard('theme', 'palette', t('Theme', '테마'), [h('div', { className: 'st-theme-columns' }, themeGroup('dark', 'moon', t('Dark', '어두운 테마')), themeGroup('light', 'sun', t('Light', '밝은 테마')))],
      { extra: h('button', { type: 'button', className: 'start-btn small', title: t('Pick a theme and its colours', '테마를 고르고 색을 바꿉니다'), dataset: { testid: 'start-theme-settings' }, onClick: () => actions.preferences('theme') }, icon('settings', 14), h('span', null, t('Theme Settings', '테마 설정'))) });
    makeCard('background', 'ed-image', t('Moving Background', '움직이는 배경'), [
      h('div', { dataset: { testid: 'bg-cards' } },
        sub('prim-cube', t('3D Scenes', '3D 장면'), null), bgTiles(SCENES),
        sub('gpencil', t('Drawn', '그림'), null), bgTiles(ANIMATIONS)),
      h('div', { className: 'start-controls', dataset: { testid: 'start-bg-controls' } },
        h('button', { type: 'button', className: 'start-btn', title: t('Change the background now', '배경을 지금 바꿉니다'), dataset: { testid: 'start-bg-next' }, onClick: () => nextBackground() }, icon('sync', 14), h('span', null, t('Change Background', '움직이는 배경 바꾸기'))),
        h('div', { className: 'start-range' }, h('span', { className: 'start-range-label' }, icon('ed-timeline', 14), t('Speed', '움직임 속도')),
          rangeStepper({ name: 'start-speed', label: t('Speed', '움직임 속도'), min: 0, max: 300, step: 10, suffix: '%', value: speed(), onChange: (v) => { settings.startBgSpeed = v; actions.saveSettings(); } })),
        h('div', { className: 'start-range' }, h('span', { className: 'start-range-label' }, icon('eye', 14), t('Card opacity', '카드 불투명도')),
          rangeStepper({ name: 'start-opacity', label: t('Card opacity', '카드 불투명도'), min: 20, max: 100, step: 5, suffix: '%', value: opacity(), onChange: (v) => { settings.startCardOpacity = v; actions.saveSettings(); applyOpacity(); } })),
        h('label', { className: 'start-check', title: t('Change the background by itself', '배경을 저절로 바꿉니다') },
          h('input', { type: 'checkbox', checked: Boolean(settings.startBgShuffle), dataset: { testid: 'start-shuffle' }, onChange: (e) => { settings.startBgShuffle = e.target.checked; actions.saveSettings(); runShuffle(); } }),
          h('span', null, t('Auto change', '자동 변경'))),
        h('label', { className: 'start-interval', title: t('How often it changes', '바꾸는 간격') }, icon('clock', 14),
          h('select', { dataset: { testid: 'start-interval' }, onChange: (e) => { settings.startBgInterval = Number(e.target.value); actions.saveSettings(); runShuffle(); } },
            INTERVALS.map((n) => h('option', { value: String(n), selected: n === interval() }, intervalLabel(n)))))),
    ]);
    makeCard('change', 'sync', t('Screen Change', '화면 전환 효과'), [changeCard()], { extra: h('span', { className: 'start-card-note' }, t('Between the start screen and the workspace', '시작 화면과 작업 화면이 바뀔 때')) });
    const tools = h('div', { className: 'start-tools' },
      h('label', { className: 'start-btn start-startup', title: t('Show the start screen at startup', '시작할 때 시작 화면 표시') },
        h('input', { type: 'checkbox', checked: settings.showStart !== false, dataset: { testid: 'start-option' }, onChange: (e) => { settings.showStart = e.target.checked; actions.saveSettings(); } }),
        h('span', null, t('Show at startup', '시작할 때 시작 화면 표시'))),
      button('start-settings', 'settings', t('Start Screen Settings', '시작 화면 설정'), () => actions.preferences('start')),
      button('start-arrange', 'grid', t('Auto Arrange', '자동 정렬'), () => saveLayout(autoArrange(START_CARDS, DEFAULT_SPAN, measured)), { title: t('Put the cards back in their default arrangement', '카드를 기본 배치로 정렬합니다') }));
    // A first visit: the tutorial is offered until it has been finished once.
    const banner = settings.tutorialDone ? null : h('div', { className: 'start-banner', dataset: { testid: 'start-banner' } },
      icon('bulb', 16), h('span', { className: 'grow' }, t('New here? The tutorial walks through the program step by step (any time: Help › Tutorial).', '처음이세요? 튜토리얼이 프로그램을 차례로 따라 해 보게 합니다 (언제든 도움말 › 튜토리얼).')),
      h('button', { type: 'button', className: 'start-btn small', dataset: { testid: 'start-banner-go' }, onClick: () => actions.startTutorial() }, icon('play', 12), h('span', null, t('Start', '시작하기'))));
    const footer = h('footer', { className: 'start-foot', dataset: { testid: 'start-footer' } },
      icon('ed-info', 14),
      h('span', { className: 'grow' }, `My3DBlender v${__APP_VERSION__}`),
      h('span', { className: 'muted', dataset: { testid: 'start-author' } }, '© SHKWON(knix008@naver.com)'));
    replace(scroller, h('div', { className: 'start-inner' }, tools, banner, board, footer));
    render();
    watchGrids();
    measure();
    scroller.scrollTop = top;
  };

  let open = false;
  return {
    root,
    show() {
      open = true;
      root.inert = false;
      root.style.display = '';
      applyOpacity();
      build();
      scroller.scrollTop = 0;
      backdrop.show(backdropOf(settings));
      runShuffle();
    },
    /** It is on its way out: shown until hide(), and no more to be used. */
    leave() { open = false; root.inert = true; clearInterval(shuffleTimer); },
    hide() {
      open = false;
      root.style.display = 'none';
      clearInterval(shuffleTimer);
      backdrop.destroy();
    },
    rebuild: () => build(),
    /** The preferences changed something this screen shows. */
    sync() {
      applyOpacity();
      if (open) { backdrop.show(backdropOf(settings)); runShuffle(); build(); }
    },
    isOpen: () => open,
  };
}
