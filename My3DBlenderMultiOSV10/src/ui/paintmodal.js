// What goes on for a while under the pointer in sculpting and painting: shapes drawn over the view, places picked on the mesh, filters dragged out, a mask
// grown from a point, sizes and angles set by moving the pointer, and moving, turning and sizing what is not masked.
//
// Each maker gives an object with down(e, p), move(e, p), up(e, p), key(e, key), draw(g, width, height, view) and cancel(). It ends through
// host.end(). `host` is the paint interface of one view (paintui.js).
import { activeBrush, modeValue, setBrushValue, setModeValue } from '../core/brushes.js';
import { stencilKeys } from '../core/brushops.js';
import { activeObject } from '../core/doc.js';
import { defaultsOf, getOp } from '../core/ops.js';
import { ColorFilter } from '../core/sculptkit.js';
import { Expand, autoOf, middleOf, startClothFilter, startMeshFilter, surfaceUnder, transformSculpt } from '../core/sculptops.js';
import { weightsOfVertex } from '../core/vgroups.js';
import { nameOf, t } from './i18n.js';
import { drawNote, drawPivot, drawShape, outline } from './paintcursor.js';

const TAU = Math.PI * 2;
/** A place of the view as scripts give it: from the bottom left corner, upward. */
const place = (p, height) => [Math.round(p.x), Math.round(height - p.y)];
const ends = () => t('Enter or a click ends it, Esc or a right click goes back', 'Enter나 클릭으로 끝내고, Esc나 오른쪽 클릭으로 되돌립니다');

/** Digits typed while something is being set: '' while nothing is. */
function typed() {
  let text = '';
  return {
    get text() { return text; },
    get value() { const v = Number.parseFloat(text); return Number.isFinite(v) ? v : null; },
    key(e) {
      if (e.ctrlKey || e.altKey) return false;
      if (/^[0-9.]$/.test(e.key)) { text += e.key; return true; }
      if (e.key === '-') { text = text.startsWith('-') ? text.slice(1) : `-${text}`; return true; }
      if (e.key === 'Backspace' && text) { text = text.slice(0, -1); return true; }
      return false;
    },
  };
}

// ─────────────── shapes drawn over the view

const HINTS = {
  BOX: () => t('Drag a box. Space moves it, Esc cancels', '상자를 끌어 그리세요. 스페이스로 옮기고 Esc로 취소합니다'),
  LASSO: () => t('Draw round what is meant. Space moves it, Esc cancels', '대상을 둘러 그리세요. 스페이스로 옮기고 Esc로 취소합니다'),
  LINE: () => t('Drag a line. F takes the other side, Ctrl snaps the angle, Space moves it, Esc cancels', '선을 끌어 그리세요. F는 반대쪽, Ctrl은 각도 맞춤, 스페이스는 옮기기, Esc는 취소입니다'),
  POLYLINE: () => t('Click the corners. Enter, a double click or the first corner closes it, Backspace takes one back, Esc cancels', '꼭짓점을 차례로 클릭하세요. Enter, 두 번 클릭, 첫 점을 누르면 닫히고 Backspace는 한 점 되돌리기, Esc는 취소입니다'),
  GRADIENT: () => t('Drag from where the weight is full to where it ends. Ctrl snaps the angle, Esc cancels', '가중치가 가장 큰 곳에서 끝나는 곳까지 끄세요. Ctrl은 각도 맞춤, Esc는 취소입니다'),
};

