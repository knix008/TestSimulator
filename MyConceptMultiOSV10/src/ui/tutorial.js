// The tutorial: a guided tour over the real app. Each step lights up one part of the window (the rest
// is dimmed), explains it in a bubble, and may do something first (make the practice page, add a
// database …) so the user sees the result. ← → or the buttons move between steps; Esc ends it.
import { createBlock } from '../domain/blocks.js';
import { markdownInline } from '../domain/richtext.js';
import { icon } from '../icons.js';
import { createInlineDatabase } from './dbview.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Steps: target (CSS selector, optional), the text keys (tutorial.<id>.title / .text), and what to do first. */
export const STEPS = [
  { id: 'welcome' },
  { id: 'menubar', target: '#menubar' },
  { id: 'toolbar', target: '#toolbar .toolbar-left' },
  { id: 'sidebar', target: '#sidebar' },
  { id: 'newPage', target: '#sidebar .sb-new', before: (app, tour) => tour.practicePage() },
  { id: 'title', target: '.editor-root .page-title' },
  { id: 'blocks', target: '.editor-root .page-blocks', before: (app, tour) => tour.fillPractice() },
  { id: 'slash', target: '.editor-root .page-blocks .block:last-child' },
  { id: 'handle', target: '.editor-root .page-blocks .block:first-child', before: () => document.querySelector('.editor-root .page-blocks .block')?.classList.add('hover') },
  { id: 'insert', target: '#toolbar [data-command="insert:text"]' },
  { id: 'format', target: '#toolbar [data-command="bold"]' },
  { id: 'database', target: '.editor-root .db-host', before: (app, tour) => tour.addDatabase() },
  { id: 'views', target: '.editor-root .db-host' },
  { id: 'topbar', target: '#topbar' },
  { id: 'right', target: '#right-panel', before: (app) => app.run('outline') },
  { id: 'search', target: '#toolbar [data-command="search"]' },
  { id: 'templates', target: '#toolbar [data-command="templates"]' },
  { id: 'theme', target: '#toolbar .toolbar-right' },
  { id: 'status', target: '#statusbar' },
  { id: 'done' },
];

export class Tutorial {
  constructor(app, layer, { onDone = () => {} } = {}) {
    this.app = app;
    this.layer = layer;
    this.onDone = onDone;
    this.index = 0;
    this.active = false;
    this.onKey = (e) => this.key(e);
    this.onResize = () => this.place();
  }

