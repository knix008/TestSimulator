// The window of the camera program, as an IP camera or as a face terminal. The program works without
// it too: this only shows and sets it.
import { L, lang, setLanguage, problem, eventName } from './i18n.js';
import { icon } from './icons.js';
import { flagOf, switchFlag } from './flags.js';
import { applyTheme, randomThemeId, resolveTheme } from './themes.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { invoke } from './api.js';
import { badge, empty, table } from './kit.js';
import { paintNow, themeButton, themeMenu, themeNow, themes } from './look.js';
import { KINDS, detailName, fileChoices, whatName } from './logs.js';
import * as context from './context.js';
import { start as startDesktop, windowButtons, windowDo } from './desktop.js';

const KEY = 'myofficestation.camera.look';
const look = { language: navigator.language.startsWith('ko') ? 'ko' : 'en', theme: 'system', custom: null, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
let state = null; let cams = []; let preview = true; let shown = false; let number = 0; let times = [];
let folk = { people: [], next: '' }; let visit = null; let seen = null; let task = null;
const isGate = () => state.settings.mode === 'face';
const app = { ready: false, setLook, look, change: (v) => change(v) };
window.__app = app;

function setLook(v) {
  Object.assign(look, v);
  localStorage.setItem(KEY, JSON.stringify(look));
  setLanguage(look.language);
  applyTheme(resolveTheme(look.theme, matchMedia('(prefers-color-scheme: dark)').matches, look.custom));
  paintNow(look);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setLook({}));
const trouble = (e) => {
  const c = String(e?.message ?? e);
  if (c === 'camera-port') return L('카메라 포트를 다른 프로그램이 쓰고 있습니다. 카메라 프로그램이 이미 켜져 있는지 확인하세요.', 'Another program uses the camera’s port: is the camera program running already?');
  return c.startsWith('webcam:') ? L('웹캠을 열 수 없습니다. 다른 프로그램이 쓰고 있거나, 시스템 설정에서 카메라 사용이 꺼져 있을 수 있습니다.', 'The webcam cannot be opened: another program may be using it, or camera access is off in the system settings.') : c === 'no picture' ? L('웹캠이 그림을 보내지 않습니다.', 'The webcam sends no picture.') : problem(e);
};

function frame() {
  $('#app').className = 'camera';
  $('#app').innerHTML = `<div id="title" data-tauri-drag-region><span class="logo" data-tauri-drag-region><img src="./assets/camera.png" alt=""><b>MyOfficeStation Camera</b></span><i class="grow" data-tauri-drag-region></i>${windowButtons()}</div><div id="bar" role="toolbar" aria-label="${L('도구 모음', 'Toolbar')}"></div>
    <main id="stage"><div id="place"><div id="device" class="${isGate() ? 'gate' : 'cam'}"><div id="screen"><span id="live"><i></i><span></span></span><img alt="${L('웹캠 화면', 'The webcam’s picture')}" hidden><svg id="mark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg><div class="empty"></div></div><div id="chin" aria-live="polite"></div></div></div><div id="tools"><i class="grow"></i><span class="hint" id="rate"></span></div></main>
    <aside id="side"></aside><footer id="status"></footer>`;
  shown = false;
  side(); update(); chin();
}
const line = (label, inner) => `<div class="line"><span>${label}</span>${inner}</div>`;
const copy = (k, v, type = 'text', more = '') => `<div class="copy ${more ? 'two' : ''}"><input data-copy="${k}" value="${esc(v ?? '')}" type="${type}" readonly aria-label="${k}">${more}${button(`copy-${k}`, 'copy', L('복사', 'Copy'), { text: false })}</div>`;
const webcam = (s) => {
  const known = ['', 'test', ...cams].includes(s.source);
  const choice = (v, t) => `<option value="${esc(v)}" ${v === s.source ? 'selected' : ''}>${esc(t)}</option>`;
  return line(L('사용할 웹캠', 'Use'), `<select data-set="source">${choice('', cams.length ? L(`기본 웹캠 (${cams[0]})`, `First webcam (${cams[0]})`) : L('기본 웹캠 (없음)', 'First webcam (none)'))}${cams.map((c) => choice(c, c)).join('')}${known ? '' : choice(s.source, `${s.source} (${L('연결 안 됨', 'not connected')})`)}${choice('test', L('시험 그림', 'Test picture'))}</select>`);
};
const refresh = () => button('refresh', 'sync', L('웹캠 다시 찾기', 'Look for webcams again'), { text: false, cls: 'bare' });
const tick = (k, on, text) => `<label class="tick"><input type="checkbox" data-set="${k}" ${on ? 'checked' : ''}><span>${text}</span></label>`;
/** The toolbar. The locked face terminal shows nobody how to change it. */
function bar() {
  const s = state.settings; const open = !isGate() || state.open;
  $('#bar').innerHTML = `${open ? `<span class="segment" role="group" aria-label="${L('모드', 'Mode')}">${button('mode-camera', 'camera', L('IP 카메라', 'IP camera'), { on: s.mode !== 'face' })}${button('mode-face', 'face', L('얼굴 인식기', 'Face terminal'), { on: s.mode === 'face' })}</span><i class="line"></i>` : ''}<span class="group">${button('preview', 'eye', '', {})}${button('save', 'picture', L('사진 저장', 'Save a picture'))}${button('stop-task', 'close', L('등록 그만두기', 'Stop registering'))}</span>${isGate() && state.open ? `<i class="line"></i><span class="group">${button('register', 'plus', L('얼굴 등록', 'Register a face'), { text: false })}${button('people-out', 'export', L('등록된 사람 내보내기 (CSV)', 'Export the people (CSV)'), { text: false })}</span><i class="line"></i><span class="group">${button('send-all', 'send', L('사용자, 얼굴, 로그를 서버로 보내기', 'Send people, faces and logs to the server'), { text: false, off: !s.join })}${button('fetch-all', 'import', L('서버에서 모든 사용자와 얼굴 받기', 'Fetch all people and faces from the server'), { text: false, off: !s.join })}</span><i class="line"></i><span class="group">${button('logs', 'list', L('로그 보기와 내보내기', 'See and export the logs'), { text: false })}${button('log-files', 'logfile', L('로그 파일 설정', 'Log files'), { text: false })}</span>` : ''}<i class="grow"></i><span class="group">${themeButton()}${themeNow(look)}<button type="button" class="btn bare" data-act="language" title="${L('English', '한국어')}" aria-label="${L('English', '한국어')}">${switchFlag(lang())}</button>${button('settings', 'gear', L('설정', 'Settings'), { text: false })}${button('about', 'info', L('프로그램 정보', 'About this program'), { text: false })}</span>`;
}
const modes = (s) => `<section class="card modes"><p class="hint">${s.mode === 'face' ? L('얼굴을 등록하고, 문 앞에 온 사람을 알아봅니다.', 'Registers faces and knows who stands at the door.') : L('다른 프로그램이 ONVIF로 이 웹캠을 봅니다.', 'Other programs watch this webcam by ONVIF.')}</p></section>`;
function side() {
  const s = state.settings; bar();
  $('#side').innerHTML = isGate() ? (state.open ? gateSide(s) : lockedSide()) : `${modes(s)}<section class="card"><h2>${icon('camera')}${L('웹캠', 'Webcam')}${refresh()}</h2>
    ${webcam(s)}
    ${line(L('크기', 'Size'), `<select data-set="width">${[[640, '640 × 480'], [1280, '1280 × 720'], [1920, '1920 × 1080']].map(([v, t]) => `<option value="${v}" ${v === s.width ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}
    ${line(L('이름', 'Name'), `<input data-set="name" value="${esc(s.name)}" maxlength="60" placeholder="${esc(state.name ?? '')}" spellcheck="false">`)}</section>
  <section class="card"><h2>${icon('link')}${L('ONVIF 연결', 'ONVIF connection')}</h2><p class="hint">${L('MyOfficeStation의 카메라 추가에 넣으세요.', 'Enter these under Add camera in MyOfficeStation.')}</p>
    ${line(L('주소', 'Address'), copy('onvif', state.onvif))}${line(L('사용자 이름', 'User name'), copy('user', s.user))}${line(L('비밀번호', 'Password'), copy('password', s.password, 'password', button('show', 'eye', L('비밀번호 보기', 'Show the password'), { text: false })))}${line('RTSP', copy('rtsp', state.rtsp))}
    ${button('account', 'key', L('이름과 비밀번호 바꾸기', 'Change name and password'))}
    ${tick('network', s.network, L('다른 컴퓨터에서도 연결 허용', 'Let other computers connect'))}
    ${s.password === 'admin' ? `<p class="hint warn">${icon('shield')}<span>${s.network ? L('누구나 아는 처음 비밀번호로 네트워크에 열려 있습니다. 지금 바꾸세요.', 'Open to the network with the first password, which everybody knows. Change it now.') : L('처음 비밀번호(admin)입니다. 바꾸는 것이 좋습니다.', 'This is the first password (admin). Better change it.')}</span></p>` : ''}</section>
  <section class="card"><h2>${icon('people')}${L('연결한 곳', 'Connected')}</h2><div class="lookers"></div></section>`;
  if (isGate() && state.open) loadPeople();
}

// ───────── The face terminal

const LINKS = { alone: () => ['info', L('단독으로 동작', 'By itself')], on: () => ['granted', L('서버 연결됨', 'Connected')], waiting: () => ['denied', L('서버의 승인 대기', 'Waiting for approval')], away: () => ['alarm', L('서버와 끊김', 'Server away')] };
const linkBadge = () => { const [c, t] = (LINKS[state.gate?.link] ?? LINKS.alone)(); return `<span class="badge ${c}">${t}</span>`; };
const lockedSide = () => `<section class="card center">${icon('face')}<h2>${L('얼굴 인식기', 'Face terminal')}</h2><p class="hint">${L('등록과 설정은 관리자 메뉴에 있습니다.', 'Registration and settings are in the administrator’s menu.')}</p>${button('unlock', 'key', L('관리자 메뉴 열기', 'Open the administrator’s menu'), { cls: 'primary' })}
  ${state.first ? `<p class="hint warn">${icon('shield')}<span>${L('비밀번호가 아직 처음 값(admin)입니다. 메뉴에서 바꾸세요.', 'The password is still the first one (admin). Change it in the menu.')}</span></p>` : ''}</section>`;
const gateSide = (s) => `${modes(s)}<section class="card"><h2>${icon('people')}${L('등록된 사람', 'People')}<span class="link"></span></h2>${button('register', 'plus', L('얼굴 등록', 'Register a face'), { cls: 'primary' })}<div class="folk"></div></section>
  <section class="card"><h2>${icon('link')}${L('서버 연결', 'Server')}</h2>${tick('join', s.join, L('MyOfficeStation 서버의 단말기로 쓰기', 'Work as a terminal of a MyOfficeStation server'))}
    ${line(L('서버 주소', 'Address'), `<input data-set="server" value="${esc(s.server)}" maxlength="200" spellcheck="false" ${s.join ? '' : 'disabled'}>`)}${line(L('일련번호', 'Serial no.'), copy('sn', s.sn))}
    ${s.join && s.server.startsWith('https:') ? button('certificate', 'certificate', s.certificate ? L('서버 인증서 바꾸기', 'Change the server’s certificate') : L('서버 인증서 넣기', 'Enter the server’s certificate')) : ''}
    <p class="hint">${s.join ? L('서버의 단말기 화면에서 이 일련번호를 승인하세요. 그 뒤로는 서버가 준 출입 권한을 따릅니다.', 'Approve this serial number under Terminals at the server. From then on the server’s access rights count.') : L('서버 없이, 여기에 등록한 사람을 모두 들여보냅니다.', 'Without a server everybody registered here is let in.')}</p></section>
  <section class="card"><h2>${icon('face')}${L('인식', 'Recognition')}${refresh()}</h2>${webcam(s)}${tick('strict', s.strict, L('더 엄격하게 비교', 'Compare more strictly'))}${tick('liveness', s.liveness, L('고개를 돌려 본인인지 확인 (사진 막기)', 'Ask for a turn of the head (stops photos)'))}${s.liveness ? `<p class="hint">${L('화면에 나오는 쪽으로 두 번 고개를 돌려야 문이 열립니다. 인쇄한 사진은 막지만, 본인의 동영상이나 정교한 가면까지 막지는 못합니다.', 'The door opens after two turns of the head to the side shown. It stops printed photos, but not every film of the person or a good mask.')}</p>` : ''}</section>
  <section class="card"><h2>${icon('events')}${L('최근 출입', 'Latest visits')}</h2><div class="visits"></div></section>
  <div class="foot">${button('gate-password', 'key', L('비밀번호 바꾸기', 'Change password'))}${button('lock', 'shield', L('메뉴 잠그기', 'Lock the menu'))}</div>`;

async function loadPeople() {
  try { folk = await invoke('people'); } catch { return; }
  const at = $('.folk'); if (!at) return;
  const own = L('여기서 등록', 'registered here');
  at.innerHTML = folk.people.map((p) => `<div data-pin="${esc(p.pin)}"><b>${esc(p.name)}</b><small>${esc(p.pin)}${p.own ? ` · ${own}` : ''}</small><i class="grow"></i>${p.face ? icon('face') : ''}${button('again', p.face ? 'pen' : 'plus', p.face ? L('얼굴 다시 등록', 'Register the face again') : L('이 사람의 얼굴 등록', 'Register this person’s face'), { text: false, cls: 'bare' })}${button('forget', 'trash', p.own ? L('지우기', 'Delete') : L('얼굴만 지우기', 'Delete the face'), { text: false, cls: 'bare', off: !p.face && !p.own })}</div>`).join('') || `<p class="hint">${L('아직 아무도 없습니다. 얼굴 등록을 누르세요.', 'Nobody yet. Press Register a face.')}</p>`;
}
async function register(p) {
  const f = (k, label, v, more = '') => `<label class="field"><span>${label}</span><input data-k="${k}" value="${esc(v)}" spellcheck="false" autocomplete="off" ${more}></label>`;
  await dialog({
    id: 'register', icon: 'face', title: p ? L(`${p.name}의 얼굴 등록`, `The face of ${p.name}`) : L('얼굴 등록', 'Register a face'), width: 480,
    body: `${f('name', L('이름', 'Name'), p?.name ?? '', `maxlength="80" ${p ? 'readonly' : ''}`)}${f('pin', L('번호', 'Number'), p?.pin ?? folk.next, `maxlength="9" inputmode="numeric" ${p ? 'readonly' : ''}`)}<label class="tick"><input type="checkbox" data-k="consent"><span>${L('본인이 얼굴 정보를 저장하고 쓰는 데 동의했습니다.', 'This person agrees that their face is stored and used.')}</span></label><p class="note">${icon('info')}<span>${L('시작하면 화면을 보고 잠깐 서 있으면 됩니다.', 'After Start, look at the screen and stand still for a moment.')}</span></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'face', L('시작', 'Start'), true]],
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const name = $('[data-k=name]', box).value.trim();
      try { await invoke('register', { pin: $('[data-k=pin]', box).value.trim(), name, consent: $('[data-k=consent]', box).checked }); } catch (e) { say(trouble(e), true); return false; }
      task = { name, step: 0 }; visit = null; if (!preview) ACTS.preview(); chin(); update();
      return true;
    },
  });
}
const HINTS = () => ({ closer: L('조금 더 가까이 오세요', 'Please come closer'), back: L('조금 뒤로 물러서세요', 'Please step back a little'), middle: L('얼굴을 가운데로 맞추세요', 'Move to the middle'), straight: L('정면을 보세요', 'Look straight ahead'), upright: L('고개를 똑바로 하세요', 'Hold your head upright'), dark: L('너무 어둡습니다', 'It is too dark'), bright: L('너무 밝습니다', 'It is too bright'), one: L('한 사람만 서 주세요', 'One person only, please') });
/** The strip below the picture: what the terminal says. */
function chin() {
  const at = $('#chin'); if (!at) return;
  if (!isGate()) { at.innerHTML = `<i class="lamp ${shown ? 'on' : ''}"></i><b>MyOfficeStation</b>`; return; }
  const now = new Date(); const hint = HINTS()[seen?.hint];
  const [kind, glyph, big, small] = task ? ['busy', 'face', L(`${task.name}의 얼굴을 등록하는 중`, `Registering ${task.name}`), hint ?? (seen?.faces ? L('그대로 계세요', 'Hold still') : L('화면을 보세요', 'Look at the screen'))]
    : seen?.ask ? ['busy', 'face', { left: L('고개를 왼쪽으로 돌리세요', 'Turn your head to the left'), right: L('고개를 오른쪽으로 돌리세요', 'Turn your head to the right'), ahead: L('다시 정면을 보세요', 'Look straight ahead again') }[seen.ask], L('본인인지 확인하는 중', 'Making sure it is you')]
    : visit ? [visit.event === 0 ? 'yes' : visit.event >= 940 ? 'wait' : 'no', visit.event === 0 ? 'check' : visit.event >= 940 ? 'people' : 'close', visit.event === 0 ? (visit.name ? L(`${visit.name}님, 어서 오세요`, `Welcome, ${visit.name}`) : L('어서 오세요', 'Welcome')) : (visit.name ?? eventName(visit.event)), visit.name || visit.event !== 27 ? eventName(visit.event) : L('관리자에게 등록을 요청하세요', 'Ask an administrator to register you')]
      : ['', 'face', L('카메라를 봐 주세요', 'Please look at the camera'), hint ?? (state.gate && !state.gate.faces ? L('아직 등록된 얼굴이 없습니다', 'No faces are registered yet') : L('얼굴로 문을 엽니다', 'Your face opens the door'))];
  const html = `<span class="round">${icon(glyph)}</span><div><b>${esc(big)}</b><small>${esc(small)}</small></div><time>${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}</time>${task ? `<progress max="1" value="${task.step}"></progress>` : ''}`;
  if (at.dataset.kind !== kind) at.dataset.kind = kind;
  if (at.last !== html) { at.last = html; at.innerHTML = html; }
}
/** Corners around the face; the picture is a mirror, so they are too. */
function mark() {
  const at = $('#mark'); if (!at) return;
  const p = seen?.place;
  if (!p || !shown || !isGate()) { at.innerHTML = ''; return; }
  const [w, h] = [p[2] * 100, p[3] * 100]; const [x, y] = [100 - p[0] * 100 - w, p[1] * 100]; const [a, b] = [w * 0.24, h * 0.2];
  at.dataset.kind = visit ? (visit.event === 0 ? 'yes' : visit.event >= 940 ? 'wait' : 'no') : seen.hint ? 'wait' : '';
  at.innerHTML = `<path d="M${x} ${y + b}V${y}h${a}M${x + w - a} ${y}h${a}v${b}M${x + w} ${y + h - b}v${b}h${-a}M${x + a} ${y + h}h${-a}v${-b}"/>`;
}

const chip = (text, on) => { const l = $('#live'); l.classList.toggle('on', on); l.lastElementChild.textContent = text; };
const nothing = (text, glyph = 'camera') => { shown = false; seen = null; mark(); chin(); $('#screen img').hidden = true; const e = $('#screen .empty'); e.hidden = false; e.innerHTML = `${icon(glyph)}<p>${esc(text)}</p>`; };
/** What changes by itself: who looks, whether the webcam runs. */
function update() {
  const b = $('[data-act=preview]');
  $('[data-act=stop-task]').hidden = !task; $('[data-act=save]').hidden = isGate();
  b.lastElementChild.textContent = preview ? L('미리보기 끄기', 'Stop the preview') : L('미리보기 켜기', 'Start the preview'); b.title = b.lastElementChild.textContent; b.ariaLabel = b.title; b.classList.toggle('on', preview);
  if (!shown) chip(state.on ? L('준비 중', 'Starting') : L('쉬는 중', 'Resting'), false);
  if (!preview) nothing(state.on ? L('미리보기를 껐습니다. 연결한 곳에서는 카메라를 보고 있습니다.', 'The preview is off. Somebody connected is watching.') : L('웹캠이 쉬고 있습니다. 누가 연결하면 켜집니다.', 'The webcam rests. It starts when somebody connects.'), 'eye');
  const ago = (s) => (s < 15 ? L('보는 중', 'watching') : s < 60 ? L(`${s}초 전`, `${s} s ago`) : L(`${Math.floor(s / 60)}분 전`, `${Math.floor(s / 60)} min ago`));
  if (isGate()) {
    if ($('.link')) $('.link').innerHTML = linkBadge();
    if ($('.visits')) $('.visits').innerHTML = (state.gate?.recent ?? []).slice(0, 8).map((v) => `<div><time>${esc(v.at.slice(11, 19))}</time><span>${esc(v.name ?? L('모르는 사람', 'Unknown'))}</span><i class="grow"></i><span class="badge ${v.event === 0 ? 'granted' : v.event >= 940 ? 'info' : 'denied'}">${esc(eventName(v.event))}</span></div>`).join('') || `<p class="hint">${L('아직 없습니다.', 'None yet.')}</p>`;
  } else $('.lookers').innerHTML = state.lookers.slice(0, 5).map((l) => `<div>${icon('monitor')}<span>${l.who === '127.0.0.1' ? L('이 컴퓨터', 'This computer') : esc(l.who)} · ${l.how}</span><small class="${l.ago < 15 ? 'good' : ''}">${ago(l.ago)}</small></div>`).join('') || `<p class="hint">${L('아직 연결한 곳이 없습니다.', 'Nobody has connected yet.')}</p>`;
  $('#status').innerHTML = `<span class="${state.error ? 'bad' : 'good'}">${icon('link')}${state.error ? esc(trouble(state.error)) : isGate() ? L('얼굴 인식 준비됨', 'Ready for faces') : L('ONVIF 준비됨', 'ONVIF ready')}</span><span>${icon('terminal')}${isGate() ? LINKS[state.gate?.link ?? 'alone']()[1] : state.settings.network ? L('네트워크에 열림', 'Open to the network') : L('이 컴퓨터에서만', 'This computer only')}</span><i class="grow"></i><span>${esc(state.name ?? '')}</span>`;
}
/** Pictures one after the other, as fast as they come. */
async function show() {
  for (;;) {
    if (!preview || document.hidden) { times = []; $('#rate').textContent = ''; await new Promise((r) => { setTimeout(r, 300); }); continue; }
    try {
      const b = new Uint8Array(await invoke('picture', { after: number }));
      number = Number(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0, true));
      const url = URL.createObjectURL(new Blob([b.subarray(8)], { type: 'image/jpeg' }));
      const img = $('#screen img'); const old = img.src;
      img.src = url; await img.decode().catch(() => {});
      if (old.startsWith('blob:')) URL.revokeObjectURL(old);
      // Another language made a new frame meanwhile: this picture went into the old one.
      if (!preview || !img.isConnected) continue;
      if (!shown) { shown = true; img.hidden = false; $('#screen .empty').hidden = true; chip(L('실시간', 'Live'), true); chin(); }
      $('#device').style.setProperty('--shape', img.naturalWidth / img.naturalHeight);
      const now = performance.now(); times = [...times.filter((t) => now - t < 2000), now];
      if (times.length > 2) $('#rate').textContent = `${img.naturalWidth} × ${img.naturalHeight} · ${L('초당', '')} ${Math.round(((times.length - 1) * 1000) / (now - times[0]))}${L('장', ' pictures/s')}`;
    } catch (e) {
      number = 0; times = []; $('#rate').textContent = '';
      const c = String(e?.message ?? e);
      if (c !== 'hidden' && c !== 'stopped' && preview) { nothing(trouble(e), 'info'); chip(L('그림 없음', 'No picture'), false); }
      // A webcam plugged in now is found by itself.
      await new Promise((r) => { setTimeout(r, c === 'stopped' ? 150 : 1500); });
      if (c === 'no-webcam' || c === 'webcam-gone') { const all = await invoke('webcams').catch(() => cams); if (String(all) !== String(cams) && !$('#side').contains(document.activeElement)) { cams = all; side(); update(); } }
    }
  }
}
async function change(v) {
  try { state = await invoke('change', { settings: { ...state.settings, ...v } }); number = 0; frame(); if (preview) nothing(L('웹캠을 켜는 중…', 'Starting the webcam…')); return true; } catch (e) { say(trouble(e), true); side(); update(); return false; }
}
async function account() {
  const f = (k, label, v) => `<label class="field"><span>${label}</span><input data-k="${k}" value="${esc(v)}" maxlength="64" spellcheck="false" autocomplete="off"></label>`;
  await dialog({
    id: 'camera-account', icon: 'key', title: isGate() ? L('관리자 비밀번호', 'Administrator’s password') : L('카메라의 이름과 비밀번호', 'Name and password of the camera'), width: 470,
    body: `<p class="note">${icon('info')}<span>${isGate() ? L('관리자 메뉴를 열 때 씁니다. IP 카메라로 쓸 때의 비밀번호이기도 합니다.', 'It opens the administrator’s menu, and is the password as an IP camera too.') : L('이미 연결한 곳에서는 새 이름과 비밀번호를 다시 넣어야 합니다.', 'Whoever is connected already needs the new name and password.')}</span></p>${isGate() ? '' : f('user', L('사용자 이름', 'User name'), state.settings.user)}${f('password', L('비밀번호', 'Password'), state.settings.password)}`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    press: async (b, box) => b !== 'ok' || change({ user: $('[data-k=user]', box)?.value.trim() ?? state.settings.user, password: $('[data-k=password]', box).value.trim() }),
  });
}
/** Everything this terminal wrote down: visits, what administrators did, how it ran. */
function logs() {
  const f = { kind: '', text: '', from: '', to: '' }; let timer; let asked = 0;
  const input = (k, label, type) => `<label><span>${label}</span><input type="${type}" data-f="${k}"></label>`;
  return dialog({
    id: 'logs', icon: 'list', title: L('이 단말기의 로그', 'Logs of this terminal'), width: 760,
    body: `<div class="filters labelled"><label><span>${L('종류', 'Kind')}</span><select data-f="kind"><option value="">${L('모두', 'All')}</option>${Object.entries(KINDS()).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>${input('from', L('시작일', 'From'), 'date')}${input('to', L('종료일', 'To'), 'date')}${input('text', L('찾는 말', 'Text'), 'search')}<output></output></div><div class="scroll tall rows"></div>`,
    buttons: [['out', 'export', L('내보내기 (CSV)', 'Export (CSV)')], ['ok', 'check', L('닫기', 'Close'), true]],
    mount: (box) => {
      const fill = async () => {
        const n = ++asked; box.edited = false;
        try {
          const r = await invoke('logs', f); if (n !== asked || !box.isConnected) return;
          $('output', box).textContent = r.rows.length < 500 ? L(`${r.rows.length}건`, `${r.rows.length} entries`) : L(`최근 ${r.rows.length}건 (모두 ${r.total}건)`, `Latest ${r.rows.length} of ${r.total}`);
          $('.rows', box).innerHTML = r.rows.length ? table([{ label: L('시각', 'Time'), cls: 'time', cell: (x) => esc(x.at) }, { label: L('종류', 'Kind'), cell: (x) => badge(x.kind === 'admin' ? 'denied' : 'info', KINDS()[x.kind] ?? x.kind) }, { label: L('내용', 'What'), cell: (x) => esc(whatName(x)) }, { label: L('사용자', 'Person'), cell: (x) => esc(x.name || x.pin || '–') }, { label: L('자세히', 'Detail'), cls: 'wrap', cell: (x) => esc(detailName(x) || '–') }], r.rows, 'n') : empty('list', L('조건에 맞는 로그가 없습니다.', 'Nothing matches.'));
        } catch (e) { say(trouble(e), true); }
      };
      box.addEventListener('input', (e) => { const k = e.target.dataset.f; if (k) { f[k] = e.target.value; clearTimeout(timer); timer = setTimeout(fill, 200); } });
      fill();
    },
    press: async (b) => { if (b !== 'out') return true; try { if (await invoke('export', { what: 'logs', ...f })) say(L('파일로 저장했습니다.', 'Saved as a file.')); } catch (e) { say(trouble(e), true); } return false; },
  });
}
function about() {
  const row = (k, v) => `<dt>${k}</dt><dd>${esc(v)}</dd>`;
  return dialog({
    id: 'about', icon: 'info', title: L('프로그램 정보', 'About this program'), width: 480,
    body: `<div class="about"><img src="./assets/camera.png" alt=""><h2>MyOfficeStation Camera ${esc(state.version)}</h2><p>${L('웹캠을 ONVIF IP 카메라나 얼굴 인식기로 씁니다.', 'Makes a webcam an ONVIF IP camera or a face terminal.')}</p><dl>${row(L('지금 모드', 'Mode now'), isGate() ? L('얼굴 인식기', 'Face terminal') : L('IP 카메라', 'IP camera'))}${isGate() ? row(L('일련번호', 'Serial no.'), state.settings.sn) : ''}${row(L('얼굴 인식', 'Face recognition'), 'YuNet (MIT), SFace (Apache 2.0)')}</dl><p class="hint">${L('데모와 시험을 위한 프로그램입니다. 얼굴 인식은 속을 수 있으니 실제 문을 지키는 데 쓰지 마세요.', 'Made for demonstration and tests. Face recognition can be fooled: do not guard a real door with it.')}</p></div>`,
    buttons: [['ok', 'check', L('확인', 'OK'), true]],
  });
}
/** The settings: how it looks, at once; and the way to everything else that can be set. */
async function settings(was = look) {
  const before = { theme: was.theme, custom: was.custom, language: was.language }; let own;
  const more = isGate() ? (state.open ? [['log-files', 'logfile', L('로그 파일', 'Log files')], ['gate-password', 'key', L('비밀번호 바꾸기', 'Change password')]] : []) : [['account', 'key', L('이름과 비밀번호 바꾸기', 'Change name and password')]];
  const speak = (l) => { if (l !== lang()) { setLook({ language: l }); frame(); } };
  const r = await dialog({
    id: 'settings', icon: 'gear', title: L('설정', 'Settings'), width: 760,
    body: `<div class="looks"></div>${more.length ? `<h3 class="other">${L('다른 설정', 'Other settings')}</h3><div class="pair">${more.map(([a, i, t]) => button(a, i, t)).join('')}</div>` : ''}`,
    buttons: [['reset', 'back', L('기본값', 'Default')], ['cancel', 'close', L('취소', 'Cancel')], ['keep', 'check', L('확인', 'OK'), true]],
    mount: (box, close) => {
      own = themes($('.looks', box), { look, set: setLook, before, languages: `<span class="segment">${[['ko', '한국어'], ['en', 'English']].map(([k, t]) => `<button type="button" class="btn ${lang() === k ? 'on' : ''}" data-lang="${k}">${flagOf(k)}<span>${t}</span></button>`).join('')}</span>` });
      // In another language the window is drawn anew; what Cancel brings back stays.
      box.addEventListener('click', (e) => { const l = e.target.closest('[data-lang]')?.dataset.lang; if (l && l !== lang()) { speak(l); close('again'); } });
    },
    press: (b) => { if (b === 'reset') { own.reset(); say(L('기본 테마로 돌렸습니다.', 'Back to the default theme.')); return false; } return true; },
  });
  if (r === 'again') return settings(before);
  if (r !== 'keep') { own.cancel(); speak(before.language); }
}
function logFiles() {
  const s = state.settings; const c = fileChoices({ minutes: s.log_minutes, megabytes: s.log_megabytes, keep: s.log_keep });
  const f = (label, inner) => `<label class="field"><span>${label}</span>${inner}</label>`;
  return dialog({
    id: 'log-files', icon: 'logfile', title: L('로그 파일', 'Log files'), width: 520,
    body: `<p class="note">${icon('info')}<span>${L('로그는 늘 이 단말기의 데이터베이스에 저장됩니다. 켜면 정한 주기마다 CSV 파일로도 저장하고, 정한 크기를 넘으면 새 파일로 넘어갑니다. 파일은 암호화되지 않습니다.', 'Logs are always kept in this terminal’s database. Turned on, they are also written to CSV files at the interval chosen, with a new file when one is full. The files are not encrypted.')}</span></p><label class="tick"><input type="checkbox" data-k="on" ${s.log_files ? 'checked' : ''}><span>${L('로그를 파일로 주기적으로 저장', 'Write logs to files regularly')}</span></label>${f(L('저장 주기', 'How often'), c.minutes)}${f(L('파일 하나의 크기', 'Size of a file'), c.megabytes)}${f(L('남길 파일', 'Files to keep'), c.keep)}${f(L('폴더', 'Folder'), `<input readonly value="${esc(state.gate?.logFolder ?? '')}">`)}`,
    buttons: [['now', 'logfile', L('지금 파일로 저장', 'Write now')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    press: async (b, box) => {
      if (b === 'now') { try { const n = await invoke('write_logs'); say(L(`새 로그 ${n}건을 파일로 저장했습니다.`, `${n} new entries written to the files.`)); } catch (e) { say(trouble(e), true); } return false; }
      const n = (k) => Number($(`[data-k=${k}]`, box).value);
      return b !== 'ok' || change({ log_files: $('[data-k=on]', box).checked, log_minutes: n('minutes'), log_megabytes: n('megabytes'), log_keep: n('keep') });
    },
  });
}
async function copied(k) {
  const v = $(`[data-copy=${k}]`).value;
  try { await navigator.clipboard.writeText(v); } catch { const i = $(`[data-copy=${k}]`); const t = i.type; i.type = 'text'; i.select(); document.execCommand('copy'); i.type = t; }
  say(L('복사했습니다.', 'Copied.'));
}
const ACTS = {
  language: () => { setLook({ language: lang() === 'ko' ? 'en' : 'ko' }); frame(); },
  preview: () => { preview = !preview; if (preview) { number = 0; nothing(L('웹캠을 켜는 중…', 'Starting the webcam…')); } update(); },
  save: async () => { try { if (await invoke('save_picture')) say(L('사진을 저장했습니다.', 'Picture saved.')); } catch (e) { say(trouble(e), true); } },
  refresh: async () => { cams = await invoke('webcams'); side(); update(); say(L(`웹캠 ${cams.length}대를 찾았습니다.`, `Webcams found: ${cams.length}.`)); },
  show: () => { const i = $('[data-copy=password]'); i.type = i.type === 'password' ? 'text' : 'password'; $('[data-act=show]').classList.toggle('on', i.type === 'text'); },
  account,
  'mode-camera': () => state.settings.mode === 'face' && change({ mode: 'camera' }),
  'mode-face': () => state.settings.mode !== 'face' && change({ mode: 'face' }),
  register: () => register(),
  again: (b) => register(folk.people.find((p) => p.pin === b.closest('[data-pin]').dataset.pin)),
  forget: async (b) => {
    const p = folk.people.find((x) => x.pin === b.closest('[data-pin]').dataset.pin);
    if (!await confirm(L('얼굴 지우기', 'Delete the face'), L(`${p.name}의 얼굴 정보를 이 단말기에서 지울까요?`, `Delete the face of ${p.name} from this terminal?`), L('지우기', 'Delete'))) return;
    try { await invoke('forget', { pin: p.pin }); } catch (e) { say(trouble(e), true); }
    state = await invoke('state'); loadPeople(); chin();
  },
  'stop-task': async () => { task = null; await invoke('stop_register').catch(() => {}); chin(); update(); },
  unlock: () => dialog({
    id: 'unlock', icon: 'key', title: L('관리자 메뉴', 'Administrator’s menu'), width: 400,
    body: `<label class="field"><span>${L('비밀번호', 'Password')}</span><input data-k="password" type="password" autocomplete="off"></label>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'key', L('열기', 'Open'), true]],
    press: async (b, box) => { if (b !== 'ok') return true; try { state = await invoke('unlock', { password: $('[data-k=password]', box).value }); side(); update(); return true; } catch (e) { say(trouble(e), true); return false; } },
  }),
  lock: async () => { task = null; state = await invoke('lock_menu'); side(); update(); chin(); },
  certificate: () => dialog({
    id: 'certificate', icon: 'certificate', title: L('서버 인증서', 'The server’s certificate'), width: 520,
    body: `<p class="note">${icon('info')}<span>${L('서버가 스스로 만든 인증서를 쓸 때만 필요합니다. 서버의 설정 › 보안 연결에서 내보낸 파일의 내용을 붙여 넣으세요. 그 서버만 믿습니다.', 'Needed only when the server made its own certificate. Paste the file exported under Settings › Encryption at the server; then only that server is trusted.')}</span></p><textarea data-k="certificate" rows="7" spellcheck="false" aria-label="${L('인증서', 'Certificate')}" placeholder="-----BEGIN CERTIFICATE-----">${esc(state.settings.certificate)}</textarea>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    press: async (b, box) => b !== 'ok' || change({ certificate: $('[data-k=certificate]', box).value.trim() }),
  }),
  'gate-password': () => account(),
  theme: () => setLook({ theme: randomThemeId(look.theme) }),
  themes: (b) => themeMenu(b, look, setLook, settings),
  settings: () => settings(),
  about,
  'people-out': async () => { try { if (await invoke('export', { what: 'people', kind: '', text: '', from: '', to: '' })) say(L('파일로 저장했습니다.', 'Saved as a file.')); } catch (e) { say(trouble(e), true); } },
  'send-all': async () => { try { const n = await invoke('exchange', { way: 'send' }); say(L(`등록된 ${n}명과 로그를 서버로 보냅니다.`, `Sending ${n} people and the logs to the server.`)); } catch (e) { say(trouble(e), true); } },
  'fetch-all': async () => { try { await invoke('exchange', { way: 'fetch' }); say(L('서버에서 모든 사용자를 받는 중입니다.', 'Fetching everybody from the server.')); } catch (e) { say(trouble(e), true); } },
  logs,
  'log-files': logFiles,
  'win-min': () => windowDo('min'), 'win-max': () => windowDo('max'), 'win-close': () => windowDo('close'),
};
document.addEventListener('click', (e) => { const a = e.target.closest('[data-act]')?.dataset.act; if (a?.startsWith('copy-')) copied(a.slice(5)); else ACTS[a]?.(e.target.closest('[data-act]')); });
document.addEventListener('change', (e) => { const k = e.target.dataset?.set; if (k) change({ [k]: e.target.type === 'checkbox' ? e.target.checked : k === 'width' ? Number(e.target.value) : e.target.value.trim() }); });

const T = window.__TAURI__;
/** The menu of the right button: on the picture what can be done with it, in the line of tools the button there. */
context.start({ view: () => null, frame: (at) => {
  if (at.closest('#bar')) { const b = at.closest('.btn'); return b && !b.disabled ? [{ flag: b.querySelector('svg').outerHTML, label: b.getAttribute('aria-label'), run: () => b.click() }] : []; }
  const press = (a) => { const b = $(`[data-act=${a}]`); return b && b.offsetParent && !b.disabled ? [{ flag: b.querySelector('svg').outerHTML, label: b.getAttribute('aria-label'), run: () => b.click() }] : []; };
  return at.closest('#screen') ? ['preview', 'save', 'register', 'stop-task', 'unlock'].flatMap(press) : [];
} });
setLook({});
state = await invoke('state');
cams = await invoke('webcams').catch(() => []);
frame();
nothing(L('웹캠을 켜는 중…', 'Starting the webcam…'));
await startDesktop(app);
await T.event.listen('look', ({ payload }) => { seen = payload; if (task && payload.step !== undefined) task.step = payload.step; mark(); chin(); });
let calm = 0;
await T.event.listen('visit', ({ payload }) => { visit = payload; clearTimeout(calm); calm = setTimeout(() => { visit = null; mark(); chin(); }, 4000); mark(); chin(); invoke('state').then((v) => { state = v; update(); }); });
await T.event.listen('registered', async ({ payload }) => {
  task = null;
  if (payload.error) say(payload.error === 'face-known' ? L(`이미 ${payload.name}(으)로 등록된 얼굴입니다.`, `This face is registered already: ${payload.name}.`) : trouble(payload.error), true);
  else say(state.settings.join ? L(`${payload.name}의 얼굴을 등록했습니다. 서버에서 출입 그룹을 정하면 들어갈 수 있습니다.`, `The face of ${payload.name} is registered. An access group at the server lets them in.`) : L(`${payload.name}의 얼굴을 등록했습니다.`, `The face of ${payload.name} is registered.`));
  state = await invoke('state'); if ($('.folk')) loadPeople(); update(); chin();
});
await T.event.listen('changed', async () => { state = await invoke('state'); side(); update(); });
await T.event.listen('in-use', async () => {
  if ($('[data-dialog=in-use]')) return;
  const r = await dialog({ id: 'in-use', icon: 'camera', title: L('카메라를 쓰고 있습니다', 'The camera is in use'), width: 460, body: `<p>${L('연결한 프로그램이 이 카메라를 보고 있습니다. 끝내면 그림이 끊깁니다.', 'A connected program is watching this camera. Its picture ends with this program.')}</p>`, buttons: [['end', 'power', L('끝내기', 'End')], ['ok', 'winmin', L('최소화하고 계속', 'Minimize and go on'), true]] });
  if (r === 'end') invoke('quit'); if (r === 'ok') windowDo('min');
});
state = await invoke('state'); side(); update();
app.ready = true;
setInterval(async () => { try { state = await invoke('state'); update(); chin(); } catch { /* the program is ending */ } }, 2000);
show();
