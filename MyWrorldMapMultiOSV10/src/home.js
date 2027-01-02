// The start page: a board of cards over the turning earth. What to begin with, what was done lately,
// a place to look for, the forty places, and the earth behind it all.
import { L, lang, nameOf } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, say } from './ui.js';
import { board } from './board.js';
import { GROUPS, PLACES, STARTS } from './places.js';
import { sunAt } from './globe.js';
import * as keepsake from './keepsake.js';
import * as desk from './desktop.js';
import * as files from './files.js';
import * as earth from './earth.js';

const WISHES = () => L(['설악산', '독도', '브라질'], ['Mont Blanc', 'Iceland', 'Table Mountain']);
const TIPS = () => [
  ['globe', L('지구본에서 나라를 누르면 경계가 밝아지고 수도와 인구가 오른쪽에 나옵니다.', 'Click a country on the globe: its border lights up and its facts appear on the right.')],
  ['newarea', L('R 을 누르고 지도에서 끌면 그곳이 바로 3D가 됩니다.', 'Press R and drag on the map: that part becomes 3D.')],
  ['moon', L('‘낮과 밤’을 켜면 지금 밤인 곳이 어두워집니다.', 'Turn on Day and night to see where it is night.')],
  ['cube', L('3D에서는 왼쪽 단추로 돌리고, 오른쪽 단추로 옮기고, 휠로 확대합니다.', 'In 3D the left button turns, the right one moves and the wheel zooms.')],
  ['sun', L('스페이스 키를 누르면 하루가 흘러가고 그림자가 움직입니다.', 'Press the space bar: the day goes by and the shadows move.')],
  ['hours', L('‘햇빛 시간 지도’는 그날 해가 몇 시간 드는지 땅에 칠합니다.', 'The map of sun hours paints how long the sun shines on the land that day.')],
  ['flood', L('3D에서 오른쪽 단추를 누르고 ‘물을 이 높이로’를 고르면 물이 차오릅니다.', 'Right-click in 3D and choose Water up to here to flood the land.')],
  ['route', L('GPX 파일을 창에 끌어다 놓으면 걸은 길이 산 위에 그려집니다.', 'Drop a GPX file on the window to see your walk on the mountain.')],
  ['search', L('장소 찾기에는 이름도, 37.56, 126.98 같은 좌표도 됩니다.', 'Find a place takes names and coordinates such as 45.98, 7.66.')],
  ['print3d', L('파일 메뉴에서 3D 프린트용 STL 을 만들 수 있습니다.', 'The File menu writes an STL for 3D printing.')],
];
/** Cards that can be left out: setting, icon, words. */
export const CARDS = [
  ['homeQuick', 'spot', '바로 가기', 'Shortcuts'], ['homeRecent', 'recent', '최근 항목', 'Recent'], ['homeMake', 'file', '이렇게 시작하기', 'Begin with'],
  ['homePlace', 'search', '장소 찾기', 'Find a place'], ['homePlaces', 'globe', '준비된 위치', 'Ready places'], ['homeSite', 'moon', '도는 지구 배경', 'Turning earth'],
];

const GRIP = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M14 2v2h-2V2zM14 7v2h-2V7zM14 12v2h-2v-2zM9 7v2H7V7zM9 12v2H7v-2zM4 12v2H2v-2z"/></svg>';
const MOVE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16M4 9.8h16M4 14.2h16M4 18.5h16"/></svg>';
const card = (id, span, g, title, body, extra = '') => `<section class="card" data-card="${id}" data-span="${span}"><div class="inner"><h2><button type="button" class="grip-move" data-move title="${L('끌어서 옮기기', 'Drag to move')}" aria-label="${L('카드 옮기기', 'Move the card')}">${MOVE}</button>${icon(g)}<span>${title}</span>${extra}</h2>${body}</div><span class="grip-size" data-size title="${L('끌어서 크기 바꾸기, 두 번 누르면 내용에 맞춤', 'Drag to resize, double-click to fit')}">${GRIP}</span></section>`;
const tile = (act, g, title, words, off = false) => `<button type="button" class="tile" data-act="${act}" title="${esc(`${title} · ${words}`)}" ${off ? 'disabled' : ''}>${icon(g)}<b>${esc(title)}</b><small>${esc(words)}</small></button>`;
const day = (t) => new Date(t).toLocaleDateString(lang() === 'ko' ? 'ko-KR' : 'en-GB');
const busy = (app) => app.busy();

