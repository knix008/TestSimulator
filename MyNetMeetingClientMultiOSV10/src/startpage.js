// The start page: the program card on top (fixed), then a board of cards the user can move, resize
// and arrange (ui/startboard.js): quick actions, a look at one's camera and microphone, the meetings
// coming up, the recent ones, the servers nearby, the screen change effect and the moving background.
import { switchFlag } from './flags.js';
import { getLanguage, t } from './i18n.js';
import { animationIcon, icon } from './icons.js';
import { ANIMATIONS, ANIMATION_INTERVALS, MOTION_SPEED } from './settings.js';
import { SCREEN_SPEEDS, TRANSITION_ICONS, TRANSITION_KINDS } from './ui/transition.js';
import { escapeHtml } from './ui/dom.js';
import { store } from './meet/store.js';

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

function actionsBody(app) {
  const L = getLanguage();
  const items = [
    ['new-meeting', 'meetingNew', t('action.newMeeting'), t('home.newTip')],
    ['join', 'meetingJoin', t('action.join'), t('home.joinTip')],
    ['schedule', 'schedule', t('action.schedule'), t('home.scheduleTip')],
    ['share-only', 'screenShare', t('home.shareOnly'), t('home.shareOnlyTip')],
    ['docs', 'docs', t('page.docs'), t('page.docs.desc')],
    ['clips', 'clips', t('page.clips'), t('page.clips.desc')],
    ['servers', 'serverList', t('page.servers'), t('page.servers.desc')],
    ['recordings', 'recordings', t('page.recordings'), t('page.recordings.desc')],
    ['guide', 'userGuide', t('action.userGuide'), t('tip.userGuide')],
    ['tutorial', 'tutorialDoc', t('action.tutorialDoc'), t('tip.tutorialDoc')],
    ['preferences', 'gear', t('action.preferences'), t('start.tipPreferences')],
    ['language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }],
    ['about', 'info', t('action.about'), t('start.tipAbout')],
    ['exit', 'exit', t(app.desktop ? 'action.exit' : 'action.leavePage'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)).join('')}</div>`;
}

const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });

function upcomingBody(app) {
  const list = app.upcoming().slice(0, 5);
  if (!list.length) return `<div class="start-empty">${icon('calendar')}<span>${h(t('home.noUpcoming'))}</span></div>`;
  return `<div class="start-list">${list.map((m) => `<div class="start-row"><button class="start-link compact" data-start="start-scheduled" data-value="${h(`${m.server}|${m.code}`)}" title="${h(m.code)}">${icon('schedule')}<span class="name">${h(m.title)}</span><small class="muted">${h(m.repeat === 'always' ? t('repeat.always') : when(m.next))}</small></button></div>`).join('')}</div>`;
}

function recentBody(app) {
  const list = store().recent.slice(0, 5);
  if (!list.length) return `<div class="start-empty">${icon('info')}<span>${h(t('home.noRecent'))}</span></div>`;
  return `<div class="start-list">${list.map((r) => `<div class="start-row"><button class="start-link compact" data-start="rejoin" data-value="${h(`${r.server}|${r.code}`)}" title="${h(r.code)}">${icon('rejoin')}<span class="name">${h(r.title || r.code)}</span><small class="muted">${h(when(r.at))}</small></button></div>`).join('')}</div>`;
}

function serversBody(app) {
  const c = app.session.conn;
  const head = `<div class="start-server ${c.state === 'open' ? 'on' : 'off'}"><div class="server-state">${icon(c.state === 'open' ? 'liveDot' : 'unlink', 'icon big')}<div><b>${h(c.server || (app.desktop ? app.defaultServer() || t('servers.none') : location.host))}</b><small class="muted">${h(t(`conn.${c.state}`))}</small></div></div></div>`;
  if (!app.desktop) return head;
  const lan = app.state.lan;
  return `${head}<div class="start-list">${lan.map((l) => `<div class="start-row"><button class="start-link compact" data-start="server-connect" data-value="${h(l.address)}">${icon('network')}<span class="name">${h(l.name)}</span><small class="muted mono">${h(l.address)}</small></button></div>`).join('') || `<div class="start-empty">${icon('radarScan')}<span>${h(t(app.state.discovering ? 'servers.searching' : 'servers.lanNone'))}</span></div>`}</div>
    <button class="start-btn" data-start="discover">${icon('radarScan')}<span>${h(t('servers.discover'))}</span></button>`;
}

function cameraBody(app) {
  const on = app.state.startCamera;
  return `<div class="start-camera ${on ? 'on' : ''}"><video data-start-video autoplay playsinline muted class="${app.state.settings.mirror ? 'mirror' : ''}"></video>${on ? '' : `<span class="start-camera-off">${icon('cameraOff', 'icon big')}</span>`}<span class="level-meter" data-start-meter><i></i></span></div>
    <div class="start-controls"><button class="start-btn ${on ? 'active' : ''}" data-start="camera-check">${icon(on ? 'cameraOff' : 'camera')}<span>${h(t(on ? 'start.cameraStop' : 'start.cameraCheck'))}</span></button>
      <button class="start-btn" data-start="device-settings">${icon('gear')}<span>${h(t('start.devices'))}</span></button></div>`;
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
      <h1><span>MyNetMeetingClient</span> <small>v${h(version)}</small></h1>
      <p>${h(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${h(t('menu.help'))}">
        <button class="button big doc-button" data-start="guide" title="${h(t('tip.userGuide'))}">${icon('userGuide')}<span>${h(t('action.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tutorial" title="${h(t('tip.tutorialDoc'))}">${icon('tutorialDoc')}<span>${h(t('action.tutorialDoc'))}</span></button>
      </div>
      <button class="button primary big" data-start="new-meeting" title="${h(t('home.newTip'))}">${icon('meetingNew')}<span>${h(t('action.newMeeting'))}</span></button>
      <button class="button big" data-start="join" title="${h(t('home.joinTip'))}">${icon('meetingJoin')}<span>${h(t('action.join'))}</span></button>
      <button class="button big" data-start="open-main" title="${h(t('start.openMainTip'))}">${icon('home')}<span>${h(t('start.openMain'))}</span></button>
    </div>`;
  const heroCard = card('hero', '', '', hero, { bare: true, classes: 'start-hero', fixed: true });
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(app)),
    card('camera', 'camera', t('start.camera'), cameraBody(app)),
    card('upcoming', 'schedule', t('home.upcoming'), upcomingBody(app), { extra: `<span class="start-card-note">${app.upcoming().length}</span>` }),
    card('recent', 'recent', t('home.recent'), recentBody(app)),
    card('servers', 'serverList', t('page.servers'), serversBody(app)),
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
        <footer class="start-foot">${icon('info')}<span class="grow">MyNetMeetingClient v${h(version)}</span><span class="muted">© SHKWON(knix008@naver.com)</span></footer>
      </div>
    </div>`;
}

/** Only the live parts (servers, meetings) — no full re-render, so the board does not jump. */
export function refreshStartCards(app, root) {
  const put = (id, html) => { const body = root.querySelector(`.start-card[data-card="${id}"] > .card-body`); if (body) body.innerHTML = html; };
  put('servers', serversBody(app));
  put('upcoming', upcomingBody(app));
  put('recent', recentBody(app));
}
