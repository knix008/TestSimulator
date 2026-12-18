// The slide show: full screen, one slide at a time, with transitions and click animations.
// Keys: → ↓ Space Enter N PageDown next · ← ↑ Backspace P PageUp previous · Home End · number + Enter go to
// · B black · W white · Esc end. A click goes on, a right click goes back.
import { slideHtml, fitText } from './render.js';
import { escapeHtml } from '../ui/dom.js';

const EFFECT_KEYFRAMES = {
  appear: [{ opacity: 0 }, { opacity: 1 }],
  fade: [{ opacity: 0 }, { opacity: 1 }],
  zoom: [{ opacity: 0, transform: 'scale(0.3)' }, { opacity: 1, transform: 'scale(1)' }],
  grow: [{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }, { transform: 'scale(1)' }],
  pulse: [{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }],
  spin: [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
  bounce: [{ opacity: 0, transform: 'translateY(-60%)' }, { opacity: 1, transform: 'translateY(0)', offset: 0.6 }, { transform: 'translateY(-12%)', offset: 0.8 }, { transform: 'translateY(0)' }],
  float: [{ opacity: 0, transform: 'translateY(30%)' }, { opacity: 1, transform: 'translateY(0)' }],
  split: [{ clipPath: 'inset(0 50% 0 50%)' }, { clipPath: 'inset(0 0 0 0)' }],
};

function flyFrames(dir = 'd') {
  const from = { l: 'translateX(-120vw)', r: 'translateX(120vw)', u: 'translateY(-120vh)', d: 'translateY(120vh)' }[dir] ?? 'translateY(120vh)';
  return [{ transform: from }, { transform: 'translate(0, 0)' }];
}

function wipeFrames(dir = 'l') {
  const from = { l: 'inset(0 100% 0 0)', r: 'inset(0 0 0 100%)', u: 'inset(0 0 100% 0)', d: 'inset(100% 0 0 0)' }[dir] ?? 'inset(0 100% 0 0)';
  return [{ clipPath: from }, { clipPath: 'inset(0 0 0 0)' }];
}

function animFrames(a) {
  let frames = a.effect === 'fly' ? flyFrames(a.dir) : a.effect === 'wipe' ? wipeFrames(a.dir) : EFFECT_KEYFRAMES[a.effect] ?? EFFECT_KEYFRAMES.fade;
  if (a.kind === 'exit') frames = [...frames].reverse();
  return frames;
}

function transitionFrames(tr) {
  const dir = tr.dir ?? 'l';
  // `dir` is the side the new slide comes in from.
  const off = { l: ['-100%', '0'], r: ['100%', '0'], u: ['0', '-100%'], d: ['0', '100%'] }[dir] ?? ['-100%', '0'];
  switch (tr.type) {
    case 'fade': return { in: [{ opacity: 0 }, { opacity: 1 }] };
    case 'push': return { in: [{ transform: `translate(${off[0]}, ${off[1]})` }, { transform: 'none' }], out: [{ transform: 'none' }, { transform: `translate(${off[0].startsWith('-') ? off[0].slice(1) : `-${off[0]}`}, ${off[1].startsWith('-') ? off[1].slice(1) : off[1] === '0' ? '0' : `-${off[1]}`})` }] };
    case 'cover': return { in: [{ transform: `translate(${off[0]}, ${off[1]})` }, { transform: 'none' }] };
    case 'uncover': return { out: [{ transform: 'none' }, { transform: `translate(${off[0].startsWith('-') ? off[0].slice(1) : `-${off[0]}`}, 0)` }], under: true };
    case 'wipe': return { in: wipeFrames(dir) };
    case 'split': return { in: [{ clipPath: 'inset(0 50% 0 50%)' }, { clipPath: 'inset(0 0 0 0)' }] };
    case 'reveal': return { in: [{ opacity: 0, transform: 'scale(1.05)' }, { opacity: 1, transform: 'scale(1)' }] };
    case 'zoom': return { in: [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }] };
    case 'flip': return { in: [{ transform: 'perspective(1600px) rotateY(90deg)' }, { transform: 'perspective(1600px) rotateY(0deg)' }], out: [{ transform: 'perspective(1600px) rotateY(0deg)' }, { transform: 'perspective(1600px) rotateY(-90deg)' }], sequential: true };
    case 'cube': return { in: [{ transform: 'perspective(1600px) translateX(50%) rotateY(-90deg) translateX(50%)' }, { transform: 'none' }], out: [{ transform: 'none' }, { transform: 'perspective(1600px) translateX(-50%) rotateY(90deg) translateX(-50%)' }] };
    case 'morph': return { in: [{ opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0)' }] };
    default: return null;
  }
}

/** Starts the show at `start`. `labels` holds the on-screen texts. Returns a promise that ends with the show. */
export function runSlideshow(pres, start = 0, { labels = {}, onEnd } = {}) {
  const slides = pres.slides.map((s, i) => ({ s, i })).filter(({ s, i }) => !s.hidden || i === start);
  let pos = Math.max(0, slides.findIndex(({ i }) => i === start));
  let step = 0; // animations already played on this slide
  let blank = null;
  let typed = '';
  let timer = 0;
  const root = document.createElement('div');
  root.className = 'slideshow';
  root.tabIndex = 0;
  root.innerHTML = `<div class="show-stage"></div><div class="show-hud"><button type="button" data-show="prev" aria-label="${escapeHtml(labels.prev ?? 'Previous')}">‹</button><span class="show-count"></span><button type="button" data-show="next" aria-label="${escapeHtml(labels.next ?? 'Next')}">›</button><button type="button" data-show="end" aria-label="${escapeHtml(labels.end ?? 'End')}">✕</button></div><div class="show-blank"></div>`;
  document.body.append(root);
  const stage = root.querySelector('.show-stage');
  const count = root.querySelector('.show-count');
  const blankEl = root.querySelector('.show-blank');
  root.requestFullscreen?.().catch(() => {});

  const size = () => {
    const k = Math.min(innerWidth / pres.width, innerHeight / pres.height);
    return { w: pres.width * k, h: pres.height * k };
  };

  const steps = (slide) => {
    // Click groups: each "click" animation starts a group, "with"/"after" join the one before.
    // Every animation of the slide, in play order (`order`, else as the elements come).
    const all = [];
    let index = 0;
    for (const el of slide.elements ?? []) {
      if (!el.anim?.length) continue;
      for (const a of el.anim) all.push({ index, a, n: all.length });
      index += 1;
    }
    all.sort((p, q) => (p.a.order ?? p.n) - (q.a.order ?? q.n) || p.n - q.n);
    const list = [];
    for (const item of all) {
      if (item.a.trigger === 'click' || !list.length) list.push([]);
      list[list.length - 1].push({ index: item.index, a: item.a });
    }
    return list;
  };

  const build = (entry) => {
    const { w } = size();
    const div = document.createElement('div');
    div.className = 'show-slide';
    div.innerHTML = slideHtml(pres, entry.s, w).replace(/<span class="sp-field" data-field="slidenum">#<\/span>/g, String(entry.i + 1));
    // Entrance-animated elements start hidden.
    const animated = [...div.querySelectorAll('[data-anim]')];
    let index = 0;
    for (const el of entry.s.elements ?? []) {
      if (!el.anim?.length) continue;
      const node = animated[index];
      if (node && el.anim[0].kind === 'entrance') node.style.visibility = 'hidden';
      index += 1;
    }
    return div;
  };

  const show = async (next, { animate = true, atEnd = false } = {}) => {
    clearTimeout(timer);
    const prevEl = stage.querySelector('.show-slide:last-child');
    pos = Math.max(0, Math.min(slides.length - 1, next));
    const entry = slides[pos];
    const box = size();
    stage.style.width = `${box.w}px`;
    stage.style.height = `${box.h}px`;
    const el = build(entry);
    step = 0;
    stage.append(el);
    fitText(el);
    count.textContent = `${pos + 1} / ${slides.length}`;
    const tr = entry.s.transition;
    const frames = animate && prevEl && tr ? transitionFrames(tr) : null;
    if (frames) {
      const duration = (tr.duration ?? 0.7) * 1000;
      if (frames.under) { stage.insertBefore(el, prevEl); }
      const anims = [];
      if (frames.sequential && frames.out) { el.style.visibility = 'hidden'; await prevEl.animate(frames.out, { duration: duration / 2, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {}); el.style.visibility = ''; anims.push(el.animate(frames.in, { duration: duration / 2, easing: 'ease-out' })); }
      else {
        if (frames.in) anims.push(el.animate(frames.in, { duration, easing: 'ease-out' }));
        if (frames.out) anims.push(prevEl.animate(frames.out, { duration, easing: 'ease-out', fill: 'forwards' }));
      }
      await Promise.all(anims.map((a) => a.finished.catch(() => {})));
    }
    stage.querySelectorAll('.show-slide').forEach((s) => { if (s !== el) s.remove(); });
    if (atEnd) { while (step < steps(entry.s).length) play(false); }
    else playAuto();
    scheduleAdvance();
  };

  const play = (animate = true) => {
    const entry = slides[pos];
    const list = steps(entry.s);
    if (step >= list.length) return false;
    const nodes = [...stage.querySelectorAll('.show-slide:last-child [data-anim]')];
    let delay = 0;
    for (const { index, a } of list[step]) {
      const node = nodes[index];
      if (!node) continue;
      const duration = (a.duration ?? 0.5) * 1000;
      const begin = (a.trigger === 'after' ? delay : 0) + (a.delay ?? 0) * 1000;
      if (a.kind === 'entrance') node.style.visibility = '';
      if (animate) {
        const anim = node.animate(animFrames(a), { duration, delay: begin, easing: 'ease-out', fill: 'backwards' });
        if (a.kind === 'exit') anim.finished.then(() => { node.style.visibility = 'hidden'; }).catch(() => {});
      } else if (a.kind === 'exit') node.style.visibility = 'hidden';
      delay = Math.max(delay, begin + duration);
    }
    step += 1;
    return true;
  };

  // Animations that start with the slide ("with"/"after" first ones) run at once.
  const playAuto = () => {
    const list = steps(slides[pos].s);
    if (list.length && list[0][0]?.a.trigger !== 'click') play();
  };

  const scheduleAdvance = () => {
    const after = slides[pos].s.transition?.advanceAfter;
    if (after > 0) timer = setTimeout(() => next(), after * 1000);
  };

  const next = () => {
    if (blank) { setBlank(null); return; }
    if (play()) return;
    if (pos >= slides.length - 1) { showEnd(); return; }
    show(pos + 1);
  };

  const prev = () => {
    if (blank) { setBlank(null); return; }
    if (stage.querySelector('.show-end')) { show(pos, { animate: false, atEnd: true }); return; }
    if (pos > 0) show(pos - 1, { animate: false, atEnd: true });
  };

  const showEnd = () => {
    if (stage.querySelector('.show-end')) { end(); return; }
    stage.innerHTML = `<div class="show-end">${escapeHtml(labels.ended ?? 'End of slide show. Click to exit.')}</div>`;
    count.textContent = '';
  };

  const setBlank = (color) => {
    blank = color;
    blankEl.style.display = color ? 'block' : 'none';
    blankEl.style.background = color ?? '';
  };

  const onKey = (event) => {
    const k = event.key;
    event.preventDefault();
    event.stopPropagation();
    if (/^\d$/.test(k)) { typed += k; return; }
    if (k === 'Enter' && typed) { const n = Number(typed) - 1; typed = ''; const at = slides.findIndex(({ i }) => i === n); if (at >= 0) show(at, { animate: false }); return; }
    typed = '';
    if (['ArrowRight', 'ArrowDown', ' ', 'Enter', 'PageDown', 'n', 'N'].includes(k)) next();
    else if (['ArrowLeft', 'ArrowUp', 'Backspace', 'PageUp', 'p', 'P'].includes(k)) prev();
    else if (k === 'Home') show(0, { animate: false });
    else if (k === 'End') show(slides.length - 1, { animate: false });
    else if (k === 'b' || k === 'B' || k === '.') setBlank(blank ? null : '#000');
    else if (k === 'w' || k === 'W' || k === ',') setBlank(blank ? null : '#fff');
    else if (k === 'Escape') end();
  };

  let resolveEnd;
  const done = new Promise((resolve) => { resolveEnd = resolve; });
  const end = () => {
    clearTimeout(timer);
    clearTimeout(pointerTimer);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('fullscreenchange', onFullscreen);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    root.remove();
    onEnd?.(slides[pos]?.i ?? start);
    resolveEnd(slides[pos]?.i ?? start);
  };
  const onResize = () => { if (!stage.querySelector('.show-end')) { const played = step; stage.innerHTML = ''; show(pos, { animate: false }); while (step < played) play(false); } };
  const onFullscreen = () => { if (!document.fullscreenElement && root.isConnected && root.dataset.wasFull) end(); else if (document.fullscreenElement) root.dataset.wasFull = '1'; };

  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-show]');
    if (button) { ({ prev, next, end })[button.dataset.show](); return; }
    const link = event.target.closest('.sp-link');
    if (link) { event.preventDefault(); window.open(link.dataset.link, '_blank', 'noopener'); return; }
    next();
  });
  let pointerTimer = 0;
  root.addEventListener('pointermove', () => { root.classList.add('pointer'); clearTimeout(pointerTimer); pointerTimer = setTimeout(() => root.classList.remove('pointer'), 2000); });
  root.addEventListener('contextmenu', (event) => { event.preventDefault(); prev(); });
  root.addEventListener('wheel', (event) => { if (event.deltaY > 0) next(); else prev(); }, { passive: true });
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onFullscreen);
  root.focus();
  show(pos, { animate: false });
  return done;
}
