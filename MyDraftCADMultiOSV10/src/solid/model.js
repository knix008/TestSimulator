// The 3D models: one engine for each open one, the view, the command at work, files. App (app.js)
// hands over while a model is on show; the frame, the panels and their buttons stay the same.
import { L, lang } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, $, button, showMenu, closeMenu, dialog, form, say, keepIt, pickFile, base64 } from '../ui.js';
import { found, mark, reveal, tile, toggle, toolbox } from '../toolbox.js';
import { ends, field, head, waits } from '../panels.js';
import { wrap } from '../numbers.js';
import * as desk from '../desktop.js';
import * as keepsake from '../keepsake.js';
import { Engine } from './engine.js';
import { View3 } from './view.js';
import { TABS, tabOf, loadWords, wordsOf } from './commands.js';
import { iconOf } from './icons.js';
import { Drawing, draws, OPTIONS, RULE } from './draw.js';
import { Form } from './form.js';
import * as F from './fields.js';
import * as side from './side.js';
import { Player } from './play.js';
import { translate } from './errors.js';
import { add, sub, mul, cross, len } from './math.js';

export const KINDS = ['sc', 'step', 'stp', 'iges', 'igs', 'fcstd', '3dm', '3mf', 'stl', 'obj', 'ply', 'glb', 'gltf'];
export const isModel = (name) => KINDS.includes(name.split('.').pop().toLowerCase());
/** Kinds a model is written as: what they are for. */
export const WRITES = [['step', 'STEP', '다른 CAD 와 주고받기', 'To exchange with other CAD'], ['iges', 'IGES', '오래된 CAD 와 주고받기', 'To exchange with older CAD'], ['stl', 'STL', '3D 인쇄용 삼각형', 'Triangles for 3D printing'], ['3mf', '3MF', '색까지 담은 3D 인쇄용', '3D printing, with colours'], ['obj', 'OBJ', '그래픽 프로그램용', 'For graphics programs'], ['glb', 'GLB', '웹과 게임용', 'For the web and games']];
const VIEWS = [['home', 'viewhome', '입체', 'Isometric', 'Home'], ['front', 'viewfront', '정면', 'Front', '1'], ['back', 'viewback', '뒷면', 'Back', 'Ctrl+1'], ['right', 'viewright', '오른쪽', 'Right', '3'], ['left', 'viewleft', '왼쪽', 'Left', 'Ctrl+3'], ['top', 'viewtop', '위', 'Top', '7'], ['bottom', 'viewbottom', '아래', 'Bottom', 'Ctrl+7']];
/** Commands with nothing to ask. */
const AT_ONCE = new Set(['sketch.finish', 'sketch.cancel', 'timeline.compute_all', 'component.capture_position', 'component.revert_position', 'contact.enable_all', 'contact.disable_all', 'contact.enable_sets', 'inspect.colored_components', 'sketch.auto_constrain', 'sketch.auto_constrain_from_datum']);
const SOLIDS = new Set(['solid.extrude', 'solid.revolve', 'solid.sweep', 'solid.loft', 'solid.rib', 'solid.web', 'solid.pipe']);

export class Models {
  static TABS = TABS;
  constructor(app) {
    this.app = app;
    this.docs = [];
    this.now = null;
    this.picked = [];
    this.serial = 0;
    this.commands = null;
    this.player = new Player(this);
  }
  get engine() { return this.now?.engine; }
  get state() { return this.now?.state; }
  get sketch() { return this.now?.state?.sketch ?? null; }
  name(id) { const w = wordsOf(id); return w ? L(w[0] || w[1], w[1]) : this.commands?.[id]?.label ?? id; }
  help(id) { const w = wordsOf(id); return w ? L(w[2] ?? '', w[3] ?? '') : ''; }
  words(e) { return translate(String(e?.message ?? e)); }

  // ───────────── the frame

  mount() {
    const host = $('#view3');
    if (this.view && !host.contains(this.view.canvas)) host.append(...this.kept);
    if (this.view) return;
    this.view = new View3(host, {
      hover: (i, at, e) => this.hover(i, at, e), click: (i, e, at) => this.click(i, e, at), menu: (i, e) => this.menuOf(i, e), moved: () => this.moved(), twice: (i) => this.twice(i),
      press: (i, e, at) => this.press(i, e, at), drag: (at, e) => this.drag(at, e), drop: (at, e, moved) => this.drop(at, e, moved),
    });
    host.insertAdjacentHTML('beforeend', `<div id="labels3"></div><div id="cube3" aria-label="${L('보는 방향', 'Direction of view')}"><div>${VIEWS.slice(1).map(([id, , ko, en]) => `<button type="button" data-act="turn3-${id}" class="${id}" title="${L(ko, en)}">${L(ko, en)}</button>`).join('')}</div></div><div id="play3" hidden></div><div id="wait3" hidden></div>`);
    this.kept = [...host.children];
    this.colours();
    this.dress();
  }
  colours() { const { colors, dark } = this.app.colours; this.view?.colours(colors, dark); }
  dress() { const { s } = this.app; Object.assign(this.view.look, { edges: s.edges3, faces: s.faces3, grid: s.grid3, planes: s.planes3, clear: s.clear3 ? 0.45 : 1 }); this.view.cam.flat = s.flat3; this.view.draw(); }
  relabel(shown) { for (const [id, , ko, en] of VIEWS.slice(1)) { const b = $(`#cube3 .${id}`); if (b) { b.textContent = L(ko, en); b.title = L(ko, en); } } $('#labels3').dataset.key = ''; this.player.bar(); if (shown) this.labels(); }

  // ───────────── the documents

