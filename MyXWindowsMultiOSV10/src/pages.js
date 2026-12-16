// The main pages: Dashboard, Programs and "Connect a program" (live), then the server's settings in
// groups. A settings page is a list of cards, each a list of rows (label | control) made from a field
// list; editing changes the draft, which Apply sends to the server (Ctrl+S) and Revert throws away.
import { t } from './i18n.js';
import { icon } from './icons.js';
import { stepperHtml } from './stepper.js';
import { desktopsHtml } from './desktops.js';
import { appsHtml, basicsHtml, systemsHtml } from './reach.js';
import { escapeHtml } from './ui/dom.js';

export const PAGES = [
  { id: 'dashboard', glyph: 'dashboard', group: 'overview', key: '1' },
  { id: 'apps', glyph: 'launcher', group: 'overview', key: '2' },
  { id: 'systems', glyph: 'systems', group: 'overview', key: '3' },
  { id: 'desktops', glyph: 'desktops', group: 'overview', key: '4' },
  { id: 'programs', glyph: 'programs', group: 'overview', key: '5' },
  { id: 'connect', glyph: 'connect', group: 'overview', key: '6' },
  { id: 'display', glyph: 'displayNumber', group: 'settings', key: '7' },
  { id: 'access', glyph: 'accessRule', group: 'settings', key: '8' },
  { id: 'windows', glyph: 'windowsPage', group: 'settings', key: '9' },
  { id: 'startup', glyph: 'startup', group: 'settings', key: '0' },
];
export const pageById = (id) => PAGES.find((p) => p.id === id) ?? PAGES[0];
export const isSettingsPage = (id) => pageById(id).group === 'settings';

/** The settings each page shows ("defaults for this page" puts these back). */
export const PAGE_KEYS = {
  display: ['display', 'nextFree', 'remote', 'web', 'webPort', 'webEveryone', 'webPassword'],
  access: ['accessControl', 'allow', 'cookieOn'],
  windows: ['activate', 'clipboard', 'clipboardSelected', 'ime', 'themed', 'logErrors'],
  startup: ['startListening'],
};

// ───────────────────────── values in the draft (dotted paths: "allow.0.note")

export function getPath(object, path) {
  return path.split('.').reduce((value, key) => (value == null ? undefined : value[key]), object);
}

export function setPath(object, path, value) {
  const keys = path.split('.');
  let target = object;
  for (const key of keys.slice(0, -1)) target = target[key] ??= {};
  target[keys[keys.length - 1]] = value;
}

// ───────────────────────── fields

const h = escapeHtml;
const label = (key) => t(`cfg.${key}`);
const hint = (key) => t(`cfg.${key}.hint`, null, '');

function row(key, glyph, control, { disabled = false } = {}) {
  return `<div class="row ${disabled ? 'disabled-row' : ''}" data-row="${h(key)}" title="${h(hint(key))}">
    <span class="row-label">${icon(glyph)}<span>${h(label(key))}</span></span>
    <span class="row-control">${control}</span>
  </div>`;
}

const F = {
  sw: (key, glyph, opts = {}) => ({ type: 'switch', key, glyph, ...opts }),
  num: (key, glyph, min, max, opts = {}) => ({ type: 'number', key, glyph, min, max, ...opts }),
  custom: (html) => ({ type: 'custom', html }),
  note: (key, glyph = 'info') => ({ type: 'note', key, glyph }),
};

const toggle = (attrs, key, on, disabled = false) => `<label class="switch-wrap" title="${h(label(key))}"><input type="checkbox" ${attrs} ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''} aria-label="${h(label(key))}" /><span class="switch"></span></label>`;

