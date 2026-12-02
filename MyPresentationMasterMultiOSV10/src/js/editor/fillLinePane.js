// Format Shape › Fill & Line and Format Background (package fillline) — the PowerPoint task pane
// sections and Keynote's Fill / Border options:
//   Fill: No fill · Solid (colour, transparency) · Gradient (preset gallery, type linear / radial /
//   rectangular / path, direction, angle, a stop bar with any number of stops — add, remove, drag —
//   per-stop colour / position / transparency / brightness, rotate with shape) · Picture or texture
//   (insert picture, 24 textures, tile as texture with offset X / Y, scale X / Y, alignment, mirror
//   type, or stretch offsets, transparency, rotate with shape) · Pattern (54 presets, fore / back
//   colour) · Slide background fill.
//   Line: No line · Solid · Gradient line, width, compound type, dash type, cap type, join type,
//   begin / end arrow type and size, sketched style, inside alignment.
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { escapeHtml, deepClone } from '../core/util.js';
import { resolveColor } from '../core/model.js';
import { adjustColor, transparencyOf, brightnessOf } from '../core/colorModel.js';
import { h, row, numField, select, seg, check, ibtn, colorButton } from './controls.js';
import { icon } from './uiIcons.js';
import { popover } from './dialogs.js';
import { ensureFlStyles } from './flStyles.js';
import { PRESET_GRADIENTS, themeGradients, normStops, colorAt } from '../render/gradients.js';
import { PATTERNS, patternTileSvg } from '../render/patterns.js';
import { TEXTURES, textureTilePng, textureSwatchUrl, TEXTURE_SIZE } from '../render/textures.js';
import { DASHES } from '../render/fill.js';
import { arrowHead } from '../render/paint.js';
import * as ops from './ops.js';

const pct = (v) => Math.round((v || 0) * 100);
const clone = (x) => (x ? deepClone(x) : x);
let selStop = 0;            // selected gradient stop (kept across pane refreshes)
let dragging = false;       // a stop is being dragged: the pane must not refresh under the pointer
export const isDraggingStop = () => dragging;

// ───────────────────────────── shared pieces ─────────────────────────────

const svgUrl = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
function fillCssPreview(fill, theme) {
  if (!fill || fill.type === 'none') return 'transparent';
  if (fill.type === 'solid') return resolveColor(fill.color, theme);
  if (fill.type === 'gradient') {
    const stops = normStops(fill.stops).map((s) => `${resolveColor(s.color, theme)} ${pct(s.pos)}%`).join(', ');
    return fill.kind === 'linear' || !fill.kind ? `linear-gradient(${fill.angle ?? 90}deg, ${stops})` : `radial-gradient(circle at ${pct(fill.focus?.x ?? 0.5)}% ${pct(fill.focus?.y ?? 0.5)}%, ${stops})`;
  }
  return '#ccc';
}

/** Gallery popover of gradient presets (theme variations + the 24 named presets). */
function gradientGallery(anchor, onPick) {
  ensureFlStyles(anchor.ownerDocument);
  const theme = store.doc.theme;
  const box = h('div', { class: 'fl-cpop', style: 'width:300px' });
  box.dataset.testid = 'fl-grad-gallery';
  const add = (title, fills) => {
    box.appendChild(h('div', { class: 'fl-head', text: title }));
    const g = h('div', { class: 'fl-gal' });
    for (const f of fills) {
      const b = h('button', { type: 'button', title: f.title || '', style: `background:${fillCssPreview(f.fill, theme)}` });
      b.addEventListener('click', () => { onPick(clone(f.fill)); p.close(); });
      g.appendChild(b);
    }
    box.appendChild(g);
  };
  add(t('fl.themeGradients'), ['accent1', 'accent2', 'accent4', 'accent6'].flatMap((k) => themeGradients(`theme:${k}`).slice(0, 5).map((fill) => ({ fill }))).concat(themeGradients('theme:accent1').slice(5).map((fill) => ({ fill }))));
  add(t('fl.presetGradients'), PRESET_GRADIENTS.map((p) => ({ fill: p.fill, title: L(p) })));
  const p = popover(anchor, box);
  return p;
}

