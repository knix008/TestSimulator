// Start page: a moving background behind movable, resizable cards (ui/startboard.js): what to do,
// recent projects, new analysis systems by physics, the example projects, the background.
import appIcon from '../../assets/icon-256.png';
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { SAMPLE_GROUPS, SAMPLES, SAMPLE_COLUMNS } from '../sim/samples.js';
import { GROUPS, SYSTEMS, SYSTEM_IDS } from '../sim/catalog.js';
import { ANIMATION_KINDS } from './background.js';
import { baseName } from '../domain/paths.js';
import { ANIMATION_INTERVALS } from '../domain/settings.js';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="19.5" cy="19.5" r="2.3"/><circle cx="12.5" cy="19.5" r="2.3"/><circle cx="5.5" cy="19.5" r="2.3"/><circle cx="19.5" cy="12.5" r="2.3"/><circle cx="12.5" cy="12.5" r="2.3"/><circle cx="19.5" cy="5.5" r="2.3"/></svg>';
const e = escapeHtml;

export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

function card(id, glyph, title, body, { extra = '' } = {}) {
  const handle = `<button type="button" class="card-handle" data-card-handle="${id}" title="${e(t('start.moveCard'))}" aria-label="${e(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${id}" data-card="${id}" aria-label="${e(title)}">
    <h2>${handle}${icon(glyph)}<span class="start-card-title">${e(title)}</span><span class="grow"></span>${extra}</h2>
    <div class="card-body">${body}</div>
    <span class="card-resize" data-card-resize="${id}" title="${e(t('start.resizeCard'))}">${GRIP}</span>
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', cls = 'start-tile' } = {}) => `<button type="button" class="${cls}" data-start="${start}" ${value ? `data-value="${e(value)}"` : ''} title="${e(tip)}">${icon(glyph)}<b>${e(label)}</b><small>${e(tip)}</small></button>`;

function actionsBody(app) {
  const last = app?.state?.recent?.[0]?.path ?? null;
  const open = Boolean(app?.state?.project);
  const items = [
    ['new', 'fileNew', t('action.new'), t('start.tipNew')],
    ['open', 'folderOpen', t('action.open'), t('start.tipOpen')],
    ['import', 'stlFile', t('cmd.importStl'), t('start.tipImport')],
    open ? ['back', 'geometry', t('start.back'), app.state.project.name] : ['continue', 'recent', t('start.continue'), last ? baseName(last) : t('start.continueNone'), { value: last ?? '' }],
    ['guide', 'userGuide', t('action.userGuide'), t('tip.userGuide')],
    ['settings', 'gear', t('action.settings'), t('start.tipSettings')],
    ['about', 'info', t('action.about'), t('start.tipAbout')],
    ['exit', 'exit', t('action.exit'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([s, g, l, tip, o]) => tile(s, g, l, tip, o)).join('')}</div>`;
}

/** Recent projects and, below them, recent folders (each part can be turned off in Settings › Start page). */
function recentBody(app, settings) {
  const count = settings.startRecentCount ?? 8;
  const recent = app.state.recent.slice(0, count);
  const dirs = (app.state.recentDirs ?? []).slice(0, count);
  const html = recent.length ? recent.map((item) => `<div class="start-row" title="${e(item.path)}">
      <button class="start-link" data-start="open-recent" data-value="${e(item.path)}">${icon('project')}<span class="name">${e(baseName(item.path))}</span><span class="path">${e(item.web ? t('recent.webFile') : item.path)}</span></button>
      <button class="icon-button" data-start="remove-recent" data-value="${e(item.path)}" title="${e(t('recent.remove'))}">${icon('close')}</button></div>`).join('') : `<div class="start-empty">${icon('info')}<span>${e(t('recent.empty'))}</span></div>`;
  const dirsHtml = dirs.length ? dirs.map((item) => `<div class="start-row" title="${e(item.path)}">
      <button class="start-link" data-start="open-folder" data-value="${e(item.path)}">${icon('folder')}<span class="name">${e(baseName(item.path) || item.path)}</span><span class="path">${e(item.path)}</span></button>
      <button class="icon-button" data-start="remove-folder" data-value="${e(item.path)}" title="${e(t('recent.removeFolder'))}">${icon('close')}</button></div>`).join('') : `<div class="start-empty">${icon('info')}<span>${e(t('recent.noFolders'))}</span></div>`;
  const files = settings.startShowRecent === false ? '' : `<h3 class="start-sub">${icon('recent')}<span>${e(t('start.recent'))}</span><span class="grow"></span>${recent.length ? `<button class="small-button danger" data-start="clear-recent">${icon('clearHistory')}<span>${e(t('recent.clear'))}</span></button>` : ''}</h3><div class="start-list">${html}</div>`;
  const folders = settings.startShowFolders === false ? '' : `<h3 class="start-sub">${icon('recentFolder')}<span>${e(t('start.recentFolders'))}</span><span class="grow"></span>${dirs.length ? `<button class="small-button danger" data-start="clear-folders">${icon('clearHistory')}<span>${e(t('recent.clearFolders'))}</span></button>` : ''}</h3><div class="start-list start-folders">${dirsHtml}</div>`;
  return files + folders;
}

