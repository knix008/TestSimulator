// The console's popups for groups and their policies, the two-step sign-in and the keys that are shown
// once (recovery codes, the provisioning token).
import { t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { openPopup } from './ui/popups.js';
import { qrSvg } from './ui/qr.js';

const h = escapeHtml;

/** The meeting settings a group may fix: key, glyph and the values (switches: true / false). */
const YES_NO = ['true', 'false'];
export const FIXED_SETTINGS = [
  ['waitingRoom', 'waitingRoom', YES_NO], ['joinBeforeHost', 'meetingJoin', YES_NO], ['signedInOnly', 'shieldLock', YES_NO], ['allowRejoin', 'rejoin', YES_NO],
  ['muteOnEntry', 'muteAll', YES_NO], ['videoOnEntry', 'camera', YES_NO], ['allowUnmute', 'mic', YES_NO], ['allowVideo', 'camera', YES_NO], ['allowRename', 'rename', YES_NO],
  ['allowReactions', 'reaction', YES_NO], ['allowRecordRequest', 'record', YES_NO], ['showJoinLeave', 'sound', YES_NO],
  ['share', 'screenShare', ['all', 'hosts']], ['multiShare', 'monitors', YES_NO], ['allowAnnotate', 'annotate', YES_NO], ['focusMode', 'eye', YES_NO], ['watermark', 'wallpaper', YES_NO],
  ['whiteboard', 'whiteboard', ['all', 'hosts']], ['chat', 'chat', ['all', 'hosts', 'none']], ['privateChat', 'comment', YES_NO], ['chatFiles', 'fileTransfer', YES_NO],
  ['notes', 'notes', ['all', 'hosts']], ['qa', 'qa', YES_NO], ['anonymousQa', 'question', YES_NO], ['captions', 'captions', YES_NO],
];
/** What a group may be denied, with the glyph of each. */
export const FEATURES = [['create', 'meetingNew'], ['cloudRecord', 'cloudRecord'], ['serverRecord', 'server'], ['live', 'liveStream'], ['dialOut', 'dialOut'], ['clips', 'tutorialVideo'], ['docs', 'notes']];

const row = (glyph, text, control, tip = '') => `<div class="row" ${tip ? `title="${h(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${h(text)}</span></span><span class="row-control">${control}</span></div>`;
const toggle = (name, on, text) => `<label class="switch-wrap"><input type="checkbox" data-g="${name}" ${on ? 'checked' : ''} aria-label="${h(text)}" /><span class="switch"></span></label>`;
const foot = (okKey, glyph, cancelKey = 'action.cancel') => `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t(cancelKey))}</span></button><button class="button primary" data-ok>${icon(glyph)}<span>${h(t(okKey))}</span></button>`;

/** A group to add (null) or change: its name, its people and what their meetings may do. Resolves with saveGroup's arguments or null. */
export function groupPopup(app, group = null) {
  const g = group ?? { name: '', members: [], policy: {}, followLdap: false, external: false };
  const p = { create: true, cloudRecord: true, serverRecord: true, live: true, dialOut: true, clips: true, docs: true, maxPeople: 0, maxMinutes: 0, twoFactor: false, settings: {}, ...g.policy };
  const users = app.state.users ?? [];
  const inGroup = new Set(g.members);
  const number = (name, value, max, text) => `${stepperHtml({ key: name, value, min: 0, max, step: name === 'maxMinutes' ? 15 : 1, label: text })}<span class="muted unit">${h(t('groups.zeroServer'))}</span>`;
  const choice = ([key, glyph, values]) => {
    const now = key in p.settings ? String(p.settings[key]) : '';
    const word = (v) => (values === YES_NO ? t(v === 'true' ? 'groups.on' : 'groups.off') : t(`setting.value.${v}`));
    return row(glyph, t(`setting.${key}`), `<select data-fix="${key}" aria-label="${h(t(`setting.${key}`))}"><option value="">${h(t('groups.hostChooses'))}</option>${values.map((v) => `<option value="${v}" ${now === v ? 'selected' : ''}>${h(word(v))}</option>`).join('')}</select>`);
  };
  const popup = openPopup({
    kind: 'group',
    title: t(group ? 'groups.edit' : 'groups.add'),
    glyph: 'users',
    width: 900,
    height: 640,
    className: 'group-popup',
    body: `<div class="group-columns">
      <section class="group-left">
        ${row('tag', t('groups.name'), `<input type="text" data-g="name" maxlength="80" value="${h(g.name)}" ${group ? '' : 'autofocus'} aria-label="${h(t('groups.name'))}" />`)}
        ${row('network', t('groups.followLdap'), toggle('followLdap', g.followLdap, t('groups.followLdap')), t('groups.followLdap.hint'))}
        <div class="group-members-head"><b>${h(t('groups.members'))}</b><span class="nav-count" data-member-count>${inGroup.size}</span><span class="search-box compact">${icon('search')}<input type="search" data-member-search placeholder="${h(t('groups.findPeople'))}" aria-label="${h(t('groups.findPeople'))}" /></span></div>
        <div class="group-members">${users.length ? users.map((u) => `<label class="member-line" data-words="${h(`${u.login} ${u.email} ${u.name}`.toLowerCase())}"><input type="checkbox" data-member="${h(u.id)}" ${inGroup.has(u.id) ? 'checked' : ''} /><b>${h(u.name || u.login || u.email)}</b><span class="muted">${h(u.login || u.email)}</span></label>`).join('') : `<p class="muted">${h(t('users.none'))}</p>`}</div>
        ${g.external ? `<p class="page-note">${icon('info')}<span>${h(t('groups.external'))}</span></p>` : ''}
      </section>
      <section class="group-right">
        <h4>${h(t('groups.mayDo'))}</h4>
        ${FEATURES.map(([k, glyph]) => row(glyph, t(`groups.${k}`), toggle(k, p[k], t(`groups.${k}`)))).join('')}
        ${row('shieldLock', t('groups.twoFactor'), toggle('twoFactor', p.twoFactor, t('groups.twoFactor')), t('groups.twoFactor.hint'))}
        ${row('users', t('groups.maxPeople'), number('maxPeople', p.maxPeople, 1000, t('groups.maxPeople')))}
        ${row('timer', t('groups.maxMinutes'), number('maxMinutes', p.maxMinutes, 1440, t('groups.maxMinutes')))}
        <h4>${h(t('groups.fixed'))}</h4>
        <p class="muted small">${h(t('groups.fixed.hint'))}</p>
        ${FIXED_SETTINGS.map(choice).join('')}
      </section></div>
      <p class="popup-error" data-error hidden></p>`,
    foot: foot(group ? 'secret.save' : 'groups.add', group ? 'save' : 'plus'),
    onMount(el, popupHandle) {
      const f = (k) => el.querySelector(`[data-g="${k}"]`);
      const error = el.querySelector('[data-error]');
      const limits = { maxPeople: p.maxPeople, maxMinutes: p.maxMinutes };
      bindSteppers(el, (key, value) => { limits[key] = value; });
      const members = () => [...el.querySelectorAll('[data-member]:checked')].map((x) => x.dataset.member);
      el.querySelector('[data-member-search]').addEventListener('input', (event) => {
        const q = event.target.value.trim().toLowerCase();
        for (const line of el.querySelectorAll('.member-line')) line.hidden = Boolean(q) && !line.dataset.words.includes(q);
      });
      el.querySelector('.group-members').addEventListener('change', () => { el.querySelector('[data-member-count]').textContent = String(members().length); });
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const name = f('name').value.trim();
        if (!name) { error.textContent = t('error.group.noName'); error.hidden = false; return; }
        const settings = {};
        for (const s of el.querySelectorAll('[data-fix]')) if (s.value) settings[s.dataset.fix] = s.value === 'true' ? true : s.value === 'false' ? false : s.value;
        const policy = { settings, twoFactor: f('twoFactor').checked, ...limits };
        for (const [k] of FEATURES) policy[k] = f(k).checked;
        popupHandle.close({ ...(group ? { id: group.id } : {}), name, members: members(), followLdap: f('followLdap').checked, policy });
      });
    },
  });
  return popup.result;
}

