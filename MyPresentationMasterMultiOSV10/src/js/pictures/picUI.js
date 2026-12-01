// Picture Format UI: the inspector's Picture sections, the Format Picture window (Corrections,
// Color, Artistic Effects, Transparency, Crop, Styles galleries rendered from the actual
// picture), crop helpers (shape, aspect ratio, Fill / Fit), Reset Picture (& Size), Change
// Picture, Picture Effects menus. Architecture.md › Extension: pictures.
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { escapeHtml, clamp } from '../core/util.js';
import { findElement, resolveColor } from '../core/model.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, section, row, numField, select, check, ibtn, range, colorButton } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as ops from '../editor/ops.js';
import { canvas } from '../editor/canvas.js';
import { SHAPES, SHAPE_CATS, shapeIconSvg } from '../render/shapes.js';
import { renderSlide } from '../render/render.js';
import { DASHES, dashArray } from '../render/fill.js';
import * as F from './picfx.js';
import { runJob, bitmapCopy, mediaSize, blobToBytes, decodeMedia } from './picEngine.js';
import { pictureSource, maskGeometry, compoundStrokes } from './picRender.js';
import { PICTURE_STYLES, stylePatch, EFFECT_PRESETS, SHADOW_PRESETS, GLOW_SIZES, GLOW_COLORS, REFLECTION_PRESETS, SOFT_EDGE_SIZES, BEVELS, ROT3D_PRESETS } from './picStyles.js';

// ───────────────────────── styles (injected once per document) ─────────────────────────
export const PIC_CSS = `
.pf-wrap{display:flex;flex-direction:column;gap:8px;min-height:0}
.pf-layout{display:grid;grid-template-columns:minmax(0,1fr) 290px;gap:14px;min-height:0}
.pf-main{max-height:560px;overflow:auto;padding-right:4px}
.pf-side{display:flex;flex-direction:column;gap:8px}
.pf-preview{height:210px;border:1px solid var(--border);border-radius:6px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:repeating-conic-gradient(#d4d4d8 0 25%,#fafafa 0 50%) 0 0/14px 14px}
.pf-preview img{max-width:100%;max-height:100%;object-fit:contain}
.pf-head{font-weight:600;font-size:12.5px;margin:10px 0 6px;color:var(--text-secondary)}
.pf-head:first-child{margin-top:0}
.pf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:6px}
.pf-grid.five{grid-template-columns:repeat(5,minmax(0,1fr))}
.pf-cell{border:1px solid var(--border);border-radius:5px;padding:3px;background:transparent;color:var(--text-primary);cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:0}
.pf-cell:hover{border-color:var(--accent);background:var(--btn-hover)}
.pf-cell.on{outline:2px solid var(--accent);outline-offset:1px}
.pf-cell .pf-th{width:100%;height:62px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:repeating-conic-gradient(#e4e4e7 0 25%,#fafafa 0 50%) 0 0/10px 10px;border-radius:3px}
.pf-cell .pf-th img{max-width:100%;max-height:100%;object-fit:contain}
.pf-cell .pf-th svg{width:36px;height:36px}
.pf-cell span{font-size:10.5px;line-height:1.2;text-align:center;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;min-height:2.4em}
.pf-shapes{display:grid;grid-template-columns:repeat(auto-fill,minmax(34px,1fr));gap:3px}
.pf-shapes button{height:34px;border:1px solid transparent;border-radius:4px;background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center}
.pf-shapes button:hover,.pf-shapes button.on{border-color:var(--accent);background:var(--btn-hover)}
.pf-shapes svg{width:28px;height:28px}
.pf-cell .pf-th span svg{width:100%;height:100%}
.pf-opt{display:grid;grid-template-columns:96px minmax(0,1fr) 64px;gap:6px;align-items:center;font-size:12px}
.pf-opt input[type=number]{width:64px}
.pf-opt label{color:var(--text-secondary)}
.pf-btns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.pf-btns .ibtn{justify-content:flex-start}
.pic-tools{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px}
.pic-tools .ibtn{justify-content:flex-start;min-width:0}
.pic-tools .ibtn span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pic-busy{position:absolute;right:4px;top:4px;width:14px;height:14px;border-radius:50%;border:2px solid var(--accent);border-top-color:transparent;animation:picspin .8s linear infinite}
@keyframes picspin{to{transform:rotate(360deg)}}
.pf-canvas-wrap{position:relative;border:1px solid var(--border);border-radius:6px;overflow:hidden;background:repeating-conic-gradient(#d4d4d8 0 25%,#fafafa 0 50%) 0 0/16px 16px;display:flex;align-items:center;justify-content:center;height:480px}
.pf-canvas-wrap canvas{max-width:100%;max-height:100%;cursor:crosshair;touch-action:none}
.pf-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.pf-bar .ibtn.on{outline:2px solid var(--accent)}
.pf-list{border:1px solid var(--border);border-radius:6px;height:300px;overflow:auto;padding:4px}
.pf-list .pf-item{display:grid;grid-template-columns:20px 48px minmax(0,1fr);gap:6px;align-items:center;padding:3px 4px;border-radius:4px;cursor:pointer;font-size:12px}
.pf-list .pf-item.on{background:var(--accent);color:#fff}
.pf-list .pf-item img{width:48px;height:36px;object-fit:cover;border-radius:2px;background:#0002}
.pf-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
.pic-mode-bar{position:absolute;left:50%;top:10px;transform:translateX(-50%);z-index:40;display:flex;gap:8px;align-items:center;padding:6px 10px;border-radius:8px;background:var(--context-bg,#222);border:1px solid var(--border);box-shadow:0 6px 18px #0004;font-size:12.5px;color:var(--text-primary)}
`;
export function injectCss(doc = document) {
  if (doc.getElementById('pic-css')) return;
  const s = doc.createElement('style');
  s.id = 'pic-css';
  s.textContent = PIC_CSS;
  doc.head.appendChild(s);
}
/** A <style> that travels with a dialog's DOM into its own window. */
export const cssNode = () => h('style', { html: PIC_CSS });

// ───────────────────────── selection helpers ─────────────────────────
export const selPics = () => store.selected().filter((e) => e.type === 'image' && e.media);
export const hasPic = () => !!store.doc && selPics().length > 0;
const colors = () => store.doc?.theme?.colors || {};