  /** The commands and their words, also before there is a model. */
  async ready() {
    if (this.commands) return;
    await loadWords.once;
    const e = new Engine({});
    try { this.commands = Object.fromEntries((await e.ask('commands')).map((c) => [c.id, c])); } finally { e.close(); }
  }
  async make(name = '') {
    const doc = { id: ++this.serial, name, path: null, params: {}, state: null };
    doc.engine = new Engine({ progress: (got) => { if (doc === this.now) this.wait(L(`3D 엔진을 읽는 중… ${Math.round(got * 100)}%`, `Reading the 3D engine… ${Math.round(got * 100)}%`)); }, broken: (why) => this.broke(doc, why) });
    this.docs.push(doc);
    this.now = doc;
    this.clean();
    this.app.show('model');
    this.wait(L('3D 엔진을 준비하는 중…', 'Preparing the 3D engine…'));
    try {
      await loadWords.once;
      if (!this.commands) this.commands = Object.fromEntries((await doc.engine.ask('commands')).map((c) => [c.id, c]));
      doc.state = await doc.engine.ask('state');
    } catch (e) { this.wait(''); this.docs = this.docs.filter((d) => d !== doc); doc.engine.close(); this.now = this.docs.at(-1) ?? null; this.app.home(); this.fail(e); return null; }
    this.wait('');
    return doc;
  }
  async fresh(name = '') { const d = await this.make(name); if (d) { await this.took(d.state); this.view.fit(); } return d; }
  /** A file: of this program or one that can be read. `data`: base64. */
  async open(name, data, path = null) {
    const had = path && this.docs.find((d) => d.path === path);
    if (had) { this.go(had.id); return true; }
    const d = await this.make(name.replace(/\.\w+$/, ''));
    if (!d) return false;
    this.wait(L('파일을 읽는 중…', 'Reading the file…'));
    try {
      await d.engine.ask('put', { path: name, data });
      await d.engine.ask('run', { id: 'doc.open', params: { path: name } });
      await d.engine.ask('forget', { path: name }).catch(() => {});
      d.path = /\.sc$/i.test(name) ? path : null;
      if (/\.sc$/i.test(name)) await d.engine.ask('saved');
      await this.took(await d.engine.ask('state'));
      this.view.fit();
      if (!desk.desktop) keepsake.remember(name, null, data);
      return true;
    } catch (e) { this.fail(e); await this.close(d.id, true); return false; } finally { this.wait(''); }
  }
  /** The steps of an example, one after another: [id, params, keep?]. */
  async play(name, steps) {
    const d = await this.make(name);
    if (!d) return false;
    this.wait(L('모델을 만드는 중…', 'Building the model…'));
    try {
      for (const [id, params] of steps) { const { result, state } = await d.engine.ask('run', { id, params }); this.note(d, id, { raw: params }, state, result); d.state = state; }
      await this.took(d.state);
      this.view.turn('home'); this.view.fit();
      if (d === this.now && this.player.study) { this.view.fit((await this.player.frames()).box); if (this.app.s.play3 && !matchMedia('(prefers-reduced-motion: reduce)').matches) this.player.start(); }
      return true;
    } catch (e) { this.fail(e); await this.took(await d.engine.ask('state')); return false; } finally { this.wait(''); }
  }
  /** Builds a model of steps worked out from a drawing; one that fails is left out. Answers the names of those, or null.
   *  "paint" colours the bodies made since the last one. */
  async follow(name, steps) {
    const d = await this.make(name);
    if (!d) return null;
    const missed = [];
    let had = new Set();
    let sketch = '';
    this.wait(L('모델을 만드는 중…', 'Building the model…'));
    try {
      for (let [id, params] of steps) {
        if (id === 'sketch.create') sketch = params.name;
        if (id === 'paint') {
          const bodies = d.state.bodies.map((b) => b.name).filter((b) => !had.has(b));
          had = new Set(d.state.bodies.map((b) => b.name));
          if (!bodies.length) continue;
          [id, params] = ['appearance.assign', { ...params, bodies }];
        }
        try {
          const { result, state } = await d.engine.ask('run', { id, params });
          this.note(d, id, { raw: params }, state, result);
          d.state = state;
        } catch (e) { console.warn(id, e); if (!missed.includes(sketch)) missed.push(sketch); }
      }
      await this.took(d.state);
      this.view.turn('home'); this.view.fit();
      return missed;
    } catch (e) { this.fail(e); return null; } finally { this.wait(''); }
  }
  async go(id) {
    const d = this.docs.find((x) => x.id === id);
    if (!d) return;
    if (this.now && this.now !== d) this.now.cam = { ...this.view.cam };
    this.now = d;
    this.clean();
    this.app.show('model');
    if (d.scene) { this.see(d.scene); if (d.cam) Object.assign(this.view.cam, d.cam); this.paint(true); this.player.bar(); }
  }
  clean() {
    this.player.rest();
    // Cuts, stripes and what was measured belong to the model that was on show.
    this.section = this.analysis = null; this.combs = this.isos = false;
    if (this.view) { this.view.cut = [0, 0, 0, 1]; Object.assign(this.view.look, { mode: 0, mixed: false }); for (const k of Object.keys(this.view.noted ?? {})) this.view.notes(k, null); }
    this.stopTool(); this.form = null; this.picked = []; this.facts = null; this.view?.choose([]); this.view?.rubber([]); }
  title(d = this.now) { return d?.name || L('이름 없는 모델', 'Untitled model'); }
  async leave(id = null) {
    for (const d of this.docs.filter((x) => x.state?.changed && (id === null || x.id === id))) {
      const r = await keepIt(L('변경 내용을 저장할까요?', 'Save the changes?'), L(`‘${this.title(d)}’에 저장하지 않은 변경이 있습니다. 저장하지 않으면 사라집니다.`, `${this.title(d)} has changes that are not saved. They are lost if you do not save them.`));
      if (!r) return false;
      if (r === 'save') { await this.go(d.id); if (!(await this.save())) return false; }
    }
    return true;
  }
  async close(id = this.now?.id, sure = false) {
    if (!sure && !(await this.leave(id))) return;
    const d = this.docs.find((x) => x.id === id);
    d?.engine.close();
    this.docs = this.docs.filter((x) => x !== d);
    if (this.now === d) { this.now = null; this.clean(); const next = this.docs.at(-1); if (next) await this.go(next.id); else if (this.app.drawn()) { this.app.show('draw'); } else this.app.home(); } else if (this.app.view !== 'start') this.app.docs();
    this.app.keepsake?.now();
  }
  /** The engine fell over: the model comes back as it was after the last step. */
  async broke(d, why) {
    if (!this.docs.includes(d) || !d.state) return;
    this.app.tell(L(`3D 엔진이 멈춰서 다시 시작했습니다. ${why ?? ''}`, `The 3D engine stopped and was started again. ${why ?? ''}`), 'bad');
    try {
      if (d.copy) { await d.engine.ask('put', { path: 'last.sc', data: base64(d.copy) }); await d.engine.ask('run', { id: 'doc.open', params: { path: 'last.sc' } }); }
      if (d === this.now) { this.clean(); await this.took(await d.engine.ask('state')); }
      say(L('마지막 단계까지 되살렸습니다.', 'Brought back to the last step.'));
    } catch (e) { this.fail(e); }
  }

  // ───────────── steps

