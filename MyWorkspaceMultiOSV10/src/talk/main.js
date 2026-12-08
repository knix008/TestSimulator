import '../platform/legacy-names.js';
import './talk.css';
import { gripIcon, icon } from '../icons.js';
import { guardComposition, setHtml } from '../ui/morph.js';
import { waitForService, changeOwnPassword, chatHistory, chatMessages, chatPeople, chatProfile, chatRooms, checkChat, currentSession, fetchChatFile, inviteChat, leaveChat, loginSession, logoutSession, openChat, postChat, postChatFile, rememberLogin, rememberProfile, saveChatProfile, savedLogin, sessionProfile, sessionToken, watchSharedSession } from '../platform/data.js';
import { installTooltips } from '../ui/tooltip.js';
import { bindMentions } from '../ui/mentions.js';
import { closeThisWindow, dragWindow, isDesktop, openMain, openToolWindow, resizeWindow, setWindowTheme, windowControl } from '../platform/native.js';
import { archiveName, conversationText, conversationZip, filePlan, isPicture, leftText, safeFileName } from './archive.js';
import { FONT_SCALE, loadTalkSettings, saveTalkSettings, sendsMessage, talkLanguage, talkSettingsHtml, TALK_DEFAULTS, TALK_SETTINGS_KEY, talkWords } from './talksettings.js';
import { applyFont, applyTheme, resolveTheme } from '../themes.js';
import { loadSettings, refreshSettings, SETTINGS_KEY } from '../domain/settings.js';

const text = {
  ko: {
    product: 'MyWorkspace 대화방',
    chatting: '대화방',
    minimize: '최소화',
    maximize: '최대화',
    restore: '이전 크기로',
    hint: '같은 회사 사람과 대화하고, 작업 알림을 받습니다.',
    account: 'ID',
    password: 'Password',
    changeTitle: '새 암호 정하기',
    changeLead: '처음 로그인했습니다. 관리자가 정해 준 암호 대신, 자신만 아는 새 암호를 정해야 계속할 수 있습니다.',
    changeMine: '지금 암호를 확인한 뒤 새 암호로 바꿉니다.',
    changePassword: '암호 바꾸기',
    current: '지금 암호',
    next: '새 암호',
    again: '다시 입력',
    change: '바꾸기',
    cancel: '취소',
    changed: '암호를 바꿨습니다.',
    rule: '6자 이상, 지금 암호와 다르게 정합니다.',
    teams: '팀',
    noTeam: '팀 없음',
    lead: '팀장',
    errors: {
      password: '암호가 맞지 않습니다.',
      'not-registered': '등록된 사용자가 아닙니다.',
      'password-change': '처음 로그인했습니다. 계속하려면 새 암호를 정하세요.',
      'password-weak': '암호는 6자 이상이어야 합니다.',
      'password-same': '지금 암호와 다른 암호를 정하세요.',
      'password-mismatch': '새 암호 두 칸이 서로 다릅니다.',
      connect: '데이터 서비스에 연결하지 못했습니다.',
      service: '데이터 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.',
      permission: '권한이 없습니다.',
    },
    signIn: '로그인',
    signOut: '로그아웃',
    notices: '알림',
    talks: '대화방',
    people: '연락처',
    group: '단체 대화',
    groupName: '대화 이름',
    create: '만들기',
    needTwo: '두 명 이상을 고르세요.',
    empty: '대화를 고르거나 연락처에서 사람을 누르세요.',
    noMessages: '아직 메시지가 없습니다. 첫 메시지를 보내 보세요.',
    placeholder: '메시지를 입력하세요',
    send: '보내기',
    file: '파일',
    language: 'EN',
    settings: '설정',
    saveText: '대화를 텍스트로 저장 (.txt)',
    saveAll: '대화와 파일·그림을 모두 압축해서 저장 (.zip)',
    download: '내려받기',
    saving: '저장할 내용을 모으는 중…',
    savedAs: '저장했습니다: ',
    leave: '대화방 나가기',
    leaveAsk: '이 대화방에서 나갈까요? 다른 사람에게는 대화방이 그대로 남고 나갔다는 안내가 보입니다. 마지막 사람이 나가면 대화방이 지워집니다.',
    leaveYes: '나가기',
    leftDone: '대화방에서 나왔습니다.',
    leaveFailed: '대화방에서 나오지 못했습니다.',
    alone: '대화 상대가 모두 나갔습니다. 이 대화방에서는 더 보낼 수 없습니다.',
    saveFailed: '저장하지 못했습니다.',
    work: '작업',
    sent: '파일을 보냈습니다.',
    failed: '보내지 못했습니다.',
    show: '비밀번호 표시',
    confirm: '확인',
    confirmed: '확인함',
    personal: '이 알림은 로그인한 사람만 확인합니다.',
    mine: '내 정보',
    details: '연락처 정보',
    name: '이름',
    title: '직급',
    team: '팀',
    phone: '휴대폰',
    email: '메일',
    photo: '사진',
    save: '저장',
    close: '닫기',
    saved: '저장했습니다.',
    invite: '초대',
    inviteHint: '이 개인 대화에 여러 사람을 초대할 수 있습니다.',
    inviteNeed: '먼저 개인 대화를 고르세요.',
    inviteDone: '초대했습니다.',
    back: '대화 목록',
    openPage: '이 페이지 열기',
    kinds: {
      created: '새 이슈', assign: '담당 변경', comment: '이슈 의견', transition: '상태 변경', worklog: '작업 시간 기록',
      page: '페이지 수정', 'page-comment': '페이지 댓글', mention: '회원님을 언급했습니다', document: '문서 수정', link: '이슈 연결', delete: '삭제',
    },
  },
  en: {
    product: 'MyWorkspace Chatting',
    chatting: 'Chatting',
    minimize: 'Minimize',
    maximize: 'Maximize',
    restore: 'Restore',
    hint: 'Chat with people in this company and receive work notices.',
    account: 'ID',
    password: 'Password',
    changeTitle: 'Choose a new password',
    changeLead: 'This is your first sign-in. Replace the password you were given with one only you know to continue.',
    changeMine: 'Confirm the current password, then choose a new one.',
    changePassword: 'Change password',
    current: 'Current password',
    next: 'New password',
    again: 'Repeat',
    change: 'Change',
    cancel: 'Cancel',
    changed: 'Your password is changed.',
    rule: 'At least 6 characters, different from the current one.',
    teams: 'Teams',
    noTeam: 'No team',
    lead: 'Lead',
    errors: {
      password: 'That password does not match.',
      'not-registered': 'That account is not registered.',
      'password-change': 'This is your first sign-in. Choose a new password to continue.',
      'password-weak': 'A password needs at least 6 characters.',
      'password-same': 'Choose a password different from the current one.',
      'password-mismatch': 'The two new password boxes do not match.',
      connect: 'Could not reach the data service.',
      service: 'The data service did not answer. Try again in a moment.',
      permission: 'You do not have permission.',
    },
    signIn: 'Sign in',
    signOut: 'Sign out',
    notices: 'Notices',
    talks: 'Chats',
    people: 'Contacts',
    group: 'Group talk',
    groupName: 'Chat name',
    create: 'Create',
    needTwo: 'Choose at least two people.',
    empty: 'Choose a talk, or press a person in Contacts.',
    noMessages: 'No messages yet. Send the first one.',
    placeholder: 'Write a message',
    send: 'Send',
    file: 'File',
    language: 'KO',
    settings: 'Settings',
    saveText: 'Save the conversation as text (.txt)',
    saveAll: 'Save everything — messages, files and pictures — as a .zip',
    download: 'Download',
    saving: 'Gathering what to save…',
    savedAs: 'Saved: ',
    leave: 'Leave the room',
    leaveAsk: 'Leave this room? It stays for the others, who see that you left. When the last person leaves, the room is deleted.',
    leaveYes: 'Leave',
    leftDone: 'You left the room.',
    leaveFailed: 'Could not leave the room.',
    alone: 'Everyone else has left. Nothing more can be sent in this room.',
    saveFailed: 'Could not save.',
    work: 'Work',
    sent: 'The file was sent.',
    failed: 'That could not be sent.',
    show: 'Show password',
    confirm: 'Confirm',
    confirmed: 'Confirmed',
    personal: 'Only the signed-in person confirms these notices.',
    mine: 'My details',
    details: 'Contact details',
    name: 'Name',
    title: 'Title',
    team: 'Team',
    phone: 'Phone',
    email: 'Email',
    photo: 'Photo',
    save: 'Save',
    close: 'Close',
    saved: 'Saved.',
    invite: 'Invite',
    inviteHint: 'Invite more people into this personal talk.',
    inviteNeed: 'Choose a personal talk first.',
    inviteDone: 'Invited.',
    back: 'Chats',
    openPage: 'Open this page',
    kinds: {
      created: 'New issue', assign: 'Assignment', comment: 'Issue comment', transition: 'Status change', worklog: 'Work logged',
      page: 'Page updated', 'page-comment': 'Page comment', mention: 'You were mentioned', document: 'Document updated', link: 'Issue linked', delete: 'Deleted',
    },
  },
};

