// Ink renderer (package draw, DOM-free strings): an `ink` element as SVG — pressure strokes as
// filled outlines, even strokes as round-capped centre lines, highlighters as flat translucent
// multiply strokes, pencil grain (turbulence mask) and the effect pens (rainbow, galaxy, gold,
// silver, bronze, rose gold, lava, ocean, pearl). Also the partial drawing used by Ink Replay /
// the Replay and Line Draw builds (replayInk; DOM, called from show/effects.js).
import { resolveColor } from '../core/model.js';
import { inkScale, hasPressure, pressureWidth, centerlinePath, outlinePath, strokesAt, replayStrokes, inkDuration } from '../draw/inkGeom.js';
import { chiselPath } from '../show/inkTools.js';   // show package: the highlighter's chisel tip (same as in the slide show)

/** Effect pens: gradient stops (pos 0..1, colour). */
export const EFFECT_STOPS = {
  rainbow: [[0, '#ff0000'], [0.17, '#ff8a00'], [0.33, '#ffe600'], [0.5, '#14e81e'], [0.67, '#00a2ff'], [0.83, '#7a1cff'], [1, '#ff00c8']],
  galaxy: [[0, '#1b1464'], [0.35, '#5b2a9c'], [0.6, '#c2338f'], [0.85, '#2a62c9'], [1, '#0b1f5c']],
  gold: [[0, '#8a6512'], [0.25, '#f7dc6f'], [0.5, '#b8860b'], [0.75, '#fff1a8'], [1, '#9c7418']],
  silver: [[0, '#6e6e6e'], [0.3, '#f4f4f4'], [0.55, '#9c9c9c'], [0.8, '#ffffff'], [1, '#7a7a7a']],
  bronze: [[0, '#6b3e13'], [0.3, '#d99a5b'], [0.55, '#8c5523'], [0.8, '#f0b77a'], [1, '#6b3e13']],
  rosegold: [[0, '#9e5a63'], [0.3, '#f6c6c3'], [0.55, '#b76e79'], [0.8, '#ffe0dc'], [1, '#a35e68']],
  lava: [[0, '#6b0000'], [0.3, '#ff2d00'], [0.55, '#ffb300'], [0.8, '#ff4500'], [1, '#8b0000']],
  ocean: [[0, '#002e6b'], [0.35, '#0077c8'], [0.6, '#00c2e0'], [0.85, '#00e5c3'], [1, '#004d80']],
  pearl: [[0, '#f8f4ee'], [0.3, '#e8dff5'], [0.55, '#d6f0f4'], [0.8, '#fbe9f1'], [1, '#efe8dc']],
};

const n2 = (v) => Math.round(v * 100) / 100;

/** The paint of one stroke (+ its defs). */
function strokePaint(s, i, idp, resolve, w, h) {
  const fx = s.effect && s.effect !== 'none' && EFFECT_STOPS[s.effect];
  if (!fx) return { paint: resolve(s.color || '#000000'), defs: '' };
  const gid = `${idp}-g${i}`;
  let defs = `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${n2(Math.max(w, 1))}" y2="${n2(s.effect === 'rainbow' ? 0 : Math.max(h, 1))}">${fx.map(([p, c]) => `<stop offset="${p}" stop-color="${c}"/>`).join('')}</linearGradient>`;
  if (s.effect === 'galaxy') {
    // sparkles over the gradient: a star pattern painted on top of the stroke (see below)
    defs += `<pattern id="${gid}s" patternUnits="userSpaceOnUse" width="23" height="19"><circle cx="4" cy="5" r=".9" fill="#ffffff"/><circle cx="15" cy="12" r=".6" fill="#fff8c4"/><circle cx="19" cy="3" r=".5" fill="#ffffff"/><circle cx="9" cy="16" r=".45" fill="#e0f0ff"/></pattern>`;
  }
  return { paint: `url(#${gid})`, defs, sparkle: s.effect === 'galaxy' ? `url(#${gid}s)` : null };
}

/**
 * SVG markup (without the outer <svg>) of ink strokes in element coordinates.
 * @param el       ink element (w, h, view, strokes)
 * @param opts     { resolve(color) → css, idPrefix, strokes (override, e.g. partial), hit (hit-test paths) }
 */
