// The page: signing in, the frame around the views, the way between them.
import { scene } from './scene.js';
import { L, lang, setLanguage, problem, roleName, eventName } from './i18n.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import { applyTheme, resolveTheme, randomThemeId } from './themes.js';
import { $, button, closeMenu, dialog, esc, pick, say, showMenu } from './ui.js';
import { S, api, desktop, follow, forget, get, may, onSignedOut, post, remember, signedIn } from './api.js';
import { chooseServer, start as startDesktop, windowButtons, windowDo } from './desktop.js';
import * as monitor from './monitor.js';
import * as people from './people.js';
import * as access from './access.js';
import * as devices from './devices.js';
import * as cameras from './cameras.js';
import * as events from './events.js';
import * as zones from './zones.js';
import * as visitors from './visitors.js';
import * as plans from './plans.js';
import * as rules from './rules.js';
import * as attendance from './attendance.js';
import * as settings from './settings.js';
import * as help from './help.js';
import * as chat from './chat.js';
import * as bulk from './bulk.js';
import * as looks from './look.js';
import * as context from './context.js';
import { holdWindow, lockAll, release } from './doors.js';

const VIEWS = { monitor, plans, people, visitors, access, zones, devices, cameras, events, attendance, rules, settings, help };
/** The views of who is signed in; an account with rights of its own sees what it was given. */
const mineViews = () => Object.keys(VIEWS).filter((v) => (v === 'rules' ? may('admin') : ['settings', 'help'].includes(v) || may('viewer', v === 'monitor' ? 'doors' : v) || (v === 'cameras' && may('viewer', 'recordings'))));
export const viewName = (v) => ({ monitor: L('모니터', 'Monitor'), plans: L('도면', 'Floor plans'), rules: L('자동 동작', 'Automatic'), people: L('사용자', 'People'), visitors: L('방문자', 'Visitors'), zones: L('구역', 'Zones'), attendance: L('근태', 'Working time'), access: L('출입 권한', 'Access'), devices: L('단말기', 'Terminals'), cameras: L('카메라', 'Cameras'), events: L('기록', 'Events'), settings: L('설정', 'Settings'), help: L('도움말', 'Help') }[v]);
const GLYPHS = { monitor: 'monitor', plans: 'plan', rules: 'rule', people: 'people', visitors: 'visitor', zones: 'zones', attendance: 'calendar', access: 'key', devices: 'terminal', cameras: 'camera', events: 'events', settings: 'gear', help: 'guide' };
const KEY = 'myofficestation.look';
const look = { language: navigator.language.startsWith('ko') ? 'ko' : 'en', theme: 'system', custom: null, chat: false, nav: true, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
const app = { view: 'monitor', filters: {}, look, ready: false, go, setLook, viewName, reach, renamed() { const b = $('#bar [data-act=me]'); $('span', b).textContent = S.me.name; b.title = S.me.name; b.setAttribute('aria-label', S.me.name); } };
window.__app = app;

function setLook(v) {
  Object.assign(look, v);
  localStorage.setItem(KEY, JSON.stringify(look));
  setLanguage(look.language);
  applyTheme(resolveTheme(look.theme, matchMedia('(prefers-color-scheme: dark)').matches, look.custom));
  looks.paintNow(look);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setLook({}));

/** Opens a view, with filters where it has them. The address tells: it can be kept as a bookmark. */
export function go(view, filters = {}) {
  const f = Object.entries(filters).filter(([, v]) => v !== '' && v != null);
  const to = `#${view}${f.length ? `?${new URLSearchParams(f)}` : ''}`;
  if (location.hash === to) arrive(); else location.hash = to;
}
function arrive() {
  if (!S.me) return;
  const [view, q] = location.hash.slice(1).split('?');
  VIEWS[app.view]?.leave?.();
  const all = mineViews();
  app.view = all.includes(view) ? view : all[0];
  app.filters = Object.fromEntries(new URLSearchParams(q ?? ''));
  for (const b of document.querySelectorAll('#nav [data-view]')) { const on = b.dataset.view === app.view; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); }
  draw();
}
async function draw() {
  // A fresh element: nothing of the view before listens any more.
  const old = $('#view');
  const host = document.createElement('main');
  host.id = 'view'; host.className = app.view;
  old.replaceWith(host);
  try { await VIEWS[app.view].draw(host, app); } catch (e) { if (host.isConnected) host.innerHTML = `<div class="empty">${icon('info')}<p>${esc(problem(e))}</p>${button('again', 'sync', L('다시', 'Again'))}</div>`; }
}
addEventListener('hashchange', arrive);

