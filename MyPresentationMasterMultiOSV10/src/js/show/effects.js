// Effect engine for object animations (builds): every PowerPoint entrance / emphasis / exit
// effect, the Keynote builds and motion paths, as Web Animations. Slide transitions live in
// transitions.js (CSS) and glTransitions.js (WebGL); the catalogue (names, categories, options,
// path presets, step model) in catalog.js. Shared by the slide show, the gallery previews and
// the movie export.
import { anagramBuild } from '../designfile/keynoteFx.js';   // package designfile
import { ANIM_EFFECTS, OPTION_SETS, effectInfo, samplePath } from './catalog.js';
import { EFFECTS_3D, is3dEffect, frames3d } from '../media/effects3d.js';
import { replayInk } from '../render/ink.js';   // package draw: Ink Replay / Line Draw on ink
export { ANIM_EFFECTS, TRANSITIONS, OPTION_SETS } from './catalog.js';
export { runTransition, playTransition } from './transitions.js';

// media package: 3D model effects (Arrive, Turntable, Swing, Jump & Turn, Leave) — media/effects3d.js
for (const [k, list] of Object.entries(EFFECTS_3D)) for (const fx of list) if (!ANIM_EFFECTS[k].includes(fx)) ANIM_EFFECTS[k].push(fx);

export const DIRECTIONS = ['left', 'right', 'up', 'down'];
/** Effects that have effect options (direction / variant). */
export const DIRECTIONAL = new Set(Object.keys(ANIM_EFFECTS).flatMap((k) => ANIM_EFFECTS[k].filter((id) => effectInfo(k, id)?.opts)));

const EASE = { in: 'cubic-bezier(.2,.7,.2,1)', out: 'cubic-bezier(.6,0,.8,.3)', both: 'cubic-bezier(.45,0,.2,1)' };
const ID = 'translate(0px,0px) scale(1) rotate(0deg)';
const vec = (d) => ({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], upLeft: [-1, -1], upRight: [1, -1], downLeft: [-1, 1], downRight: [1, 1] }[d] || [0, 1]);

let linearOk = null;
function linearSupported() {
  if (linearOk != null) return linearOk;
  try { document.createElement('div').animate([{ opacity: 1 }, { opacity: 1 }], { duration: 1, easing: 'linear(0, 1)' }).cancel(); linearOk = true; } catch { linearOk = false; }
  return linearOk;
}
/**
 * Easing for the animation's timing options: smooth start / smooth end (seconds, PowerPoint
 * acceleration / deceleration) and bounce end (seconds), as a CSS linear() curve where supported.
 */
export function timingEasing(a, fallback) {
  const d = Math.max(0.05, a.duration ?? 0.5);
  const acc = Math.min(1, Math.max(0, (a.smoothStart || 0) / d)), dec = Math.min(1 - acc, Math.max(0, (a.smoothEnd || 0) / d));
  const bounce = Math.min(0.9, Math.max(0, (a.bounceEnd || 0) / d));
  if (!acc && !dec && !bounce) return fallback;
  if (typeof document === 'undefined' || !linearSupported()) return `cubic-bezier(${(acc * 0.9).toFixed(3)},0,${(1 - dec * 0.9).toFixed(3)},1)`;
  const vmax = 1 / (1 - acc / 2 - dec / 2);
  const pos = (t) => {
    if (t < acc) return (vmax * t * t) / (2 * acc);
    if (t <= 1 - dec) return vmax * (acc / 2) + vmax * (t - acc);
    const r = 1 - t;
    return 1 - (vmax * r * r) / (2 * dec);
  };
  const pts = [];
  const N = 48;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    let y;
    if (bounce && t > 1 - bounce) { const k = (t - (1 - bounce)) / bounce; y = 1 - Math.abs(Math.sin(k * Math.PI * 2.5)) * (1 - k) * 0.18; }
    else y = pos(bounce ? Math.min(1, t / (1 - bounce)) : t);
    pts.push(`${y.toFixed(4)} ${(t * 100).toFixed(2)}%`);
  }
  return `linear(${pts.join(', ')})`;
}

// ── mask frames (dissolve, random bars, checkerboard, strips): small canvases as data URLs ──
const maskCache = new Map();
function maskFrames(kind, opt, n = 12) {
  const key = `${kind}:${opt}:${n}`;
  if (maskCache.has(key)) return maskCache.get(key);
  if (typeof document === 'undefined') return ['none', 'none'];
  const cols = kind === 'randomBars' ? (opt === 'vertical' ? 96 : 1) : kind === 'checker' ? 10 : kind === 'strips' ? 24 : 48;
  const rows = kind === 'randomBars' ? (opt === 'vertical' ? 1 : 64) : kind === 'checker' ? 8 : kind === 'strips' ? 16 : 27;
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([c, r]);
  let order = null;
  if (kind === 'strips') {
    const [dx, dy] = vec(opt || 'downRight');
    order = cells.map(([c, r]) => ({ c, r, k: (dx < 0 ? cols - 1 - c : c) + (dy < 0 ? rows - 1 - r : r) })).sort((a, b) => a.k - b.k);
  } else if (kind !== 'checker') {
    let seed = 7;
    const rr = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    order = cells.map(([c, r]) => ({ c, r, k: rr() })).sort((a, b) => a.k - b.k);
  }
  const out = [];
  const cv = document.createElement('canvas');
  const cw = kind === 'checker' ? 16 : 4;
  cv.width = cols * cw; cv.height = rows * cw;
  const g = cv.getContext('2d');
  for (let f = 0; f <= n; f++) {
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#000';
    const k = f / n;
    if (kind === 'checker') {
      for (const [c, r] of cells) {
        const p = Math.min(1, Math.max(0, k * 1.5 - (r % 2 ? 0.5 : 0) * 0.5 * 2 * 0.5));
        if (opt === 'vertical') g.fillRect(c * cw, r * cw, cw, cw * p); else g.fillRect(c * cw, r * cw, cw * p, cw);
      }
    } else {
      const m = Math.round(k * order.length);
      for (let i = 0; i < m; i++) g.fillRect(order[i].c * cw, order[i].r * cw, cw, cw);
    }
    out.push(`url("${cv.toDataURL()}")`);
  }
  maskCache.set(key, out);
  return out;
}
const maskKeys = (urls, enter) => (enter ? urls : [...urls].reverse()).map((u) => ({ maskImage: u, webkitMaskImage: u, maskSize: '100% 100%', webkitMaskSize: '100% 100%' }));
const blindsMask = (k, vertical) => { const p = Math.round(k * 1000) / 100; const g = `repeating-linear-gradient(to ${vertical ? 'right' : 'bottom'}, #000 0%, #000 ${p}%, transparent ${p}%, transparent 10%)`; return { maskImage: g, webkitMaskImage: g }; };
const radialMask = (k, inward) => { const r = Math.round(k * 75); const g = inward ? `radial-gradient(circle at 50% 50%, transparent ${75 - r}%, #000 ${75 - r + 0.5}%)` : `radial-gradient(circle at 50% 50%, #000 ${r}%, transparent ${r + 0.5}%)`; return { maskImage: g, webkitMaskImage: g }; };

