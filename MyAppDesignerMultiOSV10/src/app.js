// Main window: the menu bar (it is the title bar), the toolbar with the drawing tools, the open
// designs as tabs, the left panel (pages, layers, assets), the infinite canvas, the right panel
// (Design, Prototype, Inspect, Comments, Version history), the bottom panel (local variables) and
// the status bar. The start page, backgrounds, settings, menus, shortcuts, popups, the prototype
// player, the tutorial and the session are wired here; the work itself lives in editor/ and files.js.
import { getCurrentWebview } from './platform/tauriapi.js';
import {
  activeTab, anchorAt, anchorBelow, app, appWindow, APP_ICON, ask, change, desktop, docName, measure, notify, popups, prompt, resolvedOf, root, selNodes, showError, state, t, toScreen, VERSION,
} from './core.js';
import { commands, commandEnabled, commandTip, MENU_ICONS, MENUS, menuItems, PLAIN_SHORTCUTS, run, SHORTCUTS, SUBMENUS, TITLE_PANEL_TOGGLES, TOOL_GROUPS, TOOLBAR, TOOLBAR_RIGHT, toolForKey } from './commands.js';
import * as ops from './editor/ops.js';
import * as files from './files.js';
import { runAct, setFromControl } from './editor/actions.js';
import { CanvasView, PRESET_SIZES, TOOLS } from './editor/canvas.js';
import { openPlayer, PLAYER_CHANNEL } from './editor/player.js';
import { commentsHtml, designHtml, layerIcon, historyHtml, inspectHtml, layersHtml, pagesHtml, prototypeHtml, variablesHtml } from './editor/panels.js';
import { insertHtml } from './editor/insertpanel.js';
import { BOTTOM_TAB_LIST, bottomHtml, bottomMenuIds } from './editor/bottompanel.js';
import { assetById, useCustomPalettes } from './domain/assets.js';
import { layoutAll } from './design/layout.js';
import { findNode, locate, components, clone } from './design/model.js';
import { splitRef, setOverride, resolveSubtree } from './design/resolve.js';
import { layerSvg } from './design/render.js';
import { propertyOwner } from './design/components.js';
import { changeTargets, addFlow, createInteraction, topFrames } from './design/prototype.js';
import { cssCode } from './design/inspect.js';
import { parse as parseDesign, saveVersion, serialize as serializeDesign } from './design/format.js';
import { SAMPLE_PROJECTS } from './domain/samples.js';
import { TEMPLATES, TEMPLATE_NAMES } from './domain/templates.js';
import { fitGrids } from './ui/fillgrid.js';
import { removeRecent, storeRecent, storeRecentDirs, loadRecent, loadRecentDirs } from './domain/recent.js';
import {
  ANIMATIONS, BOTTOM_MAX_SHARE, CANVAS_ZOOM, loadSettings, motionFactor, PANEL_MAX, PANEL_MIN, RECENT_DIRS_KEY, RECENT_KEY, SESSION_KEY, STORAGE_KEY, storeSettings, ZOOM,
} from './domain/settings.js';
import { baseName, directoryOf } from './domain/paths.js';
import { DOC_KINDS, docLabel, docWindowTitle } from './domain/helpdocs.js';
import { switchFlag } from './flags.js';
import { getLanguage, setLanguage } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { applyFont, applyTheme, CUSTOM, DARK_THEMES, LIGHT_THEMES, resolveTheme, SYSTEM, themeName } from './themes.js';
import { escapeHtml, frameThrottle, keyLabel, pointerDrag } from './ui/dom.js';
import { AnimatedBackground } from './ui/background.js';
import { startPageHtml } from './ui/startpage.js';
import { startBoard } from './ui/startboard.js';
import { captureScreen, dropCapture, playScreen, popupOptions, screenChanging, screenOptions } from './ui/transition.js';
import { STEPS as TUTORIAL_STEPS, Tutorial } from './ui/tutorial.js';

popups.effect = (kind) => popupOptions(state.settings, kind);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const lang = () => getLanguage();
const h = escapeHtml;

// ───────────────────────── open designs

function activate(id) {
  state.view?.finishText?.();
  state.active = id;
  state.selection = [];
  state.showStart = false;
  state.activeComment = null;
  closePlayer();
  mountView();
  renderAll();
  persistSession();
  files.scheduleAutoSave();
}

async function closeDoc(tab, { force = false } = {}) {
  if (!tab) return true;
  if (tab.dirty && !force && !tab.template) {
    if (state.active !== tab.id) activate(tab.id);
    const choice = await ask({
      icon: 'save', title: t('confirm.closeTitle'), message: t('confirm.closeMessage', { name: docName(tab) }),
      buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'trash', danger: true }, { id: 'save', label: t('confirm.save'), icon: 'save', primary: true }],
    });
    if (choice === 'cancel') return false;
    if (choice === 'save' && !(await files.saveDoc(tab))) return false;
  }
  const index = state.docs.indexOf(tab);
  if (index < 0) return true;
  state.docs.splice(index, 1);
  if (playerWindow?.docId === tab.id) closePlayerWindow();
  if (state.active === tab.id) {
    const next = state.docs[Math.min(index, state.docs.length - 1)];
    state.active = next?.id ?? null;
    state.selection = [];
    if (!next) state.showStart = true;
    mountView();
  }
  persistSession();
  renderAll();
  return true;
}

async function closeAll() {
  for (const tab of [...state.docs]) if (!(await closeDoc(tab))) return false;
  return true;
}

async function confirmExit() {
  const dirty = state.docs.filter((doc) => doc.dirty && !doc.template);
  if (!dirty.length) return true;
  const choice = await ask({
    kind: 'exit', icon: 'save', title: t('confirm.exitTitle'), message: t('confirm.exitMessage'), items: dirty.map(docName),
    buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'discard', label: t('confirm.discard'), icon: 'trash', danger: true }, { id: 'save', label: t('confirm.save'), icon: 'save', primary: true }],
  });
  if (choice === 'save') return files.saveAll();
  return choice === 'discard';
}

async function requestExit() {
  if (desktop) return appWindow.close();
  return undefined;
}

function persistSession() {
  try { globalThis.localStorage?.setItem(SESSION_KEY, JSON.stringify({ files: state.docs.map((d) => d.path).filter(Boolean) })); } catch { /* private mode */ }
}

async function restoreSession() {
  if (!desktop || !state.settings.restoreSession) return;
  if (state.instance && !state.instance.first) return;
  let list = [];
  try { list = JSON.parse(globalThis.localStorage?.getItem(SESSION_KEY) ?? '{}').files ?? []; } catch { /* none */ }
  if (!list.length) return;
  const exists = await native.pathsExist(list);
  for (const [index, path] of list.entries()) if (exists[index]) await files.openPath(path, { quiet: true });
}

// ───────────────────────── undo / redo

function undo() {
  const tab = activeTab();
  if (!tab || state.view?.editingText) return;
  const label = tab.undo();
  if (label !== null && label !== undefined) afterHistory(t('notice.undone', { label }));
}

function redo() {
  const tab = activeTab();
  if (!tab || state.view?.editingText) return;
  const label = tab.redo();
  if (label !== null && label !== undefined) afterHistory(t('notice.redone', { label }));
}

function afterHistory(text) {
  state.selection = state.selection.filter((ref) => findNode(activeTab().doc, splitRef(ref).id));
  afterChange();
  notify('info', text);
}

// ───────────────────────── the canvas

/** What the canvas reads and calls. */
const canvasApi = {
  t,
  measure,
  tab: () => activeTab(),
  selection: () => state.selection,
  settings: () => state.settings,
  updateSettings: (patch, options) => updateSettings(patch, options),
  tool: () => state.tool,
  mode: () => (state.settings.rightTab === 'prototype' ? 'prototype' : state.settings.rightTab === 'inspect' ? 'inspect' : 'design'),
  select: (refs, options) => ops.select(refs, options),
  createLayer: (type, box, options) => ops.createLayer(type, box, options),
  takeCreateBefore: (ref) => ops.takeCreateBefore(ref),
  createVector: (path, options) => ops.createVector(path, options),
  pickColor: (ref, point) => ops.pickColor(ref, point),
  eraseLayers: (refs) => ops.eraseLayers(refs),
  duplicateInPlace: (ids) => ops.duplicateInPlace(ids),
  reparentOnDrop: (ids, point) => (state.settings.reparentOnDrop ? ops.reparentOnDrop(ids, point) : false),
  setOverride: (ref, patch, { live = false } = {}) => {
    if (live) { ops.setOverrideLive(ref, patch); activeTab()?.touch(); return; }
    change('op.property', (d) => setOverride(d, ref, patch));
  },
  removeQuiet: (refs) => ops.removeQuiet(refs),
  convertToVector: (ref) => ops.convertToVector(ref),
  normalizeVector: (ref) => ops.normalizeVector(ref),
  insertVectorPoint: (ref, p, tolerance) => ops.insertVectorPoint(ref, p, tolerance),
  togglePointCurve: (ref, key) => ops.togglePointCurve(ref, key),
  afterChange: () => afterChange(),
  liveChange: () => liveChange(),
  contextMenu: (event, kind, payload) => contextMenu(event, kind, payload),
  newComment: (where) => ops.newComment(where),
  openComment: (id) => ops.openComment(id),
  activeComment: () => state.activeComment,
  addInteraction: (ref, interaction) => {
    change('op.interaction', (d) => {
      if (splitRef(ref).inInstance) { const shown = resolvedOf(ref); setOverride(d, ref, { interactions: [...clone(shown?.interactions ?? []), interaction] }); return; }
      const n = findNode(d, ref);
      if (n) n.interactions = [...(n.interactions ?? []), interaction];
    });
  },
  placeImage: (point) => files.chooseImages({ multiple: true }).then((list) => (list?.length ? ops.placeImages(list, point) : null)),
  pointerAt: (p) => pointerAt(p),
  zoomChanged: () => zoomChanged(),
  modeChanged: () => { renderStatus(); renderToolbarState(); },
};

function mountView() {
  beginScreenChange(activeTab() && !state.showStart ? 'main' : 'start');
  state.view?.destroy?.();
  state.view = null;
  const host = root.querySelector('#view-host');
  if (!host) return;
  host.innerHTML = '';
  if (!activeTab() || state.showStart) return;
  host.hidden = false;
  state.view = new CanvasView(canvasApi, host);
  state.view.render();
}

function renderView() {
  const host = root.querySelector('#view-host');
  const start = root.querySelector('#start-page');
  const showStart = state.showStart || !activeTab();
  root.classList.toggle('on-start', showStart);
  host.hidden = showStart;
  start.hidden = !showStart;
  if (showStart) renderStartPage();
  else if (!state.view) mountView();
}

/** After a change (one undo step): the canvas, panels, title, status. */
function afterChange() {
  state.view?.render();
  renderLeft();
  renderRight();
  renderBottom();
  renderTabs();
  renderStatus();
  renderToolbarState();
  renderTitleProject();
  if (state.player) state.player.refresh?.();
  updatePlayerWindow();
}

/** During a gesture (move, resize …): the canvas is already drawn; the side panels follow at most once a frame. */
const liveChange = frameThrottle(() => { renderRight(); renderStatus(); });

function selectionChanged() {
  state.view?.renderOverlay();
  renderLeft();
  renderRight();
  renderStatus();
  renderToolbarState();
}

function zoomPercent() { return state.view?.zoomPercent?.() ?? 100; }
function setCanvasZoom(percent) { state.view?.zoomTo(Math.max(CANVAS_ZOOM.min, Math.min(CANVAS_ZOOM.max, percent)) / 100); }
function zoomChanged() { renderToolbarState(); renderStatus(); }
function setUiZoom(value) { updateSettings({ zoom: Math.max(ZOOM.min, Math.min(ZOOM.max, value)) }); }

function setTool(id) {
  if (!TOOLS[id]) id = 'move';
  state.view?.finishText?.();
  if (state.tool === 'pen' && id !== 'pen') state.view?.finishPen?.();
  state.tool = id;
  for (const [group, ids] of Object.entries(TOOL_GROUPS)) if (ids.includes(id)) state.toolGroups[group] = id;
  if (id === 'move') state.toolLocked = false;
  root.dataset.tool = id;
  for (const el of root.querySelectorAll('.dz-tool-tile[data-command^="tool:"], .rail-button[data-command^="tool:"]')) {
    const on = el.dataset.command === `tool:${id}`;
    el.classList.toggle('active', on);
    if (el.classList.contains('dz-tool-tile')) el.setAttribute('aria-pressed', String(on));
  }
  renderToolbar();
  renderStatus();
}

function pointerAt(p) {
  state.pointer = p;
  const el = root.querySelector('#status-pointer');
  if (el) el.textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
}

// ───────────────────────── shell

function renderShell() {
  root.innerHTML = `
    <div class="app-bg" aria-hidden="true"><canvas class="anim-bg"></canvas><div class="image-bg"></div></div>
    <nav id="menubar" role="menubar"></nav>
    <div id="toolbar" role="toolbar"></div>
    <main id="workspace">
      <aside id="left-panel" class="side-panel" aria-label="${h(t('panel.left'))}"></aside>
      <div class="splitter vertical panel-split" data-split="left" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <section id="center">
        <div id="tabs"></div>
        <div id="center-body">
          <div id="view-host" class="view-host"></div>
          <div id="start-page" hidden></div>
          <div class="drop-overlay" aria-hidden="true"><div>${icon('drop')}<span></span></div></div>
        </div>
        <div class="splitter horizontal bottom-split" data-split="bottom" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="horizontal"></div>
        <section id="bottom-panel" aria-label="${h(t('panel.variables'))}"></section>
      </section>
      <div class="splitter vertical panel-split" data-split="right" title="${h(t('tip.panelSplitter'))}" role="separator" aria-orientation="vertical"></div>
      <aside id="right-panel" class="side-panel" aria-label="${h(t('panel.right'))}"></aside>
    </main>
    <footer id="statusbar" role="status"></footer>
    ${desktop ? `<div class="resize-grip" data-resize-grip title="${h(t('tip.resize'))}" aria-label="${h(t('tip.resize'))}" role="separator">${icon('grip')}</div>` : `<div class="resize-grip static" title="${h(t('tip.resize'))}" aria-hidden="true">${icon('grip')}</div>`}
    <div id="player-host"></div>
    <div id="tutorial-layer"></div>`;
}

