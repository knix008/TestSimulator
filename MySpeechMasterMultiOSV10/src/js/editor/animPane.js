// Animations in the editor (Animations tab + Animation Pane, build inspector):
// effect galleries with live previews (entrance / emphasis / exit / motion paths by category,
// showcase builds), the Animation Pane (timeline bars, drag reorder, multi-select, Play
// From, start / delay / duration), the Effect Options dialog (Effect / Timing / Text / Chart),
// the Animation Painter, triggers (on click of an object, on a media bookmark) and the slide
// transition panel with its own preview gallery.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { STRINGS } from '../core/strings.js';
import { uid, escapeHtml, deepClone } from '../core/util.js';
import { walkElements, findElement } from '../core/model.js';
import { ANIM_EFFECTS, BUILD_CATEGORIES, PATH_CATEGORIES, TRANSITION_CATEGORIES, TRANSITIONS, effectInfo, effectsByCategory, transitionInfo, presetPath, PATH_PRESETS, stepTimeline, animDuration, SOUNDS, CUSTOM_PATH_TOOLS, animUnits } from '../show/catalog.js';
import { playBuild, runTransition, animFrames } from '../show/effects.js';
import { playSound } from '../show/sounds.js';
import { icon } from './uiIcons.js';
import { h, section, row, numField, select, seg, check, ibtn, colorButton } from './controls.js';
import { openDialog, toast } from './dialogs.js';
import * as ops from './ops.js';
import { canvas } from './canvas.js';
import { ui } from './ui.js';
import { dfTransitionRows } from '../designfile/dfTransitions.js';   // package designfile
import { drawCustomPath, pathAnimationFromDrawing, editPoints, reverseSelectedPath, toggleLock, motionPath, initMotionPaths } from './motionPath.js';

const KINDS = ['entrance', 'emphasis', 'exit', 'path'];
const KIND_ICON = { entrance: 'fxEntrance', emphasis: 'fxEmphasis', exit: 'fxExit', path: 'fxPath' };
let galleryKind = 'entrance';
let trCategory = null;
const paneSel = new Set();
let lastClicked = null;
let lastRowClick = { id: null, t: 0 };
let painter = null;
let pxPerSec = 36;
const refresh = () => import('./inspector.js').then((m) => m.refreshInspector());

/** Display name of an effect (kind specific where exit / emphasis names differ). */
export function fxLabel(kind, id) {
  const k = { exit: 'x', emphasis: 'e', path: 'p' }[kind];
  if (k && STRINGS[`fx.${k}.${id}`]) return t(`fx.${k}.${id}`);
  return STRINGS[`fx.${id}`] ? t(`fx.${id}`) : id;
}
const optLabel = (v) => (STRINGS[`opt.${v}`] ? t(`opt.${v}`) : v);
const elLabel = (e) => e.name || (STRINGS[`el.${e.type}`] ? t(`el.${e.type}`) : e.type);
const targetName = (sl, id) => { const f = findElement(sl, id); return f ? elLabel(f.el) : '?'; };

// ───────────── previews ─────────────
const MINI = { w: 72, h: 44 };
function starSvg(kind) {
  const c = { entrance: '#16a34a', emphasis: '#eab308', exit: '#dc2626', path: '#2563eb' }[kind] || '#2563eb';
  return `<svg class="el-svg" viewBox="0 0 24 24" width="24" height="24" style="position:absolute;left:0;top:0;overflow:visible"><path d="m12 2.5 2.9 5.9 6.6 1-4.8 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.5 9.4l6.6-1z" fill="${c}" stroke="#0003"/></svg>`;
}
/** Effect tile with a live preview on hover. */
export function effectTile(kind, id, onPick, { on = false } = {}) {
  const label = fxLabel(kind, id);
  const tile = h('div', { class: `effect-item fx-tile${on ? ' on' : ''}`, title: label, 'data-fx': id, 'data-kind': kind });
  const stage = h('span', { class: 'fx-prev' });
  const star = h('span', { class: 'fx-star', html: starSvg(kind) });
  stage.appendChild(star);
  tile.append(stage, h('span', { class: 'fx-name', text: label }));
  let busy = false;
  tile.addEventListener('mouseenter', () => {
    if (busy) return;
    busy = true;
    const a = { id: `pv-${id}`, kind, effect: id, duration: kind === 'path' ? 1.4 : 0.8, direction: effectInfo(kind, id)?.def || undefined, color: '#e53935', amount: undefined };
    if (kind === 'path') a.path = presetPath(id === 'custom' ? 'curvyRight' : id, 14, a.direction);
    let anims = [];
    try { anims = playBuild(a, star, { box: { x: 24, y: 10, w: 24, h: 24 }, size: MINI, node: stage }); } catch { anims = []; }
    Promise.allSettled(anims.map((x) => x.finished)).then(() => { for (const x of anims) { try { x.cancel(); } catch { /* */ } } star.style.visibility = ''; busy = false; });
  });
  tile.addEventListener('click', () => onPick(kind, id));
  return tile;
}
/** Transition tile with a live preview on hover (WebGL effects on small generated pictures). */
export function transitionTile(id, onPick, { on = false } = {}) {
  const tile = h('div', { class: `effect-item tr-tile${on ? ' on' : ''}`, title: t(`fx.${id}`), 'data-fx': id });
  const stage = h('span', { class: 'tr-prev' });
  const mk = (cls, txt) => h('span', { class: `tr-mini ${cls}`, text: txt });
  const A = mk('a', 'A'), B = mk('b', 'B');
  stage.append(A, B);
  B.style.visibility = id === 'none' ? 'hidden' : '';
  tile.append(stage, h('span', { class: 'fx-name', text: t(`fx.${id}`) }));
  let busy = false;
  tile.addEventListener('mouseenter', async () => {
    if (busy || id === 'none') return;
    busy = true;
    const info = transitionInfo(id);
    const tr = { effect: id, duration: 1, direction: info?.def };
    const size = { w: 64, h: 36 };
    let anims = [];
    try {
      if (info?.engine === 'gl') {
        const { runGlTransition } = await import('../show/glTransitions.js');
        const pic = (bg, txt) => { const c = document.createElement('canvas'); c.width = 128; c.height = 72; const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 128, 72); g.fillStyle = '#fff'; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 64, 38); return c; };
        const r = runGlTransition(tr, pic('#3b82f6', 'A'), pic('#f97316', 'B'), size, stage);
        if (r) anims = [r];
      } else if (id === 'transform') {
        anims = [B.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 900 })];
      } else anims = runTransition(tr, A, B, size);
    } catch { anims = []; }
    await Promise.allSettled(anims.map((x) => x.finished));
    for (const x of anims) { try { x.cancel?.(); } catch { /* */ } }
    for (const n of stage.querySelectorAll('.tr-piece, .gl-transition')) n.remove();
    for (const n of [A, B]) { n.style.cssText = ''; }
    busy = false;
  });
  tile.addEventListener('click', () => onPick(id));
  return tile;
}

