// package designfile — Keynote effects: the Anagram transition (letters of the outgoing slide move to
// the same letters of the incoming slide) and Anagram build (the letters of a text arrive from
// shuffled places), Iris / Move In / Pivot / Fade and Move as slide transitions, and Fade Through
// Color with a colour option (tr.color).
import { t } from '../core/i18n.js';

export const DF_TRANSITIONS = ['iris', 'moveIn', 'pivot', 'fadeMove', 'fadeThroughColor', 'anagram'];
const vec = (d) => ({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[d] || [1, 0]);

/** Characters of the text blocks inside a layer: [{ ch, x, y, w, h, style }] in slide px. */
export function letterBoxes(layer, size) {
  const out = [];
  const lr = layer.getBoundingClientRect();
  const k = lr.width / size.w || 1;
  const blocks = layer.querySelectorAll('.el-text-inner, .el-eq');
  for (const blk of blocks) {
    if (blk.closest('.el-hidden')) continue;
    const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const cs = getComputedStyle(n.parentElement);
      const style = `font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle};color:${cs.color};line-height:1`;
      const text = n.textContent;
      for (let i = 0; i < text.length; i++) {
        if (/\s/.test(text[i])) continue;
        const r = document.createRange();
        r.setStart(n, i); r.setEnd(n, i + 1);
        const b = r.getBoundingClientRect();
        if (!b.width && !b.height) continue;
        out.push({ ch: text[i], x: (b.left - lr.left) / k, y: (b.top - lr.top) / k, w: b.width / k, h: b.height / k, style });
      }
    }
  }
  return out;
}
/** Pairs letters of two texts: { moves: [[a, b]], gone: [a], born: [b] } (same letter, case-insensitive, nearest first). */
export function matchLetters(from, to) {
  const used = new Set();
  const moves = [], gone = [];
  for (const a of from) {
    let best = -1, bd = Infinity;
    to.forEach((b, j) => { if (used.has(j) || b.ch.toLowerCase() !== a.ch.toLowerCase()) return; const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < bd) { bd = d; best = j; } });
    if (best >= 0) { used.add(best); moves.push([a, to[best]]); } else gone.push(a);
  }
  const born = to.filter((_, j) => !used.has(j));
  return { moves, gone, born };
}
function letterSpan(l, holder) {
  const s = document.createElement('span');
  s.className = 'df-anagram-ch';
  s.textContent = l.ch;
  s.style.cssText = `position:absolute;left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.h}px;display:flex;align-items:center;justify-content:center;white-space:pre;pointer-events:none;${l.style}`;
  holder.appendChild(s);
  return s;
}
function hideText(layer, on) { for (const n of layer.querySelectorAll('.el-text-inner, .el-eq')) n.style.visibility = on ? 'hidden' : ''; }

