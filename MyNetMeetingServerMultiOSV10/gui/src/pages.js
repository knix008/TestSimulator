// The main pages. Overview: Dashboard, Meetings (live), Connections, Scheduled, History, Recordings.
// Settings, in groups: Server, Security, Limits, Network (ICE), Storage, Phone (SIP), AI, Start-up.
// A settings page is a list of cards, each a list of rows (label | control) made from a field list;
// editing changes the draft, which Apply sends to the server (Ctrl+S) and Revert throws away.
import { getLanguage, t, formatBytes } from './i18n.js';
import { icon } from './icons.js';
import { stepperHtml } from './stepper.js';
import { escapeHtml } from './ui/dom.js';
import { directoryCards, groupsPageHtml, surveysPageHtml, twoFactorCard } from './pages-plus.js';
import { contentPageHtml, retentionCards } from './pages-keep.js';
import { cardAttrs, gripHtml, normalizeDashLayout } from './ui/dashlayout.js';

const h = escapeHtml;

export const PAGES = [
  { id: 'dashboard', glyph: 'dashboard', group: 'overview', key: '1' },
  { id: 'meetings', glyph: 'meetingInfo', group: 'overview', key: '2' },
  { id: 'connections', glyph: 'users', group: 'overview', key: '3' },
  { id: 'scheduled', glyph: 'schedule', group: 'overview', key: '4' },
  { id: 'history', glyph: 'recent', group: 'overview', key: '5' },
  { id: 'recordings', glyph: 'cloudRecord', group: 'overview', key: '6' },
  { id: 'surveys', glyph: 'reportData', group: 'overview' },
  { id: 'content', glyph: 'tutorialVideo', group: 'overview' },
  { id: 'users', glyph: 'user', group: 'overview' },
  { id: 'groups', glyph: 'users', group: 'overview' },
  { id: 'server', glyph: 'server', group: 'settings', key: '7' },
  { id: 'security', glyph: 'shieldLock', group: 'settings', key: '8' },
  { id: 'limits', glyph: 'speed', group: 'settings', key: '9' },
  { id: 'network', glyph: 'network', group: 'settings' },
  { id: 'storage', glyph: 'database', group: 'settings' },
  { id: 'retention', glyph: 'hourglass', group: 'settings' },
  { id: 'phone', glyph: 'phone', group: 'settings' },
  { id: 'mail', glyph: 'mail', group: 'settings' },
  { id: 'integrations', glyph: 'link', group: 'settings' },
  { id: 'ai', glyph: 'aiSummary', group: 'settings' },
  { id: 'startup', glyph: 'startup', group: 'settings' },
];
export const pageById = (id) => PAGES.find((p) => p.id === id) ?? PAGES[0];
export const isSettingsPage = (id) => pageById(id).group === 'settings';

/** The server's settings each settings page shows (its "Defaults" button puts these back). */
export const PAGE_KEYS = {
  server: ['name', 'port', 'public', 'discovery', 'stun', 'webRoot'],
  security: ['accounts', 'signUp', 'signUpDomains', 'createPolicy', 'ssoPolicy', 'ssoProtocol', 'ssoIssuer', 'ssoClientId', 'ssoDomains', 'samlIdpUrl', 'samlIdpCert', 'samlIdpEntity', 'samlSpEntity', 'twoFactor', 'ldapUrl', 'ldapStarttls', 'ldapBase', 'ldapFilter', 'ldapBindDn', 'ldapNameAttr', 'ldapMailAttr', 'ldapFingerprint'],
  limits: ['maxParticipants', 'maxMeetings', 'maxMinutes', 'maxFileMb'],
  network: ['sfu', 'mediaPort', 'sfuFrom', 'turn', 'turnAddress', 'iceServers'],
  storage: ['keepFilesHours', 'maxRecordingsGb', 'clips', 'maxClipMb', 'maxClipsGb', 'docs', 'dbKind'],
  retention: ['keepRecordingsDays', 'keepTeamChatDays', 'keepHistoryDays', 'keepSurveysDays', 'keepClipsDays'],
  phone: ['sipPort', 'sipNumber', 'sipTrunk', 'h323Port', 'h323Gatekeeper', 'h323Alias', 'sipAddress', 'rtpPortMin', 'rtpPortMax'],
  mail: ['smtpHost', 'smtpPort', 'smtpSecurity', 'smtpUser', 'smtpFrom', 'publicUrl', 'reminderMinutes', 'push'],
  integrations: ['webhooks', 'clusterUrl', 'clusterBalance', 'clusterPeers'],
  ai: ['aiUrl', 'aiModel', 'aiSttModel'],
  startup: [],
};

/** The values a new server starts with (server/src/config.rs Config::default). */
export const DEFAULTS = {
  port: 47800, public: true, discovery: true, stun: true, webRoot: '', accounts: 'required', signUp: 'admin', signUpDomains: '', createPolicy: 'anyone', ssoPolicy: 'off', ssoProtocol: 'oidc', ssoIssuer: '', ssoClientId: '', ssoDomains: '', samlIdpUrl: '', samlIdpCert: '', samlIdpEntity: '', samlSpEntity: '',
  twoFactor: 'optional', ldapUrl: '', ldapStarttls: true, ldapBase: '', ldapFilter: '', ldapBindDn: '', ldapNameAttr: '', ldapMailAttr: '', ldapFingerprint: '',
  maxParticipants: 50, maxMeetings: 100, maxMinutes: 0, maxFileMb: 100, iceServers: [], sfu: true, mediaPort: 0, sfuFrom: 5, turn: true, turnAddress: '',
  smtpHost: '', smtpPort: 0, smtpSecurity: 'starttls', smtpUser: '', smtpFrom: '', publicUrl: '', reminderMinutes: 15, push: true,
  webhooks: [], clusterUrl: '', clusterBalance: true, clusterPeers: [],
  keepFilesHours: 24, keepRecordingsDays: 30, maxRecordingsGb: 20, dbKind: 'sqlite',
  keepTeamChatDays: 0, keepHistoryDays: 0, keepSurveysDays: 0, keepClipsDays: 0, clips: true, maxClipMb: 300, maxClipsGb: 20, docs: true,
  sipPort: 5060, h323Port: 1720, h323Gatekeeper: '', h323Alias: '', sipNumber: '', sipTrunk: '', sipAddress: '', rtpPortMin: 0, rtpPortMax: 0, aiUrl: '', aiModel: '', aiSttModel: '',
};

// ───────────────────────── values in the draft (dotted paths: "iceServers.0.urls")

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

function row(key, glyph, control, { disabled = false, name = key, tip = hint(name), id = key } = {}) {
  return `<div class="row ${disabled ? 'disabled-row' : ''}" data-row="${h(id)}" ${tip ? `title="${h(tip)}"` : ''}>
    <span class="row-label">${icon(glyph)}<span>${h(label(name))}</span></span>
    <span class="row-control">${control}</span>
  </div>`;
}

const F = {
  sw: (key, glyph, opts = {}) => ({ type: 'switch', key, glyph, ...opts }),
  num: (key, glyph, min, max, opts = {}) => ({ type: 'number', key, glyph, min, max, ...opts }),
  sel: (key, glyph, options, opts = {}) => ({ type: 'select', key, glyph, options, ...opts }),
  text: (key, glyph, opts = {}) => ({ type: 'text', key, glyph, ...opts }),
  area: (key, glyph, opts = {}) => ({ type: 'area', key, glyph, ...opts }),
  custom: (key, html) => ({ type: 'custom', key, html }),
  note: (key, glyph = 'info') => ({ type: 'note', key, glyph }),
};

