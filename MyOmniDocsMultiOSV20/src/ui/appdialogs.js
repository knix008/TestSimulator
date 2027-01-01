// Settings, About, Document statistics, Keyboard shortcuts, the user dictionary and hashes.
// open*() is what the app calls: on the desktop each opens a window of its own (ui/winbridge.js) and
// hands it plain data; render*() draws the dialog — in that window, or over the page in the browser.
// Settings apply as they change (the settings window sends each change to the main window).
import { openDialog, confirmDialog } from './dialog.js';
import { escapeHtml, keyLabel } from './dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { DEFAULTS, UNITS, TOC_LEADERS, ANIMATION_INTERVALS, PAPERS, SAVE_FORMATS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, playPreview, speedButtonsHtml } from './transition.js';
import { UI_ZOOMS } from '../uizoom.js';
import { CONTRAST_THEMES, LIGHT_THEMES, DARK_THEMES, themeName, customFrom, resolveTheme, CUSTOM_KEYS } from '../themes.js';
import { appInfo, desktop } from '../platform/native.js';
import { runInWindow, useWindows } from './winbridge.js';
import { dictHtml, dictClick } from './spelldict.js';
import { intervalLabel } from './startpage.js';
import { ANIMATION_KINDS } from './background.js';
import { EXTRA_TABS, EXTRA_NUMERIC, extraPane, extraClick } from '../extras/settingspanes.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';

export const SETTINGS_TABS = [
  ['general', 'gear'], ['proofing', 'spellcheck'], ['typing', 'keyboard'], ['appearance', 'palette'], ['custom', 'diagramThemes'], ['document', 'docProps'], ['files', 'save'], ['start', 'home'], ['transition', 'layers'],
  // The extras: AI connection, macros, cloud drives, co-editing.
  ...EXTRA_TABS,
];

