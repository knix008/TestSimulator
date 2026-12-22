// Transforming with the pointer and the keyboard in the 3D view: every mode of core/transformkinds.js, along axes and planes of any
// orientation, with typed numbers, snapping and proportional editing, and the gizmos that start the same transforms by a handle.
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { activeObject } from '../core/doc.js';
import { defaultsOf, getOp, touch } from '../core/ops.js';
import { KINDS, PROPORTIONAL, beginTransform, modeWorks } from '../core/transformkinds.js';
import { whyNot } from '../core/transformops.js';
import { FALLOFFS, orientationAxes } from '../core/xform.js';
import { option } from '../core/mouse.js';
import { h, parseNumber } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';

const DEG = Math.PI / 180;
const LETTERS = { G: 'TRANSLATION', R: 'ROTATION', S: 'RESIZE' };
const AXES = ['X', 'Y', 'Z'];
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const TURNS = new Set(['ROTATION', 'TILT', 'BONE_ROLL', 'NORMAL_ROTATION']);
const RATIOS = new Set(['RESIZE', 'BONE_SIZE', 'BONE_ENVELOPE', 'BONE_ENVELOPE_DIST', 'CURVE_SHRINKFATTEN', 'SKIN_RESIZE']);
const SPRINGS = new Set(['CREASE', 'VERTEX_CREASE', 'BWEIGHT']);
const CONSTRAINED = new Set(['TRANSLATION', 'ROTATION', 'RESIZE', 'PUSHPULL', 'BONE_SIZE', 'NORMAL_ROTATION', 'SKIN_RESIZE', 'MIRROR', 'SHEAR']);
const PLANES = new Set(['TRANSLATION', 'RESIZE', 'PUSHPULL', 'BONE_SIZE', 'SKIN_RESIZE', 'MIRROR']);
const RING = 88; // pixels from the middle of the rotation handles to their rings
const COLORS = { X: 0xe8596a, Y: 0x8cc63f, Z: 0x4f9cf0 };
const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
const within = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * `host`, the view's own parts: root, canvas, scene, state, camera(), project(point), plane(x, y, through), ray(x, y), size(), mouse(), pixel(point)
 * (a pixel's size there), snapPoint(target, x), redraw(), tool (sessionTool), anySelected(), strands(pivot).
 */
export function createViewTransform(app, host) {
  const { root, canvas, scene } = host;
  let modal = null;
  const ring = h('div', { className: 'circle-select', dataset: { testid: 'proportional-ring' }, style: { display: 'none', background: 'none', opacity: '0.7' } });
  const mark = h('div', { className: 'snap-mark', dataset: { testid: 'snap-mark' } });
  const lines = new THREE.Group();
  root.append(ring, mark);
  scene.add(lines);

  const viewAxes = () => { const m = host.camera().matrixWorld; return [0, 1, 2].map((k) => new THREE.Vector3().setFromMatrixColumn(m, k).normalize().toArray()); };
  const prop = () => ({ enabled: false, size: 1, falloff: 'SMOOTH', connected: false, ...app.doc.proportional });
  const propOn = () => (app.doc.mode === 'OBJECT' ? Boolean(prop().objects) : app.doc.mode === 'EDIT' && Boolean(prop().enabled));
  const settings = (m) => {
    const { size, falloff, connected, projected } = prop();
    return { view: viewAxes(), orientation: m.orientation, ...(m.center ? { center: m.center } : {}), proportional: propOn() && PROPORTIONAL.has(m.mode) ? { enabled: true, size, falloff, connected, projected } : null };
  };
  /** Moving whole objects changes no shape: what the views know of those still holds. */
  const onlyPlaces = () => app.doc.mode === 'OBJECT';
  const changed = () => { touch(app.ctx, onlyPlaces()); host.redraw(); app.invalidateLive(); };

  /** Combed strands have a mover of their own: the three plain transforms work on them. */
  const strandsHeld = (m) => {
    const x = host.strands?.(new THREE.Vector3(...app.doc.cursor));
    if (!x) return null;
    if (!x.list.length || !LETTERS[m.type]) return { error: 'none' };
    const axes = orientationAxes(app.doc, m.orientation, { view: viewAxes() });
    const base = new THREE.Matrix4().makeBasis(...axes.map(V));
    const back = base.clone().invert();
    const about = (middle) => new THREE.Matrix4().makeTranslation(x.pivot).multiply(middle).multiply(new THREE.Matrix4().makeTranslation(x.pivot.clone().negate()));
    const of = (values, o, w) => {
      if (m.mode === 'TRANSLATION') return new THREE.Matrix4().makeTranslation(axes.reduce((s, a, k) => s.addScaledVector(V(a), o.constraint && !o.constraint[k] ? 0 : values[k] * w), new THREE.Vector3()));
      if (m.mode === 'ROTATION') return about(new THREE.Matrix4().makeRotationAxis(V(Array.isArray(o.axis) ? o.axis : axes[AXES.indexOf(o.axis)]).normalize(), values[0] * DEG * w));
      return about(base.clone().multiply(new THREE.Matrix4().makeScale(...values.map((v) => 1 + (v - 1) * w))).multiply(back));
    };
    return { x, axes, pivot: x.pivot.toArray(), cancel: () => x.mover.cancel(), apply: (values, o = {}) => x.mover.apply((w) => x.inv.clone().multiply(of(values, o, w)).multiply(x.world)) };
  };
  const begin = (m) => strandsHeld(m) ?? beginTransform(app.doc, m.mode, settings(m));

  // ─────────────── beginning and ending

  /**
   * Starts a transform: 'G', 'R', 'S' or a mode's name. options: axis, release (letting go of the button confirms), label, normalAxis (only along
   * this world direction), wasNew (cancelling takes the step before back too), orientation, center, even,
   * gizmo (the handles it was started with), plane, ctrlHeld (Ctrl was down to start it: it snaps only when pressed again),
   * hand ({ grab }: the object itself was taken hold of, at that place: it goes the way the pointer goes, with Shift over the ground, and turns upright).
   */
  const start = (type, options = {}) => {
    if (modal) cancel();
    const mode = LETTERS[type] ?? type;
    const base = options.orientation ?? app.doc.orientation ?? 'GLOBAL';
    const m = {
      type: Object.keys(LETTERS).find((k) => LETTERS[k] === mode) ?? mode, mode, base, orientation: mode === 'SHEAR' ? 'VIEW' : base, axis: options.axis ?? null, plane: Boolean(options.plane), gizmo: options.gizmo ?? null, ctrlHeld: Boolean(options.ctrlHeld), hand: options.hand ? { ...options.hand } : null, other: false, auto: false,
      release: options.release ?? false, label: options.label, normalAxis: options.normalAxis ?? null, wasNew: options.wasNew ?? false, center: options.center ?? null,
      snap: false, fine: false, typed: ['', '', ''], field: 0, turned: 0, even: Boolean(options.even), flipped: false, clamp: true, ortho: 'X', lean: 'Z', value: KINDS[mode].start[0],
    };
    m.held = begin(m);
    if (m.held.error) { app.status(t(...whyNot(m.held.error)), m.held.error !== 'none'); return false; }
    m.start = { ...host.mouse() }; m.at = { ...m.start }; m.last = { ...m.start };
    m.pivot2d = host.project(m.held.pivot);
    if (m.held.slide) readySlide(m);
    if (mode === 'BEND') readyBend(m);
    modal = m;
    update();
    return true;
  };
  /** Begun again from the same start after something has changed that matters from the beginning. */
  const again = () => {
    const m = modal;
    m.held.cancel();
    m.held = begin(m);
    m.pivot2d = host.project(m.held.pivot);
  };
  const switchTo = (mode) => {
    const { release, wasNew, label, mode: was, held } = modal;
    held.cancel();
    modal = null;
    clear();
    if (!start(mode, { release, wasNew })) start(was, { release, wasNew, label });
  };
  const clear = () => {
    mark.style.display = 'none';
    ring.style.display = 'none';
    clearLines();
  };
  const confirm = (e = null) => {
    if (!modal) return;
    const m = modal;
    // A handle that was pressed and let go without a move has done nothing.
    // On the handles that are always there it was a click on what lies under them.
    if (m.gizmo && !m.moved) { cancel(); if (m.gizmo.own && e) host.click?.(m.start, e); return; }
    const places = onlyPlaces();
    const last = m.held.x?.kind === 'points' && app.doc.mode === 'PARTICLE_EDIT' ? null : recipe(m);
    modal = null;
    clear();
    app.status('');
    app.commit(m.label ?? KINDS[m.mode].en, { join: m.wasNew, places });
    if (last) { app.ctx.lastOp = m.wasNew ? { ...last, joined: true } : last; app.invalidate(); }
    host.redraw();
  };
  const cancel = () => {
    if (!modal) return;
    const m = modal;
    modal = null;
    clear();
    m.held.cancel();
    app.status('');
    if (m.wasNew) app.undo();
    touch(app.ctx);
    app.invalidate();
    host.redraw();
  };

  /** The operator and the settings that do what was just done, for the last-operation panel and for repeating. */
  const recipe = (m) => {
    const id = KINDS[m.mode].op;
    const op = id && getOp(id);
    if (!op || !m.values) return null;
    const props = { ...defaultsOf(op) };
    const put = (k, v) => { if (k in props) props[k] = v; };
    const v = m.values.map((x) => +x.toFixed(6));
    const frame = (axes) => [0, 1, 2].map((r) => axes.map((a) => a[r]));
    const known = ['GLOBAL', 'LOCAL', 'NORMAL', 'GIMBAL', 'VIEW', 'CURSOR', 'PARENT'].includes(m.orientation);
    put('orient_type', known ? m.orientation : 'GLOBAL');
    if (!known) put('orient_matrix', frame(m.held.axes));
    put('view', viewAxes());
    put('constraint_axis', constraint(m));
    const p = settings(m).proportional;
    put('use_proportional_edit', Boolean(p));
    if (p) { put('proportional_edit_falloff', p.falloff); put('proportional_size', p.size); put('use_proportional_connected', Boolean(p.connected)); put('use_proportional_projected', Boolean(p.projected)); }
    if (m.center) put('center_override', m.center);
    const free = Array.isArray(m.about) ? frame(frameAbout(m.about)) : null;
    switch (m.mode) {
      case 'TRANSLATION':
        put('value', v);
        if (m.normalAxis) { put('orient_type', 'GLOBAL'); put('orient_matrix', null); put('constraint_axis', null); put('value', m.vector.map((x) => +x.toFixed(6))); }
        break;
      case 'ROTATION': case 'NORMAL_ROTATION':
        if (m.mode === 'ROTATION') put('angle', v[0]); else put('value', -v[0]);
        for (const k of ['axis', 'orient_axis']) put(k, free ? 'Z' : m.about);
        if (free) { put('orient_matrix', free); put('constraint_axis', null); }
        break;
      case 'RESIZE': case 'TRACKBALL': case 'BONE_SIZE': put('value', v); break;
      case 'BEND': put('value', [v[0]]); put('stretch', v[1]); put('bend_to', m.bend.to); put('bend_normal', m.bend.normal); break;
      case 'SHEAR': put('value', v[0]); put('orient_axis', m.lean); put('orient_axis_ortho', m.ortho); break;
      case 'MIRROR': put('axis', m.axis ?? 'X'); break;
      default: put('value', v[0]);
    }
    put('use_even_offset', m.even); put('use_even', m.even); put('flipped', m.flipped); put('use_clamp', m.clamp);
    if (m.held.slide) { put('lead', m.held.slide.lead); put('turned', [...m.held.slide.turned]); put('picks', Object.fromEntries(m.held.slide.picks)); }
    return { id, props };
  };
  /** Axes with a given direction as their Z. */
  const frameAbout = (z) => { const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), V(z).normalize()); return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => V(a).applyQuaternion(q).toArray()); };
  const constraint = (m) => (m.axis ? AXES.map((a) => (m.axis === a) !== m.plane) : null);

  // ─────────────── from the pointer to values

  const pixel = (m) => host.pixel(m.held.pivot);
  /** Follows the pointer. With Shift held it goes a tenth of the way, for fine work, and does not jump when Shift is let go. */
  const track = (e) => {
    const m = modal;
    const now = host.mouse();
    if (now.x !== m.last.x || now.y !== m.last.y) m.moved = true;
    const before = m.at;
    m.other = otherWay(m, e);
    m.fine = Boolean(e.shiftKey) && !m.other;
    const k = m.fine && !m.auto ? 0.1 : 1;
    if (e.ctrlKey != null) m.snap = ctrlSnaps(m, e);
    m.at = { x: before.x + (now.x - m.last.x) * k, y: before.y + (now.y - m.last.y) * k };
    m.last = { ...now };
    const angle = (p) => Math.atan2(m.pivot2d.y - p.y, p.x - m.pivot2d.x) / DEG;
    m.turned += wrap(angle(m.at) - angle(before));
    if (!m.auto) return;
    // With the middle button held, the axis the pointer goes along is taken; with Shift too, the plane across it.
    const way = [m.at.x - m.start.x, m.at.y - m.start.y];
    const far = Math.hypot(...way);
    if (far < 4) return;
    const along = m.held.axes.map((a) => {
      const p = host.project(V(m.held.pivot).addScaledVector(V(a), pixel(m) * 60).toArray());
      const d = [p.x - m.pivot2d.x, p.y - m.pivot2d.y];
      const l = Math.hypot(...d);
      return l > 6 ? Math.abs(d[0] * way[0] + d[1] * way[1]) / (l * far) : 0;
    });
    m.axis = AXES[along.indexOf(Math.max(...along))];
    m.plane = m.fine && PLANES.has(m.mode);
  };
  /** Shift takes an object in the hand over the ground, where it otherwise is for fine work. */
  const otherWay = (m, e) => Boolean(e.shiftKey && m.hand && m.mode === 'TRANSLATION' && !m.axis);
  const ctrlSnaps = (m, e) => { if (!e.ctrlKey) m.ctrlHeld = false; return Boolean(e.ctrlKey) && !m.ctrlHeld; };
  /** Ctrl or Shift goes down or comes up while the pointer stands still: the snapping shows at once. */
  const modifiers = (e) => {
    const m = modal;
    if (!m) return;
    const snap = ctrlSnaps(m, e);
    const other = otherWay(m, e);
    const fine = Boolean(e.shiftKey) && !other;
    if (m.snap === snap && m.fine === fine && m.other === other) return;
    Object.assign(m, { snap, fine, other });
    update();
  };
  /** Does it snap to what is under the pointer? Then the pointer has to stay where it points. */
  const pointing = () => Boolean(modal) && Boolean(app.doc.snap?.enabled) !== Boolean(modal.snap) && (app.doc.snap?.target ?? 'INCREMENT') !== 'INCREMENT';
  /** How far along a direction through the pivot the pointer has gone, so that the thing stays under it in perspective too. */
  const alongAxis = (m, axis) => {
    const camera = host.camera();
    const { w, h: high } = host.size();
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const P = new THREE.Vector4(...m.held.pivot, 1).applyMatrix4(vp);
    const D = new THREE.Vector4(...axis, 0).applyMatrix4(vp);
    const rate = [((D.x * P.w - P.x * D.w) / (P.w * P.w)) * (w / 2), (-(D.y * P.w - P.y * D.w) / (P.w * P.w)) * (high / 2)];
    const speed = Math.hypot(...rate);
    const [dx, dy] = [m.at.x - m.start.x, m.at.y - m.start.y];
    // Looked at end on, an axis has no way on the screen: up and down go along it then.
    if (speed * pixel(m) < 0.08) return dy * pixel(m) * (V(axis).dot(V(viewAxes()[2])) >= 0 ? 1 : -1);
    const s = (dx * rate[0] + dy * rate[1]) / speed;
    return s / Math.max(speed * 0.05, speed - (D.w / P.w) * s);
  };
  const step = (m, x, by) => { const s = by * (m.fine ? 0.1 : 1); return +(Math.round(x / s) * s).toFixed(6); };
  const typedOf = (m, k = 0) => { const s = m.typed[k].replace(/^=/, ''); const v = s === '' || s === '-' ? NaN : parseNumber(s); return Number.isFinite(v) ? v : null; };
  const anyTyped = (m) => m.typed.some((s) => s !== '');

  const compute = (m) => {
    const { mode } = m;
    const typed = typedOf(m);
    const near = Math.max(1, Math.hypot(m.start.x - m.pivot2d.x, m.start.y - m.pivot2d.y));
    const far = Math.hypot(m.at.x - m.pivot2d.x, m.at.y - m.pivot2d.y);
    const [dx, dy] = [m.at.x - m.start.x, m.at.y - m.start.y];
    const snap = (x, by) => (m.snap ? step(m, x, by) : x);
    mark.style.display = 'none';
    if (mode === 'TRANSLATION') return moveBy(m);
    if (m.hand && mode === 'ROTATION' && !m.axis) {
      // Across turns it upright, about the vertical; up and down tips it to the eye. The way it first goes decides.
      const far2 = Math.max(Math.abs(dx), Math.abs(dy));
      const across = m.hand.across ?? Math.abs(dx) >= Math.abs(dy);
      if (far2 >= 12) m.hand.across = across;
      const [right, up] = viewAxes();
      m.about = across ? [0, 0, 1] : right;
      return [typed ?? snap((across ? dx * (up[2] < -1e-6 ? -1 : 1) : dy) * 0.5, 5)];
    }
    if (TURNS.has(mode)) {
      const look = viewAxes()[2];
      const axis = m.axis && CONSTRAINED.has(mode) ? m.held.axes[AXES.indexOf(m.axis)] : null;
      m.about = axis ? m.axis : look;
      if (m.gizmo && axis && typed == null && Math.abs(V(axis).dot(V(look))) < 0.2) {
        // A ring seen from its side is pulled along, as a wheel is.
        const way = V(axis).cross(V(look)).normalize();
        const to = host.project(V(m.held.pivot).addScaledVector(way, pixel(m) * 100).toArray());
        const d = [to.x - m.pivot2d.x, to.y - m.pivot2d.y];
        const l = Math.hypot(...d) || 1;
        return [snap(((dx * d[0] + dy * d[1]) / l / RING) / DEG, 5)];
      }
      // Seen from behind, what goes one way round on the screen goes the other way about the axis.
      return [typed ?? snap(m.turned * (axis && V(axis).dot(V(look)) < 0 ? -1 : 1), 5)];
    }
    if (mode === 'TRACKBALL') return anyTyped(m) ? [typed ?? 0, typedOf(m, 1) ?? 0] : [snap(dy * 0.5, 5), snap(dx * 0.5, 5)];
    if (RATIOS.has(mode)) {
      const size = KINDS[mode].start.length;
      const on = constraint(m) ?? [true, true, true];
      if (anyTyped(m)) {
        // One number is for every axis; more are for one axis each.
        const many = m.typed.filter((x) => x !== '').length > 1;
        let n = 0;
        return Array.from({ length: size }, (_, k) => (on[k] ? (many ? typedOf(m, n++) ?? 1 : typed ?? typedOf(m, m.field) ?? 1) : 1));
      }
      const opposite = (m.start.x - m.pivot2d.x) * (m.at.x - m.pivot2d.x) + (m.start.y - m.pivot2d.y) * (m.at.y - m.pivot2d.y) < 0;
      // Begun on the middle itself there is no distance to compare with: going right or up makes it larger then.
      const s = snap(near < 20 ? Math.max(0, 1 + (dx - dy) / 150) : (mode === 'RESIZE' && opposite ? -far : far) / near, 0.1);
      return Array.from({ length: size }, (_, k) => (size === 1 || on[k] ? s : 1));
    }
    if (SPRINGS.has(mode)) return [within(typed ?? snap(far / near - 1, 0.1), -1, 1)];
    if (mode === 'SHEAR') return [typed ?? snap((m.ortho === 'X' ? dx : -dy) / Math.max(60, near), 0.1)];
    if (mode === 'TOSPHERE') return [within(typed ?? snap(dx / 300, 0.1), 0, 1)];
    if (mode === 'SHRINKFATTEN') return [typed ?? snap(-dy * pixel(m), 0.1)];
    if (mode === 'PUSHPULL') return [typed ?? snap((near - far) * pixel(m), 0.1)];
    if (mode === 'BEND') {
      const { c, r } = m.bend;
      const angle = Math.atan2(c.y - m.at.y, m.at.x - c.x) / DEG;
      m.bent = (m.bent ?? 0) + wrap(angle - (m.bentAt ?? angle));
      m.bentAt = angle;
      return [typed ?? snap(m.bent, 5), typedOf(m, 1) ?? Math.max(0.01, Math.hypot(m.at.x - c.x, m.at.y - c.y) / r)];
    }
    if (m.held.slide) return [slideBy(m, typed, snap)];
    return [...KINDS[mode].start];
  };
  /**
   * How far an object in the hand has gone, staying under the pointer: up, down, left and right as the pointer goes, in the upright plane that faces
   * the eye; with Shift over the ground, at the height it was taken hold of. Looked at from above or below the ground is what faces the eye: there it is
   * the other way round, and Shift goes up and down.
   */
  const handMove = (m) => {
    const g = m.hand;
    if (!g.now) {
      const grab = V(g.grab ?? m.held.pivot);
      const eye = host.camera();
      const look = eye.isOrthographicCamera ? V(viewAxes()[2]) : eye.getWorldPosition(new THREE.Vector3()).sub(grab).normalize();
      Object.assign(g, { grab, base: new THREE.Vector3(), now: new THREE.Vector3(), from: { ...m.start }, at: { ...m.start }, other: false, look, above: Math.abs(look.z) > 0.85, edge: Math.abs(look.z) < 0.2 });
    }
    if (m.other !== g.other) Object.assign(g, { base: g.now.clone(), from: { ...g.at }, other: m.other });
    g.at = { ...m.at };
    const place = g.grab.clone().add(g.base);
    let by = null;
    if (g.above && g.other) by = new THREE.Vector3(0, 0, alongAxis({ ...m, start: g.from, held: { pivot: place.toArray() } }, [0, 0, 1]));
    else if (g.edge && g.other) {
      // The ground from its edge: across, and up the screen is away from the eye.
      const k = host.pixel(place.toArray());
      by = V(viewAxes()[0]).multiplyScalar((m.at.x - g.from.x) * k).addScaledVector(new THREE.Vector3(g.look.x, g.look.y, 0).normalize(), (m.at.y - g.from.y) * k);
    } else {
      const facing = g.above || g.other ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(g.look.x, g.look.y, 0).normalize();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(facing, place);
      const [a, b] = [g.from, m.at].map((p) => host.ray(p.x, p.y).intersectPlane(plane, new THREE.Vector3()));
      // At the horizon a plane has no end: it stays where it was.
      if (!a || !b || b.distanceTo(a) > host.pixel(place.toArray()) * host.size().h * 10) return g.now;
      by = b.sub(a);
    }
    g.now = g.base.clone().add(by);
    return g.now;
  };
  const moveBy = (m) => {
    const { pivot } = m.held;
    const way = m.normalAxis && V(m.normalAxis.toArray?.() ?? m.normalAxis).normalize();
    const axes = m.held.axes.map(V);
    const on = constraint(m);
    const open = [0, 1, 2].filter((k) => !on || on[k]);
    const typed = anyTyped(m);
    const snapping = !typed && Boolean(app.doc.snap?.enabled) !== Boolean(m.snap);
    const target = app.doc.snap?.target ?? 'INCREMENT';
    const grid = (x) => (snapping && target === 'INCREMENT' ? step(m, x, 1) : x);
    let hit = null;
    if (snapping && target !== 'INCREMENT') {
      const at = host.snapPoint(target, m.held.x);
      if (at) { const s = host.project(at); Object.assign(mark.style, { display: 'block', left: `${s.x}px`, top: `${s.y}px` }); hit = V(at).sub(V(pivot)); }
    }
    if (way) {
      m.value = typed ? typedOf(m) ?? 0 : hit ? hit.dot(way) : grid(alongAxis(m, way.toArray()));
      way.multiplyScalar(m.value);
      return axes.map((a) => way.dot(a));
    }
    const out = [0, 0, 0];
    if (typed) open.forEach((k, n) => { out[k] = typedOf(m, n) ?? 0; });
    else if (open.length === 1) out[open[0]] = hit ? hit.dot(axes[open[0]]) : grid(alongAxis(m, m.held.axes[open[0]]));
    else {
      const [x, y] = [m.pivot2d.x + m.at.x - m.start.x, m.pivot2d.y + m.at.y - m.start.y];
      let w = hit ?? (m.hand && !on ? handMove(m).clone() : host.plane(x, y, V(pivot)).sub(V(pivot)));
      if (m.plane && !hit) {
        // Where the sight line meets the plane; seen edge-on there is no such place, and the axis is only taken out.
        const n = axes[AXES.indexOf(m.axis)];
        const on2 = Math.abs(n.dot(V(viewAxes()[2]))) > 0.08 && host.ray(x, y).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, V(pivot)), new THREE.Vector3());
        if (on2) w = on2.sub(V(pivot));
      }
      for (const k of open) out[k] = grid(w.dot(axes[k]));
    }
    m.value = open.length === 1 ? out[open[0]] : Math.hypot(...out);
    return out;
  };

  // ─────────────── slides and bends

  const readySlide = (m) => {
    const { slide } = m.held;
    const { verts } = activeObject(app.doc).data;
    const seen = (p) => host.project(host.world(p));
    m.ends = slide.list.map((s) => {
      const p = seen(verts[s.v]);
      const to = s.sides ? s.sides.map((w) => (w ? verts[s.v].map((c, k) => c + w[k]) : null)) : s.ends.map((i) => verts[i]);
      return { s, p, ways: to.map((q) => { if (!q) return null; const a = seen(q); return [a.x - p.x, a.y - p.y]; }) };
    });
    const away = (e) => Math.hypot(e.p.x - m.start.x, e.p.y - m.start.y);
    m.lead = m.ends.reduce((a, b) => (away(b) < away(a) ? b : a));
    slide.lead = m.lead.s.v;
    if (!m.lead.s.sides) return;
    // Every loop goes the way on the screen that the nearest one does.
    const way = ({ ways: [a, b] }) => a ?? (b ? [-b[0], -b[1]] : [0, 0]);
    const lead = way(m.lead);
    const agree = new Map();
    for (const e of m.ends) { const d = way(e); agree.set(e.s.loop, (agree.get(e.s.loop) ?? 0) + (d[0] * lead[0] + d[1] * lead[1]) / (Math.hypot(...d) || 1)); }
    for (const [loop, sum] of agree) if (loop !== m.lead.s.loop && sum < 0) slide.turned.add(loop);
  };
  const slideBy = (m, typed, snap) => {
    const { slide } = m.held;
    const d = [m.at.x - m.start.x, m.at.y - m.start.y];
    const share = (w) => (d[0] * w[0] + d[1] * w[1]) / (w[0] ** 2 + w[1] ** 2 || 1);
    if (m.lead.s.sides) {
      const [a, b] = m.lead.ways.map((w) => (w ? share(w) : -Infinity));
      const v = a >= b ? a : -b;
      return typed ?? (m.clamp ? within(snap(v, 0.1), -1, 1) : snap(v, 0.1));
    }
    // Each vertex takes the edge that runs most the way the pointer goes.
    if (Math.hypot(...d) > 2) {
      for (const e of m.ends) {
        const fit = e.ways.map((w) => (d[0] * w[0] + d[1] * w[1]) / (Math.hypot(...w) || 1));
        slide.picks.set(e.s.v, e.s.ends[fit.indexOf(Math.max(...fit))]);
      }
    }
    const i = Math.max(0, m.lead.s.ends.indexOf(slide.picks.get(m.lead.s.v)));
    const v = snap(share(m.lead.ways[i]), 0.1);
    return typed ?? (m.clamp ? within(v, 0, 1) : v);
  };
  const readyBend = (m) => {
    const from = [...app.doc.cursor];
    const c = host.project(from);
    m.bend = { from, to: host.plane(m.start.x, m.start.y, V(from)).toArray(), normal: viewAxes()[2], c, r: Math.max(1, Math.hypot(m.start.x - c.x, m.start.y - c.y)) };
  };

  // ─────────────── showing it

  const update = () => {
    if (!modal) return;
    const m = modal;
    m.values = compute(m);
    if (m.mode !== 'TRANSLATION') m.value = m.mode === 'RESIZE' && m.axis ? m.values[constraint(m).indexOf(true)] : m.values[0];
    const o = { constraint: constraint(m), axis: m.about, even: m.even, flipped: m.flipped, clamp: m.clamp };
    if (m.mode === 'ROTATION') o.own = Boolean(m.axis);
    if (m.mode === 'SHEAR') Object.assign(o, { axis: m.lean, ortho: m.ortho });
    if (m.mode === 'BEND') Object.assign(o, m.bend);
    m.held.apply(m.values, o);
    if (m.mode === 'TRANSLATION') m.vector = m.held.axes.reduce((s, a, k) => s.map((c, i) => c + a[i] * m.values[k]), [0, 0, 0]);
    drawLines(m);
    drawRing(m);
    app.status(words());
    changed();
  };
  const words = () => {
    const m = modal;
    if (!m) return '';
    const can = CONSTRAINED.has(m.mode) && m.mode !== 'SHEAR' && !m.normalAxis;
    const where = !m.axis || !can ? '' : m.plane ? ` · ${t('plane', '평면')} ${{ X: 'YZ', Y: 'XZ', Z: 'XY' }[m.axis]}` : ` · ${t('along', '축')} ${m.axis}`;
    const frame = where && m.orientation !== 'GLOBAL' ? ` (${enumName(m.orientation)})` : '';
    const n = fieldCount(m);
    const typed = () => (n > 1 && (m.field || m.typed[1] || m.typed[2]) ? m.typed.slice(0, n).map((s, k) => (k === m.field ? `[${s || '0'}]` : s || '0')).join('  ') : m.typed[0]);
    const several = (m.mode === 'TRANSLATION' && !m.normalAxis && (!m.axis || m.plane)) || m.mode === 'TRACKBALL';
    const value = anyTyped(m) ? typed() : several ? m.values.filter((_, k) => !constraint(m) || constraint(m)[k]).map((v) => v.toFixed(3)).join('  ') : (m.value ?? 0).toFixed(3);
    const keys = [
      ...(can ? [`X Y Z ${t('axis', '축')}`] : []), ...(can && PLANES.has(m.mode) ? [`Shift+X ${t('plane', '평면')}`] : []),
      ...(m.held.slide ? [`E ${t('even', '고르게')}`, `F ${t('flip', '반대쪽')}`, `C ${t('clamp', '범위')}`] : []),
      ...(m.mode === 'SHRINKFATTEN' ? [`S ${t('even thickness', '고른 두께')}`] : []),
      ...(m.mode === 'TRANSLATION' && slideMode() ? [`G ${t('slide', '슬라이드')}`] : []), ...(m.mode === 'ROTATION' ? [`R ${t('trackball', '트랙볼')}`] : []),
      ...(PROPORTIONAL.has(m.mode) && ['EDIT', 'OBJECT'].includes(app.doc.mode) ? [`O ${t('proportional', '비례 편집')}`] : []),
      ...(m.held.x?.chainLength ? [`${t('wheel', '휠')} ${t('chain', '체인')} ${m.held.x.chainLength}`] : []),
      `Shift ${m.hand && m.mode === 'TRANSLATION' && !m.axis ? m.hand.above ? t('up and down', '위아래로') : t('over the ground', '바닥을 따라') : t('fine', '미세')}`, `Ctrl ${t('snap', '스냅')}`, `Enter ${t('confirm', '확정')}`, `Esc ${t('cancel', '취소')}`,
    ];
    return `${m.label ?? nameOf(KINDS[m.mode])}: ${value}${KINDS[m.mode].unit === 'angle' ? '°' : ''}${where}${frame}   [${keys.join(' · ')}]`;
  };
  const clearLines = () => { for (const c of [...lines.children]) { lines.remove(c); c.geometry.dispose(); c.material.dispose(); } };
  const drawLines = (m) => {
    clearLines();
    const put = (a, b, color) => {
      const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b], 3)), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.8 }));
      Object.assign(line, { renderOrder: 12, frustumCulled: false, raycast: () => {} });
      lines.add(line);
    };
    const reach = pixel(m) * 3000;
    const through = (a, color) => put(V(m.held.pivot).addScaledVector(V(a), -reach).toArray(), V(m.held.pivot).addScaledVector(V(a), reach).toArray(), color);
    if (m.normalAxis) through(V(m.normalAxis.toArray?.() ?? m.normalAxis).normalize().toArray(), 0xffb13c);
    else if (m.axis && CONSTRAINED.has(m.mode) && m.mode !== 'SHEAR') AXES.forEach((a, k) => { if ((m.axis === a) !== m.plane) through(m.held.axes[k], COLORS[a]); });
    if (m.mode === 'BEND') put(m.bend.from, m.bend.to, 0xffb13c);
  };
  const drawRing = (m) => {
    const p = settings(m).proportional;
    ring.style.display = p ? 'block' : 'none';
    if (!p) return;
    const r = p.size / pixel(m);
    Object.assign(ring.style, { left: `${m.pivot2d.x}px`, top: `${m.pivot2d.y}px`, width: `${r * 2}px`, height: `${r * 2}px` });
  };

  // ─────────────── keys, the wheel and buttons while it runs

  const fieldCount = (m) => {
    if (m.mode === 'TRACKBALL' || m.mode === 'BEND') return 2;
    const many = m.mode === 'TRANSLATION' || (RATIOS.has(m.mode) && KINDS[m.mode].start.length > 1);
    return many && !m.normalAxis ? (constraint(m) ?? [1, 1, 1]).filter(Boolean).length : 1;
  };
  /** What G goes on to when it is pressed again. */
  const slideMode = () => { const o = activeObject(app.doc); return app.doc.mode === 'EDIT' && o?.type === 'MESH' && o.data.selV.length ? (o.data.selMode === 'vert' || !o.data.selMode ? 'VERTSLIDE' : 'EDGESLIDE') : null; };
  /** X, Y or Z: along the orientation in use, then along the other (the thing's own, or the world's), then free again. */
  const pressAxis = (axis, plane) => {
    const m = modal;
    if (m.mode === 'SHEAR') { if (axis !== 'Z') m.ortho = axis; update(); return; }
    const other = m.base === 'GLOBAL' ? 'LOCAL' : 'GLOBAL';
    if (m.axis !== axis || m.plane !== plane) Object.assign(m, { axis, plane, orientation: m.base });
    else if (m.orientation === m.base) m.orientation = other;
    else Object.assign(m, { axis: null, plane: false, orientation: m.base });
    m.field = 0;
    again();
    update();
  };
  const resize = (k) => {
    app.doc.proportional = prop();
    app.doc.proportional.size = within(app.doc.proportional.size * k, 0.001, 1000);
    again();
    update();
  };
  const onKey = (e, key) => {
    const m = modal;
    if (!m) return false;
    const now = m.typed[m.field];
    const type = (text) => { m.typed[m.field] = text; update(); return true; };
    if (key === 'Enter' || key === ' ') { confirm(); return true; }
    if (key === 'Escape') { cancel(); return true; }
    if (key === 'Control' || key === 'Shift') return true;
    if (['x', 'y', 'z'].includes(key) && !m.normalAxis && CONSTRAINED.has(m.mode)) { pressAxis(key.toUpperCase(), Boolean(e.shiftKey) && PLANES.has(m.mode)); return true; }
    if (key === 'Tab' && fieldCount(m) > 1) { const n = fieldCount(m); m.field = (m.field + (e.shiftKey ? n - 1 : 1)) % n; update(); return true; }
    if (/^[0-9.,]$/.test(key)) return type(now + (key === ',' ? '.' : key));
    if (key === '=') return type(now.startsWith('=') ? now.slice(1) : `=${now}`);
    if (now.startsWith('=') && /^[-+*/()]$/.test(key)) return type(now + key);
    if (key === '*') return type(`=${now}*`);
    if (key === '-') return type(now.startsWith('-') ? now.slice(1) : `-${now}`);
    if (key === '/') { const v = typedOf(m, m.field); return v ? type(String(+(1 / v).toPrecision(8))) : true; }
    if (key === 'Backspace') { if (now === '' && m.field) { m.field--; update(); return true; } return type(e.ctrlKey ? '' : now.slice(0, -1)); }
    if (key === 'o' && PROPORTIONAL.has(m.mode) && ['EDIT', 'OBJECT'].includes(app.doc.mode)) {
      const p = app.doc.proportional = prop();
      if (e.shiftKey) p.falloff = FALLOFFS[(FALLOFFS.indexOf(p.falloff) + 1) % FALLOFFS.length];
      else { const k = app.doc.mode === 'EDIT' ? 'enabled' : 'objects'; p[k] = !p[k]; }
      again();
      update();
      return true;
    }
    if (key === 'PageUp' || key === 'PageDown') { if (longer(key === 'PageUp' ? 1 : -1)) return true; if (propOn()) resize(key === 'PageUp' ? 1.1 : 0.9); return true; }
    const flip = (k) => { m[k] = !m[k]; update(); return true; };
    if (m.held.slide && key === 'e') return flip('even');
    if (m.held.slide && key === 'f') return flip('flipped');
    if (m.held.slide && key === 'c') return flip('clamp');
    if (m.mode === 'SHRINKFATTEN' && key === 's') return flip('even');
    if (m.normalAxis || e.ctrlKey || e.altKey || e.shiftKey) return true;
    if (key === 'g') { const to = m.mode === 'TRANSLATION' ? slideMode() : 'TRANSLATION'; if (to) switchTo(to); }
    if (key === 'r') switchTo(m.mode === 'ROTATION' && app.doc.mode !== 'PARTICLE_EDIT' ? 'TRACKBALL' : 'ROTATION');
    if (key === 's' && m.mode !== 'RESIZE') switchTo('RESIZE');
    if (key === 'n' && m.mode === 'ROTATION' && modeWorks(app.doc, 'NORMAL_ROTATION')) switchTo('NORMAL_ROTATION');
    return true;
  };
  const pointerDown = (e) => {
    if (!modal) return false;
    if (e.button === 0) confirm();
    else if (e.button === 2) cancel();
    else if (e.button === 1 && CONSTRAINED.has(modal.mode) && !modal.normalAxis) {
      if (modal.mode === 'SHEAR') modal.ortho = modal.ortho === 'X' ? 'Y' : 'X';
      else { Object.assign(modal, { auto: true, orientation: modal.base }); again(); canvas.setPointerCapture?.(e.pointerId); track(e); }
      update();
    }
    return true;
  };
  const pointerUp = (e) => {
    if (!modal) return false;
    if (modal.auto && e.button === 1) modal.auto = false;
    else if (modal.release) confirm(e);
    return true;
  };
  /** How many bones a move with Auto IK pulls along. */
  const longer = (by) => {
    const now = modal?.mode === 'TRANSLATION' && app.doc.mode === 'POSE' ? modal.held.x?.chainLength : 0;
    if (!now) return false;
    app.doc.autoIKLength = Math.max(1, Math.min(255, now + by));
    again();
    update();
    return true;
  };
  /** While a transform runs the wheel is its own: it changes how far a proportional one reaches, or how many bones follow. */
  const wheel = (e, notches, steps) => {
    if (!modal) return false;
    const whole = steps(notches, e.timeStamp);
    for (let i = 0; i < Math.abs(whole); i++) if (!longer(Math.sign(whole))) break;
    if (!(modal.mode === 'TRANSLATION' && app.doc.mode === 'POSE' && modal.held.x?.chainLength) && settings(modal).proportional) resize(1.1 ** notches);
    return true;
  };

  // ─────────────── gizmos

  const BY_TOOL = { move: 'translate', rotate: 'rotate', scale: 'scale' };
  // 'arrows' and 'turn' are what a selected object has by itself: the three arrows and the three rings only, taken hold of where they are drawn, so
  // that the object under them can still be pressed and dragged.
  const BY_KIND = { translate: 'TRANSLATION', rotate: 'ROTATION', scale: 'RESIZE', arrows: 'TRANSLATION', turn: 'ROTATION' };
  const MODES = { arrows: 'translate', turn: 'rotate' };
  const slim = (g, kind) => {
    const mode = MODES[kind];
    for (const part of [g._gizmo.gizmo[mode], g._gizmo.picker[mode]]) for (const c of part.children.filter((x) => !AXES.includes(x.name))) part.remove(c);
    const had = new Set();
    for (const c of [...g._gizmo.picker[mode].children]) {
      // One place to take each arrow by, its outer half, and of a ring the half that is drawn: the one on this side.
      if (had.has(c.name)) { g._gizmo.picker[mode].remove(c); continue; }
      had.add(c.name);
      c.geometry.dispose();
      const shape = kind === 'turn' ? new THREE.TorusGeometry(0.5, 0.045, 4, 32, Math.PI).rotateY(Math.PI / 2).rotateX(Math.PI / 2) : new THREE.CylinderGeometry(0.09, 0.09, 0.37, 6).translate(0, 0.435, 0);
      if (kind === 'turn') { if (c.name === 'Y') shape.rotateZ(-Math.PI / 2); else if (c.name === 'Z') shape.rotateY(Math.PI / 2); } else if (c.name === 'X') shape.rotateZ(-Math.PI / 2); else if (c.name === 'Z') shape.rotateX(Math.PI / 2);
      c.geometry = shape;
    }
  };
  const OWN = { both: ['translate', 'rotate'], move: ['translate'], rotate: ['rotate'], none: [] };
  /** The handles a selected object has by itself when Preferences ask for them: with the select tool, until the view is told which to show. */
  const ownGizmos = () => (host.tool.name === 'select' && app.doc.mode === 'OBJECT' && !app.playing ? OWN[option(app.settings, 'objectGizmo')] ?? [] : []);
  const proxy = new THREE.Object3D();
  scene.add(proxy);
  const gizmos = {};
  const makeGizmo = (kind) => {
    const g = new TransformControls(host.camera(), canvas);
    g.setMode(MODES[kind] ?? kind);
    g.setSpace('local');
    g.attach(proxy);
    const helper = g.getHelper();
    if (MODES[kind]) slim(g, kind);
    scene.add(helper);
    // A handle starts the transform the keys start, held to the handle's axis or plane: typed numbers, Ctrl, Shift and Esc work in it as well.
    g.addEventListener('dragging-changed', (e) => {
      if (!e.value) return;
      g.dragging = false;
      if (modal) return;
      const part = String(g.axis ?? '');
      const on = AXES.filter((a) => part.includes(a));
      const along = part === 'XYZE' || part === 'E' || on.length === 3 ? null : on;
      const mode = part === 'XYZE' ? 'TRACKBALL' : BY_KIND[kind];
      const axis = !along?.length ? null : along.length === 1 ? along[0] : AXES.find((a) => !along.includes(a));
      for (const x of Object.values(gizmos)) x.g.enabled = false;
      start(mode, { axis, plane: along?.length === 2, release: true, gizmo: { kind, part, own: !host.state.gizmos && host.tool.name === 'select' } });
    });
    return { g, helper };
  };
  /** The middle and the axes of the selection. With many objects that is work: turning the view alone does not do it again. */
  let kept = null;
  const whereItIs = () => {
    const { doc } = app;
    const view = viewAxes();
    const find = () => beginTransform(doc, 'TRANSLATION', { view, proportional: null });
    if (doc.mode !== 'OBJECT' || doc.selected.length < 50) return find();
    const key = JSON.stringify([doc._rev ?? 0, doc.frame, doc.selected.length, doc.selected[0], doc.selected.at(-1), doc.activeId, doc.orientation, doc.pivot, doc.cursor, doc.orientation === 'VIEW' ? view : 0]);
    if (kept?.doc !== doc || kept.key !== key) { const { error, pivot, axes } = find(); kept = { doc, key, found: { error, pivot, axes } }; }
    return kept.found;
  };
  const updateGizmo = () => {
    const shown = new Set(host.state.gizmos ?? ownGizmos().map((k) => (k === 'rotate' ? 'turn' : 'arrows')));
    if (BY_TOOL[host.tool.name]) shown.add(BY_TOOL[host.tool.name]);
    let frame = null;
    const held = modal?.gizmo;
    if (shown.size && !modal && ['OBJECT', 'EDIT', 'POSE'].includes(app.doc.mode) && host.anySelected()) {
      const probe = whereItIs();
      if (!probe.error) frame = probe;
    }
    for (const kind of ['translate', 'rotate', 'scale', 'arrows', 'turn']) {
      const visible = held ? held.kind === kind : Boolean(frame && shown.has(kind));
      if (!gizmos[kind] && !visible) continue;
      const { g, helper } = gizmos[kind] ??= makeGizmo(kind);
      helper.visible = visible;
      g.enabled = visible && !held;
      if (held && visible) g.axis = held.part;
      g.camera = host.camera();
      // Side by side the rings go around the arrows, and the scale handles stay inside them.
      g.setSize(((app.settings.gizmoSize ?? 80) / 100) * (shown.size < 2 ? 1 : { translate: 1, rotate: 1.25, arrows: 1, turn: 1.25, scale: 0.55 }[kind]));
    }
    if (held) { proxy.position.set(...modal.held.pivot); if (modal.vector) proxy.position.add(V(modal.vector)); }
    if (!frame) return;
    // An arrow that points at the eye, or away from it, would only be in the way.
    if (gizmos.arrows) { const eye = host.camera(); const look = eye.isOrthographicCamera ? V(viewAxes()[2]) : eye.getWorldPosition(new THREE.Vector3()).sub(V(frame.pivot)).normalize(); AXES.forEach((a, i) => { gizmos.arrows.g[`show${a}`] = Math.abs(V(frame.axes[i]).normalize().dot(look)) < 0.93; }); }
    proxy.position.set(...frame.pivot);
    proxy.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(...frame.axes.map(V)));
    proxy.scale.set(1, 1, 1);
  };

  return {
    start, update, confirm, cancel, track, onKey, pointerDown, pointerUp, wheel, modifiers, pointing, words, viewAxes, updateGizmo, ownGizmos, propOn, slideMode,
    modal: () => modal,
    dragging: () => Boolean(modal?.gizmo),
    overGizmo: () => Object.values(gizmos).some(({ g, helper }) => helper.visible && g.axis),
    helpers: () => Object.values(gizmos).map((x) => x.helper),
    dispose() { for (const { g, helper } of Object.values(gizmos)) { g.dispose(); scene.remove(helper); } clearLines(); },
  };
}
