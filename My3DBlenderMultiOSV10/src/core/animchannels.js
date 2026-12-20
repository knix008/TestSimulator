// What the animation editors show: everything animated that is selected, its groups and its curves, as one list of rows. The editors draw it and the operators work on it,
// so that both mean the same by "the third row" or "the selected channels".
//
// A thing with animation is named by a reference: 'obj:<id>', 'data:<object id>', 'mat:<id>', 'world' or 'scene'.
// A curve is selected unless its meta says `off`; `doc.animView` holds what to show: { selectedOnly (true), text, hidden, errors }.
import { actionFrame, nlaTracks, sceneFrame, stripsOn } from './nla.js';
import { curveGroup, curveLocked, curveMuted, getPath, pathLabel } from './anim.js';
import { activeObject, getMaterial, getObject, selectedObjects } from './doc.js';

export const animView = (doc) => ({ selectedOnly: true, text: '', hidden: false, errors: false, ...doc.animView });

export function refOf(doc, target) {
  if (target === doc) return 'scene';
  if (target === doc.world) return 'world';
  if (doc.materials.includes(target)) return `mat:${target.id}`;
  if (doc.objects.includes(target)) return `obj:${target.id}`;
  const owner = doc.objects.find((o) => o.data === target);
  return owner ? `data:${owner.id}` : null;
}
export function targetOf(doc, ref) {
  if (!ref) return activeObject(doc);
  if (typeof ref !== 'string') return ref;
  if (ref === 'scene') return doc;
  if (ref === 'world') return doc.world;
  const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
  if (kind === 'mat') return getMaterial(doc, id) ?? null;
  const obj = getObject(doc, id) ?? doc.objects.find((o) => o.name === id) ?? null;
  return kind === 'data' ? obj?.data ?? null : obj;
}

/** Everything the editors look at, animated or not: [{ target, obj, kind }]. */
export function shownTargets(doc) {
  const view = animView(doc);
  const out = [];
  const seen = new Set();
  const add = (target, obj, kind) => { if (target && typeof target === 'object' && !seen.has(target)) { seen.add(target); out.push({ target, obj, kind }); } };
  for (const obj of view.selectedOnly === false ? doc.objects : selectedObjects(doc)) {
    add(obj, obj, 'OBJECT');
    add(obj.data, obj, 'DATA');
    for (const id of obj.materials ?? []) if (id) add(getMaterial(doc, id), obj, 'MATERIAL');
  }
  add(doc.world, null, 'WORLD');
  add(doc, null, 'SCENE');
  return out;
}
const named = (target, kind, doc) => (kind === 'SCENE' ? doc.scenes?.find((s) => s.id === doc.activeScene)?.name ?? 'Scene' : kind === 'WORLD' ? 'World' : target.name);

const boneLabel = (path) => { const m = /(?:^|\.)bones\.\d+\.pose\.(location|rotation|quaternion|axisAngle|scale)\.(\d)$/.exec(path); return m ? pathLabel(`${m[1]}.${m[2]}`) : null; };
export const curveLabel = (path) => boneLabel(path) ?? pathLabel(path);
/** A curve of something that is not there (any more). */
export const curveBroken = (target, path) => !['number', 'boolean'].includes(typeof getPath(target, path));

export const groupState = (anim, name) => anim.groups?.[name] ?? {};
export const groupData = (anim, name) => ((anim.groups ??= {})[name] ??= {});
export const curveMeta = (anim, path) => ((anim.meta ??= {})[path] ??= {});
export const curveSelected = (anim, path) => !anim.meta?.[path]?.off;
export function selectCurve(anim, path, on = true) { if (on) { const m = anim.meta?.[path]; if (m) { delete m.off; tidyMeta(anim, path); } } else curveMeta(anim, path).off = true; }
/** An entry that says nothing is taken out again. */
export function tidyMeta(anim, path) { const m = anim.meta?.[path]; if (m && !Object.keys(m).length) delete anim.meta[path]; }

/** A thing's curves by group, in order: [[group name or null, [path…]]]. */
export function grouped(target) {
  const groups = new Map();
  const loose = [];
  for (const path of Object.keys(target.anim?.fcurves ?? {})) {
    const name = curveGroup(target, path);
    if (name === null) { loose.push(path); continue; }
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(path);
  }
  return [...groups, ...(loose.length ? [[null, loose]] : [])];
}

/**
 * The rows of the Dope Sheet and the Graph Editor: { type: 'target' | 'group' | 'curve' | 'driver', level, label, target, obj, kind, ref, … }.
 * A target and a group have `curves` (the key lists inside); a curve has `path` and `keys`.
 */