function status() {
  const at = $('#status'); if (!at || !S.live) return;
  const d = S.live.database; const on = S.live.devices.filter((x) => x.approved && x.online).length; const all = S.live.devices.filter((x) => x.approved).length;
  const base = d.standby ? { ready: L('이중화 정상', 'standby ready'), lost: L('예비 연결 끊김', 'standby lost') }[d.state] ?? L('이중화 준비 중', 'standby catching up') : L('단독', 'single');
  const fire = S.live.fires.find((z) => z.state === 'fire') ?? S.live.fires[0];
  const shut = S.live.doors.filter((x) => x.mode === 'lock').length; const held = S.live.doors.filter((x) => x.mode === 'force').length; const guard = S.live.guards.find((z) => z.state === 'alarm') ?? S.live.guards.find((z) => z.state);
  const mark = (to, glyph, cls, text) => `<button type="button" class="${cls}" data-act="${to}">${icon(glyph)}${text}</button>`;
  at.innerHTML = `${guard ? mark('zones', 'guard', guard.state === 'alarm' ? 'blaze' : '', `${guard.state === 'alarm' ? L('침입', 'Intrusion') : L('경비 중', 'Guarded')}: ${esc(guard.name)}`) : ''}${shut ? mark('monitor', 'lock', '', L(`잠긴 문 ${shut}`, `${shut} locked`)) : ''}${held ? mark('monitor', 'hold', '', L(`강제 개방 ${held}`, `${held} kept open`)) : ''}${fire ? `<button type="button" class="${fire.state === 'fire' ? 'blaze' : ''}" data-act="zones">${icon('fire')}${fire.state === 'fire' ? L('화재 경보', 'Fire alarm') : L('대피 훈련', 'Drill')}: ${esc(fire.name)}</button>` : ''}<span class="${S.online ? 'good' : 'bad'}">${icon('link')}${S.online ? L('서버 연결됨', 'Connected') : L('서버에 연결할 수 없음', 'Server not reachable')}</span><span>${icon('terminal')}${L('단말기', 'Terminals')} ${on}/${all}</span><span title="${esc(d.note || d.active)}">${icon('database')}${esc(d.active.split(':')[0])} · ${base}</span><i class="grow"></i><span>${icon('person')}${esc(S.me?.name)} · ${roleName(S.me?.role)}</span>`;
}
function heard(fresh) {
  if (!$('#view')) return;
  status();
  for (const e of fresh) if (e.class === 'alarm') say(`${e.door || e.device || e.name}: ${eventName(e.event)}`, true);
  VIEWS[app.view].live?.(fresh);
}

