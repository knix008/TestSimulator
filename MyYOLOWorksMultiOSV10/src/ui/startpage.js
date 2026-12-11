// Start page: shown when the program starts (if enabled) and from the Home button. A moving
// background behind a board of translucent cards that can be moved and resized: what to do (launcher
// tiles, recent files and folders), task demos (each YOLO task on a sample picture), the model families
// (v8 … 26), the screen change effect and the moving background. ui/startboard.js places the cards;
// every card's tiles fill whole rows (the column count divides the tile count), and cards side by
// side end at the same line, so the page has no holes and no half-empty rows.
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { ANIMATION_KINDS } from './background.js';
import { POPUP_SPEEDS, SCREEN_SPEEDS, TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_ICONS, TRANSITION_KINDS } from './transition.js';
import { ANIMATION_INTERVALS, MOTION_SPEED } from '../domain/settings.js';
import { FAMILY_LABELS, MODELS } from '../yolo/catalog.js';
import { switchFlag } from '../flags.js';

const appIcon = new URL('../../assets/icon-256.png', import.meta.url).href;
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
const baseName = (path) => String(path ?? '').split(/[\\/]/).pop();

/** "Every 30 s" / "Every 2 min" / "Off" for the automatic background change. */
export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

/**
 * The columns of a tile grid with `count` tiles: the widest of the choices that divides the count
 * (so the last row is full), and a narrower one for small windows that divides it too.
 */
export function evenColumns(count, widest = 8) {
  const divisors = [];
  for (let c = Math.min(widest, count); c >= 1; c -= 1) if (count % c === 0) divisors.push(c);
  const wide = divisors[0] ?? 1;
  const narrow = divisors.find((c) => c <= Math.max(1, Math.ceil(wide / 2))) ?? wide;
  return { wide, narrow };
}

const grid = (items, widest, cls = '') => {
  const { wide, narrow } = evenColumns(items.length, widest);
  return `<div class="tile-grid ${cls}" style="--cols:${wide};--cols-narrow:${narrow}" data-tiles="${items.length}">${items.join('')}</div>`;
};