/** Texture gallery popover (24 textures). */
function textureGallery(anchor, onPick) {
  ensureFlStyles(anchor.ownerDocument);
  const box = h('div', { class: 'fl-cpop', style: 'width:300px' });
  box.dataset.testid = 'fl-texture-gallery';
  box.appendChild(h('div', { class: 'fl-head', text: t('fl.texture') }));
  const g = h('div', { class: 'fl-gal' });
  for (const tx of TEXTURES) {
    const b = h('button', { type: 'button', title: L(tx), style: `background-image:url(${textureSwatchUrl(tx.id)})` });
    b.dataset.texture = tx.id;
    b.addEventListener('click', () => { onPick(tx.id); p.close(); });
    g.appendChild(b);
  }
  box.appendChild(g);
  const p = popover(anchor, box);
  return p;
}

/** Stores a texture tile as media → an image fill that tiles it. */
export async function textureFill(id, prev = {}) {
  const bytes = await textureTilePng(id);
  const media = store.addMedia(bytes, 'image/png', `${id}.png`);
  return { type: 'image', media, mode: 'tile', texture: id, imgW: TEXTURE_SIZE, imgH: TEXTURE_SIZE, tile: { ox: 0, oy: 0, sx: 1, sy: 1, algn: 'tl', mirror: 'none' }, transparency: prev.transparency || 0, rotWithShape: true };
}
/** Picks a picture file → an image fill (stretched, as PowerPoint inserts it). */
export async function pictureFill(prev = {}) {
  const P = await import('../io/platform.js');
  const [f] = await P.pickFiles({ filters: P.FILTERS.image });
  if (!f) return null;
  const p = await (await import('../dnd/dnd.js')).storePicture(f.bytes, f.name, { page: 0 });
  const one = Array.isArray(p) ? p[0] : p;
  if (!one?.media) return null;
  return { type: 'image', media: one.media, mode: 'stretch', imgW: one.w, imgH: one.h, stretch: { l: 0, t: 0, r: 0, b: 0 }, transparency: prev.transparency || 0, rotWithShape: true };
}

// ───────────────────────────── gradient stop bar ─────────────────────────────

/** The stop bar: click adds a stop, drag moves one (commit on release), click selects. */
function stopBar(fill, apply) {
  const theme = store.doc.theme;
  const stops = normStops(fill.stops);
  if (selStop >= stops.length) selStop = stops.length - 1;
  const bar = h('div', { class: 'fl-gbar', title: t('fl.addStop') });
  bar.dataset.testid = 'fl-gbar';
  const grad = h('div', { class: 'fl-gfill' });
  const paintBar = (list) => { grad.style.background = `linear-gradient(90deg, ${list.map((s) => `${resolveColor(s.color, theme)} ${pct(s.pos)}%`).join(', ')})`; };
  paintBar(stops);
  bar.appendChild(grad);
  stops.forEach((s, i) => {
    const k = h('div', { class: `fl-stop${i === selStop ? ' on' : ''}`, title: `${t('fl.stop')} ${i + 1}: ${pct(s.pos)}%`, style: `left:${pct(s.pos)}%;background:${resolveColor(s.color, theme)}` });
    k.dataset.stop = String(i);
    k.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      selStop = i;
      bar.querySelectorAll('.fl-stop').forEach((x) => x.classList.toggle('on', x === k));
      dragging = true;
      try { k.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      const r = bar.getBoundingClientRect();
      let pos = s.pos, moved = false;
      const mv = (ev) => {
        pos = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
        moved = true;
        k.style.left = `${pos * 100}%`;
        const list = stops.map((x, j) => (j === i ? { ...x, pos } : x)).sort((a, b) => a.pos - b.pos);
        paintBar(list);
      };
      const up = () => {
        k.removeEventListener('pointermove', mv); k.removeEventListener('pointerup', up); k.removeEventListener('pointercancel', up);
        dragging = false;
        if (!moved) { apply(t('fl.stop'), (f) => f, 'noop'); return; }
        apply(t('fl.stopPosition'), (f) => {
          const list = normStops(f.stops);
          const mine = list[i];
          mine.pos = Math.round(pos * 1000) / 1000;
          list.sort((a, b) => a.pos - b.pos);
          selStop = list.indexOf(mine);
          return { ...f, stops: list };
        });
      };
      k.addEventListener('pointermove', mv); k.addEventListener('pointerup', up); k.addEventListener('pointercancel', up);
    });
    bar.appendChild(k);
  });
  bar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.fl-stop')) return;
    const r = bar.getBoundingClientRect();
    const pos = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1000) / 1000;
    apply(t('fl.addStop'), (f) => addStopTo(f, pos));
  });
  return bar;
}
function addStopTo(f, pos) {
  const theme = store.doc.theme;
  const list = normStops(f.stops);
  const color = colorAt(list.map((s) => ({ pos: s.pos, color: resolveColor(s.color, theme) })), pos);
  const ns = { pos, color };
  list.push(ns);
  list.sort((a, b) => a.pos - b.pos);
  selStop = list.indexOf(ns);
  return { ...f, stops: list };
}