const LOOKS = () => `${looks.themeButton()}${looks.themeNow(look)}<button type="button" class="btn bare" data-act="language" title="${L('English', '한국어')}" aria-label="${L('English', '한국어')}">${switchFlag(lang())}</button>${S.me ? button('settings', 'gear', L('설정', 'Settings'), { text: false }) : ''}${button('about', 'info', L('프로그램 정보', 'About this program'), { text: false })}`;
function about() {
  const row = (k, v) => `<dt>${k}</dt><dd>${esc(v)}</dd>`;
  return dialog({
    id: 'about', icon: 'info', title: L('프로그램 정보', 'About this program'), width: 500,
    body: `<div class="about"><img src="./assets/icon.svg" alt=""><h2>MyOfficeStation ${esc(app.version)}</h2><p>${L('출입 관리: 문, 사람, 단말기, 카메라를 한곳에서.', 'Access control: doors, people, terminals and cameras in one place.')}</p><dl>${row(L('실행 방식', 'Running as'), desktop ? L('데스크톱 프로그램', 'Desktop program') : L('웹 브라우저', 'In a browser'))}${S.me ? row(L('로그인', 'Signed in'), `${S.me.name} (${roleName(S.me.role)})`) : ''}${row(L('얼굴 인식', 'Face recognition'), 'YuNet (MIT), SFace (Apache 2.0)')}${row(L('3D 도면', 'Floor plans in 3D'), 'three.js (MIT)')}</dl><p class="hint">${L('데모와 시험을 위한 프로그램입니다. 실제 시설에 쓰기 전에 단말기와 문의 동작, 비상 시 탈출을 꼭 확인하세요.', 'Made for demonstration and tests. Before using it at a real site, check the terminals, the doors and the way out in an emergency.')}</p></div>`,
    buttons: [['ok', 'check', L('확인', 'OK'), true]],
  });
}
const top = () => `<div id="title" data-tauri-drag-region><button type="button" class="logo" data-act="home" title="${L('모니터로', 'To the monitor')}"><img src="./assets/icon.svg" alt=""><b>MyOfficeStation</b><small>${app.version ? `v${esc(app.version)}` : ''}</small></button>`;
const rest = '<i class="grow" data-tauri-drag-region></i>';
/** The line of the title: home, the menus, what folds the panels. */
const title = () => {
  const side = (act, glyph, label, on) => button(act, glyph, label, { text: false, cls: 'side-button', on });
  return `${top()}${button('home', 'home', L('홈', 'Home'), { cls: 'home-button', tip: L('모니터로', 'To the monitor') })}<nav id="menus" aria-label="${L('메뉴', 'Menus')}">${button('menu-file', 'file', L('파일', 'File'), { cls: 'bare' })}${button('menu-view', 'eye', L('보기', 'View'), { cls: 'bare' })}${button('menu-help', 'learn', L('도움말', 'Help'), { cls: 'bare' })}</nav>${rest}
    <span class="sides">${side('side-nav', 'sideleft', L('왼쪽 메뉴 접기·펴기', 'Fold the menu at the left'), look.nav)}${side('side-chat', 'sideright', L('묻고 찾기 여닫기', 'Ask and find, open or closed'), look.chat)}</span>${windowButtons()}</div>`;
};
/** What is needed from every view. The tools of the view itself stand in the line below, its `.head`. */
const bar = () => { const [doors, zone, folks, admin] = [may('operator', 'doors'), may('operator', 'zones'), may('operator', 'people'), may('admin')]; return `<div id="bar" role="toolbar" aria-label="${L('도구 모음', 'Toolbar')}"><span class="group">${button('bar-back', 'back', L('뒤로', 'Back'), { text: false })}${button('bar-next', 'next', L('앞으로', 'Forward'), { text: false })}${button('again', 'sync', L('새로 고침', 'Refresh'), { text: false })}</span>
    ${MAKE().length ? `<i class="line"></i><span class="group">${pick('bar-new', 'plus', L('새로 만들기', 'New'))}</span>` : ''}
    ${doors || zone ? `<i class="line"></i><span class="group">${doors ? pick('bar-door', 'dooropen', L('문 열기', 'Open a door')) + pick('bar-hold', 'hold', L('강제 개방과 문 일정', 'Keep doors open, schedules')) + button('bar-tap', 'tap', L('출입 해 보기', 'Try to enter')) : ''}</span><i class="line"></i><span class="group">${pick('bar-lock', 'lock', L('잠금과 경비', 'Locks and guards'))}${zone ? pick('bar-fire', 'fire', L('화재 경보', 'Fire alarm')) : ''}</span>` : ''}
    ${folks || admin ? `<i class="line"></i>` : ''}${folks ? `<span class="group">${button('bar-import', 'import', L('사용자 대량 등록·업데이트', 'Import or update many people'))}${button('bar-export', 'export', L('사용자 내보내기', 'Export people'))}${button('bar-faces', 'face', L('얼굴 사진 여러 장 등록', 'Register many faces'))}${button('bar-send', 'send', L('사용자를 단말기로 보내기', 'Send people to terminals'))}</span>` : ''}
    ${admin ? `${folks ? '<i class="line"></i>' : ''}<span class="group">${button('bar-search', 'search', L('네트워크에서 장치 찾기', 'Find devices in the network'))}${button('bar-audit', 'list', L('감사 로그', 'Audit log'))}${button('bar-files', 'logfile', L('로그 파일 설정', 'Log files'))}</span>` : ''}
    <i class="grow"></i><span class="group">${button('chat', 'ai', L('AI에게 묻기', 'Ask AI'), { on: look.chat })}</span><i class="line"></i><span class="group">${LOOKS()}${button('me', 'person', S.me.name, { cls: 'bare' })}</span></div>`; };

