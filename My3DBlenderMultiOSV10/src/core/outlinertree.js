// The Outliner's rows: what each display mode lists, narrowed by the filters, in the order they are drawn. A row is
// { key, kind, id, name, icon, depth, twist: null | open, item, … }; keys stay the same from one listing to the next, so that the state is kept by them.
//
//   state.mode        which display mode
//   state.selected    the keys picked of what has no selection of its own in the document; objects, bones and strips have theirs
//   state.active      the key the last click was on
//   state.open        key → true or false, where it differs from how rows come
//   state.search      names to look for, with * and ? as in a file search
//   state.filter      see FILTERS
import { patternOf } from './objectops.js';
import { CONSTRAINTS, isVisible } from './doc.js';
import { MODIFIERS } from './modifiers.js';
import { ID_KINDS, blockId, blockName, countUsers, dataNameOf, usersIn } from './datablocks.js';
import { childCollections, objectCollections, rootCollection } from './viewlayers.js';
import { LINKED_LISTS, linkState, linkedBlocks } from './libraries.js';

export const DISPLAY_MODES = ['SCENES', 'VIEW_LAYER', 'SEQUENCE', 'LIBRARIES', 'DATA_API', 'ORPHAN_DATA'];
export const OBJECT_STATES = ['ALL', 'VISIBLE', 'SELECTED', 'ACTIVE', 'SELECTABLE'];
/** The columns of switches a row has. */
export const COLUMNS = ['exclude', 'select', 'hide', 'viewport', 'render', 'holdout', 'indirect'];
const OBJECT_KINDS = { mesh: ['MESH'], armature: ['ARMATURE'], light: ['LIGHT', 'LIGHT_PROBE'], camera: ['CAMERA'], gpencil: ['GPENCIL'], empty: ['EMPTY'] };
export const FILTERS = {
  sortAlpha: true, syncSelect: true, modeColumn: true, completeMatches: false, caseSensitive: false, columns: ['exclude', 'hide', 'render'],
  collections: true, objects: true, state: 'ALL', invert: false, contents: true, children: true, mesh: true, armature: true, light: true, camera: true, gpencil: true, empty: true, others: true, idType: '',
};
export const newOutliner = (mode = 'VIEW_LAYER') => ({ mode, selected: new Set(), active: '', open: {}, search: '', filter: structuredClone(FILTERS) });

export const OBJECT_ICON = { MESH: 'mesh', LIGHT: 'light', CAMERA: 'camera', EMPTY: 'empty', ARMATURE: 'armature', CURVE: 'curve', TEXT: 'text', META: 'meta', LATTICE: 'lattice', GPENCIL: 'gpencil', SURFACE: 'surface-surface', VOLUME: 'empty', LIGHT_PROBE: 'light', SPEAKER: 'speaker', CURVES: 'hair', POINTCLOUD: 'pointcloud' };
const STRIP_ICON = { IMAGE: 'image', MOVIE: 'video', SOUND: 'sound', SCENE: 'scene', TEXT: 'text', COLOR: 'color', META: 'group', MASK: 'mask', CLIP: 'ed-clip' };

/** Lists longer than this have their rows made as they are looked at. */
const LONG = 1000;
/** Rows of which stretches are only made when asked for, each time anew (marked `long`), to be read like any list. `parts`: [first row, how many, (i) => row], in order. */
function lazyRows(rows, parts) {
  const starts = []; let length = 0; let at = 0; const whole = [];
  const add = (count, row) => { if (count) { starts.push(length); whole.push(row); length += count; } };
  for (const [from, count, row] of parts) { const own = at; add(from - own, (i) => rows[own + i]); add(count, row); at = from; }
  const rest = at; add(rows.length - rest, (i) => rows[rest + i]);
  const get = (i) => { let [lo, hi] = [0, starts.length - 1]; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= i) lo = mid; else hi = mid - 1; } return whole[lo](i - starts[lo]); };
  return new Proxy([], {
    get: (none, k) => (k === 'length' ? length : typeof k === 'string' && /^\d+$/.test(k) ? (Number(k) < length ? get(Number(k)) : undefined) : k === 'constructor' ? Array : none[k]),
    has: (none, k) => (typeof k === 'string' && /^\d+$/.test(k) ? Number(k) < length : k in none),
  });
}

