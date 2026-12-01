// Tools that work on the picture in place on the slide:
// * Set Transparent Color (PowerPoint): click a colour of the picture → it becomes transparent.
// * Instant Alpha (Keynote): click-drag over a colour; the drag distance sets how much of the
//   neighbouring colour goes too (live preview); Alt / Option-drag removes that colour everywhere.
// Both are non-destructive: they only add settings to element.pic (the original media stays).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { rotatePt, clamp, escapeHtml } from '../core/util.js';
import { findElement } from '../core/model.js';
import { toast } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import { canvas } from '../editor/canvas.js';
import { alphaFromColors, normPic, rgbToHex } from './picfx.js';
import { pixelsOf } from './picOps.js';
import { decodeMedia } from './picEngine.js';
import { selPics, setPic, injectCss } from './picUI.js';

let mode = null;   // { kind, id, bar, img (pixels), cleanup[] }

/** Slide point → fraction (0..1) of the whole (uncropped) picture, or null outside it. */
export function pointToImage(e, p) {
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  const q = rotatePt(p.x, p.y, cx, cy, -(e.rot || 0));
  let lx = q.x - e.x, ly = q.y - e.y;
  if (lx < 0 || ly < 0 || lx > e.w || ly > e.h) return null;
  if (e.flipH) lx = e.w - lx;
  if (e.flipV) ly = e.h - ly;
  const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
  const fx = c.l + (lx / e.w) * (1 - c.l - c.r), fy = c.t + (ly / e.h) * (1 - c.t - c.b);
  if (fx < 0 || fy < 0 || fx > 1 || fy > 1) return null;
  return { x: fx, y: fy };
}
function colorAt(img, f) {
  const x = clamp(Math.round(f.x * (img.width - 1)), 0, img.width - 1), y = clamp(Math.round(f.y * (img.height - 1)), 0, img.height - 1);
  const j = (y * img.width + x) * 4;
  return rgbToHex(img.data[j], img.data[j + 1], img.data[j + 2]);
}

export function stopPicTool() {
  if (!mode) return;
  for (const f of mode.cleanup) { try { f(); } catch { /* */ } }
  mode.bar?.remove();
  canvas.scroll.style.cursor = '';
  mode = null;
}
export const picToolActive = () => mode?.kind || null;

