// The slide show: full screen, one slide at a time, with transitions and click animations.
// Tools (showtools.js): laser, pen, highlighter, eraser, hidden pointer, a closer look; touch and pen input.
// What was written is handed to onInk(Map: slide index → strokes) at the end. Clips play their kept part with
// captions (clip.js).
// Keys: → ↓ Space Enter N PageDown next · ← ↑ Backspace P PageUp previous · Home End · number + Enter go to
// · B black · W white · Esc end. A click goes on, a right click goes back. Links and zooms go to their slides;
// sound and video play. Options: presenter (notes, the next slide and a timer beside the slide), rehearse
// (times each slide: onTimings gets them at the end), the presentation's show settings (loop, timings).
import { slideHtml, fitText } from './render.js';
import { showTools } from './showtools.js';
import { wireClips, firstTrack } from './clip.js';
import { escapeHtml } from '../ui/dom.js';

/** Points along an SVG path (motion paths), `n` + 1 of them. */
function pathPoints(d, n = 40) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d || 'M0 0');
  svg.append(path);
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  document.body.append(svg);
  let out = [];
  try {
    const len = path.getTotalLength();
    out = Array.from({ length: n + 1 }, (_, i) => { const p = path.getPointAtLength((len * i) / n); return [p.x, p.y]; });
  } catch { out = [[0, 0]]; }
  svg.remove();
  return out;
}

/** A motion path's keyframes: the element moves along the path (points; `scale` px per point). */
export function motionFrames(d, scale) {
  return pathPoints(d).map(([x, y]) => ({ transform: `translate(${x * scale}px, ${y * scale}px)` }));
}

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

function animFrames(a, scale = 1) {
  if (a.kind === 'path' || a.effect === 'path') return motionFrames(a.path, scale);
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
    case 'morph': return { morph: true };
    default: return null;
  }
}