function fieldHtml(field, cfg) {
  const value = getPath(cfg, field.key);
  const disabled = field.when ? !field.when(cfg) : false;
  // A field of a nested setting (dbConnections.mysql.host) is labelled by its own name (field.name).
  const name = field.name ?? field.key;
  const opts = { disabled, name };
  switch (field.type) {
    case 'switch':
      return row(field.key, field.glyph, `<label class="switch-wrap" title="${h(label(name))}"><input type="checkbox" data-field="${field.key}" data-kind="bool" ${value ? 'checked' : ''} ${disabled ? 'disabled' : ''} aria-label="${h(label(name))}" /><span class="switch"></span></label>`, opts);
    case 'number':
      return row(field.key, field.glyph, `${stepperHtml({ key: field.key, value: value ?? 0, min: field.min, max: field.max, step: field.step ?? 1, label: label(name), disabled })}${field.unit ? `<span class="muted unit">${h(t(field.unit))}</span>` : ''}`, opts);
    case 'select':
      return row(field.key, field.glyph, `<select data-field="${field.key}" data-kind="${field.numeric ? 'number' : 'text'}" data-icon="${field.glyph}" ${disabled ? 'disabled' : ''} aria-label="${h(label(name))}">${field.options.map(([v, key, glyph]) => `<option value="${h(String(v))}" ${String(v) === String(value) ? 'selected' : ''} ${glyph ? `data-icon="${glyph}"` : ''}>${h(t(key))}</option>`).join('')}</select>`, opts);
    case 'text':
      return row(field.key, field.glyph, `<input type="${field.password ? 'password' : 'text'}" data-field="${field.key}" data-kind="text" value="${h(value ?? '')}" placeholder="${h(field.placeholder ? t(field.placeholder) : '')}" ${disabled ? 'disabled' : ''} spellcheck="false" ${field.password ? 'autocomplete="new-password"' : ''} aria-label="${h(label(name))}" />${field.button ?? ''}`, opts);
    case 'area':
      return row(field.key, field.glyph, `<textarea data-field="${field.key}" data-kind="text" rows="${field.rows ?? 4}" placeholder="${h(field.placeholder ? t(field.placeholder) : '')}" ${disabled ? 'disabled' : ''} spellcheck="false" aria-label="${h(label(field.key))}">${h(value ?? '')}</textarea>`, { disabled });
    case 'custom':
      return field.html(cfg);
    case 'note':
      return `<p class="page-note">${icon(field.glyph)}<span>${h(t(field.key))}</span></p>`;
    default:
      return '';
  }
}

function card(id, glyph, fields, cfg, { extra = '', wide = false } = {}) {
  return `<section class="page-card ${wide ? 'wide' : ''}" data-card="${id}">
    <h3>${icon(glyph)}<span>${h(t(`card.${id}`))}</span><span class="grow"></span>${extra}</h3>
    ${fields.map((f) => fieldHtml(f, cfg)).join('')}
  </section>`;
}

const opt = (values, prefix, glyphs = {}) => values.map((v) => [v, `${prefix}.${v}`, glyphs[v]]);
const button = (action, glyph, text, { value = '', cls = '', disabled = false, tip = '' } = {}) => `<button class="button small ${cls}" data-page-action="${action}" ${value !== '' ? `data-value="${h(value)}"` : ''} ${disabled ? 'disabled' : ''} title="${h(tip || text)}">${icon(glyph)}<span>${h(text)}</span></button>`;
const iconButton = (action, glyph, text, { value = '', cls = '', disabled = false } = {}) => `<button class="icon-button ${cls}" data-page-action="${action}" ${value !== '' ? `data-value="${h(value)}"` : ''} ${disabled ? 'disabled' : ''} title="${h(text)}" aria-label="${h(text)}">${icon(glyph)}</button>`;

/** A secret the server keeps only as a hash (or hidden): set / not set, change, clear. */
function secretRow(kind, set, glyph, { clear = true } = {}) {
  return `<div class="row" data-row="secret-${kind}" title="${h(t(`secret.${kind}.hint`))}">
    <span class="row-label">${icon(glyph)}<span>${h(t(`secret.${kind}`))}</span></span>
    <span class="row-control"><span class="badge ${set ? 'ok' : 'warn'}" data-secret-state="${kind}">${icon(set ? 'check' : 'warning')}<span>${h(t(set ? 'secret.set' : 'secret.notSet'))}</span></span>
      <span class="grow"></span>
      ${button('secret', 'password', t(set ? 'secret.change' : 'secret.setNow'), { value: kind })}
      ${set && clear ? button('secret-clear', 'trash', t('secret.clear'), { value: kind, cls: 'danger' }) : ''}
    </span>
  </div>`;
}

/** The row and button makers, for the cards of pages-plus.js. */
const ui = { card, F, opt, button, iconButton, secretRow };