function frame() {
  $('#app').className = `main ${look.nav ? '' : 'folded'}`;
  $('#app').innerHTML = `${title()}${bar()}
    <nav id="nav" aria-label="${L('화면', 'Views')}">${mineViews().map((v) => `<button type="button" data-view="${v}" title="${viewName(v)}">${icon(GLYPHS[v])}<span>${viewName(v)}</span></button>`).join('')}</nav>
    <main id="view"></main><aside id="chat" ${look.chat ? '' : 'hidden'}></aside><footer id="status"></footer>`;
  chat.mount($('#chat'), app);
  status(); arrive(); remind();
}
/** Everybody knows the first password: said until it is another one. */
function remind() {
  $('#remind')?.remove();
  if (S.me?.defaultPassword) $('#app').insertAdjacentHTML('beforeend', `<div id="remind" role="status">${icon('shield')}<span>${L('처음 비밀번호(admin)를 쓰고 있습니다. 누구나 아는 비밀번호이니 바꾸세요.', 'The first password (admin) is in use. Everybody knows it: please change it.')}</span>${button('account', 'key', L('바꾸기', 'Change'), { cls: 'primary' })}${button('later', 'close', L('나중에', 'Later'), { text: false, cls: 'bare' })}</div>`);
}
function door(fresh) {
  $('#app').className = 'enter';
  const f = (k, label, type, more = '') => `<label><span>${label}</span><input name="${k}" type="${type}" required ${more}></label>`;
  $('#app').innerHTML = `${top()}${rest}${LOOKS()}${windowButtons()}</div>${scene()}<form id="enter"><img src="./assets/icon.svg" alt=""><h1>MyOfficeStation</h1><p>${L('출입 관리에 로그인하세요.', 'Sign in to access control.')}</p>${fresh ? `<p class="first">${icon('key')}<span>${L('처음에는 이름 <b>admin</b>, 비밀번호 <b>admin</b>입니다.', 'At first: name <b>admin</b>, password <b>admin</b>.')}</span></p>` : ''}
    ${f('name', L('이름', 'Name'), 'text', 'autocomplete="username" autofocus')}${f('password', L('비밀번호', 'Password'), 'password', 'autocomplete="current-password"')}
    <p class="error" role="alert"></p><button class="btn primary" type="submit">${icon('key')}<span>${L('로그인', 'Sign in')}</span></button>${desktop ? button('server', 'link', L('다른 서버 쓰기', 'Use another server'), { cls: 'bare' }) : ''}</form>`;
  const form = $('#enter');
  $('input', form).focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form)); const bad = (t) => { $('.error', form).textContent = t; };
    bad(''); $('button[type=submit]', form).disabled = true;
    try { remember(await post('login', { name: v.name, password: v.password })); frame(); follow(heard); } catch (x) { bad(problem(x)); $('button[type=submit]', form).disabled = false; }
  };
}
async function begin() {
  try {
    const state = await api('GET', 'state'); app.version = state.version;
    if (signedIn()) { try { S.me = await get('me'); frame(); follow(heard); return; } catch (e) { if (e.message !== 'sign-in') throw e; } }
    door(state.defaultLogin);
  } catch (e) {
    $('#app').className = 'enter';
    $('#app').innerHTML = `${top()}${rest}${LOOKS()}${windowButtons()}</div><div class="empty">${icon('link')}<p>${esc(problem(e))}</p><div class="pair">${button('begin', 'sync', L('다시 연결', 'Try again'))}${desktop ? button('server', 'link', L('서버 고르기', 'Choose the server')) : ''}</div></div>`;
  }
}
onSignedOut(() => { if (app.ready) begin(); });

