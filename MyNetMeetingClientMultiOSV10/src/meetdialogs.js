// The meeting's popups: join (with a look at one's camera and microphone first), a new meeting,
// scheduling, the invitation (with joining by phone), the host's security settings, the poll editor,
// breakout rooms, the meeting's information, going live, the meeting's summary, a server certificate
// that changed, and leaving.
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { escapeHtml } from './ui/dom.js';
import { qrSvg } from './ui/qr.js';
import { renderMarkdown } from './markdown.js';
import { saveText } from './meet/recorder.js';
import { openPopup } from './ui/popups.js';
import { host } from './platform/api.js';
import { Camera, Microphone } from './meet/media.js';
import { parseCode, parseLink } from './meet/link.js';
import { calendarKey, serverOf, store } from './meet/store.js';
import { bindSegments, choicePopup, field, footButtons, seg, select, sw } from './dialogs.js';
import { TRANSLATE_LANGS } from './settings.js';

const h = escapeHtml;

/** The server field (desktop only: the browser page belongs to its server). */
function serverField(app, value) {
  if (!app.desktop) return '';
  const known = [...store().servers.map((s) => ({ address: s.address, name: s.name })), ...app.state.lan.map((l) => ({ address: l.address, name: l.name }))];
  const unique = known.filter((s, i) => known.findIndex((x) => x.address === s.address) === i);
  return field('serverList', 'join.server', `<input type="text" data-server list="known-servers" spellcheck="false" value="${h(value)}" placeholder="192.168.0.10:47800" aria-label="${h(t('join.server'))}" /><datalist id="known-servers">${unique.map((s) => `<option value="${h(s.address)}">${h(s.name || s.address)}</option>`).join('')}</datalist>`, 'join.serverTip');
}

/** A small look at the camera and a microphone meter, while a popup is open. */
function mountCheck(el, app) {
  const video = el.querySelector('[data-check-video]');
  const meter = el.querySelector('[data-check-meter] i');
  const cam = new Camera();
  const mic = new Microphone();
  let timer = 0;
  let closed = false;
  const state = { video: false, audio: false };
  const sync = async () => {
    if (state.video && !cam.track) {
      try { const tr = await cam.open(app.state.settings); if (closed) { cam.close(); return; } video.srcObject = new MediaStream([tr]); } catch (e) { el.querySelector('[data-check-note]').textContent = t(app.mediaErrorKey(e)); }
    }
    if (!state.video && cam.track) { cam.close(); video.srcObject = null; }
    if (state.audio && !mic.track) {
      try { await mic.open(app.state.settings); mic.setMuted(false); if (closed) { mic.close(); return; } timer = setInterval(() => { meter.style.width = `${Math.round(mic.level() * 100)}%`; }, 60); } catch { /* the meter stays empty */ }
    }
    if (!state.audio && mic.track) { mic.close(); clearInterval(timer); meter.style.width = '0'; }
    el.querySelector('.check-view').classList.toggle('off', !state.video);
  };
  return {
    set(kind, on) { state[kind] = on; sync(); },
    close() { closed = true; clearInterval(timer); cam.close(); mic.close(); if (video) video.srcObject = null; },
  };
}

const checkHtml = (app) => `<div class="check-view off"><video data-check-video autoplay playsinline muted class="${app.state.settings.mirror ? 'mirror' : ''}"></video><span class="check-avatar">${icon('user')}</span><span class="check-note" data-check-note></span><span class="level-meter" data-check-meter><i></i></span></div>`;
const toggleButton = (kind, on, glyphOn, glyphOff, labelKey) => `<button type="button" class="round-toggle ${on ? 'on' : 'off'}" data-toggle="${kind}" aria-pressed="${on}" title="${h(t(labelKey))}" aria-label="${h(t(labelKey))}">${icon(on ? glyphOn : glyphOff)}</button>`;

// ───────────────────────── join

/** Resolves with { address, code, passcode, name, audio, video, companion, viewer } or null. */
export function joinPopup(app, { address = '', code = '', passcode = '', name = '' } = {}) {
  const s = app.state.settings;
  let audio = s.joinAudio;
  let video = s.joinVideo;
  let check = null;
  const popup = openPopup({
    kind: 'join',
    title: t('join.title'),
    glyph: 'meetingJoin',
    width: 720,
    body: `<div class="join-grid">
        <div class="join-check">${checkHtml(app)}
          <div class="check-buttons">${toggleButton('audio', audio, 'mic', 'micOff', 'join.audio')}${toggleButton('video', video, 'camera', 'cameraOff', 'join.video')}
            <button type="button" class="round-toggle" data-open-prefs title="${h(t('join.devices'))}" aria-label="${h(t('join.devices'))}">${icon('gear')}</button></div></div>
        <div class="join-fields">
          ${serverField(app, address || app.defaultServer())}
          ${field('meetingCode', 'join.code', `<input type="text" data-code spellcheck="false" value="${h(code)}" placeholder="123-4567-890" aria-label="${h(t('join.code'))}" />`, 'join.codeTip')}
          <p class="join-lookup muted" data-lookup></p>
          ${field('password', 'join.passcode', `<input type="password" data-passcode value="${h(passcode)}" autocomplete="off" aria-label="${h(t('join.passcode'))}" />`)}
          ${field('user', 'join.name', `<input type="text" data-name maxlength="60" value="${h(name || app.profileName())}" aria-label="${h(t('join.name'))}" />`)}
          ${field('companion', 'join.companion', sw('data-companion', false, 'join.companion'), 'join.companionTip')}
          ${field('viewer', 'join.viewer', sw('data-viewer', false, 'join.viewer'), 'join.viewerTip')}
          <p class="popup-error" data-error hidden></p>
        </div></div>`,
    foot: footButtons('action.cancel', 'join.go', 'meetingJoin'),
    onMount(el, p) {
      check = mountCheck(el, app);
      check.set('audio', audio);
      check.set('video', video);
      const error = el.querySelector('[data-error]');
      const codeInput = el.querySelector('[data-code]');
      const serverInput = el.querySelector('[data-server]');
      if (!code) codeInput.focus(); else el.querySelector('[data-name]').focus();
      // A pasted link fills both the server and the code.
      // A pasted invitation (several lines, which a one-line box would flatten) is read whole.
      codeInput.addEventListener('paste', (event) => {
        const text = event.clipboardData?.getData('text') ?? '';
        if (!/\n|:\/\//.test(text)) return;
        const link = parseLink(text);
        if (!link.code) return;
        event.preventDefault();
        if (link.address && serverInput) serverInput.value = link.address;
        if (link.passcode) el.querySelector('[data-passcode]').value = link.passcode;
        codeInput.value = link.code;
        lookup();
      });
      // A pasted link or a whole invitation fills the server, the code and the passcode.
      codeInput.addEventListener('input', () => {
        const link = parseLink(codeInput.value);
        if (link.address && serverInput) serverInput.value = link.address;
        if (link.passcode) el.querySelector('[data-passcode]').value = link.passcode;
        if (link.code && (link.address || link.passcode || /\n|:\/\//.test(codeInput.value))) { codeInput.value = link.code; lookup(); }
      });
      const lookup = async () => {
        const c = parseCode(codeInput.value);
        const out = el.querySelector('[data-lookup]');
        if (!c) { out.textContent = ''; return; }
        out.textContent = t('join.looking');
        const found = await app.session.lookup(serverInput?.value.trim() ?? '', c).catch(() => null);
        out.innerHTML = found?.elsewhere ? `${icon('server')}<span>${h(t('join.elsewhere', { server: found.elsewhere }))}</span>` : found ? `${icon(found.live ? 'liveDot' : 'schedule')}<span>${h(found.title)} · ${h(found.live ? t('join.live', { n: found.people }) : t('join.later', { time: new Date(found.start).toLocaleString() }))}${found.hasPasscode ? ` · ${h(t('join.needsPasscode'))}` : ''}</span>` : `${icon('warning')}<span>${h(t('join.notFound'))}</span>`;
      };
      codeInput.addEventListener('change', lookup);
      if (code) lookup();
      el.addEventListener('click', (event) => {
        const tg = event.target.closest('[data-toggle]');
        if (tg) {
          const kind = tg.dataset.toggle;
          if (kind === 'audio') audio = !audio; else video = !video;
          const on = kind === 'audio' ? audio : video;
          tg.classList.toggle('on', on);
          tg.classList.toggle('off', !on);
          tg.innerHTML = icon(kind === 'audio' ? (on ? 'mic' : 'micOff') : (on ? 'camera' : 'cameraOff'));
          check.set(kind, on);
        }
        if (event.target.closest('[data-open-prefs]')) app.run('preferences', { tab: 'audio' });
      });
      const go = () => {
        const c = parseCode(codeInput.value);
        const server = serverInput?.value.trim() ?? '';
        error.hidden = true;
        if (app.desktop && !server) { error.textContent = t('join.noServer'); error.hidden = false; return; }
        if (!c) { error.textContent = t('join.badCode'); error.hidden = false; return; }
        const companion = el.querySelector('[data-companion]').checked;
        p.close({ address: server, code: c, passcode: el.querySelector('[data-passcode]').value, name: el.querySelector('[data-name]').value.trim(), audio: audio && !companion, video: video && !companion, companion, viewer: el.querySelector('[data-viewer]').checked });
      };
      el.querySelector('[data-ok]').addEventListener('click', go);
      el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches('input')) go(); });
    },
    onClose: () => check?.close(),
  });
  return popup.result;
}

