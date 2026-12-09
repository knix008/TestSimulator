// Tutorial: a guided tour that runs the real app, chapter by chapter, through its features — the
// start page, the canvas and its panels, drawing, properties, auto layout, components, prototyping,
// files and exports, customizing, help.
//
// It works on a sample design of its own (a new tab, closed at the end without touching the user's
// designs), and the theme, language and other settings it changes are put back when it ends. While
// it runs, popups open inside the main window (so a screen recording shows them). A card at the
// bottom right shows the step with previous / next, auto play, a chapter list and exit; the part of
// the window the step is about is outlined.
import { escapeHtml, pointerDrag } from './dom.js';
import { icon } from '../icons.js';
import { getLanguage, t } from '../i18n.js';
import { DesignDocument } from '../editor/document.js';
import { buildSample } from '../domain/samples.js';
import { createNode, insertNode, solid } from '../design/model.js';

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

export const CHAPTERS = ['start', 'canvas', 'draw', 'design', 'layout', 'components', 'prototype', 'files', 'customize', 'help'];

/** The first top-level frame of the page on show (resolved). */
const firstFrame = (a) => (a.app.view?.resolved ?? []).find((n) => ['FRAME', 'COMPONENT', 'COMPONENT_SET'].includes(n.type));
/** The first layer of a type inside the first frame. */
function firstOfType(a, type) {
  const visit = (n) => { if (n.type === type) return n; for (const c of n.children ?? []) { const f = visit(c); if (f) return f; } return null; };
  for (const r of a.app.view?.resolved ?? []) { const f = visit(r); if (f) return f; }
  return null;
}
const selectFirst = (a, type) => { const n = type ? firstOfType(a, type) : firstFrame(a); if (n) { a.app.select([n._ref]); a.app.view?.zoomSelection(); } return n; };

/**
 * Steps. `target`: what the step outlines (selector); `run(a)` puts the app in the state the step
 * shows; `dwell`: how long auto play stays (ms).
 */
