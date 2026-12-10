// The web viewer page: connects to the server it was loaded from over WebSocket and shows the screen.
// Everything it needs lives in src/viewer/, which the server serves even when the admin console is off.
import { RfbClient } from './rfb.js';
import { keysymOf, KEYSYM } from './keys.js';

const STRINGS = {
  en: {
    connect: 'Connect', connecting: 'Connecting…', failed: 'Not connected', connected: 'Connected', disconnected: 'Disconnected', reconnect: 'Reconnect',
    password: 'Password', passwordPrompt: 'This computer asks for a password.', viewOnly: 'View only', cancel: 'Cancel', shared: 'Share the session with other viewers',
    ctrlAltDel: 'Ctrl+Alt+Del', fullscreen: 'Full screen', fit: 'Fit to window', actual: 'Actual size', keys: 'Send keys', clipboard: 'Clipboard', chat: 'Chat', send: 'Send',
    disconnect: 'Disconnect', quality: 'Quality', low: 'Low', medium: 'Medium', high: 'High', best: 'Best', clipboardTitle: 'Remote clipboard', clipboardSend: 'Send to the remote',
    clipboardHint: 'Text copied on the remote computer appears here. Edit it and send it back.', close: 'Close', chatOpened: 'The server opened the chat.', chatClosed: 'The chat was closed.',
    me: 'Me', remote: 'Remote', updates: 'updates', winKey: 'Windows key', escKey: 'Esc', tabKey: 'Tab', altTab: 'Alt+Tab', bell: 'Bell',
    'error.network': 'Could not reach the server.', 'error.closed': 'The server closed the connection.', 'error.authFailed': 'The password is wrong.',
    'error.noSecurity': 'The server asks for a sign-in this viewer cannot do. Allow RSA-AES, Tight, the VNC password or no password.',
    'error.cancelled': 'Cancelled.', 'error.notRfb': 'The server did not answer as a VNC server.', 'error.refused': 'The server refused the connection.',
    files: 'Files', filesUp: 'Up one folder', filesRefresh: 'Refresh', filesNewFolder: 'New folder', filesUpload: 'Upload files', filesDownload: 'Download',
    filesRename: 'Rename', filesDelete: 'Delete', filesTop: 'Computer', filesEmpty: 'This folder is empty.', filesOff: 'File transfer is not available on this connection.',
    filesFolderName: 'Name of the new folder', filesNewName: 'New name', filesDeleteAsk: 'Delete “{name}” on the remote computer?', filesUploading: 'Uploading {name}…',
    filesDownloading: 'Downloading {name}…', filesUploaded: '{name} uploaded.', filesDownloaded: '{name} downloaded.', filesDone: 'Done.', ok: 'OK', folder: 'Folder',
    'error.noFiles': 'File transfer is not available on this connection.', 'error.busy': 'Another transfer is still running.',
    'error.listFailed': 'The folder could not be read.', 'error.uploadFailed': 'The upload failed.', 'error.downloadFailed': 'The download failed.',
    'error.actionFailed': 'The remote computer could not do that.',
    username: 'User name', userPrompt: 'Sign in with your user account on this computer.', encrypt: 'Encrypt the connection (RSA-AES)',
    encryptHint: 'File transfer needs an unencrypted connection (Tight).', encryptedBy: 'Encrypted', notEncrypted: 'Not encrypted',
    'error.cryptoCheck': 'The encrypted connection failed its check.',
  },
  ko: {
    connect: '연결', connecting: '연결하는 중…', failed: '연결 안 됨', connected: '연결됨', disconnected: '연결 끊김', reconnect: '다시 연결',
    password: '암호', passwordPrompt: '이 컴퓨터는 암호를 묻습니다.', viewOnly: '보기 전용', cancel: '취소', shared: '다른 뷰어와 세션 공유',
    ctrlAltDel: 'Ctrl+Alt+Del', fullscreen: '전체 화면', fit: '창에 맞춤', actual: '실제 크기', keys: '키 보내기', clipboard: '클립보드', chat: '채팅', send: '보내기',
    disconnect: '연결 끊기', quality: '화질', low: '낮음', medium: '보통', high: '높음', best: '최고', clipboardTitle: '원격 클립보드', clipboardSend: '원격으로 보내기',
    clipboardHint: '원격 컴퓨터에서 복사한 글이 여기 나옵니다. 고쳐서 다시 보낼 수 있습니다.', close: '닫기', chatOpened: '서버가 채팅을 열었습니다.', chatClosed: '채팅이 닫혔습니다.',
    me: '나', remote: '원격', updates: '갱신', winKey: 'Windows 키', escKey: 'Esc', tabKey: 'Tab', altTab: 'Alt+Tab', bell: '벨',
    'error.network': '서버에 닿을 수 없습니다.', 'error.closed': '서버가 연결을 닫았습니다.', 'error.authFailed': '암호가 틀렸습니다.',
    'error.noSecurity': '이 뷰어가 할 수 없는 로그인 방식을 서버가 요구합니다. RSA-AES, Tight, VNC 암호 또는 암호 없음을 허용하세요.',
    'error.cancelled': '취소했습니다.', 'error.notRfb': '서버가 VNC 서버로 응답하지 않았습니다.', 'error.refused': '서버가 연결을 거부했습니다.',
    files: '파일', filesUp: '위 폴더로', filesRefresh: '새로 고침', filesNewFolder: '새 폴더', filesUpload: '파일 올리기', filesDownload: '내려받기',
    filesRename: '이름 바꾸기', filesDelete: '삭제', filesTop: '컴퓨터', filesEmpty: '빈 폴더입니다.', filesOff: '이 연결에서는 파일 전송을 쓸 수 없습니다.',
    filesFolderName: '새 폴더 이름', filesNewName: '새 이름', filesDeleteAsk: '원격 컴퓨터의 “{name}”을(를) 삭제할까요?', filesUploading: '{name} 올리는 중…',
    filesDownloading: '{name} 내려받는 중…', filesUploaded: '{name}을(를) 올렸습니다.', filesDownloaded: '{name}을(를) 내려받았습니다.', filesDone: '완료했습니다.', ok: '확인', folder: '폴더',
    'error.noFiles': '이 연결에서는 파일 전송을 쓸 수 없습니다.', 'error.busy': '다른 전송이 아직 진행 중입니다.',
    'error.listFailed': '폴더를 읽을 수 없습니다.', 'error.uploadFailed': '올리기에 실패했습니다.', 'error.downloadFailed': '내려받기에 실패했습니다.',
    'error.actionFailed': '원격 컴퓨터가 그 작업을 하지 못했습니다.',
    username: '사용자 이름', userPrompt: '이 컴퓨터의 사용자 계정으로 로그인하세요.', encrypt: '연결 암호화 (RSA-AES)',
    encryptHint: '파일 전송은 암호화하지 않은 연결(Tight)에서 됩니다.', encryptedBy: '암호화됨', notEncrypted: '암호화 안 됨',
    'error.cryptoCheck': '암호화 연결 확인에 실패했습니다.',
  },
};
const lang = (new URLSearchParams(location.search).get('lang') ?? navigator.language ?? 'en').toLowerCase().startsWith('ko') ? 'ko' : 'en';
const t = (key, vars) => {
  const text = STRINGS[lang][key] ?? STRINGS.en[key] ?? (key.startsWith('error.') ? key.slice(6) : key);
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m) : text;
};
document.documentElement.lang = lang;

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  keys: svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h1M9.5 10h1M13 10h1M16.5 10h1M7 14h10"/>'),
  cad: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M9 10l2 2 4-4"/>'),
  full: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  fit: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 9l-2 3 2 3M16 9l2 3-2 3"/>'),
  eye: svg('<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  clip: svg('<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9z"/>'),
  chat: svg('<path d="M4 5h16v11H9l-5 4z"/>'),
  off: svg('<path d="M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  unlock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>'),
  files: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9.5 13.5 12 16l2.5-2.5"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  newFolder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>'),
  upload: svg('<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>'),
  download: svg('<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>'),
  rename: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
};