/** Opens a view and presses something in it, as soon as it is there. */
async function reach(view, what) {
  if (app.view !== view) go(view);
  for (let i = 0; i < 60; i += 1) { const b = $(`#view.${view} ${what}`); if (b) { b.click(); return; } await new Promise((r) => { setTimeout(r, 50); }); }
}
const leave = async () => { await post('logout').catch(() => {}); forget(); begin(); };
const mine = () => ({ icon: 'key', label: L('내 계정 바꾸기', 'Change my account'), run: ACTS.account });
const out = () => ({ icon: 'leave', label: L('로그아웃', 'Sign out'), run: leave });
/** What can be made, in groups; only what the account may. */
function MAKE() {
  const one = (g, t, view, act, role = 'operator') => (may(role, view) ? [{ icon: g, label: t, run: () => reach(view, `[data-act=${act}]`) }] : []);
  const parts = [[...one('person', L('사용자', 'Person'), 'people', 'new'), ...one('tree', L('부서', 'Department'), 'people', 'dep-new'), ...one('visitor', L('방문', 'Visit'), 'visitors', 'new'), ...one('group', L('출입 그룹', 'Access group'), 'access', 'group-new'), ...one('clock', L('일정', 'Schedule'), 'access', 'time-new')],
    [...one('zones', L('구역', 'Zone'), 'zones', 'new', 'admin'), ...one('plan', L('도면', 'Floor plan'), 'plans', 'new', 'admin'), ...one('rule', L('자동 동작', 'Automatic rule'), 'rules', 'new', 'admin'), ...one('terminal', L('가상 단말기', 'Virtual terminal'), 'devices', 'virtual', 'admin'), ...one('camera', L('카메라', 'Camera'), 'cameras', 'new', 'admin')]].filter((p) => p.length);
  return parts.flatMap((p, i) => (i ? [null, ...p] : p));
}
const MENUS = {
  'menu-file': () => [mine(), ...(desktop ? [{ icon: 'link', label: L('다른 서버 쓰기', 'Use another server'), run: ACTS.server }] : []), null, out(), ...(desktop ? [{ icon: 'power', label: L('끝내기', 'Quit'), run: () => windowDo('close') }] : [])],
  'menu-view': () => [...mineViews().filter((v) => v !== 'help').map((v) => ({ icon: GLYPHS[v], label: viewName(v), checked: v === app.view, run: () => go(v) })), null, { icon: 'sideleft', label: L('왼쪽 메뉴', 'Menu at the left'), checked: look.nav, run: ACTS['side-nav'] }, { icon: 'sideright', label: L('묻고 찾기', 'Ask and find'), key: 'Ctrl+K', checked: look.chat, run: ACTS.chat }],
  'menu-help': () => [{ icon: 'guide', label: L('사용 설명서', 'User’s guide'), run: () => go('help') }, { icon: 'learn', label: L('튜토리얼', 'Tutorial'), run: () => go('help', { page: 'tutorial' }) }, null, { icon: 'info', label: L('프로그램 정보', 'About this program'), run: about }],
  me: () => [mine(), out()],
  'bar-new': MAKE,
  'bar-lock': async () => {
    const guards = may('operator', 'zones') ? (await get('zones')).filter((z) => z.kind === 'guard') : [];
    const doors = may('operator', 'doors') ? [{ icon: 'lock', label: L('모든 문 잠그기', 'Lock every door'), run: () => lockAll(true) }, { icon: 'unlock', label: L('모든 문 잠금 풀기', 'Unlock every door'), run: () => lockAll(false) }] : [];
    const set = (z) => async () => { try { await post(`zones/${z.id}/guard`, { on: !z.state }); say(z.state ? L(`‘${z.name}’ 경비를 해제했습니다.`, `The guard on ${z.name} is off.`) : L(`‘${z.name}’ 경비를 시작했습니다.`, `${z.name} is guarded.`)); } catch (e) { say(problem(e), true); } };
    return [...doors, ...(doors.length && guards.length ? [null] : []), ...guards.map((z) => ({ icon: z.state ? 'unlock' : 'guard', label: `${z.name}: ${z.state ? L('경비 해제', 'End the guard') : L('경비 시작', 'Guard it')}`, run: set(z) }))];
  },
  'bar-door': () => S.live.doors.map((d) => ({ icon: 'dooropen', label: d.name, run: async () => { try { await post(`doors/${d.id}/open`); say(L(`‘${d.name}’에 열기 명령을 보냈습니다.`, `Told ${d.name} to open.`)); } catch (e) { say(problem(e), true); } } })),
  'bar-hold': () => { const held = S.live.doors.filter((d) => d.forced); return [{ icon: 'hold', label: L('강제 개방…', 'Keep doors open…'), run: () => holdWindow() }, ...(held.length ? [{ icon: 'release', label: L('강제 개방 모두 끝내기', 'End keeping doors open'), run: () => release().catch((e) => say(problem(e), true)) }, null, ...held.map((d) => ({ icon: 'release', label: L(`끝내기: ${d.name}`, `End: ${d.name}`), run: () => release([d.id]).catch((e) => say(problem(e), true)) }))] : []), ...(may('viewer', 'access') ? [null, { icon: 'clock', label: L('문 일정 (저절로 열고 잠그기)', 'Doors by the clock'), run: () => go('access', { tab: 'doors' }) }] : [])]; },
  // Pressed in its own view: there it is asked first, and seen what happens.
  'bar-fire': async () => (await get('zones')).filter((z) => z.kind === 'fire').flatMap((z) => (z.state ? [['off', 'check', L('끝내기', 'End')]] : [['fire', 'fire', L('경보 울리기', 'Raise the alarm')], ['drill', 'people', L('대피 훈련', 'Drill')]]).map(([a, g, t]) => ({ icon: g, label: `${z.name}: ${t}`, run: () => reach('zones', `[data-id="${z.id}"] [data-act=${a}]`) }))),
};
const NONE = { 'bar-lock': () => L('경비 구역이 없습니다.', 'There is no guarded area.'), 'bar-door': () => L('아직 문이 없습니다. 단말기를 먼저 연결하세요.', 'No doors yet: connect a terminal first.'), 'bar-fire': () => L('화재 경보가 없습니다. ‘구역’에서 만드세요.', 'There is no fire alarm. Make one under Zones.') };
async function openMenu(b) {
  try { const items = await MENUS[b.dataset.act](); if (items.length) showMenu(items, b); else say(NONE[b.dataset.act]()); } catch (e) { say(problem(e), true); }
}