/** Every settings page: its cards. */
function settingsCards(app, id, cfg) {
  const s = app.state.status ?? {};
  const c = app.state.config ?? {};
  switch (id) {
    case 'server':
      return [
        card('identity', 'server', [
          F.text('name', 'hostName', { placeholder: 'cfg.name.placeholder' }),
        ], cfg),
        card('listen', 'port', [
          F.num('port', 'port', 1, 65535),
          F.sw('public', 'globe'),
          F.sw('discovery', 'radarScan'),
          F.sw('stun', 'network'),
          F.note('note.listen'),
        ], cfg),
        card('webClient', 'web', [
          F.text('webRoot', 'folder', { placeholder: 'cfg.webRoot.placeholder', button: app.desktop ? iconButton('pick-web-root', 'folderOpen', t('action.browse')) : '' }),
          F.custom('webState', () => `<div class="row"><span class="row-label">${icon('webViewer')}<span>${h(t('web.state'))}</span></span><span class="row-control"><span class="badge ${s.webClient ? 'ok' : 'info'}">${h(t(s.webClient ? 'web.ready' : 'web.joinPage'))}</span></span></div>`),
          F.note('note.webRoot'),
        ], cfg),
      ];
    case 'security':
      return [
        card('admin', 'admin', [
          F.custom('adminAccount', () => `<div class="row"><span class="row-label">${icon('user')}<span>${h(t('adminAccount.user'))}</span></span><span class="row-control"><span class="badge ${app.state.adminDefault ? 'warn' : 'ok'}">${icon(app.state.adminDefault ? 'warning' : 'check')}<span class="mono">${h(app.state.adminUser || '—')}</span></span>${button('admin-account', 'admin', t('action.adminAccount'))}</span></div>`),
          ...(app.state.adminDefault ? [F.note('check.adminDefault', 'warning')] : []),
          F.note('note.adminAccount'),
        ], cfg),
        card('accounts', 'users', [
          F.sel('accounts', 'user', opt(['off', 'on', 'required'], 'accountsPolicy', { off: 'close', on: 'users', required: 'shieldLock' })),
          F.sel('signUp', 'userAdd', opt(['admin', 'domains', 'open'], 'signUpPolicy', { admin: 'admin', domains: 'mail', open: 'users' }), { when: (x) => x.accounts !== 'off' }),
          F.text('signUpDomains', 'mail', { placeholder: 'cfg.signUpDomains.placeholder', when: (x) => x.accounts !== 'off' && x.signUp === 'domains' }),
          F.note('note.accounts'),
        ], cfg),
        card('create', 'meetingNew', [
          F.sel('createPolicy', 'meetingNew', opt(['anyone', 'password'], 'policy', { anyone: 'users', password: 'password' })),
          F.custom('createPw', () => secretRow('create', c.createPasswordSet, 'password')),
          ...(cfg.createPolicy === 'password' && !c.createPasswordSet ? [F.note('note.createNoPassword', 'warning')] : []),
        ], cfg),
        card('sso', 'signIn', [
          F.sel('ssoPolicy', 'signIn', opt(['off', 'optional', 'create', 'required'], 'ssoPolicy', { off: 'close', optional: 'users', create: 'meetingNew', required: 'shieldLock' })),
          F.sel('ssoProtocol', 'link', opt(['oidc', 'saml'], 'ssoProtocol', { oidc: 'key', saml: 'certificate' }), { when: (x) => x.ssoPolicy !== 'off' }),
          ...(cfg.ssoProtocol === 'saml' ? [
            F.text('samlIdpUrl', 'link', { placeholder: 'cfg.samlIdpUrl.placeholder', when: (x) => x.ssoPolicy !== 'off' }),
            F.area('samlIdpCert', 'certificate', { placeholder: 'cfg.samlIdpCert.placeholder', when: (x) => x.ssoPolicy !== 'off' }),
            F.text('samlIdpEntity', 'tag', { placeholder: 'cfg.samlIdpEntity.placeholder', when: (x) => x.ssoPolicy !== 'off' }),
            F.text('samlSpEntity', 'tag', { placeholder: 'cfg.samlSpEntity.placeholder', when: (x) => x.ssoPolicy !== 'off' }),
          ] : [
            F.text('ssoIssuer', 'link', { placeholder: 'cfg.ssoIssuer.placeholder', when: (x) => x.ssoPolicy !== 'off' }),
            F.text('ssoClientId', 'tag', { when: (x) => x.ssoPolicy !== 'off' }),
            ...(cfg.ssoPolicy !== 'off' ? [F.custom('ssoSecret', () => secretRow('ssoSecret', c.ssoSecretSet, 'key'))] : []),
          ]),
          F.text('ssoDomains', 'mail', { placeholder: 'cfg.ssoDomains.placeholder', when: (x) => x.ssoPolicy !== 'off' }),
          ...(cfg.ssoPolicy !== 'off' && cfg.ssoProtocol !== 'saml' && (!cfg.ssoIssuer || !cfg.ssoClientId) ? [F.note('note.ssoIncomplete', 'warning')] : []),
          ...(cfg.ssoPolicy !== 'off' && cfg.ssoProtocol === 'saml' && (!cfg.samlIdpUrl || !cfg.samlIdpCert) ? [F.note('note.samlIncomplete', 'warning')] : []),
          F.note(cfg.ssoProtocol === 'saml' ? 'note.saml' : 'note.sso'),
        ], cfg, { wide: true }),
        twoFactorCard(app, cfg, ui),
        ...directoryCards(app, cfg, ui),
        card('certificate', 'certificate', [F.custom('cert', () => certificateHtml(app))], cfg, { wide: true }),
      ];
    case 'limits':
      return [
        card('meetingLimits', 'users', [
          F.num('maxParticipants', 'users', 2, 500, { unit: 'unit.people' }),
          F.num('maxMeetings', 'meetingInfo', 1, 10000),
          F.num('maxMinutes', 'timer', 0, 1440, { step: 15, unit: 'unit.minutesZeroOff' }),
        ], cfg),
        card('fileLimits', 'fileTransfer', [
          F.num('maxFileMb', 'upload', 1, 4096, { unit: 'unit.mb' }),
        ], cfg),
      ];
    case 'network':
      return [
        card('router', 'users', [
          F.sw('sfu', 'users'),
          F.num('mediaPort', 'port', 0, 65535, { when: (x) => x.sfu }),
          F.num('sfuFrom', 'users', 2, 1000, { when: (x) => x.sfu, unit: 'unit.people' }),
          F.note('note.router'),
        ], cfg),
        card('turn', 'network', [
          F.sw('turn', 'network'),
          F.text('turnAddress', 'ipAddress', { placeholder: 'cfg.turnAddress.placeholder', when: (x) => x.turn }),
          F.note('note.turn'),
        ], cfg),
        card('ice', 'network', [F.note('note.ice'), F.custom('iceList', () => iceHtml(cfg))], cfg, { wide: true, extra: button('add-ice', 'plus', t('action.addIce')) }),
        card('addresses', 'ipAddress', [F.custom('addressList', () => addressesHtml(app))], cfg, { wide: true }),
      ];
    case 'storage':
      return [
        card('chatFiles', 'fileTransfer', [
          F.num('keepFilesHours', 'clock', 1, 720, { unit: 'unit.hours' }),
        ], cfg),
        card('cloud', 'cloudRecord', [
          F.num('maxRecordingsGb', 'database', 1, 100000, { unit: 'unit.gb' }),
          F.custom('used', () => `<div class="row"><span class="row-label">${icon('database')}<span>${h(t('storage.used'))}</span></span><span class="row-control"><span>${h(t('storage.usedValue', { n: s.recordings ?? 0, size: formatBytes(s.recordingBytes ?? 0) }))}</span><span class="grow"></span>${button('go-recordings', 'chevronRight', t('action.details'))}</span></div>`),
          F.custom('toRetention', () => `<div class="row"><span class="row-label">${icon('hourglass')}<span>${h(t('page.retention'))}</span></span><span class="row-control"><span>${h(c.keepRecordingsDays ? t('storage.keptDays', { n: c.keepRecordingsDays }) : t('retention.forEver'))}</span><span class="grow"></span>${button('go-retention', 'chevronRight', t('action.details'))}</span></div>`),
        ], cfg),
        card('clipsDocs', 'tutorialVideo', [
          F.sw('clips', 'tutorialVideo'),
          F.num('maxClipMb', 'fileTransfer', 1, 4096, { unit: 'unit.mb', when: (x) => x.clips }),
          F.num('maxClipsGb', 'database', 1, 100000, { unit: 'unit.gb', when: (x) => x.clips }),
          F.custom('clipsUsed', () => `<div class="row"><span class="row-label">${icon('database')}<span>${h(t('storage.used'))}</span></span><span class="row-control"><span>${h(t('storage.clipsValue', { n: s.clips ?? 0, size: formatBytes(s.clipBytes ?? 0), docs: s.docs ?? 0 }))}</span><span class="grow"></span>${button('go-content', 'chevronRight', t('action.details'))}</span></div>`),
          F.sw('docs', 'notes'),
        ], cfg),
        databaseCard(app, cfg),
        card('dataFolder', 'folder', [F.custom('folder', () => `<div class="row"><span class="row-label">${icon('folder')}<span>${h(t('storage.folder'))}</span></span><span class="row-control"><code class="link" title="${h(s.dataDir ?? '')}">${h(s.dataDir ?? '—')}</code><span class="grow"></span>${app.desktop ? iconButton('open-folder', 'folderOpen', t('action.openFolder'), { value: s.dataDir ?? '' }) : ''}</span></div>`), F.note('note.dataFolder')], cfg, { wide: true }),
      ];
    case 'retention':
      return retentionCards(app, cfg, ui);
    case 'mail':
      return [
        card('smtp', 'mail', [
          F.text('smtpHost', 'server', { placeholder: 'cfg.smtpHost.placeholder' }),
          F.num('smtpPort', 'port', 0, 65535, { unit: 'unit.zeroDefault' }),
          F.sel('smtpSecurity', 'shieldLock', opt(['starttls', 'tls', 'none'], 'smtpSecurity')),
          F.text('smtpUser', 'user'),
          F.custom('smtpPw', () => secretRow('smtp', c.smtpPasswordSet, 'key')),
          F.text('smtpFrom', 'mail', { placeholder: 'cfg.smtpFrom.placeholder' }),
          F.note('note.smtp'),
        ], cfg, { extra: button('mail-test', 'mail', t('mail.test'), { disabled: !c.smtpHost, tip: t('mail.testTip') }) }),
        card('invites', 'calendar', [
          F.text('publicUrl', 'web', { placeholder: 'cfg.publicUrl.placeholder' }),
          F.num('reminderMinutes', 'clock', 0, 10080, { step: 5, unit: 'unit.minutesOff' }),
          F.note('note.invites'),
        ], cfg),
        card('push', 'sound', [F.sw('push', 'phone'), F.note('note.push')], cfg),
      ];
    case 'integrations':
      return [
        card('webhooks', 'link', [F.note('note.webhooks'), F.custom('hookList', () => webhooksHtml(cfg, c))], cfg, { wide: true, extra: button('add-webhook', 'plus', t('webhooks.add')) }),
        card('apiKeys', 'key', [F.note('note.apiKeys'), F.custom('keyList', () => apiKeysHtml(c))], cfg, { wide: true, extra: button('api-key-add', 'plus', t('apiKeys.add')) }),
        card('cluster', 'server', [
          F.text('clusterUrl', 'web', { placeholder: 'cfg.clusterUrl.placeholder' }),
          F.custom('clusterSecret', () => secretRow('cluster', c.clusterSecretSet, 'key')),
          F.sw('clusterBalance', 'speed'),
          F.custom('peerList', () => clusterHtml(app, cfg)),
          F.note('note.cluster'),
        ], cfg, { wide: true, extra: button('add-peer', 'plus', t('cluster.addPeer')) }),
      ];
    case 'phone':
      return [
        card('sip', 'phone', [
          F.num('sipPort', 'port', 0, 65535, { unit: 'unit.zeroOff' }),
          F.text('sipNumber', 'phone', { placeholder: 'cfg.sipNumber.placeholder', when: (x) => x.sipPort > 0 }),
          F.text('sipTrunk', 'dialOut', { placeholder: 'cfg.sipTrunk.placeholder', when: (x) => x.sipPort > 0 }),
          F.custom('sipState', () => `<div class="row"><span class="row-label">${icon('phoneBridge')}<span>${h(t('sip.state'))}</span></span><span class="row-control"><span class="badge ${s.sipPort ? 'ok' : 'info'}">${h(s.sipPort ? t('sip.listening', { port: s.sipPort }) : t('sip.off'))}</span></span></div>`),
        ], cfg),
        card('h323', 'camera', [
          F.num('h323Port', 'port', 0, 65535, { unit: 'unit.zeroOff' }),
          F.custom('h323State', () => `<div class="row"><span class="row-label">${icon('phoneBridge')}<span>${h(t('sip.state'))}</span></span><span class="row-control"><span class="badge ${s.h323Port ? 'ok' : 'info'}">${h(s.h323Port ? t('h323.listening', { port: s.h323Port }) : t('sip.off'))}</span></span></div>`),
          F.text('h323Gatekeeper', 'network', { placeholder: 'cfg.h323Gatekeeper.placeholder', when: (x) => x.h323Port > 0 }),
          F.text('h323Alias', 'identity', { placeholder: 'cfg.h323Alias.placeholder', when: (x) => x.h323Port > 0 && !!x.h323Gatekeeper }),
          F.custom('h323Ras', () => {
            if (!cfg.h323Port || !cfg.h323Gatekeeper) return '';
            const r = s.h323Ras || {};
            const st = r.status || 'off';
            const kind = st === 'registered' ? 'ok' : st === 'registering' ? 'info' : st === 'off' ? 'info' : 'warn';
            return `<div class="row"><span class="row-label">${icon('network')}<span>${h(t('h323.ras'))}</span></span><span class="row-control"><span class="badge ${kind}">${h(t(`h323.ras.${st}`, { id: r.endpointId || '', reason: r.reason || '' }))}</span></span></div>`;
          }),
        ], cfg),
        card('nat', 'network', [
          F.text('sipAddress', 'ipAddress', { placeholder: 'cfg.sipAddress.placeholder', when: (x) => x.sipPort > 0 || x.h323Port > 0 }),
          F.num('rtpPortMin', 'port', 0, 65535, { unit: 'unit.zeroAny', when: (x) => x.sipPort > 0 || x.h323Port > 0 }),
          F.num('rtpPortMax', 'port', 0, 65535, { unit: 'unit.zeroAny', when: (x) => x.sipPort > 0 || x.h323Port > 0 }),
          ...(rtpRangeBad(cfg) ? [F.note('note.rtpRange', 'warning')] : []),
          F.note('note.nat'),
        ], cfg),
        card('sipHow', 'info', [F.note('note.sipHow'), F.custom('sipExample', () => `<pre class="code-line">sip:&lt;${h(t('sip.code'))}&gt;*&lt;${h(t('sip.passcode'))}&gt;@${h(app.primaryAddress())}:${h(String(cfg.sipPort || 5060))}</pre>`), F.custom('h323Example', () => `<pre class="code-line">h323:&lt;${h(t('sip.code'))}&gt;*&lt;${h(t('sip.passcode'))}&gt;@${h(app.primaryAddress())}${(cfg.h323Port || 1720) === 1720 ? '' : `:${h(String(cfg.h323Port))}`}</pre>`)], cfg, { wide: true }),
      ];
    case 'ai':
      return [
        card('ai', 'aiSummary', [
          F.text('aiUrl', 'link', { placeholder: 'cfg.aiUrl.placeholder' }),
          F.text('aiModel', 'aiSummary', { placeholder: 'cfg.aiModel.placeholder' }),
          F.text('aiSttModel', 'captions', { placeholder: 'cfg.aiModel.placeholder' }),
          F.custom('aiKey', () => secretRow('aiKey', c.aiKeySet, 'key')),
          F.custom('aiTest', () => `<div class="row"><span class="row-label">${icon('play')}<span>${h(t('ai.test'))}</span></span><span class="row-control">${button('test-ai', 'play', t('ai.testNow'), { disabled: app.state.aiTesting })}<span class="muted ai-result" data-ai-result>${h(app.state.aiResult ?? '')}</span></span></div>`),
          F.note('note.ai'),
        ], cfg, { wide: true }),
      ];
    case 'startup':
      return [
        card('startup', 'startup', [
          F.custom('autostart', () => toggleRow('autostart', 'startup', Boolean(app.state.program?.autostart), app.desktop)),
          F.custom('startServer', () => toggleRow('startServer', 'serverStart', app.state.program?.startServer !== false, app.desktop)),
          ...(app.desktop ? [F.note('pref.trayNote')] : []),
          ...(app.desktop ? [] : [F.note('note.desktopOnly')]),
        ], cfg),
        card('headless', 'hostName', [F.note('note.headless'), F.custom('cmd', () => `<pre class="code-line">mymeetserver --port ${h(String(cfg.port))} --admin-password •••</pre>`)], cfg, { wide: true }),
      ];
    default:
      return [];
  }
}