/** AutoPreview: play the effect once on the canvas. */
function autoPreview(a) {
  requestAnimationFrame(() => {
    const node = document.querySelector(`#canvas-stage .slide-layer .el[data-id="${CSS.escape(a.target)}"]`);
    const f = findElement(store.slide, a.target);
    if (!node || !f || a.kind === 'media') return;
    try {
      const { frames, options } = animFrames(a, f.el, store.doc.size);
      node.animate(frames, { ...options, fill: 'none', iterations: 1, composite: a.kind === 'path' ? 'add' : 'replace' });
    } catch { /* preview only */ }
  });
}

// ───────────── adding / selecting ─────────────
/** Animations the commands act on: the pane's selection, else the selected objects' ones. */
export function currentAnims() {
  const s = store.slide;
  if (!s) return [];
  const list = s.animations || [];
  const bySel = list.filter((a) => paneSel.has(a.id));
  if (bySel.length) return bySel;
  const ids = new Set(store.selection);
  return list.filter((a) => ids.has(a.target));
}
export function addAnimation(kind, effect, { replace = false } = {}) {
  const els = store.selected();
  if (!els.length) { toast(t('anim.selectFirst'), { kind: 'warn' }); return; }
  if (kind === 'path' && effect === 'custom') { drawPath('pathCurve'); return; }
  const added = [];
  ops.setSlideProp((sl) => {
    els.forEach((el, i) => {
      if (replace) sl.animations = sl.animations.filter((x) => !(x.target === el.id && x.kind === kind));
      const info = effectInfo(kind, effect) || {};
      const a = { id: uid('a'), target: el.id, kind, effect, start: i > 0 ? 'with' : 'click', duration: kind === 'emphasis' ? 1 : kind === 'path' ? 2 : 0.5, delay: 0, repeat: 1, byParagraph: false };
      if (info.def) a.direction = info.def;
      if (kind === 'path') { a.path = presetPath(effect, Math.max(80, Math.min(240, Math.max(el.w, el.h))), a.direction); a.pathLocked = false; a.pathStart = { x: 0, y: 0 }; }
      if (info.param === 'color') a.color = '#e53935';
      if (el.text && el.text.paragraphs.length > 1 && kind !== 'path' && kind !== 'emphasis') a.textLevel = 1;
      sl.animations.push(a);
      added.push(a);
    });
  }, t('cmd.addAnim'));
  paneSel.clear();
  for (const a of added) paneSel.add(a.id);
  if (added[0]) autoPreview(added[0]);
  refreshSoon();
}
export function drawPath(tool = 'pathCurve') {
  drawCustomPath(tool, (d, el) => {
    const a = pathAnimationFromDrawing(d, el);
    ops.setSlideProp((sl) => { sl.animations.push(a); }, t('cmd.addAnim'));
    paneSel.clear(); paneSel.add(a.id);
    autoPreview(a);
  });
}
function updateAnims(label, ids, fn, mergeKey) {
  store.change(label, () => { for (const a of store.slide.animations) if (ids.includes(a.id)) fn(a); }, { mergeKey });
  refreshSoon();
}
// the inspector skips refreshes while it has the focus: the pane's own edits refresh it
let refreshT = 0;
// only when the inspector will not redraw by itself: one change = one redraw (a second redraw
// right after the first moved tiles under the pointer and swallowed clicks)
function refreshSoon() {
  clearTimeout(refreshT);
  refreshT = setTimeout(() => { const insp = document.getElementById('inspector'); if (insp && insp.contains(document.activeElement)) refresh(); }, 30);
}
function removeAnims(ids) {
  ops.setSlideProp((sl) => { sl.animations = sl.animations.filter((x) => !ids.includes(x.id)); }, t('i.remove'));
  for (const id of ids) paneSel.delete(id);
  refreshSoon();
}
function moveAnims(ids, delta) {
  ops.setSlideProp((sl) => {
    const list = sl.animations;
    const idx = list.map((a, i) => (ids.includes(a.id) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return;
    if (delta < 0 && idx[0] === 0) return;
    if (delta > 0 && idx.at(-1) === list.length - 1) return;
    const order = delta < 0 ? idx : [...idx].reverse();
    for (const i of order) { const j = i + delta; [list[i], list[j]] = [list[j], list[i]]; }
  }, t('i.order'));
  refreshSoon();
}
/** Step (click group) an animation starts in — for Play From. */
function stepOf(sl, id) {
  let step = 0;
  for (const a of sl.animations || []) { if (a.trigger) continue; if (a.start === 'click') step++; if (a.id === id) return step; }
  return 0;
}
export function playFrom(id) {
  const sl = store.slide;
  const a = id ? sl.animations.find((x) => x.id === id) : currentAnims()[0];
  import('../show/launch.js').then((m) => m.startShow({ from: store.slideIndex, single: true, playFrom: a ? stepOf(sl, a.id) : 0 }));
}

// ───────────── Animation Painter ─────────────
export function startPainter(sticky = false) {
  const src = store.selected()[0];
  const anims = src ? store.slide.animations.filter((a) => a.target === src.id) : [];
  if (!anims.length) { toast(t('anim.painterNone'), { kind: 'warn' }); return; }
  painter = { from: src.id, anims: deepClone(anims), sticky };
  document.body.classList.add('anim-painter');
  toast(t('anim.painterHint'));
}
export const painterActive = () => !!painter;
function applyPainter() {
  if (!painter) return;
  const ids = store.selection.filter((id) => id !== painter.from);
  if (!ids.length) return;
  const p = painter;
  ops.setSlideProp((sl) => {
    for (const id of ids) {
      sl.animations = sl.animations.filter((a) => a.target !== id);
      for (const a of p.anims) { const c = deepClone(a); c.id = uid('a'); c.target = id; if (c.trigger?.element === p.from) c.trigger.element = id; sl.animations.push(c); }
    }
  }, t('cmd.animPainter'));
  if (!p.sticky) { painter = null; document.body.classList.remove('anim-painter'); }
}

// ───────────── triggers ─────────────
export function triggerMenu(anchor) {
  const anims = currentAnims();
  if (!anims.length) { toast(t('anim.selectAnim'), { kind: 'warn' }); return; }
  const ids = anims.map((a) => a.id);
  const sl = store.slide;
  const shapes = [];
  walkElements(sl.elements, (e) => shapes.push(e));
  const media = shapes.filter((e) => e.type === 'media' && (e.bookmarks || []).length);
  const set = (trg) => updateAnims(t('anim.trigger'), ids, (a) => { if (trg) a.trigger = trg; else delete a.trigger; });
  const r = anchor.getBoundingClientRect();
  ContextMenu.show(r.left, r.bottom + 2, [
    { label: t('anim.trigNone'), icon: icon('animate'), checked: anims.every((a) => !a.trigger), action: () => set(null) },
    { label: t('anim.trigClick'), icon: icon('trigger'), submenu: shapes.filter((e) => !ids.some((id) => sl.animations.find((x) => x.id === id)?.target === e.id) || true).map((e) => ({ label: elLabel(e), icon: icon('shape'), checked: anims.every((a) => a.trigger?.kind === 'click' && a.trigger.element === e.id), action: () => set({ kind: 'click', element: e.id }) })) },
    { label: t('anim.trigBookmark'), icon: icon('bookmark'), disabled: !media.length, submenu: media.map((m) => ({ label: m?.name || t('el.media'), icon: icon('video'), submenu: m.bookmarks.map((b) => ({ label: `${b.name || 'Bookmark'} (${(b.time || 0).toFixed(1)} s)`, icon: icon('bookmark'), action: () => set({ kind: 'bookmark', element: m.id, bookmark: b.id }) })) })) },
  ]);
}
function triggerLabel(sl, trg) {
  if (!trg) return '';
  if (trg.kind === 'bookmark') {
    const m = findElement(sl, trg.element)?.el;
    const b = (m?.bookmarks || []).find((x) => x.id === trg.bookmark || x.name === trg.bookmark);
    return t('anim.trigOnBookmark', { name: b?.name || trg.bookmark, media: m?.name || t('el.media') });
  }
  return t('anim.trigOnClick', { name: targetName(sl, trg.element) });
}

// ───────────── Animate tab (inspector) ─────────────
export function animateTabParts() {
  initMotionPaths();
  const out = [];
  const els = store.selected();
  const add = section(t('cmd.addAnim'), 'animate');
  add.append(h('div', { class: 'fx-kinds' }, seg(KINDS.map((k) => ({ value: k, icon: KIND_ICON[k], title: t(`i.${k}`) })), galleryKind, (v) => { galleryKind = v; refresh(); }), h('span', { class: 'fx-kind-name', text: t(`i.${galleryKind}`) })));
  add.querySelector('h4').title = t('i.noAnims');   // hints go in tooltips, never as lines in the panel
  const cats = galleryKind === 'path' ? PATH_CATEGORIES : BUILD_CATEGORIES;
  const byCat = effectsByCategory(galleryKind);
  const mine = new Set(els.flatMap((e) => store.slide.animations.filter((a) => a.target === e.id && a.kind === galleryKind).map((a) => a.effect)));
  for (const c of cats) {
    const list = byCat[c] || [];
    if (!list.length) continue;
    const grid = h('div', { class: 'effect-grid fx-grid' });
    for (const fx of list) grid.appendChild(effectTile(galleryKind, fx, (k, id) => addAnimation(k, id), { on: mine.has(fx) }));
    add.append(h('div', { class: 'gallery-head', text: t(`cat.${c}`) }), grid);
  }
  // any other effects (e.g. the media package's 3D effects) under "More"
  const listed = new Set(Object.values(byCat).flat());
  const others = ANIM_EFFECTS[galleryKind].filter((x) => !listed.has(x));
  if (others.length) { const g = h('div', { class: 'effect-grid fx-grid' }); for (const fx of others) g.appendChild(effectTile(galleryKind, fx, (k, id) => addAnimation(k, id))); add.append(h('div', { class: 'gallery-head', text: t('cat.more') }), g); }
  if (galleryKind === 'path') add.append(h('div', { class: 'gallery-head', text: t('mp.custom') }), h('div', { class: 'ibtn-row' }, ...CUSTOM_PATH_TOOLS.map((tool) => ibtn(tool, t(`mp.${tool}`), () => drawPath(tool)))));
  add.append(h('div', { class: 'ibtn-row', style: 'margin-top:8px;flex-wrap:wrap' },
    // icon buttons, four a row (user rule, 2026-12-03): the name is the tooltip
    ibtn('effectOptions', '', () => effectOptionsDialog(), { title: t('cmd.effectOptions') }),
    ibtn('animPainter', '', () => startPainter(false), { title: t('cmd.animPainter'), cls: painter ? 'on' : '' }),
    ibtn('trigger', '', (ev) => triggerMenu(ev.currentTarget), { title: t('anim.trigger') }),
    ibtn('play', '', () => playFrom(null), { title: t('cmd.previewAnim') })));
  out.push(add);
  // the Animation Pane lives in the same tab, under the gallery
  out.push(...animPaneParts());
  out.push(transitionPanel());
  return out;
}
/** Animation Pane command: the merged Animation tab, scrolled to the pane. */
export async function showAnimationPane() {
  await ui.showInspector('animate');
  await new Promise((r) => setTimeout(r, 80));
  document.querySelector('#inspector .ap-section')?.scrollIntoView({ block: 'start' });
}

/** Start / duration / delay / repeat / option for the selected animations (Animate tab and pane). */
function timingSection(sel) {
  const a = sel[0];
  const ids = sel.map((x) => x.id);
  const A = (label, fn, key) => updateAnims(label, ids, fn, key);
  const title = sel.length > 1 ? t('anim.nSelected', { n: sel.length }) : `${t(`i.${a.kind === 'media' ? 'media' : a.kind}`)} · ${fxLabel(a.kind, a.effect)}`;
  const box = section(title, 'animate');
  if (sel.length === 1 && a.kind !== 'media') box.append(row(t('i.effect'), select((ANIM_EFFECTS[a.kind] || [a.effect]).map((f) => ({ value: f, label: fxLabel(a.kind, f) })), a.effect, (v) => A(t('i.effect'), (x) => { x.effect = v; const d = effectInfo(x.kind, v)?.def; x.direction = d || undefined; if (x.kind === 'path' && v !== 'custom') x.path = presetPath(v, 200, d); }))));
  const info = effectInfo(a.kind, a.effect);
  if (info?.opts) box.append(row(t('cmd.effectOptions'), select(info.opts.map((v) => ({ value: v, label: optLabel(v) })), a.direction || info.def, (v) => A(t('cmd.effectOptions'), (x) => { x.direction = v; if (x.kind === 'path' && x.effect !== 'custom') x.path = presetPath(x.effect, 200, v); }))));
  box.append(
    row(t('i.start'), select([{ value: 'click', label: t('i.startClick') }, { value: 'with', label: t('i.startWith') }, { value: 'after', label: t('i.startAfter') }], a.start, (v) => A(t('i.start'), (x) => { x.start = v; }))),
    row(t('i.duration'), numField(a.duration ?? 0.5, { min: 0.01, max: 59, step: 0.25, decimals: 2, unit: 's', onChange: (v) => A(t('i.duration'), (x) => { x.duration = v; }, 'an-dur') })),
    row(t('i.delay'), numField(a.delay || 0, { min: 0, max: 60, step: 0.25, decimals: 2, unit: 's', onChange: (v) => A(t('i.delay'), (x) => { x.delay = v; }, 'an-delay') })),
    row(t('i.repeat'), repeatSelect(a.repeat, (v) => A(t('i.repeat'), (x) => { x.repeat = v; }))),
  );
  if (a.kind === 'path' && sel.length === 1) box.append(h('div', { class: 'ibtn-row', style: 'margin-top:6px;flex-wrap:wrap' },
    ibtn('editPoints', t('mp.editPoints'), () => editPoints(a.id), { cls: motionPath.editing === a.id ? 'on' : '' }),
    ibtn('reversePath', t('mp.reverse'), () => reverseSelectedPath(a.id)),
    ibtn(a.pathLocked ? 'lock' : 'unlock', a.pathLocked ? t('mp.locked') : t('mp.unlocked'), () => toggleLock(a.id))));
  box.append(h('div', { class: 'ibtn-row', style: 'margin-top:6px' },
    ibtn('upload', '', () => moveAnims(ids, -1), { title: t('cmd.moveUp') }), ibtn('download', '', () => moveAnims(ids, 1), { title: t('cmd.moveDown') }),
    ibtn('effectOptions', '', () => effectOptionsDialog(ids), { title: t('cmd.effectOptions') }),
    ibtn('trash', '', () => removeAnims(ids), { title: t('i.remove'), cls: 'danger' })));
  return box;
}
function repeatSelect(v, onChange) {
  const opts = [{ value: '1', label: t('anim.repNone') }, ...[2, 3, 4, 5, 10].map((n) => ({ value: String(n), label: String(n) })), { value: 'click', label: t('anim.repClick') }, { value: 'slide', label: t('anim.repSlide') }];
  return select(opts, typeof v === 'string' ? v : String(v || 1), (x) => onChange(x === 'click' || x === 'slide' ? x : Number(x)));
}

// ───────────── Animation Pane ─────────────
export function animPaneParts() {
  initMotionPaths();
  const sl = store.slide;
  const anims = sl.animations || [];
  for (const id of [...paneSel]) if (!anims.some((a) => a.id === id)) paneSel.delete(id);
  const sel = anims.filter((a) => paneSel.has(a.id));
  const ids = sel.map((a) => a.id);
  const out = [];
  const bar = h('div', { class: 'ap-toolbar ibtn-row' },
    ibtn('play', '', () => playFrom(sel[0]?.id || null), { title: sel.length ? t('anim.playFrom') : t('anim.playAll') }),
    ibtn('upload', '', () => moveAnims(ids, -1), { title: t('cmd.moveUp') }),
    ibtn('download', '', () => moveAnims(ids, 1), { title: t('cmd.moveDown') }),
    ibtn('effectOptions', '', () => effectOptionsDialog(ids), { title: t('cmd.effectOptions') }),
    ibtn('trigger', '', (ev) => triggerMenu(ev.currentTarget), { title: t('anim.trigger') }),
    ibtn('zoomOut', '', () => { pxPerSec = Math.max(10, pxPerSec / 1.5); refresh(); }, { title: t('anim.tlZoomOut') }),
    ibtn('zoomIn', '', () => { pxPerSec = Math.min(160, pxPerSec * 1.5); refresh(); }, { title: t('anim.tlZoomIn') }),
    ibtn('trash', '', () => removeAnims(ids), { title: t('i.remove'), cls: 'danger' }));
  const sec = section(t('cmd.animPane'), 'animPane', bar, anims.length ? animList(sl, anims) : null);
  sec.querySelector('h4').title = t('i.noAnims');
  sec.classList.add('ap-section');
  out.push(sec);
  if (sel.length) out.push(timingSection(sel));
  return out;
}
/** The slide's animations: main sequence and trigger sequences, with timeline bars. */
function animList(sl, anims) {
  const list = h('div', { class: 'anim-list ap-list' });
  // main sequence, then each trigger's sequence
  const groups = [{ key: 'main', title: t('anim.mainSeq'), items: anims.filter((a) => !a.trigger) }];
  const trig = new Map();
  for (const a of anims.filter((x) => x.trigger)) { const k = JSON.stringify(a.trigger); if (!trig.has(k)) trig.set(k, []); trig.get(k).push(a); }
  for (const [k, items] of trig) groups.push({ key: k, title: triggerLabel(sl, JSON.parse(k)), items });
  const flatOrder = anims.map((a) => a.id);
  for (const g of groups) {
    if (!g.items.length) continue;
    list.appendChild(h('div', { class: 'ap-group', html: `${icon(g.key === 'main' ? 'animate' : 'trigger')}<span>${escapeHtml(g.title)}</span>` }));
    // click groups → timeline
    const clicks = [];
    for (const a of g.items) { if (!clicks.length || a.start === 'click') clicks.push([]); clicks.at(-1).push(a); }
    let n = 0;
    for (const cg of clicks) {
      const tl = stepTimeline(cg.map((a) => ({ ...a, _el: findElement(sl, a.target)?.el })), (a) => animDuration(a, Math.max(1, a._el ? animUnits(a, a._el) : 1)));
      if (cg[0].start === 'click') n++;
      cg.forEach((a, i) => list.appendChild(paneRow(sl, a, tl[i], i === 0 && a.start === 'click' ? n : '', flatOrder)));
    }
  }
  return list;
}
function paneRow(sl, a, tl, num, flatOrder) {
  const startIc = a.start === 'click' ? 'mouse' : a.start === 'after' ? 'clock' : 'startWith';
  const it = h('div', { class: `anim-item ap-row${paneSel.has(a.id) ? ' on' : ''}`, draggable: 'true', 'data-id': a.id, title: `${fxLabel(a.kind, a.effect)} · ${targetName(sl, a.target)}` });
  it.innerHTML = `<span class="an-n">${num}</span><span class="an-start">${icon(startIc)}</span><span class="an-k ${a.kind}"></span><span class="an-name">${escapeHtml(`${fxLabel(a.kind, a.effect)} · ${targetName(sl, a.target)}`)}</span>`;
  const track = h('span', { class: 'an-track' });
  const barEl = h('span', { class: `an-bar ${a.kind}`, title: `${t('i.delay')} ${(+(a.delay || 0)).toFixed(2)} s · ${t('i.duration')} ${(+(a.duration ?? 0.5)).toFixed(2)} s` });
  barEl.style.left = `${Math.round(tl.begin * pxPerSec)}px`;
  barEl.style.width = `${Math.max(4, Math.round((tl.end - tl.begin) * pxPerSec))}px`;
  const grip = h('span', { class: 'an-grip' });
  barEl.appendChild(grip);
  track.appendChild(barEl);
  const menuBtn = h('button', { type: 'button', class: 'an-menu', title: t('anim.menu'), html: icon('caret') });
  menuBtn.addEventListener('mousedown', (ev) => ev.preventDefault());
  it.append(track, menuBtn);
  // select (Ctrl toggles, Shift extends)
  it.addEventListener('click', (ev) => {
    if (ev.target.closest('.an-menu, .an-bar')) return;
    // the row is re-rendered by the first click, so a double click is detected by hand
    const now = performance.now();
    if (lastRowClick.id === a.id && now - lastRowClick.t < 450 && !ev.ctrlKey && !ev.shiftKey) { lastRowClick = { id: null, t: 0 }; effectOptionsDialog([a.id]); return; }
    lastRowClick = { id: a.id, t: now };
    if (ev.ctrlKey || ev.metaKey) { if (paneSel.has(a.id)) paneSel.delete(a.id); else paneSel.add(a.id); }
    else if (ev.shiftKey && lastClicked) { const i0 = flatOrder.indexOf(lastClicked), i1 = flatOrder.indexOf(a.id); for (let i = Math.min(i0, i1); i <= Math.max(i0, i1); i++) paneSel.add(flatOrder[i]); }
    else { paneSel.clear(); paneSel.add(a.id); }
    lastClicked = a.id;
    const targets = [...new Set(sl.animations.filter((x) => paneSel.has(x.id)).map((x) => x.target))];
    store.select(targets);
    refresh();
  });
  it.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); if (!paneSel.has(a.id)) { paneSel.clear(); paneSel.add(a.id); } rowMenu(ev.clientX, ev.clientY); });
  menuBtn.addEventListener('click', (ev) => { ev.stopPropagation(); if (!paneSel.has(a.id)) { paneSel.clear(); paneSel.add(a.id); } const r = menuBtn.getBoundingClientRect(); rowMenu(r.left, r.bottom + 2); });
  // drag reorder (the whole selection moves)
  it.addEventListener('dragstart', (ev) => { if (!paneSel.has(a.id)) { paneSel.clear(); paneSel.add(a.id); } ev.dataTransfer.setData('text/x-msm-anims', JSON.stringify([...paneSel])); ev.dataTransfer.effectAllowed = 'move'; });
  it.addEventListener('dragover', (ev) => { if (![...ev.dataTransfer.types].includes('text/x-msm-anims')) return; ev.preventDefault(); const r = it.getBoundingClientRect(); it.classList.toggle('drag-over', ev.clientY < r.top + r.height / 2); it.classList.toggle('drag-under', ev.clientY >= r.top + r.height / 2); });
  it.addEventListener('dragleave', () => it.classList.remove('drag-over', 'drag-under'));
  it.addEventListener('drop', (ev) => {
    ev.preventDefault();
    const below = it.classList.contains('drag-under');
    it.classList.remove('drag-over', 'drag-under');
    let moving;
    try { moving = JSON.parse(ev.dataTransfer.getData('text/x-msm-anims')); } catch { return; }
    reorder(moving, a.id, below);
  });
  // timeline bar: drag to change the delay, drag the right edge for the duration
  barEl.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation(); ev.preventDefault();
    const x0 = ev.clientX, d0 = a.delay || 0, du0 = a.duration ?? 0.5;
    const edge = ev.target === grip;
    const mv = (m) => {
      const ds = (m.clientX - x0) / pxPerSec;
      if (edge) updateAnims(t('i.duration'), [a.id], (x) => { x.duration = Math.max(0.05, Math.round((du0 + ds) * 20) / 20); }, `bar-${a.id}`);
      else updateAnims(t('i.delay'), [a.id], (x) => { x.delay = Math.max(0, Math.round((d0 + ds) * 20) / 20); }, `bar-${a.id}`);
    };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
  return it;
}
/** Move the animations `ids` before / after `anchorId`. */
export function reorder(ids, anchorId, after = false) {
  if (ids.includes(anchorId)) return;
  ops.setSlideProp((sl) => {
    const moving = sl.animations.filter((x) => ids.includes(x.id));
    const rest = sl.animations.filter((x) => !ids.includes(x.id));
    let at = rest.findIndex((x) => x.id === anchorId);
    if (at < 0) return;
    if (after) at++;
    rest.splice(at, 0, ...moving);
    sl.animations = rest;
  }, t('i.order'));
  refreshSoon();
}
function rowMenu(x, y) {
  const ids = [...paneSel];
  const anims = store.slide.animations.filter((a) => ids.includes(a.id));
  const st = (v) => () => updateAnims(t('i.start'), ids, (a) => { a.start = v; });
  ContextMenu.show(x, y, [
    { label: t('i.startClick'), icon: icon('mouse'), checked: anims.every((a) => a.start === 'click'), action: st('click') },
    { label: t('i.startWith'), icon: icon('startWith'), checked: anims.every((a) => a.start === 'with'), action: st('with') },
    { label: t('i.startAfter'), icon: icon('clock'), checked: anims.every((a) => a.start === 'after'), action: st('after') },
    { separator: true },
    { label: t('cmd.effectOptions'), icon: icon('effectOptions'), action: () => effectOptionsDialog(ids) },
    { label: t('anim.timing'), icon: icon('clock'), action: () => effectOptionsDialog(ids, 'timing') },
    { label: t('anim.playFrom'), icon: icon('play'), action: () => playFrom(ids[0]) },
    { separator: true },
    { label: t('i.remove'), icon: icon('trash'), danger: true, action: () => removeAnims(ids) },
  ]);
}

