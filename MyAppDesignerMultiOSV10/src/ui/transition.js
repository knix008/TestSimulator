// 3D transitions (after MyDocs' ui/transition.js), in two groups set apart in Settings:
//
//   screen change — between the start page and the main screen (an open design). Both screens are on
//                   screen for a moment: a still copy of the one leaving (captureScreen) and the live one
//                   arriving, the copy turning (or swinging, folding, sinking) away in depth while the
//                   other comes in.
//   popup show    — a popup window (settings, about, find …) comes in with a 3D movement when it is
//                   shown. One kind for all popups, and each popup may have its own (Settings › Popups).
//
// The kinds:
//   flip     — turns over sideways like a card            flipUp   — the same card turned top to bottom
//   cube     — faces of a cube turning a quarter sideways  cubeUp   — the cube turns a quarter upwards
//   carousel — both ride round a large wheel               door     — swings on a hinge at its right edge
//   swing    — swings down from its top edge like a sign   page     — turned like a book page
//   fold     — folds down like a page                      zoom     — flies past the viewer / rises from the depth
//   tilt     — tips back and drops away                    spin     — spins away into the distance
//   slide    — slides sideways with depth                  drop     — sinks away below, the new one falls in from above
//   random   — another kind each time                      none     — no movement
// Every kind moves its own way (none two alike), and nothing is turned past edge-on while it should be
// seen (the back faces are hidden: a popup turned 100° is simply not there). back: the screen change the other way (to the start page). The ease (speed curve) and the depth
// (how near the viewer stands) are settings too. The system's reduced-motion setting is not consulted:
// the movement is a choice made in Settings (WebView2 reports "reduce" whenever Windows' animation
// effects are off).

