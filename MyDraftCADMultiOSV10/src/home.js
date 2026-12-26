// The start page: a board of cards over a moving background. What to begin with, what was done
// lately, sheets to draw on, a taste of the command line, the examples, and the background itself.
import { L, lang, nameOf } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, say } from './ui.js';
import { board } from './board.js';
import * as keepsake from './keepsake.js';
import * as desk from './desktop.js';
import { TEMPLATES } from './templates.js';
import { STARTS } from './solid/starts.js';
import { picture } from './scenery.js';
import * as talk from './ai/talk.js';

export { TEMPLATES };
export const template = (t) => t.doc();
const TIPS = () => [
  ['commandline', L('도면 위에서 바로 글자를 치면 명령줄로 들어갑니다. li 는 선, ci 는 원입니다.', 'Type over the drawing to use the command line: li is Line, ci is Circle.')],
  ['zerolock', L('@30,0 은 마지막 점에서 오른쪽으로 30, @30<45 는 45° 방향으로 30입니다.', '@30,0 is 30 to the right of the last point, @30<45 is 30 at 45°.')],
  ['select', L('왼쪽에서 오른쪽으로 끌면 창 안에 든 것만, 오른쪽에서 왼쪽으로 끌면 닿는 것까지 고릅니다.', 'Dragging left to right selects what is inside, right to left also what it touches.')],
  ['snap', L('Shift 와 오른쪽 단추를 함께 누르면 달라붙기 메뉴가 나옵니다.', 'Shift with the right button opens the menu of snapping.')],
  ['reset', L('Enter 를 누르면 마지막에 쓴 도구를 다시 시작합니다.', 'Enter starts the last tool again.')],
  ['formula', L('길이 칸과 명령줄에는 계산식을 쓸 수 있습니다. 예: 25.4*3/2', 'Lengths on the command line can be formulas: 25.4*3/2')],
  ['script', L('자주 하는 일은 명령을 적은 파일로 만들어 한 번에 실행하세요.', 'Keep what you do often in a file of commands and run it at once.')],
];
/** Cards that can be left out, in the order of the page: setting, icon, words. */
export const CARDS = [
  ['homeAi', 'ai', 'AI로 설계', 'Design with AI'], ['homeRecent', 'recent', '최근 항목', 'Recent'], ['homeMake', 'file', '새 도면', 'New drawing'], ['homeQuick', 'spot', '바로 가기', 'Shortcuts'],
  ['homeType', 'commandline', '쳐서 그리기', 'Draw by typing'], ['homeExamples', 'sample', '예제', 'Examples'], ['homeScene', 'wave', '움직이는 배경', 'Moving background'],
];
const KINDS = { moves: ['tool:3:motion.study', '움직이는 기구', 'Moving mechanisms'], solid: ['cube', '3D 부품', '3D parts'], machine: ['tool:gear', '기계', 'Machines'], building: ['home', '건축', 'Buildings'], electric: ['circuitry', '전기', 'Electric'], pattern: ['tool:star', '도형과 무늬', 'Patterns'], everyday: ['drawers', '생활', 'Everyday'] };
/** How much an example asks for: 1 first steps, 2 usual work, 3 demanding. */
const LEVELS = [null, ['level1', '입문', 'Beginner'], ['level2', '중급', 'Intermediate'], ['level3', '고급', 'Advanced']];
const FLAT = { flange: 1, bracket: 1, rosette: 1, stars: 1, clock: 1, box: 1, court: 1, chair: 1, board: 1, gears: 2, shaft: 2, bolt: 2, front: 2, stairs: 2, logic: 2, cubes: 2 };
/** All of them: drawings of the engine and models, each with what the card shows. */
export const examplesOf = (app) => [
  ...STARTS.filter((t) => t.id).map((t) => ({ id: `3d-${t.id}`, act: `start3-${t.id}`, group: t.film ? 'moves' : 'solid', level: t.level, ko: t.ko, en: t.en, name: L(t.ko, t.en), words: L(t.about, t.words), picture: `solid/${t.id}.webp`, film: t.film ? `solid/${t.id}.film.webp` : '' })),
  ...app.samples.map((s) => ({ id: s.id, act: `sample-${s.id}`, group: s.group, level: FLAT[s.id] ?? 3, ko: s.ko, en: s.en, name: nameOf(s), words: L(`${s.count}개 객체 · ${s.scale}`, `${s.count} entities · ${s.scale}`), picture: `${s.id}.svg`, film: '' })),
];