/** The shape an operator with a `gesture` asks for. `take(shape)` runs instead of the operator when given. */
export function gestureModal(host, kind, { id = null, props = {}, take = null } = {}) {
  const points = [];
  let last = null;
  let flip = Boolean(props.flip);
  let pressed = false;
  let clicked = 0;
  const { height } = host.size();
  const steady = kind === 'LASSO' && props.use_smooth_stroke ? props : null;
  const snapped = (p, e) => {
    if (!(e.ctrlKey && (kind === 'LINE' || kind === 'GRADIENT')) || !points.length) return [p.x, p.y];
    const [x0, y0] = points[0];
    const long = Math.hypot(p.x - x0, p.y - y0);
    const angle = Math.round(Math.atan2(p.y - y0, p.x - x0) / (Math.PI / 12)) * (Math.PI / 12);
    return [x0 + Math.cos(angle) * long, y0 + Math.sin(angle) * long];
  };
  const finish = () => {
    const loop = kind === 'LASSO' || kind === 'POLYLINE';
    const spread = points.length > 1 && points.some((q) => Math.hypot(q[0] - points[0][0], q[1] - points[0][1]) > 2);
    host.end();
    if (loop ? points.length < 3 || !spread : !spread) return;
    if (take) { take(kind, points); return; }
    const given = points.map(([x, y]) => place({ x, y }, height));
    const [a, b] = [given[0], given.at(-1)];
    const shape = kind === 'BOX' ? { xmin: Math.min(a[0], b[0]), xmax: Math.max(a[0], b[0]), ymin: Math.min(a[1], b[1]), ymax: Math.max(a[1], b[1]) }
      : loop ? { path: given } : { xstart: a[0], ystart: a[1], xend: b[0], yend: b[1], flip };
    const op = getOp(id);
    if (op.props.some((p) => p.name === 'location')) shape.location = a;
    const out = { ...props, ...shape };
    delete out.use_smooth_stroke; // the path is steadied already
    host.app.op(id, out);
  };
  return {
    cursor: 'crosshair', hint: HINTS[kind]?.(), get waits() { return !points.length; },
    down(e, p) {
      if (e.button !== 0) { host.cancel(); return; }
      if (kind === 'POLYLINE') {
        const now = e.timeStamp;
        const first = points[0];
        if (points.length > 3 && Math.hypot(p.x - first[0], p.y - first[1]) < 8) { points.pop(); finish(); return; }
        if (points.length > 3 && now - clicked < 350) { points.pop(); finish(); return; }
        clicked = now;
        if (!points.length) points.push([p.x, p.y]);
        points.push([p.x, p.y]);
      } else { points.push([p.x, p.y]); pressed = true; }
      last = p;
      host.paint();
    },
    move(e, p) {
      if (host.space && last && points.length) { for (const q of points) { q[0] += p.x - last.x; q[1] += p.y - last.y; } } else if (kind === 'POLYLINE') { if (points.length) points[points.length - 1] = [p.x, p.y]; } else if (pressed) {
        if (kind === 'LASSO') {
          const [x, y] = points.at(-1);
          if (!steady) { if (Math.hypot(p.x - x, p.y - y) >= 2) points.push([p.x, p.y]); } else if (Math.hypot(p.x - x, p.y - y) > steady.smooth_stroke_radius) { const k = steady.smooth_stroke_factor; points.push([p.x * (1 - k) + x * k, p.y * (1 - k) + y * k]); }
        } else points[1] = snapped(p, e);
      }
      last = p;
      host.paint();
    },
    up(e) { if (kind !== 'POLYLINE' && pressed && e.button === 0) { pressed = false; finish(); } },
    key(e, key) {
      if (key === 'Enter' && kind === 'POLYLINE') { points.pop(); finish(); return; }
      if (key === 'Backspace' && kind === 'POLYLINE' && points.length > 2) points.splice(-2, 1);
      if (key === 'f' && kind === 'LINE') flip = !flip;
      host.paint();
    },
    draw(g, width, high) {
      drawShape(g, { kind, points, flip, limit: props.use_limit_to_segment, width, height: high });
      if (kind === 'GRADIENT' && props.type === 'RADIAL' && points.length > 1) outline(g, () => g.arc(points[0][0], points[0][1], Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]), 0, TAU), '#fff', 1);
    },
  };
}

// ─────────────── a place on the mesh

/** Waits for a click on the mesh, or takes the place at once when `at` is given. */
export function pickModal(host, id, props = {}) {
  const op = getOp(id);
  return {
    cursor: 'crosshair', waits: true, hint: `${nameOf(op)}: ${t('click the place on the mesh, Esc cancels', '메시의 그곳을 클릭하세요. Esc는 취소입니다')}`,
    down(e, p) { host.cancel(); if (e.button === 0) pickAt(host, id, props, p); },
    move() {}, up() {}, key() {}, draw() {},
  };
}

