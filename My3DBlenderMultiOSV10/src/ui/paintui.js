// Sculpting and painting in a 3D view: strokes with the pointer or a pen, the tools that draw shapes or drag, the shelf, the sidebar, the menus and the
// keys. The mesh is held while it is worked on (livesculpt.js); the cursor and the shapes are drawn over the view (paintcursor.js).
import { activeBrush, brushesOf, modeOfDoc, modeValue, setBrushValue } from '../core/brushes.js';
import { addCurvePoint, curveInView, nearCurve, newPaintCurve, paintCurveOf, scaleBrush, slideCurve } from '../core/brushops.js';
import { viewOf } from '../core/brushview.js';
import { activeObject, worldMatrix } from '../core/doc.js';
import { insideLoop } from '../core/gestures.js';
import { putBack, takeUp } from '../core/livework.js';
import { defaultsOf, getOp } from '../core/ops.js';
import { stencilOf } from '../core/paint.js';
import { toLight } from '../core/paintcolor.js';
import { setPaintMask } from '../core/paintops.js';
import { dyntopoDetail } from '../core/sculptmesh.js';
import { surfaceUnder } from '../core/sculptops.js';
import { openStroke } from '../core/strokerun.js';
import { askOp } from './askop.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { nameOf, t } from './i18n.js';
import { heldMesh, keepMesh } from './livesculpt.js';
import { warmUp } from './warmup.js';
import { menuTitle, openMenuBelow } from './menus.js';
import { formSources, propsForm } from './opform.js';
import { drawBrush, drawPaintCurve, drawPivot, outline, overlayCanvas } from './paintcursor.js';
import { SHAPES, contextItems, faceSetItems, maskItems, maskingItems, paintItems, sculptItems, selectItems } from './paintmenus.js';
import { detailModal, filterModal, gestureModal, pickAt, pickModal, radialModal, stencilModal, transformModal } from './paintmodal.js';
import { paintPanels } from './paintpanels.js';
import { nameChoices, wordOf } from './paintwords.js';
import { bindSession, oldName, sessionTool, takeBrush, takeKind } from './sessiontool.js';
import { button, panel } from './widgets.js';

const KINDS = {
  SCULPT: ['DRAW', 'DRAW_SHARP', 'CLAY', 'CLAY_STRIPS', 'CLAY_THUMB', 'LAYER', 'INFLATE', 'BLOB', 'CREASE', 'SMOOTH', 'PLANE', 'MULTIPLANE_SCRAPE', 'PINCH', 'GRAB', 'ELASTIC_DEFORM', 'SNAKE_HOOK', 'THUMB', 'POSE', 'NUDGE', 'ROTATE', 'TOPOLOGY', 'BOUNDARY', 'CLOTH', 'SIMPLIFY', 'MASK', 'DRAW_FACE_SETS', 'DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR', 'PAINT', 'SMEAR'],
  VERTEX: ['DRAW', 'BLUR', 'AVERAGE', 'SMEAR'], WEIGHT: ['DRAW', 'BLUR', 'AVERAGE', 'SMEAR'], IMAGE: ['DRAW', 'SOFTEN', 'SMEAR', 'CLONE', 'FILL', 'MASK'],
};
/** The tools beside the brushes: [name, icon, English, Korean, operators]. The last one used of a family is the one its button takes up. */
const TOOLS = {
  SCULPT: [
    ['mask', 'mask-box', 'Mask by Shape', '모양으로 마스크', SHAPES.mask], ['hide', 'hide-box', 'Hide by Shape', '모양으로 숨기기', SHAPES.hide], ['face-set', 'sets-box', 'Face Set by Shape', '모양으로 면 세트', SHAPES.sets], ['trim', 'trim-box', 'Trim by Shape', '모양으로 잘라 내기', SHAPES.trim],
    ['project', 'project-line', 'Project Line', '선에 맞춰 평평하게', ['sculpt.project_line_gesture']], ['mesh-filter', 'filter-mesh', 'Mesh Filter', '메시 필터', ['sculpt.mesh_filter']], ['cloth-filter', 'filter-cloth', 'Cloth Filter', '천 필터', ['sculpt.cloth_filter']], ['color-filter', 'filter-color', 'Color Filter', '색 필터', ['sculpt.color_filter']],
    ['edit-face-set', 'face-sets', 'Edit Face Set', '면 세트 고치기', ['sculpt.face_set_edit']], ['mask-by-color', 'color-pick-mask', 'Mask by Color', '색으로 마스크', ['sculpt.mask_by_color']], ['transform', 'tool-transform', 'Transform', '변형', ['sculpt.transform']],
  ],
  VERTEX: [['sample', 'eyedropper', 'Sample Color', '색 집기', ['paint.sample_color']]],
  WEIGHT: [['gradient', 'gradient-weight', 'Weight Gradient', '가중치 그라디언트', ['paint.weight_gradient']], ['sample', 'eyedropper', 'Sample Weight', '가중치 집기', ['paint.weight_sample']], ['sample-group', 'mod-weight', 'Sample Group', '그룹 집기', ['paint.weight_sample_group']]],
  IMAGE: [['sample', 'eyedropper', 'Sample Color', '색 집기', ['paint.sample_color']]],
};
/** The tool in hand in each mode: an operator's id, 'SELECT', or null for the brush. It survives switching workspaces, as do the settings of the tools. */
const inHand = { SCULPT: null, VERTEX: null, WEIGHT: null, IMAGE: null };
const settings = new Map();
const settingsOf = (id) => { if (!settings.has(id)) settings.set(id, { ...defaultsOf(getOp(id)) }); return settings.get(id); };
const lastOfFamily = new Map();
let selectBy = 'BOX';
const TRANSFORMS = { MOVE: ['Move', '이동'], ROTATE: ['Rotate', '회전'], SCALE: ['Scale', '크기'] };
const PROBLEMS = { UVS: ['This mesh has no UVs to paint by: press Add Simple UVs in the sidebar', '칠할 UV가 없습니다: 사이드바의 간단한 UV 추가를 누르세요'], CANVAS: ['No image to paint on: press Add Paint Texture in the sidebar', '칠할 이미지가 없습니다: 사이드바의 칠할 텍스처 추가를 누르세요'] };

