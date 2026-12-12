// The meeting's popups: join (with a look at one's camera and microphone first), a new meeting,
// scheduling, the invitation (with joining by phone), the host's security settings, the poll editor,
// breakout rooms, the meeting's information, going live, the meeting's summary, a server certificate
// that changed, and leaving.
import { t } from './i18n.js';
import { icon } from './icons.js';
import { bindSteppers, stepperHtml } from './stepper.js';
import { escapeHtml } from './ui/dom.js';
import { renderMarkdown } from './markdown.js';
import { saveText } from './meet/recorder.js';
import { openPopup } from './ui/popups.js';
import { host } from './platform/api.js';
import { Camera, Microphone } from './meet/media.js';
import { parseCode, parseLink } from './meet/link.js';
import { serverOf, store } from './meet/store.js';
import { bindSegments, field, footButtons, seg, sw } from './dialogs.js';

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
        out.innerHTML = found ? `${icon(found.live ? 'liveDot' : 'schedule')}<span>${h(found.title)} · ${h(found.live ? t('join.live', { n: found.people }) : t('join.later', { time: new Date(found.start).toLocaleString() }))}${found.hasPasscode ? ` · ${h(t('join.needsPasscode'))}` : ''}</span>` : `${icon('warning')}<span>${h(t('join.notFound'))}</span>`;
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
          ${field('micOff', 'setting.muteOnEntry', sw('data-setting="muteOnEntry"', false, 'setting.muteOnEntry'))}
          ${field('camera', 'setting.videoOnEntry', sw('data-setting="videoOnEntry"', true, 'setting.videoOnEntry'))}
          ${app.session.welcome?.createPolicy === 'anyone' ? '' : field('key', 'new.createPassword', `<input type="password" data-create-password autocomplete="off" placeholder="${h(t('new.createPasswordHint'))}" aria-label="${h(t('new.createPassword'))}" />`, 'new.createPasswordTip')}
          <p class="popup-error" data-error hidden></p>
        </div></div>`,
    foot: footButtons('action.cancel', 'new.start', 'meetingNew'),
    onMount(el, p) {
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
        const settings = Object.fromEntries([...el.querySelectorAll('[data-setting]')].map((x) => [x.dataset.setting, x.checked]));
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
      ${field('waitingRoom', 'setting.waitingRoom', sw('data-setting="waitingRoom"', settings.waitingRoom, 'setting.waitingRoom'))}
      ${field('meetingJoin', 'setting.joinBeforeHost', sw('data-setting="joinBeforeHost"', settings.joinBeforeHost, 'setting.joinBeforeHost'), 'setting.joinBeforeHost.tip')}
      ${field('micOff', 'setting.muteOnEntry', sw('data-setting="muteOnEntry"', settings.muteOnEntry, 'setting.muteOnEntry'))}
      ${field('camera', 'setting.videoOnEntry', sw('data-setting="videoOnEntry"', settings.videoOnEntry, 'setting.videoOnEntry'))}
      ${existing ? '' : field('key', 'new.createPassword', `<input type="password" data-create-password autocomplete="off" placeholder="${h(t('new.createPasswordHint'))}" aria-label="${h(t('new.createPassword'))}" />`, 'new.createPasswordTip')}
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', existing ? 'action.save' : 'schedule.go', existing ? 'save' : 'schedule'),
    onMount(el, p) {
      bindSteppers(el, (key, value) => { minutes = value; });
      bindSegments(el, (key, value) => { repeat = value; });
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
          settings: Object.fromEntries([...el.querySelectorAll('[data-setting]')].map((x) => [x.dataset.setting, x.checked])),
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
export function inviteText(app, { code, title, passcode = '', start = 0, minutes = 0, server = '' }) {
  const link = app.meetingLink(code, server, passcode);
  const lines = [t('invite.line1', { name: app.profileName() }), '', `${t('invite.titleLabel')}: ${title}`];
  if (start) lines.push(`${t('invite.timeLabel')}: ${new Date(start).toLocaleString()} (${t('invite.minutes', { n: minutes })})`);
  lines.push('', `${t('invite.linkLabel')}: ${link}`, `${t('invite.codeLabel')}: ${code}`);
  if (passcode) lines.push(`${t('invite.passcodeLabel')}: ${passcode}`);
  if (server) lines.push(`${t('invite.serverLabel')}: ${server}`);
  const sip = app.sipAddress(code, passcode, server);
  if (sip) {
    lines.push('', t('invite.phoneTitle'));
    const number = app.session.welcome?.sip?.number;
    if (number) lines.push(`${t('invite.phoneNumber')}: ${number}`, t('invite.phoneKeys', { code: code.replace(/\D/g, '') }));
    lines.push(`${t('invite.phoneSip')}: ${sip}`);
  }
  return lines.join('\n');
}

export function invitePopup(app, info) {
  const text = inviteText(app, info);
  const link = app.meetingLink(info.code, info.server, info.passcode);
  openPopup({
    kind: 'invite',
    title: t('invite.title'),
    glyph: 'invite',
    width: 600,
    body: `${field('meetingCode', 'invite.codeLabel', `<code class="big-code">${h(info.code)}</code><button class="icon-button" data-copy="${h(info.code)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`)}
      ${field('copyLink', 'invite.linkLabel', `<code class="link" title="${h(link)}">${h(link)}</code><button class="icon-button" data-copy="${h(link)}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`)}
      ${info.passcode ? field('password', 'invite.passcodeLabel', `<code>${h(info.passcode)}</code>`) : ''}
      ${app.sipAddress(info.code, info.passcode, info.server) ? field('phone', 'invite.phoneSip', `<code class="link" data-sip title="${h(app.sipAddress(info.code, info.passcode, info.server))}">${h(app.sipAddress(info.code, info.passcode, info.server))}</code><button class="icon-button" data-copy="${h(app.sipAddress(info.code, info.passcode, info.server))}" title="${h(t('action.copy'))}" aria-label="${h(t('action.copy'))}">${icon('copy')}</button>`, 'invite.phoneTip') : ''}
      <textarea class="invite-text" readonly rows="9" aria-label="${h(t('invite.text'))}">${h(text)}</textarea>`,
    foot: `<button class="button" data-mail>${icon('emailInvite')}<span>${h(t('invite.email'))}</span></button>
      ${info.start && app.desktop ? `<button class="button" data-ics>${icon('calendarAdd')}<span>${h(t('invite.calendar'))}</span></button>` : ''}
      <span class="grow"></span><button class="button primary" data-copy-all>${icon('copy')}<span>${h(t('invite.copyAll'))}</span></button>`,
    onMount(el, p) {
      el.addEventListener('click', (event) => {
        const c = event.target.closest('[data-copy]');
        if (c) app.copyText(c.dataset.copy);
        if (event.target.closest('[data-copy-all]')) { app.copyText(text); p.close(true); }
        if (event.target.closest('[data-mail]')) app.openUrl(`mailto:?subject=${encodeURIComponent(info.title)}&body=${encodeURIComponent(text)}`);
        if (event.target.closest('[data-ics]')) host('save_ics', { meeting: { ...info, invite: text, link } }).then((path) => { if (path) app.notify('success', t('notice.saved', { path })); }).catch((e) => app.notify('error', String(e)));
      });
    },
  });
}

// ───────────────────────── security (the host's meeting settings)

export const SETTING_GROUPS = [
  ['security', [['waitingRoom', 'waitingRoom'], ['joinBeforeHost', 'meetingJoin'], ['allowRejoin', 'rejoin'], ['muteOnEntry', 'micOff'], ['videoOnEntry', 'camera']]],
  ['participants', [['allowUnmute', 'mic'], ['allowVideo', 'camera'], ['allowRename', 'rename'], ['allowReactions', 'reaction'], ['allowRecordRequest', 'record'], ['showJoinLeave', 'users']]],
  ['sharing', [['share', 'screenShare', ['all', 'hosts']], ['multiShare', 'monitors'], ['allowAnnotate', 'annotate'], ['whiteboard', 'whiteboard', ['all', 'hosts']]]],
  ['chat', [['chat', 'chat', ['all', 'hosts', 'none']], ['privateChat', 'user'], ['chatFiles', 'sendFile']]],
  ['more', [['notes', 'notes', ['all', 'hosts']], ['qa', 'qa'], ['anonymousQa', 'viewer'], ['captions', 'captions']]],
];

export function securityPopup(app) {
  const draw = () => {
    const m = app.session.m;
    const st = m?.settings ?? {};
    return `${field(m?.locked ? 'lock' : 'lockOpen', 'setting.locked', sw('data-lock', m?.locked, 'setting.locked'), 'setting.locked.tip')}
      ${SETTING_GROUPS.map(([group, rows]) => `<div class="section-title">${icon(rows[0][1])}<span>${h(t(`settingGroup.${group}`))}</span></div>
        ${rows.map(([key, glyph, values]) => field(glyph, `setting.${key}`, values ? seg(`s:${key}`, st[key], values, (v) => t(`setting.value.${v}`)) : sw(`data-setting="${key}"`, st[key], `setting.${key}`), `setting.${key}.tip`)).join('')}`).join('')}`;
  };
  openPopup({
    kind: 'security',
    title: t('security.title'),
    glyph: 'security',
    width: 600,
    height: 680,
    body: `<div data-security>${draw()}</div>`,
    foot: `<span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const off = app.onSession('meeting', () => { if (!el.querySelector('input:focus')) el.querySelector('[data-security]').innerHTML = draw(); });
      p.result.then(off);
      el.addEventListener('change', (event) => {
        if (event.target.matches('[data-lock]')) app.session.hostAction('lock', { on: event.target.checked });
        const s = event.target.closest('[data-setting]');
        if (s) app.session.hostAction('set', { key: s.dataset.setting, value: s.checked });
      });
      bindSegments(el, (key, value) => app.session.hostAction('set', { key: key.slice(2), value }));
    },
  });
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
      <dt>${icon('network')}<span>${h(t('about.media'))}</span></dt><dd>${h(t('about.mediaValue'))}</dd>
    </dl>`,
    foot: `<button class="button" data-copy-link>${icon('copyLink')}<span>${h(t('invite.copyLink'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el) { el.querySelector('[data-copy-link]').addEventListener('click', () => app.copyText(link)); },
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
