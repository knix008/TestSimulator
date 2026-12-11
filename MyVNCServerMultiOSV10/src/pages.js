// The main pages: Dashboard and Clients (live), then the server's settings in groups. A settings page
// is a list of cards, each a list of rows (label | control) made from a field list; editing changes
// the draft, which Apply sends to the server (Ctrl+S) and Revert throws away.
import { t, formatBytes } from './i18n.js';
import { icon } from './icons.js';
import { stepperHtml } from './stepper.js';
import { escapeHtml } from './ui/dom.js';

export const PAGES = [
  { id: 'dashboard', glyph: 'dashboard', group: 'overview', key: '1' },
  { id: 'clients', glyph: 'users', group: 'overview', key: '2' },
  { id: 'connection', glyph: 'network', group: 'settings', key: '3' },
  { id: 'security', glyph: 'shieldLock', group: 'settings', key: '4' },
  { id: 'users', glyph: 'userAdd', group: 'settings', key: '5' },
  { id: 'access', glyph: 'accessRule', group: 'settings', key: '6' },
  { id: 'sharing', glyph: 'sharing', group: 'settings', key: '7' },
  { id: 'input', glyph: 'keyboard', group: 'settings', key: '8' },
  { id: 'display', glyph: 'monitors', group: 'settings', key: '9' },
  { id: 'encodings', glyph: 'encodings', group: 'settings' },
  { id: 'files', glyph: 'fileTransfer', group: 'settings' },
  { id: 'web', glyph: 'web', group: 'settings' },
  { id: 'logging', glyph: 'log', group: 'settings' },
  { id: 'startup', glyph: 'startup', group: 'settings' },
];
export const pageById = (id) => PAGES.find((p) => p.id === id) ?? PAGES[0];
export const isSettingsPage = (id) => pageById(id).group === 'settings';

export const ENCODING_NAMES = ['Tight', 'ZRLE', 'TRLE', 'Hextile', 'Zlib', 'CoRRE', 'RRE', 'CopyRect', 'Raw'];

// ───────────────────────── values in the draft (dotted paths: "region.x")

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

const label = (key) => t(`cfg.${key}`);
const hint = (key) => t(`cfg.${key}.hint`, null, '');

function row(key, glyph, control, { disabled = false, tip = hint(key), id = key } = {}) {
  return `<div class="row ${disabled ? 'disabled-row' : ''}" data-row="${escapeHtml(id)}" ${tip ? `title="${escapeHtml(tip)}"` : ''}>
    <span class="row-label">${icon(glyph)}<span>${escapeHtml(label(key))}</span></span>
    <span class="row-control">${control}</span>
  </div>`;
}

const F = {
  sw: (key, glyph, opts = {}) => ({ type: 'switch', key, glyph, ...opts }),
  num: (key, glyph, min, max, opts = {}) => ({ type: 'number', key, glyph, min, max, ...opts }),
  sel: (key, glyph, options, opts = {}) => ({ type: 'select', key, glyph, options, ...opts }),
  text: (key, glyph, opts = {}) => ({ type: 'text', key, glyph, ...opts }),
  custom: (key, html) => ({ type: 'custom', key, html }),
  note: (key, glyph = 'info') => ({ type: 'note', key, glyph }),
};

function fieldHtml(field, cfg) {
  const value = getPath(cfg, field.key);
  const disabled = field.when ? !field.when(cfg) : false;
  switch (field.type) {
    case 'switch':
      return row(field.key, field.glyph, `<label class="switch-wrap" title="${escapeHtml(label(field.key))}"><input type="checkbox" data-field="${field.key}" data-kind="bool" ${value ? 'checked' : ''} ${disabled ? 'disabled' : ''} aria-label="${escapeHtml(label(field.key))}" /><span class="switch"></span></label>`, { disabled });
    case 'number':
      return row(field.key, field.glyph, `${stepperHtml({ key: field.key, value: value ?? 0, min: field.min, max: field.max, step: field.step ?? 1, label: label(field.key), disabled })}${field.unit ? `<span class="muted unit">${escapeHtml(t(field.unit))}</span>` : ''}`, { disabled });
    case 'select':
      return row(field.key, field.glyph, `<select data-field="${field.key}" data-kind="${field.numeric ? 'number' : 'text'}" data-icon="${field.glyph}" ${disabled ? 'disabled' : ''} aria-label="${escapeHtml(label(field.key))}">${field.options.map(([v, key, glyph]) => `<option value="${escapeHtml(String(v))}" ${String(v) === String(value) ? 'selected' : ''} ${glyph ? `data-icon="${glyph}"` : ''}>${escapeHtml(t(key))}</option>`).join('')}</select>`, { disabled });
    case 'text':
      return row(field.key, field.glyph, `<input type="text" data-field="${field.key}" data-kind="text" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(field.placeholder ? t(field.placeholder) : '')}" ${disabled ? 'disabled' : ''} spellcheck="false" aria-label="${escapeHtml(label(field.key))}" />${field.button ?? ''}`, { disabled });
    case 'custom':
      return field.html(cfg);
    case 'note':
      return `<p class="page-note">${icon(field.glyph)}<span>${escapeHtml(t(field.key))}</span></p>`;
    default:
      return '';
  }
}

function card(id, glyph, fields, cfg, { extra = '', wide = false } = {}) {
  return `<section class="page-card ${wide ? 'wide' : ''}" data-card="${id}">
    <h3>${icon(glyph)}<span>${escapeHtml(t(`card.${id}`))}</span><span class="grow"></span>${extra}</h3>
    ${fields.map((f) => fieldHtml(f, cfg)).join('')}
  </section>`;
}

