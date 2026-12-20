// What scripts see of a rig: an armature's bones at rest, those of its pose, bone collections, and the constraints of a bone. bpyapi.js lends the tools
// it is built with. A setting left out of the document reads as its default and is written only when a script sets it.
import { Matrix4 } from 'three';
import { bonePoseMatrices, createBone, createBoneConstraint, BONE_CONSTRAINTS, posedBone, restBoneMatrix, rollFromAxes } from './armature.js';
import { BBONE_DEFAULTS, BBONE_POSE } from './bbone.js';
import { POSE_FIELDS } from './blendrig.js';
import { addCollection, childCollections, dropFrom, putIn, removeCollection, renameCollection } from './bonecollections.js';
import { boneLength, childrenOf, collectionNamed, freeBoneName, isHeld, removeBones, renameBones, selectBone, setPoseMatrix, settleRolls, syncJoints } from './bonekit.js';
import { basisOf, boneQuat, INHERIT_SCALES, ROTATION_MODES, rotationKey, setBasis, setBoneQuat } from './bonepose.js';
import { deleteKey, insertKey } from './anim.js';
import { freeName } from './opprops.js';
import { IK_JOINT, IK_SETTINGS, addIK, ikPath, iksOf, removeIK, setIKs } from './ikchain.js';
import { setRotationMode } from './poseedit.js';
import { Matrix, Quaternion } from './pymath.js';
import { evaluatedArmature, rotationQuat } from './doc.js';

const DEG = Math.PI / 180;
const DISPLAYS = ['ARMATURE_DEFINED', 'OCTAHEDRAL', 'STICK', 'BBONE', 'ENVELOPE', 'WIRE'];
const PALETTES = ['DEFAULT', ...Array.from({ length: 20 }, (_, i) => `THEME${String(i + 1).padStart(2, '0')}`), 'CUSTOM'];
const isDefault = (b) => !b.rotationMode;

