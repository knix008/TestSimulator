// Settings, About and Keyboard shortcuts.
// open*() is what the app calls: on the desktop each opens a window of its own (ui/winbridge.js) and
// hands it plain data; render*() draws the dialog — in that window, or over the page in the browser.
// Settings apply as they change (the settings window sends each change to the main window).
import { openDialog, confirmDialog } from './dialog.js';
import { escapeHtml, keyLabel } from './dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { DEFAULTS, UNITS, ANIMATION_INTERVALS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, playPreview, speedButtonsHtml } from './transition.js';
import { LIGHT_THEMES, DARK_THEMES, themeName, customFrom, resolveTheme, CUSTOM_KEYS } from '../themes.js';
import { appInfo, desktop, httpRequest, openExternal } from '../platform/native.js';
import { AI_PROVIDERS, providerOf, activeConnection, connectionProblem, askModel, fetchSend } from '../domain/ai.js';
import { runInWindow, useWindows } from './winbridge.js';
import { intervalLabel } from './startpage.js';
import { ANIMATION_KINDS } from './background.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';

const TABS = [
  ['general', 'gear'], ['editing', 'pointer'], ['appearance', 'palette'], ['custom', 'diagramThemes'], ['export', 'download'], ['files', 'save'], ['start', 'home'], ['transition', 'layers'], ['ai', 'ai'],
];

