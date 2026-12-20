// Settings that several particle systems hold together: a change to one is a change to all. What belongs to each system alone (its name, seed, hair,
// targets and caches) is not among them. While the document is open the others read and write the settings of the first; on paper each is written whole,
// with the name of the settings it shares.
import { allObjects } from './sharing.js';

export const OWN = new Set(['name', 'seed', 'hair', 'keys', 'relations', 'activeTarget', 'goal', 'editing', 'hairDynamics', 'hairStiffness', 'hairDamping', 'caches', 'activeCache', 'settings']);
/** Every setting there is, so that one that comes later is shared as well. */
export const SETTING_NAMES = 'count frameStart frameEnd lifetime velocity randomVelocity gravity size kind hairLength hairSegments bounce damping textures children childRadius childLength clump clumpShape kink kinkAxis kinkAmplitude kinkClump kinkFrequency kinkShape kinkFlat twist rough roughSize roughRandom roughRandomSize roughThreshold roughEnd roughEndShape kinkSteps kinkAxisRandom kinkAmplitudeRandom clumpByCurve clumpCurve clumpNoise clumpNoiseSize roughByCurve roughCurve twistByCurve twistCurve renderAs instanceObject charge sizeRandom rotations rotationAxis rotationRandom phase phaseRandom spin spinFactor spinDynamic instanceCollection wholeCollection pickRandom instanceRotation instanceScale physics boidDistance boidSeparate boidAlign boidCohere boidGoal boidSpeed fluidRadius fluidStiffness fluidViscosity boids fluidSource fluidDomain fluidShare fieldWeights activeTexture useCount instanceCounts activeInstance'.split(' ');
/** system → { id, holder } */
const groups = new WeakMap();
let count = 0;

function tie(system, group) {
  groups.set(system, group);
  if (system === group.holder) return;
  for (const key of new Set([...SETTING_NAMES, ...Object.keys(group.holder), ...Object.keys(system)])) {
    if (OWN.has(key)) continue;
    Object.defineProperty(system, key, { enumerable: true, configurable: true, get: () => group.holder[key], set: (v) => { group.holder[key] = v; } });
  }
}
/** Makes `system` use the settings of `source`. */
export function shareSettings(system, source) {
  let group = groups.get(source);
  if (!group) { group = { id: `ps${Date.now().toString(36)}${(count++).toString(36)}`, holder: source }; groups.set(source, group); }
  tie(system, group);
}
export const systemsWith = (doc, system) => { const g = groups.get(system); return g ? allObjects(doc).flatMap((o) => (o.particles ?? []).filter((s) => groups.get(s) === g)) : [system]; };
/** A copy of a system that shares nothing. */
export const plainSystem = (system) => { const { settings, editing, caches, activeCache, ...rest } = structuredClone({ ...system }); return rest; };
/** Puts a system with settings of its own in the place of one that shares them. False when it shared none. */
export function ownSettings(doc, obj, index) {
  const system = obj.particles[index];
  if (systemsWith(doc, system).length < 2) return false;
  const own = structuredClone({ ...system });
  obj.particles[index] = own;
  const baked = obj.cache?.particles;
  if (baked?.get?.(system)) { baked.set(own, baked.get(system)); baked.delete(system); }
  return true;
}
/** What is written for a list of systems. */
export const writtenSystems = (list) => (list.some((s) => groups.has(s)) ? list.map((s) => (groups.has(s) ? { ...s, settings: groups.get(s).id } : s)) : list);
/** After a file is read: systems with the same settings' name hold them together again. */
export function joinSettings(doc) {
  const known = new Map();
  for (const o of allObjects(doc)) for (const s of o.particles ?? []) {
    if (!s.settings) continue;
    const id = s.settings;
    delete s.settings;
    if (!known.has(id)) known.set(id, { id, holder: s });
    tie(s, known.get(id));
  }
}
