// The popups of the main window. Each takes the app (state, call, notify, settings) and returns the
// popup's result promise where there is one.
import { languageFlag } from './flags.js';
import { getLanguage, t } from './i18n.js';
import { animationIcon, badgeIcon, icon } from './icons.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { CUSTOM, DARK_THEMES, LIGHT_THEMES, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, ANIMATION_INTERVALS, FONT_SIZE, MOTION_SPEED, PREVIEW_RATES } from './settings.js';
import { POPUP_SPEEDS, SCREEN_SPEEDS, TRANSITION_EASES, TRANSITION_KINDS } from './ui/transition.js';
import { escapeHtml } from './ui/dom.js';
import { openPopup } from './ui/popups.js';
import { openWindow, readParams, refreshWindows, writeParams } from './helpwin.js';
import { PERMISSIONS } from './pages.js';

const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const h = escapeHtml;
/** One icon per item of the settings' lists, so no two items of a list look the same. */
const FX_ICONS = { flip: 'flipH', flipUp: 'flipV', cube: 'container', cubeUp: 'bringForward', carousel: 'rotateRight', door: 'exit', swing: 'reverse', page: 'pageNext', fold: 'pageDuplicate', zoom: 'zoomIn', tilt: 'distributeV', spin: 'refresh', slide: 'arrowEnd', drop: 'drop', shuffle: 'fxShuffle', iris: 'fxIris', random: 'dice', none: 'close' };
const EASE_ICONS = { smooth: 'routeCurved', soft: 'rounding', snappy: 'routeOrtho', spring: 'lineJumps', linear: 'routeStraight' };
const SPEED_ICONS = { verySlow: 'hourglass', slow: 'timer', normal: 'clock', fast: 'speed', veryFast: 'stepForward' };
/** A time in seconds as a badge (15s, 2m); 0 is "off". */
const secondsIcon = (n) => (n ? badgeIcon(n < 60 ? `${n}s` : `${n / 60}m`) : 'stop');
const optIcon = (glyph) => ` data-icon="${glyph}"`;

const field = (glyph, labelKey, control, tipKey = '') => `<div class="row" ${tipKey ? `title="${h(t(tipKey))}"` : ''}><span class="row-label">${icon(glyph)}<span>${h(t(labelKey))}</span></span><span class="row-control">${control}</span></div>`;
const sw = (attr, on, labelKey) => `<label class="switch-wrap"><input type="checkbox" ${attr} ${on ? 'checked' : ''} aria-label="${h(t(labelKey))}" /><span class="switch"></span></label>`;
const footButtons = (cancelKey, okKey, okGlyph = 'check', { danger = false, disabled = false } = {}) => `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t(cancelKey))}</span></button><button class="button primary ${danger ? 'danger' : ''}" data-ok ${disabled ? 'disabled' : ''}>${icon(okGlyph)}<span>${h(t(okKey))}</span></button>`;

// ───────────────────────── about

function aboutContent(app) {
  const s = app.state.status ?? {};
  const b = globalThis.__MYVNC_BUILD__ ?? {};
  return {
    title: t('about.title'),
    glyph: 'info',
    width: 640,
    body: `<div class="about">
      <div class="about-top"><img class="about-icon" src="${APP_ICON}" alt="" />
        <div class="about-text"><div class="about-name">MyVNCServer <span class="about-version">v${h(app.version)}</span></div>
          <div class="about-tagline">${h(t('about.tagline'))}</div>
          <p class="about-description">${h(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${h(t('about.program'))}</span></div>
      <dl class="about-table">
        <dt>${icon('tag')}<span>${h(t('about.version'))}</span></dt><dd>${h(app.version)}</dd>
        <dt>${icon('calendar')}<span>${h(t('about.buildDate'))}</span></dt><dd>${h(b.date ?? '—')}</dd>
        <dt>${icon('link')}<span>${h(t('about.commit'))}</span></dt><dd class="mono">${h(b.commit ?? '—')}</dd>
        <dt>${icon('user')}<span>${h(t('about.author'))}</span></dt><dd>SHKWON (knix008@naver.com)</dd>
      </dl>
      <div class="about-section">${icon('hostName')}<span>${h(t('about.system'))}</span></div>
      <dl class="about-table">
        <dt>${icon('hostName')}<span>${h(t('about.host'))}</span></dt><dd>${h(s.host ?? '—')}</dd>
        <dt>${icon('osInfo')}<span>${h(t('about.os'))}</span></dt><dd>${h(s.os ?? '—')}</dd>
        <dt>${icon('monitor')}<span>${h(t('about.capture'))}</span></dt><dd>${h(s.backend ?? '—')}</dd>
        <dt>${icon('encodings')}<span>${h(t('about.protocol'))}</span></dt><dd>${h(t('about.protocolValue'))}</dd>
      </dl>
    </div>`,
    foot: `<span class="muted">© SHKWON</span><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.ok'))}</span></button>`,
  };
}