const state = {
  language: 'ko',
  talk: { ...TALK_DEFAULTS },
  pictures: new Map(),
  note: '',
  leaving: '',
  maximized: false,
  rooms: [],
  people: [],
  roomId: '',
  messages: [],
  error: '',
  account: '',
  password: '',
  groupOpen: false,
  picked: new Set(),
  groupName: '',
  profile: null,
  profileError: '',
  photos: {},
  pane: 'talks',
  threadOpen: false,
  mustChange: false,
  currentPw: '',
};

/** 'settings' in the chat settings window (chat.html?tool=settings), else ''. */
const TOOL = new URLSearchParams(globalThis.location?.search || '').get('tool') || '';

function t(key) { return text[state.language][key] || key; }
/** An error code from the data service, in words. */
function errorText(error) { const code = error?.message || ''; return text[state.language].errors[code] || (code && code !== 'connect' ? code : t('failed')); }
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }

const SKIN = ['#f6d7b8', '#e7b98a', '#c68642', '#8d5524', '#f3c7a1', '#d9a066'];
const HAIR = ['#2b2118', '#6b3e26', '#1f2937', '#b45309', '#4c1d95', '#0f766e'];
const SHIRT = ['#2563eb', '#db2777', '#0d9488', '#ea580c', '#4f46e5', '#16a34a'];

function hash(text) {
  let value = 0;
  for (const char of String(text || '?')) value = (value * 33 + char.charCodeAt(0)) >>> 0;
  return value;
}

function portraitSvg(seed) {
  const value = hash(seed);
  const skin = SKIN[value % SKIN.length];
  const hair = HAIR[(value >> 3) % HAIR.length];
  const shirt = SHIRT[(value >> 6) % SHIRT.length];
  const style = (value >> 9) % 3;
  const hairPath = style === 0
    ? `<path d="M16 40c-6-20 8-30 32-28 20 2 28 14 24 28-8-12-18-16-28-12-8 2-18 6-28 12z" fill="${hair}"/>`
    : style === 1
      ? `<path d="M18 44c0-22 12-34 30-34s30 12 30 34c-8-10-18-14-30-14s-22 4-30 14z" fill="${hair}"/>`
      : `<path d="M22 36c2-16 12-24 26-24s24 8 26 24c-6 6-12 2-16-4-6 8-14 8-20 0-4 6-10 8-16 4z" fill="${hair}"/>`;
  return `<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="48" fill="${shirt}"/><circle cx="48" cy="42" r="18" fill="${skin}"/>${hairPath}<ellipse cx="48" cy="88" rx="26" ry="16" fill="${shirt}"/></svg>`;
}

function photoOf(person) {
  const cached = state.photos[person?.id];
  if (cached) return cached;
  const photo = String(person?.photo || '');
  return photo.startsWith('data:image/') ? photo : '';
}

function faceHtml(person, size = '') {
  const photo = photoOf(person);
  const body = photo ? `<img src="${esc(photo)}" alt="">` : portraitSvg(person?.id || person?.name);
  return `<span class="avatar${size ? ` ${size}` : ''}" data-face="${esc(person?.id || '')}">${body}</span>`;
}

function rememberFaces() {
  for (const person of state.people) {
    if (!person.hasPhoto) {
      delete state.photos[person.id];
      continue;
    }
    if (state.photos[person.id]) continue;
    const id = person.id;
    chatProfile(id).then((result) => {
      const photo = result.person?.photo || '';
      if (!photo) return;
      state.photos[id] = photo;
      document.querySelectorAll(`[data-face="${id}"]`).forEach((slot) => {
        slot.innerHTML = `<img src="${esc(photo)}" alt="">`;
      });
    }).catch(() => {});
  }
}

function loadLanguage() {
  // Talk may be the first window after installing: it takes the installer's language too.
  const installed = globalThis.__MYWORKSPACE_INSTALL_LANGUAGE__;
  const token = globalThis.__MYWORKSPACE_INSTALL_LANGUAGE_TOKEN__;
  try {
    if ((installed === 'ko' || installed === 'en') && localStorage.getItem('myworkspace-install-language') !== token) {
      const kept = JSON.parse(localStorage.getItem('myworkspace-settings') || '{}');
      localStorage.setItem('myworkspace-settings', JSON.stringify({ ...kept, language: installed }));
      if (token) localStorage.setItem('myworkspace-install-language', token);
    }
  } catch { /* storage is off: the default language is used */ }
  try {
    const settings = JSON.parse(localStorage.getItem('myworkspace-settings') || '{}');
    state.talk = loadTalkSettings();
    state.language = talkLanguage(state.talk, settings.language);
  } catch { state.language = 'ko'; }
  applyLook();
  document.documentElement.lang = state.language;
}