  wait(words) { const b = $('#wait3'); if (!b) return; b.hidden = !words; b.innerHTML = words ? `<i></i><span>${esc(words)}</span>` : ''; }
  fail(e) { const m = this.words(e); this.app.tell(m, 'bad'); say(m, true); }
  /** Runs a command and shows what came of it. Answers its result, or null when it failed. */
  async act(id, params = {}, quiet = false, kept = null) {
    const d = this.now;
    // Two changes may follow each other quickly: each keeps what was picked for itself.
    const { held } = this;
    this.held = null;
    const slow = setTimeout(() => { this.wait(L('계산하는 중…', 'Working…')); $('#wait3').insertAdjacentHTML('beforeend', button('halt3', 'close', L('그만두기', 'Stop'))); }, 700);
    this.ghost(null);
    try {
      const { result, state } = await d.engine.ask('run', { id, params });
      this.note(d, id, kept ?? { raw: params }, state, result);
      await this.took(state, held);
      if (!quiet) this.app.tell(`${this.name(id)}${result?.name ? `: ${this.called(result.name)}` : ''}`);
      if (result?.warning) this.app.tell(this.words(result.warning), 'bad');
      return result ?? {};
    } catch (e) { this.fail(e); return null; } finally { clearTimeout(slow); this.wait(''); }
  }
  /** Remembers how a feature was made, to change it later with the same form. */
  note(d, id, kept, state, result) {
    const had = new Set(d.state?.features.map((f) => f.id));
    const made = result?.feature && !had.has(result.feature) ? result.feature : state.features.find((f) => !had.has(f.id))?.id;
    if (made && !id.startsWith('sketch.')) d.params[made] = { command: id, ...kept };
  }
  async took(state, held = null) {
    const d = this.now;
    const was = d.state;
    d.state = state;
    if (!d.name && state.name && state.name !== 'Untitled') d.name = state.name;
    d.scene = await d.engine.scene();
    d.info = state.sketch ? (await d.engine.ask('run', { id: 'sketch.inspect', params: {} })).result : null;
    d.dims = null;
    d.about = null;
    if (d !== this.now) return;
    const entered = state.sketch !== null && was?.sketch !== state.sketch;
    const left = state.sketch === null && was?.sketch != null;
    this.see(d.scene);
    await this.player.renew(d);
    if (d !== this.now) return;
    if (entered) { const [, x, y] = this.plane; this.view.face(cross(x, y)); this.tools(); } else if (left) { this.stopTool(); this.view.turn('home'); this.tools(); }
    this.picked = this.stay(held);
    this.facts = null;
    if (!this.form) this.view.choose(this.picked);
    this.paint(true);
    this.sizing = this.sizes();
    clearTimeout(this.keeping);
    this.keeping = setTimeout(async () => { if (!d.engine.worker) return; try { d.copy = (await d.engine.bytes('keep')).slice(); } catch { /* while a command is at work there is no whole state */ } }, 1500);
  }
  /** A value of what is picked is about to change: it stays picked. */
  hold(name) { this.held = this.picked.map((i) => (i.body ? { type: 'body', body: name ?? i.body, name: name ?? i.body } : i)); }
  stay(held) {
    const l = held ?? [];
    const { info, state } = this.now;
    return l.map((i) => (i.type === 'point' && info ? { ...i, uv: info.points.find((p) => p.id === i.id)?.at ?? i.uv } : i))
      .filter((i) => (i.body ? state.bodies.some((b) => b.name === i.body) : i.type === 'curve' && info ? info.curves.some((c) => c.id === i.id) : true));
  }
  see(scene) {
    const a = scene.sketches.find((k) => k.active);
    this.plane = a ? a.plane.map((p) => (Array.isArray(p) ? p : [p.x, p.y, p.z])) : null;
    this.view.plane = this.plane;
    this.view.show(scene);
    if (!this.tool && !this.form) this.idle();
  }
  /** The dimensions of the sketch, laid out for the zoom at hand. */
  async sizes() {
    const d = this.now;
    if (!this.plane) { this.view.notes('dims', null); return; }
    const px = this.view.cam.far / this.view.h;
    this.sized = px;
    const dims = await d.engine.ask('dims', { px }).catch(() => []);
    if (d !== this.now || !this.plane) return;
    d.dims = dims;
    const [o, x, y] = this.plane;
    const at = (q) => { const [a, b] = Array.isArray(q) ? q : [q.x, q.y]; return add(o, add(mul(x, a), mul(y, b))); };
    this.view.notes('dims', dims.flatMap((k) => k.lines.map((l) => l.map(at))));
    this.labels();
  }
  /** What can be picked when nothing is at work. */
  idle() { if (!this.view) return; this.view.asks = null; this.view.wants = new Set(this.sketch ? ['curve', 'point', 'profile'] : ['face', 'edge', 'curve', 'profile', 'plane', 'axis', 'construction_point']); }
  ghost(s) { this.want = null; this.turnOf = (this.turnOf ?? 0) + 1; this.view.ghost(s); }
  /** What a command would make. Only the latest question counts. */
  async preview(id, params, done, bad) {
    this.want = { id, params, done, bad };
    if (this.looking) return;
    this.looking = true;
    while (this.want) {
      const w = this.want;
      const turn = this.turnOf;
      this.want = null;
      let s = null;
      let e = null;
      try { s = await this.engine.scene('preview', { id: w.id, params: w.params }); } catch (x) { e = x; }
      if (turn !== this.turnOf) continue;
      this.view.ghost(s);
      if (e) w.bad?.(e.message); else w.done?.(s);
    }
    this.looking = false;
  }
  async suggest(id, items) {
    await this.engine.ask('select', { to: items.map((i) => this.sel(i)).filter(Boolean) });
    return this.engine.ask('suggest', { id });
  }
  sel(i) {
    const p = (q) => ({ x: q[0], y: q[1], z: q[2] });
    switch (i.type) {
      case 'face': case 'edge': return { type: i.type, body: i.body, index: i.index, point: p(i.point) };
      case 'curve': return { type: 'sketch_curve', id: i.id, ...(i.sketch !== this.sketch ? { sketch: i.sketch } : {}) };
      case 'point': return { type: 'sketch_point', id: i.id };
      case 'profile': return { type: 'profile', sketch: i.sketch, index: i.index };
      case 'body': return { type: 'body', name: i.body };
      default: return null;
    }
  }
  where(id) { const p = this.now.info?.points?.find((q) => q.id === id); return p?.at ?? null; }

  // ───────────── a command begins and ends

