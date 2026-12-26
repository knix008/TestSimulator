// The start page: a board of cards over the building site. What to begin with, what was done lately,
// ready-made buildings, a wish for the AI, the lessons, the examples, and the site behind it all.
import { ask } from './engine.js';
import { L, lang, nameOf, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, showMenu, say } from './ui.js';
import { ready } from './settings.js';
import { board } from './board.js';
import * as keepsake from './keepsake.js';
import * as desk from './desktop.js';

const wing = (use, x, y, w, d, floors, facade, roof, wall, more = {}) => ({ use, x, y, w, d, floors, facade, roof, wall, ...more });
const under = (x, y, w, d, floors = 1) => wing('parking', x, y, w, d, floors, 'blank', 'none', 'white', { from: -floors });
/** Buildings to begin with: id, icon, names, what they are, storey height, wings. */
const TEMPLATES = [
  ['blank', 'file', '빈 건물', 'Empty building', '아무것도 없는 땅', 'Nothing on the ground yet'],
  ['house', 'home', '단독주택', 'Detached house', '2층 · 모임지붕', '2 storeys · hip roof', 3200, [wing('house', 0, 0, 15000, 10000, 2, 'window', 'hip', 'brick')]],
  ['villa', 'site', '중정 주택', 'Courtyard house', 'ㄱ자 · 목조 · 통창', 'L-shaped · timber · tall windows', 3300, [wing('house', 0, 0, 16000, 9000, 2, 'tall', 'gable', 'wood'), wing('house', 16800, -7000, 9000, 16000, 1, 'tall', 'green', 'wood')]],
  ['flats', 'storeys', '공동주택', 'Apartments', '12층 · 지하 주차장', '12 storeys · car park below', 3000, [wing('apartment', 0, 0, 40000, 15000, 12, 'window', 'flat', 'white'), under(0, 0, 40000, 15000)]],
  ['office', 'curtain', '사옥', 'Office', '7층 · 유리 커튼월', '7 storeys · glass front', 4000, [wing('office', 0, 0, 36000, 18000, 7, 'glass', 'green', 'white'), under(0, 0, 36000, 18000, 2)]],
  ['school', 'learn', '학교', 'School', '3층 교실동과 체육관', '3 storeys of classrooms, a gym', 3900, [wing('school', 0, 0, 56000, 17000, 3, 'window', 'flat', 'brick'), wing('gym', 56800, 0, 24000, 32000, 1, 'tall', 'gable', 'brick')]],
  ['clinic', 'plus', '의원', 'Clinic', '4층 · 진료와 병실', '4 storeys · surgeries and wards', 4000, [wing('hospital', 0, 0, 40000, 17000, 4, 'fin', 'flat', 'white')]],
  ['hotel', 'moon', '호텔', 'Hotel', '8층 · 객실과 로비', '8 storeys · rooms and a lobby', 3500, [wing('hotel', 0, 0, 44000, 16000, 8, 'tall', 'flat', 'stone'), under(0, 0, 44000, 16000)]],
  ['shops', 'door', '상가', 'Shops', '3층 매장과 카페', '3 storeys of shops and cafés', 4500, [wing('shop', 0, 0, 40000, 22000, 3, 'glass', 'flat', 'stone')]],
  ['books', 'guide', '도서관', 'Library', '2층 열람실과 전시실', '2 storeys of reading, a gallery', 4500, [wing('library', 0, 0, 32000, 22000, 2, 'tall', 'green', 'wood'), wing('gallery', 32800, 3000, 18000, 16000, 1, 'fin', 'flat', 'stone')]],
  ['sports', 'ball', '체육관', 'Sports hall', '큰 공간 · 박공지붕', 'One big hall · gable roof', 5500, [wing('gym', 0, 0, 40000, 28000, 1, 'tall', 'gable', 'white')]],
  ['works', 'factory', '공장', 'Factory', '작업장과 사무동', 'A workshop and its offices', 4500, [wing('factory', 0, 0, 60000, 30000, 1, 'window', 'shed', 'white'), wing('office', 60800, 0, 14000, 30000, 2, 'glass', 'flat', 'white')]],
];
const KINDS = { 주거: ['home', 'Homes'], 업무: ['curtain', 'Offices'], 교육: ['learn', 'Education'], 의료: ['plus', 'Health'], 상업: ['door', 'Shops and hotels'], 문화: ['column', 'Culture'], 체육: ['ball', 'Sports'], 산업: ['factory', 'Industry'], 공공: ['elevation', 'Public'] };
const WISHES = () => L(['지상 7층 지하 2층 유리 커튼월 업무 시설, 옥상 정원', '벽돌로 된 3층 초등학교와 체육관', '전면창이 있는 목조 2층 주택'], ['A 7-storey glass office with 2 basement floors and a roof garden', 'A 3-storey brick school with a gym', 'A 2-storey timber house with panorama windows']);
const TIPS = () => [
  ['orbit', L('3D에서는 빈 곳을 끌어 위아래, 좌우 어느 쪽으로든 한 바퀴 돌려 볼 수 있습니다.', 'In 3D, drag empty space to turn the view all the way round, sideways and over the top.')],
  ['modes', L('‘보기 모드’에서 야간, 스케치, 뼈대 같은 스물다섯 가지 모습으로 볼 수 있습니다.', 'Ways to show it has twenty-five looks: night, sketch, bones and more.')],
  ['search', L('Ctrl+K 를 누르면 명령, 부재, 실을 이름으로 찾습니다.', 'Ctrl+K finds commands, elements and rooms by name.')],
  ['asset', L('라이브러리의 가구는 평면으로 끌어다 놓습니다. R 을 누르면 90° 돕니다.', 'Drag furniture from the Library into the plan. R turns it by 90°.')],
  ['problems', L('아래 패널의 ‘문제’를 누르면 그 부재로 바로 갑니다.', 'Click a line under Problems to go straight to the element.')],
  ['scalebar', L('평면과 3D의 축척 막대는 마우스로 끌어 옮길 수 있습니다.', 'The scale bars on the plan and in 3D can be dragged anywhere.')],
  ['walk', L('‘걸어 보기’에서는 W A S D 로 건물 안을 걷습니다.', 'In Walk through, W A S D take you around inside the building.')],
];
/** Cards that can be left out: setting, icon, words. */
export const CARDS = [
  ['homeQuick', 'spot', '바로 가기', 'Shortcuts'], ['homeRecent', 'recent', '최근 항목', 'Recent'], ['homeMake', 'file', '새 건물', 'New building'],
  ['homeAi', 'ai', 'AI로 설계', 'Design with AI'], ['homeExamples', 'sample', '예제 건물', 'Example buildings'], ['homeSite', 'crane', '움직이는 배경', 'Moving background'],
];