// ───────────────────────── new meeting

const ROOM_SETTINGS = ['waitingRoom', 'muteOnEntry', 'videoOnEntry', 'joinBeforeHost'];

/** The most people in a meeting at once (0 = only the server's limit), as a stepper. */
const MAX_PEOPLE = 1000;
/** Who may come in by the organization's sign-in (single sign-on on the server only). */
const ssoFields = (app, settings = {}) => (app.session.sso?.policy && app.session.sso.policy !== 'off' ? `${field('user', 'setting.signedInOnly', sw('data-setting="signedInOnly"', Boolean(settings.signedInOnly), 'setting.signedInOnly'), 'setting.signedInOnly.tip')}
  ${field('crown', 'setting.altHosts', `<input type="text" data-alt-hosts maxlength="2000" value="${h(settings.altHosts ?? '')}" placeholder="${h(t('setting.altHosts.hint'))}" aria-label="${h(t('setting.altHosts'))}" />`, 'setting.altHosts.tip')}` : '');
const altHostsOf = (el) => (el.querySelector('[data-alt-hosts]')?.value ?? '').split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean).join(', ');

const maxPeopleField = (value) => field('users', 'setting.maxPeople', stepperHtml({ key: 'maxPeople', value: value ?? 0, min: 0, max: MAX_PEOPLE, step: 1, unit: t('unit.people'), label: t('setting.maxPeople') }), 'setting.maxPeople.tip');

/** Resolves with { address, title, passcode, settings, audio, video, createPassword } or null. */
export function newMeetingPopup(app) {
  const s = app.state.settings;
  let audio = s.joinAudio;
  let video = s.joinVideo;
  let check = null;
  const popup = openPopup({
    kind: 'new-meeting',
    title: t('new.title'),
    glyph: 'meetingNew',
    width: 720,
    body: `<div class="join-grid">
        <div class="join-check">${checkHtml(app)}
          <div class="check-buttons">${toggleButton('audio', audio, 'mic', 'micOff', 'join.audio')}${toggleButton('video', video, 'camera', 'cameraOff', 'join.video')}</div></div>
        <div class="join-fields">
          ${serverField(app, app.defaultServer())}
          ${field('tag', 'new.meetingTitle', `<input type="text" data-title maxlength="100" placeholder="${h(t('new.titlePlaceholder', { name: app.profileName() }))}" aria-label="${h(t('new.meetingTitle'))}" />`)}
          ${field('password', 'new.passcode', `<input type="text" data-passcode maxlength="40" autocomplete="off" placeholder="${h(t('new.passcodeNone'))}" aria-label="${h(t('new.passcode'))}" /><button class="icon-button" data-random-passcode title="${h(t('new.randomPasscode'))}" aria-label="${h(t('new.randomPasscode'))}">${icon('dice')}</button>`)}
          ${field('waitingRoom', 'setting.waitingRoom', sw('data-setting="waitingRoom"', s.newWaitingRoom !== false, 'setting.waitingRoom'), 'setting.waitingRoom.tip')}
          ${maxPeopleField(0)}
          ${field('micOff', 'setting.muteOnEntry', sw('data-setting="muteOnEntry"', false, 'setting.muteOnEntry'))}
          ${field('camera', 'setting.videoOnEntry', sw('data-setting="videoOnEntry"', true, 'setting.videoOnEntry'))}
          ${field('webinar', 'setting.webinar', sw('data-setting="webinar"', false, 'setting.webinar'), 'setting.webinar.tip')}
          ${field('play', 'setting.practice', sw('data-setting="practice"', false, 'setting.practice'), 'setting.practice.tip')}
          ${field('shieldLock', 'setting.e2ee', sw('data-setting="e2ee"', false, 'setting.e2ee'), 'setting.e2ee.tip')}
          ${ssoFields(app)}
          ${app.session.welcome?.createPolicy === 'anyone' ? '' : field('key', 'new.createPassword', `<input type="password" data-create-password autocomplete="off" placeholder="${h(t('new.createPasswordHint'))}" aria-label="${h(t('new.createPassword'))}" />`, 'new.createPasswordTip')}
          <p class="popup-error" data-error hidden></p>
        </div></div>`,
    foot: footButtons('action.cancel', 'new.start', 'meetingNew'),
    onMount(el, p) {
      let maxPeople = 0;
      bindSteppers(el, (key, value) => { if (key === 'maxPeople') maxPeople = value; });
      check = mountCheck(el, app);
      check.set('audio', audio);
      check.set('video', video);
      el.querySelector('[data-title]').focus();
      el.addEventListener('click', (event) => {
        const tg = event.target.closest('[data-toggle]');
        if (tg) {
          const kind = tg.dataset.toggle;
          if (kind === 'audio') audio = !audio; else video = !video;
          const on = kind === 'audio' ? audio : video;
          tg.classList.toggle('on', on);
          tg.classList.toggle('off', !on);
          tg.innerHTML = icon(kind === 'audio' ? (on ? 'mic' : 'micOff') : (on ? 'camera' : 'cameraOff'));
          check.set(kind, on);
        }
        if (event.target.closest('[data-random-passcode]')) el.querySelector('[data-passcode]').value = String(Math.floor(100000 + Math.random() * 900000));
      });
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const server = el.querySelector('[data-server]')?.value.trim() ?? '';
        if (app.desktop && !server) { const e = el.querySelector('[data-error]'); e.textContent = t('join.noServer'); e.hidden = false; return; }
        const settings = { ...Object.fromEntries([...el.querySelectorAll('[data-setting]')].map((x) => [x.dataset.setting, x.checked])), maxPeople, ...(el.querySelector('[data-alt-hosts]') ? { altHosts: altHostsOf(el) } : {}) };
        p.close({ address: server, title: el.querySelector('[data-title]').value.trim(), passcode: el.querySelector('[data-passcode]').value.trim(), settings, audio, video, createPassword: el.querySelector('[data-create-password]')?.value ?? '' });
      });
    },
    onClose: () => check?.close(),
  });
  return popup.result;
}

// ───────────────────────── schedule

