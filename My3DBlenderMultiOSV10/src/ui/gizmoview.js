// The handles of gizmo nodes in the 3D view: arrows, crosses, boxes and rings drawn over the picture, dragged to change the value they stand for.
import { activeObject, worldMatrix } from '../core/doc.js';
import { angleAbout, dragAmount, gizmoEdits, gizmoHandles, gizmoShown, gizmoValue, nearestAlong, ring } from '../core/gn/gizmos.js';
import { lastRun } from '../core/gn/scene.js';
import { t } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const COLORS = { PRIMARY: '#f5f14d', SECONDARY: '#63ffff', X: '#ff3352', Y: '#8bdc00', Z: '#2890ff' };
const make = (name, attrs = {}) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const NAMES = { TRANSLATE: () => t('Move', '이동'), ROTATE: () => t('Rotate', '회전'), SCALE: () => t('Scale', '크기'), value: () => t('Value', '값') };
const round = (x) => (typeof x === 'number' ? Number(x.toFixed(4)) + 0 : x);

/**
 * `view`: { root, project(p) → { x, y, z }, ray(x, y) → { from, look }, perPixel(p) → length of a pixel at a point, size() → the handles' size in pixels, busy() }.
 * Returns { update, cancel, dispose }: update after every drawing of the view.
 */
