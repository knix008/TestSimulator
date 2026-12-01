// PowerPoint Zoom objects (element type 'zoom'): a live thumbnail of the target slide or of
// the first slide of the target section (or a chosen picture). Clicking it in the slide show
// zooms into the target (show/engine.js zoomInto).
import { elementHtml } from './render.js';
import { backgroundCss } from './fill.js';
import { resolveColor } from '../core/model.js';
import { escapeHtml } from '../core/util.js';

/** The slide a zoom element shows. */
export function zoomTargetSlide(e, doc) {
  const t = e.target || {};
  if (t.kind === 'section') {
    const sec = (doc.sections || []).find((s) => s.id === t.id);
    return sec ? doc.slides.find((s) => s.id === sec.start) || null : null;
  }
  return doc.slides.find((s) => s.id === t.id) || null;
}

export function zoomInner(e, ctx) {
  const doc = ctx.doc;
  const ln = e.line || {};
  const border = ln.width > 0 ? `<div style="position:absolute;inset:0;border:${ln.width}px solid ${resolveColor(ln.color || '#bfc5cc', ctx.theme)};pointer-events:none;box-sizing:border-box"></div>` : '';
  if (e.image && ctx.mediaUrl(e.image)) {
    return `<div class="zoom-thumb" style="position:absolute;inset:0;overflow:hidden"><img src="${escapeHtml(ctx.mediaUrl(e.image))}" draggable="false" alt="" style="width:100%;height:100%;object-fit:cover"></div>${border}`;
  }
  const s = doc ? zoomTargetSlide(e, doc) : null;
  if (!s) return `<div class="zoom-thumb zoom-missing" style="position:absolute;inset:0;background:#8883;border:2px dashed #888;display:flex;align-items:center;justify-content:center;color:#888;font:14px sans-serif">?</div>`;
  const depth = (ctx.zoomDepth || 0) + 1;
  const W = doc.size.w, H = doc.size.h;
  const bg = e.useBackground ? 'transparent' : backgroundCss(s, doc, ctx.mediaUrl);
  let inner = '';
  if (depth <= 2) {
    const c2 = { ...ctx, zoomDepth: depth, mode: ctx.mode === 'edit' ? 'thumb' : ctx.mode, prefix: `${ctx.prefix}z${e.id}` };
    const master = !s.hideMaster && doc.master?.elements?.length && !e.useBackground ? doc.master.elements.map((m) => elementHtml(m, { ...c2, master: true })).join('') : '';
    inner = master + s.elements.map((x) => elementHtml(x, c2)).join('');
  }
  return `<div class="zoom-thumb" style="position:absolute;inset:0;overflow:hidden;pointer-events:none">`
    + `<div style="position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0;transform:scale(${e.w / W},${e.h / H});background:${bg}">${inner}</div></div>${border}`;
}
