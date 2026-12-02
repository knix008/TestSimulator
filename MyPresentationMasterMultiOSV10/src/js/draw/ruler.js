// The on-slide ruler (package draw): a straight edge over the slide. Drag it to move it, turn it
// with the mouse wheel (1°, Shift 15°) or the keyboard (arrows move it, Alt+← / Alt+→ turn it
// 1°, with Shift 15°). Pen strokes that start near its top edge are drawn straight along it.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { canvas } from '../editor/canvas.js';
import { draw } from './drawMode.js';

const LEN = 1100, H = 64;   // slide px
let el = null;

export function toggleRuler(on = !draw.ruler) {
  if (on && store.doc) {
    const d = store.doc.size;
    draw.ruler = draw.ruler || { x: d.w / 2, y: Math.round(d.h * 0.55), angle: 0 };
  } else draw.ruler = null;
  placeRuler();
  draw.emit('change');
  if (on) setTimeout(() => el?.focus({ preventScroll: true }), 0);
}
export function setRulerAngle(a) {
  if (!draw.ruler) return;
  draw.ruler.angle = Math.round(((((a + 180) % 360) + 360) % 360 - 180) * 10) / 10;
  placeRuler();
}

function build() {
  el = document.createElement('div');
  el.id = 'draw-ruler';
  el.className = 'draw-ruler';
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.innerHTML = '<div class="dr-ticks"></div><div class="dr-angle"></div>';
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    el.focus({ preventScroll: true });
    const r = draw.ruler;
    const p0 = canvas.toSlide(e), s0 = { x: r.x, y: r.y };
    try { el.setPointerCapture(e.pointerId); } catch { /* */ }
    const mv = (ev) => { const p = canvas.toSlide(ev); r.x = s0.x + p.x - p0.x; r.y = s0.y + p.y - p0.y; placeRuler(); };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  el.addEventListener('wheel', (e) => {
    e.preventDefault(); e.stopPropagation();
    setRulerAngle(draw.ruler.angle + Math.sign(e.deltaY || e.deltaX) * (e.shiftKey ? 15 : 1));
  }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const r = draw.ruler;
    if (!r) return;
    const step = e.shiftKey ? 10 : 1;
    let used = true;
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) setRulerAngle(r.angle + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 15 : 1));
    else if (e.key === 'ArrowLeft') r.x -= step;
    else if (e.key === 'ArrowRight') r.x += step;
    else if (e.key === 'ArrowUp') r.y -= step;
    else if (e.key === 'ArrowDown') r.y += step;
    else if (e.key === 'Escape') toggleRuler(false);
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); placeRuler(); }
  });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
  return el;
}

/** Positions the ruler for the zoom / scroll (called on zoom, layout and slide changes). */
export function placeRuler() {
  const r = draw.ruler;
  if (!r || !store.doc || store.view !== 'normal') { el?.remove(); return; }
  if (!el) build();
  if (!el.isConnected) canvas.stage.appendChild(el);
  const z = canvas.zoom;
  el.style.left = `${canvas.host.offsetLeft + (r.x - LEN / 2) * z}px`;
  el.style.top = `${canvas.host.offsetTop + r.y * z}px`;
  el.style.width = `${LEN * z}px`;
  el.style.height = `${H * z}px`;
  el.style.transform = `rotate(${r.angle}deg)`;
  el.style.setProperty('--z', z);
  el.querySelector('.dr-angle').textContent = `${Math.round(Math.abs(r.angle))}°`;
  el.title = t('draw.rulerTip');
  el.setAttribute('aria-valuenow', String(r.angle));
  el.dataset.angle = String(r.angle);
}

export function initRuler() {
  canvas.on('zoom', placeRuler);
  store.on('slide', placeRuler);
  store.on('doc', () => { if (!store.doc) draw.ruler = null; placeRuler(); });
  new ResizeObserver(() => placeRuler()).observe(canvas.scroll);
}