function renderMenubar() {
  const menubar = root.querySelector('#menubar');
  const onStart = state.showStart || !activeTab();
  const home = `<button class="menubar-item menubar-home ${onStart ? 'current' : ''}" data-home title="${h(t('tip.home'))}" aria-label="${h(t('menu.home'))}" aria-pressed="${onStart}">${icon('home')}<span>${h(t('menu.home'))}</span></button><span class="menubar-sep" aria-hidden="true"></span>`;
  const brand = `<div class="app-brand" data-window-drag title="${h(`MyAppDesigner v${VERSION}`)}"><img class="app-brand-icon" src="${APP_ICON}" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MyAppDesigner</span><span class="app-brand-version" data-window-drag>v${h(VERSION)}</span></div>`;
  const project = '<span class="app-brand-project" data-window-drag><span class="app-brand-project-name" data-window-drag></span><span class="app-brand-dirty" data-window-drag>●</span></span>';
  const panels = `<div class="title-panel-toggles" role="group" aria-label="${h(t('menu.view'))}">${TITLE_PANEL_TOGGLES.map((id) => `<button class="tool-button title-toggle" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(t(commands[id].label))}">${icon(commands[id].icon)}</button>`).join('')}</div>`;
  const button = (id, glyph, key) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  const controls = desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${state.maximized ? button('maximize', 'winRestore', 'window.restore') : button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : '';
  menubar.innerHTML = brand + home + Object.keys(MENUS).map((name) => `
    <button class="menubar-item ${state.openMenu === name ? 'open' : ''}" data-menu="${name}" role="menuitem" aria-haspopup="true" title="${h(t(`menu.${name}`))}">${icon(MENU_ICONS[name])}<span>${h(t(`menu.${name}`))}</span></button>`).join('')
    + `${project}<div class="menubar-drag" data-window-drag></div>${panels}${controls}`;
  renderTitleProject();
  renderToolbarState();
}

function renderTitleProject() {
  const box = root.querySelector('.app-brand-project');
  if (!box) return;
  const tab = state.showStart ? null : activeTab();
  box.classList.toggle('empty', !tab);
  box.classList.toggle('dirty', Boolean(tab?.dirty));
  box.querySelector('.app-brand-project-name').textContent = tab ? docName(tab) : '';
  box.title = tab ? `${tab.path ?? docName(tab)}${tab.dirty ? ` (${t('status.modified')})` : ''}` : '';
}

function windowButton(id) {
  if (!desktop) return;
  if (id === 'minimize') appWindow.minimize().catch(() => {});
  else if (id === 'maximize') appWindow.toggleMaximize().catch(() => {});
  else if (id === 'close') requestExit();
}

async function trackMaximized() {
  if (!desktop) return;
  const update = async () => {
    const maximized = await appWindow.isMaximized().catch(() => false);
    if (maximized !== state.maximized) { state.maximized = maximized; renderMenubar(); }
  };
  await update();
  appWindow.onResized(() => update()).catch(() => {});
  const mark = (key) => { try { globalThis.localStorage?.setItem(key, String(Date.now())); } catch { /* private mode */ } };
  for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => mark('myappdesigner.main.input'), { capture: true, passive: true });
  window.addEventListener('focus', () => mark('myappdesigner.main.focus'));
}

// ───────────────────────── toolbar

let toolbarKey = null;

