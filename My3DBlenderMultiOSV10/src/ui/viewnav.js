// What the operators of the 3D view (core/viewops.js) need of a view: turning and moving it by step or by pointer, walking and flying, boxes and
// loops drawn over it, locking, the part that is seen or rendered, rulers, and solids drawn on a surface.
import * as THREE from 'three';
import { boneParts, setBoneParts } from '../core/bonekit.js';
import { activeObject, getObject, isVisible, worldMatrix } from '../core/doc.js';
import { insideLasso, option } from '../core/mouse.js';
import { setWorld } from '../core/objectops.js';
import { isSelectable } from '../core/viewlayers.js';
import { orientationAxes } from '../core/xform.js';
import { SLOPE, anglesOf, eyeMatrix, viewDir, viewQuat } from '../core/viewmath.js';
import { MATCAPS, axesAlong } from '../core/viewops.js';
import { h, svg } from './dom.js';
import { t } from './i18n.js';
import { openMenu } from './menus.js';
import { OBJECT_ICON } from '../core/outlinertree.js';
import { matcapFor } from './matcaps.js';

const DEG = Math.PI / 180;
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const VIEW_KEYS = ['target', 'dist', 'yaw', 'pitch', 'roll', 'persp', 'camView', 'camZoom', 'camShift'];
/** Keys of walking and flying → the way they take. */
const WALK_KEYS = { KeyW: [0, 0, 1], ArrowUp: [0, 0, 1], KeyS: [0, 0, -1], ArrowDown: [0, 0, -1], KeyA: [-1, 0, 0], ArrowLeft: [-1, 0, 0], KeyD: [1, 0, 0], ArrowRight: [1, 0, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0], Period: [0, 1, 0], Comma: [0, -1, 0] };
const ADD_NAMES = { CUBE: ['Cube', '큐브'], CYLINDER: ['Cylinder', '원기둥'], CONE: ['Cone', '원뿔'], SPHERE_UV: ['UV Sphere', 'UV 구'], SPHERE_ICO: ['Ico Sphere', '아이코 구'] };

/**
 * `host`: root, canvas, state, camera(), size(), mouse(), project(p), plane(x, y, through), ray(x, y), hitScene(x, y), redraw(), update(), updateCamera(),
 * glide(change), leaveCamera(), viewDrag(kind, dx, dy, about), orbitPivot(p), zoomBy(k, p), regionSelect(within, how), click(p, how), frameSelected(),
 * pickObjects(x, y), transforms, frameShare(), modes().
 */