const GRIP = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M14 2v2h-2V2zM14 7v2h-2V7zM14 12v2h-2v-2zM9 7v2H7V7zM9 12v2H7v-2zM4 12v2H2v-2z"/></svg>';
const MOVE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16M4 9.8h16M4 14.2h16M4 18.5h16"/></svg>';
const card = (id, span, g, title, body, extra = '') => `<section class="card" data-card="${id}" data-span="${span}"><div class="inner"><h2><button type="button" class="grip-move" data-move title="${L('끌어서 옮기기', 'Drag to move')}" aria-label="${L('카드 옮기기', 'Move the card')}">${MOVE}</button>${icon(g)}<span>${title}</span>${extra}</h2>${body}</div><span class="grip-size" data-size title="${L('끌어서 크기 바꾸기, 두 번 누르면 내용에 맞춤', 'Drag to resize, double-click to fit')}">${GRIP}</span></section>`;
const tile = (act, g, title, words, off = false) => `<button type="button" class="tile" data-act="${act}" title="${esc(`${title} · ${words}`)}" ${off ? 'disabled' : ''}>${icon(g)}<b>${esc(title)}</b><small>${esc(words)}</small></button>`;
const day = (t) => new Date(t).toLocaleDateString(lang() === 'ko' ? 'ko-KR' : 'en-GB');
const busy = (app) => !app.saved || Object.keys(app.state.count).length > 0;