// ───────────────────────── the settings pages

const opt = (values, prefix, glyphs = {}) => values.map((v) => [v, `${prefix}.${v}`, glyphs[v]]);
const SECONDS = 'unit.seconds';

function passwordRow(kind, set, glyph) {
  return `<div class="row" data-row="password-${kind}" title="${escapeHtml(t(`password.${kind}.hint`))}">
    <span class="row-label">${icon(glyph)}<span>${escapeHtml(t(`password.${kind}`))}</span></span>
    <span class="row-control"><span class="badge ${set ? 'ok' : 'warn'}">${icon(set ? 'check' : 'warning')}<span>${escapeHtml(t(set ? 'password.set' : 'password.notSet'))}</span></span>
      <span class="grow"></span>
      <button class="button small" data-page-action="password" data-value="${kind}">${icon('password')}<span>${escapeHtml(t(set ? 'password.change' : 'password.setNow'))}</span></button>
      ${set && kind !== 'full' ? `<button class="button small danger" data-page-action="password-clear" data-value="${kind}">${icon('trash')}<span>${escapeHtml(t('password.clear'))}</span></button>` : ''}
    </span>
  </div>`;
}

function displayOptions(app) {
  const list = [['all', 'display.all', 'monitors']];
  for (const d of app.state.displays) list.push([String(d.index), `display.n`, 'monitor']);
  return list.map(([v, key, glyph]) => {
    const d = app.state.displays.find((x) => String(x.index) === v);
    return [v, d ? `${t('display.n', { n: d.index + 1 })} — ${d.width}×${d.height}${d.primary ? ` (${t('display.primary')})` : ''}` : key, glyph];
  });
}