const FOCUS = [['center', 0.5, 0.5], ['tl', 0, 0], ['tr', 1, 0], ['bl', 0, 1], ['br', 1, 1]];
const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

/** Gradient rows (shape fill, background or line). apply(label, fn(fill) → fill, mergeKey). */
export function gradientRows(fill, apply, { line = false } = {}) {
  const out = [];
  const stops = normStops(fill.stops);
  const i = Math.min(selStop, stops.length - 1);
  const st = stops[i];
  out.push(row(t('fl.presetsShort'), ibtn('flPreset', t('fl.presets'), (ev) => gradientGallery(ev.currentTarget, (g) => apply(t('fl.presetGradients'), (f) => ({ ...g, rotWithShape: f.rotWithShape ?? true }))), { title: t('fl.presetGradients') })));
  const kinds = [['linear', 'flGradLinear', 'fl.linear'], ['radial', 'flGradRadial', 'fl.radial'], ['rect', 'flGradRect', 'fl.rectangular'], ['path', 'flGradPath', 'fl.path']];
  const k = seg(kinds.map(([v, ic, key]) => ({ value: v, icon: ic, title: t(key) })), fill.kind || 'linear', (v) => apply(t('fl.gradType'), (f) => ({ ...f, kind: v, ...(v !== 'linear' && !f.focus ? { focus: { x: 0.5, y: 0.5 } } : {}) })));
  k.dataset.testid = 'fl-grad-type';
  out.push(row(t('fl.gradType'), k));
  if ((fill.kind || 'linear') === 'linear') {
    const dir = select(ANGLES.map((a) => ({ value: String(a), label: `${a}°` })), ANGLES.includes(Math.round(fill.angle ?? 90)) ? String(Math.round(fill.angle ?? 90)) : '', (v) => apply(t('fl.direction'), (f) => ({ ...f, angle: Number(v) })), { title: t('fl.direction') });
    dir.dataset.testid = 'fl-direction';
    out.push(row(t('fl.direction'), dir));
    out.push(row(t('i.angle'), numField(fill.angle ?? 90, { min: 0, max: 359.9, step: 5, decimals: 1, unit: '°', onChange: (v) => apply(t('i.angle'), (f) => ({ ...f, angle: v }), 'fl-angle') })));
  } else {
    const cur = FOCUS.find(([, x, y]) => Math.abs((fill.focus?.x ?? 0.5) - x) < 0.01 && Math.abs((fill.focus?.y ?? 0.5) - y) < 0.01)?.[0] || '';
    out.push(row(t('fl.direction'), select(FOCUS.map(([id]) => ({ value: id, label: t(`fl.from.${id}`) })), cur, (v) => { const [, x, y] = FOCUS.find((f) => f[0] === v); apply(t('fl.direction'), (f) => ({ ...f, focus: { x, y } })); }, { title: t('fl.direction') })));
  }
  out.push(row(t('fl.stops'), h('div', { style: 'flex:1;min-width:0' }, stopBar(fill, apply))));
  out.push(row('', ibtn('flAddStop', '', () => apply(t('fl.addStop'), (f) => { const l = normStops(f.stops); const j = Math.min(selStop, l.length - 1); const nxt = l[j + 1] || l[j - 1]; return addStopTo(f, Math.round(((l[j].pos + (nxt ? nxt.pos : 1)) / 2) * 1000) / 1000); }), { title: t('fl.addStop'), cls: 'fl-add-stop' }),
    ibtn('flRemoveStop', '', () => apply(t('fl.removeStop'), (f) => { const l = normStops(f.stops); if (l.length <= 2) return f; l.splice(Math.min(selStop, l.length - 1), 1); selStop = Math.max(0, selStop - 1); return { ...f, stops: l }; }), { title: t('fl.removeStop'), cls: 'fl-remove-stop' })));
  const setStop = (label, fn, key) => apply(label, (f) => { const l = normStops(f.stops); const j = Math.min(selStop, l.length - 1); l[j] = fn(l[j]); return { ...f, stops: l }; }, key);
  const cb = colorButton(st.color, (v) => setStop(t('i.color'), (s) => ({ ...s, color: v ? adjustColor(v, { transparency: transparencyOf(s.color) }) : s.color })), { allowNone: false });
  cb.dataset.testid = 'fl-stop-color';
  out.push(row(t('i.color'), cb));
  out.push(row(t('fl.position'), numField(pct(st.pos), { min: 0, max: 100, unit: '%', onChange: (v) => apply(t('fl.stopPosition'), (f) => { const l = normStops(f.stops); const mine = l[Math.min(selStop, l.length - 1)]; mine.pos = v / 100; l.sort((a, b) => a.pos - b.pos); selStop = l.indexOf(mine); return { ...f, stops: l }; }) })));
  out.push(row(t('fl.transparency'), numField(pct(transparencyOf(st.color)), { min: 0, max: 100, unit: '%', onChange: (v) => setStop(t('fl.transparency'), (s) => ({ ...s, color: adjustColor(s.color, { transparency: v / 100 }) }), 'fl-stop-tr') })));
  out.push(row(t('fl.brightness'), numField(pct(brightnessOf(st.color)), { min: -100, max: 100, unit: '%', onChange: (v) => setStop(t('fl.brightness'), (s) => ({ ...s, color: adjustColor(s.color, { brightness: v / 100 }) }), 'fl-stop-br') })));
  if (!line) out.push(row('', check(t('fl.rotWithShape'), fill.rotWithShape !== false, (v) => apply(t('fl.rotWithShape'), (f) => ({ ...f, rotWithShape: v })))));
  return out;
}