const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'always'];
const pad = (n) => String(n).padStart(2, '0');
const dateValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** A new or changed scheduled meeting; resolves with what to send (schedule {…}) or null. */
export function schedulePopup(app, existing = null) {
  const start = existing ? new Date(existing.start) : new Date(Math.ceil((Date.now() + 15 * 60000) / (30 * 60000)) * 30 * 60000);
  let minutes = existing?.minutes ?? 60;
  let repeat = existing?.repeat ?? 'none';
  const settings = existing?.settings ?? { waitingRoom: false, joinBeforeHost: true, muteOnEntry: false, videoOnEntry: true };
  let registration = settings.registration ?? 'off';
  let maxPeople = settings.maxPeople ?? 0;
  const popup = openPopup({
    kind: 'schedule',
    title: t(existing ? 'schedule.editTitle' : 'schedule.title'),
    glyph: 'schedule',
    width: 600,
    body: `${existing ? '' : serverField(app, app.defaultServer())}
      ${field('tag', 'new.meetingTitle', `<input type="text" data-title maxlength="100" value="${h(existing?.title ?? '')}" placeholder="${h(t('new.titlePlaceholder', { name: app.profileName() }))}" aria-label="${h(t('new.meetingTitle'))}" />`)}
      ${field('calendar', 'schedule.date', `<input type="date" data-date value="${dateValue(start)}" aria-label="${h(t('schedule.date'))}" /><input type="time" data-time value="${timeValue(start)}" step="300" aria-label="${h(t('schedule.time'))}" />`)}
      ${field('hourglass', 'schedule.minutes', stepperHtml({ key: 'minutes', value: minutes, min: 5, max: 1440, step: 15, unit: t('unit.min'), label: t('schedule.minutes') }))}
      ${field('refresh', 'schedule.repeat', seg('repeat', repeat, REPEATS, (v) => t(`repeat.${v}`)))}
      ${field('password', 'new.passcode', `<input type="text" data-passcode maxlength="40" autocomplete="off" placeholder="${h(t(existing ? 'schedule.passcodeKeep' : 'new.passcodeNone'))}" aria-label="${h(t('new.passcode'))}" />`)}
      ${field('register', 'reg.mode', seg('registration', registration, ['off', 'auto', 'manual'], (v) => t(`reg.mode.${v}`)), 'reg.modeTip')}
      ${field('waitingRoom', 'setting.waitingRoom', sw('data-setting="waitingRoom"', settings.waitingRoom, 'setting.waitingRoom'))}
      ${maxPeopleField(maxPeople)}
      ${field('meetingJoin', 'setting.joinBeforeHost', sw('data-setting="joinBeforeHost"', settings.joinBeforeHost, 'setting.joinBeforeHost'), 'setting.joinBeforeHost.tip')}
      ${field('micOff', 'setting.muteOnEntry', sw('data-setting="muteOnEntry"', settings.muteOnEntry, 'setting.muteOnEntry'))}
      ${field('camera', 'setting.videoOnEntry', sw('data-setting="videoOnEntry"', settings.videoOnEntry, 'setting.videoOnEntry'))}
      ${field('webinar', 'setting.webinar', sw('data-setting="webinar"', Boolean(settings.webinar), 'setting.webinar'), 'setting.webinar.tip')}
      ${field('play', 'setting.practice', sw('data-setting="practice"', Boolean(settings.practice), 'setting.practice'), 'setting.practice.tip')}
      ${existing ? '' : field('shieldLock', 'setting.e2ee', sw('data-setting="e2ee"', Boolean(settings.e2ee), 'setting.e2ee'), 'setting.e2ee.tip')}
      ${ssoFields(app, settings)}
      ${existing ? '' : field('key', 'new.createPassword', `<input type="password" data-create-password autocomplete="off" placeholder="${h(t('new.createPasswordHint'))}" aria-label="${h(t('new.createPassword'))}" />`, 'new.createPasswordTip')}
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', existing ? 'action.save' : 'schedule.go', existing ? 'save' : 'schedule'),
    onMount(el, p) {
      bindSteppers(el, (key, value) => { if (key === 'maxPeople') maxPeople = value; else minutes = value; });
      bindSegments(el, (key, value) => { if (key === 'registration') registration = value; else repeat = value; });
      el.querySelector('[data-title]').focus();
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const error = el.querySelector('[data-error]');
        const [y, mo, d] = el.querySelector('[data-date]').value.split('-').map(Number);
        const [hh, mm] = el.querySelector('[data-time]').value.split(':').map(Number);
        const when = new Date(y, mo - 1, d, hh, mm).getTime();
        if (!Number.isFinite(when)) { error.textContent = t('schedule.badTime'); error.hidden = false; return; }
        const server = existing?.server ?? el.querySelector('[data-server]')?.value.trim() ?? '';
        if (app.desktop && !server) { error.textContent = t('join.noServer'); error.hidden = false; return; }
        const passcode = el.querySelector('[data-passcode]').value.trim();
        p.close({
          address: server, title: el.querySelector('[data-title]').value.trim(), start: when, minutes, repeat,
          passcode: passcode || (existing ? existing.passcode ?? '' : ''),
          settings: { ...(existing?.settings ?? {}), ...Object.fromEntries([...el.querySelectorAll('[data-setting]')].map((x) => [x.dataset.setting, x.checked])), registration, maxPeople, ...(el.querySelector('[data-alt-hosts]') ? { altHosts: altHostsOf(el) } : {}) },
          createPassword: el.querySelector('[data-create-password]')?.value ?? '',
          code: existing?.code, hostKey: existing?.hostKey,
        });
      });
    },
  });
  return popup.result;
}

// ───────────────────────── invitation

/** How others join: the link (opens the browser page of the server), the code, the passcode. */
export function inviteText(app, { code, title, passcode = '', start = 0, minutes = 0, server = '', settings = null }) {
  const reg = (settings?.registration ?? (app.session.code === code ? app.session.m?.settings?.registration : '') ?? 'off') || 'off';
  // A meeting that asks to register first: the invitation gives the registration link instead.
  const link = reg !== 'off' ? app.registerLink(code, server) : app.meetingLink(code, server, passcode);
  const lines = [t('invite.line1', { name: app.profileName() }), '', `${t('invite.titleLabel')}: ${title}`];
  if (start) lines.push(`${t('invite.timeLabel')}: ${new Date(start).toLocaleString()} (${t('invite.minutes', { n: minutes })})`);
  lines.push('', `${t(reg !== 'off' ? 'reg.linkLabel' : 'invite.linkLabel')}: ${link}`, `${t('invite.codeLabel')}: ${code}`);
  if (reg !== 'off') lines.push(t('reg.inviteNote'));
  if (passcode) lines.push(`${t('invite.passcodeLabel')}: ${passcode}`);
  if (server) lines.push(`${t('invite.serverLabel')}: ${server}`);
  const sip = app.sipAddress(code, passcode, server);
  if (sip) {
    lines.push('', t('invite.phoneTitle'));
    const number = app.session.welcome?.sip?.number;
    if (number) lines.push(`${t('invite.phoneNumber')}: ${number}`, t('invite.phoneKeys', { code: code.replace(/\D/g, '') }));
    lines.push(`${t('invite.phoneSip')}: ${sip}`);
  }
  const room = app.h323Address(code, passcode, server);
  if (room) lines.push('', t('invite.roomTitle'), `${t('invite.roomH323')}: ${room}`);
  return lines.join('\n');
}

export function invitePopup(app, info) {
  const text = inviteText(app, info);
  const reg = (info.settings?.registration ?? (app.session.code === info.code ? app.session.m?.settings?.registration : '') ?? 'off') || 'off';
  // The server this window is connected to sends the mails itself, for the meeting's host.
  const hostKey = app.session.code === info.code ? app.session.hostKey : info.hostKey;
  const byMail = Boolean(app.session.welcome?.mail && hostKey && (info.server ?? '') === (app.session.conn.address ?? ''));
  const link = reg !== 'off' ? app.registerLink(info.code, info.server) : app.meetingLink(info.code, info.server, info.passcode);
  openPopup({
    kind: 'invite',
    title: t('invite.title'),
    glyph: 'invite',
    width: 600,
    body: `${field('meetingCode', 'invite.codeLabel', `<code class="big-code">${h(info.code)}</code><button class="icon-button" data-copy="${h(info.code)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`)}
      ${field('copyLink', 'invite.linkLabel', `<code class="link" title="${h(link)}">${h(link)}</code><button class="icon-button" data-copy="${h(link)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`)}
      ${info.panelistKey ? field('webinar', 'webinar.panelistLink', `<code class="link" data-panelist-link title="${h(`${link}${link.includes('?') ? '&' : '?'}pk=${info.panelistKey}`)}">${h(`${link}${link.includes('?') ? '&' : '?'}pk=${info.panelistKey}`)}</code><button class="icon-button" data-copy="${h(`${link}${link.includes('?') ? '&' : '?'}pk=${info.panelistKey}`)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`, 'webinar.panelistTip') : ''}
      ${info.passcode ? field('password', 'invite.passcodeLabel', `<code>${h(info.passcode)}</code>`) : ''}
      ${app.sipAddress(info.code, info.passcode, info.server) ? field('phone', 'invite.phoneSip', `<code class="link" data-sip title="${h(app.sipAddress(info.code, info.passcode, info.server))}">${h(app.sipAddress(info.code, info.passcode, info.server))}</code><button class="icon-button" data-copy="${h(app.sipAddress(info.code, info.passcode, info.server))}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`, 'invite.phoneTip') : ''}
      ${app.h323Address(info.code, info.passcode, info.server) ? field('camera', 'invite.roomH323', `<code class="link" data-h323 title="${h(app.h323Address(info.code, info.passcode, info.server))}">${h(app.h323Address(info.code, info.passcode, info.server))}</code><button class="icon-button" data-copy="${h(app.h323Address(info.code, info.passcode, info.server))}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`, 'invite.roomTip') : ''}
      <div class="invite-both"><figure class="qr-box" data-invite-qr>${qrSvg(link, { level: 'M', size: 132, label: t('invite.qr') })}<figcaption>${h(t('invite.qr'))}</figcaption></figure>
      <textarea class="invite-text" readonly rows="${byMail ? 6 : 9}" aria-label="${h(t('invite.text'))}">${h(text)}</textarea></div>
      ${byMail ? `${field('emailInvite', 'invite.mailTo', `<input type="text" data-mail-to maxlength="4000" spellcheck="false" placeholder="${h(t('invite.mailToHint'))}" aria-label="${h(t('invite.mailTo'))}" /><button class="button" data-mail-send>${icon('send')}<span>${h(t('invite.mailSend'))}</span></button>`, 'invite.mailTip')}<p class="popup-error" data-error hidden></p>` : ''}`,
    foot: `<button class="button" data-mail>${icon('emailInvite')}<span>${h(t('invite.email'))}</span></button>
      ${info.start && app.desktop ? `<button class="button" data-ics>${icon('calendarAdd')}<span>${h(t('invite.calendar'))}</span></button>` : ''}
      <span class="grow"></span><button class="button primary" data-copy-all>${icon('copy')}<span>${h(t('invite.copyAll'))}</span></button>`,
    onMount(el, p) {
      el.addEventListener('click', (event) => {
        const c = event.target.closest('[data-copy]');
        if (c) app.copyText(c.dataset.copy);
        if (event.target.closest('[data-copy-all]')) { app.copyText(text); p.close(true); }
        if (event.target.closest('[data-mail-send]')) {
          const error = el.querySelector('[data-error]');
          const button = el.querySelector('[data-mail-send]');
          const to = el.querySelector('[data-mail-to]');
          const emails = to.value.split(/[\s,;]+/).filter(Boolean);
          error.hidden = true;
          const bad = emails.filter((m) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m));
          if (!emails.length || bad.length) { error.textContent = bad.length ? t('invite.badEmail', { email: bad[0] }) : t('error.invite.noEmail'); error.hidden = false; return; }
          button.disabled = true;
          app.session.inviteByMail({ code: info.code, hostKey, passcode: info.passcode ?? '', emails })
            .then((n) => { app.notify('success', t('invite.mailSent', { n })); to.value = ''; })
            .catch((e) => { const code = String(e?.message ?? e); error.textContent = t(`error.${code}`, null, '') || code; error.hidden = false; })
            .finally(() => { button.disabled = false; });
        }
        if (event.target.closest('[data-mail]')) app.openUrl(`mailto:?subject=${encodeURIComponent(info.title)}&body=${encodeURIComponent(text)}`);
        if (event.target.closest('[data-ics]')) host('save_ics', { meeting: { ...info, invite: text, link } }).then((path) => { if (path) app.notify('success', t('notice.saved', { path })); }).catch((e) => app.notify('error', String(e)));
      });
    },
  });
}

// ───────────────────────── registration

/** The registration form: name and email; then how it stands (pending / approved, with one's own link and Join).
 *  Resolves with { join: true, code, token, address } to join, or null. */
/** Calendar sync: the address of this app's meeting feed on each server it scheduled on, for a
 *  calendar program to subscribe to (it then shows the meetings and follows their changes). */
export function calendarFeedPopup(app) {
  const key = calendarKey();
  const servers = [...new Set(store().scheduled.map((m) => m.server ?? ''))];
  if (!servers.length) servers.push(app.desktop ? app.defaultServer() : '');
  const rows = servers.map((server) => {
    const url = app.serverUrl(`/calendar/${key}.ics`, server);
    const webcal = url.replace(/^https?:/, 'webcal:');
    return `<div class="cal-feed">${servers.length > 1 || app.desktop ? `<b>${icon('server')}<span>${h(server || location.host)}</span></b>` : ''}
      ${field('calendarSync', 'cal.feed', `<code class="link" data-feed title="${h(url)}">${h(url)}</code><button class="icon-button" data-copy="${h(url)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`)}
      ${field('calendarAdd', 'cal.webcal', `<code class="link" title="${h(webcal)}">${h(webcal)}</code><button class="icon-button" data-copy="${h(webcal)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`)}
      <div class="cal-sync" data-dav-server="${h(server)}">
        <b>${icon('calendarSync')}<span>${h(t('cal.dav.title'))}</span></b>
        ${field('link', 'cal.dav.url', `<input type="url" data-dav="url" spellcheck="false" placeholder="https://calendar.example.com/dav/me/work/" aria-label="${h(t('cal.dav.url'))}" />`, 'cal.dav.urlTip')}
        ${field('user', 'cal.dav.user', `<input type="text" data-dav="user" spellcheck="false" autocomplete="username" aria-label="${h(t('cal.dav.user'))}" />`)}
        ${field('password', 'cal.dav.password', `<input type="password" data-dav="password" autocomplete="current-password" aria-label="${h(t('cal.dav.password'))}" />`, 'cal.dav.passwordTip')}
        <div class="cal-sync-foot"><span class="cal-sync-state muted" data-dav-state>${h(t('cal.dav.checking'))}</span><span class="grow"></span>
          <button class="button" data-dav-act="sync" disabled>${icon('refresh')}<span>${h(t('cal.dav.sync'))}</span></button>
          <button class="button danger" data-dav-act="off" disabled>${icon('close')}<span>${h(t('cal.dav.off'))}</span></button>
          <button class="button primary" data-dav-act="on">${icon('link')}<span>${h(t('cal.dav.on'))}</span></button></div>
      </div></div>`;
  }).join('');
  openPopup({
    kind: 'calendar-feed',
    title: t('cal.title'),
    glyph: 'calendarSync',
    width: 640,
    body: `${rows}<p class="popup-hint">${icon('info')}<span>${h(t('cal.note'))}</span></p><p class="popup-hint">${icon('calendarSync')}<span>${h(t('cal.dav.note'))}</span></p>`,
    foot: `<span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el) {
      const session = app.session;
      const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
      const show = (box, s) => {
        const on = !!s?.on;
        box.querySelector('[data-dav-act="sync"]').disabled = !on;
        box.querySelector('[data-dav-act="off"]').disabled = !on;
        if (s?.url && !box.querySelector('[data-dav="url"]').value) box.querySelector('[data-dav="url"]').value = s.url;
        if (s?.user && !box.querySelector('[data-dav="user"]').value) box.querySelector('[data-dav="user"]').value = s.user;
        const st = box.querySelector('[data-dav-state]');
        st.classList.toggle('error', !!s?.error);
        st.textContent = !on ? t('cal.dav.stateOff') : s.error ? t('cal.dav.stateError', { error: t(`error.${s.error.split(' ')[0]}`) }) : s.last ? t('cal.dav.stateOn', { when: when(s.last) }) : t('cal.dav.stateNew');
      };
      // Another server than the meeting's cannot be reached during a meeting (one connection).
      const blocked = (server) => session.phase !== 'idle' && (server || '') !== (session.conn.address || '');
      const run = async (box, op, extra = {}) => {
        const server = box.dataset.davServer;
        if (blocked(server)) { box.querySelector('[data-dav-state]').textContent = t('cal.dav.busy'); return; }
        box.querySelectorAll('button').forEach((b) => { b.dataset.was = b.disabled ? '1' : ''; b.disabled = true; });
        let answer = null;
        try {
          answer = await session.caldav(server, op, extra);
        } catch (e) {
          const st = box.querySelector('[data-dav-state]');
          st.classList.add('error');
          st.textContent = t(`error.${String(e?.message ?? e).split(' ')[0]}`);
        } finally {
          box.querySelectorAll('button').forEach((b) => { b.disabled = b.dataset.was === '1'; });
        }
        if (answer) show(box, answer);
      };
      el.querySelectorAll('[data-dav-server]').forEach((box) => run(box, 'status'));
      const off = session.on('caldav', (s) => { const box = [...el.querySelectorAll('[data-dav-server]')].find((b) => (b.dataset.davServer || '') === (session.conn.address || '')); if (box) show(box, s); });
      const gone = new MutationObserver(() => { if (!el.isConnected) { off(); gone.disconnect(); } });
      gone.observe(document.body, { childList: true, subtree: true });
      el.addEventListener('click', (event) => {
        const c = event.target.closest('[data-copy]');
        if (c) app.copyText(c.dataset.copy);
        const act = event.target.closest('[data-dav-act]');
        if (!act) return;
        const box = act.closest('[data-dav-server]');
        const v = (k) => box.querySelector(`[data-dav="${k}"]`).value.trim();
        if (act.dataset.davAct === 'on') {
          if (!/^https?:\/\/\S+$/.test(v('url'))) { box.querySelector('[data-dav="url"]').focus(); return; }
          run(box, 'set', { url: v('url'), user: v('user'), password: box.querySelector('[data-dav="password"]').value, base: app.serverUrl('', box.dataset.davServer) });
        } else if (act.dataset.davAct === 'off') {
          run(box, 'set', { url: '' }).then(() => { box.querySelector('[data-dav="password"]').value = ''; });
        } else {
          run(box, 'sync');
        }
      });
    },
  });
}