/** The main program's theme and font, read from the settings both windows share. */
function applyLook(fresh = false) {
  const settings = fresh ? refreshSettings() : loadSettings();
  const dark = Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  applyTheme(resolveTheme(settings.theme, dark, settings.customTheme));
  applyFont(settings);
  setWindowTheme(document.documentElement.dataset.mode === 'dark');
  const root = document.documentElement;
  root.style.setProperty('--talk-scale', String(FONT_SCALE[state.talk.fontSize] || 1));
  root.classList.toggle('talk-no-time', !state.talk.showTime);
  root.classList.toggle('talk-no-pictures', !state.talk.picturePreview);
}

// A theme or font changed in the main window (or the OS turned dark, for the "system" theme) shows here at once.
window.addEventListener('storage', (event) => {
  if (event.key === SETTINGS_KEY || event.key === TALK_SETTINGS_KEY || event.key === null) {
    const before = state.language;
    loadLanguage();
    applyLook(true);
    if (TOOL === 'settings') paintSettings();
    else if (state.language !== before || event.key !== SETTINGS_KEY) paint({ full: true });
  }
});
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyLook(true));

function roomTitle(room) {
  if (room.kind === 'notices') {
    const mine = state.people.find((person) => person.id === state.self)?.name || '';
    return mine ? `${mine} · ${t('notices')}` : t('notices');
  }
  return room.name || t('talks');
}

function railButton(pane, glyph, label, extra = '') {
  const active = state.pane === pane ? ' active' : '';
  return `<button type="button" class="rail-button${active}" data-pane="${pane}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}${extra}</button>`;
}

function personalRoom() {
  const room = state.rooms.find((item) => item.id === state.roomId);
  return room && room.kind !== 'notices' ? room : null;
}

function stageHtml() {
  if (state.pane === 'people') {
    return `<div class="stage-page"><h2>${icon('people')}<span>${esc(t('people'))}</span></h2><div class="people">${personButtons()}</div></div>`;
  }
  if (state.pane === 'profile') return `<div class="stage-page">${profileCard() || `<p class="empty">${icon('user')}<span>${esc(t('details'))}</span></p>`}</div>`;
  if (state.pane === 'invite') return inviteHtml();
  if (state.pane === 'password') return `<div class="stage-page">${passwordForm(false)}</div>`;
  if (state.pane === 'notices') return threadHtml(true);
  if (state.threadOpen && personalRoom()) return threadHtml(false);
  return `<div class="stage-page"><h2>${icon('comment')}<span>${esc(t('talks'))}</span></h2>${state.note ? `<p class="talk-note">${esc(state.note)}</p>` : ''}<div class="rooms">${roomList()}</div></div>`;
}

function threadHtml(notices) {
  const room = state.rooms.find((item) => item.id === state.roomId);
  const title = room ? roomTitle(room) : (notices ? t('notices') : t('talks'));
  const back = notices ? '' : `<button type="button" data-action="back-talks" title="${esc(t('back'))}" aria-label="${esc(t('back'))}">${icon('chevronLeft')}</button>`;
  const invite = notices || room?.alone ? '' : `<button type="button" data-pane="invite" title="${esc(t('invite'))}" aria-label="${esc(t('invite'))}">${icon('plus')}</button>`;
  const leave = notices || !room ? '' : `<button type="button" data-action="leave-room" data-id="${esc(room.id)}" title="${esc(t('leave'))}" aria-label="${esc(t('leave'))}">${icon('logout')}</button>`;
  const asking = !notices && room && state.leaving === room.id
    ? `<div class="talk-leave-ask" role="alertdialog"><p>${icon('logout')}<span>${esc(t('leaveAsk'))}</span></p><div><button type="button" class="quiet" data-action="leave-cancel">${icon('close')}<span>${esc(t('cancel'))}</span></button><button type="button" class="danger" data-action="leave-yes" data-id="${esc(room.id)}">${icon('logout')}<span>${esc(t('leaveYes'))}</span></button></div></div>`
    : '';
  // Nobody else left in a personal talk: say so, and nothing more can be sent there.
  const alone = !notices && room?.alone;
  const off = alone ? ' disabled' : '';
  return `<div class="thread">
    <div class="thread-head">${back}<b>${icon(notices ? 'bell' : 'comment')}<span>${esc(title)}</span></b>${saveButtons()}${invite}${leave}</div>
    ${asking}
    ${state.note ? `<p class="talk-note">${esc(state.note)}</p>` : ''}
    <div class="messages" id="messages">${messageHtml()}</div>
    ${alone ? `<p class="talk-alone">${icon('people')}<span>${esc(t('alone'))}</span></p>` : ''}
    <form class="composer${alone ? ' off' : ''}">
      <button type="button" class="attach" data-action="file" title="${esc(t('file'))}" aria-label="${esc(t('file'))}"${off}>${icon('paperclip')}</button>
      <textarea id="draft" rows="1" placeholder="${esc(t('placeholder'))}"${off}></textarea>
      <button type="submit" class="send" title="${esc(t('send'))}" aria-label="${esc(t('send'))}"${off}>${icon('send')}</button>
      <input id="file" type="file" hidden>
    </form>
  </div>`;
}

function saveButtons() {
  if (!state.roomId) return '';
  return `<button type="button" data-action="save-text" title="${esc(t('saveText'))}" aria-label="${esc(t('saveText'))}">${icon('file')}</button>`
    + `<button type="button" data-action="save-all" title="${esc(t('saveAll'))}" aria-label="${esc(t('saveAll'))}">${icon('download')}</button>`;
}

function inviteHtml() {
  const room = personalRoom();
  if (!room) {
    const rooms = roomButtons();
    return `<div class="stage-page"><h2>${icon('plus')}<span>${esc(t('invite'))}</span></h2><p class="muted">${icon('comment')}<span>${esc(t('inviteNeed'))}</span></p><div class="rooms">${rooms}</div></div>`;
  }
  const memberIds = new Set((room.members || []).map((member) => member.id));
  const checks = state.people.filter((person) => person.id !== state.self && !memberIds.has(person.id)).map((person) => `<label class="pick">${faceHtml(person)}<input type="checkbox" data-pick="${esc(person.id)}" ${state.picked.has(person.id) ? 'checked' : ''}><span>${esc(person.name)}</span></label>`).join('');
  return `<div class="stage-page"><h2>${icon('plus')}<span>${esc(t('invite'))}</span></h2><p>${icon('comment')}<span>${esc(roomTitle(room))}</span></p><p class="muted">${esc(t('inviteHint'))}</p><div class="checks">${checks || `<p class="empty">${icon('people')}<span>${esc(t('people'))}</span></p>`}</div><button type="button" class="primary" data-action="invite-send">${icon('plus')}<span>${esc(t('invite'))}</span></button><p class="error">${esc(state.error)}</p></div>`;
}