/** Picture / texture rows. */
function pictureRows(fill, apply, { insertPicture }) {
  const out = [];
  out.push(row(t('fl.pictureSource'), ibtn('flFillPicture', t('fl.insertPicture'), async () => { const f = await pictureFill(fill); if (f) apply(t('fl.insertPicture'), () => f); }),
    ibtn('flFillTexture', t('fl.texture'), (ev) => textureGallery(ev.currentTarget, async (id) => { const f = await textureFill(id, fill); apply(t('fl.texture'), () => f); }))));
  void insertPicture;
  if (fill.type !== 'image') return out;
  const tile = fill.mode === 'tile';
  out.push(row('', check(t('fl.tile'), tile, (v) => apply(t('fl.tile'), (f) => (v ? { ...f, mode: 'tile', tile: f.tile || { ox: 0, oy: 0, sx: 1, sy: 1, algn: 'tl', mirror: 'none' } } : { ...f, mode: 'stretch', stretch: f.stretch || { l: 0, t: 0, r: 0, b: 0 } })))));
  if (tile) {
    const T = fill.tile || {};
    const setT = (label, k, v, key) => apply(label, (f) => ({ ...f, tile: { ...(f.tile || {}), [k]: v } }), key);
    out.push(row(t('fl.offsetX'), numField(T.ox || 0, { min: -2000, max: 2000, unit: 'px', onChange: (v) => setT(t('fl.offsetX'), 'ox', v, 'fl-ox') })));
    out.push(row(t('fl.offsetY'), numField(T.oy || 0, { min: -2000, max: 2000, unit: 'px', onChange: (v) => setT(t('fl.offsetY'), 'oy', v, 'fl-oy') })));
    out.push(row(t('fl.scaleX'), numField(pct(T.sx ?? 1), { min: 1, max: 1000, unit: '%', onChange: (v) => setT(t('fl.scaleX'), 'sx', v / 100, 'fl-sx') })));
    out.push(row(t('fl.scaleY'), numField(pct(T.sy ?? 1), { min: 1, max: 1000, unit: '%', onChange: (v) => setT(t('fl.scaleY'), 'sy', v / 100, 'fl-sy') })));
    out.push(row(t('fl.alignment'), select(['tl', 't', 'tr', 'l', 'ctr', 'r', 'bl', 'b', 'br'].map((a) => ({ value: a, label: t(`fl.algn.${a}`) })), T.algn || 'tl', (v) => setT(t('fl.alignment'), 'algn', v))));
    out.push(row(t('fl.mirror'), select(['none', 'x', 'y', 'xy'].map((a) => ({ value: a, label: t(`fl.mirror.${a}`) })), T.mirror || 'none', (v) => setT(t('fl.mirror'), 'mirror', v))));
  } else {
    const S = fill.stretch || {};
    const setS = (label, k, v, key) => apply(label, (f) => ({ ...f, mode: 'stretch', stretch: { l: 0, t: 0, r: 0, b: 0, ...(f.stretch || {}), [k]: v } }), key);
    for (const [k, key] of [['l', 'fl.offL'], ['r', 'fl.offR'], ['t', 'fl.offT'], ['b', 'fl.offB']]) out.push(row(t(key), numField(pct(S[k]), { min: -500, max: 99, unit: '%', onChange: (v) => setS(t(key), k, v / 100, `fl-st-${k}`) })));
  }
  out.push(row(t('fl.transparency'), numField(pct(fill.transparency), { min: 0, max: 100, unit: '%', onChange: (v) => apply(t('fl.transparency'), (f) => ({ ...f, transparency: v / 100 }), 'fl-img-tr') })));
  out.push(row('', check(t('fl.rotWithShape'), fill.rotWithShape !== false, (v) => apply(t('fl.rotWithShape'), (f) => ({ ...f, rotWithShape: v })))));
  return out;
}