async function begin(kind) {
  const e = selPics()[0];
  if (!e) { toast(t('pic.selectPicture')); return; }
  stopPicTool();
  injectCss();
  const img = pixelsOf(await decodeMedia(e.media), 640);
  const m = { kind, id: e.id, img, cleanup: [], drag: null };
  mode = m;
  const bar = document.createElement('div');
  bar.className = 'pic-mode-bar';
  bar.id = 'pic-mode-bar';
  const r = canvas.scroll.getBoundingClientRect();
  bar.style.cssText = `position:fixed;left:${r.left + r.width / 2}px;top:${r.top + 10}px;transform:translateX(-50%);`;
  const hint = kind === 'pick' ? t('pic.pickHint') : t('pic.alphaHint');
  bar.innerHTML = `<span style="display:inline-flex;width:18px;height:18px">${icon(kind === 'pick' ? 'picPickColor' : 'picAlpha')}</span><span class="pm-text">${escapeHtml(hint)}</span>`
    + (kind === 'alpha' ? `<button type="button" class="ibtn" data-act="reset">${icon('refresh')}<span>${escapeHtml(t('pic.reset'))}</span></button>` : '')
    + `<button type="button" class="ibtn primary" data-act="done">${icon('check')}<span>${escapeHtml(t(kind === 'pick' ? 'btn.cancel' : 'pic.done'))}</span></button>`;
  bar.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  bar.querySelector('[data-act="done"]').addEventListener('click', () => stopPicTool());
  bar.querySelector('[data-act="reset"]')?.addEventListener('click', () => setPic(t('pic.instantAlpha'), { alpha: [] }, null, [m.id]));
  document.body.appendChild(bar);
  m.bar = bar;
  canvas.scroll.style.cursor = 'crosshair';
  const el = () => findElement(store.slide, m.id)?.el;
  const onDown = (ev) => {
    if (ev.button !== 0 || ev.target.closest?.('.sel-handle')) return;
    const e2 = el();
    if (!e2) { stopPicTool(); return; }
    const f = pointToImage(e2, canvas.toSlide(ev));
    ev.preventDefault(); ev.stopPropagation();
    if (!f) { if (kind === 'pick') stopPicTool(); return; }
    if (kind === 'pick') {
      setPic(t('pic.setTransparent'), { transparentColor: { color: colorAt(m.img, f), tolerance: 8 } }, null, [m.id]);
      stopPicTool();
      return;
    }
    m.drag = { f, x0: ev.clientX, y0: ev.clientY, tol: 10, all: ev.altKey, overlay: overlayCanvas(e2) };
    try { canvas.scroll.setPointerCapture(ev.pointerId); } catch { /* */ }
    drawPreview(m);
  };
  const onMove = (ev) => {
    if (!m.drag) return;
    ev.preventDefault(); ev.stopPropagation();
    m.drag.tol = clamp(Math.round(10 + Math.hypot(ev.clientX - m.drag.x0, ev.clientY - m.drag.y0) / 2.5), 0, 100);
    m.drag.all = ev.altKey;
    if (!m.raf) m.raf = requestAnimationFrame(() => { m.raf = 0; drawPreview(m); });
  };
  const onUp = (ev) => {
    if (!m.drag) return;
    ev.preventDefault(); ev.stopPropagation();
    const d = m.drag;
    m.drag = null;
    d.overlay?.remove();
    const e2 = el();
    if (!e2) return;
    const cur = normPic(e2.pic).alpha;
    setPic(t('pic.instantAlpha'), { alpha: [...cur, { x: +d.f.x.toFixed(4), y: +d.f.y.toFixed(4), tolerance: d.tol, contiguous: !d.all }] }, null, [m.id]);
  };
  const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stopPicTool(); } };
  canvas.scroll.addEventListener('pointerdown', onDown, true);
  canvas.scroll.addEventListener('pointermove', onMove, true);
  canvas.scroll.addEventListener('pointerup', onUp, true);
  document.addEventListener('keydown', onKey, true);
  const offSlide = store.on('slide', () => stopPicTool());
  m.cleanup.push(() => canvas.scroll.removeEventListener('pointerdown', onDown, true), () => canvas.scroll.removeEventListener('pointermove', onMove, true),
    () => canvas.scroll.removeEventListener('pointerup', onUp, true), () => document.removeEventListener('keydown', onKey, true), offSlide);
}

/** A canvas laid exactly over the picture's <img> (same crop, clip and transform). */
function overlayCanvas(e) {
  const node = canvas.elNode(e.id);
  const img = node?.querySelector('.el-img img');
  if (!img) return null;
  const cv = document.createElement('canvas');
  cv.className = 'pic-alpha-preview';
  cv.style.cssText = `${img.style.cssText};filter:none;opacity:1;pointer-events:none;`;
  cv.width = mode.img.width; cv.height = mode.img.height;
  img.after(cv);
  return cv;
}
function drawPreview(m) {
  const d = m.drag;
  if (!d?.overlay) return;
  const keep = alphaFromColors(m.img, { alpha: [{ x: d.f.x, y: d.f.y, tolerance: d.tol, contiguous: !d.all }] });
  const g = d.overlay.getContext('2d');
  const id = g.createImageData(m.img.width, m.img.height);
  for (let i = 0; i < keep.length; i++) { const a = 1 - keep[i]; if (a > 0) { id.data[i * 4] = 255; id.data[i * 4 + 1] = 0; id.data[i * 4 + 2] = 200; id.data[i * 4 + 3] = Math.round(a * 170); } }
  g.putImageData(id, 0, 0);
  const txt = m.bar?.querySelector('.pm-text');
  if (txt) txt.textContent = `${t('pic.tolerance')}: ${d.tol}%${d.all ? ` · ${t('pic.allMatching')}` : ''}`;
}

export const startPickTransparent = () => begin('pick');
export const startInstantAlpha = () => begin('alpha');