const pct = (v) => `${Math.round(v * 1000) / 10}%`;
const HOLE_OUTER = '0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%';
const holePoly = (inner) => `polygon(evenodd, ${HOLE_OUTER}, ${inner})`;
const boxPts = (k) => { const a = 50 - k * 50, b = 50 + k * 50; return `${a}% ${a}%, ${b}% ${a}%, ${b}% ${b}%, ${a}% ${b}%, ${a}% ${a}%`; };
const diamondPts = (k) => { const r = k * 100; return `50% ${50 - r}%, ${50 + r}% 50%, 50% ${50 + r}%, ${50 - r}% 50%, 50% ${50 - r}%`; };
const plusPts = (k) => { const a = 50 - k * 60, b = 50 - k * 25, c = 50 + k * 25, d = 50 + k * 60; return `${b}% ${a}%, ${c}% ${a}%, ${c}% ${b}%, ${d}% ${b}%, ${d}% ${c}%, ${c}% ${c}%, ${c}% ${d}%, ${b}% ${d}%, ${b}% ${c}%, ${a}% ${c}%, ${a}% ${b}%, ${b}% ${b}%, ${b}% ${a}%`; };
/** Wheel / wedge wipes: n sectors opened to fraction k (fixed vertex count, so frames interpolate). */
export function sectors(k, n = 1, sym = false) {
  const M = 10;
  const pts = [];
  for (let s = 0; s < n; s++) {
    const base = (s / n) * Math.PI * 2, span = (k * Math.PI * 2) / n;
    pts.push('50% 50%');
    for (let i = 0; i <= M; i++) {
      const ang = sym ? base - span / 2 + (span * i) / M : base + (span * i) / M;
      pts.push(`${(50 + Math.sin(ang) * 150).toFixed(2)}% ${(50 - Math.cos(ang) * 150).toFixed(2)}%`);
    }
  }
  pts.push('50% 50%');
  return `polygon(${pts.join(',')})`;
}

/**
 * Keyframes for a whole-target animation.
 * @param a     animation { kind, effect, direction, duration, amount, color, path, … }
 * @param box   element (box in slide px { x, y, w, h, type })
 * @param size  slide size { w, h }
 * @returns { frames, options, final, special? } — special: DOM effect name handled by playBuild
 */
