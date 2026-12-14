// The popups of the main window. Each takes the app (state, call, notify, settings) and returns the
// popup's result promise where there is one.
import { languageFlag } from './flags.js';
import { getLanguage, t, formatBytes } from './i18n.js';
import { animationIcon, badgeIcon, icon } from './icons.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { CUSTOM, DARK_THEMES, LIGHT_THEMES, SYSTEM, themeName } from './themes.js';
import {
  ANIMATIONS, ANIMATION_INTERVALS, COLOR_LEVELS, DEFAULT_PORT, DEFAULT_LISTEN_PORT, ENCODING_NAMES, ENCRYPTION_MODES, FONT_SIZE, LOCAL_CURSORS,
  MOTION_SPEED, RECONNECT_SECONDS, SCALE_MODES, ZOOM_STEPS, defaultView, formatAddress, normalizeOptions, normalizeView, parseAddress,
} from './settings.js';
import { POPUP_SPEEDS, SCREEN_SPEEDS, TRANSITION_EASES, TRANSITION_KINDS } from './ui/transition.js';
import { escapeHtml } from './ui/dom.js';
import { findPopup, openPopup } from './ui/popups.js';
import { openWindow, refreshWindows, writeParams } from './helpwin.js';
import { FUNCTION_KEYS, MODIFIERS, SPECIAL_KEYS, parseCombo } from './keys.js';

const APP_ICON = new URL('../assets/icon-256.png', import.meta.url).href;
const h = escapeHtml;
/** One icon per item of the settings' lists, so no two items of a list look the same. */
const FX_ICONS = { flip: 'flipH', flipUp: 'flipV', cube: 'container', cubeUp: 'bringForward', carousel: 'rotateRight', door: 'exit', swing: 'reverse', page: 'pageNext', fold: 'pageDuplicate', zoom: 'zoomIn', tilt: 'distributeV', spin: 'refresh', slide: 'arrowEnd', drop: 'drop', shuffle: 'fxShuffle', iris: 'fxIris', random: 'dice', none: 'close' };
const EASE_ICONS = { smooth: 'routeCurved', soft: 'rounding', snappy: 'routeOrtho', spring: 'lineJumps', linear: 'routeStraight' };
const SPEED_ICONS = { verySlow: 'hourglass', slow: 'timer', normal: 'clock', fast: 'speed', veryFast: 'stepForward' };
/** A time in seconds as a badge (15s, 2m); 0 is "off". */
const secondsIcon = (n) => (n ? badgeIcon(n < 60 ? `${n}s` : `${n / 60}m`) : 'stop');
const optIcon = (glyph) => ` data-icon="${glyph}"`;
const clone = (value) => JSON.parse(JSON.stringify(value));

const field = (glyph, labelKey, control, tipKey = '') => `<div class="row" ${tipKey ? `title="${h(t(tipKey))}"` : ''}><span class="row-label">${icon(glyph)}<span>${h(t(labelKey))}</span></span><span class="row-control">${control}</span></div>`;
const sw = (attr, on, labelKey) => `<label class="switch-wrap"><input type="checkbox" ${attr} ${on ? 'checked' : ''} aria-label="${h(t(labelKey))}" /><span class="switch"></span></label>`;
const select = (attr, glyph, labelKey, options, value) => `<select ${attr} data-icon="${glyph}" aria-label="${h(t(labelKey))}">${options.map(([v, label, item]) => `<option value="${h(v)}"${item ? optIcon(item) : ''} ${String(v) === String(value) ? 'selected' : ''}>${h(label)}</option>`).join('')}</select>`;
const closeFoot = () => `<span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`;
const footButtons = (cancelKey, okKey, okGlyph = 'check', { danger = false } = {}) => `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t(cancelKey))}</span></button><button class="button primary ${danger ? 'danger' : ''}" data-ok>${icon(okGlyph)}<span>${h(t(okKey))}</span></button>`;

function getPath(object, path) { return path.split('.').reduce((o, k) => o?.[k], object); }
function setPath(object, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const target = keys.reduce((o, k) => (o[k] ??= {}), object);
  target[last] = value;
}

/** Inputs with data-m="path" (text, number, checkbox, select) and steppers keyed by path edit `model`. */
function bindModel(el, model, onChange = () => {}) {
  const read = (input) => {
    if (input.type === 'checkbox') return input.checked;
    if (input.dataset.kind === 'number') return Number(input.value) || 0;
    return input.value;
  };
  const handler = (event) => {
    const input = event.target.closest('[data-m]');
    if (!input) return;
    setPath(model, input.dataset.m, read(input));
    onChange(input.dataset.m, event.type);
  };
  el.addEventListener('input', handler);
  el.addEventListener('change', handler);
  bindSteppers(el, (key, value) => { setPath(model, key, value); onChange(key, 'step'); });
}

// ───────────────────────── about

