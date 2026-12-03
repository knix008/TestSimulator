// Tutorial: a guided tour that runs the real program, chapter by chapter (user rule 2026-12-03: the start
// screen's Tutorial explains in the program itself, not in a document — MyUMLMaker's src/ui/tutorial.js).
//
// It works on a presentation of its own (a new tab, closed at the end without asking and without touching
// the user's documents); the settings it changes (start-screen background) are put back when it ends.
// A card at the bottom right shows the step with previous / next, auto play, a chapter list and exit; the
// part of the window the step is about is outlined. Help › Tutorial Document still opens the written one.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { icon } from './uiIcons.js';
import { run } from './commands.js';
import { ui } from './ui.js';
import * as ops from './ops.js';
import { sessions } from '../core/sessions.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (sel) => document.querySelector(sel);

export const CHAPTERS = ['start', 'slides', 'insert', 'format', 'animate', 'show', 'help'];

/** `target`: what the step outlines; `run(a)` puts the program in the state the step is about; `dwell`: auto play (ms). */
export const STEPS = [
  // ── the start screen
  { id: 'welcome', chapter: 'start', target: '.sp-card-hero', run: (a) => a.home() },
  { id: 'getStarted', chapter: 'start', target: '.sp-card-start', run: (a) => a.home() },
  { id: 'templates', chapter: 'start', target: '.sp-card-templates', run: (a) => a.home() },
  { id: 'samples', chapter: 'start', target: '.sp-card-samples', run: (a) => a.home() },
  { id: 'background', chapter: 'start', target: '.sp-card-background', dwell: 7000, async run(a) {
    await a.home();
    for (const kind of ['aurora', 'waves', 'stage']) { settings.set('startBgKind', kind); await sleep(1200); }
  } },
  // ── slides
  { id: 'newDeck', chapter: 'slides', target: '#canvas-stage', run: (a) => a.deck() },
  { id: 'typeTitle', chapter: 'slides', target: '#canvas-stage', async run(a) { await a.deck(); a.select(a.title()); } },
  { id: 'slidesPanel', chapter: 'slides', target: '#left-panel', async run(a) { await a.deck(); if (store.doc.slides.length < 3) { run('newSlide'); await sleep(250); run('newSlide'); await sleep(250); } store.goto(store.doc.slides[0].id); } },
  { id: 'layout', chapter: 'slides', target: '#right-panel', async run(a) { await a.deck(); store.select([]); a.pane('slide'); } },
  { id: 'docTabs', chapter: 'slides', target: '#doc-tabs-bar', run: (a) => a.deck() },
  // ── insert
  { id: 'textBox', chapter: 'insert', target: '#canvas-stage', async run(a) { await a.deck(); a.select(a.ensure('tourText', () => { const e = ops.insertText(a.ko ? '여기에 글을 씁니다' : 'Type your text here'); store.change('tour', () => { const x = store.slide.elements.find((q) => q.id === e.id); Object.assign(x, a.free('text')); }); return e; })); } },
  { id: 'shapes', chapter: 'insert', target: '#canvas-stage', async run(a) { await a.deck(); a.select(a.ensure('tourShape', () => ops.insertShape('roundRect', a.free('shape')))); } },
  { id: 'imageLibrary', chapter: 'insert', target: '#imglib-section', run: (a) => a.deck() },
  { id: 'insertMenu', chapter: 'insert', target: '#menubar-insert', run: (a) => a.deck() },
  // ── format
  { id: 'formatBar', chapter: 'format', target: '#format-bar', dwell: 6000, async run(a) {
    await a.deck(); a.select(a.find('tourShape'));
    for (const c of ['bold', 'textTop', 'textMiddle']) { run(c); await sleep(700); }
  } },
  { id: 'taskPane', chapter: 'format', target: '#right-panel', async run(a) { await a.deck(); a.select(a.find('tourShape')); a.pane('format'); } },
  { id: 'contextMenu', chapter: 'format', target: '#canvas-stage', dwell: 6000, async run(a) {
    await a.deck(); const id = a.find('tourShape'); a.select(id);
    const el = q(`#canvas-slide-host [data-id="${CSS.escape(id || '')}"]`);
    // opened to the left of the shape, clear of the tutorial card at the bottom right
    if (el) { const r = el.getBoundingClientRect(); const { elementMenu } = await import('./menus.js'); window.ContextMenu?.show(Math.max(8, r.left - 240), Math.max(60, r.top - 260), elementMenu(store.slide.elements.find((x) => x.id === id))); }
  } },
  { id: 'design', chapter: 'format', target: '#right-panel', async run(a) { await a.deck(); store.select([]); a.pane('document'); } },
  // ── animation
  { id: 'animation', chapter: 'animate', target: '#right-panel', dwell: 6000, async run(a) {
    await a.deck(); const id = a.find('tourShape'); a.select(id); a.pane('animate');
    if (id && !store.slide.animations?.some((x) => x.target === id)) store.change(t('cmd.addAnim'), () => { store.slide.animations = [...(store.slide.animations || []), { id: `tour-${Date.now()}`, target: id, kind: 'entrance', effect: 'fly', start: 'click', duration: 0.8, delay: 0, repeat: 1, direction: 'down' }]; });
  } },
  { id: 'transition', chapter: 'animate', target: '#right-panel', async run(a) { await a.deck(); store.select([]); a.pane('slide'); } },
  // ── slide show
  { id: 'slideShow', chapter: 'show', target: '#toolbar .toolbar-btn.play', run: (a) => a.deck() },
  { id: 'presenter', chapter: 'show', target: '#toolbar .toolbar-btn.play', run: (a) => a.deck() },
  // ── menus and help
  { id: 'menus', chapter: 'help', target: '#menubar-menus', run: (a) => a.deck() },
  { id: 'advanced', chapter: 'help', target: '#menubar-advanced', run: (a) => a.deck() },
  { id: 'settings', chapter: 'help', target: '#tb-settings, #toolbar [data-cmd="settings"]', run: (a) => a.deck() },
  { id: 'help', chapter: 'help', target: '#menubar-help', run: (a) => a.deck() },
];