/** Calling a phone into the meeting (hosts): resolves with {number, name} or null. */
export function dialOutPopup(app) {
  const popup = openPopup({
    kind: 'dial-out',
    title: t('dial.title'),
    glyph: 'dialOut',
    width: 520,
    body: `${field('phone', 'dial.number', `<input type="text" data-number maxlength="120" spellcheck="false" placeholder="${h(t('dial.numberPlaceholder'))}" aria-label="${h(t('dial.number'))}" />`, 'dial.numberTip')}
      ${field('user', 'dial.name', `<input type="text" data-name maxlength="60" placeholder="${h(t('dial.namePlaceholder'))}" aria-label="${h(t('dial.name'))}" />`)}
      <p class="popup-hint">${icon('info')}<span>${h(t('dial.note'))}</span></p>
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'dial.go', 'dialOut'),
    onMount(el, p) {
      el.querySelector('[data-number]').focus();
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const number = el.querySelector('[data-number]').value.trim();
        if (!number) { const e = el.querySelector('[data-error]'); e.textContent = t('dial.empty'); e.hidden = false; return; }
        p.close({ number, name: el.querySelector('[data-name]').value.trim() });
      });
    },
  });
  return popup.result;
}

export function registerPopup(app, { code = '', address = '' } = {}) {
  const s = app.session;
  let state = null;
  const status = () => {
    if (!state) return '';
    const glyph = state.status === 'approved' ? 'check' : state.status === 'denied' ? 'reject' : 'hourglass';
    const link = state.status === 'approved' ? app.personalLink(state.code, state.token, address) : '';
    return `<div class="reg-status ${state.status}">${icon(glyph, 'icon big')}<div><b>${h(t(`reg.status.${state.status}`))}</b><p>${h(t(`reg.status.${state.status}Tip`, { title: state.title }))}</p>
      ${link ? `<div class="field-row"><code class="link" data-own-link title="${h(link)}">${h(link)}</code><button class="icon-button" data-copy="${h(link)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button></div>` : ''}</div></div>`;
  };
  const popup = openPopup({
    kind: 'register',
    title: t('reg.title'),
    glyph: 'register',
    width: 560,
    body: `${app.desktop ? serverField(app, address) : ''}
      ${field('meetingCode', 'join.code', `<input type="text" data-code spellcheck="false" value="${h(code)}" placeholder="123-4567-890" aria-label="${h(t('join.code'))}" />`)}
      ${field('user', 'reg.name', `<input type="text" data-name maxlength="60" value="${h(app.profileName())}" aria-label="${h(t('reg.name'))}" />`)}
      ${field('email', 'reg.email', `<input type="email" data-email maxlength="120" placeholder="name@example.com" aria-label="${h(t('reg.email'))}" />`)}
      <div data-reg-status></div>
      <p class="popup-error" data-error hidden></p>`,
    foot: `<span class="grow"></span><button class="button" data-cancel>${icon('close')}<span>${h(t('action.close'))}</span></button>
      <button class="button primary" data-ok>${icon('register')}<span>${h(t('reg.go'))}</span></button>
      <button class="button primary" data-join hidden>${icon('meetingJoin')}<span>${h(t('join.go'))}</span></button>`,
    onMount(el, p) {
      const error = el.querySelector('[data-error]');
      const show = () => {
        el.querySelector('[data-reg-status]').innerHTML = status();
        const approved = state?.status === 'approved';
        el.querySelector('[data-join]').hidden = !approved;
        el.querySelector('[data-ok]').hidden = Boolean(state) && state.status !== 'denied';
      };
      const off = s.on?.('registered', (msg) => { if (state && msg.token === state.token) { state = { ...state, ...msg }; show(); } });
      p.result.then(() => off?.());
      el.querySelector(code ? '[data-email]' : '[data-code]').focus();
      el.addEventListener('click', (event) => {
        const c = event.target.closest('[data-copy]');
        if (c) app.copyText(c.dataset.copy);
        if (event.target.closest('[data-cancel]')) p.close(null);
        if (event.target.closest('[data-join]') && state) p.close({ join: true, code: state.code, token: state.token, address });
      });
      el.querySelector('[data-ok]').addEventListener('click', async () => {
        error.hidden = true;
        const c = parseCode(el.querySelector('[data-code]').value);
        const server = el.querySelector('[data-server]')?.value.trim() ?? address;
        if (app.desktop && !server) { error.textContent = t('join.noServer'); error.hidden = false; return; }
        if (!c) { error.textContent = t('join.badCode'); error.hidden = false; return; }
        address = server;
        try {
          state = await s.register({ address: server, code: c, name: el.querySelector('[data-name]').value.trim(), email: el.querySelector('[data-email]').value.trim() });
          show();
        } catch (e) { error.textContent = t(`error.${e.message}`, null, e.message); error.hidden = false; }
      });
    },
  });
  return popup.result;
}

/** The host's list of registrants: approve, deny; copy the registration link. */
export function registrantsPopup(app, { code, server = '', hostKey = '', title = '' }) {
  const s = app.session;
  let list = [];
  const counts = () => ['pending', 'approved', 'denied'].map((k) => `<span class="badge ${k}">${h(t(`reg.status.${k}`))} ${list.filter((r) => r.status === k).length}</span>`).join('');
  const rows = () => (list.length ? list.map((r) => `<div class="reg-row ${r.status}" data-token="${h(r.token)}">${icon(r.status === 'approved' ? 'check' : r.status === 'denied' ? 'reject' : 'hourglass')}<span class="reg-who"><b>${h(r.name)}</b><small class="muted">${h(r.email)}</small></span><small class="muted">${h(new Date(r.at).toLocaleString())}</small>
      <button class="icon-button ok" data-decide="approved" ${r.status === 'approved' ? 'disabled' : ''} title="${h(t('reg.approve'))}" aria-label="${h(t('reg.approve'))}">${icon('check')}</button>
      <button class="icon-button danger" data-decide="denied" ${r.status === 'denied' ? 'disabled' : ''} title="${h(t('reg.deny'))}" aria-label="${h(t('reg.deny'))}">${icon('reject')}</button></div>`).join('')
    : `<p class="popup-hint">${icon('info')}<span>${h(t('reg.noneYet'))}</span></p>`);
  const link = app.registerLink(code, server);
  const popup = openPopup({
    kind: 'registrants',
    title: t('reg.registrantsOf', { title }),
    glyph: 'register',
    width: 640,
    body: `${field('copyLink', 'reg.linkLabel', `<code class="link" title="${h(link)}">${h(link)}</code><button class="icon-button" data-copy="${h(link)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`)}
      <div class="reg-counts" data-counts></div><div class="reg-list" data-list>${h(t('join.looking'))}</div><p class="popup-error" data-error hidden></p>`,
    foot: `<button class="button" data-approve-all>${icon('check')}<span>${h(t('reg.approveAll'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const draw = () => { el.querySelector('[data-counts]').innerHTML = counts(); el.querySelector('[data-list]').innerHTML = rows(); };
      const fail = (e) => { const x = el.querySelector('[data-error]'); x.textContent = t(`error.${e.message}`, null, e.message); x.hidden = false; };
      const ask = (extra = {}) => s.registrants({ address: server, code, hostKey, ...extra }).then((l) => { list = l; draw(); }, fail);
      const off = s.on?.('registrants', (msg) => { if (msg.code === code) { list = msg.list ?? []; draw(); } });
      p.result.then(() => off?.());
      ask();
      el.addEventListener('click', async (event) => {
        const c = event.target.closest('[data-copy]');
        if (c) app.copyText(c.dataset.copy);
        const d = event.target.closest('[data-decide]');
        if (d) ask({ token: d.closest('[data-token]').dataset.token, status: d.dataset.decide });
        if (event.target.closest('[data-approve-all]')) for (const r of list.filter((x) => x.status === 'pending')) await ask({ token: r.token, status: 'approved' });
      });
    },
  });
  return popup.result;
}

// ───────────────────────── interpretation (the hosts' setup)

/** Resolves with { on, languages, interpreters: [{id, a, b}] } or null. */
export function interpretationPopup(app) {
  const s = app.session;
  const cur = s.m?.interpretation ?? { on: false, languages: [], interpreters: [] };
  let languages = cur.languages.length ? [...cur.languages] : ['ko', 'en'];
  let rows = cur.interpreters.map((x) => ({ ...x }));
  const people = () => [...s.people.values()].filter((p) => !p.waiting && p.device !== 'phone' && p.role !== 'viewer');
  const langLabel = (l) => t(`tlang.${l}`);
  const rowHtml = (r, i) => `<div class="interp-row" data-row="${i}">
      ${select(`data-who="${i}"`, r.id, people().map((p) => p.id), (id) => s.people.get(Number(id))?.name ?? '?', () => 'user', t('interp.person'))}
      ${select(`data-a="${i}"`, r.a, languages, langLabel, () => 'interpretation', t('interp.langA'))}
      <span class="interp-arrows">${icon('reverse')}</span>
      ${select(`data-b="${i}"`, r.b, languages, langLabel, () => 'interpretation', t('interp.langB'))}
      <button class="icon-button danger" data-remove="${i}" title="${escapeHtml(t('interp.remove'))}" aria-label="${escapeHtml(t('interp.remove'))}">${icon('close')}</button></div>`;
  const body = () => `${field('interpretation', 'interp.on', sw('data-interp-on', cur.on, 'interp.on'), 'interp.onTip')}
      <div class="section-title">${icon('globe')}<span>${escapeHtml(t('interp.languages'))}</span></div>
      <div class="anim-chips interp-langs">${TRANSLATE_LANGS.map((l) => `<button class="anim-chip ${languages.includes(l) ? 'active on' : ''}" data-lang="${l}" aria-pressed="${languages.includes(l)}">${icon('interpretation')}<span>${escapeHtml(langLabel(l))}</span></button>`).join('')}</div>
      <div class="section-title">${icon('users')}<span>${escapeHtml(t('interp.interpreters'))}</span></div>
      <div class="interp-rows">${rows.length ? rows.map(rowHtml).join('') : `<p class="popup-hint">${icon('info')}<span>${escapeHtml(t('interp.none'))}</span></p>`}</div>
      <button class="button" data-add ${people().length ? '' : 'disabled'}>${icon('userAdd')}<span>${escapeHtml(t('interp.add'))}</span></button>
      <p class="popup-error" data-error hidden></p>`;
  const popup = openPopup({
    kind: 'interpretation',
    title: t('interp.setup'),
    glyph: 'interpretation',
    width: 640,
    body: body(),
    foot: footButtons('action.cancel', 'action.apply', 'check'),
    onMount(el, p) {
      const host = el.querySelector('.popup-body') ?? el;
      const read = () => {
        for (const r of rows.keys()) {
          const row = el.querySelector(`[data-row="${r}"]`);
          if (!row) continue;
          rows[r] = { id: Number(row.querySelector('[data-who]').value), a: row.querySelector('[data-a]').value, b: row.querySelector('[data-b]').value };
        }
        cur.on = el.querySelector('[data-interp-on]').checked;
      };
      const redraw = () => { read(); host.innerHTML = body(); };
      el.addEventListener('click', (event) => {
        const chip = event.target.closest('[data-lang]');
        if (chip) {
          read();
          const l = chip.dataset.lang;
          languages = languages.includes(l) ? languages.filter((x) => x !== l) : TRANSLATE_LANGS.filter((x) => x === l || languages.includes(x));
          rows = rows.map((r) => ({ ...r, a: languages.includes(r.a) ? r.a : languages[0] ?? '', b: languages.includes(r.b) ? r.b : languages[1] ?? '' }));
          host.innerHTML = body();
          return;
        }
        const add = event.target.closest('[data-add]');
        if (add) { read(); const used = new Set(rows.map((r) => r.id)); const who = people().find((x) => !used.has(x.id)) ?? people()[0]; rows.push({ id: who.id, a: languages[0] ?? '', b: languages[1] ?? languages[0] ?? '' }); redraw(); return; }
        const rm = event.target.closest('[data-remove]');
        if (rm) { read(); rows.splice(Number(rm.dataset.remove), 1); host.innerHTML = body(); }
      });
      el.querySelector('[data-ok]').addEventListener('click', () => {
        read();
        const error = el.querySelector('[data-error]');
        const bad = rows.find((r) => !r.a || !r.b || r.a === r.b);
        if (cur.on && !languages.length) { error.textContent = t('interp.needLanguage'); error.hidden = false; return; }
        if (bad) { error.textContent = t('interp.samePair'); error.hidden = false; return; }
        p.close({ on: cur.on, languages, interpreters: rows });
      });
    },
  });
  return popup.result;
}

// ───────────────────────── security (the host's meeting settings)

export const SETTING_GROUPS = [
  ['security', [['waitingRoom', 'waitingRoom'], ['joinBeforeHost', 'meetingJoin'], ['allowRejoin', 'rejoin'], ['muteOnEntry', 'micOff'], ['videoOnEntry', 'camera']]],
  ['participants', [['allowUnmute', 'mic'], ['allowVideo', 'camera'], ['allowRename', 'rename'], ['allowReactions', 'reaction'], ['allowRecordRequest', 'record'], ['showJoinLeave', 'users'], ['focusMode', 'focusMode']]],
  ['sharing', [['share', 'screenShare', ['all', 'hosts']], ['multiShare', 'monitors'], ['allowAnnotate', 'annotate'], ['watermark', 'watermark'], ['whiteboard', 'whiteboard', ['all', 'hosts']]]],
  ['chat', [['chat', 'chat', ['all', 'hosts', 'none']], ['privateChat', 'user'], ['chatFiles', 'sendFile']]],
  ['more', [['notes', 'notes', ['all', 'hosts']], ['qa', 'qa'], ['anonymousQa', 'viewer'], ['captions', 'captions']]],
];

export function securityPopup(app) {
  const draw = () => {
    const m = app.session.m;
    const st = m?.settings ?? {};
    return `${field(m?.locked ? 'lock' : 'lockOpen', 'setting.locked', sw('data-lock', m?.locked, 'setting.locked'), 'setting.locked.tip')}
      ${maxPeopleField(st.maxPeople)}
      ${ssoFields(app, st)}
      <label class="prompt-field" title="${h(t('setting.waitingMessage.tip'))}"><span>${icon('waitingRoom')} ${h(t('setting.waitingMessage'))}</span><textarea data-waiting-message rows="2" maxlength="500" placeholder="${h(t('setting.waitingMessage.hint'))}" aria-label="${h(t('setting.waitingMessage'))}">${h(st.waitingMessage ?? '')}</textarea></label>
      ${SETTING_GROUPS.map(([group, rows]) => `<div class="section-title">${icon(rows[0][1])}<span>${h(t(`settingGroup.${group}`))}</span></div>
        ${rows.map(([key, glyph, values]) => field(glyph, `setting.${key}`, app.session.locked(key) ? `<span class="held" data-held="${key}" title="${h(t('policy.held'))}">${icon('lock')}<b>${h(values ? t(`setting.value.${st[key]}`) : t(st[key] ? 'policy.on' : 'policy.off'))}</b></span>` : values ? seg(`s:${key}`, st[key], values, (v) => t(`setting.value.${v}`)) : sw(`data-setting="${key}"`, st[key], `setting.${key}`), app.session.locked(key) ? 'policy.held' : `setting.${key}.tip`)).join('')}`).join('')}`;
  };
  openPopup({
    kind: 'security',
    title: t('security.title'),
    glyph: 'security',
    width: 600,
    height: 680,
    body: `<div data-security>${draw()}</div>`,
    foot: `<button class="button danger" data-suspend title="${h(t('security.suspendTip'))}">${icon('pause')}<span>${h(t('security.suspend'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const off = app.onSession('meeting', () => { if (!el.querySelector('input:focus, textarea:focus')) el.querySelector('[data-security]').innerHTML = draw(); });
      p.result.then(off);
      el.querySelector('[data-suspend]').addEventListener('click', () => suspendPopup(app));
      el.addEventListener('change', (event) => {
        if (event.target.matches('[data-lock]')) app.session.hostAction('lock', { on: event.target.checked });
        if (event.target.matches('[data-waiting-message]')) app.session.hostAction('set', { key: 'waitingMessage', value: event.target.value.trim().slice(0, 500) });
        if (event.target.matches('[data-alt-hosts]')) app.session.hostAction('set', { key: 'altHosts', value: altHostsOf(el) });
        const s = event.target.closest('[data-setting]');
        if (s) app.session.hostAction('set', { key: s.dataset.setting, value: s.checked });
      });
      bindSegments(el, (key, value) => app.session.hostAction('set', { key: key.slice(2), value }));
      bindSteppers(el, (key, value) => { if (key === 'maxPeople') app.session.hostAction('set', { key, value }); });
    },
  });
}

/** Stops everything participants do at once (after asking). */
export async function suspendPopup(app) {
  const c = await choicePopup({ kind: 'suspend', title: t('security.suspend'), message: t('security.suspendConfirm'), glyph: 'pause', choices: [{ id: 'no', label: t('action.cancel'), glyph: 'close' }, { id: 'yes', label: t('security.suspendNow'), glyph: 'pause', danger: true }] });
  if (c === 'yes') app.session.hostAction('suspend');
}

// ───────────────────────── report a participant

export const REPORT_REASONS = ['inappropriate', 'harassment', 'spam', 'disruption', 'other'];

/** Tells the hosts about a person: resolves with { reason, text } or null. */
export function reportPopup(person) {
  let reason = 'inappropriate';
  const popup = openPopup({
    kind: 'report',
    title: t('report.title', { name: person.name }),
    glyph: 'flag',
    width: 520,
    body: `<p class="muted">${h(t('report.hint'))}</p>
      ${field('flag', 'report.reason', select('data-reason', reason, REPORT_REASONS, (r) => t(`report.reason.${r}`), () => 'flag', t('report.reason')))}
      <label class="prompt-field"><span>${h(t('report.details'))}</span><textarea data-text rows="4" maxlength="500" placeholder="${h(t('report.detailsHint'))}" aria-label="${h(t('report.details'))}"></textarea></label>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button><button class="button primary" data-send>${icon('flag')}<span>${h(t('report.send'))}</span></button>`,
    onMount(el, p) {
      el.querySelector('[data-reason]').addEventListener('change', (event) => { reason = event.target.value; });
      el.querySelector('[data-send]').addEventListener('click', () => p.close({ reason, text: el.querySelector('[data-text]').value.trim() }));
    },
  });
  return popup.result.then((r) => (r && typeof r === 'object' ? r : null));
}

// ───────────────────────── polls

/** A new or changed poll: { question, options, multi, anonymous, correct, launch } or null. */
export function pollPopup(app, existing = null) {
  let options = existing?.options?.length ? [...existing.options] : ['', ''];
  let correct = new Set(existing?.correct ?? []);
  const popup = openPopup({
    kind: 'poll',
    title: t(existing ? 'poll.editTitle' : 'poll.newTitle'),
    glyph: 'poll',
    width: 600,
    body: `${field('qa', 'poll.question', `<input type="text" data-question maxlength="300" value="${h(existing?.question ?? '')}" aria-label="${h(t('poll.question'))}" />`)}
      <div class="section-title">${icon('list')}<span>${h(t('poll.options'))}</span><span class="grow"></span><span class="muted small">${h(t('poll.correctHint'))}</span></div>
      <div class="poll-options" data-options></div>
      <button class="button small" data-add-option>${icon('plus')}<span>${h(t('poll.addOption'))}</span></button>
      ${field('checkboxes', 'poll.multi', sw('data-multi', existing?.multi, 'poll.multi'))}
      ${field('viewer', 'poll.anonymous', sw('data-anonymous', existing?.anonymous, 'poll.anonymous'), 'poll.anonymousTip')}
      <p class="popup-error" data-error hidden></p>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button>
      <button class="button" data-save="draft">${icon('save')}<span>${h(t('poll.saveDraft'))}</span></button>
      ${existing ? '' : `<button class="button primary" data-save="launch">${icon('play')}<span>${h(t('poll.launch'))}</span></button>`}`,
    onMount(el, p) {
      const list = el.querySelector('[data-options]');
      const drawOptions = () => {
        list.innerHTML = options.map((o, i) => `<div class="poll-option-row"><label class="check-row" title="${h(t('poll.correct'))}"><input type="checkbox" data-correct="${i}" ${correct.has(i) ? 'checked' : ''} aria-label="${h(t('poll.correct'))}" /></label><input type="text" data-option="${i}" maxlength="200" value="${h(o)}" placeholder="${h(t('poll.optionN', { n: i + 1 }))}" aria-label="${h(t('poll.optionN', { n: i + 1 }))}" /><button class="icon-button danger" data-remove-option="${i}" ${options.length <= 2 ? 'disabled' : ''} title="${h(t('action.remove'))}" aria-label="${h(t('action.remove'))}">${icon('trash')}</button></div>`).join('');
        el.querySelector('[data-add-option]').disabled = options.length >= 10;
      };
      drawOptions();
      el.querySelector('[data-question]').focus();
      el.addEventListener('input', (event) => { if (event.target.matches('[data-option]')) options[Number(event.target.dataset.option)] = event.target.value; });
      el.addEventListener('change', (event) => { if (event.target.matches('[data-correct]')) { const i = Number(event.target.dataset.correct); if (event.target.checked) correct.add(i); else correct.delete(i); } });
      el.addEventListener('click', (event) => {
        if (event.target.closest('[data-add-option]') && options.length < 10) { options.push(''); drawOptions(); list.querySelector(`[data-option="${options.length - 1}"]`).focus(); }
        const rm = event.target.closest('[data-remove-option]');
        if (rm) { const i = Number(rm.dataset.removeOption); options.splice(i, 1); correct = new Set([...correct].filter((c) => c !== i).map((c) => (c > i ? c - 1 : c))); drawOptions(); }
        const save = event.target.closest('[data-save]');
        if (save) {
          const question = el.querySelector('[data-question]').value.trim();
          const kept = options.map((o) => o.trim());
          const filled = kept.filter(Boolean);
          const error = el.querySelector('[data-error]');
          if (!question || filled.length < 2) { error.textContent = t('poll.incomplete'); error.hidden = false; return; }
          const index = kept.map((o, i) => (o ? i : -1)).filter((i) => i >= 0);
          p.close({ question, options: filled, correct: [...correct].filter((c) => kept[c]).map((c) => index.indexOf(c)), multi: el.querySelector('[data-multi]').checked, anonymous: el.querySelector('[data-anonymous]').checked, launch: save.dataset.save === 'launch' });
        }
      });
    },
  });
  return popup.result;
}

// ───────────────────────── breakout rooms

export function breakoutPopup(app) {
  let count = Math.max(2, Math.min(50, Math.ceil(([...app.session.people.values()].filter((p) => !p.waiting && p.role === 'participant').length || 4) / 3)));
  let minutes = 0;
  let mode = 'auto';
  const popup = openPopup({
    kind: 'breakout',
    title: t('rooms.setupTitle'),
    glyph: 'breakout',
    width: 560,
    body: `${field('breakout', 'rooms.count', stepperHtml({ key: 'count', value: count, min: 1, max: 50, label: t('rooms.count') }))}
      ${field('shuffle', 'rooms.mode', seg('mode', mode, ['auto', 'manual', 'choose'], (v) => t(`rooms.mode.${v}`)), 'rooms.modeTip')}
      ${field('rejoin', 'rooms.allowReturn', sw('data-allow-return', true, 'rooms.allowReturn'))}
      ${field('timer', 'rooms.minutes', stepperHtml({ key: 'minutes', value: minutes, min: 0, max: 240, step: 5, unit: t('unit.min'), label: t('rooms.minutes') }), 'rooms.minutesTip')}`,
    foot: footButtons('action.cancel', 'rooms.create', 'breakout'),
    onMount(el, p) {
      bindSteppers(el, (key, value) => { if (key === 'count') count = value; else minutes = value; });
      bindSegments(el, (key, value) => { mode = value; });
      el.querySelector('[data-ok]').addEventListener('click', () => p.close({ count, minutes, mode: mode === 'auto' ? 'auto' : 'manual', allowChoose: mode === 'choose', allowReturn: el.querySelector('[data-allow-return]').checked }));
    },
  });
  return popup.result;
}

// ───────────────────────── meeting information

export function meetingInfoPopup(app) {
  const s = app.session;
  const m = s.m ?? {};
  const link = app.meetingLink(s.code, s.conn.address);
  const people = [...s.people.values()].filter((p) => !p.waiting).length;
  openPopup({
    kind: 'meeting-info',
    title: t('info.title'),
    glyph: 'meetingInfo',
    width: 600,
    body: `<dl class="about-table details">
      <dt>${icon('tag')}<span>${h(t('info.meeting'))}</span></dt><dd>${h(m.title ?? s.title)}</dd>
      <dt>${icon('meetingCode')}<span>${h(t('invite.codeLabel'))}</span></dt><dd class="mono">${h(s.code)}</dd>
      <dt>${icon('copyLink')}<span>${h(t('invite.linkLabel'))}</span></dt><dd class="mono" title="${h(link)}">${h(link)}</dd>
      <dt>${icon('password')}<span>${h(t('invite.passcodeLabel'))}</span></dt><dd>${h(m.hasPasscode ? (s.passcode || t('info.passcodeSet')) : t('info.none'))}</dd>
      <dt>${icon('crown')}<span>${h(t('info.host'))}</span></dt><dd>${h([...s.people.values()].find((p) => p.role === 'host')?.name ?? '—')}</dd>
      <dt>${icon('users')}<span>${h(t('info.people'))}</span></dt><dd>${people}</dd>
      <dt>${icon('clock')}<span>${h(t('info.started'))}</span></dt><dd>${h(m.startedAt ? new Date(m.startedAt).toLocaleString() : '—')}</dd>
      <dt>${icon('serverList')}<span>${h(t('info.server'))}</span></dt><dd>${h(`${s.conn.server} · ${s.conn.address || location.host}`)}</dd>
      <dt>${icon('shieldLock')}<span>${h(t('info.connection'))}</span></dt><dd>${h(s.conn.tls || location.protocol === 'https:' ? t('info.tls') : t('info.plain'))}</dd>
      <dt>${icon('fingerprint')}<span>${h(t('info.fingerprint'))}</span></dt><dd class="mono small" title="${h(s.welcome?.fingerprint ?? '')}">${h(s.welcome?.fingerprint ?? '—')}</dd>
      <dt>${icon('network')}<span>${h(t('about.media'))}</span></dt><dd>${h(t(m.sfu ? 'route.viaServer' : 'about.mediaValue'))}</dd>
      <dt>${icon('shieldLock')}<span>${h(t('e2ee.label'))}</span></dt><dd data-e2ee-state>${h(t(s.e2ee ? 'e2ee.on' : 'e2ee.offState'))}</dd>
      ${s.e2ee ? `<dt>${icon('shield')}<span>${h(t('e2ee.code'))}</span></dt><dd><code class="e2ee-code" data-e2ee-code>${h(t('e2ee.waitKey'))}</code><small class="muted">${h(t('e2ee.codeTip'))}</small></dd>` : ''}
    </dl>`,
    foot: `<button class="button" data-copy-link>${icon('copyLink')}<span>${h(t('invite.copyLink'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      el.querySelector('[data-copy-link]').addEventListener('click', () => app.copyText(link));
      if (!s.e2ee) return;
      const fill = () => s.securityCode().then((code) => { const c = el.querySelector('[data-e2ee-code]'); if (c) c.textContent = code || t('e2ee.waitKey'); });
      fill();
      const offs = [app.onSession('e2ee', fill), app.onSession('media', fill), app.onSession('people', fill)];
      p.result.then(() => offs.forEach((off) => off()));
    },
  });
}

// ───────────────────────── going live

/** The host sends the meeting out live: the server's own live page (a link to share) and/or a
 *  streaming service (its RTMP address and stream key). */
export function livePopup(app, sources) {
  const s = app.session;
  const saved = app.state.settings;
  const draw = () => {
    const live = s.m?.live ?? {};
    const url = live.page && s.m?.liveUrl ? app.serverUrl(s.m.liveUrl) : '';
    const state = live.rtmp ? t(`live.state.${live.rtmp}`) : t('live.state.off');
    return `<div class="section-title">${icon('liveStream')}<span>${h(t('live.page'))}</span></div>
      ${field('liveStream', 'live.pageOn', sw('data-live-page', Boolean(live.page), 'live.pageOn'), 'live.pageTip')}
      ${url ? field('copyLink', 'live.pageLink', `<code class="link" data-live-url title="${h(url)}">${h(url)}</code><button class="icon-button" data-copy="${h(url)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`) : ''}
      <div class="section-title">${icon('broadcast')}<span>${h(t('live.service'))}</span></div>
      ${field('web', 'live.url', `<input type="text" data-live-rtmp spellcheck="false" placeholder="rtmp://…/live" value="${h(saved.liveUrl ?? '')}" aria-label="${h(t('live.url'))}" ${live.rtmp === 'live' || live.rtmp === 'connecting' ? 'disabled' : ''} />`, 'live.urlTip')}
      ${field('password', 'live.key', `<input type="password" data-live-key spellcheck="false" autocomplete="off" value="${h(saved.liveKey ?? '')}" aria-label="${h(t('live.key'))}" ${live.rtmp === 'live' || live.rtmp === 'connecting' ? 'disabled' : ''} />`)}
      ${field('signalGood', 'live.status', `<span class="badge ${live.rtmp === 'live' ? 'ok' : live.rtmp === 'error' ? 'bad' : 'info'}" data-live-state>${h(state)}</span>${live.rtmpError ? `<small class="muted" data-live-error>${h(live.rtmpError)}</small>` : ''}`)}
      <div class="row-buttons"><button class="button ${live.rtmp === 'live' || live.rtmp === 'connecting' ? 'danger' : 'primary'}" data-live-service>${icon(live.rtmp === 'live' || live.rtmp === 'connecting' ? 'liveStop' : 'liveStream')}<span>${h(t(live.rtmp === 'live' || live.rtmp === 'connecting' ? 'live.stopService' : 'live.startService'))}</span></button></div>
      <p class="popup-hint">${icon('info')}<span>${h(t('live.note'))}</span></p>`;
  };
  openPopup({
    kind: 'live',
    title: t('live.title'),
    glyph: 'liveStream',
    width: 620,
    body: `<div data-live>${draw()}</div>`,
    foot: `<span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const redraw = () => { if (!el.querySelector('input:focus')) el.querySelector('[data-live]').innerHTML = draw(); };
      const offs = [app.onSession('meeting', redraw), app.onSession('cloud', redraw)];
      p.result.then(() => offs.forEach((off) => off()));
      const fail = (e) => app.notify('error', app.errorText(e));
      el.addEventListener('change', async (event) => {
        if (!event.target.matches('[data-live-page]')) return;
        if (event.target.checked) await s.startLive({ page: true }, sources).catch(fail);
        else await s.stopLive({ page: true, service: false });
        redraw();
      });
      el.addEventListener('click', async (event) => {
        const c = event.target.closest('[data-copy]');
        if (c) app.copyText(c.dataset.copy);
        if (!event.target.closest('[data-live-service]')) return;
        const on = ['live', 'connecting'].includes(s.m?.live?.rtmp);
        if (on) { await s.stopLive({ page: false, service: true }); redraw(); return; }
        const url = el.querySelector('[data-live-rtmp]').value.trim();
        const key = el.querySelector('[data-live-key]').value.trim();
        if (!url) { el.querySelector('[data-live-rtmp]').focus(); return; }
        app.updateSettings({ liveUrl: url, liveKey: key });
        await s.startLive({ url, key }, sources).catch(fail);
        redraw();
      });
    },
  });
}

// ───────────────────────── the meeting's summary

/** What was said and decided so far: by the server's AI service when it has one, otherwise the
 *  server's built-in summary. Copy, save, or post it in the chat. */
export function summaryPopup(app) {
  const s = app.session;
  const body = (msg) => (msg
    ? `<div class="summary-engine">${icon(msg.engine === 'ai' ? 'sparkles' : 'aiSummary')}<span>${h(t(msg.engine === 'ai' ? 'summary.byAi' : 'summary.builtin'))}</span>${msg.error ? `<small class="muted">${h(t('summary.aiFailed'))}</small>` : ''}</div><div class="markdown summary-text" data-summary-text>${renderMarkdown(msg.text)}</div>`
    : `<div class="row empty">${icon('hourglass')}<span>${h(t('summary.working'))}</span></div>`);
  s.summary = null;
  openPopup({
    kind: 'summary',
    title: t('summary.title'),
    glyph: 'aiSummary',
    width: 680,
    height: 620,
    body: `<div data-summary>${body(null)}</div>`,
    foot: `<button class="button" data-summary-again>${icon('refresh')}<span>${h(t('summary.again'))}</span></button>
      <button class="button" data-summary-chat>${icon('send')}<span>${h(t('summary.toChat'))}</span></button>
      <span class="grow"></span><button class="button" data-summary-save>${icon('save')}<span>${h(t('action.save'))}</span></button>
      <button class="button primary" data-summary-copy>${icon('copy')}<span>${h(t('action.copy'))}</span></button>`,
    onMount(el, p) {
      const off = app.onSession('summary', (msg) => { el.querySelector('[data-summary]').innerHTML = body(msg); });
      p.result.then(off);
      el.addEventListener('click', (event) => {
        const text = s.summary?.text ?? '';
        if (event.target.closest('[data-summary-again]')) { s.summary = null; el.querySelector('[data-summary]').innerHTML = body(null); s.requestSummary(app.state.settings.language); }
        if (!text) return;
        if (event.target.closest('[data-summary-copy]')) app.copyText(text);
        if (event.target.closest('[data-summary-save]')) saveText(text, `summary-${s.code || 'meeting'}.md`).then((path) => { if (path) app.notify('success', t('notice.saved', { path })); });
        if (event.target.closest('[data-summary-chat]')) { s.sendChat('0', text); app.notify('success', t('summary.posted')); }
      });
    },
  });
}

// ───────────────────────── a server's certificate

export function trustPopup(app, { address, fingerprint }) {
  const known = serverOf(address)?.fingerprint ?? '';
  const popup = openPopup({
    kind: 'trust',
    title: t('trust.title'),
    glyph: 'certificate',
    width: 620,
    body: `<div class="confirm-message">${icon('warning', 'icon big danger-text')}<div><p><b>${h(t('trust.changed', { address }))}</b></p><p>${h(t('trust.explain'))}</p></div></div>
      <dl class="about-table details">
        <dt>${icon('fingerprint')}<span>${h(t('trust.before'))}</span></dt><dd class="mono small">${h(known || '—')}</dd>
        <dt>${icon('fingerprint')}<span>${h(t('trust.now'))}</span></dt><dd class="mono small">${h(fingerprint)}</dd>
      </dl>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('trust.no'))}</span></button><button class="button primary danger" data-ok>${icon('certificate')}<span>${h(t('trust.yes'))}</span></button>`,
    onMount(el, p) { el.querySelector('[data-ok]').addEventListener('click', () => p.close(true)); },
  });
  return popup.result;
}

// ───────────────────────── leaving

/** Resolves 'leave', 'end' or null. The host may end the meeting for everyone or hand it on. */
export function leavePopup(app) {
  const host = app.session.isHost;
  const others = [...app.session.people.values()].filter((p) => !p.waiting && p.id !== app.session.myId).length;
  const popup = openPopup({
    kind: 'leave',
    title: t('leave.title'),
    glyph: 'leaveCall',
    width: 520,
    body: `<div class="confirm-message">${icon('leaveCall', 'icon big danger-text')}<p>${h(t(host && others ? 'leave.hostMessage' : 'leave.message'))}</p></div>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button>
      ${host && others ? `<button class="button danger" data-choice="end">${icon('endCall')}<span>${h(t('leave.endAll'))}</span></button>` : ''}
      <button class="button primary danger" data-choice="leave">${icon('leaveCall')}<span>${h(t('leave.leave'))}</span></button>`,
    onMount(el, p) { for (const b of el.querySelectorAll('[data-choice]')) b.addEventListener('click', () => p.close(b.dataset.choice)); },
  });
  return popup.result;
}

// ───────────────────────── team chat

/** A new team chat channel: its name, open to everyone or private, and who is in it. */
export function teamChannelPopup(app) {
  const tm = app.session.team;
  const people = [...(tm?.users.values() ?? [])].filter((u) => u.key !== tm.me).sort((a, b) => a.name.localeCompare(b.name));
  const popup = openPopup({
    kind: 'team-channel',
    title: t('team.newChannel'),
    glyph: 'hash',
    width: 520,
    body: `${field('hash', 'team.channelName', `<input type="text" data-name maxlength="60" placeholder="${h(t('team.channelNameHint'))}" aria-label="${h(t('team.channelName'))}" />`)}
      ${field('globe', 'team.public', sw('data-public', true, 'team.public'), 'team.publicTip')}
      ${people.length ? field('users', 'team.membersLabel', `<div class="team-pick">${people.map((u) => `<label class="team-pick-row"><input type="checkbox" data-member value="${h(u.key)}" /><span>${h(u.name)}</span></label>`).join('')}</div>`) : ''}
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'team.create', 'plus'),
    onMount(el, p) {
      const name = el.querySelector('[data-name]');
      name.focus();
      const done = () => {
        const n = name.value.trim();
        if (!n) { const e = el.querySelector('[data-error]'); e.textContent = t('team.noName'); e.hidden = false; return; }
        p.close({ name: n, public: el.querySelector('[data-public]').checked, members: [...el.querySelectorAll('[data-member]:checked')].map((x) => x.value) });
      };
      el.querySelector('[data-ok]').addEventListener('click', done);
      name.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); done(); } });
    },
  });
  return popup.result;
}
