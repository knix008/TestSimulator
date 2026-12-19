// Cropping a picture on the page: the whole picture dimmed, a frame with eight handles over the part that
// stays, and a bar with the usual proportions. Dragging inside the frame moves the picture under it.
// cropPicture(editor) starts it for the selected picture; Enter, Done or a click outside keeps, Escape does not.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const RATIOS = [['free', 0], ['1_1', 1], ['4_3', 4 / 3], ['3_2', 3 / 2], ['16_9', 16 / 9], ['3_4', 3 / 4], ['9_16', 9 / 16]];
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const round = (v) => Math.round(v * 10000) / 10000;

/** The frame `w` (inside the whole picture `f`) as the element's new box and crop. */
export function croppedBox(el, f, w) {
  const part = { l: (w.x - f.x) / f.w, t: (w.y - f.y) / f.h, r: (f.x + f.w - w.x - w.w) / f.w, b: (f.y + f.h - w.y - w.h) / f.h };
  // A mirrored picture is cut on its other side.
  if (el.flipH) [part.l, part.r] = [part.r, part.l];
  if (el.flipV) [part.t, part.b] = [part.b, part.t];
  for (const k of Object.keys(part)) part[k] = round(Math.max(0, Math.min(0.99, part[k])));
  // The frame's middle turns about the old middle.
  const a = ((el.rot ?? 0) * Math.PI) / 180;
  const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
  const [dx, dy] = [w.x + w.w / 2 - cx, w.y + w.h / 2 - cy];
  const [mx, my] = [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  return { x: mx - w.w / 2, y: my - w.h / 2, w: w.w, h: w.h, crop: Object.values(part).some((v) => v > 0) ? part : undefined };
}

/** The whole picture's box around a cropped element (turned about the element's middle). */
export function wholeBox(el) {
  const c = el.crop ?? {};
  const [l, r] = el.flipH ? [c.r ?? 0, c.l ?? 0] : [c.l ?? 0, c.r ?? 0];
  const [top, b] = el.flipV ? [c.b ?? 0, c.t ?? 0] : [c.t ?? 0, c.b ?? 0];
  const w = el.w / Math.max(0.01, 1 - l - r); const h = el.h / Math.max(0.01, 1 - top - b);
  return { x: el.x - l * w, y: el.y - top * h, w, h };
}

export function cropPicture(editor, el = editor.selected[0]) {
  if (editor.cropping) { editor.cropping.done(); return null; }
  if (el?.type !== 'image' || el.locked) return null;
  let f = wholeBox(el);
  const frame = { x: el.x, y: el.y, w: el.w, h: el.h };
  let ratio = 0;
  const host = document.createElement('div');
  host.className = 'sl-crop';
  host.innerHTML = `<img class="crop-back" alt="" draggable="false"><div class="crop-frame"><div class="crop-cut"><img alt="" draggable="false"></div><span class="crop-thirds"></span>${HANDLES.map((h) => `<i class="crop-handle c-${h}" data-crop="${h}"></i>`).join('')}</div>`;
  host.querySelectorAll('img').forEach((img) => { img.src = el.src; });
  const bar = document.createElement('div');
  bar.className = 'mode-bar crop-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('draw.crop'));
  const drawBar = () => { bar.innerHTML = `${RATIOS.map(([id, v]) => `<button type="button" class="mode-choice ${v === ratio ? 'active' : ''}" data-ratio="${id}" aria-pressed="${v === ratio}"><span>${escapeHtml(id === 'free' ? t('draw.cropFree') : id.replace('_', ':'))}</span></button>`).join('')}<span class="mode-sep"></span><button type="button" class="mode-choice" data-crop-act="reset">${icon('refresh')}<span>${escapeHtml(t('draw.cropReset'))}</span></button><button type="button" class="mode-choice primary" data-crop-act="done">${icon('check')}<span>${escapeHtml(t('ink.done'))}</span></button>`; };
  const draw = () => {
    const s = editor.scale;
    Object.assign(host.style, { left: `${el.x * s}px`, top: `${el.y * s}px`, width: `${el.w * s}px`, height: `${el.h * s}px`, transform: el.rot ? `rotate(${el.rot}deg)` : '' });
    const px = (b, ox, oy) => ({ left: `${(b.x - ox) * s}px`, top: `${(b.y - oy) * s}px`, width: `${b.w * s}px`, height: `${b.h * s}px` });
    const flip = `${el.flipH ? 'scaleX(-1)' : ''} ${el.flipV ? 'scaleY(-1)' : ''}`.trim();
    const [back, box] = host.children;
    Object.assign(back.style, px(f, el.x, el.y), { transform: flip });
    Object.assign(box.style, px(frame, el.x, el.y));
    Object.assign(box.firstElementChild.firstElementChild.style, px(f, frame.x, frame.y), { transform: flip });
  };
  const fit = () => {
    // The largest frame of the chosen proportion around the same middle.
    if (!ratio) return;
    let w = Math.min(frame.w, f.w); let h = w / ratio;
    if (h > frame.h) { h = frame.h; w = h * ratio; }
    frame.x += (frame.w - w) / 2; frame.y += (frame.h - h) / 2; frame.w = w; frame.h = h;
  };
  const close = () => {
    host.remove(); bar.remove();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', keys, true);
    editor.cropping = null;
    editor.el.classList.remove('cropping');
    editor.ctx.refresh(editor, 'mode');
  };
  const done = () => {
    close();
    const next = croppedBox(el, f, frame);
    if (editor.find(el.id)) editor.change('crop', () => { const x = editor.find(el.id); Object.assign(x, next); if (!next.crop) delete x.crop; });
    editor.focus();
    editor.ctx.refresh(editor, 'selection');
  };
  const outside = (event) => { if (!host.contains(event.target) && !bar.contains(event.target)) done(); };
  const keys = (event) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Enter') done(); else { close(); editor.focus(); }
  };
  host.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const side = event.target.dataset.crop ?? '';
    const from = { ...frame }; const whole = { ...f };
    const a = -((el.rot ?? 0) * Math.PI) / 180;
    const min = 8;
    const move = (e) => {
      const s = editor.scale;
      const [px, py] = [(e.clientX - event.clientX) / s, (e.clientY - event.clientY) / s];
      const dx = px * Math.cos(a) - py * Math.sin(a); const dy = px * Math.sin(a) + py * Math.cos(a);
      if (!side) {
        // The picture moves under the frame.
        f = { ...whole, x: Math.min(frame.x, Math.max(frame.x + frame.w - whole.w, whole.x + dx)), y: Math.min(frame.y, Math.max(frame.y + frame.h - whole.h, whole.y + dy)) };
        draw();
        return;
      }
      let [x0, y0, x1, y1] = [from.x, from.y, from.x + from.w, from.y + from.h];
      if (side.includes('w')) x0 = Math.max(f.x, Math.min(x1 - min, x0 + dx));
      if (side.includes('e')) x1 = Math.min(f.x + f.w, Math.max(x0 + min, x1 + dx));
      if (side.includes('n')) y0 = Math.max(f.y, Math.min(y1 - min, y0 + dy));
      if (side.includes('s')) y1 = Math.min(f.y + f.h, Math.max(y0 + min, y1 + dy));
      if (ratio) {
        if (side === 'n' || side === 's') x1 = Math.min(f.x + f.w, x0 + (y1 - y0) * ratio);
        const h = (x1 - x0) / ratio;
        if (side.includes('n')) y0 = Math.max(f.y, y1 - h); else y1 = Math.min(f.y + f.h, y0 + h);
        const w = (y1 - y0) * ratio;
        if (side.includes('w')) x0 = x1 - w; else x1 = x0 + w;
      }
      Object.assign(frame, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      draw();
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  bar.addEventListener('click', (event) => {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.dataset.ratio) { ratio = RATIOS.find(([id]) => id === b.dataset.ratio)[1]; fit(); drawBar(); draw(); return; }
    if (b.dataset.cropAct === 'reset') { f = wholeBox(el); Object.assign(frame, f); ratio = 0; drawBar(); draw(); return; }
    done();
  });
  if (editor.ink) editor.setInk(false);
  if (editor.editing) editor.finishEditing();
  editor.frame.append(host);
  editor.inkBarHost().append(bar);
  drawBar();
  draw();
  editor.cropping = { done, cancel: close, draw };
  editor.el.classList.add('cropping');
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', keys, true);
  editor.ctx.refresh(editor, 'mode');
  return editor.cropping;
}
