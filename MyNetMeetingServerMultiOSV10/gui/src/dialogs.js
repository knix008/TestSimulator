// The popups of the main window. Each takes the app (state, call, notify, settings) and returns the
// popup's result promise where there is one.
import { languageFlag } from './flags.js';
import { getLanguage, t } from './i18n.js';
import { animationIcon, badgeIcon, icon } from './icons.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { DARK_THEMES, LIGHT_THEMES, SYSTEM, themeName } from './themes.js';
import { ANIMATIONS, ANIMATION_INTERVALS, FONT_SIZE, MOTION_SPEED, REFRESH_RATES } from './settings.js';
import { POPUP_SPEEDS, SCREEN_SPEEDS, TRANSITION_EASES, TRANSITION_KINDS } from './ui/transition.js';
import { escapeHtml } from './ui/dom.js';
import { openPopup } from './ui/popups.js';
import { openWindow, readParams, refreshWindows, writeParams } from './helpwin.js';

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
  const b = globalThis.__MYMEET_BUILD__ ?? {};
  return {
    title: t('about.title'),
    glyph: 'info',
    width: 640,
    body: `<div class="about">
      <div class="about-top"><img class="about-icon" src="${APP_ICON}" alt="" />
        <div class="about-text"><div class="about-name">MyNetMeetingServer <span class="about-version">v${h(app.version)}</span></div>
          <div class="about-tagline">${h(t('about.tagline'))}</div>
          <p class="about-description">${h(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${h(t('about.program'))}</span></div>
      <dl class="about-table">
        <dt>${icon('tag')}<span>${h(t('about.version'))}</span></dt><dd>${h(app.version)}</dd>
        <dt>${icon('calendar')}<span>${h(t('about.buildDate'))}</span></dt><dd>${h(b.date ?? '—')}</dd>
        <dt>${icon('link')}<span>${h(t('about.commit'))}</span></dt><dd class="mono">${h(b.commit ?? '—')}</dd>
        <dt>${icon('user')}<span>${h(t('about.author'))}</span></dt><dd>SHKWON (knix008@naver.com)</dd>
      </dl>
      <div class="about-section">${icon('server')}<span>${h(t('about.server'))}</span></div>
      <dl class="about-table">
        <dt>${icon('hostName')}<span>${h(t('dash.name'))}</span></dt><dd>${h(s.name ?? '—')}</dd>
        <dt>${icon('port')}<span>${h(t('dash.port'))}</span></dt><dd>${h(String(s.port ?? '—'))}</dd>
        <dt>${icon('folder')}<span>${h(t('storage.folder'))}</span></dt><dd class="mono" title="${h(s.dataDir ?? '')}">${h(s.dataDir ?? '—')}</dd>
        <dt>${icon('shieldLock')}<span>${h(t('about.encryption'))}</span></dt><dd>${h(t('about.encryptionValue'))}</dd>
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
        ${field('refresh', 'pref.refreshSeconds', `<select data-pref-select="refreshSeconds" data-icon="refresh" aria-label="${h(t('pref.refreshSeconds'))}">${REFRESH_RATES.map((n) => `<option value="${n}"${optIcon(secondsIcon(n))} ${s().refreshSeconds === n ? 'selected' : ''}>${h(t('pref.everySeconds', { n }))}</option>`).join('')}</select>`)}
        ${field('endCall', 'pref.confirmDisconnect', sw('data-pref="confirmDisconnect"', s().confirmDisconnect, 'pref.confirmDisconnect'))}
        ${field('clock', 'pref.statusClock', sw('data-pref="statusClock"', s().statusClock, 'pref.statusClock'))}
        ${ctx.desktop ? field('startup', 'program.autostart', sw('data-autostart', ctx.autostart(), 'program.autostart'), 'program.autostart.hint') : ''}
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
  if (await openWindow('preferences', { tab, ask: Date.now(), autostart: Boolean(app.state.program?.autostart) }, { title: t('pref.title') }).catch(() => false)) return;
  let popup = null;
  const view = preferencesView({
    desktop: app.desktop,
    settings: () => app.state.settings,
    update: (patch) => app.updateSettings(patch),
    reset: () => app.resetSettings(),
    redraw: (next) => { popup?.close(); preferencesPopup(app, next); },
    autostart: () => Boolean(app.state.program?.autostart),
    setAutostart: (enabled) => app.setAutostart(enabled),
  }, tab);
  popup = openPopup({ kind: 'preferences', title: view.title, glyph: 'gear', width: 720, height: 600, className: 'prefs', body: view.body, foot: view.foot, onMount: (el) => view.bind(el) });
}

/** The preferences window shows the start-with-system switch as this window knows it. */
export function refreshPreferences(app) {
  writeParams('preferences', { ...readParams('preferences'), autostart: Boolean(app.state.program?.autostart) });
  refreshWindows();
}

// ───────────────────────── secrets: the admin password, the meeting-creation password, the AI key

/** kind: admin | create | aiKey. Resolves with the new value or null. Passwords are typed twice. */
export function secretPopup(app, kind) {
  const twice = kind !== 'aiKey' && kind !== 'ssoSecret';
  const popup = openPopup({
    kind: 'secret',
    title: t(`secret.${kind}.title`),
    glyph: kind === 'admin' ? 'admin' : kind === 'aiKey' || kind === 'ssoSecret' ? 'key' : 'password',
    width: 520,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t(`secret.${kind}.hint`))}</span></p>
      ${field(kind === 'aiKey' || kind === 'ssoSecret' ? 'key' : 'password', twice ? 'secret.new' : 'secret.key', `<input type="password" data-pw="a" maxlength="256" autocomplete="new-password" autofocus aria-label="${h(t(twice ? 'secret.new' : 'secret.key'))}" />`)}
      ${twice ? field('password', 'secret.again', `<input type="password" data-pw="b" maxlength="256" autocomplete="new-password" aria-label="${h(t('secret.again'))}" />`) : ''}
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'secret.save', 'save'),
    onMount(el, p) {
      const a = el.querySelector('[data-pw="a"]');
      const b = el.querySelector('[data-pw="b"]');
      const error = el.querySelector('[data-error]');
      const submit = () => {
        error.hidden = true;
        if (!a.value.trim()) { error.textContent = t('secret.empty'); error.hidden = false; return; }
        if (b && a.value !== b.value) { error.textContent = t('secret.mismatch'); error.hidden = false; return; }
        p.close(a.value);
      };
      el.querySelector('[data-ok]').addEventListener('click', submit);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
    },
  });
  return popup.result;
}

// ───────────────────────── certificate import

/** The certificate (chain) and its private key, both PEM: pasted, or read from files. Resolves with { cert, key } or null. */
export function certificatePopup(app) {
  const pick = app.desktop ? (which) => `<button class="button small" data-pick="${which}">${icon('folderOpen')}<span>${h(t('cert.fromFile'))}</span></button>` : (which) => `<label class="button small file-button">${icon('folderOpen')}<span>${h(t('cert.fromFile'))}</span><input type="file" data-file="${which}" accept=".pem,.crt,.cer,.key,.txt" hidden /></label>`;
  const popup = openPopup({
    kind: 'certificate',
    title: t('cert.importTitle'),
    glyph: 'certificate',
    width: 720,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('cert.importHint'))}</span></p>
      <div class="pem-field"><div class="pem-head">${icon('certificate')}<b>${h(t('cert.chain'))}</b><span class="grow"></span>${pick('cert')}</div>
        <textarea data-pem="cert" rows="7" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----" aria-label="${h(t('cert.chain'))}"></textarea></div>
      <div class="pem-field"><div class="pem-head">${icon('key')}<b>${h(t('cert.key'))}</b><span class="grow"></span>${pick('key')}</div>
        <textarea data-pem="key" rows="7" spellcheck="false" placeholder="-----BEGIN PRIVATE KEY-----" aria-label="${h(t('cert.key'))}"></textarea></div>
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'cert.importNow', 'importFile'),
    onMount(el, p) {
      const area = (which) => el.querySelector(`[data-pem="${which}"]`);
      el.addEventListener('click', async (event) => {
        const b = event.target.closest('[data-pick]');
        if (!b) return;
        const text = await app.readTextFile(['pem', 'crt', 'cer', 'key', 'txt']).catch((e) => { app.notify('error', app.errorText(e)); return null; });
        if (text != null) area(b.dataset.pick).value = text;
      });
      el.addEventListener('change', async (event) => {
        const input = event.target.closest('[data-file]');
        const file = input?.files?.[0];
        if (file) area(input.dataset.file).value = await file.text();
      });
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const cert = area('cert').value.trim();
        const key = area('key').value.trim();
        const error = el.querySelector('[data-error]');
        if (!cert.includes('BEGIN CERTIFICATE') || !/BEGIN (RSA |EC )?PRIVATE KEY/.test(key)) { error.textContent = t('cert.notPem'); error.hidden = false; return; }
        p.close({ cert, key });
      });
    },
  });
  return popup.result;
}

// ───────────────────────── a text to read (a meeting's summary): copy, save

export function textPopup(app, { title, glyph = 'aiSummary', text, name }) {
  openPopup({
    kind: 'text',
    title,
    glyph,
    width: 720,
    height: 560,
    body: `<pre class="text-view" data-text-view>${h(text)}</pre>`,
    foot: `<button class="button" data-text-copy>${icon('copy')}<span>${h(t('action.copy'))}</span></button><button class="button" data-text-save>${icon('save')}<span>${h(t('action.saveAs'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el) {
      el.querySelector('[data-text-copy]').addEventListener('click', () => app.copyText(text));
      el.querySelector('[data-text-save]').addEventListener('click', () => app.saveText(text, name));
    },
  });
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
      <h1>MyNetMeetingServer</h1><p class="muted">${h(t('login.subtitle'))}</p>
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