function quick(app) {
  const w = app.final;
  const back = busy(app);
  return `<div class="tiles">${[
    back ? tile('view-split', 'back', L('작업으로 돌아가기', 'Back to work'), app.state.name || L('이름 없음', 'Untitled'))
      : tile('continue', 'back', L('이어서 하기', 'Go on with it'), w ? w.name || L('이름 없음', 'Untitled') : L('마지막 작업이 없습니다', 'No last work yet'), !w),
    tile('open', 'open', L('파일 열기', 'Open a file'), L('mbs, ifc, dxf', 'mbs, ifc, dxf')),
    tile('import-ifc', 'import', L('IFC 가져오기', 'Import IFC'), L('다른 프로그램의 모델', 'A model from elsewhere')),
    tile('import-dxf', 'pen', L('DXF 가져오기', 'Import DXF'), L('도면을 깔고 벽으로', 'A drawing to trace')),
    tile('settings', 'gear', L('설정', 'Settings'), L('모양, 그리기, 단축키', 'Looks, drawing, keys')),
    tile('settings-ai', 'brain', L('AI 모델 연결', 'Connect AI models'), app.model ? `${app.model.name} · ${app.model.model}` : L('설정된 모델 없음', 'None set up')),
    tile('settings-home', 'home', L('시작 화면 설정', 'Start page settings'), L('카드와 움직이는 배경', 'Cards and background')),
    tile('keys', 'shortcuts', L('단축키', 'Shortcuts'), L('F1 로도 봅니다', 'F1 shows them too')),
    tile('language', 'webaddress', L('English', '한국어'), L('화면 언어 바꾸기', 'Change the language')),
    tile('nexttheme', 'palette', L('다음 테마', 'Next theme'), L('색을 바꿔 봅니다', 'Try other colours')),
    tile('about', 'info', L('프로그램 정보', 'About'), L('버전과 만든이', 'Version and author')),
    desk.desktop ? tile('win-close', 'winclose', L('끝내기', 'Quit'), L('프로그램을 닫습니다', 'Close the program')) : tile('guide', 'guide', L('사용 설명서', 'User’s guide'), L('모든 기능 설명', 'Everything explained')),
  ].join('')}</div>`;
}
const make = () => `<div class="tiles">${TEMPLATES.map(([id, g, ko, en, k, e]) => tile(id === 'blank' ? 'new' : `template-${id}`, g, L(ko, en), L(k, e))).join('')}</div>`;
function wish(app) {
  const m = app.model;
  return `<textarea data-home-wish rows="3" placeholder="${L('예: 바다를 보는 8층 리조트 호텔, 지하 주차장', 'For example: an 8-storey resort hotel by the sea, parking below')}" aria-label="${L('원하는 건물', 'The building you want')}"></textarea><div class="wishes">${WISHES().map((w) => `<button type="button" data-home-say title="${esc(w)}">${icon('spot')}<span>${esc(w)}</span></button>`).join('')}</div><div class="foot"><small>${icon(m ? 'brain' : 'home')}<span>${m ? esc(`${m.name} · ${m.model}`) : L('내장 규칙으로 만듭니다', 'Made by built-in rules')}</span></small>${button('wish', 'ai', L('만들기', 'Create'), { cls: 'primary' })}</div>`;
}
function examples(app) {
  const all = app.lib.samples;
  // Rows of nearly the same length: 7 become 4 and 3, not 5 and 2.
  const per = (n) => Math.ceil(n / Math.ceil(n / 5));
  const kinds = [...new Set(all.map((s) => s.group))];
  const chip = (id, g, words, n) => `<button type="button" class="chip ${app.kindShown === id ? 'on' : ''}" data-home-kind="${id}" aria-pressed="${app.kindShown === id}">${icon(g)}<span>${words}</span><small>${n}</small></button>`;
  return `<div class="filters">${chip('', 'sample', L('전체', 'All'), all.length)}${kinds.map((k) => chip(k, KINDS[k][0], L(k, KINDS[k][1]), all.filter((s) => s.group === k).length)).join('')}<label class="finder">${icon('search')}<input type="search" data-home-find placeholder="${L('예제 찾기', 'Find an example')}" aria-label="${L('예제 찾기', 'Find an example')}" spellcheck="false"></label></div>${kinds.map((k) => { const own = all.filter((s) => s.group === k); return `<div class="kind" data-kind="${k}"><h3>${icon(KINDS[k][0])}<span>${L(k, KINDS[k][1])}</span><small>${own.length}</small></h3><div class="samples" style="--per:${per(own.length)}">${own.map((s) => `<button type="button" class="sample" data-sample="${s.id}" title="${esc(nameOf(s))}">${app.picturesOf(s)}<b>${esc(nameOf(s))}</b><small>${L(`${s.floors}층 · ${s.wings}개 동`, `${s.floors} ${s.floors > 1 ? 'storeys' : 'storey'} · ${s.wings} parts`)}</small></button>`).join('')}</div></div>`; }).join('')}<p class="none" hidden>${L('맞는 예제가 없습니다.', 'No example fits.')}</p>`;
}

