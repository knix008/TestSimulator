// The slide show's tools: the pointer (or none), the laser, the pen, the highlighter and the eraser on the
// slide, a black or white screen, and a closer look at a part of the slide. Mouse, touch and pen: a finger
// taps to go on and swipes between slides, two fingers zoom, a pen writes at once.
// Strokes are kept for each slide in its own units (points), so they can stay on the slides afterwards.
import { drawInk, eraseStrokes, inkState, inkSurface, INK_COLORS, HIGHLIGHT_COLORS } from '../ui/ink.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const TOOLS = [['arrow', 'shPointer', 'Ctrl+A'], ['laser', 'shLaser', 'Ctrl+L'], ['pen', 'inkPen', 'Ctrl+P'], ['highlighter', 'inkHighlighter', 'Ctrl+I'], ['eraser', 'inkEraser', 'Ctrl+E']];
const DRAWING = new Set(['pen', 'highlighter', 'eraser']);

/**
 * `root`: the show, `stage`: the box the slides are in (its layout size is the slide's), `width`: the slide's
 * width in points, `slide()`: the index of the slide shown (null: none), next/prev: go on and back,
 * blank(color|null), captions: { list(), choice(), choose(i) }.
 */
export function showTools({ root, stage, width, slide, next, prev, blank, captions, penColor = '', laserColor = '' }) {
  const strokes = new Map(); // slide index → strokes
  const state = { ...inkState(), color: penColor || '#c00000', width: 3, highlightWidth: 16 };
  let tool = 'arrow';
  let pointer = 'auto'; // 'auto' (hides when it rests) | 'shown' | 'hidden'
  let view = { k: 1, x: 0, y: 0 };
  let picking = false;
  let surface = null;

  const ink = document.createElement('canvas');
  ink.className = 'show-ink';
  const laser = document.createElement('div');
  laser.className = 'show-laser';
  if (laserColor) laser.style.setProperty('--laser', laserColor);
  const lens = document.createElement('div');
  lens.className = 'show-lens';
  const bar = document.createElement('div');
  bar.className = 'show-tools';
  root.append(laser, lens);
  root.querySelector('.show-hud').insertBefore(bar, root.querySelector('.show-hud [data-show="end"]'));

  const scale = () => stage.clientWidth / width;
  const here = () => strokes.get(slide()) ?? [];
  const keep = (list) => { if (slide() === null) return; if (list.length) strokes.set(slide(), list); else strokes.delete(slide()); };

  /** The slide's strokes on their canvas (kept above the slides). */
  function redraw() {
    if (stage.lastElementChild !== ink && !surface) stage.append(ink);
    else if (surface) stage.insertBefore(ink, surface.canvas);
    const ratio = (globalThis.devicePixelRatio || 1) * Math.min(3, view.k);
    ink.width = Math.round(stage.clientWidth * ratio);
    ink.height = Math.round(stage.clientHeight * ratio);
    const g = ink.getContext('2d');
    g.scale(ratio * scale(), ratio * scale());
    for (const s of here()) drawInk(g, s);
  }

  const toPoint = (event) => { const b = stage.getBoundingClientRect(); return { x: ((event.clientX - b.left) / b.width) * width, y: ((event.clientY - b.top) / b.height) * width * (stage.clientHeight / stage.clientWidth) }; };

  function setTool(id) {
    tool = id;
    surface?.close();
    surface = null;
    root.classList.toggle('drawing', DRAWING.has(id));
    root.classList.toggle('lasering', id === 'laser');
    laser.style.display = 'none';
    if (DRAWING.has(id)) {
      state.tool = id;
      surface = inkSurface(stage, {
        tool: () => state,
        toPoint,
        toScreen: (p) => ({ x: p.x * scale(), y: p.y * scale() }),
        scale,
        onStroke: (s) => { keep([...here(), s]); redraw(); },
        onErase: (at, r) => { const rest = eraseStrokes(here(), at, (r + 3) / (scale() * view.k), state.erase); if (rest) { keep(rest); redraw(); } },
      });
      surface.canvas.dataset.tool = id;
    }
    redraw();
    drawBar();
  }

  function drawBar() {
    const button = (attr, glyph, label, on, key = '') => `<button type="button" ${attr} class="${on ? 'on' : ''}" aria-pressed="${on}" title="${escapeHtml(`${label}${key ? ` (${key})` : ''}`)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
    const mark = tool === 'highlighter';
    const colors = tool === 'pen' || mark ? (mark ? HIGHLIGHT_COLORS : [...new Set([penColor || '#c00000', '#c00000', ...INK_COLORS.filter((c) => c !== '#c00000').slice(0, 4), '#ffffff'])].slice(0, 6)) : [];
    const list = captions.list();
    bar.innerHTML = `<span class="show-sep"></span>${TOOLS.map(([id, glyph, key]) => button(`data-tool="${id}"`, glyph, t(`show.${id}`), tool === id, key)).join('')}
      ${colors.map((c) => `<button type="button" class="show-color ${(mark ? state.highlight : state.color) === c ? 'on' : ''}" data-color="${c}" style="--mode-color:${c}" title="${c}" aria-label="${c}"></button>`).join('')}
      ${button('data-do="clear"', 'shInkClear', t('show.clear'), false, 'E')}<span class="show-sep"></span>
      ${button('data-do="hide"', 'shPointerHide', t('show.hidePointer'), pointer === 'hidden', 'Ctrl+H')}
      ${button('data-do="black"', 'shBlack', t('show.black'), false, 'B')}${button('data-do="white"', 'shWhite', t('show.white'), false, 'W')}
      ${button('data-do="zoom"', 'shZoomPart', t('show.zoom'), picking || view.k > 1, 'Z')}
      ${list.length ? button('data-do="captions"', 'drCaptions', `${t('draw.captions')}: ${list[captions.choice()] ?? t('sheet.none')}`, captions.choice() >= 0, 'C') : ''}<span class="show-sep"></span>`;
  }

  function setPointer(mode) {
    pointer = mode;
    root.classList.toggle('no-pointer', mode === 'hidden');
    root.classList.toggle('pointer-shown', mode === 'shown');
    drawBar();
  }

  // ───────────────────────── a closer look

  const apply = () => {
    const [w, h] = [stage.clientWidth, stage.clientHeight];
    view.x = Math.min(0, Math.max(w - w * view.k, view.x));
    view.y = Math.min(0, Math.max(h - h * view.k, view.y));
    stage.style.transformOrigin = '0 0';
    stage.style.transform = view.k > 1 ? `translate(${view.x}px, ${view.y}px) scale(${view.k})` : '';
    root.classList.toggle('zoomed', view.k > 1);
  };
  /** Zooms to `k` keeping the point (px in the stage's box on the screen) where it is, or in the middle. */
  function zoomTo(k, at = null, center = false) {
    const [w, h] = [stage.clientWidth, stage.clientHeight];
    const p = at ?? { x: w / 2, y: h / 2 };
    const on = { x: (p.x - view.x) / view.k, y: (p.y - view.y) / view.k };
    view.k = Math.min(6, Math.max(1, k));
    view.x = (center ? w / 2 : p.x) - on.x * view.k;
    view.y = (center ? h / 2 : p.y) - on.y * view.k;
    apply();
    pickZoom(false);
    redraw();
  }
  function pickZoom(on) {
    picking = on;
    root.classList.toggle('picking', on);
    lens.style.display = 'none';
    drawBar();
  }
  const local = (event) => { const b = stage.getBoundingClientRect(); return { x: event.clientX - (b.left - view.x), y: event.clientY - (b.top - view.y) }; };

  // ───────────────────────── mouse, touch and pen

  let quiet = 0; // clicks right after a gesture are not "go on"
  const fingers = new Map();
  let pinch = null;
  root.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.show-hud, .show-side')) return;
    if (event.pointerType === 'pen' && !DRAWING.has(tool) && !picking && event.button === 0 && slide() !== null) {
      // A pen writes at once; its first stroke begins here.
      setTool((event.buttons & 32) !== 0 ? 'eraser' : 'pen');
      surface.canvas.dispatchEvent(new PointerEvent('pointerdown', event));
      quiet = Date.now();
      return;
    }
    if (event.pointerType === 'touch') {
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, at: Date.now() });
      if (fingers.size === 2) { const [a, b] = [...fingers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k }; }
      return;
    }
    if (view.k > 1 && !DRAWING.has(tool) && !picking && event.button === 0) {
      const from = { ...view, px: event.clientX, py: event.clientY };
      const move = (e) => { if (Math.hypot(e.clientX - from.px, e.clientY - from.py) > 4) quiet = Date.now(); view.x = from.x + e.clientX - from.px; view.y = from.y + e.clientY - from.py; apply(); };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
      addEventListener('pointermove', move); addEventListener('pointerup', up);
    }
  }, true);
  root.addEventListener('pointermove', (event) => {
    if (tool === 'laser' && !event.target.closest('.show-hud')) Object.assign(laser.style, { display: 'block', left: `${event.clientX}px`, top: `${event.clientY}px` });
    else laser.style.display = 'none';
    if (picking) {
      const b = stage.getBoundingClientRect();
      const [w, h] = [b.width / 2, b.height / 2];
      const x = Math.min(b.right - w, Math.max(b.left, event.clientX - w / 2)); const y = Math.min(b.bottom - h, Math.max(b.top, event.clientY - h / 2));
      Object.assign(lens.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    }
    const f = fingers.get(event.pointerId);
    if (!f) return;
    const [dx, dy] = [event.clientX - f.x, event.clientY - f.y];
    f.x = event.clientX; f.y = event.clientY;
    if (pinch && fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      quiet = Date.now();
      zoomTo((pinch.k * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(20, pinch.d), local({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }));
    } else if (view.k > 1 && !DRAWING.has(tool)) { view.x += dx; view.y += dy; if (Math.hypot(f.x - f.x0, f.y - f.y0) > 6) quiet = Date.now(); apply(); }
  });
  const lift = (event) => {
    const f = fingers.get(event.pointerId);
    if (!f) return;
    fingers.delete(event.pointerId);
    if (pinch) { if (!fingers.size) pinch = null; quiet = Date.now(); return; }
    if (view.k > 1 || DRAWING.has(tool) || event.type === 'pointercancel') return;
    const [dx, dy] = [event.clientX - f.x0, event.clientY - f.y0];
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - f.at < 900) { quiet = Date.now(); if (dx < 0) next(); else prev(); }
  };
  root.addEventListener('pointerup', lift);
  root.addEventListener('pointercancel', lift);

  const act = {
    clear: () => { keep([]); redraw(); },
    hide: () => setPointer(pointer === 'hidden' ? 'auto' : 'hidden'),
    black: () => blank('#000'),
    white: () => blank('#fff'),
    zoom: () => { if (view.k > 1) zoomTo(1); else { if (DRAWING.has(tool) || tool === 'laser') setTool('arrow'); pickZoom(!picking); } },
    captions: () => { const n = captions.list().length; captions.choose(captions.choice() + 1 >= n ? -1 : captions.choice() + 1); drawBar(); },
  };
  bar.addEventListener('click', (event) => {
    const b = event.target.closest('button');
    if (!b) return;
    event.stopPropagation();
    b.blur();
    if (b.dataset.tool) setTool(b.dataset.tool);
    if (b.dataset.color) { if (tool === 'highlighter') state.highlight = b.dataset.color; else state.color = b.dataset.color; drawBar(); }
    if (b.dataset.do) act[b.dataset.do]();
  });
  drawBar();

  return {
    strokes,
    redraw,
    tool: () => tool,
    zoom: () => view.k,
    refreshBar: drawBar,
    /** Another slide: its own strokes, the whole of it. */
    slideShown() { view = { k: 1, x: 0, y: 0 }; apply(); if (picking) pickZoom(false); if (surface && surface.canvas.parentElement !== stage) stage.append(surface.canvas); redraw(); drawBar(); },
    /** The stage was emptied (the end, another window size). */
    emptied() { stage.append(ink); if (surface) stage.append(surface.canvas); },
    /** A click that is not "go on": after a gesture, while drawing, or to pick the part to zoom into. */
    takesClick(event) {
      if (picking) { zoomTo(2, local(event), true); return true; }
      return DRAWING.has(tool) || Date.now() - quiet < 350;
    },
    /** Right click, Escape: back from a tool first. */
    back() {
      if (picking) { pickZoom(false); return true; }
      if (tool !== 'arrow') { setTool('arrow'); return true; }
      if (view.k > 1) { zoomTo(1); return true; }
      return false;
    },
    key(event) {
      const k = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        const id = { a: 'arrow', l: 'laser', p: 'pen', i: 'highlighter', e: 'eraser' }[k];
        if (id) { if (id === 'arrow') setPointer('shown'); setTool(tool === id ? 'arrow' : id); return true; }
        if (k === 'h') { setPointer('hidden'); return true; }
        if (k === 'u') { setPointer('auto'); return true; }
        return true;
      }
      if (k === 'e') { act.clear(); return true; }
      if (k === 'z') { act.zoom(); return true; }
      if (k === 'c' && captions.list().length) { act.captions(); return true; }
      if (k === '+' || k === '=') { zoomTo(view.k * 1.5); return true; }
      if (k === '-') { zoomTo(view.k / 1.5 < 1.05 ? 1 : view.k / 1.5); return true; }
      return false;
    },
    wheel(event) { if (!event.ctrlKey && view.k === 1) return false; zoomTo(view.k * (event.deltaY < 0 ? 1.2 : 1 / 1.2), local(event)); return true; },
    close() { surface?.close(); },
  };
}