function renderToolbar() {
  const toolbar = root.querySelector('#toolbar');
  toolbarKey = `${getLanguage()}|${state.tool}|${Object.values(state.toolGroups).join()}`;
  const plain = (id, extra = '') => {
    const command = commands[id];
    const glyph = id === 'language' ? switchFlag(getLanguage()) : icon(command.icon);
    return `<button class="tool-button ${extra}" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(t(command.label))}">${glyph}</button>`;
  };
  const arrow = (id) => `<button class="tool-button split-arrow" data-command="${id}" title="${h(commandTip(id))}" aria-label="${h(t(commands[id].label))}" aria-haspopup="true">${icon('chevronDown')}</button>`;
  const button = (id) => {
    if (id === 'zoom') {
      return `<span class="stepper toolbar-zoom" title="${h(t('tip.zoomValue'))}">
        <button class="tool-button stepper-button-tool" data-command="zoomOut" title="${h(commandTip('zoomOut'))}" aria-label="${h(t('action.zoomOut'))}">${icon('minus')}</button>
        <input class="stepper-value" id="zoom-value" type="text" inputmode="decimal" value="${zoomPercent()}%" title="${h(t('tip.zoomValue'))}" aria-label="${h(t('tip.zoomValue'))}" />
        <button class="tool-button stepper-button-tool" data-command="zoomIn" title="${h(commandTip('zoomIn'))}" aria-label="${h(t('action.zoomIn'))}">${icon('plus')}</button>
      </span>`;
    }
    if (id.startsWith('group:')) {
      const group = id.slice(6);
      return `<span class="split-button tool-split">${plain(`tool:${state.toolGroups[group] ?? TOOL_GROUPS[group][0]}`, 'tool-pick')}${arrow(`toolGroup:${group}`)}</span>`;
    }
    if (id === 'play') return `<button class="tool-button tool-labeled play-button" data-command="play" title="${h(commandTip('play'))}" aria-label="${h(t('action.play'))}">${icon('play')}<span>${h(t('action.playShort'))}</span></button>`;
    if (id === 'exportSplit') return `<span class="split-button">${plain('exportImage')}${arrow('exportMenu')}</span>`;
    if (id === 'booleanSplit') return `<span class="split-button">${plain('boolean:union')}${arrow('booleanMenu')}</span>`;
    if (id === 'themeSplit') return `<span class="split-button">${plain('theme')}${arrow('themeMenu')}</span>`;
    return plain(id, id.startsWith('tool:') ? 'tool-pick' : '');
  };
  toolbar.innerHTML = `<div class="toolbar-inner">
    <div class="toolbar-left">${TOOLBAR.map((group) => `<div class="tool-group">${group.map(button).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
    <span class="grow"></span>
    <div class="toolbar-right tool-group">${TOOLBAR_RIGHT.map(button).join('')}</div>
  </div>`;
  renderToolbarState();
  updateMinimumWidth();
}

function renderToolbarState() {
  for (const element of root.querySelectorAll('#toolbar [data-command], #menubar [data-command]')) {
    const id = element.dataset.command;
    element.disabled = !commandEnabled(id);
    element.title = commandTip(id);
    const checked = commands[id]?.checked?.();
    element.classList.toggle('active', Boolean(checked));
    if (checked !== undefined) element.setAttribute('aria-pressed', String(Boolean(checked)));
  }
  const zoom = root.querySelector('#zoom-value');
  if (zoom && document.activeElement !== zoom) zoom.value = `${zoomPercent()}%`;
}

function rowNeed(row) {
  if (!row) return 0;
  const style = getComputedStyle(row);
  const kids = [...row.children].filter((el) => getComputedStyle(el).display !== 'none' && !el.hidden);
  const sum = kids.reduce((total, el) => {
    const s = getComputedStyle(el);
    const grows = parseFloat(s.flexGrow) > 0;
    const width = grows ? parseFloat(s.minWidth) || 0 : Math.max(el.offsetWidth, el.scrollWidth);
    return total + width + (parseFloat(s.marginLeft) || 0) + (parseFloat(s.marginRight) || 0);
  }, 0);
  const gap = parseFloat(style.columnGap) || 0;
  return sum + gap * Math.max(0, kids.length - 1) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
}

function updateMinimumWidth() {
  requestAnimationFrame(() => {
    const toolbar = root.querySelector('#toolbar');
    const inner = root.querySelector('.toolbar-inner');
    if (!toolbar || !inner) return;
    const style = getComputedStyle(toolbar);
    const tools = rowNeed(inner) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const width = Math.ceil(Math.max(rowNeed(root.querySelector('#menubar')), tools, 1000));
    if (Math.abs(width - state.minWidth) < 1) return;
    state.minWidth = width;
    document.documentElement.style.setProperty('--min-width', `${width}px`);
    native.setMinimumSize(width, 640).catch(() => {});
  });
}

// ───────────────────────── design tabs

function renderTabs() {
  const tabs = root.querySelector('#tabs');
  if (!tabs) return;
  tabs.hidden = !state.docs.length || state.showStart;
  if (tabs.hidden) { tabs.innerHTML = ''; return; }
  const scroll = tabs.querySelector('.tab-strip')?.scrollLeft ?? 0;
  tabs.innerHTML = `
    <div class="tab-strip"><div class="tab-list" role="tablist" aria-label="${h(t('tabs.designs'))}">
      ${state.docs.map((d) => `<div class="tab ${d.id === state.active ? 'active' : ''} ${d.dirty ? 'dirty' : ''}" role="tab" aria-selected="${d.id === state.active}" data-doc-tab="${h(d.id)}" title="${h(d.path ?? docName(d))}">${icon('designFile')}<span class="tab-name">${h(docName(d))}</span><span class="tab-dirty" aria-hidden="true">●</span><button class="tab-close" data-doc-close="${h(d.id)}" title="${h(t('action.closeTab'))}" aria-label="${h(t('action.closeTab'))}">${icon('close', 'icon tiny')}</button></div>`).join('')}
    </div></div>
    <button class="tab-add" data-command="new" title="${h(commandTip('new'))}" aria-label="${h(t('action.new'))}">${icon('plus')}</button>
    <div class="tab-nav">
      <button class="tab-scroll" data-tab-step="-1" title="${h(t('tabs.previous'))} (Ctrl+Shift+Tab)" aria-label="${h(t('tabs.previous'))}">${icon('chevronLeft')}</button>
      <button class="tab-scroll" data-tab-step="1" title="${h(t('tabs.next'))} (Ctrl+Tab)" aria-label="${h(t('tabs.next'))}">${icon('chevronRight')}</button>
    </div>`;
  const strip = tabs.querySelector('.tab-strip');
  strip.scrollLeft = scroll;
  updateTabNav();
  if (state.active !== renderTabs.shown) {
    renderTabs.shown = state.active;
    const active = strip.querySelector('.tab.active');
    if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function updateTabNav() {
  const tabs = root.querySelector('#tabs');
  const strip = tabs?.querySelector('.tab-strip');
  if (!strip) return;
  tabs.classList.toggle('overflow', strip.scrollWidth > strip.clientWidth + 1);
  // ‹ › move to the previous / next design (always shown; off at the first / last tab).
  const [left, right] = tabs.querySelectorAll('.tab-scroll');
  const i = state.docs.findIndex((d) => d.id === state.active);
  left.disabled = i <= 0;
  right.disabled = i < 0 || i >= state.docs.length - 1;
}

/** The previous (-1) or next (1) design tab; Ctrl+Tab wraps round, the ‹ › buttons stop at the ends. */
function cycleTab(step, { wrap = true } = {}) {
  if (state.docs.length < 2) return;
  const i = state.docs.findIndex((d) => d.id === state.active);
  const next = wrap ? (i + step + state.docs.length) % state.docs.length : i + step;
  if (next < 0 || next >= state.docs.length) return;
  activate(state.docs[next].id);
}

// ───────────────────────── panels

/** What the side panels read. */
const panelsApi = {
  t,
  tab: () => activeTab(),
  settings: () => state.settings,
  selection: () => state.selection,
  expanded: () => state.expanded,
  layerQuery: () => state.layerQuery,
  assetQuery: () => state.assetQuery,
  resolved: () => state.view?.resolved ?? [],
  collapsedSections: () => state.collapsedSections,
  activeComment: () => state.activeComment,
  variableCollection: () => state.variableCollection,
  fonts: () => state.fonts,
  storedOf: (ref) => { const doc = activeTab()?.doc; if (!doc) return null; const { id, inInstance } = splitRef(ref); return inInstance ? null : findNode(doc, id); },
  propertyOwnerOf: (ref) => { const doc = activeTab()?.doc; if (!doc || splitRef(ref).inInstance) return null; return propertyOwner(doc, ref); },
  variableName: (id) => { const v = activeTab()?.doc.variables?.vars?.[id]; return v ? v.name : '?'; },
  isScrollable: (n) => Boolean(n.overflowDirection && n.overflowDirection !== 'none'),
  variantsFor: (ref) => { const n = resolvedOf(ref); const doc = activeTab()?.doc; if (!n || !doc) return []; const inst = n.type === 'INSTANCE' ? n : null; return inst ? changeTargets(doc, inst._main ?? inst.mainId) : []; },
  thumbnail: (comp) => componentThumb(comp),
  insertQuery: () => state.insertQuery ?? '',
  assetThumb: (item) => assetThumb(item),
  language: () => getLanguage(),
  command: (id) => commands[id] ?? null,
  commandTip: (id) => commandTip(id),
  tool: () => state.tool,
  bottomQuery: () => state.bottomQuery ?? '',
  findResults: (query) => ops.findResults(query),
  selNodes: () => selNodes(),
  noticeLog: () => state.noticeLog ?? [],
};

const assetThumbs = new Map();
/**
 * The picture of an insert-library item built from layers (cached; the user's palettes by their content too).
 * Very wide or very tall items fill the tile's short side and are cut at the far end, so a page section or a
 * line of text stays readable in a small tile instead of shrinking to a sliver.
 */
function assetThumb(item) {
  const tab = activeTab();
  if (!tab) return '';
  const key = `${item.id}|${item.key ?? ''}`;
  if (assetThumbs.has(key)) return assetThumbs.get(key);
  let out = '';
  try {
    const node = layoutAll(item.build(), measure);
    const resolved = resolveSubtree(tab.doc, tab.page, { ...node, x: 0, y: 0, rotation: 0 }, { measure });
    const { svg } = layerSvg(tab.doc, resolved, { contentBox: true, measure });
    const box = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg);
    const aspect = box ? Number(box[1]) / Math.max(1, Number(box[2])) : 1;
    const fit = aspect > 2.6 ? 'xMinYMid slice' : aspect < 0.4 ? 'xMidYMin slice' : 'xMidYMid meet';
    out = svg.replace('<svg ', `<svg preserveAspectRatio="${fit}" class="dz-thumb-svg" `).replace(/ width="[\d.]+" height="[\d.]+"/, ' width="100%" height="100%"');
  } catch { out = icon('insertPanel'); }
  assetThumbs.set(key, out);
  return out;
}

/** Remembers an inserted library item for the Recent group (newest first, 16 at most). */
function assetUsed(id) {
  const list = [id, ...(state.settings.recentAssets ?? []).filter((x) => x !== id)].slice(0, 16);
  updateSettings({ recentAssets: list }, { quiet: true });
  if (state.settings.leftTab !== 'layers') renderLeft();
}

const thumbCache = new Map();
/** A small picture of a component (assets panel); cached per document revision. */
function componentThumb(comp) {
  const tab = activeTab();
  if (!tab) return '';
  const key = `${tab.id}:${tab.revision}:${comp.id}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  if (thumbCache.size > 600) thumbCache.clear();
  let out = '';
  try {
    const at = locate(tab.doc, comp.id);
    const node = at?.node ?? comp;
    const page = at?.page ?? tab.page;
    const resolved = resolveSubtree(tab.doc, page, { ...node, x: 0, y: 0, rotation: 0 }, { measure });
    const { svg } = layerSvg(tab.doc, resolved, { contentBox: true, measure });
    out = svg.replace('<svg ', '<svg preserveAspectRatio="xMidYMid meet" class="dz-thumb-svg" ').replace(/ width="[\d.]+" height="[\d.]+"/, ' width="100%" height="100%"');
  } catch { out = icon('componentLayer'); }
  thumbCache.set(key, out);
  return out;
}

/** A panel being typed into is redrawn when the typing stops (the caret stays). */
function deferIfTyping(host, again) {
  const focused = document.activeElement;
  if (focused && host.contains(focused) && focused.matches('input[type="text"], input[type="search"], textarea')) {
    clearTimeout(host.retryTimer);
    host.retryTimer = setTimeout(() => { if (!host.contains(document.activeElement)) again(); }, 400);
    return true;
  }
  return false;
}

/** Tools on the folded left panel's rail. */
const RAIL_TOOLS = ['move', 'hand', 'screen', 'frame', 'rect', 'ellipse', 'line', 'pen', 'pencil', 'text', 'sticky', 'eyedropper', 'measure', 'comment'];
const LEFT_TABS = [['layers', 'layersPanel'], ['insert', 'insertPanel']];
const RIGHT_TABS = [['design', 'designPanel'], ['prototype', 'prototypePanel'], ['inspect', 'inspectPanel'], ['variables', 'variables'], ['comments', 'comment'], ['history', 'history']];

function renderLeft() {
  const panel = root.querySelector('#left-panel');
  if (!panel) return;
  if (!state.settings.showLeftPanel) {
    panel.innerHTML = `<div class="panel-rail">
      <button class="rail-button expand panel-fold" data-command="leftPanel" title="${h(t('panel.expandLeft'))}" aria-label="${h(t('panel.expandLeft'))}">${icon('panelLeft')}<span class="rail-label">${h(t('panel.expand'))}</span></button>
      ${LEFT_TABS.map(([id, glyph]) => `<button class="rail-button ${state.settings.leftTab === id ? 'active' : ''}" data-left-tab="${id}" data-expand title="${h(t(`panel.${id}`))}">${icon(glyph)}</button>`).join('')}
      <span class="rail-sep"></span>
      ${RAIL_TOOLS.map((id) => `<button class="rail-button ${state.tool === id ? 'active' : ''}" data-command="tool:${id}" title="${h(commandTip(`tool:${id}`))}">${icon(TOOLS[id].icon)}</button>`).join('')}
    </div>`;
    return;
  }
  const list = panel.querySelector('.dz-layer-list, .dz-insert');
  const scroll = list?.scrollTop ?? 0;
  if (deferIfTyping(panel, renderLeft)) return;
  const tabId = state.settings.leftTab === 'insert' ? 'insert' : 'layers';
  const tab = activeTab();
  const header = `<div class="panel-header dz-panel-tabs" role="tablist">${LEFT_TABS.map(([id, glyph]) => `<button class="dz-tab ${tabId === id ? 'active' : ''}" data-left-tab="${id}" role="tab" aria-selected="${tabId === id}" title="${h(t(`panel.${id}`))}">${icon(glyph)}<span>${h(t(`panel.${id}`))}</span></button>`).join('')}
    <span class="grow"></span><button class="icon-button panel-fold" data-command="leftPanel" title="${h(t('panel.collapseLeft'))}" aria-label="${h(t('panel.collapseLeft'))}">${icon('panelLeft')}</button></div>`;
  let body;
  if (!tab || state.showStart) body = `<p class="panel-hint">${icon('info')}<span>${h(t('panel.noDesign'))}</span></p>`;
  else if (tabId === 'insert') body = insertHtml(panelsApi);
  else body = pagesHtml(panelsApi) + layersHtml(panelsApi, state.view?.index ?? new Map());
  panel.innerHTML = `${header}<div class="dz-left-body dz-${tabId}">${body}</div>`;
  fitGrids(panel);
  const after = panel.querySelector('.dz-layer-list, .dz-insert');
  if (after) after.scrollTop = scroll;
  const selected = panel.querySelector('.dz-layer.selected');
  if (selected && renderLeft.lastSel !== state.selection.join()) { renderLeft.lastSel = state.selection.join(); selected.scrollIntoView({ block: 'nearest' }); }
}

function renderRight() {
  const panel = root.querySelector('#right-panel');
  if (!panel) return;
  if (!state.settings.showRightPanel) {
    panel.innerHTML = `<div class="panel-rail">
      <button class="rail-button expand panel-fold" data-command="rightPanel" title="${h(t('panel.expandRight'))}" aria-label="${h(t('panel.expandRight'))}">${icon('panelRight')}<span class="rail-label">${h(t('panel.expand'))}</span></button>
      ${RIGHT_TABS.map(([id, glyph]) => `<button class="rail-button ${state.settings.rightTab === id ? 'active' : ''}" data-right-tab="${id}" data-expand title="${h(t(`panel.${id}`))}">${icon(glyph)}</button>`).join('')}
    </div>`;
    return;
  }
  const bodyEl = panel.querySelector('.dz-right-body');
  if (bodyEl && deferIfTyping(bodyEl, renderRight)) return;
  const scroll = bodyEl?.scrollTop ?? 0;
  const tabId = RIGHT_TABS.some(([id]) => id === state.settings.rightTab) ? state.settings.rightTab : 'design';
  const header = `<div class="panel-header dz-panel-tabs" role="tablist">${RIGHT_TABS.map(([id, glyph]) => `<button class="dz-tab ${tabId === id ? 'active' : ''}" data-right-tab="${id}" role="tab" aria-selected="${tabId === id}" title="${h(t(`panel.${id}`))}">${icon(glyph)}<span>${h(t(`panel.short.${id}`))}</span></button>`).join('')}
    <span class="grow"></span><button class="icon-button panel-fold" data-command="rightPanel" title="${h(t('panel.collapseRight'))}" aria-label="${h(t('panel.collapseRight'))}">${icon('panelRight')}</button></div>`;
  const tab = activeTab();
  let body = '';
  if (!tab || state.showStart) body = `<p class="panel-hint">${icon('info')}<span>${h(t('panel.noDesign'))}</span></p>`;
  else {
    const sel = selNodes();
    switch (tabId) {
      case 'prototype': body = prototypeHtml(panelsApi, sel); break;
      case 'inspect': body = inspectHtml(panelsApi, sel); break;
      case 'comments': body = commentsHtml(panelsApi); break;
      case 'history': body = historyHtml(panelsApi); break;
      case 'variables': body = variablesHtml(panelsApi); break;
      default: body = designHtml(panelsApi, sel, state.view?.index ?? new Map());
    }
  }
  panel.innerHTML = `${header}<div class="dz-right-body right-${tabId}">${body}</div>`;
  panel.querySelector('.dz-right-body').scrollTop = scroll;
}

function renderBottom() {
  const panel = root.querySelector('#bottom-panel');
  if (!panel) return;
  if (!state.settings.showBottomPanel || state.showStart || !activeTab()) { panel.innerHTML = ''; return; }
  const bodyEl = panel.querySelector('.dz-bottom-body');
  if (bodyEl && deferIfTyping(bodyEl, renderBottom)) return;
  const scroll = bodyEl?.scrollTop ?? 0;
  const tabId = state.settings.bottomTab ?? 'variables';
  const tabs = BOTTOM_TAB_LIST.map(([id, glyph, label]) => `<button class="dz-tab ${tabId === id ? 'active' : ''}" data-act="bottomTab" data-arg="${id}" role="tab" aria-selected="${tabId === id}" title="${h(t(label))}">${icon(glyph)}<span>${h(t(label))}</span></button>`).join('');
  panel.innerHTML = `<div class="panel-header dz-panel-tabs bottom-tabs" role="tablist">${tabs}<span class="grow"></span>
    <button class="icon-button panel-fold" data-command="bottomPanel" title="${h(t('panel.collapseBottom'))}" aria-label="${h(t('panel.collapseBottom'))}">${icon('panelBottom')}</button></div>
    <div class="dz-bottom-body">${bottomHtml(panelsApi, tabId)}</div>`;
  if (tabId === renderBottom.lastTab) panel.querySelector('.dz-bottom-body').scrollTop = scroll;
  renderBottom.lastTab = tabId;
}

function showLeftTab(id) { updateSettings({ leftTab: id, showLeftPanel: true }); }
function showRightTab(id) {
  updateSettings({ rightTab: id, showRightPanel: true });
  state.view?.render();
}

function bottomHeight() {
  const max = Math.max(PANEL_MIN.bottom, Math.round(window.innerHeight * BOTTOM_MAX_SHARE));
  return Math.max(PANEL_MIN.bottom, Math.min(max, state.settings.bottomHeight));
}

// ───────────────────────── status bar

function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const tab = activeTab();
  const s = state.settings;
  const notice = state.notice;
  const items = [];
  items.push(`<span class="status-notice ${notice?.kind ?? ''}" title="${h(notice?.text ?? t('status.ready'))}">${icon(notice?.kind === 'error' ? 'error' : notice?.kind === 'success' ? 'check' : 'info')}<span>${h(notice?.text ?? t('status.ready'))}</span></span>`);
  if (tab && !state.showStart) {
    items.push(`<span class="status-item" title="${h(t('status.pageTip'))}">${icon('pagesPanel')}<span>${h(tab.page?.name ?? '')}</span></span>`);
    items.push(`<span class="status-item ${tab.dirty ? 'modified' : 'saved'}" title="${h(tab.path ?? t('status.unsavedFile'))}">${icon(tab.dirty ? 'edit' : 'save')}<span>${h(tab.dirty ? t('status.modified') : t('status.saved'))}</span></span>`);
    const sel = selNodes();
    if (sel.length === 1) {
      const b = sel[0]._box;
      items.push(`<span class="status-item" title="${h(t('status.sizeTip'))}">${icon('sizeTool')}<span>${h(`${sel[0].name} · ${Math.round(b.x)}, ${Math.round(b.y)} · ${Math.round(b.width)} × ${Math.round(b.height)}`)}</span></span>`);
    } else if (sel.length) items.push(`<span class="status-item" title="${h(t('status.selectedTip'))}">${icon('selectAll')}<span>${h(t('status.selected', { count: sel.length }))}</span></span>`);
    items.push(`<span class="status-item pointer-pos" title="${h(t('status.pointerTip'))}">${icon('position')}<span id="status-pointer">${state.pointer ? `${Math.round(state.pointer.x)}, ${Math.round(state.pointer.y)}` : '—'}</span></span>`);
    items.push(`<span class="status-item tool-now" title="${h(t('status.toolTip'))}">${icon(TOOLS[state.tool]?.icon ?? 'moveTool')}<span>${h(t(`tool.${state.tool}`))}</span></span>`);
    if (state.view?.vectorEdit) items.push(`<span class="status-item warn">${icon('penTool')}<span>${h(t('status.vectorEdit'))}</span></span>`);
  }
  items.push(`<span class="status-item" title="${h(t('status.theme', { name: themeName(s.theme, getLanguage()) }))}">${icon('palette')}<span>${h(themeName(s.theme, getLanguage()))}</span></span>`);
  items.push(`<span class="status-item" title="${h(t('status.language'))}">${icon('globe')}<span>${h(t('status.languageName'))}</span></span>`);
  if (tab && !state.showStart) {
    const z = zoomPercent();
    const steps = CANVAS_ZOOM.steps;
    items.push(`<label class="status-item zoom-slider" title="${h(t('status.zoomTip'))}">${icon('zoomIn')}<input type="range" id="zoom-slider" min="0" max="${steps.length - 1}" step="1" value="${Math.max(0, steps.findIndex((v) => v >= z))}" aria-label="${h(t('status.zoomTip'))}" /><span id="status-zoom">${z}%</span></label>`);
    items.push(`<button class="status-item" data-command="zoomFit" title="${h(commandTip('zoomFit'))}">${icon('zoomFit')}</button>`);
  }
  if (s.statusClock) items.push(`<span class="status-item clock" title="${h(t('status.clock'))}">${icon('clock')}<span id="status-clock">${h(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</span></span>`);
  bar.innerHTML = items.join('');
}

function renderAll() {
  const screen = currentScreen();
  beginScreenChange(screen);
  root.classList.toggle('no-status', !state.settings.showStatusBar);
  root.classList.toggle('no-left', !state.settings.showLeftPanel);
  root.classList.toggle('no-right', !state.settings.showRightPanel);
  root.classList.toggle('no-bottom', !state.settings.showBottomPanel || state.showStart || !activeTab());
  root.style.setProperty('--bottom-height', `${bottomHeight()}px`);
  root.style.setProperty('--left-width', `${state.settings.leftWidth}px`);
  root.style.setProperty('--right-width', `${state.settings.rightWidth}px`);
  root.style.setProperty('--zoom', String(state.settings.zoom / 100));
  root.dataset.tool = state.tool;
  renderMenubar();
  const key = `${getLanguage()}|${state.tool}|${Object.values(state.toolGroups).join()}`;
  if (toolbarKey !== key) renderToolbar(); else renderToolbarState();
  renderTabs();
  renderView();
  state.view?.render();
  renderLeft();
  renderRight();
  renderBottom();
  renderStatus();
  updateBackgroundState();
  finishScreenChange(screen);
}

// ───────────────────────── screen change (start page ⇄ design, 3D)

const currentScreen = () => (state.showStart || !activeTab() ? 'start' : 'main');
let shownScreen = null;
let screenCapture = null;

function beginScreenChange(target) {
  if (screenCapture || shownScreen === null || target === shownScreen || document.hidden) return;
  const options = screenOptions(state.settings, target === 'start');
  if (options.kind === 'none' || (target === 'start' && !state.settings.screenTransitionBack)) return;
  screenCapture = captureScreen(root.querySelector('#workspace'), root);
  if (screenCapture) screenCapture.target = target;
}

function finishScreenChange(screen) {
  // The welcome window belongs to the start page: it closes when a design takes the screen.
  if (screen !== 'start' && popups.isOpen('welcome')) popups.close('welcome');
  const capture = screenCapture;
  screenCapture = null;
  const from = shownScreen;
  shownScreen = screen;
  if (!capture) return;
  if (screen === from) { dropCapture(capture); return; }
  playScreen(capture.layer, root.querySelector('#workspace'), screenOptions(state.settings, screen === 'start'))
    .catch(() => {})
    .finally(() => dropCapture(capture));
}

// ───────────────────────── start page

let startCards = null;
const startApi = {
  t,
  settings: () => state.settings,
  version: () => state.info?.version ?? VERSION,
  state,
};

