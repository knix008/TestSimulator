// The animation editors share one drawing surface: Timeline, Dope Sheet, Graph Editor (with Drivers) and NLA.
import { TRANSFORMS, evalFCurve, evalSamples } from '../../core/anim.js';
import { activeCurve, animRows, animView, driverRows, nlaRows, shownCurves, toAction, toScene } from '../../core/animchannels.js';
import { dragHandle, insideRow } from '../../core/animops.js';
import { anySelected, handleSelected, SLIDER_TOOLS } from '../../core/curvetools.js';
import { activeObject } from '../../core/doc.js';
import { markerHolder } from '../../core/markers.js';
import { stripRange, stripWeight } from '../../core/nla.js';
import { activeStrip } from '../../core/nlaops.js';
import { defaultsOf, getOp } from '../../core/ops.js';
import { animMenus } from '../animmenus.js';
import { startTool } from '../animmodal.js';
import { animPanel } from '../animpanel.js';
import { askOp } from '../askop.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, t } from '../i18n.js';
import { menuTitle, openMenu } from '../menus.js';
import { numField, sidePanel } from '../widgets.js';
import { flatNav, flatWheel } from '../flatnav.js';
import { createFlatView } from '../flatview.js';

const css = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();
const CURVE_COLORS = ['#e8596a', '#8cc63f', '#4f9cf0', '#e8b83c', '#c77de0', '#4fd0c0'];
const KEY_COLORS = { BREAKDOWN: '#5bc0de', MOVING_HOLD: '#8b8f98', EXTREME: '#f08cc0', JITTER: '#7ccf6a', GENERATED: '#a58bd8' };
const STRIP_COLORS = { TRANSITION: '#6b8fc7', META: '#9a7fc9', SOUND: '#3fa8a0' };
const ROW = 18;
const MARK = 14; // the height of the marker band at the bottom

