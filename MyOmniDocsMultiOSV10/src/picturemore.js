// More of the word processor's picture tools: taking the background out (with a brush that marks what
// to keep and what to remove), artistic effects with previews, cutting a picture to a shape, cropping to
// a proportion, to fill its box or to fit in it, and resetting its look while it keeps its size. What is
// drawn into the pixels is made again from the picture it was made from (artistic.js rebake), so each can
// be changed or taken away later. wordobjects.js joins it with the other tools. Every function that asks
// takes the answers instead (`values`).
import { t } from './i18n.js';
import * as native from './platform/native.js';
import { icon } from './icons.js';
import { escapeHtml, pointerDrag } from './ui/dom.js';
import { bodyDialog, formRow, formRows } from './office/common.js';
import { showMenu } from './ui/menu.js';
import { isObject } from './editor/placement.js';
import { objectX, setObjectX, cutOf, sizeOf, refreshLook } from './editor/picturelook.js';
import { OUTLINES, shapePreview } from './editor/shapes.js';
import { EFFECTS, withEffect, rebake } from './editor/artistic.js';
import { drawMarks, withoutBackground } from './slide/pixels.js';

const round = (v) => Math.round(v * 100) / 100;
/** The proportions a picture can be cropped to (width : height). */
export const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '16:10', '21:9'];
/** The shapes a picture can be cut to: its corners, an oval, and every outline of shapes.js. */
export const CUT_FORMS = () => ['', 'round', 'oval', ...Object.keys(OUTLINES)];
const formLabel = (form) => (form === '' ? t('corners.square') : form === 'round' ? t('corners.round') : form === 'oval' ? t('corners.oval') : t(`shape.${form}`, null, form));
const formPreview = (form) => shapePreview(form === '' ? 'rect' : form === 'round' ? 'roundrect' : form === 'oval' ? 'ellipse' : form);

