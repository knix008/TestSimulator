// Page transitions of the slide show. Each kind is one entry of MOVES: from the size of the page and
// the direction (1 going on, -1 going back) it gives the key frames of the page that comes in and of
// the one that leaves, for the Web Animations API. The slide show plays them on the pages, and the
// Animate tab's tiles on two small ones, so what a tile shows is what the show does.

/** The kinds by family, as the Animate tab lists them (three a row: every family fills its rows). */
export const TRANSITION_GROUPS = {
  basic: ['none', 'fade', 'dissolve', 'fadeBlack', 'fadeWhite', 'blur'],
  move: ['slide', 'push', 'pushUp', 'cover', 'coverSide', 'uncover', 'uncoverUp', 'drop', 'parallax', 'diagonal', 'skate', 'stack'],
  wipe: ['wipe', 'wipeDown', 'wipeDiagonal', 'splitOut', 'splitIn', 'splitVertical', 'blinds', 'blindsVertical', 'comb', 'stairs', 'checker', 'mosaic'],
  shape: ['circle', 'circleClose', 'box', 'diamond', 'star', 'cross', 'clock', 'fan', 'triangle'],
  zoom: ['zoom', 'zoomOut', 'zoomThrough', 'pop', 'spinZoom', 'newspaper'],
  depth: ['flip', 'flipUp', 'cube', 'cubeUp', 'door', 'page', 'fold', 'unfold', 'swing', 'carousel', 'tilt', 'tumble', 'roll', 'gallery', 'fall'],
};
export const PAGE_TRANSITIONS = Object.values(TRANSITION_GROUPS).flat();

const p1 = (n) => `${Math.round(n * 1000) / 10}%`;
const polygon = (points) => `polygon(${points.map(([x, y]) => `${p1(x)} ${p1(y)}`).join(', ')})`;
/** Key frames of a clip that no two polygons describe alone: `shape(progress)` at even steps. */
const clips = (shape, steps = 24) => Array.from({ length: steps + 1 }, (_, i) => ({ clipPath: shape(i / steps) }));
/** Boxes [x0, y0, x1, y1] as one polygon: each is a walk from the corner and back, which has no area. */
const boxes = (list) => polygon([[0, 0], ...list.flatMap(([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d], [a, b], [0, 0]])]);
const clamp = (v) => Math.max(0, Math.min(1, v));
/** The same shape seen in a mirror when going back. */
const mirror = (dir, points) => (dir > 0 ? points : points.map(([x, y]) => [1 - x, y]));

/** A grid of cells that open one after another: `order(col, row)` is when, 0 to 1. */
const cells = (cols, rows, order, grow = 0.35) => (p) => boxes(Array.from({ length: cols * rows }, (_, i) => {
  const c = i % cols;
  const r = Math.floor(i / cols);
  const k = clamp((p * (1 + grow) - order(c, r)) / grow);
  const x = (c + 0.5) / cols;
  const y = (r + 0.5) / rows;
  // Finished cells overlap a little, so that no seam shows between them.
  const w = (k * 1.01) / cols / 2;
  const h = (k * 1.01) / rows / 2;
  return [clamp(x - w), clamp(y - h), clamp(x + w), clamp(y + h)];
}));
/** A steady shuffle: cell → 0…1. */
const shuffled = (c, r) => { const n = Math.sin(c * 127.1 + r * 311.7) * 43758.5453; return n - Math.floor(n); };

