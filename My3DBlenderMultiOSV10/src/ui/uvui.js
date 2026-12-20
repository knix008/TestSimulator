// The UV editor: the map of the mesh over its picture, choosing by click, box, lasso, circle, loop and path, moving, turning and sizing with the
// pointer, the 2D cursor, and the menus and keys of the UV operators.
import { activeObject, getMaterial } from '../core/doc.js';
import { insideLasso, option } from '../core/mouse.js';
import { getOp } from '../core/ops.js';
import { STICKY, UV_MODES, UV_SIMILAR, areaUV, crossesBox, crossesCircle, linkedUVs, loopUVs, nearestCorner, nearestEdge, nearestFace, openUVs, pathUVs, pickUV, selectedCorners, selectedUVFaces, uvFaces, uvModeOf } from '../core/uvsel.js';
import { UV_PIVOTS, boxOf, pivotGroups } from '../core/uvedit.js';
import { UV_ALIGN } from '../core/uvstitch.js';
import { activeUVName, setActiveUVMap, uvMapsOf } from '../core/uvmaps.js';
import { h, parseNumber, replace } from './dom.js';
import { flatNav, flatWheel } from './flatnav.js';
import { createFlatView } from './flatview.js';
import { icon } from './icons.js';
import { enumName, nameOf, t } from './i18n.js';
import { menuTitle, openMenu } from './menus.js';
import './meshwords.js';
import { saveSequence } from './physicsui.js';
import { baseColorImage } from './sync.js';
import { createUVPaint } from './uvpaint.js';