function shell() {
  const unread = state.rooms.find((room) => room.kind === 'notices')?.unread || 0;
  const badge = unread ? `<i class="count">${unread}</i>` : '<i class="count" hidden></i>';
  return `<div class="app">
    <div class="body">
      <aside class="rail">
        ${railButton('notices', 'bell', t('notices'), badge)}
        ${railButton('talks', 'comment', t('talks'))}
        ${railButton('people', 'people', t('people'))}
        ${railButton('invite', 'plus', t('invite'))}
        <span class="grow"></span>
        ${railButton('profile', 'user', t('mine'))}
        <button type="button" class="rail-button" data-action="work" title="${esc(t('work'))}" aria-label="${esc(t('work'))}">${icon('folder')}</button>
        ${railButton('password', 'key', t('changePassword'))}
        <button type="button" class="rail-button" data-action="sign-out" title="${esc(t('signOut'))}" aria-label="${esc(t('signOut'))}">${icon('logout')}</button>
      </aside>
      <section class="stage">${stageHtml()}</section>
    </div>
  </div>`;
}

function loginCard() {
  return `<div class="login"><form class="card">
    ${icon('comment')}<img src="./icon.png" alt="" width="36" height="36">
    <b>${esc(t('product'))}</b>
    <p class="muted">${icon('info')}<span>${esc(t('hint'))}</span></p>
    <label><span class="field-name">${icon('idCard')}<span>${esc(t('account'))}</span></span><input name="account" value="${esc(state.account)}" autocomplete="username" spellcheck="false" autocapitalize="off"></label>
    <label><span class="field-name">${icon('key')}<span>${esc(t('password'))}</span></span><input name="password" type="password" autocomplete="current-password"></label>
    <label class="reveal"><input type="checkbox" data-reveal="password">${icon('eye')}<span>${esc(t('show'))}</span></label>
    <p class="error">${esc(state.error)}</p>
    <button type="submit" class="login-submit">${icon('login')}<span>${esc(t('signIn'))}</span></button>
  </form></div>`;
}

/** Choosing one's own password: forced at the first sign-in, or by choice from the side rail. */
function passwordForm(forced) {
  return `<form class="card change${forced ? ' forced' : ''}" data-change>
    <b>${icon('key')}<span>${esc(forced ? t('changeTitle') : t('changePassword'))}</span></b>
    <p class="muted">${esc(forced ? t('changeLead') : t('changeMine'))}</p>
    ${forced && state.currentPw ? '' : `<label><span class="field-name">${icon('key')}<span>${esc(t('current'))}</span></span><input name="current" type="password" required autocomplete="current-password"></label>`}
    <label><span class="field-name">${icon('key')}<span>${esc(t('next'))}</span></span><input name="next" type="password" required minlength="6" autocomplete="new-password"></label>
    <label><span class="field-name">${icon('key')}<span>${esc(t('again'))}</span></span><input name="again" type="password" required minlength="6" autocomplete="new-password"></label>
    <p class="muted">${icon('info')}<span>${esc(t('rule'))}</span></p>
    <p class="error">${esc(state.error)}</p>
    <div class="actions">${forced
      ? `<button type="button" class="quiet" data-action="sign-out">${icon('logout')}<span>${esc(t('signOut'))}</span></button>`
      : `<button type="button" class="quiet" data-pane="talks">${icon('close')}<span>${esc(t('cancel'))}</span></button>`}
      <button type="submit" class="login-submit">${icon('check')}<span>${esc(t('change'))}</span></button></div>
  </form>`;
}

/** The talks list, or the line saying there is none (also after the last room is left). */
function roomList() {
  return roomButtons() || `<p class="empty">${icon('comment')}<span>${esc(t('empty'))}</span></p>`;
}

function roomButtons() {
  return state.rooms.filter((room) => room.kind !== 'notices').map((room) => `<button type="button" class="room${room.id === state.roomId ? ' active' : ''}" data-room="${esc(room.id)}"><b>${icon(room.kind === 'group' ? 'people' : 'comment')}<span>${esc(roomTitle(room))}</span></b><small>${esc(room.last?.kind === 'left' ? leftText(state.people.find((person) => person.id === room.last.userId)?.name || room.last.body || '', state.language === 'en') : (room.last?.body || ''))}</small>${room.unread ? `<i>${room.unread}</i>` : ''}</button>`).join('');
}

function personRow(person) {
  const teams = (person.teams || []).map((team) => team.name);
  const line = [person.jobTitle, ...(teams.length ? teams : [person.team])].filter(Boolean).join(' · ');
  const talk = person.id === state.self ? '' : `<button type="button" class="icon-button" data-action="direct" data-id="${esc(person.id)}" title="${esc(t('talks'))}" aria-label="${esc(t('talks'))}">${icon('comment')}</button>`;
  return `<div class="person-row"><button type="button" class="person" data-action="profile" data-id="${esc(person.id)}">${faceHtml(person)}<span class="person-copy"><span class="person-name">${esc(person.name)}</span>${line ? `<small>${esc(line)}</small>` : ''}</span></button>${talk}</div>`;
}

