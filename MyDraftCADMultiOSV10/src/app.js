// The program: its frame, the commands, the tool at work, files. The engine holds the drawings and
// knows every tool; the page shows them and passes on what the user does.
import * as engine from './engine.js';
import { setLanguage, L, lang, problem, nameOf, kindName, lineName, SNAPS } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, showMenu, closeMenu, dialog, dialogOpen, confirm, keepIt, form, say, notice, pickFile, base64, thumb } from './ui.js';
import { THEMES, themeName, applyTheme, applyFont, resolveTheme } from './themes.js';
import { switchFlag, flagOf } from './flags.js';
import { watchNumbers } from './numbers.js';
import { found, mark, reveal, toggle } from './toolbox.js';
import * as settings from './settings.js';
import * as panels from './panels.js';
import * as parts from './parts.js';
import * as forms from './forms.js';
import * as own from './own.js';
import * as home from './home.js';
import * as desk from './desktop.js';
import * as keepsake from './keepsake.js';
import { View } from './view.js';
import { Tutorial } from './tutorial.js';
import { Scenery } from './scenery.js';
import { Models, isModel, WRITES, KINDS as SHAPES } from './solid/model.js';
import * as beside from './solid/side.js';
import { STARTS } from './solid/starts.js';
import * as talk from './ai/talk.js';
import { toModel, toDrawing } from './convert.js';
import * as remote from './ai/remote.js';

const { ask, bytes, text } = engine;
export const VERSION = '1.0.0';
const root = $('#app');
const HOLD = [['h', 'holdh', '수평으로만', 'Only level'], ['v', 'holdv', '수직으로만', 'Only upright'], ['both', 'tool:line_angle', '직교', 'Orthogonal']];
const SNAPPERS = ['grid', 'end', 'middle', 'center', 'quadrant', 'cross', 'entity', 'distance', 'perpendicular', 'tangent'];
/** A point found from two others: while a tool waits for a point. */
const AIDS = [['mid', '두 점의 가운데 (m2p)', 'Middle of two points (m2p)'], ['cross', '두 선의 교점 (xx)', 'Where two lines meet (xx)']];
/** Keys of the program: shown in the window of shortcuts. */
export const KEYS = [
  ['Ctrl+N', '새 도면', 'New drawing'], ['Ctrl+O', '열기', 'Open'], ['Ctrl+S', '저장', 'Save'], ['Ctrl+Shift+S', '다른 이름으로 저장', 'Save as'], ['Ctrl+W', '탭 닫기', 'Close the tab'], ['Ctrl+Tab', '다음 탭', 'Next tab'], ['Ctrl+P', '인쇄', 'Print'],
  ['Ctrl+Z', '실행 취소', 'Undo'], ['Ctrl+Y', '다시 실행', 'Redo'], ['Ctrl+X', '잘라내기', 'Cut'], ['Ctrl+C', '복사', 'Copy'], ['Ctrl+V', '붙여넣기', 'Paste'], ['Ctrl+A', '모두 선택', 'Select all'], ['Ctrl+I', '선택 뒤집기', 'Invert the selection'], ['Del', '지우기', 'Delete'],
  ['Enter', '끝내기 · 마지막 도구 다시', 'Finish · last tool again'], ['Esc', '되돌아가기 · 그만두기', 'Step back · stop'], ['Space', '명령줄로', 'To the command line'],
  ['+  −', '확대 · 축소', 'Zoom in · out'], ['F', '전체 보기', 'Show everything'], ['F2', '빠른 표시', 'Draft display'], ['F3', '선 굵기 보기', 'Show line widths'], ['F6', 'AI로 설계', 'Design with AI'], ['F4', '용지 보기', 'Show the paper'], ['F7', '격자', 'Grid'], ['F8', '직교', 'Orthogonal'], ['F9', '격자에 맞춤', 'Snap to the grid'], ['F1', '사용 설명서', 'User’s guide'],
];
/** Those of the 3D window that differ. */
const KEYS3 = [
  ['S', '스케치 시작', 'Start a sketch'], ['E', '돌출', 'Extrude'], ['R', '회전체', 'Revolve'], ['Q', '밀고 당기기', 'Press and pull'], ['H', '구멍', 'Hole'], ['B', '모깎기', 'Fillet'], ['M', '이동', 'Move'], ['I', '재기', 'Measure'], ['J', '관절', 'Joint'], ['P', '움직이기 · 멈춤', 'Play · pause'],
  ['L  R  C  A', '스케치에서 선 · 사각형 · 원 · 호', 'In a sketch: line · rectangle · circle · arc'], ['D  T  O  P', '스케치에서 치수 · 자르기 · 간격 · 투영', 'In a sketch: dimension · trim · offset · project'],
  ['1  3  7', '정면 · 오른쪽 · 위', 'Front · right · top'], ['Ctrl+1  3  7', '뒤 · 왼쪽 · 아래', 'Back · left · bottom'], ['Home', '비스듬히 보기', 'The usual view'], ['F', '전체 보기', 'Show everything'], ['N', '스케치 면을 바로 보기', 'Face the sketch'], ['+  −', '확대 · 축소', 'Zoom in · out'],
  ['Enter', '확인 · 마지막 명령 다시', 'OK · last command again'], ['Esc', '되돌아가기 · 그만두기', 'Step back · stop'], ['Del', '지우기', 'Delete'], ['F6', 'AI로 설계', 'Design with AI'], ['Space', '명령줄로', 'To the command line'], ['F7', '격자', 'Grid'], ['Ctrl+Z  Y', '실행 취소 · 다시 실행', 'Undo · redo'],
];
const read = (e) => (e.type === 'checkbox' ? e.checked : e.type === 'number' ? Number(e.value) : e.value);

class App {
  constructor() {
    this.s = settings.load();
    this.version = VERSION;
    this.view = 'start';
    this.paths = new Map();
    this.log = [];
    this.filter = {};
    this.block = '';
    this.grips = [];
    this.mine = [];
    this.samples = [];
    this.scripts = [];
    this.tutorial = new Tutorial(this);
    this.solid = new Models(this);
    setLanguage(this.s.language);
    notice(this.s.notice);
  }
  async begin() {
    this.theme();
    await engine.start();
    this.table = ask('table');
    this.library = new parts.Library();
    this.tool = Object.fromEntries(this.table.tools.map((t) => [t.id, t]));
    const list = await fetch('./samples/index.json').then((r) => (r.ok ? r.json() : null), () => null);
    if (list) { this.samples = list.samples; }
    this.mine = await keepsake.parts();
    own.apply(this);
    this.restore();
    this.state = ask('state');
    this.dims = ask('doc').dims;
    this.frame();
    this.wire();
    watchNumbers();
    this.keepsake = new keepsake.Keepsake(this);
    const last = await keepsake.last();
    if (last?.list?.length) this.lost = last;
    this.home();
    this.ready = true;
    this.arrange();
    await desk.start(this);
    window.__app = this;
    await remote.start(this);
    if (this.view !== 'start') return;
    if (this.s.start === 'blank') this.show('draw');
    else if (this.s.start === 'last' && this.lost) await this.recover();
    else if (this.s.tutorial) this.welcome();
  }
  keep(patch) { Object.assign(this.s, patch); settings.save(this.s); }
  /** Snapping and the settings of the tools as they were used last. */
  restore() {
    ask('snaps', { to: { ...ask('state').snap, ...this.s.snap } });
    for (const [tool, all] of Object.entries(this.s.tools)) for (const [k, v] of Object.entries(all)) if (this.tool[tool]?.opts.some((o) => o.k === k)) ask('option', { tool, k, v });
  }

  // ───────────── the frame

  frame() {
    document.title = 'MyDraftCAD';
    const [view, back, space] = [$('#view'), $('#back'), $('#view3')];
    root.innerHTML = `<header id="title" data-tauri-drag-region><button type="button" class="logo" data-act="home" title="${L('시작 화면', 'Start page')}"><img src="./assets/icon.svg" alt=""><b>MyDraftCAD</b><small>v${VERSION}</small></button>${button('home-toggle', 'home', L('홈', 'Home'), { cls: 'home-button' })}<nav id="menus">${[['file', 'file', '파일', 'File'], ['edit', 'select', '편집', 'Edit'], ['view', 'eye', '보기', 'View'], ['draw', 'pen', '도구', 'Tools'], ['help', 'learn', '도움말', 'Help']].map(([id, g, k, e]) => button(`menu-${id}`, g, L(k, e), { cls: 'bare' })).join('')}</nav><span id="doc" data-tauri-drag-region></span><span class="grow" data-tauri-drag-region></span><span class="sides" id="sides"></span>${desk.windowButtons()}</header>
    <div id="bar"></div>
    <main id="work"><aside id="left"></aside>${panels.splitter('left')}<section id="center"><div id="docs"></div><div id="view"></div><div id="view3" hidden></div>${panels.splitter('bottom')}<div id="lower"></div></section>${panels.splitter('right')}<aside id="right"></aside></main><div id="back" aria-hidden="true"></div><main id="start"></main><footer id="status"></footer>`;
    if (back) $('#back').replaceWith(back);
    let wide = 0;
    new ResizeObserver(() => { const w = $('#bar')?.clientWidth; if (w && w !== wide) { wide = w; this.fitBar(); } }).observe($('#bar'));
    if (space) $('#view3').replaceWith(space);
    if (view) $('#view').replaceWith(view); else { this.view2d = new View($('#view'), this); this.view2d.colours(this.colours.colors, this.colours.dark); }
    this.bar(); this.status(); panels.left(this); panels.right(this); panels.lower(this); this.docs();
  }
  theme() {
    this.colours = resolveTheme(this.s.theme, matchMedia('(prefers-color-scheme: dark)').matches);
    applyTheme(this.colours);
    applyFont(this.s);
    this.view2d?.colours(this.colours.colors, this.colours.dark);
    if (this.solid.view) this.solid.colours();
    this.scenery?.theme(this.colours.colors, this.colours.dark);
  }
  /** Settings were changed. */
  applied(tongue) {
    this.theme();
    notice(this.s.notice);
    remote.apply(this);
    if (tongue) { this.relabel(); return; }
    if (this.view === 'start') this.home(); else this.refresh(true);
    this.arrange();
  }
  relabel() {
    setLanguage(this.s.language);
    const was = this.view;
    this.frame();
    desk.fitWindow();
    if (this.solid.view) this.solid.relabel(was === 'model');
    if (was === 'start') this.home(); else this.show(was);
    if (this.tutorial.running) this.tutorial.show();
  }
  arrange() {
    const start = this.view === 'start';
    document.body.dataset.view = this.view;
    const h = $('#title .home-button');
    h.classList.toggle('on', start);
    h.setAttribute('aria-pressed', start);
    h.title = start ? L('작업 화면으로 돌아가기', 'Back to the work') : L('시작 화면으로', 'To the start page');
    $('#work').hidden = start;
    $('#start').hidden = !start;
    $('#view').hidden = this.view === 'model';
    $('#view3').hidden = this.view !== 'model';
    $('#back').hidden = !start || !this.s.moving;
    $('#status').hidden = !this.s.statusBar;
    this.scenery?.run(start && this.s.moving);
    if (!start) panels.arrange(this); else { $('#sides').hidden = true; document.documentElement.style.setProperty('--beside', '0px'); }
    this.named();
  }
  named() {
    const name = this.title();
    const changed = this.view === 'model' ? this.solid.state?.changed : this.state.changed;
    $('#doc').textContent = this.view === 'start' ? '' : `${name}${changed ? ' •' : ''}`;
    document.title = this.view === 'start' ? 'MyDraftCAD' : `${name} — MyDraftCAD`;
  }
  title(t) { return !t && this.view === 'model' ? this.solid.title() : (t ?? this.state).name || L('이름 없음', 'Untitled'); }
  /** Where the work is: what was on show before the start page, a drawing or a model. */
  workView() { const { now } = this.solid; return now && (this.left === 'model' || !this.left && !this.drawn()) ? 'model' : 'draw'; }
  /** Something was drawn: there is a drawing to go back to. */
  drawn() { return this.state.count > 0 || this.state.tabs.length > 1 || this.state.changed; }
  show(view) {
    this.view = view;
    if (view === 'model') {
      $('#view3').hidden = false;
      this.solid.mount();
      this.arrange();
      panels.lower(this);
      this.solid.view.size();
      this.solid.paint();
      this.solid.view.canvas.focus({ preventScroll: true });
      return;
    }
    this.arrange();
    this.tools();
    panels.lower(this);
    this.refresh(true);
    this.view2d.canvas.focus({ preventScroll: true });
  }
  home() {
    if (this.view !== 'start') this.left = this.view;
    this.view = 'start';
    if (this.scenery === undefined) { this.scenery = new Scenery($('#back')); this.scenery.theme(this.colours.colors, this.colours.dark); home.dress(this); }
    home.draw(this);
    this.arrange();
    this.bar();
    this.status();
  }