function aboutContent(app) {
  const b = globalThis.__MYVNC_BUILD__ ?? {};
  return {
    title: t('about.title'),
    glyph: 'info',
    width: 640,
    body: `<div class="about">
      <div class="about-top"><img class="about-icon" src="${APP_ICON}" alt="" />
        <div class="about-text"><div class="about-name">MyVNCClient <span class="about-version">v${h(app.version)}</span></div>
          <div class="about-tagline">${h(t('about.tagline'))}</div>
          <p class="about-description">${h(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${h(t('about.program'))}</span></div>
      <dl class="about-table">
        <dt>${icon('tag')}<span>${h(t('about.version'))}</span></dt><dd>${h(app.version)}</dd>
        <dt>${icon('calendar')}<span>${h(t('about.buildDate'))}</span></dt><dd>${h(b.date ?? '—')}</dd>
        <dt>${icon('link')}<span>${h(t('about.commit'))}</span></dt><dd class="mono">${h(b.commit ?? '—')}</dd>
        <dt>${icon('osInfo')}<span>${h(t('about.os'))}</span></dt><dd>${h(b.os ? `${b.os} · ${b.arch}` : t('about.browser'))}</dd>
        <dt>${icon('user')}<span>${h(t('about.author'))}</span></dt><dd>SHKWON (knix008@naver.com)</dd>
      </dl>
      <div class="about-section">${icon('encodings')}<span>${h(t('about.support'))}</span></div>
      <dl class="about-table">
        <dt>${icon('encodings')}<span>${h(t('about.protocol'))}</span></dt><dd>${h(t('about.protocolValue'))}</dd>
        <dt>${icon('shieldLock')}<span>${h(t('about.security'))}</span></dt><dd>${h(t(app.desktop ? 'about.securityValue' : 'about.securityValueWeb'))}</dd>
        <dt>${icon('compress')}<span>${h(t('about.encodings'))}</span></dt><dd>${h(t('about.encodingsValue'))}</dd>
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

// ───────────────────────── a connection's options (shared by the editor, the session options and the defaults)

const SCALE_ICONS = { fit: 'fitPage', actual: 'zoomReset', zoom: 'zoomMenu' };
const CURSOR_ICONS = { dot: 'dot', arrow: 'pointer', crosshair: 'position', none: 'close' };
const COLOR_ICONS = { full: 'palette', medium: 'fillColor', low: 'opacity', palette: 'grid' };
const ENCRYPTION_ICONS = { prefer: 'shield', always: 'shieldLock', server: 'server', preferOff: 'unlink' };
const scaleOptions = () => SCALE_MODES.map((m) => [m, t(`scale.${m}`), SCALE_ICONS[m]]);
const zoomOptions = () => ZOOM_STEPS.map((z) => [z, `${z}%`, badgeIcon(`${z}%`)]);
const cursorOptions = () => LOCAL_CURSORS.map((c) => [c, t(`cursor.${c}`), CURSOR_ICONS[c]]);
const colorOptions = () => COLOR_LEVELS.map((c) => [c, t(`color.${c}`), COLOR_ICONS[c]]);
const encryptionOptions = () => ENCRYPTION_MODES.map((m) => [m, t(`encryption.${m}`), ENCRYPTION_ICONS[m]]);

function displayFields(m, prefix = '', { view = true } = {}) {
  const p = (k) => `${prefix}${k}`;
  return `${view ? `${field('fitPage', 'conn.scale', select(`data-m="view.scale"`, 'fitPage', 'conn.scale', scaleOptions(), m.view.scale))}
    ${field('zoomMenu', 'conn.zoom', select(`data-m="view.zoom" data-kind="number"`, 'zoomMenu', 'conn.zoom', zoomOptions(), m.view.zoom), 'conn.zoom.hint')}
    ${field('quality', 'view.smooth', sw('data-m="view.smooth"', m.view.smooth, 'view.smooth'), 'view.smooth.hint')}
    ${field('cursor', 'conn.localCursor', select(`data-m="view.localCursor"`, 'cursor', 'conn.localCursor', cursorOptions(), m.view.localCursor), 'conn.localCursor.hint')}
    ${field('mouse', 'view.swapButtons', sw('data-m="view.swapButtons"', m.view.swapButtons, 'view.swapButtons'), 'view.swapButtons.hint')}
    ${field('pointer', 'view.emulate3', sw('data-m="view.emulate3"', m.view.emulate3, 'view.emulate3'), 'view.emulate3.hint')}` : ''}
    ${field('palette', 'opt.color', select(`data-m="${p('color')}"`, 'palette', 'opt.color', colorOptions(), getPath(m, p('color'))), 'opt.color.hint')}
    ${field('cursor', 'opt.cursorShape', sw(`data-m="${p('cursorShape')}"`, getPath(m, p('cursorShape')), 'opt.cursorShape'), 'opt.cursorShape.hint')}
    ${field('viewOnly', 'opt.viewOnly', sw(`data-m="${p('viewOnly')}"`, getPath(m, p('viewOnly')), 'opt.viewOnly'), 'opt.viewOnly.hint')}`;
}

function encodingFields(m, prefix = '') {
  const p = (k) => `${prefix}${k}`;
  const chosen = getPath(m, p('encodings'));
  const all = [...chosen, ...ENCODING_NAMES.filter((n) => !chosen.includes(n))];
  return `<p class="popup-hint">${icon('info')}<span>${h(t('conn.encodings.hint'))}</span></p>
    <div class="encoding-list" data-encodings="${h(p('encodings'))}">${all.map((name, i) => `<div class="encoding-row ${chosen.includes(name) ? '' : 'off'}">
      <label class="check-row"><input type="checkbox" data-encoding="${name}" ${chosen.includes(name) ? 'checked' : ''} /><span>${icon('encodings')}${h(name)}</span></label>
      <small class="muted">${h(t(`enc.${name}`))}</small><span class="grow"></span>
      <button type="button" class="icon-button" data-enc-move="-1" data-value="${name}" ${i === 0 || !chosen.includes(name) ? 'disabled' : ''} title="${h(t('conn.moveUp'))}" aria-label="${h(t('conn.moveUp'))}">${icon('chevronUp')}</button>
      <button type="button" class="icon-button" data-enc-move="1" data-value="${name}" ${i >= chosen.length - 1 || !chosen.includes(name) ? 'disabled' : ''} title="${h(t('conn.moveDown'))}" aria-label="${h(t('conn.moveDown'))}">${icon('caretDown')}</button></div>`).join('')}</div>
    ${field('exportImage', 'opt.jpeg', sw(`data-m="${p('jpeg')}"`, getPath(m, p('jpeg')), 'opt.jpeg'), 'opt.jpeg.hint')}
    ${field('speed', 'opt.autoQuality', sw(`data-m="${p('autoQuality')}"`, getPath(m, p('autoQuality')), 'opt.autoQuality'), 'opt.autoQuality.hint')}
    ${field('quality', 'opt.qualityLevel', stepperHtml({ key: p('quality'), value: getPath(m, p('quality')), min: 0, max: 9, label: t('opt.qualityLevel') }), 'opt.qualityLevel.hint')}
    ${field('compress', 'opt.compress', stepperHtml({ key: p('compress'), value: getPath(m, p('compress')), min: 0, max: 9, label: t('opt.compress') }), 'opt.compress.hint')}`;
}

function securityFields(m, prefix = '') {
  const p = (k) => `${prefix}${k}`;
  return `${field('shieldLock', 'conn.encryption', select(`data-m="${p('encryption')}"`, 'shieldLock', 'conn.encryption', encryptionOptions(), getPath(m, p('encryption'))), 'conn.encryption.hint')}
    <p class="popup-hint muted" data-encryption-hint>${icon('info')}<span>${h(t(`encryption.${getPath(m, p('encryption'))}.hint`))}</span></p>
    ${field('sharing', 'opt.shared', sw(`data-m="${p('shared')}"`, getPath(m, p('shared')), 'opt.shared'), 'opt.shared.hint')}
    ${field('clipboardSync', 'opt.clipboard', sw(`data-m="${p('clipboard')}"`, getPath(m, p('clipboard')), 'opt.clipboard'), 'opt.clipboard.hint')}
    ${field('timer', 'opt.timeout', stepperHtml({ key: p('timeout'), value: getPath(m, p('timeout')), min: 3, max: 120, unit: 's', label: t('opt.timeout') }), 'opt.timeout.hint')}`;
}

function advancedFields(m, prefix = '', { repeater = true } = {}) {
  const p = (k) => `${prefix}${k}`;
  return `${repeater ? `${field('repeater', 'opt.repeater', `<input type="text" data-m="${p('repeater')}" value="${h(getPath(m, p('repeater')))}" placeholder="repeater.example.com:5901" spellcheck="false" aria-label="${h(t('opt.repeater'))}" />`, 'opt.repeater.hint')}
    ${field('tag', 'opt.repeaterId', `<input type="text" data-m="${p('repeaterId')}" value="${h(getPath(m, p('repeaterId')))}" placeholder="ID:1234" spellcheck="false" aria-label="${h(t('opt.repeaterId'))}" />`, 'opt.repeaterId.hint')}` : ''}
    ${field('frameRate', 'opt.continuous', sw(`data-m="${p('continuous')}"`, getPath(m, p('continuous')), 'opt.continuous'), 'opt.continuous.hint')}
    ${field('keyboard', 'opt.rawKeyboard', sw(`data-m="${p('rawKeyboard')}"`, getPath(m, p('rawKeyboard')), 'opt.rawKeyboard'), 'opt.rawKeyboard.hint')}
    ${field('monitors', 'opt.remoteResize', sw(`data-m="${p('remoteResize')}"`, getPath(m, p('remoteResize')), 'opt.remoteResize'), 'opt.remoteResize.hint')}`;
}

/** Wires the encodings list (tick, move up and down) to model[path]. */
function bindEncodings(el, model, redraw) {
  el.addEventListener('click', (event) => {
    const move = event.target.closest('[data-enc-move]');
    if (!move) return;
    const path = move.closest('[data-encodings]').dataset.encodings;
    const list = getPath(model, path);
    const i = list.indexOf(move.dataset.value);
    const j = i + Number(move.dataset.encMove);
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    redraw();
  });
  el.addEventListener('change', (event) => {
    const box = event.target.closest('[data-encoding]');
    if (!box) return;
    const path = box.closest('[data-encodings]').dataset.encodings;
    const name = box.dataset.encoding;
    const list = getPath(model, path).filter((n) => n !== name);
    if (box.checked) list.push(name);
    if (!list.length) { box.checked = true; return; }
    setPath(model, path, list);
    redraw();
  });
}

// ───────────────────────── the connection editor

/**
 * New (`options` to start from) or an address book entry (`entry`). Resolves null or
 * { name, group, notes, favorite, options, view, password, rememberPassword, forgetPassword, save, connect, entry }.
 */
export function connectionPopup(app, { entry = null, options = null } = {}) {
  const base = normalizeOptions({ ...app.state.settings.defaults, ...(entry?.options ?? {}), ...(options ?? {}) });
  const m = {
    name: entry?.name ?? '',
    address: base.host ? formatAddress(base.host, base.port) : '',
    group: entry?.group ?? '',
    notes: entry?.notes ?? '',
    favorite: Boolean(entry?.favorite),
    password: options?.password ?? '',
    remember: entry ? entry.hasPassword : true,
    o: { ...base, password: '' },
    view: normalizeView(entry?.view ?? app.state.settings.view),
  };
  const groups = [...new Set(app.state.book.map((e) => e.group).filter(Boolean))];
  const tabs = ['general', 'display', 'encodings', 'security', 'advanced'];
  const TAB_ICONS = { general: 'monitor', display: 'eye', encodings: 'encodings', security: 'shieldLock', advanced: 'gear' };
  let current = 'general';
  const bodyOf = (which) => {
    if (which === 'general') {
      return `${field('hostName', 'conn.address', `<input type="text" data-m="address" value="${h(m.address)}" placeholder="${h(t(app.desktop ? 'quick.placeholder' : 'quick.placeholderWeb'))}" spellcheck="false" autofocus aria-label="${h(t('conn.address'))}" />`, app.desktop ? 'conn.address.hint' : 'conn.address.hintWeb')}
        ${field('tag', 'conn.name', `<input type="text" data-m="name" value="${h(m.name)}" placeholder="${h(t('conn.name.placeholder'))}" aria-label="${h(t('conn.name'))}" />`)}
        ${field('user', 'conn.username', `<input type="text" data-m="o.username" value="${h(m.o.username)}" placeholder="${h(t('conn.username.placeholder'))}" spellcheck="false" autocomplete="off" aria-label="${h(t('conn.username'))}" />`, 'conn.username.hint')}
        ${field('password', 'conn.password', `<input type="password" data-m="password" value="${h(m.password)}" placeholder="${h(entry?.hasPassword ? t('conn.password.saved') : '')}" autocomplete="new-password" aria-label="${h(t('conn.password'))}" />`)}
        ${field('save', 'conn.remember', sw('data-m="remember"', m.remember, 'conn.remember'), 'conn.remember.hint')}
        ${field('folder', 'conn.group', `<input type="text" data-m="group" list="conn-groups" value="${h(m.group)}" placeholder="${h(t('conn.group.placeholder'))}" aria-label="${h(t('conn.group'))}" /><datalist id="conn-groups">${groups.map((g) => `<option value="${h(g)}"></option>`).join('')}</datalist>`)}
        ${field('star', 'conn.favorite', sw('data-m="favorite"', m.favorite, 'conn.favorite'))}
        ${field('notes', 'conn.notes', `<textarea data-m="notes" rows="3" aria-label="${h(t('conn.notes'))}">${h(m.notes)}</textarea>`)}`;
    }
    if (which === 'display') return displayFields(m, 'o.');
    if (which === 'encodings') return encodingFields(m, 'o.');
    if (which === 'security') return securityFields(m, 'o.');
    return advancedFields(m, 'o.');
  };
  const popup = openPopup({
    kind: 'connection',
    title: t(entry ? 'conn.editTitle' : 'conn.newTitle'),
    glyph: entry ? 'edit' : 'plug',
    width: 720,
    height: 640,
    className: 'prefs conn-popup',
    body: `<div class="tabs" role="tablist">${tabs.map((id) => `<button class="tab ${id === current ? 'active' : ''}" data-tab="${id}" role="tab">${icon(TAB_ICONS[id])}<span>${h(t(`conn.tab.${id}`))}</span></button>`).join('')}</div><div class="pref-body"></div><p class="popup-error" data-error hidden></p>`,
    foot: `<button class="button" data-defaults title="${h(t('conn.defaults.tip'))}">${icon('refresh')}<span>${h(t('conn.defaults'))}</span></button><span class="grow"></span>
      <button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button>
      <button class="button" data-save>${icon('save')}<span>${h(t('conn.save'))}</span></button>
      <button class="button primary" data-ok>${icon('play')}<span>${h(t(entry ? 'conn.saveConnect' : 'conn.connect'))}</span></button>`,
    onMount(el, p) {
      const body = el.querySelector('.pref-body');
      const error = el.querySelector('[data-error]');
      const show = () => {
        const scroll = body.scrollTop;
        body.innerHTML = bodyOf(current);
        body.scrollTop = scroll;
        for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('active', b.dataset.tab === current);
      };
      show();
      bindModel(el, m, (path) => {
        if (path === 'o.encryption') { const hint = el.querySelector('[data-encryption-hint] span'); if (hint) hint.textContent = t(`encryption.${m.o.encryption}.hint`); }
      });
      bindEncodings(el, m, show);
      el.addEventListener('click', (event) => {
        const tab = event.target.closest('[data-tab]');
        if (tab) { current = tab.dataset.tab; show(); }
        if (event.target.closest('[data-defaults]')) {
          const keep = { host: m.o.host, port: m.o.port, username: m.o.username, repeater: m.o.repeater, repeaterId: m.o.repeaterId };
          m.o = { ...normalizeOptions(app.state.settings.defaults), ...keep, password: '' };
          m.view = defaultView();
          show();
        }
      });
      const finish = (connect, save) => {
        error.hidden = true;
        const parsed = parseAddress(m.address);
        if (!parsed) { error.textContent = t(m.address.trim() ? 'error.badAddress' : 'error.noAddress', { address: m.address }); error.hidden = false; current = 'general'; show(); return; }
        const opts = normalizeOptions({ ...m.o, host: parsed.host, port: parsed.port || DEFAULT_PORT });
        const name = m.name.trim() || formatAddress(opts.host, opts.port);
        p.close({
          name, group: m.group.trim(), notes: m.notes, favorite: m.favorite, options: opts, view: m.view, password: m.password,
          rememberPassword: m.remember && Boolean(m.password || entry?.hasPassword), forgetPassword: !m.remember, save, connect, entry,
        });
      };
      el.querySelector('[data-ok]').addEventListener('click', () => finish(true, Boolean(entry)));
      el.querySelector('[data-save]').addEventListener('click', () => finish(false, true));
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches('input')) { event.preventDefault(); finish(true, Boolean(entry)); } });
    },
  });
  return popup.result.then((r) => (r && typeof r === 'object' ? r : null));
}

/** Export with or without the password: true, false, or null (cancelled). */
export function exportChoicePopup(app, entry) {
  const popup = openPopup({
    kind: 'export',
    title: t('book.export'),
    glyph: 'exportFile',
    width: 520,
    body: `<div class="confirm-message">${icon('password', 'icon big')}<p>${h(t('confirm.exportPassword', { name: entry.name }))}</p></div>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button>
      <button class="button" data-choice="no">${icon('exportFile')}<span>${h(t('book.exportWithout'))}</span></button>
      <button class="button primary" data-choice="yes">${icon('password')}<span>${h(t('book.exportWith'))}</span></button>`,
    onMount(el, p) {
      el.addEventListener('click', (event) => { const b = event.target.closest('[data-choice]'); if (b) p.close(b.dataset.choice); });
    },
  });
  return popup.result.then((v) => (v === 'yes' ? true : v === 'no' ? false : null));
}

// ───────────────────────── the server asks

/** The server wants a password (and a user name). Resolves { username, password, remember } or null. */
export function credentialsPopup(app, s, prompt) {
  const needUser = Boolean(prompt.needUser);
  const popup = openPopup({
    kind: `credentials-${prompt.prompt}`,
    title: t('cred.title', { name: s?.title ?? '' }),
    glyph: 'password',
    width: 500,
    body: `<p class="popup-hint">${icon('shieldLock')}<span>${h(t(needUser ? 'cred.hintUser' : 'cred.hint', { name: s?.title ?? '' }))}</span></p>
      ${needUser ? field('user', 'conn.username', `<input type="text" data-user value="${h(s?.options.username ?? '')}" spellcheck="false" autocomplete="username" aria-label="${h(t('conn.username'))}" />`) : ''}
      ${field('password', 'conn.password', `<input type="password" data-pass autocomplete="current-password" aria-label="${h(t('conn.password'))}" />`)}
      ${s?.entry ? field('save', 'conn.remember', sw('data-remember', false, 'conn.remember')) : ''}
      ${s?.info?.encrypted === false || !s?.info ? `<p class="popup-hint muted">${icon('info')}<span>${h(t('cred.note'))}</span></p>` : ''}`,
    foot: footButtons('action.cancel', 'cred.login', 'logOff'),
    onMount(el, p) {
      const user = el.querySelector('[data-user]');
      const pass = el.querySelector('[data-pass]');
      (user && !user.value ? user : pass).focus();
      const submit = () => p.close({ username: user?.value.trim() ?? '', password: pass.value, remember: Boolean(el.querySelector('[data-remember]')?.checked) });
      el.querySelector('[data-ok]').addEventListener('click', submit);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } });
    },
  });
  return popup.result.then((r) => (r && typeof r === 'object' ? r : null));
}

const groupHex = (fp) => String(fp ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase().replace(/(..)(?!$)/g, '$1:');

/** A server identity (TLS certificate or RSA key) seen for the first time, or changed. Resolves true to trust. */
export function identityPopup(app, s, prompt) {
  const check = prompt.check ?? 'new';
  const changed = typeof check === 'object' ? 'changed' in check || 'Changed' in check : /changed/i.test(String(check));
  const before = typeof check === 'object' ? (check.changed?.before ?? check.Changed?.before ?? '') : '';
  const popup = openPopup({
    kind: `identity-${prompt.prompt}`,
    title: t(changed ? 'identity.changedTitle' : 'identity.newTitle'),
    glyph: changed ? 'warning' : 'fingerprint',
    width: 620,
    closable: false,
    body: `<div class="confirm-message">${icon(changed ? 'warning' : 'fingerprint', `icon big ${changed ? 'danger-text' : ''}`)}<div>
      <p><b>${h(t(changed ? 'identity.changed' : 'identity.new', { name: s?.title ?? '' }))}</b></p>
      <p class="muted">${h(t(`identity.kind.${prompt.identity}`, null, prompt.identity))}</p>
      <div class="fingerprint mono" title="SHA-256">${h(groupHex(prompt.fingerprint))}</div>
      ${changed && before ? `<p class="muted">${h(t('identity.before'))}</p><div class="fingerprint mono old">${h(groupHex(before))}</div>` : ''}
      <p class="popup-hint">${icon('info')}<span>${h(t(changed ? 'identity.changedHint' : 'identity.newHint'))}</span></p></div></div>`,
    foot: `<button class="button" data-answer="no">${icon('reject')}<span>${h(t('identity.reject'))}</span></button><span class="grow"></span>
      <button class="button primary ${changed ? 'danger' : ''}" data-answer="yes">${icon('accept')}<span>${h(t(changed ? 'identity.trustAnyway' : 'identity.trust'))}</span></button>`,
    onMount(el, p) {
      el.addEventListener('click', (event) => { const b = event.target.closest('[data-answer]'); if (b) p.close(b.dataset.answer === 'yes'); });
    },
  });
  return popup.result.then((v) => v === true);
}

// ───────────────────────── chat

export function chatPopup(app, s) {
  const existing = findPopup(`chat-${s.id}`);
  if (existing) return existing;
  const popup = openPopup({
    kind: `chat-${s.id}`,
    title: t('chat.title', { name: s.title }),
    glyph: 'chat',
    width: 560,
    height: 520,
    modal: false,
    body: `<div class="chat-view"><div class="chat-log" data-chat-log></div>
      <div class="chat-input"><input type="text" data-chat-text placeholder="${h(t('chat.placeholder'))}" autofocus aria-label="${h(t('chat.placeholder'))}" /><button class="button primary" data-chat-send>${icon('send')}<span>${h(t('chat.send'))}</span></button></div></div>`,
    foot: `<button class="button" data-chat-close-remote>${icon('close')}<span>${h(t('chat.closeRemote'))}</span></button><span class="grow"></span><button class="button" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const log = el.querySelector('[data-chat-log]');
      const draw = () => {
        log.innerHTML = s.chat.map((m) => `<div class="chat-line ${m.incoming ? 'in' : 'out'}"><span class="chat-who">${h(m.incoming ? s.title : t('chat.me'))}</span><span class="chat-text">${h(m.text)}</span><span class="chat-time">${h(new Date(m.at).toLocaleTimeString(getLanguage()))}</span></div>`).join('') || `<div class="row empty">${h(t('chat.empty'))}</div>`;
        log.scrollTop = log.scrollHeight;
      };
      draw();
      const off = app.onChat((change) => { if (change.session === s) draw(); });
      p.result.then(off);
      s.unread = 0;
      const send = () => {
        const input = el.querySelector('[data-chat-text]');
        const text = input.value.trim();
        if (!text || s.status !== 'connected') return;
        app.sendChat(s, text);
        input.value = '';
      };
      el.querySelector('[data-chat-send]').addEventListener('click', send);
      el.querySelector('[data-chat-text]').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); send(); } });
      el.querySelector('[data-chat-close-remote]').addEventListener('click', () => { app.call('vnc_chat_close', { id: s.id }).catch(() => {}); p.close(); });
    },
  });
  return popup;
}