const MODE_ICON = { VERTEX: 'mesh-vertex', EDGE: 'mesh-edge', FACE: 'mesh-face', ISLAND: 'uv-island' };
const MODE_NAME = { VERTEX: ['Vertex', '꼭짓점'], EDGE: ['Edge', '엣지'], FACE: ['Face', '면'], ISLAND: ['Island', '아일랜드'] };
const ALIGN_ICON = { ALIGN_S: 'align-line', ALIGN_T: 'align-line', ALIGN_U: 'align-line' };
const MOVES = { G: ['Move', '이동', 'tool-move'], R: ['Rotate', '회전', 'tool-rotate'], S: ['Scale', '크기', 'tool-scale'] };
const [REACH, MIN_ZOOM, MAX_ZOOM] = [12, 0.05, 50];
const zoomed = (z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

export function createUVEditor(app, el, area) {
  const state = area.state ??= { zoom: 0.8, x: 0, y: 0 };
  const canvas = h('canvas', { className: 'uv-canvas', dataset: { testid: 'uv-canvas' } });
  const root = h('div', { className: 'view3d', dataset: { testid: 'uv-editor' } }, canvas);
  el.append(root);
  let dirty = true;
  const redraw = () => { dirty = true; app.requestFrame(); };
  const mesh = () => { const o = activeObject(app.doc); return o?.type === 'MESH' ? o.data : null; };
  const mapped = () => { const m = mesh(); return m?.uvs ? m : null; };
  const editing = () => app.doc.mode === 'EDIT' && Boolean(mesh());

  // ─────────────── the picture, and where things are
  const materialImage = () => {
    for (const id of activeObject(app.doc)?.materials ?? []) {
      const graph = id && getMaterial(app.doc, id)?.nodes;
      const image = graph && (baseColorImage(graph) ?? graph.nodes.find((n) => n.type === 'TEX_IMAGE' && n.values?.image)?.values.image);
      if (image && app.images[image]) return image;
    }
    return null;
  };
  const picture = () => { const id = state.image === 'NONE' ? null : state.image && app.images[state.image] ? state.image : materialImage(); return id ? app.images[id] : null; };
  let sheet = { of: null, canvas: null };
  const pictureCanvas = () => {
    const p = picture();
    if (!p?.rgba) return null;
    if (sheet.of !== p.rgba || sheet.version !== p.version) {
      const c = document.createElement('canvas');
      [c.width, c.height] = [p.width, p.height];
      const data = p.rgba instanceof Float32Array ? Uint8ClampedArray.from(p.rgba, (x) => x * 255) : new Uint8ClampedArray(p.rgba);
      c.getContext('2d').putImageData(new ImageData(data, p.width, p.height), 0, 0);
      sheet = { of: p.rgba, version: p.version, canvas: c };
    }
    return sheet.canvas;
  };
  const layout = () => {
    const r = root.getBoundingClientRect();
    const p = picture();
    const wide = p ? p.width / p.height : 1;
    const side = Math.min(r.width, r.height) * state.zoom;
    const [sw, sh] = wide >= 1 ? [side, side / wide] : [side * wide, side];
    return { w: r.width, h: r.height, sw, sh, ox: (r.width - sw) / 2 + state.x, oy: (r.height - sh) / 2 + state.y };
  };
  const toScreen = (uv, l) => [l.ox + uv[0] * l.sw, l.oy + (1 - uv[1]) * l.sh];
  const toUV = (p, l = layout()) => [(p.x - l.ox) / l.sw, 1 - (p.y - l.oy) / l.sh];
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  let mouse = { x: 0, y: 0 };
  /** What the operators ask of the editor they run in. */
  const serve = () => {
    app.ctx.uvImage = () => { const p = picture(); return p && { size: [p.width, p.height] }; };
    app.ctx.uvRegion = () => { const l = layout(); return (x, y) => toUV({ x, y: l.h - y }, l); };
    app.ctx.saveFiles = (files, name) => {
      const bytes = files.map((f) => ({ name: f.name, bytes: typeof f.data === 'string' ? new TextEncoder().encode(f.data) : f.data }));
      saveSequence(bytes, `${name}_uv`).then((to) => { if (to) app.status(t(`Saved: ${to}`, `저장했습니다: ${to}`)); }).catch((error) => app.status(error?.message ?? String(error), true));
    };
  };
  serve();

  // ─────────────── drawing
  let region = null;
  let circle = false;
  let boxNext = false;
  const drawRegion = (g) => {
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1;
    g.beginPath();
    if (circle) g.arc(mouse.x, mouse.y, option(app.settings, 'circleRadius'), 0, Math.PI * 2);
    if (region) {
      g.setLineDash([4, 3]);
      if (region.shape === 'lasso') region.points.forEach(([x, y], i) => { if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      else g.rect(Math.min(region.x, mouse.x), Math.min(region.y, mouse.y), Math.abs(mouse.x - region.x), Math.abs(mouse.y - region.y));
      g.fillStyle = 'rgba(255,255,255,.07)';
      g.fill();
    }
    g.stroke();
    g.setLineDash([]);
  };
  const drawCursor = (g, l) => {
    const [x, y] = toScreen(app.doc.uvCursor ?? [0, 0], l);
    g.lineWidth = 1.4;
    g.setLineDash([4, 4]);
    for (const [color, offset] of [['#ffffff', 0], ['#e04040', 4]]) { g.strokeStyle = color; g.lineDashOffset = offset; g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.stroke(); }
    g.setLineDash([]);
    g.strokeStyle = '#111';
    g.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + dx * 4, y + dy * 4); g.lineTo(x + dx * 11, y + dy * 11); }
    g.stroke();
  };
  const drawMap = (g, l, m) => {
    const view = openUVs(app.doc, m);
    const { verts, faces, selV, selF, selE } = view.mesh;
    const at = verts.map((p) => toScreen(p, l));
    const byFace = view.kind === 'face';
    const on = new Set(byFace ? selF.flatMap((k) => faces[k]) : selV);
    const full = new Set(byFace ? selF : faces.flatMap((face, k) => (face.every((p) => on.has(p)) ? [k] : [])));
    const trace = (face) => { face.forEach((p, i) => { if (i) g.lineTo(at[p][0], at[p][1]); else g.moveTo(at[p][0], at[p][1]); }); g.closePath(); };
    for (const [chosen, color] of [[false, 'rgba(140,160,190,.13)'], [true, 'rgba(239,139,60,.32)']]) {
      g.beginPath();
      faces.forEach((face, k) => { if (full.has(k) === chosen) trace(face); });
      g.fillStyle = color;
      g.fill();
    }
    g.lineWidth = 1;
    g.strokeStyle = '#dddddd';
    g.beginPath();
    faces.forEach(trace);
    g.stroke();
    const edges = view.kind === 'edge' ? new Set(selE ?? []) : null;
    g.lineWidth = 1.6;
    g.strokeStyle = '#ef8b3c';
    g.beginPath();
    faces.forEach((face, k) => face.forEach((p, i) => {
      const q = face[(i + 1) % face.length];
      if (byFace ? full.has(k) : edges ? edges.has(p < q ? `${p}_${q}` : `${q}_${p}`) : on.has(p) && on.has(q)) { g.moveTo(at[p][0], at[p][1]); g.lineTo(at[q][0], at[q][1]); }
    }));
    g.stroke();
    at.forEach(([x, y], p) => {
      const pin = m.uvPins && view.corners[p].some(([f, i]) => m.uvPins[`${f}:${i}`]);
      if (byFace && !pin) return;
      const r = pin ? 3 : 2;
      g.fillStyle = pin ? '#e04040' : on.has(p) ? '#ef8b3c' : '#111';
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    });
    if (byFace) faces.forEach((face, k) => {
      const [x, y] = [0, 1].map((axis) => face.reduce((s, p) => s + at[p][axis], 0) / face.length);
      g.fillStyle = full.has(k) ? '#ef8b3c' : '#111';
      g.fillRect(x - 2, y - 2, 4, 4);
    });
  };
  const draw = () => {
    dirty = false;
    const l = layout();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(l.w * dpr) || canvas.height !== Math.round(l.h * dpr)) { canvas.width = Math.round(l.w * dpr); canvas.height = Math.round(l.h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#2b2b2b';
    g.fillRect(0, 0, l.w, l.h);
    g.fillStyle = '#3a3a3a';
    g.fillRect(l.ox, l.oy, l.sw, l.sh);
    const behind = pictureCanvas();
    if (behind) { g.imageSmoothingEnabled = l.sw < behind.width * 2; g.drawImage(behind, l.ox, l.oy, l.sw, l.sh); }
    g.strokeStyle = behind ? 'rgba(90,90,90,.45)' : '#555';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i <= 8; i++) {
      const [x, y] = [l.ox + (i / 8) * l.sw, l.oy + (i / 8) * l.sh];
      g.moveTo(x, l.oy); g.lineTo(x, l.oy + l.sh);
      g.moveTo(l.ox, y); g.lineTo(l.ox + l.sw, y);
    }
    g.stroke();
    const m = mesh();
    if (m?.uvs) { drawMap(g, l, m); drawCursor(g, l); if (region || circle) drawRegion(g); return; }
    g.fillStyle = '#999';
    g.font = '12px sans-serif';
    g.textAlign = 'center';
    g.fillText(m ? t('This mesh has no UV map: use UV › Smart UV Project', '이 메시에 UV 맵이 없습니다: UV › 스마트 UV 투영') : t('Select a mesh', '메시를 선택하세요'), l.w / 2, l.h / 2);
  };

  // ─────────────── choosing
  const chosen = () => { app.commitSelection(); redraw(); };
  /** How far in the map a number of pixels reaches. */
  const span = (pixels) => { const l = layout(); return pixels / Math.min(l.sw, l.sh); };
  const byFace = (m) => ['FACE', 'ISLAND'].includes(uvModeOf(app.doc, m));
  const under = (m, p) => (byFace(m) ? nearestFace(m, uvFaces(app.doc, m), toUV(p), 0) : (uvModeOf(app.doc, m) === 'EDGE' ? nearestEdge : nearestCorner)(m, uvFaces(app.doc, m), toUV(p), span(REACH)));
  const click = (p, e) => {
    const m = mapped();
    if (!m) return;
    if ((e.ctrlKey || e.metaKey) && pathUVs(app.doc, m, { at: toUV(p), fill: e.shiftKey })) { chosen(); return; }
    pickUV(app.doc, m, toUV(p), { how: e.shiftKey ? 'toggle' : 'set', limit: byFace(m) ? 0 : span(REACH), emptyClears: option(app.settings, 'clickEmptyDeselects') });
    chosen();
  };
  const loopClick = (p, e) => { const m = mapped(); if (m && loopUVs(app.doc, m, toUV(p), { ring: e.ctrlKey, extend: e.shiftKey, limit: span(40) })) chosen(); };
  const circleAt = (p, how) => {
    const m = mapped();
    if (!m) return;
    const l = layout();
    const r = option(app.settings, 'circleRadius');
    areaUV(app.doc, m, (uv) => { const [x, y] = toScreen(uv, l); return Math.hypot(x - p.x, y - p.y) <= r; }, { how, crosses: crossesCircle(toUV(p, l), r / Math.max(l.sw, l.sh)) });
    app.touch();
    redraw();
  };
  const endRegion = (p) => {
    const { shape, points, x, y, how } = region;
    region = null;
    const m = mapped();
    const l = layout();
    if (!m) return;
    if (shape === 'lasso') {
      const inside = (uv) => insideLasso(points, ...toScreen(uv, l));
      areaUV(app.doc, m, inside, { how, crosses: (a, b) => [0.25, 0.5, 0.75].some((k) => inside([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k])) });
    } else {
      const [[x0, y0], [x1, y1]] = boxOf([toUV({ x, y }, l), toUV(p, l)]);
      areaUV(app.doc, m, ([u, v]) => u >= x0 && u <= x1 && v >= y0 && v <= y1, { how, crosses: crossesBox(x0, y0, x1, y1) });
    }
    chosen();
  };

  // ─────────────── moving, turning, sizing
  let modal = null;
  const pivot = () => app.doc.uvPivot ?? 'CENTER';
  const putBack = () => { const m = modal.mesh; if (modal.whole) m.uvs = structuredClone(modal.whole); for (const [f, i, u, v] of modal.before) m.uvs[f][i] = [u, v]; };
  const startModal = (type, { release = false, cancelled = null, from = mouse } = {}) => {
    const m = mapped();
    const corners = m ? selectedCorners(app.doc, m) : [];
    if (!corners.length) { app.status(t('No UVs are selected', '선택한 UV 가 없습니다'), true); return false; }
    const centers = pivotGroups(app.doc, m).map((g) => g.center);
    modal = { type, release, cancelled, mesh: m, whole: app.doc.uvLiveUnwrap ? structuredClone(m.uvs) : null, axis: null, typed: '', start: { ...from }, before: corners.map(([f, i]) => [f, i, ...m.uvs[f][i]]), middle: toScreen([0, 1].map((k) => centers.reduce((s, c) => s + c[k], 0) / centers.length), layout()), turned: 0, angle: null, props: {} };
    track();
    return true;
  };
  const track = () => {
    const { type, start, middle, typed, axis, snap } = modal;
    const l = layout();
    const value = typed && Number.isFinite(parseNumber(typed)) ? parseNumber(typed) : null;
    const still = type === 'S' ? 1 : 0;
    const spread = (v) => [axis === 'Y' ? still : v, axis === 'X' || (type === 'G' && !axis) ? still : v];
    if (type === 'G') {
      const way = [(mouse.x - start.x) / l.sw, (start.y - mouse.y) / l.sh].map((d) => (snap ? Math.round(d * 16) / 16 : d));
      modal.props = { move: value != null ? spread(value) : [axis === 'Y' ? 0 : way[0], axis === 'X' ? 0 : way[1]] };
    } else if (type === 'R') {
      const angle = (Math.atan2(middle[1] - mouse.y, mouse.x - middle[0]) * 180) / Math.PI;
      modal.angle ??= (Math.atan2(middle[1] - start.y, start.x - middle[0]) * 180) / Math.PI;
      modal.turned += ((((angle - modal.angle + 180) % 360) + 360) % 360) - 180;
      modal.angle = angle;
      modal.props = { angle: value ?? (snap ? Math.round(modal.turned / 5) * 5 : modal.turned) };
    } else {
      const far = (p) => Math.hypot(p.x - middle[0], p.y - middle[1]);
      const k = value ?? far(mouse) / Math.max(1, far(start));
      modal.props = { scale: spread(snap ? Math.round(k * 10) / 10 : k) };
    }
    putBack();
    getOp('uv.transform').exec(app.ctx, { move: [0, 0], angle: 0, scale: [1, 1], pivot: pivot(), ...modal.props });
    const [shown] = Object.values(modal.props);
    app.status(`${t(...MOVES[type])}${axis ? ` ${axis}` : ''}: ${typed || [shown].flat().map((x) => x.toFixed(type === 'R' ? 1 : 3)).join(', ')}   [${type === 'R' ? '' : 'X/Y · '}Ctrl ${t('steps', '단계')} · Enter ${t('confirm', '확정')} · Esc ${t('cancel', '취소')}]`);
    app.touch();
    redraw();
  };
  const endModal = (keep) => {
    const { props, cancelled } = modal;
    putBack();
    modal = null;
    app.status('');
    const none = props.scale ? 1 : 0;
    if (keep && Object.values(props).flat().some((x) => Math.abs(x - none) > 1e-9)) app.op('uv.transform', { ...props, pivot: pivot() });
    else { app.touch(); if (!keep) cancelled?.(); }
    redraw();
  };
  const modalKey = (key) => {
    if (key === 'Enter' || key === ' ') { endModal(true); return; }
    if (key === 'Escape') { endModal(false); return; }
    if ((key === 'x' || key === 'y') && modal.type !== 'R') modal.axis = modal.axis === key.toUpperCase() ? null : key.toUpperCase();
    else if (key === 'Backspace') modal.typed = modal.typed.slice(0, -1);
    else if (/^[0-9.-]$/.test(key)) modal.typed += key;
    track();
  };

  // ─────────────── the pointer
  const brushes = createUVPaint(app, { root, canvas, state, layout, toUV, mesh: mapped, redraw, header: () => buildHeader() });
  let press = null;
  let eaten = 0;
  const eatMenu = () => { eaten = performance.now(); };
  const endCircle = () => { circle = false; press = null; app.status(''); chosen(); };
  canvas.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    serve();
    mouse = local(e);
    if (!modal && !circle && brushes.down(e, mouse)) { if (e.button === 2) eatMenu(); return; }
    if (modal && e.button !== 1) { if (e.button === 2) eatMenu(); endModal(e.button === 0); return; }
    if (circle && e.button === 2) { eatMenu(); endCircle(); return; }
    if (circle && e.button === 0) { press = { circle: e.shiftKey || e.ctrlKey ? 'sub' : 'add' }; canvas.setPointerCapture(e.pointerId); circleAt(mouse, press.circle); return; }
    if (e.button === 2 && e.shiftKey) { eatMenu(); app.op('uv.cursor_set', { location: toUV(mouse) }); redraw(); return; }
    if (e.button === 0 && e.altKey) {
      const from = mouse;
      window.addEventListener('pointerup', (u) => { const p = local(u); if (Math.hypot(p.x - from.x, p.y - from.y) < 4) loopClick(p, u); }, { once: true });
    }
    const [ox, oy, zoom0] = [state.x, state.y, state.zoom];
    if (flatNav(app, e, { pan: (dx, dy) => { state.x = ox + dx; state.y = oy + dy; redraw(); }, zoom: (dy) => { state.zoom = zoomed(zoom0 * Math.exp(-dy * 0.01)); redraw(); } }) || e.button !== 0 || e.altKey) return;
    canvas.setPointerCapture(e.pointerId);
    const m = mapped();
    press = { ...mouse, hit: Boolean(m) && !boxNext && Boolean(under(m, mouse)) };
  });
  canvas.addEventListener('pointermove', (e) => {
    mouse = local(e);
    if (!modal && brushes.move(e, mouse)) return;
    if (modal) { modal.snap = e.ctrlKey; track(); return; }
    if (circle) { if (press?.circle) circleAt(mouse, press.circle); redraw(); return; }
    if (region) { region.points.push([mouse.x, mouse.y]); redraw(); return; }
    if (!press || Math.hypot(mouse.x - press.x, mouse.y - press.y) < 3) return;
    const p = press;
    press = null;
    const m = mapped();
    if (!m) return;
    if (p.hit && !e.ctrlKey && !e.shiftKey) {
      pickUV(app.doc, m, toUV(p), { pass: true, limit: byFace(m) ? 0 : span(REACH) });
      app.commitSelection();
      startModal('G', { release: true, from: p });
      return;
    }
    region = { x: p.x, y: p.y, points: [[p.x, p.y], [mouse.x, mouse.y]], shape: !boxNext && option(app.settings, 'selectShape') === 'lasso' ? 'lasso' : 'box', how: e.shiftKey ? 'add' : e.ctrlKey ? 'sub' : 'set' };
    boxNext = false;
    app.status('');
    redraw();
  });
  canvas.addEventListener('pointerup', (e) => {
    mouse = local(e);
    if (brushes.up()) return;
    if (modal?.release) { endModal(true); return; }
    if (region) { endRegion(mouse); return; }
    const p = press;
    press = null;
    if (p?.circle) chosen();
    else if (p) { boxNext = false; click(mouse, e); }
  });
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); if (performance.now() - eaten < 400) { eaten = 0; return; } mouse = local(e); serve(); openMenu(contextItems(), e.clientX, e.clientY); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (circle) { app.settings.circleRadius = Math.max(4, Math.min(300, Math.round(option(app.settings, 'circleRadius') * (e.deltaY > 0 ? 0.88 : 1.14)))); redraw(); return; }
    const w = flatWheel(app, e);
    if (!w) return;
    if (!w.zoom) { state.x += w.dx; state.y += w.dy; redraw(); return; }
    // What is under the pointer stays there.
    const p = local(e);
    const at = toUV(p);
    state.zoom = zoomed(state.zoom * w.zoom);
    const [x, y] = toScreen(at, layout());
    state.x += p.x - x;
    state.y += p.y - y;
    redraw();
  }, { passive: false });

  // ─────────────── the view
  const frameBox = ([lo, hi]) => {
    const l = layout();
    state.zoom = zoomed(state.zoom * 0.85 * Math.min(l.w / Math.max(1, (hi[0] - lo[0]) * l.sw), l.h / Math.max(1, (hi[1] - lo[1]) * l.sh)));
    const now = layout();
    const [x, y] = toScreen([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2], now);
    state.x += now.w / 2 - x;
    state.y += now.h / 2 - y;
    redraw();
  };
  const frameAll = () => { const m = mapped(); frameBox(boxOf([[0, 0], [1, 1], ...(m ? uvFaces(app.doc, m).flatMap((f) => m.uvs[f]) : [])])); };
  const frameSelected = () => { const m = mapped(); const list = m ? selectedCorners(app.doc, m).map(([f, i]) => m.uvs[f][i]) : []; if (list.length) frameBox(boxOf(list)); else frameAll(); };

  const flat = createFlatView(app, root, {
    uniform: true, all: frameAll, unit: () => { const p = picture(); return p ? [1 / p.width, 1 / p.height] : null; },
    get: () => { const l = layout(); const [x0, y1] = toUV({ x: 0, y: 0 }, l); const [x1, y0] = toUV({ x: l.w, y: l.h }, l); return { x0, x1, y0, y1 }; },
    set: (r) => { const l = layout(); state.zoom = zoomed((state.zoom * l.w) / ((r.x1 - r.x0) * l.sw)); const now = layout(); const [x, y] = toScreen([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2], now); state.x += now.w / 2 - x; state.y += now.h / 2 - y; redraw(); },
    content: () => ({ x0: 0, x1: 1, y0: 0, y1: 1 }),
  });

  // ─────────────── menus
  const corners =() => { const m = mapped(); return m ? selectedCorners(app.doc, m).map(([f, i]) => [f, i, 0]) : []; };
  const go = (id, props) => { if (!app.canRun(id)) return; serve(); app.op(id, props); redraw(); };
  const item = (id, props, label, more = {}) => { const op = getOp(id); return { label: label ?? nameOf(op), icon: op.icon, shortcut: op.key, op: id, disabled: !app.canRun(id), testid: `uvop-${id}`, onClick: () => go(id, props), ...more }; };
  /** The operators that are handed the corners to work on, so that they do so outside Edit Mode too. */
  const onCorners = (id, props, label, more = {}) => item(id, undefined, label, { disabled: !app.canRun(id) || !corners().length, onClick: () => go(id, { corners: corners(), ...props }), ...more });
  const sub = (label, iconName, items, testid) => ({ label, icon: iconName, items, testid });
  const ripMove = () => { if (!app.canRun('uv.rip_move')) return; serve(); if (app.op('uv.rip_move', { location: toUV(mouse) }) !== false && corners().length) startModal('G', { cancelled: () => app.undo() }); };
  const ripItem = () => item('uv.rip_move', undefined, undefined, { onClick: ripMove, disabled: !app.canRun('uv.rip_move') || Boolean(app.doc.uvSync) || !corners().length });
  const pinItems = (testid) => [onCorners('uv.pin', {}, undefined, { icon: 'pin', shortcut: 'P', ...(testid ? {} : { testid: undefined }) }), onCorners('uv.pin', { clear: true }, t('Unpin', '고정 해제'), { icon: 'pin', shortcut: 'Alt+P', testid: testid ? 'uvop-unpin' : undefined }), onCorners('uv.pin', { invert: true }, t('Invert Pins', '고정 반전'), { icon: 'pin', testid: testid ? 'uvop-pin-invert' : undefined })];
  const alignItems = (testid) => UV_ALIGN.map((axis) => onCorners('uv.align', { axis }, enumName(axis), { icon: ALIGN_ICON[axis] ?? 'align', testid: testid ? `uvop-align-${axis.slice(6).toLowerCase()}` : undefined }));
  const snapItems = () => [...['PIXELS', 'CURSOR', 'CURSOR_OFFSET', 'ADJACENT_UNSELECTED'].map((target) => item('uv.snap_selected', { target }, `${t('Selection', '선택한 것')} → ${enumName(target)}`, { testid: `uv-snap-${target}` })), null,
    ...['PIXELS', 'SELECTED', 'ORIGIN'].map((target) => item('uv.snap_cursor', { target }, `${t('Cursor', '커서')} → ${enumName(target)}`, { testid: `uv-cursor-${target}` }))];
  const mergeItems = () => [onCorners('uv.weld', {}, t('At Center', '가운데에'), { icon: 'merge', testid: undefined }), item('uv.snap_selected', { target: 'CURSOR' }, t('At Cursor', '커서 위치에'), { icon: 'cursor', testid: undefined }), item('uv.remove_doubles')];
  const seamItems = () => [item('uv.mark_seam'), item('uv.mark_seam', { clear: true }, t('Clear Seam', '씸 지우기'), { testid: 'uvop-clear-seam', shortcut: undefined }), item('uv.seams_from_islands'), { label: t('Unwrap When Seams Change', '씸이 바뀌면 바로 펼치기'), icon: 'ed-uv', checked: Boolean(app.doc.liveUnwrap), testid: 'uv-seams-unwrap', onClick: () => settle({ live_seams: !app.doc.liveUnwrap }) }];
  const moveItems = () => Object.entries(MOVES).map(([key, [en, ko, iconName]]) => ({ label: t(en, ko), icon: iconName, shortcut: key, disabled: !corners().length, testid: `uv-move-${key}`, onClick: () => startModal(key) }));
  const transformItems = () => [...moveItems(), null, ...[['X', [-1, 1]], ['Y', [1, -1]]].map(([axis, scale]) => item('uv.transform', { scale, pivot: pivot() }, t(`Mirror ${axis}`, `${axis} 미러`), { icon: 'mirror', testid: `uv-mirror-${axis}`, disabled: !corners().length })), null, item('uv.randomize_uv_transform'), item('uv.align_rotation')];
  const MAKE = ['uv.unwrap', 'uv.smart_project', 'uv.cube_project', 'uv.cylinder_project', 'uv.sphere_project', 'uv.lightmap_pack', 'uv.follow_active_quads', 'uv.project_from_view', 'uv.reset'];
  const makeItems = (testid) => MAKE.map((id) => item(id, undefined, undefined, testid ? {} : { testid: undefined }));
  const uvItems = () => [
    ...makeItems(true), item('uv.minimize_stretch', undefined, undefined, { icon: 'mod-smooth' }), null,
    sub(t('Transform', '트랜스폼'), 'tool-transform', transformItems()), sub(t('Snap', '스냅'), 'snap', snapItems()), sub(t('Merge', '병합'), 'merge', mergeItems()), null,
    ...pinItems(true), { label: t('Live Unwrap', '실시간 펼치기'), icon: 'pin', checked: Boolean(app.doc.uvLiveUnwrap), testid: 'uv-live-unwrap', title: t('Moving pinned points lays their part flat again', '고정된 점을 움직이면 그 부분을 바로 다시 폅니다'), onClick: () => settle({ live: !app.doc.uvLiveUnwrap }) }, null,
    onCorners('uv.weld', {}, undefined, { icon: 'merge' }), onCorners('uv.stitch', {}, undefined, { icon: 'mesh-connect', shortcut: 'Alt+V' }), sub(t('Align', '정렬'), 'align', alignItems(true), 'menu-uv-align'), ripItem(), null,
    item('uv.pack_islands'), item('uv.average_islands_scale'), sub(t('Seams', '씸'), 'seam', seamItems()), null,
    item('uv.copy'), item('uv.paste'), null,
    item('uv.hide'), item('uv.hide', { unselected: true }, t('Hide Unselected', '선택하지 않은 것 숨기기'), { shortcut: 'Shift+H', testid: 'uvop-hide-unselected' }), item('uv.reveal'), null, item('uv.export_layout'),
  ];
  const similarItems = () => (mesh() ? UV_SIMILAR[uvModeOf(app.doc, mesh())] : []).map((type) => item('uv.select_similar', { type }, enumName(type), { icon: 'select-similar', shortcut: undefined, testid: `uv-similar-${type}` }));
  const allItem = (action, label, iconName, shortcut) => item('uv.select_all', { action }, label, { icon: iconName, shortcut, testid: `uvop-select-${action}` });
  const selectItems = () => [
    allItem('SELECT', t('All', '모두'), 'select-all', 'A'), allItem('DESELECT', t('None', '해제'), 'select-none', 'Alt+A'), allItem('INVERT', t('Invert', '반전'), 'select-invert', 'Ctrl+I'), null,
    { label: t('Box Select', '상자 선택'), icon: 'tool-box', shortcut: 'B', disabled: !mapped(), onClick: startBox }, { label: t('Circle Select', '원 선택'), icon: 'tool-circle', shortcut: 'C', disabled: !mapped(), onClick: startCircle }, null,
    item('uv.select_more'), item('uv.select_less'), item('uv.select_linked'), item('uv.shortest_path_select'), sub(t('Similar', '비슷한 것'), 'select-similar', similarItems(), 'menu-uv-similar'), null,
    item('uv.select_pinned', undefined, undefined, { icon: 'pin' }), item('uv.select_overlap'), item('uv.select_split'),
  ];
  const settle = (props) => { app.op('uv.editor_settings', props); buildHeader(); redraw(); };
  const viewItems = () => [
    { label: t('Frame All', '전체 맞춤'), icon: 'maximize2', shortcut: 'Home', onClick: frameAll }, { label: t('Frame Selected', '선택 맞춤'), icon: 'maximize2', shortcut: 'Num .', onClick: frameSelected }, null,
    sub(t('Pivot', '중심점'), 'cursor', UV_PIVOTS.map((to) => ({ label: enumName(to), icon: 'cursor', checked: pivot() === to, testid: `uv-pivot-${to}`, onClick: () => settle({ pivot: to }) }))),
    sub(t('Sticky Selection', '붙어 있는 것 함께 선택'), 'link', STICKY.map((sticky) => ({ label: sticky === 'DISABLED' ? t('Off', '끔') : enumName(sticky), icon: 'link', checked: (app.doc.uvSticky ?? 'SHARED_LOCATION') === sticky, testid: `uv-sticky-${sticky}`, onClick: () => settle({ sticky }) }))),
    sub(t('Picture Behind', '뒤에 깔 그림'), 'image', [['', t('From the Material', '재질의 그림')], ['NONE', t('None', '없음')], ...(app.doc.images ?? []).map((i) => [i.id, i.name])].map(([id, label]) => ({ label, icon: 'image', checked: (state.image ?? '') === id, onClick: () => { state.image = id; redraw(); } }))),
  ];
  const contextItems = () => {
    const m = mapped();
    if (!m) return mesh() ? makeItems(false) : [{ label: t('Select a mesh', '메시를 선택하세요'), icon: 'mesh', disabled: true }];
    if (!corners().length) return [...(editing() ? [allItem('SELECT', t('Select All', '모두 선택'), 'select-all', 'A')] : []), item('uv.snap_cursor', { target: 'ORIGIN' }, `${t('Cursor', '커서')} → ${enumName('ORIGIN')}`), { label: t('Frame All', '전체 맞춤'), icon: 'maximize2', shortcut: 'Home', onClick: frameAll }];
    const whole = selectedUVFaces(app.doc, m).length > 0;
    return [...moveItems(), null, ...pinItems(false), sub(t('Align', '정렬'), 'align', alignItems(false)), null, sub(t('Snap', '스냅'), 'snap', snapItems()), sub(t('Merge', '병합'), 'merge', mergeItems()), onCorners('uv.stitch', {}, undefined, { icon: 'mesh-connect', testid: undefined }),
      ...(editing() ? [...(app.doc.uvSync ? [] : [ripItem()]), sub(t('Seams', '씸'), 'seam', seamItems()), ...(whole ? [null, item('uv.pack_islands'), item('uv.average_islands_scale'), item('uv.align_rotation')] : []), null, item('uv.hide')] : [])];
  };

  // ─────────────── header
  let dyn = null;
  let shown = '';
  const setMode = (type) => { const m = mesh(); if (app.canRun('uv.select_mode')) go('uv.select_mode', { type }); else if (m) { app.doc.uvSelectMode = type; chosen(); } buildHeader(); redraw(); };
  const buildHeader = () => {
    if (!dyn) return;
    const m = mesh();
    const maps = m ? uvMapsOf(m) : [];
    const mode = m ? uvModeOf(app.doc, m) : 'VERTEX';
    const sync = Boolean(app.doc.uvSync);
    const key = JSON.stringify([mode, sync, maps, m && activeUVName(m), brushes.key()]);
    if (key === shown) return;
    shown = key;
    replace(dyn,
      h('button', { type: 'button', className: `hdr-btn${sync ? ' on' : ''}`, title: t('Sync Selection: the map and the mesh share one selection', '선택 동기화: 맵과 메시가 같은 선택을 씁니다'), dataset: { testid: 'uv-sync' }, onClick: () => settle({ sync: !app.doc.uvSync }) }, icon('link', 14)),
      ...UV_MODES.filter((x) => !sync || x !== 'ISLAND').map((x) => h('button', { type: 'button', className: `hdr-btn${mode === x ? ' on' : ''}`, title: t(...MODE_NAME[x]), dataset: { testid: `uv-mode-${x}` }, onClick: () => setMode(x) }, icon(MODE_ICON[x], 14))),
      brushes.headerButton(),
      menuTitle(t('View', '뷰'), flat.withItems(viewItems), 'menu-uv-view'), menuTitle(t('Select', '선택'), selectItems, 'menu-uv-select'), menuTitle(t('UV', 'UV'), uvItems, 'menu-uv'),
      maps.length > 1 ? menuTitle(activeUVName(m), () => maps.map((name) => ({ label: name, icon: 'ed-uv', checked: name === activeUVName(mesh()), onClick: () => { if (setActiveUVMap(mesh(), name)) app.commit(t('Active UV Map', '활성 UV 맵')); buildHeader(); redraw(); } })), 'menu-uv-map') : null);
  };

  // ─────────────── keys
  const startBox = () => { boxNext = true; app.status(t('Box Select: drag a box · Shift adds · Ctrl removes · Esc cancels', '상자 선택: 끌어서 상자를 그립니다 · Shift 추가 · Ctrl 제거 · Esc 취소')); };
  const startCircle = () => { circle = true; app.status(t('Circle Select: drag selects · Shift removes · the wheel sizes it · Esc or right click ends', '원 선택: 끌면 선택 · Shift 제거 · 휠로 크기 · Esc 나 오른쪽 클릭으로 끝')); redraw(); };
  const ask = (items) => { const r = canvas.getBoundingClientRect(); openMenu(items, r.left + mouse.x, r.top + mouse.y); };
  const pinAll = (clear) => { const list = corners(); if (list.length) go('uv.pin', { corners: list, clear }); };
  const pickLinked = (e) => { const m = mapped(); if (m && linkedUVs(app.doc, m, { at: toUV(mouse), how: e.shiftKey ? 'sub' : 'add' })) chosen(); };
  const KEYS = {
    g: () => startModal('G'), r: () => startModal('R'), s: () => startModal('S'),
    a: () => go('uv.select_all', { action: 'SELECT' }), 'A+a': () => go('uv.select_all', { action: 'DESELECT' }), 'C+i': () => go('uv.select_all', { action: 'INVERT' }),
    b: startBox, c: startCircle, l: pickLinked, 'S+l': pickLinked, 'C+l': () => go('uv.select_linked'), 'S+g': () => ask(similarItems()),
    p: () => pinAll(false), 'A+p': () => pinAll(true), 'S+p': () => go('uv.select_pinned'), 'C+p': () => go('uv.pack_islands'), 'C+a': () => go('uv.average_islands_scale'),
    v: ripMove, 'A+v': () => { if (corners().length) go('uv.stitch', { corners: corners() }); }, y: () => go('uv.select_split'),
    h: () => go('uv.hide'), 'S+h': () => go('uv.hide', { unselected: true }), 'A+h': () => go('uv.reveal'),
    u: () => ask(makeItems(false)), m: () => ask(mergeItems()), 'S+s': () => ask(snapItems()), 'S+w': () => ask([...alignItems(false), item('uv.align_rotation')]), 'C+e': () => ask(seamItems()),
    'C+c': () => go('uv.copy'), 'C+v': () => go('uv.paste'),
    Home: frameAll, NumpadDecimal: frameSelected, 'C+NumpadAdd': () => go('uv.select_more'), 'C+NumpadSubtract': () => go('uv.select_less'),
  };
  const onKey = (e) => {
    if (!modal && !circle && brushes.onKey(e)) return true;
    const key = /^Key([A-Z])$/.exec(e.code ?? '')?.[1].toLowerCase() ?? (/^Numpad(Decimal|Add|Subtract)$/.test(e.code ?? '') && !modal ? e.code : e.key);
    const held = `${e.ctrlKey || e.metaKey ? 'C' : ''}${e.shiftKey ? 'S' : ''}${e.altKey ? 'A' : ''}`;
    if (modal) { modalKey(key); return true; }
    if (flat.onKey(e)) return true;
    if (circle && ['Escape', 'Enter', 'c'].includes(key)) { endCircle(); return true; }
    if (boxNext && key === 'Escape') { boxNext = false; app.status(''); return true; }
    if (!held && /^[1-4]$/.test(key)) { if (!(app.doc.uvSync && key === '4')) setMode(UV_MODES[key - 1]); return true; }
    const run = KEYS[held ? `${held}+${key}` : key];
    if (!run || !mesh()) return false;
    run(e);
    return true;
  };

  const ro = new ResizeObserver(redraw);
  ro.observe(root);
  return {
    update() { if (modal && modal.mesh !== mesh()) modal = null; buildHeader(); redraw(); },
    frame() { if (dirty) draw(); },
    header(hdr) { dyn = h('span', { className: 'scroll' }); shown = ''; hdr.append(dyn); buildHeader(); },
    onKey,
    api: { at: (uv) => { const r = canvas.getBoundingClientRect(); const [x, y] = toScreen(uv, layout()); return [x + r.left, y + r.top]; }, modal: () => modal, frameAll, frameSelected, state },
    dispose() { ro.disconnect(); flat.dispose(); brushes.dispose(); root.remove(); },
  };
}
