// Slides: a note shown full screen, one slide per part between "---" lines (front matter aside).
// Arrow keys, Space, Page Up / Down and clicks move; Home / End jump; Esc ends.
import { splitFrontmatter } from '../domain/frontmatter.js';
import { escapeHtml } from '../domain/markdown.js';
import { hydrateMedia, renderNote } from './render.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

/** The slides of a note: its body cut at lines of only "---" (outside code blocks). */
export function splitSlides(text) {
  const { body } = splitFrontmatter(text);
  const slides = [];
  let current = [];
  let fence = null;
  for (const line of body.split('\n')) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1];
    if (!fence && /^-{3,}\s*$/.test(line)) { slides.push(current.join('\n')); current = []; continue; }
    current.push(line);
  }
  slides.push(current.join('\n'));
  return slides.filter((s) => s.trim());
}

export class Slides {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.active = false;
    this.index = 0;
    this.slides = [];
    this.path = null;
  }

  async start(path, text) {
    this.path = path;
    this.slides = splitSlides(text);
    if (!this.slides.length) this.slides = [text];
    this.index = 0;
    this.active = true;
    this.host.hidden = false;
    this.host.classList.add('slides');
    this.render();
    // Not awaited: without a user gesture (or headless) the promise may never settle; the overlay
    // covers the window either way.
    // Escape in full screen never reaches the page: the browser takes it to leave full screen. Leaving full
    // screen (by Escape or otherwise) therefore ends the slides too.
    const onFull = () => { if (!document.fullscreenElement) { document.removeEventListener('fullscreenchange', onFull); this.stop(); } };
    document.documentElement.requestFullscreen?.()?.then?.(() => document.addEventListener('fullscreenchange', onFull), () => {});
  }

  render() {
    const session = this.app.session;
    const n = this.slides.length;
    this.host.innerHTML = `<div class="slide-stage"><div class="slide markdown-body">${renderNote(session, this.path, this.slides[this.index], { depth: 1 }).html}</div></div>
      <div class="slide-bar">
        <button class="icon-button" data-slide="prev" title="${escapeHtml(t('slides.prev'))}" aria-label="${escapeHtml(t('slides.prev'))}" ${this.index === 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button>
        <span class="slide-count">${this.index + 1} / ${n}</span>
        <button class="icon-button" data-slide="next" title="${escapeHtml(t('slides.next'))}" aria-label="${escapeHtml(t('slides.next'))}" ${this.index >= n - 1 ? 'disabled' : ''}>${icon('chevronRight')}</button>
        <button class="icon-button" data-slide="exit" title="${escapeHtml(t('slides.exit'))}" aria-label="${escapeHtml(t('slides.exit'))}">${icon('close')}</button>
      </div>
      <div class="slide-progress" style="width:${((this.index + 1) / n) * 100}%"></div>`;
    hydrateMedia(session, this.host);
  }

  go(index) {
    const next = Math.max(0, Math.min(this.slides.length - 1, index));
    if (next === this.index) return;
    this.index = next;
    this.render();
  }

  step(direction) { this.go(this.index + direction); }

  async stop() {
    if (!this.active) return;
    this.active = false;
    this.host.hidden = true;
    this.host.classList.remove('slides');
    this.host.innerHTML = '';
    if (document.fullscreenElement) await document.exitFullscreen?.().catch(() => {});
  }

  /** Keys while the slides show (true: handled). */
  onKey(event) {
    if (!this.active) return false;
    const key = event.key;
    event.preventDefault();
    if (key === 'Escape') this.stop();
    else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(key)) this.step(1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(key)) this.step(-1);
    else if (key === 'Home') this.go(0);
    else if (key === 'End') this.go(this.slides.length - 1);
    return true;
  }

  onClick(event) {
    if (!this.active) return false;
    const button = event.target.closest('[data-slide]');
    if (button) {
      const what = button.dataset.slide;
      if (what === 'exit') this.stop(); else this.step(what === 'next' ? 1 : -1);
      return true;
    }
    if (!event.target.closest('a, button, input')) this.step(1);
    return true;
  }
}
