// Start page: shown when the app starts (if enabled) and from the Home button. A moving
// background behind a board of translucent cards that can be moved and resized: what to do
// (launcher tiles, recent files and folders), what to start from (templates, the sample
// projects) and the moving background (themes are in the toolbar's theme menu). ui/startboard.js places the cards.
import appIcon from '../../assets/icon-256.png';
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { SAMPLE_GROUPS, SAMPLE_PROJECTS } from '../samples/index.js';
import { ANIMATION_KINDS } from './background.js';
import { workbenchList } from '../wb/registry.js';

const baseName = (path) => String(path ?? '').split(/[\/]/).pop();
import { ANIMATION_INTERVALS } from '../domain/settings.js';
import { switchFlag } from '../flags.js';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

/** "Every 30 s" / "Every 2 min" / "Off" for the automatic background change. */
export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

/** One card: its handle and title (none on a bare card), its body and its resize corner.
 *  A fixed card (the program card) has neither handle nor corner: it cannot be moved or resized. */
function card(id, glyph, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = fixed ? '' : `<button type="button" class="card-handle" data-card-handle="${id}" title="${escapeHtml(t('start.moveCard'))}" aria-label="${escapeHtml(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${id} ${classes} ${bare ? 'bare' : ''} ${fixed ? 'fixed-card' : ''}" ${fixed ? `data-fixed-card="${id}"` : `data-card="${id}"`} ${title ? `aria-label="${escapeHtml(title)}"` : ''}>
    ${bare ? (handle ? `<span class="card-handle-float">${handle}</span>` : '') : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${escapeHtml(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${escapeHtml(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', flag = '', cls = 'start-tile' } = {}) => `<button type="button" class="${cls}" data-start="${start}" ${value ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(tip)}">${flag ? `<span class="flag-slot">${flag}</span>` : icon(glyph)}<b>${escapeHtml(label)}</b><small>${escapeHtml(tip)}</small></button>`;

function actionsBody(L) {
  const items = [
    ['open', 'folderOpen', t('action.open'), t('start.tipOpen')],
    ['new', 'fileNew', L === 'ko' ? '새 문서' : 'New document', L === 'ko' ? '빈 문서를 만듭니다' : 'Creates an empty document'],
    ['import', 'importFile', L === 'ko' ? '가져오기' : 'Import', L === 'ko' ? 'STEP·STL·DXF 같은 CAD 파일을 가져옵니다' : 'Imports a CAD file such as STEP, STL or DXF'],
    ['tutorial', 'tutorial', t('start.tutorialStart'), t('start.tipTutorial')],
    ['theme-settings', 'palette', t('start.themeSettings'), t('start.tipTheme')],
    ['language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }],
    ['settings', 'gear', t('action.settings'), t('start.tipSettings')],
    ['command-search', 'search', L === 'ko' ? '명령 찾기' : 'Command search', L === 'ko' ? '이름으로 명령을 찾아 실행합니다 (Ctrl+K)' : 'Finds a command by name and runs it (Ctrl+K)'],
    ['addons', 'addonManager', L === 'ko' ? '추가 기능' : 'Add-ons', L === 'ko' ? '매크로와 워크벤치를 설치하고 관리합니다' : 'Installs and manages macros and workbenches'],
    ['start-settings', 'home', t('start.settings'), t('start.tipStartSettings')],
    ['about', 'info', t('action.about'), t('start.tipAbout')],
    ['exit', 'exit', t('action.exit'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)).join('')}</div>`;
}

function recentBody(app, settings) {
  const recent = app.state.recent.slice(0, settings.startRecentCount ?? 8);
  const dirs = app.state.recentDirs.slice(0, settings.startRecentCount ?? 8);
  const recentHtml = recent.length ? recent.map((item) => `<div class="start-row" title="${escapeHtml(item.path)}">
      <button class="start-link" data-start="open-recent" data-value="${escapeHtml(item.path)}">${icon('document')}<span class="name">${escapeHtml(baseName(item.path))}</span><span class="path">${escapeHtml(item.web ? t('recent.webFile') : item.path)}</span></button>
      <button class="icon-button" data-start="remove-recent" data-value="${escapeHtml(item.path)}" title="${escapeHtml(t('recent.remove'))}" aria-label="${escapeHtml(t('recent.remove'))}">${icon('close')}</button>
    </div>`).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('recent.empty'))}</span></div>`;
  const dirsHtml = dirs.length ? dirs.map((item) => `<div class="start-row" title="${escapeHtml(item.path)}">
      <button class="start-link" data-start="open-folder" data-value="${escapeHtml(item.path)}">${icon('folder')}<span class="name">${escapeHtml(baseName(item.path) || item.path)}</span><span class="path">${escapeHtml(item.path)}</span></button>
      <button class="icon-button" data-start="remove-folder" data-value="${escapeHtml(item.path)}" title="${escapeHtml(t('recent.removeFolder'))}" aria-label="${escapeHtml(t('recent.removeFolder'))}">${icon('close')}</button>
    </div>`).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('recent.noFolders'))}</span></div>`;
  const recentBlock = settings.startShowRecent === false ? '' : `<h3 class="start-sub">${icon('recent')}<span>${escapeHtml(t('start.recent'))}</span><span class="grow"></span>${recent.length ? `<button class="small-button danger" data-start="clear-recent" title="${escapeHtml(t('recent.clear'))}">${icon('clearHistory')}<span>${escapeHtml(t('recent.clear'))}</span></button>` : ''}</h3><div class="start-list">${recentHtml}</div>`;
  const foldersBlock = settings.startShowFolders === false ? '' : `<h3 class="start-sub">${icon('recentFolder')}<span>${escapeHtml(t('start.recentFolders'))}</span><span class="grow"></span>${dirs.length ? `<button class="small-button danger" data-start="clear-folders" title="${escapeHtml(t('recent.clearFolders'))}">${icon('trash')}<span>${escapeHtml(t('recent.clearFolders'))}</span></button>` : ''}</h3><div class="start-list">${dirsHtml}</div>`;
  return `${recentBlock}${foldersBlock}`;
}

function samplesBody(L) {
  return `<div class="sample-groups">${SAMPLE_GROUPS.map((group) => {
    const items = SAMPLE_PROJECTS.filter((sample) => sample.group === group.id);
    if (!items.length) return '';
    return `<section class="sample-group" data-sample-group="${group.id}">
      <h3>${icon(group.icon)}<span>${escapeHtml(group[L])}</span><span class="sample-count">${items.length}</span></h3>
      <div class="sample-tiles">${items.map((sample) => tile('sample', sample.icon, sample[L][0], sample[L][1], { value: sample.id })).join('')}</div>
    </section>`;
  }).join('')}</div>`;
}

/** A short slider between a decrease [−] and an increase [+] button (one step each), then its value.
 *  A div, not a label: a label would pass a click on its text to the [−] button, its first control. */
function sliderRow(name, glyph, label, value, min, max, step) {
  const down = `${label} −${step}%`;
  const up = `${label} +${step}%`;
  return `<div class="start-speed" data-slider="${name}" title="${escapeHtml(label)}">${icon(glyph)}<span class="start-speed-label">${escapeHtml(label)}</span>
      <span class="slider-stepper">
        <button type="button" class="stepper-button" data-start-step="${name}" data-dir="-1" title="${escapeHtml(down)}" aria-label="${escapeHtml(down)}" ${value <= min ? 'data-at-limit' : ''}>${icon('minus')}</button>
        <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-start-${name} aria-label="${escapeHtml(label)}" />
        <button type="button" class="stepper-button" data-start-step="${name}" data-dir="1" title="${escapeHtml(up)}" aria-label="${escapeHtml(up)}" ${value >= max ? 'data-at-limit' : ''}>${icon('plus')}</button>
      </span><output>${value}%</output></div>`;
}

function backgroundBody(settings) {
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${escapeHtml(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${escapeHtml(t(`animation.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-sliders">
      ${sliderRow('opacity', 'opacity', t('start.cardOpacity'), settings.startCardOpacity, 20, 100, 5)}
      ${sliderRow('speed', 'speed', t('settings.animationSpeed'), settings.animationSpeed, 0, 300, 10)}
    </div>
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${escapeHtml(t('action.shuffleBackground'))}">${icon('dice')}<span>${escapeHtml(t('action.shuffleBackground'))}</span></button>
      <button class="start-btn" data-start="background-image" title="${escapeHtml(t('action.backgroundImage'))}">${icon('imageBg')}<span>${escapeHtml(t('action.backgroundImage'))}</span></button>
      <label class="start-check" title="${escapeHtml(t('tip.bgRandom'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${escapeHtml(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${escapeHtml(t('tip.bgInterval'))}">${icon('clock')}<span>${escapeHtml(t('start.bgInterval'))}</span><select data-icon="clock" data-start-interval aria-label="${escapeHtml(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${escapeHtml(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

export function startPageHtml(app) {
  const L = getLanguage();
  const settings = app.settings();
  const version = app.version();
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyOpenCAD</span> <small>v${escapeHtml(version)}</small></h1>
      <p>${escapeHtml(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${escapeHtml(t('start.help'))}">
        <button class="button big doc-button" data-start="guide" title="${escapeHtml(t('tip.userGuide'))}">${icon('userGuide')}<span>${escapeHtml(t('action.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tutorial-doc" title="${escapeHtml(t('tip.tutorialDoc'))}">${icon('tutorialDoc')}<span>${escapeHtml(t('action.tutorialDoc'))}</span></button>
      </div>
      <button class="button big" data-start="help-menu" title="${escapeHtml(t('tip.startHelp'))}" aria-haspopup="true">${icon('question')}<span>${escapeHtml(t('menu.help'))}</span>${icon('chevronDown', 'icon tiny')}</button>
      <button class="button primary big" data-start="tutorial" title="${escapeHtml(t('start.tutorialStart'))}">${icon('tutorial')}<span>${escapeHtml(t('start.tutorialStart'))}</span></button>
    </div>`;
  // "New" by workbench: a new document opened in that workbench.
  const benches = workbenchList();
  // Two more ways to start (a template file, a macro), so the tiles fill every row.
  const extraNew = [
    ['new-template', 'template', L === 'ko' ? '템플릿에서' : 'From template', L === 'ko' ? '템플릿 파일(.myocadt)로 새 문서를 만듭니다' : 'A new document from a template file (.myocadt)'],
    ['new-macro', 'code', L === 'ko' ? '새 매크로' : 'New macro', L === 'ko' ? '매크로 편집기에서 Python·JavaScript 매크로를 씁니다' : 'Writes a Python or JavaScript macro in the macro editor'],
  ].map(([start, glyph, label, tip]) => tile(start, glyph, label, tip, { cls: 'start-tile template-tile' })).join('');
  const templates = `<div class="template-grid">${extraNew}${benches.map((wb) => tile('new-wb', wb.icon, L === 'ko' ? wb.ko : wb.en, (L === 'ko' ? wb.tipKo : wb.tipEn) ?? (L === 'ko' ? `${wb.ko} 워크벤치로 새 문서` : `A new document in ${wb.en}`), { value: wb.id, cls: 'start-tile template-tile' })).join('')}</div>`;
  // The program card stays on top, outside the board: it is not moved or resized.
  const heroCard = card('hero', '', '', hero, { bare: true, classes: 'start-hero', fixed: true });
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(L)),
    settings.startShowRecent === false && settings.startShowFolders === false ? '' : card('recent', 'recent', t('start.recentCard'), recentBody(app, settings)),
    card('templates', 'fileNew', t('start.new'), templates, { extra: `<span class="start-card-note">${benches.length}</span>` }),
    settings.startShowSamples === false ? '' : card('samples', 'samples', t('start.samples'), samplesBody(L), { extra: `<span class="start-card-note">${SAMPLE_PROJECTS.length}</span>` }),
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
        ${settings.tutorialDone || settings.startShowTutorialBanner === false ? '' : `<div class="start-banner">${icon('bulb')}<span>${escapeHtml(t('start.tutorialBanner'))}</span><button class="small-button" data-start="tutorial" title="${escapeHtml(t('start.tutorialStart'))}">${icon('play')}<span>${escapeHtml(t('start.tutorialGo'))}</span></button></div>`}
        ${heroCard}
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">
          ${icon('info')}<span class="grow">MyOpenCAD v${escapeHtml(version)}</span>
          <span class="muted">© SHKWON(knix008@naver.com)</span>
        </footer>
      </div>
    </div>`;
}
