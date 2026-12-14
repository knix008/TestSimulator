// Tutorial: a guided tour that runs the real app, chapter by chapter, through
// every feature — the start page, vaults and the file list, writing (live
// preview, formatting, reading view), links and backlinks, the graph, tags,
// search, bookmarks, properties, splits and canvases, daily notes, templates,
// file recovery, workspaces, slides, export and print, customizing, help.
//
// It works on a vault of its own that lives only in memory (the guide sample),
// so the user's vaults are never touched; the vault that was open before comes
// back at the end, and the theme, language and other settings it changes are
// put back. While it runs, popups open inside the main window (so a screen
// recording shows them). A card at the bottom right shows the step with
// previous / next, auto play, a chapter list and exit; the part of the window
// the step is about is outlined.
import { escapeHtml, pointerDrag } from './dom.js';
import { icon } from '../icons.js';
import { getLanguage, t } from '../i18n.js';
import { buildSampleVault } from '../domain/samples.js';
import { BrowserVault } from '../platform/vault.js';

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
/** The guide sample's notes, by language. */
const NOTE = {
  start: () => (ko() ? '시작하기.md' : 'Start here.md'),
  links: () => (ko() ? '링크와 백링크.md' : 'Links and backlinks.md'),
  format: () => (ko() ? '서식 모음.md' : 'Formatting.md'),
  math: () => (ko() ? '수식과 다이어그램.md' : 'Math and diagrams.md'),
  canvas: () => (ko() ? '캔버스 예제.canvas' : 'Canvas example.canvas'),
  slides: () => (ko() ? '슬라이드 예제.md' : 'Slides example.md'),
};

export const CHAPTERS = ['start', 'vault', 'write', 'link', 'organize', 'views', 'tools', 'share', 'customize', 'help'];

/**
 * Steps. `target`: what the step outlines (selector); `run(a)` puts the app in
 * the state the step shows; `dwell`: how long auto play stays (ms).
 */
