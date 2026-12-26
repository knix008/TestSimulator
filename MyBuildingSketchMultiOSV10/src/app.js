// The program: title and menus, tools, views, panels, start page, settings.
import { start, ask, bytes } from './engine.js';
import { L, setLanguage, lang, nameOf, column, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, showMenu, closeMenu, dialog, dialogOpen, confirm, keepIt, say, form, notice } from './ui.js';
import { THEMES, CUSTOM, applyTheme, applyFont, resolveTheme, themeName, nextThemeId } from './themes.js';
import { switchFlag } from './flags.js';
import { TOOLS, COMMANDS, TABS, NOTES, KIND, toolsOf, toolName, keyOf } from './tools.js';
import { load, save, ready, settings } from './settings.js';
import { MODES, gallery } from './modes.js';
import * as panels from './panels.js';
import { watchNumbers } from './numbers.js';
import { Keepsake, last, drop, remember } from './keepsake.js';
import * as extra from './extra.js';
import { View3D } from './view3d.js';
import { Drawing, bulge } from './plan.js';
import { Tutorial, useSave, lessons } from './tutorial.js';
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
import * as home from './home.js';
import * as desk from './desktop.js';

const VERSION = '1.0.0';
const root = $('#app');

class App {
  constructor() {
    this.s = load();
    this.version = VERSION;
    this.view = 'start';
    this.tab = 'arch';
    this.left = 'browser';
    this.bottom = this.s.lowerTab;
    this.scheduleOf = 'room';
    this.tool = '';
    this.types = {};
    this.selected = new Set();
    this.drawing = { kind: 'plan' };
    this.hidden = new Set();
    this.onlyLevel = false;
    this.saved = true;
    this.search = '';
    // The library: groups that are open, those shut while searching, the kind shown, how many.
    Object.assign(this, { shelves: new Set(['living']), shut: new Set(), kindOf: new Map(), more: new Map() });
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
  keep(patch) { Object.assign(this.s, patch); save(this.s); }
  theme() {
    const t = resolveTheme(this.s.theme, matchMedia('(prefers-color-scheme: dark)').matches, null);
    applyTheme(t);
    applyFont(this.s);
    this.v3?.background(t.colors.chart, t.dark);
    this.site?.theme(t.colors, t.dark);
    this.colours = t;
    this.plan?.draw();
  }
  /** The AI model in use: only one that is set up. */
  get model() { return this.s.models.find((m) => m.id === this.s.model && ready(m)) ?? null; }
  textOf() { return new TextDecoder().decode(bytes('save')); }
  /** Settings that were just saved take effect. */
  applied(tongue) {
    this.theme();
    home.dressSite(this);
    this.options();
    notice(this.s.notice);
    this.review.shown = new Set(this.s.shown);
    if (tongue) { setLanguage(this.s.language); this.relabel(); return; }
    if (this.view === 'start') { this.home(); return; }
    this.parts();
    desk.fitWindow();
    if (this.s.review) this.review.touch(); else this.review.draw();
  }
  /** The drawing and the 3D view follow the settings. */
  options() {
    const s = this.s;
    Object.assign(this.plan.o, { step: s.snapStep, reach: s.snapReach, ends: s.snapEnds, straight: s.straight, grid: s.grid, rulers: s.rulers, scaleBar: s.scaleBar, scaleAt: s.scaleAt, unit: this.state.info.units ?? 'mm', lengths: s.lengths, wheel: (s.wheelSpeed / 100) * (s.wheelTurn ? -1 : 1), weight: s.lineWeight / 100, text: s.textSize / 100 });
    this.plan.draw();
    this.v3?.set({ style: s.style, shadows: s.shadows, sky: s.sky, sharp: s.sharp, fov: s.fov, turn: s.turnSpeed / 100, zoom: s.zoomSpeed / 100, glide: s.glide, grid: s.grid, rulers: s.rulers, scaleBar: s.scaleBar, scaleAt: s.scaleAt3, unit: this.state.info.units ?? 'mm' });
  }

  async boot() {
    setLanguage(this.s.language);
    this.theme();
    await start();
    this.lib = ask('library');
    this.builtIn = this.lib.materials.map((m) => m.id);
    this.state = ask('new', { name: L('새 건물', 'New building') });
    this.level = this.state.levels[0].id;
    this.review.shown = new Set(this.s.shown);
    notice(this.s.notice);
    this.frame();
    this.wire();
    panels.wire(this);
    home.wire(this);
    watchNumbers();
    this.options();
    window.__app = this;
    this.home();
    this.keepsake = new Keepsake(this);
    await desk.start(this);
    if (this.view === 'start') await this.begin();
    if (this.view === 'start' && this.s.tutorial && !this.s.tutorialDone) this.welcome();
    this.ready = true;
  }

  /** What stands there at the start, and work that was never saved. */
  async begin() {
    const w = await last();
    this.lost = w && !w.saved ? w : null;
    this.final = w ?? null;
    if (this.s.start === 'blank') await this.run('new');
    else if (this.s.start === 'last' && w) this.recover(w);
    else if (w) this.home();
  }
  recover(w) {
    if (!this.openText(w.text)) return;
    this.path = w.path ?? null;
    this.lost = null;
    this.saved = w.saved;
    this.arrange();
    say(L(`${w.name || '마지막 작업'}을(를) 이어서 합니다.`, `Going on with ${w.name || 'the last work'}.`));
  }

  // ───────────── the frame

  frame() {
    document.title = 'MyBuildingSketch';
    // Both drawing surfaces live on when the page is drawn again in another language.
    const [three, plan, site] = [$('#three'), $('#plan'), $('#site')];
    root.innerHTML = `<header id="title" data-tauri-drag-region><button type="button" class="logo" data-act="home" title="${L('시작 화면', 'Start page')}"><img src="./assets/icon.svg" alt=""><b>MyBuildingSketch</b><small>v${VERSION}</small></button>${button('home', 'home', L('홈', 'Home'), { cls: 'home-button', tip: L('시작 화면으로', 'To the start page') })}<nav id="menus">${[['file', 'file', '파일', 'File'], ['edit', 'select', '편집', 'Edit'], ['view', 'eye', '보기', 'View'], ['help', 'learn', '도움말', 'Help']].map(([id, g, k, e]) => button(`menu-${id}`, g, L(k, e), { cls: 'bare' })).join('')}</nav><span id="doc" data-tauri-drag-region></span><span class="grow" data-tauri-drag-region></span><span class="sides" id="sides"></span>${desk.windowButtons()}</header>
    <div id="bar"></div><div id="tools"></div>
    <main id="work"><aside id="left"></aside>${panels.splitter('left')}<section id="center"><div id="views"><div id="plan"></div>${panels.splitter('middle')}<div id="three"></div></div>${panels.splitter('bottom')}<div id="lower"></div></section>${panels.splitter('right')}<aside id="right"></aside></main><div id="site" aria-hidden="true"></div><main id="start"></main><footer id="status"></footer>`;
    if (site) $('#site').replaceWith(site);
    // Small windows over the drawing stand below the tools, however many rows these take.
    const below = new ResizeObserver(() => document.documentElement.style.setProperty('--views', `${Math.round($('#views')?.getBoundingClientRect().top ?? 0)}px`));
    for (const id of ['#tools', '#bar']) below.observe($(id));
    let wide = 0;
    new ResizeObserver(() => { const w = $('#bar')?.clientWidth; if (w && w !== wide) { wide = w; this.fitBar(); } }).observe($('#bar'));
    $('#start').addEventListener('scroll', (e) => this.site?.cover(e.target.scrollTop > 900), { passive: true });
    if (plan) { $('#plan').replaceWith(plan); $('#three').replaceWith(three); this.parts(); return; }
    this.plan = new Drawing($('#plan'), {
      tool: () => (this.tool ? this.tool : ''), selected: () => this.selected,
      click: (p, e, hit, raw) => this.click(p, hit, raw), move: (p) => { $('#at').textContent = `X ${Math.round(p[0])}  Y ${Math.round(p[1])}`; },
      pick: (id, add) => this.pick(id, add), menu: (id, e) => this.objectMenu(id, e), drag: (ids, by) => this.do(() => ask('move', { ids, by })), done: () => this.finishDraft(), scaled: (at) => this.keep({ scaleAt: at }),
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
      this.v3 = new View3D($('#three'), { materials: this.lib.materials, onPick: (id, add) => this.pick(id, add), onMenu: (id, e) => this.objectMenu(id, e), onScale: (at) => this.keep({ scaleAt3: at }), facts: () => this.facts() });
      this.scanned = '';
      this.options();
      this.theme();
    }
    return this.v3;
  }

  /** What the ways of showing the model ask about it: the parts that carry it, and the heights of its storeys in metres. */
  facts() {
    const carry = ['column', 'beam', 'brace', 'truss', 'joists', 'joint', 'foundation', 'strip', 'mat', 'rebar', 'fabric'].flatMap((c) => this.all(c));
    // A house without columns stands on its walls.
    const walls = carry.some((e) => e.cat === 'column') ? [] : this.all('wall').filter((e) => e.p?.structural !== false);
    return { bones: [...carry, ...walls].map((e) => e.id), levels: this.state.levels.map((l) => l.z / 1000).sort((a, b) => a - b), ground: this.ground() };
  }

  /** How high the ground stands, in metres: the top of the site, or zero. */
  ground() {
    const tops = this.all('site').map((e) => ((this.state.levels.find((l) => l.id === e.level)?.z ?? 0) + (e.p?.offset ?? 0)) / 1000);
    return tops.length ? Math.max(...tops) : 0;
  }

  /** Draws every part of the page again. */
  parts() { this.bar(); this.tools(); this.leftPanel(); this.rightPanel(); this.lower(); this.status(); this.arrange(); }

  arrange() {
    const home = this.view === 'start';
    root.dataset.view = this.view;
    $('#start').hidden = !home; $('#site').hidden = !home; $('#work').hidden = home;
    $('.home-button').classList.toggle('on', home);
    if (home) this.showSite(); else this.site?.run(false); $('#tools').hidden = home;
    panels.arrange(this);
    $('#status').hidden = !this.s.statusBar;
    $('#plan').hidden = this.view === '3d'; $('#three').hidden = this.view === 'plan' || home;
    $('#doc').title = this.path ?? '';
    $('#doc').textContent = home ? '' : `${this.state.name || L('이름 없음', 'Untitled')}${this.saved ? '' : ' •'}`;
    if (this.view === '3d' || this.view === 'split') this.threeD().resize();
    this.plan.draw();
  }

  /** The building site behind the start page. Without 3D the page has its plain colour. */
  showSite() {
    if (!this.s.moving) { this.site?.run(false); $('#site').classList.add('still'); return; }
    $('#site').classList.remove('still');
    if (this.site === undefined) {
      try { this.site = new Site($('#site')); home.dressSite(this); this.site.theme(this.colours.colors, this.colours.dark); } catch { this.site = null; }
    }
    this.site?.cover($('#start').scrollTop > 900);
    this.site?.run(true);
  }

  bar() {
    const m = this.model;
    this.plan.o.unit = this.state.info.units ?? 'mm';
    if (this.v3) this.v3.o.unit = this.plan.o.unit;
    const views = [['view-plan', 'plan', '평면', 'Plan', 'plan'], ['view-3d', 'cube', '3D', '3D', '3d'], ['view-split', 'split', '나란히', 'Both', 'split']];
    const mode = MODES[this.s.style] ?? MODES.shaded;
    const small = (act, g, ko, en, key = '', more = {}) => button(act, g, L(ko, en), { text: false, tip: `${L(ko, en)}${key ? ` (${key})` : ''}`, ...more });
    const theme = THEMES.find((t) => t.id === this.s.theme) ?? THEMES[0];
    const swatch = `<i class="swatch" style="background:linear-gradient(135deg,${theme.swatch[1]} 50%,${theme.swatch[2]} 50%)"></i>`;
    const pick = (act, tip, inside, words) => `<button type="button" class="btn pick" data-act="${act}" title="${esc(tip)}" aria-haspopup="menu">${inside}<span>${esc(words)}</span>${icon('down')}</button>`;
    // Only what is set up in Settings can be chosen here.
    const some = this.s.models.some(ready);
    const models = pick('models', L('사용할 AI 모델', 'AI model in use'), icon('brain'), m ? `${m.name} · ${m.model}` : some ? L('내장 규칙', 'Built-in rules') : L('설정 없음', 'None set up'));
    $('#bar').innerHTML = `<span class="group">${small('new', 'file', '새로 만들기', 'New', 'Ctrl+N')}${small('open', 'open', '열기', 'Open', 'Ctrl+O')}${small('save', 'save', '저장', 'Save', 'Ctrl+S')}</span><i class="line"></i><span class="group">${small('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { off: !this.state.undo })}${small('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { off: !this.state.redo })}</span><i class="line"></i>${this.view === 'start' ? '' : `<span class="tabs" id="tabs" role="tablist">${this.tabList()}</span><i class="line"></i>`}<span class="segment" role="group" aria-label="${L('보기', 'View')}">${views.map(([a, g, k, e, v], i) => button(a, g, L(k, e), { text: false, on: this.view === v, tip: `${L(k, e)} (${i + 1})` })).join('')}</span>${pick('modes', L('3D 보기 모드', 'How the 3D view looks'), icon('modes'), L(mode.ko, mode.en))}<span class="group">${small('switch-rulers', 'ruler', '눈금자', 'Rulers', '', { on: this.s.rulers })}${small('switch-grid', 'fivegrid', '5×5 격자', '5 × 5 grid', '', { on: this.s.grid })}${small('switch-scaleBar', 'scalebar', '축척', 'Scale', '', { on: this.s.scaleBar })}</span><span class="grow"></span><span class="group">${button('ai', 'ai', L('AI로 설계', 'Design with AI'), { cls: 'primary' })}${models}</span><i class="line"></i><span class="group">${pick('theme', L('테마 고르기', 'Choose a theme'), swatch, themeName(theme.id, lang()))}${small('nexttheme', 'palette', '다음 테마로', 'Next theme')}</span><i class="line"></i><span class="group"><button type="button" class="btn" data-act="language" title="${L('Switch to English', '한국어로 바꾸기')}" aria-label="${L('English', '한국어')}">${switchFlag(lang())}</button>${small('settings', 'gear', '설정', 'Settings')}${small('about', 'info', '정보', 'About')}</span>`;
    this.fitBar();
  }

  tabList() { return `${TABS.map(([id, g, k, e]) => `<button type="button" role="tab" aria-selected="${id === this.tab}" class="${id === this.tab ? 'on' : ''}" data-act="tools-${id}" title="${L(k, e)}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}`; }
  /** The toolbar takes one row: words go first from what stands right of the views, then from all tabs but the open one. */
  fitBar() {
    const bar = $('#bar');
    const rows = () => new Set([...bar.children].filter((x) => x.offsetWidth && !x.matches('.grow')).map((x) => { const r = x.getBoundingClientRect(); return Math.round((r.top + r.height / 2) / 12); })).size;
    for (const fit of [0, 1, 2, 3, 4]) { bar.dataset.fit = fit; if (rows() <= 1) break; }
  }
  tools() {
    const groups = TABS.find((t) => t[0] === this.tab)[4];
    const one = (id) => {
      const own = id[0] === '!';
      const [act, g, words, key] = own ? [id.slice(1), COMMANDS[id.slice(1)][0], L(...COMMANDS[id.slice(1)].slice(1)), ''] : [`tool-${id}`, TOOLS[id][0], toolName(id), keyOf(this.s, id)];
      return button(act, g, words, { cls: 'tool', on: own ? id === '!colours' && Boolean(this.coloured) : this.tool === id, tip: `${words}${key ? ` (${key})` : ''}` });
    };
    if ($('#tabs')) { $('#tabs').innerHTML = this.tabList(); this.fitBar(); }
    $('#tools').innerHTML = `<div class="row"><div class="pack"><div>${button('tool-', 'select', L('선택', 'Select'), { cls: 'tool', on: !this.tool, tip: `${L('선택', 'Select')} (Esc)` })}</div></div>${groups.map(([ko, en, list]) => `<div class="pack" role="group" aria-label="${L(ko, en)}"><div>${list.map(one).join('')}</div></div>`).join('')}<div class="options" id="options"></div></div>`;
    this.optionsRow();
  }
  /** Beside the tools: what the tool in hand can be told, and how it is used. */
  optionsRow() {
    const box = $('#options');
    if (!box) return;
    box.hidden = !this.tool;
    if (!this.tool) { box.innerHTML = ''; return; }
    const t = TOOLS[this.tool];
    const piece = this.tool === 'asset';
    const types = t && this.typesOf(t[3]);
    const name = piece ? this.typesOf('asset').find((x) => x.id === this.typeOf('asset'))?.name ?? '' : toolName(this.tool);
    box.innerHTML = `<b>${icon(piece ? 'asset' : t[0])}<span>${esc(name)}</span></b>${types?.length ? `<label class="field"><span>${L('유형', 'Type')}</span><select data-type>${types.map((x) => `<option value="${esc(x.id)}" ${x.id === this.typeOf(t[3]) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}${edit.fields(this)}<span class="help" title="${esc(this.help())}">${esc(this.help())}</span>`;
  }
  help() {
    if (this.tool === 'asset') return L('놓을 자리를 누르세요. R 로 돌립니다.', 'Click where it goes. R turns it.');
    const place = L('바닥 위의 점을 누르세요.', 'Click a point on the floor.');
    return {
      chain: L('점을 차례로 누르세요. Esc 로 끝냅니다. Shift 는 수평·수직.', 'Click points in turn, Esc ends. Shift keeps it straight.'), box: L('마주 보는 두 모서리를 누르세요.', 'Click two opposite corners.'), area: L('외곽을 차례로 누르고 Enter 로 닫으세요.', 'Click the outline in turn, Enter closes it.'), open: L('점을 차례로 누르고 Enter 로 끝내세요.', 'Click points in turn, Enter ends.'),
      line: L('시작점과 끝점을 누르세요.', 'Click the start and the end.'), two: L('시작점과 끝점을 누르세요.', 'Click the start and the end.'), hosted: L('벽 위를 누르세요.', 'Click on a wall.'), decal: L('벽 위를 누르고 그림 파일을 고르세요.', 'Click on a wall, then choose a picture file.'),
      host: { joint: L('보의 끝이나 기둥을 누르세요.', 'Click the end of a beam, or a column.'), fabric: L('바닥, 온통기초, 벽을 누르세요.', 'Click a floor, a foundation slab or a wall.') }[this.tool] ?? L('기둥, 보, 기초, 벽, 바닥을 누르세요.', 'Click a column, beam, footing, wall or floor.'),
      arc: L('시작점, 끝점, 휜 정도를 차례로 누르세요.', 'Click the start, the end, and how far it bows.'), spot: L('지형 위의 점을 누르세요.', 'Click a point on the terrain.'), text: L('글을 놓을 자리를 누르세요.', 'Click where the text goes.'), words: L('글자의 왼쪽 아래가 될 자리를 누르세요. R 로 돌립니다.', 'Click where the words begin. R turns them.'), mark: L('놓을 자리를 누르세요. R 로 돌립니다.', 'Click where it goes. R turns it.'),
      tag: L('태그를 달 부재를 누르세요.', 'Click the element to tag.'), any: L('점 하나, 선의 두 점, 또는 면의 외곽을 누르고 Enter 로 끝내세요.', 'Click a point, the ends of a line, or an outline, then Enter.'), on: L('매스, 자유 형상, 지붕을 누르세요.', 'Click a mass, a free form or a roof.'), three: L('꼭짓점, 그리고 두 방향의 점을 누르세요.', 'Click the corner, then a point on each side.'),
      curve: L('곡선 벽을 누르세요.', 'Click a curved wall.'), pair: L('가리킬 점과 글을 놓을 자리를 누르세요.', 'Click the point, then where the text goes.'), edit: L(...(edit.HELP[this.tool] ?? ['', ''])), place: { way: L('어디서 나가는지 누르세요. 가장 가까운 계단이나 바깥문까지 잽니다.', 'Click where the way starts. It leads to the nearest stair or outside door.'), slope: L('바닥, 지붕, 경사로 위를 누르세요.', 'Click on a floor, roof or ramp.') }[this.tool] ?? place,
      point: { skylight: L('지붕 위의 자리를 누르세요.', 'Click a place on a roof.'), dormer: L('기울어진 지붕 위의 자리를 누르세요.', 'Click a place on a sloping roof.'), inline: L('덕트나 배관 위를 누르세요.', 'Click on a duct or a pipe.') }[this.tool],
    }[TOOLS[this.tool][4]] ?? place;
  }

  /** The types of a category. Of the many pieces of the library: those of the same group as `like`. */
  typesOf(cat, like) {
    if (cat === 'asset') { const g = like && this.lib.assets.find((a) => a.id === like)?.group; return [...this.state.components.map((c) => ({ id: c.id, name: c.name })), ...this.lib.assets.filter((a) => !g || a.group === g).map((a) => ({ id: a.id, name: nameOf(a) }))]; }
    return this.state.types.filter((t) => t.cat === cat).map((t) => ({ id: t.id, name: this.typeName(t) }));
  }
  typeOf(cat) { return this.types[cat] ?? this.typesOf(cat)[0]?.id ?? ''; }
  /** Built-in types are named in Korean; in English their material and size say as much. */
  typeName(t) {
    if (lang() === 'ko') return t.name;
    const c = nameOf(this.lib.categories.find((x) => x.id === t.cat)).replace(/s$/, '');
    const layers = t.layers ?? [];
    const what = layers.length ? `${nameOf(this.lib.materials.find((m) => m.id === layers[0].material))} ${layers.reduce((a, l) => a + l.t, 0)}` : t.id.replace(/^\w+-/, '').replace(/-/g, ' ');
    return /[가-힣]/.test(t.name) ? `${c}: ${what}` : t.name;
  }

  leftPanel() { panels.left(this); }
  rightPanel() { panels.right(this); }

  lower() {
    const box = $('#lower');
    const tabs = [['check', 'problems', '문제', 'Problems'], ['schedule', 'table', '일람표', 'Schedules'], ['analysis', 'analysis', '구조', 'Structure'], ['energy', 'energy', '에너지', 'Energy'], ['spaces', 'spaces', '실 부하', 'Room loads'], ['ratios', 'ratios', '면적', 'Areas'], ['issues', 'issues', '이슈', 'Issues'], ['versions', 'compare', '버전 비교', 'Versions']];
    const head = `<header class="tabs">${tabs.map(([id, g, k, e]) => `<button type="button" class="${id === this.bottom && this.s.bottom ? 'on' : ''}" data-act="${id}" title="${L(k, e)}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}<span class="grow"></span>${panels.fold(this, 'bottom')}</header>`;
    if (!this.s.bottom) { box.innerHTML = head; return; }
    const panel = { check: () => this.review.panel(), schedule: tables.panel, analysis: studies.analysisPanel, energy: studies.energyPanel, spaces: studies.spacesPanel, ratios: studies.ratiosPanel, issues: exchange.issuesPanel, versions: exchange.versionsPanel }[this.bottom] ?? tables.panel;
    const at = this.drawn === this.bottom ? $('.scroll', box)?.scrollTop ?? 0 : 0;
    box.innerHTML = `${head}<div class="scroll">${panel(this)}</div>`;
    this.drawn = this.bottom;
    $('.scroll', box).scrollTop = at;
  }

  table() {
    const t = ask('schedule', { cat: this.scheduleOf });
    const material = (id) => nameOf(this.lib.materials.find((m) => m.id === id)) || id;
    const rows = t.rows.map((r) => r.map((v, i) => (t.columns[i] === 'material' ? material(v) : t.columns[i] === 'type' ? this.englishType(v) : t.columns[i] === 'host' ? nameOf(this.lib.categories.find((c) => c.id === v)) : t.columns[i] === 'use' ? tables.USES[v] ? L(...tables.USES[v]) : v : t.columns[i] === 'fitting' ? { elbow: L('엘보', 'Elbow'), tee: L('티', 'Tee') }[v] ?? v : v)));
    return { head: t.columns.map(column), rows, numeric: t.columns.map((c) => !['type', 'level', 'name', 'number', 'material', 'host', 'bar', 'fitting', 'size', 'circuit', 'use', 'mark', 'keynote', 'text', 'assembly', 'bend', 'sides', 'kind', 'sheet', 'revision', 'views'].includes(c)) };
  }
  englishType(name) { if (lang() === 'ko') return name; const t = this.state.types.find((x) => x.name === name); return t ? this.typeName(t) : nameOf(this.lib.assets.find((a) => a.ko === name)) || name; }

  status() {
    const n = Object.values(this.state.count).reduce((a, b) => a + b, 0);
    $('#status').innerHTML = this.view === 'start' ? `<span>${L('예제', 'Examples')} ${this.lib.samples.length}</span><span class="grow"></span><span>V${VERSION}</span>` : `${live.badge()}${this.review.badge()}<span class="grow"></span><span id="at"></span><span>${this.selected.size ? L(`${this.selected.size}개 선택`, `${this.selected.size} chosen`) : ''}</span><span>${L(`부재 ${n.toLocaleString()}개`, `${n.toLocaleString()} elements`)}</span><span>V${VERSION}</span>`;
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
    this.bar(); this.leftPanel(); this.rightPanel(); this.lower(); this.status(); this.arrange();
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
  get flat() { return ['plan', 'callout', 'ceiling'].includes(this.drawing.kind); }
  viewSpec() {
    const d = this.drawing;
    return d.kind === 'plan' ? { kind: 'plan', level: this.level, ...(this.under ? { under: this.under } : {}) } : d.kind === 'ceiling' ? { kind: 'ceiling', level: this.level, id: `c-${this.level}` } : d.kind === 'elevation' ? { kind: 'elevation', side: d.side, id: `e-${d.side}` } : this.state.views.find((x) => x.id === d.id);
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
    if (this.tool && this.tool !== 'asset' && !toolsOf(this.tab).includes(t)) this.tab = TABS.find((x) => toolsOf(x[0]).includes(t))[0];
    this.held();
    this.tools(); this.leftPanel(); this.rightPanel(); this.status(); this.mark();
  }
  /** The symbol in hand goes with the pointer. */
  held() { this.plan.ghosts = extra.ghost(this); this.plan.draw(); }

  note(kind, path, p = {}, host) {
    const view = this.drawing.kind === 'plan' ? '' : this.viewSpec().id;
    return this.do(() => ask('add', { elem: { cat: 'note', ty: '', level: this.level, path, host, p: { kind, ...(view ? { view } : {}), ...p } } }));
  }
  add(cat, path, extra = {}) { return this.do(() => ask('add', { elem: { cat, ty: this.typeOf(cat), level: this.level, path, ...extra } })); }
  /** A flat roof that becomes a pitched one needs a slope. */
  pitched(set) {
    const g = ask('get', { ids: [...this.selected] });
    if (g.every((x) => x.elem.cat === 'roof' && !(x.values.slope > 0))) set('slope', 25);
  }
  /** What a new element needs to know beyond its shape. */
  defaults(cat) {
    const i = this.state.levels.findIndex((l) => l.id === this.level);
    const h = this.state.levels[i + 1] ? this.state.levels[i + 1].z - this.state.levels[i].z : 3000;
    return { p: { wall: { height: h - 200 }, curtain: { height: h - 200 }, column: { height: h }, stair: { height: h }, brace: { height: h }, roof: { offset: h - 200 }, room: { name: L('실', 'Room'), number: String((this.state.count.room ?? 0) + 1) }, beam: { offset: h }, joists: { offset: h }, truss: { offset: h }, shaft: { height: Math.max(0, this.state.levels.at(-1).z - (this.state.levels[i]?.z ?? 0)) + 3000 }, lot: { maxCoverage: 60, maxRatio: 200 }, parking: { accessible: edit.value(this, 'accessible') || 0 }, area: { use: edit.value(this, 'use'), name: L('면적', 'Area') }, load: { fx: 0, fy: 0, fz: -Math.abs(edit.value(this, 'fz') || 0), case: edit.value(this, 'case') }, form: this.tool === 'sweep' ? { form: 'sweep' } : { height: 3000, ...(edit.value(this, 'form') ? { form: edit.value(this, 'form') } : {}) } }[cat] ?? {} };
  }

  click(p, hit, raw = p) {
    if (this.tool === 'asset') { this.add('asset', [p], { p: { rot: this.turn ?? 0 } }); return; }
    const [, , , cat, how] = TOOLS[this.tool];
    if (how === 'mark') { extra.mark(this, p); return; }
    if (how === 'words') { extra.letters(this, p); return; }
    if (how === 'decal') { const w = this.wallAt(p); if (w) extra.decal(this, w, p); else say(L('벽 위를 누르세요.', 'Click on a wall.'), true); return; }
    const d = this.plan.draft;
    if (how === 'edit') { edit.press(this, raw, this.plan.at(raw, edit.THROUGH)); return; }
    if (how === 'on') { if (['mass', 'form', 'roof'].includes(hit?.cat)) { this.add(cat, [], { host: hit.id, level: ask('get', { ids: [hit.id] })[0].elem.level }); } else say(L('매스, 자유 형상, 지붕을 누르세요.', 'Click a mass, a free form or a roof.'), true); return; }
    if (how === 'curve') { const w = this.plan.at(raw, edit.THROUGH); if (w?.cat === 'wall' && ask('get', { ids: [w.id] })[0].elem.p.bulge) this.note(edit.value(this, 'what'), [], {}, w.id); else say(L('곡선 벽을 누르세요.', 'Click a curved wall.'), true); return; }
    if (how === 'place') { this.place(p); return; }
    if (how === 'hosted') { const w = this.wallAt(p); if (w) this.add(cat, [p], { host: w }); else say(L('벽 위를 누르세요.', 'Click on a wall.'), true); return; }
    if (how === 'host') {
      if (cat === 'fabric' && !['floor', 'mat', 'wall'].includes(hit?.cat)) { say(L('바닥, 온통기초, 벽을 누르세요.', 'Click a floor, a foundation slab or a wall.'), true); return; }
      if (!(cat === 'fabric' ? ['floor', 'mat', 'wall'] : cat === 'joint' ? ['beam', 'column'] : ['column', 'beam', 'foundation', 'wall', 'floor']).includes(hit?.cat)) { say(cat === 'joint' ? L('보의 끝이나 기둥을 누르세요.', 'Click the end of a beam, or a column.') : L('기둥, 보, 기초, 벽, 바닥을 누르세요.', 'Click a column, beam, footing, wall or floor.'), true); return; }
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
      this.note(KIND[this.tool] ?? this.tool, d.splice(0), key ? { text: key } : {}, this.tool === 'keynote' ? host : undefined);
    } else if (d.length === 2 && how === 'two') {
      this.note(KIND[this.tool] ?? this.tool, d.splice(0), this.tool === 'matchline' ? { text: L('도면 이음선', 'MATCH LINE') } : {});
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
  /** Opens the ceiling plan of the level. */
  ceiling(level) { this.level = level; this.drawing = { kind: 'ceiling' }; if (this.view === '3d') this.view = 'plan'; this.tool = ''; this.redraw(true); this.tools(); this.leftPanel(); this.bar(); this.status(); this.arrange(); live.moved(this); }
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
    if (this.tool === 'pad') { if (d.length > 2) forms.ground(this, 'pad', d); } else if (cat === 'note') { if (d.length > (how === 'area' ? 2 : 1)) this.note(KIND[this.tool] ?? this.tool, d, this.tool === 'dim' ? extra.dimension(this) : this.tool === 'batting' ? { width: edit.value(this, 'width') } : {}); } else if (how === 'area' && d.length > 2) this.add(cat, d, this.defaults(cat));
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
    Object.assign(this, { shownLeft: '', shownRight: '', tint: null, tinted: false, analysis: null, energy: null, coloured: '' });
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
    if (this.saved) return true;
    const name = this.state.name || L('이름 없음', 'Untitled');
    const r = await keepIt(L('변경 내용을 저장할까요?', 'Save the changes?'), L(`‘${name}’에 저장하지 않은 변경이 있습니다. 저장하지 않으면 사라집니다.`, `${name} has changes that are not saved. They are lost if you do not save them.`));
    if (r === 'save') { await this.keepFile(); return this.saved; }
    return r === 'drop';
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
    } else { this.save(this.file('mbs'), data, 'application/json'); remember(this.state.name, text); }
    this.base = text; this.saved = text === share.text(); this.arrange(); this.keepsake.now(true);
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
    const ok = this.openText(text);
    if (ok && !desk.desktop) remember(this.state.name, text);
    return ok;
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
      case 'recent': case 'unrecent': case 'folder': case 'continue': case 'tidy': case 'nexttip': case 'wish': case 'scene': case 'template': home.COMMANDS[a](this, rest); break;
      case 'menu': this.menu(rest); break;
      case 'new': if (await this.leave()) { const n = this.s; const info = Object.fromEntries([['author', n.author], ['client', n.client], ['place', n.place], ['units', n.units]].filter(([k, v]) => v && v !== { place: 'seoul', units: 'mm' }[k])); ask('new', { name: L('새 건물', 'New building'), storeys: n.storeys, storey: n.storey, info }); this.opened(n.view); } break;
      case 'open': this.open(); break;
      case 'save': await this.keepFile(); break;
      case 'saveas': await this.keepFile(true); break;
      case 'win': desk.windowDo(rest); break;
      case 'guide': case 'lessons': docs.guide(this, a === 'guide' ? 'guide' : 'tutorial'); break;
      case 'export': if (rest === 'gbxml' && !this.state.count.room) { say(L('실이 있어야 합니다. ‘실 자동 인식’으로 만드세요.', 'It takes rooms. Make them with Find rooms.'), true); break; } this.save(this.file(rest === 'gbxml' ? 'xml' : rest), bytes('export', { format: rest, level: this.level, look: this.look }), 'application/octet-stream'); break;
      case 'picture': this.show(this.view === 'plan' ? 'split' : this.view); this.save(this.file('png'), await (await fetch(this.v3.picture())).blob(), 'image/png'); break;
      case 'csv': { const own = tables.csv(this); if (own) { this.save(this.file('csv'), own, 'text/csv'); break; } const t = this.table(); const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : /^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v); this.save(this.file(`${this.scheduleOf}.csv`), `\ufeff${[t.head, ...t.rows].map((r) => r.map(q).join(',')).join('\r\n')}`, 'text/csv'); break; }
      case 'undo': case 'redo': if (ask(a)) this.changed(); break;
      case 'view': this.show(rest); break;
      case 'look': this.show(this.view === 'plan' ? '3d' : this.view); this.v3.look(rest); break;
      case 'style': this.keep({ style: rest }); this.show(this.view === 'plan' ? 'split' : this.view); this.v3.restyle(rest); this.bar(); break;
      case 'modes': gallery(this, $('[data-act=modes]')); break;
      case 'fit': this.plan.fit(); if (this.view !== 'plan') this.v3.look(); break;
      case 'panel': case 'side': this.keep({ [rest]: !this.s[rest] }); this.arrange(); break;
      case 'switch': this.keep({ [rest]: !this.s[rest] }); this.options(); this.bar(); break;
      case 'tools': this.tab = rest; this.tools(); break;
      case 'tool': if (rest) this.setTool(rest); else { this.tool = this.tool || 'wall'; this.setTool(this.tool); } break;
      case 'tab': this.left = rest; if (!this.s.left) { this.keep({ left: true }); this.arrange(); } this.leftPanel(); break;
      case 'ceilings': this.ceiling(Number(rest) || this.level); break;
      case 'recover': this.recover(this.lost); break;
      case 'forget': this.lost = null; this.final = null; drop(); this.home(); break;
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
      case 'delete': if (need() && (!this.s.sure || await confirm(L('지우기', 'Delete'), L(`고른 부재 ${ids.length}개를 지울까요?`, `Delete the ${ids.length} chosen elements?`), L('지우기', 'Delete')))) this.do(() => ask('remove', { ids })); break;
      case 'attach': case 'detach': case 'eaves': case 'dampers': case 'wires': case 'splitplan': case 'cutheight': case 'keyed': case 'units': case 'transfer': case 'newpicture': case 'dxfview': extra.COMMANDS[a](this, ids); break;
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
      case 'theme': showMenu(THEMES.map((t) => ({ swatch: t.swatch, label: themeName(t.id, lang()), checked: t.id === this.s.theme, run: () => this.dress(t.id) })), $('[data-act=theme]'), 'two'); break;
      case 'nexttheme': { const t = nextThemeId(this.s.theme); this.dress(t === CUSTOM ? THEMES[0].id : t); break; }
      case 'language': this.keep({ language: lang() === 'ko' ? 'en' : 'ko' }); setLanguage(this.s.language); this.relabel(); break;
      case 'settings': settings(this, rest || 'general'); break;
      case 'about': this.about(); break;
      case 'tutorial': this.teach(); break;
      case 'keys': this.keys(); break;
      case 'shortcuts': settings(this, 'keys'); break;
      default: console.error(`unknown command ${act}`);
    }
  }
  dress(id) { this.keep({ theme: id }); this.theme(); this.bar(); }
  model3dIfShown() { if (this.view === 'plan') this.stale = true; else this.model3d(); }
  relabel() {
    const was = this.view;
    this.frame();
    desk.fitWindow();
    this.theme();
    if (was === 'start') this.home(); else { this.redraw(); }
    if (this.tutorial.running) this.tutorial.show();
  }

  menu(id) {
    const at = $(`[data-act="menu-${id}"]`);
    const m = (act, glyph, ko, en, key = '', more = {}) => ({ icon: glyph, label: L(ko, en), key, run: () => this.run(act), ...more });
    const work = this.view !== 'start';
    const only = (list) => (work ? list : []);
    const items = {
      file: [m('new', 'file', '새로 만들기', 'New', 'Ctrl+N'), m('open', 'open', '열기…', 'Open…', 'Ctrl+O'), m('home', 'home', '시작 화면', 'Start page'), ...only([null, m('save', 'save', '저장', 'Save', 'Ctrl+S'), ...(desk.desktop ? [m('saveas', 'saveas', '다른 이름으로 저장…', 'Save as…', 'Ctrl+Shift+S')] : []), m('import-ifc', 'import', 'IFC 열기…', 'Open IFC…'), m('import-dxf', 'pen', 'DXF 가져오기…', 'Import DXF…'), m('links', 'link', '건물 연결…', 'Link buildings…'), m('scan', 'scan', '점구름…', 'Point clouds…'), m('compare', 'compare', '다른 버전과 비교…', 'Compare with a version…'), m('merge', 'merge', '병합…', 'Merge…'), m('live', 'live', '함께 작업…', 'Work together…'), null, m('print', 'print', '지금 도면 인쇄…', 'Print this drawing…', 'Ctrl+P'), m('printsheets', 'sheet', '시트 모두 인쇄…', 'Print all sheets…'), null, m('export-ifc', 'cube', 'IFC 내보내기', 'Export IFC'), m('export-gbxml', 'gbxml', 'gbXML 내보내기 (에너지)', 'Export gbXML (energy)'), m('export-dxf', 'plan', '평면을 DXF로 내보내기', 'Export the plan as DXF'), m('dxfview', 'elevation', '지금 도면을 DXF로 내보내기', 'Export this drawing as DXF'), m('export-glb', 'export', 'glTF(GLB) 내보내기', 'Export glTF (GLB)'), m('export-obj', 'mass', 'OBJ 내보내기', 'Export OBJ'), m('export-stl', 'floor', 'STL 내보내기', 'Export STL'), m('picture', 'eye', '3D 그림 저장', 'Save the 3D picture')])],
      edit: only([m('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { disabled: !this.state.undo }), m('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { disabled: !this.state.redo }), null, m('all', 'select', '이 층 모두 선택', 'Choose all on this level', 'Ctrl+A'), m('copy', 'copy', '복사', 'Copy', 'Ctrl+D'), m('up', 'up', '위층으로 복사', 'Copy to the level above'), m('rotate', 'rotate', '90° 돌리기', 'Turn 90°'), m('mirror', 'mirror', '좌우 대칭 복사', 'Mirrored copy'), m('array', 'array', '배열…', 'Array…'), m('group', 'group', '그룹으로 묶기', 'Group', 'Ctrl+G'), m('similar', 'similar', '같은 유형 모두 선택', 'Select all alike'), m('delete', 'trash', '지우기', 'Delete', 'Del'), null, m('materials', 'materials', '재료…', 'Materials…'), m('globals', 'globals', '전역 매개변수…', 'Global parameters…'), m('keyed', 'keyed', '키 일람표…', 'Key schedules…'), m('units', 'units', '단위·기준점·북쪽…', 'Units, base point, north…'), m('transfer', 'transfer', '다른 건물의 기준 가져오기…', 'Standards of another building…'), m('types', 'types', '유형…', 'Types…'), m('component', 'component', '부품 만들기…', 'Make a component…'), m('script', 'script', '시각적 스크립트…', 'Visual script…'), m('aiedit', 'wand', '말로 고치기…', 'Change in words…')]),
      view: [...only([m('view-plan', 'plan', '평면', 'Plan', '1', { checked: this.view === 'plan' }), m('view-3d', 'cube', '3D', '3D', '2', { checked: this.view === '3d' }), m('view-split', 'split', '나란히', 'Both', '3', { checked: this.view === 'split' }), m('fit', 'fit', '화면에 맞추기', 'Fit to the window', 'Home'), null, m('look-iso', 'mass', '비스듬히 보기', 'From a corner'), m('look-top', 'floor', '위에서 보기', 'From above'), m('look-south', 'elevation', '남쪽에서 보기', 'From the south'), null, m('modes', 'modes', '보기 모드: 야간, 스케치, 뼈대…', 'Ways to show it: night, sketch, bones…'), m('style-night', 'moon', '야간', 'Night', '', { checked: this.s.style === 'night' }), m('style-sketch', 'sketchy', '스케치', 'Sketch', '', { checked: this.s.style === 'sketch' }), m('style-frame', 'bones', '뼈대 (엑스레이)', 'Bones (X-ray)', '', { checked: this.s.style === 'frame' }), m('style-shaded', 'shade', '음영과 선', 'Shaded with lines', '', { checked: this.s.style === 'shaded' }), null, m('underlay', 'underlay', '아래층 비치기…', 'Underlay…'), m('cutheight', 'cutheight', '평면 자르는 높이…', 'Cut height of the plan…'), m('cutbox', 'cutbox', '단면 상자·분해', 'Section box and explode'), m('looks', 'template', '보기 규칙과 템플릿…', 'View rules and templates…'), m('sun', 'sun', '해와 그림자', 'Sun and shadow'), m('walk', 'walk', '걸어 보기', 'Walk through'), m('render', 'render', '렌더링…', 'Render…'), null]), m('nexttheme', 'palette', '다음 테마로', 'Next theme'), { flag: switchFlag(lang()), label: L('English', '한국어'), run: () => this.run('language') }],
      help: [m('tutorial', 'learn', '튜토리얼 시작', 'Start the tutorial'), m('lessons', 'lesson', '튜토리얼 문서', 'Tutorial document'), m('guide', 'guide', '사용 설명서', 'User’s guide'), m('keys', 'shortcuts', '단축키', 'Shortcuts', 'F1'), m('about', 'info', '프로그램 정보', 'About')],
    }[id];
    showMenu(items.length ? items : [m('new', 'file', '새로 만들기', 'New')], at);
  }

  objectMenu(id, e) {
    if (id && !this.selected.has(id)) this.pick(id);
    const m = (act, glyph, ko, en, key = '') => ({ icon: glyph, label: L(ko, en), key, run: () => this.run(act) });
    const fit = id ? forms.fitting(this, ask('get', { ids: [...this.selected].slice(0, 200) })) : [];
    showMenu(id ? [...fit.map(([a, g, k, x]) => m(a, g, k, x)), ...(fit.length ? [null] : []), m('copy', 'copy', '복사', 'Copy', 'Ctrl+D'), m('up', 'up', '위층으로 복사', 'Copy to the level above'), m('rotate', 'rotate', '90° 돌리기', 'Turn 90°'), m('mirror', 'mirror', '좌우 대칭 복사', 'Mirrored copy'), null, m('delete', 'trash', '지우기', 'Delete', 'Del')] : [m('fit', 'fit', '화면에 맞추기', 'Fit to the window', 'Home'), m('all', 'select', '이 층 모두 선택', 'Choose all on this level', 'Ctrl+A'), m('rooms', 'room', '실 자동 인식', 'Find rooms')], { x: e.clientX, y: e.clientY });
  }

  /** Only the models that are set up can be chosen here. */
  modelMenu() {
    const list = this.s.models.filter(ready);
    showMenu(!list.length ? [{ icon: 'brain', label: L('설정 없음 (설정 창의 ‘AI 모델’에서 추가)', 'None set up (add one in Settings, AI models)'), disabled: true }] : list.map((m) => ({ icon: 'brain', label: `${m.name} · ${m.model}`, checked: this.model?.id === m.id, run: () => { this.keep({ model: m.id }); this.bar(); } })), $('[data-act=models]'));
  }

  // ───────────── dialogs

  /** `wish`: words that were typed already; the building is made from them at once. */
  async design(wish = '') {
    const m = this.model;
    const scheme = this.state.info.scheme;
    const wishes = L(['지상 7층 지하 2층 유리 커튼월 업무 시설, 옥상 정원', '벽돌로 된 3층 초등학교와 체육관', '전면창이 있는 목조 2층 주택', '바다를 보는 8층 리조트 호텔, 지하 주차장'], ['A 7-storey glass office with 2 basement floors and a roof garden', 'A 3-storey brick school with a gym', 'A 2-storey timber house with panorama windows', 'An 8-storey resort hotel with parking']);
    let stop = null;
    await dialog({
      id: 'design', icon: 'ai', title: L('AI로 설계', 'Design with AI'), width: 640,
      body: `<p class="note">${icon(m ? 'link' : 'home')}<span>${m ? esc(L(`${m.name} · ${m.model} 이(가) 설계안을 만듭니다.`, `${m.name} · ${m.model} makes the scheme.`)) : L('내장 규칙이 용도, 층수, 면적, 재료 낱말을 읽어 만듭니다. 더 자유로운 요청은 설정에서 AI 모델을 연결하세요.', 'Built-in rules read the use, storeys, area and materials. Connect an AI model in Settings for freer wishes.')}</span></p><label class="wide"><span>${L('어떤 건물을 원하세요?', 'What building would you like?')}</span><textarea rows="4" data-wish autofocus></textarea></label><div class="chips">${wishes.map((w) => `<button type="button" class="btn" data-w>${esc(w)}</button>`).join('')}</div>${m && scheme ? `<label class="check"><input type="checkbox" data-refine><span>${L('지금 건물의 설계안을 고치기', 'Change the scheme of the present building')}</span></label>` : ''}<p class="note">${icon('info')}<span>${L('지금 모델을 새 건물로 바꿉니다. 실행 취소로 되돌릴 수 있습니다.', 'This replaces the present model. Undo brings it back.')}</span></p><p class="error" data-error hidden></p>`,
      buttons: [['cancel', 'close', L('취소', 'Cancel')], ['go', 'ai', L('만들기', 'Create'), true]],
      mount: (box) => box.addEventListener('click', (e) => { const w = e.target.closest('[data-w]'); if (w) { $('[data-wish]', box).value = w.textContent; $('[data-wish]', box).focus(); } }) ?? (wish && setTimeout(() => { $('[data-wish]', box).value = wish; $('[data-b=go]', box).click(); })),
      press: async (b, box) => {
        if (b !== 'go') { stop?.abort(); return true; }
        if (stop) return false;
        const fail = (t) => { const p = $('[data-error]', box); p.textContent = t; p.hidden = false; };
        const words = $('[data-wish]', box).value.trim();
        if (!words) { fail(L('원하는 건물을 적어 주세요.', 'Describe the building first.')); return false; }
        const go = $('[data-b=go]', box);
        stop = new AbortController();
        go.disabled = true; $('span', go).textContent = L('만드는 중…', 'Working…');
        try {
          const s = await ai.design(m, words, $('[data-refine]', box)?.checked ? scheme : null, stop.signal);
          if (!box.isConnected) return true;
          ask('generate', { scheme: s, names: lang() });
          this.opened();
          this.saved = false; this.arrange();
          if (this.s.sizing) this.review.strengthen(true);
          return true;
        } catch (e) {
          if (e.name !== 'AbortError') fail(problem(e));
          return false;
        } finally { stop = null; go.disabled = false; $('span', go).textContent = L('만들기', 'Create'); }
      },
    });
    stop?.abort();
  }

  async about() { const build = desk.desktop ? await desk.invoke('app_info') : null; dialog({ id: 'about', icon: 'info', title: L('프로그램 정보', 'About'), width: 480, body: `<div class="about"><img src="./assets/icon.svg" alt=""><div><h3>MyBuildingSketch V${VERSION}</h3><p>${L('건물 정보 모델링: 평면, 3D, 도면, 일람표를 하나의 모델에서.', 'Building information modelling: plans, 3D, drawings and schedules from one model.')}</p></div></div><dl><dt>${L('만든이', 'Author')}</dt><dd>SHKWON(knix008@naver.com)</dd><dt>${L('엔진', 'Engine')}</dt><dd>Rust · WebAssembly</dd><dt>3D</dt><dd>three.js (MIT)</dd>${build ? `<dt>${L('빌드', 'Build')}</dt><dd>${esc(`${new Date(build.buildTime * 1000).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-GB')} · ${build.commit}`)}</dd><dt>${L('대상', 'Target')}</dt><dd>${esc(`${build.target} · Tauri ${build.tauri}`)}</dd>` : ''}</dl>` }); }
  keys() { dialog({ id: 'keys', icon: 'table', title: L('단축키', 'Shortcuts'), width: 560, body: `<dl class="keys">${Object.keys(TOOLS).filter((t) => keyOf(this.s, t)).map((t) => `<dt><kbd>${esc(keyOf(this.s, t))}</kbd></dt><dd>${esc(toolName(t))}</dd>`).join('')}${[['1 2 3', L('평면, 3D, 나란히', 'Plan, 3D, both')], ['Home', L('화면에 맞추기', 'Fit')], ['Enter', L('외곽선 닫기', 'Close an outline')], ['Esc', L('그리기 끝내기', 'Stop drawing')], ['Del', L('지우기', 'Delete')], ['Ctrl+Z / Y', L('실행 취소 / 다시 실행', 'Undo / redo')], ['Ctrl+D', L('복사', 'Copy')], ['Ctrl+G', L('그룹으로 묶기', 'Group')], ['Ctrl+P', L('인쇄', 'Print')], ['Ctrl+S', L('저장', 'Save')]].map(([k, v]) => `<dt><kbd>${k}</kbd></dt><dd>${v}</dd>`).join('')}</dl>`, buttons: [['change', 'shortcuts', L('단축키 바꾸기…', 'Change the keys…')], ['ok', 'check', L('확인', 'OK'), true]] }).then((r) => { if (r === 'change') settings(this, 'keys'); }); }

  // ───────────── start page and tutorial

  home() {
    this.view = 'start';
    this.tool = '';
    // First the frame of the page, then its cards: they are measured as they stand.
    this.bar(); this.status(); this.arrange();
    home.draw(this);
  }
  /** An example as it stands and, under the pointer, while it is being built (made by `cargo xtask samples`). */
  picturesOf(s) { return `<span class="shots"><img src="./samples/pictures/${s.id}.webp" alt="" loading="lazy" width="560" height="250"><img src="./samples/pictures/${s.id}-frame.webp" alt="" loading="lazy" width="560" height="250"></span>`; }

  /** Offers the tutorial: its ten steps to look through, to begin with any of them. */
  async welcome() {
    const steps = lessons();
    const done = this.s.lessons;
    let at = Math.max(0, steps.findIndex((_, i) => !done.includes(i)));
    const shown = () => `<img src="./doc/images/${lang()}/step${at + 1}.webp" alt=""><b><i>${at + 1}</i><span>${esc(steps[at].title)}</span></b><p>${esc(steps[at].text)}</p>`;
    const r = await dialog({
      id: 'welcome', icon: 'learn', title: L('튜토리얼', 'Tutorial'), width: 780,
      body: `<div class="offer"><div class="offer-head"><img src="./assets/icon.svg" alt=""><div><h3>${L('튜토리얼을 시작할까요?', 'Start the tutorial?')}</h3><p>${L('작은 집을 열 단계로 직접 지으며 배웁니다. 막히면 프로그램이 대신 해 줍니다. 도움말에서 언제든 다시 시작할 수 있습니다.', 'Build a small house yourself in ten steps. If you get stuck, the program does the step for you. You can start it again from Help at any time.')}</p></div></div><div class="offer-look" data-look>${shown()}</div><div class="offer-steps">${steps.map((s, i) => `<button type="button" class="${i === at ? 'on' : ''} ${done.includes(i) ? 'done' : ''}" data-step="${i}"><i>${i + 1}</i><span>${esc(s.title)}</span>${done.includes(i) ? icon('check') : ''}</button>`).join('')}</div><label class="check"><input type="checkbox" data-again ${this.s.tutorial ? '' : 'checked'}><span>${L('다시 보지 않기', 'Don’t show this again')}</span></label></div>`,
      buttons: [['later', 'clock', L('나중에', 'Not now')], ['look', 'sample', L('예제 둘러보기', 'See the examples')], ['go', 'play', L('튜토리얼 시작', 'Start the tutorial'), true]],
      mount: (box) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (!b) return; at = Number(b.dataset.step); for (const o of box.querySelectorAll('[data-step]')) o.classList.toggle('on', o === b); $('[data-look]', box).innerHTML = shown(); }),
      press: (b, box) => { this.keep({ tutorial: !$('[data-again]', box).checked }); },
    });
    if (r === 'go') this.teach(at);
    if (r === 'look') $('[data-card=examples]')?.scrollIntoView({ behavior: 'smooth' });
  }
  /** From the first step, or from another one with the house as it stands by then. */
  async teach(from = 0) {
    if (!(await this.leave())) return;
    ask('new', { name: L('튜토리얼 집', 'Tutorial house') });
    this.opened('plan');
    this.plan.origin = [4500, 3500]; this.plan.scale = Math.min(this.plan.canvas.clientWidth / 16000, this.plan.canvas.clientHeight / 12000);
    this.keep({ left: true, right: true });
    this.arrange();
    this.tutorial.start(from);
  }
  finished() { this.keep({ tutorialDone: true }); say(L('집이 완성되었습니다. 이제 예제를 열거나 직접 그려 보세요.', 'The house is done. Open an example or draw your own.')); }

  // ───────────── input

  wire() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act], [data-sample], [data-trouble], [data-group], [data-piece], [data-find], [data-topic], [data-shelf], [data-kind-of], [data-more-of]');
      if (!b || b.disabled || !root.contains(b)) return;
      if (b.dataset.act !== undefined) this.run(b.dataset.act);
      else if (b.dataset.shelf || b.dataset.kindOf || b.dataset.moreOf) panels.shelf(this, b);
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
      else if (d.key === 'text' && this.selected.size && ask('get', { ids: [[...this.selected][0]] })[0].elem.cat === 'letters') extra.reword(this, [...this.selected], t.value);
      else if (d.key) { const v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : ['phase', 'gone'].includes(d.key) ? (t.value === '' ? null : Number(t.value)) : t.value === '' && !['shape', 'form', 'text', 'name', 'use'].includes(d.key) ? null : t.value; this.do(() => { const set = (key, value) => ask('set', { ids: [...this.selected], key, value }); if (d.key === 'shape' && ['shed', 'gable', 'hip'].includes(v)) this.pitched(set); return set(d.key, v); }); }
    });
    document.addEventListener('input', (e) => { if ('search' in e.target.dataset) { this.search = e.target.value; const at = e.target.selectionStart; this.leftPanel(); const i = $('[data-search]'); i.focus(); i.setSelectionRange(at, at); } });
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
      if (k === 'r' && (this.tool === 'asset' || ['mark', 'words'].includes(TOOLS[this.tool]?.[4]))) { this.turn = ((this.turn ?? 0) + 90) % 360; this.held(); say(L(`${this.turn}° 로 놓습니다.`, `Placed at ${this.turn}°.`)); return; }
      const view = { 1: 'plan', 2: '3d', 3: 'split' }[k];
      if (view) { go(`view-${view}`); return; }
      const tool = Object.keys(TOOLS).find((t) => keyOf(this.s, t).toLowerCase() === k);
      if (tool) go(`tool-${tool}`);
    });
    addEventListener('beforeunload', (e) => { if (!this.saved && !desk.desktop) e.preventDefault(); });
  }
}

new App().boot().catch((e) => { console.error(e); root.innerHTML = `<p class="fatal">${esc(e.message)}</p>`; });
