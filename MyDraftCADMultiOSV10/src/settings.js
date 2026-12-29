// What the program remembers for its user, and the window in which it is set.
import { L, lang } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, say } from './ui.js';
import { THEMES, themeName } from './themes.js';
import { flagOf } from './flags.js';
import { SIZES } from './panels.js';
import { CARDS, SCENES } from './home.js';
import { setup } from './ai/setup.js';
import { links } from './ai/remote.js';

const KEY = 'mydraftcad.settings';
export const FIRST = {
  language: navigator.language?.startsWith('ko') ? 'ko' : 'en', start: 'home', tutorial: true, tutorialDone: false, lessons: [], keepEvery: 2, recents: 8, notice: 3,
  theme: 'light', fontFamily: '', fontSize: 13, fontWeight: 400, fontStyle: 'normal', statusBar: true, moving: true,
  homeTips: true, homeQuick: true, homeRecent: true, homeAi: true, homeExamples: true, homeMake: true, homeType: true, homeScene: true, homeBoard: null, cardClear: 25, scene: 'gears', sceneRate: 50, sceneClear: 0, sceneRandom: false, sceneAuto: false, sceneEvery: 30,
  models: [], model: '', link: false, lowerNow: 'command',
  snap: {}, tools: {}, words: {}, hot: {}, mine: [], shut: [], openParts: [], recentParts: [], followTool: true, leftNow: 'tools',
  left: true, right: true, bottom: true, leftWide: SIZES.left.usual, rightWide: SIZES.right.usual, tall: SIZES.bottom.usual,
  leftNow3: 'tools', edges3: true, faces3: true, clear3: false, flat3: true, grid3: true, planes3: false, rules3: true, play3: true, helper3: false, tools3: {}, render3: {},
  grid: true, rulers: true, scaleBar: true, scaleAt: null, scrollBars: true, widths: false, draft: false, paper: false, fullCross: false, snapWords: true, reach: 11, selectColour: '#e07b1f', wheelSpeed: 100, wheelTurn: false, wheelMoves: false, addClicks: false, askSnap: false, nudge: 1,
};
export const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export function load() {
  let s = structuredClone(FIRST);
  try { s = { ...s, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* the usual ones */ }
  // After an installation the looks start afresh, in the language chosen there.
  const now = window.__INSTALLED__;
  if (now && now.reset !== s.installed) {
    s = { ...structuredClone(FIRST), tutorialDone: s.tutorialDone, installed: now.reset };
    if (now.language) s.language = now.language;
    save(s);
  }
  return s;
}
const FONTS = ['Malgun Gothic', 'Noto Sans KR', 'Nanum Gothic', 'Pretendard', 'Segoe UI', 'Arial', 'Verdana', 'Helvetica Neue'];
/** The tabs: id, icon, words, rows, and for a tab of two columns their headings: icon, words, how many
 *  rows. A row: key, icon, words, kind, options or [least, most, step, unit]. */
const tabs = () => [
  ['general', 'gear', '일반', 'General', [
    ['language', 'webaddress', '언어', 'Language', 'language'],
    ['keepEvery', 'autosave', '복구용 저장 간격 (0은 끔)', 'Recovery copy every (0: off)', 'number', [0, 60, 1, L('분', 'min')]],
    ['notice', 'clock', '알림이 머무는 시간', 'Notices stay for', 'number', [1, 15, 1, L('초', 's')]],
    ['recents', 'recent', '최근 파일 수', 'Recent files listed', 'number', [1, 8, 1, '']],
    ['tutorial', 'learn', '시작할 때 안내 창 보이기', 'Show the welcome window at the start', 'yes'],
  ]],
  ['home', 'home', '시작 화면', 'Start page', [
    ['start', 'play', '시작할 때', 'At the start', 'pick', [['home', '시작 화면', 'Start page'], ['blank', '빈 도면', 'Empty drawing'], ['last', '남은 작업', 'Unsaved work']]],
    ['homeTips', 'info', '팁 줄 보이기', 'Show tips', 'yes'],
    ...CARDS.map(([k, g, ko, en]) => [k, g, `‘${ko}’ 카드`, `Card: ${en}`, 'yes']),
    ['moving', 'eye', '배경 보이기', 'Show it', 'yes'],
    ['scene', 'image', '배경 종류', 'Background', 'pick', SCENES],
    ['sceneRate', 'wave', '속도 (0은 멈춤)', 'Speed (0: still)', 'bar', [0, 100, 5, '%']],
    ['sceneClear', 'shade', '배경 투명도', 'Transparency', 'bar', [0, 100, 5, '%']],
    ['cardClear', 'layers', '카드 투명도', 'Card transparency', 'bar', [0, 100, 5, '%']],
    ['sceneRandom', 'swap', '시작할 때마다 랜덤', 'Random at every start', 'yes'],
    ['sceneAuto', 'sync', '자동 변경', 'Change by itself', 'yes'],
    ['sceneEvery', 'clock', '자동 변경 주기', 'Change every', 'bar', [5, 600, 5, L('초', 's')]],
  ], [['home', '화면과 카드', 'Page and cards', 8], ['wave', '움직이는 배경', 'Moving background', 8]]],
  ['look', 'palette', '모양', 'Appearance', [
    ['theme', 'palette', '테마', 'Theme', 'pick', THEMES.map((t) => [t.id, themeName(t.id, 'ko'), themeName(t.id, 'en')])],
    ['fontFamily', 'font', '글꼴', 'Font', 'pick', [['', '기본 글꼴', 'Usual font'], ...FONTS.map((f) => [f, f, f])]],
    ['fontSize', 'text', '글자 크기', 'Text size', 'number', [11, 17, 1, 'px']],
    ['fontWeight', 'weight', '글자 굵기', 'Weight', 'pick', [[400, '보통', 'Regular'], [500, '조금 굵게', 'Medium'], [600, '굵게', 'Semi-bold']]],
    ['fontStyle', 'tilt', '글자 모양', 'Style', 'pick', [['normal', '곧게', 'Upright'], ['italic', '기울임', 'Italic']]],
    ['statusBar', 'bottom', '상태 표시줄 보이기', 'Status bar', 'yes'],
    ['leftWide', 'left', '왼쪽 패널 너비', 'Width of the left panel', 'number', [SIZES.left.least, 600, 10, 'px']],
    ['rightWide', 'right', '오른쪽 패널 너비', 'Width of the right panel', 'number', [SIZES.right.least, 600, 10, 'px']],
    ['tall', 'height', '아래 패널 높이', 'Height of the lower panel', 'number', [SIZES.bottom.least, 700, 10, 'px']],
  ]],
  ['view', 'eye', '도면 화면', 'Drawing area', [
    ['grid', 'grid', '격자 보이기', 'Show the grid', 'yes'],
    ['rulers', 'ruler', '눈금자 보이기', 'Show the rulers', 'yes'],
    ['scaleBar', 'scalebar', '축척 막대 보이기', 'Show the scale bar', 'yes'],
    ['scrollBars', 'pan', '스크롤바 보이기', 'Show the scroll bars', 'yes'],
    ['widths', 'lineweights', '선 굵기 보기', 'Show line widths', 'yes'],
    ['draft', 'draft', '빠른 표시', 'Draft display', 'yes'],
    ['paper', 'papersheet', '용지 보기', 'Show the paper', 'yes'],
    ['fullCross', 'tool:cross_line', '긴 십자선', 'Long cross hairs', 'yes'],
    ['wheelSpeed', 'zoomin', '휠 확대 빠르기', 'Speed of the wheel', 'number', [20, 400, 10, '%']],
    ['wheelTurn', 'swap', '휠 방향 뒤집기', 'Turn the wheel around', 'yes'],
    ['wheelMoves', 'height', '휠로 옮기기 (Ctrl 로 확대)', 'The wheel moves (Ctrl zooms)', 'yes'],
  ]],
  ['model', 'cube', '3D 화면', '3D view', [
    ['flat3', 'parallel3', '평행하게 보기 (원근 없음)', 'Parallel view, no perspective', 'yes'],
    ['edges3', 'edges3', '모서리 보이기', 'Show the edges', 'yes'],
    ['faces3', 'faces3', '면 보이기', 'Show the faces', 'yes'],
    ['clear3', 'xray', '비쳐 보기', 'See through', 'yes'],
    ['grid3', 'grid', '격자 보이기', 'Show the grid', 'yes'],
    ['planes3', 'planes3', '기준면 늘 보기', 'Always show the ground planes', 'yes'],
    ['rules3', 'tool:3:sketch.constraint.parallel', '구속 표시', 'Show constraints', 'yes'],
    ['helper3', 'construction', '새 선을 보조선으로 그리기', 'Draw new lines as helper lines', 'yes'],
    ['play3', 'play', '움직이는 예제를 열면 바로 재생', 'Play moving examples when they open', 'yes'],
  ]],
  ['snap', 'snap', '고르기와 달라붙기', 'Selecting, snapping', [
    ['reach', 'snap', '달라붙고 고르는 거리', 'Snaps and selects within', 'number', [3, 40, 1, 'px']],
    ['snapWords', 'text', '달라붙은 점의 이름 보이기', 'Say what was snapped to', 'yes'],
    ['askSnap', 'snapmiddle', '중간점 개수를 켤 때 묻기', 'Ask how many middle points', 'yes'],
    ['addClicks', 'select', '누를 때마다 선택에 더하기', 'Every click adds to the selection', 'yes'],
    ['selectColour', 'colour', '고른 것의 색', 'Colour of the selection', 'color'],
    ['nudge', 'tool:move', '화살표 키로 옮기는 거리', 'Arrow keys move by', 'number', [0.001, 1000, 1, '']],
    ['followTool', 'route', '쓰는 도구를 패널에서 보이기', 'Show the tool in use in the panel', 'yes'],
  ]],
  ['ai', 'ai', 'AI 모델', 'AI models', null],
  ['link', 'commandline', 'Cursor와 Claude', 'Cursor and Claude', null],
];

export async function settings(app, first = 'general') {
  let tab = first;
  const patch = structuredClone({ ...app.s });
  const all = tabs();
  const ai = setup(patch);
  const link = links(patch);
  await link.load().catch((e) => console.warn(e));
  const row = ([k, g, ko, en, kind, o]) => {
    const v = patch[k];
    const set = `data-set="${k}" aria-label="${esc(L(ko, en))}"`;
    const c = kind === 'yes' ? `<input type="checkbox" class="switch" ${set} ${v ? 'checked' : ''}>`
      : kind === 'pick' ? `<select ${set}>${o.map(([id, a, b]) => `<option value="${esc(id)}" ${String(id) === String(v) ? 'selected' : ''}>${esc(L(a, b))}</option>`).join('')}</select>`
        : kind === 'number' || kind === 'bar' ? `<input type="number" ${kind === 'bar' ? 'data-bar' : ''} ${set} min="${o[0]}" max="${o[1]}" step="${o[2]}" data-unit="${o[3]}" value="${v}">`
          : kind === 'color' ? `<input type="color" ${set} value="${v}">`
            : `<span class="pair">${['ko', 'en'].map((l) => `<button type="button" class="btn ${v === l ? 'on' : ''}" data-lang="${l}">${flagOf(l)}<span>${l === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</span>`;
    return `<label class="set">${icon(g)}<span>${L(ko, en)}</span>${c}</label>`;
  };
  const columns = (rows, heads) => { let n = 0; return `<div class="halves">${heads.map(([g, ko, en, many]) => `<section><h3>${icon(g)}<span>${L(ko, en)}</span></h3>${rows.slice(n, n += many).map(row).join('')}</section>`).join('')}</div>`; };
  const body = () => { const [, , , , rows, heads] = all.find((t) => t[0] === tab); return `<nav class="side-tabs">${all.map(([id, g, k, e]) => `<button type="button" class="${id === tab ? 'on' : ''}" data-tab="${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}</nav><div class="sets">${tab === 'link' ? link.html() : !rows ? ai.html() : heads ? columns(rows, heads) : rows.map(row).join('')}</div>`; };
  const r = await dialog({
    id: 'settings', icon: 'gear', title: L('설정', 'Settings'), width: 980, body: `<div class="settings" data-pane>${body()}</div>`,
    buttons: [['reset', 'reset', L('이 탭을 기본값으로', 'Restore this tab')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('저장', 'Save'), true]],
    press: (b, box) => {
      if (b !== 'reset') return true;
      // Only what the open tab shows goes back.
      if (tab === 'ai') ai.reset();
      for (const [k] of all.find((t) => t[0] === tab)[4] ?? (tab === 'link' ? [['link']] : [['models'], ['model']])) patch[k] = structuredClone(FIRST[k]);
      box.edited = true;
      $('[data-pane]', box).innerHTML = body();
      return false;
    },
    mount: (box) => {
      const pane = $('[data-pane]', box);
      const draw = () => { pane.innerHTML = body(); };
      pane.addEventListener('input', (e) => { if (e.target.dataset.ai && e.target.tagName === 'INPUT') ai.input(e.target); });
      pane.addEventListener('change', (e) => {
        const t = e.target;
        if (t.tagName === 'SELECT' && ai.input(t)) { draw(); return; }
        const k = t.dataset.set;
        if (k) patch[k] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || Number(t.min))) : k === 'fontWeight' ? Number(t.value) : t.value;
      });
      pane.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (b?.closest('.link-pane')) { if (await link.click(b) && pane.isConnected && tab === 'link') draw(); return; }
        if (b?.closest('.ai-pane')) { box.edited ||= !b.matches('.ai-test, .ai-more, [data-ai-at]'); if (await ai.click(b, () => { if (pane.isConnected && tab === 'ai') draw(); })) draw(); return; }
        const d = b?.dataset;
        if (d?.tab) { tab = d.tab; pane.innerHTML = body(); }
        if (d?.lang) { box.edited = true; patch.language = d.lang; pane.innerHTML = body(); }
      });
    },
  });
  if (r !== 'ok') return;
  try { await ai.finish(); } catch (e) { say(L(`키를 저장하지 못했습니다: ${e.message ?? e}`, `The key could not be kept: ${e.message ?? e}`), true); }
  const tongue = patch.language !== lang();
  app.keep(patch);
  app.applied(tongue);
}
