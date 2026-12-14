// Ink Replay (package draw): plays back how the selected ink (or all ink on the slide) was drawn,
// stroke by stroke with its recorded timing — Rewind, Play / Pause, Forward and a scrub bar.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { resolveColor } from '../core/model.js';
import { canvas } from '../editor/canvas.js';
import { icon } from '../editor/uiIcons.js';
import { inkTargets } from './drawMode.js';
import { strokesAt, replayStrokes, inkDuration } from './inkGeom.js';
import { inkSvgBody } from '../render/ink.js';

let bar = null;
let st = null;   // { items: [{ id, el, strokes, start, dur }], total, t, playing, raf, last }

function timeline() {
  let acc = 0;
  const items = inkTargets().map((el) => {
    const strokes = replayStrokes(el.strokes, { total: 1200 });
    const dur = Math.max(1, inkDuration(strokes));
    const it = { id: el.id, el, strokes, start: acc, dur };
    acc += dur + 250;
    return it;
  });
  return { items, total: Math.max(1, acc - 250) };
}

function paint() {
  if (!st) return;
  const theme = store.doc?.theme;
  for (const it of st.items) {
    const svg = canvas.elNode(it.id)?.querySelector('svg.ink-svg');
    if (!svg) continue;
    const local = st.t - it.start;
    svg.innerHTML = inkSvgBody(it.el, { idPrefix: `rp-${it.id}`, hit: false, resolve: (c) => resolveColor(c, theme), strokes: local >= it.dur ? it.strokes : strokesAt(it.strokes, Math.max(-1, local)) });
  }
  if (bar) {
    const p = Math.min(1, st.t / st.total);
    bar.querySelector('.rp-range').value = String(Math.round(p * 1000));
    bar.dataset.progress = p.toFixed(3);
    bar.querySelector('.rp-play').innerHTML = icon(st.playing ? 'drawPause' : 'drawPlay');
    bar.querySelector('.rp-play').title = st.playing ? t('draw.pause') : t('draw.play');
    bar.querySelector('.rp-time').textContent = `${(st.t / 1000).toFixed(1)} / ${(st.total / 1000).toFixed(1)} s`;
  }
}
function loop(now) {
  if (!st?.playing) return;
  st.t += now - st.last;
  st.last = now;
  if (st.t >= st.total) { st.t = st.total; st.playing = false; }
  paint();
  if (st.playing) st.raf = requestAnimationFrame(loop);
}
export function play() {
  if (!st) return;
  if (st.t >= st.total) st.t = 0;
  st.playing = true;
  st.last = performance.now();
  cancelAnimationFrame(st.raf);
  st.raf = requestAnimationFrame(loop);
  paint();
}
export function pause() { if (!st) return; st.playing = false; cancelAnimationFrame(st.raf); paint(); }
export function seek(ms) { if (!st) return; st.t = Math.max(0, Math.min(st.total, ms)); paint(); }
/** Rewind / Forward: to the start / end of the previous / next stroke. */
export function step(dir) {
  if (!st) return;
  pause();
  const marks = [0, st.total];
  for (const it of st.items) for (const s of it.strokes) { marks.push(it.start + (s.pts[0][3] ?? 0), it.start + (s.pts.at(-1)[3] ?? 0)); }
  const uniq = [...new Set(marks.map((m) => Math.round(m)))].sort((a, b) => a - b);
  const cur = Math.round(st.t);
  seek(dir < 0 ? [...uniq].reverse().find((m) => m < cur - 1) ?? 0 : uniq.find((m) => m > cur + 1) ?? st.total);
}

export function openReplay() {
  closeReplay();
  const tl = timeline();
  if (!tl.items.length) return false;
  st = { ...tl, t: 0, playing: false, raf: 0, last: 0 };
  bar = document.createElement('div');
  bar.id = 'ink-replay';
  bar.className = 'ink-replay';
  const btn = (cls, ic, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = `toolbar-btn ${cls}`; b.innerHTML = icon(ic); b.title = title; b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', fn); return b; };
  const range = document.createElement('input');
  range.type = 'range'; range.min = '0'; range.max = '1000'; range.value = '0'; range.className = 'rp-range';
  range.addEventListener('input', () => { pause(); seek((Number(range.value) / 1000) * st.total); });
  const time = document.createElement('span'); time.className = 'rp-time';
  const title = document.createElement('span'); title.className = 'rp-title'; title.innerHTML = `${icon('drawReplay')}<span>${t('draw.replay')}</span>`;
  bar.append(title, btn('rp-rew', 'drawRewind', t('draw.rewind'), () => step(-1)), btn('rp-play', 'drawPlay', t('draw.play'), () => (st.playing ? pause() : play())), btn('rp-fwd', 'drawForward', t('draw.forward'), () => step(1)), range, time,
    btn('rp-close dlg-x', 'close', t('btn.close'), () => closeReplay()));
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeReplay(); } });
  document.getElementById('editor-area').appendChild(bar);
  paint();
  play();
  return true;
}
export function closeReplay() {
  if (st) { cancelAnimationFrame(st.raf); st = null; canvas.render(); }
  bar?.remove();
  bar = null;
}
export const replayOpen = () => !!st;

export function initReplay() {
  store.on('slide', () => closeReplay());
  store.on('doc', () => closeReplay());
  store.on('change', () => { if (st && !st.playing) closeReplay(); });
}