function fieldHtml(field, cfg) {
  const value = field.key ? getPath(cfg, field.key) : undefined;
  const disabled = field.when ? !field.when(cfg) : false;
  switch (field.type) {
    case 'switch':
      return row(field.key, field.glyph, toggle(`data-field="${field.key}" data-kind="bool"`, field.key, value, disabled), { disabled });
    case 'number':
      return row(field.key, field.glyph, `${stepperHtml({ key: field.key, value: value ?? 0, min: field.min, max: field.max, label: label(field.key), disabled })}${field.after ? `<span class="muted unit">${h(field.after(cfg))}</span>` : ''}`, { disabled });
    case 'custom':
      return field.html(cfg);
    default:
      return `<p class="page-note">${icon(field.glyph)}<span>${h(t(field.key))}</span></p>`;
  }
}

function card(id, glyph, fields, cfg, { extra = '', wide = false } = {}) {
  return `<section class="page-card ${wide ? 'wide' : ''}" data-card="${id}">
    <h3>${icon(glyph)}<span>${h(t(`card.${id}`))}</span><span class="grow"></span>${extra}</h3>
    ${fields.map((f) => fieldHtml(f, cfg)).join('')}
  </section>`;
}

// ───────────────────────── the settings pages

function settingsCards(app, id, cfg) {
  const s = app.state.status ?? {};
  switch (id) {
    case 'display':
      return [
        card('display', 'displayNumber', [
          F.num('display', 'displayNumber', 0, 99, { after: (c) => t('unit.port', { n: 6000 + c.display }) }),
          F.sw('nextFree', 'stepForward'),
          F.note('note.display'),
        ], cfg),
        card('network', 'network', [
          F.sw('remote', 'web'),
          F.note(cfg.remote ? 'note.remoteOn' : 'note.remoteOff', cfg.remote ? 'warning' : 'shield'),
        ], cfg),
        // Whoever came in through a browser does not change how browsers come in.
        ...(app.desktop ? [card('web', 'web', [
          F.sw('web', 'serverStart'),
          F.num('webPort', 'port', 1024, 65535, { when: (c) => c.web }),
          F.sw('webEveryone', 'users', { when: (c) => c.web }),
          F.custom(webPasswordHtml),
          F.custom(() => webAddressHtml(app)),
          F.note(cfg.webEveryone ? 'note.webEveryone' : 'note.web', cfg.webEveryone ? 'warning' : 'info'),
        ], cfg, { wide: true })] : []),
      ];
    case 'access':
      return [
        card('allow', 'accessRule', [
          F.sw('accessControl', 'shieldLock'),
          ...(cfg.accessControl ? [] : [F.note('note.noAccess', 'warning')]),
          F.note(cfg.cookieOn ? 'note.allowKey' : 'note.allow'),
          F.custom(allowHtml),
        ], cfg, { wide: true, extra: `<button class="button small" data-page-action="add-allow">${icon('plus')}<span>${h(t('action.addAddress'))}</span></button>` }),
        card('key', 'key', [
          F.sw('cookieOn', 'key'),
          F.note('note.key'),
          ...(cfg.cookieOn ? [F.custom((c) => keyHtml(c))] : []),
        ], cfg, { wide: true }),
      ];
    case 'windows':
      return [
        card('windows', 'windowsPage', [F.sw('activate', 'bringFront'), F.note('note.windows')], cfg),
        card('themed', 'design', [F.sw('themed', 'palette'), F.note('note.themed')], cfg),
        card('clipboard', 'copy', [
          F.sw('clipboard', 'copy'),
          F.sw('clipboardSelected', 'selectAll', { when: (c) => c.clipboard }),
          F.note('note.clipboard'),
        ], cfg),
        card('typing', 'keyboard', [F.sw('ime', 'globe'), F.note('note.ime')], cfg),
        card('logging', 'log', [F.sw('logErrors', 'bug')], cfg),
      ];
    case 'startup':
      return [
        card('startup', 'startup', [
          ...(app.desktop ? [F.custom(() => row('autostart', 'startup', toggle('data-page-toggle="autostart"', 'autostart', s.autostart)))] : []),
          F.sw('startListening', 'serverStart'),
          ...(app.desktop ? [F.note('note.tray', 'tray')] : []),
        ], cfg),
      ];
    default:
      return [];
  }
}