/**
 * Tiles in full rows: as few rows as hold n tiles at most `max` a row, the tiles shared out evenly (the
 * longer rows first), every row filling the width — no gap at the end of a row. Returns the grid's
 * column count and each tile's span (rows of k + 1 and k tiles over k (k + 1) columns: spans k and k + 1).
 */
export function fullRows(n, max = 10) {
  const rows = Math.max(1, Math.ceil(n / max));
  const base = Math.floor(n / rows);
  const extra = n % rows;
  if (!extra) return { cols: Math.max(1, base), spans: Array(n).fill(1) };
  const spans = [];
  for (let r = 0; r < rows; r++) { const k = r < extra ? base + 1 : base; for (let i = 0; i < k; i++) spans.push(r < extra ? base : base + 1); }
  return { cols: base * (base + 1), spans };
}

function systemsBody() {
  // One grid of every system (each with its physics), so no row is left half empty.
  const { cols, spans } = fullRows(SYSTEM_IDS.length, 7);
  const group = (id) => GROUPS.find((g) => g.id === SYSTEMS[id].group);
  return `<div class="system-grid" style="--cols:${cols}">${SYSTEM_IDS.map((id, i) => `<button type="button" class="start-tile template-tile system-tile" style="grid-column:span ${spans[i]}" data-start="new-system" data-value="${e(id)}" title="${e(`${t(`group.${group(id).id}`)} · ${t(`sys.${id}`)} — ${t(`sysDesc.${id}`)}`)}">${icon(SYSTEMS[id].icon)}<b>${e(t(`sys.${id}`))}</b><small><span class="group-tag group-${e(group(id).id)}">${e(t(`group.${group(id).id}`))}</span>${e(t(`sysDesc.${id}`))}</small></button>`).join('')}</div>`;
}

/** The picture of an example (public/samples, made by scripts/build-sample-thumbs.mjs). */
export const sampleThumb = (id) => `samples/${encodeURIComponent(id)}.webp`;

function samplesBody(L) {
  return `<div class="sample-groups">${SAMPLE_GROUPS.map((g) => {
    const items = SAMPLES.filter((s) => s.group === g.id);
    return `<section class="sample-group"><h3>${icon(g.icon)}<span>${e(g[L])}</span><span class="sample-count">${items.length}</span></h3>
      <div class="sample-tiles" style="--cols:${SAMPLE_COLUMNS}">${items.map((s) => `<button type="button" class="start-tile sample-tile has-thumb" data-start="sample" data-value="${e(s.id)}" title="${e(`${s[L][0]} — ${s[L][1]}`)}"><img class="sample-thumb" src="${sampleThumb(s.id)}" alt="" loading="lazy" decoding="async" draggable="false" />${icon(s.icon)}<b>${e(s[L][0])}</b><small>${e(s[L][1])}</small></button>`).join('')}</div></section>`;
  }).join('')}</div>`;
}

