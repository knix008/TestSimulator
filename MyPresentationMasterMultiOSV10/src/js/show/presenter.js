// Presenter view: current slide (live), next slide, notes, timer, clock, slide strip and
// the controls. Commands go to the audience ('show-cmd'); its state comes back ('show-state').
import { slideNotesHtml } from '../textmore/notesRender.js';   // package textmore
import { emitEvent, listenEvent } from '../io/platform.js';
import { base64ToBytes, formatTime } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';
import { renderSlide } from '../render/render.js';
import { buildSteps } from './engine.js';
import { presenterInk } from './presenterInk.js';   // pen / highlighter / eraser on the preview, colours
import { icon } from '../editor/uiIcons.js';
import { presenterTts } from '../tts/presenterTts.js';   // package tts: narration buttons, sentence highlight
import { attachPresenterRemote } from './remote.js';   // package remote: presenter remotes (USB pointers)

const $ = (id) => document.getElementById(id);
let doc = null, urls = new Map(), state = { index: 0, step: 0, steps: 1 }, lang = 'ko';
let t0 = performance.now(), paused = 0, pauseAt = null;
let notesSize = Number(localStorage.getItem('msm.notesSize') || 20);
const L = (ko, en) => (lang === 'en' ? en : ko);
const cmd = (c, extra = {}) => emitEvent('show-cmd', { cmd: c, ...extra });

function scaled(slide, host) {
  host.innerHTML = '';
  if (!slide) return;
  const el = renderSlide(slide, doc, { mode: 'thumb', mediaUrl: (id) => urls.get(id) || '' });
  const W = host.clientWidth, H = host.clientHeight || W * doc.size.h / doc.size.w;
  const k = Math.min(W / doc.size.w, H / doc.size.h);
  el.style.transformOrigin = '0 0';
  el.style.transform = `translate(${(W - doc.size.w * k) / 2}px, ${(H - doc.size.h * k) / 2}px) scale(${k})`;
  el.style.position = 'absolute';
  host.appendChild(el);
  return { el, k };
}

function visibleOrder() { return Array.isArray(state.order) && state.order.length ? state.order : doc.slides.map((s, i) => i).filter((i) => !doc.slides[i].hidden || i === state.index); }
/** Dim what the audience does not see yet after build step `upTo` (show package). */
function buildState(host, slide, upTo, dimTo = '0.12') {
  const shown = new Set(), hidden = new Set();
  buildSteps(slide).forEach((st, i) => { for (const a of st) { if (a.kind === 'media' || a.unit != null && a.unit > 0) continue; if (i <= upTo) { if (a.kind === 'exit') { hidden.add(a.target); shown.delete(a.target); } else { shown.add(a.target); hidden.delete(a.target); } } else if (a.kind === 'entrance' && !shown.has(a.target)) hidden.add(a.target); } });
  for (const id of hidden) { const n = host.querySelector(`.el[data-id="${CSS.escape(id)}"]`); if (n) n.style.opacity = dimTo; }
}
let zoomMode = false, zoomOn = false;