// Fonts offered for new text ('' = the platform's default Korean/Latin sans-serif).
const DOC_FONTS = ['', 'Malgun Gothic', 'Noto Sans KR', 'Nanum Gothic', 'Nanum Myeongjo', 'Batang', 'Gulim', 'Dotum', 'Apple SD Gothic Neo', 'Arial', 'Georgia', 'Impact', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Segoe UI', 'Consolas'];
const EXPORT_DEFAULTS = ['png', 'jpg', 'webp', 'pdf', 'pptx', 'svg', 'gif', 'webm'];
const BRUSHES = ['pen', 'marker', 'highlighter'];

// The theme whose colours were last copied into the custom theme (marked in the custom tab's list).
let copiedTheme = '';

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const toggle = (key, value) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`;
const select = (key, value, options) => `<select data-setting="${key}">${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const number = (key, value, min, max, step = 1, unit = '') => `<input type="number" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}" ${unit ? `data-unit="${escapeHtml(unit)}"` : ''}/>`;
const range = (key, value, min, max, step, unit) => `<input type="range" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}"/><output>${value}${unit}</output>`;

/** How the AI assistant sends a request: through the program on the desktop, fetch in the browser (tests put their own in). */
export const aiSend = (req) => (globalThis.__MYDESIGNER_AI_SEND__ ?? (desktop ? httpRequest : fetchSend))(req);

/** The AI tab: the services as tiles, then the chosen one's key, address and model, and a check. */
function aiPane(s) {
  const ai = s.ai;
  const p = providerOf(ai.provider);
  const c = p ? (ai.providers[p.id] ?? {}) : {};
  const tileHtml = (id, name, sub, on) => `<button type="button" class="ai-provider ${on ? 'on' : ''}" data-ai-provider="${id}" role="radio" aria-checked="${on}">${icon(id === 'none' ? 'close' : 'ai')}<span><b>${escapeHtml(name)}</b><small>${escapeHtml(sub)}</small></span></button>`;
  const sub = (q) => (q.local ? t('ai.local') : q.id === 'custom' ? t('ai.customSub') : q.key ? t('ai.cloud') : '');
  const tiles = [tileHtml('none', t('ai.none'), t('ai.noneSub'), ai.provider === 'none'), ...AI_PROVIDERS.map((q) => tileHtml(q.id, q.id === 'custom' ? t('ai.custom') : q.name, sub(q), ai.provider === q.id))].join('');
  const conn = activeConnection(ai);
  const problem = p ? connectionProblem(conn) : '';
  const rows = p ? [
    row('key', t(p.key ? 'ai.key' : 'ai.keyOptional'), `<span class="ai-key"><input type="password" data-ai="key" value="${escapeHtml(c.key ?? '')}" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(p.key ? t('ai.keyPlaceholder') : t('ai.keyNone'))}"/><button type="button" class="icon-button" data-ai-show title="${escapeHtml(t('ai.showKey'))}" aria-label="${escapeHtml(t('ai.showKey'))}">${icon('eye')}</button>${p.keyUrl ? `<button type="button" class="small-button" data-ai-keyurl="${escapeHtml(p.keyUrl)}">${icon('link')}<span>${escapeHtml(t('ai.getKey'))}</span></button>` : ''}</span>`, t('ai.keyTip')),
    row('server', t('ai.url'), `<input type="url" data-ai="url" value="${escapeHtml(c.url ?? '')}" placeholder="${escapeHtml(p.url || 'https://…/v1')}" spellcheck="false"/>`, t('ai.urlTip')),
    row('ai', t('ai.model'), `<input type="text" data-ai="model" list="ai-models" value="${escapeHtml(c.model ?? '')}" placeholder="${escapeHtml(p.models[0] ?? t('ai.modelName'))}" spellcheck="false"/><datalist id="ai-models">${p.models.map((m) => `<option value="${escapeHtml(m)}"></option>`).join('')}</datalist>`, t('ai.modelTip')),
    row('sparkles', t('ai.temperature'), `<input type="range" data-ai-num="temperature" value="${ai.temperature}" min="0" max="2" step="0.1"/><output>${ai.temperature}</output>`, t('ai.temperatureTip')),
    row('textTool', t('ai.maxTokens'), `<input type="number" data-ai-num="maxTokens" value="${ai.maxTokens}" min="64" max="32000" step="64"/>`),
    row('plug', t('ai.test'), `<span class="ai-test"><button type="button" class="small-button" data-ai-test ${problem ? 'disabled' : ''}>${icon('plug')}<span>${escapeHtml(t('ai.testButton'))}</span></button><span class="ai-test-result ${problem ? 'warn' : ''}" data-ai-result>${escapeHtml(problem ? t(problem) : t('ai.testReady'))}</span></span>`),
  ].join('') : `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('ai.offNote'))}</span></p>`;
  return `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('ai.note'))}</span></p><div class="ai-providers" role="radiogroup" aria-label="${escapeHtml(t('ai.service'))}">${tiles}</div>${rows}`;
}

function pane(tab, s) {
  const L = getLanguage();
  switch (tab) {
    case 'general': return [
      row('globe', t('settings.language'), select('language', s.language, [['ko', '한국어'], ['en', 'English']])),
      row('statusBar', t('cmd.statusBar'), toggle('showStatusBar', s.showStatusBar)),
      row('navigator', t('cmd.leftPanel'), toggle('leftOpen', s.leftOpen)),
      row('inspector', t('cmd.rightPanel'), toggle('rightOpen', s.rightOpen)),
      row('pagesPanel', t('cmd.pageStrip'), toggle('bottomOpen', s.bottomOpen)),
      row('ruler', t('cmd.showRulers'), toggle('showRulers', s.showRulers)),
      row('user', t('settings.author'), `<input type="text" data-setting="author" value="${escapeHtml(s.author)}"/>`, t('settings.authorTip')),
      row('spellcheck', t('settings.spellcheck'), toggle('spellcheck', s.spellcheck)),
    ].join('');
    // How the design view behaves while elements are placed, moved and drawn.
    case 'editing': {
      const fonts = s.defaultFont && !DOC_FONTS.includes(s.defaultFont) ? [...DOC_FONTS, s.defaultFont] : DOC_FONTS;
      return [
        row('magnet', t('cmd.snap'), toggle('snap', s.snap), t('settings.snapTip')),
        row('pin', t('cmd.keepTool'), toggle('keepTool', s.keepTool), t('settings.keepToolTip')),
        row('grid', t('cmd.showGrid'), toggle('showGrid', s.showGrid)),
        row('grid', t('settings.gridSize'), number('gridSize', s.gridSize, 4, 200, 1, 'px')),
        row('moveHandle', t('settings.nudge'), number('nudge', s.nudge, 1, 50, 1, 'px')),
        row('moveHandle', t('settings.nudgeBig'), number('nudgeBig', s.nudgeBig, 2, 200, 1, 'px'), t('settings.nudgeBigTip')),
        row('ruler', t('field.unit'), select('unit', s.unit, UNITS.map((u) => [u, t(`unit.${u}`)]))),
        row('font', t('settings.defaultFont'), `<select data-setting="defaultFont" data-icon="font">${fonts.map((f) => `<option value="${escapeHtml(f)}" ${f ? `data-font="${escapeHtml(f)}"` : ''} ${f === s.defaultFont ? 'selected' : ''}>${escapeHtml(f || t('settings.fontDefault'))}</option>`).join('')}</select>`),
        row('pencil', t('settings.brush'), select('brush', s.brush, BRUSHES.map((b) => [b, t(`brush.${b}`)]))),
        row('lineWeight', t('draw.size'), number('penSize', s.penSize, 1, 80, 1, 'px')),
        row('palette', t('draw.color'), `<input type="color" data-setting="penColor" value="${escapeHtml(s.penColor)}"/>`),
      ].join('');
    }
    case 'appearance': {
      // Small theme buttons: the system setting and the custom theme, then 20 dark and 20 light.
      const chip = (theme) => `<span class="mini-chip" style="background:${theme.swatch[0]};border-color:${theme.swatch[2]}"><i style="background:${theme.swatch[1]}"></i><i style="background:${theme.swatch[2]}"></i></span>`;
      const tile = (id, lead, name) => `<button type="button" class="mini-theme ${s.theme === id ? 'on' : ''}" data-pick-theme="${id}" role="radio" aria-checked="${s.theme === id}" title="${escapeHtml(name)}">${lead}<span>${escapeHtml(name)}</span></button>`;
      const group = (glyph, title, list) => `<h4>${icon(glyph)}<span>${escapeHtml(title)}</span></h4><div class="mini-themes" role="radiogroup" aria-label="${escapeHtml(title)}">${list.map((theme) => tile(theme.id, chip(theme), theme.name[L])).join('')}</div>`;
      return [
        `<div class="settings-themes">
          <div class="mini-themes top">${tile('system', icon('sun'), themeName('system', L))}${tile('custom', icon('palette'), themeName('custom', L))}</div>
          ${group('moon', t('theme.darkGroup', { count: DARK_THEMES.length }), DARK_THEMES)}
          ${group('sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), LIGHT_THEMES)}
        </div>`,
        row('font', t('settings.uiFont'), `<input type="text" data-setting="fontFamily" value="${escapeHtml(s.fontFamily)}" placeholder="Segoe UI, Malgun Gothic…"/>`),
        row('fontUp', t('settings.uiFontSize'), number('fontSize', s.fontSize, 11, 18, 1, 'px')),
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
    case 'export': return [
      `<p class="settings-note">${icon('info')}<span>${escapeHtml(t('settings.exportNote'))}</span></p>`,
      row('exportImage', t('export.format'), select('exportFormat', s.exportFormat, EXPORT_DEFAULTS.map((f) => [f, t(`format.${f}`)]))),
      row('zoomIn', t('export.scale'), select('exportScale', s.exportScale, [0.5, 1, 1.5, 2, 3, 4].map((n) => [n, `${n}×`]))),
      row('opacity', t('export.quality'), range('exportQuality', s.exportQuality, 30, 100, 1, '%')),
      row('transparentBg', t('export.transparent'), toggle('exportTransparent', s.exportTransparent)),
      row('notes', t('cmd.presentNotes'), toggle('presentNotes', s.presentNotes)),
      row('refresh', t('cmd.presentLoop'), toggle('presentLoop', s.presentLoop)),
    ].join('');
    case 'files': return [
      row('clock', t('settings.autosave'), select('autosaveMinutes', s.autosaveMinutes, [0, 1, 2, 5, 10, 15, 30].map((n) => [n, n ? t('settings.everyMinutes', { n }) : t('start.never')])), t('settings.autoSaveTip')),
      row('recent', t('settings.restoreSession'), toggle('restoreSession', s.restoreSession), t('settings.restoreSessionTip')),
    ].join('');
    case 'transition': {
      // Every kind as a chip (a click plays it in the preview), then its time, ease and depth.
      const chips = TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${s.transition === kind ? 'active' : ''}" data-pick-transition="${kind}" role="radio" aria-checked="${s.transition === kind}" title="${escapeHtml(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${escapeHtml(t(`transition.${kind}`))}</span></button>`).join('');
      // The kinds across the whole width; under them the time, ease and depth beside the preview.
      return `<div class="transition-chips settings-transition-chips" role="radiogroup" aria-label="${escapeHtml(t('settings.transition'))}">${chips}</div>
        <div class="settings-transition"><div class="settings-transition-rows">${[
        row('speed', t('settings.transitionSpeed'), speedButtonsHtml(s.transitionMs, 'data-pick-speed', t, escapeHtml), t('settings.transitionSpeedTip')),
        row('clock', t('settings.transitionMs'), number('transitionMs', s.transitionMs, 200, 2000, 50, 'ms')),
        row('routeCurved', t('settings.transitionEase'), select('transitionEase', s.transitionEase, TRANSITION_EASES.map((v) => [v, t(`ease.${v}`)]))),
        row('layers', t('settings.transitionDepth'), select('transitionDepth', s.transitionDepth, TRANSITION_DEPTHS.map((v) => [v, t(`depth.${v}`)]))),
        row('home', t('settings.transitionBack'), toggle('transitionBack', s.transitionBack)),
        row('launcher', t('settings.startShowTransition'), toggle('startShowTransition', s.startShowTransition), t('settings.startShowTransitionTip')),
      ].join('')}</div>
          <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: t('transition.faceEditor') })}
          <button type="button" class="button" data-transition-preview title="${escapeHtml(t('transition.previewTip'))}">${icon('play')}<span>${escapeHtml(t('transition.preview'))}</span></button></div></div>`;
    }
    case 'ai': return aiPane(s);
    case 'start': return [
      row('home', t('settings.showStartPage'), toggle('showStartPage', s.showStartPage)),
      row('tutorial', t('settings.tutorialAtStart'), toggle('tutorialAtStart', s.tutorialAtStart)),
      row('recent', t('settings.startShowRecent'), toggle('startShowRecent', s.startShowRecent)),
      row('list', t('settings.startRecentCount'), number('startRecentCount', s.startRecentCount, 3, 30)),
      row('sparkles', t('settings.startShowBackground'), toggle('startShowBackground', s.startShowBackground)),
      row('play', t('settings.backgroundMoves'), select('backgroundKind', s.backgroundKind, [['animated', t('settings.bgAnimated')], ['still', t('settings.bgStatic')]])),
      row('sparkles', t('settings.animation'), select('animation', s.animation, ANIMATION_KINDS.map((kind) => [kind, t(`animation.${kind}`)]))),
      row('speed', t('settings.animationSpeed'), range('animationSpeed', s.animationSpeed, 0, 100, 5, '%')),
      row('opacity', t('start.bgOpacity'), range('startBgOpacity', s.startBgOpacity, 10, 100, 5, '%')),
      row('clock', t('start.bgInterval'), select('animationInterval', s.animationInterval, ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]))),
      row('dice', t('start.bgRandom'), toggle('animationRandom', s.animationRandom)),
    ].join('');
    default: return '';
  }
}

const NUMERIC = new Set(['fontSize', 'autosaveMinutes', 'gridSize', 'nudge', 'nudgeBig', 'penSize', 'exportScale', 'exportQuality', 'transitionMs', 'startRecentCount', 'animationSpeed', 'startBgOpacity', 'animationInterval']);

/** The Settings window always has this size, whatever the tab, the language or the text size (every tab fits it without scrolling). */
export const SETTINGS_SIZE = { width: 880, height: 560 };

export function openSettings(app, first = 'general') {
  if (useWindows()) return runInWindow('settings', { tab: first }, { title: t('action.settings'), ...SETTINGS_SIZE, fixed: true });
  return renderSettings(app, first);
}

export async function renderSettings(app, first = 'general') {
  let tab = first;
  const paneFor = (id) => pane(id, app.settings());
  const draw = (box) => {
    box.querySelector('.tabs').innerHTML = TABS.map(([id, glyph]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-settings-tab="${id}">${icon(glyph)}<span>${escapeHtml(t(`settings.tab.${id}`))}</span></button>`).join('');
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
        const aiPick = event.target.closest('[data-ai-provider]');
        if (aiPick) { app.updateSettings({ ai: { ...app.settings().ai, provider: aiPick.dataset.aiProvider } }, { quiet: true }); draw(box); return; }
        const show = event.target.closest('[data-ai-show]');
        if (show) { const input = box.querySelector('[data-ai="key"]'); input.type = input.type === 'password' ? 'text' : 'password'; return; }
        const keyUrl = event.target.closest('[data-ai-keyurl]');
        if (keyUrl) { openExternal(keyUrl.dataset.aiKeyurl); return; }
        const test = event.target.closest('[data-ai-test]');
        if (test) {
          const out = box.querySelector('[data-ai-result]');
          out.className = 'ai-test-result busy';
          out.textContent = t('ai.testing');
          test.disabled = true;
          askModel(app.settings().ai, { system: 'You check a connection. Answer with one short word.', prompt: 'Reply with: OK' }, aiSend)
            .then((text) => { out.className = 'ai-test-result ok'; out.textContent = t('ai.testOk', { text: text.slice(0, 60) || '—' }); })
            .catch((error) => { out.className = 'ai-test-result warn'; out.textContent = error.code ? t(error.code) : t('ai.testFailed', { error: String(error.message ?? error).slice(0, 160) }); })
            .finally(() => { test.disabled = false; });
          return;
        }
        const speed = event.target.closest('[data-pick-speed]');
        if (speed) { app.updateSettings({ transitionMs: Number(speed.dataset.pickSpeed) }, { quiet: true }); draw(box); preview(box); return; }
      });
      const apply = (event) => {
        const el = event.target;
        if (el.dataset.ai || el.dataset.aiNum) {
          const ai = app.settings().ai;
          if (el.dataset.aiNum) {
            const value = Number(el.value);
            if (el.type === 'range') (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = String(value);
            if (event.type === 'input' && el.type !== 'range') return;
            app.updateSettings({ ai: { ...ai, [el.dataset.aiNum]: value } }, { quiet: true });
            return;
          }
          const id = ai.provider;
          const current = ai.providers[id] ?? {};
          app.updateSettings({ ai: { ...ai, providers: { ...ai.providers, [id]: { ...current, [el.dataset.ai]: el.value.trim() } } } }, { quiet: true });
          // The check's state follows what is filled in.
          const problem = connectionProblem(activeConnection(app.settings().ai));
          const testButton = box.querySelector('[data-ai-test]');
          const out = box.querySelector('[data-ai-result]');
          if (testButton) testButton.disabled = Boolean(problem);
          if (out && !out.classList.contains('busy')) { out.className = `ai-test-result ${problem ? 'warn' : ''}`; out.textContent = problem ? t(problem) : t('ai.testReady'); }
          return;
        }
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
        const patch = { [key]: value };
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
        const keep = { startLayout: null };
        app.updateSettings({ ...DEFAULTS, ...keep }, { quiet: true });
        draw(box);

        app.notify('success', t('settings.resetDone'));
      }
      return false;
    },
  });
}