export function createGizmoView(app, view) {
  const layer = make('svg', { class: 'tree-gizmos', 'data-testid': 'tree-gizmos' }); const label = make('text', { class: 'tree-gizmo-label' });
  view.root.append(layer); let shown = []; let drag = null; let gaveUp = false; // by the other button, whose menu is not wanted then

  /** Every gizmo to show now: [{ mod, g, handles }]. */
  const gather = () => {
    const doc = app.doc; const obj = activeObject(doc); if (!obj?.modifiers?.length || !['OBJECT', 'EDIT'].includes(doc.mode) || view.busy()) return [];
    const trees = obj.modifiers.filter((m) => m.type === 'NODES' && m.graph && m.enabled !== false); if (!trees.length) return [];
    const active = obj.modifiers.find((m) => m.name === obj.activeModifier) ?? obj.modifiers.at(-1); const editors = app.editorsOf('nodes'); const world = Array.from(worldMatrix(doc, obj).elements);
    return trees.flatMap((mod) => {
      const gizmos = lastRun(mod)?.gizmos ?? []; if (!gizmos.length) return [];
      const picked = new Set(editors.flatMap((e) => (within(mod.graph, e.api?.current?.()?.graph) ? [...(e.api.selected ?? [])] : [])));
      return gizmos.filter((g) => gizmoShown(g, mod, { active: mod === active, picked })).map((g) => ({ mod, g, handles: gizmoHandles(g, world) }));
    });
  };
  const within = (graph, open) => Boolean(open) && (graph === open || graph.nodes.some((n) => n.group?.graph && within(n.group.graph, open)));
  const keyOf = (one, h) => [one.mod.name, one.g.key, h.part ?? 'value', h.axis ?? ''].join('|');

  const at = (p) => view.project(p); const line = (a, b) => `M${a.x.toFixed(1)},${a.y.toFixed(1)}L${b.x.toFixed(1)},${b.y.toFixed(1)}`;
  const seen = (p) => p.z > -1 && p.z < 1;
  const move = (o, d, l) => [o[0] + d[0] * l, o[1] + d[1] * l, o[2] + d[2] * l];
  /** One handle's shapes, or null when it is behind the eye. */
  const draw = (one, h) => {
    const o = at(h.origin); if (!seen(o)) return null;
    const px = view.perPixel(h.origin); const size = view.size(); const color = COLORS[h.color] ?? COLORS.PRIMARY; const held = drag?.key === keyOf(one, h);
    const g = make('g', { class: `tree-gizmo${held ? ' held' : ''}`, 'data-testid': `gizmo-${one.g.kind.toLowerCase()}-${(h.part ?? 'value').toLowerCase()}${h.axis === undefined ? '' : `-${'xyz'[h.axis]}`}`, 'data-node': one.g.node, style: `--gizmo:${color}` });
    let path = ''; let head = '';
    if (h.shape === 'DIAL') {
      // A ring of a fixed size on the screen, or one in the object's own measure, which is stretched with it.
      const own = !h.screenSpace && h.sides; const [x, y] = own ? h.sides : ring(h.dir); const k = h.screenSpace ? h.radius * size * 0.75 * px : h.radius; if (!(Math.abs(k) > 0)) return null;
      const pts = Array.from({ length: 65 }, (_, i) => { const a = (i / 64) * Math.PI * 2; return at(move(move(h.origin, x, Math.cos(a) * k), y, Math.sin(a) * k)); }); if (!pts.every(seen)) return null;
      path = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('');
    } else {
      const tip = at(move(h.origin, h.dir, size * (h.part === 'SCALE' ? 0.6 : 1) * px)); const [dx, dy] = [tip.x - o.x, tip.y - o.y]; const l = Math.hypot(dx, dy);
      const [ux, uy] = l > 1e-3 ? [dx / l, dy / l] : [0, -1]; const spot = (a, b) => `${(tip.x + ux * a - uy * b).toFixed(1)},${(tip.y + uy * a + ux * b).toFixed(1)}`;
      if (h.shape === 'ARROW') head = `M${spot(12, 0)}L${spot(-2, 5.5)}L${spot(-2, -5.5)}Z`;
      else if (h.shape === 'BOX') head = `M${spot(-5, -5)}L${spot(5, -5)}L${spot(5, 5)}L${spot(-5, 5)}Z`;
      else head = `M${spot(-7, 0)}L${spot(7, 0)}M${spot(0, -7)}L${spot(0, 7)}`;
      path = line(o, tip);
    }
    const title = make('title'); title.textContent = `${t('Gizmo', '기즈모')}: ${NAMES[h.part ?? 'value']()}`;
    g.append(make('path', { d: path, class: 'line' }), ...(head ? [make('path', { d: head, class: 'head' })] : []), make('path', { d: path + head, class: 'grip' }), title);
    g.addEventListener('pointerdown', (e) => press(e, one, h));
    return g;
  };

  const spot = (e) => { const r = view.root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  /** Where the pointer is for a handle: a length along an arrow, an angle round a ring. */
  const reading = (d, p) => {
    const { from, look } = view.ray(p.x, p.y); const { h } = d;
    if (h.shape !== 'DIAL') return nearestAlong(h.origin, h.dir, from, look) ?? (d.p.y - p.y) * view.perPixel(h.origin);
    const a = d.flat ? null : angleAbout(h.origin, h.dir, from, look); if (!d.flat) return a ?? d.last;
    // A ring seen from its edge turns as the pointer goes along the edge.
    const o = at(h.origin); const toward = view.ray(o.x, o.y).look; const [x, y, z] = h.dir; const side = [z * toward[1] - y * toward[2], x * toward[2] - z * toward[0], y * toward[0] - x * toward[1]];
    const q = at(move(h.origin, side, (view.perPixel(h.origin) * 10) / (Math.hypot(...side) || 1))); const l = Math.hypot(q.x - o.x, q.y - o.y) || 1;
    return ((p.x - d.p.x) * (q.x - o.x) + (p.y - d.p.y) * (q.y - o.y)) / l / (view.size() * 0.75);
  };
  const home = (edit, mod) => (edit.node ? [edit.node.values ??= {}, edit.name] : [mod.inputs ??= {}, edit.input]);
  const write = (edit, mod, value) => { const [into, key] = home(edit, mod); if (value === undefined) delete into[key]; else into[key] = Array.isArray(value) ? value.map(round) : typeof value === 'number' ? round(value) : value; };
  function press(e, one, h) {
    if (e.button !== 0 || drag) return;
    e.preventDefault(); e.stopPropagation(); view.focus(); const p = spot(e); const { from, look } = view.ray(p.x, p.y);
    const d = { key: keyOf(one, h), one, h, p, total: 0, moved: false, pointer: e.pointerId, flat: h.shape === 'DIAL' && angleAbout(h.origin, h.dir, from, look) === null };
    d.was = gizmoEdits(one.g.target, one.g.value).map((x) => { const [into, key] = home(x, one.mod); return [x, structuredClone(into[key])]; }); d.same = d.was.map(([x]) => JSON.stringify([x.value].flat().map(round))); d.last = 0; d.last = reading(d, p); drag = d;
    layer.setPointerCapture(e.pointerId); view.redraw();
  }
  function moveTo(e) {
    const d = drag; if (!d || e.pointerId !== d.pointer) return; e.stopPropagation();
    // The other button, pressed while one is dragged, gives up. It comes as a move: the first press let no mouse events through.
    if (e.buttons & 2) { gaveUp = true; end(false); return; }
    const p = spot(e); const { h, one } = d; const now = reading(d, p); let step = now - d.last; d.last = now;
    if (h.shape === 'DIAL' && !d.flat) step = Math.atan2(Math.sin(step), Math.cos(step));
    d.total += step * (e.shiftKey ? 0.1 : 1); if (!d.moved && !d.total) return; d.moved = true;
    const amount = dragAmount(h, d.total, view.size() * 0.6 * view.perPixel(h.origin), { ctrl: e.ctrlKey, shift: e.shiftKey });
    // A part of a transform that the drag leaves alone is not written.
    gizmoEdits(one.g.target, gizmoValue(one.g, h, amount)).forEach((x, i) => write(x, one.mod, JSON.stringify([x.value].flat().map(round)) === d.same[i] ? d.was[i][1] : x.value));
    d.at = p; d.text = h.part === 'SCALE' ? `× ${amount.toFixed(3)}` : `${amount < 0 ? '−' : '+'}${h.shape === 'DIAL' ? `${Math.abs((amount * 180) / Math.PI).toFixed(1)}°` : Math.abs(amount / h.per).toFixed(3)}`;
    app.changed(t('Move Gizmo', '기즈모 움직이기'), false);
  }
  const end = (keep) => {
    const d = drag; if (!d) return; drag = null; if (layer.hasPointerCapture(d.pointer)) layer.releasePointerCapture(d.pointer);
    if (!d.moved) { view.redraw(); return; }
    if (!keep) for (const [x, value] of d.was) write(x, d.one.mod, value);
    app.changed(t('Move Gizmo', '기즈모 움직이기'), keep);
  };
  layer.addEventListener('pointermove', moveTo);
  layer.addEventListener('pointerup', (e) => { if (drag && e.button === 0) { e.stopPropagation(); end(true); } });
  layer.addEventListener('pointercancel', () => end(false));
  layer.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
  // The view zooms also while the pointer lies over a handle.
  layer.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); view.canvas.dispatchEvent(new WheelEvent('wheel', e)); }, { passive: false });
  const onKey = (e) => { if (drag && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(false); } };
  window.addEventListener('keydown', onKey, true);
  const onMenu = (e) => { if (gaveUp) { gaveUp = false; e.preventDefault(); e.stopImmediatePropagation(); } }; const onPress = () => { gaveUp = false; };
  window.addEventListener('contextmenu', onMenu, true); window.addEventListener('pointerdown', onPress, true);

  return {
    update() {
      shown = gather(); if (!shown.length && !layer.childNodes.length) return;
      const list = shown.flatMap((one) => one.handles.map((h) => [h, draw(one, h)])).filter(([, g]) => g);
      // Rings lie under arrows and boxes.
      list.sort(([a], [b]) => Number(b.shape === 'DIAL') - Number(a.shape === 'DIAL')); const all = list.map(([, g]) => g);
      if (drag?.text) { label.textContent = drag.text; label.setAttribute('x', drag.at.x + 14); label.setAttribute('y', drag.at.y - 10); all.push(label); }
      layer.replaceChildren(...all);
    },
    handles: () => shown, cancel: () => end(false),
    dispose() { drag = null; window.removeEventListener('keydown', onKey, true); window.removeEventListener('contextmenu', onMenu, true); window.removeEventListener('pointerdown', onPress, true); layer.remove(); },
  };
}