function allowHtml(cfg) {
  if (!cfg.allow.length) return `<div class="row empty">${h(t('list.noAllow'))}</div>`;
  return `<div class="list-table allow">
    <div class="list-head"><span>${h(t('col.on'))}</span><span>${h(t('col.address'))}</span><span>${h(t('col.note'))}</span><span></span></div>
    ${cfg.allow.map((a, i) => `<div class="list-row">
      <span><input type="checkbox" data-field="allow.${i}.enabled" data-kind="bool" ${a.enabled ? 'checked' : ''} aria-label="${h(t('col.on'))}" /></span>
      <span><input type="text" data-field="allow.${i}.address" data-kind="text" data-validate="address" value="${h(a.address)}" placeholder="192.168.0.10" spellcheck="false" aria-label="${h(t('col.address'))}" /></span>
      <span><input type="text" data-field="allow.${i}.note" data-kind="text" value="${h(a.note)}" aria-label="${h(t('col.note'))}" /></span>
      <span class="row-buttons"><button class="icon-button danger" data-page-action="remove-allow" data-value="${i}" title="${h(t('action.remove'))}" aria-label="${h(t('action.remove'))}">${icon('trash')}</button></span>
    </div>`).join('')}
  </div>`;
}

/** The password is sent once to be changed into a hash; the settings keep only that. */
function webPasswordHtml(cfg) {
  return row('webPassword', 'key', `<span class="badge ${cfg.webPassword ? 'ok' : ''}">${icon(cfg.webPassword ? 'check' : 'close')}<span>${h(t(cfg.webPassword ? 'web.passwordSet' : 'web.passwordNone'))}</span></span>
    <input type="password" class="web-password" data-web-password autocomplete="new-password" placeholder="${h(t('web.passwordNew'))}" aria-label="${h(t('web.passwordNew'))}" ${cfg.web ? '' : 'disabled'} />
    <button class="button small" data-page-action="web-password" ${cfg.web ? '' : 'disabled'}>${icon('save')}<span>${h(t('web.passwordUse'))}</span></button>`, { disabled: !cfg.web });
}

/** Where a browser finds it now. */
function webAddressHtml(app) {
  const w = app.state.status?.web ?? {};
  if (!w.on) return w.error ? `<div class="check-item warn">${icon('warning')}<span>${h(t(`error.${w.error}`, null, w.error))}</span></div>` : '';
  const others = w.everyone ? (app.state.status.addresses ?? []).filter((a) => !a.loopback && !a.ipv6).slice(0, 4) : [];
  return `${[`http://127.0.0.1:${w.port}/`, ...others.map((a) => `http://${a.ip}:${w.port}/`)].map(commandLine).join('')}
    <div class="row"><span class="row-label">${icon('eye')}<span>${h(t('web.pages', { n: w.pages }))}</span></span><span class="row-control"><button class="button small" data-page-action="web-open">${icon('web')}<span>${h(t('web.open'))}</span></button></span></div>`;
}

function keyHtml(cfg) {
  return `<div class="row" title="${h(t('cfg.cookie.hint'))}"><span class="row-label">${icon('fingerprint')}<span>${h(t('cfg.cookie'))}</span></span>
    <span class="row-control"><code class="link key-text">${h(cfg.cookie || t('key.made'))}</code><span class="grow"></span>
      <button class="button small" data-page-action="copy" data-value="${h(cfg.cookie)}" ${cfg.cookie ? '' : 'disabled'}>${icon('copy')}<span>${h(t('action.copy'))}</span></button>
      <button class="button small" data-page-action="new-key">${icon('refresh')}<span>${h(t('action.newKey'))}</span></button></span></div>`;
}

// ───────────────────────── how programs connect

/** One line to copy. */
function commandLine(text) {
  return `<div class="command-line"><code class="mono">${h(text)}</code><button class="icon-button" data-page-action="copy" data-value="${h(text)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button></div>`;
}