/** Runs an operator with the place under the pointer, and with what it asks to know of that place. */
export function pickAt(host, id, props, p) {
  const { app } = host;
  const op = getOp(id);
  const at = { ...props, ...(op.props.some((q) => q.name === 'mouse_x') ? { mouse_x: place(p, host.size().height)[0], mouse_y: place(p, host.size().height)[1] } : { location: place(p, host.size().height) }) };
  if (op.picks === 'EXPAND') { host.start(expandModal(host, id, props, p)); return; }
  if (op.picks === 'SET') {
    const hit = host.under(p);
    if (!hit) { app.status(t('That place is not on the surface', '그곳은 표면 위가 아닙니다'), true); return; }
    delete at.location;
    at.active_face_set = host.held().live.sets?.[hit.triangle] ?? 1;
  }
  if (op.picks === 'GROUP') {
    const hit = host.under(p);
    const found = hit ? weightsOfVertex(activeObject(app.doc).data, hit.vertex) : [];
    if (found.length > 1) { host.openMenuAt(found.sort((a, b) => b.weight - a.weight).map((x) => ({ label: `${x.group.name}  ${x.weight.toFixed(3)}`, icon: 'weight', onClick: () => app.op(id, { ...at, group: x.group.name }) }))); return; }
  }
  app.op(id, at);
}

// ─────────────── filters: dragged to the right for more, to the left for the other way

export function filterModal(host, id, props) {
  const { app } = host;
  const op = getOp(id);
  const p = { ...defaultsOf(op), ...props };
  let filter = null;
  let held = null;
  let from = null;
  let pending = null;
  let amount = 0;
  const obj = activeObject(app.doc);
  const start = (e, at) => {
    held = host.hold(obj);
    const { live } = held;
    from = at;
    if (op.filter === 'CLOTH' && p.use_face_sets) p.active_face_set = live.sets?.[host.under(at)?.triangle] ?? 1;
    filter = op.filter === 'MESH' ? startMeshFilter(app.ctx, p, obj, live, held) : op.filter === 'CLOTH' ? startClothFilter(app.ctx, p, obj, live)
      : held.multires ? null : new ColorFilter(live, p.type, { fill: p.fill_color, auto: autoOf(app.doc, live, host.local(obj)) });
    if (!filter) { host.drop(obj, held); host.end(); app.status(op.filter === 'COLOR' ? t('Not while a Multiresolution modifier is on', '멀티레졸루션 모디파이어가 켜져 있으면 할 수 없습니다') : t('This needs a sculpted Multiresolution modifier', '조각한 멀티레졸루션 모디파이어가 있어야 합니다'), true); }
  };
  // However fast the pointer goes, the mesh takes one step for each picture drawn.
  const step = () => {
    pending = null;
    if (!filter) return;
    if (op.filter === 'COLOR') filter.set(amount); else if (amount) filter.step(amount);
    host.redrawAll();
  };
  return {
    cursor: 'ew-resize', get waits() { return !filter; }, hint: `${nameOf(op)}: ${t('drag right for more, left for the other way, Esc goes back', '오른쪽으로 끌면 더, 왼쪽으로 끌면 반대로, Esc는 되돌리기입니다')}`,
    down(e, at) { if (e.button !== 0) { host.cancel(); return; } start(e, at); },
    move(e, at) { if (!filter) return; amount = (at.x - from.x) * 0.001 * p.strength; pending ??= host.window().requestAnimationFrame(step); host.paint(); },
    up() {
      if (!filter) return;
      if (pending) { host.window().cancelAnimationFrame(pending); step(); }
      host.end();
      if (amount) host.keep(obj, held, nameOf(op)); else host.drop(obj, held);
    },
    key() {},
    draw(g) { if (filter) drawNote(g, amount.toFixed(3), host.mouse().x + 16, host.mouse().y - 8); },
    cancel() { if (pending) host.window().cancelAnimationFrame(pending); if (filter) { filter.reset(); host.drop(obj, held); } filter = null; },
  };
}

// ─────────────── growing a mask, a face set or a colour from a point