/** Pattern rows: the 54 presets and the two colours. */
function patternRows(fill, apply) {
  ensureFlStyles(document);
  const theme = store.doc.theme;
  const fg = resolveColor(fill.fg || 'theme:text', theme), bg = resolveColor(fill.bg || 'theme:bg', theme);
  const g = h('div', { class: 'fl-gal fl-pat', style: 'grid-template-columns:repeat(9,1fr);flex:1' });
  g.dataset.testid = 'fl-patterns';
  for (const p of PATTERNS) {
    const b = h('button', { type: 'button', title: L(p), class: p.id === fill.pattern ? 'on' : '', style: `background:${svgUrl(patternTileSvg(p.id, fg, bg, 2))} 0 0 / 8px 8px` });
    b.dataset.pattern = p.id;
    b.addEventListener('click', () => apply(t('fl.pattern'), (f) => ({ ...f, type: 'pattern', pattern: p.id })));
    g.appendChild(b);
  }
  const fgb = colorButton(fill.fg || 'theme:text', (v) => apply(t('fl.foreground'), (f) => ({ ...f, fg: v || '#000000' })), { allowNone: false });
  fgb.dataset.testid = 'fl-pattern-fg';
  const bgb = colorButton(fill.bg || 'theme:bg', (v) => apply(t('fl.background'), (f) => ({ ...f, bg: v || '#ffffff' })), { allowNone: false });
  bgb.dataset.testid = 'fl-pattern-bg';
  return [h('div', { class: 'insp-row full' }, g), row(t('fl.foreground'), fgb), row(t('fl.background'), bgb)];
}

const FILL_TYPES = [['none', 'flFillNone', 'fl.noFill'], ['solid', 'flFillSolid', 'fl.solidFill'], ['gradient', 'flFillGradient', 'fl.gradientFill'], ['image', 'flFillPicture', 'fl.pictureFill'], ['pattern', 'flFillPattern', 'fl.patternFill'], ['slideBg', 'flFillSlideBg', 'fl.slideBgFill']];

