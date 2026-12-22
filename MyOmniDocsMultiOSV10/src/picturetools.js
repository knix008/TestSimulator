// The word processor's tools for pictures, drawn shapes and equations that were put in: cropping with
// handles, turning and mirroring, size and place in mm, light and colours, outline, shadow, glow and
// reflection, styles, one colour shown through, replacing, resetting, saving and compressing; and for
// several objects at once lining up, spacing, order and groups. wordobjects.js joins them with the table
// and review tools. Every function that asks takes the answers instead (`values`).
import { formDialog } from './ui/dialog.js';
import { t } from './i18n.js';
import * as native from './platform/native.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { lineParts } from './editor/tablelook.js';
import { placementOf, setPlacement, movable, isObject, WRAPS } from './editor/placement.js';
import { objectX, setObjectX, setMore, moreOf, sizeOf, groupOf, refreshLook, forgetPlace, cutOf } from './editor/picturelook.js';
import * as ops from './editor/pictureops.js';
import { pressed, isGroup, splitGroup, takesText } from './editor/drawnedit.js';
import { pictured } from './editor/pdfobjects.js';
import { paintShape } from './editor/shapes.js';
import { openPictureStyles, PICTURE_STYLES, STYLE_FIELDS } from './ui/picturewindows.js';
import { rebake, withEffect } from './editor/artistic.js';

const round = (v, by = 100) => Math.round(v * by) / by;
const MM = 25.4 / 72;
const mm = (pt) => round(pt * MM, 10);
const LINES = ['solid', 'dashed', 'dotted', 'double'];
const bytesOf = (url) => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));