const ACTS = {
  'bar-back': () => history.back(), 'bar-next': () => history.forward(),
  'bar-tap': () => { const d = S.live.devices.find((x) => x.simulated && x.approved && x.online); if (d) devices.tap(d).catch((e) => say(problem(e), true)); else say(L('연결된 가상 단말기가 없습니다. ‘단말기’에서 추가하세요.', 'No virtual terminal is connected. Add one under Terminals.')); },
  'bar-import': () => reach('people', '.head [data-act=import]'), 'bar-export': () => reach('people', '.head [data-act=export]'), 'bar-faces': () => reach('people', '.head [data-act=faces]'), 'bar-send': () => bulk.sendPeople().catch((e) => say(problem(e), true)),
  'bar-search': () => reach('devices', '.head [data-act=search]'), 'bar-audit': () => go('settings', { page: 'audit' }), 'bar-files': () => go('settings', { page: 'logfiles' }), themes: (b) => { const again = () => { if (app.view === 'settings') draw(); }; looks.themeMenu(b, look, (v) => { setLook(v); again(); }, (was) => looks.themeWindow(look, setLook, was).then(again)); },
  'side-nav': () => { setLook({ nav: !look.nav }); $('#app').classList.toggle('folded', !look.nav); $('[data-act=side-nav]').classList.toggle('on', look.nav); },
  'side-chat': () => ACTS.chat(),
  server: async () => { if (await chooseServer()) begin(); },
  zones: () => go('zones'), monitor: () => go('monitor'),
  home: () => (S.me ? go(mineViews()[0]) : null), again: draw, begin,
  about, settings: () => go('settings', { page: 'look' }),
  theme: () => setLook({ theme: randomThemeId(look.theme) }),
  language: () => { setLook({ language: lang() === 'ko' ? 'en' : 'ko' }); if (S.me) frame(); else begin(); },
  chat: () => { setLook({ chat: !look.chat }); $('#chat').hidden = !look.chat; for (const b of document.querySelectorAll('[data-act=chat], [data-act=side-chat]')) b.classList.toggle('on', look.chat); if (look.chat) $('#chat textarea').focus(); },
  account: async () => { if (await settings.account()) frame(); },
  later: () => { S.me.defaultPassword = false; remind(); },
  'win-min': () => windowDo('min'), 'win-max': () => windowDo('max'), 'win-close': () => windowDo('close'),
};
document.addEventListener('click', (e) => {
  const v = e.target.closest('#nav [data-view]'); if (v) { go(v.dataset.view); return; }
  const b = e.target.closest('[data-act]'); if (b && MENUS[b.dataset.act]) { closeMenu(); openMenu(b); return; }
  if (b && ACTS[b.dataset.act]) { closeMenu(); ACTS[b.dataset.act](b); }
});
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && S.me) { e.preventDefault(); if ($('#chat').hidden) ACTS.chat(); else $('#chat textarea').focus(); } });

