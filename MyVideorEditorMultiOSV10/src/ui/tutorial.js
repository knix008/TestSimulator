// Tutorial: a guided tour that runs the real app, chapter by chapter — the start page, the editor's
// parts, adding media, editing on the timeline, effects and colour, text and captions, audio,
// exporting, customizing and help.
//
// It works on a sample project of its own; the user's project is put back at the end (unchanged),
// and so are the theme, language and other settings the tour changes. While it runs, popups open
// inside the main window (so a screen recording shows them). A card at the bottom right shows the
// step with previous / next, auto play, a chapter list and exit; the part of the window the step is
// about is outlined.
import { escapeHtml, pointerDrag } from './dom.js';
import { icon } from '../icons.js';
import { getLanguage, t } from '../i18n.js';
import { buildSample } from '../domain/samples.js';
import { VideoDocument } from '../domain/document.js';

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

export const CHAPTERS = ['start', 'editor', 'media', 'edit', 'enhance', 'text', 'audio', 'export', 'tools', 'customize', 'help'];

/**
 * Steps. `target`: what the step outlines (selector); `run(a)` puts the app in the state the step
 * shows; `dwell`: how long auto play stays (ms). The text of a step is tutorial.<id>.title / .text.
 */
export const STEPS = [
  // ── start page
  { id: 'welcome', chapter: 'start', target: '.start-inner', run: (a) => a.start() },
  { id: 'home', chapter: 'start', target: '#menubar [data-home]', dwell: 5000, run: (a) => a.start() },
  { id: 'templates', chapter: 'start', target: '.start-card-templates', run: (a) => a.start() },
  { id: 'samples', chapter: 'start', target: '.start-card-samples', run: (a) => a.start() },
  { id: 'background', chapter: 'start', target: '.start-scroll', dwell: 7000, async run(a) {
    await a.start();
    for (const kind of ['filmstrip', 'timeline', 'clapper']) { a.app.updateSettings({ animation: kind, backgroundKind: 'animated' }); await sleep(1300); }
  } },
  // ── the editor
  { id: 'editor', chapter: 'editor', target: '#workspace', run: (a) => a.sample() },
  { id: 'library', chapter: 'editor', target: '#left-panel', dwell: 6000, async run(a) { await a.sample(); for (const rail of ['media', 'text', 'graphics', 'media']) { a.app.railOpen(rail); await sleep(800); } } },
  { id: 'preview', chapter: 'editor', target: '#preview-host', dwell: 6000, async run(a) { await a.sample(); a.app.seek(0); a.app.run('playPause'); await sleep(2600); a.pause(); } },
  { id: 'timeline', chapter: 'editor', target: '#timeline-host', dwell: 6000, async run(a) { await a.sample(); a.app.run('tlFit'); } },
  { id: 'inspector', chapter: 'editor', target: '#right-panel', dwell: 6000, async run(a) { await a.sample(); a.selectFirst('video') ?? a.selectFirst('image'); } },
  // ── adding media
  { id: 'import', chapter: 'media', target: '[data-command="importMedia"]', async run(a) { await a.sample(); a.app.railOpen('media'); } },
  { id: 'dragDrop', chapter: 'media', target: '#timeline-host', dwell: 6000, async run(a) { await a.sample(); a.app.railOpen('media'); } },
  { id: 'record', chapter: 'media', target: '#left-panel', dwell: 6000, async run(a) { await a.sample(); a.app.railOpen('record'); } },
  { id: 'packs', chapter: 'media', target: '#left-panel', dwell: 7000, async run(a) { await a.sample(); a.app.packs.state.open = null; a.app.railOpen('packs'); await sleep(2200); q('[data-pack="open"]')?.click(); } },
  { id: 'stock', chapter: 'media', target: '#left-panel', dwell: 7000, async run(a) { await a.sample(); for (const rail of ['backgrounds', 'graphics', 'audio']) { a.app.railOpen(rail); await sleep(1100); } } },
  { id: 'templateRail', chapter: 'media', target: '#left-panel', async run(a) { await a.sample(); a.app.railOpen('templates'); } },
  { id: 'blocks', chapter: 'media', target: '#left-panel .block-list', dwell: 6000, async run(a) { await a.sample(); a.app.railOpen('templates'); await sleep(300); q('#left-panel .block-list')?.scrollIntoView({ block: 'center' }); } },
  // ── editing on the timeline
  { id: 'select', chapter: 'edit', target: '#timeline-host', async run(a) { await a.sample(); a.selectFirst('video') ?? a.selectFirst('image'); } },
  { id: 'split', chapter: 'edit', target: '[data-command="split"]', dwell: 6000, async run(a) {
    await a.sample();
    const clip = a.selectFirst('video') ?? a.selectFirst('image');
    if (clip) { a.app.seek(clip.start + clip.duration / 2); await sleep(600); await a.app.run('split'); }
  } },
  { id: 'trim', chapter: 'edit', target: '#timeline-host', dwell: 6000, async run(a) { await a.sample(); a.selectFirst('video'); } },
  { id: 'arrange', chapter: 'edit', target: '#timeline-host', dwell: 6000, async run(a) { await a.sample(); a.app.run('tlZoomIn'); await sleep(600); a.app.run('tlFit'); } },
  { id: 'transitions', chapter: 'edit', target: '#left-panel', dwell: 7000, async run(a) { await a.sample('transitions'); a.app.railOpen('transitions'); a.selectFirst('background'); } },
  { id: 'speed', chapter: 'edit', target: '#right-panel', async run(a) { await a.sample(); if (a.selectFirst('video')) a.tab('speed'); } },
  { id: 'layout', chapter: 'edit', target: '#preview-host', dwell: 6000, async run(a) { await a.sample('pictureInPicture'); a.app.seek(2); const clips = a.clips('video'); if (clips[1]) a.app.select([clips[1].id]); } },
  { id: 'follow', chapter: 'edit', target: '#preview-host', dwell: 7000, async run(a) { await a.sample('codecTour'); a.app.seek(1); if (a.selectFirst('video')) await a.app.run('area:magnify'); } },
  { id: 'beats', chapter: 'edit', target: '#timeline-host', dwell: 7000, async run(a) { await a.sample('beatSlides'); const clip = a.clips('audio')[0]; if (clip) { a.app.select([clip.id]); await a.app.run('beatMarkers'); a.app.run('tlFit'); } } },
  { id: 'screens', chapter: 'edit', target: '.web-popup-form', dwell: 6000, async run(a) { await a.sample('codecTour'); a.app.select(a.clips('video').slice(0, 4).map((c) => c.id)); await a.popup(() => { a.app.run('splitScreen'); }, 'form'); } },
  { id: 'undo', chapter: 'edit', target: '[data-command="undo"]', run: (a) => a.sample() },
  // ── effects and colour
  { id: 'effects', chapter: 'enhance', target: '#right-panel', dwell: 6000, async run(a) { await a.sample('effects'); a.app.seek(1); if (a.selectFirst('video') ?? a.selectFirst('image') ?? a.selectFirst('background')) a.tab('effects'); } },
  { id: 'adjust', chapter: 'enhance', target: '#right-panel', dwell: 6000, async run(a) { await a.sample(); if (a.selectFirst('video') ?? a.selectFirst('image')) a.tab('color'); } },
  { id: 'chroma', chapter: 'enhance', target: '#preview-host', dwell: 7000, async run(a) { await a.sample('greenScreen'); a.app.seek(2); const clip = a.clips('video').find((c) => c.chroma) ?? a.clips('video')[0]; if (clip) { a.app.select([clip.id]); a.tab('chroma'); } } },
  { id: 'crop', chapter: 'enhance', target: '#preview-host', dwell: 6000, async run(a) { await a.sample(); if (a.selectFirst('video') ?? a.selectFirst('image')) a.tab('clip'); } },
  // ── text, captions, voice
  { id: 'text', chapter: 'text', target: '#left-panel', dwell: 6000, async run(a) { await a.sample('textStyles'); a.app.railOpen('text'); a.app.seek(0.8); } },
  { id: 'textEdit', chapter: 'text', target: '#right-panel', dwell: 6000, async run(a) { await a.sample('textStyles'); const clip = a.selectFirst('text'); if (clip) { a.app.seek(clip.start + 0.6); a.tab('text'); } } },
  { id: 'captions', chapter: 'text', target: '#left-panel', dwell: 6000, async run(a) { await a.sample(); a.app.railOpen('captions'); } },
  { id: 'tts', chapter: 'text', target: '.web-popup-tts', dwell: 6000, async run(a) { await a.sample(); await a.popup(() => a.app.run('textToSpeech'), 'tts'); } },
  // ── audio
  { id: 'music', chapter: 'audio', target: '#left-panel', dwell: 6000, async run(a) { await a.sample('audioMix'); a.app.railOpen('audio'); } },
  { id: 'volume', chapter: 'audio', target: '#right-panel', dwell: 6000, async run(a) { await a.sample('audioMix'); if (a.selectFirst('audio')) a.tab('audio'); } },
  { id: 'tracks', chapter: 'audio', target: '#timeline-host .tl-head', dwell: 6000, run: (a) => a.sample('audioMix') },
  // ── export
  { id: 'export', chapter: 'export', target: '.web-popup-export', dwell: 7000, async run(a) { await a.sample(); await a.popup(() => a.app.run('exportVideo'), 'export'); } },
  { id: 'exportMenu', chapter: 'export', target: '.web-popup-menu', dwell: 6000, async run(a) { await a.sample(); await a.popup(() => a.app.run('exportMenu', { anchor: a.app.anchorBelow(q('[data-command="exportMenu"]') ?? q('#toolbar')) }), 'menu'); } },
  { id: 'save', chapter: 'export', target: '[data-command="save"]', run: (a) => a.sample() },
  { id: 'fileMenu', chapter: 'export', target: '.web-popup-menu', async run(a) { await a.sample(); await a.popup(() => a.app.openMenubarMenu('file'), 'menu'); } },
  { id: 'share', chapter: 'export', target: '.web-popup-share', dwell: 7000, async run(a) { await a.sample(); await a.popup(() => { a.app.run('share'); }, 'share'); } },
  // ── the tools
  { id: 'toolConverter', chapter: 'tools', target: '.tool-converter', dwell: 6000, run: (a) => a.tool('converter') },
  { id: 'toolRecorder', chapter: 'tools', target: '.tool-recorder', dwell: 6000, run: (a) => a.tool('recorder') },
  { id: 'toolPhoto', chapter: 'tools', target: '.tool-photo', dwell: 6000, run: (a) => a.tool('photo') },
  { id: 'toolCapture', chapter: 'tools', target: '.tool-capture', dwell: 6000, run: (a) => a.tool('capture') },
  { id: 'toolPlayer', chapter: 'tools', target: '.tool-player', dwell: 6000, run: (a) => a.tool('player') },
  { id: 'toolBurner', chapter: 'tools', target: '.tool-burner', dwell: 6000, run: (a) => a.tool('burner') },
  { id: 'toolPdf', chapter: 'tools', target: '.tool-pdf', dwell: 6000, run: (a) => a.tool('pdf') },
  { id: 'toolGallery', chapter: 'tools', target: '.tool-gallery', dwell: 6000, run: (a) => a.tool('gallery') },
  // ── customizing
  { id: 'aspect', chapter: 'customize', target: '#preview-host', dwell: 7000, async run(a) {
    await a.sample();
    for (const id of ['9:16', '1:1', '16:9']) { await a.app.run(`aspect:${id}`); await sleep(1000); }
  } },
  { id: 'brand', chapter: 'customize', target: '#left-panel', async run(a) { await a.sample('brandPromo'); a.app.railOpen('brand'); } },
  { id: 'theme', chapter: 'customize', target: '[data-command="theme"]', dwell: 6000, async run(a) { await a.sample(); for (let i = 0; i < 3; i += 1) { await a.app.run('theme'); await sleep(900); } } },
  { id: 'panels', chapter: 'customize', target: '#workspace', dwell: 6000, async run(a) { await a.sample(); await a.app.run('leftPanel'); await sleep(800); await a.app.run('leftPanel'); await a.app.run('rightPanel'); await sleep(800); await a.app.run('rightPanel'); } },
  { id: 'settings', chapter: 'customize', target: '.web-popup-settings', async run(a) { await a.sample(); await a.popup(() => a.app.popups.open('settings', { tab: 'video' }), 'settings'); } },
  // ── help
  { id: 'shortcuts', chapter: 'help', target: '.web-popup-settings', async run(a) { await a.sample(); await a.popup(() => a.app.popups.open('settings', { tab: 'shortcuts' }), 'settings'); } },
  { id: 'about', chapter: 'help', target: '.web-popup-about', async run(a) { await a.sample(); await a.popup(() => a.app.run('about'), 'about'); } },
  // The tutorial document window: a frame here, so that a recording shows it (an OS window of its own otherwise).
  { id: 'tutorialDoc', chapter: 'help', target: '.web-popup-doc', dwell: 7000, async run(a) {
    await a.sample(); a.app.showStartPage(true); await sleep(300);
    a.app.openDocWindow('tutorial');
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
    this.tourDoc = null;
  }

  state() {
    return { active: this.active, index: this.index, busy: this.busy, autoplay: this.autoplay, total: STEPS.length, id: STEPS[this.index]?.id };
  }

  /** Everything a step's `run` uses. */
  helpers() {
    const app = this.app;
    const tutorial = this;
    const helpers = {
      app,
      async start() { await tutorial.closeAll(); await tutorial.leaveTools(); app.showStartPage(true); await sleep(250); },
      /** Shows a sample of the tour's own (built once per sample; edits in a step stay until the sample changes). */
      async sample(id = 'brandPromo') {
        await tutorial.closeAll();
        await tutorial.leaveTools();
        helpers.pause();
        if (tutorial.sampleId !== id || app.getDoc() !== tutorial.tourDoc) {
          const project = buildSample(id, { language: getLanguage() });
          tutorial.tourDoc = new VideoDocument(project, { template: true, name: project.name });
          tutorial.sampleId = id;
          app.setDoc(tutorial.tourDoc, { silent: true });
        } else if (app.state.showStart) app.showStartPage(false);
        await sleep(150);
        return tutorial.tourDoc;
      },
      /** Shows a tool in a tab of its own, beside the tour's sample. */
      async tool(id) {
        if (!tutorial.home) { await helpers.sample(); tutorial.home = { id: app.tabs.find((x) => x.active).id, tabs: app.tabs.map((x) => x.id) }; }
        await tutorial.closeAll();
        await app.openTool(id);
        await sleep(250);
      },
      pause: () => app.preview?.player.pause(),
      clips: (type) => (app.project()?.clips ?? []).filter((c) => !type || c.type === type).sort((x, y) => x.start - y.start),
      /** Selects the first clip of a type (and shows it in the preview). */
      selectFirst(type) {
        const clip = helpers.clips(type)[0];
        if (!clip) return null;
        app.select([clip.id]);
        app.openInspector(clip.id);
        return clip;
      },
      tab(id) { app.updateSettings({ rightRail: id, showRightPanel: true }, { quiet: true }); app.renderAll(); },
      popup(open, kind) { Promise.resolve(open()).catch(() => {}); return until(() => q(`.web-popup-${kind}`) && getComputedStyle(q(`.web-popup-${kind}`)).visibility !== 'hidden'); },
    };
    return helpers;
  }

  async closeAll() {
    await this.app.popups.closeAll();
    for (const el of document.querySelectorAll('.web-popup')) el.remove();
    for (const el of document.querySelectorAll('.web-popup-shield')) el.remove();
    this.app.popups.frames.clear();
  }

  /** Closes the tools the tour opened and goes back to its video. */
  async leaveTools() {
    if (!this.home) return;
    const { id, tabs } = this.home;
    this.home = null;
    this.app.switchTab(id);
    for (const tab of this.app.tabs) if (!tabs.includes(tab.id)) await this.app.closeTab(tab.id);
  }

  async start({ autoplay = false, index = 0 } = {}) {
    if (this.active) { this.go(index); return; }
    this.active = true;
    this.autoplay = autoplay;
    // Remember what the tour changes, to put it back at the end.
    this.saved = { ...this.app.settings() };
    // A tool in front keeps its tab: the tour's videos get one of their own.
    const front = this.app.tabs.find((x) => x.active);
    this.fromTool = front?.tool ? front.id : null;
    if (this.fromTool) this.app.newTab();
    this.savedDoc = this.app.getDoc();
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
    this.app.preview?.player.pause();
    await this.closeAll();
    await this.leaveTools();
    this.app.popups.inline = false;
    this.layer.classList.remove('active');
    this.layer.innerHTML = '';
    this.app.closeDocFrames?.();
    this.app.updateSettings({ ...this.saved, tutorialDone: true, tutorialOffered: true });
    if (this.app.getDoc() === this.tourDoc) this.app.setDoc(this.savedDoc, { silent: true });
    this.tourDoc = null;
    this.sampleId = null;
    if (this.fromTool) {
      const own = this.app.tabs.find((x) => x.active).id;
      this.app.switchTab(this.fromTool);
      await this.app.closeTab(own);
      this.fromTool = null;
    } else if (this.savedDoc && !this.savedStart) this.app.showStartPage(false);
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
      // 4 px around the target, but always inside the window (every edge is clamped).
      const r = target.getBoundingClientRect();
      const M = 4; const MIN = 12;
      const clamp = (value, max) => Math.min(Math.max(value, M), max - M);
      let left = clamp(r.left - 4, window.innerWidth); let top = clamp(r.top - 4, window.innerHeight);
      const right = clamp(r.right + 4, window.innerWidth); const bottom = clamp(r.bottom + 4, window.innerHeight);
      left = Math.min(left, right - MIN); top = Math.min(top, bottom - MIN);
      outline = `<div class="tour-outline" style="left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px"></div>`;
    }
    const last = this.index === STEPS.length - 1;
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
          <button class="button primary small" data-tour="next" title="${escapeHtml(t(last ? 'tutorial.done' : 'tutorial.next'))}">${escapeHtml(t(last ? 'tutorial.done' : 'tutorial.next'))}${icon('stepForward')}</button>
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