/** Every settings page: its cards. */
function settingsCards(app, id, cfg) {
  const s = app.state.status ?? {};
  switch (id) {
    case 'connection':
      return [
        card('listen', 'port', [
          F.sw('startListening', 'serverStart'),
          F.num('port', 'port', 1, 65535),
          F.sw('loopbackOnly', 'lock'),
          F.sw('ipv6', 'network'),
          F.text('listenAddress', 'ipAddress', { placeholder: 'cfg.listenAddress.placeholder' }),
        ], cfg),
        card('extraPorts', 'region', [F.note('note.extraPorts'), F.custom('extraPorts', () => extraPortsHtml(cfg))], cfg, { extra: `<button class="button small" data-page-action="add-extra-port">${icon('plus')}<span>${escapeHtml(t('action.add'))}</span></button>` }),
        card('reverse', 'reverseConnect', [
          F.text('repeater', 'repeater', { placeholder: 'cfg.repeater.placeholder' }),
          F.custom('reverseNow', () => `<div class="row"><span class="row-label">${icon('reverseConnect')}<span>${escapeHtml(t('action.reverse'))}</span></span><span class="row-control"><button class="button small" data-command="reverse">${icon('reverseConnect')}<span>${escapeHtml(t('action.reverse'))}…</span></button></span></div>`),
        ], cfg),
      ];
    case 'security':
      return [
        card('passwords', 'password', [
          F.sel('auth', 'shieldLock', opt(['vnc', 'users', 'none'], 'auth', { vnc: 'password', users: 'users', none: 'warning' })),
          F.custom('pw', () => passwordRow('full', s.passwordSet, 'password') + passwordRow('view', s.viewPasswordSet, 'viewOnly')),
          F.sw('localNoPassword', 'hostName', { when: (c) => c.auth !== 'none' }),
          ...(cfg.auth === 'none' ? [F.note('note.noAuth', 'warning')] : []),
        ], cfg),
        card('encryption', 'shield', [
          F.sel('encryption', 'shield', opt(['always', 'preferOn', 'preferOff'], 'encryption', { always: 'shieldLock', preferOn: 'shield', preferOff: 'unlink' })),
          F.sw('secRsaAes', 'key'),
          F.sw('secVencrypt', 'certificate'),
          F.sw('secTight', 'shield', { when: (c) => c.encryption !== 'always' }),
          F.sw('secVnc', 'password', { when: (c) => c.encryption !== 'always' }),
          F.custom('offered', () => `<div class="row"><span class="row-label">${icon('list')}<span>${escapeHtml(t('security.offered'))}</span></span><span class="row-control chips">${(s.securityTypes ?? []).map((n) => `<span class="chip">${escapeHtml(t(`sec.${n}`, null, String(n)))}</span>`).join('') || `<span class="muted">—</span>`}</span></div>`),
        ], cfg),
        card('blocking', 'ban', [
          F.sw('blacklist', 'ban'),
          F.num('blacklistThreshold', 'warning', 1, 100, { when: (c) => c.blacklist }),
          F.num('blacklistSeconds', 'timer', 5, 86400, { unit: SECONDS, when: (c) => c.blacklist }),
          F.custom('blocked', () => `<div class="row"><span class="row-label">${icon('ban')}<span>${escapeHtml(t('security.blocked'))}</span></span><span class="row-control"><span>${escapeHtml(t('security.blockedCount', { n: app.state.blocklist.length }))}</span><span class="grow"></span><button class="button small" data-page-action="show-blocklist">${icon('list')}<span>${escapeHtml(t('action.show'))}</span></button><button class="button small danger" data-page-action="clear-blocklist" ${app.state.blocklist.length ? '' : 'disabled'}>${icon('trash')}<span>${escapeHtml(t('action.clearBlocklist'))}</span></button></span></div>`),
        ], cfg),
        card('admin', 'admin', [
          F.custom('adminPw', () => passwordRow('admin', s.adminPasswordSet, 'admin')),
          F.sw('protectSettings', 'lock', { when: () => s.adminPasswordSet }),
        ], cfg),
        card('identity', 'fingerprint', [F.custom('id', () => identityHtml(s))], cfg),
      ];
    case 'users':
      return [
        card('users', 'users', [
          ...(cfg.auth !== 'users' ? [F.note('note.usersOff', 'info')] : []),
          F.custom('userList', () => usersHtml(cfg)),
        ], cfg, { wide: true, extra: `<button class="button small" data-page-action="add-user">${icon('userAdd')}<span>${escapeHtml(t('action.addUser'))}</span></button>${cfg.auth !== 'users' ? `<button class="button small primary" data-page-action="use-users">${icon('check')}<span>${escapeHtml(t('action.useUsers'))}</span></button>` : ''}` }),
      ];
    case 'access':
      return [
        card('rules', 'accessRule', [
          F.note('note.rules'),
          F.custom('ruleList', () => rulesHtml(cfg)),
          F.sel('defaultAction', 'accessRule', opt(['allow', 'query', 'deny'], 'rule', { allow: 'accept', query: 'query', deny: 'reject' })),
        ], cfg, { wide: true, extra: `<button class="button small" data-page-action="add-rule">${icon('plus')}<span>${escapeHtml(t('action.addRule'))}</span></button><button class="button small" data-page-action="test-rule">${icon('search')}<span>${escapeHtml(t('action.testAddress'))}</span></button>` }),
        card('query', 'query', [
          F.sw('queryConnect', 'query'),
          F.num('querySeconds', 'timer', 5, 600, { unit: SECONDS, when: (c) => c.queryConnect || c.defaultAction === 'query' || c.accessRules.some((r) => r.action === 'query') }),
          F.sel('queryDefault', 'accept', opt(['reject', 'accept'], 'answer', { reject: 'reject', accept: 'accept' })),
          F.sw('queryViewOnlyButton', 'viewOnly'),
        ], cfg),
      ];
    case 'sharing':
      return [
        card('sharing', 'sharing', [
          F.sel('shareMode', 'sharing', opt(['client', 'always', 'never'], 'share')),
          F.sel('nonshared', 'users', opt(['disconnectExisting', 'refuseNew'], 'nonshared')),
          F.num('maxClients', 'users', 0, 100, { unit: 'unit.zeroUnlimited' }),
        ], cfg),
        card('session', 'idle', [
          F.num('idleSeconds', 'idle', 0, 86400, { step: 60, unit: 'unit.secondsZeroOff' }),
          F.sel('disconnectAction', 'logOff', opt(['none', 'lock', 'logoff'], 'after', { none: 'dot', lock: 'lockScreen', logoff: 'logOff' })),
          F.sw('notifyConnect', 'notify'),
        ], cfg),
      ];
    case 'input':
      return [
        card('control', 'control', [
          F.sw('viewOnly', 'viewOnly'),
          F.sw('allowKeyboard', 'keyboard', { when: (c) => !c.viewOnly }),
          F.sw('allowPointer', 'mouse', { when: (c) => !c.viewOnly }),
          F.sw('rawKeyboard', 'keyboardSend', { when: (c) => !c.viewOnly }),
        ], cfg),
        card('local', 'inputBlock', [
          F.sw('blockRemoteOnLocal', 'pause'),
          F.num('localInactivitySeconds', 'timer', 1, 60, { unit: SECONDS, when: (c) => c.blockRemoteOnLocal }),
          F.sw('blockLocalInput', 'inputBlock'),
        ], cfg),
        card('clipboard', 'clipboardSync', [
          F.sw('clipboardToClient', 'upload'),
          F.sw('clipboardFromClient', 'download'),
        ], cfg),
      ];
    case 'display':
      return [
        card('screen', 'monitors', [
          F.sel('display', 'monitors', displayOptions(app)),
          F.sel('capture', 'testPattern', opt(['auto', 'test'], 'capture', { auto: 'monitor', test: 'testPattern' })),
          F.text('desktopName', 'hostName', { placeholder: 'cfg.desktopName.placeholder' }),
          F.sw('removeWallpaper', 'wallpaper'),
        ], cfg),
        card('region', 'region', [
          F.sw('region.enabled', 'region'),
          F.num('region.x', 'region', 0, 32767, { when: (c) => c.region.enabled }),
          F.num('region.y', 'region', 0, 32767, { when: (c) => c.region.enabled }),
          F.num('region.width', 'region', 0, 32767, { when: (c) => c.region.enabled }),
          F.num('region.height', 'region', 0, 32767, { when: (c) => c.region.enabled }),
        ], cfg),
        card('polling', 'frameRate', [
          F.num('pollMs', 'timer', 5, 1000, { unit: 'unit.ms' }),
          F.num('maxFps', 'frameRate', 1, 120, { unit: 'unit.fps' }),
          F.sw('cursorShape', 'cursor'),
          F.sw('drawCursor', 'cursor'),
        ], cfg),
      ];
    case 'encodings':
      return [
        card('encodings', 'encodings', [F.note('note.encodings'), F.custom('encList', () => encodingsHtml(cfg))], cfg),
        card('compression', 'compress', [
          F.sw('jpeg', 'quality'),
          F.num('defaultQuality', 'quality', 0, 9, { when: (c) => c.jpeg }),
          F.num('defaultCompress', 'compress', 0, 9),
        ], cfg),
      ];
    case 'files':
      return [
        card('files', 'fileTransfer', [
          F.sw('fileTransfer', 'fileTransfer'),
          F.sw('fileUpload', 'upload', { when: (c) => c.fileTransfer }),
          F.sw('fileDownload', 'download', { when: (c) => c.fileTransfer }),
          F.text('fileRoot', 'folder', { placeholder: 'cfg.fileRoot.placeholder', when: (c) => c.fileTransfer }),
        ], cfg),
        card('chat', 'chat', [F.sw('chat', 'chat')], cfg),
      ];
    case 'web':
      return [
        card('web', 'web', [
          F.sw('httpEnabled', 'web'),
          F.num('httpPort', 'port', 1, 65535, { when: (c) => c.httpEnabled }),
          F.sw('webViewer', 'webViewer', { when: (c) => c.httpEnabled }),
          F.sw('webAdmin', 'webAdmin', { when: (c) => c.httpEnabled }),
          F.sw('webHttps', 'https', { when: (c) => c.httpEnabled }),
          ...(cfg.webAdmin && !s.adminPasswordSet ? [F.note('note.webAdminPassword', 'warning')] : []),
        ], cfg),
        card('webLinks', 'link', [F.custom('links', () => webLinksHtml(app, cfg))], cfg),
      ];
    case 'logging':
      return [
        card('logging', 'log', [
          F.sel('logLevel', 'log', opt(['error', 'warn', 'info', 'debug'], 'level', { error: 'error', warn: 'warning', info: 'info', debug: 'bug' })),
          F.sw('logToFile', 'save'),
          F.text('logFile', 'file', { placeholder: 'cfg.logFile.placeholder', when: (c) => c.logToFile }),
        ], cfg),
      ];
    case 'startup':
      return [
        card('startup', 'startup', [
          F.custom('autostart', () => `<div class="row" title="${escapeHtml(t('cfg.autostart.hint'))}"><span class="row-label">${icon('startup')}<span>${escapeHtml(t('cfg.autostart'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-page-toggle="autostart" ${s.autostart ? 'checked' : ''} ${app.desktop ? '' : 'disabled'} aria-label="${escapeHtml(t('cfg.autostart'))}" /><span class="switch"></span></label>${app.desktop ? '' : `<span class="muted">${escapeHtml(t('note.desktopOnly'))}</span>`}</span></div>`),
          F.sw('startListening', 'serverStart'),
          F.custom('tray', () => `<div class="row" title="${escapeHtml(t('pref.minimizeToTray.hint'))}"><span class="row-label">${icon('tray')}<span>${escapeHtml(t('pref.minimizeToTray'))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-pref="minimizeToTray" ${app.state.settings.minimizeToTray ? 'checked' : ''} ${app.desktop ? '' : 'disabled'} aria-label="${escapeHtml(t('pref.minimizeToTray'))}" /><span class="switch"></span></label></span></div>`),
        ], cfg),
        card('service', 'shieldLock', [F.note('note.service'), F.custom('serviceState', () => serviceHtml(app))], cfg),
        card('headless', 'hostName', [F.note('note.headless'), F.custom('cmd', () => `<pre class="code-line">myvncserver --password ••• --web-admin --admin-password •••</pre>`)], cfg),
      ];
    default:
      return [];
  }
}