/** The three ways to connect, with this server's own numbers: [id, icon, steps: [text key, commands]]. */
export function connectWays(app) {
  const s = app.state.status ?? {};
  const cfg = app.state.config ?? {};
  const n = s.display ?? 0;
  const key = (display) => (cfg.cookieOn && cfg.cookie ? [['connect.key', [`xauth add ${display} . ${cfg.cookie}`]]] : []);
  const here = app.primaryAddress();
  return [
    { id: 'ssh', glyph: 'lock', steps: [
      ['connect.ssh.1', [`ssh -R 6010:127.0.0.1:${s.port ?? 6000 + n} user@server`]],
      ['connect.ssh.2', ['export DISPLAY=localhost:10']],
      ...key('localhost:10'),
      ['connect.run', ['xclock &']],
    ] },
    { id: 'direct', glyph: 'network', off: !s.remote, steps: [
      ['connect.direct.1', [`export DISPLAY=${here}:${n}`]],
      ...key(`${here}:${n}`),
      ['connect.run', ['xclock &']],
    ] },
    { id: 'wsl', glyph: 'hostName', steps: [
      ['connect.wsl.1', [`export DISPLAY=127.0.0.1:${n}`]],
      ['connect.wsl.2', [`export DISPLAY=$(ip route show default | cut -d" " -f3):${n}`]],
      ...(cfg.cookieOn && cfg.cookie ? [['connect.key', [`xauth add $DISPLAY . ${cfg.cookie}`]]] : []),
      ['connect.run', ['xclock &']],
    ] },
  ];
}

function connectHtml(app) {
  return `<div class="page-cards">${connectWays(app).map((way) => `<section class="page-card" data-card="way-${way.id}">
    <h3>${icon(way.glyph)}<span>${h(t(`connect.${way.id}`))}</span><span class="grow"></span>${way.id === 'ssh' ? `<span class="badge ok">${icon('check')}<span>${h(t('connect.best'))}</span></span>` : ''}</h3>
    <p class="page-note">${icon('info')}<span>${h(t(`connect.${way.id}.about`))}</span></p>
    ${way.off ? `<div class="check-item warn">${icon('warning')}<span>${h(t('connect.remoteOff'))}</span><span class="grow"></span><button class="button small" data-page-go="display">${icon('chevronRight')}<span>${h(t('page.display'))}</span></button></div>` : ''}
    <ol class="connect-steps">${way.steps.map(([text, commands]) => `<li><p>${h(t(text))}</p>${commands.map(commandLine).join('')}</li>`).join('')}</ol>
  </section>`).join('')}</div>`;
}

// ───────────────────────── dashboard and programs

export const uptime = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return t('time.s', { s });
  if (s < 3600) return t('time.m', { m: Math.floor(s / 60), s: s % 60 });
  return t('time.h', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
};

/** What to look at: [text key, page to fix it on, icon]. */
function checks(app) {
  const s = app.state.status ?? {};
  const cfg = app.state.config ?? {};
  const out = [];
  if (s.error) out.push(['check.startFailed', 'display', 'displayNumber']);
  if (cfg.remote && !cfg.accessControl && !cfg.cookieOn) out.push(['check.open', 'access', 'warning']);
  if (cfg.remote && cfg.accessControl && !cfg.cookieOn && !(cfg.allow ?? []).some((a) => a.enabled)) out.push(['check.nobody', 'access', 'accessRule']);
  return out;
}

