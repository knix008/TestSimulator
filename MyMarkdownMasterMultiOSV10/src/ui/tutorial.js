// Tutorial: a guided tour that runs the real app, chapter by chapter — the start page, the vault (files,
// linked notes, the four views, split panes), finding (search, quick switcher, command palette, graph,
// backlinks), writing (properties, daily notes, templates, focus tools, AI) and export / settings. It opens
// the "Guide" sample vault of its own; the vault the user had open is reopened at the end, and the
// settings it changes are restored. While it runs, popups open inside the main window (so a screen
// recording shows them). A card at the bottom right shows the step with previous / next, auto play, a
// chapter list and exit; the part of the window the step is about is outlined.
import { escapeHtml, pointerDrag } from './dom.js';
import { icon } from '../icons.js';
import { getLanguage, t } from '../i18n.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const q = (selector) => document.querySelector(selector);
async function until(test, timeout = 6000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    try { if (await test()) return true; } catch { /* not yet */ }
    await sleep(60);
  }
  return false;
}
const ko = () => getLanguage() !== 'en';

export const CHAPTERS = ['start', 'vault', 'find', 'write', 'share'];

const note = (a, name) => a.app.openFile(name, { focus: false });
const mode = (m) => () => q('.ws-leaf.is-active .note-view')?.querySelector(`[data-note-mode="${m}"]`)?.click();

/**
 * Steps. `target`: what the step outlines (selector); `run(a)` puts the app in
 * the state the step shows; `dwell`: how long auto play stays (ms).
 */
export const STEPS = [
  // ── start
  { id: 'welcome', chapter: 'start', target: '.start-hero', run: (a) => a.start() },
  { id: 'actions', chapter: 'start', target: '.start-card.actions', run: (a) => a.start() },
  { id: 'samples', chapter: 'start', target: '.start-card.templates', run: (a) => a.start() },
  { id: 'background', chapter: 'start', target: '.start-card.background', run: (a) => a.start() },
  // ── the vault
  { id: 'files', chapter: 'vault', target: '#left-panel', dwell: 6000, run: async (a) => { await a.project(); a.app.setLeftTab('files'); } },
  { id: 'live', chapter: 'vault', target: '.ws-leaf.is-active .note-view', dwell: 6000, run: async (a) => { await a.project(); await note(a, a.start_note()); mode('live')(); } },
  { id: 'links', chapter: 'vault', target: '.ws-leaf.is-active .note-view', run: async (a) => { await a.project(); await note(a, a.link_note()); mode('live')(); } },
  { id: 'reading', chapter: 'vault', target: '.ws-leaf.is-active .note-view', run: async (a) => { await a.project(); await note(a, a.format_note()); mode('reading')(); } },
  { id: 'split', chapter: 'vault', target: '.ws-leaf.is-active .note-body', dwell: 6000, run: async (a) => { await a.project(); await note(a, a.format_note()); mode('split')(); } },
  { id: 'panes', chapter: 'vault', target: '#workspace', run: async (a) => { await a.project(); await note(a, a.start_note()); if (document.querySelectorAll('.ws-leaf').length < 2) a.app.run('splitRight'); } },
  // ── finding
  { id: 'search', chapter: 'find', target: '#left-panel', run: async (a) => { await a.project(); a.app.searchFor('tag:#' + (a.ko() ? '안내' : 'guide')); } },
  { id: 'backlinks', chapter: 'find', target: '#right-panel', run: async (a) => { await a.project(); await note(a, a.start_note()); a.app.setRightTab('backlinks'); } },
  { id: 'outline', chapter: 'find', target: '#right-panel', run: async (a) => { await a.project(); await note(a, a.format_note()); a.app.setRightTab('outline'); } },
  { id: 'graph', chapter: 'find', target: '#workspace', dwell: 6000, run: async (a) => { await a.project(); a.app.run('graphView'); } },
  { id: 'palette', chapter: 'find', target: '#toolbar [data-command="commandPalette"]', run: (a) => a.project() },
  // ── writing
  { id: 'properties', chapter: 'write', target: '.ws-leaf.is-active .note-properties', run: async (a) => { await a.project(); await note(a, a.format_note()); mode('live')(); } },
  { id: 'daily', chapter: 'write', target: '#toolbar [data-command="dailyNote"]', run: (a) => a.project() },
  { id: 'writingTools', chapter: 'write', target: '#toolbar [data-group="6"]', run: async (a) => { await a.project(); a.app.setRightTab('stats'); } },
  { id: 'canvas', chapter: 'write', target: '#workspace', run: async (a) => { await a.project(); await note(a, a.canvas_note()); } },
  { id: 'ai', chapter: 'write', target: '#right-panel', run: async (a) => { await a.project(); a.app.setRightTab('ai'); } },
  // ── export and settings
  { id: 'export', chapter: 'share', target: '#toolbar [data-command="exportMenu"]', run: (a) => a.project() },
  { id: 'status', chapter: 'share', target: '#statusbar', run: (a) => a.project() },
  { id: 'theme', chapter: 'share', target: '[data-command="theme"]', run: (a) => a.project() },
  { id: 'settings', chapter: 'share', target: '.web-popup-settings', async run(a) { await a.closeMenus(); await a.project(); a.popup(() => a.app.popups.open('settings', { tab: 'editor' }), 'settings'); } },
  { id: 'finish', chapter: 'share', target: '[data-command="tutorial"]', async run(a) { await a.closeMenus(); await a.project(); } },
];

