// Start screen options (DOM-free, tested in Node): the moving background's scenes, motion,
// speed, transparency, automatic change and the cards' transparency. Stored in the app
// settings (settings.js) under the keys below.

/** MySpeechMaster's four presentation scenes, then the twenty-six general ones (startScenes.js). */
export const PRESENTATION_SCENES = ['stage', 'deck', 'charts', 'spotlight'];
export const GENERAL_SCENE_IDS = [
  'aurora', 'waves', 'particles', 'constellation', 'bubbles', 'gridflow', 'flowchart', 'starfield', 'rain', 'snow',
  'fireflies', 'ripples', 'coderain', 'hexagons', 'orbits', 'lava', 'spiral', 'confetti', 'nodes', 'ribbons',
  'fireworks', 'sunburst', 'clouds', 'lowpoly', 'bokeh', 'equalizer',
];
export const START_BG_KINDS = [...PRESENTATION_SCENES, ...GENERAL_SCENE_IDS];
export const START_BG_MOTIONS = ['animated', 'still', 'off'];
export const START_BG_SPEED = { min: 25, max: 300, step: 25 };
export const START_BG_TRANSPARENCY = { min: 0, max: 90, step: 5 };
export const START_CARD_TRANSPARENCY = { min: 0, max: 80, step: 5 };
/** Automatic scene change, seconds (0 = off). */
export const START_BG_SHUFFLE = [0, 30, 60, 300];

export const START_DEFAULTS = Object.freeze({
  startBgKind: 'stage',
  startBgMotion: 'animated',
  startBgSpeed: 100,
  startBgTransparency: 0,
  startCardTransparency: 15,
  startBgShuffle: 0,
});
export const START_BG_KEYS = Object.keys(START_DEFAULTS);

/** Icon (uiIcons.js) of each scene. */
export const SCENE_ICONS = Object.freeze(Object.fromEntries(START_BG_KINDS.map((k) => [k, `bg${k[0].toUpperCase()}${k.slice(1)}`])));
export const MOTION_ICONS = Object.freeze({ animated: 'play', still: 'pause', off: 'stop' });

const clampStep = (v, { min, max, step }, d) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return d;
  return Math.min(max, Math.max(min, Math.round(n / step) * step));
};

/**
 * The start screen options from a settings getter (or plain object), with safe fallbacks.
 * The old switch `startAnim: false` (before these options) still means "still".
 */
export function startOptions(get) {
  const g = typeof get === 'function' ? get : (k) => get?.[k];
  const kind = START_BG_KINDS.includes(g('startBgKind')) ? g('startBgKind') : START_DEFAULTS.startBgKind;
  let motion = START_BG_MOTIONS.includes(g('startBgMotion')) ? g('startBgMotion') : START_DEFAULTS.startBgMotion;
  if (g('startAnim') === false && motion === 'animated') motion = 'still';
  return {
    kind,
    motion,
    speed: clampStep(g('startBgSpeed'), START_BG_SPEED, START_DEFAULTS.startBgSpeed),
    transparency: clampStep(g('startBgTransparency'), START_BG_TRANSPARENCY, START_DEFAULTS.startBgTransparency),
    cardTransparency: clampStep(g('startCardTransparency'), START_CARD_TRANSPARENCY, START_DEFAULTS.startCardTransparency),
    shuffle: START_BG_SHUFFLE.includes(Number(g('startBgShuffle'))) ? Number(g('startBgShuffle')) : START_DEFAULTS.startBgShuffle,
  };
}

/** Another scene than `current`, picked with `rnd` (0..1). */
export function otherScene(current, rnd = Math.random()) {
  const others = START_BG_KINDS.filter((k) => k !== current);
  return others[Math.min(others.length - 1, Math.floor(rnd * others.length))];
}
