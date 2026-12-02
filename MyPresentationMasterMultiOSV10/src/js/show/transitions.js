// Slide transitions (PowerPoint + Keynote) between two slide layers. CSS / Web Animations
// for most; the WebGL ones (Shred, Fracture, Crush, Origami, Page Curl …) run in
// glTransitions.js on bitmaps of both slides. Option values (tr.direction) are the side the
// new slide comes from (catalog.js OPTION_SETS).
import { transitionInfo, RANDOM_POOL } from './catalog.js';
import { runDfTransition } from '../designfile/keynoteFx.js';   // package designfile

const vec = (d) => ({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], upLeft: [-1, -1], upRight: [1, -1], downLeft: [-1, 1], downRight: [1, 1] }[d] || [1, 0]);
const EASE = 'cubic-bezier(.45,0,.2,1)';

function sectorsDir(k, ccw, sym) {
  const M = 16, pts = ['50% 50%'];
  for (let i = 0; i <= M; i++) {
    const span = k * Math.PI * 2;
    let ang = sym ? -span / 2 + (span * i) / M : (span * i) / M;
    if (ccw) ang = -ang;
    pts.push(`${(50 + Math.sin(ang) * 150).toFixed(2)}% ${(50 - Math.cos(ang) * 150).toFixed(2)}%`);
  }
  pts.push('50% 50%');
  return `polygon(${pts.join(',')})`;
}
const hole = (inner) => `polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${inner})`;
const boxPts = (k) => { const a = 50 - k * 50, b = 50 + k * 50; return `${a}% ${a}%, ${b}% ${a}%, ${b}% ${b}%, ${a}% ${b}%, ${a}% ${a}%`; };
const diamondPoly = (k) => { const r = k * 100; return `polygon(50% ${50 - r}%, ${50 + r}% 50%, 50% ${50 + r}%, ${50 - r}% 50%)`; };
const plusPoly = (k) => { const a = 50 - k * 60, b = 50 - k * 25, c = 50 + k * 25, d = 50 + k * 60; return `polygon(${b}% ${a}%, ${c}% ${a}%, ${c}% ${b}%, ${d}% ${b}%, ${d}% ${c}%, ${c}% ${c}%, ${c}% ${d}%, ${b}% ${d}%, ${b}% ${c}%, ${a}% ${c}%, ${a}% ${b}%, ${b}% ${b}%)`; };
function maskSteps(fn, n = 20) { return Array.from({ length: n + 1 }, (_, i) => { const m = fn(i / n); return { maskImage: m, webkitMaskImage: m }; }); }
function noiseMasks(kind, opt) {
  // random bars / checkerboard as small canvases (shared with effects.js through the DOM cache)
  const key = `tr:${kind}:${opt}`;
  noiseMasks.cache ||= new Map();
  if (noiseMasks.cache.has(key)) return noiseMasks.cache.get(key);
  const cv = document.createElement('canvas');
  const cols = kind === 'bars' ? (opt === 'vertical' ? 128 : 1) : 12, rows = kind === 'bars' ? (opt === 'vertical' ? 1 : 72) : 9;
  const cw = kind === 'bars' ? 4 : 16;
  cv.width = cols * cw; cv.height = rows * cw;
  const g = cv.getContext('2d');
  let seed = 3;
  const R = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const order = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) order.push({ c, r, k: R() });
  order.sort((a, b) => a.k - b.k);
  const out = [];
  for (let f = 0; f <= 14; f++) {
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#000';
    const k = f / 14;
    if (kind === 'bars') { const m = Math.round(k * order.length); for (let i = 0; i < m; i++) g.fillRect(order[i].c * cw, order[i].r * cw, cw, cw); }
    else for (const o of order) { const p = Math.min(1, Math.max(0, k * 1.5 - (o.r % 2 ? 0.5 : 0))); if (opt === 'vertical') g.fillRect(o.c * cw, o.r * cw, cw, cw * p); else g.fillRect(o.c * cw, o.r * cw, cw * p, cw); }
    const u = `url("${cv.toDataURL()}")`;
    out.push({ maskImage: u, webkitMaskImage: u, maskSize: '100% 100%', webkitMaskSize: '100% 100%' });
  }
  noiseMasks.cache.set(key, out);
  return out;
}