function dashboardHtml(app) {
  const s = app.state.status ?? {};
  const running = Boolean(s.running);
  const warnings = checks(app);
  const addresses = s.remote ? (s.addresses ?? []).filter((a) => !a.loopback && !a.ipv6) : [];
  const address = (text, note) => `<div class="address-row"><span class="addr-ip mono">${h(text)}</span><span class="muted addr-if" title="${h(note)}">${h(note)}</span><button class="icon-button" data-page-action="copy" data-value="${h(text)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copyAddress')}</button></div>`;
  return `<div class="dash-grid">
    <section class="page-card status-card ${running ? 'on' : 'off'}" data-card="status">
      <h3>${icon('monitorShare')}<span>${h(t('card.status'))}</span><span class="grow"></span>
        <span class="badge ${running ? 'ok' : 'warn'}">${icon(running ? 'serverStart' : 'serverStop')}<span>${h(t(running ? 'status.running' : 'status.stopped'))}</span></span></h3>
      <dl class="about-table">
        <dt>${icon('displayNumber')}<span>${h(t('dash.display'))}</span></dt><dd>${running ? h(`:${s.display}`) : '—'}</dd>
        <dt>${icon('port')}<span>${h(t('dash.port'))}</span></dt><dd>${running ? h(String(s.port)) : '—'}</dd>
        <dt>${icon('programs')}<span>${h(t('dash.programs'))}</span></dt><dd>${app.state.clients.length}</dd>
        <dt>${icon('windowsPage')}<span>${h(t('dash.windows'))}</span></dt><dd>${app.state.clients.reduce((n, c) => n + c.windows, 0)}</dd>
        <dt>${icon('clock')}<span>${h(t('dash.uptime'))}</span></dt><dd data-uptime>${running && s.startedAt ? uptime(s.startedAt) : '—'}</dd>
        <dt>${icon('network')}<span>${h(t('dash.reach'))}</span></dt><dd>${h(t(s.remote ? 'reach.network' : 'reach.local'))}</dd>
      </dl>
      <div class="card-actions">
        ${running
          ? `<button class="button" data-command="stop">${icon('serverStop')}<span>${h(t('action.stop'))}</span></button><button class="button" data-command="restart">${icon('serverRestart')}<span>${h(t('action.restart'))}</span></button>`
          : `<button class="button primary" data-command="start">${icon('serverStart')}<span>${h(t('action.start'))}</span></button>`}
      </div>
    </section>
    <section class="page-card" data-card="addresses">
      <h3>${icon('ipAddress')}<span>${h(t('card.addresses'))}</span><span class="grow"></span><button class="button small" data-page-go="connect">${icon('connect')}<span>${h(t('page.connect'))}</span></button></h3>
      <div class="address-list">${address(`127.0.0.1:${s.display ?? 0}`, t('reach.local'))}${addresses.map((a) => address(`${a.ip}:${s.display ?? 0}`, a.interface)).join('')}</div>
      <p class="page-note">${icon('info')}<span>${h(t(s.remote ? 'note.addresses' : 'note.localOnly'))}</span></p>
    </section>
    <section class="page-card" data-card="checks">
      <h3>${icon(warnings.length || s.restartNeeded ? 'warning' : 'accept')}<span>${h(t('card.checks'))}</span></h3>
      ${s.restartNeeded ? `<div class="check-item warn">${icon('serverRestart')}<span>${h(t('check.restart'))}</span><span class="grow"></span><button class="button small" data-command="restart">${icon('serverRestart')}<span>${h(t('action.restart'))}</span></button></div>` : ''}
      ${warnings.map(([key, page, glyph]) => `<div class="check-item warn">${icon(glyph)}<span>${h(t(key))}</span><span class="grow"></span><button class="button small" data-page-go="${page}">${icon('chevronRight')}<span>${h(t('action.fix'))}</span></button></div>`).join('')}
      ${warnings.length || s.restartNeeded ? '' : `<div class="check-item ok">${icon('accept')}<span>${h(t('check.allGood'))}</span></div>`}
      ${s.error ? `<p class="page-note">${icon('error')}<span>${h(app.errorText(s.error))}</span></p>` : ''}
    </section>
    <section class="page-card wide" data-card="dashPrograms">
      <h3>${icon('programs')}<span>${h(t('card.programs'))}</span><span class="grow"></span><button class="button small" data-page-go="programs">${icon('chevronRight')}<span>${h(t('action.details'))}</span></button></h3>
      ${programsTable(app)}
    </section>
  </div>`;
}

/** A program's name, or what it is known by until it has one. */
export const programName = (c) => c.name || t('program.unnamed', { id: c.id });

