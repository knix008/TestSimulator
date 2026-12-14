// Window-level UI: panels, views, home, app theme, language, status bar, notes, comments,
// document checker, keyboard and drag & drop.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t, setLang, getLang, applyI18n } from '../core/i18n.js';
import { STRINGS } from '../core/strings.js';
import { escapeHtml, debounce, formatTime, boundsOf } from '../core/util.js';
import { plainText, walkElements, findElement } from '../core/model.js';
import { renderScaled, measureFit } from '../render/render.js';
import { icon, flag, applyIcons } from './uiIcons.js';
import { CUSTOM_ID, readCustom, customKind, applyCustomVars } from '../shared/customTheme.js';
import { canvas } from './canvas.js';
import { sessions } from '../core/sessions.js';
import { goHome } from '../suite/suite.js';
import * as ops from './ops.js';
import { confirmBox, promptBox, toast, dialogOpen } from './dialogs.js';
import { renderSlidesList, renderOutline, renderSorter } from './slidesPanel.js';
import { isDesktop, windowControl, setBackendLanguage, invoke } from '../io/platform.js';
import { renderCommentsPane, newComment as collabNewComment } from '../db/comments.js';

const $ = (id) => document.getElementById(id);

export const ui = {
  homeOpen: false,
  leftTab: 'slides',
  rightTab: 'format',
  bottomTab: 'notes',

  // ── home / start page ──
  async showHome(on) {
    // In MyOfficeWorks the start screen is the program's one start page: the last document closed goes there.
    if (on && !sessions.count && goHome()) return;
    if (on && canvas.editing) canvas.endEdit();
    this.homeOpen = on;
    document.body.classList.toggle('home-open', on);
    $('start-page').hidden = !on;
    $('menubar-home').classList.toggle('is-on', on);
    $('menubar-home').setAttribute('aria-pressed', String(on));
    if (on) (await import('./startPage.js')).renderStartPage();
    else (await import('./startPage.js')).stopStartBg();
    this.updateEmpty();
    this.refreshChrome?.();
    if (!on) requestAnimationFrame(() => { canvas.fit(); if (canvas.needsRefit) canvas.render(); });
  },
  toggleHome() { this.showHome(!this.homeOpen); },
  updateEmpty() {
    const empty = !store.doc;
    $('empty-view').hidden = !empty;
    if (empty) {
      $('empty-view').innerHTML = `<img src="./assets/icon.png" alt=""><div style="font-size:20px;font-weight:700;color:var(--text-primary)">MyOfficeWorks</div><div>${escapeHtml(t('app.desc'))}</div>`
        + `<div style="display:flex;gap:8px"><button class="sp-btn primary" data-act="new">${icon('new')}${escapeHtml(t('cmd.new'))}</button><button class="sp-btn" data-act="open">${icon('open')}${escapeHtml(t('cmd.open'))}</button><button class="sp-btn" data-act="templates">${icon('template')}${escapeHtml(t('cmd.templates'))}</button><button class="sp-btn" data-act="aiGenerate">${icon('ai')}${escapeHtml(t('cmd.aiGenerate'))}</button></div>`;
      $('empty-view').querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => import('./commands.js').then((c) => c.run(b.dataset.act))));
    }
  },

  // ── views ──
  setView(v) {
    if (canvas.editing) canvas.endEdit();
    if (store.editingMaster && v !== 'master') { store.editingMaster = false; }
    store.view = v;
    $('sorter-view').hidden = v !== 'sorter';
    $('notes-page-view').hidden = v !== 'notes';
    if (v === 'sorter') renderSorter();
    if (v === 'notes') this.renderNotesPage();
    store.emit('slide');
    if (v === 'normal' && canvas.needsRefit) requestAnimationFrame(() => canvas.render());
    this.refreshChrome();
  },
  toggleMaster() {
    if (canvas.editing) canvas.endEdit();
    if (!store.editingMaster && store.doc?.masters) { const s = store.slide; store.masterRef = { master: s?.master, layout: s?.layout }; store._master = null; }   // package master: open on the current slide's layout
    store.editingMaster = !store.editingMaster;
    store.selection = [];
    if (store.editingMaster) { store.view = 'normal'; $('sorter-view').hidden = true; $('notes-page-view').hidden = true; toast(t('msg.closeMaster')); }
    store.emit('slide'); store.emit('selection');
    this.refreshChrome();
  },
  renderNotesPage() {
    const host = $('notes-page-view');
    const s = store.slide;
    if (!s) return;
    host.innerHTML = '';
    const page = document.createElement('div');
    page.className = 'np-page';
    page.appendChild(renderScaled(s, store.doc, 640, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) }));
    const notes = document.createElement('div');
    notes.className = 'np-notes';
    page.appendChild(notes);
    import('../textmore/notesUi.js').then((m) => m.mountNotesPage(notes, s.id));   // package textmore: rich notes with a formatting bar
    host.appendChild(page);
  },
  setLeftTab(tab) {
    this.leftTab = tab;
    $('left-stack')?._stack?.setActive?.('nav');   // the slides / outline / selection section is the one shown (activity bar)
    for (const b of document.querySelectorAll('#left-tabs .panel-tab')) b.classList.toggle('active', b.dataset.tab === tab);
    $('slides-list').hidden = tab !== 'slides';
    $('outline-view').hidden = tab !== 'outline';
    $('selection-pane').hidden = tab !== 'selection';   // package text: Selection Pane
    if (tab === 'outline') renderOutline(); else if (tab === 'selection') import('./selectionPane.js').then((m) => m.renderSelectionPane()); else renderSlidesList();
    if (!this.panelOpen('left')) this.togglePanel('left');
  },
  async showInspector(tab) {
    this.rightTab = tab;
    if (!this.panelOpen('right')) this.togglePanel('right');
    (await import('./inspector.js')).showTab(tab);
  },
  setBottomTab(tab) {
    this.bottomTab = tab;
    for (const b of document.querySelectorAll('#bottom-tabs .panel-tab')) b.classList.toggle('active', b.dataset.tab === tab);
    for (const pane of document.querySelectorAll('#bottom-panel .bottom-pane')) pane.hidden = pane.id !== `${tab}-pane`;
    document.dispatchEvent(new CustomEvent('msm-bottom-tab', { detail: tab }));
    if (tab === 'comments') this.renderComments();
    if (tab === 'checker') this.runChecker(false);
    if (!this.panelOpen('bottom')) this.togglePanel('bottom');
  },

  // ── panels ──
  panelOpen(side) { return !!settings.get('panels')[side]; },
  togglePanel(side, force) {
    const p = settings.get('panels');
    const open = force ?? !p[side];
    settings.patch('panels', { [side]: open });
    this.applyPanels();
  },
  applyPanels() {
    const p = settings.get('panels');
    $('left-panel').classList.toggle('folded', !p.left);
    $('right-panel').classList.toggle('folded', !p.right);
    $('bottom-panel').classList.toggle('folded', !p.bottom);
    // One minimum for both side panels (260), also for widths saved before it.
    document.documentElement.style.setProperty('--left-w', `${Math.max(260, p.leftW)}px`);
    document.documentElement.style.setProperty('--right-w', `${Math.max(260, p.rightW)}px`);
    document.documentElement.style.setProperty('--bottom-h', `${p.bottomH}px`);
    $('left-resize').classList.toggle('hidden', !p.left);
    $('right-resize').classList.toggle('hidden', !p.right);
    $('bottom-resize').classList.toggle('hidden', !p.bottom);
    for (const [side, id] of [['left', 'btn-panel-left'], ['bottom', 'btn-panel-bottom'], ['right', 'btn-panel-right']]) $(id).classList.toggle('on', !!p[side]);
    for (const b of document.querySelectorAll('[data-fold]')) {
      b.innerHTML = icon(b.dataset.fold === 'left' ? 'panelLeft' : b.dataset.fold === 'right' ? 'panelRight' : 'panelBottom');
      b.title = t('panel.fold');
    }
  },
  initPanels() {
    for (const [side, id, ic] of [['left', 'btn-panel-left', 'panelLeft'], ['bottom', 'btn-panel-bottom', 'panelBottom'], ['right', 'btn-panel-right', 'panelRight']]) {
      const b = $(id);
      b.innerHTML = icon(ic);
      b.title = t(`cmd.panel${side[0].toUpperCase()}${side.slice(1)}`);
      b.addEventListener('click', () => this.togglePanel(side));
    }
    for (const b of document.querySelectorAll('[data-fold]')) b.addEventListener('click', () => this.togglePanel(b.dataset.fold, false));
    for (const rail of document.querySelectorAll('.panel-rail')) rail.addEventListener('click', () => this.togglePanel(rail.closest('#left-panel') ? 'left' : 'right', true));
    $('bottom-tabs').addEventListener('click', (e) => { const tab = e.target.closest('.panel-tab'); if (tab) this.setBottomTab(tab.dataset.tab); });
    $('left-tabs').addEventListener('click', (e) => { const tab = e.target.closest('.panel-tab'); if (tab) this.setLeftTab(tab.dataset.tab); });
    $('right-tabs').addEventListener('click', (e) => { const tab = e.target.closest('.panel-tab'); if (tab) this.showInspector(tab.dataset.tab); });
    for (const h of document.querySelectorAll('.panel-resize')) {
      h.addEventListener('pointerdown', (e) => {
        const side = h.dataset.side;
        const p0 = { ...settings.get('panels') };
        const x0 = e.clientX, y0 = e.clientY;
        h.setPointerCapture(e.pointerId);
        h.classList.add('dragging');
        const mv = (ev) => {
          const p = { ...p0 };
          if (side === 'left') p.leftW = Math.max(260, Math.min(420, p0.leftW + ev.clientX - x0));
          if (side === 'right') p.rightW = Math.max(260, Math.min(480, p0.rightW - (ev.clientX - x0)));
          if (side === 'bottom') p.bottomH = Math.max(80, Math.min(500, p0.bottomH - (ev.clientY - y0)));
          settings.v.panels = p;
          this.applyPanels();
        };
        const up = () => { h.classList.remove('dragging'); h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); settings.save(); this.fitWindowMin(); };
        h.addEventListener('pointermove', mv);
        h.addEventListener('pointerup', up);
      });
    }
    this.applyPanels();
  },

  // ── theme / language ──
  setUiTheme(id) {
    const T = window.Themes;
    const root = document.documentElement;
    if (id === CUSTOM_ID) {
      // the user theme: its colours go on <html> inline (dialog / menu windows copy them)
      const colors = readCustom(settings.get('customTheme'));
      settings.set('uiTheme', CUSTOM_ID);
      applyCustomVars(colors, root);
      root.setAttribute('data-theme', CUSTOM_ID);
      root.setAttribute('data-theme-kind', customKind(colors));
    } else if (id === 'system') {
      // follow the OS light / dark setting (theme picker › System); re-applied when the OS changes
      settings.set('uiTheme', 'system');
      const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches !== false;
      const sysId = T.normalize(dark ? 'dark' : 'light');
      applyCustomVars(null, root);
      root.setAttribute('data-theme', sysId);
      root.setAttribute('data-theme-kind', T.kindOf(sysId));
      if (!this._sysWatch && window.matchMedia) {
        this._sysWatch = true;
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (settings.get('uiTheme') === 'system') this.setUiTheme('system'); });
      }
    } else {
      id = T.normalize(id);
      settings.set('uiTheme', id);
      applyCustomVars(null, root);
      root.setAttribute('data-theme', id);
      root.setAttribute('data-theme-kind', T.kindOf(id));
    }
    canvas.drawRulers();
    this.updateStatus();
  },
  nextUiTheme() { const cur = settings.get('uiTheme'); this.setUiTheme(cur === CUSTOM_ID || cur === 'system' ? window.Themes.next(document.documentElement.getAttribute('data-theme') || window.Themes.default) : window.Themes.next(cur)); },
  /** The theme id other windows (show, reading view) should use: 'system' resolved to the shown theme. */
  shownTheme() { const cur = settings.get('uiTheme'); return cur === 'system' ? document.documentElement.getAttribute('data-theme') : cur; },
  /** Saves the user theme's colours and switches to it. */
  setCustomTheme(colors) { settings.set('customTheme', readCustom(colors)); this.setUiTheme(CUSTOM_ID); },
  async setLanguage(lang) {
    settings.set('lang', lang);
    setLang(lang);
    setBackendLanguage(lang);
    applyI18n();
    (await import('./menus.js')).buildMenubar();
    (await import('./toolbar.js')).buildToolbar();
    (await import('./formatBar.js')).buildFormatBar();
    $('notes-editor').dataset.placeholder = t('notes.placeholder');
    store.emit('slide');
    store.emit('selection');
    if (this.homeOpen) (await import('./startPage.js')).renderStartPage();
    (await import('./inspector.js')).refreshInspector();
    this.updateStatus();
    this.fitWindowMin();
  },

  // ── status bar ──
  updateStatus() {
    const d = store.doc;
    const s = store.slide;
    $('st-slide').innerHTML = d ? `${icon('slide')}${escapeHtml(store.editingMaster ? t('st.master') : t('st.slide', { n: store.slideIndex + 1, total: d.slides.length }))}` : '';
    const n = store.selection.length;
    $('st-sel').textContent = d ? (n ? t('st.sel', { n }) : t('st.noSel')) : '';
    $('st-theme').innerHTML = d ? `${icon('theme')}${escapeHtml(getLang() === 'ko' ? (window.__deckThemeName?.(d.theme.id) || d.theme.name) : d.theme.name)}` : '';
    const where = store.dbRef ? `${icon('db')}${escapeHtml(t('st.db'))}` : store.filePath ? `${icon('document')}${escapeHtml(store.filePath.split(/[\\/]/).pop())}` : `${icon('document')}${escapeHtml(t('st.local'))}`;
    $('st-storage').innerHTML = d ? where : '';
    $('st-saved').textContent = d ? (store.dirty ? t('st.unsaved') : t('st.saved')) : '';
    $('st-lang').innerHTML = `${flag(getLang())}${getLang() === 'ko' ? '한국어' : 'English'}`;
    const z = Math.round(canvas.zoom * 100);
    $('st-zoom').value = z;
    $('st-zoom-val').textContent = `${z}%`;
    $('st-view').innerHTML = `${icon(store.view === 'sorter' ? 'sorter' : store.view === 'notes' ? 'notes' : 'slide')}${escapeHtml(t(store.view === 'sorter' ? 'cmd.viewSorter' : store.view === 'notes' ? 'cmd.viewNotes' : 'cmd.viewNormal'))}`;
    const name = d ? (d.title || (store.filePath ? store.filePath.split(/[\\/]/).pop() : t('untitled'))) : '';
    $('titlebar-file').textContent = d ? `${name}${store.dirty ? ' •' : ''}` : '';
    document.title = d ? `${name}${store.dirty ? ' •' : ''} — MyOfficeWorks` : 'MyOfficeWorks';
    void s;
  },
  setAiStatus(state, info = '') {
    const el = $('st-ai');
    el.innerHTML = `<span class="ai-dot ${state === 'ok' ? 'ok' : state === 'bad' ? 'bad' : ''}"></span>${escapeHtml(state === 'ok' ? t('st.aiOk') : state === 'bad' ? t('st.aiBad') : t('st.aiUnknown'))}`;
    el.title = info;
  },
  initStatus() {
    $('st-zoom').addEventListener('input', (e) => canvas.setZoom(Number(e.target.value) / 100));
    $('st-zoom-in').addEventListener('click', () => canvas.setZoom(canvas.zoom * 1.2));
    $('st-zoom-out').addEventListener('click', () => canvas.setZoom(canvas.zoom / 1.2));
    $('st-fit').innerHTML = icon('fit');
    $('st-fit').title = t('cmd.zoomFit');
    $('st-fit').addEventListener('click', () => canvas.fit());
    $('st-lang').addEventListener('click', () => this.setLanguage(getLang() === 'ko' ? 'en' : 'ko'));
    $('st-ai').addEventListener('click', () => this.showInspector('ai'));
    $('st-storage').addEventListener('click', () => import('../db/library.js').then((m) => m.openLibrary()));
    $('st-view').addEventListener('click', () => this.setView(store.view === 'sorter' ? 'normal' : 'sorter'));
    canvas.on('zoom', () => this.updateStatus());
  },

  // ── notes ──
  initNotes() {
    // package textmore: rich speaker notes (bold / italic / lists / size / colour / links) with a formatting bar
    return import('../textmore/notesUi.js').then((m) => m.initRichNotes());
  },

  // ── comments ──
  // (package collab: threads, replies, @mentions, filter … in db/comments.js)
  renderComments() { renderCommentsPane($('comments-pane')); },
  newComment() { collabNewComment(); },

  // ── document checker (accessibility / readability) ──
  runChecker(showPanel = true) {
    if (showPanel) { this.setBottomTab('checker'); return; }
    const pane = $('checker-pane');
    const d = store.doc;
    if (!d) return;
    // the accessibility checker with Fix actions (package proof); the code below is the fallback
    if (window.__msmA11yChecker) { window.__msmA11yChecker(pane); return; }   // set by proof/proofInit.js (loaded at boot)
    const out = [];
    d.slides.forEach((s, i) => {
      const n = i + 1;
      const title = s.elements.find((e) => e.placeholder === 'title');
      if (title && !plainText(title.text).trim() && s.layout !== 'blank') out.push({ sev: 'warning', msg: t('msg.checkEmptyTitle', { n }), slide: s.id, el: title.id });
      let words = 0;
      walkElements(s.elements, (e) => {
        const b = boundsOf([e]);
        if (b.x + b.w < 0 || b.y + b.h < 0 || b.x > d.size.w || b.y > d.size.h) out.push({ sev: 'warning', msg: t('msg.checkOffSlide', { n, name: e.name || e.type }), slide: s.id, el: e.id });
        if (e.type === 'image' && e.media && !e.name) out.push({ sev: 'info', msg: t('msg.checkNoAlt', { n }), slide: s.id, el: e.id });
        if (e.text) {
          const txt = plainText(e.text);
          words += txt.split(/\s+/).filter(Boolean).length;
          if (e.text.fit && e.text.fit < 0.6) out.push({ sev: 'warning', msg: t('msg.checkOverflow', { n, name: e.name || e.type }), slide: s.id, el: e.id });
          for (const p of e.text.paragraphs) for (const r of p.runs) if (r.text.trim() && r.size && r.size * (e.text.fit || 1) < 12 && d.size.preset && !/a4|letter|card|postcard|poster|a3/.test(d.size.preset)) { out.push({ sev: 'info', msg: t('msg.checkSmallFont', { n, size: Math.round(r.size * (e.text.fit || 1)) }), slide: s.id, el: e.id }); return; }
        }
      });
      if (words > 140 && !/a4|letter|poster|a3/.test(d.size.preset || '')) out.push({ sev: 'info', msg: t('msg.checkTooMuch', { n, words }), slide: s.id });
    });
    pane.innerHTML = '';
    if (!out.length) { pane.innerHTML = `<div class="chk-item"><span class="sev">${icon('check')}</span>${escapeHtml(t('msg.checkOk'))}</div>`; return; }
    for (const it of out) {
      const row = document.createElement('div');
      row.className = 'chk-item';
      row.innerHTML = `<span class="sev">${icon(it.sev === 'warning' ? 'warning' : 'info')}</span><span>${escapeHtml(it.msg)}</span>`;
      row.addEventListener('click', () => { store.goto(it.slide); if (it.el) store.select([it.el]); });
      pane.appendChild(row);
    }
  },

  // ── misc commands ──
  async deleteSlidesConfirm() {
    const ids = store.slideSelection.length ? store.slideSelection : [store.slideId];
    if (store.doc.slides.length <= 1) { toast(t('msg.cantDeleteLast')); return; }
    if (ids.length > 1 && !(await confirmBox(t('dlg.deleteSlides', { n: ids.length })))) return;
    ops.deleteSlides(ids);
  },
  moveSlide(dir) {
    const ids = store.slideSelection.length ? store.slideSelection : [store.slideId];
    const idxs = ids.map((id) => store.doc.slides.findIndex((s) => s.id === id));
    const to = dir < 0 ? Math.max(0, Math.min(...idxs) - 1) : Math.min(store.doc.slides.length, Math.max(...idxs) + 2);
    ops.moveSlides(ids, to);
  },
  async addSectionPrompt() {
    const n = await promptBox(t('msg.sectionName'), t('msg.newSection'), { title: t('cmd.addSection'), icon: 'section' });
    if (n) ops.addSection(n);
  },
  async stepFontSize(dir) {
    const STEPS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96, 120, 144];
    const e = store.selected().find((x) => x.text);
    const cur = e?.text?.paragraphs?.[0]?.runs?.[0]?.size || 18;
    const next = dir > 0 ? STEPS.find((s) => s > cur) || cur + 12 : [...STEPS].reverse().find((s) => s < cur) || Math.max(4, cur - 2);
    (await import('./commands.js')).textFormat({ size: next });
  },

  refreshChrome: null,

  // ── window ──
  initWindow() {
    document.body.classList.toggle('frameless', isDesktop);
    $('win-min').addEventListener('click', () => windowControl('min'));
    $('win-max').addEventListener('click', () => windowControl('max'));
    $('win-close').addEventListener('click', () => windowControl('close'));
    $('menubar').addEventListener('dblclick', (e) => { if (e.target === $('menubar') || e.target.closest('#titlebar-file, .app-brand')) windowControl('max'); });
    if (isDesktop) {
      const w = window.__TAURI__.window.getCurrentWindow();
      const upd = async () => { try { document.body.classList.toggle('maximized', await w.isMaximized()); } catch { /* */ } };
      w.onResized(debounce(() => { upd(); this.savePlace(); }, 200));
      w.onMoved(debounce(() => this.savePlace(), 400));
      upd();
      // macOS / Linux: app-region: drag (CSS) moves the frameless window only in WebView2
      if (!/Windows/i.test(navigator.userAgent)) {
        $('menubar').addEventListener('mousedown', (e) => {
          if (e.button !== 0 || e.detail > 1 || e.target.closest('button, input, select, textarea, a, .menubar-panels')) return;
          e.preventDefault();
          w.startDragging().catch(() => {});
        });
      }
      // bottom-right size marker: the OS resizes the window (minimum size and snapping stay intact)
      $('win-resize-grip')?.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || document.body.classList.contains('maximized')) return;
        e.preventDefault();
        w.startResizeDragging('SouthEast').catch(() => {});
      });
    }
  },
  async savePlace() {
    if (!isDesktop) return;
    try {
      const w = window.__TAURI__.window.getCurrentWindow();
      const max = await w.isMaximized();
      const f = await w.scaleFactor();
      const pos = (await w.outerPosition()).toLogical(f), size = (await w.innerSize()).toLogical(f);
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim();
      const theme = document.documentElement.getAttribute('data-theme-kind') === 'light' ? 'light' : 'dark';
      await invoke('window_place_save', { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized: max, background: /^#[0-9a-f]{6}$/i.test(bg) ? bg : null, theme });
    } catch { /* */ }
  },
  /** Minimum window width = the toolbar's own width (nothing may ever be clipped). */
  async fitWindowMin() {
    // the same minimum in every language (user rule 2026-12-05): each bar's width is taken with the wider of the
    // Korean / English label of every text on it (measured in the text's own font, without drawing the bars again)
    const need2 = barNeed($('format-bar')) + langExtra($('format-bar'));   // the second tool bar (formatBar.js) must never be cut either
    const bar = $('toolbar');
    // every item with its margins, the gaps between them, the bar's padding and border (package start: was short by ~35 px)
    const bcs = getComputedStyle(bar);
    const kids = [...bar.children].filter((c) => c.getClientRects().length);
    let need = parseFloat(bcs.paddingLeft) + parseFloat(bcs.paddingRight) + parseFloat(bcs.borderLeftWidth) + parseFloat(bcs.borderRightWidth) + (parseFloat(bcs.columnGap) || 0) * Math.max(0, kids.length - 1) + 2;
    for (const c of kids) { const s = getComputedStyle(c); need += (c.classList.contains('toolbar-spacer') ? 8 : c.getBoundingClientRect().width) + parseFloat(s.marginLeft) + parseFloat(s.marginRight); }
    // the menu bar folds (icon-only menus, then »): it needs only its fixed parts (package start)
    need += langExtra(bar);
    const needMb = (await import('./menubarFit.js')).menubarMinWidth() + langExtra($('menubar'));
    const minW = Math.ceil(Math.max(need, need2, needMb, 1100));
    document.documentElement.style.setProperty('--min-app-w', `${minW}px`);
    if (isDesktop) {
      // the shell adds the frameless window's invisible borders and puts a smaller window (Snap, other programs)
      // back to this size (src-tauri main.rs set_main_min_size)
      try { await invoke('set_main_min_size', { width: minW, height: 640 }); } catch (e) { console.warn('min size', e); }
    }
    return minW;
  },
};

let measureCtx = null;
/** How much wider `root` gets in its widest language. Every translated label (data-l10n="<key>" where it is built,
 *  data-i18n in the page) is measured in each language in its own font; its button's width is then its fixed parts
 *  (padding, border, icon, gaps) + the text, never under the button's CSS min-width. */
function langExtra(root) {
  if (!root || !root.getClientRects().length) return 0;
  measureCtx ||= document.createElement('canvas').getContext('2d');
  let extra = 0;
  for (const el of root.querySelectorAll('[data-l10n], [data-i18n]')) {
    const pair = STRINGS[el.dataset.l10n || el.dataset.i18n];
    if (!pair || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const ls = parseFloat(cs.letterSpacing) || 0;
    const textW = (s) => measureCtx.measureText(s).width + ls * [...s].length;
    const box = el.closest('button') || el;
    const bs = getComputedStyle(box);
    let fixed = 0;
    if (box !== el) {
      const kids = [...box.children].filter((c) => c.getClientRects().length);
      fixed = parseFloat(bs.paddingLeft) + parseFloat(bs.paddingRight) + parseFloat(bs.borderLeftWidth) + parseFloat(bs.borderRightWidth) + (parseFloat(bs.columnGap) || 0) * Math.max(0, kids.length - 1);
      for (const c of kids) if (c !== el && !c.contains(el)) { const k = getComputedStyle(c); fixed += c.getBoundingClientRect().width + parseFloat(k.marginLeft) + parseFloat(k.marginRight); }
    }
    const minW = parseFloat(bs.minWidth) || 0;
    const widthFor = (s) => Math.max(minW, fixed + textW(s));
    const now = box.getBoundingClientRect().width;
    extra += Math.max(0, Math.max(widthFor(pair[0]), widthFor(pair[1])) - now);
  }
  return extra;
}

/** Width a tool bar needs: its items with margins, gaps, padding and border. */
function barNeed(bar) {
  if (!bar || !bar.getClientRects().length) return 0;
  const bcs = getComputedStyle(bar);
  const kids = [...bar.children].filter((c) => c.getClientRects().length);
  let need = parseFloat(bcs.paddingLeft) + parseFloat(bcs.paddingRight) + parseFloat(bcs.borderLeftWidth) + parseFloat(bcs.borderRightWidth) + (parseFloat(bcs.columnGap) || 0) * Math.max(0, kids.length - 1) + 2;
  for (const c of kids) { const s = getComputedStyle(c); need += c.getBoundingClientRect().width + parseFloat(s.marginLeft) + parseFloat(s.marginRight); }
  return need;
}
export function bindStoreToUi() {
  const upd = debounce(() => ui.updateStatus(), 30);
  store.on('change', upd); store.on('slide', upd); store.on('selection', upd); store.on('dirty', upd); store.on('doc', () => { upd(); ui.updateEmpty(); });
  store.on('slide', () => { if (ui.bottomTab === 'comments') ui.renderComments(); if (store.view === 'notes') ui.renderNotesPage(); });
  store.on('change', () => { if (ui.bottomTab === 'comments') ui.renderComments(); canvas.drawRulers(); });
  canvas.on('comment', () => ui.setBottomTab('comments'));
}

export { applyIcons };
