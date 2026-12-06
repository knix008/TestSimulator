// Picking points with the mouse for the Draft tools (line, polyline, splines, Bézier curves, 3-point arc, point):
// the pointer moves on the working plane and is snapped (src/wb/draft-snap.js); a click adds the snapped point;
// Enter (or a click on the last point again) finishes, a click on the first point closes a polyline, Backspace
// takes the last point back and Escape cancels. A small hint next to the pointer names the snap and, with the
// dimensions display on, the length and angle from the last point. The 3D view asks app.viewTool for its pointer
// events (Viewport options.tool), the app's key handler asks viewTool.key first.
import { workingPlane } from '../wb/draft-geom.js';
import { SNAP, snapGeometry, snapPoint, snapHint, toPlane } from '../wb/draft-snap.js';

const PREVIEW = '#e8590c';
const MARK = '#2f9e44';

/**
 * Starts picking points. options: { count (points needed; Infinity = until Enter), min (fewest to finish), title
 * ({ ko, en }), closable (a click on the first point closes) }. Resolves to { points (world), closed } or null.
 */
export function pickPoints(app, { count = Infinity, min = 1, title = null, closable = false } = {}) {
  const viewport = app.viewport;
  const doc = app.doc?.();
  if (!viewport || !doc) return Promise.resolve(null);
  app.viewTool?.cancel?.();
  const lang = app.lang?.() ?? 'en';
  const wp = workingPlane(doc);
  const geometry = snapGeometry(doc);
  const points = [];
  let current = null;
  let done = null;
  const result = new Promise((resolve) => { done = resolve; });

  const host = viewport.canvas?.parentElement ?? document.body;
  const hint = document.createElement('div');
  hint.className = 'draft-tool-hint';
  hint.innerHTML = `<b class="draft-tool-title"></b><span class="draft-tool-snap"></span>
    <span class="draft-tool-buttons"><button class="small-button" data-draft-finish>${lang === 'ko' ? '마침 (Enter)' : 'Finish (Enter)'}</button><button class="small-button" data-draft-cancel>${lang === 'ko' ? '취소 (Esc)' : 'Cancel (Esc)'}</button></span>`;
  hint.querySelector('.draft-tool-title').textContent = title ? (lang === 'ko' ? title.ko : title.en) : '';
  host.append(hint);
  hint.querySelector('[data-draft-finish]').addEventListener('click', () => finish(false));
  hint.querySelector('[data-draft-cancel]').addEventListener('click', () => end(null));

  const rect = () => viewport.canvas.getBoundingClientRect();
  /** The pointer's place on the working plane (null when the plane is seen edge-on). */
  function rawAt(e) {
    const ray = viewport.rayAt(e.clientX, e.clientY).ray;
    const o = [ray.origin.x, ray.origin.y, ray.origin.z]; const d = [ray.direction.x, ray.direction.y, ray.direction.z];
    const n = wp.normal; const den = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
    if (Math.abs(den) < 1e-12) return null;
    const t = ((wp.origin[0] - o[0]) * n[0] + (wp.origin[1] - o[1]) * n[1] + (wp.origin[2] - o[2]) * n[2]) / den;
    return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
  }
  function snapAt(e) {
    const raw = rawAt(e);
    if (!raw) return null;
    const tol = Math.max(1e-6, (viewport.pixelSize?.() ?? 0.1) * 10);
    return snapPoint(raw, { geometry, wp, tol, last: points.at(-1) ?? null, state: SNAP });
  }

  function draw() {
    const chain = current ? [...points, current.point] : [...points];
    const segments = [];
    for (let i = 1; i < chain.length; i++) segments.push(...chain[i - 1], ...chain[i]);
    const list = [];
    if (segments.length) list.push({ segments, color: PREVIEW, width: 2, dashed: false, fit: false });
    if (points.length) list.push({ points: points.flat(), color: PREVIEW, size: 6 });
    if (current) list.push({ points: [...current.point], color: current.kind === 'free' ? PREVIEW : MARK, size: current.kind === 'free' ? 6 : 11 });
    viewport.setLines('sketch', list);
    const snapText = current ? snapHint(current, { wp, last: points.at(-1) ?? null, lang }) : '';
    hint.querySelector('.draft-tool-snap').textContent = snapText;
    hint.dataset.snap = current?.kind ?? '';
    hint.dataset.count = String(points.length);
  }
  function place(e) {
    const r = rect(); const hr = host.getBoundingClientRect();
    hint.style.left = `${Math.min(r.right - hr.left - 260, e.clientX - hr.left + 16)}px`;
    hint.style.top = `${Math.min(r.bottom - hr.top - 60, e.clientY - hr.top + 16)}px`;
  }

  function end(value) {
    if (!done) return;
    const resolve = done; done = null;
    viewport.setLines('sketch', []);
    hint.remove();
    if (app.viewTool === tool) app.viewTool = null;
    resolve(value);
  }
  function finish(closed) {
    if (points.length < min) { if (!points.length) end(null); return; }
    end({ points: points.map((p) => [...p]), closed: Boolean(closed), plane: wp });
  }
  function add(snap) {
    if (!snap) return;
    const p = snap.point;
    const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
    if (closable && points.length >= 3 && same(p, points[0])) { finish(true); return; }
    if (points.length && same(p, points.at(-1))) { finish(false); return; }
    points.push(p);
    if (points.length >= count) finish(false); else draw();
  }

  const tool = {
    kind: 'draftPoints',
    points: () => points.map((p) => [...p]),
    plane: () => wp,
    current: () => current,
    down: () => true,
    move: (e) => { current = snapAt(e); place(e); draw(); return true; },
    up: (e) => { current = snapAt(e); add(current); return true; },
    click: () => true,
    key: (e) => {
      const k = e.key;
      if (k === 'Escape') { end(null); return true; }
      if (k === 'Enter') { finish(false); return true; }
      if (k === 'Backspace') { points.pop(); draw(); return true; }
      if (k.toLowerCase() === 'c' && closable && points.length >= 3) { finish(true); return true; }
      return false;
    },
    cancel: () => end(null),
    /** Adds a point given in world coordinates (keyboard entry and scripts). */
    addPoint: (p) => { current = { point: [...p], kind: 'free' }; add(current); },
    local: (p) => toPlane(wp, p),
  };
  app.viewTool = tool;
  draw();
  return result;
}