export function programsTable(app) {
  const list = app.state.clients;
  if (!list.length) return `<div class="row empty">${icon('programs')}<span>${h(t('programs.none'))}</span></div>${basicsHtml()}`;
  return `<div class="list-table programs">
    <div class="list-head"><span>${h(t('col.program'))}</span><span>${h(t('col.address'))}</span><span>${h(t('col.windows'))}</span><span>${h(t('col.requests'))}</span><span>${h(t('col.time'))}</span><span></span></div>
    ${list.map((c) => `<div class="list-row client-row ${app.state.selectedClient === c.id ? 'selected' : ''}" data-client="${c.id}" tabindex="0">
      <span title="${h(programName(c))}">${icon('programs')}${h(programName(c))}</span>
      <span class="mono" title="${h(c.address)}">${h(c.address)}</span>
      <span>${c.windows}</span>
      <span>${c.requests.toLocaleString()}</span>
      <span data-since="${c.connectedAt}">${uptime(c.connectedAt)}</span>
      <span class="row-buttons"><button class="icon-button danger" data-client-action="disconnect" data-value="${c.id}" title="${h(t('action.disconnect'))}" aria-label="${h(t('action.disconnect'))}">${icon('disconnect')}</button></span>
    </div>`).join('')}
  </div>${basicsHtml()}`;
}

function programsPageHtml(app) {
  return `<div class="page-cards one">
    <section class="page-card wide" data-card="programs">
      <h3>${icon('programs')}<span>${h(t('card.programs'))}</span><span class="grow"></span>
        <button class="button small danger" data-command="disconnectAll" ${app.state.clients.length ? '' : 'disabled'}>${icon('disconnectAll')}<span>${h(t('action.disconnectAll'))}</span></button></h3>
      ${programsTable(app)}
    </section>
  </div>`;
}

/** The page's HTML (header, then its cards). */
export function pageHtml(app, id) {
  const page = pageById(id);
  const { dirty, draft: cfg, status } = app.state;
  let body = '';
  if (page.id === 'dashboard') body = dashboardHtml(app);
  else if (page.id === 'apps') body = appsHtml();
  else if (page.id === 'systems') body = systemsHtml();
  else if (page.id === 'desktops') body = desktopsHtml();
  else if (page.id === 'programs') body = programsPageHtml(app);
  else if (page.id === 'connect') body = connectHtml(app);
  else if (!cfg) body = `<div class="row empty">${h(t('status.loading'))}</div>`;
  else body = `<div class="page-cards">${settingsCards(app, page.id, cfg).join('')}</div>`;
  const restart = page.group === 'settings' && status?.restartNeeded && !dirty
    ? `<div class="check-item warn restart-bar">${icon('serverRestart')}<span>${h(t('check.restart'))}</span><span class="grow"></span><button class="button small" data-command="restart">${icon('serverRestart')}<span>${h(t('action.restart'))}</span></button></div>` : '';
  const foot = page.group === 'settings' ? `<div class="page-foot ${dirty ? 'dirty' : ''}">
      <span class="page-foot-text">${icon(dirty ? 'edit' : 'check')}<span>${h(t(dirty ? 'settings.unsaved' : 'settings.saved'))}</span></span>
      <span class="grow"></span>
      <button class="button" data-command="defaultsPage" title="${h(t('action.defaultsPage'))}">${icon('refresh')}<span>${h(t('action.defaultsPage'))}</span></button>
      <button class="button" data-command="revert" title="${h(t('action.revert'))}" ${dirty ? '' : 'disabled'}>${icon('undo')}<span>${h(t('action.revert'))}</span></button>
      <button class="button primary" data-command="apply" title="${h(t('action.apply'))}" ${dirty ? '' : 'disabled'}>${icon('save')}<span>${h(t('action.apply'))}</span></button>
    </div>` : '';
  return `<div class="page" data-page="${page.id}">
    <header class="page-head">${icon(page.glyph)}<div class="page-title"><h2>${h(t(`page.${page.id}`))}</h2><p>${h(t(`page.${page.id}.desc`))}</p></div></header>
    <div class="page-scroll">${restart}${body}</div>
    ${foot}
  </div>`;
}