export function createViewNav(app, host) {
  const { root, canvas, state } = host;
  let tool = null;
  let swallowMenu = false;
  const layer = svg('<svg class="view-marks" data-testid="view-marks" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2"><g data-part="region"></g><g data-part="rulers"></g><g data-part="tool"></g></svg>');
  root.append(layer);
  const part = (name) => layer.querySelector(`[data-part=${name}]`);
  const cross = h('div', { className: 'view-crosshair', style: { display: 'none', position: 'absolute', left: '50%', top: '50%', width: '14px', height: '14px', margin: '-7px 0 0 -7px', pointerEvents: 'none', background: 'linear-gradient(#fff,#fff) 50%/1px 100% no-repeat,linear-gradient(#fff,#fff) 50%/100% 1px no-repeat', mixBlendMode: 'difference' } });
  root.append(cross);
  const say = (text) => setTimeout(() => { if (tool) app.status(text); }, 0);

  const get = () => ({ ...Object.fromEntries(VIEW_KEYS.map((k) => [k, Array.isArray(state[k]) ? [...state[k]] : state[k]])), roll: state.roll ?? 0, camZoom: state.camZoom ?? 1, camShift: [...(state.camShift ?? [0, 0])] });
  const put = (v) => { for (const k of VIEW_KEYS) if (v[k] !== undefined) state[k] = Array.isArray(v[k]) ? [...v[k]] : v[k]; };
  const lockedCamera = () => { const o = state.camView && state.lockCamera ? getObject(app.doc, app.doc.activeCamera) : null; return o ?? null; };
  const cameraView = (obj) => {
    const m = worldMatrix(app.doc, obj);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(m));
    const look = { ...get(), ...anglesOf(q, state.yaw) };
    return { ...look, target: new THREE.Vector3().setFromMatrixPosition(m).addScaledVector(viewDir(look), -look.dist).toArray() };
  };
  let saving = 0;
  const writeCamera = (obj, v) => {
    const keep = [...obj.scale];
    const size = new THREE.Vector3().setFromMatrixScale(worldMatrix(app.doc, obj));
    setWorld(app.doc, obj, eyeMatrix(v).scale(size));
    obj.scale = keep;
    app.touch();
  };
  /**
   * Auto Perspective: a view along an axis is flat, and turning away from it gives back the perspective it had before. `onAxis(null)`: the user chose
   * for themselves, nothing to give back.
   */
  const onAxis = (persp) => {
    if (persp === null) { state.wasPersp = false; return null; }
    if (!option(app.settings, 'autoPersp')) return persp;
    if (persp) state.wasPersp = true;
    return false;
  };
  const offAxis = (persp) => { const back = Boolean(state.wasPersp); state.wasPersp = false; return persp || back; };
  /** Changes the view. With the camera locked to it, the camera goes along. */
  const glide = (change) => {
    const cam = lockedCamera();
    if (cam) { const next = change(cameraView(cam)); if (next === false) return false; writeCamera(cam, next); app.commit(t('Move Camera', '카메라 이동')); return true; }
    const was = state.camView;
    if (was) host.leaveCamera();
    const next = change({ ...get(), camView: was });
    if (next === false) { state.camView = was; return false; }
    if (next.camView === undefined || (was && next.camView === was)) next.camView = false;
    const at = lockPoint();
    if (at) state.lockShift = V(next.target).sub(V(at)).toArray();
    host.glide(() => put(next));
    return true;
  };
  /** Around every way of moving the view by hand: `fn` moves it, then the locked camera follows. */
  const moving = (fn) => {
    const cam = lockedCamera();
    if (cam) { put({ ...cameraView(cam), camView: false }); fn(); writeCamera(cam, get()); state.camView = true; clearTimeout(saving); saving = setTimeout(() => app.commit(t('Move Camera', '카메라 이동')), 350); host.redraw(); return; }
    const at = lockPoint();
    fn();
    if (at) state.lockShift = V(state.target).sub(V(at)).toArray();
  };
  /** Where a locked view looks: the object, its bone, or the 3D cursor. */
  const lockPoint = () => {
    if (state.lockCursor) return [...app.doc.cursor];
    const obj = state.lockObject && getObject(app.doc, state.lockObject);
    if (!obj) return null;
    const m = worldMatrix(app.doc, obj);
    const b = state.lockBone && obj.type === 'ARMATURE' ? boneParts(obj.data, app.doc.mode === 'EDIT' && app.doc.activeId === obj.id ? 'EDIT' : 'POSE', obj.data, { all: true }).find((x) => x.part === 'body' && obj.data.bones[x.index].name === state.lockBone)?.from : null;
    return b ? V(b).applyMatrix4(m).toArray() : new THREE.Vector3().setFromMatrixPosition(m).toArray();
  };
  const follow = (v) => {
    const at = lockPoint();
    if (!at) return v;
    state.target = at.map((c, k) => c + (state.lockShift?.[k] ?? 0));
    return { ...v, target: state.target };
  };

  // ─────────────── what is seen

  const shows = (obj) => Boolean(obj) && isVisible(app.doc, obj) && (!localIds() || localIds().has(obj.id));
  const localIds = () => {
    if (!state.local) return null;
    const ids = state.local.ids.filter((id) => getObject(app.doc, id));
    // In another document, or with all of them deleted, nothing would be left to see.
    if (!ids.length) { delete state.local; return null; }
    return new Set(ids);
  };
  /** Four planes through the eye and the sides of a box on the screen, looking inward. */
  const planesOf = (b) => {
    const corner = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => host.ray(x, y));
    const middle = host.ray((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
    const inside = middle.at(10, new THREE.Vector3());
    return corner.map((r, i) => {
      const next = corner[(i + 1) % 4];
      const plane = new THREE.Plane().setFromCoplanarPoints(r.at(0, new THREE.Vector3()), r.at(10, new THREE.Vector3()), next.at(10, new THREE.Vector3()));
      if (plane.distanceToPoint(inside) < 0) plane.negate();
      return [...plane.normal.toArray(), plane.constant];
    });
  };
  const inClip = (p) => !state.clip || state.clip.every((n) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] + n[3] >= 0);
  const clipPlanes = () => (state.clip ?? []).map((n) => new THREE.Plane(new THREE.Vector3(n[0], n[1], n[2]), n[3]));
  /** In a quad view that cuts: what the other views do not see. Apart from the user's own clipping region. */
  const quadPlanes = () => (api.shooting ? [] : host.quadPlanes?.() ?? []).map((n) => new THREE.Plane(new THREE.Vector3(n[0], n[1], n[2]), n[3]));
  const surfaceAt = (x, y) => { const hit = host.hitScene(x, y); return hit ? [...(hit.point.toArray?.() ?? hit.point)] : host.plane(x, y, V(state.target)).toArray(); };
  /** The nearest surface inside a box, then straight at it; with `out` what is seen now goes into the box. */
  const zoomBox = (b, out) => {
    const { w, h: high } = host.size();
    const share = clamp(Math.max((b.x1 - b.x0) / w, (b.y1 - b.y0) / high), 0.002, 1);
    const [cx, cy] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    return glide((now) => {
      host.updateCamera();
      const toward = viewDir(now);
      const eye = V(now.target).addScaledVector(toward, now.dist);
      let deep = Infinity;
      for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
        const hit = host.hitScene(b.x0 + ((b.x1 - b.x0) * (i + 0.5)) / 9, b.y0 + ((b.y1 - b.y0) * (j + 0.5)) / 9);
        if (hit) deep = Math.min(deep, -V(hit.point.toArray?.() ?? hit.point).sub(eye).dot(toward));
      }
      const depth = Number.isFinite(deep) && now.persp ? Math.max(0.01, deep) : now.dist;
      const at = host.plane(cx, cy, eye.clone().addScaledVector(toward, -depth)).toArray();
      return { ...now, target: at, dist: clamp(out ? depth / share : depth * share, 0.05, 1e5), camView: false };
    });
  };
  /** A box on the view as a part of the camera's picture, from its lower left corner: [x0, y0, x1, y1]. */
  const regionOf = (b) => {
    const { w, h: high } = host.size();
    const [sx, sy, ox = 0, oy = 0] = host.frameShare() ?? [1, 1];
    const [fw, fh] = [w * sx, high * sy];
    const [left, top] = [(w * (1 + ox) - fw) / 2, (high * (1 - oy) - fh) / 2];
    return [(b.x0 - left) / fw, 1 - (b.y1 - top) / fh, (b.x1 - left) / fw, 1 - (b.y0 - top) / fh];
  };
  const regionNow = () => (api.shooting ? null : state.camView ? (app.doc.render.useBorder ? app.doc.render.border : null) : state.region ?? null);
  /** That region in pixels of the view, from its top left corner. */
  const regionPixels = () => {
    const r = regionNow();
    if (!r) return null;
    const { w, h: high } = host.size();
    const [sx, sy, ox = 0, oy = 0] = state.camView ? host.frameShare() ?? [1, 1] : [1, 1];
    const [fw, fh] = [w * sx, high * sy];
    const [left, top] = [(w * (1 + ox) - fw) / 2, (high * (1 - oy) - fh) / 2];
    return { x: left + r.x0 * fw, y: top + (1 - r.y1) * fh, w: (r.x1 - r.x0) * fw, h: (r.y1 - r.y0) * fh };
  };
  /** The region as a share of the whole view, from its lower left corner; null without one. */
  const regionShare = () => {
    const r = regionPixels();
    if (!r) return null;
    const { w, h: high } = host.size();
    const out = { x0: clamp(r.x / w, 0, 1), x1: clamp((r.x + r.w) / w, 0, 1), y0: clamp(1 - (r.y + r.h) / high, 0, 1), y1: clamp(1 - r.y / high, 0, 1) };
    return out.x1 > out.x0 && out.y1 > out.y0 ? out : null;
  };
  /** Sets the renderer up for clipping, a region and a matcap; the function it gives puts everything back. */
  const beforeDraw = (renderer, sync, { rendered, shading }) => {
    const undo = [];
    const planes = [...clipPlanes(), ...quadPlanes()];
    if (planes.length) { renderer.clippingPlanes = planes; undo.push(() => { renderer.clippingPlanes = []; }); }
    const share = rendered ? regionShare() : null;
    if (share) {
      const { w, h: high } = host.size();
      renderer.setClearColor(getComputedStyle(root).getPropertyValue('--viewport-a').trim() || '#3b3b3b', 1);
      renderer.clear();
      renderer.setScissor(share.x0 * w, share.y0 * high, (share.x1 - share.x0) * w, (share.y1 - share.y0) * high);
      renderer.setScissorTest(true);
      undo.push(() => renderer.setScissorTest(false));
    }
    const clay = shading !== 'SOLID' ? null : MATCAPS[state.matcap] ? () => matcapFor(state.matcap, Boolean(state.matcapFlip), state.xray) : app.studioLights?.solid(state);
    if (clay) {
      const dress = (mesh) => { if (!mesh?.isMesh || mesh.userData.hullOf) return; const own = mesh.material; mesh.material = clay(own); undo.push(() => { mesh.material = own; }); };
      for (const item of sync.items.values()) if (item.group.visible) dress(item.mesh);
      for (const c of sync.instanceRoot.children) dress(c);
    }
    return () => { for (const fn of undo.reverse()) fn(); };
  };
  /** Looking through a camera that stays where it is: moving and zooming act on its picture in the view. */
  const framed = () => state.camView && !state.lockCamera && Boolean(getObject(app.doc, app.doc.activeCamera));
  const moveFrame = (dx, dy) => {
    const { w, h: high } = host.size();
    const [x, y] = state.camShift ?? [0, 0];
    state.camShift = [clamp(x + (2 * dx) / w, -4, 4), clamp(y - (2 * dy) / high, -4, 4)];
    host.redraw('view');
  };
  /** The picture × 1/k; what is under `p` stays there. */
  const zoomFrame = (k, p = null) => {
    const was = state.camZoom ?? 1;
    const now = clamp(was / k, 0.05, 100);
    const { w, h: high } = host.size();
    const [x, y] = state.camShift ?? [0, 0];
    const [px, py] = p ? [(2 * p.x) / w - 1, 1 - (2 * p.y) / high] : [0, 0];
    state.camZoom = now;
    state.camShift = [px + ((x - px) * now) / was, py + ((y - py) * now) / was];
    host.redraw('view');
  };
  const realSize = () => {
    const share = host.frameShare();
    if (!share) return false;
    const { w } = host.size();
    const px = (app.doc.render.width * app.doc.render.percent) / 100 / (window.devicePixelRatio || 1);
    state.camZoom = clamp(((state.camZoom ?? 1) * px) / (share[0] * w), 0.05, 100);
    host.redraw();
    return true;
  };

  // ─────────────── tools that hold the pointer

  const begin = (next) => { if (tool) end(false); host.transforms.cancel(); tool = next; canvas.style.cursor = next.cursor ?? 'crosshair'; if (next.hint) say(next.hint); next.start?.(); host.redraw(); return true; };
  const end = (keep, e) => {
    const was = tool;
    if (!was) return;
    tool = null;
    canvas.style.cursor = '';
    part('tool').replaceChildren();
    app.status('');
    if (e?.button === 2) swallowMenu = true;
    if (keep) was.done?.(); else was.undo?.();
    was.stop?.();
    host.redraw();
  };
  const mark = (html) => { part('tool').innerHTML = html; };
  const DASH = 'fill="color-mix(in srgb, var(--accent) 15%, transparent)" stroke="var(--text)" stroke-dasharray="4 3"';

  /** A box pulled over the view, after any press; `done(box, e)` gets it in pixels from the top left. */
  const boxTool = (hint, done, more = {}) => {
    let from = null;
    let to = null;
    const draw = () => {
      const p = to ?? host.mouse();
      const { w, h: high } = host.size();
      if (!from) mark(`<path d="M${p.x} 0V${high}M0 ${p.y}H${w}" stroke="var(--text)" stroke-dasharray="2 4" opacity="0.6"/>`);
      else mark(`<rect x="${Math.min(from.x, p.x)}" y="${Math.min(from.y, p.y)}" width="${Math.abs(p.x - from.x)}" height="${Math.abs(p.y - from.y)}" ${DASH}/>`);
    };
    return begin({
      hint, start: draw, down(e, p) { if (e.button === 2) { end(false, e); return; } from = { ...p }; to = { ...p }; canvas.setPointerCapture(e.pointerId); draw(); },
      move(e, p) { to = { ...p }; draw(); },
      up(e, p) {
        if (!from) return;
        const box = { x0: Math.min(from.x, p.x), x1: Math.max(from.x, p.x), y0: Math.min(from.y, p.y), y1: Math.max(from.y, p.y) };
        end(true, e);
        if (more.any || (box.x1 - box.x0 > 2 && box.y1 - box.y0 > 2)) done(box, e);
      },
    });
  };
  const hintEsc = t('Right click or Esc cancels', '오른쪽 클릭이나 Esc로 취소');
  /** What held keys make of a gesture: Shift adds, Ctrl takes away, both leave what is in both. */
  const howHeld = (e, how) => (e.shiftKey && e.ctrlKey ? 'and' : e.shiftKey ? 'add' : e.ctrlKey ? 'sub' : how);
  const region = (within, how) => { host.regionSelect(within, how); app.selectionDone(); host.redraw(); };
  const inBox = (b) => (s) => s.x >= b.x0 && s.x <= b.x1 && s.y >= b.y0 && s.y <= b.y1;

  const TOOLS = {
    navigate: ({ kind }) => {
      const before = get();
      let last = { ...host.mouse() };
      let turned = 0;
      const about = kind === 'orbit' ? host.orbitPivot(last) : null;
      const { w, h: high } = host.size();
      const pressed = { button: false };
      return begin({
        cursor: 'move', hint: `${{ orbit: t('Orbit: move the pointer', '보기 회전: 포인터를 움직이세요'), pan: t('Pan: move the pointer', '보기 이동: 포인터를 움직이세요'), zoom: t('Zoom: move the pointer', '확대·축소: 포인터를 움직이세요'), dolly: t('Dolly: move the pointer up or down', '앞뒤로: 포인터를 위아래로 움직이세요'), roll: t('Roll: move the pointer round the middle', '기울이기: 포인터를 가운데 둘레로 움직이세요') }[kind]} — ${t('a click or Enter ends, Esc goes back', '클릭이나 Enter로 끝내고 Esc로 되돌립니다')}`,
        move(e, p) {
          const [dx, dy] = [p.x - last.x, p.y - last.y];
          if (kind === 'roll') {
            const a = (q) => Math.atan2(high / 2 - q.y, q.x - w / 2) / DEG;
            turned = a(p) - a(last);
            moving(() => { host.leaveCamera(); state.roll = (state.roll ?? 0) - turned; });
          } else if (kind === 'dolly') {
            const along = (option(app.settings, 'zoomAxis') === 'horizontal' ? dx : -dy) * (option(app.settings, 'invertZoom') ? -1 : 1) * (option(app.settings, 'zoomSpeed') / 100);
            moving(() => { host.leaveCamera(); state.target = V(state.target).addScaledVector(viewDir(state), -along * state.dist * 0.005).toArray(); });
          } else host.viewDrag(kind, dx, dy, about);
          last = { ...p };
          host.redraw('view');
        },
        down(e) { if (e.button === 2) end(false, e); else pressed.button = true; }, up(e) { if (pressed.button) end(true, e); }, undo() { put(before); },
      });
    },
    zoom_border: ({ out = false }) => boxTool(`${t('Zoom: drag a box over what to see. With the middle button or Ctrl it zooms out', '영역 확대: 볼 곳 위로 상자를 끕니다. 가운데 버튼이나 Ctrl로는 축소합니다')}. ${hintEsc}`, (b, e) => zoomBox(b, out || e.button === 1 || e.ctrlKey)),
    clip_border: () => boxTool(`${t('Clipping: drag a box; only what is inside stays visible', '자르기: 상자를 끌면 안에 있는 것만 보입니다')}. ${hintEsc}`, (b) => { state.clip = planesOf(b); refresh(); }),
    render_border: () => boxTool(`${t('Render Region: drag a box', '렌더 영역: 상자를 끄세요')}. ${hintEsc}`, (b) => {
      if (state.camView) { app.op('view3d.render_border', { border: regionOf(b) }); return; }
      const { w, h: high } = host.size();
      state.region = { x0: clamp(b.x0 / w, 0, 1), x1: clamp(b.x1 / w, 0, 1), y0: clamp(1 - b.y1 / high, 0, 1), y1: clamp(1 - b.y0 / high, 0, 1) };
      refresh();
    }),
    select: ({ shape, how, steady = null }) => {
      const hint = `${t('Select: Shift adds, Ctrl removes, both keep only what was selected before too', '선택: Shift는 추가, Ctrl은 제거, 함께 누르면 겹치는 것만 남깁니다')}. ${hintEsc}`;
      if (shape === 'box') return boxTool(hint, (b, e) => region(inBox(b), howHeld(e, how)));
      let path = null;
      let pen = null;
      if (shape === 'lasso') {
        return begin({
          hint, down(e, p) { if (e.button === 2) { end(false, e); return; } path = [[p.x, p.y]]; pen = { ...p }; canvas.setPointerCapture(e.pointerId); },
          move(e, p) {
            if (!path) return;
            // A steadied line trails the pointer on a string.
            if (steady) { const d = Math.hypot(p.x - pen.x, p.y - pen.y); if (d < steady.radius) return; const k = 1 - steady.factor; pen = { x: pen.x + (p.x - pen.x) * k, y: pen.y + (p.y - pen.y) * k }; } else pen = { ...p };
            path.push([pen.x, pen.y]);
            mark(`<polygon points="${path.map((q) => q.join(',')).join(' ')}" ${DASH}/>`);
          },
          up(e) { if (!path) return; const points = path; end(true, e); if (points.length > 2) region((s) => insideLasso(points, s.x, s.y), howHeld(e, how)); },
        });
      }
      let first = how === 'set';
      const dab = (e, p) => { const r = option(app.settings, 'circleRadius'); const now = e.shiftKey || e.buttons === 4 ? 'sub' : first ? 'set' : how === 'sub' ? 'sub' : 'add'; first = false; host.regionSelect((s) => Math.hypot(s.x - p.x, s.y - p.y) <= r, now); app.selecting(); };
      const draw = (p) => mark(`<circle cx="${p.x}" cy="${p.y}" r="${option(app.settings, 'circleRadius')}" ${DASH}/>`);
      return begin({
        hint: `${t('Circle select: drag over things, the wheel sizes the circle', '원 선택: 위로 끌어 선택하고, 휠로 크기를 바꿉니다')}. ${t('Enter or right click ends', 'Enter나 오른쪽 클릭으로 끝냅니다')}`, start: () => draw(host.mouse()),
        down(e, p) { if (e.button === 2) { end(true, e); return; } path = true; canvas.setPointerCapture(e.pointerId); dab(e, p); }, move(e, p) { draw(p); if (path) dab(e, p); }, up() { path = null; app.selectionDone(); },
        wheel(e, w) { app.settings.circleRadius = Math.round(clamp(option(app.settings, 'circleRadius') * 0.88 ** w.turns(), 4, 300)); app.saveSettings(); draw(host.mouse()); },
      });
    },
    select_menu: ({ how }) => { const p = host.mouse(); const list = under(p.x, p.y); if (!list.length) return false; askUnder(list, how); return true; },
    bone_menu: ({ how }) => {
      const p = host.mouse();
      const list = bonesUnder(p.x, p.y);
      if (!list.length) return false;
      setTimeout(() => openMenu(list.map(({ b }) => ({ label: b.name, icon: 'bone', testid: `pick-bone-${b.name}`, onClick: () => app.op('view3d.bone_select_menu', { name: b.name, ...flagsOf(how) }) })), ...screenOf(p)), 0);
      return true;
    },
    mode_pie: () => { const p = host.mouse(); setTimeout(() => openMenu(host.modes(), ...screenOf(p)), 0); return true; },
    walk: () => roam(false),
    fly: () => roam(true),
    ruler: () => rulerTool(),
    interactive_add: (o) => solidTool(o),
  };
  const flagsOf = (how) => ({ extend: how === 'add', deselect: how === 'sub', toggle: how === 'toggle' });
  const screenOf = (p) => { const r = root.getBoundingClientRect(); return [r.left + p.x, r.top + p.y]; };
  /** Every object under the pointer, or whose centre is close by. */
  const under = (x, y) => {
    const out = host.pickObjects(x, y);
    const reach = option(app.settings, 'selectRadius');
    for (const o of app.doc.objects) { if (out.includes(o) || !shows(o)) continue; const s = host.project(new THREE.Vector3().setFromMatrixPosition(worldMatrix(app.doc, o)).toArray()); if (s.z < 1 && Math.hypot(s.x - x, s.y - y) <= reach) out.push(o); }
    return out;
  };
  const askUnder = (list, how) => { const p = host.mouse(); setTimeout(() => openMenu(list.map((o) => ({ label: o.name, icon: OBJECT_ICON[o.type] ?? 'object', checked: app.doc.selected.includes(o.id), testid: `pick-${o.name}`, onClick: () => app.op('view3d.select_menu', { name: o.name, ...flagsOf(how) }) })), ...screenOf(p)), 0); };
  const bonesUnder = (x, y) => {
    const arm = activeObject(app.doc);
    const m = worldMatrix(app.doc, arm);
    const near = [];
    const reach = option(app.settings, 'selectRadius');
    for (const bone of boneParts(arm.data, app.doc.mode)) {
      if (bone.part !== 'body') continue;
      const [a, c] = [bone.from, bone.to].map((p) => host.project(V(p).applyMatrix4(m).toArray()));
      if (a.z > 1 || c.z > 1) continue;
      const [dx, dy] = [c.x - a.x, c.y - a.y];
      const k = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const d = Math.hypot(a.x + dx * k - x, a.y + dy * k - y);
      if (d <= reach) near.push({ b: arm.data.bones[bone.index], i: bone.index, d });
    }
    return near.sort((p, q) => p.d - q.d);
  };
  const pick = (p, how, { center, enumerate, empties, passthrough }) => {
    const { doc } = app;
    if (doc.mode !== 'OBJECT') { host.click(p, how === 'add' ? 'toggle' : how); return true; }
    let list = center ? app.doc.objects.filter(shows).map((o) => ({ o, s: host.project(new THREE.Vector3().setFromMatrixPosition(worldMatrix(doc, o)).toArray()) })).filter(({ s }) => s.z < 1).map(({ o, s }) => ({ o, d: Math.hypot(s.x - p.x, s.y - p.y) })).sort((a, b) => a.d - b.d).filter(({ d }) => d < 75).map(({ o }) => o) : host.pickObjects(p.x, p.y);
    if (enumerate && list.length > 1) { askUnder(list, how); return true; }
    list = list.slice(0, 1);
    const [o] = list;
    if (!o) { if (empties) doc.selected = doc.selected.filter((id) => { const x = getObject(doc, id); return x && !(shows(x) && isSelectable(doc, x)); }); app.selectionDone(); return Boolean(empties); }
    if (passthrough && doc.selected.includes(o.id)) return false;
    const on = doc.selected.includes(o.id);
    if (how === 'sub' || (how === 'toggle' && on && doc.activeId === o.id)) doc.selected = doc.selected.filter((id) => id !== o.id);
    else { doc.selected = how === 'set' ? [o.id] : [...doc.selected.filter((id) => id !== o.id), o.id]; doc.activeId = o.id; }
    app.selectionDone();
    return true;
  };

  // ─────────────── walking and flying

  /** Walks or flies until a click: the camera goes along when the view is the camera's. */
  function roam(flying) {
    const cam = state.camView ? getObject(app.doc, app.doc.activeCamera) : null;
    const before = { view: get(), cam: cam && structuredClone({ location: cam.location, rotation: cam.rotation, quaternion: cam.quaternion }) };
    const v = cam ? cameraView(cam) : get();
    const eye = V(v.target).addScaledVector(viewDir(v), v.dist);
    const held = new Set();
    const { settings } = app;
    const speeds = { now: settings.walkSpeed ?? 2.5 };
    const turn = 0.2 * (option(settings, 'orbitSpeed') / 100);
    const [sx, sy] = [option(settings, 'invertOrbitX') ? -1 : 1, option(settings, 'invertOrbitY') ? -1 : 1];
    const tall = settings.walkHeight ?? 1.6;
    let gravity = !flying && Boolean(settings.walkGravity);
    let falling = 0;
    let last = host.mouse();
    let clock = performance.now();
    let mouse = { ...last };
    let warp = null;
    let running = true;
    const ground = () => {
      const down = host.castFrom(eye.toArray(), [0, 0, -1]);
      return down ? down.z : eye.z > 0 ? 0 : -Infinity;
    };
    const show = () => {
      v.target = eye.clone().addScaledVector(viewDir(v), -v.dist).toArray();
      if (cam) writeCamera(cam, v); else { put({ ...v, camView: false }); host.redraw(); }
    };
    const stepOn = () => {
      if (!running) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - clock) / 1000);
      clock = now;
      const { w, h: high } = host.size();
      let moved = false;
      if (flying) {
        // The farther from the middle the pointer is, the faster the view turns; in the middle it goes straight on.
        const off = [(mouse.x - w / 2) / (w / 2), (mouse.y - high / 2) / (high / 2)].map((a) => Math.sign(a) * Math.max(0, Math.abs(a) - 0.1) / 0.9);
        if (off[0] || off[1]) { v.yaw -= off[0] * 70 * dt * sx * (settings.orbitSpeed ?? 100) / 100; v.pitch = clamp(v.pitch + off[1] * 70 * dt * sy * (settings.orbitSpeed ?? 100) / 100, -89.9, 89.9); moved = true; }
      }
      const q = viewQuat(v);
      const go = new THREE.Vector3();
      const fast = (held.has('ShiftLeft') || held.has('ShiftRight') ? 5 : 1) * (held.has('AltLeft') || held.has('AltRight') ? 0.2 : 1);
      for (const key of held) { const way = WALK_KEYS[key]; if (way) go.add(new THREE.Vector3(way[0], way[1], -way[2])); }
      if (go.lengthSq()) {
        go.normalize();
        const way = new THREE.Vector3(go.x, gravity ? 0 : 0, go.z).applyQuaternion(q);
        if (gravity) { way.z = 0; if (way.lengthSq() > 1e-9) way.normalize(); } else way.z += go.y;
        eye.addScaledVector(way, speeds.now * fast * dt);
        moved = true;
      }
      if (warp) { warp.k = Math.min(1, warp.k + dt / 0.2); eye.lerpVectors(warp.from, warp.to, warp.k); if (warp.k === 1) warp = null; moved = true; } else if (gravity) {
        const floor = ground() + tall;
        falling += 9.81 * dt;
        eye.z -= falling * dt;
        if (eye.z <= floor) { if (Math.abs(eye.z - floor) > 1e-6) moved = true; eye.z = floor; falling = 0; } else moved = true;
      }
      if (moved) show();
      frame = requestAnimationFrame(stepOn);
    };
    let frame = 0;
    cross.style.display = '';
    const words = () => `${flying ? t('Fly', '날기') : t('Walk', '걷기')}: W A S D ${t('move', '이동')} · E Q ${t('up and down', '위아래')} · Shift ${t('fast', '빠르게')} · Alt ${t('slow', '느리게')} · ${t('wheel: speed', '휠: 속도')} ${speeds.now.toFixed(2)} · ${flying ? `Z ${t('level', '수평')}` : `G ${t('gravity', '중력')} ${gravity ? t('on', '켜짐') : t('off', '꺼짐')} · V ${t('jump', '점프')} · ${t('Space: go where you look', '스페이스: 보는 곳으로')}`} · ${t('a click or Enter ends, Esc goes back', '클릭이나 Enter로 끝내고 Esc로 되돌립니다')}`;
    const lock = !flying && canvas.requestPointerLock && !settings.walkFreePointer;
    return begin({
      cursor: flying ? 'crosshair' : 'none', hint: words(), roaming: true,
      start() {
        if (lock) { try { const asked = canvas.requestPointerLock(); asked?.catch?.(() => {}); } catch { /* the pointer stays free */ } }
        frame = requestAnimationFrame(stepOn);
      },
      move(e, p) {
        mouse = { ...p };
        const [dx, dy] = document.pointerLockElement === canvas ? [e.movementX, e.movementY] : [p.x - last.x, p.y - last.y];
        last = { ...p };
        if (flying) return;
        v.yaw -= dx * turn * sx;
        v.pitch = clamp(v.pitch + dy * turn * sy, -89.9, 89.9);
        show();
      },
      down(e) { end(e.button !== 2, e); },
      wheel(e, w) { speeds.now = clamp(speeds.now * 1.1 ** -(w?.notches ?? Math.sign(e.deltaY)), 0.01, 1000); settings.walkSpeed = +speeds.now.toFixed(3); app.status(words()); },
      key(e, key) {
        if (WALK_KEYS[e.code] || /^(Shift|Alt)/.test(e.code)) { held.add(e.code); return true; }
        if (key === '+' || key === '=') { this.wheel({ deltaY: -1 }); return true; }
        if (key === '-') { this.wheel({ deltaY: 1 }); return true; }
        if (key === 'z' || key === 'x') { v.roll = 0; show(); return true; }
        if (!flying && (key === 'g' || key === 'Tab')) { gravity = !gravity; falling = 0; settings.walkGravity = gravity; app.status(words()); return true; }
        if (!flying && key === 'v') { if (gravity && falling === 0) { falling = -Math.sqrt(2 * 9.81 * 0.4); eye.z += 1e-4; } return true; }
        if (!flying && key === ' ') {
          const { w, h: high } = host.size();
          show();
          host.updateCamera();
          const hit = host.hitScene(w / 2, high / 2);
          if (hit) { const n = V(hit.normal.toArray?.() ?? hit.normal).normalize(); warp = { from: eye.clone(), to: V(hit.point.toArray?.() ?? hit.point).addScaledVector(n, tall), k: 0 }; }
          return true;
        }
        return false;
      },
      keyUp(e) { held.delete(e.code); },
      undo() { if (cam) { Object.assign(cam, before.cam); if (!before.cam.quaternion) delete cam.quaternion; app.touch(); } put(before.view); },
      done() { if (cam) { state.camView = true; app.commit(flying ? t('Fly', '날기') : t('Walk', '걷기')); } app.saveSettings(); },
      stop() { running = false; cancelAnimationFrame(frame); cross.style.display = 'none'; if (document.pointerLockElement === canvas) document.exitPointerLock(); },
    });
  }

  // ─────────────── rulers

  const RULER = '#ffc94d';
  const lengthText = (a, b) => { const d = V(a).distanceTo(V(b)) * (app.doc.unitScale ?? 1); return app.doc.unitSystem === 'IMPERIAL' ? `${(d / 0.3048).toFixed(3)}′` : app.doc.unitSystem === 'NONE' ? d.toFixed(4) : d >= 1 ? `${d.toFixed(4)} m` : d >= 0.01 ? `${(d * 100).toFixed(3)} cm` : `${(d * 1000).toFixed(3)} mm`; };
  const rulerMarks = (r, on) => {
    const s = r.points.map((p) => host.project(p));
    if (s.some((p) => p.z > 1 || !Number.isFinite(p.x))) return '';
    const color = on ? RULER : '#ffffff';
    const line = `<polyline points="${s.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="#0009" stroke-width="4"/><polyline points="${s.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
    const dots = s.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="4" fill="#0009" stroke="${color}"/>`).join('');
    let text;
    let at;
    if (r.points.length === 3) {
      const [a, m, b] = r.points.map(V);
      text = `${(a.clone().sub(m).angleTo(b.clone().sub(m)) / DEG).toFixed(2)}°`;
      at = s[1];
    } else { text = lengthText(...r.points); at = { x: (s[0].x + s[1].x) / 2, y: (s[0].y + s[1].y) / 2 }; }
    return `${line}${dots}<text x="${at.x}" y="${at.y - 10}" text-anchor="middle" font-size="12" fill="${color}" stroke="#000c" stroke-width="3" paint-order="stroke" data-testid="ruler-text">${text}</text>`;
  };
  function rulerTool() {
    let drag = null;
    const list = () => app.doc.rulers ?? [];
    const place = (e, p, through) => {
      if (e.ctrlKey || app.doc.snap?.enabled) { const s = host.snapPoint('VERTEX') ?? host.snapPoint('EDGE') ?? host.snapPoint('FACE'); if (s) return [...s]; }
      const hit = e.shiftKey ? host.hitScene(p.x, p.y) : null;
      return hit ? (hit.point.toArray?.() ?? [...hit.point]) : host.plane(p.x, p.y, V(through)).toArray();
    };
    const nearest = (p) => {
      let best = null;
      list().forEach((r, i) => {
        const s = r.points.map((q) => host.project(q));
        s.forEach((q, k) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < 12 && (!best || d < best.d)) best = { i, k, d }; });
        for (let k = 0; k + 1 < s.length && !best; k++) {
          const [dx, dy] = [s[k + 1].x - s[k].x, s[k + 1].y - s[k].y];
          const u = clamp(((p.x - s[k].x) * dx + (p.y - s[k].y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
          if (Math.hypot(s[k].x + dx * u - p.x, s[k].y + dy * u - p.y) < 8) best = { i, k: null, d: 8 };
        }
      });
      return best;
    };
    return begin({
      cursor: 'crosshair', ruler: true, keepsView: true,
      hint: `${t('Ruler: drag to measure; drag an end to move it, the middle to make an angle. Shift follows surfaces, Ctrl snaps, X deletes. Esc ends', '줄자: 끌어서 잽니다. 끝을 끌면 옮기고 가운데를 끌면 각도가 됩니다. Shift는 표면, Ctrl은 스냅, X는 삭제, Esc로 끝냅니다')}`,
      down(e, p) {
        if (e.button !== 0) return false;
        canvas.setPointerCapture(e.pointerId);
        const hit = nearest(p);
        if (hit) {
          app.doc.activeRuler = hit.i;
          const r = list()[hit.i];
          if (hit.k == null && r.points.length === 2) { r.points.splice(1, 0, host.plane(p.x, p.y, V(r.points[0]).lerp(V(r.points[1]), 0.5)).toArray()); hit.k = 1; }
          drag = hit.k == null ? null : { i: hit.i, k: hit.k };
          app.touch();
          return true;
        }
        const at = place(e, p, host.hitScene(p.x, p.y)?.point?.toArray?.() ?? app.doc.cursor);
        app.op('view3d.ruler_add', { start: at, end: at });
        drag = { i: list().length - 1, k: 1 };
        return true;
      },
      move(e, p) { if (!drag) return false; const r = list()[drag.i]; r.points[drag.k] = place(e, p, r.points[drag.k]); app.touch(); return true; },
      up() { if (drag) { drag = null; app.commit(t('Ruler', '줄자')); } return true; },
      key(e, key) { if (key === 'x' || key === 'Delete') { if (app.canRun('view3d.ruler_remove')) app.op('view3d.ruler_remove'); return true; } return false; },
    });
  }

  // ─────────────── solids drawn on a surface

  function solidTool({ type = 'CUBE', base = 'EDGE', depth = 'EDGE', fixedBase = false, fixedDepth = false }) {
    let stage = 0; // 0: waiting, 1: the base is pulled, 2: the height
    let axes = null;
    let origin = null;
    let far = null;
    let tall = 0;
    let size = null;
    const name = t(...ADD_NAMES[type]);
    const snap = (x, on) => (on ? Math.round(x / (host.gridSpacing?.() ?? 1)) * (host.gridSpacing?.() ?? 1) : x);
    const onPlane = (p, n, through) => host.ray(p.x, p.y).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, through), new THREE.Vector3());
    const shape = (e) => {
      let [a, b] = [far[0], far[1]];
      if (e.ctrlKey !== app.doc.snap?.enabled && (e.ctrlKey || app.doc.snap?.enabled)) { a = snap(a, true); b = snap(b, true); }
      if (e.shiftKey !== fixedBase) { const m = Math.max(Math.abs(a), Math.abs(b)); a = m * (a < 0 ? -1 : 1); b = m * (b < 0 ? -1 : 1); }
      let c = tall;
      if (stage === 2 && (e.shiftKey !== fixedDepth)) c = Math.max(Math.abs(a), Math.abs(b)) * (tall < 0 ? -1 : 1);
      const mid = e.altKey !== (base === 'CENTER');
      const up = depth === 'CENTER';
      const center = origin.clone();
      if (!mid) center.addScaledVector(axes[0], a / 2).addScaledVector(axes[1], b / 2);
      if (!up) center.addScaledVector(axes[2], c / 2);
      size = { center: center.toArray(), size: [Math.abs(a) * (mid ? 2 : 1), Math.abs(b) * (mid ? 2 : 1), Math.abs(c) * (up ? 2 : 1)], down: c < 0 };
    };
    const draw = () => {
      if (!size) return;
      const corner = (i) => { const p = V(size.center); [0, 1, 2].forEach((k) => p.addScaledVector(axes[k], (i & (1 << k) ? 0.5 : -0.5) * size.size[k])); const s = host.project(p.toArray()); return `${s.x} ${s.y}`; };
      const lines = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) if (!(i & (1 << k))) lines.push(`M${corner(i)}L${corner(i | (1 << k))}`);
      mark(`<path d="${lines.join('')}" fill="none" stroke="${RULER}" stroke-width="1.5"/>`);
      app.status(`${name}: ${size.size.map((x) => x.toFixed(3)).join(' × ')}   [Shift ${t('square', '정사각')} · Alt ${t('from the middle', '가운데부터')} · Ctrl ${t('snap', '스냅')} · Esc ${t('cancel', '취소')}]`);
    };
    let pressed = null;
    return begin({
      hint: `${t(`Add ${name}: drag its base on a surface or the ground, then move for the height and click`, `${name} 추가: 면이나 바닥 위에서 밑면을 끌고, 포인터를 움직여 높이를 정한 뒤 클릭합니다`)}. ${hintEsc}`,
      down(e, p) {
        if (e.button === 2) { end(false, e); return; }
        if (stage === 2) { end(true, e); return; }
        const hit = host.hitScene(p.x, p.y);
        const way = hit ? (hit.normal.toArray?.() ?? hit.normal) : null;
        axes = (way ? axesAlong(way) : app.doc.orientation && app.doc.orientation !== 'GLOBAL' ? orientationAxes(app.doc, app.doc.orientation, { view: host.transforms.viewAxes() }) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]]).map(V);
        // The ground seen edge-on cannot be drawn on: the axis that faces the viewer takes its place.
        const look = V(host.transforms.viewAxes()[2]);
        if (!way && Math.abs(axes[2].dot(look)) < 0.15) { const k = Math.abs(axes[0].dot(look)) > Math.abs(axes[1].dot(look)) ? 0 : 1; axes = k === 0 ? [axes[1], axes[2], axes[0]] : [axes[2], axes[0], axes[1]]; }
        origin = hit ? V(hit.point.toArray?.() ?? hit.point) : onPlane(p, axes[2], V(app.doc.cursor).sub(axes[2].clone().multiplyScalar(V(app.doc.cursor).dot(axes[2])))) ?? host.plane(p.x, p.y, V(app.doc.cursor));
        if (e.ctrlKey || app.doc.snap?.enabled) { const o = origin; const g = axes.slice(0, 2).map((a) => snap(o.dot(a), true) - o.dot(a)); origin = o.clone().addScaledVector(axes[0], g[0]).addScaledVector(axes[1], g[1]); }
        far = [0, 0];
        stage = 1;
        pressed = { ...p };
        canvas.setPointerCapture(e.pointerId);
      },
      move(e, p) {
        if (stage === 1) { const at = onPlane(p, axes[2], origin); if (!at) return; at.sub(origin); far = [at.dot(axes[0]), at.dot(axes[1])]; } else if (stage === 2) {
          // The height: where the sight line comes nearest to the upright axis through the base.
          const ray = host.ray(p.x, p.y);
          const c = V(size.center).addScaledVector(axes[2], -axes[2].dot(V(size.center).sub(origin)));
          const u = axes[2].dot(ray.direction);
          const w = c.clone().sub(ray.origin);
          const k = 1 - u * u;
          if (k > 1e-3) tall = snap((u * w.dot(ray.direction) - w.dot(axes[2])) / k, e.ctrlKey || app.doc.snap?.enabled);
        } else return;
        shape(e);
        draw();
      },
      up(e, p) { if (stage !== 1) return; if (Math.hypot(p.x - pressed.x, p.y - pressed.y) < 4) { stage = 0; return; } shape(e); stage = 2; },
      done() {
        if (!size || size.size.some((x) => !(x > 1e-6))) return;
        app.op('view3d.interactive_add', { primitive_type: type, axes: axes.map((a) => a.toArray()), center: size.center, size: size.size });
      },
    });
  }

  // ─────────────── hooks for the view

  const drawMarks = () => {
    const r = regionPixels();
    part('region').innerHTML = r ? `<rect data-testid="render-region" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="none" stroke="#ff6a5a" stroke-width="1.5" stroke-dasharray="6 4"/>` : '';
    part('rulers').innerHTML = state.rulers === false ? '' : (app.doc.rulers ?? []).map((x, i) => rulerMarks(x, i === (app.doc.activeRuler ?? -1) && Boolean(tool?.ruler))).join('');
  };
  const refresh = () => { host.update(); host.redraw(); };
  const api = {
    state, root, get settings() { return app.settings; }, get, set: (patch) => { put(patch); host.redraw(); refresh(); }, glide, moving, follow, onAxis, offAxis, size: host.size, mouse: host.mouse, project: host.project, redraw: host.redraw, refresh, shows, localIds, planesOf, inClip, clipPlanes, surfaceAt, zoomBox, regionOf, regionPixels, regionShare, beforeDraw, movesCamera: () => Boolean(lockedCamera()), realSize,
    hit: (x, y) => { const s = host.hitScene(x, y); return s && { point: [...(s.point.toArray?.() ?? s.point)], normal: [...(s.normal.toArray?.() ?? s.normal)] }; }, plane: (x, y, through) => host.plane(x, y, V(through)).toArray(),
    framed, moveFrame, zoomFrame, zoomBy: (k, p) => { if (framed()) { zoomFrame(k, p); return true; } moving(() => { host.leaveCamera(); host.zoomBy(k, p); }); host.redraw('view'); return true; }, frameSelected: () => { host.frameSelected(); return true; },
    region: (within, how) => region(within, how), pick, under, pickBone: (i, how) => { const arm = activeObject(app.doc); setBoneParts(arm.data, app.doc.mode, [`${i}:body`], { set: 'SET', add: 'ADD', sub: 'SUB', toggle: 'XOR', xor: 'XOR', and: 'AND' }[how] ?? 'SET'); if (how !== 'sub') arm.data.active = i; app.commitSelection(); },
    /** Alt and a click: a menu of all that lies under the pointer, when there is more than one thing. */
    choose(how) {
      const { doc } = app;
      const p = host.mouse();
      if (doc.mode === 'OBJECT') return under(p.x, p.y).length > 1 && TOOLS.select_menu({ how });
      return ['EDIT', 'POSE'].includes(doc.mode) && activeObject(doc)?.type === 'ARMATURE' && bonesUnder(p.x, p.y).length > 1 && TOOLS.bone_menu({ how });
    },
    start: (name, props = {}) => TOOLS[name](props), busy: () => Boolean(tool), tool: () => tool, end, drawMarks,
    pointerDown(e, p) { if (!tool) return false; if (tool.keepsView && e.button !== 0) return false; return tool.down?.(e, p) !== false; },
    pointerMove(e, p) { if (!tool) return false; return tool.move?.(e, p) !== false; },
    pointerUp(e, p) { if (!tool) return false; return tool.up?.(e, p) !== false; },
    wheel(e, w) { if (!tool || tool.keepsView) return false; tool.wheel?.(e, w); return true; },
    menu() { const was = swallowMenu || Boolean(tool && !tool.keepsView); swallowMenu = false; return was; },
    onKey(e, key) {
      if (!tool) return false;
      if (tool.key?.(e, key)) return true;
      if (key === 'Escape') { end(false); return true; }
      if (key === 'Enter' || (key === ' ' && !tool.roaming)) { end(true); return true; }
      return !tool.keepsView;
    },
    dispose() { end(false); window.removeEventListener('keyup', keyUp, true); window.removeEventListener('keydown', keyDown, true); clearTimeout(saving); if (app.lastView3d === api) app.lastView3d = null; layer.remove(); cross.remove(); },
  };
  const keyUp = (e) => tool?.keyUp?.(e);
  // The space bar, the arrows and Enter belong to a tool while it runs, not to the timeline.
  const keyDown = (e) => {
    if (!tool || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName ?? '')) return;
    if (!api.onKey(e, e.key.length === 1 ? e.key.toLowerCase() : e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keyup', keyUp, true);
  window.addEventListener('keydown', keyDown, true);
  root.addEventListener('pointerdown', () => { app.lastView3d = api; }, true);
  root.addEventListener('pointerenter', () => { app.lastView3d = api; });
  app.lastView3d ??= api;
  // Operators work on the view the pointer was in last.
  if (!Object.getOwnPropertyDescriptor(app.ctx, 'view3d')) {
    Object.defineProperty(app.ctx, 'view3d', { configurable: true, get: () => (app.lastView3d?.root.isConnected ? app.lastView3d : app.editorsOf('view3d')[0]?.api?.nav ?? null) });
    app.ctx.viewAxes = () => (app.ctx.view3d ? app.ctx.view3d.axes() : null);
    app.ctx.orientationAxes = () => orientationAxes(app.doc, app.doc.orientation ?? 'GLOBAL', { view: app.ctx.viewAxes() });
  }
  api.axes = () => host.transforms.viewAxes();
  return api;
}
export { SLOPE };