// ───────────────────────── keys and the clipboard

export function sendKeysPopup(app, s) {
  const popup = openPopup({
    kind: 'send-keys',
    title: t('keys.title', { name: s.title }),
    glyph: 'keyboardSend',
    width: 640,
    body: `<div class="section-title">${icon('keyboard')}<span>${h(t('keys.special'))}</span></div>
      <div class="key-grid">${SPECIAL_KEYS.map((k) => `<button class="button key-button" data-keys="${k.id}" title="${h(t(`keys.${k.id}.tip`, null, t(`keys.${k.id}`)))}">${icon(k.glyph)}<span>${h(t(`keys.${k.id}`))}</span></button>`).join('')}</div>
      <div class="section-title">${icon('keyboard')}<span>${h(t('keys.function'))}</span></div>
      <div class="key-grid fkeys">${FUNCTION_KEYS.map((k) => `<button class="button key-button" data-fkey="${k.id}">${h(k.id)}</button>`).join('')}</div>
      <div class="section-title">${icon('keyboard')}<span>${h(t('keys.hold'))}</span></div>
      <div class="key-grid mods">${MODIFIERS.map((mod) => `<button class="button key-button ${s.viewer.sticky.has(mod.keysym) ? 'active' : ''}" data-hold="${mod.keysym}" aria-pressed="${s.viewer.sticky.has(mod.keysym)}">${icon('keyboard')}<span>${h(t(`keys.hold.${mod.id}`))}</span></button>`).join('')}</div>
      <div class="section-title">${icon('edit')}<span>${h(t('keys.custom'))}</span></div>
      ${field('keyboard', 'keys.combo', `<input type="text" data-combo placeholder="Ctrl+Shift+Esc" spellcheck="false" aria-label="${h(t('keys.combo'))}" /><button class="button" data-combo-send>${icon('send')}<span>${h(t('keys.send'))}</span></button>`, 'keys.combo.hint')}
      ${field('textTool', 'keys.typeText', `<input type="text" data-type-text placeholder="${h(t('keys.typeText.placeholder'))}" aria-label="${h(t('keys.typeText'))}" /><button class="button" data-type-send>${icon('send')}<span>${h(t('keys.type'))}</span></button>`, 'keys.typeText.hint')}
      <p class="popup-error" data-error hidden></p>`,
    foot: closeFoot(),
    onMount(el) {
      const error = el.querySelector('[data-error]');
      const send = (keys) => app.call('vnc_send_keys', { id: s.id, keys }).catch((e) => app.notify('error', app.errorText(e)));
      el.addEventListener('click', (event) => {
        const special = event.target.closest('[data-keys]');
        if (special) { send(SPECIAL_KEYS.find((k) => k.id === special.dataset.keys).keys); app.log('info', 'log.keysSent', { keys: t(`keys.${special.dataset.keys}`) }); return; }
        const fkey = event.target.closest('[data-fkey]');
        if (fkey) { send(FUNCTION_KEYS.find((k) => k.id === fkey.dataset.fkey).keys); return; }
        const hold = event.target.closest('[data-hold]');
        if (hold) { const down = s.viewer.toggleSticky(Number(hold.dataset.hold)); hold.classList.toggle('active', down); hold.setAttribute('aria-pressed', String(down)); return; }
        if (event.target.closest('[data-combo-send]')) {
          const input = el.querySelector('[data-combo]');
          const keys = parseCombo(input.value);
          error.hidden = Boolean(keys);
          if (!keys) { error.textContent = t('keys.badCombo', { combo: input.value }); return; }
          send(keys);
          app.log('info', 'log.keysSent', { keys: input.value });
          return;
        }
        if (event.target.closest('[data-type-send]')) {
          const text = el.querySelector('[data-type-text]').value;
          for (const ch of text) {
            const cp = ch.codePointAt(0);
            const keysym = ch === '\n' ? 0xff0d : cp < 0x100 ? cp : 0x01000000 | cp;
            send([keysym]);
          }
        }
      });
    },
  });
  return popup;
}