export async function aboutPopup(app) {
  const content = aboutContent(app);
  if (await openWindow('about', content, { title: content.title }).catch(() => false)) return;
  openPopup({ kind: 'about', ...content });
}

// ───────────────────────── preferences (this window)

/**
 * 설정: the tabs, their fields and their wiring, for the popup (browser) and for the window of its own
 * (desktop, ui/prefswin.js). `ctx`: settings() the current settings, update(patch), reset(), redraw(tab)
 * (after the language changed or a reset), desktop, autostart() and setAutostart(on) → Promise<on>.
 */
export function preferencesView(ctx, tab = 'general') {
  const s = ctx.settings;
  const L = getLanguage();
  const themeRows = (list) => list.map((th) => `<button class="theme-row ${s().theme === th.id ? 'active' : ''}" data-theme="${th.id}" title="${h(themeName(th.id, L))}"><span class="theme-swatch">${th.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span><span class="theme-name">${h(themeName(th.id, L))}</span>${s().theme === th.id ? icon('check', 'icon check') : ''}</button>`).join('');
  const tabs = ['general', 'appearance', 'start', 'effects'];
  const bodyOf = (which) => {
    if (which === 'general') {
      return `${field('globe', 'pref.language', `<div class="segmented" role="radiogroup">${['ko', 'en'].map((lang) => `<button class="segment ${s().language === lang ? 'active' : ''}" data-language="${lang}">${languageFlag(lang)}<span>${lang === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</div>`)}
        ${field('font', 'pref.fontSize', stepperHtml({ key: 'fontSize', value: s().fontSize, min: FONT_SIZE.min, max: FONT_SIZE.max, unit: 'px', label: t('pref.fontSize') }))}
        ${field('preview', 'pref.previewSeconds', `<select data-pref-select="previewSeconds" data-icon="preview" aria-label="${h(t('pref.previewSeconds'))}">${PREVIEW_RATES.map((n) => `<option value="${n}"${optIcon(secondsIcon(n))} ${s().previewSeconds === n ? 'selected' : ''}>${h(n ? t('pref.everySeconds', { n }) : t('pref.off'))}</option>`).join('')}</select>`)}
        ${field('disconnect', 'pref.confirmDisconnect', sw('data-pref="confirmDisconnect"', s().confirmDisconnect, 'pref.confirmDisconnect'))}
        ${field('clock', 'pref.statusClock', sw('data-pref="statusClock"', s().statusClock, 'pref.statusClock'))}
        ${ctx.desktop ? field('startup', 'cfg.autostart', sw('data-autostart', ctx.autostart(), 'cfg.autostart'), 'pref.autostart.hint') : ''}
        ${ctx.desktop ? `<p class="popup-hint">${icon('tray')}<span>${h(t('pref.trayNote'))}</span></p>` : ''}`;
    }
    if (which === 'appearance') {
      return `<div class="theme-section"><div class="section-title">${icon('design')}<span>${h(t('pref.theme'))}</span></div>
        <div class="theme-list four">${themeRows([{ id: SYSTEM, swatch: ['#eef2f8', '#15181e', '#3a6cf0'] }])}</div></div>
        <div class="theme-section"><div class="section-title">${icon('moon')}<span>${h(t('pref.darkThemes'))}</span></div><div class="theme-list four">${themeRows(DARK_THEMES)}</div></div>
        <div class="theme-section"><div class="section-title">${icon('sun')}<span>${h(t('pref.lightThemes'))}</span></div><div class="theme-list four">${themeRows(LIGHT_THEMES)}</div></div>`;
    }
    if (which === 'start') {
      return `${field('launcher', 'pref.showStartPage', sw('data-pref="showStartPage"', s().showStartPage, 'pref.showStartPage'))}
        ${field('tutorialDoc', 'pref.showWelcome', sw('data-pref="showWelcome"', s().showWelcome, 'pref.showWelcome'))}
        ${field('wallpaper', 'pref.background', `<select data-pref-select="animation" data-icon="wallpaper" aria-label="${h(t('pref.background'))}"><option value="none" data-icon="close" ${s().backgroundKind === 'none' ? 'selected' : ''}>${h(t('pref.noBackground'))}</option>${ANIMATIONS.map((k) => `<option value="${k}"${optIcon(animationIcon(k))} ${s().backgroundKind === 'animated' && s().animation === k ? 'selected' : ''}>${h(t(`animation.${k}`))}</option>`).join('')}</select>`)}
        ${field('dice', 'pref.animationRandom', sw('data-pref="animationRandom"', s().animationRandom, 'pref.animationRandom'))}
        ${field('recent', 'pref.animationInterval', `<select data-pref-select="animationInterval" data-icon="recent" aria-label="${h(t('pref.animationInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}"${optIcon(secondsIcon(n))} ${s().animationInterval === n ? 'selected' : ''}>${h(n ? (n < 60 ? t('start.everySeconds', { n }) : t('start.everyMinutes', { n: n / 60 })) : t('start.never'))}</option>`).join('')}</select>`)}
        ${field('play', 'pref.motionSpeed', stepperHtml({ key: 'motionSpeed', value: s().motionSpeed, min: MOTION_SPEED.min, max: MOTION_SPEED.max, step: 5, unit: '%', label: t('pref.motionSpeed') }))}
        ${field('layers', 'pref.backgroundOpacity', stepperHtml({ key: 'startBgOpacity', value: s().startBgOpacity, min: 10, max: 100, step: 5, unit: '%', label: t('pref.backgroundOpacity') }))}
        ${field('opacity', 'pref.cardOpacity', stepperHtml({ key: 'startCardOpacity', value: s().startCardOpacity, min: 30, max: 100, step: 5, unit: '%', label: t('pref.cardOpacity') }))}`;
    }
    return `${field('presentation', 'pref.screenFx', `<select data-pref-select="screenTransition" data-icon="presentation" aria-label="${h(t('pref.screenFx'))}">${TRANSITION_KINDS.map((k) => `<option value="${k}"${optIcon(FX_ICONS[k])} ${s().screenTransition === k ? 'selected' : ''}>${h(t(`fx.kind.${k}`))}</option>`).join('')}</select>`)}
      ${field('speed', 'pref.screenSpeed', `<select data-pref-select="screenTransitionMs" data-icon="speed" aria-label="${h(t('pref.screenSpeed'))}">${SCREEN_SPEEDS.map(([k, ms]) => `<option value="${ms}"${optIcon(SPEED_ICONS[k])} ${s().screenTransitionMs === ms ? 'selected' : ''}>${h(t(`fx.speed.${k}`))}</option>`).join('')}</select>`)}
      ${field('routeCurved', 'fx.ease', `<select data-pref-select="screenTransitionEase" data-icon="routeCurved" aria-label="${h(t('fx.ease'))}">${TRANSITION_EASES.map((k) => `<option value="${k}"${optIcon(EASE_ICONS[k])} ${s().screenTransitionEase === k ? 'selected' : ''}>${h(t(`fx.ease.${k}`))}</option>`).join('')}</select>`)}
      ${field('undo', 'fx.back', sw('data-pref="screenTransitionBack"', s().screenTransitionBack, 'fx.back'), 'fx.backTip')}
      ${field('bringFront', 'pref.popupFx', `<select data-pref-select="popupTransition" data-icon="bringFront" aria-label="${h(t('pref.popupFx'))}">${TRANSITION_KINDS.map((k) => `<option value="${k}"${optIcon(FX_ICONS[k])} ${s().popupTransition === k ? 'selected' : ''}>${h(t(`fx.kind.${k}`))}</option>`).join('')}</select>`)}
      ${field('hourglass', 'pref.popupSpeed', `<select data-pref-select="popupTransitionMs" data-icon="hourglass" aria-label="${h(t('pref.popupSpeed'))}">${POPUP_SPEEDS.map(([k, ms]) => `<option value="${ms}"${optIcon(SPEED_ICONS[k])} ${s().popupTransitionMs === ms ? 'selected' : ''}>${h(t(`fx.speed.${k}`))}</option>`).join('')}</select>`)}`;
  };
  let current = tab;
  return {
    title: t('pref.title'),
    tabs,
    bodyOf,
    get tab() { return current; },
    body: `<div class="tabs" role="tablist">${tabs.map((id) => `<button class="tab ${id === current ? 'active' : ''}" data-tab="${id}" role="tab">${icon({ general: 'gear', appearance: 'palette', start: 'home', effects: 'sparkles' }[id])}<span>${h(t(`pref.tab.${id}`))}</span></button>`).join('')}</div><div class="pref-body prefs-grid"></div>`,
    foot: `<button class="button" data-reset>${icon('refresh')}<span>${h(t('pref.reset'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    bind(el) {
      const body = el.querySelector('.pref-body');
      const show = () => {
        body.innerHTML = bodyOf(current);
        for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('active', b.dataset.tab === current);
      };
      show();
      el.addEventListener('click', (event) => {
        const tabButton = event.target.closest('[data-tab]');
        if (tabButton) { current = tabButton.dataset.tab; show(); return; }
        const lang = event.target.closest('[data-language]');
        if (lang) { ctx.update({ language: lang.dataset.language }); ctx.redraw(current); return; }
        const theme = event.target.closest('.theme-row[data-theme]');
        if (theme) { ctx.update({ theme: theme.dataset.theme }); show(); return; }
        if (event.target.closest('[data-reset]')) { ctx.reset(); ctx.redraw(current); }
      });
      el.addEventListener('change', (event) => {
        if (event.target.matches('[data-autostart]')) {
          const box = event.target;
          ctx.setAutostart(box.checked).then((on) => { box.checked = Boolean(on); }).catch(() => { box.checked = !box.checked; });
          return;
        }
        const pref = event.target.closest('[data-pref]');
        if (pref) { ctx.update({ [pref.dataset.pref]: pref.checked }); return; }
        const select = event.target.closest('[data-pref-select]');
        if (select) {
          const key = select.dataset.prefSelect;
          if (key === 'animation') ctx.update(select.value === 'none' ? { backgroundKind: 'none' } : { backgroundKind: 'animated', animation: select.value });
          else ctx.update({ [key]: /^\d+$/.test(select.value) ? Number(select.value) : select.value });
        }
      });
      bindSteppers(el, (key, value) => ctx.update({ [key]: value }));
    },
  };
}

/** 설정: a window of its own on the desktop (ui/prefswin.js), this popup in the browser. */
export async function preferencesPopup(app, tab = 'general') {
  if (await openWindow('preferences', { tab, ask: Date.now(), autostart: Boolean(app.state.status?.autostart) }, { title: t('pref.title') }).catch(() => false)) return;
  let popup = null;
  const view = preferencesView({
    desktop: app.desktop,
    settings: () => app.state.settings,
    update: (patch) => app.updateSettings(patch),
    reset: () => app.resetSettings(),
    redraw: (next) => { popup?.close(); preferencesPopup(app, next); },
    autostart: () => Boolean(app.state.status?.autostart),
    setAutostart: (enabled) => app.call('setAutostart', { enabled }).then((on) => { if (app.state.status) app.state.status.autostart = Boolean(on); return Boolean(on); }),
  }, tab);
  popup = openPopup({ kind: 'preferences', title: view.title, glyph: 'gear', width: 720, height: 600, className: 'prefs', body: view.body, foot: view.foot, onMount: (el) => view.bind(el) });
}

/** The preferences window shows the start-with-system switch as this window knows it. */
export function refreshPreferences(app) {
  writeParams('preferences', { ...readParams('preferences'), autostart: Boolean(app.state.status?.autostart) });
  refreshWindows();
}

// ───────────────────────── passwords

/** kind: full | view | admin | user (args.name). Resolves with the password or null. */
export function passwordPopup(app, kind, { name = '' } = {}) {
  const max = kind === 'full' || kind === 'view' ? 8 : 128;
  const popup = openPopup({
    kind: 'password',
    title: kind === 'user' ? t('password.userTitle', { name }) : t(`password.${kind}.title`),
    glyph: kind === 'admin' ? 'admin' : kind === 'view' ? 'viewOnly' : 'password',
    width: 500,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t(kind === 'user' ? 'password.user.hint' : `password.${kind}.hint`))}</span></p>
      ${field('password', 'password.new', `<input type="password" data-pw="a" maxlength="${max}" autocomplete="new-password" autofocus aria-label="${h(t('password.new'))}" />`)}
      ${field('password', 'password.again', `<input type="password" data-pw="b" maxlength="${max}" autocomplete="new-password" aria-label="${h(t('password.again'))}" />`)}
      ${max === 8 ? `<p class="popup-hint muted">${icon('warning')}<span>${h(t('password.eightChars'))}</span></p>` : ''}
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'password.save', 'save'),
    onMount(el, p) {
      const a = el.querySelector('[data-pw="a"]');
      const b = el.querySelector('[data-pw="b"]');
      const error = el.querySelector('[data-error]');
      const submit = () => {
        error.hidden = true;
        if (!a.value) { error.textContent = t('password.empty'); error.hidden = false; return; }
        if (a.value !== b.value) { error.textContent = t('password.mismatch'); error.hidden = false; return; }
        p.close(a.value);
      };
      el.querySelector('[data-ok]').addEventListener('click', submit);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
    },
  });
  return popup.result;
}

// ───────────────────────── reverse connection

export function reversePopup(app) {
  const recent = app.state.config?.reverseRecent ?? [];
  const popup = openPopup({
    kind: 'reverse',
    title: t('reverse.title'),
    glyph: 'reverseConnect',
    width: 540,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('reverse.hint'))}</span></p>
      ${field('hostName', 'reverse.host', `<input type="text" data-host list="reverse-recent" placeholder="viewer.example.com" spellcheck="false" autofocus aria-label="${h(t('reverse.host'))}" value="${h(recent[0]?.split(':').slice(0, -1).join(':') ?? '')}" /><datalist id="reverse-recent">${recent.map((r) => `<option value="${h(r.split(':').slice(0, -1).join(':'))}">${h(r)}</option>`).join('')}</datalist>`)}
      ${field('port', 'reverse.port', stepperHtml({ key: 'port', value: Number(recent[0]?.split(':').pop()) || 5500, min: 1, max: 65535, label: t('reverse.port') }))}
      ${field('viewOnly', 'reverse.viewOnly', sw('data-view-only', false, 'reverse.viewOnly'))}
      ${field('repeater', 'cfg.repeater', `<span class="muted">${h(app.state.config?.repeater || t('reverse.noRepeater'))}</span>`, 'cfg.repeater.hint')}
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'reverse.connect', 'reverseConnect'),
    onMount(el, p) {
      let port = Number(recent[0]?.split(':').pop()) || 5500;
      bindSteppers(el, (key, value) => { port = value; });
      const error = el.querySelector('[data-error]');
      const ok = el.querySelector('[data-ok]');
      const go = async () => {
        const host = el.querySelector('[data-host]').value.trim();
        if (!host) { error.textContent = t('reverse.noHost'); error.hidden = false; return; }
        ok.disabled = true;
        error.hidden = true;
        try {
          await app.call('reverse', { host, port, viewOnly: el.querySelector('[data-view-only]').checked });
          const target = `${host}:${port}`;
          const next = [target, ...recent.filter((r) => r !== target)].slice(0, 10);
          app.saveConfigQuiet({ reverseRecent: next });
          app.notify('success', t('reverse.done', { target }));
          p.close(true);
        } catch (e) {
          error.textContent = t('reverse.failed', { error: app.errorText(e) });
          error.hidden = false;
          ok.disabled = false;
        }
      };
      ok.addEventListener('click', go);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.target.closest('button')) go(); });
    },
  });
  return popup.result;
}

// ───────────────────────── incoming connection (query the local user)

export function queryPopup(app, q) {
  let left = q.seconds;
  const def = app.state.config?.queryDefault === 'accept' ? 'accept' : 'reject';
  const popup = openPopup({
    kind: `query-${q.id}`,
    title: t('query.title'),
    glyph: 'query',
    width: 520,
    closable: false,
    body: `<div class="confirm-message">${icon('monitorShare', 'icon big')}<div>
        <p><b>${h(t('query.message', { address: q.address }))}</b></p>
        ${q.user ? `<p>${h(t('query.user', { user: q.user }))}</p>` : ''}
        <p class="muted" data-countdown>${h(t(`query.countdown.${def}`, { n: left }))}</p>
        <div class="progress-bar"><i data-bar style="width:100%"></i></div></div></div>`,
    foot: `<button class="button danger" data-answer="reject">${icon('reject')}<span>${h(t('query.reject'))}</span></button><span class="grow"></span>
      ${q.viewOnlyButton ? `<button class="button" data-answer="view">${icon('viewOnly')}<span>${h(t('query.viewOnly'))}</span></button>` : ''}
      <button class="button primary" data-answer="accept">${icon('accept')}<span>${h(t('query.accept'))}</span></button>`,
    onMount(el, p) {
      el.addEventListener('click', (event) => {
        const b = event.target.closest('[data-answer]');
        if (!b) return;
        const answer = b.dataset.answer;
        app.call('answer', { id: q.id, accept: answer !== 'reject', viewOnly: answer === 'view' }).catch(() => {});
        p.close(answer);
      });
      const timer = setInterval(() => {
        left -= 1;
        const text = el.querySelector('[data-countdown]');
        if (text) text.textContent = t(`query.countdown.${def}`, { n: Math.max(0, left) });
        const bar = el.querySelector('[data-bar]');
        if (bar) bar.style.width = `${Math.max(0, (left / q.seconds) * 100)}%`;
        if (left <= 0) { clearInterval(timer); p.close('timeout'); }
      }, 1000);
      p.result.then(() => clearInterval(timer));
    },
  });
  return popup;
}

// ───────────────────────── users and rules

export function userPopup(app, existing = null) {
  const perms = existing?.permissions ?? { view: true, keyboard: true, pointer: true, clipboard: true, fileTransfer: true, chat: true, skipQuery: false };
  const popup = openPopup({
    kind: 'user',
    title: t(existing ? 'user.editTitle' : 'user.addTitle'),
    glyph: 'userAdd',
    width: 560,
    body: `${field('user', 'user.name', `<input type="text" data-name value="${h(existing?.name ?? '')}" ${existing ? 'disabled' : 'autofocus'} spellcheck="false" aria-label="${h(t('user.name'))}" />`)}
      ${existing ? '' : `${field('password', 'password.new', `<input type="password" data-pw="a" autocomplete="new-password" aria-label="${h(t('password.new'))}" />`)}${field('password', 'password.again', `<input type="password" data-pw="b" autocomplete="new-password" aria-label="${h(t('password.again'))}" />`)}`}
      <div class="section-title">${icon('shield')}<span>${h(t('user.permissions'))}</span></div>
      <div class="perm-grid">${PERMISSIONS.map(([p, g]) => `<label class="check-row" title="${h(t(`perm.${p}.hint`, null, ''))}"><input type="checkbox" data-perm="${p}" ${perms[p] ? 'checked' : ''} /><span>${icon(g)}${h(t(`perm.${p}`))}</span></label>`).join('')}</div>
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', existing ? 'action.ok' : 'action.add', existing ? 'check' : 'userAdd'),
    onMount(el, p) {
      const error = el.querySelector('[data-error]');
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const name = el.querySelector('[data-name]').value.trim();
        const permissions = Object.fromEntries([...el.querySelectorAll('[data-perm]')].map((c) => [c.dataset.perm, c.checked]));
        if (!existing) {
          const a = el.querySelector('[data-pw="a"]').value;
          const b = el.querySelector('[data-pw="b"]').value;
          let problem = '';
          if (!name) problem = t('user.noName');
          else if (app.state.draft.users.some((u) => u.name === name)) problem = t('user.exists');
          else if (!a) problem = t('password.empty');
          else if (a !== b) problem = t('password.mismatch');
          if (problem) { error.textContent = problem; error.hidden = false; return; }
          p.close({ name, password: a, permissions });
        } else {
          p.close({ name, permissions });
        }
      });
    },
  });
  return popup.result;
}