export const STEPS = [
  // ── start page
  { id: 'welcome', chapter: 'start', target: '.start-card-hero', run: (a) => a.start() },
  { id: 'home', chapter: 'start', target: '#menubar [data-home]', dwell: 5000, run: (a) => a.start() },
  { id: 'startActions', chapter: 'start', target: '.start-card.actions', run: (a) => a.start() },
  { id: 'samples', chapter: 'start', target: '.start-card.samples', run: (a) => a.start() },
  { id: 'recent', chapter: 'start', target: '.start-card.recent', run: (a) => a.start() },
  { id: 'background', chapter: 'start', target: '#start-page', dwell: 7000, async run(a) {
    await a.start();
    for (const kind of ['mindmap', 'tree', 'editor']) { a.app.updateSettings({ animation: kind, backgroundKind: 'animated' }); await sleep(1300); }
  } },
  // ── vaults and files
  { id: 'vault', chapter: 'vault', target: '#workspace', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.start()); } },
  { id: 'files', chapter: 'vault', target: '#left-panel', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.start()); a.actions.showLeft('files'); } },
  { id: 'manageVaults', chapter: 'vault', target: '.web-popup-vaults', async run(a) { await a.vault(); a.popup(() => a.app.run('manageVaults'), 'vaults'); } },
  { id: 'quickSwitcher', chapter: 'vault', target: '.web-popup-switcher', dwell: 6000, async run(a) { await a.vault(); a.popup(() => a.app.run('quickSwitcher'), 'switcher'); } },
  { id: 'palette', chapter: 'vault', target: '.web-popup-palette', dwell: 6000, async run(a) { await a.vault(); a.popup(() => a.app.run('commandPalette'), 'palette'); } },
  { id: 'newNote', chapter: 'vault', target: '[data-command="newNote"]', async run(a) { await a.vault(); await a.open(NOTE.start()); } },
  // ── writing
  { id: 'livePreview', chapter: 'write', target: '#view-host', dwell: 7000, async run(a) { await a.vault(); const v = await a.open(NOTE.format()); v?.setMode?.('live'); } },
  { id: 'formatToolbar', chapter: 'write', target: '#view-host .md-bar:not([hidden])', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.format()); } },
  { id: 'slash', chapter: 'write', target: '#view-host', dwell: 7000, async run(a) {
    await a.vault(); const v = await a.open(NOTE.format());
    const e = v?.editor; if (!e) return;
    e.setSelection({ line: e.lines.length - 1, ch: e.lines[e.lines.length - 1].length });
    e.focus?.();
    e.replaceSelection('\n/');
    e.suggestCheck?.();
    // The menu stays while the step shows; leaving the step takes the typed text back out.
    return () => { e.closeSuggestion?.(); e.undo?.(); };
  } },
  { id: 'insertMenu', chapter: 'write', target: '.web-popup-menu', async run(a) { await a.vault(); await a.open(NOTE.format()); a.popup(() => a.app.run('insertMenu', { anchor: a.app.anchorBelow(q('#view-host .md-bar:not([hidden]) [data-md="insertMenu"]') ?? q('#view-host')) }), 'menu'); } },
  { id: 'pictures', chapter: 'write', target: '#view-host', dwell: 7000, async run(a) {
    await a.vault(); const v = await a.open(NOTE.start());
    // The sized table of the start note in view, with the picture above it.
    const e = v?.editor; if (!e) return;
    const line = e.lines.findIndex((l) => /^<!-- table/.test(l));
    if (line >= 0) { e.revealLine(Math.max(0, line - 8), 0, { select: false }); q('#view-host .md-editor')?.blur(); }
  } },
  { id: 'reading', chapter: 'write', target: '#view-host', dwell: 6000, async run(a) { await a.vault(); const v = await a.open(NOTE.math()); v?.setMode?.('reading'); } },
  { id: 'source', chapter: 'write', target: '#view-host', async run(a) { await a.vault(); const v = await a.open(NOTE.math()); v?.setMode?.('source'); await sleep(1500); v?.setMode?.('live'); } },
  { id: 'find', chapter: 'write', target: '#view-host', async run(a) { await a.vault(); await a.open(NOTE.format()); await a.app.run('replace'); } },
  // Multiple cursors: every occurrence of a word of the list selected at once (as Ctrl+Shift+D does).
  { id: 'multiCursor', chapter: 'write', target: '#view-host', dwell: 6000, async run(a) {
    await a.vault(); const v = await a.open(NOTE.start()); v?.setMode?.('live'); await sleep(200);
    const e = v?.editor; if (!e) return undefined;
    const first = e.lines.findIndex((l) => /^\s*[-*] /.test(l));
    if (first < 0) return undefined;
    // The word of the list lines found most often near them (2 to 6 times), so the selections share the screen.
    const near = e.lines.slice(first, first + 12).join('\n');
    const count = (w) => near.split(w).length - 1;
    let best = null;
    for (let line = first; line < first + 12 && line < e.lines.length; line++) {
      for (const m of e.lines[line].matchAll(/[\p{L}\p{N}]{2,}/gu)) {
        const n = count(m[0]);
        if (n >= 2 && n <= 6 && (!best || n > best.n)) best = { n, line, ch: m.index + 1 };
      }
    }
    e.focus();
    e.revealLine(Math.max(0, first - 4), 0, { select: false });
    if (best) { e.setSelection({ line: best.line, ch: best.ch }, undefined, { scroll: false }); e.selectAllOccurrences(); }
    return () => e.clearCursors?.();
  } },
  // ── links
  { id: 'wikilinks', chapter: 'link', target: '#view-host', dwell: 7000, async run(a) { await a.vault(); const v = await a.open(NOTE.links()); v?.setMode?.('live'); } },
  { id: 'backlinks', chapter: 'link', target: '#right-panel', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.start()); a.actions.showRight('backlinks'); } },
  { id: 'outgoing', chapter: 'link', target: '#right-panel', async run(a) { await a.vault(); await a.open(NOTE.start()); a.actions.showRight('outgoing'); } },
  { id: 'graph', chapter: 'link', target: '#view-host', dwell: 8000, async run(a) { await a.vault(); await a.actions.openGraph(); } },
  { id: 'graphSettings', chapter: 'link', target: '.web-popup-graphsettings', dwell: 6000, async run(a) { await a.vault(); await a.actions.openGraph(); a.popup(() => a.app.run('graphSettings'), 'graphsettings'); } },
  { id: 'localGraph', chapter: 'link', target: '#right-panel', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.links()); a.actions.showRight('localgraph'); } },
  // ── organizing
  { id: 'tags', chapter: 'organize', target: '#left-panel', async run(a) { await a.vault(); await a.open(NOTE.start()); a.actions.showLeft('tags'); } },
  { id: 'search', chapter: 'organize', target: '#left-panel', dwell: 7000, async run(a) { await a.vault(); await a.open(NOTE.start()); a.actions.showSearch(ko() ? '링크' : 'link'); } },
  { id: 'bookmarks', chapter: 'organize', target: '#left-panel', async run(a) { await a.vault(); await a.open(NOTE.start()); if (!a.app.session.isBookmarked(NOTE.start())) a.actions.bookmarkActive(); a.actions.showLeft('bookmarks'); } },
  { id: 'properties', chapter: 'organize', target: '#right-panel', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.start()); a.actions.showRight('properties'); } },
  { id: 'inspector', chapter: 'organize', target: '#right-panel', dwell: 6000, async run(a) {
    await a.vault(); const v = await a.open(NOTE.format()); a.actions.showRight('inspector');
    const e = v?.editor; if (!e) return;
    const line = e.lines.findIndex((l) => /^\|/.test(l));
    if (line >= 0) { e.setSelection({ line: line + 2, ch: 3 }); a.app.selectionChanged?.(v); }
  } },
  { id: 'outline', chapter: 'organize', target: '#right-panel', async run(a) { await a.vault(); await a.open(NOTE.format()); a.actions.showRight('outline'); } },
  // ── views
  { id: 'split', chapter: 'views', target: '#view-host', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.start()); await a.app.run('splitRight'); await a.open(NOTE.links()); } },
  { id: 'canvas', chapter: 'views', target: '#view-host', dwell: 7000, async run(a) { await a.vault(); await a.open(NOTE.canvas()); } },
  { id: 'bases', chapter: 'views', target: '#view-host', dwell: 7000, async run(a) { await a.vault(); await a.open(ko() ? '노트 목록.base' : 'Note list.base'); } },
  { id: 'tabs', chapter: 'views', target: '#view-host', async run(a) { await a.vault(); await a.open(NOTE.start()); await a.open(NOTE.format(), { newLeaf: true }); await a.open(NOTE.math(), { newLeaf: true }); } },
  // Stacked tabs: the same three tabs side by side, each covered one a strip with its title.
  { id: 'stackedTabs', chapter: 'views', target: '#view-host', dwell: 6000, async run(a) {
    await a.vault(); await a.open(NOTE.start()); await a.open(NOTE.format(), { newLeaf: true }); await a.open(NOTE.math(), { newLeaf: true });
    const ws = a.app.workspace;
    const leaf = ws.activeLeaf;
    if (leaf && !leaf.stacked) ws.toggleStack(leaf.id);
    return () => { if (leaf?.stacked) ws.toggleStack(leaf.id); };
  } },
  // ── tools
  { id: 'daily', chapter: 'tools', target: '#view-host', async run(a) { await a.vault(); await a.app.run('dailyNote'); } },
  { id: 'templates', chapter: 'tools', target: '.web-popup-templates', async run(a) { await a.vault(); await a.open(NOTE.start()); a.popup(() => a.app.run('insertTemplate'), 'templates'); } },
  { id: 'recovery', chapter: 'tools', target: '.web-popup-recovery', async run(a) { await a.vault(); await a.open(NOTE.start()); a.popup(() => a.app.run('recovery'), 'recovery'); } },
  { id: 'workspaces', chapter: 'tools', target: '.web-popup-menu', async run(a) { await a.vault(); await a.open(NOTE.start()); a.popup(() => a.app.run('workspaceMenu', { anchor: a.app.anchorBelow(q('#menubar [data-menu="tools"]')) }), 'menu'); } },
  { id: 'slides', chapter: 'tools', target: '#presentation', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.slides()); await a.app.run('slides'); } },
  // Data: a table's context menu sorts it by a column; a chart window draws it (as many windows as wanted).
  { id: 'sortData', chapter: 'tools', target: '.web-popup-menu', dwell: 6000, async run(a) {
    await a.vault(); const v = await a.open(NOTE.format()); v?.setMode?.('live'); await sleep(200);
    await a.popup(() => a.app.dataMenuAt(v, ko() ? '사과' : 'Apple'), 'menu');
  } },
  { id: 'chartWindow', chapter: 'tools', target: '.web-popup-chart', dwell: 7000, async run(a) {
    await a.vault(); const v = await a.open(NOTE.format()); v?.setMode?.('live'); await sleep(200);
    await a.popup(() => a.app.chartOfTable(v, ko() ? '사과' : 'Apple'), 'chart');
    await until(() => q('.web-popup-chart iframe')?.contentDocument?.querySelector('.cw-svg svg'));
  } },
  // ── sharing
  { id: 'export', chapter: 'share', target: '.web-popup-export', dwell: 7000, async run(a) { a.stopPresentation(); await a.vault(); await a.open(NOTE.start()); a.popup(() => a.app.run('exportMenu', { anchor: a.app.anchorBelow(q('[data-command="exportMenu"]')) }), 'menu'); await sleep(900); await a.closeMenus(); a.popup(() => a.app.run('exportSite'), 'export'); } },
  { id: 'print', chapter: 'share', target: '.web-popup-print', async run(a) { await a.vault(); await a.open(NOTE.math()); a.popup(() => a.app.run('print'), 'print'); } },
  // ── customizing
  { id: 'theme', chapter: 'customize', target: '[data-command="theme"]', dwell: 6000, async run(a) { await a.vault(); await a.open(NOTE.start()); for (let i = 0; i < 3; i += 1) { await a.app.run('theme'); await sleep(900); } } },
  { id: 'language', chapter: 'customize', target: '[data-command="language"]', async run(a) { await a.vault(); } },
  { id: 'panels', chapter: 'customize', target: '#workspace', dwell: 6000, async run(a) { await a.vault(); await a.app.run('leftPanel'); await sleep(800); await a.app.run('leftPanel'); await a.app.run('rightPanel'); await sleep(800); await a.app.run('rightPanel'); } },
  // The bottom panel: open tasks of the vault, then the links that go nowhere, then the log.
  { id: 'bottomPanel', chapter: 'customize', target: '#bottom-panel', dwell: 6000, async run(a) {
    await a.vault(); a.app.updateSettings({ showBottomPanel: true, bottomPane: 'tasks' }); await sleep(1500);
    a.app.updateSettings({ bottomPane: 'unresolved' }); await sleep(1500); a.app.updateSettings({ bottomPane: 'tasks' });
  } },
  { id: 'settings', chapter: 'customize', target: '.web-popup-settings', async run(a) { await a.vault(); a.popup(() => a.app.popups.open('settings', { tab: 'editor' }), 'settings'); } },
  { id: 'plugins', chapter: 'customize', target: '.web-popup-settings', async run(a) { await a.vault(); a.popup(() => a.app.popups.open('settings', { tab: 'plugins' }), 'settings'); } },
  { id: 'hotkeys', chapter: 'customize', target: '.web-popup-hotkeys', async run(a) { await a.vault(); a.popup(() => a.app.run('hotkeys'), 'hotkeys'); } },
  // ── help
  { id: 'about', chapter: 'help', target: '.web-popup-about', async run(a) { await a.vault(); a.popup(() => a.app.run('about'), 'about'); } },
  // The tutorial document window: a frame here, so that a recording shows it (an OS window of its own otherwise).
  { id: 'tutorialDoc', chapter: 'help', target: '.web-popup-doc', dwell: 7000, async run(a) {
    await a.vault(); a.app.showStartPage(true); await sleep(300);
    await a.popup(() => a.app.openDocWindow('tutorial'), 'doc');
    const doc = () => q('.web-popup-doc iframe')?.contentDocument?.querySelector('.viewer-frame')?.contentDocument;
    await until(() => doc()?.querySelector('h1'));
  } },
  { id: 'finish', chapter: 'help', target: '[data-command="tutorial"]', run: (a) => a.vault() },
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
    this.vault = null;
  }

  state() {
    return { active: this.active, index: this.index, busy: this.busy, autoplay: this.autoplay, total: STEPS.length, id: STEPS[this.index]?.id };
  }

  /** Everything a step's `run` uses. */
  helpers() {
    const app = this.app;
    const tutorial = this;
    const actions = window.__mymdshare?.actions ?? {};
    return {
      app,
      actions,
      async start() { await tutorial.closeAll(); tutorial.stopPresentation(); app.showStartPage(true); await sleep(250); },
      /** The tour's own vault (in memory only), open with the workspace showing. */
      async vault() {
        await tutorial.closeAll();
        tutorial.stopPresentation();
        if (!tutorial.vault || app.session?.vault !== tutorial.vault) {
          const L = getLanguage();
          const { name, files } = buildSampleVault('guide', L);
          const vault = new BrowserVault(`tutorial-${L}`, name, { persist: false });
          for (const [path, text] of Object.entries(files)) await vault.write(path, text);
          tutorial.vault = vault;
          await actions.openVaultEntry({ id: vault.id, kind: 'browser', name, vault, temporary: true }, { start: NOTE.start() });
        }
        if (app.state.showStart) app.showStartPage(false);
        await sleep(150);
        return app.session;
      },
      /** Opens a note of the tour's vault (one pane only, unless newLeaf). */
      async open(path, { newLeaf = false } = {}) {
        if (!newLeaf) {
          const ws = app.workspace;
          // Back to one pane with one tab, so each step starts the same way.
          if (ws.leaves().length > 1 || ws.allTabs().length > 1) await ws.closeAll();
        }
        const view = await actions.openFile(path, { newLeaf });
        await sleep(200);
        return view;
      },
      popup(open, kind) { Promise.resolve(open()).catch(() => {}); return until(() => q(`.web-popup-${kind}`) && getComputedStyle(q(`.web-popup-${kind}`)).visibility !== 'hidden'); },
      closeMenus: () => tutorial.closeAll(),
      stopPresentation: () => tutorial.stopPresentation(),
      ko,
    };
  }

  stopPresentation() {
    const slides = window.__mymdshare?.slides?.();
    if (slides?.active) slides.stop();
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
    this.savedVault = this.app.state.vaultEntry;
    this.savedPath = this.app.activePath();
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
    const leave = this.leave; this.leave = null;
    try { leave?.(); } catch (error) { console.error('tutorial leave', error); }
    await this.closeAll();
    this.app.popups.inline = false;
    this.layer.classList.remove('active');
    this.layer.innerHTML = '';
    this.stopPresentation();
    this.app.closeDocFrames?.();
    const actions = window.__mymdshare?.actions ?? {};
    if (this.vault && this.app.session?.vault === this.vault) await actions.closeVault?.({ keepStart: true });
    this.vault = null;
    const restore = { ...this.saved, tutorialDone: true, tutorialOffered: true };
    this.app.updateSettings(restore);
    if (this.savedVault && !this.savedVault.temporary) {
      try {
        await actions.openVaultEntry(this.savedVault);
        if (this.savedPath) await actions.openFile(this.savedPath);
        if (this.savedStart) this.app.showStartPage(true);
      } catch { this.app.showStartPage(true); }
    } else this.app.showStartPage(true);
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
    const leave = this.leave; this.leave = null;
    try { leave?.(); } catch (error) { console.error('tutorial leave', error); }
    try {
      const after = await step.run(this.helpers());
      if (typeof after === 'function') this.leave = after;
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