function renderStartPage() {
  const host = root.querySelector('#start-page');
  const scrollTop = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(startApi);
  startCards = startBoard(host.querySelector('.start-board'), {
    saved: state.settings.startLayout,
    reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    onSave: (layout) => { state.settings.startLayout = layout; storeSettings(globalThis.localStorage, state.settings); },
  });
  host.querySelector('.start-scroll').scrollTop = scrollTop;
  const canvas = host.querySelector('.start-bg');
  startBackground?.destroy();
  startBackground = new AnimatedBackground(canvas, { colors: backgroundColors, speed: () => motionFactor(state.settings.motionSpeed), kind: state.settings.animation, vivid: true });
  if (state.settings.backgroundKind === 'animated') startBackground.start();
  else startBackground.draw();
  canvas.classList.toggle('static', state.settings.backgroundKind !== 'animated');
  // The background (animation or picture) behind the cards, as opaque as Background opacity says.
  host.style.setProperty('--start-bg-alpha', String(state.settings.startBackgroundOpacity / 100));
  host.style.setProperty('--start-image', state.backgroundUrl && state.settings.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none');
  host.classList.toggle('with-image', Boolean(state.backgroundUrl) && state.settings.backgroundKind === 'image');
  fitGrids(host);
}

function showStartPage(show = true) {
  state.view?.finishText?.();
  beginScreenChange(show || !activeTab() ? 'start' : 'main');
  state.showStart = show;
  closePlayer();
  if (show) { state.view?.destroy?.(); state.view = null; } else mountView();
  renderAll();
}

async function onStartAction(target) {
  const value = target.dataset.value;
  switch (target.dataset.start) {
    case 'new': return files.newDesignAsk();
    case 'template': return files.openTemplate(value);
    case 'sample': return files.openSample(value);
    case 'open': return files.openWithDialog();
    case 'import-fig': return files.importDesignDialog();
    case 'import-svg': return startThen(() => files.importSvgFile());
    case 'import-images': return startThen(() => files.importImages());
    case 'open-recent': return files.openRecent(value);
    case 'remove-recent': state.recent = removeRecent(state.recent, value); storeRecent(globalThis.localStorage, state.recent); return renderStartPage();
    case 'clear-recent': state.recent = []; storeRecent(globalThis.localStorage, []); notify('success', t('notice.recentCleared')); return renderStartPage();
    case 'open-folder': return files.openWithDialog(value);
    case 'remove-folder': state.recentDirs = removeRecent(state.recentDirs, value); storeRecentDirs(globalThis.localStorage, state.recentDirs); return renderStartPage();
    case 'clear-folders': state.recentDirs = []; storeRecentDirs(globalThis.localStorage, []); return renderStartPage();
    case 'arrange': return startCards?.arrange();
    case 'theme-settings': return popups.open('settings', { tab: 'appearance' });
    case 'start-settings': return popups.open('settings', { tab: 'start' });
    case 'screen-fx': updateSettings({ screenTransition: value }); return notify('info', t('notice.screenFx', { name: t(`fx.kind.${value}`) }));
    case 'fx-settings': return popups.open('settings', { tab: 'screenFx' });
    case 'settings': return run('settings');
    case 'language': return run('language');
    case 'about': return run('about');
    case 'exit': return run('exit');
    case 'help-menu': return showMenu(menuItems(MENUS.help), anchorBelow(target), 'help');
    case 'tutorial': return startTutorial();
    case 'guide': return openDocWindow('guide');
    case 'tutorial-doc': return openDocWindow('tutorial');
    case 'animation': updateSettings({ animation: value, backgroundKind: 'animated' }); return notify('info', t('notice.animation', { name: t(`animation.${value}`) }));
    case 'shuffle': return shuffleBackground();
    case 'background-image': return chooseBackground();
    default: return undefined;
  }
}

/** A start page action that places something in a design: into the open one, else a new blank one. */
function startThen(action) {
  if (!activeTab()) files.newDesign('blank');
  else if (state.showStart) showStartPage(false);
  return action();
}

function templateMenu(anchor) {
  const handlers = Object.fromEntries(TEMPLATES.map(([id]) => [`custom:${id}`, () => files.openTemplate(id)]));
  const pick = (pair) => (lang() === 'ko' ? pair?.[0] : pair?.[1]) ?? '';
  return showMenu(TEMPLATES.map(([id, , glyph]) => ({ id: `custom:${id}`, label: pick(TEMPLATE_NAMES[id]), icon: glyph })), anchor ?? anchorBelow(root.querySelector('[data-menu="file"]')), 'context', { handlers, header: { icon: 'templateNew', title: t('action.newFromTemplate') } });
}

function clearRecentAll() {
  state.recent = [];
  state.recentDirs = [];
  storeRecent(globalThis.localStorage, []);
  storeRecentDirs(globalThis.localStorage, []);
  notify('success', t('notice.recentCleared'));
  renderAll();
}

async function recentFoldersMenu(anchor) {
  const items = state.recentDirs.length
    ? state.recentDirs.map((item, index) => ({ id: `custom:dir:${index}`, label: item.path, icon: 'folder' }))
    : [{ id: 'none', label: t('recent.noFolders'), icon: 'info', disabled: true }];
  const handlers = Object.fromEntries(state.recentDirs.map((item, index) => [`custom:dir:${index}`, () => files.openWithDialog(item.path)]));
  return showMenu(items, anchor ?? anchorBelow(root.querySelector('[data-menu="file"]')), 'context', { handlers, header: { icon: 'recentFolder', title: t('action.recentFolders') } });
}

// ───────────────────────── background (animated / picture)

let appBackground = null;
let startBackground = null;
let startBackgroundChangedAt = Date.now();

function backgroundColors() {
  const theme = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme);
  return { bg: theme.colors.bg, accent: theme.colors.accent, text: theme.colors.text, dark: theme.dark, danger: '#e5484d' };
}

function updateBackgroundState() {
  const s = state.settings;
  const layer = root.querySelector('.app-bg');
  if (!layer) return;
  if (!appBackground) appBackground = new AnimatedBackground(layer.querySelector('.anim-bg'), { colors: backgroundColors, speed: () => motionFactor(s.motionSpeed), kind: s.animation });
  appBackground.speed = () => motionFactor(state.settings.motionSpeed);
  appBackground.setKind(s.animation);
  if (startBackground && startBackground.kind !== s.animation) startBackgroundChangedAt = Date.now();
  startBackground?.setKind(s.animation);
  const showStart = state.showStart || !activeTab();
  const animated = s.backgroundKind === 'animated' && !showStart && !s.animationOnStartOnly && s.backgroundOpacity > 0;
  layer.classList.toggle('animated', animated);
  layer.classList.toggle('image', s.backgroundKind === 'image' && Boolean(state.backgroundUrl));
  layer.style.setProperty('--bg-opacity', String(s.backgroundOpacity / 100));
  const image = layer.querySelector('.image-bg');
  const fit = s.backgroundFit;
  image.style.backgroundImage = state.backgroundUrl && s.backgroundKind === 'image' ? `url("${state.backgroundUrl}")` : 'none';
  image.style.backgroundSize = { cover: 'cover', contain: 'contain', tile: 'auto', center: 'auto', stretch: '100% 100%' }[fit];
  image.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
  if (animated) appBackground.start(); else appBackground.stop();
  if (showStart && startBackground) {
    if (s.backgroundKind === 'animated') startBackground.start(); else { startBackground.stop(); startBackground.draw(); }
  }
}

function randomAnimation(current) {
  const others = ANIMATIONS.filter((kind) => kind !== current);
  return others[Math.floor(Math.random() * others.length)];
}

function rotateStartBackground() {
  startBackgroundChangedAt = Date.now();
  const next = randomAnimation(state.settings.animation);
  const canvas = root.querySelector('#start-page .start-bg');
  if (!canvas) { updateSettings({ animation: next }, { quiet: true }); return; }
  canvas.classList.add('fading');
  setTimeout(() => {
    updateSettings({ animation: next }, { quiet: true });
    startBackground?.setKind(next);
    root.querySelector('#start-page .start-bg')?.classList.remove('fading');
  }, 450);
}

function tickStartBackground() {
  const s = state.settings;
  const showing = (state.showStart || !activeTab()) && s.backgroundKind === 'animated' && s.animationInterval > 0 && !document.hidden && !tutorial?.state?.().active;
  if (!showing) { startBackgroundChangedAt = Date.now(); return; }
  if (Date.now() - startBackgroundChangedAt >= s.animationInterval * 1000) rotateStartBackground();
}

function shuffleBackground() {
  const next = (startBackground ?? appBackground)?.shuffle() ?? ANIMATIONS[0];
  updateSettings({ animation: next, backgroundKind: 'animated' });
  notify('info', t('notice.animation', { name: t(`animation.${next}`) }));
}

async function loadBackground() {
  try {
    state.backgroundUrl = await native.backgroundUrl(state.settings);
  } catch (error) {
    state.backgroundUrl = null;
    showError('error.background', error);
  }
  updateBackgroundState();
  if (state.showStart || !activeTab()) renderStartPage();
}

async function chooseBackground() {
  try {
    if (desktop) {
      const path = await native.chooseImage(state.settings.lastDirectory);
      if (path) await setBackgroundFromPath(path);
    } else {
      const [file] = await native.pickWithInput('image/*');
      if (file) await setBackgroundFromFile(file);
    }
  } catch (error) {
    showError('error.background', error);
  }
}

async function setBackgroundFromPath(path) {
  const stored = await native.importBackground(path, 'background');
  files.rememberDirectory(directoryOf(path));
  updateSettings({ backgroundImage: stored, backgroundName: baseName(path), backgroundKind: 'image', lastDirectory: directoryOf(path) || state.settings.lastDirectory });
  await loadBackground();
  notify('success', t('notice.background'));
}

async function setBackgroundFromFile(file) {
  await native.storeWebBackground(file);
  updateSettings({ backgroundImage: `web:${file.name}:${Date.now()}`, backgroundName: file.name, backgroundKind: 'image' });
  await loadBackground();
  notify('success', t('notice.background'));
}

async function removeBackground() {
  await native.clearBackground();
  state.backgroundUrl = null;
  updateSettings({ backgroundImage: null, backgroundName: '', backgroundKind: state.settings.backgroundKind === 'image' ? 'animated' : 'none' });
  notify('success', t('notice.backgroundCleared'));
}

// ───────────────────────── settings, theme

const isNumberField = (input) => input?.dataset?.type === 'num' || input?.dataset?.type === 'percent';
/** Steps a number field by its step (Shift ×10), kept in 0–100 for percents, and applies it. */
function stepField(input, direction, big = false) {
  const step = (Number(input.dataset.step) || 1) * (big ? 10 : 1) * direction;
  const current = parseFloat(String(input.value).replace(',', '.')) || 0;
  let value = Math.round((current + step) * 100) / 100;
  if (input.dataset.type === 'percent') value = Math.max(0, Math.min(100, value));
  if (input.dataset.min !== undefined) value = Math.max(Number(input.dataset.min), value);
  if (input.dataset.max !== undefined) value = Math.min(Number(input.dataset.max), value);
  input.value = String(value);
  setFromControl(input);
}

function updateSettings(patch, { quiet = false } = {}) {
  const previous = state.settings;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  useCustomPalettes(state.settings.customPalettes);
  if (quiet) return;
  applySettings(previous);
}

function applySettings(previous = {}) {
  const s = state.settings;
  useCustomPalettes(s.customPalettes);
  const theme = resolveTheme(s.theme, prefersDark(), s.customTheme);
  applyTheme(theme);
  applyFont(s);
  native.setWindowTheme(theme.dark);
  if (s.language !== getLanguage()) {
    setLanguage(s.language);
    native.setBackendLanguage(s.language);
    if (previous.language) notify('info', t('notice.language'));
    renderShellTexts();
  }
  if (s.backgroundImage !== previous.backgroundImage && previous.theme !== undefined) loadBackground();
  if (s.theme !== previous.theme && previous.theme) notify('info', t('notice.theme', { name: themeName(s.theme, getLanguage()) }));
  if (s.autoSaveMinutes !== previous.autoSaveMinutes) files.scheduleAutoSave();
  renderAll();
  updateMinimumWidth();
  // The player window takes the same theme, font and language.
  if (playerWindow) playerChannel?.postMessage({ type: 'look' });
}

/** Texts drawn once with the shell (splitter tips, panel names) follow the language. */
function renderShellTexts() {
  root.querySelectorAll('.panel-split').forEach((el) => { el.title = t('tip.panelSplitter'); });
  root.querySelector('#left-panel')?.setAttribute('aria-label', t('panel.left'));
  root.querySelector('#right-panel')?.setAttribute('aria-label', t('panel.right'));
  root.querySelector('#bottom-panel')?.setAttribute('aria-label', t('panel.variables'));
}