// Fonts offered for new documents ('' = the platform's default Korean/Latin sans-serif).
const DOC_FONTS = ['', 'Malgun Gothic', 'Noto Sans KR', 'Nanum Gothic', 'Nanum Myeongjo', 'Batang', 'Gulim', 'Dotum', 'Apple SD Gothic Neo', 'Calibri', 'Cambria', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Segoe UI', 'Consolas'];

// The theme whose colours were last copied into the custom theme (marked in the custom tab's list).
let copiedTheme = '';

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const toggle = (key, value) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`;
const select = (key, value, options) => `<select data-setting="${key}">${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const number = (key, value, min, max, step = 1, unit = '') => `<input type="number" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}" ${unit ? `data-unit="${escapeHtml(unit)}"` : ''}/>`;
const range = (key, value, min, max, step, unit) => `<input type="range" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}"/><output>${value}${unit}</output>`;

function pane(tab, s) {
  const L = getLanguage();
  switch (tab) {
    case 'general': return [
      row('globe', t('settings.language'), select('language', s.language, [['ko', '한국어'], ['en', 'English']])),
      row('uiScale', t('settings.uiZoom'), select('uiZoom', s.uiZoom, UI_ZOOMS.map((z) => [z, `${z} %`])), t('settings.uiZoomTip')),
      row('contrastSystem', t('settings.followContrast'), toggle('followContrast', s.followContrast), t('settings.followContrastTip')),
      row('statusBar', t('cmd.statusBar'), toggle('showStatusBar', s.showStatusBar)),
      row('navigator', t('cmd.leftPanel'), toggle('leftOpen', s.leftOpen)),
      row('inspector', t('cmd.rightPanel'), toggle('rightOpen', s.rightOpen)),
      row('ruler', t('cmd.showRuler'), toggle('showRuler', s.showRuler)),
      row('paragraphMark', t('cmd.showMarks'), toggle('showMarks', s.showMarks)),
      row('viewPrint', t('settings.view'), select('view', s.view, [['print', t('cmd.viewPrint')], ['web', t('cmd.viewWeb')]])),
      row('zoomIn', t('settings.zoom'), number('zoomPercent', Math.round(s.zoom * 100), 25, 400, 10, '%')),
    ].join('');
    // Spelling, the dictionary, grammar and readability..
    case 'proofing': return [
      row('spellcheck', t('cmd.spellcheck'), toggle('spellcheck', s.spellcheck)),
      row('spelling', t('settings.spellEngine'), select('spellEngine', s.spellEngine, [['app', t('settings.spellEngine.app')], ['system', t('settings.spellEngine.system')]]), t('settings.spellEngineTip')),
      row('globe', t('settings.spellLanguages'), select('spellLanguages', s.spellLanguages, ['both', 'ko', 'en'].map((id) => [id, t(`settings.spellLanguages.${id}`)]))),
      row('bookFile', t('spellDict.title'), dictHtml(), t('spellDict.tip')),
      row('smallCaps', t('settings.spellCapitals'), toggle('spellCapitals', s.spellCapitals)),
      row('grammarCheck', t('settings.grammarCheck'), toggle('grammarCheck', s.grammarCheck), t('settings.grammarCheckTip')),
      row('grammarConfused', t('settings.grammarConfused'), toggle('grammarConfused', s.grammarConfused), t('settings.grammarConfusedTip')),
      row('grammarPunct', t('settings.grammarPunct'), toggle('grammarPunct', s.grammarPunct), t('settings.grammarPunctTip')),
      row('grammarStyle', t('settings.grammarStyle'), toggle('grammarStyle', s.grammarStyle), t('settings.grammarStyleTip')),
      row('grammarKorean', t('settings.grammarKorean'), toggle('grammarKorean', s.grammarKorean), t('settings.grammarKoreanTip')),
      row('spellAdd', t('settings.userWords'), `<textarea data-setting="userWords" rows="2" spellcheck="false" placeholder="${escapeHtml(t('settings.userWordsHint'))}" aria-label="${escapeHtml(t('settings.userWords'))}">${escapeHtml(s.userWords)}</textarea>`),
    ].join('');
    // What AutoCorrect / AutoFormat does as you type (editor/autoformat.js), and pasting.
    case 'typing': return [
      row('notes', t('settings.smartQuotes'), toggle('smartQuotes', s.smartQuotes), t('settings.smartQuotesTip')),
      row('paste', t('settings.pasteMode'), select('pasteMode', s.pasteMode, ['keep', 'merge', 'text'].map((id) => [id, t(`paste.mode.${id}`)])), t('settings.pasteModeTip')),
      row('wpPasteOptions', t('settings.pasteOptions'), toggle('pasteOptions', s.pasteOptions), t('settings.pasteOptionsTip')),
      row('symbol', t('settings.autoCorrect'), toggle('autoCorrect', s.autoCorrect), t('settings.autoCorrectTip')),
      row('listNumber', t('settings.autoLists'), toggle('autoLists', s.autoLists), t('settings.autoListsTip')),
      row('link', t('settings.autoLinks'), toggle('autoLinks', s.autoLinks), t('settings.autoLinksTip')),
      row('caseChange', t('settings.capitalize'), toggle('capitalize', s.capitalize), t('settings.capitalizeTip')),
      row('readability', t('settings.readabilityAfter'), toggle('readabilityAfter', s.readabilityAfter), t('settings.readabilityAfterTip')),
    ].join('');
    case 'appearance': {
      // Small theme buttons: the system setting and the custom theme, then 20 dark and 20 light.
      const chip = (theme) => `<span class="mini-chip" style="background:${theme.swatch[0]};border-color:${theme.swatch[2]}"><i style="background:${theme.swatch[1]}"></i><i style="background:${theme.swatch[2]}"></i></span>`;
      const tile = (id, lead, name) => `<button type="button" class="mini-theme ${s.theme === id ? 'on' : ''}" data-pick-theme="${id}" role="radio" aria-checked="${s.theme === id}" title="${escapeHtml(name)}">${lead}<span>${escapeHtml(name)}</span></button>`;
      const group = (glyph, title, list) => `<h4>${icon(glyph)}<span>${escapeHtml(title)}</span></h4><div class="mini-themes" role="radiogroup" aria-label="${escapeHtml(title)}">${list.map((theme) => tile(theme.id, chip(theme), theme.name[L])).join('')}</div>`;
      return [
        `<div class="settings-themes">
          <div class="mini-themes top">${tile('system', icon('sun'), themeName('system', L))}${tile('custom', icon('palette'), themeName('custom', L))}${CONTRAST_THEMES.map((theme) => tile(theme.id, chip(theme), theme.name[L])).join('')}</div>
          ${group('moon', t('theme.darkGroup', { count: DARK_THEMES.length }), DARK_THEMES)}
          ${group('sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), LIGHT_THEMES)}
        </div>`,
        row('font', t('settings.uiFont'), `<input type="text" data-setting="fontFamily" value="${escapeHtml(s.fontFamily)}" placeholder="Segoe UI, Malgun Gothic…"/>`),
        row('fontSizeUp', t('settings.uiFontSize'), number('fontSize', s.fontSize, 11, 18, 1, 'px')),
      ].join('');
    }
    case 'custom': {
      // The custom theme's own tab: its colours, light or dark, a theme to start from, a preview. Changing a colour uses it.
      const custom = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
      const using = s.theme === 'custom';
      // Every theme listed, dark ones and light ones: a click copies its colours as the start of the custom theme.
      const chip = (theme) => `<span class="mini-chip" style="background:${theme.swatch[0]};border-color:${theme.swatch[2]}"><i style="background:${theme.swatch[1]}"></i><i style="background:${theme.swatch[2]}"></i></span>`;
      const group = (glyph, title, list) => `<div class="copy-themes" role="group" aria-label="${escapeHtml(title)}"><span class="copy-themes-label">${icon(glyph)}<span>${escapeHtml(title)}</span></span>${list.map((theme) => `<button type="button" class="mini-theme ${copiedTheme === theme.id ? 'on' : ''}" data-custom-copy="${theme.id}" title="${escapeHtml(`${t('settings.customCopyFrom')}: ${theme.name[L]}`)}">${chip(theme)}<span>${escapeHtml(theme.name[L])}</span></button>`).join('')}</div>`;
      return [
        `<div class="custom-head">${icon('palette')}<b>${escapeHtml(themeName('custom', L))}</b>
          <span class="custom-state ${using ? 'on' : ''}">${icon(using ? 'check' : 'info', 'icon tiny')}<span>${escapeHtml(t(using ? 'settings.customInUse' : 'settings.customNotInUse'))}</span></span>
          <span class="grow"></span>
          <label class="custom-dark">${icon('moon')}<span>${escapeHtml(t('color.dark'))}</span><span class="switch-wrap"><input type="checkbox" data-custom="dark" ${custom.dark ? 'checked' : ''}/><span class="switch"></span></span></label>
          ${using ? '' : `<button type="button" class="small-button primary-ish" data-custom-use>${icon('check')}<span>${escapeHtml(t('settings.customUse'))}</span></button>`}
        </div>`,
        `<h4 class="copy-themes-title">${icon('copy')}<span>${escapeHtml(t('settings.customCopyFrom'))}</span></h4>`,
        group('moon', t('theme.darkGroup', { count: DARK_THEMES.length }), DARK_THEMES),
        group('sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), LIGHT_THEMES),
        `<div class="custom-colors">${CUSTOM_KEYS.map((key) => `<label class="custom-color" title="${escapeHtml(t(`color.${key}`, null, key))}"><input type="color" data-custom="${key}" value="${custom[key]}"/><span>${escapeHtml(t(`color.${key}`, null, key))}</span><code>${escapeHtml(custom[key])}</code></label>`).join('')}</div>`,
        `<div class="custom-preview" style="background:${custom.bg};color:${custom.text};border-color:${custom.border}">
          <div class="cp-bar" style="background:${custom.toolbar};border-color:${custom.border}"><b>${escapeHtml(t('settings.customPreview'))}</b><span class="cp-accent" style="background:${custom.accent};color:${custom.accentText}">${escapeHtml(t('action.save'))}</span></div>
          <div class="cp-body" style="background:${custom.chart}"><span>${escapeHtml(t('settings.customSampleText'))}</span> <span style="color:${custom.muted}">${escapeHtml(t('settings.customSampleMuted'))}</span></div>
          <div class="cp-status" style="background:${custom.status};color:${custom.muted};border-color:${custom.border}">${escapeHtml(t('status.page', { n: 1, total: 3 }))}</div>
        </div>`,
      ].join('');
    }
    case 'document': {
      const fonts = s.docFont && !DOC_FONTS.includes(s.docFont) ? [...DOC_FONTS, s.docFont] : DOC_FONTS;
      return [
        `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('settings.documentNote'))}</span></p>`,
        row('paperSize', t('insp.paperSize'), select('paper', s.paper, Object.keys(PAPERS).map((id) => [id, t(`paper.${id}`)]))),
        row('font', t('insp.bodyFont'), `<select data-setting="docFont" data-icon="font">${fonts.map((f) => `<option value="${escapeHtml(f)}" ${f ? `data-font="${escapeHtml(f)}"` : ''} ${f === s.docFont ? 'selected' : ''}>${escapeHtml(f || t('settings.fontDefault'))}</option>`).join('')}</select>`),
        row('fontUp', t('insp.bodySize'), number('docFontSize', s.docFontSize, 6, 72, 0.5, 'pt')),
        row('ruler', t('field.unit'), select('unit', s.unit, UNITS.map((u) => [u, t(`unit.${u}`)]))),
        row('user', t('insp.author'), `<input type="text" data-setting="author" value="${escapeHtml(s.author)}" placeholder="${escapeHtml(t('review.defaultAuthor'))}"/>`, t('settings.authorTip')),
        row('trackChanges', t('cmd.trackChanges'), toggle('trackChanges', s.trackChanges)),
        row('toc', t('settings.tocLeader'), select('tocLeader', s.tocLeader, TOC_LEADERS.map((id) => [id, t(`tocLeader.${id}`)])), t('settings.tocLeaderTip')),
      ].join('');
    }
    case 'files': return [
      row('odocxFile', t('settings.saveFormat'), select('saveFormat', s.saveFormat, SAVE_FORMATS.map((f) => [f, t(`format.${f}`)])), t('settings.saveFormatTip')),
      row('clock', t('settings.autosave'), select('autosaveMinutes', s.autosaveMinutes, [0, 1, 2, 5, 10, 15, 30].map((n) => [n, n ? t('settings.everyMinutes', { n }) : t('start.never')])), t('settings.autoSaveTip')),
      row('recent', t('settings.restoreSession'), toggle('restoreSession', s.restoreSession), t('settings.restoreSessionTip')),
      ...(desktop ? [row('openInTab', t('settings.openIn'), select('openIn', s.openIn, [['window', t('settings.openIn.window')], ['tab', t('settings.openIn.tab')]]), t('settings.openInTip'))] : []),
      row('versionHistory', t('settings.keepVersions'), toggle('keepVersions', s.keepVersions), t('settings.keepVersionsTip')),
      row('clipHistory', t('settings.clipboardHistory'), toggle('clipboardHistory', s.clipboardHistory), t('settings.clipboardHistoryTip')),
      ...(desktop ? [] : [row('offlineApp', t('settings.offlineApp'), toggle('offlineApp', s.offlineApp), t('settings.offlineAppTip'))]),
      row('updateCheck', t('settings.updateUrl'), `<input type="text" data-setting="updateUrl" value="${escapeHtml(s.updateUrl)}" placeholder="https://…/version.json" spellcheck="false" aria-label="${escapeHtml(t('settings.updateUrl'))}"/>`, t('settings.updateUrlTip')),
    ].join('');
    case 'transition': {
      // Every kind as a chip (a click plays it in the preview), then its time, ease and depth.
      const chips = TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${s.transition === kind ? 'active' : ''}" data-pick-transition="${kind}" role="radio" aria-checked="${s.transition === kind}" title="${escapeHtml(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${escapeHtml(t(`transition.${kind}`))}</span></button>`).join('');
      return [
        `<div class="settings-transition"><div class="transition-chips" role="radiogroup" aria-label="${escapeHtml(t('settings.transition'))}">${chips}</div>
          <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: t('transition.faceEditor') })}
          <button type="button" class="button" data-transition-preview title="${escapeHtml(t('transition.previewTip'))}">${icon('play')}<span>${escapeHtml(t('transition.preview'))}</span></button></div></div>`,
        row('speed', t('settings.transitionSpeed'), speedButtonsHtml(s.transitionMs, 'data-pick-speed', t, escapeHtml), t('settings.transitionSpeedTip')),
        row('clock', t('settings.transitionMs'), number('transitionMs', s.transitionMs, 200, 2000, 50, 'ms')),
        row('routeCurved', t('settings.transitionEase'), select('transitionEase', s.transitionEase, TRANSITION_EASES.map((v) => [v, t(`ease.${v}`)]))),
        row('layers', t('settings.transitionDepth'), select('transitionDepth', s.transitionDepth, TRANSITION_DEPTHS.map((v) => [v, t(`depth.${v}`)]))),
        row('home', t('settings.transitionBack'), toggle('transitionBack', s.transitionBack)),
        row('launcher', t('settings.startShowTransition'), toggle('startShowTransition', s.startShowTransition), t('settings.startShowTransitionTip')),
      ].join('');
    }
    case 'start': return [
      row('home', t('settings.showStartPage'), toggle('showStartPage', s.showStartPage)),
      row('tutorial', t('settings.askTutorial'), toggle('askTutorial', s.askTutorial)),
      row('recent', t('settings.startShowRecent'), toggle('startShowRecent', s.startShowRecent)),
      row('list', t('settings.startRecentCount'), number('startRecentCount', s.startRecentCount, 3, 30)),
      row('sparkles', t('settings.startShowBackground'), toggle('startShowBackground', s.startShowBackground)),
      row('play', t('settings.backgroundMoves'), select('backgroundKind', s.backgroundKind, [['animated', t('settings.bgAnimated')], ['still', t('settings.bgStatic')]])),
      row('sparkles', t('settings.animation'), select('animation', s.animation, ANIMATION_KINDS.map((kind) => [kind, t(`animation.${kind}`)]))),
      row('speed', t('settings.animationSpeed'), range('animationSpeed', s.animationSpeed, 0, 100, 10, '%')),
      row('opacity', t('start.cardOpacity'), range('startCardOpacity', s.startCardOpacity, 20, 100, 5, '%')),
      row('clock', t('start.bgInterval'), select('animationInterval', s.animationInterval, ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]))),
      row('dice', t('start.bgRandom'), toggle('animationRandom', s.animationRandom)),
    ].join('');
    default: return extraPane(tab, s);
  }
}

const NUMERIC = new Set(['uiZoom', 'fontSize', 'docFontSize', 'autosaveMinutes', 'zoomPercent', 'transitionMs', 'startRecentCount', 'animationSpeed', 'startCardOpacity', 'animationInterval', ...EXTRA_NUMERIC]);

/** Every row of the settings, for the command search: [{ tab, label }]. */
export function settingRows(settings) {
  const out = [];
  for (const [tab] of SETTINGS_TABS) {
    const page = document.createElement('template');
    try { page.innerHTML = pane(tab, settings); } catch { continue; }
    for (const el of page.content.querySelectorAll('.row-label > span, .form-row > label > span')) { const label = el.textContent.trim(); if (label) out.push({ tab, label }); }
  }
  return out;
}

/** The Settings window always has this size, whatever the tab, the language or the text size (every tab fits it without scrolling). */
export const SETTINGS_SIZE = { width: 880, height: 656 };

export function openSettings(app, first = 'general') {
  if (useWindows()) return runInWindow('settings', { tab: first }, { title: t('action.settings'), ...SETTINGS_SIZE, fixed: true });
  return renderSettings(app, first);
}

export async function renderSettings(app, first = 'general') {
  let tab = first;
  const paneFor = (id) => pane(id, app.settings());
  const draw = (box) => {
    box.querySelector('.tabs').innerHTML = SETTINGS_TABS.map(([id, glyph]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-settings-tab="${id}">${icon(glyph)}<span>${escapeHtml(t(`settings.tab.${id}`))}</span></button>`).join('');
    box.querySelector('.settings-pane').innerHTML = paneFor(tab);
  };
  /** A colour of the custom theme changed (or all of them): the custom theme is used from then on. */
  const setCustom = (box, patch) => {
    const s = app.settings();
    const base = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
    app.updateSettings({ theme: 'custom', customTheme: { ...base, ...patch } }, { quiet: true });
    draw(box);
  };
  /** The Screen change tab's preview plays what is chosen now. */
  const preview = (box) => {
    const s = app.settings();
    playPreview(box.querySelector('.transition-preview'), { kind: s.transition, duration: s.transitionMs, ease: s.transitionEase, depth: s.transitionDepth });
  };
  await openDialog({
    id: 'settings', title: t('action.settings'), icon: 'gear', width: SETTINGS_SIZE.width, height: SETTINGS_SIZE.height, className: 'settings-dialog',
    body: '<div class="tabs" role="tablist"></div><div class="settings-pane form-rows"></div>',
    buttons: [{ id: 'reset', label: t('settings.reset'), icon: 'refresh', danger: true }, { id: 'close', label: t('action.close'), icon: 'check', primary: true }],
    onMount: (box) => {
      draw(box);

      box.addEventListener('click', (event) => {
        const button = event.target.closest('[data-settings-tab]');
        if (button) { tab = button.dataset.settingsTab; draw(box); return; }
        const pick = event.target.closest('[data-pick-theme]');
        if (pick) {
          const id = pick.dataset.pickTheme;
          if (id === 'custom') setCustom(box, {}); else { app.updateSettings({ theme: id }, { quiet: true }); draw(box); }
          return;
        }
        if (event.target.closest('[data-custom-use]')) { setCustom(box, {}); return; }
        const copy = event.target.closest('[data-custom-copy]');
        if (copy) { copiedTheme = copy.dataset.customCopy; setCustom(box, customFrom(resolveTheme(copiedTheme))); return; }
        const move = event.target.closest('[data-pick-transition]');
        if (move) { app.updateSettings({ transition: move.dataset.pickTransition }, { quiet: true }); draw(box); preview(box); return; }
        if (event.target.closest('[data-transition-preview]')) preview(box);
        const speed = event.target.closest('[data-pick-speed]');
        if (speed) { app.updateSettings({ transitionMs: Number(speed.dataset.pickSpeed) }, { quiet: true }); draw(box); preview(box); return; }
        if (event.target.closest('[data-dict-act]')) { dictClick(event, app); return; }
        // The extras' tabs: AI connection, macros, cloud drives.
        extraClick(event, box, app, () => draw(box)).catch((error) => app.notify?.('error', String(error?.message ?? error)));
      });
      const apply = (event) => {
        const el = event.target;
        if (el.dataset.custom) {
          const value = el.type === 'checkbox' ? el.checked : el.value;
          // While a colour is dragged the theme follows; the tab is drawn again when the choice is made.
          if (event.type === 'input' && el.type === 'color') {
            const s = app.settings();
            const base = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
            app.updateSettings({ theme: 'custom', customTheme: { ...base, [el.dataset.custom]: value } }, { quiet: true });
            const code = el.parentElement.querySelector('code');
            if (code) code.textContent = value;
            return;
          }
          if (event.type === 'change') setCustom(box, { [el.dataset.custom]: value });
          return;
        }
        const key = el.dataset.setting;
        if (!key) return;
        let value = el.type === 'checkbox' ? el.checked : el.value;
        if (NUMERIC.has(key)) value = Number(value);
        if (el.type === 'range') (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${value}%`;
        if (event.type === 'input' && el.type !== 'range' && el.type !== 'color') return;
        const patch = key === 'zoomPercent' ? { zoom: Math.min(4, Math.max(0.25, value / 100)) } : { [key]: value };
        if (key === 'theme' && value === 'custom' && !app.settings().customTheme) patch.customTheme = customFrom(resolveTheme(app.settings().theme));
        app.updateSettings(patch, { quiet: true });
        if (key === 'transitionMs' || key === 'transitionEase' || key === 'transitionDepth') {
          for (const b of box.querySelectorAll('[data-pick-speed]')) b.classList.toggle('active', Number(b.dataset.pickSpeed) === app.settings().transitionMs);
          preview(box);
        }
        // Another language or the custom theme's colours: the panel is drawn again.
        if (key === 'language' || key === 'theme' || key === 'fontSize' || key === 'fontFamily') {
          box.querySelector('.popup-head h2 span').textContent = t('action.settings');
          draw(box);
          box.querySelector('[data-dialog-button="reset"] span').textContent = t('settings.reset');
          box.querySelector('[data-dialog-button="close"] span').textContent = t('action.close');

        }
      };
      box.addEventListener('change', apply);
      box.addEventListener('input', apply);
    },
    onButton: async (id, box) => {
      if (id !== 'reset') return true;
      const answer = await confirmDialog({ title: t('settings.reset'), message: t('settings.resetConfirm'), yes: t('settings.reset'), danger: true, icon: 'refresh' });
      if (answer === 'yes') {
        // Choices go back; what the user collected stays.
        const mine = app.settings();
        const keep = { startLayout: null, spellDictionary: mine.spellDictionary, pinned: mine.pinned, folders: mine.folders, usualTemplates: mine.usualTemplates, cloudDrives: mine.cloudDrives, cloudRecent: mine.cloudRecent };
        app.updateSettings({ ...DEFAULTS, ...keep }, { quiet: true });
        draw(box);

        app.notify('success', t('settings.resetDone'));
      }
      return false;
    },
  });
}

/** The about window: wide and low (the build and the formats side by side). */
const ABOUT_W = 960; const ABOUT_H = 530;

export function openAbout(app) {
  const params = { version: app.version(), formats: app.fileFormats?.() ?? [] };
  return useWindows() ? runInWindow('about', params, { title: t('action.about'), width: ABOUT_W, height: ABOUT_H }) : renderAbout(params);
}

export async function renderAbout({ version, formats = [] }) {
  const app = { version: () => version };
  const info = await appInfo().catch(() => null);
  const L = getLanguage();
  // buildinfo.js (written by `cargo xtask` next to index.html) says when and from which commit.
  const build = globalThis.__MYOMNIDOCS_BUILD__ ?? {};
  const built = build.date ? new Date(build.date) : null;
  const rows = [
    ['tag', t('about.version'), `v${app.version()}`],
    ['calendar', t('about.built'), built ? built.toLocaleString(L === 'ko' ? 'ko-KR' : 'en-US') : '—'],
    ['hyperlink', t('about.commit'), info?.commit ?? build.commit ?? '—'],
    ['server', t('about.platform'), info ? `${info.os} · ${info.arch}` : `${t('status.web')} · ${navigator.userAgent.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/)?.[0] ?? ''}`],
    ['layers', t('about.runtime'), info ? `Tauri ${info.tauri} · ${info.profile}` : 'Web'],
    ['user', t('about.author'), 'SHKWON (knix008@naver.com)'],
  ];
  await openDialog({
    id: 'about', title: t('action.about'), icon: 'info', width: ABOUT_W,
    // Wide and low: the program and its build side by side, the formats in one row each below.
    body: `<div class="about"><div class="about-top"><img class="about-icon" src="${appIcon}" alt=""/><div class="about-text">
        <div class="about-name">MyOmniDocs <span class="about-version">v${escapeHtml(app.version())}</span></div>
        <p class="about-tagline">${escapeHtml(t('start.tagline'))}</p>
        <p class="about-description">${escapeHtml(t('about.description'))}</p>
        <p class="about-libraries muted">${icon('star')}<span><b>${escapeHtml(t('about.libraries'))}</b> Rust (docscore: zip · quick-xml · pulldown-cmark · calamine · image) · Tectonic · CodeMirror · Tauri 2 · WebView2 / WebKit</span></p></div>
      <div class="about-build"><div class="about-section">${icon('info')}<span>${escapeHtml(t('about.build'))}</span></div>
      <dl class="about-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl></div></div>
      <div class="about-section">${icon('exportFile')}<span>${escapeHtml(t('about.formats'))}</span></div>
      <div class="about-formats" role="table"><span class="about-fh" role="columnheader"></span><span class="about-fh" role="columnheader">${escapeHtml(t('about.formatsOpen'))}</span><span class="about-fh" role="columnheader">${escapeHtml(t('about.formatsSave'))}</span>${formats.map((f) => `<span class="about-fkind" role="rowheader">${icon(f.icon)}<span>${escapeHtml(t(`kind.${f.kind}`))}</span></span><span class="about-flist" role="cell">${escapeHtml(f.open.join(', '))}</span><span class="about-flist" role="cell">${escapeHtml(f.save.join(', '))}</span>`).join('')}</div></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

// ───────────────────────── asked at startup: run the tutorial?

const TUTORIAL_PARTS = [['wordFile', 'tutorialAsk.doc'], ['sheetFile', 'tutorialAsk.sheet'], ['slideFile', 'tutorialAsk.slide'], ['pdfFile', 'tutorialAsk.pdf'], ['diagramFile', 'tutorialAsk.diagram']];
const TUTORIAL_W = 620; const TUTORIAL_H = 330;

/** Asks whether to run the tutorial; answers { run, ask } (ask: show this again at startup), or null when closed. */
export async function openTutorialAsk(app) {
  const params = { ask: app.settings().askTutorial !== false };
  const answer = useWindows() ? await runInWindow('tutorialAsk', params, { title: t('cmd.tutorial'), width: TUTORIAL_W, height: TUTORIAL_H }) : await renderTutorialAsk(params);
  return answer && typeof answer === 'object' ? answer : null;
}

export async function renderTutorialAsk({ ask = true }) {
  // Closed in any way (a button, ×, Escape), the switch counts.
  let show = ask;
  const pressed = await openDialog({
    id: 'tutorialAsk', title: t('cmd.tutorial'), icon: 'tutorial', width: TUTORIAL_W, className: 'tutorial-ask',
    body: `<div class="tutorial-ask-main"><span class="tutorial-ask-icon">${icon('tutorial')}</span><div class="tutorial-ask-text">
        <strong>${escapeHtml(t('tutorialAsk.question'))}</strong>
        <p>${escapeHtml(t('tutorialAsk.about'))}</p>
        <ul class="tutorial-ask-parts">${TUTORIAL_PARTS.map(([glyph, key]) => `<li>${icon(glyph)}<span>${escapeHtml(t(key))}</span></li>`).join('')}</ul></div></div>
      <label class="tutorial-ask-show"><span class="switch-wrap"><input type="checkbox" data-tutorial-ask-show ${ask ? 'checked' : ''}/><span class="switch"></span></span><span>${escapeHtml(t('tutorialAsk.show'))}</span></label>`,
    buttons: [{ id: 'run', label: t('tutorialAsk.run'), icon: 'tutorial', primary: true }, { id: 'later', label: t('tutorialAsk.later'), icon: 'clock' }],
    onMount: (box) => box.querySelector('[data-tutorial-ask-show]').addEventListener('change', (event) => { show = event.target.checked; }),
  });
  return { run: pressed === 'run', ask: show };
}

/** The list is made from the main window's commands; the dialog only shows it. */
export function openShortcuts(app) {
  const groups = [
    ['file', ['new', 'open', 'save', 'saveAs', 'saveAll', 'print', 'closeTab', 'exit']],
    ['edit', ['undo', 'redo', 'cut', 'copy', 'paste', 'pasteText', 'selectAll', 'find', 'replace', 'findNext', 'findPrev', 'goToPage', 'formatPainter']],
    ['insert', ['pageBreak', 'insertTable', 'picture', 'link', 'footnote', 'endnote', 'comment', 'fieldDate', 'fieldTime']],
    ['format', ['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript', 'allCaps', 'fontGrow', 'fontShrink', 'clearFormat', 'alignLeft', 'alignCenter', 'alignRight', 'alignJustify', 'bullets', 'numbering', 'indent', 'outdent', 'styleNormal', 'styleH1', 'styleH2', 'styleH3']],
    ['review', ['trackChanges', 'wordCount', 'spellcheck', 'readAloud']],
    ['view', ['zoomIn', 'zoomOut', 'zoom100', 'focusMode', 'showMarks', 'leftPanel', 'rightPanel', 'settings', 'userGuide']],
  ];
  const extra = [['Ctrl+Tab', t('shortcut.nextTab')], ['Ctrl+Shift+Tab', t('shortcut.prevTab')], ['Tab', t('shortcut.tabCell')], ['Shift+Tab', t('shortcut.tabCellBack')], ['Shift+Enter', t('shortcut.lineBreak')], [`Ctrl+${t('shortcut.wheel')}`, t('shortcut.zoom')], ['Esc', t('shortcut.escape')], ['Alt', t('shortcut.menu')]];
  const params = {
    groups: groups.map(([menu, ids]) => ({ menu, rows: ids.filter((id) => app.commands[id]?.key).map((id) => [app.commands[id].icon, t(app.commands[id].label), app.commands[id].key]) })),
    extra,
  };
  return useWindows() ? runInWindow('shortcuts', params, { title: t('action.shortcuts'), width: 760, height: 620, fixed: true }) : renderShortcuts(params);
}

export async function renderShortcuts({ groups, extra }) {
  await openDialog({
    id: 'shortcuts', title: t('action.shortcuts'), icon: 'keyboard', width: 760, height: 620, className: 'shortcuts-dialog',
    body: `<div class="shortcut-columns">${groups.map(({ menu, rows }) => `<section><h3>${icon({ file: 'file', edit: 'edit', insert: 'plus', format: 'font', review: 'trackChanges', view: 'eye' }[menu])}<span>${escapeHtml(t(`menu.${menu}`, null, t(`submenu.${menu}`)))}</span></h3>${rows.map(([glyph, label, key]) => `<div class="shortcut-row">${icon(glyph)}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</section>`).join('')}
      <section><h3>${icon('keyboard')}<span>${escapeHtml(t('shortcut.editor'))}</span></h3>${extra.map(([key, label]) => `<div class="shortcut-row">${icon('dot')}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</section></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

