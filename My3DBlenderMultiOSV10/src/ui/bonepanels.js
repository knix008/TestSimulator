// The settings of armatures and bones in the Properties editor, and the active bone's place in the side panel of a 3D view.
import { HANDLE_TYPES, BBONE_DEFAULTS } from '../core/bbone.js';
import { INHERIT_SCALES, ROTATION_MODES, restTurn, rotationKey } from '../core/bonepose.js';
import { BONE_DISPLAYS, BONE_PALETTES, CUSTOM_COLOR, ENVELOPE } from '../core/bonedraw.js';
import { activeBone, boneLength, collectionShown, moveJoints, renameBones, selectOnly, settleRolls, syncJoints } from '../core/bonekit.js';
import { collectionRows, renameCollection } from '../core/bonecollections.js';
import { setRotationMode } from '../core/poseedit.js';
import { IK_JOINT, IK_SETTINGS, iksOf, setIKs, workingIK } from '../core/ikchain.js';
import { getOp } from '../core/ops.js';
import { h } from './dom.js';
import { nameOf, t } from './i18n.js';
import { boneWord } from './bonesview.js';
import { icon } from './icons.js';
import { button, colorField, numField, panel, row, select, textField, toggle, vecField } from './widgets.js';

const AXES = ['X', 'Y', 'Z'];
const PALETTES = ['DEFAULT', ...Object.keys(BONE_PALETTES), 'CUSTOM'];
const paletteName = (id) => (id === 'DEFAULT' ? t('Default', '기본') : id === 'CUSTOM' ? t('Custom', '사용자') : `${t('Color Set', '색 묶음')} ${id.slice(5)}`);

