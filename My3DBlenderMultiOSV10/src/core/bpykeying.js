// The keying sets of a scene for scripts: scene.keying_sets.new(…), .active, and the paths of each.
import { refOf, targetOf } from './animchannels.js';
import { KEYING_SETS, newSet, pathFromScript, scriptPath } from './keying.js';

export function createKeyingApi(ctx, { facade, list, M, raise, raw, wrapObject, getObject, touch }) {
  const { doc } = ctx;
  const flag = (key) => ({ get: (s) => Boolean(s[key]), set: (s, v) => { s[key] = Boolean(v); } });
  const pathSpec = {
    id: { get: (p) => { const target = p.ref ? targetOf(doc, p.ref) : null; return target && (/^(obj|data):/.test(p.ref) ? wrapObject(getObject(doc, p.ref.slice(p.ref.indexOf(':') + 1))) : target); }, set: (p, v) => { p.ref = raw(v) ? refOf(doc, raw(v)) : null; } },
    data_path: { get: (p) => { const target = p.ref ? targetOf(doc, p.ref) : null; return target && p.path ? scriptPath(target, p.path) : p.path; }, set: (p, v) => { Object.assign(p, pathFromScript(doc, p.ref ? targetOf(doc, p.ref) : null, String(v))); } },
    array_index: { get: (p) => p.index ?? 0, set: (p, v) => { p.index = Math.max(0, Number(v)); } },
    use_entire_array: { get: (p) => p.whole !== false, set: (p, v) => { p.whole = Boolean(v); } },
    group_method: { get: (p) => p.group ?? 'KEYINGSET', set: (p, v) => { p.group = v; } }, group: { get: (p) => p.groupName ?? '', set: (p, v) => { p.groupName = String(v); } },
  };
  const wrapPath = (p) => facade(p, 'KeyingSetPath', pathSpec);
  const pathsOf = (set) => {
    const paths = list(set.paths.map(wrapPath), {
      add: M('add', ['target_id', 'data_path', 'index', 'group_method', 'group_name'], ({ target_id: id, data_path: path, index = -1, group_method: group = 'KEYINGSET', group_name: groupName = '' }) => {
        const target = raw(id);
        if (!target) raise('TypeError', 'KeyingSetPaths.add(): an ID is needed');
        const p = { ref: refOf(doc, target), path: '', index: Math.max(0, Number(index)), whole: Number(index) < 0, group, groupName };
        Object.assign(p, pathFromScript(doc, target, String(path)));
        set.paths.push(p);
        set.active = set.paths.length - 1;
        touch(ctx);
        return wrapPath(p);
      }),
      remove: M('remove', ['path'], ({ path }) => { set.paths = set.paths.filter((p) => p !== raw(path)); set.active = Math.min(set.active ?? 0, set.paths.length - 1); touch(ctx); return null; }),
      clear: M('clear', [], () => { set.paths = []; set.active = -1; touch(ctx); return null; }),
    });
    return Object.defineProperties(paths, { active: { get: () => wrapPath(set.paths[set.active ?? 0]) ?? null }, active_index: { get: () => set.active ?? -1, set: (v) => { set.active = Number(v); } } });
  };
  const spec = { bl_label: { get: (s) => s.name, set: (s, v) => { s.name = String(v); } }, bl_idname: { get: (s) => s.idName, set: (s, v) => { s.idName = String(v); } }, bl_description: { get: (s) => s.description ?? '', set: (s, v) => { s.description = String(v); } }, use_insertkey_needed: flag('needed'), use_insertkey_visual: flag('visual'), is_path_absolute: { get: () => true }, paths: { get: pathsOf } };
  const wrap = (set) => (set ? facade(set, 'KeyingSet', spec) : null);
  return () => {
    const sets = list((doc.keyingSets ?? []).map(wrap), {
      new: M('new', ['idname', 'name'], ({ idname = 'KeyingSet', name = 'KeyingSet' }) => { const set = newSet(doc, String(name)); set.idName = String(idname); touch(ctx); return wrap(set); }),
    });
    return Object.defineProperties(sets, {
      active: { get: () => wrap(doc.keyingSets?.find((s) => s.id === doc.activeKeyingSet)), set: (v) => { const set = raw(v); doc.activeKeyingSet = typeof set === 'string' ? Object.keys(KEYING_SETS).find((k) => k === set) ?? null : set?.id ?? null; } },
      active_index: { get: () => (doc.keyingSets ?? []).findIndex((s) => s.id === doc.activeKeyingSet), set: (v) => { doc.activeKeyingSet = doc.keyingSets?.[Number(v)]?.id ?? null; } },
    });
  };
}
