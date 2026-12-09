// Popup windows. Each runs this page in its own OS window (desktop, label
// "popup-<kind>") or in a frame (web build, tutorial: ?popup=<kind>). Every
// popup has a fixed size chosen so its content fits without scrolling; long
// content is split into tabs or pages, and each item takes one line.
import { getCurrentWindow, LogicalSize } from './platform/tauriapi.js';
import { loadRecent, loadRecentDirs, MAX_RECENT, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import {
  ANIMATIONS, MOTION_SPEED, BACKGROUND_FITS, BACKGROUND_KINDS, defaultSettings, FONT_SIZE, FONT_STYLES, FONT_WEIGHTS, loadSettings, PRINT_KEY,
  RECENT_DIRS_KEY, RECENT_KEY, STORAGE_KEY, storeSettings, ZOOM, NUDGES, BIG_NUDGES, CODE_LANGUAGE_IDS, ANIMATION_INTERVALS,
} from './domain/settings.js';
import { loadLibraries } from './domain/libraries.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import * as native from './platform/native.js';
import { POPUPS, popupParams } from './platform/popups.js';
import { languageFlag } from './flags.js';
import {
  applyFont, applyTheme, contrast, CUSTOM, CUSTOM_KEYS, customFrom, DARK_THEMES, LIGHT_THEMES, resolveTheme, SYSTEM, themeName,
} from './themes.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import {
  clearPopupEffect, playPopup, playPreview, popupOptions, POPUP_DEFAULT, POPUP_MS, POPUP_SPEEDS, previewHtml, SCREEN_MS, SCREEN_SPEEDS, screenOptions,
  TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_ICONS, TRANSITION_KINDS,
} from './ui/transition.js';
import { defaultPrintOptions, FITS, MARGINS, PAPERS, RANGES, renderDocSheets, renderPrintSheets, sheetGeometry } from './print/render.js';
import { DOC_SCOPE, documentParts, splitBlocks } from './print/docprint.js';
import { intervalLabel } from './ui/startpage.js';
import { IMAGE_FORMATS, IMAGE_SCALES, imageFormat, rasterSize } from './export/image-encode.js';
import { colorAt, convertPaint, hsbToRgb, IMAGE_FILTERS, paintCss, parseColor, rgbToHsb, SCALE_MODES, toHex } from './design/paint.js';
import { FRAME_PRESETS } from './design/prototype.js';
import { MAX_COLORS, paletteColor } from './domain/palettes.js';
const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const kind = new URLSearchParams(location.search).get('popup') ?? (desktop ? appWindow.label.replace(/^popup-/, '') : 'settings');
const root = document.querySelector('#app');
document.title = `popup-${kind}`;
document.documentElement.classList.add(`popup-kind-${kind}`);

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = native.BUILD.version;
const appIcon = new URL('../assets/icon-256.png', import.meta.url).href;

// ───────────────────────── bridge to the main window

function send(type, data) {
  // The window that opened this popup (the main window, or a document window for its print window).
  if (desktop) return native.emitTo(popupParams(kind).host || 'main', 'popup-message', { kind, type, data }).catch(() => {});
  globalThis.parent?.postMessage({ myappdesigner: true, kind, type, data }, location.origin);
  return Promise.resolve();
}
const result = (data) => send('result', data);
const action = (name, data = {}) => send('action', { action: name, ...data });

// How often the host has opened this window again (popup-refresh). A popup that answers plays its exit
// effect before its window closes or hides: when the host opens it again meanwhile (a second export
// right after the first), the window stays for the new request instead of going away under it.
let reopened = 0;

async function close(value = null) {
  const at = reopened;
  if (value) await result(value);
  await exitEffect();
  if (reopened !== at) return;
  if (desktop) await native.invoke('close_popup', { kind }).catch(() => {});
  else send('close');
}

async function hide(value = null) {
  const at = reopened;
  await result(value);
  await exitEffect();
  if (reopened !== at) return;
  if (desktop) await native.invoke('hide_popup', { kind }).catch(() => {});
  else send('hide');
}