function createAnimEditor(app, el, area, kind) {
  const state = area.state ??= { start: -8, end: 260, vMin: -5, vMax: 5 };
  state.mode ??= 'FCURVES';
  state.scroll ??= 0;
  const panelId = `${kind}-panel`;
  if (kind === 'dopesheet') state[`${panelId}Collapsed`] ??= true;
  const root = h('div', { className: 'timeline', dataset: { testid: `editor-${kind}` } });
  const holder = h('div', { className: 'anim-canvas' });
  const canvas = h('canvas', { dataset: { testid: `${kind}-canvas` } });
  holder.append(canvas);
  const hasPanel = kind !== 'timeline';
  const showChannels = kind !== 'timeline';
  const channelsEl = showChannels ? h('div', { className: 'channels', dataset: { testid: `${kind}-channels` } }) : null;
  const channelList = h('div', { className: 'channel-list' });
  const filterField = h('input', { type: 'text', className: 'channel-filter', spellcheck: false, placeholder: t('Filter', '걸러 보기'), title: t('Show only channels with this in their name (Ctrl F)', '이 글자가 이름에 있는 채널만 봅니다 (Ctrl F)'), dataset: { testid: `${kind}-filter` }, onInput: (e) => { app.doc.animView = { ...app.doc.animView, text: e.target.value }; app.commitSelection(); }, onKeydown: (e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); } });
  if (channelsEl) { channelsEl.append(h('div', { className: 'channel-top' }, filterField), channelList); holder.append(channelsEl); }
  const left = showChannels ? 170 : 0;
  const rulerH = 20;
  const opArea = kind === 'graph' ? 'graph' : kind === 'nla' ? 'nla' : 'action';
  const AREA = { graph: 'GRAPH', nla: 'NLA' }[kind] ?? 'DOPESHEET';
  const drivers = () => kind === 'graph' && state.mode === 'DRIVERS';

  // ── What is shown
  const channels = () => {
    const { doc } = app;
    if (kind === 'nla') return nlaRows(doc);
    if (drivers()) return driverRows(doc);
    return animRows(doc, { graph: kind === 'graph' });
  };
  /** The rows as the operators count them. */
  const rowIndex = (row) => { const list = channels(); const i = list.indexOf(row); return i >= 0 ? i : list.findIndex((r) => r.type === row.type && r.ref === row.ref && r.path === row.path && r.name === row.name && r.track === row.track); };
  const labelOf = (row) => (row.type === 'target' && row.kind === 'DATA' ? `${row.obj.name} · ${row.obj.type === 'ARMATURE' ? t('Pose', '포즈') : t('Data', '데이터')}` : row.type === 'action' ? row.label || t('<No Action>', '<액션 없음>') : row.type === 'group' && row.name === TRANSFORMS ? t('Object Transforms', '오브젝트 트랜스폼') : row.label);
  const localMarkers = () => kind === 'dopesheet' && Boolean(animView(app.doc).poseMarkers) && markerHolder(app.doc, true) !== app.doc;
  const markers = () => markerHolder(app.doc, localMarkers()).markers ?? [];

  const frameX = (f, w) => left + ((f - state.start) / (state.end - state.start)) * (w - left);
  const xFrame = (x, w) => state.start + ((x - left) / (w - left)) * (state.end - state.start);
  const valueY = (v, H) => rulerH + (1 - (v - state.vMin) / (state.vMax - state.vMin)) * (H - rulerH);
  const yValue = (y, H) => state.vMin + (1 - (y - rulerH) / (H - rulerH)) * (state.vMax - state.vMin);
  const rowTop = (i) => rulerH + i * ROW - state.scroll;
  const rowAt = (y) => (y - rulerH + state.scroll) / ROW;
  const size = () => { const r = holder.getBoundingClientRect(); return [Math.max(1, r.width), Math.max(1, r.height)]; };

  /** Each curve drawn between -1 and 1, whatever its values are. */
  const heightOf = (c) => {
    if (!state.normalize || kind !== 'graph') return null;
    const values = c.samples ? c.samples.values : c.keys.map((k) => k.v);
    let [a, b] = [Infinity, -Infinity];
    for (const v of values) { if (v < a) a = v; if (v > b) b = v; }
    if (!(b > a)) return (v) => v - (Number.isFinite(a) ? a : 0);
    return (v) => ((v - a) / (b - a)) * 2 - 1;
  };
  const spread = (c) => { const height = c && heightOf(c); return height ? 1 / ((height(1) - height(0)) || 1) : 1; };

  const niceStep = (span, pixels, minPx = 60) => {
    const raw = (span / pixels) * minPx;
    const pow = 10 ** Math.floor(Math.log10(raw));
    for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
    return 10 * pow;
  };

  // ── Drawing
  let dirty = true;
  let drag = null;
  let waiting = null; // a tool that takes the next drag: box, box-axis, lasso, preview, channel-box, marker-box, insert, circle
  let pointer = null;
  const diamond = (g, x, y, r, color, edge = 'rgba(0,0,0,.6)') => {
    g.fillStyle = color;
    g.strokeStyle = edge;
    g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
    g.fill(); g.stroke();
  };
  /** The keys of some curves by frame: [[scene frame, { sel, type, hold }]]. */
  const summary = (list) => {
    const at = new Map();
    for (const c of list) c.keys.forEach((k, i) => {
      const f = toScene(c.target, k.f);
      const s = at.get(f) ?? { sel: false, type: null, hold: null, n: 0 };
      s.sel ||= Boolean(k.sel);
      s.type = s.type === null || s.type === (k.type ?? 'KEYFRAME') ? k.type ?? 'KEYFRAME' : 'KEYFRAME';
      const next = c.keys[i + 1];
      const still = next && next.v === k.v && (k.interp === 'CONSTANT' || k.interp === 'LINEAR' || ((k.hr?.[1] ?? k.v) === k.v && (next.hl?.[1] ?? next.v) === next.v));
      s.hold = still ? Math.min(s.hold ?? Infinity, toScene(c.target, next.f)) : s.hold;
      s.still = (s.still ?? true) && Boolean(still || !next);
      s.interp = k.interp ?? 'BEZIER';
      s.handle = k.handleType ?? 'AUTO';
      s.n++;
      at.set(f, s);
    });
    return [...at].sort((a, b) => a[0] - b[0]);
  };
  const drawKeys = (g, w, y, list, r, plain, accent, dim) => {
    const keys = summary(list);
    g.globalAlpha = dim ? 0.4 : 1;
    if (state.holds !== false) for (const [f, s] of keys) if (s.still && Number.isFinite(s.hold) && s.hold) {
      g.fillStyle = s.sel ? 'rgba(240,180,60,.35)' : 'rgba(140,145,155,.35)';
      g.fillRect(frameX(f, w), y - 3, frameX(s.hold, w) - frameX(f, w), 6);
    }
    for (const [f, s] of keys) {
      const x = frameX(f, w);
      if (x < left - 8 || x > w + 8) continue;
      if (state.interpolation && s.interp !== 'BEZIER') { const next = keys.find(([q]) => q > f); if (next) { g.strokeStyle = '#6bb36b'; g.beginPath(); g.moveTo(x, y + 0.5); g.lineTo(frameX(next[0], w), y + 0.5); g.stroke(); } }
      const size = s.type === 'BREAKDOWN' || s.type === 'JITTER' ? r - 1 : s.type === 'EXTREME' ? r + 1 : r;
      const color = s.sel ? accent : KEY_COLORS[s.type] ?? plain;
      if (state.interpolation && s.handle === 'VECTOR') { g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,.6)'; g.fillRect(x - size * 0.8, y - size * 0.8, size * 1.6, size * 1.6); g.strokeRect(x - size * 0.8, y - size * 0.8, size * 1.6, size * 1.6); } else if (state.interpolation && s.handle === 'AUTO_FREE') { g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(x, y, size, 0, Math.PI * 2); g.fill(); g.stroke(); } else diamond(g, x, y, size, color);
    }
    g.globalAlpha = 1;
  };
  const colorOf = (c, i) => c.color ?? { X: CURVE_COLORS[0], Y: CURVE_COLORS[1], Z: CURVE_COLORS[2], W: CURVE_COLORS[3] }[/^([XYZW]) /.exec(c.label)?.[1]] ?? CURVE_COLORS[i % CURVE_COLORS.length];
  const cssColor = (c) => (Array.isArray(c) ? `rgb(${c.slice(0, 3).map((x) => Math.round(x * 255)).join(',')})` : c);

  const drawGraph = (g, w, H, list, { line, muted, accent }) => {
    const vStep = niceStep(state.vMax - state.vMin, H - rulerH, 40);
    g.textAlign = 'left';
    for (let v = Math.ceil(state.vMin / vStep) * vStep; v <= state.vMax; v += vStep) {
      const y = valueY(v, H);
      g.strokeStyle = line;
      g.globalAlpha = Math.abs(v) < vStep / 1e6 ? 1 : 0.5;
      g.beginPath(); g.moveTo(left, y + 0.5); g.lineTo(w, y + 0.5); g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = muted;
      g.fillText(String(Number(v.toFixed(3))), left + 4, y - 6);
    }
    const active = activeCurve(app.doc);
    const curves = list.filter((c) => c.type === 'curve');
    for (const ghost of app.ctx.ghostCurves ?? []) {
      const c = curves.find((x) => x.ref === ghost.ref && x.path === ghost.path);
      if (!c) continue;
      const height = heightOf(c) ?? ((v) => v);
      g.strokeStyle = cssColor(colorOf(c, curves.indexOf(c)));
      g.globalAlpha = 0.45;
      g.setLineDash([4, 4]);
      g.beginPath();
      ghost.values.forEach((v, i) => { const [x, y] = [frameX(toScene(c.target, ghost.start + i), w), valueY(height(v), H)]; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    curves.forEach((c, index) => {
      const color = cssColor(colorOf(c, index));
      const height = heightOf(c) ?? ((v) => v);
      const on = active && active.path === c.path && active.target === c.target;
      g.strokeStyle = c.broken ? '#d05050' : color;
      g.lineWidth = on ? 2.2 : 1.4;
      g.globalAlpha = c.mute ? 0.3 : c.sel ? 1 : 0.55;
      if (c.mute) g.setLineDash([3, 3]);
      const extent = c.samples ? [c.samples.start, c.samples.start + c.samples.values.length - 1] : c.keys.length ? [c.keys[0].f, c.keys.at(-1).f] : null;
      const [x0, x1] = state.extrapolated === false && extent ? [Math.max(left, frameX(toScene(c.target, extent[0]), w)), Math.min(w, frameX(toScene(c.target, extent[1]), w))] : [left, w];
      g.beginPath();
      for (let px = x0; ; px = Math.min(x1, px + 2)) {
        const y = valueY(height(evalFCurve(c.target.anim, c.path, toAction(c.target, xFrame(px, w)))), H);
        if (px === x0) g.moveTo(px, y); else g.lineTo(px, y);
        if (px >= x1) break;
      }
      if (x1 > x0) g.stroke();
      // With modifiers, the curve of the keys themselves as well.
      if (on && c.target.anim.modifiers?.[c.path]?.length && !c.samples && c.keys.length) {
        g.globalAlpha = 0.4;
        g.setLineDash([2, 3]);
        g.beginPath();
        for (let px = left; px <= w; px += 3) { const y = valueY(height(evalFCurve(c.target.anim, c.path, toAction(c.target, xFrame(px, w)), { modifiers: false })), H); if (px === left) g.moveTo(px, y); else g.lineTo(px, y); }
        g.stroke();
      }
      g.setLineDash([]);
      g.lineWidth = 1;
      g.globalAlpha = c.mute || c.lock ? 0.5 : 1;
      if (c.samples) { const step = (w - left) / (state.end - state.start); if (step > 4) for (let f = Math.max(c.samples.start, Math.ceil(state.start)); f <= Math.min(extent[1], state.end); f++) { g.fillStyle = color; g.fillRect(frameX(f, w) - 1, valueY(height(evalSamples(c.samples, f)), H) - 1, 2.5, 2.5); } }
      for (const k of c.keys) {
        const [x, y] = [frameX(toScene(c.target, k.f), w), valueY(height(k.v), H)];
        if (handlesShown(k)) {
          for (const [hd, side] of [[k.hl, 'L'], [k.hr, 'R']]) {
            const [hx, hy] = [frameX(toScene(c.target, hd[0]), w), valueY(height(hd[1]), H)];
            g.strokeStyle = handleSelected(k, side) ? accent : 'rgba(150,150,150,.8)';
            g.beginPath(); g.moveTo(hx, hy); g.lineTo(x, y); g.stroke();
            g.fillStyle = handleSelected(k, side) ? '#fff' : '#9aa';
            g.beginPath(); g.arc(hx, hy, 3, 0, Math.PI * 2); g.fill();
          }
        }
        diamond(g, x, y, k.sel ? 5 : 3.5, k.sel ? accent : color);
      }
      g.globalAlpha = 1;
    });
    if (state.cursor !== false && app.doc.graphCursor != null) {
      const y = valueY(app.doc.graphCursor, H);
      g.strokeStyle = accent;
      g.globalAlpha = 0.7;
      g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(left, y); g.lineTo(w, y); g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
  };
  const handlesShown = (k) => state.handles !== false && Boolean(k.hl && k.hr) && (k.interp ?? 'BEZIER') === 'BEZIER' && (state.selectedHandles === false || anySelected(k));

  const drawStrips = (g, w, y, row, accent) => {
    const now = activeStrip(app.doc);
    for (const s of row.strips) {
      const [x0, x1] = [frameX(s.start, w), frameX(s.end, w)];
      if (x1 < left || x0 > w) continue;
      const tweaked = row.target.anim.tweak?.strip === s.id;
      g.globalAlpha = s.mute || row.mute ? 0.45 : s.sel ? 1 : 0.65;
      g.fillStyle = tweaked ? '#4bab4b' : s.mute || row.mute ? '#777' : STRIP_COLORS[s.type] ?? accent;
      const width = Math.max(2, x1 - x0);
      g.fillRect(x0, y + 2, width, ROW - 4);
      g.globalAlpha = 1;
      g.save();
      g.beginPath(); g.rect(Math.max(left, x0), y, Math.min(w, x0 + width) - Math.max(left, x0), ROW); g.clip();
      g.strokeStyle = 'rgba(0,0,0,.55)';
      if (s.type === 'TRANSITION') { g.beginPath(); g.moveTo(x0, y + ROW - 2); g.lineTo(x1, y + 2); g.stroke(); }
      // Where the action starts over.
      if ((s.repeat ?? 1) > 1 && (!s.type || s.type === 'CLIP')) {
        const [a, b] = stripRange(s);
        const span = (b - a) * (s.scale || 1);
        if (span > 0) for (let i = 1; i < s.repeat && i < 500; i++) { const x = frameX(s.start + span * i, w); g.beginPath(); g.moveTo(x, y + 2); g.lineTo(x, y + ROW - 2); g.stroke(); }
      }
      for (const inner of s.strips ?? []) { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(frameX(inner.start, w), y + ROW - 6, frameX(inner.end, w) - frameX(inner.start, w) - 1, 3); }
      // How much it counts, as a line over the strip.
      if (state.stripCurves !== false && s.type !== 'TRANSITION' && s.type !== 'SOUND' && (s.blendIn || s.blendOut || s.useInfluenceCurve || (s.influence ?? 1) < 1)) {
        g.strokeStyle = '#111';
        g.beginPath();
        for (let x = Math.max(left, x0); x <= Math.min(w, x1); x += 2) { const at = y + ROW - 2 - stripWeight(s, xFrame(x, w)) * (ROW - 4); if (x === Math.max(left, x0)) g.moveTo(x, at); else g.lineTo(x, at); }
        g.stroke();
      }
      if (state.localMarkers !== false) for (const m of app.doc.actions?.find((a) => a.id === s.source)?.markers ?? []) {
        const x = frameX(s.start + (m.frame - stripRange(s)[0]) * (s.scale || 1), w);
        if (x >= x0 && x <= x1) { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(x, y + 3); g.lineTo(x - 3, y + 8); g.lineTo(x + 3, y + 8); g.fill(); }
      }
      g.fillStyle = '#111';
      g.textAlign = 'left';
      g.fillText(s.name, Math.max(left, x0) + 4, y + ROW / 2);
      g.restore();
      if (s.sel || now?.strip === s) { g.strokeStyle = now?.strip === s ? '#fff' : accent; g.strokeRect(x0 + 0.5, y + 2.5, width - 1, ROW - 5); }
    }
  };

  const draw = () => {
    dirty = false;
    const dpr = window.devicePixelRatio || 1;
    const [w, H] = size();
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [bg, line, text, muted, accent] = ['--panel', '--line', '--text', '--muted', '--accent'].map((n) => css(root, n));
    g.fillStyle = bg;
    g.fillRect(0, 0, w, H);
    const { doc } = app;
    const list = channels();
    state.scroll = kind === 'timeline' ? 0 : Math.max(0, Math.min(state.scroll, list.length * ROW + rulerH + MARK - H + ROW));
    // Outside the frame range is darker; the preview range has a tint of its own.
    const [from, to] = [frameX(doc.frameStart, w), frameX(doc.frameEnd, w)];
    g.fillStyle = 'rgba(0,0,0,.18)';
    if (from > left) g.fillRect(left, 0, Math.min(w, from) - left, H);
    if (to < w) g.fillRect(Math.max(left, to), 0, w - Math.max(left, to), H);
    if (doc.previewRange) {
      const [a, b] = doc.previewRange.map((f) => Math.max(left, Math.min(w, frameX(f, w))));
      g.fillStyle = 'rgba(220,120,40,.16)';
      g.fillRect(left, rulerH, a - left, H);
      g.fillRect(b, rulerH, w - b, H);
      g.fillStyle = '#d98236';
      g.fillRect(a, rulerH - 2, b - a, 2);
    }
    const fps = doc.fps || 24;
    const step = state.seconds ? niceStep((state.end - state.start) / fps, w - left) * fps : Math.max(1, niceStep(state.end - state.start, w - left));
    g.font = '10px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let f = Math.ceil(state.start / step) * step; f <= state.end; f += step) {
      const x = frameX(f, w);
      g.strokeStyle = line;
      g.globalAlpha = 0.6;
      g.beginPath(); g.moveTo(x + 0.5, rulerH); g.lineTo(x + 0.5, H); g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = muted;
      g.fillText(state.seconds ? `${Number((f / fps).toFixed(2))}s` : String(Math.round(f)), x, rulerH / 2);
    }
    g.fillStyle = 'rgba(0,0,0,.15)';
    g.fillRect(left, 0, w - left, rulerH);

    g.save();
    g.beginPath(); g.rect(left, rulerH, w - left, H - rulerH); g.clip();
    if (kind === 'timeline') drawKeys(g, w, (H + rulerH) / 2, shownCurves(doc), 5, accent, accent);
    else if (kind === 'dopesheet') {
      list.forEach((c, i) => {
        const y = rowTop(i) + ROW / 2;
        if (y < -ROW || y > H + ROW) return;
        if (c.sel && c.type !== 'curve') { g.fillStyle = 'rgba(255,255,255,.04)'; g.fillRect(left, y - ROW / 2, w - left, ROW); } else if (i % 2) { g.fillStyle = 'rgba(255,255,255,.025)'; g.fillRect(left, y - ROW / 2, w - left, ROW); }
        if (c.samples) { g.fillStyle = 'rgba(120,160,220,.35)'; const [a, b] = [c.samples.start, c.samples.start + c.samples.values.length - 1].map((f) => frameX(toScene(c.target, f), w)); g.fillRect(a, y - 3, b - a, 6); }
        drawKeys(g, w, y, insideRow(c), c.type === 'curve' ? 4 : 5, c.type === 'curve' ? text : muted, accent, c.mute || c.lock);
      });
    } else if (kind === 'graph' && !drivers()) drawGraph(g, w, H, list, { line, muted, accent });
    else if (kind === 'nla') {
      list.forEach((c, i) => {
        const y = rowTop(i);
        if (y < -ROW || y > H) return;
        if (c.type !== 'track') { g.fillStyle = 'rgba(255,255,255,.04)'; g.fillRect(left, y, w - left, ROW); }
        if (c.type === 'action') drawKeys(g, w, y + ROW / 2, insideRow(c), 4, muted, accent, false);
        if (c.type === 'track') drawStrips(g, w, y, c, accent);
      });
    }
    // Markers, in a band of their own.
    const marks = markers();
    if (marks.length) {
      g.fillStyle = bg;
      g.globalAlpha = 0.8;
      g.fillRect(left, H - MARK, w - left, MARK);
      g.globalAlpha = 1;
      g.textAlign = 'left';
      for (const m of marks) {
        const x = frameX(m.frame, w);
        g.fillStyle = m.sel ? accent : text;
        if (m.camera) { g.globalAlpha = 0.35; g.fillRect(x - 0.5, rulerH, 1, H - rulerH - MARK); g.globalAlpha = 1; }
        g.beginPath(); g.moveTo(x, H - 2); g.lineTo(x - 4, H - 8); g.lineTo(x + 4, H - 8); g.fill();
        g.fillText(m.camera ? `${m.name} · ${doc.objects.find((o) => o.id === m.camera)?.name ?? ''}` : m.name, x + 6, H - 7);
      }
    }
    // The area being drawn.
    const lines = drag?.kind === 'box' && drag.moved ? [[drag.x, drag.y], [drag.px, drag.y], [drag.px, drag.py], [drag.x, drag.py]] : drag?.kind === 'lasso' ? drag.points : null;
    if (lines) { g.strokeStyle = accent; g.fillStyle = 'rgba(255,255,255,.06)'; g.beginPath(); lines.forEach(([x, y], i) => { if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); g.fill(); g.stroke(); }
    if (waiting === 'circle' && pointer) { g.strokeStyle = accent; g.beginPath(); g.arc(pointer.x, pointer.y, state.radius ?? 25, 0, Math.PI * 2); g.stroke(); }
    g.restore();

    const px = frameX(doc.frame, w);
    if (px >= left - 20) {
      g.strokeStyle = accent;
      g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(px, rulerH); g.lineTo(px, H); g.stroke();
      g.lineWidth = 1;
      g.fillStyle = accent;
      const label = state.seconds ? `${Number((doc.frame / fps).toFixed(2))}s` : String(doc.frame);
      const tw = Math.max(24, g.measureText(label).width + 8);
      g.fillRect(px - tw / 2, 1, tw, rulerH - 2);
      g.fillStyle = '#111';
      g.textAlign = 'center';
      g.fillText(label, px, rulerH / 2);
    }
    if (channelsEl) drawChannels(list);
    panel?.sync();
  };

  // ── The channel list
  const settingOf = (row, type) => () => app.op('anim.channels_setting_toggle', { type, row: rowIndex(row), area: AREA });
  const trackFlag = (row, name) => () => { if (row.track[name]) delete row.track[name]; else { if (name === 'solo') for (const x of row.target.anim.nlaTracks) delete x.solo; row.track[name] = true; } app.setFrame(app.doc.frame); app.commit(t('NLA Track', 'NLA 트랙')); };
  const mark = (on, name, title, testid, act) => h('button', { type: 'button', className: `channel-mark${on ? ' set' : ''}`, title, 'aria-pressed': String(Boolean(on)), dataset: { testid }, onClick: (e) => { e.stopPropagation(); act(); }, onDblclick: (e) => e.stopPropagation() }, icon(name, 11));
  const marksOf = (row, i) => {
    const id = (what) => `${kind}-${what}-${i}`;
    if (row.type === 'driver') return [mark(row.driver.mute, 'node-mute', t('Mute this driver', '드라이버 끄기'), id('mute'), () => { if (row.driver.mute) delete row.driver.mute; else row.driver.mute = true; changed(t('Driver', '드라이버')); })];
    if (row.type === 'action') return [mark(false, 'down', t('Push this action down onto a new track', '이 액션을 새 트랙으로 내려놓기'), id('push'), () => app.op('nla.action_pushdown', { ref: row.ref }))];
    if (row.type === 'track') return [mark(row.solo, 'bookmark', t('Only this track', '이 트랙만'), id('solo'), trackFlag(row, 'solo')), mark(row.mute, 'node-mute', t('Mute this track', '이 트랙 끄기'), id('mute'), settingOf(row, 'MUTE')), mark(row.lock, 'lock', t('Protect this track', '이 트랙 잠그기'), id('lock'), settingOf(row, 'PROTECT'))];
    if (kind === 'nla' || drivers()) return [];
    return [
      ...(row.type === 'curve' && kind === 'graph' ? [mark(row.hide, row.hide ? 'eye-off' : 'eye', t('Show this curve', '이 커브 보기'), id('hide'), () => { const all = animView(app.doc); if (!all.hidden && !row.hide) { (row.target.anim.meta ??= {})[row.path] = { ...row.target.anim.meta?.[row.path], hide: true }; } else if (row.hide) delete row.target.anim.meta[row.path].hide; app.commitSelection(); })] : []),
      ...(row.type === 'target' ? [] : [mark(row.mute, 'node-mute', t('Mute', '끄기'), id('mute'), settingOf(row, 'MUTE'))]),
      mark(row.lock, 'lock', t('Protect from editing', '편집 잠그기'), id('lock'), settingOf(row, 'PROTECT')),
    ];
  };
  const clickChannel = (row, e) => {
    const i = rowIndex(row);
    if (row.type === 'driver') { app.doc.animActive = { ref: row.ref, driver: row.index }; app.commitSelection(); panel?.reset(); return; }
    if (drivers()) return;
    if (row.type === 'group' && !e.shiftKey && !e.ctrlKey) app.op(row.closed ? 'anim.channels_expand' : 'anim.channels_collapse', { all: false, row: i, area: AREA });
    app.op(kind === 'nla' ? 'nla.channels_click' : 'anim.channels_click', { row: i, ...(kind === 'nla' ? { extend: e.shiftKey || e.ctrlKey } : { extend: e.ctrlKey && !e.shiftKey, extend_range: e.shiftKey && !e.ctrlKey, children_only: e.shiftKey && e.ctrlKey, area: AREA }) });
    redraw();
  };
  const renameAt = (i) => {
    const row = channels()[i];
    const label = channelList.children[i]?.querySelector('.channel-name');
    if (!row || !label || !['target', 'group', 'track'].includes(row.type)) return;
    const field = h('input', { type: 'text', className: 'channel-rename', value: row.label, dataset: { testid: `${kind}-rename` } });
    let over = false;
    const end = (keep) => { if (over) return; over = true; const name = field.value.trim(); field.remove(); channelKey = ''; if (keep && name && name !== row.label) app.op('anim.channels_rename', { name, row: i, area: AREA }); redraw(); };
    field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); });
    field.addEventListener('blur', () => end(true));
    for (const type of ['click', 'dblclick', 'pointerdown']) field.addEventListener(type, (e) => e.stopPropagation());
    label.replaceChildren(field);
    field.focus();
    field.select();
  };
  let channelKey = '';
  const activeIs = (row) => { const a = app.doc.animActive; return Boolean(a) && a.ref === row.ref && (row.type === 'driver' ? a.driver === row.index : row.type === 'curve' ? a.path === row.path : row.type === 'track' ? a.track === row.track.id : row.type === 'group' ? a.group === row.name : false); };
  const drawChannels = (list) => {
    channelList.style.transform = `translateY(${-state.scroll}px)`;
    const { text } = animView(app.doc);
    if (filterField.ownerDocument.activeElement !== filterField && filterField.value !== (text ?? '')) filterField.value = text ?? '';
    const key = JSON.stringify([list.map((c) => [labelOf(c), c.type, c.ref, c.path, c.index, c.level, c.closed, c.sel, c.mute, c.lock, c.solo, c.hide, c.color, c.broken, c.driver?.mute, activeIs(c)]), state.mode, app.language?.()]);
    if (key === channelKey || channelList.querySelector('.channel-rename')) return;
    channelKey = key;
    let curve = 0;
    channelList.replaceChildren(...list.map((c, i) => {
      const color = c.type === 'curve' ? cssColor(colorOf(c, curve++)) : c.color ? cssColor(c.color) : null;
      const folds = c.type === 'group' || (c.type === 'target' && !drivers() && (kind !== 'nla' || c.target.anim));
      return h('div', {
        className: `channel level-${c.level}${c.type === 'curve' || c.type === 'track' || c.type === 'driver' ? '' : ' group'}${c.sel ? ' picked' : ''}${activeIs(c) ? ' on' : ''}${c.mute ? ' muted' : ''}${c.broken ? ' broken' : ''}`,
        title: c.title ?? (c.broken ? t('Nothing has this property', '이 속성을 가진 것이 없습니다') : c.path ?? labelOf(c)), dataset: { channel: c.path ?? c.label, row: String(i) },
        onClick: (e) => clickChannel(c, e),
        onDblclick: () => renameAt(i),
        onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); if (!c.sel && !drivers()) clickChannel({ ...c, type: c.type }, { shiftKey: false, ctrlKey: true }); if (c.type === 'driver') clickChannel(c, e); openMenu(menus.context(c.type === 'driver' ? 'driver' : 'channel', c), e.clientX, e.clientY); },
      },
      folds ? h('button', { type: 'button', className: 'channel-fold', title: c.closed ? t('Expand', '펼치기') : t('Collapse', '접기'), dataset: { testid: `${kind}-fold-${i}` }, onClick: (e) => { e.stopPropagation(); app.op(c.closed ? 'anim.channels_expand' : 'anim.channels_collapse', { all: false, row: i, area: AREA }); } }, icon(c.closed ? 'right' : 'down', 9)) : null,
      color && kind === 'graph' ? h('i', { className: 'channel-color', style: { background: color } }) : null,
      h('span', { className: 'channel-name' }, labelOf(c)), h('span', { className: 'channel-marks' }, marksOf(c, i)));
    }));
    if (!list.length) channelList.append(h('div', { className: 'empty-note' }, text ? t('Nothing has this name', '이 이름을 가진 채널이 없습니다') : kind === 'nla' ? t('Select an object', '오브젝트를 선택하세요') : drivers() ? t('Select an object with a driver', '드라이버가 있는 오브젝트를 선택하세요') : t('Select a keyed object', '키가 있는 오브젝트를 선택하세요')));
  };
  channelsEl?.addEventListener('wheel', (e) => { e.preventDefault(); state.scroll = Math.max(0, state.scroll + (Math.abs(e.deltaY) > 40 ? Math.sign(e.deltaY) * ROW * 3 : e.deltaY)); redraw(); }, { passive: false });
  channelsEl?.addEventListener('pointerdown', (e) => {
    if (waiting !== 'channel-box' || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    waiting = null;
    const top = canvas.getBoundingClientRect().top;
    const from = rowAt(e.clientY - top);
    const up = (u) => { window.removeEventListener('pointerup', up, true); app.op('anim.channels_select_box', { ymin: from, ymax: rowAt(u.clientY - top), extend: u.shiftKey, deselect: u.ctrlKey, area: AREA }); cursor(); redraw(); };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('click', (c) => { c.stopPropagation(); }, { capture: true, once: true });
  }, true);

  const redraw = () => { dirty = true; app.requestFrame(); };
  const changed = (label) => { app.setFrame(app.doc.frame); app.commit(label); redraw(); panel?.reset(); };

  // ── Tools
  const perFrame = () => { const [w] = size(); return (state.end - state.start) / (w - left); };
  const perValue = () => { const [, H] = size(); return (state.vMax - state.vMin) / (H - rulerH); };
  const whole = (m, f) => (m.number != null ? m.number : m.ctrl || m.shift ? Math.round(f * 100) / 100 : Math.round(f));
  const fmt = (x) => String(Math.round(x * 1000) / 1000);
  const moveProps = (m) => {
    const frames = m.axis === 'y' ? 0 : whole(m, m.dx * perFrame());
    if (kind === 'nla') return { frames: Math.round(frames), tracks: m.axis === 'x' || m.number != null ? 0 : -Math.round(m.dy / ROW) };
    if (kind !== 'graph') return { frames };
    const value = m.axis === 'x' || (m.number != null && m.axis !== 'y') ? 0 : m.axis === 'y' && m.number != null ? m.number : -m.dy * perValue() * spread(activeCurve(app.doc));
    return { frames, value };
  };
  const moveText = (p) => [`${t('Frames', '프레임')} ${fmt(p.frames)}`, p.value != null ? `${t('Value', '값')} ${fmt(p.value)}` : '', p.tracks ? `${t('Tracks', '트랙')} ${p.tracks}` : ''].filter(Boolean).join(' · ');
  const specs = {
    move: () => ({ id: kind === 'nla' ? 'nla.move' : `${opArea}.keys_move`, axes: true, props: moveProps, text: moveText, empty: (p) => !p.frames && !p.value && !p.tracks }),
    duplicate: () => ({ id: `${opArea}.duplicate_move`, axes: true, props: (m) => { const p = moveProps(m); delete p.tracks; return p; }, text: moveText }),
    'duplicate-linked': () => ({ id: 'nla.duplicate_linked_move', props: (m) => ({ frames: moveProps(m).frames }), text: moveText }),
    scale: () => {
      const [w, H] = size();
      const x0 = frameX(app.doc.frame, w);
      const y0 = valueY(app.doc.graphCursor ?? 0, H);
      const start = pointer ?? { x: w / 2, y: H / 2 };
      const ratio = (now, from, at) => (Math.abs(from - at) < 4 ? 1 + (now - from) / 100 : (now - at) / (from - at));
      return {
        id: kind === 'nla' ? 'nla.scale' : `${opArea}.keys_scale`, axes: kind === 'graph', text: (p) => [`× ${fmt(p.factor)}`, p.value != null ? `${t('Value', '값')} × ${fmt(p.value)}` : ''].filter(Boolean).join(' · '),
        props: (m) => {
          const kx = m.number ?? ratio(start.x + m.dx, start.x, x0);
          if (kind !== 'graph') return { factor: kind === 'nla' ? Math.max(0.01, kx) : kx };
          const ky = m.number ?? ratio(start.y + m.dy, start.y, y0);
          return { factor: m.axis === 'y' ? 1 : kx, value: m.axis === 'x' ? 1 : m.axis === 'y' ? ky : m.number ?? kx };
        },
      };
    },
    extend: () => { const [w] = size(); const side = (pointer?.x ?? w) >= frameX(app.doc.frame, w) ? 'RIGHT' : 'LEFT'; return { id: `${opArea}.keys_extend`, axes: kind === 'graph', props: (m) => { const p = moveProps(m); return { side, frames: Math.round(p.frames), ...(p.value != null ? { value: p.value } : {}) }; }, text: moveText, empty: (p) => !p.frames && !p.value }; },
    'marker-move': () => ({ id: 'marker.move', props: (m) => ({ frames: Math.round(m.number ?? m.dx * perFrame()), local: localMarkers() }), text: moveText, empty: (p) => !p.frames }),
    'marker-duplicate': () => ({ id: 'marker.duplicate', props: (m) => ({ frames: Math.round(m.number ?? m.dx * perFrame()), local: localMarkers() }), text: moveText }),
    decimate: () => ({ id: 'graph.decimate', props: (m) => ({ mode: 'RATIO', factor: Math.max(0, Math.min(1, m.number ?? 1 / 3 + m.dx / 400)) }), text: (p) => `${Math.round(p.factor * 100)}%` }),
    time_offset: () => ({ id: 'graph.time_offset', props: (m) => ({ frame_offset: m.number ?? Math.round(m.dx * perFrame() * 10) / 10 }), text: (p) => `${fmt(p.frame_offset)} ${t('frames', '프레임')}` }),
  };
  const slider = (id) => {
    const { props } = getOp(`graph.${id}`);
    const p = props.find((x) => x.name === 'factor') ?? props.find((x) => x.name === 'cutoff_frequency');
    if (!p) return null;
    const whole = p.name === 'factor';
    return { id: `graph.${id}`, props: (m) => { const v = m.number ?? p.def + (m.ctrl ? Math.round(m.dx / 20) * 20 : m.dx) / 200; return { [p.name]: Math.max(p.min ?? -Infinity, Math.min(p.max ?? Infinity, v)) }; }, text: (x) => (whole ? `${Math.round(x.factor * 100)}%` : `${nameOf(p)} ${fmt(x[p.name])}`) };
  };
  const cursor = () => { canvas.style.cursor = waiting === 'circle' ? 'none' : waiting ? 'crosshair' : ''; if (channelsEl) channelsEl.style.cursor = waiting === 'channel-box' ? 'crosshair' : ''; };
  const HINTS = { box: ['Drag a box · Shift adds, Ctrl takes away', '상자를 끌어 그리세요 · Shift 더하기, Ctrl 빼기'], circle: ['Paint over keys · Shift takes away · wheel changes the size · Enter or right click ends', '키 위를 칠하세요 · Shift 빼기 · 휠로 크기 · Enter 나 오른쪽 클릭으로 끝'], lasso: ['Draw round the keys', '키 둘레를 그리세요'], preview: ['Drag from the first to the last frame', '첫 프레임에서 끝 프레임까지 끄세요'], insert: ['Click where the key goes', '키를 놓을 곳을 누르세요'], 'channel-box': ['Drag over the channel list · Shift adds, Ctrl takes away', '채널 목록 위를 끄세요 · Shift 더하기, Ctrl 빼기'] };
  const await_ = (what) => { waiting = what; const hint = HINTS[what] ?? HINTS.box; app.status(`${t(...hint)} · ${t('Esc cancels', 'Esc 취소')}`); cursor(); redraw(); };
  const stopWaiting = () => { if (!waiting) return false; waiting = null; app.status(''); cursor(); redraw(); return true; };
  const tool = (name, { release = false, at = null, done = null } = {}) => {
    if (app.animTool || drag) return;
    if (['box', 'box-axis', 'circle', 'lasso', 'insert', 'preview', 'channel-box', 'marker-box'].includes(name)) { await_(name); return; }
    const spec = specs[name]?.() ?? (SLIDER_TOOLS[name] || getOp(`graph.${name}`) ? slider(name) : null);
    if (!spec || !app.canRun(spec.id)) return;
    const [w, H] = size();
    startTool(app, canvas, { ...spec, release, done }, at ?? pointer ?? { x: (left + w) / 2, y: H / 2 });
  };

  // ── The view
  const fitFrames = (a, b) => { const pad = Math.max(1, (b - a) * 0.05); state.start = a - pad; state.end = b + pad; };
  const fitValues = (values) => { if (!values.length) return; const [min, max] = [Math.min(...values), Math.max(...values)]; const pad = Math.max(0.5, (max - min) * 0.15); state.vMin = min - pad; state.vMax = max + pad; };
  /** The points to fit in, as [frame, height]: keys (those selected, with `only`), their handles in the graph, and what of them lies in the preview range when there is one. */
  const keyPoints = (list, only, { include_handles: handles = true, use_preview_range: inRange = false } = {}) => {
    const range = inRange ? app.doc.previewRange : null;
    return list.flatMap((c) => {
      const height = heightOf(c) ?? ((v) => v);
      const at = (f, v) => [toScene(c.target, f), height(v)];
      if (c.samples) return c.samples.values.map((v, i) => at(c.samples.start + i, v));
      return c.keys.filter((k) => !only || anySelected(k)).flatMap((k) => [at(k.f, k.v), ...(kind === 'graph' && handles && (k.interp ?? 'BEZIER') === 'BEZIER' ? [k.hl, k.hr].filter(Boolean).map((p) => at(...p)) : [])]);
    }).filter(([f]) => !range || (f >= range[0] && f <= range[1]));
  };
  const view = {
    all(p) {
      const { doc } = app;
      if (kind === 'timeline') fitFrames(...(doc.previewRange ?? [doc.frameStart, doc.frameEnd]));
      else if (kind === 'nla') { const strips = channels().flatMap((r) => r.strips ?? []); if (strips.length) fitFrames(Math.min(...strips.map((s) => s.start)), Math.max(...strips.map((s) => s.end))); else { state.start = doc.frameStart - 10; state.end = doc.frameEnd + 10; } state.scroll = 0; } else {
        const points = drivers() ? [] : keyPoints(shownCurves(doc, kind === 'graph'), false, p);
        const frames = points.map((p) => p[0]);
        if (frames.length) fitFrames(Math.min(...frames), Math.max(...frames)); else { state.start = doc.frameStart - 10; state.end = doc.frameEnd + 10; }
        fitValues(points.map((p) => p[1]));
        if (kind === 'dopesheet') state.scroll = 0;
      }
      redraw();
    },
    selected(p) {
      const { doc } = app;
      if (kind === 'nla') { const list = channels(); const rows = list.map((r, i) => [r, i]).filter(([r]) => r.strips?.some((s) => s.sel)); const strips = rows.flatMap(([r]) => r.strips.filter((s) => s.sel)); if (!strips.length) return false; fitFrames(Math.min(...strips.map((s) => s.start)), Math.max(...strips.map((s) => s.end))); showRow(rows[0][1]); redraw(); return true; }
      const points = keyPoints(shownCurves(doc, kind === 'graph'), true, p);
      if (!points.length) return false;
      fitFrames(Math.min(...points.map((p) => p[0])), Math.max(...points.map((p) => p[0])));
      fitValues(points.map((p) => p[1]));
      redraw();
      return true;
    },
    frame() { const half = (state.end - state.start) / 2; state.start = app.doc.frame - half; state.end = app.doc.frame + half; redraw(); },
    range() { const { doc } = app; const [a, b] = doc.previewRange ?? [doc.frameStart, doc.frameEnd]; state.start = a; state.end = b; redraw(); },
    /** The curves of some channels in full. */
    channels(rows, p) {
      const list = rows.flatMap((r) => (r.type === 'curve' ? [r] : shownCurves(app.doc, kind === 'graph').filter((c) => c.target === r.target && (r.type !== 'group' || c.group === r.name))));
      const points = keyPoints(list, false, p);
      if (kind === 'nla') { const strips = rows.flatMap((r) => r.strips ?? channels().filter((x) => x.type === 'track' && x.target === r.target).flatMap((x) => x.strips)); if (!strips.length) return false; fitFrames(Math.min(...strips.map((s) => s.start)), Math.max(...strips.map((s) => s.end))); redraw(); return true; }
      if (!points.length) return false;
      fitFrames(Math.min(...points.map((p) => p[0])), Math.max(...points.map((p) => p[0])));
      fitValues(points.map((p) => p[1]));
      showRow(rowIndex(rows[0]));
      redraw();
      return true;
    },
  };
  const showRow = (i) => { const [, H] = size(); if (i < 0) return; const y = i * ROW; if (y < state.scroll) state.scroll = y; else if (y + ROW > state.scroll + H - rulerH - MARK) state.scroll = y + ROW - (H - rulerH - MARK); };

  const api = {
    state, redraw, tool, view, changed, rowIndex, localMarkers,
    channels, drivers,
    focusFilter: () => { filterField.focus(); filterField.select(); },
    renameChannel: () => { const i = channels().findIndex((r) => r.sel && ['track', 'group'].includes(r.type)); renameAt(i >= 0 ? i : channels().findIndex((r) => r.sel && r.type === 'target')); },
    renameMarker: () => { const m = markers().find((x) => x.sel); if (m) askOp(app, 'marker.rename', { values: { name: m.name, local: localMarkers() }, height: 140 }); },
  };
  const menus = animMenus(app, kind, api);
  const panel = hasPanel ? animPanel(app, kind, api) : null;
  root.append(h('div', { className: 'anim-row' }, holder, hasPanel ? sidePanel({ id: panelId, side: 'right', icon: `ed-${kind}`, title: () => (kind === 'nla' ? t('Strip', '스트립') : kind === 'graph' ? t('F-Curve', 'F-커브') : t('Action', '액션')), body: panel.body, store: state, onChange: () => { redraw(); } }) : null));
  el.append(root);

  // ── Pointer
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; };
  const scrub = (p) => { const [a, b] = [xFrame(p.x, p.w), app.doc.fps || 24]; app.setFrame(p.seconds ? Math.round(a / b) * b : Math.round(a)); };
  const run = (id, props) => { app.ctx.graphHeight = heightOf; return app.op(id, props); };
  /** What is under the pointer: { row, key, side } in the graph, { row, frame } on a row of keys. */
  const hitKey = (p) => {
    if (kind === 'graph') {
      if (drivers()) return null;
      const list = channels().filter((c) => c.type === 'curve' && !c.lock);
      const first = activeCurve(app.doc);
      // Where curves cross, the one worked on comes first.
      list.sort((a, b) => Number(b.path === first?.path && b.target === first.target) - Number(a.path === first?.path && a.target === first.target));
      let best = null;
      const see = (row, key, side, f, v, reach) => { const height = heightOf(row) ?? ((x) => x); const d = Math.hypot(frameX(toScene(row.target, f), p.w) - p.x, valueY(height(v), p.h) - p.y); if (d < reach && d < (best?.d ?? Infinity) - 1e-6) best = { row, key, side, d }; };
      for (const row of list) for (const k of row.keys) see(row, k, null, k.f, k.v, 7);
      if (!best) for (const row of list) for (const k of row.keys) if (handlesShown(k)) { see(row, k, 'L', ...k.hl, 7); see(row, k, 'R', ...k.hr, 7); }
      return best;
    }
    if (kind === 'nla') return null;
    const row = kind === 'timeline' ? null : channels()[Math.floor(rowAt(p.y))];
    if (!row && kind !== 'timeline') return null;
    let best = null;
    for (const c of row ? insideRow(row) : shownCurves(app.doc)) for (const k of c.keys) { const f = toScene(c.target, k.f); const d = Math.abs(frameX(f, p.w) - p.x); if (d < 6 && d < (best?.d ?? Infinity)) best = { row, frame: f, d }; }
    if (best) best.sel = (row ? insideRow(row) : shownCurves(app.doc)).some((c) => c.keys.some((k) => k.sel && Math.abs(toScene(c.target, k.f) - best.frame) < 0.5));
    return best;
  };
  const hitStrip = (p) => { const row = channels()[Math.floor(rowAt(p.y))]; if (row?.type !== 'track') return null; const f = xFrame(p.x, p.w); const strip = row.strips.find((s) => f >= s.start && f <= s.end); return strip ? { row, strip } : null; };
  const hitMarker = (p) => { if (p.y < p.h - MARK) return null; let best = null; markers().forEach((m, index) => { const d = p.x - frameX(m.frame, p.w); if (d > -7 && d < 40 && Math.abs(d) < (best?.d ?? Infinity) && (d < 7 || d < 6 + m.name.length * 5)) best = { m, index, d: Math.abs(d) }; }); return best; };

  const moveView = (from, p) => {
    const shift = ((from.x - p.x) / (p.w - left)) * (from.end - from.start);
    state.start = from.start + shift;
    state.end = from.end + shift;
    if (kind === 'graph') {
      const vs = ((p.y - from.y) / (p.h - rulerH)) * (from.vMax - from.vMin);
      state.vMin = from.vMin + vs;
      state.vMax = from.vMax + vs;
    } else state.scroll = Math.max(0, (from.scroll ?? 0) - (p.y - from.y));
    redraw();
  };
  /** The graph zooms its values, the others their frames. */
  const zoomView = (from, dy) => {
    const k = Math.exp(dy * 0.01);
    const [a, b] = kind === 'graph' ? ['vMin', 'vMax'] : ['start', 'end'];
    const [mid, half] = [(from[a] + from[b]) / 2, ((from[b] - from[a]) / 2) * k];
    state[a] = mid - half;
    state[b] = mid + half;
    redraw();
  };
  const flat = createFlatView(app, holder, {
    inset: [left, rulerH], fixedY: kind !== 'graph', flatX: kind === 'timeline', all: () => view.all(),
    get: () => (kind === 'graph' ? { x0: state.start, x1: state.end, y0: state.vMin, y1: state.vMax } : { x0: state.start, x1: state.end, y0: -state.scroll - (size()[1] - rulerH), y1: -state.scroll }),
    set: (r) => { Object.assign(state, { start: r.x0, end: r.x1 }); if (kind === 'graph') Object.assign(state, { vMin: r.y0, vMax: r.y1 }); else state.scroll = Math.max(0, -r.y1); redraw(); },
    content: () => ({ x0: app.doc.frameStart - 10, x1: app.doc.frameEnd + 10, ...(kind === 'graph' ? { y0: state.vMin, y1: state.vMax } : { y0: kind === 'timeline' ? 0 : -(channels().length * ROW + MARK), y1: 0 }) }),
  });
  const clickKey = (hit, e, more = {}) => {
    const props = { extend: e.shiftKey, ...more };
    if (kind === 'graph') run('graph.clickselect', { ...props, ref: hit.row.ref, path: hit.row.path, frame: toScene(hit.row.target, hit.key.f), part: hit.side ? { L: 'LEFT', R: 'RIGHT' }[hit.side] : 'KEY' });
    else if (hit.row) run('action.clickselect', { ...props, row: rowIndex(hit.row), frame: hit.frame });
    else run('action.clickselect', { ...props, row: 0, ref: shownCurves(app.doc).find((c) => c.keys.some((k) => Math.abs(toScene(c.target, k.f) - hit.frame) < 0.5))?.ref, path: shownCurves(app.doc).find((c) => c.keys.some((k) => Math.abs(toScene(c.target, k.f) - hit.frame) < 0.5))?.path, frame: hit.frame, column: true });
  };
  const paintCircle = (p, sub) => {
    const op = getOp(`${opArea}.select_circle`);
    app.ctx.graphHeight = heightOf;
    op.exec(app.ctx, { ...defaultsOf(op), x: xFrame(p.x, p.w), y: kind === 'graph' ? yValue(p.y, p.h) : rowAt(p.y), scale_x: perFrame(), scale_y: kind === 'graph' ? perValue() : 1 / ROW, radius: state.radius ?? 25, mode: sub ? 'SUB' : 'ADD' });
    app.touch();
    redraw();
  };
  canvas.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    if (app.animTool) return;
    const p = pos(e);
    pointer = p;
    canvas.setPointerCapture(e.pointerId);
    if (waiting) {
      const what = waiting;
      if (what === 'circle') { if (e.button === 0) { drag = { kind: 'circle' }; paintCircle(p, e.shiftKey || e.ctrlKey); } else if (e.button === 2) stopWaiting(); return; }
      stopWaiting();
      if (e.button !== 0) return;
      if (what === 'insert') { run('graph.click_insert', { frame: Math.round(xFrame(p.x, p.w)), value: yValue(p.y, p.h), extend: e.shiftKey }); return; }
      drag = what === 'lasso' ? { kind: 'lasso', points: [[p.x, p.y]] } : { kind: 'box', what, x: p.x, y: p.y, px: p.x, py: p.y, moved: false };
      return;
    }
    const hit = p.y >= rulerH && e.button === 0 ? hitKey(p) : null;
    if (e.altKey && hit && !hit.side) { clickKey(hit, e, { column: true }); return; }
    const from = { x: p.x, y: p.y, start: state.start, end: state.end, vMin: state.vMin, vMax: state.vMax, scroll: state.scroll };
    if (flatNav(app, e, { pan: (dx, dy) => moveView(from, { ...p, x: p.x + dx, y: p.y + dy }), zoom: (dy) => zoomView(from, dy) })) return;
    if (e.button !== 0) return;
    if (p.y < rulerH) { if (e.ctrlKey) drag = { kind: 'box', what: 'preview', x: p.x, y: rulerH, px: p.x, py: p.h, moved: false }; else { drag = { kind: 'scrub' }; scrub({ ...p, seconds: e.shiftKey }); } return; }
    const marker = hitMarker(p);
    if (marker) {
      const props = { index: marker.index, extend: e.shiftKey, camera: e.ctrlKey, local: localMarkers() };
      const had = marker.m.sel;
      if (!had || e.shiftKey) app.op('marker.select', props);
      if (!e.shiftKey) tool('marker-move', { release: true, at: p, done: (moved) => { if (!moved && had) app.op('marker.select', props); } });
      return;
    }
    if (kind === 'nla') {
      const found = hitStrip(p);
      if (found) {
        const props = { ref: found.row.ref, strip: found.strip.id, extend: e.shiftKey };
        const had = found.strip.sel;
        if (!had || e.shiftKey) app.op('nla.click_select', props);
        if (!e.shiftKey) tool('move', { release: true, at: p, done: (moved) => { if (!moved && had) app.op('nla.click_select', props); } });
        redraw();
        return;
      }
    }
    if (hit?.side) {
      // A handle follows the pointer by itself; its key and the other side stay as chosen.
      drag = { kind: 'handle', hit, extend: e.shiftKey };
      return;
    }
    if (hit && !drivers()) {
      const had = hit.key ? hit.key.sel : hit.sel;
      if (!had || e.shiftKey) clickKey(hit, e);
      if (!e.shiftKey) tool('move', { release: true, at: p, done: (moved) => { if (!moved && had) clickKey(hit, { shiftKey: false }); } });
      redraw();
      return;
    }
    if (kind === 'graph' && e.ctrlKey && !e.shiftKey && !drivers()) { drag = { kind: 'lasso', points: [[p.x, p.y]], insert: true }; return; }
    if (e.ctrlKey && kind !== 'nla' && kind !== 'timeline') { drag = { kind: 'lasso', points: [[p.x, p.y]] }; return; }
    if (kind === 'timeline') { drag = { kind: 'scrub' }; scrub(p); return; }
    // Empty space: a drag draws a box, a plain click moves the playhead.
    drag = { kind: 'box', what: 'plain', x: p.x, y: p.y, px: p.x, py: p.y, moved: false, extend: e.shiftKey };
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pos(e);
    pointer = p;
    if (waiting === 'circle') { if (drag?.kind === 'circle') paintCircle(p, e.shiftKey || e.ctrlKey); redraw(); return; }
    if (!drag) return;
    if (drag.kind === 'scrub') scrub({ ...p, seconds: e.shiftKey });
    else if (drag.kind === 'lasso') { const last = drag.points.at(-1); if (Math.hypot(p.x - last[0], p.y - last[1]) > 3) { drag.points.push([p.x, p.y]); redraw(); } } else if (drag.kind === 'box') {
      drag.px = p.x;
      drag.py = drag.what === 'preview' || drag.what === 'box-axis' ? p.h : p.y;
      if (drag.what === 'box-axis') drag.y = rulerH;
      if (Math.hypot(p.x - drag.x, drag.what === 'preview' ? 0 : p.y - drag.y) > 4) drag.moved = true;
      redraw();
    } else if (drag.kind === 'handle') {
      const { row, key, side } = drag.hit;
      const height = heightOf(row);
      const v = yValue(p.y, p.h);
      dragHandle(key, side, [toAction(row.target, xFrame(p.x, p.w)), height ? (v - height(0)) / ((height(1) - height(0)) || 1) : v]);
      drag.moved = true;
      app.setFrame(app.doc.frame);
      redraw();
    }
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    const p = pos(e);
    const mode = e.ctrlKey && d.what !== 'plain' ? 'SUB' : d.extend || e.shiftKey ? 'ADD' : 'SET';
    if (d.kind === 'circle') { app.commitSelection(); return; }
    if (d.kind === 'handle') {
      if (d.moved) app.commit(t('Move Handle', '핸들 이동')); else clickKey(d.hit, { shiftKey: d.extend });
      redraw();
      return;
    }
    if (d.kind === 'lasso') {
      if (d.points.length < 3) { if (d.insert) run('graph.click_insert', { frame: Math.round(xFrame(p.x, p.w)), value: yValue(p.y, p.h), extend: false }); redraw(); return; }
      run(`${opArea}.select_lasso`, { path: d.points.map(([x, y]) => [xFrame(x, p.w), kind === 'graph' ? yValue(y, p.h) : rowAt(y)]), mode: e.shiftKey ? 'ADD' : 'SET' });
      redraw();
      return;
    }
    if (d.kind === 'box') {
      const [a, b] = [xFrame(Math.min(d.x, d.px), p.w), xFrame(Math.max(d.x, d.px), p.w)];
      if (d.what === 'preview') { if (d.moved) app.op('anim.previewrange_set', { xmin: Math.round(a), xmax: Math.round(b) }); redraw(); return; }
      if (!d.moved) {
        if (d.what === 'plain') {
          if (kind === 'nla') app.op('nla.select_all', { action: 'DESELECT' }); else if (!drivers()) { const op = getOp(`${opArea}.clickselect`); op.exec(app.ctx, { ...defaultsOf(op), deselect_all: true }); app.commitSelection(); }
          if (kind === 'graph' && !drivers()) app.op('graph.cursor_set', { frame: Math.round(xFrame(p.x, p.w)), value: yValue(p.y, p.h) }); else scrub(p);
        }
        redraw();
        return;
      }
      if (d.what === 'marker-box') app.op('marker.select_box', { xmin: a, xmax: b, mode, local: localMarkers() });
      else if (!drivers()) {
        const [y0, y1] = [Math.min(d.y, d.py), Math.max(d.y, d.py)];
        const range = kind === 'graph' ? { ymin: yValue(y1, p.h), ymax: yValue(y0, p.h) } : { ymin: rowAt(y0), ymax: rowAt(y1) };
        run(`${opArea}.select_box`, { xmin: a, xmax: b, ...range, axis_range: d.what === 'box-axis' || kind === 'timeline', mode });
      }
      redraw();
      return;
    }
    redraw();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', () => { drag = null; redraw(); });
  canvas.addEventListener('dblclick', (e) => { const p = pos(e); if (hitMarker(p)) api.renameMarker(); else if (kind === 'nla' && hitStrip(p)) app.op('nla.tweakmode_enter'); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (waiting === 'circle') { state.radius = Math.max(4, Math.min(300, (state.radius ?? 25) * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); redraw(); return; }
    const r = canvas.getBoundingClientRect();
    const w = flatWheel(app, e);
    if (!w) return;
    if (!w.zoom) { moveView({ ...state, x: 0, y: 0 }, { x: w.dx, y: w.dy, w: r.width, h: r.height }); return; }
    const f = xFrame(e.clientX - r.left, r.width);
    const k = 1 / w.zoom;
    state.start = f - (f - state.start) * k;
    state.end = f + (state.end - f) * k;
    redraw();
  }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (app.animTool || waiting) return;
    const p = pos(e);
    const marker = hitMarker(p);
    const strip = kind === 'nla' ? hitStrip(p) : null;
    const hit = kind === 'nla' || p.y < rulerH ? null : hitKey(p);
    if (marker && !marker.m.sel) app.op('marker.select', { index: marker.index, local: localMarkers() });
    if (strip && !strip.strip.sel) app.op('nla.click_select', { ref: strip.row.ref, strip: strip.strip.id });
    if (hit && !(hit.key ? anySelected(hit.key) : hit.sel)) clickKey(hit, { shiftKey: false });
    const row = kind === 'nla' ? channels()[Math.floor(rowAt(p.y))] : null;
    openMenu(menus.context(marker ? 'marker' : strip ? 'strip' : hit ? 'key' : drivers() ? 'driver' : row ? 'track' : 'empty'), e.clientX, e.clientY);
  });

  // ── Header
  let syncHeader = () => {};
  let setMode = (mode) => { state.mode = mode; redraw(); };
  const header = (hdr) => {
    const frameField = h('span', { className: 'frame-holder' });
    const startField = h('span', {});
    const endField = h('span', {});
    const hdrBtn = (name, title, id, onClick) => h('button', { type: 'button', className: 'hdr-btn', title, dataset: { testid: `${id}-${kind}` }, onClick }, icon(name, 13));
    const playBtn = hdrBtn(app.playing ? 'pause' : 'play', t('Play / pause (Space)', '재생/일시정지 (스페이스)'), 'play', () => app.togglePlay());
    const modeButtons = kind === 'graph' ? [['FCURVES', t('F-Curves', 'F-커브')], ['DRIVERS', t('Drivers', '드라이버')]].map(([mode, label]) => h('button', { type: 'button', className: `hdr-btn${state.mode === mode ? ' on' : ''}`, dataset: { testid: `graph-mode-${mode}`, mode }, onClick: () => setMode(mode) }, label)) : [];
    setMode = (mode) => { state.mode = mode; panel?.reset(); channelKey = ''; for (const b of modeButtons) b.classList.toggle('on', b.dataset.mode === mode); redraw(); };
    const titles = [
      ['view', t('View', '뷰'), flat.withItems(menus.viewMenu)], ...(kind === 'timeline' ? [] : [['select', t('Select', '선택'), menus.selectMenu]]),
      ['marker', t('Marker', '마커'), menus.markerMenu],
      ...(kind === 'timeline' ? [['keying', t('Keying', '키잉'), menus.keyingMenu]] : kind === 'nla' ? [['add', t('Add', '추가'), menus.addMenu], ['channel', t('Track', '트랙'), menus.channelMenu], ['strip', t('Strip', '스트립'), menus.stripMenu], ['action', t('Action', '액션'), menus.actionMenu]]
        : [['channel', t('Channel', '채널'), menus.channelMenu], ['key', t('Key', '키'), () => (drivers() ? menus.driverMenu() : menus.keyMenu())], ...(kind === 'dopesheet' ? [['action', t('Action', '액션'), menus.actionMenu]] : [])]),
    ];
    const ICON = { view: 'eye', select: 'tool-select', marker: 'marker', keying: 'key', add: 'add', channel: 'data', strip: 'ed-nla', key: 'keyframe', action: 'ed-dopesheet' };
    const menuTitles = titles.map(([id, label, items]) => menuTitle(label, items, `menu-${kind}-${id}`));
    // One menu in place of them all where the header is too narrow.
    const short = menuTitle(t('Menu', '메뉴'), () => titles.map(([id, label, items]) => ({ label, icon: ICON[id], testid: `menu-${kind}-${id}`, items: items() })), `menu-${kind}-all`);
    short.classList.add('hdr-short');
    const group = h('span', { className: 'hdr-menus' }, menuTitles);
    const ends = h('span', { className: 'hdr-group hdr-ends' }, h('span', { className: 'hdr-label' }, t('Start', '시작')), startField, h('span', { className: 'hdr-label' }, t('End', '끝')), endField);
    hdr.append(
      short, group,
      ...(kind === 'nla' ? [h('button', { type: 'button', className: 'hdr-btn', title: t('Push the action down onto a new track', '액션을 새 트랙으로 내려놓기'), dataset: { testid: 'nla-push' }, onClick: () => app.op('nla.push_down') }, icon('down', 12), t('Push Down', '내려놓기'))] : []),
      ...(modeButtons.length ? [h('span', { className: 'hdr-group' }, modeButtons)] : []),
      h('span', { className: 'hdr-fill' }),
      h('span', { className: 'hdr-group hdr-play' },
        hdrBtn('first', t('Jump to start', '처음으로'), 'frame-first', () => app.setFrame((app.doc.previewRange ?? [app.doc.frameStart])[0])),
        hdrBtn('prev', t('Previous frame', '이전 프레임'), 'frame-prev', () => app.setFrame(app.doc.frame - 1)),
        playBtn,
        hdrBtn('next', t('Next frame', '다음 프레임'), 'frame-next', () => app.setFrame(app.doc.frame + 1)),
        hdrBtn('last', t('Jump to end', '끝으로'), 'frame-last', () => app.setFrame(app.doc.previewRange?.[1] ?? app.doc.frameEnd))),
      frameField,
      h('span', { className: 'hdr-fill' }),
      ends,
    );
    // Swap the icon only when the state flips: replacing it every frame while playing removes the
    // element under the pointer between press and release, so the click (pause) never fires.
    let shownPlaying = app.playing;
    syncHeader = () => {
      const { doc } = app;
      if (shownPlaying !== app.playing) { shownPlaying = app.playing; playBtn.replaceChildren(icon(app.playing ? 'pause' : 'play', 13)); }
      if (app.widgetActive(hdr)) return;
      // With a preview range on, the two fields are its ends.
      const preview = doc.previewRange;
      const ended = (i, name) => ({ value: preview ? preview[i] : doc[name], int: true, step: 1, testid: `${i ? 'frame-end' : 'frame-start'}-${kind}`, onChange: (v, final) => { if (doc.previewRange) doc.previewRange[i] = v; else doc[name] = v; app.changed(i ? 'Frame End' : 'Frame Start', final); } });
      ends.classList.toggle('preview', Boolean(preview));
      frameField.replaceChildren(numField({ value: doc.frame, int: true, step: 1, testid: `frame-${kind}`, onChange: (v) => app.setFrame(v) }));
      startField.replaceChildren(numField(ended(0, 'frameStart')));
      endField.replaceChildren(numField(ended(1, 'frameEnd')));
    };
    syncHeader();
  };
  const ro = new ResizeObserver(redraw);
  ro.observe(holder);

  // ── Keys
  const popup = (items) => { const r = canvas.getBoundingClientRect(); const p = pointer ?? { x: r.width / 2, y: 60 }; openMenu(items.filter((x) => x), r.left + p.x, r.top + p.y); return true; };
  const overMarkers = () => Boolean(pointer && pointer.y >= size()[1] - MARK && markers().some((m) => m.sel));
  let overChannels = false;
  channelsEl?.addEventListener('pointerenter', () => { overChannels = true; });
  channelsEl?.addEventListener('pointerleave', () => { overChannels = false; });
  canvas.addEventListener('pointerleave', () => { if (!drag) { pointer = null; if (waiting === 'circle') redraw(); } });
  const onKey = (e) => {
    if (!app.animTool && flat.onKey(e)) return true;
    const { key: raw, shiftKey: shift, altKey: alt } = e;
    const key = raw.length === 1 ? raw.toLowerCase() : raw;
    const ctrl = e.ctrlKey || e.metaKey;
    const combo = `${ctrl ? 'C-' : ''}${alt ? 'A-' : ''}${shift ? 'S-' : ''}${e.code?.startsWith('Numpad') ? `Num${{ NumpadAdd: '+', NumpadSubtract: '-', NumpadDecimal: '.', Numpad0: '0' }[e.code] ?? key}` : key}`;
    const go = (id, props = {}) => { if (!getOp(id) || !app.canRun(id)) return false; run(id, props); redraw(); return true; };
    const mine = (id, props) => go(`${opArea}.${id}`, props);
    const use = (name) => { tool(name); return true; };
    if (waiting && (raw === 'Escape' || raw === 'Enter')) return stopWaiting();
    if (drag && raw === 'Escape') { drag = null; redraw(); return true; }
    const nla = kind === 'nla';
    const graph = kind === 'graph';
    const keys = !nla && !drivers();
    const sheet = kind !== 'timeline';
    const channel = (id, props = {}) => go(`anim.${id}`, { ...props, area: AREA });
    switch (combo) {
      case 'Home': view.all(); return true;
      case 'Num.': return overChannels ? go('anim.channels_view_selected', { area: AREA }) : view.selected() || true;
      case 'Num0': view.frame(); return true;
      case 'p': return use('preview');
      case 'A-p': return go('anim.previewrange_clear');
      case 'C-A-p': return mine('previewrange_set');
      case 'm': return go('marker.add', { local: localMarkers() });
      case 'C-b': return go('marker.camera_bind');
      case 'F2': if (overMarkers()) api.renameMarker(); else if (sheet) api.renameChannel(); return true;
      case 'ArrowUp': return go(graph ? 'graph.keyframe_jump' : 'screen.keyframe_jump', { next: true }) || jump(1);
      case 'ArrowDown': return go(graph ? 'graph.keyframe_jump' : 'screen.keyframe_jump', { next: false }) || jump(-1);
      case 'C-f': if (sheet) api.focusFilter(); return sheet;
      default:
    }
    if (overMarkers()) {
      const local = localMarkers();
      if (combo === 'g') return use('marker-move');
      if (combo === 'S-d') return use('marker-duplicate');
      if (combo === 'x' || combo === 'Delete') return go('marker.delete', { local });
      if (combo === 'a') return go('marker.select_all', { action: 'SELECT', local });
      if (combo === 'A-a') return go('marker.select_all', { action: 'DESELECT', local });
      if (combo === 'b') return use('marker-box');
    }
    if (sheet && overChannels && !drivers()) {
      switch (combo) {
        case 'a': return channel('channels_select_all', { action: 'SELECT' });
        case 'A-a': return channel('channels_select_all', { action: 'DESELECT' });
        case 'C-i': return channel('channels_select_all', { action: 'INVERT' });
        case 'b': return use('channel-box');
        case 'x': case 'Delete': return channel('channels_delete');
        default:
      }
    }
    if (sheet && !drivers()) {
      switch (combo) {
        case 'S-w': return channel('channels_setting_toggle');
        case 'C-S-w': return channel('channels_setting_enable');
        case 'A-w': return channel('channels_setting_disable');
        case 'Num+': return channel('channels_expand', { all: false });
        case 'Num-': return channel('channels_collapse', { all: false });
        case 'PageUp': return nla && !overChannels ? go('nla.move_up') : channel('channels_move', { direction: 'UP' });
        case 'PageDown': return nla && !overChannels ? go('nla.move_down') : channel('channels_move', { direction: 'DOWN' });
        case 'S-PageUp': return channel('channels_move', { direction: 'TOP' });
        case 'S-PageDown': return channel('channels_move', { direction: 'BOTTOM' });
        default:
      }
    }
    if (nla) {
      switch (combo) {
        case 'a': return go('nla.select_all', { action: 'SELECT' });
        case 'A-a': return go('nla.select_all', { action: 'DESELECT' });
        case 'C-i': return go('nla.select_all', { action: 'INVERT' });
        case 'b': return use('box');
        case 'A-b': return use('box-axis');
        case '[': return go('nla.select_leftright', { mode: 'LEFT' });
        case ']': return go('nla.select_leftright', { mode: 'RIGHT' });
        case 'g': return use('move');
        case 's': return use('scale');
        case 'S-d': return use('duplicate');
        case 'A-d': return use('duplicate-linked');
        case 'y': return go('nla.split');
        case 'x': case 'Delete': return go('nla.delete');
        case 'Tab': return app.doc.tweaking || channels().some((r) => r.target.anim?.tweak) ? go('nla.tweakmode_exit') : go('nla.tweakmode_enter');
        case 'S-Tab': return channels().some((r) => r.target.anim?.tweak) ? go('nla.tweakmode_exit', { isolate_action: true }) : go('nla.tweakmode_enter', { isolate_action: true });
        case 'C-a': return go('nla.apply_scale');
        case 'A-s': return go('nla.clear_scale');
        case 'A-f': return go('nla.swap');
        case 'u': return go('nla.make_single_user');
        case 'h': return go('nla.mute_toggle');
        case 'C-g': return go('nla.meta_add');
        case 'C-A-g': return go('nla.meta_remove');
        case 'S-a': return popup(menus.short.addAction());
        case 'S-t': return go('nla.transition_add');
        case 'S-k': return go('nla.soundclip_add');
        case 'S-s': return popup(menus.short.snap());
        case 'i': return go('anim.keyframe_insert');
        default: return false;
      }
    }
    if (!keys) { if (combo === 'A-a' || combo === 'a') return true; return false; }
    if (kind === 'timeline') {
      switch (combo) {
        case 'i': return go('anim.keyframe_insert');
        case 'A-i': return go('anim.keyframe_delete');
        case 'k': return go('anim.keyframe_insert_menu');
        case 'x': case 'Delete': return shownCurves(app.doc).some((c) => c.keys.some((k) => k.sel)) ? go('action.delete') : go('anim.keyframe_delete');
        default:
      }
    }
    switch (combo) {
      case 'a': return mine('select_all', { action: 'SELECT' });
      case 'A-a': return mine('select_all', { action: 'DESELECT' });
      case 'C-i': return mine('select_all', { action: 'INVERT' });
      case 'b': return use('box');
      case 'A-b': return use('box-axis');
      case 'c': return use('circle');
      case 'k': return mine('select_column', { mode: 'KEYS' });
      case 'C-k': return mine('select_column', { mode: 'CFRA' });
      case 'S-k': return mine('select_column', { mode: 'MARKERS_COLUMN' });
      case 'A-k': return mine('select_column', { mode: 'MARKERS_BETWEEN' });
      case '[': return mine('select_leftright', { mode: 'LEFT' });
      case ']': return mine('select_leftright', { mode: 'RIGHT' });
      case 'C-Num+': return mine('select_more');
      case 'C-Num-': return mine('select_less');
      case 'l': return mine('select_linked');
      case 'g': return use('move');
      case 's': return use('scale');
      case 'e': return use('extend');
      case 'S-d': return use('duplicate');
      case 'x': case 'Delete': return mine('delete');
      case 'C-c': return mine('copy');
      case 'C-v': return mine('paste');
      case 'C-S-v': return mine('paste', { flipped: true });
      case 'i': return popup(menus.short.insert());
      case 't': return popup(menus.short.interpolation());
      case 'C-e': return popup(menus.short.easing());
      case 'v': return popup(menus.short.handles());
      case 'S-e': return popup(menus.short.extrapolation());
      case 'S-s': return popup(menus.short.snap());
      case 'C-m': return popup(menus.short.mirror());
      case 'S-A-o': case 'A-S-o': return mine('bake_keys');
      case 'r': return graph ? false : popup(menus.short.keyType());
      case 'C-g': return overChannels ? channel('channels_group') : mine('frame_jump');
      case 'C-A-g': return channel('channels_ungroup');
      case 'Tab': return sheet ? channel('channels_editable_toggle') : false;
      default:
    }
    if (graph) {
      switch (combo) {
        case 'A-d': return popup(menus.short.blend());
        case 'C-d': return use('breakdown');
        case 'A-e': return use('ease');
        case 'A-o': return go('graph.gaussian_smooth');
        case 'h': return go('graph.hide');
        case 'S-h': return go('graph.hide', { unselected: true });
        case 'A-h': return go('graph.reveal');
        default:
      }
    }
    return false;
  };
  /** To the next key of what is selected, or the one before. */
  const jump = (way) => {
    const { doc } = app;
    const frames = shownCurves(doc).flatMap((c) => c.keys.map((k) => toScene(c.target, k.f))).filter((f) => (way > 0 ? f > doc.frame + 0.01 : f < doc.frame - 0.01));
    if (frames.length) app.setFrame(way > 0 ? Math.min(...frames) : Math.max(...frames));
    return true;
  };
  const out = { state, view, tool, rows: channels, area: AREA, showRow, focusFilter: api.focusFilter, changed, frameX: (f) => frameX(f, size()[0]), valueY: (v) => valueY(v, size()[1]), rowY: (i) => rowTop(i) + ROW / 2, setMode: (mode) => setMode(mode) };
  root.addEventListener('pointerenter', () => { (app.lastAnim ??= {})[opArea] = out; app.lastAnim.last = out; });
  return {
    header,
    update() { syncHeader(); redraw(); },
    frame() { if (dirty) draw(); },
    onKey,
    dispose() { ro.disconnect(); flat.dispose(); app.animTool?.cancel(); root.remove(); },
    api: out,
  };
}

export const createTimeline = (app, el, area) => createAnimEditor(app, el, area, 'timeline');
export const createDopeSheet = (app, el, area) => createAnimEditor(app, el, area, 'dopesheet');
export const createGraph = (app, el, area) => createAnimEditor(app, el, area, 'graph');
export const createNLA = (app, el, area) => createAnimEditor(app, el, area, 'nla');
export { activeObject };