export function pictureTools(ctx) {
  const { C, keeping } = ctx;
  const view = () => ctx.view();
  /** The object chosen on the page (its picture, shape or equation). */
  const object = () => { const el = ctx.selectedObject(); return ctx.onDoc() && el?.isConnected && isObject(el) ? el : null; };
  const picture = () => { const el = object(); return el?.tagName === 'IMG' ? el : null; };
  const anyObject = { enabled: () => Boolean(object()) };
  const anyPicture = { enabled: () => Boolean(picture()) };
  // A chart, diagram or drawing is drawn again from its data: its pixels stay.
  const pixels = { enabled: () => Boolean(picture() && !picture().dataset.graphic) };

  // ── several objects (Ctrl or Shift and a press adds one)

  const more = new Set();
  /** All that are chosen, whole groups, in the order of the text. */
  function chosen() {
    const one = object();
    const all = new Set();
    for (const el of [...(one ? [one] : []), ...more]) if (el.isConnected && view().el.contains(el)) for (const o of groupOf(el)) all.add(o);
    return [...all].sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  }
  function choose(els) {
    if (els.length) view().selectObject(els[els.length - 1]);
    more.clear();
    els.forEach((el) => more.add(el));
    marks();
  }
  /** A frame round each of the others that are chosen. */
  function marks() {
    const v = view();
    if (!v) return;
    v.stack.querySelectorAll('.chosen-frame').forEach((f) => f.remove());
    const one = object();
    if (!one) return;
    const stack = v.stack.getBoundingClientRect();
    for (const el of chosen()) {
      if (el === one) continue;
      const r = el.getBoundingClientRect();
      const f = document.createElement('div');
      f.className = 'chosen-frame';
      Object.assign(f.style, { left: `${(r.left - stack.left) / v.zoom}px`, top: `${(r.top - stack.top) / v.zoom}px`, width: `${r.width / v.zoom}px`, height: `${r.height / v.zoom}px` });
      v.stack.appendChild(f);
    }
  }

  function settle(v = view(), label = 'object') {
    v.layout();
    if (v.object) v.placeFrame();
    ctx.commit(label);
    ctx.renderRightPanel();
  }
  /** One undo step: fn(el) for each object, then the pages are laid out again. */
  function change(els, fn, label = 'object') {
    const list = els.filter(Boolean);
    if (!list.length) return false;
    ctx.flushTyping();
    for (const el of list) fn(el);
    settle(view(), label);
    return true;
  }
  const look = (els, what) => change(els, (el) => { setObjectX(el, typeof what === 'function' ? what(objectX(el)) : what); });
  const ask = (params) => keeping(() => formDialog({ labelWidth: 190, width: 520, ...params }));

  // ── turning and mirroring

  const rotate = (by) => look(chosen(), (x) => ({ rotate: (x.rotate || 0) + by }));
  const flip = (key) => look(chosen(), (x) => ({ [key]: !x[key] }));

  // ── size and place

  function resize(el, w, h) {
    el.style.width = `${round(w)}pt`;
    el.style.height = `${round(h)}pt`;
    if (el.classList.contains('shape')) { el.dataset.w = String(round(w)); el.dataset.h = String(round(h)); paintShape(el); }
    if (el.dataset.ix) refreshLook(el);
  }
  /** The natural size of a picture as it is cropped (pt), or null. */
  function natural(el) {
    if (el.tagName !== 'IMG' || !el.naturalWidth) return null;
    const [a, b, c, d] = cutOf(objectX(el)) ?? [0, 0, 0, 0];
    return [el.naturalWidth * 0.75 * (1 - b - d), el.naturalHeight * 0.75 * (1 - a - c)];
  }
  /** values { width, height (mm), scale (%), lock, rotate, wrap, dist (pt), relH, alignH, x (mm), relV, alignV, y (mm) } — what is not given stays. */
  async function objectSize(values = null) {
    const el = object();
    if (!el) return false;
    const x = objectX(el);
    const img = el.tagName === 'IMG';
    const place = placementOf(el);
    const [w, h] = sizeOf(el);
    const own = natural(el);
    const math = el.classList.contains('math');
    const now = {
      width: mm(w), height: mm(h), scale: own ? Math.round((w / own[0]) * 100) : 100, lock: img && !x.unlocked, rotate: x.rotate || 0, wrap: place.wrap, dist: place.dist,
      relH: x.relH ?? '', alignH: x.alignH ?? '', x: mm(x.relH ? x.relX ?? 0 : place.x), relV: x.relV ?? '', alignV: x.alignV ?? '', y: mm(x.relV ? x.relY ?? 0 : place.y),
    };
    const by = (text) => [['', t(text)], ['margin', t('place.margin')], ['page', t('place.page')]];
    const v = values ?? await ask({
      title: t('cmd.objectSize'), icon: 'objectSize', width: 820, columns: 2, note: t('place.note'), fields: [
        ...(math ? [] : [
          { id: 'width', label: t('size.width'), icon: 'sizeWidth', type: 'number', value: now.width, min: 1, max: 1000, step: 0.1 },
          { id: 'height', label: t('size.height'), icon: 'sizeHeight', type: 'number', value: now.height, min: 0.4, max: 1000, step: 0.1 },
          ...(own ? [{ id: 'scale', label: t('size.scale'), icon: 'resetSize', type: 'number', value: now.scale, min: 1, max: 2000, step: 1 }] : []),
          { id: 'lock', label: t('size.lock'), icon: 'sizeLock', type: 'checkbox', value: now.lock },
          { id: 'rotate', label: t('size.rotate'), icon: 'rotateRight', type: 'number', value: now.rotate, min: -360, max: 360, step: 0.1 },
        ]),
        { id: 'wrap', label: t('insp.wrap'), icon: 'imageWrap', type: 'select', value: now.wrap, options: WRAPS.map((id) => [id, t(`wrap.${id}`)]) },
        { id: 'dist', label: t('place.dist'), icon: 'margins', type: 'number', value: now.dist, min: 0, max: 72, step: 0.5 },
        { id: 'relH', label: t('place.across'), icon: 'placeAcross', type: 'select', value: now.relH, options: by('place.column') },
        { id: 'alignH', label: t('place.alignH'), icon: 'objectAlignCenter', type: 'select', value: now.alignH, options: [['', t('place.offset')], ...['left', 'center', 'right'].map((id) => [id, t(`wrap.align.${id}`)])] },
        { id: 'x', label: t('place.x'), icon: 'chevronRight', type: 'number', value: now.x, min: -1000, max: 1000, step: 0.1 },
        { id: 'relV', label: t('place.down'), icon: 'placeDown', type: 'select', value: now.relV, options: by('place.paragraph') },
        { id: 'alignV', label: t('place.alignV'), icon: 'objectAlignMiddle', type: 'select', value: now.alignV, options: [['', t('place.offset')], ...['top', 'middle', 'bottom'].map((id) => [id, t(`valign.${id}`)])] },
        { id: 'y', label: t('place.y'), icon: 'chevronDown', type: 'number', value: now.y, min: -1000, max: 1000, step: 0.1 },
      ],
    });
    if (!v) return false;
    const next = { ...now, ...v };
    return change([el], () => {
      if (!math) {
        let [nw, nh] = [w, h];
        const [byW, byH] = [Math.abs(next.width - now.width) > 0.04, Math.abs(next.height - now.height) > 0.04];
        if (byW && next.width > 0) nw = next.width / MM;
        if (byH && next.height > 0) nh = next.height / MM;
        if (next.lock && byW !== byH) { if (byW) nh = (h * nw) / w; else nw = (w * nh) / h; }
        if (own && next.scale > 0 && Math.round(next.scale) !== now.scale && !byW && !byH) [nw, nh] = [(own[0] * next.scale) / 100, (own[1] * next.scale) / 100];
        if (nw !== w || nh !== h) resize(el, nw, nh);
        setObjectX(el, { rotate: next.rotate, ...(img ? { unlocked: !next.lock } : {}) });
      }
      const free = next.wrap === 'behind' || next.wrap === 'front';
      const asked = next.wrap !== place.wrap;
      const across = free && next.relH ? { relH: next.relH, alignH: next.alignH, relX: round(next.x / MM) } : { relH: '', alignH: '', relX: 0 };
      const down = free && next.relV ? { relV: next.relV, alignV: next.alignV, relY: round(next.y / MM) } : { relV: '', alignV: '', relY: 0 };
      const put = { wrap: next.wrap, dist: next.dist };
      if (free && !next.relH && (Math.abs(next.x - now.x) > 0.04 || (x.relH && !asked))) put.x = round(next.x / MM);
      if (free && !next.relV && (Math.abs(next.y - now.y) > 0.04 || (x.relV && !asked))) put.y = round(next.y / MM);
      setObjectX(el, { ...across, ...down });
      setPlacement(el, put);
      forgetPlace(el);
    });
  }

  // ── light, colours, outline, effects

  /** values { brightness, contrast, saturation, transparency, tone, line, lineWidth, lineColor, form, radius, shadowDist, shadow, glowSize, glow, reflection } */
  async function objectFormat(values = null) {
    const el = object();
    if (!el) return false;
    const x = objectX(el);
    const img = el.tagName === 'IMG';
    const line = lineParts(x.border);
    const now = {
      brightness: x.brightness ?? 0, contrast: x.contrast ?? 0, saturation: x.saturation ?? 0, transparency: x.transparency ?? 0, tone: x.tone ?? '', line: line?.style ?? 'solid', lineWidth: line?.width ?? 0, lineColor: line?.color ?? '#000000', form: x.form ?? '', radius: x.radius ?? 0,
      shadowDist: x.shadow ? x.shadowDist || 3 : 0, shadow: x.shadow || '#808080', glowSize: x.glow ? x.glowSize || 6 : 0, glow: x.glow || '#4a90d9', reflection: x.reflection ?? 0,
    };
    const number = (id, glyph, min, max, step = 1) => ({ id, label: t(`picture.${id}`), icon: glyph, type: 'number', value: now[id], min, max, step });
    const color = (id, glyph) => ({ id, label: t(`picture.${id}`), icon: glyph, type: 'color', value: now[id] });
    const select = (id, glyph, options) => ({ id, label: t(`picture.${id}`), icon: glyph, type: 'select', value: now[id], options });
    const v = values ?? await ask({
      title: t('cmd.objectFormat'), icon: 'objectFormat', width: 820, columns: 2, note: t('picture.note'), fields: [
        ...(img ? [number('brightness', 'picBrightness', -100, 100), number('contrast', 'picContrast', -100, 100), number('saturation', 'picSaturation', -100, 100), select('tone', 'picTone', ['', 'gray', 'sepia', 'black'].map((id) => [id, t(`tone.${id || 'none'}`)]))] : []),
        number('transparency', 'picTransparency', 0, 100),
        ...(img ? [number('lineWidth', 'lineWeight', 0, 40, 0.25), select('line', 'lineStyle', LINES.map((id) => [id, t(`lineStyle.${id}`)])), color('lineColor', 'lineColor'), select('form', 'picCorners', ['', 'round', 'oval'].map((id) => [id, t(`corners.${id || 'square'}`)])), number('radius', 'picRadius', 0, 200)] : []),
        number('shadowDist', 'picShadow', 0, 40), color('shadow', 'picShadowColor'), number('glowSize', 'picGlow', 0, 60), color('glow', 'picGlowColor'), number('reflection', 'picReflection', 0, 100),
      ],
    });
    if (!v) return false;
    const n = { ...now, ...v };
    return look(chosen(), {
      transparency: n.transparency, shadow: n.shadowDist > 0 ? n.shadow : '', shadowDist: n.shadowDist > 0 ? n.shadowDist : 0, glow: n.glowSize > 0 ? n.glow : '', glowSize: n.glowSize > 0 ? n.glowSize : 0, reflection: n.reflection,
      ...(img ? { brightness: n.brightness, contrast: n.contrast, saturation: n.saturation, tone: n.tone, border: n.lineWidth > 0 ? `${round(n.lineWidth)}pt ${n.line} ${n.lineColor}` : '', form: n.form, radius: n.form === 'round' ? n.radius : 0 } : {}),
    });
  }
  /** The style a picture looks like ('' none of them). */
  function styleOf(el) {
    const x = objectX(el);
    const same = (style) => Object.keys(STYLE_FIELDS).every((k) => (x[k] || STYLE_FIELDS[k]) === ({ ...STYLE_FIELDS, ...style }[k]));
    return Object.keys(PICTURE_STYLES).find((id) => same(PICTURE_STYLES[id])) ?? '';
  }
  async function pictureStyles(id = null) {
    const el = picture();
    if (!el) return false;
    const style = id ?? await keeping(() => openPictureStyles({ style: styleOf(el) }));
    if (!PICTURE_STYLES[style]) return false;
    return look(chosen().filter((o) => o.tagName === 'IMG'), { ...STYLE_FIELDS, ...PICTURE_STYLES[style] });
  }

  // ── the picture itself

  let cropping = null;
  /** Crops with the handles on the page; values { top, right, bottom, left } (%) at once. */
  function pictureCrop(values = null) {
    const el = picture();
    if (!el) return false;
    if (values) return change([el], () => ops.setCrop(el, [values.top, values.right, values.bottom, values.left].map((v) => Number(v) || 0)));
    if (cropping) { cropping.finish(); return true; }
    const v = view();
    ctx.flushTyping();
    cropping = ops.cropFrame(v, el, (crop, size, shift) => {
      cropping = null;
      if (!crop) return;
      resize(el, ...size);
      if (movable(el)) ops.moveBy(el, ...shift);
      setObjectX(el, { crop });
      settle(v);
    });
    return true;
  }
    /** Shows one colour through. values { color, near } */
  async function pictureKey(values = null) {
    const el = picture();
    if (!el || el.dataset.graphic) return false;
    const x = objectX(el);
    const from = x.original || el.src;
    const v = values ?? await ask({
      title: t('cmd.pictureKey'), icon: 'pictureKey', note: t('key.note'), fields: [
        { id: 'color', label: t('key.color'), icon: 'fillColor', type: 'color', value: x.key || await ops.colorAt(from, 0.01, 0.01) },
        { id: 'near', label: t('key.near'), icon: 'picContrast', type: 'number', value: x.keyNear || 10, min: 1, max: 60, step: 1 },
      ],
    });
    if (!v) return false;
    ctx.flushTyping();
    // (Its background taken out or an effect drawn in are made again over it.)
    const kept = await rebake(el, { key: v.color, keyNear: v.near }, native.core);
    setObjectX(el, { key: v.color, keyNear: v.near, ...kept });
    settle();
    return true;
  }
  /** Another picture in its place: as wide, with the same look. values { url, alt } */
  async function pictureReplace(values = null) {
    const el = picture();
    if (!el) return false;
    let v = values;
    if (!v) {
      const [file] = await native.chooseFiles([{ name: t('filter.pictures'), extensions: native.PICTURE_TYPES }], { multiple: false });
      if (!file) return false;
      v = await native.readPicture(file);
    }
    const img = new Image();
    img.src = v.url;
    try { await img.decode(); } catch { ctx.notify('error', t('notice.badPicture')); return false; }
    // (An artistic effect stays on the new picture; a colour or background taken out of the old one does not.)
    const effect = objectX(el).effect ? await withEffect(v.url, objectX(el).effect, objectX(el).effectAmount || 0) : null;
    return change([el], () => {
      const [w] = sizeOf(el);
      el.src = effect ?? v.url;
      if (v.alt !== undefined) el.alt = v.alt;
      delete el.dataset.graphic;
      delete el.dataset.graphicData;
      setObjectX(el, { crop: [], key: '', keyNear: 0, cutout: null, original: effect ? v.url : '' });
      // (What the old one was read from is gone with it.)
      setMore(el, { file: v.kept || '', link: '', missing: false, ole: '', art: null });
      resize(el, w, (w * img.naturalHeight) / img.naturalWidth);
    });
  }
  /** As large as the picture itself (the part of it that shows). */
  const pictureNatural = () => { const el = picture(); const own = el && natural(el); return own ? change([el], () => resize(el, ...own)) : false; };
  /** As it was put in: its own colours, proportions and no effects (its place, group and order stay). */
  async function pictureReset() {
    const el = object();
    if (!el) return false;
    const x = objectX(el);
    ctx.flushTyping();
    const [w] = sizeOf(el);
    if (x.original) { el.src = x.original; await el.decode().catch(() => {}); }
    const keep = Object.fromEntries(['relH', 'relV', 'relX', 'relY', 'alignH', 'alignV', 'group', 'order'].filter((k) => x[k]).map((k) => [k, x[k]]));
    // (Its margins, caption, link, shape … are no effects.)
    const { soft, line, cast, ...own } = x.obj ?? {};
    const obj = { ...own, ...(el.tagName === 'IMG' || !line ? {} : { line }) };
    if (Object.keys(obj).length) keep.obj = obj;
    delete el.dataset.ix;
    setObjectX(el, keep);
    if (el.classList.contains('shape')) paintShape(el);
    // (As wide as the whole picture was before it was cropped.)
    if (el.tagName === 'IMG' && el.naturalWidth) {
      const c = cutOf(x) ?? [0, 0, 0, 0];
      const full = w / (1 - c[1] - c[3]);
      resize(el, full, (full * el.naturalHeight) / el.naturalWidth);
    }
    settle();
    return true;
  }
  /** The picture as a file: as it is shown, or the picture it was made from. values { as: shown|original, only } → `only`: { name, bytes } */
  async function pictureSave(values = null) {
    const el = picture();
    if (!el) return false;
    const x = objectX(el);
    const v = values ?? await ask({ title: t('cmd.pictureSave'), icon: 'pictureSave', fields: [{ id: 'as', label: t('save.as'), icon: 'picture', type: 'select', value: 'shown', options: [['shown', t('save.shown')], ['original', t('save.original')]] }] });
    if (!v) return false;
    let url = x.original || el.src;
    if (v.as === 'shown') url = `data:image/png;base64,${(await pictured(el, sizeOnPage(el))).data}`;
    const m = /^data:image\/([a-z0-9.+-]+)[;,]/i.exec(url);
    if (!m) { ctx.notify('warning', t('save.linked')); return false; }
    const ext = { jpeg: 'jpg', 'svg+xml': 'svg' }[m[1]] ?? m[1];
    const bytes = /;base64,/.test(url.slice(0, 80)) ? bytesOf(url) : new TextEncoder().encode(decodeURIComponent(url.slice(url.indexOf(',') + 1)));
    const name = `${(el.alt || t('insp.picture')).replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 60) || 'picture'}.${ext}`;
    if (v.only) return { name, bytes };
    return native.saveBytes(bytes, name, ext.toUpperCase(), ext);
  }
  /** The room an object takes at 100 %. */
  function sizeOnPage(el) {
    const r = el.getBoundingClientRect();
    const z = view().zoom;
    return { width: r.width / z, height: r.height / z };
  }
  /** Makes pictures smaller. values { scope: one|all, ppi, cut } → bytes saved */
  async function pictureCompress(values = null) {
    const all = [...view().body.querySelectorAll('img')];
    const one = picture();
    const v = values ?? await ask({
      title: t('cmd.pictureCompress'), icon: 'pictureCompress', note: t('compress.note'), fields: [
        { id: 'scope', label: t('compress.scope'), icon: 'picture', type: 'select', value: one ? 'one' : 'all', options: [...(one ? [['one', t('compress.one')]] : []), ['all', t('compress.all', { n: all.length })]] },
        { id: 'ppi', label: t('compress.ppi'), icon: 'resetSize', type: 'select', value: '150', options: ['330', '220', '150', '96'].map((id) => [id, t(`compress.${id}`)]) },
        { id: 'cut', label: t('compress.cut'), icon: 'pictureCrop', type: 'checkbox', value: true },
      ],
    });
    if (!v) return 0;
    ctx.flushTyping();
    let saved = 0;
    for (const el of v.scope === 'one' ? [one] : all) saved += await ops.compressPicture(el, { ppi: Number(v.ppi), cut: v.cut }).catch(() => 0);
    if (saved) settle();
    ctx.notify(saved ? 'success' : 'info', saved ? t('compress.done', { size: saved > 1048576 ? `${round(saved / 1048576, 10)} MB` : `${Math.max(1, Math.round(saved / 1024))} KB` }) : t('compress.none'));
    return saved;
  }
  /** What it is for people who cannot see it. */
  async function objectAlt(text = null) {
    const el = picture();
    if (!el) return false;
    const v = text === null ? await ask({ title: t('cmd.objectAlt'), icon: 'altText', note: t('alt.note'), fields: [{ id: 'alt', label: t('insp.alt'), icon: 'altText', type: 'textarea', rows: 3, value: el.alt }] }) : { alt: text };
    if (!v) return false;
    return change([el], () => { el.alt = v.alt.trim(); });
  }

  // ── several at once

  /** Only those behind or in front of the text can be put anywhere. */
  function floating(needed, run) {
    const els = chosen();
    if (ops.units(els).length < needed && !(needed === 2 && els.length >= 2)) { ctx.notify('info', t(needed > 1 ? 'objects.needMore' : 'objects.needFree', { n: needed })); return false; }
    const v = view();
    ctx.flushTyping();
    if (!run(v, els)) return false;
    settle(v);
    marks();
    return true;
  }
  const align = (side) => floating(1, (v, els) => ops.alignObjects(v, els, side));
  const distribute = (way) => floating(3, (v, els) => ops.distributeObjects(v, els, way));
  const order = (way) => floating(1, (v, els) => ops.orderObjects(v.body, els, way));
  const group = () => floating(2, (v, els) => ops.groupObjects(els, v));
  const ungroup = () => {
    // A group that is one object: its parts on their own (and chosen).
    const groups = chosen().filter(isGroup);
    if (groups.length) {
      const v = view();
      ctx.flushTyping();
      v.selectObject(null);
      const parts = groups.flatMap((g) => splitGroup(v, g));
      settle(v);
      choose(parts);
      return true;
    }
    return floating(1, (v, els) => { const done = ops.ungroupObjects(els); if (done) more.clear(); return done; });
  };

  const commands = {
    pictureCrop: C('cmd.pictureCrop', 'pictureCrop', () => pictureCrop(), anyPicture),
    pictureStyles: C('cmd.pictureStyles', 'pictureStyles', () => pictureStyles(), anyPicture),
    objectFormat: C('cmd.objectFormat', 'objectFormat', () => objectFormat(), anyObject),
    objectSize: C('cmd.objectSize', 'objectSize', () => objectSize(), anyObject),
    rotateRight: C('cmd.rotateRight', 'rotateRight', () => rotate(90), anyObject),
    rotateLeft: C('cmd.rotateLeft', 'rotateLeft', () => rotate(-90), anyObject),
    flipAcross: C('cmd.flipAcross', 'flipAcross', () => flip('flipH'), anyObject),
    flipDown: C('cmd.flipDown', 'flipDown', () => flip('flipV'), anyObject),
    pictureKey: C('cmd.pictureKey', 'pictureKey', () => pictureKey(), pixels),
    pictureReplace: C('cmd.pictureReplace', 'pictureSwap', () => pictureReplace(), anyPicture),
    pictureReset: C('cmd.pictureReset', 'pictureReset', () => pictureReset(), anyObject),
    pictureSave: C('cmd.pictureSave', 'pictureSave', () => pictureSave(), anyPicture),
    pictureCompress: C('cmd.pictureCompress', 'pictureCompress', () => pictureCompress(), { enabled: () => ctx.onDoc() }),
    objectAlt: C('cmd.objectAlt', 'altText', () => objectAlt(), anyPicture),
    objectFront: C('cmd.objectFront', 'objectFront', () => order('front'), anyObject),
    objectForward: C('cmd.objectForward', 'objectForward', () => order('forward'), anyObject),
    objectBackward: C('cmd.objectBackward', 'objectBackward', () => order('backward'), anyObject),
    objectBack: C('cmd.objectBack', 'objectBack', () => order('back'), anyObject),
    objectGroup: C('cmd.objectGroup', 'objectGroup', () => group(), anyObject),
    objectUngroup: C('cmd.objectUngroup', 'objectUngroup', () => ungroup(), anyObject),
    objectAlignLeft: C('cmd.objectAlignLeft', 'objectAlignLeft', () => align('left'), anyObject),
    objectAlignCenter: C('cmd.objectAlignCenter', 'objectAlignCenter', () => align('center'), anyObject),
    objectAlignRight: C('cmd.objectAlignRight', 'objectAlignRight', () => align('right'), anyObject),
    objectAlignTop: C('cmd.objectAlignTop', 'objectAlignTop', () => align('top'), anyObject),
    objectAlignMiddle: C('cmd.objectAlignMiddle', 'objectAlignMiddle', () => align('middle'), anyObject),
    objectAlignBottom: C('cmd.objectAlignBottom', 'objectAlignBottom', () => align('bottom'), anyObject),
    objectSpaceAcross: C('cmd.objectSpaceAcross', 'objectSpaceAcross', () => distribute('h'), anyObject),
    objectSpaceDown: C('cmd.objectSpaceDown', 'objectSpaceDown', () => distribute('v'), anyObject),
  };
  const menus = {
    picture: ['pictureCrop', 'pictureStyles', 'objectFormat', 'objectSize', 'sep', 'pictureKey', 'pictureReplace', 'pictureReset', 'sep', 'pictureSave', 'pictureCompress', 'objectAlt'],
    turn: ['rotateRight', 'rotateLeft', 'flipAcross', 'flipDown'],
    arrange: ['objectFront', 'objectForward', 'objectBackward', 'objectBack', 'sep', 'objectAlignLeft', 'objectAlignCenter', 'objectAlignRight', 'objectAlignTop', 'objectAlignMiddle', 'objectAlignBottom', 'sep', 'objectSpaceAcross', 'objectSpaceDown', 'sep', 'objectGroup', 'objectUngroup'],
  };
  const items = (ids) => ids.map((id) => (id === 'sep' ? 'sep' : { label: t(`cmd.${id}`), icon: commands[id].icon, disabled: commands[id].enabled?.() === false, run: () => Promise.resolve(commands[id].run()).catch(ctx.showError) }));
  function contextItems(target) {
    const el = pressed(target.closest?.('.doc-body img, .doc-notes img, .doc-body .shape, .doc-body .math'), object());
    if (!el || !view()?.el.contains(el) || el.closest('[data-sub]')) return [];
    if (object() !== el) view().selectObject(el);
    const only = el.tagName === 'IMG' ? menus.picture : ['objectFormat', 'objectSize', 'pictureReset'];
    return [...items(only), { label: t('submenu.turn'), icon: 'rotateRight', items: items(menus.turn) }, { label: t('submenu.arrange'), icon: 'layers', inline: true, items: items(menus.arrange) }];
  }

  // ── the page: the handle that turns, the bar under the object, choosing several

  const BAR = { img: ['objectProps', 'pictureCrop', 'pictureStyles', 'objectFormat', 'objectSize', 'rotateRight', 'objectFront', 'objectBack'], other: ['objectProps', 'objectFormat', 'objectSize', 'rotateRight', 'objectFront', 'objectBack'] };
  const nameOf = (id) => escapeHtml(t(`cmd.${id}`).replace('…', ''));
  function wireView(v) {
    const turn = document.createElement('span');
    turn.className = 'object-turn';
    turn.title = t('tip.turnObject');
    turn.innerHTML = icon('rotateRight');
    v.frame.appendChild(turn);
    const bar = document.createElement('div');
    bar.className = 'object-bar';
    bar.setAttribute('role', 'toolbar');
    bar.hidden = true;
    v.stack.appendChild(bar);
    v.hooks.onFrame = (el) => {
      turn.hidden = el.classList.contains('math');
      const key = `${el.tagName === 'IMG' ? 'img' : 'other'}|${t('cmd.objectSize')}`;
      if (bar.dataset.kind !== key) {
        bar.dataset.kind = key;
        bar.setAttribute('aria-label', t('submenu.picture'));
        bar.innerHTML = BAR[key.split('|')[0]].map((id) => `<button type="button" class="icon-button" data-object-command="${id}" title="${nameOf(id)}" aria-label="${nameOf(id)}">${icon((commands[id] ?? ctx.objectCommands[id]).icon)}</button>`).join('');
      }
      bar.hidden = false;
      // Under the object, out of the way of its handles; as large at every zoom.
      const box = el.getBoundingClientRect();
      const stack = v.stack.getBoundingClientRect();
      Object.assign(bar.style, { left: `${(box.left - stack.left) / v.zoom}px`, top: `${(box.bottom - stack.top + 12) / v.zoom}px`, scale: String(round(1 / v.zoom, 1000)) });
      marks();
    };
    const select = v.selectObject.bind(v);
    v.selectObject = (el) => {
      if (!el) { bar.hidden = true; more.clear(); v.stack.querySelectorAll('.chosen-frame').forEach((f) => f.remove()); }
      select(el);
    };
    v.stack.addEventListener('pointerdown', (event) => {
      if (event.target.closest?.('.object-bar')) { event.preventDefault(); event.stopPropagation(); return; }
      if (event.target.closest?.('.object-turn')) { if (v.object) ops.dragTurn(event, v, v.object, () => settle(v)); return; }
      if (event.target.closest?.('.object-frame')) return;
      const el = pressed(event.target.closest?.('.doc-body :is(img, .shape, .math)'), object()) ?? null;
      if (event.button === 0 && el && object() && object() !== el && (event.shiftKey || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        if (more.has(el)) more.delete(el); else more.add(el);
        marks();
        return;
      }
      if (event.button === 0 && !more.has(el)) { more.clear(); v.stack.querySelectorAll('.chosen-frame').forEach((f) => f.remove()); }
    }, true);
    bar.addEventListener('click', (event) => {
      const id = event.target.closest('[data-object-command]')?.dataset.objectCommand;
      if (id) Promise.resolve((commands[id] ?? ctx.objectCommands[id]).run()).catch(ctx.showError);
    });
  }

  // ── opening: a colour another program shows through is taken out here too

  async function prepare(root) {
    for (const el of root.querySelectorAll('img[data-ix*=\'"key"\']')) {
      const x = objectX(el);
      if (!x.key || x.original || !/^data:/.test(el.src)) continue;
      const from = el.src;
      const near = x.keyNear || 1;
      await bake(el, from, x.key, near).then(() => setObjectX(el, { original: from, keyNear: near })).catch(() => {});
    }
  }

  // ── the right panel

  const buttonsOf = (ids) => ids.map((id) => [id, (commands[id] ?? ctx.objectCommands[id]).icon, t(`cmd.${id}`).replace('…', '')]);
  function objectRows(el, { row, num, seg, buttons }) {
    const x = objectX(el);
    const img = el.tagName === 'IMG';
    const math = el.classList.contains('math');
    return [
      math ? '' : row('rotateRight', t('size.rotate'), num('objRotate', x.rotate || 0, -360, 360, 1, '°')),
      img ? row('picBrightness', t('picture.brightness'), num('objBrightness', x.brightness || 0, -100, 100, 5, '%')) : '',
      img ? row('picContrast', t('picture.contrast'), num('objContrast', x.contrast || 0, -100, 100, 5, '%')) : '',
      img ? row('picTone', t('picture.tone'), seg('objTone', x.tone ?? '', [['', 'picToneNone', t('tone.none')], ['gray', 'picToneGray', t('tone.gray')], ['sepia', 'picToneSepia', t('tone.sepia')], ['black', 'picToneBlack', t('tone.black')]])) : '',
      row('picTransparency', t('picture.transparency'), num('objTransparency', x.transparency || 0, 0, 100, 5, '%')),
      buttons(buttonsOf(img ? ['objectProps', 'pictureCrop', 'pictureStyles', 'objectFormat', 'objectSize', 'pictureKey', 'pictureReset', 'pictureSave', 'pictureCompress'] : ['objectProps', ...(takesText(el) ? ['shapeText'] : []), 'objectFormat', 'objectSize', 'pictureReset'])),
      buttons(buttonsOf(['rotateLeft', 'rotateRight', 'flipAcross', 'flipDown', 'objectFront', 'objectForward', 'objectBackward', 'objectBack'])),
      movable(el) ? buttons(buttonsOf(['objectAlignLeft', 'objectAlignCenter', 'objectAlignRight', 'objectSpaceAcross', 'objectAlignTop', 'objectAlignMiddle', 'objectAlignBottom', 'objectSpaceDown'])) : '',
    ].join('');
  }
  const NUMBERS = { objRotate: 'rotate', objBrightness: 'brightness', objContrast: 'contrast', objTransparency: 'transparency' };
  function panelChange(key, value) {
    if (!NUMBERS[key] || !object()) return false;
    look([object()], { [NUMBERS[key]]: Number(value) || 0 });
    return true;
  }
  function panelClick(key, value) {
    if (key !== 'objTone' || !picture()) return false;
    look([picture()], { tone: value });
    return true;
  }

  const api = { pictureNatural, objectSize, objectFormat, pictureStyles, pictureStyleOf: styleOf, pictureCrop, pictureKey, pictureReplace, pictureReset, pictureSave, pictureCompress, objectAlt, chooseObjects: choose, chosenObjects: chosen, objectX, setObjectX, objectRows };
  return { commands, menus, api, contextItems, wireView, prepare, panelChange, panelClick };
}