/** People grouped by team (Company → Teams); someone in several teams shows in each. */
function personButtons() {
  const teams = new Map();
  const loose = [];
  for (const person of state.people) {
    if (!(person.teams || []).length) { loose.push(person); continue; }
    for (const team of person.teams) {
      if (!teams.has(team.id)) teams.set(team.id, { name: team.name, people: [] });
      teams.get(team.id).people.push(person);
    }
  }
  const group = (name, glyph, people) => `<div class="team-group"><h3>${icon(glyph)}<span>${esc(name)}</span><i class="count-chip">${people.length}</i></h3>${people.map(personRow).join('')}</div>`;
  const sorted = [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
  return sorted.map((team) => group(team.name, 'team', team.people)).join('') + (loose.length ? group(t('noTeam'), 'user', loose) : '');
}

function profileCard() {
  const person = state.profile;
  if (!person) return '';
  const self = state.people.find((item) => item.id === state.self);
  const canEdit = person.id === state.self || self?.admin;
  const field = (glyph, label, name, value) => canEdit
    ? `<label>${icon(glyph)}<span>${esc(label)}</span><input name="${name}" value="${esc(value || '')}"></label>`
    : `<p>${icon(glyph)}<span>${esc(label)}</span><b>${esc(value || '')}</b></p>`;
  return `<form class="profile-card" data-profile>
    <div class="profile-head">${faceHtml(person, 'lg')}<span class="person-copy"><b>${esc(person.name)}</b><small>${esc(t('details'))}</small></span><button type="button" data-action="close-profile">${icon('close')}<span>${esc(t('close'))}</span></button></div>
    ${field('user', t('name'), 'name', person.name)}
    ${field('flag', t('title'), 'jobTitle', person.jobTitle)}
    <p>${icon('team')}<span>${esc(t('teams'))}</span><b class="team-chips">${(person.teams || []).map((team) => `<i class="chip">${icon(team.lead ? 'shield' : 'team')}${esc(team.name)}${team.lead ? ` · ${esc(t('lead'))}` : ''}</i>`).join(' ') || esc(person.team || t('noTeam'))}</b></p>
    ${field('phone', t('phone'), 'phone', person.phone)}
    ${field('globe', t('email'), 'email', person.email)}
    ${canEdit ? `<label>${icon('image')}<span>${esc(t('photo'))}</span><input id="portrait" type="file" accept="image/*"></label><button type="submit">${icon('save')}<span>${esc(t('save'))}</span></button>` : ''}
    <p class="error">${esc(state.profileError)}</p>
  </form>`;
}

/** A notice reads "place · title · kind"; the kind becomes words in the language in use. */
function noticeBody(message) {
  const parts = String(message.body || '').split(' · ');
  const kinds = text[state.language].kinds || {};
  const code = parts.length > 1 ? parts.at(-1) : '';
  if (!kinds[code]) return esc(message.body);
  const label = kinds[code];
  const rest = parts.slice(0, -1).map(esc).join(' · ');
  return `<span class="notice-kind${code === 'mention' ? ' mention' : ''}">${esc(label)}</span> ${rest}`;
}

/** @Name of a known person stands out in a message (the text is already escaped). */
function markMentionsIn(html) {
  if (!html.includes('@')) return html;
  const names = state.people.map((person) => esc(person.name || '')).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length) return html;
  const pattern = new RegExp(`@(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return html.replace(pattern, '<span class="mention">@$1</span>');
}

/** "오후 3:05" / "3:05 PM" beside a bubble, and the day line between days, like a messenger. */
function clockOf(at) {
  const time = Date.parse(at || '');
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleTimeString(state.language === 'en' ? 'en-US' : 'ko-KR', { hour: 'numeric', minute: '2-digit' });
}

function dayLineOf(at) {
  const time = Date.parse(at || '');
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleDateString(state.language === 'en' ? 'en-US' : 'ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
}

function messageHtml() {
  let lastDay = '';
  let lastSender = '';
  const messages = state.messages.map((message) => {
    const day = dayLineOf(message.at);
    const dayLine = day && day !== lastDay ? `<div class="day-line"><span>${esc(day)}</span></div>` : '';
    if (dayLine) lastSender = '';
    lastDay = day || lastDay;
    if (message.kind === 'left') {
      lastSender = '';
      const name = state.people.find((person) => person.id === message.userId)?.name || message.body || message.userId;
      return `${dayLine}<div class="talk-left"><span>${icon('logout')}${esc(leftText(name, state.language === 'en'))}</span><time class="clock">${esc(clockOf(message.at))}</time></div>`;
    }
    // Messages in a row from the same person share one face and name, as in a messenger.
    const sameRun = message.kind !== 'notice' && lastSender === message.userId;
    lastSender = message.kind === 'notice' ? '' : message.userId;
    const mine = message.userId === state.self ? ' mine' : '';
    const notice = message.kind === 'notice' ? ' notice' : '';
    const sender = state.people.find((person) => person.id === message.userId);
    const who = message.kind === 'notice' ? t('notices') : (sender?.name || message.userId);
    const whoFace = message.kind === 'notice' ? icon('bell') : faceHtml(sender || { id: message.userId, name: who });
    const fileName = message.fileName || message.body || '';
    const picture = message.kind === 'file' && isPicture(fileName);
    const file = message.kind === 'file'
      ? `${picture ? `<img class="talk-picture" data-picture="${esc(message.fileId)}" data-file="${esc(message.fileId)}" data-name="${esc(fileName)}" alt="${esc(fileName)}" title="${esc(t('download'))}"${state.pictures.get(message.fileId) ? ` src="${esc(state.pictures.get(message.fileId))}"` : ''}>` : ''}<span class="talk-file"><a href="#" data-file="${esc(message.fileId)}" data-name="${esc(fileName)}">${icon(picture ? 'image' : 'file')}<span>${esc(fileName)}</span></a><button type="button" class="talk-file-save" data-file="${esc(message.fileId)}" data-name="${esc(fileName)}" title="${esc(t('download'))}" aria-label="${esc(t('download'))}">${icon('download')}</button></span>`
      : '';
    const body = message.kind === 'file' ? file : message.kind === 'notice' ? noticeBody(message) : markMentionsIn(esc(message.body));
    const confirm = message.kind === 'notice'
      ? (message.checked
        ? `<button type="button" class="quiet" disabled>${icon('check')}<span>${esc(t('confirmed'))}</span></button>`
        : `<button type="button" data-action="check-notice" data-id="${esc(message.id)}">${icon('check')}<span>${esc(t('confirm'))}</span></button>`)
      : '';
    const target = message.kind === 'notice' ? ` data-open-notice="${esc(message.id)}" title="${esc(t('openPage'))}"` : '';
    const clock = `<time class="clock">${esc(clockOf(message.at))}</time>`;
    if (notice) return `${dayLine}<article class="bubble${mine}${notice}${message.checked ? ' checked' : ''}"${target}><div class="who">${whoFace}<span>${esc(who)}</span>${clock}</div><p>${body}</p>${confirm}</article>`;
    const face = mine ? '' : `<span class="msg-face">${sameRun ? '' : whoFace}</span>`;
    const name = mine || sameRun ? '' : `<div class="msg-name">${esc(who)}</div>`;
    return `${dayLine}<div class="msg${mine}${sameRun ? ' run' : ''}">${face}<div class="msg-col">${name}<div class="msg-line"><article class="bubble${mine}"><p>${body}</p></article>${clock}</div></div></div>`;
  }).join('');
  const room = state.rooms.find((item) => item.id === state.roomId);
  const banner = room?.kind === 'notices' ? `<p class="notice-note">${icon('bell')}<span>${esc(t('personal'))}</span></p>` : '';
  return banner + (messages || `<p class="empty">${icon('comment')}<span>${esc(t(state.roomId ? 'noMessages' : 'empty'))}</span></p>`);
}

const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';

/**
 * The window's own title bar, drawn like the main program's menu bar: the program's icon, name and version, the
 * window's name where the main window shows the project, a stretch to drag the window by, and (on the desktop)
 * Minimize, Maximize and Close. The OS title bar is off (lib.rs → open_talk_window).
 */
function titleBar() {
  const button = (action, glyph, label, extra = '') => `<button type="button" class="window-button${extra}" data-window="${action}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
  const settingsButton = `<button type="button" class="window-button" data-action="open-settings" title="${esc(t('settings'))}" aria-label="${esc(t('settings'))}">${icon('settings')}</button>`;
  const controls = isDesktop() ? `<div class="window-controls">${settingsButton}${button('minimize', 'minus', t('minimize'))}${button('maximize', state.maximized ? 'restore' : 'square', state.maximized ? t('restore') : t('maximize'))}${button('close', 'close', t('close'), ' close')}</div>` : `<div class="window-controls">${settingsButton}</div>`;
  return `<header class="titlebar" data-window-drag><div class="app-brand" data-window-drag><img class="app-brand-icon" src="./icon.png" alt="" data-window-drag><span class="app-brand-name" data-window-drag>MyWorkspace</span><span class="app-brand-version" data-window-drag>v${esc(VERSION)}</span></div><span class="app-brand-project" data-window-drag><span class="app-brand-project-name" data-window-drag>${esc(t('chatting'))}</span></span><div class="menubar-drag" data-window-drag></div>${controls}</header>`;
}

function paint(options = {}) {
  const root = document.querySelector('#app');
  const live = sessionToken() && state.self && !state.mustChange && document.querySelector('.app');
  if (live && !options.full) {
    const rooms = document.querySelector('.rooms');
    if (rooms) rooms.innerHTML = roomList();
    const people = document.querySelector('.people');
    if (people) people.innerHTML = personButtons();
    const box = document.querySelector('#messages');
    if (box) {
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
      box.innerHTML = messageHtml();
      if (atBottom) box.scrollTop = box.scrollHeight;
      loadPictures();
    }
    const count = document.querySelector('.rail .count');
    if (count) {
      const unread = state.rooms.find((room) => room.kind === 'notices')?.unread || 0;
      count.hidden = !unread;
      count.textContent = unread ? String(unread) : '';
    }
    return;
  }
  const draft = document.querySelector('#draft')?.value || '';
  const content = state.mustChange && sessionToken() ? `<div class="login">${passwordForm(true)}</div>` : (sessionToken() && state.self ? shell() : loginCard());
  setHtml(root, `<div class="frame">${titleBar()}<div class="frame-body">${content}</div></div>`);
  if (draft && document.querySelector('#draft')) document.querySelector('#draft').value = draft;
  const box = document.querySelector('#messages');
  if (box) box.scrollTop = box.scrollHeight;
  loadPictures();
}

/** Pictures in the conversation: fetched once each (with the session), kept as object addresses. */
function loadPictures() {
  if (!state.talk.picturePreview) return;
  for (const img of document.querySelectorAll('img[data-picture]:not([src])')) {
    const id = img.dataset.picture;
    if (state.pictures.has(id)) { if (state.pictures.get(id)) img.src = state.pictures.get(id); continue; }
    state.pictures.set(id, '');
    fetchChatFile(id).then((blob) => {
      const url = URL.createObjectURL(blob);
      state.pictures.set(id, url);
      for (const each of document.querySelectorAll(`img[data-picture="${CSS.escape(id)}"]`)) each.src = url;
    }).catch(() => { state.pictures.delete(id); });
  }
}

/** Offers bytes as a file to save (the browser's or WebView's download, which asks where on the desktop). */
function offerFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const noticeText = (message) => noticeBody(message).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** Saves the open conversation: the text alone, or (all) the text with its files and pictures in a ZIP. */
async function saveConversation(all) {
  const room = state.rooms.find((item) => item.id === state.roomId);
  if (!room) return;
  state.note = t('saving');
  paint();
  try {
    const { messages } = await chatHistory(room.id);
    const title = roomTitle(room);
    const base = archiveName(title);
    const english = state.language === 'en';
    const withFiles = all && state.talk.zipFiles;
    const plan = withFiles ? filePlan(messages) : [];
    const paths = new Map(plan.map((file) => [file.fileId, file.path]));
    const text = conversationText({ title, messages, people: state.people, english, paths, noticeText });
    if (!all) {
      offerFile(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }), `${base}.txt`);
      state.note = `${t('savedAs')}${base}.txt`;
    } else {
      const files = [];
      for (const file of plan) {
        try { files.push({ path: file.path, bytes: new Uint8Array(await (await fetchChatFile(file.fileId)).arrayBuffer()) }); } catch { /* a file gone from the service is left out; the text still names it */ }
      }
      const zip = conversationZip({ textName: `${safeFileName(english ? 'conversation' : '대화')}.txt`, text, files });
      offerFile(new Blob([zip], { type: 'application/zip' }), `${base}.zip`);
      state.note = `${t('savedAs')}${base}.zip`;
    }
  } catch {
    state.note = t('saveFailed');
  }
  paint();
  setTimeout(() => { state.note = ''; paint(); }, 4000);
}

