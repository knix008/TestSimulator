// What a right click on a property offers besides keys: what it was at first, its path, the same value for everything selected, drivers made of it; and what
// may be dropped on one. They work on the property under the pointer (ctx.hoverProperty) or the one named by `ref` and `path`.
import { getPath, setPath } from './anim.js';
import { refOf } from './animchannels.js';
import { freshBone } from './armature.js';
import { addObject, activeObject, createConstraint, createDocument, defaultCamera, defaultLight, defaultMaterial, getMaterial, getObject, selectOnly, selectedObjects, evaluateDriver } from './doc.js';
import { blockName, dataNameOf } from './datablocks.js';
import { scriptPath, splitPath, withSiblings } from './keying.js';
import { driverClipboard, driverHome, propertyOf } from './keyingops.js';
import { createModifier } from './modifiers.js';
import { createNode } from './nodes.js';
import { bool, choice, given } from './opprops.js';
import { defaultParticles } from './physics.js';
import { clipboardOf } from './textbufferops.js';

/** What follows a changed value: drivers, not keys — those speak when the frame changes. */
const drive = (doc) => { for (const x of [doc, doc.world, ...doc.materials, ...doc.objects]) for (const d of x?.drivers ?? []) evaluateDriver(doc, x, d); };
const clone = (x) => (x === undefined ? undefined : structuredClone(x));
/** What a thing in a list is when it is new: it goes by the list's name and the thing's type. */
const FRESH = {
  modifiers: (x) => createModifier(x.type, x.name), constraints: (x) => createConstraint(x.type), nodes: (x) => createNode(x.type, 0, 0), particles: () => defaultParticles(), bones: (x) => { const b = freshBone(x.name, x.head, x.tail, x.parent); b.pose.axisAngle = [0, 0, 1, 0]; return b; },
  shapeKeys: () => ({ value: 0, min: 0, max: 1, mute: false }),
};
/** The value a property starts with: { known, value }. Values of the user's own have one when they were given one. */
export function startValue(doc, target, path) {
  const steps = path.split('.');
  if (steps[0] === 'customProps') { const held = getPath({ customDefaults: target.customDefaults ?? {} }, path.replace(/^customProps/, 'customDefaults')); return { known: held !== undefined, value: clone(held) }; }
  const owner = doc.objects.find((o) => o.data === target);
  let like = null;
  if (doc.materials.includes(target)) like = defaultMaterial();
  else if (target === doc) like = createDocument();
  else if (target === doc.world) like = createDocument().world;
  else if (doc.objects.includes(target)) like = addObject(createDocument(), { type: target.type });
  else if (owner) like = owner.type === 'LIGHT' ? defaultLight(target.kind) : owner.type === 'CAMERA' ? defaultCamera() : {};
  if (!like) return { known: false };
  let at = target;
  for (let i = 0; i < steps.length; i++) {
    const key = steps[i];
    const next = at?.[key];
    const made = Array.isArray(at) && /^\d+$/.test(key) && next && typeof next === 'object' ? FRESH[steps[i - 1]]?.(next) : undefined;
    const was = made ?? like?.[key];
    // A thing this one has and a new one does not: what is in it starts as nothing is known of it.
    like = was ?? (next && typeof next === 'object' ? {} : undefined);
    at = next;
  }
  return { known: like !== undefined && typeof like !== 'object' ? true : Array.isArray(like), value: clone(like) };
}
const listName = (doc, o) => ({ MESH: 'meshes', CURVE: 'curves', TEXT: 'curves', SURFACE: 'curves', META: 'metaballs', LIGHT: 'lights', CAMERA: 'cameras', ARMATURE: 'armatures', LATTICE: 'lattices', SPEAKER: 'speakers', VOLUME: 'volumes', GPENCIL: 'grease_pencils', CURVES: 'hair_curves', POINTCLOUD: 'pointclouds', LIGHT_PROBE: 'lightprobes' }[o.type] ?? 'objects');
/** A property's path as a script writes it; `full`: from bpy.data on. */
export function pathForScripts(doc, target, path, full = false) {
  const [stem, index] = splitPath(target, path);
  const own = `${scriptPath(target, stem)}${index >= 0 ? `[${index}]` : ''}`;
  if (!full) return own;
  const join = (head) => `${head}${own[0] === '[' ? '' : '.'}${own}`;
  if (target === doc) return join(`bpy.data.scenes["${doc.scenes?.find((s) => s.id === doc.activeScene)?.name ?? 'Scene'}"]`);
  if (target === doc.world) return join(`bpy.data.worlds["${blockName('WORLD', target)}"]`);
  if (doc.materials.includes(target)) return join(`bpy.data.materials["${target.name}"]`);
  if (doc.objects.includes(target)) return join(`bpy.data.objects["${target.name}"]`);
  const o = doc.objects.find((x) => x.data === target);
  return o ? join(`bpy.data.${listName(doc, o)}["${dataNameOf(o)}"]`) : own;
}
/** The same property on everything else selected: [{ target, path }]. Modifiers and constraints are found by name. */
export function sameOnSelected(doc, target, path) {
  const steps = path.split('.');
  const owner = doc.objects.find((o) => o.data === target);
  if (steps[0] === 'bones' && owner?.type === 'ARMATURE') return target.bones.flatMap((b, i) => (b.sel && String(i) !== steps[1] ? [{ target, path: ['bones', i, ...steps.slice(2)].join('.') }] : []));
  if (owner) return [...new Set(selectedObjects(doc).filter((o) => o.type === owner.type && o.data !== target).map((o) => o.data))].map((x) => ({ target: x, path }));
  if (!doc.objects.includes(target)) return [];
  const others = selectedObjects(doc).filter((o) => o !== target);
  if (!['modifiers', 'constraints'].includes(steps[0])) return others.map((o) => ({ target: o, path }));
  const like = target[steps[0]][Number(steps[1])];
  return others.flatMap((o) => { const i = (o[steps[0]] ?? []).findIndex((x) => x.type === like.type && x.name === like.name); return i < 0 ? [] : [{ target: o, path: [steps[0], i, ...steps.slice(2)].join('.') }]; });
}

