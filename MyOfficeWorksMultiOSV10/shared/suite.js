// MyOfficeWorks — what the four programs share in the integrated program:
//   • the program switcher: the program's icon and name at the left of the title row open a menu with
//     the start screen and the four programs (switch in this window, or open one in a new window);
//   • the colour theme and the language (one choice for the start screen and every program);
//   • the recent files of all four programs (the start screen lists them);
//   • what to do first when the start screen started the program ("new", "open").
//
// The source is shared/suite.js; `npm run build:web` (scripts/sync-shared.mjs) copies it into each
// program (apps/docs/src/suite/, apps/speech/src/js/suite/, apps/chart/src/suite/) and a test checks
// that the copies are the same — edit only shared/suite.js.
//
// Outside MyOfficeWorks (a program's web build, its own tests) every function does nothing.

import { themeName } from './themes.js';

// A copy: the page's own is frozen, and the settings change this one (theme, language, screen change, welcome).
const info = globalThis.__OFFICEWORKS__ ? { ...globalThis.__OFFICEWORKS__ } : null;
const internals = () => globalThis.__TAURI_INTERNALS__;

/** True inside MyOfficeWorks (the desktop program). */
export const inSuite = () => Boolean(info && internals());
export const suiteInfo = () => info;

const call = (command, args = {}) => (inSuite() ? internals().invoke(`plugin:officeworks|${command}`, args) : Promise.resolve(null));

/**
 * What the system clipboard holds — { text, html, picture } (picture: a PNG data URL or null) — or null outside
 * the program. The functions run one at a time, so what one copies reaches the next through it.
 */
export const readClipboard = () => call('clipboard').catch(() => null);

/** The start screen's name of an example file, or null: every function names the examples it opens the same way. */
export const exampleName = (path) => call('example_name', { path }).catch(() => null);

// ───────────────────────── preferences

/** The suite's colour theme id (the start screen's list, "system" or "custom"), or null. */
export const suiteTheme = () => info?.theme ?? null;
/** "ko" / "en", or null when nobody chose one yet. */
export const suiteLanguage = () => info?.language ?? null;

/** Stores the theme and / or the language for the start screen and the other programs. */
export function savePrefs({ theme, language } = {}) {
  if (info && theme) info.theme = theme;
  if (info && language) info.language = language;
  queueMicrotask(refreshStatus);
  return call('set_prefs', { theme: theme ?? null, language: language ?? null }).catch(() => null);
}

/** A file the program opened or saved: the start screen lists it under recent files. */
export function addRecent(path) {
  if (!path || typeof path !== 'string') return Promise.resolve(null);
  return call('recent_add', { path }).catch(() => null);
}

/** What the program does first ("new", "open", "start" or null) — once. */
export const takeAction = () => call('take_action').catch(() => null);

// MySpeechMaster has a theme list of its own: the nearest of its themes for each suite theme, and back.
export const SPEECH_THEME = {
  light: 'light', ocean: 'sky', forest: 'everforest-light', sunset: 'sand', solarized: 'solarized-light', sepia: 'paper',
  lavender: 'lavender', rose: 'sakura', mint: 'mint', sand: 'sand', sky: 'sky', peach: 'rose-pine-dawn', lime: 'everforest-light',
  coral: 'sakura', paper: 'paper', grape: 'lavender', honey: 'gruvbox-light', cloud: 'github-light', blossom: 'sakura', teal: 'mint',
  dark: 'dark', midnight: 'midnight', nord: 'nord', dracula: 'dracula', contrast: 'github-dark', monokai: 'monokai', onedark: 'one-dark',
  gruvbox: 'gruvbox-dark', tokyo: 'tokyo-night', deepocean: 'material-ocean', forestnight: 'everforest-dark', wine: 'rose-pine',
  slate: 'oceanic-next', cocoa: 'ayu-dark', neon: 'synthwave', deeppurple: 'catppuccin-mocha', carbon: 'carbon', ambernight: 'night-owl',
  tealnight: 'cobalt', rosenight: 'rose-pine', system: 'system',
};
const SPEECH_ONLY = {
  'solarized-dark': 'deepocean', 'github-light': 'cloud', 'nord-light': 'cloud', 'catppuccin-latte': 'lavender', 'one-light': 'light',
  'tokyo-day': 'sky', 'quiet-light': 'paper', 'material-lighter': 'light', 'slate-light': 'cloud', 'gruvbox-light': 'honey',
};
/** The suite theme for one of MySpeechMaster's themes (null: keep the suite's). */
export function suiteThemeForSpeech(id) {
  // Several suite themes share one MySpeechMaster theme (sepia and paper are both "paper"): the suite's
  // current theme stays when it already gives this one (else MySpeechMaster would turn paper into sepia).
  const current = info?.theme;
  if (current && SPEECH_THEME[current] === id) return current;
  if (SPEECH_ONLY[id]) return SPEECH_ONLY[id];
  return Object.keys(SPEECH_THEME).find((key) => SPEECH_THEME[key] === id) ?? null;
}

// ───────────────────────── the screen change (one for the whole program)
//
// Between the start screen and a function, and from one function to another, what lies beside the title
// row (the tool bars, the work area, the status bar) moves as one plane in depth. The window that goes
// stays as it is; the program hands a picture of it to the window that comes, which shows the picture from
// its first paint and then plays both halves at once (the picture turns away, its own page comes in): the
// screen is never empty. The title row stays: it is the program's frame. The kind, length, ease and depth are one setting (suite.json),
// chosen on the start screen or in the documents function's settings.