/** The twenty moving backgrounds: id, names. Their pictures are in assets/backdrops (cargo xtask backdrops). */
export const SITES = [
  ['tower', '타워 공사장', 'Tower site'], ['village', '목조 마을', 'Timber village'], ['bridge', '사장교', 'Bridge'], ['harbour', '항만', 'Harbour'],
  ['stadium', '경기장', 'Stadium'], ['skyline', '도심', 'City'], ['wind', '풍력 단지', 'Wind farm'], ['hanok', '한옥', 'Hanok'],
  ['train', '철도 고가교', 'Viaduct'], ['airport', '공항', 'Airport'], ['lighthouse', '등대 섬', 'Lighthouse'], ['factory', '공장', 'Factory'],
  ['dome', '온실 돔', 'Garden dome'], ['twist', '비틀린 타워', 'Twisted tower'], ['castle', '성', 'Castle'], ['modules', '모듈러 주택', 'Modules'],
  ['blueprint', '청사진', 'Blueprint'], ['moon', '달 기지', 'Moon base'], ['dam', '댐', 'Dam'], ['winter', '눈 마을', 'Snow village'],
];
/** Their light and the place they are seen from: id, icon, names. */
export const LIGHTS = [['theme', 'palette', '테마 따라', 'As the theme'], ['day', 'sun', '낮', 'Day'], ['dusk', 'roof', '저녁', 'Dusk'], ['night', 'moon', '밤', 'Night']];
export const PLACES = [['far', 'site', '멀리', 'Far'], ['near', 'search', '가까이', 'Near'], ['above', 'floor', '위에서', 'Above'], ['street', 'walk', '길에서', 'Street']];
function behind(app) {
  const { s } = app;
  const seg = (key, list, now = s[key]) => `<span class="seg" style="--n:${list.length}">${list.map(([id, g, ko, en]) => `<button type="button" class="btn ${now === id ? 'on' : ''}" data-home-set="${key}" data-to="${id}" aria-pressed="${now === id}">${icon(g)}<span>${L(ko, en)}</span></button>`).join('')}</span>`;
  const line = (g, ko, en, body) => `<div class="row1">${icon(g)}<span>${L(ko, en)}</span>${body}</div>`;
  const num = (g, key, a, b, step, unit, ko, en) => line(g, ko, en, `<input type="number" data-home-number="${key}" min="${a}" max="${b}" step="${step}" value="${s[key]}" data-unit="${unit}" aria-label="${L(ko, en)}">`);
  const yes = (g, key, ko, en) => line(g, ko, en, `<input type="checkbox" class="switch" data-home-check="${key}" ${s[key] ? 'checked' : ''} aria-label="${L(ko, en)}">`);
  const at = app.siteNow ?? s.siteKind;
  const kinds = `<span class="places">${SITES.map(([id, ko, en]) => `<button type="button" class="place ${at === id ? 'on' : ''}" data-home-set="siteKind" data-to="${id}" aria-pressed="${at === id}" title="${L(ko, en)}"><img src="./assets/backdrops/${id}.webp" alt="" width="240" height="135" loading="lazy"><span>${L(ko, en)}</span></button>`).join('')}</span>`;
  return `<div class="behind">${yes('play', 'moving', '배경 보이기', 'Show it')}${num('wave', 'siteRate', 0, 100, 5, '%', '움직이는 속도', 'Speed')}${num('shade', 'siteClear', 0, 100, 5, '%', '배경 투명도', 'Transparency')}${num('layers', 'cardClear', 0, 100, 5, '%', '카드 투명도', 'Clear cards')}
    ${yes('swap', 'siteRandom', '시작할 때 랜덤', 'Random at start')}${yes('sync', 'siteAuto', '자동 변경', 'Change by itself')}${num('clock', 'siteEvery', 5, 600, 5, L('초', 's'), '변경 주기', 'Change every')}${line('camera', '다른 장면', 'Another scene', button('scene', 'reset', L('바꾸기', 'Change')))}
    ${line('factory', '배경 종류', 'Background', kinds)}${line('sun', '빛', 'Light', seg('siteLight', LIGHTS))}${line('eye', '보는 곳', 'Seen from', seg('siteView', PLACES))}</div>`;
}