/** Starts the show at `start`. `labels` holds the on-screen texts. Returns a promise that ends with the show. */
export function runSlideshow(pres, start = 0, { labels = {}, onEnd, presenter = false, rehearse = false, onTimings, onInk } = {}) {
  const slides = pres.slides.map((s, i) => ({ s, i })).filter(({ s, i }) => !s.hidden || i === start);
  let pos = Math.max(0, slides.findIndex(({ i }) => i === start));
  const settings = pres.show ?? {};
  const useTimings = !rehearse && settings.useTimings !== false;
  // Rehearsing: the seconds spent on each slide (by slide index).
  const timings = new Map();
  let shownAt = performance.now();
  const began = performance.now();
  let step = 0; // animations already played on this slide
  let blank = null;
  let typed = '';
  let timer = 0;
  const root = document.createElement('div');
  root.className = `slideshow${presenter ? ' presenter' : ''}${rehearse ? ' rehearse' : ''}`;
  root.tabIndex = 0;
  const side = presenter || rehearse
    ? `<div class="show-side"><div class="show-timer" data-show-timer>0:00</div>${presenter ? `<div class="show-next-label">${escapeHtml(labels.nextSlide ?? 'Next slide')}</div><div class="show-next"></div><div class="show-notes-label">${escapeHtml(labels.notes ?? 'Notes')}</div><div class="show-notes"></div>` : ''}</div>`
    : '';
  root.innerHTML = `${side}<div class="show-stage"></div><div class="show-hud"><button type="button" data-show="prev" aria-label="${escapeHtml(labels.prev ?? 'Previous')}">‹</button><span class="show-count"></span><button type="button" data-show="next" aria-label="${escapeHtml(labels.next ?? 'Next')}">›</button><button type="button" data-show="end" aria-label="${escapeHtml(labels.end ?? 'End')}">✕</button></div><div class="show-blank"></div>`;
  document.body.append(root);
  const stage = root.querySelector('.show-stage');
  const count = root.querySelector('.show-count');
  const blankEl = root.querySelector('.show-blank');
  root.requestFullscreen?.().catch(() => {});

  // Captions: the track chosen once holds for the whole show (null: the one in the page's language).
  let track = null;
  let clips = { tracks: [], redraw() {} };
  const trackNow = () => track ?? firstTrack(clips.langs ?? [], document.documentElement.lang || 'en');
  const tools = showTools({
    root, stage, width: pres.width,
    slide: () => (stage.querySelector('.show-slide') ? slides[pos]?.i ?? null : null),
    next: () => next(), prev: () => prev(), blank: (c) => setBlank(blank ? null : c),
    captions: { list: () => clips.tracks, choice: () => (clips.tracks.length ? trackNow() : -1), choose: (i) => { track = i; clips.redraw(); } },
  });

  const size = () => {
    // The presenter's view leaves room for its side column.
    const room = presenter ? innerWidth * 0.64 : innerWidth;
    const k = Math.min(room / pres.width, innerHeight / pres.height) * (presenter ? 0.92 : 1);
    return { w: pres.width * k, h: pres.height * k };
  };
  const timerEl = root.querySelector('[data-show-timer]');
  const clock = (ms) => { const t = Math.floor(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  const ticker = timerEl ? setInterval(() => { timerEl.textContent = rehearse ? `${clock(performance.now() - shownAt)} · ${clock(performance.now() - began)}` : clock(performance.now() - began); }, 250) : 0;
  const drawSide = () => {
    if (!presenter) return;
    const nextEntry = slides[pos + 1];
    const box = root.querySelector('.show-next');
    const width = Math.max(120, innerWidth * 0.3);
    box.innerHTML = nextEntry ? slideHtml(pres, nextEntry.s, width, { number: nextEntry.i + 1 }) : `<div class="show-next-end">${escapeHtml(labels.ended ?? '')}</div>`;
    root.querySelector('.show-notes').textContent = slides[pos]?.s.notes ?? '';
  };
  /** Leaving a slide: its clips stop; rehearsing, its time is kept. */
  const leave = () => {
    stage.querySelectorAll('video, audio').forEach((m) => { try { m.pause(); } catch { /* gone */ } });
    if (rehearse && slides[pos]) timings.set(slides[pos].i, (timings.get(slides[pos].i) ?? 0) + (performance.now() - shownAt) / 1000);
    shownAt = performance.now();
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
    div.innerHTML = slideHtml(pres, entry.s, w, { play: true, number: entry.i + 1 });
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

  const lastSlide = () => [...stage.querySelectorAll('.show-slide')].pop() ?? null;
  const show = async (next, { animate = true, atEnd = false } = {}) => {
    clearTimeout(timer);
    leave();
    const fromEntry = slides[pos];
    const prevEl = lastSlide();
    pos = Math.max(0, Math.min(slides.length - 1, next));
    const entry = slides[pos];
    const box = size();
    stage.style.width = `${box.w}px`;
    stage.style.height = `${box.h}px`;
    const el = build(entry);
    step = 0;
    stage.append(el);
    fitText(el);
    clips = { ...wireClips(el, entry.s.elements, trackNow), langs: (entry.s.elements ?? []).find((x) => x.media?.captions?.length)?.media.captions ?? [] };
    tools.slideShown();
    count.textContent = `${pos + 1} / ${slides.length}`;
    drawSide();
    const tr = entry.s.transition;
    const frames = animate && prevEl && tr ? transitionFrames(tr) : null;
    if (frames?.morph) await morph(prevEl, el, fromEntry?.s, entry.s, (tr.duration ?? 1) * 1000);
    else if (frames) {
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
    tools.redraw();
    // Clips set to start by themselves do.
    el.querySelectorAll('[data-autoplay]').forEach((m) => { m.play?.()?.catch?.(() => {}); });
    if (atEnd) { while (step < steps(entry.s).length) play(false); }
    else playAuto();
    scheduleAdvance();
  };

  const play = (animate = true) => {
    const entry = slides[pos];
    const list = steps(entry.s);
    if (step >= list.length) return false;
    const nodes = [...(lastSlide()?.querySelectorAll('[data-anim]') ?? [])];
    let delay = 0;
    for (const { index, a } of list[step]) {
      const node = nodes[index];
      if (!node) continue;
      const duration = (a.duration ?? 0.5) * 1000;
      const begin = (a.trigger === 'after' ? delay : 0) + (a.delay ?? 0) * 1000;
      if (a.kind === 'entrance') node.style.visibility = '';
      if (animate) {
        const path = a.kind === 'path' || a.effect === 'path';
        const anim = node.animate(animFrames(a, size().w / pres.width), { duration, delay: begin, easing: path ? 'ease-in-out' : 'ease-out', fill: path ? 'forwards' : 'backwards' });
        if (a.kind === 'exit') anim.finished.then(() => { node.style.visibility = 'hidden'; }).catch(() => {});
      } else if (a.kind === 'exit') node.style.visibility = 'hidden';
      else if (a.kind === 'path' || a.effect === 'path') { const f = animFrames(a, size().w / pres.width); node.style.transform = f[f.length - 1]?.transform ?? ''; }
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
    if (useTimings && after > 0) timer = setTimeout(() => next(), after * 1000);
  };

  const next = () => {
    if (blank) { setBlank(null); return; }
    if (play()) return;
    if (pos >= slides.length - 1) {
      // A looping show starts again (until Esc).
      if (settings.loop && !rehearse) { show(0); return; }
      showEnd();
      return;
    }
    show(pos + 1);
  };

  /** Goes to a slide by its index in the presentation (links, zooms). */
  const jump = (href) => {
    const n = slides.length;
    let at = null;
    if (href === '#next') { next(); return true; }
    if (href === '#prev') { prev(); return true; }
    if (href === '#first') at = 0;
    else if (href === '#last') at = n - 1;
    else if (href === '#end') { end(); return true; }
    else {
      const id = /^#slide=(.+)$/.exec(href ?? '')?.[1];
      if (!id) return false;
      const i = pres.slides.findIndex((s) => s.id === id);
      at = slides.findIndex((e) => e.i === i);
      if (at < 0) { // a hidden slide is shown when linked to
        if (i < 0) return true;
        slides.splice(pos + 1, 0, { s: pres.slides[i], i });
        at = pos + 1;
      }
    }
    show(at);
    return true;
  };

  const prev = () => {
    if (blank) { setBlank(null); return; }
    if (stage.querySelector('.show-end')) { show(pos, { animate: false, atEnd: true }); return; }
    if (pos > 0) show(pos - 1, { animate: false, atEnd: true });
  };

  const showEnd = () => {
    if (stage.querySelector('.show-end')) { end(); return; }
    stage.innerHTML = `<div class="show-end">${escapeHtml(labels.ended ?? 'End of slide show. Click to exit.')}</div>`;
    tools.emptied();
    tools.slideShown();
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
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return;
    if (tools.key(event)) return;
    if (/^\d$/.test(k)) { typed += k; return; }
    if (k === 'Enter' && typed) { const n = Number(typed) - 1; typed = ''; const at = slides.findIndex(({ i }) => i === n); if (at >= 0) show(at, { animate: false }); return; }
    typed = '';
    if (['ArrowRight', 'ArrowDown', ' ', 'Enter', 'PageDown', 'n', 'N'].includes(k)) next();
    else if (['ArrowLeft', 'ArrowUp', 'Backspace', 'PageUp', 'p', 'P'].includes(k)) prev();
    else if (k === 'Home') show(0, { animate: false });
    else if (k === 'End') show(slides.length - 1, { animate: false });
    else if (k === 'b' || k === 'B' || k === '.') setBlank(blank ? null : '#000');
    else if (k === 'w' || k === 'W' || k === ',') setBlank(blank ? null : '#fff');
    else if (k === 'Escape') { if (!tools.back()) end(); }
  };

  let resolveEnd;
  const done = new Promise((resolve) => { resolveEnd = resolve; });
  const end = () => {
    if (!root.isConnected) return;
    leave();
    clearInterval(ticker);
    if (rehearse) onTimings?.(timings);
    clearTimeout(timer);
    clearTimeout(pointerTimer);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('fullscreenchange', onFullscreen);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    tools.close();
    root.remove();
    if (tools.strokes.size && !rehearse) onInk?.(tools.strokes);
    onEnd?.(slides[pos]?.i ?? start);
    resolveEnd(slides[pos]?.i ?? start);
  };
  const onResize = () => { if (!stage.querySelector('.show-end')) { const played = step; stage.innerHTML = ''; tools.emptied(); show(pos, { animate: false }); while (step < played) play(false); } };
  const onFullscreen = () => { if (!document.fullscreenElement && root.isConnected && root.dataset.wasFull) end(); else if (document.fullscreenElement) root.dataset.wasFull = '1'; };

  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-show]');
    if (button) { ({ prev, next, end })[button.dataset.show](); return; }
    if (event.target.closest('.show-hud, .show-side')) return;
    if (blank) { setBlank(null); return; }
    if (tools.takesClick(event)) return;
    if (event.target.closest('video, audio')) return;
    const link = event.target.closest('.sp-link');
    if (link) { event.preventDefault(); if (!jump(link.dataset.link)) window.open(link.dataset.link, '_blank', 'noopener'); return; }
    // An element that links (an action button, a zoom) acts on its link.
    const node = event.target.closest('.sp-el[data-id]');
    if (node) {
      const id = node.dataset.id;
      let el = null;
      const find = (list) => { for (const x of list ?? []) { if (x.id === id) el = x; else find(x.children); } };
      find(slides[pos]?.s.elements);
      const href = el?.type === 'zoom' ? `#slide=${el.zoom}` : el?.link;
      if (href) { if (!jump(href)) window.open(href, '_blank', 'noopener'); return; }
    }
    next();
  });
  let pointerTimer = 0;
  root.addEventListener('pointermove', () => { root.classList.add('pointer'); clearTimeout(pointerTimer); pointerTimer = setTimeout(() => root.classList.remove('pointer'), 2000); });
  root.addEventListener('contextmenu', (event) => { event.preventDefault(); if (!tools.back()) prev(); });
  root.addEventListener('wheel', (event) => { if (event.target.closest('.show-notes')) return; event.preventDefault(); if (tools.wheel(event)) return; if (event.deltaY > 0) next(); else prev(); }, { passive: false });
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onFullscreen);
  root.focus();
  show(pos, { animate: false });
  return done;
}

/** Morph: what both slides have (by name, else by kind and text) moves and resizes from its old place to its new. */
async function morph(prevEl, el, fromSlide, toSlide, duration) {
  const key = (x) => x.name ? `n:${x.name}` : `${x.type}:${x.shape ?? ''}:${(x.text?.paragraphs ?? []).map((p) => (p.runs ?? []).map((r) => r.text).join('')).join('|')}`;
  const before = new Map();
  for (const x of fromSlide?.elements ?? []) if (!before.has(key(x))) before.set(key(x), x);
  const scale = el.querySelector('.sp-slide')?.getBoundingClientRect().width / (el.querySelector('.sp-slide')?.offsetWidth || 1) || 1;
  void scale;
  const anims = [];
  const matched = new Set();
  for (const x of toSlide?.elements ?? []) {
    const old = before.get(key(x));
    const node = el.querySelector(`.sp-el[data-id="${CSS.escape(x.id ?? '')}"]`);
    if (!node) continue;
    if (!old || matched.has(old)) { anims.push(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'ease-in-out' })); continue; }
    matched.add(old);
    const k = node.offsetWidth / Math.max(1, x.w);
    const dx = (old.x - x.x) * k; const dy = (old.y - x.y) * k;
    const sx = Math.max(0.01, old.w / Math.max(1, x.w)); const sy = Math.max(0.01, old.h / Math.max(1, x.h));
    const from = `translate(${dx + ((old.w - x.w) * k) / 2}px, ${dy + ((old.h - x.h) * k) / 2}px) scale(${sx}, ${sy}) rotate(${(old.rot ?? 0) - (x.rot ?? 0)}deg)`;
    const base = node.style.transform || '';
    anims.push(node.animate([{ transform: `${from} ${base}` }, { transform: base || 'none' }], { duration, easing: 'ease-in-out' }));
  }
  // What the old slide had alone fades away above the new one.
  prevEl.querySelectorAll('.sp-slide > .sp-el').forEach((n) => {
    const x = (fromSlide?.elements ?? []).find((e) => e.id === n.dataset.id);
    if (x && matched.has(x)) n.style.visibility = 'hidden';
  });
  prevEl.style.background = 'transparent';
  const bg = prevEl.querySelector('.sp-slide');
  if (bg) bg.style.background = 'transparent';
  el.parentElement?.append(prevEl);
  anims.push(prevEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration * 0.6, easing: 'ease-in', fill: 'forwards' }));
  await Promise.all(anims.map((a) => a.finished.catch(() => {})));
}