export function animFrames(a, box, size) {
  if (is3dEffect(a.effect)) return frames3d(a, box, size);   // media package (3D models)
  const kind = a.kind;
  if (kind === 'path') return pathFrames(a);
  const dur = Math.max(0.05, a.duration ?? 0.5) * 1000;
  const enter = kind === 'entrance';
  const dir = a.direction || effectInfo(kind, a.effect)?.def || 'down';
  const [dx, dy] = vec(dir);
  const off = (sx, sy) => {
    const tx = sx < 0 ? -(box.x + box.w + 20) : sx > 0 ? size.w - box.x + 20 : 0;
    const ty = sy < 0 ? -(box.y + box.h + 20) : sy > 0 ? size.h - box.y + 20 : 0;
    return `translate(${Math.round(tx)}px, ${Math.round(ty)}px)`;
  };
  const opts = { duration: dur, easing: EASE.both, fill: 'both' };
  const pair = (from, to) => (enter ? [from, to] : [to, from]);
  const seq = (list) => {
    if (enter) return list;
    const n = list.length;
    return list.map((f, i) => ({ ...list[n - 1 - i], offset: list[n - 1 - i].offset != null ? 1 - list[n - 1 - i].offset : undefined })).map((f) => { if (f.offset === undefined) delete f.offset; return f; });
  };
  const P = 'perspective(900px) ';
  const cx = size.w / 2 - (box.x + box.w / 2), cy = size.h / 2 - (box.y + box.h / 2);
  let frames, special = null;
  switch (a.effect) {
    case 'appear': case 'disappear': frames = enter ? [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.001 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 1, offset: 0.999 }, { opacity: 0 }]; opts.duration = 1; break;
    case 'fade': frames = pair({ opacity: 0 }, { opacity: 1 }); opts.easing = 'linear'; break;
    case 'dissolve': frames = maskKeys(maskFrames('dissolve', ''), enter); opts.easing = 'linear'; break;
    case 'randomBars': frames = maskKeys(maskFrames('randomBars', dir), enter); opts.easing = 'linear'; break;
    case 'checkerboard': frames = maskKeys(maskFrames('checker', dir), enter); opts.easing = 'linear'; break;
    case 'strips': frames = maskKeys(maskFrames('strips', dir), enter); opts.easing = 'linear'; break;
    case 'blinds': frames = Array.from({ length: 11 }, (_, i) => blindsMask(enter ? i / 10 : 1 - i / 10, dir === 'vertical')); opts.easing = 'linear'; break;
    case 'box': frames = dir === 'in' ? [{ clipPath: holePoly(boxPts(1)) }, { clipPath: holePoly(boxPts(0)) }] : [{ clipPath: 'inset(50% 50% 50% 50%)' }, { clipPath: 'inset(0% 0% 0% 0%)' }]; if (!enter) frames.reverse(); break;
    case 'circle': case 'iris': frames = Array.from({ length: 11 }, (_, i) => radialMask(enter ? i / 10 : 1 - i / 10, dir === 'in')); opts.easing = 'linear'; break;
    case 'diamond': frames = dir === 'in' ? [{ clipPath: holePoly(diamondPts(1)) }, { clipPath: holePoly(diamondPts(0)) }] : [{ clipPath: `polygon(${diamondPts(0)})` }, { clipPath: `polygon(${diamondPts(1)})` }]; if (!enter) frames.reverse(); break;
    case 'plus': frames = dir === 'in' ? [{ clipPath: holePoly(plusPts(1.2)) }, { clipPath: holePoly(plusPts(0)) }] : [{ clipPath: `polygon(${plusPts(0)})` }, { clipPath: `polygon(${plusPts(1.4)})` }]; if (!enter) frames.reverse(); break;
    case 'wedge': frames = Array.from({ length: 9 }, (_, i) => ({ clipPath: sectors(enter ? i / 8 : 1 - i / 8, 1, true) })); opts.easing = 'linear'; break;
    case 'wheel': { const n = Number(dir) || 1; frames = Array.from({ length: 9 }, (_, i) => ({ clipPath: sectors(enter ? i / 8 : 1 - i / 8, n) })); opts.easing = 'linear'; break; }
    case 'fly': frames = pair({ transform: off(dx, dy) }, { transform: ID }); opts.easing = enter ? EASE.in : EASE.out; break;
    case 'moveIn': frames = pair({ transform: off(dx, dy) }, { transform: ID }); opts.easing = enter ? 'cubic-bezier(.1,.9,.2,1)' : 'cubic-bezier(.8,0,.9,.1)'; break;
    case 'peek': {
      const w = Math.round(box.w), h = Math.round(box.h);
      const t0 = { left: `translate(${-w}px,0px)`, right: `translate(${w}px,0px)`, up: `translate(0px,${-h}px)`, down: `translate(0px,${h}px)` }[dir] || `translate(0px,${h}px)`;
      const c0 = { left: `inset(0px 0px 0px ${w}px)`, right: `inset(0px ${w}px 0px 0px)`, up: `inset(${h}px 0px 0px 0px)`, down: `inset(0px 0px ${h}px 0px)` }[dir] || `inset(0px 0px ${h}px 0px)`;
      frames = pair({ transform: t0, clipPath: c0 }, { transform: 'translate(0px,0px)', clipPath: 'inset(0px 0px 0px 0px)' });
      break;
    }
    case 'split': {
      const v = dir || 'verticalOut';
      const horiz = v.startsWith('horizontal');
      if (v.endsWith('Out')) frames = pair({ clipPath: horiz ? 'inset(50% 0% 50% 0%)' : 'inset(0% 50% 0% 50%)' }, { clipPath: 'inset(0% 0% 0% 0%)' });
      else {
        const hole = (k) => (horiz ? `0% ${50 - k * 50}%, 100% ${50 - k * 50}%, 100% ${50 + k * 50}%, 0% ${50 + k * 50}%, 0% ${50 - k * 50}%` : `${50 - k * 50}% 0%, ${50 + k * 50}% 0%, ${50 + k * 50}% 100%, ${50 - k * 50}% 100%, ${50 - k * 50}% 0%`);
        frames = pair({ clipPath: holePoly(hole(1)) }, { clipPath: holePoly(hole(0)) });
      }
      break;
    }
    case 'wipe': {
      const from = { left: 'inset(0% 100% 0% 0%)', right: 'inset(0% 0% 0% 100%)', up: 'inset(0% 0% 100% 0%)', down: 'inset(100% 0% 0% 0%)' }[dir] || 'inset(100% 0% 0% 0%)';
      frames = pair({ clipPath: from }, { clipPath: 'inset(0% 0% 0% 0%)' });
      break;
    }
    case 'typewriter': frames = pair({ clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)' }); opts.easing = `steps(${Math.max(4, Math.round(box.w / 18))})`; break;
    case 'expand': frames = pair({ transform: 'scale(0.7, 1)', opacity: 0 }, { transform: ID, opacity: 1 }); break;
    case 'swivel': { const ax = dir === 'vertical' ? 'X' : 'Y'; frames = pair({ transform: `${P}rotate${ax}(-1440deg)`, opacity: 0 }, { transform: `${P}rotate${ax}(0deg)`, opacity: 1 }); opts.easing = 'cubic-bezier(.2,.8,.3,1)'; break; }
    case 'basicSwivel': { const ax = dir === 'vertical' ? 'X' : 'Y'; frames = pair({ transform: `${P}rotate${ax}(90deg)`, opacity: 0 }, { transform: `${P}rotate${ax}(0deg)`, opacity: 1 }); break; }
    case 'zoom': frames = dir === 'slideCenter' ? pair({ transform: `translate(${Math.round(cx)}px, ${Math.round(cy)}px) scale(0.01)`, opacity: 0 }, { transform: ID, opacity: 1 }) : pair({ transform: 'scale(0.05)', opacity: 0 }, { transform: ID, opacity: 1 }); break;
    case 'basicZoom': {
      const m = { in: 'scale(0.01)', inCenter: `translate(${Math.round(cx)}px, ${Math.round(cy)}px) scale(0.01)`, inSlightly: 'scale(0.8)', out: 'scale(4)', outBottom: `translate(0px, ${Math.round(size.h - box.y)}px) scale(4)`, outSlightly: 'scale(1.2)' }[dir] || 'scale(0.01)';
      frames = pair({ transform: m, opacity: 0 }, { transform: ID, opacity: 1 });
      break;
    }
    case 'centerRevolve': frames = seq([{ transform: `translate(${Math.round(cx * 0.6)}px, ${Math.round(Math.abs(cy) + 140)}px) scale(0.6)`, opacity: 0 }, { transform: `translate(${Math.round(-cx * 0.4)}px, 60px) scale(0.85)`, opacity: 0.7, offset: 0.5 }, { transform: ID, opacity: 1 }]); break;
    case 'compress': frames = pair({ transform: 'scale(1.6, 0.25)', opacity: 0 }, { transform: ID, opacity: 1 }); break;
    case 'float': { const s = dir === 'down' ? -1 : 1; frames = pair({ transform: `translate(0px, ${s * 70}px)`, opacity: 0 }, { transform: ID, opacity: 1 }); opts.easing = EASE.in; break; }
    case 'growTurn': frames = pair({ transform: 'scale(0.05) rotate(-90deg)', opacity: 0 }, { transform: ID, opacity: 1 }); break;
    case 'rise': frames = pair({ transform: 'translate(0px, 90px)', opacity: 0 }, { transform: ID, opacity: 1 }); opts.easing = enter ? 'cubic-bezier(.2,1.3,.4,1)' : EASE.out; break;
    case 'spinner': frames = pair({ transform: 'rotate(-540deg) scale(0.3)', opacity: 0 }, { transform: ID, opacity: 1 }); opts.easing = 'cubic-bezier(.15,.75,.3,1)'; break;
    case 'stretch': {
      const o = { across: ['scale(0, 1)', '50% 50%'], fromBottom: ['scale(1, 0)', '50% 100%'], fromTop: ['scale(1, 0)', '50% 0%'], fromLeft: ['scale(0, 1)', '0% 50%'], fromRight: ['scale(0, 1)', '100% 50%'] }[dir] || ['scale(0, 1)', '50% 50%'];
      frames = pair({ transform: o[0], transformOrigin: o[1] }, { transform: ID, transformOrigin: o[1] });
      break;
    }
    case 'grow':
      if (kind === 'emphasis') { const k = (a.amount || 150) / 100; frames = [{ transform: 'scale(1)' }, { transform: `scale(${k})` }]; opts.fill = 'forwards'; }
      else frames = pair({ transform: 'scale(0.3)', opacity: 0 }, { transform: ID, opacity: 1 });
      break;
    case 'shrink': frames = [{ transform: ID, opacity: 1 }, { transform: 'scale(0.2)', opacity: 0 }]; break;
    case 'spin':
      if (kind === 'emphasis') { const s = dir === 'ccw' ? -1 : 1; frames = [{ transform: 'rotate(0deg)' }, { transform: `rotate(${s * (a.amount || 360)}deg)` }]; opts.fill = 'forwards'; }
      else { const s = dir === 'ccw' ? 1 : -1; frames = pair({ transform: `rotate(${s * 360}deg) scale(0.2)`, opacity: 0 }, { transform: ID, opacity: 1 }); }
      break;
    case 'blur': frames = pair({ filter: 'blur(24px)', opacity: 0 }, { filter: 'blur(0px)', opacity: 1 }); break;
    case 'boomerang': frames = seq([{ transform: `${P}translate(${Math.round(size.w - box.x)}px, 0px) rotateY(-80deg) scale(0.4)`, opacity: 0 }, { transform: `${P}translate(-60px, 0px) rotateY(30deg) scale(1.05)`, opacity: 1, offset: 0.65 }, { transform: `${P}translate(0px, 0px) rotateY(0deg) scale(1)`, opacity: 1 }]); break;
    case 'bounce':
      if (kind === 'emphasis') { frames = [{ transform: 'translate(0px,0px)' }, { transform: 'translate(0px,-40px)', offset: 0.3 }, { transform: 'translate(0px,0px)', offset: 0.55 }, { transform: 'translate(0px,-14px)', offset: 0.75 }, { transform: 'translate(0px,0px)' }]; opts.easing = 'ease-in-out'; }
      else { frames = seq([{ transform: 'translate(0px,-300px)', opacity: 0 }, { transform: 'translate(0px,0px)', opacity: 1, offset: 0.5 }, { transform: 'translate(0px,-60px)', opacity: 1, offset: 0.7 }, { transform: 'translate(0px,0px)', opacity: 1, offset: 0.85 }, { transform: 'translate(0px,-15px)', opacity: 1, offset: 0.93 }, { transform: 'translate(0px,0px)', opacity: 1 }]); opts.easing = 'linear'; }
      break;
    // Credits: rolls up like film credits — in from below the slide, out over the top
    case 'credits': frames = enter ? [{ transform: `translate(0px, ${Math.round(size.h - box.y + 20)}px)` }, { transform: ID }] : [{ transform: ID }, { transform: `translate(0px, ${Math.round(-(box.y + box.h + 20))}px)` }]; opts.easing = 'linear'; break;
    case 'curveUp': frames = seq([{ transform: `translate(${Math.round(size.w - box.x)}px, ${Math.round(size.h - box.y)}px) scale(2)`, opacity: 0 }, { transform: `translate(${Math.round((size.w - box.x) * 0.3)}px, -80px) scale(1.3)`, opacity: 1, offset: 0.6 }, { transform: ID, opacity: 1 }]); break;
    case 'drop': frames = pair({ transform: `translate(0px, ${Math.round(-(box.y + box.h + 20))}px)`, opacity: 0 }, { transform: ID, opacity: 1 }); opts.easing = enter ? 'cubic-bezier(.3,1.4,.5,1)' : EASE.out; break;
    case 'flip':
      if (kind === 'emphasis') frames = [{ transform: `${P}rotateY(0deg)` }, { transform: `${P}rotateY(360deg)` }];
      else frames = pair({ transform: `${P}translate(0px, -40px) rotateX(90deg)`, opacity: 0 }, { transform: `${P}translate(0px, 0px) rotateX(0deg)`, opacity: 1 });
      break;
    case 'pinwheel': frames = pair({ transform: 'rotate(720deg) scale(0)', opacity: 0 }, { transform: ID, opacity: 1 }); break;
    case 'spiral': frames = seq(Array.from({ length: 9 }, (_, i) => { const k = 1 - i / 8, ang = k * Math.PI * 3; return { transform: `translate(${Math.round(Math.cos(ang) * 400 * k)}px, ${Math.round(Math.sin(ang) * 260 * k)}px) scale(${(1 - k * 0.95).toFixed(3)})`, opacity: i ? 1 : 0, offset: i / 8 }; })); opts.easing = 'linear'; break;
    case 'swish': frames = pair({ transform: `translate(${Math.round(size.w - box.x)}px, -60px) skewX(-35deg)`, opacity: 0 }, { transform: 'translate(0px, 0px) skewX(0deg)', opacity: 1 }); opts.easing = EASE.in; break;
    // Thread: a thin, stretched thread of the object runs in from the side, then opens up to full height
    case 'thread': frames = seq([{ transform: `translate(${Math.round(size.w - box.x)}px, 0px) scale(2.2, 0.02)`, opacity: 1 }, { transform: 'translate(0px, 0px) scale(1.15, 0.02)', opacity: 1, offset: 0.5 }, { transform: 'translate(0px, 0px) scale(1, 0.02)', opacity: 1, offset: 0.6 }, { transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 }]); opts.easing = 'cubic-bezier(.3,.1,.3,1)'; break;
    case 'whip': frames = seq([{ transform: `translate(${Math.round(size.w - box.x)}px, 0px) scale(3, 0.6)`, opacity: 0 }, { transform: 'translate(-30px, 0px) scale(0.9, 1.1)', opacity: 1, offset: 0.7 }, { transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 }]); break;
    case 'pop':
      if (kind === 'emphasis') frames = [{ transform: 'scale(1)' }, { transform: 'scale(1.25)', offset: 0.4 }, { transform: 'scale(0.95)', offset: 0.75 }, { transform: 'scale(1)' }];
      else frames = enter ? [{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1, offset: 0.7 }, { transform: 'scale(1)', opacity: 1 }] : [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.15)', opacity: 1, offset: 0.3 }, { transform: 'scale(0)', opacity: 0 }];
      break;
    // ── Keynote builds ──
    case 'anvil': frames = [{ transform: `translate(0px, ${Math.round(-(box.y + box.h + 40))}px) scale(1, 1)`, offset: 0 }, { transform: 'translate(0px, 0px) scale(1.08, 0.86)', offset: 0.62 }, { transform: 'translate(0px, 0px) scale(0.97, 1.04)', offset: 0.8 }, { transform: 'translate(0px, 0px) scale(1, 1)' }]; opts.easing = 'linear'; special = 'dust'; break;
    case 'cube': { const ax = dy ? 'X' : 'Y', s = dx || -dy; const org = ax === 'Y' ? (s < 0 ? '0% 50%' : '100% 50%') : (s < 0 ? '50% 100%' : '50% 0%'); frames = pair({ transform: `${P}rotate${ax}(${(ax === 'Y' ? 1 : -1) * s * 90}deg)`, transformOrigin: org, opacity: 0.2 }, { transform: `${P}rotate${ax}(0deg)`, transformOrigin: org, opacity: 1 }); break; }
    case 'drift': frames = pair({ transform: `translate(${dx * 160}px, ${dy * 160}px) scale(0.6)`, opacity: 0 }, { transform: ID, opacity: 1 }); opts.easing = 'cubic-bezier(.1,.8,.25,1)'; break;
    case 'fadeScale': frames = pair({ transform: dir === 'out' ? 'scale(0.6)' : 'scale(1.5)', opacity: 0 }, { transform: ID, opacity: 1 }); break;
    case 'scale': frames = pair({ transform: dir === 'out' ? 'scale(2.2)' : 'scale(0.01)' }, { transform: ID }); break;
    case 'orbital': frames = seq([{ transform: `${P}translate(${Math.round(-cx)}px, 0px) translateZ(-900px) rotateY(-120deg)`, opacity: 0 }, { transform: `${P}translate(${Math.round(-cx * 0.4)}px, -40px) translateZ(-300px) rotateY(-50deg)`, opacity: 1, offset: 0.55 }, { transform: `${P}translate(0px, 0px) translateZ(0px) rotateY(0deg)`, opacity: 1 }]); break;
    case 'pivot': { const org = { upLeft: '0% 0%', upRight: '100% 0%', downLeft: '0% 100%', downRight: '100% 100%' }[dir] || '0% 100%'; const s = dir === 'upRight' || dir === 'downLeft' ? -1 : 1; frames = pair({ transform: `rotate(${s * 90}deg)`, transformOrigin: org, opacity: 0 }, { transform: 'rotate(0deg)', transformOrigin: org, opacity: 1 }); opts.easing = 'cubic-bezier(.3,1.3,.5,1)'; break; }
    case 'puff': frames = pair({ transform: 'scale(1.6)', filter: 'blur(14px)', opacity: 0 }, { transform: 'scale(1)', filter: 'blur(0px)', opacity: 1 }); opts.easing = EASE.in; break;
    case 'push': frames = pair({ transform: `${off(dx, dy)} scale(${dx ? 1.3 : 1}, ${dy ? 1.3 : 1})` }, { transform: `translate(0px, 0px) scale(1, 1)` }); opts.easing = 'cubic-bezier(.2,1.25,.4,1)'; break;
    case 'skid': { const s = dir === 'right' ? 1 : -1; frames = seq([{ transform: `translate(${s * size.w}px, 0px) skewX(${-s * 25}deg)` }, { transform: `translate(${-s * 30}px, 0px) skewX(${s * 18}deg)`, offset: 0.65 }, { transform: 'translate(0px, 0px) skewX(0deg)' }]); break; }
    case 'swoosh': frames = pair({ transform: `${P}translate(${Math.round(-box.x - box.w)}px, 60px) translateZ(400px) rotateY(60deg)`, opacity: 0 }, { transform: `${P}translate(0px, 0px) translateZ(0px) rotateY(0deg)`, opacity: 1 }); opts.easing = EASE.in; break;
    case 'twirl':
      if (kind === 'emphasis') frames = [{ transform: `${P}rotate(0deg) rotateY(0deg) scale(1)` }, { transform: `${P}rotate(180deg) rotateY(180deg) scale(1.2)`, offset: 0.5 }, { transform: `${P}rotate(360deg) rotateY(360deg) scale(1)` }];
      else frames = pair({ transform: `${P}rotate(-540deg) rotateY(-360deg) scale(0.2)`, opacity: 0 }, { transform: `${P}rotate(0deg) rotateY(0deg) scale(1)`, opacity: 1 });
      break;
    case 'comet': frames = pair({ transform: `translate(${Math.round(size.w - box.x)}px, ${Math.round(-box.y - box.h)}px) scale(0.3)`, filter: 'blur(10px)', opacity: 0 }, { transform: ID, filter: 'blur(0px)', opacity: 1 }); opts.easing = EASE.in; break;
    case 'flame': {
      const m = (a0, b0) => ({ maskImage: `linear-gradient(to top, transparent ${a0}%, #000 ${b0}%)`, webkitMaskImage: `linear-gradient(to top, transparent ${a0}%, #000 ${b0}%)` });
      frames = [{ ...m(-30, 0), filter: 'brightness(1) sepia(0)' }, { ...m(20, 50), filter: 'brightness(1.6) sepia(1) hue-rotate(-30deg)', offset: 0.4 }, { ...m(100, 130), filter: 'brightness(2) sepia(1) hue-rotate(-40deg)' }];
      special = 'embers';
      break;
    }
    case 'clothesline': { const s = dir === 'right' ? 1 : -1; frames = seq([{ transform: `translate(${s * size.w}px, 0px) rotate(${-s * 25}deg)`, transformOrigin: '50% 0%' }, { transform: `translate(0px, 0px) rotate(${s * 12}deg)`, transformOrigin: '50% 0%', offset: 0.6 }, { transform: 'translate(0px, 0px) rotate(-5deg)', transformOrigin: '50% 0%', offset: 0.8 }, { transform: 'translate(0px, 0px) rotate(0deg)', transformOrigin: '50% 0%' }]); break; }
    case 'lineDraw': special = 'lineDraw'; frames = [{ opacity: 1 }, { opacity: 1 }]; break;
    case 'replay': case 'rewind': special = 'inkReplay'; frames = pair({ clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)' }); opts.easing = 'linear'; break;   // package draw
    case 'keyboard': frames = enter ? [{ transform: 'translate(0px, -30px) scale(1.4)', opacity: 0 }, { transform: 'translate(0px, 4px) scale(0.95)', opacity: 1, offset: 0.6 }, { transform: 'translate(0px, 0px) scale(1)', opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }]; break;
    case 'shimmer':
      if (kind === 'emphasis') { frames = [{ transform: 'skewX(0deg)', filter: 'brightness(1)' }, { transform: 'skewX(-8deg)', filter: 'brightness(1.5)', offset: 0.3 }, { transform: 'skewX(6deg)', filter: 'brightness(1.2)', offset: 0.6 }, { transform: 'skewX(0deg)', filter: 'brightness(1)' }]; break; }
      special = 'shimmer'; frames = pair({ opacity: 0 }, { opacity: 1 }); break;
    case 'blast': case 'confetti': case 'sparkle': case 'vanish': case 'crumble': case 'fireworks': case 'gridBuild':
      special = a.effect; frames = pair({ opacity: 0 }, { opacity: 1 }); break;
    // ── emphasis ──
    case 'pulse': frames = [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }]; break;
    case 'teeter': frames = [{ transform: 'rotate(0deg)' }, { transform: 'rotate(6deg)' }, { transform: 'rotate(-6deg)' }, { transform: 'rotate(4deg)' }, { transform: 'rotate(-4deg)' }, { transform: 'rotate(0deg)' }]; break;
    case 'jiggle': frames = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ transform: `translate(${i % 2 ? 4 : -4}px, ${i % 3 ? 2 : -2}px)` })).concat([{ transform: 'translate(0px, 0px)' }]); break;
    case 'wave': frames = [{ transform: 'translateY(0px) skewX(0deg)' }, { transform: 'translateY(-12px) skewX(6deg)' }, { transform: 'translateY(6px) skewX(-6deg)' }, { transform: 'translateY(0px) skewX(0deg)' }]; special = 'waveText'; break;
    case 'flash': frames = [{ opacity: 1 }, { opacity: 0 }, { opacity: 1 }, { opacity: 0 }, { opacity: 1 }]; break;
    case 'blink': frames = [{ opacity: 1 }, { opacity: 0, offset: 0.25 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 0.51 }, { opacity: 1 }]; opts.easing = 'linear'; break;
    case 'bold': frames = [{ filter: 'brightness(1)', transform: 'scale(1)' }, { filter: 'brightness(1.6) drop-shadow(0 0 8px #fff)', transform: 'scale(1.05)' }, { filter: 'brightness(1)', transform: 'scale(1)' }]; special = 'boldText'; break;
    case 'boldReveal': frames = [{ transform: 'scale(1)' }, { transform: 'scale(1.06)', offset: 0.5 }, { transform: 'scale(1)' }]; special = 'boldText'; break;
    case 'darken': frames = [{ filter: 'brightness(1)' }, { filter: 'brightness(0.55)' }]; opts.fill = 'forwards'; break;
    case 'lighten': frames = [{ filter: 'brightness(1)' }, { filter: 'brightness(1.5)' }]; opts.fill = 'forwards'; break;
    case 'desaturate': frames = [{ filter: 'grayscale(0)' }, { filter: 'grayscale(1)' }]; opts.fill = 'forwards'; break;
    case 'complementaryColor': frames = [{ filter: 'hue-rotate(0deg)' }, { filter: 'hue-rotate(180deg)' }]; opts.fill = 'forwards'; break;
    case 'contrastingColor': frames = [{ filter: 'hue-rotate(0deg) saturate(1)' }, { filter: 'hue-rotate(110deg) saturate(1.6)' }]; opts.fill = 'forwards'; break;
    case 'transparency': frames = [{ opacity: 1 }, { opacity: Math.max(0, 1 - (a.amount ?? 50) / 100) }]; opts.fill = 'forwards'; break;
    case 'color': frames = [{ filter: 'hue-rotate(0deg)' }, { filter: `hue-rotate(${a.amount || 120}deg)` }]; opts.fill = 'forwards'; break;
    case 'fillColor': case 'lineColor': case 'objectColor': case 'fontColor': case 'brushColor': case 'colorPulse': case 'growWithColor': case 'underline':
      special = a.effect; frames = [{ opacity: 1 }, { opacity: 1 }]; break;
    default: frames = pair({ opacity: 0 }, { opacity: 1 });
  }
  if (a.repeat === 'click' || a.repeat === 'slide') opts.iterations = Infinity;
  else if (a.repeat && a.repeat > 1) opts.iterations = a.repeat;
  opts.easing = timingEasing(a, opts.easing);
  return { frames, options: opts, final: kind !== 'exit', special };
}

