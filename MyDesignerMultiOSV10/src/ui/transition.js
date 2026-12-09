// The 3D change between the start page and the editor: both layers are on screen for a moment,
// the one leaving turns (or swings, folds, sinks) away in depth while the other comes in.
//   flip     — the window turns over sideways like a card (the start page on its front, the editor on its back)
//   flipUp   — the same card turned over top to bottom
//   cube     — the two are faces of a cube that turns a quarter sideways
//   cubeUp   — the cube turns a quarter upwards
//   carousel — both ride round a large wheel, side by side
//   door     — the start page swings open on its left edge, the editor behind it comes forward
//   swing    — the start page swings down from its top edge like a sign, the editor rises behind it
//   page     — the start page is turned like a book page from its right edge
//   fold     — the start page folds down like a page, the editor unfolds from the top
//   zoom     — the start page flies past the viewer, the editor rises from the depth
//   tilt     — the start page tips back and drops away, the editor tilts up into place
//   spin     — the start page spins away into the distance, the editor spins in
//   slide    — the two slide sideways with depth, like cards on a table
//   rise     — the same, upwards
//   drop     — the start page falls away, the editor drops in from above and settles
//   iris     — the start page closes into a circle in the middle, the editor behind it comes forward
//   wipe     — the start page is wiped away from one side, the editor behind it comes forward
//   twist    — the start page twists away into the distance, the editor twists in the other way
//   blur     — the start page blurs and falls back, the editor comes forward into focus
//   random   — another of the kinds above each time
//   none     — no movement
// back: the same movement the other way (the Home button). The ease (the speed curve) and the depth
// (how near the viewer stands) are settings too. The system's reduced-motion setting is not
// consulted: the movement is a choice made in Settings, and WebView2 reports "reduce" whenever
// Windows' animation effects are off.

export const TRANSITION_MOVES = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide', 'rise', 'drop', 'iris', 'wipe', 'twist', 'blur'];
export const TRANSITION_KINDS = [...TRANSITION_MOVES, 'random', 'none'];
export const TRANSITION_EASES = ['smooth', 'soft', 'snappy', 'spring', 'linear'];
export const TRANSITION_DEPTHS = ['near', 'normal', 'far'];
/** Speed presets: the duration of the change in milliseconds (the exact time can still be set). */
export const TRANSITION_SPEEDS = [['verySlow', 1800], ['slow', 1100], ['normal', 650], ['fast', 400], ['veryFast', 250]];

/** The speed buttons (start page card and Settings): the preset matching `ms` is marked. */
export function speedButtonsHtml(ms, attr, label, escape) {
  return `<span class="speed-presets" role="radiogroup" aria-label="${escape(label('settings.transitionSpeed'))}">${TRANSITION_SPEEDS.map(([id, value]) => `<button type="button" class="speed-preset ${value === ms ? 'active' : ''}" ${attr}="${value}" role="radio" aria-checked="${value === ms}" title="${escape(`${label(`speed.${id}`)} — ${value} ms`)}">${escape(label(`speed.${id}`))}</button>`).join('')}</span>`;
}

/** The icon of each kind (the pickers on the start page and in Settings). */
export const TRANSITION_ICONS = {
  flip: 'flipH', flipUp: 'flipV', cube: 'container', cubeUp: 'stBlocks', carousel: 'refresh', door: 'exit', swing: 'pageBreak',
  page: 'pageNext', fold: 'viewPages', zoom: 'zoomIn', tilt: 'rotateLeft', spin: 'rotateRight', slide: 'chevronRight',
  rise: 'chevronUp', drop: 'caretDown', iris: 'dot', wipe: 'distributeH', twist: 'reverse', blur: 'eye', random: 'dice', none: 'stop',
};

const EASING = {
  smooth: 'cubic-bezier(.45,.05,.25,1)',
  soft: 'ease-in-out',
  snappy: 'cubic-bezier(.2,.8,.2,1)',
  spring: 'cubic-bezier(.34,1.45,.55,1)',
  linear: 'linear',
};
const PERSPECTIVE = { near: 900, normal: 1600, far: 2600 };

let lastRandom = '';