export function animRows(doc, { graph = false, closed = true } = {}) {
  const view = animView(doc);
  const find = view.text?.trim().toLowerCase();
  const rows = [];
  for (const { target, obj, kind } of shownTargets(doc)) {
    const { anim } = target;
    if (!anim || !Object.keys(anim.fcurves ?? {}).length) continue;
    const ref = refOf(doc, target);
    const inside = [];
    const mine = [];
    for (const [name, paths] of grouped(target)) {
      const g = name === null ? null : groupState(anim, name);
      const list = paths.filter((path) => {
        if (graph && !view.hidden && anim.meta?.[path]?.hide) return false;
        if (view.errors && !curveBroken(target, path)) return false;
        return !find || [curveLabel(path), path, name ?? ''].some((s) => s.toLowerCase().includes(find));
      });
      if (!list.length) continue;
      const curves = list.map((path) => anim.fcurves[path]);
      mine.push(...curves);
      if (g) inside.push({ type: 'group', level: 1, label: name, name, target, obj, kind, ref, curves, paths: list, closed: Boolean(g.closed), sel: Boolean(g.sel), mute: Boolean(g.mute), lock: Boolean(g.lock), color: g.color });
      if (g?.closed && closed) continue;
      for (const path of list) inside.push({ type: 'curve', level: g ? 2 : 1, label: curveLabel(path), path, keys: anim.fcurves[path], target, obj, kind, ref, group: name, sel: curveSelected(anim, path), mute: curveMuted(target, path), lock: curveLocked(target, path), hide: Boolean(anim.meta?.[path]?.hide), color: anim.meta?.[path]?.color, samples: anim.samples?.[path] ?? null, broken: curveBroken(target, path) });
    }
    if (!inside.length) continue;
    rows.push({ type: 'target', level: 0, label: named(target, kind, doc) ?? obj?.name ?? '', target, obj, kind, ref, curves: mine, closed: Boolean(anim.closed), sel: Boolean(anim.sel), mute: Boolean(anim.mute), lock: Boolean(anim.locked) });
    if (!anim.closed || !closed) rows.push(...inside);
  }
  return rows;
}
/** The curves shown, folded up or not. */
export const shownCurves = (doc, graph = false) => animRows(doc, { graph, closed: false }).filter((r) => r.type === 'curve');

/** The rows of the NLA: what is animated, its action, and its tracks from the top down. */
export function nlaRows(doc) {
  const find = animView(doc).text?.trim().toLowerCase();
  const rows = [];
  for (const { target, obj, kind } of shownTargets(doc)) {
    const { anim } = target;
    const strips = anim?.nla?.length || anim?.nlaTracks?.length;
    // An object is always there, so that a strip can be put on it; the rest when it has something.
    if (kind !== 'OBJECT' && !strips && !Object.keys(anim?.fcurves ?? {}).length) continue;
    const ref = refOf(doc, target);
    const label = named(target, kind, doc) ?? obj?.name ?? '';
    const tracks = anim ? [...nlaTracks(anim)].reverse() : [];
    const shown = find && !label.toLowerCase().includes(find) ? tracks.filter((t) => t.name.toLowerCase().includes(find)) : tracks;
    if (find && !shown.length && !label.toLowerCase().includes(find)) continue;
    rows.push({ type: 'target', level: 0, label, target, obj, kind, ref, closed: Boolean(anim?.closed), sel: Boolean(anim?.sel) });
    if (anim?.closed) continue;
    if (anim && (Object.keys(anim.fcurves ?? {}).length || anim.action)) rows.push({ type: 'action', level: 1, label: doc.actions?.find((a) => a.id === anim.action)?.name ?? '', target, obj, kind, ref, curves: Object.values(anim.fcurves ?? {}) });
    for (const track of shown) rows.push({ type: 'track', level: 1, label: track.name, track, target, obj, kind, ref, strips: stripsOn(anim, track), sel: Boolean(track.sel), mute: Boolean(track.mute), solo: Boolean(track.solo), lock: Boolean(track.lock) });
  }
  return rows;
}
/** Everything with tracks: [{ target, anim, ref, obj }]. */
export const nlaTargets = (doc) => shownTargets(doc).filter((x) => x.target.anim).map((x) => ({ ...x, anim: x.target.anim, ref: refOf(doc, x.target) }));

/** The driver rows, per thing that has some. */
export function driverRows(doc) {
  const find = animView(doc).text?.trim().toLowerCase();
  const rows = [];
  for (const { target, obj, kind } of shownTargets(doc)) {
    const ref = refOf(doc, target);
    const list = (target.drivers ?? []).map((driver, index) => ({ type: 'driver', level: 1, label: curveLabel(driver.path), title: driver.path, target, obj, ref, driver, index })).filter((r) => !find || r.label.toLowerCase().includes(find) || r.title.toLowerCase().includes(find));
    if (list.length) rows.push({ type: 'target', level: 0, label: named(target, kind, doc) ?? '', target, obj, kind, ref }, ...list);
  }
  return rows;
}

/** The curve the Graph Editor is about: the one last clicked, or the first selected one shown. */
export function activeCurve(doc, graph = true) {
  const list = shownCurves(doc, graph);
  const a = doc.animActive;
  return (a && list.find((c) => c.ref === a.ref && c.path === a.path)) ?? list.find((c) => c.sel) ?? list[0] ?? null;
}
export const toAction = (target, frame) => actionFrame(target.anim, frame);
export const toScene = (target, frame) => sceneFrame(target.anim, frame);