function draw() {
  if (!doc) return;
  const cur = doc.slides[state.index];
  scaled(cur, $('pv-current'));
  // builds not yet shown are hidden in the current preview (what the audience sees)
  buildState($('pv-current'), cur, state.step);
  pvInk?.paint();
  const sw = $('pv-inkopt').querySelector('.pv-sw'); if (sw) sw.style.background = state.tool === 'highlighter' ? state.highlighterColor : state.penColor;
  const order = visibleOrder();
  const pos = order.indexOf(state.index);
  const nextIdx = state.step + 1 < state.steps ? state.index : order[pos + 1];
  scaled(nextIdx != null ? doc.slides[nextIdx] : null, $('pv-next'));
  // next build preview: the current slide one build further; the next slide before its builds
  if (nextIdx != null) buildState($('pv-next'), doc.slides[nextIdx], nextIdx === state.index ? state.step + 1 : 0, '0');
  if (nextIdx == null) $('pv-next').innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#888">${L('쇼의 끝', 'End of Show')}</div>`;
  $('pv-next-label').textContent = state.step + 1 < state.steps ? L('다음 빌드', 'Next Build') : L('다음 슬라이드', 'Next Slide');
  $('pv-notes').innerHTML = slideNotesHtml(cur, { theme: doc.theme });   // package textmore: formatted notes
  $('pv-count').textContent = `${visibleOrder().indexOf(state.index) + 1} / ${visibleOrder().length}`;
  $('pv-step').textContent = state.steps > 1 ? `${L('빌드', 'Build')} ${state.step} / ${state.steps - 1}` : '';
  $('pv-cur-label').textContent = state.ended ? L('쇼의 끝', 'End of Show') : L('현재 슬라이드', 'Current Slide');
  for (const [id, on] of [['pv-pen', state.tool === 'pen'], ['pv-laser', state.tool === 'laser'], ['pv-black', state.mode === 'black'], ['pv-white', state.mode === 'white'], ['pv-hl', state.tool === 'highlighter'], ['pv-eraser', state.tool === 'eraser'], ['pv-subs', !!state.subtitles], ['pv-zoom', zoomMode || state.zoom > 1], ['pv-all', !$('pv-grid').hidden]]) $(id).classList.toggle('on', !!on);
  $('pv-pause').innerHTML = icon(pauseAt ? 'play' : 'pause'); $('pv-pause').title = pauseAt ? L('다시 시작', 'Resume') : L('일시 정지', 'Pause');
  for (const th of document.querySelectorAll('.pv-thumb')) th.classList.toggle('on', Number(th.dataset.i) === state.index);
  document.querySelector('.pv-thumb.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}

function strip() {
  const box = $('pv-strip');
  box.innerHTML = '';
  doc.slides.forEach((s, i) => {
    const th = document.createElement('div');
    th.className = `pv-thumb${s.hidden ? ' hid' : ''}`;
    th.dataset.i = i;
    th.style.height = `${150 * doc.size.h / doc.size.w}px`;
    const el = renderSlide(s, doc, { mode: 'thumb', mediaUrl: (id) => urls.get(id) || '' });
    el.style.transformOrigin = '0 0'; el.style.transform = `scale(${150 / doc.size.w})`; el.style.position = 'absolute';
    th.appendChild(el);
    th.insertAdjacentHTML('beforeend', `<span>${i + 1}</span>`);
    th.addEventListener('click', () => cmd('goto', { index: i }));
    box.appendChild(th);
  });
}

function labels() {
  const set = (id, ic, text, title) => { const b = $(id); b.innerHTML = `${icon(ic)}${text ? `<span>${text}</span>` : ''}`; b.title = title || text; };
  set('pv-prev', 'chevronLeft', L('이전', 'Previous'));
  set('pv-next-btn', 'chevronRight', L('다음', 'Next'));
  set('pv-pen', 'pen', '', L('펜 (D)', 'Pen (D)'));
  set('pv-laser', 'laser', '', L('레이저 포인터 (L)', 'Laser Pointer (L)'));
  set('pv-erase', 'eraser', '', L('잉크 지우기 (E)', 'Erase Ink (E)'));
  set('pv-black', 'blackScreen', '', L('검은 화면 (B)', 'Black Screen (B)'));
  set('pv-white', 'whiteScreen', '', L('흰 화면 (W)', 'White Screen (W)'));
  set('pv-hl', 'highlight', '', L('형광펜 (I)', 'Highlighter (I)'));
  set('pv-eraser', 'eraser', '', L('지우개', 'Eraser'));
  $('pv-inkopt').innerHTML = '<span class="pv-sw" style="display:inline-block;width:16px;height:16px;border-radius:50%;border:2px solid #fff;background:#ff3b30"></span>'; $('pv-inkopt').title = L('잉크 색과 굵기', 'Ink colour and width');
  set('pv-all', 'sorter', '', L('모든 슬라이드 보기 (G)', 'See All Slides (G)'));
  set('pv-zoom', 'zoomIn', '', L('슬라이드 확대 (+)', 'Zoom into the Slide (+)'));
  set('pv-subs', 'subtitles', '', L('자막 켜기/끄기 (J)', 'Toggle Subtitles (J)'));
  set('pv-end', 'close', L('쇼 마치기', 'End Show'));
  $('pv-pause').innerHTML = icon('pause'); $('pv-pause').title = L('일시 정지', 'Pause');
  $('pv-reset').innerHTML = icon('refresh'); $('pv-reset').title = L('타이머 초기화', 'Reset Timer');
  $('pv-notes-label').textContent = L('노트', 'Notes');
  $('pv-hint').textContent = L('→/Space 다음 · ← 이전 · B/W 화면 · G 모든 슬라이드 · J 자막 · 숫자+Enter 이동 · Esc 끝', '→/Space next · ← previous · B/W screen · G all slides · J subtitles · number+Enter go to · Esc end');
}

function tick() {
  const now = performance.now();
  const el = (pauseAt ?? now) - t0 - paused;
  $('pv-elapsed').textContent = formatTime(el / 1000);
  $('pv-clock').textContent = new Date().toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
}

listenEvent('show-load', (p) => {
  if (doc || !p) return;
  lang = p.lang || 'ko';
  document.documentElement.lang = lang;
  doc = normalizeDoc(p.doc);
  for (const m of p.media || []) urls.set(m.id, URL.createObjectURL(new Blob([base64ToBytes(m.b64)], { type: m.mime })));
  state.index = p.from || 0;
  $('pv-title').textContent = doc.title || 'MySpeechMaster';
  document.documentElement.style.setProperty('--notes-size', `${notesSize}px`);
  labels();
  strip();
  draw();
  attachPresenterRemote(p.opts?.remote, cmd, { typing: () => !!typed, overlayOpen: () => !$('pv-grid').hidden });   // package remote
  try { window.focus(); } catch { /* */ }
});
listenEvent('show-state', (s) => { if (!s) return; state = s; draw(); });
listenEvent('show-end', () => window.close());

$('pv-prev').addEventListener('click', () => cmd('prev'));
$('pv-next-btn').addEventListener('click', () => cmd('next'));
$('pv-pen').addEventListener('click', () => cmd('pen'));
$('pv-laser').addEventListener('click', () => cmd('laser'));
$('pv-erase').addEventListener('click', () => cmd('clearInk'));
$('pv-black').addEventListener('click', () => cmd('black'));
$('pv-white').addEventListener('click', () => cmd('white'));
// show package: highlighter, see all slides, zoom into the slide, subtitles
$('pv-hl').addEventListener('click', () => cmd('highlighter'));
$('pv-eraser').addEventListener('click', () => cmd('eraser'));
const pvInk = presenterInk($('pv-current'), () => state, () => doc, cmd);
$('pv-inkopt').addEventListener('click', (e) => pvInk.menu(e.currentTarget));
listenEvent('show-ink', (i) => { if (i?.slide) pvInk.set(i.slide, i.strokes); });
$('pv-subs').addEventListener('click', () => cmd('subtitles'));
function toggleGrid(on = $('pv-grid').hidden) {
  const g = $('pv-grid');
  g.hidden = !on;
  if (on) {
    g.innerHTML = '';
    doc.slides.forEach((s, i) => {
      const th = document.createElement('div');
      th.className = `pv-thumb${s.hidden ? ' hid' : ''}${i === state.index ? ' on' : ''}`;
      th.dataset.i = i;
      th.style.aspectRatio = `${doc.size.w} / ${doc.size.h}`;
      g.appendChild(th);
      requestAnimationFrame(() => { const el = renderSlide(s, doc, { mode: 'thumb', mediaUrl: (id) => urls.get(id) || '' }); const k = th.clientWidth / doc.size.w; el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${k})`; th.appendChild(el); th.insertAdjacentHTML('beforeend', `<span>${i + 1}</span>`); });
      th.addEventListener('click', () => { cmd('goto', { index: i }); toggleGrid(false); });
    });
  }
  draw();
}
$('pv-all').addEventListener('click', () => toggleGrid());
$('pv-zoom').addEventListener('click', () => { if (zoomOn) { zoomOn = false; zoomMode = false; cmd('zoomAt', { p: { k: 1 } }); } else zoomMode = !zoomMode; $('pv-current').classList.toggle('zoom-mode', zoomMode); draw(); });
$('pv-current').addEventListener('click', (e) => {
  if (!zoomMode) return;
  const sl = $('pv-current').querySelector('.slide');
  if (!sl) return;
  const r = sl.getBoundingClientRect();
  zoomOn = true; zoomMode = false;
  $('pv-current').classList.remove('zoom-mode');
  cmd('zoomAt', { p: { k: 2, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height } });
});
$('pv-end').addEventListener('click', () => cmd('end'));
$('pv-pause').addEventListener('click', () => { if (pauseAt) { paused += performance.now() - pauseAt; pauseAt = null; } else pauseAt = performance.now(); draw(); });
$('pv-reset').addEventListener('click', () => { t0 = performance.now(); paused = 0; pauseAt = null; });
$('pv-font-up').addEventListener('click', () => { notesSize = Math.min(60, notesSize + 2); localStorage.setItem('msm.notesSize', notesSize); document.documentElement.style.setProperty('--notes-size', `${notesSize}px`); });
$('pv-font-down').addEventListener('click', () => { notesSize = Math.max(10, notesSize - 2); localStorage.setItem('msm.notesSize', notesSize); document.documentElement.style.setProperty('--notes-size', `${notesSize}px`); });
// laser over the current-slide preview → shown on the audience screen
$('pv-current').addEventListener('pointermove', (e) => {
  if (state.tool !== 'laser') return;
  const sl = $('pv-current').querySelector('.slide');
  if (!sl) return;
  const r = sl.getBoundingClientRect();
  cmd('laserAt', { p: { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height } });
});
$('pv-current').addEventListener('pointerleave', () => cmd('laserAt', { p: null }));

let typed = '';
addEventListener('keydown', (e) => {
  if (/^\d$/.test(e.key)) { typed += e.key; return; }
  if (e.key === 'Enter' && typed) { cmd('goto', { index: Number(typed) - 1 }); typed = ''; return; }
  typed = '';
  if (e.key === 'g' || e.key === 'G') { toggleGrid(); return; }
  if (e.key === 'Escape' && !$('pv-grid').hidden) { toggleGrid(false); return; }
  if (e.key === '+' || e.key === '=') { $('pv-zoom').click(); return; }
  const map = { i: 'highlighter', I: 'highlighter', j: 'subtitles', J: 'subtitles', ArrowRight: 'next', ArrowDown: 'next', PageDown: 'next', ' ': 'next', Enter: 'next', ArrowLeft: 'prev', ArrowUp: 'prev', PageUp: 'prev', Backspace: 'prev', b: 'black', B: 'black', w: 'white', W: 'white', l: 'laser', L: 'laser', d: 'pen', D: 'pen', e: 'clearInk', E: 'clearInk', m: 'narration', M: 'narration', Escape: 'end' };
  if (map[e.key]) { e.preventDefault(); cmd(map[e.key]); }
});
presenterTts({ after: $('pv-subs'), notes: $('pv-notes'), lang: () => lang });   // package tts
addEventListener('resize', () => draw());
setInterval(tick, 500);
emitEvent('show-hello', { role: 'presenter' });
setTimeout(() => { if (!doc) emitEvent('show-hello', { role: 'presenter' }); }, 800);
setTimeout(() => { if (!doc) emitEvent('show-hello', { role: 'presenter' }); }, 2500);
// theme of the app (dark look by default)
try { const s = JSON.parse(localStorage.getItem('msm.settings') || '{}'); if (s.lang) lang = s.lang; } catch { /* */ }