function quick(app) {
  const w = app.final;
  const back = busy(app);
  return `<div class="tiles">${[
    back ? tile('goback', 'back', L('작업으로 돌아가기', 'Back to work'), app.doc.name || L('이름 없음', 'Untitled'))
      : tile('continue', 'back', L('이어서 하기', 'Go on with it'), w ? w.name || L('이름 없음', 'Untitled') : L('마지막 작업이 없습니다', 'No last work yet'), !w),
    tile('open', 'open', L('파일 열기', 'Open a file'), L('myworld, gpx, kml, tif', 'myworld, gpx, kml, tif')),
    tile('import-ways', 'route', L('경로 열기', 'Open a track'), L('걸은 길을 산 위에', 'Your walk in 3D')),
    tile('import-heights', 'terrain', L('고도 파일 열기', 'Open heights'), L('GeoTIFF, HGT, ASC', 'GeoTIFF, HGT, ASC')),
    tile('settings', 'gear', L('설정', 'Settings'), L('모양, 지도, 단축키', 'Looks, maps, keys')),
    tile('settings-service', 'key', L('지도 서비스', 'Map services'), L('키와 내 지도', 'Keys and own maps')),
    tile('settings-home', 'home', L('시작 화면 설정', 'Start page settings'), L('카드와 도는 지구', 'Cards and the earth')),
    tile('sources', 'layers', L('지도 출처', 'Map sources'), L(`${app.sources.length}가지 자료`, `${app.sources.length} sources`)),
    tile('keys', 'shortcuts', L('단축키', 'Shortcuts'), L('F1 로도 봅니다', 'F1 shows them too')),
    tile('language', 'webaddress', L('English', '한국어'), L('화면 언어 바꾸기', 'Change the language')),
    tile('favourites', 'kept', L('즐겨찾기', 'Favourites'), L(`담아 둔 곳 ${app.s.favourites.length}개`, `${app.s.favourites.length} kept places`)),
    desk.desktop ? tile('win-close', 'winclose', L('끝내기', 'Quit'), L('프로그램을 닫습니다', 'Close the program')) : tile('about', 'info', L('프로그램 정보', 'About'), L('버전과 만든이', 'Version and author')),
  ].join('')}</div>`;
}
const make = () => `<div class="tiles">${STARTS.map(([id, g, ko, en, k, e]) => tile(`begin-${id}`, g, L(ko, en), L(k, e))).join('')}</div>`;
function wish() {
  return `<label class="finder big">${icon('search')}<input type="search" data-home-wish placeholder="${L('나라, 도시, 산, 주소, 좌표', 'Country, city, mountain, address')}" aria-label="${L('장소 찾기', 'Find a place')}" spellcheck="false"></label><div class="wishes" data-wishes>${WISHES().map((w) => `<button type="button" data-home-say title="${esc(w)}">${icon('spot')}<span>${esc(w)}</span></button>`).join('')}</div><div class="foot"><small>${icon('globe')}<span>${L('세계 어디든 찾습니다', 'Anywhere on earth')}</span></small>${button('seek', 'search', L('찾기', 'Find'), { cls: 'primary' })}</div>`;
}
function ready(app) {
  const chip = (id, g, words, n) => `<button type="button" class="chip ${app.kindShown === id ? 'on' : ''}" data-home-kind="${id}" aria-pressed="${app.kindShown === id}">${icon(g)}<span>${words}</span><small>${n}</small></button>`;
  return `<div class="filters">${chip('', 'globe', L('전체', 'All'), PLACES.length)}${GROUPS.map(([id, g, ko, en, l]) => chip(id, g, L(ko, en), l.length)).join('')}<label class="finder">${icon('search')}<input type="search" data-home-find placeholder="${L('위치 찾기', 'Find a place')}" aria-label="${L('위치 찾기', 'Find a place')}" spellcheck="false"></label></div>${GROUPS.map(([id, g, ko, en, l]) => `<div class="kind" data-kind="${id}"><h3>${icon(g)}<span>${L(ko, en)}</span><small>${l.length}</small></h3><div class="samples">${l.map((s) => `<button type="button" class="sample" data-visit="${s.id}" title="${esc(nameOf(s))}"><span class="shots"><img src="./assets/places/${s.id}.webp" alt="" loading="lazy" width="560" height="315"></span><b>${esc(nameOf(s))}</b><small>${esc(L(s.k, s.e))}</small></button>`).join('')}</div></div>`).join('')}<p class="none" hidden>${L('맞는 위치가 없습니다.', 'No place fits.')}</p>`;
}

