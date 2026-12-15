// The pages Groups and Surveys, and the Security page's cards for the two-step sign-in, the directory
// (LDAP) and account provisioning (SCIM). pages.js gives its own row and button makers (`ui`).
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { FEATURES } from './dialogs-plus.js';

const h = escapeHtml;
const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** What a group's policy does, as short labels. */
function policyChips(p) {
  const chips = FEATURES.filter(([k]) => p[k] === false).map(([k]) => [t('groups.no', { what: t(`groups.${k}`) }), 'warn']);
  if (p.twoFactor) chips.push([t('groups.twoFactor'), 'ok']);
  if (p.maxPeople) chips.push([t('groups.upToPeople', { n: p.maxPeople }), 'info']);
  if (p.maxMinutes) chips.push([t('groups.upToMinutes', { n: p.maxMinutes }), 'info']);
  const fixed = Object.keys(p.settings ?? {});
  if (fixed.length) chips.push([t('groups.fixedN', { n: fixed.length }), 'info', fixed.map((k) => t(`setting.${k}`)).join(', ')]);
  return chips.length ? chips.map(([text, kind, tip]) => `<span class="badge ${kind}" title="${h(tip ?? text)}">${h(text)}</span>`).join('') : `<span class="muted">${h(t('groups.noLimits'))}</span>`;
}

export function groupsPageHtml(app, ui) {
  const list = app.state.groups ?? [];
  return `<div class="page-cards one"><section class="page-card wide" data-card="groups">
    <h3>${icon('users')}<span>${h(t('groups.title'))}</span><span class="nav-count">${list.length}</span><span class="grow"></span>${ui.button('group-add', 'plus', t('groups.add'))}</h3>
    ${list.length ? `<div class="list-table groups"><div class="list-head"><span>${h(t('groups.name'))}</span><span>${h(t('groups.members'))}</span><span>${h(t('groups.policy'))}</span><span></span></div>
      ${list.map((g) => `<div class="list-row" data-group="${h(g.id)}">
        <span class="name-cell" title="${h(g.name)}">${icon(g.external || g.followLdap ? 'network' : 'users')}<b>${h(g.name)}</b></span>
        <span>${h(t('unit.peopleN', { n: g.members.length }))}</span>
        <span class="group-chips">${policyChips(g.policy)}</span>
        <span class="row-buttons">${ui.iconButton('group-edit', 'edit', t('groups.edit'), { value: g.id })}${ui.iconButton('group-delete', 'trash', t('groups.delete'), { value: g.id, cls: 'danger' })}</span>
      </div>`).join('')}</div>` : `<div class="row empty">${icon('users')}<span>${h(t('groups.none'))}</span></div>`}
    <p class="page-note">${icon('info')}<span>${h(t('note.groups'))}</span></p></section></div>`;
}

/** One question's answers: a bar per option, the stars' average, or the texts. */
function questionHtml(q, answers) {
  const values = answers.map((a) => a.values[String(q.id)]).filter((v) => v !== undefined && v !== null);
  let body;
  if (q.kind === 'choice' || q.kind === 'multi') {
    body = q.options.map((o, i) => {
      const n = values.filter((v) => [].concat(v).includes(i)).length;
      const share = values.length ? Math.round((n / values.length) * 100) : 0;
      return `<div class="survey-bar"><span title="${h(o)}">${h(o)}</span><i><b style="width:${share}%"></b></i><em>${n} · ${share}%</em></div>`;
    }).join('');
  } else if (q.kind === 'rating') {
    const average = values.length ? values.reduce((s, v) => s + Number(v), 0) / values.length : 0;
    body = `<div class="survey-bar"><span>${h(t('surveys.average'))}</span><i><b style="width:${average * 20}%"></b></i><em>${average.toFixed(1)} / 5</em></div>`;
  } else {
    body = values.filter(Boolean).map((v) => `<p class="survey-text">${h(String(v))}</p>`).join('') || `<p class="muted">${h(t('surveys.noText'))}</p>`;
  }
  return `<div class="survey-question"><h4>${h(q.text)} <small class="muted">${h(t('surveys.answersN', { n: values.length }))}</small></h4>${body}</div>`;
}