const $ = (id) => document.getElementById(id);
const canvas = $('screen');
const stage = $('stage');
const overlay = $('overlay');
const params = new URLSearchParams(location.search);
const secure = location.protocol === 'https:';
const savedEncrypt = (() => { try { return localStorage.getItem('myvnc.viewer.encrypt'); } catch { return null; } })();
const state = {
  rfb: null, fit: params.get('fit') !== '0', viewOnly: params.get('view') === '1', quality: Number(params.get('quality') ?? 6), remoteClip: '', fps: 0, frames: 0, name: '',
  // On http:// pages the viewer encrypts by itself unless told not to; https:// is encrypted already.
  encrypt: params.has('encrypt') ? params.get('encrypt') !== '0' : savedEncrypt != null ? savedEncrypt === '1' : !secure,
  security: '', encrypted: false,
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });

function toolbar() {
  const b = (act, icon, label, extra = '', tip = label) => `<button type="button" data-act="${act}" title="${esc(tip)}" aria-label="${esc(label)}" ${extra}>${ICONS[icon]}<span class="label">${esc(label)}</span></button>`;
  $('tools').innerHTML = [
    b('cad', 'cad', t('ctrlAltDel')),
    b('keys', 'keys', t('keys')),
    '<span class="sep"></span>',
    `<select data-act="quality" title="${esc(t('quality'))}">${[[2, 'low'], [5, 'medium'], [7, 'high'], [9, 'best']].map(([q, k]) => `<option value="${q}" ${Math.abs(q - state.quality) <= 1 ? 'selected' : ''}>${esc(t('quality'))}: ${esc(t(k))}</option>`).join('')}</select>`,
    b('fit', 'fit', state.fit ? t('fit') : t('actual'), state.fit ? 'class="on"' : ''),
    b('full', 'full', t('fullscreen')),
    b('view', 'eye', t('viewOnly'), state.viewOnly ? 'class="on"' : ''),
    '<span class="sep"></span>',
    b('clip', 'clip', t('clipboard')),
    b('chat', 'chat', t('chat')),
    b('files', 'files', t('files'), state.rfb?.files?.available ? '' : 'disabled', state.rfb?.files?.available ? t('files') : state.encrypted ? t('encryptHint') : t('filesOff')),
    b('disconnect', 'off', t('disconnect'), 'class="danger"'),
  ].join('');
  stage.classList.toggle('fit', state.fit);
  fitTools();
}

