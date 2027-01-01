// Transitions and animations in the editor: the galleries (each tile is drawn by the effect itself), the
// options of one animation, the animation pane with its time line, motion paths drawn on the slide, previews.
import { catalogue, effectOf, emphasisAt, entranceAt, maskPath, pathAt, transitionOf } from './effects.js';
import { drawTransition, settle } from './transitions.js';
import { transit } from './stageplay.js';
import { SlidePlayer, slidePlan } from './player.js';
import { slideHtml, fitText, plainText, prepareShapes } from './render.js';
import { behind } from './look.js';
import { wireMedia } from './media.js';
import { SoundBox, soundNames, soundUrl } from './sounds.js';
import { section, row, num, select, color, toggle, seg, actions, empty } from '../office/panel.js';
import { showMenu } from '../ui/menu.js';
import { escapeHtml, pointerDrag } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { pickedParas } from './animparas.js';
import { fontNames } from '../office/common.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clone = (v) => JSON.parse(JSON.stringify(v));
const GROUPS = { transition: ['subtle', 'exciting', 'dynamic'], anim: ['basic', 'subtle', 'moderate', 'exciting'], path: ['basic', 'shapes', 'curves', 'special'] };
/** The ways of drawing a path of one's own and their icons. */
const DRAW_MODES = [['lines', 'slLine'], ['curve', 'slPathCurve'], ['free', 'slDrawPath'], ['scribble', 'slPathScribble']];
/** Points as a smooth SVG path (Catmull-Rom through every point, written as cubic Béziers). */
export function smoothPath(points, r = (v) => v) {
  if (!points.length) return 'M0 0';
  const p = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  let d = `M${r(points[0][0])} ${r(points[0][1])}`;
  if (points.length === 2) return `${d} L${r(points[1][0])} ${r(points[1][1])}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [a, b, c, n] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    d += ` C${r(b[0] + (c[0] - a[0]) / 6)} ${r(b[1] + (c[1] - a[1]) / 6)} ${r(c[0] - (n[0] - b[0]) / 6)} ${r(c[1] - (n[1] - b[1]) / 6)} ${r(c[0])} ${r(c[1])}`;
  }
  return d;
}
const KIND_ICONS = { entrance: 'slAnimIn', emphasis: 'slAnimStress', exit: 'slAnimOut', path: 'slMotionPath', media: 'slVideo' };
const TINT = { entrance: '#2e9d5b', emphasis: '#d99a16', exit: '#d0453b', path: '#2f6fd6', media: '#7a5cc7' };
const REPEATS = ['1', '2', '3', '4', '5', '10', 'click', 'slide'];
// (A 3D model comes in by "arrive" and goes by "leave".)
const list = (kind) => { const c = catalogue(); return kind === 'emphasis' ? c.emphasis : kind === 'path' ? c.paths : kind === 'transition' ? c.transitions : kind === 'media' ? [{ id: 'play', g: 'basic' }, { id: 'pause', g: 'basic' }, { id: 'stop', g: 'basic' }] : c.entrance.filter((x) => x.id !== (kind === 'exit' ? 'arrive' : 'leave')); };
/** An effect's name. */
export const effectName = (kind, id) => t(kind === 'transition' ? `slide.tr.${id}` : kind === 'path' ? `slide.path.${id}` : kind === 'media' ? `slide.media.${id}` : `slide.fx.${id}`, null, id);
const kindOf = (a) => (a.effect === 'path' ? 'path' : a.kind ?? 'entrance');
const ownName = (a) => (kindOf(a) === 'path' ? (a.option && effectOf('path', a.option) ? effectName('path', a.option) : t('slide.path.custom')) : effectName(kindOf(a), a.effect));

// ───────────────────────── tiles

const TILES = new Map();
const sample = (letter, back, ink, w, h) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = back; g.fillRect(0, 0, w, h);
  g.fillStyle = ink; g.font = `700 ${h * 0.62}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(letter, w / 2, h / 2 + 1);
  return c;
};
const star = (cx, cy, r) => { let d = ''; for (let i = 0; i < 10; i += 1) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const k = i % 2 ? r * 0.45 : r; d += `${i ? 'L' : 'M'}${cx + Math.cos(a) * k} ${cy + Math.sin(a) * k}`; } return new Path2D(`${d}Z`); };
/** A small picture of an effect half way through, drawn by the effect itself. */
function tilePicture(kind, id) {
  const key = `${kind}:${id}`;
  if (TILES.has(key)) return TILES.get(key);
  const [w, h] = [88, 56];
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const fx = kind === 'transition' ? transitionOf(id) : effectOf(kind, id);
  try {
    if (kind === 'transition') {
      const a = sample('A', '#c9d1dc', '#5b6778', w, h); const b = sample('B', '#2f6fd6', '#ffffff', w, h);
      if (id === 'none') { g.drawImage(b, 0, 0); } else if (id === 'morph') {
        g.fillStyle = '#eef2f8'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#2f6fd655'; g.fillRect(8, 30, 18, 18); g.fillStyle = '#2f6fd699'; g.fillRect(27, 19, 22, 22); g.fillStyle = '#2f6fd6'; g.fillRect(50, 8, 30, 30);
      } else drawTransition(g, a, b, ['flash', 'cut'].includes(id) ? 0.6 : 0.45, w, h, settle({ type: id }, 5));
    } else if (kind === 'path') {
      const pts = Array.from({ length: 61 }, (_, i) => pathAt(fx.path, i / 60));
      const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const k = Math.min((w - 18) / Math.max(1, x1 - x0), (h - 18) / Math.max(1, y1 - y0));
      const at = ([x, y]) => [w / 2 + (x - (x0 + x1) / 2) * k, h / 2 + (y - (y0 + y1) / 2) * k];
      g.strokeStyle = TINT.path; g.lineWidth = 3; g.lineJoin = 'round'; g.setLineDash([6, 4]); g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...at(p))); g.stroke();
      const [sx, sy] = at(pts[0]); g.fillStyle = '#2e9d5b'; g.beginPath(); g.arc(sx, sy, 5, 0, 7); g.fill();
    } else if (kind === 'media') {
      g.fillStyle = TINT.media;
      if (id === 'play') g.fill(new Path2D('M34 14L62 28L34 42Z')); else if (id === 'pause') { g.fillRect(32, 14, 9, 28); g.fillRect(48, 14, 9, 28); } else g.fillRect(31, 15, 26, 26);
    } else {
      const tint = TINT[kind]; const box = { x: 26, y: 10, w: 36, h: 36 };
      const r = 19; const [cx, cy] = [44, 29];
      const once = (p, alpha) => {
        const s = kind === 'emphasis' ? emphasisAt({ effect: id }, p) : entranceAt({ effect: id }, p, box, w, h);
        g.save();
        g.globalAlpha = Math.max(0, Math.min(1, s.opacity)) * alpha;
        if (s.filter) g.filter = s.filter;
        g.translate(cx + Math.max(-30, Math.min(30, s.dx)), cy + Math.max(-18, Math.min(18, s.dy || (s.dyPart ?? 0) * h)));
        g.rotate((s.rot * Math.PI) / 180); g.scale(s.sx || 0.06, s.sy || 0.06); g.translate(-cx, -cy);
        if (s.clip && s.clip.name !== 'shift') { const d = maskPath(s.clip.name, s.clip.t, box.w + 4, box.h + 4, s.clip.option); g.translate(box.x - 2, box.y - 2); g.clip(new Path2D(d || 'M0 0')); g.translate(2 - box.x, 2 - box.y); }
        g.fillStyle = s.look ? '#2f6fd6' : tint; g.fill(star(cx, cy, r));
        if (s.look) { g.strokeStyle = tint; g.lineWidth = 3; g.stroke(star(cx, cy, r)); }
        g.restore();
      };
      const moves = fx && (fx.x || fx.y || fx.w || fx.h || fx.r || fx.s || fx.turn || fx.scale);
      if (moves) { g.save(); g.setLineDash([3, 3]); g.strokeStyle = `${tint}88`; g.lineWidth = 1.5; g.stroke(star(cx, cy, r)); g.restore(); once(0.35, 0.45); once(0.7, 1); } else once(id === 'appear' ? 1 : 0.5, 1);
    }
  } catch { g.fillStyle = TINT[kind] ?? '#2f6fd6'; g.fillRect(30, 16, 28, 24); }
  const url = c.toDataURL();
  if (catalogue().entrance.length) TILES.set(key, url);
  return url;
}
const tile = (act, kind, id, active) => `<button type="button" class="fx-tile${active ? ' active' : ''}" data-act="${act}" title="${escapeHtml(id === 'none' ? t('slide.tr.none') : effectName(kind, id))}" aria-pressed="${Boolean(active)}"><img src="${tilePicture(kind, id)}" alt="" draggable="false"/><span>${escapeHtml(id === 'none' ? t('slide.tr.none') : effectName(kind, id))}</span></button>`;
const gallery = (kind, act, groups, active, first = '') => groups.map((g, i) => { const items = list(kind).filter((x) => (x.g ?? 'basic') === g); return items.length ? `<div class="fx-group">${escapeHtml(t(`slide.fxGroup.${g}`))}</div><div class="fx-grid">${i === 0 ? first : ''}${items.map((x) => tile(act(x.id), kind, x.id, active === x.id)).join('')}</div>` : ''; }).join('');

