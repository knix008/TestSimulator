// Popup windows. Each runs this page in its own OS window (desktop, label "popup-<kind>") or in a
// frame (web build, tutorial: ?popup=<kind>). Every popup has a fixed size (platform/popups.js POPUPS)
// chosen so its content fits; long lists scroll inside their own box or are paged.
//
// The popups talk to the main window with messages (platform/popups.js): `result` closes the request
// with a value, `action` asks the main window to do something while the popup stays open. The main
// window answers some actions with host messages (search results, template previews, workspace data,
// the trash list). Settings are written straight to localStorage; the main window follows them.
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import appIcon from '../assets/icon-256.png';
import { loadRecent, MAX_RECENT, removeRecent, storeRecent } from './domain/recent.js';
import {
  ANIMATIONS, ANIMATION_INTERVALS, BACKGROUND_FITS, BACKGROUND_KINDS, BACKUP_INTERVALS, DATE_STYLES, DB_DEFAULT_PORTS, DB_KINDS, DB_NAMES, defaultSettings, FONT_SIZE, FONT_STYLES, FONT_WEIGHTS,
  HISTORY_INTERVALS, loadSettings, PAGE_FONTS, PAPERS as PAPER_IDS, PEEK_MODES, PRINT_KEY, RECENT_KEY, STORAGE_KEY, storeSettings, SYNC_INTERVALS, usesDbServer, ZOOM,
} from './domain/settings.js';
import { EMOJI_GROUP_ICONS, EMOJI_GROUPS, EMOJIS, randomEmoji, searchEmoji } from './domain/emoji.js';
import { timeAgo } from './domain/dates.js';
import { AI_DEFAULTS, AI_MODELS, AI_PROVIDERS, complete as aiComplete, listModels as aiListModels, loadAiSettings, OLLAMA_URL, OPENAI_URL, saveAiSettings } from './domain/ai.js';
import { formatBytes, getLanguage, setLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import * as native from './platform/native.js';
import { POPUPS, popupParams } from './platform/popups.js';
import { applyFont, applyTheme, contrast, CUSTOM, CUSTOM_KEYS, customFrom, DARK_THEMES, LIGHT_THEMES, resolveTheme, SYSTEM, themeName } from './themes.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { defaultPrintOptions, layoutPages, makeSheet, MARGINS, pagesInRange, picturesLoaded, RANGES, splitDocument } from './print/render.js';

const desktop = native.isDesktop();
const appWindow = desktop ? getCurrentWindow() : null;
const kind = new URLSearchParams(location.search).get('popup') ?? (desktop ? appWindow.label.replace(/^popup-/, '') : 'settings');
const root = document.querySelector('#app');
document.title = `popup-${kind}`;
document.documentElement.classList.add(`popup-kind-${kind}`);

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';
const BUILD_DATE = typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '';
const BUILD_COMMIT = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '';
const RECENT_EMOJI_KEY = 'myconcept.recentEmoji';

// ───────────────────────── bridge to the main window

function send(type, data) {
  if (desktop) return native.emitTo('main', 'popup-message', { kind, type, data }).catch(() => {});
  globalThis.parent?.postMessage({ myconcept: true, kind, type, data }, location.origin);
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
  page: 0,
  pager: {},
  draft: null,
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
  state.settings = { ...state.settings, ...patch };
  storeSettings(globalThis.localStorage, state.settings);
  applyLook();
  render();
}

window.addEventListener('error', (event) => action('report-error', { message: String(event.error?.message ?? event.message), detail: String(event.error?.stack ?? ''), context: `popup-${kind}` }));
window.addEventListener('unhandledrejection', (event) => action('report-error', { message: native.errorText(event.reason), detail: String(event.reason?.stack ?? ''), context: `popup-${kind}` }));

// ───────────────────────── building blocks

let osTitle = '';
function setOsTitle(title) {
  if (!desktop || !title || title === osTitle) return;
  osTitle = title;
  appWindow.setTitle(`${title} — MyConcept v${VERSION}`).catch(() => {});
}

function frame({ glyph, title, body, foot = '', tabs = '' }) {
  setOsTitle(title);
  return `<div class="popup popup-${kind}" role="dialog" aria-labelledby="popup-title">
    <header class="popup-head" data-window-drag data-drag-region>
      <h2 id="popup-title" data-window-drag>${icon(glyph)}<span data-window-drag>${escapeHtml(title)}</span></h2>
      <button class="window-button close popup-close x-close" data-action="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button>
    </header>
    ${tabs}
    <div class="popup-body">${body}</div>
    ${foot ? `<footer class="popup-foot">${foot}</footer>` : ''}
  </div>`;
}

const button = (actionName, label, glyph = '', extra = '', value = '', attrs = '') =>
  `<button class="button ${extra}" data-action="${actionName}" ${value !== '' ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(label)}" ${attrs}>${glyph ? icon(glyph) : ''}<span>${escapeHtml(label)}</span></button>`;
const iconButton = (actionName, label, glyph, value = '', extra = '', attrs = '') =>
  `<button class="icon-button ${extra}" data-action="${actionName}" ${value !== '' ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${attrs}>${icon(glyph)}</button>`;

const withIcon = (control, glyph) => (glyph ? String(control).replace(/<select(?![^>]*data-icon=)/g, `<select data-icon="${glyph}"`) : control);
const row = (glyph, label, control, title = label, cls = '') => `<div class="row ${cls}" title="${escapeHtml(title)}"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${withIcon(control, glyph)}</span></div>`;

const numberField = (key, value, min, max, step, unit, label) => stepperHtml({
  key, value, min, max, step, unit, label,
  decreaseTip: t('stepper.decrease', { label }), increaseTip: t('stepper.increase', { label }),
});

const toggle = (key, label, glyph, checked = s()[key], attr = 'data-toggle') => row(glyph, label, `<label class="switch-wrap" title="${escapeHtml(label)}"><input type="checkbox" ${attr}="${key}" ${checked ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);

const segmented = (key, options, current, attr = 'data-setting') => `<span class="segmented" role="radiogroup">${options.map(([value, label, glyph, raw]) => `
  <button class="segment ${String(current) === String(value) ? 'active' : ''}" role="radio" aria-checked="${String(current) === String(value)}" ${attr}="${key}" data-value="${escapeHtml(value)}" title="${escapeHtml(label)}">${raw ?? (glyph ? icon(glyph) : '')}${escapeHtml(label)}</button>`).join('')}</span>`;

const select = (attrName, key, options, current, label, extra = '') => `<select ${attrName}="${key}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${extra}>${options.map(([value, text, glyph]) => `<option value="${escapeHtml(value)}"${glyph ? ` data-icon="${glyph}"` : ''} ${String(current) === String(value) ? 'selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select>`;

/** The flag of a language (Korea for ko, the UK for en); each drawing gets ids of its own. */
let flagCount = 0;
export function languageFlag(language) {
  flagCount += 1;
  return switchFlag(language === 'ko' ? 'en' : 'ko').replace(/flag-(uk|kr)-([a-z]+)/g, (m, a, b) => `flag-${a}-${b}-${flagCount}`);
}
const languageChoice = (key, current, attr = 'data-setting') => segmented(key, [['ko', '한국어', '', languageFlag('ko')], ['en', 'English', '', languageFlag('en')]], current, attr);

const tabsHtml = (list, current, actionName = 'tab') => `<nav class="tabs" role="tablist"><div class="tabs-strip">${list.map(([id, glyph, label]) => `
  <button class="tab ${current === id ? 'active' : ''}" role="tab" aria-selected="${current === id}" data-action="${actionName}" data-value="${id}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</div>
  <span class="tabs-nav">
    <button class="tabs-scroll" data-action="tabs-scroll" data-value="-1" title="${escapeHtml(t('tabs.left'))}" aria-label="${escapeHtml(t('tabs.left'))}">${icon('chevronLeft')}</button>
    <button class="tabs-scroll" data-action="tabs-scroll" data-value="1" title="${escapeHtml(t('tabs.right'))}" aria-label="${escapeHtml(t('tabs.right'))}">${icon('chevronRight')}</button>
  </span></nav>`;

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
  if (left) left.disabled = strip.scrollLeft <= 0;
  if (right) right.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
  root.querySelector('.tabs')?.classList.toggle('overflow', strip.scrollWidth > strip.clientWidth + 1);
}

function scrollPopupTabs(direction) {
  const strip = root.querySelector('.tabs-strip');
  if (!strip) return;
  strip.scrollLeft += direction * Math.max(120, strip.clientWidth * 0.6);
  state.tabScroll = strip.scrollLeft;
  updateTabsNav({ reveal: false });
}

function paged(name, items, perPage) {
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const page = Math.max(0, Math.min(pages - 1, state.pager[name] ?? 0));
  state.pager[name] = page;
  const pager = pages > 1 ? `<span class="pager"><button class="icon-button" data-action="pager" data-value="${name}:-1" title="${escapeHtml(t('common.prevPage'))}" aria-label="${escapeHtml(t('common.prevPage'))}" ${page === 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button><span>${page + 1} / ${pages}</span><button class="icon-button" data-action="pager" data-value="${name}:1" title="${escapeHtml(t('common.nextPage'))}" aria-label="${escapeHtml(t('common.nextPage'))}" ${page >= pages - 1 ? 'disabled' : ''}>${icon('chevronRight')}</button></span>` : '';
  return [items.slice(page * perPage, (page + 1) * perPage), pager, page * perPage];
}

/** A page icon: an emoji as text, an uploaded picture (iconUrl) as an image, else a page glyph. */
function pageIcon(item, fallback = 'pageText') {
  if (item?.iconUrl) return `<img class="page-icon-img" src="${escapeHtml(item.iconUrl)}" alt="" />`;
  const value = item?.icon;
  if (value && !/^(file:|https?:|data:)/.test(value)) return `<span class="page-emoji">${escapeHtml(value)}</span>`;
  if (value && /^(https?:|data:)/.test(value)) return `<img class="page-icon-img" src="${escapeHtml(value)}" alt="" />`;
  return icon(item?.kind === 'db' ? 'dbTable' : fallback);
}

/** Text with every word of `query` marked. */
function marked(text, query) {
  const plain = escapeHtml(text ?? '');
  const words = String(query ?? '').trim().split(/\s+/).filter(Boolean).map((w) => escapeHtml(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return plain;
  return plain.replace(new RegExp(`(${words.join('|')})`, 'gi'), '<mark>$1</mark>');
}

const dateTime = (ms) => (ms ? new Date(ms).toLocaleString(L() === 'en' ? 'en-US' : 'ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '');

function render() {
  try {
    ({
      settings: renderSettings, about: renderAbout, confirm: renderConfirm, error: renderError, progress: renderProgress, recent: renderRecent,
      print: renderPrint, menu: renderMenu, theme: renderThemePicker, welcome: renderWelcome, prompt: renderPrompt,
      search: renderSearch, emoji: renderEmoji, cover: renderCover, history: renderHistory, templates: renderTemplates,
      import: renderImport, export: renderExport, trash: renderTrash, shortcuts: renderShortcuts, workspace: renderWorkspace,
    })[kind]?.();
    alignRows();
    updateTabsNav();
  } catch (error) {
    action('report-error', { message: String(error?.message ?? error), detail: String(error?.stack ?? ''), context: `popup-${kind}` });
  }
}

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
  ['editor', 'edit', 'settings.editor'],
  ['workspace', 'workspace', 'settings.workspace'],
  ['database', 'database', 'settings.database'],
  ['api', 'plug', 'settings.api'],
  ['ai', 'aiSparkle', 'settings.ai'],
  ['recent', 'recent', 'settings.recent'],
  ['shortcuts', 'keyboard', 'settings.shortcuts'],
];

function renderSettings() {
  const body = {
    general: settingsGeneral, start: settingsStart, appearance: settingsAppearance, font: settingsFont, background: settingsBackground,
    editor: settingsEditor, workspace: settingsWorkspace, database: settingsDatabase, api: settingsApi, ai: settingsAi, recent: settingsRecent, shortcuts: settingsShortcuts,
  }[state.tab]?.() ?? settingsGeneral();
  root.innerHTML = frame({
    glyph: 'gear', title: t('settings.title'), tabs: tabsHtml(SETTINGS_TABS.map(([id, glyph, key]) => [id, glyph, t(key)]), state.tab),
    body: `<div class="settings-page settings-${state.tab}">${body}</div>`,
    foot: `${button('reset-settings', t('settings.reset'), 'refresh')}<span class="grow"></span>${button('close', t('common.done'), 'check', 'primary')}`,
  });
  if (state.tab === 'font' && !state.fonts && !state.fontError) loadFonts();
  if (state.tab === 'recent') checkRecent();
  ready();
}

function settingsGeneral() {
  return [
    row('globe', t('settings.language'), languageChoice('language', s().language)),
    toggle('restoreSession', t('settings.restoreSession'), 'refresh'),
    toggle('showStartPage', t('settings.showStartPage'), 'home'),
    toggle('confirmDelete', t('settings.confirmDelete'), 'trash'),
    toggle('statusClock', t('settings.statusClock'), 'clock'),
    toggle('showStatusBar', t('settings.statusBar'), 'statusBar'),
    row('zoomReset', t('settings.zoom'), numberField('zoom', s().zoom, ZOOM.min, ZOOM.max, ZOOM.step, '%', t('settings.zoom'))),
    row('folder', t('settings.lastDirectory'), `<span class="path" title="${escapeHtml(s().lastDirectory ?? '')}">${escapeHtml(s().lastDirectory ?? t('common.none'))}</span>`),
    row('tutorial', t('settings.tutorial'), button('start-tutorial', t('settings.tutorialStart'), 'play', 'small')),
  ].join('');
}

function settingsStart() {
  return [
    toggle('showStartPage', t('settings.showStartPage'), 'home'),
    toggle('showWelcome', t('settings.showWelcome'), 'bulb'),
    toggle('startShowRecent', t('settings.startShowRecent'), 'recent'),
    row('list', t('settings.startRecentCount'), numberField('startRecentCount', s().startRecentCount, 1, 12, 1, '', t('settings.startRecentCount'))),
    toggle('startShowTemplates', t('settings.startShowTemplates'), 'templates'),
    toggle('startShowBackground', t('settings.startShowBackground'), 'sparkles'),
    toggle('startShowTutorialBanner', t('settings.startShowTutorialBanner'), 'bulb'),
    row('opacity', t('settings.startCardOpacity'), numberField('startCardOpacity', s().startCardOpacity, 20, 100, 5, '%', t('settings.startCardOpacity'))),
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

function settingsAppearance() {
  const current = s().theme;
  const group = state.themeGroup ?? (current === CUSTOM ? 'custom' : DARK_THEMES.some((theme) => theme.id === current) ? 'dark' : 'light');
  state.themeGroup = group;
  const groups = [['light', 'sun', t('settings.themeLight', { count: LIGHT_THEMES.length })], ['dark', 'moon', t('settings.themeDark', { count: DARK_THEMES.length })], ['custom', 'palette', t('settings.themeCustom')]];
  const head = `<div class="row theme-head">
    <span class="segmented" role="tablist">${groups.map(([id, glyph, label]) => `<button class="segment ${group === id ? 'active' : ''}" data-theme-group="${id}" role="tab" aria-selected="${group === id}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`).join('')}</span>
    <span class="grow"></span>
    <button class="theme-row compact ${current === SYSTEM ? 'active' : ''}" data-setting="theme" data-value="${SYSTEM}" title="${escapeHtml(themeName(SYSTEM, L()))}">${icon('sun')}<span class="theme-name">${escapeHtml(themeName(SYSTEM, L()))}</span>${current === SYSTEM ? icon('check', 'icon check') : ''}</button>
  </div>`;
  if (group === 'custom') return head + customThemeEditor();
  const list = group === 'dark' ? DARK_THEMES : LIGHT_THEMES;
  return `${head}<div class="theme-list" role="radiogroup">${list.map((theme) => themeRow(theme, current === theme.id)).join('')}</div>`;
}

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
    <div class="color-grid">${CUSTOM_KEYS.map((key) => `<label class="row color-row" title="${escapeHtml(t(`settings.colorKey.${key}`))}">
      <span class="row-label">${icon('palette')}<span>${escapeHtml(t(`settings.colorKey.${key}`))}</span></span>
      <span class="row-control"><code>${escapeHtml(custom[key])}</code><input type="color" data-custom-color="${key}" value="${escapeHtml(custom[key])}" aria-label="${escapeHtml(t(`settings.colorKey.${key}`))}" /></span>
    </label>`).join('')}</div>
    <div class="row theme-preview" style="background:${custom.bg};color:${custom.text};border-color:${custom.border}">
      <span class="preview-chip" style="background:${custom.surface};color:${custom.text};border:1px solid ${custom.border}">${escapeHtml(t('settings.sample'))}</span>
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
  const status = state.fontError ? `${t('settings.fontError')}: ${state.fontError}` : state.fonts ? t('settings.fontCount', { count: fonts.length }) : t('settings.fontLoading');
  return [
    row('font', t('settings.fontFamily'), `<select data-select="fontFamily" id="font-family" title="${escapeHtml(t('settings.fontFamily'))}" aria-label="${escapeHtml(t('settings.fontFamily'))}">${options.join('')}</select>`),
    row('info', t('settings.fontScope'), `<span class="muted" id="font-status">${escapeHtml(status)}</span>`, status),
    row('zoomIn', t('settings.fontSize'), numberField('fontSize', s().fontSize, FONT_SIZE.min, FONT_SIZE.max, 1, 'px', t('settings.fontSize'))),
    row('edit', t('settings.fontWeight'), select('data-select', 'fontWeight', FONT_WEIGHTS.map((weight) => [weight, `${weight} — ${t(`settings.weight.${weight}`)}`]), s().fontWeight, t('settings.fontWeight'))),
    row('font', t('settings.fontStyle'), segmented('fontStyle', FONT_STYLES.map((style) => [style, t(`settings.style.${style}`)]), s().fontStyle)),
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

const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));
const minutesLabel = (minutes) => (!minutes ? t('settings.off') : minutes < 60 ? t('settings.minutes', { n: minutes }) : minutes < 1440 ? t('settings.hours', { n: minutes / 60 }) : t('settings.days', { n: minutes / 1440 }));

function settingsBackground() {
  const name = s().backgroundName || (s().backgroundImage ? s().backgroundImage : t('settings.bgNone'));
  return [
    row('layers', t('settings.bgKind'), segmented('backgroundKind', BACKGROUND_KINDS.map((k) => [k, t(`background.kind.${k}`)]), s().backgroundKind)),
    row('sparkles', t('settings.animation'), select('data-select', 'animation', ANIMATIONS.map((a) => [a, t(`background.animation.${a}`)]), s().animation, t('settings.animation'), 'data-icon-prefix="anim"')
      + button('shuffle-background', t('settings.shuffleBackground'), 'dice', 'small'), t('settings.animation'), 'full'),
    row('speed', t('settings.animationSpeed'), numberField('animationSpeed', s().animationSpeed, 0, 300, 10, '%', t('settings.animationSpeed'))),
    toggle('animationRandom', t('settings.bgRandom'), 'dice'),
    row('clock', t('settings.bgInterval'), select('data-select', 'animationInterval', ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]), s().animationInterval, t('settings.bgInterval'))),
    toggle('animationOnStartOnly', t('settings.animationOnStartOnly'), 'home'),
    row('imageBg', t('settings.bgImage'), `<span class="path" id="bg-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
      ${button('choose-background', t('settings.bgChoose'), 'folder', 'small')}
      ${button('clear-background', t('settings.bgClear'), 'imageClear', 'small')}`, t('settings.bgImage'), 'full'),
    row('opacity', t('settings.bgOpacity'), numberField('backgroundOpacity', s().backgroundOpacity, 0, 100, 5, '%', t('settings.bgOpacity'))),
    row('fitPage', t('settings.bgFit'), segmented('backgroundFit', BACKGROUND_FITS.map((fit) => [fit, t(`settings.fit.${fit}`)]), s().backgroundFit), t('settings.bgFit'), 'full'),
  ].join('');
}

function settingsEditor() {
  const fontIcons = { default: 'fontDefault', serif: 'fontSerif', mono: 'fontMono' };
  const peekIcons = { side: 'peekSide', center: 'peekCenter', full: 'pageFull' };
  return [
    row('font', t('settings.defaultFont'), segmented('defaultFont', PAGE_FONTS.map((f) => [f, t(`settings.pageFont.${f}`), fontIcons[f]]), s().defaultFont)),
    toggle('defaultSmallText', t('settings.defaultSmallText'), 'smallText'),
    toggle('defaultFullWidth', t('settings.defaultFullWidth'), 'fullWidth'),
    toggle('spellcheck', t('settings.spellcheck'), 'check'),
    toggle('markdownShortcuts', t('settings.markdownShortcuts'), 'markdownFile'),
    toggle('smartPairs', t('settings.smartPairs'), 'blkCode'),
    toggle('showBacklinks', t('settings.showBacklinks'), 'backlinks'),
    toggle('showComments', t('settings.showComments'), 'comment'),
    row('calendar', t('settings.dateStyle'), segmented('dateStyle', DATE_STYLES.map((d) => [d, t(`settings.dateStyle.${d}`)]), s().dateStyle)),
    row('today', t('settings.weekStart'), segmented('weekStart', [[0, t('settings.sunday')], [1, t('settings.monday')]], s().weekStart)),
    row('peekSide', t('settings.peekMode'), segmented('peekMode', PEEK_MODES.map((m) => [m, t(`settings.peek.${m}`), peekIcons[m]]), s().peekMode)),
    row('history', t('settings.historyMinutes'), select('data-select', 'historyMinutes', HISTORY_INTERVALS.map((n) => [n, minutesLabel(n)]), s().historyMinutes, t('settings.historyMinutes'))),
  ].join('');
}

function settingsWorkspace() {
  const ws = P().workspace ?? {};
  const members = ws.members ?? [];
  const backups = P().backups ?? [];
  const [shown, pager] = paged('backups', backups, 4);
  const when = (seconds) => (Number(seconds) ? new Date(Number(seconds) * 1000).toLocaleString(L() === 'en' ? 'en-US' : 'ko-KR') : '');
  const memberRows = members.map((m) => `<div class="member-row" data-id="${escapeHtml(m.id)}">
      <span class="member-avatar" style="background:${escapeHtml(m.color ?? '#888')}">${escapeHtml((m.name ?? '?').trim().slice(0, 1).toUpperCase() || '?')}</span>
      <input type="text" class="member-name" data-member-name="${escapeHtml(m.id)}" value="${escapeHtml(m.name)}" aria-label="${escapeHtml(t('settings.memberName'))}" title="${escapeHtml(t('settings.memberName'))}" />
      ${m.id === ws.me ? `<span class="badge ok">${icon('user')}${escapeHtml(t('settings.memberMe'))}</span>` : button('member-me', t('settings.memberSetMe'), 'user', 'small', m.id)}
      ${iconButton('member-remove', t('settings.memberRemove'), 'trash', m.id, '', m.id === ws.me ? 'disabled' : '')}
    </div>`).join('');
  const wsIcon = ws.icon && !/^(file:|https?:|data:)/.test(ws.icon) ? `<span class="page-emoji">${escapeHtml(ws.icon)}</span>` : icon('workspace');
  return `<div class="ws-columns"><div class="ws-column">
    <h3 class="section-title">${icon('workspace')}${escapeHtml(t('settings.workspaceInfo'))}</h3>
    ${row('workspace', t('settings.workspaceName'), `<button class="icon-button ws-icon-button" data-action="ws-icon" title="${escapeHtml(t('settings.workspaceIcon'))}" aria-label="${escapeHtml(t('settings.workspaceIcon'))}">${wsIcon}</button><input type="text" data-ws-name value="${escapeHtml(ws.name ?? '')}" aria-label="${escapeHtml(t('settings.workspaceName'))}" />`)}
    ${row('info', t('settings.workspaceStats'), `<span class="muted">${escapeHtml(t('settings.workspaceStatsText', { pages: ws.pageCount ?? 0, size: formatBytes(ws.fileSize ?? 0) }))}</span>`)}
    ${row('file', t('settings.workspaceFile'), `<span class="path" title="${escapeHtml(ws.path ?? '')}">${escapeHtml(ws.path || t('settings.workspaceBrowser'))}</span>`)}
    <div class="row ws-file-buttons">${ws.desktop ? button('ws-open-folder', t('settings.wsOpenFolder'), 'folderOpen', 'small') : ''}${button('ws-move', t('settings.wsMove'), 'saveAs', 'small')}${button('ws-open', t('settings.wsOpen'), 'folder', 'small')}${button('export-all', t('settings.exportAll'), 'exportPage', 'small')}</div>
    <h3 class="section-title">${icon('members')}${escapeHtml(t('settings.members'))} <span class="muted">(${members.length})</span></h3>
    <div class="member-list">${memberRows}</div>
    <div class="row member-add"><input type="text" data-member-new placeholder="${escapeHtml(t('settings.memberNew'))}" aria-label="${escapeHtml(t('settings.memberNew'))}" />${button('member-add', t('common.add'), 'peopleAdd', 'small')}</div>
  </div><div class="ws-column">
    <h3 class="section-title">${icon('backup')}${escapeHtml(t('settings.backups'))}</h3>
    ${row('clock', t('settings.backupMinutes'), select('data-select', 'backupMinutes', BACKUP_INTERVALS.map((n) => [n, minutesLabel(n)]), s().backupMinutes, t('settings.backupMinutes')))}
    ${row('layers', t('settings.backupKeep'), numberField('backupKeep', s().backupKeep, 1, 200, 1, '', t('settings.backupKeep')))}
    <div class="row">${button('backup-now', t('settings.backupNow'), 'backup', 'small')}<span class="grow"></span>${pager}</div>
    <div class="backup-list">${shown.length ? shown.map((b) => `<div class="backup-row" title="${escapeHtml(b.path)}">${icon('clock')}<span class="backup-when">${escapeHtml(when(b.modified))}</span><span class="muted">${escapeHtml(formatBytes(b.size))}</span><span class="grow"></span>${button('backup-restore', t('settings.backupRestore'), 'restore', 'small', b.path)}</div>`).join('') : `<div class="row empty">${icon('info')}<span>${escapeHtml(t(ws.desktop ? 'settings.backupNone' : 'settings.backupDesktop'))}</span></div>`}</div>
  </div></div>`;
}

// ───────────────────────── settings › database, settings › API (platform/storage.js, src-tauri db.rs / api.rs)

const dbText = (key, value, label, { type = 'text', placeholder = '' } = {}) =>
  `<input type="${type}" data-db-text="${key}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" autocomplete="off" spellcheck="false" />`;

/** Settings › Database: which database the workspace lives in, its workspaces, live sync. */
function settingsDatabase() {
  const db = P().db ?? {};
  if (!desktop || db.desktop === false) {
    return `<div class="db-page"><h3 class="section-title">${icon('database')}${escapeHtml(t('settings.dbTitle'))}</h3>
      <div class="row empty">${icon('info')}<span>${escapeHtml(t('settings.dbWeb'))}</span></div>
      <div class="row db-buttons">${button('db-import', t('settings.dbImport'), 'importFile', 'small')}${button('db-export', t('settings.dbExport'), 'exportFile', 'small')}</div></div>`;
  }
  const st = s();
  const server = usesDbServer(st.dbKind);
  const result = state.dbResult;
  const when = (seconds) => (Number(seconds) ? new Date(Number(seconds) * 1000).toLocaleString(L() === 'en' ? 'en-US' : 'ko-KR') : '');
  const connection = server ? [
    row('server', t('settings.dbHost'), dbText('dbHost', st.dbHost, t('settings.dbHost'), { placeholder: 'localhost' })),
    row('plug', t('settings.dbPort'), dbText('dbPort', st.dbPort ?? '', t('settings.dbPort'), { placeholder: String(DB_DEFAULT_PORTS[st.dbKind] ?? '') })),
    row('database', t('settings.dbName'), dbText('dbName', st.dbName, t('settings.dbName'), { placeholder: 'myconcept' })),
    row('user', t('settings.dbUser'), dbText('dbUser', st.dbUser, t('settings.dbUser'))),
    row('key', t('settings.dbPassword'), dbText('dbPassword', st.dbSavePassword ? st.dbPassword : state.dbPassword ?? '', t('settings.dbPassword'), { type: 'password', placeholder: t(st.dbSavePassword ? 'settings.dbPasswordSaved' : 'settings.dbPasswordSession') })),
    toggle('dbSavePassword', t('settings.dbSavePassword'), 'key'),
  ].join('') : [
    row('file', t('settings.dbFile'), `${dbText('dbFile', st.dbFile ?? '', t('settings.dbFile'), { placeholder: db.defaultFile ?? '' })}${button('db-browse', t('settings.dbBrowse'), 'folderOpen', 'small')}${button('db-default', t('settings.dbDefault'), 'refresh', 'small', '', st.dbFile ? '' : 'disabled')}`),
  ].join('');
  const list = Array.isArray(db.workspaces) ? db.workspaces : [];
  const [shown, pager] = paged('dbWorkspaces', list, 5);
  const rows = db.error
    ? `<div class="row empty db-error">${icon('error')}<span>${escapeHtml(db.error)}</span></div>`
    : shown.length ? shown.map((w) => {
      const current = db.sameAsActive && w.id === db.current;
      return `<div class="db-ws-row ${current ? 'current' : ''}" data-id="${escapeHtml(w.id)}" title="${escapeHtml(w.id)}">${icon('workspace')}<span class="db-ws-name">${escapeHtml(w.name || w.id)}</span>
        <span class="muted">${escapeHtml(t('settings.dbWsMeta', { pages: w.pages, when: when(w.updated) }))}</span><span class="grow"></span>
        ${current ? `<span class="badge ok">${icon('check')}${escapeHtml(t('settings.dbWsOpen'))}</span>` : button('db-open', t('settings.dbWsOpenButton'), 'folderOpen', 'small', w.id)}
        ${iconButton('db-delete', t('settings.dbWsDelete'), 'trash', w.id, '', current ? 'disabled' : `data-title="${escapeHtml(w.name || w.id)}"`)}</div>`;
    }).join('') : `<div class="row empty">${icon('info')}<span>${escapeHtml(t('settings.dbWsNone'))}</span></div>`;
  return `<div class="ws-columns db-page"><div class="ws-column">
    <h3 class="section-title">${icon('database')}${escapeHtml(t('settings.dbTitle'))}</h3>
    ${row('database', t('settings.dbKind'), segmented('dbKind', DB_KINDS.map((k) => [k, DB_NAMES[k]]), st.dbKind))}
    ${connection}
    <div class="row db-buttons">${button('db-test', t('settings.dbTest'), 'plug', 'small')}${server ? button('db-create', t('settings.dbCreate'), 'plus', 'small') : ''}
      ${result ? `<span class="badge ${result.ok ? 'ok' : 'danger'} db-result" title="${escapeHtml(result.text)}">${icon(result.ok ? 'check' : 'error')}<span>${escapeHtml(result.text)}</span></span>` : ''}</div>
    <div class="row db-active" title="${escapeHtml(db.active ?? '')}">${icon('dbOpen')}<span class="muted">${escapeHtml(t('settings.dbInUse'))}</span><span class="path">${escapeHtml(db.active ?? '')}</span></div>
    ${db.sameAsActive ? '' : `<div class="row db-pending">${icon('warning')}<span>${escapeHtml(t('settings.dbPending', { where: db.candidate ?? '' }))}</span></div>
    <div class="row db-buttons">${button('db-connect', t('settings.dbConnect'), 'dbOpen', 'small primary')}${button('db-move', t('settings.dbMove'), 'dbSave', 'small')}</div>`}
    <h3 class="section-title">${icon('refresh')}${escapeHtml(t('settings.syncTitle'))}</h3>
    ${toggle('syncEnabled', t('settings.syncEnabled'), 'refresh')}
    ${row('clock', t('settings.syncSeconds'), select('data-select', 'syncSeconds', SYNC_INTERVALS.map((n) => [n, t('settings.seconds', { count: n })]), st.syncSeconds, t('settings.syncSeconds')))}
    <p class="muted hint">${escapeHtml(t('settings.syncHint'))}</p>
  </div><div class="ws-column">
    <h3 class="section-title">${icon('workspace')}${escapeHtml(t('settings.dbWorkspaces'))} <span class="muted">(${list.length})</span></h3>
    <div class="row db-buttons">${button('db-new', t('settings.dbNew'), 'plus', 'small')}${button('db-import', t('settings.dbImport'), 'importFile', 'small')}${button('db-export', t('settings.dbExport'), 'exportFile', 'small')}${iconButton('db-refresh', t('settings.dbRefresh'), 'refresh')}<span class="grow"></span>${pager}</div>
    <div class="db-ws-list">${rows}</div>
    <h3 class="section-title">${icon('clock')}${escapeHtml(t('settings.backups'))}</h3>
    ${row('clock', t('settings.backupMinutes'), select('data-select', 'backupMinutes', BACKUP_INTERVALS.map((n) => [n, minutesLabel(n)]), st.backupMinutes, t('settings.backupMinutes')))}
    ${row('layers', t('settings.backupKeep'), numberField('backupKeep', st.backupKeep, 1, 200, 1, '', t('settings.backupKeep')))}
    <div class="row">${button('backup-now', t('settings.backupNow'), 'saveAs', 'small')}${button('tab', t('settings.dbBackupList'), 'workspace', 'small', 'workspace')}</div>
  </div></div>`;
}

// ───────────────────────── settings › AI (src/domain/ai.js; requests in src-tauri/src/ai.rs)

const AI_PROVIDER_ICONS = { ollama: 'server', openai: 'plug', anthropic: 'aiSparkle' };
const aiText = (key, value, label, { type = 'text', placeholder = '' } = {}) =>
  `<input type="${type}" data-ai-text="${key}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" autocomplete="off" spellcheck="false" />`;

/** Settings › AI: which AI the app talks to — a local Ollama server (default), an OpenAI-compatible server or Claude. */
function settingsAi() {
  const ai = loadAiSettings();
  const models = state.aiModels?.provider === ai.provider ? state.aiModels.list : null;
  const result = state.aiResult;
  const modelPicker = (key, current, auto) => {
    const list = [...new Set([...(models ?? []), ...(current ? [current] : [])])];
    const options = [...(auto ? [['', t('settings.aiModelAuto')]] : []), ...list.map((m) => [m, m])];
    return select('data-ai-select', key, options, current, t('settings.aiModel'));
  };
  const refresh = iconButton('ai-models', t('settings.aiModelsRefresh'), 'refresh');
  const fields = {
    ollama: [
      row('server', t('settings.aiUrl'), aiText('ollamaUrl', ai.ollamaUrl, t('settings.aiUrl'), { placeholder: OLLAMA_URL })),
      row('aiSparkle', t('settings.aiModel'), `${modelPicker('ollamaModel', ai.ollamaModel, true)}${refresh}`),
    ],
    openai: [
      row('server', t('settings.aiUrl'), aiText('openaiUrl', ai.openaiUrl, t('settings.aiUrl'), { placeholder: OPENAI_URL })),
      row('key', t('settings.aiKey'), aiText('openaiKey', ai.openaiKey, t('settings.aiKey'), { type: 'password', placeholder: t('settings.aiKeyOptional') })),
      row('aiSparkle', t('settings.aiModel'), `${models?.length ? modelPicker('openaiModel', ai.openaiModel, false) : aiText('openaiModel', ai.openaiModel, t('settings.aiModel'), { placeholder: 'gpt-4o-mini, qwen2.5 …' })}${refresh}`),
    ],
    anthropic: [
      row('key', t('settings.aiKey'), aiText('apiKey', ai.apiKey, t('settings.aiKey'), { type: 'password', placeholder: 'sk-ant-…' })),
      row('aiSparkle', t('settings.aiModel'), select('data-ai-select', 'model', AI_MODELS.map((m) => [m.id, m.label]), ai.model, t('settings.aiModel'))),
    ],
  }[ai.provider];
  const status = result ? `<span class="badge ${result.ok === null ? '' : result.ok ? 'ok' : 'danger'} ai-result" title="${escapeHtml(result.text)}">${icon(result.ok === null ? 'clock' : result.ok ? 'check' : 'error')}<span>${escapeHtml(result.text)}</span></span>` : '';
  return `<div class="ws-columns ai-page"><div class="ws-column">
    <h3 class="section-title">${icon('aiSparkle')}${escapeHtml(t('settings.aiTitle'))}</h3>
    ${row('plug', t('settings.aiProvider'), segmented('provider', AI_PROVIDERS.map((p) => [p, t(`settings.aiProvider.${p}`), AI_PROVIDER_ICONS[p]]), ai.provider, 'data-ai-provider'))}
    ${fields.join('')}
    ${row('sliders', t('settings.aiTemperature'), aiText('temperature', String(ai.temperature), t('settings.aiTemperature'), { type: 'number' }).replace('<input ', '<input min="0" max="2" step="0.1" class="ai-temperature" '))}
    <div class="row ai-buttons">${button('ai-test', t('settings.aiTest'), 'plug', 'small')}${button('ai-reset', t('settings.aiReset'), 'refresh', 'small')}${status}</div>
  </div><div class="ws-column">
    <h3 class="section-title">${icon('info')}${escapeHtml(t('settings.aiHelpTitle'))}</h3>
    <p class="muted hint ai-help">${escapeHtml(t(`settings.aiHelp.${ai.provider}`))}</p>
    ${ai.provider === 'ollama' ? '<pre class="ai-cmd">ollama pull llama3.2</pre>' : ''}
    <p class="muted hint ai-privacy">${icon('lock')}<span>${escapeHtml(t('settings.aiPrivacy'))}</span></p>
  </div></div>`;
}

let aiAbort = null;
async function aiRun(kind) {
  aiAbort?.abort();
  const controller = new AbortController();
  aiAbort = controller;
  const settings = loadAiSettings();
  state.aiResult = { ok: null, text: t(kind === 'test' ? 'settings.aiTesting' : 'settings.aiLoading') };
  render();
  try {
    if (kind === 'models') {
      const list = await aiListModels(settings, { signal: controller.signal });
      state.aiModels = { provider: settings.provider, list };
      state.aiResult = { ok: list.length > 0, text: list.length ? t('settings.aiModelsFound', { count: list.length }) : t('settings.aiNoModels') };
    } else {
      if (settings.provider !== 'anthropic') {
        const list = await aiListModels(settings, { signal: controller.signal }).catch(() => null);
        if (list) state.aiModels = { provider: settings.provider, list };
      }
      const reply = await aiComplete('Reply with the single word: OK', { maxTokens: 16, signal: controller.signal, settings, system: '' });
      state.aiResult = { ok: true, text: t('settings.aiTestOk', { reply: String(reply).trim().slice(0, 40) || 'OK' }) };
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    const code = error?.code ?? 'api';
    state.aiResult = { ok: false, text: `${t(`ai.error.${code}`, null, code)}${error?.message && error.message !== code ? ` (${String(error.message).slice(0, 160)})` : ''}` };
  }
  if (aiAbort === controller) aiAbort = null;
  if (state.tab === 'ai') render();
}

function aiUpdate(patch) {
  saveAiSettings(patch);
  state.aiResult = null;
  render();
}

/** The API's endpoints as Settings › API lists them (src-tauri/src/api.rs). */
const API_ENDPOINTS = [
  ['GET', '/v1/workspace', 'api.ep.workspace'],
  ['GET', '/v1/search?query=…', 'api.ep.search'],
  ['GET', '/v1/pages/{id}', 'api.ep.page'],
  ['POST', '/v1/pages', 'api.ep.create'],
  ['PATCH', '/v1/pages/{id}', 'api.ep.update'],
  ['DELETE', '/v1/pages/{id}', 'api.ep.delete'],
  ['GET', '/v1/blocks/{id}/children', 'api.ep.blocks'],
  ['PATCH', '/v1/blocks/{id}/children', 'api.ep.append'],
  ['POST', '/v1/databases/{id}/query', 'api.ep.query'],
  ['POST', '/v1/clip', 'api.ep.clip'],
  ['POST', '/v1/forms/{db}/{view}', 'api.ep.form'],
];

export function apiCurlExample(port, token) {
  return `curl -X POST http://127.0.0.1:${port}/v1/pages -H "Authorization: Bearer ${token || '<token>'}" -H "Content-Type: application/json" -d "{\\"parent\\":{\\"section\\":\\"private\\"},\\"title\\":\\"Hello\\",\\"children\\":[{\\"type\\":\\"paragraph\\",\\"paragraph\\":{\\"rich_text\\":[{\\"text\\":{\\"content\\":\\"From the API\\"}}]}}]}"`;
}

/** A bookmarklet that sends the open web page to /v1/clip (the web clipper). */
export function apiClipper(port, token) {
  const code = `(()=>{fetch('http://127.0.0.1:${port}/v1/clip',{method:'POST',headers:{'Authorization':'Bearer ${token}','Content-Type':'application/json'},body:JSON.stringify({url:location.href,title:document.title,html:(getSelection().toString()?getSelection().toString():document.body.innerText).slice(0,200000)})}).then(r=>r.json()).then(j=>alert(j.id?'MyConcept ✓':JSON.stringify(j))).catch(e=>alert(e))})()`;
  return `javascript:${encodeURIComponent(code)}`;
}

/** Settings › API: the local REST API (Notion API counterpart) and the web clipper. */
function settingsApi() {
  const api = P().api ?? {};
  if (!desktop || api.desktop === false) return `<div class="row empty">${icon('info')}<span>${escapeHtml(t('settings.apiWeb'))}</span></div>`;
  const st = s();
  const running = Boolean(api.running);
  const base = `http://127.0.0.1:${st.apiPort}/v1`;
  const curl = apiCurlExample(st.apiPort, st.apiToken);
  return `<div class="ws-columns api-page"><div class="ws-column">
    <h3 class="section-title">${icon('plug')}${escapeHtml(t('settings.apiTitle'))}</h3>
    ${toggle('apiEnabled', t('settings.apiEnabled'), 'plug')}
    ${row('server', t('settings.apiPort'), numberField('apiPort', st.apiPort, 1024, 65535, 1, '', t('settings.apiPort')))}
    ${row('key', t('settings.apiToken'), `<input type="text" readonly class="api-token" value="${escapeHtml(st.apiToken || t('settings.apiNoToken'))}" aria-label="${escapeHtml(t('settings.apiToken'))}" />${iconButton('api-copy', t('settings.apiCopyToken'), 'copy', st.apiToken, '', st.apiToken ? '' : 'disabled')}${button('api-token', t('settings.apiNewToken'), 'refresh', 'small')}`)}
    <div class="row api-state">${running ? `<span class="badge ok">${icon('check')}${escapeHtml(t('settings.apiRunning', { url: api.url || base }))}</span>` : `<span class="badge">${icon('info')}${escapeHtml(t(st.apiEnabled && !st.apiToken ? 'settings.apiNeedToken' : 'settings.apiStopped'))}</span>`}</div>
    <p class="muted hint">${escapeHtml(t('settings.apiHint'))}</p>
    <h3 class="section-title">${icon('link')}${escapeHtml(t('settings.apiClipper'))}</h3>
    <p class="muted hint">${escapeHtml(t('settings.apiClipperHint'))}</p>
    <div class="row db-buttons">${button('api-copy', t('settings.apiCopyClipper'), 'copy', 'small', apiClipper(st.apiPort, st.apiToken), st.apiToken ? '' : 'disabled')}</div>
  </div><div class="ws-column">
    <h3 class="section-title">${icon('list')}${escapeHtml(t('settings.apiEndpoints'))}</h3>
    <div class="api-endpoints">${API_ENDPOINTS.map(([method, path, key]) => `<div class="api-endpoint" title="${escapeHtml(`${method} ${base}${path.slice(3)}`)}"><b class="api-method api-${method.toLowerCase()}">${method}</b><code>${escapeHtml(path)}</code><span class="muted">${escapeHtml(t(key))}</span></div>`).join('')}</div>
    <h3 class="section-title">${icon('edit')}${escapeHtml(t('settings.apiExample'))}</h3>
    <pre class="api-example">${escapeHtml(curl)}</pre>
    <div class="row">${button('api-copy', t('settings.apiCopyExample'), 'copy', 'small', curl)}</div>
  </div></div>`;
}

function recentRows(list, { compact = false, start = 0 } = {}) {
  if (!list.length) return `<div class="row empty">${icon('info')}<span>${escapeHtml(t('recent.empty'))}</span></div>`;
  return list.map((item, index) => {
    const missing = state.exists[item.path] === false;
    const name = item.title || item.path.split(/[\\/]/).pop() || item.path;
    return `<div class="row recent-row ${missing ? 'missing' : ''}" data-path="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}">
      <span class="row-label"><b class="recent-index">${start + index + 1}</b>${icon('workspace')}<span class="recent-name">${escapeHtml(name)}</span></span>
      <span class="recent-path">${escapeHtml(item.web ? t('recent.webFile') : item.path)}</span>
      ${missing ? `<span class="badge danger">${escapeHtml(t('recent.missing'))}</span>` : ''}
      ${compact ? '' : button('open-recent', t('recent.open'), 'folderOpen', 'small', item.path)}
      ${iconButton('remove-recent', t('recent.remove'), 'trash', item.path)}
    </div>`;
  }).join('');
}

function settingsRecent() {
  const list = loadRecent(globalThis.localStorage);
  const [files, pager, start] = paged('settings-recent', list, 10);
  return `<h3 class="section-title">${icon('recent')}${escapeHtml(t('recent.title'))} <span class="muted">(${list.length}/${MAX_RECENT})</span>${pager}<span class="grow"></span>${button('clear-recent', t('recent.clear'), 'clearHistory', 'small danger', '', list.length ? '' : 'disabled')}</h3>
    ${recentRows(files, { compact: true, start })}`;
}

async function checkRecent() {
  const list = loadRecent(globalThis.localStorage).filter((item) => !item.web && !(item.path in state.exists));
  if (!list.length || !desktop) return;
  const exists = await native.pathsExist(list.map((item) => item.path)).catch(() => list.map(() => true));
  list.forEach((item, index) => { state.exists[item.path] = exists[index]; });
  render();
}

// ───────────────────────── shortcuts

/** [keys, label key] — label keys are in the shortcut.* namespace. */
export const SHORTCUT_LIST = [
  ['Ctrl+N', 'shortcut.newPage'], ['Ctrl+P', 'shortcut.search'], ['Ctrl+\\', 'shortcut.sidebar'], ['Ctrl+Shift+L', 'shortcut.darkMode'],
  ['Ctrl+[ / Ctrl+]', 'shortcut.backForward'], ['Ctrl+W', 'shortcut.closeTab'], ['Ctrl+Tab', 'shortcut.nextTab'], ['Ctrl+Alt+P', 'shortcut.print'],
  ['Ctrl+Z', 'shortcut.undo'], ['Ctrl+Y / Ctrl+Shift+Z', 'shortcut.redo'], ['Ctrl+B', 'shortcut.bold'], ['Ctrl+I', 'shortcut.italic'],
  ['Ctrl+U', 'shortcut.underline'], ['Ctrl+Shift+S', 'shortcut.strikeOrSaveAs'], ['Ctrl+E', 'shortcut.code'], ['Ctrl+K', 'shortcut.link'],
  ['Ctrl+Shift+H', 'shortcut.highlight'], ['Ctrl+Shift+M', 'shortcut.comment'], ['Ctrl+Alt+0', 'shortcut.turnText'], ['Ctrl+Alt+1 / 2 / 3', 'shortcut.turnHeading'],
  ['Ctrl+Alt+4', 'shortcut.turnTodo'], ['Ctrl+Alt+5', 'shortcut.turnBullet'], ['Ctrl+Alt+6', 'shortcut.turnNumbered'], ['Ctrl+Alt+7', 'shortcut.turnToggle'],
  ['Ctrl+Alt+8', 'shortcut.turnCode'], ['Ctrl+Alt+9', 'shortcut.turnPage'], ['Ctrl+D', 'shortcut.duplicate'], ['Ctrl+Shift+↑ / ↓', 'shortcut.moveBlock'],
  ['Tab / Shift+Tab', 'shortcut.indent'], ['Ctrl+Enter', 'shortcut.toggleCheck'], ['Esc', 'shortcut.selectBlock'], ['Ctrl+A', 'shortcut.selectAll'],
  ['/', 'shortcut.slash'], ['@', 'shortcut.mention'], ['[[', 'shortcut.linkPage'], [':', 'shortcut.emoji'],
  ['Ctrl+= / Ctrl+-', 'shortcut.zoom'], ['Ctrl+0', 'shortcut.zoomReset'], ['Ctrl+,', 'shortcut.settings'], ['F1', 'shortcut.userGuide'], ['F11', 'shortcut.tutorial'],
];

function shortcutGrid() {
  return `<div class="shortcut-grid">${SHORTCUT_LIST.map(([key, label]) => `<div class="shortcut-row" title="${escapeHtml(t(label))}"><kbd>${escapeHtml(key)}</kbd><span>${escapeHtml(t(label))}</span></div>`).join('')}</div>`;
}

function settingsShortcuts() {
  return `<div class="shortcut-scroll">${shortcutGrid()}</div>`;
}

function renderShortcuts() {
  root.innerHTML = frame({
    glyph: 'keyboard', title: t('shortcuts.title'),
    body: `<div class="shortcut-scroll">${shortcutGrid()}</div>`,
    foot: `<span class="muted">${escapeHtml(t('shortcuts.mac'))}</span><span class="grow"></span>${button('close', t('common.close'), 'check', 'primary')}`,
  });
  ready();
}

// ───────────────────────── theme dropdown (toolbar)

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
      <div class="picker-columns">${column('sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), LIGHT_THEMES)}${column('moon', t('theme.darkGroup', { count: DARK_THEMES.length }), DARK_THEMES)}</div>
    </div>`,
    foot: `<button class="button small" data-action="edit-custom" title="${escapeHtml(t('theme.editCustom'))}">${icon('edit')}<span>${escapeHtml(t('theme.editCustom'))}</span></button><button class="button small" data-action="random-theme" title="${escapeHtml(t('theme.random'))}">${icon('dice')}<span>${escapeHtml(t('theme.random'))}</span></button><span class="grow"></span>${button('close', t('common.close'), 'close')}`,
  });
  placeAtAnchor();
  ready();
}

/** Dropdown-like popups open at the button that opened them. */
function placeAtAnchor() {
  const anchor = P().anchor;
  if (!anchor || state.placed) return;
  state.placed = true;
  const size = POPUPS[kind];
  if (desktop) native.invoke('place_popup', { x: anchor.x, y: anchor.y, width: size.width, height: size.height, flipY: anchor.flipY ?? null, show: true }).catch(() => {});
  else send('place', { x: anchor.x, y: anchor.y, width: size.width, height: size.height, flipY: anchor.flipY ?? null });
}

// ───────────────────────── about

async function renderAbout() {
  if (!state.info) {
    state.info = await native.appInfo().catch((error) => ({ name: 'MyConcept', version: VERSION, error: native.errorText(error) }));
  }
  const info = state.info;
  const built = info.buildDate ? new Date(info.buildDate) : BUILD_DATE ? new Date(BUILD_DATE) : null;
  const build = [
    ['info', t('about.version'), `${info.version ?? VERSION}`],
    ['clock', t('about.buildDate'), built ? built.toLocaleString() : '-'],
    ['hyperlink', t('about.commit'), info.commit ?? (BUILD_COMMIT || '-')],
    ['layers', t('about.target'), info.target ?? '-'],
    ['gear', t('about.profile'), info.profile ?? '-'],
    ['blkCode', t('about.runtime'), info.web ? t('about.webBuild') : `Tauri ${info.tauri} · ${info.rustc ?? ''}`],
    ['globe', t('about.platform'), `${info.os ?? navigator.platform ?? '-'} / ${info.arch ?? '-'}`],
    ['user', t('about.author'), 'SHKWON(knix008@naver.com)'],
  ];
  root.innerHTML = frame({
    glyph: 'info', title: t('about.title'),
    body: `<div class="about">
      <div class="about-top">
        <img class="about-icon" src="${appIcon}" alt="" />
        <div class="about-text">
          <div class="about-name">${escapeHtml(info.name ?? 'MyConcept')} <span class="about-version">v${escapeHtml(info.version ?? VERSION)}</span></div>
          <div class="about-tagline">${escapeHtml(t('about.tagline'))}</div>
          <p class="about-description">${escapeHtml(t('about.description'))}</p>
        </div>
      </div>
      <div class="about-rows" id="about-rows"><h3 class="about-section">${icon('gear')}<span>${escapeHtml(t('about.buildInfo'))}</span></h3>
      <dl class="about-table">${build.map(([glyph, label, value]) => `<dt title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl></div>
    </div>`,
    foot: `<span class="grow"></span>${button('copy-about', t('common.copy'), 'copy')}${button('close', t('common.done'), 'check', 'primary')}`,
  });
  fitHeight();
  ready();
}

// ───────────────────────── confirm, welcome, prompt

function renderConfirm() {
  const p = P();
  const items = p.items ?? [];
  const shownItems = items.slice(0, 6);
  root.innerHTML = frame({
    glyph: p.icon ?? 'question', title: p.title ?? t('confirm.title'),
    body: `<div class="confirm">
      <div class="confirm-message">${icon(p.icon ?? 'question', 'icon big')}<p>${escapeHtml(p.message ?? '')}</p></div>
      ${shownItems.length ? `<ul class="confirm-items">${shownItems.map((item) => `<li title="${escapeHtml(item)}">${icon('pageText')}<span>${escapeHtml(item || t('common.untitled'))}</span></li>`).join('')}${items.length > shownItems.length ? `<li>… +${items.length - shownItems.length}</li>` : ''}</ul>` : ''}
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
      <div class="about-top"><img class="about-icon small" src="${appIcon}" alt="" /><div><div class="about-name">MyConcept <span class="about-version">v${escapeHtml(VERSION)}</span></div><p class="about-description">${escapeHtml(t('welcome.text'))}</p></div></div>
      <ul class="welcome-list">
        <li>${icon('blkText')}<span>${escapeHtml(t('welcome.point1'))}</span></li>
        <li>${icon('dbTable')}<span>${escapeHtml(t('welcome.point2'))}</span></li>
        <li>${icon('templates')}<span>${escapeHtml(t('welcome.point3'))}</span></li>
        <li>${icon('userGuide')}<span>${escapeHtml(t('welcome.point4'))}</span></li>
      </ul>
      <label class="welcome-again" title="${escapeHtml(t('welcome.showAtStart'))}"><input type="checkbox" data-toggle="showWelcome" ${s().showWelcome ? 'checked' : ''} /><span>${escapeHtml(t('welcome.showAtStart'))}</span></label>
    </div>`,
    foot: `${button('choice', t('welcome.later'), 'close', '', 'later')}<span class="grow"></span>${button('choice', t('welcome.templates'), 'templates', '', 'templates')}${button('choice', t('welcome.start'), 'play', 'primary', 'tutorial')}`,
  });
  fitHeight();
  root.querySelector('.button.primary')?.focus();
  ready();
}

function renderPrompt() {
  const p = P();
  if (!state.draft) state.draft = { value: p.value ?? '' };
  root.innerHTML = frame({
    glyph: p.icon ?? 'edit', title: p.title ?? '',
    body: `<div class="editor">${row(p.icon ?? 'edit', p.label ?? '', `<input type="${p.password ? 'password' : 'text'}" data-draft="value" value="${escapeHtml(state.draft.value)}" placeholder="${escapeHtml(p.placeholder ?? '')}" aria-label="${escapeHtml(p.label ?? '')}" />`)}
      ${p.hint ? `<p class="muted hint">${escapeHtml(p.hint)}</p>` : ''}</div>`,
    foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('prompt-apply', p.okLabel ?? t('common.ok'), 'check', 'primary')}`,
  });
  fitHeight();
  const input = root.querySelector('[data-draft="value"]');
  input?.focus();
  input?.select();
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

function renderProgress() {
  const p = P();
  const progress = state.progress ?? p.last ?? null;
  const percent = progress?.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;
  const bytes = progress && progress.total > 1000;
  root.innerHTML = frame({
    glyph: 'hourglass', title: p.title ?? t('progress.wait'),
    body: `<div class="progress-view">
      <div class="row">${icon('file')}<span class="path" title="${escapeHtml(p.name ?? '')}">${escapeHtml(p.name ?? '')}</span></div>
      <div class="progress-bar ${percent == null ? 'indeterminate' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent ?? 0}"><i style="width:${percent ?? 30}%"></i></div>
      <div class="row muted"><span id="progress-text">${progress ? escapeHtml(bytes ? t('progress.bytes', { done: formatBytes(progress.done), total: formatBytes(progress.total) }) : t('progress.steps', { done: progress.done, total: progress.total })) : escapeHtml(t('progress.wait'))}</span><span class="grow"></span><b id="progress-percent">${percent == null ? '' : `${percent}%`}</b></div>
    </div>`,
  });
  ready();
}

// ───────────────────────── recent workspace files

function renderRecent() {
  const list = loadRecent(globalThis.localStorage);
  const [page, pager, startIndex] = paged('recent', list, 10);
  root.innerHTML = frame({
    glyph: 'recent', title: t('recent.title'),
    body: `<div class="recent-list">${recentRows(page, { start: startIndex })}</div>`,
    foot: `<span class="muted">${escapeHtml(t('recent.count', { count: list.length, max: MAX_RECENT }))}</span>${pager}<span class="grow"></span>${button('clear-recent', t('recent.clear'), 'clearHistory', 'danger', '', list.length ? '' : 'disabled')}${button('close', t('common.done'), 'check', 'primary')}`,
  });
  checkRecent();
  ready();
}

// ───────────────────────── workspace switcher

function renderWorkspace() {
  const p = P();
  const current = p.current ?? {};
  const recent = (p.recent ?? []).filter((item) => item.path !== current.path).slice(0, 8);
  root.innerHTML = frame({
    glyph: 'workspaceSwitch', title: t('workspace.title'),
    body: `<div class="ws-switch">
      <div class="ws-current">${icon('workspace', 'icon big')}<div><b>${escapeHtml(current.name ?? '')}</b><div class="muted path" title="${escapeHtml(current.path ?? '')}">${escapeHtml(current.path || t('workspace.browserStore'))}</div></div><span class="badge ok">${icon('check')}${escapeHtml(t('workspace.current'))}</span></div>
      <h3 class="section-title">${icon(p.inDatabase ? 'database' : 'recent')}${escapeHtml(t(p.inDatabase ? 'settings.dbWorkspaces' : 'workspace.recent'))}</h3>
      <div class="ws-recent">${recent.length ? recent.map((item) => `<button class="ws-item" data-action="ws-pick" data-value="${escapeHtml(item.path)}" title="${escapeHtml(item.path)}">${icon('workspace')}<span class="ws-item-name">${escapeHtml(item.title || item.path.split(/[\\/]/).pop())}</span><span class="muted path">${escapeHtml(item.detail ?? item.path)}</span></button>`).join('') : `<div class="row empty">${icon('info')}<span>${escapeHtml(t('workspace.noRecent'))}</span></div>`}</div>
    </div>`,
    foot: `${button('ws-create', t('workspace.create'), 'plus')}<span class="grow"></span>${button('ws-browse', t('workspace.browse'), 'folderOpen', 'primary')}${button('close', t('common.cancel'), 'close')}`,
  });
  ready();
}

// ───────────────────────── quick find

let searchTimer = 0;
function renderSearch() {
  if (!state.draft) state.draft = { query: P().query ?? '', results: null, index: 0, resultsFor: null };
  const d = state.draft;
  root.innerHTML = frame({
    glyph: 'quickFind', title: t('search.title'),
    body: `<div class="search-view">
      <label class="search-field">${icon('search')}<input type="text" data-search-input value="${escapeHtml(d.query)}" placeholder="${escapeHtml(t('search.placeholder'))}" aria-label="${escapeHtml(t('search.placeholder'))}" spellcheck="false" autocomplete="off" /></label>
      <div class="search-results" id="search-results" role="listbox"></div>
    </div>`,
    foot: `<span class="search-keys muted"><kbd>↑</kbd><kbd>↓</kbd> ${escapeHtml(t('search.keySelect'))} · <kbd>Enter</kbd> ${escapeHtml(t('search.keyOpen'))} · <kbd>Ctrl+Enter</kbd> ${escapeHtml(t('search.keyNewTab'))} · <kbd>Esc</kbd> ${escapeHtml(t('common.close'))}</span>`,
  });
  renderSearchList();
  const input = root.querySelector('[data-search-input]');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  if (d.resultsFor !== d.query) requestSearch();
  ready();
}

function searchItems() {
  const d = state.draft;
  const query = d.query.trim();
  const list = query ? (d.resultsFor === d.query ? d.results ?? [] : d.results ?? []) : d.results ?? P().recent ?? [];
  const items = list.map((item) => ({ type: 'page', item }));
  if (query) items.push({ type: 'create' });
  return items;
}

function renderSearchList() {
  const host = root.querySelector('#search-results');
  if (!host) return;
  const d = state.draft;
  const query = d.query.trim();
  const items = searchItems();
  d.index = Math.max(0, Math.min(d.index, items.length - 1));
  const heading = `<div class="search-heading">${escapeHtml(query ? (d.resultsFor === d.query ? t('search.results', { count: items.length - 1 }) : t('common.loading')) : t('search.recent'))}</div>`;
  const rows = items.map((entry, index) => {
    if (entry.type === 'create') return `<button class="search-row create ${index === d.index ? 'active' : ''}" data-action="search-create" data-index="${index}" role="option">${icon('newPage')}<span class="search-title">${escapeHtml(t('search.create', { title: query }))}</span></button>`;
    const item = entry.item;
    const title = item.title || t('common.untitled');
    return `<button class="search-row ${index === d.index ? 'active' : ''}" data-action="search-open" data-value="${escapeHtml(item.id)}" data-index="${index}" role="option" title="${escapeHtml(item.path ? `${item.path} / ${title}` : title)}">
      <span class="search-icon">${pageIcon(item)}</span>
      <span class="search-main"><span class="search-title">${marked(title, query)}</span>${item.path ? `<span class="search-path">${escapeHtml(item.path)}</span>` : ''}${item.snippet ? `<span class="search-snippet">${marked(item.snippet, query)}</span>` : ''}</span>
      <span class="search-time">${escapeHtml(item.updatedAt ? timeAgo(item.updatedAt, L()) : '')}</span>
    </button>`;
  }).join('');
  host.innerHTML = heading + (rows || `<div class="row empty">${icon('info')}<span>${escapeHtml(t('search.none'))}</span></div>`);
  host.querySelector('.search-row.active')?.scrollIntoView({ block: 'nearest' });
}

function requestSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => action('search', { query: state.draft.query }), 80);
}

function chooseSearch(index, newTab = false) {
  const items = searchItems();
  const entry = items[index];
  if (!entry) return undefined;
  if (entry.type === 'create') return close({ create: state.draft.query.trim() });
  return close(newTab ? { id: entry.item.id, newTab: true } : { id: entry.item.id });
}

// ───────────────────────── emoji

function recentEmoji() {
  try { const list = JSON.parse(globalThis.localStorage?.getItem(RECENT_EMOJI_KEY) ?? '[]'); return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, 24) : []; } catch { return []; }
}

function rememberEmoji(char) {
  try { globalThis.localStorage?.setItem(RECENT_EMOJI_KEY, JSON.stringify([char, ...recentEmoji().filter((x) => x !== char)].slice(0, 24))); } catch { /* storage full */ }
}

function renderEmoji() {
  if (!state.draft) state.draft = { query: '', group: 'all' };
  const p = P();
  const groups = [['all', '✨'], ...EMOJI_GROUPS.map((g) => [g, EMOJI_GROUP_ICONS[g]])];
  root.innerHTML = frame({
    glyph: 'emojiSmile', title: t('emoji.title'),
    body: `<div class="emoji-view">
      <div class="emoji-top"><label class="search-field small">${icon('search')}<input type="text" data-emoji-search value="${escapeHtml(state.draft.query)}" placeholder="${escapeHtml(t('emoji.search'))}" aria-label="${escapeHtml(t('emoji.search'))}" /></label>
        ${button('emoji-random', t('emoji.random'), 'dice', 'small')}</div>
      <div class="emoji-groups" role="tablist">${groups.map(([id, char]) => `<button class="emoji-group ${state.draft.group === id ? 'active' : ''}" data-action="emoji-group" data-value="${id}" title="${escapeHtml(t(`emoji.group.${id}`))}" aria-label="${escapeHtml(t(`emoji.group.${id}`))}">${char}</button>`).join('')}</div>
      <div class="emoji-grid-wrap" id="emoji-grid"></div>
    </div>`,
    foot: `${p.current ? `<span class="emoji-current" title="${escapeHtml(t('emoji.current'))}">${pageIcon({ icon: p.current, iconUrl: p.currentUrl })}</span>` : ''}${p.canRemove !== false ? button('emoji-remove', t('emoji.remove'), 'trash', 'small danger', '', p.current ? '' : 'disabled') : ''}<span class="grow"></span>${p.canUpload !== false ? button('emoji-upload', t('emoji.upload'), 'importPage', 'small') : ''}${button('close', t('common.cancel'), 'close')}`,
  });
  renderEmojiGrid();
  root.querySelector('[data-emoji-search]').focus();
  placeAtAnchor();
  ready();
}

function renderEmojiGrid() {
  const host = root.querySelector('#emoji-grid');
  if (!host) return;
  const d = state.draft;
  const cell = (e) => `<button class="emoji-cell" data-action="emoji-pick" data-value="${escapeHtml(e.char)}" title="${escapeHtml(e.words || e.char)}">${e.char}</button>`;
  let html = '';
  if (d.query.trim()) {
    const found = searchEmoji(d.query, 600);
    html = found.length ? `<div class="emoji-grid">${found.map(cell).join('')}</div>` : `<div class="row empty">${icon('info')}<span>${escapeHtml(t('emoji.none'))}</span></div>`;
  } else {
    const recent = recentEmoji();
    const byChar = new Map(EMOJIS.map((e) => [e.char, e]));
    if (recent.length && d.group === 'all') html += `<h4 class="emoji-heading">${escapeHtml(t('emoji.recent'))}</h4><div class="emoji-grid">${recent.map((c) => cell(byChar.get(c) ?? { char: c, words: '' })).join('')}</div>`;
    for (const group of EMOJI_GROUPS) {
      if (d.group !== 'all' && d.group !== group) continue;
      html += `<h4 class="emoji-heading">${escapeHtml(t(`emoji.group.${group}`))}</h4><div class="emoji-grid">${EMOJIS.filter((e) => e.group === group).map(cell).join('')}</div>`;
    }
  }
  host.innerHTML = html;
  host.scrollTop = 0;
}

function pickEmoji(char) {
  rememberEmoji(char);
  return close({ emoji: char });
}

// ───────────────────────── cover

export const COVER_COLORS = ['#e16259', '#d9730d', '#dfab01', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#787774', '#37352f', '#a8c7fa', '#f3d8a7'];
export const COVER_GRADIENTS = [
  'linear-gradient(135deg,#a8c0ff 0%,#3f2b96 100%)', 'linear-gradient(135deg,#43cea2 0%,#185a9d 100%)', 'linear-gradient(135deg,#667eea 0%,#764ba2 100%)',
  'linear-gradient(135deg,#f093fb 0%,#f5576c 100%)', 'linear-gradient(135deg,#f6d365 0%,#fda085 100%)', 'linear-gradient(135deg,#84fab0 0%,#8fd3f4 100%)',
  'linear-gradient(135deg,#a1c4fd 0%,#c2e9fb 100%)', 'linear-gradient(135deg,#30cfd0 0%,#330867 100%)', 'linear-gradient(135deg,#ff9a9e 0%,#fecfef 100%)',
  'linear-gradient(135deg,#fddb92 0%,#d1fdff 100%)', 'linear-gradient(135deg,#c79081 0%,#dfa579 100%)', 'linear-gradient(135deg,#0ba360 0%,#3cba92 100%)',
  'linear-gradient(135deg,#fa709a 0%,#fee140 100%)', 'linear-gradient(135deg,#4facfe 0%,#00f2fe 100%)', 'linear-gradient(135deg,#232526 0%,#414345 100%)',
  'linear-gradient(135deg,#ee9ca7 0%,#ffdde1 100%)',
];

function renderCover() {
  const p = P();
  if (!state.draft) state.draft = { link: p.current?.type === 'image' && /^https?:/.test(p.current.value) ? p.current.value : '' };
  const current = p.current?.value;
  const tile = (type, value) => `<button class="cover-tile ${current === value ? 'active' : ''}" data-action="cover-pick" data-type="${type}" data-value="${escapeHtml(value)}" style="background:${escapeHtml(value)}" title="${escapeHtml(type === 'color' ? value : t('cover.gradient'))}" aria-label="${escapeHtml(type === 'color' ? value : t('cover.gradient'))}"></button>`;
  root.innerHTML = frame({
    glyph: 'coverAdd', title: t('cover.title'),
    body: `<div class="cover-view">
      <h3 class="section-title">${icon('palette')}${escapeHtml(t('cover.colors'))}</h3>
      <div class="cover-grid colors">${COVER_COLORS.map((c) => tile('color', c)).join('')}</div>
      <h3 class="section-title">${icon('sparkles')}${escapeHtml(t('cover.gradients'))}</h3>
      <div class="cover-grid">${COVER_GRADIENTS.map((g) => tile('gradient', g)).join('')}</div>
      <h3 class="section-title">${icon('link')}${escapeHtml(t('cover.link'))}</h3>
      <div class="row cover-link"><input type="text" data-draft="link" value="${escapeHtml(state.draft.link)}" placeholder="https://…" aria-label="${escapeHtml(t('cover.link'))}" />${button('cover-link', t('cover.linkApply'), 'check', 'small')}</div>
    </div>`,
    foot: `${button('cover-remove', t('cover.remove'), 'trash', 'danger', '', current ? '' : 'disabled')}<span class="grow"></span>${button('cover-upload', t('cover.upload'), 'importPage')}${button('close', t('common.cancel'), 'close')}`,
  });
  placeAtAnchor();
  ready();
}

// ───────────────────────── page history

function renderHistory() {
  const p = P();
  const versions = p.versions ?? [];
  if (!state.draft) state.draft = { index: 0 };
  const d = state.draft;
  d.index = Math.max(0, Math.min(d.index, versions.length - 1));
  const version = versions[d.index];
  root.innerHTML = frame({
    glyph: 'history', title: t('history.title', { title: p.pageTitle || t('common.untitled') }),
    body: versions.length ? `<div class="history-view">
      <div class="history-list" role="listbox">${versions.map((v, i) => `<button class="history-row ${i === d.index ? 'active' : ''}" data-action="history-pick" data-value="${i}" role="option" title="${escapeHtml(dateTime(v.at))}">
        <span class="history-when">${escapeHtml(dateTime(v.at))}</span><span class="history-ago muted">${escapeHtml(timeAgo(v.at, L()))}</span>
        <span class="history-by muted">${icon('user')}${escapeHtml(v.by || '')}</span><span class="history-title">${escapeHtml(v.title || t('common.untitled'))}</span></button>`).join('')}</div>
      <div class="history-preview"><iframe sandbox="allow-same-origin" title="${escapeHtml(t('history.preview'))}" srcdoc="${escapeHtml(version?.preview ?? '')}"></iframe></div>
    </div>` : `<div class="row empty">${icon('info')}<span>${escapeHtml(t('history.none'))}</span></div>`,
    foot: `<span class="muted">${escapeHtml(t('history.hint'))}</span><span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('history-restore', t('history.restore'), 'restore', 'primary', '', versions.length ? '' : 'disabled')}`,
  });
  ready();
}

// ───────────────────────── templates

function renderTemplates() {
  const p = P();
  if (!state.draft) state.draft = { category: 'all', id: p.selected ?? p.templates?.[0]?.id ?? null, preview: {} };
  const d = state.draft;
  const categories = [{ id: 'all', label: t('templates.all') }, ...(p.categories ?? []).filter((c) => c.id !== 'all')];
  const list = (p.templates ?? []).filter((tpl) => d.category === 'all' || tpl.category === d.category);
  const current = (p.templates ?? []).find((tpl) => tpl.id === d.id) ?? list[0];
  if (current && d.id !== current.id) d.id = current.id;
  root.innerHTML = frame({
    glyph: 'templates', title: t('templates.title'),
    tabs: tabsHtml(categories.map((c) => [c.id, { all: 'templates', personal: 'user', work: 'workspace', school: 'tutorial', basic: 'pageEmpty' }[c.id] ?? 'templates', c.label]), d.category, 'template-category'),
    body: `<div class="templates-view">
      <div class="template-list">${list.map((tpl) => `<button class="template-card ${tpl.id === d.id ? 'active' : ''}" data-action="template-pick" data-value="${escapeHtml(tpl.id)}" title="${escapeHtml(tpl.desc ?? '')}">
        <span class="template-icon">${escapeHtml(tpl.icon ?? '📄')}</span><span class="template-text"><b>${escapeHtml(tpl.title)}</b><span class="muted">${escapeHtml(tpl.desc ?? '')}</span></span></button>`).join('')}</div>
      <div class="template-preview">${current ? `<div class="template-preview-head"><span class="template-icon big">${escapeHtml(current.icon ?? '📄')}</span><div><b>${escapeHtml(current.title)}</b><div class="muted">${escapeHtml(current.desc ?? '')}</div></div></div>` : ''}
        <div class="template-frame">${current && d.preview[current.id] != null ? `<iframe sandbox="allow-same-origin" title="${escapeHtml(t('templates.preview'))}" srcdoc="${escapeHtml(d.preview[current.id])}"></iframe>` : `<div class="row empty">${icon('hourglass')}<span>${escapeHtml(t('common.loading'))}</span></div>`}</div>
      </div>
    </div>`,
    foot: `<span class="muted">${escapeHtml(t('templates.count', { count: (p.templates ?? []).length }))}</span><span class="grow"></span>${button('close', t('common.cancel'), 'close')}${p.canInsertHere ? button('template-here', t('templates.insertHere'), 'insertBelow', '', '', current ? '' : 'disabled') : ''}${button('template-use', t('templates.use'), 'check', 'primary', '', current ? '' : 'disabled')}`,
  });
  if (current && d.preview[current.id] == null && d.requested !== current.id) {
    d.requested = current.id;
    action('template-preview', { id: current.id });
  }
  ready();
}

// ───────────────────────── import, export

const IMPORT_KINDS = [['markdown', 'markdownFile'], ['text', 'textFile'], ['html', 'htmlFile'], ['csv', 'csvFile'], ['zip', 'zipFile'], ['workspace', 'workspace']];

function renderImport() {
  root.innerHTML = frame({
    glyph: 'importPage', title: t('import.title'),
    body: `<div class="choice-grid">${IMPORT_KINDS.map(([id, glyph]) => `<button class="choice-tile" data-action="import-pick" data-value="${id}" title="${escapeHtml(t(`import.${id}.desc`))}">${icon(glyph, 'icon big')}<b>${escapeHtml(t(`import.${id}`))}</b><span class="muted">${escapeHtml(t(`import.${id}.desc`))}</span></button>`).join('')}</div>
      <p class="muted hint">${escapeHtml(t('import.hint'))}</p>`,
    foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}`,
  });
  ready();
}

const EXPORT_FORMATS = [['markdown', 'markdownFile'], ['html', 'htmlFile'], ['pdf', 'pdfFile'], ['text', 'textFile'], ['csv', 'csvFile'], ['workspace', 'workspace']];

function renderExport() {
  const p = P();
  const formats = EXPORT_FORMATS.filter(([id]) => id !== 'csv' || p.isDatabase);
  if (!state.draft) state.draft = { format: p.isDatabase ? 'csv' : 'markdown', subpages: Boolean(p.hasSubpages), files: true };
  const d = state.draft;
  const zipOk = ['markdown', 'html', 'text', 'csv'].includes(d.format);
  root.innerHTML = frame({
    glyph: 'exportPage', title: t('export.title', { title: p.title || t('common.untitled') }),
    body: `<div class="export-view">
      <div class="choice-grid formats">${formats.map(([id, glyph]) => `<button class="choice-tile small ${d.format === id ? 'active' : ''}" data-action="export-format" data-value="${id}" title="${escapeHtml(t(`export.${id}.desc`))}" aria-pressed="${d.format === id}">${icon(glyph, 'icon big')}<b>${escapeHtml(t(`export.${id}`))}</b><span class="muted">${escapeHtml(t(`export.${id}.desc`))}</span></button>`).join('')}</div>
      ${toggle('subpages', t('export.subpages'), 'blkPage', d.subpages && zipOk, 'data-draft-toggle').replace('<div class="row ', `<div class="row ${zipOk && p.hasSubpages ? '' : 'disabled-row'} `)}
      ${toggle('files', t('export.files'), 'blkImage', d.files, 'data-draft-toggle').replace('<div class="row ', `<div class="row ${d.format === 'pdf' ? 'disabled-row' : ''} `)}
      <p class="muted hint">${escapeHtml(t(d.format === 'workspace' ? 'export.hintWorkspace' : zipOk && d.subpages && p.hasSubpages ? 'export.hintZip' : 'export.hint'))}</p>
    </div>`,
    foot: `<span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('export-apply', t('export.apply'), 'exportPage', 'primary')}`,
  });
  ready();
}

// ───────────────────────── trash

function renderTrash() {
  if (!state.draft) state.draft = { query: '' };
  root.innerHTML = frame({
    glyph: 'trashPage', title: t('trash.title'),
    body: `<div class="trash-view">
      <label class="search-field small">${icon('search')}<input type="text" data-trash-search value="${escapeHtml(state.draft.query)}" placeholder="${escapeHtml(t('trash.search'))}" aria-label="${escapeHtml(t('trash.search'))}" /></label>
      <div class="trash-list" id="trash-list"></div>
    </div>`,
    foot: `<span class="muted" id="trash-count"></span><span class="grow"></span>${button('trash-empty', t('trash.empty'), 'deleteForever', 'danger', '', (P().items ?? []).length ? '' : 'disabled')}${button('close', t('common.done'), 'check', 'primary')}`,
  });
  renderTrashList();
  root.querySelector('[data-trash-search]').focus();
  ready();
}

function renderTrashList() {
  const host = root.querySelector('#trash-list');
  if (!host) return;
  const query = state.draft.query.trim().toLowerCase();
  const items = (P().items ?? []).filter((item) => !query || `${item.title} ${item.path ?? ''}`.toLowerCase().includes(query));
  host.innerHTML = items.length ? items.map((item) => `<div class="trash-row" title="${escapeHtml(item.path ? `${item.path} / ${item.title}` : item.title)}">
      <span class="search-icon">${pageIcon(item)}</span>
      <button class="trash-open" data-action="trash-open" data-value="${escapeHtml(item.id)}"><span class="search-title">${marked(item.title || t('common.untitled'), query)}</span>${item.path ? `<span class="search-path">${escapeHtml(item.path)}</span>` : ''}</button>
      <span class="search-time">${escapeHtml(item.deletedAt ? timeAgo(item.deletedAt, L()) : '')}</span>
      ${iconButton('trash-restore', t('trash.restore'), 'restore', item.id)}
      ${iconButton('trash-delete', t('trash.deleteForever'), 'deleteForever', item.id, 'danger')}
    </div>`).join('') : `<div class="row empty">${icon('info')}<span>${escapeHtml(t((P().items ?? []).length ? 'trash.noMatch' : 'trash.none'))}</span></div>`;
  const count = root.querySelector('#trash-count');
  if (count) count.textContent = t('trash.count', { count: (P().items ?? []).length });
}

// ───────────────────────── menu
//
// A menu and its open groups are panels in this one popup (as in MyUMLMaker): a group row opens its
// items beside it; the window is transparent where it can be and each panel draws its own shadow.

const menuGlass = !desktop || !/Mac/i.test(navigator.platform);
const MENU_MARGIN = menuGlass ? 10 : 0;
const MENU_OPEN_DELAY = 120;
const MENU_CLOSE_DELAY = 300;
if (kind === 'menu' && menuGlass) document.documentElement.classList.add('menu-glass');
let menuPanels = [];
let menuTimer = 0;

function menuPanelHtml(items, level, label) {
  return `<div class="popup-menu" role="menu" data-level="${level}" aria-label="${escapeHtml(label ?? '')}">${items.map((item, index) => (item.separator
    ? '<div class="menu-sep" role="separator"></div>'
    : item.heading ? `<div class="menu-heading">${escapeHtml(item.label)}</div>`
    : `<button class="menu-item ${item.danger ? 'danger' : ''} ${item.submenu || item.children ? 'has-sub' : ''}" role="menuitem" data-index="${index}" data-id="${escapeHtml(item.id)}" ${item.submenu || item.children ? 'aria-haspopup="menu" aria-expanded="false"' : ''} ${item.disabled ? 'disabled aria-disabled="true"' : ''} title="${escapeHtml(item.tip ?? item.label)}">
        <span class="menu-icon">${item.emoji ? `<span class="menu-emoji">${escapeHtml(item.emoji)}</span>` : item.flag ? languageFlag(item.flag) : icon(item.icon)}</span>
        <span class="menu-label">${escapeHtml(item.label)}</span>
        <span class="menu-key">${escapeHtml(item.shortcut ?? '')}</span>
        <span class="menu-check">${item.submenu || item.children ? icon('chevronRight') : item.checked ? icon('check') : ''}</span>
      </button>`)).join('')}</div>`;
}

function addMenuPanel(items, level, label) {
  root.querySelector('.menu-stack').insertAdjacentHTML('beforeend', menuPanelHtml(items, level, label));
  const el = root.querySelector(`.popup-menu[data-level="${level}"]`);
  return { el, items, w: Math.ceil(el.offsetWidth), h: Math.ceil(el.offsetHeight) };
}

function menuOrigin() {
  const frameRect = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return { x: window.screenX + frameRect.left, y: window.screenY + frameRect.top };
}

function menuBounds() {
  const m = Math.max(MENU_MARGIN, 4);
  if (desktop || !window.parent || window.parent === window) {
    const scr = window.screen;
    const left = scr.availLeft ?? 0;
    const top = scr.availTop ?? 0;
    return { left: left + m, top: top + m, right: left + scr.availWidth - m, bottom: top + scr.availHeight - m };
  }
  return { left: window.screenX + m, top: window.screenY + m, right: window.screenX + window.parent.innerWidth - m, bottom: window.screenY + window.parent.innerHeight - m };
}

function placeMenuWindow(x, y, width, height, flipY = null) {
  if (desktop) native.invoke('place_popup', { x, y, width, height, flipY, show: true }).then(() => window.focus()).catch(() => {});
  else send('place', { x, y, width, height, flipY });
}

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
  if (p.prewarm || !Array.isArray(p.items) || !shownOnce()) return;
  setOsTitle(p.header?.title);
  clearTimeout(menuTimer);
  root.innerHTML = '<div class="menu-stack"></div>';
  const main = addMenuPanel(p.items, 0, p.header?.title);
  main.el.style.left = `${MENU_MARGIN}px`;
  main.el.style.top = `${MENU_MARGIN}px`;
  menuPanels = [main];
  const anchor = p.anchor ?? { x: 100, y: 100 };
  placeMenuWindow(anchor.x - MENU_MARGIN, anchor.y - MENU_MARGIN, main.w + 2 * MENU_MARGIN, main.h + 2 * MENU_MARGIN, anchor.flipY != null ? anchor.flipY + MENU_MARGIN : null);
  menuOpen = true;
}

const panelLevel = (element) => Number(element?.closest('.popup-menu')?.dataset.level ?? 0);

function closeSubmenus(level) {
  if (menuPanels.length <= level) return;
  for (const panel of menuPanels.splice(level)) {
    panel.el.remove();
    panel.row?.classList.remove('open');
    panel.row?.setAttribute('aria-expanded', 'false');
  }
  layoutMenus();
}

function openSubmenu(rowEl, focusFirst = false) {
  const level = panelLevel(rowEl);
  const parent = menuPanels[level];
  const item = parent?.items[Number(rowEl.dataset.index)];
  if (!item?.children?.length || rowEl.disabled) return false;
  if (menuPanels[level + 1]?.row !== rowEl) {
    if (level === 0 && menuPanels.length === 1) {
      const origin = menuOrigin();
      parent.x = origin.x + parseFloat(parent.el.style.left);
      parent.y = origin.y + parseFloat(parent.el.style.top);
    }
    closeSubmenus(level + 1);
    const panel = addMenuPanel(item.children, level + 1, item.label);
    panel.el.style.visibility = 'hidden';
    const bounds = menuBounds();
    const rowTop = parent.y + (rowEl.getBoundingClientRect().top - parent.el.getBoundingClientRect().top);
    let x = parent.x + parent.w + 2;
    if (x + panel.w > bounds.right) x = parent.x - panel.w - 2;
    let y = rowTop - 7;
    if (y + panel.h > bounds.bottom) y = bounds.bottom - panel.h;
    Object.assign(panel, { row: rowEl, x: Math.max(bounds.left, x), y: Math.max(bounds.top, y) });
    menuPanels.push(panel);
    rowEl.classList.add('open');
    rowEl.setAttribute('aria-expanded', 'true');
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

async function chooseMenu(id, rowEl = null) {
  if (!menuOpen) return;
  const item = rowEl ?? (id ? root.querySelector(`.menu-item[data-id="${CSS.escape(id)}"]`) : null);
  if (item?.classList.contains('has-sub') && openSubmenu(item, true)) return;
  menuOpen = false;
  clearTimeout(menuTimer);
  if (item?.classList.contains('has-sub')) {
    const rect = item.getBoundingClientRect();
    const origin = menuOrigin();
    return hide({ id, at: { x: origin.x + rect.right + 2, y: origin.y + rect.top - 6, flipY: origin.y + rect.bottom + 6 } });
  }
  await hide({ id });
}

function moveMenuFocus(direction) {
  const panel = document.activeElement?.closest?.('.popup-menu') ?? menuPanels.at(-1)?.el;
  const items = [...(panel?.querySelectorAll('.menu-item:not([disabled])') ?? [])];
  if (!items.length) return;
  const current = items.indexOf(document.activeElement);
  items[(current + direction + items.length) % items.length].focus();
}

function closeInnermostSubmenu() {
  const level = Math.max(panelLevel(document.activeElement), menuPanels.length - 1);
  if (level < 1 || !menuPanels[level]) return false;
  const rowEl = menuPanels[level].row;
  closeSubmenus(level);
  rowEl?.focus();
  return true;
}

root.addEventListener('pointerover', (event) => {
  if (kind !== 'menu' || !menuOpen) return;
  const panel = event.target.closest('.popup-menu');
  if (!panel) return;
  clearTimeout(menuTimer);
  const rowEl = event.target.closest('.menu-item');
  if (!rowEl) return;
  const level = panelLevel(rowEl);
  if (rowEl.classList.contains('has-sub') && !rowEl.disabled) {
    if (menuPanels[level + 1]?.row !== rowEl) menuTimer = setTimeout(() => openSubmenu(rowEl), MENU_OPEN_DELAY);
  } else if (menuPanels.length > level + 1) {
    menuTimer = setTimeout(() => closeSubmenus(level + 1), MENU_CLOSE_DELAY);
  }
});

root.addEventListener('pointerdown', (event) => {
  if (kind === 'menu' && menuOpen && !event.target.closest('.popup-menu')) chooseMenu(null);
});

// ───────────────────────── print

let printWork = 0;
function printSetup() {
  if (!state.print) {
    let saved = {};
    try { saved = JSON.parse(globalThis.localStorage?.getItem(PRINT_KEY) ?? '{}') ?? {}; } catch { saved = {}; }
    state.print = { ...defaultPrintOptions(L()), paper: s().defaultPaper, orientation: s().defaultOrientation, ...saved, ...(P().setup ?? {}), range: 'all', from: 1, to: 1 };
  }
  return state.print;
}

function printDocument() {
  if (!state.printDoc) state.printDoc = splitDocument(P().html ?? '<!doctype html><html><body></body></html>');
  return state.printDoc;
}

function printMeta() {
  const date = new Date().toLocaleDateString(L() === 'en' ? 'en-US' : 'ko-KR');
  return { title: P().title ?? '', date, pageLabel: (n, total) => t('print.pageOf', { n, total }) };
}

/** Lays the page out again (options changed) and then redraws; older layouts in flight are dropped. */
async function relayoutPrint() {
  const work = ++printWork;
  state.printLayout = null;
  render();
  try {
    const layout = await layoutPages(P().html ?? '', printSetup(), printDocument());
    if (work !== printWork) return;
    state.printLayout = layout;
    render();
  } catch (error) {
    action('report-error', { titleKey: 'print.title', message: native.errorText(error), detail: String(error?.stack ?? ''), context: 'print layout' });
  }
}

function renderPrint() {
  const options = printSetup();
  const p = P();
  const layout = state.printLayout;
  if (!layout && !printWork) { relayoutPrint(); return; }
  const count = layout?.pages.length ?? 0;
  state.page = Math.max(0, Math.min(state.page, Math.max(0, count - 1)));
  const sel = (key, values, label) => select('data-print', key, values, options[key], label);
  const check = (key, label, glyph) => row(glyph, label, `<label class="switch-wrap" title="${escapeHtml(label)}"><input type="checkbox" data-print-toggle="${key}" ${options[key] ? 'checked' : ''} aria-label="${escapeHtml(label)}" /><span class="switch" aria-hidden="true"></span></label>`);
  if (!state.printers) {
    state.printers = { printers: [], defaultPrinter: '' };
    native.listPrinters().then((list) => { state.printers = list; if (list.printers.length) render(); }).catch(() => {});
  }
  const { printers, defaultPrinter } = state.printers;
  const section = (glyph, title, rows) => `<section class="print-section"><h3>${icon(glyph)}<span>${escapeHtml(title)}</span></h3>${rows.join('')}</section>`;
  const scrollTop = root.querySelector('.print-options')?.scrollTop ?? 0;
  root.innerHTML = frame({
    glyph: 'print', title: t('print.title'),
    body: `<div class="print-view">
      <div class="print-options">
        <div class="print-column">
        ${section('print', t('print.printer'), [
          printers.length ? row('print', t('print.printer'), select('data-print', 'printer', [['', t('print.defaultPrinter', { name: defaultPrinter || '-' }), 'print'], ...printers.map((name) => [name, name, 'print'])], printers.includes(options.printer) ? options.printer : '', t('print.printer'))) : row('info', '', `<span class="muted">${escapeHtml(t('print.systemDialog'))}</span>`),
          printers.length ? row('duplicate', t('print.copies'), numberField('print:copies', options.copies, 1, 99, 1, '', t('print.copies'))) : '',
        ])}
        ${section('list', t('print.range'), [
          ...RANGES.map((range) => `<label class="row radio-row" title="${escapeHtml(t(`print.range.${range}`))}"><input type="radio" name="range" data-print-range="${range}" ${options.range === range ? 'checked' : ''} /><span>${icon({ all: 'selectAll', current: 'eye', custom: 'filter' }[range])}${escapeHtml(t(`print.range.${range}`))}</span></label>`),
          row('list', t('print.pages'), `${numberField('print:from', Math.min(options.from, Math.max(1, count)), 1, Math.max(1, count), 1, '', t('print.from'))}<span>–</span>${numberField('print:to', Math.min(Math.max(options.to, 1), Math.max(1, count)), 1, Math.max(1, count), 1, '', t('print.to'))}`, t('print.pages'), options.range === 'custom' ? '' : 'disabled-row'),
          row('info', t('print.summary'), `<span class="muted">${escapeHtml(layout ? t('print.summaryText', { sheets: count }) : t('common.loading'))}</span>`),
        ])}
        ${section('notes', t('print.headerFooter'), [
          check('header', t('print.header'), 'notes'),
          check('footer', t('print.footer'), 'pageSetup'),
          check('date', t('print.date'), 'calendar'),
        ])}
        </div>
        <div class="print-column">
        ${section('pageSetup', t('print.page'), [
          row('file', t('print.paper'), sel('paper', PAPER_IDS.map((paper) => [paper, paper]), t('print.paper'))),
          row('pageSetup', t('print.orientation'), segmented('orientation', [['portrait', t('print.portrait')], ['landscape', t('print.landscape')]], options.orientation, 'data-print-segment')),
          row('fitPage', t('print.margin'), sel('margin', Object.keys(MARGINS).map((m) => [m, t(`print.margin.${m}`)]), t('print.margin'))),
          row('zoomIn', t('print.scale'), numberField('print:scale', options.scale, 30, 200, 10, '%', t('print.scale'))),
          check('cover', t('print.cover'), 'coverAdd'),
          check('background', t('print.background'), 'fillColor'),
        ])}
        </div>
      </div>
      <div class="print-preview" id="print-preview">
        ${layout ? (count ? '<div class="preview-stage" id="preview-stage"></div>' : `<div class="preview-empty">${icon('info')}<span>${escapeHtml(t('print.empty'))}</span></div>`) : `<div class="preview-empty">${icon('hourglass')}<span>${escapeHtml(t('print.laying'))}</span></div>`}
      </div>
    </div>
    <div class="print-sheet" id="print-sheet" aria-hidden="true"></div>`,
    foot: `<button class="icon-button" data-action="page" data-value="-1" title="${escapeHtml(t('print.prev'))}" aria-label="${escapeHtml(t('print.prev'))}" ${state.page <= 0 ? 'disabled' : ''}>${icon('chevronLeft')}</button>
      <span class="page-number" id="page-number">${escapeHtml(t('print.pageOf', { n: count ? state.page + 1 : 0, total: count }))}</span>
      <button class="icon-button" data-action="page" data-value="1" title="${escapeHtml(t('print.next'))}" aria-label="${escapeHtml(t('print.next'))}" ${state.page >= count - 1 ? 'disabled' : ''}>${icon('chevronRight')}</button>
      <span class="muted path" title="${escapeHtml(p.title ?? '')}">${escapeHtml(p.title ?? '')}</span>
      <span class="grow"></span>
      ${button('close', t('common.close'), 'close')}
      <button class="button primary" data-action="print" title="${escapeHtml(t('print.print'))}" ${count ? '' : 'disabled'}>${icon('print')}<span>${escapeHtml(t('print.print'))}</span></button>`,
  });
  const optionsBox = root.querySelector('.print-options');
  if (optionsBox) optionsBox.scrollTop = scrollTop;
  if (layout && count) {
    const stage = root.querySelector('#preview-stage');
    stage.append(makeSheet(layout, state.page, options, printMeta()));
    fitPreview();
  }
  let style = document.querySelector('#page-style');
  if (!style) { style = document.createElement('style'); style.id = 'page-style'; document.head.append(style); }
  if (layout) style.textContent = `@page { size: ${layout.paper.width}mm ${layout.paper.height}mm; margin: 0; }`;
  ready();
}

function fitPreview() {
  const area = root.querySelector('#print-preview');
  const stage = area?.querySelector('.preview-stage');
  const sheet = stage?.querySelector('.print-page');
  if (!sheet) return;
  const box = area.getBoundingClientRect();
  const w = sheet.offsetWidth;
  const h = sheet.offsetHeight;
  const scale = Math.min((box.width - 32) / w, (box.height - 32) / h);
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
  try { globalThis.localStorage?.setItem(PRINT_KEY, JSON.stringify(setup)); } catch { /* ignore */ }
  // Paper, margins, scale, header and pictures change where sheets break; range and printer do not.
  const relayout = ['paper', 'orientation', 'margin', 'scale', 'header', 'footer', 'date', 'cover', 'background'].some((key) => key in patch);
  if (relayout) relayoutPrint(); else render();
}

/** Builds the sheets to print in the hidden print area (the window prints only that). */
async function buildPrintSheets() {
  const layout = state.printLayout;
  const options = printSetup();
  const host = root.querySelector('#print-sheet');
  host.innerHTML = '';
  const meta = printMeta();
  for (const index of pagesInRange(layout.pages.length, options, state.page)) host.append(makeSheet(layout, index, options, meta));
  await Promise.all([...host.querySelectorAll('.sheet-content')].map((el) => picturesLoaded(el.shadowRoot)));
  return host;
}

async function doPrint() {
  const layout = state.printLayout;
  if (!layout) return;
  try {
    const options = printSetup();
    await buildPrintSheets();
    const job = { printer: state.printers?.printers.includes(options.printer) ? options.printer : '', copies: options.copies ?? 1, widthMm: layout.paper.width, heightMm: layout.paper.height };
    if (window.__myconceptPrintHook) window.__myconceptPrintHook(layout, job);
    else if (desktop && state.printers?.printers.length) await native.printDirect(job);
    else await native.printWindow();
    action('printed');
  } catch (error) {
    action('report-error', { titleKey: 'print.title', message: native.errorText(error), context: 'print' });
  }
}

// ───────────────────────── events

root.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action], [data-setting], [data-ai-provider], .menu-item, [data-theme-group], [data-pick-theme], [data-print-segment]');
  if (!target || target.disabled) return undefined;
  if (target.classList.contains('menu-item')) return chooseMenu(target.dataset.id, target);
  if (target.dataset.setting) {
    const key = target.dataset.setting;
    const raw = target.dataset.value;
    update({ [key]: typeof s()[key] === 'number' ? Number(raw) : raw });
    if (key.startsWith('db')) { state.dbResult = null; dbRefresh(); }
    return undefined;
  }
  if (target.dataset.aiProvider) { state.aiModels = null; aiUpdate({ provider: target.dataset.value }); return undefined; }
  if (target.dataset.themeGroup) { state.themeGroup = target.dataset.themeGroup; return render(); }
  if (target.dataset.pickTheme) { pickerDone = true; return close({ theme: target.dataset.pickTheme }); }
  if (target.dataset.printSegment) return changePrint({ [target.dataset.printSegment]: target.dataset.value });
  const d = state.draft;
  const value = target.dataset.value;
  switch (target.dataset.action) {
    case 'close':
      if (kind === 'menu') return chooseMenu(null);
      return close(kind === 'confirm' || kind === 'welcome' ? { choice: 'cancel' } : null);
    case 'tab': state.tab = value; return render();
    case 'tabs-scroll': return scrollPopupTabs(Number(value));
    case 'pager': { const [name, step] = value.split(':'); state.pager[name] = (state.pager[name] ?? 0) + Number(step); return render(); }
    case 'choice': return close({ choice: value });
    case 'reset-settings': {
      const keep = { backgroundImage: s().backgroundImage, backgroundName: s().backgroundName, lastDirectory: s().lastDirectory, workspacePath: s().workspacePath, language: s().language, tutorialOffered: true, tutorialDone: s().tutorialDone };
      return update({ ...defaultSettings(s().language), ...keep });
    }
    case 'choose-background': case 'clear-background': case 'shuffle-background': case 'show-start':
    case 'ws-icon': case 'ws-open-folder': case 'ws-move': case 'ws-open': case 'backup-now': case 'export-all':
      return action(target.dataset.action);
    case 'start-tutorial': await action('start-tutorial'); return close();
    case 'member-me': return action('member-me', { id: value });
    case 'member-remove': return action('member-remove', { id: value });
    case 'member-add': {
      const input = root.querySelector('[data-member-new]');
      const name = input?.value.trim();
      if (!name) { input?.focus(); return undefined; }
      input.value = '';
      return action('member-add', { name });
    }
    case 'backup-restore': return action('backup-restore', { path: value });
    // settings › database
    case 'ai-test': return aiRun('test');
    case 'ai-models': return aiRun('models');
    case 'ai-reset': state.aiModels = null; return aiUpdate({ ...AI_DEFAULTS });
    case 'db-test': state.dbResult = { ok: true, text: t('settings.dbTesting') }; render(); return action('db-test', { settings: s(), password: dbPasswordValue() });
    case 'db-default': update({ dbFile: null }); return dbRefresh();
    case 'db-create': state.dbResult = { ok: true, text: t('settings.dbTesting') }; render(); return action('db-create', { settings: s(), password: dbPasswordValue() });
    case 'db-browse': case 'db-connect': case 'db-move': case 'db-refresh': case 'db-new': case 'db-import': case 'db-export':
      return action(target.dataset.action, { settings: s(), password: dbPasswordValue() });
    case 'db-open': return action('db-open', { id: value, settings: s(), password: dbPasswordValue() });
    case 'db-delete': return action('db-delete', { id: value, title: target.dataset.title ?? '', settings: s(), password: dbPasswordValue() });
    // settings › API
    case 'api-token': return action('api-token');
    case 'api-copy': return action('api-copy', { text: value });
    case 'open-recent': await action('open-recent', { path: value }); return kind === 'recent' ? close() : undefined;
    case 'remove-recent': storeRecent(globalThis.localStorage, removeRecent(loadRecent(globalThis.localStorage), value)); return render();
    case 'clear-recent': storeRecent(globalThis.localStorage, []); return render();
    case 'copy-error':
      try { await copyText(errorReport()); state.copied = true; render(); } catch (error) { root.querySelector('#copy-state').textContent = `${t('error.copyFailed')}: ${native.errorText(error)}`; }
      return undefined;
    case 'copy-about':
      return copyText([...root.querySelectorAll('#about-rows dt')].map((dt) => `${dt.textContent.trim()}: ${dt.nextElementSibling.textContent.trim()}`).join('\n')).then(() => action('notice', { kind: 'success', text: t('error.copied') }));
    case 'use-custom': return update({ theme: CUSTOM });
    case 'copy-theme': { const from = resolveTheme(s().theme === CUSTOM ? 'light' : s().theme, prefersDark(), s().customTheme); return update({ customTheme: customFrom(from) }); }
    case 'edit-custom': pickerDone = true; await action('open-settings', { tab: 'appearance', themeGroup: 'custom' }); return close();
    case 'random-theme': { const all = [...LIGHT_THEMES, ...DARK_THEMES].map((theme) => theme.id).filter((id) => id !== s().theme); pickerDone = true; return close({ theme: all[Math.floor(Math.random() * all.length)] }); }
    case 'prompt-apply': return close({ value: d?.value ?? '' });
    // workspace switcher
    case 'ws-pick': return close({ open: value });
    case 'ws-browse': return close({ browse: true });
    case 'ws-create': return close({ create: true });
    // quick find
    case 'search-open': return chooseSearch(Number(target.dataset.index), event.ctrlKey || event.metaKey);
    case 'search-create': return chooseSearch(Number(target.dataset.index));
    // emoji
    case 'emoji-group': d.group = value; d.query = ''; root.querySelector('[data-emoji-search]').value = ''; for (const b of root.querySelectorAll('.emoji-group')) b.classList.toggle('active', b.dataset.value === value); return renderEmojiGrid();
    case 'emoji-pick': return pickEmoji(value);
    case 'emoji-random': return pickEmoji(randomEmoji());
    case 'emoji-remove': return close({ remove: true });
    case 'emoji-upload': return close({ upload: true });
    // cover
    case 'cover-pick': return close({ cover: { type: target.dataset.type, value } });
    case 'cover-link': {
      const url = String(d?.link ?? '').trim();
      if (!/^(https?:|data:image\/)/i.test(url)) { root.querySelector('[data-draft="link"]')?.focus(); return undefined; }
      return close({ cover: { type: 'image', value: url } });
    }
    case 'cover-upload': return close({ upload: true });
    case 'cover-remove': return close({ remove: true });
    // history
    case 'history-pick': d.index = Number(value); return render();
    case 'history-restore': { const version = (P().versions ?? [])[d.index]; return version ? close({ restore: version.at }) : undefined; }
    // templates
    case 'template-category': d.category = value; return render();
    case 'template-pick': d.id = value; if (event.detail >= 2) return close({ id: value, where: 'new' }); return render();
    case 'template-use': return d.id ? close({ id: d.id, where: 'new' }) : undefined;
    case 'template-here': return d.id ? close({ id: d.id, where: 'here' }) : undefined;
    // import, export
    case 'import-pick': return close({ kind: value });
    case 'export-format': d.format = value; return render();
    case 'export-apply': return close({ format: d.format, subpages: Boolean(d.subpages && P().hasSubpages && ['markdown', 'html', 'text', 'csv'].includes(d.format)), files: Boolean(d.files) });
    // trash
    case 'trash-open': await action('trash-open', { id: value }); return close();
    case 'trash-restore': return action('trash-restore', { id: value });
    case 'trash-delete': return action('trash-delete', { id: value });
    case 'trash-empty': return action('trash-empty');
    // print
    case 'page': state.page += Number(value); return render();
    case 'print': return doPrint();
    default: return undefined;
  }
});

root.addEventListener('change', (event) => {
  const target = event.target;
  const d = state.draft;
  if (target.dataset.toggle === 'dbSavePassword') {
    update({ dbSavePassword: target.checked, dbPassword: target.checked ? state.dbPassword ?? '' : '' });
    return dbRefresh();
  }
  if (target.dataset.toggle) return update({ [target.dataset.toggle]: target.checked });
  if (target.dataset.select) { const key = target.dataset.select; return update({ [key]: typeof s()[key] === 'number' ? Number(target.value) : target.value }); }
  if (target.dataset.customColor) return update({ customTheme: { ...s().customTheme, [target.dataset.customColor]: target.value }, theme: CUSTOM });
  if ('customDark' in target.dataset) return update({ customTheme: { ...s().customTheme, dark: target.checked }, theme: CUSTOM });
  if (target.dataset.aiText) return aiUpdate({ [target.dataset.aiText]: target.value.trim() });
  if (target.dataset.aiSelect) return aiUpdate({ [target.dataset.aiSelect]: target.value });
  if (target.dataset.dbText) {
    const key = target.dataset.dbText;
    const value = target.value.trim();
    state.dbResult = null;
    if (key === 'dbPassword' && !s().dbSavePassword) { state.dbPassword = target.value; action('db-password', { password: target.value }); return dbRefresh(); }
    if (key === 'dbPort') update({ dbPort: value && Number.isInteger(Number(value)) ? Number(value) : null });
    else update({ [key]: key === 'dbPassword' ? target.value : key === 'dbFile' ? value || null : value });
    return dbRefresh();
  }
  if ('wsName' in target.dataset) { const name = target.value.trim(); if (name) action('ws-rename', { name }); return undefined; }
  if (target.dataset.memberName) { const name = target.value.trim(); if (name) action('member-rename', { id: target.dataset.memberName, name }); return undefined; }
  if (target.dataset.draftToggle && d) { d[target.dataset.draftToggle] = target.checked; return render(); }
  if (target.dataset.printRange) return changePrint({ range: target.dataset.printRange });
  if (target.dataset.printToggle) return changePrint({ [target.dataset.printToggle]: target.checked });
  if (target.dataset.print) return changePrint({ [target.dataset.print]: target.value });
  return undefined;
});

root.addEventListener('input', (event) => {
  const target = event.target;
  if ('searchInput' in target.dataset) {
    state.draft.query = target.value;
    state.draft.index = 0;
    renderSearchList();
    requestSearch();
    return;
  }
  if ('emojiSearch' in target.dataset) { state.draft.query = target.value; renderEmojiGrid(); return; }
  if ('trashSearch' in target.dataset) { state.draft.query = target.value; renderTrashList(); return; }
  if (target.dataset.draft && state.draft) state.draft[target.dataset.draft] = target.value;
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    if (kind === 'menu') { if (!closeInnermostSubmenu()) chooseMenu(null); }
    else if (kind !== 'progress') close(kind === 'confirm' || kind === 'welcome' ? { choice: 'cancel' } : null);
    return;
  }
  if (kind === 'menu') {
    if (event.key === 'ArrowDown') { event.preventDefault(); moveMenuFocus(1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); moveMenuFocus(-1); }
    if (event.key === 'Enter' && document.activeElement?.classList.contains('menu-item')) { event.preventDefault(); chooseMenu(document.activeElement.dataset.id, document.activeElement); }
    if (event.key === 'ArrowRight' && document.activeElement?.classList.contains('has-sub')) { event.preventDefault(); chooseMenu(document.activeElement.dataset.id, document.activeElement); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); closeInnermostSubmenu(); }
    return;
  }
  if (kind === 'search' && state.draft) {
    const items = searchItems();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      state.draft.index = (state.draft.index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
      renderSearchList();
      return;
    }
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); chooseSearch(state.draft.index, event.ctrlKey || event.metaKey); return; }
  }
  if (kind === 'emoji' && event.key === 'Enter' && !event.isComposing && event.target.matches('[data-emoji-search]')) {
    const first = root.querySelector('.emoji-cell');
    if (first) { event.preventDefault(); pickEmoji(first.dataset.value); }
    return;
  }
  if (kind === 'print' && event.key === 'PageDown') { state.page += 1; render(); }
  if (kind === 'print' && event.key === 'PageUp') { state.page -= 1; render(); }
  if (kind === 'history' && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && state.draft) {
    event.preventDefault();
    state.draft.index += event.key === 'ArrowDown' ? 1 : -1;
    render();
    root.querySelector('.history-row.active')?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (event.key === 'Enter' && !event.isComposing && event.target.matches?.('input[type="text"], input[type="password"]') && !event.target.matches('.stepper-value')) {
    if (event.target.matches('[data-member-new]')) { event.preventDefault(); root.querySelector('[data-action="member-add"]')?.click(); return; }
    if (event.target.matches('[data-ws-name], [data-member-name], [data-db-text], [data-ai-text]')) { event.preventDefault(); event.target.dispatchEvent(new Event('change', { bubbles: true })); event.target.blur(); return; }
    const primary = { prompt: 'prompt-apply', cover: 'cover-link' }[kind];
    if (primary) {
      event.preventDefault();
      event.target.dispatchEvent(new Event('input', { bubbles: true }));
      root.querySelector(`[data-action="${primary}"]`)?.click();
    }
  }
});

/**
 * The main window (undecorated) can take the activation back by itself right after a dropdown got it.
 * Such a loss of focus (the main window got the focus without a click or key there) is undone.
 */
function regainedFromMain(lostAt) {
  if (!desktop) return false;
  const time = (key) => { try { return Number(globalThis.localStorage?.getItem(key)) || 0; } catch { return 0; } };
  if (time('myconcept.main.focus') < lostAt - 100 || time('myconcept.main.input') >= lostAt - 400) return false;
  window.focus();
  native.invoke('popup_ready').catch(() => {});
  return true;
}

// Dropdown-like popups (theme, emoji, cover) close when they lose the focus.
let dropdownDone = false;
window.addEventListener('blur', () => {
  const lostAt = Date.now();
  if (kind === 'theme' && !pickerDone) setTimeout(() => { if (!document.hasFocus() && !pickerDone && !regainedFromMain(lostAt)) { pickerDone = true; close(); } }, 150);
  if ((kind === 'emoji' || kind === 'cover') && P().anchor && !dropdownDone) setTimeout(() => { if (!document.hasFocus() && !dropdownDone && !regainedFromMain(lostAt)) { dropdownDone = true; close(); } }, 200);
  if (kind === 'menu' && menuOpen) setTimeout(() => { if (!document.hasFocus() && menuOpen && !regainedFromMain(lostAt)) chooseMenu(null); }, 150);
});

bindSteppers(root, (key, value) => {
  const [scope, field] = key.includes(':') ? key.split(':') : ['setting', key];
  if (scope === 'setting') update({ [field]: value });
  else if (scope === 'print') changePrint({ [field]: value });
  return undefined;
});

if (desktop) {
  root.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !event.target.closest?.('[data-window-drag]') || event.target.closest('button, input, select, textarea')) return;
    event.preventDefault();
    native.invoke('window_drag', {}).catch(() => {});
  });
} else {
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
    if (!['menu', 'search', 'emoji', 'print', 'trash'].includes(kind)) render();
  } else if (event.key === RECENT_KEY && (kind === 'recent' || state.tab === 'recent')) {
    render();
  }
});

/** The password typed in Settings › Database (kept for this run unless "save password" is on). */
function dbPasswordValue() {
  const input = root.querySelector('[data-db-text="dbPassword"]');
  return input ? input.value : (state.dbPassword ?? '');
}

let dbRefreshTimer = 0;
function dbRefresh() {
  clearTimeout(dbRefreshTimer);
  dbRefreshTimer = setTimeout(() => action('db-refresh', { settings: s(), password: dbPasswordValue() }), 250);
}

/** Re-renders without losing the text field being typed in. */
function renderKeepingFocus() {
  const active = document.activeElement;
  const key = active?.dataset?.dbText;
  if (key) return;
  render();
}

function onHostMessage(message) {
  if (message?.type === 'progress') {
    state.progress = message;
    if (kind === 'progress') render();
  } else if (message?.type === 'done' && kind === 'progress') {
    state.progress = state.progress ? { ...state.progress, done: state.progress.total } : null;
    render();
  } else if (message?.type === 'search-results' && kind === 'search' && state.draft) {
    if (message.query !== state.draft.query) return;
    state.draft.results = Array.isArray(message.results) ? message.results : [];
    state.draft.resultsFor = message.query;
    renderSearchList();
  } else if (message?.type === 'template-preview' && kind === 'templates' && state.draft) {
    state.draft.preview[message.id] = String(message.html ?? '');
    render();
  } else if (message?.type === 'db' && kind === 'settings') {
    state.params = { ...state.params, db: message.db ?? state.params.db, api: message.api ?? state.params.api };
    if (state.tab === 'database' || state.tab === 'api') renderKeepingFocus();
  } else if (message?.type === 'db-result' && kind === 'settings') {
    state.dbResult = { ok: Boolean(message.ok), text: String(message.text ?? '') };
    if (state.tab === 'database') renderKeepingFocus();
  } else if (message?.type === 'settings-changed') {
    state.settings = loadSettings(globalThis.localStorage);
    render();
  } else if (message?.type === 'workspace' && kind === 'settings') {
    state.params = { ...state.params, workspace: message.workspace ?? state.params.workspace, backups: message.backups ?? state.params.backups };
    if (state.tab === 'workspace') render();
  } else if (message?.type === 'trash' && kind === 'trash') {
    state.params = { ...state.params, items: Array.isArray(message.items) ? message.items : [] };
    renderTrashList();
    const empty = root.querySelector('[data-action="trash-empty"]');
    if (empty) empty.disabled = !state.params.items.length;
  } else if (message?.type === 'refresh') {
    refresh();
  }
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
  state.printDoc = null;
  state.printLayout = null;
  printWork = 0;
  state.placed = false;
  pickerDone = false;
  dropdownDone = false;
  if (kind === 'settings' && state.params.themeGroup) state.themeGroup = state.params.themeGroup;
  applyLook();
  render();
}

if (desktop) {
  native.listen('popup-message', onHostMessage);
  native.listen('popup-refresh', () => refresh());
  if (kind === 'progress') {
    native.listen('io-progress', (progress) => {
      if (progress.op !== state.params.op) return;
      state.progress = progress;
      render();
    });
  }
} else {
  window.addEventListener('message', (event) => {
    if (event.origin === location.origin && event.data?.myconceptHost) onHostMessage(event.data);
  });
}
window.addEventListener('resize', () => { if (kind === 'print') fitPreview(); });

applyLook();
render();

// Test hook (E2E): state and actions of this popup.
window.__myconceptPopup = { kind, state, render, close, errorReport, refresh, SHORTCUT_LIST };
