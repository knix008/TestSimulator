// Armature Edit Mode and Pose Mode in a 3D view: the bones, choosing them, keys and the sliders between poses that follow the pointer. How bones look
// is in core/bonedraw.js, the menus in bonemenus.js, the settings in bonepanels.js, the tools in core/armatureops.js and core/poseops.js.
import * as THREE from 'three';
import { assetName } from '../core/assets.js';
import { activeBone, boneParts, setBoneParts } from '../core/bonekit.js';
import { drawBones } from '../core/bonedraw.js';
import { ROLL_TYPES } from '../core/boneedit.js';
import { activeObject, evaluatedArmature, evaluatedMesh, getObject, worldMatrix } from '../core/doc.js';
import { option } from '../core/mouse.js';
import { getOp } from '../core/ops.js';
import { blendPoseAsset } from '../core/poseassets.js';
import { PROPAGATE_MODES, picked, slidePose } from '../core/poseedit.js';
import { userStore } from './editors/assets.js';
import { createBoneMenus } from './bonemenus.js';
import { boneWord, createBonePainter } from './bonesview.js';
import { getLanguage, nameOf, t } from './i18n.js';

const HOW = { set: 'SET', toggle: 'XOR', add: 'ADD', sub: 'SUB', xor: 'XOR', and: 'AND' };
const SHAPED = new Set(['MESH', 'CURVE', 'SURFACE', 'TEXT', 'META']);