/** Labels go when the toolbar would not fit beside the title; the buttons keep their icons and tips. */
function fitTools() {
  const bar = $('bar');
  bar.classList.remove('compact');
  const brand = bar.querySelector('.brand img').getBoundingClientRect().width + bar.querySelector('.brand b').getBoundingClientRect().width + 8;
  if ($('tools').scrollWidth + brand + 32 > bar.clientWidth) bar.classList.add('compact');
}
addEventListener('resize', fitTools);

function status(stateName, extra = '') {
  const dot = stateName === 'connected' ? 'ok' : stateName === 'failed' ? 'bad' : '';
  const rfb = state.rfb;
  const size = rfb?.width ? `${rfb.width} × ${rfb.height}` : '';
  const locked = state.encrypted || secure;
  const sec = stateName === 'connected' && state.security ? `<span class="sec ${locked ? 'on' : ''}" title="${esc(locked ? t('encryptedBy') : t('notEncrypted'))}">${ICONS[locked ? 'lock' : 'unlock']}${esc(state.security)}${secure && !state.encrypted ? ' · TLS' : ''}</span>` : '';
  $('status').innerHTML = `<span><i class="dot ${dot}"></i>${esc(t(stateName))}</span>${size ? `<span>${size}</span>` : ''}${stateName === 'connected' ? `<span>${state.fps} fps</span>${sec}<span>${esc(location.host)}</span>` : ''}${extra ? `<span>${esc(extra)}</span>` : ''}`;
}

