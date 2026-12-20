// Operators of the flat editors (nodes, pictures, UVs, curves, strips). An editor gives ctx.view2d = { get, set, size, uniform, fixedY, content, unit, start }:
// `get()` is what is seen, { x0, x1, y0, y1 } in the editor's own units with y going up, `set(rect)` shows another part, `size()` the pixels it takes.
import { given, num } from './opprops.js';

const STEP = 40; // pixels of one scroll step
const CLOSER = 0.0375; // the share taken off each side by one step of the zoom

/** What is seen after moving the view by pixels: to the right and up. */
export function panned(r, { w, h }, dx, dy) {
  const [x, y] = [(dx * (r.x1 - r.x0)) / w, (dy * (r.y1 - r.y0)) / h];
  return { x0: r.x0 + x, x1: r.x1 + x, y0: r.y0 + y, y1: r.y1 + y };
}
/** What is seen when a share of each side is taken off (below zero: added), keeping a place where it is. `at`: 0 to 1 from the lower left corner. */
export function stepped(r, fx, fy, at = [0.5, 0.5]) {
  const side = (a, b, f, k) => { const was = b - a; const now = f >= 0 ? was * (1 - 2 * f) : was / (1 + 2 * f); const low = a + (was - now) * k; return [low, low + now]; };
  const [x0, x1] = side(r.x0, r.x1, fx, at[0]);
  const [y0, y1] = side(r.y0, r.y1, fy, at[1]);
  return { x0, x1, y0, y1 };
}
/** What is seen when a box of pixels, from the lower left corner, fills the view; `out`: when all that is seen now goes into the box. */
export function boxed(r, { w, h }, box, out = false) {
  const [a, b, c, d] = [box.x0 / w, box.x1 / w, box.y0 / h, box.y1 / h];
  const [wide, high] = [r.x1 - r.x0, r.y1 - r.y0];
  if (!out) return { x0: r.x0 + wide * a, x1: r.x0 + wide * b, y0: r.y0 + high * c, y1: r.y0 + high * d };
  const [nw, nh] = [wide / Math.max(0.01, b - a), high / Math.max(0.01, d - c)];
  return { x0: r.x0 - nw * a, x1: r.x0 - nw * a + nw, y0: r.y0 - nh * c, y1: r.y0 - nh * c + nh };
}
/** A rectangle grown on its short side to the shape of the view, for editors whose units are square. */
export function shaped(r, { w, h }, unit) {
  const [kx, ky] = [(r.x1 - r.x0) / (w * unit[0]), (r.y1 - r.y0) / (h * unit[1])];
  const k = Math.max(kx, ky);
  const [cx, cy] = [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
  const [hx, hy] = [(w * unit[0] * k) / 2, (h * unit[1] * k) / 2];
  return { x0: cx - hx, x1: cx + hx, y0: cy - hy, y1: cy + hy };
}
/**
 * How fast the view moves, in pixels a second, for a pointer `beyond` pixels past the padded edge for `held` seconds.
 * It comes up to speed within `delay` and over `ramp` times twenty pixels.
 */
export function edgeSpeed(beyond, held, { speed_ramp: ramp = 1, max_speed: most = 500, delay = 1 } = {}) {
  if (beyond <= 0) return 0;
  const t = delay > 0 ? Math.min(1, held / delay) : 1;
  const ease = t * t * t * (t * (t * 6 - 15) + 10);
  return Math.min(1, beyond / Math.max(1e-6, ramp * 20)) * most * ease;
}

export function registerView2dOps(register) {
  const op = (id, en, ko, icon, key, props, exec, poll = null) => register({
    id: `view2d.${id}`, en, ko, icon, key, props, undo: false, view: true, poll: (ctx) => Boolean(ctx.view2d) && (!poll || Boolean(poll(ctx.view2d))), exec: (ctx, p) => (exec(ctx.view2d, p, ctx) === false ? 'CANCELLED' : undefined),
  });
  const pan = (v, dx, dy) => v.set(panned(v.get(), v.size(), dx, v.flatX ? 0 : dy));
  const step = (v, fx, fy, at) => v.set(stepped(v.get(), fx, v.fixedY ? 0 : v.uniform ? fx : fy, at));
  op('pan', 'Pan View', '뷰 이동', 'move', undefined, [given('deltax', 0), given('deltay', 0)], (v, p) => (p.deltax || p.deltay ? pan(v, p.deltax, p.deltay) : v.start('pan')));
  const scroll = (id, en, ko, icon, x, y) => op(`scroll_${id}`, en, ko, icon, undefined, [given('deltax', 0), given('deltay', 0), ...(y ? [given('page', false)] : [])], (v, p) => {
    const { h } = v.size();
    pan(v, p.deltax || x * STEP, p.page ? y * h : p.deltay || y * STEP);
  });
  scroll('right', 'Scroll Right', '오른쪽으로 스크롤', 'right', 1, 0);
  scroll('left', 'Scroll Left', '왼쪽으로 스크롤', 'left', -1, 0);
  scroll('down', 'Scroll Down', '아래로 스크롤', 'down', 0, -1);
  scroll('up', 'Scroll Up', '위로 스크롤', 'up', 0, 1);
  const factors = [given('zoomfacx', 0, 'number'), given('zoomfacy', 0, 'number')];
  // Zooming in keeps what is under the pointer there; zooming out goes from the middle.
  op('zoom_in', 'Zoom In', '확대', 'zoom', 'Num +', factors, (v, p) => step(v, p.zoomfacx || CLOSER, p.zoomfacy || p.zoomfacx || CLOSER, v.pointer?.()));
  op('zoom_out', 'Zoom Out', '축소', 'zoom', 'Num -', factors, (v, p) => step(v, p.zoomfacx || -CLOSER, p.zoomfacy || p.zoomfacx || -CLOSER));
  op('zoom', 'Zoom View', '뷰 확대·축소', 'zoom', undefined, [given('deltax', 0, 'number'), given('deltay', 0, 'number'), given('use_cursor_init', true)], (v, p) => {
    if (!p.deltax && !p.deltay) return v.start('zoom');
    const r = v.get();
    const next = { x0: r.x0 + p.deltax, x1: r.x1 - p.deltax, y0: r.y0 + p.deltay, y1: r.y1 - p.deltay };
    if (next.x1 <= next.x0 || next.y1 <= next.y0) return false;
    return v.set(next);
  });
  op('zoom_border', 'Zoom to Region', '영역으로 확대', 'zoom', 'Shift+B', [...['xmin', 'xmax', 'ymin', 'ymax'].map((n) => given(n, 0)), given('wait_for_input', true), given('zoom_out', false)], (v, p) => {
    if (p.xmax <= p.xmin || p.ymax <= p.ymin) return v.start('zoom_border', { out: p.zoom_out });
    return v.set(boxed(v.get(), v.size(), { x0: p.xmin, x1: p.xmax, y0: p.ymin, y1: p.ymax }, p.zoom_out));
  });
  op('reset', 'Actual Size', '실제 크기로', 'reset', undefined, [], (v) => {
    const unit = v.unit?.();
    if (!unit) return v.all?.() ?? false;
    const [r, { w, h }] = [v.get(), v.size()];
    const [cx, cy] = [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
    return v.set({ x0: cx - (w * unit[0]) / 2, x1: cx + (w * unit[0]) / 2, y0: cy - (h * unit[1]) / 2, y1: cy + (h * unit[1]) / 2 });
  });
  op('edge_pan', 'Pan at the Edges', '가장자리에서 이동', 'move', undefined, [num('inside_padding', 'Inside Padding', '안쪽 여백', 1, 0, 100, 0.5), num('outside_padding', 'Outside Padding', '바깥쪽 여백', 0, 0, 100, 0.5), num('speed_ramp', 'Speed Ramp', '빨라지는 폭', 1, 0, 100, 0.5), num('max_speed', 'Max Speed', '최대 속도', 500, 0, 10000, 50), num('delay', 'Delay', '지연', 1, 0, 10, 0.1), num('zoom_influence', 'Zoom Influence', '확대 영향', 0, 0, 1, 0.1)], (v, p) => v.start('edge_pan', p));
}