export function clipboardPopup(app, s) {
  openPopup({
    kind: 'clipboard',
    title: t('clip.title', { name: s.title }),
    glyph: 'clipboardSync',
    width: 600,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('clip.hint'))}</span></p>
      <div class="clip-head"><div class="section-title">${icon('download')}<span>${h(t('clip.fromRemote'))}</span></div><button class="button" data-copy-remote>${icon('copy')}<span>${h(t('clip.copyHere'))}</span></button></div>
      <textarea class="clip-text mono" data-remote rows="5" readonly aria-label="${h(t('clip.fromRemote'))}">${h(s.remoteClip ?? '')}</textarea>
      <div class="clip-head"><div class="section-title">${icon('upload')}<span>${h(t('clip.toRemote'))}</span></div><button class="button" data-paste-local>${icon('paste')}<span>${h(t('clip.pasteHere'))}</span></button></div>
      <textarea class="clip-text mono" data-local rows="5" aria-label="${h(t('clip.toRemote'))}"></textarea>`,
    foot: `<span class="grow"></span>
      <button class="button" data-action="close">${icon('close')}<span>${h(t('action.close'))}</span></button><button class="button primary" data-ok>${icon('send')}<span>${h(t('clip.send'))}</span></button>`,
    onMount(el, p) {
      el.querySelector('[data-copy-remote]').addEventListener('click', () => app.call('clipboard_set', { text: el.querySelector('[data-remote]').value }).then(() => app.notify('success', t('notice.clipCopied'))).catch(() => {}));
      el.querySelector('[data-paste-local]').addEventListener('click', async () => { const text = await app.call('clipboard_get').catch(() => null); if (typeof text === 'string') el.querySelector('[data-local]').value = text; });
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const text = el.querySelector('[data-local]').value;
        if (!text) return;
        app.call('vnc_clipboard', { id: s.id, text }).then(() => { app.notify('success', t('notice.clipSent', { n: [...text].length })); p.close(); }).catch((e) => app.notify('error', app.errorText(e)));
      });
    },
  });
}

// ───────────────────────── file transfer

const joinRemote = (dir, name) => `${dir.replace(/\/+$/, '')}/${name}`;
const parentRemote = (dir) => { const p = dir.replace(/\/+$/, '').split('/').slice(0, -1).join('/'); return p || '/'; };
const dateText = (unix) => (unix ? new Date(unix * 1000).toLocaleString(getLanguage(), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

function fileRows(list, selected) {
  if (!list.length) return `<div class="row empty">${h(t('files.emptyFolder'))}</div>`;
  return list.map((f, i) => `<div class="file-row ${selected.has(i) ? 'selected' : ''}" data-file="${i}" tabindex="0" title="${h(f.name)}">
    <span class="file-name">${icon(f.folder ? 'folder' : 'file')}<span>${h(f.name)}</span></span><span class="file-size">${f.folder ? '' : h(formatBytes(f.size))}</span><span class="file-date">${h(dateText(f.modified))}</span></div>`).join('');
}

const sortFiles = (list) => [...list].sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

export function filesPopup(app, s) {
  const existing = findPopup(`files-${s.id}`);
  if (existing) return existing;
  const desktop = app.desktop;
  const local = { path: '', parent: '', list: [], selected: new Set(), error: '' };
  const remote = { path: '/', list: [], selected: new Set(), error: '', busy: false };
  const canChange = () => Boolean(s.info?.fileChanges);
  const pane = (side) => `<section class="file-pane" data-pane="${side}">
      <div class="file-pane-head">${icon(side === 'local' ? 'monitor' : 'monitorShare')}<b>${h(t(side === 'local' ? 'files.local' : 'files.remote', { name: s.title }))}</b></div>
      <div class="file-tools">
        <button class="icon-button" data-fa="up" title="${h(t('files.up'))}" aria-label="${h(t('files.up'))}">${icon('chevronUp')}</button>
        <button class="icon-button" data-fa="refresh" title="${h(t('files.refresh'))}" aria-label="${h(t('files.refresh'))}">${icon('refresh')}</button>
        <span class="search-box compact file-path">${icon('folder')}<input type="text" data-path spellcheck="false" aria-label="${h(t('files.path'))}" /></span>
        ${side === 'remote' ? `<button class="icon-button" data-fa="mkdir" title="${h(t('files.newFolder'))}" aria-label="${h(t('files.newFolder'))}">${icon('newFolder')}</button>
        <button class="icon-button" data-fa="rename" title="${h(t('files.rename'))}" aria-label="${h(t('files.rename'))}">${icon('rename')}</button>
        <button class="icon-button danger" data-fa="delete" title="${h(t('files.delete'))}" aria-label="${h(t('files.delete'))}">${icon('trash')}</button>` : ''}
      </div>
      <div class="file-head"><span>${h(t('files.name'))}</span><span>${h(t('files.size'))}</span><span>${h(t('files.modified'))}</span></div>
      <div class="file-list" data-list></div>
      <div class="file-status muted" data-status></div>
    </section>`;
  const popup = openPopup({
    kind: `files-${s.id}`,
    title: t('files.title', { name: s.title }),
    glyph: 'fileTransfer',
    width: desktop ? 1040 : 640,
    height: 640,
    modal: false,
    className: 'files-popup',
    body: `<div class="file-panes ${desktop ? '' : 'single'}">
        ${desktop ? pane('local') : ''}
        <div class="file-middle">
          <button class="button" data-fa="upload" title="${h(t('files.upload'))}">${icon('upload')}<span>${h(t('files.upload'))}</span></button>
          ${desktop ? `<button class="button" data-fa="upload-folder" title="${h(t('files.uploadFolder'))}">${icon('folderOpen')}<span>${h(t('files.uploadFolder'))}</span></button>` : ''}
          <button class="button" data-fa="download" title="${h(t('files.download'))}">${icon('download')}<span>${h(t('files.download'))}</span></button>
        </div>
        ${pane('remote')}
      </div>
      <input type="file" data-web-files multiple hidden />`,
    foot: `<span class="muted" data-foot>${h(t(desktop ? 'files.hint' : 'files.hintWeb'))}</span><span class="grow"></span><button class="button" data-transfers>${icon('fileTransfer')}<span>${h(t('files.showTransfers'))}</span></button><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const paneEl = (side) => el.querySelector(`[data-pane="${side}"]`);
      const draw = (side) => {
        const st = side === 'local' ? local : remote;
        const box = paneEl(side);
        if (!box) return;
        box.querySelector('[data-path]').value = side === 'local' ? local.path || t('files.computer') : remote.path;
        box.querySelector('[data-list]').innerHTML = st.error ? `<div class="row empty error">${icon('error')}<span>${h(st.error)}</span></div>` : fileRows(st.list, st.selected);
        const files = st.list.filter((f) => !f.folder);
        box.querySelector('[data-status]').textContent = t('files.count', { folders: st.list.length - files.length, files: files.length, size: formatBytes(files.reduce((a, f) => a + f.size, 0)) });
        if (side === 'remote') for (const b of box.querySelectorAll('[data-fa="mkdir"], [data-fa="rename"], [data-fa="delete"]')) b.disabled = !canChange() || (b.dataset.fa !== 'mkdir' && !remote.selected.size);
        el.querySelector('[data-fa="download"]').disabled = !remote.selected.size || (desktop && !local.path);
        el.querySelector('[data-fa="upload"]').disabled = desktop ? (!local.selected.size || !local.path) && false : false;
      };
      const loadLocal = async (path = local.path) => {
        try {
          const r = await app.call('local_list', { path });
          local.path = r.path; local.parent = r.parent ?? ''; local.list = r.entries; local.error = '';
        } catch (e) { local.error = app.errorText(e); }
        local.selected.clear();
        draw('local');
      };
      const loadRemote = async (path = remote.path) => {
        try {
          const list = await app.call('files_list', { id: s.id, path });
          remote.path = path; remote.list = sortFiles(list); remote.error = '';
        } catch (e) { remote.error = t('files.listFailed', { error: app.errorText(e) }); }
        remote.selected.clear();
        draw('remote');
      };
      if (desktop) loadLocal('');
      loadRemote('/');
      const select = (side, i, event) => {
        const st = side === 'local' ? local : remote;
        if (event.ctrlKey || event.metaKey) { if (st.selected.has(i)) st.selected.delete(i); else st.selected.add(i); }
        else if (event.shiftKey && st.selected.size) { const from = Math.min(...st.selected); for (let k = Math.min(from, i); k <= Math.max(from, i); k += 1) st.selected.add(k); }
        else { st.selected.clear(); st.selected.add(i); }
        draw(side);
      };
      const open = (side, i) => {
        const st = side === 'local' ? local : remote;
        const f = st.list[i];
        if (!f) return;
        if (f.folder) { if (side === 'local') loadLocal(f.path); else loadRemote(joinRemote(remote.path, f.name)); }
        else if (side === 'remote') download();
        else upload();
      };
      const download = async () => {
        const items = [...remote.selected].map((i) => remote.list[i]).filter(Boolean);
        for (const f of items) {
          try {
            const id = await app.call('files_download', { id: s.id, remote: joinRemote(remote.path, f.name), name: f.name, folder: f.folder, size: f.size, local: desktop ? local.path : null });
            if (id == null) break;
          } catch (e) { app.notify('error', t('files.failed', { name: f.name, error: app.errorText(e) })); }
        }
      };
      const upload = async (folders = false) => {
        if (!desktop) { el.querySelector('[data-web-files]').click(); return; }
        const picked = local.selected.size && !folders ? [...local.selected].map((i) => local.list[i]).filter(Boolean).map((f) => f.path) : null;
        try { await app.call('files_upload', { id: s.id, remote: remote.path, paths: picked, folders }); } catch (e) { app.notify('error', app.errorText(e)); }
      };
      el.querySelector('[data-web-files]').addEventListener('change', async (event) => {
        const files = [...event.target.files];
        event.target.value = '';
        if (files.length) await app.call('files_upload', { id: s.id, remote: remote.path, files }).catch((e) => app.notify('error', app.errorText(e)));
      });
      // A finished upload into the folder shown: list it again.
      const off = app.onChat((change) => { if (change.transfer?.session === s.id && change.transfer.finished && change.transfer.upload) loadRemote(); else if (change.transfer?.session === s.id && change.transfer.finished && desktop && local.path) loadLocal(); });
      p.result.then(off);
      el.addEventListener('click', async (event) => {
        const row = event.target.closest('[data-file]');
        if (row) { select(row.closest('[data-pane]').dataset.pane, Number(row.dataset.file), event); return; }
        if (event.target.closest('[data-transfers]')) { app.updateSettings({ bottomTab: 'transfers', showBottomPanel: true }); return; }
        const b = event.target.closest('[data-fa]');
        if (!b || b.disabled) return;
        const side = b.closest('[data-pane]')?.dataset.pane;
        const act = b.dataset.fa;
        if (act === 'up') { if (side === 'local') loadLocal(local.parent); else loadRemote(parentRemote(remote.path)); }
        else if (act === 'refresh') { if (side === 'local') loadLocal(); else loadRemote(); }
        else if (act === 'download') download();
        else if (act === 'upload') upload(false);
        else if (act === 'upload-folder') upload(true);
        else if (act === 'mkdir') {
          const name = await namePopup(t('files.newFolder'), t('files.folderName'), '');
          if (!name) return;
          await app.call('files_action', { id: s.id, action: 'mkdir', path: joinRemote(remote.path, name) }).catch((e) => app.notify('error', t('files.failed', { name, error: app.errorText(e) })));
          loadRemote();
        } else if (act === 'rename') {
          const f = remote.list[[...remote.selected][0]];
          if (!f) return;
          const name = await namePopup(t('files.rename'), t('files.newName'), f.name);
          if (!name || name === f.name) return;
          await app.call('files_action', { id: s.id, action: 'rename', path: joinRemote(remote.path, f.name), to: joinRemote(remote.path, name) }).catch((e) => app.notify('error', t('files.failed', { name: f.name, error: app.errorText(e) })));
          loadRemote();
        } else if (act === 'delete') {
          const items = [...remote.selected].map((i) => remote.list[i]).filter(Boolean);
          if (!items.length) return;
          const ok = await import('./ui/popups.js').then((m) => m.confirmPopup({ title: t('files.delete'), message: t('files.confirmDelete', { n: items.length, name: items[0].name }), ok: t('files.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' }));
          if (!ok) return;
          for (const f of items) await app.call('files_action', { id: s.id, action: 'delete', path: joinRemote(remote.path, f.name) }).catch((e) => app.notify('error', t('files.failed', { name: f.name, error: app.errorText(e) })));
          loadRemote();
        }
      });
      el.addEventListener('dblclick', (event) => {
        const row = event.target.closest('[data-file]');
        if (row) open(row.closest('[data-pane]').dataset.pane, Number(row.dataset.file));
      });
      el.addEventListener('keydown', (event) => {
        if (event.target.matches('[data-path]') && event.key === 'Enter') {
          const side = event.target.closest('[data-pane]').dataset.pane;
          if (side === 'local') loadLocal(event.target.value.trim()); else loadRemote(event.target.value.trim() || '/');
          return;
        }
        const row = event.target.closest('[data-file]');
        if (row && event.key === 'Enter') open(row.closest('[data-pane]').dataset.pane, Number(row.dataset.file));
        if (row && event.key === 'Backspace') { const side = row.closest('[data-pane]').dataset.pane; if (side === 'local') loadLocal(local.parent); else loadRemote(parentRemote(remote.path)); }
      });
    },
  });
  return popup;
}

