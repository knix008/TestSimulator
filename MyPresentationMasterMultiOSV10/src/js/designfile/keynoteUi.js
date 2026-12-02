// package designfile — Keynote objects: Image Gallery (several pictures in one object, captions,
// arrows / dots / swipe in the show), Object Title & Caption (Keynote 12+), Adjust Image (exposure,
// highlights / shadows, levels, tint, de-noise, Auto Enhance — operations in pictures/picfx.js).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { makeElement, findElement, walkElements } from '../core/model.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, select, check, range, ibtn, numField } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as P from '../io/platform.js';
import { ADJUST_DEFAULTS, autoEnhanceParams } from '../pictures/picfx.js';
export { galleriesForExport } from './dfModel.js';

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const sel1 = () => store.selected()[0] || null;
function changeId(id, label, fn, mergeKey) {
  store.change(label, (d) => { const s = d.slides.find((x) => x.id === store.slideId) || store.slide; const f = findElement(s, id); if (f) fn(f.el); }, mergeKey ? { mergeKey } : undefined);
}

// ── Image Gallery ──
export const isGallery = (e) => e?.type === 'gallery';
async function pickImages() {
  const files = await P.pickFiles({ filters: P.FILTERS.image, multiple: true });
  const ids = [];
  for (const f of files) { const mime = /\.png$/i.test(f.name) ? 'image/png' : /\.gif$/i.test(f.name) ? 'image/gif' : /\.webp$/i.test(f.name) ? 'image/webp' : /\.svg$/i.test(f.name) ? 'image/svg+xml' : 'image/jpeg'; ids.push({ media: store.addMedia(f.bytes, mime, f.name), caption: f.name.replace(/\.[^.]+$/, '') }); }
  return ids;
}
/** Insert › Image Gallery: pick pictures, a gallery object in the middle of the slide. */
export async function insertGallery(images = null) {
  const list = images || await pickImages();
  const d = store.doc;
  const w = Math.round(d.size.w * 0.55), hh = Math.round(w * 0.62);
  const el = makeElement('gallery', { name: t('cmd.dfGallery'), x: Math.round((d.size.w - w) / 2), y: Math.round((d.size.h - hh) / 2), w, h: hh, images: list.map((x) => ({ media: x.media, caption: x.caption || '', alt: x.alt || '' })), index: 0 });
  store.change(t('cmd.dfGallery'), (doc) => { (doc.slides.find((s) => s.id === store.slideId) || doc.slides[0]).elements.push(el); });
  store.select([el.id]);
  return el;
}
/** Edit Gallery: order, captions, the picture shown, navigation, fit, transition, colours. */
export function galleryDialog() {
  const e = sel1();
  if (!isGallery(e)) { toast(t('df.gal.select')); return null; }
  const id = e.id;
  const cur = () => findElement(store.slide, id)?.el;
  const list = h('div', { class: 'df-gal-list' });
  const draw = () => {
    const g = cur();
    list.innerHTML = '';
    (g?.images || []).forEach((im, i) => {
      const row = h('div', { class: `df-gal-row${i === g.index ? ' on' : ''}`, 'data-i': i });
      const img = h('img', { src: store.mediaUrl(im.media), alt: '', class: 'df-gal-th' });
      const cap = h('input', { type: 'text', value: im.caption || '', class: 'df-gal-cap', placeholder: t('df.gal.caption') });
      cap.addEventListener('keydown', (ev) => ev.stopPropagation());
      cap.addEventListener('change', () => changeId(id, t('df.gal.caption'), (x) => { x.images[i].caption = cap.value; }));
      const show = ibtn('eye', '', () => { changeId(id, t('df.gal.show'), (x) => { x.index = i; }); draw(); }, { title: t('df.gal.show'), cls: 'df-gal-showbtn' });
      const up = ibtn('saMoveUp', '', () => { if (!i) return; changeId(id, t('df.gal.order'), (x) => { const a = x.images.splice(i, 1)[0]; x.images.splice(i - 1, 0, a); }); draw(); }, { title: t('df.gal.up') });
      const dn = ibtn('saMoveDown', '', () => { changeId(id, t('df.gal.order'), (x) => { if (i >= x.images.length - 1) return; const a = x.images.splice(i, 1)[0]; x.images.splice(i + 1, 0, a); }); draw(); }, { title: t('df.gal.down') });
      const del = ibtn('trash', '', () => { changeId(id, t('df.gal.remove'), (x) => { x.images.splice(i, 1); x.index = Math.min(x.index, Math.max(0, x.images.length - 1)); }); draw(); }, { title: t('df.gal.remove'), cls: 'df-gal-del' });
      row.append(h('span', { class: 'df-gal-n', text: String(i + 1) }), img, cap, show, up, dn, del);
      list.appendChild(row);
    });
  };
  draw();
  const g0 = e;
  const opts = form(
    frow(t('df.gal.nav'), select([{ value: 'both', label: t('df.gal.navBoth') }, { value: 'arrows', label: t('df.gal.navArrows') }, { value: 'dots', label: t('df.gal.navDots') }, { value: 'none', label: t('df.gal.navNone') }], g0.nav || 'both', (v) => changeId(id, t('df.gal.nav'), (x) => { x.nav = v; }))),
    frow(t('df.gal.fit'), select([{ value: 'cover', label: t('df.gal.fill') }, { value: 'contain', label: t('df.gal.fitAll') }], g0.fit || 'cover', (v) => changeId(id, t('df.gal.fit'), (x) => { x.fit = v; }))),
    frow(t('df.gal.transition'), select([{ value: 'slide', label: t('df.gal.trSlide') }, { value: 'fade', label: t('df.gal.trFade') }], g0.transition || 'slide', (v) => changeId(id, t('df.gal.transition'), (x) => { x.transition = v; }))),
    frow('', check(t('df.gal.showCaption'), g0.showCaption !== false, (v) => changeId(id, t('df.gal.showCaption'), (x) => { x.showCaption = v; }))),
  );
  const body = h('div', { class: 'df-gal' }, list, h('div', { class: 'ibtn-row' }, ibtn('plus', t('df.gal.add'), async () => { const more = await pickImages(); if (more.length) changeId(id, t('df.gal.add'), (x) => { x.images.push(...more); }); draw(); }, { cls: 'df-gal-add' })), opts);
  return openDialog({ id: 'df-gallery', title: t('cmd.dfEditGallery'), icon: 'dfGallery', size: 'l', body, buttons: [{ label: t('btn.close'), primary: true, value: true }] }).result;
}
// ── Object Title & Caption ──
export function titleCaptionDialog() {
  const e = sel1();
  if (!e) { toast(t('df.tc.select')); return null; }
  const id = e.id;
  const st = { title: { on: !!e.objTitle && e.objTitle.on !== false, text: e.objTitle?.text || t('df.tc.titleDefault'), size: e.objTitle?.size || 18 }, caption: { on: !!e.objCaption && e.objCaption.on !== false, text: e.objCaption?.text || (e.type === 'gallery' ? '' : t('df.tc.captionDefault')), size: e.objCaption?.size || 14 } };
  const part = (k) => {
    const inp = h(k === 'caption' ? 'textarea' : 'input', { type: 'text', class: `df-tc-${k}`, rows: 2 });
    inp.value = st[k].text;
    inp.addEventListener('keydown', (ev) => ev.stopPropagation());
    inp.addEventListener('input', () => { st[k].text = inp.value; });
    const on = check(t(k === 'title' ? 'df.tc.title' : 'df.tc.caption'), st[k].on, (v) => { st[k].on = v; });
    on.classList.add(`df-tc-${k}-on`);
    const size = numField(st[k].size, { min: 6, max: 96, unit: 'pt', onChange: (v) => { st[k].size = v; } });
    return [frow('', on), frow(t('df.tc.text'), inp), frow(t('i.size'), size)];
  };
  const body = form(...part('title'), ...part('caption'));
  return openDialog({ id: 'df-titlecaption', title: t('cmd.dfTitleCaption'), icon: 'dfTitleCaption', size: 'm', body, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: () => {
    changeId(id, t('cmd.dfTitleCaption'), (x) => {
      x.objTitle = st.title.on || x.objTitle ? { ...(x.objTitle || {}), on: st.title.on, text: st.title.text, size: st.title.size } : null;
      x.objCaption = st.caption.on || x.objCaption ? { ...(x.objCaption || {}), on: st.caption.on, text: st.caption.text, size: st.caption.size } : null;
    });
    return true;
  } }] }).result;
}