/** Copy of a layer clipped to a polygon (curtains, doors, comb …); removed when done. */
function piece(el, clip, holder) {
  const c = el.cloneNode(true);
  c.style.clipPath = clip;
  c.style.zIndex = '3';
  c.classList.add('tr-piece');
  (holder || el.parentNode).appendChild(c);
  return c;
}

/** Content-only parts of a slide layer: the background stays, the objects move (Dynamic Content). */
function contentOf(layer) { return [...layer.querySelectorAll(':scope > .slide-layer, :scope > .slide-master')]; }

/**
 * Transition between two slide layers (absolutely positioned, same size) — CSS effects.
 * @returns Animation[] (await their .finished; the engine may .finish() them)
 */
export function runTransition(tr, outEl, inEl, size) {
  const dfx = runDfTransition(tr, outEl, inEl, size);   // package designfile: Iris, Move In, Pivot, Fade and Move, Fade Through Color, Anagram
  if (dfx) return dfx;
  const dur = Math.max(0.05, tr.duration ?? 0.7) * 1000;
  const o = { duration: dur, easing: EASE, fill: 'both' };
  const info = transitionInfo(tr.effect) || {};
  const dir = tr.direction || info.def || 'right';
  const [dx, dy] = vec(dir);
  const W = size.w, H = size.h;
  const anims = [];
  const extra = [];
  const A = (el, frames, opts = o) => { if (el) { const an = el.animate(frames, opts); anims.push(an); return an; } return null; };
  const P = 'perspective(1800px) ';
  const side = dir === 'left' ? -1 : 1;
  const fadeIn = () => A(inEl, [{ opacity: 0 }, { opacity: 1 }]);
  switch (tr.effect) {
    case 'fade': if (dir === 'throughBlack') { A(outEl, [{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }]); A(inEl, [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }]); } else fadeIn(); break;
    case 'fadeBlack': A(outEl, [{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }]); A(inEl, [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }]); break;
    case 'cut': if (dir === 'throughBlack') { A(outEl, [{ opacity: 0 }, { opacity: 0 }], { duration: 200, fill: 'both' }); A(inEl, [{ opacity: 0 }, { opacity: 0, offset: 0.99 }, { opacity: 1 }], { duration: 200, fill: 'both' }); } else A(inEl, [{ opacity: 1 }, { opacity: 1 }], { duration: 1, fill: 'both' }); break;
    case 'push': A(outEl, [{ transform: 'translate(0px,0px)' }, { transform: `translate(${-dx * W}px, ${-dy * H}px)` }]); A(inEl, [{ transform: `translate(${dx * W}px, ${dy * H}px)` }, { transform: 'translate(0px,0px)' }]); break;
    case 'cover': A(inEl, [{ transform: `translate(${dx * W}px, ${dy * H}px)` }, { transform: 'translate(0px,0px)' }]); break;
    case 'uncover': inEl.style.zIndex = 0; outEl.style.zIndex = 1; A(outEl, [{ transform: 'translate(0px,0px)' }, { transform: `translate(${-dx * W}px, ${-dy * H}px)` }]); break;
    case 'reveal': {
      const black = dir.startsWith('black'), s = dir.endsWith('Right') ? 1 : -1;
      outEl.style.zIndex = 1; inEl.style.zIndex = 0;
      A(outEl, [{ transform: 'translate(0px,0px)', opacity: 1 }, { transform: `translate(${s * W * 0.25}px,0px)`, opacity: 0, offset: black ? 0.5 : 1 }, ...(black ? [{ transform: `translate(${s * W * 0.25}px,0px)`, opacity: 0 }] : [])]);
      A(inEl, [{ transform: `translate(${-s * W * 0.25}px,0px)`, opacity: 0 }, ...(black ? [{ transform: `translate(${-s * W * 0.25}px,0px)`, opacity: 0, offset: 0.5 }] : []), { transform: 'translate(0px,0px)', opacity: 1 }]);
      break;
    }
    case 'wipe': {
      const ang = { right: 270, left: 90, down: 0, up: 180, upLeft: 135, upRight: 225, downLeft: 45, downRight: 315 }[dir] ?? 270;
      A(inEl, maskSteps((k) => `linear-gradient(${ang}deg, #000 ${(k * 120 - 20).toFixed(1)}%, transparent ${(k * 120).toFixed(1)}%)`), { ...o, easing: 'linear' });
      break;
    }
    case 'split': {
      const v = dir || 'verticalOut', horiz = v.startsWith('horizontal');
      if (v.endsWith('Out')) A(inEl, [{ clipPath: horiz ? 'inset(50% 0% 50% 0%)' : 'inset(0% 50% 0% 50%)' }, { clipPath: 'inset(0% 0% 0% 0%)' }]);
      else { const ho = (k) => (horiz ? `0% ${50 - k * 50}%, 100% ${50 - k * 50}%, 100% ${50 + k * 50}%, 0% ${50 + k * 50}%, 0% ${50 - k * 50}%` : `${50 - k * 50}% 0%, ${50 + k * 50}% 0%, ${50 + k * 50}% 100%, ${50 - k * 50}% 100%, ${50 - k * 50}% 0%`); A(inEl, [{ clipPath: hole(ho(1)) }, { clipPath: hole(ho(0)) }]); }
      break;
    }
    case 'randomBars': A(inEl, noiseMasks('bars', dir), { ...o, easing: 'linear' }); break;
    case 'checker': case 'checkerboard': A(inEl, noiseMasks('checker', dir), { ...o, easing: 'linear' }); break;
    case 'blinds': A(inEl, maskSteps((k) => `repeating-linear-gradient(to ${dir === 'horizontal' ? 'bottom' : 'right'}, #000 0%, #000 ${(k * 10).toFixed(2)}%, transparent ${(k * 10).toFixed(2)}%, transparent 10%)`), { ...o, easing: 'linear' }); break;
    case 'shape':
      if (dir === 'diamond') A(inEl, [{ clipPath: diamondPoly(0) }, { clipPath: diamondPoly(1.05) }]);
      else if (dir === 'plus') A(inEl, [{ clipPath: plusPoly(0) }, { clipPath: plusPoly(1.45) }]);
      else if (dir === 'boxIn') A(inEl, [{ clipPath: hole(boxPts(1)) }, { clipPath: hole(boxPts(0)) }]);
      else if (dir === 'boxOut') A(inEl, [{ clipPath: 'inset(50% 50% 50% 50%)' }, { clipPath: 'inset(0% 0% 0% 0%)' }]);
      else A(inEl, [{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)' }]);
      break;
    case 'flash': {
      const fl = document.createElement('div');
      fl.style.cssText = 'position:absolute;inset:0;background:#fff;z-index:4;pointer-events:none';
      inEl.parentNode.appendChild(fl); extra.push(fl);
      A(fl, [{ opacity: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], { ...o, easing: 'ease-in-out' });
      A(inEl, [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1, offset: 0.41 }, { opacity: 1 }], { ...o, easing: 'linear' });
      break;
    }
    case 'zoom':
      if (dir === 'out') { outEl.style.zIndex = 1; A(outEl, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.2)', opacity: 0 }]); A(inEl, [{ transform: 'scale(1.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]); }
      else if (dir === 'zoomRotate') { A(outEl, [{ transform: 'scale(1) rotate(0deg)', opacity: 1 }, { transform: 'scale(0.1) rotate(-180deg)', opacity: 0 }]); A(inEl, [{ transform: 'scale(0.1) rotate(180deg)', opacity: 0 }, { transform: 'scale(1) rotate(0deg)', opacity: 1 }]); }
      else { A(inEl, [{ transform: 'scale(0.3)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]); A(outEl, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.4)', opacity: 0 }]); }
      break;
    case 'clock': A(inEl, Array.from({ length: 13 }, (_, i) => ({ clipPath: sectorsDir(i / 12, dir === 'counterclockwise', dir === 'wedge') })), { ...o, easing: 'linear' }); break;
    case 'fallOver': {
      outEl.style.zIndex = 1;
      outEl.style.transformOrigin = side < 0 ? '0% 100%' : '100% 100%';
      A(outEl, [{ transform: `${P}rotateZ(0deg) rotateX(0deg)`, opacity: 1 }, { transform: `${P}rotateZ(${side * 25}deg) rotateX(-70deg) translateY(${H * 0.4}px)`, opacity: 0 }], { ...o, easing: 'cubic-bezier(.55,0,.9,.4)' });
      break;
    }
    case 'drape': {
      outEl.style.zIndex = 1;
      outEl.style.transformOrigin = side < 0 ? '0% 0%' : '100% 0%';
      A(outEl, [{ transform: `${P}rotateY(0deg) skewY(0deg)`, opacity: 1 }, { transform: `${P}rotateY(${side * 80}deg) skewY(${side * 10}deg)`, opacity: 0.2 }]);
      break;
    }
    case 'curtains': {
      const l = piece(outEl, 'inset(0% 50% 0% 0%)'), r = piece(outEl, 'inset(0% 0% 0% 50%)');
      extra.push(l, r);
      outEl.style.visibility = 'hidden';
      l.style.transformOrigin = '0% 50%'; r.style.transformOrigin = '100% 50%';
      A(l, [{ transform: `${P}translateX(0px) rotateY(0deg) scaleX(1)` }, { transform: `${P}translateX(${-W * 0.1}px) rotateY(60deg) scaleX(0.15)`, opacity: 0.3 }]);
      A(r, [{ transform: `${P}translateX(0px) rotateY(0deg) scaleX(1)` }, { transform: `${P}translateX(${W * 0.1}px) rotateY(-60deg) scaleX(0.15)`, opacity: 0.3 }]);
      break;
    }
    case 'prestige': outEl.style.zIndex = 1; outEl.style.transformOrigin = '50% 100%'; A(outEl, [{ transform: `${P}rotateX(0deg) translateZ(0px)`, opacity: 1 }, { transform: `${P}rotateX(75deg) translateZ(-400px)`, opacity: 0 }]); A(inEl, [{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }]); break;
    case 'switch': {
      A(outEl, [{ transform: `${P}translateX(0px) rotateY(0deg) translateZ(0px)`, zIndex: 2 }, { transform: `${P}translateX(${-side * W * 0.45}px) rotateY(${side * 35}deg) translateZ(-500px)`, zIndex: 2, offset: 0.5 }, { transform: `${P}translateX(0px) rotateY(0deg) translateZ(-900px)`, zIndex: 0, opacity: 0 }]);
      A(inEl, [{ transform: `${P}translateX(0px) rotateY(0deg) translateZ(-900px)`, zIndex: 0 }, { transform: `${P}translateX(${side * W * 0.45}px) rotateY(${-side * 35}deg) translateZ(-500px)`, zIndex: 3, offset: 0.5 }, { transform: `${P}translateX(0px) rotateY(0deg) translateZ(0px)`, zIndex: 3 }]);
      break;
    }
    case 'flip': case 'pageFlip': {
      const ax = 'Y';
      if (tr.effect === 'pageFlip') { outEl.style.transformOrigin = side < 0 ? '0% 50%' : '100% 50%'; outEl.style.zIndex = 1; A(outEl, [{ transform: `${P}rotate${ax}(0deg)`, opacity: 1 }, { transform: `${P}rotate${ax}(${side * -100}deg)`, opacity: 1, offset: 0.9 }, { transform: `${P}rotate${ax}(${side * -110}deg)`, opacity: 0 }]); break; }
      outEl.style.backfaceVisibility = 'hidden'; inEl.style.backfaceVisibility = 'hidden';
      A(outEl, [{ transform: `${P}rotate${ax}(0deg)` }, { transform: `${P}rotate${ax}(${side * -180}deg)` }]);
      A(inEl, [{ transform: `${P}rotate${ax}(${side * 180}deg)` }, { transform: `${P}rotate${ax}(0deg)` }]);
      break;
    }
    case 'gallery': A(outEl, [{ transform: 'translateX(0px) scale(1)' }, { transform: `translateX(${-side * W}px) scale(.8)`, offset: 1 }]); A(inEl, [{ transform: `translateX(${side * W}px) scale(.8)` }, { transform: 'translateX(0px) scale(1)' }]); break;
    case 'cube': case 'box': case 'revolvingDoor': {
      const ax = dy ? 'X' : 'Y', s = -(dx || -dy);
      const inside = tr.effect === 'box';
      const zd = tr.effect === 'revolvingDoor' ? 0 : 1;
      outEl.style.transformOrigin = ax === 'Y' ? (s < 0 ? '0% 50%' : '100% 50%') : (s < 0 ? '50% 100%' : '50% 0%');
      inEl.style.transformOrigin = ax === 'Y' ? (s < 0 ? '100% 50%' : '0% 50%') : (s < 0 ? '50% 0%' : '50% 100%');
      const L = ax === 'Y' ? W : H, sg = (ax === 'Y' ? -1 : 1) * s * (inside ? -1 : 1);
      A(outEl, [{ transform: `${P}translate${ax}(0px) rotate${ax}(0deg)` }, { transform: `${P}translate${ax}(${s * L * zd}px) rotate${ax}(${sg * 90}deg)` }]);
      A(inEl, [{ transform: `${P}translate${ax}(${-s * L * zd}px) rotate${ax}(${-sg * 90}deg)` }, { transform: `${P}translate${ax}(0px) rotate${ax}(0deg)` }]);
      break;
    }
    case 'doors': case 'doorway': {
      const vert = dir !== 'horizontal' || tr.effect === 'doorway';
      const a = piece(outEl, vert ? 'inset(0% 50% 0% 0%)' : 'inset(0% 0% 50% 0%)'), b = piece(outEl, vert ? 'inset(0% 0% 0% 50%)' : 'inset(50% 0% 0% 0%)');
      extra.push(a, b);
      outEl.style.visibility = 'hidden';
      a.style.transformOrigin = vert ? '0% 50%' : '50% 0%'; b.style.transformOrigin = vert ? '100% 50%' : '50% 100%';
      const r = vert ? 'rotateY' : 'rotateX';
      A(a, [{ transform: `${P}${r}(0deg)` }, { transform: `${P}${r}(${vert ? -95 : 95}deg)`, opacity: 0.4 }]);
      A(b, [{ transform: `${P}${r}(0deg)` }, { transform: `${P}${r}(${vert ? 95 : -95}deg)`, opacity: 0.4 }]);
      A(inEl, [{ transform: `${P}translateZ(${tr.effect === 'doorway' ? -600 : -250}px)`, opacity: 0.5 }, { transform: `${P}translateZ(0px)`, opacity: 1 }]);
      break;
    }
    case 'comb': {
      const n = 10, vert = dir === 'vertical';
      outEl.style.visibility = 'hidden';
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * 100, a1 = 100 - ((i + 1) / n) * 100;
        const c = piece(outEl, vert ? `inset(0% ${a1}% 0% ${a0}%)` : `inset(${a0}% 0% ${a1}% 0%)`);
        extra.push(c);
        const sgn = i % 2 ? 1 : -1;
        A(c, [{ transform: 'translate(0px,0px)' }, { transform: vert ? `translate(0px, ${sgn * H}px)` : `translate(${sgn * W}px, 0px)` }]);
      }
      break;
    }
    case 'clothesline': {
      outEl.style.transformOrigin = '50% 0%'; inEl.style.transformOrigin = '50% 0%';
      A(outEl, [{ transform: 'translateX(0px) rotate(0deg)' }, { transform: `translateX(${-side * W * 1.1}px) rotate(${side * 12}deg)` }]);
      A(inEl, [{ transform: `translateX(${side * W * 1.1}px) rotate(${-side * 12}deg)` }, { transform: `translateX(0px) rotate(${side * 6}deg)`, offset: 0.7 }, { transform: 'translateX(0px) rotate(-2deg)', offset: 0.85 }, { transform: 'translateX(0px) rotate(0deg)' }], { ...o, easing: 'ease-out' });
      break;
    }
    case 'drop': inEl.style.zIndex = 2; A(inEl, [{ transform: `translateY(${-H}px)` }, { transform: 'translateY(0px)', offset: 0.6 }, { transform: `translateY(${-H * 0.08}px)`, offset: 0.78 }, { transform: 'translateY(0px)', offset: 0.9 }, { transform: `translateY(${-H * 0.02}px)`, offset: 0.95 }, { transform: 'translateY(0px)' }], { ...o, easing: 'ease-in' }); break;
    case 'fall': outEl.style.zIndex = 1; outEl.style.transformOrigin = '50% 100%'; A(outEl, [{ transform: `${P}rotateX(0deg)`, opacity: 1 }, { transform: `${P}rotateX(-90deg)`, opacity: 0.6 }], { ...o, easing: 'cubic-bezier(.6,0,1,.6)' }); break;
    case 'reflection': {
      for (const el of [outEl, inEl]) { el.style.webkitBoxReflect = 'below 4px linear-gradient(transparent 60%, rgba(255,255,255,.35))'; }
      A(outEl, [{ transform: 'translate(0px,0px) scale(1)', opacity: 1 }, { transform: `translate(${-side * W * 0.3}px, ${-H * 0.15}px) scale(0.45)`, opacity: 1, offset: 0.45 }, { transform: `translate(${-side * W}px, ${-H * 0.15}px) scale(0.45)`, opacity: 0 }]);
      A(inEl, [{ transform: `translate(${side * W}px, ${-H * 0.15}px) scale(0.45)`, opacity: 0 }, { transform: `translate(${side * W * 0.3}px, ${-H * 0.15}px) scale(0.45)`, opacity: 1, offset: 0.55 }, { transform: 'translate(0px,0px) scale(1)', opacity: 1 }]);
      break;
    }
    case 'scale': A(outEl, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.4)', opacity: 0 }]); A(inEl, [{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }]); break;
    case 'swap': A(outEl, [{ transform: 'translateX(0px) scale(1)', zIndex: 1 }, { transform: `translateX(${-side * W * 0.4}px) scale(.7)`, offset: 0.5, zIndex: 1 }, { transform: 'translateX(0px) scale(.6)', opacity: 0, zIndex: 0 }]); A(inEl, [{ transform: 'translateX(0px) scale(.6)', opacity: 0, zIndex: 0 }, { transform: `translateX(${side * W * 0.4}px) scale(.7)`, opacity: 1, offset: 0.5, zIndex: 2 }, { transform: 'translateX(0px) scale(1)', zIndex: 2 }]); break;
    case 'swing': inEl.style.zIndex = 2; inEl.style.transformOrigin = '50% 0%'; A(inEl, [{ transform: `${P}rotateX(-95deg)` }, { transform: `${P}rotateX(18deg)`, offset: 0.55 }, { transform: `${P}rotateX(-8deg)`, offset: 0.78 }, { transform: `${P}rotateX(0deg)` }], { ...o, easing: 'ease-out' }); break;
    case 'swoosh': outEl.style.zIndex = 2; A(outEl, [{ transform: `${P}translate(0px,0px) rotateY(0deg) translateZ(0px)`, opacity: 1 }, { transform: `${P}translate(${-W * 0.7}px, ${-H * 0.2}px) rotateY(70deg) translateZ(300px)`, opacity: 0 }], { ...o, easing: 'cubic-bezier(.6,0,.9,.5)' }); A(inEl, [{ transform: `${P}translateZ(-300px)`, opacity: 0.3 }, { transform: `${P}translateZ(0px)`, opacity: 1 }]); break;
    case 'twirl': A(outEl, [{ transform: `${P}rotate(0deg) rotateY(0deg) scale(1)`, opacity: 1 }, { transform: `${P}rotate(-200deg) rotateY(80deg) scale(0.3)`, opacity: 0 }]); A(inEl, [{ transform: `${P}rotate(200deg) rotateY(-80deg) scale(0.3)`, opacity: 0 }, { transform: `${P}rotate(0deg) rotateY(0deg) scale(1)`, opacity: 1 }]); break;
    // ── Dynamic Content: the background stays, the objects move ──
    case 'pan': case 'ferrisWheel': case 'conveyor': case 'rotate': case 'window': case 'orbit': case 'flyThrough': {
      const bg = inEl.cloneNode(false);
      bg.style.background = inEl.style.background;
      bg.classList.add('tr-piece');
      inEl.parentNode.insertBefore(bg, inEl);
      extra.push(bg);
      inEl.style.background = 'transparent';
      inEl._restoreBg = bg.style.background;
      A(bg, [{ opacity: 0 }, { opacity: 1 }]);
      const outC = contentOf(outEl), inC = contentOf(inEl);
      const both = (fo, fi, opts = o) => { for (const c of outC) A(c, fo, opts); for (const c of inC) A(c, fi, opts); };
      if (tr.effect === 'pan') both([{ transform: 'translate(0px,0px)' }, { transform: `translate(${-dx * W}px, ${-dy * H}px)` }], [{ transform: `translate(${dx * W}px, ${dy * H}px)` }, { transform: 'translate(0px,0px)' }]);
      else if (tr.effect === 'ferrisWheel') { for (const c of [...outC, ...inC]) c.style.transformOrigin = '50% 260%'; both([{ transform: 'rotate(0deg)' }, { transform: `rotate(${-side * 40}deg)` }], [{ transform: `rotate(${side * 40}deg)` }, { transform: 'rotate(0deg)' }]); }
      else if (tr.effect === 'conveyor') both([{ transform: `${P}translateX(0px) rotateY(0deg) scale(1)` }, { transform: `${P}translateX(${-side * W}px) rotateY(${side * 25}deg) scale(.8)` }], [{ transform: `${P}translateX(${side * W}px) rotateY(${-side * 25}deg) scale(.8)` }, { transform: `${P}translateX(0px) rotateY(0deg) scale(1)` }]);
      else if (tr.effect === 'rotate') { const ax = dy ? 'X' : 'Y', s = dx || dy; both([{ transform: `${P}rotate${ax}(0deg)`, opacity: 1 }, { transform: `${P}rotate${ax}(${-s * 90}deg)`, opacity: 0, offset: 0.5 }, { transform: `${P}rotate${ax}(${-s * 90}deg)`, opacity: 0 }], [{ transform: `${P}rotate${ax}(${s * 90}deg)`, opacity: 0 }, { transform: `${P}rotate${ax}(${s * 90}deg)`, opacity: 0, offset: 0.5 }, { transform: `${P}rotate${ax}(0deg)`, opacity: 1 }]); }
      else if (tr.effect === 'window') { const r = dir === 'horizontal' ? 'rotateX' : 'rotateY'; both([{ transform: `${P}${r}(0deg) scale(1)`, opacity: 1 }, { transform: `${P}${r}(80deg) scale(.7)`, opacity: 0 }], [{ transform: `${P}${r}(-80deg) scale(.7)`, opacity: 0 }, { transform: `${P}${r}(0deg) scale(1)`, opacity: 1 }]); }
      else if (tr.effect === 'orbit') { const ax = dy ? 'X' : 'Y', s = dx || dy; both([{ transform: `${P}translateZ(0px) rotate${ax}(0deg)` }, { transform: `${P}translateZ(-800px) rotate${ax}(${-s * 70}deg) translate${ax === 'Y' ? 'X' : 'Y'}(${-s * W * 0.6}px)`, opacity: 0 }], [{ transform: `${P}translateZ(-800px) rotate${ax}(${s * 70}deg) translate${ax === 'Y' ? 'X' : 'Y'}(${s * W * 0.6}px)`, opacity: 0 }, { transform: `${P}translateZ(0px) rotate${ax}(0deg)`, opacity: 1 }]); }
      else {
        const bounce = dir.endsWith('Bounce'), outward = dir.startsWith('out');
        const ease = bounce ? 'cubic-bezier(.3,1.5,.5,1)' : EASE;
        both([{ transform: 'scale(1)', opacity: 1 }, { transform: `scale(${outward ? 0.2 : 3})`, opacity: 0 }], [{ transform: `scale(${outward ? 3 : 0.2})`, opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { ...o, easing: ease });
      }
      break;
    }
    // ── Keynote object transitions: every object moves on its own ──
    case 'objectCube': case 'objectFlip': case 'objectPop': case 'objectPush': case 'objectRevolve': case 'objectZoom': {
      const bg = inEl.cloneNode(false);
      bg.style.background = inEl.style.background;
      bg.classList.add('tr-piece');
      inEl.parentNode.insertBefore(bg, inEl);
      extra.push(bg);
      inEl.style.background = 'transparent';
      inEl._restoreBg = bg.style.background;
      A(bg, [{ opacity: 0 }, { opacity: 1 }]);
      const outEls = [...outEl.querySelectorAll(':scope > .slide-layer > .el')], inEls = [...inEl.querySelectorAll(':scope > .slide-layer > .el')];
      const half = { ...o, duration: dur * 0.6 };
      const stag = (list, i) => (list.length > 1 ? (i / (list.length - 1)) * dur * 0.4 : 0);
      const fx = tr.effect;
      outEls.forEach((n, i) => {
        n.style.transformOrigin = fx === 'objectRevolve' ? (side < 0 ? '0% 50%' : '100% 50%') : '50% 50%';
        const to = { objectCube: `${P}rotateY(${-side * 90}deg) translateZ(40px)`, objectFlip: `${P}rotateY(${side * 90}deg)`, objectPop: 'scale(0)', objectPush: `translate(${-dx * W}px, ${-dy * H}px)`, objectRevolve: `${P}rotateY(${side * 100}deg)`, objectZoom: 'scale(3)' }[fx];
        A(n, [{ transform: n.style.transform || 'none', opacity: 1 }, { transform: `${n.style.transform || ''} ${to}`, opacity: 0 }], { ...half, delay: stag(outEls, i) });
      });
      inEls.forEach((n, i) => {
        n.style.transformOrigin = fx === 'objectRevolve' ? (side < 0 ? '100% 50%' : '0% 50%') : '50% 50%';
        const [from, to] = { objectCube: [`${P}rotateY(${side * 90}deg) translateZ(40px)`, `${P}rotateY(0deg) translateZ(0px)`], objectFlip: [`${P}rotateY(${-side * 90}deg)`, `${P}rotateY(0deg)`], objectPop: ['scale(0)', 'scale(1)'], objectPush: [`translate(${dx * W}px, ${dy * H}px)`, 'translate(0px, 0px)'], objectRevolve: [`${P}rotateY(${-side * 100}deg)`, `${P}rotateY(0deg)`], objectZoom: ['scale(0.1)', 'scale(1)'] }[fx];
        const base = n.style.transform || '';
        const keys = fx === 'objectPop' ? [{ transform: `${base} scale(0)`, opacity: 0 }, { transform: `${base} scale(1.15)`, opacity: 1, offset: 0.7 }, { transform: `${base} scale(1)`, opacity: 1 }] : [{ transform: `${base} ${from}`, opacity: 0 }, { transform: `${base} ${to}`, opacity: 1 }];
        A(n, keys, { ...half, delay: dur * 0.3 + stag(inEls, i) });
      });
      break;
    }
    case 'morph': break;   // handled by the show engine (Magic Move)
    case 'none': break;
    default: fadeIn();
  }
  if (extra.length) Promise.allSettled(anims.map((x) => x.finished)).then(() => { for (const e of extra) e.remove(); outEl.style.visibility = ''; if (inEl._restoreBg) { inEl.style.background = inEl._restoreBg; delete inEl._restoreBg; } });
  return anims;
}

/**
 * Any transition (CSS or WebGL). `snapshot(which)` → canvas of the outgoing ('from') / incoming
 * ('to') slide, needed by the WebGL effects (falls back to a CSS fade without it).
 * @returns Promise<Animation-like[]>
 */
export async function playTransition(tr, outEl, inEl, size, { stage, snapshot } = {}) {
  let t = tr;
  if (tr.effect === 'random') {
    const pool = RANDOM_POOL.filter((id) => snapshot || transitionInfo(id).engine !== 'gl');
    const id = pool[Math.floor(Math.random() * pool.length)];
    t = { ...tr, effect: id, direction: transitionInfo(id).def };
  }
  const info = transitionInfo(t.effect);
  if (info?.engine === 'gl' && snapshot && stage) {
    try {
      const { runGlTransition } = await import('./glTransitions.js');
      const [a, b] = await Promise.all([snapshot('from'), snapshot('to')]);
      const run = runGlTransition(t, a, b, size, stage);
      if (run) return [run];
    } catch (e) { console.warn('GL transition failed', e); }
    return runTransition({ ...t, effect: 'fade' }, outEl, inEl, size);
  }
  return runTransition(t, outEl, inEl, size);
}