export function registerPropertyButtonOps(register) {
  const WHERE = [given('ref', ''), given('path', '')];
  const ALL = (def) => bool('all', 'All', '모든 성분', def);
  const op = (id, en, ko, icon, exec, props = [], more = {}) => register({ id: `ui.${id}`, en, ko, icon, poll: (ctx) => Boolean(ctx.hoverProperty || activeObject(ctx.doc)), props: [...props, ...WHERE], exec: (ctx, p) => { const at = propertyOf(ctx, p); return at ? exec(ctx, at, p) : 'CANCELLED'; }, ...more });
  const quiet = { undo: false };
  const back = (ctx, { target, path }, all, drop = false) => {
    let n = 0;
    for (const one of withSiblings(target, path, all)) {
      const { known, value } = startValue(ctx.doc, target, one);
      if (known && !Object.is(getPath(target, one), value)) { setPath(target, one, value); n++; } else if (!known && drop && !one.startsWith('customProps')) { const i = one.lastIndexOf('.'); const holder = i < 0 ? target : getPath(target, one.slice(0, i)); if (holder && !Array.isArray(holder)) { delete holder[one.slice(i + 1)]; n++; } }
    }
    if (n) drive(ctx.doc);
    return n ? undefined : 'CANCELLED';
  };
  op('reset_default_button', 'Reset to Default Value', '기본값으로 되돌리기', 'reset', (ctx, at, p) => back(ctx, at, p.all), [ALL(true)]);
  op('unset_property_button', 'Unset Property', '설정 지우기', 'clear', (ctx, at) => back(ctx, at, true, true));
  op('assign_default_button', 'Assign Value as Default', '지금 값을 기본값으로', 'check', (ctx, { target, path }) => {
    const [, name] = path.split('.');
    if (!path.startsWith('customProps.')) return 'CANCELLED';
    (target.customDefaults ??= {})[name] = clone(target.customProps[name]);
    return undefined;
  });
  op('copy_data_path_button', 'Copy Data Path', '데이터 경로 복사', 'copy', (ctx, { target, path }, p) => { clipboardOf(ctx).write(pathForScripts(ctx.doc, target, path, p.full_path)); }, [bool('full_path', 'Full Path', '전체 경로')], quiet);
  op('copy_to_selected_button', 'Copy to Selected', '선택한 것에 복사', 'duplicate', (ctx, { target, path }, p) => {
    let n = 0;
    for (const x of sameOnSelected(ctx.doc, target, path)) for (const [from, to] of withSiblings(target, path, p.all).map((a) => [a, replaceEnd(x.path, path, a)])) {
      const v = getPath(target, from);
      if (getPath(x.target, to) === undefined && !to.includes('customProps') && splitPath(target, from)[1] >= 0) continue;
      if (!Object.is(getPath(x.target, to), v)) { setPath(x.target, to, clone(v)); n++; }
    }
    if (n) drive(ctx.doc);
    return n ? undefined : 'CANCELLED';
  }, [ALL(true)]);
  const driverAt = (doc, target, path) => { const h = driverHome(doc, target, path); return h.home.drivers?.find((d) => d.path === h.path) ?? null; };
  const putDriver = (doc, target, path, d) => { const h = driverHome(doc, target, path); const made = { ...clone(d), path: h.path }; delete made._error; const i = (h.home.drivers ?? []).findIndex((x) => x.path === h.path); if (i >= 0) h.home.drivers[i] = made; else (h.home.drivers ??= []).push(made); };
  op('copy_driver_to_selected_button', 'Copy Driver to Selected', '드라이버를 선택한 것에 복사', 'link', (ctx, { target, path }, p) => {
    let n = 0;
    for (const a of withSiblings(target, path, p.all)) { const d = driverAt(ctx.doc, target, a); if (d) for (const x of sameOnSelected(ctx.doc, target, a)) { putDriver(ctx.doc, x.target, x.path, d); n++; } }
    if (n) drive(ctx.doc);
    return n ? undefined : 'CANCELLED';
  }, [ALL(false)]);
  /** A driver that gives what a property is. Those of the scene and of materials cannot be read by one. */
  const readerOf = (doc, target, path) => { const h = driverHome(doc, target, path); return doc.objects.includes(h.home) ? { type: 'SCRIPTED', expression: 'value', variables: [{ name: 'value', object: h.home.id, path: h.path }] } : null; };
  op('copy_as_driver_button', 'Copy as New Driver', '새 드라이버로 복사', 'link', (ctx, { target, path }) => { const d = readerOf(ctx.doc, target, path); if (!d) return 'CANCELLED'; driverClipboard(d); return undefined; }, [], quiet);
  op('eyedropper_driver', 'Eyedropper Driver', '드라이버 스포이트', 'eyedropper', (ctx, { target, path }, p) => {
    if (!p.from_path && !p.mapping_type.startsWith('NONE')) return ctx.pickProperty?.((at) => ctx.app.op('ui.eyedropper_driver', { ref: refOf(ctx.doc, target), path, mapping_type: p.mapping_type, from_ref: at.ref, from_path: at.path })) ? undefined : 'CANCELLED';
    const { doc } = ctx;
    const to = withSiblings(target, path, !['DIRECT', 'NONE_SINGLE'].includes(p.mapping_type));
    const plain = (a) => ({ type: 'SCRIPTED', expression: String(Math.round(Number(getPath(target, a)) * 1e4) / 1e4), variables: [] });
    if (p.mapping_type.startsWith('NONE')) { for (const a of to) putDriver(doc, target, a, plain(a)); drive(doc); return undefined; }
    const from = propertyOf(ctx, { ref: p.from_ref, path: p.from_path });
    if (!from) return 'CANCELLED';
    const sources = p.mapping_type === 'MATCH' ? withSiblings(from.target, from.path, true) : [from.path];
    let n = 0;
    to.forEach((a, i) => { const d = sources[p.mapping_type === 'MATCH' ? i : 0] && readerOf(doc, from.target, sources[p.mapping_type === 'MATCH' ? i : 0]); if (d) { putDriver(doc, target, a, d); n++; } });
    if (n) drive(doc);
    return n ? undefined : 'CANCELLED';
  }, [choice('mapping_type', 'Mapping Type', '잇는 방법', 'SINGLE_MANY', ['SINGLE_MANY', 'DIRECT', 'MATCH', 'NONE_ALL', 'NONE_SINGLE']), given('from_ref', ''), given('from_path', '')], { undo: true });
  op('button_string_clear', 'Clear Button String', '글 지우기', 'clear', (ctx, { target, path }) => { if (typeof getPath(target, path) !== 'string' || getPath(target, path) === '') return 'CANCELLED'; setPath(target, path, ''); return undefined; });
  op('drop_name', 'Drop Name', '이름 놓기', 'text', (ctx, { target, path }, p) => { const v = getPath(target, path); if (typeof v !== 'string' || !p.string || v === p.string) return 'CANCELLED'; setPath(target, path, p.string); return undefined; }, [given('string', '')]);
  op('drop_color', 'Drop Color', '색 놓기', 'color', (ctx, { target, path }, p) => {
    const [stem, i] = splitPath(target, path);
    const now = getPath(target, i >= 0 ? stem : path);
    if (!Array.isArray(now) || now.length < 3 || !Array.isArray(p.color)) return 'CANCELLED';
    const c = p.gamma ? p.color.map((x, k) => (k < 3 ? x ** 2.2 : x)) : p.color;
    setPath(target, i >= 0 ? stem : path, now.map((x, k) => (k < 3 ? c[k] : p.has_alpha ? c[3] ?? x : x)));
    return undefined;
  }, [{ name: 'color', type: 'any', def: () => [0, 0, 0, 0], hidden: true }, given('gamma', false), given('has_alpha', false)]);

  // What a property names: an object, a bone, a text.
  op('jump_to_target_button', 'Jump to Target', '가리키는 것으로 이동', 'enter', (ctx, { target, path }) => {
    const v = getPath(target, path);
    const { doc } = ctx;
    const o = typeof v === 'string' ? getObject(doc, v) : null;
    if (o) { selectOnly(doc, o); return undefined; }
    const arm = typeof v === 'string' && getObject(doc, getPath(target, path.replace(/[^.]+$/, 'target')) ?? getPath(target, path.replace(/[^.]+$/, 'object')) ?? '');
    const bone = arm?.type === 'ARMATURE' ? arm.data.bones.findIndex((b) => b.name === v) : -1;
    if (bone < 0) return 'CANCELLED';
    selectOnly(doc, arm); arm.data.bones.forEach((b, i) => { if (i === bone) b.sel = true; else delete b.sel; }); arm.data.active = bone;
    return undefined;
  }, [], quiet);
  register({
    id: 'ui.drop_material', en: 'Drop Material in Material Slots', ko: '재질 슬롯에 놓기', icon: 'material', poll: (ctx) => Array.isArray(activeObject(ctx.doc)?.materials), props: [given('material', ''), given('slot', -1)],
    exec: ({ doc }, p) => {
      const o = activeObject(doc);
      const m = getMaterial(doc, p.material) ?? doc.materials.find((x) => x.name === p.material);
      if (!m) return 'CANCELLED';
      const at = p.slot >= 0 ? p.slot : Math.max(0, Math.min(o.activeSlot ?? 0, o.materials.length - 1));
      if (o.materials[at] === m.id) return 'CANCELLED';
      o.materials[at] = m.id;
      return undefined;
    },
  });
}
/** The path of a neighbour on another thing: `whole` ends like `one`; where that differs, `other` does. */
const replaceEnd = (whole, one, other) => { const cut = one.lastIndexOf('.') + 1; return whole.slice(0, whole.length - (one.length - cut)) + other.slice(cut); };