/** Service mode: where it stands, and the buttons that change it (each asks for administrator rights). */
function serviceHtml(app) {
  const sv = app.state.service;
  if (!sv?.supported) return `<div class="row"><span class="row-label">${icon('info')}<span>${escapeHtml(t('service.otherOs'))}</span></span></div>`;
  const busy = app.state.serviceBusy;
  const st = !sv.installed ? 'notInstalled' : sv.state || 'stopped';
  const badge = st === 'running' ? 'ok' : st === 'notInstalled' ? 'info' : 'warn';
  const off = !app.desktop || Boolean(busy);
  const b = (id, glyph, enabled, danger = false) => `<button class="button ${danger ? 'danger' : ''}" data-page-action="service-${id}" ${!enabled || off ? 'disabled' : ''} title="${escapeHtml(t(`service.${id}.hint`))}">${icon(busy === id ? 'timer' : glyph)}<span>${escapeHtml(t(`service.${id}`))}</span></button>`;
  return `<div class="row"><span class="row-label">${icon('serverStart')}<span>${escapeHtml(t('service.state'))}</span></span><span class="row-control"><span class="badge ${badge}" data-service-state="${st}">${escapeHtml(t(`service.state.${st}`))}</span></span></div>
    <div class="row"><span class="row-label">${icon('log')}<span>${escapeHtml(t('service.config'))}</span></span><span class="row-control"><span class="mono muted" title="${escapeHtml(sv.config)}">${escapeHtml(sv.config)}</span></span></div>
    <div class="service-buttons">${b('install', 'download', !sv.installed)}${b('start', 'serverStart', sv.installed && st !== 'running')}${b('stop', 'serverStop', sv.installed && st === 'running')}${b('copy-settings', 'clipboardSync', sv.installed)}${b('uninstall', 'trash', sv.installed, true)}</div>
    ${app.desktop ? '' : `<div class="row"><span class="row-label">${icon('info')}<span class="muted">${escapeHtml(t('note.desktopOnly'))}</span></span></div>`}`;
}