// The 3D show effect (Settings › Popups). A popup in its own window plays it on its page; in a frame
// (web, tutorial) the host page plays it on the frame (platform/popups.js), so it is not played here.
// The window itself moves: it is transparent and has no system shadow while the effect plays (the
// popup's page is all there is to see of it), and gets its shadow back once at rest.
const framed = globalThis.parent !== globalThis;
const osShadow = (on) => { if (desktop && !framed && kind !== 'menu') appWindow.setShadow?.(on)?.catch?.(() => {}); };
let showing = null;
let leaving = null;
/** The effects played here, newest last: { kind, duration, clear, exit } (the tests read them). */
const played = [];
function showEffect(target = root) {
  if (framed || showing) return;
  const options = popupOptions(s(), kind);
  if (options.kind === 'none') { osShadow(true); return; }
  osShadow(false);
  document.documentElement.classList.add('popup-showing');
  played.push({ kind: options.kind, duration: options.duration, clear: getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)' });
  // A short delay: the first frame of the movement is in place before the window appears.
  showing = playPopup(target, { ...options, delay: 20 })
    .catch(() => {})
    .finally(() => { showing = null; document.documentElement.classList.remove('popup-showing'); osShadow(true); });
}

/** Before the window closes or hides: the show movement backwards (menus close at once). */
async function exitEffect() {
  if (framed || kind === 'menu' || leaving) return leaving ?? undefined;
  const options = popupOptions(s(), kind);
  if (options.kind === 'none') return undefined;
  osShadow(false);
  document.documentElement.classList.add('popup-showing');
  played.push({ kind: options.kind, duration: Math.round(options.duration * 0.8), clear: true, exit: true });
  leaving = playPopup(root, { ...options, duration: Math.round(options.duration * 0.8), exit: true }).catch(() => {});
  await leaving;
  return undefined;
}

/** A hidden window shown again: whatever the last exit left is cleared and the show effect plays again. */
function reshow() {
  if (framed || kind === 'menu') return;
  leaving = null;
  clearPopupEffect(root);
  document.documentElement.classList.remove('popup-showing');
  showEffect();
}

let shown = false;
function ready() {
  if (shown && kind !== 'menu') return;
  if (!shown && kind !== 'menu') showEffect();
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
  setLanguage(s().language);
  applyTheme(resolveTheme(s().theme, prefersDark(), s().customTheme));
  applyFont(s());
}

function update(patch) {
  // A changed connection makes the last connection test meaningless.
  if (Object.keys(patch).some((key) => key.startsWith('db'))) state.dbResult = null;
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  applyLook();
  render();
  if (kind === 'settings' && Object.keys(patch).some((key) => /^(screen|popup)Transition/.test(key) && key !== 'screenTransitionBack')) requestAnimationFrame(() => playFxPreview());
}

window.addEventListener('error', (event) => action('report-error', { message: String(event.error?.message ?? event.message), detail: String(event.error?.stack ?? ''), context: `popup-${kind}` }));
window.addEventListener('unhandledrejection', (event) => action('report-error', { message: native.errorText(event.reason), detail: String(event.reason?.stack ?? ''), context: `popup-${kind}` }));

// ───────────────────────── frame

let osTitle = '';
function setOsTitle(title) {
  if (!desktop || !title || title === osTitle) return;
  osTitle = title;
  appWindow.setTitle(`${title} — MyAppDesigner v${VERSION}`).catch(() => {});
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

// Tabs scroll inside their strip; "<" ">" at the right end move it (no scroll bar). They show only when
// the tabs do not all fit (the .overflow class, set by updateTabsNav).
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
      print: renderPrint, docprint: renderPrint, menu: renderMenu, theme: renderThemePicker, welcome: renderWelcome, image: renderImage,
      find: renderFind, color: renderPaint, prompt: renderPrompt, palette: renderPalette, libraries: renderLibraries, newfile: renderNewFile,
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
    // Layout sizes, not the box on screen: during the 3D show effect the page is turned and looks smaller.
    const widest = Math.max(...labels.map((label) => Math.ceil(label.offsetWidth)));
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
  // The layout height (offsetHeight): getBoundingClientRect is the turned box while the show effect plays,
  // and a window sized to that cut the popup's content off (the welcome popup on the start page).
  const height = Math.ceil(popup.offsetHeight);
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
  ['screenFx', 'viewSwitch', 'settings.screenFx'],
  ['popupFx', 'layers', 'settings.popupFx'],
  ['canvas', 'frameLayer', 'settings.canvas'],
  ['recent', 'recent', 'settings.recent'],
  ['shortcuts', 'keyboard', 'settings.shortcuts'],
];

function renderSettings() {
  const body = {
    general: settingsGeneral, start: settingsStart, appearance: settingsAppearance, font: settingsFont, background: settingsBackground,
    screenFx: settingsScreenFx, popupFx: settingsPopupFx,
    canvas: settingsCanvas, recent: settingsRecent, shortcuts: settingsShortcuts,
  }[state.tab]?.() ?? '';
  // A preview still playing survives the redraw (a setting saved here comes back as a storage change).
  const playing = root.querySelector('.transition-preview[data-playing]');
  root.innerHTML = frame({
    glyph: 'gear', title: t('settings.title'), tabs: tabsHtml(SETTINGS_TABS.map(([id, glyph, key]) => [id, glyph, t(key)]), state.tab),
    body: `<div class="settings-page settings-${state.tab}">${body}</div>`,
    foot: `${button('reset-settings', t('settings.reset'), 'refresh')}<span class="grow"></span>${button('close', t('common.done'), 'check', 'primary')}`,
  });
  const fresh = root.querySelector('.transition-preview');
  if (playing && fresh && playing.className === fresh.className) fresh.replaceWith(playing);
  if (state.tab === 'font' && !state.fonts && !state.fontError) loadFonts();
  if (state.tab === 'recent') checkRecent();
  ready();
}

// ───────────────────────── settings › screen change, popups (3D transitions, ui/transition.js)

/** The kinds as a grid of buttons with their icons; `key` is the setting they set. */
function fxKinds(key, current) {
  return `<div class="fx-kinds" role="radiogroup" aria-label="${escapeHtml(t('fx.kind'))}">${TRANSITION_KINDS.map((k) => `
    <button class="fx-kind ${current === k ? 'active' : ''}" role="radio" aria-checked="${current === k}" data-setting="${key}" data-value="${k}" title="${escapeHtml(`${t(`fx.kind.${k}`)} — ${t(`fx.tip.${k}`)}`)}">${icon(TRANSITION_ICONS[k])}<span>${escapeHtml(t(`fx.kind.${k}`))}</span></button>`).join('')}</div>`;
}

/** Speed, ease and depth of one group (prefix 'screenTransition' or 'popupTransition'). */
function fxControls(prefix, speeds, range) {
  const ms = s()[`${prefix}Ms`];
  return [
    row('speed', t('fx.speed'), segmented(`${prefix}Ms`, speeds.map(([id, value]) => [value, t(`fx.speed.${id}`)]), ms), t('fx.speed')),
    row('clock', t('fx.duration'), numberField(`${prefix}Ms`, ms, range.min, range.max, 50, 'ms', t('fx.duration'))),
    row('routeCurved', t('fx.ease'), select('data-select', `${prefix}Ease`, TRANSITION_EASES.map((e) => [e, t(`fx.ease.${e}`), 'routeCurved']), s()[`${prefix}Ease`], t('fx.ease'))),
    row('eye', t('fx.depth'), segmented(`${prefix}Depth`, TRANSITION_DEPTHS.map((d) => [d, t(`fx.depth.${d}`)]), s()[`${prefix}Depth`])),
  ].join('');
}

/** The preview box with its play button. */
function fxPreview(mode) {
  const labels = mode === 'popup' ? { start: escapeHtml(t('fx.previewMain')), main: escapeHtml(t('fx.previewPopup')) } : { start: escapeHtml(t('fx.previewStart')), main: escapeHtml(t('fx.previewMain')) };
  return `<div class="fx-side">${previewHtml(labels, mode)}${button('fx-play', t('fx.play'), 'play', 'small', mode)}</div>`;
}

function settingsScreenFx() {
  return `<p class="fx-hint muted">${escapeHtml(t('fx.screenHint'))}</p>
    <div class="fx-top">${fxKinds('screenTransition', s().screenTransition)}${fxPreview('screen')}</div>
    ${fxControls('screenTransition', SCREEN_SPEEDS, SCREEN_MS)}
    ${row('home', t('fx.back'), `<label class="switch-wrap" title="${escapeHtml(t('fx.backTip'))}"><input type="checkbox" data-toggle="screenTransitionBack" ${s().screenTransitionBack ? 'checked' : ''} aria-label="${escapeHtml(t('fx.backTip'))}" /><span class="switch" aria-hidden="true"></span></label><span class="muted fx-back-tip">${escapeHtml(t('fx.backTip'))}</span>`, t('fx.backTip'), 'full')}`;
}

/** The popups listed in Settings › Popups, each with its own kind (the menus included). */
// Menus have no show effect (they open at once), so Settings › Popups does not list them.
// The popup windows and the player window (playerwin.js) each may have their own effect.
const FX_POPUPS = [...Object.keys(POPUPS).filter((name) => name !== 'menu'), 'player'];

function settingsPopupFx() {
  const own = s().popupTransitionKinds ?? {};
  const all = t(`fx.kind.${s().popupTransition}`);
  const options = [[POPUP_DEFAULT, t('fx.sameAsAll'), 'layers'], ...TRANSITION_KINDS.map((k) => [k, t(`fx.kind.${k}`), TRANSITION_ICONS[k]])];
  const rows = FX_POPUPS.map((name) => `<label class="fx-popup" title="${escapeHtml(t(`fx.popup.${name}`))}"><span class="fx-popup-name">${escapeHtml(t(`fx.popup.${name}`))}</span>${select('data-popup-fx', name, options, own[name] ?? POPUP_DEFAULT, t(`fx.popup.${name}`), 'data-icon="layers"')}</label>`).join('');
  const changed = Object.keys(own).length;
  return `<p class="fx-hint muted">${escapeHtml(t('fx.popupHint'))}</p>
    <div class="fx-top">${fxKinds('popupTransition', s().popupTransition)}${fxPreview('popup')}</div>
    ${fxControls('popupTransition', POPUP_SPEEDS, POPUP_MS)}
    <h3 class="section-title fx-each">${icon('layers')}<span>${escapeHtml(t('fx.perPopup', { name: all }))}</span><span class="grow"></span>${button('fx-reset-popups', t('fx.resetPopups', { count: changed }), 'refresh', 'small', '', changed ? '' : 'disabled')}</h3>
    <div class="fx-popups">${rows}</div>`;
}

/** Plays the preview of the tab on show (after a change, or the play button); `popupKind` previews that popup's own kind. */
function playFxPreview(mode = state.tab === 'popupFx' ? 'popup' : 'screen', popupKind = '') {
  const box = root.querySelector('.transition-preview');
  if (!box) return;
  const options = mode === 'popup' ? popupOptions(s(), popupKind) : screenOptions(s());
  // The popup preview at a pace that can be seen in a small box (the real one is often quicker).
  playPreview(box, mode === 'popup' ? { ...options, duration: Math.max(options.duration, 450) } : options, mode).catch(() => {});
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
    toggle('showWelcome', t('settings.showWelcome'), 'bulb'),
    toggle('startShowRecent', t('settings.startShowRecent'), 'recent'),
    row('list', t('settings.startRecentCount'), numberField('startRecentCount', s().startRecentCount, 1, 10, 1, '', t('settings.startRecentCount'))),
    toggle('startShowFolders', t('settings.startShowFolders'), 'recentFolder'),
    toggle('startShowSamples', t('settings.startShowSamples'), 'samples'),
    toggle('startShowTransition', t('settings.startShowTransition'), 'viewSwitch'),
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
let colorDone = false;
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
    row('speed', t('settings.animationSpeed'), numberField('motionSpeed', s().motionSpeed, MOTION_SPEED.min, MOTION_SPEED.max, 5, '%', t('settings.animationSpeed'))),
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

// ───────────────────────── plans stored in the database (File › Open from database)

function recentRows(list, { compact = false, folders = false, start = 0 } = {}) {
  if (!list.length) return `<div class="row empty">${icon('info')}<span>${escapeHtml(t(folders ? 'recent.noFolders' : 'recent.empty'))}</span></div>`;
  return list.map((item, index) => {
    const missing = state.exists[item.path] === false;
    const name = item.path.split(/[\\/]/).pop() || item.path;
    return `<div class="row recent-row ${missing ? 'missing' : ''}" data-path="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}">
      <span class="row-label"><b class="recent-index">${start + index + 1}</b>${icon(folders ? 'folder' : 'designFile')}<span class="recent-name">${escapeHtml(name)}</span></span>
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

async function checkRecent() {
  const list = [...loadRecent(globalThis.localStorage), ...loadRecentDirs(globalThis.localStorage)].filter((item) => !item.web && !(item.path in state.exists));
  if (!list.length || !desktop) return;
  const exists = await native.pathsExist(list.map((item) => item.path)).catch(() => list.map(() => true));
  list.forEach((item, index) => { state.exists[item.path] = exists[index]; });
  render();
}

export const SHORTCUT_LIST = [
  // Tools
  ['V', 'tool.move'], ['K', 'tool.scale'], ['F', 'tool.frame'], ['Shift+S', 'tool.section'], ['S', 'tool.slice'], ['R', 'tool.rect'], ['L', 'tool.line'], ['Shift+L', 'tool.arrow'],
  ['O', 'tool.ellipse'], ['P', 'tool.pen'], ['Shift+P', 'tool.pencil'], ['T', 'tool.text'], ['H', 'tool.hand'], ['C', 'tool.comment'], ['D', 'tool.screen'], ['N', 'tool.sticky'], ['B', 'tool.brush'], ['I', 'tool.eyedropper'], ['M', 'tool.measure'], ['E', 'tool.eraser'], ['shortcut.toolTwice', 'shortcut.keepTool'],
  // Canvas
  ['shortcut.space', 'shortcut.pan'], ['shortcut.wheel', 'shortcut.scroll'], ['shortcut.ctrlWheel', 'action.zoomIn'],
  ['Ctrl+=', 'action.zoomIn'], ['Ctrl+-', 'action.zoomOut'], ['Shift+0', 'action.zoomReset'], ['Shift+1', 'action.zoomFit'], ['Shift+2', 'action.zoomSelection'],
  ['PageUp', 'action.prevPage'], ['PageDown', 'action.nextPage'], ['Shift+G', 'action.grid'], ['Shift+R', 'action.rulers'], ['Shift+B', 'action.scaleBar'], ['Ctrl+Shift+4', 'action.layoutGrids'], ["Ctrl+'", 'action.pixelGrid'],
  ['Ctrl+Shift+3', 'action.outlineMode'], ['Shift+C', 'action.showComments'],
  // Selection and editing
  ['shortcut.doubleClick', 'shortcut.enterGroup'], ['shortcut.arrows', 'shortcut.nudge'], ['shortcut.shiftDrag', 'shortcut.constrain'], ['shortcut.altDrag', 'shortcut.copyDrag'],
  ['shortcut.ctrlDrag', 'shortcut.noSnap'], ['shortcut.digits', 'shortcut.opacity'],
  ['Enter', 'action.selectChildren'], ['Shift+Enter', 'action.selectParent'], ['Esc', 'action.selectNone'], ['Ctrl+A', 'action.selectAll'], ['Ctrl+Alt+A', 'action.selectMatching'],
  ['Ctrl+Z', 'action.undo'], ['Ctrl+Shift+Z', 'action.redo'], ['Ctrl+Y', 'action.redo'], ['Ctrl+X', 'action.cut'], ['Ctrl+C', 'action.copy'], ['Ctrl+V', 'action.paste'], ['Ctrl+D', 'action.duplicate'],
  ['Delete', 'action.delete'], ['Ctrl+R', 'action.rename'], ['Ctrl+Shift+C', 'action.copyAsPng'], ['Ctrl+Alt+C', 'action.copyProperties'], ['Ctrl+Alt+V', 'action.pasteProperties'],
  ['Ctrl+F', 'action.find'],
  // Objects
  ['Ctrl+G', 'action.group'], ['Ctrl+Shift+G', 'action.ungroup'], ['Ctrl+Alt+G', 'action.frameSelection'], ['Shift+A', 'action.autoLayout'], ['Alt+Shift+A', 'action.removeAutoLayout'],
  ['Ctrl+Alt+K', 'action.createComponent'], ['Ctrl+Alt+B', 'action.detachInstance'], ['Ctrl+Alt+M', 'action.mask'], ['Ctrl+E', 'action.flatten'], ['Ctrl+Shift+O', 'action.outlineStroke'],
  ['Shift+H', 'action.flipH'], ['Shift+V', 'action.flipV'], ['Ctrl+Shift+L', 'action.lock'], ['Ctrl+Shift+H', 'action.hide'], ['Ctrl+Shift+]', 'action.bringFront'],
  ['Ctrl+]', 'action.bringForward'], ['Ctrl+[', 'action.sendBackward'], ['Ctrl+Shift+[', 'action.sendBack'], ['Alt+A', 'action.alignLeft'], ['Alt+H', 'action.alignCenter'],
  ['Alt+D', 'action.alignRight'], ['Alt+W', 'action.alignTop'], ['Alt+V', 'action.alignMiddle'], ['Alt+S', 'action.alignBottom'], ['Alt+Shift+H', 'action.distributeH'],
  ['Alt+Shift+V', 'action.distributeV'], ['Ctrl+Alt+Shift+T', 'action.tidyUp'],
  // Text
  ['Ctrl+B', 'action.bold'], ['Ctrl+I', 'action.italic'], ['Ctrl+U', 'action.underline'], ['Ctrl+Shift+X', 'action.strikethrough'], ['Ctrl+Alt+L', 'action.textLeft'],
  ['Ctrl+Alt+T', 'action.textCenter'], ['Ctrl+Alt+R', 'action.textRight'], ['Ctrl+Alt+J', 'action.textJustify'], ['Ctrl+Shift+>', 'action.fontUp'], ['Ctrl+Shift+<', 'action.fontDown'],
  ['Ctrl+Shift+8', 'action.bulletList'], ['Ctrl+Shift+7', 'action.numberList'],
  // Files, panels and help
  ['Ctrl+Tab', 'tabs.next'],
  ['Ctrl+N', 'action.new'], ['Ctrl+O', 'action.open'], ['Ctrl+S', 'action.save'], ['Ctrl+Shift+S', 'action.saveAs'], ['Ctrl+Alt+S', 'action.saveAll'],
  ['Ctrl+Shift+K', 'action.importImages'], ['Ctrl+Shift+E', 'action.exportImage'], ['Ctrl+P', 'action.print'], ['Ctrl+W', 'action.closeTab'], ['Ctrl+Alt+Enter', 'action.play'],
  ['Ctrl+\\', 'action.leftPanel'], ['Ctrl+Shift+\\', 'action.rightPanel'], ['Ctrl+J', 'action.bottomPanel'], ['Alt+1', 'action.layersTab'], ['Alt+2', 'action.insertTab'],
  ['Alt+8', 'action.designTab'], ['Alt+9', 'action.prototypeTab'], ['Alt+0', 'action.inspectTab'], ['Ctrl+Alt+H', 'action.startPage'], ['Ctrl+Alt+Shift+L', 'action.language'],
  ['Ctrl+Shift+B', 'action.shuffleBackground'], ['Ctrl+,', 'action.settings'], ['Ctrl+Shift+?', 'action.shortcuts'], ['F11', 'action.tutorial'], ['F1', 'action.about'],
  ['Alt+F4', 'action.exit'],
];

function settingsShortcuts() {
  const [list, pager] = paged('shortcuts', SHORTCUT_LIST, 36);
  return `<div class="shortcut-grid">${list.map(([key, label]) => `<div class="shortcut-row" title="${escapeHtml(t(label))}"><kbd>${escapeHtml(key.startsWith('shortcut.') ? t(key) : key)}</kbd><span>${escapeHtml(t(label).replace(/…$/, ''))}</span></div>`).join('')}</div>${pager ? `<div class="row">${pager}</div>` : ''}`;
}

// ───────────────────────── about

async function renderAbout() {
  if (!state.info) state.info = await native.appInfo().catch((error) => ({ name: 'MyAppDesigner', version: VERSION, error: native.errorText(error) }));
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
      ${shownItems.length ? `<ul class="confirm-items">${shownItems.map((item) => `<li title="${escapeHtml(item)}">${icon('designFile')}<span>${escapeHtml(item || '—')}</span></li>`).join('')}${items.length > shownItems.length ? `<li>… +${items.length - shownItems.length}</li>` : ''}</ul>` : ''}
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
      <div class="about-top"><img class="about-icon small" src="${appIcon}" alt="" /><div><div class="about-name">MyAppDesigner <span class="about-version">v${escapeHtml(VERSION)}</span></div><p class="about-description">${escapeHtml(t('welcome.text'))}</p></div></div>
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

/** A shape picture the app drew for a row (render/preview.js): only an <svg> of its own, never other markup. */
const menuPicture = (item) => (typeof item.preview === 'string' && /^<svg [^>]*class="shape-preview"/.test(item.preview) && !/<script|\son\w+=/i.test(item.preview) ? item.preview : '');

function menuItemHtml(item, index) {
  return `<button class="menu-item ${item.danger ? 'danger' : ''} ${item.submenu ? 'has-sub' : ''}" role="menuitem" data-index="${index}" data-id="${escapeHtml(item.id)}" ${item.submenu ? 'aria-haspopup="menu" aria-expanded="false"' : ''} ${item.disabled ? 'disabled aria-disabled="true"' : ''} title="${escapeHtml(item.label)}">
        <span class="menu-icon ${menuPicture(item) ? 'menu-preview' : ''}">${Array.isArray(item.swatch) ? `<span class="theme-swatch">${item.swatch.map((color) => `<i style="background:${escapeHtml(color)}"></i>`).join('')}</span>` : menuPicture(item) || icon(item.icon)}</span>
        <span class="menu-label">${escapeHtml(item.label)}</span>
        <span class="menu-key">${escapeHtml(item.shortcut ?? '')}</span>
        <span class="menu-check">${item.submenu ? icon('chevronRight') : item.checked ? icon('check') : ''}</span>
      </button>`;
}

/** Adds a panel (hidden until placed) and measures it. */
function addMenuPanel(items, level, label) {
  root.querySelector('.menu-stack').insertAdjacentHTML('beforeend', menuPanelHtml(items, level, label));
  const el = root.querySelector(`.popup-menu[data-level="${level}"]`);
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
  showEffect(main.el);
  menuOpen = true;
  menuPointer = null;
  menuHoverRow = undefined;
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
// Only a pointer that really moves counts: a menu that opens under a resting pointer gets pointer
// events without any movement, and must not open the group under it by itself. The first event after
// the menu opens only notes where the pointer is; after that a row counts when the pointer reaches it.
let menuPointer = null;
let menuHoverRow;
root.addEventListener('pointermove', (event) => {
  if (kind !== 'menu' || !menuOpen) return;
  const moved = Boolean(menuPointer) && (menuPointer.x !== event.screenX || menuPointer.y !== event.screenY);
  menuPointer = { x: event.screenX, y: event.screenY };
  if (!moved) return;
  const row = event.target.closest('.menu-item') ?? event.target.closest('.popup-menu');
  if (row === menuHoverRow) return;
  menuHoverRow = row;
  hoverMenuRow(event);
});
function hoverMenuRow(event) {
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
}

// A click on the empty space around the panels closes the menu, as a click outside it does.
root.addEventListener('pointerdown', (event) => {
  if (kind === 'menu' && menuOpen && !event.target.closest('.popup-menu')) chooseMenu(null);
});


// ───────────────────────── print preview

/** The print window of a design ('print') or of a help document ('docprint', opened by its window). */
const isPrint = kind === 'print' || kind === 'docprint';
const isDocPrint = kind === 'docprint';
/** Paper settings of documents are kept apart from those of designs (portrait by default). */
const DOC_PRINT_KEY = 'myappdesigner.print.document';

/** The drawings to print come from the main window by message (pictures make them too big for the parameters). */
function printItems() {
  if (isDocPrint) return [];
  if (!state.printItems) { state.printItems = []; if (!state.printAsked) { state.printAsked = true; action('print-request'); } }
  return state.printItems;
}

function printSetup() {
  if (!state.print) {
    let saved = {};
    if (isDocPrint) { try { saved = JSON.parse(globalThis.localStorage?.getItem(DOC_PRINT_KEY) ?? '{}') ?? {}; } catch { saved = {}; } }
    state.print = isDocPrint ? { ...defaultPrintOptions(), orientation: 'portrait', fit: 'actual', ...saved, range: 'all' } : { ...defaultPrintOptions(), ...(P().setup ?? {}), range: 'all' };
  }
  return state.print;
}

function printLayout() {
  if (isDocPrint) return docLayout();
  return renderPrintSheets(printItems(), printSetup(), { title: P().title ?? '', currentPageId: P().currentPageId, language: L(), t });
}

// A help document: fetched once, laid out in a hidden column as wide as the paper's printable area,
// then split between its blocks into sheets (print/docprint.js).
async function loadPrintDocument() {
  const url = P().doc?.url;
  if (!url || (state.docSource?.url === url && !state.docSource.error)) return;
  state.docSource = { url, loading: true };
  try {
    const html = await (await fetch(url)).text();
    const parts = documentParts(html, new URL(url, location.href).href);
    let measure = document.querySelector('#doc-measure');
    if (!measure) {
      measure = document.createElement('div');
      measure.id = 'doc-measure';
      measure.setAttribute('aria-hidden', 'true');
      measure.style.cssText = 'position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;';
      document.body.append(measure);
    }
    measure.innerHTML = `<style>${parts.css}</style><div class="${DOC_SCOPE}"><main>${parts.content}</main></div>`;
    // Pictures change the heights: wait for them (a picture that does not load counts as loaded).
    await Promise.all([...measure.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; setTimeout(resolve, 8000); }))));
    await document.fonts?.ready;
    state.docSource = { url, css: parts.css, title: P().doc?.title || parts.title, measure };
  } catch (error) {
    state.docSource = { url, error: native.errorText?.(error) ?? String(error) };
  }
  if (kind === 'docprint') render();
}

function docLayout() {
  const options = printSetup();
  const g = sheetGeometry(options);
  const src = state.docSource;
  if (!src?.measure || src.url !== P().doc?.url) {
    if (!src || (src.url !== P().doc?.url)) loadPrintDocument();
    return { pages: [], count: 0, total: 0, paper: g.paper };
  }
  const zoom = options.fit === 'percent' ? Math.max(0.1, (Number(options.scale) || 100) / 100) : 1;
  const width = g.area.w / zoom;
  const height = g.area.h / zoom;
  const box = src.measure.querySelector(`.${DOC_SCOPE}`);
  box.style.width = `${width}px`;
  box.style.setProperty('--doc-sheet-height', `${Math.floor(height - 8)}px`);
  const main = box.querySelector('main');
  const children = [...main.children];
  const base = main.getBoundingClientRect().top;
  const blocks = children.map((el, i) => {
    const r = el.getBoundingClientRect();
    const next = children[i + 1]?.getBoundingClientRect().top;
    return { top: r.top - base, bottom: Math.max(r.bottom, next ?? r.bottom) - base };
  });
  const ranges = splitBlocks(blocks, height, (i) => /^H[1-4]$/.test(children[i].tagName));
  const sheets = ranges.map(([a, b]) => children.slice(a, b + 1).map((el) => el.outerHTML).join(''));
  return renderDocSheets(sheets, options, { css: src.css, width, zoom, title: src.title, language: L(), t });
}

function renderPrint() {
  const options = printSetup();
  const p = P();
  const layout = printLayout();
  state.page = Math.max(0, Math.min(state.page, layout.pages.length - 1));
  const page = layout.pages[state.page];
  const sel = (key, values, label) => select('data-print', key, values, options[key], label);
  const check = (key, label, glyph) => row(glyph, label, `<label class="switch-wrap" title="${escapeHtml(label)}"><input type="checkbox" data-print-toggle="${key}" ${options[key] ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
  const count = isDocPrint ? layout.total ?? layout.count : printItems().length;
  // The printers are asked for once; until then, and without any, the system dialog prints.
  if (!state.printers) {
    state.printers = { printers: [], defaultPrinter: '' };
    native.listPrinters().then((list) => { state.printers = list; if (list.printers.length) render(); }).catch(() => {});
  }
  const { printers, defaultPrinter } = state.printers;
  const section = (glyph, title, rows) => `<section class="print-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${rows.join('')}</section>`;
  root.innerHTML = frame({
    glyph: 'print', title: t('print.title'),
    body: `<div class="print-view">
      <div class="print-options">
        <div class="print-column">
        ${section('print', t('print.printer'), [
          printers.length ? row('print', t('print.printer'), select('data-print', 'printer', [['', t('print.defaultPrinter', { name: defaultPrinter || '-' }), 'print'], ...printers.map((name) => [name, name, 'print'])], printers.includes(options.printer) ? options.printer : '', t('print.printer'))) : row('info', '', `<span class="muted">${escapeHtml(t('print.systemDialog'))}</span>`),
          printers.length ? row('duplicate', t('print.copies'), numberField('print:copies', options.copies, 1, 99, 1, '', t('print.copies'))) : '',
        ])}
        ${section('list', t('print.tabRange'), [
          ...RANGES.filter((range) => !isDocPrint || range !== 'current').map((range) => `<label class="row radio-row" title="${escapeHtml(t(`print.range.${range}`))}"><input type="radio" name="range" data-print-range="${range}" ${options.range === range ? 'checked' : ''} /><span>${icon({ all: 'selectAll', current: 'eye', custom: 'filter' }[range])}${escapeHtml(t(`print.range.${range}`))}</span></label>`),
          row('list', t(isDocPrint ? 'print.docPages' : 'print.pages'), `${numberField('print:from', Math.min(options.from, count), 1, Math.max(1, count), 1, '', t('print.from'))}<span>–</span>${numberField('print:to', Math.min(options.to, count), 1, Math.max(1, count), 1, '', t('print.to'))}`),
          row('info', t('print.summary'), `<span class="muted">${escapeHtml(t(isDocPrint ? 'print.docSummary' : 'print.summaryText', { pages: count, sheets: layout.count }))}</span>`),
        ])}
        ${section('notes', t('print.tabHeader'), [
          check('header', t('print.header'), 'notes'),
          row('edit', t('print.headerText'), `<input type="text" data-print-text="headerText" value="${escapeHtml(options.headerText)}" placeholder="${escapeHtml(p.title ?? '')}" title="${escapeHtml(t('print.headerText'))}" />`),
          check('footer', t('print.footer'), 'pageSetup'),
          row('edit', t('print.footerText'), `<input type="text" data-print-text="footerText" value="${escapeHtml(options.footerText)}" placeholder="MyAppDesigner" title="${escapeHtml(t('print.footerText'))}" />`),
        ])}
        </div>
        <div class="print-column">
        ${section('pageSetup', t('print.tabPage'), [
          row('file', t('print.paper'), sel('paper', Object.keys(PAPERS).map((paper) => [paper, paper]), t('print.paper'))),
          row('pageSetup', t('print.orientation'), segmented('orientation', [['portrait', t('print.portrait')], ['landscape', t('print.landscape')]], options.orientation, 'data-print-segment')),
          row('fitPage', t('print.margin'), sel('margin', Object.keys(MARGINS).map((margin) => [margin, t(`print.margin.${margin}`)]), t('print.margin'))),
          row('zoomIn', t('print.fit'), segmented('fit', FITS.map((f) => [f, t(`print.fit.${f}`)]), options.fit, 'data-print-segment')),
          row('zoomIn', t('print.scale'), numberField('print:scale', options.scale, 10, 400, 10, '%', t('print.scale')), t('print.scale'), options.fit === 'percent' ? '' : 'disabled-row'),
          check('center', t('print.center'), 'alignCenter'),
          check('background', t('print.background'), 'fillColor'),
        ])}
        </div>
      </div>
      <div class="print-preview" id="print-preview">
        ${page ? `<div class="preview-stage">${page.svg}</div>` : `<div class="preview-empty">${icon('info')}<span>${escapeHtml(isDocPrint && state.docSource?.loading ? t('print.loadingDoc') : isDocPrint && state.docSource?.error ? t('print.docError', { message: state.docSource.error }) : t('print.empty'))}</span></div>`}
      </div>
    </div>
    <div class="print-sheet" aria-hidden="true">${layout.pages.map((item) => `<div class="print-page">${item.svg}</div>`).join('')}</div>`,
    foot: `<button class="icon-button" data-action="page" data-value="-1" title="${escapeHtml(t('print.prev'))}" aria-label="${escapeHtml(t('print.prev'))}" ${state.page <= 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button>
      <span class="page-number" id="page-number">${escapeHtml(t('print.page', { n: state.page + 1, total: layout.count }))}</span>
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
  fitPreview();
  ready();
}

function fitPreview() {
  const area = root.querySelector('#print-preview');
  const stage = area?.querySelector('.preview-stage');
  const svg = stage?.querySelector('svg');
  if (!svg) return;
  const box = area.getBoundingClientRect();
  const w = Number(svg.getAttribute('width'));
  const h = Number(svg.getAttribute('height'));
  const scale = Math.min((box.width - 24) / w, (box.height - 24) / h);
  stage.style.transform = `scale(${scale})`;
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  stage.style.left = `${(box.width - w * scale) / 2}px`;
  stage.style.top = `${(box.height - h * scale) / 2}px`;
}

function changePrint(patch) {
  state.print = { ...printSetup(), ...patch };
  const { range, from, to, ...setup } = state.print;
  void range; void from; void to;
  try { globalThis.localStorage?.setItem(isDocPrint ? DOC_PRINT_KEY : PRINT_KEY, JSON.stringify(setup)); } catch { /* ignore */ }
  render();
}

async function doPrint() {
  try {
    const layout = printLayout();
    const options = printSetup();
    const job = { printer: state.printers?.printers.includes(options.printer) ? options.printer : '', copies: options.copies ?? 1, widthMm: layout.paper.width, heightMm: layout.paper.height };
    if (window.__myappdesignerPrintHook) window.__myappdesignerPrintHook(layout, job);
    else if (state.printers?.printers.length) await native.printDirect(job);
    else await native.printWindow();
    action('printed');
  } catch (error) {
    action('report-error', { titleKey: 'error.print', message: native.errorText(error), context: 'print' });
  }
}

// ───────────────────────── export as image

function renderImage() {
  const p = P();
  const areas = p.areas ?? ['content', 'page'];
  if (!state.draft) state.draft = { format: 'png', transparent: true, area: 'content', scale: 2, quality: 92, ...(p.last ?? {}) };
  const d = state.draft;
  if (!areas.includes(d.area)) d.area = 'content';
  const format = imageFormat(d.format);
  const transparent = format.alpha && d.transparent;
  const drawing = p.sizes?.[d.area] ?? { width: 0, height: 0 };
  const size = format.encoder === 'svg' ? { width: Math.round(drawing.width), height: Math.round(drawing.height) } : rasterSize(drawing.width, drawing.height, Number(d.scale));
  const hint = !format.alpha ? t('image.noAlpha', { format: format.label }) : format.encoder === 'svg' ? t('image.vectorHint') : t('image.alphaHint');
  root.innerHTML = frame({
    glyph: 'exportImage', title: t('image.title'),
    body: `<div class="editor">
      ${row('imageFormat', t('image.format'), segmented('format', IMAGE_FORMATS.map((f) => [f.id, f.label]), d.format, 'data-draft-segment'))}
      ${row('palette', t('image.background'), segmented('transparent', [['true', t('image.transparent'), 'transparentBg'], ['false', t('image.white'), 'whiteBg']], String(transparent), 'data-draft-segment'), t('image.background'), format.alpha ? '' : 'disabled-row')}
      ${row('viewDrawing', t('image.area'), segmented('area', areas.map((a) => [a, t(`image.area.${a}`)]), d.area, 'data-draft-segment'))}
      ${row('zoomIn', t('image.scale'), segmented('scale', IMAGE_SCALES.map((n) => [String(n), `${n}×`]), String(d.scale), 'data-draft-segment'), t('image.scale'), format.encoder === 'svg' ? 'disabled-row' : '')}
      ${row('quality', t('image.quality'), numberField('draft:quality', d.quality, 40, 100, 4, '%', t('image.quality')), t('image.quality'), format.quality ? '' : 'disabled-row')}
      ${row('ruler', t('image.size'), `<span class="image-size" data-image-size>${size.width} × ${size.height} px</span>`)}
      ${row('info', '', `<span class="muted">${escapeHtml(hint)}</span>`)}
    </div>`,
    foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('image-apply', t('image.export'), 'exportImage', 'primary')}`,
  });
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

// ───────────────────────── the user's palette: a name and its colours (from a picker, typed, or the selection's)

function paletteDraft() {
  if (!state.draft) {
    const p = P().palette;
    state.draft = { id: p?.id ?? null, name: p?.name ?? '', colors: [...(p?.colors ?? [])] };
    if (!p && !state.draft.colors.length) state.draft.colors = (P().selection ?? []).slice(0, MAX_COLORS);
  }
  return state.draft;
}

function renderPalette() {
  const p = P();
  const d = paletteDraft();
  const full = d.colors.length >= MAX_COLORS;
  const colors = d.colors.map((c, i) => `<span class="palette-color" data-palette-index="${i}">
      <input type="color" data-palette-pick="${i}" value="${escapeHtml(c.toLowerCase())}" aria-label="${escapeHtml(t('palette.color', { n: i + 1 }))}" title="${escapeHtml(t('palette.color', { n: i + 1 }))}" />
      <input type="text" class="palette-hex" data-palette-hex="${i}" value="${escapeHtml(c)}" maxlength="7" spellcheck="false" aria-label="HEX" />
      <button class="icon-button" data-action="palette-remove" data-value="${i}" title="${escapeHtml(t('palette.removeColor'))}">${icon('close')}</button></span>`).join('');
  const selection = (p.selection ?? []).filter((c) => !d.colors.includes(c));
  root.innerHTML = frame({
    glyph: 'paletteMine', title: t(p.palette ? 'palette.edit' : 'palette.new'),
    body: `<div class="editor palette-editor">
      ${row('edit', t('palette.name'), `<input type="text" data-draft="name" value="${escapeHtml(d.name)}" maxlength="40" placeholder="${escapeHtml(t('palette.namePlaceholder'))}" />`)}
      <div class="palette-strip" aria-hidden="true">${d.colors.map((c) => `<i style="background:${escapeHtml(c)}"></i>`).join('') || `<span class="muted">${escapeHtml(t('palette.empty'))}</span>`}</div>
      <div class="palette-colors">${colors}
        <button class="button small" data-action="palette-add" ${full ? 'disabled' : ''} title="${escapeHtml(t('palette.addColor'))}">${icon('plus')}<span>${escapeHtml(t('palette.addColor'))}</span></button></div>
      ${selection.length ? `<div class="palette-selection"><small class="muted">${icon('paletteFromSelection', 'icon tiny')}<span>${escapeHtml(t('palette.fromSelection'))}</span></small>
        <div class="palette-swatches">${selection.map((c) => `<button class="swatch" data-action="palette-take" data-value="${escapeHtml(c)}" style="--swatch:${escapeHtml(c)}" title="${escapeHtml(c)}" ${full ? 'disabled' : ''}></button>`).join('')}
          <button class="small-button" data-action="palette-take-all" ${full ? 'disabled' : ''}>${icon('paletteFromSelection')}<span>${escapeHtml(t('palette.takeAll'))}</span></button></div></div>` : ''}
      <small class="muted">${escapeHtml(t('palette.limit', { n: MAX_COLORS }))}</small>
    </div>`,
    foot: `${p.palette ? button('palette-delete', t('palette.delete'), 'trash', 'danger') : ''}<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('palette-save', t('palette.save'), 'check', 'primary', '', d.colors.length ? '' : 'disabled')}`,
  });
  fitHeight();
  if (!p.palette) root.querySelector('[data-draft="name"]')?.focus();
  ready();
}

function paletteAction(name, value) {
  const d = paletteDraft();
  switch (name) {
    case 'palette-add': if (d.colors.length < MAX_COLORS) d.colors.push(d.colors.at(-1) ?? '#2F6BFF'); return render();
    case 'palette-remove': d.colors.splice(Number(value), 1); return render();
    case 'palette-take': if (d.colors.length < MAX_COLORS && !d.colors.includes(value)) d.colors.push(value); return render();
    case 'palette-take-all': for (const c of P().selection ?? []) if (d.colors.length < MAX_COLORS && !d.colors.includes(c)) d.colors.push(c); return render();
    case 'palette-save': return d.colors.length ? close({ palette: { id: d.id, name: d.name.trim(), colors: d.colors } }) : undefined;
    case 'palette-delete': return close({ remove: d.id });
    default: return undefined;
  }
}

if (kind === 'palette') {
  root.addEventListener('input', (event) => {
    const i = event.target.dataset.palettePick;
    if (i === undefined || !state.draft) return;
    const c = paletteColor(event.target.value);
    if (!c) return;
    state.draft.colors[Number(i)] = c;
    const hex = root.querySelector(`[data-palette-hex="${i}"]`);
    if (hex) hex.value = c;
    const strip = root.querySelectorAll('.palette-strip i')[Number(i)];
    if (strip) strip.style.background = c;
  });
  root.addEventListener('change', (event) => {
    const i = event.target.dataset.paletteHex ?? event.target.dataset.palettePick;
    if (i === undefined || !state.draft) return;
    const c = paletteColor(event.target.value);
    if (c) state.draft.colors[Number(i)] = c;
    render();
  });
}

// ───────────────────────── settings › canvas

function settingsCanvas() {
  return [
    toggle('showGrid', t('action.grid'), 'dotGrid'),
    row('grid', t('settings.gridSize'), segmented('gridSize', [4, 8, 10, 16, 20, 32].map((n) => [String(n), `${n}px`]), String(s().gridSize))),
    row('opacity', t('settings.gridStrength'), segmented('gridStrength', [20, 40, 60, 80, 100].map((n) => [String(n), `${n}%`]), String(s().gridStrength))),
    toggle('snapToGrid', t('action.snapGrid'), 'snapGrid'),
    toggle('showRulers', t('action.rulers'), 'rulers'),
    toggle('showScaleBar', t('action.scaleBar'), 'scaleBar'),
    toggle('showLayoutGrids', t('action.layoutGrids'), 'layoutGrid'),
    toggle('pixelGrid', t('action.pixelGrid'), 'grid'),
    toggle('snapToPixel', t('action.snapToPixel'), 'snap'),
    toggle('snapToObjects', t('action.snapToObjects'), 'smartGuides'),
    toggle('outlineMode', t('action.outlineMode'), 'outlineView'),
    toggle('showFrameLabels', t('settings.frameLabels'), 'frameLayer'),
    toggle('showComments', t('action.showComments'), 'comment'),
    toggle('reparentOnDrop', t('settings.reparentOnDrop'), 'frameLayer'),
    toggle('deepSelect', t('settings.deepSelect'), 'select'),
    row('move', t('settings.nudge'), segmented('nudge', NUDGES.map((n) => [String(n), `${n}px`]), String(s().nudge))),
    row('move', t('settings.bigNudge'), segmented('bigNudge', BIG_NUDGES.map((n) => [String(n), `${n}px`]), String(s().bigNudge))),
    row('code', t('settings.codeLanguage'), segmented('codeLanguage', CODE_LANGUAGE_IDS.map((id) => [id, t(`code.${id}`)]), s().codeLanguage)),
    row('user', t('settings.authorName'), `<input type="text" data-setting-text="authorName" value="${escapeHtml(s().authorName)}" placeholder="${escapeHtml(t('settings.authorHint'))}" maxlength="60" />`),
    toggle('showBottomPanel', t('action.bottomPanel'), 'panelBottom'),
    row('save', t('settings.autoSave'), segmented('autoSaveMinutes', [0, 1, 5, 10, 30].map((m) => [String(m), m ? t('settings.minutes', { n: m }) : t('start.never')]), String(s().autoSaveMinutes))),
  ].join('');
}

// ───────────────────────── paint picker (fills, strokes, effect colours, page background, variables)

const PAINT_ICONS = { solid: 'solidPaint', linear: 'linearPaint', radial: 'radialPaint', angular: 'angularPaint', diamond: 'diamondPaint', image: 'imageLayer' };
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const cloneJson = (v) => JSON.parse(JSON.stringify(v ?? null));

function paintDraft() {
  if (!state.draft) {
    const p = P();
    const paint = cloneJson(p.paint) ?? { type: 'solid', color: '#000000', opacity: 1, visible: true };
    state.draft = { paint, stop: 0, original: cloneJson(paint) };
  }
  return state.draft;
}

/** The colour being edited: the solid colour, or the selected gradient stop. */
function editedColor() {
  const { paint, stop } = paintDraft();
  if (paint.type === 'solid') return { color: paint.color, alpha: paint.opacity ?? 1 };
  const s0 = paint.stops?.[stop] ?? paint.stops?.[0];
  return { color: s0?.color ?? '#000000', alpha: s0?.opacity ?? 1 };
}

function setEditedColor(color, alpha = null) {
  const d = paintDraft();
  const hex = toHex(color);
  if (d.paint.type === 'solid') { d.paint.color = hex; if (alpha !== null) d.paint.opacity = clamp01(alpha); } else if (d.paint.stops?.[d.stop]) {
    d.paint.stops[d.stop].color = hex;
    if (alpha !== null) d.paint.stops[d.stop].opacity = clamp01(alpha);
  }
  paintChanged();
}

let paintTimer = 0;
function paintChanged({ redraw = true } = {}) {
  if (redraw) render();
  clearTimeout(paintTimer);
  paintTimer = setTimeout(() => action('paint-live', { paint: paintDraft().paint }), 16);
}

function renderPaint() {
  const p = P();
  const d = paintDraft();
  const paint = d.paint;
  const types = (p.types ?? ['solid', 'linear', 'radial', 'angular', 'diamond', 'image']);
  const { color, alpha } = editedColor();
  const hsb = rgbToHsb(parseColor(color) ?? { r: 0, g: 0, b: 0 });
  const gradient = paint.stops && paint.type !== 'solid' && paint.type !== 'image';
  const swatch = (c, title = c) => `<button class="swatch" data-paint-swatch="${escapeHtml(c)}" style="--swatch:${escapeHtml(c)}" title="${escapeHtml(title)}"></button>`;
  const stopsBar = gradient ? `<div class="paint-stops">
      <div class="paint-stop-bar" data-stop-bar style="background:${escapeHtml(paintCss({ ...paint, type: 'linear', angle: 90, opacity: 1 }))}">${paint.stops.map((st, i) => `<button class="paint-stop ${i === d.stop ? 'active' : ''}" data-stop="${i}" style="left:${(st.position * 100).toFixed(1)}%;--swatch:${escapeHtml(st.color)}" title="${Math.round(st.position * 100)}%"></button>`).join('')}</div>
      <div class="paint-stop-row">
        <label class="paint-num" title="${escapeHtml(t('paint.position'))}"><input type="text" data-paint-num="position" value="${Math.round((paint.stops[d.stop]?.position ?? 0) * 100)}" /><span>%</span></label>
        ${paint.type === 'linear' || paint.type === 'angular' ? `<label class="paint-num" title="${escapeHtml(t('paint.angle'))}">${icon('rotation')}<input type="text" data-paint-num="angle" value="${Math.round(paint.angle ?? 0)}" /><span>°</span></label>` : ''}
        <span class="grow"></span>
        <button class="icon-button" data-action="paint-flip" title="${escapeHtml(t('paint.flip'))}">${icon('flipH')}</button>
        <button class="icon-button" data-action="paint-add-stop" title="${escapeHtml(t('paint.addStop'))}">${icon('plus')}</button>
        <button class="icon-button" data-action="paint-remove-stop" title="${escapeHtml(t('paint.removeStop'))}" ${paint.stops.length <= 2 ? 'disabled' : ''}>${icon('minus')}</button>
      </div></div>` : '';
  const picker = paint.type === 'image' ? `<div class="paint-image">
      <div class="paint-image-preview" style="${p.imageSrc ? `background-image:url('${escapeHtml(p.imageSrc)}')` : ''}">${p.imageSrc ? '' : icon('imageLayer')}</div>
      <button class="button small" data-action="paint-choose-image">${icon('folderOpen')}<span>${escapeHtml(t('paint.chooseImage'))}</span></button>
      <div class="paint-row">${SCALE_MODES.map((m) => `<button class="segment ${paint.scaleMode === m ? 'active' : ''}" data-paint-scale="${m}">${escapeHtml(t(`paint.scale.${m}`))}</button>`).join('')}</div>
      ${IMAGE_FILTERS.map((f) => `<label class="paint-slider" title="${escapeHtml(t(`paint.filter.${f}`))}"><span>${escapeHtml(t(`paint.filter.${f}`))}</span><input type="range" min="-100" max="100" step="1" data-paint-filter="${f}" value="${Math.round((paint.filters?.[f] ?? 0) * 100)}" /></label>`).join('')}
    </div>` : `<div class="paint-sv" data-sv style="--hue:${hsb.h.toFixed(1)}"><span class="paint-sv-knob" style="left:${(hsb.s * 100).toFixed(1)}%;top:${((1 - hsb.b) * 100).toFixed(1)}%"></span></div>
    <input class="paint-hue" type="range" min="0" max="360" step="1" data-paint-hue value="${Math.round(hsb.h)}" aria-label="${escapeHtml(t('paint.hue'))}" />
    <input class="paint-alpha" type="range" min="0" max="100" step="1" data-paint-alpha value="${Math.round(alpha * 100)}" style="--swatch:${escapeHtml(toHex(color))}" aria-label="${escapeHtml(t('paint.alpha'))}" />
    <div class="paint-row"><span class="paint-hex-label">HEX</span><input class="paint-hex" type="text" data-paint-hex value="${escapeHtml(toHex(color).slice(1))}" maxlength="8" aria-label="HEX" />
      <label class="paint-num"><input type="text" data-paint-num="alpha" value="${Math.round(alpha * 100)}" /><span>%</span></label>
      ${'EyeDropper' in globalThis ? `<button class="icon-button" data-action="paint-eyedropper" title="${escapeHtml(t('paint.eyedropper'))}">${icon('eyedropper')}</button>` : ''}</div>`;
  root.innerHTML = `<div class="paint-picker" role="dialog" aria-label="${escapeHtml(p.title ?? t('paint.title'))}">
    <div class="color-head" data-window-drag data-drag-region>${icon('colorWheel')}<b>${escapeHtml(p.title ?? t('paint.title'))}</b><span class="grow"></span><button class="icon-button" data-action="close" title="${escapeHtml(t('common.close'))}">${icon('close')}</button></div>
    ${types.length > 1 ? `<div class="segmented small paint-types">${types.map((ty) => `<button class="segment ${paint.type === ty ? 'active' : ''}" data-paint-type="${ty}" title="${escapeHtml(t(`paint.${ty}`))}">${icon(PAINT_ICONS[ty])}</button>`).join('')}</div>` : ''}
    ${stopsBar}${picker}
    ${(p.styles ?? []).length ? `<small class="muted">${escapeHtml(t('paint.styles'))}</small><div class="paint-styles">${p.styles.map((st) => `<button class="paint-style" data-paint-style="${escapeHtml(st.id)}" title="${escapeHtml(st.name)}"><i style="background:${escapeHtml(st.css)}"></i><span>${escapeHtml(st.name)}</span></button>`).join('')}</div>` : ''}
    ${(p.variables ?? []).length ? `<small class="muted">${escapeHtml(t('paint.variables'))}</small><div class="color-grid8">${p.variables.map((v) => `<button class="swatch" data-paint-variable="${escapeHtml(v.id)}" style="--swatch:${escapeHtml(v.color)}" title="${escapeHtml(v.name)}"></button>`).join('')}</div>` : ''}
    ${(p.colors ?? []).length && paint.type !== 'image' ? `<small class="muted">${escapeHtml(t('paint.documentColors'))}</small><div class="color-grid8">${p.colors.slice(0, 16).map((c) => swatch(c)).join('')}</div>` : ''}
    ${(p.palettes ?? []).length && paint.type !== 'image' ? `<small class="muted">${escapeHtml(t('paint.myPalettes'))}</small><div class="paint-palettes">${p.palettes.map((pal) => `<div class="paint-palette" title="${escapeHtml(pal.name || '')}">${pal.colors.map((c) => swatch(c)).join('')}</div>`).join('')}</div>` : ''}
    <div class="color-foot"><button class="small-button" data-action="paint-revert">${icon('undo')}<span>${escapeHtml(t('paint.revert'))}</span></button><span class="grow"></span><button class="button small primary" data-action="paint-done">${icon('check')}<span>${escapeHtml(t('common.done'))}</span></button></div>
  </div>`;
  ready();
}

function svFromPointer(event) {
  const box = root.querySelector('[data-sv]').getBoundingClientRect();
  const sat = clamp01((event.clientX - box.left) / box.width);
  const bri = clamp01(1 - (event.clientY - box.top) / box.height);
  const hue = Number(root.querySelector('[data-paint-hue]')?.value ?? 0);
  const c = hsbToRgb(hue, sat, bri);
  const knob = root.querySelector('.paint-sv-knob');
  if (knob) { knob.style.left = `${sat * 100}%`; knob.style.top = `${(1 - bri) * 100}%`; }
  const d = paintDraft();
  const hex = toHex(c);
  if (d.paint.type === 'solid') d.paint.color = hex; else if (d.paint.stops?.[d.stop]) d.paint.stops[d.stop].color = hex;
  const hexBox = root.querySelector('[data-paint-hex]');
  if (hexBox) hexBox.value = hex.slice(1);
  paintChanged({ redraw: false });
}

function stopFromPointer(event, index) {
  const bar = root.querySelector('[data-stop-bar]').getBoundingClientRect();
  const d = paintDraft();
  const st = d.paint.stops[index];
  if (!st) return;
  st.position = Math.round(clamp01((event.clientX - bar.left) / bar.width) * 1000) / 1000;
  const marker = root.querySelector(`[data-stop="${index}"]`);
  if (marker) marker.style.left = `${st.position * 100}%`;
  paintChanged({ redraw: false });
}

if (kind === 'color') {
  root.addEventListener('pointerdown', (event) => {
    const sv = event.target.closest('[data-sv]');
    const stopEl = event.target.closest('[data-stop]');
    if (!sv && !stopEl) return;
    event.preventDefault();
    if (stopEl) { paintDraft().stop = Number(stopEl.dataset.stop); render(); }
    const index = stopEl ? Number(stopEl.dataset.stop) : -1;
    const move = (e) => (sv ? svFromPointer(e) : stopFromPointer(e, index));
    if (sv) svFromPointer(event);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); render(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  root.addEventListener('input', (event) => {
    const target = event.target;
    const d = state.draft;
    if (!d) return;
    if ('paintHue' in target.dataset) {
      const { color, alpha } = editedColor();
      const hsb = rgbToHsb(parseColor(color) ?? { r: 0, g: 0, b: 0 });
      const c = hsbToRgb(Number(target.value), hsb.s || (hsb.b ? 0 : 1), hsb.b || 1);
      root.querySelector('[data-sv]')?.style.setProperty('--hue', target.value);
      const hex = toHex(c);
      if (d.paint.type === 'solid') d.paint.color = hex; else if (d.paint.stops?.[d.stop]) d.paint.stops[d.stop].color = hex;
      void alpha;
      const hexBox = root.querySelector('[data-paint-hex]');
      if (hexBox) hexBox.value = hex.slice(1);
      paintChanged({ redraw: false });
    } else if ('paintAlpha' in target.dataset) {
      const a = Number(target.value) / 100;
      if (d.paint.type === 'solid') d.paint.opacity = a; else if (d.paint.stops?.[d.stop]) d.paint.stops[d.stop].opacity = a;
      paintChanged({ redraw: false });
    } else if (target.dataset.paintFilter) {
      d.paint.filters = { ...(d.paint.filters ?? {}), [target.dataset.paintFilter]: Number(target.value) / 100 };
      paintChanged({ redraw: false });
    }
  });
  root.addEventListener('change', (event) => {
    const target = event.target;
    const d = state.draft;
    if (!d) return;
    if ('paintHex' in target.dataset) {
      const c = parseColor(`#${target.value.replace(/^#/, '')}`);
      if (c) setEditedColor(toHex(c), c.a < 1 ? c.a : null); else render();
    } else if (target.dataset.paintNum) {
      const n = Number(String(target.value).replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(n)) return render();
      const key = target.dataset.paintNum;
      if (key === 'alpha') { const { color } = editedColor(); return setEditedColor(color, n / 100); }
      if (key === 'position' && d.paint.stops?.[d.stop]) d.paint.stops[d.stop].position = clamp01(n / 100);
      if (key === 'angle') d.paint.angle = ((n % 360) + 360) % 360;
      paintChanged();
    } else if ('paintHue' in target.dataset || 'paintAlpha' in target.dataset || target.dataset.paintFilter) render();
    return undefined;
  });
  root.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-paint-type], [data-paint-swatch], [data-paint-style], [data-paint-variable], [data-paint-scale]');
    if (!target) return;
    const d = paintDraft();
    if (target.dataset.paintType) { d.paint = convertPaint(d.paint, target.dataset.paintType); d.stop = 0; return paintChanged(); }
    if (target.dataset.paintSwatch) return setEditedColor(target.dataset.paintSwatch);
    if (target.dataset.paintScale) { d.paint.scaleMode = target.dataset.paintScale; return paintChanged(); }
    if (target.dataset.paintStyle) { colorDone = true; return close({ styleId: target.dataset.paintStyle }); }
    if (target.dataset.paintVariable) { colorDone = true; return close({ variableId: target.dataset.paintVariable }); }
    return undefined;
  });
}

async function paintAction(name) {
  const d = paintDraft();
  switch (name) {
    case 'paint-done': colorDone = true; return close({ paint: d.paint });
    case 'paint-revert': d.paint = cloneJson(d.original); d.stop = 0; return paintChanged();
    case 'paint-flip': d.paint.stops = d.paint.stops.map((st) => ({ ...st, position: Math.round((1 - st.position) * 1000) / 1000 })).reverse(); d.stop = d.paint.stops.length - 1 - d.stop; return paintChanged();
    case 'paint-add-stop': {
      const sorted = [...d.paint.stops].sort((a, b) => a.position - b.position);
      let gap = { at: 0.5, size: 0 };
      for (let i = 1; i < sorted.length; i++) { const size = sorted[i].position - sorted[i - 1].position; if (size > gap.size) gap = { at: (sorted[i].position + sorted[i - 1].position) / 2, size }; }
      const mid = colorAt(d.paint.stops, gap.at);
      d.paint.stops.push({ position: Math.round(gap.at * 1000) / 1000, color: toHex(mid.color), opacity: mid.opacity });
      d.stop = d.paint.stops.length - 1;
      return paintChanged();
    }
    case 'paint-remove-stop': if (d.paint.stops.length > 2) { d.paint.stops.splice(d.stop, 1); d.stop = Math.max(0, d.stop - 1); } return paintChanged();
    case 'paint-choose-image': colorDone = true; return close({ paint: d.paint, chooseImage: true });
    case 'paint-eyedropper': {
      try { const picked = await new globalThis.EyeDropper().open(); if (picked?.sRGBHex) setEditedColor(picked.sRGBHex); } catch { /* cancelled */ }
      return undefined;
    }
    default: return undefined;
  }
}

// ───────────────────────── find and replace (layers by name, text content)

function renderFind() {
  const p = P();
  if (!state.draft) state.draft = { text: p.query ?? '', replace: '', inNames: true, inText: true, matchCase: false, allPages: false, results: null };
  const d = state.draft;
  const results = d.results;
  const list = results === null ? `<div class="muted find-hint">${icon('info')}<span>${escapeHtml(t('find.hint'))}</span></div>`
    : results.length ? `<div class="result-list">${results.map((r) => `<button class="result-row" data-action="find-select" data-value="${escapeHtml(r.ref)}" data-page="${escapeHtml(r.pageId)}" title="${escapeHtml(r.path)}">${icon(r.icon)}<b>${escapeHtml(r.name)}</b><span class="muted">${escapeHtml(r.snippet ?? '')}</span><span class="path">${escapeHtml(r.page)}</span></button>`).join('')}</div>`
      : `<div class="muted find-hint">${icon('info')}<span>${escapeHtml(t('find.notFound'))}</span></div>`;
  root.innerHTML = frame({
    glyph: 'search', title: t('find.title'),
    body: `<div class="editor find-editor">
      ${row('search', t('find.what'), `<input type="text" data-draft="text" value="${escapeHtml(d.text)}" aria-label="${escapeHtml(t('find.what'))}" autofocus />`)}
      ${row('replace', t('find.replaceWith'), `<input type="text" data-draft="replace" value="${escapeHtml(d.replace)}" aria-label="${escapeHtml(t('find.replaceWith'))}" />`)}
      ${row('filter', t('find.options'), ['inNames', 'inText', 'matchCase', 'allPages'].map((k) => `<label class="check-row inline"><input type="checkbox" data-draft-toggle="${k}" ${d[k] ? 'checked' : ''} /><span>${escapeHtml(t(`find.${k}`))}</span></label>`).join(''))}
      <div class="row"><span class="muted">${results ? escapeHtml(t('find.count', { count: results.length })) : ''}</span></div>
      ${list}
    </div>`,
    foot: `${button('find-select-all', t('find.selectAll'), 'selectAll', '', '', results?.length ? '' : 'disabled')}<span class="grow"></span>${button('close', t('common.close'), 'close')}${button('find-replace', t('find.replaceAll'), 'replace', '', '', d.text ? '' : 'disabled')}${button('find-run', t('find.run'), 'search', 'primary')}`,
  });
  const input = root.querySelector('[data-draft="text"]');
  input?.focus();
  input?.setSelectionRange(input.value.length, input.value.length);
  ready();
}

const findQuery = () => { const d = state.draft; return { text: d.text, replace: d.replace, inNames: d.inNames, inText: d.inText, matchCase: d.matchCase, allPages: d.allPages }; };

// ───────────────────────── team libraries (published files whose components and styles other files use)

function renderLibraries() {
  const p = P();
  const published = loadLibraries(globalThis.localStorage);
  const enabled = new Set(p.enabled ?? []);
  const rows = published.map((lib) => `<div class="library-row ${enabled.has(lib.id) ? 'on' : ''}" title="${escapeHtml(lib.name)}">
      ${icon('library')}<div class="library-name"><b>${escapeHtml(lib.name)}</b><small class="muted">${escapeHtml(t('libraries.counts', { components: lib.components?.length ?? 0, styles: Object.keys(lib.styles ?? {}).length, variables: Object.keys(lib.variables?.vars ?? {}).length }))} · ${escapeHtml(new Date(lib.published).toLocaleString())}</small></div>
      <label class="switch-wrap" title="${escapeHtml(t('libraries.enable'))}"><input type="checkbox" data-library-toggle="${escapeHtml(lib.id)}" ${enabled.has(lib.id) ? 'checked' : ''} /><span class="switch" aria-hidden="true"></span></label>
      <button class="icon-button" data-action="library-forget" data-value="${escapeHtml(lib.id)}" title="${escapeHtml(t('libraries.forget'))}">${icon('trash')}</button></div>`).join('');
  root.innerHTML = frame({
    glyph: 'library', title: t('libraries.title'),
    body: `<div class="editor libraries">
      <div class="row"><span class="muted">${escapeHtml(t('libraries.hint'))}</span></div>
      <div class="library-list">${rows || `<div class="muted find-hint">${icon('info')}<span>${escapeHtml(t('libraries.none'))}</span></div>`}</div>
    </div>`,
    foot: `${button('library-publish', t('libraries.publish', { name: p.name ?? '' }), 'publish')}${button('library-add-file', t('libraries.addFile'), 'folderOpen')}<span class="grow"></span>${button('close', t('common.done'), 'check', 'primary')}`,
  });
  ready();
}

// ───────────────────────── new design file (a starting frame)

function renderNewFile() {
  if (!state.draft) state.draft = { group: FRAME_PRESETS[0].group, preset: null, name: '' };
  const d = state.draft;
  const groups = [['blank', 'file'], ...FRAME_PRESETS.map((g) => [g.group, { Phone: 'devicePhone', Tablet: 'deviceTablet', Desktop: 'deviceDesktop', Presentation: 'present', Watch: 'deviceWatch', Paper: 'pageSetup', Social: 'shareImage' }[g.group] ?? 'frameLayer'])];
  const current = FRAME_PRESETS.find((g) => g.group === d.group);
  const cards = d.group === 'blank' ? `<button class="newfile-card ${d.preset === null ? 'active' : ''}" data-action="newfile-pick" data-value="">${icon('file')}<b>${escapeHtml(t('newfile.blank'))}</b><small class="muted">${escapeHtml(t('newfile.blankHint'))}</small></button>`
    : (current?.items ?? []).map(([name, w, h]) => {
      const k = 64 / Math.max(w, h);
      return `<button class="newfile-card ${d.preset === `${name}|${w}|${h}` ? 'active' : ''}" data-action="newfile-pick" data-value="${escapeHtml(`${name}|${w}|${h}`)}" title="${escapeHtml(`${name} ${w}×${h}`)}"><span class="newfile-shape"><i style="width:${Math.max(8, w * k)}px;height:${Math.max(8, h * k)}px"></i></span><b>${escapeHtml(name)}</b><small class="muted">${w} × ${h}</small></button>`;
    }).join('');
  root.innerHTML = frame({
    glyph: 'fileNew', title: t('newfile.title'),
    tabs: tabsHtml(groups.map(([id, glyph]) => [id, glyph, id === 'blank' ? t('newfile.blank') : t(`presetGroup.${id}`, null, id)]), d.group, 'newfile-group'),
    body: `<div class="editor newfile">
      ${row('edit', t('newfile.name'), `<input type="text" data-draft="name" value="${escapeHtml(d.name)}" placeholder="${escapeHtml(t('newfile.namePlaceholder'))}" />`)}
      <div class="newfile-grid">${cards}</div>
    </div>`,
    foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('newfile-create', t('newfile.create'), 'check', 'primary')}`,
  });
  ready();
}

function newFileResult() {
  const d = state.draft;
  const [name, w, h] = (d.preset ?? '').split('|');
  return { name: d.name.trim(), frame: d.preset ? { name, width: Number(w), height: Number(h) } : null };
}

// ───────────────────────── events

root.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action], [data-setting], .menu-item, [data-pick-theme], [data-draft-segment], [data-print-segment]');
  if (!target || target.disabled) return undefined;
  if (target.classList.contains('menu-item')) return chooseMenu(target.dataset.id, target);
  if (target.dataset.setting) {
    const key = target.dataset.setting;
    const raw = target.dataset.value;
    return update({ [key]: typeof s()[key] === 'number' ? Number(raw) : raw });
  }
  if (target.dataset.pickTheme) { pickerDone = true; return close({ theme: target.dataset.pickTheme }); }
  const d = state.draft;
  if (target.dataset.draftSegment) {
    const key = target.dataset.draftSegment;
    const value = target.dataset.value;
    d[key] = value === 'true' ? true : value === 'false' ? false : value;
    return render();
  }
  if (target.dataset.printSegment) return changePrint({ [target.dataset.printSegment]: target.dataset.value });
  const value = target.dataset.value;
  if (String(target.dataset.action ?? '').startsWith('paint-')) return paintAction(target.dataset.action);
  if (String(target.dataset.action ?? '').startsWith('palette-')) return paletteAction(target.dataset.action, value);
  switch (target.dataset.action) {
    case 'close':
      if (kind === 'menu') return chooseMenu(null);
      if (kind === 'color') { colorDone = true; return close({ cancel: true }); }
      return close(kind === 'confirm' || kind === 'welcome' ? { choice: 'cancel' } : null);
    case 'tab': state.tab = value; return render();
    case 'fx-play': return playFxPreview(value);
    case 'fx-reset-popups': return update({ popupTransitionKinds: {} });
    case 'tabs-scroll': return scrollPopupTabs(Number(value));
    case 'pager': { const [name, step] = value.split(':'); state.pager[name] = (state.pager[name] ?? 0) + Number(step); return render(); }
    case 'choice': return close({ choice: value });
    case 'reset-settings': {
      const keep = { backgroundImage: s().backgroundImage, backgroundName: s().backgroundName, lastDirectory: s().lastDirectory, language: s().language, tutorialOffered: true, tutorialDone: s().tutorialDone };
      return update({ ...defaultSettings(s().language), ...keep });
    }
    case 'choose-background': return action('choose-background');
    case 'clear-background': return action('clear-background');
    case 'shuffle-background': return action('shuffle-background');
    case 'start-tutorial': await action('start-tutorial'); return close();
    case 'show-start': return action('show-start');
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
    // design popups
    case 'image-apply': return close({ format: d.format, transparent: imageFormat(d.format).alpha && d.transparent, area: d.area, scale: Number(d.scale), quality: Number(d.quality) });
    case 'find-run': return action('find-run', findQuery());
    case 'find-select': return action('find-select', { ref: value, pageId: target.dataset.page });
    case 'find-select-all': return action('find-select-all', findQuery());
    case 'find-replace': return action('find-replace', findQuery());
    case 'prompt-apply': return close({ value: d.value });
    case 'library-publish': return action('library-publish');
    case 'library-add-file': return action('library-add-file');
    case 'library-forget': return action('library-forget', { id: value });
    case 'newfile-group': d.group = value; return render();
    case 'newfile-pick': d.preset = value || null; return event.detail >= 2 ? close(newFileResult()) : render();
    case 'newfile-create': return close(newFileResult());
    default: return undefined;
  }
});

root.addEventListener('change', (event) => {
  const target = event.target;
  const d = state.draft;
  if (target.dataset.toggle) return update({ [target.dataset.toggle]: target.checked });
  if (target.dataset.libraryToggle) return action('library-toggle', { id: target.dataset.libraryToggle, on: target.checked });
  if (target.dataset.popupFx) {
    const own = { ...(s().popupTransitionKinds ?? {}) };
    if (target.value === POPUP_DEFAULT) delete own[target.dataset.popupFx]; else own[target.dataset.popupFx] = target.value;
    update({ popupTransitionKinds: own });
    return requestAnimationFrame(() => playFxPreview('popup', target.dataset.popupFx));
  }
  if (target.dataset.select) { const key = target.dataset.select; return update({ [key]: typeof s()[key] === 'number' ? Number(target.value) : target.value }); }
  if (target.dataset.customColor) return update({ customTheme: { ...s().customTheme, [target.dataset.customColor]: target.value }, theme: CUSTOM });
  if ('customDark' in target.dataset) return update({ customTheme: { ...s().customTheme, dark: target.checked }, theme: CUSTOM });
  if (target.dataset.draftToggle) { d[target.dataset.draftToggle] = target.checked; return kind === 'find' ? undefined : render(); }
  if (target.dataset.draftText) { d[target.dataset.draftText] = target.value; return undefined; }
  if (target.dataset.settingText) return update({ [target.dataset.settingText]: target.value.trim() });
  if (target.dataset.printRange) return changePrint({ range: target.dataset.printRange });
  if (target.dataset.printToggle) return changePrint({ [target.dataset.printToggle]: target.checked });
  if (target.dataset.print) return changePrint({ [target.dataset.print]: target.value });
  if (target.dataset.printText) return changePrint({ [target.dataset.printText]: target.value });
  return undefined;
});

root.addEventListener('input', (event) => {
  const target = event.target;
  if (target.dataset.draft && state.draft) {
    state.draft[target.dataset.draft] = target.value;
    if (kind === 'find') { const btn = root.querySelector('[data-action="find-replace"]'); if (btn) btn.disabled = !state.draft.text; }
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    // A menu: Esc closes the innermost open submenu first.
    if (kind === 'menu') { if (!closeInnermostSubmenu()) chooseMenu(null); }
    else if (kind === 'color') { colorDone = true; close({ cancel: true }); } else if (kind !== 'progress') close(kind === 'confirm' || kind === 'welcome' ? { choice: 'cancel' } : null);
  }
  if (kind === 'menu') {
    if (event.key === 'ArrowDown') { event.preventDefault(); moveMenuFocus(1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); moveMenuFocus(-1); }
    if (event.key === 'Enter' && document.activeElement?.classList.contains('menu-item')) { event.preventDefault(); chooseMenu(document.activeElement.dataset.id, document.activeElement); }
    if (event.key === 'ArrowRight' && document.activeElement?.classList.contains('has-sub')) { event.preventDefault(); chooseMenu(document.activeElement.dataset.id, document.activeElement); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); closeInnermostSubmenu(); }
  }
  if (isPrint && event.key === 'PageDown') { state.page += 1; render(); }
  if (isPrint && event.key === 'PageUp') { state.page -= 1; render(); }
  if (event.key === 'Enter' && event.target.matches?.('input[type="text"]') && !event.target.matches('.stepper-value')) {
    const primary = { find: 'find-run', prompt: 'prompt-apply', newfile: 'newfile-create', palette: 'palette-save' }[kind];
    if (primary) {
      event.preventDefault();
      event.target.dispatchEvent(new Event('change', { bubbles: true }));
      root.querySelector(`[data-action="${primary}"]`)?.click();
    }
  }
});
document.addEventListener('contextmenu', (event) => {
  if (!event.target.closest('textarea, input')) event.preventDefault();
});

/**
 * The main window (undecorated) can take the activation back by itself right after a dropdown got it.
 * Such a loss of focus (the main window got the focus without a click or key there — app.js trackMaximized
 * records both) is undone: the dropdown takes the focus again and stays open.
 */
function regainedFromMain(lostAt) {
  if (!desktop) return false;
  const time = (key) => { try { return Number(globalThis.localStorage?.getItem(key)) || 0; } catch { return 0; } };
  if (time('myappdesigner.main.focus') < lostAt - 100 || time('myappdesigner.main.input') >= lostAt - 400) return false;
  window.focus();
  native.invoke('popup_ready').catch(() => {});
  return true;
}

// The theme dropdown and the colour picker close when they lose focus.
window.addEventListener('blur', () => {
  const lostAt = Date.now();
  if (kind === 'theme' && !pickerDone) setTimeout(() => { if (!document.hasFocus() && !pickerDone && !regainedFromMain(lostAt)) { pickerDone = true; close(); } }, 150);
  if (kind === 'color' && !colorDone) setTimeout(() => { if (!document.hasFocus() && !colorDone && !regainedFromMain(lostAt)) { colorDone = true; close({ paint: state.draft?.paint ?? null }); } }, 200);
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
  if (message?.type === 'progress') {
    state.progress = message;
    if (kind === 'progress') render();
  } else if (message?.type === 'done' && kind === 'progress') {
    state.progress = state.progress ? { ...state.progress, done: state.progress.total } : null;
    render();
  } else if (message?.type === 'find-results' && kind === 'find' && state.draft) {
    state.draft.results = Array.isArray(message.results) ? message.results : [];
    render();
  } else if (message?.type === 'print-data' && kind === 'print') {
    state.printItems = Array.isArray(message.items) ? message.items : [];
    render();
  } else if (message?.type === 'libraries-changed' && kind === 'libraries') {
    state.params = { ...state.params, enabled: message.enabled ?? state.params.enabled };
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
  reopened += 1;
  state.params = popupParams(kind);
  state.settings = loadSettings(globalThis.localStorage);
  state.tab = state.params.tab ?? 'general';
  state.copied = false;
  state.progress = null;
  state.page = 0;
  state.pager = {};
  state.draft = null;
  state.print = null;
  state.printItems = null;
  state.printAsked = false;
  if (kind === 'theme' || kind === 'color') { state.placed = false; pickerDone = false; colorDone = false; }
  if (kind === 'settings' && state.params.themeGroup) state.themeGroup = state.params.themeGroup;
  applyLook();
  render();
  revealThemeGroup();
  reshow();
}

if (desktop) {
  // Only what is sent to this window (another popup opened again must not refresh this one).
  native.listenHere('popup-message', onHostMessage);
  native.listenHere('popup-refresh', (which) => { if (!which || which === kind) refresh(); });
  if (kind === 'progress') {
    native.listen('io-progress', (progress) => {
      if (progress.op !== state.params.op) return;
      state.progress = progress;
      render();
    });
  }
} else {
  window.addEventListener('message', (event) => {
    if (event.origin === location.origin && event.data?.myappdesignerHost) onHostMessage(event.data);
  });
}
window.addEventListener('resize', () => { if (isPrint) fitPreview(); });

applyLook();
render();
revealThemeGroup();

// Test hook (E2E): state and actions of this popup.
window.__myappdesignerPopup = { kind, state, render, close, errorReport, printLayout, refresh, showing: () => Boolean(showing), played: () => [...played] };