/** The part of a turn around the middle, as a wedge from `from` (turns, 0 = up) by `size` turns. */
const wedge = (from, size) => {
  const n = 24;
  return polygon([[0.5, 0.5], ...Array.from({ length: n + 1 }, (_, i) => { const a = (from + (size * i) / n) * Math.PI * 2; return [0.5 + Math.sin(a) * 1.2, 0.5 - Math.cos(a) * 1.2]; })]);
};
const around = (points) => (k) => polygon(points.map(([x, y]) => [0.5 + x * k, 0.5 + y * k]));
const STAR = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.42 : 1; const a = (Math.PI * i) / 5; return [Math.sin(a) * r, -Math.cos(a) * r]; });
const FULL = 'inset(0% 0% 0% 0%)';
const inset = (t, r, b, l) => `inset(${t}% ${r}% ${b}% ${l}%)`;
const steady = [{ opacity: 1 }, { opacity: 1 }];
const show = [{ opacity: 0 }, { opacity: 1 }];
const hide = [{ opacity: 1 }, { opacity: 0 }];
const move = (from, to) => [{ transform: from }, { transform: to }];
const REST = 'translate(0%, 0%)';
/** The page that comes in opens in a shape over the one that leaves. */
const reveal = (frames, ms = 800) => ({ in: frames, out: steady, ms, easing: 'linear' });