/** Default fill of a type, carrying the current colour over. */
export function convertFill(f, type) {
  const cur = f?.color || f?.stops?.[0]?.color || f?.fg || 'theme:accent1';
  switch (type) {
    case 'none': return { type: 'none' };
    case 'solid': return { type: 'solid', color: cur };
    case 'gradient': return f?.type === 'gradient' ? f : { ...clone(themeGradients(cur.startsWith('theme:') ? cur.split(';')[0] : 'theme:accent1')[5]), stops: [{ pos: 0, color: cur }, { pos: 0.5, color: adjustColor(cur, { brightness: 0.4 }) }, { pos: 1, color: adjustColor(cur, { brightness: 0.7 }) }] };
    case 'pattern': return { type: 'pattern', pattern: f?.pattern || 'pct50', fg: cur, bg: '#ffffff' };
    case 'slideBg': return { type: 'slideBg' };
    default: return f;
  }
}

/**
 * Fill rows for a fill. apply(label, fn(fill) → fill, mergeKey). opts: { background } (no slide-background
 * fill for slide backgrounds).
 */
export function fillRows(fill, apply, opts = {}) {
  ensureFlStyles(document);
  const f = fill || { type: 'none' };
  const types = FILL_TYPES.filter(([v]) => !(opts.background && (v === 'slideBg' || v === 'none')));
  const sg = seg(types.map(([v, ic, key]) => ({ value: v, icon: ic, title: t(key) })), f.type === 'dynamic' ? '' : f.type, async (v) => {
    // Picture or texture fill starts with the first texture (as PowerPoint); Insert… picks a picture
    if (v === 'image') { if (f.type === 'image') return; const nf = await textureFill('papyrus', f); apply(t('fl.pictureFill'), () => nf); return; }
    apply(t('i.fill'), (old) => convertFill(old, v));
  });
  sg.dataset.testid = 'fl-fill-type';
  sg.classList.add('fl-types');
  const out = [row(t('i.fill'), sg)];
  if (f.type === 'solid') {
    const cb = colorButton(f.color, (v) => apply(t('i.color'), (x) => (v ? { type: 'solid', color: v } : { type: 'none' })));
    cb.dataset.testid = 'fl-fill-color';
    out.push(row(t('i.color'), cb));
    out.push(row(t('fl.transparency'), numField(pct(transparencyOf(f.color)), { min: 0, max: 100, unit: '%', onChange: (v) => apply(t('fl.transparency'), (x) => ({ ...x, color: adjustColor(x.color, { transparency: v / 100 }) }), 'fl-solid-tr') })));
  }
  if (f.type === 'gradient') out.push(...gradientRows(f, apply));
  if (f.type === 'image') out.push(...pictureRows(f, apply, opts));
  if (f.type === 'pattern') out.push(...patternRows(f, apply));
  return out;
}

// ───────────────────────────── line ─────────────────────────────

const COMPOUNDS = ['single', 'double', 'thickThin', 'thinThick', 'triple'];
const DASH_ORDER = ['solid', 'dot', 'sparseDot', 'dash', 'dashDot', 'longDash', 'longDashDot', 'longDashDotDot', 'sysDash', 'sysDashDot', 'sysDashDotDot'];
const HEADS = ['none', 'arrow', 'triangle', 'stealth', 'diamond', 'oval'];
const SIZES = ['sm', 'med', 'lg'];
const SKETCH = ['none', 'curved', 'freehand', 'scribble'];

