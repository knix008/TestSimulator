// Tutorial: a guided tour that runs the real app, chapter by chapter — the start page, the editor (syntax and
// symbol colours, column mode, multiple carets), the code browser (symbol window, jump to definition, references,
// relation window, context window), find and replace (in files too), text tools, compare, macros and settings. It
// opens the sample project; the tabs the user had are kept, the tour's tabs are closed at the end. While it runs,
// popups open inside the main window (so a screen recording shows them). A card at the bottom right shows the step
// with previous / next, auto play, a chapter list and exit; the part of the window the step is about is outlined.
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

export const CHAPTERS = ['start', 'editor', 'browse', 'search', 'tools', 'finish'];

/** The tour's sample in a tab of its own (opened fresh when missing), made active. */
const sample = async (a, id) => {
  const tab = await a.app.openSample(id);
  if (tab && a.app.docs.activeId !== tab.id) a.app.docs.activate(tab.id);
  if (a.app.state.showStart) a.app.showStartPage(false);
  await sleep(300);
  return tab;
};
/** Puts the caret on a word of the active document (its first use), selecting it when asked. */
const caretOn = (a, word, select = false) => {
  const ed = a.app.activeEditor();
  if (!ed) return;
  const i = ed.text().search(new RegExp(`\\b${word}\\b`));
  if (i >= 0) ed.select(i, select ? i + word.length : i, { center: true });
};

/**
 * Steps. `target`: what the step outlines (selector); `run(a)` puts the app in
 * the state the step shows; `dwell`: how long auto play stays (ms).
 */
