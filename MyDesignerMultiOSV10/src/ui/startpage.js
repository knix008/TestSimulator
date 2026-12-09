// Start page: shown when the app starts (if enabled) and from the Home button. A moving background
// behind a board of translucent cards that can be moved and resized (the same board as MyUMLMaker):
// what to do (launcher tiles), recent documents, the templates (from the Rust core) and the moving
// background. The program card on top stays put. Choosing anything that opens a design turns the
// window over to the editor (ui/transition.js).
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { ANIMATION_KINDS } from './background.js';
import { ANIMATION_INTERVALS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, speedButtonsHtml } from './transition.js';
import { switchFlag } from '../flags.js';
import { baseName, extOf } from '../platform/native.js';
import { miniPage } from './sidepanel.js';
import { lessonListHtml } from './tutorial.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

/** "Every 30 s" / "Every 2 min" / "Off" for the automatic background change. */
export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

/** The icon of a file by its extension. */
export function fileIcon(path) {
  const ext = extOf(path);
  if (ext === 'mdsn') return 'mdocFile';
  if (ext === 'pptx') return 'slideFile';
  if (['csv', 'tsv'].includes(ext)) return 'sheetFile';
  if (['md', 'markdown'].includes(ext)) return 'mdFile';
  if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'avif'].includes(ext)) return 'picture';
  return 'textFile';
}