/** Line rows. apply(label, fn(line) → line, mergeKey); opts: { open } (arrow heads), { closed } (inside). */
export function lineRows(line, apply, opts = {}) {
  ensureFlStyles(document);
  const ln = line || { width: 0 };
  const kind = !(ln.width > 0) ? 'none' : ln.fill?.type === 'gradient' ? 'gradient' : 'solid';
  const sg = seg([['none', 'flLineNone', 'fl.noLine'], ['solid', 'flLineSolid', 'fl.solidLine'], ['gradient', 'flLineGradient', 'fl.gradientLine']].map(([v, ic, key]) => ({ value: v, icon: ic, title: t(key) })), kind, (v) => apply(t('i.line'), (x) => {
    const l = { ...(x || {}) };
    if (v === 'none') return { ...l, width: 0 };
    if (!(l.width > 0)) l.width = 1.5;
    if (!l.color) l.color = 'theme:text';
    if (v === 'solid') { delete l.fill; return l; }
    return { ...l, fill: l.fill?.type === 'gradient' ? l.fill : { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: l.color }, { pos: 1, color: 'theme:accent2' }] } };
  }));
  sg.dataset.testid = 'fl-line-type';
  const out = [row(t('i.line'), sg)];
  if (kind === 'none') return out;
  if (kind === 'solid') {
    const cb = colorButton(ln.color, (v) => apply(t('i.color'), (x) => (v ? { ...x, color: v } : { ...x, width: 0 })));
    cb.dataset.testid = 'fl-line-color';
    out.push(row(t('i.color'), cb));
    out.push(row(t('fl.transparency'), numField(pct(transparencyOf(ln.color || '#000000')), { min: 0, max: 100, unit: '%', onChange: (v) => apply(t('fl.transparency'), (x) => ({ ...x, color: adjustColor(x.color || '#000000', { transparency: v / 100 }) }), 'fl-line-tr') })));
  } else out.push(...gradientRows(ln.fill, (label, fn, key) => apply(label, (x) => ({ ...x, fill: fn(x.fill) }), key), { line: true }));
  const wf = numField(ln.width || 0, { min: 0, max: 200, step: 0.25, decimals: 2, unit: 'px', onChange: (v) => apply(t('i.width'), (x) => ({ ...x, width: v }), 'fl-line-w') });
  wf.dataset.testid = 'fl-line-width';
  out.push(row(t('i.width'), wf));
  const sel = (label, list, cur, key, labelOf, testid) => { const s = select(list.map((v) => ({ value: v, label: labelOf(v) })), cur, (v) => apply(label, (x) => ({ ...x, [key]: v }))); s.dataset.testid = testid; return row(label, s); };
  out.push(sel(t('fl.compound'), COMPOUNDS, ln.compound || 'single', 'compound', (v) => t(`fl.cmpd.${v}`), 'fl-compound'));
  out.push(sel(t('i.dash'), DASH_ORDER.filter((d) => d in DASHES), ln.dash || 'solid', 'dash', (v) => t(`pic.dash.${v}`), 'fl-dash'));
  out.push(sel(t('fl.cap'), ['flat', 'round', 'square'], ln.cap || (opts.open ? 'round' : 'flat'), 'cap', (v) => t(`fl.cap.${v}`), 'fl-cap'));
  out.push(sel(t('fl.join'), ['round', 'bevel', 'miter'], ln.join || 'round', 'join', (v) => t(`fl.join.${v}`), 'fl-join'));
  if (opts.open) {
    const sizes = SIZES.flatMap((w) => SIZES.map((l) => `${w}-${l}`));
    const sizeLabel = (v) => { const [w, l] = v.split('-'); return `${t(`fl.size.${w}`)} × ${t(`fl.size.${l}`)}`; };
    for (const [end, wk, lk, tk] of [['head', 'headW', 'headLen', 'fl.beginArrow'], ['tail', 'tailW', 'tailLen', 'fl.endArrow']]) {
      const s = select(HEADS.map((v) => ({ value: v, label: t(`arrow.${v}`) })), ln[end] || 'none', (v) => apply(t(tk), (x) => ({ ...x, [end]: v })));
      s.dataset.testid = `fl-${end}`;
      out.push(row(t(tk), s, arrowPreview(ln[end] || 'none', ln[wk], ln[lk], end === 'head')));
      const z = select(sizes.map((v) => ({ value: v, label: sizeLabel(v) })), `${ln[wk] || 'med'}-${ln[lk] || 'med'}`, (v) => { const [w, l] = v.split('-'); apply(t('fl.arrowSize'), (x) => ({ ...x, [wk]: w, [lk]: l })); });
      z.dataset.testid = `fl-${end}-size`;
      out.push(row(t(end === 'head' ? 'fl.beginSize' : 'fl.endSize'), z));
    }
  }
  out.push(sel(t('fl.sketched'), SKETCH, ln.sketch || 'none', 'sketch', (v) => t(`fl.sketch.${v}`), 'fl-sketch'));
  if (opts.closed) out.push(row('', check(t('fl.alignInside'), ln.align === 'in', (v) => apply(t('fl.alignInside'), (x) => ({ ...x, align: v ? 'in' : 'ctr' })))));
  return out;
}
/** Small preview of an arrow head type and size. */
function arrowPreview(kind, w, l, start) {
  const hd = arrowHead(kind, w || 'med', l || 'med', 2);
  const tr = start ? 'translate(4 10) rotate(180)' : 'translate(32 10)';
  const svg = `<svg viewBox="0 0 36 20" width="36" height="20"><path d="M${start ? 4 + (hd?.trim || 0) : 2} 10H${start ? 34 : 32 - (hd?.trim || 0)}" stroke="#64748b" stroke-width="2"/>${hd ? `<path d="${hd.d}" transform="${tr}" fill="${hd.fill ? '#3b82f6' : 'none'}" stroke="${hd.fill ? 'none' : '#3b82f6'}" stroke-width="2"/>` : ''}</svg>`;
  const s = h('span', { class: 'fl-lineprev', html: svg, title: t(`arrow.${kind}`) });
  s.style.flex = 'none';
  return s;
}

