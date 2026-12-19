// Start page backgrounds: the scene ids and how fast each part of a scene moves.
// Every scene is a WebGL 3D world (src/lib/start3d/). This file holds only the
// plain values the settings, the start page and the tests share.

export const START_SCENE_IDS = [
  'terminal', 'coderain', 'circuit', 'racks', 'git', 'tokens', 'binary', 'chip',
  'network', 'stack', 'ast', 'debug', 'containers', 'fiber', 'hex', 'pipeline', 'repo', 'api',
  'glyphs', 'memory',
];

// Older names of the overall speed, on the 100% scale (100 = the designed pace).
const LEGACY_SPEED = { off: 0, slow: 100, medium: 100, fast: 100 };
/** The overall speed: 100% is the designed pace of every scene, like the three part speeds. */
export const MOTION_DEFAULT = 100;
export const MOTION_MAX = 100;   // 0–100%: 100% is the designed pace and the fastest

/**
 * The parts of a scene that move on their own clock, each with its own speed.
 * `camera`: the flight or walk of the viewer. `objects`: waves, weather, trees,
 * particles, shapes. `sky`: clouds, sun, stars and light.
 */
export const START_SPEED_CHANNELS = [
  { id: 'camera', key: 'cameraSpeed', label: 'start.speed.camera' },
  { id: 'objects', key: 'objectSpeed', label: 'start.speed.objects' },
  { id: 'sky', key: 'skySpeed', label: 'start.speed.sky' },
];

/** A channel speed is a percent of the scene's own pace, 0 (held) through 100 (the designed pace, the fastest). */
export const CHANNEL_MAX = 100;
export const CHANNEL_DEFAULT = 100;

export function startSceneId(id) {
  return START_SCENE_IDS.includes(id) ? id : 'terminal';
}

/** Overall motion as a percent of the designed pace, 0 (still) through MOTION_MAX. Older names map onto the same pace. */
export function startSpeedPercent(value) {
  if (typeof value === 'string' && value in LEGACY_SPEED) return LEGACY_SPEED[value];
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return MOTION_DEFAULT;
  return Math.max(0, Math.min(MOTION_MAX, n));
}

/** A channel percent, 0 through CHANNEL_MAX. Missing values are the scene's own pace. */
export function channelPercent(value) {
  if (value == null || value === '') return CHANNEL_DEFAULT;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return CHANNEL_DEFAULT;
  return Math.max(0, Math.min(CHANNEL_MAX, n));
}

/** 0 holds one frame; 100 (the default and the most) is one shared pace on every scene, 50 is half of it. */
export function motionScale(percent) {
  return startSpeedPercent(percent) / 100;
}

/**
 * How many seconds each clock advances per real second, from a saved
 * `startScreen` setting: { motion, cameraSpeed, objectSpeed, skySpeed }.
 */
export function startRates(screen = {}) {
  const base = motionScale(screen.motion);
  const out = {};
  for (const channel of START_SPEED_CHANNELS) out[channel.id] = base * (channelPercent(screen[channel.key]) / 100);
  return out;
}

/** How see-through the background is, 0 (fully shown) through 100 (only the theme colour). A missing value is the 80% default. */
export function startTransparency(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 80;
  return Math.max(0, Math.min(100, n));
}

/** True when nothing in the scene would move: no need to keep drawing frames. */
export function startIsStill(rates) {
  return START_SPEED_CHANNELS.every((channel) => !(rates[channel.id] > 0));
}

/** Another scene than `current`: at random, or the next one of the list (`order` 'next'). */
export function otherScene(current, order = 'random', random = Math.random) {
  const now = startSceneId(current);
  if (order === 'next') return START_SCENE_IDS[(START_SCENE_IDS.indexOf(now) + 1) % START_SCENE_IDS.length];
  const others = START_SCENE_IDS.filter((id) => id !== now);
  return others[Math.floor(random() * others.length) % others.length];
}

/** The seconds between two automatic changes. */
export const SCENE_EVERY = { min: 5, max: 3600, def: 60 };
export function sceneEvery(value) {
  const n = Math.round(Number(value));
  return n > 0 ? Math.max(SCENE_EVERY.min, Math.min(SCENE_EVERY.max, n)) : SCENE_EVERY.def;
}

/**
 * The background of a new installation (the session key startScreen). random: another scene each time the start
 * screen opens; auto: another one `every` seconds while it is open, in `order` (random · next).
 */
export const START_SCREEN_DEFAULTS = { scene: 'repo', transparency: 80, motion: 100, cameraSpeed: 100, objectSpeed: 100, skySpeed: 100, random: false, auto: false, every: 60, order: 'random' };