const GRIP = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M14 2v2h-2V2zM14 7v2h-2V7zM14 12v2h-2v-2zM9 7v2H7V7zM9 12v2H7v-2zM4 12v2H2v-2z"/></svg>';
const MOVE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16M4 9.8h16M4 14.2h16M4 18.5h16"/></svg>';
const card = (id, span, g, title, body, extra = '') => `<section class="card" data-card="${id}" data-span="${span}"><div class="inner"><h2><button type="button" class="grip-move" data-move title="${L('끌어서 옮기기 (카드 어디서나 Ctrl+끌기)', 'Drag to move (or Ctrl and drag anywhere on the card)')}" aria-label="${L('카드 옮기기', 'Move the card')}">${MOVE}</button>${icon(g)}<span>${title}</span>${extra}</h2>${body}</div><span class="grip-size" data-size title="${L('끌어서 크기 바꾸기, 두 번 누르면 내용에 맞춤', 'Drag to resize, double-click to fit')}">${GRIP}</span></section>`;
const tile = (act, g, title, words, off = false) => `<button type="button" class="tile" data-act="${act}" title="${esc(`${title} · ${words}`)}" ${off ? 'disabled' : ''}>${icon(g)}<b>${esc(title)}</b><small>${esc(words)}</small></button>`;
const day = (t) => new Date(t).toLocaleDateString(lang() === 'ko' ? 'ko-KR' : 'en-GB');
const busy = (app) => app.drawn() || app.solid.docs.length > 0;

function quick(app) {
  const back = busy(app);
  return `<div class="tiles">${[
    back ? tile('back_to_work', 'back', L('작업으로 돌아가기', 'Back to work'), app.workView() === 'draw' ? app.title() : app.solid.title()) : tile('recover', 'back', L('이어서 하기', 'Go on with it'), app.lost ? app.lost.list.map((w) => app.title(w)).join(', ') : L('남은 작업이 없습니다', 'No unsaved work'), !app.lost),
    tile('open', 'open', L('파일 열기', 'Open a file'), 'dxf, dwg, step, stl'),
    tile('new', 'file', L('빈 도면', 'Empty drawing'), 'Ctrl+N'),
    tile('new3', 'cube', L('빈 3D 모델', 'Empty 3D model'), 'Ctrl+Shift+N'),
    tile('settings', 'gear', L('설정', 'Settings'), L('모양, 화면, 달라붙기', 'Looks, view, snapping')),
    tile('settings-home', 'home', L('시작 화면 설정', 'Start page settings'), L('카드와 배경', 'Cards and background')),
    tile('keys', 'shortcuts', L('단축키', 'Shortcuts'), L('키와 하는 일', 'Keys and what they do')),
    tile('language', 'webaddress', L('English', '한국어'), L('화면 언어 바꾸기', 'Change the language')),
    tile('nexttheme', 'palette', L('다음 테마', 'Next theme'), L('색을 바꿔 봅니다', 'Try other colours')),
    tile('lessons', 'lesson', L('튜토리얼 문서', 'Tutorial document'), L('그림과 함께 읽기', 'To read, with pictures')),
    tile('about', 'info', L('프로그램 정보', 'About'), L('버전과 만든이', 'Version and author')),
    desk.desktop ? tile('win-close', 'winclose', L('끝내기', 'Quit'), L('프로그램을 닫습니다', 'Close the program')) : tile('guide', 'guide', L('사용 설명서', 'User’s guide'), L('모든 기능 설명', 'Everything explained')),
  ].join('')}</div>`;
}
const make = () => `<div class="tiles">${TEMPLATES.map((t) => tile(`template-${t.id}`, t.icon, L(t.ko, t.en), L(t.about, t.words))).join('')}</div>`;
/** Small drawings by typing: what to type, what comes out. */
const TYPED = [
  ['li; 0,0; @80,0; @0,50; c', '삼각형 하나', 'A triangle', '<path d="M4 20h20V4z"/>'],
  ['rec; 0,0; 120,80', '사각형 120 × 80', 'A rectangle of 120 × 80', '<path d="M3 5h22v14H3z"/>'],
  ['ci; 0,0; 25', '반지름 25인 원', 'A circle, radius 25', '<circle cx="14" cy="12" r="9"/>'],
  ['gear; teeth=24; 0,0', '잇수 24인 기어', 'A gear of 24 teeth', '<circle cx="14" cy="12" r="6.500"/><circle cx="14" cy="12" r="9" stroke-dasharray="2.600 2"/>'],
];
const typed = () => `<div class="typed">${TYPED.map(([t, ko, en, p]) => `<button type="button" data-act="typing-${esc(t)}" title="${L('눌러서 그려 보기', 'Click to draw it')}"><svg viewBox="0 0 28 24" aria-hidden="true">${p}</svg><code>${esc(t)}</code><small>${L(ko, en)}</small></button>`).join('')}</div>`;