const rtpRangeBad = (cfg) => !(cfg.rtpPortMin === 0 && cfg.rtpPortMax === 0) && !(cfg.rtpPortMin >= 1024 && cfg.rtpPortMax > cfg.rtpPortMin && cfg.rtpPortMax <= 65535);
/** The database engines the records can be kept in (server/src/db.rs KINDS). */
export const DB_KINDS = ['sqlite', 'mysql', 'mariadb', 'postgres', 'mssql'];
const DB_DEFAULT_PORT = { mysql: 3306, mariadb: 3306, postgres: 5432, mssql: 1433 };

/** The database: the engine, its connection settings (each engine keeps its own), what is in use now. */
function databaseCard(app, cfg) {
  const kind = DB_KINDS.includes(cfg.dbKind) ? cfg.dbKind : 'sqlite';
  const base = `dbConnections.${kind}`;
  const conn = getPath(cfg, base) ?? {};
  const fields = [F.sel('dbKind', 'database', opt(DB_KINDS, 'db.kind'))];
  if (kind === 'sqlite') {
    fields.push(F.text(`${base}.file`, 'file', { name: 'db.file', placeholder: 'db.file.placeholder' }));
  } else {
    fields.push(
      F.text(`${base}.host`, 'server', { name: 'db.host', placeholder: 'db.host.placeholder' }),
      F.num(`${base}.port`, 'port', 0, 65535, { name: 'db.port', unit: 'unit.zeroDefault' }),
      F.text(`${base}.database`, 'database', { name: 'db.database' }),
      F.text(`${base}.user`, 'user', { name: 'db.user' }),
      F.text(`${base}.password`, 'password', { name: 'db.password', password: true, placeholder: conn.passwordSet ? 'db.password.kept' : 'db.password.none' }),
      F.sw(`${base}.tls`, 'shieldLock', { name: 'db.tls' }),
      F.sw(`${base}.trustCert`, 'certificate', { name: 'db.trustCert', when: (x) => kind === 'mssql' || getPath(x, `${base}.tls`) }),
    );
  }
  const st = app.state.database;
  const engine = (k) => t(`db.kind.${k}`);
  const inUse = !st ? '—' : st.on ? st.version || engine(st.kind) : t('db.files');
  const pending = st && st.on && st.kind !== kind;
  fields.push(F.custom('dbStatus', () => `<div class="row" data-row="dbStatus" title="${h(st?.location ?? '')}">
      <span class="row-label">${icon('check')}<span>${h(t('db.inUse'))}</span></span>
      <span class="row-control"><span class="badge ${st?.error ? 'warn' : st?.on ? 'ok' : 'info'}" data-db-state>${icon(st?.error ? 'warning' : 'database')}<span>${h(inUse)}</span></span>
        <span class="muted db-records">${h(t('db.records', { n: st?.records?.length ?? 0 }))}</span>
        <span class="grow"></span>${button('db-test', 'plug', t('db.test'), { tip: t('db.testTip') })}</span>
    </div>
    <div class="row"><span class="row-label">${icon('folder')}<span>${h(t('db.location'))}</span></span><span class="row-control"><code class="link" title="${h(st?.location ?? '')}">${h(st?.location ?? '—')}</code></span></div>
    ${st?.error ? `<p class="page-note warn">${icon('warning')}<span>${h(t('db.lastError', { error: st.error }))}</span></p>` : ''}
    ${pending ? `<p class="page-note">${icon('info')}<span>${h(t('db.pending'))}</span></p>` : ''}`));
  fields.push(F.note(kind === 'sqlite' ? 'note.dbSqlite' : 'note.dbServer'));
  return card('database', 'database', fields, cfg, { wide: true, extra: kind === 'sqlite' ? '' : `<span class="muted">${h(t('db.defaultPort', { port: DB_DEFAULT_PORT[kind] }))}</span>` });
}

export const draftProblem = (cfg) => (cfg && rtpRangeBad(cfg) ? 'note.rtpRange' : '');

function toggleRow(key, glyph, on, enabled) {
  return `<div class="row" title="${h(t(`program.${key}.hint`))}"><span class="row-label">${icon(glyph)}<span>${h(t(`program.${key}`))}</span></span><span class="row-control"><label class="switch-wrap"><input type="checkbox" data-program="${key}" ${on ? 'checked' : ''} ${enabled ? '' : 'disabled'} aria-label="${h(t(`program.${key}`))}" /><span class="switch"></span></label></span></div>`;
}

function certificateHtml(app) {
  const s = app.state.status ?? {};
  return `<dl class="about-table identity">
      <dt>${icon('fingerprint')}<span>${h(t('cert.fingerprint'))}</span></dt><dd class="mono" data-fingerprint title="${h(s.fingerprint ?? '')}">${h(s.fingerprint ?? '—')}</dd>
      <dt>${icon('certificate')}<span>${h(t('cert.kind'))}</span></dt><dd>${h(t(s.customCertificate ? 'cert.custom' : 'cert.self'))}</dd>
    </dl>
    <div class="service-buttons">
      ${button('copy', 'copy', t('cert.copy'), { value: s.fingerprint ?? '' })}
      ${button('cert-import', 'importFile', t('cert.import'))}
      ${button('cert-new', 'refresh', t('cert.new'), { cls: 'danger' })}
    </div>
    <p class="page-note">${icon('info')}<span>${h(t('note.certificate'))}</span></p>`;
}