function extraPortsHtml(cfg) {
  if (!cfg.extraPorts.length) return `<div class="row empty">${escapeHtml(t('list.noExtraPorts'))}</div>`;
  return `<div class="list-table extra-ports">
    <div class="list-head"><span>${escapeHtml(t('col.on'))}</span><span>${escapeHtml(t('col.port'))}</span><span>X</span><span>Y</span><span>${escapeHtml(t('col.width'))}</span><span>${escapeHtml(t('col.height'))}</span><span></span></div>
    ${cfg.extraPorts.map((p, i) => `<div class="list-row">
      <span><input type="checkbox" data-field="extraPorts.${i}.enabled" data-kind="bool" ${p.enabled ? 'checked' : ''} aria-label="${escapeHtml(t('col.on'))}" /></span>
      ${['port', 'x', 'y', 'width', 'height'].map((k) => `<span><input type="number" min="0" max="${k === 'port' ? 65535 : 32767}" data-field="extraPorts.${i}.${k}" data-kind="number" value="${p[k]}" aria-label="${escapeHtml(k)}" /></span>`).join('')}
      <span><button class="icon-button danger" data-page-action="remove-extra-port" data-value="${i}" title="${escapeHtml(t('action.remove'))}" aria-label="${escapeHtml(t('action.remove'))}">${icon('trash')}</button></span>
    </div>`).join('')}
  </div>`;
}

const PERMS = [['view', 'eye'], ['keyboard', 'keyboard'], ['pointer', 'mouse'], ['clipboard', 'clipboardSync'], ['fileTransfer', 'fileTransfer'], ['chat', 'chat'], ['skipQuery', 'query']];
export const PERMISSIONS = PERMS;

function usersHtml(cfg) {
  if (!cfg.users.length) return `<div class="row empty">${escapeHtml(t('list.noUsers'))}</div>`;
  return `<div class="list-table users">
    <div class="list-head"><span>${escapeHtml(t('col.on'))}</span><span>${escapeHtml(t('col.user'))}</span>${PERMS.map(([p, g]) => `<span class="perm-head" title="${escapeHtml(t(`perm.${p}`))}">${icon(g)}</span>`).join('')}<span></span></div>
    ${cfg.users.map((u, i) => `<div class="list-row">
      <span><input type="checkbox" data-field="users.${i}.enabled" data-kind="bool" ${u.enabled ? 'checked' : ''} aria-label="${escapeHtml(t('col.on'))}" /></span>
      <span class="user-name">${icon('user')}<b>${escapeHtml(u.name)}</b></span>
      ${PERMS.map(([p]) => `<span><input type="checkbox" data-field="users.${i}.permissions.${p}" data-kind="bool" ${u.permissions?.[p] ? 'checked' : ''} title="${escapeHtml(t(`perm.${p}`))}" aria-label="${escapeHtml(t(`perm.${p}`))}" /></span>`).join('')}
      <span class="row-buttons"><button class="icon-button" data-page-action="user-password" data-value="${i}" title="${escapeHtml(t('action.userPassword'))}" aria-label="${escapeHtml(t('action.userPassword'))}">${icon('password')}</button><button class="icon-button danger" data-page-action="remove-user" data-value="${i}" title="${escapeHtml(t('action.remove'))}" aria-label="${escapeHtml(t('action.remove'))}">${icon('trash')}</button></span>
    </div>`).join('')}
  </div>`;
}

function rulesHtml(cfg) {
  if (!cfg.accessRules.length) return `<div class="row empty">${escapeHtml(t('list.noRules'))}</div>`;
  const actions = [['allow', 'accept'], ['query', 'query'], ['deny', 'reject']];
  return `<div class="list-table rules">
    <div class="list-head"><span>#</span><span>${escapeHtml(t('col.on'))}</span><span>${escapeHtml(t('col.pattern'))}</span><span>${escapeHtml(t('col.action'))}</span><span>${escapeHtml(t('col.note'))}</span><span></span></div>
    ${cfg.accessRules.map((r, i) => `<div class="list-row">
      <span class="muted">${i + 1}</span>
      <span><input type="checkbox" data-field="accessRules.${i}.enabled" data-kind="bool" ${r.enabled ? 'checked' : ''} aria-label="${escapeHtml(t('col.on'))}" /></span>
      <span><input type="text" data-field="accessRules.${i}.pattern" data-kind="text" data-validate="rule" value="${escapeHtml(r.pattern)}" spellcheck="false" aria-label="${escapeHtml(t('col.pattern'))}" /></span>
      <span><select data-field="accessRules.${i}.action" data-kind="text" aria-label="${escapeHtml(t('col.action'))}">${actions.map(([v, g]) => `<option value="${v}" data-icon="${g}" ${r.action === v ? 'selected' : ''}>${escapeHtml(t(`rule.${v}`))}</option>`).join('')}</select></span>
      <span><input type="text" data-field="accessRules.${i}.note" data-kind="text" value="${escapeHtml(r.note)}" aria-label="${escapeHtml(t('col.note'))}" /></span>
      <span class="row-buttons">
        <button class="icon-button" data-page-action="rule-up" data-value="${i}" ${i === 0 ? 'disabled' : ''} title="${escapeHtml(t('action.moveUp'))}" aria-label="${escapeHtml(t('action.moveUp'))}">${icon('chevronUp')}</button>
        <button class="icon-button" data-page-action="rule-down" data-value="${i}" ${i === cfg.accessRules.length - 1 ? 'disabled' : ''} title="${escapeHtml(t('action.moveDown'))}" aria-label="${escapeHtml(t('action.moveDown'))}">${icon('caretDown')}</button>
        <button class="icon-button danger" data-page-action="remove-rule" data-value="${i}" title="${escapeHtml(t('action.remove'))}" aria-label="${escapeHtml(t('action.remove'))}">${icon('trash')}</button>
      </span>
    </div>`).join('')}
  </div>`;
}