/** A one-field popup: resolves the text, or null. */
export function namePopup(title, labelText, value) {
  const popup = openPopup({
    kind: 'name',
    title,
    glyph: 'edit',
    width: 460,
    body: `<div class="row"><span class="row-label">${icon('edit')}<span>${h(labelText)}</span></span><span class="row-control"><input type="text" data-name value="${h(value)}" spellcheck="false" autofocus aria-label="${h(labelText)}" /></span></div>`,
    foot: footButtons('action.cancel', 'action.ok'),
    onMount(el, p) {
      const input = el.querySelector('[data-name]');
      input.select();
      const done = () => { const v = input.value.trim(); if (v && !/[\\/]/.test(v)) p.close(v); };
      el.querySelector('[data-ok]').addEventListener('click', done);
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); done(); } });
    },
  });
  return popup.result.then((v) => (typeof v === 'string' ? v : null));
}

// ───────────────────────── a session's options and details

export function sessionOptionsPopup(app, s) {
  const m = { o: clone(s.options), view: clone(s.view) };
  const tabs = ['display', 'encodings', 'security', 'advanced'];
  const TAB_ICONS = { display: 'eye', encodings: 'encodings', security: 'shieldLock', advanced: 'gear' };
  let current = 'display';
  const bodyOf = (which) => {
    if (which === 'display') return displayFields(m, 'o.');
    if (which === 'encodings') return encodingFields(m, 'o.');
    if (which === 'security') return `<p class="popup-hint">${icon('info')}<span>${h(t('sessionOpt.nextTime'))}</span></p>${securityFields(m, 'o.')}`;
    return `<p class="popup-hint">${icon('info')}<span>${h(t('sessionOpt.advancedHint'))}</span></p>${advancedFields(m, 'o.', { repeater: false })}`;
  };
  openPopup({
    kind: 'session-options',
    title: t('sessionOpt.title', { name: s.title }),
    glyph: 'sessionOptions',
    width: 680,
    height: 600,
    className: 'prefs',
    body: `<div class="tabs" role="tablist">${tabs.map((id) => `<button class="tab ${id === current ? 'active' : ''}" data-tab="${id}" role="tab">${icon(TAB_ICONS[id])}<span>${h(t(`conn.tab.${id}`))}</span></button>`).join('')}</div><div class="pref-body"></div>`,
    foot: footButtons('action.cancel', 'action.apply', 'check'),
    onMount(el, p) {
      const body = el.querySelector('.pref-body');
      const show = () => { body.innerHTML = bodyOf(current); for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('active', b.dataset.tab === current); };
      show();
      bindModel(el, m);
      bindEncodings(el, m, show);
      el.addEventListener('click', (event) => { const tab = event.target.closest('[data-tab]'); if (tab) { current = tab.dataset.tab; show(); } });
      el.querySelector('[data-ok]').addEventListener('click', async () => {
        app.setView(s, m.view);
        await app.setOptions(s, m.o);
        p.close(true);
      });
    },
  });
}