// ───────────────────────────── element sections (inspector) ─────────────────────────────

/** The pane follows a change at once unless the user is typing in it (the inspector skips refreshes
 *  while it has the focus, and a clicked gallery button or check box keeps the focus). */
function follow() {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && /^(text|number|search)$/.test(a.type || 'text') && a.closest('#inspector')) return;
  a?.blur?.();
  import('./inspector.js').then((m) => m.refreshInspector()).catch(() => {});
}
/** Applies fn to the fill of every selected element that has one. */
function applyFill(label, fn, key) {
  if (key === 'noop') return;
  ops.updateSel(label, (x) => { if (['shape', 'text', 'freeform'].includes(x.type) || x.fill !== undefined) x.fill = fn(clone(x.fill) || { type: 'none' }); }, key);
  follow();
}
function applyLine(label, fn, key) {
  if (key === 'noop') return;
  ops.updateSel(label, (x) => { if (x.type !== 'image' || x.line) x.line = fn({ color: 'theme:text', width: 0, ...(clone(x.line) || {}) }); }, key);
  follow();
}
/** Format Shape › Fill (replaces the basic section). */
export function fillSectionFL(e, section) {
  const s = section(t('i.fill'), 'background', ...fillRows(e.fill, applyFill));
  s.dataset.testid = 'fl-fill-section';
  return s;
}
/** Format Shape › Line. */
export function lineSectionFL(e, section) {
  const open = e.type === 'line' || (e.type === 'freeform' && !e.closed) || (e.type === 'shape' && /^(arc|leftBracket|rightBracket|leftBrace|rightBrace|bracketPair|bracePair|callout|borderCallout|accentCallout|accentBorderCallout)/.test(e.shape || ''));
  const closed = !open || e.type === 'shape';
  const s = section(t('i.line'), 'line', ...lineRows(e.line, applyLine, { open, closed }));
  s.dataset.testid = 'fl-line-section';
  if (e.type === 'line') s.append(row(t('cmd.line'), seg([{ value: 'straight', label: '—', title: t('cmd.line') }, { value: 'elbow', label: '┘', title: t('cmd.elbow') }, { value: 'curved', label: '∿', title: t('cmd.curved') }], e.lineKind || 'straight', (v) => ops.updateSel(t('cmd.line'), (x) => { x.lineKind = v; if (x.connector) x.connector.kind = v; }))));
  return s;
}

/** Format Background rows: fill types incl. texture / pattern, hide background graphics, reset. */
export function backgroundRowsFL(s, bg, B, { dynamicRows, defaultDynamic } = {}) {
  const applyBg = (label, fn, key) => { if (key === 'noop') return; B(label, (x) => { x.background = fn(clone(x.background) || { type: 'solid', color: 'theme:bg' }); }); follow(); };
  const out = fillRows(bg, applyBg, { background: true });
  if (dynamicRows) {
    out.splice(1, 0, row(t('dyn.title'), ibtn('play', t('dyn.title'), () => B(t('i.background'), (x) => { x.background = defaultDynamic(); }))));
    if (bg.type === 'dynamic') out.push(...dynamicRows(bg, B));
  }
  out.push(row('', check(t('fl.hideBgGraphics'), !!s.hideMaster, (v) => B(t('fl.hideBgGraphics'), (x) => { x.hideMaster = v; }))));
  out.push(row('', ibtn('flResetBg', t('fl.resetBg'), () => B(t('fl.resetBg'), (x) => { x.background = null; }))));
  return out;
}

void escapeHtml; void icon;
