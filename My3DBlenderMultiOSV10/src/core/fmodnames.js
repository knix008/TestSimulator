// F-curve modifiers under the names scripts give their settings: a view that reads and writes the modifier itself.

const COMMON = { use_restricted_range: 'useRange', frame_start: 'rangeStart', frame_end: 'rangeEnd', blend_in: 'blendIn', blend_out: 'blendOut', use_influence: 'useInfluence', influence: 'influence', mute: 'mute', name: 'name' };
const REPEATS = { REPEAT_OFFSET: 'OFFSET' };
const NAMES = {
  CYCLES: { mode_before: 'before', mode_after: 'after', cycles_before: 'countBefore', cycles_after: 'countAfter' },
  NOISE: { strength: 'strength', scale: 'scale', phase: 'phase', offset: 'offset', depth: 'depth', roughness: 'roughness', lacunarity: 'lacunarity', use_legacy_noise: 'legacyNoise', blend_type: 'blend' },
  GENERATOR: { mode: 'mode', coefficients: 'coefficients', use_additive: 'additive' },
  FNGENERATOR: { function_type: 'fn', amplitude: 'amplitude', phase_multiplier: 'phaseMultiplier', phase_offset: 'phaseOffset', value_offset: 'valueOffset', use_additive: 'additive' },
  ENVELOPE: { reference_value: 'reference', default_min: 'min', default_max: 'max' },
  STEPPED: { frame_step: 'step', frame_offset: 'offset', use_frame_start: 'useStart', frame_start: 'start', use_frame_end: 'useEnd', frame_end: 'end' },
  LIMITS: { use_min_x: 'useMinX', use_min_y: 'useMinY', use_max_x: 'useMaxX', use_max_y: 'useMaxY', min_x: 'minFrame', max_x: 'maxFrame', min_y: 'minValue', max_y: 'maxValue' },
};
const SWITCHES = new Set(['useRange', 'useInfluence', 'mute', 'legacyNoise', 'additive', 'useStart', 'useEnd', 'useMinX', 'useMinY', 'useMaxX', 'useMaxY']);

/** The modifier as a script sees it. `done` is called after every change. The app's own names work as well. */
export function scriptModifier(m, done = () => {}) {
  const view = {};
  const link = (name, key) => Object.defineProperty(view, name, {
    enumerable: true, configurable: true,
    get() { const v = m[key]; if (SWITCHES.has(key)) return Boolean(v); if (m.type === 'CYCLES' && v === 'OFFSET') return 'REPEAT_OFFSET'; return v ?? (key === 'influence' ? 1 : key === 'name' ? '' : 0); },
    set(v) { m[key] = key === 'additive' ? Number(Boolean(v)) : REPEATS[v] ?? (v && typeof v === 'object' && Symbol.iterator in v ? [...v].map(Number) : v); done(); },
  });
  for (const key of Object.keys(m)) if (key !== 'type') Object.defineProperty(view, key, { enumerable: false, configurable: true, get: () => m[key], set: (v) => { m[key] = v; done(); } });
  for (const [name, key] of Object.entries({ ...COMMON, ...NAMES[m.type] })) link(name, key);
  Object.defineProperty(view, 'type', { enumerable: true, get: () => m.type });
  return view;
}