/** One card: its handle and title (none on a bare card), its body and its resize corner. */
function card(id, glyph, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = `<button type="button" class="card-handle" data-card-handle="${id}" title="${escapeHtml(t('start.moveCard'))}" aria-label="${escapeHtml(t('start.moveCard'))}">${icon('menu')}</button>`;
  return `<section class="start-card start-card-${id} ${id} ${classes} ${bare ? 'bare' : ''}" data-card="${id}" ${title ? `aria-label="${escapeHtml(title)}"` : ''}>
    ${bare ? (fixed ? '' : `<span class="card-handle-float">${handle}</span>`) : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${escapeHtml(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${escapeHtml(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', flag = '', cls = 'start-tile', extra = '' } = {}) => `<button type="button" class="${cls}" data-start="${start}" ${value ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(tip)}">${flag ? `<span class="flag-slot">${flag}</span>` : extra || icon(glyph)}<b>${escapeHtml(label)}</b><small>${escapeHtml(tip)}</small></button>`;

function actionsBody(L) {
  const items = [
    ['new', 'fileNew', t('cmd.new'), t('start.tipNew')],
    ['open', 'folderOpen', t('cmd.open'), t('start.tipOpen')],
    ['camera', 'picture', t('cmd.camera'), t('start.tipCamera')],
    ['paste-new', 'paste', t('start.pasteNew'), t('start.tipPasteNew')],
    ['picture-new', 'imageFormat', t('start.pictureNew'), t('start.tipPictureNew')],
    ['tutorial', 'tutorial', t('cmd.tutorial'), t('start.tipTutorial')],
    ['guide', 'userGuide', t('cmd.userGuide'), t('tip.userGuide')],
    ['shortcuts', 'keyboard', t('cmd.shortcuts'), t('start.tipShortcuts')],
    ['language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }],
    ['settings', 'gear', t('cmd.settings'), t('start.tipSettings')],
    ['about', 'info', t('cmd.about'), t('start.tipAbout')],
    ['exit', 'exit', t('cmd.exit'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)).join('')}</div>`;
}

/** Sizes to start from: the common presets, each drawn in its proportions. */
function sizesBody(app) {
  const list = app.state.presets;
  if (!list.length) return `<div class="start-empty">${icon('hourglass')}<span>${escapeHtml(t('start.loadingTemplates'))}</span></div>`;
  const ratio = (w, h) => { const k = 30 / Math.max(w, h); return `<span class="ratio-box"><i style="width:${Math.max(4, w * k)}px;height:${Math.max(4, h * k)}px"></i></span>`; };
  return `<div class="preset-strip" data-full-rows="150">${list.map((p) => `<button type="button" class="start-tile preset-start" data-start="preset" data-value="${escapeHtml(p.id)}" title="${escapeHtml(`${t(`preset.${p.id}`)} · ${Math.round(p.width)} × ${Math.round(p.height)} px`)}">${ratio(p.width, p.height)}<b>${escapeHtml(t(`preset.${p.id}`))}</b><small>${escapeHtml(t(`presetgroup.${p.group}`))}</small></button>`).join('')}</div>`;
}

function lessonsBody(app) {
  return `<p class="start-note">${escapeHtml(t('tut.intro'))}</p>${lessonListHtml(app).replace('class="lesson-list"', 'class="lesson-list" data-full-rows="170"').replace(/data-lesson=/g, 'data-start="lesson" data-value=')}`;
}

function recentBody(app, settings) {
  const recent = app.state.recent.slice(0, settings.startRecentCount);
  const rows = recent.length ? recent.map((item) => `<div class="start-row" title="${escapeHtml(item.path)}">
      <button class="start-link" data-start="open-recent" data-value="${escapeHtml(item.path)}">${icon(fileIcon(item.path))}<span class="name">${escapeHtml(baseName(item.path))}</span><span class="path">${escapeHtml(item.web ? t('recent.webFile') : item.path)}</span></button>
      <button class="icon-button" data-start="remove-recent" data-value="${escapeHtml(item.path)}" title="${escapeHtml(t('recent.remove'))}" aria-label="${escapeHtml(t('recent.remove'))}">${icon('close')}</button>
    </div>`).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('recent.empty'))}</span></div>`;
  return `<h3 class="start-sub">${icon('recent')}<span>${escapeHtml(t('start.recent'))}</span><span class="grow"></span>${recent.length ? `<button class="small-button danger" data-start="clear-recent" title="${escapeHtml(t('recent.clear'))}">${icon('clearHistory')}<span>${escapeHtml(t('recent.clear'))}</span></button>` : ''}</h3><div class="start-list">${rows}</div>`;
}

function templatesBody(app) {
  const list = app.state.templates;
  if (!list.length) return `<div class="start-empty">${icon('hourglass')}<span>${escapeHtml(t('start.loadingTemplates'))}</span></div>`;
  return `<div class="template-grid template-all" data-full-rows="92">${list.map((tpl) => `<button type="button" class="start-tile template-tile" data-start="template" data-value="${escapeHtml(tpl.id)}" title="${escapeHtml(tpl.name)}"><span class="template-pic">${tpl.design ? miniPage(tpl.design, tpl.design.pages[0], 80) : ''}</span><b>${escapeHtml(tpl.name)}</b><small>${escapeHtml(t(`tplcat.${tpl.category}`))}</small></button>`).join('')}</div>`;
}

function backgroundBody(settings) {
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${escapeHtml(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${escapeHtml(t(`animation.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${escapeHtml(t('action.shuffleBackground'))}">${icon('dice')}<span>${escapeHtml(t('action.shuffleBackground'))}</span></button>
      <button class="start-btn" data-start="still" title="${escapeHtml(t('start.stillTip'))}">${icon(settings.backgroundKind === 'animated' ? 'pause' : 'play')}<span>${escapeHtml(t(settings.backgroundKind === 'animated' ? 'start.still' : 'start.move'))}</span></button>
      <label class="start-speed" title="${escapeHtml(t('settings.animationSpeed'))}">${icon('speed')}<span>${escapeHtml(t('settings.animationSpeed'))}</span><input type="range" min="0" max="100" step="5" value="${settings.animationSpeed}" data-start-speed /><output>${settings.animationSpeed}%</output></label>
      <label class="start-speed" title="${escapeHtml(t('start.bgOpacity'))}">${icon('opacity')}<span>${escapeHtml(t('start.bgOpacity'))}</span><input type="range" min="10" max="100" step="5" value="${settings.startBgOpacity}" data-start-opacity /><output>${settings.startBgOpacity}%</output></label>
      <label class="start-check" title="${escapeHtml(t('start.bgRandomTip'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${escapeHtml(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${escapeHtml(t('start.bgIntervalTip'))}">${icon('clock')}<span>${escapeHtml(t('start.bgInterval'))}</span><select data-start-interval data-icon="clock" aria-label="${escapeHtml(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${escapeHtml(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

/** The screen change card: every kind as a chip, a preview that plays the choice, its time, ease and depth. */
export function transitionBody(settings) {
  const chips = TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${settings.transition === kind ? 'active' : ''}" data-start="transition" data-value="${kind}" role="radio" aria-checked="${settings.transition === kind}" title="${escapeHtml(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${escapeHtml(t(`transition.${kind}`))}</span></button>`).join('');
  const options = (list, prefix, value) => list.map((v) => `<option value="${v}" ${v === value ? 'selected' : ''}>${escapeHtml(t(`${prefix}.${v}`))}</option>`).join('');
  return `<div class="transition-card">
      <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: t('transition.faceEditor') })}
        <button type="button" class="start-btn" data-start="transition-preview" title="${escapeHtml(t('transition.previewTip'))}">${icon('play')}<span>${escapeHtml(t('transition.preview'))}</span></button></div>
      <div class="transition-main"><div class="transition-chips" role="radiogroup" aria-label="${escapeHtml(t('settings.transition'))}">${chips}</div>
        <div class="transition-controls">
          <span class="speed-row" title="${escapeHtml(t('settings.transitionSpeedTip'))}">${icon('speed')}<span>${escapeHtml(t('settings.transitionSpeed'))}</span>${speedButtonsHtml(settings.transitionMs, 'data-start-transition-speed', t, escapeHtml)}</span>
          <label title="${escapeHtml(t('settings.transitionMs'))}">${icon('clock')}<span>${escapeHtml(t('settings.transitionMs'))}</span><input type="range" min="200" max="2000" step="50" value="${settings.transitionMs}" data-start-transition-ms /><output>${settings.transitionMs} ms</output></label>
          <label title="${escapeHtml(t('settings.transitionEaseTip'))}">${icon('routeCurved')}<span>${escapeHtml(t('settings.transitionEase'))}</span><select data-start-ease data-icon="routeCurved" aria-label="${escapeHtml(t('settings.transitionEase'))}">${options(TRANSITION_EASES, 'ease', settings.transitionEase)}</select></label>
          <label title="${escapeHtml(t('settings.transitionDepthTip'))}">${icon('layers')}<span>${escapeHtml(t('settings.transitionDepth'))}</span><select data-start-depth data-icon="layers" aria-label="${escapeHtml(t('settings.transitionDepth'))}">${options(TRANSITION_DEPTHS, 'depth', settings.transitionDepth)}</select></label>
          <label class="start-check" title="${escapeHtml(t('settings.transitionBackTip'))}"><input type="checkbox" data-start-transition-back ${settings.transitionBack ? 'checked' : ''} /><span>${escapeHtml(t('settings.transitionBack'))}</span></label>
        </div></div>
    </div>`;
}

export function startPageHtml(app) {
  const L = getLanguage();
  const settings = app.settings();
  const version = app.version();
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyDesigner</span> <small>v${escapeHtml(version)}</small></h1>
      <p>${escapeHtml(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${escapeHtml(t('menu.help'))}">
        <button class="button big doc-button" data-start="guide" title="${escapeHtml(t('tip.userGuide'))}">${icon('userGuide')}<span>${escapeHtml(t('cmd.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tutorial" title="${escapeHtml(t('start.tipTutorial'))}">${icon('tutorial')}<span>${escapeHtml(t('cmd.tutorial'))}</span></button>
      </div>
      <button class="button big" data-start="open" title="${escapeHtml(t('start.tipOpen'))}">${icon('folderOpen')}<span>${escapeHtml(t('cmd.open'))}</span></button>
      <button class="button primary big" data-start="new" title="${escapeHtml(t('start.tipNew'))}">${icon('fileNew')}<span>${escapeHtml(t('cmd.new'))}</span></button>
    </div>`;
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(L)),
    settings.startShowRecent === false ? '' : card('recent', 'recent', t('start.recentCard'), recentBody(app, settings)),
    card('sizes', 'paperSize', t('start.sizes'), sizesBody(app), { extra: `<span class="start-card-note">${app.state.presets.length}</span>` }),
    card('templates', 'template', t('start.templates'), templatesBody(app), { extra: `<span class="start-card-note">${app.state.templates.length}</span>` }),
    card('lessons', 'tutorial', t('start.lessons'), lessonsBody(app)),
    settings.startShowBackground === false ? '' : card('background', 'sparkles', t('start.background'), backgroundBody(settings)),
    settings.startShowTransition === false ? '' : card('transition', 'layers', t('start.transitionCard'), transitionBody(settings)),
  ];
  return `
    <canvas class="start-bg" aria-hidden="true"></canvas>
    <div class="start-scroll">
      <div class="start-inner">
        <div class="start-tools">
          <label class="start-btn start-startup check-row" title="${escapeHtml(t('settings.showStartPage'))}"><input type="checkbox" data-start-toggle ${settings.showStartPage ? 'checked' : ''} /><span>${escapeHtml(t('settings.showStartPage'))}</span></label>
          <button class="start-btn" data-start="start-settings" title="${escapeHtml(t('start.tipStartSettings'))}">${icon('gear')}<span>${escapeHtml(t('start.settings'))}</span></button>
          <button class="start-btn" data-start="arrange" title="${escapeHtml(t('start.arrangeTip'))}">${icon('autoArrange')}<span>${escapeHtml(t('start.arrange'))}</span></button>
        </div>
        ${app.state.docs.length ? `<div class="start-banner">${icon('fileNew')}<span>${escapeHtml(t('start.openDocs', { n: app.state.docs.length }))}</span><button class="small-button" data-start="back" title="${escapeHtml(t('start.backTip'))}">${icon('edit')}<span>${escapeHtml(t('start.back'))}</span></button></div>` : ''}
        <div class="start-hero-fixed">${card('hero', '', '', hero, { bare: true, fixed: true, classes: 'start-hero' })}</div>
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">
          ${icon('info')}<span class="grow">MyDesigner v${escapeHtml(version)}</span>
          <span class="muted">© SHKWON (knix008@naver.com)</span>
        </footer>
      </div>
    </div>`;
}

/**
 * Grids marked data-full-rows="<least tile width>" never end in a half-empty row: the number of
 * columns is the largest divisor of the number of tiles that still fits the width.
 */
export function fitFullRows(host) {
  for (const grid of host.querySelectorAll('[data-full-rows]')) {
    const n = grid.children.length;
    const width = grid.clientWidth;
    if (!n || !width) continue;
    const least = Number(grid.dataset.fullRows) || 100;
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    let cols = 1;
    for (let d = 1; d <= n; d += 1) if (n % d === 0 && d * least + (d - 1) * gap <= width) cols = d;
    const value = `repeat(${cols}, minmax(0, 1fr))`;
    if (grid.style.gridTemplateColumns !== value) grid.style.gridTemplateColumns = value;
    grid.dataset.cols = String(cols);
  }
}
