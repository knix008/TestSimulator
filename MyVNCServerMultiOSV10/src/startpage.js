// The start page: the program card on top (fixed), then a board of cards the user can move and
// resize (ui/startboard.js): the server switch with its address, quick actions, the people
// connected, the screen as it is shared, the screen change effect and the moving background.
import { switchFlag } from './flags.js';
import { getLanguage, t } from './i18n.js';
import { animationIcon, icon } from './icons.js';
import { ANIMATIONS, ANIMATION_INTERVALS, MOTION_SPEED } from './settings.js';
import { SCREEN_SPEEDS, TRANSITION_ICONS, TRANSITION_KINDS } from './ui/transition.js';
import { escapeHtml } from './ui/dom.js';
import { uptime } from './pages.js';

const appIcon = new URL('../assets/icon-256.png', import.meta.url).href;
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
const h = escapeHtml;


function card(id, glyph, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = fixed ? '' : `<button type="button" class="card-handle" data-card-handle="${id}" title="${h(t('start.moveCard'))}" aria-label="${h(t('start.moveCard'))}">${icon('moveHandle')}</button>`;
  return `<section class="start-card start-card-${id} ${id} ${classes} ${bare ? 'bare' : ''} ${fixed ? 'fixed-card' : ''}" ${fixed ? `data-fixed-card="${id}"` : `data-card="${id}"`} ${title ? `aria-label="${h(title)}"` : ''}>
    ${bare ? '' : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${h(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${h(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', flag = '' } = {}) => `<button type="button" class="start-tile" data-start="${start}" ${value ? `data-value="${h(value)}"` : ''} title="${h(tip)}">${flag ? `<span class="flag-slot">${flag}</span>` : icon(glyph)}<b>${h(label)}</b><small>${h(tip)}</small></button>`;

function serverBody(app) {
  const s = app.state.status ?? {};
  const running = Boolean(s.running);
  const addr = app.primaryAddress();
  const port = s.bound?.rfbPort || app.state.config?.port || 5900;
  return `<div class="start-server ${running ? 'on' : 'off'}">
      <div class="server-state">${icon(running ? 'serverStart' : 'serverStop', 'icon big')}<div><b>${h(t(running ? 'status.running' : 'status.stopped'))}</b><small class="muted" data-start-uptime>${running && s.startedAt ? h(t('start.uptime', { time: uptime(s.startedAt) })) : h(t('start.notListening'))}</small></div></div>
      <div class="server-address"><span class="muted">${h(t('start.connectTo'))}</span><code class="mono">${h(`${addr}:${port}`)}</code>
        <button class="icon-button" data-start="copy-address" data-value="${h(`${addr}:${port}`)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copyAddress')}</button></div>
      <div class="server-identity" title="${h(t('identity.catchphrase.hint'))}">${icon('fingerprint')}<span>${h(s.catchphrase ?? '')}</span></div>
      ${running
        ? `<button class="button big" data-start="stop">${icon('serverStop')}<span>${h(t('action.stop'))}</span></button>`
        : `<button class="button primary big" data-start="start">${icon('serverStart')}<span>${h(t('action.start'))}</span></button>`}
    </div>`;
}

function actionsBody(app) {
  const L = getLanguage();
  const s = app.state.status ?? {};
  const items = [
    ['dashboard', 'dashboard', t('page.dashboard'), t('start.tipDashboard')],
    ['password', 'password', t(s.passwordSet ? 'password.change' : 'password.setNow'), t('start.tipPassword')],
    ['security', 'shieldLock', t('page.security'), t('start.tipSecurity')],
    ['access', 'accessRule', t('page.access'), t('start.tipAccess')],
    ['reverse', 'reverseConnect', t('action.reverse'), t('start.tipReverse')],
    ['web-viewer', 'webViewer', t('link.webViewer'), t('start.tipWebViewer')],
    ['guide', 'userGuide', t('action.userGuide'), t('tip.userGuide')],
    ['tutorial', 'tutorialDoc', t('action.tutorialDoc'), t('tip.tutorialDoc')],
    ['preferences', 'gear', t('action.preferences'), t('start.tipPreferences')],
    ['language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }],
    ['about', 'info', t('action.about'), t('start.tipAbout')],
    ['exit', 'exit', t('action.exit'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)).join('')}</div>`;
}

