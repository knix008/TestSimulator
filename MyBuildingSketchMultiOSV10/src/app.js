// The program: title and menus, tools, views, panels, start page, settings.
import { start, ask, bytes, scene } from './engine.js';
import { L, setLanguage, lang, nameOf, param, column, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, showMenu, closeMenu, dialog, dialogOpen, confirm, say, form } from './ui.js';
import { THEMES, applyTheme, resolveTheme, themeName } from './themes.js';
import { switchFlag, flagOf } from './flags.js';
import { View3D } from './view3d.js';
import { Drawing, bulge } from './plan.js';
import { Tutorial, useSave } from './tutorial.js';
import * as ai from './ai.js';
import * as forms from './forms.js';
import * as docs from './documents.js';
import * as studies from './studies.js';
import { Review } from './review.js';
import * as share from './share.js';
import { scripts } from './script.js';
import * as edit from './edit.js';
import * as project from './project.js';
import * as tables from './tables.js';
import * as exchange from './exchange.js';
import * as live from './live.js';
import { search } from './search.js';
import { Site } from './site.js';
import * as desk from './desktop.js';

const KEY = 'mybuildingsketch.settings';
const VERSION = '1.0.0';
const root = $('#app');
const FIRST = { language: navigator.language?.startsWith('ko') ? 'ko' : 'en', theme: 'light', left: true, right: true, bottom: true, models: [{ id: 'local', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', key: '', model: '' }], model: '', style: 'shaded', tutorial: true, tutorialDone: false };
const load = () => {
  let s = { ...FIRST };
  try { s = { ...s, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* the usual ones */ }
  // After an installation the looks start afresh, in the language chosen there; connections stay.
  const now = window.__INSTALLED__;
  if (now && now.reset !== s.installed) {
    s = { ...FIRST, models: s.models, model: s.model, live: s.live, tutorialDone: s.tutorialDone, installed: now.reset };
    if (now.language) s.language = now.language;
    localStorage.setItem(KEY, JSON.stringify(s));
  }
  return s;
};

/** Tools: id → icon, words, category, how it is drawn (line, chain, box, area, point, hosted). */
const TOOLS = {
  wall: ['wall', '벽', 'Wall', 'wall', 'chain', 'W'], arcwall: ['arc', '곡선 벽', 'Curved wall', 'wall', 'arc'], rectwall: ['rectwall', '네모 벽', 'Box walls', 'wall', 'box', 'B'], curtain: ['curtain', '커튼월', 'Curtain wall', 'curtain', 'chain', 'C'],
  door: ['door', '문', 'Door', 'door', 'hosted', 'D'], window: ['window', '창', 'Window', 'window', 'hosted', 'N'], opening: ['opening', '개구부', 'Opening', 'opening', 'hosted'],
  floor: ['floor', '바닥', 'Floor', 'floor', 'area', 'F'], ceiling: ['ceiling', '천장', 'Ceiling', 'ceiling', 'area'], roof: ['roof', '지붕', 'Roof', 'roof', 'area', 'R'],
  stair: ['stair', '계단', 'Stair', 'stair', 'line', 'S'], ramp: ['ramp', '경사로', 'Ramp', 'ramp', 'line'], railing: ['railing', '난간', 'Railing', 'railing', 'open'], room: ['room', '실', 'Room', 'room', 'area'],
  column: ['column', '기둥', 'Column', 'column', 'point', 'K'], beam: ['beam', '보', 'Beam', 'beam', 'chain'], brace: ['brace', '가새', 'Brace', 'brace', 'line'], foundation: ['foundation', '독립기초', 'Footing', 'foundation', 'point'], strip: ['strip', '줄기초', 'Wall footing', 'strip', 'chain'], mat: ['mat', '온통기초', 'Foundation slab', 'mat', 'area'], rebar: ['rebar', '철근', 'Rebar', 'rebar', 'host'], joint: ['joint', '철골 접합', 'Connection', 'joint', 'host'],
  duct: ['duct', '덕트', 'Duct', 'duct', 'open'], pipe: ['pipe', '배관', 'Pipe', 'pipe', 'open'], tray: ['tray', '트레이', 'Tray', 'tray', 'open'], routeduct: ['route', '덕트 자동 경로', 'Route a duct', 'duct', 'line'], routepipe: ['circuit', '배관 자동 경로', 'Route a pipe', 'pipe', 'line'],
  mass: ['mass', '매스', 'Mass', 'mass', 'area'], site: ['site', '대지', 'Site', 'site', 'area'], grid: ['grid', '그리드', 'Grid', '', 'line', 'G'], section: ['section', '단면', 'Section', '', 'line'],
  terrain: ['terrain', '지형', 'Terrain', 'terrain', 'area'], spot: ['spot', '높이점', 'Height point', '', 'spot'], pad: ['pad', '정지면', 'Level pad', '', 'area'], callout: ['callout', '확대 뷰', 'Callout', '', 'box'],
  dim: ['measure', '치수', 'Dimension', 'note', 'open', 'M'], text: ['text', '문자', 'Text', 'note', 'text', 'T'], tag: ['tag', '태그', 'Tag', 'note', 'tag'], pen: ['pen', '상세선', 'Detail line', 'note', 'open'], region: ['region', '해치 영역', 'Hatched area', 'note', 'area'], cloud: ['cloud', '개정 구름', 'Revision cloud', 'note', 'area'],
  shaft: ['shaft', '샤프트', 'Shaft', 'shaft', 'area'], floorspot: ['floorspot', '바닥 높이점', 'Floor point', '', 'place'], joists: ['joists', '보 시스템', 'Beam system', 'joists', 'area'], truss: ['truss', '트러스', 'Truss', 'truss', 'line'], load: ['load', '하중', 'Load', 'load', 'any'],
  divider: ['divider', '실 구분선', 'Room line', 'divider', 'chain'], area: ['area', '면적', 'Area', 'area', 'area'], lot: ['lot', '대지 경계', 'Property line', 'lot', 'area'], way: ['way', '피난 경로', 'Way out', 'note', 'place'],
  form: ['form', '자유 형상', 'Free form', 'form', 'area'], sweep: ['sweep', '스윕', 'Sweep', 'form', 'open'], skin: ['skin', '커튼 시스템', 'Curtain system', 'skin', 'on'],
  align: ['align', '정렬', 'Align', '', 'edit', 'A'], offset: ['offset', '오프셋', 'Offset', '', 'edit', 'O'], trim: ['trim', '모서리로 자르기', 'Trim', '', 'edit', 'X'], extend: ['extend', '연장', 'Extend', '', 'edit', 'E'], split: ['cutline', '분할', 'Split', '', 'edit', 'L'], round: ['round', '모깎기', 'Round off', '', 'edit'], match: ['match', '유형 맞추기', 'Match', '', 'edit', 'H'],
  angle: ['angle', '각도', 'Angle', 'note', 'three'], radius: ['radius', '반지름·호 길이', 'Radius, arc', 'note', 'curve'], height: ['height', '높이 표시', 'Height mark', 'note', 'pair'], slope: ['slope', '경사 표시', 'Slope mark', 'note', 'place'], keynote: ['keynote', '키노트', 'Keynote', 'note', 'pair'],
};
/** Commands beside the tools: id → icon and words. They run through App.run like everything else. */
const COMMANDS = {
  rooms: ['search', '실 자동 인식', 'Find rooms'], types: ['types', '유형', 'Types'], solve: ['analysis', '구조 해석', 'Analyse structure'], strengthen: ['autosize', '부재 크기 정하기', 'Size the members'], insulate: ['layers', '단열 맞추기', 'Fit the insulation'], frommass: ['mass', '매스 → 건물', 'Mass to building'], size: ['size', '관경 계산', 'Size system'], circuits: ['energy', '회로 구성', 'Make circuits'], clash: ['clash', '간섭 검토', 'Clashes'],
  autodim: ['autodim', '자동 치수', 'Dimension all'], tagall: ['tagall', '모두 태그', 'Tag all'], draft: ['draft', '드래프팅 뷰', 'Drafting view'], looks: ['template', '보기 규칙', 'View rules'], colours: ['colours', '실 색채', 'Room colours'], sheet: ['sheet', '새 시트', 'New sheet'], sheetset: ['array', '시트 자동 구성', 'Make a sheet set'], print: ['print', '인쇄', 'Print'],
  phases: ['phases', '공정 단계', 'Phases'], options: ['options', '설계 옵션', 'Options'], worksets: ['worksets', '작업 세트', 'Worksets'], links: ['link', '건물 연결', 'Links'], merge: ['merge', '병합', 'Merge'], energy: ['energy', '에너지', 'Energy'], sun: ['sun', '해와 그림자', 'Sun study'], walk: ['walk', '걸어 보기', 'Walk'], render: ['render', '렌더링', 'Render'],
  script: ['script', '시각적 스크립트', 'Script'], component: ['component', '부품 만들기', 'Component'], aiedit: ['wand', '말로 고치기', 'Change in words'], array: ['array', '배열', 'Array'], check: ['problems', '문제 찾기', 'Find problems'],
  combos: ['combos', '하중 조합', 'Combinations'], connect: ['connect', '기구 연결', 'Connect'], outlets: ['outlets', '급기구 놓기', 'Air outlets'], spaces: ['spaces', '냉난방 부하', 'Room loads'], areas: ['areas', '바닥에서 면적', 'From floors'], ratios: ['ratios', '건폐율·용적률', 'Ratios'], ways: ['ways', '모든 실의 거리', 'All ways out'],
  join: ['join', '잇기', 'Join'], similar: ['similar', '같은 유형 선택', 'Select alike'], divide: ['parts', '부품 분할', 'Divide'], assembly: ['assembly', '조립품', 'Assembly'], keynotes: ['keynotes', '키노트 목록', 'Keynote list'], camera: ['camera', '카메라 뷰', 'Camera view'], legend: ['legend', '범례', 'Legend'], image: ['image', '그림 깔기', 'Picture'], underlay: ['underlay', '아래층 비치기', 'Underlay'],
  cutbox: ['cutbox', '단면 상자·분해', 'Section box'], search: ['alternatives', '대안 찾기', 'Alternatives'], monitor: ['monitor', '복사·감시', 'Monitor'], versions: ['compare', '버전 비교', 'Compare'], issues: ['issues', '이슈', 'Issues'], scan: ['scan', '점구름', 'Point cloud'], live: ['live', '함께 작업', 'Live'],
  materials: ['materials', '재료', 'Materials'], globals: ['globals', '전역 매개변수', 'Globals'], params: ['params', '항목 추가', 'Parameters'], tablespec: ['tablespec', '일람표 만들기', 'Schedule'], purge: ['purge', '미사용 정리', 'Purge'],
};
const NOTES = ['dim', 'text', 'pen', 'region', 'cloud', 'angle', 'height', 'keynote'];
const EDITS = ['align', 'offset', 'trim', 'extend', 'split', 'round', 'match'];
const TABS = [
  ['arch', 'home', '건축', 'Architecture', ['wall', 'arcwall', 'rectwall', 'curtain', 'door', 'window', 'opening', 'floor', 'floorspot', 'ceiling', 'roof', 'stair', 'ramp', 'railing', 'shaft', 'room', '!rooms']],
  ['struct', 'column', '구조', 'Structure', ['column', 'beam', 'brace', 'foundation', 'strip', 'mat', 'joists', 'truss', 'rebar', 'joint', 'grid', 'load', '!combos', '!solve', '!strengthen']],
  ['mep', 'duct', '설비', 'Services', ['duct', 'pipe', 'tray', 'routeduct', 'routepipe', '!connect', '!outlets', '!spaces', '!size', '!circuits', '!clash']],
  ['room', 'room', '실·면적', 'Rooms', ['room', 'divider', '!rooms', '!colours', 'area', '!areas', 'lot', '!ratios', 'way', '!ways']],
  ['site', 'site', '매스·대지', 'Mass, site', ['mass', '!frommass', 'form', 'sweep', 'skin', 'terrain', 'spot', 'pad', 'site']],
  ['edit', 'align', '편집', 'Modify', ['align', 'offset', 'trim', 'extend', 'split', 'round', 'match', '!join', '!similar', '!array', '!divide', '!assembly']],
  ['note', 'measure', '주석', 'Annotate', ['dim', 'angle', 'radius', 'height', 'slope', '!autodim', 'text', 'tag', '!tagall', 'keynote', '!keynotes', 'pen', 'region', 'cloud']],
  ['sheet', 'sheet', '도면', 'Drawings', ['section', 'callout', '!camera', '!draft', '!legend', '!image', '!underlay', '!looks', '!sheet', '!sheetset', '!print']],
  ['study', 'sun', '해석·표현', 'Studies', ['!energy', '!insulate', '!sun', '!walk', '!cutbox', '!render', '!search']],
  ['work', 'worksets', '협업', 'Collaborate', ['!live', '!worksets', '!phases', '!options', '!links', '!monitor', '!versions', '!merge', '!issues', '!scan']],
  ['manage', 'types', '관리', 'Manage', ['!types', '!materials', '!component', '!globals', '!params', '!tablespec', '!script', '!aiedit', '!check', '!purge']],
];
const toolName = (t) => L(TOOLS[t][1], TOOLS[t][2]);
const STYLES = [['shaded', '음영과 선', 'Shaded with lines'], ['plain', '음영', 'Shaded'], ['white', '흰 모형', 'White model'], ['line', '선', 'Lines'], ['xray', '투시', 'See-through']];

class App {
  constructor() {
    this.s = load();
    this.view = 'start';
    this.tab = 'arch';
    this.left = 'browser';
    this.bottom = 'check';
    this.scheduleOf = 'room';
    this.tool = '';
    this.types = {};
    this.selected = new Set();
    this.drawing = { kind: 'plan' };
    this.hidden = new Set();
    this.onlyLevel = false;
    this.saved = true;
    this.search = '';
    this.look = this.plain();
    this.coloured = '';
    this.tint = null;
    this.analysis = null;
    this.base = '';
    // What stands beside the tools, the first click of an editing tool, the level seen below.
    Object.assign(this, { values: {}, from: null, under: 0, cut: null, explode: 0, apart: 0, versions: null });
    this.review = new Review(this);
    this.energy = null;
    this.tutorial = new Tutorial(this);
    useSave(() => bytes('save'));
  }

  plain() { return { phase: null, worksets_off: [], hide: [], filters: [], fine: false }; }
  all(cat) { return this.state.count[cat] ? ask('of', { cat }) : []; }
  fail(e) { say(problem(e), true); }
  me() { return this.s.live?.name || this.state.info.author || L('나', 'Me'); }
  keep(patch) { Object.assign(this.s, patch); localStorage.setItem(KEY, JSON.stringify(this.s)); }
  theme() {
    const t = resolveTheme(this.s.theme, matchMedia('(prefers-color-scheme: dark)').matches, null);
    applyTheme(t);
    this.v3?.background(t.colors.chart, t.dark);
    this.site?.theme(t.colors, t.dark);
    this.colours = t;
    this.plan?.draw();
  }
  get model() { return this.s.models.find((m) => m.id === this.s.model) ?? null; }

  async boot() {
    setLanguage(this.s.language);
    this.theme();
    await start();
    this.lib = ask('library');
    this.builtIn = this.lib.materials.map((m) => m.id);
    this.state = ask('new', { name: L('새 건물', 'New building') });
    this.level = this.state.levels[0].id;
    this.frame();
    this.wire();
    window.__app = this;
    this.home();
    await desk.start(this);
    if (this.view === 'start' && this.s.tutorial && !this.s.tutorialDone) this.welcome();
  }

  // ───────────── the frame

  frame() {
    document.title = 'MyBuildingSketch';
    // Both drawing surfaces live on when the page is drawn again in another language.
    const [three, plan, site] = [$('#three'), $('#plan'), $('#site')];
    root.innerHTML = `<header id="title" data-tauri-drag-region><button type="button" class="logo" data-act="home" title="${L('시작 화면', 'Start page')}"><img src="./assets/icon.svg" alt=""><b>MyBuildingSketch</b></button><nav id="menus">${[['file', 'file', '파일', 'File'], ['edit', 'select', '편집', 'Edit'], ['view', 'eye', '보기', 'View'], ['help', 'learn', '도움말', 'Help']].map(([id, g, k, e]) => button(`menu-${id}`, g, L(k, e), { cls: 'bare' })).join('')}</nav><span id="doc" data-tauri-drag-region></span><span class="grow" data-tauri-drag-region></span>${button('panel-left', 'left', L('왼쪽 패널', 'Left panel'), { text: false, cls: 'bare' })}${button('panel-bottom', 'bottom', L('아래 패널', 'Lower panel'), { text: false, cls: 'bare' })}${button('panel-right', 'right', L('오른쪽 패널', 'Right panel'), { text: false, cls: 'bare' })}${desk.windowButtons()}</header>
    <div id="bar"></div><div id="tools"></div>
    <main id="work"><aside id="left"></aside><section id="center"><div id="views"><div id="plan"></div><div id="three"></div></div><div id="lower"></div></section><aside id="right"></aside></main><div id="site" aria-hidden="true"></div><main id="start"></main><footer id="status"></footer>`;
    if (site) $('#site').replaceWith(site);
    $('#start').addEventListener('scroll', (e) => this.site?.cover(e.target.scrollTop > 420), { passive: true });
    if (plan) { $('#plan').replaceWith(plan); $('#three').replaceWith(three); this.parts(); return; }
    this.plan = new Drawing($('#plan'), {
      tool: () => (this.tool ? this.tool : ''), selected: () => this.selected,
      click: (p, e, hit, raw) => this.click(p, hit, raw), move: (p) => { $('#at').textContent = `X ${Math.round(p[0])}  Y ${Math.round(p[1])}`; },
      pick: (id, add) => this.pick(id, add), menu: (id, e) => this.objectMenu(id, e), drag: (ids, by) => this.do(() => ask('move', { ids, by })), done: () => this.finishDraft(),
    });
    this.plan.word = (t) => this.word(t);
    this.parts();
  }
  /** Words the engine writes into drawings, in the language of the page. */
  word(t) {
    const c = edit.loadCases().find(([k]) => t.startsWith(`${k} `));
    if (c) return `${c[1]}${t.slice(c[0].length)}`;
    if (lang() === 'ko') return t;
    const m = this.lib.materials.find((x) => x.ko === t) ?? this.lib.assets.find((x) => x.ko === t);
    const y = this.state.types.find((x) => x.name === t);
    return m ? m.en : y ? this.typeName(y) : t;
  }

  threeD() {
    if (!this.v3) {
      this.v3 = new View3D($('#three'), { materials: this.lib.materials, onPick: (id, add) => this.pick(id, add), onMenu: (id, e) => this.objectMenu(id, e) });
      this.scanned = '';
      this.v3.style = this.s.style;
      this.theme();
    }
    return this.v3;
  }

  /** Draws every part of the page again. */
  parts() { this.bar(); this.tools(); this.leftPanel(); this.rightPanel(); this.lower(); this.status(); this.arrange(); }

  arrange() {
    const home = this.view === 'start';
    root.dataset.view = this.view;
    $('#start').hidden = !home; $('#site').hidden = !home; $('#work').hidden = home;
    if (home) this.showSite(); else this.site?.run(false); $('#tools').hidden = home;
    $('#left').hidden = !this.s.left; $('#right').hidden = !this.s.right; $('#lower').hidden = !this.s.bottom;
    for (const p of ['left', 'right', 'bottom']) { const b = $(`[data-act="panel-${p}"]`); b.classList.toggle('on', this.s[p]); b.hidden = home; }
    $('#plan').hidden = this.view === '3d'; $('#three').hidden = this.view === 'plan' || home;
    $('#doc').title = this.path ?? '';
    $('#doc').textContent = home ? '' : `${this.state.name || L('이름 없음', 'Untitled')}${this.saved ? '' : ' •'}`;
    if (this.view === '3d' || this.view === 'split') this.threeD().resize();
    this.plan.draw();
  }

  /** The building site behind the start page. Without 3D the page has its plain colour. */
  showSite() {
    if (this.site === undefined) {
      try { this.site = new Site($('#site')); this.site.theme(this.colours.colors, this.colours.dark); } catch { this.site = null; }
    }
    this.site?.cover($('#start').scrollTop > 420);
    this.site?.run(true);
  }

  bar() {
    const m = this.model;
    const views = [['view-plan', 'plan', '평면', 'Plan', 'plan'], ['view-3d', 'cube', '3D', '3D', '3d'], ['view-split', 'split', '나란히', 'Both', 'split']];
    $('#bar').innerHTML = `<span class="group">${button('new', 'file', L('새로 만들기', 'New'))}${button('open', 'open', L('열기', 'Open'))}${button('save', 'save', L('저장', 'Save'))}</span><span class="group">${button('undo', 'undo', L('실행 취소', 'Undo'), { text: false, off: !this.state.undo, tip: `${L('실행 취소', 'Undo')} (Ctrl+Z)` })}${button('redo', 'redo', L('다시 실행', 'Redo'), { text: false, off: !this.state.redo, tip: `${L('다시 실행', 'Redo')} (Ctrl+Y)` })}</span><span class="group">${views.map(([a, g, k, e, v]) => button(a, g, L(k, e), { on: this.view === v })).join('')}</span><span class="grow"></span><span class="group">${button('ai', 'ai', L('AI로 설계', 'Design with AI'), { cls: 'primary' })}<button type="button" class="btn pick" data-act="models" title="${L('사용할 AI 모델', 'AI model in use')}">${icon(m ? 'link' : 'home')}<span>${esc(m ? `${m.name}${m.model ? ` · ${m.model}` : ''}` : L('AI 없이 (내장 규칙)', 'No AI (built-in rules)'))}</span>${icon('down')}</button></span><span class="group">${button('theme', 'palette', L('테마', 'Theme'), { text: false })}<button type="button" class="btn" data-act="language" title="${L('Switch to English', '한국어로 바꾸기')}" aria-label="${L('English', '한국어')}">${switchFlag(lang())}</button>${button('settings', 'gear', L('설정', 'Settings'), { text: false })}${button('about', 'info', L('정보', 'About'), { text: false })}</span>`;
  }

  tools() {
    const [, , , , list] = TABS.find((t) => t[0] === this.tab);
    const t = TOOLS[this.tool];
    const types = t && this.typesOf(t[3]);
    $('#tools').innerHTML = `<div class="tabs" role="tablist">${TABS.map(([id, g, k, e]) => `<button type="button" role="tab" aria-selected="${id === this.tab}" class="${id === this.tab ? 'on' : ''}" data-act="tools-${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}</div><div class="row">${button('tool-', 'select', L('선택', 'Select'), { cls: 'tall', on: !this.tool, tip: `${L('선택', 'Select')} (Esc)` })}<i class="line"></i>${list.map((id) => (id[0] === '!' ? button(id.slice(1), COMMANDS[id.slice(1)][0], L(...COMMANDS[id.slice(1)].slice(1)), { cls: 'tall', on: id === '!colours' && Boolean(this.coloured) }) : button(`tool-${id}`, TOOLS[id][0], toolName(id), { cls: 'tall', on: this.tool === id, tip: `${toolName(id)}${TOOLS[id][5] ? ` (${TOOLS[id][5]})` : ''}` }))).join('')}<i class="line"></i>${types?.length ? `<label class="field"><span>${L('유형', 'Type')}</span><select data-type>${types.map((x) => `<option value="${x.id}" ${x.id === this.typeOf(t[3]) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}${t ? edit.fields(this) : ''}</div>`;
  }

  typesOf(cat) { return cat === 'asset' ? [...this.state.components.map((c) => ({ id: c.id, name: c.name })), ...this.lib.assets.map((a) => ({ id: a.id, name: nameOf(a) }))] : this.state.types.filter((t) => t.cat === cat).map((t) => ({ id: t.id, name: this.typeName(t) })); }
  typeOf(cat) { return this.types[cat] ?? this.typesOf(cat)[0]?.id ?? ''; }
  /** Built-in types are named in Korean; in English their material and size say as much. */
  typeName(t) {
    if (lang() === 'ko') return t.name;
    const c = nameOf(this.lib.categories.find((x) => x.id === t.cat)).replace(/s$/, '');
    const layers = t.layers ?? [];
    const what = layers.length ? `${nameOf(this.lib.materials.find((m) => m.id === layers[0].material))} ${layers.reduce((a, l) => a + l.t, 0)}` : t.id.replace(/^\w+-/, '').replace(/-/g, ' ');
    return /[가-힣]/.test(t.name) ? `${c}: ${what}` : t.name;
  }

  leftPanel() {
    const tabs = [['browser', 'table', '탐색기', 'Project'], ['library', 'asset', '라이브러리', 'Library']];
    const head = `<div class="tabs">${tabs.map(([id, g, k, e]) => `<button type="button" class="${id === this.left ? 'on' : ''}" data-act="tab-${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}</div>`;
    if (this.left === 'library') {
      const q = this.search.toLowerCase();
      const groups = this.lib.groups.map((g) => [g, this.lib.assets.filter((a) => a.group === g.id && (!q || `${a.ko} ${a.en}`.toLowerCase().includes(q)))]).filter((g) => g[1].length);
      $('#left').innerHTML = `${head}<label class="search">${icon('search')}<input type="search" data-search placeholder="${L('가구·비품 찾기', 'Find a piece')}" value="${esc(this.search)}"></label><div class="scroll"><h3>${L('내 부품', 'My components')}${button('component', 'plus', L('부품 만들기', 'Make a component'), { text: false, cls: 'bare' })}</h3><div class="pieces">${this.state.components.filter((c) => !q || c.name.toLowerCase().includes(q)).map((c) => `<button type="button" draggable="true" class="piece ${this.tool === 'asset' && this.typeOf('asset') === c.id ? 'on' : ''}" data-piece="${esc(c.id)}" title="${esc(c.name)}"><canvas data-component="${esc(c.id)}" width="96" height="72"></canvas><span>${esc(c.name)}</span></button>`).join('')}</div>${groups.map(([g, list]) => `<h3>${esc(nameOf(g))} <small>${list.length}</small></h3><div class="pieces">${list.map((a) => `<button type="button" draggable="true" class="piece ${this.tool === 'asset' && this.typeOf('asset') === a.id ? 'on' : ''}" data-piece="${a.id}" title="${esc(nameOf(a))} ${a.size.join(' × ')} mm">${this.sketch(a)}<span>${esc(nameOf(a))}</span></button>`).join('')}</div>`).join('') || `<p class="empty">${L('찾는 것이 없습니다.', 'Nothing found.')}</p>`}</div>`;
      return;
    }
    const levels = [...this.state.levels].reverse();
    const item = (act, g, label, on, extra = '') => `<div class="item ${on ? 'on' : ''}"><button type="button" data-act="${esc(act)}">${icon(g)}<span>${esc(label)}</span></button>${extra}</div>`;
    const d = this.drawing;
    $('#left').innerHTML = `${head}<div class="scroll"><h3>${L('평면도', 'Floor plans')}${button('level-add', 'plus', L('레벨 추가', 'Add a level'), { text: false, cls: 'bare' })}</h3>${levels.map((l) => item(`level-${l.id}`, 'plan', l.name, d.kind === 'plan' && l.id === this.level, `<input type="number" step="100" data-level="${l.id}" value="${l.z}" aria-label="${L('높이', 'Height')} ${esc(l.name)}">`)).join('')}<h3>${L('입면도', 'Elevations')}</h3>${[['south', '남측', 'South'], ['north', '북측', 'North'], ['east', '동측', 'East'], ['west', '서측', 'West']].map(([id, k, e]) => item(`elevation-${id}`, 'elevation', L(k, e), d.kind === 'elevation' && d.side === id)).join('')}<h3>${L('단면도', 'Sections')}${button('tool-section', 'plus', L('단면 추가', 'Add a section'), { text: false, cls: 'bare' })}</h3>${this.state.views.filter((v) => v.kind === 'section').map((v) => item(`section-${v.id}`, 'section', v.name, d.id === v.id, button(`drop-${v.id}`, 'trash', L('지우기', 'Delete'), { text: false, cls: 'bare' }))).join('') || `<p class="empty">${L('‘단면’ 도구로 평면에 선을 그으세요.', 'Draw a line in the plan with the Section tool.')}</p>`}${this.group([['camera', 'camera']], L('카메라 뷰', 'Camera views'), 'camera', item)}${this.group([['callout', 'callout'], ['draft', 'draft'], ['legend', 'legend']], L('확대·상세·범례', 'Callouts, details, legends'), 'draft', item)}${this.group([['sheet', 'sheet']], L('시트', 'Sheets'), 'sheet', item)}${this.group([['script', 'script']], L('스크립트', 'Scripts'), 'script', item)}<h3>${L('보이는 부재', 'Shown in 3D')}</h3>${item('only', 'eye', L('이 층만 보기', 'This level only'), this.onlyLevel)}${this.lib.categories.filter((c) => this.state.count[c.id]).map((c) => `<label class="check"><input type="checkbox" data-cat="${c.id}" ${this.hidden.has(c.id) ? '' : 'checked'}><span>${esc(nameOf(c))}</span><small>${this.state.count[c.id]}</small></label>`).join('')}</div>`;
  }

  /** Kept views of some kinds in the project panel. */
  group(kinds, title, add, item) {
    const list = this.state.views.filter((v) => kinds.some((k) => k[0] === v.kind));
    return `<h3>${title}${button(add, 'plus', L('추가', 'Add'), { text: false, cls: 'bare' })}</h3>${list.map((v) => item(`saved-${v.id}`, kinds.find((k) => k[0] === v.kind)[1], v.kind === 'sheet' ? `${v.number} ${v.name}` : v.name, this.drawing.id === v.id, button(`drop-${v.id}`, 'trash', L('지우기', 'Delete'), { text: false, cls: 'bare' }))).join('')}`;
  }

  /** A little front picture of a piece, drawn from its solids. */
  sketch(a) {
    this.sketches ??= new Map();
    if (!this.sketches.has(a.id)) this.sketches.set(a.id, null);
    return `<canvas data-sketch="${a.id}" width="96" height="72"></canvas>`;
  }
  paintSketches() {
    for (const c of document.querySelectorAll('canvas[data-sketch]')) {
      const id = c.dataset.sketch;
      if (!this.sketches.get(id)) this.sketches.set(id, forms.sketchTris(this, scene({ id }, 'asset')));
      forms.paintTris(c, this.sketches.get(id));
    }
    for (const c of document.querySelectorAll('canvas[data-component]')) forms.paintTris(c, forms.sketchTris(this, scene({ component: this.state.components.find((x) => x.id === c.dataset.component) }, 'previewComponent')));
  }

  rightPanel() {
    const box = $('#right');
    const ids = [...this.selected];
    const got = ids.length ? ask('get', { ids: ids.slice(0, 200) }) : [];
    if (!got.length) {
      const i = this.state.info;
      box.innerHTML = `<div class="tabs"><b>${icon('info')}<span>${L('프로젝트', 'Project')}</span></b></div><div class="scroll"><label class="field"><span>${L('이름', 'Name')}</span><input data-info="name" value="${esc(this.state.name)}"></label>${[['client', '건축주', 'Client'], ['address', '주소', 'Address'], ['author', '작성자', 'Author'], ['number', '도면 번호', 'Number']].map(([k, a, b]) => `<label class="field"><span>${L(a, b)}</span><input data-info="${k}" value="${esc(i[k] ?? '')}"></label>`).join('')}<p class="empty">${L('부재를 누르면 속성이 여기에 나옵니다.', 'Click an element to see its properties here.')}</p></div>`;
      return;
    }
    const e = got[0];
    const cat = this.lib.categories.find((c) => c.id === e.elem.cat);
    const same = got.every((g) => g.elem.cat === e.elem.cat);
    const values = same ? Object.keys(e.values).filter((k) => got.every((g) => k in g.values)) : [];
    const val = (k) => (got.every((g) => g.values[k] === e.values[k]) ? +e.values[k].toFixed(2) : '');
    const types = same ? this.typesOf(e.elem.cat) : [];
    const fact = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
    box.innerHTML = `<div class="tabs"><b>${icon(TOOLS[e.elem.cat]?.[0] ?? 'asset')}<span>${same ? esc(nameOf(cat)) : L('여러 종류', 'Several kinds')}${got.length > 1 ? ` (${ids.length})` : ` #${e.elem.id}`}</span></b></div><div class="scroll">${types.length ? `<label class="field"><span>${L('유형', 'Type')}</span><select data-key="ty">${types.map((t) => `<option value="${t.id}" ${got.every((g) => g.elem.ty === t.id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` : ''}${e.elem.cat === 'room' ? ['name', 'number'].map((k) => `<label class="field"><span>${column(k)}</span><input data-key="${k}" value="${esc(e.elem.p[k] ?? '')}"></label>`).join('') : ''}${values.map((k) => { const f = e.elem.p['=']?.[k]; return `<label class="field ${f ? 'tied' : ''}" ${f ? `title="${esc(f)}"` : ''}><span>${f ? '<i>ƒ</i> ' : ''}${esc(param(k))}</span><input type="number" step="any" data-key="${k}" value="${val(k)}" ${f ? 'readonly' : ''}></label>`; }).join('')}${forms.extras(this, got, same)}<dl>${e.length > 1 ? fact(L('길이', 'Length'), `${(got.reduce((a, g) => a + g.length, 0) / 1000).toFixed(2)} m`) : ''}${e.area > 1 ? fact(L('면적', 'Area'), `${(got.reduce((a, g) => a + g.area, 0) / 1e6).toFixed(2)} m²`) : ''}${e.volume > 1 ? fact(L('체적', 'Volume'), `${(got.reduce((a, g) => a + g.volume, 0) / 1e9).toFixed(3)} m³`) : ''}${e.elem.cat === 'terrain' ? ((w) => fact(L('절토', 'Cut'), `${w[0].toFixed(1)} m³`) + fact(L('성토', 'Fill'), `${w[1].toFixed(1)} m³`))(ask('earthwork', { ids })) : ''}</dl><div class="stack">${forms.fitting(this, got).map(([a, g, k, x]) => button(a, g, L(k, x))).join('')}${button('copy', 'copy', L('복사', 'Copy'))}${button('up', 'up', L('위층으로 복사', 'Copy to the level above'))}${button('array', 'array', L('배열…', 'Array…'))}${button('rotate', 'rotate', L('90° 돌리기', 'Turn 90°'))}${button('mirror', 'mirror', L('좌우 대칭 복사', 'Mirrored copy'))}${button('delete', 'trash', L('지우기', 'Delete'))}</div></div>`;
  }

  lower() {
    const box = $('#lower');
    box.style.height = `${this.s.tall ?? 230}px`;
    if (!this.s.bottom) { box.innerHTML = ''; return; }
    const tabs = [['check', 'problems', '문제', 'Problems'], ['schedule', 'table', '일람표', 'Schedules'], ['analysis', 'analysis', '구조', 'Structure'], ['energy', 'energy', '에너지', 'Energy'], ['spaces', 'spaces', '실 부하', 'Room loads'], ['ratios', 'ratios', '면적', 'Areas'], ['issues', 'issues', '이슈', 'Issues'], ['versions', 'compare', '버전 비교', 'Versions']];
    const head = `<div class="tabs">${tabs.map(([id, g, k, e]) => `<button type="button" class="${id === this.bottom ? 'on' : ''}" data-act="${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}`;
    const panel = { check: () => this.review.panel(), schedule: tables.panel, analysis: studies.analysisPanel, energy: studies.energyPanel, spaces: studies.spacesPanel, ratios: studies.ratiosPanel, issues: exchange.issuesPanel, versions: exchange.versionsPanel }[this.bottom] ?? tables.panel;
    const at = this.drawn === this.bottom ? $('.scroll', box)?.scrollTop ?? 0 : 0;
    box.innerHTML = `${head}</div><div class="scroll">${panel(this)}</div>`;
    this.drawn = this.bottom;
    $('.scroll', box).scrollTop = at;
  }

  table() {
    const t = ask('schedule', { cat: this.scheduleOf });
    const material = (id) => nameOf(this.lib.materials.find((m) => m.id === id)) || id;
    const rows = t.rows.map((r) => r.map((v, i) => (t.columns[i] === 'material' ? material(v) : t.columns[i] === 'type' ? this.englishType(v) : t.columns[i] === 'host' ? nameOf(this.lib.categories.find((c) => c.id === v)) : t.columns[i] === 'use' ? tables.USES[v] ? L(...tables.USES[v]) : v : t.columns[i] === 'fitting' ? { elbow: L('엘보', 'Elbow'), tee: L('티', 'Tee') }[v] ?? v : v)));
    return { head: t.columns.map(column), rows, numeric: t.columns.map((c) => !['type', 'level', 'name', 'number', 'material', 'host', 'bar', 'fitting', 'size', 'circuit', 'use', 'mark', 'keynote', 'text', 'assembly'].includes(c)) };
  }
  englishType(name) { if (lang() === 'ko') return name; const t = this.state.types.find((x) => x.name === name); return t ? this.typeName(t) : nameOf(this.lib.assets.find((a) => a.ko === name)) || name; }

  status() {
    const n = Object.values(this.state.count).reduce((a, b) => a + b, 0);
    const t = this.tool && this.tool !== 'asset' ? TOOLS[this.tool] : null;
    const help = !this.tool ? L('누르면 선택, 끌면 이동합니다. 휠로 확대합니다.', 'Click to choose, drag to move. The wheel zooms.') : { chain: L('점을 차례로 누르세요. Esc 로 끝냅니다. Shift 는 수평·수직.', 'Click points in turn, Esc ends. Shift keeps it straight.'), box: L('마주 보는 두 모서리를 누르세요.', 'Click two opposite corners.'), area: L('외곽을 차례로 누르고 Enter 로 닫으세요.', 'Click the outline in turn, Enter closes it.'), open: L('점을 차례로 누르고 Enter 로 끝내세요.', 'Click points in turn, Enter ends.'), line: L('시작점과 끝점을 누르세요.', 'Click the start and the end.'), hosted: L('벽 위를 누르세요.', 'Click on a wall.'), host: this.tool === 'joint' ? L('보의 끝이나 기둥을 누르세요.', 'Click the end of a beam, or a column.') : L('기둥, 보, 기초, 벽, 바닥을 누르세요.', 'Click a column, beam, footing, wall or floor.'), arc: L('시작점, 끝점, 휜 정도를 차례로 누르세요.', 'Click the start, the end, and how far it bows.'), spot: L('지형 위의 점을 누르세요.', 'Click a point on the terrain.'), text: L('글을 놓을 자리를 누르세요.', 'Click where the text goes.'), tag: L('태그를 달 부재를 누르세요.', 'Click the element to tag.'), any: L('점 하나, 선의 두 점, 또는 면의 외곽을 누르고 Enter 로 끝내세요.', 'Click a point, the ends of a line, or an outline, then Enter.'), on: L('매스, 자유 형상, 지붕을 누르세요.', 'Click a mass, a free form or a roof.'), three: L('꼭짓점, 그리고 두 방향의 점을 누르세요.', 'Click the corner, then a point on each side.'), curve: L('곡선 벽을 누르세요.', 'Click a curved wall.'), pair: L('가리킬 점과 글을 놓을 자리를 누르세요.', 'Click the point, then where the text goes.'), edit: L(...(edit.HELP[this.tool] ?? ['', ''])), place: { way: L('어디서 나가는지 누르세요. 가장 가까운 계단이나 바깥문까지 잽니다.', 'Click where the way starts. It leads to the nearest stair or outside door.'), slope: L('바닥, 지붕, 경사로 위를 누르세요.', 'Click on a floor, roof or ramp.') }[this.tool] ?? L('바닥 위의 점을 누르세요.', 'Click a point on the floor.') }[t?.[4]] ?? L('놓을 자리를 누르세요. R 로 돌립니다.', 'Click where it goes. R turns it.');
    $('#status').innerHTML = this.view === 'start' ? `<span>${L('예제', 'Examples')} ${this.lib.samples.length}</span><span class="grow"></span><span>V${VERSION}</span>` : `<span>${esc(help)}</span><span class="grow"></span>${live.badge()}${this.review.badge()}<span id="at"></span><span>${this.selected.size ? L(`${this.selected.size}개 선택`, `${this.selected.size} chosen`) : ''}</span><span>${L(`부재 ${n.toLocaleString()}개`, `${n.toLocaleString()} elements`)}</span><span>V${VERSION}</span>`;
    if (!$('#at')) $('#status').insertAdjacentHTML('beforeend', '<span id="at" hidden></span>');
  }

  // ───────────── changes

  /** Runs a change, shows what went wrong, and draws everything that follows from it. */
  do(fn) {
    try { const r = fn(); this.changed(); return r; } catch (e) { say(problem(e), true); return null; }
  }
  changed({ fit = false, saved = false, quiet = false } = {}) {
    this.state = ask('state');
    this.materials();
    this.review.touch();
    if (!quiet) live.changed(this);
    this.saved = saved;
    const { ids } = { ids: [...this.selected] };
    if (ids.length) { const there = new Set(ask('get', { ids }).map((g) => g.elem.id)); this.selected = new Set(ids.filter((i) => there.has(i))); }
    if (!this.state.levels.some((l) => l.id === this.level)) this.level = (this.state.levels.find((l) => l.z >= 0) ?? this.state.levels[0]).id;
    this.redraw(fit);
    this.bar(); this.leftPanel(); this.after(); this.rightPanel(); this.lower(); this.status(); this.arrange();
    $('#ways')?.renew();
    if (live.live()) live.show(this);
    this.tutorial.changed();
  }
  /** The project can bring its own materials. */
  materials() {
    const now = JSON.stringify(this.state.materials);
    if (now === this.known) return;
    this.known = now;
    this.lib.materials = this.state.materials;
    this.v3?.setMaterials(this.lib.materials);
    this.sketches?.clear();
  }
  after() { if (this.left === 'library' && this.s.left) this.paintSketches(); }
  redraw(fit = false) {
    if (this.drawing.id && !this.state.views.some((x) => x.id === this.drawing.id)) this.drawing = { kind: 'plan' };
    const shapes = ask('drawing', { view: this.viewSpec(), look: this.look });
    const flat = this.flat;
    // Drawing snaps to the ends of the walls and to the grid lines.
    this.plan.ends = flat ? this.corners() : [];
    let legend;
    [this.plan.tones, legend] = docs.roomColours(this);
    this.plan.sketch = !flat;
    this.plan.show(shapes, flat);
    $('#key')?.remove();
    if (legend.length) $('#plan').insertAdjacentHTML('beforeend', `<div id="key" class="legend">${legend.map(([t, n]) => `<span><i style="background:${t}"></i>${esc(n)}</span>`).join('')}</div>`);
    if (fit) this.plan.fit();
    if (this.view === '3d' || this.view === 'split') this.model3d(fit);
    else this.stale = true;
  }
  /** A view of a level, where the building itself can be drawn. */
  get flat() { return this.drawing.kind === 'plan' || this.drawing.kind === 'callout'; }
  viewSpec() {
    const d = this.drawing;
    return d.kind === 'plan' ? { kind: 'plan', level: this.level, ...(this.under ? { under: this.under } : {}) } : d.kind === 'elevation' ? { kind: 'elevation', side: d.side, id: `e-${d.side}` } : this.state.views.find((x) => x.id === d.id);
  }
  corners() { return this.state.grids.flatMap((g) => [g.a, g.b]).concat(ask('ends', { level: this.level })); }
  model3d(fit = false) {
    const v = this.threeD();
    v.load({ hide: [...this.hidden], only: this.onlyLevel ? this.level : undefined, look: this.look, tint: this.tint ?? undefined, box: this.cut ?? undefined, explode: this.explode, apart: this.apart });
    const scans = JSON.stringify(this.state.clouds);
    if (scans !== this.scanned) { this.scanned = scans; v.setScans(this.state.clouds.map((c) => ({ id: c.id, bytes: bytes('scanPoints', { id: c.id }) }))); }
    this.stale = false;
    this.mark();
    // Until something stands in the view, there is nothing to look at.
    if (fit || !v.seen) { v.resize(); v.look(); v.seen = Boolean(v.box && !v.box.isEmpty()); }
  }
  mark() {
    if (this.v3 && !this.stale) this.v3.mark(this.selected.size && this.selected.size <= 300 ? ask('get', { ids: [...this.selected] }).map((g) => g.bounds).filter(Boolean) : [], getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    this.plan.draw();
  }
  pick(id, add) {
    if (!add) this.selected.clear();
    if (id) {
      const on = !this.selected.has(id);
      // A group is taken as a whole.
      for (const i of new Set([id, ...ask('mates', { ids: [id] })])) if (on) this.selected.add(i); else this.selected.delete(i);
    }
    this.rightPanel(); this.status(); this.mark(); live.moved(this);
  }

  /** Chooses elements and brings them into view. */
  find(ids) {
    this.selected = new Set(ids);
    const g = ask('get', { ids }).find((q) => q.bounds);
    if (g) {
      if (g.elem.level && g.elem.level !== this.level) { this.level = g.elem.level; this.drawing = { kind: 'plan' }; this.redraw(); this.leftPanel(); }
      this.plan.origin = [0, 1].map((k) => (g.bounds[0][k] + g.bounds[1][k]) / 2);
      this.plan.scale = Math.max(this.plan.scale, 0.05);
    }
    this.rightPanel(); this.status(); this.mark(); live.moved(this);
  }
  setTool(t) {
    this.tool = this.tool === t ? '' : t;
    this.plan.draft = [];
    this.from = null;
    this.plan.rect = TOOLS[t]?.[4] === 'box';
    this.plan.arc = TOOLS[t]?.[4] === 'arc';
    this.turn = 0;
    if (this.tool) {
      this.selected.clear();
      if (!this.flat && !NOTES.includes(t)) { this.drawing = { kind: 'plan' }; this.redraw(true); }
      if (this.view === '3d') this.show('plan');
    }
    if (this.tool && this.tool !== 'asset' && !TABS.find((x) => x[0] === this.tab)[4].includes(t)) this.tab = TABS.find((x) => x[4].includes(t))[0];
    this.tools(); this.leftPanel(); this.after(); this.rightPanel(); this.status(); this.mark();
  }

  note(kind, path, p = {}, host) {
    const view = this.drawing.kind === 'plan' ? '' : this.viewSpec().id;
    return this.do(() => ask('add', { elem: { cat: 'note', ty: '', level: this.level, path, host, p: { kind, ...(view ? { view } : {}), ...p } } }));
  }
  add(cat, path, extra = {}) { return this.do(() => ask('add', { elem: { cat, ty: this.typeOf(cat), level: this.level, path, ...extra } })); }
  /** What a new element needs to know beyond its shape. */
  defaults(cat) {
    const i = this.state.levels.findIndex((l) => l.id === this.level);
    const h = this.state.levels[i + 1] ? this.state.levels[i + 1].z - this.state.levels[i].z : 3000;
    return { p: { wall: { height: h - 200 }, curtain: { height: h - 200 }, column: { height: h }, stair: { height: h }, brace: { height: h }, roof: { offset: h - 200 }, room: { name: L('실', 'Room'), number: String((this.state.count.room ?? 0) + 1) }, beam: { offset: h }, joists: { offset: h }, truss: { offset: h }, shaft: { height: Math.max(0, this.state.levels.at(-1).z - (this.state.levels[i]?.z ?? 0)) + 3000 }, lot: { maxCoverage: 60, maxRatio: 200 }, area: { use: edit.value(this, 'use'), name: L('면적', 'Area') }, load: { fx: 0, fy: 0, fz: -Math.abs(edit.value(this, 'fz') || 0), case: edit.value(this, 'case') }, form: this.tool === 'sweep' ? { form: 'sweep' } : { height: 3000, ...(edit.value(this, 'form') ? { form: edit.value(this, 'form') } : {}) } }[cat] ?? {} };
  }

  click(p, hit, raw = p) {
    if (this.tool === 'asset') { this.add('asset', [p], { p: { rot: this.turn ?? 0 } }); return; }
    const [, , , cat, how] = TOOLS[this.tool];
    const d = this.plan.draft;
    if (how === 'edit') { edit.press(this, raw, this.plan.at(raw, edit.THROUGH)); return; }
    if (how === 'on') { if (['mass', 'form', 'roof'].includes(hit?.cat)) { this.add(cat, [], { host: hit.id, level: ask('get', { ids: [hit.id] })[0].elem.level }); } else say(L('매스, 자유 형상, 지붕을 누르세요.', 'Click a mass, a free form or a roof.'), true); return; }
    if (how === 'curve') { const w = this.plan.at(raw, edit.THROUGH); if (w?.cat === 'wall' && ask('get', { ids: [w.id] })[0].elem.p.bulge) this.note(edit.value(this, 'what'), [], {}, w.id); else say(L('곡선 벽을 누르세요.', 'Click a curved wall.'), true); return; }
    if (how === 'place') { this.place(p); return; }
    if (how === 'hosted') { const w = this.wallAt(p); if (w) this.add(cat, [p], { host: w }); else say(L('벽 위를 누르세요.', 'Click on a wall.'), true); return; }
    if (how === 'host') {
      if (!(cat === 'joint' ? ['beam', 'column'] : ['column', 'beam', 'foundation', 'wall', 'floor']).includes(hit?.cat)) { say(cat === 'joint' ? L('보의 끝이나 기둥을 누르세요.', 'Click the end of a beam, or a column.') : L('기둥, 보, 기초, 벽, 바닥을 누르세요.', 'Click a column, beam, footing, wall or floor.'), true); return; }
      const o = ask('get', { ids: [hit.id] })[0].elem;
      const far = hit.cat === 'beam' && Math.hypot(o.path[1][0] - p[0], o.path[1][1] - p[1]) < Math.hypot(o.path[0][0] - p[0], o.path[0][1] - p[1]);
      this.add(cat, [], { host: hit.id, level: o.level, ...(cat === 'joint' ? { ty: hit.cat === 'column' ? 'j-base' : this.typeOf(cat) === 'j-base' ? 'j-end' : this.typeOf(cat), p: { end: far ? 1 : 0 } } : {}) });
      return;
    }
    if (how === 'spot') { forms.ground(this, 'spot', [p]); return; }
    if (how === 'text') { form({ id: 'text', icon: 'text', title: L('문자', 'Text'), fields: [{ k: 'text', label: L('글', 'Text'), type: 'area' }] }).then((v) => { if (v?.text.trim()) this.note('text', [p], { text: v.text.trim() }); }); return; }
    if (how === 'tag') { if (hit && hit.cat !== 'note' && hit.cat !== 'grid') this.note('tag', [[p[0] + 600, p[1] + 600]], {}, hit.id); else say(L('태그를 달 부재를 누르세요.', 'Click the element to tag.'), true); return; }
    if (how === 'point') { this.add(cat, [p], this.defaults(cat)); return; }
    if (d.length && how !== 'box' && Math.hypot(d.at(-1)[0] - p[0], d.at(-1)[1] - p[1]) < 1) { this.finishDraft(); return; }
    d.push(p);
    if (how === 'pair' && d.length === 1) this.from = { id: hit?.id && !edit.THROUGH.includes(hit.cat) ? hit.id : undefined };
    if (d.length === 2 && how === 'pair') {
      const [host, key] = [this.from?.id, this.tool === 'keynote' ? edit.value(this, 'key') : ''];
      if (this.tool === 'keynote' && !key && !host) { d.splice(0); say(L('부재를 가리키거나, 도구 줄에서 번호를 고르세요.', 'Point at an element, or choose a key in the tool row.'), true); this.plan.draw(); return; }
      this.note(this.tool, d.splice(0), key ? { text: key } : {}, this.tool === 'keynote' ? host : undefined);
    } else if (d.length === 3 && how === 'three') this.note('angle', d.splice(0));
    else if (d.length === 2 && how === 'box') {
      const [a, b] = d.splice(0);
      if (a[0] === b[0] || a[1] === b[1]) return;
      if (this.tool === 'callout') { this.keepView({ kind: 'callout', name: L(`확대 ${this.state.views.filter((v) => v.kind === 'callout').length + 1}`, `Callout ${this.state.views.filter((v) => v.kind === 'callout').length + 1}`), level: this.level, crop: [a, b] }); return; }
      const c = [[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])], [Math.min(a[0], b[0]), Math.max(a[1], b[1])]];
      this.do(() => ask('many', { elems: c.map((q, i) => ({ cat, ty: this.typeOf(cat), level: this.level, path: [q, c[(i + 1) % 4]], p: { ...this.defaults(cat).p, flip: true } })) }));
    } else if (d.length === 2 && how === 'chain') {
      const [a, b] = d.splice(0);
      d.push(b);
      this.add(cat, [a, b], this.defaults(cat));
    } else if (d.length === 3 && how === 'arc') {
      const [a, b, c] = d.splice(0);
      const x = this.defaults(cat);
      this.add(cat, [a, b], { ...x, p: { ...x.p, bulge: Math.round(bulge(a, b, c)) } });
    } else if (d.length === 2 && how === 'line') {
      const [a, b] = d.splice(0);
      if (this.tool.startsWith('route')) this.do(() => ask('route', { elem: { cat, ty: this.typeOf(cat), level: this.level, path: [a, b] } }));
      else if (cat) this.add(cat, [a, b], this.defaults(cat));
      else if (this.tool === 'grid') this.do(() => ask('grid', { a, b }));
      else this.keepView({ kind: 'section', name: L(`단면 ${this.state.views.filter((v) => v.kind === 'section').length + 1}`, `Section ${this.state.views.filter((v) => v.kind === 'section').length + 1}`), a, b, depth: 15000 });
    } else if (how === 'area' && d.length > 3 && Math.hypot(d[0][0] - p[0], d[0][1] - p[1]) < 1) { d.pop(); this.finishDraft(); }
    this.plan.draw();
  }
  /** Tools that need one place. */
  place(p) {
    if (this.tool === 'floorspot') { forms.floorPoint(this, p); return; }
    if (this.tool === 'slope') { this.note('slope', [p]); return; }
    let w;
    try { w = ask('way', { level: this.level, at: p }); } catch (e) { this.fail(e); return; }
    const color = '#d2463c';
    const mid = w.path[Math.floor(w.path.length / 2)];
    this.do(() => ask('many', { elems: [{ cat: 'note', ty: '', level: this.level, path: w.path, p: { kind: 'line', color } }, { cat: 'note', ty: '', level: this.level, path: [[mid[0], mid[1] + 500]], p: { kind: 'text', text: `${(w.length / 1000).toFixed(1)} m`, color } }] }));
  }
  wallAt(p) {
    const reach = 400;
    let best = null;
    for (const w of ask('walls', { level: this.level })) {
      for (let i = 0; i + 1 < w.path.length; i++) {
      const [a, b] = [w.path[i], w.path[i + 1]];
      const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l));
      const far = Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]);
      if (far < reach && (!best || far < best.far)) best = { id: w.id, far };
      }
    }
    return best?.id;
  }
  finishDraft() {
    const [how, cat] = [TOOLS[this.tool]?.[4], TOOLS[this.tool]?.[3]];
    const d = this.plan.draft.splice(0);
    if (this.tool === 'pad') { if (d.length > 2) forms.ground(this, 'pad', d); } else if (cat === 'note') { if (d.length > (how === 'area' ? 2 : 1)) this.note(this.tool === 'pen' ? 'line' : this.tool, d, this.tool === 'dim' ? { off: 800 } : {}); } else if (how === 'area' && d.length > 2) this.add(cat, d, this.defaults(cat));
    else if (how === 'any' && d.length) {
      // A load drawn on a beam acts where the beam is, not on the floor of the storey.
      const under = this.plan.at(d[0], [...edit.THROUGH, 'column', 'floor', 'load']);
      const at = ['beam', 'joists', 'truss'].includes(under?.cat) ? ask('get', { ids: [under.id] })[0].values.offset : 0;
      const x = this.defaults(cat);
      this.add(cat, d, { ...x, p: { ...x.p, ...(at ? { offset: at } : {}) } });
    } else if (how === 'open' && d.length > 1) this.add(cat, d, this.defaults(cat));
    this.plan.draw();
  }
  keepView(v) {
    this.do(() => ask('views', { views: [...this.state.views, { id: `v${Date.now().toString(36)}${this.state.views.length}`, ...v }] }));
    if (this.tool) this.setTool(this.tool);
    this.run(`saved-${this.state.views.at(-1).id}`);
  }

  // ───────────── views and files

  show(view) {
    this.view = view;
    if (view !== 'start' && view !== 'plan' && (this.stale || !this.v3)) { this.arrange(); this.model3d(!this.v3?.seen); }
    this.bar(); this.status(); this.arrange();
    this.tutorial.changed();
  }
  opened(view = 'split') {
    this.path = null;
    this.selected.clear();
    this.tool = '';
    Object.assign(this, { under: 0, cut: null, explode: 0, apart: 0, versions: null, from: null });
    this.hidden = new Set(this.lib.categories.filter((c) => c.id === 'room').map((c) => c.id));
    this.onlyLevel = false;
    this.drawing = { kind: 'plan' };
    this.look = this.plain();
    Object.assign(this, { tint: null, tinted: false, analysis: null, energy: null, coloured: '' });
    this.review.reset();
    for (const id of ['sun', 'walk', 'ways', 'cut']) $(`#${id} [data-off]`)?.click();
    this.base = share.text();
    this.state = ask('state');
    this.level = (this.state.levels.find((l) => l.z >= 0) ?? this.state.levels[0]).id;
    this.view = view;
    if (this.v3) this.v3.seen = false;
    this.arrange();
    this.changed({ fit: true, saved: true });
    this.tools();
  }
  async leave() {
    if (live.live()) {
      if (!(await confirm(L('함께 작업', 'Working together'), L('방에서 나갑니다. 건물은 서버에 남아 있습니다. 계속할까요?', 'This leaves the room. The building stays on the server. Continue?'), L('나가기', 'Leave')))) return false;
      live.stop(this);
    }
    return this.saved || confirm(L('저장하지 않은 변경', 'Unsaved changes'), L('저장하지 않은 내용이 사라집니다. 계속할까요?', 'What was not saved will be lost. Continue?'), L('계속', 'Continue'));
  }
  async sample(id) {
    if (!(await this.leave())) return;
    say(L('건물을 만들고 있습니다…', 'Building…'));
    await new Promise((r) => setTimeout(r, 30));
    const s = this.lib.samples.find((x) => x.id === id);
    // The file in samples/; where it cannot be had the engine builds the same from its scheme.
    const text = await fetch(`./samples/${s.file}`).then((r) => (r.ok ? r.text() : ''), () => '');
    this.do(() => (text ? ask('open', { text, names: lang() }) : ask('sample', { id, names: lang() })));
    this.state = ask('state');
    if (lang() === 'en') ask('info', { name: this.lib.samples.find((s) => s.id === id).en });
    this.opened();
    say(this.state.name);
  }
  /** Hands a file to the user: a dialog in the desktop program, a download in a browser. */
  save(name, data, type) {
    if (desk.desktop) { desk.write(name, data).then((p) => { if (p) say(L(`저장했습니다: ${p}`, `Saved: ${p}`)); }, (e) => this.fail(e)); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  file(ext) { return `${(this.state.name || 'building').replace(/[\\/:*?"<>|]/g, '_')}.${ext}`; }
  /** The building itself. In the desktop program it goes back to where it came from. */
  async keepFile(anew = false) {
    const data = bytes('save');
    const text = share.text();
    if (desk.desktop) {
      try {
        const p = await desk.write(this.file('mbs'), data, anew ? null : this.path);
        if (!p) return;
        this.path = p;
        desk.invoke('remember_file', { path: p, keep: true });
        say(L(`저장했습니다: ${p}`, `Saved: ${p}`));
      } catch (e) { this.fail(e); return; }
    } else this.save(this.file('mbs'), data, 'application/json');
    this.base = text; this.saved = text === share.text(); this.arrange();
  }
  async open() {
    if (desk.desktop) { const p = await desk.pick().catch((e) => this.fail(e)); if (p) desk.openPath(this, p); return; }
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = '.mbs,.json,.ifc,.dxf';
    i.onchange = async () => { const f = i.files[0]; if (f) this.openFile(f.name, await f.text()); };
    i.click();
  }
  /** Any file the program knows, by its name. */
  async openFile(name, text) {
    const kind = name.toLowerCase().split('.').pop();
    if (kind === 'dxf') { if (this.view === 'start') this.show('plan'); await share.imported(this, 'dxf', text); return true; }
    if (!(await this.leave())) return false;
    if (kind === 'ifc') { await share.imported(this, 'ifc', text); return true; }
    return this.openText(text);
  }
  openText(text) { try { ask('open', { text }); this.opened(); return true; } catch (e) { this.fail(e); return false; } }

  // ───────────── commands

  async run(act) {
    const [a, ...more] = act.split('-');
    const rest = more.join('-');
    const ids = [...this.selected];
    const need = () => { if (!ids.length) say(L('먼저 부재를 고르세요.', 'Choose an element first.'), true); return ids.length > 0; };
    switch (a) {
      case 'home': this.home(); break;
      case 'recent': desk.openPath(this, this.recents[rest].path); break;
      case 'menu': this.menu(rest); break;
      case 'new': if (await this.leave()) { ask('new', { name: L('새 건물', 'New building') }); this.opened('plan'); } break;
      case 'open': this.open(); break;
      case 'save': await this.keepFile(); break;
      case 'saveas': await this.keepFile(true); break;
      case 'win': desk.windowDo(rest); break;
      case 'guide': case 'lessons': docs.guide(this, a === 'guide' ? 'guide' : 'tutorial'); break;
      case 'export': this.save(this.file(rest), bytes('export', { format: rest, level: this.level, look: this.look }), 'application/octet-stream'); break;
      case 'picture': this.show(this.view === 'plan' ? 'split' : this.view); this.save(this.file('png'), await (await fetch(this.v3.picture())).blob(), 'image/png'); break;
      case 'csv': { const own = tables.csv(this); if (own) { this.save(this.file('csv'), own, 'text/csv'); break; } const t = this.table(); const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : /^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v); this.save(this.file(`${this.scheduleOf}.csv`), `\ufeff${[t.head, ...t.rows].map((r) => r.map(q).join(',')).join('\r\n')}`, 'text/csv'); break; }
      case 'undo': case 'redo': if (ask(a)) this.changed(); break;
      case 'view': this.show(rest); break;
      case 'look': this.show(this.view === 'plan' ? '3d' : this.view); this.v3.look(rest); break;
      case 'style': this.keep({ style: rest }); this.show(this.view === 'plan' ? 'split' : this.view); this.v3.restyle(rest); break;
      case 'fit': this.plan.fit(); if (this.view !== 'plan') this.v3.look(); break;
      case 'panel': this.keep({ [rest]: !this.s[rest] }); this.lower(); this.arrange(); this.after(); break;
      case 'tools': this.tab = rest; this.tools(); break;
      case 'tool': if (rest) this.setTool(rest); else { this.tool = this.tool || 'wall'; this.setTool(this.tool); } break;
      case 'tab': this.left = rest; this.leftPanel(); this.after(); break;
      case 'level': if (rest === 'add') { this.do(() => ask('level', {})); break; } this.level = Number(rest); this.drawing = { kind: 'plan' }; if (this.view === '3d') this.view = 'split'; this.redraw(); this.leftPanel(); this.bar(); this.arrange(); $('#ways')?.renew(); live.moved(this); break;
      case 'saved': {
        const v = this.state.views.find((x) => x.id === rest);
        if (v.kind === 'sheet') { docs.sheet(this, rest); break; }
        if (v.kind === 'script') { scripts(this, rest); break; }
        if (v.kind === 'callout') this.level = v.level;
        if (v.kind === 'camera') { this.threeD(); this.show('split'); if (v.box) { this.cut = v.box; this.model3d(); } this.v3.goTo(v); }
      }
      // falls through
      case 'elevation': case 'section': this.drawing = a === 'elevation' ? { kind: a, side: rest } : { kind: this.state.views.find((x) => x.id === rest).kind, id: rest }; if (this.view === '3d') this.view = 'plan'; this.tool = ''; this.redraw(true); this.tools(); this.leftPanel(); this.bar(); this.status(); this.arrange(); break;
      case 'drop': this.do(() => ask('views', { views: this.state.views.filter((v) => v.id !== rest) })); break;
      case 'only': this.onlyLevel = !this.onlyLevel; this.model3dIfShown(); this.leftPanel(); break;
      case 'rooms': { const r = this.do(() => ask('rooms', { level: this.level, names: lang() })); if (r) say(r.length ? L(`실 ${r.length}개를 만들었습니다.`, `${r.length} rooms made.`) : L('새로 닫힌 공간이 없습니다.', 'No new closed space.')); break; }
      case 'clash': this.review.only = 'clash'; this.run('check'); break;
      case 'recheck': this.review.run(); break;
      case 'severity': if (!this.review.shown.delete(rest)) this.review.shown.add(rest); this.lower(); break;
      case 'strengthen': this.run('check'); this.review.strengthen(); break;
      case 'insulate': { const r = this.do(() => ask('insulate')); if (r !== null) say(r ? L(`벽·지붕·창 ${r}가지를 지역 기준에 맞췄습니다.`, `${r} walls, roofs or windows now meet what the region asks for.`) : L('이미 기준에 맞거나, 기준을 아는 지역이 아닙니다.', 'They meet it already, or no limits are known for this place.')); break; }
      case 'epw': studies.weather(this); break;
      case 'climate': this.do(() => ask('weatherIn', { text: '' })); break;
      case 'schedule': case 'check': case 'analysis': case 'energy': case 'spaces': case 'ratios': case 'issues': case 'versions': this.bottom = a; this.keep({ bottom: true }); this.lower(); this.arrange(); this.tutorial.changed(); break;
      case 'delete': if (need()) this.do(() => ask('remove', { ids })); break;
      case 'copy': if (need()) { const r = this.do(() => ask('copy', { ids, by: [1000, -1000] })); if (r) { this.selected = new Set(r); this.rightPanel(); this.mark(); } } break;
      case 'up': { if (!need()) break; const i = this.state.levels.findIndex((l) => l.id === this.level); const to = this.state.levels[i + 1]; if (to) this.do(() => ask('copy', { ids, by: [0, 0], level: to.id })); else say(L('위에 레벨이 없습니다. 탐색기에서 추가하세요.', 'There is no level above. Add one in Project.'), true); break; }
      case 'rotate': case 'mirror': {
        if (!need()) break;
        const pts = ask('get', { ids }).flatMap((g) => (g.bounds ? [g.bounds[0], g.bounds[1]] : g.elem.path));
        const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
        const c = [Math.round((Math.min(...xs) + Math.max(...xs)) / 2), Math.round((Math.min(...ys) + Math.max(...ys)) / 2)];
        this.do(() => (a === 'rotate' ? ask('rotate', { ids, center: c, angle: 90 }) : ask('mirror', { ids, a: [Math.max(...xs) + 500, 0], b: [Math.max(...xs) + 500, 1] })));
        break;
      }
      case 'faces': case 'panels': case 'stack': case 'profile': case 'types': case 'array': forms[a](this); break;
      case 'frommass': forms.fromMass(this); break;
      case 'component': { const g = ids.length ? ask('get', { ids: [ids[0]] })[0] : null; forms.component(this, g?.component ? g.elem.ty : ''); break; }
      case 'group': if (need()) this.do(() => ask('group', { ids })); break;
      case 'ungroup': if (need()) this.do(() => { ask('ungroup', { ids }); return true; }); break;
      case 'sync': if (need()) { const n = this.do(() => ask('sync', { ids })); if (n !== null) say(L(`다른 그룹 ${n}개를 고쳤습니다.`, `${n} other copies renewed.`)); } break;
      case 'levelground': this.do(() => { ask('set', { ids, key: 'points', value: null }); ask('set', { ids, key: 'pads', value: null }); }); break;
      case 'size': if (need()) { const r = this.do(() => ask('size', { ids })); if (r) say(L(`이어진 ${r.runs.length}개의 크기를 정했습니다. 처음 유량 ${r.runs[0][1].toFixed(1)} L/s, 가장 빠른 곳 ${r.speed.toFixed(1)} m/s, 가장 먼 길의 압력 손실 ${r.drop.toFixed(0)} Pa.`, `${r.runs.length} connected runs sized: ${r.runs[0][1].toFixed(1)} l/s at the source, ${r.speed.toFixed(1)} m/s at most, ${r.drop.toFixed(0)} Pa lost along the longest way.`)); } break;
      case 'circuits': { const n = this.do(() => ask('circuits', { level: this.level })); if (n) { this.scheduleOf = 'circuit'; this.run('schedule'); say(L(`회로 ${n}개를 만들었습니다.`, `${n} circuits made.`)); } else if (n === 0) say(L('이 층에 전기를 쓰는 기구가 없습니다.', 'Nothing on this level needs power.')); break; }
      case 'autodim': this.do(() => ask('dimension', { level: this.level })); break;
      case 'tagall': showMenu([['room', 'room'], ['door', 'door'], ['window', 'window'], ['wall', 'wall'], ['column', 'column'], ['beam', 'beam'], ['duct', 'duct'], ['pipe', 'pipe']].filter(([c]) => this.state.count[c]).map(([c, g]) => ({ icon: g, label: nameOf(this.lib.categories.find((x) => x.id === c)), run: () => { const r = this.do(() => ask('tagAll', { level: this.level, cat: c })); if (r) say(L(`태그 ${r.length}개를 달았습니다.`, `${r.length} tags placed.`)); } })), $('[data-act=tagall]')); break;
      case 'draft': this.keepView({ kind: 'draft', name: L(`상세 ${this.state.views.filter((v) => v.kind === 'draft').length + 1}`, `Detail ${this.state.views.filter((v) => v.kind === 'draft').length + 1}`), level: this.level }); break;
      case 'looks': docs.looks(this); break;
      case 'colours': showMenu(docs.COLOUR_BY.map(([k, ko, en], i) => ({ icon: ['close', 'text', 'floor', 'room'][i], label: L(ko, en), checked: this.coloured === k, run: () => { this.coloured = k; if (this.drawing.kind !== 'plan') this.drawing = { kind: 'plan' }; if (this.view === '3d') this.show('plan'); this.redraw(); this.tools(); } })), $('[data-act=colours]')); break;
      case 'sheet': docs.sheet(this); break;
      case 'sheetset': docs.sheetSet(this); break;
      case 'print': docs.printView(this); break;
      case 'printsheets': if (docs.sheets(this).length) docs.print(this); else say(L('시트가 없습니다. 먼저 만드세요.', 'There are no sheets yet.'), true); break;
      case 'materials': case 'globals': case 'params': case 'keynotes': case 'purge': case 'combos': project[a](this); break;
      case 'formula': case 'shape': if (need()) project[a](this); break;
      case 'assembly': project.assembly(this); break;
      case 'divide': project.divide(this); break;
      case 'undivide': if (need()) this.do(() => { ask('undivide', { ids }); return true; }); break;
      case 'tablespec': tables.edit(this); break;
      case 'csvin': tables.csvIn(this); break;
      case 'join': if (need()) { const r = this.do(() => ask('join', { ids })); if (r) this.pick(r); } break;
      case 'similar': if (need()) { this.selected = new Set(ask('similar', { id: ids[0] })); this.rightPanel(); this.status(); this.mark(); } break;
      case 'lock': case 'unlock': case 'equal': forms.hold(this, a); break;
      case 'flatten': this.do(() => { ask('set', { ids, key: 'points', value: null }); return true; }); break;
      case 'connect': {
        const fit = ['sink', 'basin', 'washer', 'tub', 'shower', 'toilet', 'cubicle', 'urinal', 'sprinkler', 'diffuser', 'returngrille'];
        const some = (ids.length ? ask('get', { ids }).map((g) => g.elem) : this.all('asset').filter((e) => e.level === this.level)).filter((e) => fit.includes(e.ty)).map((e) => e.id);
        const r = this.do(() => ask('connect', { ids: some }));
        if (r) say(L(`관 ${r.length}개로 기구를 이었습니다.`, `${r.length} runs connect the fixtures.`));
        break;
      }
      case 'outlets': { const r = this.do(() => ask('outlets', { level: this.level })); if (r) say(r.length ? L(`급기구 ${r.length}개를 놓았습니다.`, `${r.length} air outlets placed.`) : L('이 층의 실에는 급기구가 이미 있거나 필요하지 않습니다.', 'The rooms of this level have their outlets already, or need none.')); break; }
      case 'areas': { const r = this.do(() => ask('areas', { level: this.level })); if (r) say(r.length ? L(`면적 ${r.length}개를 만들었습니다.`, `${r.length} areas made.`) : L('이 층에 바닥이 없거나 면적이 이미 있습니다.', 'This level has no floors, or its areas are there already.')); break; }
      case 'ways': studies.waysPanel(this); break;
      case 'cutbox': studies.cutPanel(this); break;
      case 'search': search(this); break;
      case 'camera': { this.show(this.view === 'plan' ? 'split' : this.view); const k = this.state.views.filter((v) => v.kind === 'camera').length + 1; this.keepView({ kind: 'camera', name: L(`카메라 ${k}`, `Camera ${k}`), ...this.v3.eye(), ...(this.cut ? { box: this.cut } : {}) }); break; }
      case 'legend': showMenu([['materials', 'materials', L('재료', 'Materials')], ['keynotes', 'keynotes', L('키노트', 'Keynotes')], null, ...this.lib.categories.filter((c) => ['wall', 'floor', 'roof', 'ceiling', 'door', 'window'].includes(c.id) && this.state.count[c.id]).map((c) => [c.id, TOOLS[c.id][0], nameOf(c)])].map((x) => x && ({ icon: x[1], label: x[2], run: () => this.keepView({ kind: 'legend', of: x[0], name: L(`범례: ${x[2]}`, `Legend: ${x[2]}`) }) })), $('[data-act=legend]')); break;
      case 'image': forms.picture(this); break;
      case 'underlay': showMenu([{ icon: 'close', label: L('비치지 않음', 'None'), checked: !this.under, run: () => { this.under = 0; this.redraw(); } }, ...[...this.state.levels].reverse().filter((l) => l.id !== this.level).map((l) => ({ icon: 'plan', label: l.name, checked: this.under === l.id, run: () => { this.under = l.id; this.drawing = { kind: 'plan' }; if (this.view === '3d') this.show('split'); this.redraw(); this.leftPanel(); } }))], $('[data-act=underlay]') ?? $('[data-act=menu-view]')); break;
      case 'monitor': exchange.monitor(this); break;
      case 'compare': exchange.compare(this); break;
      case 'tintversions': exchange.tintVersions(this); break;
      case 'scan': exchange.scans(this); break;
      case 'issue': exchange.issue(this); break;
      case 'bcfin': exchange.bcfIn(this); break;
      case 'bcfout': exchange.bcfOut(this); break;
      case 'live': live.panel(this); break;
      case 'phases': case 'options': case 'worksets': share.manage(this, a); break;
      case 'links': share.links(this); break;
      case 'merge': share.merge(this); break;
      case 'import': share.importFile(this, rest); break;
      case 'script': scripts(this); break;
      case 'aiedit': share.editByWords(this); break;
      case 'solve': if (this.bottom !== 'analysis' || !this.s.bottom) this.run('analysis'); studies.solve(this); break;
      case 'tint': studies.tint(this); break;
      case 'sun': studies.sunPanel(this); break;
      case 'walk': studies.walkPanel(this); break;
      case 'render': studies.render(this); break;
      case 'all': this.selected = new Set(ask('ids', { level: this.level })); this.rightPanel(); this.status(); this.mark(); break;
      case 'ai': this.design(); break;
      case 'models': this.modelMenu(); break;
      case 'theme': showMenu(THEMES.map((t) => ({ swatch: t.swatch, label: themeName(t.id, lang()), checked: t.id === this.s.theme, run: () => { this.keep({ theme: t.id }); this.theme(); } })), $('[data-act=theme]'), 'two'); break;
      case 'language': this.keep({ language: lang() === 'ko' ? 'en' : 'ko' }); setLanguage(this.s.language); this.relabel(); break;
      case 'settings': this.settings(rest || 'general'); break;
      case 'about': this.about(); break;
      case 'tutorial': this.teach(); break;
      case 'keys': this.keys(); break;
      default: console.error(`unknown command ${act}`);
    }
  }
  model3dIfShown() { if (this.view === 'plan') this.stale = true; else this.model3d(); }
  relabel() {
    const was = this.view;
    this.frame();
    desk.fitWindow();
    this.theme();
    if (was === 'start') this.home(); else { this.redraw(); this.after(); }
    if (this.tutorial.running) this.tutorial.show();
  }

  menu(id) {
    const at = $(`[data-act="menu-${id}"]`);
    const m = (act, glyph, ko, en, key = '', more = {}) => ({ icon: glyph, label: L(ko, en), key, run: () => this.run(act), ...more });
    const work = this.view !== 'start';
    const only = (list) => (work ? list : []);
    const items = {
      file: [m('new', 'file', '새로 만들기', 'New', 'Ctrl+N'), m('open', 'open', '열기…', 'Open…', 'Ctrl+O'), m('home', 'home', '시작 화면', 'Start page'), ...only([null, m('save', 'save', '저장', 'Save', 'Ctrl+S'), ...(desk.desktop ? [m('saveas', 'saveas', '다른 이름으로 저장…', 'Save as…', 'Ctrl+Shift+S')] : []), m('import-ifc', 'import', 'IFC 열기…', 'Open IFC…'), m('import-dxf', 'pen', 'DXF 가져오기…', 'Import DXF…'), m('links', 'link', '건물 연결…', 'Link buildings…'), m('scan', 'scan', '점구름…', 'Point clouds…'), m('compare', 'compare', '다른 버전과 비교…', 'Compare with a version…'), m('merge', 'merge', '병합…', 'Merge…'), m('live', 'live', '함께 작업…', 'Work together…'), null, m('print', 'print', '지금 도면 인쇄…', 'Print this drawing…', 'Ctrl+P'), m('printsheets', 'sheet', '시트 모두 인쇄…', 'Print all sheets…'), null, m('export-ifc', 'cube', 'IFC 내보내기', 'Export IFC'), m('export-dxf', 'plan', '평면을 DXF로 내보내기', 'Export the plan as DXF'), m('export-glb', 'export', 'glTF(GLB) 내보내기', 'Export glTF (GLB)'), m('export-obj', 'mass', 'OBJ 내보내기', 'Export OBJ'), m('export-stl', 'floor', 'STL 내보내기', 'Export STL'), m('picture', 'eye', '3D 그림 저장', 'Save the 3D picture')])],
      edit: only([m('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { disabled: !this.state.undo }), m('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { disabled: !this.state.redo }), null, m('all', 'select', '이 층 모두 선택', 'Choose all on this level', 'Ctrl+A'), m('copy', 'copy', '복사', 'Copy', 'Ctrl+D'), m('up', 'up', '위층으로 복사', 'Copy to the level above'), m('rotate', 'rotate', '90° 돌리기', 'Turn 90°'), m('mirror', 'mirror', '좌우 대칭 복사', 'Mirrored copy'), m('array', 'array', '배열…', 'Array…'), m('group', 'group', '그룹으로 묶기', 'Group', 'Ctrl+G'), m('similar', 'similar', '같은 유형 모두 선택', 'Select all alike'), m('delete', 'trash', '지우기', 'Delete', 'Del'), null, m('materials', 'materials', '재료…', 'Materials…'), m('globals', 'globals', '전역 매개변수…', 'Global parameters…'), m('types', 'types', '유형…', 'Types…'), m('component', 'component', '부품 만들기…', 'Make a component…'), m('script', 'script', '시각적 스크립트…', 'Visual script…'), m('aiedit', 'wand', '말로 고치기…', 'Change in words…')]),
      view: [...only([m('view-plan', 'plan', '평면', 'Plan', '1', { checked: this.view === 'plan' }), m('view-3d', 'cube', '3D', '3D', '2', { checked: this.view === '3d' }), m('view-split', 'split', '나란히', 'Both', '3', { checked: this.view === 'split' }), m('fit', 'fit', '화면에 맞추기', 'Fit to the window', 'Home'), null, m('look-iso', 'mass', '비스듬히 보기', 'From a corner'), m('look-top', 'floor', '위에서 보기', 'From above'), m('look-south', 'elevation', '남쪽에서 보기', 'From the south'), null, ...STYLES.map(([sid, k, e], i) => m(`style-${sid}`, ['shade', 'layers', 'column', 'grid', 'xray'][i], k, e, '', { checked: this.s.style === sid })), null, m('underlay', 'underlay', '아래층 비치기…', 'Underlay…'), m('cutbox', 'cutbox', '단면 상자·분해', 'Section box and explode'), m('looks', 'template', '보기 규칙과 템플릿…', 'View rules and templates…'), m('sun', 'sun', '해와 그림자', 'Sun and shadow'), m('walk', 'walk', '걸어 보기', 'Walk through'), m('render', 'render', '렌더링…', 'Render…'), null]), m('theme', 'palette', '테마…', 'Theme…'), { flag: switchFlag(lang()), label: L('English', '한국어'), run: () => this.run('language') }],
      help: [m('tutorial', 'learn', '튜토리얼 시작', 'Start the tutorial'), m('lessons', 'lesson', '튜토리얼 문서', 'Tutorial document'), m('guide', 'guide', '사용 설명서', 'User’s guide'), m('keys', 'table', '단축키', 'Shortcuts', 'F1'), m('about', 'info', '프로그램 정보', 'About')],
    }[id];
    showMenu(items.length ? items : [m('new', 'file', '새로 만들기', 'New')], at);
  }

  objectMenu(id, e) {
    if (id && !this.selected.has(id)) this.pick(id);
    const m = (act, glyph, ko, en, key = '') => ({ icon: glyph, label: L(ko, en), key, run: () => this.run(act) });
    const fit = id ? forms.fitting(this, ask('get', { ids: [...this.selected].slice(0, 200) })) : [];
    showMenu(id ? [...fit.map(([a, g, k, x]) => m(a, g, k, x)), ...(fit.length ? [null] : []), m('copy', 'copy', '복사', 'Copy', 'Ctrl+D'), m('up', 'up', '위층으로 복사', 'Copy to the level above'), m('rotate', 'rotate', '90° 돌리기', 'Turn 90°'), m('mirror', 'mirror', '좌우 대칭 복사', 'Mirrored copy'), null, m('delete', 'trash', '지우기', 'Delete', 'Del')] : [m('fit', 'fit', '화면에 맞추기', 'Fit to the window', 'Home'), m('all', 'select', '이 층 모두 선택', 'Choose all on this level', 'Ctrl+A'), m('rooms', 'room', '실 자동 인식', 'Find rooms')], { x: e.clientX, y: e.clientY });
  }

  modelMenu() {
    showMenu([{ icon: 'home', label: L('AI 없이 (내장 규칙)', 'No AI (built-in rules)'), checked: !this.model, run: () => { this.keep({ model: '' }); this.bar(); } }, ...this.s.models.map((m) => ({ icon: 'link', label: `${m.name}${m.model ? ` · ${m.model}` : ` — ${L('모델을 고르세요', 'choose a model')}`}`, checked: this.model?.id === m.id, run: () => { if (!m.model) { this.settings('ai'); return; } this.keep({ model: m.id }); this.bar(); } })), null, { icon: 'gear', label: L('AI 모델 설정…', 'AI model settings…'), run: () => this.settings('ai') }], $('[data-act=models]'));
  }

  // ───────────── dialogs

  async design() {
    const m = this.model;
    const scheme = this.state.info.scheme;
    const wishes = L(['지상 7층 지하 2층 유리 커튼월 업무 시설, 옥상 정원', '벽돌로 된 3층 초등학교와 체육관', '전면창이 있는 목조 2층 주택', '바다를 보는 8층 리조트 호텔, 지하 주차장'], ['A 7-storey glass office with 2 basement floors and a roof garden', 'A 3-storey brick school with a gym', 'A 2-storey timber house with panorama windows', 'An 8-storey resort hotel with parking']);
    let stop = null;
    await dialog({
      id: 'design', icon: 'ai', title: L('AI로 설계', 'Design with AI'), width: 640,
      body: `<p class="note">${icon(m ? 'link' : 'home')}<span>${m ? esc(L(`${m.name} · ${m.model} 이(가) 설계안을 만듭니다.`, `${m.name} · ${m.model} makes the scheme.`)) : L('내장 규칙이 용도, 층수, 면적, 재료 낱말을 읽어 만듭니다. 더 자유로운 요청은 설정에서 AI 모델을 연결하세요.', 'Built-in rules read the use, storeys, area and materials. Connect an AI model in Settings for freer wishes.')}</span></p><label class="wide"><span>${L('어떤 건물을 원하세요?', 'What building would you like?')}</span><textarea rows="4" data-wish autofocus></textarea></label><div class="chips">${wishes.map((w) => `<button type="button" class="btn" data-w>${esc(w)}</button>`).join('')}</div>${m && scheme ? `<label class="check"><input type="checkbox" data-refine><span>${L('지금 건물의 설계안을 고치기', 'Change the scheme of the present building')}</span></label>` : ''}<p class="note">${icon('info')}<span>${L('지금 모델을 새 건물로 바꿉니다. 실행 취소로 되돌릴 수 있습니다.', 'This replaces the present model. Undo brings it back.')}</span></p><p class="error" data-error hidden></p>`,
      buttons: [['cancel', 'close', L('취소', 'Cancel')], ['go', 'ai', L('만들기', 'Create'), true]],
      mount: (box) => box.addEventListener('click', (e) => { const w = e.target.closest('[data-w]'); if (w) { $('[data-wish]', box).value = w.textContent; $('[data-wish]', box).focus(); } }),
      press: async (b, box) => {
        if (b !== 'go') { stop?.abort(); return true; }
        if (stop) return false;
        const fail = (t) => { const p = $('[data-error]', box); p.textContent = t; p.hidden = false; };
        const wish = $('[data-wish]', box).value.trim();
        if (!wish) { fail(L('원하는 건물을 적어 주세요.', 'Describe the building first.')); return false; }
        const go = $('[data-b=go]', box);
        stop = new AbortController();
        go.disabled = true; $('span', go).textContent = L('만드는 중…', 'Working…');
        try {
          const s = await ai.design(m, wish, $('[data-refine]', box)?.checked ? scheme : null, stop.signal);
          if (!box.isConnected) return true;
          ask('generate', { scheme: s, names: lang() });
          this.opened();
          this.saved = false; this.arrange();
          this.review.strengthen(true);
          return true;
        } catch (e) {
          if (e.name !== 'AbortError') fail(problem(e));
          return false;
        } finally { stop = null; go.disabled = false; $('span', go).textContent = L('만들기', 'Create'); }
      },
    });
    stop?.abort();
  }

  async settings(first) {
    let tab = first;
    const patch = {};
    const now = (k) => patch[k] ?? this.s[k];
    const models = structuredClone(this.s.models);
    const found = {};
    const tabs = [['general', 'gear', '일반', 'General'], ['ai', 'ai', 'AI 모델', 'AI models']];
    const body = () => `<div class="tabs">${tabs.map(([id, g, k, e]) => `<button type="button" class="${id === tab ? 'on' : ''}" data-tab="${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}</div>${tab === 'general' ? `<label class="field"><span>${L('언어', 'Language')}</span><span class="pair">${['ko', 'en'].map((l) => `<button type="button" class="btn ${now('language') === l ? 'on' : ''}" data-lang="${l}">${flagOf(l)}<span>${l === 'ko' ? '한국어' : 'English'}</span></button>`).join('')}</span></label><label class="field"><span>${L('테마', 'Theme')}</span><select data-set="theme">${THEMES.map((t) => `<option value="${t.id}" ${t.id === now('theme') ? 'selected' : ''}>${esc(themeName(t.id, lang()))}</option>`).join('')}</select></label><label class="field"><span>${L('3D 표시', '3D display')}</span><select data-set="style">${STYLES.map(([id, k, e]) => `<option value="${id}" ${id === now('style') ? 'selected' : ''}>${L(k, e)}</option>`).join('')}</select></label><label class="check"><input type="checkbox" data-set="tutorial" ${now('tutorial') ? 'checked' : ''}><span>${L('시작할 때 튜토리얼 안내 보이기', 'Offer the tutorial at the start')}</span></label>` : `<p class="note">${icon('info')}<span>${L('여기에 등록한 모델을 도구 모음의 드롭다운에서 골라 씁니다. 키는 이 컴퓨터의 브라우저 저장소에 암호화하지 않고 보관합니다.', 'Models set up here appear in the toolbar drop-down. Keys are kept in this browser’s storage on this computer, not encrypted.')}</span></p>${models.map((m, i) => `<fieldset data-m="${i}"><legend>${esc(m.name || ai.service(m.kind).name)}</legend><div class="grid2"><label><span>${L('서비스', 'Service')}</span><select data-f="kind">${ai.SERVICES.map((x) => `<option value="${x.id}" ${x.id === m.kind ? 'selected' : ''}>${esc(x.id === 'compatible' ? L('OpenAI 호환 서버', 'OpenAI-compatible server') : x.name)}</option>`).join('')}</select></label><label><span>${L('표시 이름', 'Shown name')}</span><input data-f="name" value="${esc(m.name)}"></label><label><span>${L('주소', 'Address')}</span><input data-f="url" value="${esc(m.url)}" spellcheck="false"></label><label><span>${L('키', 'Key')}</span><input type="password" data-f="key" value="${esc(m.key)}" autocomplete="off"></label><label><span>${L('모델', 'Model')}</span><input data-f="model" list="models-${i}" value="${esc(m.model)}" spellcheck="false"><datalist id="models-${i}">${(found[m.id] ?? []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist></label><span class="pair end"><button type="button" class="btn" data-test="${i}">${icon('link')}<span>${L('연결 확인', 'Test')}</span></button><button type="button" class="btn" data-del="${i}">${icon('trash')}<span>${L('지우기', 'Delete')}</span></button></span></div><p class="result" data-r></p></fieldset>`).join('')}<button type="button" class="btn" data-more>${icon('plus')}<span>${L('모델 추가', 'Add a model')}</span></button>`}`;
    const r = await dialog({
      id: 'settings', icon: 'gear', title: L('설정', 'Settings'), width: 680, body: `<div data-pane>${body()}</div>`, buttons: [['reset', 'reset', L('기본값 복원', 'Restore defaults')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('저장', 'Save'), true]],
      press: (b, box) => {
        if (b !== 'reset') return true;
        // Only what the open tab shows goes back.
        if (tab === 'ai') models.splice(0, models.length, ...structuredClone(FIRST.models)); else Object.assign(patch, { language: FIRST.language, theme: FIRST.theme, style: FIRST.style, tutorial: FIRST.tutorial });
        box.redraw();
        return false;
      },
      mount: (box) => {
        const pane = $('[data-pane]', box);
        const draw = () => { pane.innerHTML = body(); };
        box.redraw = draw;
        pane.addEventListener('input', (e) => { const f = e.target.dataset.f; if (f) models[e.target.closest('[data-m]').dataset.m][f] = e.target.value; });
        pane.addEventListener('change', (e) => {
          const t = e.target;
          if (t.dataset.set) patch[t.dataset.set] = t.type === 'checkbox' ? t.checked : t.value;
          if (t.dataset.f === 'kind') { const x = ai.service(t.value); Object.assign(models[t.closest('[data-m]').dataset.m], { name: t.value === 'compatible' ? L('내 서버', 'My server') : x.name, url: x.url, model: x.model, key: '' }); draw(); }
        });
        pane.addEventListener('click', async (e) => {
          const t = e.target.closest('button');
          if (!t) return;
          if (t.dataset.tab) { tab = t.dataset.tab; draw(); }
          if (t.dataset.lang) { patch.language = t.dataset.lang; pane.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('on', b === t)); }
          if ('more' in t.dataset) { const x = ai.SERVICES[models.length % ai.SERVICES.length]; models.push({ id: `m${Date.now().toString(36)}`, kind: x.id, name: x.id === 'compatible' ? L('내 서버', 'My server') : x.name, url: x.url, key: '', model: x.model }); draw(); }
          if (t.dataset.del) { models.splice(Number(t.dataset.del), 1); draw(); }
          if (t.dataset.test) {
            const m = models[t.dataset.test];
            t.disabled = true;
            let text; let ok = false;
            try { found[m.id] = await ai.models(m, AbortSignal.timeout(15000)); ok = true; if (!m.model && found[m.id].length) [m.model] = found[m.id]; text = L(`연결되었습니다. 모델 ${found[m.id].length}개를 찾았습니다.`, `Connected. ${found[m.id].length} models found.`); } catch (x) { text = x.name === 'AbortError' ? L('제때 답이 없습니다.', 'No answer in time.') : x.message; }
            if (!pane.isConnected || tab !== 'ai') return;
            const i = models.indexOf(m);
            draw();
            const p = $(`[data-m="${i}"] [data-r]`, pane);
            if (p) { p.textContent = text; p.className = `result ${ok ? 'good' : 'bad'}`; }
          }
        });
      },
    });
    if (r !== 'ok') return;
    // A model that was just set up is the one the user wants, if none was in use.
    const inUse = models.some((m) => m.id === this.s.model && m.model) ? this.s.model : models.find((m) => m.model)?.id ?? '';
    this.keep({ ...patch, models, model: inUse });
    this.theme();
    if (patch.style) this.v3?.restyle(patch.style);
    if (patch.language && patch.language !== lang()) { setLanguage(patch.language); this.relabel(); } else this.bar();
  }

  async about() { const build = desk.desktop ? await desk.invoke('app_info') : null; dialog({ id: 'about', icon: 'info', title: L('프로그램 정보', 'About'), width: 480, body: `<div class="about"><img src="./assets/icon.svg" alt=""><div><h3>MyBuildingSketch V${VERSION}</h3><p>${L('건물 정보 모델링: 평면, 3D, 도면, 일람표를 하나의 모델에서.', 'Building information modelling: plans, 3D, drawings and schedules from one model.')}</p></div></div><dl><dt>${L('만든이', 'Author')}</dt><dd>SHKWON(knix008@naver.com)</dd><dt>${L('엔진', 'Engine')}</dt><dd>Rust · WebAssembly</dd><dt>3D</dt><dd>three.js (MIT)</dd>${build ? `<dt>${L('빌드', 'Build')}</dt><dd>${esc(`${new Date(build.buildTime * 1000).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-GB')} · ${build.commit}`)}</dd><dt>${L('대상', 'Target')}</dt><dd>${esc(`${build.target} · Tauri ${build.tauri}`)}</dd>` : ''}</dl>` }); }
  keys() { dialog({ id: 'keys', icon: 'table', title: L('단축키', 'Shortcuts'), width: 560, body: `<dl class="keys">${Object.keys(TOOLS).filter((t) => TOOLS[t][5]).map((t) => `<dt><kbd>${TOOLS[t][5]}</kbd></dt><dd>${esc(toolName(t))}</dd>`).join('')}${[['1 2 3', L('평면, 3D, 나란히', 'Plan, 3D, both')], ['Home', L('화면에 맞추기', 'Fit')], ['Enter', L('외곽선 닫기', 'Close an outline')], ['Esc', L('그리기 끝내기', 'Stop drawing')], ['Del', L('지우기', 'Delete')], ['Ctrl+Z / Y', L('실행 취소 / 다시 실행', 'Undo / redo')], ['Ctrl+D', L('복사', 'Copy')], ['Ctrl+G', L('그룹으로 묶기', 'Group')], ['Ctrl+P', L('인쇄', 'Print')], ['Ctrl+S', L('저장', 'Save')]].map(([k, v]) => `<dt><kbd>${k}</kbd></dt><dd>${v}</dd>`).join('')}</dl>` }); }

  // ───────────── start page and tutorial

  home() {
    this.view = 'start';
    this.tool = '';
    // Rows of nearly the same length: 7 become 4 and 3, not 5 and 2.
    const per = (n) => Math.ceil(n / Math.ceil(n / 5));
    const groups = [...new Set(this.lib.samples.map((s) => s.group))];
    const EN = { 주거: 'Homes', 업무: 'Offices', 교육: 'Education', 의료: 'Health', 상업: 'Shops and hotels', 문화: 'Culture', 체육: 'Sports', 산업: 'Industry', 공공: 'Public' };
    const glyph = { 주거: 'home', 업무: 'curtain', 교육: 'learn', 의료: 'plus', 상업: 'door', 문화: 'column', 체육: 'walk', 산업: 'beam', 공공: 'elevation' };
    $('#start').innerHTML = `<section class="hero"><div><h1>${L('건물을 그리면, 도면과 물량이 따라옵니다', 'Draw the building. Drawings and quantities follow.')}</h1><p>${L('벽 하나를 옮기면 평면, 단면, 일람표가 함께 바뀝니다.', 'Move one wall and the plans, sections and schedules change with it.')}</p><div class="row">${button('new', 'file', L('새 건물', 'New building'), { cls: 'primary' })}${button('ai', 'ai', L('AI로 설계', 'Design with AI'))}${button('open', 'open', L('파일 열기', 'Open a file'))}${button('tutorial', 'learn', L('튜토리얼', 'Tutorial'))}</div></div></section>${this.saved && !Object.keys(this.state.count).length ? '' : `<section class="card"><h2>${icon('back')}${esc(this.state.name)}</h2>${button('view-split', 'split', L('작업으로 돌아가기', 'Back to work'))}</section>`}<h2 class="head">${icon('sample')}${L('예제 건물', 'Example buildings')} <small>${this.lib.samples.length}</small></h2>${groups.map((g) => `<section class="card"><h2>${icon(glyph[g])}${L(g, EN[g])}</h2><div class="samples" style="--per:${per(this.lib.samples.filter((s) => s.group === g).length)}">${this.lib.samples.filter((s) => s.group === g).map((s) => `<button type="button" class="sample" data-sample="${s.id}">${this.picturesOf(s)}<b>${esc(nameOf(s))}</b><small>${L(`${s.floors}층 · ${s.wings}개 동`, `${s.floors} ${s.floors > 1 ? 'storeys' : 'storey'} · ${s.wings} parts`)}</small></button>`).join('')}</div></section>`).join('')}`;
    this.bar(); this.status(); this.arrange();
    this.recent();
  }
  /** The latest files, in the desktop program. */
  async recent() {
    if (!desk.desktop || this.view !== 'start') return;
    const list = await desk.invoke('recent_files');
    $('#recent')?.remove();
    if (!list.length || this.view !== 'start') return;
    this.recents = list;
    const day = (t) => new Date(t * 1000).toLocaleDateString(lang() === 'ko' ? 'ko-KR' : 'en-GB');
    $('#start .hero').insertAdjacentHTML('afterend', `<section class="card" id="recent"><h2>${icon('recent')}${L('최근 파일', 'Recent files')}</h2><div class="files">${list.map((f, i) => `<button type="button" data-act="recent-${i}" title="${esc(f.path)}">${icon('file')}<b>${esc(f.name)}</b><small>${esc(f.folder)}</small><small>${day(f.time)}</small></button>`).join('')}</div></section>`);
  }
  /** An example as it stands and, under the pointer, while it is being built (made by `cargo xtask samples`). */
  picturesOf(s) { return `<span class="shots"><img src="./samples/pictures/${s.id}.webp" alt="" loading="lazy" width="560" height="250"><img src="./samples/pictures/${s.id}-frame.webp" alt="" loading="lazy" width="560" height="250"></span>`; }

  async welcome() {
    const r = await dialog({ id: 'welcome', icon: 'learn', title: L('처음이신가요?', 'New here?'), width: 520, body: `<p>${L('작은 집을 열 단계로 지으며 벽, 문, 실, 가구, 지붕, 3D, 일람표를 배웁니다. 막히면 프로그램이 대신 해 줍니다.', 'Build a small house in ten steps and learn walls, doors, rooms, furniture, roofs, 3D and schedules. If you get stuck the program does the step for you.')}</p><label class="check"><input type="checkbox" data-again checked><span>${L('시작할 때 다시 보기', 'Show this at the start')}</span></label>`, buttons: [['later', 'close', L('나중에', 'Later')], ['go', 'learn', L('튜토리얼 시작', 'Start the tutorial'), true]], press: (b, box) => { this.keep({ tutorial: $('[data-again]', box).checked }); } });
    if (r === 'go') this.teach();
  }
  async teach() {
    if (!(await this.leave())) return;
    ask('new', { name: L('튜토리얼 집', 'Tutorial house') });
    this.opened('plan');
    this.plan.origin = [4500, 3500]; this.plan.scale = Math.min(this.plan.canvas.clientWidth / 16000, this.plan.canvas.clientHeight / 12000);
    this.keep({ left: true, right: true });
    this.arrange();
    this.tutorial.start();
  }
  finished() { this.keep({ tutorialDone: true }); say(L('집이 완성되었습니다. 이제 예제를 열거나 직접 그려 보세요.', 'The house is done. Open an example or draw your own.')); }

  // ───────────── input

  wire() {
    // The lower panel is as high as its upper edge is dragged.
    document.addEventListener('pointerdown', (e) => {
      if (e.target.id !== 'lower') return;
      const box = e.target;
      const [y, h] = [e.clientY, box.offsetHeight];
      if (y - box.getBoundingClientRect().top > 6) return;
      box.setPointerCapture(e.pointerId);
      box.onpointermove = (m) => { this.s.tall = Math.round(Math.max(110, Math.min(innerHeight * 0.7, h + y - m.clientY))); box.style.height = `${this.s.tall}px`; };
      box.onpointerup = () => { box.onpointermove = box.onpointerup = null; this.keep({}); };
    });
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act], [data-sample], [data-trouble], [data-group], [data-piece], [data-find], [data-topic]');
      if (!b || b.disabled || !root.contains(b)) return;
      if (b.dataset.act !== undefined) this.run(b.dataset.act);
      else if (b.dataset.sample) this.sample(b.dataset.sample);
      else if (b.dataset.topic) exchange.topic(this, b.dataset.topic);
      else if (b.dataset.piece) { const same = this.tool === 'asset' && this.types.asset === b.dataset.piece; this.types.asset = b.dataset.piece; this.tool = same ? 'asset' : ''; this.setTool('asset'); }
      else if (b.dataset.find) this.find([Number(b.dataset.find)]);
      else this.review.click(b);
    });
    document.addEventListener('change', (e) => {
      const t = e.target;
      const d = t.dataset;
      if (!root.contains(t)) return;
      if ('part' in d) { this.review.only = t.value; this.lower(); }
      else if ('auto' in d) { this.keep({ review: t.checked }); if (t.checked) this.review.touch(); }
      else if (d.energy) this.do(() => ask('info', { info: { [d.energy]: t.value === '' ? null : t.type === 'number' ? Number(t.value) : t.value === 'true' ? true : t.value === 'false' ? false : t.value } }));
      else if ('type' in d) { this.types[TOOLS[this.tool][3]] = t.value; }
      else if (d.value !== undefined && t.closest('#tools')) edit.setValue(this, t);
      else if (d.cellKey) tables.write(this, t);
      else if ('schedule' in d) { this.scheduleOf = t.value; this.lower(); }
      else if (d.level) this.do(() => ask('level', { level: Number(d.level), z: Number(t.value) }));
      else if (d.cat) { if (t.checked) this.hidden.delete(d.cat); else this.hidden.add(d.cat); this.model3dIfShown(); }
      else if (d.info) this.do(() => ask('info', d.info === 'name' ? { name: t.value } : { info: { [d.info]: t.value } }));
      else if (d.key) { const v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : ['phase', 'gone'].includes(d.key) ? (t.value === '' ? null : Number(t.value)) : t.value === '' && ('free' in d || ['option', 'workset', 'mark', 'material'].includes(d.key)) ? null : t.value; this.do(() => ask('set', { ids: [...this.selected], key: d.key, value: v })); }
    });
    document.addEventListener('input', (e) => { if ('search' in e.target.dataset) { this.search = e.target.value; const at = e.target.selectionStart; this.leftPanel(); this.after(); const i = $('[data-search]'); i.focus(); i.setSelectionRange(at, at); } });
    document.addEventListener('dragstart', (e) => { const p = e.target.closest?.('[data-piece]'); if (p) e.dataTransfer.setData('text/x-piece', p.dataset.piece); });
    $('#app').addEventListener('dragover', (e) => { if (e.target.closest('#plan') || e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    $('#app').addEventListener('drop', (e) => {
      const file = e.dataTransfer.files[0];
      if (file) { e.preventDefault(); file.text().then((t) => this.openFile(file.name, t)); return; }
      const ty = e.dataTransfer.getData('text/x-piece');
      if (!ty || !e.target.closest('#plan') || this.drawing.kind !== 'plan') return;
      e.preventDefault();
      this.do(() => ask('add', { elem: { cat: 'asset', ty, level: this.level, path: [this.plan.snap(this.plan.toWorld(e), e)] } }));
    });
    addEventListener('keydown', (e) => {
      if (dialogOpen() || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.isComposing) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const go = (act) => { e.preventDefault(); this.run(act); };
      if (ctrl) { const act = { n: 'new', o: 'open', s: e.shiftKey && desk.desktop ? 'saveas' : 'save', z: e.shiftKey ? 'redo' : 'undo', y: 'redo', a: 'all', d: 'copy', g: 'group', p: 'print' }[k]; if (act && (this.view !== 'start' || act === 'new' || act === 'open')) go(act); return; }
      if (e.key === 'F1') { go('keys'); return; }
      if (this.view === 'start' || e.altKey) return;
      if (e.key === 'Escape') { closeMenu(); if (this.plan.draft.length) { this.plan.draft = []; this.plan.draw(); } else if (this.from) { this.from = null; this.pick(0); } else if (this.tool) this.setTool(this.tool); else this.pick(0); return; }
      if (e.key === 'Enter' && this.plan.draft.length) { e.preventDefault(); this.finishDraft(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { go('delete'); return; }
      if (e.key === 'Home') { go('fit'); return; }
      if (k === 'r' && this.tool === 'asset') { this.turn = ((this.turn ?? 0) + 90) % 360; say(L(`${this.turn}° 로 놓습니다.`, `Placed at ${this.turn}°.`)); return; }
      const view = { 1: 'plan', 2: '3d', 3: 'split' }[k];
      if (view) { go(`view-${view}`); return; }
      const tool = Object.keys(TOOLS).find((t) => TOOLS[t][5]?.toLowerCase() === k);
      if (tool) go(`tool-${tool}`);
    });
    addEventListener('beforeunload', (e) => { if (!this.saved && !desk.desktop) e.preventDefault(); });
  }
}

new App().boot().catch((e) => { console.error(e); root.innerHTML = `<p class="fatal">${esc(e.message)}</p>`; });