async function refresh(full = false) {
  if (!state.self || state.mustChange) return;
  let rooms;
  let people;
  try {
    [rooms, people] = await Promise.all([chatRooms(), chatPeople()]);
  } catch (error) {
    if (error?.message === 'password-change') { askNewPassword(''); return; }
    throw error;
  }
  state.rooms = rooms.rooms || [];
  state.people = people.people || [];
  if (state.pane === 'notices') {
    const notes = state.rooms.find((room) => room.kind === 'notices');
    if (notes) state.roomId = notes.id;
  }
  const showMessages = state.pane === 'notices' || (state.pane === 'talks' && state.threadOpen);
  if (showMessages && state.roomId) {
    const after = full ? '' : (state.messages.at(-1)?.at || '');
    const loaded = await chatMessages(state.roomId, after);
    const incoming = loaded.messages || [];
    state.messages = after ? state.messages.concat(incoming.filter((item) => !state.messages.some((have) => have.id === item.id))) : incoming;
  }
  paint(full ? { full: true } : {});
  rememberFaces();
}

let signing = false;

function askNewPassword(current) {
  state.mustChange = true;
  state.currentPw = current || '';
  state.error = '';
  paint({ full: true });
}

async function enter(account, password) {
  signing = true;
  try {
    const session = await loginSession(account, password);
    state.self = session.user.id;
    state.account = session.user.login || account;
    state.password = '';
    state.error = '';
    if (session.user.mustChangePassword) { askNewPassword(password); return; }
    await refresh(true);
  } finally {
    signing = false;
  }
}

async function adopt(force = false) {
  if (signing) return;
  const token = sessionToken();
  if (!token) {
    if (state.self) {
      state.self = '';
      state.rooms = [];
      state.messages = [];
      state.roomId = '';
      paint({ full: true });
    }
    return;
  }
  const profile = sessionProfile();
  if (state.self && profile?.id === state.self && !force) return;
  try {
    const session = profile?.id ? { user: profile } : await currentSession();
    if (!profile?.id) rememberProfile(session.user);
    if (state.self === session.user.id && !force && !session.user.mustChangePassword) return;
    state.self = session.user.id;
    if (session.user.mustChangePassword) { state.account = session.user.login || state.account; askNewPassword(''); return; }
    state.account = session.user.login || session.user.name || state.account;
    state.roomId = '';
    state.messages = [];
    state.error = '';
    await refresh(true);
  } catch {
    state.self = '';
    paint({ full: true });
  }
}