export function expandModal(host, id, props, at) {
  const { app } = host;
  const obj = activeObject(app.doc);
  const p = { ...defaultsOf(getOp(id)), ...props };
  const hit = host.under(at);
  if (!hit) { app.status(t('That place is not on the surface', '그곳은 표면 위가 아닙니다'), true); return null; }
  const held = host.hold(obj);
  const { live } = held;
  const grow = new Expand(app.doc, obj, live, hit.vertex, p);
  let where = at;
  let snap = false;
  const sets = new Set();
  let pending = null;
  const show = () => {
    pending = null;
    const under = host.under(where);
    if (snap) { if (under) sets.add((grow.before.sets ?? live.sets)?.[under.triangle] ?? 1); grow.to(0, grow.snapped(sets)); } else grow.to(under ? grow.falloff[under.vertex] : grow.most);
    host.redrawAll();
  };
  const later = () => { pending ??= host.window().requestAnimationFrame(show); };
  const done = () => { if (pending) { host.window().cancelAnimationFrame(pending); show(); } host.end(); grow.done(); host.keep(obj, held, nameOf(getOp(id))); };
  const TYPES = { 1: 'GEODESIC', 2: 'TOPOLOGY', 3: 'TOPOLOGY_DIAGONALS', 4: 'SPHERICAL' };
  show();
  return {
    cursor: 'crosshair', hint: `${t('Move to grow. F inverts, E keeps what was there, G fades, Ctrl takes whole face sets, 1–4 change the way it grows, W Q repeat it, Space moves its origin', '포인터를 움직이면 넓어집니다. F 반전, E 이전 것 유지, G 옅어지게, Ctrl 면 세트째로, 1–4 넓어지는 방식, W Q 되풀이, 스페이스 시작점 옮기기')}. ${ends()}`,
    down(e) { if (e.button === 0) done(); else host.cancel(); },
    move(e, to) {
      where = to;
      if (e.ctrlKey !== snap) { snap = e.ctrlKey; sets.clear(); }
      if (host.space) { const under = host.under(to); if (under && under.vertex !== grow.vertex) grow.start(under.vertex); }
      later();
    },
    up() {},
    key(e, key) {
      if (key === 'Enter') { done(); return; }
      if (key === 'f') grow.p.invert = !grow.p.invert;
      else if (key === 'e') grow.p.use_mask_preserve = !grow.p.use_mask_preserve;
      else if (key === 'g') grow.p.use_falloff_gradient = !grow.p.use_falloff_gradient;
      else if (TYPES[key]) grow.start(grow.vertex, TYPES[key]);
      else if (key === 'w' || key === 'q') grow.p.loop_count = Math.max(1, (grow.p.loop_count ?? 1) + (key === 'w' ? 1 : -1));
      else return;
      later();
    },
    draw(g, w, h, view) { const [x, y, k] = view.project(live.point(grow.vertex)); if (k > 0) outline(g, () => g.arc(x, y, 4, 0, TAU), '#ffd166', 1.4); },
    cancel() { if (pending) host.window().cancelAnimationFrame(pending); grow.cancel(); host.drop(obj, held); },
  };
}

// ─────────────── sizes, strengths and angles by the pointer

