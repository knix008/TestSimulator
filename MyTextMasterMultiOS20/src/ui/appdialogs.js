// Settings, About, Document statistics, Keyboard shortcuts, the user dictionary and hashes.
// open*() is what the app calls: on the desktop each opens a window of its own (ui/winbridge.js) and
// hands it plain data; render*() draws the dialog — in that window, or over the page in the browser.
// Settings apply as they change (the settings window sends each change to the main window).
import appIcon from '../../assets/icon-256.png';
import { openDialog, confirmDialog } from './dialog.js';
import { escapeHtml, keyLabel } from './dom.js';
import { isModifierKey, keyOf } from '../domain/keys.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { DEFAULTS, EDITOR_FONTS, PREVIEW_STYLES, TAB_SIZES, ANIMATION_INTERVALS } from '../domain/settings.js';
import { COVER_FIELDS, COVER_ALIGNS, HEADER_ALIGNS, NUMBER_FORMATS, NUMBER_POSITIONS, PAGE_FIELDS, numberParts, parseCoverFieldAlign, parseFieldPos, partsText } from '../domain/printdecor.js';

const FIELD_ICONS = { title: 'heading', subtitle: 'textTool', author: 'user', department: 'department', organization: 'home', version: 'tag', date: 'calendar', modified: 'clock', docNumber: 'listOrdered', status: 'flag', keywords: 'tag', description: 'notes' };