function card(id, glyph, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = fixed ? '' : `<button type="button" class="card-handle" data-card-handle="${id}" title="${escapeHtml(t('start.moveCard'))}" aria-label="${escapeHtml(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${id} ${classes} ${bare ? 'bare' : ''} ${fixed ? 'fixed-card' : ''}" ${fixed ? `data-fixed-card="${id}"` : `data-card="${id}"`} ${title ? `aria-label="${escapeHtml(title)}"` : ''}>
    ${bare ? '' : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${escapeHtml(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${escapeHtml(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

const tile = (start, value, glyph, label, tip, { flag = '', cls = 'start-tile' } = {}) => `<button type="button" class="${cls}" data-start="${start}" data-value="${escapeHtml(value)}" title="${escapeHtml(`${label} — ${tip}`)}">${flag ? `<span class="flag-slot">${flag}</span>` : icon(glyph)}<b>${escapeHtml(label)}</b><small>${escapeHtml(tip)}</small></button>`;

function actionsBody(L, app) {
  const items = [
    ['command', 'openImage', 'picture', t('action.openImage'), t('start.tipImage')],
    ['command', 'openVideo', 'video', t('action.openVideo'), t('start.tipVideo')],
    ['command', 'openCamera', 'camera', t('action.openCamera'), t('start.tipCamera')],
    ['command', 'openFolder', 'batch', t('action.openFolder'), t('start.tipFolder')],
    ['command', 'openModel', 'model', t('action.openModel'), t('start.tipModel')],
    ['command', 'openDataset', 'dataset', t('action.openDataset'), t('start.tipDataset')],
    ['view', 'validate', 'validate', t('view.validate'), t('start.tipValidate')],
    ['view', 'train', 'train', t('view.train'), app.desktop ? t('start.tipTrain') : t('start.tipTrainWeb')],
    ['command', 'packages', 'package', t('action.packages'), app.desktop ? t('start.tipPackages') : t('start.tipPackagesWeb')],
    ['command', 'settings', 'gear', t('action.settings'), t('start.tipSettings')],
    ['command', 'language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }],
    ['command', 'about', 'info', t('action.about'), t('start.tipAbout')],
  ];
  return grid(items.map(([start, value, glyph, label, tip, options]) => tile(start, value, glyph, label, tip, options)), 4, 'start-actions');
}

const RECENT_ICONS = { image: 'picture', video: 'video', model: 'model', dataset: 'dataset', folder: 'folder' };

function recentBody(app, settings) {
  const recent = app.state.recent.slice(0, settings.startRecentCount ?? 8);
  const dirs = app.state.recentDirs.slice(0, Math.max(2, Math.floor((settings.startRecentCount ?? 8) / 2)));
  const row = (item, open, remove, removeTip) => `<div class="start-row" title="${escapeHtml(item.path)}">
      <button class="start-link" data-start="${open}" data-value="${escapeHtml(item.path)}">${icon(RECENT_ICONS[item.kind] ?? 'file')}<span class="name">${escapeHtml(item.title || baseName(item.path))}</span><span class="path">${escapeHtml(item.web ? t('recent.webFile') : item.path)}</span></button>
      <button class="icon-button" data-start="${remove}" data-value="${escapeHtml(item.path)}" title="${escapeHtml(removeTip)}" aria-label="${escapeHtml(removeTip)}">${icon('close')}</button>
    </div>`;
  const files = recent.length ? recent.map((item) => row(item, 'open-recent', 'remove-recent', t('recent.remove'))).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('recent.empty'))}</span></div>`;
  const folders = dirs.length ? dirs.map((item) => row(item, 'open-folder', 'remove-folder', t('recent.removeFolder'))).join('') : '';
  return `<h3 class="start-sub">${icon('recent')}<span>${escapeHtml(t('start.recent'))}</span><span class="grow"></span>${recent.length ? `<button class="small-button danger" data-start="clear-recent" title="${escapeHtml(t('recent.clear'))}">${icon('clearHistory')}<span>${escapeHtml(t('recent.clear'))}</span></button>` : ''}</h3>
    <div class="start-list">${files}</div>
    ${folders ? `<h3 class="start-sub">${icon('recentFolder')}<span>${escapeHtml(t('start.recentFolders'))}</span></h3><div class="start-list">${folders}</div>` : ''}`;
}

/** The task demos: each runs a bundled model on a sample picture (or opens the view). */
export const DEMOS = [
  ['detect', 'taskDetect'], ['segment', 'taskSegment'], ['pose', 'taskPose'], ['classify', 'taskClassify'], ['obb', 'taskObb'],
  ['classic', 'filter'], ['video', 'video'], ['camera', 'camera'], ['validate', 'validate'], ['benchmark', 'benchmark'],
];

function demosBody() {
  return grid(DEMOS.map(([id, glyph]) => tile('demo', id, glyph, t(`demo.${id}`), t(`demo.${id}Tip`))), 5, 'demo-grid');
}

function modelsBody() {
  return grid(Object.entries(FAMILY_LABELS).map(([family, label]) => {
    const list = MODELS.filter((m) => m.family === family);
    const tasks = [...new Set(list.map((m) => m.task))];
    const scales = [...new Set(list.map((m) => m.scale))].join(' ');
    return `<button type="button" class="start-tile family-tile" data-start="family" data-value="${family}" title="${escapeHtml(`${label}: ${list.length} ${t('start.models')} — ${tasks.map((x) => t(`task.${x}`)).join(', ')}`)}">${icon(`family${family.replace(/^yolo(v?)/, (m, v) => (v ? 'V' : ''))}`)}<b>${escapeHtml(label)}</b><small>${escapeHtml(`${list.length} · ${scales}`)}</small></button>`;
  }), 6, 'family-grid');
}