function iceHtml(cfg) {
  const list = cfg.iceServers ?? [];
  if (!list.length) return `<div class="row empty">${icon('network')}<span>${h(t('ice.none'))}</span></div>`;
  return `<div class="list-table ice">
    <div class="list-head"><span>${h(t('ice.urls'))}</span><span>${h(t('ice.username'))}</span><span>${h(t('ice.credential'))}</span><span></span></div>
    ${list.map((x, i) => `<div class="list-row">
      <span><input type="text" data-field="iceServers.${i}.urls" data-kind="text" value="${h(Array.isArray(x.urls) ? x.urls.join(' ') : x.urls ?? '')}" placeholder="turn:turn.example.org:3478" spellcheck="false" aria-label="${h(t('ice.urls'))}" /></span>
      <span><input type="text" data-field="iceServers.${i}.username" data-kind="text" value="${h(x.username ?? '')}" spellcheck="false" aria-label="${h(t('ice.username'))}" /></span>
      <span><input type="text" data-field="iceServers.${i}.credential" data-kind="text" value="${h(x.credential ?? '')}" spellcheck="false" aria-label="${h(t('ice.credential'))}" /></span>
      <span class="row-buttons">${iconButton('remove-ice', 'trash', t('action.remove'), { value: i, cls: 'danger' })}</span>
    </div>`).join('')}
  </div>`;
}

/** The webhooks: an address, the events it gets (empty: all), on/off; a saved one can be tried. */
function webhooksHtml(cfg, saved) {
  const list = cfg.webhooks ?? [];
  if (!list.length) return `<div class="row empty">${icon('link')}<span>${h(t('webhooks.none'))}</span></div>`;
  const savedIds = new Set((saved.webhooks ?? []).map((w) => w.id));
  return `<div class="list-table hooks">
    <div class="list-head"><span>${h(t('webhooks.url'))}</span><span>${h(t('webhooks.events'))}</span><span>${h(t('webhooks.on'))}</span><span></span></div>
    ${list.map((w, i) => `<div class="list-row ${w.on === false ? 'off' : ''}">
      <span><input type="text" data-field="webhooks.${i}.url" data-kind="text" value="${h(w.url ?? '')}" placeholder="https://example.org/hooks/meetings" spellcheck="false" aria-label="${h(t('webhooks.url'))}" /></span>
      <span><input type="text" data-field="webhooks.${i}.events" data-kind="text" value="${h(Array.isArray(w.events) ? w.events.filter((e) => e !== '*').join(', ') : w.events ?? '')}" placeholder="${h(t('webhooks.allEvents'))}" spellcheck="false" title="${h(t('webhooks.eventsTip'))}" aria-label="${h(t('webhooks.events'))}" /></span>
      <span><label class="switch-wrap"><input type="checkbox" data-field="webhooks.${i}.on" data-kind="bool" ${w.on !== false ? 'checked' : ''} aria-label="${h(t('webhooks.on'))}" /><span class="switch"></span></label></span>
      <span class="row-buttons">${w.secret ? iconButton('copy', 'key', t('webhooks.copySecret'), { value: w.secret }) : ''}${iconButton('test-webhook', 'play', t('webhooks.test'), { value: w.id ?? '', disabled: !savedIds.has(w.id) })}${iconButton('remove-webhook', 'trash', t('action.remove'), { value: i, cls: 'danger' })}</span>
    </div>`).join('')}
  </div>`;
}

/** The API keys (made and removed at once, not through Apply): name, what it may do, its first letters. */
function apiKeysHtml(c) {
  const list = c.apiKeys ?? [];
  if (!list.length) return `<div class="row empty">${icon('key')}<span>${h(t('apiKeys.none'))}</span></div>`;
  return `<div class="list-table keys">
    <div class="list-head"><span>${h(t('apiKeys.name'))}</span><span>${h(t('apiKeys.scope'))}</span><span>${h(t('apiKeys.prefix'))}</span><span>${h(t('apiKeys.created'))}</span><span></span></div>
    ${list.map((k) => `<div class="list-row">
      <span class="cell-main">${icon('key')}<b>${h(k.name)}</b></span>
      <span><span class="badge ${k.scope === 'write' ? 'warn' : 'info'}">${h(t(`apiKeys.scope.${k.scope}`))}</span></span>
      <span class="mono">${h(k.prefix)}…</span>
      <span class="muted">${h(when(k.createdAt))}</span>
      <span class="row-buttons">${iconButton('api-key-delete', 'trash', t('apiKeys.delete'), { value: k.id, cls: 'danger' })}</span>
    </div>`).join('')}
  </div>`;
}

/** The other servers of the cluster: their address and certificate fingerprint, and how each answers. */
function clusterHtml(app, cfg) {
  const list = cfg.clusterPeers ?? [];
  const seen = app.state.cluster?.peers ?? [];
  const me = app.state.cluster;
  const own = me ? `<div class="row"><span class="row-label">${icon('fingerprint')}<span>${h(t('cluster.own'))}</span></span><span class="row-control"><code class="link" title="${h(me.fingerprint ?? '')}">${h(me.url || '—')}</code><span class="grow"></span>${iconButton('copy', 'copy', t('cluster.copyOwn'), { value: JSON.stringify({ url: me.url, fingerprint: me.fingerprint }) })}</span></div>` : '';
  if (!list.length) return `${own}<div class="row empty">${icon('server')}<span>${h(t('cluster.none'))}</span></div>`;
  return `${own}<div class="list-table peers">
    <div class="list-head"><span>${h(t('cluster.url'))}</span><span>${h(t('cluster.fingerprint'))}</span><span>${h(t('cluster.state'))}</span><span></span></div>
    ${list.map((p, i) => {
      const v = seen.find((x) => x.url === p.url);
      const state = !v ? `<span class="badge info">${h(t('cluster.waiting'))}</span>` : v.ok ? `<span class="badge ok" title="${h(v.name ?? '')}">${h(t('cluster.ok', { people: v.people ?? 0, meetings: v.meetings ?? 0 }))}</span>` : `<span class="badge warn" title="${h(v.error ?? '')}">${h(t('cluster.down'))}</span>`;
      return `<div class="list-row">
      <span><input type="text" data-field="clusterPeers.${i}.url" data-kind="text" value="${h(p.url ?? '')}" placeholder="https://meet2.example.org:47800" spellcheck="false" aria-label="${h(t('cluster.url'))}" /></span>
      <span><input type="text" data-field="clusterPeers.${i}.fingerprint" data-kind="text" value="${h(p.fingerprint ?? '')}" placeholder="AB:CD:…" spellcheck="false" aria-label="${h(t('cluster.fingerprint'))}" /></span>
      <span>${state}</span>
      <span class="row-buttons">${iconButton('remove-peer', 'trash', t('action.remove'), { value: i, cls: 'danger' })}</span>
    </div>`;
    }).join('')}
  </div>`;
}