/** The ten looks of the turning earth: id, names, the map it wears, its light where that is part of it. Their pictures
 *  are in assets/backdrops (cargo xtask pictures). */
export const SITES = [
  ['blue', '푸른 지구', 'Blue marble', 'bluemarble'], ['satellite', '위성 사진', 'Satellite', 'esri-imagery'], ['clear', '구름 없는 지구', 'Cloudless', 's2'], ['nations', '나라별 색', 'Countries', 'atlas'], ['plain', '연한 지도', 'Pale map', 'atlas-plain'],
  ['dark', '어두운 지도', 'Dark map', 'atlas-dark'], ['relief', '지형도', 'Relief', 'esri-topo'], ['street', '거리 지도', 'Streets', 'esri-street'], ['dusk', '해 질 녘', 'Dusk', 'bluemarble', 'side'], ['night', '밤의 지구', 'Night', 'esri-dark', 'side'],
];
/** Its light and where it is seen from: id, icon, names. */
export const LIGHTS = [['kind', 'palette', '배경 따라', 'As its look'], ['all', 'sun', '모두 밝게', 'All lit'], ['now', 'clock', '지금 시각', 'As now'], ['side', 'sunset', '옆에서', 'From the side']];
export const SEATS = [['far', 'globe', '지구 전체', 'All of it'], ['near', 'search', '가까이', 'Near'], ['edge', 'horizon', '지평선', 'Its edge'], ['pole', 'north', '북극 위', 'The pole']];
const SEAT = { far: [2.05, 18, [0, -0.06]], near: [0.95, 24, [0, 0]], edge: [0.55, 12, [0, -0.95]], pole: [1.7, 66, [0, 0]] };
function behind(app) {
  const { s } = app;
  const seg = (key, list, now = s[key]) => `<span class="seg" style="--n:${list.length}">${list.map(([id, g, ko, en]) => `<button type="button" class="btn ${now === id ? 'on' : ''}" data-home-set="${key}" data-to="${id}" aria-pressed="${now === id}">${icon(g)}<span>${L(ko, en)}</span></button>`).join('')}</span>`;
  const line = (g, ko, en, body) => `<div class="row1">${icon(g)}<span>${L(ko, en)}</span>${body}</div>`;
  const num = (g, key, a, b, step, unit, ko, en) => line(g, ko, en, `<input type="number" data-home-number="${key}" min="${a}" max="${b}" step="${step}" value="${s[key]}" data-slide data-unit="${unit}" aria-label="${L(ko, en)}">`);
  const yes = (g, key, ko, en) => line(g, ko, en, `<input type="checkbox" class="switch" data-home-check="${key}" ${s[key] ? 'checked' : ''} aria-label="${L(ko, en)}">`);
  const at = app.siteNow ?? s.siteKind;
  const kinds = `<span class="places">${SITES.map(([id, ko, en]) => `<button type="button" class="place ${at === id ? 'on' : ''}" data-home-set="siteKind" data-to="${id}" aria-pressed="${at === id}" title="${L(ko, en)}"><img src="./assets/backdrops/${id}.webp" alt="" width="240" height="135" loading="lazy"><span>${L(ko, en)}</span></button>`).join('')}</span>`;
  return `<div class="behind">${line('globe', '배경 종류', 'Background', kinds)}${line('camera', '다른 장면', 'Another scene', `<span class="seg" style="--n:1">${button('scene', 'reset', L('아무 배경으로 바꾸기', 'Show any other background'))}</span>`)}
    ${yes('play', 'moving', '배경 보이기', 'Show it')}${yes('swap', 'siteRandom', '시작할 때 랜덤', 'Random at start')}${yes('sync', 'siteAuto', '자동 변경', 'Change by itself')}
    ${num('wave', 'siteRate', 0, 100, 5, '%', '움직이는 속도', 'Speed')}${num('shade', 'siteClear', 0, 100, 5, '%', '배경 투명도', 'Transparency')}${num('clock', 'siteEvery', 5, 600, 5, L('초', 's'), '변경 주기', 'Change every')}
    ${line('sun', '빛', 'Light', seg('siteLight', LIGHTS))}${line('eye', '보는 곳', 'Seen from', seg('siteView', SEATS))}</div>`;
}