export async function sessionInfoPopup(app, s) {
  const info = await app.call('vnc_info', { id: s.id }).catch(() => s.info ?? {});
  const st = info.stats ?? {};
  const counts = Object.entries(st.counts ?? {}).sort((a, b) => b[1] - a[1]);
  const row = (glyph, key, value, mono = false) => `<dt>${icon(glyph)}<span>${h(t(key))}</span></dt><dd class="${mono ? 'mono' : ''}" title="${h(String(value))}">${h(String(value))}</dd>`;
  openPopup({
    kind: 'session-info',
    title: t('info.title', { name: s.title }),
    glyph: 'info',
    width: 640,
    height: 620,
    body: `<div class="about-section">${icon('monitor')}<span>${h(t('info.connection'))}</span></div>
      <dl class="about-table">
        ${row('hostName', 'details.address', info.host ? formatAddress(info.host, info.port) : s.title, true)}
        ${row('tag', 'details.name', info.name || '—')}
        ${row('encodings', 'details.protocol', info.protocol ? `RFB ${info.protocol}` : '—')}
        ${row('shieldLock', 'details.security', `${info.security || '—'}${info.encrypted ? ` · ${t('details.encrypted')}` : ''}`)}
        ${row('reverseConnect', 'info.direction', t(info.reverse || s.reverse ? 'info.reverse' : 'info.forward'))}
        ${row('clock', 'details.time', info.connectedAt ? new Date(info.connectedAt).toLocaleString(getLanguage()) : '—')}
      </dl>
      <div class="about-section">${icon('monitors')}<span>${h(t('info.screen'))}</span></div>
      <dl class="about-table">
        ${row('monitor', 'details.size', info.width ? `${info.width}×${info.height}` : '—')}
        ${row('palette', 'info.serverFormat', info.serverFormat || '—', true)}
        ${row('palette', 'info.format', info.format || '—', true)}
        ${row('monitors', 'info.screens', (info.screens ?? []).length ? info.screens.map((sc) => `${sc.width}×${sc.height}+${sc.x}+${sc.y}`).join(', ') : '—', true)}
      </dl>
      <div class="about-section">${icon('stats')}<span>${h(t('info.traffic'))}</span></div>
      <dl class="about-table">
        ${row('download', 'details.in', formatBytes(st.bytesIn ?? 0))}
        ${row('upload', 'details.out', formatBytes(st.bytesOut ?? 0))}
        ${row('frameRate', 'details.fps', (st.fps ?? 0).toFixed(1))}
        ${row('stats', 'info.updates', `${st.updates ?? 0} · ${t('info.rects', { n: st.rects ?? 0 })}`)}
        ${row('timer', 'info.decode', `${st.decodeMs ?? 0} ms`)}
        ${counts.length ? row('encodings', 'info.byEncoding', counts.map(([k, v]) => `${k} ${v}`).join(' · ')) : ''}
      </dl>
      <div class="about-section">${icon('shield')}<span>${h(t('details.features'))}</span></div>
      <div class="chips">${['files', 'fileChanges', 'chat', 'extClipboard', 'qemuKeys', 'extDesktopSize', 'continuous', 'fence'].map((k) => `<span class="chip ${info[k] ? 'on' : 'off'}" title="${h(t(`feature.${k}.tip`))}">${h(t(`feature.${k}`))}</span>`).join('')}</div>`,
    foot: `<button class="button" data-copy>${icon('copy')}<span>${h(t('info.copy'))}</span></button>${closeFoot()}`,
    onMount(el) {
      el.querySelector('[data-copy]').addEventListener('click', () => navigator.clipboard?.writeText(JSON.stringify({ ...info, options: undefined }, null, 2)).then(() => app.notify('success', t('notice.infoCopied'))).catch(() => {}));
    },
  });
}