class Tour {
  constructor() {
    this.index = 0;
    this.active = false;
    this.busy = false;
    this.autoplay = false;
    this.timer = null;
    this.card = { right: 18, bottom: 34 };
    this.made = {};   // names → element ids of what the tour put on its slides
  }

  get layer() {
    let l = q('#tour-layer');
    if (!l) { l = document.createElement('div'); l.id = 'tour-layer'; document.body.appendChild(l); }
    return l;
  }

  state() { return { active: this.active, index: this.index, busy: this.busy, autoplay: this.autoplay, total: STEPS.length, id: STEPS[this.index]?.id }; }

  /** Everything a step's `run` uses. */
  helpers() {
    const tour = this;
    const a = {
      ko: getLang() !== 'en',
      async home() { window.ContextMenu?.hide?.(); if (!ui.homeOpen) await ui.showHome(true); await sleep(250); },
      /** The tour's own presentation (made once, in a new tab), shown. */
      async deck() {
        window.ContextMenu?.hide?.();
        let s = tour.session && sessions.list.includes(tour.session) ? tour.session : null;
        if (!s) {
          await run('new'); await sleep(500);
          s = sessions.active; tour.session = s; tour.made = {};
          const tid = store.slide?.elements.find((e) => e.placeholder === 'title' || e.placeholder === 'ctrTitle')?.id;
          const sid = store.slide?.elements.find((e) => e.placeholder === 'subtitle' || e.placeholder === 'body')?.id;
          store.change('tour', () => {
            for (const e of store.slide.elements) {
              if (e.id === tid) e.text.paragraphs[0].runs = [{ ...(e.text.paragraphs[0].runs[0] || {}), text: a.ko ? '나의 첫 프레젠테이션' : 'My First Presentation' }];   // (the placeholder's own size and font kept)
              if (e.id === sid) e.text.paragraphs[0].runs = [{ ...(e.text.paragraphs[0].runs[0] || {}), text: a.ko ? 'MySpeechMaster 둘러보기' : 'A tour of MySpeechMaster' }];
            }
          });
        } else if (!s.active) { const { selectTab } = await import('./docTabs.js'); await selectTab(s); await sleep(250); }
        if (ui.homeOpen) await ui.showHome(false);
        if (store.slide && store.doc.slides[0] && store.slide.id !== store.doc.slides[0].id && !tour.keepSlide) store.goto(store.doc.slides[0].id);
        await sleep(150);
      },
      title: () => store.slide?.elements.find((e) => e.placeholder === 'title' || e.placeholder === 'ctrTitle')?.id,
      /** An element the tour made (made once, found by name afterwards). */
      ensure(name, make) { const id = a.find(name); if (id) return id; const e = make(); tour.made[name] = e.id; return e.id; },
      find: (name) => (tour.made[name] && store.doc?.slides.some((s) => s.elements.some((e) => e.id === tour.made[name])) ? tour.made[name] : null),
      select(id) { if (id) store.select([id]); },
      /** A place on the slide clear of the title and subtitle (bottom left for the text box, bottom right for the shape). */
      free(kind) { const W = store.doc.size.w, H = store.doc.size.h; return kind === 'text' ? { x: Math.round(W * 0.06), y: Math.round(H * 0.78), w: Math.round(W * 0.4), h: Math.round(H * 0.1) } : { x: Math.round(W * 0.66), y: Math.round(H * 0.7), w: Math.round(W * 0.26), h: Math.round(H * 0.22) }; },
      pane(tab) { ui.showInspector?.(tab); },
    };
    return a;
  }

