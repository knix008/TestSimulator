// package designfile — View › New Window: a second window on the same document. It is a synchronised,
// read-only mirror (thumbnails, the slide, the notes): every edit made in the main window shows here
// at once; it can follow the main window's current slide or be browsed on its own, and "Go to this
// slide" moves the main window there. Desktop: a Tauri window (Rust df_mirror_open) on the app's
// event bus; web: a pop-up window on the BroadcastChannel of io/platform.js.
import { emitEvent, listenEvent } from '../io/platform.js';
import { base64ToBytes } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';
import { renderSlide } from '../render/render.js';
import { icon } from '../editor/uiIcons.js';

const $ = (id) => document.getElementById(id);
const urls = new Map();
let doc = null, cur = 0, lang = 'ko';
const L = (ko, en) => (lang === 'en' ? en : ko);
const follow = () => $('mw-follow').checked;
function addMedia(list) { for (const m of list || []) if (!urls.has(m.id)) urls.set(m.id, URL.createObjectURL(new Blob([base64ToBytes(m.b64)], { type: m.mime }))); }
const mediaUrl = (id) => urls.get(id) || '';

function scaledInto(host, slide, W, H) {
  host.innerHTML = '';
  if (!slide) return;
  const el = renderSlide(slide, doc, { mode: 'thumb', mediaUrl, lang });
  const k = Math.min(W / doc.size.w, H / doc.size.h);
  el.style.transformOrigin = '0 0'; el.style.transform = `scale(${k})`; el.style.position = 'absolute';
  el.style.left = `${(W - doc.size.w * k) / 2}px`; el.style.top = `${(H - doc.size.h * k) / 2}px`;
  host.appendChild(el);
}
function draw() {
  if (!doc) return;
  cur = Math.max(0, Math.min(doc.slides.length - 1, cur));
  const stage = $('mw-stage');
  const host = $('mw-slide');
  host.style.cssText = 'position:relative;width:100%;height:100%';
  scaledInto(host, doc.slides[cur], stage.clientWidth - 24, stage.clientHeight - 24);
  host.firstChild && (host.firstChild.style.margin = '12px');
  $('mw-count').textContent = `${cur + 1} / ${doc.slides.length}`;
  $('mw-notes').textContent = doc.slides[cur]?.notes || '';
  const strip = $('mw-strip');
  strip.innerHTML = '';
  doc.slides.forEach((s, i) => {
    const th = document.createElement('div');
    th.className = `mw-thumb${i === cur ? ' on' : ''}${s.hidden ? ' hid' : ''}`;
    th.dataset.i = i;
    const box = document.createElement('div');
    box.style.cssText = `position:relative;width:150px;height:${Math.round(150 * doc.size.h / doc.size.w)}px;overflow:hidden`;
    scaledInto(box, s, 150, 150 * doc.size.h / doc.size.w);
    th.append(Object.assign(document.createElement('span'), { textContent: String(i + 1) }), box);
    th.addEventListener('click', () => { cur = i; $('mw-follow').checked = false; draw(); });
    strip.appendChild(th);
  });
  strip.querySelector('.mw-thumb.on')?.scrollIntoView({ block: 'nearest' });
  document.body.dataset.ready = '1';
}
function labels() {
  $('mw-prev').innerHTML = icon('chevronLeft'); $('mw-prev').title = L('이전 슬라이드', 'Previous Slide');
  $('mw-next').innerHTML = icon('chevronRight'); $('mw-next').title = L('다음 슬라이드', 'Next Slide');
  $('mw-goto').innerHTML = `${icon('slide')}<span>${L('기본 창에서 이 슬라이드로', 'Go here in the main window')}</span>`;
  $('mw-follow-l').textContent = L('기본 창 따라가기', 'Follow the main window');
  $('mw-badge').textContent = L('읽기 전용 · 실시간 동기화', 'Read-only · live sync');
}
listenEvent('df-mirror-load', (p) => {
  if (!p) return;
  lang = p.lang || 'ko';
  document.documentElement.lang = lang;
  if (p.theme && window.Themes) document.documentElement.dataset.theme = p.theme;
  addMedia(p.media);
  doc = normalizeDoc(p.doc);
  cur = p.slide || 0;
  const n = new URLSearchParams(location.search).get('n');
  document.title = `${p.title}${n ? ` : ${n}` : ''} — MySpeechMaster`;
  $('mw-title').textContent = document.title;
  labels();
  draw();
});
listenEvent('df-mirror-doc', (p) => {
  if (!p || !doc) return;
  addMedia(p.media);
  doc = normalizeDoc(p.doc);
  if (follow() && p.slide != null) cur = p.slide;
  draw();
});
listenEvent('df-mirror-slide', (p) => { if (doc && follow() && p) { cur = p.slide; draw(); } });
$('mw-prev').addEventListener('click', () => { cur--; $('mw-follow').checked = false; draw(); });
$('mw-next').addEventListener('click', () => { cur++; $('mw-follow').checked = false; draw(); });
$('mw-goto').addEventListener('click', () => emitEvent('df-mirror-goto', cur));
addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'PageDown') { cur++; draw(); } if (e.key === 'ArrowLeft' || e.key === 'PageUp') { cur--; draw(); } });
addEventListener('resize', () => draw());
addEventListener('contextmenu', (e) => e.preventDefault());   // no webview menu (user rule)
window.ContextMenu?.init?.();
try { const s = JSON.parse(localStorage.getItem('msm.settings') || '{}'); if (s.uiTheme) document.documentElement.dataset.theme = s.uiTheme; if (s.lang) lang = s.lang; } catch { /* */ }
labels();
emitEvent('df-mirror-hello', {});
setTimeout(() => { if (!doc) emitEvent('df-mirror-hello', {}); }, 800);
setTimeout(() => { if (!doc) emitEvent('df-mirror-hello', {}); }, 2500);