export class Tutorial {
  constructor(app, layer) {
    this.app = app;
    this.layer = layer;
    this.index = 0;
    this.active = false;
    this.busy = false;
    this.autoplay = false;
    this.timer = null;
    this.card = { right: 18, bottom: 34 };
  }

  state() {
    return { active: this.active, index: this.index, busy: this.busy, autoplay: this.autoplay, total: STEPS.length, id: STEPS[this.index]?.id };
  }

  /** Everything a step's `run` uses. */
  helpers() {
    const app = this.app;
    const tutorial = this;
    return {
      app,
      async start() { await tutorial.closeAll(); app.showStartPage(true); await sleep(250); },
      /** The tour's own vault: the "Guide" sample, made fresh in the app's data (the user's vault is reopened at the end). */
      async project() {
        await tutorial.closeAll();
        const current = app.takeDoc();
        if (!tutorial.doc || !current || current.path !== tutorial.doc.path) {
          await app.openTemplate('guide');
          tutorial.doc = app.takeDoc();
        }
        if (app.state.showStart) app.showStartPage(false);
        await sleep(200);
      },
      start_note: () => (ko() ? '시작하기.md' : 'Welcome.md'),
      link_note: () => (ko() ? '링크와 백링크.md' : 'Links and backlinks.md'),
      format_note: () => (ko() ? '서식 모음.md' : 'Formatting.md'),
      canvas_note: () => (ko() ? '아이디어 보드.canvas' : 'Idea board.canvas'),
      popup(open, kind) { Promise.resolve(open()).catch(() => {}); return until(() => q(`.web-popup-${kind}`) && getComputedStyle(q(`.web-popup-${kind}`)).visibility !== 'hidden'); },
      closeMenus: () => tutorial.closeAll(),
      ko,
    };
  }

  stopPresentation() {}

  async closeAll() {
    await this.app.popups.closeAll();
    for (const el of document.querySelectorAll('.web-popup')) el.remove();
    for (const el of document.querySelectorAll('.web-popup-shield')) el.remove();
    this.app.popups.frames.clear();
  }

  async start({ autoplay = false, index = 0 } = {}) {
    if (this.active) { this.go(index); return; }
    this.active = true;
    this.autoplay = autoplay;
    // Remember what the tour changes, to put it back at the end.
    this.saved = { ...this.app.settings() };
    this.savedDoc = this.app.takeDoc();
    this.savedStart = this.app.state.showStart;
    this.doc = null;
    this.app.popups.inline = true;
    await this.closeAll();
    this.layer.classList.add('active');
    this.go(index);
  }

  async stop() {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.active = false;
    this.autoplay = false;
    await this.closeAll();
    this.app.popups.inline = false;
    this.layer.classList.remove('active');
    this.layer.innerHTML = '';
    this.app.closeDocFrames?.();
    this.app.setTool?.('select');
    const restore = { ...this.saved, tutorialDone: true, tutorialOffered: true };
    this.app.updateSettings(restore);
    await this.app.putDoc(this.savedDoc ?? null);
    this.doc = null;
    if (!this.savedDoc || this.savedStart) this.app.showStartPage(true);
    this.app.notify('success', t('tutorial.ended'));
  }

  next() { if (this.index < STEPS.length - 1) this.go(this.index + 1); else this.stop(); }
  prev() { if (this.index > 0) this.go(this.index - 1); }

  async go(index) {
    clearTimeout(this.timer);
    this.index = Math.max(0, Math.min(STEPS.length - 1, index));
    const step = STEPS[this.index];
    this.busy = true;
    this.draw(step);
    try {
      await step.run(this.helpers());
    } catch (error) {
      console.error('tutorial step', step.id, error);
    }
    await sleep(350);
    if (!this.active || STEPS[this.index] !== step) return;
    this.busy = false;
    this.draw(step);
    if (this.autoplay) {
      this.timer = setTimeout(() => {
        if (!this.active || !this.autoplay) return;
        if (this.index < STEPS.length - 1) this.next();
      }, step.dwell ?? 4200);
    }
  }