  async start(id) {
    const c = this.commands[id];
    if (!c) { console.error(`no command: ${id}`); return; }
    const t = TABS.find((x) => x.key === tabOf(id));
    if (t?.sketch && id !== 'sketch.create' && this.sketch === null) { say(L('먼저 스케치할 평면이나 면을 고르세요.', 'First choose a plane or a face to sketch on.')); await this.start('sketch.create'); return; }
    this.stop(true);
    if (id === 'sketch.finish' || id === 'sketch.cancel') { await this.act(id); return; }
    if (this.sketch !== null && (!t?.sketch || id === 'sketch.create')) { if (!(await this.act('sketch.finish', {}, true))) return; }
    this.last = id;
    this.player.rest();
    if (side.OWN[id]) { await side.OWN[id](this); return; }
    if (AT_ONCE.has(id) || !c.schema && !draws(id)) { await this.act(id); return; }
    if (draws(id)) {
      const had = this.picked;
      this.tool = new Drawing(this, id);
      if (had.length && (RULE.test(id) || id === 'sketch.dimension')) { this.tool.items = had.slice(0, 3); if (RULE.test(id)) await this.tool.tie(); }
      if (tabOf(id)) this.tab(tabOf(id), id);
      this.marks(); this.prompt(); this.right();
      this.view.canvas.focus({ preventScroll: true });
      return;
    }
    if (id === 'parameters.change') { this.app.keep({ leftNow3: 'values', left: true }); this.app.arrange(); this.left(); return; }
    await this.lists();
    if (id === 'sheet.corner_join') { F.EDGES.clear(); for (const b of this.state.bodies) for (const e of (await this.engine.ask('run', { id: 'model.edges', params: { body: b.name } })).result.edges) if (e.name) F.EDGES.set(`${b.name}|${e.index}`, e.name); }
    this.form = new Form(this, c);
    if (SOLIDS.has(id) && this.state.bodies.length) this.form.values.operation = 'join';
    if (id === 'motion.trace') { const s = this.now.studies?.find((x) => !x.view); if (s) this.form.values.study = s.id; const o = this.owners[this.form.picks.point?.[0]?.body]; if (o !== undefined) this.form.values.occurrence = o; }
    if (id === 'sketch.create' && this.form.picks.plane) { await this.finish(); return; }
    if (tabOf(id)) this.tab(tabOf(id), id);
    this.shown();
    this.form.changed();
  }
  shown() {
    if (!this.app.s.right) { this.app.keep({ right: true }); this.app.arrange(); }
    this.marks(); this.prompt(); this.right();
  }
  /** Names for the fields that choose from a list. */
  async lists() {
    const s = this.state;
    const comp = (await this.engine.ask('run', { id: 'component.list', params: {} })).result.components;
    // Which part a body belongs to, by its name.
    this.owners = Object.fromEntries(comp.flatMap((c) => c.bodies.map((b) => [b.name ?? b, c.occurrences[0]?.id])));
    this.materials ??= await this.engine.ask('run', { id: 'material.list', params: {} }).then(({ result }) => (result.materials ?? result).map((m) => m.name ?? m), () => []);
    this.menuLists = { study: (this.now.studies ?? []).filter((x) => !x.view).map((x) => [x.id, x.name]), sketch: s.sketches.map((k) => [k.id, this.called(k.name)]), feature: s.features.map((f) => [f.id, this.called(f.name)]), component: comp.flatMap((c) => (c.occurrences.length ? c.occurrences.map((o) => [o.id, o.name]) : [[c.id, c.name]])), material: this.materials.map((m) => [m, F.stuff(m)]) };
  }
  list(kind) { return this.menuLists?.[kind] ?? []; }
  async finish(again = false) {
    if (this.tool) { await this.tool.finish(); return; }
    const f = this.form;
    if (!f || f.missing().length) return;
    const [id, params] = f.request();
    const kept = f.kept();
    if (f.quiet) this.ghost(null);
    this.form = null;
    const r = await this.act(id, params, false, kept);
    if (!r) { this.form = f; f.aim(); this.shown(); return; }
    if (f.editing) this.now.params[f.editing] = kept;
    if (!again) this.view.choose([]);
    this.idle();
    this.marks(); this.prompt(); this.right();
    side.told(this, id, r);
    if (again) await this.start(f.command.id);
  }
  stopTool() { this.tool = null; if (this.view) { this.view.rubber([]); this.ghost(null); this.idle(); } }
  stop(quiet = false) {
    this.stopTool();
    this.form = null;
    this.idle();
    if (quiet) return;
    this.view.choose(this.picked = []);
    this.marks(); this.prompt(); this.right();
  }
  /** Esc: a step back in the tool, then the tool, then the selection, then the sketch stays. */
  back() { if (this.tool?.back()) return; if (this.tool || this.form) { this.stop(); return; } this.view.choose(this.picked = []); this.right(); this.prompt(); }

  // ───────────── the timeline

