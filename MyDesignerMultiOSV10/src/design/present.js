// The slide show: the design's shown pages full screen, one at a time, with each page's transition
// and its elements' entrance animations. Keys: → ↓ Space PageDown Enter next; ← ↑ PageUp back;
// Home / End; a number then Enter goes to that page; N notes; P play on its own (each page's time);
// B black; W white; Esc ends. A click goes on, a click on the left third goes back; swipes too.
import { pageSvg } from './render.js';
import { pageDuration } from './exporter.js';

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
      if (e.target.closest('.present-notes')) return;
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
    this.show(null);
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
    slide.classList.add(`in-${kind}`);
    if (back) slide.classList.add('back');
    for (const o of old) { o.classList.add(`out-${kind}`); if (back) o.classList.add('back'); }
    this.stage.append(slide);
    const clean = () => { for (const o of old) o.remove(); };
    if (kind === 'none') clean(); else setTimeout(clean, 700);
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
    removeEventListener('keydown', this.onKey, true);
    removeEventListener('resize', this.onResize);
    document.removeEventListener('fullscreenchange', this.onFull);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    this.el.remove();
    this.onEnd(this.pages[this.index]?.i ?? 0);
  }
}