function examples(app) {
  const all = examplesOf(app);
  const chip = (id, g, words, n) => `<button type="button" class="chip ${app.kindShown === id ? 'on' : ''}" data-home-kind="${id}" aria-pressed="${app.kindShown === id}">${icon(g)}<span>${words}</span><small>${n}</small></button>`;
  const kinds = Object.keys(KINDS).filter((k) => all.some((s) => s.group === k));
  const badge = (s) => `<i class="level" data-level="${s.level}">${L(LEVELS[s.level][1], LEVELS[s.level][2])}</i>${s.film ? `<i class="moves" title="${L('움직임', 'Moves')}" aria-label="${L('움직임', 'Moves')}">${icon('play')}</i>` : ''}`;
  const one = (s) => `<button type="button" class="sample" data-act="${s.act}" data-sample="${s.id}" title="${esc(`${s.name} · ${s.words}`)}"><span class="shots ${s.picture.startsWith('solid/') ? 'full' : ''}"><img src="./samples/${s.picture}" alt="" loading="lazy">${s.film ? `<span class="film" data-film="./samples/${s.film}"></span>` : ''}</span><b>${esc(s.name)}</b><small>${esc(s.words)}</small><span class="marks">${badge(s)}</span></button>`;
  return `<div class="filters">${chip('', 'sample', L('전체', 'All'), all.length)}${kinds.map((k) => chip(k, KINDS[k][0], L(KINDS[k][1], KINDS[k][2]), all.filter((s) => s.group === k).length)).join('')}<i class="line"></i>${[1, 2, 3].map((n) => chip(`level${n}`, LEVELS[n][0], L(LEVELS[n][1], LEVELS[n][2]), all.filter((s) => s.level === n).length)).join('')}<label class="finder">${icon('search')}<input type="search" data-home-find placeholder="${L('예제 찾기', 'Find an example')}" aria-label="${L('예제 찾기', 'Find an example')}" spellcheck="false"></label></div><div class="examples">${kinds.map((k) => { const own = all.filter((s) => s.group === k); return `<div class="kind" data-kind="${k}"><h3>${icon(KINDS[k][0])}<span>${L(KINDS[k][1], KINDS[k][2])}</span><small>${own.length}</small></h3><div class="samples">${own.map(one).join('')}</div></div>`; }).join('')}</div><p class="none" hidden>${L('맞는 예제가 없습니다.', 'No example fits.')}</p>`;
}

/** The moving backgrounds: id, names. */
export const SCENES = [
  ['blueprint', '청사진', 'Blueprint'], ['gears', '기어 열', 'Gear train'], ['linkage', '링크 장치', 'Linkages'], ['truss', '트러스 다리', 'Truss bridge'], ['curves', '굴림 곡선', 'Rolling curves'], ['solids', '다면체', 'Solids'],
  ['orbits', '궤도', 'Orbits'], ['contours', '등고선', 'Contours'], ['waves', '파형', 'Waves'], ['tiles', '타일', 'Tiles'], ['cubes', '등각 상자', 'Stacked boxes'], ['snowflakes', '눈송이', 'Snowflakes'],
  ['pendulums', '진자', 'Pendulums'], ['pistons', '피스톤', 'Pistons'], ['springs', '스프링', 'Springs'], ['helix', '이중 나선', 'Double helix'], ['lissajous', '리사주 곡선', 'Lissajous'], ['globe', '지구본', 'Globe'], ['surface', '물결 곡면', 'Rippled net'], ['trees', '가지 나무', 'Trees'],
];
function behind(app) {
  const { s } = app;
  const line = (g, ko, en, body) => `<div class="row1">${icon(g)}<span>${L(ko, en)}</span>${body}</div>`;
  const num = (g, key, a, b, step, unit, ko, en) => line(g, ko, en, `<input type="number" data-bar data-home-number="${key}" min="${a}" max="${b}" step="${step}" value="${s[key]}" data-unit="${unit}" aria-label="${L(ko, en)}">`);
  const yes = (g, key, ko, en) => line(g, ko, en, `<input type="checkbox" class="switch" data-home-check="${key}" ${s[key] ? 'checked' : ''} aria-label="${L(ko, en)}">`);
  const at = app.sceneNow ?? s.scene;
  return `<div class="behind">${yes('play', 'moving', '배경 보이기', 'Show it')}${yes('swap', 'sceneRandom', '시작할 때 랜덤', 'Random at start')}${yes('sync', 'sceneAuto', '자동 변경', 'Change by itself')}${line('reset', '다른 배경', 'Another one', button('scene', 'next', L('바꾸기', 'Change')))}
    ${num('wave', 'sceneRate', 0, 100, 5, '%', '속도', 'Speed')}${num('shade', 'sceneClear', 0, 100, 5, '%', '배경 투명도', 'Transparency')}${num('layers', 'cardClear', 0, 100, 5, '%', '카드 투명도', 'Clear cards')}${num('clock', 'sceneEvery', 5, 600, 5, L('초', 's'), '변경 주기', 'Change every')}
    <span class="places">${SCENES.map(([id, ko, en]) => `<button type="button" class="place ${at === id ? 'on' : ''}" data-home-scene="${id}" aria-pressed="${at === id}" title="${L(ko, en)}"><canvas data-scene="${id}"></canvas><span>${L(ko, en)}</span></button>`).join('')}</span></div>`;
}
const pictures = (app) => { for (const c of document.querySelectorAll('[data-scene]')) picture(c, c.dataset.scene, app.colours.dark); };