/** Anagram transition between two slide layers. */
function anagram(outEl, inEl, size, o, anims, extra) {
  const from = letterBoxes(outEl, size), to = letterBoxes(inEl, size);
  const holder = document.createElement('div');
  holder.className = 'df-anagram tr-piece';
  holder.style.cssText = `position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px;z-index:5;pointer-events:none;transform:${inEl.style.transform || 'none'};transform-origin:0 0`;
  (inEl.parentNode || outEl.parentNode).appendChild(holder);
  extra.push(holder);
  hideText(outEl, true); hideText(inEl, true);
  const { moves, gone, born } = matchLetters(from, to);
  const A = (el, fr, op = o) => { const an = el.animate(fr, op); anims.push(an); return an; };
  inEl.style.zIndex = 2;
  A(outEl, [{ opacity: 1 }, { opacity: 0 }]);
  A(inEl, [{ opacity: 0 }, { opacity: 1 }]);
  moves.forEach(([a, b], i) => {
    const s = letterSpan(a, holder);
    const lift = (i % 2 ? -1 : 1) * Math.min(80, 20 + Math.abs(a.x - b.x) * 0.15);
    A(s, [{ transform: 'translate(0px,0px)' }, { transform: `translate(${(b.x - a.x) / 2}px, ${(b.y - a.y) / 2 + lift}px)`, offset: 0.5 }, { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px)` }], { ...o, easing: 'cubic-bezier(.45,0,.2,1)' });
    s.animate([{ fontSize: getComputedStyle(s).fontSize }, { fontSize: b.style.match(/font-size:([^;]+)/)?.[1] || getComputedStyle(s).fontSize }], { ...o });
  });
  for (const a of gone) { const s = letterSpan(a, holder); A(s, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.3)' }], { ...o, duration: o.duration * 0.6 }); }
  for (const b of born) { const s = letterSpan(b, holder); A(s, [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 0, offset: 0.4 }, { opacity: 1, transform: 'scale(1)' }]); }
  Promise.allSettled(anims.map((x) => x.finished)).then(() => { hideText(outEl, false); hideText(inEl, false); holder.remove(); });
}

/**
 * Slide transitions of this package. Returns the animations, or null when `tr.effect` is not one of them.
 */
export function runDfTransition(tr, outEl, inEl, size) {
  if (!DF_TRANSITIONS.includes(tr.effect)) return null;
  const dur = Math.max(0.05, tr.duration ?? 1) * 1000;
  const o = { duration: dur, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'both' };
  const anims = [], extra = [];
  const A = (el, frames, opts = o) => { if (el) anims.push(el.animate(frames, opts)); };
  const W = size.w, H = size.h;
  const dir = tr.direction;
  switch (tr.effect) {
    case 'iris': {
      // in: the new slide opens from the centre; out: the old slide closes to the centre
      const steps = Array.from({ length: 13 }, (_, i) => i / 12);
      if (dir === 'in') { outEl.style.zIndex = 2; A(outEl, steps.map((k) => ({ clipPath: `circle(${((1 - k) * 75).toFixed(2)}% at 50% 50%)` })), { ...o, easing: 'ease-in' }); }
      else { inEl.style.zIndex = 2; A(inEl, steps.map((k) => ({ clipPath: `circle(${(k * 75).toFixed(2)}% at 50% 50%)` })), { ...o, easing: 'ease-out' }); }
      break;
    }
    case 'moveIn': {
      const [dx, dy] = vec(dir || 'left');
      inEl.style.zIndex = 2;
      A(inEl, [{ transform: `translate(${-dx * W}px, ${-dy * H}px)`, boxShadow: '0 0 40px #0008' }, { transform: 'translate(0px, 0px)', boxShadow: '0 0 0 #0000' }], { ...o, easing: 'cubic-bezier(.1,.9,.2,1)' });
      A(outEl, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.92)', opacity: 0.6 }]);
      break;
    }
    case 'pivot': {
      const org = { upLeft: '0% 0%', upRight: '100% 0%', downLeft: '0% 100%', downRight: '100% 100%' }[dir] || '0% 100%';
      const s = dir === 'upRight' || dir === 'downLeft' ? -1 : 1;
      outEl.style.zIndex = 2;
      outEl.style.transformOrigin = org;
      A(outEl, [{ transform: 'rotate(0deg)', opacity: 1 }, { transform: `rotate(${s * 90}deg)`, opacity: 0 }], { ...o, easing: 'cubic-bezier(.55,0,.8,.3)' });
      inEl.style.transformOrigin = org;
      A(inEl, [{ transform: `rotate(${-s * 25}deg)`, opacity: 0 }, { transform: 'rotate(0deg)', opacity: 1 }], { ...o, easing: 'cubic-bezier(.3,1.3,.5,1)', delay: dur * 0.15 });
      break;
    }
    case 'fadeMove': {
      const [dx, dy] = vec(dir || 'left');
      A(outEl, [{ transform: 'translate(0px,0px)', opacity: 1 }, { transform: `translate(${dx * W * 0.25}px, ${dy * H * 0.25}px)`, opacity: 0 }]);
      A(inEl, [{ transform: `translate(${-dx * W * 0.25}px, ${-dy * H * 0.25}px)`, opacity: 0 }, { transform: 'translate(0px,0px)', opacity: 1 }]);
      break;
    }
    case 'fadeThroughColor': {
      const cover = document.createElement('div');
      cover.className = 'tr-piece df-fade-color';
      cover.style.cssText = `position:absolute;inset:0;z-index:4;background:${tr.color || '#000000'};pointer-events:none;transform:${inEl.style.transform || 'none'};transform-origin:0 0;width:${W}px;height:${H}px`;
      (inEl.parentNode || outEl.parentNode).appendChild(cover);
      extra.push(cover);
      A(cover, [{ opacity: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { ...o, easing: 'linear' });
      A(inEl, [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], { ...o, easing: 'linear' });
      break;
    }
    case 'anagram': anagram(outEl, inEl, size, o, anims, extra); break;
    default: break;
  }
  Promise.allSettled(anims.map((x) => x.finished)).then(() => { for (const e of extra) e.remove(); });
  return anims;
}

/** Anagram build: the letters of the object's text come together from shuffled places (exit: apart). */
export function anagramBuild(a, target, ctx, timing) {
  const size = { w: ctx.box?.w || target.offsetWidth || 100, h: ctx.box?.h || target.offsetHeight || 100 };
  const letters = letterBoxes(target, size);
  const enter = a.kind !== 'exit';
  const anims = [];
  if (!letters.length) { anims.push(target.animate(enter ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], timing)); return anims; }
  const holder = document.createElement('div');
  holder.className = 'df-anagram';
  holder.style.cssText = `position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px;pointer-events:none;z-index:3`;
  target.appendChild(holder);
  hideText(target, true);
  // a fixed shuffle (seeded by the animation id) so the preview and the show agree
  let seed = [...String(a.id || 'x')].reduce((s, c) => s + c.charCodeAt(0), 17);
  const R = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const order = letters.map((_, i) => i).sort(() => R() - 0.5);
  letters.forEach((l, i) => {
    const src = letters[order[i]];
    const s = letterSpan(l, holder);
    const far = `translate(${src.x - l.x + (R() - 0.5) * 40}px, ${src.y - l.y + (R() - 0.5) * 60}px) rotate(${Math.round((R() - 0.5) * 120)}deg)`;
    const fr = [{ transform: far, opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: 'translate(0px,0px) rotate(0deg)', opacity: 1 }];
    const back = [{ transform: 'translate(0px,0px) rotate(0deg)', opacity: 1 }, { opacity: 1, offset: 0.75 }, { transform: far, opacity: 0 }];
    anims.push(s.animate(enter ? fr : back, { ...timing, easing: 'cubic-bezier(.45,0,.2,1)' }));
  });
  // the object's own shape fades in / out under the letters
  anims.push(target.animate(enter ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], timing));
  Promise.allSettled(anims.map((x) => x.finished)).then(() => { holder.remove(); hideText(target, false); });
  return anims;
}

/** Transition pane rows of this package (the colour of Fade Through Color). */
export function dfTransitionRows(tr, T, row) {
  if (tr.effect !== 'fadeThroughColor') return [];
  const inp = document.createElement('input');
  inp.type = 'color'; inp.className = 'df-tr-color'; inp.value = /^#[0-9a-f]{6}$/i.test(tr.color || '') ? tr.color : '#000000';
  inp.addEventListener('change', () => T(t('df.trColor'), (x) => { x.color = inp.value; }));
  return [row(t('df.trColor'), inp)];
}
