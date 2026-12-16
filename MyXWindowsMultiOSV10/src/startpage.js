// The start page: the program card on top (fixed), then a board of cards the user can move and
// resize (ui/startboard.js), all of one size: the server with its address and the programs
// connected, quick actions, the apps and systems to open, the screen change effect and the moving background.
import { switchFlag } from './flags.js';
import { getLanguage, t } from './i18n.js';
import { animationIcon, icon } from './icons.js';
import { ANIMATIONS, ANIMATION_INTERVALS, MOTION_SPEED } from './settings.js';
import { POPUP_SPEEDS, SCREEN_SPEEDS, TRANSITION_DEPTHS, TRANSITION_EASES, TRANSITION_ICONS, TRANSITION_KINDS } from './ui/transition.js';
import { EASE_ICONS, secondsIcon, SPEED_ICONS } from './dialogs.js';
import { escapeHtml } from './ui/dom.js';
import { PAGES, programName, uptime } from './pages.js';
import { openBody } from './reach.js';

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

// Every card has the same grid: 24 cells of one size, six beside each other (three or two where it is narrow,
// ui/startboard.js). What is in a cell is a button, a setting that is on or off, or a field.
const grid = (cells, attrs = '') => `<div class="start-grid" data-tiles ${attrs}>${cells.join('')}</div>`;
const inside = (glyph, label, under, flag = '') => `${flag ? `<span class="flag-slot">${flag}</span>` : icon(glyph)}<b>${h(label)}</b><small>${h(under)}</small>`;
const tile = (start, glyph, label, tip, { value = '', flag = '', under = tip, classes = '', disabled = false } = {}) => `<button type="button" class="start-tile ${classes}" data-start="${start}" ${value !== '' ? `data-value="${h(value)}"` : ''} title="${h(under === label ? label : `${label} — ${tip}`)}" ${disabled ? 'disabled' : ''}>${inside(glyph, label, under, flag)}</button>`;
/** A command of the menus, by its name. */
const command = (id, glyph, label, tip, options = {}) => tile('run', glyph, label, tip, { ...options, value: id });
const onOff = (attrs, glyph, label, tip, on) => `<button type="button" class="start-tile onoff ${on ? 'on' : ''}" ${attrs} role="switch" aria-checked="${on}" title="${h(`${label} — ${tip}`)}">${inside(glyph, label, t(on ? 'start.on' : 'start.off'))}<i class="knob" aria-hidden="true"></i></button>`;
const field = (glyph, label, tip, control) => `<label class="start-tile field" title="${h(tip)}">${icon(glyph)}<b>${h(label)}</b><span class="tile-control">${control}</span></label>`;
const select = (attrs, label, options, value) => `<select ${attrs} aria-label="${h(label)}">${options.map(([v, name, glyph]) => `<option value="${h(v)}" data-icon="${glyph}" ${v === value ? 'selected' : ''}>${h(name)}</option>`).join('')}</select>`;
const slider = (attrs, label, { min, max, step, value }) => `<input type="range" min="${min}" max="${max}" step="${step}" value="${value}" ${attrs} aria-label="${h(label)}" /><output>${value}%</output>`;
const kinds = (list, start, now, glyph, name, tip) => list.map((k) => `<button type="button" class="start-tile ${k === now ? 'on' : ''}" data-start="${start}" data-value="${k}" role="radio" aria-checked="${k === now}" title="${h(`${name(k)} — ${tip(k)}`)}">${inside(glyph(k), name(k), tip(k))}</button>`);

/** The server's settings that are only on or off: [key, icon]. */
const SWITCHES = [['remote', 'network'], ['accessControl', 'shieldLock'], ['cookieOn', 'key'], ['web', 'globe'], ['clipboard', 'copy'], ['clipboardSelected', 'selectAll'],
  ['ime', 'keyboard'], ['activate', 'bringFront'], ['themed', 'palette'], ['logErrors', 'bug'], ['startListening', 'startup'], ['nextFree', 'stepForward']];