/** The kind to play now: 'random' picks one of the movements (never the same twice in a row). */
export function resolveKind(kind) {
  if (kind !== 'random') return TRANSITION_KINDS.includes(kind) ? kind : 'flip';
  const choices = TRANSITION_MOVES.filter((k) => k !== lastRandom);
  lastRandom = choices[Math.floor(Math.random() * choices.length)];
  return lastRandom;
}

/**
 * [leaving, coming]: keyframes for the layer going away and the one arriving. `z` scales the
 * distances in depth (1 for the window; less for the small preview).
 */
function frames(kind, back, z = 1) {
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
    case 'rise': return [
      [{ transform: 'translateY(0) translateZ(0) rotateX(0deg)', opacity: 1 }, { transform: `translateY(${-30 * s}%) translateZ(${d(-500)}) rotateX(${-25 * s}deg)`, opacity: 0.6, offset: 0.45 }, { transform: `translateY(${-80 * s}%) translateZ(${d(-700)}) rotateX(${-35 * s}deg)`, opacity: 0 }],
      [{ transform: `translateY(${100 * s}%) translateZ(0) rotateX(0deg)`, opacity: 1 }, { transform: 'translateY(0) translateZ(0) rotateX(0deg)', opacity: 1 }],
    ];
    case 'drop': return [
      [{ transform: 'translateY(0) rotateZ(0deg)', transformOrigin: '50% 0%', opacity: 1 }, { transform: `translateY(18%) rotateZ(${4 * s}deg)`, transformOrigin: '50% 0%', opacity: 1, offset: 0.35 }, { transform: `translateY(115%) rotateZ(${10 * s}deg)`, transformOrigin: '50% 0%', opacity: 0.6 }],
      [{ transform: 'translateY(-105%)', opacity: 1 }, { transform: 'translateY(-105%)', opacity: 1, offset: 0.3 }, { transform: 'translateY(4%)', opacity: 1, offset: 0.8 }, { transform: 'translateY(0)', opacity: 1 }],
    ];
    case 'iris': return [
      [{ clipPath: 'circle(75% at 50% 50%)', transform: 'scale(1)' }, { clipPath: 'circle(0% at 50% 50%)', transform: 'scale(.9)' }],
      [{ transform: `translateZ(${d(-240)})`, filter: 'brightness(.7)', opacity: 0.6 }, { transform: 'translateZ(0)', filter: 'brightness(1)', opacity: 1 }],
    ];
    case 'wipe': return [
      [{ clipPath: 'inset(0 0 0 0)', opacity: 1 }, { clipPath: back ? 'inset(0 100% 0 0)' : 'inset(0 0 0 100%)', opacity: 1 }],
      [{ transform: `translateZ(${d(-220)})`, filter: 'brightness(.75)', opacity: 1 }, { transform: 'translateZ(0)', filter: 'brightness(1)', opacity: 1 }],
    ];
    case 'twist': return [
      [{ transform: 'rotateY(0deg) rotateZ(0deg) translateZ(0)', opacity: 1 }, { transform: `rotateY(${-70 * s}deg) rotateZ(${-45 * s}deg) translateZ(${d(-900)})`, opacity: 0 }],
      [{ transform: `rotateY(${70 * s}deg) rotateZ(${45 * s}deg) translateZ(${d(-900)})`, opacity: 0 }, { transform: 'rotateY(0deg) rotateZ(0deg) translateZ(0)', opacity: 1 }],
    ];
    case 'blur': {
      const b = `${Math.max(2, Math.round(16 * z))}px`;
      return [
        [{ transform: 'translateZ(0)', filter: 'blur(0px)', opacity: 1 }, { transform: `translateZ(${d(back ? 300 : -400)})`, filter: `blur(${b})`, opacity: 0 }],
        [{ transform: `translateZ(${d(back ? -400 : 300)})`, filter: `blur(${b})`, opacity: 0 }, { transform: 'translateZ(0)', filter: 'blur(0px)', opacity: 1 }],
      ];
    }
    default: return null;
  }
}

let running = null;

/**
 * Plays the change from `leaving` to `coming` (both already in `stage`, both visible) and resolves
 * when it is over. The caller hides `leaving` afterwards. Returns the kind played ('random' resolved).
 */