const row = (act, off, g, b, words, when, tip) => `<div class="was"><button type="button" data-act="${act}" title="${esc(tip)}">${icon(g)}<b>${esc(b)}</b><small>${esc(words)}</small><small>${when}</small></button><button type="button" class="btn bare" data-act="${off}" title="${L('목록에서 빼기', 'Take off the list')}" aria-label="${L('목록에서 빼기', 'Take off the list')}">${icon('close')}</button></div>`;
const nothing = (t) => `<p class="empty">${icon('info')}<span>${t}</span></p>`;
/** The latest files; a browser keeps the maps themselves. */
export const lately = async (app) => (app.recents = (desk.desktop ? (await desk.invoke('recent_files')).map((f) => ({ ...f, time: f.time * 1000 })) : await keepsake.recents()).slice(0, app.s.recents));
/** The latest files and their folders on their card. */
export async function recent(app) {
  if (earth.shown(app)) { await lately(app); earth.dock(app); return; }
  const at = () => (app.view === 'start' ? $('[data-lately]') : null);
  if (!at()) return;
  const list = await lately(app);
  if (!at()) return;
  const folders = app.folders = desk.desktop ? [...new Set(list.map((f) => f.folder).filter(Boolean))].slice(0, 4) : [];
  at().innerHTML = `<h3>${icon('recent')}<span>${L('최근 파일', 'Recent files')}</span></h3><div id="recent">${list.map((f, i) => row(`recent-${i}`, `unrecent-${i}`, 'file', f.name, f.folder ?? '', day(f.time), f.path ?? f.name)).join('') || nothing(L('최근에 연 파일이 없습니다.', 'No file was opened lately.'))}</div>${desk.desktop ? `<h3>${icon('open')}<span>${L('최근 폴더', 'Recent folders')}</span></h3>${folders.map((f, i) => `<div class="was"><button type="button" data-act="folder-${i}" title="${esc(f)}">${icon('open')}<b>${esc(desk.base(f) || f)}</b><small>${esc(f)}</small></button></div>`).join('') || nothing(L('최근에 쓴 폴더가 없습니다.', 'No folder was used lately.'))}` : ''}`;
}

