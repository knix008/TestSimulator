// Start page (MySketchBook's board): a moving background behind translucent cards that can be moved and
// resized (ui/startboard.js), under the program's title. Cards: what to do (open a file, a new file, a project,
// find in files, compare, continue …), recent files and projects, the sample project, the tools and the background.
import appIcon from '../../assets/icon-256.png';
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, locale } from '../i18n.js';
import { ANIMATION_KINDS } from './background.js';
import { ANIMATION_INTERVALS } from '../domain/settings.js';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

function card(id, glyph, title, body, { extra = '' } = {}) {
  const handle = `<button type="button" class="card-handle" data-card-handle="${id}" title="${escapeHtml(t('start.moveCard'))}" aria-label="${escapeHtml(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${id}" data-card="${id}" aria-label="${escapeHtml(title)}">
    <h2>${handle}${icon(glyph)}<span class="start-card-title">${escapeHtml(title)}</span><span class="grow"></span>${extra}</h2>
    <div class="card-body">${body}</div>
    <span class="card-resize" data-card-resize="${id}" title="${escapeHtml(t('start.resizeCard'))}">${GRIP}</span>
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', disabled = false } = {}) => `<button type="button" class="start-tile" data-start="${start}" ${value ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(tip)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}<b>${escapeHtml(label)}</b><small>${escapeHtml(tip)}</small></button>`;

function actionsBody(app) {
  const items = [
    ['new-request', 'newRequest', t('action.newRequest'), t('start.tipNewRequest')],
    ['new-kind', 'graphql', t('new.graphql'), t('start.tipGraphql'), 'newGraphql'],
    ['new-kind', 'websocket', t('new.websocket'), t('start.tipWebsocket'), 'newWebsocket'],
    ['new-kind', 'grpc', t('new.grpc'), t('start.tipGrpc'), 'newGrpc'],
    ['new-kind', 'mqtt', t('new.mqtt'), t('start.tipMqtt'), 'newMqtt'],
    ['new-collection', 'collectionNew', t('col.new'), t('start.tipCollection')],
    ['new-environment', 'environmentNew', t('env.new'), t('start.tipEnvironment')],
    ['import', 'importFile', t('action.import'), t('start.tipImport')],
    ['workspaces', 'workspace', t('tool.workspaces'), app.workspace.current()?.name ?? ''],
    ['continue', 'recent', t('start.continue'), app.state.tabs.length ? t('start.continueOpen', { n: app.state.tabs.length }) : t('start.continueNone')],
    ['tutorial', 'tutorial', t('start.tutorialStart'), t('start.tipTutorial')],
    ['settings', 'gear', t('action.settings'), t('start.tipSettings')],
    ...(app.desktop ? [['exit', 'exit', t('action.exit'), t('start.tipExit')]] : []),
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, value]) => tile(start, glyph, label, tip, { value })).join('')}</div>`;
}

function recentBody(app, settings) {
  const ws = app.workspace.state;
  const history = ws.history.slice(0, settings.startRecentCount ?? 8);
  const cols = [...ws.collections].sort((a, b) => (b.mypm?.updatedAt ?? 0) - (a.mypm?.updatedAt ?? 0)).slice(0, 5);
  const colRows = cols.map((c) => `<div class="start-row" title="${escapeHtml(c.info.name)}"><button class="start-link" data-start="open-collection" data-value="${escapeHtml(c.info._postman_id)}">${icon('collection')}<span class="name">${escapeHtml(c.info.name)}</span><span class="path">${escapeHtml(c.mypm?.updatedAt ? new Date(c.mypm.updatedAt).toLocaleString(locale()) : '')}</span></button></div>`).join('');
  const rows = history.length ? history.map((x) => `<div class="start-row" title="${escapeHtml(x.url)}"><button class="start-link" data-start="open-history" data-value="${escapeHtml(x.id)}"><span class="mbadge m-${escapeHtml(String(x.method).toLowerCase())}">${escapeHtml(x.method)}</span><span class="name">${escapeHtml(x.item?.name ?? x.url)}</span><span class="path">${escapeHtml(`${x.url} · ${x.status ?? x.error?.code ?? ''}`)}</span></button></div>`).join('') : `<div class="start-empty">${icon('info')}<span>${escapeHtml(t('history.empty'))}</span></div>`;
  return `${cols.length ? `<h3 class="start-sub">${icon('collection')}<span>${escapeHtml(t('start.collections'))}</span></h3><div class="start-list">${colRows}</div>` : ''}
    <h3 class="start-sub">${icon('history')}<span>${escapeHtml(t('start.recentRequests'))}</span><span class="grow"></span>${history.length ? `<button class="small-button danger" data-start="clear-history" title="${escapeHtml(t('history.clear'))}">${icon('clearHistory')}<span>${escapeHtml(t('history.clear'))}</span></button>` : ''}</h3><div class="start-list">${rows}</div>`;
}