  start(index = 0) {
    this.active = true;
    this.index = index;
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onResize);
    this.show();
  }

  stop(done = false) {
    if (!this.active) return;
    this.active = false;
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onResize);
    this.layer.innerHTML = '';
    this.layer.classList.remove('active');
    if (done) this.onDone();
  }

  key(e) {
    if (!this.active) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.stop(); }
    else if (e.key === 'ArrowRight' || (e.key === 'Enter' && !e.target.closest?.('[contenteditable="true"], input, textarea'))) { e.preventDefault(); e.stopPropagation(); this.next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); this.prev(); }
  }

  next() { if (this.index >= STEPS.length - 1) { this.stop(true); return; } this.index++; this.show(); }
  prev() { if (this.index > 0) { this.index--; this.show(); } }

  async show() {
    const step = STEPS[this.index];
    try { await step.before?.(this.app, this); } catch (error) { console.warn('tutorial step', error); }
    // Let the app draw what the step did.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const t = this.app.t;
    const last = this.index === STEPS.length - 1;
    this.layer.classList.add('active');
    this.layer.innerHTML = `<div class="tour-spot"></div>
      <div class="tour-bubble" role="dialog" aria-labelledby="tour-title">
        <div class="tour-head">${icon('tutorial')}<b id="tour-title">${esc(t(`tutorial.${step.id}.title`))}</b><span class="grow"></span><span class="tour-count">${this.index + 1} / ${STEPS.length}</span><button class="icon-button tour-close x-close" data-tour="close" title="${esc(t('tutorial.close'))}">${icon('close')}</button></div>
        <div class="tour-text">${markdownInline(t(`tutorial.${step.id}.text`)).replace(/<br>/g, '<br>')}</div>
        <div class="tour-progress"><i style="width:${((this.index + 1) / STEPS.length) * 100}%"></i></div>
        <div class="tour-foot"><button class="button" data-tour="prev" ${this.index ? '' : 'disabled'}>${icon('chevronLeft')}<span>${esc(t('tutorial.prev'))}</span></button><span class="grow"></span>
          <button class="button primary" data-tour="next">${icon(last ? 'check' : 'chevronRight')}<span>${esc(t(last ? 'tutorial.finish' : 'tutorial.next'))}</span></button></div>
      </div>`;
    this.layer.querySelector('[data-tour="next"]').addEventListener('click', () => this.next());
    this.layer.querySelector('[data-tour="prev"]').addEventListener('click', () => this.prev());
    this.layer.querySelector('[data-tour="close"]').addEventListener('click', () => this.stop());
    this.place();
    this.layer.querySelector('[data-tour="next"]').focus();
  }

  /** Puts the light on the step's target and the bubble beside it. */
  place() {
    if (!this.active) return;
    const step = STEPS[this.index];
    const spot = this.layer.querySelector('.tour-spot');
    const bubble = this.layer.querySelector('.tour-bubble');
    if (!spot || !bubble) return;
    const target = step.target ? document.querySelector(step.target) : null;
    if (target) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = target?.getBoundingClientRect();
    const zoom = parseFloat(document.querySelector('#app')?.style.zoom || '1') || 1;
    if (!r || (!r.width && !r.height)) {
      Object.assign(spot.style, { left: '50%', top: '40%', width: '0px', height: '0px' });
      Object.assign(bubble.style, { left: `${Math.max(16, (innerWidth - bubble.offsetWidth) / 2)}px`, top: `${Math.max(16, innerHeight * 0.3)}px` });
      return;
    }
    const pad = 6;
    const box = { left: r.left * zoom - pad, top: r.top * zoom - pad, width: r.width * zoom + pad * 2, height: r.height * zoom + pad * 2 };
    Object.assign(spot.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    const w = bubble.offsetWidth;
    const h = bubble.offsetHeight;
    let x = box.left + box.width + 14;
    let y = box.top;
    if (x + w > innerWidth - 12) x = box.left - w - 14;
    if (x < 12) { x = Math.min(Math.max(12, box.left), innerWidth - w - 12); y = box.top + box.height + 14; if (y + h > innerHeight - 12) y = box.top - h - 14; }
    y = Math.max(12, Math.min(y, innerHeight - h - 12));
    Object.assign(bubble.style, { left: `${x}px`, top: `${y}px` });
  }

  // ───────────────────────── what the steps do

  practicePage() {
    const app = this.app;
    const ws = app.ws;
    if (!this.pageId || !ws.page(this.pageId) || ws.isDeleted(this.pageId)) {
      const page = ws.createPage({ title: app.t('tutorial.pageTitle'), icon: '🎓', parent: { type: 'workspace', section: 'private' } });
      this.pageId = page.id;
    }
    app.openPage(this.pageId);
  }

  fillPractice() {
    const app = this.app;
    this.practicePage();
    const page = app.ws.page(this.pageId);
    if (page.blocks.some((b) => b.type === 'h2')) return;
    const t = app.t;
    app.ws.editBlocks(this.pageId, 'op.addBlock', (p) => {
      p.blocks.push(
        createBlock('h2', markdownInline(t('tutorial.sample.heading'))),
        createBlock('text', markdownInline(t('tutorial.sample.text'))),
        createBlock('todo', markdownInline(t('tutorial.sample.todo1')), { checked: true }),
        createBlock('todo', markdownInline(t('tutorial.sample.todo2'))),
        createBlock('callout', markdownInline(t('tutorial.sample.callout')), { icon: '💡', color: 'yellow_bg' }),
        createBlock('text'),
      );
    });
  }

  addDatabase() {
    const app = this.app;
    this.fillPractice();
    const page = app.ws.page(this.pageId);
    if (page.blocks.some((b) => b.type === 'database')) return;
    const last = page.blocks.at(-1);
    const db = createInlineDatabase(app, this.pageId, last?.id ?? null, 'board');
    if (db?.id) app.ws.updatePage(db.id, { title: app.t('tutorial.sample.dbTitle') }, { label: 'op.rename' });
  }
}