/** Builds the rows. Rows that are folded away are not looked at, whatever they hold. */
export function outlinerRows(doc, state) {
  const rows = [];
  const lazy = [];
  const f = { ...FILTERS, ...state.filter };
  const search = (state.search ?? '').trim();
  const wild = search && patternOf(f.completeMatches ? search : `*${search}*`, f.caseSensitive);
  const matches = (name) => !wild || wild.test(name);
  const sort = (list, nameOf = (x) => x.name) => (f.sortAlpha ? [...list].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'en', { numeric: true })) : list);

  /** Adds a row; `inside()` adds what it holds. While something is searched, rows stay that match or that hold one that does. */
  const put = (depth, row, inside = null, { open = false, holds = Boolean(inside) } = {}) => {
    const at = rows.length;
    const shown = state.open[row.key] ?? open;
    const hit = matches(row.name);
    // `linked`: 'LINKED' or 'OVERRIDE' for what comes from another file.
    rows.push({ twist: null, linked: linkState(row.item), ...row, depth, hit: Boolean(wild) && hit });
    if (holds && (shown || wild)) inside(depth + 1, shown);
    if (wild && !hit && rows.length === at + 1) { rows.pop(); return; }
    if (holds) rows[at].twist = shown || (Boolean(wild) && rows.length > at + 1);
  };

  const blockRow = (depth, kind, item, more = {}, inside = null, how = {}) => put(depth, { key: `id:${kind}:${blockId(kind, item)}`, kind: 'id', idKind: kind, id: blockId(kind, item), item, name: blockName(kind, item), icon: ID_KINDS[kind].icon, ...more }, inside, how);

  // ── what an object has
  const animRow = (depth, owner, key) => {
    const curves = Object.keys(owner?.anim?.fcurves ?? {});
    const drivers = owner?.drivers ?? [];
    const action = owner?.anim?.action && doc.actions?.find((a) => a.id === owner.anim.action);
    if (!curves.length && !drivers.length && !owner?.anim?.nla?.length) return;
    put(depth, { key: `anim:${key}`, kind: 'anim', owner, name: 'Animation', en: 'Animation', ko: '애니메이션', icon: 'ed-dopesheet' }, (d) => {
      if (curves.length) put(d, { key: `action:${key}`, kind: 'action', owner, name: action?.name ?? 'Action', icon: 'keyframe' });
      if (drivers.length) put(d, { key: `drivers:${key}`, kind: 'drivers', owner, name: `Drivers (${drivers.length})`, en: `Drivers (${drivers.length})`, ko: `드라이버 (${drivers.length})`, icon: 'drivers' });
      if (owner.anim?.nla?.length) put(d, { key: `nla:${key}`, kind: 'nla', owner, name: 'NLA Tracks', en: 'NLA Tracks', ko: 'NLA 트랙', icon: 'ed-nla' }, (e) => { for (const [i, t] of owner.anim.nla.entries()) put(e, { key: `track:${key}:${i}`, kind: 'track', owner, index: i, name: t.name ?? `Track ${i + 1}`, icon: 'ed-nla' }); });
    });
  };
  const group = (depth, key, en, ko, icon, list, each) => { if (list?.length) put(depth, { key, kind: 'group', name: en, en, ko, icon }, (d) => list.forEach((x, i) => each(d, x, i))); };
  const materials = (depth, obj) => obj.materials?.forEach((id, i) => { const m = doc.materials.find((x) => x.id === id); if (m) blockRow(depth, 'MATERIAL', m, { key: `slot:${obj.id}:${i}`, slot: i, object: obj }); });
  const dataInside = (depth, obj) => {
    const { data } = obj;
    if (typeof data === 'object') animRow(depth, data, `data:${obj.id}`);
    materials(depth, obj);
    group(depth, `keys:${obj.id}`, 'Shape Keys', '셰이프 키', 'shape-key', data.shapeKeys, (d, k, i) => put(d, { key: `key:${obj.id}:${i}`, kind: 'shapekey', object: obj, index: i, name: k.name ?? `Key ${i + 1}`, icon: 'shape-key' }));
    if (obj.type === 'ARMATURE') {
      const kids = (d, parent) => data.bones.forEach((b, i) => { if ((b.parent ?? null) === parent) put(d, { key: `bone:${obj.id}:${b.name}`, kind: 'bone', object: obj, index: i, name: b.name, icon: 'bone' }, (e) => kids(e, i), { holds: data.bones.some((x) => x.parent === i) }); });
      kids(depth, null);
    }
  };
  const hasInside = (obj) => Boolean(obj.data || obj.modifiers?.length || obj.constraints?.length || obj.materials?.length || Object.keys(obj.anim?.fcurves ?? {}).length || obj.drivers?.length || obj.particles?.length);
  const objectInside = (depth, obj) => {
    animRow(depth, obj, obj.id);
    if (obj.data && ID_KINDS[obj.type]) put(depth, { key: `data:${obj.id}`, kind: 'data', idKind: obj.type, object: obj, id: `data_${obj.id}`, item: obj, name: dataNameOf(obj), icon: ID_KINDS[obj.type].icon }, (d) => dataInside(d, obj), { holds: Boolean(obj.materials?.some(Boolean) || obj.data.shapeKeys?.length || obj.data.bones?.length || Object.keys(obj.data.anim?.fcurves ?? {}).length) });
    else materials(depth, obj);
    group(depth, `constraints:${obj.id}`, 'Constraints', '컨스트레인트', 'constraint', obj.constraints, (d, c, i) => put(d, { key: `constraint:${obj.id}:${i}`, kind: 'constraint', object: obj, index: i, item: c, name: c.name ?? CONSTRAINTS[c.type]?.en ?? c.type, icon: 'constraint' }));
    group(depth, `modifiers:${obj.id}`, 'Modifiers', '모디파이어', 'modifier', obj.modifiers, (d, m, i) => put(d, { key: `modifier:${obj.id}:${i}`, kind: 'modifier', object: obj, index: i, item: m, name: m.name ?? m.type, icon: MODIFIERS[m.type]?.icon ?? 'modifier' }));
    group(depth, `particles:${obj.id}`, 'Particle Systems', '파티클 시스템', 'particles', obj.particles, (d, p, i) => put(d, { key: `system:${obj.id}:${i}`, kind: 'particles', object: obj, index: i, item: p, name: p.name ?? `ParticleSystem ${i + 1}`, icon: 'particles' }));
    group(depth, `groups:${obj.id}`, 'Vertex Groups', '버텍스 그룹', 'mod-weight', obj.data?.vgroups, (d, g, i) => put(d, { key: `vgroup:${obj.id}:${i}`, kind: 'vgroup', object: obj, index: i, item: g, name: g.name, icon: 'mod-weight' }));
  };

  // ── objects and collections
  const typeShown = (o) => { const at = Object.keys(OBJECT_KINDS).find((k) => OBJECT_KINDS[k].includes(o.type)); return f[at ?? 'others']; };
  const passes = (o) => {
    if (!typeShown(o)) return false;
    if (f.state === 'ALL') return true;
    const is = f.state === 'VISIBLE' ? isVisible(doc, o) : f.state === 'SELECTED' ? doc.selected.includes(o.id) : f.state === 'ACTIVE' ? doc.activeId === o.id : !o.hideSelect;
    return is !== f.invert;
  };
  const objectRow = (depth, obj, place, sharesPlace) => {
    const kids = f.children ? sort(doc.objects.filter((o) => o.parent === obj.id)) : [];
    const key = `object:${obj.id}${place ? `@${place}` : ''}`;
    const row = { key, kind: 'object', id: obj.id, item: obj, place, name: obj.name, icon: OBJECT_ICON[obj.type] ?? 'object' };
    const inside = (d, open) => {
      // Rows come with the children showing and the rest folded; opened, all of it shows.
      if (f.contents && (state.open[key] === true || wild) && open) objectInside(d, obj);
      for (const k of kids) objectRow(d, k, place, true);
    };
    if (passes(obj)) put(depth, { ...row, contents: f.contents && hasInside(obj), dim: sharesPlace && !objectCollections(obj).includes(place) }, inside, { open: kids.length > 0, holds: kids.length > 0 || (f.contents && hasInside(obj)) });
    else for (const k of kids) objectRow(depth, k, place, true);
  };
  const objectsOf = (depth, id) => {
    if (!f.objects) return;
    const here = new Set(doc.objects.filter((o) => objectCollections(o).includes(id)).map((o) => o.id));
    // A child whose parent is here too is under it.
    for (const o of sort(doc.objects.filter((x) => here.has(x.id)))) if (!f.children || !o.parent || !here.has(o.parent)) objectRow(depth, o, id, false);
  };
  const collectionRow = (depth, col, parent, above) => {
    const kids = childCollections(doc, col.id).filter((c) => !above.has(c.id));
    const key = `collection:${col.id}${parent && (col.parents?.length) ? `@${parent}` : ''}`;
    const within = (d) => { for (const c of kids) collectionRow(d, c, col.id, new Set(above).add(col.id)); objectsOf(d, col.id); };
    if (!f.collections && col !== rootCollection(doc)) { for (const c of kids) collectionRow(depth, c, col.id, new Set(above).add(col.id)); objectsOf(depth, col.id); return; }
    put(depth, { key, kind: 'collection', id: col.id, item: col, parent, name: col.name, icon: 'collection', root: col === rootCollection(doc) }, within, { open: true });
  };

  // ── the modes
  const modes = {
    VIEW_LAYER() { collectionRow(0, rootCollection(doc), null, new Set()); },
    SCENES() {
      for (const s of sort(ID_KINDS.SCENE.list(doc))) {
        const here = s.state ?? doc;
        put(0, { key: `scene:${s.id}`, kind: 'scene', id: s.id, item: s, name: s.name, icon: 'scene', active: s.id === doc.activeScene }, (d) => {
          put(d, { key: `layers:${s.id}`, kind: 'group', name: 'View Layers', en: 'View Layers', ko: '뷰 레이어', icon: 'view-layer' }, (e) => { for (const l of here.viewLayers) put(e, { key: `layer:${s.id}:${l.id}`, kind: 'layer', id: l.id, scene: s.id, item: l, name: l.name, icon: 'view-layer', active: here === doc && l.id === (doc.activeViewLayer ?? doc.viewLayers[0].id) }); }, { open: true });
          if (here.world) blockRow(d, 'WORLD', here.world, { key: `world:${s.id}` });
          if (here.anim || here.drivers) animRow(d, here, s.id);
          if (here === doc) collectionRow(d, rootCollection(doc), null, new Set());
          else put(d, { key: `collection:${s.id}:root`, kind: 'group', name: 'Scene Collection', en: 'Scene Collection', ko: '씬 컬렉션', icon: 'collection' }, (e) => { for (const o of sort(here.objects)) blockRow(e, 'OBJECT', o, { key: `other:${s.id}:${o.id}`, icon: OBJECT_ICON[o.type] ?? 'object' }); }, { holds: here.objects.length > 0 });
        }, { open: true });
      }
    },
    SEQUENCE() {
      const strip = (depth, s) => {
        const inputs = [s.input1, s.input2].filter((x) => x != null).map((id) => doc.sequence.strips.find((x) => x.id === id)).filter(Boolean);
        put(depth, { key: `strip:${s.id}`, kind: 'strip', id: s.id, item: s, name: s.name ?? s.type, icon: STRIP_ICON[s.type] ?? 'seq-fade' }, (d) => {
          for (const x of s.strips ?? []) strip(d, x);
          for (const x of inputs) put(d, { key: `input:${s.id}:${x.id}`, kind: 'strip', id: x.id, item: x, name: x.name ?? x.type, icon: STRIP_ICON[x.type] ?? 'seq-fade' });
        }, { holds: Boolean(s.strips?.length || inputs.length) });
      };
      for (const s of f.sortAlpha ? sort(doc.sequence?.strips ?? [], (x) => x.name ?? x.type) : [...(doc.sequence?.strips ?? [])].sort((a, b) => a.start - b.start || a.channel - b.channel)) strip(0, s);
    },
    LIBRARIES() {
      put(0, { key: 'file', kind: 'group', name: 'Current File', en: 'Current File', ko: '현재 파일', icon: 'folder' }, (d) => {
        const counts = countUsers(doc);
        for (const [kind, k] of Object.entries(ID_KINDS)) {
          if (f.idType && f.idType !== kind) continue;
          const list = k.list(doc);
          if (list.length) put(d, { key: `kind:${kind}`, kind: 'group', idGroup: kind, name: k.en, en: k.en, ko: k.ko, icon: k.icon, count: list.length }, (e) => { for (const x of sort(list, (y) => blockName(kind, y))) blockRow(e, kind, x, { users: usersIn(counts, doc, kind, x), fake: Boolean(x.fakeUser) }); }, { open: Boolean(f.idType) });
        }
      }, { open: true });
      // Each file things are linked from, with what comes from it.
      for (const lib of sort(doc.libraries ?? [])) {
        const mine = linkedBlocks(doc, lib);
        put(0, { key: `library:${lib.id}`, kind: 'library', id: lib.id, item: lib, name: lib.name, path: lib.path, missing: Boolean(lib.missing), icon: 'link' }, (d) => {
          for (const [field, [, kind]] of Object.entries(LINKED_LISTS)) {
            if (f.idType && f.idType !== kind) continue;
            const list = mine.filter(([x]) => x === field).map(([, x]) => x);
            if (list.length) put(d, { key: `lib:${lib.id}:${kind}`, kind: 'group', idGroup: kind, name: ID_KINDS[kind].en, en: ID_KINDS[kind].en, ko: ID_KINDS[kind].ko, icon: ID_KINDS[kind].icon, count: list.length }, (e) => { for (const x of sort(list, (y) => blockName(kind, y))) blockRow(e, kind, x, { key: `lib:${lib.id}:${blockId(kind, x)}` }); }, { open: true });
          }
        }, { open: true, holds: mine.length > 0 });
      }
    },
    ORPHAN_DATA() {
      const counts = countUsers(doc);
      for (const [kind, k] of Object.entries(ID_KINDS)) {
        if (k.keep || k.data || (f.idType && f.idType !== kind)) continue;
        const list = k.list(doc).filter((x) => !usersIn(counts, doc, kind, x));
        if (list.length) put(0, { key: `orphan:${kind}`, kind: 'group', idGroup: kind, name: k.en, en: k.en, ko: k.ko, icon: k.icon, count: list.length }, (d) => { for (const x of sort(list, (y) => blockName(kind, y))) blockRow(d, kind, x, { users: 0, fake: Boolean(x.fakeUser) }); }, { open: true });
      }
    },
    DATA_API() {
      const skipped = (key, v) => v === undefined || typeof v === 'function' || key === '_shared' || key === 'share';
      const folds = (v) => Boolean(v) && typeof v === 'object' && !ArrayBuffer.isView(v);
      const holds = (v) => folds(v) && (Array.isArray(v) ? v : Object.keys(v)).length > 0;
      const look = (v, path, owner, label) => ({
        key: `api:${path}`, kind: 'property', owner: owner?.target ?? null, path: owner ? path.slice(owner.path.length + 1) : '', name: label, icon: !folds(v) ? 'data' : Array.isArray(v) ? 'ed-sheet' : 'folder',
        value: Array.isArray(v) || ArrayBuffer.isView(v) ? `${v.length}` : folds(v) ? '' : typeof v === 'string' ? v.slice(0, 60) : typeof v === 'number' ? String(Math.round(v * 1e4) / 1e4) : String(v),
      });
      const value = (depth, holder, key, path, owner, label = key) => {
        const v = holder[key];
        if (skipped(key, v)) return;
        if (!folds(v)) { put(depth, look(v, path, owner, label)); return; }
        put(depth, look(v, path, owner, label), (d, shown) => {
          const next = owner ?? (v.id && typeof v.type === 'string' && doc.objects.includes(v) ? { target: v, path } : null);
          if (!Array.isArray(v)) { for (const k of Object.keys(v)) value(d, v, k, `${path}.${k}`, next, k); return; }
          const nameOf = (i) => v[i]?.name || String(i);
          if (v.length <= LONG) { for (let i = 0; i < v.length; i++) value(d, v, i, `${path}.${i}`, next, nameOf(i)); return; }
          // A search goes into a long list only where it is open.
          if (!shown) return;
          if (wild) { for (let i = 0; i < v.length; i++) if (matches(nameOf(i))) value(d, v, i, `${path}.${i}`, next, nameOf(i)); return; }
          const lead = `api:${path}.`;
          const open = [...new Set(Object.keys(state.open).filter((k) => k.startsWith(lead) && state.open[k]).map((k) => Number(k.slice(lead.length).split('.')[0])))].filter((i) => i < v.length && state.open[`${lead}${i}`]).sort((x, y) => x - y);
          const stretch = (from, to) => { if (to > from) lazy.push([rows.length, to - from, (n) => { const i = from + n; return { twist: holds(v[i]) ? false : null, ...look(v[i], `${path}.${i}`, next, nameOf(i)), depth: d, hit: false, long: true }; }]); };
          let from = 0;
          for (const i of open) { stretch(from, i); value(d, v, i, `${path}.${i}`, next, nameOf(i)); from = i + 1; }
          stretch(from, v.length);
        }, { holds: holds(v) });
      };
      for (const key of Object.keys(doc)) value(0, doc, key, key, null);
    },
  };
  (modes[state.mode] ?? modes.VIEW_LAYER)();
  return lazy.length ? lazyRows(rows, lazy) : rows;
}

/** Whether a row is picked: objects, bones and strips by the document's own selection, the rest by the Outliner's. */
export function rowSelected(doc, state, row) {
  if (row.kind === 'object') return state.filter.syncSelect === false ? state.selected.has(row.key) : doc.selected.includes(row.id);
  if (row.kind === 'bone' && state.filter.syncSelect !== false) return Boolean(row.object.data.bones[row.index]?.sel);
  if (row.kind === 'strip' && state.filter.syncSelect !== false) return Boolean(row.item.sel);
  return state.selected.has(row.key);
}