/** The menu of the right button around the views: the way there, the panels, how it looks. */
function around(at) {
  const v = at.closest('#nav [data-view]')?.dataset.view; if (at.closest('#chat')) return chat.context(at); if (!S.me) return false;
  const b = at.closest('#bar .btn, #title .btn'); const own = b && !b.disabled && !b.closest('.window') ? [{ flag: b.querySelector('svg')?.outerHTML ?? icon('next'), label: b.getAttribute('aria-label'), run: () => b.click() }] : v ? [{ icon: GLYPHS[v], label: L(`열기: ${viewName(v)}`, `Open: ${viewName(v)}`), run: () => go(v) }] : [];
  return [...own, ...(own.length ? [null] : []), { icon: 'sideleft', label: L('왼쪽 메뉴 접기·펴기', 'Fold the menu at the left'), checked: look.nav, run: ACTS['side-nav'] }, { icon: 'sideright', label: L('묻고 찾기 여닫기', 'Ask and find, open or closed'), checked: look.chat, run: ACTS.chat }, { icon: 'globe', label: L('English', '한국어'), run: ACTS.language }, ...(mineViews().includes('settings') && v !== 'settings' ? [{ icon: 'palette', label: L('화면 설정', 'Appearance'), run: ACTS.settings }] : []), { icon: 'info', label: L('프로그램 정보', 'About this program'), run: about }];
}
context.start({ view: () => $('#view'), context: (at) => VIEWS[app.view].context?.(at), frame: around, again: () => (app.view === 'plans' && $('.laying') ? null : draw) });

setLook({});
await startDesktop(app);
await begin();
app.ready = true;
