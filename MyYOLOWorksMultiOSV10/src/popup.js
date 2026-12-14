// Popup windows. Each runs this page in its own OS window (desktop, label
// "popup-<kind>") or in a frame (web build, tutorial: ?popup=<kind>). Every
// popup has a fixed size chosen so its content fits without scrolling; long
// content is split into tabs or pages, and each item takes one line.
import { getCurrentWindow, LogicalSize } from './platform/tauriapi.js';
import { loadRecent, loadRecentDirs, MAX_RECENT, removeRecent, storeRecent, storeRecentDirs } from './domain/recent.js';
import {
  ANIMATIONS, ANIMATION_INTERVALS, BACKEND_IDS, BACKGROUND_FITS, BACKGROUND_KINDS, defaultSettings, FONT_SIZE, FONT_STYLES, FONT_WEIGHTS, loadSettings,
  MOTION_SPEED, PAPERS, PRINT_KEY, RECENT_DIRS_KEY, RECENT_KEY, STORAGE_KEY, storeSettings, TORCH_VARIANT_IDS, ZOOM,
} from './domain/settings.js';
import { dateTimeText, getLanguage, setLanguage, t } from './i18n.js';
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
import { intervalLabel } from './ui/startpage.js';
import { BUNDLED_MODELS, DATASETS, FAMILY_LABELS, formatBytes as sizeText, MODELS, TORCH_VARIANTS, ULTRALYTICS_VERSION } from './yolo/catalog.js';
import { taskIcon } from './ui/panels.js';
import { layoutHtmlPages, makeHtmlSheet, splitDocument } from './print/html.js';
import { defaultPrintOptions, MARGINS, MM, paperOf } from './print/paper.js';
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
  if (desktop) return native.emitTo('main', 'popup-message', { kind, type, data }).catch(() => {});
  globalThis.parent?.postMessage({ myyoloworks: true, kind, type, data }, location.origin);
  return Promise.resolve();
}
const result = (data) => send('result', data);
const action = (name, data = {}) => send('action', { action: name, ...data });

async function close(value = null) {
  if (value) await result(value);
  await exitEffect();
  if (desktop) await native.invoke('close_popup', { kind }).catch(() => {});
  else send('close');
}

async function hide(value = null) {
  await result(value);
  await exitEffect();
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
  status: popupParams(kind).status ?? null,
  envProgress: null,
  envAsked: false,
  page: 0,
  pager: {},
};
const s = () => state.settings;
const P = () => state.params;
const L = () => getLanguage();

function applyLook() {
  // A window opened for something in one language (printing an English guide) speaks that language.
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
  if (kind === 'settings' && Object.keys(patch).some((key) => /^(screen|popup)Transition/.test(key) && key !== 'screenTransitionBack')) requestAnimationFrame(() => playFxPreview());
}

window.addEventListener('error', (event) => action('report-error', { message: String(event.error?.message ?? event.message), detail: String(event.error?.stack ?? ''), context: `popup-${kind}` }));
window.addEventListener('unhandledrejection', (event) => action('report-error', { message: native.errorText(event.reason), detail: String(event.reason?.stack ?? ''), context: `popup-${kind}` }));

// ───────────────────────── frame

let osTitle = '';
function setOsTitle(title) {
  if (!desktop || !title || title === osTitle) return;
  osTitle = title;
  appWindow.setTitle(`${title} — MyYOLOWorks v${VERSION}`).catch(() => {});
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
      print: renderPrint, menu: renderMenu, welcome: renderWelcome, prompt: renderPrompt,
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
  ['inference', 'sliders', 'settings.inference'],
  ['packages', 'package', 'settings.packages'],
  ['models', 'model', 'settings.models'],
  ['datasets', 'dataset', 'settings.datasets'],
  ['recent', 'recent', 'settings.recent'],
  ['shortcuts', 'keyboard', 'settings.shortcuts'],
];

function renderSettings() {
  if (!SETTINGS_TABS.some(([id]) => id === state.tab)) state.tab = 'general';
  const body = {
    general: settingsGeneral, start: settingsStart, appearance: settingsAppearance, font: settingsFont, background: settingsBackground,
    screenFx: settingsScreenFx, popupFx: settingsPopupFx, inference: settingsInference, packages: settingsPackages, models: settingsModels,
    datasets: settingsDatasets, recent: settingsRecent, shortcuts: settingsShortcuts,
  }[state.tab]?.() ?? '';
  // A preview still playing survives the redraw (a setting saved here comes back as a storage change).
  const playing = root.querySelector('.transition-preview[data-playing]');
  root.innerHTML = frame({
    glyph: 'gear', title: t('settings.title'), tabs: tabsHtml(SETTINGS_TABS.map(([id, glyph, key]) => [id, glyph, t(key)]), state.tab),
    // The web's Models page (bundled, own and the whole library) is the one that scrolls.
    body: `<div class="settings-page settings-${state.tab}" ${state.tab === 'models' && !desktop ? 'data-scrolls="models"' : ''}>${body}</div>`,
    foot: `${button('reset-settings', t('settings.reset'), 'refresh')}<span class="grow"></span>${button('close', t('common.done'), 'check', 'primary')}`,
  });
  const fresh = root.querySelector('.transition-preview');
  if (playing && fresh && playing.className === fresh.className) fresh.replaceWith(playing);
  if (state.tab === 'font' && !state.fonts && !state.fontError) loadFonts();
  if (state.tab === 'recent') checkRecent();
  if (['packages', 'models', 'datasets'].includes(state.tab) && !state.envAsked) { state.envAsked = true; action('env-request'); }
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
const FX_POPUPS = Object.keys(POPUPS);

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
    row('tutorialDoc', t('settings.docs'), button('open-doc', t('action.tutorialDoc'), 'tutorialDoc', 'small', 'tutorial') + button('open-doc', t('action.userGuide'), 'userGuide', 'small', 'guide'), t('settings.docs'), 'full'),
  ].join('');
}