export function bonePanels(app) {
  const changed = (label, final = true) => app.changed(label, final);
  const mini = (symbol, title, onClick, testid, { disabled = false, on = null } = {}) => h('button', { type: 'button', className: `icon-btn${on ? ' on' : ''}`, title, disabled, ariaPressed: on == null ? undefined : String(on), dataset: testid ? { testid } : undefined, onClick: (e) => { e.stopPropagation(); onClick(e); } }, icon(symbol, 12));
  const tool = (id, props, { icon: symbol, title, testid } = {}) => mini(symbol ?? getOp(id).icon, title ?? nameOf(getOp(id)), () => app.op(id, props), testid ?? id.split('.')[1], { disabled: !app.canRun(id) });
  const strip = (...tools) => h('div', { className: 'tool-strip' }, tools);
  const none = () => ['', t('(none)', '(없음)')];
  /** Fields of a holder that may not be there yet: it is made when something in it is set. */
  const bound = (get, make, defaults) => {
    const read = (key) => get()?.[key] ?? defaults[key];
    const write = (key, value, label, final = true) => { make()[key] = value; changed(label, final); };
    return {
      read,
      num: (key, label, opts = {}) => row(label, numField({ value: read(key), step: 0.05, ...opts, testid: opts.testid ?? `bone-${key}`, onChange: (v, final) => write(key, v, label, final) })),
      chk: (key, label, testid = `bone-${key}`) => toggle({ value: Boolean(read(key)), label, testid, onChange: (v) => write(key, v, label) }),
      pick: (key, label, options, testid = `bone-${key}`) => row(label, select({ value: read(key) ?? '', options, testid, onChange: (v) => write(key, v, label) })),
      vec: (key, label, opts = {}) => [h('div', { className: 'note-line' }, label), vecField({ value: [...read(key)], step: 0.05, ...opts, testid: `bone-${key}`, onChange: (v, final) => write(key, v, label, final) })],
      /** A switch for each of a few axes, in one row. */
      axes: (key, label, names = AXES) => row(label, h('span', { className: 'axis-switches' }, names.map((n, k) => toggle({ value: Boolean(read(key)?.[k]), label: n, testid: `bone-${key}-${k}`, onChange: (v) => { const next = names.map((_, i) => Boolean(read(key)?.[i])); next[k] = v; write(key, next, label); } })))),
    };
  };
  const plain = (target, defaults) => bound(() => target, () => target, defaults);

  // ─────────────── the armature

  const displayPanel = (obj) => {
    const arm = obj.data;
    const f = plain(arm, { posePosition: 'POSE', displayType: 'OCTAHEDRAL', showNames: false, showAxes: false, axesPosition: 0, showShapes: true, showColors: true, relationLine: 'TAIL', useMirrorX: false, poseMirrorX: false, poseMirrorRelative: false, autoIK: false });
    return panel('d-arm', t('Skeleton', '골격'), [
      row(t('Pose Position', '포즈 상태'), h('span', { className: 'seg' }, [['POSE', t('Pose', '포즈')], ['REST', t('Rest', '기본')]].map(([id, name]) => button(name, () => { arm.posePosition = id; changed('Pose Position'); }, { className: f.read('posePosition') === id ? 'on' : '', testid: `pose-position-${id}` })))),
      f.pick('displayType', t('Display As', '표시 방식'), BONE_DISPLAYS.map((d) => [d, boneWord(d)]), 'arm-display'),
      f.chk('showNames', t('Names', '이름 표시'), 'arm-names'), f.chk('showShapes', t('Custom Shapes', '지정 모양 표시'), 'arm-shapes'), f.chk('showColors', t('Bone Colors', '본 색 표시'), 'arm-colors'),
      toggle({ value: Boolean(obj.inFront), label: t('In Front', '맨 앞에 표시'), testid: 'arm-front', onChange: (v) => { obj.inFront = v; changed('In Front'); } }),
      f.chk('showAxes', t('Axes', '축 표시'), 'arm-axes'), f.read('showAxes') ? f.num('axesPosition', t('Axes Position', '축 위치'), { min: 0, max: 1, testid: 'arm-axes-position' }) : null,
      f.pick('relationLine', t('Relation Lines From', '관계선 시작'), [['TAIL', t('Tail', '끝')], ['HEAD', t('Head', '머리')]], 'arm-relation'),
      f.chk('useMirrorX', t('X-Axis Mirror in Edit Mode', '편집 모드 X축 대칭'), 'arm-mirror-edit'), f.chk('poseMirrorX', t('X-Axis Mirror in Pose Mode', '포즈 모드 X축 대칭'), 'arm-mirror-pose'),
      f.read('poseMirrorX') ? f.chk('poseMirrorRelative', t('Relative Mirror', '차이를 남기는 대칭'), 'arm-mirror-relative') : null,
      f.chk('autoIK', t('Auto IK', '자동 IK'), 'arm-auto-ik'),
      f.read('autoIK') ? row(t('Auto IK Length', '자동 IK 길이'), numField({ value: app.doc.autoIKLength ?? 0, int: true, min: 0, max: 255, step: 1, testid: 'arm-auto-ik-length', title: t('0: the whole connected chain', '0: 이어진 체인 전체'), onChange: (v, final) => { app.doc.autoIKLength = v; changed('Auto IK Length', final); } })) : null,
    ], { icon: 'armature' });
  };

  /** A name in a list that a double click turns into a field. */
  const nameCell = (name, rename, testid) => h('span', { className: 'tree-name', title: t('Double-click to rename', '더블 클릭으로 이름 바꾸기'), dataset: { testid }, onDblclick: (e) => {
    const cell = e.currentTarget;
    const field = textField({ value: name, testid: `${testid}-field`, onChange: (v) => { const to = v.trim(); if (to && to !== name) rename(to); else app.invalidate(); } });
    cell.replaceChildren(field);
    field.focus();
    field.select();
  } }, name);

  const collectionPanel = (arm) => {
    const rows = collectionRows(arm);
    const working = ['EDIT', 'POSE'].includes(app.doc.mode);
    const act = arm.collections?.find((c) => c.name === arm.activeCollection);
    return panel('d-bone-collections', t('Bone Collections', '본 컬렉션'), [
      h('div', { className: 'slot-list bone-collections', dataset: { testid: 'bone-collections' } }, rows.map(({ c, depth, kids, index }) => h('div', { className: `tree-row${arm.activeCollection === c.name ? ' active' : ''}${collectionShown(arm, c) ? '' : ' dim'}`, style: { paddingLeft: `${depth * 12}px` }, dataset: { testid: `bone-collection-${index}` }, onClick: () => { arm.activeCollection = c.name; app.commitSelection(); } },
        h('span', { className: 'twist', onClick: (e) => { if (!kids) return; e.stopPropagation(); c.expanded = c.expanded === false; app.commitSelection(); } }, kids ? icon(c.expanded === false ? 'right' : 'down', 10) : null),
        icon('collection', 13), nameCell(c.name, (to) => { renameCollection(arm, c, to); changed('Rename Bone Collection'); }, `bone-collection-name-${index}`),
        mini(c.visible === false ? 'eye-off' : 'eye', t('Show its bones', '본 보이기'), () => { c.visible = c.visible === false; changed('Bone Collection Visibility'); }, `bone-collection-eye-${index}`),
        mini('bone-solo', t('Show only this one', '이것만 보이기'), () => { c.solo = !c.solo; changed('Solo Bone Collection'); }, `bone-collection-solo-${index}`, { on: Boolean(c.solo) })))),
      strip(tool('armature.collection_add'), tool('armature.collection_remove'), tool('armature.collection_move', { direction: 'UP' }, { icon: 'up', title: t('Move up', '위로'), testid: 'collection-up' }), tool('armature.collection_move', { direction: 'DOWN' }, { icon: 'down', title: t('Move down', '아래로'), testid: 'collection-down' }), tool('armature.collection_unsolo_all'), tool('armature.collection_show_all'), tool('armature.collection_remove_unused')),
      act ? row(t('Below', '상위'), select({ value: act.parent ?? '', options: [none(), ...collectionRows(arm, { all: true }).filter(({ c }) => !within(arm, c, act)).map(({ c, depth }) => [c.name, `${'  '.repeat(depth)}${c.name}`])], testid: 'bone-collection-parent', onChange: (v) => { act.parent = v || null; changed('Bone Collection Parent'); } })) : null,
      working && rows.length ? strip(...['assign', 'unassign', 'select', 'deselect'].map((x) => tool(`armature.collection_${x}`))) : null,
    ], { icon: 'collection', closed: !rows.length });
  };
  const within = (arm, c, root) => { for (let at = c, n = 0; at && n < 1000; at = arm.collections.find((x) => x.name === at.parent), n++) if (at === root) return true; return false; };

  const setPanel = (arm) => panel('d-selection-sets', t('Selection Sets', '선택 세트'), [
    h('div', { className: 'slot-list', dataset: { testid: 'selection-sets' } }, (arm.selectionSets ?? []).map((s, i) => h('div', { className: `tree-row${(arm.activeSet ?? 0) === i ? ' active' : ''}`, dataset: { testid: `selection-set-${i}` }, onClick: () => { arm.activeSet = i; app.commitSelection(); } },
      icon('selection-set', 13), nameCell(s.name, (to) => { s.name = to; changed('Rename Selection Set'); }, `selection-set-name-${i}`), h('span', { className: 'muted' }, String(s.bones.length)),
      mini('check', t('One of those to copy', '복사할 것에 넣기'), () => { s.selected = !s.selected; app.commitSelection(); }, `selection-set-on-${i}`, { on: Boolean(s.selected) })))),
    strip(...['add', 'remove'].map((x) => tool(`pose.selection_set_${x}`)), tool('pose.selection_set_move', { direction: 'UP' }, { icon: 'up', title: t('Move up', '위로'), testid: 'set-up' }), tool('pose.selection_set_move', { direction: 'DOWN' }, { icon: 'down', title: t('Move down', '아래로'), testid: 'set-down' }), ...['copy', 'paste', 'delete_all'].map((x) => tool(`pose.selection_set_${x}`))),
    strip(...['assign', 'unassign', 'select', 'deselect'].map((x) => tool(`pose.selection_set_${x}`))),
  ], { icon: 'selection-set', closed: !arm.selectionSets?.length });

  const order = (arm) => { const out = []; const walk = (parent, depth) => arm.bones.forEach((b, i) => { if ((b.parent ?? null) === parent && out.length < arm.bones.length) { out.push([i, depth]); walk(i, depth + 1); } }); walk(null, 0); return out; };
  const listPanel = (arm, shown) => panel('d-bones', t('Bones', '본'), [
    h('div', { className: 'slot-list', dataset: { testid: 'bone-list' } }, order(arm).map(([i, depth]) => h('div', { className: `tree-row${arm.bones[i].sel ? ' selected' : ''}${shown === i ? ' active' : ''}`, style: { paddingLeft: `${4 + Math.min(depth, 12) * 10}px` }, dataset: { testid: `bone-row-${i}` }, onClick: (e) => {
      if (['EDIT', 'POSE'].includes(app.doc.mode)) selectOnly(arm, app.doc.mode, [i], e.shiftKey || e.ctrlKey);
      arm.active = i;
      app.commitSelection();
    } }, icon('bone', 12), nameCell(arm.bones[i].name, (to) => { renameBones(app.doc, arm, new Map([[i, to]])); changed('Rename Bone'); }, `bone-name-${i}`)))),
    button(t('Add Bone', '본 추가'), () => app.op('armature.bone_add'), { icon: 'add', className: 'block', testid: 'add-bone' }),
    button(t('Key All Bones', '모든 본 키'), () => app.op('pose.keyframe_insert', { bone: -1 }), { className: 'block', icon: 'keyframe', testid: 'bones-key-all' }),
    button(t('Clear Pose', '포즈 지우기'), () => app.op('pose.transforms_clear'), { className: 'block', icon: 'clear', testid: 'bones-clear' }),
  ], { icon: 'bone' });

  // ─────────────── one bone

  /** Where a bone is: its joints in Edit Mode, its pose elsewhere. */
  const placeRows = (arm, i) => {
    const b = arm.bones[i];
    if (app.doc.mode === 'EDIT') {
      const move = (end) => (v, final) => { syncJoints(arm); moveJoints(arm, new Map([[end === 'head' && b.connected && b.parent != null ? `${b.parent}:tail` : `${i}:${end}`, [...v]]])); changed('Move', final); };
      const f = plain(b, {});
      const way = boneLength(b) || 1;
      return [
        ...['head', 'tail'].flatMap((end) => [h('div', { className: 'note-line' }, end === 'head' ? t('Head', '머리') : t('Tail', '끝')), vecField({ value: [...b[end]], step: 0.1, testid: `bone-${end}`, onChange: move(end) })]),
        f.num('roll', t('Roll', '롤'), { step: 5, suffix: '°' }),
        row(t('Length', '길이'), numField({ value: boneLength(b), step: 0.1, min: 0.0001, testid: 'bone-length', onChange: (v, final) => move('tail')(b.head.map((x, k) => x + ((b.tail[k] - x) * v) / way), final) })),
      ];
    }
    const key = rotationKey(b);
    const f = plain(b.pose, { [key]: restTurn(key), scale: [1, 1, 1], location: [0, 0, 0] });
    const four = key !== 'rotation';
    return [
      ...f.vec('location', t('Location', '위치')), row(t('Rotation Mode', '회전 모드'), select({ value: b.rotationMode ?? 'ZYX', options: ROTATION_MODES.map((m) => [m, boneWord(m)]), testid: 'bone-rotation-mode', onChange: (v) => { setRotationMode(b, v); changed('Rotation Mode'); } })),
      ...f.vec(key, t('Rotation', '회전'), four ? { step: key === 'quaternion' ? 0.01 : 1, labels: ['W', 'X', 'Y', 'Z'] } : { step: 5 }), ...f.vec('scale', t('Scale', '크기')),
    ];
  };
  const lockPanel = (b) => {
    const f = plain(b, { lockLocation: [], lockRotation: [], lockScale: [], lockRotationW: false, lockRotations4d: false });
    return panel('bone-locks', t('Transform Locks', '트랜스폼 잠금'), [
      f.axes('lockLocation', t('Location', '위치')), f.axes('lockRotation', t('Rotation', '회전')), f.axes('lockScale', t('Scale', '크기')),
      ...(rotationKey(b) === 'rotation' ? [] : [f.chk('lockRotations4d', t('Lock All Four', '네 값 따로 잠금')), f.read('lockRotations4d') ? f.chk('lockRotationW', t('Lock W', 'W 잠금')) : null]),
    ], { closed: true, icon: 'lock' });
  };
  const relationPanel = (arm, i) => {
    const b = arm.bones[i];
    const f = plain(b, { inheritRotation: true, inheritScale: 'FULL', localLocation: true, relativeParent: false });
    const editing = app.doc.mode === 'EDIT';
    const below = (k) => { for (let at = k, n = 0; at != null && n < 1000; at = arm.bones[at].parent, n++) if (at === i) return true; return false; };
    const parentTo = (to, connected) => {
      settleRolls(arm);
      b.parent = to;
      b.connected = connected;
      if (connected) moveJoints(arm, new Map([[`${to}:tail`, [...arm.bones[to].tail]]]));
      syncJoints(arm);
      changed('Parent');
    };
    return panel('bone-relations', t('Relations', '관계'), [
      editing ? row(t('Parent', '부모'), select({ value: b.parent == null ? '' : String(b.parent), options: [none(), ...arm.bones.flatMap((x, k) => (below(k) ? [] : [[String(k), x.name]]))], testid: 'bone-parent', onChange: (v) => parentTo(v === '' ? null : Number(v), false) }))
        : row(t('Parent', '부모'), h('span', { className: 'muted', title: t('Changed in Edit Mode', '편집 모드에서 바꿉니다') }, arm.bones[b.parent]?.name ?? t('(none)', '(없음)'))),
      editing && b.parent != null ? toggle({ value: Boolean(b.connected), label: t('Connected', '이어짐'), testid: 'bone-connected', onChange: (v) => { if (v) { b.head = [...arm.bones[b.parent].tail]; } parentTo(b.parent, v); } }) : null,
      f.chk('localLocation', t('Local Location', '로컬 위치')), f.chk('inheritRotation', t('Inherit Rotation', '회전 물려받기')), f.pick('inheritScale', t('Inherit Scale', '크기 물려받기'), INHERIT_SCALES.map((s) => [s, boneWord(s)])),
      f.chk('relativeParent', t('Relative Parenting', '상대 부모 관계')),
      arm.collections?.length ? h('div', { className: 'note-line' }, t('Bone Collections', '본 컬렉션')) : null,
      ...(arm.collections ?? []).map((c, k) => toggle({ value: Boolean(b.collections?.includes(c.name)), label: c.name, testid: `bone-in-collection-${k}`, onChange: (v) => { if (!v) { app.op('armature.collection_unassign_named', { name: c.name, bone_name: b.name }); return; } b.collections = [...(b.collections ?? []), c.name]; changed('Bone Collection'); } })),
    ], { closed: true, icon: 'parent' });
  };
  const bendyPanel = (arm, i) => {
    const b = arm.bones[i];
    const editing = app.doc.mode === 'EDIT';
    const f = bound(() => b.bbone, () => (b.bbone ??= structuredClone(BBONE_DEFAULTS)), BBONE_DEFAULTS);
    const bones = [none(), ...arm.bones.filter((x) => x !== b).map((x) => [x.name, x.name])];
    /** Curves and sizes are the rest shape's in Edit Mode; elsewhere a pose adds to them. */
    const shape = (name, label, opts) => {
      if (editing) return f.num(name, label, opts);
      const key = `bbone${name[0].toUpperCase()}${name.slice(1)}`;
      return row(label, numField({ value: b.pose[key] ?? 0, step: 0.05, ...opts, testid: `bone-${key}`, onChange: (v, final) => { b.pose[key] = v; changed(label, final); } }));
    };
    const size = (name, label) => {
      if (editing) return f.vec(name, label, { min: 0 });
      const key = `bbone${name[0].toUpperCase()}${name.slice(1)}`;
      return [h('div', { className: 'note-line' }, label), vecField({ value: [...(b.pose[key] ?? [1, 1, 1])], step: 0.05, min: 0, testid: `bone-${key}`, onChange: (v, final) => { b.pose[key] = v; changed(label, final); } })];
    };
    const handle = (end, name) => {
      const type = f.read(`handle${end}`);
      return [
        f.pick(`handle${end}`, `${name} ${t('Handle', '핸들')}`, HANDLE_TYPES.map((x) => [x, boneWord(x)])),
        type === 'AUTO' ? null : f.pick(`bone${end}`, t('Handle Bone', '핸들 본'), bones), type === 'AUTO' ? null : f.axes(`scaleHandle${end}`, t('Follow its Scale', '그 크기 따르기')), type === 'AUTO' ? null : f.chk(`easeHandle${end}`, t('Its Length Eases', '그 길이로 완만하게')),
      ];
    };
    const many = f.read('segments') > 1;
    return panel('bone-bendy', t('Bendy Bones', '휘는 본'), [
      f.num('segments', t('Segments', '마디 수'), { int: true, step: 1, min: 1, max: 32 }), f.num('x', t('Display Size X', '표시 크기 X'), { min: 0, max: 1000, step: 0.01, testid: 'bone-bbone-x' }), f.num('z', t('Display Size Z', '표시 크기 Z'), { min: 0, max: 1000, step: 0.01, testid: 'bone-bbone-z' }),
      ...(many ? [
        f.pick('mapping', t('Vertex Mapping', '꼭짓점 매핑'), [['STRAIGHT', t('Straight', '곧게')], ['CURVED', t('Curved', '휘게')]]),
        ...['curveInX', 'curveInZ', 'curveOutX', 'curveOutZ'].map((k) => shape(k, { curveInX: t('Curve In X', '시작 휨 X'), curveInZ: t('Curve In Z', '시작 휨 Z'), curveOutX: t('Curve Out X', '끝 휨 X'), curveOutZ: t('Curve Out Z', '끝 휨 Z') }[k], { step: 0.05 })),
        shape('rollIn', t('Roll In', '시작 롤'), { step: 5, suffix: '°' }), shape('rollOut', t('Roll Out', '끝 롤'), { step: 5, suffix: '°' }), f.chk('endRollIn', t('Inherit End Roll', '앞 본의 끝 롤 물려받기')),
        ...size('scaleIn', t('Scale In', '시작 크기')), ...size('scaleOut', t('Scale Out', '끝 크기')), shape('easeIn', t('Ease In', '시작 완만함'), { min: -5, max: 5 }), shape('easeOut', t('Ease Out', '끝 완만함'), { min: -5, max: 5 }), f.chk('scaleEasing', t('Scale Easing', '크기로 완만하게')),
        ...handle('In', t('Start', '시작')), ...handle('Out', t('End', '끝')),
      ] : []),
    ], { closed: !many, icon: 'bone-bbone' });
  };
  const deformPanel = (arm, b) => {
    const f = plain(b, { deform: true });
    const e = bound(() => b.envelope, () => (b.envelope ??= { ...ENVELOPE }), ENVELOPE);
    return panel('bone-deform', t('Deform', '변형'), [
      f.chk('deform', t('Deforms Meshes', '메시를 변형함')),
      ...(f.read('deform') ? [
        e.num('distance', t('Envelope Distance', '엔벨로프 거리'), { min: 0, max: 1000 }), e.num('weight', t('Envelope Weight', '엔벨로프 가중치'), { min: 0, max: 1000 }), e.chk('multiply', t('Multiply Vertex Groups', '꼭짓점 그룹에 곱하기')),
      ] : []),
      e.num('head', t('Head Radius', '머리 반지름'), { min: 0, step: 0.01 }), e.num('tail', t('Tail Radius', '끝 반지름'), { min: 0, step: 0.01 }),
    ], { closed: true, icon: 'mod-armature' });
  };
  const colorRows = (b, key, label) => {
    const c = b[key];
    const custom = { ...CUSTOM_COLOR, ...c?.custom };
    return [
      row(label, select({ value: c?.palette ?? 'DEFAULT', options: PALETTES.map((p) => [p, paletteName(p)]), testid: `bone-${key}`, onChange: (v) => { if (v === 'DEFAULT') delete b[key]; else b[key] = { palette: v, ...(v === 'CUSTOM' ? { custom } : {}) }; changed(label); } })),
      c?.palette && BONE_PALETTES[c.palette] ? h('div', { className: 'bone-swatches' }, BONE_PALETTES[c.palette].map((x) => h('i', { style: { background: `rgb(${x.map((v) => Math.round(255 * v ** (1 / 2.2))).join(',')})` } }))) : null,
      ...(c?.palette === 'CUSTOM' ? [['normal', t('Regular', '보통')], ['select', t('Selected', '선택됨')], ['active', t('Active', '활성')]].map(([k, name]) => row(name, colorField({ value: custom[k], testid: `bone-${key}-${k}`, onChange: (v, final) => { c.custom = { ...custom, [k]: v }; changed(label, final); } }))) : []),
    ];
  };
  const viewPanel = (arm, b) => {
    const f = plain(b, { displayType: 'ARMATURE_DEFINED', showWire: false, hideSelect: false });
    const hide = app.doc.mode === 'EDIT' ? 'hideEdit' : 'hide';
    const s = bound(() => b.shape, () => b.shape, { scale: [1, 1, 1], translation: [0, 0, 0], rotation: [0, 0, 0], useBoneSize: true, override: '', wireWidth: 1 });
    const shapes = app.doc.objects.filter((o) => ['MESH', 'CURVE', 'SURFACE', 'TEXT', 'META'].includes(o.type));
    return panel('bone-view', t('Viewport Display', '뷰포트 표시'), [
      toggle({ value: Boolean(b[hide]), label: t('Hide', '숨기기'), testid: 'bone-hide', onChange: (v) => { b[hide] = v; changed('Hide'); } }), f.chk('hideSelect', t('Not Selectable', '선택 못 하게')),
      f.pick('displayType', t('Display As', '표시 방식'), ['ARMATURE_DEFINED', ...BONE_DISPLAYS].map((d) => [d, boneWord(d)])), f.chk('showWire', t('Wireframe', '와이어프레임')),
      ...colorRows(b, 'color', t('Bone Color', '본 색')), ...colorRows(b, 'poseColor', t('Pose Bone Color', '포즈 본 색')),
      row(t('Custom Shape', '지정 모양'), select({ value: b.shape?.object ?? '', options: [none(), ...shapes.map((o) => [o.id, o.name])], testid: 'bone-shape', onChange: (v) => { if (v) b.shape = { useBoneSize: true, scale: [1, 1, 1], translation: [0, 0, 0], rotation: [0, 0, 0], ...b.shape, object: v }; else delete b.shape; changed('Custom Shape'); } })),
      ...(b.shape ? [...s.vec('scale', t('Shape Scale', '모양 크기')), ...s.vec('translation', t('Shape Translation', '모양 위치')), ...s.vec('rotation', t('Shape Rotation', '모양 회전'), { step: 5 }), s.chk('useBoneSize', t('Scale to Bone Length', '본 길이에 맞추기')), s.pick('override', t('At Bone', '놓일 본'), [none(), ...arm.bones.filter((x) => x !== b).map((x) => [x.name, x.name])]), s.num('wireWidth', t('Wire Width', '선 굵기'), { min: 1, max: 16, step: 1 })] : []),
    ], { closed: true, icon: 'eye' });
  };
  const jointPanel = (b) => {
    const j = { ...IK_JOINT, ...b.ikJoint };
    const set = (key, k, v, label, final = true) => { b.ikJoint ??= structuredClone(IK_JOINT); const now = [...(b.ikJoint[key] ?? IK_JOINT[key])]; now[k] = v; b.ikJoint[key] = now; changed(label, final); };
    return panel('bone-ik-joint', t('Inverse Kinematics Joint', '역운동학 관절'), [
      row(t('Lock', '잠금'), h('span', { className: 'axis-switches' }, AXES.map((n, k) => toggle({ value: Boolean(j.lock[k]), label: n, testid: `ik-lock-${k}`, onChange: (v) => set('lock', k, v, 'IK Lock') })))),
      row(t('Limit', '제한'), h('span', { className: 'axis-switches' }, AXES.map((n, k) => toggle({ value: Boolean(j.limit[k]), label: n, testid: `ik-limit-${k}`, onChange: (v) => set('limit', k, v, 'IK Limit') })))),
      ...AXES.flatMap((n, k) => (j.limit[k] ? [
        row(`${t('Min', '최소')} ${n}`, numField({ value: j.min[k], min: -180, max: 0, step: 5, suffix: '°', testid: `ik-min-${k}`, onChange: (v, final) => set('min', k, v, 'IK Min', final) })),
        row(`${t('Max', '최대')} ${n}`, numField({ value: j.max[k], min: 0, max: 180, step: 5, suffix: '°', testid: `ik-max-${k}`, onChange: (v, final) => set('max', k, v, 'IK Max', final) })),
      ] : [])),
      ...AXES.map((n, k) => row(`${t('Stiffness', '뻣뻣함')} ${n}`, numField({ value: j.stiffness[k], min: 0, max: 0.99, step: 0.05, testid: `ik-stiffness-${k}`, onChange: (v, final) => set('stiffness', k, v, 'IK Stiffness', final) }))),
      row(t('Stretch', '늘어남'), numField({ value: j.stretch, min: 0, max: 1, step: 0.05, testid: 'ik-stretch', onChange: (v, final) => { b.ikJoint ??= structuredClone(IK_JOINT); b.ikJoint.stretch = v; changed('IK Stretch', final); } })),
    ], { closed: true, icon: 'lock' });
  };
  const ikPanel = (arm, i) => {
    const b = arm.bones[i];
    const list = iksOf(b);
    const more = button(list.length ? t('Add Another IK', 'IK 하나 더 추가') : t('Add IK', 'IK 추가'), () => app.op('pose.ik_add', { bone: i, chain: Math.min(2, i + 1) }), { className: 'block', icon: 'add', testid: `ik-add-${i}` });
    return list.length ? h('div', null, ...list.map((_, k) => oneIK(arm, i, list, k)), more) : more;
  };
  /** One of a bone's IK constraints. Of several, the first that is on and has a target works. */
  const oneIK = (arm, i, list, k) => {
    const b = arm.bones[i];
    const ik = list[k];
    const id = k ? `${i}-${k}` : `${i}`;
    const f = plain(ik, { ...IK_SETTINGS, full: false, enabled: true });
    const full = Boolean(ik.full);
    const waits = full && list.length > 1 && workingIK(b) !== ik;
    const aim = (key, boneKey, label, label2) => {
      const at = app.doc.objects.find((o) => o.id === ik[key]);
      return [
        row(label, select({ value: ik[key] ?? '', options: [none(), ...app.doc.objects.map((o) => [o.id, o.name])], testid: `ik-${key}-${id}`, onChange: (v) => { ik[key] = v || null; if (!v) ik[boneKey] = ''; changed(label); } })),
        at?.type === 'ARMATURE' ? f.pick(boneKey, label2, [none(), ...at.data.bones.filter((x) => x !== b).map((x) => [x.name, x.name])], `ik-${boneKey}-${id}`) : null,
      ];
    };
    return panel(`bone-ik-${id}`, `${t('Inverse Kinematics', '역운동학')}${list.length > 1 ? ` ${k + 1}` : ''}`, [
      f.chk('enabled', t('Enabled', '사용')), waits ? h('div', { className: 'note-line' }, t('Only the first one that is on and has a target works.', '켜져 있고 목표가 있는 첫 번째만 작동합니다.')) : null,
      ...aim('target', 'subtarget', t('Target', '목표'), t('Target Bone', '목표 본')), ...aim('pole', 'poleSubtarget', t('Pole', '폴'), t('Pole Bone', '폴 본')), ik.pole ? f.num('poleAngle', t('Pole Angle', '폴 각도'), { step: 5, suffix: '°', testid: `ik-angle-${id}` }) : null,
      f.num('chain', t('Chain Length', '체인 길이'), { int: true, step: 1, min: full ? 0 : 1, max: 255, testid: `ik-chain-${id}` }), f.num('iterations', t('Iterations', '반복 횟수'), { int: true, step: 10, min: 0, max: 10000, testid: `ik-iterations-${id}` }),
      ...(full ? [
        f.chk('useTail', t('Use Tail', '끝 포함')), f.chk('useStretch', t('Stretch', '늘이기')), f.chk('useLocation', t('Weight Position', '위치 따르기')), f.read('useLocation') ? f.num('weight', t('Position Weight', '위치 비중'), { min: 0.01, max: 1 }) : null,
        f.chk('useRotation', t('Rotation', '회전 따르기')), f.read('useRotation') ? f.num('orientWeight', t('Rotation Weight', '회전 비중'), { min: 0.01, max: 1 }) : null,
      ] : [button(t('Use All IK Settings', 'IK 설정 모두 쓰기'), () => { setIKs(b, list.map((x) => (x === ik ? { ...structuredClone(IK_SETTINGS), ...ik, full: true } : x))); changed('IK Settings'); }, { className: 'block', testid: `ik-full-${id}` })]),
      f.num('influence', t('Influence', '영향'), { min: 0, max: 1, testid: `ik-influence-${id}` }),
      button(t('Remove IK', 'IK 제거'), () => app.op('pose.ik_clear', { bone: i, index: k }), { className: 'block', icon: 'remove', testid: `ik-remove-${id}` }),
    ], { icon: 'constraint' });
  };

  /** The bone the panels are about: the active one, or the first. */
  const shownBone = (arm) => Math.max(0, activeBone(arm));
  /** Everything of an armature's data tab. `constraints(b, i)`: the rows of a bone's constraints. */
  const dataPanels = (obj, constraints) => {
    const arm = obj.data;
    const i = shownBone(arm);
    const b = arm.bones[i];
    return [
      displayPanel(obj), collectionPanel(arm), app.doc.mode === 'POSE' || arm.selectionSets?.length ? setPanel(arm) : null, listPanel(arm, i),
      ...(b ? [
        panel('bone-active', b.name, [
          row(t('Name', '이름'), textField({ value: b.name, testid: 'bone-name', onChange: (v) => { const to = v.trim(); if (to && to !== b.name) { renameBones(app.doc, arm, new Map([[i, to]])); changed('Rename Bone'); } } })),
          ...placeRows(arm, i),
          button(t('Key Pose', '포즈 키'), () => app.op('pose.keyframe_insert', { bone: i }), { className: 'block', icon: 'keyframe', testid: `bone-key-${i}` }),
          button(t('Calculate Bone Path', '본 경로 계산'), () => app.op('pose.paths_calculate', { bone: i, start: app.doc.frameStart, end: app.doc.frameEnd }), { className: 'block', icon: 'curve', testid: `bone-path-${i}` }),
        ], { icon: 'bone' }),
        lockPanel(b), relationPanel(arm, i), bendyPanel(arm, i), deformPanel(arm, b), viewPanel(arm, b), jointPanel(b),
        panel('bone-constraints', t('Bone Constraints', '본 컨스트레인트'), [ikPanel(arm, i), ...constraints(b, i)], { icon: 'constraint' }),
      ] : []),
    ];
  };
  /** The active bone's place, for the side panel of a 3D view; null when no bones are being worked on. */
  const sidebar = (obj) => {
    if (obj?.type !== 'ARMATURE' || !['EDIT', 'POSE'].includes(app.doc.mode)) return null;
    const i = activeBone(obj.data, app.doc.mode);
    const b = obj.data.bones[i];
    return [
      panel('view-bone', b ? b.name : t('Bone', '본'), b ? placeRows(obj.data, i) : [h('div', { className: 'note-line' }, t('No active bone', '활성 본이 없습니다'))], { icon: 'bone' }),
      ...(b ? [app.doc.mode === 'POSE' ? lockPanel(b) : null, bendyPanel(obj.data, i)] : []), collectionPanel(obj.data), app.doc.mode === 'POSE' ? setPanel(obj.data) : null,
    ].filter(Boolean);
  };
  return { dataPanels, sidebar };
}