function samplesBody(app) {
  return `<div class="sample-tiles start-samples">${(app.samples ?? []).map((x) => tile('sample', x.icon, x.collection.info.name, t(`sample.${x.id}`), { value: x.id })).join('')}</div>
    <p class="start-note muted">${icon('info')}<span>${escapeHtml(t('start.samplesNote'))}</span></p>`;
}

const TOOL_TILES = [['runner', 'run'], ['performance', 'performance'], ['environments', 'environment'], ['cookies', 'cookie'], ['vault', 'vault'], ['certificates', 'certificate'], ['proxy', 'proxy'], ['capture', 'capture'], ['newMock', 'mock'], ['newMonitor', 'monitor'], ['newApi', 'api'], ['newFlow', 'flow'], ['jwt', 'jwt'], ['encoder', 'encode'], ['hash', 'hash'], ['jsonpath', 'jsonpath'], ['timestamp', 'timestamp'], ['compare', 'compare'], ['dynamicVars', 'dice'], ['tokens', 'tokens'], ['workspaces', 'workspace']];
// 21 tools and 10 samples: the grids take 7 / 3 and 5 / 2 columns (styles.css, by the card width), so every row is full
function toolsBody(app) {
  return `<div class="start-actions start-tools-grid">${TOOL_TILES.map(([id, glyph]) => tile('tool', glyph, t(`start.toolName.${id}`), t(`start.tool.${id}`), { value: id })).join('')}</div>
    <p class="start-note muted">${icon('info')}<span>${escapeHtml(t('start.toolsNote'))}</span></p>`;
}

function backgroundBody(settings) {
  const slider = (attr, min, max, step, value, glyph, label, unit = '%') => `<label class="start-speed" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span><button type="button" class="slider-step" data-slider-step="-1" aria-label="${escapeHtml(t('stepper.decrease', { label }))}">−</button><input type="range" min="${min}" max="${max}" step="${step}" value="${value}" ${attr} /><button type="button" class="slider-step" data-slider-step="1" aria-label="${escapeHtml(t('stepper.increase', { label }))}">+</button><output>${value}${unit}</output></label>`;
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${escapeHtml(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${escapeHtml(t(`animation.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${escapeHtml(t('action.shuffleBackground'))}">${icon('dice')}<span>${escapeHtml(t('action.shuffleBackground'))}</span></button>
      <button class="start-btn" data-start="background-image" title="${escapeHtml(t('action.backgroundImage'))}">${icon('imageBg')}<span>${escapeHtml(t('action.backgroundImage'))}</span></button>
      ${slider('data-start-speed', 0, 100, 1, settings.animationSpeed, 'speed', t('settings.animationSpeed'), '%')}
      ${slider('data-start-opacity', 20, 100, 5, settings.startCardOpacity, 'opacity', t('start.cardOpacity'))}
      <label class="start-check" title="${escapeHtml(t('tip.bgRandom'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${escapeHtml(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${escapeHtml(t('tip.bgInterval'))}">${icon('clock')}<span>${escapeHtml(t('start.bgInterval'))}</span><select data-icon="clock" data-start-interval aria-label="${escapeHtml(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${escapeHtml(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

export function startPageHtml(app) {
  const settings = app.settings();
  const version = app.version();
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyPostMaster</span> <small>v${escapeHtml(version)}</small></h1>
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
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(app)),
    settings.startShowRecent === false ? '' : card('recent', 'recent', t('start.recentCard'), recentBody(app, settings)),
    settings.startShowSamples === false ? '' : card('samples', 'samples', t('start.samples'), samplesBody(app), { extra: `<span class="start-card-note">${(app.samples ?? []).length}</span>` }),
    settings.startShowTools === false ? '' : card('tools', 'tools', t('start.toolsCard'), toolsBody(app), { extra: `<span class="start-card-note">${TOOL_TILES.length}</span>` }),
    settings.startShowBackground === false ? '' : card('background', 'sparkles', t('start.background'), backgroundBody(settings), { extra: `<span class="start-card-note">${ANIMATION_KINDS.length}</span>` }),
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
        <section class="start-hero start-hero-fixed" aria-label="MyPostMaster">${hero}</section>
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">
          ${icon('info')}<span class="grow">MyPostMaster v${escapeHtml(version)}</span>
          <span class="muted">© SHKWON(knix008@naver.com)</span>
        </footer>
      </div>
    </div>`;
}
