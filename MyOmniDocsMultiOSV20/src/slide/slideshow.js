// The slide show: one slide at a time, with transitions (transitions.js) and animations (player.js).
// Tools (showtools.js): laser, pen, highlighter, eraser, hidden pointer, a closer look; touch and pen input.
// What was written is handed to onInk(Map: slide index → strokes) at the end. Clips: media.js.
// Keys: → ↓ Space Enter N PageDown next · ← ↑ Backspace P PageUp previous · Home End · number + Enter go to
// · B black · W white · G all slides · T the clock · F1 the keys · Esc end. A click goes on, a right click
// goes back. Links, hovers and zooms go to their slides; a zoom can come back.
// What plays and how comes from the presentation's show settings: whole / range / custom show, speaker,
// window or kiosk, loop, timings, without narration or animations.
// A file on a slide is opened or saved only after asking (onObject(element, 'open' | 'save')).
// Options: presenter (presenter.js), rehearse (times each slide: onTimings gets them at the end),
// recorder ({ slide(i), leave(i), again(i), pause(on), end() }), custom (a custom show's name).
import { slideHtml, fitText, prepareShapes, slideTitle } from './render.js';
import { SlidePlayer } from './player.js';
import { settle } from './transitions.js';
import { transit, zoomOver } from './stageplay.js';
import { wireMedia } from './media.js';
import { SoundBox } from './sounds.js';
import { behind } from './look.js';
import { showTools } from './showtools.js';
import { presenterSide } from './presenter.js';
import { firstTrack } from './clip.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

/**
 * The slides a show has: [{ s, i }] (i: the index in the presentation). `start`: the index to begin at (null:
 * the beginning); hidden slides stay out, except the one it begins at. A slide outside a range or a custom
 * show to begin at means the whole presentation.
 */
export function showSlides(pres, start = null, { custom = null } = {}) {
  const set = pres.show ?? {};
  const all = pres.slides.map((s, i) => ({ s, i }));
  const name = custom ?? (set.custom || '');
  const own = name ? (pres.customShows ?? []).find((c) => c.name === name) : null;
  let list = all;
  if (own) list = own.slides.map((id) => all.find(({ s }) => s.id === id)).filter(Boolean);
  else if (set.from > 0 || set.to > 0) list = all.slice(Math.max(0, (set.from || 1) - 1), set.to > 0 ? set.to : undefined);
  list = list.filter(({ s, i }) => !s.hidden || i === start);
  if (start !== null && !list.some(({ i }) => i === start)) list = all.filter(({ s, i }) => !s.hidden || i === start);
  return list.length ? list : all.slice(0, 1);
}

const KEYS = [['→ ↓ Space Enter N', 'slide.nextSlide'], ['← ↑ Backspace P', 'slide.prevSlide'], ['1 2 3 … Enter', 'show.goTo'], ['Home / End', 'show.firstLast'], ['G', 'show.allSlides'], ['B / W', 'show.blackWhite'], ['Ctrl + P I L E A', 'show.toolKeys'], ['E', 'show.clear'], ['Ctrl + H / U', 'show.pointerKeys'], ['Z  +  −', 'show.zoom'], ['C', 'draw.captions'], ['T', 'show.pause'], ['Esc', 'slide.endShow']];

