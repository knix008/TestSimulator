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
//   random   — another of the kinds above each time
//   none     — no movement
// back: the same movement the other way (the Home button). The ease (the speed curve) and the depth
// (how near the viewer stands) are settings too. The system's reduced-motion setting is not
// consulted: the movement is a choice made in Settings, and WebView2 reports "reduce" whenever
// Windows' animation effects are off.

import { transitionFrames, suiteTransitionRunning } from '../suite/suite.js';

export const TRANSITION_MOVES = ['flip', 'flipUp', 'cube', 'cubeUp', 'carousel', 'door', 'swing', 'page', 'fold', 'zoom', 'tilt', 'spin', 'slide'];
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
  page: 'pageNext', fold: 'viewPages', zoom: 'zoomIn', tilt: 'rotateLeft', spin: 'rotateRight', slide: 'chevronRight', random: 'dice', none: 'stop',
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

// The movements are the program's own (shared with the start screen and the other functions).
const frames = transitionFrames;

let running = null;

/**
 * Plays the change from `leaving` to `coming` (both already in `stage`, both visible) and resolves
 * when it is over. The caller hides `leaving` afterwards. Returns the kind played ('random' resolved).
 */
export async function play(stage, leaving, coming, { kind = 'flip', duration = 650, back = false, ease = 'smooth', depth = 'normal' } = {}) {
  const move = resolveKind(kind);
  // The program's own screen change is on (this window just took another's place): it already moves everything.
  if (suiteTransitionRunning()) return move;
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