const row = (act, off, g, b, words, when, tip) => `<div class="was"><button type="button" data-act="${act}" title="${esc(tip)}">${icon(g)}<b>${esc(b)}</b><small>${esc(words)}</small><small>${when}</small></button><button type="button" class="btn bare" data-act="${off}" title="${L('목록에서 빼기', 'Take off the list')}" aria-label="${L('목록에서 빼기', 'Take off the list')}">${icon('close')}</button></div>`;
const nothing = (t) => `<p class="empty">${icon('info')}<span>${t}</span></p>`;
/** The latest files and their folders; a browser keeps the drawings themselves. */
export async function recent(app) {
  const at = () => (app.view === 'start' ? $('[data-lately]') : null);
  if (!at()) return;
  const list = (desk.desktop ? (await desk.invoke('recent_files')).map((f) => ({ ...f, time: f.time * 1000 })) : await keepsake.recents()).slice(0, app.s.recents);
  if (!at()) return;
  app.recents = list;
  const folders = app.folders = desk.desktop ? [...new Set(list.map((f) => f.folder).filter(Boolean))].slice(0, 4) : [];
  at().innerHTML = `<h3>${icon('recent')}<span>${L('최근 파일', 'Recent files')}</span></h3><div id="recent">${list.map((f, i) => row(`recent-${i}`, `unrecent-${i}`, 'cadfile', f.name, f.folder ?? '', day(f.time), f.path ?? f.name)).join('') || nothing(L('최근에 연 파일이 없습니다.', 'No file was opened lately.'))}</div>${desk.desktop ? `<h3>${icon('open')}<span>${L('최근 폴더', 'Recent folders')}</span></h3>${folders.map((f, i) => `<div class="was"><button type="button" data-act="folder-${i}" title="${esc(f)}">${icon('open')}<b>${esc(desk.base(f) || f)}</b><small>${esc(f)}</small></button></div>`).join('') || nothing(L('최근에 쓴 폴더가 없습니다.', 'No folder was used lately.'))}` : ''}`;
}