/** `view`: what a 3D view offers (see the call in editors/view3d.js). */
export function createBonesUi(app, view) {
  const { project, redraw, state } = view;
  const painter = createBonePainter();
  const rig = () => { const o = activeObject(app.doc); return o?.type === 'ARMATURE' && ['EDIT', 'POSE'].includes(app.doc.mode) ? o : null; };
  const mode = () => app.doc.mode;
  const prefix = () => (mode() === 'EDIT' ? 'armature' : 'pose');

  // ─────────────── the bones
  let drawn = null;
  let slide = null;
  const drawing = () => {
    const { doc } = app;
    const obj = rig();
    if (!slide && drawn?.obj === obj && drawn.rev === doc._rev && drawn.frame === doc.frame && drawn.mode === doc.mode && drawn.shading === state.shading) return drawn;
    const posed = doc.mode === 'POSE' ? evaluatedArmature(doc, obj) : obj.data;
    const shapeOf = (id) => { const o = getObject(doc, id); return o && o !== obj && SHAPED.has(o.type) ? evaluatedMesh(doc, o) : null; };
    drawn = { obj, posed, rev: doc._rev, frame: doc.frame, mode: doc.mode, shading: state.shading, d: drawBones(obj.data, { mode: doc.mode, posed, shapeOf, solid: state.shading !== 'WIRE' }) };
    return drawn;
  };
  /** Fills the view's cage; false when no bones are being worked on. */
  const cage = (group) => {
    const obj = rig();
    if (!obj) return false;
    const world = worldMatrix(app.doc, obj);
    group.matrix.copy(world);
    group.matrixWorldNeedsUpdate = true;
    const { d } = drawing();
    const camera = view.camera();
    const middle = new THREE.Vector3().setFromMatrixPosition(world);
    const depth = camera.isOrthographicCamera ? 1 : Math.max(1e-6, -middle.clone().applyMatrix4(camera.matrixWorldInverse).z);
    painter.paint(group, d, { through: state.xray || Boolean(obj.inFront), pixel: view.pixel(middle) / depth / (world.getMaxScaleOnAxis() || 1) });
    return true;
  };

  // ─────────────── choosing
  const toScreen = () => { const m = worldMatrix(app.doc, rig()); const q = new THREE.Vector3(); return (x, y, z) => project(q.set(x, y, z).applyMatrix4(m).toArray()); };
  const parts = () => { const { obj, posed } = drawing(); return boneParts(obj.data, mode(), posed); };
  /** What lies under the pointer: the key of a joint first, then the bone whose surface is nearest, then the one whose lines are. */
  const under = (p, reach = option(app.settings, 'selectRadius')) => {
    const screen = toScreen();
    const list = parts();
    const free = new Set(list.map((x) => x.index));
    let best = null;
    for (const x of list) {
      if (x.part === 'body') continue;
      const s = screen(...x.point);
      const far = s.z < 1 ? Math.hypot(s.x - p.x, s.y - p.y) : Infinity;
      if (far < Math.min(reach, 12) && (!best || far < best.far)) best = { far, key: x.key };
    }
    if (best) return best.key;
    const { d } = drawing();
    let front = null;
    d.faceOwner.forEach((owner, i) => {
      if (!free.has(owner)) return;
      const [a, b, c] = [0, 3, 6].map((k) => screen(...d.faces.slice(i * 9 + k, i * 9 + k + 3)));
      if (a.z > 1 || b.z > 1 || c.z > 1) return;
      const side = (u, v) => (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x);
      const [x, y, z] = [side(a, b), side(b, c), side(c, a)];
      const area = x + y + z;
      if (!area || !((x >= 0 && y >= 0 && z >= 0) || (x <= 0 && y <= 0 && z <= 0))) return;
      const deep = (a.z * y + b.z * z + c.z * x) / area;
      if (!front || deep < front.deep) front = { deep, key: `${owner}:body` };
    });
    if (front) return front.key;
    let near = null;
    d.lineOwner.forEach((owner, i) => {
      if (!free.has(owner)) return;
      const [a, b] = [0, 3].map((k) => screen(...d.lines.slice(i * 6 + k, i * 6 + k + 3)));
      if (a.z > 1 || b.z > 1) return;
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const far = Math.hypot(a.x + dx * u - p.x, a.y + dy * u - p.y);
      if (far < reach && (!near || far < near.far)) near = { far, key: `${owner}:body` };
    });
    return near?.key ?? null;
  };
  const boneUnder = (p, reach = 60) => { const key = under(p, reach); return key ? Number(key.split(':')[0]) : -1; };
  const choose = (keys, how) => { setBoneParts(rig().data, mode(), keys, how); drawn = null; };
  let once = null;
  const pickOnce = (fn, message) => { once = fn; app.status(message); };
  const endOnce = () => { once = null; app.status(''); };
  const click = (p, how) => {
    const obj = rig();
    if (!obj) return false;
    if (once) { const run = once; endOnce(); const bone = boneUnder(p); if (bone >= 0) run(bone); return true; }
    const key = under(p);
    if (!key) { if (how === 'set' && option(app.settings, 'clickEmptyDeselects')) { choose([], 'SET'); app.commitSelection(); } return true; }
    choose([key], HOW[how] ?? 'SET');
    if (how !== 'sub') obj.data.active = Number(key.split(':')[0]);
    app.commitSelection();
    return true;
  };
  const region = (inside, how) => {
    if (!rig()) return false;
    const screen = toScreen();
    const list = parts();
    const keys = [];
    const joined = new Set();
    for (const x of list) if (x.part !== 'body' && inside(screen(...x.point))) { keys.push(x.key); joined.add(x.index); }
    for (const x of list) {
      if (x.part !== 'body' || joined.has(x.index)) continue;
      for (let k = 0; k <= 8; k++) if (inside(screen(...x.from.map((v, a) => v + ((x.to[a] - v) * k) / 8)))) { keys.push(x.key); break; }
    }
    choose(keys, HOW[how] ?? 'SET');
    return true;
  };
  /** Before a drag that moves what it began on. */
  const pressPick = (p) => {
    const key = under(p);
    if (!key || parts().find((x) => x.key === key)?.selected) return;
    choose([key], 'SET');
    rig().data.active = Number(key.split(':')[0]);
    app.commitSelection();
  };
  /** Around what is selected, to bring it into view. */
  const box = () => {
    const obj = rig();
    const list = obj ? parts().filter((x) => x.selected) : [];
    if (!list.length) return null;
    const m = worldMatrix(app.doc, obj);
    const b = new THREE.Box3().setFromPoints(list.flatMap((x) => (x.part === 'body' ? [x.from, x.to] : [x.point])).map((p) => new THREE.Vector3(...p).applyMatrix4(m)));
    return { min: b.min.toArray(), max: b.max.toArray() };
  };
  const anySelected = () => (rig() ? parts().some((x) => x.selected) : null);

  // ─────────────── poses that follow the pointer
  const CHANNEL_KEYS = { g: 'LOC', r: 'ROT', s: 'SIZE', b: 'BBONE', c: 'CUSTOM' };
  const basePoses = (arm) => new Map(arm.bones.map((b, i) => [i, structuredClone(b.pose)]));
  const restore = () => { const { bones } = slide.obj.data; for (const [i, pose] of slide.base) if (bones[i]) bones[i].pose = structuredClone(pose); };
  const showSlide = () => {
    const s = slide;
    const typed = s.typed !== '' && s.typed !== '-' && Number.isFinite(Number(s.typed)) ? Number(s.typed) / 100 : null;
    const raw = s.start + (view.mouse().x - s.from) / 300;
    s.factor = typed ?? (s.past ? raw : Math.max(s.least, Math.min(1, raw)));
    restore();
    s.apply(s.factor);
    const shown = s.typed !== '' ? s.typed : Math.round(s.factor * 100);
    app.status(`${s.label}: ${shown} %${s.note()}   [${t('click or Enter confirm', '클릭·Enter 확정')} · Esc ${t('cancel', '취소')}${s.hint}]`);
    app.touch();
    redraw();
  };
  const endSlide = (keep) => {
    const s = slide;
    restore();
    slide = null;
    drawn = null;
    app.status('');
    if (keep) s.done(s.factor); else app.touch();
    redraw();
    return true;
  };
  /** A slider between poses: the pointer to the right is more, to the left less. */
  const startSlide = (id) => {
    const obj = rig();
    const op = getOp(id);
    if (!obj || !app.canRun(id)) { app.status(t('Select bones first', '먼저 본을 선택하세요'), true); return true; }
    const list = picked(obj.data);
    const opts = { channels: 'ALL', axis: 'FREE' };
    slide = {
      obj, label: nameOf(op), base: basePoses(obj.data), from: view.mouse().x, start: 0.5, least: 0, past: false, typed: '', factor: 0.5, opts,
      hint: ` · G R S B C ${t('channels', '채널')} · X Y Z ${t('axis', '축')} · E ${t('overshoot', '넘어가기')}`,
      note: () => `${opts.channels === 'ALL' ? '' : ` · ${boneWord(opts.channels)}`}${opts.axis === 'FREE' ? '' : ` · ${opts.axis}`}`,
      apply: (factor) => slidePose(app.doc, obj, list, op.slide, { factor, channels: opts.channels, axis: opts.axis, base: slide.base }),
      done: (factor) => app.op(id, { factor, channels: opts.channels, axis_lock: opts.axis }),
    };
    showSlide();
    return true;
  };
  /** Blends a pose asset in: to the left, the mirrored pose. */
  const startAsset = (asset) => {
    const obj = rig();
    if (!obj || mode() !== 'POSE') return false;
    const opts = { flipped: false };
    slide = {
      obj, label: assetName(asset, getLanguage()), base: basePoses(obj.data), from: view.mouse().x, start: 0, least: -1, past: false, typed: '', factor: 0, opts,
      hint: ` · F ${t('flip', '뒤집기')}`, note: () => (opts.flipped ? ` · ${t('flipped', '뒤집음')}` : ''),
      apply: (factor) => blendPoseAsset(obj.data, asset, { factor, flipped: opts.flipped, base: slide.base }),
      done: (factor) => app.op('poselib.blend_pose_asset', { blend_factor: factor, flipped: opts.flipped, asset: asset.id }),
    };
    showSlide();
    return true;
  };
  const pointerDown = (e) => {
    if (!slide) return false;
    if (e.button === 0) endSlide(true); else if (e.button === 2) { endSlide(false); view.eatMenu(); }
    return true;
  };
  const pointerMove = () => { if (!slide) return false; showSlide(); return true; };
  const slideKey = (e, key) => {
    if (key === 'Enter' || key === ' ') return endSlide(true);
    if (key === 'Escape') return endSlide(false);
    const { opts } = slide;
    if (/^[0-9.]$/.test(key) || (key === '-' && !slide.typed)) slide.typed += key;
    else if (key === 'Backspace') slide.typed = slide.typed.slice(0, -1);
    else if (opts.channels && CHANNEL_KEYS[key]) opts.channels = opts.channels === CHANNEL_KEYS[key] ? 'ALL' : CHANNEL_KEYS[key];
    else if (opts.channels && ['x', 'y', 'z'].includes(key)) opts.axis = opts.axis === key.toUpperCase() ? 'FREE' : key.toUpperCase();
    else if (opts.channels && key === 'e') slide.past = !slide.past;
    else if (!opts.channels && key === 'f') opts.flipped = !opts.flipped;
    else return true;
    showSlide();
    return true;
  };
  app.blendPose = startAsset;
  app.ctx.library ??= userStore;

  const menus = createBoneMenus(app, { view, rig, mode, prefix, startSlide, pickOnce, anySelected });

  // ─────────────── keys
  const open = (items) => { view.openMenuAt(menus.usable(items)); return true; };
  const run = (id, props) => { if (app.canRun(id)) app.op(id, props); return true; };
  const linked = (shift) => {
    const bone = boneUnder(view.mouse());
    return bone < 0 || run(`${prefix()}.select_linked_pick`, mode() === 'EDIT' ? { bone, deselect: shift } : { bone, extend: shift });
  };
  const into = (id) => (anySelected() ? open(menus.collectionList(id)) : true);
  const SHARED = {
    '+g': () => view.startModal('G'), '+r': () => view.startModal('R'), '+s': () => view.startModal('S'), '+b': () => view.startBox(), '+c': () => view.startCircle(), '+w': () => open(menus.contextItems()), 'CA+s': () => menus.sizeModal(),
    '+a': () => run(`${prefix()}.select_all`, { action: 'SELECT' }), 'A+a': () => run(`${prefix()}.select_all`, { action: 'DESELECT' }), 'C+i': () => run(`${prefix()}.select_all`, { action: 'INVERT' }),
    'C+l': () => run(`${prefix()}.select_linked`), '+l': () => linked(false), 'S+l': () => linked(true), 'CS+m': () => run(`${prefix()}.select_mirror`), 'S+g': () => open(menus.similarItems()),
    '+h': () => run(`${prefix()}.hide`), 'S+h': () => run(`${prefix()}.hide`, { unselected: true }), 'A+h': () => run(`${prefix()}.reveal`),
    '+m': () => into('armature.move_to_collection'), 'S+m': () => into('armature.assign_to_collection'),
  };
  const EDIT = {
    '+e': menus.going('armature.extrude'), 'S+e': menus.going('armature.extrude', { forked: true }), 'S+d': menus.going('armature.duplicate'), 'S+a': () => run('armature.bone_primitive_add'), '+f': () => run('armature.fill'),
    '+x': () => open(menus.deleteItems()), '+Delete': () => open(menus.deleteItems()), 'C+x': () => run('armature.dissolve'), '+y': () => run('armature.split'), '+p': () => run('armature.separate'),
    'A+f': () => run('armature.switch_direction'), 'CA+a': () => run('armature.align'), 'S+n': () => open(menus.each('armature.calculate_roll', 'type', ROLL_TYPES, 'rotate')), 'C+r': () => view.startModal('BONE_ROLL'),
    'A+r': () => run('armature.roll_clear'), 'C+p': () => open(menus.parentItems()), 'A+p': () => open(menus.unparentItems()), 'CS+l': () => menus.pathPick(),
  };
  const POSE = {
    'A+g': () => run('pose.loc_clear'), 'A+r': () => run('pose.rot_clear'), 'A+s': () => run('pose.scale_clear'), 'C+a': () => open(menus.applyItems()), 'C+c': () => run('pose.copy'), 'C+v': () => run('pose.paste'),
    'CS+v': () => run('pose.paste', { flipped: true }), 'S+e': () => startSlide('pose.breakdown'), 'C+r': () => open(menus.rotationItems()), 'A+p': () => open(menus.each('pose.propagate', 'mode', PROPAGATE_MODES, 'keyframe')),
    'CS+c': () => open(menus.addConstraintItems()), 'CA+c': () => run('pose.constraints_clear'), 'S+p': () => run('pose.select_parent'),
  };
  const PASSED = new Set(['n', 't', 'z', 'k', 'i']);
  const onKey = (e, key) => {
    if (slide) return slideKey(e, key);
    if (once && key === 'Escape') { endOnce(); return true; }
    if (!rig()) return false;
    const held = `${e.ctrlKey || e.metaKey ? 'C' : ''}${e.shiftKey ? 'S' : ''}${e.altKey ? 'A' : ''}`;
    const step = { BracketLeft: 'PARENT', BracketRight: 'CHILD' }[e.code];
    if (step && (held === '' || held === 'S')) return run(`${prefix()}.select_hierarchy`, { direction: step, extend: held === 'S' });
    if (held === 'C' && mode() === 'EDIT' && ['NumpadAdd', 'Equal'].includes(e.code)) return run('armature.select_more');
    if (held === 'C' && mode() === 'EDIT' && ['NumpadSubtract', 'Minus'].includes(e.code)) return run('armature.select_less');
    const fn = SHARED[`${held}+${key}`] ?? (mode() === 'EDIT' ? EDIT : POSE)[`${held}+${key}`];
    if (fn) { fn(); return true; }
    // A plain letter of another mode's tools does nothing to bones.
    return held === '' && /^[a-z]$/.test(key) && !(PASSED.has(key) && (key !== 'k' || mode() === 'POSE'));
  };
  /** The tools on the shelf, after those that move things. */
  const toolbar = (shelf, toolButton, separator) => {
    if (!rig()) return;
    shelf.append(separator());
    const add = (name, icon, title, fn) => shelf.append(toolButton(name, icon, title, fn));
    if (mode() === 'EDIT') {
      add('bone-extrude', 'tool-extrude', t('Extrude', '돌출'), menus.going('armature.extrude'));
      add('bone-roll', 'bone-roll', t('Bone Roll', '본 롤'), () => view.startModal('BONE_ROLL'));
      add('bone-size', 'bone-envelope', t('Bone Size', '본 크기'), () => menus.sizeModal());
    } else {
      add('pose-breakdown', 'pose-breakdown', t('Breakdowner', '중간 자세'), () => startSlide('pose.breakdown'));
      add('pose-push', 'pose-push', t('Push', '밀어내기'), () => startSlide('pose.push'));
      add('pose-relax', 'pose-relax', t('Relax', '풀기'), () => startSlide('pose.relax'));
    }
  };
  /** Ctrl and the right button draw a bone out to the pointer. */
  const extrudeTo = (p) => {
    const obj = rig();
    const i = obj && mode() === 'EDIT' ? activeBone(obj.data, 'EDIT') : -1;
    if (i < 0) return false;
    const through = new THREE.Vector3(...obj.data.bones[i].tail).applyMatrix4(worldMatrix(app.doc, obj));
    app.op('armature.click_extrude', { location: view.plane(p.x, p.y, through).toArray() });
    view.eatMenu();
    return true;
  };

  return {
    active: () => Boolean(rig()), busy: () => Boolean(slide), title: () => (mode() === 'EDIT' ? t('Armature', '아마추어') : t('Pose', '포즈')), cage, click, region, pick: click, pressPick, box, anySelected, pointerDown, pointerMove,
    cancel: () => { if (slide) endSlide(false); }, selectItems: menus.selectItems, mainItems: menus.mainItems, contextItems: menus.contextItems, addItems: menus.addItems, onKey, toolbar, extrudeTo, startSlide, startAsset, boneUnder, under,
    dispose: () => { painter.dispose(); if (app.blendPose === startAsset) app.blendPose = null; },
  };
}