// ───────────── Effect Options dialog ─────────────
export function effectOptionsDialog(idsIn, startTab = 'effect') {
  const sl = store.slide;
  const ids = idsIn?.length ? idsIn : currentAnims().map((a) => a.id);
  const anims = sl.animations.filter((a) => ids.includes(a.id));
  if (!anims.length) { toast(t('anim.selectAnim'), { kind: 'warn' }); return; }
  const a0 = anims[0];
  const st = deepClone(a0);
  const el = findElement(sl, a0.target)?.el;
  const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
  const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
  // ── Effect ──
  const info = effectInfo(st.kind, st.effect);
  const soundOpts = [{ value: '', label: t('anim.noSound') }, { value: 'stop', label: t('anim.stopSound') }, ...SOUNDS.map((s) => ({ value: `b:${s}`, label: t(`snd.${s}`) })),
    ...Object.entries(store.doc.media || {}).filter(([, m]) => /^audio\//.test(m.mime)).map(([id, m]) => ({ value: `m:${id}`, label: `♪ ${m.name || id}` }))];
  const soundVal = !st.sound ? '' : st.sound.name === 'stop' ? 'stop' : st.sound.media ? `m:${st.sound.media}` : `b:${st.sound.name}`;
  const parseSound = (v) => (!v ? null : v === 'stop' ? { name: 'stop' } : v.startsWith('m:') ? { media: v.slice(2) } : { name: v.slice(2) });
  const afterVal = !st.after ? 'none' : st.after.kind;
  const effectPage = form(
    info?.opts ? frow(t('cmd.effectOptions'), select(info.opts.map((v) => ({ value: v, label: optLabel(v) })), st.direction || info.def, (v) => { st.direction = v; })) : null,
    info?.param === 'color' ? frow(t('i.color'), colorButton(st.color || '#e53935', (v) => { st.color = v || '#e53935'; }, { allowNone: false })) : null,
    info?.param === 'size' ? frow(t('anim.size'), numField(st.amount ?? 150, { min: 10, max: 1000, unit: '%', onChange: (v) => { st.amount = v; } })) : null,
    info?.param === 'angle' ? frow(t('anim.amount'), numField(st.amount ?? (st.effect === 'spin' ? 360 : 120), { min: 0, max: 3600, step: 15, unit: '°', onChange: (v) => { st.amount = v; } })) : null,
    info?.param === 'percent' ? frow(t('anim.amount'), numField(st.amount ?? 50, { min: 0, max: 100, unit: '%', onChange: (v) => { st.amount = v; } })) : null,
    st.kind === 'path' ? frow('', check(t('mp.alignToPath'), st.alignToPath, (v) => { st.alignToPath = v; })) : null,
    st.kind === 'path' ? frow(t('mp.pathMode'), select([{ value: 'u', label: t('mp.unlocked') }, { value: 'l', label: t('mp.locked') }], st.pathLocked ? 'l' : 'u', (v) => { st.pathLocked = v === 'l'; })) : null,
    frow(t('anim.smoothStart'), numField(st.smoothStart || 0, { min: 0, max: 30, step: 0.1, decimals: 2, unit: 's', onChange: (v) => { st.smoothStart = v; } })),
    frow(t('anim.smoothEnd'), numField(st.smoothEnd || 0, { min: 0, max: 30, step: 0.1, decimals: 2, unit: 's', onChange: (v) => { st.smoothEnd = v; } })),
    frow(t('anim.bounceEnd'), numField(st.bounceEnd || 0, { min: 0, max: 30, step: 0.1, decimals: 2, unit: 's', onChange: (v) => { st.bounceEnd = v; } })),
    h('div', { class: 'gallery-head', text: t('anim.enhancements') }),
    frow(t('anim.sound'), select(soundOpts, soundVal, (v) => { st.sound = parseSound(v); }), ibtn('play', '', () => playSound(st.sound, (id) => store.mediaUrl(id)), { title: t('cmd.previewAnim') })),
    frow(t('anim.after'), select([{ value: 'none', label: t('anim.afterNone') }, { value: 'dim', label: t('anim.afterDim') }, { value: 'hide', label: t('anim.afterHide') }, { value: 'hideOnClick', label: t('anim.afterHideClick') }], afterVal, (v) => { st.after = v === 'none' ? null : { kind: v, ...(v === 'dim' ? { color: st.after?.color || '#888888' } : {}) }; })),
    frow(t('anim.dimColor'), colorButton(st.after?.color || '#888888', (v) => { st.after = { kind: 'dim', color: v || '#888888' }; }, { allowNone: false })),
    el?.text ? frow(t('anim.animateText'), select([{ value: 'all', label: t('anim.textAll') }, { value: 'word', label: t('anim.textWord') }, { value: 'letter', label: t('anim.textLetter') }], st.textBy || 'all', (v) => { st.textBy = v; })) : null,
    el?.text ? frow(t('anim.textDelay'), numField(st.textDelay ?? 10, { min: 0, max: 100, unit: '%', onChange: (v) => { st.textDelay = v; } })) : null,
  );
  // ── Timing ──
  const shapes = [];
  walkElements(sl.elements, (e) => shapes.push(e));
  const media = shapes.filter((e) => e.type === 'media' && (e.bookmarks || []).length);
  const trigKind = st.trigger?.kind || 'seq';
  const trigShape = select(shapes.map((e) => ({ value: e.id, label: elLabel(e) })), st.trigger?.kind === 'click' ? st.trigger.element : shapes[0]?.id || '', (v) => { if (st.trigger?.kind === 'click') st.trigger.element = v; });
  const bmOpts = media.flatMap((m) => m.bookmarks.map((b) => ({ value: `${m.id}|${b.id}`, label: `${m?.name || t('el.media')} · ${b.name || b.id}` })));
  const trigBm = select(bmOpts.length ? bmOpts : [{ value: '', label: t('anim.noBookmarks') }], st.trigger?.kind === 'bookmark' ? `${st.trigger.element}|${st.trigger.bookmark}` : bmOpts[0]?.value || '', (v) => { if (st.trigger?.kind === 'bookmark' && v) { const [e, b] = v.split('|'); st.trigger.element = e; st.trigger.bookmark = b; } });
  const durPresets = [[0.5, 'durVeryFast'], [1, 'durFast'], [2, 'durMedium'], [3, 'durSlow'], [5, 'durVerySlow']];
  const durField = numField(st.duration ?? 0.5, { min: 0.01, max: 59, step: 0.25, decimals: 2, unit: 's', onChange: (v) => { st.duration = v; } });
  const timingPage = form(
    frow(t('i.start'), select([{ value: 'click', label: t('i.startClick') }, { value: 'with', label: t('i.startWith') }, { value: 'after', label: t('i.startAfter') }], st.start, (v) => { st.start = v; })),
    frow(t('i.delay'), numField(st.delay || 0, { min: 0, max: 60, step: 0.25, decimals: 2, unit: 's', onChange: (v) => { st.delay = v; } })),
    frow(t('i.duration'), durField, select([{ value: '', label: '…' }, ...durPresets.map(([v, k]) => ({ value: String(v), label: `${v} s (${t(`anim.${k}`)})` }))], '', (v) => { if (v) { st.duration = Number(v); durField.input.value = v; } })),
    frow(t('i.repeat'), repeatSelect(st.repeat, (v) => { st.repeat = v; })),
    frow('', check(t('anim.rewind'), st.rewind, (v) => { st.rewind = v; })),
    h('div', { class: 'gallery-head', text: t('anim.triggers') }),
    frow('', radio('trig', 'seq', trigKind, t('anim.trigSeq'), () => { delete st.trigger; })),
    frow('', radio('trig', 'click', trigKind, t('anim.trigClickOf'), () => { st.trigger = { kind: 'click', element: trigShape.value }; }), trigShape),
    frow('', radio('trig', 'bookmark', trigKind, t('anim.trigBookmarkOf'), () => { const [e, b] = (trigBm.value || '|').split('|'); st.trigger = { kind: 'bookmark', element: e, bookmark: b }; }), trigBm),
  );
  // ── Text Animation ──
  const textPage = el?.text ? form(
    frow(t('anim.groupText'), select([{ value: '0', label: t('anim.asOne') }, { value: '-1', label: t('anim.allParas') }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: t('anim.byLevel', { n }) }))], String(st.textLevel ?? (st.byParagraph ? 1 : 0)), (v) => { st.textLevel = Number(v); st.byParagraph = Number(v) !== 0; })),
    frow(t('anim.autoAfter'), numField(st.textAutoAfter ?? 0, { min: 0, max: 60, step: 0.5, decimals: 1, unit: 's', onChange: (v) => { st.textAutoAfter = v; } }), check(t('anim.autoOn'), st.textAutoAfter != null && st.textAutoAfter !== '', (v) => { st.textAutoAfter = v ? (st.textAutoAfter || 0) : null; })),
    frow('', check(t('anim.withShape'), st.withShape !== false, (v) => { st.withShape = v; })),
    frow('', check(t('anim.reverse'), st.reverseOrder, (v) => { st.reverseOrder = v; })),
  ) : null;
  // ── Chart Animation ──
  const chartPage = el?.type === 'chart' ? form(
    frow(t('anim.groupChart'), select(['one', 'series', 'category', 'seriesElement', 'categoryElement'].map((v) => ({ value: v, label: t(`anim.chart.${v}`) })), st.chartBy || 'one', (v) => { st.chartBy = v; })),
    frow('', check(t('anim.chartBg'), st.chartBackground !== false, (v) => { st.chartBackground = v; })),
  ) : null;
  const pages = [['effect', 'effectOptions', 'anim.tabEffect', effectPage], ['timing', 'clock', 'anim.tabTiming', timingPage], ['text', 'text', 'anim.tabText', textPage], ['chart', 'chart', 'anim.tabChart', chartPage]].filter((p) => p[3]);
  const tabs = h('div', { class: 'dlg-tabs', role: 'tablist' });
  const host = h('div', { class: 'eo-page' });
  for (const [id, ic, label, page] of pages) {
    const b = h('button', { type: 'button', class: `dlg-tab${id === startTab ? ' active' : ''}`, role: 'tab', 'data-tab': id, html: `${icon(ic)}<span>${escapeHtml(t(label))}</span>` });
    b.addEventListener('click', () => { tabs.querySelectorAll('.dlg-tab').forEach((x) => x.classList.toggle('active', x === b)); host.replaceChildren(page); });
    tabs.appendChild(b);
  }
  host.appendChild((pages.find((p) => p[0] === startTab) || pages[0])[3]);
  const title = `${fxLabel(a0.kind, a0.effect)}${anims.length > 1 ? ` (${anims.length})` : ''}`;
  openDialog({ id: 'effectoptions', title, icon: 'effectOptions', size: 'm', className: 'eo-dialog', body: h('div', {}, tabs, host), buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => {
      const keys = ['direction', 'color', 'amount', 'alignToPath', 'smoothStart', 'smoothEnd', 'bounceEnd', 'sound', 'after', 'textBy', 'textDelay', 'start', 'delay', 'duration', 'repeat', 'rewind', 'trigger', 'textLevel', 'byParagraph', 'textAutoAfter', 'withShape', 'reverseOrder', 'chartBy', 'chartBackground'];
      updateAnims(t('cmd.effectOptions'), ids, (a) => {
        for (const k of keys) { if (st[k] === undefined || st[k] === null) delete a[k]; else a[k] = deepClone(st[k]); }
        if (a.kind === 'path' && !!st.pathLocked !== !!a.pathLocked) {
          const f = findElement(sl, a.target)?.el;
          if (f) { const c = { x: f.x + f.w / 2, y: f.y + f.h / 2 }; const s0 = a.pathLocked && a.pathOrigin ? a.pathOrigin : { x: c.x + (a.pathStart?.x || 0), y: c.y + (a.pathStart?.y || 0) }; a.pathLocked = !!st.pathLocked; if (a.pathLocked) a.pathOrigin = s0; else a.pathStart = { x: s0.x - c.x, y: s0.y - c.y }; }
        }
        if (a.kind === 'path' && a.effect !== 'custom' && st.direction && st.direction !== a0.direction) a.path = presetPath(a.effect, 200, st.direction);
      });
    } },
  ] });
}
function radio(name, value, cur, label, onPick) {
  const inp = h('input', { type: 'radio', name: `eo-${name}`, value });
  inp.checked = value === cur;
  inp.addEventListener('change', () => { if (inp.checked) onPick(); });
  return h('label', { class: 'dlg-check', style: 'display:flex;gap:6px;align-items:center;font-size:12px;cursor:pointer' }, inp, label);
}