// ───────────────────────── listening mode and known servers

export function listenPopup(app) {
  const m = { port: app.state.settings.listenPort, viewOnly: false, atStart: app.state.settings.listenAtStart };
  openPopup({
    kind: 'listen',
    title: t('listen.title'),
    glyph: 'reverseConnect',
    width: 560,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('listen.hint'))}</span></p>
      ${field('port', 'listen.port', stepperHtml({ key: 'port', value: m.port, min: 1, max: 65535, label: t('listen.port') }), 'listen.port.hint')}
      ${field('viewOnly', 'opt.viewOnly', sw('data-m="viewOnly"', m.viewOnly, 'opt.viewOnly'))}
      ${field('startup', 'listen.atStart', sw('data-m="atStart"', m.atStart, 'listen.atStart'), 'listen.atStart.hint')}
      <p class="popup-hint muted">${icon('warning')}<span>${h(t('listen.firewall'))}</span></p>`,
    foot: footButtons('action.cancel', 'listen.startShort', 'reverseConnect'),
    onMount(el, p) {
      bindModel(el, m);
      el.querySelector('[data-ok]').addEventListener('click', async () => {
        app.updateSettings({ listenPort: m.port || DEFAULT_LISTEN_PORT, listenAtStart: m.atStart, defaults: { ...app.state.settings.defaults, viewOnly: m.viewOnly } });
        p.close(true);
        await app.listen.start();
      });
    },
  });
}

export async function knownServersPopup(app) {
  let list = await app.call('known_list').catch(() => []);
  const draw = (el) => {
    el.querySelector('[data-known]').innerHTML = list.length ? list.map((k) => `<div class="list-row known-row"><span class="known-key mono" title="${h(k.key)}">${icon(k.kind === 'tls' ? 'certificate' : 'fingerprint')}${h(k.key.split('#')[0])}</span>
        <span class="badge info">${h(t(`identity.kind.${k.kind}`, null, k.kind))}</span><span class="mono muted known-fp" title="${h(groupHex(k.fingerprint))}">${h(groupHex(k.fingerprint).slice(0, 23))}…</span>
        <span class="muted">${h(k.lastSeen ? new Date(k.lastSeen).toLocaleDateString(getLanguage()) : '')}</span>
        <button class="icon-button danger" data-forget="${h(k.key)}" title="${h(t('known.forget'))}" aria-label="${h(t('known.forget'))}">${icon('trash')}</button></div>`).join('')
      : `<div class="row empty">${h(t('known.empty'))}</div>`;
  };
  openPopup({
    kind: 'known',
    title: t('known.title'),
    glyph: 'fingerprint',
    width: 720,
    height: 520,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('known.hint'))}</span></p><div class="list-table" data-known></div>`,
    foot: closeFoot(),
    onMount(el) {
      draw(el);
      el.addEventListener('click', async (event) => {
        const b = event.target.closest('[data-forget]');
        if (!b) return;
        await app.call('known_forget', { key: b.dataset.forget }).catch(() => {});
        list = await app.call('known_list').catch(() => []);
        draw(el);
      });
    },
  });
}

// ───────────────────────── preferences (this window)

/**
 * 설정: the tabs, their fields and their wiring, for the popup (browser) and for the window of its own
 * (desktop, ui/prefswin.js). `ctx`: settings() the current settings, update(patch), reset(), redraw(tab)
 * (after the language changed or a reset).
 */