/** The popup at start: what the program is, the tutorial, and "show this at start". → { answer, show } */
export function tutorialOfferDialog(params) {
  return useWindows() ? runInWindow('tutorialOffer', params, { title: t('tut.offerTitle'), width: 540, height: 400 }) : renderTutorialOffer(params);
}

export async function renderTutorialOffer({ show = true } = {}) {
  let keep = show;
  const points = [['template', 'tut.introSizes'], ['shapes', 'tut.introDecorate'], ['play', 'tut.introPresent'], ['download', 'tut.introExport']];
  const answer = await openDialog({
    id: 'tutorialOffer', title: t('tut.offerTitle'), icon: 'tutorial', width: 540, className: 'tutorial-offer',
    body: `<div class="intro-top"><img class="intro-icon" src="${appIcon}" alt=""/><div>
        <div class="intro-name">MyDesigner</div><p class="intro-tagline">${escapeHtml(t('start.tagline'))}</p></div></div>
      <p class="intro-text">${escapeHtml(t('tut.introText'))}</p>
      <ul class="intro-points">${points.map(([glyph, key]) => `<li>${icon(glyph)}<span>${escapeHtml(t(key))}</span></li>`).join('')}</ul>
      <div class="intro-offer">${icon('tutorial')}<div><p><b>${escapeHtml(t('tut.offer'))}</b></p><p class="muted">${escapeHtml(t('tut.offerDetail'))}</p></div></div>`,
    buttons: [{ id: 'no', label: t('tut.later'), icon: 'close' }, { id: 'yes', label: t('tut.start'), icon: 'check', primary: true }],
    onMount: (box) => {
      const foot = box.querySelector('.popup-foot');
      const label = document.createElement('label');
      label.className = 'intro-again';
      label.innerHTML = `<input type="checkbox" data-tutorial-again ${keep ? 'checked' : ''}/><span>${escapeHtml(t('tut.showAgain'))}</span>`;
      foot.prepend(label);
      label.querySelector('input').addEventListener('change', (event) => { keep = event.target.checked; });
    },
  });
  return { answer, show: keep };
}