export function pictureMore(ctx) {
  const { C } = ctx;
  const view = () => ctx.view();
  const object = () => { const el = ctx.selectedObject(); return ctx.onDoc() && el?.isConnected && isObject(el) ? el : null; };
  const picture = () => { const el = object(); return el?.tagName === 'IMG' ? el : null; };
  // A chart, diagram or drawing is drawn again from its data: its pixels are not changed.
  const pixels = () => { const el = picture(); return el && !el.dataset.graphic ? el : null; };
  const anyPicture = { enabled: () => Boolean(picture()) };
  const pixelPicture = { enabled: () => Boolean(pixels()) };
  const anchorOf = (arg) => (arg instanceof Element ? arg : picture() ?? undefined);
  const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) ? arg : null);

  function settle(label = 'picture') {
    const v = view();
    v.layout();
    if (v.object) v.placeFrame();
    ctx.commit(label);
    ctx.renderRightPanel?.();
  }
  /** Size in pt, and the look written again. */
  function resize(el, w, h) {
    el.style.width = `${round(w)}pt`;
    el.style.height = `${round(h)}pt`;
    refreshLook(el);
  }
  /** Draws the pixels again with `change` (ImageX keys) in one undo step. */
  async function redraw(el, change, label) {
    ctx.flushTyping();
    const kept = await rebake(el, change, native.core);
    setObjectX(el, { ...change, ...kept });
    settle(label);
    return true;
  }

  // ── the background

  /** Takes the background out. values { near, soft, holes, marks } (marks: [{ keep, r, points: [[x, y]] }]); { clear: true } brings it back. */
  async function removeBackground(values = null) {
    const el = pixels();
    if (!el) return false;
    const x = objectX(el);
    if (values?.clear) return redraw(el, { cutout: null }, 'removeBackground');
    const from = x.original || el.src;
    const now = x.cutout && typeof x.cutout === 'object' ? x.cutout : {};
    const v = values ?? await bodyDialog({
      title: t('cmd.pictureRemoveBg'), glyph: 'wpRemoveBg', width: 540,
      body: `<div class="cutout-view"><span><img alt="" draggable="false"><canvas></canvas></span></div>${formRows([
        formRow('wpRemoveBg', t('slide.cutout.brush'), `<span class="cutout-brush">${[['keep', 'plus'], ['remove', 'minus']].map(([k, glyph]) => `<button type="button" class="button" data-brush="${k}" aria-pressed="false">${icon(glyph)}<span>${escapeHtml(t(`slide.cutout.${k}`))}</span></button>`).join('')}<button type="button" class="button" data-brush-back>${icon('undo')}<span>${escapeHtml(t('slide.cutout.back'))}</span></button></span>`),
        formRow('zoomIn', t('slide.cutout.size'), '<input type="range" data-c="size" min="1" max="12" value="4"/>'),
        formRow('picContrast', t('slide.cutout.near'), `<input type="range" data-c="near" min="2" max="60" value="${now.near ?? 18}"/>`),
        formRow('picGlow', t('slide.cutout.soft'), `<input type="range" data-c="soft" min="0" max="6" step="0.5" value="${now.soft ?? 1}"/>`),
        formRow('fillColor', t('slide.cutout.holes'), `<label class="switch-wrap"><input type="checkbox" data-c="holes" ${now.holes ? 'checked' : ''}/><span class="switch"></span></label>`),
      ])}<p class="insp-note">${escapeHtml(t('slide.cutout.note'))}</p>`,
      onMount: (box) => {
        const q = (k) => box.querySelector(`[data-c="${k}"]`);
        const marks = Array.isArray(now.marks) ? now.marks.map((m) => ({ ...m, points: [...m.points] })) : [];
        let brush = '';
        let timer = 0;
        let turn = 0;
        box.cutout = () => ({ near: Number(q('near').value), soft: Number(q('soft').value), holes: q('holes').checked, marks });
        const img = box.querySelector('.cutout-view img');
        const pad = box.querySelector('.cutout-view canvas');
        const draw = () => { pad.width = img.clientWidth || 1; pad.height = img.clientHeight || 1; drawMarks(pad.getContext('2d'), marks, pad.width, pad.height, ['rgba(34,160,80,.55)', 'rgba(210,50,50,.55)']); };
        img.addEventListener('load', draw);
        const show = () => { clearTimeout(timer); timer = setTimeout(async () => { turn += 1; const mine = turn; const src = await withoutBackground(from, { ...box.cutout(), core: native.core, most: 480 }); if (mine === turn) img.src = src; }, 60); };
        box.addEventListener('input', (event) => { if (event.target.dataset.c !== 'size') show(); });
        show();
        box.addEventListener('click', (event) => {
          const b = event.target.closest('[data-brush]');
          if (b) {
            brush = brush === b.dataset.brush ? '' : b.dataset.brush;
            box.querySelectorAll('[data-brush]').forEach((x2) => { x2.classList.toggle('active', x2.dataset.brush === brush); x2.setAttribute('aria-pressed', String(x2.dataset.brush === brush)); });
            pad.classList.toggle('on', Boolean(brush));
          }
          if (event.target.closest('[data-brush-back]') && marks.pop()) { draw(); show(); }
        });
        pad.addEventListener('pointerdown', (event) => {
          if (!brush) return;
          event.preventDefault();
          event.stopPropagation();
          const r = pad.getBoundingClientRect();
          const at = (cx, cy) => [round((cx - r.left) / r.width), round((cy - r.top) / r.height)];
          const stroke = { keep: brush === 'keep', r: Number(q('size').value) / 200, points: [at(event.clientX, event.clientY)] };
          marks.push(stroke);
          draw();
          pointerDrag(event, { threshold: 0, move: (dx, dy, ev) => { stroke.points.push(at(ev.clientX, ev.clientY)); draw(); }, end: () => show() });
        });
      },
      read: (box) => box.cutout(),
    });
    if (!v) return false;
    return redraw(el, { cutout: { near: Number(v.near ?? 18), soft: Number(v.soft ?? 1), holes: Boolean(v.holes), marks: v.marks ?? [] } }, 'removeBackground');
  }

  // ── artistic effects

  /** values { effect ('' none), amount (1‥100) } */
  async function artisticEffects(values = null) {
    const el = pixels();
    if (!el) return false;
    const x = objectX(el);
    let v = values;
    if (!v) {
      const from = x.original || el.src;
      let picked = x.effect ?? '';
      const tile = (id) => `<button type="button" class="tbl-tile art-tile ${id === picked ? 'on' : ''}" data-effect="${id}" aria-pressed="${id === picked}" title="${escapeHtml(t(`artEffect.${id || 'none'}`))}"><span class="art-sample"><img alt="" data-art-preview="${id}"></span><span>${escapeHtml(t(`artEffect.${id || 'none'}`))}</span></button>`;
      v = await bodyDialog({
        title: t('cmd.pictureEffects'), glyph: 'wpArtEffects', width: 640,
        body: `<div class="tbl-tiles art-tiles" role="listbox" aria-label="${escapeHtml(t('cmd.pictureEffects'))}">${['', ...EFFECTS].map(tile).join('')}</div>${formRows([formRow('picContrast', t('artEffect.amount'), `<input type="range" data-art-amount min="1" max="100" value="${x.effectAmount || 50}"/>`)], 150)}`,
        onMount: (box) => {
          // Small previews of each effect on this picture.
          (async () => {
            for (const id of ['', ...EFFECTS]) {
              const img = box.querySelector(`[data-art-preview="${id}"]`);
              if (!img?.isConnected) return;
              img.src = id ? await withEffect(from, id, 0, 120).catch(() => from) : from;
            }
          })();
          box.addEventListener('click', (event) => {
            const b = event.target.closest('[data-effect]');
            if (!b) return;
            picked = b.dataset.effect;
            for (const o of box.querySelectorAll('[data-effect]')) { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', String(o === b)); }
          });
        },
        read: (box) => ({ effect: picked, amount: Number(box.querySelector('[data-art-amount]').value) }),
      });
    }
    if (!v) return false;
    const effect = EFFECTS.includes(v.effect) ? v.effect : '';
    const amount = effect && Number(v.amount) && Number(v.amount) !== 50 ? Math.min(100, Math.max(1, Number(v.amount))) : 0;
    return redraw(el, { effect, effectAmount: amount }, 'pictureEffects');
  }

  // ── cropping

  /** Cut to a shape: values { form } ('' straight corners, round, oval, or an outline of shapes.js). */
  function cropToShape(arg) {
    const el = picture();
    if (!el) return false;
    const v = given(arg);
    const set = (form) => {
      ctx.flushTyping();
      setObjectX(el, { form, radius: form === 'round' ? objectX(el).radius || 0 : 0 });
      settle('cropShape');
      return true;
    };
    if (v) return set(CUT_FORMS().includes(v.form) ? v.form : '');
    const now = objectX(el).form ?? '';
    showMenu(CUT_FORMS().map((form) => ({ label: formLabel(form), flag: formPreview(form), checked: form === now ? true : undefined, run: () => set(form) })), anchorOf(arg));
    return true;
  }

  /** The part of the whole picture that shows, centred, in the proportion w : h → crop (%). */
  function centred(el, ratio) {
    const [W, H] = [el.naturalWidth || 1, el.naturalHeight || 1];
    if (W / H > ratio) { const side = round(((W - H * ratio) / 2 / W) * 100); return [0, side, 0, side]; }
    const side = round(((H - W / ratio) / 2 / H) * 100);
    return [side, 0, side, 0];
  }
  /** The width of the whole picture at the scale it is shown (pt). */
  function wholeWidth(el) {
    const [w] = sizeOf(el);
    const c = cutOf(objectX(el)) ?? [0, 0, 0, 0];
    return w / (1 - c[1] - c[3]);
  }
  /** Crops to a proportion: values { ratio: '16:9' }. As wide as before. */
  function cropToRatio(arg) {
    const el = picture();
    if (!el) return false;
    const v = given(arg);
    const set = (ratio) => {
      const [a, b] = ratio.split(':').map(Number);
      if (!(a > 0 && b > 0) || !el.naturalWidth) return false;
      ctx.flushTyping();
      const crop = centred(el, a / b);
      const [w] = sizeOf(el);
      setObjectX(el, { crop });
      resize(el, w, w * (b / a));
      settle('cropRatio');
      return true;
    };
    if (v) return set(String(v.ratio));
    showMenu(RATIOS.map((ratio) => ({ label: t(ratio === '1:1' ? 'cropRatio.square' : 'cropRatio.of', { ratio }), icon: 'wpCropRatio', run: () => set(ratio) })), anchorOf(arg));
    return true;
  }
  /** Fill: the box keeps its size and the picture covers it, cropped evenly on the long sides. */
  function cropFill() {
    const el = picture();
    if (!el?.naturalWidth) return false;
    const [w, h] = sizeOf(el);
    ctx.flushTyping();
    setObjectX(el, { crop: centred(el, w / h) });
    resize(el, w, h);
    settle('cropFill');
    return true;
  }
  /** Fit: the whole picture, nothing cropped, as large as goes in the box in its own proportions. */
  function cropFit() {
    const el = picture();
    if (!el?.naturalWidth) return false;
    const [w, h] = sizeOf(el);
    const own = el.naturalWidth / el.naturalHeight;
    ctx.flushTyping();
    setObjectX(el, { crop: [] });
    if (w / h > own) resize(el, h * own, h); else resize(el, w, w / own);
    settle('cropFit');
    return true;
  }

  // ── resetting

  /** Reset picture: its own colours and no effects, crop or shape, at the size it has now. */
  async function resetLook() {
    const el = object();
    if (!el) return false;
    const x = objectX(el);
    const [w, h] = sizeOf(el);
    ctx.flushTyping();
    if (x.original) { el.src = x.original; await el.decode().catch(() => {}); }
    const keep = Object.fromEntries(['relH', 'relV', 'relX', 'relY', 'alignH', 'alignV', 'group', 'order', 'rotate', 'flipH', 'flipV', 'unlocked'].filter((k) => x[k]).map((k) => [k, x[k]]));
    const { soft, line, cast, ...own } = x.obj ?? {};
    void soft; void cast;
    const obj = { ...own, ...(el.tagName === 'IMG' || !line ? {} : { line }) };
    if (Object.keys(obj).length) keep.obj = obj;
    delete el.dataset.ix;
    setObjectX(el, keep);
    resize(el, w, h);
    settle('pictureReset');
    return true;
  }

  const commands = {
    pictureRemoveBg: C('cmd.pictureRemoveBg', 'wpRemoveBg', (arg) => removeBackground(given(arg)), pixelPicture),
    pictureEffects: C('cmd.pictureEffects', 'wpArtEffects', (arg) => artisticEffects(given(arg)), pixelPicture),
    pictureCropShape: C('cmd.pictureCropShape', 'wpCropShape', (arg) => cropToShape(arg), anyPicture),
    pictureCropRatio: C('cmd.pictureCropRatio', 'wpCropRatio', (arg) => cropToRatio(arg), anyPicture),
    pictureCropFill: C('cmd.pictureCropFill', 'wpCropFill', () => cropFill(), anyPicture),
    pictureCropFit: C('cmd.pictureCropFit', 'wpCropFit', () => cropFit(), anyPicture),
    pictureResetLook: C('cmd.pictureResetLook', 'wpResetLook', () => resetLook(), anyPicture),
  };
  const menus = { picture: ['pictureRemoveBg', 'pictureEffects', 'sep', 'pictureCropShape', 'pictureCropRatio', 'pictureCropFill', 'pictureCropFit', 'sep', 'pictureResetLook'] };

  /** The right-click menu of a picture: what can be done to this one (a chart's pixels are left alone). */
  function contextItems(target) {
    const el = target.closest?.('.doc-body img, .doc-notes img');
    if (!el || el !== picture()) return [];
    const ids = menus.picture.filter((id) => id !== 'sep' && commands[id].enabled());
    const item = (id) => ({ label: t(`cmd.${id}`), icon: commands[id].icon, run: () => Promise.resolve(commands[id].run(el)).catch(ctx.showError) });
    return [{ label: t('submenu.pictureTools'), icon: 'wpArtEffects', inline: true, items: ids.map(item) }];
  }

  return { commands, menus, contextItems, api: { removeBackground, artisticEffects, cropToShape, cropToRatio, cropFill, cropFit, resetLook } };
}
