// The mouse position on the rulers (PowerPoint style): a hairline on the horizontal and the
// vertical ruler follows the pointer over the slide area — also while dragging, resizing or
// drawing, when the pointer may leave the area. The rulers are in slide px, so the line sits
// at the pointer's slide coordinate; that value is also kept in data-mouse (for tests).
import { settings } from '../core/settings.js';
import { store } from '../core/store.js';

export function initRulerMouse(canvas) {
  const rh = document.querySelector('#ruler-h');
  const rv = document.querySelector('#ruler-v');
  if (!rh || !rv || rh.querySelector('.ruler-mouse')) return;
  const mark = (r) => { const d = document.createElement('div'); d.className = 'ruler-mouse'; r.appendChild(d); return d; };
  const mh = mark(rh), mv = mark(rv);
  let pressed = false;   // a press that started on the slide area or a ruler (drag, resize, guide)
  const hide = () => { rh.classList.remove('has-mouse'); rv.classList.remove('has-mouse'); delete rh.dataset.mouse; delete rv.dataset.mouse; };
  const within = (r, e) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  const update = (e) => {
    if (!settings.get('showRulers') || !store.doc || !canvas.scroll || !canvas.host || document.body.classList.contains('home-open') || store.view !== 'normal') { hide(); return; }
    const sr = canvas.scroll.getBoundingClientRect();
    const over = within(sr, e) || within(rh.getBoundingClientRect(), e) || within(rv.getBoundingClientRect(), e);
    if (!over && !(pressed && e.buttons)) { hide(); return; }
    const hr = rh.getBoundingClientRect(), vr = rv.getBoundingClientRect();
    const x = e.clientX - hr.left, y = e.clientY - vr.top;
    mh.style.left = `${Math.round(x)}px`;
    mv.style.top = `${Math.round(y)}px`;
    const p = canvas.toSlide(e);
    rh.dataset.mouse = String(Math.round(p.x * 10) / 10);
    rv.dataset.mouse = String(Math.round(p.y * 10) / 10);
    rh.classList.toggle('has-mouse', x >= 0 && x <= hr.width);
    rv.classList.toggle('has-mouse', y >= 0 && y <= vr.height);
  };
  window.addEventListener('pointermove', update, true);
  window.addEventListener('pointerdown', (e) => { pressed = !!e.target.closest?.('#canvas-scroll, #ruler-h, #ruler-v'); update(e); }, true);
  window.addEventListener('pointerup', (e) => { pressed = false; update(e); }, true);
  document.documentElement.addEventListener('pointerleave', () => { if (!pressed) hide(); });
  window.addEventListener('blur', hide);
  canvas.scroll?.addEventListener('scroll', () => { if (!pressed) hide(); });
  return { hide };
}