function encodingsHtml(cfg) {
  const on = cfg.encodings;
  const order = [...on, ...ENCODING_NAMES.filter((n) => !on.includes(n))];
  return `<div class="list-table encodings">
    ${order.map((name) => {
      const i = on.indexOf(name);
      return `<div class="list-row ${i < 0 ? 'off' : ''}">
        <span><input type="checkbox" data-encoding="${name}" ${i >= 0 ? 'checked' : ''} ${name === 'Raw' ? 'disabled' : ''} aria-label="${escapeHtml(name)}" /></span>
        <span class="enc-name"><b>${escapeHtml(name)}</b><small class="muted">${escapeHtml(t(`enc.${name}`))}</small></span>
        <span class="row-buttons">
          <button class="icon-button" data-page-action="enc-up" data-value="${name}" ${i <= 0 ? 'disabled' : ''} title="${escapeHtml(t('action.moveUp'))}" aria-label="${escapeHtml(t('action.moveUp'))}">${icon('chevronUp')}</button>
          <button class="icon-button" data-page-action="enc-down" data-value="${name}" ${i < 0 || i === on.length - 1 ? 'disabled' : ''} title="${escapeHtml(t('action.moveDown'))}" aria-label="${escapeHtml(t('action.moveDown'))}">${icon('caretDown')}</button>
        </span>
      </div>`;
    }).join('')}
  </div>`;
}

export function identityHtml(s) {
  return `<dl class="about-table identity">
    <dt>${icon('fingerprint')}<span>${escapeHtml(t('identity.catchphrase'))}</span></dt><dd class="catchphrase" title="${escapeHtml(t('identity.catchphrase.hint'))}">${escapeHtml(s.catchphrase ?? '—')}</dd>
    <dt>${icon('certificate')}<span>${escapeHtml(t('identity.cert'))}</span></dt><dd class="mono" title="${escapeHtml(s.certFingerprint ?? '')}">${escapeHtml(s.certFingerprint ?? '—')}</dd>
    <dt>${icon('key')}<span>${escapeHtml(t('identity.rsa'))}</span></dt><dd class="mono" title="${escapeHtml(s.rsaFingerprint ?? '')}">${escapeHtml(s.rsaFingerprint ?? '—')}</dd>
  </dl>`;
}

function webLinksHtml(app, cfg) {
  const port = app.state.status?.bound?.httpPort || cfg.httpPort;
  const host = app.primaryAddress();
  const scheme = 'http';
  const links = [
    ['webViewer', `${scheme}://${host}:${port}/`, cfg.webViewer],
    ['webAdmin', `${scheme}://${host}:${port}/admin`, cfg.webAdmin],
  ];
  return links.map(([kind, url, on]) => `<div class="row"><span class="row-label">${icon(kind)}<span>${escapeHtml(t(`link.${kind}`))}</span></span><span class="row-control"><code class="link ${on && cfg.httpEnabled ? '' : 'off'}">${escapeHtml(url)}</code><span class="grow"></span>
    <button class="icon-button" data-page-action="copy" data-value="${escapeHtml(url)}" title="${escapeHtml(t('action.copy'))}" aria-label="${escapeHtml(t('action.copy'))}">${icon('copyAddress')}</button>
    <button class="icon-button" data-page-action="open-url" data-value="${escapeHtml(url.replace(host, 'localhost'))}" ${on && cfg.httpEnabled && app.state.status?.running ? '' : 'disabled'} title="${escapeHtml(t('action.openBrowser'))}" aria-label="${escapeHtml(t('action.openBrowser'))}">${icon('globe')}</button></span></div>`).join('');
}

// ───────────────────────── dashboard and clients

const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
export const uptime = ago;