/** Motion path keyframes (a.path relative to its start point; a._shift = locked-path offset). */
export function pathFrames(a) {
  const pts = samplePath(a.path || 'M0 0 L200 0', 48);
  const x0 = pts[0].x, y0 = pts[0].y;
  const sh = a._shift || { x: 0, y: 0 };
  const frames = pts.map((p, i) => ({ transform: `translate(${(p.x - x0 + sh.x).toFixed(1)}px, ${(p.y - y0 + sh.y).toFixed(1)}px)${a.alignToPath ? ` rotate(${p.a.toFixed(1)}deg)` : ''}`, offset: i / (pts.length - 1) }));
  const o = { duration: Math.max(0.05, a.duration ?? 2) * 1000, easing: timingEasing(a, 'cubic-bezier(.45,0,.55,1)'), fill: 'forwards' };
  if (a.repeat === 'click' || a.repeat === 'slide') o.iterations = Infinity; else if (a.repeat > 1) o.iterations = a.repeat;
  return { frames, options: o, final: true, special: null };
}

// ── DOM effects (pieces, particles, line drawing, text colour) ──
const rng = (seed) => { let s = seed || 1; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
function cellPolys(cols, rows) {
  const out = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ poly: `polygon(${pct(c / cols)} ${pct(r / rows)}, ${pct((c + 1) / cols)} ${pct(r / rows)}, ${pct((c + 1) / cols)} ${pct((r + 1) / rows)}, ${pct(c / cols)} ${pct((r + 1) / rows)})`, cx: (c + 0.5) / cols, cy: (r + 0.5) / rows, c, r });
  return out;
}
function shardPolys(n, seed) {
  const R = rng(seed);
  const cols = Math.max(2, Math.round(Math.sqrt((n / 2) * 1.6))), rows = Math.max(2, Math.round(n / 2 / cols));
  const P = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) P.push([c / cols + (c && c < cols ? ((R() - 0.5) * 0.6) / cols : 0), r / rows + (r && r < rows ? ((R() - 0.5) * 0.6) / rows : 0)]);
  const at = (c, r) => P[r * (cols + 1) + c];
  const out = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = at(c, r), b = at(c + 1, r), d = at(c, r + 1), e = at(c + 1, r + 1);
    for (const tri of (R() < 0.5 ? [[a, b, e], [a, e, d]] : [[a, b, d], [b, e, d]])) out.push({ poly: `polygon(${tri.map(([x, y]) => `${pct(x)} ${pct(y)}`).join(', ')})`, cx: (tri[0][0] + tri[1][0] + tri[2][0]) / 3, cy: (tri[0][1] + tri[1][1] + tri[2][1]) / 3 });
  }
  return out;
}