export function createRigApi(ctx, { facade, list, vec, fill, M, raise, raw, angles, dataName, animationMethods, wrapObject, wrapConstraint, getObject, touch }) {
  const change = () => touch(ctx);
  // ── Settings by kind: each keeps its default out of the document until it is set.
  const flag = (key, def = false, at = (o) => o) => ({ get: (o) => Boolean(at(o)?.[key] ?? def), set: (o, v) => { at(o, true)[key] = Boolean(v); } });
  const amount = (key, def = 0, at = (o) => o, by = 1) => ({ get: (o) => (at(o)?.[key] ?? def) * by, set: (o, v) => { at(o, true)[key] = Number(v) / by; } });
  const word = (key, def, options, at = (o) => o) => ({ get: (o) => at(o)?.[key] ?? def, set: (o, v) => { if (!options.includes(v)) raise('TypeError', `enum "${v}" not found in (${options.map((x) => `'${x}'`).join(', ')})`); at(o, true)[key] = v; } });
  const row = (key, def, at = (o) => o, how = undefined) => ({ get: (o) => (at(o)?.[key] ? vec(at(o)[key], how) : vec(at(o, true)[key] ??= structuredClone(def), how)), set: (o, v) => { const to = at(o, true)[key] ??= structuredClone(def); fill(to, v, how?.set); } });
  const flags = (key) => ({ get: (o) => [...(o[key] ?? [false, false, false])], set: (o, v) => { o[key] = [0, 1, 2].map((k) => Boolean(v[k])); } });

  const color = (key) => {
    const tone = (name, def) => ({ get: (o) => vec(((o[key] ??= { palette: 'CUSTOM' }).custom ??= {})[name] ??= [...def]), set: (o, v) => fill(((o[key] ??= { palette: 'CUSTOM' }).custom ??= {})[name] ??= [...def], v) });
    const custom = { normal: tone('normal', [0.4, 0.4, 0.4]), select: tone('select', [0.35, 0.7, 0.95]), active: tone('active', [0.75, 0.92, 1]) };
    return { get: (o) => facade(o, `BoneColor ${key}`, { palette: { get: (b) => b[key]?.palette ?? 'DEFAULT', set: (b, v) => { if (!PALETTES.includes(v)) raise('TypeError', `enum "${v}" not found`); if (v === 'DEFAULT') delete b[key]; else b[key] = { ...b[key], palette: v }; } }, is_custom: { get: (b) => b[key]?.palette === 'CUSTOM' }, custom: { get: (b) => facade(b, `ThemeBoneColorSet ${key}`, custom) } }) };
  };
  const bendAt = (o, make) => (make ? o.bbone ??= {} : o.bbone);
  const BENDS = ['rollIn', 'rollOut', 'curveInX', 'curveInZ', 'curveOutX', 'curveOutZ', 'easeIn', 'easeOut'];
  const reachAt = (o, make) => (make ? o.envelope ??= { head: 0.1, tail: 0.05, distance: 0.25 } : o.envelope);

  const ownerOf = new WeakMap();
  const armOf = (b) => ownerOf.get(b);
  const index = (b) => armOf(b).bones.indexOf(b);
  const bend = (key) => ({ get: (b) => wrapRest(armOf(b)?.bones.find((x) => x.name === b.bbone?.[key])), set: (b, v) => { bendAt(b, true)[key] = raw(v)?.name ?? ''; } });
  /** What a bone at rest and one being edited have alike. */
  const SHARED = {
    name: { get: (b) => b.name, set: (b, v) => { const arm = armOf(b); if (arm) renameBones(ctx.doc, arm, new Map([[arm.bones.indexOf(b), String(v)]])); else b.name = String(v); } },
    length: { get: boneLength, set: (b, v) => { const k = Number(v) / (boneLength(b) || 1); b.tail = b.head.map((x, i) => x + (b.tail[i] - x) * k); joints(b, 'tail'); } },
    use_deform: flag('deform', true), use_inherit_rotation: flag('inheritRotation', true), use_local_location: flag('localLocation', true), use_relative_parent: flag('relativeParent'), use_cyclic_offset: flag('cyclicOffset', true), inherit_scale: word('inheritScale', 'FULL', INHERIT_SCALES),
    use_envelope_multiply: flag('multiply', false, reachAt), envelope_distance: amount('distance', 0.25, reachAt), envelope_weight: amount('weight', 1, reachAt), head_radius: amount('head', 0.1, reachAt), tail_radius: amount('tail', 0.05, reachAt),
    hide_select: flag('hideSelect'), show_wire: flag('showWire'), display_type: word('displayType', 'ARMATURE_DEFINED', DISPLAYS), color: color('color'),
    bbone_segments: amount('segments', 1, bendAt), bbone_mapping_mode: word('mapping', 'STRAIGHT', ['STRAIGHT', 'CURVED'], bendAt), bbone_x: amount('x', 0.1, bendAt), bbone_z: amount('z', 0.1, bendAt), bbone_handle_type_start: word('handleIn', 'AUTO', ['AUTO', 'ABSOLUTE', 'RELATIVE', 'TANGENT'], bendAt), bbone_handle_type_end: word('handleOut', 'AUTO', ['AUTO', 'ABSOLUTE', 'RELATIVE', 'TANGENT'], bendAt),
    bbone_custom_handle_start: bend('boneIn'), bbone_custom_handle_end: bend('boneOut'), use_endroll_as_inroll: flag('endRollIn', false, bendAt), use_scale_easing: flag('scaleEasing', false, bendAt), bbone_handle_use_ease_start: flag('easeHandleIn', false, bendAt), bbone_handle_use_ease_end: flag('easeHandleOut', false, bendAt),
    bbone_handle_use_scale_start: { get: (b) => [...(b.bbone?.scaleHandleIn ?? [false, false, false])], set: (b, v) => { bendAt(b, true).scaleHandleIn = [...v].map(Boolean); } }, bbone_handle_use_scale_end: { get: (b) => [...(b.bbone?.scaleHandleOut ?? [false, false, false])], set: (b, v) => { bendAt(b, true).scaleHandleOut = [...v].map(Boolean); } },
    ...Object.fromEntries(BENDS.map((k) => [`bbone_${k.toLowerCase()}`, amount(k, BBONE_DEFAULTS[k], bendAt, /^roll/.test(k) ? DEG : 1)])), bbone_scalein: row('scaleIn', [1, 1, 1], bendAt), bbone_scaleout: row('scaleOut', [1, 1, 1], bendAt),
    collections: { get: (b) => list((b.collections ?? []).map((n) => wrapCollection(armOf(b), collectionNamed(armOf(b), n))).filter(Boolean)) },
    children_recursive: { get: (b) => { const out = []; const walk = (i) => { for (const k of childrenOf(armOf(b), i)) { out.push(k); walk(k); } }; walk(index(b)); return list(out.map((k) => wrapRest(armOf(b).bones[k]))); } },
    parent_recursive: { get: (b) => { const out = []; for (let p = b.parent; p != null && out.length < 1000; p = armOf(b).bones[p].parent) out.push(wrapRest(armOf(b).bones[p])); return list(out); } },
    select: { get: (b) => Boolean(b.sel), set: (b, v) => { selectBone(b, Boolean(v), ctx.doc.mode === 'EDIT' ? 'EDIT' : 'POSE'); if (ctx.doc.mode === 'EDIT') syncJoints(armOf(b)); } },
  };
  /** Connected bones share a joint: what moved one end moves the other bone's. */
  const joints = (b, end) => {
    const arm = armOf(b);
    if (!arm) return;
    if (end === 'head') { if (isHeld(b)) { const p = arm.bones[b.parent]; p.tail = [...b.head]; joints(p, 'tail'); } } else for (const k of childrenOf(arm, index(b))) if (arm.bones[k].connected) arm.bones[k].head = [...b.tail];
  };
  const end = (key) => ({ get: (b) => vec(b[key]), set: (b, v) => { fill(b[key], v); joints(b, key); } });
  const half = (key) => ({ get: (b) => Boolean(b[key] ?? b.sel), set: (b, v) => { b.selHead ??= Boolean(b.sel); b.selTail ??= Boolean(b.sel); b[key] = Boolean(v); syncJoints(armOf(b)); } });
  const EDIT = {
    ...SHARED, head: end('head'), tail: end('tail'), roll: { get: (b) => b.roll * DEG, set: (b, v) => { b.useRoll = true; b.roll = Number(v) / DEG; } }, hide: flag('hideEdit'), select_head: half('selHead'), select_tail: half('selTail'),
    parent: { get: (b) => (b.parent == null ? null : wrapEdit(armOf(b).bones[b.parent])), set: (b, v) => { const p = raw(v); if (!p) { b.parent = null; b.connected = false; } else { b.parent = armOf(b).bones.indexOf(p); if (b.connected) b.head = [...p.tail]; } } },
    use_connect: { get: isHeld, set: (b, v) => { b.connected = Boolean(v) && b.parent != null; if (b.connected) b.head = [...armOf(b).bones[b.parent].tail]; } },
    children: { get: (b) => list(childrenOf(armOf(b), index(b)).map((k) => wrapEdit(armOf(b).bones[k]))) },
    matrix: {
      get: (b) => Matrix.ofThree(restBoneMatrix(b)),
      set: (b, v) => { const e = Matrix.ofRows(v).toThree().elements; const n = boneLength(b); b.head = [e[12], e[13], e[14]]; const y = Math.hypot(e[4], e[5], e[6]) || 1; b.tail = b.head.map((x, k) => x + (e[4 + k] / y) * n); b.useRoll = true; b.roll = rollFromAxes(b.head, b.tail, [e[0], e[1], e[2]]); joints(b, 'head'); joints(b, 'tail'); },
    },
    vector: { get: (b) => vec(b.tail.map((x, k) => x - b.head[k])) },
    align_roll: { get: (b) => M('align_roll', ['vector'], ({ vector }) => { const y = b.tail.map((x, k) => x - b.head[k]); const z = [...vector].map(Number); b.useRoll = true; b.roll = rollFromAxes(b.head, b.tail, [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]]); change(); }) },
  };
  const inParent = (key) => ({ get: (b) => { const arm = armOf(b); if (b.parent == null) return vec([...b[key]]); const p = arm.bones[b.parent]; const turn = restBoneMatrix(p).setPosition(p.tail[0], p.tail[1], p.tail[2]).invert(); const e = turn.elements; const x = b[key]; return vec([0, 1, 2].map((r) => e[r] * x[0] + e[4 + r] * x[1] + e[8 + r] * x[2] + e[12 + r])); } });
  const REST = {
    ...SHARED, head: inParent('head'), tail: inParent('tail'), head_local: { get: (b) => vec([...b.head]) }, tail_local: { get: (b) => vec([...b.tail]) }, matrix_local: { get: (b) => Matrix.ofThree(restBoneMatrix(b)) }, hide: flag('hide'), use_connect: { get: isHeld },
    matrix: { get: (b) => { const p = b.parent == null ? new Matrix4() : restBoneMatrix(armOf(b).bones[b.parent]).invert(); return Matrix.ofThree(p.multiply(restBoneMatrix(b)), 3); } },
    parent: { get: (b) => (b.parent == null ? null : wrapRest(armOf(b).bones[b.parent])) }, children: { get: (b) => list(childrenOf(armOf(b), index(b)).map((k) => wrapRest(armOf(b).bones[k]))) },
  };
  const wrapRest = (b) => (b ? facade(b, 'Bone', REST) : null);
  const wrapEdit = (b) => (b ? facade(b, 'EditBone', EDIT) : null);
  const held = (arm) => { for (const b of arm.bones) ownerOf.set(b, arm); return arm; };
  const activeOf = (arm, wrap) => ({ get: () => wrap(arm.bones[arm.active ?? -1]), set: (v) => { const i = arm.bones.indexOf(raw(v)); if (i >= 0) arm.active = i; else delete arm.active; } });

  // ── Bone collections
  const COLLECTION = (arm) => ({
    name: { get: (c) => c.name, set: (c, v) => renameCollection(arm, c, String(v)) }, is_visible: flag('visible', true), is_solo: flag('solo'), is_expanded: flag('expanded', true), index: { get: (c) => arm.collections.indexOf(c) },
    is_visible_effectively: { get: (c) => { const some = arm.collections.some((x) => x.solo); if (some) return Boolean(c.solo); for (let x = c, n = 0; x && n < 1000; x = collectionNamed(arm, x.parent), n++) if (x.visible === false) return false; return true; } },
    parent: { get: (c) => wrapCollection(arm, collectionNamed(arm, c.parent)), set: (c, v) => { const p = raw(v); for (let x = p, n = 0; x && n < 1000; x = collectionNamed(arm, x.parent), n++) if (x === c) raise('RuntimeError', 'a bone collection cannot be put in itself'); c.parent = p?.name ?? null; } },
    children: { get: (c) => list(childCollections(arm, c.name).map((x) => wrapCollection(arm, x))) },
    bones: { get: (c) => list(arm.bones.filter((b) => b.collections?.includes(c.name)).map(wrapRest)) },
    bones_recursive: { get: (c) => { const names = new Set(); const walk = (n) => { names.add(n); for (const k of childCollections(arm, n)) if (!names.has(k.name)) walk(k.name); }; walk(c.name); return list(arm.bones.filter((b) => b.collections?.some((n) => names.has(n))).map(wrapRest)); } },
    assign: { get: (c) => M('assign', ['bone'], ({ bone }) => { const done = putIn(boneBehind(bone), c.name); change(); return done; }) }, unassign: { get: (c) => M('unassign', ['bone'], ({ bone }) => { const done = dropFrom(boneBehind(bone), c.name); change(); return done; }) },
  });
  const boneBehind = (v) => raw(v) ?? raise('TypeError', 'a bone is needed');
  const wrapCollection = (arm, c) => (c ? facade(c, 'BoneCollection', COLLECTION(arm)) : null);
  const collections = (arm, all) => Object.defineProperties(list((all ? arm.collections ?? [] : childCollections(arm, null)).map((c) => wrapCollection(arm, c)), {
    new: M('new', ['name', 'parent'], ({ name = 'Bones', parent = null }) => { const was = arm.activeCollection; const c = addCollection(arm, String(name), raw(parent)?.name ?? null); if (was) arm.activeCollection = was; change(); return wrapCollection(arm, c); }),
    remove: M('remove', ['bone_collection'], ({ bone_collection: c }) => { removeCollection(arm, raw(c)); change(); }),
  }), { active: { get: () => wrapCollection(arm, collectionNamed(arm, arm.activeCollection)), set: (v) => { arm.activeCollection = raw(v)?.name ?? null; } }, active_name: { get: () => arm.activeCollection ?? '', set: (v) => { arm.activeCollection = String(v); } } });

  const armatureSpec = {
    name: dataName('Armature'),
    edit_bones: { get: (arm) => {
      settleRolls(held(arm));
      return Object.defineProperties(list(arm.bones.map(wrapEdit), {
        new: M('new', ['name'], ({ name = 'Bone' }) => { const b = createBone(freeBoneName(arm, String(name)), [0, 0, 0], [0, 0, 0], null); Object.assign(b, { useRoll: true, rotationMode: 'QUATERNION' }); b.pose.quaternion = [1, 0, 0, 0]; arm.bones.push(b); ownerOf.set(b, arm); change(); return wrapEdit(b); }),
        remove: M('remove', ['bone'], ({ bone }) => { removeBones(ctx.doc, arm, [arm.bones.indexOf(raw(bone))]); change(); }),
      }), { active: activeOf(arm, wrapEdit) });
    } },
    bones: { get: (arm) => Object.defineProperties(list(held(arm).bones.map(wrapRest)), { active: activeOf(arm, wrapRest) }) },
    collections: { get: (arm) => collections(held(arm), false) }, collections_all: { get: (arm) => collections(held(arm), true) },
    display_type: word('displayType', 'OCTAHEDRAL', DISPLAYS.slice(1)), pose_position: word('posePosition', 'POSE', ['POSE', 'REST']), show_names: flag('showNames'), show_axes: flag('showAxes'), axes_position: amount('axesPosition', 0), show_bone_custom_shapes: flag('showShapes', true), show_bone_colors: flag('showColors', true),
    relation_line_position: word('relationLine', 'TAIL', ['TAIL', 'HEAD']), use_mirror_x: flag('useMirrorX'), ...animationMethods,
  };

  // ── The pose
  const shapeAt = (o, make) => (make ? o.shape ??= { object: null } : o.shape);
  const jointRow = (key, k, kind) => { const at = (b, make) => (make ? b.ikJoint ??= structuredClone(IK_JOINT) : b.ikJoint); const by = kind === 'angle' ? DEG : 1; return { get: (b) => { const v = (at(b)?.[key] ?? IK_JOINT[key])[k]; return kind ? v * by : v; }, set: (b, v) => { at(b, true)[key][k] = kind ? Number(v) / by : Boolean(v); } }; };
  const JOINT = Object.fromEntries(['x', 'y', 'z'].flatMap((a, k) => [[`lock_ik_${a}`, jointRow('lock', k)], [`use_ik_limit_${a}`, jointRow('limit', k)], [`ik_min_${a}`, jointRow('min', k, 'angle')], [`ik_max_${a}`, jointRow('max', k, 'angle')], [`ik_stiffness_${a}`, jointRow('stiffness', k, 'plain')]]));
  const poseRow = (key, def, how) => row(key, def, (b) => b.pose, how);
  const IK = {
    type: { get: () => 'IK' }, name: { get: (c) => c.name ?? 'IK', set: (c, v) => { c.name = String(v); } }, mute: { get: (c) => c.enabled === false, set: (c, v) => { c.enabled = !v; } }, enabled: flag('enabled', true),
    target: { get: (c) => wrapObject(getObject(ctx.doc, c.target)), set: (c, v) => { c.target = raw(v)?.id ?? null; } }, pole_target: { get: (c) => wrapObject(getObject(ctx.doc, c.pole)), set: (c, v) => { c.pole = raw(v)?.id ?? null; } }, pole_angle: amount('poleAngle', 0, undefined, DEG), chain_count: amount('chain', 0),
    use_tail: flag('useTail', true), use_stretch: flag('useStretch', true), use_location: flag('useLocation', true), use_rotation: flag('useRotation'), orient_weight: amount('orientWeight', 1), pole_subtarget: { get: (c) => c.poleSubtarget ?? '', set: (c, v) => { c.poleSubtarget = String(v); } },
  };
  const SPLINE = { type: { get: () => 'SPLINE_IK' }, chain_count: amount('chain', 2), xz_scale_mode: word('xzScaleMode', 'NONE', ['NONE', 'BONE_ORIGINAL', 'INVERSE_PRESERVE', 'VOLUME_PRESERVE']), y_scale_mode: word('yScaleMode', 'FIT_CURVE', ['NONE', 'FIT_CURVE', 'BONE_ORIGINAL']), target: IK.target, mute: IK.mute };
  const constraintsOf = (b) => {
    const wrapped = () => [...iksOf(b).map((ik) => facade(ik, 'KinematicConstraint', IK)), ...(b.constraints ?? []).map((c) => (c.type === 'SPLINE_IK' ? facade(c, 'SplineIKConstraint', SPLINE) : wrapConstraint(c)))];
    return list(wrapped(), {
      new: M('new', ['type'], ({ type }) => {
        if (type === 'IK') { const names = iksOf(b).map((x) => x.name ?? 'IK'); const ik = addIK(b, { ...structuredClone(IK_SETTINGS), chain: 0, ...(names.length ? { name: freeName(names, 'IK') } : {}) }); touch(ctx); return facade(ik, 'KinematicConstraint', IK); }
        if (!BONE_CONSTRAINTS[type]) raise('TypeError', `enum "${type}" not found in (${['IK', ...Object.keys(BONE_CONSTRAINTS)].map((x) => `'${x}'`).join(', ')})`);
        (b.constraints ??= []).push(createBoneConstraint(type));
        touch(ctx);
        return wrapped().at(-1);
      }),
      remove: M('remove', ['constraint'], ({ constraint }) => { const c = raw(constraint); const k = iksOf(b).indexOf(c); if (k >= 0) { const o = ctx.doc.objects.find((x) => x.data?.bones?.includes(b)); removeIK(b, k, o?.data.anim, o?.data.bones.indexOf(b)); } else b.constraints = (b.constraints ?? []).filter((x) => x !== c); touch(ctx); }),
      clear: M('clear', [], () => { setIKs(b, []); b.constraints = []; touch(ctx); }),
    });
  };
  const keyed = (o, b, name, field) => {
    const i = o.data.bones.indexOf(b);
    const was = field.replace(/^pose\.bones\[.*?\]\./, '');
    // A bone from before there were rotation modes turns by angles whatever a script calls them.
    const path = isDefault(b) && was === 'rotation_quaternion' ? 'rotation_euler' : was;
    const to = POSE_FIELDS[path];
    const tie = /^constraints\[["'](.+)["']\]\.influence$/.exec(path);
    if (tie) { const n = iksOf(b).findIndex((x) => (x.name ?? 'IK') === tie[1]); if (n >= 0) return [`bones.${i}.${ikPath(n)}.influence`]; const k = (b.constraints ?? []).findIndex((c) => c.name === tie[1]); if (k >= 0) return [`bones.${i}.constraints.${k}.influence`]; }
    if (!to) raise('TypeError', `${name}() property "${field}" not found or cannot be animated`);
    const def = to[0] in BBONE_POSE ? BBONE_POSE[to[0]] : to[0] === 'quaternion' ? [1, 0, 0, 0] : to[0] === 'axisAngle' ? [0, 0, 1, 0] : [0, 0, 0];
    b.pose[to[0]] ??= structuredClone(def);
    return Array.isArray(def) ? def.map((_, k) => `bones.${i}.pose.${to[0]}.${k}`) : [`bones.${i}.pose.${to[0]}`];
  };
  const keyMethod = (o, name, act) => ({ get: (b) => M(name, ['data_path', 'index', 'frame', 'group'], ({ data_path: path, index: k = -1, frame = ctx.doc.frame }) => { const paths = keyed(o, b, name, String(path)); let any = false; for (const p of k >= 0 && paths.length > k ? [paths[k]] : paths) any = act(o.data, p, Number(frame)) !== false || any; touch(ctx); return any; }) });
  const live = (o) => evaluatedArmature(ctx.doc, o);
  const poseSpec = (o) => ({
    bone: { get: (b) => { held(o.data); return wrapRest(b); } }, id_data: { get: () => wrapObject(o) },
    name: SHARED.name, length: { get: boneLength }, parent: { get: (b) => (b.parent == null ? null : wrapPose(o, o.data.bones[b.parent])) }, children: { get: (b) => list(childrenOf(o.data, o.data.bones.indexOf(b)).map((k) => wrapPose(o, o.data.bones[k]))) },
    location: poseRow('location', [0, 0, 0]), scale: poseRow('scale', [1, 1, 1]), rotation_mode: { get: (b) => b.rotationMode ?? 'ZYX', set: (b, v) => { if (!ROTATION_MODES.includes(v)) raise('TypeError', `enum "${v}" not found in (${ROTATION_MODES.map((x) => `'${x}'`).join(', ')})`); setRotationMode(b, v); } },
    rotation_euler: { get: (b) => vec(b.pose.rotation ??= [0, 0, 0], { ...angles, order: rotationKey(b) === 'rotation' ? b.rotationMode ?? 'ZYX' : 'XYZ' }), set: (b, v) => fill(b.pose.rotation ??= [0, 0, 0], v, angles.set) },
    rotation_quaternion: { get: (b) => { if (b.rotationMode === 'QUATERNION') return new Proxy(Quaternion.from3(b.pose.quaternion ??= [1, 0, 0, 0]), { set: (t, k, v) => { t[k] = v; if (/^[0-3]$/.test(k)) { b.pose.quaternion[k] = Number(v); touch(ctx); } return true; } }); if (!isDefault(b)) return Quaternion.from3(b.pose.quaternion ?? [1, 0, 0, 0]); const q = boneQuat(b); return Quaternion.from3([q.w, q.x, q.y, q.z]); }, set: (b, v) => { if (isDefault(b)) setBoneQuat(b, rotationQuat([0, 0, 0]).set(Number(v[1]), Number(v[2]), Number(v[3]), Number(v[0]))); else fill(b.pose.quaternion ??= [1, 0, 0, 0], v); } },
    rotation_axis_angle: (({ get, set }) => ({ get, set }))(poseRow('axisAngle', [0, 0, 1, 0], { get: (x, i) => (i ? x : x * DEG), set: (x, i) => (i ? x : x / DEG) })),
    lock_location: flags('lockLocation'), lock_rotation: flags('lockRotation'), lock_scale: flags('lockScale'), lock_rotation_w: flag('lockRotationW'), lock_rotations_4d: flag('lockRotations4d'), ...JOINT, ik_stretch: { get: (b) => b.ikJoint?.stretch ?? 0, set: (b, v) => { (b.ikJoint ??= structuredClone(IK_JOINT)).stretch = Number(v); } },
    ...Object.fromEntries(BENDS.map((k) => [`bbone_${k.toLowerCase()}`, amount(`bbone${k[0].toUpperCase()}${k.slice(1)}`, 0, (b) => b.pose, /^roll/.test(k) ? DEG : 1)])), bbone_scalein: poseRow('bboneScaleIn', [1, 1, 1]), bbone_scaleout: poseRow('bboneScaleOut', [1, 1, 1]),
    color: color('poseColor'), custom_shape: { get: (b) => wrapObject(getObject(ctx.doc, b.shape?.object)), set: (b, v) => { const id = raw(v)?.id; if (id) shapeAt(b, true).object = id; else delete b.shape; } }, custom_shape_scale_xyz: row('scale', [1, 1, 1], shapeAt), custom_shape_translation: row('translation', [0, 0, 0], shapeAt), custom_shape_rotation_euler: row('rotation', [0, 0, 0], shapeAt, angles),
    custom_shape_wire_width: amount('wireWidth', 1, shapeAt), use_custom_shape_bone_size: flag('useBoneSize', true, shapeAt), custom_shape_transform: { get: (b) => wrapPose(o, o.data.bones.find((x) => x.name === b.shape?.override)), set: (b, v) => { shapeAt(b, true).override = raw(v)?.name ?? ''; } },
    constraints: { get: constraintsOf }, matrix_basis: { get: (b) => Matrix.ofThree(basisOf(b)), set: (b, v) => { setBasis(b, Matrix.ofRows(v).toThree()); } },
    matrix: { get: (b) => { const at = o.data.bones.indexOf(b); return Matrix.ofThree(bonePoseMatrices(live(o))[at]); }, set: (b, v) => setPoseMatrix(o.data, o.data.bones.indexOf(b), Matrix.ofRows(v).toThree()) },
    head: { get: (b) => vec(posedBone(live(o), o.data.bones.indexOf(b)).head) }, tail: { get: (b) => vec(posedBone(live(o), o.data.bones.indexOf(b)).tail) },
    keyframe_insert: keyMethod(o, 'keyframe_insert', insertKey), keyframe_delete: keyMethod(o, 'keyframe_delete', deleteKey),
  });
  const specs = new WeakMap();
  const wrapPose = (o, b) => { if (!b) return null; if (!specs.has(o)) specs.set(o, poseSpec(o)); held(o.data); return facade(b, 'PoseBone', specs.get(o), { items: (x) => (x.customProps ??= {}) }); };
  const poseOf = (o) => (o.type === 'ARMATURE' ? { get bones() { return list(o.data.bones.map((b) => wrapPose(o, b))); }, get use_mirror_x() { return Boolean(o.data.poseMirrorX); }, set use_mirror_x(v) { o.data.poseMirrorX = Boolean(v); touch(ctx); }, get use_mirror_relative() { return Boolean(o.data.poseMirrorRelative); }, set use_mirror_relative(v) { o.data.poseMirrorRelative = Boolean(v); touch(ctx); }, get use_auto_ik() { return Boolean(o.data.autoIK); }, set use_auto_ik(v) { o.data.autoIK = Boolean(v); touch(ctx); } } : null);
  return { armatureSpec, poseOf };
}