function openThemePicker(anchor) {
  const element = root.querySelector('.split-button [data-command="themeMenu"]')?.closest('.split-button') ?? root.querySelector('[data-command="themeMenu"]');
  const current = state.settings.theme;
  const L = getLanguage();
  const handlers = {
    'custom:theme-custom': () => updateSettings({ theme: CUSTOM }),
    'custom:theme-custom-settings': () => popups.open('settings', { tab: 'appearance', themeGroup: 'custom' }),
    'custom:theme-system': () => updateSettings({ theme: SYSTEM }),
  };
  const themeItems = (list) => list.map((theme) => {
    handlers[`custom:theme:${theme.id}`] = () => updateSettings({ theme: theme.id });
    return { id: `custom:theme:${theme.id}`, label: themeName(theme.id, L), swatch: theme.swatch, checked: current === theme.id };
  });
  const custom = resolveTheme(CUSTOM, prefersDark(), state.settings.customTheme);
  const group = (key, glyph, title, children) => ({ id: `grid:${key}`, grid: true, columns: 2, label: title, icon: glyph, items: children });
  const items = [
    { id: 'custom:theme-custom', label: t('theme.customUse'), swatch: custom.swatch, checked: current === CUSTOM },
    { id: 'custom:theme-custom-settings', label: t('theme.customSettings'), icon: 'gear' },
    { separator: true },
    { id: 'custom:theme-system', label: themeName(SYSTEM, L), icon: 'sun', checked: current === SYSTEM },
    group('themesDark', 'moon', t('theme.darkGroup', { count: DARK_THEMES.length }), themeItems(DARK_THEMES)),
    group('themesLight', 'sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), themeItems(LIGHT_THEMES)),
    { separator: true },
    ...menuItems(['theme']),
  ];
  return showMenu(items, anchor ?? anchorBelow(element), 'theme', { handlers, header: { icon: 'palette', title: t('theme.pickTitle') } });
}

// ───────────────────────── menus

const anchorFor = (command) => anchorBelow(root.querySelector(`[data-command="${CSS.escape(command)}"]`)?.closest('.split-button') ?? root.querySelector(`[data-command="${CSS.escape(command)}"]`) ?? root.querySelector('#toolbar'));

function withChildren(items, handlers, depth = 0) {
  return items.map((item) => {
    if (!item.submenu || item.children || depth > 3) return item;
    const key = item.id.slice('submenu:'.length);
    const dynamic = state.dynamicMenus.get(key);
    if (dynamic) Object.assign(handlers, dynamic.handlers);
    const children = dynamic ? dynamic.items : SUBMENUS[key] ? menuItems(SUBMENUS[key].items) : null;
    return children ? { ...item, children: withChildren(children, handlers, depth + 1) } : item;
  });
}

async function showMenu(items, anchor, name = 'context', context = {}) {
  state.openMenu = name;
  renderMenubar();
  const header = context.header ?? (MENUS[name] ? { icon: MENU_ICONS[name], title: t(`menu.${name}`) } : { icon: 'designFile', title: 'MyAppDesigner' });
  context = { ...context, handlers: { ...context.handlers } };
  items = withChildren(items, context.handlers);
  const result = await popups.open('menu', { items, name, header }, { anchor });
  if (state.openMenu === name) {
    state.openMenu = null;
    state.lastMenuClose = { name, at: Date.now() };
    renderMenubar();
  }
  const id = result?.id;
  if (!id) return undefined;
  if (id.startsWith('submenu:')) {
    const key = id.slice('submenu:'.length);
    const at = result.at ?? anchor;
    const where = { x: at.x, y: at.y, flipY: at.flipY ?? at.y };
    const dynamic = state.dynamicMenus.get(key);
    if (dynamic) return showMenu(dynamic.items, where, name, { ...context, handlers: { ...context.handlers, ...dynamic.handlers }, header: dynamic.header });
    return showMenu(menuItems(SUBMENUS[key].items), where, name, { ...context, header: { icon: SUBMENUS[key].icon, title: t(`submenu.${key}`) } });
  }
  if (id.startsWith('custom:')) return context.handlers?.[id]?.();
  return run(id, context);
}

function showSubmenu(key, anchor) {
  return showMenu(menuItems(SUBMENUS[key].items), anchor, 'context', { header: { icon: SUBMENUS[key].icon, title: t(`submenu.${key}`) } });
}

const MENU_HOVER_MS = 140;

function openMenubarMenu(name) {
  const element = root.querySelector(`[data-menu="${name}"]`);
  if (!element) return;
  showMenu(menuItems(MENUS[name]), anchorBelow(element), name);
}

const sub = (key) => ({ sub: key });

/** A submenu of custom entries (context menus): registered for the menu window to open. */
function dynamicSubmenu(key, label, glyph, items, handlers) {
  state.dynamicMenus.set(key, { items, handlers, header: { icon: glyph, title: label } });
  return { id: `submenu:${key}`, label, icon: glyph, submenu: true };
}

/** Context menus: layers, the canvas, pages, layer rows, tabs, panels, the start page, the status bar. */
function contextMenu(event, kind, payload = {}) {
  const anchor = anchorAt(event);
  const tab = activeTab();
  if (kind === 'layer') {
    const sel = selNodes();
    const first = sel[0];
    if (sel.length > 1) {
      // Several layers: arranging them together comes first.
      const allComponents = sel.every((n) => n.type === 'COMPONENT');
      const items = menuItems([
        'copy', 'cut', 'duplicate', 'delete', '-', sub('align'), sub('order'), '-',
        'group', 'frameSelection', 'autoLayout', ...(allComponents ? ['combineVariants'] : ['createComponent']), '-',
        'mask', sub('boolean'), sub('flip'), '-', 'copyProperties', 'pasteProperties', sub('copyAs'), '-', 'lock', 'hide', '-', 'zoomSelection', 'exportLayers',
      ]);
      return showMenu(items, anchor, 'context', { point: payload.point, header: { icon: 'selectAll', title: t('status.selected', { count: sel.length }) } });
    }
    const isFrame = first && ['FRAME', 'COMPONENT', 'SECTION'].includes(first.type);
    const isGroup = first?.type === 'GROUP' || first?.type === 'BOOLEAN';
    const isText = first?.type === 'TEXT';
    const items = menuItems([
      'copy', 'cut', 'paste', 'pasteHere', 'duplicate', 'delete', '-', sub('copyAs'), 'copyProperties', 'pasteProperties', '-',
      sub('order'), sub('select'), '-',
      ...(isGroup ? ['ungroup'] : ['group']), 'frameSelection', ...(isFrame ? ['autoLayout', 'removeAutoLayout'] : []), '-',
      ...(first?.type === 'INSTANCE' ? ['gotoMain', 'resetInstance', 'detachInstance'] : ['createComponent']), '-',
      ...(isText ? [sub('textStyle'), sub('textAlign'), sub('textList'), '-'] : []),
      'mask', sub('boolean'), sub('flip'), '-', 'lock', 'hide', 'rename', '-',
      'addInteraction', ...(isFrame ? ['addFlow', 'play'] : []), 'addComment', '-', 'zoomSelection', 'exportImage',
    ]);
    return showMenu(items, anchor, 'context', { point: payload.point, header: { icon: first ? layerIcon(first) : 'frameLayer', title: first?.name ?? '' } });
  }
  if (kind === 'canvas') {
    // Empty canvas: paste, put something new right here, view and page commands.
    const at = payload.point;
    const place = (tool) => () => {
      const [w, hh] = PRESET_SIZES[tool] ?? [100, 100];
      const box = { x: at.x, y: at.y, width: w, height: hh };
      if (TOOLS[tool]?.preset) return ops.createLayer('PRESET', box, { tool, container: tool === 'screen' ? null : state.view?.containerAt(at)?._ref ?? null });
      return ops.createLayer(TOOLS[tool].create, box, { tool, container: tool === 'frame' ? null : state.view?.containerAt(at)?._ref ?? null });
    };
    const here = ['screen', 'frame', 'rect', 'ellipse', 'sticky', 'table', 'annotation', 'hotspot'];
    const handlers = Object.fromEntries(here.map((tool) => [`custom:here:${tool}`, place(tool)]));
    const recent = (state.settings.recentAssets ?? []).slice(0, 6).map((id) => assetById(id)).filter(Boolean);
    for (const item of recent) handlers[`custom:asset:${item.id}`] = () => ops.insertAsset(item.id, at);
    return showMenu([
      ...menuItems(['paste', 'pasteHere', 'selectAll', '-']),
      dynamicSubmenu('addHere', t('context.addHere'), 'insertPanel', here.map((tool) => ({ id: `custom:here:${tool}`, label: t(`tool.${tool}`), icon: TOOLS[tool].icon })), handlers),
      ...(recent.length ? [dynamicSubmenu('recentHere', t('context.recentHere'), 'recent', recent.map((item) => ({ id: `custom:asset:${item.id}`, label: getLanguage() === 'ko' ? item.ko : item.name, icon: 'insertPanel' })), handlers)] : []),
      ...menuItems(['-', sub('zoom'), sub('show'), sub('pages'), '-', 'addComment', 'addFlow', 'play', '-', 'layersTab', 'insertTab', '-', 'exportAllFrames', 'exportSvg']),
    ], anchor, 'context', { point: at, handlers, header: { icon: 'pagesPanel', title: tab?.page?.name ?? '' } });
  }
  if (kind === 'insertTool') {
    const id = payload.id;
    const command = commands[id];
    const handlers = {
      'custom:use': () => run(id),
      'custom:keep': () => { run(id); state.toolLocked = true; notify('info', t('notice.toolLocked')); },
    };
    const isTool = id.startsWith('tool:');
    return showMenu([
      { id: 'custom:use', label: t(isTool ? 'context.useTool' : 'context.runCommand'), icon: command?.icon ?? 'moveTool', disabled: !commandEnabled(id) },
      ...(isTool ? [{ id: 'custom:keep', label: t('context.keepTool'), icon: 'lock' }] : []),
      { separator: true }, ...menuItems(['tool:move', '-', 'layersTab', sub('panels')]),
    ], anchor, 'context', { handlers, header: { icon: command?.icon ?? 'moveTool', title: command ? t(command.label) : '' } });
  }
  if (kind === 'insertAsset') {
    const item = assetById(payload.id);
    if (!item) return undefined;
    const group = payload.group;
    const handlers = {
      'custom:insert': () => ops.insertAsset(item.id),
      'custom:fold': () => runAct({ dataset: { act: 'toggleInsertGroup', arg: group } }),
      'custom:foldAll': () => runAct({ dataset: { act: 'foldInsertGroups', arg: 'fold' } }),
      'custom:openAll': () => runAct({ dataset: { act: 'foldInsertGroups', arg: 'open' } }),
      'custom:clearRecent': () => { updateSettings({ recentAssets: [] }, { quiet: true }); renderLeft(); },
      'custom:copyName': () => native.clipboardWrite(getLanguage() === 'ko' ? item.ko : item.name).catch(() => {}),
      'custom:editPalette': () => runAct({ dataset: { act: 'editPalette', arg: item.id } }),
      'custom:deletePalette': () => runAct({ dataset: { act: 'deletePalette', arg: item.id } }),
      'custom:newPalette': () => runAct({ dataset: { act: 'newPalette' } }),
    };
    const mine = group === 'myPalettes';
    return showMenu([
      { id: 'custom:insert', label: t('context.insertMiddle'), icon: 'insertPanel' },
      { id: 'custom:copyName', label: t('context.copyName'), icon: 'copy' },
      ...(mine ? [{ separator: true }, { id: 'custom:editPalette', label: t('palette.edit'), icon: 'edit' }, { id: 'custom:deletePalette', label: t('palette.delete'), icon: 'trash' }, { id: 'custom:newPalette', label: t('palette.new'), icon: 'paletteNew' }] : []),
      { separator: true },
      { id: 'custom:fold', label: t('insert.fold'), icon: 'chevronDown' },
      { id: 'custom:foldAll', label: t('insert.foldAllTip'), icon: 'collapseAll' },
      { id: 'custom:openAll', label: t('insert.openAllTip'), icon: 'expandAll' },
      ...(group === 'recent' ? [{ id: 'custom:clearRecent', label: t('context.clearRecent'), icon: 'clearHistory' }] : []),
    ], anchor, 'context', { handlers, header: { icon: 'insertPanel', title: getLanguage() === 'ko' ? item.ko : item.name } });
  }
  if (kind === 'leftPanel') {
    const insertTab = state.settings.leftTab !== 'layers';
    const handlers = {
      'custom:foldAll': () => runAct({ dataset: { act: 'foldInsertGroups', arg: 'fold' } }),
      'custom:openAll': () => runAct({ dataset: { act: 'foldInsertGroups', arg: 'open' } }),
      'custom:clearSearch': () => { state.insertQuery = ''; state.layerQuery = ''; renderLeft(); },
      'custom:collapseLayers': () => runAct({ dataset: { act: 'collapseLayers' } }),
    };
    return showMenu([
      ...(insertTab
        ? [{ id: 'custom:foldAll', label: t('insert.foldAllTip'), icon: 'collapseAll' }, { id: 'custom:openAll', label: t('insert.openAllTip'), icon: 'expandAll' }, ...menuItems(['libraries'])]
        : [...menuItems(['selectAll', 'selectNone', '-', 'addPage']), { id: 'custom:collapseLayers', label: t('context.collapseLayers'), icon: 'collapseAll' }]),
      { id: 'custom:clearSearch', label: t('context.clearSearch'), icon: 'search' },
      { separator: true }, ...menuItems(['layersTab', 'insertTab', '-', 'leftPanel', sub('panels')]),
    ], anchor, 'context', { handlers, header: { icon: insertTab ? 'insertPanel' : 'layersPanel', title: t(insertTab ? 'panel.insert' : 'panel.layers') } });
  }
  if (kind === 'rightPanel') {
    const tabId = state.settings.rightTab;
    const byTab = {
      design: ['copyProperties', 'pasteProperties', 'rename', '-', sub('align'), sub('component')],
      prototype: ['addInteraction', 'addFlow', 'play', '-', 'showAllLinks'],
      inspect: ['copyAsCss', 'copyAsSvg', 'copyAsPng', '-', 'exportCss', 'exportHtml', 'exportTokens'],
      comments: ['addComment', 'showComments'],
      history: ['saveVersion', 'undo', 'redo'],
    };
    return showMenu(menuItems([...(byTab[tabId] ?? byTab.design), '-', 'designTab', 'prototypeTab', 'inspectTab', 'commentsTab', 'historyTab', '-', 'rightPanel']), anchor, 'context', { header: { icon: RIGHT_TABS.find(([id]) => id === tabId)?.[1] ?? 'designPanel', title: t(`panel.${tabId}`) } });
  }
  if (kind === 'bottomPanel') return showMenu(menuItems([...(app.bottomMenu?.() ?? []), '-', 'bottomPanel', sub('panels')]), anchor, 'context', { header: { icon: 'panelBottom', title: t('panel.bottom') } });
  if (kind === 'page') {
    const id = payload.id;
    const handlers = {
      'custom:rename': () => ops.renamePage(id),
      'custom:duplicate': () => ops.duplicatePage(id),
      'custom:delete': () => ops.deletePage(id),
      'custom:up': () => ops.movePage(id, -1),
      'custom:down': () => ops.movePage(id, 1),
    };
    const pages = tab?.doc.pages ?? [];
    const index = pages.findIndex((p) => p.id === id);
    return showMenu([
      { id: 'custom:rename', label: t('page.rename'), icon: 'edit' },
      { id: 'custom:duplicate', label: t('page.duplicate'), icon: 'duplicate' },
      { id: 'custom:up', label: t('page.moveUp'), icon: 'arrowUp', disabled: index <= 0 },
      { id: 'custom:down', label: t('page.moveDown'), icon: 'arrowDown', disabled: index >= pages.length - 1 },
      { separator: true },
      { id: 'custom:delete', label: t('page.delete'), icon: 'trash', disabled: pages.length < 2 },
      { separator: true }, ...menuItems(['addPage']),
    ], anchor, 'context', { handlers, header: { icon: 'pagesPanel', title: pages[index]?.name ?? '' } });
  }
  if (kind === 'tab') {
    activate(payload.id);
    return showMenu(menuItems(['save', 'saveAs', 'saveTemplate', '-', 'print', '-', 'closeTab', 'closeAll', '-', 'new']), anchor, 'context', { header: { icon: 'designFile', title: docName(activeTab()) } });
  }
  if (kind === 'panel') return showMenu(menuItems([sub('panels'), '-', 'settings']), anchor, 'context', { header: { icon: 'panelLeft', title: t('submenu.panels') } });
  if (kind === 'start') return showMenu(menuItems(['new', 'newFromTemplate', 'open', 'importDesign', 'recent', '-', 'shuffleBackground', 'backgroundImage', '-', 'tutorial', 'about']), anchor, 'context', { header: { icon: 'home', title: t('action.startPage') } });
  if (kind === 'status') return showMenu(menuItems(['statusBar', '-', 'zoomIn', 'zoomOut', 'zoomReset', 'zoomFit', '-', 'theme', 'language']), anchor, 'context', { header: { icon: 'statusBar', title: t('action.statusBar') } });
  return showMenu(menuItems(['new', 'open', 'save', '-', 'undo', 'redo', '-', 'settings', 'about']), anchor, 'context', { header: { icon: 'designFile', title: 'MyAppDesigner' } });
}

function textContextMenu(element, event) {
  const anchor = anchorAt(event);
  const handlers = {
    'custom:cut': () => { element.focus(); document.execCommand('cut'); },
    'custom:copy': () => { element.focus(); document.execCommand('copy'); },
    'custom:paste': async () => { element.focus(); const text = await native.clipboardRead().catch(() => ''); document.execCommand('insertText', false, text ?? ''); },
    'custom:selectAll': () => { element.focus(); element.select?.(); },
    'custom:undo': () => { element.focus(); document.execCommand('undo'); },
  };
  const hasSel = element.selectionStart !== element.selectionEnd;
  return showMenu([
    { id: 'custom:undo', label: t('action.undoText'), icon: 'undo', shortcut: keyLabel('Ctrl+Z') }, { separator: true },
    { id: 'custom:cut', label: t('action.cut'), icon: 'cut', shortcut: keyLabel('Ctrl+X'), disabled: !hasSel },
    { id: 'custom:copy', label: t('action.copy'), icon: 'copy', shortcut: keyLabel('Ctrl+C'), disabled: !hasSel },
    { id: 'custom:paste', label: t('action.paste'), icon: 'paste', shortcut: keyLabel('Ctrl+V') }, { separator: true },
    { id: 'custom:selectAll', label: t('action.selectText'), icon: 'selectAll', shortcut: keyLabel('Ctrl+A') },
  ], anchor, 'context', { handlers, header: { icon: 'edit', title: t('menu.edit') } });
}

// ───────────────────────── object helpers used by commands

async function copyAs(kind) {
  const sel = selNodes();
  if (!sel.length) return;
  const tab = activeTab();
  try {
    if (kind === 'css') {
      await native.clipboardWrite(sel.map((n) => cssCode(n)).join('\n\n'));
    } else {
      const info = files.svgOf(sel);
      if (kind === 'svg') await native.clipboardWrite(info.svg);
      else {
        const bytes = await files.imageBytes(info, 'png', { scale: 2 });
        const blob = new Blob([bytes], { type: 'image/png' });
        if (globalThis.ClipboardItem && navigator.clipboard?.write) await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        else throw new Error(t('error.clipboardImage'));
      }
    }
    notify('success', t('notice.copiedAs', { kind: kind.toUpperCase() }));
  } catch (error) { showError('error.copy', error, tab ? docName(tab) : ''); }
}

const PROPERTY_FIELDS = ['fills', 'strokes', 'strokeWeight', 'strokeAlign', 'strokeDashes', 'effects', 'opacity', 'blendMode', 'cornerRadius', 'cornerRadii', 'layoutGrids', 'styleIds',
  'fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'textAlignH', 'textAlignV', 'textDecoration', 'textCase'];

function copyProperties() {
  const n = selNodes()[0];
  if (!n) return;
  state.copiedProperties = Object.fromEntries(PROPERTY_FIELDS.filter((key) => n[key] !== undefined).map((key) => [key, clone(n[key])]));
  notify('info', t('notice.propertiesCopied'));
  renderToolbarState();
}

function pasteProperties() {
  const props = state.copiedProperties;
  if (!props) return;
  change('op.pasteProperties', (d) => {
    for (const ref of state.selection) {
      const target = resolvedOf(ref);
      const patch = Object.fromEntries(Object.entries(props).filter(([key]) => target?.type === 'TEXT' || !['fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'textAlignH', 'textAlignV', 'textDecoration', 'textCase'].includes(key)).map(([k, v]) => [k, clone(v)]));
      if (splitRef(ref).inInstance) { setOverride(d, ref, patch); continue; }
      const n = findNode(d, ref);
      if (n) Object.assign(n, patch);
    }
  });
}

async function saveVersionAsk() {
  const name = await prompt({ title: t('history.save'), label: t('history.name'), value: '', icon: 'history' });
  if (name === null) return;
  change('op.version', (d) => saveVersion(d, name.trim(), '', state.settings.authorName));
  showRightTab('history');
}

function addFlowFromSelection() {
  const frames = selNodes().filter((n) => !n._parent || n._parent.type === 'SECTION');
  if (!frames.length) return;
  change('op.flow', (d, page) => { for (const f of frames) addFlow(page, f._ref, f.name); });
  showRightTab('prototype');
}

function addInteractionToSelection() {
  const ref = state.selection[0];
  if (!ref) return;
  canvasApi.addInteraction(ref, createInteraction('click'));
  showRightTab('prototype');
}

// ───────────────────────── prototype player

// The player runs in a window of its own (src/playerwin.js: an OS window on the desktop, a browser window
// on the web), sized and moved apart from the editor; it gets the design over PLAYER_CHANNEL and follows
// edits made here while it shows. While the tutorial runs it shows inside this window (so a recording of
// this window shows it).

const playerChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(PLAYER_CHANNEL) : null;
/** What the player window shows: { docId, show } (show: the last "show" message), or null. */
let playerWindow = null;
playerChannel?.addEventListener('message', (event) => {
  const message = event.data ?? {};
  if (message.type === 'request' && playerWindow) playerChannel.postMessage(playerWindow.show);
  else if (message.type === 'closed') { playerWindow = null; renderToolbarState(); }
});

let playerUpdate = null;
/** An edit of the design the player window shows: sent once the editing pauses a moment. */
function updatePlayerWindow() {
  if (!playerWindow || !playerChannel) return;
  clearTimeout(playerUpdate);
  playerUpdate = setTimeout(() => {
    const tab = state.docs.find((d) => d.id === playerWindow?.docId);
    if (!tab) return;
    const doc = serializeDesign(tab.doc);
    playerWindow.show = { ...playerWindow.show, doc };
    playerChannel.postMessage({ type: 'update', doc });
  }, 300);
}

function closePlayerWindow() {
  if (!playerWindow) return;
  playerWindow = null;
  playerChannel?.postMessage({ type: 'close' });
  renderToolbarState();
}

/** A size for a new player window that shows the screen whole, within the monitor. */
function playerWindowSize(tab, start) {
  const frame = (start && findNode(tab.doc, String(start).split('/').pop())) ?? topFrames(tab.page)[0];
  const availW = globalThis.screen?.availWidth ?? 1600; const availH = globalThis.screen?.availHeight ?? 1000;
  const w = Math.max(640, Math.min(availW * 0.9, (frame?.width ?? 1200) + 96));
  const h = Math.max(480, Math.min(availH * 0.9, (frame?.height ?? 800) + 44 + 26 + 96));
  return { width: Math.round(w), height: Math.round(h) };
}

function playPrototype(startId = null) {
  const tab = activeTab();
  if (!tab) return;
  state.view?.finishText?.();
  closePlayer();
  const sel = selNodes();
  // A flow of the Prototype tab: its starting screen.
  if (startId && typeof startId === 'object') startId = (tab.page.flows ?? []).find((f) => f.id === startId.flowId)?.startId ?? null;
  const start = startId ?? (sel.length ? (() => { let n = sel[0]; while (n._parent && n._parent.type !== 'SECTION') n = n._parent; return n._ref; })() : null);
  if (!popups.inline && playerChannel) {
    const name = docName(tab);
    playerWindow = { docId: tab.id, show: { type: 'show', doc: serializeDesign(tab.doc), pageId: tab.page.id, startId: start, name } };
    playerChannel.postMessage(playerWindow.show);
    const size = playerWindowSize(tab, start);
    if (desktop) {
      const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
      native.invoke('open_player_window', { title: t('player.windowTitle', { name }), width: size.width, height: size.height, dark })
        .catch((error) => { playerWindow = null; showError('error.playerWindow', error); });
    } else {
      const left = Math.round((globalThis.screenX ?? 0) + Math.max(0, ((globalThis.outerWidth ?? size.width) - size.width) / 2));
      const top = Math.round((globalThis.screenY ?? 0) + Math.max(0, ((globalThis.outerHeight ?? size.height) - size.height) / 2));
      const opened = globalThis.open(`${location.pathname}?player=1`, 'myappdesigner-player', `popup,width=${size.width},height=${size.height},left=${left},top=${top}`);
      if (opened) opened.focus?.(); else { playerWindow = null; notify('error', t('player.blocked')); }
    }
    renderToolbarState();
    return;
  }
  const host = root.querySelector('#player-host');
  state.player = openPlayer(host, {
    doc: tab.doc, pageId: tab.page.id, startId: start, t, measure,
    openUrl: (href) => native.openExternal(href).catch((error) => showError('error.openUrl', error, href)),
    onClose: () => { state.player = null; root.classList.remove('playing'); renderToolbarState(); },
  });
  root.classList.add('playing');
}

function closePlayer() {
  if (state.player) { const p = state.player; state.player = null; p.close(); }
}

// ───────────────────────── document windows (guide, tutorial document)

async function openDocWindow(kind) {
  const info = DOC_KINDS[kind];
  if (!info) return undefined;
  popups.hideMenu?.();
  const url = `${location.pathname}?viewer=${kind}&lang=${getLanguage() === 'en' ? 'en' : 'ko'}`;
  if (popups.inline) return openDocFrame(kind, url);
  if (!desktop) {
    globalThis.open(url, `myappdesigner-${docLabel(kind)}`)?.focus?.();
    return undefined;
  }
  const dark = resolveTheme(state.settings.theme, prefersDark(), state.settings.customTheme).dark;
  try {
    await native.invoke('open_doc_window', { kind, title: docWindowTitle(t(info.title)), width: info.width, height: info.height, dark });
  } catch (error) {
    showError('error.docWindow', error);
  }
  return undefined;
}

function openDocFrame(kind, url) {
  const key = docLabel(kind);
  let frame = popups.frames.get(key);
  if (!frame) {
    frame = document.createElement('div');
    frame.className = `web-popup web-popup-doc web-popup-${key}`;
    frame.dataset.kind = key;
    frame.innerHTML = `<iframe title="${h(key)}" src="${h(url)}"></iframe>`;
    document.body.append(frame);
    popups.frames.set(key, frame);
  }
  return frame;
}

function closeDocFrames() {
  for (const kind of Object.keys(DOC_KINDS)) if (popups.frames.has(docLabel(kind))) popups.close(docLabel(kind));
}

// ───────────────────────── drop

function setDropActive(active) {
  state.dropActive = active;
  const overlay = root.querySelector('.drop-overlay');
  overlay.classList.toggle('visible', active);
  overlay.querySelector('span').textContent = t('drop.hint');
}

/** Where a drop lands on the canvas (page point), or null when not over it. */
function dropPoint(clientX, clientY) {
  if (!state.view || clientX === undefined) return null;
  const r = state.view.viewport.getBoundingClientRect();
  if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
  return state.view.toPage(clientX, clientY);
}

// ───────────────────────── events

function bindEvents() {
  root.addEventListener('click', (event) => {
    const target = event.target;
    const menu = target.closest('[data-menu]');
    if (menu) {
      const name = menu.dataset.menu;
      if (state.lastMenuClose.name === name && Date.now() - state.lastMenuClose.at < 300) return undefined;
      if (state.openMenu === name) return undefined;
      return openMenubarMenu(name);
    }
    if (target.closest('[data-home]')) return showStartPage(!state.showStart || !activeTab());
    const start = target.closest('[data-start]');
    if (start && !start.disabled) return onStartAction(start);
    const windowControl = target.closest('[data-window]');
    if (windowControl) return windowButton(windowControl.dataset.window);
    const docClose = target.closest('[data-doc-close]');
    if (docClose) { event.stopPropagation(); return closeDoc(state.docs.find((d) => d.id === docClose.dataset.docClose)); }
    const docTab = target.closest('[data-doc-tab]');
    if (docTab) { if (docTab.dataset.docTab !== state.active || state.showStart) activate(docTab.dataset.docTab); return undefined; }
    const step = target.closest('[data-tab-step]');
    if (step) { if (!step.disabled) cycleTab(Number(step.dataset.tabStep), { wrap: false }); return undefined; }
    const leftTab = target.closest('[data-left-tab]');
    if (leftTab) return showLeftTab(leftTab.dataset.leftTab);
    const rightTab = target.closest('[data-right-tab]');
    if (rightTab) return showRightTab(rightTab.dataset.rightTab);
    const command = target.closest('[data-command]');
    if (command && !command.disabled) {
      const id = command.dataset.command;
      const anchor = command.classList.contains('split-arrow') || ['themeMenu', 'exportMenu', 'alignMenu', 'booleanMenu', 'recentFolders', 'newFromTemplate'].includes(id) || id.startsWith('toolGroup:') ? anchorBelow(command.closest('.split-button') ?? command) : undefined;
      // A tool button pressed twice: the tool stays after drawing.
      if (id.startsWith('tool:') && event.detail === 2) { state.toolLocked = true; notify('info', t('notice.toolLocked')); }
      return run(id, { anchor });
    }
    const act = target.closest('[data-act]');
    if (act && !act.disabled) return runAct(act, event);
    const segment = target.closest('[data-set-value]');
    if (segment) return setFromControl(segment);
    const page = target.closest('[data-page]');
    if (page) {
      if (event.detail === 2) return ops.renamePage(page.dataset.page);
      return ops.switchPage(page.dataset.page);
    }
    const layer = target.closest('[data-layer]');
    if (layer) return clickLayerRow(layer.dataset.layer, event);
    const comment = target.closest('[data-comment-id]');
    if (comment && !target.closest('input, button')) return ops.gotoComment(comment.dataset.commentId);
    const styleRow = target.closest('[data-style-id]');
    if (styleRow && !target.closest('button')) return runAct(Object.assign(document.createElement('button'), { dataset: { act: 'applyStyle', arg: styleRow.dataset.styleId } }));
    return undefined;
  });

  root.addEventListener('dblclick', (event) => {
    const layer = event.target.closest('[data-layer]');
    if (layer && !event.target.closest('button')) { ops.renameSelection(layer.dataset.layer); return; }
    const docTab = event.target.closest('[data-doc-tab]');
    if (docTab) run('rename');
  });

  root.addEventListener('contextmenu', (event) => {
    const editable = event.target.closest('input:not([type="range"]):not([type="checkbox"]), textarea');
    if (editable && !editable.classList.contains('text-editor')) { event.preventDefault(); return textContextMenu(editable, event); }
    if (event.defaultPrevented) return undefined;
    event.preventDefault();
    const docTab = event.target.closest('[data-doc-tab]');
    if (docTab) return contextMenu(event, 'tab', { id: docTab.dataset.docTab });
    const page = event.target.closest('[data-page]');
    if (page) return contextMenu(event, 'page', { id: page.dataset.page });
    const layer = event.target.closest('[data-layer]');
    if (layer) { if (!state.selection.includes(layer.dataset.layer)) ops.select([layer.dataset.layer]); return contextMenu(event, 'layer'); }
    if (event.target.closest('#start-page')) return contextMenu(event, 'start');
    if (event.target.closest('#statusbar')) return contextMenu(event, 'status');
    const toolTile = event.target.closest('#left-panel .dz-tool-tile[data-command]');
    if (toolTile) return contextMenu(event, 'insertTool', { id: toolTile.dataset.command });
    const assetTile = event.target.closest('#left-panel [data-drag-asset]');
    if (assetTile) return contextMenu(event, 'insertAsset', { id: assetTile.dataset.dragAsset, group: assetTile.closest('[data-insert-group]')?.dataset.insertGroup });
    if (event.target.closest('#left-panel')) return contextMenu(event, 'leftPanel');
    if (event.target.closest('#right-panel')) return contextMenu(event, 'rightPanel');
    if (event.target.closest('#bottom-panel')) return contextMenu(event, 'bottomPanel');
    if (event.target.closest('.side-panel, #toolbar, #menubar')) return contextMenu(event, 'panel');
    return contextMenu(event, 'default');
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.dataset.set && !target.dataset.setValue) return setFromControl(target);
    if (target.id === 'zoom-value') return setCanvasZoom(parseFloat(target.value) || 100);
    if (target.id === 'zoom-slider') return setCanvasZoom(CANVAS_ZOOM.steps[Number(target.value)]);
    if ('startToggle' in target.dataset) return updateSettings({ showStartPage: target.checked }, { quiet: true });
    if (target.dataset.startFx) return updateSettings({ [target.dataset.startFx]: /Ms$/.test(target.dataset.startFx) ? Number(target.value) : target.value }, { quiet: true });
    if ('startFxBack' in target.dataset) return updateSettings({ screenTransitionBack: target.checked }, { quiet: true });
    if ('startSpeed' in target.dataset) return updateSettings({ motionSpeed: Number(target.value) }, { quiet: true });
    if ('startOpacity' in target.dataset) return updateSettings({ startBackgroundOpacity: Number(target.value) }, { quiet: true });
    if ('startRandom' in target.dataset) return updateSettings({ animationRandom: target.checked }, { quiet: true });
    if ('startInterval' in target.dataset) { startBackgroundChangedAt = Date.now(); return updateSettings({ animationInterval: Number(target.value) }, { quiet: true }); }
    return undefined;
  });

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.id === 'bottom-search') {
      clearTimeout(bindEvents.searchTimer);
      bindEvents.searchTimer = setTimeout(() => { state.bottomQuery = target.value; const pos = target.selectionStart; target.blur(); renderBottom(); const input = root.querySelector('#bottom-search'); input?.focus(); input?.setSelectionRange(pos, pos); }, 200);
      return;
    }
    if (target.id === 'layer-search' || target.id === 'asset-search' || target.id === 'insert-search') {
      clearTimeout(bindEvents.searchTimer);
      bindEvents.searchTimer = setTimeout(() => {
        if (target.id === 'layer-search') state.layerQuery = target.value; else if (target.id === 'insert-search') state.insertQuery = target.value; else state.assetQuery = target.value;
        const pos = target.selectionStart;
        target.blur();
        renderLeft();
        const input = root.querySelector(`#${target.id}`);
        input?.focus();
        input?.setSelectionRange(pos, pos);
      }, 150);
    }
    if ('startSpeed' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; state.settings.motionSpeed = Number(target.value); }
    if ('startOpacity' in target.dataset) { target.parentElement.querySelector('output').textContent = `${target.value}%`; root.querySelector('#start-page')?.style.setProperty('--start-bg-alpha', String(Number(target.value) / 100)); }
    // A range or colour control changes the design live; its change event makes the undo step.
    if (target.dataset.set && (target.type === 'range' || target.type === 'color')) setFromControl(target, { live: true });
  });

  root.addEventListener('keydown', (event) => {
    const target = event.target;
    if (target.id === 'zoom-value' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); run(event.key === 'ArrowUp' ? 'zoomIn' : 'zoomOut'); return; }
    if (target.id === 'zoom-value' && event.key === 'Enter') { target.blur(); return; }
    if (target.dataset?.set && target.tagName === 'INPUT' && target.type === 'text') {
      if (event.key === 'Enter') { event.preventDefault(); setFromControl(target); target.blur(); return; }
      // Arrow keys step number fields (Shift ×10).
      if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && isNumberField(target)) {
        event.preventDefault();
        stepField(target, event.key === 'ArrowUp' ? 1 : -1, event.shiftKey);
      }
    }
    if (target.dataset?.reply !== undefined && event.key === 'Enter') { event.preventDefault(); const btn = target.parentElement.querySelector('[data-act="sendReply"]'); if (btn) runAct(btn); }
  });

  // Number fields, besides typing and the arrow keys: the ▲▼ buttons (Shift ×10) and the mouse wheel over the field being edited.
  root.addEventListener('click', (event) => {
    const spin = event.target.closest?.('.dz-spin [data-spin]');
    const input = spin?.closest('.dz-field')?.querySelector('input[data-set]');
    if (!input || !isNumberField(input)) return;
    event.preventDefault();
    stepField(input, Number(spin.dataset.spin), event.shiftKey);
  });
  root.addEventListener('wheel', (event) => {
    const input = event.target.closest?.('.dz-field')?.querySelector('input[data-set]');
    if (!input || !isNumberField(input) || document.activeElement !== input || !event.deltaY) return;
    event.preventDefault();
    stepField(input, event.deltaY < 0 ? 1 : -1, event.shiftKey);
  }, { passive: false });

  // Number fields: drag the label (or its icon) sideways to change the value; one undo step.
  root.addEventListener('pointerdown', (event) => {
    const label = event.button === 0 ? event.target.closest('.dz-field .dz-field-label, .dz-field.with-icon > svg') : null;
    const input = label?.closest('.dz-field')?.querySelector('input[data-set][data-type="num"], input[data-set][data-type="percent"]');
    if (!input || !activeTab()) return;
    event.preventDefault();
    const tab = activeTab();
    const before = tab.begin();
    const start = parseFloat(String(input.value).replace(',', '.')) || 0;
    const step = Number(input.dataset.step) || 1;
    pointerDrag(event, {
      cursor: 'ew-resize',
      move: (dx, dy, e) => {
        const value = Math.round((start + Math.round(dx) * step * (e.shiftKey ? 10 : 1)) * 100) / 100;
        input.value = input.dataset.type === 'percent' ? String(Math.max(0, Math.min(100, value))) : String(value);
        setFromControl(input, { live: true });
        state.view?.renderOverlay();
      },
      end: (e, moved) => { if (moved) { tab.commit(t('op.property'), before); afterChange(); } },
    });
  });

  // Layers panel: drag rows to reorder or move into frames; assets: drag a component onto the canvas.
  root.addEventListener('dragstart', (event) => {
    const row = event.target.closest?.('[data-layer]');
    if (row) { event.dataTransfer.setData('application/x-design-layer', row.dataset.layer); event.dataTransfer.effectAllowed = 'move'; return; }
    const asset = event.target.closest?.('[data-drag-component]');
    if (asset) { event.dataTransfer.setData('application/x-design-component', asset.dataset.dragComponent); event.dataTransfer.effectAllowed = 'copy'; return; }
    const item = event.target.closest?.('[data-drag-asset]');
    if (item) { event.dataTransfer.setData('application/x-design-asset', item.dataset.dragAsset); event.dataTransfer.effectAllowed = 'copy'; }
  });
  root.addEventListener('dragover', (event) => {
    const types = [...(event.dataTransfer?.types ?? [])];
    if (types.includes('application/x-design-layer')) {
      const row = event.target.closest?.('[data-layer]');
      if (!row) return;
      event.preventDefault();
      const r = row.getBoundingClientRect();
      const y = (event.clientY - r.top) / r.height;
      for (const el of root.querySelectorAll('.dz-layer.drop-before, .dz-layer.drop-after, .dz-layer.drop-inside')) el.classList.remove('drop-before', 'drop-after', 'drop-inside');
      row.classList.add(y < 0.3 ? 'drop-before' : y > 0.7 ? 'drop-after' : 'drop-inside');
    } else if ((types.includes('application/x-design-component') || types.includes('application/x-design-asset')) && event.target.closest?.('.design-viewport')) event.preventDefault();
  });
  root.addEventListener('drop', (event) => {
    const layerId = event.dataTransfer?.getData('application/x-design-layer');
    if (layerId) {
      event.preventDefault();
      event.stopPropagation();
      const row = event.target.closest?.('[data-layer]');
      for (const el of root.querySelectorAll('.dz-layer.drop-before, .dz-layer.drop-after, .dz-layer.drop-inside')) el.classList.remove('drop-before', 'drop-after', 'drop-inside');
      if (row && row.dataset.layer !== layerId) {
        const r = row.getBoundingClientRect();
        const y = (event.clientY - r.top) / r.height;
        // The list shows the top layer first: "before" in the list is above (in front of) the row.
        ops.dropLayer(layerId, row.dataset.layer, y < 0.3 ? 'before' : y > 0.7 ? 'after' : 'inside');
      }
      return;
    }
    const comp = event.dataTransfer?.getData('application/x-design-component');
    if (comp) {
      event.preventDefault();
      event.stopPropagation();
      const p = dropPoint(event.clientX, event.clientY);
      if (p) ops.insertComponent(comp, p);
      return;
    }
    const item = event.dataTransfer?.getData('application/x-design-asset');
    if (item) {
      event.preventDefault();
      event.stopPropagation();
      const p = dropPoint(event.clientX, event.clientY);
      if (p) ops.insertAsset(item, p);
    }
  });
  root.addEventListener('dragend', () => { for (const el of root.querySelectorAll('.dz-layer.drop-before, .dz-layer.drop-after, .dz-layer.drop-inside')) el.classList.remove('drop-before', 'drop-after', 'drop-inside'); });

  root.addEventListener('pointerover', (event) => {
    const row = event.target.closest?.('[data-layer]');
    const ref = row?.dataset.layer ?? null;
    if (state.view && state.view.hover !== ref && (row || bindEvents.hovering)) { bindEvents.hovering = Boolean(row); state.view.hover = ref; state.view.renderOverlay(); }
  });

  root.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
    if (event.target.closest('.design-viewport, .dz-player')) return;
    event.preventDefault();
    setUiZoom(state.settings.zoom + (event.deltaY < 0 ? ZOOM.step : -ZOOM.step));
  }, { passive: false });

  root.querySelector('#tabs').addEventListener('wheel', (event) => {
    const strip = root.querySelector('.tab-strip');
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    event.preventDefault();
    strip.scrollLeft += event.deltaY || event.deltaX;
    updateTabNav();
  }, { passive: false });

  root.querySelectorAll('[data-split="left"], [data-split="right"]').forEach((splitter) => splitter.addEventListener('pointerdown', (event) => {
    const side = splitter.dataset.split;
    if ((side === 'left' && !state.settings.showLeftPanel) || (side === 'right' && !state.settings.showRightPanel)) return;
    event.preventDefault();
    const key = side === 'left' ? 'leftWidth' : 'rightWidth';
    const startWidth = state.settings[key];
    pointerDrag(event, {
      cursor: 'col-resize',
      move: (dx) => {
        const width = Math.max(PANEL_MIN[side], Math.min(PANEL_MAX, startWidth + (side === 'left' ? dx : -dx)));
        root.style.setProperty(side === 'left' ? '--left-width' : '--right-width', `${width}px`);
        state.settings[key] = width;
      },
      end: (e, moved) => { if (moved) updateSettings({ [key]: state.settings[key] }, { quiet: true }); },
    });
  }));
  root.querySelector('[data-split="bottom"]').addEventListener('pointerdown', (event) => {
    if (!state.settings.showBottomPanel) return;
    event.preventDefault();
    const startHeight = bottomHeight();
    pointerDrag(event, {
      cursor: 'row-resize',
      move: (dx, dy) => {
        const max = Math.round(window.innerHeight * BOTTOM_MAX_SHARE);
        const height = Math.max(PANEL_MIN.bottom, Math.min(max, startHeight - dy));
        root.style.setProperty('--bottom-height', `${height}px`);
        state.settings.bottomHeight = height;
      },
      end: (e, moved) => { if (moved) updateSettings({ bottomHeight: state.settings.bottomHeight }, { quiet: true }); },
    });
  });

  let hoverTimer = 0;
  let hoverName = null;
  let lastPoint = null;
  const menubar = root.querySelector('#menubar');
  const cancelHover = () => { clearTimeout(hoverTimer); hoverTimer = 0; hoverName = null; };
  menubar.addEventListener('mousemove', (event) => {
    const moved = Boolean(lastPoint) && (lastPoint.x !== event.screenX || lastPoint.y !== event.screenY);
    lastPoint = { x: event.screenX, y: event.screenY };
    const item = event.target.closest?.('[data-menu]');
    if (!item) return cancelHover();
    const name = item.dataset.menu;
    if (!moved || hoverName === name || state.openMenu === name || state.player) return undefined;
    cancelHover();
    if (Date.now() - state.lastMenuClose.at < 400) return undefined;
    const open = () => {
      hoverTimer = 0;
      if (!item.isConnected || state.openMenu === name || hoverName !== name) return;
      if (Date.now() - state.lastMenuClose.at < 400) return;
      openMenubarMenu(name);
    };
    hoverName = name;
    if (MENUS[state.openMenu]) open();
    else hoverTimer = setTimeout(open, MENU_HOVER_MS);
    return undefined;
  });
  menubar.addEventListener('mouseleave', () => { cancelHover(); lastPoint = null; });
  menubar.addEventListener('mousedown', (event) => {
    cancelHover();
    if (!desktop || event.button !== 0 || !event.target.closest?.('[data-window-drag]')) return;
    event.preventDefault();
    if (event.detail === 2) appWindow?.toggleMaximize().catch(() => {});
    else native.invoke('window_drag', {}).catch(() => {});
  });
  root.querySelector('[data-resize-grip]')?.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    native.invoke('window_drag', { edge: 'SouthEast' }).catch(() => appWindow?.startResizeDragging('SouthEast').catch(() => {}));
  });

  window.addEventListener('resize', frameThrottle(() => {
    updateTabNav();
    root.style.setProperty('--bottom-height', `${bottomHeight()}px`);
  }));

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', (event) => { if (event.key === ' ' && state.view) state.view.spaceDown = false; }, true);

  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (state.settings.theme !== SYSTEM) return;
    applySettings({ ...state.settings, theme: '' });
  });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      const previous = state.settings;
      state.settings = loadSettings(globalThis.localStorage);
      applySettings(previous);
    } else if (event.key === RECENT_KEY || event.key === RECENT_DIRS_KEY) {
      state.recent = loadRecent(globalThis.localStorage);
      state.recentDirs = loadRecentDirs(globalThis.localStorage);
      if (state.showStart || !activeTab()) renderStartPage();
      renderToolbarState();
    }
  });

  if (!desktop) {
    let depth = 0;
    const isFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
    document.addEventListener('dragenter', (event) => { if (isFiles(event)) { depth += 1; setDropActive(true); event.preventDefault(); } });
    document.addEventListener('dragover', (event) => { if (isFiles(event)) event.preventDefault(); });
    document.addEventListener('dragleave', (event) => { if (!isFiles(event)) return; depth = Math.max(0, depth - 1); if (!depth) setDropActive(false); });
    document.addEventListener('drop', (event) => {
      if (!isFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDropActive(false);
      files.handleDroppedFiles([...(event.dataTransfer?.files ?? [])], dropPoint(event.clientX, event.clientY));
    });
    window.addEventListener('beforeunload', (event) => {
      if (state.docs.some((doc) => doc.dirty && !doc.template)) { event.preventDefault(); event.returnValue = ''; }
    });
  }

  // Pasting pictures or SVG from the system clipboard (Ctrl+V with an image copied elsewhere).
  document.addEventListener('paste', (event) => {
    if (event.target.closest?.('input, textarea') || !activeTab() || state.showStart) return;
    const items = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!items.length) return;
    event.preventDefault();
    files.handleDroppedFiles(items, null);
  });

  setInterval(() => {
    const clock = root.querySelector('#status-clock');
    if (clock) clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, 15000);
}

