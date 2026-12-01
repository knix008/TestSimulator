// Settings, About, Document statistics, Keyboard shortcuts, the user dictionary and hashes.
// open*() is what the app calls: on the desktop each opens a window of its own (ui/winbridge.js) and
// hands it plain data; render*() draws the dialog — in that window, or over the page in the browser.
// Settings apply as they change (the settings window sends each change to the main window).
import { openDialog, confirmDialog } from './dialog.js';
import { escapeHtml, keyLabel } from './dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { DEFAULTS, UNITS, ANIMATION_INTERVALS } from '../domain/settings.js';
import { THEMES, LIGHT_THEMES, DARK_THEMES, themeName, customFrom, resolveTheme, CUSTOM_KEYS } from '../themes.js';
import { appInfo } from '../platform/native.js';
import { runInWindow, useWindows } from './winbridge.js';
import { intervalLabel } from './startpage.js';
import { ANIMATION_KINDS } from './background.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';

const TABS = [
  ['general', 'gear'], ['appearance', 'palette'], ['custom', 'diagramThemes'], ['canvas', 'grid'], ['drawing', 'brush'], ['files', 'save'], ['start', 'home'],
];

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
      row('statusBar', t('action.statusBar'), toggle('showStatusBar', s.showStatusBar)),
      row('panelLeft', t('action.leftPanel'), toggle('leftOpen', s.leftOpen)),
      row('panelRight', t('action.rightPanel'), toggle('rightOpen', s.rightOpen)),
      row('panelBottom', t('action.bottomPanel'), toggle('bottomOpen', s.bottomOpen)),
      row('pinTop', t('action.alwaysOnTop'), toggle('alwaysOnTop', s.alwaysOnTop)),
      ...(globalThis.window?.__TAURI_INTERNALS__ ? [row('gpu', t('settings.hardwareAcceleration'), toggle('hardwareAcceleration', s.hardwareAcceleration), t('settings.hardwareAccelerationTip'))] : []),
      row('swatches', t('action.togglePalette'), toggle('showPalette', s.showPalette)),
      row('eye', t('explorer.hidden'), toggle('showHidden', s.showHidden)),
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
    case 'canvas': return [
      row('ruler', t('action.toggleRulers'), toggle('showRulers', s.showRulers)),
      row('grid', t('action.toggleGrid'), toggle('showGrid', s.showGrid)),
      row('gridSize', t('settings.gridSize'), number('gridSize', s.gridSize, 0.1, 1000, 1, 'px')),
      row('grid', t('settings.gridMajor'), number('gridMajor', s.gridMajor, 1, 50, 1)),
      row('guides', t('action.toggleGuides'), toggle('showGuides', s.showGuides)),
      row('pageA4', t('action.togglePage'), toggle('showPage', s.showPage)),
      row('magnet', t('action.toggleSnap'), toggle('snap', s.snap)),
      row('grid', t('snap.grid'), toggle('snapGrid', s.snapGrid)),
      row('guides', t('snap.guides'), toggle('snapGuides', s.snapGuides)),
      row('snapObjects', t('snap.objects'), toggle('snapObjects', s.snapObjects)),
      row('nodeTool', t('snap.nodes'), toggle('snapNodes', s.snapNodes)),
      row('target', t('settings.snapDistance'), number('snapDistance', s.snapDistance, 2, 30, 1, 'px')),
    ].join('');
    case 'drawing': return [
      row('selectTool', t('settings.selectInGroups'), toggle('selectInGroups', s.selectInGroups), t('settings.selectInGroupsTip')),
      row('moveHandle', t('settings.nudge'), number('nudge', s.nudge, 0.01, 100, 0.5, 'px')),
      row('apply', t('settings.optimizeTransforms'), toggle('optimizeTransforms', s.optimizeTransforms), t('settings.optimizeTransformsTip')),
      row('strokeWidth', t('settings.scaleStroke'), toggle('scaleStroke', s.scaleStroke)),
      row('selectAll', t('settings.visualBounds'), toggle('visualBounds', s.visualBounds), t('settings.visualBoundsTip')),
      row('objectTree', t('settings.showObjectBoxes'), toggle('showObjectBoxes', s.showObjectBoxes)),
      row('percent', t('settings.precision'), number('precision', s.precision, 0, 8, 1)),
      row('widthIcon', t('settings.newWidth'), number('newWidth', s.newWidth, 0.01, 100000, 1)),
      row('heightIcon', t('settings.newHeight'), number('newHeight', s.newHeight, 0.01, 100000, 1)),
      row('ruler', t('field.unit'), select('newUnit', s.newUnit, UNITS.map((u) => [u, u]))),
    ].join('');
    case 'files': return [
      row('svgFile', t('settings.saveFormat'), select('saveFormat', s.saveFormat, [['inkscape', t('settings.saveInkscape')], ['plain', t('settings.savePlain')]]), t('settings.saveFormatTip')),
      row('save', t('settings.autoSave'), toggle('autoSave', s.autoSave), t('settings.autoSaveTip')),
      row('clock', t('settings.autoSaveSeconds'), number('autoSaveSeconds', s.autoSaveSeconds, 5, 600, 5, t('settings.seconds'))),
      row('recent', t('settings.restoreSession'), toggle('restoreSession', s.restoreSession), t('settings.restoreSessionTip')),
    ].join('');
    case 'start': return [
      row('home', t('settings.showStartPage'), toggle('showStartPage', s.showStartPage)),
      row('recent', t('settings.startShowRecent'), toggle('startShowRecent', s.startShowRecent)),
      row('list', t('settings.startRecentCount'), number('startRecentCount', s.startRecentCount, 3, 20)),
      row('samples', t('settings.startShowSamples'), toggle('startShowSamples', s.startShowSamples)),
      row('sparkles', t('settings.startShowBackground'), toggle('startShowBackground', s.startShowBackground)),
      row('play', t('settings.backgroundMoves'), select('backgroundKind', s.backgroundKind, [['animated', t('settings.bgAnimated')], ['static', t('settings.bgStatic')]])),
      row('sparkles', t('settings.animation'), select('animation', s.animation, ANIMATION_KINDS.map((kind) => [kind, t(`animation.${kind}`)]))),
      // The background's speed and the cards' opacity side by side on one line.
      `<div class="row row-pair">${[['speed', t('settings.animationSpeed'), range('animationSpeed', s.animationSpeed, 0, 300, 10, '%')], ['opacity', t('start.cardOpacity'), range('startCardOpacity', s.startCardOpacity, 20, 100, 5, '%')]].map(([glyph, label, control]) => `<span class="pair-item"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></span>`).join('')}</div>`,
      row('clock', t('start.bgInterval'), select('animationInterval', s.animationInterval, ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]))),
      row('dice', t('start.bgRandom'), toggle('animationRandom', s.animationRandom)),
    ].join('');
    default: return '';
  }
}