/** Start page: shown at start or not, and which of its parts it shows. */
function settingsStart() {
  return [
    toggle('showStartPage', t('settings.showStartPage'), 'home'),
    toggle('showWelcome', t('settings.showWelcome'), 'bulb'),
    toggle('startShowRecent', t('settings.startShowRecent'), 'recent'),
    row('list', t('settings.startRecentCount'), numberField('startRecentCount', s().startRecentCount, 1, 10, 1, '', t('settings.startRecentCount'))),
    toggle('startShowDemos', t('settings.startShowDemos'), 'sparkles'),
    toggle('startShowModels', t('settings.startShowModels'), 'model'),
    toggle('startShowTransition', t('settings.startShowTransition'), 'viewSwitch'),
    toggle('startShowBackground', t('settings.startShowBackground'), 'imageBg'),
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

// ───────────────────────── settings › inference (also in the left panel's Parameters tab)

const numberRow = (glyph, key, min, max, step, unit, label = t(`params.${key}`)) => row(glyph, label, numberField(key, s()[key], min, max, step, unit, label), t(`params.${key}Tip`));

function settingsInference() {
  const left = [
    row('chip', t('params.backend'), segmented('backend', BACKEND_IDS.map((b) => [b, t(`backend.${b}`)]), s().backend), t('params.backendTip')),
    numberRow('filter', 'conf', 0.01, 0.99, 0.01, ''),
    numberRow('merge', 'iou', 0.05, 0.95, 0.05, ''),
    numberRow('list', 'maxDet', 1, 1000, 10, ''),
    toggle('agnostic', t('params.agnostic'), 'layers'),
    toggle('autoRun', t('params.autoRun'), 'autoRun'),
    numberRow('opacity', 'maskOpacity', 0, 100, 5, '%'),
    numberRow('lineWeight', 'lineWidth', 0, 20, 1, 'px'),
    numberRow('font', 'labelSize', 0, 64, 1, 'px'),
  ];
  const right = [
    toggle('showBoxes', t('params.showBoxes'), 'taskDetect'),
    toggle('showLabels', t('params.showLabels'), 'tag'),
    toggle('showScores', t('params.showScores'), 'chart'),
    toggle('showMasks', t('params.showMasks'), 'taskSegment'),
    toggle('showKeypoints', t('params.showKeypoints'), 'taskPose'),
    toggle('showSkeleton', t('params.showSkeleton'), 'skeleton'),
    numberRow('target', 'kptThreshold', 0, 1, 0.05, ''),
    toggle('showTruth', t('params.showTruth'), 'truth'),
    toggle('tracking', t('params.trackingOn'), 'tracks'),
    toggle('showTrails', t('params.showTrails'), 'trail'),
    numberRow('tracks', 'trackBuffer', 1, 300, 5, ''),
  ];
  return `<div class="settings-columns"><div class="settings-column">${left.join('')}</div><div class="settings-column">${right.join('')}</div></div>`;
}

// ───────────────────────── settings › packages, models, datasets (the desktop's Python environment)

const status = () => state.status ?? P().status ?? { desktop, env: null };
const env = () => status().env ?? null;
const badge = (kind, text, glyph = '') => `<span class="badge ${kind}" title="${escapeHtml(text)}">${glyph ? icon(glyph) : ''}${escapeHtml(text)}</span>`;

/** The bar of what is being installed now, with its stop button. */
function envProgressHtml() {
  const p = state.envProgress;
  if (!p || p.done) return '';
  const percent = Number.isFinite(p.fraction) ? Math.round(p.fraction * 100) : null;
  return `<div class="env-progress" role="status">
    <div class="progress-bar ${percent == null ? 'indeterminate' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent ?? 0}"><i style="width:${percent ?? 30}%"></i></div>
    <span class="env-progress-text" title="${escapeHtml(p.text ?? '')}">${escapeHtml(p.text ?? t('progress.wait'))}</span>
    <b>${percent == null ? '' : `${percent}%`}</b>
    ${button('env-cancel', t('common.stop'), 'stop', 'small danger')}
  </div>`;
}

function webOnlyHtml(textKey) {
  return `<div class="env-web">${icon('desktopApp', 'icon big')}<div><b>${escapeHtml(t('env.webTitle'))}</b><p class="muted">${escapeHtml(t(textKey))}</p></div></div>`;
}

const PACKAGE_ROWS = [
  ['python', 'python'],
  ['torch', 'gpu'],
  ['ultralytics', 'package'],
];

function packageState(id) {
  const e = env();
  const part = e?.[id];
  if (!part?.installed) return { installed: false, text: t('env.notInstalled') };
  if (id === 'python') return { installed: true, text: `Python ${part.version}${part.managed === false ? ` · ${t('env.custom')}` : ''}`, path: part.path };
  if (id === 'torch') return { installed: true, text: `PyTorch ${part.version} · ${part.cuda ? `CUDA ${part.cudaVersion ?? ''}`.trim() : part.mps ? 'MPS' : 'CPU'}` };
  const old = part.version !== ULTRALYTICS_VERSION;
  return { installed: true, text: `Ultralytics ${part.version}${part.onnx ? ` · ONNX ${part.onnx}` : ''}`, warn: old ? t('env.otherVersion', { version: ULTRALYTICS_VERSION }) : '' };
}

function settingsPackages() {
  if (!desktop) return webOnlyHtml('env.webPackages');
  const e = env();
  const busy = Boolean(state.envProgress && !state.envProgress.done);
  const custom = s().pythonMode === 'custom';
  const ready = Boolean(e?.python?.installed && e?.torch?.installed && e?.ultralytics?.installed);
  const head = `<div class="env-head">${icon(ready ? 'check' : 'package', 'icon big')}<div class="env-head-text"><b>${escapeHtml(ready ? t('env.ready') : e ? t('env.missing') : t('env.checking'))}</b><span class="muted">${escapeHtml(e?.dirs?.root ?? '')}</span></div>
    <span class="grow"></span>${button('env-refresh', t('env.refresh'), 'refresh', 'small', '', busy ? 'disabled' : '')}${button('env-open-folder', t('env.openFolder'), 'folderOpen', 'small', '', e?.dirs?.root ? '' : 'disabled')}${button('env-install', ready ? t('env.reinstallAll') : t('env.installAll'), ready ? 'reinstall' : 'download', `small ${ready ? '' : 'primary'}`, 'all', busy || (custom && !s().pythonPath) ? 'disabled' : '')}</div>`;
  const rows = PACKAGE_ROWS.map(([id, glyph]) => {
    const st = packageState(id);
    const approx = id === 'torch' ? (TORCH_VARIANTS.find((v) => v.id === s().torchVariant)?.approxMb ?? 250) : { python: 60, ultralytics: 40 }[id];
    const canRemove = st.installed && !(id === 'python' && custom);
    const managedOnly = id === 'python' && custom;
    return `<div class="env-row ${st.installed ? 'installed' : ''}" title="${escapeHtml(st.path ?? st.text)}">
      ${icon(glyph, 'icon big')}
      <div class="env-name"><b>${escapeHtml(t(`env.step.${id}`))}</b><small class="muted">${escapeHtml(t(`env.desc.${id}`))}</small></div>
      <div class="env-state">${st.installed ? badge(st.warn ? 'warn' : 'ok', st.text, st.warn ? 'warning' : 'check') : badge('muted', st.text, 'info')}${st.warn ? `<small class="muted">${escapeHtml(st.warn)}</small>` : ''}</div>
      <span class="env-size muted">~${approx} MB</span>
      <div class="env-actions">
        ${managedOnly ? '' : button('env-install', st.installed ? t('env.reinstall') : t('env.install'), st.installed ? 'reinstall' : 'download', 'small', id, busy ? 'disabled' : '')}
        ${button('env-remove', t('env.remove'), 'trash', 'small danger', id, canRemove && !busy ? '' : 'disabled')}
      </div>
    </div>`;
  }).join('');
  const variants = TORCH_VARIANT_IDS.map((id) => [id, t(`env.torch.${id}`), id.startsWith('cu') ? 'gpu' : 'chip']);
  const options = [
    row('gpu', t('env.torchVariant'), `${select('data-select', 'torchVariant', variants, s().torchVariant, t('env.torchVariant'))}<span class="muted">${escapeHtml(e?.gpu ? t('env.gpuFound', { name: e.gpu }) : t('env.gpuNone'))}</span>`, t('env.torchVariantTip'), 'full'),
    row('python', t('env.pythonMode'), segmented('pythonMode', [['managed', t('env.managed'), 'package'], ['custom', t('env.custom'), 'folder']], s().pythonMode), t('env.pythonModeTip')),
    custom ? row('folder', t('env.pythonPath'), `<span class="path" title="${escapeHtml(s().pythonPath)}">${escapeHtml(s().pythonPath || t('common.none'))}</span>${button('env-choose-python', t('env.choose'), 'folderOpen', 'small')}`, t('env.pythonPath'), 'full') : '',
    toggle('autoInstallPackages', t('env.autoInstall'), 'autoRun'),
  ];
  return `${head}${envProgressHtml()}<div class="env-list">${rows}</div><h3 class="section-title">${icon('gear')}<span>${escapeHtml(t('env.options'))}</span></h3>${options.join('')}`;
}

const MODEL_FAMILIES = ['all', ...Object.keys(FAMILY_LABELS)];
const MODEL_TASKS = ['all', 'detect', 'segment', 'pose', 'classify', 'obb'];

function modelActions(m, have, busy) {
  const python = Boolean(env()?.python?.installed && env()?.torch?.installed && env()?.ultralytics?.installed);
  const off = busy ? 'disabled' : '';
  if (have?.onnx) {
    return `${button('model-load', t('env.load'), 'play', `small ${status().current === `installed:${m.id}` ? 'primary' : ''}`, `installed:${m.id}`, off)}${button('model-install', t('env.reinstall'), 'reinstall', 'small', m.id, off)}${button('model-remove', t('env.remove'), 'trash', 'small danger', m.id, off)}`;
  }
  if (have?.pt) {
    return `${button('model-install', t('env.convert'), 'exportModel', 'small primary', m.id, off)}${button('model-remove', t('env.remove'), 'trash', 'small danger', m.id, off)}`;
  }
  return `${button('model-install', t('env.install'), 'download', `small ${python ? 'primary' : ''}`, m.id, off)}${button('model-download', t('env.downloadPt'), 'weightsFile', 'small', m.id, off)}`;
}

function settingsModels() {
  if (!desktop) return settingsModelsWeb();
  const family = MODEL_FAMILIES.includes(s().modelFilterFamily) ? s().modelFilterFamily : 'all';
  const task = MODEL_TASKS.includes(s().modelFilterTask) ? s().modelFilterTask : 'all';
  const installed = new Map((env()?.models ?? []).map((m) => [m.id, m]));
  const list = MODELS.filter((m) => (family === 'all' || m.family === family) && (task === 'all' || m.task === task));
  const busy = Boolean(state.envProgress && !state.envProgress.done) || Boolean(status().job);
  const [page, pager] = paged(`models-${family}-${task}`, list, 8);
  const count = [...installed.values()].filter((m) => m.onnx).length;
  const rows = page.map((m) => {
    const have = installed.get(m.id);
    return `<div class="model-row ${have?.onnx ? 'installed' : ''}" title="${escapeHtml(`${m.label} — ${m.url}`)}">
      ${icon(taskIcon(m.task), 'icon big')}
      <div class="model-name"><b>${escapeHtml(m.label)}</b><small class="muted">${escapeHtml(`${FAMILY_LABELS[m.family]} · ${t(`task.${m.task}`)} · ${m.imgsz} px${m.end2end ? ` · ${t('env.end2end')}` : ''}`)}</small></div>
      <span class="model-size muted">${escapeHtml(sizeText(m.bytes))}</span>
      <span class="model-state">${have?.onnx ? badge('ok', 'ONNX', 'check') : have?.pt ? badge('warn', '.pt', 'weightsFile') : badge('muted', t('env.notInstalled'))}</span>
      <div class="env-actions">${modelActions(m, have, busy)}</div>
    </div>`;
  }).join('');
  const families = MODEL_FAMILIES.map((f) => [f, f === 'all' ? t('common.all') : FAMILY_LABELS[f]]);
  const tasks = MODEL_TASKS.map((x) => [x, x === 'all' ? t('common.all') : t(`task.${x}`), x === 'all' ? '' : taskIcon(x)]);
  return `<div class="model-filters">
      ${row('model', t('env.family'), segmented('modelFilterFamily', families, family), t('env.family'), 'full')}
      ${row('filter', t('env.task'), segmented('modelFilterTask', tasks, task), t('env.task'), 'full')}
    </div>
    ${envProgressHtml()}
    <div class="model-list">${rows || `<div class="row empty">${icon('info')}<span>${escapeHtml(t('env.noModels'))}</span></div>`}</div>
    <div class="row model-foot"><span class="muted">${escapeHtml(t('env.modelCount', { shown: list.length, total: MODELS.length, installed: count }))}</span><span class="grow"></span>${pager}</div>`;
}

/** The web: the bundled models (kept offline on request) and the user's own ONNX files in this browser. */
function settingsModelsWeb() {
  const current = status().current;
  const bundled = BUNDLED_MODELS.map((b) => {
    const m = MODELS.find((x) => x.id === b.id);
    return `<div class="model-row installed" title="${escapeHtml(b.file)}">${icon(taskIcon(b.task), 'icon big')}
      <div class="model-name"><b>${escapeHtml(m?.label ?? b.id)}</b><small class="muted">${escapeHtml(`${t('model.bundledNote')} · ${t(`task.${b.task}`)}`)}</small></div>
      <span class="model-size muted">${escapeHtml(b.file)}</span><span class="model-state">${badge('ok', t('env.builtIn'), 'check')}</span>
      <div class="env-actions">${button('model-load', t('env.load'), 'play', `small ${current === `bundled:${b.id}` ? 'primary' : ''}`, `bundled:${b.id}`)}</div></div>`;
  }).join('');
  const own = (status().webModels ?? []).map((name) => `<div class="model-row" title="${escapeHtml(name)}">${icon('model', 'icon big')}
      <div class="model-name"><b>${escapeHtml(name)}</b><small class="muted">${escapeHtml(t('model.browserNote'))}</small></div>
      <span class="model-size muted"></span><span class="model-state">${badge('ok', t('env.stored'), 'check')}</span>
      <div class="env-actions">${button('model-load', t('env.load'), 'play', `small ${current === `web:${name}` ? 'primary' : ''}`, `web:${name}`)}${button('model-forget', t('env.forget'), 'trash', 'small danger', name)}</div></div>`).join('');
  return `<div class="env-head">${icon('download', 'icon big')}<div class="env-head-text"><b>${escapeHtml(t('env.offlineTitle'))}</b><span class="muted">${escapeHtml(t('env.offlineText'))}</span></div><span class="grow"></span>${button('model-cache', t('env.keepOffline'), 'download', 'small primary')}</div>
    <h3 class="section-title">${icon('package')}<span>${escapeHtml(t('env.bundledModels'))}</span></h3><div class="model-list">${bundled}</div>
    <h3 class="section-title">${icon('model')}<span>${escapeHtml(t('env.ownModels'))}</span></h3><div class="model-list">${own || `<div class="row empty">${icon('info')}<span>${escapeHtml(t('env.noOwnModels'))}</span></div>`}</div>
    ${modelCatalogueWeb()}`;
}

/** The web: every model of the library (YOLOv8 … YOLO26), filtered like the desktop list; the desktop app installs them. */
function modelCatalogueWeb() {
  const family = MODEL_FAMILIES.includes(s().modelFilterFamily) ? s().modelFilterFamily : 'all';
  const task = MODEL_TASKS.includes(s().modelFilterTask) ? s().modelFilterTask : 'all';
  const list = MODELS.filter((m) => (family === 'all' || m.family === family) && (task === 'all' || m.task === task));
  const [page, pager] = paged(`models-${family}-${task}`, list, 8);
  const rows = page.map((m) => `<div class="model-row" title="${escapeHtml(`${m.label} — ${m.url}`)}">
      ${icon(taskIcon(m.task), 'icon big')}
      <div class="model-name"><b>${escapeHtml(m.label)}</b><small class="muted">${escapeHtml(`${FAMILY_LABELS[m.family]} · ${t(`task.${m.task}`)} · ${m.imgsz} px${m.end2end ? ` · ${t('env.end2end')}` : ''}`)}</small></div>
      <span class="model-size muted">${escapeHtml(sizeText(m.bytes))}</span>
      <span class="model-state">${badge('muted', t('env.desktopOnly'), 'desktopApp')}</span>
      <div class="env-actions"></div>
    </div>`).join('');
  const families = MODEL_FAMILIES.map((f) => [f, f === 'all' ? t('common.all') : FAMILY_LABELS[f]]);
  const tasks = MODEL_TASKS.map((x) => [x, x === 'all' ? t('common.all') : t(`task.${x}`), x === 'all' ? '' : taskIcon(x)]);
  return `<h3 class="section-title model-catalogue">${icon('model')}<span>${escapeHtml(t('env.catalogue'))}</span></h3>
    <p class="muted env-note">${icon('info')}${escapeHtml(t('env.catalogueWeb'))}</p>
    <div class="model-filters">
      ${row('model', t('env.family'), segmented('modelFilterFamily', families, family), t('env.family'), 'full')}
      ${row('filter', t('env.task'), segmented('modelFilterTask', tasks, task), t('env.task'), 'full')}
    </div>
    <div class="model-list">${rows || `<div class="row empty">${icon('info')}<span>${escapeHtml(t('env.noModels'))}</span></div>`}</div>
    <div class="row model-foot"><span class="muted">${escapeHtml(t('env.modelCount', { shown: list.length, total: MODELS.length, installed: 0 }))}</span><span class="grow"></span>${pager}</div>`;
}

function settingsDatasets() {
  const installed = new Map((env()?.datasets ?? []).map((d) => [d.id, d]));
  const busy = Boolean(state.envProgress && !state.envProgress.done) || Boolean(status().job);
  const [page, pager] = paged('datasets', DATASETS, 9);
  const rows = page.map((d) => {
    const have = installed.get(d.id);
    const actions = d.bundled
      ? (desktop && have ? button('dataset-open', t('env.openFolder'), 'folderOpen', 'small', d.id) : '')
      : !desktop ? '' : have
        ? `${button('dataset-open', t('env.openFolder'), 'folderOpen', 'small', d.id)}${button('dataset-install', t('env.reinstall'), 'reinstall', 'small', d.id, busy ? 'disabled' : '')}${button('dataset-remove', t('env.remove'), 'trash', 'small danger', d.id, busy ? 'disabled' : '')}`
        : button('dataset-install', t('env.download'), 'download', 'small primary', d.id, busy ? 'disabled' : '');
    const state_ = d.bundled ? badge('ok', t('env.builtIn'), 'check') : have ? badge('ok', t('env.installed'), 'check') : badge('muted', desktop ? t('env.notInstalled') : t('env.desktopOnly'));
    return `<div class="model-row ${d.bundled || have ? 'installed' : ''}" title="${escapeHtml(d.url || d.id)}">
      ${icon(taskIcon(d.task), 'icon big')}
      <div class="model-name"><b>${escapeHtml(d.id)}</b><small class="muted">${escapeHtml(`${t(`task.${d.task}`)} · ${t('env.images', { n: d.images })} · ${t('env.classes', { n: d.classes })}`)}</small></div>
      <span class="model-size muted">${escapeHtml(d.bytes ? sizeText(d.bytes) : t('env.builtIn'))}</span>
      <span class="model-state">${state_}</span>
      <div class="env-actions">${actions}</div>
    </div>`;
  }).join('');
  return `${desktop ? '' : `<p class="muted env-note">${icon('info')}${escapeHtml(t('env.webDatasets'))}</p>`}${envProgressHtml()}<div class="model-list">${rows}</div>
    <div class="row model-foot"><span class="muted">${escapeHtml(t('env.datasetCount', { total: DATASETS.length, installed: installed.size }))}</span><span class="grow"></span>${pager}</div>`;
}
function recentRows(list, { compact = false, folders = false, start = 0 } = {}) {
  if (!list.length) return `<div class="row empty">${icon('info')}<span>${escapeHtml(t(folders ? 'recent.noFolders' : 'recent.empty'))}</span></div>`;
  return list.map((item, index) => {
    const missing = state.exists[item.path] === false;
    const name = item.path.split(/[\\/]/).pop() || item.path;
    return `<div class="row recent-row ${missing ? 'missing' : ''}" data-path="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}">
      <span class="row-label"><b class="recent-index">${start + index + 1}</b>${icon(folders ? 'folder' : ({ image: 'picture', video: 'video', model: 'model', dataset: 'dataset', folder: 'folder' }[item.kind] ?? 'file'))}<span class="recent-name">${escapeHtml(name)}</span></span>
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

// ───────────────────────── settings › shortcuts (the list comes from the main window: app.js SHORTCUTS)

function settingsShortcuts() {
  const all = Array.isArray(P().shortcuts) ? P().shortcuts : [];
  const [list, pager] = paged('shortcuts', all, 30);
  return `<div class="shortcut-grid">${list.map((item) => `<div class="shortcut-row" title="${escapeHtml(item.label)}">${icon(item.icon)}<span>${escapeHtml(String(item.label).replace(/…$/, ''))}</span><kbd>${escapeHtml(item.keys)}</kbd></div>`).join('')}</div>${pager ? `<div class="row">${pager}</div>` : ''}`;
}

// ───────────────────────── about

async function renderAbout() {
  if (!state.info) state.info = await native.appInfo().catch((error) => ({ name: 'MyYOLOWorks', version: VERSION, error: native.errorText(error) }));
  const info = state.info;
  const date = info.buildDate ? dateTimeText(new Date(info.buildDate)) : '-';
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
      ${shownItems.length ? `<ul class="confirm-items">${shownItems.map((item) => `<li title="${escapeHtml(item)}">${icon('file')}<span>${escapeHtml(item || '—')}</span></li>`).join('')}${items.length > shownItems.length ? `<li>… +${items.length - shownItems.length}</li>` : ''}</ul>` : ''}
    </div>`,
    foot: `<span class="grow"></span>${(p.buttons ?? [{ id: 'ok', label: t('common.ok'), primary: true }]).map((b) => `<button class="button ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-action="choice" data-value="${escapeHtml(b.id)}" title="${escapeHtml(b.label)}">${b.icon ? icon(b.icon) : ''}<span>${escapeHtml(b.label)}</span></button>`).join('')}`,
  });
  fitHeight();
  root.querySelector('.button.primary')?.focus();
  ready();
}

function renderWelcome() {
  root.innerHTML = frame({
    glyph: 'sparkles', title: t('welcome.title'),
    body: `<div class="welcome">
      <div class="about-top"><img class="about-icon small" src="${appIcon}" alt="" /><div><div class="about-name">MyYOLOWorks <span class="about-version">v${escapeHtml(VERSION)}</span></div><p class="about-description">${escapeHtml(t('welcome.text'))}</p></div></div>
      <ul class="welcome-list">
        <li>${icon('taskDetect')}<span>${escapeHtml(t('welcome.point1'))}</span></li>
        <li>${icon('video')}<span>${escapeHtml(t('welcome.point2'))}</span></li>
        <li>${icon('train')}<span>${escapeHtml(t('welcome.point3'))}</span></li>
        <li>${icon('package')}<span>${escapeHtml(t('welcome.point4'))}</span></li>
      </ul>
      <label class="welcome-again" title="${escapeHtml(t('welcome.showAtStartTip'))}"><input type="checkbox" data-toggle="showWelcome" ${s().showWelcome ? 'checked' : ''} /><span>${escapeHtml(t('welcome.showAtStart'))}</span></label>
    </div>`,
    foot: `${button('choice', t('welcome.later'), 'close', '', 'later')}<span class="grow"></span>${button('choice', t('welcome.guide'), 'tutorialDoc', '', 'guide')}${button('choice', t('welcome.demo'), 'play', 'primary', 'demo')}`,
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
  const percent = Number.isFinite(progress?.fraction) ? Math.round(progress.fraction * 100) : progress?.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;
  const bytes = progress && progress.total > 1000;
  const text = progress?.text ? progress.text : progress?.total ? (bytes ? t('progress.bytes', { done: formatBytes(progress.done), total: formatBytes(progress.total) }) : t('progress.steps', { done: progress.done, total: progress.total })) : t('progress.wait');
  root.innerHTML = frame({
    glyph: 'hourglass', title: p.title ?? t('progress.wait'),
    body: `<div class="progress-view">
      <div class="row">${icon('file')}<span class="path" title="${escapeHtml(p.name ?? '')}">${escapeHtml(p.name ?? '')}</span></div>
      <div class="progress-bar ${percent == null ? 'indeterminate' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent ?? 0}"><i style="width:${percent ?? 30}%"></i></div>
      <div class="row muted"><span id="progress-text" class="path" title="${escapeHtml(text)}">${escapeHtml(text)}</span><span class="grow"></span><b id="progress-percent">${percent == null ? '' : `${percent}%`}</b>${p.cancellable ? button('progress-cancel', t('common.stop'), 'stop', 'small danger') : ''}</div>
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

// ───────────────────────── prompt (a name)

function renderPrompt() {
  const p = P();
  const suggestions = Array.isArray(p.suggestions) ? p.suggestions.filter((v) => typeof v === 'string').slice(0, 10) : [];
  if (!state.draft) state.draft = { value: p.value ?? '' };
  root.innerHTML = frame({
    glyph: p.icon ?? 'edit', title: p.title ?? '',
    body: `<div class="editor">${row(p.icon ?? 'edit', p.label ?? '', `<input type="text" data-draft="value" value="${escapeHtml(state.draft.value)}" aria-label="${escapeHtml(p.label ?? '')}"${p.placeholder ? ` placeholder="${escapeHtml(p.placeholder)}"` : ''}${suggestions.length ? ' list="prompt-suggestions"' : ''} spellcheck="false" />`)}${suggestions.length ? `<datalist id="prompt-suggestions">${suggestions.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('')}</datalist>` : ''}</div>`,
    foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('prompt-apply', t('common.ok'), 'check', 'primary')}`,
  });
  fitHeight();
  const input = root.querySelector('[data-draft="value"]');
  input?.focus();
  input?.select();
  ready();
}

// ───────────────────────── print
// Two kinds of job, previewed here and printed from this window's own page (never the main window, never
// the browser's print dialog when the system has printers): the picture with its results as SVG sheets,
// or a document ({ html }: the user's guide, the tutorial) laid out on sheets of HTML (print/html.js).

const PX_PER_MM = MM;
const svgText = (value) => escapeHtml(value);
/** A document (HTML) job rather than a picture with results. */
const isHtmlPrint = () => typeof P().html === 'string';
/** Documents keep their own page setup apart from the results'. */
const printKey = () => (isHtmlPrint() ? `${PRINT_KEY}.doc` : PRINT_KEY);
/** Options that change where a document's sheets break. */
const HTML_LAYOUT_KEYS = ['paper', 'orientation', 'margin', 'scale', 'header', 'footer'];

function printSetup() {
  if (!state.print) {
    let saved = {};
    try { saved = JSON.parse(globalThis.localStorage?.getItem(printKey()) ?? '{}') ?? {}; } catch { /* defaults */ }
    if (typeof saved.title === 'string' && saved.headerText == null) saved.headerText = saved.title;
    state.print = { ...defaultPrintOptions(), ...saved };
    if (!PAPERS.includes(state.print.paper)) state.print.paper = 'A4';
    if (!(state.print.margin in MARGINS)) state.print.margin = 'normal';
    state.print.scale = Math.min(200, Math.max(30, Number(state.print.scale) || 100));
  }
  return state.print;
}

let htmlWork = 0;
/** Lays the document out on sheets (options changed); a layout still in flight for older options is dropped. */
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

/** The rows of the result table: [header, ...rows]. */
function printRows(record) {
  if (!record) return [[], []];
  if (record.task === 'classify') return [['#', t('print.col.class'), t('print.col.confidence')], (record.top5 ?? []).map((x, i) => [i + 1, x.name, `${(x.confidence * 100).toFixed(1)}%`])];
  const head = ['#', t('print.col.class'), t('print.col.confidence'), 'x1', 'y1', 'x2', 'y2'];
  const track = (record.objects ?? []).some((o) => o.track != null);
  if (track) head.push(t('print.col.track'));
  return [head, (record.objects ?? []).map((o, i) => [i + 1, o.name, `${(o.confidence * 100).toFixed(1)}%`, o.box.x1, o.box.y1, o.box.x2, o.box.y2, ...(track ? [o.track ?? ''] : [])])];
}

function printLayout() {
  if (isHtmlPrint()) return state.htmlLayout ?? { pages: [], count: 0, paper: paperOf(printSetup()) };
  return resultSheets();
}

/** Result sheets as SVG (millimetre units): the picture and summary on the first, the table across as many as it needs. */
function resultSheets() {
  const o = printSetup();
  const p = P();
  const rec = p.record ?? null;
  const { width: w, height: h } = paperOf(o);
  // Text never sits on the paper's very edge, even without margins.
  const m = Math.max(4, MARGINS[o.margin] ?? 12);
  const inner = { x: m, y: m, w: w - 2 * m, h: h - 2 * m };
  const [head, rows] = o.table ? printRows(rec) : [[], []];
  const rowH = 6;
  const pages = [];
  let page = null;
  let y = 0;
  const begin = () => { page = []; pages.push(page); y = inner.y; };
  const footerH = o.footer ? 8 : 0;
  const bottom = inner.y + inner.h - footerH;
  begin();
  if (o.header) {
    const title = o.headerText || rec?.image || 'MyYOLOWorks';
    page.push(`<text x="${inner.x}" y="${y + 6}" font-size="6" font-weight="700">${svgText(title)}</text>`);
    page.push(`<text x="${inner.x + inner.w}" y="${y + 6}" font-size="3.4" text-anchor="end" fill="#555">${svgText([p.model, rec?.task ? t(`task.${rec.task}`) : ''].filter(Boolean).join(' · '))}</text>`);
    page.push(`<line x1="${inner.x}" y1="${y + 9}" x2="${inner.x + inner.w}" y2="${y + 9}" stroke="#999" stroke-width=".3"/>`);
    y += 13;
  }
  if (p.image && rec) {
    const room = o.table && rows.length ? Math.min(inner.h * 0.62, bottom - y - 30) : bottom - y - 16;
    const scale = Math.min(inner.w / rec.width, room / rec.height);
    const iw = rec.width * scale;
    const ih = rec.height * scale;
    page.push(`<image href="${p.image}" x="${inner.x + (inner.w - iw) / 2}" y="${y}" width="${iw}" height="${ih}" preserveAspectRatio="xMidYMid meet"/>`);
    page.push(`<rect x="${inner.x + (inner.w - iw) / 2}" y="${y}" width="${iw}" height="${ih}" fill="none" stroke="#bbb" stroke-width=".3"/>`);
    y += ih + 6;
    const count = rec.task === 'classify' ? (rec.top5?.[0] ? `${rec.top5[0].name} ${(rec.top5[0].confidence * 100).toFixed(1)}%` : '') : t('print.objects', { n: rec.objects?.length ?? 0 });
    const speed = rec.speed ? t('print.speed', { ms: (rec.speed.preprocess + rec.speed.inference + rec.speed.postprocess).toFixed(1) }) : '';
    page.push(`<text x="${inner.x}" y="${y}" font-size="3.6">${svgText([`${rec.width}×${rec.height}`, count, speed].filter(Boolean).join(' · '))}</text>`);
    y += 6;
  }
  if (head.length) {
    const widths = head.map((_, i) => (i === 0 ? 0.07 : i === 1 ? 0.3 : (0.63 / (head.length - 2))));
    const xs = widths.reduce((acc, wi, i) => { acc.push(i ? acc[i - 1] + widths[i - 1] * inner.w : inner.x); return acc; }, []);
    const headRow = () => {
      page.push(`<rect x="${inner.x}" y="${y}" width="${inner.w}" height="${rowH}" fill="#e8ecf3"/>`);
      head.forEach((cell, i) => page.push(`<text x="${xs[i] + 1.5}" y="${y + 4.2}" font-size="3.2" font-weight="700">${svgText(cell)}</text>`));
      y += rowH;
    };
    if (y + rowH * 2 > bottom) begin();
    headRow();
    rows.forEach((cells, r) => {
      if (y + rowH > bottom) { begin(); headRow(); }
      if (r % 2) page.push(`<rect x="${inner.x}" y="${y}" width="${inner.w}" height="${rowH}" fill="#f6f7f9"/>`);
      cells.forEach((cell, i) => page.push(`<text x="${xs[i] + 1.5}" y="${y + 4.2}" font-size="3.2">${svgText(cell)}</text>`));
      y += rowH;
    });
  }
  const total = pages.length;
  const footer = (i) => `<text x="${inner.x}" y="${h - m + 1}" font-size="3" fill="#777">${svgText(o.footerText || 'MyYOLOWorks')}</text><text x="${inner.x + inner.w}" y="${h - m + 1}" font-size="3" text-anchor="end" fill="#777">${svgText(t('print.sheetOf', { n: i + 1, total }))}</text>`;
  return {
    paper: { width: w, height: h },
    count: total,
    pages: pages.map((items, i) => ({
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${(w * PX_PER_MM).toFixed(1)}" height="${(h * PX_PER_MM).toFixed(1)}" viewBox="0 0 ${w} ${h}" font-family="sans-serif" fill="#111"><rect width="${w}" height="${h}" fill="#fff"/>${items.join('')}${o.footer ? footer(i) : ''}</svg>`,
    })),
  };
}

function renderPrint() {
  const o = printSetup();
  const p = P();
  const html = isHtmlPrint();
  if (html && !state.htmlLayout && !state.htmlBusy) relayoutHtml();
  const layout = printLayout();
  const loading = html && !state.htmlLayout;
  state.page = Math.max(0, Math.min(state.page, layout.pages.length - 1));
  const page = layout.pages[state.page];
  const meta = { title: p.title ?? '', date: new Date().toLocaleDateString(L() === 'en' ? 'en-US' : 'ko-KR'), pageLabel: (n, total) => t('print.sheetOf', { n, total }) };
  const check = (key, label, glyph) => row(glyph, label, `<label class="switch-wrap" title="${escapeHtml(label)}"><input type="checkbox" data-print-toggle="${key}" ${o[key] ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
  const text = (key, label, placeholder) => row('edit', label, `<input type="text" data-print-text="${key}" value="${escapeHtml(o[key] ?? '')}" placeholder="${escapeHtml(placeholder)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" />`);
  // The printers are asked for once; until then, and without any, the system dialog prints.
  if (!state.printers) {
    state.printers = { printers: [], defaultPrinter: '' };
    native.listPrinters().then((list) => { state.printers = list; if (list.printers.length) render(); }).catch(() => {});
  }
  const { printers, defaultPrinter } = state.printers;
  const section = (glyph, title, rows) => `<section class="print-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${rows.join('')}</section>`;
  const empty = loading ? t('print.laying') : t(html ? 'print.emptyDoc' : 'print.empty');
  root.innerHTML = frame({
    glyph: 'print', title: t('print.title'),
    body: `<div class="print-view">
      <div class="print-options">
        <div class="print-column">
        ${section('print', t('print.printer'), [
          // The section is already titled "Printer": the list comes without a second "Printer" label.
          printers.length ? `<div class="row print-printer-row" title="${escapeHtml(t('print.printer'))}"><span class="row-control">${select('data-print', 'printer', [['', t('print.defaultPrinter', { name: defaultPrinter || '-' }), 'print'], ...printers.map((name) => [name, name, 'print'])], printers.includes(o.printer) ? o.printer : '', t('print.printer'))}</span></div>` : row('info', '', `<span class="muted">${escapeHtml(t('print.systemDialog'))}</span>`),
          printers.length ? row('copy', t('print.copies'), numberField('print:copies', o.copies, 1, 99, 1, '', t('print.copies'))) : '',
          row('info', t('print.summary'), `<span class="muted" id="print-summary">${escapeHtml(loading ? t('print.laying') : t('print.sheets', { n: layout.count }))}</span>`),
        ])}
        ${section('pageSetup', t('print.tabPage'), [
          row('file', t('print.paper'), select('data-print', 'paper', PAPERS.map((paper) => [paper, paper]), o.paper, t('print.paper'))),
          row('pageSetup', t('print.orientation'), segmented('orientation', [['portrait', t('print.portrait')], ['landscape', t('print.landscape')]], o.orientation, 'data-print-segment')),
          row('fitPage', t('print.margin'), segmented('margin', Object.keys(MARGINS).map((key) => [key, t(`print.margin.${key}`)]), o.margin, 'data-print-segment')),
          html ? row('zoomIn', t('print.scale'), numberField('print:scale', o.scale, 30, 200, 10, '%', t('print.scale'))) : '',
        ])}
        ${section('notes', t('print.contents'), [
          check('header', t('print.header'), 'notes'),
          text('headerText', t('print.headerText'), html ? (p.title ?? '') : (p.record?.image ?? 'MyYOLOWorks')),
          html ? '' : check('table', t('print.table'), 'csvFile'),
          check('footer', t('print.footer'), 'pageSetup'),
          text('footerText', t('print.footerText'), 'MyYOLOWorks'),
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
@media print { .print-sheet .print-page { width: ${layout.paper.width}mm; height: ${layout.paper.height - 0.5}mm; } .print-sheet .print-page svg { width: 100%; height: 100%; } }`;
  if (html && layout.count) {
    // The sheets of a document are elements (each with the document in a shadow root), not markup.
    const stage = root.querySelector('.preview-stage');
    stage.dataset.width = String(layout.paper.width * PX_PER_MM);
    stage.dataset.height = String(layout.paper.height * PX_PER_MM);
    stage.append(makeHtmlSheet(layout, state.page, o, meta));
    root.querySelector('.print-sheet').append(...layout.pages.map((_, index) => makeHtmlSheet(layout, index, o, meta)));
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
  if ('scale' in patch) patch.scale = Math.min(200, Math.max(30, Number(patch.scale) || 100));
  state.print = { ...before, ...patch };
  try { globalThis.localStorage?.setItem(printKey(), JSON.stringify(state.print)); } catch { /* not kept */ }
  // A document is laid out again only when the sheets' size or the header and footer strips change.
  if (isHtmlPrint() && HTML_LAYOUT_KEYS.some((key) => key in patch && patch[key] !== before[key])) { htmlWork++; state.htmlLayout = null; state.htmlBusy = false; }
  render();
}

async function doPrint() {
  try {
    const layout = printLayout();
    if (!layout.count) return;
    const o = printSetup();
    const job = { printer: state.printers?.printers.includes(o.printer) ? o.printer : '', copies: o.copies ?? 1, widthMm: layout.paper.width, heightMm: layout.paper.height };
    if (window.__myyoloworksPrintHook) window.__myyoloworksPrintHook(layout, job);
    else if (state.printers?.printers.length) await native.printDirect(job);
    else await native.printWindow();
    action('printed');
  } catch (error) {
    action('report-error', { titleKey: 'error.print', message: native.errorText(error), context: 'print' });
  }
}

// ───────────────────────── events

root.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action], [data-setting], .menu-item, [data-print-segment]');
  if (!target || target.disabled) return undefined;
  if (target.classList.contains('menu-item')) return chooseMenu(target.dataset.id, target);
  if (target.dataset.setting) {
    const key = target.dataset.setting;
    const raw = target.dataset.value;
    return update({ [key]: typeof s()[key] === 'number' ? Number(raw) : raw });
  }
  if (target.dataset.printSegment) return changePrint({ [target.dataset.printSegment]: target.dataset.value });
  const value = target.dataset.value;
  switch (target.dataset.action) {
    case 'close':
      if (kind === 'menu') return chooseMenu(null);
      return close(kind === 'confirm' || kind === 'welcome' || kind === 'progress' ? { choice: 'cancel' } : null);
    case 'tab': state.tab = value; return render();
    case 'fx-play': return playFxPreview(value);
    case 'fx-reset-popups': return update({ popupTransitionKinds: {} });
    case 'tabs-scroll': return scrollPopupTabs(Number(value));
    case 'pager': { const [name, step] = [value.slice(0, value.lastIndexOf(':')), value.slice(value.lastIndexOf(':') + 1)]; state.pager[name] = (state.pager[name] ?? 0) + Number(step); return render(); }
    case 'choice': return close({ choice: value });
    case 'progress-cancel': target.disabled = true; return result({ choice: 'cancel' });
    case 'reset-settings': {
      const keep = { backgroundImage: s().backgroundImage, backgroundName: s().backgroundName, lastDirectory: s().lastDirectory, language: s().language, tutorialOffered: true, tutorialDone: s().tutorialDone, lastModel: s().lastModel, pythonMode: s().pythonMode, pythonPath: s().pythonPath, torchVariant: s().torchVariant };
      return update({ ...defaultSettings(s().language), ...keep });
    }
    case 'choose-background': return action('choose-background');
    case 'clear-background': return action('clear-background');
    case 'shuffle-background': return action('shuffle-background');
    case 'open-doc': return action('open-doc', { doc: value });
    case 'show-start': return action('show-start');
    case 'open-recent': await action('open-recent', { path: value }); return kind === 'recent' ? close() : undefined;
    case 'open-folder': await action('open-folder', { path: value }); return kind === 'recent' ? close() : undefined;
    case 'remove-recent': storeRecent(globalThis.localStorage, removeRecent(loadRecent(globalThis.localStorage), value)); return render();
    case 'remove-folder': storeRecentDirs(globalThis.localStorage, removeRecent(loadRecentDirs(globalThis.localStorage), value)); return render();
    case 'clear-recent': storeRecent(globalThis.localStorage, []); return render();
    case 'clear-folders': storeRecentDirs(globalThis.localStorage, []); return render();
    // packages, models, datasets: the main window does the work and sends the state back (env-status, env-progress)
    case 'env-refresh': return action('env-request');
    case 'env-install': state.envProgress = { text: t('progress.wait'), fraction: null }; render(); return action('env-install', { step: value });
    case 'env-remove': return action('env-remove', { step: value });
    case 'env-cancel': return action('env-cancel');
    case 'env-open-folder': return action('env-open-folder');
    case 'env-choose-python': return action('env-choose-python');
    case 'model-install': return action('model-install', { id: value });
    case 'model-download': return action('model-download', { id: value });
    case 'model-remove': return action('model-remove', { id: value });
    case 'model-load': return action('model-load', { key: value });
    case 'model-forget': return action('model-forget', { name: value });
    case 'model-cache': return action('model-cache', { files: BUNDLED_MODELS.map((b) => `models/${b.file}`) });
    case 'dataset-install': return action('dataset-install', { id: value });
    case 'dataset-remove': return action('dataset-remove', { id: value });
    case 'dataset-open': return action('dataset-open', { id: value });
    case 'copy-error':
      try { await copyText(errorReport()); state.copied = true; render(); } catch (error) { root.querySelector('#copy-state').textContent = `${t('error.copyFailed')}: ${native.errorText(error)}`; }
      return undefined;
    case 'copy-about':
      return copyText([...root.querySelectorAll('#about-rows dt')].map((dt) => `${dt.textContent.trim()}: ${dt.nextElementSibling.textContent.trim()}`).join('\n')).then(() => action('notice', { kind: 'success', text: t('error.copied') }));
    case 'page': state.page += Number(value); return render();
    case 'print': return doPrint();
    case 'use-custom': return update({ theme: CUSTOM });
    case 'copy-theme': { const from = resolveTheme(s().theme === CUSTOM ? 'light' : s().theme, prefersDark(), s().customTheme); return update({ customTheme: customFrom(from) }); }
    case 'prompt-apply': return close({ value: state.draft?.value ?? '' });
    default: return undefined;
  }
});

root.addEventListener('change', (event) => {
  const target = event.target;
  if (target.dataset.toggle) return update({ [target.dataset.toggle]: target.checked });
  if (target.dataset.popupFx) {
    const own = { ...(s().popupTransitionKinds ?? {}) };
    if (target.value === POPUP_DEFAULT) delete own[target.dataset.popupFx]; else own[target.dataset.popupFx] = target.value;
    update({ popupTransitionKinds: own });
    return requestAnimationFrame(() => playFxPreview('popup', target.dataset.popupFx));
  }
  if (target.dataset.select) { const key = target.dataset.select; return update({ [key]: typeof s()[key] === 'number' ? Number(target.value) : target.value }); }
  if (target.dataset.customColor) return update({ customTheme: { ...s().customTheme, [target.dataset.customColor]: target.value }, theme: CUSTOM });
  if ('customDark' in target.dataset) return update({ customTheme: { ...s().customTheme, dark: target.checked }, theme: CUSTOM });
  if (target.dataset.settingText) return update({ [target.dataset.settingText]: target.value.trim() });
  if (target.dataset.printToggle) return changePrint({ [target.dataset.printToggle]: target.checked });
  if (target.dataset.print) return changePrint({ [target.dataset.print]: target.value });
  if (target.dataset.printText) return changePrint({ [target.dataset.printText]: target.value });
  return undefined;
});

root.addEventListener('input', (event) => {
  const target = event.target;
  if (target.dataset.draft && state.draft) state.draft[target.dataset.draft] = target.value;
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    // A menu: Esc closes the innermost open submenu first.
    if (kind === 'menu') { if (!closeInnermostSubmenu()) chooseMenu(null); }
    else if (kind !== 'progress') close(kind === 'confirm' || kind === 'welcome' ? { choice: 'cancel' } : null);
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
  if (event.key === 'Enter' && kind === 'prompt' && event.target.matches?.('input[type="text"]')) {
    event.preventDefault();
    root.querySelector('[data-action="prompt-apply"]')?.click();
  }
});
document.addEventListener('contextmenu', (event) => {
  if (!event.target.closest('textarea, input')) event.preventDefault();
});

/**
 * The main window (undecorated) can take the activation back by itself right after a menu got it.
 * Such a loss of focus (the main window got the focus without a click or key there — app.js trackMaximized
 * records both) is undone: the menu takes the focus again and stays open.
 */
function regainedFromMain(lostAt) {
  if (!desktop) return false;
  const time = (key) => { try { return Number(globalThis.localStorage?.getItem(key)) || 0; } catch { return 0; } };
  if (time('myyoloworks.main.focus') < lostAt - 100 || time('myyoloworks.main.input') >= lostAt - 400) return false;
  window.focus();
  native.invoke('popup_ready').catch(() => {});
  return true;
}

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
    if (kind !== 'menu') render();
  } else if ((event.key === RECENT_KEY || event.key === RECENT_DIRS_KEY) && (kind === 'recent' || state.tab === 'recent')) {
    render();
  }
});

/** Redraws a settings page of the environment without losing the scroll of the list. */
function renderEnvPage() {
  if (kind !== 'settings' || !['packages', 'models', 'datasets'].includes(state.tab)) return;
  render();
}

function onHostMessage(message) {
  if (message?.type === 'progress') {
    state.progress = message;
    if (kind === 'progress') render();
  } else if (message?.type === 'done' && kind === 'progress') {
    state.progress = state.progress ? { ...state.progress, done: state.progress.total } : null;
    render();
  } else if (message?.type === 'env-status' && kind === 'settings') {
    state.status = message.status ?? null;
    // The work ended (the main window sends the state again when it does).
    if (state.envProgress && !message.status?.job) state.envProgress = null;
    renderEnvPage();
  } else if (message?.type === 'env-progress' && kind === 'settings') {
    state.envProgress = { text: message.text ?? '', fraction: Number.isFinite(message.fraction) ? message.fraction : null, done: Boolean(message.done) };
    if (kind === 'settings' && ['packages', 'models', 'datasets'].includes(state.tab)) {
      // Only the bar and its text when it is there already (the buttons keep their focus).
      const bar = root.querySelector('.env-progress');
      if (bar && !state.envProgress.done) {
        const percent = state.envProgress.fraction == null ? null : Math.round(state.envProgress.fraction * 100);
        bar.querySelector('.progress-bar').classList.toggle('indeterminate', percent == null);
        bar.querySelector('.progress-bar i').style.width = `${percent ?? 30}%`;
        bar.querySelector('.env-progress-text').textContent = state.envProgress.text || t('progress.wait');
        bar.querySelector('b').textContent = percent == null ? '' : `${percent}%`;
      } else renderEnvPage();
    }
  } else if (message?.type === 'refresh') {
    refresh();
  } else if (message?.type === 'menu-closed' && kind === 'menu' && message.at === P().at) {
    // Hidden by the main window (its dropdown arrow pressed again, all popups closed).
    menuOpen = false;
    clearTimeout(menuTimer);
  }
}

function refresh() {
  state.params = popupParams(kind);
  state.settings = loadSettings(globalThis.localStorage);
  state.tab = state.params.tab ?? 'general';
  state.themeGroup = state.params.themeGroup ?? null;
  state.status = state.params.status ?? null;
  state.envAsked = false;
  state.copied = false;
  state.progress = null;
  state.page = 0;
  state.pager = {};
  state.draft = null;
  state.print = null;
  state.printDoc = null;
  state.htmlLayout = null;
  state.htmlBusy = false;
  htmlWork++;
  applyLook();
  render();
  revealThemeGroup();
  reshow();
}

/**
 * Opened for one theme group (the theme menu's "Custom theme settings…"): show that section of Appearance.
 * Opened from a family tile of the start page on the web: show the model library (below the bundled models).
 */
function revealThemeGroup() {
  if (kind === 'settings' && !desktop && state.tab === 'models' && state.params?.family) {
    requestAnimationFrame(() => root.querySelector('.model-catalogue')?.scrollIntoView({ block: 'start' }));
  }
  if (kind !== 'settings' || !state.themeGroup) return;
  const group = state.themeGroup;
  state.themeGroup = null;
  requestAnimationFrame(() => root.querySelector(`[data-theme-section="${group}"]`)?.scrollIntoView({ block: 'start' }));
}

if (desktop) {
  // Tauri delivers an event sent to one window (emit_to "popup-menu") to the listeners of every window, so
  // each popup keeps only its own: opening the theme menu used to redraw the welcome popup from scratch.
  native.listen('popup-message', (message) => { if (message?.to === kind) onHostMessage(message); });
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
    if (event.origin === location.origin && event.data?.myyoloworksHost) onHostMessage(event.data);
  });
}
window.addEventListener('resize', () => { if (kind === 'print') fitPreview(); });

applyLook();
render();
revealThemeGroup();

// Test hook (E2E): state and actions of this popup.
window.__myyoloworksPopup = { kind, state, render, close, errorReport, printLayout, refresh, showing: () => Boolean(showing), played: () => [...played] };