function clientsBody(app) {
  const list = app.state.clients;
  if (!list.length) return `<div class="start-empty">${icon('info')}<span>${h(t('clients.none'))}</span></div>`;
  return `<div class="start-list">${list.map((c) => `<div class="start-row"><button class="start-link compact" data-start="client" data-value="${c.id}" title="${h(c.address)}">${icon(c.viewOnly ? 'viewOnly' : 'control')}<span class="name">${h(c.user ? `${c.user} · ${c.address}` : c.address)}</span></button>
    <button class="icon-button danger" data-start="disconnect" data-value="${c.id}" title="${h(t('action.disconnect'))}" aria-label="${h(t('action.disconnect'))}">${icon('disconnect')}</button></div>`).join('')}</div>`;
}

function previewBody(app) {
  const p = app.state.preview;
  return `<div class="preview-box start-preview">${p ? `<img alt="${h(t('card.preview'))}" src="data:image/jpeg;base64,${p.jpeg}" /><span class="preview-size">${p.width}×${p.height}</span>` : `<span class="muted">${h(t(app.state.status?.running ? 'dash.previewWait' : 'dash.previewOff'))}</span>`}</div>`;
}

const nearest = (speeds, ms) => speeds.reduce((best, s) => (Math.abs(s[1] - ms) < Math.abs(best[1] - ms) ? s : best), speeds[0])[1];

