// What the flat editors share beyond the mouse table: moving the view by operators and keys, zooming into a box, bars to scroll with, and the view that
// follows when something is dragged to its edge. The numbers are in core/view2dops.js.
import { boxed, edgeSpeed, panned, shaped, stepped } from '../core/view2dops.js';
import { getOp } from '../core/ops.js';
import { h, svg } from './dom.js';
import { nameOf, t } from './i18n.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const PAD = 20; // pixels of one unit of padding

/**
 * `el`: the element the view fills. `spec`: get(), set(rect), and as the editor needs them uniform (units are square), unit() (units of one pixel
 * at full size), host (what the marks go into when `el` is a canvas), inset ([left, top] pixels of `el` that are not the view), fixedY (heights do not zoom), flatX (nothing to move up and down), content() (all there is), all() (shows it), bars (false: none).
 */
export function createFlatView(app, el, spec) {
  let pointer = null;
  let tool = null;
  let lastEvent = null;
  const [left, top] = spec.inset ?? [0, 0];
  const frame = h('div', { className: 'flat-frame', style: { position: 'absolute', left: `${left}px`, top: `${top}px`, right: '0', bottom: '0', pointerEvents: 'none', overflow: 'hidden', zIndex: 5 } });
  const host = spec.host ?? el;
  host.append(frame);
  /** Beside a canvas, which can hold nothing itself, the frame lies over it. */
  const fit = () => { if (host !== el) Object.assign(frame.style, { left: `${el.offsetLeft + left}px`, top: `${el.offsetTop + top}px`, right: 'auto', bottom: 'auto', width: `${el.offsetWidth - left}px`, height: `${el.offsetHeight - top}px` }); };
  fit();
  const sized = new ResizeObserver(() => { fit(); drawBars(); });
  sized.observe(el);
  const size = () => ({ w: Math.max(1, frame.clientWidth), h: Math.max(1, frame.clientHeight) });
  const put = (r) => {
    if (!r || ![r.x0, r.x1, r.y0, r.y1].every(Number.isFinite) || r.x1 <= r.x0 || r.y1 <= r.y0) return false;
    const now = spec.get();
    const { w, h: high } = size();
    if (spec.fixedY) { const tall = now.y1 - now.y0; const mid = (r.y0 + r.y1) / 2; r = { ...r, y0: mid - tall / 2, y1: mid + tall / 2 }; }
    if (spec.uniform) r = shaped(r, { w, h: high }, [(now.x1 - now.x0) / w, (now.y1 - now.y0) / high]);
    spec.set(r);
    drawBars();
    return true;
  };
  const place = (e) => { const b = frame.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const win = () => el.ownerDocument.defaultView;

  // ─────────────── tools that hold the pointer
  const layer = svg('<svg class="flat-marks" data-testid="flat-marks" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6"></svg>');
  const hold = (hint, on) => {
    tool?.end(false);
    const w = win();
    const eat = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const move = (e) => { lastEvent = e; pointer = place(e); on.move?.(e); };
    const down = (e) => { eat(e); pointer = place(e); on.down?.(e); };
    const up = (e) => { if (on.up?.(e) !== undefined) eat(e); };
    const key = (e) => { if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return; eat(e); if (e.key === 'Escape') me.end(false); else if (e.key === 'Enter' || e.key === ' ') me.end(true); else on.key?.(e); };
    const menu = (e) => eat(e);
    const pairs = [['pointermove', move], ['pointerdown', down], ['pointerup', up], ['keydown', key], ['contextmenu', menu]];
    for (const [k, f] of pairs) w.addEventListener(k, f, true);
    const me = { end(ok) {
      if (tool !== me) return;
      tool = null;
      for (const [k, f] of pairs.slice(0, 4)) w.removeEventListener(k, f, true);
      w.setTimeout(() => w.removeEventListener('contextmenu', menu, true), 80);
      layer.replaceChildren();
      layer.remove();
      el.style.cursor = was;
      app.status('');
      on.end?.(ok);
    } };
    const was = el.style.cursor;
    el.style.cursor = on.cursor ?? 'crosshair';
    fit();
    frame.append(layer);
    tool = me;
    w.setTimeout(() => { if (tool === me) app.status(hint); });
    return me;
  };
  const box = ({ out = false } = {}) => {
    let from = null;
    let way = out;
    const draw = () => {
      const { w, h: high } = size();
      const p = pointer ?? [w / 2, high / 2];
      const line = 'stroke="var(--text)" stroke-dasharray="4 3"';
      layer.innerHTML = from ? `<rect x="${Math.min(from[0], p[0])}" y="${Math.min(from[1], p[1])}" width="${Math.abs(p[0] - from[0])}" height="${Math.abs(p[1] - from[1])}" fill="color-mix(in srgb, var(--accent) 15%, transparent)" ${line}/>` : `<path d="M0 ${p[1]}H${w}M${p[0]} 0V${high}" fill="none" ${line}/>`;
    };
    const me = hold(t('Pull a box to zoom into it; with the middle button, or with Ctrl, to zoom out. Esc cancels', '상자를 끌어 그 안으로 확대 · 가운데 버튼이나 Ctrl이면 축소 · Esc 취소'), {
      move: draw,
      down: (e) => { if (e.button === 2) { me.end(false); return; } from = [...pointer]; way = out || e.button === 1 || e.ctrlKey; draw(); },
      up: () => {
        if (!from) return undefined;
        const { h: high } = size();
        const [a, b] = [from, pointer];
        me.end(true);
        if (Math.abs(a[0] - b[0]) < 4 || Math.abs(a[1] - b[1]) < 4) return true;
        put(boxed(spec.get(), size(), { x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: high - Math.max(a[1], b[1]), y1: high - Math.min(a[1], b[1]) }, way));
        return true;
      },
    });
    draw();
    return true;
  };
  /** Moving or zooming with the pointer, started by a menu or a script: until a press. */
  const carry = (zooming) => {
    const was = spec.get();
    let from = null;
    const me = hold(zooming ? t('Move up and down to zoom; click to finish, Esc cancels', '위아래로 움직여 확대·축소 · 눌러서 끝 · Esc 취소') : t('Move to pan; click to finish, Esc cancels', '움직여 뷰 이동 · 눌러서 끝 · Esc 취소'), {
      cursor: zooming ? 'ns-resize' : 'grabbing',
      move: () => {
        from ??= [...pointer];
        const [dx, dy] = [pointer[0] - from[0], pointer[1] - from[1]];
        if (!zooming) { put(panned(was, size(), -dx, spec.flatX ? 0 : dy)); return; }
        const f = clamp((1 - Math.exp(dy / 150)) / 2, -5, 0.45);
        put(stepped(was, f, spec.fixedY ? 0 : f, [from[0] / size().w, 1 - from[1] / size().h]));
      },
      down: (e) => me.end(e.button !== 2),
      end: (ok) => { if (!ok) put(was); },
    });
    return true;
  };
  /** The view follows a pointer at its edge. `moved(event)` runs after each step, so that what is dragged can follow. Returns { move(e), stop() }. */
  const edge = (moved = () => {}, options = {}) => {
    const o = { inside_padding: 1, outside_padding: 0, ...options };
    let last = null;
    let since = null;
    let then = performance.now();
    let going = true;
    const w = win();
    const tick = () => {
      if (!going) return;
      w.requestAnimationFrame(tick);
      const now = performance.now();
      const dt = Math.min(0.1, (now - then) / 1000);
      then = now;
      if (!last) return;
      const { w: wide, h: high } = size();
      const [x, y] = place(last);
      const pad = o.inside_padding * PAD;
      const far = o.outside_padding * PAD;
      const gone = far > 0 && (x < -far || y < -far || x > wide + far || y > high + far);
      const beyond = gone ? [0, 0] : [x < pad ? x - pad : x > wide - pad ? x - wide + pad : 0, spec.flatX ? 0 : y < pad ? pad - y : y > high - pad ? high - pad - y : 0];
      if (!beyond[0] && !beyond[1]) { since = null; return; }
      since ??= now;
      // Farther out, it goes slower where asked to.
      const r = spec.get();
      const unit = spec.unit?.()?.[0] ?? null;
      const pace = o.zoom_influence && unit ? 1 + o.zoom_influence * (unit / ((r.x1 - r.x0) / wide) - 1) : 1;
      const [dx, dy] = beyond.map((b) => Math.sign(b) * edgeSpeed(Math.abs(b), (now - since) / 1000, o) * dt * pace);
      if (!dx && !dy) return;
      put(panned(r, size(), dx, dy));
      moved(last);
    };
    w.requestAnimationFrame(tick);
    return { move(e) { last = e; }, stop() { going = false; } };
  };

  // ─────────────── bars
  const bar = (way) => {
    const thumb = h('div', { className: 'flat-thumb', dataset: { testid: `flat-thumb-${way}` }, style: { position: 'absolute', borderRadius: '4px', background: 'var(--text)', opacity: '0.45', pointerEvents: 'none', ...(way === 'x' ? { top: '2px', bottom: '2px' } : { left: '2px', right: '2px' }) } });
    const track = h('div', { className: `flat-bar ${way}`, dataset: { testid: `flat-bar-${way}` }, style: { position: 'absolute', zIndex: 5, opacity: '0', pointerEvents: 'auto', transition: 'opacity .15s', touchAction: 'none', ...(way === 'x' ? { left: '0', right: '9px', bottom: '0', height: '9px' } : { top: '0', bottom: '9px', right: '0', width: '9px' }) } }, thumb);
    track.addEventListener('pointerenter', () => { drawBars(); if (!track.hidden) track.style.opacity = '1'; });
    track.addEventListener('pointerleave', () => { if (!track.pressed) track.style.opacity = '0'; });
    track.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const [b, q] = [track.getBoundingClientRect(), thumb.getBoundingClientRect()];
      const along = way === 'x' ? [e.clientX, q.left, q.right, b.width] : [e.clientY, q.top, q.bottom, b.height];
      const was = spec.get();
      const all = spanOf(was);
      const [low, high] = way === 'x' ? [all.x0, all.x1] : [all.y0, all.y1];
      const per = (high - low) / along[3];
      // Beside the thumb: one view farther. On its ends: the view gets wider or narrower. Else it goes along.
      if (along[0] < along[1] || along[0] > along[2]) { const k = along[0] < along[1] ? -1 : 1; const { w, h: tall } = size(); put(panned(was, size(), way === 'x' ? k * w : 0, way === 'y' ? -k * tall : 0)); return; }
      const end = along[2] - along[1] > 26 && !(way === 'y' && spec.fixedY) ? (along[0] - along[1] < 7 ? -1 : along[2] - along[0] < 7 ? 1 : 0) : 0;
      const from = along[0];
      track.pressed = true;
      const w = win();
      const move = (m) => {
        const d = ((way === 'x' ? m.clientX : m.clientY) - from) * per * (way === 'x' ? 1 : -1);
        const r = { ...was };
        const [a, z] = way === 'x' ? ['x0', 'x1'] : ['y0', 'y1'];
        const side = way === 'x' ? end : -end;
        if (!side) { r[a] += d; r[z] += d; } else if (side < 0) r[a] = Math.min(was[a] + d, was[z] - (was[z] - was[a]) * 0.02); else r[z] = Math.max(was[z] + d, was[a] + (was[z] - was[a]) * 0.02);
        if (spec.uniform && side) { const k = (r[z] - r[a]) / (was[z] - was[a]); const [c, e2] = way === 'x' ? ['y0', 'y1'] : ['x0', 'x1']; const mid = (was[c] + was[e2]) / 2; r[c] = mid + (was[c] - mid) * k; r[e2] = mid + (was[e2] - mid) * k; }
        put(r);
      };
      const up = () => { track.pressed = false; w.removeEventListener('pointermove', move); w.removeEventListener('pointerup', up); w.removeEventListener('pointercancel', up); if (!track.matches(':hover')) track.style.opacity = '0'; };
      w.addEventListener('pointermove', move);
      w.addEventListener('pointerup', up);
      w.addEventListener('pointercancel', up);
    });
    track.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
    return { track, thumb };
  };
  const bars = spec.bars === false ? null : { x: bar('x'), y: spec.flatX ? null : bar('y') };
  if (bars) frame.append(bars.x.track, ...(bars.y ? [bars.y.track] : []));
  /** Everything there is, together with what is seen. */
  function spanOf(r) { const c = spec.content?.() ?? r; return { x0: Math.min(r.x0, c.x0), x1: Math.max(r.x1, c.x1), y0: Math.min(r.y0, c.y0), y1: Math.max(r.y1, c.y1) }; }
  function drawBars() {
    if (!bars || !el.isConnected) return;
    const r = spec.get();
    if (!r) return;
    const all = spanOf(r);
    const show = (b, low, high, a, z, flip) => {
      const k = 100 / Math.max(1e-9, high - low);
      const [from, long] = [flip ? (high - z) * k : (a - low) * k, (z - a) * k];
      b.track.hidden = long > 99.9;
      Object.assign(b.thumb.style, flip ? { top: `${from}%`, height: `${Math.max(3, long)}%` } : { left: `${from}%`, width: `${Math.max(3, long)}%` });
    };
    show(bars.x, all.x0, all.x1, r.x0, r.x1, false);
    if (bars.y) show(bars.y, all.y0, all.y1, r.y0, r.y1, true);
  }

  const view = {
    el, get: () => spec.get(), set: put, size, uniform: spec.uniform, fixedY: spec.fixedY, flatX: spec.flatX, unit: spec.unit, all: () => { spec.all?.(); return true; }, edge, refresh: drawBars,
    pointer: () => { const { w, h: high } = size(); return pointer ? [clamp(pointer[0] / w, 0, 1), clamp(1 - pointer[1] / high, 0, 1)] : [0.5, 0.5]; },
    start(what, options = {}) {
      if (what === 'zoom_border') return box(options);
      if (what === 'pan' || what === 'zoom') return carry(what === 'zoom');
      if (what !== 'edge_pan') return false;
      const pan = edge(() => {}, options);
      if (lastEvent) pan.move(lastEvent);
      const me = hold(t('Move to an edge to pan; click to finish', '가장자리로 가면 뷰가 움직입니다 · 눌러서 끝'), { cursor: 'default', move: (e) => pan.move(e), down: () => me.end(true), end: () => pan.stop() });
      return true;
    },
    running: () => Boolean(tool),
    /** Keys of every flat editor; called before its own. */
    onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (!e.shiftKey && (e.code === 'NumpadAdd' || e.code === 'NumpadSubtract')) return use(e.code === 'NumpadAdd' ? 'zoom_in' : 'zoom_out');
      if (e.shiftKey && e.code === 'KeyB') return use('zoom_border');
      return false;
    },
    /** Rows for the View menu. */
    items: (ids = ['zoom_in', 'zoom_out', 'zoom_border', 'reset']) => ids.map((id) => { const op = getOp(`view2d.${id}`); return { label: nameOf(op), icon: op.icon, shortcut: op.key, op: op.id, testid: `flat-${id}`, onClick: () => use(id) }; }),
    withItems: (menu, ids) => () => { const list = menu(); return [...list, ...(list.length ? [null] : []), ...view.items(ids)]; },
    dispose() { tool?.end(false); sized.disconnect(); el.removeEventListener('pointermove', see); el.removeEventListener('pointerenter', see); frame.remove(); if (app.lastView2d === view) app.lastView2d = null; },
  };
  const use = (id, props) => { app.lastView2d = view; app.op(`view2d.${id}`, props); return true; };
  const see = (e) => { if (e.type === 'pointerenter') { fit(); drawBars(); } pointer = place(e); lastEvent = e; app.lastView2d = view; };
  el.addEventListener('pointermove', see);
  el.addEventListener('pointerenter', see);
  app.lastView2d ??= view;
  if (!Object.getOwnPropertyDescriptor(app.ctx, 'view2d')) Object.defineProperty(app.ctx, 'view2d', { configurable: true, get: () => (app.lastView2d?.el.isConnected ? app.lastView2d : null) });
  return view;
}