/** The set-up of the console's second step: the QR code for the authenticator app, then its first code. Resolves with the code or null. */
export function totpPopup(app, { secret, uri }, check) {
  const popup = openPopup({
    kind: 'totp',
    title: t('twoFactor.setUp'),
    glyph: 'shieldLock',
    width: 560,
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('twoFactor.scan'))}</span></p>
      <div class="totp-set"><span class="qr-box">${qrSvg(uri, { size: 190, label: t('twoFactor.qr') })}</span>
        <div class="totp-words"><span class="muted">${h(t('twoFactor.byHand'))}</span><code class="mono key-shown" data-secret>${h(secret.replace(/(.{4})/g, '$1 ').trim())}</code></div></div>
      ${row('key', t('twoFactor.code'), `<input type="text" data-code inputmode="numeric" autocomplete="one-time-code" maxlength="12" autofocus aria-label="${h(t('twoFactor.code'))}" />`)}
      <p class="popup-error" data-error hidden></p>`,
    foot: foot('twoFactor.turnOn', 'check'),
    onMount(el, p) {
      const error = el.querySelector('[data-error]');
      const submit = async () => {
        error.hidden = true;
        try { p.close(await check(el.querySelector('[data-code]').value.trim())); } catch (e) { error.textContent = app.errorText(e); error.hidden = false; }
      };
      el.querySelector('[data-ok]').addEventListener('click', submit);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
    },
  });
  return popup.result;
}

/** Words that are shown this once: the recovery codes, the provisioning token. */
export function shownOncePopup(app, { title, glyph = 'key', hint, lines, name }) {
  const text = lines.join('\n');
  const popup = openPopup({
    kind: 'shown-once',
    title,
    glyph,
    width: 560,
    body: `<p class="popup-hint">${icon('warning')}<span>${h(hint)}</span></p><pre class="mono key-shown once-lines" data-once>${h(text)}</pre>`,
    foot: `<button class="button" data-once-save>${icon('save')}<span>${h(t('action.saveAs'))}</span></button><span class="grow"></span><button class="button" data-once-copy>${icon('copy')}<span>${h(t('action.copy'))}</span></button><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el) {
      el.querySelector('[data-once-copy]').addEventListener('click', () => app.copyText(text));
      el.querySelector('[data-once-save]').addEventListener('click', () => app.saveText(text, name));
    },
  });
  return popup.result;
}