/** `what`: 'size', 'strength', 'weight', 'hardness', 'angle' or 'maskAngle'. */
export function radialModal(host, what) {
  const { app } = host;
  const { doc } = app;
  const mode = host.mode();
  const { values } = activeBrush(doc, mode);
  const start = host.mouse();
  const number = typed();
  const scene = what === 'size' && values.lockSize !== 'VIEW' && mode !== 'UV' && !host.flat;
  const keys = what === 'size' ? ['size', 'radius'] : [{ angle: 'textureAngle' }[what] ?? what];
  const before = keys.map((key) => [key, values[key]]);
  const FULL = 100; // pixels for a whole strength
  const px = host.brushPixels();
  const turns = what === 'angle' || what === 'maskAngle';
  const r0 = what === 'size' ? px : turns ? 70 : Math.max(8, values[what] * FULL);
  const turn0 = turns ? values[keys[0]] * Math.PI / 180 : 0;
  // The pointer begins on the rim of the circle as it is now.
  const center = turns ? { x: start.x - Math.cos(turn0) * r0, y: start.y + Math.sin(turn0) * r0 } : { x: start.x - r0, y: start.y };
  let radius = r0;
  const set = () => {
    const given = number.value;
    if (what === 'size') {
      if (given !== null) radius = scene ? (given / Math.max(1e-9, before[1][1])) * px : (given / before[0][1]) * px;
      const k = Math.max(0.5 / before[0][1], radius / px);
      setBrushValue(doc, mode, 'size', Math.max(1, Math.round(before[0][1] * k)));
      setBrushValue(doc, mode, 'radius', Math.max(1e-4, before[1][1] * k));
    } else if (!turns) { if (given !== null) radius = given * FULL; setBrushValue(doc, mode, what, Math.max(0, Math.min(what === 'strength' ? 10 : 1, radius / FULL))); } else if (given !== null) setBrushValue(doc, mode, keys[0], given);
    host.paint();
  };
  const note = () => { const v = activeBrush(doc, mode).values; return number.text || (what === 'size' ? (scene ? v.radius.toFixed(3) : `${v.size} px`) : turns ? `${v[keys[0]].toFixed(1)}°` : v[what].toFixed(3)); };
  const done = () => { host.end(); app.invalidate(); };
  return {
    cursor: 'none', hint: `${t('Move the pointer or type a number', '포인터를 움직이거나 숫자를 입력하세요')}. ${ends()}`,
    down(e) { if (e.button === 0) done(); else host.cancel(); },
    move(e, p) {
      if (number.text) return;
      if (turns) {
        let angle = (Math.atan2(center.y - p.y, p.x - center.x) * 180) / Math.PI;
        if (e.ctrlKey) angle = Math.round(angle / 15) * 15;
        setBrushValue(doc, mode, keys[0], (angle + 360) % 360);
        host.paint();
        return;
      }
      radius = Math.hypot(p.x - center.x, p.y - center.y);
      if (e.ctrlKey) radius = Math.round(radius / 10) * 10;
      if (what === 'size') radius = Math.max(1, radius);
      set();
    },
    up() {},
    key(e, key) { if (key === 'Enter') { done(); return; } if (number.key(e)) set(); },
    draw(g) {
      const { x, y } = center;
      if (!turns && what !== 'size') outline(g, () => g.arc(x, y, FULL, 0, TAU), 'rgba(255,255,255,.6)', 1);
      outline(g, () => g.arc(x, y, Math.max(1, turns ? r0 : radius), 0, TAU));
      if (turns) { const a = activeBrush(doc, mode).values[keys[0]] * Math.PI / 180; outline(g, () => { g.moveTo(x, y); g.lineTo(x + Math.cos(a) * r0, y - Math.sin(a) * r0); }); }
      drawNote(g, note(), x - 16, y - 6);
    },
    cancel() { for (const [key, v] of before) setBrushValue(doc, mode, key, v); },
  };
}

/** How fine dynamic topology divides, in whatever way the mode counts it: shown as a triangle of that size on the surface. */
export function detailModal(host) {
  const { app } = host;
  const { doc } = app;
  const way = modeValue(doc, 'SCULPT', 'detailMode');
  const key = { CONSTANT: 'detail', RELATIVE: 'detailPixels', BRUSH: 'detailPercent' }[way];
  const first = modeValue(doc, 'SCULPT', key);
  const start = host.mouse();
  const number = typed();
  let now = first;
  const limit = (v) => Math.max(way === 'CONSTANT' ? 0.0001 : 0.5, Math.min(way === 'BRUSH' ? 100 : way === 'RELATIVE' ? 40 : 1000, v));
  const done = () => { host.end(); if (way === 'CONSTANT') app.op('sculpt.dyntopo_detail_size_edit', { detail_size: now }); else { setModeValue(doc, 'SCULPT', key, now); app.invalidate(); } };
  return {
    cursor: 'ew-resize', hint: `${t('Move left for finer, right for coarser, or type a number', '왼쪽은 촘촘하게, 오른쪽은 성기게, 또는 숫자를 입력하세요')}. ${ends()}`,
    down(e) { if (e.button === 0) done(); else host.cancel(); },
    move(e, p) { if (number.text) return; now = limit(first * Math.exp((p.x - start.x) * (e.shiftKey ? 0.001 : 0.008))); host.paint(); },
    up() {},
    key(e, k) { if (k === 'Enter') { done(); return; } if (number.key(e) && number.value > 0) now = limit(number.value); host.paint(); },
    draw(g, w, h, view) {
      const hit = host.under(start);
      const unit = hit ? view.pixel(hit.point) : null;
      const side = way === 'RELATIVE' ? now : way === 'BRUSH' ? (host.brushPixels() * 2 * now) / 100 : unit ? now / unit : 0;
      const [x, y] = [start.x, start.y];
      if (side) outline(g, () => { for (let i = 0; i < 6; i++) { const [a, b] = [(i / 6) * TAU, ((i + 1) / 6) * TAU]; g.moveTo(x, y); g.lineTo(x + Math.cos(a) * side, y + Math.sin(a) * side); g.lineTo(x + Math.cos(b) * side, y + Math.sin(b) * side); } }, '#fff', 1);
      drawNote(g, number.text || `${+now.toPrecision(3)}${way === 'RELATIVE' ? ' px' : way === 'BRUSH' ? '%' : ''}`, x + 14, y - 12);
    },
  };
}