document.querySelector('#app').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.classList.contains('card') && !form.hasAttribute('data-change')) {
    enter(form.account.value.trim(), form.password.value).catch((error) => { state.error = errorText(error); paint({ full: true }); });
    return;
  }
  if (form.hasAttribute('data-change')) {
    const current = state.currentPw || form.elements.current?.value || '';
    const next = form.elements.next.value;
    if (next !== form.elements.again.value) { state.error = t('errors')['password-mismatch']; paint({ full: true }); return; }
    changeOwnPassword(current, next).then(() => {
      if (savedLogin()?.password) rememberLogin(state.account, next);
      state.mustChange = false;
      state.currentPw = '';
      state.error = '';
      state.pane = 'talks';
      return refresh(true).then(() => { state.profileError = t('changed'); });
    }).catch((error) => {
      if (error?.message === 'password') state.currentPw = '';
      state.error = errorText(error);
      paint({ full: true });
    });
    return;
  }
  if (form.hasAttribute('data-profile')) {
    const person = state.profile;
    const name = form.elements.name?.value.trim() || '';
    if (!person || !name) return;
    saveChatProfile({
      id: person.id,
      name,
      jobTitle: form.elements.jobTitle.value.trim(),
      team: person.team || '',
      phone: form.elements.phone.value.trim(),
      email: form.elements.email.value.trim(),
      photo: person.photo || '',
    }).then((result) => {
      state.profile = result.person;
      state.photos[result.person.id] = result.person.photo || '';
      state.profileError = t('saved');
      return refresh(true);
    }).catch((error) => {
      state.profileError = error.message || t('failed');
      paint({ full: true });
    });
    return;
  }
  const draft = document.querySelector('#draft');
  const body = draft?.value.trim() || '';
  if (!body || !state.roomId) return;
  draft.value = '';
  postChat(state.roomId, body).then(() => refresh()).catch(() => { state.error = t('failed'); paint(); });
});

// The title bar: its buttons work the window, the rest of it moves the window (a double click maximizes).
document.querySelector('#app').addEventListener('mousedown', (event) => {
  if (event.button !== 0 || !event.target.closest('[data-window-drag]') || event.target.closest('button, a, input')) return;
  if (event.detail === 2) { windowControl('maximize').then(showMaximized); return; }
  dragWindow();
});
function showMaximized(maximized) {
  state.maximized = Boolean(maximized);
  const box = document.querySelector('.titlebar [data-window="maximize"]');
  if (!box) return;
  const label = state.maximized ? t('restore') : t('maximize');
  box.innerHTML = icon(state.maximized ? 'restore' : 'square');
  box.title = label;
  box.setAttribute('aria-label', label);
}

document.querySelector('#app').addEventListener('click', (event) => {
  const win = event.target.closest('[data-window]');
  if (win) { windowControl(win.dataset.window).then(showMaximized).catch(() => {}); return; }
  const fileLink = event.target.closest('[data-file]');
  if (fileLink) {
    event.preventDefault();
    fetchChatFile(fileLink.dataset.file).then((blob) => {
      offerFile(blob, safeFileName(fileLink.dataset.name || 'file'));
    }).catch(() => { state.error = t('failed'); paint(); });
    return;
  }
  const paneEl = event.target.closest('[data-pane]');
  if (paneEl) {
    const pane = paneEl.dataset.pane;
    state.pane = pane;
    if (pane === 'notices') {
      state.roomId = state.rooms.find((item) => item.kind === 'notices')?.id || '';
      state.threadOpen = true;
      state.messages = [];
      // The notices are listed here; only a notice that is clicked opens the main window at what it is about.
      paint({ full: true });
      refresh(true).catch(() => {});
      return;
    }
    // People and the own profile stay in this window: a change is saved to the data service, and the main
    // window shows it from there. Only "Work" (and a clicked notice) brings the main window up.
    if (pane === 'password') state.error = '';
    if (pane === 'profile') {
      chatProfile(state.self).then((result) => {
        state.profile = result.person;
        state.photos[result.person.id] = result.person.photo || '';
        state.profileError = '';
        paint({ full: true });
      }).catch(() => { state.profileError = t('failed'); paint({ full: true }); });
      return;
    }
    if (pane === 'talks') state.threadOpen = false;
    paint({ full: true });
    return;
  }
  const room = event.target.closest('[data-room]');
  if (room) {
    state.roomId = room.dataset.room;
    state.messages = [];
    const found = state.rooms.find((item) => item.id === state.roomId);
    if (found?.kind === 'notices') {
      state.pane = 'notices';
      state.threadOpen = true;
    } else if (state.pane !== 'invite') {
      state.pane = 'talks';
      state.threadOpen = true;
    }
    refresh(true).catch(() => {});
    return;
  }
  const actionEl = event.target.closest('[data-action]');
  const action = actionEl?.dataset.action;
  if (action === 'work') { openMain({ view: 'board' }); return; }
  if (action === 'open-settings') { openToolWindow('talk-settings', state.language, talkWords(state.language).title).catch(() => {}); return; }
  if (action === 'save-text') { saveConversation(false); return; }
  if (action === 'save-all') { saveConversation(true); return; }
  if (action === 'direct') {
    openChat({ kind: 'direct', members: [actionEl.dataset.id] }).then((result) => {
      state.roomId = result.room.id;
      state.pane = 'talks';
      state.threadOpen = true;
      state.profile = null;
      state.messages = [];
      return refresh(true);
    }).catch(() => { state.error = t('failed'); paint(); });
    return;
  }
  if (action === 'back-talks') {
    state.pane = 'talks';
    state.threadOpen = false;
    state.leaving = '';
    paint({ full: true });
    return;
  }
  if (action === 'leave-room') { state.leaving = state.leaving === actionEl.dataset.id ? '' : actionEl.dataset.id; paint({ full: true }); return; }
  if (action === 'leave-cancel') { state.leaving = ''; paint({ full: true }); return; }
  if (action === 'leave-yes') {
    // Leave: the room goes from this list; the others see a line that you left (server/chat.mjs leaveRoom).
    const id = actionEl.dataset.id;
    leaveChat(id).then(() => {
      state.rooms = state.rooms.filter((item) => item.id !== id);
      state.leaving = '';
      state.roomId = '';
      state.threadOpen = false;
      state.pane = 'talks';
      state.messages = [];
      state.note = t('leftDone');
      setTimeout(() => { state.note = ''; paint({ full: true }); }, 4000);
      return refresh(true);
    }).catch(() => { state.leaving = ''; state.note = t('leaveFailed'); paint({ full: true }); });
    return;
  }
  if (action === 'invite-send') {
    const talk = personalRoom();
    const members = [...state.picked];
    if (!talk || !members.length) { state.error = t('inviteNeed'); paint({ full: true }); return; }
    inviteChat(talk.id, members).then(() => {
      state.picked.clear();
      state.error = '';
      state.pane = 'talks';
      state.threadOpen = true;
      state.messages = [];
      return refresh(true);
    }).catch(() => { state.error = t('failed'); paint({ full: true }); });
    return;
  }
  if (action === 'profile' || action === 'my-profile') {
    const id = action === 'my-profile' ? state.self : actionEl.dataset.id;
    if (!id) return;
    state.pane = 'profile';
    chatProfile(id).then((result) => {
      state.profile = result.person;
      state.photos[result.person.id] = result.person.photo || '';
      state.profileError = '';
      paint({ full: true });
    }).catch(() => { state.profileError = t('failed'); paint({ full: true }); });
    return;
  }
  if (action === 'close-profile') {
    state.profile = null;
    state.profileError = '';
    state.pane = 'people';
    paint({ full: true });
    return;
  }
  if (action === 'sign-out') {
    logoutSession();
    state.self = '';
    state.mustChange = false;
    state.currentPw = '';
    state.rooms = [];
    state.messages = [];
    state.profile = null;
    paint({ full: true });
  }
  if (action === 'group') { state.groupOpen = !state.groupOpen; state.error = ''; paint({ full: true }); }
  if (action === 'create-group') {
    const name = document.querySelector('#group-name')?.value.trim() || '';
    state.groupName = name;
    const members = [...state.picked];
    if (!name || members.length < 2) { state.error = t('needTwo'); paint(); return; }
    openChat({ kind: 'group', name, members }).then((result) => {
      state.roomId = result.room.id;
      state.groupOpen = false;
      state.picked.clear();
      state.groupName = '';
      state.messages = [];
      state.error = '';
      return refresh(true);
    }).catch(() => { state.error = t('failed'); paint({ full: true }); });
  }
  if (action === 'file') document.querySelector('#file')?.click();
  const notice = event.target.closest('[data-open-notice]');
  if (!action && notice) {
    const message = state.messages.find((item) => item.id === notice.dataset.openNotice);
    openMain(message?.target || { view: 'notifications' });
    return;
  }
  if (action === 'check-notice') {
    const id = event.target.closest('[data-action="check-notice"]')?.dataset.id;
    if (!id) return;
    checkChat(id).then(() => {
      const message = state.messages.find((item) => item.id === id);
      if (message) message.checked = true;
      return refresh();
    }).catch(() => { state.error = t('failed'); paint(); });
  }
});

