// What the program remembers for its user, and the window in which it is set.
import { L, lang } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog } from './ui.js';
import { THEMES, themeName } from './themes.js';
import { flagOf } from './flags.js';
import { TOOLS, TABS, toolsOf, toolName, keyOf } from './tools.js';
import { SIZES } from './panels.js';
import * as ai from './ai.js';
import { STYLES } from './modes.js';
import { CARDS, SITES, LIGHTS, PLACES } from './home.js';

const KEY = 'mybuildingsketch.settings';
export const FIRST = {
  language: navigator.language?.startsWith('ko') ? 'ko' : 'en', start: 'home', tutorial: true, sure: false, keepEvery: 2, recents: 8, notice: 3,
  theme: 'light', fontFamily: '', fontSize: 13, fontWeight: 400, fontStyle: 'normal', statusBar: true, moving: true,
  homeTips: true, homeQuick: true, homeRecent: true, homeMake: true, homeAi: true, homeExamples: true, homeSite: true, homeBoard: null, lessons: [], cardClear: 12, siteKind: 'tower', siteRate: 50, siteClear: 0, siteRandom: false, siteAuto: false, siteEvery: 30, siteLight: 'theme', siteView: 'far',
  snapStep: 100, snapReach: 11, snapEnds: true, straight: true, grid: true, rulers: true, scaleBar: true, scaleAt: null, scaleAt3: null, lengths: true, wheelSpeed: 100, wheelTurn: false, lineWeight: 100, textSize: 100,
  style: 'shaded', shadows: 'fine', sky: true, sharp: 2, fov: 45, turnSpeed: 100, zoomSpeed: 100, glide: false,
  author: '', client: '', place: 'seoul', storeys: 1, storey: 3300, units: 'mm', view: 'plan',
  review: true, sizing: true, shown: ['error', 'warning', 'hint'], lowerTab: 'check',
  keys: {}, models: [{ id: 'local', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', key: '', model: '' }], model: '',
  left: true, right: true, bottom: true, leftWide: SIZES.left.usual, rightWide: SIZES.right.usual, tall: SIZES.bottom.usual, share: SIZES.middle.usual, tutorialDone: false,
};
export const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export function load() {
  let s = structuredClone(FIRST);
  try { s = { ...s, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* the usual ones */ }
  // After an installation the looks start afresh, in the language chosen there; connections stay.
  const now = window.__INSTALLED__;
  if (now && now.reset !== s.installed) {
    s = { ...structuredClone(FIRST), models: s.models, model: s.model, live: s.live, tutorialDone: s.tutorialDone, installed: now.reset };
    if (now.language) s.language = now.language;
    save(s);
  }
  return s;
}
/** A model can be asked: it has a name, and a key where its service wants one. */
export const ready = (m) => Boolean(m?.model && m.url && (!ai.service(m.kind).key || m.key));

const FONTS = ['Malgun Gothic', 'Noto Sans KR', 'Nanum Gothic', 'Pretendard', 'Segoe UI', 'Arial', 'Verdana', 'Helvetica Neue'];
/** The tabs: id, icon, words, rows, and for a tab of two columns their headings: icon, words, how many
 *  rows. A row: key, icon, words, kind, options or [least, most, step, unit]. */
const tabs = (app) => [
  ['general', 'gear', '일반', 'General', [
    ['language', 'webaddress', '언어', 'Language', 'language'],
    ['sure', 'trash', '지우기 전에 묻기', 'Ask before deleting', 'yes'],
    ['keepEvery', 'autosave', '복구용 저장 간격 (0은 끔)', 'Recovery copy every (0: off)', 'number', [0, 60, 1, L('분', 'min')]],
    ['notice', 'clock', '알림이 머무는 시간', 'Notices stay for', 'number', [1, 15, 1, L('초', 's')]],
  ]],
  ['home', 'home', '시작 화면', 'Start page', [
    ['start', 'play', '시작할 때', 'At the start', 'pick', [['home', '시작 화면', 'Start page'], ['blank', '빈 건물', 'Empty building'], ['last', '마지막 작업', 'Last work']]],
    ['tutorial', 'learn', '처음에 튜토리얼 권하기', 'Offer the tutorial', 'yes'],
    ['homeTips', 'info', '팁 줄 보이기', 'Show tips', 'yes'],
    ...CARDS.map(([k, g, ko, en]) => [k, g, `‘${ko}’ 카드`, `Card: ${en}`, 'yes']),
    ['recents', 'recent', '최근 파일 수', 'Recent files listed', 'number', [1, 8, 1, '']],
    ['moving', 'play', '배경 보이기', 'Show it', 'yes'],
    ['siteKind', 'factory', '배경 종류', 'Background', 'pick', SITES],
    ['siteRate', 'wave', '움직이는 속도 (0은 멈춤)', 'Speed (0: still)', 'number', [0, 100, 5, '%']],
    ['siteClear', 'shade', '배경 투명도', 'Background transparency', 'number', [0, 100, 5, '%']],
    ['cardClear', 'layers', '카드 투명도', 'Card transparency', 'number', [0, 100, 5, '%']],
    ['siteRandom', 'swap', '시작할 때마다 랜덤 선택', 'Random at every start', 'yes'],
    ['siteAuto', 'sync', '자동 변경', 'Change by itself', 'yes'],
    ['siteEvery', 'clock', '자동 변경 주기', 'Change every', 'number', [5, 600, 5, L('초', 's')]],
    ['siteLight', 'sun', '빛', 'Light', 'pick', LIGHTS.map(([id, , ko, en]) => [id, ko, en])],
    ['siteView', 'eye', '보는 곳', 'Seen from', 'pick', PLACES.map(([id, , ko, en]) => [id, ko, en])],
  ], [['home', '화면과 카드', 'Page and cards', 10], ['crane', '움직이는 배경', 'Moving background', 10]]],
  ['look', 'palette', '모양', 'Appearance', [
    ['theme', 'palette', '테마', 'Theme', 'pick', THEMES.map((t) => [t.id, themeName(t.id, 'ko'), themeName(t.id, 'en')])],
    ['fontFamily', 'font', '글꼴', 'Font', 'pick', [['', '기본 글꼴', 'Usual font'], ...FONTS.map((f) => [f, f, f])]],
    ['fontSize', 'text', '글자 크기', 'Text size', 'number', [11, 17, 1, 'px']],
    ['fontWeight', 'weight', '글자 굵기', 'Weight', 'pick', [[400, '보통', 'Regular'], [500, '조금 굵게', 'Medium'], [600, '굵게', 'Semi-bold']]],
    ['fontStyle', 'tilt', '글자 모양', 'Style', 'pick', [['normal', '곧게', 'Upright'], ['italic', '기울임', 'Italic']]],
    ['statusBar', 'bottom', '상태 표시줄 보이기', 'Status bar', 'yes'],
    ['leftWide', 'left', '왼쪽 패널 너비', 'Width of the left panel', 'number', [SIZES.left.least, 600, 10, 'px']],
    ['rightWide', 'right', '오른쪽 패널 너비', 'Width of the right panel', 'number', [SIZES.right.least, 600, 10, 'px']],
    ['tall', 'bottom', '아래 패널 높이', 'Height of the lower panel', 'number', [SIZES.bottom.least, 700, 10, 'px']],
    ['share', 'split', '나란히 볼 때 평면의 너비', 'Width of the plan beside 3D', 'number', [SIZES.middle.least, 100 - SIZES.middle.least, 5, '%']],
  ]],
  ['drawing', 'pen', '평면 그리기', 'Drawing', [
    ['snapStep', 'grid', '눈금에 맞추는 간격', 'Snap to steps of', 'number', [1, 5000, 50, 'mm']],
    ['snapReach', 'snap', '달라붙는 거리', 'Snaps within', 'number', [2, 40, 1, 'px']],
    ['snapEnds', 'spot', '벽 끝과 그리드에 달라붙기', 'Snap to ends and grid lines', 'yes'],
    ['straight', 'equal', '거의 곧으면 수평·수직으로', 'Straighten nearly level lines', 'yes'],
    ['grid', 'fivegrid', '5×5 격자 보이기', 'Show the 5 × 5 grid', 'yes'],
    ['rulers', 'ruler', '눈금자 보이기', 'Show the rulers', 'yes'],
    ['scaleBar', 'scalebar', '축척 보이기', 'Show the scale', 'yes'],
    ['lengths', 'measure', '그리는 동안 길이 보이기', 'Lengths while drawing', 'yes'],
    ['wheelSpeed', 'wheelzoom', '휠 확대 빠르기', 'Speed of the wheel', 'number', [20, 400, 10, '%']],
    ['wheelTurn', 'swap', '휠 방향 뒤집기', 'Turn the wheel around', 'yes'],
    ['lineWeight', 'thick', '선 굵기', 'Line weight', 'number', [50, 300, 10, '%']],
    ['textSize', 'text', '도면 글자 크기', 'Text in drawings', 'number', [60, 250, 10, '%']],
  ]],
  ['space', 'cube', '3D 보기', '3D view', [
    ['style', 'shade', '표시 방법', 'Display', 'pick', STYLES],
    ['shadows', 'shadow', '그림자', 'Shadows', 'pick', [['off', '없음', 'None'], ['plain', '보통', 'Plain'], ['fine', '곱게', 'Fine']]],
    ['sky', 'sun', '하늘 배경', 'Sky behind the building', 'yes'],
    ['sharp', 'xray', '선명도', 'Sharpness', 'pick', [[1, '빠르게', 'Fast'], [1.5, '보통', 'Medium'], [2, '선명하게', 'Sharp']]],
    ['fov', 'camera', '시야각', 'Angle of view', 'number', [20, 90, 5, '°']],
    ['turnSpeed', 'turnby', '돌리는 빠르기', 'Turning speed', 'number', [20, 300, 10, '%']],
    ['zoomSpeed', 'search', '확대 빠르기', 'Zooming speed', 'number', [20, 300, 10, '%']],
    ['glide', 'route', '손을 떼도 부드럽게 멈추기', 'Glide to a stop', 'yes'],
  ]],
  ['building', 'file', '새 건물', 'New building', [
    ['author', 'person', '작성자', 'Author', 'text'],
    ['client', 'name', '건축주', 'Client', 'text'],
    ['place', 'address', '지역', 'Place', 'pick', app.lib.places.map((p) => [p.id, p.ko, p.en])],
    ['storeys', 'storeys', '층수', 'Storeys', 'number', [1, 60, 1, L('층', '')]],
    ['storey', 'height', '층 높이', 'Storey height', 'number', [2200, 12000, 100, 'mm']],
    ['units', 'units', '치수 단위', 'Dimensions in', 'pick', [['mm', 'mm', 'mm'], ['m', 'm', 'm'], ['ft', '피트·인치', 'Feet and inches']]],
    ['view', 'split', '처음 보기', 'First view', 'pick', [['plan', '평면', 'Plan'], ['split', '나란히', 'Both'], ['3d', '3D', '3D']]],
  ]],
  ['checks', 'problems', '검사', 'Checks', [
    ['review', 'check', '바뀌면 다시 검사', 'Check after every change', 'yes'],
    ['sizing', 'autosize', 'AI 설계 뒤 부재 크기 정하기', 'Size the members after an AI design', 'yes'],
    ['shown.error', 'clash', '오류 보이기', 'Show errors', 'yes'],
    ['shown.warning', 'problems', '경고 보이기', 'Show warnings', 'yes'],
    ['shown.hint', 'info', '참고 보이기', 'Show hints', 'yes'],
    ['lowerTab', 'bottom', '아래 패널의 첫 탭', 'First tab of the lower panel', 'pick', [['check', '문제', 'Problems'], ['schedule', '일람표', 'Schedules'], ['analysis', '구조', 'Structure'], ['energy', '에너지', 'Energy']]],
  ]],
  ['keys', 'shortcuts', '단축키', 'Shortcuts', null],
  ['ai', 'ai', 'AI 모델', 'AI models', null],
];

export async function settings(app, first = 'general') {
  let tab = first;
  let ribbon = app.tab;
  const patch = structuredClone({ ...app.s });
  const found = {};
  const all = tabs(app);
  let at = Math.max(0, patch.models.findIndex((m) => m.id === patch.model));
  const now = (k) => (k.startsWith('shown.') ? patch.shown.includes(k.slice(6)) : patch[k]);
  const row = ([k, g, ko, en, kind, o]) => {
    const v = now(k);
    const set = `data-set="${k}" aria-label="${esc(L(ko, en))}"`;
    const c = kind === 'yes' ? `<input type="checkbox" class="switch" ${set} ${v ? 'checked' : ''}>`
      : kind === 'pick' ? `<select ${set}>${o.map(([id, a, b]) => `<option value="${esc(id)}" ${String(id) === String(v) ? 'selected' : ''}>${esc(L(a, b))}</option>`).join('')}</select>`
        : kind === 'number' ? `<input type="number" ${set} min="${o[0]}" max="${o[1]}" step="${o[2]}" data-unit="${o[3]}" value="${v}">`
          : kind === 'language' ? `<span class="pair">${['ko', 'en'].map((l) => `<button type="button" class="btn ${v === l ? 'on' : ''}" data-lang="${l}">${flagOf(l)}<span>${l === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</span>`
            : `<input ${set} value="${esc(v)}" spellcheck="false">`;
    return `<label class="set">${icon(g)}<span>${L(ko, en)}</span>${c}</label>`;
  };
  const keys = () => `<label class="set">${icon('shortcuts')}<span>${L('도구 묶음', 'Tools of the tab')}</span><select data-ribbon>${TABS.map(([id, , ko, en]) => `<option value="${id}" ${id === ribbon ? 'selected' : ''}>${L(ko, en)}</option>`).join('')}</select></label><div class="key-list">${toolsOf(ribbon).filter((t) => t[0] !== '!').map((t) => `<label>${icon(TOOLS[t][0])}<span>${esc(toolName(t))}</span><input data-tool-key="${t}" maxlength="1" value="${esc(keyOf(patch, t))}" aria-label="${esc(toolName(t))}"></label>`).join('') || `<p class="empty">${L('이 묶음에는 명령만 있습니다.', 'This tab has commands only.')}</p>`}</div><p class="note">${icon('info')}<span>${L('칸을 누르고 글자 하나를 치세요. 비우면 단축키가 없습니다. 같은 글자를 쓰던 도구에서는 빠집니다.', 'Click a field and type a letter. Empty means no key. A letter leaves the tool that had it before.')}</span></p>`;
  const models = () => {
    const m = patch.models[at];
    const s = m && ai.service(m.kind);
    const f = (k, g, ko, en, more) => `<label class="set">${icon(g)}<span>${L(ko, en)}</span>${more}</label>`;
    return `<label class="set">${icon('brain')}<span>${L('쓸 모델', 'Model in use')}</span><select data-set="model"><option value="">${L('AI 없이 내장 규칙만', 'Built-in rules, no AI')}</option>${patch.models.filter(ready).map((x) => `<option value="${esc(x.id)}" ${x.id === patch.model ? 'selected' : ''}>${esc(`${x.name} · ${x.model}`)}</option>`).join('')}</select></label><div class="ai-pane"><div class="ai-list">${patch.models.map((x, i) => `<button type="button" class="${i === at ? 'on' : ''}" data-at="${i}"><i class="dot ${ready(x) ? 'set' : ''}"></i><span><b>${esc(x.name || ai.service(x.kind).name)}</b><small>${esc(ready(x) ? x.model : L('아직 설정하지 않음', 'not set up yet'))}</small></span></button>`).join('')}<button type="button" class="btn" data-more>${icon('plus')}<span>${L('모델 추가', 'Add a model')}</span></button></div>${m ? `<div class="ai-one" data-m="${at}">${f('kind', 'server', '서비스', 'Service', `<select data-f="kind">${ai.SERVICES.map((x) => `<option value="${x.id}" ${x.id === m.kind ? 'selected' : ''}>${esc(x.id === 'compatible' ? L('OpenAI 호환 서버', 'OpenAI-compatible server') : x.name)}</option>`).join('')}</select>`)}${f('name', 'name', '표시 이름', 'Shown name', `<input data-f="name" value="${esc(m.name)}">`)}${f('url', 'webaddress', '주소', 'Address', `<input data-f="url" value="${esc(m.url)}" spellcheck="false">`)}${f('key', 'key', '키', 'Key', `<input type="password" data-f="key" value="${esc(m.key)}" autocomplete="off" placeholder="${s.key ? '' : L('없어도 됩니다', 'not needed')}">`)}${f('model', 'ai', '모델', 'Model', `<input data-f="model" list="found-models" value="${esc(m.model)}" spellcheck="false" placeholder="${L('연결 확인 뒤 고르세요', 'test, then choose')}"><datalist id="found-models">${(found[m.id] ?? []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`)}<div class="pair even"><button type="button" class="btn" data-test="${at}">${icon('link')}<span>${L('연결 확인', 'Test')}</span></button><button type="button" class="btn" data-del="${at}">${icon('trash')}<span>${L('지우기', 'Delete')}</span></button></div><p class="result" data-r></p></div>` : ''}</div><p class="note">${icon('info')}<span>${L('설정을 마친 모델만 도구 모음에 나옵니다. 키는 이 컴퓨터에 암호화하지 않고 보관합니다.', 'Only models that are set up appear in the toolbar. Keys are kept on this computer, not encrypted.')}</span></p>`;
  };
  const columns = (rows, heads) => { let n = 0; return `<div class="halves">${heads.map(([g, ko, en, many]) => `<section><h3>${icon(g)}<span>${L(ko, en)}</span></h3>${rows.slice(n, n += many).map(row).join('')}</section>`).join('')}</div>`; };
  const body = () => { const [, , , , rows, heads] = all.find((t) => t[0] === tab); return `<nav class="side-tabs">${all.map(([id, g, k, e]) => `<button type="button" class="${id === tab ? 'on' : ''}" data-tab="${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}</nav><div class="sets">${heads ? columns(rows, heads) : rows ? rows.map(row).join('') : tab === 'keys' ? keys() : models()}</div>`; };
  const r = await dialog({
    id: 'settings', icon: 'gear', title: L('설정', 'Settings'), width: 980, body: `<div class="settings" data-pane>${body()}</div>`,
    buttons: [['reset', 'reset', L('이 탭을 기본값으로', 'Restore this tab')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('저장', 'Save'), true]],
    press: (b, box) => {
      if (b !== 'reset') return true;
      // Only what the open tab shows goes back.
      const rows = all.find((t) => t[0] === tab)[4];
      for (const k of rows ? rows.map((x) => x[0].split('.')[0]) : tab === 'keys' ? ['keys'] : ['models', 'model']) patch[k] = structuredClone(FIRST[k]);
      at = 0;
      box.edited = true;
      box.redraw();
      return false;
    },
    mount: (box) => {
      const pane = $('[data-pane]', box);
      const draw = () => { pane.innerHTML = body(); };
      box.redraw = draw;
      pane.addEventListener('input', (e) => {
        const d = e.target.dataset;
        if (d.f) patch.models[at][d.f] = e.target.value;
        if (d.toolKey) {
          const v = e.target.value.toUpperCase();
          e.target.value = v;
          if (v) for (const t of Object.keys(TOOLS)) if (t !== d.toolKey && keyOf(patch, t) === v) { patch.keys[t] = ''; const o = $(`[data-tool-key=${t}]`, pane); if (o) o.value = ''; }
          patch.keys[d.toolKey] = v;
        }
      });
      pane.addEventListener('focusin', (e) => { if (e.target.dataset.toolKey) e.target.select(); });
      pane.addEventListener('change', (e) => {
        const t = e.target;
        const k = t.dataset.set;
        if (k?.startsWith('shown.')) patch.shown = FIRST.shown.filter((l) => (l === k.slice(6) ? t.checked : patch.shown.includes(l)));
        else if (k) patch[k] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || Number(t.min))) : ['sharp', 'fontWeight'].includes(k) ? Number(t.value) : t.value;
        if ('ribbon' in t.dataset) { ribbon = t.value; draw(); }
        if (t.dataset.f === 'kind') { const x = ai.service(t.value); Object.assign(patch.models[at], { name: t.value === 'compatible' ? L('내 서버', 'My server') : x.name, url: x.url, model: x.model, key: '' }); draw(); }
      });
      pane.addEventListener('click', async (e) => {
        const t = e.target.closest('button');
        if (!t) return;
        const d = t.dataset;
        if (d.tab) { tab = d.tab; draw(); }
        if (d.lang || d.del || 'more' in d) box.edited = true;
        if (d.lang) { patch.language = d.lang; draw(); }
        if (d.at) { at = Number(d.at); draw(); }
        if ('more' in d) { const x = ai.SERVICES[patch.models.length % ai.SERVICES.length]; patch.models.push({ id: `m${Date.now().toString(36)}`, kind: x.id, name: x.id === 'compatible' ? L('내 서버', 'My server') : x.name, url: x.url, key: '', model: x.model }); at = patch.models.length - 1; draw(); }
        if (d.del) { patch.models.splice(Number(d.del), 1); at = Math.max(0, at - 1); draw(); }
        if (d.test) {
          const m = patch.models[at];
          t.disabled = true;
          let text; let ok = false;
          try { found[m.id] = await ai.models(m, AbortSignal.timeout(15000)); ok = true; if (!m.model && found[m.id].length) [m.model] = found[m.id]; text = L(`연결되었습니다. 모델 ${found[m.id].length}개를 찾았습니다.`, `Connected. ${found[m.id].length} models found.`); } catch (x) { text = ['AbortError', 'TimeoutError'].includes(x.name) ? L('제때 답이 없습니다.', 'No answer in time.') : x.message; }
          if (!pane.isConnected || tab !== 'ai' || patch.models[at] !== m) return;
          draw();
          const p = $('[data-r]', pane);
          p.textContent = text; p.className = `result ${ok ? 'good' : 'bad'}`;
        }
      });
    },
  });
  if (r !== 'ok') return;
  // A model that was just set up is the one the user wants, if none was in use and none was before.
  const had = app.s.models.some(ready);
  if (!patch.models.some((m) => m.id === patch.model && ready(m))) patch.model = had && !patch.model ? '' : patch.models.find(ready)?.id ?? '';
  const tongue = patch.language !== lang();
  app.keep(patch);
  app.applied(tongue);
}