  feature(id) { return this.state.features.find((f) => f.id === Number(id)); }
  async change(id) {
    const f = this.feature(id);
    if (!f) return;
    if (f.kind === 'Sketch') { this.stop(true); await this.act('sketch.edit', { sketch: f.id }); return; }
    const was = this.now.params[f.id];
    if (was && this.commands[was.command]?.schema) {
      this.stop(true);
      await this.lists();
      const c = this.commands[was.command];
      const from = was.values ? was : { values: {}, picks: {} };
      const raw = was.values ? was.raw : was.raw ?? {};
      this.form = new Form(this, c, { editing: f.id, from, raw });
      // What an example was made with: plain values go into their fields.
      if (!was.values) for (const x of this.form.fields) if (x.k in raw && !['edge', 'face', 'profile', 'section', 'thing', 'curve', 'plane', 'axis', 'code'].includes(x.kind) && typeof raw[x.k] !== 'object') { this.form.values[x.k] = raw[x.k]; delete this.form.raw[x.k]; }
      this.shown();
      return;
    }
    const { inputs } = (await this.engine.ask('run', { id: 'timeline.inspect', params: { feature: f.id } })).result;
    if (!inputs?.length) { say(L('바꿀 값이 없는 단계입니다.', 'This step has no values to change.')); return; }
    const v = await form({ id: 'feature', icon: 'gear', title: this.called(f.name), fields: inputs.map((i) => ({ k: i.param, label: `${translate(i.label)}${i.unit ? ` (${i.unit})` : ''}`, value: i.expression })) });
    const changes = v && Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== inputs.find((i) => i.param === k).expression));
    if (changes && Object.keys(changes).length) await this.act('parameters.change', { changes });
  }
  /** Default names in the language of the page: Extrude1 → 돌출 1. Names of the user stay. */
  called(name) {
    if (lang() !== 'ko' || !name) return name;
    const m = /^([A-Z][A-Za-z ]*?) ?(\d+)$/.exec(name);
    if (!m) return name;
    this.basic ??= { Body: '바디', Study: '동작', Motion: '동작', 'Motion Study': '동작', MotionStudy: '동작', 'Exploded View': '분해 보기', Sketch: '스케치', Plane: '평면', Axis: '축', Point: '점', Component: '부품', Drawing: '도면', Import: '가져옴', Mate: '맞대기', Pattern: '배열', CircularPattern: '원형 배열', RectangularPattern: '직사각형 배열', PathPattern: '경로 배열', PressPull: '밀고 당기기', Joint: '관절', Move: '이동', Combine: '합치기', Split: '나누기', SplitBody: '바디 나누기', Mirror: '대칭', Shell: '속 비우기', Draft: '구배', Hole: '구멍', Thread: '나사산', Appearance: '겉모습', Rigid: '고정 관절', Revolute: '회전 관절', Slider: '미끄럼 관절' };
    const word = this.basic[m[1]] ?? Object.keys(this.commands ?? {}).filter((id) => /^(solid|surface|sheet|plastic|frame|construct)\./.test(id)).map((id) => wordsOf(id)).find((w) => w?.[1]?.replace(/ /g, '').toLowerCase() === m[1].replace(/ /g, '').toLowerCase())?.[0];
    return word ? `${word} ${m[2]}` : name;
  }

  // ───────────── hands on the view

  /** An item with the place where it was touched. */
  touched(i, at) {
    if (!i) return null;
    if (i.type === 'face') { const h = this.view.onFace(...at, i); return h ? { ...i, ...h } : i; }
    return i;
  }
  hover(i, at, e) { if (this.view.poses) { this.view.canvas.style.cursor = ''; return; } if (this.tool) this.tool.hover(i, at, e); else if (this.plane) { const p = this.view.onPlane(...at, this.plane); if (p) this.told(p); } this.view.canvas.style.cursor = this.tool ? 'crosshair' : i ? 'pointer' : ''; }
  told(p, from) { const b = $('#at3'); if (b) b.textContent = `X ${p[0].toFixed(2)}  Y ${p[1].toFixed(2)}${from ? `  ·  ${Math.hypot(p[0] - from[0], p[1] - from[1]).toFixed(2)} < ${(((Math.atan2(p[1] - from[1], p[0] - from[0]) * 180) / Math.PI + 360) % 360).toFixed(1)}°` : ''}`; }
  async click(i, e, at) {
    closeMenu();
    if (!this.now?.state) return;
    // What is picked is picked where the model stands.
    if (this.view.poses) { this.player.rest(); return; }
    if (this.tool) { await this.tool.click(i, at, e); return; }
    i = this.touched(i, at);
    if (this.form) {
      this.form.pick(i, { uv: this.plane && this.view.onPlane(...at, this.plane)?.map((n) => +n.toFixed(4)) });
      if (this.form.command.id === 'sketch.create' && this.form.picks.plane && !this.form.editing) await this.finish();
      return;
    }
    const key = (x) => [x.type, x.body, x.sketch, x.index, x.id, x.name].join('|');
    const more = e.shiftKey || e.ctrlKey || e.metaKey || this.app.s.addClicks;
    if (!i) { if (!more) this.picked = []; } else if (more) { const n = this.picked.findIndex((x) => key(x) === key(i)); if (n >= 0) this.picked.splice(n, 1); else this.picked.push(i); } else this.picked = [i];
    this.view.choose(this.picked);
    this.right(); this.prompt(); this.status(); this.left();
  }
  twice(i) {
    if (this.tool || this.form || !i) return;
    if (i.type === 'curve' && this.sketch === null) this.change(i.sketch);
    else if (i.body) { const f = this.state.bodies.find((b) => b.name === i.body)?.feature; if (f) this.change(f); }
  }
  press(i, e, at) {
    if (this.tool || this.form || this.sketch === null || !i || !['curve', 'point'].includes(i.type)) return false;
    this.held = { i, from: this.view.onPlane(...at, this.plane), at };
    return true;
  }
  async drag(at) {
    const h = this.held;
    if (!h) return;
    h.to = this.view.onPlane(...at, this.plane);
    if (h.busy || !h.to) return;
    h.busy = true;
    try { while (h.to && !h.over) { const to = h.to; h.to = null; await this.engine.ask('run', { id: 'sketch.drag', params: { entity: h.i.id, from: h.from, to, live: true } }); h.from = to; h.moved = true; this.now.scene = await this.engine.scene(); this.view.show(this.now.scene); } } catch { h.over = true; } finally { h.busy = false; }
  }
  async drop(at, e, moved) {
    const h = this.held;
    this.held = null;
    if (!moved) { this.click(h?.i ?? null, e, at); return; }
    while (h?.busy) await new Promise((r) => setTimeout(r, 15));
    if (h?.moved) await this.act('sketch.drag_end', {}, true);
  }
  moved() {
    const cube = $('#cube3 > div');
    if (cube) { const { yaw, pitch } = this.view.cam; cube.style.transform = `rotateX(${-pitch}rad) rotateY(${-yaw}rad)`; }
    if (this.plane && this.now?.dims && Math.abs(Math.log(this.view.cam.far / this.view.h / this.sized)) > 0.05) { clearTimeout(this.sizing); this.sized = this.view.cam.far / this.view.h; this.sizing = setTimeout(() => this.sizes(), 60); }
    this.labels();
  }
  /** Dimensions and constraints of the sketch at work, over the view. */
  labels() {
    const box = $('#labels3');
    if (!box) return;
    const info = this.plane && this.now?.info;
    if (!info) { if (box.innerHTML) box.innerHTML = ''; return; }
    const key = JSON.stringify([info.constraints, Boolean(this.now.dims), this.app.s.rules3, lang()]);
    // A value being typed stays until it is done.
    if (box.dataset.key !== key && !$('input', box) || !box.children.length) {
      box.dataset.key = key;
      box.innerHTML = side.labels(this).map(({ c, dim }) => (dim ? `<button type="button" class="dim3 ${c.driven ? 'driven' : ''}" data-dim3="${esc(c.id)}" title="${esc(`${c.param ?? ''} = ${c.expression ?? c.value}`)}">${esc(dim)}</button>` : `<button type="button" class="rule3" data-rule3="${esc(c.id)}" title="${esc(side.ruleName(c))}">${icon(side.ruleIcon(c))}</button>`)).join('');
    }
    const all = side.labels(this);
    const taken = {};
    [...box.children].forEach((b, n) => {
      const { at, dim } = all[n] ?? {};
      if (!at) { b.hidden = true; return; }
      const [o, x, y] = this.plane;
      const [px, py] = this.view.screen(add(o, add(mul(x, at[0]), mul(y, at[1]))));
      const slot = `${Math.round(px / 16)}/${Math.round(py / 16)}`;
      const k = taken[slot] = (taken[slot] ?? -1) + 1;
      b.style.transform = `translate(${Math.round(px + (dim ? 0 : 12 + k * 19))}px,${Math.round(py + (dim ? k * 22 : 12))}px) translate(-50%,-50%)`;
    });
  }
  /** Types the value of a dimension on its place. */
  async edit(id) {
    await this.sizing;
    const c = this.now.info?.constraints.find((k) => k.id === id);
    const b = $(`[data-dim3="${CSS.escape(id ?? '')}"]`);
    if (!c?.param || !b || c.driven) return;
    const place = document.createElement('span');
    place.className = 'dim3';
    place.style.transform = b.style.transform;
    b.replaceWith(place);
    place.innerHTML = side.amount(`aria-label="${L('치수', 'Dimension')}"`, c.expression ?? c.value, /angle|sweep/.test(c.type) ? 'deg' : 'mm');
    const i = $('input', place);
    // The buttons beside it come now: later they would take the focus away.
    wrap(i);
    let done = false;
    const end = async (keep) => {
      if (done) return;
      done = true;
      const v = side.told3(i);
      place.replaceWith(b);
      $('#labels3').dataset.key = '';
      if (keep && v && v !== String(c.expression)) await this.act('parameters.change', { changes: { [c.param]: v } }, true); else this.labels();
      this.view.canvas.focus({ preventScroll: true });
    };
    i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); end(true); } if (e.key === 'Escape') end(false); };
    i.onblur = () => end(true);
    i.focus(); i.select();
  }

  // ───────────── on show

  paint() { const { app } = this; app.bar(); this.tools(); this.prompt(); this.left(); this.right(); app.docs(); this.status(); app.named(); this.labels(); }
  left() { side.left(this); }
  right() { side.right(this); }
  /** The tool at work is shown among its kind. */
  tab(key, id) { const { s, filter } = this.app; if (s.followTool && s.left && s.leftNow3 === 'tools' && !filter.tools && TABS.some((t) => t.key === key && t.sketch === (this.sketch !== null))) reveal(this.app, `3${key}`, () => this.tools(), `do3-${id}`); }
  tools() { if (this.app.s.left && this.app.s.leftNow3 === 'tools') this.left(); }
  tile(id) { const k = this.commands?.[id]?.key; return tile(`do3-${id}`, iconOf(id) ? `tool:3:${id}` : 'commandline', this.name(id), `${this.name(id)}${k ? `  [${k}]` : ''}${this.help(id) ? `\n${this.help(id)}` : ''}`); }
  /** What the left panel holds for the model, or for the sketch at work. */
  toolbox() {
    const inside = this.sketch !== null;
    const set = (t) => ({ key: `3${t.key}`, act: `g3-${t.key}`, icon: t.icon, name: L(t.ko, t.en), tools: t.groups.flat().filter((id) => this.commands?.[id] && !(inside && id === 'sketch.create')).map((id) => this.tile(id)) });
    return toolbox(this.app, { sets: TABS.filter((t) => t.sketch === inside).map(set), pick: tile('stop', 'select', L('선택', 'Select'), `${L('선택', 'Select')} (Esc)`), find: L('명령 찾기', 'Find a command') });
  }
  marks() { const id = this.tool?.id ?? this.form?.command.id; mark(id ? `do3-${id}` : 'stop'); }
  seek(input) {
    const w = input.value.trim().toLowerCase();
    found(this.app, w, (w ? this.search(w).slice(0, 36) : []).map((id) => this.tile(id)));
    this.marks();
  }
  /** Commands whose names hold the words: those on the tabs first. */
  search(w) {
    const hit = (id) => { const t = wordsOf(id) ?? []; return `${t[0] ?? ''} ${t[1] ?? ''} ${this.commands[id].label} ${id}`.toLowerCase().includes(w); };
    return Object.keys(this.commands ?? {}).filter(hit).sort((a, b) => Boolean(tabOf(b)) - Boolean(tabOf(a)));
  }
  /** The settings of the tool at work, on top of the properties; what it waits for, in the command line. */
  prompt() {
    const box = $('#ask');
    const id = this.tool?.id ?? this.form?.command.id;
    if (box) {
      const key = JSON.stringify(['3', id, lang(), this.sketch, this.app.s.helper3]);
      if (box.dataset.key !== key) {
        box.dataset.key = key;
        const check = (words, a, on) => field('check', words, `<input type="checkbox" ${a} ${on ? 'checked' : ''} aria-label="${esc(words)}">`);
        const one = (k) => { const v = this.tool.opts[k]; const w = F.label(k); return k === 'periodic' ? check(w, `data-o3="${k}"`, v) : field(k === 'angle' ? 'angle' : /radius|size/.test(k) ? 'radius' : k === 'sides' || k === 'rho' ? 'number' : 'length', w, `<input type="number" data-o3="${k}" step="any" data-by="${k === 'angle' ? 5 : k === 'rho' ? 0.05 : ''}" data-unit="${k === 'angle' ? '°' : k === 'sides' || k === 'rho' ? '' : 'mm'}" value="${v}" aria-label="${esc(w)}">`); };
        box.innerHTML = this.tool ? `${head(iconOf(id) ? `tool:3:${id}` : 'commandline', esc(this.name(id)))}${(OPTIONS[id] ?? []).map(one).join('')}${this.tool.spec ? check(L('보조선으로', 'As helper lines'), 'data-helper3', this.app.s.helper3) : ''}` : '';
      }
      const foot = $('#ends');
      if (foot) { foot.hidden = !this.tool && this.sketch === null; foot.innerHTML = this.tool ? ends() : this.sketch !== null ? button('do3-sketch.finish', 'check', L('스케치 끝내기', 'Finish the sketch'), { cls: 'primary' }) : ''; }
      const go = $('#right .ends3 [data-act=finish]');
      if (go) go.disabled = this.tool ? !this.tool.ready : Boolean(this.form?.missing().length);
    }
    waits(id ? `${this.name(id)}: ${this.tool ? this.tool.words() : this.form.words()}` : '');
  }
  nice(t) { return t.replace(/^([A-Z][A-Za-z]*\d+)/, (n) => this.called(n)); }
  status() {
    const box = $('#status');
    const s = this.state;
    const free = this.now?.info?.dof;
    box.dataset.key = '';
    box.innerHTML = `<span id="at3" title="${L('마우스 자리', 'Where the pointer is')}"></span><span class="grow"></span>${free === undefined ? '' : `<span class="${free ? '' : 'good'}">${free ? L(`남은 자유도 ${free}`, `${free} degrees of freedom left`) : L('모두 정해졌습니다', 'Fully defined')}</span>`}<span>${L(`선택 ${this.picked.length}`, `Selected ${this.picked.length}`)}</span><span>${L(`바디 ${s?.bodies.length ?? 0} · 단계 ${s?.features.length ?? 0}`, `Bodies ${s?.bodies.length ?? 0} · steps ${s?.features.length ?? 0}`)}</span><span>mm</span><span>MyDraftCAD V${this.app.version}</span>`;
  }
  bar(small) {
    const { s } = this.app;
    const line = '<i class="line"></i>';
    const st = this.state;
    return `${line}<span class="group">${small('undo', 'undo', '실행 취소', 'Undo', 'Ctrl+Z', { off: !st?.undo })}${small('redo', 'redo', '다시 실행', 'Redo', 'Ctrl+Y', { off: !st?.redo })}</span>${line}${this.app.converters(small)}${line}<span class="group">${small('render3', 'render3', '제품 렌더링', 'Product rendering', '', { off: !st?.bodies.length })}</span>${line}<span class="group">${small('zoom-in', 'zoomin', '확대', 'Zoom in', '+')}${small('zoom-out', 'zoomout', '축소', 'Zoom out', '−')}${small('zoom-fit', 'fit', '전체 보기', 'Show everything', 'F')}${this.plane ? small('facing3', 'tool:3:sketch.create', '스케치 바로 보기', 'Look straight at the sketch', 'N') : ''}${this.sketch !== null ? small('do3-sketch.finish', 'check', '스케치 끝내기', 'Finish the sketch') : ''}</span>${line}<span class="group">${VIEWS.map(([id, g, ko, en, k]) => small(`turn3-${id}`, g, ko, en, k)).join('')}</span>${line}<span class="group">${small('look3-edges3', 'edges3', '모서리', 'Edges', '', { on: s.edges3 })}${small('look3-faces3', 'faces3', '면', 'Faces', '', { on: s.faces3 })}${small('look3-clear3', 'xray', '비쳐 보기', 'See through', '', { on: s.clear3 })}${small('look3-flat3', 'parallel3', '평행하게 보기 (원근 없음)', 'Parallel view, no perspective', '', { on: s.flat3 })}${small('look3-grid3', 'grid', '격자', 'Grid', 'F7', { on: s.grid3 })}${small('look3-planes3', 'planes3', '기준면 늘 보기', 'Always show the ground planes', '', { on: s.planes3 })}${small('look3-rules3', 'tool:3:sketch.constraint.parallel', '구속 표시', 'Show constraints', '', { on: s.rules3 })}</span>`;
  }

  // ───────────── commands of the page

  /** Answers true when the action was one for a model. */
  async run(act) {
    const at = act.indexOf('-');
    const [a, rest] = at < 0 ? [act, ''] : [act.slice(0, at), act.slice(at + 1)];
    const { s } = this.app;
    switch (a) {
      case 'do3': await this.start(rest); return true;
      case 'g3': toggle(this.app, `3${rest}`); this.tools(); return true;
      case 'finish': await this.finish(); return true;
      case '3again': await this.finish(true); return true;
      case 'stop': this.stop(); return true;
      case 'play3': if (this.player.on) this.player.pause(); else await this.player.start(); return true;
      case 'rest3': this.player.rest(); return true;
      case 'round3': this.player.round = !this.player.round; this.player.bar(); return true;
      case 'halt3': this.engine.cancel(); return true;
      case 'undo': case 'redo': this.stop(true); await this.act(`edit.${a}`, {}, true); return true;
      case 'save': await this.save(); return true;
      case 'saveas': await this.save(true); return true;
      case 'close': await this.close(Number(rest) || undefined); return true;
      case 'print': await side.print(this); return true;
      case 'zoom': if (rest === 'fit') this.view.fit(); else this.view.zoom(rest === 'in' ? 1.4 : 1 / 1.4); return true;
      case 'turn3': this.view.turn(rest); return true;
      case 'facing3': { const [, x, y] = this.plane ?? []; if (x) this.view.face(cross(x, y)); return true; }
      case 'look3': this.app.keep({ [rest]: !s[rest] }); this.dress(); $('#labels3').dataset.key = ''; this.labels(); this.app.bar(); return true;
      case 'tab3': this.app.keep({ leftNow3: rest, left: true }); this.app.arrange(); this.left(); return true;
      case 'select': if (rest === 'none') this.back(); return true;
      case 'cut': case 'copy': case 'paste': return true;
      default: return side.run(this, a, rest);
    }
  }
  async save(anew = false) {
    const d = this.now;
    if (this.sketch !== null) await this.act('sketch.finish', {}, true);
    const name = this.app.file('sc', this.title());
    try {
      await this.engine.ask('run', { id: 'file.save', params: { path: name } });
      const data = (await this.engine.bytes('get', { path: name })).slice();
      let p = name;
      if (desk.desktop) { p = await desk.write(name, data, anew ? null : d.path); if (!p) { await this.took(await this.engine.ask('state')); return false; } d.path = p; desk.invoke('remember_file', { path: p, keep: true }); d.name = desk.base(p).replace(/\.sc$/i, ''); } else { await this.app.save(name, data, 'application/octet-stream'); keepsake.remember(name, null, base64(data)); }
      this.state.changed = false;
      this.app.docs(); this.app.named();
      say(L(`저장했습니다: ${desk.desktop ? desk.base(p) : name}`, `Saved: ${desk.desktop ? desk.base(p) : name}`));
      this.app.keepsake?.now();
      return true;
    } catch (e) { this.fail(e); return false; }
  }
  async export(kind) {
    const name = this.app.file(kind, this.title());
    this.wait(L('파일을 만드는 중…', 'Writing the file…'));
    try {
      await this.engine.ask('run', { id: 'file.export', params: { path: name, format: kind } });
      const data = (await this.engine.bytes('get', { path: name })).slice();
      await this.engine.ask('forget', { path: name });
      await this.app.save(name, data, 'application/octet-stream');
    } catch (e) { this.fail(e); } finally { this.wait(''); }
  }
  /** Copies of what is not saved, for after a crash of the program. */
  copies() { return this.docs.filter((d) => d.state?.changed && d.copy).map((d) => ({ name: d.name, path: d.path, model: d.copy })); }

  // ───────────── keys and menus

  key(e) {
    const cmd = e.target.id === 'command';
    const typing = !cmd && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (act) => { e.preventDefault(); closeMenu(); this.app.run(act); };
    if (ctrl) {
      const all = { n: 'new3', o: 'open', s: e.shiftKey ? 'saveas' : 'save', p: 'print', w: 'close', tab: e.shiftKey ? 'turn-prev' : 'turn-next' };
      const own = { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', 1: 'turn3-back', 3: 'turn3-left', 7: 'turn3-bottom' };
      if (all[k]) run(all[k]); else if (own[k] && !typing && !(cmd && e.target.value)) run(own[k]);
      return;
    }
    if (e.key === 'F1') { run('guide'); return; }
    if (e.key === 'F6') { run('ai'); return; }
    if (e.key === 'F7') { run('look3-grid3'); return; }
    if (cmd) {
      if (e.key === 'Enter') { e.preventDefault(); const v = e.target.value; e.target.value = ''; this.type(v); } else if (e.key === 'Escape') { e.preventDefault(); if (e.target.value) e.target.value = ''; else { this.back(); this.view.canvas.focus({ preventScroll: true }); } }
      return;
    }
    if (typing) {
      if (e.key === 'Escape') { e.preventDefault(); if (e.target.closest('#form3')) this.stop(); else e.target.blur(); } else if (e.key === 'Enter' && e.target.closest('#form3')) { e.preventDefault(); this.finish(); } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target.dataset.step3 !== undefined) {
        const v = Number(e.target.value);
        if (!Number.isFinite(v)) return;
        e.preventDefault();
        const by = Number(e.target.dataset.step3) || 1;
        e.target.value = +(v + (e.key === 'ArrowUp' ? 1 : -1) * by * (e.shiftKey ? 10 : 1)).toFixed(6);
        this.form.set(e.target.dataset.f3, e.target.value);
      }
      return;
    }
    if (e.target.closest?.('button, [role=separator]') && ['Enter', ' '].includes(e.key)) return;
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); this.back(); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (this.tool || this.form) this.finish(); else if (this.last) this.start(this.last); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (this.tool?.pts.length) this.tool.back(); else run('remove3'); return; }
    if (e.key === '+' || e.key === '=') { run('zoom-in'); return; }
    if (e.key === '-' && !this.tool) { run('zoom-out'); return; }
    if (e.key === 'Home') { run('turn3-home'); return; }
    if (this.tool && /^[\d@.-]$/.test(e.key)) { this.app.command().focus(); return; }
    if (['1', '3', '7'].includes(k)) { run(`turn3-${{ 1: 'front', 3: 'right', 7: 'top' }[k]}`); return; }
    if (k === 'f') { run('zoom-fit'); return; }
    if (k === 'p' && this.player.study && this.sketch === null) { run('play3'); return; }
    if (k === 'n' && this.plane) { run('facing3'); return; }
    const quick = (this.sketch !== null ? { l: 'sketch.line', r: 'sketch.rectangle.two_point', c: 'sketch.circle.center', a: 'sketch.arc.three_point', d: 'sketch.dimension', t: 'sketch.trim', o: 'sketch.offset', p: 'sketch.project' } : { s: 'sketch.create', e: 'solid.extrude', r: 'solid.revolve', q: 'solid.press_pull', h: 'solid.hole', b: 'solid.fillet', m: 'solid.move', i: 'inspect.measure', j: 'joint.create' })[k];
    if (quick && !e.altKey) { run(`do3-${quick}`); return; }
    if (e.key === ' ') { e.preventDefault(); this.app.command().focus(); }
  }
  /** The command line: a place for the tool at work, or the name of a command. */
  async type(words) {
    const w = words.trim();
    if (!w) { if (this.tool || this.form) await this.finish(); return; }
    this.app.tell(w, 'in');
    if (this.tool && await this.tool.typed(w)) return;
    const own = /^([\w.]+)\s+(\{.*\})$/s.exec(w);
    if (own && this.commands[own[1]]) { try { const r = await this.act(own[1], JSON.parse(own[2])); if (r) this.app.tell(JSON.stringify(r).slice(0, 600)); } catch (e) { this.fail(e); } return; }
    const low = w.toLowerCase();
    const id = this.commands[w] ? w : this.search(low).find((x) => (wordsOf(x) ?? []).slice(0, 2).some((n) => n?.toLowerCase() === low)) ?? this.search(low)[0];
    if (id) { await this.start(id); this.view.canvas.focus({ preventScroll: true }); return; }
    if (/^[-+*/().\d\s]+$/.test(w)) { const r = await this.engine.ask('run', { id: 'expr.evaluate', params: { expression: w } }).catch((e) => { this.fail(e); return null; }); if (r) this.app.tell(String(r.result?.value ?? JSON.stringify(r.result))); return; }
    this.app.tell(L('모르는 명령입니다.', 'No such command.'), 'bad');
  }
  menuOf(i, e) { side.menuOf(this, i, e); }
  /** Changes in the panels and in the row under the tools. */
  input(e, done) {
    const t = e.target;
    const { f3, o3 } = t.dataset;
    if (t.id === 'find-tool') { if (!done) this.seek(t); return; }
    if (t.dataset.axis3 && this.form) { this.form.axis(t.dataset.axis3, side.told3(t)); return; }
    if (f3 && this.form) { this.form.set(f3, t.type === 'checkbox' ? t.checked : side.told3(t)); return; }
    if (o3 && this.tool) { const v = t.type === 'checkbox' ? t.checked : Number(t.value); this.tool.opts[o3] = v; const { s } = this.app; s.tools3 = { ...s.tools3, [this.tool.id]: { ...s.tools3?.[this.tool.id], [o3]: v } }; if (done) this.app.keep({}); return; }
    if ('helper3' in t.dataset) { this.app.keep({ helper3: t.checked }); return; }
    if (this.player.changed(t)) return;
    if (done) side.changed(this, t);
  }
}
loadWords.once = loadWords();
