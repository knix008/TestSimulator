// Keynote Remote (remote.html) for a phone: current and next slide, presenter notes, timer,
// previous / next, go to a slide, black screen — over the LAN (desktop app, pairing pin) or a
// BroadcastChannel (web build).
import { liveLink, deckMedia } from './liveLink.js';
import { base64ToBytes, formatTime } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';
import { renderSlide } from '../render/render.js';
import { buildSteps } from './catalog.js';

const $ = (id) => document.getElementById(id);
const lang = (navigator.language || 'en').startsWith('ko') ? 'ko' : 'en';
const L = (ko, en) => (lang === 'ko' ? ko : en);
const link = liveLink();
let doc = null, urls = new Map(), state = null;
const t0 = Date.now();

function paint(hostId, slide, upTo) {
  const host = $(hostId);
  host.innerHTML = '';
  if (!slide || !doc) { host.textContent = L('끝', 'End'); return; }
  const el = renderSlide(slide, doc, { mode: 'thumb', mediaUrl: (id) => urls.get(id) || '' });
  const k = host.clientWidth / doc.size.w;
  el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${k})`;
  host.style.height = `${Math.round(doc.size.h * k)}px`;
  host.appendChild(el);
  if (upTo != null) {
    const shown = new Set();
    buildSteps(slide).forEach((st, i) => st.forEach((a) => { if (a.kind === 'media' || (a.unit != null && a.unit > 0)) return; if (i <= upTo) shown.add(a.target); else if (a.kind === 'entrance' && !shown.has(a.target)) { const n = el.querySelector(`.el[data-id="${CSS.escape(a.target)}"]`); if (n) n.style.opacity = '0.15'; } }));
  }
}
function draw() {
  if (!doc) return;
  const s = state || { index: 0, step: 0, steps: 1 };
  const cur = doc.slides[s.index];
  paint('rm-cur', cur, s.step);
  const order = s.order || doc.slides.map((x, i) => i).filter((i) => !doc.slides[i].hidden);
  const nextIdx = s.step + 1 < s.steps ? s.index : order[order.indexOf(s.index) + 1];
  paint('rm-next', nextIdx != null ? doc.slides[nextIdx] : null, nextIdx === s.index ? s.step + 1 : 0);
  $('rm-notes').textContent = cur?.notes || '';
  $('rm-count').textContent = `${order.indexOf(s.index) + 1} / ${order.length}`;
  $('rm-black').classList.toggle('on', s.mode === 'black');
  $('rm-status').textContent = state ? (s.ended ? L('쇼가 끝났습니다', 'The show has ended') : L('발표 중', 'Presenting')) : L('쇼가 시작되지 않았습니다 — ▶ 를 누르세요', 'The show has not started — press ▶');
}
function grid() {
  const g = $('rm-grid');
  g.hidden = !g.hidden;
  if (g.hidden) return;
  g.innerHTML = '';
  doc.slides.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'rm-thumb';
    b.textContent = `${i + 1}`;
    b.addEventListener('click', () => { link.cmd({ cmd: 'goto', index: i }); g.hidden = true; });
    g.appendChild(b);
  });
}

async function start() {
  try {
    const deck = await link.deck();
    doc = normalizeDoc(deck.doc);
    urls = deckMedia(deck, base64ToBytes);
    $('rm-title').textContent = doc.title || 'MySpeechMaster';
    draw();
  } catch (e) { $('rm-status').textContent = e.code === 401 ? L('페어링 번호가 맞지 않습니다.', 'The pairing pin does not match.') : String(e.message || e); }
}
link.on((ev) => {
  if (ev.kind === 'deck') start();
  else if (ev.kind === 'state' && ev.data) { state = ev.data; draw(); }
  else if (ev.kind === 'end') { state = { ...(state || {}), ended: true }; draw(); }
});
for (const [id, c, label] of [['rm-prev', 'prev', L('이전', 'Previous')], ['rm-next-btn', 'next', L('다음', 'Next')], ['rm-black', 'black', L('검은 화면', 'Black')], ['rm-play', 'start', L('쇼 시작', 'Play')]]) {
  const b = $(id);
  b.title = label;
  b.querySelector('span').textContent = label;
  b.addEventListener('click', () => link.cmd({ cmd: c }));
}
$('rm-grid-btn').querySelector('span').textContent = L('슬라이드', 'Slides');
$('rm-grid-btn').addEventListener('click', grid);
$('rm-notes-label').textContent = L('노트', 'Notes');
$('rm-next-label').textContent = L('다음', 'Next');
setInterval(() => { $('rm-timer').textContent = formatTime((Date.now() - t0) / 1000); }, 500);
addEventListener('resize', draw);
start();