export function createPaintUi(app, view) {
  const { ctx } = app;
  bindSession(app);
  formSources.images = () => app.doc.images;
  nameChoices();
  const { root, canvas } = view;
  const win = () => root.ownerDocument.defaultView;

  const mode = () => modeOfDoc(app.doc);
  const active = () => { const m = mode(); return Boolean(m && KINDS[m]) && activeObject(app.doc)?.type === 'MESH'; };
  const size = () => { const { w, h: height } = view.size(); return { width: w, height }; };
  const local = (obj = activeObject(app.doc)) => { const { width, height } = size(); const camera = view.camera(); return viewOf(camera.projectionMatrix, camera.matrixWorldInverse, worldMatrix(app.doc, obj), width, height); };
  const held = (obj = activeObject(app.doc)) => { let now = heldMesh(obj); if (!now) { now = takeUp(obj, null, app.doc); keepMesh(obj, now); } return now; };
  const under = (p) => { const obj = activeObject(app.doc); if (!obj?.data?.faces?.length) return null; const v = local(obj); return surfaceUnder(held(obj).live, v, [p.x, v.height - p.y]); };
  const redrawAll = () => { for (const each of app.editorsOf('view3d')) each.redraw?.(); view.redraw(); };
  const pictures = () => { for (const type of ['image', 'uv']) for (const editor of app.editorsOf(type)) editor.refresh?.(); };

  // ─────────────── what operators ask of the view the pointer was in last
  const readPixel = ([x, up]) => {
    view.draw();
    const gl = canvas.getContext('webgl2');
    const { width, height } = size();
    const out = new Uint8Array(4);
    gl?.readPixels(Math.round((x / width) * canvas.width), Math.round((up / height) * canvas.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return [...out.subarray(0, 3)].map((c) => toLight(c / 255));
  };
  const putCursor = (point) => { const e = worldMatrix(app.doc, activeObject(app.doc)).elements; app.doc.cursor = [0, 1, 2].map((k) => e[k] * point[0] + e[4 + k] * point[1] + e[8 + k] * point[2] + e[12 + k]); };
  const hooks = {
    paintView: (obj) => local(obj), screenColor: readPixel, pictureAt: null, paintMode: null, picture: null, shownImage: null, grabView: (w, high) => view.grab(w, high),
    placeCursor: ([x, up]) => { const hit = under({ x, y: size().height - up }); if (!hit) return false; putCursor(hit.point); return true; },
  };
  const use = () => { if (ctx.paintOwner !== api) Object.assign(ctx, hooks, { paintOwner: api }); ctx.viewSize = [size().width, size().height]; app.startOp = startOp; };

  // ─────────────── things that go on for a while
  let modal = null;
  let stroke = null;
  let space = false;
  let inside = false;
  let ctrl = false;
  const end = () => { modal = null; space = false; canvas.style.cursor = ''; app.status(''); over.draw(); };
  const host = {
    app, mode, size, local, under, held, redrawAll, window: win, mouse: () => view.mouse(), openMenuAt: (items) => view.openMenuAt(items), paint: () => over.draw(), end,
    get space() { return space; },
    cancel() { const was = modal; end(); was?.cancel?.(); redrawAll(); },
    start: (next) => start(next),
    /** Takes the mesh in hand; until keep or drop nobody else does. */
    hold(obj) { const now = takeUp(obj, heldMesh(obj), app.doc); now.busy = true; keepMesh(obj, now); return now; },
    keep(obj, now, label) { putBack(obj, now); now.busy = false; keepMesh(obj, now); app.commit(label); now.live.drawnRev = app.doc._rev; redrawAll(); },
    drop(obj, now) { now.busy = false; keepMesh(obj, null); app.touch(); redrawAll(); },
    brushPixels: () => brushPixels(under(view.mouse())),
  };
  const start = (next) => {
    if (!next) return false;
    if (modal) host.cancel();
    use();
    modal = next;
    canvas.style.cursor = next.cursor ?? '';
    if (next.hint) app.status(next.hint);
    over.draw();
    return true;
  };

  /** The brush's radius on the screen where the pointer is; off the surface it stays what it was. */
  let lastPixels = 0;
  const brushPixels = (hit) => {
    const { values } = activeBrush(app.doc, mode());
    if (values.lockSize === 'VIEW') return values.size;
    const obj = activeObject(app.doc);
    const { box } = held(obj).live;
    const at = hit?.point ?? [0, 1, 2].map((k) => (box[k] + box[k + 3]) / 2);
    lastPixels = values.radius / Math.max(1e-12, local(obj).pixel(at));
    return lastPixels;
  };

  // ─────────────── operators that need the pointer
  /** Starts an operator that draws a shape, waits for a place or is dragged; false for all others. `at`: where the pointer was when a key was pressed. */
  const startOp = (id, props = {}, at = null) => {
    const op = getOp(id);
    if (!op || !active() || !app.canRun(id)) return false;
    const given = () => ({ ...settingsOf(id), ...props });
    if (op.gesture) return start(gestureModal(host, op.gesture, { id, props: given() }));
    if (op.filter) { Object.assign(settingsOf(id), props); setTool(id); app.status(t('Drag over the view, right for more and left for the other way', '뷰 위에서 끄세요. 오른쪽은 더, 왼쪽은 반대입니다')); return true; }
    if (op.picks) { use(); if (at) pickAt(host, id, given(), at); else start(pickModal(host, id, given())); return true; }
    if (op.size) return start(detailModal(host));
    if (op.transform) return start(transformModal(host, props.mode ?? 'MOVE'));
    return false;
  };
  const go = (id, props = {}, at = null) => { use(); if (!startOp(id, props, at) && app.canRun(id)) app.op(id, props); return true; };
  /** An operator as a menu row. `pick`: the place comes from a click; `ask`: its settings are asked for first; `optional`: no row when there is none. */
  const item = (id, props = {}, label = null, { shortcut = null, pick = false, ask = false, optional = false, ...more } = {}) => {
    const op = getOp(id);
    if (!op) return optional ? false : null;
    const row = view.opItem(id, props, label ?? undefined, more.icon ? { icon: more.icon } : {});
    const shown = op.props.filter((p) => !p.hidden);
    const run = () => {
      use();
      if (ask && shown.length) askOp(app, id, { height: Math.min(440, 120 + shown.length * 34), values: props ?? {}, title: label });
      else if (pick) start(pickModal(host, id, { ...defaultsOf(op), ...props })); else go(id, props ?? {});
    };
    return { ...row, ...more, shortcut: shortcut ?? row.shortcut, onClick: run };
  };

  // ─────────────── tools
  const masking = () => { const m = mode(); return m === 'SCULPT' || !m ? null : modeValue(app.doc, m, 'faceMask') ? 'face' : m !== 'IMAGE' && modeValue(app.doc, m, 'vertMask') ? 'vert' : null; };
  const tool = () => (inHand[mode()] === 'SELECT' && !masking() ? null : inHand[mode()]);
  const setTool = (id) => { if (modal) host.cancel(); inHand[mode()] = id; app.invalidate(); over.draw(); };
  const setMasking = (key) => { setPaintMask(app.doc, mode(), key, !modeValue(app.doc, mode(), key)); app.commitSelection(); redrawAll(); };

  /** What lies in a shape is selected, so that only that is painted. */
  const selectIn = (kind, points, how) => {
    const obj = activeObject(app.doc);
    const { live } = held(obj);
    const v = local(obj);
    const byFace = masking() === 'face';
    const mesh = obj.data;
    const hidden = new Set(mesh.hideF ?? []);
    const [x0, x1] = [points[0][0], points.at(-1)[0]].sort((a, b) => a - b);
    const [y0, y1] = [points[0][1], points.at(-1)[1]].sort((a, b) => a - b);
    const within = kind === 'BOX' ? (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 : (x, y) => insideLoop(points, x, y);
    const seen = (p) => {
      const [x, y, w] = v.project(p);
      if (w <= 0 || !within(x, y)) return false;
      if (view.state.xray) return true;
      const { origin, direction } = v.ray(x, y);
      const hit = live.raycast(origin, direction);
      return !hit || Math.hypot(...hit.point.map((c, k) => c - p[k])) < v.pixel(p) * 3;
    };
    const found = byFace ? mesh.faces.flatMap((face, f) => (!hidden.has(f) && seen([0, 1, 2].map((k) => face.reduce((s, i) => s + live.point(i)[k], 0) / face.length)) ? [f] : [])) : mesh.verts.flatMap((_, i) => (!live.hideV[i] && seen(live.point(i)) ? [i] : []));
    put(mesh, byFace, found, how);
  };
  const put = (mesh, byFace, found, how) => {
    const key = byFace ? 'selF' : 'selV';
    const now = new Set(how === 'set' ? [] : mesh[key] ?? []);
    for (const i of found) if (how === 'sub' || (how === 'toggle' && now.has(i))) now.delete(i); else now.add(i);
    mesh[key] = [...now].sort((a, b) => a - b);
    app.commitSelection();
    redrawAll();
  };
  const howOf = (e) => (e.shiftKey ? 'add' : e.ctrlKey ? 'sub' : 'set');
  const selectShape = (kind) => {
    let how = 'set';
    const shape = gestureModal(host, kind, { take: (k, points) => selectIn(k, points, how) });
    return start(Object.assign(Object.create(shape), { cursor: 'crosshair', hint: t('Drag over what to paint, with Shift to add and Ctrl to take away', '칠할 곳 위로 끄세요. Shift는 더하기, Ctrl은 빼기입니다'), down(e, p) { how = howOf(e); shape.down(e, p); } }));
  };
  const pickOne = (p, how) => { const hit = under(p); const byFace = masking() === 'face'; put(activeObject(app.doc).data, byFace, hit ? [byFace ? held().live.face[hit.triangle] : hit.vertex] : [], how === 'add' ? 'toggle' : how); };
  /** The selecting tool: a click takes one, a drag draws the shape. */
  const pressSelect = (e, p) => {
    const how = howOf(e);
    const shape = gestureModal(host, selectBy, { take: (k, points) => selectIn(k, points, how) });
    let far = false;
    start({
      cursor: 'crosshair', draw: (...args) => { if (far) shape.draw(...args); }, key() {}, down: (ev, q) => shape.down(ev, q),
      move(ev, q) { far ||= Math.hypot(q.x - p.x, q.y - p.y) > 4; if (far) shape.move(ev, q); },
      up(ev, q) { if (far) shape.up(ev, q); else { end(); pickOne(p, how); } },
    });
    modal.down(e, p);
  };

  // ─────────────── strokes
  const now = () => win().performance.now() / 1000;
  const sampleOf = (e, p) => ({ x: p.x, y: p.y, pressure: e.pointerType === 'pen' ? e.pressure || 0 : 1, tilt: e.pointerType === 'pen' && (e.tiltX || e.tiltY) ? [e.tiltX / 90, e.tiltY / 90] : null, time: e.timeStamp / 1000 });
  const stencilNow = () => {
    const cover = mode() === 'IMAGE' ? app.images[sessionTool.stencil] : null;
    if (!cover) return null;
    const { width, height } = size();
    return stencilOf(cover, { mode: sessionTool.stencilMode, size: sessionTool.stencilSize, angle: sessionTool.stencilAngle, offset: [width / 2, height / 2] });
  };
  const beginStroke = (e, p, curve = null) => {
    const obj = activeObject(app.doc);
    const m = mode();
    if (!obj.data.faces.length) return;
    use();
    const { values } = activeBrush(app.doc, m);
    if (m === 'IMAGE' && values.type === 'CLONE' && e.ctrlKey) {
      const hit = under(p);
      if (hit) { putCursor(hit.point); app.commitSelection(); app.status(t('Cloning from here', '여기서 복제합니다')); }
      return;
    }
    ctx.strokeProblem = null;
    const run = openStroke(ctx, obj, m, { view: local(obj), invert: e.ctrlKey, smooth: e.shiftKey, held: heldMesh(obj), stencil: stencilNow(), curve });
    if (!run) { const words = PROBLEMS[ctx.strokeProblem]; app.status(words ? t(...words) : '', true); return; }
    keepMesh(obj, run.held);
    run.held.busy = true;
    stroke = { run, obj, mode: m, ticking: 0, from: p, method: values.strokeMethod };
    run.begin(sampleOf(e, p));
    if (values.strokeMethod === 'AIRBRUSH') tick();
    strokeShown();
  };
  const tick = () => { if (!stroke) return; stroke.ticking = win().requestAnimationFrame(tick); if (stroke.run.tick(now())) strokeShown(); };
  const strokeShown = () => { redrawAll(); over.draw(); if (stroke?.mode === 'IMAGE') pictures(); };
  const moveStroke = (e, p) => {
    const r = root.getBoundingClientRect();
    // What draws the surface to where the pointer is needs only its last place; what is laid down along the way needs all of them.
    const { restores, type } = stroke.run.stroke;
    const list = restores || type === 'CLOTH' ? [] : e.getCoalescedEvents?.() ?? [];
    if (list.length > 1) for (const each of list) stroke.run.move(sampleOf(each, { x: each.clientX - r.left, y: each.clientY - r.top })); else stroke.run.move(sampleOf(e, p));
    strokeShown();
  };
  const endStroke = (keep = true) => {
    const { run, obj, mode: m, ticking } = stroke;
    if (ticking) win().cancelAnimationFrame(ticking);
    stroke = null;
    const changed = keep ? run.finish() : run.cancel();
    run.held.busy = false;
    if (keep && changed) {
      keepMesh(obj, run.held);
      const { live, multires } = run.held;
      app.commit(t('Brush Stroke', '브러시 스트로크'), { stroke: { data: obj.data, verts: m === 'SCULPT' && !multires && !live.remade ? live.stored : [] } });
      run.held.live.drawnRev = app.doc._rev;
    } else if (!keep) { if (!changed) keepMesh(obj, null); app.touch(); }
    if (m === 'IMAGE') pictures();
    redrawAll();
    over.draw();
  };
  /** Paints along the paint curve. */
  const drawCurve = () => {
    const curve = paintCurveOf(app.doc, mode());
    if (!curve || curve.points.length < 2) return;
    const points = curveInView(curve, size().height);
    beginStroke({ ctrlKey: false, shiftKey: false, pointerType: 'mouse', timeStamp: 0 }, { x: points[0].co[0], y: points[0].co[1] }, points);
    if (stroke) endStroke();
  };
  /** Changing the paint curve with the pointer: Ctrl adds a point and draws its handles out, a drag moves what is near. */
  const curveDown = (e, p) => {
    const m = mode();
    const { height } = size();
    const at = [p.x, height - p.y];
    let curve = paintCurveOf(app.doc, m);
    let grip = null;
    if (e.ctrlKey) { curve ??= newPaintCurve(app.doc, m); grip = { index: addCurvePoint(curve, at), part: 'right', align: true }; } else {
      grip = curve && nearCurve(curve, at);
      if (!grip) return;
      const bit = { left: 1, co: 2, right: 4 }[grip.part];
      curve.points.forEach((q, i) => { if (!e.shiftKey) q.sel = 0; if (i === grip.index) q.sel = grip.part === 'co' ? 7 : (q.sel ?? 0) | bit; });
    }
    let last = at;
    start({
      cursor: 'move', down() {}, key() {}, draw() {},
      move(ev, q) { const to = [q.x, height - q.y]; slideCurve(curve, grip, [to[0] - last[0], to[1] - last[1]], grip.align || ev.shiftKey); last = to; over.draw(); },
      up() { end(); app.commit(t('Paint Curve', '페인트 커브')); },
    });
  };

  // ─────────────── the pointer
  const capture = (e) => { try { canvas.setPointerCapture(e.pointerId); } catch { /* a press that a test made up */ } };
  const useTool = (id, e, p) => {
    const op = getOp(id);
    const given = { ...settingsOf(id) };
    if (op.picks) {
      if (e.shiftKey && 'preserve_previous_mask' in given) given.preserve_previous_mask = true;
      if (e.ctrlKey && id === 'sculpt.face_set_edit') given.mode = { GROW: 'SHRINK', SHRINK: 'GROW' }[given.mode] ?? given.mode;
      pickAt(host, id, given, p);
      return;
    }
    start(op.gesture ? gestureModal(host, op.gesture, { id, props: given }) : op.filter ? filterModal(host, id, given) : transformModal(host, given.mode, { drag: true }));
    modal?.down(e, p);
  };
  const pointerDown = (e, p) => {
    if (!active()) return false;
    use();
    inside = true;
    if (modal) { capture(e); if (e.button === 2) view.eatMenu(); modal.down(e, p); return true; }
    if (stroke) { if (e.button === 2) { view.eatMenu(); endStroke(false); } return true; }
    const { values } = activeBrush(app.doc, mode());
    if (e.button === 2) {
      if (tool() || (e.altKey ? values.maskTexture && values.maskMapping : values.texture && values.textureMapping) !== 'STENCIL') return false;
      capture(e);
      view.eatMenu();
      start(stencilModal(host, e, p));
      return true;
    }
    if (e.button !== 0 || e.altKey) return false;
    capture(e);
    const id = tool();
    if (id === 'SELECT') pressSelect(e, p);
    else if (id) useTool(id, e, p);
    // Shift and Ctrl together draw a mask as a loop, whatever the brush is.
    else if (mode() === 'SCULPT' && e.ctrlKey && e.shiftKey) { start(gestureModal(host, 'LASSO', { id: 'paint.mask_lasso_gesture', props: settingsOf('paint.mask_lasso_gesture') })); modal.down(e, p); } else if (values.strokeMethod === 'CURVE') curveDown(e, p);
    else beginStroke(e, p);
    return true;
  };
  const pointerMove = (e, p) => {
    if (!active()) { if (inside) { inside = false; over.draw(); } return false; }
    if (!inside) { inside = true; use(); }
    ctrl = e.ctrlKey;
    if (modal) { modal.move(e, p); return true; }
    if (stroke) { moveStroke(e, p); return true; }
    warmUp(heldMesh(activeObject(app.doc)), app.doc, mode());
    over.draw();
    return false;
  };
  const pointerUp = (e, p) => {
    if (modal) { modal.up(e, p); return true; }
    if (stroke) { if (e.button === 0) endStroke(); return true; }
    return false;
  };
  const stop = () => { if (stroke) endStroke(); if (modal) host.cancel(); };

  // While something goes on every key belongs to it, before the program's own shortcuts (Space plays the animation, Ctrl+Z undoes).
  const onKeydown = (e) => {
    if (ctrl !== e.ctrlKey) { ctrl = e.ctrlKey; if (inside && active()) over.draw(); }
    if (!modal && !stroke) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (key === 'Escape') { if (modal) host.cancel(); else endStroke(false); return; }
    if (!modal) return;
    if (key === ' ') { space = true; return; }
    modal.key?.(e, key);
  };
  const onKeyup = (e) => { ctrl = e.ctrlKey; if (e.key === ' ') space = false; if (inside && active()) over.draw(); };
  const keyTarget = win();
  keyTarget.addEventListener('keydown', onKeydown, true);
  keyTarget.addEventListener('keyup', onKeyup, true);
  const onLeave = () => { if (!modal && !stroke) { inside = false; over.draw(); } };
  canvas.addEventListener('pointerleave', onLeave);

  // ─────────────── what lies over the view
  const over = overlayCanvas(root, (g, width, height) => {
    const obj = active() ? activeObject(app.doc) : null;
    if (!obj?.data.faces.length) return false;
    const m = mode();
    const v = local(obj);
    const p = view.mouse();
    const { values } = activeBrush(app.doc, m);
    if (values.strokeMethod === 'CURVE' && !tool()) drawPaintCurve(g, app.doc, m, height);
    if (tool() === 'sculpt.transform' && obj.sculptPivot && !modal) drawPivot(g, v, obj.sculptPivot);
    if (modal) { modal.draw?.(g, width, height, v); if (!modal.brush) return true; }
    if (tool() || (!inside && !stroke)) return true;
    const hit = under(p);
    drawBrush(g, app, { mode: m, view: v, hit, x: p.x, y: p.y, px: brushPixels(hit), invert: ctrl, busy: Boolean(stroke), width, height });
    if (stroke?.method === 'LINE') outline(g, () => { g.moveTo(stroke.from.x, stroke.from.y); g.lineTo(p.x, p.y); });
    return true;
  });

  // ─────────────── the shelf
  const toolbar = (bar, toolButton) => {
    const m = mode();
    const { id: now_, values } = activeBrush(app.doc, m);
    const id = tool();
    const symbol = m === 'SCULPT' ? 'sb' : 'pb';
    for (const type of KINDS[m]) {
      const on = !id && values.type === type;
      const of = brushesOf(app.doc, m).filter((b) => b.values.type === type);
      // Pressing the kind in hand once more offers all the brushes of that kind.
      bar.append(toolButton(`brush-${oldName(type)}`, `${symbol}-${type}`, wordOf(type), (e) => {
        if (on && of.length > 1) { openMenuBelow(e.currentTarget, of.map((b) => ({ label: b.essential ? nameOf(b) : b.name, icon: `${symbol}-${type}`, checked: b.id === now_, testid: `brush-pick-${b.id}`, onClick: () => { takeBrush(app.doc, m, b.id); app.invalidate(); } }))); return; }
        takeKind(app.doc, m, type);
        setTool(null);
      }, on));
    }
    for (const [name, picture, en, ko, ids] of TOOLS[m]) {
      const on = ids.includes(id);
      const which = on ? id : lastOfFamily.get(name) ?? ids[0];
      bar.append(toolButton(name, picture, ids.length > 1 ? `${t(en, ko)}: ${nameOf(getOp(which))}` : t(en, ko), (e) => {
        if (on && ids.length > 1) { openMenuBelow(e.currentTarget, ids.map((x) => ({ label: nameOf(getOp(x)), icon: { BOX: 'tool-box', LASSO: 'tool-lasso', LINE: 'project-line', POLYLINE: 'curve' }[getOp(x).gesture], checked: x === id, testid: `tool-pick-${x}`, onClick: () => { lastOfFamily.set(name, x); setTool(x); } }))); return; }
        setTool(on ? null : which);
      }, on));
    }
    if (masking()) bar.append(toolButton('paint-select', selectBy === 'BOX' ? 'tool-box' : 'tool-lasso', t('Select what to paint', '칠할 곳 선택'), (e) => {
      if (id !== 'SELECT') { setTool('SELECT'); return; }
      openMenuBelow(e.currentTarget, [['BOX', 'Box', '상자', 'tool-box'], ['LASSO', 'Lasso', '올가미', 'tool-lasso']].map(([k, en, ko, look]) => ({ label: t(en, ko), icon: look, checked: k === selectBy, onClick: () => { selectBy = k; app.invalidate(); } })));
    }, id === 'SELECT'));
  };

  // ─────────────── the sidebar
  const toolPanel = () => {
    const id = tool();
    if (!id || id === 'SELECT') return [];
    const op = getOp(id);
    const values = settingsOf(id);
    const unused = new Set(['start_mouse', 'iteration_count', 'active_face_set', ...(op.filter ? ['area_normal_radius'] : []), ...(op.transform ? ['value', 'angle', 'axis', 'scale'] : [])]);
    const shown = { ...op, props: op.props.filter((p) => !unused.has(p.name)).map((p) => (op.transform ? { ...p, names: TRANSFORMS } : p)) };
    const form = propsForm(shown, values, (next) => { Object.assign(values, next); app.invalidate(); });
    return [panel('paint-tool', nameOf(op), [...form, button(t('Back to the Brush', '브러시로 돌아가기'), () => setTool(null), { icon: 'tool-brush', className: 'block', testid: 'tool-back' })], { icon: op.icon })];
  };
  const detailNow = () => { const obj = activeObject(app.doc); const set = Object.fromEntries(['detailMode', 'detail', 'detailPixels', 'detailPercent'].map((k) => [k, modeValue(app.doc, 'SCULPT', k)])); return dyntopoDetail(set, activeBrush(app.doc, 'SCULPT').values.radius, local(obj).pixel(obj.sculptPivot ?? [0, 0, 0])); };
  const panels = () => [...toolPanel(), ...paintPanels(app, { mode: mode(), redraw: () => over.draw(), refresh: () => app.invalidate(), opItem: item, detailNow, voxel: () => view.voxel() })];

  // ─────────────── menus and keys
  const radial = (what) => { if (!['size', 'strength', 'weight'].includes(what) && !activeBrush(app.doc, mode()).values[what === 'angle' ? 'texture' : 'maskTexture']) return false; return start(radialModal(host, what)); };
  const ui = { app, mode, item, transform: (kind) => start(transformModal(host, kind)), radial, masking, setMasking, setTool, selectShape };
  const titles = () => {
    const m = mode();
    return [
      masking() ? menuTitle(t('Select', '선택'), () => selectItems(ui), 'menu-select') : null,
      m === 'SCULPT' ? menuTitle(t('Sculpt', '스컬프트'), () => sculptItems(ui), 'menu-object') : menuTitle(m === 'WEIGHT' ? t('Weights', '가중치') : t('Paint', '칠하기'), () => paintItems(ui, m), 'menu-object'),
      m === 'SCULPT' ? menuTitle(t('Mask', '마스크'), () => maskItems(ui), 'menu-mask') : null,
      m === 'SCULPT' ? menuTitle(t('Face Sets', '면 세트'), () => faceSetItems(ui), 'menu-face-sets') : null,
      m !== 'SCULPT' ? h('span', { className: 'hdr-group' }, maskingItems(ui).filter((x) => m !== 'IMAGE' || x.key === 'faceMask').map((x) => h('button', { type: 'button', className: `hdr-btn${x.checked ? ' on' : ''}`, title: x.label, dataset: { testid: `paint-${x.key}` }, onClick: x.onClick }, icon(x.icon, 14)))) : null,
    ];
  };

  const brushKey = (type) => () => { takeKind(app.doc, mode(), type); setTool(null); };
  const menuAt = (items) => { view.openMenuAt(items.filter((x) => x !== false)); };
  const run = (id, props) => (p) => go(id, props, p);
  const SCULPT_KEYS = {
    '+v': brushKey('DRAW'), '+s': brushKey('SMOOTH'), '+p': brushKey('PINCH'), '+i': brushKey('INFLATE'), '+g': brushKey('GRAB'), '+l': brushKey('LAYER'), 'S+t': brushKey('PLANE'), '+c': brushKey('CLAY'), 'S+c': brushKey('CREASE'), '+k': brushKey('SNAKE_HOOK'), '+m': brushKey('MASK'),
    '+b': run('paint.mask_box_gesture'), 'A+m': run('paint.mask_flood_fill', { mode: 'VALUE', value: 0 }), 'C+i': run('paint.mask_flood_fill', { mode: 'INVERT' }), '+a': () => menuAt(maskItems(ui)), '+w': () => menuAt(faceSetItems(ui)), 'C+g': run('sculpt.face_sets_create', { mode: 'MASKED' }),
    'S+a': run('sculpt.expand', { target: 'MASK', falloff_type: 'GEODESIC', invert: false, use_modify_active: false }), 'SA+a': run('sculpt.expand', { target: 'MASK', falloff_type: 'NORMALS', invert: false, use_modify_active: false }),
    'S+w': run('sculpt.expand', { target: 'FACE_SETS', falloff_type: 'GEODESIC', invert: false, use_modify_active: false }), 'SA+w': run('sculpt.expand', { target: 'FACE_SETS', falloff_type: 'BOUNDARY_FACE_SET', invert: false, use_modify_active: true }),
    'C+w': run('sculpt.face_set_edit', { mode: 'GROW' }), 'CA+w': run('sculpt.face_set_edit', { mode: 'SHRINK' }),
    '+h': run('sculpt.face_set_change_visibility', { mode: 'TOGGLE' }), 'S+h': run('sculpt.face_set_change_visibility', { mode: 'HIDE_ACTIVE' }), 'A+h': run('paint.hide_show_all', { action: 'SHOW' }), 'CS+i': run('paint.visibility_invert'),
    '+PageUp': run('paint.visibility_filter', { action: 'GROW' }), '+PageDown': run('paint.visibility_filter', { action: 'SHRINK' }),
    'C+d': run('sculpt.dynamic_topology_toggle'), '+r': () => { if (modeValue(app.doc, 'SCULPT', 'dyntopo')) go('sculpt.dyntopo_detail_size_edit'); else view.voxel(); }, 'C+r': run('object.voxel_remesh'), 'S+x': run('sculpt.sample_color'),
  };
  const PAINT_KEYS = {
    VERTEX: { 'C+x': run('paint.vertex_color_set'), 'S+x': run('paint.sample_color') },
    WEIGHT: { 'C+x': run('paint.weight_set'), 'S+x': run('paint.weight_sample'), 'CS+x': run('paint.weight_sample_group'), 'S+a': run('paint.weight_gradient'), 'C+f': () => radial('weight') },
    IMAGE: { 'S+x': run('paint.sample_color') },
  };
  const COMMON_KEYS = {
    '+f': () => radial('size'), 'S+f': () => radial('strength'), 'C+f': () => radial('angle'), 'CA+f': () => radial('maskAngle'), '+x': run('paint.brush_colors_flip'),
    '+e': () => { const row = contextItems(ui, mode()).find((x) => x?.testid === 'brush-menu-strokeMethod'); if (!row) return false; return menuAt(row.items); },
    'S+s': () => { const { values } = activeBrush(app.doc, mode()); if (!['SPACE', 'DOTS', 'AIRBRUSH'].includes(values.strokeMethod)) return false; setBrushValue(app.doc, mode(), 'smoothStroke', !values.smoothStroke); app.status(values.smoothStroke ? t('Stabilized strokes off', '손떨림 보정 꺼짐') : t('Stabilized strokes on', '손떨림 보정 켜짐')); app.invalidate(); return true; },
  };
  const selectKeys = (kind) => {
    const pre = `paint.${kind}_select_`;
    return {
      '+a': run(`${pre}all`, { action: 'SELECT' }), 'A+a': run(`${pre}all`, { action: 'DESELECT' }), 'C+i': run(`${pre}all`, { action: 'INVERT' }), '+b': () => selectShape('BOX'), '+l': run(`${pre}linked_pick`), 'S+l': run(`${pre}linked_pick`, kind === 'face' ? { deselect: true } : { select: false }), 'C+l': run(`${pre}linked`),
      '+h': run(`${pre}hide`, { unselected: false }), 'S+h': run(`${pre}hide`, { unselected: true }), 'C++': run(`${pre}more`), 'C+-': run(`${pre}less`),
    };
  };
  const PAINT_COMMON = { 'A+h': run('paint.face_vert_reveal'), '+1': () => setMasking('faceMask'), '+2': () => setMasking(mode() === 'IMAGE' ? 'faceMask' : 'vertMask') };
  const curveKeys = { '+Enter': drawCurve, '+x': () => app.op('paintcurve.delete_point'), '+Delete': () => app.op('paintcurve.delete_point'), '+a': () => app.op('paintcurve.select', { toggle: true }) };
  const onKey = (e, key) => {
    if (!active()) return false;
    use();
    const m = mode();
    const code = e.code ?? '';
    const letter = /^Key([A-Z])$/.exec(code)?.[1].toLowerCase() ?? /^Digit(\d)$/.exec(code)?.[1] ?? { NumpadAdd: '+', NumpadSubtract: '-' }[code] ?? key;
    const combo = `${e.ctrlKey || e.metaKey ? 'C' : ''}${e.shiftKey ? 'S' : ''}${e.altKey ? 'A' : ''}+${letter}`;
    if (tool() && key === 'Escape') { setTool(null); return true; }
    if (combo === '+BracketLeft' || combo === '+[' || combo === '+BracketRight' || combo === '+]') { scaleBrush(app.doc, m, combo.endsWith('[') || combo.endsWith('Left') ? 0.9 : 1.1); app.invalidate(); over.draw(); return true; }
    const kind = masking();
    const drawn = !tool() && activeBrush(app.doc, m).values.strokeMethod === 'CURVE' && paintCurveOf(app.doc, m);
    for (const table of [drawn ? curveKeys : null, kind ? selectKeys(kind) : null, m === 'SCULPT' ? SCULPT_KEYS : PAINT_KEYS[m], m === 'SCULPT' ? null : PAINT_COMMON, COMMON_KEYS]) {
      const act = table?.[combo];
      if (act) { if (act({ ...view.mouse() }) === false) continue; return true; }
    }
    return false;
  };

  const api = {
    active, busy: () => Boolean(modal || stroke), pointerDown, pointerMove, pointerUp, cancel: stop,
    wheel(e) { if (!active()) return false; if (modal || stroke) return true; if (!e.ctrlKey) return false; scaleBrush(app.doc, mode(), e.deltaY > 0 ? 0.9 : 1.1); app.invalidate(); over.draw(); return true; },
    frame: () => { if (active() || inside) over.draw(); }, toolbar, panels, titles, contextItems: () => contextItems(ui, mode()).filter((x) => x !== false), onKey, tool, setTool, startOp, use, modal: () => modal, stroke: () => stroke, settingsOf,
    dispose() {
      if (modal) host.cancel();
      if (stroke) endStroke();
      keyTarget.removeEventListener('keydown', onKeydown, true);
      keyTarget.removeEventListener('keyup', onKeyup, true);
      canvas.removeEventListener('pointerleave', onLeave);
      over.dispose();
      if (ctx.paintOwner === api) { for (const key of [...Object.keys(hooks), 'viewSize', 'paintOwner']) delete ctx[key]; app.startOp = null; }
    },
  };
  // The held mesh belongs to no view: scripts and menus work on it too, so that what is drawn stays what is there.
  ctx.heldMesh = heldMesh;
  ctx.keepMesh = keepMesh;
  return api;
}
