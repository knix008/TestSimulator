// Popup windows. Each runs this page in its own OS window (desktop, label
// "popup-<kind>") or in a frame (web build, tutorial: ?popup=<kind>). Every
// popup has a fixed size chosen so its content fits without scrolling; long
// content is split into tabs or pages, and each item takes one line.
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import appIcon from '../assets/icon-256.png';
import { loadRecent, loadRecentDirs, MAX_RECENT, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import {
  ANIMATION_INTERVALS, ANIMATIONS, AUTO_SAVE_MINUTES, BACKGROUND_FITS, BACKGROUND_KINDS, defaultSettings, DISPLAY_STYLES, FONT_SIZE, FONT_STYLES, FONT_WEIGHTS,
  loadSettings, MESH_QUALITIES, ORBIT_MODES, ORBIT_SPEED, PRINT_KEY, RECENT_DIRS_KEY, RECENT_KEY, STORAGE_KEY, storeSettings, UNIT_SYSTEM_IDS, WORKBENCH_IDS, ZOOM,
} from './domain/settings.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { hasIcon, icon } from './icons.js';
import * as native from './platform/native.js';
import { POPUPS, popupParams } from './platform/popups.js';
import { languageFlag } from './flags.js';
import { filesToRemove, formatSize as packageSize, otherWheels, packageState, PYTHON_PACKAGES, resolveWheels, SOLVER_PACKAGES, solverMegabytes, solverPackage, solverReasonKey, wheelInfo } from './domain/packages.js';
import { listenPackages, packageInstall, packageRemove, packagesStatus } from './platform/package-store.js';
import {
  applyFont, applyTheme, contrast, CUSTOM, CUSTOM_KEYS, customFrom, DARK_THEMES, LIGHT_THEMES, resolveTheme, SYSTEM, themeName,
} from './themes.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { defaultPrintOptions, FITS, MARGINS, PAPERS, renderPrintSheets } from './print/render.js';
import { layoutHtmlPages, makeHtmlSheet, paperOf, splitDocument } from './print/html.js';
import { intervalLabel } from './ui/startpage.js';
import { clipboard, showInlineMenu, showTextMenu, TEXT_FIELD } from './ui/inline-menu.js';

const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const kind = new URLSearchParams(location.search).get('popup') ?? (desktop ? appWindow.label.replace(/^popup-/, '') : 'settings');
const root = document.querySelector('#app');
document.title = `popup-${kind}`;
document.documentElement.classList.add(`popup-kind-${kind}`);

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.1';

// ───────────────────────── bridge to the main window

function send(type, data) {
  if (desktop) return native.emitTo('main', 'popup-message', { kind, type, data }).catch(() => {});
  globalThis.parent?.postMessage({ myopencad: true, kind, type, data }, location.origin);
  return Promise.resolve();
}
const result = (data) => send('result', data);
const action = (name, data = {}) => send('action', { action: name, ...data });

async function close(value = null) {
  if (value) await result(value);
  if (desktop) await native.invoke('close_popup', { kind }).catch(() => {});
  else send('close');
}

async function hide(value = null) {
  await result(value);
  if (desktop) await native.invoke('hide_popup', { kind }).catch(() => {});
  else send('hide');
}

let shown = false;
function ready() {
  if (shown && kind !== 'menu') return;
  shown = true;
  if (desktop) native.invoke('popup_ready').catch(() => {});
  else send('ready');
}

const state = {
  settings: loadSettings(globalThis.localStorage),
  params: popupParams(kind),
  tab: popupParams(kind).tab ?? 'general',
  themeGroup: popupParams(kind).themeGroup ?? null,
  fonts: null,
  fontError: null,
  info: null,
  progress: null,
  copied: false,
  exists: {},
  print: null,
  page: 0,
  pager: {},
};
const s = () => state.settings;
const P = () => state.params;
const L = () => getLanguage();

function applyLook() {
  // A window opened for something in one language (a document in a document window) speaks that language.
  const own = state.params?.uiLanguage;
  setLanguage(own === 'ko' || own === 'en' ? own : s().language);
  applyTheme(resolveTheme(s().theme, prefersDark(), s().customTheme));
  applyFont(s());
}

function update(patch) {
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  applyLook();
  render();
}

window.addEventListener('error', (event) => action('report-error', { message: String(event.error?.message ?? event.message), detail: String(event.error?.stack ?? ''), context: `popup-${kind}` }));
window.addEventListener('unhandledrejection', (event) => action('report-error', { message: native.errorText(event.reason), detail: String(event.reason?.stack ?? ''), context: `popup-${kind}` }));

// ───────────────────────── frame

let osTitle = '';
function setOsTitle(title) {
  if (!desktop || !title || title === osTitle) return;
  osTitle = title;
  appWindow.setTitle(`${title} — MyOpenCAD v${VERSION}`).catch(() => {});
}

function frame({ glyph, title, body, foot = '', tabs = '' }) {
  setOsTitle(title);
  return `<div class="popup popup-${kind}" role="dialog" aria-labelledby="popup-title">
    <header class="popup-head" data-window-drag data-drag-region>
      <h2 id="popup-title" data-window-drag>${icon(glyph)}<span data-window-drag>${escapeHtml(title)}</span></h2>
      <button class="window-button" data-action="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button>
    </header>
    ${tabs}
    <div class="popup-body">${body}</div>
    ${foot ? `<footer class="popup-foot">${foot}</footer>` : ''}
  </div>`;
}

const button = (actionName, label, glyph = '', extra = '', value = '', attrs = '') =>
  `<button class="button ${extra}" data-action="${actionName}" ${value !== '' ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(label)}" ${attrs}>${glyph ? icon(glyph) : ''}<span>${escapeHtml(label)}</span></button>`;

// A dropdown in a row shows the row's icon on its items unless it names its own (ui/dropdown.js).
const withIcon = (control, glyph) => (glyph ? String(control).replace(/<select(?![^>]*data-icon=)/g, `<select data-icon="${glyph}"`) : control);
const row = (glyph, label, control, title = label, cls = '') => `<div class="row ${cls}" title="${escapeHtml(title)}"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${withIcon(control, glyph)}</span></div>`;

/** [−] value [+] for a number. */
const numberField = (key, value, min, max, step, unit, label) => stepperHtml({
  key, value, min, max, step, unit, label,
  decreaseTip: t('stepper.decrease', { label }), increaseTip: t('stepper.increase', { label }),
});

const toggle = (key, label, glyph, checked = s()[key], attr = 'data-toggle') => row(glyph, label, `<label class="switch-wrap" title="${escapeHtml(label)}"><input type="checkbox" ${attr}="${key}" ${checked ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);

const segmented = (key, options, current, attr = 'data-setting') => `<span class="segmented" role="radiogroup">${options.map(([value, label, glyph]) => `
  <button class="segment ${String(current) === String(value) ? 'active' : ''}" role="radio" aria-checked="${String(current) === String(value)}" ${attr}="${key}" data-value="${escapeHtml(value)}" title="${escapeHtml(label)}">${glyph?.startsWith('flag:') ? languageFlag(glyph.slice(5)) : glyph ? icon(glyph) : ''}${escapeHtml(label)}</button>`).join('')}</span>`;

const select = (attrName, key, options, current, label, extra = '') => `<select ${attrName}="${key}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${extra}>${options.map(([value, text, glyph]) => `<option value="${escapeHtml(value)}"${glyph ? ` data-icon="${glyph}"` : ''} ${String(current) === String(value) ? 'selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select>`;

// Tabs scroll inside their strip; "<" ">" at the right end move it (no scroll bar).
const tabsHtml = (list, current, actionName = 'tab') => `<nav class="tabs" role="tablist"><div class="tabs-strip">${list.map(([id, glyph, label]) => `
  <button class="tab ${current === id ? 'active' : ''}" role="tab" aria-selected="${current === id}" data-action="${actionName}" data-value="${id}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>
  <span class="tabs-nav">
    <button class="tabs-scroll" data-action="tabs-scroll" data-value="-1" title="${escapeHtml(t('tabs.left'))}" aria-label="${escapeHtml(t('tabs.left'))}">${icon('chevronLeft')}</button>
    <button class="tabs-scroll" data-action="tabs-scroll" data-value="1" title="${escapeHtml(t('tabs.right'))}" aria-label="${escapeHtml(t('tabs.right'))}">${icon('chevronRight')}</button>
  </span></nav>`;

/** Keeps the popup's tab strip where it was across redraws, shows the active tab, and enables "<" ">" only when there is more to see. */
function updateTabsNav({ reveal = true } = {}) {
  const strip = root.querySelector('.tabs-strip');
  if (!strip) return;
  strip.scrollLeft = state.tabScroll ?? 0;
  const active = strip.querySelector('.tab.active');
  if (reveal && active) {
    if (active.offsetLeft < strip.scrollLeft) strip.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = active.offsetLeft + active.offsetWidth - strip.clientWidth;
  }
  state.tabScroll = strip.scrollLeft;
  const [left, right] = root.querySelectorAll('.tabs-scroll');
  left.disabled = strip.scrollLeft <= 0;
  right.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
  root.querySelector('.tabs')?.classList.toggle('overflow', strip.scrollWidth > strip.clientWidth + 1);
}

function scrollPopupTabs(direction) {
  const strip = root.querySelector('.tabs-strip');
  if (!strip) return;
  strip.scrollLeft += direction * Math.max(120, strip.clientWidth * 0.6);
  state.tabScroll = strip.scrollLeft;
  updateTabsNav({ reveal: false });
}


/** Pages for lists that do not fit (no scroll bars): [items of this page, pager html]. */
function paged(name, items, perPage) {
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const page = Math.max(0, Math.min(pages - 1, state.pager[name] ?? 0));
  state.pager[name] = page;
  const pager = pages > 1 ? `<span class="pager"><button class="icon-button" data-action="pager" data-value="${name}:-1" title="${escapeHtml(t('common.prevPage'))}" aria-label="${escapeHtml(t('common.prevPage'))}" ${page === 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button><span>${page + 1} / ${pages}</span><button class="icon-button" data-action="pager" data-value="${name}:1" title="${escapeHtml(t('common.nextPage'))}" aria-label="${escapeHtml(t('common.nextPage'))}" ${page >= pages - 1 ? 'disabled' : ''}>${icon('chevronRight')}</button></span>` : '';
  return [items.slice(page * perPage, (page + 1) * perPage), pager, page * perPage];
}

function render() {
  try {
    ({
      settings: renderSettings, about: renderAbout, confirm: renderConfirm, error: renderError, progress: renderProgress, recent: renderRecent,
      print: renderPrint, menu: renderMenu, theme: renderThemePicker, welcome: renderWelcome, color: renderColor, prompt: renderPrompt,
    })[kind]?.();
    alignRows();
    updateTabsNav();
  } catch (error) {
    action('report-error', { message: String(error?.message ?? error), detail: String(error?.stack ?? ''), context: `popup-${kind}` });
  }
}

/** One label column per popup body: as wide as its widest label, so all controls line up. */
function alignRows() {
  for (const body of root.querySelectorAll('.popup-body')) {
    const labels = [...body.querySelectorAll('.row:not(.col-row):not(.recent-row) > .row-label')];
    if (!labels.length) continue;
    body.style.setProperty('--label-col', 'max-content');
    const widest = Math.max(...labels.map((label) => Math.ceil(label.getBoundingClientRect().width)));
    const width = Math.min(Math.max(widest + 12, 140), Math.round(body.clientWidth * 0.5));
    body.style.setProperty('--label-col', `${width}px`);
  }
}

/** Popups whose height follows their content (confirm, about, welcome): sized once drawn, and again when
 * web fonts and pictures have loaded (they change the height: About in English was 7 px short). */
function fitHeight() {
  fitHeightNow();
  document.fonts?.ready.then(() => requestAnimationFrame(fitHeightNow)).catch(() => {});
  for (const img of root.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', fitHeightNow, { once: true });
}

function fitHeightNow() {
  const popup = root.querySelector('.popup');
  if (!popup) return;
  popup.classList.add('fit');
  const height = Math.ceil(popup.getBoundingClientRect().height);
  popup.classList.remove('fit');
  const target = Math.min(height, window.screen.availHeight - 40);
  if (Math.abs(target - window.innerHeight) <= 1) return;
  if (desktop) appWindow.setSize(new LogicalSize(window.innerWidth, target)).catch(() => {});
  else send('resize', { height: target });
}

// ───────────────────────── settings

const SETTINGS_TABS = [
  ['general', 'globe', 'settings.general'],
  ['start', 'home', 'settings.startPage'],
  ['appearance', 'palette', 'settings.theme'],
  ['font', 'font', 'settings.font'],
  ['background', 'sparkles', 'settings.background'],
  ['view3d', 'viewIso', 'settings.view3d'],
  ['cad', 'workbench', 'settings.cad'],
  ['recent', 'recent', 'settings.recent'],
  ['scripts', 'pyConsole', 'settings.scripts'],
  ['packages', 'packages', 'settings.packages'],
  ['shortcuts', 'keyboard', 'settings.shortcuts'],
];

function renderSettings() {
  const body = {
    general: settingsGeneral, start: settingsStart, appearance: settingsAppearance, font: settingsFont, background: settingsBackground,
    view3d: settingsView3d, cad: settingsCad, recent: settingsRecent, scripts: settingsScripts, packages: settingsPackages, shortcuts: settingsShortcuts,
  }[state.tab]?.() ?? '';
  root.innerHTML = frame({
    glyph: 'gear', title: t('settings.title'), tabs: tabsHtml(SETTINGS_TABS.map(([id, glyph, key]) => [id, glyph, t(key)]), state.tab),
    body: `<div class="settings-page settings-${state.tab}">${body}</div>`,
    foot: `${button('reset-settings', t('settings.reset'), 'refresh')}<span class="grow"></span>${button('close', t('common.done'), 'check', 'primary')}`,
  });
  if (state.tab === 'font' && !state.fonts && !state.fontError) loadFonts();
  if (state.tab === 'recent') checkRecent();
  if (state.tab === 'packages' && !state.packages) loadPackages();
  ready();
}

function settingsGeneral() {
  return [
    row('globe', t('settings.language'), segmented('language', [['ko', '한국어', 'flag:ko'], ['en', 'English', 'flag:en']], s().language)),
    toggle('restoreSession', t('settings.restoreSession'), 'refresh'),
    toggle('confirmDelete', t('settings.confirmDelete'), 'trash'),
    toggle('statusClock', t('settings.statusClock'), 'clock'),
    toggle('showStatusBar', t('action.statusBar'), 'statusBar'),
    row('folder', t('settings.lastDirectory'), `<span class="path" title="${escapeHtml(s().lastDirectory ?? '')}">${escapeHtml(s().lastDirectory ?? t('common.none'))}</span>`),
    row('tutorial', t('settings.tutorial'), button('start-tutorial', t('start.tutorialStart'), 'play', 'small')),
  ].join('');
}

/** Start page: shown at start or not, and which of its parts it shows. */
function settingsStart() {
  return [
    toggle('showStartPage', t('settings.showStartPage'), 'home'),
    toggle('showWelcome', t('settings.showWelcome'), 'tutorial'),
    toggle('startShowRecent', t('settings.startShowRecent'), 'recent'),
    row('list', t('settings.startRecentCount'), numberField('startRecentCount', s().startRecentCount, 1, 10, 1, '', t('settings.startRecentCount'))),
    toggle('startShowFolders', t('settings.startShowFolders'), 'recentFolder'),
    toggle('startShowSamples', t('settings.startShowSamples'), 'samples'),
    toggle('startShowBackground', t('settings.startShowBackground'), 'sparkles'),
    toggle('startShowTutorialBanner', t('settings.startShowTutorialBanner'), 'bulb'),
    row('home', t('settings.startOpen'), button('show-start', t('settings.startOpenButton'), 'home', 'small')),
    row('info', '', `<span class="muted">${escapeHtml(t('settings.startHint'))}</span>`, t('settings.startHint')),
  ].join('');
}

function themeRow(theme, active) {
  const name = themeName(theme.id, L());
  return `<button class="theme-row ${active ? 'active' : ''}" role="radio" aria-checked="${active}" data-setting="theme" data-value="${theme.id}" title="${escapeHtml(name)}">
    <span class="theme-swatch">${theme.swatch.map((color) => `<i style="background:${color}"></i>`).join('')}</span>
    <span class="theme-name">${escapeHtml(name)}</span>${active ? icon('check', 'icon check') : ''}
  </button>`;
}

/** Every theme at once, nothing hidden (no sub-tabs, no scrolling): the themes on the left (System, then Dark and
 *  Light in four columns each), the custom theme's editor on the right. */
function settingsAppearance() {
  const current = s().theme;
  const section = (id, glyph, title, body) => `<section class="theme-section" data-theme-section="${id}"><h3 class="section-title">${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${body}</section>`;
  const list = (themes, label) => `<div class="theme-list" role="radiogroup" aria-label="${escapeHtml(label)}">${themes.map((theme) => themeRow(theme, current === theme.id)).join('')}</div>`;
  const system = `<div class="row theme-head"><button class="theme-row compact ${current === SYSTEM ? 'active' : ''}" data-setting="theme" data-value="${SYSTEM}" title="${escapeHtml(themeName(SYSTEM, L()))}">${icon('sun')}<span class="theme-name">${escapeHtml(themeName(SYSTEM, L()))}</span>${current === SYSTEM ? icon('check', 'icon check') : ''}</button></div>`;
  const darkLabel = t('settings.themeDark', { count: DARK_THEMES.length });
  const lightLabel = t('settings.themeLight', { count: LIGHT_THEMES.length });
  return `<div class="appearance-grid">
    <div class="appearance-themes">${section('system', 'sun', themeName(SYSTEM, L()), system)}${section('dark', 'moon', darkLabel, list(DARK_THEMES, darkLabel))}${section('light', 'sun', lightLabel, list(LIGHT_THEMES, lightLabel))}</div>
    <div class="appearance-custom">${section('custom', 'palette', t('settings.themeCustom'), customThemeEditor())}</div>
  </div>`;
}

/** Custom theme: dark/light, the editable colours, copy from the current theme; a warning when text would be hard to read. */
function customThemeEditor() {
  const custom = s().customTheme;
  const using = s().theme === CUSTOM;
  const low = [['text', 'bg'], ['text', 'surface'], ['accentText', 'accent'], ['text', 'panel']].filter(([a, b]) => contrast(custom[a], custom[b]) < 4.5);
  return `<div class="row custom-actions">
      <button class="button small ${using ? 'primary' : ''}" data-action="use-custom" title="${escapeHtml(t('settings.useCustom'))}">${icon(using ? 'check' : 'palette')}<span>${escapeHtml(t('settings.useCustom'))}</span></button>
      <label class="switch-wrap" title="${escapeHtml(t('settings.customDark'))}"><input type="checkbox" data-custom-dark ${custom.dark ? 'checked' : ''} aria-label="${escapeHtml(t('settings.customDark'))}" /><span class="switch" aria-hidden="true"></span></label><span>${escapeHtml(t('settings.customDark'))}</span>
      <span class="grow"></span>
      <button class="button small" data-action="copy-theme" title="${escapeHtml(t('settings.copyTheme'))}">${icon('copy')}<span>${escapeHtml(t('settings.copyTheme'))}</span></button>
    </div>
    <div class="color-grid">${CUSTOM_KEYS.map((key) => `<label class="row color-row" title="${escapeHtml(`${t(`colorKey.${key}`)} ${custom[key]}`)}">
      <span class="row-label"><span>${escapeHtml(t(`colorKey.${key}`))}</span></span>
      <span class="row-control"><code>${escapeHtml(custom[key])}</code><input type="color" data-custom-color="${key}" value="${escapeHtml(custom[key])}" aria-label="${escapeHtml(t(`colorKey.${key}`))}" /></span>
    </label>`).join('')}</div>
    <div class="row theme-preview" style="background:${custom.bg};color:${custom.text};border-color:${custom.border}">
      <span class="preview-chip" style="background:${custom.surface};color:${custom.text};border:1px solid ${custom.border}">${escapeHtml(t('shape.sample'))}</span>
      <span class="preview-chip" style="background:${custom.accent};color:${custom.accentText}">${escapeHtml(t('settings.themeCustom'))}</span>
      <span style="color:${custom.muted}">${escapeHtml(t('settings.fontSample'))}</span>
      <span class="grow"></span>${low.length ? `<span class="badge danger" title="${escapeHtml(t('settings.lowContrast'))}">${icon('warning')}${escapeHtml(t('settings.lowContrast'))}</span>` : `<span class="badge ok">${icon('check')}${escapeHtml(t('settings.contrastOk'))}</span>`}
    </div>`;
}

// ───────────────────────── theme dropdown (toolbar): two columns, dark | light

let pickerDone = false;
function renderThemePicker() {
  const current = s().theme;
  const column = (glyph, title, list) => `<div class="picker-column">
    <h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>
    ${list.map((theme) => `<button class="picker-item ${current === theme.id ? 'active' : ''}" data-pick-theme="${theme.id}" title="${escapeHtml(themeName(theme.id, L()))}">
      <span class="theme-swatch">${theme.swatch.map((color) => `<i style="background:${color}"></i>`).join('')}</span>
      <span class="theme-name">${escapeHtml(themeName(theme.id, L()))}</span>${current === theme.id ? icon('check', 'icon check') : ''}
    </button>`).join('')}
  </div>`;
  root.innerHTML = frame({
    glyph: 'palette', title: t('theme.pickTitle'),
    body: `<div class="theme-picker">
      <div class="picker-top">
        <button class="picker-item ${current === SYSTEM ? 'active' : ''}" data-pick-theme="${SYSTEM}" title="${escapeHtml(themeName(SYSTEM, L()))}">${icon('sun')}<span class="theme-name">${escapeHtml(themeName(SYSTEM, L()))}</span>${current === SYSTEM ? icon('check', 'icon check') : ''}</button>
        <button class="picker-item ${current === CUSTOM ? 'active' : ''}" data-pick-theme="${CUSTOM}" title="${escapeHtml(themeName(CUSTOM, L()))}">${icon('palette')}<span class="theme-name">${escapeHtml(themeName(CUSTOM, L()))}</span>${current === CUSTOM ? icon('check', 'icon check') : ''}</button>
      </div>
      <div class="picker-columns">${column('moon', t('theme.darkGroup', { count: DARK_THEMES.length }), DARK_THEMES)}${column('sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), LIGHT_THEMES)}</div>
    </div>`,
    foot: `<button class="button small" data-action="edit-custom" title="${escapeHtml(t('settings.editCustom'))}">${icon('edit')}<span>${escapeHtml(t('settings.editCustom'))}</span></button><button class="button small" data-action="random-theme" title="${escapeHtml(t('action.themeRandom'))}">${icon('dice')}<span>${escapeHtml(t('action.themeRandom'))}</span></button><span class="grow"></span>${button('close', t('common.close'), 'close')}`,
  });
  const anchor = P().anchor;
  if (anchor && !state.placed) {
    state.placed = true;
    const size = POPUPS.theme;
    if (desktop) native.invoke('place_popup', { x: anchor.x, y: anchor.y, width: size.width, height: size.height, flipY: anchor.flipY ?? null, show: true }).catch(() => {});
    else send('place', { x: anchor.x, y: anchor.y, width: size.width, height: size.height, flipY: anchor.flipY ?? null });
  }
  ready();
}

function settingsFont() {
  const fonts = state.fonts ?? [];
  const current = s().fontFamily;
  const options = [`<option value="">${escapeHtml(t('settings.fontDefault'))}</option>`]
    .concat((current && !fonts.includes(current) ? [current, ...fonts] : fonts).map((family) => `<option value="${escapeHtml(family)}" ${family === current ? 'selected' : ''}>${escapeHtml(family)}</option>`));
  const status = state.fontError ? `${t('error.fonts')}: ${state.fontError}` : state.fonts ? t('settings.fontCount', { count: fonts.length }) : t('settings.fontLoading');
  return [
    row('font', t('settings.fontFamily'), `<select data-select="fontFamily" id="font-family" title="${escapeHtml(t('settings.fontFamily'))}" aria-label="${escapeHtml(t('settings.fontFamily'))}">${options.join('')}</select>`),
    row('info', t('settings.fontScope'), `<span class="muted" id="font-status">${escapeHtml(status)}</span>`, status),
    row('zoomIn', t('settings.fontSize'), numberField('fontSize', s().fontSize, FONT_SIZE.min, FONT_SIZE.max, 1, 'px', t('settings.fontSize'))),
    row('edit', t('settings.fontWeight'), select('data-select', 'fontWeight', FONT_WEIGHTS.map((weight) => [weight, `${weight} — ${t(`settings.weight.${weight}`)}`]), s().fontWeight, t('settings.fontWeight'))),
    row('font', t('settings.fontStyle'), segmented('fontStyle', FONT_STYLES.map((style) => [style, t(`settings.${style}`)]), s().fontStyle)),
    row('list', t('settings.rowHeight'), numberField('rowHeight', s().rowHeight, 20, 44, 2, 'px', t('settings.rowHeight'))),
    row('zoomReset', t('settings.zoom'), numberField('zoom', s().zoom, ZOOM.min, ZOOM.max, ZOOM.step, '%', t('settings.zoom'))),
    `<div class="row font-sample" style="font-family:var(--font-family);font-size:${s().fontSize}px;font-weight:${s().fontWeight};font-style:${s().fontStyle}">${escapeHtml(t('settings.fontSample'))}</div>`,
  ].join('');
}

async function loadFonts() {
  try {
    state.fonts = await native.listFonts();
  } catch (error) {
    state.fontError = native.errorText(error);
  }
  if (state.tab === 'font') render();
}

function settingsBackground() {
  const name = s().backgroundName || (s().backgroundImage ? s().backgroundImage : t('settings.bgNone'));
  return [
    row('layers', t('settings.bgKind'), segmented('backgroundKind', BACKGROUND_KINDS.map((k) => [k, t(`bgKind.${k}`)]), s().backgroundKind)),
    row('sparkles', t('settings.animation'), select('data-select', 'animation', ANIMATIONS.map((a) => [a, t(`animation.${a}`)]), s().animation, t('settings.animation'), 'data-icon-prefix="anim"')
      + button('shuffle-background', t('action.shuffleBackground'), 'dice', 'small'), t('settings.animation'), 'full'),
    row('speed', t('settings.animationSpeed'), numberField('animationSpeed', s().animationSpeed, 0, 300, 10, '%', t('settings.animationSpeed'))),
    toggle('animationRandom', t('settings.bgRandom'), 'dice'),
    row('clock', t('settings.bgInterval'), select('data-select', 'animationInterval', ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]), s().animationInterval, t('settings.bgInterval'))),
    toggle('animationOnStartOnly', t('settings.animationOnStartOnly'), 'home'),
    row('imageBg', t('settings.bgImage'), `<span class="path" id="bg-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
      ${button('choose-background', t('settings.bgChoose'), 'folder', 'small')}
      ${button('clear-background', t('settings.bgClear'), 'imageClear', 'small')}`, t('settings.bgImage'), 'full'),
    row('opacity', t('settings.bgOpacity'), numberField('backgroundOpacity', s().backgroundOpacity, 0, 100, 5, '%', t('settings.bgOpacity'))),
    row('fitPage', t('settings.bgFit'), segmented('backgroundFit', BACKGROUND_FITS.map((fit) => [fit, t(`settings.fit.${fit}`)]), s().backgroundFit), t('settings.bgFit'), 'full'),
    row('info', '', `<span class="muted">${escapeHtml(t('settings.bgHint'))}</span>`, t('settings.bgHint')),
  ].join('');
}

function recentRows(list, { compact = false, folders = false, start = 0 } = {}) {
  if (!list.length) return `<div class="row empty">${icon('info')}<span>${escapeHtml(t(folders ? 'recent.noFolders' : 'recent.empty'))}</span></div>`;
  return list.map((item, index) => {
    const missing = state.exists[item.path] === false;
    const name = item.path.split(/[\\/]/).pop() || item.path;
    return `<div class="row recent-row ${missing ? 'missing' : ''}" data-path="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}">
      <span class="row-label"><b class="recent-index">${start + index + 1}</b>${icon(folders ? 'folder' : 'diagram')}<span class="recent-name">${escapeHtml(name)}</span></span>
      <span class="recent-path">${escapeHtml(item.web ? t('recent.webFile') : item.path)}</span>
      ${missing ? `<span class="badge danger">${escapeHtml(t('recent.missing'))}</span>` : ''}
      ${compact ? '' : button(folders ? 'open-folder' : 'open-recent', t(folders ? 'recent.openFolder' : 'recent.open'), folders ? 'folderOpen' : 'importFile', 'small', item.path)}
      <button class="icon-button" data-action="${folders ? 'remove-folder' : 'remove-recent'}" data-value="${escapeHtml(item.path)}" title="${escapeHtml(t(folders ? 'recent.removeFolder' : 'recent.remove'))}" aria-label="${escapeHtml(t(folders ? 'recent.removeFolder' : 'recent.remove'))}">${icon('trash')}</button>
    </div>`;
  }).join('');
}

function settingsRecent() {
  const list = loadRecent(globalThis.localStorage);
  const dirs = loadRecentDirs(globalThis.localStorage);
  const [files, filePager] = paged('settings-recent', list, 6);
  const [folders, folderPager, folderStart] = paged('settings-dirs', dirs, 4);
  return `<h3 class="section-title">${icon('recent')}${escapeHtml(t('start.recent'))} <span class="muted">(${list.length}/${MAX_RECENT})</span>${filePager}<span class="grow"></span>${button('clear-recent', t('recent.clear'), 'clearHistory', 'small danger', '', list.length ? '' : 'disabled')}</h3>
    ${recentRows(files, { compact: true, start: (state.pager['settings-recent'] ?? 0) * 6 })}
    <h3 class="section-title">${icon('recentFolder')}${escapeHtml(t('start.recentFolders'))} <span class="muted">(${dirs.length}/${MAX_RECENT})</span>${folderPager}<span class="grow"></span>${button('clear-folders', t('recent.clearFolders'), 'trash', 'small danger', '', dirs.length ? '' : 'disabled')}</h3>
    ${recentRows(folders, { compact: true, folders: true, start: folderStart })}`;
}

/** Scripts (Python and JavaScript macros): the console's language, the macro and add-on folders (desktop; the
 * web version keeps scripts in the browser) and the trusted folders, each removable (paged: no scrolling). */
function settingsScripts() {
  const folderRow = (key, glyph, label) => row(glyph, label, desktop
    ? `<span class="path" title="${escapeHtml(s()[key] || '')}">${escapeHtml(s()[key] || t('common.none'))}</span>${button('choose-script-folder', t('settings.chooseFolder'), 'folderOpen', 'small', key)}${s()[key] ? button('clear-script-folder', t('settings.clearFolder'), 'close', 'small', key) : ''}`
    : `<span class="muted">${escapeHtml(t('settings.scriptsBrowser'))}</span>`);
  const trusted = s().trustedScriptFolders ?? [];
  const [page, pager] = paged('settings-trusted', trusted, 3);
  const name = (key) => (key === 'browser:macros' ? t('settings.trustedBrowserMacros') : key === 'browser:addons' ? t('settings.trustedBrowserAddons') : key);
  const rows = trusted.length
    ? page.map((key) => `<div class="row recent-row trusted-row" data-trusted="${escapeHtml(key)}" title="${escapeHtml(name(key))}">
      <span class="row-label">${icon(key.startsWith('browser:') ? 'globe' : 'folder')}<span class="recent-name">${escapeHtml(name(key))}</span></span><span class="recent-path"></span>
      <button class="icon-button" data-action="remove-trusted" data-value="${escapeHtml(key)}" title="${escapeHtml(t('settings.trustedRemove'))}" aria-label="${escapeHtml(t('settings.trustedRemove'))}">${icon('trash')}</button></div>`).join('')
    : `<div class="row empty">${icon('info')}<span>${escapeHtml(t('settings.trustedNone'))}</span></div>`;
  return [
    row('pyConsole', t('settings.consoleLanguage'), segmented('consoleLanguage', [['js', 'JavaScript', 'console'], ['python', 'Python', 'pyConsole']], s().consoleLanguage)),
    folderRow('macroFolder', 'pyMacros', t('settings.macroFolder')),
    folderRow('initFolder', 'pyAddons', t('settings.initFolder')),
    `<h3 class="section-title">${icon('lock')}${escapeHtml(t('settings.trustedFolders'))} <span class="muted">(${trusted.length})</span>${pager}<span class="grow"></span>${button('clear-trusted', t('settings.trustedClear'), 'clearHistory', 'small danger', '', trusted.length ? '' : 'disabled')}</h3>`,
    rows,
    row('info', '', `<span class="muted">${escapeHtml(t('settings.scriptsHint'))}</span>`, t('settings.scriptsHint')),
  ].join('');
}

// ── Settings › Packages: what MyOpenCAD downloads itself (src/domain/packages.js, src-tauri/src/packages.rs)

const lang = () => (getLanguage() === 'ko' ? 'ko' : 'en');
/** Where the built-in Python's files are (its lock file names every package's wheel). */
const pythonHome = () => new URL('./pyodide/', location.href).href;

/** Status of the package folder and the built-in Python's lock file; progress arrives as events. */
async function loadPackages() {
  state.packages = { status: null, lock: null, progress: {}, error: '' };
  if (!state.packagesListening) {
    state.packagesListening = true;
    listenPackages((p) => {
      const pk = state.packages;
      if (!pk) return;
      pk.progress[p.id] = p;
      if (p.phase === 'done' || p.phase === 'error') { delete pk.progress[p.id]; refreshPackages(); return; }
      showPackageProgress();
    }).catch(() => {});
  }
  try {
    const [status, lock] = await Promise.all([packagesStatus(), fetch(`${pythonHome()}pyodide-lock.json`).then((r) => r.json())]);
    Object.assign(state.packages, { status, lock });
  } catch (error) {
    state.packages.error = native.errorText(error);
  }
  if (kind === 'settings' && state.tab === 'packages') render();
}

/** The status again (after an install or a delete, here or in the main window). */
async function refreshPackages() {
  const pk = state.packages;
  if (!pk) return;
  try { pk.status = await packagesStatus(); } catch (error) { pk.error = native.errorText(error); }
  if (kind === 'settings' && state.tab === 'packages') render();
}

/** Percentages in the rows being downloaded, without drawing the page again. */
function showPackageProgress() {
  const pk = state.packages;
  for (const element of root.querySelectorAll('[data-pkg-files]')) {
    const live = element.dataset.pkgFiles.split(' ').map((file) => pk.progress[file]).find(Boolean);
    const chip = element.querySelector('.pkg-state');
    if (!live || !chip) continue;
    const percent = live.total ? Math.round((live.done / live.total) * 100) : null;
    chip.className = 'pkg-state info-chip pkg-busy';
    chip.textContent = live.phase === 'unpack' ? t('packages.unpacking') : percent == null ? t('packages.downloading') : t('packages.downloadingPercent', { percent });
  }
}

/** One package card: icon, name · version, what it is for, its state, and install / again / delete. */
function packageRow({ id, glyph, name, version, note, installed, partly, bytes, files, busy, available = true, unavailableText = '' }) {
  const chip = busy ? `<span class="pkg-state info-chip pkg-busy">${escapeHtml(t('packages.downloading'))}</span>`
    : installed ? `<span class="pkg-state info-chip pkg-ok">${escapeHtml(t('packages.installed'))} · ${escapeHtml(packageSize(bytes))}</span>`
      : partly ? `<span class="pkg-state info-chip pkg-partly">${escapeHtml(t('packages.partly'))}</span>`
        : `<span class="pkg-state info-chip" title="${escapeHtml(available ? '' : unavailableText)}">${escapeHtml(available ? t('packages.notInstalled') : t('packages.unavailable'))}</span>`;
  const act = (actionName, glyph2, label, extra = '') => `<button class="small-button ${extra}" data-action="${actionName}" data-value="${escapeHtml(id)}" title="${escapeHtml(`${label}: ${name}`)}" ${busy || !available ? 'disabled' : ''}>${icon(glyph2)}<span>${escapeHtml(label)}</span></button>`;
  const buttons = installed
    ? act('pkg-install', 'pkgInstallAgain', t('packages.reinstall')) + act('pkg-remove', 'pkgRemove', t('packages.remove'), 'danger')
    : act('pkg-install', 'pkgInstall', t('packages.install'), 'primary') + (partly ? act('pkg-remove', 'pkgRemove', t('packages.remove'), 'danger') : '');
  return `<div class="pkg-row" data-pkg="${escapeHtml(id)}" data-pkg-files="${escapeHtml(files.join(' '))}">
    <span class="pkg-icon">${icon(glyph)}</span>
    <span class="pkg-text"><span class="pkg-name" title="${escapeHtml(`${name} ${version}`.trim())}"><b>${escapeHtml(name)}</b>${version ? ` <span class="muted">${escapeHtml(version)}</span>` : ''}</span><small title="${escapeHtml(note)}">${escapeHtml(note)}</small></span>
    ${chip}<span class="pkg-buttons">${buttons}</span>
  </div>`;
}

function settingsPackages() {
  const head = toggle('autoInstallPackages', t('settings.autoInstallPackages'), 'pkgInstall');
  const pk = state.packages;
  if (!pk?.status || !pk.lock) return `${head}<p class="muted">${escapeHtml(pk?.error || t('progress.wait'))}</p>`;
  const { status, lock } = pk;
  const busy = new Set(status.busy ?? []);
  const installed = status.python ?? [];
  const web = Boolean(status.web);
  const solverRows = SOLVER_PACKAGES.map((p) => {
    const st = status.solvers?.find((x) => x.id === p.id) ?? {};
    const why = st.available === false ? solverReasonKey(st.reason) : '';
    const size = st.source === 'flatpak' ? t('packages.viaFlatpak') : t('packages.download', { mb: solverMegabytes(p, st) });
    return packageRow({
      id: p.id, glyph: p.glyph, name: p[lang()], version: st.version || st.latest || '', note: `${lang() === 'ko' ? p.noteKo : p.noteEn} · ${why ? t(why) : size}`,
      installed: Boolean(st.installed), partly: false, bytes: st.bytes ?? 0, files: [p.id], busy: busy.has(p.id) || Boolean(pk.progress[p.id]), available: st.available !== false,
      unavailableText: why ? t(why) : '',
    });
  });
  const pythonRows = PYTHON_PACKAGES.map((p) => {
    const st = packageState(lock, p.name, installed);
    const others = st.wheels.filter((w) => w.name !== p.name).map((w) => w.name);
    return packageRow({
      id: p.name, glyph: p.glyph, name: p.name, version: st.version, note: `${p[lang()]}${others.length ? ` · ${t('packages.with', { names: others.join(', ') })}` : ''}`,
      installed: st.installed, partly: st.partly, bytes: st.bytes, files: st.wheels.map((w) => w.file), busy: st.wheels.some((w) => busy.has(w.file) || pk.progress[w.file]),
    });
  });
  // Packages a script imported that the list does not name: all in one card, in the shorter (left) column.
  const others = otherWheels(lock, installed);
  const otherRows = [];
  if (others.length) {
    const sizes = new Map(installed.map((w) => [w.file, w.bytes]));
    otherRows.push(packageRow({
      id: 'others', glyph: 'pkgOthers', name: t('packages.others', { count: others.length }), version: '', note: others.map((file) => wheelInfo(lock, file).name).join(', '),
      installed: true, partly: false, bytes: others.reduce((sum, file) => sum + (sizes.get(file) ?? 0), 0), files: others, busy: others.some((file) => busy.has(file)),
    }));
  }
  const total = (status.solvers ?? []).reduce((sum, x) => sum + (x.bytes ?? 0), 0) + installed.reduce((sum, w) => sum + w.bytes, 0);
  const anything = total > 0 || installed.length > 0;
  // The web version keeps Python packages in the browser; the folder button is the desktop's.
  const where = web
    ? `<span class="muted" title="${escapeHtml(t(status.storage ? 'packages.webStore' : 'packages.webNoStore'))}">${icon('info')} ${escapeHtml(t(status.storage ? 'packages.webStore' : 'packages.webNoStore'))}</span>`
    : `<button class="small-button" data-action="packages-folder" title="${escapeHtml(`${t('packages.folder')}: ${status.dir}`)}">${icon('pkgFolder')}<span>${escapeHtml(t('packages.openFolder'))}</span></button>`;
  return `${head}
    ${pk.error ? `<div class="pkg-error full">${icon('warning')}<span title="${escapeHtml(pk.error)}">${escapeHtml(pk.error)}</span></div>` : ''}
    <div class="pkg-columns">
      <div class="pkg-list"><h3 class="section-title">${icon('femSolverExternal')}${escapeHtml(t('packages.solvers'))}</h3>${solverRows.join('')}<p class="muted pkg-hint">${escapeHtml(t('packages.solversHint'))}</p>${otherRows.length ? `<h3 class="section-title">${icon('pkgOthers')}${escapeHtml(t('packages.otherTitle'))}</h3>${otherRows.join('')}` : ''}</div>
      <div class="pkg-list"><h3 class="section-title">${icon('pyConsole')}${escapeHtml(t('packages.python', { version: status.pyodide }))}</h3>${pythonRows.join('')}</div>
    </div>
    <div class="row pkg-foot full">${button('packages-remove-all', t('packages.removeAll'), 'pkgRemoveAll', 'small danger', '', anything ? '' : 'disabled')}${where}<span class="grow"></span><span class="muted">${escapeHtml(t('packages.total', { size: packageSize(total) }))}</span></div>`;
}

/** Downloads (again) a package of the list: a solver, or a Python package with what it depends on. */
async function installPackage(id) {
  const pk = state.packages;
  if (!pk?.lock) return;
  pk.error = '';
  try {
    if (solverPackage(id)) {
      pk.progress[id] = { id, phase: 'download', done: 0, total: 0 };
      render();
      await packageInstall(id);
    } else {
      const wheels = id === 'others'
        ? otherWheels(pk.lock, pk.status.python ?? []).map((file) => resolveWheels(pk.lock, [wheelInfo(pk.lock, file).name]).find((w) => w.file === file)).filter(Boolean)
        : resolveWheels(pk.lock, [id]);
      for (const wheel of wheels) pk.progress[wheel.file] = { id: wheel.file, phase: 'download', done: 0, total: 0 };
      render();
      for (const wheel of wheels) await packageInstall('python', wheel.file, wheel.sha256);
    }
  } catch (error) {
    pk.error = native.errorText(error);
  }
  pk.progress = {};
  await refreshPackages();
}

/** Deletes a package: a solver, a Python package with what only it needs, or the files no listed package owns. */
async function removePackage(id) {
  const pk = state.packages;
  if (!pk?.lock) return;
  pk.error = '';
  try {
    const installed = pk.status.python ?? [];
    const files = solverPackage(id) ? [id] : id === 'others' ? otherWheels(pk.lock, installed) : filesToRemove(pk.lock, id, installed);
    for (const file of files) await packageRemove(file);
  } catch (error) {
    pk.error = native.errorText(error);
  }
  await refreshPackages();
}

async function removeAllPackages() {
  const pk = state.packages;
  if (!pk?.status) return;
  pk.error = '';
  try {
    for (const x of pk.status.solvers ?? []) if (x.installed) await packageRemove(x.id);
    if ((pk.status.python ?? []).length) await packageRemove('python');
  } catch (error) {
    pk.error = native.errorText(error);
  }
  await refreshPackages();
}

async function chooseScriptFolder(key) {
  const dir = await native.chooseFolder(s()[key] || s().lastDirectory || undefined).catch(() => null);
  if (dir) update({ [key]: dir });
}

async function checkRecent() {
  const list = [...loadRecent(globalThis.localStorage), ...loadRecentDirs(globalThis.localStorage)].filter((item) => !item.web && !(item.path in state.exists));
  if (!list.length || !desktop) return;
  const exists = await native.pathsExist(list.map((item) => item.path)).catch(() => list.map(() => true));
  list.forEach((item, index) => { state.exists[item.path] = exists[index]; });
  render();
}

/** The keys of the main window: [key, Korean, English] (the commands' own keys, wb/std.js and the sketcher). */
export const SHORTCUT_LIST = [
  ['Ctrl+N', '새 문서', 'New document'], ['Ctrl+O', '열기', 'Open'], ['Ctrl+I', '가져오기', 'Import'], ['Ctrl+E', '내보내기', 'Export'],
  ['Ctrl+S', '저장', 'Save'], ['Ctrl+Shift+S', '다른 이름으로 저장', 'Save as'], ['Ctrl+Alt+S', '모두 저장', 'Save all'], ['Ctrl+W', '닫기', 'Close'],
  ['Ctrl+P', '인쇄', 'Print'], ['Ctrl+Q', '끝내기', 'Exit'], ['Ctrl+Z', '실행 취소', 'Undo'], ['Ctrl+Y', '다시 실행', 'Redo'],
  ['Ctrl+X', '잘라내기', 'Cut'], ['Ctrl+C', '복사', 'Copy'], ['Ctrl+V', '붙여넣기', 'Paste'], ['Ctrl+D', '복제', 'Duplicate selection'],
  ['Delete', '삭제', 'Delete'], ['F2', '이름 바꾸기', 'Rename'], ['Ctrl+A', '모두 선택', 'Select all'], ['Esc', '선택 해제 · 작업 취소 · 스케치 나가기', 'Clear selection · cancel task · leave sketch'],
  ['Enter', '작업 마치기', 'Finish the task'], ['Ctrl+R', '다시 계산', 'Recompute'], ['Ctrl+Shift+R', '모두 다시 계산', 'Force recompute'], ['=', '수식 넣기', 'Expression'],
  ['S K', '스케치 만들기', 'Create sketch'], ['V F', '모두 맞춤', 'Fit all'], ['V S', '선택에 맞춤', 'Fit selection'], ['Ctrl+= / Ctrl+-', '확대 / 축소', 'Zoom in / out'],
  ['Space', '보이기/숨기기', 'Toggle visibility'], ['Ctrl+Shift+1 / 2', '왼쪽 / 오른쪽 패널', 'Left / right panel'], ['Ctrl+J', '아래 패널', 'Bottom panel'], ['Ctrl+`', '콘솔', 'Console'],
  ['Ctrl+K', '명령 찾기', 'Command search'], ['Ctrl+Tab', '다음 문서', 'Next document'], ['Ctrl+Shift+Tab', '이전 문서', 'Previous document'], ['Ctrl+Shift+H', '시작 화면', 'Start page'],
  ['Ctrl+Shift+L', '언어 바꾸기', 'Switch language'], ['Ctrl+,', '설정', 'Settings'], ['F1', '사용 설명서', "User's guide"], ['F11', '따라 하기', 'Guided tour'],
];

function settingsShortcuts() {
  const [list, pager] = paged('shortcuts', SHORTCUT_LIST, 36);
  return `<div class="shortcut-grid">${list.map(([key, ko, en]) => { const label = L() === 'ko' ? ko : en; return `<div class="shortcut-row" title="${escapeHtml(label)}"><kbd>${escapeHtml(key)}</kbd><span>${escapeHtml(label)}</span></div>`; }).join('')}</div>${pager ? `<div class="row">${pager}</div>` : ''}`;
}

// ───────────────────────── about

async function renderAbout() {
  if (!state.info) state.info = await native.appInfo().catch((error) => ({ name: 'MyOpenCAD', version: VERSION, error: native.errorText(error) }));
  const info = state.info;
  const date = info.buildDate ? new Date(info.buildDate).toLocaleString() : '-';
  const build = [
    ['info', t('about.version'), `${info.version}`],
    ['clock', t('about.buildDate'), date],
    ['hyperlink', t('about.commit'), info.commit ?? '-'],
    ['layers', t('about.target'), info.target ?? '-'],
    ['gear', t('about.profile'), info.profile ?? '-'],
    ['calculate', t('about.runtime'), info.web ? t('about.webBuild') : `Tauri ${info.tauri} · ${info.rustc ?? ''}`],
    ['globe', t('about.platform'), `${info.os ?? '-'} / ${info.arch ?? '-'}`],
    ['user', t('about.author'), 'SHKWON(knix008@naver.com)'],
  ];
  const table = (title, glyph, rows) => `<h3 class="about-section">${icon(glyph)}<span>${escapeHtml(title)}</span></h3>
    <dl class="about-table">${rows.map(([rowGlyph, label, value]) => `<dt title="${escapeHtml(label)}">${icon(rowGlyph)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl>`;
  root.innerHTML = frame({
    glyph: 'info', title: t('about.title'),
    body: `<div class="about">
      <div class="about-top">
        <img class="about-icon" src="${appIcon}" alt="" />
        <div class="about-text">
          <div class="about-name">${escapeHtml(info.name)} <span class="about-version">v${escapeHtml(info.version)}</span></div>
          <div class="about-tagline">${escapeHtml(t('about.tagline'))}</div>
          <p class="about-description">${escapeHtml(t('about.description'))}</p>
        </div>
      </div>
      <div class="about-rows" id="about-rows">${table(t('about.buildInfo'), 'gear', build)}</div>
    </div>`,
    foot: `<span class="grow"></span>${button('copy-about', t('action.copy'), 'copy')}${button('close', t('common.done'), 'check', 'primary')}`,
  });
  fitHeight();
  ready();
}

// ───────────────────────── confirm, welcome

function renderConfirm() {
  const p = P();
  const items = p.items ?? [];
  const shownItems = items.slice(0, 6);
  root.innerHTML = frame({
    glyph: p.icon ?? 'question', title: p.title ?? t('confirm.title'),
    body: `<div class="confirm">
      <div class="confirm-message">${icon(p.icon ?? 'question', 'icon big')}<p>${escapeHtml(p.message ?? '')}</p></div>
      ${shownItems.length ? `<ul class="confirm-items">${shownItems.map((item) => `<li title="${escapeHtml(item)}">${icon('diagram')}<span>${escapeHtml(item || '—')}</span></li>`).join('')}${items.length > shownItems.length ? `<li>… +${items.length - shownItems.length}</li>` : ''}</ul>` : ''}
    </div>`,
    foot: `<span class="grow"></span>${(p.buttons ?? [{ id: 'ok', label: t('common.ok'), primary: true }]).map((b) => `<button class="button ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-action="choice" data-value="${escapeHtml(b.id)}" title="${escapeHtml(b.label)}">${b.icon ? icon(b.icon) : ''}<span>${escapeHtml(b.label)}</span></button>`).join('')}`,
  });
  fitHeight();
  root.querySelector('.button.primary')?.focus();
  ready();
}

function renderWelcome() {
  root.innerHTML = frame({
    glyph: 'tutorial', title: t('welcome.title'),
    body: `<div class="welcome">
      <div class="about-top"><img class="about-icon small" src="${appIcon}" alt="" /><div><div class="about-name">MyOpenCAD <span class="about-version">v${escapeHtml(VERSION)}</span></div><p class="about-description">${escapeHtml(t('welcome.text'))}</p></div></div>
      <ul class="welcome-list">
        <li>${icon('tutorial')}<span>${escapeHtml(t('welcome.point1'))}</span></li>
        <li>${icon('samples')}<span>${escapeHtml(t('welcome.point2'))}</span></li>
        <li>${icon('userGuide')}<span>${escapeHtml(t('welcome.point3'))}</span></li>
      </ul>
      <label class="welcome-again" title="${escapeHtml(t('welcome.showAtStartTip'))}"><input type="checkbox" data-toggle="showWelcome" ${s().showWelcome ? 'checked' : ''} /><span>${escapeHtml(t('welcome.showAtStart'))}</span></label>
    </div>`,
    foot: `${button('choice', t('welcome.later'), 'close', '', 'later')}<span class="grow"></span>${button('choice', t('welcome.sample'), 'samples', '', 'sample')}${button('choice', t('welcome.start'), 'play', 'primary', 'tutorial')}`,
  });
  fitHeight();
  root.querySelector('.button.primary')?.focus();
  ready();
}

// ───────────────────────── error

function errorReport() {
  const p = P();
  return [
    `[${p.title ?? t('error.title')}]`,
    p.message ?? '',
    '',
    `${t('error.when')}: ${p.time ?? ''}`,
    p.context ? `${t('error.where')}: ${p.context}` : '',
    `App: ${p.app ?? ''}`,
    p.detail ? `\n${t('error.detail')}:\n${p.detail}` : '',
  ].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function renderError() {
  const p = P();
  root.innerHTML = frame({
    glyph: 'error', title: p.title ?? t('error.title'),
    body: `<div class="error-view">
      <div class="error-message">${icon('error', 'icon big danger-text')}<p id="error-message" title="${escapeHtml(p.message)}">${escapeHtml(p.message ?? '')}</p></div>
      ${row('clock', t('error.when'), `<span>${escapeHtml(p.time ?? '')}</span>`)}
      ${row('goTo', t('error.where'), `<span class="path" title="${escapeHtml(p.context || '-')}">${escapeHtml(p.context || '-')}</span>`)}
      ${row('info', 'App', `<span class="path">${escapeHtml(p.app ?? '')}</span>`)}
      <p class="muted hint">${escapeHtml(t('error.hint'))}</p>
      <textarea class="error-detail" id="error-detail" readonly spellcheck="false" aria-label="${escapeHtml(t('error.detail'))}">${escapeHtml(errorReport())}</textarea>
    </div>`,
    foot: `<span class="muted" id="copy-state">${state.copied ? `${icon('check')} ${escapeHtml(t('error.copied'))}` : ''}</span><span class="grow"></span>${button('copy-error', t('error.copy'), 'copy')}${button('close', t('common.close'), 'check', 'primary')}`,
  });
  ready();
}

async function copyText(text) {
  if (desktop) return native.clipboardWrite(text);
  try {
    return await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    return undefined;
  }
}

// ───────────────────────── progress

const formatBytes = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`);

function renderProgress() {
  const p = P();
  const progress = state.progress ?? p.last ?? null;
  const percent = progress?.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;
  const bytes = progress && progress.total > 1000;
  root.innerHTML = frame({
    glyph: 'hourglass', title: p.title ?? t('progress.wait'),
    body: `<div class="progress-view">
      <div class="row">${icon('file')}<span class="path" title="${escapeHtml(p.name ?? '')}">${escapeHtml(p.name ?? '')}</span></div>
      <div data-scrolls class="progress-bar ${percent == null ? 'indeterminate' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent ?? 0}"><i style="width:${percent ?? 30}%"></i></div>
      <div class="row muted"><span id="progress-text">${progress ? escapeHtml(bytes ? t('progress.bytes', { done: formatBytes(progress.done), total: formatBytes(progress.total) }) : t('progress.steps', { done: progress.done, total: progress.total })) : escapeHtml(t('progress.wait'))}</span><span class="grow"></span><b id="progress-percent">${percent == null ? '' : `${percent}%`}</b></div>
    </div>`,
  });
  ready();
}

// ───────────────────────── recent files and folders

function renderRecent() {
  const list = loadRecent(globalThis.localStorage);
  const dirs = loadRecentDirs(globalThis.localStorage);
  const tab = state.tab === 'folders' ? 'folders' : 'files';
  const items = tab === 'files' ? list : dirs;
  const [page, pager, startIndex] = paged(`recent-${tab}`, items, 10);
  root.innerHTML = frame({
    glyph: 'recent', title: t('recent.title'),
    tabs: tabsHtml([['files', 'recent', `${t('start.recent')} (${list.length})`], ['folders', 'recentFolder', `${t('start.recentFolders')} (${dirs.length})`]], tab),
    body: `<div class="recent-list">${recentRows(page, { folders: tab === 'folders', start: startIndex })}</div>`,
    foot: `<span class="muted">${escapeHtml(t('recent.count', { count: items.length, max: MAX_RECENT }))}</span>${pager}<span class="grow"></span>${button(tab === 'files' ? 'clear-recent' : 'clear-folders', tab === 'files' ? t('recent.clear') : t('recent.clearFolders'), 'clearHistory', 'danger', '', items.length ? '' : 'disabled')}${button('close', t('common.done'), 'check', 'primary')}`,
  });
  checkRecent();
  ready();
}

// ───────────────────────── menu
//
// A menu and its open groups are panels in this one popup. A group row (`children`) opens its
// items in a panel beside it when the pointer rests on it (or on a click, → or Enter), and the
// popup grows to hold every open panel. Where the window can be transparent (Windows, Linux, the
// web frame) only the panels show, each with its own shadow in MENU_MARGIN around them; macOS
// windows stay opaque (Tauri needs its private API for that), so there the popup is a plain box.

const menuGlass = !desktop || !/Mac/i.test(navigator.platform);
const MENU_MARGIN = menuGlass ? 10 : 0;
const MENU_OPEN_DELAY = 120;
const MENU_CLOSE_DELAY = 300;
if (kind === 'menu' && menuGlass) document.documentElement.classList.add('menu-glass');
/** Open panels, outermost first: { el, items, row (the group row that opened it), x, y, w, h } in screen pixels. */
let menuPanels = [];
let menuTimer = 0;

/** A grid section of a menu: a heading, then its items in columns filled top to bottom (the theme menu: Dark, Light). */
function menuGridHtml(item) {
  const columns = Math.max(1, item.columns ?? 2);
  const rows = Math.ceil(item.items.length / columns);
  return `<div class="menu-grid-title">${icon(item.icon)}<span>${escapeHtml(item.label)}</span></div>
    <div class="menu-grid" role="group" aria-label="${escapeHtml(item.label)}" style="--menu-cols:${columns};--menu-rows:${rows}">${item.items.map((child) => menuItemHtml(child, -1)).join('')}</div>`;
}

function menuPanelHtml(items, level, label) {
  return `<div class="popup-menu" role="menu" data-level="${level}" aria-label="${escapeHtml(label ?? '')}">${items.map((item, index) => (item.separator
    ? '<div class="menu-sep" role="separator"></div>'
    : item.grid ? menuGridHtml(item) : menuItemHtml(item, index))).join('')}</div>`;
}

function menuItemHtml(item, index) {
  return `<button class="menu-item ${item.danger ? 'danger' : ''} ${item.submenu ? 'has-sub' : ''}" role="menuitem" data-index="${index}" data-id="${escapeHtml(item.id)}" ${item.submenu ? 'aria-haspopup="menu" aria-expanded="false"' : ''} ${item.disabled ? 'disabled aria-disabled="true"' : ''} title="${escapeHtml(item.label)}">
        <span class="menu-icon">${Array.isArray(item.swatch) ? `<span class="theme-swatch">${item.swatch.map((color) => `<i style="background:${escapeHtml(color)}"></i>`).join('')}</span>` : icon(item.icon)}</span>
        <span class="menu-label">${escapeHtml(item.label)}</span>
        <span class="menu-key">${escapeHtml(item.shortcut ?? '')}</span>
        <span class="menu-check">${item.submenu ? icon('chevronRight') : item.checked ? icon('check') : ''}</span>
      </button>`;
}

/** Adds a panel (hidden until placed) and measures it. */
function addMenuPanel(items, level, label) {
  root.querySelector('.menu-stack').insertAdjacentHTML('beforeend', menuPanelHtml(items, level, label));
  const el = root.querySelector(`.popup-menu[data-level="${level}"]`);
  // A menu longer than the screen (web: the page) scrolls inside its panel, so every item can be reached.
  const b = menuBounds();
  el.style.maxHeight = `${Math.max(120, b.bottom - b.top - 2 * MENU_MARGIN)}px`;
  el.style.overflowY = 'auto';
  return { el, items, w: Math.ceil(el.offsetWidth), h: Math.ceil(el.offsetHeight) };
}

/** Screen position of this popup's top-left corner (the web frame: inside the page, as popups.js places it). */
function menuOrigin() {
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return { x: window.screenX + frame.left, y: window.screenY + frame.top };
}

/** Where panels may go: the monitor's work area (desktop) or the page (web), less the shadow margin. */
function menuBounds() {
  const m = Math.max(MENU_MARGIN, 4);
  if (desktop || !window.parent || window.parent === window) {
    const s = window.screen;
    const left = s.availLeft ?? 0;
    const top = s.availTop ?? 0;
    return { left: left + m, top: top + m, right: left + s.availWidth - m, bottom: top + s.availHeight - m };
  }
  return { left: window.screenX + m, top: window.screenY + m, right: window.screenX + window.parent.innerWidth - m, bottom: window.screenY + window.parent.innerHeight - m };
}

function placeMenuWindow(x, y, width, height, flipY = null) {
  if (desktop) {
    native.invoke('place_popup', { x, y, width, height, flipY, show: true }).then(() => window.focus()).catch(() => {});
  } else {
    send('place', { x, y, width, height, flipY });
  }
}

/** Sizes the popup to the open panels (plus their shadow margin) and puts each panel at its place. */
function layoutMenus() {
  const left = Math.min(...menuPanels.map((p) => p.x)) - MENU_MARGIN;
  const top = Math.min(...menuPanels.map((p) => p.y)) - MENU_MARGIN;
  const right = Math.max(...menuPanels.map((p) => p.x + p.w)) + MENU_MARGIN;
  const bottom = Math.max(...menuPanels.map((p) => p.y + p.h)) + MENU_MARGIN;
  for (const p of menuPanels) {
    p.el.style.left = `${p.x - left}px`;
    p.el.style.top = `${p.y - top}px`;
    p.el.style.visibility = '';
  }
  placeMenuWindow(left, top, right - left, bottom - top);
}

function renderMenu() {
  const p = P();
  // Created ahead of time (prewarm) or reopened without a menu: stay hidden.
  if (p.prewarm || !Array.isArray(p.items) || !shownOnce()) return;
  setOsTitle(p.header?.title);
  clearTimeout(menuTimer);
  // Items only: no name/icon header row (the name stays the window title and the accessible name).
  root.innerHTML = '<div class="menu-stack"></div>';
  const main = addMenuPanel(p.items, 0, p.header?.title);
  main.el.style.left = `${MENU_MARGIN}px`;
  main.el.style.top = `${MENU_MARGIN}px`;
  menuPanels = [main];
  const anchor = p.anchor ?? { x: 100, y: 100 };
  // The host keeps the menu on the screen (and opens it above `flipY` when there is no room below).
  placeMenuWindow(anchor.x - MENU_MARGIN, anchor.y - MENU_MARGIN, main.w + 2 * MENU_MARGIN, main.h + 2 * MENU_MARGIN, anchor.flipY != null ? anchor.flipY + MENU_MARGIN : null);
  menuOpen = true;
}

const panelLevel = (element) => Number(element?.closest('.popup-menu')?.dataset.level ?? 0);

/** Closes the panels from `level` on (the group rows that opened them are no longer open). */
function closeSubmenus(level) {
  if (menuPanels.length <= level) return;
  for (const panel of menuPanels.splice(level)) {
    panel.el.remove();
    panel.row?.classList.remove('open');
    panel.row?.setAttribute('aria-expanded', 'false');
  }
  layoutMenus();
}

/** Opens a group row's items beside it: right of its panel, or left when the screen ends there. */
function openSubmenu(row, focusFirst = false) {
  const level = panelLevel(row);
  const parent = menuPanels[level];
  const item = parent?.items[Number(row.dataset.index)];
  if (!item?.children?.length || row.disabled) return false;
  if (menuPanels[level + 1]?.row !== row) {
    // The first panel's place on the screen, from where the host really put it.
    if (level === 0 && menuPanels.length === 1) {
      const origin = menuOrigin();
      parent.x = origin.x + parseFloat(parent.el.style.left);
      parent.y = origin.y + parseFloat(parent.el.style.top);
    }
    closeSubmenus(level + 1);
    const panel = addMenuPanel(item.children, level + 1, item.label);
    panel.el.style.visibility = 'hidden';
    const bounds = menuBounds();
    const rowTop = parent.y + (row.getBoundingClientRect().top - parent.el.getBoundingClientRect().top);
    let x = parent.x + parent.w + 2;
    if (x + panel.w > bounds.right) x = parent.x - panel.w - 2;
    let y = rowTop - 7;
    if (y + panel.h > bounds.bottom) y = bounds.bottom - panel.h;
    Object.assign(panel, { row, x: Math.max(bounds.left, x), y: Math.max(bounds.top, y) });
    menuPanels.push(panel);
    row.classList.add('open');
    row.setAttribute('aria-expanded', 'true');
    layoutMenus();
  }
  if (focusFirst) menuPanels[level + 1].el.querySelector('.menu-item:not([disabled])')?.focus();
  return true;
}

let menuOpen = false;
const loadedAt = Date.now();
function shownOnce() {
  const at = Number(P().at) || 0;
  return at >= loadedAt - 60_000;
}
async function chooseMenu(id, row = null) {
  if (!menuOpen) return;
  const item = row ?? (id ? root.querySelector(`.menu-item[data-id="${CSS.escape(id)}"]`) : null);
  // A group opens beside its row and the menu stays.
  if (item?.classList.contains('has-sub') && openSubmenu(item, true)) return;
  menuOpen = false;
  clearTimeout(menuTimer);
  // A group without its items (should not happen): the host opens them in a menu just right of the row.
  if (item?.classList.contains('has-sub')) {
    const rect = item.getBoundingClientRect();
    const origin = menuOrigin();
    return hide({ id, at: { x: origin.x + rect.right + 2, y: origin.y + rect.top - 6, flipY: origin.y + rect.bottom + 6 } });
  }
  await hide({ id });
}

/** ↑ / ↓ within the panel that has the focus (else the innermost one). */
function moveMenuFocus(direction) {
  const panel = document.activeElement?.closest?.('.popup-menu') ?? menuPanels.at(-1)?.el;
  const items = [...(panel?.querySelectorAll('.menu-item:not([disabled])') ?? [])];
  if (!items.length) return;
  const current = items.indexOf(document.activeElement);
  items[(current + direction + items.length) % items.length].focus();
}

/** ← / Esc in a submenu: closes it and gives the focus back to its group row. */
function closeInnermostSubmenu() {
  const level = Math.max(panelLevel(document.activeElement), menuPanels.length - 1);
  if (level < 1 || !menuPanels[level]) return false;
  const row = menuPanels[level].row;
  closeSubmenus(level);
  row?.focus();
  return true;
}

// The pointer resting on a group row opens it; resting on another row of that panel closes the
// open group (later, so that a diagonal move into the submenu does not close it on the way).
root.addEventListener('pointerover', (event) => {
  if (kind !== 'menu' || !menuOpen) return;
  const panel = event.target.closest('.popup-menu');
  if (!panel) return;
  clearTimeout(menuTimer);
  const row = event.target.closest('.menu-item');
  if (!row) return;
  const level = panelLevel(row);
  if (row.classList.contains('has-sub') && !row.disabled) {
    if (menuPanels[level + 1]?.row !== row) menuTimer = setTimeout(() => openSubmenu(row), MENU_OPEN_DELAY);
  } else if (menuPanels.length > level + 1) {
    menuTimer = setTimeout(() => closeSubmenus(level + 1), MENU_CLOSE_DELAY);
  }
});

// A click on the empty space around the panels closes the menu, as a click outside it does.
root.addEventListener('pointerdown', (event) => {
  if (kind === 'menu' && menuOpen && !event.target.closest('.popup-menu')) chooseMenu(null);
});


// ───────────────────────── settings: 3D view, modelling

const WORKBENCH_ICONS = { part: 'wbPart', sketcher: 'wbSketcher', partdesign: 'wbPartDesign', spreadsheet: 'wbSpreadsheet', scad: 'wbScad', mesh: 'wbMesh', points: 'wbPoints', draft: 'wbDraft',
  surface: 'srfWorkbench', sheetmetal: 'smWorkbench', arch: 'archWorkbench', reverse: 'revWorkbench', assembly: 'asmWorkbench', techdraw: 'tdWorkbench', cam: 'camWorkbench', fem: 'femWorkbench', material: 'matWorkbench', inspection: 'insWorkbench', robot: 'robWorkbench', render: 'renderWorkbench', image: 'imageWorkbench', plot: 'plotWorkbench' };
const iconOr = (name, fallback) => (hasIcon(name) ? name : fallback);

function settingsView3d() {
  return [
    row('styleShadedEdges', t('settings.displayStyle'), select('data-select', 'displayStyle', DISPLAY_STYLES.map((id) => [id, t(`settings.style.${id}`)]), s().displayStyle, t('settings.displayStyle'))),
    toggle('perspectiveView', t('settings.perspectiveView'), 'cube'),
    row('quality', t('settings.meshQuality'), segmented('meshQuality', MESH_QUALITIES.map((id) => [id, t(`settings.quality.${id}`)]), s().meshQuality)),
    toggle('showAxes', t('settings.showAxes'), 'moveHandle'),
    toggle('showGrid', t('settings.showGrid'), 'grid'),
    toggle('showRulers', t('settings.showRulers'), 'rulers'),
    toggle('showScaleBar', t('settings.showScaleBar'), 'scaleBar'),
    row('rotateLeft', t('settings.orbitMode'), segmented('orbitMode', ORBIT_MODES.map((id) => [id, t(`settings.orbit.${id}`)]), s().orbitMode)),
    row('speed', t('settings.orbitSpeed'), numberField('orbitSpeed', s().orbitSpeed, ORBIT_SPEED.min, ORBIT_SPEED.max, ORBIT_SPEED.step, '×', t('settings.orbitSpeed'))),
    toggle('invertZoom', t('settings.invertZoom'), 'zoomIn'),
    row('info', '', `<span class="muted">${escapeHtml(t('settings.view3dHint'))}</span>`, t('settings.view3dHint')),
  ].join('');
}

function settingsCad() {
  return [
    row('units', t('settings.unitSystem'), segmented('unitSystem', UNIT_SYSTEM_IDS.map((id) => [id, t(`settings.unit.${id}`)]), s().unitSystem)),
    row('workbench', t('settings.defaultWorkbench'), select('data-select', 'defaultWorkbench', WORKBENCH_IDS.map((id) => [id, t(`settings.wb.${id}`), iconOr(WORKBENCH_ICONS[id], 'workbench')]), s().defaultWorkbench, t('settings.defaultWorkbench'))),
    toggle('keepWorkbench', t('settings.keepWorkbench'), 'refresh'),
    toggle('workbenchOnSketch', t('settings.workbenchOnSketch'), iconOr('wbSketcher', 'sketch')),
    toggle('editDimOnCreate', t('settings.editDimOnCreate'), 'skDimension'),
    toggle('snapToGrid', t('settings.snapToGrid'), 'snap'),
    row('save', t('settings.autoSave'), segmented('autoSaveMinutes', AUTO_SAVE_MINUTES.map((m) => [String(m), m ? t('settings.minutes', { n: m }) : t('start.never')]), String(s().autoSaveMinutes))),
    row('info', '', `<span class="muted">${escapeHtml(t('settings.cadHint'))}</span>`, t('settings.cadHint')),
  ].join('');
}

// ───────────────────────── print preview (a picture of the 3D view, or a help document, printed from this window)
//
// Two kinds of job: a picture ({ image, imageWidth, imageHeight }: the 3D view, a drawing sheet) laid out as
// SVG sheets, or a document ({ html }: the user's guide, the tutorial) laid out on sheets of HTML. Both are
// previewed here and printed from this window's own page, never with the browser's print dialog when the
// system has printers.

/** A document (HTML) job rather than a picture. */
const isHtmlPrint = () => typeof P().html === 'string';
/** Documents keep their own page setup (upright by default), apart from the 3D view's. */
const printKey = () => (isHtmlPrint() ? `${PRINT_KEY}.doc` : PRINT_KEY);
/** Options that change where a document's sheets break. */
const HTML_LAYOUT_KEYS = ['paper', 'orientation', 'margin', 'scale', 'header', 'footer'];

let htmlWork = 0;
/** Lays the document out on sheets (options changed); older layouts still in flight are dropped. */
async function relayoutHtml() {
  const work = ++htmlWork;
  state.htmlLayout = null;
  state.htmlBusy = true;
  try {
    state.printDoc ??= splitDocument(P().html);
    const layout = await layoutHtmlPages(state.printDoc, printSetup());
    if (work !== htmlWork) return;
    state.htmlLayout = layout;
  } catch (error) {
    if (work !== htmlWork) return;
    state.htmlLayout = { pages: [], count: 0, paper: paperOf(printSetup()) };
    action('report-error', { titleKey: 'error.print', message: native.errorText(error), context: 'print layout' });
  }
  state.htmlBusy = false;
  render();
}

let printMeasuring = null;
/** The picture to print: { src, width, height } once its size is known (null until then, or when there is none). */
function printImage() {
  const src = P().image;
  if (!src) return null;
  if (state.printImage?.src === src) return state.printImage;
  const width = Number(P().imageWidth);
  const height = Number(P().imageHeight);
  if (width > 0 && height > 0) { state.printImage = { src, width, height }; return state.printImage; }
  if (printMeasuring !== src) {
    printMeasuring = src;
    const img = new Image();
    img.onload = () => { if (P().image === src) { state.printImage = { src, width: img.naturalWidth, height: img.naturalHeight }; render(); } };
    img.onerror = () => { if (P().image === src) { state.printImage = { src, width: 0, height: 0 }; render(); } };
    img.src = src;
  }
  return null;
}

function printSetup() {
  if (!state.print) {
    let stored = {};
    try { stored = JSON.parse(globalThis.localStorage?.getItem(printKey()) ?? '{}') ?? {}; } catch { /* the defaults */ }
    const defaults = isHtmlPrint() ? { ...defaultPrintOptions(L()), orientation: 'portrait' } : defaultPrintOptions(L());
    state.print = { ...defaults, ...stored, ...(P().setup ?? {}) };
  }
  return state.print;
}

function printLayout() {
  if (isHtmlPrint()) return state.htmlLayout ?? { pages: [], count: 0, paper: paperOf(printSetup()) };
  return renderPrintSheets(printImage(), printSetup(), { title: P().title ?? '', language: L(), t });
}

function renderPrint() {
  const options = printSetup();
  const p = P();
  const html = isHtmlPrint();
  if (html && !state.htmlLayout && !state.htmlBusy) relayoutHtml();
  const layout = printLayout();
  const loading = html ? !state.htmlLayout : Boolean(p.image) && !state.printImage;
  state.page = Math.max(0, Math.min(state.page, layout.pages.length - 1));
  const page = layout.pages[state.page];
  const meta = { title: p.title ?? '', date: new Date().toLocaleDateString(L() === 'en' ? 'en-US' : 'ko-KR'), pageLabel: (n, total) => t('print.sheetOf', { n, total }) };
  const sel = (key, values, label) => select('data-print', key, values, options[key], label);
  const check = (key, label, glyph) => row(glyph, label, `<label class="switch-wrap" title="${escapeHtml(label)}"><input type="checkbox" data-print-toggle="${key}" ${options[key] ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
  // The printers are asked for once; until then, and without any, the system dialog prints.
  if (!state.printers) {
    state.printers = { printers: [], defaultPrinter: '' };
    native.listPrinters().then((list) => { state.printers = list; if (list.printers.length) render(); }).catch(() => {});
  }
  const { printers, defaultPrinter } = state.printers;
  const section = (glyph, title, rows) => `<section class="print-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${rows.join('')}</section>`;
  const empty = loading ? t(html ? 'print.laying' : 'progress.wait') : t(html ? 'print.emptyDoc' : 'print.empty');
  root.innerHTML = frame({
    glyph: 'print', title: t('print.title'),
    body: `<div class="print-view">
      <div class="print-options">
        <div class="print-column">
        ${section('print', t('print.printer'), [
          // The section is already titled "Printer": the list comes without a second "Printer" label.
          printers.length ? `<div class="row print-printer-row" title="${escapeHtml(t('print.printer'))}"><span class="row-control">${select('data-print', 'printer', [['', t('print.defaultPrinter', { name: defaultPrinter || '-' }), 'print'], ...printers.map((name) => [name, name, 'print'])], printers.includes(options.printer) ? options.printer : '', t('print.printer'))}</span></div>` : row('info', '', `<span class="muted">${escapeHtml(t('print.systemDialog'))}</span>`),
          printers.length ? row('duplicate', t('print.copies'), numberField('print:copies', options.copies, 1, 99, 1, '', t('print.copies'))) : '',
          row('info', t('print.summary'), `<span class="muted">${escapeHtml(t('print.sheets', { sheets: layout.count }))}</span>`),
        ])}
        ${section('pageSetup', t('print.tabPage'), [
          row('file', t('print.paper'), sel('paper', Object.keys(PAPERS).map((paper) => [paper, paper]), t('print.paper'))),
          row('pageSetup', t('print.orientation'), segmented('orientation', [['portrait', t('print.portrait')], ['landscape', t('print.landscape')]], options.orientation, 'data-print-segment')),
          row('fitPage', t('print.margin'), sel('margin', Object.keys(MARGINS).map((margin) => [margin, t(`print.margin.${margin}`)]), t('print.margin'))),
          html ? '' : row('zoomIn', t('print.fit'), segmented('fit', FITS.map((f) => [f, t(`print.fit.${f}`)]), options.fit, 'data-print-segment')),
          row('zoomIn', t('print.scale'), numberField('print:scale', options.scale, html ? 30 : 10, html ? 200 : 400, 10, '%', t('print.scale')), t('print.scale'), html || options.fit === 'percent' ? '' : 'disabled-row'),
          html ? '' : check('center', t('print.center'), 'alignCenter'),
        ])}
        ${section('notes', t('print.tabHeader'), [
          check('header', t('print.header'), 'notes'),
          row('edit', t('print.headerText'), `<input type="text" data-print-text="headerText" value="${escapeHtml(options.headerText)}" placeholder="${escapeHtml(p.title ?? '')}" title="${escapeHtml(t('print.headerText'))}" />`),
          check('footer', t('print.footer'), 'pageSetup'),
          row('edit', t('print.footerText'), `<input type="text" data-print-text="footerText" value="${escapeHtml(options.footerText)}" placeholder="MyOpenCAD" title="${escapeHtml(t('print.footerText'))}" />`),
        ])}
        </div>
      </div>
      <div class="print-preview" id="print-preview">
        ${page ? `<div class="preview-stage">${html ? '' : page.svg}</div>` : `<div class="preview-empty">${icon(loading ? 'hourglass' : 'info')}<span>${escapeHtml(empty)}</span></div>`}
      </div>
    </div>
    <div class="print-sheet" aria-hidden="true">${html ? '' : layout.pages.map((item) => `<div class="print-page">${item.svg}</div>`).join('')}</div>`,
    foot: `<button class="icon-button" data-action="page" data-value="-1" title="${escapeHtml(t('print.prev'))}" aria-label="${escapeHtml(t('print.prev'))}" ${state.page <= 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button>
      <span class="page-number" id="page-number">${escapeHtml(t('print.page', { n: layout.count ? state.page + 1 : 0, total: layout.count }))}</span>
      <button class="icon-button" data-action="page" data-value="1" title="${escapeHtml(t('print.next'))}" aria-label="${escapeHtml(t('print.next'))}" ${state.page >= layout.count - 1 ? 'disabled' : ''}>${icon('chevronRight')}</button>
      <span class="grow"></span>
      <button class="button primary" data-action="print" title="${escapeHtml(t('print.print'))}" ${layout.count ? '' : 'disabled'}>${icon('print')}<span>${escapeHtml(t('print.print'))}</span></button>
      ${button('close', t('common.close'), 'close')}`,
  });
  let style = document.querySelector('#page-style');
  if (!style) { style = document.createElement('style'); style.id = 'page-style'; document.head.append(style); }
  // A hair under the paper's height: a sheet exactly as tall as the page can round over it and print an empty page.
  style.textContent = `@page { size: ${layout.paper.width}mm ${layout.paper.height}mm; margin: 0; }
@media print { .print-sheet .print-page { width: ${layout.paper.width}mm; height: ${layout.paper.height - 0.5}mm; } }`;
  if (html && layout.count) {
    // The sheets of a document are elements (each with the document in a shadow root), not markup.
    const stage = root.querySelector('.preview-stage');
    const sheet = makeHtmlSheet(layout, state.page, options, meta);
    stage.dataset.width = String(layout.paper.width * 96 / 25.4);
    stage.dataset.height = String(layout.paper.height * 96 / 25.4);
    stage.append(sheet);
    root.querySelector('.print-sheet').append(...layout.pages.map((_, index) => makeHtmlSheet(layout, index, options, meta)));
  }
  fitPreview();
  ready();
}

function fitPreview() {
  const area = root.querySelector('#print-preview');
  const stage = area?.querySelector('.preview-stage');
  const svg = stage?.querySelector('svg');
  if (!stage || (!svg && !stage.dataset.width)) return;
  const box = area.getBoundingClientRect();
  const w = Number(stage.dataset.width ?? svg.getAttribute('width'));
  const h = Number(stage.dataset.height ?? svg.getAttribute('height'));
  const scale = Math.min((box.width - 24) / w, (box.height - 24) / h);
  stage.style.transform = `scale(${scale})`;
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  stage.style.left = `${(box.width - w * scale) / 2}px`;
  stage.style.top = `${(box.height - h * scale) / 2}px`;
}

function changePrint(patch) {
  const before = printSetup();
  state.print = { ...before, ...patch };
  try { globalThis.localStorage?.setItem(printKey(), JSON.stringify(state.print)); } catch { /* ignore */ }
  // A document is laid out again only when the sheets' size or the header/footer strips change.
  if (isHtmlPrint() && HTML_LAYOUT_KEYS.some((key) => key in patch && patch[key] !== before[key])) { htmlWork++; state.htmlLayout = null; state.htmlBusy = false; }
  render();
}

/** Prints this popup's own page (its hidden print sheets, @media print): never the main window. */
async function doPrint() {
  try {
    const layout = printLayout();
    if (!layout.count) return;
    const options = printSetup();
    const job = { printer: state.printers?.printers.includes(options.printer) ? options.printer : '', copies: options.copies ?? 1, widthMm: layout.paper.width, heightMm: layout.paper.height };
    if (window.__myopencadPrintHook) window.__myopencadPrintHook(layout, job);
    else if (state.printers?.printers.length) await native.printDirect(job);
    else await native.printWindow();
    action('printed');
  } catch (error) {
    action('report-error', { titleKey: 'error.print', message: native.errorText(error), context: 'print' });
  }
}

// ───────────────────────── colour picker (toolbar, properties)

let colorDone = false;
function renderColor() {
  const p = P();
  const sw = (c) => `<button class="swatch big ${String(p.current).toLowerCase() === c.toLowerCase() ? 'active' : ''}" data-pick-color="${c}" style="--swatch:${c}" title="${c}"></button>`;
  root.innerHTML = `<div class="color-picker" role="dialog" aria-label="${escapeHtml(t(`color.title.${p.key}`, null, t('color.title.fill')))}">
    <div class="color-head">${icon('palette')}<b>${escapeHtml(t(`color.title.${p.key}`, null, t('color.title.fill')))}</b><span class="grow"></span><button class="icon-button" data-action="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button></div>
    <small class="muted">${escapeHtml(t('color.soft'))}</small><div class="color-grid6">${['#fff2cc', '#dae8fc', '#d5e8d4', '#f8cecc', '#e1d5e7', '#ffe6cc', '#f5f5f5', '#fce4ec', '#e0f7fa', '#f1f8e9', '#ede7f6', '#fff8e1'].map(sw).join('')}</div>
    <small class="muted">${escapeHtml(t('color.standard'))}</small><div class="color-grid6">${['#000000', '#404040', '#7f7f7f', '#bfbfbf', '#ffffff', '#c00000', '#ff0000', '#ffc000', '#ffff00', '#92d050', '#00b050', '#00b0f0', '#0070c0', '#002060', '#7030a0', '#d6336c', '#795548', '#1f4e79'].map(sw).join('')}</div>
    <div class="color-foot"><button class="small-button" data-pick-color="" title="${escapeHtml(t('style.default'))}">${icon('refresh')}<span>${escapeHtml(t('style.default'))}</span></button>${p.allowNone ? `<button class="small-button" data-pick-color="none" title="${escapeHtml(t('color.none'))}">${icon('close')}<span>${escapeHtml(t('color.none'))}</span></button>` : ''}<label class="small-button" title="${escapeHtml(t('color.custom'))}">${icon('fillColor')}<span>${escapeHtml(t('color.custom'))}</span><input type="color" data-color-custom value="${escapeHtml(/^#[0-9a-f]{6}$/i.test(p.current ?? '') ? p.current : '#4472c4')}" /></label></div>
  </div>`;
  const menu = root.querySelector('.color-picker');
  const width = Math.ceil(menu.scrollWidth) + 2;
  const height = Math.ceil(menu.scrollHeight) + 2;
  const anchor = p.anchor;
  if (!state.placed) {
    state.placed = true;
    const at = anchor ?? { x: window.screenX + 200, y: window.screenY + 200 };
    if (desktop) native.invoke('place_popup', { x: at.x, y: at.y, width, height, flipY: at.flipY ?? null, show: true }).catch(() => {});
    else send('place', { x: at.x, y: at.y, width, height, flipY: at.flipY ?? null });
  }
  ready();
}

// ───────────────────────── prompt (a name)

function renderPrompt() {
  const p = P();
  if (!state.draft) state.draft = { value: p.value ?? '' };
  root.innerHTML = frame({
    glyph: p.icon ?? 'edit', title: p.title ?? '',
    body: `<div class="editor">${row(p.icon ?? 'edit', p.label ?? '', `<input type="text" data-draft="value" value="${escapeHtml(state.draft.value)}" aria-label="${escapeHtml(p.label ?? '')}" />`)}</div>`,
    foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('prompt-apply', t('common.ok'), 'check', 'primary')}`,
  });
  fitHeight();
  const input = root.querySelector('[data-draft="value"]');
  input?.focus();
  input?.select();
  ready();
}

// ───────────────────────── events

root.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action], [data-setting], .menu-item, [data-pick-theme], [data-print-segment], [data-pick-color]');
  if (!target || target.disabled) return undefined;
  if (target.classList.contains('menu-item')) return chooseMenu(target.dataset.id, target);
  if (target.dataset.setting) {
    const key = target.dataset.setting;
    const raw = target.dataset.value;
    return update({ [key]: typeof s()[key] === 'number' ? Number(raw) : raw });
  }
  if (target.dataset.pickTheme) { pickerDone = true; return close({ theme: target.dataset.pickTheme }); }
  if (target.dataset.pickColor) { colorDone = true; return close({ color: target.dataset.pickColor }); }
  const d = state.draft;
  if (target.dataset.printSegment) return changePrint({ [target.dataset.printSegment]: target.dataset.value });
  const value = target.dataset.value;
  switch (target.dataset.action) {
    case 'close':
      if (kind === 'menu') return chooseMenu(null);
      if (kind === 'color') colorDone = true;
      return close(kind === 'confirm' || kind === 'welcome' ? { choice: 'cancel' } : null);
    // The packages tab reads the folder again each time (the main window may have installed something).
    case 'tab': state.tab = value; if (value === 'packages') state.packages = null; return render();
    case 'pkg-install': return installPackage(value);
    case 'pkg-remove': return removePackage(value);
    case 'packages-remove-all': return removeAllPackages();
    case 'packages-folder': return native.openPackagesFolder().catch((error) => { if (state.packages) { state.packages.error = native.errorText(error); render(); } });
    case 'tabs-scroll': return scrollPopupTabs(Number(value));
    case 'pager': { const [name, step] = value.split(':'); state.pager[name] = (state.pager[name] ?? 0) + Number(step); return render(); }
    case 'choice': return close({ choice: value });
    case 'reset-settings': {
      const keep = { backgroundImage: s().backgroundImage, backgroundName: s().backgroundName, lastDirectory: s().lastDirectory, language: s().language, tutorialOffered: true, tutorialDone: s().tutorialDone, lastWorkbench: s().lastWorkbench, lastExport: s().lastExport };
      return update({ ...defaultSettings(s().language), ...keep });
    }
    case 'choose-background': return action('choose-background');
    case 'clear-background': return action('clear-background');
    case 'shuffle-background': return action('shuffle-background');
    case 'start-tutorial': await action('start-tutorial'); return close();
    case 'show-start': return action('show-start');
    case 'choose-script-folder': return chooseScriptFolder(value);
    case 'clear-script-folder': return update({ [value]: '' });
    case 'remove-trusted': return update({ trustedScriptFolders: (s().trustedScriptFolders ?? []).filter((f) => f !== value) });
    case 'clear-trusted': return update({ trustedScriptFolders: [] });
    case 'open-recent': await action('open-recent', { path: value }); return kind === 'recent' ? close() : undefined;
    case 'open-folder': await action('open-folder', { path: value }); return kind === 'recent' ? close() : undefined;
    case 'remove-recent': storeRecent(globalThis.localStorage, removeRecent(loadRecent(globalThis.localStorage), value)); return render();
    case 'remove-folder': storeRecentDirs(globalThis.localStorage, removeRecent(loadRecentDirs(globalThis.localStorage), value)); return render();
    case 'clear-recent': storeRecent(globalThis.localStorage, []); return render();
    case 'clear-folders': storeRecentDirs(globalThis.localStorage, []); return render();
    case 'copy-error':
      try { await copyText(errorReport()); state.copied = true; render(); } catch (error) { root.querySelector('#copy-state').textContent = `${t('error.copyFailed')}: ${native.errorText(error)}`; }
      return undefined;
    case 'copy-about':
      return copyText([...root.querySelectorAll('#about-rows dt')].map((dt) => `${dt.textContent.trim()}: ${dt.nextElementSibling.textContent.trim()}`).join('\n')).then(() => action('notice', { kind: 'success', text: t('error.copied') }));
    case 'page': state.page += Number(value); return render();
    case 'print': return doPrint();
    case 'use-custom': return update({ theme: CUSTOM });
    case 'copy-theme': { const from = resolveTheme(s().theme === CUSTOM ? 'light' : s().theme, prefersDark(), s().customTheme); return update({ customTheme: customFrom(from) }); }
    case 'edit-custom': pickerDone = true; await action('open-settings', { tab: 'appearance', themeGroup: 'custom' }); return close();
    case 'random-theme': { const all = [...LIGHT_THEMES, ...DARK_THEMES].map((theme) => theme.id).filter((id) => id !== s().theme); pickerDone = true; return close({ theme: all[Math.floor(Math.random() * all.length)] }); }
    case 'prompt-apply': return close({ value: d.value });
    default: return undefined;
  }
});

root.addEventListener('change', (event) => {
  const target = event.target;
  if (target.dataset.toggle) return update({ [target.dataset.toggle]: target.checked });
  if (target.dataset.select) { const key = target.dataset.select; return update({ [key]: typeof s()[key] === 'number' ? Number(target.value) : target.value }); }
  if (target.dataset.customColor) return update({ customTheme: { ...s().customTheme, [target.dataset.customColor]: target.value }, theme: CUSTOM });
  if ('customDark' in target.dataset) return update({ customTheme: { ...s().customTheme, dark: target.checked }, theme: CUSTOM });
  if (target.dataset.colorCustom !== undefined && 'colorCustom' in target.dataset) { colorDone = true; return close({ color: target.value }); }
  if (target.dataset.printToggle) return changePrint({ [target.dataset.printToggle]: target.checked });
  if (target.dataset.print) return changePrint({ [target.dataset.print]: target.value });
  if (target.dataset.printText) return changePrint({ [target.dataset.printText]: target.value });
  return undefined;
});

root.addEventListener('input', (event) => {
  const target = event.target;
  if (target.dataset.draft && state.draft) {
    state.draft[target.dataset.draft] = target.value;
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    // A menu: Esc closes the innermost open submenu first.
    if (kind === 'menu') { if (!closeInnermostSubmenu()) chooseMenu(null); }
    else if (kind !== 'progress') { if (kind === 'color') colorDone = true; close(kind === 'confirm' || kind === 'welcome' ? { choice: 'cancel' } : null); }
  }
  if (kind === 'menu') {
    if (event.key === 'ArrowDown') { event.preventDefault(); moveMenuFocus(1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); moveMenuFocus(-1); }
    if (event.key === 'Enter' && document.activeElement?.classList.contains('menu-item')) { event.preventDefault(); chooseMenu(document.activeElement.dataset.id, document.activeElement); }
    if (event.key === 'ArrowRight' && document.activeElement?.classList.contains('has-sub')) { event.preventDefault(); chooseMenu(document.activeElement.dataset.id, document.activeElement); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); closeInnermostSubmenu(); }
  }
  if (kind === 'print' && event.key === 'PageDown') { state.page += 1; render(); }
  if (kind === 'print' && event.key === 'PageUp') { state.page -= 1; render(); }
  if (event.key === 'Enter' && event.target.matches?.('input[type="text"]') && !event.target.matches('.stepper-value')) {
    const primary = { prompt: 'prompt-apply' }[kind];
    if (primary) {
      event.preventDefault();
      event.target.dispatchEvent(new Event('change', { bubbles: true }));
      root.querySelector(`[data-action="${primary}"]`)?.click();
    }
  }
});
// A right click gets a menu of ours, never the browser's: editing entries in a text box, else copy the
// selected text and close the window (a menu window has no menu of its own).
document.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (kind === 'menu') return;
  const language = getLanguage() === 'en' ? 'en' : 'ko';
  const field = event.target.closest(TEXT_FIELD);
  if (field) { showTextMenu(event, field, language); return; }
  const selected = String(globalThis.getSelection?.() ?? '');
  showInlineMenu(event.clientX, event.clientY, [
    { x: 'text.copy', run: () => clipboard.copyText(selected), disabled: !selected },
    { x: 'text.selectAll', run: () => { const range = document.createRange(); range.selectNodeContents(root); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); } },
    '-', { x: 'window.close', run: () => close() },
  ], language);
});

/**
 * The main window (undecorated) can take the activation back by itself right after a dropdown got it.
 * Such a loss of focus (the main window got the focus without a click or key there — app.js trackMaximized
 * records both) is undone: the dropdown takes the focus again and stays open.
 */
function regainedFromMain(lostAt) {
  if (!desktop) return false;
  const time = (key) => { try { return Number(globalThis.localStorage?.getItem(key)) || 0; } catch { return 0; } };
  if (time('myopencad.main.focus') < lostAt - 100 || time('myopencad.main.input') >= lostAt - 400) return false;
  window.focus();
  native.invoke('popup_ready').catch(() => {});
  return true;
}

// The theme dropdown and the colour picker close when they lose focus.
window.addEventListener('blur', () => {
  const lostAt = Date.now();
  if (kind === 'theme' && !pickerDone) setTimeout(() => { if (!document.hasFocus() && !pickerDone && !regainedFromMain(lostAt)) { pickerDone = true; close(); } }, 150);
  if (kind === 'color' && !colorDone) setTimeout(() => { if (!document.hasFocus() && !colorDone && !document.querySelector('[data-color-custom]:focus') && !regainedFromMain(lostAt)) { colorDone = true; close(); } }, 200);
});

// Number fields (steppers).
bindSteppers(root, (key, value) => {
  const [scope, field] = key.includes(':') ? key.split(':') : ['setting', key];
  if (scope === 'setting') update({ [field]: value });
  else if (scope === 'print') changePrint({ [field]: value });
  return undefined;
});

// Menus close when they lose focus (a click anywhere else).
window.addEventListener('blur', () => {
  if (kind !== 'menu' || !menuOpen) return;
  const lostAt = Date.now();
  setTimeout(() => { if (!document.hasFocus() && menuOpen && !regainedFromMain(lostAt)) chooseMenu(null); }, 150);
});

// OS windows: the header moves the popup (lib.rs window_drag starts the system move loop from the cursor).
if (desktop) {
  root.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !event.target.closest?.('[data-window-drag]') || event.target.closest('button, input, select, textarea')) return;
    event.preventDefault();
    native.invoke('window_drag', {}).catch(() => {});
  });
}

// Frames: drag the popup by its header.
if (!desktop) {
  root.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-drag-region]');
    if (!handle || event.target.closest('button')) return;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent) => send('drag', { dx: moveEvent.movementX, dy: moveEvent.movementY });
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', () => handle.removeEventListener('pointermove', move), { once: true });
  });
}

window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) {
    state.settings = loadSettings(globalThis.localStorage);
    applyLook();
    if (!['menu', 'color'].includes(kind)) render();
  } else if ((event.key === RECENT_KEY || event.key === RECENT_DIRS_KEY) && (kind === 'recent' || state.tab === 'recent')) {
    render();
  }
});

function onHostMessage(message) {
  // An event sent to one popup window also reaches every other window's (global) listener: only our own.
  if (message?.to && message.to !== kind) return;
  if (message?.type === 'progress') {
    state.progress = message;
    if (kind === 'progress') render();
  } else if (message?.type === 'done' && kind === 'progress') {
    state.progress = state.progress ? { ...state.progress, done: state.progress.total } : null;
    render();
  } else if (message?.type === 'refresh') {
    refresh();
  }
}

/** Opened for one theme group (the theme menu's "Custom theme settings…"): show that section of Appearance. */
function revealThemeGroup() {
  if (kind !== 'settings' || !state.themeGroup) return;
  const group = state.themeGroup;
  state.themeGroup = null;
  requestAnimationFrame(() => root.querySelector(`[data-theme-section="${group}"]`)?.scrollIntoView({ block: 'start' }));
}

function refresh() {
  state.params = popupParams(kind);
  state.settings = loadSettings(globalThis.localStorage);
  state.tab = state.params.tab ?? 'general';
  state.copied = false;
  state.progress = null;
  state.page = 0;
  state.pager = {};
  state.draft = null;
  state.print = null;
  state.printImage = null;
  state.printDoc = null;
  state.htmlLayout = null;
  state.htmlBusy = false;
  htmlWork++;
  if (kind === 'theme' || kind === 'color') { state.placed = false; pickerDone = false; colorDone = false; }
  if (kind === 'settings' && state.params.themeGroup) state.themeGroup = state.params.themeGroup;
  applyLook();
  render();
  revealThemeGroup();
}

if (desktop) {
  native.listen('popup-message', onHostMessage);
  // open_popup sends this to the reopened popup only, but a global listener hears it in every popup window:
  // without the check, opening the settings a second time brought the hidden theme menu back.
  native.listen('popup-refresh', (target) => { if (target === kind) refresh(); });
  if (kind === 'progress') {
    native.listen('io-progress', (progress) => {
      if (progress.op !== state.params.op) return;
      state.progress = progress;
      render();
    });
  }
} else {
  window.addEventListener('message', (event) => {
    if (event.origin === location.origin && event.data?.myopencadHost) onHostMessage(event.data);
  });
}
window.addEventListener('resize', () => { if (kind === 'print') fitPreview(); });

applyLook();
render();
revealThemeGroup();

// Test hook (E2E): state and actions of this popup.
window.__myopencadPopup = { kind, state, render, close, errorReport, printLayout, refresh };