let cards = null;
export function draw(app) {
  const s = app.s;
  const host = $('#start');
  const was = host.scrollTop;
  app.kindShown ??= '';
  app.tip ??= Math.floor(Math.random() * TIPS().length);
  const [tg, tip] = TIPS()[app.tip % TIPS().length];
  const hero = `<section class="card hero" data-card="hero" data-span="3"><div class="inner"><button type="button" class="grip-move" data-move title="${L('끌어서 옮기기 (카드 어디서나 Ctrl+끌기)', 'Drag to move (or Ctrl and drag anywhere on the card)')}" aria-label="${L('카드 옮기기', 'Move the card')}">${MOVE}</button><img src="./assets/icon.svg" alt=""><div class="who"><h1>MyDraftCAD <small>v${app.version}</small></h1><p>${L('정확한 2D 도면부터 움직이는 3D 기구까지.', 'From exact drawings to mechanisms that move.')}</p></div><div class="row">${button('new', 'file', L('새 도면', 'New drawing'), { cls: 'primary' })}${button('tutorial', 'learn', L('튜토리얼 시작', 'Start the tutorial'))}${button('guide', 'guide', L('사용 설명서', 'User’s guide'))}${button('lessons', 'lesson', L('튜토리얼 문서', 'Tutorial document'))}</div></div></section>`;
  const parts = {
    homeQuick: () => card('quick', 2, 'spot', L('바로 가기', 'Shortcuts'), quick(app)),
    homeRecent: () => card('recent', 1, 'recent', L('최근 항목', 'Recent'), '<div class="lately" data-lately></div>'),
    homeAi: () => card('ai', 2, 'ai', L('AI로 설계', 'Design with AI'), talk.card(app)),
    homeMake: () => card('make', 3, 'file', L('새 도면', 'New drawing'), make(), `<small>${TEMPLATES.length}</small>`),
    homeType: () => card('type', 1, 'commandline', L('쳐서 그리기', 'Draw by typing'), typed()),
    homeExamples: () => card('examples', 3, 'sample', L('예제', 'Examples'), examples(app), `<small>${examplesOf(app).length}</small>`),
    homeScene: () => card('scene', 3, 'wave', L('움직이는 배경', 'Moving background'), behind(app)),
  };
  const lost = app.lost;
  host.style.setProperty('--card', `${100 - s.cardClear}%`);
  host.innerHTML = `<div class="top"><label class="btn check"><input type="checkbox" data-home-start ${s.start === 'home' ? 'checked' : ''}><span>${L('시작할 때 이 화면 보기', 'Show this page at the start')}</span></label><span class="grow"></span>${button('settings-home', 'gear', L('시작 화면 설정', 'Start page settings'))}${button('tidy', 'grid', L('자동 정렬', 'Tidy the cards'))}</div>
    ${lost ? `<section class="notice1 lost">${icon('autosave')}<span><b>${L('저장하지 않은 작업이 남아 있습니다', 'There is work that was not saved')}</b> ${esc(lost.list.map((w) => app.title(w)).join(', '))} · ${new Date(lost.time).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-GB')}</span>${button('recover', 'recent', L('이어서 하기', 'Go on with it'), { cls: 'primary' })}${button('forget', 'trash', L('버리기', 'Throw it away'))}</section>` : ''}
    ${!s.homeTips ? '' : s.tutorialDone ? `<section class="notice1">${icon(tg)}<span>${esc(tip)}</span>${button('nexttip', 'swap', L('다음 팁', 'Next tip'))}</section>` : `<section class="notice1">${icon('learn')}<span>${L('처음이세요? 축 받침판을 열 단계로 그리며 배웁니다. 막히면 프로그램이 대신 해 줍니다.', 'New here? Draw a bearing plate in ten steps. If you get stuck, the program does the step for you.')}</span>${button('tutorial', 'play', L('시작하기', 'Begin'))}</section>`}
    <div class="cards">${hero}${CARDS.filter(([k]) => s[k]).map(([k]) => parts[k]()).join('')}</div>
    <footer class="made"><span>MyDraftCAD V${app.version}</span><span class="grow"></span><span>SHKWON (knix008@naver.com)</span></footer>`;
  cards?.stop();
  // Hidden pages have no sizes: the cards are measured once the page is on show.
  host.hidden = false;
  pictures(app);
  cards = board($('.cards', host), s.homeBoard, (v) => app.keep({ homeBoard: v }));
  if (app.kindShown) sift(app);
  host.scrollTop = was;
  recent(app);
}

/** Shows the examples of one kind or level, or those whose names hold what was typed. */
function sift(app) {
  const words = $('[data-home-find]').value.trim().toLowerCase();
  const all = examplesOf(app);
  const level = /^level(\d)$/.exec(app.kindShown)?.[1];
  let n = 0;
  // Of one level: all in one block, so that no row is left half empty.
  $('#start .examples').classList.toggle('flat', Boolean(level || words));
  for (const k of document.querySelectorAll('#start .kind')) {
    let some = 0;
    for (const b of k.querySelectorAll('.sample')) { const s = all.find((x) => x.id === b.dataset.sample); b.hidden = Boolean(words) && !`${s.ko} ${s.en}`.toLowerCase().includes(words) || Boolean(level) && s.level !== Number(level); some += !b.hidden; }
    k.hidden = !some || Boolean(app.kindShown && !level && k.dataset.kind !== app.kindShown);
    if (!k.hidden) n += some;
  }
  for (const c of document.querySelectorAll('[data-home-kind]')) { const on = c.dataset.homeKind === app.kindShown; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); }
  $('#start .none').hidden = n > 0;
}

let turning = 0;
/** Shows one of the backgrounds and marks its button. */
function showScene(app, kind) {
  app.sceneNow = kind;
  app.scenery?.set({ kind });
  for (const b of document.querySelectorAll('[data-home-scene]')) { const on = b.dataset.homeScene === kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
}
const another = (app) => { const l = SCENES.map((x) => x[0]).filter((x) => x !== (app.sceneNow ?? app.s.scene)); return l[Math.floor(Math.random() * l.length)]; };
/** The background as the settings have it: a random one at the start if so wished, then what was
 *  chosen last; with `sceneAuto` another one takes its place every so many seconds. */
export function dress(app) {
  const { s } = app;
  $('#start')?.style.setProperty('--card', `${100 - s.cardClear}%`);
  if (!app.scenery) return;
  app.scenery.set({ speed: s.sceneRate / 50, clear: s.sceneClear / 100 });
  if (app.sceneAsked !== s.scene) { const first = app.sceneAsked === undefined; app.sceneAsked = s.scene; showScene(app, first && s.sceneRandom ? another(app) : s.scene); }
  clearInterval(turning);
  if (s.sceneAuto && s.moving) turning = setInterval(() => { if (app.view === 'start' && !document.hidden) showScene(app, another(app)); }, s.sceneEvery * 1000);
}

export function wire(app) {
  const root = $('#app');
  root.addEventListener('click', (e) => {
    const d = e.target.closest('[data-home-kind], [data-home-scene]')?.dataset;
    if (!d) return;
    if ('homeKind' in d) { app.kindShown = d.homeKind; sift(app); } else { app.keep({ scene: d.homeScene }); app.sceneAsked = d.homeScene; showScene(app, d.homeScene); }
  });
  // A mechanism moves while the mouse is on it.
  const film = (e, on) => { const b = e.target.closest?.('.sample'); const i = b?.querySelector('[data-film]'); if (!i || b.contains(e.relatedTarget)) return; if (on) i.style.backgroundImage = `url("${i.dataset.film}")`; i.classList.toggle('on', on); };
  for (const [name, on] of [['mouseover', true], ['mouseout', false], ['focusin', true], ['focusout', false]]) root.addEventListener(name, (e) => film(e, on));
  root.addEventListener('input', (e) => {
    const t = e.target;
    if ('homeFind' in t.dataset) sift(app);
    // What a slider changes is seen while it moves, and kept when it is let go.
    const k = t.dataset.homeNumber;
    if (k && t.value !== '' && t.checkValidity()) { app.s[k] = Number(t.value); dress(app); }
  });
  root.addEventListener('change', (e) => {
    const t = e.target;
    const d = t.dataset;
    if ('homeStart' in d) app.keep({ start: t.checked ? 'home' : 'last' });
    else if (d.homeCheck) { app.keep({ [d.homeCheck]: t.checked }); app.arrange(); dress(app); }
    else if (d.homeNumber) { const v = Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || Number(t.min))); t.value = v; app.keep({ [d.homeNumber]: v }); dress(app); }
  });
}

/** The commands of this page. */
export const COMMANDS = {
  back_to_work(app) { app.show(app.workView()); },
  recent(app, i) { const f = app.recents[i]; if (desk.desktop) desk.openPath(app, f.path); else if (f.data) app.openFile(f.name, f.data); else app.openText(f.name, f.text); },
  async unrecent(app, i) { const f = app.recents[i]; await (desk.desktop ? desk.invoke('remember_file', { path: f.path, keep: false }) : keepsake.unremember(f.name)); recent(app); },
  async folder(app, i) { const p = await desk.pick(app.folders[i]).catch((e) => app.fail(e)); if (p) desk.openPath(app, p); },
  tidy() { cards.arrange(); say(L('카드를 처음 자리로 돌렸습니다.', 'The cards are back in their places.')); },
  nexttip(app) { app.tip++; draw(app); },
  scene(app) { const k = another(app); app.keep({ scene: k }); app.sceneAsked = k; showScene(app, k); },
  /** One of the lines to type, on a sheet of its own. */
  async typing(app, words) {
    await app.run('new');
    app.type(words);
    if (app.state.run) app.start('');
    app.view2d.fit();
  },
};