  async start({ autoplay = false, index = 0 } = {}) {
    if (this.active) { this.go(index); return; }
    this.active = true;
    this.autoplay = autoplay;
    this.saved = { startBgKind: settings.get('startBgKind') };   // what the steps change, put back at the end
    this.savedSession = sessions.active;
    this.savedHome = ui.homeOpen;
    document.body.classList.add('tour-on');
    this.layer.classList.add('active');
    this.keyHandler = (e) => { if (!this.active) return; if (e.key === 'Escape' && !document.querySelector('.dialog-overlay.visible, #context-menu[style*="block"]')) { e.preventDefault(); this.stop(); } };
    document.addEventListener('keydown', this.keyHandler, true);
    this.go(index);
  }

  async stop() {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.active = false;
    this.autoplay = false;
    window.ContextMenu?.hide?.();
    document.removeEventListener('keydown', this.keyHandler, true);
    this.layer.classList.remove('active');
    this.layer.innerHTML = '';
    document.body.classList.remove('tour-on');
    // the tour's presentation goes without a question; the user's documents are as they were
    const s = this.session;
    this.session = null;
    if (s && sessions.list.includes(s)) {
      s.patch?.({ dirty: false });
      if (s.active) store.dirty = false;
      const files = await import('../io/files.js');
      await files.closeTab(s);
    }
    for (const [k, v] of Object.entries(this.saved || {})) if (settings.get(k) !== v) settings.set(k, v);
    const back = this.savedSession && sessions.list.includes(this.savedSession) ? this.savedSession : null;
    if (back && !back.active) { const { selectTab } = await import('./docTabs.js'); await selectTab(back); }
    if (this.savedHome || !sessions.count) await ui.showHome(true);
    else if (back) await ui.showHome(false);
    const { toast } = await import('./dialogs.js');
    toast(t('tour.ended'), { kind: 'ok' });
  }

  next() { if (this.index < STEPS.length - 1) this.go(this.index + 1); else this.stop(); }
  prev() { if (this.index > 0) this.go(this.index - 1); }

  async go(index) {
    clearTimeout(this.timer);
    this.index = Math.max(0, Math.min(STEPS.length - 1, index));
    const step = STEPS[this.index];
    this.busy = true;
    this.draw(step);
    try { await step.run(this.helpers()); } catch (e) { console.error('tutorial step', step.id, e); }
    await sleep(350);
    if (!this.active || STEPS[this.index] !== step) return;
    this.busy = false;
    this.draw(step);
    if (this.autoplay) this.timer = setTimeout(() => { if (this.active && this.autoplay) this.next(); }, step.dwell ?? 4500);
  }