/** A select for a sound: none, the one kept, the built-in ones, a file of one's own. */
const soundField = (key, sound) => {
  const now = sound?.stop && !sound.src ? 'stop' : sound ? 'kept' : '';
  return select(key, now, [['', t('slide.sound.none')], ['stop', t('slide.sound.stop')], ...(now === 'kept' ? [['kept', soundLabel(sound)]] : []), ...soundNames().map((n) => [`b:${n}`, t(`slide.sound.${n}`)]), ['file', t('slide.sound.file')]]);
};
export const soundLabel = (s) => (soundNames().includes(s?.name) ? t(`slide.sound.${s.name}`) : s?.name || t('slide.sound.own'));

export function animPart(app, { ed, has, hasSel, C, panelState }) {
  const sounds = new SoundBox();
  panelState.animKind ??= 'entrance';
  /** Every animation of the slide in play order: [{ el, a, i }] (i: its index in el.anim). */
  function order(e) {
    const all = []; let n = 0;
    for (const el of e.slide?.elements ?? []) (el.anim ?? []).forEach((a, i) => { all.push({ el, a, i, n }); n += 1; });
    return all.sort((p, q) => (p.a.order ?? p.n) - (q.a.order ?? q.n) || p.n - q.n);
  }
  const nextOrder = (e) => Math.max(-1, ...order(e).map(({ a }, k) => a.order ?? k)) + 1;
  /** The animation whose options show: the one picked in the pane, else the selected element's first. */
  function current(e) {
    const all = order(e);
    const picked = panelState.animAt;
    const at = all.findIndex(({ el, i }) => picked && el.id === picked.id && i === picked.i);
    if (at >= 0 && (!e.selection.length || e.selection.includes(all[at].el.id))) return { ...all[at], k: at };
    const k = all.findIndex(({ el }) => e.selection.includes(el.id));
    return k >= 0 ? { ...all[k], k } : null;
  }

  // ───────────────────────── adding

  async function pickSound(value) {
    if (!value) return null;
    if (value === 'stop') return { name: '', stop: true };
    if (value.startsWith('b:')) return { name: value.slice(2), src: soundUrl(value.slice(2)) };
    const file = await app.chooseFile(['wav', 'mp3', 'ogg', 'm4a']);
    if (!file?.data) return undefined;
    const mime = { mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4' }[file.name.split('.').pop().toLowerCase()] ?? 'audio/wav';
    return { name: file.name, src: `data:${mime};base64,${file.data}` };
  }
  /** An animation with the catalogue's own time and first variant. */
  function fresh(kind, effect) {
    const fx = effectOf(kind, effect);
    const a = { kind, effect, trigger: 'click', duration: kind === 'media' ? 0 : fx?.dur ?? (kind === 'path' ? 2 : 0.5), delay: 0 };
    if (kind === 'path') { a.effect = 'path'; a.option = effect; a.path = fx?.path ?? 'M0 0 L240 0'; a.accel = 0.5; a.decel = 0.5; return a; }
    if (fx?.dirs?.length) a.dir = fx.dirs[0];
    if (fx?.opts?.length) a.option = fx.opts[0];
    // Effects that go letter by letter, and the face a change of font goes to.
    if (fx?.by) { a.by = fx.by; a.partDelay = 10; }
    if (fx?.id === 'colorTypewriter') a.color = '#c00000';
    if (fx?.id === 'changeFont') a.option = 'Arial';
    return a;
  }
  function add(kind, effect, more = {}) {
    const e = ed();
    const ids = new Set(e.selection);
    if (!ids.size) return;
    // Selected paragraphs of the text being typed get the effect, not the whole text.
    const paras = kind === 'path' || kind === 'media' ? null : pickedParas(e);
    if (e.editing) e.finishEditing();
    let at = nextOrder(e);
    let first = null;
    e.change('animation', () => {
      for (const el of e.slide.elements) {
        if (!ids.has(el.id)) continue;
        const a = { ...fresh(kind, effect), ...(paras ? { paras } : {}), ...more, order: at };
        // Several at once play together.
        if (first) a.trigger = 'with';
        at += 1;
        el.anim = [...(el.anim ?? []), a];
        first ??= { id: el.id, i: el.anim.length - 1 };
      }
    });
    panelState.animAt = first;
    app.renderPanels('right');
    if (first && app.state?.settings?.animPreview !== false) previewAnimation(e, first);
  }
  function patch(e, item, fn, opts = {}) {
    e.change('animation', () => { const el = e.slide.elements.find((x) => x.id === item.el.id); const a = el?.anim?.[item.i]; if (a) fn(a, el); }, { render: false, merge: true, ...opts });
    e.drawSelection();
  }
  function renumber(e, items) { items.forEach((item, k) => { item.a.order = k; }); void e; }
  function move(k, to) {
    const e = ed();
    e.change('animOrder', () => {
      const all = order(e);
      if (to < 0 || to >= all.length || !all[k]) return;
      const [item] = all.splice(k, 1);
      all.splice(to, 0, item);
      renumber(e, all);
      panelState.animAt = { id: item.el.id, i: item.i };
    }, { render: false });
    app.renderPanels('right');
  }
  function remove(k) {
    const e = ed();
    const item = order(e)[k];
    if (!item) return;
    e.change('animation', () => { item.el.anim.splice(item.i, 1); if (!item.el.anim.length) delete item.el.anim; }, { render: false });
    panelState.animAt = null;
    e.drawSelection();
    app.renderPanels('right');
  }
  function removeAll() {
    const e = ed();
    const only = new Set(e.selection);
    e.change('animation', () => { for (const el of e.slide.elements) if (!only.size || only.has(el.id)) delete el.anim; }, { render: false });
    panelState.animAt = null;
    e.drawSelection();
    app.renderPanels('right');
  }

  // ───────────────────────── previews, on the slide itself

  let stopPreview = null;
  function cover(e, slide) {
    stopPreview?.();
    const node = document.createElement('div');
    node.className = 'slide-preview';
    const box = { w: e.px, h: (e.px * e.pres.height) / e.pres.width };
    const draw = (s) => { const d = document.createElement('div'); d.className = 'show-slide'; d.innerHTML = slideHtml(e.pres, s, e.px, { play: true, number: e.pres.slides.indexOf(s) + 1 || e.index + 1, mediaControls: false }); node.append(d); fitText(d); return d; };
    e.frame.append(node);
    let player = null;
    let clips = null;
    const close = () => { player?.stop(); clips?.leave(null); sounds.stop(); node.remove(); window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', close, true); if (stopPreview === close) stopPreview = null; };
    stopPreview = close;
    setTimeout(() => { if (stopPreview === close) { window.addEventListener('pointerdown', close, true); window.addEventListener('keydown', close, true); } }, 0);
    const play = (d, s) => {
      clips = wireMedia(d, s, { track: () => -1, onMark: () => {} });
      player = new SlidePlayer(d.querySelector('.sp-slide'), e.pres, s, { theme: behind(e.pres, s).theme, onSound: (x) => sounds.play(x), onMedia: (id, what) => clips.act(id, what) });
      return player;
    };
    void slide;
    return { node, box, draw, close, play, open: () => node.isConnected };
  }
  const until = (p, open) => new Promise((resolve) => { const tick = () => (p.running.some((r) => !r.endless) && open() ? requestAnimationFrame(tick) : resolve()); tick(); });
  async function previewTransition(e = ed()) {
    const tr = settle(e.slide.transition, e.index);
    if (!tr || tr.type === 'none') return;
    await prepareShapes(e.pres);
    const from = e.pres.slides[e.index - 1] ?? { id: 'none', elements: [], hideMaster: true, background: { type: 'solid', color: '#000000' } };
    const c = cover(e);
    const a = c.draw(from); const b = c.draw(e.slide);
    if (tr.sound) sounds.play(tr.sound);
    await transit({ stage: c.node, a, b, tr, slideA: from, slideB: e.slide, box: c.box, alive: c.open });
    if (c.open()) setTimeout(c.close, 250);
  }
  /** Plays the slide's animations one after the other, or one of them alone (`only`: { id, i }). */
  async function previewAnimation(e = ed(), only = null) {
    if (!order(e).length) return;
    await prepareShapes(e.pres);
    const slide = clone(e.slide);
    if (only) for (const el of slide.elements) { const a = el.id === only.id ? el.anim?.[only.i] : null; if (a) el.anim = [{ ...a, trigger: 'click', delay: 0, onClick: '', bookmark: '', until: '' }]; else delete el.anim; }
    else for (const el of slide.elements) for (const a of el.anim ?? []) { if (a.onClick) { a.onClick = ''; a.bookmark = ''; } if (a.until) a.until = ''; }
    const c = cover(e);
    const player = c.play(c.draw(slide), slide);
    while (c.open() && player.next()) { await until(player, c.open); await new Promise((r) => setTimeout(r, only ? 60 : 200)); }
    if (c.open()) setTimeout(c.close, 500);
  }

  // ───────────────────────── motion paths

  function pathMenu(anchor) {
    showMenu([...GROUPS.path.map((g) => ({ label: t(`slide.fxGroup.${g}`), icon: 'slMotionPath', items: list('path').filter((p) => p.g === g).map((p) => ({ label: effectName('path', p.id), flag: `<img class="menu-fx" src="${tilePicture('path', p.id)}" alt=""/>`, run: () => add('path', p.id) })) })), 'sep',
      ...DRAW_MODES.map(([m, glyph]) => ({ label: t(`slide.path.draw.${m}`), icon: glyph, run: () => drawPath(m) }))], anchor);
  }
  /**
   * Draws a path on the slide: by hand (simplified to lines), corner by corner, through points as a smooth
   * curve, or as a scribble that keeps every turn of the hand (smoothed). A double click or Enter ends the clicked ones.
   */
  function drawPath(mode) {
    const e = ed();
    const id = e.selection[0];
    const el = e.find(id);
    if (!el) return;
    const clicked = mode === 'lines' || mode === 'curve';
    app.notify('info', t(clicked ? (mode === 'curve' ? 'slide.path.curveHint' : 'slide.path.linesHint') : 'slide.path.freeHint'));
    const layer = document.createElement('div');
    layer.className = 'path-layer';
    layer.innerHTML = '<svg><path/></svg>';
    e.frame.append(layer);
    const line = layer.querySelector('path');
    const pts = [];
    const at = (event) => { const p = e.point(event); return [p.x, p.y]; };
    const show = (extra = []) => { const all = [...pts, ...extra]; line.setAttribute('d', mode === 'curve' || mode === 'scribble' ? smoothPath(all.map(([x, y]) => [x * e.scale, y * e.scale])) : all.map((p, i) => `${i ? 'L' : 'M'}${p[0] * e.scale} ${p[1] * e.scale}`).join('')); };
    const close = (keep) => {
      layer.remove();
      window.removeEventListener('keydown', key, true);
      if (keep && pts.length > 1) setPath(id, mode === 'curve' ? curveFrom(pts) : mode === 'scribble' ? curveFrom(thin(pts, 4)) : pathFrom(pts, el));
    };
    const key = (event) => { if (event.key === 'Escape' || event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); close(event.key === 'Enter'); } };
    window.addEventListener('keydown', key, true);
    layer.addEventListener('pointerdown', (event) => {
      event.preventDefault(); event.stopPropagation();
      if (clicked) { pts.push(at(event)); show(); return; }
      pts.push(at(event));
      pointerDrag(event, { threshold: 0, move: (dx, dy, ev) => { const p = at(ev); const q = pts[pts.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 2) { pts.push(p); show(); } }, end: () => close(true) });
    });
    if (clicked) {
      layer.addEventListener('pointermove', (event) => { if (pts.length) show([at(event)]); });
      layer.addEventListener('dblclick', (event) => { event.preventDefault(); close(true); });
    }
  }
  /** Points of the slide as a path from the element's middle, without the points a straight line has anyway. */
  function pathFrom(points, el) {
    const keep = (a) => {
      if (a.length < 3) return a;
      const [p, q] = [a[0], a[a.length - 1]]; const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      let best = 0; let at = 0;
      for (let i = 1; i < a.length - 1; i += 1) { const d = Math.abs((q[0] - p[0]) * (p[1] - a[i][1]) - (p[0] - a[i][0]) * (q[1] - p[1])) / len; if (d > best) { best = d; at = i; } }
      return best < 1.5 ? [p, q] : [...keep(a.slice(0, at + 1)).slice(0, -1), ...keep(a.slice(at))];
    };
    const [ox, oy] = points[0];
    void el;
    return keep(points).map(([x, y], i) => `${i ? 'L' : 'M'}${Math.round((x - ox) * 10) / 10} ${Math.round((y - oy) * 10) / 10}`).join(' ');
  }
  /** Every point at least `gap` from the one kept before it (and the last one). */
  function thin(points, gap) {
    const out = [points[0]];
    for (const p of points.slice(1)) { const q = out[out.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= gap) out.push(p); }
    const last = points[points.length - 1];
    if (out[out.length - 1] !== last) out.push(last);
    return out;
  }
  /** A smooth curve through points (Catmull-Rom as cubic Béziers), relative to the first point. */
  function curveFrom(points) {
    const [ox, oy] = points[0];
    return smoothPath(points.map(([x, y]) => [x - ox, y - oy]), (v) => Math.round(v * 10) / 10);
  }
  function setPath(id, path) {
    const e = ed();
    e.select(id);
    add('path', 'custom', { path });
    const item = current(e);
    if (item) patch(e, item, (a) => { a.option = ''; });
  }
  /** A path's numbers changed: scaled and turned so that it ends elsewhere, or run the other way. */
  const mapPath = (d, fn) => String(d).replace(/([MLCZ])([^MLCZ]*)/gi, (m, c, nums) => { const v = nums.trim().split(/[\s,]+/).filter(Boolean).map(Number); const out = []; for (let i = 0; i + 1 < v.length; i += 2) out.push(...fn(v[i], v[i + 1]).map((n) => Math.round(n * 100) / 100)); return `${c}${out.join(' ')}${out.length ? ' ' : ''}`; }).trim();
  function reversed(d) {
    // As short straight pieces, so that any path can run the other way.
    const n = 60; const pts = Array.from({ length: n + 1 }, (_, i) => pathAt(d, 1 - i / n)); const [ox, oy] = pts[0];
    return pathFrom(pts.map(([x, y]) => [x - ox, y - oy]), null);
  }

  /** Over the slide while the animation tab shows: numbers on the animated elements and the selected element's paths. */
  function overlay(e) {
    if (panelState.right !== 'animation' || e.masterMode || !document.querySelector('#right-panel .anim-pane')) return '';
    const s = e.scale;
    const { steps } = schedule(e);
    const marks = new Map();
    order(e).forEach(({ el, a, i }, k) => { const key = el.id; marks.set(key, [...(marks.get(key) ?? []), { k, n: steps.get(a)?.label ?? '', i }]); });
    const at = current(e);
    let html = '';
    for (const [id, found] of marks) {
      const el = e.find(id);
      if (!el) continue;
      html += `<div class="sl-anim-marks" style="left:${el.x * s}px;top:${el.y * s}px">${found.map((m) => `<button type="button" class="${at && at.k === m.k ? 'on' : ''}" data-anim-mark="${m.k}">${m.n}</button>`).join('')}</div>`;
    }
    for (const el of e.slide.elements) (el.anim ?? []).forEach((a, i) => {
      if (kindOf(a) !== 'path') return;
      const [cx, cy] = [(el.x + el.w / 2) * s, (el.y + el.h / 2) * s]; const on = at?.el.id === el.id && at.i === i;
      const [ex, ey] = pathAt(a.path, 1);
      html += `<svg class="sl-path${on ? ' on' : ''}" style="left:${cx}px;top:${cy}px" overflow="visible" width="1" height="1"><path d="${escapeHtml(a.path || 'M0 0')}" transform="scale(${s})" vector-effect="non-scaling-stroke"/></svg><i class="sl-path-start" style="left:${cx}px;top:${cy}px"></i>${on ? `<i class="sl-path-end" data-path-end="1" style="left:${cx + ex * s}px;top:${cy + ey * s}px" title="${escapeHtml(t('slide.path.endHint'))}"></i>` : `<i class="sl-path-end" style="left:${cx + ex * s}px;top:${cy + ey * s}px"></i>`}`;
    });
    return html;
  }
  /** Pressed on the overlay: picks an animation by its number, or drags a path's end; true when it was one of them. */
  function overlayDown(e, event) {
    const mark = event.target.closest?.('[data-anim-mark]');
    if (mark) { const item = order(e)[Number(mark.dataset.animMark)]; if (item) { panelState.animAt = { id: item.el.id, i: item.i }; e.select(item.el.id); app.renderPanels('right'); e.drawSelection(); } return true; }
    if (!event.target.closest?.('[data-path-end]')) return false;
    const item = current(e);
    if (!item) return true;
    const d0 = item.a.path; const [x0, y0] = pathAt(d0, 1); const before = e.snapshot();
    pointerDrag(event, {
      threshold: 1,
      move: (dx, dy) => {
        const [x1, y1] = [x0 + dx / e.scale, y0 + dy / e.scale];
        const len = x0 * x0 + y0 * y0;
        // A closed path has no end of its own: it grows with the drag.
        item.a.path = len < 1 ? mapPath(d0, (x, y) => { const k = Math.max(0.1, 1 + (dx + dy) / e.scale / 120); return [x * k, y * k]; }) : mapPath(d0, (x, y) => { const c = (x1 * x0 + y1 * y0) / len; const q = (y1 * x0 - x1 * y0) / len; return [x * c - y * q, x * q + y * c]; });
        item.a.option = '';
        e.drawSelection();
      },
      end: (ev, moved) => { if (!moved) return; e.undoStack.push({ label: 'animation', state: before, time: Date.now() }); e.redoStack = []; e.dirty = true; e.ctx.changed(e); app.renderPanels('right'); },
    });
    return true;
  }

  // ───────────────────────── the tabs

  function transitionTab(e) {
    const tr = e.slide.transition ?? { type: 'none' };
    const type = tr.type ?? 'none';
    const fx = transitionOf(type);
    return [
      section('slTransition', t('slide.transition'), `<div class="fx-gallery">${gallery('transition', (id) => `transition:${id}`, GROUPS.transition, type, tile('transition:none', 'transition', 'none', type === 'none'))}</div>`),
      section('hourglass', t('slide.timing'), [
        fx?.opts?.length ? row('list', t('slide.effectOption'), select('trOption', tr.option || fx.opts[0], fx.opts.map((o) => [o, t(`slide.opt.${o}`, null, o)]))) : '',
        fx?.dirs?.length ? row('chevronRight', t('slide.direction'), select('trDir', tr.dir || (fx.opts?.length ? '' : fx.dirs[0]), [...(fx.opts?.length ? [['', t('slide.opt.center')]] : []), ...fx.dirs.map((d) => [d, t(`slide.dir.${d}`)])])) : '',
        type !== 'none' ? row('hourglass', t('slide.duration'), num('trDuration', tr.duration ?? 0.7, 0.1, 59, 0.1, 's')) : '',
        row('slAudio', t('slide.sound'), soundField('trSound', tr.sound)),
        tr.sound?.src ? row('refresh', t('slide.sound.loop'), toggle('trSoundLoop', Boolean(tr.sound.loop))) : '',
        row('pointer', t('slide.onClick'), toggle('trClick', tr.advanceOnClick !== false)),
        row('clock', t('slide.after'), num('trAfter', tr.advanceAfter ?? 0, 0, 3600, 1, 's')),
        actions([['trAll', 'pagesPanel', t('slide.applyAll')], ...(type !== 'none' ? [['trPreview', 'slPlay', t('slide.preview')]] : [])]),
      ].join('')),
    ].join('');
  }

  /** When each animation plays: Map(animation → { label, begin, length, total }). */
  function schedule(e) {
    const plan = slidePlan(e.slide);
    const steps = new Map(); let clicks = 0;
    const visit = (groups, sign) => {
      for (const step of groups) {
        if (!step.auto) clicks += 1;
        for (const { a, begin } of step.items) {
          const was = steps.get(a); const end = Math.max(step.length, 0.1);
          if (!was) steps.set(a, { label: sign || String(step.auto ? 0 : clicks), begin, length: 0, total: end });
        }
        for (const { a, begin } of step.items) { const x = steps.get(a); x.length = Math.max(x.length, begin - x.begin + Math.max(0.05, (a.duration ?? 0.5) * (a.reverse ? 2 : 1) * Math.max(1, a.repeat || 1))); }
      }
    };
    visit(plan.main, '');
    for (const groups of plan.clicks.values()) visit(groups, '★');
    for (const groups of plan.marks.values()) visit(groups, '⚑');
    return { steps };
  }
  function pane(e) {
    const all = order(e);
    if (!all.length) return `<div class="insp-note">${escapeHtml(t('slide.noAnimationsOnSlide'))}</div>`;
    const { steps } = schedule(e);
    const now = current(e);
    const small = (act, glyph, label) => `<button type="button" class="icon-button" data-act="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
    return `<div class="anim-pane">${all.map(({ el, a }, k) => {
      const kind = kindOf(a); const s = steps.get(a) ?? { label: '', begin: 0, length: 0.5, total: 1 };
      return `<div class="anim-pane-item ${kind}${now?.k === k ? ' active' : ''}" data-anim-row="${k}"><div class="anim-pane-head"><span class="anim-pane-num">${s.label}</span><button type="button" class="anim-pane-name" data-act="animPick:${k}" title="${escapeHtml(`${t(`slide.anim.${kind}`)}: ${ownName(a)}`)}"><span class="anim-kind ${kind}">${escapeHtml(t(`slide.anim.${kind}`))}</span><b>${escapeHtml(el.name || plainText(el.text).slice(0, 18) || t(`slide.type.${el.type}`, null, el.type))}${a.paras ? ` ¶${a.paras[0] + 1}${a.paras[1] > a.paras[0] ? `–${a.paras[1] + 1}` : ''}` : ''}</b><i>${escapeHtml(ownName(a))}</i></button>${small(`animUp:${k}`, 'chevronUp', t('slide.moveEarlier'))}${small(`animDown:${k}`, 'chevronDown', t('slide.moveLater'))}${small(`animDel:${k}`, 'trash', t('action.delete'))}</div>
        <div class="anim-pane-time">${select(`paneTrigger:${k}`, a.trigger ?? 'click', [['click', t('slide.trigger.click')], ['with', t('slide.trigger.with')], ['after', t('slide.trigger.after')]])}${num(`paneDelay:${k}`, a.delay ?? 0, 0, 60, 0.1, 's')}${num(`paneDuration:${k}`, a.duration ?? 0.5, 0, 60, 0.1, 's')}</div>
        <div class="anim-line" title="${escapeHtml(t('slide.timelineHint'))}"><i class="anim-bar ${kind}" data-anim-bar="${k}" data-total="${s.total}" style="left:${(s.begin / s.total) * 100}%;width:${Math.max(3, (s.length / s.total) * 100)}%"><u data-anim-edge></u></i></div></div>`;
    }).join('')}</div>${actions([['animPreview', 'slPlay', t('slide.playAll')], ['animRemoveAll', 'trash', t(e.selection.length ? 'slide.removeAnimSelected' : 'slide.removeAnimAll')]])}`;
  }
  function options(e, item) {
    const { a, el } = item; const kind = kindOf(a);
    const fx = effectOf(kind, a.effect);
    const same = (id, label) => [id, label];
    const texts = el.text && plainText(el.text) && kind !== 'path' && kind !== 'media';
    const textMode = a.byParagraph ? (a.by ? `p${a.by}` : 'paragraph') : a.by || '';
    const others = e.slide.elements.filter((x) => !x.master).map((x) => same(x.id, x.name || plainText(x.text).slice(0, 24) || t(`slide.type.${x.type}`, null, x.type)));
    const marks = e.slide.elements.filter((x) => x.media?.bookmarks?.length).flatMap((x) => x.media.bookmarks.map((b) => same(`${x.id}|${b.name}`, `${x.name || t('slide.type.media')}: ${b.name}`)));
    const starts = a.onClick ? (a.bookmark ? `${a.onClick}|${a.bookmark}` : a.onClick) : '';
    const repeat = a.until || String(a.repeat && a.repeat > 1 ? a.repeat : 1);
    const colour = (kind === 'emphasis' && (fx?.color || fx?.id === 'colorPulse')) || fx?.id === 'colorTypewriter';
    const build = el.type === 'chart' ? [['', t('slide.build.all')], ...['series', 'category', 'seriesPoint', 'categoryPoint'].map((b) => [b, t(`slide.build.${b}`)])] : el.type === 'diagram' ? [['', t('slide.build.all')], ['node', t('slide.build.node')]] : null;
    const paras = el.text?.paragraphs ?? [];
    const paraList = paras.map((p, i) => [String(i), `${i + 1}. ${(p.runs ?? []).map((r) => r.text ?? '').join('').trim().slice(0, 28)}`]);
    const ranged = texts && paras.length > 1 && !a.byParagraph;
    const deepest = Math.max(0, ...paras.map((p) => p.level ?? 0));
    const textModes = [['', t('slide.animText.all')], ['word', t('slide.animText.word')], ['letter', t('slide.animText.letter')], ...(a.paras ? [] : [['paragraph', t('slide.animText.paragraph')], ['pword', t('slide.animText.pword')], ['pletter', t('slide.animText.pletter')]])];
    return [
      section(KIND_ICONS[kind], t('slide.effectOptions'), [
        row(KIND_ICONS[kind], t('slide.effect'), kind === 'path' ? select('anPath', a.option || 'custom', [['custom', t('slide.path.custom')], ...list('path').map((p) => [p.id, effectName('path', p.id)])]) : select('anEffect', a.effect, list(kind).map((x) => [x.id, effectName(kind, x.id)]))),
        fx?.dirs?.length ? row('chevronRight', t('slide.direction'), select('anDir', a.dir || fx.dirs[0], fx.dirs.map((d) => [d, t(`slide.dir.${d}`)]))) : '',
        fx?.opts?.length && kind !== 'path' ? row('list', t('slide.effectOption'), select('anOption', a.option || fx.opts[0], fx.opts.map((o) => [o, t(`slide.opt.${o}`, null, o)]))) : '',
        fx?.id === 'changeFont' ? row('font', t('slide.changeFontTo'), select('anOption', a.option || 'Arial', [...new Set([a.option || 'Arial', ...fontNames(app)])].map((f) => [f, f]))) : '',
        fx?.turn ? row('rotateRight', t('slide.turnBy'), num('anAmount', a.amount || fx.turn, -3600, 3600, 15, '°')) : '',
        fx?.scale || fx?.font ? row('zoomIn', t('slide.sizeBy'), num('anAmount', a.amount || fx.scale || fx.font, 1, 1000, 10, '%')) : '',
        fx?.opacity !== undefined ? row('opacity', t('slide.transparency'), num('anAmount', a.amount || fx.opacity, 0, 100, 5, '%')) : '',
        colour ? row('fillColor', t('slide.color'), color('anColor', a.color || '#ff0000', '#ff0000', false)) : '',
        kind === 'path' ? actions([['anPathReverse', 'refresh', t('slide.path.reverse')], ['anPathDraw', 'slDrawPath', t('slide.path.redraw')]]) : '',
        kind !== 'media' ? row('slSmooth', t('slide.accel'), num('anAccel', Math.round((a.accel ?? 0) * 100), 0, 100, 10, '%')) + row('slSmooth', t('slide.decel'), num('anDecel', Math.round((a.decel ?? 0) * 100), 0, 100, 10, '%')) : '',
        kind === 'path' || kind === 'emphasis' ? row('flipH', t('slide.autoReverse'), toggle('anReverse', Boolean(a.reverse))) : '',
        texts ? row('textTool', t('slide.animText'), select('anText', textMode, textModes)) : '',
        ranged ? row('slAnimParas', t('slide.animFrom'), select('anFrom', a.paras ? String(a.paras[0]) : '', [['', t('slide.animFrom.all')], ...paraList])) : '',
        ranged && a.paras ? row('slAnimParas', t('slide.animTo'), select('anTo', String(a.paras[1]), paraList.slice(a.paras[0]))) : '',
        texts && a.byParagraph && deepest > 0 ? row('slAnimLevels', t('slide.animLevel'), select('anLevel', String(Math.min(a.byLevel ?? 0, deepest)), [['0', t('slide.animLevel.each')], ...Array.from({ length: deepest }, (_, i) => [String(i + 1), t('slide.animLevel.n', { n: i + 1 })])])) : '',
        texts && a.by ? row('hourglass', t('slide.partDelay'), num('anPartDelay', a.partDelay || 10, 0, 500, 5, '%')) : '',
        build ? row('chartIcon', t('slide.build'), select('anBuild', a.build ?? '', build)) : '',
        kind !== 'media' ? row('slAfter', t('slide.afterAnim'), select('anAfter', a.after ?? '', [['', t('slide.afterAnim.none')], ['dim', t('slide.afterAnim.dim')], ['hide', t('slide.afterAnim.hide')], ['hideClick', t('slide.afterAnim.hideClick')]])) : '',
        a.after === 'dim' ? row('fillColor', t('slide.afterColor'), color('anAfterColor', a.afterColor || '#a6a6a6', '#a6a6a6', false)) : '',
        row('slAudio', t('slide.sound'), soundField('anSound', a.sound)),
      ].join('')),
      section('clock', t('slide.timing'), [
        row('pointer', t('slide.start'), select('anTrigger', a.trigger ?? 'click', [['click', t('slide.trigger.click')], ['with', t('slide.trigger.with')], ['after', t('slide.trigger.after')]])),
        row('hourglass', t('slide.delay'), num('anDelay', a.delay ?? 0, 0, 60, 0.1, 's')),
        kind !== 'media' ? row('clock', t('slide.duration'), num('anDuration', a.duration ?? 0.5, 0, 60, 0.1, 's')) : '',
        kind !== 'media' ? row('refresh', t('slide.repeat'), select('anRepeat', REPEATS.includes(repeat) ? repeat : '1', REPEATS.map((r) => [r, /^\d/.test(r) ? (r === '1' ? t('slide.repeat.none') : t('slide.repeat.times', { n: r })) : t(`slide.repeat.${r}`)]))) : '',
        kind !== 'media' ? row('undo', t('slide.rewindAnim'), toggle('anRewind', Boolean(a.rewind))) : '',
        row('slTrigger', t('slide.startOn'), select('anStarts', starts, [['', t('slide.startOn.sequence')], ...others.map(([id, label]) => [id, t('slide.startOn.click', { name: label })]), ...marks.map(([id, label]) => [id, t('slide.startOn.mark', { name: label })])])),
        actions([['anPreview', 'slPlay', t('slide.preview')]]),
      ].join('')),
    ].join('');
  }
  function animationTab(e) {
    const el = e.selected[0];
    let kind = panelState.animKind;
    if (kind === 'media' && el?.type !== 'media') kind = 'entrance';
    const kinds = ['entrance', 'emphasis', 'exit', 'path', ...(el?.type === 'media' ? ['media'] : [])];
    const groups = kind === 'path' ? GROUPS.path : el?.type === 'model3d' ? ['model', ...GROUPS.anim] : GROUPS.anim;
    const item = current(e);
    const shownKind = item ? kindOf(item.a) : '';
    const active = item && shownKind === kind ? (kind === 'path' ? item.a.option : item.a.effect) : '';
    return [
      el ? section('slAnimation', t('slide.addAnimation'), `${seg('animKind', kind, kinds.map((k) => [k, KIND_ICONS[k], t(`slide.anim.${k}`)]))}<div class="fx-gallery ${kind}">${gallery(kind, (id) => `anim:${kind}:${id}`, groups, active)}</div>${kind === 'path' ? actions(DRAW_MODES.map(([m, glyph]) => [`drawPath:${m}`, glyph, t(`slide.path.draw.${m}`)])) : ''}`) : empty('slAnimation', t('slide.selectForAnimation')),
      section('slAnimPane', t('slide.animationPane'), pane(e)),
      item ? options(e, item) : '',
    ].join('');
  }

  // Bars of the time line: dragged along (delay), at the end (duration).
  document.addEventListener('pointerdown', (event) => {
    const bar = event.target.closest?.('[data-anim-bar]');
    const e = ed();
    if (!bar || !e) return;
    event.preventDefault();
    const item = order(e)[Number(bar.dataset.animBar)];
    if (!item) return;
    const k = Number(bar.dataset.total) / Math.max(1, bar.parentElement.clientWidth);
    const edge = Boolean(event.target.closest('[data-anim-edge]'));
    const was = { delay: item.a.delay ?? 0, duration: item.a.duration ?? 0.5 };
    const [left, width] = [bar.offsetLeft, bar.offsetWidth];
    pointerDrag(event, {
      threshold: 2,
      move: (dx) => {
        const secs = dx * k;
        if (edge) { bar.style.width = `${Math.max(4, width + dx)}px`; } else bar.style.left = `${Math.max(0, left + dx)}px`;
        bar.dataset.to = String(edge ? Math.max(0.05, was.duration + secs) : Math.max(0, was.delay + secs));
        bar.title = `${(Number(bar.dataset.to)).toFixed(2)} s`;
      },
      end: (ev, moved) => {
        if (!moved) { panelState.animAt = { id: item.el.id, i: item.i }; e.select(item.el.id); app.renderPanels('right'); return; }
        patch(e, item, (a) => { a[edge ? 'duration' : 'delay'] = Math.round(Number(bar.dataset.to) * 20) / 20; }, { merge: false });
        app.renderPanels('right');
      },
    });
  });

  async function onAct(kind, arg, e) {
    switch (kind) {
      case 'transition': {
        const fx = transitionOf(arg); const old = e.slide.transition ?? {};
        const { option: _o, dir: _d, ...rest } = old;
        e.setSlide('transition', { transition: { ...rest, type: arg, duration: fx?.dur ?? 0.7, ...(fx?.opts?.length ? { option: fx.opts[0] } : {}), ...(fx?.dirs?.length && !fx.opts?.length ? { dir: fx.dirs[0] } : {}) } });
        app.renderPanels('right');
        if (arg !== 'none') previewTransition(e);
        return true;
      }
      case 'trAll': e.setSlide('transition', { transition: e.slide.transition ?? { type: 'none' } }, true); return true;
      case 'trPreview': previewTransition(e); return true;
      case 'anim': { const [k, effect] = arg.split(':'); add(k, effect); return true; }
      case 'animPreview': previewAnimation(e); return true;
      case 'anPreview': { const item = current(e); if (item) previewAnimation(e, { id: item.el.id, i: item.i }); return true; }
      case 'animDel': remove(Number(arg)); return true;
      case 'animRemoveAll': removeAll(); return true;
      case 'animUp': move(Number(arg), Number(arg) - 1); return true;
      case 'animDown': move(Number(arg), Number(arg) + 1); return true;
      case 'animPick': { const item = order(e)[Number(arg)]; if (item) { panelState.animAt = { id: item.el.id, i: item.i }; panelState.animKind = kindOf(item.a); e.select(item.el.id); app.renderPanels('right'); } return true; }
      case 'drawPath': drawPath(arg); return true;
      case 'anPathDraw': { const item = current(e); if (item) { remove(item.k); drawPath('free'); } return true; }
      case 'anPathReverse': { const item = current(e); if (item) patch(e, item, (a) => { a.path = reversed(a.path); a.option = ''; }, { merge: false }); app.renderPanels('right'); return true; }
      default: return false;
    }
  }
  const FIELDS = { anDir: 'dir', anOption: 'option', anColor: 'color', anTrigger: 'trigger', anAfter: 'after', anAfterColor: 'afterColor', anBuild: 'build' };
  const NUMBERS = { anAmount: ['amount', 1], anDelay: ['delay', 1], anDuration: ['duration', 1], anAccel: ['accel', 100], anDecel: ['decel', 100], anPartDelay: ['partDelay', 1] };
  function onField(key, value, input, e) {
    const checked = Boolean(input?.checked); const n = Number(value);
    if (key === 'animKind') { panelState.animKind = value; app.renderPanels('right'); return true; }
    if (key.startsWith('tr') && /^tr(Option|Dir|Duration|Click|After|Sound|SoundLoop)$/.test(key)) {
      const tr = { ...(e.slide.transition ?? { type: 'none', duration: 0.7 }) };
      const put = () => { e.setSlide('transition', { transition: tr }); app.renderPanels('right'); };
      if (key === 'trSound') { if (value !== 'kept') pickSound(value).then((s) => { if (s === undefined) { app.renderPanels('right'); return; } if (s) tr.sound = s; else delete tr.sound; put(); if (s?.src) sounds.play(s); }); return true; }
      if (key === 'trOption') tr.option = value;
      if (key === 'trDir') { if (value) tr.dir = value; else delete tr.dir; }
      if (key === 'trDuration') tr.duration = n > 0 ? n : 0.7;
      if (key === 'trClick') tr.advanceOnClick = checked;
      if (key === 'trAfter') { if (n > 0) tr.advanceAfter = n; else delete tr.advanceAfter; }
      if (key === 'trSoundLoop' && tr.sound) tr.sound = { ...tr.sound, loop: checked };
      if (['trOption', 'trDir'].includes(key)) { put(); previewTransition(e); } else e.setSlide('transition', { transition: tr });
      return true;
    }
    const row3 = /^pane(Trigger|Delay|Duration):(\d+)$/.exec(key);
    if (row3) {
      const item = order(e)[Number(row3[2])];
      if (item) patch(e, item, (a) => { if (row3[1] === 'Trigger') a.trigger = value; else if (row3[1] === 'Delay') a.delay = Math.max(0, n || 0); else a.duration = Math.max(0, n || 0); });
      if (input?.tagName === 'SELECT') app.renderPanels('right'); else later();
      return true;
    }
    if (!key.startsWith('an') || !/^an[A-Z]/.test(key)) return false;
    const item = current(e);
    if (!item) return true;
    if (key === 'anSound') { if (value !== 'kept') pickSound(value).then((s) => { if (s === undefined) { app.renderPanels('right'); return; } patch(e, item, (a) => { if (s) a.sound = s; else delete a.sound; }); app.renderPanels('right'); if (s?.src) sounds.play(s); }); return true; }
    patch(e, item, (a) => {
      if (FIELDS[key]) { if (value) a[FIELDS[key]] = value; else delete a[FIELDS[key]]; return; }
      if (NUMBERS[key]) { const [name, per] = NUMBERS[key]; a[name] = (n || 0) / per; return; }
      if (key === 'anEffect') { const f = fresh(kindOf(a), value); for (const k of ['dir', 'option', 'amount', 'color']) delete a[k]; Object.assign(a, { effect: f.effect, duration: f.duration, ...(f.dir ? { dir: f.dir } : {}), ...(f.option ? { option: f.option } : {}), ...(f.color ? { color: f.color } : {}), ...(f.by ? { by: f.by, partDelay: f.partDelay } : {}) }); }
      if (key === 'anPath' && value !== 'custom') { a.option = value; a.path = effectOf('path', value)?.path ?? a.path; }
      if (key === 'anReverse') { if (checked) a.reverse = true; else delete a.reverse; }
      if (key === 'anRewind') { if (checked) a.rewind = true; else delete a.rewind; }
      if (key === 'anRepeat') { delete a.until; delete a.repeat; if (/^\d/.test(value)) { if (n > 1) a.repeat = n; } else a.until = value; }
      if (key === 'anText') { const by = value.startsWith('p') && value !== 'paragraph' ? value.slice(1) : value === 'paragraph' ? '' : value; a.byParagraph = value.startsWith('p'); if (!a.byParagraph) delete a.byLevel; if (by) { a.by = by; a.partDelay = a.partDelay || 10; } else { delete a.by; delete a.partDelay; } }
      if (key === 'anFrom') { if (value === '') delete a.paras; else a.paras = [n, Math.max(n, a.paras?.[1] ?? n)]; }
      if (key === 'anTo' && a.paras) a.paras = [a.paras[0], Math.max(a.paras[0], n)];
      if (key === 'anLevel') { if (n > 0) a.byLevel = n; else delete a.byLevel; }
      if (key === 'anStarts') { const [id, mark] = value.split('|'); if (id) a.onClick = id; else delete a.onClick; if (mark) a.bookmark = mark; else delete a.bookmark; }
    });
    if (input?.tagName === 'SELECT' || input?.type === 'checkbox') app.renderPanels('right'); else later();
    return true;
  }
  // The time line follows a typed number once typing rests (the field keeps its caret until then).
  let wait = 0;
  function later() { clearTimeout(wait); wait = setTimeout(() => { if (!document.activeElement?.closest?.('#right-panel')) app.renderPanels('right'); }, 600); }

  const commands = {
    'sl.transition': C('slide.transition', 'slTransition', () => { panelState.right = 'transition'; app.showPanel('right'); }),
    'sl.animation': C('slide.animation', 'slAnimation', (arg) => { const v = given(arg); if (v) add(v.kind, v.effect, v.more ?? {}); panelState.right = 'animation'; app.showPanel('right'); app.renderPanels('right'); ed().drawSelection(); }, { enabled: hasSel }),
    'sl.motionPath': C('slide.motionPath', 'slMotionPath', (arg) => (given(arg) ? add('path', given(arg).path) : pathMenu(app.anchor('sl.motionPath'))), { enabled: hasSel }),
    'sl.drawPath': C('slide.drawPath', 'slDrawPath', (arg) => (given(arg) ? setPath(ed().selection[0], given(arg).path) : drawPath(DRAW_MODES.some(([m]) => m === arg) ? arg : 'free')), { enabled: hasSel }),
    'sl.animationPane': C('slide.animationPane', 'slAnimPane', () => { panelState.right = 'animation'; app.showPanel('right'); app.renderPanels('right'); ed().drawSelection(); }),
    'sl.previewSlide': C('slide.previewSlide', 'slPreview', async () => { const e = ed(); await previewTransition(e); await previewAnimation(e); }, { enabled: () => has() && !ed().masterMode && ((ed().slide?.transition?.type ?? 'none') !== 'none' || order(ed()).length > 0) }),
    'sl.removeAnimations': C('slide.removeAnimations', 'slAnimRemove', () => removeAll(), { enabled: () => has() && order(ed()).length > 0 }),
  };
  return { commands, transitionTab, animationTab, onAct, onField, overlay, overlayDown, previewTransition, previewAnimation, tilePicture, order };
}