export const STEPS = [
  // ── start
  { id: 'welcome', chapter: 'start', target: '.start-hero', run: (a) => a.start() },
  { id: 'actions', chapter: 'start', target: '.start-card.actions', run: (a) => a.start() },
  { id: 'samples', chapter: 'start', target: '.start-card.samples', run: (a) => a.start() },
  { id: 'toolsCard', chapter: 'start', target: '.start-card.tools', run: (a) => a.start() },
  // ── the editor
  { id: 'editor', chapter: 'editor', target: '#doc-stack', dwell: 6000, run: async (a) => { await a.closeMenus(); await sample(a, 'c'); caretOn(a, 'main'); } },
  { id: 'docbar', chapter: 'editor', target: '.doc-pane:not([hidden]) .doc-bar', run: async (a) => { await a.closeMenus(); await sample(a, 'c'); } },
  { id: 'column', chapter: 'editor', target: '#doc-stack', run: async (a) => { await a.closeMenus(); await sample(a, 'korean'); a.app.state.columnMode = true; a.app.renderAll(); } },
  { id: 'carets', chapter: 'editor', target: '#doc-stack', run: async (a) => { await a.closeMenus(); a.app.state.columnMode = false; await sample(a, 'c'); caretOn(a, 'list', true); a.app.run('selectAllMatches'); } },
  { id: 'explorer', chapter: 'editor', target: '#left-panel', run: async (a) => { await a.closeMenus(); await sample(a, 'c'); a.app.updateSettings({ showLeftPanel: true }); } },
  // ── browsing code (Source Insight)
  { id: 'symbols', chapter: 'browse', target: '#right-panel', dwell: 6000, run: async (a) => { await a.closeMenus(); await sample(a, 'c'); a.app.setRightTab('symbols'); } },
  { id: 'jump', chapter: 'browse', target: '#doc-stack', run: async (a) => { await a.closeMenus(); await sample(a, 'c'); caretOn(a, 'list_push'); await a.app.intel.jump(a.app.activeTab(), 'list_push'); } },
  { id: 'references', chapter: 'browse', target: '#bottom-panel', run: async (a) => { await a.closeMenus(); await sample(a, 'c'); await a.app.showReferences('list_sum'); } },
  { id: 'relations', chapter: 'browse', target: '#right-panel', dwell: 6000, run: async (a) => { await a.closeMenus(); await sample(a, 'clist'); a.app.right.setRelationMode('callers'); a.app.setRightTab('relations'); await a.app.right.loadRelation('list_sum'); } },
  { id: 'classTree', chapter: 'browse', target: '#right-panel', run: async (a) => { await a.closeMenus(); await sample(a, 'cpp'); a.app.right.setRelationMode('types'); a.app.setRightTab('relations'); await a.app.right.loadRelation('Rect'); } },
  { id: 'context', chapter: 'browse', target: '#bottom-panel', dwell: 6000, run: async (a) => { await a.closeMenus(); await sample(a, 'c'); caretOn(a, 'fill'); a.app.setBottomTab('context'); await a.app.intel.updateContext(a.app.activeTab(), 'fill'); } },
  { id: 'symbolBrowse', chapter: 'browse', target: '.web-popup-symbols', async run(a) { await a.closeMenus(); await sample(a, 'c'); await a.popup(() => a.app.openTool('symbols', { query: 'list' }), 'symbols'); } },
  // ── find and replace
  { id: 'find', chapter: 'search', target: '.web-popup-find', async run(a) { await a.closeMenus(); await sample(a, 'c'); await a.popup(() => a.app.openTool('find', { value: 'list' }), 'find'); } },
  { id: 'findFiles', chapter: 'search', target: '.web-popup-findfiles', async run(a) { await a.closeMenus(); await sample(a, 'c'); await a.popup(() => a.app.openTool('findfiles', { value: 'Node' }), 'findfiles'); } },
  { id: 'rename', chapter: 'search', target: '.web-popup-rename', async run(a) { await a.closeMenus(); await sample(a, 'c'); await a.popup(() => a.app.openTool('rename', { name: 'list_sum' }), 'rename'); } },
  // ── tools
  { id: 'sort', chapter: 'tools', target: '.web-popup-sort', async run(a) { await a.closeMenus(); await sample(a, 'korean'); await a.popup(() => a.app.openTool('sort'), 'sort'); } },
  { id: 'encoding', chapter: 'tools', target: '.web-popup-encoding', async run(a) { await a.closeMenus(); await sample(a, 'korean'); await a.popup(() => a.app.openTool('encoding'), 'encoding'); } },
  { id: 'compare', chapter: 'tools', target: '#workspace', dwell: 6000, async run(a) { await a.closeMenus(); const x = await sample(a, 'c'); const y = await sample(a, 'clist'); const open = a.app.docs.tabs.find((tb) => tb.kind === 'compare'); if (open) a.app.docs.activate(open.id); else await a.app.openCompare(x, y); } },
  { id: 'macros', chapter: 'tools', target: '.web-popup-macros', async run(a) { await a.closeMenus(); await sample(a, 'c'); await a.popup(() => a.app.openTool('macros'), 'macros'); } },
  { id: 'hex', chapter: 'tools', target: '#doc-stack', async run(a) { await a.closeMenus(); const tab = await sample(a, 'korean'); if (!tab.hexMode) await a.app.run('hexMode'); } },
  { id: 'remote', chapter: 'tools', target: '.web-popup-remote', async run(a) { await a.closeMenus(); const tab = await sample(a, 'c'); if (tab.hexMode) await a.app.run('hexMode'); await a.popup(() => a.app.openTool('remote'), 'remote'); } },
  { id: 'userLang', chapter: 'tools', target: '.web-popup-languages', async run(a) { await a.closeMenus(); await sample(a, 'c'); await a.popup(() => a.app.openTool('languages'), 'languages'); } },
  { id: 'overview', chapter: 'tools', target: '#doc-stack', async run(a) { await a.closeMenus(); await sample(a, 'c'); a.app.updateSettings({ overview: true, changeBar: true }); } },
  // ── finish
  { id: 'status', chapter: 'finish', target: '#statusbar', run: async (a) => { await a.closeMenus(); const tab = await sample(a, 'korean'); if (tab.hexMode) await a.app.run('hexMode'); } },
  { id: 'theme', chapter: 'finish', target: '[data-command="theme"]', run: (a) => a.closeMenus() },
  { id: 'settings', chapter: 'finish', target: '.web-popup-settings', async run(a) { await a.closeMenus(); await a.popup(() => a.app.popups.open('settings', { tab: 'view' }), 'settings'); } },
  { id: 'finish', chapter: 'finish', target: '[data-command="tutorial"]', async run(a) { await a.closeMenus(); } },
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
          <button class="icon-button ${this.autoplay ? 'active' : ''}" data-tour="play" title="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}" aria-label="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}">${icon(this.autoplay ? 'pause' : 'tutorialPlay')}</button>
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