/** A row of the layers panel: select (Shift adds a range, Ctrl toggles). */
function clickLayerRow(ref, event) {
  if (event.shiftKey && state.selection.length) {
    const rows = [...root.querySelectorAll('.dz-layer[data-layer]')].map((el) => el.dataset.layer);
    const a = rows.indexOf(state.selection[state.selection.length - 1]);
    const b = rows.indexOf(ref);
    if (a >= 0 && b >= 0) { ops.select([...new Set([...state.selection, ...rows.slice(Math.min(a, b), Math.max(a, b) + 1)])]); return; }
  }
  if (event.ctrlKey || event.metaKey || event.shiftKey) {
    ops.select(state.selection.includes(ref) ? state.selection.filter((r) => r !== ref) : [...state.selection, ref]);
    return;
  }
  ops.select([ref]);
}

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if (state.player) return; // the player takes the keys while it shows
  if (tutorial?.active && key === 'escape') { event.preventDefault(); tutorial.stop(); return; }
  const editing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const mod = event.ctrlKey || event.metaKey;
  if (mod) {
    if (editing && ['x', 'c', 'v', 'z', 'y', 'a', 'b', 'i', 'u'].includes(key) && !(event.altKey)) return;
    if (key === 'tab') { event.preventDefault(); cycleTab(event.shiftKey ? -1 : 1); return; }
    const shortcut = SHORTCUTS.find(([k, shift, alt]) => k === key && shift === event.shiftKey && alt === event.altKey);
    if (shortcut) { event.preventDefault(); event.stopPropagation(); run(shortcut[3]); }
    return;
  }
  if (key === 'f1') { event.preventDefault(); run('about'); return; }
  if (key === 'f11') { event.preventDefault(); run('tutorial'); return; }
  if (editing) {
    if (key === 'escape' && !event.target.classList.contains('text-editor')) event.target.blur();
    return;
  }
  if (!activeTab() || state.showStart) return;
  const canvas = state.view;
  if (key === ' ' && canvas) { event.preventDefault(); canvas.spaceDown = true; return; }
  const plain = PLAIN_SHORTCUTS.find(([k, shift, alt]) => k === key && shift === event.shiftKey && alt === event.altKey);
  if (plain) { event.preventDefault(); run(plain[3]); return; }
  if (key === 'escape') {
    event.preventDefault();
    if (canvas?.vectorEdit) { canvas.stopVectorEdit(); return; }
    if (canvas?.drawing && state.tool === 'pen') { canvas.finishPen(); return; }
    if (state.tool !== 'move') { setTool('move'); return; }
    if (canvas?.measureLine) { canvas.measureLine = null; canvas.renderOverlay(); return; }
    if (canvas?.groupEdit && (!state.selection.length || state.selection.includes(canvas.groupEdit) || selNodes().every((n) => n._parent?._ref === canvas.groupEdit))) { canvas.leaveGroup(); return; }
    if (state.selection.length) { const parents = selNodes().map((n) => n._parent).filter(Boolean); ops.select(parents.length ? [parents[0]._ref] : []); }
    return;
  }
  if (key === 'delete' || key === 'backspace') { event.preventDefault(); if (canvas?.vectorEdit) return; run('delete'); return; }
  if (key === 'enter') {
    event.preventDefault();
    const sel = selNodes();
    if (sel.length === 1 && sel[0].type === 'TEXT') { canvas?.startText(sel[0]._ref); return; }
    if (sel.length === 1 && ['VECTOR', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'ARROW'].includes(sel[0].type)) { canvas?.startVectorEdit(sel[0]._ref); return; }
    run(event.shiftKey ? 'selectParent' : 'selectChildren');
    return;
  }
  if (key === 'tab' && state.selection.length) { event.preventDefault(); ops.selectSibling(event.shiftKey ? -1 : 1); return; }
  if (key.startsWith('arrow') && state.selection.length) {
    event.preventDefault();
    const step = event.shiftKey ? state.settings.bigNudge : state.settings.nudge;
    const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
    const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
    ops.nudgeSelection(dx, dy);
    return;
  }
  if (!event.altKey && key.length === 1) {
    // 0–9 set the opacity of the selection (1 = 10 %, 0 = 100 %).
    if (/^[0-9]$/.test(key) && state.selection.length && !event.shiftKey) { event.preventDefault(); setOpacityKey(key); return; }
    const tool = toolForKey(key, event.shiftKey);
    if (tool) { event.preventDefault(); setTool(tool); }
  }
}

