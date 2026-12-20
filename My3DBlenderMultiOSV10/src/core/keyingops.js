// Operators that give properties keys and take them away: on the selection, through keying sets, on one property (as a right click on it means), and the drivers of one.
import { INTERPOLATIONS, KEY_TYPES, getPath, hasSelectedKeys, setInterp } from './anim.js';
import { refOf, targetOf } from './animchannels.js';
import { dropCurve, hidden } from './animops.js';
import { activeObject, selectedObjects, setFrame } from './doc.js';
import { CHANNEL_SETS, KEYING_SETS, addToSet, inPose, isKeyed, keyProperty, keySet, newSet, ownSet, partsOf, pathsOfSet, pickedBones, splitPath, unkey, withSiblings } from './keying.js';
import { bool, choice, int, text } from './opprops.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
let driverClip = null;
/** The driver last copied. */
export const copiedDriver = () => (driverClip ? clone(driverClip) : null);
export const driverClipboard = (d) => { driverClip = clone(d); };

/** The property meant: the one named, or the one under the pointer. */
export function propertyOf(ctx, p = {}) {
  const at = p.path ? { ref: p.ref, path: p.path } : ctx.hoverProperty;
  if (!at) return null;
  const target = targetOf(ctx.doc, at.ref);
  return target && withSiblings(target, at.path, false).length ? { target, path: at.path } : target && partsOf(target, at.path).length ? { target, path: partsOf(target, at.path)[0] } : null;
}
/** A driver sits on the object, one of its data on a path that goes through it; a material's, the world's and the scene's on themselves. */
export function driverHome(doc, target, path) {
  const owner = doc.objects.find((o) => o.data === target);
  return owner ? { home: owner, path: `data.${path}` } : { home: target, path };
}