export function openAbout(app) {
  const params = { version: app.version() };
  return useWindows() ? runInWindow('about', params, { title: t('action.about'), width: 600, height: 430 }) : renderAbout(params);
}

export async function renderAbout({ version }) {
  const app = { version: () => version };
  const info = await appInfo().catch(() => null);
  const L = getLanguage();
  // buildinfo.js (written by `cargo xtask` next to index.html) says when and from which commit.
  const build = globalThis.__MYDESIGNER_BUILD__ ?? {};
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
    id: 'about', title: t('action.about'), icon: 'info', width: 600,
    body: `<div class="about"><div class="about-top"><img class="about-icon" src="${appIcon}" alt=""/><div class="about-text">
        <div class="about-name">MyDesigner <span class="about-version">v${escapeHtml(app.version())}</span></div>
        <p class="about-tagline">${escapeHtml(t('start.tagline'))}</p>
        <p class="about-description">${escapeHtml(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${escapeHtml(t('about.build'))}</span></div>
      <dl class="about-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

/** The list is made from the main window's commands; the dialog only shows it. */
export function openShortcuts(app) {
  const groups = [
    ['file', ['new', 'open', 'save', 'saveAs', 'export', 'print', 'closeTab', 'exit']],
    ['edit', ['undo', 'redo', 'cut', 'copy', 'paste', 'copyStyle', 'pasteStyle', 'duplicate', 'delete', 'selectAll', 'find', 'group', 'ungroup', 'lock']],
    ['insert', ['addText', 'addHeading', 'picture', 'table', 'addPage', 'duplicatePage']],
    ['arrange', ['bringFront', 'bringForward', 'sendBackward', 'sendBack', 'alignLeft', 'alignCenter', 'alignRight', 'alignTop', 'alignMiddle', 'alignBottom']],
    ['tools', ['toolSelect', 'toolHand', 'toolText', 'toolRect', 'toolRoundRect', 'toolEllipse', 'toolTriangle', 'toolStar', 'toolLine', 'toolArrow', 'toolFrame', 'toolDraw', 'toolMarker', 'toolHighlighter', 'toolEraser', 'toolSticky']],
    ['view', ['zoomIn', 'zoomOut', 'zoom100', 'zoomFit', 'leftPanel', 'rightPanel', 'present', 'settings', 'userGuide']],
  ];
  const extra = [['Ctrl+Tab', t('shortcut.nextTab')], ['Ctrl+Shift+Tab', t('shortcut.prevTab')], [t('shortcut.arrows'), t('shortcut.nudge')], [`Shift+${t('shortcut.arrows')}`, t('shortcut.nudgeBig')], [`Shift+${t('shortcut.drag')}`, t('shortcut.keepRatio')], [`Alt+${t('shortcut.drag')}`, t('shortcut.dragCopy')], [`Space+${t('shortcut.drag')}`, t('shortcut.pan')], [`Ctrl+${t('shortcut.wheel')}`, t('shortcut.zoom')], ['Enter', t('shortcut.editText')], ['Esc', t('shortcut.escape')], ['Alt', t('shortcut.menu')]];
  const params = {
    groups: groups.map(([menu, ids]) => ({ menu, rows: ids.filter((id) => app.commands[id]?.key).map((id) => [app.commands[id].icon, t(app.commands[id].label), app.commands[id].key]) })),
    extra,
  };
  return useWindows() ? runInWindow('shortcuts', params, { title: t('action.shortcuts'), width: 760, height: 620, fixed: true }) : renderShortcuts(params);
}

export async function renderShortcuts({ groups, extra }) {
  await openDialog({
    id: 'shortcuts', title: t('action.shortcuts'), icon: 'keyboard', width: 760, height: 620, className: 'shortcuts-dialog',
    body: `<div class="shortcut-columns">${groups.map(({ menu, rows }) => `<section><h3>${icon({ file: 'file', edit: 'edit', insert: 'plus', arrange: 'layers', tools: 'pointer', view: 'eye' }[menu])}<span>${escapeHtml(t(`menu.${menu}`))}</span></h3>${rows.map(([glyph, label, key]) => `<div class="shortcut-row">${icon(glyph)}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</section>`).join('')}
      <section><h3>${icon('keyboard')}<span>${escapeHtml(t('shortcut.editor'))}</span></h3>${extra.map(([key, label]) => `<div class="shortcut-row">${icon('dot')}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</section></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