export const TRANSITION_MOVES = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'drop'];
export const TRANSITION_KINDS = [...TRANSITION_MOVES, 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
/** Speed presets in milliseconds: the screen change and the (shorter) popup show. */
export const SCREEN_SPEEDS = [['verySlow', 1800], ['slow', 1100], ['normal', 650], ['fast', 400], ['veryFast', 250]];
export const POPUP_SPEEDS = [['verySlow', 900], ['slow', 600], ['normal', 380], ['fast', 250], ['veryFast', 150]];
export const SCREEN_MS = { min: 200, max: 2000 };
export const POPUP_MS = { min: 100, max: 1200 };
/** A popup's own choice: 'default' follows the popup kind for all popups. */
export const POPUP_DEFAULT = 'default';

/** The icon of each kind (the pickers in Settings). */
export const TRANSITION_ICONS = {
  flip: 'flipH', flipUp: 'flipV', cube: 'container', cubeUp: 'stBlocks', carousel: 'refresh', door: 'exit', swing: 'pageBreaks',
  page: 'pageNext', fold: 'viewPages', zoom: 'zoomIn', tilt: 'rotateLeft', spin: 'rotateRight', slide: 'chevronRight', drop: 'chevronDown', random: 'dice', none: 'stop',
};

export const EASING = {
  smooth: 'cubic-bezier(.45,.05,.25,1)',
  soft: 'ease-in-out',
  snappy: 'cubic-bezier(.2,.8,.2,1)',
  spring: 'cubic-bezier(.34,1.45,.55,1)',
  linear: 'linear',
};
export const PERSPECTIVE = { near: 900, normal: 1600, far: 2600 };

let lastRandom = '';

/** The kind to play now: 'random' picks one of the movements (never the same twice in a row); unknown → flip. */
export function resolveKind(kind, random = Math.random) {
  if (kind !== 'random') return TRANSITION_KINDS.includes(kind) ? kind : 'flip';
  const choices = TRANSITION_MOVES.filter((k) => k !== lastRandom);
  lastRandom = choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
  return lastRandom;
}

/**
 * [leaving, coming] keyframes of a screen change. `p` is the perspective in px (each layer carries
 * its own, both have the same box, so they share one vanishing point); `z` scales the distances in
 * depth (1 for the window, less for the small preview).
 */
export function screenFrames(kind, back = false, p = PERSPECTIVE.normal, z = 1) {
  const s = back ? -1 : 1;
  const d = (px) => `${Math.round(px * z)}px`;
  const P = `perspective(${Math.round(p * z)}px)`;
  const T = (list) => list.map((f) => ({ ...f, transform: `${P} ${f.transform}` }));
  const pair = (a, b) => [T(a), T(b)];
  switch (kind) {
    case 'flip': return pair(
      [{ transform: 'rotateY(0deg)', opacity: 1 }, { transform: `rotateY(${-90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: `rotateY(${-180 * s}deg)`, opacity: 0 }],
      [{ transform: `rotateY(${180 * s}deg)`, opacity: 0 }, { transform: `rotateY(${90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: 'rotateY(0deg)', opacity: 1 }],
    );
    case 'flipUp': return pair(
      [{ transform: 'rotateX(0deg)', opacity: 1 }, { transform: `rotateX(${90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: `rotateX(${180 * s}deg)`, opacity: 0 }],
      [{ transform: `rotateX(${-180 * s}deg)`, opacity: 0 }, { transform: `rotateX(${-90 * s}deg) scale(.92)`, opacity: 1, offset: 0.5 }, { transform: 'rotateX(0deg)', opacity: 1 }],
    );
    case 'cube': return pair(
      [{ transform: 'rotateY(0deg)', transformOrigin: back ? '0% 50%' : '100% 50%', filter: 'brightness(1)' }, { transform: `rotateY(${-90 * s}deg)`, transformOrigin: back ? '0% 50%' : '100% 50%', filter: 'brightness(.6)' }],
      [{ transform: `rotateY(${90 * s}deg)`, transformOrigin: back ? '100% 50%' : '0% 50%', filter: 'brightness(.6)' }, { transform: 'rotateY(0deg)', transformOrigin: back ? '100% 50%' : '0% 50%', filter: 'brightness(1)' }],
    );
    case 'cubeUp': return pair(
      [{ transform: 'rotateX(0deg)', transformOrigin: back ? '50% 100%' : '50% 0%', filter: 'brightness(1)' }, { transform: `rotateX(${90 * s}deg)`, transformOrigin: back ? '50% 100%' : '50% 0%', filter: 'brightness(.6)' }],
      [{ transform: `rotateX(${-90 * s}deg)`, transformOrigin: back ? '50% 0%' : '50% 100%', filter: 'brightness(.6)' }, { transform: 'rotateX(0deg)', transformOrigin: back ? '50% 0%' : '50% 100%', filter: 'brightness(1)' }],
    );
    case 'carousel': return pair(
      [{ transform: 'translateX(0) translateZ(0) rotateY(0deg)', opacity: 1 }, { transform: `translateX(${-55 * s}%) translateZ(${d(-700)}) rotateY(${-60 * s}deg)`, opacity: 0.85, offset: 0.5 }, { transform: `translateX(${-110 * s}%) translateZ(${d(-300)}) rotateY(${-90 * s}deg)`, opacity: 0 }],
      [{ transform: `translateX(${110 * s}%) translateZ(${d(-300)}) rotateY(${90 * s}deg)`, opacity: 0 }, { transform: `translateX(${55 * s}%) translateZ(${d(-700)}) rotateY(${60 * s}deg)`, opacity: 0.85, offset: 0.5 }, { transform: 'translateX(0) translateZ(0) rotateY(0deg)', opacity: 1 }],
    );
    // The old screen swings away on a hinge at its right edge, like a door opening into the room; the new
    // one waits behind it, in the dark, and comes forward into the light.
    case 'door': return pair(
      [{ transform: 'rotateY(0deg)', transformOrigin: '100% 50%', opacity: 1, filter: 'brightness(1)' }, { transform: 'rotateY(-62deg)', transformOrigin: '100% 50%', opacity: 1, filter: 'brightness(.7)', offset: 0.6 }, { transform: 'rotateY(-88deg)', transformOrigin: '100% 50%', opacity: 0, filter: 'brightness(.45)' }],
      [{ transform: `translateZ(${d(-140)})`, opacity: 1, filter: 'brightness(.45)' }, { transform: 'translateZ(0)', opacity: 1, filter: 'brightness(1)' }],
    );
    // A sign hanging from its top edge: the old screen swings up and back, the new one is behind it.
    case 'swing': return pair(
      [{ transform: 'rotateX(0deg)', transformOrigin: '50% 0%', opacity: 1, filter: 'brightness(1)' }, { transform: 'rotateX(-55deg)', transformOrigin: '50% 0%', opacity: 1, filter: 'brightness(.75)', offset: 0.55 }, { transform: 'rotateX(-88deg)', transformOrigin: '50% 0%', opacity: 0, filter: 'brightness(.5)' }],
      [{ transform: `translateZ(${d(-180)}) translateY(4%)`, opacity: 1, filter: 'brightness(.5)' }, { transform: 'translateZ(0) translateY(0)', opacity: 1, filter: 'brightness(1)' }],
    );
    // A book page: turned on the spine at the left (right going back), bending as it goes and darkening;
    // the next page lies under it.
    case 'page': return pair(
      [{ transform: 'rotateY(0deg) skewY(0deg) scaleX(1)', transformOrigin: back ? '100% 50%' : '0% 50%', opacity: 1, filter: 'brightness(1)' }, { transform: `rotateY(${back ? -50 : 50}deg) skewY(${back ? 7 : -7}deg) scaleX(.94)`, transformOrigin: back ? '100% 50%' : '0% 50%', opacity: 1, filter: 'brightness(.7)', offset: 0.55 }, { transform: `rotateY(${back ? -88 : 88}deg) skewY(${back ? 3 : -3}deg) scaleX(.9)`, transformOrigin: back ? '100% 50%' : '0% 50%', opacity: 0, filter: 'brightness(.35)' }],
      [{ transform: 'scale(.97)', opacity: 1, filter: 'brightness(.6)' }, { transform: 'scale(1)', opacity: 1, filter: 'brightness(1)' }],
    );
    // Folded away and unfolded: the old screen folds down flat on its bottom edge; the new one unfolds
    // from its top edge (both turning away from the viewer, never growing past the window).
    case 'fold': return pair(
      [{ transform: 'rotateX(0deg)', transformOrigin: '50% 100%', opacity: 1, filter: 'brightness(1)' }, { transform: 'rotateX(88deg)', transformOrigin: '50% 100%', opacity: 0.6, filter: 'brightness(.5)' }],
      [{ transform: 'rotateX(-88deg)', transformOrigin: '50% 0%', opacity: 1, filter: 'brightness(.5)' }, { transform: 'rotateX(0deg)', transformOrigin: '50% 0%', opacity: 1, filter: 'brightness(1)' }],
    );
    // Flying past the viewer (going back: sinking away): the old screen is gone by the middle, the new one,
    // opaque, comes up out of the depth (or down from in front) behind it — never the two mixed half and half.
    case 'zoom': return pair(
      [{ transform: 'translateZ(0)', opacity: 1 }, { transform: `translateZ(${d(back ? -300 : 260)})`, opacity: 0, offset: 0.5 }, { transform: `translateZ(${d(back ? -600 : 420)})`, opacity: 0 }],
      [{ transform: `translateZ(${d(back ? 420 : -600)})`, opacity: 0 }, { transform: `translateZ(${d(back ? 200 : -300)})`, opacity: 1, offset: 0.4 }, { transform: 'translateZ(0)', opacity: 1 }],
    );
    case 'tilt': return pair(
      [{ transform: 'rotateX(0deg) translateY(0) translateZ(0)', transformOrigin: '50% 100%', opacity: 1 }, { transform: `rotateX(55deg) translateY(30%) translateZ(${d(-400)})`, transformOrigin: '50% 100%', opacity: 0 }],
      [{ transform: `rotateX(-35deg) translateY(-12%) translateZ(${d(-300)})`, transformOrigin: '50% 0%', opacity: 0 }, { transform: 'rotateX(0deg) translateY(0) translateZ(0)', transformOrigin: '50% 0%', opacity: 1 }],
    );
    case 'spin': return pair(
      [{ transform: 'rotateZ(0deg) translateZ(0)', opacity: 1 }, { transform: `rotateZ(${-200 * s}deg) translateZ(${d(-1400)})`, opacity: 0 }],
      [{ transform: `rotateZ(${160 * s}deg) translateZ(${d(-1400)})`, opacity: 0 }, { transform: 'rotateZ(0deg) translateZ(0)', opacity: 1 }],
    );
    case 'slide': return pair(
      [{ transform: 'translateX(0) translateZ(0) rotateY(0deg)', opacity: 1 }, { transform: `translateX(${-30 * s}%) translateZ(${d(-500)}) rotateY(${25 * s}deg)`, opacity: 0.6, offset: 0.45 }, { transform: `translateX(${-80 * s}%) translateZ(${d(-700)}) rotateY(${35 * s}deg)`, opacity: 0 }],
      [{ transform: `translateX(${100 * s}%) translateZ(0) rotateY(0deg)`, opacity: 1 }, { transform: 'translateX(0) translateZ(0) rotateY(0deg)', opacity: 1 }],
    );
    // The leaving screen tips forward and sinks below; the new one falls in from above, overshoots a little and settles.
    case 'drop': return pair(
      [{ transform: 'rotateX(0deg) translateY(0) translateZ(0)', transformOrigin: '50% 100%', opacity: 1, filter: 'brightness(1)' }, { transform: `rotateX(${-28 * s}deg) translateY(${105 * s}%) translateZ(${d(-350)})`, transformOrigin: '50% 100%', opacity: 0, filter: 'brightness(.6)' }],
      [{ transform: `rotateX(${22 * s}deg) translateY(${-105 * s}%) translateZ(${d(-250)})`, transformOrigin: '50% 0%', opacity: 0 }, { transform: `rotateX(${14 * s}deg) translateY(${-60 * s}%) translateZ(${d(-150)})`, transformOrigin: '50% 0%', opacity: 1, offset: 0.3 }, { transform: `rotateX(${-4 * s}deg) translateY(${3 * s}%) translateZ(0)`, transformOrigin: '50% 0%', opacity: 1, offset: 0.72 }, { transform: 'rotateX(0deg) translateY(0) translateZ(0)', transformOrigin: '50% 0%', opacity: 1 }],
    );
    default: return null;
  }
}

/** Which layer is drawn in front during a screen change: the one leaving, except where the arriving one slides over it. */
export const comingInFront = (kind) => kind === 'slide' || kind === 'drop';

/**
 * The keyframes of one popup appearing (a single element, the arriving half of the screen change
 * fitted to a small window: it must end exactly in place and never leave the window's box for long).
 */
export function popupFrames(kind, p = PERSPECTIVE.normal, z = 1) {
  const d = (px) => `${Math.round(px * z)}px`;
  const P = `perspective(${Math.round(p * z)}px)`;
  const T = (list) => list.map((f) => ({ ...f, transform: `${P} ${f.transform}` }));
  // A turn about an axis behind the popup (r px back): the popup sweeps along the face of a cube or a wheel.
  const around = (axis, deg, r) => `translateZ(${d(-r)}) rotate${axis}(${deg}deg) translateZ(${d(r)})`;
  switch (kind) {
    // A card turned over about its middle.
    case 'flip': return T([{ transform: 'rotateY(-88deg) scale(.9)', opacity: 0 }, { transform: 'rotateY(-35deg) scale(.96)', opacity: 1, offset: 0.45 }, { transform: 'rotateY(0deg) scale(1)', opacity: 1 }]);
    case 'flipUp': return T([{ transform: 'rotateX(88deg) scale(.9)', opacity: 0 }, { transform: 'rotateX(35deg) scale(.96)', opacity: 1, offset: 0.45 }, { transform: 'rotateX(0deg) scale(1)', opacity: 1 }]);
    // A cube's face turning to the front from the right (from below), darker while it is still turned.
    case 'cube': return T([{ transform: around('Y', 88, 220), opacity: 0.4, filter: 'brightness(.5)' }, { transform: around('Y', 0, 220), opacity: 1, filter: 'brightness(1)' }]);
    case 'cubeUp': return T([{ transform: around('X', -88, 160), opacity: 0.4, filter: 'brightness(.5)' }, { transform: around('X', 0, 160), opacity: 1, filter: 'brightness(1)' }]);
    // Riding round a large wheel: a wide, shallow arc in from the left, small and far at first (the cube
    // comes from the right, close and large).
    case 'carousel': return T([{ transform: `${around('Y', -40, 700)} scale(.75)`, opacity: 0 }, { transform: `${around('Y', -14, 700)} scale(.9)`, opacity: 1, offset: 0.55 }, { transform: `${around('Y', 0, 700)} scale(1)`, opacity: 1 }]);
    // A door on a hinge at the right edge swinging shut, past its frame a little, then settling.
    case 'door': return T([{ transform: 'rotateY(-85deg)', transformOrigin: '100% 50%', opacity: 0.3, filter: 'brightness(.6)' }, { transform: 'rotateY(9deg)', transformOrigin: '100% 50%', opacity: 1, filter: 'brightness(1)', offset: 0.7 }, { transform: 'rotateY(-3deg)', transformOrigin: '100% 50%', opacity: 1, offset: 0.86 }, { transform: 'rotateY(0deg)', transformOrigin: '100% 50%', opacity: 1 }]);
    // A sign hanging from its top edge: swings down, back and forth, and comes to rest.
    case 'swing': return T([{ transform: 'rotateX(-85deg)', transformOrigin: '50% 0%', opacity: 0.3 }, { transform: 'rotateX(22deg)', transformOrigin: '50% 0%', opacity: 1, offset: 0.45 }, { transform: 'rotateX(-10deg)', transformOrigin: '50% 0%', opacity: 1, offset: 0.7 }, { transform: 'rotateX(4deg)', transformOrigin: '50% 0%', opacity: 1, offset: 0.87 }, { transform: 'rotateX(0deg)', transformOrigin: '50% 0%', opacity: 1 }]);
    // A book page turned down onto the pile from the spine at the left, bent while it moves, lit as it lands.
    case 'page': return T([{ transform: 'rotateY(85deg) skewY(-8deg) scaleX(.9)', transformOrigin: '0% 50%', opacity: 0.3, filter: 'brightness(.35)' }, { transform: 'rotateY(40deg) skewY(-5deg) scaleX(.95)', transformOrigin: '0% 50%', opacity: 1, filter: 'brightness(.7)', offset: 0.5 }, { transform: 'rotateY(0deg) skewY(0deg) scaleX(1)', transformOrigin: '0% 50%', opacity: 1, filter: 'brightness(1)' }]);
    // Unfolded upwards from its bottom edge, like a flap raised up, a little past upright and back.
    case 'fold': return T([{ transform: 'rotateX(85deg)', transformOrigin: '50% 100%', opacity: 0.3, filter: 'brightness(.5)' }, { transform: 'rotateX(-7deg)', transformOrigin: '50% 100%', opacity: 1, filter: 'brightness(1)', offset: 0.75 }, { transform: 'rotateX(0deg)', transformOrigin: '50% 100%', opacity: 1 }]);
    // Rising from the depth straight at the viewer.
    case 'zoom': return T([{ transform: `translateZ(${d(-600)})`, opacity: 0 }, { transform: 'translateZ(0)', opacity: 1 }]);
    // Tipped on a slant (about a diagonal axis) and set upright.
    case 'tilt': return T([{ transform: `rotate3d(1, -1, 0, 70deg) scale(.85)`, opacity: 0 }, { transform: 'rotate3d(1, -1, 0, 25deg) scale(.96)', opacity: 1, offset: 0.5 }, { transform: 'rotate3d(1, -1, 0, 0deg) scale(1)', opacity: 1 }]);
    // Spinning in from far away.
    case 'spin': return T([{ transform: `rotateZ(160deg) translateZ(${d(-1400)})`, opacity: 0 }, { transform: 'rotateZ(0deg) translateZ(0)', opacity: 1 }]);
    // Sliding in from the right, flat to the viewer, and coming to a stop.
    case 'slide': return T([{ transform: 'translateX(45%)', opacity: 0 }, { transform: 'translateX(-2%)', opacity: 1, offset: 0.75 }, { transform: 'translateX(0)', opacity: 1 }]);
    // Falling in from above and bouncing twice before it rests.
    case 'drop': return T([{ transform: 'translateY(-40%) rotateX(14deg)', transformOrigin: '50% 0%', opacity: 0 }, { transform: 'translateY(3%) rotateX(0deg)', transformOrigin: '50% 0%', opacity: 1, offset: 0.55 }, { transform: 'translateY(-1.5%)', transformOrigin: '50% 0%', opacity: 1, offset: 0.75 }, { transform: 'translateY(0.6%)', transformOrigin: '50% 0%', opacity: 1, offset: 0.9 }, { transform: 'translateY(0)', transformOrigin: '50% 0%', opacity: 1 }]);
    default: return null;
  }
}

// ───────────────────────── settings → options

const clampMs = (value, { min, max }, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/** The screen change as Settings › Screen change has it. */
export function screenOptions(settings = {}, back = false) {
  return {
    kind: TRANSITION_KINDS.includes(settings.screenTransition) ? settings.screenTransition : 'flip',
    duration: clampMs(settings.screenTransitionMs, SCREEN_MS, 650),
    ease: TRANSITION_EASES.includes(settings.screenTransitionEase) ? settings.screenTransitionEase : 'smooth',
    depth: TRANSITION_DEPTHS.includes(settings.screenTransitionDepth) ? settings.screenTransitionDepth : 'normal',
    back,
  };
}

/** The show effect of popup `popupKind` as Settings › Popups has it (its own kind, else the one for all popups). */
export function popupOptions(settings = {}, popupKind = '') {
  // Menus (menu bar, context menus, submenus) open the ordinary way, at once: the show effect is for popup windows.
  if (popupKind === 'menu') return { kind: 'none', duration: 0, ease: 'snappy', depth: 'normal' };
  const own = settings.popupTransitionKinds?.[popupKind];
  const all = TRANSITION_KINDS.includes(settings.popupTransition) ? settings.popupTransition : 'zoom';
  const kind = own && own !== POPUP_DEFAULT && TRANSITION_KINDS.includes(own) ? own : all;
  const duration = clampMs(settings.popupTransitionMs, POPUP_MS, 380);
  return {
    kind,
    duration,
    ease: TRANSITION_EASES.includes(settings.popupTransitionEase) ? settings.popupTransitionEase : 'snappy',
    depth: TRANSITION_DEPTHS.includes(settings.popupTransitionDepth) ? settings.popupTransitionDepth : 'normal',
  };
}

// ───────────────────────── screen change (main window)

let running = null;
let saved = null;

/**
 * Plays the change from `leaving` (a still copy, see captureScreen) to `coming` (the live screen),
 * both in the same box, and resolves when it is over. Returns the kind played ('random' resolved).
 */
export async function playScreen(leaving, coming, { kind = 'flip', duration = 650, back = false, ease = 'smooth', depth = 'normal' } = {}) {
  const move = resolveKind(kind);
  const pair = screenFrames(move, back, PERSPECTIVE[depth] ?? PERSPECTIVE.normal);
  if (!pair || !leaving || !coming || typeof coming.animate !== 'function') return move;
  running?.forEach((a) => a.finish());
  const front = comingInFront(move);
  // The copy sits in its own fixed layer (captureScreen): that layer is what goes in front or behind.
  const layer = leaving.getRootNode?.()?.host ?? leaving;
  layer.style.zIndex = front ? '20' : '40';
  // The live screen's own styles, saved once: a change started while another is still on screen
  // (a quick double switch) must not take the first change's temporary styles for the originals.
  if (!running || saved?.el !== coming) saved = { el: coming, position: coming.style.position, zIndex: coming.style.zIndex, backface: coming.style.backfaceVisibility };
  if (getComputedStyle(coming).position === 'static') coming.style.position = 'relative';
  coming.style.zIndex = front ? '40' : '20';
  coming.style.backfaceVisibility = 'hidden';
  leaving.style.backfaceVisibility = 'hidden';
  coming.dataset.screenChange = move;
  const options = { duration, easing: EASING[ease] ?? EASING.smooth, fill: 'both' };
  const animations = [leaving.animate(pair[0], options), coming.animate(pair[1], options)];
  running = animations;
  try {
    await Promise.all(animations.map((a) => a.finished.catch(() => {})));
  } finally {
    for (const a of animations) a.cancel();
    // Only the newest change puts the screen back (an older one ended early because a newer one began).
    if (running === animations) {
      running = null;
      coming.style.position = saved.position;
      coming.style.zIndex = saved.zIndex;
      coming.style.backfaceVisibility = saved.backface;
      delete coming.dataset.screenChange;
      saved = null;
    }
  }
  return move;
}

/** A screen change is on screen now (the tests wait for its end). */
export const screenChanging = () => Boolean(running);

/**
 * A still copy of `element` laid over it (outside `host`'s flow, fixed at the same place), for the
 * screen change: the copy is what leaves while the live element already shows the new screen.
 * `shell` is the element whose classes, inline style and id the copy's CSS depends on (#app): the copy
 * is wrapped in a twin of it, so it keeps the look it had. Canvases are copied as pictures.
 */
export function captureScreen(element, shell) {
  if (!element || !shell || typeof element.cloneNode !== 'function') return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  // The copy lives in a shadow root: the page's queries (and the tests') never see its elements twice,
  // and the page's style sheets are adopted so it looks exactly as it did.
  const host = document.createElement('div');
  host.className = 'screen-change-host';
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '40' });
  const shadow = host.attachShadow?.({ mode: 'open' });
  const sheet = pageSheet();
  if (!shadow || !sheet) return null;
  shadow.adoptedStyleSheets = [sheet];
  const wrap = document.createElement('div');
  wrap.id = shell.id;
  wrap.className = `${shell.className} screen-change-copy`;
  wrap.setAttribute('style', shell.getAttribute('style') ?? '');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.inert = true;
  Object.assign(wrap.style, { position: 'fixed', inset: '0', display: 'block', minWidth: '0', height: 'auto', pointerEvents: 'none', zIndex: '40', background: 'transparent', overflow: 'visible' });
  const copy = element.cloneNode(true);
  copy.classList.add('screen-change-layer');
  Object.assign(copy.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', boxSizing: 'border-box' });
  // Keep the copy's grid as it was (its columns came from the shell's classes and the panel widths).
  const style = getComputedStyle(element);
  copy.style.gridTemplateColumns = style.gridTemplateColumns;
  copy.style.gridTemplateRows = style.gridTemplateRows;
  copy.style.background = style.backgroundColor && style.backgroundColor !== 'rgba(0, 0, 0, 0)' ? style.backgroundColor : 'var(--bg)';
  const sources = element.querySelectorAll('canvas');
  const targets = copy.querySelectorAll('canvas');
  sources.forEach((canvas, i) => {
    const target = targets[i];
    if (!target || !canvas.width || !canvas.height) return;
    target.width = canvas.width;
    target.height = canvas.height;
    try { target.getContext('2d')?.drawImage(canvas, 0, 0); } catch { /* a tainted canvas stays empty */ }
  });
  // Scroll positions do not travel with a copy.
  const scrolled = [...element.querySelectorAll('*')].filter((el) => el.scrollTop || el.scrollLeft);
  wrap.append(copy);
  shadow.append(wrap);
  document.body.append(host);
  if (scrolled.length) {
    const all = [...element.querySelectorAll('*')];
    const copies = [...copy.querySelectorAll('*')];
    for (const el of scrolled) {
      const twin = copies[all.indexOf(el)];
      if (twin) { twin.scrollTop = el.scrollTop; twin.scrollLeft = el.scrollLeft; }
    }
  }
  return { host, wrap, layer: copy };
}

/** Removes a copy made by captureScreen. */
export function dropCapture(capture) {
  capture?.host?.remove();
}

let cachedSheet = null;
let cachedKey = '';
/** The page's style sheets as one constructable sheet (rebuilt when the page's sheets change). */
function pageSheet() {
  if (typeof CSSStyleSheet !== 'function') return null;
  const sheets = [...document.styleSheets];
  const key = sheets.map((s) => `${s.href ?? 'inline'}:${s.cssRules?.length ?? 0}`).join('|');
  if (cachedSheet && key === cachedKey) return cachedSheet;
  const text = sheets.map((s) => { try { return [...s.cssRules].map((r) => r.cssText).join('\n'); } catch { return ''; } }).join('\n');
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    cachedSheet = sheet;
    cachedKey = key;
    return sheet;
  } catch {
    return null;
  }
}

// ───────────────────────── popup show

/** Plays a popup's show effect on `element` (the popup's frame, or its page inside its own window). */
export async function playPopup(element, options = {}) {
  const move = resolveKind(options.kind ?? 'zoom');
  const frames = options.exit ? exitFrames(move, PERSPECTIVE[options.depth] ?? PERSPECTIVE.normal) : popupFrames(move, PERSPECTIVE[options.depth] ?? PERSPECTIVE.normal);
  if (!frames || !element || typeof element.animate !== 'function') return move;
  if (options.exit) element.dataset.popupHide = move; else element.dataset.popupShow = move;
  // Leaving, the last frame stays (the window or frame goes away right after; nothing jumps back into place).
  const animation = element.animate(frames, { duration: options.duration ?? 380, delay: options.delay ?? 0, easing: EASING[options.ease] ?? EASING.snappy, fill: options.exit ? 'forwards' : 'backwards' });
  try {
    await animation.finished.catch(() => {});
  } finally {
    if (!options.exit) animation.cancel();
    delete element.dataset.popupShow;
  }
  return move;
}

/** The popup going away: its show movement played backwards (it leaves the way it came). */
export function exitFrames(kind, p = PERSPECTIVE.normal, z = 1) {
  const frames = popupFrames(kind, p, z);
  if (!frames) return null;
  const last = frames.length - 1;
  return frames.slice().reverse().map((frame, i) => {
    const copy = { ...frame };
    if ('offset' in frame) copy.offset = 1 - frame.offset;
    else delete copy.offset;
    if (i === 0 || i === last) delete copy.offset;
    return copy;
  });
}

/** Ends what playPopup left on an element (a hidden window shown again starts clean). */
export function clearPopupEffect(element) {
  for (const animation of element?.getAnimations?.() ?? []) animation.cancel();
  if (element) { delete element.dataset.popupShow; delete element.dataset.popupHide; }
}

// ───────────────────────── preview (Settings)

/** The small preview: a stage with a start page face and a main screen face (see playPreview). */
export function previewHtml(labels = { start: 'Start', main: 'Main' }, mode = 'screen') {
  const face = (cls, title, lines) => `<div class="tp-face ${cls}"><b>${title}</b>${lines}</div>`;
  const startLines = '<i class="tp-row"><u></u><u></u><u></u></i><i class="tp-row"><u></u><u></u><u></u></i>';
  const mainLines = '<i class="tp-bar"></i><i class="tp-page"><s></s><s></s><s></s><s></s></i>';
  const popupLines = '<i class="tp-bar"></i><i class="tp-row"><u></u><u></u></i><i class="tp-row"><u></u><u></u></i>';
  if (mode === 'popup') return `<div class="transition-preview popup-mode" aria-hidden="true">${face('tp-start tp-under', labels.start, mainLines)}${face('tp-popup', labels.main, popupLines)}</div>`;
  return `<div class="transition-preview" aria-hidden="true">${face('tp-start', labels.start, startLines)}${face('tp-main', labels.main, mainLines)}</div>`;
}

const previews = new WeakMap();

/** Plays a screen change in a preview box, there and back again (or a popup appearing); a newer call stops the one before. */
export async function playPreview(box, { kind = 'flip', duration = 650, ease = 'smooth', depth = 'normal' } = {}, mode = 'screen') {
  if (!box || typeof box.animate !== 'function') return;
  const start = box.querySelector('.tp-start');
  const other = box.querySelector(mode === 'popup' ? '.tp-popup' : '.tp-main');
  if (!start || !other) return;
  previews.get(box)?.list.forEach((a) => a.cancel());
  const token = { list: [] };
  previews.set(box, token);
  const live = () => previews.get(box) === token;
  const reset = () => { for (const face of [start, other]) { face.style.opacity = ''; face.style.zIndex = ''; } };
  reset();
  const z = Math.max(0.08, (box.clientWidth || 180) / 1400);
  const p = PERSPECTIVE[depth] ?? PERSPECTIVE.normal;
  const move = resolveKind(kind);
  box.dataset.playing = move;
  const options = { duration, easing: EASING[ease] ?? EASING.smooth, fill: 'both' };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (mode === 'popup') {
    const frames = popupFrames(move, p, z);
    if (frames) {
      other.style.zIndex = '2';
      token.list = [other.animate(frames, options)];
      await Promise.all(token.list.map((a) => a.finished.catch(() => {})));
      if (live()) await wait(500);
    }
  } else {
    const step = async (leaving, coming, back) => {
      const pair = screenFrames(move, back, p, z);
      if (!pair) return false;
      const front = comingInFront(move);
      leaving.style.zIndex = front ? '1' : '2';
      coming.style.zIndex = front ? '2' : '1';
      token.list = [leaving.animate(pair[0], options), coming.animate(pair[1], options)];
      await Promise.all(token.list.map((a) => a.finished.catch(() => {})));
      if (!live()) return false;
      await wait(400);
      return live();
    };
    if (await step(start, other, false)) {
      start.style.opacity = '0';
      other.style.opacity = '1';
      token.list.forEach((a) => a.cancel());
      await step(other, start, true);
    }
  }
  if (!live()) return;
  token.list.forEach((a) => a.cancel());
  reset();
  delete box.dataset.playing;
  previews.delete(box);
}

/** A preview is playing in `box` (the tests wait for its end). */
export const previewRunning = (box) => Boolean(box && previews.has(box));