/** Cloned pieces of the target (clip-path cells / shards), each with its own keyframes. */
function runPieces(target, list, perPiece, timing, enter) {
  const parent = target.parentNode;
  if (!parent || target.nodeType !== 1 || getComputedStyle(target).display === 'inline') return [target.animate(enter ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], timing)];
  const anims = [], clones = [];
  for (let i = 0; i < list.length; i++) {
    const c = target.cloneNode(true);
    c.classList.add('fx-piece');
    c.style.clipPath = list[i].poly;
    c.style.pointerEvents = 'none';
    parent.appendChild(c);
    clones.push(c);
    const { frames, delay = 0, dur = 1 } = perPiece(list[i], i);
    anims.push(c.animate(frames, { duration: timing.duration * dur, delay: (timing.delay || 0) + timing.duration * delay, easing: timing.easing, fill: 'both' }));
  }
  const end = Math.max(...anims.map((x) => { const tm = x.effect.getTiming(); return (tm.delay || 0) + tm.duration; }));
  anims.push(target.animate([{ opacity: 0 }, { opacity: 0 }], { duration: Math.max(1, end), fill: enter ? 'none' : 'both' }));
  Promise.allSettled(anims.map((x) => x.finished)).then(() => { for (const c of clones) c.remove(); });
  return anims;
}
function particles(host, n, make, timing) {
  const anims = [];
  if (!host) return anims;
  for (let i = 0; i < n; i++) {
    const p = document.createElement('div');
    p.className = 'fx-particle';
    const { css, frames, delay = 0 } = make(i);
    p.style.cssText = `position:absolute;pointer-events:none;z-index:3;${css}`;
    host.appendChild(p);
    const an = p.animate(frames, { duration: timing.duration, delay: (timing.delay || 0) + delay * timing.duration, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' });
    an.finished.then(() => p.remove(), () => p.remove());
    anims.push(an);
  }
  return anims;
}
function colorTargets(node, which) {
  const out = [];
  const svgEls = () => node.querySelectorAll('svg.el-svg path:not(.line-hit), svg.el-svg rect, svg.el-svg circle, svg.el-svg polygon');
  if (which === 'fill' || which === 'both') {
    for (const p of svgEls()) { const f = p.getAttribute('fill'); if (f && f !== 'none' && !f.startsWith('url(')) out.push([p, 'fill']); }
    for (const b of node.querySelectorAll('.el-bg')) out.push([b, 'backgroundColor']);
  }
  if (which === 'line' || which === 'both') for (const p of svgEls()) { const s = p.getAttribute('stroke'); if (s && s !== 'none' && s !== 'transparent') out.push([p, 'stroke']); }
  if (which === 'text') for (const s of node.querySelectorAll('.el-text span, td span, .tw-word, .tw-letter')) out.push([s, 'color']);
  return out;
}

/**
 * Run one build on a target (the element's animation wrapper, a paragraph, a word or a letter).
 * @param a      animation
 * @param target element to animate
 * @param ctx    { box (element), size, delay (ms), node (the .el box), resolveColor(c) }
 * @returns Animation[] (their .finished resolve when done)
 */
export function playBuild(a, target, ctx) {
  const { box, size } = ctx;
  const { frames, options, special } = animFrames(a, box, size);
  const timing = { ...options, delay: (ctx.delay || 0) + (options.delay || 0) };
  if (a.effect === 'anagram') return anagramBuild(a, target, ctx, timing);   // package designfile: Keynote Anagram build
  const enter = a.kind === 'entrance';
  const color = ctx.resolveColor ? ctx.resolveColor(a.color || '#e53935') : (a.color || '#e53935');
  const T = (el, fr, extra = {}) => el.animate(fr, { ...timing, ...extra });
  const bw = box.w || 100, bh = box.h || 100;
  switch (special) {
    case 'blast': case 'confetti': case 'shimmer': case 'sparkle': case 'vanish': case 'crumble': case 'gridBuild': {
      const R = rng(a.id ? [...a.id].reduce((s, c) => s + c.charCodeAt(0), 7) : 7);
      const pieces = special === 'confetti' || special === 'shimmer' ? cellPolys(10, 7) : special === 'gridBuild' ? cellPolys(6, 4) : shardPolys(special === 'crumble' ? 40 : 28, 11);
      const anims = runPieces(target, pieces, (pc) => {
        const ox = (pc.cx - 0.5) * bw, oy = (pc.cy - 0.5) * bh;
        let far, near = 'translate(0px, 0px) rotate(0deg) scale(1)', delay = 0, dur = 1, op0 = 0;
        if (special === 'blast') far = `translate(${Math.round(ox * 6 + (R() - 0.5) * 400)}px, ${Math.round(oy * 6 + (R() - 0.5) * 400)}px) rotate(${Math.round((R() - 0.5) * 720)}deg) scale(${(0.4 + R()).toFixed(2)})`;
        else if (special === 'confetti') { far = `translate(${Math.round((R() - 0.5) * size.w * 1.4)}px, ${Math.round((R() - 0.8) * size.h * 1.2)}px) rotate(${Math.round((R() - 0.5) * 900)}deg) scale(0.3)`; delay = R() * 0.3; dur = 0.7; }
        else if (special === 'shimmer') { far = `translate(${Math.round((R() - 0.5) * 160)}px, ${Math.round((R() - 0.5) * 160)}px) rotate(0deg) scale(${(0.2 + R() * 0.5).toFixed(2)})`; delay = R() * 0.4; dur = 0.6; }
        else if (special === 'sparkle') { far = `translate(${Math.round((R() - 0.5) * 60)}px, ${Math.round((R() - 0.5) * 60)}px) rotate(${Math.round(R() * 180)}deg) scale(0.1)`; delay = pc.cx * 0.5; dur = 0.5; }
        else if (special === 'vanish') { far = `translate(${Math.round((R() - 0.5) * 80)}px, ${Math.round(-60 - R() * 160)}px) rotate(0deg) scale(${(1.5 + R()).toFixed(2)})`; delay = R() * 0.3; dur = 0.7; }
        else if (special === 'crumble') { far = `translate(${Math.round((R() - 0.5) * 60)}px, ${Math.round(size.h - box.y + 40)}px) rotate(${Math.round((R() - 0.5) * 240)}deg) scale(1)`; delay = (1 - pc.cy) * 0.35 + R() * 0.15; dur = 0.65; op0 = 1; }
        else { far = 'perspective(600px) rotateY(90deg) scale(0.6)'; near = 'perspective(600px) rotateY(0deg) scale(1)'; delay = (pc.c + pc.r) / 12; dur = 0.5; }
        const fr = [{ transform: far, opacity: op0 }, { transform: near, opacity: 1 }];
        return { frames: enter ? fr : [fr[1], { transform: far, opacity: special === 'crumble' ? 1 : 0 }], delay, dur };
      }, timing, enter);
      if (special === 'sparkle') anims.push(...particles(ctx.node, 14, (i) => ({ css: `left:${Math.round((i / 14) * bw)}px;top:${Math.round(R() * bh)}px;width:14px;height:14px;background:radial-gradient(circle,#fff 0,#fff8 30%,transparent 70%)`, frames: [{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.6)', opacity: 1, offset: 0.5 }, { transform: 'scale(0)', opacity: 0 }], delay: (i / 14) * 0.6 }), { ...timing, duration: timing.duration * 0.5 }));
      return anims;
    }
    case 'fireworks': {
      const R = rng(5);
      const bursts = particles(ctx.node, 36, (i) => {
        const ang = (i / 36) * Math.PI * 2, d = 80 + R() * 160, hue = Math.round(R() * 360);
        return { css: `left:${bw / 2}px;top:${bh / 2}px;width:7px;height:7px;border-radius:50%;background:hsl(${hue},95%,62%);box-shadow:0 0 8px hsl(${hue},95%,62%)`, frames: [{ transform: 'translate(0px, 0px) scale(1)', opacity: 1 }, { transform: `translate(${Math.round(Math.cos(ang) * d)}px, ${Math.round(Math.sin(ang) * d + 40)}px) scale(0.2)`, opacity: 0 }] };
      }, { ...timing, duration: timing.duration * 0.7 });
      return [...bursts, T(target, [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 0, offset: 0.3, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }])];
    }
    case 'dust': {
      const R = rng(3);
      const dust = particles(ctx.node, 18, (i) => {
        const s = i % 2 ? 1 : -1;
        return { css: `left:${Math.round(bw / 2 + s * bw * 0.3 * R())}px;top:${bh - 10}px;width:${Math.round(18 + R() * 24)}px;height:${Math.round(18 + R() * 24)}px;border-radius:50%;background:radial-gradient(circle,#bbb9 0,#bbb0 70%)`, frames: [{ transform: 'translate(0px, 0px) scale(0.2)', opacity: 0 }, { transform: 'translate(0px, 0px) scale(0.2)', opacity: 0, offset: 0.6 }, { transform: `translate(${Math.round(s * (60 + R() * 140))}px, ${Math.round(-10 - R() * 30)}px) scale(1.4)`, opacity: 0.9, offset: 0.75 }, { transform: `translate(${Math.round(s * (100 + R() * 160))}px, ${Math.round(-30 - R() * 40)}px) scale(2)`, opacity: 0 }] };
      }, timing);
      return [T(target, frames), ...dust];
    }
    case 'embers': {
      const R = rng(9);
      return [T(target, frames), ...particles(ctx.node, 16, () => ({ css: `left:${Math.round(R() * bw)}px;top:${Math.round(bh * (0.3 + R() * 0.7))}px;width:6px;height:6px;border-radius:50%;background:#ffb300;box-shadow:0 0 10px #ff6f00`, frames: [{ transform: 'translate(0px, 0px)', opacity: 1 }, { transform: `translate(${Math.round((R() - 0.5) * 40)}px, ${Math.round(-80 - R() * 120)}px)`, opacity: 0 }], delay: R() * 0.6 }), { ...timing, duration: timing.duration * 0.5 })];
    }
    case 'inkReplay': return replayInk(target, ctx.box, timing, { enter, resolve: ctx.resolveColor }) || [T(target, frames)];   // package draw
    case 'lineDraw': {
      if (ctx.box?.type === 'ink') { const r = replayInk(target, ctx.box, timing, { enter, uniform: true, resolve: ctx.resolveColor }); if (r) return r; }   // package draw: ink draws along its strokes
      const paths =[...target.querySelectorAll('svg path:not(.line-hit), svg polygon, svg circle, svg rect, svg line, svg polyline')];
      if (!paths.length) return [T(target, enter ? [{ clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)' }] : [{ clipPath: 'inset(0% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 100%)' }])];
      const out = [];
      for (const p of paths) {
        let len = 1000;
        try { len = Math.max(1, p.getTotalLength()); } catch { /* */ }
        const st = p.getAttribute('stroke');
        const hasStroke = st && st !== 'none' && st !== 'transparent';
        const extra = hasStroke ? {} : { stroke: '#888888', strokeWidth: '2px' };
        const fr = [{ strokeDasharray: `${len} ${len}`, strokeDashoffset: `${len}`, fillOpacity: 0, ...extra }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: '0', fillOpacity: 0, offset: 0.75, ...extra }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: '0', fillOpacity: 1, ...extra }];
        out.push(T(p, enter ? fr : [...fr].reverse().map((f, i) => ({ ...f, offset: i === 1 ? 0.25 : undefined })).map((f) => { if (f.offset === undefined) delete f.offset; return f; }), { fill: enter ? 'backwards' : 'both' }));
      }
      for (const x of target.querySelectorAll('.el-text, .el-img, table')) out.push(T(x, enter ? [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0, offset: 0.4 }, { opacity: 0 }]));
      return out;
    }
    case 'fillColor': case 'lineColor': case 'objectColor': case 'colorPulse': {
      const list = colorTargets(target, special === 'fillColor' ? 'fill' : special === 'lineColor' ? 'line' : 'both');
      if (special === 'colorPulse') return list.map(([el, prop]) => { const c0 = getComputedStyle(el)[prop]; return T(el, [{ [prop]: c0 }, { [prop]: color, offset: 0.5 }, { [prop]: c0 }]); });
      return list.map(([el, prop]) => T(el, [{ [prop]: getComputedStyle(el)[prop] }, { [prop]: color }], { fill: 'forwards' }));
    }
    case 'fontColor': case 'brushColor': case 'growWithColor': {
      const spans = colorTargets(target, 'text');
      const out = spans.map(([el, prop], i) => T(el, [{ [prop]: getComputedStyle(el)[prop] }, { [prop]: color }], { fill: 'forwards', delay: timing.delay + (special === 'fontColor' ? 0 : (i / Math.max(1, spans.length)) * timing.duration * 0.6), duration: special === 'fontColor' ? timing.duration : timing.duration * 0.4 }));
      if (special === 'growWithColor') out.push(T(target, [{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }], { fill: 'forwards' }));
      return out;
    }
    case 'underline': return [...target.querySelectorAll('.el-text span')].map((s) => T(s, [{ textDecorationLine: 'none' }, { textDecorationLine: 'underline' }], { fill: 'forwards', easing: 'steps(1, start)' }));
    case 'boldText': {
      const spans = [...target.querySelectorAll('.el-text span')];
      const out = [T(target, frames)];
      if (a.effect === 'boldReveal') out.push(...spans.map((s) => T(s, [{ fontWeight: getComputedStyle(s).fontWeight }, { fontWeight: '800' }], { fill: 'forwards' })));
      else out.push(...spans.map((s) => { const w0 = getComputedStyle(s).fontWeight; return T(s, [{ fontWeight: w0 }, { fontWeight: '800', offset: 0.2 }, { fontWeight: '800', offset: 0.8 }, { fontWeight: w0 }]); }));
      return out;
    }
    case 'waveText': {
      const spans = [...target.querySelectorAll('.tw-word, .tw-letter')];
      if (!spans.length) return [T(target, frames)];
      return spans.map((s, i) => T(s, [{ transform: 'translateY(0px)' }, { transform: 'translateY(-14px)', offset: 0.5 }, { transform: 'translateY(0px)' }], { delay: timing.delay + (i / spans.length) * timing.duration * 0.6, duration: timing.duration * 0.5 }));
    }
    default: return [T(target, frames)];
  }
}

/** "By word" / "by letter": wraps the words / letters of the text in inline-block spans. */
export function splitText(root, by) {
  const cls = by === 'letter' ? 'tw-letter' : 'tw-word';
  if (root.querySelector(`.${cls}`)) return [...root.querySelectorAll(`.${cls}`)];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) nodes.push(walker.currentNode);
  for (const tn of nodes) {
    const parts = by === 'letter' ? [...tn.nodeValue] : tn.nodeValue.split(/(\s+)/);
    const frag = document.createDocumentFragment();
    for (const p of parts) {
      if (!p) continue;
      if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(p)); continue; }
      const s = document.createElement('span');
      s.className = cls;
      s.style.display = 'inline-block';
      s.style.whiteSpace = 'pre';
      s.textContent = p;
      frag.appendChild(s);
    }
    tn.replaceWith(frag);
  }
  return [...root.querySelectorAll(`.${cls}`)];
}