function showCard(html, onMount) {
  overlay.innerHTML = `<div class="card">${html}</div>`;
  overlay.classList.add('show');
  onMount?.(overlay.firstElementChild);
}
function hideCard() { overlay.classList.remove('show'); overlay.innerHTML = ''; canvas.focus(); }

/** Asks for the password, and for the user name too when the server signs in user accounts. */
function askPassword({ username = false } = {}) {
  return new Promise((resolve) => {
    showCard(`<h2><img src="/assets/icon-256.png" alt="">${esc(state.name || location.hostname)}</h2><p>${esc(t(username ? 'userPrompt' : 'passwordPrompt'))}</p>
      ${username ? `<input id="user" placeholder="${esc(t('username'))}" autocomplete="username">` : ''}
      <input type="password" id="pw" placeholder="${esc(t('password'))}" autocomplete="current-password">
      <div class="row"><button type="button" id="pwCancel">${esc(t('cancel'))}</button><button type="button" class="primary" id="pwOk">${esc(t('connect'))}</button></div>`, (card) => {
      const user = card.querySelector('#user');
      const input = card.querySelector('#pw');
      const answer = () => (user ? { username: user.value.trim(), password: input.value } : input.value);
      const done = (v) => { hideCard(); showCard('<div class="spinner"></div>'); resolve(v); };
      (user ?? input).focus();
      for (const el of [user, input].filter(Boolean)) {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { if (el === user) input.focus(); else done(answer()); }
          if (e.key === 'Escape') done(null);
        });
      }
      card.querySelector('#pwOk').onclick = () => done(answer());
      card.querySelector('#pwCancel').onclick = () => done(null);
    });
  });
}

function startScreen(message = '') {
  showCard(`<h2><img src="/assets/icon-256.png" alt="">${esc(location.host)}</h2>${message ? `<p class="error">${esc(message)}</p>` : ''}
    <label><input type="checkbox" id="optView" ${state.viewOnly ? 'checked' : ''}>${esc(t('viewOnly'))}</label>
    <label><input type="checkbox" id="optShared" checked>${esc(t('shared'))}</label>
    ${secure ? '' : `<label title="${esc(t('encryptHint'))}"><input type="checkbox" id="optEncrypt" ${state.encrypt ? 'checked' : ''}>${esc(t('encrypt'))}</label><p class="hint">${esc(t('encryptHint'))}</p>`}
    <div class="row"><button type="button" class="primary" id="go">${esc(message ? t('reconnect') : t('connect'))}</button></div>`, (card) => {
    const go = card.querySelector('#go');
    go.focus();
    go.onclick = () => {
      state.viewOnly = card.querySelector('#optView').checked;
      const enc = card.querySelector('#optEncrypt');
      if (enc) {
        state.encrypt = enc.checked;
        try { localStorage.setItem('myvnc.viewer.encrypt', enc.checked ? '1' : '0'); } catch { /* private window */ }
      }
      connect(card.querySelector('#optShared').checked);
    };
  });
}