// ─────────────── moving, turning and sizing what is not masked

export function transformModal(host, kind, { drag = false } = {}) {
  const { app } = host;
  const obj = activeObject(app.doc);
  let held = null;
  let rest = null;
  let from = null;
  let axis = null; // 0, 1, 2 or null
  let view = null;
  let pivot = null;
  let p = null;
  let pending = null;
  const number = typed();
  const begin = (at) => {
    view = host.local(obj);
    held = host.hold(obj);
    rest = held.live.pos.slice();
    pivot = obj.sculptPivot ?? middleOf(held.live, 'UNMASKED') ?? [0, 0, 0];
    from = at;
  };
  const settings = (at, snap) => {
    const [cx, cy] = view.project(pivot);
    if (kind === 'MOVE') {
      const [a, b] = [view.onPlane(from.x, from.y, pivot), view.onPlane(at.x, at.y, pivot)];
      const value = b.map((c, k) => (axis === null || axis === k ? c - a[k] : 0));
      if (axis !== null) {
        // Along an axis it goes as far as the pointer does along that axis on the screen.
        const unit = pivot.map((c, k) => c + (k === axis ? 1 : 0));
        const [ux, uy] = view.project(unit);
        const l = (ux - cx) ** 2 + (uy - cy) ** 2;
        value[axis] = number.value ?? (l > 1e-6 ? ((at.x - from.x) * (ux - cx) + (at.y - from.y) * (uy - cy)) / l : 0);
      } else if (number.value !== null) return { mode: kind, value: [number.value, 0, 0] };
      return { mode: kind, value: snap ? value.map((c) => Math.round(c * 10) / 10) : value };
    }
    if (kind === 'ROTATE') {
      const way = axis === null ? view.toward : [0, 1, 2].map((k) => (k === axis ? 1 : 0));
      const facing = way[0] * view.toward[0] + way[1] * view.toward[1] + way[2] * view.toward[2] < 0 ? -1 : 1;
      let angle = ((Math.atan2(from.y - cy, from.x - cx) - Math.atan2(at.y - cy, at.x - cx)) * 180) / Math.PI;
      angle = ((angle + 540) % 360) - 180;
      if (snap) angle = Math.round(angle / 5) * 5;
      return { mode: kind, angle: number.value ?? angle * facing, axis: [...way] };
    }
    const k = number.value ?? Math.hypot(at.x - cx, at.y - cy) / Math.max(4, Math.hypot(from.x - cx, from.y - cy));
    const scale = snap && number.value === null ? Math.round(k * 10) / 10 : k;
    return { mode: kind, scale: [0, 1, 2].map((i) => (axis === null || axis === i ? scale : 1)) };
  };
  let [lastAt, lastSnap] = [host.mouse(), false];
  const show = () => { pending = null; if (!held) return; p = settings(lastAt, lastSnap); transformSculpt(app.doc, obj, held.live, rest, p); host.redrawAll(); };
  const later = () => { if (held) pending ??= host.window().requestAnimationFrame(show); };
  const done = () => {
    if (pending) { host.window().cancelAnimationFrame(pending); show(); }
    host.end();
    if (!p) { host.drop(obj, held); return; }
    if (kind === 'MOVE') obj.sculptPivot = pivot.map((c, k) => c + p.value[k]);
    host.keep(obj, held, nameOf(getOp('sculpt.transform')));
  };
  if (!drag) begin(host.mouse());
  const note = () => (!p ? '' : kind === 'MOVE' ? p.value.map((c) => c.toFixed(3)).join('  ') : kind === 'ROTATE' ? `${p.angle.toFixed(1)}°` : p.scale.map((c) => c.toFixed(3)).join('  '));
  return {
    cursor: 'move', get waits() { return !held; }, hint: `${t('X, Y, Z keep to an axis, Ctrl snaps, or type a number', 'X, Y, Z는 축 고정, Ctrl은 맞춤, 숫자도 입력할 수 있습니다')}. ${ends()}`,
    down(e, at) { if (e.button !== 0) { host.cancel(); return; } if (!held) { begin(at); lastAt = at; } else done(); },
    move(e, at) { lastAt = at; lastSnap = e.ctrlKey; later(); },
    up() { if (drag && held) done(); },
    key(e, key) {
      if (key === 'Enter') { done(); return; }
      if ('xyz'.includes(key) && key.length === 1) { const k = 'xyz'.indexOf(key); axis = axis === k ? null : k; } else if (!number.key(e)) return;
      later();
    },
    draw(g, w, h, now) {
      if (!pivot) return;
      if (axis !== null) { const ends2 = [-1e3, 1e3].map((s) => now.project(pivot.map((c, k) => c + (k === axis ? s : 0)))); if (ends2.every((q) => q[2] > 0)) outline(g, () => { g.moveTo(ends2[0][0], ends2[0][1]); g.lineTo(ends2[1][0], ends2[1][1]); }, ['#e8596a', '#8cc63f', '#4f9cf0'][axis], 1); }
      drawPivot(g, now, kind === 'MOVE' && p ? pivot.map((c, k) => c + p.value[k]) : pivot);
      if (p) drawNote(g, number.text || note(), host.mouse().x + 16, host.mouse().y - 8);
    },
    cancel() { if (pending) host.window().cancelAnimationFrame(pending); if (held) host.drop(obj, held); },
  };
}