function setOpacityKey(key) {
  const value = key === '0' ? 1 : Number(key) / 10;
  change('op.opacity', (d) => { for (const ref of state.selection) { if (splitRef(ref).inInstance) setOverride(d, ref, { opacity: value }); else { const n = findNode(d, ref); if (n) n.opacity = value; } } });
}

// ───────────────────────── popup actions

function bindPopupActions() {
  popups.on('error', (error) => showError('error.unexpected', error));
  popups.on('report-error', (data) => showError(data.titleKey ?? 'error.unexpected', Object.assign(new Error(data.message), { stack: data.detail ?? '' }), data.context ?? ''));
  popups.on('choose-background', () => chooseBackground());
  popups.on('clear-background', () => removeBackground());
  popups.on('shuffle-background', () => shuffleBackground());
  popups.on('open-recent', (data) => files.openRecent(data.path));
  popups.on('open-folder', (data) => files.openWithDialog(data.path));
  popups.on('notice', (data) => notify(data.kind ?? 'info', data.text));
  popups.on('printed', () => notify('success', t('notice.printed')));
  popups.on('print-request', (data, kind) => popups.post(kind, { type: 'print-data', items: files.printItems() }));
  popups.on('open-settings', (data) => popups.open('settings', { tab: data.tab ?? 'general', themeGroup: data.themeGroup }));
  popups.on('start-tutorial', () => startTutorial());
  popups.on('show-start', () => showStartPage(true));
  popups.on('find-run', (data) => ops.postFindResults(data));
  popups.on('find-select', (data) => ops.goTo(data.ref, data.pageId));
  popups.on('find-select-all', (data) => ops.findSelectAll(data));
  popups.on('find-replace', (data) => { ops.findReplace(data); ops.postFindResults(data); });
  popups.on('library-add-file', () => files.addLibraryFile());
  popups.on('library-forget', (data) => files.forgetPublishedLibrary(data.id));
  popups.on('library-publish', () => files.publishCurrentLibrary());
  popups.on('library-toggle', (data) => files.toggleLibrary(data.id, data.on));
  popups.on('raise-test-panic', () => native.invoke('raise_test_panic').catch((error) => showError('error.unexpected', error)));
}