export function testAddressPopup(app) {
  openPopup({
    kind: 'test-address',
    title: t('test.title'),
    glyph: 'search',
    width: 520,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('test.hint'))}</span></p>
      ${field('ipAddress', 'test.address', `<input type="text" data-address placeholder="192.168.0.10" spellcheck="false" autofocus aria-label="${h(t('test.address'))}" />`)}
      <div class="test-result" data-result></div>`,
    foot: `<span class="grow"></span><button class="button primary" data-ok>${icon('search')}<span>${h(t('test.run'))}</span></button>`,
    onMount(el) {
      const run = () => {
        const address = el.querySelector('[data-address]').value.trim();
        const result = app.testAddress(address);
        el.querySelector('[data-result]').innerHTML = result
          ? `<span class="badge ${result.action === 'allow' ? 'ok' : result.action === 'deny' ? 'bad' : 'info'}">${icon(result.action === 'allow' ? 'accept' : result.action === 'deny' ? 'reject' : 'query')}<span>${h(t(`rule.${result.action}`))}</span></span><span>${h(result.rule ? t('test.byRule', { n: result.rule, pattern: result.pattern }) : t('test.byDefault'))}</span>`
          : `<span class="badge bad">${icon('error')}<span>${h(t('test.invalid'))}</span></span>`;
      };
      el.querySelector('[data-ok]').addEventListener('click', run);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter') run(); });
    },
  });
}

export function blocklistPopup(app) {
  const list = app.state.blocklist;
  openPopup({
    kind: 'blocklist',
    title: t('blocklist.title'),
    glyph: 'ban',
    width: 480,
    body: list.length ? `<div class="list-table blocklist">${list.map((b) => `<div class="list-row"><span class="mono">${icon('ban')}${h(b.address)}</span><span class="muted">${h(t('blocklist.seconds', { n: b.seconds }))}</span></div>`).join('')}</div>` : `<div class="row empty">${h(t('blocklist.empty'))}</div>`,
    foot: `<button class="button danger" data-clear ${list.length ? '' : 'disabled'}>${icon('trash')}<span>${h(t('action.clearBlocklist'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      el.querySelector('[data-clear]').addEventListener('click', async () => { await app.call('clearBlocklist'); await app.refreshBlocklist(); p.close(); });
    },
  });
}