function backgroundBody(settings) {
  // Speed and opacity: a slider and the number (typed or stepped, with %), 100 % being the reference.
  const level = (key, glyph, label, value, max, step) => `<div class="bg-level" title="${e(label)}">${icon(glyph, 'icon tiny')}<span class="bg-level-label">${e(label)}</span>
    <input type="range" min="0" max="${max}" step="${step}" value="${value}" data-bg-range="${key}" data-unit="%" aria-label="${e(label)}" list="bg-ref-${key}" />
    <datalist id="bg-ref-${key}"><option value="100"></option></datalist></div>`;
  const auto = settings.animationInterval > 0;
  return `<div class="anim-chips bg-grid">${ANIMATION_KINDS.map((k) => `<button class="anim-chip bg-tile ${settings.animation === k && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${k}" title="${e(t(`animation.${k}`))}">${icon(animationIcon(k))}<span>${e(t(`animation.${k}`))}</span></button>`).join('')}</div>
    <div class="bg-row">
      ${level('$bgSpeed', 'speed', t('settings.animationSpeed'), settings.animationSpeed, 200, 5)}
      ${level('$bgOpacity', 'opacity', t('settings.startBgOpacity'), settings.startBgOpacity ?? 100, 100, 5)}
    </div>
    <div class="bg-row">
      <label class="bg-check" title="${e(t('start.bgInterval'))}"><span class="switch-wrap"><input type="checkbox" data-toggle-field="$bgAuto" ${auto ? 'checked' : ''} aria-label="${e(t('start.bgInterval'))}" /><span class="switch" aria-hidden="true"></span></span>${icon('clock', 'icon tiny')}<span>${e(t('start.bgInterval'))}</span></label>
      <label class="bg-check" title="${e(t('settings.bgIntervalShort'))}">${icon('repeat', 'icon tiny')}<span>${e(t('settings.bgIntervalShort'))}</span><select data-select="$bgInterval" ${auto ? '' : 'disabled'}>${ANIMATION_INTERVALS.filter((n) => n > 0).map((n) => `<option value="${n}" ${Number(settings.animationInterval || settings.lastInterval || 30) === n ? 'selected' : ''}>${e(intervalLabel(n))}</option>`).join('')}</select></label>
      <label class="bg-check" title="${e(t('settings.bgRandom'))}"><span class="switch-wrap"><input type="checkbox" data-toggle-field="$bgRandom" ${settings.animationRandom ? 'checked' : ''} aria-label="${e(t('settings.bgRandom'))}" /><span class="switch" aria-hidden="true"></span></span>${icon('dice', 'icon tiny')}<span>${e(t('start.bgRandomShort'))}</span></label>
      <button class="start-btn" data-start="shuffle">${icon('dice')}<span>${e(t('action.shuffleBackground'))}</span></button>
    </div>`;
}

export function startPageHtml(app) {
  const L = getLanguage() === 'en' ? 'en' : 'ko';
  const settings = app.settings();
  const version = app.version();
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(app)),
    settings.startShowRecent === false && settings.startShowFolders === false ? '' : card('recent', 'recent', t('start.recentCard'), recentBody(app, settings)),
    card('templates', 'simSystems', t('start.newSystem'), systemsBody(), { extra: `<span class="start-card-note">${SYSTEM_IDS.length}</span>` }),
    settings.startShowSamples === false ? '' : card('samples', 'samples', t('start.samples'), samplesBody(L), { extra: `<span class="start-card-note">${SAMPLES.length}</span>` }),
    settings.startShowBackground === false ? '' : card('background', 'sparkles', t('start.background'), backgroundBody(settings)),
  ];
  return `<canvas class="start-bg" aria-hidden="true"></canvas>
    <div class="start-scroll"><div class="start-inner" style="--start-card-alpha:${settings.startCardOpacity}%">
      <div class="start-tools">
        <label class="start-btn start-startup check-row"><input type="checkbox" data-start-toggle ${settings.showStartPage ? 'checked' : ''} /><span>${e(t('settings.showStartPage'))}</span></label>
        <button class="start-btn" data-start="start-settings">${icon('gear')}<span>${e(t('start.settings'))}</span></button>
        <button class="start-btn" data-start="arrange">${icon('launcher')}<span>${e(t('start.arrange'))}</span></button>
      </div>
      ${settings.startShowTutorialBanner === false ? '' : `<div class="start-banner">${icon('bulb')}<span>${e(t('start.banner'))}</span><button class="small-button" data-start="sample" data-value="cantilever">${icon('play')}<span>${e(t('start.bannerGo'))}</span></button></div>`}
      <section class="start-hero start-info"><img src="${appIcon}" alt="" class="start-icon" />
        <div class="start-hero-text"><h1><span>MySolidAnalyzer</span> <small>v${e(version)}</small></h1><p>${e(t('start.tagline'))}</p></div>
        <div class="start-hero-actions"><button class="button big doc-button" data-start="guide">${icon('userGuide')}<span>${e(t('action.userGuide'))}</span></button><button class="button big doc-button" data-start="tutorial">${icon('tutorialDoc')}<span>${e(t('start.tutorialDocShort'))}</span></button><button class="button primary big" data-start="new">${icon('fileNew')}<span>${e(t('action.new'))}</span></button></div>
      </section>
      <div class="start-board">${cards.join('')}</div>
      <footer class="start-foot">${icon('info')}<span class="grow">MySolidAnalyzer v${e(version)}</span><span class="muted">© SHKWON(knix008@naver.com)</span></footer>
    </div></div>`;
}