/** "More Entrance Effects…" etc.: every effect of a kind by category, with previews. */
export function moreEffectsDialog(kind = galleryKind) {
  const st = { pick: null };
  const body = h('div', { class: 'fx-more' });
  const cats = kind === 'path' ? PATH_CATEGORIES : BUILD_CATEGORIES;
  const byCat = effectsByCategory(kind);
  let ctx = null;
  for (const c of cats) {
    if (!(byCat[c] || []).length) continue;
    const g = h('div', { class: 'effect-grid fx-grid' });
    for (const fx of byCat[c]) g.appendChild(effectTile(kind, fx, (k, id) => { st.pick = id; for (const n of body.querySelectorAll('.fx-tile')) n.classList.toggle('on', n.dataset.fx === id); }));
    body.append(h('div', { class: 'gallery-head', text: t(`cat.${c}`) }), g);
  }
  ctx = openDialog({ id: 'moreeffects', title: t(`anim.more.${kind}`), icon: KIND_ICON[kind], size: 'l', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => { if (st.pick) addAnimation(kind, st.pick); } },
  ] });
  return ctx;
}

// ───────────── Transitions ─────────────
export function transitionPanel() {
  const s = store.slide;
  const tr = s.transition;
  const targets = store.slideSelection.length ? store.slideSelection : [s.id];
  const T = (label, fn, key) => ops.setSlideProp((x) => fn(x.transition), label, targets);
  const curCat = transitionInfo(tr.effect)?.category || 'subtle';
  const cat = trCategory || curCat;
  const out = section(t('i.transition'), 'transition');
  out.append(seg(TRANSITION_CATEGORIES.map((c) => ({ value: c, label: t(`trcat.${c}`) })), cat, (v) => { trCategory = v; refresh(); }));
  const grid = h('div', { class: 'trans-grid' });
  const list = TRANSITIONS.filter((id) => transitionInfo(id).category === cat || (id === 'none' && cat !== 'subtle'));
  if (cat !== 'subtle') list.unshift(list.splice(list.indexOf('none'), 1)[0]);
  for (const fx of list) grid.appendChild(transitionTile(fx, (id) => T(t('i.transition'), (x) => { x.effect = id; const d = transitionInfo(id)?.def; if (d) x.direction = d; else delete x.direction; }), { on: tr.effect === fx }));
  out.append(grid);
  const info = transitionInfo(tr.effect);
  if (tr.effect !== 'none') {
    if (info?.opts) out.append(row(t('cmd.effectOptions'), select(info.opts.map((v) => ({ value: v, label: optLabel(v) })), tr.direction || info.def, (v) => T(t('cmd.effectOptions'), (x) => { x.direction = v; }))));
    out.append(...dfTransitionRows(tr, T, row));   // package designfile: Fade Through Color's colour
    out.append(row(t('i.duration'), numField(tr.duration, { min: 0.01, max: 59, step: 0.25, decimals: 2, unit: 's', onChange: (v) => T(t('i.duration'), (x) => { x.duration = v; }) })));
  }
  const soundOpts = [{ value: '', label: t('anim.noSound') }, { value: 'stop', label: t('anim.stopSound') }, ...SOUNDS.map((x) => ({ value: `b:${x}`, label: t(`snd.${x}`) })), ...Object.entries(store.doc.media || {}).filter(([, m]) => /^audio\//.test(m.mime)).map(([id, m]) => ({ value: `m:${id}`, label: `♪ ${m.name || id}` }))];
  const sv = !tr.sound ? '' : tr.sound.name === 'stop' ? 'stop' : tr.sound.media ? `m:${tr.sound.media}` : `b:${tr.sound.name}`;
  out.append(row(t('anim.sound'), select(soundOpts, sv, (v) => T(t('anim.sound'), (x) => { x.sound = !v ? null : v === 'stop' ? { name: 'stop' } : v.startsWith('m:') ? { media: v.slice(2) } : { name: v.slice(2) }; })), ibtn('play', '', () => playSound(tr.sound, (id) => store.mediaUrl(id)), { title: t('cmd.previewAnim') })));
  if (tr.sound && tr.sound.name !== 'stop') out.append(row('', check(t('anim.loopSound'), tr.loopSound, (v) => T(t('anim.sound'), (x) => { x.loopSound = v; }))));
  out.append(
    row(t('i.advance'), check(t('i.onClick'), tr.advance.onClick !== false, (v) => T(t('i.advance'), (x) => { x.advance.onClick = v; }))),
    row('', check(t('i.advAfter'), tr.advance.after != null, (v) => T(t('i.advance'), (x) => { x.advance.after = v ? 5 : null; })), tr.advance.after != null ? numField(tr.advance.after, { min: 0, max: 3600, step: 0.5, decimals: 2, unit: 's', width: 110, onChange: (v) => T(t('i.advance'), (x) => { x.advance.after = v; }) }) : null),
    h('div', { class: 'ibtn-row', style: 'margin-top:6px;flex-wrap:wrap' },
      ibtn('check', t('cmd.applyTransAll'), () => store.change(t('cmd.applyTransAll'), (d) => { for (const x of d.slides) x.transition = deepClone(s.transition); })),
      ibtn('play', t('cmd.previewAnim'), () => import('../show/launch.js').then((m) => m.startShow({ from: store.slideIndex, single: true, previewTransition: true }))),
      ibtn('transition', t('cmd.moreTransitions'), () => moreTransitionsDialog())),
  );
  return out;
}
/** Every transition by category, with live previews. */
export function moreTransitionsDialog() {
  const body = h('div', { class: 'fx-more' });
  const s = store.slide;
  const targets = store.slideSelection.length ? store.slideSelection : [s.id];
  let pick = s.transition.effect;
  for (const c of TRANSITION_CATEGORIES) {
    const g = h('div', { class: 'trans-grid tr-more' });
    for (const id of TRANSITIONS.filter((x) => transitionInfo(x).category === c)) g.appendChild(transitionTile(id, (v) => { pick = v; for (const n of body.querySelectorAll('.tr-tile')) n.classList.toggle('on', n.dataset.fx === v); }, { on: id === pick }));
    body.append(h('div', { class: 'gallery-head', text: t(`trcat.${c}`) }), g);
  }
  openDialog({ id: 'moretransitions', title: t('cmd.moreTransitions'), icon: 'transition', size: 'l', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.ok'), primary: true, action: () => ops.setSlideProp((x) => { x.transition.effect = pick; const d = transitionInfo(pick)?.def; if (d) x.transition.direction = d; }, t('i.transition'), targets) },
  ] });
}

let wired = false;
export function initAnimEditor() {
  if (wired) return;
  wired = true;
  initMotionPaths();
  store.on('selection', () => { if (painter) setTimeout(applyPainter, 0); });
  store.on('slide', () => { paneSel.clear(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && painter) { painter = null; document.body.classList.remove('anim-painter'); } });
  void getLang; void canvas;
}