/** The server: its state and address, the programs connected to it, and its switches. */
function serverBody(app) {
  const { status, clients, config } = app.state;
  const s = status ?? {};
  const running = Boolean(s.running);
  const display = `${app.primaryAddress()}:${s.display ?? 0}`;
  const up = running && s.startedAt ? t('start.uptime', { time: uptime(s.startedAt) }) : t('start.notListening');
  const names = clients.map(programName).join(', ');
  const pref = (key, glyph) => onOff(`data-start="pref-switch" data-value="${key}"`, glyph, t(`start.sw.${key}`), t(`pref.${key}`), app.state.settings[key]);
  const sw = ([key, glyph]) => onOff(`data-start="server-switch" data-value="${key}"`, glyph, t(`start.sw.${key}`), t(`cfg.${key}`), Boolean(config?.[key]));
  return grid([
    `<div class="start-tile flat start-server ${running ? 'on' : 'off'}">${icon(running ? 'serverStart' : 'serverStop')}<b>${h(t(running ? 'status.running' : 'status.stopped'))}</b><small data-start-uptime>${h(up)}</small></div>`,
    running ? tile('stop', 'serverStop', t('action.stop'), t('start.tipStop')) : tile('start', 'play', t('action.start'), t('start.tipStart'), { classes: 'main' }),
    `<div class="start-tile flat" title="${h(display)} — ${h(t(s.remote ? 'note.addresses' : 'note.localOnly'))}">${icon('monitorShare')}<b class="mono">${h(display)}</b><small>${h(t(s.remote ? 'start.everywhere' : 'start.onlyHere'))}</small></div>`,
    tile('copy-address', 'copyAddress', t('start.copyAddress'), t('start.tipCopyAddress'), { value: display }),
    tile('programs', 'programs', `${t('start.clients')} ${clients.length}`, names || t('start.noPrograms')),
    command('restart', 'serverRestart', t('action.restart'), t(s.restartNeeded ? 'check.restart' : 'start.tipRestart'), { disabled: !running, classes: s.restartNeeded ? 'main' : '' }),
    command('disconnectAll', 'disconnectAll', t('start.disconnectAll'), t('start.tipDisconnectAll'), { disabled: !clients.length }),
    tile('refresh', 'refresh', t('start.refresh'), t('start.tipRefresh')),
    ...SWITCHES.map(sw),
    pref('confirmDisconnect', 'question'), pref('showWelcome', 'tutorialDoc'), pref('showStatusBar', 'statusBar'),
    app.desktop ? onOff('data-start="autostart"', 'tray', t('start.sw.autostart'), t('cfg.autostart'), Boolean(s.autostart)) : pref('statusClock', 'clock'),
  ]);
}

function actionsBody(app) {
  const L = getLanguage();
  return grid([
    ...PAGES.map((p) => command(`page:${p.id}`, p.glyph, t(`page.${p.id}`), t(`start.page.${p.id}`))),
    command('guide', 'userGuide', t('action.userGuide'), t('start.tipGuide')),
    command('tutorial', 'tutorialDoc', t('action.tutorialDoc'), t('start.tipTutorial')),
    command('shortcuts', 'question', t('action.shortcuts'), t('start.tipShortcuts')),
    command('preferences', 'gear', t('action.preferences'), t('start.tipPreferences')),
    tile('appearance', 'palette', t('start.themes'), t('start.tipThemes')),
    command('theme', 'dice', t('start.themeRandom'), t('start.tipThemeRandom')),
    command('language', 'globe', L === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(L) }),
    command('welcome', 'bulb', t('start.welcome'), t('start.tipWelcome')),
    command('exportSettings', 'exportFile', t('start.export'), t('start.tipExport')),
    command('importSettings', 'importFile', t('start.import'), t('start.tipImport')),
    app.desktop ? command('hide', 'tray', t('start.hide'), t('start.tipHide')) : command('statusBar', 'statusBar', t('action.statusBar'), t('start.tipStatusBar')),
    command('about', 'info', t('action.about'), t('start.tipAbout')),
    command('exit', 'exit', t(app.desktop ? 'action.exit' : 'action.signOut'), t(app.desktop ? 'start.tipExit' : 'start.tipSignOut')),
    tile('effects', 'sparkles', t('start.fxMore'), t('start.fxMoreTip')),
  ]);
}

const nearest = (speeds, ms) => speeds.reduce((best, s) => (Math.abs(s[1] - ms) < Math.abs(best[1] - ms) ? s : best), speeds[0])[1];