// ── Adjust Image (Keynote) ──
async function imageDataOf(e) {
  const url = store.mediaUrl(e.media);
  if (!url) return null;
  const img = new Image();
  img.src = url;
  await img.decode();
  const k = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
}
export function setAdjust(id, patch, label = t('cmd.dfAdjustImage')) {
  changeId(id, label, (x) => { x.pic = { ...(x.pic || {}), adjust: { ...ADJUST_DEFAULTS, ...(x.pic?.adjust || {}), ...patch } }; }, `adj-${id}`);
}
export async function autoEnhance(id = sel1()?.id) {
  const e = findElement(store.slide, id)?.el;
  if (!e || e.type !== 'image') return null;
  const data = await imageDataOf(e);
  if (!data) return null;
  const p = autoEnhanceParams(data);
  changeId(id, t('df.adj.auto'), (x) => { x.pic = { ...(x.pic || {}), adjust: { ...ADJUST_DEFAULTS, ...p } }; });
  return p;
}
export function adjustImageDialog() {
  const e = sel1();
  if (!e || e.type !== 'image') { toast(t('df.adj.select')); return null; }
  const id = e.id;
  const a = { ...ADJUST_DEFAULTS, ...(e.pic?.adjust || {}) };
  const sliders = {};
  const mk = (k, min, max) => { const r = range(a[k], { min, max, onChange: (v) => { a[k] = v; setAdjust(id, { [k]: v }); } }); r.classList.add(`df-adj-${k}`); sliders[k] = r; return frow(t(`df.adj.${k}`), r); };
  const body = form(mk('exposure', -100, 100), mk('highlights', -100, 100), mk('shadows', -100, 100), mk('black', 0, 90), mk('white', 10, 100), mk('tint', -100, 100), mk('denoise', 0, 100));
  return openDialog({ id: 'df-adjust', title: t('cmd.dfAdjustImage'), icon: 'dfAdjust', size: 'm', body, buttons: [
    { label: t('df.adj.auto'), left: true, icon: 'dfAutoEnhance', action: async () => { const p = await autoEnhance(id); if (p) for (const [k, v] of Object.entries(p)) if (sliders[k]) sliders[k].value = v; return false; } },
    { label: t('df.adj.reset'), left: true, icon: 'refresh', action: () => { changeId(id, t('df.adj.reset'), (x) => { if (x.pic) x.pic.adjust = null; }); for (const [k, v] of Object.entries(ADJUST_DEFAULTS)) if (sliders[k]) sliders[k].value = v; return false; } },
    { label: t('btn.close'), primary: true, value: true }] }).result;
}
void escapeHtml; void icon; void walkElements;