document.querySelector('#app').addEventListener('change', (event) => {
  if (event.target.dataset.reveal === 'password') {
    const input = event.target.closest('form')?.querySelector('[name="password"]');
    if (input) input.type = event.target.checked ? 'text' : 'password';
    return;
  }
  if (event.target.id === 'portrait') {
    const file = event.target.files?.[0];
    if (!file || !state.profile) return;
    if (!file.type.startsWith('image/') || file.size > 360_000) {
      state.profileError = t('failed');
      paint({ full: true });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.profile.photo = String(reader.result || '');
      const holder = document.querySelector('.profile-card .avatar.lg');
      if (holder) holder.innerHTML = `<img src="${esc(state.profile.photo)}" alt="">`;
    };
    reader.readAsDataURL(file);
    return;
  }
  const pick = event.target.dataset.pick;
  if (pick) {
    if (event.target.checked) state.picked.add(pick);
    else state.picked.delete(pick);
    return;
  }
  const file = event.target.id === 'file' ? event.target.files?.[0] : null;
  if (!file || !state.roomId) return;
  if (file.size > 8 * 1024 * 1024) { state.error = t('failed'); paint({ full: true }); return; }
  const reader = new FileReader();
  reader.onload = () => {
    const data = String(reader.result || '').split(',')[1] || '';
    postChatFile(state.roomId, file.name, file.type || 'application/octet-stream', data)
      .then(() => refresh())
      .catch(() => { state.error = t('failed'); paint(); });
  };
  reader.readAsDataURL(file);
  event.target.value = '';
});

document.querySelector('#app').addEventListener('keydown', (event) => {
  if (event.target.id !== 'draft' || event.key !== 'Enter') return;
  // The other Enter makes a new line (the text box does that itself).
  if (sendsMessage(state.talk, event)) {
    event.preventDefault();
    event.target.closest('form')?.requestSubmit();
  }
});

async function boot() {
  // @name in a message: the same list of people as in the main program.
  bindMentions(() => state.people || []);
  guardComposition();
  // The installed program starts the data service together with this window: wait for it first.
  try { await waitForService(30000); } catch { /* signing in says it did not answer */ }
  if (!sessionToken()) {
    try {
      const settings = JSON.parse(localStorage.getItem('myworkspace-settings') || '{}');
      const saved = savedLogin();
      if (settings.autoLogin === true && saved?.account) await enter(saved.account, saved.password || '');
    } catch { /* the login card stays until an account is typed */ }
    return;
  }
  await adopt(true);
}

loadLanguage();
installTooltips(document.body);
if (TOOL === 'settings') startSettings();
else startChat();

function paintSettings() {
  document.title = talkWords(state.language).title;
  const root = document.querySelector('#app');
  root.innerHTML = talkSettingsHtml(state.talk, state.language, icon);
}

/** The chat settings window: every change is saved at once; the chat window follows it (storage event). */
function startSettings() {
  document.documentElement.classList.add('talk-settings-window');
  paintSettings();
  const root = document.querySelector('#app');
  root.addEventListener('change', (event) => {
    const el = event.target.closest('[data-talk-setting]');
    if (!el) return;
    const key = el.dataset.talkSetting;
    state.talk = saveTalkSettings({ ...state.talk, [key]: el.type === 'checkbox' ? el.checked : el.value });
    loadLanguage();
    paintSettings();
  });
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-ts-action]');
    if (!button) return;
    if (button.dataset.tsAction === 'reset') { state.talk = saveTalkSettings({ ...TALK_DEFAULTS }); loadLanguage(); paintSettings(); }
    if (button.dataset.tsAction === 'close') closeThisWindow();
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeThisWindow(); });
}

/** The chat window itself. */
function startChat() {
  // The size marker in the bottom-right corner: a triangle of dots, like the main window's. Dragging it resizes the
  // window (on the desktop); it lives outside the redrawn part of the page.
  {
    const grip = document.createElement('div');
    grip.className = `talk-grip${isDesktop() ? '' : ' static'}`;
    grip.setAttribute('aria-hidden', 'true');
    grip.title = document.documentElement.lang === 'en' ? 'Drag to resize' : '끌어서 크기 바꾸기';
    grip.innerHTML = gripIcon();
    grip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !isDesktop()) return;
      event.preventDefault();
      resizeWindow().catch(() => {});
    });
    document.body.appendChild(grip);
  }
  paint({ full: true });
  boot().catch(() => { state.self = ''; paint({ full: true }); });
  watchSharedSession(() => { adopt().catch(() => {}); });
  setInterval(() => { if (state.self) refresh().catch(() => {}); }, 2000);
}