  /** The card and the outline of the step's target. */
  draw(step) {
    const chapter = step.chapter;
    const chapterSteps = STEPS.filter((s) => s.chapter === chapter);
    const target = q(step.target);
    let outline = '';
    if (target) {
      // 4 px around the target, but always inside the window: a target at an edge (the workspace, a side
      // panel, the start page) would otherwise have part of the outline outside it.
      const r = target.getBoundingClientRect();
      // Every edge is clamped, so a target scrolled out of a narrow window still gets a small outline at the edge.
      const M = 4; const MIN = 12;
      const clamp = (value, max) => Math.min(Math.max(value, M), max - M);
      let left = clamp(r.left - 4, window.innerWidth); let top = clamp(r.top - 4, window.innerHeight);
      const right = clamp(r.right + 4, window.innerWidth); const bottom = clamp(r.bottom + 4, window.innerHeight);
      left = Math.min(left, right - MIN); top = Math.min(top, bottom - MIN);
      outline = `<div class="tour-outline" style="left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px"></div>`;
    }
    this.layer.innerHTML = `${outline}
      <div class="tour-card" role="dialog" aria-label="${escapeHtml(t('tutorial.title'))}" style="right:${this.card.right}px;bottom:${this.card.bottom}px">
        <div class="tour-head" data-tour-drag title="${escapeHtml(t('tutorial.drag'))}">${icon('tutorial')}<b>${escapeHtml(t('tutorial.title'))}</b>
          <span class="tour-chapter">${escapeHtml(t(`tutorial.chapter.${chapter}`))} · ${chapterSteps.indexOf(step) + 1}/${chapterSteps.length}</span>
          <span class="grow"></span>
          <button class="icon-button" data-tour="stop" title="${escapeHtml(t('tutorial.stop'))}" aria-label="${escapeHtml(t('tutorial.stop'))}">${icon('close')}</button></div>
        <div class="tour-progress"><i style="width:${((this.index + 1) / STEPS.length) * 100}%"></i></div>
        <h3>${escapeHtml(t(`tutorial.${step.id}.title`))}</h3>
        <p>${escapeHtml(t(`tutorial.${step.id}.text`))}</p>
        <div class="tour-foot">
          <select data-icon="tutorial" data-tour-chapter title="${escapeHtml(t('tutorial.chapters'))}" aria-label="${escapeHtml(t('tutorial.chapters'))}">${CHAPTERS.map((id) => `<option value="${id}" ${id === chapter ? 'selected' : ''}>${escapeHtml(t(`tutorial.chapter.${id}`))}</option>`).join('')}</select>
          <span class="tour-count">${this.index + 1} / ${STEPS.length}${this.busy ? ' …' : ''}</span>
          <span class="grow"></span>
          <button class="icon-button" data-tour="prev" title="${escapeHtml(t('tutorial.prev'))}" aria-label="${escapeHtml(t('tutorial.prev'))}" ${this.index === 0 ? 'disabled' : ''}>${icon('stepBack')}</button>
          <button class="icon-button ${this.autoplay ? 'active' : ''}" data-tour="play" title="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}" aria-label="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}">${icon(this.autoplay ? 'pause' : 'play')}</button>
          <button class="button primary small" data-tour="next" title="${escapeHtml(t(this.index === STEPS.length - 1 ? 'tutorial.done' : 'tutorial.next'))}">${escapeHtml(t(this.index === STEPS.length - 1 ? 'tutorial.done' : 'tutorial.next'))}${icon('stepForward')}</button>
        </div>
      </div>`;
    this.layer.onclick = (event) => {
      const button = event.target.closest('[data-tour]');
      if (!button || button.disabled) return;
      const actionName = button.dataset.tour;
      if (actionName === 'next') this.next();
      else if (actionName === 'prev') this.prev();
      else if (actionName === 'stop') this.stop();
      else if (actionName === 'play') { this.autoplay = !this.autoplay; if (this.autoplay && !this.busy) this.next(); else this.draw(STEPS[this.index]); }
    };
    this.layer.onchange = (event) => {
      if (event.target.matches('[data-tour-chapter]')) this.go(STEPS.findIndex((s) => s.chapter === event.target.value));
    };
    this.layer.onpointerdown = (event) => {
      if (!event.target.closest('[data-tour-drag]') || event.target.closest('button')) return;
      const { right, bottom } = this.card;
      const card = this.layer.querySelector('.tour-card');
      pointerDrag(event, {
        move: (dx, dy) => { this.card = { right: Math.max(0, right - dx), bottom: Math.max(0, bottom - dy) }; card.style.right = `${this.card.right}px`; card.style.bottom = `${this.card.bottom}px`; },
      });
    };
  }
}