export async function play(stage, leaving, coming, { kind = 'flip', duration = 650, back = false, ease = 'smooth', depth = 'normal' } = {}) {
  const move = resolveKind(kind);
  const pair = frames(move, back);
  if (!pair || !stage || !leaving || !coming || typeof leaving.animate !== 'function') return move;
  running?.forEach((a) => a.finish());
  stage.classList.add('transition-stage', `transition-${move}`);
  stage.style.setProperty('--transition-perspective', `${PERSPECTIVE[depth] ?? PERSPECTIVE.normal}px`);
  leaving.classList.add('transition-layer', 'leaving');
  coming.classList.add('transition-layer', 'coming');
  const options = { duration, easing: EASING[ease] ?? EASING.smooth, fill: 'both' };
  const animations = [leaving.animate(pair[0], options), coming.animate(pair[1], options)];
  running = animations;
  try {
    await Promise.all(animations.map((a) => a.finished.catch(() => {})));
  } finally {
    if (running === animations) running = null;
    for (const a of animations) a.cancel();
    stage.classList.remove('transition-stage', `transition-${move}`);
    stage.style.removeProperty('--transition-perspective');
    leaving.classList.remove('transition-layer', 'leaving');
    coming.classList.remove('transition-layer', 'coming');
  }
  return move;
}

/** A transition is on screen now (the tests wait for its end). */
export const transitionRunning = () => Boolean(running);

/** The small preview: a stage with a start page face and an editor face (see playPreview). */
export function previewHtml(labels = { start: 'Start', editor: 'Editor' }) {
  const face = (cls, title, lines) => `<div class="tp-face ${cls}"><b>${title}</b>${lines}</div>`;
  const startLines = '<i class="tp-row"><u></u><u></u><u></u></i><i class="tp-row"><u></u><u></u><u></u></i>';
  const editorLines = '<i class="tp-bar"></i><i class="tp-page"><s></s><s></s><s></s><s></s></i>';
  return `<div class="transition-preview" aria-hidden="true">${face('tp-start', labels.start, startLines)}${face('tp-editor', labels.editor, editorLines)}</div>`;
}

const previews = new WeakMap();

/** Plays a kind in a preview box, there and back again; a newer call stops the one before. */
export async function playPreview(box, { kind = 'flip', duration = 650, ease = 'smooth', depth = 'normal' } = {}) {
  if (!box || typeof box.animate !== 'function') return;
  const start = box.querySelector('.tp-start');
  const editor = box.querySelector('.tp-editor');
  const old = previews.get(box);
  old?.list.forEach((a) => a.cancel());
  const token = { list: [] };
  previews.set(box, token);
  const live = () => previews.get(box) === token;
  const reset = () => { for (const face of [start, editor]) { face.style.opacity = ''; face.style.zIndex = ''; } };
  reset();
  const z = Math.max(0.08, box.clientWidth / 1400);
  box.style.perspective = `${Math.round((PERSPECTIVE[depth] ?? PERSPECTIVE.normal) * z)}px`;
  const move = resolveKind(kind);
  box.dataset.playing = move;
  const options = { duration, easing: EASING[ease] ?? EASING.smooth, fill: 'both' };
  const step = async (leaving, coming, back) => {
    const pair = frames(move, back, z);
    if (!pair) return false;
    leaving.style.zIndex = '2';
    coming.style.zIndex = '1';
    token.list = [leaving.animate(pair[0], options), coming.animate(pair[1], options)];
    await Promise.all(token.list.map((a) => a.finished.catch(() => {})));
    if (!live()) return false;
    await new Promise((r) => setTimeout(r, 400));
    return live();
  };
  if (await step(start, editor, false)) {
    // The editor face stays in front while the first half's animations are let go.
    start.style.opacity = '0';
    editor.style.opacity = '1';
    token.list.forEach((a) => a.cancel());
    await step(editor, start, true);
  }
  if (!live()) return;
  token.list.forEach((a) => a.cancel());
  reset();
  delete box.dataset.playing;
  previews.delete(box);
}

/** A preview is playing in `box` (the tests wait for its end). */
export const previewRunning = (box) => Boolean(box && previews.has(box));