  /** The card and the outline of the step's target. */
  draw(step) {
    const layer = this.layer;
    const chapter = step.chapter;
    const inChapter = STEPS.filter((s) => s.chapter === chapter);
    const target = q(step.target);
    let outline = '';
    if (target && target.getClientRects().length) {
      const r = target.getBoundingClientRect();
      const M = 4, MIN = 12;
      const clamp = (v, max) => Math.min(Math.max(v, M), max - M);
      let left = clamp(r.left - 4, innerWidth), top = clamp(r.top - 4, innerHeight);
      const right = clamp(r.right + 4, innerWidth), bottom = clamp(r.bottom + 4, innerHeight);
      left = Math.min(left, right - MIN); top = Math.min(top, bottom - MIN);
      outline = `<div class="tour-outline" style="left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px"></div>`;
    }
    const last = this.index === STEPS.length - 1;
    const b = (act, ic, tip, extra = '') => `<button type="button" class="tour-ibtn" data-tour="${act}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}" ${extra}>${icon(ic)}</button>`;
    layer.innerHTML = `${outline}
      <div class="tour-card" role="dialog" aria-label="${escapeHtml(t('tour.title'))}" style="right:${this.card.right}px;bottom:${this.card.bottom}px">
        <div class="tour-head" data-tour-drag title="${escapeHtml(t('tour.drag'))}"><span class="tour-ico">${icon('lightbulb')}</span><b>${escapeHtml(t('tour.title'))}</b>
          <span class="tour-chapter">${escapeHtml(t(`tour.chapter.${chapter}`))} · ${inChapter.indexOf(step) + 1}/${inChapter.length}</span>
          <span class="tour-grow"></span>${b('stop', 'close', t('tour.stop'), 'data-close')}</div>
        <div class="tour-progress"><i style="width:${((this.index + 1) / STEPS.length) * 100}%"></i></div>
        <h3>${escapeHtml(t(`tour.${step.id}.title`))}</h3>
        <p>${escapeHtml(t(`tour.${step.id}.text`))}</p>
        <div class="tour-foot">
          <select data-tour-chapter title="${escapeHtml(t('tour.chapters'))}" aria-label="${escapeHtml(t('tour.chapters'))}">${CHAPTERS.map((id) => `<option value="${id}" ${id === chapter ? 'selected' : ''}>${escapeHtml(t(`tour.chapter.${id}`))}</option>`).join('')}</select>
          <span class="tour-count">${this.index + 1} / ${STEPS.length}${this.busy ? ' …' : ''}</span>
          <span class="tour-grow"></span>
          ${b('prev', 'chevronLeft', t('tour.prev'), this.index === 0 ? 'disabled' : '')}
          ${b('play', this.autoplay ? 'pause' : 'play', t(this.autoplay ? 'tour.pause' : 'tour.play'), this.autoplay ? 'data-on' : '')}
          <button type="button" class="tour-next" data-tour="next">${escapeHtml(t(last ? 'tour.done' : 'tour.next'))}${icon(last ? 'check' : 'chevronRight')}</button>
        </div>
      </div>`;
    layer.onclick = (e) => {
      const btn = e.target.closest('[data-tour]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.tour;
      if (act === 'next') this.next();
      else if (act === 'prev') this.prev();
      else if (act === 'stop') this.stop();
      else if (act === 'play') { this.autoplay = !this.autoplay; if (this.autoplay && !this.busy) this.next(); else this.draw(STEPS[this.index]); }
    };
    layer.onchange = (e) => { if (e.target.matches('[data-tour-chapter]')) this.go(STEPS.findIndex((s) => s.chapter === e.target.value)); };
    layer.onpointerdown = (e) => {
      if (!e.target.closest('[data-tour-drag]') || e.target.closest('button')) return;
      e.preventDefault();
      const card = layer.querySelector('.tour-card');
      const { right, bottom } = this.card;
      const x0 = e.clientX, y0 = e.clientY;
      const move = (ev) => { this.card = { right: Math.max(0, right - (ev.clientX - x0)), bottom: Math.max(0, bottom - (ev.clientY - y0)) }; card.style.right = `${this.card.right}px`; card.style.bottom = `${this.card.bottom}px`; };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
      addEventListener('pointermove', move); addEventListener('pointerup', up);
    };
    layer.onkeydown = (e) => e.stopPropagation();
  }
}

export const tour = new Tour();
export const startTour = (opts) => tour.start(opts);