function dashboardHtml(app) {
  const s = app.state.status ?? {};
  const running = Boolean(s.running);
  const cfg = app.state.config ?? {};
  const warnings = [];
  if (cfg.auth === 'vnc' && !s.passwordSet && !s.viewPasswordSet) warnings.push(['noPassword', 'password', 'password']);
  if (cfg.auth === 'none') warnings.push(['noAuth', 'security', 'shieldLock']);
  if (cfg.auth === 'users' && !(cfg.users ?? []).some((u) => u.enabled)) warnings.push(['noUsers', 'users', 'users']);
  if (s.screenError) warnings.push(['screen', 'display', 'monitor']);
  if (s.bound?.errors?.length) warnings.push(['listen', 'connection', 'port']);
  // Only the addresses the server really listens on: this computer, one chosen address, or every interface.
  const fixed = (cfg.listenAddress ?? '').trim();
  const addresses = cfg.loopbackOnly
    ? (s.addresses ?? []).filter((a) => a.loopback && !a.ipv6).concat((s.addresses ?? []).some((a) => a.loopback && !a.ipv6) ? [] : [{ interface: 'loopback', ip: '127.0.0.1', ipv6: false, loopback: true }])
    : fixed && fixed !== '0.0.0.0' && fixed !== '::'
      ? [{ interface: '', ip: fixed, ipv6: fixed.includes(':'), loopback: false }]
      : (s.addresses ?? []).filter((a) => !a.loopback);
  return `<div class="dash-grid">
    <section class="page-card status-card ${running ? 'on' : 'off'}" data-card="status">
      <h3>${icon('monitorShare')}<span>${escapeHtml(t('card.status'))}</span><span class="grow"></span>
        <span class="badge ${running ? 'ok' : 'warn'}">${icon(running ? 'serverStart' : 'serverStop')}<span>${escapeHtml(t(running ? 'status.running' : 'status.stopped'))}</span></span></h3>
      <dl class="about-table">
        <dt>${icon('port')}<span>${escapeHtml(t('dash.vncPort'))}</span></dt><dd>${running ? escapeHtml(String(s.bound?.rfbPort ?? '')) : '—'}</dd>
        <dt>${icon('web')}<span>${escapeHtml(t('dash.webPort'))}</span></dt><dd>${running && s.bound?.httpPort ? escapeHtml(String(s.bound.httpPort)) : '—'}</dd>
        <dt>${icon('users')}<span>${escapeHtml(t('dash.clients'))}</span></dt><dd>${escapeHtml(String(app.state.clients.length))}</dd>
        <dt>${icon('clock')}<span>${escapeHtml(t('dash.uptime'))}</span></dt><dd data-uptime>${running && s.startedAt ? ago(s.startedAt) : '—'}</dd>
        <dt>${icon('shieldLock')}<span>${escapeHtml(t('dash.auth'))}</span></dt><dd>${escapeHtml(t(`auth.${s.auth ?? 'vnc'}`))} · ${escapeHtml(t(`encryption.${s.encryption ?? 'preferOn'}`))}</dd>
        <dt>${icon('monitor')}<span>${escapeHtml(t('dash.capture'))}</span></dt><dd>${escapeHtml(s.backend ?? '—')}</dd>
      </dl>
      <div class="card-actions">
        ${running
          ? `<button class="button" data-command="stop">${icon('serverStop')}<span>${escapeHtml(t('action.stop'))}</span></button><button class="button" data-command="restart">${icon('serverRestart')}<span>${escapeHtml(t('action.restart'))}</span></button>`
          : `<button class="button primary" data-command="start">${icon('serverStart')}<span>${escapeHtml(t('action.start'))}</span></button>`}
      </div>
    </section>
    <section class="page-card" data-card="addresses">
      <h3>${icon('ipAddress')}<span>${escapeHtml(t('card.addresses'))}</span><span class="grow"></span><span class="muted">${escapeHtml(s.host ?? '')}</span></h3>
      <div class="address-list">${addresses.length ? addresses.map((a) => {
        const text = a.ipv6 ? `[${a.ip}]:${s.bound?.rfbPort || cfg.port}` : `${a.ip}:${s.bound?.rfbPort || cfg.port}`;
        return `<div class="address-row"><span class="addr-ip mono">${escapeHtml(text)}</span><span class="muted addr-if" title="${escapeHtml(a.interface)}">${escapeHtml(a.interface)}</span><button class="icon-button" data-page-action="copy" data-value="${escapeHtml(text)}" title="${escapeHtml(t('action.copy'))}" aria-label="${escapeHtml(t('action.copy'))}">${icon('copyAddress')}</button></div>`;
      }).join('') : `<div class="row empty">${escapeHtml(t('dash.noAddress'))}</div>`}</div>
      ${identityHtml(s)}
    </section>
    <section class="page-card preview-card" data-card="preview">
      <h3>${icon('preview')}<span>${escapeHtml(t('card.preview'))}</span><span class="grow"></span><button class="icon-button" data-command="refreshPreview" title="${escapeHtml(t('action.refreshPreview'))}" aria-label="${escapeHtml(t('action.refreshPreview'))}">${icon('refresh')}</button></h3>
      <div class="preview-box">${app.state.preview ? `<img alt="${escapeHtml(t('card.preview'))}" src="data:image/jpeg;base64,${app.state.preview.jpeg}" /><span class="preview-size">${app.state.preview.width}×${app.state.preview.height}</span>` : `<span class="muted">${escapeHtml(t(running ? 'dash.previewWait' : 'dash.previewOff'))}</span>`}</div>
    </section>
    <section class="page-card" data-card="checks">
      <h3>${icon(warnings.length ? 'warning' : 'accept')}<span>${escapeHtml(t('card.checks'))}</span></h3>
      ${warnings.length ? warnings.map(([key, page, glyph]) => `<div class="check-item warn">${icon(glyph)}<span>${escapeHtml(t(`check.${key}`))}</span><span class="grow"></span><button class="button small" data-page-go="${page}">${icon('chevronRight')}<span>${escapeHtml(t('action.fix'))}</span></button></div>`).join('')
        : `<div class="check-item ok">${icon('accept')}<span>${escapeHtml(t('check.allGood'))}</span></div>`}
      ${s.screenError ? `<p class="page-note">${icon('error')}<span>${escapeHtml(s.screenError)}</span></p>` : ''}
      ${(s.bound?.errors ?? []).map((e) => `<p class="page-note">${icon('error')}<span>${escapeHtml(e)}</span></p>`).join('')}
    </section>
    <section class="page-card wide" data-card="dashClients">
      <h3>${icon('users')}<span>${escapeHtml(t('card.clients'))}</span><span class="grow"></span><button class="button small" data-page-go="clients">${icon('chevronRight')}<span>${escapeHtml(t('action.details'))}</span></button></h3>
      ${clientsTable(app, true)}
    </section>
  </div>`;
}