export function registerKeyingOps(register) {
  const done = (n) => (n ? undefined : 'CANCELLED');
  const quiet = { undo: false };
  const refresh = (ctx) => { setFrame(ctx.doc, ctx.doc.frame); };
  const some = ({ doc }) => inPose(doc) || (doc.mode === 'OBJECT' && doc.selected.length > 0);
  const op = (id, en, ko, icon, poll, exec, props = [], more = {}) => register({ id: `anim.${id}`, en, ko, icon, poll, props, exec, ...more });
  const INTERP = choice('interp', 'Interpolation', '보간', 'BEZIER', INTERPOLATIONS);
  const TYPE = choice('key_type', 'Keyframe Type', '키프레임 종류', 'KEYFRAME', KEY_TYPES);

  // ─────────────── the selection
  // DEFAULT is the active keying set, or location, rotation and scale without one.
  op('keyframe_insert', 'Insert Keyframe', '키프레임 삽입', 'keyframe', some, (ctx, p) => {
    const set = CHANNEL_SETS[p.type] ?? (KEYING_SETS[ctx.doc.activeKeyingSet] || ownSet(ctx.doc) ? ctx.doc.activeKeyingSet : 'LocRotScale');
    return done(keySet(ctx.doc, set, { interp: p.interp, type: p.key_type }));
  }, [choice('type', 'Channels', '채널', 'DEFAULT', ['DEFAULT', ...Object.keys(CHANNEL_SETS)]), INTERP, TYPE], { key: 'I' });
  op('keyframe_insert_path', 'Insert Keyframe on Property', '속성에 키프레임 삽입', 'keyframe', (ctx) => Boolean(activeObject(ctx.doc)), (ctx, p) => {
    const obj = activeObject(ctx.doc);
    return done(partsOf(obj, p.path).filter((path) => keyProperty(ctx.doc, obj, path)).length);
  }, [text('path', 'Path', '경로', 'location.0')]);
  register({ id: 'pose.keyframe_insert', en: 'Insert Pose Keyframe', ko: '포즈 키프레임 삽입', icon: 'keyframe', poll: (ctx) => activeObject(ctx.doc)?.type === 'ARMATURE', props: [int('bone', 'Bone (-1: all)', '본 (-1: 전체)', -1, -1), choice('type', 'Channels', '채널', 'LocRotScale', Object.keys(CHANNEL_SETS)), INTERP],
    exec: ({ doc }, p) => {
      const { data } = activeObject(doc);
      const names = { Location: ['location'], Rotation: ['rotation'], Scale: ['scale'] }[p.type] ?? ['location', 'rotation', 'scale'];
      let n = 0;
      for (const i of p.bone >= 0 ? [p.bone] : data.bones.keys()) if (data.bones[i]) for (const name of names) for (const path of partsOf(data, `bones.${i}.pose.${name}`)) if (keyProperty(doc, data, path, { interp: p.interp })) n++;
      return done(n);
    } });
  /** Everything keyed on the selection: the objects' own curves, or in pose mode the bones'. */
  const selection = ({ doc }) => {
    if (!inPose(doc)) return selectedObjects(doc).flatMap((o) => Object.keys(o.anim?.fcurves ?? {}).map((path) => ({ target: o, path })));
    const obj = activeObject(doc);
    const picked = new Set(pickedBones(obj));
    return [[obj.data, /^bones\.(\d+)\.pose\./], [obj, /^data\.bones\.(\d+)\.pose\./]].flatMap(([target, re]) => Object.keys(target.anim?.fcurves ?? {}).filter((path) => { const m = re.exec(path); return m && picked.has(Number(m[1])); }).map((path) => ({ target, path })));
  };
  const deleteHere = (ctx) => done(unkey(ctx.doc, selection(ctx)));
  op('keyframe_delete', 'Delete Keyframes', '키프레임 삭제', 'delete', some, (ctx) => {
    const { doc } = ctx;
    return doc.activeKeyingSet && (ownSet(doc) || KEYING_SETS[doc.activeKeyingSet]) ? done(unkey(doc, pathsOfSet(doc, ''))) : deleteHere(ctx);
  }, [], { key: 'Alt+I' });
  op('keyframe_delete_v3d', 'Delete Keyframe', '이 프레임의 키 삭제', 'delete', some, deleteHere, [hidden('confirm', true)]);
  const clearAll = (ctx) => { const list = selection(ctx); for (const { target, path } of list) dropCurve(target.anim, path); if (!inPose(ctx.doc)) for (const o of selectedObjects(ctx.doc)) if (o.anim) { o.anim.fcurves = {}; delete o.anim.action; delete o.anim.slot; } return done(list.length); };
  op('keyframe_clear', 'Clear Keyframes', '키프레임 모두 지우기', 'reset', some, (ctx) => { clearAll(ctx); });
  op('keyframe_clear_v3d', 'Remove Animation', '애니메이션 제거', 'reset', some, clearAll, [hidden('confirm', true)]);
  op('interpolation_set', 'Set Interpolation', '보간 설정', 'curve', (ctx) => ctx.doc.mode === 'OBJECT' && ctx.doc.selected.length > 0, (ctx, p) => {
    // The selected keys, or all of them when none is selected.
    const objects = selectedObjects(ctx.doc);
    const onlySelected = objects.some((o) => hasSelectedKeys(o));
    for (const obj of objects) for (const keys of Object.values(obj.anim?.fcurves ?? {})) for (const k of keys) if (!onlySelected || k.sel) { setInterp(k, p.type); k.easing = p.easing; }
  }, [choice('type', 'Type', '종류', 'LINEAR', INTERPOLATIONS), choice('easing', 'Easing', '가감속', 'IN', ['IN', 'OUT', 'IN_OUT'])], { key: 'T' });

  // ─────────────── through a keying set
  const known = (doc, name) => Boolean(KEYING_SETS[name] || ownSet(doc, name));
  const named = (ctx, type) => (['', 'DEFAULT', '__ACTIVE__', null].includes(type) ? ctx.doc.activeKeyingSet || 'LocRotScale' : type);
  const by = (act) => (ctx, p) => { const name = named(ctx, p.type); return known(ctx.doc, name) ? done(act(ctx.doc, name)) : 'CANCELLED'; };
  const SET = text('type', 'Keying Set', '키잉 세트', '');
  op('keyframe_insert_by_name', 'Insert Keyframe (by Name)', '키잉 세트로 키 삽입', 'keyframe', () => true, by((doc, name) => keySet(doc, name)), [SET]);
  op('keyframe_insert_menu', 'Insert Keyframe with Keying Set', '키잉 세트로 키프레임 삽입', 'keyframe', () => true, (ctx, p) => {
    // With no set to go by, the choice is the user's.
    if (ctx.askKeyingSet && (p.always_prompt || (p.type === 'DEFAULT' && !ctx.doc.activeKeyingSet))) { ctx.askKeyingSet(); return 'CANCELLED'; }
    return by((doc, name) => keySet(doc, name))(ctx, p);
  }, [text('type', 'Keying Set', '키잉 세트', 'DEFAULT'), hidden('always_prompt', false)]);
  op('keyframe_delete_by_name', 'Delete Keying Set Keyframe (by Name)', '키잉 세트로 키 삭제', 'delete', () => true, by((doc, name) => unkey(doc, pathsOfSet(doc, name))), [SET]);

  op('keying_set_add', 'Add Empty Keying Set', '빈 키잉 세트 추가', 'add', () => true, (ctx) => { newSet(ctx.doc); });
  const own = (ctx) => Boolean(ownSet(ctx.doc));
  op('keying_set_remove', 'Remove Active Keying Set', '활성 키잉 세트 제거', 'remove', own, ({ doc }) => {
    const at = doc.keyingSets.indexOf(ownSet(doc));
    doc.keyingSets.splice(at, 1);
    doc.activeKeyingSet = doc.keyingSets[Math.max(0, at - 1)]?.id ?? '';
  });
  op('keying_set_active_set', 'Set Active Keying Set', '활성 키잉 세트 지정', 'check', () => true, ({ doc }, p) => {
    if (p.type && p.type !== 'DEFAULT' && !known(doc, p.type)) return 'CANCELLED';
    doc.activeKeyingSet = !p.type || p.type === 'DEFAULT' ? '' : ownSet(doc, p.type)?.id ?? p.type;
    return undefined;
  }, [text('type', 'Keying Set', '키잉 세트', '')]);
  op('keying_set_path_add', 'Add Empty Keying Set Path', '키잉 세트에 빈 경로 추가', 'add', own, ({ doc }) => { const s = ownSet(doc); s.paths.push({ ref: null, path: '', index: 0, whole: true, group: 'KEYINGSET', groupName: '' }); s.active = s.paths.length - 1; });
  op('keying_set_path_remove', 'Remove Active Keying Set Path', '키잉 세트의 활성 경로 제거', 'remove', (ctx) => ownSet(ctx.doc)?.paths.length > 0, ({ doc }) => {
    const s = ownSet(doc);
    const at = Math.max(0, Math.min(s.paths.length - 1, s.active ?? s.paths.length - 1));
    s.paths.splice(at, 1);
    s.active = Math.min(at, s.paths.length - 1);
  });

  // ─────────────── one property
  const WHERE = [hidden('ref'), hidden('path')];
  const ALL = bool('all', 'All', '모든 성분', true);
  const here = (ctx) => Boolean(ctx.hoverProperty || activeObject(ctx.doc));
  const button = (id, en, ko, icon, exec, props = [], more = {}) => op(id, en, ko, icon, here, (ctx, p) => { const at = propertyOf(ctx, p); return at ? exec(ctx, p, at, withSiblings(at.target, at.path, p.all)) : 'CANCELLED'; }, [...props, ...WHERE], more);
  button('keyframe_insert_button', 'Insert Keyframe on Property', '이 속성에 키 삽입', 'keyframe', (ctx, p, { target }, paths) => done(paths.filter((path) => keyProperty(ctx.doc, target, path)).length), [ALL]);
  button('keyframe_delete_button', 'Delete Keyframe of Property', '이 속성의 키 삭제', 'delete', (ctx, p, { target }, paths) => done(unkey(ctx.doc, paths.map((path) => ({ target, path })))), [ALL]);
  button('keyframe_clear_button', 'Clear Keyframes of Property', '이 속성의 키 모두 지우기', 'reset', (ctx, p, { target }, paths) => { const list = paths.filter((path) => target.anim?.fcurves?.[path]); for (const path of list) dropCurve(target.anim, path); return done(list.length); }, [ALL]);
  button('keyingset_button_add', 'Add to Keying Set', '키잉 세트에 넣기', 'add', ({ doc }, p, { target, path }) => {
    // A built-in set cannot be added to: a new one is begun.
    const s = ownSet(doc) ?? newSet(doc, 'ButtonKeyingSet');
    return done(addToSet(doc, s, target, path, p.all));
  }, [ALL]);
  button('keyingset_button_remove', 'Remove from Keying Set', '키잉 세트에서 빼기', 'remove', ({ doc }, p, { target, path }) => {
    const s = ownSet(doc);
    const [ref, [stem, index]] = [refOf(doc, target), splitPath(target, path)];
    const at = s ? s.paths.findIndex((x) => x.ref === ref && x.path === stem && (x.whole !== false || index < 0 || x.index === index)) : -1;
    if (at < 0) return 'CANCELLED';
    s.paths.splice(at, 1);
    s.active = Math.min(s.active ?? 0, s.paths.length - 1);
    return undefined;
  });

  const driverOf = (doc, target, path) => { const h = driverHome(doc, target, path); return { ...h, index: (h.home.drivers ?? []).findIndex((d) => d.path === h.path) }; };
  const putDriver = (doc, target, path, driver) => { const { home, path: at, index } = driverOf(doc, target, path); const d = { ...clone(driver), path: at }; delete d._error; if (index >= 0) home.drivers[index] = d; else (home.drivers ??= []).push(d); return d; };
  button('driver_button_add', 'Add Driver', '드라이버 추가', 'link', (ctx, p, { target }, paths) => {
    // It begins as what the property is now.
    for (const path of paths) if (driverOf(ctx.doc, target, path).index < 0) putDriver(ctx.doc, target, path, { type: 'SCRIPTED', expression: String(Math.round(Number(getPath(target, path)) * 1e4) / 1e4), variables: [] });
    refresh(ctx);
    ctx.editDriver?.(driverOf(ctx.doc, target, paths[0]));
  }, [bool('all', 'All', '모든 성분')]);
  button('driver_button_edit', 'Edit Driver', '드라이버 편집', 'pencil', (ctx, p, { target, path }) => {
    const at = driverOf(ctx.doc, target, path);
    if (at.index < 0) return 'CANCELLED';
    ctx.doc.animActive = { ref: refOf(ctx.doc, at.home), driver: at.index };
    ctx.editDriver?.(at);
    return undefined;
  }, [], quiet);
  button('driver_button_remove', 'Remove Driver', '드라이버 제거', 'remove', (ctx, p, { target }, paths) => { let n = 0; for (const path of paths) { const at = driverOf(ctx.doc, target, path); if (at.index >= 0) { at.home.drivers.splice(at.index, 1); n++; } } return done(n); }, [ALL]);
  button('copy_driver_button', 'Copy Driver', '드라이버 복사', 'copy', (ctx, p, { target, path }) => { const at = driverOf(ctx.doc, target, path); if (at.index < 0) return 'CANCELLED'; driverClip = clone(at.home.drivers[at.index]); return undefined; }, [], quiet);
  button('paste_driver_button', 'Paste Driver', '드라이버 붙여넣기', 'paste', (ctx, p, { target, path }) => { if (!driverClip) return 'CANCELLED'; putDriver(ctx.doc, target, path, driverClip); refresh(ctx); return undefined; });
}
/** Whether a property has a key here, curves at all, or a driver: what its menu offers. */
export function propertyState(doc, target, path) {
  const { home, path: at } = driverHome(doc, target, path);
  return { keyed: isKeyed(doc, target, path), curve: Boolean(target.anim?.fcurves?.[path]), driver: Boolean(home.drivers?.some((d) => d.path === at)) };
}