let cards = null;
export function draw(app) {
  const s = app.s;
  const host = $('#start');
  const was = host.scrollTop;
  app.kindShown ??= '';
  app.tip ??= Math.floor(Math.random() * TIPS().length);
  const [tg, tip] = TIPS()[app.tip % TIPS().length];
  const hero = `<section class="card hero" data-card="hero" data-span="3"><div class="inner"><button type="button" class="grip-move" data-move title="${L('끌어서 옮기기', 'Drag to move')}" aria-label="${L('카드 옮기기', 'Move the card')}">${MOVE}</button><img src="./assets/icon.svg" alt=""><div class="who"><h1>MyWorldMap <small>v${app.version}</small></h1><p>${L('지구본을 돌려 세계를 보고, 고른 곳은 3D로.', 'Turn the globe, see the world, and any part of it in 3D.')}</p></div><div class="row">${button('new', 'file', L('새 지도', 'New map'), { cls: 'primary' })}${button('tutorial', 'learn', L('튜토리얼 시작', 'Start the tutorial'))}${button('guide', 'guide', L('사용 설명서', 'User’s guide'))}${button('lessons', 'lesson', L('튜토리얼 문서', 'Tutorial document'))}</div></div></section>`;
  const parts = {
    homeQuick: () => card('quick', 2, 'spot', L('바로 가기', 'Shortcuts'), quick(app)),
    homeRecent: () => card('recent', 1, 'recent', L('최근 항목', 'Recent'), '<div class="lately" data-lately></div>'),
    homeMake: () => card('make', 2, 'file', L('이렇게 시작하기', 'Begin with'), make(), `<small>${STARTS.length}</small>`),
    homePlace: () => card('place', 1, 'search', L('장소 찾기', 'Find a place'), wish()),
    homePlaces: () => card('places', 3, 'globe', L('준비된 위치', 'Ready places'), ready(app), `<small>${PLACES.length}</small>`),
    homeSite: () => card('site', 3, 'moon', L('도는 지구 배경', 'Turning earth'), behind(app)),
  };
  const lost = app.lost;
  const left = lost ? `<section class="notice1 lost">${icon('autosave')}<span><b>${L('저장하지 않은 작업이 남아 있습니다', 'There is work that was not saved')}</b> ${esc(lost.name || L('이름 없음', 'Untitled'))} · ${new Date(lost.time).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-GB')}</span>${button('recover', 'recent', L('이어서 하기', 'Go on with it'), { cls: 'primary' })}${button('forget', 'trash', L('버리기', 'Throw it away'))}</section>` : '';
  const ways = `<span class="segment">${[['earth', 'globe', L('지구본', 'Globe')], ['cards', 'grid', L('카드', 'Cards')]].map(([id, g, t]) => button(`homeview-${id}`, g, t, { on: s.homeView === id })).join('')}</span>`;
  host.classList.toggle('earth', s.homeView === 'earth'); host.hidden = false;
  if (s.homeView === 'earth') { cards?.stop(); cards = null; earth.draw(app, host, left, ways); return; }
  host.innerHTML = `<div class="top">${ways}<label class="btn check"><input type="checkbox" data-home-start ${s.start === 'home' ? 'checked' : ''}><span>${L('시작할 때 이 화면 보기', 'Show this page at the start')}</span></label><span class="grow"></span>${button('settings-home', 'gear', L('시작 화면 설정', 'Start page settings'))}${button('tidy', 'grid', L('자동 정렬', 'Tidy the cards'))}</div>
    ${left}
    ${!s.homeTips ? '' : s.tutorialDone ? `<section class="notice1">${icon(tg)}<span>${esc(tip)}</span>${button('nexttip', 'swap', L('다음 팁', 'Next tip'))}</section>` : `<section class="notice1">${icon('learn')}<span>${L('처음이세요? 지구본을 돌려 산 하나를 3D로 보기까지 열 단계로 배웁니다. 막히면 프로그램이 대신 해 줍니다.', 'New here? Ten steps, from turning the globe to a mountain in 3D. If you get stuck the program does the step for you.')}</span>${button('tutorial', 'play', L('시작하기', 'Begin'))}</section>`}
    <div class="cards">${hero}${CARDS.filter(([k]) => s[k]).map(([k]) => parts[k]()).join('')}</div>
    <footer class="made"><span>MyWorldMap V${app.version}</span><span class="grow"></span><span data-made>${esc(app.backdrop?.source?.by ?? '')}</span><span>SHKWON(knix008@naver.com)</span></footer>`;
  cards?.stop();
  // Hidden pages have no sizes: the cards are measured once the page is on show.
  host.hidden = false;
  cards = board($('.cards', host), s.homeBoard, (v) => app.keep({ homeBoard: v }));
  if (app.kindShown) sift(app);
  host.scrollTop = was;
  recent(app);
}