  // ───────────── what the state shows

  /** Reads the state again and shows it. `all`: the drawing changed too. */
  refresh(all = false) {
    if (this.view === 'model') { this.solid.dress(); this.solid.paint(); return; }
    const was = this.state;
    this.state = ask('state');
    const s = this.state;
    if (all || s.selection.join() !== was.selection.join() || s.tab !== was.tab) {
      this.grips = s.selection.length && s.selection.length <= 60 ? ask('grips') : [];
      panels.right(this);
    }
    if (all) { this.dims = ask('doc').dims; panels.left(this); this.view2d.changed(); } else this.view2d.over();
    if (all || s.run?.tool !== was.run?.tool || s.layer !== was.layer || JSON.stringify(s.pen) !== JSON.stringify(was.pen) || s.undo !== was.undo || s.redo !== was.redo) this.bar();
    if (s.run?.tool !== was.run?.tool || all) this.marks();
    this.prompt();
    this.docs();
    this.status();
    this.named();
    if (s.calculator !== was.calculator) panels.lower(this);
    this.view2d.look();
    if (s.told.length && s.told !== was.told && JSON.stringify(s.told) !== this.heard) { this.heard = JSON.stringify(s.told); for (const [ko, en, v] of s.told) this.tell(`${L(ko, en)}: ${v}`); say(s.told.map(([ko, en, v]) => `${L(ko, en)}: ${v}`).slice(0, 4).join('\n')); }
    if (!s.told.length) this.heard = '';
    this.tutorial.changed();
  }
  tell(words, kind = 'out') { this.log.push({ text: words, kind }); panels.log(this); }
  /** Does something in the engine, shows the outcome or what was wrong. */
  do(f) {
    try { const r = f(); this.refresh(true); return r ?? true; } catch (e) { this.fail(e); this.refresh(true); return false; }
  }
  fail(e) { const m = problem(e); this.tell(m, 'bad'); say(m, true); if (!(e instanceof Error)) console.warn(e); }