const NUMERIC = new Set(['fontSize', 'gridSize', 'gridMajor', 'snapDistance', 'nudge', 'precision', 'newWidth', 'newHeight', 'autoSaveSeconds', 'startRecentCount', 'animationSpeed', 'startCardOpacity', 'animationInterval']);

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
        const key = el.dataset.setting;
        if (!key) return;
        let value = el.type === 'checkbox' ? el.checked : el.value;
        if (NUMERIC.has(key)) value = Number(value);
        if (el.type === 'range') (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${value}%`;
        if (event.type === 'input' && el.type !== 'range' && el.type !== 'color') return;
        const patch = { [key]: value };
        if (key === 'theme' && value === 'custom' && !app.settings().customTheme) patch.customTheme = customFrom(resolveTheme(app.settings().theme));
        app.updateSettings(patch, { quiet: true });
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
  // buildinfo.js (written by `cargo xtask` next to index.html) says when and from which commit.
  const build = globalThis.__MYSVGEDITOR_BUILD__ ?? {};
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
        <div class="about-name">MySVGEditor <span class="about-version">v${escapeHtml(app.version())}</span></div>
        <p class="about-tagline">${escapeHtml(t('start.tagline'))}</p>
        <p class="about-description">${escapeHtml(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${escapeHtml(t('about.build'))}</span></div>
      <dl class="about-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl>
      <div class="about-section">${icon('star')}<span>${escapeHtml(t('about.libraries'))}</span></div>
      <p class="about-description muted">Rust (resvg · i_overlay · svg2pdf · image · pulldown-cmark) · CodeMirror 6 · Tauri 2</p></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

/** The list is made from the main window's commands; the dialog only shows it. */
export function openShortcuts(app) {
  const groups = [
    ['file', ['new', 'open', 'importFile', 'save', 'saveAs', 'saveAll', 'exportDialog', 'print', 'docProps', 'closeTab']],
    ['edit', ['undo', 'redo', 'cut', 'copy', 'paste', 'pasteInPlace', 'pasteStyle', 'duplicate', 'clone', 'delete', 'selectAll', 'selectAllLayers', 'invertSelection', 'find', 'rename', 'nextObject']],
    ['object', ['group', 'ungroup', 'raiseTop', 'raise', 'lower', 'lowerBottom', 'moveToLayerAbove', 'moveToLayerBelow', 'rotateCW', 'rotateCCW', 'rotate15', 'rotate15ccw', 'flipH', 'flipV', 'alignLeft', 'alignHCenter', 'alignRight', 'alignTop', 'alignVCenter', 'alignBottom']],
    ['path', ['toPath', 'union', 'difference', 'intersection', 'exclusion', 'division', 'cutPath', 'combine', 'breakApart', 'simplify', 'swapFillStroke']],
    ['tools', ['tool-select', 'tool-node', 'tool-rect', 'tool-ellipse', 'tool-star', 'tool-spiral', 'tool-line', 'tool-pen', 'tool-pencil', 'tool-brush', 'tool-text', 'tool-gradient', 'tool-dropper', 'tool-spray', 'tool-eraser', 'tool-knife', 'tool-measure', 'tool-zoom', 'tool-hand']],
    ['view', ['zoomIn', 'zoomOut', 'zoom100', 'fitPage', 'fitDrawing', 'fitSelection', 'toggleRulers', 'toggleGrid', 'toggleGuides', 'toggleSnap', 'outlineMode', 'leftPanel', 'rightPanel', 'bottomPanel', 'sourcePanel', 'focusMode', 'settings', 'userGuide']],
  ];
  const extra = [['Ctrl+Tab', t('shortcut.nextTab')], ['Ctrl+Shift+Tab', t('shortcut.prevTab')], ['← ↑ → ↓', t('shortcut.nudge')], ['Shift+← ↑ → ↓', t('shortcut.nudge10')], [`Space+${t('shortcut.drag')}`, t('shortcut.pan')], [`Ctrl+${t('shortcut.wheel')}`, t('shortcut.zoom')], [`Shift+${t('shortcut.drag')}`, t('shortcut.keepRatio')], [`Ctrl+${t('shortcut.drag')}`, t('shortcut.constrain')], [`Alt+${t('shortcut.click')}`, t('shortcut.selectBelow')], [`Ctrl+${t('shortcut.click')}`, t('shortcut.selectInGroup')], ['Alt', t('shortcut.menu')]];
  const params = {
    groups: groups.map(([menu, ids]) => ({ menu, rows: ids.filter((id) => app.commands[id]?.key).map((id) => [app.commands[id].icon, t(app.commands[id].label), app.commands[id].key]) })),
    extra,
  };
  return useWindows() ? runInWindow('shortcuts', params, { title: t('action.shortcuts'), width: 760, height: 620, fixed: true }) : renderShortcuts(params);
}

export async function renderShortcuts({ groups, extra }) {
  await openDialog({
    id: 'shortcuts', title: t('action.shortcuts'), icon: 'keyboard', width: 760, height: 620, className: 'shortcuts-dialog',
    body: `<div class="shortcut-columns">${groups.map(({ menu, rows }) => `<section><h3>${icon({ file: 'file', edit: 'edit', object: 'objectTree', path: 'pathIcon', tools: 'selectTool', view: 'eye' }[menu])}<span>${escapeHtml(t(`menu.${menu}`, null, t(`submenu.${menu}`)))}</span></h3>${rows.map(([glyph, label, key]) => `<div class="shortcut-row">${icon(glyph)}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</section>`).join('')}
      <section><h3>${icon('keyboard')}<span>${escapeHtml(t('shortcut.editor'))}</span></h3>${extra.map(([key, label]) => `<div class="shortcut-row">${icon('dot')}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</section></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