/** The addresses others use: the join page and the admin console, at each address of this computer. */
function addressesHtml(app) {
  const s = app.state.status ?? {};
  const port = s.port ?? app.state.config?.port ?? 47800;
  const list = (s.addresses ?? []).filter((a) => (s.public === false ? a.startsWith('127.') || a === '::1' : true));
  if (!list.length) return `<div class="row empty">${h(t('dash.noAddress'))}</div>`;
  return `<div class="address-list">${list.map((a) => {
    const hostPart = a.includes(':') ? `[${a}]` : a;
    const url = `https://${hostPart}:${port}/`;
    return `<div class="address-row"><span class="addr-ip mono" title="${h(url)}">${h(url)}</span><span class="muted addr-if">${h(a.startsWith('127.') || a === '::1' ? t('dash.thisComputer') : '')}</span>${iconButton('copy', 'copyAddress', t('action.copy'), { value: url })}${iconButton('open-url', 'globe', t('action.openBrowser'), { value: url, disabled: !s.listening })}</div>`;
  }).join('')}</div>`;
}

// ───────────────────────── overview pages

const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
};
export const uptime = ago;
const when = (ms) => (ms ? new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const minutes = (a, b) => Math.max(1, Math.round((b - a) / 60000));

/** What may need attention: shown on the dashboard with a button that goes to the page that fixes it. */
export function checks(app) {
  const s = app.state.status ?? {};
  const c = app.state.config ?? {};
  const list = [];
  if (!s.listening) list.push(['stopped', 'dashboard', 'serverStop']);
  if (app.state.adminDefault) list.push(['adminDefault', 'security', 'admin']);
  if (c.createPolicy === 'password' && !c.createPasswordSet) list.push(['noCreatePassword', 'security', 'password']);
  if (c.public === false) list.push(['localOnly', 'server', 'lock']);
  if (!s.webClient) list.push(['noWebClient', 'server', 'web']);
  if ((s.recordingBytes ?? 0) > (c.maxRecordingsGb ?? 20) * 1024 ** 3 * 0.9) list.push(['recordingsFull', 'storage', 'database']);
  return list;
}

function dashboardHtml(app) {
  const s = app.state.status ?? {};
  const running = Boolean(s.listening);
  const warnings = checks(app).filter(([k]) => k !== 'stopped');
  const layout = normalizeDashLayout(app.state.settings.dashLayout);
  const grip = gripHtml(icon('grip'), h(t('dash.resizeCard')));
  const cards = {
    status: `<section class="page-card status-card ${running ? 'on' : 'off'}" data-card="status" ${cardAttrs(layout, 'status')}>
      <h3>${icon('server')}<span>${h(t('card.status'))}</span><span class="grow"></span>
        <span class="badge ${running ? 'ok' : 'warn'}" data-server-state="${running ? 'running' : 'stopped'}">${icon(running ? 'serverStart' : 'serverStop')}<span>${h(t(running ? 'status.running' : 'status.stopped'))}</span></span></h3>
      <dl class="about-table">
        <dt>${icon('hostName')}<span>${h(t('dash.name'))}</span></dt><dd title="${h(s.name ?? '')}">${h(s.name ?? '—')}</dd>
        <dt>${icon('port')}<span>${h(t('dash.port'))}</span></dt><dd>${running ? h(String(s.port ?? '')) : '—'}</dd>
        <dt>${icon('phone')}<span>${h(t('dash.sip'))}</span></dt><dd>${running && s.sipPort ? h(String(s.sipPort)) : '—'}</dd>
        <dt>${icon('camera')}<span>${h(t('dash.h323'))}</span></dt><dd>${running && s.h323Port ? h(String(s.h323Port)) : '—'}</dd>
        <dt>${icon('clock')}<span>${h(t('dash.uptime'))}</span></dt><dd data-uptime>${running && s.startedAt ? ago(s.startedAt) : '—'}</dd>
        <dt>${icon('tag')}<span>${h(t('about.version'))}</span></dt><dd>${h(s.version ?? '—')}</dd>
        <dt>${icon('aiSummary')}<span>${h(t('dash.ai'))}</span></dt><dd>${h(t(s.ai ? 'dash.aiOn' : 'dash.aiBuiltIn'))}</dd>
      </dl>
      <div class="card-actions">
        ${running
          ? `<button class="button" data-command="stop">${icon('serverStop')}<span>${h(t('action.stop'))}</span></button><button class="button" data-command="restart">${icon('serverRestart')}<span>${h(t('action.restart'))}</span></button>`
          : `<button class="button primary" data-command="start">${icon('serverStart')}<span>${h(t('action.start'))}</span></button>`}
      </div>
    ${grip}</section>`,
    numbers: `<section class="page-card" data-card="numbers" ${cardAttrs(layout, 'numbers')}>
      <h3>${icon('stats')}<span>${h(t('card.numbers'))}</span></h3>
      <div class="dash-numbers">
        ${number('meetingInfo', s.meetings ?? 0, 'dash.meetings', 'meetings')}
        ${number('users', s.people ?? 0, 'dash.people', 'meetings')}
        ${number('link', s.clients ?? 0, 'dash.clients', 'connections')}
        ${number('schedule', s.scheduled ?? 0, 'dash.scheduled', 'scheduled')}
        ${number('cloudRecord', s.recordings ?? 0, 'dash.recordings', 'recordings', formatBytes(s.recordingBytes ?? 0))}
      </div>
    ${grip}</section>`,
    addresses: `<section class="page-card" data-card="addresses" ${cardAttrs(layout, 'addresses')}>
      <h3>${icon('ipAddress')}<span>${h(t('card.addresses'))}</span></h3>
      ${addressesHtml(app)}
      <dl class="about-table identity"><dt>${icon('fingerprint')}<span>${h(t('cert.fingerprint'))}</span></dt><dd class="mono" title="${h(s.fingerprint ?? '')}">${h(s.fingerprint ?? '—')}</dd></dl>
    ${grip}</section>`,
    checks: `<section class="page-card" data-card="checks" ${cardAttrs(layout, 'checks')}>
      <h3>${icon(warnings.length ? 'warning' : 'accept')}<span>${h(t('card.checks'))}</span></h3>
      ${warnings.length ? warnings.map(([key, page, glyph]) => `<div class="check-item warn" data-check="${key}">${icon(glyph)}<span>${h(t(`check.${key}`))}</span><span class="grow"></span><button class="button small" data-page-go="${page}">${icon('chevronRight')}<span>${h(t('action.fix'))}</span></button></div>`).join('')
        : `<div class="check-item ok">${icon('accept')}<span>${h(t('check.allGood'))}</span></div>`}
    ${grip}</section>`,
    dashMeetings: `<section class="page-card wide" data-card="dashMeetings" ${cardAttrs(layout, 'dashMeetings')}>
      <h3>${icon('meetingInfo')}<span>${h(t('card.meetings'))}</span><span class="grow"></span><button class="button small" data-page-go="meetings">${icon('chevronRight')}<span>${h(t('action.details'))}</span></button></h3>
      ${meetingsTable(app, true)}
    ${grip}</section>`,
  };
  return `<div class="dash-grid">${layout.order.map((id) => cards[id]).join('')}</div>`;
}

const number = (glyph, n, key, page, sub = '') => `<button class="dash-number" data-page-go="${page}" title="${h(t(key))}">${icon(glyph, 'icon big')}<b>${h(String(n))}</b><span>${h(t(key))}</span>${sub ? `<small class="muted">${h(sub)}</small>` : ''}</button>`;

export function meetingsTable(app, compact = false) {
  const list = app.state.meetings;
  if (!list.length) return `<div class="row empty">${icon('meetingInfo')}<span>${h(t('meetings.none'))}</span></div>`;
  return `<div class="list-table meetings ${compact ? 'compact' : ''}">
    <div class="list-head"><span>${h(t('col.meeting'))}</span><span>${h(t('col.code'))}</span><span>${h(t('col.people'))}</span><span>${h(t('col.state'))}</span><span>${h(t('col.time'))}</span><span></span></div>
    ${list.map((m) => {
      const present = m.people.filter((p) => !p.waiting).length;
      const waiting = m.people.length - present;
      const marks = [m.locked ? `<span class="chip" title="${h(t('meeting.locked'))}">${icon('lock')}</span>` : '', m.hasPasscode ? `<span class="chip" title="${h(t('meeting.passcode'))}">${icon('password')}</span>` : '', m.recording ? `<span class="chip rec" title="${h(t('meeting.recording'))}">${icon('record')}</span>` : '', m.live ? `<span class="chip live" title="${h(t('meeting.live'))}">${icon('liveStream')}</span>` : '', m.breakout ? `<span class="chip" title="${h(t('meeting.breakout'))}">${icon('breakout')}</span>` : ''].join('');
      return `<div class="list-row meeting-row ${app.state.selected?.kind === 'meeting' && app.state.selected.id === m.code ? 'selected' : ''}" data-select="meeting" data-value="${h(m.code)}" tabindex="0">
      <span class="name-cell" title="${h(m.title)}">${icon(m.scheduled ? 'schedule' : 'meetingInfo')}<b>${h(m.title || m.code)}</b></span>
      <span class="mono">${h(m.code)}</span>
      <span>${present}${waiting ? ` <small class="muted">+${waiting} ${h(t('meeting.waitingShort'))}</small>` : ''}</span>
      <span class="chips">${marks || '<span class="muted">—</span>'}</span>
      <span data-since="${m.startedAt}">${ago(m.startedAt)}</span>
      <span class="row-buttons">
        ${compact ? '' : iconButton('attendance', 'attendance', t('action.attendance'), { value: `${m.code}|${m.startedAt}` })}
        ${iconButton('end-meeting', 'endCall', t('action.endMeeting'), { value: m.code, cls: 'danger' })}
      </span>
    </div>`;
    }).join('')}
  </div>`;
}

/** A meeting's own buttons: its picture and sound in this window, and its recording on the server. */
export function roomButtons(app, m) {
  const on = app.watching() === m.code;
  return `<button class="button small ${on ? 'primary' : ''}" data-page-action="room-watch" data-value="${h(m.code)}" aria-pressed="${on}" ${m.e2ee ? 'disabled' : ''} title="${h(t(m.e2ee ? 'error.watch.e2ee' : 'watch.tip'))}">${icon(on ? 'cameraOff' : 'viewer')}<span>${h(t(on ? 'watch.hide' : 'watch.show'))}</span></button>
    <button class="button small ${m.serverRecording ? 'danger' : ''}" data-page-action="room-record" data-value="${h(m.code)}" aria-pressed="${Boolean(m.serverRecording)}" ${m.e2ee ? 'disabled' : ''} title="${h(t(m.e2ee ? 'error.e2ee.off' : 'record.tip'))}">${icon(m.serverRecording ? 'recordStop' : 'record')}<span>${h(t(m.serverRecording ? 'record.stop' : 'record.start'))}</span></button>`;
}

function meetingsPageHtml(app) {
  return `<div class="page-cards one">
    <section class="page-card wide" data-card="meetings">
      <h3>${icon('meetingInfo')}<span>${h(t('card.meetings'))}</span><span class="nav-count">${app.state.meetings.length}</span><span class="grow"></span>
        <button class="button small danger" data-command="endAll" ${app.state.meetings.length ? '' : 'disabled'}>${icon('endCall')}<span>${h(t('action.endAll'))}</span></button></h3>
      ${meetingsTable(app)}
    </section>
    ${app.state.meetings.map((m) => `<section class="page-card wide" data-card="people-${h(m.code)}"><h3>${icon('users')}<span>${h(t('meeting.peopleOf', { title: m.title || m.code }))}</span><span class="nav-count">${m.people.length}</span>${m.serverRecording ? `<span class="badge bad">${icon('record')}${h(t('meeting.recording'))}</span>` : ''}<span class="grow"></span>${roomButtons(app, m)}</h3>
      ${app.watching() === m.code ? '<div data-room-screen></div>' : ''}${peopleTable(m)}</section>`).join('')}
  </div>`;
}

const ROLE_ICONS = { host: 'crown', cohost: 'cohost', participant: 'user', viewer: 'viewer' };
const DEVICE_ICONS = { web: 'web', phone: 'phone', desktop: 'monitor' };

function peopleTable(m) {
  if (!m.people.length) return `<div class="row empty">${h(t('meeting.nobody'))}</div>`;
  return `<div class="list-table people">
    <div class="list-head"><span>${h(t('col.name'))}</span><span>${h(t('col.role'))}</span><span>${h(t('col.address'))}</span><span>${h(t('col.media'))}</span><span>${h(t('col.time'))}</span><span></span></div>
    ${m.people.map((p) => `<div class="list-row ${p.waiting ? 'off' : ''}">
      <span class="name-cell" title="${h(p.name)}">${icon(DEVICE_ICONS[p.device] ?? 'monitor')}<b>${h(p.name)}</b>${p.waiting ? ` <small class="badge warn">${h(t('meeting.waiting'))}</small>` : ''}</span>
      <span>${icon(ROLE_ICONS[p.role] ?? 'user')}${h(t(`role.${p.role}`, null, p.role))}</span>
      <span class="mono" title="${h(p.address)}">${h(p.address)}</span>
      <span class="media-cell">${icon(p.audio ? 'mic' : 'micOff', `icon ${p.audio ? '' : 'off'}`)}${icon(p.video ? 'camera' : 'cameraOff', `icon ${p.video ? '' : 'off'}`)}${p.screen ? icon('screenShare') : ''}</span>
      <span data-since="${p.joinedAt}">${ago(p.joinedAt)}</span>
      <span class="row-buttons">${iconButton('kick', 'disconnect', t('action.remove'), { value: p.id, cls: 'danger' })}</span>
    </div>`).join('')}
  </div>`;
}

export function connectionsTable(app, compact = false) {
  const list = app.state.clients;
  if (!list.length) return `<div class="row empty">${icon('users')}<span>${h(t('connections.none'))}</span></div>`;
  const meetingTitle = (code) => app.state.meetings.find((m) => m.code === code)?.title || code;
  return `<div class="list-table connections ${compact ? 'compact' : ''}">
    <div class="list-head"><span>${h(t('col.name'))}</span><span>${h(t('col.address'))}</span><span>${h(t('col.device'))}</span><span>${h(t('col.meeting'))}</span><span>${h(t('col.time'))}</span><span></span></div>
    ${list.map((c) => `<div class="list-row ${app.state.selected?.kind === 'client' && app.state.selected.id === c.id ? 'selected' : ''}" data-select="client" data-value="${c.id}" tabindex="0">
      <span class="name-cell" title="${h(c.name)}">${icon(DEVICE_ICONS[c.device] ?? 'monitor')}<b>${h(c.name || '—')}</b></span>
      <span class="mono" title="${h(c.address)}">${h(c.address)}</span>
      <span>${h(t(`device.${c.device || 'desktop'}`, null, c.device || '—'))}</span>
      <span title="${h(c.meeting ?? '')}">${c.meeting ? h(meetingTitle(c.meeting)) : '<span class="muted">—</span>'}</span>
      <span data-since="${c.connectedAt}">${ago(c.connectedAt)}</span>
      <span class="row-buttons">${iconButton('kick', 'disconnect', t('action.disconnect'), { value: c.id, cls: 'danger' })}</span>
    </div>`).join('')}
  </div>`;
}

function connectionsPageHtml(app) {
  return `<div class="page-cards one"><section class="page-card wide" data-card="connections">
    <h3>${icon('users')}<span>${h(t('card.connections'))}</span><span class="nav-count">${app.state.clients.length}</span></h3>
    ${connectionsTable(app)}
    <p class="page-note">${icon('info')}<span>${h(t('note.connections'))}</span></p></section></div>`;
}

const REPEAT_ICONS = { none: 'calendar', daily: 'refresh', weekly: 'calendar', monthly: 'calendar', always: 'link' };

function scheduledPageHtml(app) {
  const list = app.state.scheduled;
  return `<div class="page-cards one"><section class="page-card wide" data-card="scheduled">
    <h3>${icon('schedule')}<span>${h(t('card.scheduled'))}</span><span class="nav-count">${list.length}</span></h3>
    ${list.length ? `<div class="list-table scheduled">
      <div class="list-head"><span>${h(t('col.meeting'))}</span><span>${h(t('col.code'))}</span><span>${h(t('col.start'))}</span><span>${h(t('col.repeat'))}</span><span>${h(t('col.owner'))}</span><span></span></div>
      ${list.map((m) => `<div class="list-row">
        <span class="name-cell" title="${h(m.title)}">${icon('schedule')}<b>${h(m.title || m.code)}</b>${m.hasPasscode ? icon('password') : ''}</span>
        <span class="mono">${h(m.code)}</span>
        <span>${h(m.repeat === 'always' ? t('repeat.always') : when(m.start))} · ${h(t('unit.minutesN', { n: m.minutes }))}</span>
        <span>${icon(REPEAT_ICONS[m.repeat] ?? 'calendar')}${h(t(`repeat.${m.repeat || 'none'}`, null, m.repeat))}</span>
        <span>${h(m.owner || '—')}</span>
        <span class="row-buttons">${iconButton('copy', 'copyLink', t('action.copyLink'), { value: app.joinLink(m.code) })}${iconButton('unschedule', 'trash', t('action.unschedule'), { value: m.code, cls: 'danger' })}</span>
      </div>`).join('')}</div>` : `<div class="row empty">${icon('calendar')}<span>${h(t('scheduled.none'))}</span></div>`}
    <p class="page-note">${icon('info')}<span>${h(t('note.scheduled'))}</span></p></section></div>`;
}

function historyPageHtml(app) {
  const list = app.state.history;
  const q = app.state.historyFilter.toLowerCase();
  const shown = list.filter((f) => !q || `${f.title} ${f.code}`.toLowerCase().includes(q));
  return `<div class="page-cards one"><section class="page-card wide" data-card="history">
    <h3>${icon('recent')}<span>${h(t('card.history'))}</span><span class="nav-count">${list.length}</span><span class="grow"></span>
      <span class="search-box compact">${icon('search')}<input type="search" data-history-search value="${h(app.state.historyFilter)}" placeholder="${h(t('history.search'))}" aria-label="${h(t('history.search'))}" /></span>
      ${button('clear-history', 'clearHistory', t('action.clearHistory'), { cls: 'danger', disabled: !list.length })}</h3>
    ${shown.length ? `<div class="list-table history">
      <div class="list-head"><span>${h(t('col.meeting'))}</span><span>${h(t('col.code'))}</span><span>${h(t('col.start'))}</span><span>${h(t('col.length'))}</span><span>${h(t('col.people'))}</span><span></span></div>
      ${shown.map((f) => `<div class="list-row">
        <span class="name-cell" title="${h(f.title)}">${icon('meetingInfo')}<b>${h(f.title || f.code)}</b></span>
        <span class="mono">${h(f.code)}</span>
        <span>${h(when(f.startedAt))}</span>
        <span>${h(t('unit.minutesN', { n: minutes(f.startedAt, f.endedAt) }))}</span>
        <span>${h(String(f.people))}</span>
        <span class="row-buttons">
          ${iconButton('summary', 'aiSummary', t('action.summary'), { value: `${f.code}|${f.startedAt}`, disabled: !f.hasSummary })}
          ${iconButton('polls', 'poll', t('action.polls'), { value: `${f.code}|${f.startedAt}`, disabled: !f.hasPolls })}
          ${iconButton('attendance', 'attendance', t('action.attendance'), { value: `${f.code}|${f.startedAt}` })}
          ${iconButton('delete-history', 'trash', t('action.delete'), { value: `${f.code}|${f.startedAt}`, cls: 'danger' })}
        </span>
      </div>`).join('')}</div>` : `<div class="row empty">${icon('recent')}<span>${h(t(list.length ? 'history.noMatch' : 'history.none'))}</span></div>`}
    </section></div>`;
}

function recordingsPageHtml(app) {
  const list = app.state.recordings;
  const total = list.reduce((sum, r) => sum + (r.bytes ?? 0), 0);
  return `<div class="page-cards one"><section class="page-card wide" data-card="recordings">
    <h3>${icon('cloudRecord')}<span>${h(t('card.recordings'))}</span><span class="nav-count">${list.length}</span><span class="muted">${h(formatBytes(total))}</span><span class="grow"></span>
      ${app.desktop && list.length ? button('open-folder', 'folderOpen', t('action.openFolder'), { value: list[0].folder }) : ''}</h3>
    ${list.length ? `<div class="list-table recordings">
      <div class="list-head"><span>${h(t('col.meeting'))}</span><span>${h(t('col.start'))}</span><span>${h(t('col.length'))}</span><span>${h(t('col.size'))}</span><span>${h(t('col.by'))}</span><span></span></div>
      ${list.map((r) => `<div class="list-row">
        <span class="name-cell" title="${h(`${r.title} · ${r.code}`)}">${icon(r.live ? 'liveDot' : 'cloudRecord')}<b>${h(r.title || r.code)}</b></span>
        <span>${h(when(r.startedAt))}</span>
        <span>${r.live ? `<span class="badge danger">${h(t('recordings.live'))}</span>` : h(t('unit.minutesN', { n: minutes(r.startedAt, r.endedAt) }))}</span>
        <span>${h(formatBytes(r.bytes))}</span>
        <span>${h(r.by || '—')}</span>
        <span class="row-buttons">
          ${app.desktop ? iconButton('open-path', 'play', t('action.play'), { value: r.file, disabled: r.live }) : iconButton('download', 'download', t('action.download'), { value: r.url, disabled: r.live })}
          ${iconButton('download-text', 'transcript', t('action.transcript'), { value: r.textUrl, disabled: r.live })}
          ${iconButton('recording-files', 'captions', t('action.recordingFiles'), { value: r.id, disabled: r.live || !(r.srtUrl || r.chaptersUrl) })}
          ${iconButton('copy', 'linkCopy', t('action.copyLink'), { value: app.serverUrl(r.url) })}
          ${iconButton('delete-recording', 'trash', t('action.delete'), { value: r.id, cls: 'danger', disabled: r.live })}
        </span>
      </div>`).join('')}</div>` : `<div class="row empty">${icon('cloudRecord')}<span>${h(t('recordings.none'))}</span></div>`}
    <p class="page-note">${icon('info')}<span>${h(t('note.recordings'))}</span></p></section></div>`;
}

/** The accounts: who may sign in to the meeting app (and start meetings, when the settings say so). */
function usersPageHtml(app) {
  const c = app.state.config ?? {};
  const list = app.state.users ?? [];
  const policy = `<span class="badge ${c.accounts === 'required' ? 'ok' : 'info'}">${icon(c.accounts === 'required' ? 'shieldLock' : 'users')}<span>${h(t(`accountsPolicy.${c.accounts ?? 'on'}`))}</span></span>`;
  const rows = list.map((u) => `<div class="list-row user-row ${u.disabled ? 'off' : ''}" data-user="${h(u.id)}">
      <span class="cell-main">${icon(u.role === 'admin' ? 'crown' : 'user')}<b class="mono">${h(u.login || u.email)}</b>${u.twoFactor ? `<i class="mark" title="${h(t('users.twoFactor'))}">${icon('shieldLock')}</i>` : ''}${u.directory ? `<i class="mark" title="${h(t('users.directory'))}">${icon('network')}</i>` : ''}</span>
      <span title="${h(u.name)}">${h(u.name || '—')}</span>
      <span class="muted" title="${h(u.email)}">${h(u.email || '—')}</span>
      <span>${h(t(`users.role.${u.role}`))}</span>
      <span><span class="badge ${u.disabled ? 'warn' : 'ok'}">${h(t(u.disabled ? 'users.off' : 'users.on'))}</span></span>
      <span class="muted">${u.lastLogin ? h(new Date(u.lastLogin).toLocaleString(getLanguage())) : '—'}</span>
      <span class="row-buttons">${u.twoFactor ? iconButton('user-reset-2fa', 'lockOpen', t('users.resetTwoFactor'), { value: u.id }) : ''}${iconButton('user-edit', 'edit', t('users.edit'), { value: u.id })}${iconButton('user-delete', 'trash', t('users.delete'), { value: u.id, cls: 'danger' })}</span>
    </div>`).join('');
  return `<div class="page-cards"><section class="page-card wide" data-card="users">
      <h3>${icon('user')}<span>${h(t('users.title'))}</span><span class="nav-count">${list.length}</span><span class="grow"></span>${policy}${button('user-add', 'userAdd', t('users.add'))}</h3>
      ${list.length ? `<div class="list-table users"><div class="list-head"><span>${h(t('users.login'))}</span><span>${h(t('users.name'))}</span><span>${h(t('users.email'))}</span><span>${h(t('users.role'))}</span><span>${h(t('col.state'))}</span><span>${h(t('users.lastLogin'))}</span><span></span></div>${rows}</div>`
        : `<div class="row empty">${icon('user')}<span>${h(t('users.none'))}</span></div>`}
      <p class="page-note">${icon('info')}<span>${h(t('note.users'))}</span></p>
    </section></div>`;
}

/** The page's HTML (header, then its cards). */
export function pageHtml(app, id) {
  const page = pageById(id);
  const cfg = app.state.draft;
  let body = '';
  if (id === 'dashboard') body = dashboardHtml(app);
  else if (id === 'meetings') body = meetingsPageHtml(app);
  else if (id === 'connections') body = connectionsPageHtml(app);
  else if (id === 'scheduled') body = scheduledPageHtml(app);
  else if (id === 'history') body = historyPageHtml(app);
  else if (id === 'recordings') body = recordingsPageHtml(app);
  else if (id === 'users') body = usersPageHtml(app);
  else if (id === 'groups') body = groupsPageHtml(app, ui);
  else if (id === 'content') body = contentPageHtml(app, ui);
  else if (id === 'surveys') body = surveysPageHtml(app, ui);
  else if (!cfg) body = `<div class="row empty">${h(t('status.loading'))}</div>`;
  else body = `<div class="page-cards">${settingsCards(app, id, cfg).join('')}</div>`;
  const settingsFoot = page.group === 'settings' ? `<div class="page-foot ${app.state.dirty ? 'dirty' : ''}">
      <span class="page-foot-text">${icon(app.state.dirty ? 'edit' : 'check')}<span>${h(t(app.state.dirty ? 'settings.unsaved' : 'settings.saved'))}</span></span>
      <span class="grow"></span>
      <button class="button" data-command="defaultsPage" title="${h(t('action.defaultsPage'))}" ${PAGE_KEYS[id]?.length ? '' : 'disabled'}>${icon('refresh')}<span>${h(t('action.defaultsPage'))}</span></button>
      <button class="button" data-command="revert" title="${h(t('action.revert'))}" ${app.state.dirty ? '' : 'disabled'}>${icon('undo')}<span>${h(t('action.revert'))}</span></button>
      <button class="button primary" data-command="apply" title="${h(t('action.apply'))}" ${app.state.dirty ? '' : 'disabled'}>${icon('save')}<span>${h(t('action.apply'))}</span></button>
    </div>` : '';
  return `<div class="page" data-page="${id}">
    <header class="page-head">${icon(page.glyph)}<div class="page-title"><h2>${h(t(`page.${id}`))}</h2><p>${h(t(`page.${id}.desc`))}</p></div>${id === 'dashboard' ? `<span class="grow"></span><button class="button" data-page-action="dash-reset" title="${h(t('dash.resetLayoutTip'))}">${icon('layout')}<span>${h(t('dash.resetLayout'))}</span></button>` : ''}</header>
    <div class="page-scroll">${body}</div>
    ${settingsFoot}
  </div>`;
}
