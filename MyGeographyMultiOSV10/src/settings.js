// What the program remembers for its user, and the window in which it is set.
import { ask } from './engine.js';
import { L, lang, nameOf, problem, num } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog } from './ui.js';
import { THEMES, themeName } from './themes.js';
import { flagOf } from './flags.js';
import { SIZES } from './panels.js';
import { CARDS, SITES, LIGHTS, PLACES, tune } from './home.js';
import { TOOLS, DETAILS, keyOf } from './tools.js';
import { desktop, invoke } from './desktop.js';
import * as ai from './ai.js';

const KEY = 'mygeography.settings';
export const FIRST = {
  language: navigator.language?.startsWith('ko') ? 'ko' : 'en', start: 'home', tutorial: true, keepEvery: 2, recents: 8, notice: 3, units: 'm', auto: true,
  theme: 'light', fontFamily: '', fontSize: 13, fontWeight: 400, fontStyle: 'normal', statusBar: true, moving: true,
  homeTips: true, homeQuick: true, homeRecent: true, homeMake: true, homePlace: true, homeExamples: true, homeSite: true, homeBoard: null, lessons: [], siteKind: 'alps', siteRate: 50, siteClear: 0, siteRandom: false, siteAuto: false, siteEvery: 30, siteLight: 'theme', siteView: 'far',
  rulers: true, scaleBar: true, scaleAt: null, scaleAt3: null, degrees: false, grid: false, shade2: true, sunWay: true, wheelSpeed: 100, wheelTurn: false,
  detail: 'fine', sharp: 2, fov: 40, turnSpeed: 100, zoomSpeed: 100, still: false, most: 40,
  map: 'esri-imagery', height: 'terrarium', view: 'split', size: 10, clock: 'noon',
  keys: {}, service: {}, own: [], store: 500,
  models: [{ id: 'local', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', key: '', model: '' }], model: '',
  left: true, right: true, bottom: true, leftWide: SIZES.left.usual, rightWide: SIZES.right.usual, tall: SIZES.bottom.usual, share: SIZES.middle.usual, tutorialDone: false,
};
export const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));
export function load() {
  let s = structuredClone(FIRST);
  try { s = { ...s, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* the usual ones */ }
  // After an installation the looks start afresh, in the language chosen there; keys and sources stay.
  const now = window.__INSTALLED__;
  if (now && now.reset !== s.installed) {
    s = { ...structuredClone(FIRST), service: s.service, own: s.own, models: s.models, model: s.model, tutorialDone: s.tutorialDone, installed: now.reset };
    if (now.language) s.language = now.language;
    save(s);
  }
  return s;
}
/** Services that want a key: id, name, where to get one. */
export const SERVICES = [
  ['vworld', 'VWorld (브이월드)', 'https://www.vworld.kr/dev/v4dv_apikey_s001.do'], ['mapbox', 'Mapbox', 'https://account.mapbox.com/access-tokens/'],
  ['maptiler', 'MapTiler', 'https://cloud.maptiler.com/account/keys/'], ['thunderforest', 'Thunderforest', 'https://manage.thunderforest.com/'],
];

const FONTS = ['Malgun Gothic', 'Noto Sans KR', 'Nanum Gothic', 'Pretendard', 'Segoe UI', 'Arial', 'Verdana', 'Helvetica Neue'];
/** The tabs: id, icon, words, rows, and for a tab of two columns their headings: icon, words, how many
 *  rows. A row: key, icon, words, kind, options or [least, most, step, unit]. */
const tabs = (app) => [
  ['general', 'gear', '일반', 'General', [
    ['language', 'webaddress', '언어', 'Language', 'language'],
    ['units', 'units', '길이 단위', 'Lengths in', 'pick', [['m', '미터', 'Metres'], ['ft', '피트·마일', 'Feet and miles']]],
    ['auto', 'sync', '영역이 바뀌면 바로 3D 만들기', 'Make 3D as soon as the area changes', 'yes'],
    ['keepEvery', 'autosave', '복구용 저장 간격 (0은 끔)', 'Recovery copy every (0: off)', 'number', [0, 60, 1, L('분', 'min')]],
    ['notice', 'clock', '알림이 머무는 시간', 'Notices stay for', 'number', [1, 15, 1, L('초', 's')]],
  ]],
  ['home', 'home', '시작 화면', 'Start page', [
    ['start', 'play', '시작할 때', 'At the start', 'pick', [['home', '시작 화면', 'Start page'], ['blank', '새 지도', 'New map'], ['last', '마지막 작업', 'Last work']]],
    ['tutorial', 'learn', '처음에 튜토리얼 권하기', 'Offer the tutorial', 'yes'],
    ['homeTips', 'info', '팁 줄 보이기', 'Show tips', 'yes'],
    ...CARDS.map(([k, g, ko, en]) => [k, g, `‘${ko}’ 카드`, `Card: ${en}`, 'yes']),
    ['recents', 'recent', '최근 파일 수', 'Recent files listed', 'number', [1, 8, 1, '']],
    ['moving', 'play', '배경 보이기', 'Show it', 'yes'],
    ['siteKind', 'mountain', '배경 종류', 'Background', 'pick', SITES],
    ['siteRate', 'wave', '움직이는 속도 (0은 멈춤)', 'Speed (0: still)', 'number', [0, 100, 5, '%']],
    ['siteClear', 'shade', '배경 투명도', 'Background transparency', 'number', [0, 100, 5, '%']],
    ['siteRandom', 'swap', '시작할 때마다 랜덤 선택', 'Random at every start', 'yes'],
    ['siteAuto', 'sync', '자동 변경', 'Change by itself', 'yes'],
    ['siteEvery', 'clock', '자동 변경 주기', 'Change every', 'number', [5, 600, 5, L('초', 's')]],
    ['siteLight', 'sun', '빛', 'Light', 'pick', LIGHTS.map(([id, , ko, en]) => [id, ko, en])],
    ['siteView', 'eye', '보는 곳', 'Seen from', 'pick', PLACES.map(([id, , ko, en]) => [id, ko, en])],
  ], [['home', '화면과 카드', 'Page and cards', 10], ['mountain', '움직이는 배경', 'Moving background', 9]]],
  ['look', 'palette', '모양', 'Appearance', [
    ['theme', 'palette', '테마', 'Theme', 'pick', THEMES.map((t) => [t.id, themeName(t.id, 'ko'), themeName(t.id, 'en')])],
    ['fontFamily', 'font', '글꼴', 'Font', 'pick', [['', '기본 글꼴', 'Usual font'], ...FONTS.map((f) => [f, f, f])]],
    ['fontSize', 'text', '글자 크기', 'Text size', 'number', [11, 17, 1, 'px']],
    ['fontWeight', 'weight', '글자 굵기', 'Weight', 'pick', [[400, '보통', 'Regular'], [500, '조금 굵게', 'Medium'], [600, '굵게', 'Semi-bold']]],
    ['fontStyle', 'tilt', '글자 모양', 'Style', 'pick', [['normal', '곧게', 'Upright'], ['italic', '기울임', 'Italic']]],
    ['statusBar', 'bottom', '상태 표시줄 보이기', 'Status bar', 'yes'],
    ['leftWide', 'left', '왼쪽 패널 너비', 'Width of the left panel', 'number', [SIZES.left.least, 600, 10, 'px']],
    ['rightWide', 'right', '오른쪽 패널 너비', 'Width of the right panel', 'number', [SIZES.right.least, 600, 10, 'px']],
    ['tall', 'sidelower', '아래 패널 높이', 'Height of the lower panel', 'number', [SIZES.bottom.least, 700, 10, 'px']],
    ['share', 'split', '나란히 볼 때 지도의 너비', 'Width of the map beside 3D', 'number', [SIZES.middle.least, 100 - SIZES.middle.least, 5, '%']],
  ]],
  ['views', 'cube', '지도와 3D', 'Map and 3D', [
    ['rulers', 'ruler', '눈금자', 'Rulers', 'yes'],
    ['scaleBar', 'scalebar', '축척 막대', 'Scale bar', 'yes'],
    ['grid', 'fivegrid', '거리 격자', 'Grid of distances', 'yes'],
    ['degrees', 'degrees', '경위도 선', 'Lines of latitude and longitude', 'yes'],
    ['shade2', 'shadow', '지도에도 음영', 'Shading on the map too', 'yes'],
    ['sunWay', 'sun', '지도에 해의 방향', 'Sun’s direction', 'yes'],
    ['wheelSpeed', 'wheelzoom', '지도 휠 확대 빠르기', 'Wheel speed on map', 'number', [20, 400, 10, '%']],
    ['wheelTurn', 'swap', '휠 방향 뒤집기', 'Turn the wheel around', 'yes'],
    ['detail', 'mountain', '지형 정밀도', 'Detail of the land', 'pick', DETAILS],
    ['sharp', 'xray', '화면 선명도', 'Sharpness', 'pick', [[1, '빠르게', 'Fast'], [1.5, '보통', 'Medium'], [2, '선명하게', 'Sharp']]],
    ['fov', 'camera', '시야각', 'Angle of view', 'number', [15, 90, 5, '°']],
    ['turnSpeed', 'turnby', '돌리는 빠르기', 'Turning speed', 'number', [20, 300, 10, '%']],
    ['zoomSpeed', 'search', '3D 확대 빠르기', 'Zooming speed in 3D', 'number', [20, 300, 10, '%']],
    ['still', 'stop', '움직임 줄이기', 'Less movement', 'yes'],
    ['most', 'name', '지명 수', 'Names at most', 'number', [0, 200, 5, '']],
  ], [['map', '지도', 'Map', 8], ['cube', '3D', '3D', 7]]],
  ['fresh', 'file', '새 지도', 'New map', [
    ['map', 'satellite', '처음 지도', 'Map', 'pick', app.sources.filter((x) => x.kind === 'map').map((x) => [x.id, x.ko, x.en])],
    ['height', 'terrain', '고도 자료', 'Heights', 'pick', app.sources.filter((x) => x.kind === 'height').map((x) => [x.id, x.ko, x.en])],
    ['view', 'split', '처음 보기', 'First view', 'pick', [['split', '나란히', 'Both'], ['map', '지도', 'Map'], ['3d', '3D', '3D']]],
    ['size', 'size', '영역의 한 변', 'Side of the area', 'number', [1, 200, 1, 'km']],
    ['clock', 'clock', '처음 시각', 'Time of day', 'pick', [['noon', '오후 3시', '3 p.m.'], ['now', '지금', 'Now']]],
  ]],
  ['ai', 'ai', 'AI 연결', 'AI connection', null],
  ['service', 'key', '지도 서비스', 'Map services', null],
  ['keys', 'shortcuts', '단축키', 'Shortcuts', null],
  ...(desktop ? [['store', 'server', '저장된 지도', 'Kept tiles', null]] : []),
];

export async function settings(app, first = 'general') {
  let tab = first;
  const patch = structuredClone({ ...app.s });
  const all = tabs(app);
  let store = null;
  const found = {};
  let at = Math.max(0, patch.models.findIndex((m) => m.id === patch.model));
  const row = ([k, g, ko, en, kind, o]) => {
    const v = patch[k];
    const set = `data-set="${k}" aria-label="${esc(L(ko, en))}"`;
    const c = kind === 'yes' ? `<input type="checkbox" class="switch" ${set} ${v ? 'checked' : ''}>`
      : kind === 'pick' ? `<select ${set}>${o.map(([id, a, b]) => `<option value="${esc(id)}" ${String(id) === String(v) ? 'selected' : ''}>${esc(L(a, b))}</option>`).join('')}</select>`
        : kind === 'number' ? `<input type="number" ${set} min="${o[0]}" max="${o[1]}" step="${o[2]}" data-slide data-unit="${o[3]}" value="${v}">`
          : `<span class="pair">${['ko', 'en'].map((l) => `<button type="button" class="btn ${v === l ? 'on' : ''}" data-lang="${l}">${flagOf(l)}<span>${l === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</span>`;
    return `<label class="set">${icon(g)}<span>${L(ko, en)}</span>${c}</label>`;
  };
  const keys = () => `<div class="key-list">${TOOLS.map(([id, g, ko, en]) => `<label>${icon(g)}<span>${L(ko, en)}</span><input data-tool-key="${id}" maxlength="1" value="${esc(keyOf(patch, id))}" aria-label="${L(ko, en)}"></label>`).join('')}</div><p class="note">${icon('info')}<span>${L('칸을 누르고 글자 하나를 치세요. 비우면 단축키가 없습니다. 같은 글자를 쓰던 도구에서는 빠집니다.', 'Click a field and type a letter. Empty means no key. A letter leaves the tool that had it before.')}</span></p>`;
  const service = () => `${SERVICES.map(([id, name, url]) => `<label class="set key">${icon('key')}<span><b>${name}</b> <small>${app.sources.filter((x) => x.key === id).map((x) => nameOf(x)).join(', ')}</small></span><span class="pair"><input type="password" data-service="${id}" value="${esc(patch.service[id] ?? '')}" autocomplete="off" placeholder="${L('키를 붙여 넣으세요', 'Paste the key')}" aria-label="${name}"><button type="button" class="btn" data-link="${url}">${icon('link')}<span>${L('키 받기', 'Get a key')}</span></button></span></label>`).join('')}<div class="own"><h3>${icon('map')}<span>${L('내가 더한 지도', 'Maps I added')}</span><small>${patch.own.length}</small></h3>${patch.own.map((x, i) => `<div class="own-one">${icon(x.icon)}<b>${esc(x.ko)}</b><small>${esc(x.url)}</small><button type="button" class="btn bare" data-drop-own="${i}" title="${L('지우기', 'Delete')}" aria-label="${L('지우기', 'Delete')}">${icon('trash')}</button></div>`).join('') || `<p class="empty">${L('왼쪽 ‘지도’ 패널의 + 로 더합니다.', 'Add one with + in the Maps panel on the left.')}</p>`}</div><p class="note">${icon('info')}<span>${L('키 없이도 지도 18종, 고도 3종을 쓸 수 있습니다. 키는 이 컴퓨터에 암호화하지 않고 보관합니다.', 'Eighteen maps and three height sources work without a key. Keys are kept on this computer, not encrypted.')}</span></p>`;
  const models = () => {
    const m = patch.models[at];
    const s = m && ai.service(m.kind);
    const f = (k, g, ko, en, more) => `<label class="set">${icon(g)}<span>${L(ko, en)}</span>${more}</label>`;
    return `<label class="set">${icon('brain')}<span>${L('쓸 모델', 'Model in use')}</span><select data-set="model"><option value="">${L('AI 없이 내장 규칙만', 'Built-in rules, no AI')}</option>${patch.models.filter(ai.ready).map((x) => `<option value="${esc(x.id)}" ${x.id === patch.model ? 'selected' : ''}>${esc(`${x.name} · ${x.model}`)}</option>`).join('')}</select></label><div class="ai-pane"><div class="ai-list">${patch.models.map((x, i) => `<button type="button" class="${i === at ? 'on' : ''}" data-at="${i}"><i class="dot ${ai.ready(x) ? 'set' : ''}"></i><span><b>${esc(x.name || ai.serviceName(ai.service(x.kind)))}</b><small>${esc(ai.ready(x) ? x.model : L('아직 설정하지 않음', 'not set up yet'))}</small></span></button>`).join('')}<button type="button" class="btn" data-more>${icon('plus')}<span>${L('모델 추가', 'Add a model')}</span></button></div>${m ? `<div class="ai-one">${f('kind', 'server', '서비스', 'Service', `<select data-f="kind">${ai.SERVICES.map((x) => `<option value="${x.id}" ${x.id === m.kind ? 'selected' : ''}>${esc(ai.serviceName(x))}</option>`).join('')}</select>`)}${f('name', 'name', '표시 이름', 'Shown name', `<input data-f="name" value="${esc(m.name)}" spellcheck="false">`)}${f('url', 'webaddress', '주소', 'Address', `<input data-f="url" value="${esc(m.url)}" spellcheck="false">`)}${f('key', 'key', '키', 'Key', `<input type="password" data-f="key" value="${esc(m.key)}" autocomplete="off" placeholder="${s.key ? L('키를 붙여 넣으세요', 'Paste the key') : L('없어도 됩니다', 'not needed')}">`)}${f('model', 'ai', '모델', 'Model', `<input data-f="model" list="found-models" value="${esc(m.model)}" spellcheck="false" placeholder="${L('연결 확인 뒤 고르세요', 'test, then choose')}"><datalist id="found-models">${(found[m.id] ?? []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`)}<div class="pair even"><button type="button" class="btn" data-test>${icon('link')}<span>${L('연결 확인', 'Test')}</span></button><button type="button" class="btn" data-del>${icon('trash')}<span>${L('지우기', 'Delete')}</span></button></div><p class="result" data-r></p></div>` : ''}</div><p class="note">${icon('info')}<span>${L('설정을 마친 모델만 도구 모음에 나옵니다. 요청은 고른 서비스로만 보내고, 키는 이 컴퓨터에 암호화하지 않고 보관합니다.', 'Only models that are set up appear in the toolbar. Wishes go to the chosen service only; keys are kept on this computer, not encrypted.')}</span></p>`;
  };
  const kept = () => `<label class="set">${icon('server')}<span>${L('받은 지도를 보관할 공간', 'Room for tiles')}</span><input type="number" data-set="store" min="50" max="20000" step="50" data-slide data-unit="MB" value="${patch.store}" aria-label="${L('받은 지도를 보관할 공간', 'Room for tiles')}"></label><div class="set">${icon('bars')}<span>${L('지금 쓰는 공간', 'In use now')}</span><b data-store class="n">${store ?? '…'}</b></div><div class="set">${icon('broom')}<span>${L('받은 지도 비우기', 'Throw the tiles away')}</span><button type="button" class="btn" data-empty>${icon('trash')}<span>${L('비우기', 'Empty')}</span></button></div><p class="note">${icon('info')}<span>${L('한 번 받은 지도와 고도는 30일 동안 보관해 인터넷 없이도 다시 봅니다.', 'Maps and heights are kept for 30 days and can be seen again without a connection.')}</span></p>`;
  const columns = (rows, heads) => { let n = 0; return `<div class="halves">${heads.map(([g, ko, en, many]) => `<section><h3>${icon(g)}<span>${L(ko, en)}</span></h3>${rows.slice(n, n += many).map(row).join('')}</section>`).join('')}</div>`; };
  const body = () => { const [, , , , rows, heads] = all.find((t) => t[0] === tab); return `<nav class="side-tabs">${all.map(([id, g, k, e]) => `<button type="button" class="${id === tab ? 'on' : ''}" data-tab="${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}</nav><div class="sets">${heads ? columns(rows, heads) : rows ? rows.map(row).join('') : { keys, service, ai: models, store: kept }[tab]()}</div>`; };
  const r = await dialog({
    id: 'settings', icon: 'gear', title: L('설정', 'Settings'), width: 1080, body: `<div class="settings" data-pane>${body()}</div>`,
    buttons: [['reset', 'reset', L('이 탭을 기본값으로', 'Restore this tab')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('저장', 'Save'), true]],
    press: (b, box) => {
      if (b !== 'reset') return true;
      // Only what the open tab shows goes back.
      const rows = all.find((t) => t[0] === tab)[4];
      for (const k of rows ? rows.map((x) => x[0]) : { keys: ['keys'], service: ['service'], ai: ['models', 'model'], store: ['store'] }[tab]) patch[k] = structuredClone(FIRST[k]);
      at = 0;
      box.edited = true;
      box.redraw();
      return false;
    },
    mount: (box) => {
      const pane = $('[data-pane]', box);
      const room = async () => { if (!desktop) return; const i = await invoke('store_info'); store = `${num(i.bytes / 1e6, 1)} MB · ${num(i.files)}`; const e = $('[data-store]', pane); if (e) e.textContent = store; };
      const draw = () => { pane.innerHTML = body(); if (tab === 'store') room(); };
      // The list beside the fields follows; the fields stay, as the next one may have the cursor by now.
      const told = () => { const fresh = document.createElement('div'); fresh.innerHTML = models(); for (const s of ['.ai-list', '[data-set=model]']) $(s, pane).innerHTML = $(s, fresh).innerHTML; };
      box.redraw = draw;
      if (tab === 'store') room();
      pane.addEventListener('input', (e) => {
        const d = e.target.dataset;
        // The background behind the window shows at once what a number does.
        if (['siteRate', 'siteClear'].includes(d.set)) tune(app, { ...app.s, siteRate: patch.siteRate, siteClear: patch.siteClear, [d.set]: Number(e.target.value) || 0 });
        if (d.f) patch.models[at][d.f] = e.target.value.trim();
        if (d.service) patch.service = { ...patch.service, [d.service]: e.target.value.trim() };
        if (d.toolKey) {
          const v = e.target.value.toUpperCase();
          e.target.value = v;
          patch.keys = { ...patch.keys };
          if (v) for (const [t] of TOOLS) if (t !== d.toolKey && keyOf(patch, t) === v) { patch.keys[t] = ''; const o = $(`[data-tool-key=${t}]`, pane); if (o) o.value = ''; }
          patch.keys[d.toolKey] = v;
        }
      });
      pane.addEventListener('focusin', (e) => { if (e.target.dataset.toolKey) e.target.select(); });
      pane.addEventListener('change', (e) => { const t = e.target; const k = t.dataset.set; if (t.dataset.f === 'kind') { const x = ai.service(t.value); Object.assign(patch.models[at], { name: x.name || L('내 서버', 'My server'), url: x.url, model: x.model, key: '' }); draw(); } else if (t.dataset.f) told(); if (k) patch[k] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || Number(t.min))) : ['sharp', 'fontWeight'].includes(k) ? Number(t.value) : t.value; });
      pane.addEventListener('click', async (e) => {
        const d = e.target.closest('button')?.dataset;
        if (!d) return;
        if (d.tab) { tab = d.tab; draw(); }
        if (d.lang) { box.edited = true; patch.language = d.lang; draw(); }
        if (d.link) app.web(d.link);
        if (d.at) { at = Number(d.at); draw(); }
        if ('more' in d) { box.edited = true; patch.models.push({ id: `m${Date.now().toString(36)}`, kind: 'anthropic', name: 'Anthropic', url: ai.service('anthropic').url, key: '', model: ai.service('anthropic').model }); at = patch.models.length - 1; draw(); }
        if ('del' in d) { box.edited = true; patch.models.splice(at, 1); at = Math.max(0, at - 1); draw(); }
        if ('test' in d) {
          const m = patch.models[at]; const out = $('[data-r]', pane); out.className = 'result'; out.textContent = L('확인하는 중…', 'Testing…');
          let good = false; let words;
          try { found[m.id] = await ai.models(m, AbortSignal.timeout(15000)); good = true; box.edited = true; if (!m.model && found[m.id].length) [m.model] = found[m.id]; words = L(`연결되었습니다. 모델 ${found[m.id].length}개를 찾았습니다.`, `Connected. ${found[m.id].length} models found.`); } catch (x) { words = ['AbortError', 'TimeoutError'].includes(x.name) ? L('제때 답이 없습니다.', 'No answer in time.') : problem(x); }
          if (!box.isConnected || tab !== 'ai' || patch.models[at] !== m) return;
          draw(); const p = $('[data-r]', pane); p.textContent = words; p.className = `result ${good ? 'good' : 'bad'}`;
        }
        if (d.dropOwn) { box.edited = true; patch.own.splice(Number(d.dropOwn), 1); draw(); }
        if ('empty' in d) { await invoke('store_clear'); room(); }
      });
    },
  });
  if (r !== 'ok') { tune(app, app.s); return; }
  // A model that was just set up is the one the user wants, if none was in use and none was before.
  const had = app.s.models.some(ai.ready);
  if (!patch.models.some((m) => m.id === patch.model && ai.ready(m))) patch.model = had && !patch.model ? '' : patch.models.find(ai.ready)?.id ?? '';
  const tongue = patch.language !== lang();
  app.keep(patch);
  app.applied(tongue);
}

/** Adds a map of one's own: an address with {z}, {x} and {y}. */
export async function addSource(app, kind = 'map') {
  const KINDS = [['map', L('지도', 'Map')], ['overlay', L('겹쳐 보기', 'Overlay')], ['height', L('고도', 'Heights')]];
  let made = null;
  await dialog({
    id: 'source', icon: 'plus', title: L('지도 더하기', 'Add a map'), width: 620,
    body: `<p class="note">${icon('info')}<span>${L('타일 지도(XYZ)의 주소를 붙여 넣으세요. {z} {x} {y} 자리에 확대 단계와 번호가 들어갑니다. {-y}, {s} 도 됩니다. WMTS 주소도 같은 모양이면 됩니다.', 'Paste the address of a tile map (XYZ). The zoom and the numbers go where {z} {x} {y} stand; {-y} and {s} work too, and so do WMTS addresses of this form.')}</span></p>
      <label class="field"><span>${L('종류', 'Kind')}</span><select data-k="kind">${KINDS.map(([v, t]) => `<option value="${v}" ${v === kind ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="field"><span>${L('이름', 'Name')}</span><input data-k="name" placeholder="${L('예: 우리 시 항공 사진', 'For example: photos of our city')}" spellcheck="false"></label>
      <label class="field"><span>${L('주소', 'Address')}</span><input data-k="url" placeholder="https://…/{z}/{x}/{y}.png" spellcheck="false"></label>
      <label class="field"><span>${L('가장 큰 단계', 'Largest zoom')}</span><input type="number" data-k="max" min="1" max="22" step="1" value="18"></label>
      <label class="field"><span>${L('타일 크기', 'Size of a tile')}</span><select data-k="size"><option value="256">256 px</option><option value="512">512 px</option></select></label>
      <label class="field" data-only="height"><span>${L('고도 형식', 'How heights are written')}</span><select data-k="code"><option value="terrarium">Terrarium</option><option value="mapbox">Terrain-RGB</option><option value="gsi">GSI PNG</option></select></label>
      <label class="field"><span>${L('출처 표시', 'Attribution')}</span><input data-k="by" placeholder="© …" spellcheck="false"></label><p class="error" data-error hidden></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'plus', L('더하기', 'Add'), true]],
    mount: (box) => { const only = () => { $('[data-only=height]', box).hidden = $('[data-k=kind]', box).value !== 'height'; }; only(); box.addEventListener('change', only); },
    press: (b, box) => {
      if (b !== 'ok') return true;
      const v = (k) => $(`[data-k=${k}]`, box).value.trim();
      const fail = (t) => { const p = $('[data-error]', box); p.textContent = t; p.hidden = false; return false; };
      try { ask('check-url', { pattern: v('url') }); } catch (e) { return fail(problem(e)); }
      const name = v('name') || new URL(v('url').replace(/[{}]/g, '')).hostname;
      made = { id: `own-${Date.now().toString(36)}`, kind: v('kind'), icon: { map: 'map', overlay: 'layers', height: 'terrain' }[v('kind')], ko: name, en: name, url: v('url'), max: Number(v('max')) || 18, size: Number(v('size')), by: v('by'), ...(v('kind') === 'height' ? { code: v('code') } : {}), own: true };
      return true;
    },
  });
  if (made) { app.keep({ own: [...app.s.own, made] }); app.mine(); }
  return made;
}