function backgroundBody(settings) {
  const chips = ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${escapeHtml(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${escapeHtml(t(`animation.${kind}`))}</span></button>`);
  return `${grid(chips, 8, 'anim-chips bg-grid')}
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${escapeHtml(t('action.shuffleBackground'))}">${icon('dice')}<span>${escapeHtml(t('action.shuffleBackground'))}</span></button>
      <button class="start-btn" data-start="background-image" title="${escapeHtml(t('action.backgroundImage'))}">${icon('imageBg')}<span>${escapeHtml(t('action.backgroundImage'))}</span></button>
      <label class="start-speed" title="${escapeHtml(t('settings.animationSpeed'))}">${icon('speed')}<span>${escapeHtml(t('settings.animationSpeed'))}</span><input type="range" min="${MOTION_SPEED.min}" max="${MOTION_SPEED.max}" step="1" value="${settings.motionSpeed}" data-start-speed /><output>${settings.motionSpeed}%</output></label>
      <label class="start-speed" title="${escapeHtml(t('start.cardOpacity'))}">${icon('opacity')}<span>${escapeHtml(t('start.cardOpacity'))}</span><input type="range" min="20" max="100" step="5" value="${settings.startCardOpacity}" data-start-opacity /><output>${settings.startCardOpacity}%</output></label>
      <label class="start-check" title="${escapeHtml(t('tip.bgRandom'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${escapeHtml(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${escapeHtml(t('tip.bgInterval'))}">${icon('clock')}<span>${escapeHtml(t('start.bgInterval'))}</span><select data-icon="clock" data-start-interval aria-label="${escapeHtml(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${escapeHtml(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

const nearestSpeed = (speeds, ms) => speeds.reduce((best, s) => (Math.abs(s[1] - ms) < Math.abs(best[1] - ms) ? s : best), speeds[0])[1];

function fxSelect(key, glyph, label, options, current) {
  return `<label class="start-interval" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span><select data-icon="${glyph}" data-start-fx="${key}" aria-label="${escapeHtml(label)}">${options.map(([value, text]) => `<option value="${escapeHtml(String(value))}" ${String(current) === String(value) ? 'selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select></label>`;
}

function transitionBody(settings) {
  const kinds = TRANSITION_KINDS.map((kind) => [kind, t(`fx.kind.${kind}`)]);
  const chips = TRANSITION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.screenTransition === kind ? 'active on' : ''}" data-start="screen-fx" data-value="${kind}" role="radio" aria-checked="${settings.screenTransition === kind}" title="${escapeHtml(`${t(`fx.kind.${kind}`)} — ${t(`fx.tip.${kind}`)}`)}">${icon(TRANSITION_ICONS[kind] ?? 'viewSwitch')}<span>${escapeHtml(t(`fx.kind.${kind}`))}</span></button>`);
  return `${grid(chips, 8, 'anim-chips bg-grid fx-grid')}
    <div class="start-controls">
      ${fxSelect('screenTransitionMs', 'speed', t('fx.speed'), SCREEN_SPEEDS.map(([key, ms]) => [ms, t(`fx.speed.${key}`)]), nearestSpeed(SCREEN_SPEEDS, settings.screenTransitionMs))}
      ${fxSelect('screenTransitionEase', 'routeCurved', t('fx.ease'), TRANSITION_EASES.map((key) => [key, t(`fx.ease.${key}`)]), settings.screenTransitionEase)}
      ${fxSelect('screenTransitionDepth', 'layers', t('fx.depth'), TRANSITION_DEPTHS.map((key) => [key, t(`fx.depth.${key}`)]), settings.screenTransitionDepth)}
      <label class="start-check" title="${escapeHtml(t('fx.backTip'))}"><input type="checkbox" data-start-fx-back ${settings.screenTransitionBack ? 'checked' : ''} /><span>${escapeHtml(t('fx.back'))}</span></label>
      ${fxSelect('popupTransition', 'viewSwitch', t('start.fxPopup'), kinds, settings.popupTransition)}
      ${fxSelect('popupTransitionMs', 'hourglass', t('start.fxPopupSpeed'), POPUP_SPEEDS.map(([key, ms]) => [ms, t(`fx.speed.${key}`)]), nearestSpeed(POPUP_SPEEDS, settings.popupTransitionMs))}
      <button class="start-btn" data-start="fx-settings" title="${escapeHtml(t('start.fxMoreTip'))}">${icon('gear')}<span>${escapeHtml(t('start.fxMore'))}</span></button>
    </div>`;
}

export function startPageHtml(app) {
  const L = getLanguage();
  const settings = app.settings();
  const version = app.version();
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyYOLOWorks</span> <small>v${escapeHtml(version)}</small></h1>
      <p>${escapeHtml(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <button class="button big doc-button" data-start="guide" title="${escapeHtml(t('tip.userGuide'))}">${icon('userGuide')}<span>${escapeHtml(t('action.userGuide'))}</span></button>
      <button class="button big doc-button" data-start="tutorial-doc" title="${escapeHtml(t('tip.tutorialDoc'))}">${icon('tutorialDoc')}<span>${escapeHtml(t('action.tutorialDoc'))}</span></button>
      <button class="button big" data-start="help-menu" title="${escapeHtml(t('tip.startHelp'))}" aria-haspopup="true">${icon('question')}<span>${escapeHtml(t('menu.help'))}</span>${icon('chevronDown', 'icon tiny')}</button>
      <button class="button primary big" data-start="demo" data-value="detect" title="${escapeHtml(t('demo.detectTip'))}">${icon('play')}<span>${escapeHtml(t('start.tryNow'))}</span></button>
    </div>`;
  const heroCard = card('hero', '', '', hero, { bare: true, classes: 'start-hero', fixed: true });
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(L, app)),
    settings.startShowRecent === false ? '' : card('recent', 'recent', t('start.recentCard'), recentBody(app, settings)),
    settings.startShowDemos === false ? '' : card('demos', 'sparkles', t('start.demos'), demosBody(), { extra: `<span class="start-card-note">${DEMOS.length}</span>` }),
    settings.startShowModels === false ? '' : card('models', 'model', t('start.families'), modelsBody(), { extra: `<span class="start-card-note">${MODELS.length} ${escapeHtml(t('start.models'))}</span>` }),
    settings.startShowTransition === false ? '' : card('transition', 'viewSwitch', t('start.transition'), transitionBody(settings), { extra: `<span class="start-card-note">${escapeHtml(t(`fx.kind.${settings.screenTransition}`))}</span>` }),
    settings.startShowBackground === false ? '' : card('background', 'sparkles', t('start.background'), backgroundBody(settings)),
  ];
  return `
    <canvas class="start-bg" aria-hidden="true"></canvas>
    <div class="start-scroll">
      <div class="start-inner" style="--start-card-alpha:${settings.startCardOpacity}%">
        <div class="start-tools">
          <label class="start-btn start-startup check-row" title="${escapeHtml(t('settings.showStartPage'))}"><input type="checkbox" data-start-toggle ${settings.showStartPage ? 'checked' : ''} /><span>${escapeHtml(t('settings.showStartPage'))}</span></label>
          <button class="start-btn" data-start="start-settings" title="${escapeHtml(t('start.tipStartSettings'))}">${icon('gear')}<span>${escapeHtml(t('start.settings'))}</span></button>
          <button class="start-btn" data-start="arrange" title="${escapeHtml(t('start.arrangeTip'))}">${icon('launcher')}<span>${escapeHtml(t('start.arrange'))}</span></button>
        </div>
        ${settings.startShowTutorialBanner === false ? '' : `<div class="start-banner">${icon('bulb')}<span>${escapeHtml(t('start.banner'))}</span><button class="small-button" data-start="tutorial-doc" title="${escapeHtml(t('action.tutorialDoc'))}">${icon('tutorialDoc')}<span>${escapeHtml(t('start.bannerGo'))}</span></button></div>`}
        ${heroCard}
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">
          ${icon('info')}<span class="grow">MyYOLOWorks v${escapeHtml(version)}</span>
          <span class="muted">© SHKWON(knix008@naver.com)</span>
        </footer>
      </div>
    </div>`;
}