function transitionBody(settings) {
  return `<div class="anim-chips bg-grid fx-grid" role="radiogroup" aria-label="${h(t('fx.kind'))}">${TRANSITION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.screenTransition === kind ? 'active on' : ''}" data-start="screen-fx" data-value="${kind}" role="radio" aria-checked="${settings.screenTransition === kind}" title="${h(`${t(`fx.kind.${kind}`)} — ${t(`fx.tip.${kind}`)}`)}">${icon(TRANSITION_ICONS[kind] ?? 'viewSwitch')}<span>${h(t(`fx.kind.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <label class="start-field" title="${h(t('fx.speed'))}">${icon('speed')}<span>${h(t('fx.speed'))}</span><select data-icon="speed" data-start-fx="screenTransitionMs" aria-label="${h(t('fx.speed'))}">${SCREEN_SPEEDS.map(([key, ms]) => `<option value="${ms}" ${nearest(SCREEN_SPEEDS, settings.screenTransitionMs) === ms ? 'selected' : ''}>${h(t(`fx.speed.${key}`))}</option>`).join('')}</select></label>
      <label class="start-check" title="${h(t('fx.backTip'))}"><input type="checkbox" data-start-fx-back ${settings.screenTransitionBack ? 'checked' : ''} /><span>${h(t('fx.back'))}</span></label>
      <button class="start-btn" data-start="effects" title="${h(t('start.fxMoreTip'))}">${icon('gear')}<span>${h(t('start.fxMore'))}</span></button>
    </div>`;
}

/** One slider row: icon, name, the slider and its value, the names of all rows the same width. */
function backgroundBody(settings) {
  const interval = (n) => (n ? (n < 60 ? t('start.everySeconds', { n }) : t('start.everyMinutes', { n: n / 60 })) : t('start.never'));
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATIONS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${h(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${h(t(`animation.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <div class="start-bg-row">
        <button class="start-btn" data-start="shuffle" title="${h(t('action.shuffleBackground'))}">${icon('dice')}<span>${h(t('action.shuffleBackground'))}</span></button>
        <button class="start-btn ${settings.backgroundKind === 'image' ? 'active' : ''}" data-start="background-image" title="${h(t('tip.backgroundImage'))}">${icon('imageBg')}<span>${h(t('action.backgroundImage'))}</span></button>
        <label class="start-speed" title="${h(t('pref.motionSpeed'))}"><span class="start-bg-name">${icon('speed')}<span>${h(t('pref.motionSpeed'))}</span></span><input type="range" min="${MOTION_SPEED.min}" max="${MOTION_SPEED.max}" step="1" value="${settings.motionSpeed}" data-start-speed aria-label="${h(t('pref.motionSpeed'))}" title="${h(t('pref.motionSpeed'))}" /><output>${settings.motionSpeed}%</output></label>
        <label class="start-speed" title="${h(t('start.bgTransparencyTip'))}"><span class="start-bg-name" title="${h(t('start.bgTransparencyTip'))}">${icon('opacity')}<span>${h(t('start.bgTransparency'))}</span></span><input type="range" min="0" max="90" step="5" value="${100 - settings.startBgOpacity}" data-start-bg-clear aria-label="${h(t('start.bgTransparency'))}" title="${h(t('start.bgTransparencyTip'))}" /><output>${100 - settings.startBgOpacity}%</output></label>
        <label class="start-check" title="${h(t('tip.bgRandom'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${h(t('start.bgRandom'))}</span></label>
        <label class="start-interval" title="${h(t('tip.bgInterval'))}">${icon('clock')}<span>${h(t('start.bgInterval'))}</span><select data-icon="clock" data-start-interval aria-label="${h(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${h(interval(n))}</option>`).join('')}</select></label>
      </div>
    </div>`;
}

export function startPageHtml(app) {
  const settings = app.state.settings;
  const version = app.version;
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyVNCServer</span> <small>v${h(version)}</small></h1>
      <p>${h(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${h(t('menu.help'))}">
        <button class="button big doc-button" data-start="guide" title="${h(t('tip.userGuide'))}">${icon('userGuide')}<span>${h(t('action.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tutorial" title="${h(t('tip.tutorialDoc'))}">${icon('tutorialDoc')}<span>${h(t('action.tutorialDoc'))}</span></button>
      </div>
      <button class="button primary big" data-start="open-main" title="${h(t('start.openMainTip'))}">${icon('dashboard')}<span>${h(t('start.openMain'))}</span></button>
    </div>`;
  const heroCard = card('hero', '', '', hero, { bare: true, classes: 'start-hero', fixed: true });
  const cards = [
    card('server', 'monitorShare', t('start.server'), serverBody(app)),
    card('actions', 'launcher', t('start.actions'), actionsBody(app)),
    card('clients', 'users', t('start.clients'), clientsBody(app), { extra: `<span class="start-card-note">${app.state.clients.length}</span>` }),
    card('preview', 'preview', t('card.preview'), previewBody(app)),
    card('transition', 'viewSwitch', t('start.transition'), transitionBody(settings), { extra: `<span class="start-card-note">${h(t(`fx.kind.${settings.screenTransition}`))}</span>` }),
    card('background', 'sparkles', t('start.background'), backgroundBody(settings)),
  ];
  return `
    <canvas class="start-bg" aria-hidden="true"></canvas>
    <div class="start-scroll">
      <div class="start-inner" style="--start-card-alpha:${settings.startCardOpacity}%">
        <div class="start-tools">
          <label class="start-btn start-startup check-row" title="${h(t('pref.showStartPage'))}"><input type="checkbox" data-start-toggle ${settings.showStartPage ? 'checked' : ''} /><span>${h(t('pref.showStartPage'))}</span></label>
          <button class="start-btn" data-start="arrange" title="${h(t('start.arrangeTip'))}">${icon('launcher')}<span>${h(t('start.arrange'))}</span></button>
        </div>
        ${heroCard}
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">${icon('info')}<span class="grow">MyVNCServer v${h(version)}</span><span class="muted">© SHKWON(knix008@naver.com)</span></footer>
      </div>
    </div>`;
}

/** Only the live parts (server card, clients, preview) — no full re-render, so the board does not jump. */
export function refreshStartCards(app, root) {
  const put = (id, html) => { const body = root.querySelector(`.start-card[data-card="${id}"] > .card-body`); if (body) body.innerHTML = html; };
  put('server', serverBody(app));
  put('clients', clientsBody(app));
  put('preview', previewBody(app));
  const note = root.querySelector('.start-card[data-card="clients"] .start-card-note');
  if (note) note.textContent = String(app.state.clients.length);
}