const row = (act, off, g, b, words, when, tip) => `<div class="was"><button type="button" data-act="${act}" title="${esc(tip)}">${icon(g)}<b>${esc(b)}</b><small>${esc(words)}</small><small>${when}</small></button><button type="button" class="btn bare" data-act="${off}" title="${L('목록에서 빼기', 'Take off the list')}" aria-label="${L('목록에서 빼기', 'Take off the list')}">${icon('close')}</button></div>`;
const nothing = (t) => `<p class="empty">${icon('info')}<span>${t}</span></p>`;
/** The latest files and their folders; a browser keeps the buildings themselves. */
export async function recent(app) {
  const at = () => (app.view === 'start' ? $('[data-lately]') : null);
  if (!at()) return;
  const list = (desk.desktop ? (await desk.invoke('recent_files')).map((f) => ({ ...f, time: f.time * 1000 })) : await keepsake.recents()).slice(0, app.s.recents);
  if (!at()) return;
  app.recents = list;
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
  const hero = `<section class="card hero" data-card="hero" data-span="3"><div class="inner"><button type="button" class="grip-move" data-move title="${L('끌어서 옮기기', 'Drag to move')}" aria-label="${L('카드 옮기기', 'Move the card')}">${MOVE}</button><img src="./assets/icon.svg" alt=""><div class="who"><h1>MyBuildingSketch <small>v${app.version}</small></h1><p>${L('건물을 그리면, 도면과 물량이 따라옵니다.', 'Draw the building. Drawings and quantities follow.')}</p></div><div class="row">${button('new', 'file', L('새 건물', 'New building'), { cls: 'primary' })}${button('tutorial', 'learn', L('튜토리얼 시작', 'Start the tutorial'))}${button('guide', 'guide', L('사용 설명서', 'User’s guide'))}${button('lessons', 'lesson', L('튜토리얼 문서', 'Tutorial document'))}</div></div></section>`;
  const parts = {
    homeQuick: () => card('quick', 2, 'spot', L('바로 가기', 'Shortcuts'), quick(app)),
    homeRecent: () => card('recent', 1, 'recent', L('최근 항목', 'Recent'), '<div class="lately" data-lately></div>'),
    homeMake: () => card('make', 2, 'file', L('새 건물', 'New building'), make(), `<small>${TEMPLATES.length}</small>`),
    homeAi: () => card('ai', 1, 'ai', L('AI로 설계', 'Design with AI'), wish(app)),
    homeExamples: () => card('examples', 3, 'sample', L('예제 건물', 'Example buildings'), examples(app), `<small>${app.lib.samples.length}</small>`),
    homeSite: () => card('site', 3, 'crane', L('움직이는 배경', 'Moving background'), behind(app)),
  };
  const lost = app.lost;
  host.style.setProperty('--card', `${100 - s.cardClear}%`);
  host.innerHTML = `<div class="top"><label class="btn check"><input type="checkbox" data-home-start ${s.start === 'home' ? 'checked' : ''}><span>${L('시작할 때 이 화면 보기', 'Show this page at the start')}</span></label><span class="grow"></span>${button('settings-home', 'gear', L('시작 화면 설정', 'Start page settings'))}${button('tidy', 'grid', L('자동 정렬', 'Tidy the cards'))}</div>
    ${lost ? `<section class="notice1 lost">${icon('autosave')}<span><b>${L('저장하지 않은 작업이 남아 있습니다', 'There is work that was not saved')}</b> ${esc(lost.name || L('이름 없음', 'Untitled'))} · ${new Date(lost.time).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-GB')}</span>${button('recover', 'recent', L('이어서 하기', 'Go on with it'), { cls: 'primary' })}${button('forget', 'trash', L('버리기', 'Throw it away'))}</section>` : ''}
    ${!s.homeTips ? '' : s.tutorialDone ? `<section class="notice1">${icon(tg)}<span>${esc(tip)}</span>${button('nexttip', 'swap', L('다음 팁', 'Next tip'))}</section>` : `<section class="notice1">${icon('learn')}<span>${L('처음이세요? 작은 집을 열 단계로 지으며 배웁니다. 막히면 프로그램이 대신 해 줍니다.', 'New here? Build a small house in ten steps. If you get stuck the program does the step for you.')}</span>${button('tutorial', 'play', L('시작하기', 'Begin'))}</section>`}
    <div class="cards">${hero}${CARDS.filter(([k]) => s[k]).map(([k]) => parts[k]()).join('')}</div>
    <footer class="made"><span>MyBuildingSketch V${app.version}</span><span class="grow"></span><span>SHKWON(knix008@naver.com)</span></footer>`;
  cards?.stop();
  // Hidden pages have no sizes: the cards are measured once the page is on show.
  host.hidden = false;
  cards = board($('.cards', host), s.homeBoard, (v) => app.keep({ homeBoard: v }));
  if (app.kindShown) sift(app);
  host.scrollTop = was;
  recent(app);
}

/** Shows the examples of one kind, or those whose names hold what was typed. */
function sift(app) {
  const words = $('[data-home-find]').value.trim().toLowerCase();
  let n = 0;
  for (const k of document.querySelectorAll('#start .kind')) {
    let some = 0;
    for (const b of k.querySelectorAll('.sample')) { const s = app.lib.samples.find((x) => x.id === b.dataset.sample); b.hidden = Boolean(words) && !`${s.ko ?? s.name} ${s.en}`.toLowerCase().includes(words); some += !b.hidden; }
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
  app.site?.change(kind, app.site.on);
  for (const b of document.querySelectorAll('[data-home-set=siteKind]')) { const on = b.dataset.to === kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
}
/** The background as the settings have it. Which one: a random one at the start if so wished, then what
 *  was chosen last; with `siteAuto` another one takes its place every so many seconds. */
export function dressSite(app) {
  const { s } = app;
  $('#start')?.style.setProperty('--card', `${100 - s.cardClear}%`);
  if (!app.site) return;
  app.site.set({ speed: s.siteRate / 50, clear: s.siteClear / 100, view: s.siteView, light: s.siteLight });
  if (app.siteAsked !== s.siteKind) { const first = app.siteAsked === undefined; app.siteAsked = s.siteKind; showKind(app, first && s.siteRandom ? SITES[Math.floor(Math.random() * SITES.length)][0] : s.siteKind); }
  clearInterval(turning);
  if (s.siteAuto && s.moving) turning = setInterval(() => { if (app.view === 'start' && !document.hidden) showKind(app, others(SITES, app.siteNow)); }, s.siteEvery * 1000);
}

export function wire(app) {
  const root = $('#app');
  const again = (cardId, html) => { const e = $(`[data-card=${cardId}] .behind`); if (e) e.outerHTML = html; };
  root.addEventListener('click', (e) => {
    const d = e.target.closest('[data-home-kind], [data-home-say], [data-home-set]')?.dataset;
    if (!d) return;
    if ('homeKind' in d) { app.kindShown = d.homeKind; sift(app); }
    else if ('homeSay' in d) { const t = $('[data-home-wish]'); t.value = e.target.closest('button').title; t.focus(); }
    else { app.keep({ [d.homeSet]: d.to }); if (d.homeSet === 'siteKind') { app.siteAsked = d.to; showKind(app, d.to); } dressSite(app); again('site', behind(app)); }
  });
  root.addEventListener('input', (e) => { if ('homeFind' in e.target.dataset) sift(app); });
  root.addEventListener('change', (e) => {
    const t = e.target;
    const d = t.dataset;
    if ('homeStart' in d) app.keep({ start: t.checked ? 'home' : 'last' });
    else if (d.homeCheck) { app.keep({ [d.homeCheck]: t.checked }); app.showSite(); dressSite(app); }
    else if (d.homeNumber) { const v = Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || Number(t.min))); t.value = v; app.keep({ [d.homeNumber]: v }); dressSite(app); }
  });
  root.addEventListener('keydown', (e) => { if ('homeWish' in e.target.dataset && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); app.run('wish'); } });
}

/** The commands of this page. */
export const COMMANDS = {
  recent(app, i) {
    const f = app.recents[i];
    if (desk.desktop) desk.openPath(app, f.path); else app.leave().then((ok) => { if (ok) app.openText(f.text); });
  },
  async unrecent(app, i) { const f = app.recents[i]; await (desk.desktop ? desk.invoke('remember_file', { path: f.path, keep: false }) : keepsake.unremember(f.name)); recent(app); },
  async folder(app, i) { const p = await desk.pick(app.folders[i]).catch((e) => app.fail(e)); if (p) desk.openPath(app, p); },
  async continue(app) { if (app.final && await app.leave()) app.recover(app.final); },
  tidy() { cards.arrange(); say(L('카드를 처음 자리로 돌렸습니다.', 'The cards are back in their places.')); },
  nexttip(app) { app.tip++; draw(app); },
  wish(app) { const w = $('[data-home-wish]').value.trim(); app.design(w); },
  scene(app) {
    app.keep({ siteLight: others(LIGHTS, app.s.siteLight), siteView: others(PLACES, app.s.siteView) });
    dressSite(app);
    $('[data-card=site] .behind').outerHTML = behind(app);
  },
  async template(app, id) {
    if (!(await app.leave())) return;
    const [, , ko, en, , , storey, wings] = TEMPLATES.find((t) => t[0] === id);
    say(L('건물을 만들고 있습니다…', 'Building…'));
    await new Promise((r) => setTimeout(r, 30));
    try { ask('generate', { scheme: { name: L(ko, en), storey, wings }, names: lang() }); } catch (e) { say(problem(e), true); return; }
    app.opened();
    app.saved = false;
    app.arrange();
    if (app.s.sizing) app.review.strengthen(true);
    say(app.state.name);
  },
};
