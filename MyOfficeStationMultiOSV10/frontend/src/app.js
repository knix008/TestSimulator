// The page: signing in, the frame around the views, the way between them.
import { scene } from './scene.js';
import { L, lang, setLanguage, problem, roleName, eventName } from './i18n.js';
import { icon } from './icons.js';
import { switchFlag } from './flags.js';
import { applyTheme, resolveTheme, randomThemeId } from './themes.js';
import { $, button, closeMenu, esc, say, showMenu } from './ui.js';
import { S, api, desktop, follow, forget, get, onSignedOut, post, remember, signedIn } from './api.js';
import { chooseServer, start as startDesktop, windowButtons, windowDo } from './desktop.js';
import * as monitor from './monitor.js';
import * as people from './people.js';
import * as access from './access.js';
import * as devices from './devices.js';
import * as cameras from './cameras.js';
import * as events from './events.js';
import * as zones from './zones.js';
import * as visitors from './visitors.js';
import * as attendance from './attendance.js';
import * as settings from './settings.js';
import * as help from './help.js';
import * as chat from './chat.js';

const VIEWS = { monitor, people, visitors, access, zones, devices, cameras, events, attendance, settings, help };
export const viewName = (v) => ({ monitor: L('모니터', 'Monitor'), people: L('사용자', 'People'), visitors: L('방문자', 'Visitors'), zones: L('구역', 'Zones'), attendance: L('근태', 'Working time'), access: L('출입 권한', 'Access'), devices: L('단말기', 'Terminals'), cameras: L('카메라', 'Cameras'), events: L('기록', 'Events'), settings: L('설정', 'Settings'), help: L('도움말', 'Help') }[v]);
const GLYPHS = { monitor: 'monitor', people: 'people', visitors: 'visitor', zones: 'zones', attendance: 'calendar', access: 'key', devices: 'terminal', cameras: 'camera', events: 'events', settings: 'gear', help: 'guide' };
const KEY = 'myofficestation.look';
const look = { language: navigator.language.startsWith('ko') ? 'ko' : 'en', theme: 'system', chat: false, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
const app = { view: 'monitor', filters: {}, look, ready: false, go, setLook, viewName };
window.__app = app;

function setLook(v) {
  Object.assign(look, v);
  localStorage.setItem(KEY, JSON.stringify(look));
  setLanguage(look.language);
  applyTheme(resolveTheme(look.theme, matchMedia('(prefers-color-scheme: dark)').matches));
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
  app.view = VIEWS[view] ? view : 'monitor';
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
  at.innerHTML = `${fire ? `<button type="button" class="${fire.state === 'fire' ? 'blaze' : ''}" data-act="zones">${icon('fire')}${fire.state === 'fire' ? L('화재 경보', 'Fire alarm') : L('대피 훈련', 'Drill')}: ${esc(fire.name)}</button>` : ''}<span class="${S.online ? 'good' : 'bad'}">${icon('link')}${S.online ? L('서버 연결됨', 'Connected') : L('서버에 연결할 수 없음', 'Server not reachable')}</span><span>${icon('terminal')}${L('단말기', 'Terminals')} ${on}/${all}</span><span title="${esc(d.note || d.active)}">${icon('database')}${esc(d.active.split(':')[0])} · ${base}</span><i class="grow"></i><span>${icon('person')}${esc(S.me?.name)} · ${roleName(S.me?.role)}</span>`;
}
function heard(fresh) {
  if (!$('#view')) return;
  status();
  for (const e of fresh) if (e.class === 'alarm') say(`${e.door || e.device || e.name}: ${eventName(e.event)}`, true);
  VIEWS[app.view].live?.(fresh);
}

const top = () => `<div id="title" data-tauri-drag-region><button type="button" class="logo" data-act="home" title="${L('모니터로', 'To the monitor')}"><img src="./assets/icon.svg" alt=""><b>MyOfficeStation</b></button><i class="grow" data-tauri-drag-region></i>${button('theme', 'palette', L('테마 바꾸기', 'Another theme'), { text: false, cls: 'bare' })}<button type="button" class="btn bare" data-act="language" title="${L('English', '한국어')}" aria-label="${L('English', '한국어')}">${switchFlag(lang())}</button>`;

function frame() {
  $('#app').className = 'main';
  $('#app').innerHTML = `${top()}${button('chat', 'ai', L('AI에게 묻기', 'Ask AI'), { on: look.chat })}${button('me', 'person', S.me.name, { cls: 'bare' })}${windowButtons()}</div>
    <nav id="nav" aria-label="${L('화면', 'Views')}">${Object.keys(VIEWS).map((v) => `<button type="button" data-view="${v}" title="${viewName(v)}">${icon(GLYPHS[v])}<span>${viewName(v)}</span></button>`).join('')}</nav>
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
  $('#app').innerHTML = `${top()}${windowButtons()}</div>${scene()}<form id="enter"><img src="./assets/icon.svg" alt=""><h1>MyOfficeStation</h1><p>${L('출입 관리에 로그인하세요.', 'Sign in to access control.')}</p>${fresh ? `<p class="first">${icon('key')}<span>${L('처음에는 이름 <b>admin</b>, 비밀번호 <b>admin</b>입니다.', 'At first: name <b>admin</b>, password <b>admin</b>.')}</span></p>` : ''}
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
    if (signedIn()) { try { S.me = await get('me'); frame(); follow(heard); return; } catch (e) { if (e.message !== 'sign-in') throw e; } }
    door((await api('GET', 'state')).defaultLogin);
  } catch (e) {
    $('#app').className = 'enter';
    $('#app').innerHTML = `${top()}${windowButtons()}</div><div class="empty">${icon('link')}<p>${esc(problem(e))}</p><div class="pair">${button('begin', 'sync', L('다시 연결', 'Try again'))}${desktop ? button('server', 'link', L('서버 고르기', 'Choose the server')) : ''}</div></div>`;
  }
}
onSignedOut(() => { if (app.ready) begin(); });

const ACTS = {
  server: async () => { if (await chooseServer()) begin(); },
  zones: () => go('zones'),
  home: () => (S.me ? go('monitor') : null), again: draw, begin,
  theme: () => setLook({ theme: randomThemeId(look.theme) }),
  language: () => { setLook({ language: lang() === 'ko' ? 'en' : 'ko' }); if (S.me) frame(); else begin(); },
  chat: () => { setLook({ chat: !look.chat }); $('#chat').hidden = !look.chat; $('[data-act=chat]').classList.toggle('on', look.chat); if (look.chat) $('#chat textarea').focus(); },
  account: async () => { if (await settings.account()) frame(); },
  later: () => { S.me.defaultPassword = false; remind(); },
  me: (b) => showMenu([{ icon: 'key', label: L('내 계정 바꾸기', 'Change my account'), run: ACTS.account }, { icon: 'leave', label: L('로그아웃', 'Sign out'), run: async () => { await post('logout').catch(() => {}); forget(); begin(); } }], b),
  'win-min': () => windowDo('min'), 'win-max': () => windowDo('max'), 'win-close': () => windowDo('close'),
};
document.addEventListener('click', (e) => {
  const v = e.target.closest('#nav [data-view]'); if (v) { go(v.dataset.view); return; }
  const b = e.target.closest('[data-act]'); if (b && ACTS[b.dataset.act]) { closeMenu(); ACTS[b.dataset.act](b); }
});
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && S.me) { e.preventDefault(); if ($('#chat').hidden) ACTS.chat(); else $('#chat textarea').focus(); } });

setLook({});
await startDesktop(app);
await begin();
app.ready = true;