export function surveysPageHtml(app, ui) {
  const list = app.state.surveys ?? [];
  const open = app.state.openSurvey;
  return `<div class="page-cards one"><section class="page-card wide" data-card="surveys">
    <h3>${icon('reportData')}<span>${h(t('surveys.title'))}</span><span class="nav-count">${list.length}</span></h3>
    ${list.length ? `<div class="list-table surveys"><div class="list-head"><span>${h(t('col.meeting'))}</span><span>${h(t('col.start'))}</span><span>${h(t('surveys.answers'))}</span><span></span></div>
      ${list.map((s) => `<div class="list-row" data-survey="${h(s.id)}">
        <span class="name-cell" title="${h(s.title)}">${icon('reportData')}<b>${h(s.form.title || s.title || s.code)}</b></span>
        <span>${h(when(s.at))}</span><span>${h(String(s.answers.length))}</span>
        <span class="row-buttons">${ui.iconButton('survey-open', open === s.id ? 'chevronUp' : 'chevronDown', t('surveys.show'), { value: s.id })}${ui.iconButton('survey-save', 'csvFile', t('surveys.save'), { value: s.id })}${ui.iconButton('survey-delete', 'trash', t('action.delete'), { value: s.id, cls: 'danger' })}</span>
      </div>${open === s.id ? `<div class="survey-answers">${s.form.questions.map((q) => questionHtml(q, s.answers)).join('')}</div>` : ''}`).join('')}</div>`
      : `<div class="row empty">${icon('reportData')}<span>${h(t('surveys.none'))}</span></div>`}
    <p class="page-note">${icon('info')}<span>${h(t('note.surveys'))}</span></p></section></div>`;
}

const badge = (on, yes, no) => `<span class="badge ${on ? 'ok' : 'info'}">${icon(on ? 'check' : 'info')}<span>${h(t(on ? yes : no))}</span></span>`;

/** Security: the second step of people's and of this console's sign-in. */
export function twoFactorCard(app, cfg, { card, F, opt, button }) {
  const on = Boolean(app.state.config?.adminTwoFactorOn);
  return card('twoFactor', 'shieldLock', [
    F.sel('twoFactor', 'fingerprint', opt(['off', 'optional', 'required'], 'twoFactorPolicy', { off: 'close', optional: 'users', required: 'shieldLock' }), { when: (x) => x.accounts !== 'off' }),
    F.custom('adminTwoFactor', () => `<div class="row" data-row="adminTwoFactor" title="${h(t('twoFactor.console.hint'))}"><span class="row-label">${icon('admin')}<span>${h(t('twoFactor.console'))}</span></span><span class="row-control">${badge(on, 'twoFactor.isOn', 'twoFactor.isOff')}<span class="grow"></span>${button(on ? 'totp-off' : 'totp-on', on ? 'close' : 'shieldLock', t(on ? 'twoFactor.turnOff' : 'twoFactor.setUp'), { cls: on ? 'danger' : '' })}</span></div>`),
    F.note('note.twoFactor'),
  ], cfg);
}

/** Security: the organization's directory and its account provisioning. */
export function directoryCards(app, cfg, { card, F, secretRow, button }) {
  const c = app.state.config ?? {};
  const on = (x) => Boolean(x.ldapUrl);
  return [
    card('directory', 'network', [
      F.text('ldapUrl', 'server', { placeholder: 'cfg.ldapUrl.placeholder' }),
      ...(String(cfg.ldapUrl ?? '').startsWith('ldaps:') ? [] : [F.sw('ldapStarttls', 'shieldLock', { when: on })]),
      F.text('ldapBase', 'orgData', { placeholder: 'cfg.ldapBase.placeholder', when: on }),
      F.text('ldapFilter', 'filter', { placeholder: 'cfg.ldapFilter.placeholder', when: on }),
      F.text('ldapBindDn', 'user', { placeholder: 'cfg.ldapBindDn.placeholder', when: on }),
      F.custom('ldapPw', () => secretRow('ldap', c.ldapPasswordSet, 'key')),
      F.text('ldapNameAttr', 'tag', { placeholder: 'cfg.ldapNameAttr.placeholder', when: on }),
      F.text('ldapMailAttr', 'mail', { placeholder: 'cfg.ldapMailAttr.placeholder', when: on }),
      F.text('ldapFingerprint', 'fingerprint', { placeholder: 'cfg.ldapFingerprint.placeholder', when: on }),
      ...(on(cfg) && !String(cfg.ldapUrl).startsWith('ldaps:') && cfg.ldapStarttls === false ? [F.note('note.ldapPlain', 'warning')] : []),
      F.note('note.directory'),
    ], cfg, { wide: true, extra: button('ldap-test', 'play', t('directory.test'), { disabled: !cfg.ldapUrl }) }),
    card('provisioning', 'userAdd', [
      F.custom('scim', () => `<div class="row" data-row="scim"><span class="row-label">${icon('key')}<span>${h(t('scim.token'))}</span></span><span class="row-control">${badge(c.scimOn, 'scim.on', 'scim.off')}<span class="grow"></span>${button('scim-make', 'key', t(c.scimOn ? 'scim.replace' : 'scim.make'))}${c.scimOn ? button('scim-delete', 'trash', t('scim.delete'), { cls: 'danger' }) : ''}</span></div>`),
      F.custom('scimUrl', () => `<div class="row"><span class="row-label">${icon('link')}<span>${h(t('scim.address'))}</span></span><span class="row-control"><code class="link ${c.scimOn ? '' : 'off'}">${h(app.serverUrl('/scim/v2'))}</code><span class="grow"></span>${button('copy', 'copy', t('action.copy'), { value: app.serverUrl('/scim/v2') })}</span></div>`),
      F.note('note.scim'),
    ], cfg, { wide: true }),
  ];
}