function transitionBody(settings) {
  const fx = (key, glyph, name, options, tip = name) => field(glyph, name, tip, select(`data-start-fx="${key}"`, name, options, settings[key]));
  const speed = nearest(SCREEN_SPEEDS, settings.screenTransitionMs);
  return grid([
    ...kinds(TRANSITION_KINDS, 'screen-fx', settings.screenTransition, (k) => TRANSITION_ICONS[k] ?? 'viewSwitch', (k) => t(`fx.kind.${k}`), (k) => t(`fx.tip.${k}`)),
    field('speed', t('fx.speed'), t('fx.speed'), select('data-start-fx="screenTransitionMs"', t('fx.speed'), SCREEN_SPEEDS.map(([key, ms]) => [ms, t(`fx.speed.${key}`), SPEED_ICONS[key]]), speed)),
    fx('screenTransitionEase', 'routeCurved', t('fx.ease'), TRANSITION_EASES.map((k) => [k, t(`fx.ease.${k}`), EASE_ICONS[k]])),
    fx('screenTransitionDepth', 'layers', t('fx.depth'), TRANSITION_DEPTHS.map((k) => [k, t(`fx.depth.${k}`), { near: 'zoomIn', normal: 'fitPage', far: 'zoomOut' }[k]])),
    onOff('data-start="pref-switch" data-value="screenTransitionBack"', 'undo', t('fx.back'), t('fx.backTip'), settings.screenTransitionBack),
    fx('popupTransition', 'bringFront', t('pref.popupFx'), TRANSITION_KINDS.map((k) => [k, t(`fx.kind.${k}`), TRANSITION_ICONS[k] ?? 'viewSwitch'])),
    field('hourglass', t('pref.popupSpeed'), t('pref.popupSpeed'), select('data-start-fx="popupTransitionMs"', t('pref.popupSpeed'), POPUP_SPEEDS.map(([key, ms]) => [ms, t(`fx.speed.${key}`), SPEED_ICONS[key]]), nearest(POPUP_SPEEDS, settings.popupTransitionMs))),
  ], `role="group" aria-label="${h(t('fx.kind'))}"`);
}

function backgroundBody(settings) {
  const interval = (n) => (n ? (n < 60 ? t('start.everySeconds', { n }) : t('start.everyMinutes', { n: n / 60 })) : t('start.never'));
  return grid([
    ...kinds(ANIMATIONS, 'animation', settings.backgroundKind === 'animated' ? settings.animation : '', animationIcon, (k) => t(`animation.${k}`), (k) => t(`animation.${k}.desc`)),
    tile('shuffle', 'dice', t('action.shuffleBackground'), t('start.tipShuffle')),
    tile('background-image', 'imageBg', t('action.backgroundImage'), t('tip.backgroundImage'), { under: t('start.ownPicture'), classes: settings.backgroundKind === 'image' ? 'on' : '' }),
    field('speed', t('pref.motionSpeed'), t('pref.motionSpeed'), slider('data-start-speed', t('pref.motionSpeed'), { min: MOTION_SPEED.min, max: MOTION_SPEED.max, step: 1, value: settings.motionSpeed })),
    field('opacity', t('start.bgTransparency'), t('start.bgTransparencyTip'), slider('data-start-bg-clear', t('start.bgTransparency'), { min: 0, max: 90, step: 5, value: 100 - settings.startBgOpacity })),
    onOff('data-start="pref-switch" data-value="animationRandom"', 'sparkles', t('start.bgRandom'), t('tip.bgRandom'), settings.animationRandom),
    field('clock', t('start.bgInterval'), t('tip.bgInterval'), select('data-start-interval', t('start.bgInterval'), ANIMATION_INTERVALS.map((n) => [n, interval(n), secondsIcon(n)]), settings.animationInterval)),
  ], `role="group" aria-label="${h(t('start.background'))}"`);
}

export function startPageHtml(app) {
  const settings = app.state.settings;
  const version = app.version;
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MyXWindows</span> <small>v${h(version)}</small></h1>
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
    card('open', 'launcher', t('start.open'), openBody()),
    card('actions', 'toolbox', t('start.actions'), actionsBody(app)),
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
        <footer class="start-foot">${icon('info')}<span class="grow">MyXWindows v${h(version)}</span><span class="muted">© SHKWON(knix008@naver.com)</span></footer>
      </div>
    </div>`;
}

/** Only the live parts (server card, apps and systems, programs) — no full re-render, so the board does not jump. */
export function refreshStartCards(app, root) {
  const put = (id, html) => { const body = root.querySelector(`.start-card[data-card="${id}"] > .card-body`); if (body) body.innerHTML = html; };
  put('server', serverBody(app));
  put('open', openBody());
}