const MOVES = {
  // basic
  fade: () => ({ in: show, out: hide }),
  dissolve: () => reveal(clips(cells(12, 8, shuffled, 0.2)), 900),
  fadeBlack: () => ({ in: [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], out: [{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], back: '#000', ms: 900, easing: 'linear' }),
  fadeWhite: () => ({ in: [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], out: [{ opacity: 1 }, { opacity: 0, offset: 0.4 }, { opacity: 0 }], back: '#fff', ms: 800, easing: 'linear' }),
  blur: ({ w }) => ({ in: [{ opacity: 0, filter: `blur(${w * 0.03}px)` }, { opacity: 1, filter: 'blur(0px)' }], out: [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: `blur(${w * 0.03}px)` }], ms: 800 }),
  // move
  slide: ({ dir }) => ({ in: move(`translate(${100 * dir}%, 0%)`, REST), out: hide }),
  push: ({ dir }) => ({ in: move(`translate(${100 * dir}%, 0%)`, REST), out: move(REST, `translate(${-100 * dir}%, 0%)`) }),
  pushUp: ({ dir }) => ({ in: move(`translate(0%, ${100 * dir}%)`, REST), out: move(REST, `translate(0%, ${-100 * dir}%)`) }),
  cover: ({ dir }) => ({ in: move(`translate(0%, ${100 * dir}%)`, REST), out: steady }),
  coverSide: ({ dir }) => ({ in: move(`translate(${100 * dir}%, 0%)`, REST), out: [{ filter: 'brightness(1)' }, { filter: 'brightness(0.45)' }] }),
  uncover: ({ dir }) => ({ in: steady, out: move(REST, `translate(${-100 * dir}%, 0%)`), over: 'out' }),
  uncoverUp: ({ dir }) => ({ in: steady, out: move(REST, `translate(0%, ${-100 * dir}%)`), over: 'out' }),
  drop: () => ({ in: [{ transform: 'translate(0%, -100%)', easing: 'ease-in' }, { transform: REST, offset: 0.55, easing: 'ease-out' }, { transform: 'translate(0%, -9%)', offset: 0.74, easing: 'ease-in' }, { transform: REST }], out: steady, ms: 900, easing: 'linear' }),
  parallax: ({ dir }) => ({ in: move(`translate(${100 * dir}%, 0%)`, REST), out: [{ transform: REST, filter: 'brightness(1)' }, { transform: `translate(${-35 * dir}%, 0%)`, filter: 'brightness(0.6)' }], ms: 800 }),
  diagonal: ({ dir }) => ({ in: move(`translate(${100 * dir}%, ${100 * dir}%)`, REST), out: move(REST, `translate(${-100 * dir}%, ${-100 * dir}%)`), ms: 800 }),
  skate: ({ dir }) => ({ in: [{ transform: `translate(${125 * dir}%, 0%) skewX(${-24 * dir}deg)` }, { transform: `translate(0%, 0%) skewX(${7 * dir}deg)`, offset: 0.75 }, { transform: 'translate(0%, 0%) skewX(0deg)' }], out: move('translate(0%, 0%) skewX(0deg)', `translate(${-125 * dir}%, 0%) skewX(${-24 * dir}deg)`), ms: 800 }),
  stack: ({ dir }) => ({ in: move(`translate(${100 * dir}%, 0%) scale(1)`, 'translate(0%, 0%) scale(1)'), out: [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.82)', opacity: 0.3 }], ms: 800 }),
  // wipe
  wipe: ({ dir }) => reveal([{ clipPath: dir > 0 ? inset(0, 100, 0, 0) : inset(0, 0, 0, 100) }, { clipPath: FULL }], 700),
  wipeDown: ({ dir }) => reveal([{ clipPath: dir > 0 ? inset(0, 0, 100, 0) : inset(100, 0, 0, 0) }, { clipPath: FULL }], 700),
  wipeDiagonal: ({ dir }) => reveal([{ clipPath: polygon(mirror(dir, [[0, 0], [0, 0], [0, 0]])) }, { clipPath: polygon(mirror(dir, [[0, 0], [2, 0], [0, 2]])) }]),
  splitOut: () => reveal([{ clipPath: inset(0, 50, 0, 50) }, { clipPath: FULL }], 700),
  splitIn: () => ({ in: steady, out: clips((p) => polygon([[p / 2, 0], [1 - p / 2, 0], [1 - p / 2, 1], [p / 2, 1]]), 2), over: 'out', ms: 700 }),
  splitVertical: () => reveal([{ clipPath: inset(50, 0, 50, 0) }, { clipPath: FULL }], 700),
  blinds: ({ dir }) => reveal(clips((p) => boxes(Array.from({ length: 8 }, (_, i) => (dir > 0 ? [0, i / 8, 1, (i + p * 1.01) / 8] : [0, (i + 1 - p * 1.01) / 8, 1, (i + 1) / 8]))), 2)),
  blindsVertical: ({ dir }) => reveal(clips((p) => boxes(Array.from({ length: 10 }, (_, i) => (dir > 0 ? [i / 10, 0, (i + p * 1.01) / 10, 1] : [(i + 1 - p * 1.01) / 10, 0, (i + 1) / 10, 1]))), 2)),
  comb: () => reveal(clips((p) => boxes(Array.from({ length: 8 }, (_, i) => (i % 2 ? [1 - p, i / 8, 1, (i + 1.01) / 8] : [0, i / 8, p, (i + 1.01) / 8]))), 2)),
  stairs: ({ dir }) => reveal(clips((p) => boxes(Array.from({ length: 8 }, (_, i) => { const k = clamp(p * 1.7 - (dir > 0 ? i : 7 - i) * 0.1); return [i / 8, 0, (i + 1.01) / 8, k]; }))), 900),
  checker: () => reveal(clips(cells(8, 5, (c, r) => ((c + r) % 2) * 0.9, 0.9)), 900),
  mosaic: ({ dir }) => reveal(clips(cells(10, 6, (c, r) => ((dir > 0 ? c : 9 - c) + r) / 14, 0.4)), 1000),
  // shape
  circle: () => reveal([{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)' }]),
  circleClose: () => ({ in: steady, out: [{ clipPath: 'circle(75% at 50% 50%)' }, { clipPath: 'circle(0% at 50% 50%)' }], over: 'out', ms: 800, easing: 'linear' }),
  box: () => reveal([{ clipPath: inset(50, 50, 50, 50) }, { clipPath: FULL }]),
  diamond: () => { const f = around([[0, -1], [1, 0], [0, 1], [-1, 0]]); return reveal([{ clipPath: f(0) }, { clipPath: f(1.02) }]); },
  star: () => { const f = around(STAR); return reveal([{ clipPath: f(0) }, { clipPath: f(2.4) }], 900); },
  cross: () => reveal(clips((p) => { const k = p * 0.505; return polygon([[0.5 - k, 0], [0.5 + k, 0], [0.5 + k, 0.5 - k], [1, 0.5 - k], [1, 0.5 + k], [0.5 + k, 0.5 + k], [0.5 + k, 1], [0.5 - k, 1], [0.5 - k, 0.5 + k], [0, 0.5 + k], [0, 0.5 - k], [0.5 - k, 0.5 - k]]); }, 2)),
  clock: ({ dir }) => reveal(clips((p) => wedge(0, dir * p)), 900),
  fan: () => reveal(clips((p) => wedge(-p / 2, p))),
  triangle: () => { const f = around([[0, -1.6], [1.6, 1], [-1.6, 1]]); return reveal([{ clipPath: f(0) }, { clipPath: f(1.4) }]); },
  // zoom
  zoom: () => ({ in: [{ transform: 'scale(1.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], out: [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.6)', opacity: 0 }] }),
  zoomOut: () => ({ in: [{ transform: 'scale(0.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], out: [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.7)', opacity: 0 }] }),
  zoomThrough: () => ({ in: [{ transform: 'scale(0.2)', opacity: 1 }, { transform: 'scale(1)', opacity: 1 }], out: [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(4)', opacity: 0 }], over: 'out', ms: 800 }),
  pop: () => ({ in: [{ transform: 'scale(0)' }, { transform: 'scale(1.06)', offset: 0.75 }, { transform: 'scale(1)' }], out: steady }),
  spinZoom: ({ dir }) => ({ in: [{ transform: `rotate(${-180 * dir}deg) scale(0)`, opacity: 0 }, { transform: 'rotate(0deg) scale(1)', opacity: 1 }], out: [{ transform: 'rotate(0deg) scale(1)', opacity: 1 }, { transform: `rotate(${180 * dir}deg) scale(0)`, opacity: 0 }], ms: 900 }),
  newspaper: ({ dir }) => ({ in: [{ transform: `rotate(${-720 * dir}deg) scale(0)` }, { transform: 'rotate(0deg) scale(1)' }], out: [{ filter: 'brightness(1)' }, { filter: 'brightness(0.4)' }], ms: 1000 }),
  // in depth
  flip: ({ w, dir }) => { const p = `perspective(${w * 1.5}px)`; return { in: [{ transform: `${p} rotateY(${-90 * dir}deg)`, opacity: 0 }, { transform: `${p} rotateY(${-90 * dir}deg)`, opacity: 0, offset: 0.499 }, { transform: `${p} rotateY(${-90 * dir}deg)`, opacity: 1, offset: 0.5 }, { transform: `${p} rotateY(0deg)`, opacity: 1 }], out: [{ transform: `${p} rotateY(0deg)`, opacity: 1 }, { transform: `${p} rotateY(${90 * dir}deg)`, opacity: 1, offset: 0.5 }, { transform: `${p} rotateY(${90 * dir}deg)`, opacity: 0, offset: 0.501 }, { transform: `${p} rotateY(${90 * dir}deg)`, opacity: 0 }], ms: 800, easing: 'ease-in-out' }; },
  flipUp: ({ w, dir }) => { const p = `perspective(${w * 1.5}px)`; return { in: [{ transform: `${p} rotateX(${90 * dir}deg)`, opacity: 0 }, { transform: `${p} rotateX(${90 * dir}deg)`, opacity: 0, offset: 0.499 }, { transform: `${p} rotateX(${90 * dir}deg)`, opacity: 1, offset: 0.5 }, { transform: `${p} rotateX(0deg)`, opacity: 1 }], out: [{ transform: `${p} rotateX(0deg)`, opacity: 1 }, { transform: `${p} rotateX(${-90 * dir}deg)`, opacity: 1, offset: 0.5 }, { transform: `${p} rotateX(${-90 * dir}deg)`, opacity: 0, offset: 0.501 }, { transform: `${p} rotateX(${-90 * dir}deg)`, opacity: 0 }], ms: 800, easing: 'ease-in-out' }; },
  cube: ({ w, dir }) => { const f = (a) => `perspective(${w * 1.8}px) translateZ(${-w / 2}px) rotateY(${a}deg) translateZ(${w / 2}px)`; return { in: move(f(90 * dir), f(0)), out: move(f(0), f(-90 * dir)), ms: 900, easing: 'ease-in-out' }; },
  cubeUp: ({ w, h, dir }) => { const f = (a) => `perspective(${w * 1.8}px) translateZ(${-h / 2}px) rotateX(${a}deg) translateZ(${h / 2}px)`; return { in: move(f(-90 * dir), f(0)), out: move(f(0), f(90 * dir)), ms: 900, easing: 'ease-in-out' }; },
  door: ({ w, dir }) => ({ in: [{ transform: 'scale(0.75)', filter: 'brightness(0.4)' }, { transform: 'scale(1)', filter: 'brightness(1)' }], out: move(`perspective(${w * 1.6}px) rotateY(0deg)`, `perspective(${w * 1.6}px) rotateY(${-100 * dir}deg)`), origin: [null, dir > 0 ? '0% 50%' : '100% 50%'], over: 'out', ms: 900, easing: 'ease-in-out' }),
  page: ({ w, dir }) => ({ in: [{ filter: 'brightness(0.6)' }, { filter: 'brightness(1)' }], out: [{ transform: `perspective(${w * 2}px) rotateY(0deg) skewY(0deg)`, filter: 'brightness(1)' }, { transform: `perspective(${w * 2}px) rotateY(${-60 * dir}deg) skewY(${-6 * dir}deg)`, filter: 'brightness(0.85)', offset: 0.55 }, { transform: `perspective(${w * 2}px) rotateY(${-92 * dir}deg) skewY(0deg)`, filter: 'brightness(0.6)' }], origin: [null, dir > 0 ? '0% 50%' : '100% 50%'], over: 'out', ms: 900, easing: 'ease-in-out' }),
  fold: ({ w }) => ({ in: steady, out: [{ transform: `perspective(${w * 1.6}px) rotateX(0deg)`, filter: 'brightness(1)' }, { transform: `perspective(${w * 1.6}px) rotateX(-92deg)`, filter: 'brightness(0.5)' }], origin: [null, '50% 100%'], over: 'out', ms: 800, easing: 'ease-in' }),
  unfold: ({ w }) => ({ in: [{ transform: `perspective(${w * 1.6}px) rotateX(-92deg)`, filter: 'brightness(0.5)' }, { transform: `perspective(${w * 1.6}px) rotateX(0deg)`, filter: 'brightness(1)' }], out: steady, origin: ['50% 0%', null], ms: 800, easing: 'ease-out' }),
  swing: ({ w }) => { const f = (a) => `perspective(${w * 1.6}px) rotateX(${a}deg)`; return { in: [{ transform: f(100) }, { transform: f(-22), offset: 0.55 }, { transform: f(9), offset: 0.78 }, { transform: f(0) }], out: hide, origin: ['50% 0%', null], ms: 1000, easing: 'ease-out' }; },
  carousel: ({ w, dir }) => { const f = (a) => `perspective(${w * 1.8}px) translateZ(${-w * 1.4}px) rotateY(${a}deg) translateZ(${w * 1.4}px)`; return { in: [{ transform: f(70 * dir), opacity: 0 }, { transform: f(0), opacity: 1 }], out: [{ transform: f(0), opacity: 1 }, { transform: f(-70 * dir), opacity: 0 }], ms: 900, easing: 'ease-in-out' }; },
  tilt: ({ w }) => { const f = (a, z) => `perspective(${w * 1.6}px) translateZ(${z * w}px) rotateX(${a}deg)`; return { in: [{ transform: f(50, -0.8), opacity: 0 }, { transform: f(0, 0), opacity: 1 }], out: [{ transform: f(0, 0), opacity: 1 }, { transform: f(-50, -0.8), opacity: 0 }], ms: 800 }; },
  tumble: ({ w, dir }) => { const f = (x, r, s) => `perspective(${w * 1.6}px) translate(${x}%, 0%) rotateZ(${r}deg) scale(${s})`; return { in: [{ transform: f(110 * dir, 90 * dir, 0.6) }, { transform: f(0, 0, 1) }], out: [{ transform: f(0, 0, 1) }, { transform: f(-110 * dir, -90 * dir, 0.6) }], ms: 900 }; },
  roll: ({ dir }) => ({ in: move(`translate(${100 * dir}%, 0%) rotate(${120 * dir}deg)`, 'translate(0%, 0%) rotate(0deg)'), out: [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.9)', opacity: 0 }], ms: 900 }),
  gallery: ({ w, dir }) => { const f = (x, z, a) => `perspective(${w * 1.6}px) translate3d(${x * dir}%, 0px, ${z * w}px) rotateY(${a * dir}deg)`; return { in: [{ transform: f(120, -0.5, -45) }, { transform: f(60, -0.5, -30), offset: 0.5 }, { transform: f(0, 0, 0) }], out: [{ transform: f(0, 0, 0) }, { transform: f(-60, -0.5, 30), offset: 0.5 }, { transform: f(-120, -0.5, 45) }], ms: 1000, easing: 'ease-in-out' }; },
  fall: ({ w }) => ({ in: steady, out: [{ transform: `perspective(${w * 1.6}px) translate(0%, 0%) rotateX(0deg) rotateZ(0deg)` }, { transform: `perspective(${w * 1.6}px) translate(0%, 130%) rotateX(-55deg) rotateZ(12deg)` }], over: 'out', ms: 800, easing: 'ease-in' }),
};

/** What a kind does on pages w × h: { in, out, ms, easing, origin?, over?, back? }, or null for none (and unknown kinds). */
export function transitionOf(kind, { w, h, dir = 1 }) {
  const make = MOVES[kind];
  if (!make) return null;
  return { ms: 700, easing: 'cubic-bezier(.3, .7, .2, 1)', ...make({ w, h, dir }) };
}

/**
 * Plays a transition on the page that comes in and the one that leaves (null when there is none):
 * → { ms, animations }, or null when nothing moves. `options` go to the animations (iterations …).
 */
export function playTransition(kind, incoming, leaving, { w, h, dir = 1, ...options }) {
  const move = transitionOf(kind, { w, h, dir });
  if (!move) return null;
  const timing = { duration: move.ms, easing: move.easing, fill: 'both', ...options };
  incoming.style.zIndex = move.over === 'out' ? '1' : '2';
  incoming.style.transformOrigin = move.origin?.[0] ?? '';
  const animations = [incoming.animate(move.in, timing)];
  if (leaving) {
    leaving.style.zIndex = move.over === 'out' ? '2' : '1';
    leaving.style.transformOrigin = move.origin?.[1] ?? '';
    animations.push(leaving.animate(move.out, timing));
  }
  return { ms: move.ms, back: move.back ?? '', animations };
}

// ───────────────────────── the tiles of the Animate tab

const still = new WeakMap();
/** Every tile stands at the middle of its transition, so that each one looks like what it does. */
export function readyTransitionTiles(host) {
  for (const box of host.querySelectorAll('.trans-demo')) {
    const [leaving, incoming] = box.children;
    if (!incoming || still.has(box)) continue;
    const played = playTransition(box.dataset.kind, incoming, leaving, { w: 60, h: 38 });
    if (!played) continue;
    box.style.background = played.back;
    for (const a of played.animations) { a.pause(); a.currentTime = played.ms * (box.dataset.kind.startsWith('fade') ? 0.62 : 0.42); }
    still.set(box, played);
  }
}

/** The tile under the pointer plays over and over; it stands still again when the pointer leaves. */
export function runTransitionTile(box, on) {
  const played = still.get(box);
  if (!played) return;
  for (const a of played.animations) {
    a.effect.updateTiming({ iterations: on ? Infinity : 1, endDelay: 0 });
    if (on) { a.currentTime = 0; a.play(); } else { a.pause(); a.currentTime = played.ms * (box.dataset.kind.startsWith('fade') ? 0.62 : 0.42); }
  }
}