/** `pic` without defaults (null when nothing is left). */
export function cleanPic(p) {
  if (!p) return null;
  const out = {};
  for (const [k, v] of Object.entries(p)) {
    const d = F.PIC_DEFAULTS[k];
    if (v === undefined || v === null) continue;
    if (k === 'alpha') { if (v.length) out.alpha = v; continue; }
    if (typeof v !== 'object' && v === d) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}
export function updatePics(label, fn, mergeKey, ids = selPics().map((e) => e.id)) {
  if (!ids.length) return;
  store.change(label, () => { for (const id of ids) { const f = findElement(store.slide, id); if (f && f.el.type === 'image') fn(f.el); } }, { mergeKey });
}
export function setPic(label, patch, mergeKey, ids) {
  updatePics(label, (x) => { x.pic = cleanPic({ ...(x.pic || {}), ...patch }); }, mergeKey, ids);
}

// ───────────────────────── thumbnails from the actual picture ─────────────────────────
/** Object URLs of the picture with each variant's `pic` (in order). */
export async function variantUrls(e, variants, size = 110) {
  const bitmap = await bitmapCopy(e.media);
  const mask = e.pic?.bg?.mask && store.media.has(e.pic.bg.mask) ? await bitmapCopy(e.pic.bg.mask) : null;
  const blobs = await runJob('variants', { bitmap, mask, size, variants: variants.map((v) => F.normPic(v)), colors: colors() });
  return blobs.map((b) => URL.createObjectURL(b));
}

function galleryCell(label, on, onClick, thumb = null) {
  const th = h('div', { class: 'pf-th' });
  if (thumb) th.append(thumb);
  const c = h('button', { type: 'button', class: `pf-cell${on ? ' on' : ''}`, title: label }, th, h('span', { text: label }));
  c.addEventListener('click', onClick);
  return c;
}

// ───────────────────────── crop helpers ─────────────────────────
async function natAspect(e) {
  if (e.natW > 0 && e.natH > 0) return e.natW / e.natH;
  const s = await mediaSize(e.media);
  return s.w / s.h;
}
/** Crop the picture to an aspect ratio (largest centred region), element resized. */
export async function cropToAspect(ratio) {
  const els = selPics();
  updatePics(t('pic.cropAspect'), (x) => {
    const c = x.crop || { l: 0, t: 0, r: 0, b: 0 };
    const fw = x.w / (1 - c.l - c.r), fh = x.h / (1 - c.t - c.b);
    const x0 = x.x - c.l * fw, y0 = x.y - c.t * fh;
    let vw, vh;
    if (fw / fh > ratio) { vh = fh; vw = fh * ratio; } else { vw = fw; vh = fw / ratio; }
    const l = (fw - vw) / 2 / fw, tp = (fh - vh) / 2 / fh;
    x.crop = { l, r: l, t: tp, b: tp };
    x.x = x0 + l * fw; x.y = y0 + tp * fh; x.w = vw; x.h = vh;
  });
  if (els.length === 1) { canvas.cropping = els[0].id; canvas.drawOverlay(); }
}
/** Fill: the picture covers its box (no distortion); Fit: all of it shows inside the box. */
export async function cropFillFit(mode) {
  const els = selPics();
  const asp = new Map();
  for (const e of els) asp.set(e.id, await natAspect(e));
  updatePics(t(mode === 'fill' ? 'pic.fill' : 'pic.fit'), (x) => {
    const A = asp.get(x.id) || 1, B = x.w / x.h;
    if (mode === 'fill') {
      if (A > B) { const k = (1 - B / A) / 2; x.crop = { l: k, r: k, t: 0, b: 0 }; } else { const k = (1 - A / B) / 2; x.crop = { l: 0, r: 0, t: k, b: k }; }
    } else if (A > B) { const k = (1 - A / B) / 2; x.crop = { l: 0, r: 0, t: k, b: k }; } else { const k = (1 - B / A) / 2; x.crop = { l: k, r: k, t: 0, b: 0 }; }
  });
}
export function setMaskShape(id) {
  const info = SHAPES.find((s) => s.id === id);
  updatePics(t('pic.cropShape'), (x) => { x.mask = id === 'rect' ? null : id; x.maskAdj = info?.adj ? [...info.adj] : null; if (x.mask) x.radius = 0; });
}
export function editMask() {
  const e = selPics()[0];
  if (!e) return;
  canvas.cropping = canvas.cropping === e.id ? null : e.id;
  canvas.drawOverlay();
}
export const ASPECTS = [['1:1', 1], ['2:3', 2 / 3], ['3:2', 3 / 2], ['3:4', 3 / 4], ['4:3', 4 / 3], ['3:5', 3 / 5], ['5:3', 5 / 3], ['4:5', 4 / 5], ['5:4', 5 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16], ['16:10', 16 / 10], ['10:16', 10 / 16]];

// ───────────────────────── reset / change ─────────────────────────
const EFFECT_FIELDS = ['shadow', 'glow', 'softEdge', 'reflection', 'format3d', 'rot3d'];
export function resetPicture(withSize = false) {
  const asp = new Map();
  const go = () => updatePics(t(withSize ? 'pic.resetSize' : 'pic.reset'), (x) => {
    x.pic = null; x.picOut = null; x.filters = {}; x.mask = null; x.maskAdj = null; x.radius = 0;
    x.line = { color: '#000000', width: 0, dash: 'solid' };
    for (const k of EFFECT_FIELDS) x[k] = k === 'softEdge' ? 0 : null;
    if (withSize) {
      const s = asp.get(x.id);
      const cx = x.x + x.w / 2, cy = x.y + x.h / 2;
      x.crop = { l: 0, t: 0, r: 0, b: 0 }; x.rot = 0; x.flipH = false; x.flipV = false;
      if (s) {
        const d = store.doc.size, k = Math.min(1, (d.w * 0.95) / s.w, (d.h * 0.95) / s.h);
        x.w = Math.round(s.w * k); x.h = Math.round(s.h * k); x.natW = s.w; x.natH = s.h;
      }
      x.x = Math.round(cx - x.w / 2); x.y = Math.round(cy - x.h / 2);
    }
  });
  if (!withSize) { go(); return; }
  Promise.all(selPics().map(async (e) => asp.set(e.id, await mediaSize(e.media)))).then(go);
}

/** Change Picture: new picture, same size, format and position (cropped to fill the box). */
export async function changePicture(target = selPics()[0]) {
  if (!target) return;
  const P = await import('../io/platform.js');
  const [f] = await P.pickFiles({ filters: P.FILTERS.image });
  if (!f) return;
  return changePictureBytes(target, f.bytes, f.name);
}
/** Change Picture with given bytes: every picture format (package dnd: imageImport — EMF, TIFF, HEIC, PSD …). */
export async function changePictureBytes(target, bytes, name) {
  let pic;
  try { pic = await (await import('../dnd/dnd.js')).storePicture(bytes, name, { page: 0 }); }
  catch (e) { (await import('../editor/dialogs.js')).alertBox(e.message || String(e), { kind: 'error', detail: name }); return; }
  if (Array.isArray(pic)) pic = pic[0];
  if (!pic) return;
  const id = pic.media, s = { w: pic.w, h: pic.h };
  const f = { name };
  ops.updateEl(target.id, t('pic.change'), (x) => {
    x.media = id; x.original = pic.original || null; x.natW = s.w; x.natH = s.h; x.picOut = null;
    if (x.pic) { const p = { ...x.pic }; delete p.bg; delete p.alpha; delete p.transparentColor; x.pic = cleanPic(p); }
    const A = s.w / s.h, B = x.w / x.h;
    if (A > B) { const k = (1 - B / A) / 2; x.crop = { l: k, r: k, t: 0, b: 0 }; } else { const k = (1 - A / B) / 2; x.crop = { l: 0, r: 0, t: k, b: k }; }
    if (!x.name || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(x.name)) x.name = f.name;
  });
}

// ───────────────────────── Picture Effects / Border / Crop menus ─────────────────────────
// Every row shows the selected picture itself with that border / effect / frame (as PowerPoint's
// galleries do). The menu icon is an inline SVG holding a small copy of the picture.
const sw = (body) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const thumbCache = new Map();   // media id → data URL (null while it is made)
/** Small data-URL copy of what the picture shows now (null until ready). */
export function picThumbUrl(e) {
  if (!e?.media || !store.doc) return null;
  const id = pictureSource(e, store.doc.theme).media || e.media;
  if (thumbCache.get(id)) return thumbCache.get(id);
  if (!thumbCache.has(id)) picThumbAsync(e).catch(() => {});
  return null;
}
export async function picThumbAsync(e) {
  const id = pictureSource(e, store.doc.theme).media || e.media;
  if (thumbCache.get(id)) return thumbCache.get(id);
  thumbCache.set(id, null);
  try {
    const b = await decodeMedia(id);
    const k = Math.min(1, 96 / Math.max(b.width, b.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    thumbCache.set(id, url);
    if (thumbCache.size > 40) thumbCache.delete(thumbCache.keys().next().value);
    return url;
  } catch (err) { thumbCache.delete(id); throw err; }
}
let iconSeq = 0;
/** 24 × 24 icon: the picture with fields `o` (line, mask, shadow, glow, softEdge, reflection, format3d, rot3d) over its own. */
export function picIcon(e, o = {}, { box = 24 } = {}) {
  const url = e ? picThumbUrl(e) : null;
  if (!url) return null;
  const f = { ...e, ...o };
  const n = `pi${++iconSeq}`;
  const ar = (e.w || 4) / (e.h || 3);
  const maxW = box * 0.66, maxH = box * (f.reflection ? 0.45 : 0.56);
  const w = ar > maxW / maxH ? maxW : maxH * ar, h = w / ar;
  const x = (box - w) / 2, y = (box - h) / 2 - (f.reflection ? box * 0.12 : 0);
  const k = w / Math.max(1, e.w);
  let shapeD;
  if (f.mask && f.mask !== 'rect') shapeD = maskGeometry(f.mask, w, h, f.maskAdj).d;
  else {
    const r = Math.min((f.radius || 0) * k, w / 2, h / 2);
    shapeD = r ? `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z` : `M0 0H${w}V${h}H0Z`;
  }
  const defs = [`<clipPath id="${n}c"><path d="${shapeD}"/></clipPath>`];
  const s = Math.max(0.35, k * 3);
  let shadowF = '';
  if (f.glow) defs.push(`<filter id="${n}g" x="-60%" y="-60%" width="220%" height="220%"><feMorphology in="SourceAlpha" operator="dilate" radius="${Math.max(0.6, f.glow.size * s * 0.3).toFixed(2)}"/><feGaussianBlur stdDeviation="${Math.max(0.5, f.glow.size * s * 0.25).toFixed(2)}"/><feFlood flood-color="${themeHex(f.glow.color)}" flood-opacity=".85"/><feComposite operator="in" in2="SourceGraphic"/></filter>`);
  if (f.shadow && (f.shadow.kind || 'outer') === 'outer') {
    defs.push(`<filter id="${n}s" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${((f.shadow.dx || 0) * s * 0.4).toFixed(2)}" dy="${((f.shadow.dy || 0) * s * 0.4).toFixed(2)}" stdDeviation="${Math.max(0.3, (f.shadow.blur || 0) * s * 0.18).toFixed(2)}" flood-color="#000" flood-opacity="0.55"/></filter>`);
    shadowF = ` filter="url(#${n}s)"`;
  }
  if (f.softEdge > 0) defs.push(`<filter id="${n}b"><feGaussianBlur stdDeviation="${Math.max(0.4, f.softEdge * s * 0.18).toFixed(2)}"/></filter><mask id="${n}m"><path d="${shapeD}" fill="#fff" filter="url(#${n}b)"/></mask>`);
  let pic = `<g clip-path="url(#${n}c)"${f.softEdge > 0 ? ` mask="url(#${n}m)"` : ''}><image href="${url}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" preserveAspectRatio="xMidYMid slice"/>`;
  if (f.shadow?.kind === 'inner') pic += `<path d="${shapeD}" fill="none" stroke="#000" stroke-opacity=".55" stroke-width="2.2" transform="translate(${Math.sign(f.shadow.dx || 0) * 0.8},${Math.sign(f.shadow.dy || 0) * 0.8})"/>`;
  if (f.format3d?.bevel) pic += `<path d="${shapeD}" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="1.6" transform="translate(-.5,-.5)"/><path d="${shapeD}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="1.2" transform="translate(.6,.6)"/>`;
  pic += '</g>';
  const ln = f.line || {};
  if (ln.width > 0) {
    const W = Math.min(3.2, Math.max(0.7, ln.width * k * 2.5));
    const dash = dashArray(ln.dash, W);
    for (const [off, sw2] of compoundStrokes(ln.compound, W)) {
      const sx = 1 - (2 * off) / w, sy = 1 - (2 * off) / h;
      pic += `<path d="${shapeD}" fill="none" stroke="${themeHex(ln.color || '#000000')}" stroke-width="${sw2.toFixed(2)}"${dash ? ` stroke-dasharray="${dash}"` : ''} transform="translate(${off.toFixed(2)},${off.toFixed(2)}) scale(${sx.toFixed(3)},${sy.toFixed(3)})" vector-effect="non-scaling-stroke"/>`;
    }
  }
  let body = '';
  if (f.shadow?.kind === 'perspective') body += `<ellipse cx="${w / 2}" cy="${h}" rx="${w * 0.45}" ry="${h * 0.12}" fill="#000" fill-opacity=".35" transform="skewX(${-(f.shadow.skew || 0) / 2})"/>`;
  if (f.glow) body += `<g filter="url(#${n}g)"><path d="${shapeD}" fill="#000"/></g>`;
  body += `<g${shadowF}>${pic}</g>`;
  if (f.reflection) {
    defs.push(`<linearGradient id="${n}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${f.reflection.opacity ?? 0.4}"/><stop offset="${Math.min(1, (f.reflection.size || 40) / 100)}" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="${n}rm"><rect width="${w}" height="${h}" fill="url(#${n}r)"/></mask>`);
    body += `<g transform="translate(0,${(h + (f.reflection.gap || 0) * k).toFixed(2)})"><g mask="url(#${n}rm)"><g transform="translate(0,${h}) scale(1,-1)">${pic}</g></g></g>`;
  }
  const r3 = f.rot3d;
  const sinX = Math.sin(((r3?.x || 0) * Math.PI) / 180), sinY = Math.sin(((r3?.y || 0) * Math.PI) / 180);
  const tf = r3 ? ` transform="translate(${w / 2},${h / 2}) rotate(${-(r3.z || 0)}) skewY(${(sinX * 12).toFixed(1)}) scale(${(1 - Math.abs(sinX) * 0.25).toFixed(2)},${(1 - Math.abs(sinY) * 0.3).toFixed(2)}) translate(${-w / 2},${-h / 2})"` : '';
  return `<svg viewBox="0 0 ${box} ${box}" xmlns="http://www.w3.org/2000/svg"><defs>${defs.join('')}</defs><g transform="translate(${x.toFixed(2)},${y.toFixed(2)})"><g${tf}>${body}</g></g></svg>`;
}
const fxIcon = (extra = '') => sw(`${extra}<rect x="6" y="6" width="12" height="12" rx="1.5" fill="#38bdf8"/><path d="M7 16l3-3.5 2 2 2-2.5 3 4z" fill="#22c55e"/>`);
const PIC_CLEAR = { shadow: null, glow: null, softEdge: 0, reflection: null, format3d: null, rot3d: null };
export function applyFields(label, patch) {
  const ids = store.selection.slice();
  store.change(label, () => { for (const id of ids) { const f = findElement(store.slide, id); if (f) Object.assign(f.el, JSON.parse(JSON.stringify(patch))); } });
}
const themeHex = (c) => resolveColor(c, store.doc?.theme);
/** Icon for a menu row: the picture with `o` applied, else the fallback. */
const pi = (o, fallback) => picIcon(selPics()[0], o) || fallback;
const bevelOf = (k) => ({ bevel: { kind: k, w: 6, h: 6 }, bevelB: null, depth: null, contour: null, material: 'plastic', lighting: 'threePt', lightAngle: 0 });
export function effectsMenu() {
  const e0 = selPics()[0];
  if (e0) picThumbUrl(e0);
  const shadowItems = (kind) => SHADOW_PRESETS[kind].map((p) => ({ label: t(`pic.sh.${p.id}`), icon: pi({ ...PIC_CLEAR, shadow: { ...p } }, fxIcon()), action: () => applyFields(t('pic.shadow'), { shadow: { ...p } }) }));
  const none = (label, patch) => ({ label: t('pic.none'), icon: pi({ ...patch }, icon('eyeOff')), action: () => applyFields(label, patch) });
  return [
    { label: t('pic.effPreset'), icon: pi({ ...PIC_CLEAR, shadow: EFFECT_PRESETS[0].shadow }, fxIcon()), submenu: [none(t('pic.effects'), PIC_CLEAR),
      ...EFFECT_PRESETS.map((p, i) => { const { id, ...rest } = p; void id; const patch = { ...PIC_CLEAR, ...rest }; return { label: t('pic.presetN', { n: i + 1 }), icon: pi(patch, fxIcon()), action: () => applyFields(t('pic.effects'), patch) }; })] },
    { label: t('pic.shadow'), icon: pi({ shadow: SHADOW_PRESETS.outer[0] }, icon('shadow')), submenu: [none(t('pic.shadow'), { shadow: null }),
      { label: t('pic.shOuter'), icon: pi({ shadow: SHADOW_PRESETS.outer[0] }, icon('shadow')), submenu: shadowItems('outer') },
      { label: t('pic.shInner'), icon: pi({ shadow: SHADOW_PRESETS.inner[4] }, icon('shadow')), submenu: shadowItems('inner') },
      { label: t('pic.shPersp'), icon: pi({ shadow: SHADOW_PRESETS.perspective[1] }, icon('shadow')), submenu: shadowItems('perspective') }] },
    { label: t('pic.reflection'), icon: pi({ reflection: REFLECTION_PRESETS[1] }, fxIcon()), submenu: [none(t('pic.reflection'), { reflection: null }),
      ...REFLECTION_PRESETS.map((p) => { const rf = { opacity: p.opacity, gap: p.gap, size: p.size }; return { label: t(`pic.rf.${p.id}`), icon: pi({ reflection: rf }, fxIcon()), action: () => applyFields(t('pic.reflection'), { reflection: rf }) }; })] },
    { label: t('pic.glow'), icon: pi({ glow: { color: GLOW_COLORS[0], size: GLOW_SIZES[2] } }, fxIcon()), submenu: [none(t('pic.glow'), { glow: null }),
      ...GLOW_SIZES.map((size) => ({ label: t('pic.glowSize', { n: Math.round(size * 72 / 96) }), icon: pi({ glow: { color: GLOW_COLORS[0], size } }, fxIcon()),
        submenu: GLOW_COLORS.map((c) => ({ label: c.slice(6), icon: pi({ glow: { color: c, size } }, sw(`<rect x="2" y="2" width="20" height="20" rx="5" fill="${themeHex(c)}" fill-opacity=".45"/><rect x="6" y="6" width="12" height="12" rx="1.5" fill="${themeHex(c)}"/>`)), action: () => applyFields(t('pic.glow'), { glow: { color: c, size } }) })) }))] },
    { label: t('pic.softEdges'), icon: pi({ softEdge: SOFT_EDGE_SIZES[3] }, fxIcon()), submenu: [none(t('pic.softEdges'), { softEdge: 0 }),
      ...SOFT_EDGE_SIZES.map((s) => ({ label: `${Math.round(s * 72 / 96 * 10) / 10} pt`, icon: pi({ softEdge: s }, fxIcon()), action: () => applyFields(t('pic.softEdges'), { softEdge: s }) }))] },
    { label: t('pic.bevel'), icon: pi({ format3d: bevelOf('circle') }, fxIcon()), submenu: [none(t('pic.bevel'), { format3d: null }),
      ...Object.keys(BEVELS).map((k) => ({ label: t(`pic.bv.${k}`), icon: pi({ format3d: bevelOf(k) }, fxIcon()), action: () => applyFields(t('pic.bevel'), { format3d: bevelOf(k) }) }))] },
    { label: t('pic.rot3d'), icon: pi({ rot3d: { x: 20, y: 0, z: 0 } }, fxIcon()), submenu: [none(t('pic.rot3d'), { rot3d: null }),
      ...['parallel', 'perspective', 'oblique'].map((cat) => ({ label: t(`pic.r3.${cat}`), icon: icon('rotate'), submenu: ROT3D_PRESETS.filter((p) => p.cat === cat).map((p) => { const r3 = { preset: p.id, x: p.x, y: p.y, z: p.z, persp: p.persp }; return { label: p.id.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()), icon: pi({ rot3d: r3 }, icon('rotate')), action: () => applyFields(t('pic.rot3d'), { rot3d: r3 }) }; }) }))] },
  ];
}
export const BORDER_WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6, 9, 12];
export const COMPOUNDS = ['sng', 'dbl', 'thickThin', 'thinThick', 'tri'];
export function borderMenu() {
  const e0 = selPics()[0];
  if (e0) picThumbUrl(e0);
  const cur = { color: '#000000', width: 1.33, dash: 'solid', ...(e0?.line || {}) };
  if (!(cur.width > 0)) cur.width = 2;
  const withLine = (patch) => ({ line: { ...cur, ...patch } });
  const setLine = (patch) => updatePics(t('pic.border'), (x) => { x.line = { color: '#000000', width: 1.33, dash: 'solid', ...(x.line || {}), ...patch }; if (!(x.line.width > 0)) x.line.width = 1.33; });
  const colorsList = ['theme:text', 'theme:bg', 'theme:accent1', 'theme:accent2', 'theme:accent3', 'theme:accent4', 'theme:accent5', 'theme:accent6', '#000000', '#ffffff', '#c00000', '#ffc000', '#00b050', '#0070c0', '#7030a0'];
  return [
    { label: t('pic.noBorder'), icon: pi({ line: { width: 0 } }, icon('eyeOff')), action: () => updatePics(t('pic.border'), (x) => { x.line = { ...(x.line || {}), width: 0 }; }) },
    { label: t('i.color'), icon: icon('textColor'), submenu: colorsList.map((c) => ({ label: c.startsWith('theme:') ? c.slice(6) : c, icon: pi(withLine({ color: c, width: Math.max(cur.width, 4) }), sw(`<rect x="3" y="3" width="18" height="18" rx="3" fill="${themeHex(c)}" stroke="#8888"/>`)), action: () => setLine({ color: c }) })) },
    { label: t('pic.weight'), icon: icon('line'), submenu: BORDER_WEIGHTS.map((w) => { const px = Math.round(w * 96 / 72 * 100) / 100; return { label: `${w} pt`, icon: pi(withLine({ width: Math.max(px, 1) * 2 }), sw(`<path d="M3 12h18" stroke="#334155" stroke-width="${Math.min(8, Math.max(0.6, w))}"/>`)), action: () => setLine({ width: px }) }; }) },
    { label: t('pic.dashes'), icon: icon('line'), submenu: Object.keys(DASHES).map((d) => ({ label: t(`pic.dash.${d}`), icon: pi(withLine({ dash: d, width: Math.max(cur.width, 4) }), sw(`<path d="M2 12h20" stroke="#334155" stroke-width="2" stroke-dasharray="${(DASHES[d] || '').split(' ').map((v) => v * 2).join(' ')}"/>`)), action: () => setLine({ dash: d }) })) },
    { label: t('pic.compound'), icon: icon('line'), submenu: COMPOUNDS.map((c) => ({ label: t(`pic.cmpd.${c}`), icon: pi(withLine({ compound: c === 'sng' ? undefined : c, width: Math.max(cur.width, 8) }), sw(`<path d="M2 8h20M2 16h20" stroke="#334155" stroke-width="${c === 'sng' ? 0 : 2}"/><path d="M2 12h20" stroke="#334155" stroke-width="${c === 'sng' ? 4 : c === 'tri' ? 2 : 0}"/>`)), action: () => setLine({ compound: c === 'sng' ? undefined : c }) })) },
  ];
}
/** Picture clipped to a shape / cropped to an aspect ratio, as an SVG (crop gallery and menus). */
export function cropThumbSvg(e, { mask = null, ratio = null, size = 24 } = {}) {
  const url = picThumbUrl(e);
  if (!url) return null;
  const n = `pc${++iconSeq}`;
  const A = (e.natW && e.natH) ? e.natW / e.natH : (e.w / e.h) || 1;
  if (ratio) {
    // the whole picture dimmed, the part kept by the ratio bright
    const w = A >= 1 ? size * 0.9 : size * 0.9 * A, h = w / A, x = (size - w) / 2, y = (size - h) / 2;
    let vw, vh;
    if (A > ratio) { vh = h; vw = h * ratio; } else { vw = w; vh = w / ratio; }
    return `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="${n}"><rect x="${(x + (w - vw) / 2).toFixed(2)}" y="${(y + (h - vh) / 2).toFixed(2)}" width="${vw.toFixed(2)}" height="${vh.toFixed(2)}"/></clipPath></defs><image href="${url}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" preserveAspectRatio="none" opacity=".3"/><image href="${url}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" preserveAspectRatio="none" clip-path="url(#${n})"/></svg>`;
  }
  const info = SHAPES.find((s) => s.id === mask);
  const d = maskGeometry(mask || 'rect', size, size, info?.adj).d;
  return `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="${n}"><path d="${d}"/></clipPath></defs><image href="${url}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${n})"/><path d="${d}" fill="none" stroke="#64748b" stroke-width=".6"/></svg>`;
}
export function cropMenu() {
  const e0 = selPics()[0];
  if (e0) picThumbUrl(e0);
  const ci = (o, fb) => (e0 && cropThumbSvg(e0, o)) || fb;
  const first = (cat) => SHAPES.find((s) => s.cat === cat)?.id || 'rect';
  return [
    { label: t('cmd.crop'), icon: icon('crop'), action: () => editMask() },
    { label: t('pic.cropShape'), icon: ci({ mask: 'ellipse' }, icon('picCropShape')), submenu: SHAPE_CATS.map((c) => ({ label: L(c), icon: ci({ mask: first(c.id) }, shapeIconSvg(first(c.id))), submenu: SHAPES.filter((s) => s.cat === c.id).map((s) => ({ label: L(s), icon: ci({ mask: s.id }, shapeIconSvg(s.id)), action: () => setMaskShape(s.id) })) })) },
    { label: t('pic.cropAspect'), icon: ci({ ratio: 16 / 9 }, icon('picAspect')), submenu: ASPECTS.map(([nm, r]) => ({ label: nm, icon: ci({ ratio: r }, sw(`<rect x="${12 - Math.min(9, 9 * r)}" y="${12 - Math.min(9, 9 / r)}" width="${2 * Math.min(9, 9 * r)}" height="${2 * Math.min(9, 9 / r)}" rx="1" fill="#3b82f6"/>`)), action: () => cropToAspect(r) })) },
    { label: t('pic.fill'), icon: icon('picFill'), action: () => cropFillFit('fill') },
    { label: t('pic.fit'), icon: icon('picFit'), action: () => cropFillFit('fit') },
  ];
}

// ───────────────────────── inspector sections ─────────────────────────
function optSlider(label, value, { min, max, step = 1, unit = '' }, onLive, onCommit) {
  const num = h('input', { type: 'number', min, max, step, value });
  const r = range(value, { min, max, step, onChange: (v, { live }) => { num.value = v; if (live) onLive?.(v); else onCommit(v); } });
  num.addEventListener('change', () => { const v = clamp(Number(num.value) || 0, min, max); num.value = v; r.value = v; onCommit(v); });
  num.addEventListener('keydown', (e) => e.stopPropagation());
  const wrap = h('div', { class: 'pf-opt' }, h('label', { text: label, title: label }), r, h('div', { style: 'display:flex;align-items:center;gap:2px' }, num, unit ? h('span', { class: 'unit', text: unit }) : null));
  wrap.set = (v) => { num.value = v; r.value = v; };
  return wrap;
}
export const SLIDERS = [
  { key: 'sharpen', label: 'pic.sharpness', min: -100, max: 100, unit: '%' },
  { key: 'brightness', label: 'pic.brightness', min: -100, max: 100, unit: '%' },
  { key: 'contrast', label: 'pic.contrast', min: -100, max: 100, unit: '%' },
  { key: 'saturation', label: 'pic.saturation', min: 0, max: 400, unit: '%' },
  { key: 'temperature', label: 'pic.temperature', min: 1500, max: 11500, step: 100, unit: 'K' },
  { key: 'transparency', label: 'pic.transparency', min: 0, max: 100, unit: '%' },
];

/** Picture sections of the inspector (Format tab) for selected pictures. */
export function pictureSections(e, legacy) {
  injectCss();
  if (e.media) picThumbUrl(e);   // menus and galleries show the picture itself
  if (!e.media) return [legacy?.(e)].filter(Boolean);
  const run = (id) => import('../editor/commands.js').then((m) => m.run(id));
  const tb = (ic, key, cmd) => ibtn(ic, t(key), () => run(cmd));
  const dd = (ic, key, items) => { const b = ibtn(ic, t(key), () => { const r = b.getBoundingClientRect(); ContextMenu.show(r.left, r.bottom + 2, items()); }); return b; };
  const tools = h('div', { class: 'pic-tools' },
    tb('picCorrect', 'pic.corrections', 'picCorrections'), tb('picColor', 'pic.color', 'picColor'),
    tb('picArtistic', 'pic.artistic', 'picArtistic'), tb('picTransparency', 'pic.transparency', 'picTransparency'),
    tb('picRemoveBg', 'pic.removeBg', 'picRemoveBg'), tb('picAlpha', 'pic.instantAlpha', 'picInstantAlpha'),
    tb('picPickColor', 'pic.setTransparent', 'picSetTransparent'), tb('picStyles', 'pic.styles', 'picStyles'),
    dd('picBorder', 'pic.border', borderMenu), dd('picEffects', 'pic.effects', effectsMenu),
    dd('crop', 'cmd.crop', cropMenu), tb('picMask', 'pic.editMask', 'picEditMask'),
    tb('picCompress', 'pic.compress', 'picCompress'), tb('picChange', 'pic.change', 'picChange'),
    tb('picReset', 'pic.reset', 'picReset'), tb('picResetSize', 'pic.resetSize', 'picResetSize'),
    tb('picSave', 'pic.saveAs', 'picSaveAs'));
  const p = F.normPic(e.pic);
  const adj = h('div', { style: 'display:flex;flex-direction:column;gap:5px' });
  for (const s of SLIDERS) adj.append(optSlider(t(s.label), p[s.key], s, null, (v) => setPic(t(s.label), { [s.key]: v }, `pic-${s.key}`)));
  const rcList = F.recolorPresets();
  const curRc = rcList.find((r) => JSON.stringify(r.recolor) === JSON.stringify(p.recolor || null))?.id || (p.recolor ? 'custom' : 'none');
  adj.append(row(t('pic.recolor'), select([...rcList.map((r) => ({ value: r.id, label: L(r) })), ...(curRc === 'custom' ? [{ value: 'custom', label: t('pic.custom') }] : [])], curRc, (v) => setPic(t('pic.recolor'), { recolor: rcList.find((r) => r.id === v)?.recolor || null }))));
  adj.append(row(t('pic.artistic'), select([{ value: '', label: t('pic.none') }, ...F.ARTISTIC.map((a) => ({ value: a.id, label: L(a) }))], p.artistic?.effect || '', (v) => setPic(t('pic.artistic'), { artistic: v ? { effect: v, amount: p.artistic?.amount ?? 50 } : null }))));
  if (p.artistic) adj.append(optSlider(t('pic.amount'), p.artistic.amount ?? 50, { min: 0, max: 100, unit: '%' }, null, (v) => setPic(t('pic.amount'), { artistic: { ...p.artistic, amount: v } }, 'pic-amount')));
  if (p.transparentColor || p.alpha.length || p.bg) {
    adj.append(h('div', { class: 'ibtn-row' },
      p.transparentColor ? ibtn('eyeOff', t('pic.clearTransparent'), () => setPic(t('pic.setTransparent'), { transparentColor: null })) : null,
      p.alpha.length ? ibtn('undo', t('pic.undoAlpha'), () => setPic(t('pic.instantAlpha'), { alpha: p.alpha.slice(0, -1) })) : null,
      p.bg ? ibtn('eyeOff', t('pic.restoreBg'), () => setPic(t('pic.removeBg'), { bg: null })) : null));
  }
  const pending = e.picOut?.key !== F.picKey(e, colors()) && F.needsFx(e);
  const sec2 = section(t('pic.adjust'), 'picCorrect', adj);
  if (pending) { sec2.style.position = 'relative'; sec2.append(h('div', { class: 'pic-busy', title: t('pic.working') })); }
  return [section(t('pic.picture'), 'picFormat', tools), sec2, legacy?.(e)].filter(Boolean);
}

// ───────────────────────── Format Picture window ─────────────────────────
const TABS = [
  { id: 'corrections', icon: 'picCorrect', label: 'pic.corrections' },
  { id: 'color', icon: 'picColor', label: 'pic.color' },
  { id: 'artistic', icon: 'picArtistic', label: 'pic.artistic' },
  { id: 'transparency', icon: 'picTransparency', label: 'pic.transparency' },
  { id: 'crop', icon: 'crop', label: 'cmd.crop' },
  { id: 'styles', icon: 'picStyles', label: 'pic.styles' },
];
const pctLabel = (v) => `${v > 0 ? '+' : ''}${v}%`;

export function formatPictureDialog(tab = 'corrections') {
  const first = selPics()[0];
  if (!first) { toast(t('pic.selectPicture')); return null; }
  const targetIds = selPics().map((e) => e.id);
  const cur = () => findElement(store.slide, targetIds[0])?.el || null;
  let urls = [];
  const revoke = () => { for (const u of urls) URL.revokeObjectURL(u); urls = []; };
  const tabsBar = h('div', { class: 'dlg-tabs' });
  const main = h('div', { class: 'pf-main' });
  const pvImg = h('img', { alt: '' });
  const preview = h('div', { class: 'pf-preview' }, pvImg);
  const opts = h('div', { style: 'display:flex;flex-direction:column;gap:6px' });
  const body = h('div', { class: 'pf-wrap' }, cssNode(), tabsBar, h('div', { class: 'pf-layout' }, main, h('div', { class: 'pf-side' }, preview, opts)));
  let active = tab;
  let pvSeq = 0;
  const showPreview = async (patch = {}) => {
    const e = cur(); if (!e) return;
    const n = ++pvSeq;
    try {
      const [u] = await variantUrls(e, [{ ...F.normPic(e.pic), ...patch }], 420);
      if (n !== pvSeq) { URL.revokeObjectURL(u); return; }
      urls.push(u); pvImg.src = u;
    } catch (err) { console.warn(err); }
  };
  let liveTimer = null;
  const livePreview = (patch) => { clearTimeout(liveTimer); liveTimer = setTimeout(() => showPreview(patch), 90); };
  const apply = (label, patch, mergeKey) => { setPic(label, patch, mergeKey, targetIds); refresh(); };
  const refresh = () => { clearTimeout(refresh.t); refresh.t = setTimeout(() => { draw(); }, 30); };

  /** gallery: variants → cells with thumbnails filled in when ready */
  function gallery(head, items, cls = '') {
    const e = cur();
    const grid = h('div', { class: `pf-grid ${cls}` });
    const cells = items.map((it) => galleryCell(it.label, it.on, () => apply(it.undo || head, it.patch)));
    grid.append(...cells);
    const base = F.normPic(e.pic);
    variantUrls(e, items.map((it) => ({ ...base, ...it.patch })), 110).then((list) => {
      list.forEach((u, i) => { urls.push(u); const im = h('img', { src: u, alt: '' }); cells[i].querySelector('.pf-th').append(im); });
    }).catch((err) => console.warn(err));
    return [h('div', { class: 'pf-head', text: head }), grid];
  }

  const panes = {
    corrections() {
      const p = F.normPic(cur().pic);
      main.append(...gallery(t('pic.sharpenSoften'), F.SHARPEN_PRESETS.map((v) => ({ label: v < 0 ? t('pic.softenN', { n: -v }) : v > 0 ? t('pic.sharpenN', { n: v }) : t('pic.sharpenN', { n: 0 }), on: p.sharpen === v, patch: { sharpen: v } })), 'five'));
      const bc = [];
      for (const c of F.BC_STEPS) for (const b of F.BC_STEPS) bc.push({ label: `${t('pic.brightnessShort')} ${pctLabel(b)} ${t('pic.contrastShort')} ${pctLabel(c)}`, on: p.brightness === b && p.contrast === c, patch: { brightness: b, contrast: c } });
      main.append(...gallery(t('pic.brightContrast'), bc, 'five'));
      optSliders(['sharpen', 'brightness', 'contrast']);
    },
    color() {
      const e = cur(), p = F.normPic(e.pic);
      main.append(...gallery(t('pic.saturation'), F.SATURATION_PRESETS.map((v) => ({ label: `${t('pic.saturation')}: ${v}%`, on: p.saturation === v, patch: { saturation: v } }))));
      main.append(...gallery(t('pic.colorTone'), F.TEMPERATURE_PRESETS.map((v) => ({ label: `${t('pic.temperature')}: ${v}K`, on: p.temperature === v, patch: { temperature: v } }))));
      main.append(...gallery(t('pic.recolor'), F.recolorPresets().map((r) => ({ label: L(r), on: JSON.stringify(r.recolor) === JSON.stringify(p.recolor || null), patch: { recolor: r.recolor } }))));
      optSliders(['saturation', 'temperature']);
      const tone = { v: p.recolor?.tone || 'dark' };
      opts.append(h('div', { class: 'pf-head', text: t('pic.moreVariations') }),
        h('div', { class: 'pf-opt' }, h('label', { text: t('pic.dark') }), colorButton(p.recolor?.kind === 'duotone' && p.recolor.dark ? p.recolor.dark : null, (v) => { if (v) apply(t('pic.recolor'), { recolor: { kind: 'duotone', dark: v, light: p.recolor?.light || '#ffffff' } }); }, { allowNone: false }), h('span')),
        h('div', { class: 'pf-opt' }, h('label', { text: t('pic.light') }), colorButton(p.recolor?.kind === 'duotone' && p.recolor.light ? p.recolor.light : null, (v) => { if (v) apply(t('pic.recolor'), { recolor: { kind: 'duotone', dark: p.recolor?.dark || '#000000', light: v } }); }, { allowNone: false }), h('span')),
        h('div', { class: 'pf-btns' }, ibtn('picPickColor', t('pic.setTransparent'), () => { ctx.close(); import('./picTools.js').then((m) => m.startPickTransparent()); }),
          p.transparentColor ? ibtn('eyeOff', t('pic.clearTransparent'), () => apply(t('pic.setTransparent'), { transparentColor: null })) : null));
      void tone;
      if (p.transparentColor) opts.append(optSliderPatch(t('pic.tolerance'), p.transparentColor.tolerance ?? 8, { min: 0, max: 100, unit: '%' }, (v) => ({ transparentColor: { ...p.transparentColor, tolerance: v } }), t('pic.setTransparent')));
    },
    artistic() {
      const p = F.normPic(cur().pic);
      main.append(...gallery(t('pic.artistic'), [{ id: '', ko: '없음', en: 'None' }, ...F.ARTISTIC].map((a) => ({ label: L(a), on: (p.artistic?.effect || '') === a.id, patch: { artistic: a.id ? { effect: a.id, amount: p.artistic?.amount ?? 50 } : null } }))));
      if (p.artistic) opts.append(optSliderPatch(t('pic.amount'), p.artistic.amount ?? 50, { min: 0, max: 100, unit: '%' }, (v) => ({ artistic: { ...p.artistic, amount: v } }), t('pic.artistic')));
      else opts.append(h('div', { class: 'dlg-hint', text: t('pic.artisticHint') }));
    },
    transparency() {
      const p = F.normPic(cur().pic);
      main.append(...gallery(t('pic.transparency'), [0, 15, 30, 50, 65, 80, 95].map((v) => ({ label: `${t('pic.transparency')}: ${v}%`, on: p.transparency === v, patch: { transparency: v } }))));
      optSliders(['transparency']);
      opts.append(h('div', { class: 'pf-btns' },
        ibtn('picRemoveBg', t('pic.removeBg'), () => { ctx.close(); import('./picDialogs.js').then((m) => m.removeBackgroundDialog()); }),
        ibtn('picAlpha', t('pic.instantAlpha'), () => { ctx.close(); import('./picTools.js').then((m) => m.startInstantAlpha()); }),
        ibtn('picPickColor', t('pic.setTransparent'), () => { ctx.close(); import('./picTools.js').then((m) => m.startPickTransparent()); })));
    },
    crop() {
      const e = cur();
      main.append(h('div', { class: 'pf-head', text: t('pic.cropShape') }));
      for (const c of SHAPE_CATS) {
        main.append(h('div', { class: 'dlg-hint', style: 'margin:6px 0 3px', text: L(c) }));
        const g = h('div', { class: 'pf-shapes' });
        for (const s of SHAPES.filter((x) => x.cat === c.id)) {
          const b = h('button', { type: 'button', title: L(s), html: cropThumbSvg(e, { mask: s.id, size: 28 }) || shapeIconSvg(s.id), class: (e.mask || 'rect') === s.id ? 'on' : '' });
          b.dataset.shape = s.id;
          b.addEventListener('click', () => { setMaskShape(s.id); refresh(); });
          g.append(b);
        }
        main.append(g);
      }
      main.append(h('div', { class: 'pf-head', text: t('pic.cropAspect') }));
      const ag = h('div', { class: 'pf-grid', style: 'grid-template-columns:repeat(auto-fill,minmax(70px,1fr))' });
      for (const [n, r] of ASPECTS) {
        const th = h('span', { html: cropThumbSvg(e, { ratio: r, size: 56 }) || icon('picAspect'), style: 'display:flex;width:56px;height:56px' });
        const c = galleryCell(n, false, async () => { await cropToAspect(r); refresh(); }, th);
        c.dataset.ratio = n;
        ag.append(c);
      }
      main.append(ag);
      // the picture's small copy may still be in the making: redraw once it exists
      if (!picThumbUrl(e)) picThumbAsync(e).then(() => { if (active === 'crop') draw(); }).catch(() => {});
      opts.append(h('div', { class: 'pf-btns' },
        ibtn('crop', t('cmd.crop'), () => { ctx.close(); editMask(); }),
        ibtn('picFill', t('pic.fill'), async () => { await cropFillFit('fill'); refresh(); }),
        ibtn('picFit', t('pic.fit'), async () => { await cropFillFit('fit'); refresh(); }),
        ibtn('refresh', t('pic.resetCrop'), () => { updatePics(t('cmd.crop'), (x) => { x.crop = { l: 0, t: 0, r: 0, b: 0 }; }, null, targetIds); refresh(); })),
      optRowNum(t('i.cornerRadius'), e.radius || 0, { min: 0, max: 1000, unit: 'px' }, (v) => { updatePics(t('i.cornerRadius'), (x) => { x.radius = v; }, 'pic-radius', targetIds); }));
    },
    styles() {
      const e = cur();
      const grid = h('div', { class: 'pf-grid' });
      for (const st of PICTURE_STYLES) {
        const thumb = styleThumb(e, st);
        const on = e.picStyle === st.id;
        grid.append(galleryCell(L(st), on, () => { const patch = { ...stylePatch(st), picStyle: st.id }; applyFields(t('pic.styles'), patch); refresh(); }, thumb));
      }
      main.append(h('div', { class: 'pf-head', text: t('pic.styles') }), grid);
      const ln = e.line || {};
      opts.append(h('div', { class: 'pf-head', text: t('pic.border') }),
        h('div', { class: 'pf-opt' }, h('label', { text: t('i.color') }), colorButton(ln.width > 0 ? ln.color : null, (v) => { updatePics(t('pic.border'), (x) => { x.line = { dash: 'solid', ...(x.line || {}), color: v || '#000000', width: v ? (x.line?.width > 0 ? x.line.width : 2) : 0 }; }, null, targetIds); refresh(); }), h('span')),
        optRowNum(t('pic.weight'), Math.round((ln.width || 0) * 72 / 96 * 100) / 100, { min: 0, max: 100, step: 0.25, unit: 'pt' }, (v) => { updatePics(t('pic.border'), (x) => { x.line = { color: '#000000', dash: 'solid', ...(x.line || {}), width: Math.round(v * 96 / 72 * 100) / 100 }; }, 'pic-bw', targetIds); }),
        h('div', { class: 'pf-opt' }, h('label', { text: t('pic.dashes') }), select(Object.keys(DASHES).map((d) => ({ value: d, label: t(`pic.dash.${d}`) })), ln.dash || 'solid', (v) => updatePics(t('pic.border'), (x) => { x.line = { ...(x.line || {}), dash: v }; }, null, targetIds)), h('span')),
        h('div', { class: 'pf-opt' }, h('label', { text: t('pic.compound') }), select(COMPOUNDS.map((c) => ({ value: c, label: t(`pic.cmpd.${c}`) })), ln.compound || 'sng', (v) => updatePics(t('pic.border'), (x) => { x.line = { ...(x.line || {}), compound: v === 'sng' ? undefined : v }; }, null, targetIds)), h('span')),
        h('div', { class: 'pf-head', text: t('pic.effects') }),
        effSelect(t('pic.shadow'), [{ value: '', label: t('pic.none') }, ...['outer', 'inner', 'perspective'].flatMap((k) => SHADOW_PRESETS[k].map((p) => ({ value: p.id, label: t(`pic.sh.${p.id}`) })))], (() => { const s = e.shadow; if (!s) return ''; const all = Object.values(SHADOW_PRESETS).flat(); return all.find((p) => p.kind === (s.kind || 'outer') && p.dx === s.dx && p.dy === s.dy && p.blur === s.blur)?.id || ''; })(),
          (v) => { const p = Object.values(SHADOW_PRESETS).flat().find((x) => x.id === v); applyFields(t('pic.shadow'), { shadow: p ? { ...p } : null }); }),
        effSelect(t('pic.reflection'), [{ value: '', label: t('pic.none') }, ...REFLECTION_PRESETS.map((p) => ({ value: p.id, label: t(`pic.rf.${p.id}`) }))], REFLECTION_PRESETS.find((p) => e.reflection && p.size === e.reflection.size && p.gap === e.reflection.gap)?.id || '',
          (v) => { const p = REFLECTION_PRESETS.find((x) => x.id === v); applyFields(t('pic.reflection'), { reflection: p ? { opacity: p.opacity, gap: p.gap, size: p.size } : null }); }),
        effSelect(t('pic.glow'), [{ value: '', label: t('pic.none') }, ...GLOW_SIZES.flatMap((s) => GLOW_COLORS.map((c) => ({ value: `${s}|${c}`, label: `${c.slice(6)} · ${Math.round(s * 72 / 96)} pt` })))], e.glow ? `${e.glow.size}|${e.glow.color}` : '',
          (v) => { const [s, c] = v.split('|'); applyFields(t('pic.glow'), { glow: v ? { color: c, size: Number(s) } : null }); }),
        effSelect(t('pic.softEdges'), [{ value: '0', label: t('pic.none') }, ...SOFT_EDGE_SIZES.map((s) => ({ value: String(s), label: `${Math.round(s * 72 / 96 * 10) / 10} pt` }))], String(e.softEdge || 0), (v) => applyFields(t('pic.softEdges'), { softEdge: Number(v) })),
        effSelect(t('pic.bevel'), [{ value: '', label: t('pic.none') }, ...Object.keys(BEVELS).map((k) => ({ value: k, label: t(`pic.bv.${k}`) }))], e.format3d?.bevel?.kind || '',
          (v) => applyFields(t('pic.bevel'), { format3d: v ? { bevel: { kind: v, w: 6, h: 6 }, bevelB: null, depth: null, contour: null, material: 'plastic', lighting: 'threePt', lightAngle: 0 } : null })),
        effSelect(t('pic.rot3d'), [{ value: '', label: t('pic.none') }, ...ROT3D_PRESETS.map((p) => ({ value: p.id, label: p.id.replace(/([A-Z])/g, ' $1') }))], e.rot3d?.preset || '',
          (v) => { const p = ROT3D_PRESETS.find((x) => x.id === v); applyFields(t('pic.rot3d'), { rot3d: p ? { preset: p.id, x: p.x, y: p.y, z: p.z, persp: p.persp } : null }); }));
    },
  };
  function effSelect(label, options, value, on) {
    return h('div', { class: 'pf-opt' }, h('label', { text: label }), select(options, value, (v) => { on(v); refresh(); }), h('span'));
  }
  function optRowNum(label, value, o, on) { return h('div', { class: 'pf-opt' }, h('label', { text: label }), numField(value, { ...o, onChange: (v) => { on(v); refresh(); } }), h('span')); }
  function optSliders(keys) {
    const p = F.normPic(cur().pic);
    for (const k of keys) {
      const s = SLIDERS.find((x) => x.key === k);
      opts.append(optSlider(t(s.label), p[k], s, (v) => livePreview({ [k]: v }), (v) => apply(t(s.label), { [k]: v }, `pic-${k}`)));
    }
    opts.append(h('div', { class: 'pf-btns' }, ibtn('refresh', t('pic.resetTab'), () => apply(t('pic.reset'), Object.fromEntries(keys.map((k) => [k, F.PIC_DEFAULTS[k]]))))));
  }
  function optSliderPatch(label, value, o, mk, undoLabel) {
    return optSlider(label, value, o, (v) => livePreview(mk(v)), (v) => apply(undoLabel, mk(v), 'pic-opt'));
  }
  function draw() {
    const e = cur();
    if (!e) { ctx.close(); return; }
    const sc = main.scrollTop;
    revoke();
    main.innerHTML = ''; opts.innerHTML = '';
    tabsBar.querySelectorAll('.dlg-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === active));
    panes[active]();
    main.scrollTop = sc;
    showPreview();
  }
  for (const tb of TABS) {
    const b = h('button', { type: 'button', class: 'dlg-tab', html: `${icon(tb.icon)}<span>${escapeHtml(t(tb.label))}</span>` });
    b.dataset.tab = tb.id;
    b.addEventListener('click', () => { active = tb.id; main.scrollTop = 0; draw(); });
    tabsBar.append(b);
  }
  const ctx = openDialog({ id: 'pic-format', title: t('pic.formatTitle'), icon: 'picFormat', size: 'xl', body, buttons: [{ label: t('btn.close'), primary: true, icon: 'check', value: true }], onClose: () => { revoke(); store.off('change', onChange); } });
  const onChange = (label) => { if (label === 'picfx') showPreview(); };
  store.on('change', onChange);
  draw();
  return ctx;
}

/** A small rendering of the picture with a picture style (the real renderer, effects included). */
export function styleThumb(e, st, W = 104, H = 62) {
  const doc = store.doc;
  const k = Math.min((W * 0.62) / e.w, (H * 0.62) / e.h);
  const w = e.w * k, hh = e.h * k;
  const copy = { ...JSON.parse(JSON.stringify(e)), ...stylePatch(st), x: (W - w) / 2, y: (H - hh) / 2 - 3, w, h: hh, rot: 0, id: `pv-${st.id}` };
  // scale lengths of the style for the small box
  const s = Math.max(0.25, k * 1.6);
  if (copy.line?.width) copy.line.width *= s;
  if (copy.shadow) copy.shadow = { ...copy.shadow, blur: (copy.shadow.blur || 0) * s, dx: (copy.shadow.dx || 0) * s, dy: (copy.shadow.dy || 0) * s };
  if (copy.glow) copy.glow = { ...copy.glow, size: copy.glow.size * s };
  if (copy.softEdge) copy.softEdge *= s;
  if (copy.radius) copy.radius *= s;
  const mini = { ...doc, size: { w: W, h: H }, master: { background: { type: 'none' }, elements: [] } };
  const slide = { id: `pvs-${st.id}`, layout: 'blank', background: { type: 'none' }, elements: [copy], animations: [], comments: [] };
  const el = renderSlide(slide, mini, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
  el.style.pointerEvents = 'none';
  return el;
}

// ───────────────────────── wiring ─────────────────────────
export function initPictures() {
  injectCss();
}
export { blobToBytes };