  bar() {
    const start = this.view === 'start';
    const small = (act, g, ko, en, key = '', more = {}) => button(act, g, L(ko, en), { text: false, tip: `${L(ko, en)}${key ? ` (${key})` : ''}`, ...more });
    const pick = (act, tip, inside, words) => `<button type="button" class="btn pick" data-act="${act}" title="${esc(`${tip}: ${words}`)}" aria-label="${esc(`${tip}: ${words}`)}" aria-haspopup="menu">${inside}${icon('down')}</button>`;
    /** The width and the line type themselves, instead of their names. */
    const sample = (w, dash) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12h20" fill="none" stroke="currentColor" stroke-width="${w}"${dash?.length ? ` stroke-dasharray="${dash.map((d) => Math.max(1, d / 1.6)).join(' ')}"` : ''}/></svg>`;
    const theme = THEMES.find((t) => t.id === this.s.theme) ?? THEMES[0];
    const swatch = `<i class="swatch" style="background:linear-gradient(135deg,${theme.swatch[1]} 50%,${theme.swatch[2]} 50%)"></i>`;
    const { pen = {}, undo, redo } = this.state;
    const layer = start || this.view === 'model' ? null : ask('layers').layers.find((l) => l.name === this.state.layer);
    const line = '<i class="line"></i>';
    const model = this.view === 'model';
    const work = start ? '' : model ? this.solid.bar(small) : `${line}<span class="group">${small('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { off: !undo })}${small('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { off: !redo })}</span>${line}${this.converters(small)}${line}<span class="group">${small('zoom-in', 'zoomin', '확대', 'Zoom in', '+')}${small('zoom-out', 'zoomout', '축소', 'Zoom out', '−')}${small('zoom-fit', 'fit', '전체 보기', 'Show everything', 'F')}${small('zoom-box', 'zoombox', '창으로 확대', 'Zoom to a window', '', { on: this.view2d.mode === 'zoom' })}${small('zoom-back', 'zoomback', '이전 보기', 'Previous view')}${small('zoom-pan', 'pan', '화면 옮기기', 'Move the view', '', { on: this.view2d.mode === 'pan' })}</span>${line}<span class="group">${small('switch-grid', 'grid', '격자', 'Grid', 'F7', { on: this.s.grid })}${small('switch-rulers', 'ruler', '눈금자', 'Rulers', '', { on: this.s.rulers })}${small('switch-scaleBar', 'scalebar', '축척 막대', 'Scale bar', '', { on: this.s.scaleBar })}${small('switch-widths', 'lineweights', '선 굵기 보기', 'Show line widths', 'F3', { on: this.s.widths })}${small('switch-draft', 'draft', '빠른 표시', 'Draft display', 'F2', { on: this.s.draft })}${small('switch-paper', 'papersheet', '용지 보기', 'Show the paper', 'F4', { on: this.s.paper })}</span>${line}<span class="group pens">${pick('pens-layer', L('현재 레이어', 'Current layer'), `<i class="ink" style="background:${layer?.color ?? '#000'}"></i>`, this.state.layer)}${pick('pens-color', L('새 객체의 색', 'Colour of new entities'), pen.color ? `<i class="ink" style="background:${pen.color}"></i>` : icon('colour'), panels.penWords.color(pen.color))}${pick('pens-width', L('새 객체의 굵기', 'Width of new entities'), pen.width == null ? icon('thickness') : sample(Math.min(8, Math.max(1, pen.width * 5))), panels.penWords.width(pen.width))}${pick('pens-line', L('새 객체의 선 종류', 'Line type of new entities'), pen.line == null ? icon('linetype') : sample(2, this.table.lines.find((l) => l[0] === pen.line)?.[1]), panels.penWords.line(pen.line))}</span>`;
    $('#bar').innerHTML = `<span class="group">${small('new', 'file', '새 도면', 'New drawing', this.view === 'model' ? '' : 'Ctrl+N')}${small('new3', 'cube', '새 3D 모델', 'New 3D model', this.view === 'model' ? 'Ctrl+N' : 'Ctrl+Shift+N')}${small('open', 'open', '열기', 'Open', 'Ctrl+O')}${start ? '' : `${small('save', 'save', '저장', 'Save', 'Ctrl+S')}${small('print', 'print', '인쇄', 'Print', 'Ctrl+P')}`}</span>${work}<span class="grow"></span>${talk.bar(this, small, pick)}${line}<span class="group">${pick('theme', L('테마 고르기', 'Choose a theme'), swatch, themeName(theme.id, lang()))}${small('nexttheme', 'palette', '다음 테마', 'Next theme')}<button type="button" class="btn" data-act="language" title="${L('English 로 바꾸기', '한국어로 바꾸기')}" aria-label="${L('English 로 바꾸기', '한국어로 바꾸기')}">${switchFlag(lang())}</button>${small('settings', 'gear', '설정', 'Settings')}${small('guide', 'guide', '사용 설명서', 'User’s guide', 'F1')}</span>`;
    this.fitBar();
    if (this.tutorial.running) this.tutorial.point();
  }
  /** Both ways between drawings and models, in the same place of either toolbar. The one of the other kind takes the document last at work. */
  converters(small) {
    const model = this.view === 'model';
    const shape = this.solid.state;
    const [flat, solid] = [this.state.count > 0, Boolean(shape?.bodies.length || shape?.sketches.length)];
    const of = (ko, en, name) => [`${ko}: ${name}`, `${en}: ${name}`];
    const to3 = !flat ? ['2D 도면을 3D 모델로 변환 (그려진 도면이 없습니다)', '2D drawing to 3D model (nothing is drawn)'] : model ? of('2D 도면을 3D 모델로 변환', '2D drawing to 3D model', this.title(this.state)) : ['2D 도면을 3D 모델로 변환', '2D drawing to 3D model'];
    const to2 = !solid ? ['3D 모델을 2D 도면으로 변환 (열린 모델이 없습니다)', '3D model to 2D drawing (no model is open)'] : model ? ['3D 모델을 2D 도면으로 변환', '3D model to 2D drawing'] : of('3D 모델을 2D 도면으로 변환', '3D model to 2D drawing', this.solid.title());
    return `<span class="group convert">${small('to3', 'to3', ...to3, '', { off: !flat })}${small('to2', 'to2', ...to2, '', { off: !solid })}</span>`;
  }
  /** What stands under the drawing: the command line, or the talk with an AI. */
  lower() { panels.lower(this); }
  lowerTab(now) { this.keep({ lowerNow: now, ...(now === 'ai' ? { bottom: true } : {}) }); this.arrange(); this.lower(); this.bar(); }
  /** To the command line, whatever stands there. */
  command() { if (this.s.lowerNow !== 'command') this.lowerTab('command'); return $('#command'); }
  /** The toolbar takes one row: words go first where it is narrow. */
  fitBar() {
    const bar = $('#bar');
    if (!bar?.children.length) return;
    const rows = () => new Set([...bar.children].filter((x) => x.offsetWidth && !x.matches('.grow')).map((x) => { const r = x.getBoundingClientRect(); return Math.round((r.top + r.height / 2) / 12); })).size;
    for (const fit of [0, 1, 2, 3, 4]) { bar.dataset.fit = fit; if (rows() <= 1) break; }
  }
  /** The tools stand in the left panel; they are drawn again when their list changed. */
  tools() {
    if (this.view === 'model') { this.solid.tools(); return; }
    if (this.s.left && this.s.leftNow === 'tools') panels.left(this);
  }
  /** The tool at work is shown among its kind. */
  follow(id) { if (this.s.followTool && this.s.left && this.s.leftNow === 'tools' && !this.filter.tools) this.reveal(id); }
  reveal(id) { reveal(this, this.tool[id].group, () => this.tools(), `tool-${id}`); }
  /** Which button is pressed. */
  marks() { mark(`tool-${this.state.run?.tool ?? ''}`); if (this.tutorial.running) this.tutorial.point(); }
  /** The settings of the tool at work, on top of the properties; what it waits for, in the command line. */
  prompt() {
    if (this.view === 'model') { this.solid.prompt(); return; }
    const { run, selection } = this.state;
    const box = $('#ask');
    if (box) {
      const key = JSON.stringify([run?.tool, run?.opts, run?.selecting, lang(), run?.tool === 'insert' && ask('blocks').length]);
      if (box.dataset.key !== key) {
        box.dataset.key = key;
        const ends = $('#ends');
        ends.hidden = !run;
        if (!run) { box.innerHTML = ''; ends.innerHTML = ''; } else {
          const t = this.tool[run.tool];
          const u = this.state.unit === 'none' ? '' : this.state.unit;
          const glyph = { length: 'length', angle: 'angle', factor: 'tool:scale', count: 'number', check: 'check', choice: 'options', words: 'text', block: 'blocks', pattern: 'tool:hatch' };
          const field = (o) => {
            const v = run.opts[o.k] ?? o.kind.with;
            const a = `data-opt="${o.k}" aria-label="${esc(nameOf(o))}"`;
            const n = (unit, by, least = '') => `<input type="number" ${a} data-unit="${unit}" step="any" data-by="${by}" ${least} value="${v}">`;
            const inside = { length: () => n(u, ''), angle: () => n('°', 15), factor: () => n('', 0.1), count: () => n('', 1, 'min="0"'), check: () => `<input type="checkbox" ${a} ${v ? 'checked' : ''}>`, choice: () => `<select ${a}>${o.kind.with.map(([id, ko, en]) => `<option value="${id}" ${id === (run.opts[o.k] ?? o.kind.with[0][0]) ? 'selected' : ''}>${esc(L(ko, en))}</option>`).join('')}</select>`,
              words: () => (o.k === 'text' ? `<button type="button" class="btn ink-button" data-act="words"><span>${esc(String(v).split('\n')[0].slice(0, 24) || '…')}</span></button>` : `<input ${a} value="${esc(v)}" spellcheck="false">`),
              block: () => `<select ${a}>${ask('blocks').map((b) => `<option ${b.name === v ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`, pattern: () => { const id = run.opts[o.k] ?? this.table.patterns[0][0]; const p = this.table.patterns.find((x) => x[0] === id) ?? this.table.patterns[0]; return `<button type="button" class="btn ink-button" data-act="pattern"><span>${L(p[1], p[2])}</span></button>`; } }[o.kind.type]();
            return panels.field(glyph[o.kind.type] ?? 'options', nameOf(o), inside);
          };
          box.innerHTML = `${panels.head(`tool:${t.id}`, esc(nameOf(t)))}${run.selecting ? '' : t.opts.filter((o) => o.k !== 'data').map(field).join('')}`;
          ends.innerHTML = panels.ends();
        }
      }
      const go = $('#ends [data-act=finish]');
      if (go) go.disabled = !(run.ready || (run.selecting && selection.length));
    }
    panels.waits(run ? `${nameOf(this.tool[run.tool])}: ${L(run.ko, run.en)}${run.selecting && selection.length ? ` (${selection.length})` : ''}` : '');
  }
  docs() {
    const model = this.view === 'model';
    // An empty sheet nobody touched is no company for a model.
    const tabs = model && !this.drawn() ? [] : this.state.tabs;
    const tab = model ? null : this.state.tab;
    const shapes = this.solid.docs.map((d) => ({ id: d.id, name: this.solid.title(d), changed: d.state?.changed, on: model && d === this.solid.now, path: d.path }));
    const key = JSON.stringify([tabs, tab, shapes, lang()]);
    const box = $('#docs');
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    const editing = tabs.find((t) => t.id === tab)?.block;
    const step = (act, g, w) => button(act, g, w, { text: false, cls: 'bare', off: tabs.length + shapes.length < 2 });
    box.innerHTML = `<div class="doc-tabs" role="tablist">${tabs.map((t) => `<span class="doc-tab ${t.id === tab ? 'on' : ''}" data-tab-id="${t.id}"><button type="button" role="tab" aria-selected="${t.id === tab}" data-act="doc-${t.id}" title="${esc(this.paths.get(t.id) ?? this.title(t))}">${icon(t.block ? 'blockedit' : 'cadfile')}<span>${esc(this.title(t))}${t.changed ? ' •' : ''}</span></button><button type="button" class="btn bare" data-act="close-${t.id}" title="${L('닫기', 'Close')}" aria-label="${L('닫기', 'Close')}">${icon('close')}</button></span>`).join('')}${shapes.map((t) => `<span class="doc-tab ${t.on ? 'on' : ''}" data-shape-id="${t.id}"><button type="button" role="tab" aria-selected="${t.on}" data-act="doc3-${t.id}" title="${esc(t.path ?? t.name)}">${icon('cube')}<span>${esc(t.name)}${t.changed ? ' •' : ''}</span></button><button type="button" class="btn bare" data-act="close3-${t.id}" title="${L('닫기', 'Close')}" aria-label="${L('닫기', 'Close')}">${icon('close')}</button></span>`).join('')}</div><span class="grow"></span>${editing ? button('block_done', 'check', L('블록 고치기 끝', 'Block is done'), { cls: 'primary' }) : ''}${button('new', 'plus', L('새 도면', 'New drawing'), { text: false, cls: 'bare' })}${step('turn-prev', 'back', L('앞 도면', 'Previous drawing'))}${step('turn-next', 'next', L('다음 도면', 'Next drawing'))}`;
    $('.doc-tab.on', box)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  status() {
    const box = $('#status');
    if (this.view === 'start') { box.innerHTML = `<span>${L(`예제 ${home.examplesOf(this).length}개 · 부품 ${this.library.count.toLocaleString()}개 · 도구 ${this.table.tools.length}개`, `${home.examplesOf(this).length} examples · ${this.library.count.toLocaleString()} parts · ${this.table.tools.length} tools`)}</span><span class="grow"></span><span>MyDraftCAD V${VERSION}</span>`; box.dataset.key = ''; return; }
    if (this.view === 'model') { this.solid.status(); return; }
    const { snap, locked, selection, count, unit, frame, run } = this.state;
    const point = run?.want === 'point';
    const key = JSON.stringify([snap, locked, selection.length, count, unit, frame, point, run?.aid, lang()]);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      const b = (act, g, words, on) => button(act, g, words, { text: false, cls: 'bare snap', on });
      box.innerHTML = `<span id="at" title="${L('마우스 자리', 'Where the pointer is')}"></span><span id="far" title="${L('기준점에서', 'From the relative zero')}"></span><i class="line"></i><span class="snaps" role="group" aria-label="${L('달라붙기', 'Snapping')}">${b('snap-none', 'freesnap', L('달라붙지 않기', 'Free'), !SNAPPERS.some((k) => snap[k]))}${SNAPPERS.map((k) => b(`snap-${k}`, `snap${k}`, L(...SNAPS[k]), snap[k])).join('')}<i class="line"></i>${HOLD.map(([k, g, ko, en]) => b(`hold-${k}`, g, L(ko, en), snap.hold === k)).join('')}${b('hold-angle', 'holdangle', snap.angle ? L(`${snap.angle}°씩`, `Steps of ${snap.angle}°`) : L('각도 간격', 'Steps of an angle'), snap.angle > 0)}${b('zerolock', 'zerolock', L('기준점 고정', 'Lock the relative zero'), locked)}<i class="line"></i>${AIDS.map(([k, ko, en]) => button(`aid-${k}`, `aid${k}`, L(ko, en), { text: false, cls: 'bare snap', on: run?.aid === k, off: !point })).join('')}</span><span class="grow"></span><span>${selection.length ? L(`선택 ${selection.length} / ${count}`, `${selection.length} of ${count} selected`) : L(`객체 ${count}`, count === 1 ? '1 entity' : `${count} entities`)}</span><i class="line"></i>${frame ? `<span id="frame" title="${L('쓰는 좌표계', 'Coordinate system in use')}">${esc(frame)}</span><i class="line"></i>` : ''}<span>${unit === 'none' ? L('단위 없음', 'no unit') : unit}</span><span id="zoom"></span>`;
    }
    this.pointer(this.view2d.mouse);
    this.moved();
  }
  pointer(p) {
    const at = $('#at');
    if (!at || !p) return;
    const n = (v) => v.toFixed(Math.min(6, Math.max(2, this.dims.decimals)));
    const [x, y] = this.view2d.toLocal(p.at);
    const zero = this.view2d.toLocal(this.state.zero);
    const [dx, dy] = [x - zero[0], y - zero[1]];
    at.textContent = `X ${n(x)}  Y ${n(y)}`;
    $('#far').textContent = `Δ ${n(dx)}, ${n(dy)}  ·  ${n(Math.hypot(dx, dy))} < ${(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360).toFixed(1)}°`;
  }
  moved() { const z = $('#zoom'); if (z && this.view2d.scene) z.textContent = `${+((this.view2d.at.k / this.view2d.scene.mm / (96 / 25.4)) * 100).toPrecision(3)}%`; }

  // ───────────── the tool at work

  start(id) {
    if (this.view === 'start') this.show('draw');
    if (this.view2d.mode) { this.view2d.mode = ''; this.bar(); }
    if (!id) { ask('stop'); this.refresh(); return; }
    const t = this.tool[id];
    if (id === 'insert' && !ask('blocks').length) { say(L('블록이 없습니다. 먼저 만들거나 ‘부품’에서 가져오세요.', 'There is no block yet. Make one, or take one from Parts.'), true); return; }
    if (id === 'insert') this.option('insert', 'block', ask('blocks').some((b) => b.name === this.block) ? this.block : ask('blocks')[0].name);
    if (id === 'image') { forms.chooseImage().then((i) => { if (!i) return; for (const [k, v] of Object.entries(i)) ask('option', { tool: 'image', k, v }); this.do(() => ask('start', { tool: id })); }); return; }
    try { ask('start', { tool: id }); } catch (e) { this.fail(e); }
    this.refresh(!this.tool[id].steps.length);
    this.follow(id);
    if (id === 'text' || id === 'mtext' || id === 'leader') this.words();
    if (id === 'block_make') this.blockName();
    this.view2d.canvas.focus({ preventScroll: true });
  }
  option(tool, k, v) {
    ask('option', { tool, k, v });
    if (k !== 'data' && k !== 'text') { this.s.tools[tool] = { ...this.s.tools[tool], [k]: v }; this.keep({}); }
  }
  async words() {
    const { run } = this.state;
    if (!run) return;
    const o = this.tool[run.tool].opts.find((x) => x.k === 'text');
    const v = await forms.words(this, run.opts.text ?? o.kind.with, nameOf(this.tool[run.tool]));
    if (v === null) { if (!run.opts.text) this.start(''); } else { this.option(run.tool, 'text', v); this.refresh(); }
    this.view2d.canvas.focus({ preventScroll: true });
  }
  async blockName() {
    const had = ask('blocks').map((b) => b.name);
    let i = 1;
    while (had.includes(`block-${i}`)) i++;
    const v = await form({ id: 'block', icon: 'tool:block_make', title: L('블록 만들기', 'Make a block'), fields: [{ k: 'name', label: L('이름', 'Name'), value: `block-${i}` }, { k: 'keep', label: L('자리에 블록 남기기', 'Leave the block in place'), type: 'check', value: true }] });
    if (!v?.name) { this.start(''); return; }
    ask('option', { tool: 'block_make', k: 'name', v: v.name }); ask('option', { tool: 'block_make', k: 'keep', v: v.keep });
    this.block = v.name;
    this.refresh();
  }
  /** The engine did something with the tool: only a changed drawing is painted again. */
  step(f) {
    const was = this.stamp();
    try { f(); } catch (e) { this.fail(e); }
    this.refresh(this.stamp() !== was);
  }
  stamp() { const s = ask('state'); return `${s.tab}/${s.changed}/${s.stamp}`; }
  pick(p, free = false) { this.step(() => ask('pick', { p, reach: free ? 0 : this.view2d.reach })); }
  finish() { this.step(() => ask('finish')); }
  back() {
    if (this.view2d.mode) { this.view2d.mode = ''; this.view2d.look(); this.bar(); this.view2d.over(); return; }
    ask('cancel'); this.refresh();
  }
  /** An entity was pressed, or nothing. */
  press(hit, e) {
    const more = e.shiftKey || e.ctrlKey || e.metaKey || this.state.run?.selecting || this.s.addClicks;
    if (hit && more) ask('toggle', { id: hit }); else if (hit) ask('choose', { ids: [hit] }); else if (!more || !(e.shiftKey || e.ctrlKey || this.state.run)) ask('choose', { ids: [] });
    this.refresh();
  }
  boxed(a, b, e) {
    if (!(e.shiftKey || e.ctrlKey || this.state.run || this.s.addClicks)) ask('choose', { ids: [] });
    ask('window', { a, b, off: e.ctrlKey && !this.state.run });
    this.refresh();
  }
  /** The selection was dragged. */
  shift([x, y]) {
    if (!x && !y) return;
    this.do(() => ask('shift', { by: [x, y] }));
  }
  twice() {
    const [id] = this.state.selection;
    if (this.state.selection.length !== 1) return;
    const { shape } = ask('props').entities[0].entity;
    if (shape.kind === 'insert') { this.block = shape.block; this.run('block_edit'); } else if ('text' in shape && shape.kind !== 'image') forms.words(this, shape.text, kindName(shape.kind)).then((v) => { if (v !== null) this.do(() => ask('set_shape', { id, with: { text: v } })); });
    else if (shape.kind === 'hatch') forms.pattern(this, shape.pattern).then((v) => { if (v) this.do(() => ask('set_shape', { id, with: { pattern: v } })); });
    else if (!this.s.right) this.run('panel-right');
  }
  right(e, p) {
    if (e.shiftKey) { this.snapMenu({ x: e.clientX, y: e.clientY }); return; }
    const { run, selection } = this.state;
    if (run || this.view2d.mode) {
      // Enter where there is something to finish, else a step back.
      if (run?.ready || (run?.selecting && selection.length)) this.finish(); else this.back();
      return;
    }
    const hit = ask('at', { p: p.raw, reach: this.view2d.reach });
    if (hit && !selection.includes(hit)) { ask('choose', { ids: [hit] }); this.refresh(); }
    this.menuOf({ x: e.clientX, y: e.clientY }, hit, p.raw);
  }

  // ───────────── files

  file(ext, name = this.title()) { return `${name.replace(/\.(mdc|dxf|dwg|jww|pic|svg)$/i, '').replace(/[\\/:*?"<>|]/g, '_')}.${ext}`; }
  /** Hands a file to the user: a dialog in the desktop program, a download in a browser. */
  save(name, data, type) {
    if (desk.desktop) return desk.write(name, data).then((p) => { if (p) say(L(`저장했습니다: ${p}`, `Saved: ${p}`)); return p; }, (e) => { this.fail(e); return null; });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return Promise.resolve(name);
  }
  /** The drawing itself; in the desktop program it goes back to where it came from. */
  async keepFile(anew = false) {
    const { tab } = this.state;
    const path = this.paths.get(tab);
    // Formats that are only read, or lose something, are not written over: the drawing gets a file of its own.
    if (/\.(dwg|jww|pic|json)$/i.test(path ?? '')) anew = true;
    const kind = !anew && /\.dxf$/i.test(path ?? this.state.name) ? 'dxf' : 'mdc';
    const data = bytes('save', { kind });
    let name = this.file(kind);
    if (desk.desktop) {
      try {
        const p = await desk.write(name, data, anew ? null : path);
        if (!p) return false;
        this.paths.set(tab, p);
        name = desk.base(p);
        desk.invoke('remember_file', { path: p, keep: true });
        say(L(`저장했습니다: ${p}`, `Saved: ${p}`));
      } catch (e) { this.fail(e); return false; }
    } else { await this.save(name, data, 'application/json'); keepsake.remember(name, text('save')); }
    ask('saved', { name });
    this.refresh();
    this.keepsake.now();
    return true;
  }
  /** Asks about the changes of one drawing, or of all. Answers whether to go on. */
  async leave(id = null) {
    if (id === null && !(await this.solid.leave())) return false;
    for (const t of this.state.tabs.filter((x) => x.changed && !x.block && (id === null || x.id === id))) {
      const r = await keepIt(L('변경 내용을 저장할까요?', 'Save the changes?'), L(`‘${this.title(t)}’에 저장하지 않은 변경이 있습니다. 저장하지 않으면 사라집니다.`, `${this.title(t)} has changes that are not saved. They are lost if you do not save them.`));
      if (!r) return false;
      if (r === 'save') { ask('tab', { id: t.id }); this.refresh(true); if (!(await this.keepFile())) return false; }
    }
    return true;
  }
  async close(id) {
    if (!(await this.leave(id))) return;
    ask('close', { id });
    this.paths.delete(id);
    this.restore();
    this.keepsake.now();
    this.opened();
  }
  async open() {
    if (desk.desktop) { const p = await desk.pick().catch((e) => this.fail(e)); if (p) desk.openPath(this, p); return; }
    const f = await pickFile(desk.KINDS.map((k) => `.${k}`).join(), 'base64');
    if (f) this.openFile(f.name, f.data);
  }
  /** `data`: base64. */
  openFile(name, data) {
    if (isModel(name)) return this.solid.open(name, data);
    try {
      const { lost, state } = ask('open', { name, data });
      const n = Object.entries(lost);
      this.opened(state);
      if (!desk.desktop) keepsake.remember(name, text('save'));
      if (n.length) { const words = L(`읽지 못한 객체: ${n.map(([k, c]) => `${k} ${c}개`).join(', ')}`, `Left out: ${n.map(([k, c]) => `${c} × ${k}`).join(', ')}`); this.tell(words, 'bad'); say(words, true); }
      return true;
    } catch (e) { this.fail(e); return false; }
  }
  /** Another drawing is on show. */
  opened() {
    if (this.view === 'model') this.view = 'draw';
    this.restore();
    this.view2d.past = [];
    this.show('draw');
    this.view2d.size();
    this.view2d.fit();
  }
  async openText(name, t, like = null) {
    if (this.openFile(name, base64(new TextEncoder().encode(t))) && like) like();
  }
  async sample(id) {
    const s = this.samples.find((x) => x.id === id);
    const t = await fetch(`./samples/${s.id}.${lang()}.mdc`).then((r) => (r.ok ? r.text() : null), () => null);
    if (t === null) { say(L('예제를 읽을 수 없습니다.', 'The example cannot be read.'), true); return; }
    this.openText(nameOf(s), t);
  }
  async template(id) {
    const t = home.TEMPLATES.find((x) => x.id === id);
    ask('new', { name: '', like: t.doc ? home.template(t) : null });
    this.opened();
    if (t.lines) {
      this.do(() => ask('script', { text: t.lines() }));
      ask('layer_use', { name: t.use }); ask('saved');
      this.restore();
      this.refresh(true);
    }
    this.view2d.fit();
  }
  async recover() {
    const { list } = this.lost;
    this.lost = null;
    for (const w of list) { if (w.model) { if (await this.solid.open(`${w.name || 'model'}.sc`, base64(w.model))) { this.solid.now.path = w.path; this.solid.state.changed = true; } continue; } if (this.openFile(w.name, base64(new TextEncoder().encode(w.text)))) { if (w.path) { this.paths.set(this.state.tab, w.path); } if (!w.saved) ask('touched'); } }
    this.refresh(true);
    say(L('마지막 작업을 이어서 합니다.', 'Going on with the last work.'));
  }
  /** A part of the library, or one of the user's own, becomes a block at the pointer. */
  part(id) {
    const mine = this.mine.find((m) => m.id === id);
    const p = this.library.of.get(id);
    if (!this.do(() => { this.block = ask('block_from', mine ? { name: mine.name, text: mine.text } : { name: p ? nameOf(p) : id, part: id }); })) return;
    if (!mine) parts.used(this, id);
    this.start('insert');
  }
  /** Unfolds or folds a kind of parts; its title stays where it was pressed. */
  kind(id) {
    const at = () => $(`#left [data-kind="${id}"]`)?.getBoundingClientRect().top ?? 0;
    const was = at();
    parts.toggle(this, id);
    panels.left(this);
    const box = $('#left [data-list=library]');
    if (box) box.scrollTop += at() - was;
    $(`#left [data-kind="${id}"] h3 button`)?.focus({ preventScroll: true });
  }
  /** The print window: a window of its own with the sheets, printer and margins. */
  print() {
    const { paper } = ask('doc');
    const { scene } = this.view2d;
    const k = paper.scale / scene.mm;
    const [top, right, bottom, left] = paper.margins;
    const pages = [];
    for (let j = paper.down - 1; j >= 0; j--) for (let i = 0; i < paper.across; i++) {
      const at = (x, y) => [paper.origin[0] + (i * paper.width + x) * k, paper.origin[1] + (j * paper.height + y) * k];
      pages.push({ name: `${this.title()}${paper.across * paper.down > 1 ? ` ${paper.down - j}-${i + 1}` : ''}`, svg: text('print', { area: [at(left, bottom), at(paper.width - right, paper.height - top)], scale: paper.scale }) });
    }
    const all = ask('bounds') ? [{ name: L('도면 전체 (용지에 맞춤)', 'Whole drawing (fits the paper)'), svg: text('print', {}), extra: true }] : [];
    const setup = { paper: ['A5', 'A4', 'A3', 'A2', 'A1', 'A0', 'B5', 'B4', 'Letter', 'Legal', 'Tabloid'].includes(paper.name) ? paper.name : 'own', wide: Math.min(paper.width, paper.height), high: Math.max(paper.width, paper.height), turn: paper.width > paper.height ? 'long' : 'tall', way: 'true', top, right, bottom, left };
    localStorage.setItem('mydraftcad.print', JSON.stringify({ title: this.title(), pages: [...pages, ...all], setup, language: lang(), theme: this.s.theme }));
    this.window('print', `${L('인쇄', 'Print')} — ${this.title()}`, 'width=1240,height=860');
  }
  /** The guide, the tutorial and the print window. */
  window(name, title, size) {
    if (desk.desktop) { desk.invoke('open_window', { name, title, dark: Boolean(this.colours.dark) }).catch((e) => this.fail(e)); return; }
    const page = name === 'tutorial' ? 'guide.html#tutorial' : `${name}.html`;
    if (!window.open(page, `mydraftcad-${name}`, size)) say(L('팝업이 막혀 창을 열지 못했습니다.', 'The browser blocked the window.'), true);
  }

  // ───────────── commands

  async run(act) {
    const at = act.indexOf('-');
    const [a, rest] = at < 0 ? [act, ''] : [act.slice(0, at), act.slice(at + 1)];
    const need = () => { if (!this.state.selection.length) say(L('먼저 객체를 고르세요.', 'Select something first.'), true); return this.state.selection.length > 0; };
    const block = rest || this.block;
    const { s } = this;
    if (this.view === 'model' && await this.solid.run(act)) return;
    if (talk.COMMANDS[a]) { await talk.COMMANDS[a](this, rest); return; }
    if (home.COMMANDS[a]) { await home.COMMANDS[a](this, rest); return; }
    switch (a) {
      case 'tool': this.start(rest); break;
      case 'group': toggle(this, rest); this.tools(); break;
      case 'finish': this.finish(); break;
      case 'stop': this.start(''); break;
      case 'words': this.words(); break;
      case 'twice': this.twice(); break;
      case 'pattern': { const { run } = this.state; const v = await forms.pattern(this, run.opts.pattern ?? this.table.patterns[0][0]); if (v) { this.option(run.tool, 'pattern', v); this.refresh(); } break; }
      // files
      case 'home': if (rest === 'toggle' && this.view === 'start') this.show(this.workView()); else this.home(); break;
      case 'new': if (this.state.tabs.length > 1 || this.drawn() || this.view === 'draw') ask('new', {}); this.opened(); break;
      case 'new3': await this.solid.fresh(); break;
      case 'to3': await toModel(this); break;
      case 'to2': await toDrawing(this); break;
      case 'start3': { const t = STARTS.find((x) => x.id === rest); await this.solid.play(L(t.ko, t.en), t.steps()); break; }
      case 'doc3': await this.solid.go(Number(rest)); break;
      case 'close3': await this.solid.close(Number(rest)); break;
      case 'commands3': this.commands3(); break;
      case 'open': this.open(); break;
      case 'save': await this.keepFile(); break;
      case 'saveas': await this.keepFile(true); break;
      case 'close': await this.close(Number(rest) || this.state.tab); break;
      case 'doc': ask('tab', { id: Number(rest) }); this.restore(); this.opened(); break;
      case 'turn': { const model = this.view === 'model'; const all = [...(model && !this.drawn() ? [] : this.state.tabs).map((t) => `doc-${t.id}`), ...this.solid.docs.map((d) => `doc3-${d.id}`)]; const i = all.indexOf(model ? `doc3-${this.solid.now.id}` : `doc-${this.state.tab}`) + (rest === 'next' ? 1 : -1); await this.run(all[(i + all.length) % all.length]); break; }
      case 'sample': this.sample(rest); break;
      case 'template': this.template(rest); break;
      case 'recover': this.recover(); break;
      case 'forget': if (await confirm(L('남은 작업 버리기', 'Throw the work away'), L('저장하지 않은 작업을 버립니다. 되돌릴 수 없습니다.', 'The unsaved work is thrown away. This cannot be undone.'), L('버리기', 'Throw away'))) { this.lost = null; keepsake.drop(); this.home(); } break;
      case 'export': if (rest === 'svg') await this.save(this.file('svg'), text('print', {}), 'image/svg+xml'); else await forms[rest](this); break;
      case 'strokes': if (need()) await forms.strokes(this); break;
      case 'own': own.open(this, panels.GROUPS); break;
      case 'star': own.star(this, rest); break;
      case 'print': this.print(); break;
      case 'points': forms.points(this); break;
      case 'points_out': await forms.pointsOut(this); break;
      case 'part_out': await forms.part(this, rest); break;
      case 'runscript': { const f = await pickFile('.txt,.scr,.cmd'); if (f) this.do(() => { for (const l of ask('script', { text: f.text })) this.tell(l); }); break; }
      // editing
      case 'undo': this.do(() => ask('undo')); break;
      case 'redo': this.do(() => ask('redo')); break;
      case 'cut': case 'copy': if (need()) { this.do(() => ask('clip', { cut: a === 'cut' })); say(L(`${this.state.clip}개를 복사했습니다.`, `${this.state.clip} copied.`)); } break;
      case 'paste': if (this.state.clip) this.start('paste'); else say(L('복사한 것이 없습니다.', 'Nothing was copied.'), true); break;
      case 'select': { if (['layer', 'kind', 'color', 'contour'].includes(rest)) { if (!need()) break; const [by] = this.state.selection; if (rest !== 'kind' && rest !== 'color') ask('choose', { ids: [] }); ask('select', { what: rest, by }); } else ask('select', { what: rest }); this.refresh(); break; }
      case 'purge': { const n = this.do(() => ask('purge')); if (n) say(L(`쓰지 않는 블록 ${n[0]}개, 레이어 ${n[1]}개를 지웠습니다.`, `${n[0]} unused blocks and ${n[1]} unused layers deleted.`)); break; }
      // view
      case 'zoom': if (rest === 'in') this.view2d.zoom(1.5); else if (rest === 'out') this.view2d.zoom(1 / 1.5); else if (rest === 'fit') this.view2d.fit(); else if (rest === 'back') this.view2d.back(); else if (rest === 'selection') { if (need()) this.view2d.box(...ask('selection_bounds')); } else { const m = { box: 'zoom', pan: 'pan', paper: 'paper' }[rest]; this.view2d.mode = this.view2d.mode === m ? '' : m; if (m === 'paper' && !s.paper) this.keep({ paper: true }); this.view2d.look(); this.view2d.draw(); this.bar(); } break;
      case 'switch': this.keep({ [rest]: !s[rest] }); this.bar(); if (rest === 'draft') this.view2d.changed(); else this.view2d.draw(); if (rest === 'paper') { this.view2d.scrollBars.changed(); if (s.paper) this.view2d.fit(); } break;
      case 'view_add': { const v = await form({ id: 'view', icon: 'eye', title: L('지금 보기 기억', 'Keep this view'), fields: [{ k: 'name', label: L('이름', 'Name'), value: L('보기 1', 'View 1') }] }); if (v?.name) this.do(() => ask('view', { name: v.name, at: [this.view2d.at.x, this.view2d.at.y, this.view2d.at.k] })); break; }
      case 'view': { const [x, y, k] = ask('doc').views[rest]; this.view2d.go({ x, y, k }); break; }
      case 'view_drop': this.do(() => ask('view', { name: rest })); break;
      case 'panel': case 'side': this.keep({ [rest]: !s[rest] }); this.arrange(); break;
      case 'tab': this.keep({ leftNow: rest, left: true }); this.arrange(); panels.left(this); break;
      // snapping
      case 'snap': { const n = { ...this.state.snap }; if (rest === 'none') for (const k of SNAPPERS) n[k] = false; else n[rest] = !n[rest]; this.snaps(n); if (rest === 'distance' && n.distance || rest === 'middle' && n.middle && s.askSnap) this.snapSettings(); break; }
      case 'hold': if (rest === 'angle') { const list = [0, 5, 10, 15, 22.5, 30, 45, 90]; showMenu(list.map((d) => ({ icon: d ? 'holdangle' : 'close', label: d ? `${d}°` : L('간격 없음', 'No steps'), checked: this.state.snap.angle === d, run: () => this.snaps({ ...this.state.snap, angle: d }) })), $('[data-act=hold-angle]')); } else this.snaps({ ...this.state.snap, hold: this.state.snap.hold === rest ? 'none' : rest }); break;
      case 'snapset': this.snapSettings(); break;
      case 'aid': this.do(() => ask('aid', { kind: this.state.run?.aid === rest ? '' : rest })); this.view2d.canvas.focus(); break;
      case 'frames': this.frames(); break;
      case 'frame': this.do(() => ask('frame', { use: rest })); break;
      case 'frame_drop': this.do(() => ask('frame', { drop: rest || this.state.frame })); break;
      case 'zerolock': ask('zero', { locked: !this.state.locked }); this.refresh(); break;
      case 'zero': ask('zero', { p: this.menuAt ?? [0, 0] }); this.refresh(); break;
      // layers
      case 'layer': ask('layer_use', { name: rest }); this.refresh(true); break;
      case 'layer_add': forms.layer(this); break;
      case 'layer_edit': forms.layer(this, rest || this.state.layer); break;
      case 'layer_remove': { const name = rest || this.state.layer; const l = ask('layers').layers.find((x) => x.name === name); if (!l.count || await confirm(L('레이어 지우기', 'Delete the layer'), L(`‘${name}’ 레이어와 그 위의 객체 ${l.count}개를 지웁니다.`, `Deletes ${name} and ${l.count === 1 ? 'the entity' : `the ${l.count} entities`} on it.`), L('지우기', 'Delete'))) this.do(() => ask('layer_remove', { names: [name] })); break; }
      case 'layer_select': ask('select_layer', { name: rest || this.state.layer }); this.refresh(); break;
      case 'layer_all': { const [k, v] = rest.split('-'); this.do(() => ask('layers_all', { k, v: v === 'true' })); break; }
      case 'layer_only': this.do(() => { for (const l of ask('layers').layers) if (l.shown !== (l.name === rest)) ask('layer_set', { name: l.name, layer: { ...l, shown: l.name === rest } }); }); break;
      case 'layer_flag': { const [k, ...n] = rest.split('-'); const name = n.join('-'); const l = ask('layers').layers.find((x) => x.name === name); this.do(() => ask('layer_set', { name, layer: { ...l, [k]: !l[k] } })); break; }
      // blocks
      case 'block': this.block = rest; panels.left(this); break;
      case 'block_insert': this.block = block; this.start('insert'); break;
      case 'block_edit': if (this.do(() => ask('block_edit', { name: block }))) { this.restore(); this.opened(); } break;
      case 'block_done': if (this.do(() => ask('block_done'))) this.opened(); break;
      case 'block_new': { const v = await form({ id: 'blocknew', icon: 'plus', title: L('빈 블록 만들기', 'New empty block'), fields: [{ k: 'name', label: L('이름', 'Name'), value: '' }] }); if (v && this.do(() => ask('block_add', { name: v.name }))) { this.block = v.name.trim(); this.run('block_edit'); } break; }
      case 'block_rename': { const v = await form({ id: 'rename', icon: 'name', title: L('블록 이름 바꾸기', 'Rename the block'), fields: [{ k: 'to', label: L('새 이름', 'New name'), value: block }] }); if (v && v.to !== block && this.do(() => ask('block_rename', { name: block, to: v.to }))) { this.block = v.to.trim(); panels.left(this); } break; }
      case 'block_save': this.save(this.file('mdc', block), bytes('block_save', { name: block }), 'application/json'); break;
      case 'block_keep': { const t = text('block_save', { name: block }); this.mine = [...this.mine.filter((m) => m.name !== block), { id: `mine_${Date.now().toString(36)}`, name: block, text: t, thumb: thumb(text('block_thumb', { name: block })) }]; await keepsake.keepParts(this.mine); this.keep({ leftTab: 'library' }); panels.left(this); say(L(`‘${block}’을(를) 내 부품에 넣었습니다.`, `${block} is among your parts now.`)); break; }
      case 'part_drop': this.mine = this.mine.filter((m) => m.id !== rest); await keepsake.keepParts(this.mine); panels.left(this); break;
      case 'block_remove': { const used = ask('blocks').find((b) => b.name === block)?.used; if (!used || await confirm(L('블록 지우기', 'Delete the block'), L(`‘${block}’ 블록과, 도면에 넣은 ${used}개를 모두 지웁니다.`, `Deletes ${block} and its ${used} inserts.`), L('지우기', 'Delete'))) this.do(() => ask('block_remove', { name: block })); break; }
      case 'block_import': { const f = await pickFile(desk.KINDS.map((k) => `.${k}`).join(), 'base64'); if (f && this.do(() => { this.block = ask('block_from', { name: f.name.replace(/\.\w+$/, ''), data: f.data, fresh: true }); })) { this.keep({ leftTab: 'blocks' }); panels.left(this); this.start('insert'); } break; }
      case 'part': this.part(rest); break;
      case 'kind': this.kind(rest); break;
      // pens
      case 'pens': this.pens(rest); break;
      case 'colour': { const now = ask('props').color; forms.palette($('[data-act=colour-selection]'), now[0] ?? null, L('레이어 색', 'By layer'), (c) => this.do(() => ask('set_pen', { pen: { color: c } }))); break; }
      case 'drawing': forms.drawing(this, rest || 'basic'); break;
      case 'page': forms.page(this); break;
      // the program
      case 'calculator': ask('type', { text: 'cal' }); this.refresh(); this.command().focus(); break;
      case 'lowertab': this.lowerTab(rest); if (rest === 'ai') talk.open(this); break;
      case 'clearlog': this.log = []; panels.log(this); break;
      case 'theme': showMenu(THEMES.map((t) => ({ swatch: t.swatch, label: themeName(t.id, lang()), checked: t.id === s.theme, run: () => { this.keep({ theme: t.id }); this.theme(); this.bar(); } })), $('[data-act=theme]'), 'two'); break;
      case 'nexttheme': this.keep({ theme: THEMES[(THEMES.findIndex((t) => t.id === s.theme) + 1) % THEMES.length].id }); this.theme(); this.bar(); break;
      case 'language': this.keep({ language: lang() === 'ko' ? 'en' : 'ko' }); this.relabel(); break;
      case 'settings': settings.settings(this, rest || 'general'); break;
      case 'guide': this.window('guide', L('사용 설명서', 'User’s guide'), 'width=1060,height=800'); break;
      case 'lessons': this.window('tutorial', L('튜토리얼', 'Tutorial'), 'width=1060,height=800'); break;
      case 'tutorial': this.welcome(); break;
      case 'keys': this.keys(); break;
      case 'commands': this.commands(); break;
      case 'about': this.about(); break;
      case 'menu': this.menu(rest); break;
      case 'win': desk.windowDo(rest); break;
      default: console.error(`no command: ${act}`);
    }
  }
  snaps(to) { ask('snaps', { to }); this.keep({ snap: to }); this.refresh(); }
  async snapSettings() {
    const n = this.state.snap;
    const v = await form({ id: 'snapset', icon: 'snap', title: L('달라붙기 설정', 'Snap settings'), fields: [{ k: 'parts', label: L('중간점 개수', 'Middle points'), type: 'number', value: n.parts, min: 1, max: 50 }, { k: 'from_end', label: L('끝에서 거리', 'Distance from the end'), type: 'number', value: n.from_end, min: 0, unit: this.state.unit === 'none' ? '' : this.state.unit }, { k: 'angle', label: L('각도 간격 (0은 끔)', 'Steps of an angle (0: off)'), type: 'number', value: n.angle, min: 0, max: 90, unit: '°' }] });
    if (v) this.snaps({ ...this.state.snap, parts: Math.max(1, Math.round(v.parts || 1)), from_end: Math.max(0, v.from_end || 0), angle: Math.max(0, v.angle || 0) });
  }
  /** The systems of coordinates of this drawing. */
  frames() {
    const { frames, frame } = ask('doc');
    const one = (name, words) => ({ icon: name ? 'tool:frame' : 'papersheet', label: words, checked: frame === name, run: () => this.run(`frame-${name}`) });
    showMenu([one('', L('도면 좌표계', 'Coordinates of the drawing')), ...Object.keys(frames).map((n) => one(n, n)), null, { icon: 'plus', label: L('사용자 좌표계 만들기', 'Make a system of your own'), key: 'ucs', run: () => this.start('frame') }, { icon: 'trash', label: L('지금 것 지우기', 'Delete the one in use'), disabled: !frame, run: () => this.run('frame_drop') }], $('[data-act=menu-view]'));
  }
  snapMenu(at) { showMenu([...(this.state.run?.want === 'point' ? [...AIDS.map(([k, ko, en]) => ({ icon: `aid${k}`, label: L(ko, en), checked: this.state.run.aid === k, run: () => this.run(`aid-${k}`) })), null] : []), ...SNAPPERS.map((k) => ({ icon: `snap${k}`, label: L(...SNAPS[k]), checked: this.state.snap[k], run: () => this.run(`snap-${k}`) })), null, { icon: 'gear', label: L('달라붙기 설정…', 'Snap settings…'), run: () => this.snapSettings() }], at); }
  pens(what) {
    const at = $(`[data-act=pens-${what}]`);
    const { pen } = this.state;
    const put = (p) => { ask('pen', { pen: { ...pen, ...p } }); this.refresh(); };
    if (what === 'layer') showMenu(ask('layers').layers.map((l) => ({ flag: `<i class="ink" style="background:${esc(l.color)}"></i>`, label: l.name, checked: l.name === this.state.layer, run: () => this.run(`layer-${l.name}`) })), at);
    if (what === 'color') forms.palette(at, pen.color ?? null, L('레이어 색', 'By layer'), (color) => put({ color }));
    if (what === 'width') showMenu([null, ...panels.WIDTHS].map((w) => ({ flag: w == null ? undefined : `<i class="weight" style="--w:${Math.max(1, w * 4)}px"></i>`, icon: 'layers', label: panels.penWords.width(w), checked: (pen.width ?? null) === w, run: () => put({ width: w }) })), at, 'two');
    if (what === 'line') showMenu([['', null], ...this.table.lines].map(([id, d]) => ({ flag: d ? `<svg class="dash" viewBox="0 0 64 6"><path d="M1 3h62" stroke-dasharray="${d.map((x) => x || 0.1).join(' ')}"/></svg>` : undefined, icon: 'layers', label: id ? lineName(id) : panels.penWords.line(null), checked: (pen.line ?? '') === id, run: () => put({ line: id || null }) })), at, 'two');
  }

  menu(id) {
    if (this.view === 'model' && this.menu3(id)) return;
    const at = $(`[data-act="menu-${id}"]`);
    const m = (act, glyph, ko, en, key = '', more = {}) => ({ icon: glyph, label: L(ko, en), key, run: () => this.run(act), ...more });
    const work = this.view !== 'start';
    const { state, s } = this;
    const none = !state.selection.length;
    const items = {
      file: [m('new', 'file', '새 도면', 'New drawing', 'Ctrl+N'), m('new3', 'cube', '새 3D 모델', 'New 3D model', 'Ctrl+Shift+N'), m('open', 'open', '열기…', 'Open…', 'Ctrl+O'), m('home', 'home', '시작 화면', 'Start page'), ...(work ? [m('to3', 'to3', '3D 모델로 변환…', 'Convert to a 3D model…'), null, m('save', 'save', '저장', 'Save', 'Ctrl+S'), m('saveas', 'saveas', '다른 이름으로 저장…', 'Save as…', 'Ctrl+Shift+S'), m('close', 'close', '닫기', 'Close', 'Ctrl+W'), null, m('block_import', 'import', '파일을 블록으로 가져오기…', 'Import a file as a block…'), m('points', 'pointfile', '점 파일 가져오기…', 'Import points…'), m('points_out', 'pointsout', '점을 파일로 내보내기…', 'Export points…'), m('tool-image', 'image', '그림 넣기…', 'Insert a picture…'), null, m('export-cad', 'dxffile', 'DXF·DWG로 내보내기…', 'Export DXF or DWG…'), m('part_out', 'partfile', '일부만 파일로 저장…', 'Save a part as a file…'), m('export-svg', 'svgfile', 'SVG로 내보내기…', 'Export SVG…'), m('export-picture', 'picturefile', '그림으로 내보내기…', 'Export a picture…'), m('export-machine', 'toolpath', '가공 경로(G-code)…', 'Tool paths (G-code)…'), null, m('page', 'papersheet', '용지와 축척…', 'Paper and scale…'), m('print', 'print', '인쇄…', 'Print…', 'Ctrl+P')] : []), ...(desk.desktop ? [null, m('win-close', 'winclose', '끝내기', 'Quit')] : [])],
      edit: work ? [m('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { disabled: !state.undo }), m('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { disabled: !state.redo }), null, m('cut', 'tool:clip_cut', '잘라내기', 'Cut', 'Ctrl+X', { disabled: none }), m('copy', 'copy', '복사', 'Copy', 'Ctrl+C', { disabled: none }), m('paste', 'tool:paste', '붙여넣기', 'Paste', 'Ctrl+V', { disabled: !state.clip }), m('tool-delete', 'trash', '지우기', 'Delete', 'Del', { disabled: none }), null, m('select-all', 'select', '모두 선택', 'Select all', 'Ctrl+A'), m('select-none', 'close', '선택 풀기', 'Select nothing', 'Esc'), m('select-invert', 'swap', '선택 뒤집기', 'Invert the selection', 'Ctrl+I'), m('select-contour', 'route', '이어진 것 모두', 'All that is connected', '', { disabled: none }), m('select-kind', 'similar', '같은 종류 모두', 'All of the kind', '', { disabled: none }), m('select-color', 'colour', '같은 색 모두', 'All of the colour', '', { disabled: none }), m('select-double', 'tool:clean_double', '겹친 것 고르기', 'What is there twice'), m('select-points', 'tool:point', '점 모두', 'All points'), null, m('drawing', 'options', '도면 설정…', 'Drawing settings…'), m('purge', 'purgeall', '쓰지 않는 것 지우기', 'Delete what is unused')] : [m('settings', 'gear', '설정…', 'Settings…')],
      view: work ? [m('zoom-in', 'zoomin', '확대', 'Zoom in', '+'), m('zoom-out', 'zoomout', '축소', 'Zoom out', '−'), m('zoom-fit', 'fit', '전체 보기', 'Show everything', 'F'), m('zoom-selection', 'select', '고른 것 보기', 'Show the selection', '', { disabled: none }), m('zoom-box', 'zoombox', '창으로 확대', 'Zoom to a window'), m('zoom-back', 'zoomback', '이전 보기', 'Previous view'), m('view_add', 'eye', '지금 보기 기억…', 'Keep this view…'), m('frames', 'tool:frame', '좌표계…', 'Coordinate systems…'), null, ...[['grid', 'grid', '격자', 'Grid', 'F7'], ['rulers', 'ruler', '눈금자', 'Rulers'], ['scaleBar', 'scalebar', '축척 막대', 'Scale bar'], ['widths', 'lineweights', '선 굵기', 'Line widths', 'F3'], ['draft', 'draft', '빠른 표시', 'Draft display', 'F2'], ['paper', 'papersheet', '용지', 'Paper', 'F4'], ['fullCross', 'tool:cross_line', '긴 십자선', 'Long cross hairs']].map(([k, g, ko, en, key]) => m(`switch-${k}`, g, ko, en, key, { checked: s[k] })), m('zoom-paper', 'pan', '용지 옮기기', 'Move the paper'), null, m('side-left', 'sideleft', '왼쪽 패널', 'Left panel', '', { checked: s.left }), m('side-bottom', 'sidelower', '아래 패널', 'Lower panel', '', { checked: s.bottom }), m('side-right', 'sideright', '오른쪽 패널', 'Right panel', '', { checked: s.right })] : [m('nexttheme', 'palette', '다음 테마', 'Next theme'), m('settings-home', 'home', '시작 화면 설정…', 'Start page settings…')],
      draw: [...panels.GROUPS.map(([g, i, ko, en]) => ({ icon: i, label: L(ko, en), run: () => showMenu(this.table.tools.filter((t) => t.group === g).map((t) => ({ icon: `tool:${t.id}`, label: nameOf(t), key: t.keys[0], run: () => this.start(t.id) })), at, 'two') })), ...(s.mine.length ? [{ icon: 'mytools', label: L('내 도구', 'My tools'), run: () => showMenu(s.mine.map((id) => ({ icon: `tool:${id}`, label: nameOf(this.tool[id]), key: this.tool[id].keys[0], run: () => this.start(id) })), at) }] : []), null, m('strokes', 'strokefont', '글을 획 글꼴 선으로…', 'Texts to lines of a stroke font…', '', { disabled: none }), m('commands', 'commandline', '명령어 모두 보기…', 'All command words…'), m('runscript', 'script', '명령 파일 실행…', 'Run a command file…')],
      help: [m('tutorial', 'learn', '튜토리얼 시작…', 'Start the tutorial…'), m('lessons', 'lesson', '튜토리얼 문서', 'Tutorial document'), m('guide', 'guide', '사용 설명서', 'User’s guide', 'F1'), m('keys', 'shortcuts', '단축키', 'Shortcuts'), m('own', 'keyword', '명령어·단축키·내 도구…', 'Words, keys and my tools…'), null, m('settings', 'gear', '설정…', 'Settings…'), m('about', 'info', '프로그램 정보', 'About')],
    }[id];
    showMenu(items, at);
  }
  /** The menus while a model is on show. False for those that stay as they are. */
  menu3(id) {
    const at = $(`[data-act="menu-${id}"]`);
    const m = (act, glyph, ko, en, key = '', more = {}) => ({ icon: glyph, label: L(ko, en), key, run: () => this.run(act), ...more });
    const { solid: t, s } = this;
    const none = !t.state?.bodies.length;
    const write = WRITES.map(([k, w, ko, en], i) => ({ icon: ['cadfile', 'swap', 'print', 'colour', 'group', 'cube'][i], label: `${w} — ${L(ko, en)}`, run: () => this.run(`write3-${k}`) }));
    const { TABS } = t.constructor;
    const items = {
      export3: () => write,
      file: () => [m('new3', 'cube', '새 3D 모델', 'New 3D model', 'Ctrl+N'), m('new', 'file', '새 도면', 'New drawing'), m('open', 'open', '열기…', 'Open…', 'Ctrl+O'), m('home', 'home', '시작 화면', 'Start page'), null, m('save', 'save', '저장', 'Save', 'Ctrl+S'), m('saveas', 'saveas', '다른 이름으로 저장…', 'Save as…', 'Ctrl+Shift+S'), m('close', 'close', '닫기', 'Close', 'Ctrl+W'), null, m('insert3', 'import', '파일을 부품으로 넣기…', 'Insert a file as a part…'), { icon: 'export', label: L('다른 형식으로 내보내기', 'Export to another format'), disabled: none, run: () => showMenu(write, at) }, m('picture3', 'picturefile', '그림으로 저장…', 'Save as a picture…'), m('render3', 'render3', '제품 렌더링…', 'Product rendering…', '', { disabled: none }), null, m('to2', 'to2', '2D 도면으로 변환…', 'Convert to a 2D drawing…', '', { disabled: none }), m('print', 'print', '인쇄…', 'Print…', 'Ctrl+P')],
      edit: () => [m('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { disabled: !t.state?.undo }), m('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { disabled: !t.state?.redo }), null, m('remove3', 'trash', '고른 것 지우기', 'Delete the selection', 'Del', { disabled: !t.picked.length }), m('select-none', 'select', '선택 풀기', 'Select nothing', 'Esc'), null, m('param3', 'formula', '매개변수 추가…', 'Add a parameter…'), m('do3-timeline.compute_all', 'sync', '모두 다시 계산', 'Compute everything again'), m('roll3-end', 'next', '끝까지 계산', 'Roll to the end')],
      view: () => [m('zoom-in', 'zoomin', '확대', 'Zoom in', '+'), m('zoom-out', 'zoomout', '축소', 'Zoom out', '−'), m('zoom-fit', 'fit', '전체 보기', 'Show everything', 'F'), m('turn3-home', 'viewhome', '입체로 보기', 'Isometric view', 'Home'), null, ...[['edges3', 'edges3', '모서리', 'Edges'], ['faces3', 'faces3', '면', 'Faces'], ['clear3', 'xray', '비쳐 보기', 'See through'], ['flat3', 'parallel3', '평행하게 보기', 'Parallel view'], ['grid3', 'grid', '격자', 'Grid'], ['planes3', 'planes3', '기준면 늘 보기', 'Always show the ground planes'], ['rules3', 'tool:3:sketch.constraint.parallel', '구속 표시', 'Constraints']].map(([k, g, ko, en]) => m(`look3-${k}`, g, ko, en, '', { checked: s[k] })), m('showall3', 'eye', '모두 보이기', 'Show every body'), null, ...[['left', 'sideleft', '왼쪽 패널', 'Left panel'], ['bottom', 'sidelower', '아래 패널', 'Lower panel'], ['right', 'sideright', '오른쪽 패널', 'Right panel']].map(([k, g, ko, en]) => m(`side-${k}`, g, ko, en, '', { checked: s[k] }))],
      draw: () => [...TABS.map((x) => ({ icon: x.icon, label: L(x.ko, x.en), run: () => showMenu(x.groups.flatMap((g, i) => (i ? [null, ...g] : g)).filter((c) => c === null || t.commands?.[c]).map((c) => c && ({ icon: `tool:3:${c}`, label: t.name(c), run: () => this.run(`do3-${c}`) })), at, 'many') })), null, m('commands3', 'commandline', '명령 모두 보기…', 'All commands…')],
    }[id];
    if (items) showMenu(items(), at);
    return Boolean(items);
  }
  /** Every command of the 3D part, with what it does. */
  commands3() {
    const t = this.solid;
    const { TABS } = t.constructor;
    const row = (id) => `<button type="button" data-run="${esc(id)}">${icon(beside.has(id) ? `tool:3:${id}` : 'commandline')}<span>${esc(t.name(id))}</span><small>${esc(t.help(id))}</small></button>`;
    const shown = new Set(TABS.flatMap((x) => x.groups.flat()));
    const rest = Object.keys(t.commands ?? {}).filter((id) => !shown.has(id) && t.commands[id].schema && !/^(ui|view|agent|plugin|web|file|browser|diagnostics|settings|prefs)\./.test(id));
    dialog({ id: 'commands3', icon: 'commandline', title: L('3D 명령', '3D commands'), width: 900, body: `<label class="search">${icon('search')}<input type="search" data-seek placeholder="${L('찾기', 'Find')}" aria-label="${L('찾기', 'Find')}"></label><div class="words long">${TABS.map((x) => `<section><h3>${icon(x.icon)}<span>${L(x.ko, x.en)}</span></h3>${x.groups.flat().filter((id) => t.commands?.[id]).map(row).join('')}</section>`).join('')}<section><h3>${icon('commandline')}<span>${L('그 밖의 명령', 'More commands')}</span></h3>${rest.map(row).join('')}</section></div>`,
      mount: (box, close) => { box.addEventListener('input', (e) => { if (!('seek' in e.target.dataset)) return; const w = e.target.value.toLowerCase(); for (const b of box.querySelectorAll('[data-run]')) b.hidden = !`${b.textContent} ${b.dataset.run}`.toLowerCase().includes(w); for (const x of box.querySelectorAll('.words section')) x.hidden = !x.querySelector('[data-run]:not([hidden])'); }); box.addEventListener('click', (e) => { const b = e.target.closest('[data-run]'); if (b) { close(); this.run(`do3-${b.dataset.run}`); } }); } });
  }
  /** The menu of the place that was right-clicked: only what makes sense there. */
  menuOf(at, hit, p) {
    const m = (act, g, ko, en, key = '') => ({ icon: g, label: L(ko, en), key, run: () => this.run(act) });
    const T = (id) => ({ icon: `tool:${id}`, label: nameOf(this.tool[id]), key: this.tool[id].keys[0], run: () => this.start(id) });
    this.menuAt = p;
    if (!hit) { showMenu([m('tool-', 'reset', '마지막 도구 다시', 'Last tool again', 'Enter'), m('paste', 'tool:paste', '여기에 붙여넣기', 'Paste', 'Ctrl+V'), m('select-all', 'select', '모두 선택', 'Select all', 'Ctrl+A'), null, T('line'), T('polyline'), T('rect'), T('circle'), T('arc_3p'), T('text'), T('dim_linear'), T('hatch'), null, m('zoom-fit', 'fit', '전체 보기', 'Show everything', 'F'), m('zoom-back', 'zoomback', '이전 보기', 'Previous view'), m('zero', 'zerolock', '여기를 기준점으로', 'Relative zero here'), m('drawing', 'options', '도면 설정…', 'Drawing settings…')].map((x, i) => (i ? x : { ...x, run: () => { ask('again'); this.refresh(true); } })), at); return; }
    const kinds = Object.keys(ask('props').kinds);
    const only = (...k) => kinds.length === 1 && k.includes(kinds[0]);
    const own = only('insert') ? [m('twice', 'blockedit', '블록 고치기', 'Change the block'), T('explode')] : only('text', 'dim', 'leader') ? [m('twice', 'letters', '글 고치기…', 'Change the text…'), ...(only('text') ? [T('explode_text'), m('strokes', 'strokefont', '획 글꼴 선으로…', 'To lines of a stroke font…')] : [T('explode')])] : only('hatch') ? [m('twice', 'tool:hatch', '무늬 바꾸기…', 'Change the pattern…')] : only('poly') ? [T('node_add'), T('node_delete'), T('segment_arc'), T('segment_line'), T('explode'), T('poly_parallel')] : only('spline', 'fit') ? [T('spline_add'), T('spline_delete'), T('spline_append')] : only('line', 'arc') ? [T('trim'), T('lengthen'), T('divide'), T('gap'), T('poly_join')] : only('circle', 'ellipse') ? [T('cross_line'), T('split')] : only('image') ? [] : [T('poly_join'), T('explode')];
    showMenu([...own, own.length ? null : undefined, m('cut', 'tool:clip_cut', '잘라내기', 'Cut', 'Ctrl+X'), m('copy', 'copy', '복사', 'Copy', 'Ctrl+C'), T('move'), T('rotate'), T('scale'), T('mirror'), T('offset'), T('array'), null, T('block_make'), T('order_top'), T('order_bottom'), m('select-contour', 'route', '이어진 것 모두 선택', 'Select all that is connected'), m('select-kind', 'similar', '같은 종류 모두 선택', 'Select all of the kind'), null, T('info_list'), m('tool-delete', 'trash', '지우기', 'Delete', 'Del')].filter((x) => x !== undefined), at);
  }
  /** Right-clicks outside the drawing. */
  menuBeside(e) {
    if (this.view === 'model' && beside.menuBeside(this.solid, e)) return;
    const at = { x: e.clientX, y: e.clientY };
    const m = (act, g, ko, en, more = {}) => ({ icon: g, label: L(ko, en), run: () => this.run(act), ...more });
    const d = (sel) => e.target.closest(sel)?.dataset;
    const layer = d('[data-layer]')?.layer;
    if (layer !== undefined) { showMenu([m(`layer-${layer}`, 'check', '현재 레이어로', 'Make it the current one'), m(`layer_edit-${layer}`, 'pen', '고치기…', 'Change…'), m(`layer_select-${layer}`, 'select', '이 레이어의 객체 고르기', 'Select what is on it'), m(`layer_only-${layer}`, 'eye', '이것만 보이기', 'Show only this one'), m(`part_out-${layer}`, 'partfile', '이 레이어를 파일로 저장…', 'Save this layer as a file…'), m('layer_all-shown-true', 'layers', '모두 보이기', 'Show all'), null, m('layer_add', 'plus', '레이어 추가…', 'Add a layer…'), m(`layer_remove-${layer}`, 'trash', '지우기', 'Delete', { disabled: layer === '0' })], at); return; }
    const b = d('[data-block]')?.block;
    if (b !== undefined) { showMenu([m(`block_insert-${b}`, 'tool:insert', '넣기', 'Insert'), m(`block_edit-${b}`, 'blockedit', '블록 고치기', 'Change the block'), m(`block_rename-${b}`, 'name', '이름 바꾸기…', 'Rename…'), m(`block_save-${b}`, 'save', '파일로 저장…', 'Save as a file…'), m(`block_keep-${b}`, 'drawers', '내 부품에 넣기', 'Add to my parts'), null, m(`block_remove-${b}`, 'trash', '지우기', 'Delete')], at); return; }
    const part = d('[data-act^=part-]')?.act;
    if (part) { showMenu([m(part, 'tool:insert', '도면에 넣기', 'Put into the drawing'), ...(part.startsWith('part-mine') ? [m(`part_drop-${part.slice(5)}`, 'trash', '내 부품에서 빼기', 'Take out of my parts')] : [])], at); return; }
    const tab = d('[data-tab-id]')?.tabId;
    const shape = d('[data-shape-id]')?.shapeId;
    if (shape) { showMenu([m(`close3-${shape}`, 'close', '닫기', 'Close'), m('new3', 'cube', '새 3D 모델', 'New 3D model'), m('open', 'open', '열기…', 'Open…')], at); return; }
    if (tab) { showMenu([m(`close-${tab}`, 'close', '닫기', 'Close'), m('new', 'file', '새 도면', 'New drawing'), m('open', 'open', '열기…', 'Open…')], at); return; }
    if (e.target.closest('#talk') || this.s.lowerNow === 'ai' && e.target.closest('#lower')) { showMenu([m('aiimage', 'clip', '그림 함께 보내기…', 'Send a picture with it…'), m('aiclear', 'purge', '대화 지우기', 'Clear the talk'), null, m('settings-ai', 'gear', 'AI 모델 설정…', 'Set up AI models…')], at); return; }
    if (e.target.closest('#log, #lower')) { showMenu([{ icon: 'copy', label: L('기록 복사', 'Copy the messages'), run: () => navigator.clipboard?.writeText(this.log.map((l) => l.text).join('\n')) }, m('clearlog', 'purge', '기록 지우기', 'Clear the messages'), ...(this.view === 'model' ? [m('commands3', 'commandline', '명령 모두 보기…', 'All commands…')] : [m('runscript', 'script', '명령 파일 실행…', 'Run a command file…'), m('commands', 'commandline', '명령어 모두 보기…', 'All command words…')])], at); return; }
    if (this.view === 'model') { showMenu([m('commands3', 'commandline', '명령 모두 보기…', 'All commands…'), m('keys', 'shortcuts', '단축키', 'Shortcuts'), m('settings', 'gear', '설정…', 'Settings…')], at); return; }
    if (e.target.closest('#status')) { if (this.view !== 'start') this.snapMenu(at); return; }
    const one = d('#tools [data-act^=tool-]')?.act.slice(5);
    if (one) { const has = this.s.mine.includes(one); showMenu([{ icon: `tool:${one}`, label: nameOf(this.tool[one]), run: () => this.start(one) }, m(`star-${one}`, has ? 'trash' : 'mytools', has ? '내 도구에서 빼기' : '내 도구에 넣기', has ? 'Take out of my tools' : 'Add to my tools'), null, m('own', 'keyword', '명령어·단축키·내 도구…', 'Words, keys and my tools…'), m('commands', 'commandline', '명령어 모두 보기…', 'All command words…')], at); return; }
    if (e.target.closest('#bar, #tools, #title')) { showMenu([m('own', 'keyword', '명령어·단축키·내 도구…', 'Words, keys and my tools…'), m('commands', 'commandline', '명령어 모두 보기…', 'All command words…'), m('keys', 'shortcuts', '단축키', 'Shortcuts'), m('settings', 'gear', '설정…', 'Settings…')], at); return; }
    if (e.target.closest('#left, #right')) { showMenu([m('layer_add', 'plus', '레이어 추가…', 'Add a layer…'), m('block_new', 'blocks', '빈 블록 만들기…', 'New empty block…'), m('drawing', 'options', '도면 설정…', 'Drawing settings…'), m('page', 'papersheet', '용지와 축척…', 'Paper and scale…')], at); return; }
    if (e.target.closest('#start')) showMenu([m('new', 'file', '새 도면', 'New drawing'), m('new3', 'cube', '새 3D 모델', 'New 3D model'), m('open', 'open', '열기…', 'Open…'), null, m('scene', 'reset', '배경 바꾸기', 'Another background'), m('nexttheme', 'palette', '다음 테마', 'Next theme'), m('tidy', 'align', '카드 자동 정렬', 'Tidy the cards'), m('settings-home', 'gear', '시작 화면 설정…', 'Start page settings…')], at);
  }

  // ───────────── windows of the program

  keys() { dialog({ id: 'keys', icon: 'shortcuts', title: L('단축키', 'Shortcuts'), width: 720, body: `<dl class="keys">${(this.view === 'model' ? KEYS3 : KEYS).map(([k, ko, en]) => `<dt><kbd>${k}</kbd></dt><dd>${L(ko, en)}</dd>`).join('')}</dl><p class="note">${icon('info')}<span>${this.view === 'model' ? L('도구를 쓰는 동안 숫자를 치면 명령줄로 들어갑니다. 예: @50,0 은 50만큼 오른쪽입니다.', 'Numbers typed while a tool is in use go to the command line: @50,0 is 50 to the right.') : L('도면에서 글자를 치면 명령줄로 들어갑니다. 예: li Enter 는 선, @10,0 은 10만큼 오른쪽입니다.', 'Typing over the drawing goes to the command line: li Enter is Line, @10,0 is 10 to the right.')}</span></p>` }); }
  commands() {
    dialog({ id: 'commands', icon: 'commandline', title: L('명령어', 'Command words'), width: 860, body: `<label class="search">${icon('search')}<input type="search" data-seek placeholder="${L('찾기', 'Find')}" aria-label="${L('찾기', 'Find')}"></label><div class="words">${panels.GROUPS.map(([g, i, ko, en]) => `<section><h3>${icon(i)}<span>${L(ko, en)}</span></h3>${this.table.tools.filter((t) => t.group === g).map((t) => `<button type="button" data-run="${t.id}">${icon(`tool:${t.id}`)}<span>${esc(nameOf(t))}</span><kbd>${t.keys.join(' ')}</kbd></button>`).join('')}</section>`).join('')}</div>`,
      mount: (box, close) => { box.addEventListener('input', (e) => { if (!('seek' in e.target.dataset)) return; const w = e.target.value.toLowerCase(); for (const b of box.querySelectorAll('[data-run]')) b.hidden = !b.textContent.toLowerCase().includes(w); for (const x of box.querySelectorAll('.words section')) x.hidden = !x.querySelector('[data-run]:not([hidden])'); }); box.addEventListener('click', (e) => { const b = e.target.closest('[data-run]'); if (b) { close(); this.start(b.dataset.run); } }); } });
  }
  async about() {
    const b = desk.desktop ? await desk.invoke('app_info') : null;
    const rows = [[L('버전', 'Version'), `V${VERSION}`], ...(b ? [[L('만든 때', 'Built'), new Date(b.buildTime * 1000).toLocaleString()], [L('커밋', 'Commit'), b.commit], ['Rust', b.rustc], ['Tauri', b.tauri], [L('대상', 'Target'), b.target]] : [[L('실행', 'Runs in'), L('웹 브라우저', 'a web browser')]]), [L('엔진', 'Engine'), 'draftcore (Rust)'], [L('만든이', 'Author'), 'SHKWON (knix008@naver.com)']];
    dialog({ id: 'about', icon: 'info', title: L('프로그램 정보', 'About'), width: 480, buttons: [['notices', 'guide', L('사용한 소프트웨어', 'Software used')], ['ok', 'check', L('확인', 'OK'), true]], press: (x) => { if (x === 'notices') this.notices(); return x !== 'notices'; }, body: `<div class="about"><img src="./assets/icon.svg" alt=""><div><h3>MyDraftCAD V${VERSION}</h3><p>${L('정확한 2D 도면부터 움직이는 3D 기구까지.', 'From exact drawings to mechanisms that move.')}</p></div></div><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` });
  }
  /** The licences of what the program is built from. */
  async notices() {
    const t = await fetch('./licences.txt').then((r) => (r.ok ? r.text() : ''), () => '');
    dialog({ id: 'notices', icon: 'guide', title: L('사용한 소프트웨어', 'Software used'), width: 860, body: `<pre class="notices">${esc(t)}</pre>` });
  }
  /** The window at the start, as in our other programs: what the tutorial makes, and what that is. */
  async welcome() {
    const r = await dialog({
      id: 'welcome', icon: 'learn', title: L('MyDraftCAD에 오신 것을 환영합니다', 'Welcome to MyDraftCAD'), width: 640,
      body: `<div class="hello"><img src="./assets/icon.svg" alt=""><div><h3>MyDraftCAD <small>v${VERSION}</small></h3><p>${L('튜토리얼에서 아래 도면을 처음부터 직접 그려 봅니다. 막히면 프로그램이 대신 해 줍니다.', 'In the tutorial you draw the plate below yourself, from the start. If you get stuck, the program does it for you.')}</p></div></div><figure class="hello-made"><img src="./doc/images/${lang()}/result.webp" width="1000" height="600" alt="${L('축 받침판 도면', 'The drawing of a bearing plate')}"><figcaption><b>${L('축 받침판', 'Bearing plate')}</b><span>${L('축을 받치는 가로 160 mm, 세로 100 mm 판입니다. 가운데에 지름 40 축 구멍과 지름 64 턱이 있고, 네 모서리에 지름 10 볼트 구멍이 있습니다. 치수를 넣어 A4 용지에 1 : 1 로 놓습니다.', 'A plate of 160 × 100 mm that carries a shaft: a bore of 40 with a rim of 64 in the middle and a bolt hole of 10 in each corner. It gets its dimensions and is laid on A4 paper at 1 : 1.')}</span></figcaption></figure><label class="hello-again" title="${L('끄면 다음부터 시작할 때 이 창을 띄우지 않습니다. 설정 › 일반에서 다시 켤 수 있습니다.', 'Turned off, this window no longer opens at the start. Turn it on again in Settings › General.')}"><input type="checkbox" data-again ${this.s.tutorial ? 'checked' : ''}><span>${L('시작할 때 이 창 보이기', 'Show this window at the start')}</span></label>`,
      buttons: [['later', 'close', L('나중에', 'Later')], ['look', 'sample', L('예제 열기', 'Open an example')], ['go', 'play', L('튜토리얼 시작', 'Start the tutorial'), true]],
      mount: (box) => { $('[data-again]', box).onchange = (e) => this.keep({ tutorial: e.target.checked }); },
    });
    if (r === 'go') this.teach();
    if (r === 'look') { if (this.view !== 'start') this.home(); $('[data-card=examples]')?.scrollIntoView({ behavior: 'smooth' }); }
  }
  teach(from = 0) {
    ask('new', { name: L('튜토리얼', 'Tutorial') });
    this.opened();
    this.keep({ left: true, right: true, bottom: true, paper: false });
    this.arrange();
    this.view2d.box([-20, -20], [180, 120]);
    this.tutorial.start(from);
  }
  finished() { this.keep({ tutorialDone: true }); say(L('도면이 완성되었습니다. 이제 예제를 열거나 직접 그려 보세요.', 'The drawing is done. Open an example or draw your own.')); }

  // ───────────── input

  type(words) {
    if (words.trim()) { this.past = [...(this.past ?? []).filter((x) => x !== words), words]; this.tell(words, 'in'); }
    this.pastAt = null;
    const was = this.state.run?.tool;
    this.step(() => { const a = ask('type', { text: words }); if (a) this.tell(a); });
    const now = this.state.run?.tool;
    if (now && now !== was) { if (['text', 'mtext', 'leader'].includes(now)) this.words(); else if (now === 'image') { this.start('image'); } else if (now === 'block_make') this.blockName(); this.follow(now); }
  }
  wire() {
    panels.wire(this);
    home.wire(this);
    talk.wire(this);
    root.addEventListener('click', (e) => { if (this.view === 'model' && this.solid.form && e.target.closest('#form3')) this.solid.form.click(e.target); const b = e.target.closest('[data-act]'); if (b && !b.disabled) { this.run(b.dataset.act); } });
    root.addEventListener('submit', (e) => e.preventDefault());
    root.addEventListener('dblclick', (e) => { const b = e.target.closest('[data-dim3]'); if (b) this.solid.edit(b.dataset.dim3); });
    document.addEventListener('contextmenu', (e) => { if (/INPUT|TEXTAREA/.test(e.target.tagName)) return; e.preventDefault(); if (!e.target.closest('.menu, .shade, #view, #view3 canvas')) this.menuBeside(e); });
    root.addEventListener('dblclick', (e) => { if (e.target.closest('#title') && !e.target.closest('button') && desk.desktop) this.run('win-max'); });
    root.addEventListener('input', (e) => {
      if (this.view === 'model') { beside.slide(this.solid, e.target); this.solid.input(e, false); return; }
      const { opt } = e.target.dataset;
      if (opt && this.state.run && e.target.type === 'number') { const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) { ask('option', { tool: this.state.run.tool, k: opt, v }); this.view2d.over(); } }
      if (e.target.id === 'find-tool') this.seek(e.target);
    });
    root.addEventListener('change', (e) => {
      if (this.view === 'model') { this.solid.input(e, true); return; }
      const { opt } = e.target.dataset;
      if (opt && this.state.run) { this.option(this.state.run.tool, opt, read(e.target)); if (opt === 'block') this.block = e.target.value; const had = document.activeElement; this.state = ask('state'); $('#ask').dataset.key = JSON.stringify([this.state.run?.tool, this.state.run?.opts, this.state.run?.selecting, lang(), this.state.run?.tool === 'insert' && ask('blocks').length]); this.prompt(); this.view2d.over(); had?.focus?.(); }
    });
    document.addEventListener('keydown', (e) => this.key(e));
    addEventListener('beforeunload', (e) => { if (!desk.desktop && (ask('state').tabs.some((t) => t.changed) || this.solid.docs.some((d) => d.state?.changed))) e.preventDefault(); });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (this.s.theme === 'system') this.theme(); });
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', async (e) => {
      e.preventDefault();
      for (const f of e.dataTransfer?.files ?? []) this.openFile(f.name, base64(new Uint8Array(await f.arrayBuffer())));
    });
  }
  /** The tools whose names or words hold what was typed. */
  seek(input) {
    const w = input.value.trim().toLowerCase();
    const list = !w ? [] : this.table.tools.filter((t) => `${t.ko} ${t.en} ${t.keys.join(' ')}`.toLowerCase().includes(w)).slice(0, 24);
    found(this, w, list.map((t) => panels.toolTile(t)));
    this.marks();
  }
  key(e) {
    if (dialogOpen() || e.isComposing) return;
    if (this.view === 'model') { this.solid.key(e); return; }
    const cmd = e.target.id === 'command';
    const typing = !cmd && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (act) => { e.preventDefault(); closeMenu(); this.run(act); };
    const hot = this.view !== 'start' && this.s.hot[own.combo(e)];
    if (hot) { run(hot); return; }
    if (ctrl) {
      const free = !typing && !(cmd && e.target.value);
      const all = { n: e.shiftKey ? 'new3' : 'new', o: 'open', s: e.shiftKey ? 'saveas' : 'save', p: 'print', w: 'close', tab: e.shiftKey ? 'turn-prev' : 'turn-next' };
      const own = { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', x: 'cut', c: 'copy', v: 'paste', a: 'select-all', i: 'select-invert' };
      if (this.view === 'start') { if (['n', 'o'].includes(k)) run(all[k]); return; }
      if (all[k]) run(all[k]); else if (own[k] && free) run(own[k]);
      return;
    }
    if (e.key === 'F1') { run('guide'); return; }
    if (this.view === 'start') { if (e.key === 'Escape') closeMenu(); return; }
    const f = { F2: 'switch-draft', F3: 'switch-widths', F4: 'switch-paper', F6: 'ai', F7: 'switch-grid', F8: 'hold-both', F9: 'snap-grid' }[e.key];
    if (f) { run(f); return; }
    if (cmd) {
      const input = e.target;
      if (e.key === 'Enter') { e.preventDefault(); const v = input.value; input.value = ''; this.type(v); } else if (e.key === 'Escape') { e.preventDefault(); if (input.value) input.value = ''; else { this.back(); this.view2d.canvas.focus({ preventScroll: true }); } } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && this.past?.length) { e.preventDefault(); this.pastAt = Math.min(this.past.length, Math.max(0, (this.pastAt ?? this.past.length) + (e.key === 'ArrowUp' ? -1 : 1))); input.value = this.past[this.pastAt] ?? ''; }
      return;
    }
    if (typing) { if (e.key === 'Escape') { e.target.blur(); this.view2d.canvas.focus({ preventScroll: true }); } else if (e.key === 'Enter' && e.target.closest('#ask')) { e.target.dispatchEvent(new Event('change', { bubbles: true })); this.view2d.canvas.focus({ preventScroll: true }); } return; }
    if (e.target.closest?.('button, [role=separator]') && ['Enter', ' '].includes(e.key)) return;
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); this.back(); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (this.state.run) this.finish(); else { this.step(() => ask('again')); } return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (this.state.run?.picks) run('undo'); else if (this.state.selection.length) run('tool-delete'); return; }
    if (e.key === '+' || e.key === '=') { run('zoom-in'); return; }
    if (e.key === '-' && !this.state.run) { run('zoom-out'); return; }
    if (k === 'f' && !this.state.run) { run('zoom-fit'); return; }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (step) {
      e.preventDefault();
      const v = this.view2d;
      if (this.state.selection.length && !this.state.run) { const by = (e.shiftKey ? 10 : 1) * this.s.nudge; this.shift([step[0] * by, step[1] * by]); } else v.go({ x: v.at.x + (step[0] * v.w * 0.1) / v.at.k, y: v.at.y + (step[1] * v.h * 0.1) / v.at.k, k: v.at.k }, false);
      return;
    }
    if (e.key === ' ') { e.preventDefault(); this.command().focus(); return; }
    if (e.key.length === 1 && !e.altKey) this.command().focus();
  }
}

const app = new App();
app.begin().then(() => { window.__app = app; }, (e) => { console.error(e); root.innerHTML = `<div class="fatal"><h1>MyDraftCAD</h1><p>${L('프로그램을 시작하지 못했습니다.', 'The program could not start.')}</p><pre>${esc(e?.stack ?? e)}</pre></div>`; });
window.__app = app;