/** Shows the places of one part of the world, or those whose names hold what was typed. */
function sift(app) {
  const words = $('[data-home-find]').value.trim().toLowerCase();
  let n = 0;
  for (const k of document.querySelectorAll('#start .kind')) {
    let some = 0;
    for (const b of k.querySelectorAll('.sample')) { const s = PLACES.find((x) => x.id === b.dataset.visit); b.hidden = Boolean(words) && !`${s.ko} ${s.en} ${s.k} ${s.e}`.toLowerCase().includes(words); some += !b.hidden; }
    k.hidden = !some || Boolean(app.kindShown && k.dataset.kind !== app.kindShown);
    k.classList.toggle('few', Boolean(words));
    if (!k.hidden) n += some;
  }
  for (const c of document.querySelectorAll('[data-home-kind]')) { const on = c.dataset.homeKind === app.kindShown; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); }
  $('#start .none').hidden = n > 0;
}

let turning = 0;
const others = (list, now) => { const l = list.map((x) => x[0]).filter((x) => x !== now); return l[Math.floor(Math.random() * l.length)]; };
/** Shows one of the backgrounds and marks its button. */
function showKind(app, kind) {
  app.siteNow = kind;
  if (app.backdrop) { app.backdrop.setSource(app.source(SITES.find((x) => x[0] === kind)[3])); tune(app, app.s); const by = $('[data-made]'); if (by) by.textContent = app.backdrop.source.by ?? ''; }
  for (const b of document.querySelectorAll('[data-home-set=siteKind]')) { const on = b.dataset.to === kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
}
/** Speed, transparency, seat and light as `s` has them: also while a bar is still being dragged. Half
 *  the speed is the usual one, and each step changes it enough to be seen. */
export function tune(app, s) {
  const b = app.backdrop; if (!b) return; if (s.homeView === 'earth') { earth.dress(app); return; }
  if (earth.strip(app)) { showKind(app, app.siteNow ?? s.siteKind); return; }
  const [far, lat, move] = SEAT[s.siteView]; const light = s.siteLight === 'kind' ? SITES.find((x) => x[0] === (app.siteNow ?? s.siteKind))[4] ?? 'all' : s.siteLight;
  Object.assign(b.camera, { far, lat }); b.move = move;
  Object.assign(b.looks, { sunlit: light !== 'all', side: light === 'side', borders: false }); if (light === 'now') b.sun = sunAt(Date.now());
  b.canvas.style.opacity = 1 - s.siteClear / 100;
  b.spin(app.view === 'start' ? (s.siteRate / 50) ** 2 * 3 : 0); b.draw();
}
/** The background as the settings have it. Which one: a random one at the start if so wished, then what
 *  was chosen last; with `siteAuto` another one takes its place every so many seconds. */
export function dressSite(app) {
  const { s } = app;
  if (!app.backdrop) return;
  clearInterval(turning);
  if (s.homeView === 'earth') { earth.dress(app); return; }
  if (app.siteAsked !== s.siteKind) { const first = app.siteAsked === undefined; app.siteAsked = s.siteKind; showKind(app, first && s.siteRandom ? SITES[Math.floor(Math.random() * SITES.length)][0] : s.siteKind); } else tune(app, s);
  const by = $('[data-made]'); if (by) by.textContent = app.backdrop.source?.by ?? '';
  clearInterval(turning);
  if (s.siteAuto && s.moving) turning = setInterval(() => { if (app.view === 'start' && !document.hidden) showKind(app, others(SITES, app.siteNow)); }, s.siteEvery * 1000);
}

export function wire(app) {
  earth.wire(app);
  const root = $('#app');
  const again = (cardId, html) => { const e = $(`[data-card=${cardId}] .behind`); if (e) e.outerHTML = html; };
  root.addEventListener('click', (e) => {
    const d = e.target.closest('[data-home-kind], [data-home-say], [data-home-set]')?.dataset;
    if (!d) return;
    if ('homeKind' in d) { app.kindShown = d.homeKind; sift(app); }
    else if ('homeSay' in d) { $('[data-home-wish]').value = e.target.closest('button').title; app.run('seek'); }
    else { app.keep({ [d.homeSet]: d.to }); if (d.homeSet === 'siteKind') { app.siteAsked = d.to; showKind(app, d.to); } dressSite(app); again('site', behind(app)); }
  });
  root.addEventListener('input', (e) => { const d = e.target.dataset; if ('homeFind' in d) sift(app); else if (d.homeNumber) tune(app, { ...app.s, [d.homeNumber]: Number(e.target.value) || 0 }); });
  root.addEventListener('change', (e) => {
    const t = e.target;
    const d = t.dataset;
    if ('homeStart' in d) app.keep({ start: t.checked ? 'home' : 'last' });
    else if (d.homeCheck) { app.keep({ [d.homeCheck]: t.checked }); app.showSite(); dressSite(app); }
    else if (d.homeNumber) { const v = Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || Number(t.min))); t.value = v; app.keep({ [d.homeNumber]: v }); dressSite(app); }
  });
  root.addEventListener('keydown', (e) => { if ('homeWish' in e.target.dataset && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); app.run('seek'); } });
}

