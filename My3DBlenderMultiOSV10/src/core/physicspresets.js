// Named settings for cloth, the thickness of liquids and swinging hair: some that come with the program, and the user's own.
import { upgradeCloth } from './clothsettings.js';

const fabric = (quality, mass, k, shear, bending, loss) => ({ quality, mass, airDamping: 1, tension: k, compression: k, shear, bending, tensionDamping: loss, compressionDamping: loss, shearDamping: loss });
export const PRESET_KINDS = {
  cloth: {
    keys: ['quality', 'mass', 'airDamping', 'tension', 'compression', 'shear', 'bending', 'tensionDamping', 'compressionDamping', 'shearDamping'], of: (obj) => obj?.cloth ?? null,
    ready: {
      Cotton: fabric(5, 0.3, 15, 15, 0.5, 5), Denim: fabric(12, 1, 40, 40, 10, 25), Leather: fabric(15, 0.4, 80, 80, 150, 25), Rubber: fabric(7, 3, 15, 15, 25, 25), Silk: fabric(5, 0.15, 5, 5, 0.05, 0),
    },
  },
  // Square metres a second.
  fluid: { keys: ['viscosity'], of: (obj) => obj?.fluid ?? null, ready: { Honey: { viscosity: 0.002 }, Oil: { viscosity: 0.00005 }, Water: { viscosity: 0.000001 } } },
  hair_dynamics: { keys: ['hairStiffness', 'hairDamping'], of: (obj, system) => { const s = obj?.particles?.[system]; return s?.kind === 'HAIR' ? s : null; }, ready: { Default: { hairStiffness: 0.2, hairDamping: 0.1 } } },
};
/** The user's own: kind → { name: settings }. `save` is set by whoever keeps them between sessions. */
export const userPresets = { cloth: {}, fluid: {}, hair_dynamics: {}, save: null };
export const loadPresets = (held) => {
  for (const kind of Object.keys(PRESET_KINDS)) userPresets[kind] = { ...held?.[kind] };
  // Those kept before cloth had springs.
  for (const [name, set] of Object.entries(userPresets.cloth)) if (set.tension == null) { const now = upgradeCloth({ ...set }); userPresets.cloth[name] = Object.fromEntries(PRESET_KINDS.cloth.keys.map((k) => [k, now[k]])); }
};
export const presetNames = (kind) => [...new Set([...Object.keys(PRESET_KINDS[kind].ready), ...Object.keys(userPresets[kind])])].sort((a, b) => a.localeCompare(b));
export const isOwnPreset = (kind, name) => name in userPresets[kind];
const presetOf = (kind, name) => userPresets[kind][name] ?? PRESET_KINDS[kind].ready[name] ?? null;
/** The preset that the settings are just now, or ''. */
export const presetNow = (kind, holder) => presetNames(kind).find((name) => Object.entries(presetOf(kind, name)).every(([k, v]) => Math.abs((holder[k] ?? 0) - v) <= 1e-6 * Math.max(1, Math.abs(v)) && (v > 1e-3 || Math.abs((holder[k] ?? 0) - v) <= v * 1e-3 || v === 0))) ?? '';
export function applyPreset(kind, holder, name) { const p = presetOf(kind, name); if (!p) return false; Object.assign(holder, p); return true; }
export function addPreset(kind, holder, name) {
  const title = name.trim();
  if (!title) return false;
  userPresets[kind] = { ...userPresets[kind], [title]: Object.fromEntries(PRESET_KINDS[kind].keys.map((k) => [k, holder[k] ?? 0])) };
  userPresets.save?.();
  return true;
}
/** Those that come with the program stay. */
export function removePreset(kind, name) {
  if (!isOwnPreset(kind, name)) return false;
  const { [name]: _, ...rest } = userPresets[kind];
  userPresets[kind] = rest;
  userPresets.save?.();
  return true;
}
