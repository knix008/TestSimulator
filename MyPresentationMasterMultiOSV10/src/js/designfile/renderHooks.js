// package designfile — renderer hooks (render/render.js): colour views (Grayscale / Black and White),
// Keynote image galleries, object titles & captions (Keynote 12+), "Number slides from".
import { resolveColor, resolveFont } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { bwApply as bwApplyRaw, bwBackgroundFilter } from './grayscale.js';

export const bwApply = bwApplyRaw;

/** Slide number shown by number fields: position + doc.settings.firstSlideNum − 1. */
export function slideNumberOf(doc, slide) {
  const i = doc.slides.findIndex((x) => x.id === slide.id);
  if (i < 0) return 0;
  const first = Number.isFinite(doc.settings?.firstSlideNum) ? doc.settings.firstSlideNum : 1;
  return i + first;
}

/** The slide background drawn in gray (Grayscale) or white (Black and White) under the objects. */
export function bwRoot(root, view) {
  const bg = root.style.background;
  root.style.background = view === 'bw' ? '#ffffff' : 'transparent';
  if (view === 'gray' && bg) {
    const layer = root.ownerDocument.createElement('div');
    layer.className = 'slide-bw-bg';
    layer.style.cssText = `position:absolute;inset:0;pointer-events:none;background:${bg};filter:${bwBackgroundFilter(view)}`;
    root.appendChild(layer);
  }
  root.dataset.colorMode = view;
}

// ── image gallery (Keynote): several pictures in one object, arrows / swipe in the show, captions ──
const ARROW = (dir) => `<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="11" fill="#000a"/><path d="${dir < 0 ? 'M14 6l-6 6 6 6' : 'M10 6l6 6-6 6'}" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
export function galleryInner(e, ctx) {
  const imgs = e.images || [];
  const live = ctx.mode === 'show';
  const idx = Math.max(0, Math.min(imgs.length - 1, e.index | 0));
  if (!imgs.length) {
    return `<div class="gal-empty" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#e2e8f0;border:2px dashed #94a3b8;color:#475569;font:600 16px sans-serif">${ctx.mode === 'edit' ? (ctx.lang === 'ko' ? '이미지 갤러리 — 사진을 추가하십시오' : 'Image Gallery — add pictures') : ''}</div>`;
  }
  const pics = imgs.map((im, i) => `<img class="gal-img" data-gi="${i}" src="${escapeHtml(ctx.mediaUrl(im.media) || '')}" alt="${escapeHtml(im.alt || im.caption || '')}" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:${e.fit === 'contain' ? 'contain' : 'cover'};${i === idx ? '' : 'visibility:hidden;'}transition:transform .45s ease, opacity .45s ease">`).join('');
  const cap = e.showCaption && (imgs[idx]?.caption || live) ? `<div class="gal-caption" style="position:absolute;left:0;right:0;bottom:0;padding:6px 12px;background:linear-gradient(transparent,#000b);color:${resolveColor(e.captionColor || '#ffffff', ctx.theme)};font:${Math.max(12, Math.round(e.h / 18))}px ${escapeHtml(resolveFont('theme:body', ctx.theme) || 'sans-serif')};text-align:center;pointer-events:none">${escapeHtml(imgs[idx]?.caption || '')}</div>` : '';
  const nav = imgs.length > 1 && e.nav !== 'none';
  const arrows = nav && e.nav !== 'dots' ? `<button type="button" class="gal-prev" style="position:absolute;left:8px;top:50%;transform:translateY(-50%);background:none;border:0;padding:0;cursor:pointer;${live ? '' : 'pointer-events:none;'}">${ARROW(-1)}</button><button type="button" class="gal-next" style="position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:0;padding:0;cursor:pointer;${live ? '' : 'pointer-events:none;'}">${ARROW(1)}</button>` : '';
  const dots = nav && e.nav !== 'arrows' ? `<div class="gal-dots" style="position:absolute;left:0;right:0;bottom:${cap ? Math.max(30, Math.round(e.h / 10)) : 8}px;display:flex;justify-content:center;gap:6px;${live ? '' : 'pointer-events:none;'}">${imgs.map((_, i) => `<span class="gal-dot" data-gi="${i}" style="width:9px;height:9px;border-radius:50%;cursor:pointer;background:${i === idx ? '#fff' : '#fff6'};box-shadow:0 0 2px #0008"></span>`).join('')}</div>` : '';
  return `<div class="el-gallery" data-index="${idx}" data-count="${imgs.length}" data-transition="${escapeHtml(e.transition || 'slide')}" style="position:absolute;inset:0;overflow:hidden;background:${resolveColor(e.background || '#000000', ctx.theme)}">${pics}${cap}${arrows}${dots}</div>`;
}

// ── object title & caption (Keynote 12+): text above / below any object ──
function label(e, ctx, which) {
  const o = which === 'title' ? e.objTitle : e.objCaption;
  if (!o || o.on === false || !o.text) return '';
  const size = o.size || (which === 'title' ? 18 : 14);
  const font = resolveFont(which === 'title' ? 'theme:heading' : 'theme:body', ctx.theme) || 'sans-serif';
  const pos = which === 'title' ? 'bottom:100%;margin-bottom:4px;' : 'top:100%;margin-top:4px;';
  return `<div class="el-obj-${which}" style="position:absolute;left:-20px;right:-20px;${pos}text-align:${o.align || 'center'};color:${resolveColor(o.color || 'theme:text', ctx.theme)};font-family:${escapeHtml(font)};font-size:${size}pt;font-weight:${o.bold || which === 'title' ? 700 : 400};font-style:${o.italic ? 'italic' : 'normal'};line-height:1.2;white-space:pre-wrap;pointer-events:none">${escapeHtml(o.text)}</div>`;
}
export function objLabelsHtml(e, ctx) {
  if (!e.objTitle && !e.objCaption) return '';
  return label(e, ctx, 'title') + label(e, ctx, 'caption');
}