/** The commands of this page. */
export const COMMANDS = {
  homeview(app, way) { if (app.s.homeView === way) return; app.keep({ homeView: way }); app.home(); dressSite(app); },
  earth: earth.run,
  recent(app, i) {
    const f = app.recents[i];
    if (desk.desktop) desk.openPath(app, f.path); else app.leave().then((ok) => { if (ok) app.openText(f.text); });
  },
  async unrecent(app, i) { const f = app.recents[i]; await (desk.desktop ? desk.invoke('remember_file', { path: f.path, keep: false }) : keepsake.unremember(f.name)); recent(app); },
  async folder(app, i) { const p = await desk.pick(app.folders[i]).catch((e) => app.fail(e)); if (p) desk.openPath(app, p); },
  async continue(app) { if (app.final && await app.leave()) app.recover(app.final); },
  tidy() { cards?.arrange(); say(L('카드를 처음 자리로 돌렸습니다.', 'The cards are back in their places.')); },
  goback(app) { app.show(app.doc.picked ? 'split' : 'globe'); },
  async favourites(app) { if (!app.busy()) { if (!(await app.leave())) return; await app.opened(app.fresh()); } else COMMANDS.goback(app); app.left = 'places'; if (!app.s.left) app.run('panel-left'); else app.leftPanel(); },
  nexttip(app) { app.tip++; draw(app); },
  async seek(app) {
    const w = $('[data-home-wish]').value.trim(); const box = $('[data-wishes]');
    if (!w) { $('[data-home-wish]').focus(); return; }
    box.innerHTML = `<p class="empty">${L('찾는 중…', 'Looking…')}</p>`;
    await app.search(w);
    const l = (app.found ?? []).slice(0, 3); const at = $('[data-wishes]'); if (!at) return;
    at.innerHTML = l.map((f, i) => `<button type="button" data-act="found-${i}" title="${esc(`${f.name}, ${f.more}`)}">${icon('mark')}<span>${esc(f.name)}${f.more ? `, ${esc(f.more)}` : ''}</span></button>`).join('') || `<p class="empty">${L('찾지 못했습니다. 다른 이름으로 해 보세요.', 'Nothing was found. Try another name.')}</p>`;
  },
  scene(app) {
    app.keep({ siteLight: others(LIGHTS, app.s.siteLight), siteView: others(SEATS, app.s.siteView) });
    dressSite(app);
    $('[data-card=site] .behind').outerHTML = behind(app);
  },
  /** One of the ways to begin. */
  async begin(app, id) {
    const [, , , , , , place, o] = STARTS.find((t) => t[0] === id);
    if (o?.act) { files.ask1(app, o.act.slice(7)); return; }
    if (place) { app.visit(place, o); return; }
    if (!(await app.leave())) return;
    await app.opened(app.fresh(id === 'world' ? { map: 'atlas' } : {}), { view: id === 'globe' ? 'globe' : 'map' });
    if (id === 'pick') app.setTool('area-new');
  },
};