/** Starts the show at `start` (null: the beginning). Returns a promise that ends with the show. */
export function runSlideshow(presentation, start = 0, { onEnd, presenter = false, rehearse = false, onTimings, onInk, recorder = null, custom = null, openLink = null, onObject = null, kind = null } = {}) {
  let pres = presentation;
  // `kind`: how this one show runs, whatever the set-up says (Reading view: in the window).
  const settings = kind ? { ...(pres.show ?? {}), kind } : pres.show ?? {};
  let slides = showSlides(pres, start, { custom });
  let pos = start === null ? 0 : Math.max(0, slides.findIndex(({ i }) => i === start));
  const timed = rehearse || Boolean(recorder);
  const kiosk = settings.kind === 'kiosk' && !timed && !presenter;
  const windowed = settings.kind === 'window' && !timed && !presenter;
  const useTimings = !timed && settings.useTimings !== false;
  const loops = (settings.loop || kiosk) && !timed;
  // Rehearsing: the seconds spent on each slide (by slide index).
  const timings = new Map();
  let shownAt = performance.now();
  let began = performance.now();
  let pausedAt = 0;
  let blank = null;
  let typed = '';
  let timer = 0;
  let player = null;
  let clips = null;
  let ended = false; // the last screen
  let busy = null; // the transition that runs: { skip() }
  const seen = []; // the slides shown, for "the last one viewed"
  const calls = []; // custom shows and zooms that come back: { slides, pos, until }
  const sounds = new SoundBox();

  const root = document.createElement('div');
  root.className = `slideshow${presenter ? ' presenter' : ''}${timed ? ' rehearse' : ''}${kiosk ? ' kiosk' : ''}${windowed ? ' windowed' : ''}`;
  root.tabIndex = 0;
  const button = (name, glyph, label, key = '') => `<button type="button" data-show="${name}" title="${escapeHtml(`${label}${key ? ` (${key})` : ''}`)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
  const clockBox = timed && !presenter ? `<div class="show-side"><div class="show-timer" data-show-timer>0:00</div><div class="show-time-tools">${button('pause', 'showPause', t('show.pause'), 'T')}${button('repeat', 'showRepeat', t('show.repeat'))}${button('next', 'pageNext', t('slide.nextSlide'))}</div></div>` : '';
  root.innerHTML = `${clockBox}<div class="show-stage"></div><div class="show-hud">${button('prev', 'pagePrev', t('slide.prevSlide'))}<span class="show-count"></span>${button('next', 'pageNext', t('slide.nextSlide'))}${button('grid', 'showGrid', t('show.allSlides'), 'G')}${button('help', 'question', t('show.keys'), 'F1')}${button('end', 'close', t('slide.endShow'), 'Esc')}</div><div class="show-blank"></div><div class="show-keep" hidden></div>`;
  document.body.append(root);
  const stage = root.querySelector('.show-stage');
  const count = root.querySelector('.show-count');
  const blankEl = root.querySelector('.show-blank');
  const keep = root.querySelector('.show-keep');
  // A show in the window leaves the app's bar with its buttons in sight.
  if (windowed) root.style.setProperty('--show-top', `${document.querySelector('#menubar')?.getBoundingClientRect().bottom ?? 0}px`);
  if (!windowed) root.requestFullscreen?.().catch(() => {});

  // Captions: the track chosen once holds for the whole show (null: the one in the page's language).
  let track = null;
  const trackNow = () => track ?? firstTrack(clips?.langs ?? [], document.documentElement.lang || 'en');
  const tools = showTools({
    root, stage, width: pres.width, penColor: settings.penColor, laserColor: settings.laserColor,
    slide: () => (stage.querySelector('.show-slide') && !ended ? slides[pos]?.i ?? null : null),
    next: () => next(), prev: () => prev(), blank: (c) => setBlank(blank ? null : c),
    captions: { list: () => clips?.tracks ?? [], choice: () => (clips?.tracks.length ? trackNow() : -1), choose: (i) => { track = i; clips?.redraw(); } },
  });
  const side = presenter ? presenterSide(root, {
    stage,
    pres: () => pres,
    entry: () => (ended ? null : slides[pos]),
    upcoming: () => slides[pos + 1] ?? null,
    steps: () => (player ? [player.at, player.steps] : [0, 0]),
    blank: () => blank,
    paused: () => Boolean(pausedAt),
    pause: () => pause(),
    restart: () => { began = performance.now(); if (pausedAt) pausedAt = began; },
    elapsed: () => (pausedAt || performance.now()) - began,
  }) : null;

  const size = () => {
    const box = side ? side.room() : windowed ? { w: root.clientWidth, h: root.clientHeight } : { w: innerWidth, h: innerHeight };
    const k = Math.min(box.w / pres.width, box.h / pres.height);
    return { w: pres.width * k, h: pres.height * k };
  };
  const timerEl = root.querySelector('[data-show-timer]');
  const clock = (ms) => { const n = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  const ticker = timerEl && timed ? setInterval(() => { const now = pausedAt || performance.now(); timerEl.textContent = `${clock(now - shownAt)} · ${clock(now - began)}`; }, 250) : 0;
  /** The clock (and a recording) waits, or goes on. */
  function pause(on = !pausedAt) {
    if (on === Boolean(pausedAt)) return;
    if (on) pausedAt = performance.now();
    else { const gap = performance.now() - pausedAt; began += gap; shownAt += gap; pausedAt = 0; }
    recorder?.pause?.(on);
    root.classList.toggle('paused', on);
    side?.draw();
  }
  /** Leaving a slide: its clips stop; rehearsing, its time is kept. */
  const leave = () => {
    if (pausedAt && timed) pause(false);
    clips?.leave(keep);
    player?.stop();
    if (!ended && player && slides[pos]) {
      if (timed) timings.set(slides[pos].i, (timings.get(slides[pos].i) ?? 0) + (performance.now() - shownAt) / 1000);
      recorder?.leave?.(slides[pos].i);
    }
    shownAt = performance.now();
  };
  /** Clips that play over slides have so many slides left. */
  const countKept = () => {
    for (const m of [...keep.children]) {
      const left = Number(m.dataset.left) - 1;
      if (left < 0 || m.paused) { m.pause?.(); m.remove(); } else m.dataset.left = String(left);
    }
  };

  /** A slide as it is shown: without its narration when the show has none. */
  const shown = (s) => (settings.noNarration && s.elements?.some((x) => x.media?.narration) ? { ...s, elements: s.elements.filter((x) => !x.media?.narration) } : s);
  const build = (entry) => {
    const div = document.createElement('div');
    div.className = 'show-slide';
    div.innerHTML = slideHtml(pres, shown(entry.s), size().w, { play: true, number: entry.i + 1, mediaControls: settings.mediaControls !== false });
    return div;
  };
  /** Elements that act when clicked show it, with their tip. */
  const wireTips = (el, slide) => {
    const visit = (list) => {
      for (const x of list ?? []) {
        const n = x.linkTip || x.link || x.hover || x.type === 'zoom' ? el.querySelector(`.sp-el[data-id="${CSS.escape(x.id ?? '')}"]`) : null;
        if (n) { n.classList.add('show-link'); if (x.linkTip) n.title = x.linkTip; }
        visit(x.children);
      }
    };
    visit(slide.elements);
  };

  const lastSlide = () => [...stage.querySelectorAll('.show-slide')].pop() ?? null;
  let turn = 0;
  const show = async (to, { animate = true, atEnd = false, from = null } = {}) => {
    clearTimeout(timer);
    busy?.skip();
    turn += 1;
    const mine = turn;
    const prevEl = ended ? null : lastSlide();
    const prevEntry = ended ? null : slides[pos];
    leave();
    if (ended) { stage.innerHTML = ''; tools.emptied(); }
    if (prevEntry && prevEl) seen.push(prevEntry.i);
    ended = false;
    pos = Math.max(0, Math.min(slides.length - 1, to));
    const entry = slides[pos];
    const box = size();
    stage.style.width = `${box.w}px`;
    stage.style.height = `${box.h}px`;
    const slide = shown(entry.s);
    const el = build(entry);
    stage.append(el);
    fitText(el);
    wireTips(el, slide);
    countKept();
    player = new SlidePlayer(el.querySelector('.sp-slide'), pres, slide, {
      still: Boolean(settings.noAnimation), theme: behind(pres, slide).theme,
      onSound: (s) => sounds.play(s), onMedia: (id, what) => clips?.act(id, what),
    });
    clips = wireMedia(el, slide, { track: trackNow, onMark: (id, name) => player?.trigger(id, name) });
    tools.slideShown();
    count.textContent = `${pos + 1} / ${slides.length}`;
    if (atEnd) player.toEnd();
    side?.draw();
    const tr = settle(entry.s.transition, entry.i);
    if (animate && tr?.sound) sounds.play(tr.sound);
    if (animate && from && prevEl) await zoomOver(el, from, box, pres.width, stagePlay);
    else if (animate && prevEl && tr && tr.type !== 'none') await transit({ stage, a: prevEl, b: el, tr, slideA: prevEntry.s, slideB: entry.s, box, ...stagePlay });
    if (turn !== mine || !root.isConnected) return;
    stage.querySelectorAll('.show-slide').forEach((s) => { if (s !== el) s.remove(); });
    tools.redraw();
    recorder?.slide?.(entry.i);
    shownAt = performance.now();
    if (!atEnd) { clips.start(); player.auto(); }
    side?.draw();
    scheduleAdvance();
  };

  const stagePlay = { hold: (x) => { busy = x; }, alive: () => root.isConnected };

  const scheduleAdvance = () => {
    const after = slides[pos].s.transition?.advanceAfter;
    if (!useTimings || !(after > 0)) return;
    const wait = (ms) => {
      timer = setTimeout(() => {
        if (player?.busy) { wait(100); return; }
        if (player && !player.done) { player.next(); side?.draw(); wait(100); return; }
        next();
      }, ms);
    };
    wait(after * 1000);
  };

  const next = (byClick = false) => {
    if (blank) { setBlank(null); return; }
    if (busy) { busy.skip(); return; }
    if (ended) { end(); return; }
    if (player?.next()) { side?.draw(); return; }
    if (byClick && slides[pos].s.transition?.advanceOnClick === false) return;
    // A zoom or a custom show that comes back.
    const call = calls[calls.length - 1];
    if (call && (slides[pos].s.id === call.until || (call.until === null && pos >= slides.length - 1))) { calls.pop(); slides = call.slides; show(call.pos, { atEnd: true }); return; }
    if (pos >= slides.length - 1) {
      // A looping show starts again (until Esc).
      if (loops) { show(0); return; }
      showEnd();
      return;
    }
    show(pos + 1);
  };

  /** Goes to a slide of the presentation by its index; one that is hidden or outside the show joins it. */
  const goTo = (i, opts = {}) => {
    if (!pres.slides[i]) return;
    let at = slides.findIndex((e) => e.i === i);
    if (at < 0) { slides.splice(pos + 1, 0, { s: pres.slides[i], i }); at = pos + 1; }
    show(at, opts);
  };
  /** Follows a link inside the presentation; false when it is not one. */
  const jump = (href) => {
    if (!href?.startsWith('#')) return false;
    if (href === '#next') { next(); return true; }
    if (href.startsWith('#macro=')) { document.dispatchEvent(new CustomEvent('show-macro', { detail: href.slice(7) })); return true; }
    if (href === '#prev') { prev(); return true; }
    if (href === '#first') { show(0); return true; }
    if (href === '#last') { show(slides.length - 1); return true; }
    if (href === '#back') { const i = seen.pop(); if (i !== undefined) { goTo(i); seen.pop(); } return true; }
    if (href === '#end') { end(); return true; }
    if (href.startsWith('#show=')) {
      const name = href.slice(6);
      if (!(pres.customShows ?? []).some((c) => c.name === name)) return true;
      calls.push({ slides, pos, until: null });
      slides = showSlides(pres, null, { custom: name });
      show(0);
      return true;
    }
    const id = /^#slide=(.+)$/.exec(href)?.[1];
    if (!id) return false;
    goTo(pres.slides.findIndex((s) => s.id === id));
    return true;
  };
  const follow = (href) => { if (jump(href)) return; if (openLink) openLink(href); else window.open(href, '_blank', 'noopener'); };

  /** A file on the slide was clicked: what to do with it is asked first; it never starts by itself. */
  async function askObject(el) {
    const name = el.file || el.name || t('slide.object');
    const can = onObject.opens?.(el);
    const answer = await openDialog({
      id: 'showObject', title: t('slide.object'), icon: 'slObject', width: 440,
      body: `<p class="dialog-note"><b>${escapeHtml(name)}</b></p><p class="dialog-note">${escapeHtml(t(can ? 'show.objectAsk' : 'show.objectSaveAsk'))}</p>`,
      buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'save', label: t('slide.saveObject'), icon: 'slObjectSave', primary: !can }, ...(can ? [{ id: 'open', label: t('slide.openObject'), icon: 'slObjectOpen', primary: true }] : [])],
      // (Over the full screen, where the page itself is not seen.)
      onMount: (box) => root.append(box.closest('.dialog-overlay') ?? box),
    });
    root.focus();
    if (answer === 'save') await onObject(el, 'save');
    if (answer === 'open') { end(); await onObject(el, 'open'); }
  }

  const prev = () => {
    if (blank) { setBlank(null); return; }
    if (ended) { show(pos, { animate: false, atEnd: true }); return; }
    if (pos > 0) show(pos - 1, { animate: false, atEnd: true });
  };

  const showEnd = () => {
    leave();
    ended = true;
    player = null;
    sounds.stop();
    keep.replaceChildren();
    stage.innerHTML = `<div class="show-end">${escapeHtml(t('slide.showEnded'))}</div>`;
    tools.emptied();
    tools.slideShown();
    count.textContent = '';
    side?.draw();
  };

  const setBlank = (color) => {
    blank = color;
    blankEl.style.display = color ? 'block' : 'none';
    blankEl.style.background = color ?? '';
    side?.draw();
  };

  // ───────────────────────── all slides, the keys

  const sheet = () => root.querySelector('.show-sheet');
  const closeSheet = () => { const s = sheet(); if (!s) return false; s.remove(); root.focus(); return true; };
  const openSheet = (html, cls) => {
    closeSheet();
    const s = document.createElement('div');
    s.className = `show-sheet ${cls}`;
    s.innerHTML = html;
    root.append(s);
    return s;
  };
  /** Every slide as a small picture: a click goes there. */
  function grid() {
    if (sheet()?.classList.contains('show-all')) { closeSheet(); return; }
    const w = 200;
    const s = openSheet(`<div class="show-all-grid">${pres.slides.map((x, i) => `<button type="button" class="show-all-item${slides[pos]?.i === i && !ended ? ' active' : ''}${x.hidden ? ' hidden-slide' : ''}" data-to="${i}" title="${escapeHtml(slideTitle(x) || String(i + 1))}"><span class="show-all-box" style="width:${w}px;height:${(w * pres.height) / pres.width}px">${slideHtml(pres, x, w, { number: i + 1 })}</span><span>${i + 1}</span></button>`).join('')}</div>`, 'show-all');
    fitText(s);
    s.addEventListener('click', (event) => {
      event.stopPropagation();
      const b = event.target.closest('[data-to]');
      closeSheet();
      if (b) { setBlank(null); goTo(Number(b.dataset.to), { animate: false }); }
    });
    s.querySelector('.active')?.scrollIntoView({ block: 'center' });
  }
  function help() {
    if (sheet()?.classList.contains('show-help')) { closeSheet(); return; }
    const s = openSheet(`<div class="show-help-box"><h3>${escapeHtml(t('show.keys'))}</h3>${KEYS.map(([k, label]) => `<kbd>${escapeHtml(k)}</kbd><span>${escapeHtml(t(label))}</span>`).join('')}</div>`, 'show-help');
    s.addEventListener('click', (event) => { event.stopPropagation(); closeSheet(); });
  }

  // A box or a form a macro shows over the slides takes its own keys and clicks.
  const inBox = (event) => Boolean(event.target.closest?.('.dialog-overlay, .vba-form, .macro-shield') ?? root.querySelector('.dialog-overlay'));

  const onKey = (event) => {
    if (inBox(event)) return;
    const k = event.key;
    event.preventDefault();
    event.stopPropagation();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return;
    if (kiosk) { if (k === 'Escape') end(); return; }
    if (sheet()) { closeSheet(); if (k === 'Escape' || k === 'F1' || k.toLowerCase() === 'g') return; }
    if (k === 'F1' || k === '?') { help(); return; }
    if (tools.key(event)) return;
    if (/^\d$/.test(k)) { typed += k; return; }
    if (k === 'Enter' && typed) { const n = Number(typed) - 1; typed = ''; goTo(n, { animate: false }); return; }
    typed = '';
    if (['ArrowRight', 'ArrowDown', ' ', 'Enter', 'PageDown', 'n', 'N'].includes(k)) next();
    else if (['ArrowLeft', 'ArrowUp', 'Backspace', 'PageUp', 'p', 'P'].includes(k)) prev();
    else if (k === 'Home') show(0, { animate: false });
    else if (k === 'End') show(slides.length - 1, { animate: false });
    else if (k === 'g' || k === 'G') grid();
    else if (k === 't' || k === 'T') { if (timed || presenter) pause(); }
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
    recorder?.end?.(timings);
    clearTimeout(timer);
    clearTimeout(pointerTimer);
    sounds.stop();
    side?.close();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('macro-slides', onSlides);
    document.removeEventListener('macro-show', onShow);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    tools.close();
    root.remove();
    if (tools.strokes.size && !timed) onInk?.(tools.strokes);
    onEnd?.(slides[pos]?.i ?? 0);
    resolveEnd(slides[pos]?.i ?? 0);
  };
  /** Draws the slide again (another size, a changed slide) with what was played played. */
  const again = async () => {
    const played = player?.at ?? 0;
    stage.innerHTML = '';
    tools.emptied();
    await show(pos, { animate: false });
    while (player && player.at < played && player.next(false)) { /* what was played already */ }
    player?.finish();
    side?.draw();
  };
  const onResize = () => { if (!ended) again(); };
  const onFullscreen = () => {
    if (document.fullscreenElement) root.dataset.wasFull = '1';
    else if (root.isConnected && root.dataset.wasFull) end();
  };

  /** A macro changed the presentation: the show goes on with it, at the same slide. */
  const onSlides = (event) => {
    const id = slides[pos]?.s.id;
    pres = event.detail;
    const at = pres.slides.findIndex((s) => s.id === id);
    if (!pres.slides.length) { end(); return; }
    slides = showSlides(pres, at < 0 ? null : at, { custom });
    const here = slides.findIndex(({ s }) => s.id === id);
    pos = Math.min(Math.max(0, here < 0 ? pos : here), slides.length - 1);
    if (ended) return;
    prepareShapes(pres).then(() => { if (root.isConnected) again(); });
  };
  /** A macro goes to a slide or ends the show. */
  const onShow = (event) => {
    if (event.detail?.end) { end(); return; }
    const s = pres.slides[event.detail?.slide];
    if (s) jump(`#slide=${s.id}`);
  };
  document.addEventListener('macro-slides', onSlides);
  document.addEventListener('macro-show', onShow);

  /** The slide's element a place on the page belongs to: the innermost one that `has` what is asked. */
  const elementAt = (target, has) => {
    for (let node = target.closest?.('.sp-el[data-id]'); node && stage.contains(node); node = node.parentElement?.closest('.sp-el[data-id]')) {
      let el = null;
      const find = (list) => { for (const x of list ?? []) { if (x.id === node.dataset.id) el = x; else find(x.children); } };
      find(slides[pos]?.s.elements);
      if (el && has(el)) return el;
    }
    return null;
  };
  const buttons = {
    prev: () => prev(), next: () => next(), end, grid, help, pause: () => pause(),
    repeat: () => { if (!slides[pos]) return; timings.delete(slides[pos].i); recorder?.again?.(slides[pos].i); player?.stop(); player = null; show(pos, { animate: false }); },
  };

  root.addEventListener('click', (event) => {
    if (inBox(event)) return;
    const b = event.target.closest('[data-show]');
    if (b) { b.blur(); buttons[b.dataset.show]?.(); return; }
    if (event.target.closest('.show-hud, .show-side')) return;
    if (blank) { setBlank(null); return; }
    if (tools.takesClick(event)) return;
    if (ended) { if (!kiosk) end(); return; }
    // An element whose click starts animations, or that links (an action button, a zoom).
    const starts = elementAt(event.target, (x) => player?.plan.clicks.has(x.id));
    const acts = elementAt(event.target, (x) => x.link || x.type === 'zoom' || x.clickSound);
    if (acts?.clickSound) sounds.play(acts.clickSound);
    if (clips?.click(event.target)) return;
    const link = event.target.closest('.sp-link');
    if (link) { event.preventDefault(); follow(link.dataset.link); return; }
    if (starts && player.trigger(starts.id)) return;
    if (acts?.type === 'zoom') {
      const i = pres.slides.findIndex((s) => s.id === acts.zoom);
      if (i < 0) return;
      if (acts.zoomBack) calls.push({ slides: [...slides], pos, until: acts.zoomEnd || acts.zoom });
      goTo(i, { from: acts });
      return;
    }
    if (acts?.link) { follow(acts.link); return; }
    const file = kiosk || !onObject ? null : elementAt(event.target, (x) => x.type === 'object' && x.src);
    if (file) { askObject(file); return; }
    if (acts?.clickSound || kiosk) return;
    next(true);
  });
  let over = null;
  root.addEventListener('pointerover', (event) => {
    const el = elementAt(event.target, (x) => x.hover);
    if (el === over) return;
    over = el;
    if (el && !ended && !busy) follow(el.hover);
  });
  let pointerTimer = 0;
  root.addEventListener('pointermove', () => { root.classList.add('pointer'); clearTimeout(pointerTimer); pointerTimer = setTimeout(() => root.classList.remove('pointer'), 2000); });
  root.addEventListener('contextmenu', (event) => { event.preventDefault(); if (kiosk) return; if (!closeSheet() && !tools.back()) prev(); });
  root.addEventListener('wheel', (event) => {
    if (event.target.closest('.show-notes, .show-sheet')) return;
    event.preventDefault();
    if (kiosk || tools.wheel(event)) return;
    if (event.deltaY > 0) next(); else prev();
  }, { passive: false });
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onFullscreen);
  root.focus();
  show(pos, { animate: false });
  return done;
}