export function clientsTable(app, compact = false) {
  const list = app.state.clients;
  if (!list.length) return `<div class="row empty">${icon('users')}<span>${escapeHtml(t('clients.none'))}</span></div>`;
  return `<div class="list-table clients ${compact ? 'compact' : ''}">
    <div class="list-head"><span>${escapeHtml(t('col.address'))}</span><span>${escapeHtml(t('col.user'))}</span><span>${escapeHtml(t('col.method'))}</span><span>${escapeHtml(t('col.state'))}</span>${compact ? '' : `<span>${escapeHtml(t('col.encoding'))}</span><span>${escapeHtml(t('col.fps'))}</span><span>${escapeHtml(t('col.traffic'))}</span>`}<span>${escapeHtml(t('col.time'))}</span><span></span></div>
    ${list.map((c) => `<div class="list-row client-row ${app.state.selectedClient === c.id ? 'selected' : ''}" data-client="${c.id}" tabindex="0">
      <span class="mono" title="${escapeHtml(c.address)}">${icon(c.websocket ? 'web' : c.via === 'reverse' ? 'reverseConnect' : 'monitor')}${escapeHtml(c.address)}</span>
      <span>${escapeHtml(c.user || '—')}</span>
      <span title="${escapeHtml(c.method)}">${c.encrypted ? icon('shieldLock') : icon('unlink')}${escapeHtml(c.method || '—')}</span>
      <span><span class="badge ${c.state === 'active' ? (c.viewOnly ? 'info' : 'ok') : 'warn'}">${escapeHtml(t(c.state === 'active' ? (c.viewOnly ? 'client.viewOnly' : 'client.control') : `client.${c.state}`))}</span></span>
      ${compact ? '' : `<span>${escapeHtml(c.encoding || '—')}</span><span>${c.fps ? c.fps.toFixed(1) : '0'}</span><span title="${escapeHtml(t('col.trafficTip'))}">↓${escapeHtml(formatBytes(c.bytesIn))} ↑${escapeHtml(formatBytes(c.bytesOut))}</span>`}
      <span data-since="${c.connectedAt}">${c.connectedAt ? ago(c.connectedAt) : '—'}</span>
      <span class="row-buttons">
        <button class="icon-button" data-client-action="viewOnly" data-value="${c.id}" title="${escapeHtml(t(c.viewOnly ? 'action.allowControl' : 'action.makeViewOnly'))}" aria-label="${escapeHtml(t(c.viewOnly ? 'action.allowControl' : 'action.makeViewOnly'))}">${icon(c.viewOnly ? 'control' : 'viewOnly')}</button>
        <button class="icon-button" data-client-action="chat" data-value="${c.id}" title="${escapeHtml(t('action.chatWith'))}" aria-label="${escapeHtml(t('action.chatWith'))}">${icon('chat')}</button>
        <button class="icon-button danger" data-client-action="disconnect" data-value="${c.id}" title="${escapeHtml(t('action.disconnect'))}" aria-label="${escapeHtml(t('action.disconnect'))}">${icon('disconnect')}</button>
      </span>
    </div>`).join('')}
  </div>`;
}

function clientsPageHtml(app) {
  return `<div class="page-cards one">
    <section class="page-card wide" data-card="clients">
      <h3>${icon('users')}<span>${escapeHtml(t('card.clients'))}</span><span class="grow"></span>
        <button class="button small" data-command="reverse">${icon('reverseConnect')}<span>${escapeHtml(t('action.reverse'))}…</span></button>
        <button class="button small" data-command="chatAll" ${app.state.clients.length ? '' : 'disabled'}>${icon('chat')}<span>${escapeHtml(t('action.chatAll'))}</span></button>
        <button class="button small danger" data-command="disconnectAll" ${app.state.clients.length ? '' : 'disabled'}>${icon('disconnectAll')}<span>${escapeHtml(t('action.disconnectAll'))}</span></button></h3>
      ${clientsTable(app)}
    </section>
  </div>`;
}

/** The page's HTML (header, then its cards). */
export function pageHtml(app, id) {
  const page = pageById(id);
  const cfg = app.state.draft;
  let body = '';
  if (id === 'dashboard') body = dashboardHtml(app);
  else if (id === 'clients') body = clientsPageHtml(app);
  else if (!cfg) body = `<div class="row empty">${escapeHtml(t('status.loading'))}</div>`;
  else body = `<div class="page-cards">${settingsCards(app, id, cfg).join('')}</div>`;
  const settingsFoot = page.group === 'settings' ? `<div class="page-foot ${app.state.dirty ? 'dirty' : ''}">
      <span class="page-foot-text">${icon(app.state.dirty ? 'edit' : 'check')}<span>${escapeHtml(t(app.state.dirty ? 'settings.unsaved' : 'settings.saved'))}</span></span>
      <span class="grow"></span>
      <button class="button" data-command="defaultsPage" title="${escapeHtml(t('action.defaultsPage'))}">${icon('refresh')}<span>${escapeHtml(t('action.defaultsPage'))}</span></button>
      <button class="button" data-command="revert" title="${escapeHtml(t('action.revert'))}" ${app.state.dirty ? '' : 'disabled'}>${icon('undo')}<span>${escapeHtml(t('action.revert'))}</span></button>
      <button class="button primary" data-command="apply" title="${escapeHtml(t('action.apply'))}" ${app.state.dirty ? '' : 'disabled'}>${icon('save')}<span>${escapeHtml(t('action.apply'))}</span></button>
    </div>` : '';
  return `<div class="page" data-page="${id}">
    <header class="page-head">${icon(page.glyph)}<div class="page-title"><h2>${escapeHtml(t(`page.${id}`))}</h2><p>${escapeHtml(t(`page.${id}.desc`))}</p></div></header>
    <div class="page-scroll">${body}</div>
    ${settingsFoot}
  </div>`;
}