export function inkSvgBody(el, opts = {}) {
  const resolve = opts.resolve || ((c) => c);
  const idp = opts.idPrefix || `ink${el.id || ''}`;
  const { sx, sy } = inkScale(el);
  const k = Math.sqrt(Math.abs(sx * sy)) || 1;
  const strokes = opts.strokes || el.strokes || [];
  let defs = '', body = '', hits = '';
  let pencil = false;
  strokes.forEach((s, i) => {
    if (!s.pts?.length) return;
    const pts = s.pts.map((q) => [q[0] * sx, q[1] * sy, q[2] ?? 0.5, q[3] ?? 0]);
    const base = (s.width || 3) * k;
    const pp = strokePaint(s, i, idp, resolve, el.w, el.h);
    defs += pp.defs;
    const op = s.opacity ?? (s.tool === 'highlighter' ? 0.5 : 1);
    const opA = op < 1 ? ` opacity="${n2(op)}"` : '';
    const blend = s.tool === 'highlighter' ? ' style="mix-blend-mode:multiply"' : '';
    const filt = s.tool === 'pencil' ? ` filter="url(#${idp}-pencil)"` : '';
    if (s.tool === 'pencil') pencil = true;
    let d, shape;
    if (s.tool !== 'highlighter' && hasPressure(s)) {
      d = outlinePath(pts, (j) => pressureWidth(base, pts[j][2], s.tool));
      shape = `<path class="ink-s" d="${d}" fill="${pp.paint}"${opA}${blend}${filt}/>`;
      if (pp.sparkle) shape += `<path d="${d}" fill="${pp.sparkle}"${opA}/>`;
    } else {
      d = centerlinePath(pts);
      const cap = s.tool === 'highlighter' ? 'square' : 'round';
      const sw = n2(pressureWidth(base, 0.5, s.tool));
      shape = s.tool === 'highlighter'
        ? `<path class="ink-s" d="${chiselPath(pts, sw)}" fill="${pp.paint}"${opA}${blend}/>`   // a flat chisel-tip marker, multiplied: text under it stays readable
        : `<path class="ink-s" d="${d}" fill="none" stroke="${pp.paint}" stroke-width="${sw}" stroke-linecap="${cap}" stroke-linejoin="round"${opA}${blend}${filt}/>`;
      if (pp.sparkle) shape += `<path d="${d}" fill="none" stroke="${pp.sparkle}" stroke-width="${sw}" stroke-linecap="${cap}" stroke-linejoin="round"${opA}/>`;
    }
    body += `<g class="ink-stroke" data-i="${i}">${shape}</g>`;
    if (opts.hit !== false) hits += `<path class="ink-hit" d="${centerlinePath(pts)}" fill="none" stroke="transparent" stroke-width="${n2(Math.max(10, base * 1.5 + 6))}" stroke-linecap="round"/>`;
  });
  if (pencil) defs += `<filter id="${idp}-pencil" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="3" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.6" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>`;
  return (defs ? `<defs>${defs}</defs>` : '') + body + hits;
}

/** The whole <svg> of an ink element. */
export function inkSvg(el, opts = {}) {
  return `<svg class="el-svg ink-svg" width="${n2(el.w)}" height="${n2(el.h)}" viewBox="0 0 ${n2(el.w)} ${n2(el.h)}" style="position:absolute;left:0;top:0;overflow:visible">${inkSvgBody(el, opts)}</svg>`;
}

/** render.js: the inner markup of an ink element box. */
export function inkInner(e, ctx, id) {
  return inkSvg(e, { resolve: (c) => resolveColor(c, ctx.theme), idPrefix: id, hit: ctx.mode === 'edit' });
}

/**
 * Ink Replay as a build (Replay / Rewind, and Line Draw on ink): a timing carrier animation on the
 * target and a frame loop that redraws the ink as it was at each moment. Returns [Animation].
 * opts { enter, uniform (Line Draw: even speed), resolve }
 */
export function replayInk(target, el, timing, opts = {}) {
  const svg = target.querySelector?.('svg.ink-svg');
  if (!svg || !el?.strokes?.length) return null;
  const strokes = replayStrokes(el.strokes, { uniform: !!opts.uniform, total: 1000 });
  const total = inkDuration(strokes) || 1;
  const enter = opts.enter !== false;
  const full = svg.innerHTML;
  const resolve = opts.resolve || ((c) => c);
  const idp = `rp${Math.random().toString(36).slice(2, 7)}`;
  const carrier = target.animate([{ opacity: 1 }, { opacity: 1 }], timing);
  let last = -1, done = false;
  const draw = () => {
    if (done) return;
    const prog = carrier.effect?.getComputedTiming?.().progress;
    const p = prog == null ? (carrier.playState === 'finished' ? 1 : 0) : prog;
    const t = (enter ? p : 1 - p) * total;
    if (Math.abs(t - last) > 0.5) { last = t; svg.innerHTML = inkSvgBody(el, { resolve, idPrefix: idp, strokes: strokesAt(strokes, t), hit: false }); }
    requestAnimationFrame(draw);
  };
  draw();
  const restore = () => { done = true; svg.innerHTML = full; };
  carrier.finished.then(restore, restore);
  // cancel() (the engine cancels finished builds) also puts the full drawing back
  const cancel = carrier.cancel.bind(carrier);
  carrier.cancel = () => { cancel(); restore(); };
  return [carrier];
}