/** Field | on the cover | where on each page — two tables side by side (Settings › Document info). */
function fieldTable(s) {
  const shown = new Set(String(s.printShowFields).split(','));
  const pos = parseFieldPos(s.printFieldPos);
  const aligns = parseCoverFieldAlign(s.printCoverFieldAlign);
  const alignOpts = [['', t('align.inherit')], ...COVER_ALIGNS.map((a) => [a, t(`align.${a}`)])];
  const alignCell = (f) => (COVER_FIELDS.includes(f) ? `<select data-cover-align="${f}" class="${aligns[f] ? 'on' : ''}" aria-label="${escapeHtml(t('settings.fieldCoverAlign'))}">${alignOpts.map(([v, l]) => `<option value="${v}" ${(aligns[f] ?? '') === v ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>` : `<span class="muted" title="${escapeHtml(t('settings.printCoverAlign'))}">${escapeHtml(t('align.inherit'))}</span>`);
  const places = [['', t('pos.none')], ...NUMBER_POSITIONS.map((p) => [p, t(`pos.${p}`)])];
  const line = (f) => `<tr><th>${icon(FIELD_ICONS[f] ?? 'tag')}<span>${escapeHtml(t(`meta.${f}`))}</span></th><td class="fp-cover">${COVER_FIELDS.includes(f) ? `<input type="checkbox" data-show-field="${f}" ${shown.has(f) ? 'checked' : ''} aria-label="${escapeHtml(t('settings.fieldCover'))}"/>` : '<span class="muted">✓</span>'}</td><td class="fp-align">${alignCell(f)}</td><td><select data-field-pos="${f}" class="${pos[f] ? 'on' : ''}">${places.map(([v, l]) => `<option value="${v}" ${(pos[f] ?? '') === v ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select></td></tr>`;
  const head = `<tr><th>${escapeHtml(t('settings.fieldName'))}</th><th class="fp-cover">${escapeHtml(t('settings.fieldCover'))}</th><th class="fp-align">${escapeHtml(t('settings.fieldCoverAlign'))}</th><th>${escapeHtml(t('settings.fieldPage'))}</th></tr>`;
  const half = Math.ceil(PAGE_FIELDS.length / 2);
  return `<div class="field-pos">${[PAGE_FIELDS.slice(0, half), PAGE_FIELDS.slice(half)].map((list) => `<table class="field-pos-table"><thead>${head}</thead><tbody>${list.map(line).join('')}</tbody></table>`).join('')}</div>`;
}
import { THEMES, LIGHT_THEMES, DARK_THEMES, themeName, customFrom, resolveTheme, CUSTOM_KEYS } from '../themes.js';
import { addWords, isWord, parseWordList } from '../domain/userdict.js';
import { download, appInfo, desktop, fileIconsStatus, openExternal, setFileIcons, setShellMenu, shellMenuStatus } from '../platform/native.js';

/** Settings › General: the Explorer menu switch shows what the registry says (Windows only). */
async function showShellMenu(box) {
  const input = box.querySelector('[data-shell-menu]');
  if (!input) return;
  const status = await shellMenuStatus().catch(() => ({ available: false, enabled: false }));
  if (!input.isConnected) return;
  input.checked = status.enabled;
  input.disabled = !status.available;
  const icons = box.querySelector('[data-file-icons]');
  const files = await fileIconsStatus().catch(() => ({ available: false, enabled: false }));
  if (!icons.isConnected) return;
  icons.checked = files.enabled;
  icons.disabled = !files.available;
  box.querySelector('[data-default-apps]').hidden = !files.available;
  const note = box.querySelector('[data-shell-note]');
  if (note) note.textContent = status.available ? '' : t('shell.windowsOnly');
}
import { runInWindow, useWindows } from './winbridge.js';
import { intervalLabel } from './startpage.js';
import { ANIMATION_KINDS } from './background.js';

const TABS = [
  ['general', 'gear'], ['appearance', 'palette'], ['custom', 'diagramThemes'], ['editor', 'edit'], ['spelling', 'spellCheck'], ['preview', 'viewPreview'], ['files', 'save'], ['docinfo', 'docInfo'], ['printing', 'print'], ['start', 'home'],
];

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const toggle = (key, value) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`;
const select = (key, value, options) => `<select data-setting="${key}">${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const number = (key, value, min, max, step = 1, unit = '') => `<input type="number" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}" style="max-width:110px"/>${unit ? `<span class="muted">${escapeHtml(unit)}</span>` : ''}`;
const range = (key, value, min, max, step, unit) => `<input type="range" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}"/><output>${value}${unit}</output>`;

/** The words the user added, each with a remove button (settings Spelling tab and the dictionary dialog). */
function dictionaryRows(all, filter = '') {
  const words = all.filter((w) => !filter || w.toLowerCase().includes(filter.toLowerCase()));
  return words.length
    ? words.map((w) => `<div class="dict-row"><span title="${escapeHtml(w)}">${escapeHtml(w)}</span><button type="button" class="icon-button dict-remove" data-dict-remove="${escapeHtml(w)}" title="${escapeHtml(t('dictionary.remove'))}" aria-label="${escapeHtml(`${t('dictionary.remove')}: ${w}`)}">${icon('close')}</button></div>`).join('')
    : `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t(all.length ? 'dictionary.noMatch' : 'dictionary.empty'))}</span></p>`;
}

/** Words typed in the add box (commas or spaces between them); null when one of them is not a word. */
function wordsFromInput(app, input) {
  const words = input.value.split(/[\s,]+/).filter(Boolean);
  const bad = words.filter((w) => !isWord(w));
  if (bad.length) { app.notify('error', t('dictionary.invalid', { word: bad.join(', ') })); return null; }
  return words;
}

function pane(tab, s, words = []) {
  const L = getLanguage();
  switch (tab) {
    case 'general': return [
      row('globe', t('settings.language'), select('language', s.language, [['ko', '한국어'], ['en', 'English']])),
      row('fileNew', t('settings.defaultKind'), select('defaultKind', s.defaultKind, [['markdown', t('kind.markdown')], ['html', t('kind.html')], ['text', t('kind.text')]]), t('settings.defaultKindTip')),
      row('statusBar', t('action.statusBar'), toggle('showStatusBar', s.showStatusBar)),
      row('panelLeft', t('action.leftPanel'), toggle('leftOpen', s.leftOpen)),
      row('panelRight', t('action.rightPanel'), toggle('rightOpen', s.rightOpen)),
      row('panelBottom', t('action.bottomPanel'), toggle('bottomOpen', s.bottomOpen)),
      row('pinTop', t('action.alwaysOnTop'), toggle('alwaysOnTop', s.alwaysOnTop)),
      row('eye', t('explorer.hidden'), toggle('showHidden', s.showHidden)),
      // Windows: "Edit with MyTextMaster" in the Explorer right-click menu (the switch reads the registry when shown).
      ...(desktop ? [row('explorer', t('settings.shellMenu'), '<label class="switch-wrap"><input type="checkbox" data-shell-menu disabled/><span class="switch"></span></label><span class="muted" data-shell-note></span>', t('settings.shellMenuTip')),
        row('fileTypes', t('settings.fileIcons'), `<label class="switch-wrap"><input type="checkbox" data-file-icons disabled/><span class="switch"></span></label><button type="button" class="button small" data-default-apps hidden title="${escapeHtml(t('fileIcons.windowsTip'))}">${icon('gear')}<span>${escapeHtml(t('fileIcons.windows'))}</span></button>`, t('settings.fileIconsTip'))] : []),
    ].join('');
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
        row('fontSizeUp', t('settings.uiFontSize'), number('fontSize', s.fontSize, 11, 18, 1, 'px')),
      ].join('');
    }
    case 'custom': {
      // The custom theme's own tab: its colours, light or dark, a theme to start from, a preview. Changing a colour uses it.
      const custom = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
      const using = s.theme === 'custom';
      const sources = THEMES.map((theme) => [theme.id, `${theme.dark ? '◐' : '○'} ${theme.name[L]}`]);
      return [
        `<div class="custom-head">${icon('palette')}<b>${escapeHtml(themeName('custom', L))}</b>
          <span class="custom-state ${using ? 'on' : ''}">${icon(using ? 'check' : 'info', 'icon tiny')}<span>${escapeHtml(t(using ? 'settings.customInUse' : 'settings.customNotInUse'))}</span></span>
          <span class="grow"></span>
          ${using ? '' : `<button type="button" class="small-button primary-ish" data-custom-use>${icon('check')}<span>${escapeHtml(t('settings.customUse'))}</span></button>`}
        </div>`,
        row('copy', t('settings.customCopyFrom'), `<select data-custom-copy><option value="">${escapeHtml(t('settings.customCopyPick'))}</option>${sources.map(([id, name]) => `<option value="${id}">${escapeHtml(name)}</option>`).join('')}</select>`),
        row('moon', t('color.dark'), `<label class="switch-wrap"><input type="checkbox" data-custom="dark" ${custom.dark ? 'checked' : ''}/><span class="switch"></span></label>`),
        `<div class="custom-colors">${CUSTOM_KEYS.map((key) => `<label class="custom-color" title="${escapeHtml(t(`color.${key}`, null, key))}"><input type="color" data-custom="${key}" value="${custom[key]}"/><span>${escapeHtml(t(`color.${key}`, null, key))}</span><code>${escapeHtml(custom[key])}</code></label>`).join('')}</div>`,
        `<div class="custom-preview" style="background:${custom.bg};color:${custom.text};border-color:${custom.border}">
          <div class="cp-bar" style="background:${custom.toolbar};border-color:${custom.border}"><b>${escapeHtml(t('settings.customPreview'))}</b><span class="cp-accent" style="background:${custom.accent};color:${custom.accentText}">${escapeHtml(t('action.save'))}</span></div>
          <div class="cp-body" style="background:${custom.chart}"><span>${escapeHtml(t('settings.customSampleText'))}</span> <span style="color:${custom.muted}">${escapeHtml(t('settings.customSampleMuted'))}</span></div>
          <div class="cp-status" style="background:${custom.status};color:${custom.muted};border-color:${custom.border}">${escapeHtml(t('status.cursor', { line: 1, lines: 12, col: 1 }))}</div>
        </div>`,
      ].join('');
    }
    case 'editor': return [
      row('font', t('settings.editorFont'), `<input type="text" list="editor-fonts" data-setting="editorFont" value="${escapeHtml(s.editorFont)}"/><datalist id="editor-fonts">${EDITOR_FONTS.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}</datalist>`),
      row('fontSizeUp', t('settings.editorFontSize'), number('editorFontSize', s.editorFontSize, 9, 32, 1, 'px')),
      row('indentMore', t('settings.tabSize'), select('tabSize', s.tabSize, TAB_SIZES.map((n) => [n, String(n)]))),
      row('whitespace', t('settings.insertSpaces'), toggle('insertSpaces', s.insertSpaces)),
      row('columnRuler', t('settings.rulerColumn'), number('rulerColumn', s.rulerColumn, 20, 400, 1, t('settings.rulerColumnUnit')), t('settings.rulerColumnTip')),
      // The on / off switches in two aligned columns (the tab fits the fixed window without scrolling).
      `<div class="settings-grid">${[
        row('wrap', t('action.wordWrap'), toggle('wordWrap', s.wordWrap)),
        row('minimap', t('action.minimap'), toggle('minimap', s.minimap)),
        row('columnRuler', t('action.columnRuler'), toggle('columnRuler', s.columnRuler), t('settings.rulerColumnTip')),
        row('lineNumbers', t('action.lineNumbers'), toggle('lineNumbers', s.lineNumbers)),
        row('indentGuides', t('action.indentGuides'), toggle('indentGuides', s.indentGuides)),
        row('changeHistory', t('action.changeHistory'), toggle('changeHistory', s.changeHistory)),
        row('activeLine', t('action.activeLine'), toggle('highlightActiveLine', s.highlightActiveLine)),
        row('whitespace', t('action.whitespace'), toggle('showWhitespace', s.showWhitespace)),
        row('codeInline', t('settings.autoCloseBrackets'), toggle('autoCloseBrackets', s.autoCloseBrackets)),
        row('image', t('action.inlineImages'), toggle('inlineImages', s.inlineImages)),
      ].join('')}</div>`,
    ].join('');
    case 'spelling': return [
      row('spellCheck', t('action.spellCheck'), toggle('spellCheck', s.spellCheck)),
      row('globe', t('submenu.spellLanguages'), select('spellLanguages', s.spellLanguages, [['both', t('spell.both')], ['en', t('spell.en')], ['ko', t('spell.ko')]])),
      `<p class="muted settings-note">${icon('info')}<span>${escapeHtml(t('settings.spellNote'))}</span></p>`,
      // The user dictionary right here: add a word, see every added word, remove one.
      `<section class="settings-dict">
        <h4>${icon('dictionary')}<span>${escapeHtml(t('dictionary.userWords'))}</span><span class="dict-count muted">${escapeHtml(t('dictionary.count', { n: words.length }))}</span>
          <span class="grow"></span><button type="button" class="small-button" data-open-dictionary title="${escapeHtml(t('dictionary.manageTip'))}">${icon('dictionary')}<span>${escapeHtml(t('dictionary.manage'))}</span></button></h4>
        <div class="dict-add"><div class="search-box">${icon('dictionaryAdd')}<input data-dict-word data-own-enter placeholder="${escapeHtml(t('dictionary.placeholder'))}"/></div><button type="button" class="button primary" data-dict-add>${icon('plus')}<span>${escapeHtml(t('dictionary.add'))}</span></button>
          <div class="search-box dict-filter">${icon('filter')}<input data-dict-filter placeholder="${escapeHtml(t('dictionary.filter'))}"/></div></div>
        <div class="dict-list">${dictionaryRows(words)}</div>
      </section>`,
    ].join('');
    case 'preview': return [
      row('viewSplit', t('settings.viewMode'), select('viewMode', s.viewMode, [['editor', t('action.viewEditor')], ['split', t('action.viewSplit')], ['preview', t('action.viewPreview')]])),
      row('syncScroll', t('action.syncScroll'), toggle('syncScroll', s.syncScroll)),
      row('viewPreview', t('submenu.previewStyle'), select('previewStyle', s.previewStyle, PREVIEW_STYLES.map((id) => [id, t(`previewStyle.${id}`)]))),
      row('warning', t('settings.previewScripts'), toggle('previewScripts', s.previewScripts), t('settings.previewScriptsTip')),
      `<p class="muted settings-note">${icon('info')}<span>${escapeHtml(t('settings.previewScriptsTip'))}</span></p>`,
    ].join('');
    case 'files': return [
      row('save', t('settings.autoSave'), toggle('autoSave', s.autoSave), t('settings.autoSaveTip')),
      row('clock', t('settings.autoSaveSeconds'), number('autoSaveSeconds', s.autoSaveSeconds, 5, 600, 5, t('settings.seconds'))),
      row('recent', t('settings.restoreSession'), toggle('restoreSession', s.restoreSession), t('settings.restoreSessionTip')),
    ].join('');
    case 'docinfo': {
      // The information a new document gets (and what saving does), and which of it the printed cover shows.
      // Compact label | box pairs (three to a line), then the switches, then the print table.
      const pair = (glyph, label, control, tip = '') => `<label class="meta-pair" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="meta-pair-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span>${control}</label>`;
      const textIn = (key, placeholder = '') => `<input type="text" data-setting="${key}" value="${escapeHtml(s[key])}" placeholder="${escapeHtml(placeholder)}" spellcheck="false"/>`;
      return [
        `<h4 class="settings-subhead first" title="${escapeHtml(t('settings.metaNote'))}">${icon('docInfo')}<span>${escapeHtml(t('settings.metaDefaults'))}</span></h4>`,
        `<div class="meta-pairs">${[
          pair('user', t('meta.author'), textIn('metaAuthor')),
          pair('department', t('meta.department'), textIn('metaDepartment')),
          pair('home', t('meta.organization'), textIn('metaOrganization')),
          pair('tag', t('meta.version'), textIn('metaVersion', '1.0')),
          pair('flag', t('meta.status'), textIn('metaStatus', t('meta.statusHint'))),
        ].join('')}</div>`,
        `<div class="meta-switches">${pair('save', t('settings.metaOnSave'), toggle('metaOnSave', s.metaOnSave), t('settings.metaOnSaveTip'))}${pair('edit', t('settings.metaFillDefaults'), toggle('metaFillDefaults', s.metaFillDefaults), t('settings.metaFillDefaultsTip'))}</div>`,
        `<h4 class="settings-subhead">${icon('print')}<span>${escapeHtml(t('settings.metaPrintShow'))}</span></h4>`,
        fieldTable(s),
      ].join('');
    }
    case 'printing': {
      const align = (key) => select(key, s[key], HEADER_ALIGNS.map((a) => [a, t(`align.${a}`)]));
      const textIn = (key, wide = true) => `<input type="text" data-setting="${key}" value="${escapeHtml(s[key])}" spellcheck="false" class="${wide ? 'grow-input' : ''}"/>`;
      const lang = getLanguage();
      const formats = NUMBER_FORMATS.map((f) => [f, `${f === 'custom' ? t('pnum.custom') : partsText(numberParts(f, { lang }), 4, 12)}${f === 'custom' ? '' : `  ·  ${t(`pnum.${f}`)}`}`]);
      return [
        `<div class="settings-grid">${[
          row('coverPage', t('print.part.cover'), toggle('printCover', s.printCover), t('settings.printCoverTip')),
          row('figureList', t('print.part.figures'), toggle('printFigures', s.printFigures)),
          row('toc', t('print.part.toc'), toggle('printToc', s.printToc)),
          row('listOrdered', t('settings.printTocNumbers'), toggle('printTocNumbers', s.printTocNumbers)),
        ].join('')}</div>`,
        row('outline', t('settings.printTocDepth'), select('printTocDepth', s.printTocDepth, [1, 2, 3, 4, 5, 6].map((n) => [n, t('settings.tocDepth', { n })]))),
        row('pageHeader', t('print.header'), `<span class="ctl-multi">${toggle('printHeader', s.printHeader)}${align('printHeaderAlign')}${textIn('printHeaderText')}</span>`, t('settings.placeholders')),
        row('pageFooter', t('print.footer'), `<span class="ctl-multi">${toggle('printFooter', s.printFooter)}${align('printFooterAlign')}${textIn('printFooterText')}</span>`, t('settings.placeholders')),
        row('pageNumber', t('print.pageNumber'), `<span class="ctl-multi">${toggle('printPageNumber', s.printPageNumber)}${select('printPageNumberPos', s.printPageNumberPos, NUMBER_POSITIONS.map((p) => [p, t(`pos.${p}`)]))}${select('printPageNumberFormat', s.printPageNumberFormat, formats)}</span>`),
        ...(s.printPageNumberFormat === 'custom' ? [row('edit', t('settings.pageNumberTemplate'), textIn('printPageNumberTemplate'), t('settings.pageNumberTemplateTip'))] : []),
        row('alignCenter', t('settings.printCoverAlign'), select('printCoverAlign', s.printCoverAlign, COVER_ALIGNS.map((a) => [a, t(`align.${a}`)]))),
        row('tag', t('settings.printFieldLabels'), toggle('printFieldLabels', s.printFieldLabels), t('settings.printFieldLabelsTip')),
        row('coverPage', t('settings.printDecorOnCover'), toggle('printDecorOnCover', s.printDecorOnCover)),
        `<p class="muted settings-note">${icon('info')}<span>${escapeHtml(t('settings.placeholders'))}</span></p>`,
      ].join('');
    }
    case 'start': return [
      row('home', t('settings.showStartPage'), toggle('showStartPage', s.showStartPage)),
      row('recent', t('settings.startShowRecent'), toggle('startShowRecent', s.startShowRecent)),
      row('list', t('settings.startRecentCount'), number('startRecentCount', s.startRecentCount, 3, 20)),
      row('samples', t('settings.startShowSamples'), toggle('startShowSamples', s.startShowSamples)),
      row('sparkles', t('settings.startShowBackground'), toggle('startShowBackground', s.startShowBackground)),
      row('play', t('settings.backgroundMoves'), select('backgroundKind', s.backgroundKind, [['animated', t('settings.bgAnimated')], ['static', t('settings.bgStatic')]])),
      row('sparkles', t('settings.animation'), select('animation', s.animation, ANIMATION_KINDS.map((kind) => [kind, t(`animation.${kind}`)]))),
      row('speed', t('settings.animationSpeed'), range('animationSpeed', s.animationSpeed, 0, 100, 5, '%')),
      row('opacity', t('start.cardOpacity'), range('startCardOpacity', s.startCardOpacity, 0, 100, 5, '%')),
      row('clock', t('start.bgInterval'), select('animationInterval', s.animationInterval, ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]))),
      row('dice', t('start.bgRandom'), toggle('animationRandom', s.animationRandom)),
    ].join('');
    default: return '';
  }
}

const NUMERIC = new Set(['printTocDepth', 'rulerColumn', 'fontSize', 'editorFontSize', 'tabSize', 'autoSaveSeconds', 'startRecentCount', 'animationSpeed', 'startCardOpacity', 'animationInterval']);

/** The Settings window always has this size, whatever the tab, the language or the text size (every tab fits it without scrolling). */
export const SETTINGS_SIZE = { width: 880, height: 560 };

export function openSettings(app, first = 'general') {
  if (useWindows()) return runInWindow('settings', { tab: first }, { title: t('action.settings'), ...SETTINGS_SIZE, fixed: true });
  return renderSettings(app, first);
}

export async function renderSettings(app, first = 'general') {
  let tab = first;
  const paneFor = (id) => pane(id, app.settings(), app.userWords());
  let dictFilter = '';
  /** Only the dictionary part of the Spelling tab is drawn again (the add box keeps its focus). */
  const drawDictionary = (box) => {
    const list = box.querySelector('.settings-dict .dict-list');
    if (!list) return;
    list.innerHTML = dictionaryRows(app.userWords(), dictFilter);
    box.querySelector('.settings-dict .dict-count').textContent = t('dictionary.count', { n: app.userWords().length });
  };
  const addTyped = (box) => {
    const input = box.querySelector('.settings-dict [data-dict-word]');
    const words = wordsFromInput(app, input);
    if (!words?.length) return;
    app.setUserDictionary(addWords(app.userWords(), words));
    app.notify('success', t('notice.dictionaryAdded', { word: words.join(', ') }));
    input.value = '';
    input.focus();
    drawDictionary(box);
  };
  const draw = (box) => {
    box.querySelector('.tabs').innerHTML = TABS.map(([id, glyph]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-settings-tab="${id}">${icon(glyph)}<span>${escapeHtml(t(`settings.tab.${id}`))}</span></button>`).join('');
    box.querySelector('.settings-pane').innerHTML = paneFor(tab);
    dictFilter = ''; // the pane comes back with an empty "find a word" box
    if (tab === 'general') showShellMenu(box);
  };
  /** A colour of the custom theme changed (or all of them): the custom theme is used from then on. */
  const setCustom = (box, patch) => {
    const s = app.settings();
    const base = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
    app.updateSettings({ theme: 'custom', customTheme: { ...base, ...patch } }, { quiet: true });
    draw(box);
  };
  await openDialog({
    id: 'settings', title: t('action.settings'), icon: 'gear', width: SETTINGS_SIZE.width, height: SETTINGS_SIZE.height, className: 'settings-dialog',
    body: '<div class="tabs" role="tablist"></div><div class="settings-pane form-rows"></div>',
    buttons: [{ id: 'reset', label: t('settings.reset'), icon: 'refresh', danger: true }, { id: 'close', label: t('action.close'), icon: 'check', primary: true }],
    onMount: (box) => {
      draw(box);

      box.addEventListener('change', (event) => {
        if (!event.target.matches('[data-file-icons]')) return;
        event.target.disabled = true;
        setFileIcons(event.target.checked, getLanguage() === 'ko')
          .then((status) => app.notify('success', !status.enabled ? t('fileIcons.off') : status.blocked.length ? t('fileIcons.blocked', { list: status.blocked.map((e) => `.${e}`).join(' ') }) : t('fileIcons.on')))
          .catch((error) => app.notify('error', String(error?.message ?? error)))
          .finally(() => showShellMenu(box));
      });
      box.addEventListener('change', (event) => {
        if (!event.target.matches('[data-shell-menu]')) return;
        const on = event.target.checked;
        event.target.disabled = true;
        setShellMenu(on, { file: t('shell.editWith'), folder: t('shell.openFolder') })
          .then((status) => app.notify('success', t(status.enabled ? 'shell.added' : 'shell.removed')))
          .catch((error) => app.notify('error', String(error?.message ?? error)))
          .finally(() => showShellMenu(box));
      });
      box.addEventListener('click', (event) => {
        if (event.target.closest('[data-default-apps]')) { openExternal('ms-settings:defaultapps?registeredAppUser=MyTextMaster').catch((error) => app.notify('error', String(error?.message ?? error))); return; }
        const button = event.target.closest('[data-settings-tab]');
        if (button) { tab = button.dataset.settingsTab; draw(box); return; }
        const pick = event.target.closest('[data-pick-theme]');
        if (pick) {
          const id = pick.dataset.pickTheme;
          if (id === 'custom') setCustom(box, {}); else { app.updateSettings({ theme: id }, { quiet: true }); draw(box); }
          return;
        }
        if (event.target.closest('[data-custom-use]')) { setCustom(box, {}); return; }
        if (event.target.closest('[data-dict-add]')) { addTyped(box); return; }
        const remove = event.target.closest('[data-dict-remove]');
        if (remove) {
          const word = remove.dataset.dictRemove;
          app.setUserDictionary(app.userWords().filter((w) => w !== word));
          app.notify('success', t('notice.dictionaryRemoved', { word }));
          drawDictionary(box);
          return;
        }
        if (event.target.closest('[data-open-dictionary]')) {
          // Import, export and clear live in the dictionary dialog; its changes show here when it closes.
          Promise.resolve(openUserDictionary(app)).finally(() => { app.reloadUserWords?.(); drawDictionary(box); });
        }
      });
      box.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing && event.target.matches('.settings-dict [data-dict-word]')) { event.preventDefault(); event.stopPropagation(); addTyped(box); }
      }, true);
      box.addEventListener('input', (event) => {
        if (event.target.matches('.settings-dict [data-dict-filter]')) { dictFilter = event.target.value; drawDictionary(box); }
      });
      const apply = (event) => {
        const el = event.target;
        if (el.matches('[data-custom-copy]')) {
          if (event.type === 'change' && el.value) setCustom(box, customFrom(resolveTheme(el.value)));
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
        if (el.dataset.coverAlign !== undefined) {
          if (event.type === 'change') {
            el.classList.toggle('on', Boolean(el.value));
            app.updateSettings({ printCoverFieldAlign: [...box.querySelectorAll('[data-cover-align]')].filter((x) => x.value).map((x) => `${x.dataset.coverAlign}:${x.value}`).join(',') }, { quiet: true });
          }
          return;
        }
        if (el.dataset.fieldPos !== undefined) {
          if (event.type === 'change') {
            const map = Object.fromEntries([...box.querySelectorAll('[data-field-pos]')].map((x) => [x.dataset.fieldPos, x.value]));
            el.classList.toggle('on', Boolean(el.value));
            app.updateSettings({ printFieldPos: PAGE_FIELDS.filter((f) => map[f]).map((f) => `${f}:${map[f]}`).join(',') }, { quiet: true });
          }
          return;
        }
        if (el.dataset.showField) {
          if (event.type === 'change') app.updateSettings({ printShowFields: [...box.querySelectorAll('[data-show-field]')].filter((c) => c.checked).map((c) => c.dataset.showField).join(',') }, { quiet: true });
          return;
        }
        const key = el.dataset.setting;
        if (!key) return;
        let value = el.type === 'checkbox' ? el.checked : el.value;
        if (NUMERIC.has(key)) value = Number(value);
        if (el.type === 'range') el.nextElementSibling.textContent = `${value}%`;
        if (event.type === 'input' && el.type !== 'range' && el.type !== 'color') return;
        const patch = { [key]: value };
        if (key === 'theme' && value === 'custom' && !app.settings().customTheme) patch.customTheme = customFrom(resolveTheme(app.settings().theme));
        app.updateSettings(patch, { quiet: true });
        // Another language or the custom theme's colours: the panel is drawn again.
        if (key === 'printPageNumberFormat') { draw(box); return; }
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
        const keep = { startLayout: null, explorerRoot: app.settings().explorerRoot };
        app.updateSettings({ ...DEFAULTS, ...keep }, { quiet: true });
        draw(box);

        app.notify('success', t('settings.resetDone'));
      }
      return false;
    },
  });
}

export function openAbout(app) {
  const params = { version: app.version() };
  return useWindows() ? runInWindow('about', params, { title: t('action.about'), width: 600, height: 520 }) : renderAbout(params);
}

export async function renderAbout({ version }) {
  const app = { version: () => version };
  const info = await appInfo().catch(() => null);
  const L = getLanguage();
  const built = typeof __BUILD_DATE__ === 'string' ? new Date(__BUILD_DATE__) : null;
  const rows = [
    ['tag', t('about.version'), `v${app.version()}`],
    ['calendar', t('about.built'), built ? built.toLocaleString(L === 'ko' ? 'ko-KR' : 'en-US') : '—'],
    ['hyperlink', t('about.commit'), info?.commit ?? (typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '—')],
    ['server', t('about.platform'), info ? `${info.os} · ${info.arch}` : `${t('status.web')} · ${navigator.userAgent.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/)?.[0] ?? ''}`],
    ['layers', t('about.runtime'), info ? `Tauri ${info.tauri} · ${info.profile}` : 'Web'],
    ['user', t('about.author'), 'SHKWON (knix008@naver.com)'],
  ];
  await openDialog({
    id: 'about', title: t('action.about'), icon: 'info', width: 600,
    body: `<div class="about"><div class="about-top"><img class="about-icon" src="${appIcon}" alt=""/><div class="about-text">
        <div class="about-name">MyTextMaster <span class="about-version">v${escapeHtml(app.version())}</span></div>
        <p class="about-tagline">${escapeHtml(t('start.tagline'))}</p>
        <p class="about-description">${escapeHtml(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${escapeHtml(t('about.build'))}</span></div>
      <dl class="about-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl>
      <div class="about-section">${icon('star')}<span>${escapeHtml(t('about.libraries'))}</span></div>
      <p class="about-description muted">CodeMirror 6 · marked · DOMPurify · Tauri 2 · Vite</p></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

/** The statistics are counted in the main window; the dialog only shows them. */
export function openStats(app) {
  const params = statsParams(app);
  if (!params) return undefined;
  return useWindows() ? runInWindow('stats', params, { title: t('action.stats'), width: 460, height: 420 }) : renderStats(params);
}

function statsParams(app) {
  const doc = app.activeDoc();
  if (!doc) return null;
  const s = app.stats(doc);
  const editor = app.editor();
  const selected = editor.selection().text;
  const rows = [
    ['wordCount', t('stats.words'), s.words],
    ['textTool', t('stats.chars'), s.chars],
    ['trimSpace', t('stats.noSpaces'), s.noSpaces],
    ['lineNumbers', t('stats.lines'), s.lines],
    ['notes', t('stats.paragraphs'), s.paragraphs],
    ['clock', t('stats.reading'), t('stats.minutes', { n: s.minutes })],
    ['encoding', t('stats.encoding'), `${app.encodingLabel(doc.encoding)} · ${doc.eol.toUpperCase()}`],
    ['file', t('stats.kind'), t(`kind.${doc.kind}`)],
  ];
  return { name: doc.name, rows, selected: selected.length };
}

export async function renderStats({ name, rows, selected }) {
  await openDialog({
    id: 'stats', title: t('action.stats'), icon: 'docStats', width: 460,
    body: `<p class="stats-name">${icon('file')}<b>${escapeHtml(name)}</b></p><dl class="about-table stats-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${escapeHtml(label)}</span></dt><dd>${escapeHtml(typeof value === 'number' ? value.toLocaleString() : value)}</dd>`).join('')}</dl>${selected ? `<p class="muted">${escapeHtml(t('stats.selection', { n: selected.toLocaleString() }))}</p>` : ''}`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

/** The list is made from the main window's commands; the dialog only shows it. */
/**
 * Help › Shortcuts — the shortcut mapper (Notepad++'s Settings › Shortcut Mapper): every command with its
 * key. Click a key and press the new one (Backspace / Delete: no key, Esc: keep); a key another command
 * had moves here and that command loses it. Reset puts one key (or all) back. OK saves; the app stores
 * only what differs from the shipped keys (domain/keys.js).
 */
export async function openShortcuts(app) {
  const defaults = app.defaultKeys();
  const rows = Object.entries(app.commands)
    .filter(([id, c]) => c.label && !/Menu$/.test(id) && id !== 'theme')
    .map(([id, c]) => ({ id, icon: c.icon, label: t(c.label, c.labelParams), key: c.key ?? '', def: defaults[id] ?? '' }))
    .sort((a, b) => a.label.localeCompare(b.label, getLanguage()));
  const extra = [['Ctrl+Tab', t('shortcut.nextTab')], ['Ctrl+Shift+Tab', t('shortcut.prevTab')], ['Alt+↑ / Alt+↓', t('shortcut.moveLine')], ['Ctrl+D', t('shortcut.selectNext')], ['Alt+' + t('shortcut.click'), t('shortcut.multiCursor')], ['Alt', t('shortcut.menu')]];
  const params = { rows, extra };
  const result = await (useWindows() ? runInWindow('shortcuts', params, { title: t('action.shortcuts'), width: 760, height: 640, fixed: true }) : renderShortcuts(params));
  if (result && typeof result === 'object' && result.keys) app.setShortcuts(result.keys);
}

const normKey = (k) => String(k).split('+').sort().join('+');

export async function renderShortcuts({ rows, extra }) {
  const keys = Object.fromEntries(rows.map((r) => [r.id, r.key]));
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  let capturing = null;
  let box = null;
  const keyText = (k) => (k ? keyLabel(k) : '—');
  const note = (text, warn = false) => { const el = box?.querySelector('[data-keymap-note]'); if (el) { el.textContent = text; el.classList.toggle('warn', warn); } };
  const drawRow = (id) => {
    const row = box?.querySelector(`[data-keymap-row="${id}"]`);
    if (!row) return;
    const k = keys[id];
    row.classList.toggle('changed', (k || '') !== (byId[id].def || ''));
    const b = row.querySelector('[data-keymap-key]');
    b.textContent = capturing === id ? t('keymap.press') : keyText(k);
    b.classList.toggle('capturing', capturing === id);
    b.classList.toggle('empty', !k);
  };
  const drawAll = () => rows.forEach((r) => drawRow(r.id));
  const assign = (id, key) => {
    let moved = null;
    if (key) {
      for (const other of Object.keys(keys)) if (other !== id && keys[other] && normKey(keys[other]) === normKey(key)) { keys[other] = ''; moved = other; drawRow(other); }
    }
    keys[id] = key;
    drawRow(id);
    if (moved) note(t('keymap.moved', { key: keyLabel(key), from: byId[moved].label }), true);
    else note(key ? t('keymap.set', { key: keyLabel(key), name: byId[id].label }) : t('keymap.cleared', { name: byId[id].label }));
  };
  const onKey = (event) => {
    if (!capturing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (isModifierKey(event.key)) return;
    const id = capturing;
    capturing = null;
    if (event.key === 'Escape') { drawRow(id); note(''); return; }
    if ((event.key === 'Backspace' || event.key === 'Delete') && !event.ctrlKey && !event.altKey && !event.shiftKey) { assign(id, ''); return; }
    assign(id, keyOf(event));
  };
  const list = rows.map((r) => `<div class="keymap-row" data-keymap-row="${r.id}" data-search="${escapeHtml(`${r.label} ${r.id}`.toLowerCase())}">${icon(r.icon || 'dot')}<span class="keymap-label" title="${escapeHtml(r.label)}">${escapeHtml(r.label)}</span><button type="button" class="keymap-key" data-keymap-key="${r.id}" title="${escapeHtml(t('keymap.clickTip'))}"></button><button type="button" class="icon-button" data-keymap-reset="${r.id}" title="${escapeHtml(t('keymap.reset'))}${r.def ? ` (${escapeHtml(keyLabel(r.def))})` : ''}">${icon('undo')}</button><button type="button" class="icon-button" data-keymap-clear="${r.id}" title="${escapeHtml(t('keymap.clear'))}">${icon('close')}</button></div>`).join('');
  const answer = await openDialog({
    id: 'shortcuts', title: t('action.shortcuts'), icon: 'keyboard', width: 760, height: 640, className: 'shortcuts-dialog keymap-dialog',
    body: `<div class="keymap-tools"><div class="search-box">${icon('search')}<input type="search" data-keymap-filter placeholder="${escapeHtml(t('keymap.filter'))}" /></div><label class="keymap-only"><input type="checkbox" data-keymap-only /> ${escapeHtml(t('keymap.onlyKeys'))}</label></div>
      <div class="keymap-list" role="list">${list}</div>
      <p class="keymap-note" data-keymap-note>${escapeHtml(t('keymap.hint'))}</p>
      <details class="keymap-extra"><summary>${icon('keyboard')}<span>${escapeHtml(t('shortcut.editor'))}</span></summary>${extra.map(([key, label]) => `<div class="shortcut-row">${icon('dot')}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</details>`,
    buttons: [{ id: 'defaults', label: t('keymap.resetAll'), icon: 'undo', danger: true }, { id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount(el) {
      box = el;
      drawAll();
      // On the window, capture phase: before the dialog's own Esc / Enter handling on the document.
      el.ownerDocument.defaultView.addEventListener('keydown', onKey, true);
      const filter = () => {
        const q = el.querySelector('[data-keymap-filter]').value.trim().toLowerCase();
        const only = el.querySelector('[data-keymap-only]').checked;
        for (const row of el.querySelectorAll('[data-keymap-row]')) row.hidden = Boolean((q && !row.dataset.search.includes(q) && !(keys[row.dataset.keymapRow] || '').toLowerCase().includes(q)) || (only && !keys[row.dataset.keymapRow]));
      };
      el.querySelector('[data-keymap-filter]').addEventListener('input', filter);
      el.querySelector('[data-keymap-only]').addEventListener('change', filter);
      el.addEventListener('click', (event) => {
        const k = event.target.closest('[data-keymap-key]');
        if (k) { const prev = capturing; capturing = k.dataset.keymapKey; if (prev) drawRow(prev); drawRow(capturing); note(t('keymap.hint')); return; }
        const reset = event.target.closest('[data-keymap-reset]');
        if (reset) { capturing = null; assign(reset.dataset.keymapReset, byId[reset.dataset.keymapReset].def); return; }
        const clear = event.target.closest('[data-keymap-clear]');
        if (clear) { capturing = null; assign(clear.dataset.keymapClear, ''); }
      });
    },
    onButton(id) {
      if (id === 'defaults') { capturing = null; for (const r of rows) keys[r.id] = r.def; drawAll(); note(t('keymap.allReset')); return false; }
      return true;
    },
  });
  box?.ownerDocument.defaultView?.removeEventListener('keydown', onKey, true);
  return answer === 'ok' ? { keys } : 'cancel';
}

/** The user's dictionary: words the spell checker accepts. Add, remove, import and export (one word per line). */
export function openUserDictionary(app) {
  if (useWindows()) return runInWindow('dictionary', { words: app.userWords() }, { title: t('action.userDictionary'), width: 560, height: 560, fixed: true });
  return renderDictionary(app);
}

export async function renderDictionary(app) {
  let filter = '';
  const draw = (box) => {
    box.querySelector('.dict-count').textContent = t('dictionary.count', { n: app.userWords().length });
    box.querySelector('.dict-list').innerHTML = dictionaryRows(app.userWords(), filter);
  };
  const add = (box) => {
    const input = box.querySelector('[data-dict-word]');
    const words = wordsFromInput(app, input);
    if (!words?.length) return;
    app.setUserDictionary(addWords(app.userWords(), words));
    input.value = '';
    draw(box);
  };
  await openDialog({
    id: 'dictionary', title: t('action.userDictionary'), icon: 'dictionary', width: 560, height: 560, className: 'dictionary-dialog',
    body: `<p class="muted">${escapeHtml(t('dictionary.about'))}</p>
      <div class="dict-add"><div class="search-box">${icon('dictionaryAdd')}<input data-dict-word data-own-enter placeholder="${escapeHtml(t('dictionary.placeholder'))}" autofocus/></div><button type="button" class="button primary" data-dict-add>${icon('plus')}<span>${escapeHtml(t('dictionary.add'))}</span></button></div>
      <div class="dict-tools"><div class="search-box">${icon('filter')}<input data-dict-filter placeholder="${escapeHtml(t('dictionary.filter'))}"/></div><span class="dict-count muted"></span></div>
      <div class="dict-list"></div>`,
    buttons: [
      { id: 'import', label: t('dictionary.import'), icon: 'importFile' },
      { id: 'export', label: t('dictionary.export'), icon: 'exportFile' },
      { id: 'clear', label: t('dictionary.clear'), icon: 'trash', danger: true },
      { id: 'close', label: t('action.close'), icon: 'check', primary: true },
    ],
    onMount: (box) => {
      draw(box);
      box.addEventListener('click', (event) => {
        if (event.target.closest('[data-dict-add]')) add(box);
        const remove = event.target.closest('[data-dict-remove]');
        if (remove) { app.setUserDictionary(app.userWords().filter((w) => w !== remove.dataset.dictRemove)); draw(box); }
      });
      box.querySelector('[data-dict-word]').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); add(box); } });
      box.querySelector('[data-dict-filter]').addEventListener('input', (event) => { filter = event.target.value; draw(box); });
    },
    onButton: async (id, box) => {
      if (id === 'close') return true;
      if (id === 'export') { download('MyTextMaster-dictionary.txt', `${app.userWords().join('\n')}\n`); return false; }
      if (id === 'clear') {
        if ((await confirmDialog({ title: t('dictionary.clear'), message: t('dictionary.clearConfirm'), yes: t('dictionary.clear'), danger: true, icon: 'trash' })) === 'yes') { app.setUserDictionary([]); draw(box); }
        return false;
      }
      if (id === 'import') {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.txt,.dic,text/plain';
        input.addEventListener('change', async () => {
          const file = input.files?.[0];
          if (!file) return;
          const words = parseWordList(await file.text()).map((line) => line.split('/')[0]).filter(isWord);
          app.setUserDictionary(addWords(app.userWords(), words));
          app.notify('success', t('dictionary.imported', { n: words.length }));
          draw(box);
        });
        input.click();
        return false;
      }
      return true;
    },
  });
}

/** Hashes of a text (Tools › Hash): rows of [algorithm, hex]; each has a copy button. */
export function openHash(params) {
  return useWindows() ? runInWindow('hash', params, { title: t('action.hashSelection'), width: 640, height: 260 }) : renderHash(params);
}

export async function renderHash({ n, rows }, copy = (text) => navigator.clipboard.writeText(text)) {
  await openDialog({
    id: 'hash', title: t('action.hashSelection'), icon: 'hashTool', width: 640,
    body: `<p class="muted">${escapeHtml(t('hash.of', { n: n.toLocaleString() }))}</p>${rows.map(([name, value]) => `<div class="hash-row"><b>${name}</b><code>${value}</code><button class="icon-button" data-copy="${value}" title="${escapeHtml(t('action.copy'))}">${icon('copy')}</button></div>`).join('')}`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => box.addEventListener('click', (event) => { const b = event.target.closest('[data-copy]'); if (b) copy(b.dataset.copy); }),
  });
}