export const STEPS = [
  // ── start page
  { id: 'welcome', chapter: 'start', target: '.start-hero', run: (a) => a.start() },
  { id: 'home', chapter: 'start', target: '#menubar [data-home]', dwell: 5000, run: (a) => a.start() },
  { id: 'templates', chapter: 'start', target: '.start-card.templates', run: (a) => a.start() },
  { id: 'samples', chapter: 'start', target: '.start-card.samples', run: (a) => a.start() },
  { id: 'background', chapter: 'start', target: '.start-card.background', dwell: 7000, async run(a) {
    await a.start();
    for (const kind of ['wireframes', 'components', 'prototype']) { a.app.updateSettings({ animation: kind, backgroundKind: 'animated' }); await sleep(1300); }
  } },
  // ── the canvas and its panels
  { id: 'sample', chapter: 'canvas', target: '#workspace', run: (a) => a.sample() },
  { id: 'pages', chapter: 'canvas', target: '.dz-pages', async run(a) { await a.sample(); a.app.showLeftTab('layers'); } },
  { id: 'layers', chapter: 'canvas', target: '.dz-layer-list', dwell: 6000, async run(a) { await a.sample(); a.app.showLeftTab('layers'); selectFirst(a); } },
  { id: 'select', chapter: 'canvas', target: '#right-panel', dwell: 6000, async run(a) { await a.sample(); a.app.showRightTab('design'); selectFirst(a, 'TEXT'); } },
  { id: 'zoom', chapter: 'canvas', target: '.toolbar-zoom', async run(a) { await a.sample(); a.app.run('zoomFit'); } },
  { id: 'rulers', chapter: 'canvas', target: '.design-canvas', async run(a) { await a.sample(); a.app.updateSettings({ showRulers: true, showLayoutGrids: true }); } },
  // ── drawing
  { id: 'tools', chapter: 'draw', target: '#toolbar .toolbar-left', async run(a) { await a.sample(); a.app.setTool('move'); } },
  { id: 'shapes', chapter: 'draw', target: '[data-command="toolGroup:shape"]', async run(a) { await a.sample(); a.app.setTool('rect'); } },
  { id: 'drawRect', chapter: 'draw', target: '#workspace', dwell: 6000, async run(a) {
    await a.sample();
    a.app.setTool('move');
    const frame = firstFrame(a);
    const node = createNode('RECTANGLE', { name: 'Tour box', x: 24, y: 24, width: 120, height: 80, fills: [solid('#0D99FF')], cornerRadius: 12 });
    a.app.change('op.create', (d, page) => insertNode(d, page.id, frame && !frame._ref.includes('/') ? frame._ref : null, node));
    a.app.select([node.id]);
  } },
  { id: 'text', chapter: 'draw', target: '[data-command="tool:text"]', async run(a) { await a.sample(); a.app.setTool('text'); } },
  { id: 'pen', chapter: 'draw', target: '[data-command="toolGroup:pen"]', async run(a) { await a.sample(); a.app.setTool('pen'); } },
  { id: 'boolean', chapter: 'draw', target: '[data-command="booleanMenu"]', async run(a) { await a.sample(); a.app.setTool('move'); } },
  // ── properties
  { id: 'fill', chapter: 'design', target: '.dz-section[data-section="fill"]', dwell: 6000, async run(a) { await a.sample(); a.app.showRightTab('design'); selectFirst(a, 'RECTANGLE') ?? selectFirst(a); } },
  { id: 'effects', chapter: 'design', target: '.dz-section[data-section="effects"]', async run(a) { await a.sample(); a.app.showRightTab('design'); selectFirst(a, 'RECTANGLE') ?? selectFirst(a); } },
  { id: 'typography', chapter: 'design', target: '.dz-section[data-section="text"]', async run(a) { await a.sample(); a.app.showRightTab('design'); selectFirst(a, 'TEXT'); } },
  { id: 'styles', chapter: 'design', target: '#left-panel', async run(a) { await a.sample(); a.app.showLeftTab('insert'); } },
  { id: 'variables', chapter: 'design', target: '#bottom-panel', async run(a) { await a.sample(); a.app.updateSettings({ showBottomPanel: true }); } },
  // ── layout
  { id: 'autoLayout', chapter: 'layout', target: '.dz-section[data-section="auto"]', dwell: 6000, async run(a) { await a.sample(); a.app.updateSettings({ showBottomPanel: false }); a.app.showLeftTab('layers'); a.app.showRightTab('design'); selectFirst(a); } },
  { id: 'constraints', chapter: 'layout', target: '#right-panel', async run(a) { await a.sample(); a.app.showRightTab('design'); selectFirst(a, 'TEXT'); } },
  { id: 'align', chapter: 'layout', target: '.dz-align', async run(a) { await a.sample(); a.app.showRightTab('design'); selectFirst(a, 'TEXT'); } },
  // ── components
  { id: 'components', chapter: 'components', target: '[data-command="createComponent"]', async run(a) { await a.sample(); selectFirst(a); } },
  { id: 'assets', chapter: 'components', target: '#left-panel', async run(a) { await a.sample(); a.app.showLeftTab('insert'); } },
  { id: 'instances', chapter: 'components', target: '#right-panel', async run(a) { await a.sample(); a.app.showLeftTab('layers'); a.app.showRightTab('design'); selectFirst(a, 'INSTANCE') ?? selectFirst(a); } },
  // ── prototype
  { id: 'prototypeTab', chapter: 'prototype', target: '#right-panel', dwell: 6000, async run(a) { await a.sample(); a.app.showRightTab('prototype'); selectFirst(a); } },
  { id: 'play', chapter: 'prototype', target: '.dz-player', dwell: 7000, async run(a) { await a.sample(); a.app.playPrototype(); await until(() => q('.dz-player')); } },
  { id: 'flows', chapter: 'prototype', target: '[data-command="play"]', async run(a) { a.app.closePlayer(); await a.sample(); a.app.showRightTab('prototype'); a.app.select([]); } },
  // ── files
  { id: 'fileMenu', chapter: 'files', target: '#menubar [data-menu="file"]', async run(a) { a.app.closePlayer(); await a.sample(); a.app.showRightTab('design'); } },
  { id: 'designFiles', chapter: 'files', target: '#menubar [data-menu="file"]', dwell: 6000, async run(a) { await a.sample(); } },
  { id: 'export', chapter: 'files', target: '.web-popup-image', async run(a) { await a.sample(); selectFirst(a); a.popup(() => a.app.run('exportImage'), 'image'); } },
  { id: 'print', chapter: 'files', target: '.web-popup-print', async run(a) { await a.sample(); a.popup(() => a.app.run('print'), 'print'); } },
  // ── customizing
  { id: 'theme', chapter: 'customize', target: '[data-command="theme"]', dwell: 6000, async run(a) { await a.sample(); for (let i = 0; i < 3; i++) { a.app.run('theme'); await sleep(900); } } },
  { id: 'settings', chapter: 'customize', target: '.web-popup-settings', async run(a) { await a.sample(); a.popup(() => a.app.popups.open('settings', { tab: 'general' }), 'settings'); } },
  { id: 'language', chapter: 'customize', target: '[data-command="language"]', async run(a) { await a.sample(); } },
  // ── help
  { id: 'shortcuts', chapter: 'help', target: '.web-popup-settings', async run(a) { await a.sample(); a.popup(() => a.app.popups.open('settings', { tab: 'shortcuts' }), 'settings'); } },
  { id: 'about', chapter: 'help', target: '.web-popup-about', async run(a) { await a.sample(); a.popup(() => a.app.run('about'), 'about'); } },
  { id: 'tutorialDoc', chapter: 'help', target: '.web-popup-doc', dwell: 7000, async run(a) {
    await a.sample(); a.app.showStartPage(true); await sleep(300);
    await a.popup(() => a.app.openDocWindow('tutorial'), 'doc');
    const doc = () => q('.web-popup-doc iframe')?.contentDocument?.querySelector('.viewer-frame')?.contentDocument;
    await until(() => doc()?.querySelector('h1'));
  } },
  { id: 'finish', chapter: 'help', target: '[data-command="tutorial"]', run: (a) => a.sample() },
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
    const tab = () => app.state.docs.find((item) => item.id === tutorial.docId);
    return {
      app,
      async start() { await tutorial.closeAll(); app.closePlayer(); app.showStartPage(true); await sleep(250); },
      async sample() {
        await tutorial.closeAll();
        let doc = tab();
        if (!doc) {
          const design = buildSample('travel', getLanguage());
          doc = new DesignDocument(design, { name: design.name, measure: app.measure });
          doc.settle();
          doc.saved = doc.state();
          tutorial.docId = doc.id;
          app.state.docs.push(doc);
        }
        if (app.state.active !== doc.id || app.state.showStart) app.activate(doc.id);
        await sleep(150);
        return doc;
      },
      popup(open, kind) { Promise.resolve(open()).catch(() => {}); return until(() => q(`.web-popup-${kind}`) && getComputedStyle(q(`.web-popup-${kind}`)).visibility !== 'hidden'); },
      closeMenus: () => tutorial.closeAll(),
    };
  }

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
    this.savedActive = this.app.state.active;
    this.savedStart = this.app.state.showStart;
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
    const doc = this.app.state.docs.find((item) => item.id === this.docId);
    if (doc) await this.app.closeDoc(doc, { force: true });
    this.docId = null;
    this.app.closeDocFrames?.();
    const restore = { ...this.saved, tutorialDone: true, tutorialOffered: true };
    this.app.updateSettings(restore);
    const back = this.app.state.docs.find((item) => item.id === this.savedActive);
    this.app.closePlayer();
    if (back) { this.app.activate(back.id); if (this.savedStart) this.app.showStartPage(true); } else this.app.showStartPage(true);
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

