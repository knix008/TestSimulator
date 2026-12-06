// Tutorial: a guided tour that runs the real app, chapter by chapter — the start page, a sample model
// (model tree, properties, the 3D view), sketching with constraints, Part Design features, Part solids and
// booleans, CSG scripts, files and formats, customizing, help.
//
// It works on documents of its own (new tabs, closed at the end without touching the user's documents),
// and the theme, language and other settings it changes are put back when it ends. While it runs, popups
// open inside the main window (so a screen recording shows them). A card at the bottom right shows the step
// with previous / next, auto play, a chapter list and exit; the part of the window the step is about is
// outlined.
import { escapeHtml, pointerDrag } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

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

export const CHAPTERS = ['start', 'model', 'sketch', 'partdesign', 'part', 'scad', 'files', 'customize', 'help'];

/**
 * Steps. `target`: what the step outlines (selector); `run(a)` puts the app in the state the step shows;
 * `dwell`: how long auto play stays (ms).
 */
export const STEPS = [
  // ── start page
  { id: 'welcome', chapter: 'start', target: '.start-hero', run: (a) => a.start() },
  { id: 'startActions', chapter: 'start', target: '.start-card.actions', run: (a) => a.start() },
  { id: 'startSamples', chapter: 'start', target: '.start-card.samples', dwell: 5000, run: (a) => a.start() },
  { id: 'startRecent', chapter: 'start', target: '.start-card.recent', run: (a) => a.start() },
  { id: 'startBackground', chapter: 'start', target: '.start-card.background', dwell: 7000, async run(a) {
    await a.start();
    for (const kind of ['waves', 'nodes', 'aurora']) { a.app.updateSettings({ animation: kind, backgroundKind: 'animated' }); await sleep(1300); }
  } },
  // ── a model
  { id: 'sample', chapter: 'model', target: '#workspace', dwell: 5000, run: (a) => a.sample('flange') },
  { id: 'workbenches', chapter: 'model', target: '[data-workbench-picker]', dwell: 6000, async run(a) {
    await a.sample('flange');
    for (const wb of ['part', 'sketcher', 'partdesign']) { a.app.setWorkbench(wb, { quiet: true }); await sleep(900); }
  } },
  { id: 'tree', chapter: 'model', target: '#left-panel', dwell: 6000, async run(a) { await a.sample('flange'); a.app.state.leftTab = 'model'; a.app.renderAll(); a.selectLast(); } },
  { id: 'properties', chapter: 'model', target: '#right-panel', dwell: 7000, async run(a) { await a.sample('flange'); a.selectLast(); a.app.state.rightTab = 'data'; a.app.renderAll(); } },
  { id: 'view3d', chapter: 'model', target: '#viewport-host', dwell: 8000, async run(a) {
    await a.sample('flange');
    for (const v of ['front', 'top', 'right', 'iso']) { a.app.setView(v); await sleep(900); }
  } },
  { id: 'displayStyle', chapter: 'model', target: '#viewport-host', dwell: 7000, async run(a) {
    await a.sample('flange');
    for (const s of ['wireframe', 'hiddenVisible', 'shaded', 'shadedEdges']) { a.app.setDisplayStyle(s); await sleep(900); }
  } },
  { id: 'pick', chapter: 'model', target: '#statusbar', dwell: 6000, async run(a) { await a.sample('flange'); a.selectLast('Face1'); } },
  { id: 'undo', chapter: 'model', target: '[data-command="std.undo"]', async run(a) { await a.sample('flange'); await a.app.run('std.undo'); await sleep(600); await a.app.run('std.redo'); } },
  // ── sketching
  { id: 'sketchNew', chapter: 'sketch', target: '[data-command="sketch.new"]', dwell: 6000, async run(a) { await a.blank('partdesign'); } },
  { id: 'sketchEdit', chapter: 'sketch', target: '#viewport-host', dwell: 7000, async run(a) { await a.blank('partdesign'); await a.sketch(); } },
  { id: 'sketchTools', chapter: 'sketch', target: '#toolbar', dwell: 7000, async run(a) {
    await a.blank('partdesign'); await a.sketch();
    for (const tool of ['line', 'rect', 'circle', 'slot']) { a.app.setSketchTool?.(tool); await sleep(800); }
    a.app.setSketchTool?.('select');
  } },
  { id: 'sketchConstraints', chapter: 'sketch', target: '#left-panel', dwell: 7000, async run(a) { await a.blank('partdesign'); await a.sketch(); a.app.state.leftTab = 'tasks'; a.app.renderAll(); } },
  { id: 'sketchClose', chapter: 'sketch', target: '[data-command="sketch.leave"]', dwell: 5000, async run(a) { await a.blank('partdesign'); await a.sketch(); } },
  // ── Part Design
  { id: 'body', chapter: 'partdesign', target: '[data-command="pd.body"]', run: (a) => a.sample('bracket') },
  { id: 'pad', chapter: 'partdesign', target: '[data-command="pd.pad"]', dwell: 6000, async run(a) { await a.sample('bracket'); a.selectFirst('pd.pad'); } },
  { id: 'pocket', chapter: 'partdesign', target: '[data-command="pd.pocket"]', dwell: 6000, async run(a) { await a.sample('bracket'); a.selectFirst('pd.pocket'); } },
  { id: 'task', chapter: 'partdesign', target: '#left-panel', dwell: 8000, async run(a) {
    await a.sample('bracket');
    const pad = a.first('pd.pocket');
    if (pad) { a.app.openTask(pad); await sleep(2200); a.app.finishTask?.(false); }
  } },
  { id: 'patterns', chapter: 'partdesign', target: '#viewport-host', dwell: 6000, async run(a) { await a.sample('flange'); a.selectFirst('pd.polarPattern'); } },
  { id: 'holes', chapter: 'partdesign', target: '#viewport-host', dwell: 6000, async run(a) { await a.sample('hex-nut'); } },
  // ── Part
  { id: 'primitives', chapter: 'part', target: '#viewport-host', dwell: 6000, async run(a) { await a.sample('primitives'); } },
  { id: 'booleans', chapter: 'part', target: '#toolbar', dwell: 6000, async run(a) { await a.sample('csg-block'); a.selectLast(); } },
  { id: 'revolve', chapter: 'part', target: '#viewport-host', dwell: 6000, async run(a) { await a.sample('revolved-vase'); } },
  // ── CSG scripts
  { id: 'scad', chapter: 'scad', target: '#toolbar', dwell: 7000, async run(a) {
    await a.blank('scad');
    await a.app.create('scad.code', { props: { Code: 'difference() {\n  cube([30, 30, 12], center = true);\n  cylinder(h = 20, r = 9, center = true, $fn = 64);\n}\n' }, label: 'CSG', task: false });
    await a.app.recompute?.();
    a.app.fitAll?.();
  } },
  { id: 'scadEdit', chapter: 'scad', target: '#right-panel', dwell: 7000, async run(a) { await a.blank('scad'); a.selectLast(); } },
  { id: 'sheet', chapter: 'scad', target: '#workspace', dwell: 7000, async run(a) { await a.sample('sheet-driven-box'); } },
  // ── files
  { id: 'open', chapter: 'files', target: '[data-command="std.open"]', run: (a) => a.sample('flange') },
  { id: 'import', chapter: 'files', target: '[data-command="std.import"]', dwell: 6000, run: (a) => a.sample('flange') },
  { id: 'export', chapter: 'files', target: '[data-command="std.export"]', dwell: 6000, run: (a) => a.sample('flange') },
  { id: 'save', chapter: 'files', target: '[data-command="std.save"]', run: (a) => a.sample('flange') },
  { id: 'print', chapter: 'files', target: '[data-command="std.print"]', run: (a) => a.sample('flange') },
  // ── customizing
  { id: 'theme', chapter: 'customize', target: '[data-command="std.theme"]', dwell: 6000, async run(a) {
    await a.sample('flange');
    for (const theme of ['dark', 'light']) { a.app.updateSettings({ theme }); await sleep(1000); }
  } },
  { id: 'language', chapter: 'customize', target: '[data-command="std.language"]', run: (a) => a.sample('flange') },
  { id: 'settings', chapter: 'customize', target: '.web-popup-settings', dwell: 7000, async run(a) {
    await a.sample('flange');
    await a.popup(() => a.app.run('std.settings'), 'settings');
  } },
  { id: 'panels', chapter: 'customize', target: '#workspace', dwell: 6000, async run(a) {
    await a.sample('flange');
    for (const p of ['showLeftPanel', 'showRightPanel', 'showLeftPanel', 'showRightPanel']) { a.app.togglePanel?.(p); await sleep(700); }
  } },
  // ── help
  { id: 'console', chapter: 'help', target: '#bottom-panel', dwell: 6000, async run(a) { await a.sample('flange'); a.app.focusConsole?.(); } },
  { id: 'guide', chapter: 'help', target: '.web-popup-doc', dwell: 7000, async run(a) {
    await a.sample('flange'); a.app.showStartPage(true); await sleep(300);
    await a.popup(() => a.app.openDocWindow('guide'), 'doc');
  } },
  { id: 'about', chapter: 'help', target: '[data-command="help.about"]', run: (a) => a.sample('flange') },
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
    this.docs = new Map();
  }

  state() {
    return { active: this.active, index: this.index, busy: this.busy, autoplay: this.autoplay, total: STEPS.length, id: STEPS[this.index]?.id };
  }

  /** Everything a step's `run` uses. */
  helpers() {
    const app = this.app;
    const tutorial = this;
    const own = (key) => app.state.docs.find((d) => d.id === tutorial.docs.get(key));
    const show = (tab) => {
      if (app.state.active !== tab.id || app.state.showStart) { app.state.active = tab.id; app.state.showStart = false; app.renderAll(); app.syncScene(); }
    };
    const helpers = {
      app,
      async start() { await tutorial.closeAll(); app.showStartPage(true); await sleep(250); },
      /** A sample document of the tour's own (built once, then shown again). */
      async sample(id) {
        await tutorial.closeAll();
        let tab = own(id);
        if (!tab) {
          const before = new Set(app.state.docs.map((d) => d.id));
          await app.openSample(id);
          tab = app.state.docs.find((d) => !before.has(d.id));
          if (!tab) return null;
          tutorial.docs.set(id, tab.id);
        }
        show(tab);
        if (app.state.editing) app.leaveSketch?.(false);
        await sleep(150);
        return tab;
      },
      /** An empty document of the tour's own, in a workbench. */
      async blank(wb) {
        await tutorial.closeAll();
        let tab = own(`blank:${wb}`);
        if (!tab) {
          app.newDocument();
          tab = app.activeTab();
          tutorial.docs.set(`blank:${wb}`, tab.id);
        }
        show(tab);
        if (app.state.editing) app.leaveSketch?.(false);
        app.setWorkbench(wb, { quiet: true });
        await sleep(150);
        return tab;
      },
      /** Opens a sketch with a rectangle and a circle (made once). */
      async sketch() {
        const doc = app.doc();
        let s = doc.list().find((o) => o.type === 'sketch');
        if (!s) {
          const { createSketchGeometry, addRectangle, addCircle } = await import('../cad/sketch.js');
          const g = createSketchGeometry();
          addRectangle(g, -30, -20, 30, 20);
          addCircle(g, 0, 0, 8);
          s = doc.addObject('sketch', { props: { MapMode: 'XY', Geometry: g } });
          app.addToActiveBody?.(s.name);
          await app.recompute();
        }
        if (!app.state.editing) await app.editSketch(s.name);
        await sleep(200);
      },
      first: (type) => app.doc()?.list().find((o) => o.type === type)?.name ?? null,
      selectFirst(type) { const n = helpers.first(type); if (n) app.select([n]); return n; },
      selectLast(sub = '') {
        const doc = app.doc(); if (!doc) return null;
        const visible = doc.list().filter((o) => o.view?.Visibility !== false && app.hasShape(o.name));
        const o = visible.at(-1); if (o) app.select([{ obj: o.name, sub }]);
        return o?.name ?? null;
      },
      popup(open, kind) { Promise.resolve(open()).catch(() => {}); return until(() => q(`.web-popup-${kind}`) && getComputedStyle(q(`.web-popup-${kind}`)).visibility !== 'hidden'); },
      closeMenus: () => tutorial.closeAll(),
    };
    return helpers;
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
    this.savedWorkbench = this.app.workbench?.();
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
    if (this.app.state.editing) this.app.leaveSketch?.(false);
    for (const id of this.docs.values()) {
      const tab = this.app.state.docs.find((d) => d.id === id);
      if (tab) await this.app.closeDoc(tab, { force: true });
    }
    this.docs.clear();
    this.app.closeDocFrames?.();
    const restore = { ...this.saved, tutorialDone: true, tutorialOffered: true };
    this.app.updateSettings(restore);
    if (this.savedWorkbench) this.app.setWorkbench(this.savedWorkbench, { quiet: true });
    const back = this.app.state.docs.find((d) => d.id === this.savedActive);
    if (back) { this.app.state.active = back.id; this.app.state.showStart = this.savedStart; this.app.renderAll(); this.app.syncScene(); }
    else this.app.showStartPage(true);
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