// ───────────────────────── chat

export function chatPopup(app, clientId = 0) {
  const name = clientId ? app.state.clients.find((c) => c.id === clientId)?.address ?? '' : t('chat.everyone');
  const popup = openPopup({
    kind: 'chat',
    title: t('chat.title', { name }),
    glyph: 'chat',
    width: 560,
    height: 520,
    modal: false,
    body: `<div class="chat-view"><div class="chat-log" data-chat-log></div>
      <div class="chat-input"><input type="text" data-chat-text placeholder="${h(t('chat.placeholder'))}" autofocus aria-label="${h(t('chat.placeholder'))}" /><button class="button primary" data-chat-send>${icon('send')}<span>${h(t('chat.send'))}</span></button></div></div>`,
    foot: `${clientId ? `<button class="button" data-chat-close-remote>${icon('close')}<span>${h(t('chat.closeRemote'))}</span></button>` : ''}<span class="grow"></span><button class="button" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const log = el.querySelector('[data-chat-log]');
      const draw = () => {
        const lines = app.state.chat.filter((m) => !clientId || m.client === clientId || m.client === 0);
        log.innerHTML = lines.map((m) => `<div class="chat-line ${m.incoming ? 'in' : 'out'}"><span class="chat-who">${h(m.incoming ? m.name : t('chat.me'))}</span><span class="chat-text">${h(m.text)}</span><span class="chat-time">${h(new Date(m.at).toLocaleTimeString(getLanguage()))}</span></div>`).join('') || `<div class="row empty">${h(t('chat.empty'))}</div>`;
        log.scrollTop = log.scrollHeight;
      };
      draw();
      const off = app.onChat(draw);
      p.result.then(off);
      if (clientId) app.call('chatOpen', { id: clientId }).catch(() => {});
      const send = () => {
        const input = el.querySelector('[data-chat-text]');
        const text = input.value.trim();
        if (!text) return;
        app.sendChat(clientId, text);
        input.value = '';
      };
      el.querySelector('[data-chat-send]').addEventListener('click', send);
      el.querySelector('[data-chat-text]').addEventListener('keydown', (event) => { if (event.key === 'Enter') send(); });
      el.querySelector('[data-chat-close-remote]')?.addEventListener('click', () => { app.call('chatClose', { id: clientId }).catch(() => {}); p.close(); });
    },
  });
  return popup;
}

// ───────────────────────── documents (user's guide, tutorial)

export async function docPopup(app, which) {
  const kind = which === 'Tutorial' ? 'tutorial' : 'guide';
  await openWindow(kind, {}, { title: t(`doc.${which}`) });
}

// ───────────────────────── welcome (the start page's tutorial offer)

/**
 * Offered over the start page when the program opens: what the tutorial covers, and buttons to start it
 * or read the guide. "Show at start" is the setting showWelcome. Resolves to 'tutorial', 'guide' or null.
 */
export function welcomePopup(app) {
  const steps = ['welcome.step1', 'welcome.step2', 'welcome.step3'];
  const popup = openPopup({
    kind: 'welcome',
    title: t('welcome.title'),
    glyph: 'tutorialDoc',
    width: 560,
    body: `<div class="welcome">
        <div class="welcome-top"><img class="welcome-icon" src="${APP_ICON}" alt="" /><p>${h(t('welcome.lead'))}</p></div>
        <ol class="welcome-steps">${steps.map((key, i) => `<li><span class="welcome-num">${i + 1}</span><span>${h(t(key))}</span></li>`).join('')}</ol>
        <label class="check-row welcome-show"><input type="checkbox" data-welcome-again ${app.state.settings.showWelcome ? 'checked' : ''} /><span>${h(t('pref.showWelcome'))}</span></label>
      </div>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('welcome.later'))}</span></button><button class="button" data-choice="guide">${icon('userGuide')}<span>${h(t('action.userGuide'))}</span></button><button class="button primary" data-choice="tutorial" autofocus>${icon('play')}<span>${h(t('welcome.startTutorial'))}</span></button>`,
    onMount(el, p) {
      el.querySelector('[data-welcome-again]').addEventListener('change', (event) => app.updateSettings({ showWelcome: event.target.checked }));
      for (const button of el.querySelectorAll('[data-choice]')) button.addEventListener('click', () => p.close(button.dataset.choice));
    },
  });
  return popup.result;
}

// ───────────────────────── shortcuts

function shortcutsContent(list) {
  return {
    title: t('shortcuts.title'),
    glyph: 'keyboard',
    width: 560,
    body: `<dl class="about-table shortcuts">${list.map(([key, labelKey, glyph]) => `<dt>${icon(glyph)}<span>${h(t(labelKey))}</span></dt><dd><kbd>${h(key)}</kbd></dd>`).join('')}</dl>`,
    foot: `<span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
  };
}