export const TRANSITION_MOVES = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide'];
export const TRANSITION_KINDS = [...TRANSITION_MOVES, 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
export const TRANSITION_EASING = {
  smooth: 'cubic-bezier(.45,.05,.25,1)',
  soft: 'ease-in-out',
  snappy: 'cubic-bezier(.2,.8,.2,1)',
  spring: 'cubic-bezier(.34,1.45,.55,1)',
  linear: 'linear',
};
export const TRANSITION_PERSPECTIVE = { near: 900, normal: 1600, far: 2600 };

let lastRandom = '';
/** The kind to play now: 'random' picks one of the movements (never the same twice in a row). */
export function resolveTransition(kind) {
  if (kind !== 'random') return TRANSITION_KINDS.includes(kind) ? kind : 'flip';
  const choices = TRANSITION_MOVES.filter((k) => k !== lastRandom);
  lastRandom = choices[Math.floor(Math.random() * choices.length)];
  return lastRandom;
}

/**
 * [leaving, coming]: keyframes for the layer going away and the one arriving. `z` scales the
 * distances in depth (1 for the window; less for a small preview).
 */
export function transitionFrames(kind, back, z = 1) {
  const s = back ? -1 : 1;
  const d = (px) => `${Math.round(px * z)}px`;
  switch (kind) {
    case 'flip': return [
      [{ transform: 'rotateY(0deg)', opacity: 1 }, { transform: `rotateY(${-90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: `rotateY(${-180 * s}deg)`, opacity: 0 }],
      [{ transform: `rotateY(${180 * s}deg)`, opacity: 0 }, { transform: `rotateY(${90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: 'rotateY(0deg)', opacity: 1 }],
    ];
    case 'flipUp': return [
      [{ transform: 'rotateX(0deg)', opacity: 1 }, { transform: `rotateX(${90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: `rotateX(${180 * s}deg)`, opacity: 0 }],
      [{ transform: `rotateX(${-180 * s}deg)`, opacity: 0 }, { transform: `rotateX(${-90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: 'rotateX(0deg)', opacity: 1 }],
    ];
    case 'cube': return [
      [{ transform: 'rotateY(0deg)', transformOrigin: back ? '0% 50%' : '100% 50%', filter: 'brightness(1)' }, { transform: `rotateY(${-90 * s}deg)`, transformOrigin: back ? '0% 50%' : '100% 50%', filter: 'brightness(.6)' }],
      [{ transform: `rotateY(${90 * s}deg)`, transformOrigin: back ? '100% 50%' : '0% 50%', filter: 'brightness(.6)' }, { transform: 'rotateY(0deg)', transformOrigin: back ? '100% 50%' : '0% 50%', filter: 'brightness(1)' }],
    ];
    case 'cubeUp': return [
      [{ transform: 'rotateX(0deg)', transformOrigin: back ? '50% 100%' : '50% 0%', filter: 'brightness(1)' }, { transform: `rotateX(${90 * s}deg)`, transformOrigin: back ? '50% 100%' : '50% 0%', filter: 'brightness(.6)' }],
      [{ transform: `rotateX(${-90 * s}deg)`, transformOrigin: back ? '50% 0%' : '50% 100%', filter: 'brightness(.6)' }, { transform: 'rotateX(0deg)', transformOrigin: back ? '50% 0%' : '50% 100%', filter: 'brightness(1)' }],
    ];
    case 'carousel': return [
      [{ transform: `translateX(0) translateZ(0) rotateY(0deg)`, opacity: 1 }, { transform: `translateX(${-55 * s}%) translateZ(${d(-700)}) rotateY(${-60 * s}deg)`, opacity: 0.85, offset: 0.5 }, { transform: `translateX(${-110 * s}%) translateZ(${d(-300)}) rotateY(${-90 * s}deg)`, opacity: 0 }],
      [{ transform: `translateX(${110 * s}%) translateZ(${d(-300)}) rotateY(${90 * s}deg)`, opacity: 0 }, { transform: `translateX(${55 * s}%) translateZ(${d(-700)}) rotateY(${60 * s}deg)`, opacity: 0.85, offset: 0.5 }, { transform: 'translateX(0) translateZ(0) rotateY(0deg)', opacity: 1 }],
    ];
    case 'door': return [
      [{ transform: 'rotateY(0deg)', transformOrigin: '0% 50%', opacity: 1 }, { transform: 'rotateY(-105deg)', transformOrigin: '0% 50%', opacity: 0.2 }],
      [{ transform: `translateZ(${d(-260)})`, opacity: 0.4, filter: 'brightness(.7)' }, { transform: 'translateZ(0)', opacity: 1, filter: 'brightness(1)' }],
    ];
    case 'swing': return [
      [{ transform: 'rotateX(0deg)', transformOrigin: '50% 0%', opacity: 1 }, { transform: 'rotateX(100deg)', transformOrigin: '50% 0%', opacity: 0.15 }],
      [{ transform: `translateZ(${d(-320)}) translateY(6%)`, opacity: 0.3, filter: 'brightness(.7)' }, { transform: 'translateZ(0) translateY(0)', opacity: 1, filter: 'brightness(1)' }],
    ];
    case 'page': return [
      [{ transform: 'rotateY(0deg) skewY(0deg)', transformOrigin: back ? '100% 50%' : '0% 50%', opacity: 1, filter: 'brightness(1)' }, { transform: `rotateY(${back ? 120 : -120}deg) skewY(${back ? -4 : 4}deg)`, transformOrigin: back ? '100% 50%' : '0% 50%', opacity: 0, filter: 'brightness(.55)' }],
      [{ transform: 'scale(.96)', opacity: 0.5, filter: 'brightness(.75)' }, { transform: 'scale(1)', opacity: 1, filter: 'brightness(1)' }],
    ];
    case 'fold': return [
      [{ transform: 'rotateX(0deg)', transformOrigin: '50% 100%', opacity: 1 }, { transform: 'rotateX(-92deg)', transformOrigin: '50% 100%', opacity: 0.3 }],
      [{ transform: 'rotateX(92deg)', transformOrigin: '50% 0%', opacity: 0.3 }, { transform: 'rotateX(0deg)', transformOrigin: '50% 0%', opacity: 1 }],
    ];
    case 'zoom': return [
      [{ transform: 'translateZ(0)', opacity: 1 }, { transform: `translateZ(${d(back ? -600 : 420)})`, opacity: 0 }],
      [{ transform: `translateZ(${d(back ? 420 : -600)})`, opacity: 0 }, { transform: 'translateZ(0)', opacity: 1 }],
    ];
    case 'tilt': return [
      [{ transform: 'rotateX(0deg) translateY(0) translateZ(0)', transformOrigin: '50% 100%', opacity: 1 }, { transform: `rotateX(55deg) translateY(30%) translateZ(${d(-400)})`, transformOrigin: '50% 100%', opacity: 0 }],
      [{ transform: `rotateX(-35deg) translateY(-12%) translateZ(${d(-300)})`, transformOrigin: '50% 0%', opacity: 0 }, { transform: 'rotateX(0deg) translateY(0) translateZ(0)', transformOrigin: '50% 0%', opacity: 1 }],
    ];
    case 'spin': return [
      [{ transform: 'rotateZ(0deg) translateZ(0)', opacity: 1 }, { transform: `rotateZ(${-200 * s}deg) translateZ(${d(-1400)})`, opacity: 0 }],
      [{ transform: `rotateZ(${160 * s}deg) translateZ(${d(-1400)})`, opacity: 0 }, { transform: 'rotateZ(0deg) translateZ(0)', opacity: 1 }],
    ];
    case 'slide': return [
      [{ transform: 'translateX(0) translateZ(0) rotateY(0deg)', opacity: 1 }, { transform: `translateX(${-30 * s}%) translateZ(${d(-500)}) rotateY(${25 * s}deg)`, opacity: 0.6, offset: 0.45 }, { transform: `translateX(${-80 * s}%) translateZ(${d(-700)}) rotateY(${35 * s}deg)`, opacity: 0 }],
      [{ transform: `translateX(${100 * s}%) translateZ(0) rotateY(0deg)`, opacity: 1 }, { transform: 'translateX(0) translateZ(0) rotateY(0deg)', opacity: 1 }],
    ];
    default: return null;
  }
}

/** The program's screen change: { kind, duration, ease, depth }. */
export const suiteTransition = () => ({
  kind: TRANSITION_KINDS.includes(info?.transition) ? info.transition : 'flip',
  duration: Number(info?.transitionMs) || 650,
  ease: TRANSITION_EASES.includes(info?.transitionEase) ? info.transitionEase : 'smooth',
  depth: TRANSITION_DEPTHS.includes(info?.transitionDepth) ? info.transitionDepth : 'normal',
});

/** The start screen shows its welcome window when the program starts. */
export const welcomeOn = () => info?.welcome !== false;
/** Stores whether the start screen shows its welcome window when the program starts. */
export function saveWelcome(on) {
  if (!info) return Promise.resolve(null);
  info.welcome = Boolean(on);
  return call('set_prefs', { theme: null, language: null, welcome: Boolean(on) }).catch(() => null);
}

/** Stores the screen change for the start screen and every function. */
export function saveTransition({ kind, duration, ease, depth } = {}) {
  if (!info) return Promise.resolve(null);
  if (kind) info.transition = kind;
  if (duration) info.transitionMs = duration;
  if (ease) info.transitionEase = ease;
  if (depth) info.transitionDepth = depth;
  return call('set_prefs', { theme: null, language: null, transition: kind ?? null, transitionMs: duration ?? null, transitionEase: ease ?? null, transitionDepth: depth ?? null }).catch(() => null);
}

/** What moves: everything beside the title row that takes part in the layout (overlays stay). */
function stageParts() {
  const title = document.querySelector('#menubar');
  if (!title?.parentElement) return [];
  return [...title.parentElement.children].filter((el) => {
    if (el === title || el.id === 'window-controls' || el.classList.contains('resize-grip') || /^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName)) return false;
    const css = getComputedStyle(el);
    if (css.position === 'fixed' || css.position === 'absolute' || css.display === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= title.getBoundingClientRect().bottom - 1;
  });
}

let partsRunning = null;
/** Kinds whose arriving screen passes over the one that goes (the others: the one that goes stays on top). */
const COMING_ON_TOP = new Set(['slide']);

/** The layer that shows a picture of the screen that goes, beside the title row. */
function pictureLayer(url) {
  const layer = document.createElement('div');
  layer.id = 'ow-snapshot';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;left:0;right:0;top:34px;bottom:0;z-index:2147483000;pointer-events:none;overflow:hidden;';
  // An image decoded in the paint that first shows it (a large background is otherwise drawn a frame or two later).
  const image = document.createElement('img');
  image.decoding = 'sync';
  image.alt = '';
  image.src = url;
  image.style.cssText = 'position:absolute;left:0;top:-34px;width:100vw;height:100vh;display:block;max-width:none;';
  layer.appendChild(image);
  document.documentElement.appendChild(layer);
  return layer;
}

/**
 * Plays the change: `leaving` (the picture of the screen that goes) turns away while `coming` (the parts
 * beside the title row) comes in, both at once, about one point in depth (the middle of the parts), so the
 * screen is never empty. Either list may be empty.
 */
async function playChange({ leaving = [], coming = [], back = false }) {
  const { kind, duration, ease, depth } = suiteTransition();
  const move = resolveTransition(kind);
  const pair = transitionFrames(move, back);
  const layers = [...leaving.map((el) => [el, 0]), ...coming.map((el) => [el, 1])];
  if (!pair || !layers.length || typeof layers[0][0].animate !== 'function') return null;
  const rects = layers.map(([el]) => el.getBoundingClientRect());
  const left = Math.min(...rects.map((r) => r.left)), top = Math.min(...rects.map((r) => r.top));
  const width = Math.max(...rects.map((r) => r.right)) - left, height = Math.max(...rects.map((r) => r.bottom)) - top;
  const cx = left + width / 2, cy = top + height * 0.45;
  const perspective = TRANSITION_PERSPECTIVE[depth] ?? TRANSITION_PERSPECTIVE.normal;
  const px = (value, size) => `${(parseFloat(value) * size) / 100}px`;
  const options = { duration, easing: TRANSITION_EASING[ease] ?? TRANSITION_EASING.smooth, fill: 'both' };
  partsRunning?.forEach((a) => a.cancel());
  // The title row is the frame: it stays above the moving parts.
  const title = document.querySelector('#menubar');
  if (title && getComputedStyle(title).position === 'static') title.style.position = 'relative';
  if (title) title.style.zIndex = '50';
  for (const el of leaving) el.style.zIndex = COMING_ON_TOP.has(move) ? '-1' : '2147483000';
  const animations = layers.map(([el, half], i) => {
    const r = rects[i];
    const keyframes = pair[half].map(({ transform = '', transformOrigin = '50% 45%', ...rest }) => {
      // The turn's own pivot (an edge for a door, the middle for a flip), seen from the shared middle.
      const [fx, fy] = transformOrigin.split(' ').map((v) => parseFloat(v) / 100);
      const dx = left + fx * width - cx, dy = top + fy * height - cy;
      const moved = transform.replace(/translateX\((-?[\d.]+)%\)/g, (_, n) => `translateX(${px(n, width)})`).replace(/translateY\((-?[\d.]+)%\)/g, (_, n) => `translateY(${px(n, height)})`);
      return { ...rest, transformOrigin: `${cx - r.left}px ${cy - r.top}px`, transform: `perspective(${perspective}px) translate(${dx}px, ${dy}px) ${moved} translate(${-dx}px, ${-dy}px)` };
    });
    // The arriving parts end exactly as the page is: no transform, no filter. Their last frame was a 3D
    // transform equal to none, which draws the parts a little soft, and they turned sharp again a frame
    // after the change (seen as a second drawing of the window).
    if (half === 1) {
      const last = keyframes[keyframes.length - 1];
      last.transform = 'none';
      if ('filter' in last) last.filter = 'none';
    }
    el.style.backfaceVisibility = 'hidden';
    return el.animate(keyframes, options);
  });
  partsRunning = animations;
  await Promise.all(animations.map((a) => a.finished.catch(() => {})));
  for (const a of animations) a.cancel();
  for (const el of coming) el.style.backfaceVisibility = '';
  for (const el of leaving) el.remove();
  if (title) title.style.zIndex = '';
  if (partsRunning === animations) partsRunning = null;
  return move;
}

let arrived = false;
let markReady = () => {};
const pageReady = new Promise((resolve) => { markReady = resolve; });
/**
 * The function (or the start screen) has put up what it was asked for — the new document, the example — and the
 * screen change may play: before this the page can still show a passing state (a start page, an empty frame).
 */
export function ready() { markReady(); }

/** This window took another's place: the change from its picture to this page, once the page is built. */
function arrive() {
  const root = document.documentElement;
  // Only a window started in another's place (not a reload of the page, not the program's other windows).
  if (arrived || !info?.enter || !root.classList.contains('ow-arrive')) return;
  arrived = true;
  const go = async () => {
    const waited = performance.now();
    await Promise.race([pageReady, new Promise((resolve) => setTimeout(resolve, 5000))]);
    // …and the window it replaced has gone (never while this one is still fading in over it).
    await Promise.race([call('handover').catch(() => {}), new Promise((resolve) => setTimeout(resolve, 5000))]);
    await document.fonts?.ready?.catch?.(() => {});
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const picture = document.getElementById('ow-snapshot');
    // The picture covered the title row as well while the page was built; from here only what lies beside it.
    if (picture) {
      picture.style.top = '34px';
      picture.style.zIndex = '2147483000';
      const image = picture.querySelector('img');
      if (image) image.style.top = '-34px';
    }
    const coming = stageParts();
    // For the tests: what the change had to work with, and when it played.
    const record = globalThis.__officeworksChange = { picture: Boolean(picture), parts: coming.length, waited: Math.round(performance.now() - waited), started: performance.now(), move: null, ended: null };
    const playing = playChange({ leaving: picture ? [picture] : [], coming, back: info.enter === 'back' });
    root.classList.remove('ow-arrive');
    record.move = await playing;
    record.ended = performance.now();
    if (!record.move) picture?.remove();
  };
  if (document.readyState === 'complete') setTimeout(go, 30); else addEventListener('load', () => setTimeout(go, 30), { once: true });
}

/** Plays the screen change on this window, from a picture of it to itself (the settings' preview). */
export async function previewTransition() {
  if (partsRunning || !inSuite()) return;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const url = await call('snapshot').catch(() => null);
  if (!url) return;
  const picture = pictureLayer(url);
  if (!(await playChange({ leaving: [picture], coming: stageParts() }))) picture.remove();
}

/** A screen change is on screen now (the tests wait for its end). */
export const suiteTransitionRunning = () => Boolean(partsRunning) || document.documentElement.classList.contains('ow-arrive');

// ───────────────────────── switching programs

let leaveHandler = null;
/** handler() → true when the program may close (it has asked about unsaved work); called before a switch. */
export function onLeave(handler) { leaveHandler = handler; }

/**
 * Goes to `target` ("home", "docs", "speech", "chart"): in this window after the program's own
 * "save changes?" questions, or (newWindow) in a window of its own, this program staying.
 */
export async function leaveTo(target, { newWindow = false, files = [], action = null } = {}) {
  if (!inSuite()) return false;
  if (!newWindow && leaveHandler && !(await leaveHandler())) return false;
  // In this window's place: the program takes a picture of this window (menus closed first), and the next
  // window plays the change from that picture to its own page.
  if (!newWindow) await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  // While the next window starts (1–3 s): a busy cursor and a moving line under the title row, so the click is
  // seen to have been taken. Shown after the picture is taken (at once), so the picture never has them.
  const busy = newWindow ? 0 : setTimeout(() => document.documentElement.classList.add('ow-leaving'), 300);
  try {
    await call('switch_to', { target, files, action, newWindow });
    return true;
  } catch (error) {
    console.error('[MyOfficeWorks] switch failed', error);
    return false;
  } finally {
    clearTimeout(busy);
    document.documentElement.classList.remove('ow-leaving');
  }
}

// ───────────────────────── the switcher menu

const WORDS = {
  ko: { home: '시작 화면', homeTip: 'MyOfficeWorks 시작 화면으로 (지금 기능은 닫힘)', newWindow: '새 창에서 열기', current: '사용 중', switchTip: '이 창에서 바꾸기 (지금 기능은 닫힘)', docs: '문서', speech: '발표 자료', chart: '차트', diagram: '도형', title: 'MyOfficeWorks 기능 바꾸기',
    names: { docs: '문서 만들기', speech: '발표 자료 만들기', chart: '차트 만들기', diagram: '도형 만들기' } },
  en: { home: 'Start screen', homeTip: 'To the MyOfficeWorks start screen (this function closes)', newWindow: 'Open in a new window', current: 'In use', switchTip: 'Switch in this window (this function closes)', docs: 'Documents', speech: 'Presentations', chart: 'Charts', diagram: 'Diagrams', title: 'Switch MyOfficeWorks functions',
    names: { docs: 'Create documents', speech: 'Create presentations', chart: 'Create charts', diagram: 'Create diagrams' } },
};

/** The programs' small icons: a window in the program's colour with its white mark (as the suite icon). */
const GLYPH = {
  docs: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="2" y="3.5" width="20" height="17" rx="4" fill="#2f74e6"/><path d="M6.5 9h11M6.5 12h11M6.5 15h7" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
  speech: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="2" y="3.5" width="20" height="17" rx="4" fill="#f2792f"/><circle cx="12" cy="7.4" r="1.1" fill="#fff"/><rect x="8.2" y="9.2" width="7.6" height="1.6" rx=".8" fill="#fff"/><path d="M9.1 11.6h5.8l-.8 5H9.9z" fill="#fff"/><rect x="8" y="17" width="8" height="1.1" rx=".55" fill="#fff"/></svg>',
  chart: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="2" y="3.5" width="20" height="17" rx="4" fill="#22b373"/><rect x="7" y="12.5" width="2.6" height="4.5" rx=".7" fill="#fff"/><rect x="10.7" y="10" width="2.6" height="7" rx=".7" fill="#fff"/><rect x="14.4" y="7.2" width="2.6" height="9.8" rx=".7" fill="#fff"/></svg>',
  diagram: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="2" y="3.5" width="20" height="17" rx="4" fill="#e0428a"/><rect x="5.8" y="7" width="5.4" height="3.8" rx=".9" fill="#fff"/><rect x="12.8" y="13.2" width="5.4" height="3.8" rx=".9" fill="#fff"/><path d="M8.5 10.8v4.3h4.3" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3.5 11 12 4l8.5 7" fill="none" stroke="#e67e22" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 10v9.5h4.5v-5h3v5H18V10" fill="none" stroke="#e67e22" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  open: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="3.5" y="6.5" width="14" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 13 20 4m-5.5 0H20v5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="#30a46c" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
export const programGlyph = (id) => GLYPH[id] ?? '';
/** The name of one of the four functions, as the start screen and the switcher show it. */
export const programName = (id, lang = language()) => (WORDS[lang === 'en' ? 'en' : 'ko'] ?? WORDS.ko).names[id] ?? id;

const CSS = `
[data-suite-switcher] { cursor: pointer; border-radius: 8px; app-region: no-drag; -webkit-app-region: no-drag; }
[data-suite-switcher] * { app-region: no-drag; -webkit-app-region: no-drag; }
[data-suite-switcher]:hover { background: var(--ow-hover); }
[data-suite-switcher]:focus-visible { outline: 2px solid var(--ow-accent); outline-offset: 1px; }
.ow-menu { position: fixed; z-index: 2147483000; min-width: 300px; padding: 6px; border-radius: 12px;
  background: var(--ow-surface); color: var(--ow-text); border: 1px solid var(--ow-border);
  box-shadow: 0 14px 38px rgba(0,0,0,.28), 0 2px 6px rgba(0,0,0,.12);
  font: 13px/1.35 "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", system-ui, sans-serif; }
.ow-menu-head { display: flex; align-items: center; gap: 8px; padding: 6px 8px 8px; color: var(--ow-muted); font-size: 12px; }
.ow-menu-head b { color: var(--ow-text); font-size: 13px; }
.ow-menu-sep { height: 1px; margin: 4px 6px; background: var(--ow-border); }
.ow-row { display: grid; grid-template-columns: 28px 1fr auto 30px; align-items: center; gap: 6px; min-height: 36px; padding: 0 4px 0 8px; border-radius: 8px; }
.ow-row[data-home] { grid-template-columns: 28px 1fr; }
.ow-row:hover, .ow-row.ow-focus { background: var(--ow-hover); }
.ow-row .ow-glyph { display: flex; align-items: center; justify-content: center; }
.ow-row .ow-name { display: flex; flex-direction: column; min-width: 0; white-space: nowrap; }
.ow-row .ow-kind { color: var(--ow-muted); font-size: 11.5px; }
.ow-row .ow-state { display: flex; align-items: center; gap: 3px; color: var(--ow-muted); font-size: 11.5px; white-space: nowrap; }
.ow-row button.ow-new { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: var(--ow-muted); cursor: pointer; }
.ow-row button.ow-new:hover { background: var(--ow-surface); color: var(--ow-accent); box-shadow: inset 0 0 0 1px var(--ow-border); }
.ow-row.ow-busy { opacity: .55; pointer-events: none; }
`;


// ───────────────────────── one window frame for every program
// The title row is 34 px high in the start screen and in all four programs, with the window buttons
// (46 × 34) at its right end and, just left of them, the three panel buttons (left · bottom · right,
// 32 × 28, blue). Theme · language · settings · about are never in the title row: they sit at the right
// end of the tool bar below it, in the same place in every program (and in the start screen's bar).
// Each program's own class names are listed (MyDocs, MyChartMaster, MyDiagram, MySpeechMaster, start screen).
const CHROME = `
html[data-ow-frame] #menubar { height: 34px !important; min-height: 34px !important; max-height: 34px; box-sizing: border-box; padding-top: 0 !important; padding-bottom: 0 !important; }
html[data-ow-frame] #menubar .window-controls, html[data-ow-frame] #menubar .win-controls { display: flex; align-self: stretch; align-items: stretch; height: 34px; margin: 0 !important; flex: none; }
html[data-ow-frame] #menubar .window-controls .window-button, html[data-ow-frame] #menubar .win-controls .win-button,
html[data-ow-frame] #window-controls button { width: 46px !important; height: 34px !important; border-radius: 0 !important; }
html[data-ow-frame] #window-controls { height: 34px; }
html[data-ow-frame] .titlebar-panels, html[data-ow-frame] #menubar .panel-toggles, html[data-ow-frame] .menubar-panels {
  display: inline-flex; align-items: center; align-self: center; gap: 2px; height: 28px; margin: 0 6px 0 0 !important; padding: 0 !important; flex: none; }
html[data-ow-frame] .titlebar-panels .titlebar-button, html[data-ow-frame] #menubar .panel-toggles .window-button,
html[data-ow-frame] #menubar .panel-toggles .win-button, html[data-ow-frame] .menubar-panels .menubar-panel-btn {
  display: inline-grid; place-items: center; width: 32px !important; height: 28px !important; padding: 0; margin: 0;
  border: 1px solid transparent; border-radius: 6px !important; background: none; cursor: pointer; }
html[data-ow-frame] .titlebar-panels .titlebar-button .icon, html[data-ow-frame] #menubar .panel-toggles .icon, html[data-ow-frame] .menubar-panels .menubar-panel-btn svg {
  width: 17px !important; height: 17px !important; color: var(--tone-blue, #2563eb) !important; }
html[data-ow-frame] .titlebar-panels .titlebar-button:hover, html[data-ow-frame] #menubar .panel-toggles button:hover:not(:disabled), html[data-ow-frame] .menubar-panels .menubar-panel-btn:hover {
  background: var(--ow-hover) !important; }
html[data-ow-frame] .titlebar-panels .titlebar-button.active, html[data-ow-frame] #menubar .panel-toggles button.active, html[data-ow-frame] .menubar-panels .menubar-panel-btn.on {
  background: color-mix(in srgb, var(--tone-blue, #2563eb) 14%, transparent) !important; border-color: color-mix(in srgb, var(--tone-blue, #2563eb) 30%, transparent) !important; }
html[data-ow-frame] #menubar .panel-toggles button:disabled { opacity: .45; }
/* the panel buttons end 8 px left of the window buttons in every program (the title rows' gaps differ) */
html[data-ow-frame] #menubar .panel-toggles:has(> .window-button) { margin-right: 6px !important; }
html[data-ow-frame] body.frameless #menubar { padding-right: 0 !important; }
html[data-ow-frame] .menubar-panels { margin-right: 6px !important; }
/* The program's icon, name and version at the left of the title row: the same in every function */
html[data-ow-frame] #menubar .app-brand, html[data-ow-frame] #app-brand { display: inline-flex !important; align-items: center; align-self: center; gap: 7px !important;
  height: 28px; padding: 0 12px 0 4px !important; margin: 0 4px 0 0 !important; border-right: 1px solid var(--ow-border); flex: none; white-space: nowrap; }
html[data-ow-frame] #menubar > #app-brand { margin-left: 4px !important; } /* its title row starts 4 px further left */
html[data-ow-frame] #menubar .app-brand img, html[data-ow-frame] #app-brand img { width: 20px !important; height: 20px !important; flex: none; }
html[data-ow-frame] #menubar .app-brand .app-brand-name, html[data-ow-frame] #menubar .app-brand > b, html[data-ow-frame] #app-brand .app-brand-name {
  font-size: 13px !important; font-weight: 700 !important; color: var(--ow-text); }
html[data-ow-frame] #menubar .app-brand .app-brand-version, html[data-ow-frame] #menubar .app-brand .app-version, html[data-ow-frame] #app-brand .app-brand-ver {
  font-size: 11px !important; font-weight: 400 !important; color: var(--ow-muted); }
/* The menu bar: every function's menus are the same size, 2 px apart, with one separator after 홈 (home) */
html[data-ow-frame] #menubar, html[data-ow-frame] #menubar .menubar-menus { gap: 2px !important; }
html[data-ow-frame] #menubar .menubar-item:not([hidden]), html[data-ow-frame] #menubar .menubar-btn:not([hidden]):not(#menubar-more):not(.mb-overflow) { display: inline-flex; }
html[data-ow-frame] #menubar .menubar-item, html[data-ow-frame] #menubar .menubar-btn {
  align-items: center; align-self: center; flex: none; height: 26px !important; padding: 0 9px !important; gap: 6px !important;
  margin: 0 !important; border-radius: 6px !important; font-size: 13px !important; line-height: 1 !important; white-space: nowrap; }
html[data-ow-frame] #menubar .menubar-item .icon, html[data-ow-frame] #menubar .menubar-btn .mb-ico svg, html[data-ow-frame] #menubar .menubar-btn > svg { width: 15px !important; height: 15px !important; }
html[data-ow-frame] #menubar .menubar-sep { display: inline-block !important; flex: none; align-self: center; width: 1px !important; height: 18px !important;
  margin: 0 4px !important; padding: 0 !important; background: var(--ow-border) !important; border: 0 !important; }
/* the documents', charts' and diagrams' tight menu bar keeps the same menus (only the chart's project name narrows) */
html[data-ow-frame] #menubar.tight .app-brand-project { width: 100px !important; }
/* the presentations function's right end of the tool bar: the same 30 px buttons, 8 px from the window's edge, as the others */
html[data-ow-frame] .ow-toolbar-end { gap: 1px; margin-right: 0; }
html[data-ow-frame] .ow-toolbar-end > .toolbar-btn { width: 30px !important; min-width: 30px !important; }
html[data-ow-frame] .ow-toolbar-end > .toolbar-btn.caret-btn { width: 16px !important; min-width: 16px !important; }
/* The tool bars of every function: one row height, one button, one separator (the documents function's measures) */
html[data-ow-frame] #toolbar .tool-sep { margin: 0 5px !important; }
html[data-ow-frame] body.frameless #menubar { border-bottom: 0 !important; }
html[data-ow-frame] body.frameless #toolbar { height: 40px !important; min-height: 40px !important; padding: 0 8px 4px !important; box-sizing: border-box !important;
  gap: 1px !important; border-bottom: 1px solid color-mix(in srgb, var(--ow-border) 62%, transparent) !important; }
html[data-ow-frame] body.frameless #format-bar { height: 39px !important; min-height: 39px !important; padding-left: 6px !important; box-sizing: border-box !important; }
html[data-ow-frame] body.frameless .toolbar-btn { width: 30px; height: 30px !important; border-radius: 8px !important; }
html[data-ow-frame] body.frameless .toolbar-btn.wide, html[data-ow-frame] body.frameless .toolbar-btn.play { width: auto; }
html[data-ow-frame] body.frameless .toolbar-btn.split-main { border-radius: 8px 0 0 8px !important; }
html[data-ow-frame] body.frameless .toolbar-btn.split-arrow { width: 14px !important; border-radius: 0 8px 8px 0 !important; }
html[data-ow-frame] body.frameless .toolbar-btn.split-arrow svg { width: 10px !important; height: 10px !important; }
html[data-ow-frame] body.frameless .toolbar-btn:hover:not(:disabled):not(.play) { background: var(--ow-hover) !important; }
html[data-ow-frame] body.frameless .toolbar-btn.active { background: var(--ow-hover) !important; box-shadow: inset 0 0 0 1px var(--ow-accent) !important; }
html[data-ow-frame] body.frameless .toolbar-sep { width: 1px !important; height: 20px !important; margin: 0 5px !important; flex: none;
  background: color-mix(in srgb, var(--ow-border) 62%, transparent) !important; }
/* The presentations function's line icons (editor/suiteIcons.js): the same shades as in the other functions */
html[data-ow-icons="light"] { --tone-blue: #2563eb; --tone-sky: #0284c7; --tone-indigo: #4f46e5; --tone-purple: #9333ea; --tone-pink: #db2777; --tone-red: #dc2626; --tone-orange: #ea580c; --tone-amber: #b86e00; --tone-yellow: #a16207; --tone-green: #16a34a; --tone-teal: #0d9488; --tone-cyan: #0891b2; --tone-slate: #526075; --tone-brown: #92400e; }
html[data-ow-icons="dark"] { --tone-blue: #60a5fa; --tone-sky: #38bdf8; --tone-indigo: #a5b4fc; --tone-purple: #c084fc; --tone-pink: #f472b6; --tone-red: #f87171; --tone-orange: #fb923c; --tone-amber: #fbbf24; --tone-yellow: #facc15; --tone-green: #4ade80; --tone-teal: #2dd4bf; --tone-cyan: #22d3ee; --tone-slate: #a8b3c4; --tone-brown: #d6a26b; }
html[data-ow-icons] .icon[data-tone="blue"] { color: var(--tone-blue) !important; }
html[data-ow-icons] .icon[data-tone="sky"] { color: var(--tone-sky) !important; }
html[data-ow-icons] .icon[data-tone="indigo"] { color: var(--tone-indigo) !important; }
html[data-ow-icons] .icon[data-tone="purple"] { color: var(--tone-purple) !important; }
html[data-ow-icons] .icon[data-tone="pink"] { color: var(--tone-pink) !important; }
html[data-ow-icons] .icon[data-tone="red"] { color: var(--tone-red) !important; }
html[data-ow-icons] .icon[data-tone="orange"] { color: var(--tone-orange) !important; }
html[data-ow-icons] .icon[data-tone="amber"] { color: var(--tone-amber) !important; }
html[data-ow-icons] .icon[data-tone="yellow"] { color: var(--tone-yellow) !important; }
html[data-ow-icons] .icon[data-tone="green"] { color: var(--tone-green) !important; }
html[data-ow-icons] .icon[data-tone="teal"] { color: var(--tone-teal) !important; }
html[data-ow-icons] .icon[data-tone="cyan"] { color: var(--tone-cyan) !important; }
html[data-ow-icons] .icon[data-tone="slate"] { color: var(--tone-slate) !important; }
html[data-ow-icons] .icon[data-tone="brown"] { color: var(--tone-brown) !important; }
html[data-ow-icons] svg.icon[data-icon] { fill: none !important; stroke: currentColor !important; }
html[data-ow-icons] #window-controls button svg.icon { width: 15px !important; height: 15px !important; }
html[data-ow-icons] #window-controls button:hover { background: var(--ow-hover) !important; }
html[data-ow-icons] #window-controls #win-close:hover { background: #c42b1c !important; }
html[data-ow-icons] #window-controls #win-close:hover svg.icon { color: #fff !important; }
html[data-ow-icons] svg.icon[data-wash] > :first-child { fill: color-mix(in srgb, currentColor 16%, transparent) !important; }
/* Leaving for another function: the next window is starting. Only the cursor says so: the screen itself stays as
   it is, because its picture is where the screen change starts (nothing may be redrawn before it). */
html.ow-leaving, html.ow-leaving * { cursor: progress !important; }
/* The status bar: one height, size and colour in every function (theirs were 24–33 px, 10.4–12 px) */
html[data-ow-frame] #statusbar, html[data-ow-frame] #status-bar { height: 28px !important; min-height: 28px !important; max-height: 28px !important; box-sizing: border-box !important;
  display: flex !important; align-items: center !important; padding: 0 22px 0 6px !important; font-size: 11.5px !important; line-height: 1 !important; overflow: hidden;
  background: var(--status, color-mix(in srgb, var(--ow-border) 28%, var(--ow-surface))) !important; color: var(--ow-muted) !important; border-top: 1px solid var(--ow-border) !important; }
html[data-ow-frame] #statusbar svg.icon, html[data-ow-frame] #status-bar svg.icon, html[data-ow-frame] #status-bar .status-icon svg { width: 13px !important; height: 13px !important; }
/* …ending with the program's theme, language and clock, as on the start screen (the functions' own copies hidden) */
html[data-ow-frame] #statusbar > .status-item.clock, html[data-ow-frame] #statusbar > [data-command="themeMenu"], html[data-ow-frame] #statusbar > [data-command="language"],
html[data-ow-frame] #statusbar > .ow-own, html[data-ow-frame] #status-bar > #st-lang, html[data-ow-frame] #status-bar > #st-lang + .status-sep { display: none !important; }
/* presentations' resize grip in the corner, as in the others (it was a step of the bar, before the program's items) */
html[data-ow-frame] #status-bar > .win-resize-grip { position: fixed !important; right: 0; bottom: 0; z-index: 40; width: 18px !important; height: 18px !important; margin: 0 !important; padding: 0 !important;
  display: grid !important; place-items: center; color: var(--ow-text) !important; opacity: .6; }
html[data-ow-frame] .ow-status { display: inline-flex; align-items: center; margin-left: auto; flex: none; height: 100%; }
html[data-ow-frame] .ow-status-item { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border: 0; border-left: 1px solid var(--ow-border); border-radius: 0;
  background: none; color: inherit; font: inherit; white-space: nowrap; }
html[data-ow-frame] button.ow-status-item { cursor: pointer; }
html[data-ow-frame] button.ow-status-item:hover { color: var(--ow-accent); background: var(--ow-hover); }
html[data-ow-frame] .ow-status-item svg { width: 13px; height: 13px; flex: none; }
html[data-ow-frame] .ow-status-item[data-kind="theme"] svg { color: var(--tone-pink, #db2777); }
html[data-ow-frame] .ow-status-item[data-kind="language"] svg { color: var(--tone-blue, #2563eb); }
html[data-ow-frame] .ow-status-item[data-kind="clock"] svg { color: var(--tone-slate, #526075); }
/* The bottom panel's tabs (history, memos …) and the document tabs: the documents function's size, weight and corners */
html[data-ow-frame] #bottom-tabs .panel-tab { height: 28px !important; padding: 0 10px !important; font-size: 12.5px !important; font-weight: 400 !important; border-radius: 7px 7px 0 0 !important; }
html[data-ow-frame] #bottom-tabs .panel-tab.active { font-weight: 600 !important; background: var(--panel, var(--ow-surface)) !important; }
html[data-ow-frame] .ptab:not(.active) { font-weight: 400 !important; }
html[data-ow-frame] #doc-tabs .doc-tab { height: 29px !important; font-size: 13px !important; border-radius: 9px 9px 0 0 !important; }
/* The side panels' headers: one height, weight and colour (documents, presentations, diagrams) */
html[data-ow-frame] .side-panel > .panel-title.side-title, html[data-ow-frame] .side-panel .panel-header, html[data-ow-frame] .side-panel > .panel-header {
  height: 34px !important; min-height: 34px !important; box-sizing: border-box !important; padding-left: 10px !important; font-size: 13px !important; font-weight: 600 !important;
  background: var(--ow-surface) !important; border-bottom: 1px solid var(--ow-border) !important; }
/* The panels' fold / unfold buttons (in their heads and rails): the title row's panel buttons' picture and colour */
html[data-ow-frame] :is(.panel-fold, .pane-fold, .panel-collapse-btn, .panel-header > [data-command="leftPanel"], .panel-header > [data-command="rightPanel"], .panel-header [data-command="bottomPanel"], .rail-button.expand) {
  color: var(--tone-blue, #2563eb) !important; background: transparent !important; border-color: transparent !important; border-radius: 6px !important; }
html[data-ow-frame] :is(.panel-fold, .pane-fold, .panel-collapse-btn, .panel-header > [data-command="leftPanel"], .panel-header > [data-command="rightPanel"], .panel-header [data-command="bottomPanel"], .rail-button.expand) :is(svg, .icon) {
  width: 16px !important; height: 16px !important; color: var(--tone-blue, #2563eb) !important; }
html[data-ow-frame] :is(.panel-fold, .pane-fold, .panel-collapse-btn, .panel-header > [data-command="leftPanel"], .panel-header > [data-command="rightPanel"], .panel-header [data-command="bottomPanel"], .rail-button.expand):hover {
  background: var(--ow-hover) !important; }
html[data-ow-icons] .toolbar-btn:disabled .icon, html[data-ow-icons] .toolbar-btn.is-disabled .icon, html[data-ow-icons] .toolbar-btn[aria-disabled="true"] .icon { filter: grayscale(1); }
`;

/** Gives this page MyOfficeWorks' window frame (the title row above); the start screen calls it too. */
export function applyFrame() {
  if (!inSuite()) return;
  document.documentElement.dataset.owFrame = '';
  ensureStyle();
  arrive();
}

function ensureStyle() {
  if (document.getElementById('ow-suite-style')) return;
  const style = document.createElement('style');
  style.id = 'ow-suite-style';
  // Colours from the program's own theme: MyDocs / MyChartMaster (--surface …) or MySpeechMaster (--t-*).
  style.textContent = `:root { --ow-surface: var(--surface, var(--t-bg1, #ffffff)); --ow-text: var(--text, var(--t-text, #1d2433));
  --ow-muted: var(--muted, var(--t-text2, #667085)); --ow-border: var(--border, var(--t-border, #d9dfea));
  --ow-hover: var(--hover, var(--t-selected-inactive, #e8eefc)); --ow-accent: var(--accent, var(--t-accent, #3a6cf0)); }` + CSS + CHROME;
  document.head.append(style);
}

let menu = null;
let language = () => (document.documentElement.lang === 'en' ? 'en' : 'ko');

// ───────────────────────── about MyOfficeWorks (one window for the start screen and every function)

const ABOUT_WORDS = {
  ko: { title: 'MyOfficeWorks 정보', text: '문서·발표 자료·차트·도형을 하나의 프로그램에서 만들고 고칩니다. 기능마다 알맞은 파일 형식을 쓰고, 테마·언어·최근 파일을 함께 씁니다. 한 기능에서 복사한 것은 다른 기능에 붙여 넣을 수 있습니다.',
    functions: '기능', version: '버전', platform: '플랫폼', author: '만든 사람', current: '지금 기능', close: '확인',
    texts: { docs: '보고서·편지·책을 쓰고 DOCX·ODT·PDF로 내보냅니다', speech: '슬라이드를 만들고 발표자 화면으로 발표합니다', chart: '표 데이터로 차트를 그리고 그림·문서로 내보냅니다', diagram: '순서도·조직도·네트워크·평면도를 그립니다' } },
  en: { title: 'About MyOfficeWorks', text: 'Make and edit documents, presentations, charts and diagrams in one program. Each function has its own file format; the theme, the language and recent files are shared, and what you copy in one function pastes into the others.',
    functions: 'Functions', version: 'Version', platform: 'Platform', author: 'Author', current: 'In use', close: 'OK',
    texts: { docs: 'Write reports, letters and books; export to DOCX, ODT and PDF', speech: 'Build slides and present them with a presenter view', chart: 'Draw charts from tables; export them as pictures and documents', diagram: 'Draw flowcharts, org charts, networks and floor plans' } },
};
const ABOUT_CSS = `
.ow-about-back { position: fixed; inset: 0; z-index: 2147483100; display: grid; place-items: center; background: rgba(0, 0, 0, .38); }
.ow-about { width: min(560px, calc(100vw - 40px)); max-height: calc(100vh - 40px); overflow: auto; border-radius: 14px; background: var(--ow-surface); color: var(--ow-text);
  border: 1px solid var(--ow-border); box-shadow: 0 18px 48px rgba(0, 0, 0, .35); font: 13px/1.5 system-ui, 'Segoe UI', 'Malgun Gothic', sans-serif; }
.ow-about-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 10px 16px; border-bottom: 1px solid var(--ow-border); font-weight: 600; }
.ow-about-head span { flex: 1; }
.ow-about-x { width: 30px; height: 28px; border: 0; border-radius: 6px; background: none; color: var(--ow-muted); cursor: pointer; font-size: 16px; }
.ow-about-x:hover { background: #c42b1c; color: #fff; }
.ow-about-top { display: flex; gap: 16px; padding: 18px 18px 8px; }
.ow-about-logo { display: grid; grid-template-columns: repeat(2, 34px); gap: 6px; padding: 10px; border-radius: 18px; background: linear-gradient(145deg, #4b6cf0, #8a4fd8); flex: none; align-self: flex-start; }
.ow-about-logo svg { width: 34px; height: 34px; }
.ow-about-top h2 { margin: 0 0 4px; font-size: 22px; }
.ow-about-top h2 small { color: var(--ow-accent); font-size: 14px; margin-left: 4px; }
.ow-about-top p { margin: 0; color: var(--ow-muted); }
.ow-about h3 { margin: 12px 18px 6px; font-size: 12px; color: var(--ow-accent); }
.ow-about-list { margin: 0 18px; padding: 0; list-style: none; }
.ow-about-list li { display: grid; grid-template-columns: 26px 1fr auto; align-items: center; gap: 2px 10px; padding: 6px 8px; border-radius: 8px; }
.ow-about-list li.here { background: var(--ow-hover); }
.ow-about-list li svg { width: 24px; height: 24px; grid-row: span 2; }
.ow-about-list li small { color: var(--ow-muted); grid-column: 2; }
.ow-about-list li em { grid-row: 1; grid-column: 3; font-style: normal; font-size: 11px; color: var(--ow-accent); }
.ow-about-rows { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 4px 18px 0; padding: 8px 8px 0; border-top: 1px solid var(--ow-border); }
.ow-about-rows span { color: var(--ow-muted); }
.ow-about-foot { display: flex; justify-content: flex-end; padding: 14px 16px; }
.ow-about-ok { min-width: 88px; height: 32px; border: 0; border-radius: 8px; background: var(--ow-accent); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
`;

/** MyOfficeWorks' about window: the same in the start screen and in every function. */
export function showAbout() {
  ensureStyle();
  if (!document.getElementById('ow-about-style')) {
    const style = document.createElement('style');
    style.id = 'ow-about-style';
    style.textContent = ABOUT_CSS;
    document.head.append(style);
  }
  document.querySelector('.ow-about-back')?.remove();
  const lang = language();
  const w = ABOUT_WORDS[lang] ?? ABOUT_WORDS.ko;
  const names = (WORDS[lang] ?? WORDS.ko).names;
  const ids = ['docs', 'speech', 'chart', 'diagram'];
  const ext = (id) => info?.modules?.find((m) => m.id === id)?.extension ?? '';
  const here = info?.module ?? null;
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const back = document.createElement('div');
  back.className = 'ow-about-back';
  back.innerHTML = `<div class="ow-about" role="dialog" aria-modal="true" aria-label="${w.title}">
    <div class="ow-about-head"><span>${w.title}</span><button type="button" class="ow-about-x" data-ow-about-close aria-label="${w.close}">✕</button></div>
    <div class="ow-about-top"><div class="ow-about-logo" aria-hidden="true">${ids.map((id) => GLYPH[id]).join('')}</div>
      <div><h2>MyOfficeWorks<small>v${info?.version ?? '1.0.0'}</small></h2><p>${w.text}</p></div></div>
    <h3>${w.functions}</h3>
    <ul class="ow-about-list">${ids.map((id) => `<li class="${id === here ? 'here' : ''}">${GLYPH[id]}<b>${names[id]}</b><small>${w.texts[id]} · .${ext(id)}</small>${id === here ? `<em>${w.current}</em>` : ''}</li>`).join('')}</ul>
    <div class="ow-about-rows"><span>${w.version}</span><b>${info?.version ?? '1.0.0'}</b><span>${w.platform}</span><b>${platform}</b><span>${w.author}</span><b>SHKWON (knix008@naver.com)</b></div>
    <div class="ow-about-foot"><button type="button" class="ow-about-ok" data-ow-about-close>${w.close}</button></div></div>`;
  const close = () => { back.remove(); document.removeEventListener('keydown', keys, true); };
  const keys = (event) => { if (event.key === 'Escape' || event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); close(); } };
  back.addEventListener('mousedown', (event) => { if (event.target === back || event.target.closest('[data-ow-about-close]')) { event.preventDefault(); close(); } });
  document.addEventListener('keydown', keys, true);
  document.body.append(back);
  back.querySelector('.ow-about-ok').focus();
  return true;
}

export function closeSwitcher() {
  if (!menu) return;
  menu.cleanup();
  menu.el.remove();
  menu = null;
}

/** Opens the switcher under `anchor`. */
export function openSwitcher(anchor) {
  if (!inSuite()) return;
  if (menu) { closeSwitcher(); return; }
  ensureStyle();
  const words = WORDS[language()] ?? WORDS.ko;
  const current = info.module;
  const el = document.createElement('div');
  el.className = 'ow-menu';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', words.title);
  el.dataset.owMenu = '';
  const program = (id) => {
    const name = words.names[id] ?? id;
    const here = id === current;
    return `<div class="ow-row" role="menuitem" tabindex="-1" data-target="${id}" title="${here ? words.current : words.switchTip}">
      <span class="ow-glyph">${GLYPH[id]}</span>
      <span class="ow-name"><b>${name}</b><span class="ow-kind">${words[id]} · .${info.modules.find((m) => m.id === id)?.extension ?? ''}</span></span>
      <span class="ow-state">${here ? `${GLYPH.check}${words.current}` : ''}</span>
      <button type="button" class="ow-new" data-new="${id}" title="${words.newWindow}" aria-label="${words.newWindow}">${GLYPH.open}</button>
    </div>`;
  };
  el.innerHTML = `<div class="ow-menu-head"><b>MyOfficeWorks</b><span>v${info.version}</span></div>
    <div class="ow-row" role="menuitem" tabindex="-1" data-home data-target="home" title="${words.homeTip}"><span class="ow-glyph">${GLYPH.home}</span><span class="ow-name"><b>${words.home}</b></span></div>
    <div class="ow-menu-sep"></div>
    ${['docs', 'speech', 'chart', 'diagram'].map(program).join('')}`;
  document.body.append(el);
  const box = anchor.getBoundingClientRect();
  const width = el.offsetWidth;
  el.style.left = `${Math.max(4, Math.min(box.left, innerWidth - width - 4))}px`;
  el.style.top = `${box.bottom + 4}px`;
  const rows = [...el.querySelectorAll('.ow-row')];
  let focus = -1;
  const setFocus = (index) => {
    focus = (index + rows.length) % rows.length;
    rows.forEach((row, i) => row.classList.toggle('ow-focus', i === focus));
    rows[focus].focus();
  };
  const choose = async (target, newWindow) => {
    const row = el.querySelector(`[data-target="${target}"]`);
    row?.classList.add('ow-busy');
    if (newWindow) { closeSwitcher(); await leaveTo(target, { newWindow: true }); return; }
    if (target === current) { closeSwitcher(); return; }
    closeSwitcher();
    await leaveTo(target);
  };
  el.addEventListener('click', (event) => {
    const button = event.target.closest('[data-new]');
    if (button) { event.stopPropagation(); choose(button.dataset.new, true); return; }
    const row = event.target.closest('.ow-row');
    if (row) choose(row.dataset.target, false);
  });
  const onKey = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeSwitcher(); anchor.focus?.(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setFocus(focus + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setFocus(focus - 1); }
    else if (event.key === 'Enter' && focus >= 0) { event.preventDefault(); choose(rows[focus].dataset.target, event.ctrlKey || event.shiftKey); }
  };
  const onDown = (event) => { if (!el.contains(event.target) && !anchor.contains(event.target)) closeSwitcher(); };
  const onBlur = () => closeSwitcher();
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', onBlur);
  menu = { el, cleanup: () => {
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', onBlur);
  } };
}

/**
 * Makes every element with [data-suite-switcher] (now or later: the programs redraw their title row)
 * open the switcher. `getLanguage()` gives the program's language for the menu's words.
 */
// ───────────────────────── the status bar's right end (the same in the start screen and every function)

const STATUS_WORDS = {
  ko: { theme: '테마 고르기', language: '한국어', languageTip: '언어 바꾸기 (English)', clock: '지금 시각' },
  en: { theme: 'Choose a theme', language: 'English', languageTip: 'Switch the language (한국어)', clock: 'Time now' },
};
const STATUS_ICONS = {
  theme: '<path d="M12 3a9 9 0 1 0 0 18c.9 0 1.5-.7 1.5-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5C21 6.3 17 3 12 3z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="14.5" cy="7.5" r="1"/><circle cx="17" cy="11.5" r="1"/>',
  language: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};
// The function's own tool bar buttons the theme and language items press (documents, charts, diagrams; presentations).
const STATUS_TARGETS = { theme: '#toolbar [data-command="themeMenu"], #tb-theme-list', language: '#toolbar [data-command="language"], #tb-lang' };
const statusSvg = (kind) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${STATUS_ICONS[kind]}</svg>`;
const clockText = () => new Date().toLocaleTimeString(language() === 'en' ? 'en-US' : 'ko-KR', { hour: 'numeric', minute: '2-digit' });
let statusGroup = null;

function statusHtml() {
  const words = STATUS_WORDS[language()];
  const name = themeName(info?.theme ?? 'system', language());
  return `<button type="button" class="ow-status-item" data-kind="theme" title="${words.theme}">${statusSvg('theme')}<span>${name}</span></button>`
    + `<button type="button" class="ow-status-item" data-kind="language" title="${words.languageTip}">${statusSvg('language')}<span>${words.language}</span></button>`
    + `<span class="ow-status-item" data-kind="clock" title="${words.clock}">${statusSvg('clock')}<span>${clockText()}</span></span>`;
}

function refreshStatus() {
  if (statusGroup) statusGroup.innerHTML = statusHtml();
}

/** Keeps the group at the end of the function's status bar (the functions redraw their bars often). */
function installStatus() {
  statusGroup = document.createElement('span');
  statusGroup.className = 'ow-status';
  statusGroup.dataset.owStatus = '';
  statusGroup.innerHTML = statusHtml();
  statusGroup.addEventListener('click', (event) => {
    const kind = event.target.closest('[data-kind]')?.dataset.kind;
    const target = STATUS_TARGETS[kind] && document.querySelector(STATUS_TARGETS[kind]);
    if (!target) return;
    event.stopPropagation();
    setTimeout(() => target.click(), 0);
  });
  let queued = false;
  const place = () => {
    queued = false;
    const bar = document.querySelector('#statusbar, #status-bar');
    if (bar && bar.lastElementChild !== statusGroup) bar.append(statusGroup);
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(place); } }).observe(document.body, { childList: true, subtree: true });
  place();
  setInterval(() => { const clock = statusGroup.querySelector('[data-kind="clock"] span'); if (clock) clock.textContent = clockText(); }, 15000);
  // The language of the function's words can change without the program's preferences (the menu's toggle).
  new MutationObserver(refreshStatus).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
}

export function installSwitcher({ getLanguage } = {}) {
  if (!inSuite()) return;
  if (getLanguage) language = () => (getLanguage() === 'en' ? 'en' : 'ko');
  applyFrame();
  installStatus();
  listenCommonSettings();
  // For the tests and the documents' pictures: the suite's shared windows, whatever the function.
  globalThis.__officeworksSuite = { openSwitcher: () => openSwitcher(document.querySelector('[data-suite-switcher]')), closeSwitcher, showAbout, goHome, openCommonSettings };
  const anchorOf = (event) => event.target?.closest?.('[data-suite-switcher]');
  // On press: the title row moves the window from a press, so the switcher takes the press first.
  document.addEventListener('pointerdown', (event) => {
    const anchor = anchorOf(event);
    if (!anchor || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    openSwitcher(anchor);
  }, true);
  document.addEventListener('mousedown', (event) => { if (anchorOf(event)) { event.preventDefault(); event.stopPropagation(); } }, true);
  document.addEventListener('dblclick', (event) => { if (anchorOf(event)) { event.preventDefault(); event.stopPropagation(); } }, true);
  // The title row's 홈 (home) button goes to MyOfficeWorks' start screen — one start screen for the whole program.
  document.addEventListener('click', (event) => {
    if (!event.target?.closest?.(HOME_BUTTONS)) return;
    event.preventDefault();
    event.stopPropagation();
    goHome();
  }, true);
  document.addEventListener('keydown', (event) => {
    const anchor = anchorOf(event);
    if (anchor && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openSwitcher(anchor); }
  });
}

// The functions' title-row home buttons (documents, charts, diagrams: .menubar-home / [data-home]; presentations: #menubar-home).
const HOME_BUTTONS = '#menubar .menubar-home, #menubar [data-home], #menubar-home';

/** To MyOfficeWorks' start screen (after the function's own "save changes?" questions). */
export function goHome() {
  if (!inSuite()) return false;
  leaveTo('home');
  return true;
}

// ───────────────────────── common settings

// Theme, language, the start screen, the welcome window and the screen change are one setting for the whole
// program: they are set in the start screen's settings only. A function's settings hold what is its own, and
// say where the rest is (with a button that goes there).
const COMMON_WORDS = {
  ko: { note: '테마·언어·시작 화면·팝업 창·화면 전환은 모든 기능에 함께 쓰는 설정입니다. 시작 화면의 설정에서 바꿉니다.', open: '공통 설정 열기', tip: '시작 화면으로 가서 설정 창을 엽니다 (지금 기능은 닫힘)' },
  en: { note: 'Theme, language, the start screen, pop-up windows and the screen change are shared by every function. Change them in the start screen\'s settings.', open: 'Open common settings', tip: 'Goes to the start screen and opens its settings (this function closes)' },
};
const COMMON_KEY = 'ow-common-settings';
const commonCss = `.ow-common{display:flex;align-items:center;gap:10px;margin:0 0 10px;padding:9px 12px;border:1px solid var(--ow-border,var(--border,#d0d7e2));border-radius:8px;
background:color-mix(in srgb,var(--ow-accent,var(--accent,#2f6fed)) 7%,transparent);color:inherit;font-size:12.5px;line-height:1.45;box-sizing:border-box;grid-column:1/-1}
.ow-common>svg{flex:none;width:16px;height:16px;color:var(--ow-accent,var(--accent,#2f6fed))}
.ow-common>span{flex:1;min-width:0}
.ow-common>style{display:none}
.ow-common>button{flex:none;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:6px;cursor:pointer;font:inherit;font-weight:600;
border:1px solid var(--ow-accent,var(--accent,#2f6fed));background:var(--ow-accent,var(--accent,#2f6fed));color:var(--ow-accent-text,var(--accent-text,#fff))}
.ow-common>button svg{width:14px;height:14px}
.ow-common>button:hover{filter:brightness(1.08)}`;
let commonReady = false;
function installCommonButton() {
  if (commonReady) return;
  commonReady = true;
  document.addEventListener('click', (event) => {
    if (!event.target?.closest?.('[data-ow-common-settings]')) return;
    event.preventDefault();
    event.stopPropagation();
    openCommonSettings();
  }, true);
}

/**
 * The line at the top of a function's settings: the shared settings are in the start screen's settings, and a
 * button that goes there. `lang` is the function's language ("ko" or "en").
 */
export function commonSettingsNote(lang) {
  installCommonButton();
  const w = COMMON_WORDS[lang === 'en' ? 'en' : 'ko'];
  const info = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
  const gear = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
  // Its style goes with it: a function may move its settings into a window of their own (presentations).
  return `<div class="ow-common" role="note"><style>${commonCss}</style>${info}<span>${w.note}</span><button type="button" data-ow-common-settings title="${w.tip}">${gear}<span>${w.open}</span></button></div>`;
}

/**
 * Goes to the start screen and opens its settings. From any window of the function: a pop-up (the settings
 * window) asks the main window through the storage both share, and hides itself.
 */
export function openCommonSettings() {
  let label = 'main';
  try { label = internals()?.metadata?.currentWindow?.label ?? 'main'; } catch { /* main */ }
  if (label === 'main') return leaveTo('home', { action: 'settings' });
  try { localStorage.setItem(COMMON_KEY, String(Date.now())); } catch { /* no storage */ }
  internals()?.invoke('plugin:window|hide', { label }).catch(() => {});
  return true;
}

function listenCommonSettings() {
  let label = 'main';
  try { label = internals()?.metadata?.currentWindow?.label ?? 'main'; } catch { /* main */ }
  if (label !== 'main') return;
  addEventListener('storage', (event) => {
    if (event.key === COMMON_KEY && event.newValue) leaveTo('home', { action: 'settings' });
  });
}

/** The attributes a program puts on its title-row icon and name (empty outside MyOfficeWorks). */
export function switcherAttributes() {
  if (!inSuite()) return '';
  const words = WORDS[language()] ?? WORDS.ko;
  return `data-suite-switcher tabindex="0" role="button" aria-haspopup="menu" title="${words.title}"`;
}

/** Marks an element that is already on the page (a static title row) as the switcher. */
export function markSwitcher(element) {
  if (!inSuite() || !element) return;
  const words = WORDS[language()] ?? WORDS.ko;
  element.setAttribute('data-suite-switcher', '');
  element.setAttribute('tabindex', '0');
  element.setAttribute('role', 'button');
  element.setAttribute('aria-haspopup', 'menu');
  element.setAttribute('title', words.title);
  for (const child of element.querySelectorAll('[data-window-drag], [data-tauri-drag-region]')) {
    child.removeAttribute('data-window-drag');
    child.removeAttribute('data-tauri-drag-region');
  }
}
