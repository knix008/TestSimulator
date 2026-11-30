// Start page (MyUMLMaker style): a moving background behind a board of translucent cards that can be
// moved and resized — what to do (launcher tiles), where to continue (recent and favourite pages,
// recent workspaces), what to start from (templates) and how it looks (themes, background).
// ui/startboard.js places the cards.
import appIcon from '../../assets/icon-256.png';
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { TEMPLATES } from '../domain/templates.js';
import { timeAgo } from '../domain/dates.js';
import { ANIMATION_KINDS } from './background.js';
import { ANIMATION_INTERVALS } from '../domain/settings.js';
import { switchFlag } from '../flags.js';
import { pageIconHtml } from './blocks-render.js';

const esc = escapeHtml;
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

function card(id, glyph, title, body, { extra = '', bare = false, classes = '' } = {}) {
  const handle = `<button type="button" class="card-handle" data-card-handle="${id}" title="${esc(t('start.moveCard'))}" aria-label="${esc(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${id} ${classes} ${bare ? 'bare' : ''}" data-card="${id}" ${title ? `aria-label="${esc(title)}"` : ''}>
    ${bare ? `<span class="card-handle-float">${handle}</span>` : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${esc(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    <span class="card-resize" data-card-resize="${id}" title="${esc(t('start.resizeCard'))}">${GRIP}</span>
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', flag = '', emoji = '', cls = 'start-tile' } = {}) => `<button type="button" class="${cls}" data-start="${start}" ${value ? `data-value="${esc(value)}"` : ''} title="${esc(tip)}">${flag ? `<span class="flag-slot">${flag}</span>` : emoji ? `<span class="tile-emoji">${esc(emoji)}</span>` : icon(glyph)}<b>${esc(label)}</b><small>${esc(tip)}</small></button>`;

function actionsBody(L) {
  const items = [
    ['new-page', 'newPage', t('action.newPage'), t('start.tipNewPage')],
    ['search', 'quickFind', t('action.search'), t('start.tipSearch')],
    ['templates', 'templates', t('action.templates'), t('start.tipTemplates')],
    ['import', 'importPage', t('action.import'), t('start.tipImport')],
    ['open-workspace', 'workspaceSwitch', t('action.openWorkspace'), t('start.tipOpenWorkspace')],
    ['trash', 'trashPage', t('action.trash'), t('start.tipTrash')],
    ['tutorial', 'tutorial', t('start.tutorialStart'), t('start.tipTutorial')],
    ['theme-settings', 'palette', t('start.themeSettings'), t('start.tipTheme')],
    ['language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }],
    ['settings', 'gear', t('action.settings'), t('start.tipSettings')],
    ['about', 'info', t('action.about'), t('start.tipAbout')],
    ['exit', 'exit', t('action.exit'), t('start.tipExit')],
  ];
  return fillGrid(items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)), 4, 'start-actions');
}

function pageRows(app, pages, empty) {
  if (!pages.length) return `<div class="start-empty">${icon('info')}<span>${esc(empty)}</span></div>`;
  return pages.map((page) => `<div class="start-row" title="${esc(app.ws.path(page.id).map((p) => app.ws.title(p.id, t('common.untitled'))).join(' / '))}">
    <button class="start-link" data-start="open-page" data-value="${page.id}">${pageIconHtml(page, { ws: app.ws }, 'start-page-icon')}<span class="name">${esc(app.ws.title(page.id, t('common.untitled')))}</span><span class="path">${esc(timeAgo(page.updatedAt, getLanguage()))}</span></button>
  </div>`).join('');
}

function recentBody(app, settings) {
  const ws = app.ws;
  const count = settings.startRecentCount ?? 8;
  const recent = ws.data.recent.map((id) => ws.page(id)).filter((p) => p && !ws.isDeleted(p.id)).slice(0, count);
  const favorites = ws.data.favorites.map((id) => ws.page(id)).filter((p) => p && !ws.isDeleted(p.id)).slice(0, count);
  const files = app.recentFiles().slice(0, count);
  const recentBlock = settings.startShowRecent === false ? '' : `<h3 class="start-sub">${icon('recent')}<span>${esc(t('start.recentPages'))}</span></h3><div class="start-list">${pageRows(app, recent, t('start.noRecent'))}</div>`;
  const favBlock = `<h3 class="start-sub">${icon('favoriteOn')}<span>${esc(t('sidebar.favorites'))}</span></h3><div class="start-list">${pageRows(app, favorites, t('start.noFavorites'))}</div>`;
  const filesBlock = files.length ? `<h3 class="start-sub">${icon('workspaceSwitch')}<span>${esc(t('start.recentWorkspaces'))}</span><span class="grow"></span><button class="small-button danger" data-start="clear-recent" title="${esc(t('recent.clear'))}">${icon('clearHistory')}</button></h3><div class="start-list">${files.map((item) => `<div class="start-row" title="${esc(item.path)}"><button class="start-link" data-start="open-recent" data-value="${esc(item.path)}">${icon('workspace')}<span class="name">${esc(item.title || item.path.split(/[\\/]/).pop())}</span><span class="path">${esc(item.path)}</span></button></div>`).join('')}</div>` : '';
  return `${recentBlock}${favBlock}${filesBlock}`;
}

/**
 * Tiles on a grid of `cols` columns: every row is full and every column lines up. The grid has 60 tracks
 * (divisible by 1–6), a tile spans 60/cols of them, and the tiles of a shorter last row widen to fill it.
 */
export function fillGrid(items, cols, cls = '') {
  const last = items.length % cols;
  const fullRows = items.length - last;
  return `<div class="fill-grid ${cls}">${items.map((html, i) => {
    const span = i < fullRows ? 60 / cols : 60 / last;
    return html.replace(/^<(\w+) /, `<$1 style="grid-column: span ${span}" `);
  }).join('')}</div>`;
}

function templatesBody(L) {
  // By category, each a full row of six (every category has the same number) (the columns line up from one category to the next).
  const groups = ['basic', 'personal', 'work'];
  return groups.map((group) => {
    const items = TEMPLATES.filter((tpl) => (tpl.category ?? 'basic') === group);
    if (!items.length) return '';
    return `<section class="sample-group" data-template-group="${group}"><h3>${icon('templates')}<span>${esc(t(`templates.cat.${group}`))}</span><span class="sample-count">${items.length}</span></h3>${fillGrid(items.map((tpl) => tile('template', 'templates', L === 'ko' ? tpl.ko : tpl.en, L === 'ko' ? tpl.descKo : tpl.descEn, { value: tpl.id, emoji: tpl.icon, cls: 'start-tile template-tile' })), 6, 'template-grid')}</section>`;
  }).join('');
}


function backgroundBody(settings) {
  return `${fillGrid(ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${esc(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${esc(t(`animation.${kind}`))}</span></button>`), 5, 'anim-chips bg-grid')}
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${esc(t('action.shuffleBackground'))}">${icon('dice')}<span>${esc(t('action.shuffleBackground'))}</span></button>
      <button class="start-btn" data-start="background-image" title="${esc(t('action.backgroundImage'))}">${icon('imageBg')}<span>${esc(t('action.backgroundImage'))}</span></button>
      <label class="start-speed" title="${esc(t('start.animationSpeed'))}">${icon('speed')}<span>${esc(t('start.animationSpeed'))}</span><input type="range" min="0" max="300" step="10" value="${settings.animationSpeed}" data-start-speed /><output>${settings.animationSpeed}%</output></label>
      <label class="start-speed" title="${esc(t('start.cardOpacity'))}">${icon('opacity')}<span>${esc(t('start.cardOpacity'))}</span><input type="range" min="20" max="100" step="5" value="${settings.startCardOpacity}" data-start-opacity /><output>${settings.startCardOpacity}%</output></label>
      <label class="start-check" title="${esc(t('start.bgRandomTip'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${esc(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${esc(t('start.bgIntervalTip'))}">${icon('clock')}<span>${esc(t('start.bgInterval'))}</span><select data-icon="clock" data-start-interval aria-label="${esc(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${esc(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

export function startPageHtml(app) {
  const L = getLanguage();
  const settings = app.settings;
  const version = app.version();
  const stats = { pages: Object.values(app.ws.pages).filter((p) => !app.ws.isDeleted(p.id) && p.parent?.type !== 'database').length, databases: app.ws.databases().length };
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyConcept</span> <small>v${esc(version)}</small></h1>
      <p>${esc(t('start.tagline'))}</p>
      <p class="start-ws">${icon('workspace')}<b>${esc(app.ws.data.name)}</b><span>${esc(t('start.wsStats', stats))}</span></p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${esc(t('start.help'))}">
        <button class="button big doc-button" data-start="guide" title="${esc(t('tip.userGuide'))}">${icon('userGuide')}<span>${esc(t('action.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tutorial-doc" title="${esc(t('tip.tutorialDoc'))}">${icon('tutorialDoc')}<span>${esc(t('action.tutorialDoc'))}</span></button>
      </div>
      <button class="button big" data-start="new-page" title="${esc(t('action.newPage'))}">${icon('newPage')}<span>${esc(t('action.newPage'))}</span></button>
      <button class="button primary big" data-start="tutorial" title="${esc(t('start.tutorialStart'))}">${icon('tutorial')}<span>${esc(t('start.tutorialStart'))}</span></button>
    </div>`;
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(L)),
    card('recent', 'recent', t('start.continue'), recentBody(app, settings)),
    settings.startShowTemplates === false ? '' : card('templates', 'templates', t('start.templates'), templatesBody(L), { extra: `<span class="start-card-note">${TEMPLATES.length}</span>` }),
    settings.startShowBackground === false ? '' : card('background', 'sparkles', t('start.background'), backgroundBody(settings)),
  ];
  return `
    <canvas class="start-bg" aria-hidden="true"></canvas>
    <div class="start-scroll">
      <div class="start-inner" style="--start-card-alpha:${settings.startCardOpacity}%">
        <div class="start-tools">
          <label class="start-btn start-startup check-row" title="${esc(t('start.showAtStart'))}"><input type="checkbox" data-start-toggle ${settings.showStartPage ? 'checked' : ''} /><span>${esc(t('start.showAtStart'))}</span></label>
          <button class="start-btn" data-start="start-settings" title="${esc(t('start.tipStartSettings'))}">${icon('gear')}<span>${esc(t('start.settings'))}</span></button>
          <button class="start-btn" data-start="arrange" title="${esc(t('start.arrangeTip'))}">${icon('launcher')}<span>${esc(t('start.arrange'))}</span></button>
        </div>
        ${settings.tutorialDone || settings.startShowTutorialBanner === false ? '' : `<div class="start-banner">${icon('bulb')}<span>${esc(t('start.tutorialBanner'))}</span><button class="small-button" data-start="tutorial" title="${esc(t('start.tutorialStart'))}">${icon('play')}<span>${esc(t('start.tutorialGo'))}</span></button></div>`}
        <section class="start-card start-hero start-hero-fixed" aria-label="MyConcept"><div class="card-body">${hero}</div></section>
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">
          ${icon('info')}<span class="grow">MyConcept v${esc(version)}</span>
          <span class="muted">© SHKWON(knix008@naver.com)</span>
        </footer>
      </div>
    </div>`;
}