function connect(shared = true) {
  state.rfb?.disconnect();
  showCard(`<div class="spinner"></div><p style="text-align:center">${esc(t('connecting'))}</p>`);
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/`;
  const rfb = new RfbClient(url, canvas, { password: askPassword, shared, viewOnly: state.viewOnly, quality: state.quality, encrypt: state.encrypt && !secure });
  state.rfb = rfb;
  toolbar();
  rfb.addEventListener('status', (e) => {
    const d = e.detail;
    if (rfb !== state.rfb) return;
    if (d.state === 'connected') {
      state.name = d.name;
      state.security = d.security;
      state.encrypted = d.encrypted;
      $('title').textContent = d.name;
      document.title = `${d.name} · MyVNCServer`;
      hideCard();
      toolbar();
      if (!d.files) $('files').hidden = true; else if (!$('files').hidden) files.open(files.path);
    }
    if (d.state === 'failed') startScreen(t(d.reason));
    if (d.state === 'disconnected') startScreen();
    status(d.state === 'disconnected' ? 'disconnected' : d.state);
  });
  rfb.addEventListener('update', () => { state.frames += 1; });
  rfb.addEventListener('resize', () => status('connected'));
  rfb.addEventListener('cursor', (e) => {
    const d = e.detail;
    canvas.style.cursor = d.url ? `url(${d.url}) ${d.x} ${d.y}, default` : 'none';
  });
  rfb.addEventListener('clipboard', (e) => {
    state.remoteClip = e.detail.text;
    navigator.clipboard?.writeText(e.detail.text).catch(() => { /* needs focus or a secure page */ });
  });
  rfb.addEventListener('bell', () => toast(t('bell')));
  rfb.addEventListener('chat', (e) => {
    const d = e.detail;
    if (d.open) { openChat(); note(t('chatOpened')); } else if (d.open === false) note(t('chatClosed'));
    else { openChat(); message(d.text, false); }
  });
  status('connecting');
  rfb.connect();
}

let toastTimer = 0;
function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 1800);
}

// ───────── chat

function openChat() { $('chat').hidden = false; $('files').hidden = true; }
function message(text, mine) {
  const el = document.createElement('div');
  el.className = `msg${mine ? ' me' : ''}`;
  el.innerHTML = `<small>${esc(mine ? t('me') : t('remote'))} · ${new Date().toLocaleTimeString(lang)}</small>${esc(text)}`;
  $('chatLog').append(el);
  el.scrollIntoView({ block: 'end' });
}
function note(text) {
  const el = document.createElement('div');
  el.className = 'msg';
  el.style.alignSelf = 'center';
  el.style.background = 'transparent';
  el.innerHTML = `<small>${esc(text)}</small>`;
  $('chatLog').append(el);
}
$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chatText').value.trim();
  if (!text || !state.rfb) return;
  state.rfb.chat(text);
  message(text, true);
  $('chatText').value = '';
});

// ───────── input

const remotePoint = (event) => {
  const r = canvas.getBoundingClientRect();
  const rfb = state.rfb;
  // With object-fit: contain the drawing may be letterboxed inside the element.
  const scale = Math.min(r.width / rfb.width, r.height / rfb.height);
  const ox = r.left + (r.width - rfb.width * scale) / 2;
  const oy = r.top + (r.height - rfb.height * scale) / 2;
  return [(event.clientX - ox) / scale, (event.clientY - oy) / scale];
};
const mask = (buttons) => (buttons & 1 ? 1 : 0) | (buttons & 4 ? 2 : 0) | (buttons & 2 ? 4 : 0) | (buttons & 8 ? 128 : 0) | (buttons & 16 ? 256 : 0);
let pending = null;
let pointerTimer = 0;
function sendPointer(event, extra = 0) {
  const rfb = state.rfb;
  if (!rfb?.width) return;
  const [x, y] = remotePoint(event);
  rfb.pointer(x, y, (mask(event.buttons) | extra) & 0xff);
}
let lastMove = 0;
canvas.addEventListener('pointermove', (event) => {
  // At most one pointer message every 16 ms; the last position is always sent.
  pending = event;
  const wait = 16 - (performance.now() - lastMove);
  if (wait <= 0) { lastMove = performance.now(); sendPointer(event); pending = null; return; }
  clearTimeout(pointerTimer);
  pointerTimer = setTimeout(() => { if (pending) { lastMove = performance.now(); sendPointer(pending); pending = null; } }, wait);
});
canvas.addEventListener('pointerdown', (event) => { canvas.focus(); canvas.setPointerCapture(event.pointerId); sendPointer(event); event.preventDefault(); });
canvas.addEventListener('pointerup', (event) => { sendPointer(event); event.preventDefault(); });
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
let wheelAccum = 0;
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  wheelAccum += event.deltaMode === 0 ? event.deltaY / 50 : event.deltaY;
  while (Math.abs(wheelAccum) >= 1) {
    const bit = wheelAccum < 0 ? 8 : 16;
    sendPointer(event, bit);
    sendPointer(event);
    wheelAccum -= Math.sign(wheelAccum);
  }
}, { passive: false });

const downKeys = new Map();
canvas.addEventListener('keydown', (event) => {
  const sym = keysymOf(event);
  if (!sym || !state.rfb) return;
  event.preventDefault();
  downKeys.set(event.code || event.key, sym);
  state.rfb.key(sym, true);
});
canvas.addEventListener('keyup', (event) => {
  const sym = downKeys.get(event.code || event.key) ?? keysymOf(event);
  downKeys.delete(event.code || event.key);
  if (!sym || !state.rfb) return;
  event.preventDefault();
  state.rfb.key(sym, false);
});
canvas.addEventListener('blur', () => {
  // Release what is still held, or the remote keeps a modifier pressed.
  for (const sym of downKeys.values()) state.rfb?.key(sym, false);
  downKeys.clear();
});
canvas.addEventListener('paste', (event) => {
  const text = event.clipboardData?.getData('text/plain');
  if (text) state.rfb?.clipboard(text);
});

function combo(...syms) {
  const rfb = state.rfb;
  if (!rfb) return;
  for (const s of syms) rfb.key(s, true);
  for (const s of [...syms].reverse()) rfb.key(s, false);
  canvas.focus();
}

function clipboardCard() {
  showCard(`<h2>${esc(t('clipboardTitle'))}</h2><p>${esc(t('clipboardHint'))}</p><textarea id="clipText">${esc(state.remoteClip)}</textarea>
    <div class="row"><button type="button" id="clipClose">${esc(t('close'))}</button><button type="button" class="primary" id="clipSend">${esc(t('clipboardSend'))}</button></div>`, (card) => {
    card.classList.add('clip');
    card.querySelector('#clipClose').onclick = hideCard;
    card.querySelector('#clipSend').onclick = () => { state.rfb?.clipboard(card.querySelector('#clipText').value); hideCard(); };
  });
}

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT') return;
  const act = el.dataset.act;
  const rfb = state.rfb;
  if (act === 'cad') combo(KEYSYM.ControlLeft, KEYSYM.AltLeft, KEYSYM.Delete);
  if (act === 'keys') {
    const r = el.getBoundingClientRect();
    keysMenu(r.left, r.bottom + 4);
  }
  if (act === 'fit') { state.fit = !state.fit; toolbar(); }
  if (act === 'full') {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {});
  }
  if (act === 'view') { state.viewOnly = !state.viewOnly; if (rfb) rfb.viewOnly = state.viewOnly; toolbar(); }
  if (act === 'clip') clipboardCard();
  if (act === 'chat') { const c = $('chat'); c.hidden = !c.hidden; if (!c.hidden) { $('files').hidden = true; rfb?.chatControl(0xffffffff); $('chatText').focus(); } }
  if (act === 'chat-close') { $('chat').hidden = true; rfb?.chatControl(0xfffffffe); }
  if (act === 'files') { if ($('files').hidden) files.open(files.path); else $('files').hidden = true; }
  if (act === 'files-close') $('files').hidden = true;
  if (act === 'disconnect') rfb?.disconnect();
});
document.addEventListener('change', (event) => {
  if (event.target.dataset.act === 'quality') {
    state.quality = Number(event.target.value);
    state.rfb?.setQuality(state.quality);
    canvas.focus();
  }
});
document.addEventListener('fullscreenchange', () => document.body.classList.toggle('fullscreen', !!document.fullscreenElement));

// ───────── files (the remote computer's, after Tight security)

const formatSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const joinPath = (dir, name) => `${dir.replace(/\/+$/, '')}/${name}`;

/** A small card that asks for one line of text (or only a yes): resolves the text, or null. */
function askText(title, value = '', confirmOnly = false) {
  return new Promise((resolve) => {
    showCard(`<h2>${esc(title)}</h2>${confirmOnly ? '' : `<input id="askText" value="${esc(value)}" autocomplete="off">`}
      <div class="row"><button type="button" id="askCancel">${esc(t('cancel'))}</button><button type="button" class="primary" id="askOk">${esc(t('ok'))}</button></div>`, (card) => {
      const input = card.querySelector('#askText');
      const done = (v) => { hideCard(); resolve(v); };
      if (input) { input.focus(); input.select(); input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim() || null); if (e.key === 'Escape') done(null); }); }
      card.querySelector('#askOk').onclick = () => done(input ? input.value.trim() || null : '');
      card.querySelector('#askCancel').onclick = () => done(null);
    });
  });
}

const files = {
  path: '/',
  entries: [],
  foot(html) { $('filesFoot').innerHTML = html; },
  error(e) { this.foot(`<span class="error">${esc(t(e?.message ?? String(e)))}</span>`); },
  tools() {
    const b = (act, icon, label, disabled = false) => `<button type="button" data-fact="${act}" title="${esc(label)}" aria-label="${esc(label)}" ${disabled ? 'disabled' : ''}>${ICONS[icon]}</button>`;
    $('filesTools').innerHTML = [b('up', 'up', t('filesUp'), this.path === '/'), b('refresh', 'refresh', t('filesRefresh')), '<span class="grow"></span>',
      b('mkdir', 'newFolder', t('filesNewFolder')), b('upload', 'upload', t('filesUpload'))].join('');
  },
  async open(path) {
    $('files').hidden = false;
    $('chat').hidden = true;
    const rfb = state.rfb;
    this.tools();
    if (!rfb?.files?.available) { $('filesList').innerHTML = `<div class="files-empty">${esc(t('filesOff'))}</div>`; return; }
    try {
      const entries = await rfb.listFiles(path);
      this.path = path;
      this.entries = entries.sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name, lang) : a.folder ? -1 : 1));
      this.render();
    } catch (e) { this.error(e); }
  },
  render() {
    this.tools();
    $('filesPath').textContent = this.path === '/' ? `/ (${t('filesTop')})` : this.path;
    $('filesPath').title = this.path;
    const act = (a, icon, label) => `<button type="button" data-fact="${a}" title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`;
    $('filesList').innerHTML = this.entries.length ? this.entries.map((e, i) => `<div class="file-row ${e.folder ? 'folder' : 'file'}" data-i="${i}">
      <span class="kind">${ICONS[e.folder ? 'folder' : 'file']}</span><span class="name" title="${esc(e.name)}">${esc(e.name)}</span>
      <span class="size">${e.folder ? esc(t('folder')) : formatSize(e.size)}</span>
      <span class="acts">${e.folder ? '' : act('download', 'download', t('filesDownload'))}${act('rename', 'rename', t('filesRename'))}${act('delete', 'trash', t('filesDelete'))}</span></div>`).join('')
      : `<div class="files-empty">${esc(t('filesEmpty'))}</div>`;
  },
  progress(text, done, total) {
    this.foot(`<span>${esc(text)}</span>${total ? `<progress max="${total}" value="${done}"></progress>` : ''}`);
  },
  async upload(list) {
    const rfb = state.rfb;
    for (const file of list) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        this.progress(t('filesUploading', { name: file.name }), 0, bytes.length);
        await rfb.upload(joinPath(this.path, file.name), bytes, (done, total) => this.progress(t('filesUploading', { name: file.name }), done, total));
        this.foot(`<span>${esc(t('filesUploaded', { name: file.name }))}</span>`);
      } catch (e) { this.error(e); break; }
    }
    await this.open(this.path);
  },
  async download(entry) {
    try {
      this.progress(t('filesDownloading', { name: entry.name }), 0, entry.size);
      const bytes = await state.rfb.download(joinPath(this.path, entry.name), (done) => this.progress(t('filesDownloading', { name: entry.name }), done, entry.size));
      const url = URL.createObjectURL(new Blob([bytes]));
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      this.foot(`<span>${esc(t('filesDownloaded', { name: entry.name }))}</span>`);
    } catch (e) { this.error(e); }
  },
  async action(run) {
    try { await run(); this.foot(`<span>${esc(t('filesDone'))}</span>`); } catch (e) { this.error(e); }
    await this.open(this.path);
  },
};

$('files').addEventListener('click', async (event) => {
  const el = event.target.closest('[data-fact]');
  const row = event.target.closest('.file-row');
  const entry = row ? files.entries[Number(row.dataset.i)] : null;
  if (!el) {
    if (entry?.folder && event.target.closest('.name, .kind')) files.open(joinPath(files.path, entry.name));
    return;
  }
  const rfb = state.rfb;
  const a = el.dataset.fact;
  if (a === 'up') { const i = files.path.lastIndexOf('/'); files.open(i <= 0 ? '/' : files.path.slice(0, i)); }
  if (a === 'refresh') files.open(files.path);
  if (a === 'upload') $('filesPick').click();
  if (a === 'mkdir') { const name = await askText(t('filesFolderName')); if (name) files.action(() => rfb.makeFolder(joinPath(files.path, name))); }
  if (a === 'download' && entry) files.download(entry);
  if (a === 'rename' && entry) { const name = await askText(t('filesNewName'), entry.name); if (name && name !== entry.name) files.action(() => rfb.renameFile(joinPath(files.path, entry.name), joinPath(files.path, name))); }
  if (a === 'delete' && entry) { const yes = await askText(t('filesDeleteAsk', { name: entry.name }), '', true); if (yes !== null) files.action(() => rfb.removeFile(joinPath(files.path, entry.name))); }
});
$('files').addEventListener('dblclick', (event) => {
  const row = event.target.closest('.file-row');
  const entry = row ? files.entries[Number(row.dataset.i)] : null;
  if (entry && !entry.folder) files.download(entry);
});
$('filesPick').addEventListener('change', (event) => {
  const list = [...event.target.files];
  event.target.value = '';
  if (list.length) files.upload(list);
});
for (const type of ['dragover', 'drop']) {
  $('files').addEventListener(type, (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    if (type === 'drop') files.upload([...event.dataTransfer.files]);
  });
}

function keysMenu(x, y) {
  document.querySelector('.keys-menu')?.remove();
  const items = [
    ['winKey', [KEYSYM.MetaLeft]], ['escKey', [KEYSYM.Escape]], ['tabKey', [KEYSYM.Tab]], ['altTab', [KEYSYM.AltLeft, KEYSYM.Tab]],
    ['ctrlAltDel', [KEYSYM.ControlLeft, KEYSYM.AltLeft, KEYSYM.Delete]],
  ];
  const menu = document.createElement('div');
  menu.className = 'card keys-menu';
  Object.assign(menu.style, { position: 'fixed', left: `${Math.min(x, innerWidth - 220)}px`, top: `${y}px`, width: '210px', padding: '6px', gap: '2px', zIndex: 10 });
  menu.innerHTML = items.map(([k], i) => `<button type="button" data-key="${i}" style="text-align:left">${esc(t(k))}</button>`).join('');
  document.body.append(menu);
  const close = () => { menu.remove(); document.removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (!menu.contains(e.target)) close(); };
  document.addEventListener('pointerdown', outside, true);
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-key]');
    if (!b) return;
    combo(...items[Number(b.dataset.key)][1]);
    close();
  });
}

setInterval(() => {
  state.fps = state.frames;
  state.frames = 0;
  if (state.rfb && !state.rfb.closed && state.rfb.width) status('connected');
}, 1000);

toolbar();
status('disconnected');
if (params.get('autoconnect') === '0') startScreen(); else connect(true);
