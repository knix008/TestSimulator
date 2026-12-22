// The slide show: the design's shown pages full screen, one at a time, with each page's transition
// and its elements' entrance animations. Keys: → ↓ Space PageDown Enter next; ← ↑ PageUp back;
// Home / End; a number then Enter goes to that page; N notes; P play on its own (each page's time);
// B black; W white; Esc ends. A click goes on, a click on the left third goes back; swipes too.
import { pageSvg } from './render.js';
import { pageDuration } from './exporter.js';
import { playTransition } from './transitions.js';

export class Presenter {
  constructor(design, { start = 0, autoplay = false, notes = false, loop = false, text = (k) => k, onEnd = () => {} } = {}) {
    this.design = design;
    this.pages = design.pages.map((p, i) => ({ p, i })).filter(({ p }) => !p.hidden);
    if (!this.pages.length) this.pages = design.pages.map((p, i) => ({ p, i }));
    this.index = Math.max(0, this.pages.findIndex(({ i }) => i >= start));
    this.autoplay = autoplay;
    this.loop = loop;
    this.text = text;
    this.onEnd = onEnd;
    this.typed = '';
    this.el = document.createElement('div');
    this.el.className = `presenter ${notes ? 'with-notes' : ''}`;
    this.el.tabIndex = 0;
    this.el.innerHTML = `<div class="present-stage"></div>
      <div class="present-notes" aria-live="polite"></div>
      <div class="present-bar"><span class="present-count"></span><span class="grow"></span>
        <button data-act="prev" aria-label="${text('present.prev')}" title="${text('present.prev')}">‹</button>
        <button data-act="play" aria-label="${text('present.play')}" title="${text('present.play')}">▶</button>
        <button data-act="next" aria-label="${text('present.next')}" title="${text('present.next')}">›</button>
        <button data-act="notes" aria-label="${text('present.notes')}" title="${text('present.notes')}">≡</button>
        <button data-act="end" aria-label="${text('present.end')}" title="${text('present.end')}">✕</button></div>
      <div class="present-progress"><i></i></div><div class="present-cover"></div>`;
    this.stage = this.el.querySelector('.present-stage');
    document.body.append(this.el);
    this.onKey = (e) => this.key(e);
    this.onResize = () => this.fit();
    addEventListener('keydown', this.onKey, true);
    addEventListener('resize', this.onResize);
    this.el.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act) { e.stopPropagation(); ({ prev: () => this.go(this.index - 1), next: () => this.go(this.index + 1), play: () => this.toggleAuto(), notes: () => this.el.classList.toggle('with-notes'), end: () => this.end() })[act](); this.fit(); return; }
      if (e.target.closest('.present-notes, video')) return;
      if (e.clientX < innerWidth / 3) this.go(this.index - 1); else this.go(this.index + 1);
    });
    let touch = null;
    this.el.addEventListener('touchstart', (e) => { touch = e.touches[0] ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
    this.el.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      if (!touch || !t) return;
      const dx = t.clientX - touch.x;
      if (Math.abs(dx) > 50) { e.preventDefault(); this.go(this.index + (dx < 0 ? 1 : -1)); }
      touch = null;
    });
    let hideTimer = 0;
    this.el.addEventListener('pointermove', () => { this.el.classList.add('show-bar'); clearTimeout(hideTimer); hideTimer = setTimeout(() => this.el.classList.remove('show-bar'), 2200); });
    this.el.requestFullscreen?.().catch(() => {});
    this.onFull = () => { if (!document.fullscreenElement && this.el.isConnected && this.wasFull) this.end(); if (document.fullscreenElement) this.wasFull = true; };
    document.addEventListener('fullscreenchange', this.onFull);
    this.el.focus();
    // The design's background sound plays through the whole show.
    if (design.audio?.src) {
      this.audio = new Audio(design.audio.src);
      this.audio.loop = design.audio.loop !== false;
      this.audio.volume = Math.max(0, Math.min(1, design.audio.volume ?? 0.8));
      this.audio.play().catch(() => {});
    }
    this.show(null);
  }

  /** The page's videos play over their pictures (where they are on the page, turned as they are). */
  mountMedia(slide, page) {
    const d = this.design;
    const videos = page.elements.filter((el) => el.type === 'video' && el.src && !el.hidden);
    if (!videos.length) return;
    const layer = document.createElement('div');
    layer.className = 'slide-media';
    for (const el of videos) {
      const v = document.createElement('video');
      v.src = el.src;
      if (el.poster) v.poster = el.poster;
      v.loop = el.loop !== false;
      v.muted = Boolean(el.muted);
      v.autoplay = el.autoplay !== false;
      v.controls = true;
      v.playsInline = true;
      const r = el.radius || 0;
      Object.assign(v.style, {
        left: `${(el.x / d.width) * 100}%`, top: `${(el.y / d.height) * 100}%`, width: `${(el.w / d.width) * 100}%`, height: `${(el.h / d.height) * 100}%`,
        transform: el.rot ? `rotate(${el.rot}deg)` : '', opacity: String(el.opacity ?? 1), borderRadius: r ? `${(r / el.w) * 100}% / ${(r / el.h) * 100}%` : '',
      });
      layer.append(v);
    }
    slide.append(layer);
  }

  /** The stage's size: the page as large as fits the screen (above the notes when they show). */
  fit() {
    const d = this.design;
    const notesH = this.el.classList.contains('with-notes') ? Math.min(220, innerHeight * 0.28) : 0;
    const k = Math.min(innerWidth / d.width, (innerHeight - notesH) / d.height);
    this.el.style.setProperty('--slide-w', `${Math.floor(d.width * k)}px`);
    this.el.style.setProperty('--slide-h', `${Math.floor(d.height * k)}px`);
    this.el.style.setProperty('--notes-h', `${notesH}px`);
  }

  /** Shows the current page, coming from page `from` (its transition plays). */
  show(from) {
    this.fit();
    const { p } = this.pages[this.index];
    const slide = document.createElement('div');
    slide.className = 'slide';
    slide.innerHTML = pageSvg(this.design, p, { animate: true, links: true, prefix: `s${this.index}_` });
    const svg = slide.firstElementChild;
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    const old = [...this.stage.children];
    const kind = from === null ? 'none' : p.transition || 'none';
    const back = from !== null && from > this.index;
    this.mountMedia(slide, p);
    // A page still leaving from the change before goes at once: only two pages are ever on the move.
    for (const o of old.slice(0, -1)) o.remove();
    const leaving = old.at(-1) ?? null;
    for (const a of leaving?.getAnimations() ?? []) a.finish();
    this.stage.append(slide);
    const box = this.stage.getBoundingClientRect();
    const played = playTransition(kind, slide, leaving, { w: box.width, h: box.height, dir: back ? -1 : 1 });
    this.stage.style.background = played?.back ?? '';
    const clean = () => {
      leaving?.remove();
      if (!slide.isConnected) return;
      for (const a of played?.animations ?? []) a.cancel();
      slide.style.transformOrigin = '';
    };
    this.moving = played?.ms ?? 0;
    if (played) setTimeout(clean, played.ms + 30); else clean();
    this.el.querySelector('.present-count').textContent = `${this.index + 1} / ${this.pages.length}`;
    const notes = this.el.querySelector('.present-notes');
    notes.textContent = p.notes || this.text('present.noNotes');
    notes.classList.toggle('empty', !p.notes);
    this.schedule();
  }

  schedule() {
    clearTimeout(this.timer);
    const bar = this.el.querySelector('.present-progress i');
    bar.style.transition = 'none';
    bar.style.width = '0';
    this.el.querySelector('[data-act="play"]').textContent = this.autoplay ? '❚❚' : '▶';
    if (!this.autoplay) return;
    const ms = pageDuration(this.pages[this.index].p) * 1000;
    requestAnimationFrame(() => { bar.style.transition = `width ${ms}ms linear`; bar.style.width = '100%'; });
    this.timer = setTimeout(() => {
      if (this.index < this.pages.length - 1) this.go(this.index + 1);
      else if (this.loop) this.go(0);
      else { this.autoplay = false; this.schedule(); }
    }, ms);
  }

  toggleAuto() { this.autoplay = !this.autoplay; this.schedule(); }

  go(i) {
    if (i >= this.pages.length) { if (this.loop) i = 0; else { this.end(); return; } }
    if (i < 0 || i === this.index) return;
    const from = this.index;
    this.index = i;
    this.cover(null);
    this.show(from);
  }

  cover(color) {
    const c = this.el.querySelector('.present-cover');
    if (!color || c.dataset.color === color) { c.dataset.color = ''; c.style.display = 'none'; return; }
    c.dataset.color = color;
    c.style.background = color;
    c.style.display = 'block';
  }

  key(e) {
    if (!this.el.isConnected) return;
    e.stopPropagation();
    const k = e.key;
    if (/^[0-9]$/.test(k)) { this.typed += k; e.preventDefault(); return; }
    if (k === 'Enter' && this.typed) { this.go(Number(this.typed) - 1); this.typed = ''; e.preventDefault(); return; }
    this.typed = '';
    const act = {
      ArrowRight: () => this.go(this.index + 1), ArrowDown: () => this.go(this.index + 1), PageDown: () => this.go(this.index + 1), ' ': () => this.go(this.index + 1), Enter: () => this.go(this.index + 1),
      ArrowLeft: () => this.go(this.index - 1), ArrowUp: () => this.go(this.index - 1), PageUp: () => this.go(this.index - 1), Backspace: () => this.go(this.index - 1),
      Home: () => this.go(0), End: () => this.go(this.pages.length - 1),
      Escape: () => this.end(),
      n: () => { this.el.classList.toggle('with-notes'); this.fit(); }, N: () => { this.el.classList.toggle('with-notes'); this.fit(); },
      p: () => this.toggleAuto(), P: () => this.toggleAuto(),
      b: () => this.cover('#000'), B: () => this.cover('#000'), '.': () => this.cover('#000'),
      w: () => this.cover('#fff'), W: () => this.cover('#fff'), ',': () => this.cover('#fff'),
    }[k];
    if (act) { e.preventDefault(); act(); }
  }

  end() {
    if (!this.el.isConnected) return;
    clearTimeout(this.timer);
    this.audio?.pause();
    for (const v of this.el.querySelectorAll('video')) v.pause();
    removeEventListener('keydown', this.onKey, true);
    removeEventListener('resize', this.onResize);
    document.removeEventListener('fullscreenchange', this.onFull);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    this.el.remove();
    this.onEnd(this.pages[this.index]?.i ?? 0);
  }
}