// ─────────────── stencils

/** The stencil of the brush dragged about with the right button: moved, with Shift sized, with Ctrl turned; with Alt the one of the mask. */
export function stencilModal(host, e, p) {
  const { doc } = host.app;
  const mode = host.mode();
  const second = e.altKey;
  const keys = stencilKeys(second);
  const { height } = host.size();
  const { values } = activeBrush(doc, mode);
  const was = { pos: [...values[keys.pos]], size: [...values[keys.size]], angle: values[keys.angle] };
  const way = e.shiftKey ? 'SCALE' : e.ctrlKey ? 'ROTATION' : 'TRANSLATION';
  const about = [was.pos[0], height - was.pos[1]];
  const far = (q) => Math.max(4, Math.hypot(q.x - about[0], q.y - about[1]));
  const turn = (q) => Math.atan2(about[1] - q.y, q.x - about[0]);
  let only = null;
  const op = getOp('brush.stencil_control');
  const common = { ...defaultsOf(op), mode: way, texmode: second ? 'SECONDARY' : 'PRIMARY' };
  const back = () => { setBrushValue(doc, mode, keys.pos, [...was.pos]); setBrushValue(doc, mode, keys.size, [...was.size]); setBrushValue(doc, mode, keys.angle, was.angle); };
  return {
    cursor: 'move', hint: t('X and Y keep to one direction, Esc goes back', 'X와 Y는 한 방향만, Esc는 되돌립니다'), held: true,
    down() {},
    move(_, q) {
      back();
      const on = (k, v, none) => (only === null || only === k ? v : none);
      if (way === 'TRANSLATION') op.exec(host.app.ctx, { ...common, delta: [on(0, q.x - p.x, 0), on(1, p.y - q.y, 0)] });
      else if (way === 'SCALE') { const k = far(q) / far(p); op.exec(host.app.ctx, { ...common, factor: [on(0, k, 1), on(1, k, 1)] }); } else op.exec(host.app.ctx, { ...common, angle: turn(q) - turn(p) });
      host.paint();
    },
    up() { host.end(); host.app.invalidate(); },
    key(_, key) { if (key === 'x') only = only === 0 ? null : 0; if (key === 'y') only = only === 1 ? null : 1; },
    draw() {}, brush: true,
    cancel: back,
  };
}