// ───────────────────────── tutorial and welcome

let tutorial = null;

async function startTutorial(options = {}) {
  tutorial ??= new Tutorial(tutorialApi, root.querySelector('#tutorial-layer'));
  updateSettings({ tutorialOffered: true }, { quiet: true });
  await tutorial.start(options);
}

/** Whether the welcome window has shown by itself in this run (it does so once, on the start page). */
let welcomeShown = false;

/**
 * The welcome window, on the start page only. `auto` (after the start, settings.showWelcome): once per run and
 * only while the start page is up; asked for from the Help menu it brings the start page first.
 */
async function openWelcome({ auto = false } = {}) {
  const onStart = () => state.showStart || !activeTab();
  if (auto && (welcomeShown || !onStart())) return;
  welcomeShown = true;
  if (!onStart()) showStartPage(true);
  updateSettings({ tutorialOffered: true }, { quiet: true });
  const result = await popups.open('welcome', {});
  if (result?.choice === 'tutorial') startTutorial();
  else if (result?.choice === 'sample') files.openSample();
}

/** What the tutorial reads and drives. */
const tutorialApi = {
  state, t, popups, notify, run, commands, measure, activate,
  settings: () => state.settings,
  tab: () => activeTab(),
  selection: () => state.selection,
  get view() { return state.view; },
  select: (refs) => ops.select(refs),
  setTool,
  showStartPage,
  updateSettings,
  renderAll,
  anchorBelow,
  openMenubarMenu,
  openDocWindow,
  closeDocFrames,
  closeDoc,
  newDesign: (id) => files.newDesign(id),
  openSample: (id) => files.openSample(id),
  showRightTab,
  showLeftTab,
  playPrototype,
  closePlayer,
  change,
};

// ───────────────────────── registering for the other modules

Object.assign(app, {
  activate, change, afterChange, selectionChanged, renderAll, renderLeft, renderRight, renderBottom, renderStatus, renderTitleProject, renderToolbarState,
  updateSettings, showMenu, showSubmenu, anchorFor, templateMenu, recentFoldersMenu, clearRecentAll, showStartPage, closeDoc, closeAll, requestExit,
  undo, redo, setCanvasZoom, setTool, showLeftTab, showRightTab, openThemePicker, shuffleBackground, chooseBackground, removeBackground,
  copyAs, copyProperties, pasteProperties, saveVersionAsk, addFlowFromSelection, addInteractionToSelection, playPrototype, startTutorial, openDocWindow, openWelcome,
  showError, openDocument: files.openDocument, chooseImages: files.chooseImages, exportLayers: files.exportLayers, exportTokens: files.exportTokensFile,
  openLibraries: files.openLibraries, disableLibrary: files.disableLibraryInDoc,
  toolPreset: (tool) => TOOLS[tool]?.preset ?? null, assetUsed,
  bottomMenu: () => bottomMenuIds(state.settings.bottomTab),
  noticeLogged: () => { if (state.settings.bottomTab === 'log') renderBottom(); },
});

// ───────────────────────── start-up

async function start() {
  renderShell();
  bindEvents();
  bindPopupActions();
  await popups.init();
  state.info = await native.appInfo().catch(() => null);
  state.instance = await native.instanceInfo().catch(() => ({ first: true, others: 0 }));
  if (state.settings.animationRandom) updateSettings({ animation: randomAnimation(state.settings.animation) }, { quiet: true });
  setInterval(tickStartBackground, 1000);
  document.title = `MyAppDesigner v${state.info?.version ?? VERSION}`;
  native.setBackendLanguage(state.settings.language);
  native.listFonts().then((fonts) => { state.fonts = fonts ?? []; }).catch(() => {});
  applySettings({});
  await loadBackground();

  if (desktop) {
    appWindow.onCloseRequested(async (event) => {
      if (state.quitting) return;
      event.preventDefault();
      if (await confirmExit()) {
        state.quitting = true;
        await native.quitApp();
      }
    });
    getCurrentWebview().onDragDropEvent((event) => {
      const { type } = event.payload;
      if (type === 'enter' || type === 'over') setDropActive(true);
      else if (type === 'leave') setDropActive(false);
      else if (type === 'drop') {
        setDropActive(false);
        const pos = event.payload.position;
        const scale = window.devicePixelRatio || 1;
        files.handleDroppedPaths(event.payload.paths ?? [], pos ? dropPoint(pos.x / scale, pos.y / scale) : null);
      }
    });
    native.listen('fatal-error', (fatal) => {
      const detail = [`${t('error.location')}: ${fatal.location}`, `${t('error.thread')}: ${fatal.thread}`, fatal.log ? `${t('error.log')}: ${fatal.log}` : '', '', fatal.backtrace].join('\n');
      const error = new Error(fatal.message);
      error.stack = detail;
      showError('error.fatal', error, fatal.location);
    });
  }

  await restoreSession();
  trackMaximized();
  for (const path of await native.startupFiles().catch(() => [])) await files.openPath(path);
  state.showStart = !state.docs.length && state.settings.showStartPage;
  if (!state.docs.length && !state.settings.showStartPage) files.newDesign('blank');
  if (!state.active && state.docs.length) activate(state.docs[0].id);
  else renderAll();
  if (desktop) {
    await appWindow.show();
    await appWindow.setFocus();
    setTimeout(() => popups.prewarm('menu'), 400);
  }
  if (state.settings.showWelcome && (state.showStart || !activeTab()) && !globalThis.__MYAPPDESIGNER_NO_WELCOME && !new URLSearchParams(location.search).has('nowelcome')) setTimeout(() => openWelcome({ auto: true }), 600);
}

// Test hook: the end-to-end suites drive the app through this (no effect on normal use).
window.__myappdesigner = {
  state,
  t,
  commands,
  popups,
  run,
  app,
  menus: { MENUS, SUBMENUS, enabled: (id) => commandEnabled(id) },
  actions: { ...ops, ...files, activate, closeDoc, confirmExit, undo, redo, setTool, setCanvasZoom, updateSettings, showStartPage, contextMenu, openMenubarMenu, playPrototype, closePlayer, startTutorial, openWelcome, openDocWindow, closeDocFrames, showLeftTab, showRightTab, copyProperties, pasteProperties, runAct, setFromControl },
  templates: TEMPLATES,
  samples: SAMPLE_PROJECTS,
  format: { serialize: serializeDesign, parse: parseDesign },
  components: (doc) => components(doc),
  tutorial: () => tutorial,
  tutorialSteps: () => TUTORIAL_STEPS.length,
  player: () => state.player,
  screenChange: () => ({ running: screenChanging(), shown: shownScreen }),
  toScreen,
};

start()
  .catch((error) => showError('error.unexpected', error, 'start'))
  .finally(() => {
    if (desktop) appWindow.show().then(() => appWindow.setFocus()).catch(() => {});
  });
