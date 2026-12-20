// The active particle system, the rigid body world and the settings of Particle Edit as scripts see them.
import { CLOTH_GROUP_NAMES, CLOTH_NAMES, CLOTH_TOUCH_NAMES, COLLISION_NAMES } from './clothsettings.js';
import { SOFT_FLAG_NAMES, SOFT_NAMES } from './softsettings.js';
import { RIGID_BODY_NAMES, RIGID_JOINT_ANGLES, RIGID_JOINT_NAMES, upgradeRigidConstraint } from './rigidsettings.js';
import { getObject } from './doc.js';
import { activeCacheOf, cachedOf, ensureCaches } from './pointcaches.js';
import { SELECT_MODES } from './hairselect.js';
import { activeIndex } from './particleops.js';

const DEG = Math.PI / 180;
const alias = (key, as = (v) => v) => ({ get: (o) => o[key], set: (o, v) => { o[key] = as(v); } });
const called = (...tables) => Object.fromEntries(tables.flatMap((table) => Object.entries(table).map(([ours, name]) => [name, { get: (o) => o[ours], set: (o, v) => { o[ours] = v; } }])));
const collectionAt = (doc, wrapCollection, key) => ({ get: (o) => { const c = doc.collections.find((x) => x.id === o[key]); return c ? wrapCollection(c) : null; }, set: (o, v) => { o[key] = v?.id ?? doc.collections.find((c) => c.name === v?.name)?.id ?? null; } });
/** Cloth, soft bodies and what they meet, by the names scripts use: for each kind the settings of its modifier, and for cloth those of its touching too. */
export const simSpecs = (doc, wrapCollection) => ({
  CLOTH: {
    ...called(CLOTH_NAMES, CLOTH_GROUP_NAMES), internal_spring_max_diversion: { get: (o) => o.internalDiversion * DEG, set: (o, v) => { o.internalDiversion = v / DEG; } },
    rest_shape_key: { get: (o) => { const owner = doc.objects.find((x) => x.cloth === o); return owner?.data.shapeKeys?.find((k) => k.name === o.restKey) ?? null; }, set: (o, v) => { o.restKey = v?.name ?? ''; } },
  },
  CLOTH_TOUCH: { ...called(CLOTH_TOUCH_NAMES, { collisionGroup: 'vertex_group_object_collisions', selfGroup: 'vertex_group_self_collisions' }), collection: collectionAt(doc, wrapCollection, 'collisionCollection') },
  SOFT_BODY: { ...called(SOFT_NAMES, SOFT_FLAG_NAMES), collision_collection: collectionAt(doc, wrapCollection, 'collisionCollection') },
  COLLISION: called(COLLISION_NAMES),
  RIGID_BODY: {
    ...called(RIGID_BODY_NAMES),
    collision_collections: { get: (o) => Array.from({ length: 20 }, (_, i) => Boolean((o.groups ?? 1) & (1 << i))), set: (o, v) => { o.groups = [...v].slice(0, 20).reduce((m, on, i) => (on ? m | (1 << i) : m), 0); } },
  },
  RIGID_JOINT: {
    ...called(RIGID_JOINT_NAMES),
    ...Object.fromEntries(Object.entries(RIGID_JOINT_ANGLES).map(([ours, name]) => [name, { get: (o) => o[ours] * DEG, set: (o, v) => { o[ours] = v / DEG; } }])),
  },
});
/** The active cache of a simulation as `point_cache`: { kind, holder } picks which of the object's. Baked or not is read only; a cache on disk goes to `filepath`. */
export function pointCacheOf(doc, obj, pickEntry) {
  const entry = cachedOf(doc, obj).find(pickEntry);
  if (!entry) return null;
  ensureCaches(entry);
  return activeCacheOf(entry);
}
export const POINT_CACHE_SPEC = {
  name: alias('name', String), frame_start: alias('start', Number), frame_end: alias('end', Number), is_baked: { get: (c) => Boolean(c.baked) },
  use_disk_cache: { get: (c) => c.target === 'DISK', set: (c, v) => { c.target = v ? 'DISK' : 'PACKED'; } }, use_external: { get: (c) => c.target === 'DISK' && Boolean(c.directory), set: (c, v) => { if (v) c.target = 'DISK'; } },
  filepath: { get: (c) => c.directory ?? '', set: (c, v) => { c.directory = String(v); } },
};
/** A joint as scripts see it, its bodies by `ref`, in the settings of today. */
export const jointSpec = (doc, wrapCollection, ref) => ({ ...simSpecs(doc, wrapCollection).RIGID_JOINT, object1: ref('object1'), object2: ref('object2') });
export { upgradeRigidConstraint };

/** What `object.particle_systems` has besides its systems. `wrap(system)` shows one. */
export const systemsApi = (obj, wrap) => ({
  active: { get: () => (obj.particles?.length ? wrap(obj.particles[activeIndex(obj)]) : null) },
  active_index: { get: () => activeIndex(obj), set: (v) => { obj.activeSystem = Math.max(0, Math.min((obj.particles?.length ?? 1) - 1, Math.trunc(Number(v)))); } },
});
/** Names of scene.rigidbody_world; the rest go by their own. */
export const rigidWorldSpec = (doc, wrapCollection) => {
  const group = (key) => collectionAt(doc, wrapCollection, key);
  return { enabled: alias('enabled', Boolean), time_scale: alias('timeScale', Number), substeps_per_frame: alias('substeps', Number), solver_iterations: alias('iterations', Number), use_split_impulse: alias('splitImpulse', Boolean), collection: group('collection'), constraints: group('constraints') };
};
/** tool_settings.particle_edit: how hair is selected and what cuts it. */
export function particleEditOf(doc, wrapObject) {
  const set = (key, value) => { doc.particleEdit = { ...doc.particleEdit, [key]: value }; };
  return Object.defineProperties({}, {
    select_mode: { enumerable: true, get: () => doc.particleEdit?.selectMode ?? 'PATH', set: (v) => { if (SELECT_MODES.includes(v)) set('selectMode', v); } },
    shape_object: { enumerable: true, get: () => { const o = getObject(doc, doc.particleEdit?.shapeObject); return o ? wrapObject(o) : null; }, set: (v) => set('shapeObject', v?.id ?? null) },
  });
}