export function preferencesView(ctx, tab = 'general') {
  const s = ctx.settings;
  const L = getLanguage();
  const themeRows = (list) => list.map((th) => `<button class="theme-row ${s().theme === th.id ? 'active' : ''}" data-theme="${th.id}" title="${h(themeName(th.id, L))}"><span class="theme-swatch">${th.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span><span class="theme-name">${h(themeName(th.id, L))}</span>${s().theme === th.id ? icon('check', 'icon check') : ''}</button>`).join('');
  const tabs = ['general', 'sessions', 'defaults', 'appearance', 'start', 'effects'];
  const TAB_ICONS = { general: 'gear', sessions: 'monitor', defaults: 'plug', appearance: 'palette', start: 'home', effects: 'sparkles' };
  const defaults = { d: clone(s().defaults), view: clone(s().view) };
  const bodyOf = (which) => {
    if (which === 'general') {
      return `${field('globe', 'pref.language', `<div class="segmented" role="radiogroup">${['ko', 'en'].map((lang) => `<button class="segment ${s().language === lang ? 'active' : ''}" data-language="${lang}">${languageFlag(lang)}<span>${lang === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</div>`)}
        ${field('font', 'pref.fontSize', stepperHtml({ key: 'fontSize', value: s().fontSize, min: FONT_SIZE.min, max: FONT_SIZE.max, unit: 'px', label: t('pref.fontSize') }))}
        ${field('disconnect', 'pref.confirmClose', sw('data-pref="confirmClose"', s().confirmClose, 'pref.confirmClose'))}
        ${field('clock', 'pref.statusClock', sw('data-pref="statusClock"', s().statusClock, 'pref.statusClock'))}`;
    }
    if (which === 'sessions') {
      return `${field('serverRestart', 'pref.reconnect', `<select data-pref-select="reconnectSeconds" data-icon="serverRestart" aria-label="${h(t('pref.reconnect'))}">${RECONNECT_SECONDS.map((n) => `<option value="${n}"${optIcon(secondsIcon(n))} ${s().reconnectSeconds === n ? 'selected' : ''}>${h(n ? t('pref.afterSeconds', { n }) : t('pref.off'))}</option>`).join('')}</select>`, 'pref.reconnect.hint')}
        ${field('clipboardSync', 'pref.autoClipboard', sw('data-pref="autoClipboard"', s().autoClipboard, 'pref.autoClipboard'), 'pref.autoClipboard.hint')}
        ${field('keyboard', 'pref.grabKeys', sw('data-pref="grabKeys"', s().grabKeys, 'pref.grabKeys'), 'pref.grabKeys.hint')}
        ${field('fullscreen', 'pref.fullscreenBar', sw('data-pref="fullscreenBar"', s().fullscreenBar, 'pref.fullscreenBar'), 'pref.fullscreenBar.hint')}
        <div class="section-title">${icon('eye')}<span>${h(t('pref.viewDefaults'))}</span></div>
        ${field('fitPage', 'conn.scale', select('data-m="view.scale"', 'fitPage', 'conn.scale', scaleOptions(), defaults.view.scale))}
        ${field('zoomMenu', 'conn.zoom', select('data-m="view.zoom" data-kind="number"', 'zoomMenu', 'conn.zoom', zoomOptions(), defaults.view.zoom))}
        ${field('quality', 'view.smooth', sw('data-m="view.smooth"', defaults.view.smooth, 'view.smooth'))}
        ${field('cursor', 'conn.localCursor', select('data-m="view.localCursor"', 'cursor', 'conn.localCursor', cursorOptions(), defaults.view.localCursor))}
        ${field('mouse', 'view.swapButtons', sw('data-m="view.swapButtons"', defaults.view.swapButtons, 'view.swapButtons'), 'view.swapButtons.hint')}
        ${field('pointer', 'view.emulate3', sw('data-m="view.emulate3"', defaults.view.emulate3, 'view.emulate3'), 'view.emulate3.hint')}`;
    }
    if (which === 'defaults') {
      return `<p class="popup-hint">${icon('info')}<span>${h(t('pref.defaults.hint'))}</span></p>
        ${field('fillColor', 'opt.color', select('data-m="d.color"', 'fillColor', 'opt.color', colorOptions(), defaults.d.color))}
        ${field('exportImage', 'opt.jpeg', sw('data-m="d.jpeg"', defaults.d.jpeg, 'opt.jpeg'))}
        ${field('bandwidth', 'opt.autoQuality', sw('data-m="d.autoQuality"', defaults.d.autoQuality, 'opt.autoQuality'), 'opt.autoQuality.hint')}
        ${field('imageFormat', 'opt.qualityLevel', stepperHtml({ key: 'd.quality', value: defaults.d.quality, min: 0, max: 9, label: t('opt.qualityLevel') }))}
        ${field('compress', 'opt.compress', stepperHtml({ key: 'd.compress', value: defaults.d.compress, min: 0, max: 9, label: t('opt.compress') }))}
        ${field('hand', 'opt.cursorShape', sw('data-m="d.cursorShape"', defaults.d.cursorShape, 'opt.cursorShape'))}
        ${field('shieldLock', 'conn.encryption', select('data-m="d.encryption"', 'shieldLock', 'conn.encryption', encryptionOptions(), defaults.d.encryption))}
        ${field('sharing', 'opt.shared', sw('data-m="d.shared"', defaults.d.shared, 'opt.shared'))}
        ${field('viewOnly', 'opt.viewOnly', sw('data-m="d.viewOnly"', defaults.d.viewOnly, 'opt.viewOnly'))}
        ${field('copy', 'opt.clipboard', sw('data-m="d.clipboard"', defaults.d.clipboard, 'opt.clipboard'))}
        ${field('frameRate', 'opt.continuous', sw('data-m="d.continuous"', defaults.d.continuous, 'opt.continuous'))}
        ${field('keyboardSend', 'opt.rawKeyboard', sw('data-m="d.rawKeyboard"', defaults.d.rawKeyboard, 'opt.rawKeyboard'))}
        ${field('monitors', 'opt.remoteResize', sw('data-m="d.remoteResize"', defaults.d.remoteResize, 'opt.remoteResize'))}
        ${field('timer', 'opt.timeout', stepperHtml({ key: 'd.timeout', value: defaults.d.timeout, min: 3, max: 120, unit: 's', label: t('opt.timeout') }))}`;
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
    body: `<div class="tabs" role="tablist">${tabs.map((id) => `<button class="tab ${id === current ? 'active' : ''}" data-tab="${id}" role="tab">${icon(TAB_ICONS[id])}<span>${h(t(`pref.tab.${id}`))}</span></button>`).join('')}</div><div class="pref-body prefs-grid"></div>`,
    foot: `<button class="button" data-reset>${icon('refresh')}<span>${h(t('pref.reset'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    bind(el) {
      const body = el.querySelector('.pref-body');
      const show = () => {
        body.innerHTML = bodyOf(current);
        for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('active', b.dataset.tab === current);
      };
      show();
      // Defaults and the view for new screens: stored as they change.
      bindModel(el, defaults, () => ctx.update({ defaults: normalizeOptions(defaults.d), view: normalizeView(defaults.view) }));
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
        const pref = event.target.closest('[data-pref]');
        if (pref) { ctx.update({ [pref.dataset.pref]: pref.checked }); return; }
        const sel = event.target.closest('[data-pref-select]');
        if (sel) {
          const key = sel.dataset.prefSelect;
          if (key === 'animation') ctx.update(sel.value === 'none' ? { backgroundKind: 'none' } : { backgroundKind: 'animated', animation: sel.value });
          else ctx.update({ [key]: /^\d+$/.test(sel.value) ? Number(sel.value) : sel.value });
        }
      });
      bindSteppers(el, (key, value) => { if (!key.includes('.')) ctx.update({ [key]: value }); });
    },
  };
}

/** 설정: a window of its own on the desktop (ui/prefswin.js), this popup in the browser. */
export async function preferencesPopup(app, tab = 'general') {
  if (await openWindow('preferences', { tab, ask: Date.now() }, { title: t('pref.title') }).catch(() => false)) return;
  let popup = null;
  const view = preferencesView({
    settings: () => app.state.settings,
    update: (patch) => app.updateSettings(patch),
    reset: () => app.resetSettings(),
    redraw: (next) => { popup?.close(); preferencesPopup(app, next); },
  }, tab);
  popup = openPopup({ kind: 'preferences', title: view.title, glyph: 'gear', width: 760, height: 660, className: 'prefs', body: view.body, foot: view.foot, onMount: (el) => view.bind(el) });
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

// ───────────────────────── documents (user's guide, tutorial) and shortcuts

export async function docPopup(app, which) {
  const kind = which === 'Tutorial' ? 'tutorial' : 'guide';
  await openWindow(kind, {}, { title: t(`doc.${which}`) });
}

function shortcutsContent(list) {
  return {
    title: t('shortcuts.title'),
    glyph: 'keyboard',
    width: 600,
    height: Math.min(720, innerHeight - 40),
    body: `<dl class="about-table shortcuts">${list.map(([key, labelKey, glyph]) => `<dt>${icon(glyph)}<span>${h(t(labelKey))}</span></dt><dd><kbd>${h(key)}</kbd></dd>`).join('')}</dl>`,
    foot: closeFoot(),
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