export async function shortcutsPopup(app, list) {
  const content = shortcutsContent(list);
  if (await openWindow('shortcuts', content, { title: content.title }).catch(() => false)) return;
  openPopup({ kind: 'shortcuts', ...content });
}

/** The main window's language or theme changed: the windows of their own (desktop) get their content anew. */
export function refreshWindowContents(app, shortcutList) {
  writeParams('about', aboutContent(app));
  writeParams('shortcuts', shortcutsContent(shortcutList));
  refreshWindows();
}

// ───────────────────────── web login

export function loginScreen(root, { onLogin, message = '' }) {
  root.innerHTML = `<div class="login-screen"><div class="app-bg animated"><canvas class="anim-bg"></canvas></div>
    <form class="login-card" autocomplete="off">
      <img src="${APP_ICON}" alt="" class="login-icon" />
      <h1>MyVNCServer</h1><p class="muted">${h(t('login.subtitle'))}</p>
      <label class="login-field">${icon('admin')}<input type="password" name="password" placeholder="${h(t('login.password'))}" autofocus aria-label="${h(t('login.password'))}" /></label>
      <p class="popup-error" data-error ${message ? '' : 'hidden'}>${h(message)}</p>
      <button class="button primary big" type="submit">${icon('logOff')}<span>${h(t('login.go'))}</span></button>
    </form></div>`;
  const form = root.querySelector('form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = form.querySelector('[data-error]');
    error.hidden = true;
    try {
      await onLogin(form.password.value);
    } catch (e) {
      error.textContent = t(`login.error.${e.code}`, null, t('login.error.other', { error: e.code }));
      error.hidden = false;
    }
  });
}
